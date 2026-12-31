import type { FactionId, GamePhase, MatchMode, ProviderId, VillagePresetId } from './types';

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
  aliveCount: number;
  totalPlayers: number;
  activeActorName: string | null;
  activeModelLabel: string | null;
  activeProvider: ProviderId | null;
  lastEvent: string;
  turnCalls: number;
  skippedTurns: number;
  errorCount: number;
  totalDays: number | null;
  winner: FactionId | null;
  winReason: string | null;
  savedFileName: string | null;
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
  wins: {
    village: number;
    werewolf: number;
    fox: number;
  };
  etaMs: number | null;
  matches: BatchMatchProgress[];
  recentEvents: BatchEventEntry[];
  warningMessage: string | null;
}
