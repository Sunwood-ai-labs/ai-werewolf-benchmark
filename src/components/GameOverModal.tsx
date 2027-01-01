import { PROVIDER_META, ROLE_META } from '../game/models';
import type { GameState } from '../game/types';

interface GameOverModalProps {
  gameState: GameState;
  onInspectLogs: () => void;
  onPlayAgain: () => void;
  onReturnTitle: () => void;
}

export function GameOverModal({
  gameState,
  onInspectLogs,
  onPlayAgain,
  onReturnTitle,
}: GameOverModalProps) {
  const isVillageWin = gameState.winner === 'village';
  const isFoxWin = gameState.winner === 'fox';

  const providerSummaries = (['cloudflare', 'openrouter', 'nvidia', 'google'] as const)
    .map((pid) => {
      const players = gameState.players.filter((p) => p.provider === pid);
      const winners = players.filter((p) => ROLE_META[p.role].faction === gameState.winner).length;
      return { pid, count: players.length, winners };
    })
    .filter((x) => x.count > 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#080B10]/78 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gameover-title"
    >
      <div className="w-full max-w-2xl max-h-[90dvh] rounded-2xl border border-[#DFC48C]/32 bg-[#131822] shadow-2xl flex flex-col overflow-hidden animate-soft-rise">
        <div className="px-4 sm:px-6 pt-5 sm:pt-6 pb-4 sm:pb-5 border-b border-[#F2ECE0]/10 text-center shrink-0">
          <div className="text-xs font-medium text-[#A8B0BE] font-mono-tabular">
            {gameState.day}日目で決着 · {gameState.source === 'replay' ? 'サンプル棋譜' : 'ライブAI対局'}
          </div>
          <h2
            id="gameover-title"
            className={`mt-2 font-display text-3xl sm:text-4xl font-bold ${
              isFoxWin ? 'text-[#C084FC]' : isVillageWin ? 'text-[#DFC48C]' : 'text-[#E27B7B]'
            }`}
          >
            {isFoxWin ? '妖狐陣営の勝利' : isVillageWin ? '村人陣営の勝利' : '人狼陣営の勝利'}
          </h2>
          <p className="mt-2 text-sm text-[#D8D1C5] max-w-md mx-auto leading-relaxed">
            {gameState.winReason}
          </p>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs font-mono-tabular">
            {providerSummaries.map(({ pid, winners }) => (
              <span key={pid} className={PROVIDER_META[pid].textClass}>
                {PROVIDER_META[pid].label} 勝利陣営 {winners}名
              </span>
            ))}
          </div>
        </div>

        {/* Role Reveal Grid */}
        <div className="p-4 sm:p-6 max-h-[52vh] overflow-y-auto log-scroll">
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 sm:gap-3">
          {gameState.players.map((p) => {
            const meta = ROLE_META[p.role];
            const providerMeta = PROVIDER_META[p.provider];
            const won = meta.faction === gameState.winner;
            return (
              <div
                key={p.id}
                className={`rounded-2xl p-3 flex items-center gap-3 shrink-0 ${
                  won
                    ? 'bg-[#1F2432] shadow-[inset_0_0_0_1px_rgba(240,201,117,0.45)]'
                    : 'bg-[#141822] opacity-80'
                }`}
              >
                <div className="w-11 h-11 rounded-full overflow-hidden shrink-0 ring-1 ring-[#F6F0E4]/20">
                  <img
                    src={meta.imagePath}
                    alt={meta.label}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover scale-[1.14]"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-1">
                    <span className="font-display text-sm font-bold text-[#F6F0E4] truncate">
                      {p.name}
                    </span>
                    <span className={`font-mono-tabular text-[10px] font-semibold ${providerMeta.textClass}`}>
                      {providerMeta.shortLabel}
                    </span>
                  </div>
                  <div className={`text-xs font-medium ${meta.accentClass}`}>
                    {meta.label} · {won ? '勝利' : '敗北'}
                  </div>
                  <div className="text-[10px] text-[#A6B0C3] truncate">
                    {p.modelLabel}
                  </div>
                </div>
              </div>
            );
          })}
          </div>
        </div>

        <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-t border-[#F2ECE0]/10 flex flex-col-reverse sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onReturnTitle}
            className="px-4 py-2.5 sm:py-2 rounded-lg text-xs font-medium text-[#D8D1C5] hover:text-[#F2ECE0] hover:bg-[#F2ECE0]/8 transition-colors whitespace-nowrap min-h-[44px] sm:min-h-[38px]"
          >
            タイトルへ
          </button>
          <button
            type="button"
            onClick={onInspectLogs}
            className="px-4 py-2.5 sm:py-2 rounded-lg text-xs font-medium border border-[#F2ECE0]/22 text-[#F2ECE0] hover:border-[#F2ECE0]/45 transition-colors whitespace-nowrap min-h-[44px] sm:min-h-[38px]"
          >
            ログを振り返る
          </button>
          <button
            type="button"
            data-start="true"
            onClick={onPlayAgain}
            className="px-5 py-2.5 sm:py-2 rounded-lg text-xs font-bold bg-[#DFC48C] text-[#0E131B] hover:bg-[#EBD5A5] transition-colors whitespace-nowrap min-h-[46px] sm:min-h-[38px]"
          >
            もう一度遊ぶ
          </button>
        </div>
      </div>
    </div>
  );
}
