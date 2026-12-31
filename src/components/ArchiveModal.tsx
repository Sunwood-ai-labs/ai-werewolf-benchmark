import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, History, Trash2, Users, X } from 'lucide-react';
import { MODEL_FAMILY_META, PROVIDER_META, ROLE_META, VILLAGE_PRESETS, getModelFamily } from '../game/models';
import type { MatchArchiveEntry } from '../game/types';
import { LogPanel } from './LogPanel';

interface ArchiveModalProps {
  entries: MatchArchiveEntry[];
  initialMatchId?: string | null;
  onClose: () => void;
  onClearAll: () => void;
}

function getDeathLabel(alive: boolean, deathDay: number | null, deathCause: MatchArchiveEntry['players'][number]['deathCause']): string {
  if (alive) return '生存';
  if (deathCause === 'exiled') return `${deathDay ?? '?'}日 追放`;
  if (deathCause === 'cursed') return `${deathDay ?? '?'}日 呪殺`;
  if (deathCause === 'shot') return `${deathDay ?? '?'}日 道連れ`;
  return `${deathDay ?? '?'}日 襲撃`;
}

function getWinnerMeta(winner: MatchArchiveEntry['winner']) {
  if (winner === 'village') {
    return { label: '村人勝利', fullLabel: '村人陣営の勝利', textClass: 'text-[#F5D68E]' };
  }
  if (winner === 'fox') {
    return { label: '妖狐勝利', fullLabel: '妖狐陣営の勝利', textClass: 'text-[#C79BFF]' };
  }
  return { label: '人狼勝利', fullLabel: '人狼陣営の勝利', textClass: 'text-[#F0888C]' };
}

export function ArchiveModal({ entries, initialMatchId, onClose, onClearAll }: ArchiveModalProps) {
  const [selectedId, setSelectedId] = useState<string>(initialMatchId || entries[0]?.id || '');
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);
  const [showMobileMatches, setShowMobileMatches] = useState<boolean>(false);
  const [showRoster, setShowRoster] = useState<boolean>(false);
  const [confirmClear, setConfirmClear] = useState<boolean>(false);

  const active = entries.find((e) => e.id === selectedId) ?? entries[0] ?? null;

  // Keyboard navigation: J next match, K previous match
  useEffect(() => {
    if (entries.length <= 1) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      const idx = entries.findIndex((item) => item.id === (active?.id ?? ''));
      if (idx === -1) return;
      if (e.key === 'j' || e.key === 'J') {
        const next = entries[(idx + 1) % entries.length];
        setSelectedId(next.id);
        setSelectedPlayerId(null);
      } else if (e.key === 'k' || e.key === 'K') {
        const prev = entries[(idx - 1 + entries.length) % entries.length];
        setSelectedId(prev.id);
        setSelectedPlayerId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [entries, active?.id]);

  const activePresetLabel = active?.villagePreset
    ? VILLAGE_PRESETS[active.villagePreset]?.shortLabel ?? `${active.players.length}人村`
    : active
      ? `${active.players.length}人村`
      : '';

  const activeWinner = active ? getWinnerMeta(active.winner) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#06080E]/90 backdrop-blur-sm p-0 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="archive-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full h-[100dvh] sm:h-[90vh] sm:max-w-7xl sm:rounded-2xl sm:border sm:border-[#F6F0E4]/14 bg-[#0D111A] shadow-2xl flex flex-col overflow-hidden">
        {/* Ultra-compact Single-Row Header (maximizes vertical reading area!) */}
        <header className="px-3.5 sm:px-6 py-2.5 border-b border-[#F6F0E4]/10 flex items-center justify-between gap-2 shrink-0 bg-[#121622]">
          <div className="flex items-center gap-2 min-w-0">
            <h2
              id="archive-modal-title"
              className="sr-only sm:not-sr-only font-display text-base sm:text-lg font-bold text-[#F6F0E4] whitespace-nowrap"
            >
              対局記録
            </h2>

            {/* Mobile: sleek inline match switcher pill replacing 140px of stacked chrome */}
            {active && activeWinner && (
              <button
                type="button"
                onClick={() => {
                  setShowMobileMatches((v) => !v);
                  setShowRoster(false);
                }}
                aria-expanded={showMobileMatches}
                className="lg:hidden inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-[#1B2233] text-xs font-medium min-h-[40px] min-w-0 max-w-full"
              >
                <History className="w-3.5 h-3.5 text-[#F0C975] shrink-0" aria-hidden="true" />
                <span className={`font-semibold whitespace-nowrap ${activeWinner.textClass}`}>
                  {activeWinner.label}
                </span>
                <span className="text-[#F6F0E4]/30" aria-hidden="true">·</span>
                <span className="text-[#D8D0C0] font-mono-tabular whitespace-nowrap truncate">
                  {active.players.length}人/{active.totalDays}日
                </span>
                {showMobileMatches ? (
                  <ChevronUp className="w-3.5 h-3.5 text-[#A6B0C3] shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-[#A6B0C3] shrink-0" aria-hidden="true" />
                )}
              </button>
            )}

            <span className="hidden lg:inline font-mono-tabular text-xs text-[#A6B0C3] whitespace-nowrap">
              {entries.length}件保存済み · J/Kで切替
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {active && (
              <button
                type="button"
                onClick={() => {
                  setShowRoster((v) => !v);
                  setShowMobileMatches(false);
                }}
                aria-expanded={showRoster}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap min-h-[40px] sm:min-h-[34px] ${
                  showRoster
                    ? 'bg-[#F0C975]/20 text-[#F5D68E]'
                    : 'text-[#C8D0DF] hover:text-[#F6F0E4] hover:bg-[#F6F0E4]/8'
                }`}
              >
                <Users className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">参加者 {active.players.length}名</span>
                <span className="sm:hidden font-mono-tabular">{active.players.length}名</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="対局記録を閉じる"
              className="p-2 rounded-full text-[#A6B0C3] hover:text-[#F6F0E4] hover:bg-[#F6F0E4]/10 transition-colors min-w-[40px] min-h-[40px] sm:min-w-[36px] sm:min-h-[36px] flex items-center justify-center shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Mobile expandable Match Switcher Drawer (only takes height when opened!) */}
        {showMobileMatches && active && (
          <div className="lg:hidden max-h-[60dvh] overflow-y-auto log-scroll bg-[#10141F] border-b border-[#F6F0E4]/14 px-3 py-3 space-y-2 shrink-0">
            <div className="text-[11px] text-[#A6B0C3] px-1">
              保存済みの対局（{entries.length}件）
            </div>
            <div className="space-y-1.5">
              {entries.map((item) => {
                const isSelected = item.id === active.id;
                const w = getWinnerMeta(item.winner);
                const dateLabel = new Date(item.endedAt).toLocaleString('ja-JP', {
                  month: 'numeric',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                });
                const presetText = item.villagePreset
                  ? VILLAGE_PRESETS[item.villagePreset]?.shortLabel ?? `${item.players.length}人`
                  : `${item.players.length}人`;

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(item.id);
                      setSelectedPlayerId(null);
                      setShowMobileMatches(false);
                    }}
                    className={`w-full text-left rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2 min-h-[48px] transition-colors ${
                      isSelected
                        ? 'bg-[#F0C975]/16 shadow-[inset_0_0_0_1px_rgba(240,201,117,0.5)]'
                        : 'bg-[#171C2B] hover:bg-[#1F2538]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs">
                        <span className={`font-bold ${w.textClass}`}>{w.label}</span>
                        <span className="font-mono-tabular text-[#D8D0C0]">{presetText}</span>
                        <span className="font-mono-tabular text-[#A6B0C3]">{item.totalDays}日</span>
                      </div>
                      <div className="text-[11px] text-[#8D99B0] font-mono-tabular mt-0.5">
                        {item.logs.length}件 · {dateLabel}
                      </div>
                    </div>
                    {isSelected && (
                      <span className="text-[11px] font-medium text-[#F5D68E] shrink-0">表示中</span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Safe 2-step delete tucked inside match switcher drawer (zero clutter during reading!) */}
            <div className="pt-2 border-t border-[#F6F0E4]/10">
              {confirmClear ? (
                <div className="rounded-xl bg-[#241518] px-3 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-xs text-[#F6F0E4]">全{entries.length}件を消去しますか？</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setConfirmClear(false)}
                      className="px-3 py-1.5 rounded-full text-xs text-[#C8D0DF] hover:bg-[#F6F0E4]/10 min-h-[38px]"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmClear(false);
                        setShowMobileMatches(false);
                        onClearAll();
                      }}
                      className="px-3.5 py-1.5 rounded-full text-xs font-bold bg-[#D14D52] text-[#FFF] min-h-[38px]"
                    >
                      消去
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs text-[#F0888C] hover:bg-[#D14D52]/12 min-h-[42px]"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>すべての記録を消去</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Collapsible Participant Filter Chips Drawer (compact, tap to filter speaker!) */}
        {showRoster && active && (
          <div className="max-h-[32dvh] overflow-y-auto log-scroll bg-[#10141F] border-b border-[#F6F0E4]/12 px-3.5 sm:px-6 py-2.5 shrink-0">
            <div className="flex flex-wrap gap-1.5">
              {active.players.map((p) => {
                const roleMeta = ROLE_META[p.role];
                const providerMeta = PROVIDER_META[p.provider];
                const isFiltered = selectedPlayerId === p.id;
                const deathText = getDeathLabel(p.alive, p.deathDay, p.deathCause);

                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setSelectedPlayerId(isFiltered ? null : p.id);
                      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                        setShowRoster(false);
                      }
                    }}
                    aria-pressed={isFiltered}
                    title={`${p.name}（${roleMeta.label}）— ${p.modelLabel} [${providerMeta.shortLabel}]`}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] transition-colors whitespace-nowrap min-h-[38px] sm:min-h-[30px] ${
                      isFiltered
                        ? 'bg-[#F0C975] text-[#141008] font-bold'
                        : 'bg-[#171C2B] text-[#E7E0D2] hover:bg-[#22293E]'
                    }`}
                  >
                    <span className="font-display font-bold">{p.name}</span>
                    <span className={isFiltered ? 'text-[#141008]/80' : roleMeta.accentClass}>
                      {roleMeta.shortLabel}
                    </span>
                    <span className={`text-[10px] hidden sm:inline ${isFiltered ? 'text-[#141008]/70' : 'text-[#8D99B0]'}`}>
                      {p.modelLabel}
                    </span>
                    <span
                      className={`text-[10px] font-mono-tabular ${
                        isFiltered ? 'text-[#141008]/75' : p.alive ? 'text-[#8AE0D8]' : 'text-[#F0888C]'
                      }`}
                    >
                      {deathText}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {!active ? (
          <div className="flex-1 flex items-center justify-center text-sm text-[#A6B0C3]">
            まだ保存された対局記録がありません。
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex lg:grid lg:grid-cols-[276px_minmax(0,1fr)]">
            {/* Desktop Left Sidebar */}
            <div className="hidden lg:flex flex-col border-r border-[#F6F0E4]/10 bg-[#0A0D14] min-h-0">
              <div className="flex-1 overflow-y-auto log-scroll p-3 space-y-2">
                {entries.map((item) => {
                  const isSelected = item.id === active.id;
                  const w = getWinnerMeta(item.winner);
                  const dateLabel = new Date(item.endedAt).toLocaleString('ja-JP', {
                    month: 'numeric',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  });
                  const presetText = item.villagePreset
                    ? VILLAGE_PRESETS[item.villagePreset]?.shortLabel ?? `${item.players.length}人`
                    : `${item.players.length}人`;
                  const families = Array.from(
                    new Set(item.players.map((p) => MODEL_FAMILY_META[getModelFamily(p.modelId, p.modelLabel)].label.split(' ')[0]))
                  )
                    .slice(0, 3)
                    .join(' · ');

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(item.id);
                        setSelectedPlayerId(null);
                      }}
                      className={`w-full text-left rounded-xl px-3.5 py-3 transition-colors ${
                        isSelected
                          ? 'bg-[#192030] shadow-[inset_0_0_0_1px_rgba(240,201,117,0.52)]'
                          : 'bg-[#111520] hover:bg-[#171C2B]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className={`font-bold whitespace-nowrap ${w.textClass}`}>
                          {w.label}
                        </span>
                        <span className="font-mono-tabular text-[10px] text-[#8D99B0] whitespace-nowrap">
                          {dateLabel}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[#D8D0C0] font-mono-tabular">
                        <span>{presetText}</span>
                        <span className="text-[#F6F0E4]/25" aria-hidden="true">·</span>
                        <span>{item.totalDays}日決着</span>
                        <span className="text-[#F6F0E4]/25" aria-hidden="true">·</span>
                        <span className="text-[#8D99B0]">{item.logs.length}件</span>
                      </div>
                      <div className="mt-1 text-[10px] text-[#8D99B0] truncate">
                        {item.source === 'replay' ? 'サンプル棋譜' : families}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Safe 2-step delete anchored bottom of desktop sidebar */}
              <div className="p-3 border-t border-[#F6F0E4]/10 shrink-0">
                {confirmClear ? (
                  <div className="rounded-xl bg-[#241518] p-3 space-y-2">
                    <p className="text-[11px] text-[#F6F0E4] leading-relaxed">
                      全{entries.length}件の対局記録を完全に消去しますか？
                    </p>
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setConfirmClear(false)}
                        className="px-3 py-1.5 rounded-full text-[11px] text-[#C8D0DF] hover:bg-[#F6F0E4]/10"
                      >
                        キャンセル
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmClear(false);
                          onClearAll();
                        }}
                        className="px-3 py-1.5 rounded-full text-[11px] font-bold bg-[#D14D52] text-white hover:bg-[#E05D62]"
                      >
                        全消去する
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClear(true)}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-full text-xs text-[#F0888C]/90 hover:text-[#F0888C] hover:bg-[#D14D52]/12 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>すべての記録を消去</span>
                  </button>
                )}
              </div>
            </div>

            {/* Reader Workspace: Full vertical space devoted to readable speech bubbles! */}
            <div className="flex-1 min-w-0 min-h-0 flex flex-col">
              {/* Subtle single-line desktop summary */}
              {activeWinner && (
                <div className="hidden lg:flex items-center gap-2.5 px-5 py-2 border-b border-[#F6F0E4]/8 bg-[#10141F] text-xs shrink-0">
                  <span className={`font-display font-bold ${activeWinner.textClass}`}>
                    {activeWinner.fullLabel}
                  </span>
                  <span className="text-[#F6F0E4]/25" aria-hidden="true">·</span>
                  <span className="text-[#D8D0C0]">{activePresetLabel}</span>
                  <span className="text-[#F6F0E4]/25" aria-hidden="true">·</span>
                  <span className="font-mono-tabular text-[#A6B0C3]">{active.totalDays}日決着</span>
                  {(active.skippedTurns ?? 0) > 0 && (
                    <>
                      <span className="text-[#F6F0E4]/25" aria-hidden="true">·</span>
                      <span className="font-mono-tabular text-[#F09C42]">
                        スキップ {active.skippedTurns}回
                      </span>
                    </>
                  )}
                </div>
              )}

              <div className="flex-1 min-h-0 flex flex-col">
                <LogPanel
                  title="対局ログ"
                  logs={active.logs}
                  players={active.players}
                  godMode={true}
                  matchEnded={true}
                  winner={active.winner}
                  winReason={active.winReason}
                  selectedPlayerId={selectedPlayerId}
                  onClearPlayerFilter={() => setSelectedPlayerId(null)}
                  fillHeight
                  autoScroll={false}
                  defaultShowThoughts={true}
                  resetKey={active.id}
                  frameless
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
