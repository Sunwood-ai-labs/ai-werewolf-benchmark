import type { BatchJobSnapshot } from '../game/batchTypes.ts';
import type { MatchArchiveEntry, MatchMode, VillagePresetId } from '../game/types.ts';

// Kept strictly synchronized with firebase-blueprint.json and firestore.rules
export const MATCH_ID_PATTERN = /^[a-zA-Z0-9_-]{1,80}$/;
export const SIM_JOB_ID_PATTERN = /^sim-[a-zA-Z0-9_-]{1,64}$/;
export const MAX_WIN_REASON_LEN = 500;
export const MAX_PLAYERS_PER_MATCH = 16;
export const MAX_LOGS_PER_MATCH = 800;
export const MAX_DAYS = 50;
export const MAX_SKIPPED_TURNS = 2000;
export const MAX_EPOCH_MS = 9999999999999;
export const MAX_FIRESTORE_DOC_BYTES = 900_000;

const ALLOWED_MATCH_MODES = new Set<MatchMode>([
  'all_versus',
  'tri_versus',
  'versus',
  'cloudflare_only',
  'openrouter_only',
  'nvidia_only',
  'google_only',
]);

const ALLOWED_VILLAGE_PRESETS = new Set<VillagePresetId>([
  'standard6',
  'fox6',
  'all8',
  'std9',
  'full9',
  'fox10',
  'std12',
  'fox12',
]);

const ALLOWED_SIM_STATUS = new Set(['running', 'completed', 'cancelled', 'failed']);

function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const num = typeof raw === 'number' && Number.isFinite(raw) ? Math.trunc(raw) : fallback;
  return Math.min(max, Math.max(min, num));
}

function clampEpochMs(raw: unknown, fallback: number): number {
  const num = typeof raw === 'number' && Number.isFinite(raw) ? Math.round(raw) : fallback;
  return Math.min(MAX_EPOCH_MS, Math.max(1, num));
}

export function isSafeMatchId(id: string): boolean {
  return MATCH_ID_PATTERN.test(id);
}

export function isSafeSimJobId(jobId: string): boolean {
  return SIM_JOB_ID_PATTERN.test(jobId);
}

export interface SanitizedMatchDoc {
  ownerId: string;
  id: string;
  source: 'live' | 'replay';
  matchMode: MatchMode;
  villagePreset?: VillagePresetId;
  winner: 'village' | 'werewolf' | 'fox';
  winReason: string;
  totalDays: number;
  skippedTurns?: number;
  startedAt: number;
  endedAt: number;
  players: MatchArchiveEntry['players'];
  logs: MatchArchiveEntry['logs'];
}

export function sanitizeMatchForFirestore(
  entry: MatchArchiveEntry,
  ownerId: string
): SanitizedMatchDoc | null {
  if (!ownerId || !entry || typeof entry.id !== 'string' || !isSafeMatchId(entry.id)) {
    return null;
  }
  if (!Array.isArray(entry.players) || entry.players.length < 1) {
    return null;
  }
  if (entry.winner !== 'village' && entry.winner !== 'werewolf' && entry.winner !== 'fox') {
    return null;
  }

  const now = Date.now();
  const startedAt = clampEpochMs(entry.startedAt, now);
  const endedAt = Math.max(startedAt, clampEpochMs(entry.endedAt, startedAt));
  const source: 'live' | 'replay' = entry.source === 'replay' ? 'replay' : 'live';
  const matchMode: MatchMode = ALLOWED_MATCH_MODES.has(entry.matchMode)
    ? entry.matchMode
    : 'all_versus';

  const players = stripUndefined(entry.players.slice(0, MAX_PLAYERS_PER_MATCH));
  let logs = Array.isArray(entry.logs)
    ? stripUndefined(entry.logs.slice(0, MAX_LOGS_PER_MATCH))
    : [];

  const doc: SanitizedMatchDoc = {
    ownerId,
    id: entry.id,
    source,
    matchMode,
    winner: entry.winner,
    winReason: String(entry.winReason ?? '').slice(0, MAX_WIN_REASON_LEN),
    totalDays: clampInt(entry.totalDays, 1, MAX_DAYS, 1),
    startedAt,
    endedAt,
    players,
    logs,
  };

  if (entry.villagePreset && ALLOWED_VILLAGE_PRESETS.has(entry.villagePreset)) {
    doc.villagePreset = entry.villagePreset;
  }
  if (typeof entry.skippedTurns === 'number' && Number.isFinite(entry.skippedTurns)) {
    doc.skippedTurns = clampInt(entry.skippedTurns, 0, MAX_SKIPPED_TURNS, 0);
  }

  // Defensive byte-size guard so writes never breach Firestore's 1 MiB document limit
  let serializedBytes = new TextEncoder().encode(JSON.stringify(doc)).byteLength;
  while (serializedBytes > MAX_FIRESTORE_DOC_BYTES && doc.logs.length > 0) {
    doc.logs = doc.logs.slice(0, Math.floor(doc.logs.length * 0.75));
    serializedBytes = new TextEncoder().encode(JSON.stringify(doc)).byteLength;
  }
  if (serializedBytes > MAX_FIRESTORE_DOC_BYTES) {
    return null;
  }

  return doc;
}

export interface SanitizedSimulationDoc {
  ownerId: string;
  jobId: string;
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  startedAt: number;
  endedAt?: number;
  totalMatches: number;
  concurrency: number;
  completedCount: number;
  failedCount: number;
  cancelledCount: number;
  savedCount: number;
  villageWins: number;
  werewolfWins: number;
  foxWins: number;
}

export function sanitizeSimulationForFirestore(
  job: BatchJobSnapshot,
  ownerId: string
): SanitizedSimulationDoc | null {
  if (!ownerId || !job || typeof job.jobId !== 'string' || !isSafeSimJobId(job.jobId)) {
    return null;
  }
  const status = ALLOWED_SIM_STATUS.has(job.status)
    ? (job.status as SanitizedSimulationDoc['status'])
    : 'completed';
  const startedAt = clampEpochMs(job.startedAt, Date.now());
  const doc: SanitizedSimulationDoc = {
    ownerId,
    jobId: job.jobId,
    status,
    startedAt,
    totalMatches: clampInt(job.config?.totalMatches, 1, 200, 1),
    concurrency: clampInt(job.config?.concurrency, 1, 10, 1),
    completedCount: clampInt(job.completedCount, 0, 200, 0),
    failedCount: clampInt(job.failedCount, 0, 200, 0),
    cancelledCount: clampInt(job.cancelledCount, 0, 200, 0),
    savedCount: clampInt(job.savedCount, 0, 200, 0),
    villageWins: clampInt(job.wins?.village, 0, 200, 0),
    werewolfWins: clampInt(job.wins?.werewolf, 0, 200, 0),
    foxWins: clampInt(job.wins?.fox, 0, 200, 0),
  };
  if (typeof job.endedAt === 'number' && Number.isFinite(job.endedAt)) {
    doc.endedAt = Math.max(startedAt, clampEpochMs(job.endedAt, startedAt));
  }
  return doc;
}

export function findUnsyncedMatchEntries(
  localOrServerEntries: MatchArchiveEntry[],
  existingCloudIds: Set<string>
): MatchArchiveEntry[] {
  const seen = new Set<string>();
  const pending: MatchArchiveEntry[] = [];
  for (const entry of localOrServerEntries) {
    if (!entry || typeof entry.id !== 'string' || !isSafeMatchId(entry.id)) continue;
    if (existingCloudIds.has(entry.id) || seen.has(entry.id)) continue;
    seen.add(entry.id);
    pending.push(entry);
  }
  return pending;
}
