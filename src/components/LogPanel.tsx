import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  Download,
  Eye,
  EyeOff,
  Filter,
  Lock,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { MODEL_FAMILY_META, ROLE_META, SEAT_PERSONAS, getModelFamily } from '../game/models';
import { formatMatchLogText } from '../game/rules';
import type { FactionId, GameLogEntry, LogCategory, PlayerState, ProviderId, RoleId } from '../game/types';

interface LogPanelProps {
  logs: GameLogEntry[];
  players: Array<{
    id: string;
    name: string;
    monogram?: string;
    provider: ProviderId;
    modelId?: string;
    modelLabel: string;
    role: PlayerState['role'];
    alive: boolean;
  }>;
  godMode: boolean;
  matchEnded: boolean;
  winner: FactionId | null;
  winReason: string | null;
  selectedPlayerId: string | null;
  onClearPlayerFilter: () => void;
  hoveredPlayerId?: string | null;
  onHoverPlayer?: (playerId: string | null) => void;
  title?: string;
  fillHeight?: boolean;
  autoScroll?: boolean;
  defaultShowThoughts?: boolean;
  resetKey?: string;
  frameless?: boolean;
}

const PERSONA_MONOGRAM_BY_NAME = new Map<string, string>(
  SEAT_PERSONAS.map((p) => [p.name, p.monogram])
);

function getPlayerMonogram(player?: { name: string; monogram?: string }): string {
  if (!player) return '・';
  if (player.monogram) return player.monogram;
  return PERSONA_MONOGRAM_BY_NAME.get(player.name) ?? player.name.slice(0, 1);
}

function getRolePillClass(role: RoleId): string {
  const faction = ROLE_META[role].faction;
  if (faction === 'werewolf') return 'bg-[#3B191F] text-[#F59EA3]';
  if (faction === 'fox') return 'bg-[#2C1A3E] text-[#D2AEFF]';
  return 'bg-[#272216] text-[#F5D68E]';
}

function isFallbackOrSystemNote(entry: GameLogEntry): boolean {
  if (entry.meta?.skipped) return true;
  const txt = entry.text;
  return (
    txt.includes('エラーにより') ||
    txt.includes('応答タイムアウト') ||
    txt.includes('非表示にしました') ||
    txt.includes('思考リーク') ||
    txt.includes('公開情報から発言を整理できませんでした')
  );
}

const CATEGORY_TABS: Array<{ id: 'all' | LogCategory; label: string }> = [
  { id: 'all', label: '全' },
  { id: 'discussion', label: '議論' },
  { id: 'vote', label: '投票' },
  { id: 'night', label: '夜' },
];

type PhaseGroupKey = 'setup' | 'opening' | 'discussion' | 'vote' | 'night' | 'gameover';

function getPhaseGroup(entry: GameLogEntry): { key: PhaseGroupKey; label: string } {
  if (entry.phase === 'GAME_OVER') return { key: 'gameover', label: '終局' };
  if (entry.phase === 'ROLE_REVEAL') return { key: 'setup', label: '配役・初日白' };
  if (entry.category === 'night') return { key: 'night', label: '夜の行動・結果' };
  if (entry.category === 'vote' || entry.phase === 'DAY_VOTE' || entry.phase === 'DAY_EXILE') {
    return { key: 'vote', label: '投票・追放' };
  }
  if (entry.category === 'discussion' || entry.phase === 'DAY_DISCUSSION') {
    return { key: 'discussion', label: '昼の議論' };
  }
  return { key: 'opening', label: '朝・状況報告' };
}

function getGroupTone(key: PhaseGroupKey): { text: string; bar: string; bg: string } {
  switch (key) {
    case 'discussion':
      return { text: 'text-[#F5D68E]', bar: 'bg-[#F0C975]', bg: 'bg-[#171820]/96' };
    case 'vote':
      return { text: 'text-[#F09296]', bar: 'bg-[#E05D62]', bg: 'bg-[#1E1418]/96' };
    case 'night':
      return { text: 'text-[#9AC0F5]', bar: 'bg-[#73A3EC]', bg: 'bg-[#101728]/96' };
    case 'gameover':
      return { text: 'text-[#F6F0E4]', bar: 'bg-[#F0C975]', bg: 'bg-[#151822]/96' };
    default:
      return { text: 'text-[#C8D0DF]', bar: 'bg-[#8D99B0]', bg: 'bg-[#131722]/96' };
  }
}

interface VoteTallyGroup {
  day: number;
  rows: Array<{
    targetId: string;
    targetName: string;
    voters: string[];
    count: number;
  }>;
}

function buildVoteTallies(
  entries: GameLogEntry[],
  playerMap: Map<string, { name: string }>
): Map<number, VoteTallyGroup> {
  const map = new Map<number, Map<string, string[]>>();
  for (const e of entries) {
    if (e.phase !== 'DAY_VOTE' || !e.actorId || !e.targetId || e.meta?.skipped) continue;
    const voterName = playerMap.get(e.actorId)?.name;
    if (!voterName) continue;
    let dayMap = map.get(e.day);
    if (!dayMap) {
      dayMap = new Map();
      map.set(e.day, dayMap);
    }
    const list = dayMap.get(e.targetId) ?? [];
    list.push(voterName);
    dayMap.set(e.targetId, list);
  }

  const out = new Map<number, VoteTallyGroup>();
  for (const [day, dayMap] of map.entries()) {
    const rows = Array.from(dayMap.entries())
      .map(([targetId, voters]) => ({
        targetId,
        targetName: playerMap.get(targetId)?.name ?? targetId,
        voters,
        count: voters.length,
      }))
      .sort((a, b) => b.count - a.count);
    if (rows.length > 0) {
      out.set(day, { day, rows });
    }
  }
  return out;
}

function shortenModelName(label?: string | null): string {
  if (!label) return '';
  return label
    .replace('OpenRouter ', '')
    .replace('LiquidAI: ', '')
    .replace('Z.ai: ', '')
    .replace(' Free', '')
    .replace(' Fast', '');
}

export function LogPanel({
  logs,
  players,
  godMode,
  matchEnded,
  winner,
  winReason,
  selectedPlayerId,
  onClearPlayerFilter,
  hoveredPlayerId = null,
  onHoverPlayer,
  title = '議論ログ',
  fillHeight = false,
  autoScroll = true,
  defaultShowThoughts = true,
  resetKey,
  frameless = false,
}: LogPanelProps) {
  const [categoryFilter, setCategoryFilter] = useState<'all' | LogCategory>('all');
  const [dayFilter, setDayFilter] = useState<'all' | number>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showThoughts, setShowThoughts] = useState(defaultShowThoughts);
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const includeSecrets = godMode || matchEnded;

  const playerMap = useMemo(() => {
    const m = new Map<string, (typeof players)[number]>();
    for (const p of players) m.set(p.id, p);
    return m;
  }, [players]);

  // Desktop keyboard shortcuts: `/` focuses search, `t` toggles inner thoughts, `1`-`4` switch category
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.key === '/') {
        e.preventDefault();
        setShowMoreFilters(true);
        window.setTimeout(() => searchInputRef.current?.focus(), 0);
      } else if ((e.key === 't' || e.key === 'T') && includeSecrets) {
        setShowThoughts((v) => !v);
      } else if (e.key === '1') {
        setCategoryFilter('all');
      } else if (e.key === '2') {
        setCategoryFilter('discussion');
      } else if (e.key === '3') {
        setCategoryFilter('vote');
      } else if (e.key === '4') {
        setCategoryFilter('night');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [includeSecrets]);

  useEffect(() => {
    if (resetKey === undefined) return;
    setDayFilter('all');
    setSearchQuery('');
    setSortOrder('asc');
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [resetKey]);

  useEffect(() => {
    if (!autoScroll) return;
    if (
      sortOrder === 'asc' &&
      categoryFilter === 'all' &&
      dayFilter === 'all' &&
      !searchQuery.trim() &&
      !selectedPlayerId &&
      scrollRef.current
    ) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs.length, autoScroll, sortOrder, categoryFilter, dayFilter, searchQuery, selectedPlayerId]);

  const days = useMemo(() => {
    const set = new Set<number>();
    for (const l of logs) set.add(l.day);
    return Array.from(set).sort((a, b) => a - b);
  }, [logs]);

  const hiddenSecretCount = useMemo(() => {
    if (includeSecrets) return 0;
    return logs.filter((l) => l.visibility === 'secret').length;
  }, [logs, includeSecrets]);

  const visibleLogs = useMemo(
    () => logs.filter((entry) => includeSecrets || entry.visibility === 'public'),
    [logs, includeSecrets]
  );

  const voteTallies = useMemo(
    () => buildVoteTallies(visibleLogs, playerMap),
    [visibleLogs, playerMap]
  );

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = visibleLogs.filter((entry) => {
      if (dayFilter !== 'all' && entry.day !== dayFilter) return false;
      if (categoryFilter !== 'all' && entry.category !== categoryFilter) return false;
      if (selectedPlayerId && entry.actorId !== selectedPlayerId && entry.targetId !== selectedPlayerId) {
        return false;
      }
      if (q) {
        const actor = entry.actorId ? playerMap.get(entry.actorId) : undefined;
        const hay = `${entry.title} ${entry.text} ${entry.thought ?? ''} ${actor?.name ?? ''} ${entry.modelLabel ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return sortOrder === 'desc' ? [...list].reverse() : list;
  }, [visibleLogs, dayFilter, categoryFilter, selectedPlayerId, searchQuery, sortOrder, playerMap]);

  const hasActiveFilter =
    categoryFilter !== 'all' || dayFilter !== 'all' || Boolean(searchQuery.trim()) || Boolean(selectedPlayerId);
  const secondaryActive = dayFilter !== 'all' || Boolean(searchQuery.trim()) || sortOrder === 'desc';

  const sections = useMemo(() => {
    const groups: Array<{
      key: string;
      matchKey: string;
      day: number;
      groupKey: PhaseGroupKey;
      groupLabel: string;
      entries: GameLogEntry[];
    }> = [];
    for (const entry of filteredLogs) {
      const grp = getPhaseGroup(entry);
      const matchKey = `${entry.day}-${grp.key}`;
      const last = groups[groups.length - 1];
      if (last && last.matchKey === matchKey) {
        last.entries.push(entry);
      } else {
        groups.push({
          key: `${matchKey}-${entry.id}`,
          matchKey,
          day: entry.day,
          groupKey: grp.key,
          groupLabel: grp.label,
          entries: [entry],
        });
      }
    }
    return groups;
  }, [filteredLogs]);

  const selectedPlayerName = selectedPlayerId
    ? playerMap.get(selectedPlayerId)?.name ?? null
    : null;

  const hasAnyThought = useMemo(
    () => includeSecrets && visibleLogs.some((l) => Boolean(l.thought)),
    [includeSecrets, visibleLogs]
  );

  const handleResetFilters = () => {
    setCategoryFilter('all');
    setDayFilter('all');
    setSearchQuery('');
    onClearPlayerFilter();
  };

  const handleExport = () => {
    const text = formatMatchLogText(players, logs, includeSecrets, winner, winReason);
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gekka-werewolf-log.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 2200);
  };

  const scrollToTop = () => {
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const scrollToBottom = () => {
    if (!scrollRef.current) return;
    scrollRef.current.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  };

  return (
    <aside
      aria-label={title}
      className={`flex flex-col overflow-hidden bg-[#0D111A] ${
        frameless
          ? 'h-full min-h-0'
          : fillHeight
            ? 'h-full min-h-[260px] rounded-none border-0 lg:rounded-2xl lg:border lg:border-[#F6F0E4]/10'
            : 'rounded-2xl border border-[#F6F0E4]/10 min-h-[420px] h-[calc(100dvh-132px)] lg:h-auto lg:min-h-[540px] lg:max-h-[calc(100vh-100px)]'
      }`}
    >
      {/* Ultra-slim Single-Row Toolbar (zero wasted vertical space on mobile!) */}
      <div className="px-3 sm:px-4 py-1.5 sm:py-2 border-b border-[#F6F0E4]/8 bg-[#121622] flex items-center justify-between gap-2 shrink-0">
        {/* Category Segmented Underline Tabs */}
        <div className="flex items-center gap-0.5 sm:gap-1" role="tablist" aria-label="ログ種別フィルタ">
          {CATEGORY_TABS.map((tab) => {
            const active = categoryFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setCategoryFilter(tab.id)}
                className={`relative px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-full transition-colors whitespace-nowrap min-h-[38px] sm:min-h-[30px] ${
                  active
                    ? 'bg-[#F0C975]/18 text-[#F5D68E]'
                    : 'text-[#A6B0C3] hover:text-[#F6F0E4]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Right: compact count + filter drawer toggle + jump bottom */}
        <div className="flex items-center gap-1 shrink-0">
          <span className="hidden sm:inline font-mono-tabular text-[11px] text-[#8D99B0] mr-1">
            {filteredLogs.length}/{visibleLogs.length}
          </span>

          <button
            type="button"
            onClick={() => setShowMoreFilters((v) => !v)}
            aria-expanded={showMoreFilters}
            aria-label="検索・日数・表示オプション"
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs transition-colors whitespace-nowrap min-h-[38px] sm:min-h-[30px] ${
              showMoreFilters || secondaryActive
                ? 'bg-[#F0C975]/18 text-[#F5D68E]'
                : 'text-[#C8D0DF] hover:text-[#F6F0E4] hover:bg-[#F6F0E4]/8'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            <span>絞込</span>
          </button>

          <button
            type="button"
            onClick={scrollToBottom}
            aria-label="ログの末尾へ移動"
            title="最新へ"
            className="min-w-[36px] min-h-[38px] sm:min-w-[30px] sm:min-h-[30px] flex items-center justify-center rounded-full text-[#A6B0C3] hover:text-[#F6F0E4] hover:bg-[#F6F0E4]/8 transition-colors"
          >
            <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Collapsible Secondary Filter Drawer (keeps mobile reader 90%+ open for speeches!) */}
      {showMoreFilters && (
        <div className="px-3 sm:px-4 py-2.5 border-b border-[#F6F0E4]/10 bg-[#10141F] flex flex-col gap-2.5 shrink-0">
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 text-[#7F8A9C] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="名前・発言・役職で検索 (/)"
              aria-label="ログ内を検索"
              className="w-full pl-9 pr-9 py-2 rounded-full bg-[#0A0D14] text-base sm:text-xs text-[#F6F0E4] placeholder:text-[#747F91] focus:outline-none focus:ring-1 focus:ring-[#F0C975]/60 min-h-[44px] sm:min-h-[34px]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="検索をクリア"
                className="p-2 text-[#A6B0C3] hover:text-[#F6F0E4] absolute right-1 top-1/2 -translate-y-1/2"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Day jump */}
            <div className="flex items-center gap-1 overflow-x-auto">
              <button
                type="button"
                onClick={() => setDayFilter('all')}
                className={`px-3 py-1 text-xs sm:text-[11px] rounded-full transition-colors whitespace-nowrap min-h-[40px] sm:min-h-[28px] ${
                  dayFilter === 'all'
                    ? 'bg-[#F0C975]/20 text-[#F5D68E] font-medium'
                    : 'text-[#A6B0C3] hover:text-[#F6F0E4]'
                }`}
              >
                全日
              </button>
              {days.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDayFilter(d)}
                  className={`px-3 py-1 text-xs sm:text-[11px] font-mono-tabular rounded-full transition-colors whitespace-nowrap min-h-[40px] sm:min-h-[28px] ${
                    dayFilter === d
                      ? 'bg-[#F0C975]/20 text-[#F5D68E] font-medium'
                      : 'text-[#A6B0C3] hover:text-[#F6F0E4]'
                  }`}
                >
                  {d}日
                </button>
              ))}
            </div>

            {/* Utility buttons */}
            <div className="flex items-center gap-1 flex-wrap">
              {hasAnyThought && (
                <button
                  type="button"
                  aria-pressed={showThoughts}
                  onClick={() => setShowThoughts((v) => !v)}
                  className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs sm:text-[11px] transition-colors whitespace-nowrap min-h-[40px] sm:min-h-[28px] ${
                    showThoughts ? 'bg-[#F0C975]/18 text-[#F5D68E]' : 'text-[#A6B0C3] hover:text-[#F6F0E4]'
                  }`}
                >
                  {showThoughts ? <Eye className="w-3.5 h-3.5 sm:w-3 sm:h-3" /> : <EyeOff className="w-3.5 h-3.5 sm:w-3 sm:h-3" />}
                  <span>心の声</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setSortOrder((o) => (o === 'asc' ? 'desc' : 'asc'))}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs sm:text-[11px] text-[#C8D0DF] hover:text-[#F6F0E4] min-h-[40px] sm:min-h-[28px]"
              >
                <ArrowDownUp className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                <span>{sortOrder === 'asc' ? '古い順' : '新しい順'}</span>
              </button>
              <button
                type="button"
                onClick={scrollToTop}
                aria-label="先頭へ移動"
                className="p-2 rounded-full text-[#A6B0C3] hover:text-[#F6F0E4] min-w-[40px] min-h-[40px] sm:min-w-[32px] sm:min-h-[32px] flex items-center justify-center"
              >
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleExport}
                aria-label="テキスト保存"
                className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs sm:text-[11px] text-[#C8D0DF] hover:text-[#F6F0E4] min-h-[40px] sm:min-h-[28px]"
              >
                <Download className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                <span>{savedNotice ? '完了' : '保存'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Active Player Filter Banner */}
      {selectedPlayerName && (
        <div
          role="status"
          className="px-3.5 sm:px-4 py-1.5 bg-[#1B2233] border-b border-[#F0C975]/28 flex items-center justify-between gap-2 text-xs shrink-0"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <Filter className="w-3.5 h-3.5 text-[#F0C975] shrink-0" aria-hidden="true" />
            <span className="text-[#F6F0E4] font-medium truncate">
              {selectedPlayerName} で絞り込み中
            </span>
          </div>
          <button
            type="button"
            onClick={onClearPlayerFilter}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium text-[#141008] bg-[#F0C975] whitespace-nowrap min-h-[32px] sm:min-h-[26px] shrink-0"
          >
            <span>解除</span>
            <X className="w-3 h-3" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Chat-Theater Debate Stream */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto log-scroll">
        {!includeSecrets && hiddenSecretCount > 0 && categoryFilter === 'night' ? (
          <div className="py-12 px-4 text-center flex flex-col items-center gap-2.5">
            <EyeOff className="w-5 h-5 text-[#A6B0C3]" aria-hidden="true" />
            <p className="text-sm text-[#D8D0C0]">
              夜の秘匿ログが {hiddenSecretCount}件 あります
            </p>
            <p className="text-xs leading-relaxed text-[#A6B0C3]">
              「神視点」をオンにするか、終局後に占い・護衛・襲撃の詳細を確認できます。
            </p>
          </div>
        ) : sections.length === 0 ? (
          <div className="py-12 px-4 text-center flex flex-col items-center gap-3">
            <p className="text-xs text-[#A6B0C3]">条件に一致するログはありません。</p>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="px-4 py-2 rounded-full text-xs font-medium text-[#141008] bg-[#F0C975] hover:brightness-105 min-h-[40px]"
              >
                絞り込みをすべて解除
              </button>
            )}
          </div>
        ) : (
          <div className="pb-4">
            {sections.map((sec) => {
              const tone = getGroupTone(sec.groupKey);
              const tally =
                sec.groupKey === 'vote' && !selectedPlayerId && !searchQuery.trim()
                  ? voteTallies.get(sec.day)
                  : undefined;

              return (
                <section key={sec.key} aria-label={`${sec.day}日目 ${sec.groupLabel}`}>
                  {/* Sleek Sticky Chapter Divider */}
                  <div
                    className={`sticky top-0 z-10 px-3.5 sm:px-4 py-1.5 backdrop-blur-md flex items-center justify-between gap-2 text-[11px] ${tone.bg}`}
                  >
                    <div className="flex items-center gap-2 font-semibold">
                      <span className={`w-1.5 h-1.5 rounded-full ${tone.bar}`} aria-hidden="true" />
                      <span className="font-mono-tabular text-[#F6F0E4]">{sec.day}日目</span>
                      <span className="text-[#F6F0E4]/25" aria-hidden="true">/</span>
                      <span className={tone.text}>{sec.groupLabel}</span>
                    </div>
                    <span className="font-mono-tabular text-[#8D99B0]">{sec.entries.length}</span>
                  </div>

                  {/* Vote Tally Card */}
                  {tally && (
                    <div className="mx-3 sm:mx-4 my-2.5 rounded-xl bg-[#201318] px-3.5 py-2.5">
                      <div className="text-[11px] font-semibold text-[#F09296] mb-1.5">
                        {sec.day}日目 投票集計
                      </div>
                      <div className="space-y-1">
                        {tally.rows.map((row, idx) => (
                          <div key={row.targetId} className="flex items-baseline justify-between gap-2 text-xs">
                            <div className="flex items-baseline gap-2 min-w-0">
                              <span className={idx === 0 ? 'font-bold text-[#F6F0E4]' : 'text-[#C8D0DF]'}>
                                {row.targetName}
                              </span>
                              <span className="text-[11px] text-[#9AA6BD] truncate">
                                ← {row.voters.join('、')}
                              </span>
                            </div>
                            <span
                              className={`font-mono-tabular font-bold shrink-0 ${
                                idx === 0 ? 'text-[#F09296]' : 'text-[#A6B0C3]'
                              }`}
                            >
                              {row.count}票
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Speech-Bubble Entries */}
                  <div className="px-3 sm:px-4 py-2.5 space-y-3">
                    {sec.entries.map((entry) => {
                      const isSecret = entry.visibility === 'secret';
                      const isFallback = isFallbackOrSystemNote(entry);
                      const isVote = entry.category === 'vote';
                      const actor = entry.actorId ? playerMap.get(entry.actorId) : undefined;
                      const roleInfo = actor && includeSecrets ? ROLE_META[actor.role] : null;
                      const familyMeta = actor
                        ? MODEL_FAMILY_META[getModelFamily(actor.modelId ?? '', actor.modelLabel)]
                        : null;
                      const shortModel = shortenModelName(entry.modelLabel);
                      const isHovered = Boolean(hoveredPlayerId && actor && actor.id === hoveredPlayerId);

                      if (entry.category === 'system' || !actor) {
                        const isExileBanner =
                          entry.category === 'vote' || entry.phase === 'DAY_EXILE';
                        return (
                          <article
                            key={entry.id}
                            className={`mx-auto text-center px-3 py-2 rounded-xl text-[12px] leading-relaxed ${
                              isExileBanner
                                ? 'bg-[#211419] border border-[#E05D62]/25 text-[#F2DDE1]'
                                : 'bg-[#151A28] text-[#E2DACB]'
                            }`}
                          >
                            <span
                              className={`font-semibold mr-2 ${
                                isExileBanner ? 'text-[#F59EA3]' : 'text-[#F5D68E]'
                              }`}
                            >
                              {entry.title}
                            </span>
                            <span>{entry.text}</span>
                          </article>
                        );
                      }

                      // Action badge only when informative (e.g. vote target or secret action)
                      const actionHint =
                        actor && entry.title.includes('→')
                          ? entry.title.replace(`投票・${actor.name} `, '').replace(`・${actor.name}`, '')
                          : actor && sec.groupKey === 'night'
                            ? entry.title.replace(`・${actor.name}`, '')
                            : null;

                      if (isFallback) {
                        return (
                          <article
                            key={entry.id}
                            onMouseEnter={actor && onHoverPlayer ? () => onHoverPlayer(actor.id) : undefined}
                            onMouseLeave={onHoverPlayer ? () => onHoverPlayer(null) : undefined}
                            className="flex items-start gap-2.5 px-3 py-2 rounded-xl border border-dashed border-[#F6F0E4]/18 bg-[#10141F]/70 text-[#9FB0C7]"
                          >
                            <div
                              className="shrink-0 w-7 h-7 mt-0.5 rounded-full bg-[#191F2E] text-[#8FA0BA] flex items-center justify-center text-[11px] font-display font-bold select-none"
                              aria-hidden="true"
                            >
                              {getPlayerMonogram(actor)}
                            </div>
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                <span className="font-display font-semibold text-[#CBD5E1]">
                                  {actor ? actor.name : entry.title}
                                </span>
                                {roleInfo && actor && (
                                  <span className={`px-1.5 py-0.5 rounded-full text-[9.5px] font-semibold leading-none ${getRolePillClass(actor.role)}`}>
                                    {roleInfo.label}
                                  </span>
                                )}
                                <span className="text-[10.5px] text-[#E8913A]">システム補完</span>
                              </div>
                              <p className="text-[12px] italic leading-relaxed text-[#9FB0C7]">
                                {entry.text}
                              </p>
                            </div>
                          </article>
                        );
                      }

                      const avatarTone = isSecret
                        ? 'bg-[#192844] text-[#A8CBFA] ring-1 ring-[#73A3EC]/50'
                        : actor && includeSecrets && actor.role === 'werewolf'
                          ? 'bg-[#36171C] text-[#F59EA3] ring-1 ring-[#E05D62]/50'
                          : actor && includeSecrets && actor.role === 'fox'
                            ? 'bg-[#291738] text-[#D2AEFF] ring-1 ring-[#A855F7]/50'
                            : 'bg-[#1F2535] ring-1 ring-[#F6F0E4]/22';

                      const bubbleTone = isSecret
                        ? 'bg-[#131C30] text-[#E8F0FC]'
                        : isVote
                          ? 'bg-[#22151A] text-[#F8EDEF]'
                          : 'bg-[#171D2B] text-[#F6F0E4]';

                      return (
                        <article
                          key={entry.id}
                          onMouseEnter={actor && onHoverPlayer ? () => onHoverPlayer(actor.id) : undefined}
                          onMouseLeave={onHoverPlayer ? () => onHoverPlayer(null) : undefined}
                          className={`flex items-start gap-2.5 rounded-2xl transition-colors ${
                            isHovered ? 'bg-[#F0C975]/8 -mx-1.5 px-1.5 py-1' : ''
                          }`}
                        >
                          {/* Unified Kanji 1-char medallion matching CouncilTable */}
                          <div
                            className={`shrink-0 w-8 h-8 mt-0.5 rounded-full flex items-center justify-center text-sm font-display font-bold select-none ${avatarTone} ${
                              !isSecret && !(actor && includeSecrets && (actor.role === 'werewolf' || actor.role === 'fox'))
                                ? (familyMeta?.textClass ?? 'text-[#F5D68E]')
                                : ''
                            }`}
                            aria-hidden="true"
                          >
                            {getPlayerMonogram(actor)}
                          </div>

                          <div className="min-w-0 flex-1">
                            {/* Single clean metadata line above bubble */}
                            <div className="flex items-baseline justify-between gap-2 mb-1 px-0.5">
                              <div className="flex flex-wrap items-center gap-1.5 min-w-0 text-xs">
                                <span className="font-display font-bold text-[#F6F0E4] whitespace-nowrap">
                                  {actor ? actor.name : entry.title}
                                </span>
                                {roleInfo && actor && (
                                  <span
                                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold leading-none whitespace-nowrap ${getRolePillClass(
                                      actor.role
                                    )}`}
                                  >
                                    {roleInfo.label}
                                  </span>
                                )}
                                {actionHint && (
                                  <span className="text-[11px] font-medium text-[#F59EA3] truncate">
                                    {actionHint}
                                  </span>
                                )}
                                {isSecret && (
                                  <Lock className="w-3 h-3 text-[#9AC0F5] shrink-0" aria-label="秘匿" />
                                )}
                              </div>
                              {shortModel && (
                                <span className={`text-[10.5px] truncate max-w-[136px] shrink-0 ${familyMeta?.textClass ?? 'text-[#A8B4C9]'}`}>
                                  {shortModel}
                                </span>
                              )}
                            </div>

                            {/* Speech Bubble */}
                            <div className={`rounded-2xl rounded-tl-sm px-3.5 py-2.5 text-[13.5px] leading-[1.68] whitespace-pre-wrap break-words ${bubbleTone}`}>
                              {entry.text}
                            </div>

                            {/* High-contrast inner thought block with left accent border */}
                            {includeSecrets && showThoughts && entry.thought && (
                              <p className="mt-1.5 ml-0.5 pl-2.5 border-l-2 border-[#F0C975]/45 text-[11.5px] leading-relaxed text-[#CBD5E1]">
                                <span className="text-[#F5D68E]/85 font-medium mr-1.5">心の声</span>
                                {entry.thought}
                              </p>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}

        {!includeSecrets && hiddenSecretCount > 0 && categoryFilter !== 'night' && (
          <div className="px-4 py-3 text-center text-[11px] text-[#8D99B0]">
            ※ 夜の秘匿ログ {hiddenSecretCount}件 は「神視点」または終局後に表示
          </div>
        )}
      </div>

      {savedNotice && (
        <div
          role="status"
          className="px-4 py-2 bg-[#162825] text-[11px] text-[#8AE0D8] text-center shrink-0"
        >
          対局ログをテキストファイルとして保存しました
        </div>
      )}
    </aside>
  );
}
