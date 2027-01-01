import type { BatchJobSnapshot, BatchMatchProgress } from '../src/game/batchTypes.ts';
import type { FactionId, GameState } from '../src/game/types.ts';

export const MAX_AUTO_RESUMES = 10;

export interface SavedMatchFileInfo {
  filePath: string;
  fileName: string;
  sizeBytes?: number;
  logCount?: number;
  winner?: FactionId | null;
  totalDays?: number | null;
  winReason?: string | null;
}

export interface MatchCheckpointPayload {
  state: GameState;
  turnCalls: number;
  errorCount: number;
  savedAt: number;
}

export function sanitizeMatchId(matchId: string): string | null {
  if (typeof matchId !== 'string') return null;
  const trimmed = matchId.trim();
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(trimmed)) return null;
  return trimmed;
}

export function shouldAutoResumeJob(snapshot: BatchJobSnapshot | null | undefined): boolean {
  if (!snapshot || typeof snapshot !== 'object') return false;
  if (!snapshot.jobId || typeof snapshot.jobId !== 'string') return false;
  if (snapshot.status !== 'running') return false;
  if (snapshot.cancelRequested === true) return false;
  const resumes = typeof snapshot.resumeCount === 'number' && Number.isFinite(snapshot.resumeCount)
    ? snapshot.resumeCount
    : 0;
  if (resumes >= MAX_AUTO_RESUMES) return false;
  if (!Array.isArray(snapshot.matches) || snapshot.matches.length === 0) return false;
  return snapshot.matches.some((m) => m.status === 'running' || m.status === 'queued');
}

export function isValidCheckpointState(raw: unknown, expectedMatchId: string): raw is GameState {
  if (!raw || typeof raw !== 'object') return false;
  const s = raw as Record<string, unknown>;
  if (s.matchId !== expectedMatchId) return false;
  if (typeof s.phase !== 'string' || s.phase.length === 0) return false;
  if (typeof s.day !== 'number' || !Number.isFinite(s.day) || s.day < 1) return false;
  if (!Array.isArray(s.players) || s.players.length < 6 || s.players.length > 12) return false;
  if (!Array.isArray(s.speakerQueue)) return false;
  if (!Array.isArray(s.logs)) return false;
  if (!Array.isArray(s.votes)) return false;
  if (!Array.isArray(s.seerChecks)) return false;
  if (!Array.isArray(s.mediumChecks)) return false;
  if (!s.pendingNight || typeof s.pendingNight !== 'object') return false;
  return true;
}

export function planResumeSnapshot(
  snapshot: BatchJobSnapshot,
  savedByMatchId: Record<string, SavedMatchFileInfo>,
  nowMs: number = Date.now()
): {
  snapshot: BatchJobSnapshot;
  pendingIndices: number[];
  alreadySavedIndices: number[];
  resumeCount: number;
} {
  const prevResumes =
    typeof snapshot.resumeCount === 'number' && Number.isFinite(snapshot.resumeCount)
      ? Math.max(0, Math.floor(snapshot.resumeCount))
      : 0;
  const resumeCount = prevResumes + 1;

  const pendingIndices: number[] = [];
  const alreadySavedIndices: number[] = [];

  const matches: BatchMatchProgress[] = snapshot.matches.map((m) => {
    if (m.status === 'completed' || m.status === 'failed' || m.status === 'cancelled') {
      return {
        ...m,
        recentEvents: m.recentEvents ? m.recentEvents.map((ev) => ({ ...ev })) : [],
        playersSummary: m.playersSummary.map((p) => ({ ...p })),
      };
    }

    const existing = savedByMatchId[m.matchId];
    if (existing) {
      alreadySavedIndices.push(m.index);
      return {
        ...m,
        status: 'completed',
        slotLane: null,
        savedFileName: existing.fileName,
        savedFileSizeBytes: existing.sizeBytes ?? m.savedFileSizeBytes ?? null,
        logCount: existing.logCount ?? m.logCount ?? null,
        winner: existing.winner ?? m.winner ?? null,
        totalDays: existing.totalDays ?? m.totalDays ?? null,
        winReason: existing.winReason ?? m.winReason ?? null,
        activeActorName: null,
        activeModelLabel: null,
        activeProvider: null,
        endedAt: m.endedAt ?? nowMs,
        lastEvent: `再起動前に保存済み（${existing.fileName}）`,
        recentEvents: m.recentEvents ? m.recentEvents.map((ev) => ({ ...ev })) : [],
        playersSummary: m.playersSummary.map((p) => ({ ...p })),
      };
    }

    pendingIndices.push(m.index);
    return {
      ...m,
      status: 'queued',
      slotLane: null,
      activeActorName: null,
      activeModelLabel: null,
      activeProvider: null,
      lastEvent: 'サーバー再起動後に自動再開待ち…',
      recentEvents: m.recentEvents ? m.recentEvents.map((ev) => ({ ...ev })) : [],
      playersSummary: m.playersSummary.map((p) => ({ ...p })),
    };
  });

  const nextSnapshot: BatchJobSnapshot = {
    ...snapshot,
    status: 'running',
    cancelRequested: false,
    resumeCount,
    resumedAt: nowMs,
    endedAt: null,
    etaMs: null,
    matches,
    wins: { ...snapshot.wins },
    recentEvents: snapshot.recentEvents ? snapshot.recentEvents.map((ev) => ({ ...ev })) : [],
    warningMessage:
      pendingIndices.length > 0
        ? `サーバー再起動後に自動再開しました（再開 ${resumeCount}回目 / 残り ${pendingIndices.length}戦）。`
        : null,
  };

  return {
    snapshot: nextSnapshot,
    pendingIndices,
    alreadySavedIndices,
    resumeCount,
  };
}
