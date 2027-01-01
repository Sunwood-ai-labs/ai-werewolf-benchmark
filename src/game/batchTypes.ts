import type { FactionId, GamePhase, MatchMode, ProviderId, VillagePresetId } from './types.ts';

export type BatchVillageChoice = 'mix' | VillagePresetId;

export type BatchJobStatus = 'running' | 'completed' | 'cancelled' | 'failed';

export type BatchMatchSlotStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface BatchSimulationConfig {
  totalMatches: number;
  concurrency: number;
  villagePreset: BatchVillageChoice;
  matchMode: MatchMode;
  maxDiscussionRounds: number;
  discussionTimeLimitSec: number;
  avoidDailyLimited: boolean;
  autoSkipOnError: boolean;
}

export interface BatchPlayerSummary {
  name: string;
  provider: ProviderId;
  modelLabel: string;
  role: string;
  alive: boolean;
}

export interface BatchMatchEvent {
  timestamp: number;
  level: BatchEventLevel;
  message: string;
}

export interface BatchMatchProgress {
  index: number; // 1-based display index
  matchId: string;
  slotLane: number | null; // 1..concurrency while running or last used
  villagePreset: VillagePresetId;
  villageLabel: string;
  status: BatchMatchSlotStatus;
  day: number;
  phase: GamePhase;
  phaseLabel: string;
  discussionRound?: number;
  maxDiscussionRounds?: number;
  speakerCompleted?: number;
  speakerTotal?: number;
  aliveCount: number;
  totalPlayers: number;
  activeActorName: string | null;
  activeModelLabel: string | null;
  activeProvider: ProviderId | null;
  lastEvent: string;
  recentEvents?: BatchMatchEvent[];
  turnCalls: number;
  skippedTurns: number;
  errorCount: number;
  totalDays: number | null;
  winner: FactionId | null;
  winReason: string | null;
  savedFileName: string | null;
  savedFileSizeBytes?: number | null;
  logCount?: number | null;
  startedAt: number | null;
  endedAt: number | null;
  errorMessage: string | null;
  playersSummary: BatchPlayerSummary[];
}

export type BatchEventLevel = 'info' | 'win' | 'warn' | 'error' | 'save';

export interface BatchEventEntry {
  id: number;
  timestamp: number;
  matchIndex: number | null;
  slotLane: number | null;
  level: BatchEventLevel;
  message: string;
}

export interface BatchJobSnapshot {
  jobId: string;
  status: BatchJobStatus;
  config: BatchSimulationConfig;
  startedAt: number;
  endedAt: number | null;
  completedCount: number;
  failedCount: number;
  cancelledCount: number;
  runningCount: number;
  queuedCount: number;
  totalCalls: number;
  totalSkips: number;
  totalErrors: number;
  savedCount: number;
  summaryFileName?: string | null;
  wins: {
    village: number;
    werewolf: number;
    fox: number;
  };
  etaMs: number | null;
  matches: BatchMatchProgress[];
  recentEvents: BatchEventEntry[];
  warningMessage: string | null;
  cancelRequested?: boolean;
  resumeCount?: number;
  resumedAt?: number | null;
}

export interface BatchSummaryListItem {
  jobId: string;
  status: BatchJobStatus;
  startedAt: number;
  endedAt: number | null;
  totalMatches: number;
  concurrency: number;
  completedCount: number;
  failedCount: number;
  cancelledCount: number;
  savedCount: number;
  wins: { village: number; werewolf: number; fox: number };
  summaryFileName: string;
  config?: Partial<BatchSimulationConfig>;
}
