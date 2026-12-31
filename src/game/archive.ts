import type { GameState, MatchArchiveEntry } from './types';

const ARCHIVE_KEY = 'moon_werewolf_match_archive_v1';
const MAX_LOCAL_ENTRIES = 60;

export function buildMatchArchiveEntry(state: GameState): MatchArchiveEntry | null {
  if (!state.winner) return null;
  return {
    id: state.matchId,
    source: state.source,
    matchMode: state.matchMode,
    villagePreset: state.villagePreset,
    winner: state.winner,
    winReason: state.winReason ?? '',
    totalDays: state.day,
    skippedTurns: state.skippedTurns,
    startedAt: state.startedAt,
    endedAt: state.endedAt ?? Date.now(),
    players: state.players.map((p) => ({
      id: p.id,
      name: p.name,
      provider: p.provider,
      modelId: p.modelId,
      modelLabel: p.modelLabel,
      role: p.role,
      alive: p.alive,
      deathDay: p.deathDay,
      deathCause: p.deathCause,
    })),
    logs: state.logs,
  };
}

export function mergeMatchArchives(
  serverEntries: MatchArchiveEntry[],
  localEntries: MatchArchiveEntry[],
  maxEntries: number = 200
): MatchArchiveEntry[] {
  const byId = new Map<string, MatchArchiveEntry>();
  for (const item of localEntries) {
    if (item && typeof item.id === 'string') {
      byId.set(item.id, item);
    }
  }
  for (const item of serverEntries) {
    if (item && typeof item.id === 'string') {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
    .slice(0, maxEntries);
}

export function loadMatchArchive(): MatchArchiveEntry[] {
  try {
    const raw = window.localStorage.getItem(ARCHIVE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as MatchArchiveEntry[];
  } catch {
    return [];
  }
}

export function saveMatchToArchive(state: GameState): MatchArchiveEntry[] {
  const entry = buildMatchArchiveEntry(state);
  if (!entry) return loadMatchArchive();

  try {
    const updated = mergeMatchArchives([entry], loadMatchArchive(), MAX_LOCAL_ENTRIES);
    window.localStorage.setItem(ARCHIVE_KEY, JSON.stringify(updated));
    return updated;
  } catch {
    return loadMatchArchive();
  }
}

export async function fetchServerMatchArchive(): Promise<MatchArchiveEntry[]> {
  try {
    const resp = await fetch('/api/matches');
    if (!resp.ok) return [];
    const data = (await resp.json()) as { entries?: unknown };
    return Array.isArray(data.entries) ? (data.entries as MatchArchiveEntry[]) : [];
  } catch {
    return [];
  }
}

export async function saveMatchToServerArchive(entry: MatchArchiveEntry): Promise<void> {
  try {
    await fetch('/api/matches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    });
  } catch {
    // Keep local copy safely even if server request fails
  }
}

export function clearMatchArchive(): MatchArchiveEntry[] {
  try {
    window.localStorage.removeItem(ARCHIVE_KEY);
  } catch {
    // ignore storage quota errors
  }
  return [];
}

export async function clearServerMatchArchive(): Promise<void> {
  try {
    await fetch('/api/matches', { method: 'DELETE' });
  } catch {
    // ignore network failure
  }
}
