import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Cloud,
  Download,
  History,
  Loader2,
  LogOut,
  MoreHorizontal,
  RefreshCw,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { downloadArchiveJson, parseImportedArchiveJson } from '../game/archive';
import { MODEL_FAMILY_META, PROVIDER_META, ROLE_META, VILLAGE_PRESETS, getModelFamily } from '../game/models';
import type { MatchArchiveEntry, RoleId } from '../game/types';
import { LogPanel } from './LogPanel';

interface ArchiveImportResult {
  ok: boolean;
  imported?: number;
  skipped?: number;
  total?: number;
  message?: string;
}

interface ArchiveCloudSyncProps {
  signedIn: boolean;
  email: string | null;
  signingIn: boolean;
  syncing: boolean;
  cloudCount: number | null;
  error: string | null;
  onSignIn: () => void;
  onSignOut: () => void;
  onSyncNow: () => Promise<{ ok: boolean; uploaded?: number; totalCloud?: number; message?: string }>;
}

interface ArchiveModalProps {
  entries: MatchArchiveEntry[];
  initialMatchId?: string | null;
  onClose: () => void;
  onClearAll: () => void;
  onImportEntries: (entries: MatchArchiveEntry[]) => Promise<ArchiveImportResult>;
  cloudSync?: ArchiveCloudSyncProps;
}

function getDeathLabel(
  alive: boolean,
  deathDay: number | null,
  deathCause: MatchArchiveEntry['players'][number]['deathCause']
): string {
  if (alive) return '生存';
  if (deathCause === 'exiled') return `${deathDay ?? '?'}日追放`;
  if (deathCause === 'cursed') return `${deathDay ?? '?'}日呪殺`;
  if (deathCause === 'shot') return `${deathDay ?? '?'}日道連`;
  return `${deathDay ?? '?'}日襲撃`;
}

function getRolePillClass(role: RoleId): string {
  const faction = ROLE_META[role].faction;
  if (faction === 'werewolf') return 'bg-[#3A191F] text-[#F59EA3]';
  if (faction === 'fox') return 'bg-[#2C1A3E] text-[#D2AEFF]';
  return 'bg-[#272216] text-[#F5D68E]';
}

function getWinnerMeta(winner: MatchArchiveEntry['winner']) {
  if (winner === 'village') {
    return { label: '村人勝利', fullLabel: '村人陣営の勝利', textClass: 'text-[#F5D68E]' };
  }
  if (winner === 'fox') {
    return { label: '妖狐勝利', fullLabel: '妖狐陣営の勝利', textClass: 'text-[#C79BFF]' };
  }
  return { label: '人狼勝利', fullLabel: '人狼陣営の勝利', textClass: 'text-[#F09296]' };
}

export function ArchiveModal({
  entries,
  initialMatchId,
  onClose,
  onClearAll,
  onImportEntries,
  cloudSync,
}: ArchiveModalProps) {
  const [selectedId, setSelectedId] = useState<string>(initialMatchId || entries[0]?.id || '');
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);
  const [showMobileMatches, setShowMobileMatches] = useState<boolean>(false);
  const [showRoster, setShowRoster] = useState<boolean>(false);
  const [showMenu, setShowMenu] = useState<boolean>(false);
  const [confirmClear, setConfirmClear] = useState<boolean>(false);
  const [importing, setImporting] = useState<boolean>(false);
  const [transferMsg, setTransferMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const active = entries.find((e) => e.id === selectedId) ?? entries[0] ?? null;

  const handleExportJson = () => {
    if (entries.length === 0) return;
    downloadArchiveJson(entries);
    setTransferMsg({ kind: 'ok', text: `${entries.length}件をJSONで書き出しました。` });
    setShowMenu(false);
  };

  const handleTriggerImport = () => {
    setTransferMsg(null);
    setShowMenu(false);
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImporting(true);
    setTransferMsg(null);
    try {
      const text = await file.text();
      const parsedEntries = parseImportedArchiveJson(text);
      const res = await onImportEntries(parsedEntries);
      if (res.ok) {
        const skipNote = res.skipped ? `（不正${res.skipped}件除外）` : '';
        setTransferMsg({
          kind: 'ok',
          text: `${res.imported ?? 0}件を取込${skipNote}・合計${res.total ?? entries.length}件`,
        });
      } else {
        setTransferMsg({ kind: 'err', text: res.message ?? '読み込みに失敗しました。' });
      }
    } catch {
      setTransferMsg({ kind: 'err', text: 'JSONの形式が正しくありません。' });
    } finally {
      setImporting(false);
    }
  };

  // Keyboard navigation: Esc closes menu/modal, J next match, K previous match
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (confirmClear) setConfirmClear(false);
        else if (showMenu) setShowMenu(false);
        else if (showMobileMatches) setShowMobileMatches(false);
        else if (showRoster) setShowRoster(false);
        else onClose();
        return;
      }
      if (entries.length <= 1) return;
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
  }, [entries, active?.id, confirmClear, showMenu, showMobileMatches, showRoster, onClose]);

  const activePresetLabel = active?.villagePreset
    ? VILLAGE_PRESETS[active.villagePreset]?.shortLabel ?? `${active.players.length}人村`
    : active
      ? `${active.players.length}人村`
      : '';

  const activeWinner = active ? getWinnerMeta(active.winner) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#06090F]/92 backdrop-blur-sm p-0 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="archive-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full h-[100dvh] sm:h-[90vh] sm:max-w-7xl rounded-none sm:rounded-2xl sm:border sm:border-[#F6F0E4]/14 bg-[#0D111A] shadow-2xl flex flex-col overflow-hidden">
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            void handleFileChange(e);
          }}
        />

        {/* Ultra-slim Single-Row Header */}
        <header className="relative px-3.5 sm:px-5 h-12 border-b border-[#F6F0E4]/10 flex items-center justify-between gap-2 shrink-0 bg-[#121622]">
          <div className="flex items-center gap-2.5 min-w-0">
            <h2
              id="archive-modal-title"
              className="font-display text-sm sm:text-base font-bold text-[#F6F0E4] whitespace-nowrap"
            >
              対局記録
            </h2>
            {activeWinner && (
              <span className={`lg:hidden text-xs font-bold whitespace-nowrap ${activeWinner.textClass}`}>
                {activeWinner.label}
              </span>
            )}
            <span className="hidden lg:inline font-mono-tabular text-xs text-[#A8B4C9] whitespace-nowrap">
              {entries.length}件
              {cloudSync?.signedIn && cloudSync.cloudCount !== null
                ? `（クラウド${cloudSync.cloudCount}件）`
                : ''}{' '}
              · J/Kで切替 · Escで閉じる
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {active && (
              <button
                type="button"
                onClick={() => {
                  setShowRoster((v) => !v);
                  setShowMobileMatches(false);
                  setShowMenu(false);
                }}
                aria-expanded={showRoster}
                className={`hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap min-h-[34px] ${
                  showRoster
                    ? 'bg-[#F0C975]/20 text-[#F5D68E]'
                    : 'text-[#CBD5E1] hover:text-[#F6F0E4] hover:bg-[#F6F0E4]/8'
                }`}
              >
                <Users className="w-3.5 h-3.5" aria-hidden="true" />
                <span>参加者 {active.players.length}名</span>
              </button>
            )}

            {/* Overflow Menu (⋯) safely houses JSON export/import & destructive clear */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowMenu((v) => !v);
                  setShowRoster(false);
                  setShowMobileMatches(false);
                }}
                aria-expanded={showMenu}
                aria-label="管理メニュー"
                className="w-10 h-10 sm:w-9 sm:h-9 rounded-full text-[#B8C4D8] hover:text-[#F6F0E4] hover:bg-[#F6F0E4]/10 transition-colors flex items-center justify-center"
              >
                <MoreHorizontal className="w-5 h-5" />
              </button>

              {showMenu && (
                <div className="absolute right-0 top-11 z-40 w-56 rounded-xl border border-[#F6F0E4]/14 bg-[#141A28] shadow-2xl p-1.5 space-y-1">
                  {cloudSync && (
                    <div className="pb-1 mb-1 border-b border-[#F6F0E4]/10 space-y-1">
                      {cloudSync.signedIn ? (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setShowMenu(false);
                              void cloudSync.onSyncNow().then((res) => {
                                if (res.ok) {
                                  setTransferMsg({
                                    kind: 'ok',
                                    text: `クラウド同期完了（新規${res.uploaded ?? 0}件 / 合計${res.totalCloud ?? 0}件）`,
                                  });
                                } else {
                                  setTransferMsg({
                                    kind: 'err',
                                    text: res.message ?? 'クラウド同期に失敗しました。',
                                  });
                                }
                              });
                            }}
                            disabled={cloudSync.syncing}
                            className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs text-[#9BE6DF] hover:bg-[#193030] disabled:opacity-40 text-left min-h-[42px]"
                          >
                            {cloudSync.syncing ? (
                              <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                            ) : (
                              <RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />
                            )}
                            <span>{cloudSync.syncing ? 'クラウド同期中…' : 'クラウドへ今すぐ同期'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setShowMenu(false);
                              cloudSync.onSignOut();
                            }}
                            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs text-[#A8B4C9] hover:bg-[#212A3E] hover:text-[#F6F0E4] text-left min-h-[38px]"
                          >
                            <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span className="truncate">ログアウト</span>
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setShowMenu(false);
                            cloudSync.onSignIn();
                          }}
                          disabled={cloudSync.signingIn}
                          className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs text-[#F5D68E] hover:bg-[#292316] disabled:opacity-40 text-left min-h-[42px]"
                        >
                          {cloudSync.signingIn ? (
                            <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                          ) : (
                            <Cloud className="w-4 h-4 shrink-0" aria-hidden="true" />
                          )}
                          <span>Googleでクラウド同期</span>
                        </button>
                      )}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={handleExportJson}
                    disabled={entries.length === 0}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs text-[#F6F0E4] hover:bg-[#212A3E] disabled:opacity-40 text-left min-h-[42px]"
                  >
                    <Download className="w-4 h-4 text-[#F0C975] shrink-0" aria-hidden="true" />
                    <span>バックアップJSON書出</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleTriggerImport}
                    disabled={importing}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs text-[#F6F0E4] hover:bg-[#212A3E] disabled:opacity-40 text-left min-h-[42px]"
                  >
                    <Upload className="w-4 h-4 text-[#8AE0D8] shrink-0" aria-hidden="true" />
                    <span>{importing ? '読込中…' : 'バックアップJSON読込'}</span>
                  </button>
                  {entries.length > 0 && (
                    <div className="pt-1 mt-1 border-t border-[#F6F0E4]/10">
                      <button
                        type="button"
                        onClick={() => {
                          setShowMenu(false);
                          setConfirmClear(true);
                        }}
                        className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs text-[#F09296] hover:bg-[#D14D52]/14 text-left min-h-[42px]"
                      >
                        <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>すべての記録を消去…</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="対局記録を閉じる"
              className="w-10 h-10 sm:w-9 sm:h-9 rounded-full text-[#B8C4D8] hover:text-[#F6F0E4] hover:bg-[#F6F0E4]/10 transition-colors flex items-center justify-center shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Inline transfer status banner */}
        {transferMsg && (
          <div
            role="status"
            className={`px-4 py-1.5 text-xs flex items-center justify-between gap-2 shrink-0 ${
              transferMsg.kind === 'ok'
                ? 'bg-[#142626] text-[#9BE6DF]'
                : 'bg-[#2A1518] text-[#F5A3A8]'
            }`}
          >
            <span>{transferMsg.text}</span>
            <button
              type="button"
              onClick={() => setTransferMsg(null)}
              aria-label="通知を閉じる"
              className="p-1 opacity-75 hover:opacity-100"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Collapsible Participant Filter Chips Drawer (with Faction-Colored Full Role Pill Badges!) */}
        {showRoster && active && (
          <div className="max-h-[34dvh] overflow-y-auto log-scroll bg-[#10141F] border-b border-[#F6F0E4]/12 px-3.5 sm:px-5 py-2.5 shrink-0">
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
                    title={`${p.name}（${roleMeta.label}）— ${p.modelLabel} [${providerMeta.label}]`}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-[11.5px] transition-colors whitespace-nowrap min-h-[40px] sm:min-h-[32px] ${
                      isFiltered
                        ? 'bg-[#F0C975] text-[#141008] font-bold'
                        : 'bg-[#171D2B] text-[#EDE7DA] hover:bg-[#222B3F]'
                    }`}
                  >
                    <span className="font-display font-bold">{p.name}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold leading-none ${
                        isFiltered ? 'bg-[#141008]/16 text-[#141008]' : getRolePillClass(p.role)
                      }`}
                    >
                      {roleMeta.label}
                    </span>
                    <span
                      className={`text-[10px] font-mono-tabular ${
                        isFiltered ? 'text-[#141008]/75' : p.alive ? 'text-[#8AE0D8]' : 'text-[#F09296]'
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
          <div className="flex-1 flex flex-col items-center justify-center gap-4 px-6 text-center">
            <p className="text-sm text-[#A8B4C9]">まだ保存された対局記録がありません。</p>
            <button
              type="button"
              onClick={handleTriggerImport}
              disabled={importing}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#171D2B] hover:bg-[#222B3F] text-xs font-medium text-[#EDE7DA] min-h-[44px]"
            >
              <Upload className="w-4 h-4 text-[#8AE0D8]" aria-hidden="true" />
              <span>{importing ? '読込中…' : 'バックアップJSONを読み込む'}</span>
            </button>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex lg:grid lg:grid-cols-[276px_minmax(0,1fr)]">
            {/* Desktop Left Sidebar — Clean match list without dangerous red button! */}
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
                    new Set(
                      item.players.map((p) =>
                        MODEL_FAMILY_META[getModelFamily(p.modelId, p.modelLabel)].label.split(' ')[0]
                      )
                    )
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
                          ? 'bg-[#1B2335] shadow-[inset_0_0_0_1px_rgba(240,201,117,0.58)]'
                          : 'bg-[#111520] hover:bg-[#171C2B]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className={`font-bold whitespace-nowrap ${w.textClass}`}>
                          {w.label}
                        </span>
                        <span className="font-mono-tabular text-[10.5px] text-[#8E9BB2] whitespace-nowrap">
                          {dateLabel}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[#D8D0C0] font-mono-tabular">
                        <span>{presetText}</span>
                        <span className="text-[#F6F0E4]/25" aria-hidden="true">·</span>
                        <span>{item.totalDays}日</span>
                        <span className="text-[#F6F0E4]/25" aria-hidden="true">·</span>
                        <span className="text-[#9AA6BD]">{item.logs.length}件</span>
                      </div>
                      <div className="mt-1 text-[10.5px] text-[#8E9BB2] truncate">
                        {item.source === 'replay' ? 'サンプル棋譜' : families}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Reader Workspace */}
            <div className="flex-1 min-w-0 min-h-0 flex flex-col">
              {activeWinner && (
                <div className="hidden lg:flex items-center gap-2.5 px-5 py-2 border-b border-[#F6F0E4]/8 bg-[#10141F] text-xs shrink-0">
                  <span className={`font-display font-bold ${activeWinner.textClass}`}>
                    {activeWinner.fullLabel}
                  </span>
                  <span className="text-[#F6F0E4]/25" aria-hidden="true">·</span>
                  <span className="text-[#D8D0C0]">{activePresetLabel}</span>
                  <span className="text-[#F6F0E4]/25" aria-hidden="true">·</span>
                  <span className="font-mono-tabular text-[#A8B4C9]">{active.totalDays}日決着</span>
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

        {/* Mobile Bottom Thumb Dock (44px+ touch targets for one-handed switching!) */}
        {active && (
          <nav
            aria-label="対局記録モバイル操作"
            className="lg:hidden shrink-0 border-t border-[#F6F0E4]/10 bg-[#121622] px-2 pt-1 pb-[max(0.4rem,env(safe-area-inset-bottom))] grid grid-cols-3 gap-1"
          >
            <button
              type="button"
              onClick={() => {
                setShowMobileMatches(true);
                setShowRoster(false);
                setShowMenu(false);
              }}
              className="flex flex-col items-center justify-center gap-0.5 min-h-[46px] rounded-xl text-[11px] font-medium text-[#E7E0D2] hover:bg-[#1C2334]"
            >
              <History className="w-4 h-4 text-[#F0C975]" aria-hidden="true" />
              <span>対局切替 ({entries.length})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShowRoster((v) => !v);
                setShowMobileMatches(false);
                setShowMenu(false);
              }}
              aria-pressed={showRoster}
              className={`flex flex-col items-center justify-center gap-0.5 min-h-[46px] rounded-xl text-[11px] font-medium ${
                showRoster ? 'bg-[#F0C975]/18 text-[#F5D68E]' : 'text-[#E7E0D2] hover:bg-[#1C2334]'
              }`}
            >
              <Users className="w-4 h-4" aria-hidden="true" />
              <span>参加者 ({active.players.length})</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex flex-col items-center justify-center gap-0.5 min-h-[46px] rounded-xl text-[11px] font-medium text-[#B8C4D8] hover:bg-[#1C2334]"
            >
              <X className="w-4 h-4" aria-hidden="true" />
              <span>閉じる</span>
            </button>
          </nav>
        )}

        {/* Mobile Bottom Sheet: Match Switcher */}
        {showMobileMatches && active && (
          <div
            className="lg:hidden fixed inset-0 z-50 flex flex-col justify-end bg-[#05070C]/72 backdrop-blur-xs"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowMobileMatches(false);
            }}
          >
            <div className="max-h-[75dvh] rounded-t-2xl bg-[#111622] border-t border-[#F6F0E4]/16 flex flex-col overflow-hidden">
              <div className="flex flex-col items-center pt-2 pb-2 px-4 border-b border-[#F6F0E4]/10 shrink-0">
                <span className="w-10 h-1 rounded-full bg-[#F6F0E4]/22 mb-2" aria-hidden="true" />
                <div className="w-full flex items-center justify-between">
                  <span className="font-display text-sm font-bold text-[#F6F0E4]">
                    対局を切り替える（{entries.length}件）
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowMobileMatches(false)}
                    className="min-w-[44px] min-h-[40px] flex items-center justify-center text-[#A8B4C9]"
                    aria-label="切替シートを閉じる"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="overflow-y-auto log-scroll p-3 space-y-1.5 pb-[max(1rem,env(safe-area-inset-bottom))]">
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
                      className={`w-full text-left rounded-xl px-3.5 py-3 flex items-center justify-between gap-2 min-h-[52px] transition-colors ${
                        isSelected
                          ? 'bg-[#F0C975]/16 shadow-[inset_0_0_0_1px_rgba(240,201,117,0.55)]'
                          : 'bg-[#171D2B] hover:bg-[#1F273B]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs">
                          <span className={`font-bold ${w.textClass}`}>{w.label}</span>
                          <span className="font-mono-tabular text-[#DDD6C9]">{presetText}</span>
                          <span className="font-mono-tabular text-[#A8B4C9]">{item.totalDays}日</span>
                        </div>
                        <div className="text-[11px] text-[#8E9BB2] font-mono-tabular mt-0.5">
                          {item.logs.length}件 · {dateLabel}
                        </div>
                      </div>
                      {isSelected && (
                        <span className="text-[11px] font-semibold text-[#F5D68E] shrink-0">表示中</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Explicit Safe Confirmation Dialog for Delete All */}
        {confirmClear && (
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center bg-[#04060A]/80 p-4"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="clear-confirm-title"
            onClick={(e) => {
              if (e.target === e.currentTarget) setConfirmClear(false);
            }}
          >
            <div className="w-full max-w-sm rounded-2xl border border-[#F09296]/30 bg-[#181317] p-5 space-y-4 shadow-2xl">
              <div className="space-y-1.5">
                <h3 id="clear-confirm-title" className="font-display text-base font-bold text-[#F6F0E4]">
                  すべての対局記録を消去しますか？
                </h3>
                <p className="text-xs leading-relaxed text-[#CBD5E1]">
                  保存中の全{entries.length}件の記録が削除されます。先に「バックアップJSON書出」で保存しておくことをおすすめします。
                </p>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="px-4 py-2 rounded-full text-xs text-[#CBD5E1] hover:bg-[#F6F0E4]/10 min-h-[42px]"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmClear(false);
                    onClearAll();
                  }}
                  className="px-5 py-2 rounded-full text-xs font-bold bg-[#D14D52] text-white hover:bg-[#E05D62] min-h-[42px]"
                >
                  全{entries.length}件を消去
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
