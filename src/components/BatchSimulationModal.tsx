import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Cpu,
  FileJson,
  Layers,
  Loader2,
  Play,
  RotateCcw,
  Square,
  X,
  XCircle,
} from 'lucide-react';
import {
  DEFAULT_BATCH_CONFIG,
  buildBatchProgressPercent,
  formatDurationCompact,
  resolveAvailableProviders,
} from '../game/batchHelpers';
import type {
  BatchJobSnapshot,
  BatchMatchProgress,
  BatchSimulationConfig,
  BatchVillageChoice,
} from '../game/batchTypes';
import { PROVIDER_META, VILLAGE_PRESET_LIST } from '../game/models';
import { getFactionLabel } from '../game/rules';
import type {
  MatchMode,
  ProviderHealthMap,
  ProviderId,
  ProviderStatus,
} from '../game/types';

interface BatchSimulationModalProps {
  job: BatchJobSnapshot | null;
  providerStatus: ProviderStatus;
  providerHealth: ProviderHealthMap | null;
  onJobChange: (job: BatchJobSnapshot | null) => void;
  onHealthChange?: (health: ProviderHealthMap) => void;
  onClose: () => void;
  onOpenMatchLog: (matchId: string) => void;
  onMatchesUpdated: () => void;
}

const COUNT_PRESETS = [3, 5, 10, 20] as const;
const CONCURRENCY_PRESETS = [1, 2, 3, 4, 5] as const;
const ROUND_PRESETS = [2, 3, 4] as const;

const MODE_OPTIONS: Array<{ id: MatchMode; label: string }> = [
  { id: 'all_versus', label: 'おまかせ混合（全窓口）' },
  { id: 'tri_versus', label: '3窓口バランス（CF / OR / NV）' },
  { id: 'versus', label: '2窓口バランス（CF / OR）' },
  { id: 'nvidia_only', label: 'NVIDIA のみ' },
  { id: 'openrouter_only', label: 'OpenRouter のみ' },
  { id: 'google_only', label: 'Google AI (Gemma) のみ' },
  { id: 'cloudflare_only', label: 'Cloudflare のみ' },
];

function formatTimeHm(ms: number | null): string {
  if (!ms) return '';
  return new Date(ms).toLocaleTimeString('ja-JP', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Tokyo',
  });
}

function getProviderPillClass(provider: ProviderId | null): string {
  if (provider === 'cloudflare') return 'bg-[#E8913A]/16 text-[#F4B06D]';
  if (provider === 'openrouter') return 'bg-[#4AA8A0]/18 text-[#7CD1CA]';
  if (provider === 'nvidia') return 'bg-[#84C441]/16 text-[#A8DF6B]';
  if (provider === 'google') return 'bg-[#60A5FA]/18 text-[#93C5FD]';
  return 'bg-[#F2ECE0]/10 text-[#CBD5E1]';
}

function getSlotStatusMeta(status: BatchMatchProgress['status']) {
  switch (status) {
    case 'running':
      return {
        label: '実行中',
        badgeClass: 'bg-[#F0C975]/18 text-[#F5D68E] border-[#F0C975]/35',
        cardBorder: 'border-[#F0C975]/35 bg-[#161C29]',
      };
    case 'completed':
      return {
        label: '完了',
        badgeClass: 'bg-[#4CC38A]/16 text-[#78E2AE] border-[#4CC38A]/30',
        cardBorder: 'border-[#4CC38A]/22 bg-[#111920]',
      };
    case 'failed':
      return {
        label: '失敗',
        badgeClass: 'bg-[#E06C75]/16 text-[#F49AA1] border-[#E06C75]/30',
        cardBorder: 'border-[#E06C75]/28 bg-[#1A1318]',
      };
    case 'cancelled':
      return {
        label: '中断',
        badgeClass: 'bg-[#A8B4C9]/14 text-[#CBD5E1] border-[#A8B4C9]/24',
        cardBorder: 'border-[#F2ECE0]/10 bg-[#121722]',
      };
    default:
      return {
        label: '待機',
        badgeClass: 'bg-[#F2ECE0]/8 text-[#A8B4C9] border-[#F2ECE0]/12',
        cardBorder: 'border-[#F2ECE0]/10 bg-[#101520]',
      };
  }
}

export function BatchSimulationModal({
  job,
  providerStatus,
  providerHealth,
  onJobChange,
  onHealthChange,
  onClose,
  onOpenMatchLog,
  onMatchesUpdated,
}: BatchSimulationModalProps) {
  const [config, setConfig] = useState<BatchSimulationConfig>(() =>
    job ? { ...job.config } : { ...DEFAULT_BATCH_CONFIG }
  );
  const [view, setView] = useState<'config' | 'progress'>(() => (job ? 'progress' : 'config'));
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showFeed, setShowFeed] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const isRunning = job?.status === 'running';

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  const dailyLimitedProviders = useMemo(() => {
    if (!providerHealth) return [];
    return (['cloudflare', 'openrouter', 'nvidia', 'google'] as ProviderId[]).filter(
      (p) => providerHealth[p]?.state === 'daily_limit'
    );
  }, [providerHealth]);

  const providerPreview = useMemo(
    () =>
      resolveAvailableProviders(
        config.matchMode,
        providerStatus,
        providerHealth ?? undefined,
        config.avoidDailyLimited
      ),
    [config.matchMode, config.avoidDailyLimited, providerStatus, providerHealth]
  );

  const handleStart = async () => {
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const resp = await fetch('/api/simulations/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        job?: BatchJobSnapshot;
        health?: ProviderHealthMap;
        message?: string;
      };
      if (!resp.ok || !data.ok || !data.job) {
        setErrorMsg(data.message ?? 'シミュレーションを開始できませんでした。');
        return;
      }
      if (data.health && onHealthChange) onHealthChange(data.health);
      onJobChange(data.job);
      setView('progress');
    } catch {
      setErrorMsg('サーバーとの通信に失敗しました。');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    setCancelling(true);
    try {
      const resp = await fetch('/api/simulations/cancel', { method: 'POST' });
      const data = (await resp.json()) as { ok?: boolean; job?: BatchJobSnapshot | null };
      if (data.job) onJobChange(data.job);
      onMatchesUpdated();
    } catch {
      setErrorMsg('停止リクエストの送信に失敗しました。');
    } finally {
      setCancelling(false);
    }
  };

  const progressPct = job ? buildBatchProgressPercent(job) : 0;
  const doneCount = job ? job.completedCount + job.failedCount + job.cancelledCount : 0;
  const elapsedMs = job ? Math.max(0, (job.endedAt ?? nowMs) - job.startedAt) : 0;
  const recentEventsNewest = useMemo(
    () => (job ? [...job.recentEvents].reverse() : []),
    [job]
  );
  const runningMatches = useMemo(
    () => (job ? job.matches.filter((m) => m.status === 'running') : []),
    [job]
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#06080D]/80 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="batch-sim-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full h-[100dvh] sm:h-[88dvh] sm:max-h-[840px] sm:max-w-5xl rounded-none sm:rounded-2xl bg-[#0E131D] border-0 sm:border sm:border-[#F2ECE0]/14 flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <header className="shrink-0 bg-[#121824] border-b border-[#F2ECE0]/10">
          <div className="px-4 sm:px-6 h-12 sm:h-14 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Layers className="w-4 h-4 sm:w-5 sm:h-5 text-[#F0C975] shrink-0" aria-hidden="true" />
              <h2
                id="batch-sim-title"
                className="font-display text-sm sm:text-lg font-bold text-[#F6F0E4] truncate"
              >
                一括並列シミュレーション
              </h2>
              {isRunning && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#F0C975]/18 text-[#F5D68E] px-2 py-0.5 text-[11px] font-mono-tabular whitespace-nowrap shrink-0">
                  <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                  {doneCount}/{job?.config.totalMatches}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="一括並列シミュレーションを閉じる"
              className="w-10 h-10 sm:w-9 sm:h-9 rounded-full text-[#B8C4D8] hover:text-[#F6F0E4] hover:bg-[#F2ECE0]/10 transition-colors flex items-center justify-center shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {job && (
            <div className="px-4 sm:px-6 pb-2.5 flex items-center justify-between gap-2">
              <div
                role="tablist"
                aria-label="シミュレーション画面切替"
                className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-[#0A0E15] border border-[#F2ECE0]/10"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'progress'}
                  onClick={() => setView('progress')}
                  className={`inline-flex items-center gap-1.5 px-3 h-8 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    view === 'progress'
                      ? 'bg-[#253042] text-[#F5D68E]'
                      : 'text-[#A8B4C9] hover:text-[#F6F0E4]'
                  }`}
                >
                  <Activity className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>進捗モニター</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'config'}
                  onClick={() => setView('config')}
                  className={`inline-flex items-center gap-1.5 px-3 h-8 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    view === 'config'
                      ? 'bg-[#253042] text-[#F5D68E]'
                      : 'text-[#A8B4C9] hover:text-[#F6F0E4]'
                  }`}
                >
                  <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>条件設定</span>
                </button>
              </div>

              <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] text-[#9AA6BD]">
                <FileJson className="w-3.5 h-3.5 text-[#78E2AE]" aria-hidden="true" />
                <span>各対戦完了時に data/matches/ へ個別JSON自動保存</span>
              </span>
            </div>
          )}
        </header>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto log-scroll p-4 sm:p-6">
          {view === 'config' ? (
            <div className="max-w-3xl mx-auto flex flex-col gap-5">
              {/* Daily limit notice */}
              {dailyLimitedProviders.length > 0 && (
                <div className="rounded-xl border border-[#F0A868]/35 bg-[#2A1D13] px-4 py-3 flex items-start gap-2.5 text-xs text-[#F8D6B4]">
                  <AlertTriangle className="w-4 h-4 text-[#F0A868] shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="min-w-0 leading-relaxed">
                    <p className="font-semibold text-[#FDE5CC]">
                      現在、日次上限に達している窓口があります：
                      {dailyLimitedProviders.map((p) => PROVIDER_META[p].label).join('・')}
                    </p>
                    <p className="mt-0.5 text-[#E8C5A0]">
                      「日次上限の窓口を自動で避ける」をオンにしておくと、上限切れのモデルを回避してスムーズに完走できます
                      {dailyLimitedProviders[0] && providerHealth?.[dailyLimitedProviders[0]]?.resetAt
                        ? `（回復目安: ${formatTimeHm(providerHealth[dailyLimitedProviders[0]].resetAt)}頃）`
                        : ''}
                      。
                    </p>
                  </div>
                </div>
              )}

              {/* Running lock warning */}
              {isRunning && (
                <div className="rounded-xl border border-[#F0C975]/35 bg-[#1B1912] px-4 py-3 flex items-center justify-between gap-3 text-xs text-[#F5D68E]">
                  <span className="flex items-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                    <span>現在シミュレーションを実行中です（完了または停止後に新規開始できます）。</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setView('progress')}
                    className="shrink-0 underline underline-offset-2 hover:text-[#FFE8B6]"
                  >
                    進捗を見る
                  </button>
                </div>
              )}

              {/* Error banner */}
              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-xl border border-[#E06C75]/40 bg-[#251318] px-4 py-3 text-xs text-[#F6B4BA] flex items-start gap-2"
                >
                  <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#E06C75]" aria-hidden="true" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* Match count & concurrency */}
              <section className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="rounded-xl border border-[#F2ECE0]/10 bg-[#121824] p-4 flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="sim-total-matches" className="text-xs font-semibold text-[#E7E0D2]">
                      対戦数
                    </label>
                    <span className="font-mono-tabular text-sm font-bold text-[#F5D68E]">
                      {config.totalMatches}戦
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    {COUNT_PRESETS.map((n) => {
                      const active = config.totalMatches === n;
                      return (
                        <button
                          key={n}
                          type="button"
                          onClick={() =>
                            setConfig((prev) => ({
                              ...prev,
                              totalMatches: n,
                              concurrency: Math.min(prev.concurrency, n),
                            }))
                          }
                          className={`min-h-[42px] sm:min-h-[36px] rounded-lg text-xs font-mono-tabular font-semibold border transition-colors ${
                            active
                              ? 'bg-[#F0C975]/20 border-[#F0C975]/60 text-[#F5D68E]'
                              : 'bg-[#0B0F17] border-[#F2ECE0]/12 text-[#CBD5E1] hover:border-[#F2ECE0]/30'
                          }`}
                        >
                          {n}戦
                        </button>
                      );
                    })}
                  </div>
                  <input
                    id="sim-total-matches"
                    type="number"
                    min={1}
                    max={30}
                    value={config.totalMatches}
                    onChange={(e) => {
                      const val = Math.max(1, Math.min(30, Number(e.target.value) || 1));
                      setConfig((prev) => ({
                        ...prev,
                        totalMatches: val,
                        concurrency: Math.min(prev.concurrency, val),
                      }));
                    }}
                    className="w-full h-10 rounded-lg bg-[#0B0F17] border border-[#F2ECE0]/14 px-3 text-sm font-mono-tabular text-[#F6F0E4] focus:outline-none focus:ring-1 focus:ring-[#F0C975]"
                  />
                </div>

                <div className="rounded-xl border border-[#F2ECE0]/10 bg-[#121824] p-4 flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#E7E0D2]">同時並列数</span>
                    <span className="font-mono-tabular text-sm font-bold text-[#F5D68E]">
                      {config.concurrency}並列
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {CONCURRENCY_PRESETS.map((n) => {
                      const disabled = n > config.totalMatches;
                      const active = config.concurrency === n;
                      return (
                        <button
                          key={n}
                          type="button"
                          disabled={disabled}
                          onClick={() => setConfig((prev) => ({ ...prev, concurrency: n }))}
                          className={`min-h-[42px] sm:min-h-[36px] rounded-lg text-xs font-mono-tabular font-semibold border transition-colors disabled:opacity-35 ${
                            active
                              ? 'bg-[#F0C975]/20 border-[#F0C975]/60 text-[#F5D68E]'
                              : 'bg-[#0B0F17] border-[#F2ECE0]/12 text-[#CBD5E1] hover:border-[#F2ECE0]/30'
                          }`}
                        >
                          {n}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[11px] leading-relaxed text-[#9AA6BD]">
                    並列数を上げると時短できますが、無料枠のレート制限（429）に当たりやすくなります。標準は3並列がおすすめです。
                  </p>
                </div>
              </section>

              {/* Village preset, mode, rounds */}
              <section className="rounded-xl border border-[#F2ECE0]/10 bg-[#121824] p-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="sim-village-preset" className="text-xs font-semibold text-[#E7E0D2]">
                    村の構成
                  </label>
                  <select
                    id="sim-village-preset"
                    value={config.villagePreset}
                    onChange={(e) =>
                      setConfig((prev) => ({
                        ...prev,
                        villagePreset: e.target.value as BatchVillageChoice,
                      }))
                    }
                    className="h-10 rounded-lg bg-[#0B0F17] border border-[#F2ECE0]/14 px-3 text-xs text-[#F6F0E4] focus:outline-none focus:ring-1 focus:ring-[#F0C975]"
                  >
                    <option value="mix">おまかせ混合（6〜9人村）</option>
                    {VILLAGE_PRESET_LIST.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}（{p.playerCount}人）
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="sim-match-mode" className="text-xs font-semibold text-[#E7E0D2]">
                    使用するAI窓口
                  </label>
                  <select
                    id="sim-match-mode"
                    value={config.matchMode}
                    onChange={(e) =>
                      setConfig((prev) => ({ ...prev, matchMode: e.target.value as MatchMode }))
                    }
                    className="h-10 rounded-lg bg-[#0B0F17] border border-[#F2ECE0]/14 px-3 text-xs text-[#F6F0E4] focus:outline-none focus:ring-1 focus:ring-[#F0C975]"
                  >
                    {MODE_OPTIONS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-semibold text-[#E7E0D2]">昼の議論周回数</span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {ROUND_PRESETS.map((r) => {
                      const active = config.maxDiscussionRounds === r;
                      return (
                        <button
                          key={r}
                          type="button"
                          onClick={() =>
                            setConfig((prev) => ({ ...prev, maxDiscussionRounds: r }))
                          }
                          className={`h-10 rounded-lg text-xs font-mono-tabular font-semibold border transition-colors ${
                            active
                              ? 'bg-[#F0C975]/20 border-[#F0C975]/60 text-[#F5D68E]'
                              : 'bg-[#0B0F17] border-[#F2ECE0]/12 text-[#CBD5E1] hover:border-[#F2ECE0]/30'
                          }`}
                        >
                          {r}周
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>

              {/* Safety toggles */}
              <section className="rounded-xl border border-[#F2ECE0]/10 bg-[#121824] p-4 flex flex-col gap-3">
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.avoidDailyLimited}
                    onChange={(e) =>
                      setConfig((prev) => ({ ...prev, avoidDailyLimited: e.target.checked }))
                    }
                    className="mt-0.5 w-4 h-4 accent-[#F0C975]"
                  />
                  <span className="text-xs text-[#E7E0D2] leading-relaxed">
                    <strong className="font-semibold text-[#F6F0E4]">
                      日次上限の窓口を自動で避ける（推奨）
                    </strong>
                    <br />
                    <span className="text-[#9AA6BD]">
                      上限切れの窓口を自動で外して編成し、対局途中で上限に達した場合も残りの窓口だけで続行します。
                    </span>
                  </span>
                </label>

                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.autoSkipOnError}
                    onChange={(e) =>
                      setConfig((prev) => ({ ...prev, autoSkipOnError: e.target.checked }))
                    }
                    className="mt-0.5 w-4 h-4 accent-[#F0C975]"
                  />
                  <span className="text-xs text-[#E7E0D2] leading-relaxed">
                    <strong className="font-semibold text-[#F6F0E4]">
                      一時エラー・タイムアウト時はそのターンを見送って続行
                    </strong>
                    <br />
                    <span className="text-[#9AA6BD]">
                      1モデルの不調で対局全体が止まるのを防ぎ、確実に終局までJSON保存します。
                    </span>
                  </span>
                </label>
              </section>

              {/* Preview summary */}
              <div className="rounded-xl border border-[#F2ECE0]/10 bg-[#0A0E15] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2 text-[#CBD5E1]">
                  <span className="text-[#9AA6BD]">使用予定窓口:</span>
                  {providerPreview.providers.length > 0 ? (
                    providerPreview.providers.map((p) => (
                      <span
                        key={p}
                        className={`px-2 py-0.5 rounded-md text-[11px] font-medium ${getProviderPillClass(p)}`}
                      >
                        {PROVIDER_META[p].label}
                      </span>
                    ))
                  ) : (
                    <span className="text-[#F49AA1]">利用可能な窓口がありません</span>
                  )}
                </div>
                <div className="inline-flex items-center gap-1.5 text-[11px] text-[#78E2AE]">
                  <FileJson className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>保存先: data/matches/YYYY-MM-DD_sim-*.json</span>
                </div>
              </div>
            </div>
          ) : job ? (
            <div className="flex flex-col gap-4">
              {/* Overall Progress Card */}
              <section className="rounded-xl border border-[#F2ECE0]/12 bg-[#121824] p-4 flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    {job.status === 'running' ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#F0C975]/18 text-[#F5D68E] text-xs font-semibold">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        実行中
                      </span>
                    ) : job.status === 'completed' ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#4CC38A]/18 text-[#78E2AE] text-xs font-semibold">
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        全対局完了
                      </span>
                    ) : job.status === 'cancelled' ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#A8B4C9]/18 text-[#CBD5E1] text-xs font-semibold">
                        <Square className="w-3 h-3 fill-current" aria-hidden="true" />
                        中断済み
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#E06C75]/18 text-[#F49AA1] text-xs font-semibold">
                        <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        失敗
                      </span>
                    )}

                    <span className="font-mono-tabular text-sm sm:text-base font-bold text-[#F6F0E4]">
                      {doneCount} / {job.config.totalMatches}戦（{progressPct}%）
                    </span>
                    <span className="text-xs text-[#9AA6BD]">
                      · {job.config.concurrency}並列 · 議論{job.config.maxDiscussionRounds}周
                    </span>
                  </div>

                  <div className="flex items-center gap-3 text-xs font-mono-tabular text-[#A8B4C9]">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                      経過 {formatDurationCompact(elapsedMs)}
                    </span>
                    {job.status === 'running' && (
                      <span className="text-[#F5D68E]">
                        残り約 {formatDurationCompact(job.etaMs)}
                      </span>
                    )}
                  </div>
                </div>

                {/* Progress Bar */}
                <div
                  className="w-full h-2.5 rounded-full bg-[#090D14] overflow-hidden border border-[#F2ECE0]/8"
                  role="progressbar"
                  aria-valuenow={progressPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="シミュレーション全体進捗"
                >
                  <div
                    className={`h-full transition-all duration-500 ${
                      job.status === 'completed'
                        ? 'bg-[#4CC38A]'
                        : job.status === 'failed'
                          ? 'bg-[#E06C75]'
                          : 'bg-[#F0C975]'
                    }`}
                    style={{ width: `${Math.max(progressPct, isRunning ? 3 : 0)}%` }}
                  />
                </div>

                {job.warningMessage && (
                  <p className="text-[11px] text-[#F0C58A] flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{job.warningMessage}</span>
                  </p>
                )}

                {/* Compact KPI Row */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                  <div className="rounded-lg bg-[#0B0F17] border border-[#F2ECE0]/8 px-3 py-2">
                    <p className="text-[11px] text-[#9AA6BD]">陣営勝利数</p>
                    <p className="mt-0.5 font-mono-tabular text-xs sm:text-sm font-bold text-[#F6F0E4]">
                      <span className="text-[#78E2AE]">村{job.wins.village}</span>
                      {' · '}
                      <span className="text-[#F49AA1]">狼{job.wins.werewolf}</span>
                      {' · '}
                      <span className="text-[#F5D68E]">狐{job.wins.fox}</span>
                    </p>
                  </div>

                  <div className="rounded-lg bg-[#0B0F17] border border-[#F2ECE0]/8 px-3 py-2">
                    <p className="text-[11px] text-[#9AA6BD]">進行状況</p>
                    <p className="mt-0.5 font-mono-tabular text-xs sm:text-sm font-bold text-[#F6F0E4]">
                      実行{job.runningCount} · 待機{job.queuedCount}
                      {job.failedCount > 0 && (
                        <span className="text-[#F49AA1]"> · 失敗{job.failedCount}</span>
                      )}
                    </p>
                  </div>

                  <div className="rounded-lg bg-[#0B0F17] border border-[#F2ECE0]/8 px-3 py-2">
                    <p className="text-[11px] text-[#9AA6BD]">API呼出 / スキップ</p>
                    <p className="mt-0.5 font-mono-tabular text-xs sm:text-sm font-bold text-[#F6F0E4]">
                      {job.totalCalls}回 /{' '}
                      <span className={job.totalSkips > 0 ? 'text-[#F0C58A]' : 'text-[#CBD5E1]'}>
                        {job.totalSkips}回
                      </span>
                    </p>
                  </div>

                  <div className="rounded-lg bg-[#0B0F17] border border-[#F2ECE0]/8 px-3 py-2">
                    <p className="text-[11px] text-[#9AA6BD]">JSON保存済み</p>
                    <p className="mt-0.5 font-mono-tabular text-xs sm:text-sm font-bold text-[#78E2AE] inline-flex items-center gap-1">
                      <FileJson className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      {job.savedCount} / {job.config.totalMatches}件
                    </p>
                  </div>
                </div>
              </section>

              {/* Active lanes highlight when running */}
              {runningMatches.length > 0 && (
                <section className="rounded-xl border border-[#F0C975]/22 bg-[#141720] p-3">
                  <h3 className="text-[11px] font-semibold tracking-wide text-[#F5D68E] mb-2">
                    並列レーン稼働中（{runningMatches.length} / {job.config.concurrency}）
                  </h3>
                  <div
                    className={`grid grid-cols-1 gap-2 ${
                      runningMatches.length === 1
                        ? 'sm:grid-cols-1'
                        : runningMatches.length === 2
                          ? 'sm:grid-cols-2'
                          : 'sm:grid-cols-3'
                    }`}
                  >
                    {runningMatches.map((m) => (
                      <div
                        key={m.matchId}
                        className="rounded-lg bg-[#0C1018] border border-[#F0C975]/25 px-3 py-2 text-xs min-w-0"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono-tabular font-bold text-[#F5D68E]">
                            レーン{m.slotLane} · #{m.index}
                          </span>
                          <span className="text-[11px] text-[#CBD5E1] font-mono-tabular">
                            {m.day}日目 · {m.phaseLabel}
                          </span>
                        </div>
                        <p className="mt-1 text-[#F6F0E4] truncate">
                          {m.activeActorName
                            ? `${m.activeActorName}（${m.activeModelLabel ?? ''}）`
                            : m.villageLabel}
                        </p>
                        <p className="mt-0.5 text-[11px] text-[#9AA6BD] truncate">{m.lastEvent}</p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Per-Match Detailed Cards */}
              <section className="flex flex-col gap-2">
                <h3 className="text-xs font-semibold text-[#E7E0D2]">
                  各対戦の進捗とJSON記録（{job.matches.length}戦）
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {job.matches.map((m) => {
                    const meta = getSlotStatusMeta(m.status);
                    const durMs =
                      m.startedAt != null ? Math.max(0, (m.endedAt ?? nowMs) - m.startedAt) : null;
                    return (
                      <article
                        key={m.matchId}
                        className={`rounded-xl border p-3 flex flex-col gap-2 min-w-0 ${meta.cardBorder}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-mono-tabular text-xs font-bold text-[#F6F0E4]">
                              #{m.index}
                            </span>
                            <span className="text-xs text-[#CBD5E1] truncate">
                              {m.villageLabel}
                            </span>
                            {m.slotLane && (
                              <span className="text-[10px] font-mono-tabular px-1.5 py-0.5 rounded bg-[#F2ECE0]/8 text-[#A8B4C9] shrink-0">
                                L{m.slotLane}
                              </span>
                            )}
                          </div>
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-semibold whitespace-nowrap shrink-0 ${meta.badgeClass}`}
                          >
                            {m.status === 'running' && (
                              <Loader2 className="w-2.5 h-2.5 animate-spin" aria-hidden="true" />
                            )}
                            {meta.label}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#A8B4C9] font-mono-tabular">
                          <span>
                            {m.winner
                              ? `${m.totalDays ?? m.day}日で決着（${getFactionLabel(m.winner)}）`
                              : `${m.day}日目 · ${m.phaseLabel}`}
                          </span>
                          <span>
                            生存 {m.aliveCount}/{m.totalPlayers}
                          </span>
                          <span>
                            呼出 {m.turnCalls}
                            {m.skippedTurns > 0 ? ` · スキップ ${m.skippedTurns}` : ''}
                          </span>
                          {durMs !== null && <span>{formatDurationCompact(durMs)}</span>}
                        </div>

                        {m.activeActorName && m.status === 'running' && (
                          <div className="flex items-center gap-1.5 text-[11px] min-w-0">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] shrink-0 ${getProviderPillClass(
                                m.activeProvider
                              )}`}
                            >
                              {m.activeProvider ? PROVIDER_META[m.activeProvider].shortLabel : '--'}
                            </span>
                            <span className="text-[#F6F0E4] font-medium shrink-0">
                              {m.activeActorName}
                            </span>
                            <span className="text-[#9AA6BD] truncate">{m.activeModelLabel}</span>
                          </div>
                        )}

                        <p className="text-[11px] leading-relaxed text-[#CBD5E1] line-clamp-2 break-words">
                          {m.lastEvent}
                        </p>

                        {m.savedFileName && (
                          <div className="pt-1 border-t border-[#F2ECE0]/8 flex items-center justify-between gap-2">
                            <span
                              className="inline-flex items-center gap-1 text-[10px] font-mono-tabular text-[#78E2AE] truncate min-w-0"
                              title={`data/matches/${m.savedFileName}`}
                            >
                              <FileJson className="w-3 h-3 shrink-0" aria-hidden="true" />
                              <span className="truncate">{m.savedFileName}</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => onOpenMatchLog(m.matchId)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-[#F0C975]/16 text-[#F5D68E] hover:bg-[#F0C975]/26 transition-colors whitespace-nowrap shrink-0 min-h-[32px]"
                            >
                              <BookOpen className="w-3 h-3" aria-hidden="true" />
                              <span>ログ</span>
                            </button>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              </section>

              {/* Live Event Feed */}
              <section className="rounded-xl border border-[#F2ECE0]/10 bg-[#0A0E15] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowFeed((prev) => !prev)}
                  className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-[#E7E0D2] hover:bg-[#F2ECE0]/5 transition-colors"
                  aria-expanded={showFeed}
                >
                  <span>リアルタイム進行ログ（直近 {recentEventsNewest.length}件）</span>
                  {showFeed ? (
                    <ChevronUp className="w-4 h-4 text-[#9AA6BD]" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-[#9AA6BD]" aria-hidden="true" />
                  )}
                </button>
                {showFeed && (
                  <div className="max-h-48 overflow-y-auto log-scroll border-t border-[#F2ECE0]/8 divide-y divide-[#F2ECE0]/6">
                    {recentEventsNewest.length === 0 ? (
                      <p className="px-4 py-3 text-xs text-[#9AA6BD]">まだイベントはありません。</p>
                    ) : (
                      recentEventsNewest.map((ev) => (
                        <div
                          key={ev.id}
                          className="px-3 sm:px-4 py-2 flex items-start gap-2 text-[11px] leading-relaxed"
                        >
                          <span className="font-mono-tabular text-[#7F8CA3] shrink-0">
                            {formatTimeHm(ev.timestamp)}
                          </span>
                          <span
                            className={
                              ev.level === 'save'
                                ? 'text-[#78E2AE]'
                                : ev.level === 'win'
                                  ? 'text-[#F5D68E] font-semibold'
                                  : ev.level === 'warn'
                                    ? 'text-[#F0C58A]'
                                    : ev.level === 'error'
                                      ? 'text-[#F49AA1]'
                                      : 'text-[#CBD5E1]'
                            }
                          >
                            {ev.message}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </section>
            </div>
          ) : null}
        </div>

        {/* Sticky Footer Action Bar */}
        <footer className="shrink-0 bg-[#121824] border-t border-[#F2ECE0]/10 px-4 sm:px-6 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex items-center justify-between gap-3">
          {view === 'config' ? (
            <>
              <button
                type="button"
                onClick={onClose}
                className="px-4 h-11 sm:h-10 rounded-xl text-xs font-medium text-[#CBD5E1] hover:text-[#F6F0E4] hover:bg-[#F2ECE0]/8 transition-colors whitespace-nowrap"
              >
                閉じる
              </button>
              <button
                type="button"
                disabled={submitting || isRunning || providerPreview.providers.length === 0}
                onClick={handleStart}
                className="inline-flex items-center justify-center gap-2 px-5 sm:px-6 h-11 sm:h-10 rounded-xl text-xs sm:text-sm font-bold bg-[#F0C975] text-[#141008] hover:brightness-105 disabled:opacity-45 transition-all whitespace-nowrap"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                )}
                <span>
                  開始（{config.totalMatches}戦 · {config.concurrency}並列）
                </span>
              </button>
            </>
          ) : (
            <>
              <p className="hidden sm:block text-[11px] text-[#9AA6BD]">
                この画面を閉じてもサーバー上でシミュレーションは継続します。
              </p>
              <div className="w-full sm:w-auto flex items-center justify-end gap-2">
                {isRunning ? (
                  <button
                    type="button"
                    disabled={cancelling}
                    onClick={handleCancel}
                    className="inline-flex items-center justify-center gap-1.5 px-4 h-11 sm:h-10 rounded-xl text-xs font-semibold border border-[#E06C75]/45 bg-[#261419] text-[#F6B4BA] hover:bg-[#321A20] disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    {cancelling ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                    )}
                    <span>停止する</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setView('config')}
                    className="inline-flex items-center justify-center gap-1.5 px-4 h-11 sm:h-10 rounded-xl text-xs font-semibold bg-[#F0C975] text-[#141008] hover:brightness-105 transition-all whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>新しい条件で実行</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 h-11 sm:h-10 rounded-xl text-xs font-medium bg-[#1C2436] text-[#E7E0D2] hover:bg-[#253046] transition-colors whitespace-nowrap"
                >
                  閉じる
                </button>
              </div>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}
