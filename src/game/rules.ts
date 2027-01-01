import { PROVIDER_META, ROLE_DECK_6, ROLE_META, summarizeRoleDeck } from './models.ts';
import type {
  AiTurnParsed,
  FactionId,
  GameLogEntry,
  GamePhase,
  GameState,
  MatchMode,
  MediumCheckRecord,
  PendingNightActions,
  PlayerState,
  RoleId,
  SeatConfig,
  SeerCheckRecord,
  VillagePresetId,
  VoteRecord,
} from './types.ts';

export function shuffleWithRng<T>(items: T[], rng: () => number = Math.random): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export const MIN_DISCUSSION_ROUNDS = 2;
export const DEFAULT_DISCUSSION_ROUNDS = 2;
export const DEFAULT_DISCUSSION_TIME_LIMIT_SEC = 90;
export const DISCUSSION_ROUND_OPTIONS = [2, 3, 4] as const;
export const DISCUSSION_TIME_OPTIONS = [60, 90, 120, 180] as const;

export function clampDiscussionRounds(rounds?: number): number {
  if (!Number.isFinite(rounds)) return DEFAULT_DISCUSSION_ROUNDS;
  return Math.max(MIN_DISCUSSION_ROUNDS, Math.min(6, Math.round(rounds!)));
}

export function clampDiscussionTimeLimit(seconds?: number): number {
  if (!Number.isFinite(seconds)) return DEFAULT_DISCUSSION_TIME_LIMIT_SEC;
  return Math.max(30, Math.min(600, Math.round(seconds!)));
}

export function shouldEndDiscussionByTime(elapsedSec: number, limitSec: number): boolean {
  return limitSec > 0 && elapsedSec >= limitSec;
}

export function formatCountdown(remainingSec: number): string {
  const safe = Math.max(0, Math.ceil(remainingSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function createInitialGameState(
  seats: SeatConfig[],
  options: {
    matchId?: string;
    source: 'live' | 'replay';
    matchMode: MatchMode;
    villagePreset?: VillagePresetId;
    maxDiscussionRounds?: number;
    discussionTimeLimitSec?: number;
    roles?: RoleId[];
    rng?: () => number;
    now?: number;
  }
): GameState {
  const rng = options.rng ?? Math.random;
  const now = options.now ?? Date.now();
  const baseRoles = options.roles ?? ROLE_DECK_6;
  const assignedRoles = options.roles ? baseRoles : shuffleWithRng(baseRoles, rng);

  const players: PlayerState[] = seats.map((seat, idx) => ({
    id: `p${idx + 1}`,
    seatIndex: idx,
    name: seat.name,
    monogram: seat.monogram,
    provider: seat.provider,
    modelId: seat.modelId,
    modelLabel: seat.modelLabel,
    role: assignedRoles[idx] ?? 'villager',
    alive: true,
    deathDay: null,
    deathCause: null,
    lastSpeech: null,
    lastThought: null,
    votesReceived: 0,
  }));

  const deckSummary = summarizeRoleDeck(players.map((p) => p.role));
  const introLog: GameLogEntry = {
    id: `log-0`,
    seq: 0,
    day: 1,
    phase: 'ROLE_REVEAL',
    category: 'system',
    visibility: 'public',
    actorId: null,
    targetId: null,
    provider: null,
    modelLabel: null,
    title: '配役が決定しました',
    text: `構成: ${deckSummary}（計${players.length}名）。占い師には初日のランダム白が通知されます。`,
    timestamp: now,
  };

  const seer = players.find((p) => p.role === 'seer');
  const whiteCandidates = seer
    ? players.filter((p) => p.id !== seer.id && p.role !== 'werewolf' && p.role !== 'fox')
    : [];
  const seerChecks: SeerCheckRecord[] = [];
  const initialLogs: GameLogEntry[] = [introLog];

  if (seer && whiteCandidates.length > 0) {
    const pickedWhite = whiteCandidates[Math.floor(rng() * whiteCandidates.length)] ?? whiteCandidates[0];
    seerChecks.push({
      day: 0,
      targetId: pickedWhite.id,
      result: 'not_werewolf',
    });
    initialLogs.push({
      id: `log-1`,
      seq: 1,
      day: 1,
      phase: 'ROLE_REVEAL',
      category: 'night',
      visibility: 'secret',
      actorId: seer.id,
      targetId: pickedWhite.id,
      provider: seer.provider,
      modelLabel: seer.modelLabel,
      title: `初日ランダム白・${seer.name}`,
      text: `初日占い結果: ${pickedWhite.name} は「人狼ではない（白）」と判明しました。`,
      meta: { nightResult: 'inspected_human' },
      timestamp: now,
    });
  }

  const rawIds = players.map((p) => p.id);
  const startOffset =
    options.source === 'live' && rawIds.length > 0
      ? Math.floor(rng() * rawIds.length)
      : 0;
  const speakerQueue = [...rawIds.slice(startOffset), ...rawIds.slice(0, startOffset)];

  return {
    matchId: options.matchId ?? `match-${now}`,
    source: options.source,
    matchMode: options.matchMode,
    villagePreset: options.villagePreset ?? 'standard6',
    day: 1,
    phase: 'ROLE_REVEAL',
    discussionRound: 1,
    maxDiscussionRounds: clampDiscussionRounds(options.maxDiscussionRounds),
    discussionTimeLimitSec: clampDiscussionTimeLimit(options.discussionTimeLimitSec),
    discussionElapsedSec: 0,
    skippedTurns: 0,
    players,
    speakerQueue,
    activeActorId: null,
    votes: [],
    currentDayVotes: {},
    seerChecks,
    mediumChecks: [],
    lastGuardedTargetId: null,
    pendingNight: {
      seerTargetId: null,
      knightTargetId: null,
      wolfTargetId: null,
    },
    logs: initialLogs,
    winner: null,
    winReason: null,
    startedAt: now,
    endedAt: null,
  };
}

export function getAlivePlayers(players: PlayerState[]): PlayerState[] {
  return players.filter((p) => p.alive);
}

export function checkWinCondition(players: PlayerState[]): {
  winner: FactionId | null;
  reason: string | null;
} {
  const alive = getAlivePlayers(players);
  const wolves = alive.filter((p) => p.role === 'werewolf').length;
  const foxes = alive.filter((p) => p.role === 'fox').length;
  const humans = alive.length - wolves - foxes;

  if (wolves === 0) {
    if (foxes > 0) {
      return {
        winner: 'fox',
        reason: '人狼が追放された後も妖狐が生き残り、村の勝敗をさらいました。',
      };
    }
    return {
      winner: 'village',
      reason: '人狼がすべて追放され、村に静寂が戻りました。',
    };
  }
  if (wolves >= humans) {
    if (foxes > 0) {
      return {
        winner: 'fox',
        reason: '人狼が村を制圧しようとした瞬間、生き残っていた妖狐が単独勝利を収めました。',
      };
    }
    return {
      winner: 'werewolf',
      reason: '生存する人狼が村人陣営の数を上回り、村は闇に包まれました。',
    };
  }
  return { winner: null, reason: null };
}

export function getValidVoteTargets(players: PlayerState[], voterId: string): string[] {
  return players.filter((p) => p.alive && p.id !== voterId).map((p) => p.id);
}

export function getValidNightTargets(
  players: PlayerState[],
  actorId: string,
  role: RoleId
): string[] {
  const actor = players.find((p) => p.id === actorId);
  if (!actor || !actor.alive) return [];
  if (role === 'seer') {
    return players.filter((p) => p.alive && p.id !== actorId).map((p) => p.id);
  }
  if (role === 'knight') {
    return players.filter((p) => p.alive && p.id !== actorId).map((p) => p.id);
  }
  if (role === 'werewolf') {
    return players.filter((p) => p.alive && p.role !== 'werewolf').map((p) => p.id);
  }
  return [];
}

export function tallyVotes(
  votes: Record<string, string>,
  aliveIds: string[],
  rng: () => number = Math.random
): {
  counts: Record<string, number>;
  exiledId: string;
  wasTie: boolean;
  tiedIds: string[];
} {
  const counts: Record<string, number> = {};
  for (const id of aliveIds) {
    counts[id] = 0;
  }

  for (const targetId of Object.values(votes)) {
    if (counts[targetId] !== undefined) {
      counts[targetId] += 1;
    }
  }

  let maxVotes = -1;
  let tiedIds: string[] = [];
  for (const id of aliveIds) {
    const c = counts[id] ?? 0;
    if (c > maxVotes) {
      maxVotes = c;
      tiedIds = [id];
    } else if (c === maxVotes) {
      tiedIds.push(id);
    }
  }

  const wasTie = tiedIds.length > 1;
  const pickIdx = wasTie ? Math.floor(rng() * tiedIds.length) : 0;
  const exiledId = tiedIds[pickIdx] ?? aliveIds[0];

  return {
    counts,
    exiledId,
    wasTie,
    tiedIds,
  };
}

export function resolveNightActions(
  players: PlayerState[],
  pending: PendingNightActions,
  day: number
): {
  killedId: string | null;
  cursedFoxId: string | null;
  guardedSave: boolean;
  foxAttackBlocked: boolean;
  seerResult: SeerCheckRecord | null;
} {
  let seerResult: SeerCheckRecord | null = null;
  let cursedFoxId: string | null = null;
  if (pending.seerTargetId) {
    const target = players.find((p) => p.id === pending.seerTargetId && p.alive);
    if (target) {
      seerResult = {
        day,
        targetId: target.id,
        result: target.role === 'werewolf' ? 'werewolf' : 'not_werewolf',
      };
      if (target.role === 'fox') {
        cursedFoxId = target.id;
      }
    }
  }

  let killedId: string | null = null;
  let guardedSave = false;
  let foxAttackBlocked = false;

  if (pending.wolfTargetId) {
    const target = players.find((p) => p.id === pending.wolfTargetId && p.alive);
    if (target) {
      if (target.role === 'fox') {
        foxAttackBlocked = true;
      } else if (pending.knightTargetId && pending.knightTargetId === target.id) {
        guardedSave = true;
      } else {
        killedId = target.id;
      }
    }
  }

  return { killedId, cursedFoxId, guardedSave, foxAttackBlocked, seerResult };
}

export function createMediumCheck(
  exiledPlayer: PlayerState | undefined,
  day: number
): MediumCheckRecord | null {
  if (!exiledPlayer) return null;
  return {
    day,
    targetId: exiledPlayer.id,
    result: exiledPlayer.role === 'werewolf' ? 'werewolf' : 'not_werewolf',
  };
}

export function buildSystemPrompt(role: RoleId): string {
  const meta = ROLE_META[role];
  return [
    'あなたは日本語で遊ぶ「人狼ゲーム」のAIプレイヤーです。',
    `あなたの役職は「${meta.label}」（${meta.factionLabel}）です。`,
    meta.description,
    '出力は必ず1つのJSONオブジェクトのみとし、前置きや説明文は書かないでください。',
    'キー: thought(60文字以内の短い心の声), speech(80〜130文字程度の自然な日本語セリフ), targetId(対象ID文字列またはnull)。',
    '自分の役職と現在の状況に沿って実際に話してください。ルールを守り、知らない秘密情報は口にしないでください。',
  ].join('\n');
}

export function buildUserPrompt(
  state: GameState,
  actor: PlayerState,
  phase:
    | 'DAY_DISCUSSION'
    | 'DAY_VOTE'
    | 'NIGHT_SEER'
    | 'NIGHT_KNIGHT'
    | 'NIGHT_WEREWOLF'
    | 'HUNTER_SHOT',
  validTargetIds: string[]
): string {
  const deckSummary = summarizeRoleDeck(state.players.map((p) => p.role));
  const playerLines = state.players
    .map((p) => {
      if (p.alive) return `- ${p.id}: ${p.name}（生存）`;
      const causeLabel =
        p.deathCause === 'exiled'
          ? '追放'
          : p.deathCause === 'cursed'
            ? '謎の死'
            : p.deathCause === 'shot'
              ? '道連れ'
              : '襲撃';
      return `- ${p.id}: ${p.name}（死亡:${p.deathDay}日目${causeLabel}）`;
    })
    .join('\n');

  const recentPublicLogs = state.logs
    .filter((l) => l.visibility === 'public' && l.category !== 'system')
    .slice(-14)
    .map((l) => {
      const speaker = l.actorId ? state.players.find((p) => p.id === l.actorId)?.name ?? l.actorId : '進行';
      return `[${l.day}日目・${l.title}] ${speaker}: ${l.text}`;
    })
    .join('\n');

  const privateNotes: string[] = [];

  if (actor.role === 'seer' && state.seerChecks.length > 0) {
    const lines = state.seerChecks.map((c) => {
      const name = state.players.find((p) => p.id === c.targetId)?.name ?? c.targetId;
      const prefix = c.day === 0 ? '初日ランダム白' : `${c.day}日目夜`;
      return `- ${prefix}: ${name} → ${c.result === 'werewolf' ? '人狼（黒）' : '人狼ではない（白）'}`;
    });
    privateNotes.push(`あなたの過去の占い結果:\n${lines.join('\n')}`);
  }

  if (actor.role === 'medium' && state.mediumChecks.length > 0) {
    const lines = state.mediumChecks.map((c) => {
      const name = state.players.find((p) => p.id === c.targetId)?.name ?? c.targetId;
      return `- ${c.day}日目追放: ${name} → ${c.result === 'werewolf' ? '人狼（黒）' : '人狼ではない（白）'}`;
    });
    privateNotes.push(`あなたの霊媒結果:\n${lines.join('\n')}`);
  }

  if (actor.role === 'mason') {
    const partners = state.players.filter((p) => p.role === 'mason' && p.id !== actor.id);
    if (partners.length > 0) {
      privateNotes.push(`共有者パートナー（確実な白）: ${partners.map((p) => p.name).join(', ')}`);
    }
  }

  if (actor.role === 'werewolf') {
    const partners = state.players.filter((p) => p.role === 'werewolf' && p.id !== actor.id);
    if (partners.length > 0) {
      privateNotes.push(`人狼の仲間: ${partners.map((p) => `${p.name}(${p.alive ? '生存' : '死亡'})`).join(', ')}`);
    }
  }

  const validTargetsText = validTargetIds
    .map((id) => {
      const p = state.players.find((pl) => pl.id === id);
      return `${id}(${p?.name ?? id})`;
    })
    .join(', ');

  const remainingSec = Math.max(0, state.discussionTimeLimitSec - state.discussionElapsedSec);
  let task = '';
  if (phase === 'DAY_DISCUSSION') {
    const timeNote =
      state.source === 'live'
        ? `（議論 ${state.discussionRound}/${state.maxDiscussionRounds}周目・残り約${remainingSec}秒）`
        : '';
    const urgency =
      state.source === 'live' && remainingSec <= 25
        ? '時間が迫っているため、要点を絞って投票先の方向性も示してください。'
        : '';
    task = `今は「昼の議論フェーズ」${timeNote}です。状況を踏まえて推理・質問・CO判断などを行い、発言してください。${urgency}targetIdはnullにしてください。`;
  } else if (phase === 'DAY_VOTE') {
    task = `今は「投票フェーズ」です。追放したい相手を次の中から1名選び、targetIdに設定し、speechに投票理由を述べてください: ${validTargetsText}`;
  } else if (phase === 'NIGHT_SEER') {
    task = `今は「夜の占い」です。今夜占いたい生存者を次の中から1名選び、targetIdに設定してください: ${validTargetsText}`;
  } else if (phase === 'NIGHT_KNIGHT') {
    task = `今は「夜の護衛」です。今夜守りたい生存者を次の中から1名選び、targetIdに設定してください: ${validTargetsText}`;
  } else if (phase === 'HUNTER_SHOT') {
    task = `あなたはハンターとして倒れました！最後の道連れにする相手を次の中から1名選び、targetIdに設定し、speechに遺言を述べてください: ${validTargetsText}`;
  } else {
    task = `今は「夜の襲撃」です。今夜襲撃する村人側を次の中から1名選び、targetIdに設定してください: ${validTargetsText}`;
  }

  return [
    `現在: ${state.day}日目 / 村の配役: ${deckSummary}`,
    `あなた: ${actor.id} ${actor.name}（役職: ${ROLE_META[actor.role].label}）`,
    '参加者一覧:',
    playerLines,
    ...privateNotes,
    'これまでの公開ログ（直近）:',
    recentPublicLogs || 'まだ発言はありません。',
    task,
    '必ずJSONのみ出力してください。',
  ]
    .filter(Boolean)
    .join('\n\n');
}

function sanitizeSingleLine(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export function looksLikeReasoningLeak(text: string): boolean {
  const s = text.trim();
  if (!s) return true;
  const leakPatterns = [
    /we need to (?:output|produce|return|generate|respond|write)\s+json/i,
    /internal voice/i,
    /short internal/i,
    /targetid\s*(?:null|:|=|should)/i,
    /we are (?:a )?(?:werewolf|madman|seer|medium|knight|hunter|mason|fox|villager)/i,
    /role:\s*(?:人狼|狂人|占い師|霊媒師|騎士|ハンター|共有者|妖狐|村人|werewolf|madman|seer|knight)/i,
    /need to hide (?:our |my )?identity/i,
    /japanese characters/i,
    /let'?s analyze/i,
    /keys?:\s*thought/i,
    /the user wants me to/i,
    /my role:/i,
    /current situation:/i,
    /participants:/i,
  ];
  if (leakPatterns.some((re) => re.test(s))) return true;
  const jpChars = (s.match(/[\u3040-\u30ff\u4e00-\u9faf]/g) ?? []).length;
  if (s.length >= 20 && jpChars === 0) return true;
  if (s.length >= 40 && jpChars / s.length < 0.15) return true;
  return false;
}

export function parseAiTurnOutput(
  rawText: string,
  validTargetIds: string[],
  requiresTarget: boolean
): AiTurnParsed {
  const cleaned = rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```json\s*/gi, '')
    .replace(/```/g, '')
    .trim();

  let parsed: Record<string, unknown> | null = null;

  try {
    const direct = JSON.parse(cleaned);
    if (direct && typeof direct === 'object') {
      parsed = direct as Record<string, unknown>;
    }
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        const sliced = JSON.parse(cleaned.slice(start, end + 1));
        if (sliced && typeof sliced === 'object') {
          parsed = sliced as Record<string, unknown>;
        }
      } catch {
        parsed = null;
      }
    }
  }

  let thought = '';
  let speech = '';
  let rawTarget: string | null = null;

  if (parsed) {
    thought = sanitizeSingleLine(parsed.thought ?? parsed.reasoning ?? parsed.memo, 160);
    speech = sanitizeSingleLine(parsed.speech ?? parsed.message ?? parsed.reason ?? parsed.text, 260);
    if (typeof parsed.targetId === 'string' && parsed.targetId.trim()) {
      rawTarget = parsed.targetId.trim();
    } else if (typeof parsed.target === 'string' && parsed.target.trim()) {
      rawTarget = parsed.target.trim();
    }
  } else {
    speech = sanitizeSingleLine(cleaned, 220);
  }

  if (speech && looksLikeReasoningLeak(speech)) {
    speech = requiresTarget
      ? '状況を見極めた結果、この相手に票を投じます。'
      : '（内部思考の混入を防止したため、この発言は省略されました。）';
  }
  if (thought && looksLikeReasoningLeak(thought)) {
    thought = '公開情報から陣営を整理中。';
  }

  if (!speech) {
    speech = requiresTarget
      ? '状況を見極めた結果、この相手に票を投じます。'
      : 'まだ情報が限られていますが、発言の矛盾に注目していきます。';
  }

  let targetId: string | null = null;
  if (rawTarget && validTargetIds.includes(rawTarget)) {
    targetId = rawTarget;
  } else if (requiresTarget && validTargetIds.length > 0) {
    const matchedByText = validTargetIds.find((id) => cleaned.includes(id));
    targetId = matchedByText ?? validTargetIds[0];
  }

  return {
    thought: thought || '公開情報から陣営を整理中。',
    speech,
    targetId,
  };
}

export function appendLog(
  state: GameState,
  entry: Omit<GameLogEntry, 'id' | 'seq' | 'timestamp'>,
  now: number = Date.now()
): GameState {
  const seq = state.logs.length;
  const fullEntry: GameLogEntry = {
    ...entry,
    id: `log-${seq}`,
    seq,
    timestamp: now,
  };
  return {
    ...state,
    logs: [...state.logs, fullEntry],
  };
}

export function nextNightPhase(state: GameState): GamePhase {
  const seerAlive = state.players.some((p) => p.alive && p.role === 'seer');
  const knightAlive = state.players.some((p) => p.alive && p.role === 'knight');
  const wolfAlive = state.players.some((p) => p.alive && p.role === 'werewolf');
  if (seerAlive) return 'NIGHT_SEER';
  if (knightAlive) return 'NIGHT_KNIGHT';
  if (wolfAlive) return 'NIGHT_WEREWOLF';
  return 'NIGHT_RESOLVE';
}

export function buildVotesForDay(state: GameState, day: number): VoteRecord[] {
  return state.votes.filter((v) => v.day === day);
}

export function getFactionLabel(winner: FactionId): string {
  if (winner === 'village') return '村人陣営の勝利';
  if (winner === 'fox') return '妖狐陣営の勝利';
  return '人狼陣営の勝利';
}

export function formatMatchLogText(
  players: Array<{ name: string; provider: string; modelLabel: string; role: RoleId; alive: boolean }>,
  logs: GameLogEntry[],
  includeSecrets: boolean,
  winner: FactionId | null,
  winReason: string | null
): string {
  const header = [
    '月下人狼 — AI村議会 対局ログ',
    winner ? `勝敗: ${getFactionLabel(winner)} (${winReason ?? ''})` : '進行中',
    '参加者:',
    ...players.map((p) => {
      const providerTag =
        PROVIDER_META[p.provider as keyof typeof PROVIDER_META]?.shortLabel ?? p.provider.toUpperCase();
      const roleText = includeSecrets ? ` / ${ROLE_META[p.role].label}` : '';
      return `  - ${p.name} [${providerTag}] ${p.modelLabel}${roleText} (${p.alive ? '生存' : '脱落'})`;
    }),
    '---',
  ];

  const body = logs
    .filter((l) => includeSecrets || l.visibility === 'public')
    .map((l) => {
      const secretPrefix = l.visibility === 'secret' ? '[秘]' : '';
      const line = `[${l.day}日目] ${secretPrefix}${l.title}: ${l.text}`;
      if (includeSecrets && l.thought) {
        return `${line}\n    心の声: ${l.thought}`;
      }
      return line;
    });

  return [...header, ...body].join('\n');
}
