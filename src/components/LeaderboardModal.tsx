import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  ChevronDown,
  ChevronUp,
  History,
  Layers,
  Loader2,
  RefreshCw,
  Trophy,
  X,
} from 'lucide-react';
import { MODEL_FAMILY_META, PROVIDER_META, ROLE_META, VILLAGE_PRESETS } from '../game/models';
import { ROLE_ORDER, computeModelRankings } from '../game/rankings';
import type {
  MatchArchiveEntry,
  MatchMode,
  ProviderHealthEntry,
  ProviderHealthMap,
  ProviderId,
} from '../game/types';

type DashboardTab = 'overview' | 'rankings' | 'history';
type ProviderFilter = 'all' | ProviderId;
type SortKey = 'winRate' | 'survivalRate' | 'games' | 'wins';

interface LeaderboardModalProps {
  archive: MatchArchiveEntry[];
  onClose: () => void;
  onStartLive?: () => void;
  onOpenMatchLog?: (matchId: string) => void;
  onOpenSimulation?: () => void;
  activeSimProgress?: { done: number; total: number; running: boolean } | null;
}

const MATCH_MODE_LABEL: Record<MatchMode, string> = {
  all_versus: 'おまかせ混合',
  tri_versus: '3窓口混合',
  versus: '2窓口混合',
  cloudflare_only: 'Cloudflare',
  openrouter_only: 'OpenRouter',
  nvidia_only: 'NVIDIA',
  google_only: 'Google AI',
};

const PROVIDER_FILTER_OPTIONS: Array<{ id: ProviderFilter; short: string; label: string }> = [
  { id: 'all', short: 'すべて', label: '全窓口' },
  { id: 'cloudflare', short: 'CF', label: 'Cloudflare' },
  { id: 'openrouter', short: 'OR', label: 'OpenRouter' },
  { id: 'nvidia', short: 'NV', label: 'NVIDIA' },
  { id: 'google', short: 'GM', label: 'Google AI' },
];

function pct(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 1000) / 10 : 0;
}

function matrixCellTone(games: number, wins: number): string {
  if (games === 0) return 'text-[#737E92]';
  const rate = wins / games;
  if (rate >= 0.75) return 'bg-[#DFC48C]/20 text-[#F5E2B8]';
  if (rate >= 0.5) return 'bg-[#93B4D8]/18 text-[#DCE9F8]';
  if (rate > 0) return 'bg-[#F2ECE0]/8 text-[#DDD6C9]';
  return 'bg-[#C84B4B]/14 text-[#F0A3A7]';
}

function formatResetTimeJst(resetAt: number | null): string | null {
  if (!resetAt) return null;
  try {
    return new Date(resetAt).toLocaleTimeString('ja-JP', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Tokyo',
    });
  } catch {
    return null;
  }
}

function getHealthBadge(entry?: ProviderHealthEntry): {
  label: string;
  className: string;
  dotClass: string;
} {
  if (!entry || entry.state === 'unconfigured') {
    return {
      label: '未設定',
      className: 'bg-[#1F2736] text-[#8E9BB2]',
      dotClass: 'bg-[#64748B]',
    };
  }
  switch (entry.state) {
    case 'daily_limit':
      return {
        label: '日次上限',
        className: 'bg-[#3D1D22] text-[#F59EA3] border border-[#E05D62]/40',
        dotClass: 'bg-[#EF4444]',
      };
    case 'rate_limited':
      return {
        label: '一時制限',
        className: 'bg-[#362712] text-[#F7C572] border border-[#E8913A]/40',
        dotClass: 'bg-[#F59E0B]',
      };
    case 'error':
      return {
        label: 'エラー',
        className: 'bg-[#361F22] text-[#F0A3A7] border border-[#E05D62]/30',
        dotClass: 'bg-[#F87171]',
      };
    default:
      return {
        label: '正常',
        className: 'bg-[#132924] text-[#8EE5D8] border border-[#4AA8A0]/30',
        dotClass: 'bg-[#34D399]',
      };
  }
}

export function LeaderboardModal({
  archive,
  onClose,
  onStartLive,
  onOpenMatchLog,
  onOpenSimulation,
  activeSimProgress,
}: LeaderboardModalProps) {
  const [tab, setTab] = useState<DashboardTab>('overview');
  const [providerFilter, setProviderFilter] = useState<ProviderFilter>('all');
  const [sortKey, setSortKey] = useState<SortKey>('winRate');
  const [expandedModelKey, setExpandedModelKey] = useState<string | null>(null);
  const [showZeroProviders, setShowZeroProviders] = useState(false);
  const [providerHealth, setProviderHealth] = useState<ProviderHealthMap | null>(null);
  const [checkingProvider, setCheckingProvider] = useState<ProviderId | null>(null);
  const [refreshingHealth, setRefreshingHealth] = useState(false);

  const loadProviderHealth = async () => {
    setRefreshingHealth(true);
    try {
      const resp = await fetch('/api/providers/health');
      if (resp.ok) {
        const data = (await resp.json()) as { health?: ProviderHealthMap };
        if (data.health) setProviderHealth(data.health);
      }
    } catch {
      // Ignore transient network errors
    } finally {
      setRefreshingHealth(false);
    }
  };

  const handleCheckProvider = async (provider: ProviderId) => {
    setCheckingProvider(provider);
    try {
      const resp = await fetch('/api/providers/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { health?: ProviderHealthMap };
        if (data.health) setProviderHealth(data.health);
      }
    } catch {
      // Ignore transient network errors
    } finally {
      setCheckingProvider(null);
    }
  };

  useEffect(() => {
    void loadProviderHealth();
  }, []);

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

  const summary = useMemo(() => computeModelRankings(archive), [archive]);

  const providerCards = useMemo(() => {
    const all: Array<{
      id: ProviderId;
      label: string;
      short: string;
      textClass: string;
      borderClass: string;
      bgClass: string;
      seatsPlayed: number;
      wins: number;
      winRate: number;
    }> = [
      {
        id: 'cloudflare',
        label: 'Cloudflare',
        short: 'CF',
        textClass: 'text-[#E8913A]',
        borderClass: 'border-[#E8913A]/22',
        bgClass: 'bg-[#171616]',
        ...summary.providerStats.cloudflare,
      },
      {
        id: 'openrouter',
        label: 'OpenRouter',
        short: 'OR',
        textClass: 'text-[#4AA8A0]',
        borderClass: 'border-[#4AA8A0]/22',
        bgClass: 'bg-[#12191C]',
        ...summary.providerStats.openrouter,
      },
      {
        id: 'nvidia',
        label: 'NVIDIA',
        short: 'NV',
        textClass: 'text-[#84C441]',
        borderClass: 'border-[#84C441]/22',
        bgClass: 'bg-[#141A15]',
        ...summary.providerStats.nvidia,
      },
      {
        id: 'google',
        label: 'Google AI',
        short: 'GM',
        textClass: 'text-[#60A5FA]',
        borderClass: 'border-[#60A5FA]/22',
        bgClass: 'bg-[#121927]',
        ...summary.providerStats.google,
      },
    ];
    return all;
  }, [summary.providerStats]);

  const activeProviderCards = providerCards.filter((p) => p.seatsPlayed > 0);
  const zeroProviderCards = providerCards.filter((p) => p.seatsPlayed === 0);

  const filteredModels = useMemo(() => {
    const base =
      providerFilter === 'all'
        ? summary.modelStats
        : summary.modelStats.filter((m) => m.provider === providerFilter);

    return [...base].sort((a, b) => {
      if (b[sortKey] !== a[sortKey]) return b[sortKey] - a[sortKey];
      if (b.winRate !== a.winRate) return b.winRate - a.winRate;
      if (b.wins !== a.wins) return b.wins - a.wins;
      return b.survivalRate - a.survivalRate;
    });
  }, [summary.modelStats, providerFilter, sortKey]);

  const maxDayCount = Math.max(1, ...summary.dayDistribution.map((d) => d.total));
  const survivedPct = pct(summary.causeOfDeath.survived, summary.causeOfDeath.totalSeats);
  const exiledPct = pct(summary.causeOfDeath.exiled, summary.causeOfDeath.totalSeats);
  const attackedPct = pct(summary.causeOfDeath.attacked, summary.causeOfDeath.totalSeats);
  const cursedPct = pct(summary.causeOfDeath.cursed, summary.causeOfDeath.totalSeats);
  const shotPct = pct(summary.causeOfDeath.shot, summary.causeOfDeath.totalSeats);
  const hasExtraDeaths = summary.causeOfDeath.cursed > 0 || summary.causeOfDeath.shot > 0;
  const topFamily = summary.familyStats[0] ?? null;

  const limitedProviders = useMemo(() => {
    if (!providerHealth) return [];
    return (['cloudflare', 'openrouter', 'nvidia', 'google'] as ProviderId[])
      .map((id) => providerHealth[id])
      .filter((entry) => entry && (entry.state === 'daily_limit' || entry.state === 'rate_limited'));
  }, [providerHealth]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#06090F]/90 backdrop-blur-sm p-0 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="leaderboard-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full h-[100dvh] sm:h-[88vh] sm:max-w-5xl rounded-none sm:rounded-2xl sm:border sm:border-[#DFC48C]/22 bg-[#0E131D] shadow-2xl flex flex-col overflow-hidden animate-soft-rise">
        {/* Ultra-slim 2-row Header (<= 84px total on mobile!) */}
        <header className="shrink-0 bg-[#121824] border-b border-[#F2ECE0]/10">
          {/* Row 1 (~44px): Title + count + mobile provider select + close */}
          <div className="px-3 sm:px-6 h-11 sm:h-13 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <BarChart3 className="w-4 h-4 sm:w-5 sm:h-5 text-[#DFC48C] shrink-0" aria-hidden="true" />
              <h2
                id="leaderboard-title"
                className="font-display text-sm sm:text-lg font-bold text-[#F6F0E4] whitespace-nowrap truncate"
              >
                戦歴
                <span className="hidden sm:inline">ダッシュボード</span>
              </h2>
              <span className="font-mono-tabular text-[11px] sm:text-xs text-[#A8B4C9] whitespace-nowrap shrink-0">
                · {summary.totalLiveMatches}戦
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {onOpenSimulation && (
                <button
                  type="button"
                  onClick={onOpenSimulation}
                  className={`inline-flex items-center gap-1.5 px-3 sm:px-3 min-h-[38px] sm:h-8 rounded-full text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap shrink-0 border ${
                    activeSimProgress?.running
                      ? 'bg-[#F0C975]/18 border-[#F0C975]/45 text-[#F5D68E]'
                      : 'bg-[#1C2436] border-[#F2ECE0]/14 text-[#E7E0D2] hover:border-[#F0C975]/45 hover:text-[#F5D68E]'
                  }`}
                >
                  {activeSimProgress?.running ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                  ) : (
                    <Layers className="w-3.5 h-3.5 text-[#F0C975] shrink-0" aria-hidden="true" />
                  )}
                  <span className="hidden sm:inline">
                    {activeSimProgress?.running
                      ? `模擬戦 ${activeSimProgress.done}/${activeSimProgress.total}`
                      : '一括模擬戦'}
                  </span>
                  <span className="sm:hidden font-mono-tabular">
                    {activeSimProgress?.running
                      ? `${activeSimProgress.done}/${activeSimProgress.total}`
                      : '模擬戦'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={onClose}
                aria-label="戦歴ダッシュボードを閉じる"
                className="w-10 h-10 sm:w-9 sm:h-9 rounded-full text-[#B8C4D8] hover:text-[#F6F0E4] hover:bg-[#F2ECE0]/10 transition-colors flex items-center justify-center shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Row 2 (~40px): Slim Tabs + Desktop Provider Filter */}
          {summary.totalLiveMatches > 0 && (
            <div className="px-3 sm:px-6 pb-2 sm:py-2 flex items-center justify-between gap-2 sm:border-t sm:border-[#F2ECE0]/8 sm:bg-[#101621]">
              <div
                role="tablist"
                aria-label="ダッシュボード表示切替"
                className="w-full sm:w-auto grid grid-cols-3 sm:inline-flex items-center gap-1 p-0.5 rounded-lg bg-[#0A0E15] border border-[#F2ECE0]/10"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'overview'}
                  onClick={() => setTab('overview')}
                  className={`inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 h-9 sm:h-8 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    tab === 'overview'
                      ? 'bg-[#253042] text-[#F5D68E]'
                      : 'text-[#A8B4C9] hover:text-[#F6F0E4]'
                  }`}
                >
                  <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>概要</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'rankings'}
                  onClick={() => setTab('rankings')}
                  className={`inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 h-9 sm:h-8 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    tab === 'rankings'
                      ? 'bg-[#253042] text-[#F5D68E]'
                      : 'text-[#A8B4C9] hover:text-[#F6F0E4]'
                  }`}
                >
                  <Trophy className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>ランキング</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'history'}
                  onClick={() => setTab('history')}
                  className={`inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 h-9 sm:h-8 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    tab === 'history'
                      ? 'bg-[#253042] text-[#F5D68E]'
                      : 'text-[#A8B4C9] hover:text-[#F6F0E4]'
                  }`}
                >
                  <History className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="font-mono-tabular">履歴 ({summary.recentMatches.length})</span>
                </button>
              </div>

              {tab !== 'history' && (
                <div
                  role="group"
                  aria-label="接続窓口で絞り込み"
                  className="hidden sm:inline-flex items-center gap-1 p-0.5 rounded-lg bg-[#0A0E15] border border-[#F2ECE0]/10"
                >
                  {PROVIDER_FILTER_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={providerFilter === opt.id}
                      onClick={() => setProviderFilter(opt.id)}
                      title={opt.label}
                      className={`px-2.5 h-8 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                        providerFilter === opt.id
                          ? 'bg-[#253042] text-[#F5D68E]'
                          : 'text-[#A8B4C9] hover:text-[#F6F0E4]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Mobile Touch-Friendly Provider Filter Chips (zero iOS auto-zoom!) */}
          {summary.totalLiveMatches > 0 && tab !== 'history' && (
            <div
              role="group"
              aria-label="接続窓口で絞り込み（モバイル）"
              className="sm:hidden px-3 pb-2 flex items-center gap-1.5 overflow-x-auto"
            >
              {PROVIDER_FILTER_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={providerFilter === opt.id}
                  onClick={() => setProviderFilter(opt.id)}
                  className={`shrink-0 px-3 min-h-[36px] rounded-full text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                    providerFilter === opt.id
                      ? 'bg-[#F0C975]/20 text-[#F5D68E] shadow-[inset_0_0_0_1px_rgba(240,201,117,0.5)]'
                      : 'bg-[#192030] text-[#CBD5E1]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </header>

        {/* Active Daily / Rate Limit Alert Strip (shown across all tabs only when triggered) */}
        {limitedProviders.length > 0 && (
          <div
            role="status"
            className="shrink-0 px-3 sm:px-6 py-2 bg-[#2B1519] border-b border-[#E05D62]/35 flex flex-wrap items-center justify-between gap-2 text-xs text-[#FAD1D5]"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-[#F87171] shrink-0" aria-hidden="true" />
              <div className="min-w-0 leading-snug">
                {limitedProviders.map((entry, idx) => {
                  const label = PROVIDER_META[entry.provider].label;
                  const resetStr = formatResetTimeJst(entry.resetAt);
                  const text =
                    entry.state === 'daily_limit'
                      ? `${label} がデイリー上限到達${resetStr ? `（${resetStr}頃リセット）` : ''}`
                      : `${label} が一時レート制限中${resetStr ? `（${resetStr}頃回復）` : ''}`;
                  return (
                    <span key={entry.provider} className={idx > 0 ? 'ml-2.5' : ''}>
                      <span className="font-semibold text-[#FFF1F2]">{text}</span>
                    </span>
                  );
                })}
              </div>
            </div>
            {tab !== 'overview' && (
              <button
                type="button"
                onClick={() => setTab('overview')}
                className="text-[11px] font-medium text-[#F5D68E] hover:underline whitespace-nowrap shrink-0"
              >
                稼働状況へ
              </button>
            )}
          </div>
        )}

        {summary.totalLiveMatches === 0 ? (
          <div className="flex-1 py-12 px-5 text-center flex flex-col items-center justify-center gap-3">
            <p className="font-display text-base sm:text-lg font-bold text-[#F6F0E4]">
              まだライブAI対局の戦績がありません
            </p>
            <p className="text-xs sm:text-sm text-[#A8B4C9] max-w-lg leading-relaxed">
              ライブAI対局を終局まで進めると、モデル別の勝率比較、役職別バランス、決着日数の分布、対局履歴が自動で可視化されます。
            </p>
            {onStartLive && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onStartLive();
                }}
                className="mt-2 px-6 py-2.5 rounded-full text-xs font-bold bg-[#F0C975] text-[#141008] hover:brightness-105 transition-all min-h-[44px]"
              >
                ライブAI対局を開始
              </button>
            )}
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto log-scroll p-3 sm:p-5 space-y-4">
            {/* OVERVIEW TAB — KPI strip lives exclusively here! */}
            {tab === 'overview' && (
              <div className="space-y-4">
                {/* Mobile compact horizontal-scroll KPI strip (height ~68px!) */}
                <div className="sm:hidden -mx-3 px-3 overflow-x-auto flex items-stretch gap-2 pb-1">
                  <div className="shrink-0 min-w-[126px] rounded-xl border border-[#F2ECE0]/10 bg-[#151C28] px-3 py-2.5">
                    <div className="text-[10.5px] text-[#A8B4C9]">通算ライブ対局</div>
                    <div className="mt-0.5 font-mono-tabular text-lg font-bold text-[#F6F0E4] leading-tight">
                      {summary.totalLiveMatches}
                      <span className="ml-0.5 text-[11px] font-normal text-[#A8B4C9]">戦</span>
                    </div>
                    <div className="text-[10px] font-mono-tabular text-[#CBD5E1] mt-0.5">
                      <span className="text-[#F5D68E]">村{summary.villageWins}</span>{' '}
                      <span className="text-[#F09296]">狼{summary.werewolfWins}</span>
                      {summary.foxWins > 0 && (
                        <>
                          {' '}
                          <span className="text-[#C79BFF]">狐{summary.foxWins}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="shrink-0 min-w-[116px] rounded-xl border border-[#F2ECE0]/10 bg-[#151C28] px-3 py-2.5">
                    <div className="text-[10.5px] text-[#A8B4C9]">平均決着日数</div>
                    <div className="mt-0.5 font-mono-tabular text-lg font-bold text-[#F6F0E4] leading-tight">
                      {summary.avgDays.toFixed(1)}
                      <span className="ml-0.5 text-[11px] font-normal text-[#A8B4C9]">日</span>
                    </div>
                    <div className="text-[10px] font-mono-tabular text-[#A8B4C9] mt-0.5">
                      {summary.minDays}〜{summary.maxDays}日
                    </div>
                  </div>

                  {topFamily && (
                    <div className="shrink-0 min-w-[140px] rounded-xl border border-[#F2ECE0]/10 bg-[#151C28] px-3 py-2.5">
                      <div className="text-[10.5px] text-[#A8B4C9]">最多勝系統</div>
                      <div className={`mt-0.5 text-sm font-bold truncate leading-tight ${topFamily.textClass}`}>
                        {topFamily.label}
                      </div>
                      <div className="text-[10px] font-mono-tabular text-[#CBD5E1] mt-0.5">
                        {topFamily.winRate.toFixed(1)}% ({topFamily.wins}/{topFamily.seatsPlayed})
                      </div>
                    </div>
                  )}

                  {activeProviderCards.map((p) => {
                    const h = providerHealth?.[p.id];
                    const badge = getHealthBadge(h);
                    const hasIssue = h && h.state !== 'ok' && h.state !== 'unconfigured';
                    return (
                      <div
                        key={p.id}
                        className={`shrink-0 min-w-[126px] rounded-xl border px-3 py-2.5 ${p.borderClass} ${p.bgClass}`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className={`text-[10.5px] font-medium ${p.textClass}`}>{p.label}</span>
                          {hasIssue && (
                            <span className={`px-1.5 py-0.5 rounded-full text-[9px] font-semibold leading-none whitespace-nowrap ${badge.className}`}>
                              {badge.label}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 font-mono-tabular text-lg font-bold text-[#F6F0E4] leading-tight">
                          {p.winRate.toFixed(1)}%
                        </div>
                        <div className="text-[10px] font-mono-tabular text-[#A8B4C9] mt-0.5">
                          {p.wins}/{p.seatsPlayed} 席
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop KPI Grid (only measured providers shown by default!) */}
                <div
                  className={`hidden sm:grid sm:grid-cols-3 gap-3 ${
                    activeProviderCards.length >= 4
                      ? 'lg:grid-cols-6'
                      : activeProviderCards.length === 3
                        ? 'lg:grid-cols-5'
                        : activeProviderCards.length === 2
                          ? 'lg:grid-cols-4'
                          : 'lg:grid-cols-3'
                  }`}
                >
                  <div className="rounded-xl border border-[#F2ECE0]/10 bg-[#151C28] p-3.5">
                    <div className="text-[11px] text-[#A8B4C9]">通算ライブ対局</div>
                    <div className="mt-1 flex items-baseline gap-1 font-mono-tabular">
                      <span className="text-xl font-semibold text-[#F6F0E4]">
                        {summary.totalLiveMatches}
                      </span>
                      <span className="text-xs text-[#A8B4C9]">戦</span>
                    </div>
                    <div className="mt-1 text-[10.5px] font-mono-tabular text-[#CBD5E1] flex flex-wrap gap-x-1.5">
                      <span className="text-[#F5D68E]">村{summary.villageWins}</span>
                      <span className="text-[#F09296]">狼{summary.werewolfWins}</span>
                      {summary.foxWins > 0 && <span className="text-[#C79BFF]">狐{summary.foxWins}</span>}
                    </div>
                  </div>

                  {activeProviderCards.map((p) => {
                    const h = providerHealth?.[p.id];
                    const badge = getHealthBadge(h);
                    const hasIssue = h && h.state !== 'ok' && h.state !== 'unconfigured';
                    return (
                      <div
                        key={p.id}
                        className={`rounded-xl border p-3.5 ${p.borderClass} ${p.bgClass}`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className={`text-[11px] font-medium ${p.textClass}`}>{p.label}</span>
                          {hasIssue && (
                            <span className={`px-1.5 py-0.5 rounded-full text-[9.5px] font-semibold leading-none whitespace-nowrap ${badge.className}`}>
                              {badge.label}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 font-mono-tabular text-xl font-semibold text-[#F6F0E4]">
                          {p.winRate.toFixed(1)}%
                        </div>
                        <div className="mt-1 text-[10.5px] font-mono-tabular text-[#A8B4C9]">
                          {p.wins}/{p.seatsPlayed} 席
                        </div>
                      </div>
                    );
                  })}

                  <div className="rounded-xl border border-[#F2ECE0]/10 bg-[#151C28] p-3.5">
                    <div className="text-[11px] text-[#A8B4C9]">平均決着日数</div>
                    <div className="mt-1 flex items-baseline gap-1 font-mono-tabular">
                      <span className="text-xl font-semibold text-[#F6F0E4]">
                        {summary.avgDays.toFixed(1)}
                      </span>
                      <span className="text-xs text-[#A8B4C9]">日</span>
                    </div>
                    <div className="mt-1 text-[10.5px] font-mono-tabular text-[#A8B4C9]">
                      {summary.minDays}〜{summary.maxDays}日
                    </div>
                  </div>
                </div>

                {/* Provider Live Health & Daily Limit Status Panel */}
                <section className="rounded-xl border border-[#F2ECE0]/10 bg-[#151C28] p-3.5 sm:p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-baseline gap-2 min-w-0">
                      <h3 className="font-display text-xs sm:text-sm font-bold text-[#F6F0E4] whitespace-nowrap">
                        接続窓口の稼働状況
                      </h3>
                      <span className="text-[10.5px] text-[#8E9BB2] hidden sm:inline">
                        本日のAPI上限・エラー状況
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void loadProviderHealth()}
                      disabled={refreshingHealth}
                      className="inline-flex items-center gap-1 px-3 min-h-[38px] sm:min-h-[30px] rounded-full text-[11px] text-[#C8D0DF] hover:text-[#F6F0E4] bg-[#1D2638] hover:bg-[#263249] transition-colors disabled:opacity-50 whitespace-nowrap"
                    >
                      <RefreshCw className={`w-3 h-3 ${refreshingHealth ? 'animate-spin' : ''}`} aria-hidden="true" />
                      <span>状態更新</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                    {providerCards.map((p) => {
                      const entry = providerHealth?.[p.id];
                      const badge = getHealthBadge(entry);
                      const resetStr = formatResetTimeJst(entry?.resetAt ?? null);
                      const isChecking = checkingProvider === p.id;
                      const isConfigured = entry ? entry.configured : p.seatsPlayed > 0;
                      const totalCallsToday = entry
                        ? entry.okCountToday + entry.rateLimitCountToday + entry.errorCountToday
                        : 0;
                      return (
                        <div
                          key={p.id}
                          className={`rounded-lg border px-3 py-2.5 flex flex-col justify-between gap-2 ${
                            entry?.state === 'daily_limit'
                              ? 'border-[#E05D62]/45 bg-[#241418]'
                              : entry?.state === 'rate_limited'
                                ? 'border-[#E8913A]/40 bg-[#221A12]'
                                : 'border-[#F2ECE0]/10 bg-[#101621]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className={`text-xs font-semibold ${p.textClass}`}>{p.label}</span>
                            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold leading-none whitespace-nowrap ${badge.className}`}>
                              <span className={`w-1.5 h-1.5 rounded-full ${badge.dotClass}`} aria-hidden="true" />
                              {badge.label}
                            </span>
                          </div>

                          <div className="space-y-1 text-[10.5px] leading-snug">
                            {entry?.state === 'daily_limit' ? (
                              <p className="text-[#FAD1D5]">
                                日次無料枠に到達{resetStr ? `（${resetStr}頃リセット）` : ''}
                              </p>
                            ) : entry?.state === 'rate_limited' ? (
                              <p className="text-[#F7C572]">
                                一時制限中{resetStr ? `（${resetStr}頃回復）` : ''}
                              </p>
                            ) : entry?.state === 'error' ? (
                              <p className="text-[#F0A3A7] line-clamp-2">
                                {entry.errorCode ?? 'ERROR'}: {entry.message ?? '接続エラー'}
                              </p>
                            ) : entry?.state === 'unconfigured' ? (
                              <p className="text-[#8E9BB2]">APIキー未設定</p>
                            ) : (
                              <p className="text-[#A8B4C9]">
                                {totalCallsToday > 0
                                  ? `本日 成功${entry?.okCountToday ?? 0} / 制限${entry?.rateLimitCountToday ?? 0} / エラー${entry?.errorCountToday ?? 0}`
                                  : '本日の呼び出し記録なし'}
                              </p>
                            )}
                          </div>

                          {isConfigured && (
                            <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#F2ECE0]/6">
                              <span className="font-mono-tabular text-[10px] text-[#7F8CA3]">
                                {entry?.lastSuccessAt
                                  ? `最終OK ${formatResetTimeJst(entry.lastSuccessAt)}`
                                  : entry?.lastErrorAt
                                    ? `最終ERR ${formatResetTimeJst(entry.lastErrorAt)}`
                                    : '未疎通'}
                              </span>
                              <button
                                type="button"
                                onClick={() => void handleCheckProvider(p.id)}
                                disabled={isChecking}
                                className="px-3 min-h-[36px] sm:min-h-0 sm:px-1.5 rounded-full text-[11px] sm:text-[10.5px] font-medium text-[#F5D68E] bg-[#F0C975]/12 sm:bg-transparent hover:underline disabled:opacity-50 whitespace-nowrap"
                              >
                                {isChecking ? '確認中…' : '疎通テスト'}
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* Collapsible note for unmeasured (0-game) providers */}
                {zeroProviderCards.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#8E9BB2]">
                    <button
                      type="button"
                      onClick={() => setShowZeroProviders((v) => !v)}
                      className="inline-flex items-center gap-1 hover:text-[#CBD5E1] transition-colors"
                    >
                      <span>未計測の窓口: {zeroProviderCards.map((p) => p.label).join('・')}</span>
                      {showZeroProviders ? (
                        <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                    </button>
                    {showZeroProviders && (
                      <span className="text-[#94A3B8]">
                        （ライブ完走データがまだ0戦のため勝率カードから省略中）
                      </span>
                    )}
                  </div>
                )}

                {/* Model Family Performance */}
                {summary.familyStats.length > 0 && (
                  <section className="rounded-xl border border-[#F2ECE0]/10 bg-[#151C28] p-4 sm:p-5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
                      <h3 className="font-display text-sm sm:text-base font-bold text-[#F6F0E4]">
                        モデル系統別の勝率
                      </h3>
                      <span className="text-[11px] text-[#A8B4C9]">
                        モデル開発元ごとに集計
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-5 gap-y-3">
                      {summary.familyStats.map((fam) => (
                        <div key={fam.family} className="space-y-1">
                          <div className="flex items-baseline justify-between gap-2 text-xs">
                            <span className={`font-medium truncate ${fam.textClass}`}>
                              {fam.label}
                            </span>
                            <span className="font-mono-tabular text-[11px] text-[#CBD5E1] shrink-0">
                              {fam.winRate.toFixed(1)}% ({fam.wins}/{fam.seatsPlayed})
                            </span>
                          </div>
                          <div className="h-2 w-full rounded-sm bg-[#0B1018] overflow-hidden">
                            <div
                              className="h-full rounded-sm transition-all duration-300"
                              style={{ width: `${fam.winRate}%`, backgroundColor: fam.barColor }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {/* Faction Win Share Strip */}
                <section className="rounded-xl border border-[#F2ECE0]/10 bg-[#151C28] p-4 sm:p-5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
                    <h3 className="font-display text-sm sm:text-base font-bold text-[#F6F0E4]">
                      陣営別の勝利バランス
                    </h3>
                    <div className="flex flex-wrap items-center gap-2.5 text-xs font-mono-tabular">
                      <span className="text-[#F5D68E]">
                        村人 {summary.villageWins}勝 ({summary.villageWinRate.toFixed(1)}%)
                      </span>
                      <span className="text-[#F2ECE0]/25" aria-hidden="true">/</span>
                      <span className="text-[#F09296]">
                        人狼 {summary.werewolfWins}勝 ({summary.werewolfWinRate.toFixed(1)}%)
                      </span>
                      {summary.foxWins > 0 && (
                        <>
                          <span className="text-[#F2ECE0]/25" aria-hidden="true">/</span>
                          <span className="text-[#C79BFF]">
                            妖狐 {summary.foxWins}勝 ({summary.foxWinRate.toFixed(1)}%)
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  <div
                    className="h-3.5 w-full rounded-full overflow-hidden flex bg-[#0B1018]"
                    role="img"
                    aria-label={`村人陣営 ${summary.villageWinRate.toFixed(1)}% / 人狼陣営 ${summary.werewolfWinRate.toFixed(1)}%${summary.foxWins > 0 ? ` / 妖狐陣営 ${summary.foxWinRate.toFixed(1)}%` : ''}`}
                  >
                    {summary.villageWins > 0 && (
                      <div className="h-full bg-[#DFC48C]" style={{ width: `${summary.villageWinRate}%` }} />
                    )}
                    {summary.werewolfWins > 0 && (
                      <div className="h-full bg-[#C84B4B]" style={{ width: `${summary.werewolfWinRate}%` }} />
                    )}
                    {summary.foxWins > 0 && (
                      <div className="h-full bg-[#9353D3]" style={{ width: `${summary.foxWinRate}%` }} />
                    )}
                  </div>
                </section>

                {/* 2-Column Primary Chart Row */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <section className="rounded-xl border border-[#F2ECE0]/10 bg-[#151C28] p-4 sm:p-5 flex flex-col">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
                      <h3 className="font-display text-sm sm:text-base font-bold text-[#F6F0E4]">
                        モデル別 勝率・生存率
                      </h3>
                      <div className="flex items-center gap-3 text-[11px] text-[#A8B4C9]">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2.5 h-2 rounded-[2px] bg-[#DFC48C]" aria-hidden="true" />
                          勝率
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2.5 h-2 rounded-[2px] bg-[#93B4D8]" aria-hidden="true" />
                          生存率
                        </span>
                      </div>
                    </div>

                    {filteredModels.length === 0 ? (
                      <div className="flex-1 flex items-center justify-center py-8 text-xs text-[#A8B4C9]">
                        選択した窓口の完走データはまだありません。
                      </div>
                    ) : (
                      <div className="space-y-3.5">
                        {filteredModels.map((row) => {
                          const pMeta = PROVIDER_META[row.provider];
                          return (
                            <div key={`${row.provider}:${row.modelId}`} className="space-y-1.5">
                              <div className="flex items-baseline justify-between gap-2 text-xs">
                                <div className="min-w-0 flex items-baseline gap-1.5">
                                  <span className="font-medium text-[#F6F0E4] truncate">
                                    {row.modelLabel}
                                  </span>
                                  <span className={`text-[10.5px] font-medium shrink-0 ${pMeta.textClass}`}>
                                    {pMeta.label}
                                  </span>
                                </div>
                                <span className="font-mono-tabular text-[11px] text-[#A8B4C9] shrink-0">
                                  {row.wins}/{row.games}勝
                                </span>
                              </div>

                              <div className="space-y-1">
                                <div className="flex items-center gap-2">
                                  <div className="relative flex-1 h-2.5 rounded-sm bg-[#0B1018] overflow-hidden">
                                    <span
                                      aria-hidden="true"
                                      className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-[#F2ECE0]/16"
                                    />
                                    <div
                                      className="relative h-full bg-[#DFC48C] rounded-sm"
                                      style={{ width: `${row.winRate}%` }}
                                    />
                                  </div>
                                  <span className="w-11 text-right font-mono-tabular text-[11px] font-semibold text-[#F6F0E4]">
                                    {row.winRate.toFixed(1)}%
                                  </span>
                                </div>

                                <div className="flex items-center gap-2">
                                  <div className="relative flex-1 h-2 rounded-sm bg-[#0B1018] overflow-hidden">
                                    <span
                                      aria-hidden="true"
                                      className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-[#F2ECE0]/16"
                                    />
                                    <div
                                      className="relative h-full bg-[#93B4D8] rounded-sm"
                                      style={{ width: `${row.survivalRate}%` }}
                                    />
                                  </div>
                                  <span className="w-11 text-right font-mono-tabular text-[11px] text-[#A8B4C9]">
                                    {row.survivalRate.toFixed(1)}%
                                  </span>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  <section className="rounded-xl border border-[#F2ECE0]/10 bg-[#151C28] p-4 sm:p-5 flex flex-col">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
                      <h3 className="font-display text-sm sm:text-base font-bold text-[#F6F0E4]">
                        役職別 勝率・生存率
                      </h3>
                      <span className="text-[11px] text-[#A8B4C9]">全ライブ対局</span>
                    </div>

                    <div className="divide-y divide-[#F2ECE0]/8">
                      {summary.roleStats.map((role) => {
                        const isWolf = role.faction === 'werewolf';
                        const isFox = role.faction === 'fox';
                        const factionText = isWolf ? '人狼陣営' : isFox ? '妖狐陣営' : '村人陣営';
                        const factionColor = isWolf
                          ? 'text-[#F09296]'
                          : isFox
                            ? 'text-[#C79BFF]'
                            : 'text-[#F5D68E]';
                        const barColor = isWolf
                          ? 'bg-[#C84B4B]'
                          : isFox
                            ? 'bg-[#9353D3]'
                            : 'bg-[#DFC48C]';
                        return (
                          <div key={role.role} className="py-2.5 first:pt-0 last:pb-0 space-y-1.5">
                            <div className="flex items-baseline justify-between gap-2 text-xs">
                              <div className="flex items-baseline gap-2">
                                <span className="font-medium text-[#F6F0E4]">{role.label}</span>
                                <span className={`text-[10px] ${factionColor}`}>{factionText}</span>
                              </div>
                              <div className="font-mono-tabular text-[11px] text-[#CBD5E1] flex items-baseline gap-2">
                                <span>{role.wins}/{role.games}勝</span>
                                <span className="text-[#A8B4C9]">生存 {role.survivalRate.toFixed(0)}%</span>
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <div className="flex-1 h-2.5 rounded-sm bg-[#0B1018] overflow-hidden">
                                <div
                                  className={`h-full rounded-sm ${barColor}`}
                                  style={{ width: `${role.winRate}%` }}
                                />
                              </div>
                              <span className="w-11 text-right font-mono-tabular text-[11px] font-semibold text-[#F6F0E4]">
                                {role.winRate.toFixed(1)}%
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                </div>

                {/* Secondary Analytics Row */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <section className="rounded-xl border border-[#F2ECE0]/10 bg-[#151C28] p-4 sm:p-5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
                      <h3 className="font-display text-sm sm:text-base font-bold text-[#F6F0E4]">
                        決着日数の分布
                      </h3>
                      <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-[#A8B4C9]">
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2.5 h-2 rounded-[2px] bg-[#DFC48C]" aria-hidden="true" />
                          村人
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2.5 h-2 rounded-[2px] bg-[#C84B4B]" aria-hidden="true" />
                          人狼
                        </span>
                        {summary.foxWins > 0 && (
                          <span className="inline-flex items-center gap-1">
                            <span className="w-2.5 h-2 rounded-[2px] bg-[#9353D3]" aria-hidden="true" />
                            妖狐
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="h-32 flex items-end justify-around gap-3 pt-4 border-b border-[#F2ECE0]/10 px-2">
                      {summary.dayDistribution.map((bucket) => {
                        const totalH = Math.max(12, Math.round((bucket.total / maxDayCount) * 100));
                        const wolfRatio = (bucket.werewolfWins / bucket.total) * 100;
                        const villageRatio = (bucket.villageWins / bucket.total) * 100;
                        const foxRatio = (bucket.foxWins / bucket.total) * 100;
                        return (
                          <div
                            key={bucket.day}
                            className="flex-1 max-w-[72px] h-full flex flex-col items-center justify-end gap-1.5"
                          >
                            <span className="font-mono-tabular text-[11px] text-[#DDD6C9]">
                              {bucket.total}戦
                            </span>
                            <div
                              className="w-full rounded-t-md overflow-hidden flex flex-col justify-end bg-[#0B1018]"
                              style={{ height: `${totalH}%` }}
                            >
                              {bucket.foxWins > 0 && (
                                <div className="w-full bg-[#9353D3]" style={{ height: `${foxRatio}%` }} />
                              )}
                              {bucket.werewolfWins > 0 && (
                                <div className="w-full bg-[#C84B4B]" style={{ height: `${wolfRatio}%` }} />
                              )}
                              {bucket.villageWins > 0 && (
                                <div className="w-full bg-[#DFC48C]" style={{ height: `${villageRatio}%` }} />
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <div className="flex items-center justify-around gap-3 pt-2 px-2">
                      {summary.dayDistribution.map((bucket) => (
                        <span
                          key={bucket.day}
                          className="flex-1 max-w-[72px] text-center font-mono-tabular text-[11px] text-[#A8B4C9]"
                        >
                          {bucket.label}
                        </span>
                      ))}
                    </div>
                  </section>

                  <section className="rounded-xl border border-[#F2ECE0]/10 bg-[#151C28] p-4 sm:p-5 flex flex-col justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
                        <h3 className="font-display text-sm sm:text-base font-bold text-[#F6F0E4]">
                          全席の生存・脱落内訳
                        </h3>
                        <span className="font-mono-tabular text-[11px] text-[#A8B4C9]">
                          延べ {summary.causeOfDeath.totalSeats} 席
                        </span>
                      </div>
                      <div className="h-3.5 w-full rounded-full overflow-hidden flex bg-[#0B1018]">
                        <div className="h-full bg-[#93B4D8]" style={{ width: `${survivedPct}%` }} />
                        <div className="h-full bg-[#E8913A]" style={{ width: `${exiledPct}%` }} />
                        <div className="h-full bg-[#C84B4B]" style={{ width: `${attackedPct}%` }} />
                        {cursedPct > 0 && (
                          <div className="h-full bg-[#9353D3]" style={{ width: `${cursedPct}%` }} />
                        )}
                        {shotPct > 0 && (
                          <div className="h-full bg-[#4AA8A0]" style={{ width: `${shotPct}%` }} />
                        )}
                      </div>
                    </div>

                    <div className="space-y-3">
                      <div className="grid grid-cols-3 gap-3 divide-x divide-[#F2ECE0]/10">
                        <div className="pr-2">
                          <div className="text-[11px] text-[#93B4D8]">終局生存</div>
                          <div className="mt-0.5 font-mono-tabular text-lg font-semibold text-[#F6F0E4]">
                            {summary.causeOfDeath.survived}
                            <span className="ml-1 text-[11px] font-normal text-[#A8B4C9]">席</span>
                          </div>
                          <div className="font-mono-tabular text-[11px] text-[#A8B4C9]">
                            {survivedPct.toFixed(1)}%
                          </div>
                        </div>
                        <div className="pl-3 pr-2">
                          <div className="text-[11px] text-[#E8913A]">昼の追放</div>
                          <div className="mt-0.5 font-mono-tabular text-lg font-semibold text-[#F6F0E4]">
                            {summary.causeOfDeath.exiled}
                            <span className="ml-1 text-[11px] font-normal text-[#A8B4C9]">席</span>
                          </div>
                          <div className="font-mono-tabular text-[11px] text-[#A8B4C9]">
                            {exiledPct.toFixed(1)}%
                          </div>
                        </div>
                        <div className="pl-3">
                          <div className="text-[11px] text-[#F09296]">夜の襲撃</div>
                          <div className="mt-0.5 font-mono-tabular text-lg font-semibold text-[#F6F0E4]">
                            {summary.causeOfDeath.attacked}
                            <span className="ml-1 text-[11px] font-normal text-[#A8B4C9]">席</span>
                          </div>
                          <div className="font-mono-tabular text-[11px] text-[#A8B4C9]">
                            {attackedPct.toFixed(1)}%
                          </div>
                        </div>
                      </div>
                      {hasExtraDeaths && (
                        <div className="pt-2 border-t border-[#F2ECE0]/8 flex flex-wrap items-center gap-4 text-[11px] font-mono-tabular text-[#CBD5E1]">
                          {summary.causeOfDeath.cursed > 0 && (
                            <span className="text-[#C79BFF]">
                              呪殺 {summary.causeOfDeath.cursed}席 ({cursedPct.toFixed(1)}%)
                            </span>
                          )}
                          {summary.causeOfDeath.shot > 0 && (
                            <span className="text-[#4AA8A0]">
                              道連れ {summary.causeOfDeath.shot}席 ({shotPct.toFixed(1)}%)
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </section>
                </div>
              </div>
            )}

            {/* RANKINGS TAB — ZERO KPI cards above! Starts immediately at #1 */}
            {tab === 'rankings' && (
              <div className="space-y-3 sm:space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono-tabular text-xs text-[#A8B4C9]">
                    {filteredModels.length}モデル表示中
                  </span>
                  <div
                    className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[#0A0E15] border border-[#F2ECE0]/10 text-[11px]"
                    role="group"
                    aria-label="並び替え基準"
                  >
                    {(
                      [
                        { id: 'winRate', label: '勝率' },
                        { id: 'survivalRate', label: '生存' },
                        { id: 'wins', label: '勝数' },
                        { id: 'games', label: '戦数' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={sortKey === opt.id}
                        onClick={() => setSortKey(opt.id)}
                        className={`px-3 min-h-[40px] sm:min-h-[28px] rounded-md transition-colors whitespace-nowrap ${
                          sortKey === opt.id
                            ? 'bg-[#253042] text-[#F5D68E] font-medium'
                            : 'text-[#A8B4C9] hover:text-[#F6F0E4]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredModels.length === 0 ? (
                  <div className="rounded-xl border border-[#F2ECE0]/10 bg-[#151C28] py-10 px-4 text-center text-xs text-[#A8B4C9]">
                    選択した窓口の完走データはまだありません。
                  </div>
                ) : (
                  <>
                    {/* Mobile High-Density 2-Row Accordion Cards (~60px collapsed → 5-7 visible at once!) */}
                    <div className="sm:hidden divide-y divide-[#F2ECE0]/8 rounded-xl border border-[#F2ECE0]/10 bg-[#151C28] overflow-hidden">
                      {filteredModels.map((row, idx) => {
                        const rowKey = `${row.provider}:${row.modelId}`;
                        const pMeta = PROVIDER_META[row.provider];
                        const isOpen = expandedModelKey === rowKey;
                        return (
                          <div key={rowKey}>
                            <button
                              type="button"
                              onClick={() => setExpandedModelKey(isOpen ? null : rowKey)}
                              aria-expanded={isOpen}
                              className="w-full px-3 py-2.5 text-left hover:bg-[#1B2434] transition-colors flex items-center justify-between gap-2 min-h-[58px]"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-baseline gap-1.5 min-w-0">
                                  <span className="font-mono-tabular text-xs font-bold text-[#F5D68E] shrink-0">
                                    #{idx + 1}
                                  </span>
                                  <span className="text-[13px] font-semibold text-[#F6F0E4] truncate">
                                    {row.modelLabel}
                                  </span>
                                </div>
                                <div className="mt-0.5 text-[11px] font-mono-tabular text-[#A8B4C9] flex items-center gap-1.5 truncate">
                                  <span className={`font-sans font-medium ${pMeta.textClass}`}>
                                    {pMeta.label}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span>{row.games}戦({row.wins}勝)</span>
                                  <span aria-hidden="true">·</span>
                                  <span>生存 {row.survivalRate.toFixed(1)}%</span>
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="font-mono-tabular text-[15px] font-bold text-[#F6F0E4]">
                                  {row.winRate.toFixed(1)}%
                                </span>
                                {isOpen ? (
                                  <ChevronUp className="w-4 h-4 text-[#A8B4C9]" aria-hidden="true" />
                                ) : (
                                  <ChevronDown className="w-4 h-4 text-[#A8B4C9]" aria-hidden="true" />
                                )}
                              </div>
                            </button>

                            {isOpen && (
                              <div className="px-3.5 pb-3 pt-1.5 bg-[#101621] border-t border-[#F2ECE0]/6 space-y-1.5 text-[11px] font-mono-tabular">
                                <div className="flex items-center justify-between text-[#CBD5E1]">
                                  <span>
                                    村人 {row.villageGames > 0 ? `${row.villageWins}/${row.villageGames}` : '—'}
                                  </span>
                                  <span>
                                    人狼 {row.wolfGames > 0 ? `${row.wolfWins}/${row.wolfGames}` : '—'}
                                  </span>
                                  <span>
                                    追放 {row.exiled} / 襲撃 {row.attacked}
                                  </span>
                                </div>
                                <div className="font-sans text-[10.5px] text-[#8E9BB2] truncate">
                                  ID: {row.modelId}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Desktop Ranking Table */}
                    <div className="hidden sm:block overflow-x-auto rounded-xl border border-[#F2ECE0]/10">
                      <table className="w-full text-left border-collapse text-sm">
                        <thead>
                          <tr className="border-b border-[#F2ECE0]/10 bg-[#171E2A] text-[11px] text-[#A8B4C9]">
                            <th className="py-2.5 px-4 font-medium">順位</th>
                            <th className="py-2.5 px-4 font-medium">モデル</th>
                            <th className="py-2.5 px-3 font-medium text-right">対局</th>
                            <th className="py-2.5 px-3 font-medium text-right">勝率</th>
                            <th className="py-2.5 px-3 font-medium text-right">生存率</th>
                            <th className="py-2.5 px-3 font-medium text-right">追放 / 襲撃</th>
                            <th className="py-2.5 px-3 font-medium text-right">村人陣営</th>
                            <th className="py-2.5 px-4 font-medium text-right">人狼陣営</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F2ECE0]/8 bg-[#151C28]">
                          {filteredModels.map((row, idx) => {
                            const pMeta = PROVIDER_META[row.provider];
                            return (
                              <tr
                                key={`${row.provider}:${row.modelId}`}
                                className="hover:bg-[#1B2434] transition-colors"
                              >
                                <td className="py-2.5 px-4 font-mono-tabular text-[#F5D68E] font-semibold">
                                  {idx + 1}
                                </td>
                                <td className="py-2.5 px-4">
                                  <div className="font-medium text-[#F6F0E4]">{row.modelLabel}</div>
                                  <div className="text-[11px] text-[#A8B4C9] flex items-center gap-1.5">
                                    <span className={`font-medium ${pMeta.textClass}`}>
                                      {pMeta.label}
                                    </span>
                                    <span aria-hidden="true">·</span>
                                    <span className="truncate max-w-[230px]">{row.modelId}</span>
                                  </div>
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono-tabular text-[#DDD6C9]">
                                  {row.games}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold text-[#F6F0E4]">
                                  {row.winRate.toFixed(1)}%
                                  <span className="ml-1 text-[11px] font-normal text-[#A8B4C9]">
                                    ({row.wins})
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono-tabular text-[#DDD6C9]">
                                  {row.survivalRate.toFixed(1)}%
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono-tabular text-[#A8B4C9]">
                                  {row.exiled} / {row.attacked}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono-tabular text-[#DDD6C9]">
                                  {row.villageGames > 0 ? `${row.villageWins}/${row.villageGames}` : '—'}
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono-tabular text-[#DDD6C9]">
                                  {row.wolfGames > 0 ? `${row.wolfWins}/${row.wolfGames}` : '—'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Model x Role Matrix */}
                    <section className="rounded-xl border border-[#F2ECE0]/10 bg-[#151C28] overflow-hidden">
                      <div className="px-3.5 sm:px-4 py-2.5 border-b border-[#F2ECE0]/8 flex flex-wrap items-baseline justify-between gap-2">
                        <h3 className="font-display text-xs sm:text-sm font-bold text-[#F6F0E4]">
                          モデル × 役職 勝敗マトリクス
                        </h3>
                        <span className="text-[11px] text-[#A8B4C9]">勝利数 / 担当回数</span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-[#F2ECE0]/8 bg-[#171E2A] text-[11px] text-[#A8B4C9]">
                              <th className="py-2 px-3 sm:px-4 font-medium whitespace-nowrap">モデル</th>
                              {ROLE_ORDER.map((role) => (
                                <th
                                  key={role}
                                  className="py-2 px-2.5 font-medium text-center whitespace-nowrap"
                                >
                                  {ROLE_META[role].label}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#F2ECE0]/8">
                            {filteredModels.map((row) => (
                              <tr key={`${row.provider}:${row.modelId}:mx`}>
                                <td className="py-2 px-3 sm:px-4 font-medium text-[#F6F0E4] whitespace-nowrap">
                                  {row.modelLabel}
                                </td>
                                {ROLE_ORDER.map((role) => {
                                  const cell = row.roleBreakdown[role];
                                  return (
                                    <td
                                      key={role}
                                      className={`py-2 px-2.5 text-center font-mono-tabular whitespace-nowrap ${matrixCellTone(
                                        cell.games,
                                        cell.wins
                                      )}`}
                                    >
                                      {cell.games > 0 ? `${cell.wins}/${cell.games}` : '—'}
                                    </td>
                                  );
                                })}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  </>
                )}
              </div>
            )}

            {/* HISTORY TAB — Starts immediately at newest match! */}
            {tab === 'history' && (
              <div className="space-y-2.5">
                <div className="divide-y divide-[#F2ECE0]/8 rounded-xl border border-[#F2ECE0]/10 bg-[#151C28] overflow-hidden">
                  {summary.recentMatches.map((match) => {
                    const isVillage = match.winner === 'village';
                    const isFox = match.winner === 'fox';
                    const winnerLabel = isVillage ? '村人勝利' : isFox ? '妖狐勝利' : '人狼勝利';
                    const winnerColor = isVillage
                      ? 'text-[#F5D68E]'
                      : isFox
                        ? 'text-[#C79BFF]'
                        : 'text-[#F09296]';
                    const dateLabel = new Date(match.endedAt).toLocaleString('ja-JP', {
                      month: 'numeric',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    });
                    const mvpWolf = match.players.find((p) => p.role === 'werewolf');
                    const presetText = match.villagePreset
                      ? VILLAGE_PRESETS[match.villagePreset]?.shortLabel ?? `${match.totalPlayers}人村`
                      : `${match.totalPlayers}人村`;
                    return (
                      <div
                        key={match.id}
                        className="px-3.5 py-3 flex items-center justify-between gap-2.5 hover:bg-[#1B2434] transition-colors"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                            <span className={`font-bold whitespace-nowrap ${winnerColor}`}>
                              {winnerLabel}
                            </span>
                            <span className="text-[#F6F0E4] font-medium whitespace-nowrap">
                              {presetText}
                            </span>
                            <span className="font-mono-tabular text-[#CBD5E1] whitespace-nowrap">
                              {match.totalDays}日
                            </span>
                            <span className="hidden sm:inline text-[#A8B4C9] whitespace-nowrap">
                              {MATCH_MODE_LABEL[match.matchMode]}
                            </span>
                            <span className="font-mono-tabular text-[11px] text-[#8E9BB2] whitespace-nowrap">
                              {dateLabel}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#A8B4C9] font-mono-tabular">
                            <span>生存 {match.survivors}/{match.totalPlayers}</span>
                            <span>·</span>
                            <span>{match.logCount}件</span>
                            {match.skippedTurns > 0 && (
                              <>
                                <span>·</span>
                                <span className="text-[#E8913A]">skip {match.skippedTurns}</span>
                              </>
                            )}
                            {mvpWolf && (
                              <>
                                <span className="hidden sm:inline">·</span>
                                <span className="hidden sm:inline font-sans text-[#CBD5E1]">
                                  人狼: {mvpWolf.name}（{mvpWolf.modelLabel}）
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        {onOpenMatchLog && (
                          <button
                            type="button"
                            onClick={() => onOpenMatchLog(match.id)}
                            className="inline-flex items-center gap-1 px-3 py-2 rounded-full text-xs font-medium text-[#F5D68E] bg-[#F0C975]/12 hover:bg-[#F0C975]/22 transition-colors whitespace-nowrap min-h-[40px] sm:min-h-[34px] shrink-0"
                          >
                            <span>ログ</span>
                            <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
