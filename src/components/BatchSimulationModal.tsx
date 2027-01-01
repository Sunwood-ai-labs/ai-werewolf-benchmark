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
  Download,
  FileJson,
  History,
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
  computeMatchPhaseStep,
  computeMatchProgressPercent,
  estimateBatchEtaMs,
  formatBytesCompact,
  formatDurationCompact,
  formatEtaClockTime,
  resolveAvailableProviders,
} from '../game/batchHelpers';
import type {
  BatchEventLevel,
  BatchJobSnapshot,
  BatchMatchProgress,
  BatchSimulationConfig,
  BatchSummaryListItem,
  BatchVillageChoice,
} from '../game/batchTypes';
import { ALL_PROVIDER_ORDER, PROVIDER_META, VILLAGE_PRESET_LIST } from '../game/models';
import { getFactionLabel } from '../game/rules';
import type {
  MatchMode,
  ProviderHealthEntry,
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

const QUICK_START_PRESETS: Array<{
  id: string;
  title: string;
  subtitle: string;
  durationHint: string;
  patch: Partial<BatchSimulationConfig>;
}> = [
  {
    id: 'quick-1',
    title: 'お試し 1戦',
    subtitle: '6人村・1並列',
    durationHint: '約3〜6分',
    patch: {
      totalMatches: 1,
      concurrency: 1,
      villagePreset: 'standard6',
      matchMode: 'all_versus',
      maxDiscussionRounds: 2,
      avoidDailyLimited: true,
      autoSkipOnError: true,
    },
  },
  {
    id: 'balanced-4',
    title: 'おすすめ 4戦',
    subtitle: '全8構成・2並列',
    durationHint: '約10〜15分',
    patch: {
      totalMatches: 4,
      concurrency: 2,
      villagePreset: 'mix',
      matchMode: 'all_versus',
      maxDiscussionRounds: 2,
      avoidDailyLimited: true,
      autoSkipOnError: true,
    },
  },
  {
    id: 'bench-10',
    title: 'しっかり 10戦',
    subtitle: '全8構成・3並列',
    durationHint: '約20〜35分',
    patch: {
      totalMatches: 10,
      concurrency: 3,
      villagePreset: 'mix',
      matchMode: 'all_versus',
      maxDiscussionRounds: 2,
      avoidDailyLimited: true,
      autoSkipOnError: true,
    },
  },
];

const MODE_OPTIONS: Array<{ id: MatchMode; label: string }> = [
  { id: 'all_versus', label: 'おまかせ混合（全窓口）' },
  { id: 'tri_versus', label: '3窓口バランス（CF / OR / NV）' },
  { id: 'versus', label: '2窓口バランス（CF / OR）' },
  { id: 'nvidia_only', label: 'NVIDIA のみ' },
  { id: 'openrouter_only', label: 'OpenRouter のみ' },
  { id: 'google_only', label: 'Google AI (Gemma) のみ' },
  { id: 'cloudflare_only', label: 'Cloudflare のみ' },
];

const PHASE_STEP_LABELS = ['配役', '議論', '投票', '追放', '夜', '判定', '決着'] as const;

type MatchFilterId = 'all' | 'running' | 'completed' | 'queued' | 'issue';
type EventFilterId = 'all' | 'save' | 'win' | 'alert';

function formatTimeHm(ms: number | null): string {
  if (!ms) return '';
  return new Date(ms).toLocaleTimeString('ja-JP', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Tokyo',
  });
}

function formatTimeHms(ms: number | null): string {
  if (!ms) return '';
  return new Date(ms).toLocaleTimeString('ja-JP', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZone: 'Asia/Tokyo',
  });
}

function formatDateTimeJp(ms: number | null): string {
  if (!ms) return '--';
  return new Date(ms).toLocaleString('ja-JP', {
    month: '2-digit',
    day: '2-digit',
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

function getHealthBadgeMeta(entry: ProviderHealthEntry | undefined, configured: boolean) {
  if (!configured || entry?.state === 'unconfigured') {
    return { label: '未設定', dotClass: 'bg-[#64748B]', textClass: 'text-[#94A3B8]' };
  }
  switch (entry?.state) {
    case 'daily_limit':
      return { label: '日次上限', dotClass: 'bg-[#F0A868]', textClass: 'text-[#F8D6B4]' };
    case 'rate_limited':
      return { label: '制限中', dotClass: 'bg-[#F5D68E]', textClass: 'text-[#F5D68E]' };
    case 'error':
      return { label: 'エラー', dotClass: 'bg-[#E06C75]', textClass: 'text-[#F49AA1]' };
    default:
      return { label: '稼働OK', dotClass: 'bg-[#4CC38A]', textClass: 'text-[#78E2AE]' };
  }
}

function getEventColorClass(level: BatchEventLevel): string {
  if (level === 'save') return 'text-[#78E2AE]';
  if (level === 'win') return 'text-[#F5D68E] font-semibold';
  if (level === 'warn') return 'text-[#F0C58A]';
  if (level === 'error') return 'text-[#F49AA1]';
  return 'text-[#CBD5E1]';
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
  const [view, setView] = useState<'config' | 'progress' | 'history'>(() => (job ? 'progress' : 'config'));
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showFeed, setShowFeed] = useState(true);
  const [matchFilter, setMatchFilter] = useState<MatchFilterId>('all');
  const [eventFilter, setEventFilter] = useState<EventFilterId>('all');
  const [eventMatchFilter, setEventMatchFilter] = useState<number | 'all'>('all');
  const [expandedMatchIds, setExpandedMatchIds] = useState<Record<string, boolean>>({});
  const [historyItems, setHistoryItems] = useState<BatchSummaryListItem[]>([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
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

  useEffect(() => {
    let cancelled = false;
    fetch('/api/simulations/history')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { ok?: boolean; items?: BatchSummaryListItem[] } | null) => {
        if (cancelled) return;
        if (data?.ok && Array.isArray(data.items)) {
          setHistoryItems(data.items);
        }
        setHistoryLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setHistoryLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [job?.savedCount, job?.status]);

  const toggleMatchExpanded = (matchId: string) => {
    setExpandedMatchIds((prev) => ({ ...prev, [matchId]: !prev[matchId] }));
  };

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

  const handleStart = async (overrideConfig?: BatchSimulationConfig) => {
    const payload = overrideConfig ?? config;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const resp = await fetch('/api/simulations/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        job?: BatchJobSnapshot;
        health?: ProviderHealthMap;
        message?: string;
      };
      if (!resp.ok || !data.ok || !data.job) {
        setErrorMsg(data.message ?? 'シミュレーションを開始できませんでした。');
        setView('config');
        return;
      }
      setConfig({ ...payload });
      if (data.health && onHealthChange) onHealthChange(data.health);
      onJobChange(data.job);
      setView('progress');
    } catch {
      setErrorMsg('サーバーとの通信に失敗しました。');
    } finally {
      setSubmitting(false);
    }
  };

  const buildRetryConfigFromHistory = (item: BatchSummaryListItem): BatchSimulationConfig => {
    const totalMatches = Math.max(1, Math.min(30, item.config?.totalMatches ?? (item.totalMatches || 4)));
    const concurrency = Math.max(
      1,
      Math.min(totalMatches, item.config?.concurrency ?? (item.concurrency || 2))
    );
    return {
      ...DEFAULT_BATCH_CONFIG,
      ...(item.config ?? {}),
      totalMatches,
      concurrency,
    };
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
  const effectiveEtaMs = job
    ? job.etaMs ?? estimateBatchEtaMs(job, nowMs)
    : null;
  const etaClockLabel = formatEtaClockTime(effectiveEtaMs, nowMs);
  const doneCount = job ? job.completedCount + job.failedCount + job.cancelledCount : 0;
  const elapsedMs = job ? Math.max(0, (job.endedAt ?? nowMs) - job.startedAt) : 0;
  const recentEventsFiltered = useMemo(() => {
    if (!job) return [];
    return [...job.recentEvents]
      .reverse()
      .filter((ev) => {
        if (eventMatchFilter !== 'all' && ev.matchIndex !== eventMatchFilter) return false;
        if (eventFilter === 'save') return ev.level === 'save';
        if (eventFilter === 'win') return ev.level === 'win';
        if (eventFilter === 'alert') return ev.level === 'warn' || ev.level === 'error';
        return true;
      });
  }, [job, eventFilter, eventMatchFilter]);
  const runningMatches = useMemo(
    () => (job ? job.matches.filter((m) => m.status === 'running') : []),
    [job]
  );
  const filteredMatches = useMemo(() => {
    if (!job) return [];
    return job.matches.filter((m) => {
      if (matchFilter === 'all') return true;
      if (matchFilter === 'issue') return m.status === 'failed' || m.status === 'cancelled';
      return m.status === matchFilter;
    });
  }, [job, matchFilter]);
  const issueCount = job ? job.failedCount + job.cancelledCount : 0;
  const isProviderConfigured = (p: ProviderId) => {
    if (p === 'cloudflare') return providerStatus.cloudflareConfigured;
    if (p === 'openrouter') return providerStatus.openrouterConfigured;
    if (p === 'nvidia') return providerStatus.nvidiaConfigured;
    return providerStatus.googleConfigured;
  };
  const providerHealthStrip = (
    <section
      aria-label="AI窓口の稼働状態"
      className="grid grid-cols-2 sm:grid-cols-4 gap-2"
    >
      {ALL_PROVIDER_ORDER.map((p) => {
        const configured = isProviderConfigured(p);
        const entry = providerHealth?.[p];
        const meta = getHealthBadgeMeta(entry, configured);
        return (
          <div
            key={p}
            className="rounded-lg border border-[#F2ECE0]/10 bg-[#0B0F17] px-3 py-2 flex flex-col gap-0.5 min-w-0"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-[#E7E0D2] truncate">
                {PROVIDER_META[p].label}
              </span>
              <span className={`inline-flex items-center gap-1 text-[10px] font-medium shrink-0 ${meta.textClass}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${meta.dotClass}`} aria-hidden="true" />
                {meta.label}
              </span>
            </div>
            <div className="text-[10px] font-mono-tabular text-[#8D9AB2] whitespace-nowrap overflow-hidden text-ellipsis">
              {configured
                ? `OK ${entry?.okCountToday ?? 0} · 制限 ${entry?.rateLimitCountToday ?? 0} · ERR ${entry?.errorCountToday ?? 0}`
                : '未設定'}
            </div>
          </div>
        );
      })}
    </section>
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

          <div className="px-4 sm:px-6 pb-2.5 flex items-center justify-between gap-2 flex-wrap">
            <div
              role="tablist"
              aria-label="シミュレーション画面切替"
              className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-[#0A0E15] border border-[#F2ECE0]/10"
            >
              {job && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'progress'}
                  onClick={() => setView('progress')}
                  className={`inline-flex items-center gap-1.5 px-3 h-9 sm:h-8 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    view === 'progress'
                      ? 'bg-[#253042] text-[#F5D68E]'
                      : 'text-[#A8B4C9] hover:text-[#F6F0E4]'
                  }`}
                >
                  <Activity className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="sm:hidden">進捗</span>
                  <span className="hidden sm:inline">進捗モニター</span>
                </button>
              )}
              <button
                type="button"
                role="tab"
                aria-selected={view === 'config'}
                onClick={() => setView('config')}
                className={`inline-flex items-center gap-1.5 px-3 h-9 sm:h-8 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  view === 'config'
                    ? 'bg-[#253042] text-[#F5D68E]'
                    : 'text-[#A8B4C9] hover:text-[#F6F0E4]'
                }`}
              >
                <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
                <span>条件設定</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={view === 'history'}
                onClick={() => setView('history')}
                className={`inline-flex items-center gap-1.5 px-3 h-9 sm:h-8 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  view === 'history'
                    ? 'bg-[#253042] text-[#F5D68E]'
                    : 'text-[#A8B4C9] hover:text-[#F6F0E4]'
                }`}
              >
                <History className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="sm:hidden">履歴 ({historyItems.length})</span>
                <span className="hidden sm:inline">JSON履歴 ({historyItems.length})</span>
              </button>
            </div>

            <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] text-[#9AA6BD]">
              <FileJson className="w-3.5 h-3.5 text-[#78E2AE]" aria-hidden="true" />
              <span>各戦→data/matches/ · 集計→data/simulations/ へJSON保存</span>
            </span>
          </div>
        </header>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto log-scroll p-4 sm:p-6">
          {view === 'config' ? (
            <div className="max-w-3xl mx-auto flex flex-col gap-5">
              {/* Clear 3-step usage strip & quick-start presets */}
              <section className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#C8D0DF]">
                  <span className="font-semibold text-[#F5D68E]">使い方</span>
                  <span>1. コースを選ぶ</span>
                  <span className="text-[#F6F0E4]/25" aria-hidden="true">→</span>
                  <span>2. 下の「開始」を押す</span>
                  <span className="text-[#F6F0E4]/25" aria-hidden="true">→</span>
                  <span>3. 完了ごとに「記録」「戦歴」へ自動保存</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5" role="group" aria-label="かんたんコース">
                  {QUICK_START_PRESETS.map((preset) => {
                    const selected =
                      config.totalMatches === preset.patch.totalMatches &&
                      config.concurrency === preset.patch.concurrency &&
                      config.villagePreset === preset.patch.villagePreset &&
                      config.matchMode === preset.patch.matchMode;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => setConfig((prev) => ({ ...prev, ...preset.patch }))}
                        aria-pressed={selected}
                        className={`text-left rounded-xl px-4 py-3 border transition-colors min-h-[58px] flex flex-col gap-0.5 ${
                          selected
                            ? 'bg-[#F0C975]/16 border-[#F0C975]/65 text-[#FFF4D6]'
                            : 'bg-[#121824] border-[#F2ECE0]/12 text-[#E7E0D2] hover:border-[#F2ECE0]/30'
                        }`}
                      >
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-sm font-bold">{preset.title}</span>
                          <span className="text-[11px] font-mono-tabular text-[#F5D68E]">
                            {preset.durationHint}
                          </span>
                        </div>
                        <span className="text-[11.5px] text-[#A8B4C9]">{preset.subtitle}</span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {providerHealthStrip}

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
                    className="w-full h-11 sm:h-10 rounded-lg bg-[#0B0F17] border border-[#F2ECE0]/14 px-3 text-base sm:text-sm font-mono-tabular text-[#F6F0E4] focus:outline-none focus:ring-1 focus:ring-[#F0C975]"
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
                    className="h-11 sm:h-10 rounded-lg bg-[#0B0F17] border border-[#F2ECE0]/14 px-3 text-base sm:text-xs text-[#F6F0E4] focus:outline-none focus:ring-1 focus:ring-[#F0C975]"
                  >
                    <option value="mix">おまかせ混合（全8構成・6〜12人村）</option>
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
                    className="h-11 sm:h-10 rounded-lg bg-[#0B0F17] border border-[#F2ECE0]/14 px-3 text-base sm:text-xs text-[#F6F0E4] focus:outline-none focus:ring-1 focus:ring-[#F0C975]"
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
          ) : view === 'history' ? (
            <div className="max-w-3xl mx-auto flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#F6F0E4]">保存済みシミュレーションJSON履歴</h3>
                  <p className="text-[11px] text-[#9AA6BD]">
                    サーバー上の <span className="font-mono-tabular">data/simulations/</span> に自動保存された各回の集計と対戦JSONをまとめてダウンロードできます。
                  </p>
                </div>
                <a
                  href="/api/matches/export"
                  download
                  className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg text-[11px] font-medium bg-[#1C2436] text-[#78E2AE] hover:bg-[#253046] transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>全対局JSON</span>
                </a>
              </div>

              {!historyLoaded ? (
                <div className="rounded-xl border border-[#F2ECE0]/10 bg-[#121824] px-4 py-8 text-center text-xs text-[#9AA6BD]">
                  履歴を読み込み中…
                </div>
              ) : historyItems.length === 0 ? (
                <div className="rounded-xl border border-[#F2ECE0]/10 bg-[#121824] px-4 py-8 text-center flex flex-col items-center gap-2">
                  <FileJson className="w-6 h-6 text-[#64748B]" aria-hidden="true" />
                  <p className="text-xs text-[#CBD5E1]">まだ保存された一括シミュレーション記録がありません。</p>
                  <button
                    type="button"
                    onClick={() => setView('config')}
                    className="mt-1 px-4 h-9 rounded-lg text-xs font-semibold bg-[#F0C975] text-[#141008]"
                  >
                    10戦 · 3並列を設定する
                  </button>
                </div>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {historyItems.map((item) => {
                    const durMs = item.endedAt ? Math.max(0, item.endedAt - item.startedAt) : null;
                    return (
                      <article
                        key={item.jobId}
                        className="rounded-xl border border-[#F2ECE0]/12 bg-[#121824] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex flex-col gap-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-mono-tabular font-bold text-[#F6F0E4]">
                              {formatDateTimeJp(item.startedAt)}
                            </span>
                            <span className="font-mono-tabular text-[#CBD5E1]">
                              {item.completedCount}/{item.totalMatches}戦 · {item.concurrency}並列
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                item.status === 'completed'
                                  ? 'bg-[#4CC38A]/16 text-[#78E2AE]'
                                  : item.status === 'running'
                                    ? 'bg-[#F0C975]/18 text-[#F5D68E]'
                                    : item.status === 'failed'
                                      ? 'bg-[#E06C75]/16 text-[#F49AA1]'
                                      : 'bg-[#A8B4C9]/14 text-[#CBD5E1]'
                              }`}
                            >
                              {item.status === 'completed'
                                ? '完了'
                                : item.status === 'running'
                                  ? '実行中'
                                  : item.status === 'failed'
                                    ? '失敗'
                                    : '中断'}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono-tabular text-[#9AA6BD]">
                            <span>
                              村{item.wins.village} · 狼{item.wins.werewolf} · 狐{item.wins.fox}
                            </span>
                            <span>JSON保存 {item.savedCount}件</span>
                            {durMs !== null && <span>所要 {formatDurationCompact(durMs)}</span>}
                            <span className="truncate text-[#78E2AE]">{item.summaryFileName}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 flex-wrap">
                          <button
                            type="button"
                            disabled={submitting || isRunning}
                            onClick={() => {
                              void handleStart(buildRetryConfigFromHistory(item));
                            }}
                            className="inline-flex items-center justify-center gap-1.5 px-3 h-10 sm:h-9 rounded-lg text-xs font-semibold bg-[#F0C975]/16 text-[#F5D68E] hover:bg-[#F0C975]/26 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
                          >
                            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{item.status === 'cancelled' || item.status === 'failed' ? 'この条件で再実行' : '同じ条件で実行'}</span>
                          </button>
                          <a
                            href={`/api/simulations/${encodeURIComponent(item.jobId)}/export`}
                            download
                            className="inline-flex items-center justify-center gap-1.5 px-3.5 h-10 sm:h-9 rounded-lg text-xs font-medium bg-[#4CC38A]/14 text-[#78E2AE] hover:bg-[#4CC38A]/24 transition-colors whitespace-nowrap shrink-0"
                          >
                            <Download className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>バンドルJSON</span>
                          </a>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          ) : job ? (
            <div className="flex flex-col gap-4">
              {providerHealthStrip}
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
                      {job.status === 'cancelled'
                        ? `完了 ${job.completedCount} / ${job.config.totalMatches}戦（中断${job.cancelledCount}）`
                        : `${doneCount} / ${job.config.totalMatches}戦（${progressPct}%）`}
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
                        {effectiveEtaMs !== null
                          ? `残り約 ${formatDurationCompact(effectiveEtaMs)}${etaClockLabel ? `（${etaClockLabel}完了）` : ''}`
                          : '見積もり計測中…'}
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
                          : job.status === 'cancelled'
                            ? 'bg-[#64748B]'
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

                {(job.status === 'cancelled' || job.status === 'failed') && (
                  <p className="rounded-xl border border-[#F0C975]/25 bg-[#1B1811] px-3.5 py-2.5 text-xs text-[#EDE4D2] leading-relaxed">
                    途中ターンからの復元には未対応です。完了済みの試合は「記録」に保存されています。下の「同じ条件で再実行」から新しいバッチ（{job.config.totalMatches}戦・{job.config.concurrency}並列）としてやり直せます。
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

                  <div className="rounded-lg bg-[#0B0F17] border border-[#F2ECE0]/8 px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                    <div className="min-w-0">
                      <p className="text-[11px] text-[#9AA6BD] whitespace-nowrap">JSON保存</p>
                      <p className="mt-0.5 font-mono-tabular text-xs sm:text-sm font-bold text-[#78E2AE] inline-flex items-center gap-1 whitespace-nowrap">
                        <FileJson className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        {job.savedCount} / {job.config.totalMatches}件
                      </p>
                    </div>
                    <a
                      href={`/api/simulations/${encodeURIComponent(job.jobId)}/export`}
                      download
                      title="この回の集計と全対戦JSONをまとめて保存"
                      className="inline-flex items-center justify-center gap-1 min-h-[34px] sm:min-h-[26px] px-3 py-1 rounded-md text-[11px] sm:text-[10.5px] font-semibold bg-[#4CC38A]/16 text-[#78E2AE] hover:bg-[#4CC38A]/26 transition-colors whitespace-nowrap shrink-0 w-fit"
                    >
                      <Download className="w-3 h-3" aria-hidden="true" />
                      <span>一括JSON</span>
                    </a>
                  </div>
                </div>
                {job.summaryFileName && (
                  <p className="text-[10.5px] font-mono-tabular text-[#8D9AB2] flex items-center gap-1.5 truncate">
                    <FileJson className="w-3 h-3 text-[#78E2AE] shrink-0" aria-hidden="true" />
                    <span className="truncate">集計ファイル: data/simulations/{job.summaryFileName}</span>
                  </p>
                )}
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
                    {runningMatches.map((m) => {
                      const lanePct = computeMatchProgressPercent(m);
                      return (
                        <div
                          key={m.matchId}
                          className="rounded-lg bg-[#0C1018] border border-[#F0C975]/25 px-3 py-2.5 text-xs min-w-0 flex flex-col gap-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono-tabular font-bold text-[#F5D68E]">
                              レーン{m.slotLane} · #{m.index}
                            </span>
                            <span className="text-[11px] text-[#CBD5E1] font-mono-tabular">
                              {m.day}日目 · {m.phaseLabel} ({lanePct}%)
                            </span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-[#182030] overflow-hidden">
                            <div
                              className="h-full bg-[#F0C975] transition-all duration-500"
                              style={{ width: `${lanePct}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[11px] text-[#A8B4C9] font-mono-tabular">
                            <span>
                              {m.phase === 'DAY_DISCUSSION' && m.discussionRound
                                ? `議論${m.discussionRound}/${m.maxDiscussionRounds ?? 2}周 · ${m.speakerCompleted ?? 0}/${m.speakerTotal ?? m.aliveCount}人`
                                : m.phase === 'DAY_VOTE'
                                  ? `投票 ${m.speakerCompleted ?? 0}/${m.speakerTotal ?? m.aliveCount}人`
                                  : `生存 ${m.aliveCount}/${m.totalPlayers}`}
                            </span>
                            <span>呼出 {m.turnCalls}</span>
                          </div>
                          <p className="text-[#F6F0E4] truncate">
                            {m.activeActorName
                              ? `${m.activeActorName}（${m.activeModelLabel ?? ''}）`
                              : m.villageLabel}
                          </p>
                          <p className="text-[11px] text-[#9AA6BD] truncate">{m.lastEvent}</p>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Per-Match Detailed Cards */}
              <section className="flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-[#E7E0D2]">
                    各対戦の詳細進捗とJSON記録（{filteredMatches.length} / {job.matches.length}戦）
                  </h3>
                  <div className="flex flex-wrap items-center gap-1" role="group" aria-label="対戦ステータス絞り込み">
                    {(
                      [
                        { id: 'all', label: `すべて ${job.matches.length}` },
                        { id: 'running', label: `実行中 ${job.runningCount}` },
                        { id: 'completed', label: `完了 ${job.completedCount}` },
                        { id: 'queued', label: `待機 ${job.queuedCount}` },
                        { id: 'issue', label: `失敗・中断 ${issueCount}` },
                      ] as Array<{ id: MatchFilterId; label: string }>
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setMatchFilter(f.id)}
                        aria-pressed={matchFilter === f.id}
                        className={`px-3 min-h-[36px] sm:min-h-[28px] rounded-full text-[11px] sm:text-[10.5px] font-mono-tabular transition-colors whitespace-nowrap ${
                          matchFilter === f.id
                            ? 'bg-[#F0C975]/22 text-[#F5D68E]'
                            : 'bg-[#121824] text-[#9AA6BD] hover:text-[#F6F0E4]'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredMatches.length === 0 ? (
                  <p className="rounded-xl border border-[#F2ECE0]/8 bg-[#121824] px-4 py-5 text-center text-xs text-[#9AA6BD]">
                    該当する対戦はありません。
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {filteredMatches.map((m) => {
                      const meta = getSlotStatusMeta(m.status);
                      const durMs =
                        m.startedAt != null ? Math.max(0, (m.endedAt ?? nowMs) - m.startedAt) : null;
                      const matchPct = computeMatchProgressPercent(m);
                      const phaseStep = computeMatchPhaseStep(m.phase, m.status);
                      const isExpanded = Boolean(expandedMatchIds[m.matchId]);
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
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-semibold whitespace-nowrap ${meta.badgeClass}`}
                              >
                                {m.status === 'running' && (
                                  <Loader2 className="w-2.5 h-2.5 animate-spin" aria-hidden="true" />
                                )}
                                {meta.label}
                              </span>
                              <button
                                type="button"
                                onClick={() => toggleMatchExpanded(m.matchId)}
                                aria-expanded={isExpanded}
                                aria-label={`#${m.index} の詳細を${isExpanded ? '閉じる' : '表示'}`}
                                className="inline-flex items-center gap-0.5 px-2.5 min-h-[36px] sm:min-h-[26px] rounded-md text-[11px] sm:text-[10px] text-[#A8B4C9] hover:text-[#F6F0E4] hover:bg-[#F2ECE0]/10 transition-colors"
                              >
                                <span>詳細</span>
                                {isExpanded ? (
                                  <ChevronUp className="w-3 h-3" aria-hidden="true" />
                                ) : (
                                  <ChevronDown className="w-3 h-3" aria-hidden="true" />
                                )}
                              </button>
                            </div>
                          </div>

                          {/* Per-match mini progress bar */}
                          <div className="flex items-center gap-2">
                            <div className="flex-1 h-1.5 rounded-full bg-[#090D14] overflow-hidden">
                              <div
                                className={`h-full transition-all duration-500 ${
                                  m.status === 'completed'
                                    ? 'bg-[#4CC38A]'
                                    : m.status === 'failed'
                                      ? 'bg-[#E06C75]'
                                      : m.status === 'running'
                                        ? 'bg-[#F0C975]'
                                        : 'bg-[#475569]'
                                }`}
                                style={{ width: `${matchPct}%` }}
                              />
                            </div>
                            <span className="text-[10px] font-mono-tabular text-[#9AA6BD] shrink-0 w-8 text-right">
                              {matchPct}%
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#A8B4C9] font-mono-tabular">
                            <span>
                              {m.winner
                                ? `${m.totalDays ?? m.day}日で決着（${getFactionLabel(m.winner)}）`
                                : `${m.day}日目 · ${m.phaseLabel}`}
                            </span>
                            {m.status === 'running' && m.phase === 'DAY_DISCUSSION' && m.discussionRound ? (
                              <span className="text-[#F5D68E]">
                                {m.discussionRound}/{m.maxDiscussionRounds ?? 2}周 ({m.speakerCompleted ?? 0}/{m.speakerTotal ?? m.aliveCount}人)
                              </span>
                            ) : null}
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

                          {/* Expandable fine-grained detail panel */}
                          {isExpanded && (
                            <div className="pt-2 mt-0.5 border-t border-[#F2ECE0]/10 flex flex-col gap-2.5 text-[11px]">
                              {/* Phase Stepper */}
                              <div className="grid grid-cols-7 gap-1" aria-label="進行フェーズ">
                                {PHASE_STEP_LABELS.map((lbl, idx) => {
                                  const active = idx === phaseStep && m.status === 'running';
                                  const done = idx < phaseStep || m.status === 'completed';
                                  return (
                                    <div
                                      key={lbl}
                                      className={`rounded py-1 text-center text-[9.5px] font-medium ${
                                        active
                                          ? 'bg-[#F0C975]/25 text-[#F5D68E] ring-1 ring-[#F0C975]/50'
                                          : done
                                            ? 'bg-[#4CC38A]/18 text-[#78E2AE]'
                                            : 'bg-[#090D14] text-[#64748B]'
                                      }`}
                                    >
                                      {lbl}
                                    </div>
                                  );
                                })}
                              </div>

                              {m.winReason && (
                                <p className="text-[11px] text-[#E7E0D2] bg-[#0B0F17] rounded-lg px-2.5 py-1.5 leading-relaxed">
                                  決着理由: {m.winReason}
                                </p>
                              )}
                              {m.errorMessage && (
                                <p className="text-[11px] text-[#F49AA1] bg-[#241217] rounded-lg px-2.5 py-1.5 leading-relaxed">
                                  エラー詳細: {m.errorMessage}
                                </p>
                              )}

                              {/* Per-match mini timeline */}
                              {m.recentEvents && m.recentEvents.length > 0 && (
                                <div className="flex flex-col gap-1">
                                  <span className="text-[10px] font-semibold text-[#9AA6BD]">直近の動き</span>
                                  <div className="rounded-lg bg-[#0A0E15] border border-[#F2ECE0]/8 divide-y divide-[#F2ECE0]/6">
                                    {[...m.recentEvents].reverse().map((ev, i) => (
                                      <div key={`${ev.timestamp}-${i}`} className="px-2.5 py-1.5 flex items-start gap-2 text-[10.5px]">
                                        <span className="font-mono-tabular text-[#7F8CA3] shrink-0">
                                          {formatTimeHms(ev.timestamp)}
                                        </span>
                                        <span className={getEventColorClass(ev.level)}>{ev.message}</span>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}

                              {/* Roster summary */}
                              {m.playersSummary.length > 0 && (
                                <div className="flex flex-col gap-1">
                                  <span className="text-[10px] font-semibold text-[#9AA6BD]">
                                    参加席・モデル・役職（{m.playersSummary.length}名）
                                  </span>
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                                    {m.playersSummary.map((p) => (
                                      <div
                                        key={`${m.matchId}-${p.name}`}
                                        className={`flex items-center justify-between gap-1.5 rounded px-2 py-1 text-[10px] ${
                                          p.alive ? 'bg-[#0C111B] text-[#E7E0D2]' : 'bg-[#0A0D14] text-[#7F8CA3] line-through'
                                        }`}
                                      >
                                        <span className="truncate flex items-center gap-1 min-w-0">
                                          <span className={`px-1 rounded text-[9px] shrink-0 ${getProviderPillClass(p.provider)}`}>
                                            {PROVIDER_META[p.provider].shortLabel}
                                          </span>
                                          <span className="font-medium shrink-0">{p.name}</span>
                                          <span className="text-[#8D9AB2] truncate">{p.modelLabel}</span>
                                        </span>
                                        <span className="shrink-0 text-[#F5D68E]/90 no-underline">{p.role}</span>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}

                          {m.savedFileName && (
                            <div className="pt-1.5 border-t border-[#F2ECE0]/8 flex flex-wrap items-center justify-between gap-2">
                              <div className="min-w-0 flex flex-col gap-0.5">
                                <span
                                  className="inline-flex items-center gap-1 text-[10px] font-mono-tabular text-[#78E2AE] truncate"
                                  title={`data/matches/${m.savedFileName}`}
                                >
                                  <FileJson className="w-3 h-3 shrink-0" aria-hidden="true" />
                                  <span className="truncate">{m.savedFileName}</span>
                                </span>
                                {(m.savedFileSizeBytes != null || m.logCount != null) && (
                                  <span className="text-[9.5px] font-mono-tabular text-[#8D9AB2]">
                                    {m.savedFileSizeBytes != null ? formatBytesCompact(m.savedFileSizeBytes) : ''}
                                    {m.savedFileSizeBytes != null && m.logCount != null ? ' · ' : ''}
                                    {m.logCount != null ? `${m.logCount}ログ` : ''}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <a
                                  href={`/api/matches/${encodeURIComponent(m.matchId)}/json`}
                                  download
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-[#4CC38A]/14 text-[#78E2AE] hover:bg-[#4CC38A]/24 transition-colors whitespace-nowrap min-h-[32px]"
                                >
                                  <Download className="w-3 h-3" aria-hidden="true" />
                                  <span>JSON</span>
                                </a>
                                <button
                                  type="button"
                                  onClick={() => onOpenMatchLog(m.matchId)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-[#F0C975]/16 text-[#F5D68E] hover:bg-[#F0C975]/26 transition-colors whitespace-nowrap min-h-[32px]"
                                >
                                  <BookOpen className="w-3 h-3" aria-hidden="true" />
                                  <span>ログ</span>
                                </button>
                              </div>
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Live Event Feed */}
              <section className="rounded-xl border border-[#F2ECE0]/10 bg-[#0A0E15] overflow-hidden">
                <div className="px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowFeed((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 min-h-[36px] sm:min-h-[28px] text-xs font-semibold text-[#E7E0D2] hover:text-[#F5D68E] transition-colors"
                    aria-expanded={showFeed}
                  >
                    <span>リアルタイム進行ログ（{recentEventsFiltered.length}件）</span>
                    {showFeed ? (
                      <ChevronUp className="w-4 h-4 text-[#9AA6BD]" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-[#9AA6BD]" aria-hidden="true" />
                    )}
                  </button>
                  {showFeed && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          { id: 'all', label: 'すべて' },
                          { id: 'save', label: '保存' },
                          { id: 'win', label: '決着' },
                          { id: 'alert', label: '警告/ERR' },
                        ] as Array<{ id: EventFilterId; label: string }>
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setEventFilter(f.id)}
                          aria-pressed={eventFilter === f.id}
                          className={`px-2.5 min-h-[34px] sm:min-h-[24px] rounded-full text-[11px] sm:text-[10px] transition-colors ${
                            eventFilter === f.id
                              ? 'bg-[#253042] text-[#F5D68E]'
                              : 'text-[#9AA6BD] hover:text-[#F6F0E4]'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                      <select
                        aria-label="進行ログの対戦絞り込み"
                        value={eventMatchFilter === 'all' ? 'all' : String(eventMatchFilter)}
                        onChange={(e) =>
                          setEventMatchFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))
                        }
                        className="min-h-[36px] sm:min-h-[24px] rounded-md bg-[#121824] border border-[#F2ECE0]/12 px-2 text-base sm:text-[10px] text-[#E7E0D2] focus:outline-none"
                      >
                        <option value="all">全対戦</option>
                        {job.matches.map((m) => (
                          <option key={m.matchId} value={m.index}>
                            #{m.index}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
                {showFeed && (
                  <div className="max-h-56 overflow-y-auto log-scroll border-t border-[#F2ECE0]/8 divide-y divide-[#F2ECE0]/6">
                    {recentEventsFiltered.length === 0 ? (
                      <p className="px-4 py-3 text-xs text-[#9AA6BD]">該当するイベントはありません。</p>
                    ) : (
                      recentEventsFiltered.map((ev) => (
                        <div
                          key={ev.id}
                          className="px-3 sm:px-4 py-2 flex items-start gap-2 text-[11px] leading-relaxed"
                        >
                          <span className="font-mono-tabular text-[#7F8CA3] shrink-0">
                            {formatTimeHms(ev.timestamp)}
                          </span>
                          <span className={getEventColorClass(ev.level)}>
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
                onClick={() => {
                  void handleStart();
                }}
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
          ) : view === 'history' ? (
            <>
              <p className="hidden sm:block text-[11px] text-[#9AA6BD]">
                すべての対局・集計はJSONファイルとしてサーバーに永続保存されます。
              </p>
              <div className="w-full sm:w-auto flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setView('config')}
                  className="inline-flex items-center justify-center gap-1.5 px-4 h-11 sm:h-10 rounded-xl text-xs font-semibold bg-[#F0C975] text-[#141008] hover:brightness-105 transition-all whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                  <span>新規実行を設定</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 h-11 sm:h-10 rounded-xl text-xs font-medium bg-[#1C2436] text-[#E7E0D2] hover:bg-[#253046] transition-colors whitespace-nowrap"
                >
                  閉じる
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="hidden sm:block text-[11px] text-[#9AA6BD]">
                この画面を閉じてもサーバー上でシミュレーションは継続し、JSON保存されます。
              </p>
              <div className="w-full sm:w-auto flex items-center justify-end gap-2">
                {job && (
                  <a
                    href={`/api/simulations/${encodeURIComponent(job.jobId)}/export`}
                    download
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 h-11 sm:h-10 rounded-xl text-xs font-medium border border-[#4CC38A]/35 bg-[#4CC38A]/12 text-[#78E2AE] hover:bg-[#4CC38A]/22 transition-colors whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">この回をJSON保存</span>
                    <span className="sm:hidden">JSON</span>
                  </a>
                )}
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
                ) : job && (job.status === 'cancelled' || job.status === 'failed') ? (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      void handleStart({ ...job.config });
                    }}
                    className="inline-flex items-center justify-center gap-1.5 px-4 h-11 sm:h-10 rounded-xl text-xs font-semibold bg-[#F0C975] text-[#141008] hover:brightness-105 disabled:opacity-50 transition-all whitespace-nowrap"
                  >
                    {submitting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>同じ条件で再実行</span>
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
