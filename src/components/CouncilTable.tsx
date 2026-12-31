import { Clock, Moon, Scale, Shield, Sun, Eye, Skull, Sparkles } from 'lucide-react';
import { MODEL_FAMILY_META, PHASE_LABELS, ROLE_META, getModelFamily } from '../game/models';
import { formatCountdown } from '../game/rules';
import type { GameLogEntry, GamePhase, GameState, PlayerState } from '../game/types';

interface CouncilTableProps {
  gameState: GameState;
  godMode: boolean;
  isCallingAi: boolean;
  selectedPlayerId: string | null;
  hoveredPlayerId?: string | null;
  onSelectPlayer: (playerId: string | null) => void;
  latestEntry: GameLogEntry | null;
  errorMessage: string | null;
  onRetryStep?: () => void;
  fillHeight?: boolean;
}

const SEAT_POSITIONS_6 = [
  'md:col-start-1 md:row-start-1',
  'md:col-start-3 md:row-start-1',
  'md:col-start-1 md:row-start-2',
  'md:col-start-3 md:row-start-2',
  'md:col-start-1 md:row-start-3',
  'md:col-start-3 md:row-start-3',
];

function shortenModel(label: string): string {
  return label
    .replace('OpenRouter ', '')
    .replace('LiquidAI: ', '')
    .replace('Z.ai: ', '')
    .replace(' Free', '')
    .replace(' Fast', '');
}

function getPhaseMood(phase: GamePhase): {
  label: string;
  stageClass: string;
  accentClass: string;
  stageStep: number;
  icon: 'sun' | 'vote' | 'moon';
} {
  if (phase === 'ROLE_REVEAL') {
    return {
      label: PHASE_LABELS[phase],
      stageClass: 'stage-night',
      accentClass: 'text-[#9AC0F5]',
      stageStep: 0,
      icon: 'moon',
    };
  }
  if (phase === 'DAY_MORNING' || phase === 'DAY_DISCUSSION') {
    return {
      label: PHASE_LABELS[phase],
      stageClass: 'stage-day',
      accentClass: 'text-[#F5D68E]',
      stageStep: 1,
      icon: 'sun',
    };
  }
  if (phase === 'DAY_VOTE' || phase === 'DAY_EXILE') {
    return {
      label: PHASE_LABELS[phase],
      stageClass: 'stage-dusk',
      accentClass: 'text-[#F09296]',
      stageStep: 2,
      icon: 'vote',
    };
  }
  if (phase === 'GAME_OVER') {
    return {
      label: PHASE_LABELS[phase],
      stageClass: 'stage-day',
      accentClass: 'text-[#F5D68E]',
      stageStep: 3,
      icon: 'sun',
    };
  }
  return {
    label: PHASE_LABELS[phase] ?? '夜・行動',
    stageClass: 'stage-night',
    accentClass: 'text-[#9AC0F5]',
    stageStep: 3,
    icon: 'moon',
  };
}

function SeatMedallion({
  player,
  isActive,
  isSelected,
  isHovered,
  isCallingAi,
  showRoles,
  onClick,
  desktopGridClass,
}: {
  player: PlayerState;
  isActive: boolean;
  isSelected: boolean;
  isHovered: boolean;
  isCallingAi: boolean;
  showRoles: boolean;
  onClick: () => void;
  desktopGridClass: string;
}) {
  const roleInfo = ROLE_META[player.role];
  const famMeta = MODEL_FAMILY_META[getModelFamily(player.modelId, player.modelLabel)];
  const statusText = player.alive
    ? isActive
      ? isCallingAi
        ? '思考中…'
        : '発言中'
      : isSelected
        ? '絞込中'
        : ''
    : player.deathCause === 'exiled'
      ? `${player.deathDay}日追放`
      : player.deathCause === 'cursed'
        ? `${player.deathDay}日呪殺`
        : player.deathCause === 'shot'
          ? `${player.deathDay}日道連`
          : `${player.deathDay}日襲撃`;

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={isSelected}
      aria-label={`${player.name} (${player.modelLabel}) のログを絞り込む`}
      className={`group relative w-full text-left rounded-2xl px-2.5 py-2 sm:px-3 sm:py-2.5 transition-all duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F0C975] backdrop-blur-sm ${desktopGridClass} ${
        !player.alive
          ? 'bg-[#0C0F17]/48 opacity-55 hover:opacity-80'
          : isActive
            ? 'bg-[#262015]/86 shadow-[0_0_28px_rgba(240,201,117,0.3),inset_0_0_0_1px_rgba(240,201,117,0.8)]'
            : isSelected || isHovered
              ? 'bg-[#1D2538]/90 shadow-[0_0_20px_rgba(240,201,117,0.22),inset_0_0_0_1.5px_rgba(240,201,117,0.75)]'
              : 'bg-[#0D111A]/62 hover:bg-[#171E2E]/78'
      }`}
    >
      <div className="flex items-center gap-2.5 sm:gap-3">
        {/* Circular Portrait Medallion (Zero square box soup!) */}
        <div
          className={`relative shrink-0 w-10 h-10 sm:w-12 sm:h-12 rounded-full overflow-hidden flex items-center justify-center transition-transform duration-200 group-hover:scale-105 ${
            !player.alive
              ? 'grayscale ring-1 ring-[#F6F0E4]/14 bg-[#141822]'
              : isActive
                ? 'ring-2 ring-[#F0C975] bg-[#292214] shadow-[0_0_16px_rgba(240,201,117,0.4)]'
                : 'ring-1 ring-[#F6F0E4]/22 bg-[#161B28]'
          }`}
        >
          {showRoles ? (
            <img
              src={roleInfo.imagePath}
              alt={roleInfo.label}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover scale-[1.14]"
            />
          ) : (
            <span className={`font-display text-base sm:text-lg font-bold select-none ${famMeta.textClass}`}>
              {player.monogram}
            </span>
          )}
          {!player.alive && (
            <div className="absolute inset-0 bg-[#0A0C12]/65 flex items-center justify-center">
              <Skull className="w-4 h-4 text-[#F0888C]" aria-hidden="true" />
            </div>
          )}
        </div>

        {/* Crisp Scannable Identity */}
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-1.5">
            <div className="flex items-baseline gap-1.5 min-w-0">
              <span className="font-display font-bold text-[13.5px] sm:text-[15px] text-[#F6F0E4] truncate">
                {player.name}
              </span>
              {showRoles && (
                <span className={`text-[10px] sm:text-[11px] font-medium shrink-0 ${roleInfo.accentClass}`}>
                  {roleInfo.shortLabel}
                </span>
              )}
            </div>
            {player.votesReceived > 0 && player.alive && (
              <span className="font-mono-tabular text-[11px] font-bold text-[#F09296] shrink-0">
                {player.votesReceived}票
              </span>
            )}
          </div>

          <div className="mt-0.5 text-[10.5px] sm:text-[11px] text-[#B8C2D4] truncate">
            {shortenModel(player.modelLabel)}
          </div>

          {statusText && (
            <div
              className={`mt-0.5 text-[10px] font-medium truncate ${
                !player.alive ? 'text-[#F0888C]' : 'text-[#F5D68E]'
              }`}
            >
              {statusText}
            </div>
          )}
        </div>
      </div>
    </button>
  );
}

const PROGRESS_STEPS = [
  { key: 'morning', label: '配役・朝' },
  { key: 'discussion', label: '昼の議論' },
  { key: 'vote', label: '投票' },
  { key: 'night', label: '夜' },
];

export function CouncilTable({
  gameState,
  godMode,
  isCallingAi,
  selectedPlayerId,
  hoveredPlayerId = null,
  onSelectPlayer,
  latestEntry,
  errorMessage,
  onRetryStep,
  fillHeight = false,
}: CouncilTableProps) {
  const showRoles = godMode || gameState.phase === 'GAME_OVER';
  const mood = getPhaseMood(gameState.phase);
  const aliveCount = gameState.players.filter((p) => p.alive).length;
  const totalCount = gameState.players.length;
  const isSixSeat = totalCount === 6;

  const visibleLatest =
    latestEntry && (showRoles || latestEntry.visibility === 'public')
      ? latestEntry
      : null;
  const latestActor = visibleLatest?.actorId
    ? gameState.players.find((p) => p.id === visibleLatest.actorId) ?? null
    : null;
  const latestFamily = latestActor
    ? MODEL_FAMILY_META[getModelFamily(latestActor.modelId, latestActor.modelLabel)]
    : null;

  const showDiscussionTimer =
    gameState.phase === 'DAY_DISCUSSION' && gameState.source === 'live';
  const remainingSec = Math.max(0, gameState.discussionTimeLimitSec - gameState.discussionElapsedSec);
  const timerPct =
    gameState.discussionTimeLimitSec > 0
      ? Math.max(0, Math.min(100, Math.round((remainingSec / gameState.discussionTimeLimitSec) * 100)))
      : 0;
  const timerUrgent = showDiscussionTimer && remainingSec <= 15;

  const renderSpotlight = () => {
    if (errorMessage) {
      return (
        <div className="flex flex-col items-center text-center gap-3 animate-soft-rise" role="alert">
          <span className="text-xs font-semibold text-[#F09296]">通信エラーが発生しました</span>
          <p className="text-sm leading-relaxed text-[#F6F0E4] max-w-sm">{errorMessage}</p>
          {onRetryStep && (
            <button
              type="button"
              onClick={onRetryStep}
              className="mt-1 px-6 py-2.5 text-xs font-bold rounded-full bg-[#F0C975] text-[#141008] hover:brightness-105 min-h-[44px]"
            >
              この手を再試行
            </button>
          )}
        </div>
      );
    }

    if (isCallingAi) {
      const actor = gameState.players.find((p) => p.id === gameState.activeActorId);
      return (
        <div className="flex flex-col items-center text-center gap-2.5 animate-soft-rise">
          <Sparkles className="w-5 h-5 text-[#F0C975]" aria-hidden="true" />
          <div className="font-display text-lg font-bold text-[#F6F0E4]">
            {actor ? `${actor.name} が推理中…` : 'AI が応答を生成中…'}
          </div>
          {actor && (
            <p className="text-xs text-[#C8D0DF]">{shortenModel(actor.modelLabel)}</p>
          )}
        </div>
      );
    }

    if (visibleLatest) {
      return (
        <div key={visibleLatest.id} className="flex flex-col items-center text-center gap-3.5 animate-soft-rise max-w-lg mx-auto">
          {latestActor ? (
            <div className="flex flex-col items-center gap-2">
              <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full overflow-hidden ring-2 ring-[#F0C975]/80 bg-[#1B1F2C] flex items-center justify-center shadow-[0_0_28px_rgba(240,201,117,0.3)]">
                {showRoles ? (
                  <img
                    src={ROLE_META[latestActor.role].imagePath}
                    alt={ROLE_META[latestActor.role].label}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover scale-[1.14]"
                  />
                ) : (
                  <span className={`font-display text-2xl font-bold ${latestFamily?.textClass ?? 'text-[#F5D68E]'}`}>
                    {latestActor.monogram}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-baseline justify-center gap-2 text-xs">
                <span className="font-display text-base font-bold text-[#F6F0E4]">
                  {latestActor.name}
                </span>
                {showRoles && (
                  <span className={ROLE_META[latestActor.role].accentClass}>
                    {ROLE_META[latestActor.role].label}
                  </span>
                )}
                <span className="text-[#B8C2D4]">{shortenModel(latestActor.modelLabel)}</span>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-xs font-semibold text-[#F5D68E]">
              {visibleLatest.category === 'night' && <Eye className="w-4 h-4 text-[#9AC0F5]" />}
              {visibleLatest.category === 'vote' && <Scale className="w-4 h-4 text-[#F09296]" />}
              {visibleLatest.category === 'night' && visibleLatest.actorId && gameState.players.find((p) => p.id === visibleLatest.actorId)?.role === 'knight' && (
                <Shield className="w-4 h-4 text-[#F5D68E]" />
              )}
              <span>{visibleLatest.title}</span>
            </div>
          )}

          {/* Hairline-framed theatrical quote (NO clunky opaque black box!) */}
          <p className="font-display text-[17px] sm:text-[19px] leading-[1.78] text-[#FAF5EB] drop-shadow-[0_2px_12px_rgba(0,0,0,0.85)] py-1 border-y border-[#F6F0E4]/14">
            {visibleLatest.text}
          </p>

          {showRoles && visibleLatest.thought && (
            <p className="text-xs leading-relaxed text-[#C8D0DF] max-w-md">
              心の声: {visibleLatest.thought}
            </p>
          )}
        </div>
      );
    }

    return (
      <div className="flex flex-col items-center text-center gap-2.5 animate-soft-rise">
        <Moon className="w-6 h-6 text-[#9AC0F5]" aria-hidden="true" />
        <p className="font-display text-lg font-bold text-[#F6F0E4]">
          {gameState.phase.startsWith('NIGHT_')
            ? '村は深い夜に包まれています'
            : '村議会が始まろうとしています'}
        </p>
        <p className="text-xs leading-relaxed text-[#C8D0DF] max-w-xs">
          {gameState.phase.startsWith('NIGHT_')
            ? '占い師・騎士・人狼が密かに行動中。「神視点」で夜の動きを見られます。'
            : '再生または「次の手」で議論を進めてください。'}
        </p>
      </div>
    );
  };

  return (
    <section
      aria-label="村議会テーブル"
      className={`relative flex flex-col rounded-3xl overflow-hidden bg-[#0E121C] shadow-[0_24px_60px_rgba(0,0,0,0.45)] ${
        fillHeight ? 'h-full min-h-0' : 'min-h-[480px] md:min-h-[580px]'
      }`}
    >
      {/* Vivid illustrated woodblock council room backdrop */}
      <img
        src="/src/assets/images/table_council_surface_1798693567181.jpg"
        alt=""
        aria-hidden="true"
        referrerPolicy="no-referrer"
        className="absolute inset-0 w-full h-full object-cover opacity-80 brightness-105 scale-[1.03] pointer-events-none select-none"
      />
      {/* Dramatic dynamic Day / Dusk / Night atmospheric lighting wash */}
      <div className={`absolute inset-0 transition-all duration-700 pointer-events-none ${mood.stageClass}`} />

      {/* Airy Top Phase Rail */}
      <div className="relative z-10 px-4 sm:px-6 pt-4 pb-3 flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)]">
            {mood.icon === 'sun' && <Sun className="w-4 h-4 text-[#F5D68E] shrink-0" aria-hidden="true" />}
            {mood.icon === 'vote' && <Scale className="w-4 h-4 text-[#F09296] shrink-0" aria-hidden="true" />}
            {mood.icon === 'moon' && <Moon className="w-4 h-4 text-[#9AC0F5] shrink-0" aria-hidden="true" />}
            <span className="font-display text-lg font-bold text-[#FAF5EB] font-mono-tabular whitespace-nowrap">
              {gameState.day}日目
            </span>
            <span className="text-[#F6F0E4]/40" aria-hidden="true">/</span>
            <span className={`text-sm font-semibold truncate ${mood.accentClass}`}>
              {mood.label}
            </span>
            {showDiscussionTimer && (
              <span className="text-xs font-mono-tabular text-[#E7E0D2] whitespace-nowrap">
                {gameState.discussionRound}/{gameState.maxDiscussionRounds}周
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5 text-xs text-[#E7E0D2] font-mono-tabular drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)]">
            {showDiscussionTimer && (
              <span
                className={`inline-flex items-center gap-1 font-bold ${
                  timerUrgent ? 'text-[#F09296]' : 'text-[#F5D68E]'
                }`}
                aria-label={`議論の残り時間 ${formatCountdown(remainingSec)}`}
              >
                <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{formatCountdown(remainingSec)}</span>
              </span>
            )}
            <span>生存 {aliveCount}/{totalCount}</span>
          </div>
        </div>

        {/* Sleek Minimal Phase Progress Bars */}
        <ol className="grid grid-cols-4 gap-2" aria-label="進行ステップ">
          {PROGRESS_STEPS.map((st, idx) => {
            const isCurrent = idx === mood.stageStep;
            const isPast = idx < mood.stageStep;
            return (
              <li key={st.key} className="flex flex-col gap-1" aria-current={isCurrent ? 'step' : undefined}>
                <div
                  className={`h-1 rounded-full transition-colors duration-300 ${
                    isCurrent
                      ? 'bg-[#F0C975] shadow-[0_0_10px_rgba(240,201,117,0.7)]'
                      : isPast
                        ? 'bg-[#F0C975]/45'
                        : 'bg-[#F6F0E4]/18'
                  }`}
                />
                <span
                  className={`text-[10.5px] whitespace-nowrap truncate drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)] ${
                    isCurrent ? 'text-[#FAF5EB] font-semibold' : 'text-[#C8D0DF]/75'
                  }`}
                >
                  {st.label}
                </span>
              </li>
            );
          })}
        </ol>

        {showDiscussionTimer && (
          <div className="h-1 w-full rounded-full bg-[#F6F0E4]/12 overflow-hidden" aria-hidden="true">
            <div
              className={`h-full rounded-full transition-all duration-700 ${
                timerUrgent ? 'bg-[#E05D62]' : 'bg-[#F0C975]'
              }`}
              style={{ width: `${timerPct}%` }}
            />
          </div>
        )}
      </div>

      {/* Main Arena: Theatrical Floating Spotlight + Circular Portrait Medallions */}
      {isSixSeat ? (
        <div className="relative z-10 flex-1 p-3.5 sm:p-6 grid grid-cols-2 md:grid-cols-[minmax(0,196px)_minmax(240px,1fr)_minmax(0,196px)] md:grid-rows-3 gap-3 items-center">
          <div
            aria-live="polite"
            className="col-span-2 md:col-span-1 md:col-start-2 md:row-start-1 md:row-span-3 order-first md:order-none flex flex-col justify-center px-4 py-6 sm:px-6 min-h-[190px] sm:min-h-[240px] min-w-0"
          >
            {renderSpotlight()}
          </div>

          {gameState.players.map((player, idx) => (
            <SeatMedallion
              key={player.id}
              player={player}
              isActive={gameState.activeActorId === player.id}
              isSelected={selectedPlayerId === player.id}
              isHovered={hoveredPlayerId === player.id}
              isCallingAi={isCallingAi}
              showRoles={showRoles}
              desktopGridClass={SEAT_POSITIONS_6[idx] ?? ''}
              onClick={() => onSelectPlayer(selectedPlayerId === player.id ? null : player.id)}
            />
          ))}
        </div>
      ) : (
        <div className="relative z-10 flex-1 p-3.5 sm:p-6 flex flex-col gap-5 justify-between">
          <div aria-live="polite" className="flex-1 flex flex-col justify-center px-3 py-4 sm:py-6 min-h-[170px] min-w-0">
            {renderSpotlight()}
          </div>

          <div
            className={`grid gap-2 sm:gap-2.5 ${
              totalCount >= 12
                ? 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-4'
                : totalCount === 10
                  ? 'grid-cols-2 sm:grid-cols-3 md:grid-cols-5'
                  : totalCount === 9
                    ? 'grid-cols-2 sm:grid-cols-3'
                    : 'grid-cols-2 md:grid-cols-4'
            }`}
          >
            {gameState.players.map((player) => (
              <SeatMedallion
                key={player.id}
                player={player}
                isActive={gameState.activeActorId === player.id}
                isSelected={selectedPlayerId === player.id}
                isHovered={hoveredPlayerId === player.id}
                isCallingAi={isCallingAi}
                showRoles={showRoles}
                desktopGridClass=""
                onClick={() => onSelectPlayer(selectedPlayerId === player.id ? null : player.id)}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
