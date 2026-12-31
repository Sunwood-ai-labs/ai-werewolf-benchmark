import { useMemo, useState } from 'react';
import { ArrowUpRight, BarChart3, History, Trophy, X } from 'lucide-react';
import { MODEL_FAMILY_META, PROVIDER_META, ROLE_META, VILLAGE_PRESETS } from '../game/models';
import { ROLE_ORDER, computeModelRankings } from '../game/rankings';
import type { MatchArchiveEntry, MatchMode, ProviderId } from '../game/types';

type DashboardTab = 'overview' | 'rankings' | 'history';
type ProviderFilter = 'all' | ProviderId;
type SortKey = 'winRate' | 'survivalRate' | 'games' | 'wins';

interface LeaderboardModalProps {
  archive: MatchArchiveEntry[];
  onClose: () => void;
  onStartLive?: () => void;
  onOpenMatchLog?: (matchId: string) => void;
}

const MATCH_MODE_LABEL: Record<MatchMode, string> = {
  all_versus: '混合編成',
  tri_versus: '3窓口混合',
  versus: 'CF+OR混合',
  cloudflare_only: 'CF経由',
  openrouter_only: 'OR経由',
  nvidia_only: 'NV経由',
  google_only: 'GM経由',
};

function pct(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 1000) / 10 : 0;
}

function matrixCellTone(games: number, wins: number): string {
  if (games === 0) return 'text-[#6D7686]';
  const rate = wins / games;
  if (rate >= 0.75) return 'bg-[#DFC48C]/18 text-[#F3DFB3]';
  if (rate >= 0.5) return 'bg-[#93B4D8]/16 text-[#D6E6F7]';
  if (rate > 0) return 'bg-[#F2ECE0]/8 text-[#D8D1C5]';
  return 'bg-[#C84B4B]/12 text-[#E6A0A0]';
}

export function LeaderboardModal({
  archive,
  onClose,
  onStartLive,
  onOpenMatchLog,
}: LeaderboardModalProps) {
  const [tab, setTab] = useState<DashboardTab>('overview');
  const [providerFilter, setProviderFilter] = useState<ProviderFilter>('all');
  const [sortKey, setSortKey] = useState<SortKey>('winRate');

  const summary = useMemo(() => computeModelRankings(archive), [archive]);
  const cf = summary.providerStats.cloudflare;
  const or = summary.providerStats.openrouter;
  const nv = summary.providerStats.nvidia;
  const gm = summary.providerStats.google;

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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#080B10]/86 p-2.5 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="leaderboard-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-5xl h-[92dvh] sm:h-[88vh] rounded-2xl border border-[#DFC48C]/22 bg-[#111620] shadow-2xl flex flex-col overflow-hidden animate-soft-rise">
        {/* Top Modal Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-[#F2ECE0]/10 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <BarChart3 className="w-5 h-5 text-[#DFC48C] shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2
                id="leaderboard-title"
                className="font-display text-base sm:text-xl font-bold text-[#F2ECE0] whitespace-nowrap truncate"
              >
                戦歴ダッシュボード
              </h2>
              <p className="mt-0.5 text-[11px] sm:text-xs text-[#A8B0BE] whitespace-nowrap truncate font-mono-tabular">
                ライブAI対局のみ集計 · 通算 {summary.totalLiveMatches} 戦
                <span className="hidden sm:inline"> · 延べ {summary.totalSeatsPlayed} 席</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="戦歴ダッシュボードを閉じる"
            className="p-2 rounded-lg text-[#A8B0BE] hover:text-[#F2ECE0] hover:bg-[#F2ECE0]/8 transition-colors shrink-0 min-w-[40px] min-h-[40px] flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {summary.totalLiveMatches === 0 ? (
          <div className="flex-1 py-12 sm:py-16 px-5 sm:px-6 text-center flex flex-col items-center justify-center gap-3">
            <p className="font-display text-base sm:text-lg font-bold text-[#F2ECE0]">
              まだライブAI対局の戦績がありません
            </p>
            <p className="text-xs sm:text-sm text-[#A8B0BE] max-w-lg leading-relaxed">
              台本なしのライブAI対局を終局まで進めると、モデル別の勝率比較、役職別バランス、決着日数の分布、対局履歴が自動で可視化されます。
            </p>
            {onStartLive && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onStartLive();
                }}
                className="mt-2 px-5 py-2.5 rounded-lg text-xs font-bold bg-[#DFC48C] text-[#0E131B] hover:bg-[#EBD5A5] transition-colors min-h-[42px]"
              >
                ライブAI対局を開始
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Navigation Tabs + Provider Filter Bar */}
            <div className="px-4 sm:px-6 py-2.5 border-b border-[#F2ECE0]/8 bg-[#131924] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 shrink-0">
              <div
                role="tablist"
                aria-label="ダッシュボード表示切替"
                className="grid grid-cols-3 sm:inline-flex items-center gap-1 p-1 rounded-lg bg-[#0D121A] border border-[#F2ECE0]/10"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'overview'}
                  onClick={() => setTab('overview')}
                  className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap min-h-[42px] sm:min-h-[34px] ${
                    tab === 'overview'
                      ? 'bg-[#253042] text-[#F2ECE0]'
                      : 'text-[#A8B0BE] hover:text-[#F2ECE0]'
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
                  className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap min-h-[42px] sm:min-h-[34px] ${
                    tab === 'rankings'
                      ? 'bg-[#253042] text-[#F2ECE0]'
                      : 'text-[#A8B0BE] hover:text-[#F2ECE0]'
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
                  className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap min-h-[42px] sm:min-h-[34px] ${
                    tab === 'history'
                      ? 'bg-[#253042] text-[#F2ECE0]'
                      : 'text-[#A8B0BE] hover:text-[#F2ECE0]'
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
                  className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#0D121A] border border-[#F2ECE0]/10 self-start sm:self-auto"
                >
                  <span className="px-1.5 text-[10px] text-[#7F8A9C] whitespace-nowrap">窓口</span>
                  {(
                    [
                      { id: 'all', label: 'すべて' },
                      { id: 'cloudflare', label: 'CF' },
                      { id: 'openrouter', label: 'OR' },
                      { id: 'nvidia', label: 'NV' },
                      { id: 'google', label: 'GM' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={providerFilter === opt.id}
                      onClick={() => setProviderFilter(opt.id)}
                      className={`px-3 sm:px-2.5 py-1.5 sm:py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap min-h-[38px] sm:min-h-[30px] ${
                        providerFilter === opt.id
                          ? 'bg-[#253042] text-[#DFC48C]'
                          : 'text-[#A8B0BE] hover:text-[#F2ECE0]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto log-scroll p-4 sm:p-6 space-y-5">
              {/* Top 6-Column KPI Strip (single-elevation hairline) */}
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3">
                <div className="rounded-xl border border-[#F2ECE0]/10 bg-[#151B26] p-3.5">
                  <div className="text-[11px] text-[#A8B0BE]">通算ライブ対局</div>
                  <div className="mt-1 flex items-baseline gap-1 font-mono-tabular">
                    <span className="text-xl font-semibold text-[#F2ECE0]">
                      {summary.totalLiveMatches}
                    </span>
                    <span className="text-xs text-[#A8B0BE]">戦</span>
                  </div>
                  <div className="mt-1 text-[10px] font-mono-tabular text-[#C8D0DC] flex flex-wrap items-center gap-x-1.5">
                    <span className="text-[#DFC48C]">村{summary.villageWins}</span>
                    <span className="text-[#E27B7B]">狼{summary.werewolfWins}</span>
                    {summary.foxWins > 0 && <span className="text-[#C084FC]">狐{summary.foxWins}</span>}
                  </div>
                </div>

                <div className="rounded-xl border border-[#E8913A]/20 bg-[#171616] p-3.5">
                  <div className="text-[11px] text-[#E8913A] font-medium">CF経由</div>
                  <div className="mt-1 font-mono-tabular text-xl font-semibold text-[#F2ECE0]">
                    {cf.seatsPlayed > 0 ? `${cf.winRate.toFixed(1)}%` : '—'}
                  </div>
                  <div className="mt-1 text-[10px] font-mono-tabular text-[#A8B0BE]">
                    {cf.seatsPlayed > 0 ? `${cf.wins}/${cf.seatsPlayed} 席` : '未完走'}
                  </div>
                </div>

                <div className="rounded-xl border border-[#4AA8A0]/20 bg-[#12191C] p-3.5">
                  <div className="text-[11px] text-[#4AA8A0] font-medium">OR経由</div>
                  <div className="mt-1 font-mono-tabular text-xl font-semibold text-[#F2ECE0]">
                    {or.seatsPlayed > 0 ? `${or.winRate.toFixed(1)}%` : '—'}
                  </div>
                  <div className="mt-1 text-[10px] font-mono-tabular text-[#A8B0BE]">
                    {or.seatsPlayed > 0 ? `${or.wins}/${or.seatsPlayed} 席` : '未完走'}
                  </div>
                </div>

                <div className="rounded-xl border border-[#84C441]/20 bg-[#141A15] p-3.5">
                  <div className="text-[11px] text-[#84C441] font-medium">NV経由</div>
                  <div className="mt-1 font-mono-tabular text-xl font-semibold text-[#F2ECE0]">
                    {nv.seatsPlayed > 0 ? `${nv.winRate.toFixed(1)}%` : '—'}
                  </div>
                  <div className="mt-1 text-[10px] font-mono-tabular text-[#A8B0BE]">
                    {nv.seatsPlayed > 0 ? `${nv.wins}/${nv.seatsPlayed} 席` : '未完走'}
                  </div>
                </div>

                <div className="rounded-xl border border-[#60A5FA]/20 bg-[#121927] p-3.5">
                  <div className="text-[11px] text-[#60A5FA] font-medium">GM経由</div>
                  <div className="mt-1 font-mono-tabular text-xl font-semibold text-[#F2ECE0]">
                    {gm.seatsPlayed > 0 ? `${gm.winRate.toFixed(1)}%` : '—'}
                  </div>
                  <div className="mt-1 text-[10px] font-mono-tabular text-[#A8B0BE]">
                    {gm.seatsPlayed > 0 ? `${gm.wins}/${gm.seatsPlayed} 席` : '未完走'}
                  </div>
                </div>

                <div className="rounded-xl border border-[#F2ECE0]/10 bg-[#151B26] p-3.5">
                  <div className="text-[11px] text-[#A8B0BE]">平均決着日数</div>
                  <div className="mt-1 flex items-baseline gap-1 font-mono-tabular">
                    <span className="text-xl font-semibold text-[#F2ECE0]">
                      {summary.avgDays.toFixed(1)}
                    </span>
                    <span className="text-xs text-[#A8B0BE]">日</span>
                  </div>
                  <div className="mt-1 text-[10px] font-mono-tabular text-[#A8B0BE]">
                    {summary.minDays}〜{summary.maxDays}日
                  </div>
                </div>
              </div>

              {/* OVERVIEW TAB */}
              {tab === 'overview' && (
                <div className="space-y-4 sm:space-y-5">
                  {/* Model Family Performance (actual AI model developers, not API hosts) */}
                  {summary.familyStats.length > 0 && (
                    <section className="rounded-xl border border-[#F2ECE0]/10 bg-[#151B26] p-4 sm:p-5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
                        <h3 className="font-display text-sm sm:text-base font-bold text-[#F2ECE0]">
                          モデル系統別の勝率
                        </h3>
                        <span className="text-[11px] text-[#A8B0BE]">
                          API経由先ではなくモデル開発元ごとに集計
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-5 gap-y-3">
                        {summary.familyStats.map((fam) => (
                          <div key={fam.family} className="space-y-1">
                            <div className="flex items-baseline justify-between gap-2 text-xs">
                              <span className={`font-medium truncate ${fam.textClass}`}>
                                {fam.label}
                              </span>
                              <span className="font-mono-tabular text-[11px] text-[#C8D0DC] shrink-0">
                                {fam.winRate.toFixed(1)}% ({fam.wins}/{fam.seatsPlayed})
                              </span>
                            </div>
                            <div className="h-2 w-full rounded-sm bg-[#0D121A] overflow-hidden">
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
                  <section className="rounded-xl border border-[#F2ECE0]/10 bg-[#151B26] p-4 sm:p-5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
                      <h3 className="font-display text-sm sm:text-base font-bold text-[#F2ECE0]">
                        陣営別の勝利バランス
                      </h3>
                      <div className="flex flex-wrap items-center gap-3 text-xs font-mono-tabular">
                        <span className="text-[#DFC48C]">
                          村人 {summary.villageWins}勝 ({summary.villageWinRate.toFixed(1)}%)
                        </span>
                        <span className="text-[#F2ECE0]/25" aria-hidden="true">/</span>
                        <span className="text-[#E27B7B]">
                          人狼 {summary.werewolfWins}勝 ({summary.werewolfWinRate.toFixed(1)}%)
                        </span>
                        {summary.foxWins > 0 && (
                          <>
                            <span className="text-[#F2ECE0]/25" aria-hidden="true">/</span>
                            <span className="text-[#C084FC]">
                              妖狐 {summary.foxWins}勝 ({summary.foxWinRate.toFixed(1)}%)
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    <div
                      className="h-3.5 w-full rounded-full overflow-hidden flex bg-[#0D121A]"
                      role="img"
                      aria-label={`村人陣営 ${summary.villageWinRate.toFixed(1)}% / 人狼陣営 ${summary.werewolfWinRate.toFixed(1)}%${summary.foxWins > 0 ? ` / 妖狐陣営 ${summary.foxWinRate.toFixed(1)}%` : ''}`}
                    >
                      {summary.villageWins > 0 && (
                        <div
                          className="h-full bg-[#DFC48C] transition-all duration-300"
                          style={{ width: `${summary.villageWinRate}%` }}
                        />
                      )}
                      {summary.werewolfWins > 0 && (
                        <div
                          className="h-full bg-[#C84B4B] transition-all duration-300"
                          style={{ width: `${summary.werewolfWinRate}%` }}
                        />
                      )}
                      {summary.foxWins > 0 && (
                        <div
                          className="h-full bg-[#9353D3] transition-all duration-300"
                          style={{ width: `${summary.foxWinRate}%` }}
                        />
                      )}
                    </div>
                  </section>

                  {/* 2-Column Primary Chart Row */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {/* Model Win Rate vs Survival Rate Chart */}
                    <section className="rounded-xl border border-[#F2ECE0]/10 bg-[#151B26] p-4 sm:p-5 flex flex-col">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
                        <h3 className="font-display text-sm sm:text-base font-bold text-[#F2ECE0]">
                          モデル別 勝率・生存率
                        </h3>
                        <div className="flex items-center gap-3 text-[11px] text-[#A8B0BE]">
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
                        <div className="flex-1 flex items-center justify-center py-8 text-xs text-[#A8B0BE]">
                          選択したプロバイダーの完走データはまだありません。
                        </div>
                      ) : (
                        <div className="space-y-4">
                          {filteredModels.map((row) => {
                            const pMeta = PROVIDER_META[row.provider];
                            return (
                              <div key={`${row.provider}:${row.modelId}`} className="space-y-1.5">
                                <div className="flex items-baseline justify-between gap-2 text-xs">
                                  <div className="min-w-0 flex items-baseline gap-1.5">
                                    <span className="font-medium text-[#F2ECE0] truncate">
                                      {row.modelLabel}
                                    </span>
                                    <span
                                      className={`font-mono-tabular text-[10px] font-semibold shrink-0 ${pMeta.textClass}`}
                                    >
                                      {pMeta.shortLabel}
                                    </span>
                                  </div>
                                  <span className="font-mono-tabular text-[11px] text-[#A8B0BE] shrink-0">
                                    {row.wins}/{row.games}勝
                                  </span>
                                </div>

                                <div className="space-y-1">
                                  <div className="flex items-center gap-2">
                                    <div className="relative flex-1 h-2.5 rounded-sm bg-[#0D121A] overflow-hidden">
                                      <span
                                        aria-hidden="true"
                                        className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-[#F2ECE0]/16"
                                      />
                                      <div
                                        className="relative h-full bg-[#DFC48C] rounded-sm transition-all duration-300"
                                        style={{ width: `${row.winRate}%` }}
                                      />
                                    </div>
                                    <span className="w-11 text-right font-mono-tabular text-[11px] font-semibold text-[#F2ECE0]">
                                      {row.winRate.toFixed(1)}%
                                    </span>
                                  </div>

                                  <div className="flex items-center gap-2">
                                    <div className="relative flex-1 h-2.5 rounded-sm bg-[#0D121A] overflow-hidden">
                                      <span
                                        aria-hidden="true"
                                        className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-[#F2ECE0]/16"
                                      />
                                      <div
                                        className="relative h-full bg-[#93B4D8] rounded-sm transition-all duration-300"
                                        style={{ width: `${row.survivalRate}%` }}
                                      />
                                    </div>
                                    <span className="w-11 text-right font-mono-tabular text-[11px] text-[#A8B0BE]">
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

                    {/* Role Win Rate Breakdown Chart */}
                    <section className="rounded-xl border border-[#F2ECE0]/10 bg-[#151B26] p-4 sm:p-5 flex flex-col">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
                        <h3 className="font-display text-sm sm:text-base font-bold text-[#F2ECE0]">
                          役職別 勝率・生存率
                        </h3>
                        <span className="text-[11px] text-[#A8B0BE]">全ライブ対局</span>
                      </div>

                      <div className="divide-y divide-[#F2ECE0]/8">
                        {summary.roleStats.map((role) => {
                          const isWolf = role.faction === 'werewolf';
                          const isFox = role.faction === 'fox';
                          const factionText = isWolf ? '人狼陣営' : isFox ? '妖狐陣営' : '村人陣営';
                          const factionColor = isWolf ? 'text-[#E27B7B]' : isFox ? 'text-[#C084FC]' : 'text-[#DFC48C]';
                          const barColor = isWolf ? 'bg-[#C84B4B]' : isFox ? 'bg-[#9353D3]' : 'bg-[#DFC48C]';
                          return (
                            <div key={role.role} className="py-2.5 first:pt-0 last:pb-0 space-y-1.5">
                              <div className="flex items-baseline justify-between gap-2 text-xs">
                                <div className="flex items-baseline gap-2">
                                  <span className="font-medium text-[#F2ECE0]">{role.label}</span>
                                  <span className={`text-[10px] ${factionColor}`}>
                                    {factionText}
                                  </span>
                                </div>
                                <div className="font-mono-tabular text-[11px] text-[#C8D0DC] flex items-baseline gap-2">
                                  <span>{role.wins}/{role.games}勝</span>
                                  <span className="text-[#A8B0BE]">生存 {role.survivalRate.toFixed(0)}%</span>
                                </div>
                              </div>
                              <div className="flex items-center gap-2">
                                <div className="flex-1 h-2.5 rounded-sm bg-[#0D121A] overflow-hidden">
                                  <div
                                    className={`h-full rounded-sm transition-all duration-300 ${barColor}`}
                                    style={{ width: `${role.winRate}%` }}
                                  />
                                </div>
                                <span className="w-11 text-right font-mono-tabular text-[11px] font-semibold text-[#F2ECE0]">
                                  {role.winRate.toFixed(1)}%
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  </div>

                  {/* 2-Column Secondary Analytics Row */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {/* Day Length Distribution Histogram */}
                    <section className="rounded-xl border border-[#F2ECE0]/10 bg-[#151B26] p-4 sm:p-5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
                        <h3 className="font-display text-sm sm:text-base font-bold text-[#F2ECE0]">
                          決着日数の分布
                        </h3>
                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#A8B0BE]">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2 rounded-[2px] bg-[#DFC48C]" aria-hidden="true" />
                            村人勝利
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2 rounded-[2px] bg-[#C84B4B]" aria-hidden="true" />
                            人狼勝利
                          </span>
                          {summary.foxWins > 0 && (
                            <span className="inline-flex items-center gap-1.5">
                              <span className="w-2.5 h-2 rounded-[2px] bg-[#9353D3]" aria-hidden="true" />
                              妖狐勝利
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="h-36 flex items-end justify-around gap-3 pt-4 border-b border-[#F2ECE0]/10 px-2">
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
                              <span className="font-mono-tabular text-[11px] text-[#D8D1C5]">
                                {bucket.total}戦
                              </span>
                              <div
                                className="w-full rounded-t-md overflow-hidden flex flex-col justify-end bg-[#0D121A]"
                                style={{ height: `${totalH}%` }}
                                title={`${bucket.label}決着: 村人${bucket.villageWins}勝 / 人狼${bucket.werewolfWins}勝${bucket.foxWins > 0 ? ` / 妖狐${bucket.foxWins}勝` : ''}`}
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
                            className="flex-1 max-w-[72px] text-center font-mono-tabular text-[11px] text-[#A8B0BE]"
                          >
                            {bucket.label}
                          </span>
                        ))}
                      </div>
                    </section>

                    {/* Cause of Death / Survival Breakdown */}
                    <section className="rounded-xl border border-[#F2ECE0]/10 bg-[#151B26] p-4 sm:p-5 flex flex-col justify-between gap-4">
                      <div>
                        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
                          <h3 className="font-display text-sm sm:text-base font-bold text-[#F2ECE0]">
                            全席の生存・脱落内訳
                          </h3>
                          <span className="font-mono-tabular text-[11px] text-[#A8B0BE]">
                            延べ {summary.causeOfDeath.totalSeats} 席
                          </span>
                        </div>
                        <div
                          className="h-4 w-full rounded-full overflow-hidden flex bg-[#0D121A]"
                          role="img"
                          aria-label={`生存 ${survivedPct}% / 追放 ${exiledPct}% / 襲撃 ${attackedPct}%${hasExtraDeaths ? ` / 呪殺・道連れ ${(cursedPct + shotPct).toFixed(1)}%` : ''}`}
                        >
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
                            <div className="mt-1 font-mono-tabular text-lg font-semibold text-[#F2ECE0]">
                              {summary.causeOfDeath.survived}
                              <span className="ml-1 text-[11px] font-normal text-[#A8B0BE]">席</span>
                            </div>
                            <div className="font-mono-tabular text-[11px] text-[#A8B0BE]">
                              {survivedPct.toFixed(1)}%
                            </div>
                          </div>
                          <div className="pl-3 pr-2">
                            <div className="text-[11px] text-[#E8913A]">昼の追放</div>
                            <div className="mt-1 font-mono-tabular text-lg font-semibold text-[#F2ECE0]">
                              {summary.causeOfDeath.exiled}
                              <span className="ml-1 text-[11px] font-normal text-[#A8B0BE]">席</span>
                            </div>
                            <div className="font-mono-tabular text-[11px] text-[#A8B0BE]">
                              {exiledPct.toFixed(1)}%
                            </div>
                          </div>
                          <div className="pl-3">
                            <div className="text-[11px] text-[#E27B7B]">夜の襲撃</div>
                            <div className="mt-1 font-mono-tabular text-lg font-semibold text-[#F2ECE0]">
                              {summary.causeOfDeath.attacked}
                              <span className="ml-1 text-[11px] font-normal text-[#A8B0BE]">席</span>
                            </div>
                            <div className="font-mono-tabular text-[11px] text-[#A8B0BE]">
                              {attackedPct.toFixed(1)}%
                            </div>
                          </div>
                        </div>
                        {hasExtraDeaths && (
                          <div className="pt-2 border-t border-[#F2ECE0]/8 flex flex-wrap items-center gap-4 text-[11px] font-mono-tabular text-[#C8D0DC]">
                            {summary.causeOfDeath.cursed > 0 && (
                              <span className="text-[#C084FC]">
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

              {/* RANKINGS TAB */}
              {tab === 'rankings' && (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-sm sm:text-base font-bold text-[#F2ECE0]">
                      モデル別 成績一覧
                    </h3>
                    <div
                      className="inline-flex items-center gap-1 text-[11px]"
                      role="group"
                      aria-label="並び替え基準"
                    >
                      <span className="text-[#A8B0BE] mr-1">並替:</span>
                      {(
                        [
                          { id: 'winRate', label: '勝率' },
                          { id: 'survivalRate', label: '生存率' },
                          { id: 'wins', label: '勝利数' },
                          { id: 'games', label: '対局数' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={sortKey === opt.id}
                          onClick={() => setSortKey(opt.id)}
                          className={`px-2 py-1 rounded-md transition-colors whitespace-nowrap ${
                            sortKey === opt.id
                              ? 'bg-[#253042] text-[#DFC48C] font-medium'
                              : 'text-[#A8B0BE] hover:text-[#F2ECE0]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {filteredModels.length === 0 ? (
                    <div className="rounded-xl border border-[#F2ECE0]/10 bg-[#151B26] py-10 px-4 text-center text-xs text-[#A8B0BE]">
                      選択したプロバイダーの完走データはまだありません。
                    </div>
                  ) : (
                    <>
                      {/* Mobile Ranking Cards */}
                      <div className="sm:hidden space-y-2.5">
                        {filteredModels.map((row, idx) => {
                          const pMeta = PROVIDER_META[row.provider];
                          return (
                            <div
                              key={`${row.provider}:${row.modelId}`}
                              className="rounded-xl border border-[#F2ECE0]/10 bg-[#151B26] p-3.5"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-baseline gap-2 min-w-0">
                                  <span className="font-mono-tabular text-sm font-bold text-[#DFC48C] shrink-0">
                                    #{idx + 1}
                                  </span>
                                  <div className="min-w-0">
                                    <div className="text-sm font-medium text-[#F2ECE0] truncate">
                                      {row.modelLabel}
                                    </div>
                                    <div className="text-[11px] text-[#A8B0BE] flex items-center gap-1">
                                      <span
                                        className={`font-mono-tabular font-semibold ${pMeta.textClass}`}
                                      >
                                        {pMeta.shortLabel}
                                      </span>
                                      <span aria-hidden="true">·</span>
                                      <span className="font-mono-tabular">{row.games}戦</span>
                                    </div>
                                  </div>
                                </div>
                                <div className="text-right font-mono-tabular shrink-0">
                                  <div className="text-base font-semibold text-[#F2ECE0]">
                                    {row.winRate.toFixed(1)}%
                                  </div>
                                  <div className="text-[10px] text-[#A8B0BE]">{row.wins}勝</div>
                                </div>
                              </div>
                              <div className="mt-2.5 pt-2 border-t border-[#F2ECE0]/8 flex items-center justify-between text-[11px] text-[#C8D0DC] font-mono-tabular">
                                <span>生存 {row.survivalRate.toFixed(1)}%</span>
                                <span>追放 {row.exiled} · 襲撃 {row.attacked}</span>
                              </div>
                              <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#A8B0BE] font-mono-tabular">
                                <span>村人 {row.villageGames > 0 ? `${row.villageWins}/${row.villageGames}` : '-'}</span>
                                <span>人狼 {row.wolfGames > 0 ? `${row.wolfWins}/${row.wolfGames}` : '-'}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Desktop Ranking Table */}
                      <div className="hidden sm:block overflow-x-auto rounded-xl border border-[#F2ECE0]/10">
                        <table className="w-full text-left border-collapse text-sm">
                          <thead>
                            <tr className="border-b border-[#F2ECE0]/10 bg-[#171E2A] text-[11px] text-[#A8B0BE]">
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
                          <tbody className="divide-y divide-[#F2ECE0]/8 bg-[#151B26]">
                            {filteredModels.map((row, idx) => {
                              const pMeta = PROVIDER_META[row.provider];
                              return (
                                <tr
                                  key={`${row.provider}:${row.modelId}`}
                                  className="hover:bg-[#1B2230] transition-colors"
                                >
                                  <td className="py-2.5 px-4 font-mono-tabular text-[#DFC48C] font-semibold">
                                    {idx + 1}
                                  </td>
                                  <td className="py-2.5 px-4">
                                    <div className="font-medium text-[#F2ECE0]">{row.modelLabel}</div>
                                    <div className="text-[11px] text-[#A8B0BE] flex items-center gap-1.5">
                                      <span
                                        className={`font-mono-tabular font-semibold ${pMeta.textClass}`}
                                      >
                                        {pMeta.shortLabel}
                                      </span>
                                      <span aria-hidden="true">·</span>
                                      <span className="truncate max-w-[230px]">{row.modelId}</span>
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono-tabular text-[#D8D1C5]">
                                    {row.games}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold text-[#F2ECE0]">
                                    {row.winRate.toFixed(1)}%
                                    <span className="ml-1 text-[11px] font-normal text-[#A8B0BE]">
                                      ({row.wins})
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono-tabular text-[#D8D1C5]">
                                    {row.survivalRate.toFixed(1)}%
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono-tabular text-[#A8B0BE]">
                                    {row.exiled} / {row.attacked}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono-tabular text-[#D8D1C5]">
                                    {row.villageGames > 0 ? `${row.villageWins}/${row.villageGames}` : '-'}
                                  </td>
                                  <td className="py-2.5 px-4 text-right font-mono-tabular text-[#D8D1C5]">
                                    {row.wolfGames > 0 ? `${row.wolfWins}/${row.wolfGames}` : '-'}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      {/* Model x Role Matrix */}
                      <section className="rounded-xl border border-[#F2ECE0]/10 bg-[#151B26] overflow-hidden">
                        <div className="px-4 py-3 border-b border-[#F2ECE0]/8 flex flex-wrap items-baseline justify-between gap-2">
                          <h3 className="font-display text-sm font-bold text-[#F2ECE0]">
                            モデル × 役職 勝敗マトリクス
                          </h3>
                          <span className="text-[11px] text-[#A8B0BE]">表記: 勝利数 / 担当回数</span>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="border-b border-[#F2ECE0]/8 bg-[#171E2A] text-[11px] text-[#A8B0BE]">
                                <th className="py-2.5 px-4 font-medium whitespace-nowrap">モデル</th>
                                {ROLE_ORDER.map((role) => (
                                  <th
                                    key={role}
                                    className="py-2.5 px-3 font-medium text-center whitespace-nowrap"
                                  >
                                    {ROLE_META[role].label}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#F2ECE0]/8">
                              {filteredModels.map((row) => (
                                <tr key={`${row.provider}:${row.modelId}:mx`}>
                                  <td className="py-2 px-4 font-medium text-[#F2ECE0] whitespace-nowrap">
                                    {row.modelLabel}
                                  </td>
                                  {ROLE_ORDER.map((role) => {
                                    const cell = row.roleBreakdown[role];
                                    return (
                                      <td
                                        key={role}
                                        className={`py-2 px-3 text-center font-mono-tabular whitespace-nowrap ${matrixCellTone(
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

              {/* HISTORY TAB */}
              {tab === 'history' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="font-display text-sm sm:text-base font-bold text-[#F2ECE0]">
                      直近のライブAI対局タイムライン
                    </h3>
                    <span className="text-[11px] text-[#A8B0BE]">新しい順</span>
                  </div>

                  <div className="divide-y divide-[#F2ECE0]/8 rounded-xl border border-[#F2ECE0]/10 bg-[#151B26] overflow-hidden">
                    {summary.recentMatches.map((match) => {
                      const isVillage = match.winner === 'village';
                      const isFox = match.winner === 'fox';
                      const winnerLabel = isVillage ? '村人勝利' : isFox ? '妖狐勝利' : '人狼勝利';
                      const winnerColor = isVillage ? 'text-[#DFC48C]' : isFox ? 'text-[#C084FC]' : 'text-[#E27B7B]';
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
                      const familyNames = match.modelFamilies
                        .map((f) => MODEL_FAMILY_META[f].label)
                        .join(' · ');
                      return (
                        <div
                          key={match.id}
                          className="p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:bg-[#1B2230]/70 transition-colors"
                        >
                          <div className="min-w-0 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                              <span className={`font-semibold whitespace-nowrap ${winnerColor}`}>
                                {winnerLabel}
                              </span>
                              <span className="text-[#F2ECE0]/25" aria-hidden="true">·</span>
                              <span className="text-[#F2ECE0] font-medium whitespace-nowrap">
                                {presetText}
                              </span>
                              <span className="text-[#F2ECE0]/25" aria-hidden="true">·</span>
                              <span className="font-mono-tabular text-[#D8D1C5] whitespace-nowrap">
                                {match.totalDays}日決着
                              </span>
                              <span className="text-[#F2ECE0]/25" aria-hidden="true">·</span>
                              <span className="text-[#A8B0BE] whitespace-nowrap">
                                {MATCH_MODE_LABEL[match.matchMode]}
                              </span>
                              <span className="text-[#F2ECE0]/25" aria-hidden="true">·</span>
                              <span className="font-mono-tabular text-[#A8B0BE] whitespace-nowrap">
                                {dateLabel}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-[#A8B0BE] font-mono-tabular">
                              <span>生存 {match.survivors}/{match.totalPlayers}名</span>
                              <span aria-hidden="true">·</span>
                              <span>ログ {match.logCount}件</span>
                              {match.skippedTurns > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-[#E8913A]">スキップ {match.skippedTurns}回</span>
                                </>
                              )}
                              {mvpWolf && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-sans text-[#D8D1C5]">
                                    人狼: {mvpWolf.name}（{mvpWolf.modelLabel}）
                                  </span>
                                </>
                              )}
                            </div>

                            {familyNames && (
                              <div className="text-[11px] text-[#8E98AA] truncate">
                                参加系統: {familyNames}
                              </div>
                            )}
                          </div>

                          {onOpenMatchLog && (
                            <button
                              type="button"
                              onClick={() => onOpenMatchLog(match.id)}
                              className="self-start sm:self-auto inline-flex items-center gap-1 px-3.5 py-2 sm:py-1.5 rounded-lg text-xs font-medium text-[#DFC48C] border border-[#DFC48C]/30 hover:bg-[#DFC48C]/12 transition-colors whitespace-nowrap min-h-[42px] sm:min-h-[36px] shrink-0"
                            >
                              <span>ログを見る</span>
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
          </>
        )}
      </div>
    </div>
  );
}
