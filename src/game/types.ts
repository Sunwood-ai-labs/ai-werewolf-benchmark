export type ProviderId = 'cloudflare' | 'openrouter' | 'nvidia' | 'google';

export type MatchMode =
  | 'all_versus'
  | 'tri_versus'
  | 'versus'
  | 'cloudflare_only'
  | 'openrouter_only'
  | 'nvidia_only'
  | 'google_only';

export type ModelFamilyId =
  | 'meta'
  | 'nvidia'
  | 'qwen'
  | 'google'
  | 'mistral'
  | 'z-ai'
  | 'liquid'
  | 'other';

export type VillagePresetId =
  | 'standard6'
  | 'fox6'
  | 'all8'
  | 'std9'
  | 'full9'
  | 'fox10'
  | 'std12'
  | 'fox12';

export type RoleId =
  | 'werewolf'
  | 'madman'
  | 'seer'
  | 'medium'
  | 'knight'
  | 'hunter'
  | 'mason'
  | 'fox'
  | 'villager';

export type FactionId = 'village' | 'werewolf' | 'fox';

export type GamePhase =
  | 'ROLE_REVEAL'
  | 'DAY_MORNING'
  | 'DAY_DISCUSSION'
  | 'DAY_VOTE'
  | 'DAY_EXILE'
  | 'NIGHT_SEER'
  | 'NIGHT_KNIGHT'
  | 'NIGHT_WEREWOLF'
  | 'NIGHT_RESOLVE'
  | 'GAME_OVER';

export type ScreenState = 'title' | 'playing' | 'paused' | 'gameover';

export type LogCategory = 'discussion' | 'vote' | 'night' | 'system';

export type CauseOfDeath = 'exiled' | 'attacked' | 'cursed' | 'shot' | null;

export interface ModelOption {
  id: string;
  label: string;
  provider: ProviderId;
  note: string;
  freeTier: boolean;
}

export interface SeatConfig {
  seatIndex: number;
  name: string;
  monogram: string;
  provider: ProviderId;
  modelId: string;
  modelLabel: string;
}

export interface PlayerState {
  id: string;
  seatIndex: number;
  name: string;
  monogram: string;
  provider: ProviderId;
  modelId: string;
  modelLabel: string;
  role: RoleId;
  alive: boolean;
  deathDay: number | null;
  deathCause: CauseOfDeath;
  lastSpeech: string | null;
  lastThought: string | null;
  votesReceived: number;
}

export interface SeerCheckRecord {
  day: number;
  targetId: string;
  result: 'werewolf' | 'not_werewolf';
}

export interface MediumCheckRecord {
  day: number;
  targetId: string;
  result: 'werewolf' | 'not_werewolf';
}

export interface VoteRecord {
  day: number;
  voterId: string;
  targetId: string | null;
  reason: string;
  skipped?: boolean;
}

export interface GameLogEntry {
  id: string;
  seq: number;
  day: number;
  phase: GamePhase;
  category: LogCategory;
  visibility: 'public' | 'secret';
  actorId: string | null;
  targetId: string | null;
  provider: ProviderId | null;
  modelLabel: string | null;
  title: string;
  text: string;
  thought?: string;
  meta?: {
    voteResult?: 'exiled' | 'tie_break';
    nightResult?: 'killed' | 'guarded' | 'cursed' | 'inspected_wolf' | 'inspected_human';
    winner?: FactionId;
    skipped?: boolean;
  };
  timestamp: number;
}

export interface PendingNightActions {
  seerTargetId: string | null;
  knightTargetId: string | null;
  wolfTargetId: string | null;
}

export interface GameState {
  matchId: string;
  source: 'live' | 'replay';
  matchMode: MatchMode;
  villagePreset: VillagePresetId;
  day: number;
  phase: GamePhase;
  discussionRound: number;
  maxDiscussionRounds: number;
  discussionTimeLimitSec: number;
  discussionElapsedSec: number;
  skippedTurns: number;
  players: PlayerState[];
  speakerQueue: string[];
  activeActorId: string | null;
  votes: VoteRecord[];
  currentDayVotes: Record<string, string>;
  seerChecks: SeerCheckRecord[];
  mediumChecks: MediumCheckRecord[];
  lastGuardedTargetId: string | null;
  pendingNight: PendingNightActions;
  logs: GameLogEntry[];
  winner: FactionId | null;
  winReason: string | null;
  startedAt: number;
  endedAt: number | null;
}

export interface MatchArchiveEntry {
  id: string;
  source: 'live' | 'replay';
  matchMode: MatchMode;
  villagePreset?: VillagePresetId;
  winner: FactionId;
  winReason: string;
  totalDays: number;
  skippedTurns?: number;
  startedAt: number;
  endedAt: number;
  players: Array<{
    id: string;
    name: string;
    provider: ProviderId;
    modelId: string;
    modelLabel: string;
    role: RoleId;
    alive: boolean;
    deathDay: number | null;
    deathCause: CauseOfDeath;
  }>;
  logs: GameLogEntry[];
}

export interface ProviderStatus {
  cloudflareConfigured: boolean;
  openrouterConfigured: boolean;
  nvidiaConfigured: boolean;
  googleConfigured: boolean;
}

export type ProviderHealthState =
  | 'ok'
  | 'rate_limited'
  | 'daily_limit'
  | 'error'
  | 'unconfigured';

export interface ProviderHealthEntry {
  provider: ProviderId;
  configured: boolean;
  state: ProviderHealthState;
  errorCode: string | null;
  message: string | null;
  okCountToday: number;
  rateLimitCountToday: number;
  errorCountToday: number;
  lastSuccessAt: number | null;
  lastErrorAt: number | null;
  resetAt: number | null;
  updatedAt: number | null;
}

export type ProviderHealthMap = Record<ProviderId, ProviderHealthEntry>;

export interface AiTurnRequest {
  provider: ProviderId;
  modelId: string;
  phase:
    | 'DAY_DISCUSSION'
    | 'DAY_VOTE'
    | 'NIGHT_SEER'
    | 'NIGHT_KNIGHT'
    | 'NIGHT_WEREWOLF'
    | 'HUNTER_SHOT';
  day: number;
  actorName: string;
  actorRole: RoleId;
  systemPrompt: string;
  userPrompt: string;
  validTargetIds: string[];
}

export interface AiTurnParsed {
  thought: string;
  speech: string;
  targetId: string | null;
}

export interface AiTurnResponse {
  ok: boolean;
  provider: ProviderId;
  modelId: string;
  result?: AiTurnParsed;
  rawText?: string;
  errorCode?: string;
  message?: string;
  rateLimited?: boolean;
  dailyLimit?: boolean;
  resetAt?: number | null;
  latencyMs?: number;
}
