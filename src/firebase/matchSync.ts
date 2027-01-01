import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import type { BatchJobSnapshot } from '../game/batchTypes';
import type { MatchArchiveEntry } from '../game/types';
import { db } from './config';
import { handleFirestoreError, OperationType } from './errors';
import {
  findUnsyncedMatchEntries,
  isSafeMatchId,
  sanitizeMatchForFirestore,
  sanitizeSimulationForFirestore,
} from './matchPayload';

const MATCHES_COLLECTION = 'matches';
const SIMULATIONS_COLLECTION = 'simulations';
const DEFAULT_CLOUD_LIMIT = 300;

export async function fetchCloudMatches(ownerId: string): Promise<MatchArchiveEntry[]> {
  if (!ownerId) return [];
  try {
    const q = query(
      collection(db, MATCHES_COLLECTION),
      where('ownerId', '==', ownerId),
      limit(DEFAULT_CLOUD_LIMIT)
    );
    const snap = await getDocs(q);
    const entries: MatchArchiveEntry[] = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data() as Record<string, unknown>;
      if (typeof data.id === 'string' && Array.isArray(data.players)) {
        entries.push({
          id: data.id,
          source: data.source === 'replay' ? 'replay' : 'live',
          matchMode: (data.matchMode as MatchArchiveEntry['matchMode']) ?? 'all_versus',
          villagePreset: data.villagePreset as MatchArchiveEntry['villagePreset'],
          winner: (data.winner as MatchArchiveEntry['winner']) ?? 'village',
          winReason: String(data.winReason ?? ''),
          totalDays: Number(data.totalDays ?? 1),
          skippedTurns: typeof data.skippedTurns === 'number' ? data.skippedTurns : undefined,
          startedAt: Number(data.startedAt ?? 0),
          endedAt: Number(data.endedAt ?? 0),
          players: data.players as MatchArchiveEntry['players'],
          logs: Array.isArray(data.logs) ? (data.logs as MatchArchiveEntry['logs']) : [],
        });
      }
    });
    return entries.sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, MATCHES_COLLECTION);
  }
}

export async function upsertCloudMatch(entry: MatchArchiveEntry, ownerId: string): Promise<boolean> {
  const clean = sanitizeMatchForFirestore(entry, ownerId);
  if (!clean) return false;
  const path = `${MATCHES_COLLECTION}/${clean.id}`;
  const docRef = doc(db, MATCHES_COLLECTION, clean.id);
  try {
    const existingSnap = await getDoc(docRef);
    if (existingSnap.exists()) {
      // Idempotent skip saves write quota for already-synced completed matches
      return false;
    }
    await setDoc(docRef, {
      ...clean,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function syncMatchesToCloud(
  localEntries: MatchArchiveEntry[],
  ownerId: string,
  knownCloudIds?: Set<string>
): Promise<{ uploaded: number; skipped: number; totalCloud: number }> {
  const existingEntries = knownCloudIds ? null : await fetchCloudMatches(ownerId);
  const cloudIds = knownCloudIds ?? new Set((existingEntries ?? []).map((e) => e.id));
  const pending = findUnsyncedMatchEntries(localEntries, cloudIds);

  let uploaded = 0;
  let skipped = localEntries.length - pending.length;

  for (const entry of pending) {
    const clean = sanitizeMatchForFirestore(entry, ownerId);
    if (!clean) {
      skipped++;
      continue;
    }
    const path = `${MATCHES_COLLECTION}/${clean.id}`;
    try {
      await setDoc(doc(db, MATCHES_COLLECTION, clean.id), {
        ...clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      cloudIds.add(clean.id);
      uploaded++;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  return { uploaded, skipped, totalCloud: cloudIds.size };
}

export async function deleteCloudMatches(matchIds: string[], ownerId: string): Promise<number> {
  if (!ownerId) return 0;
  let deleted = 0;
  for (const matchId of matchIds) {
    if (!isSafeMatchId(matchId)) continue;
    const path = `${MATCHES_COLLECTION}/${matchId}`;
    try {
      await deleteDoc(doc(db, MATCHES_COLLECTION, matchId));
      deleted++;
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }
  return deleted;
}

export async function saveSimulationSummaryToCloud(
  job: BatchJobSnapshot,
  ownerId: string
): Promise<boolean> {
  const clean = sanitizeSimulationForFirestore(job, ownerId);
  if (!clean) return false;
  const path = `${SIMULATIONS_COLLECTION}/${clean.jobId}`;
  const docRef = doc(db, SIMULATIONS_COLLECTION, clean.jobId);
  try {
    const existingSnap = await getDoc(docRef);
    if (!existingSnap.exists()) {
      await setDoc(docRef, {
        ...clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return true;
    }
    const existingData = existingSnap.data() as Record<string, unknown>;
    // Terminal statuses are immutable in firestore.rules
    if (existingData.status !== 'running') {
      return false;
    }
    await setDoc(
      docRef,
      {
        status: clean.status,
        ...(clean.endedAt !== undefined ? { endedAt: clean.endedAt } : {}),
        completedCount: clean.completedCount,
        failedCount: clean.failedCount,
        cancelledCount: clean.cancelledCount,
        savedCount: clean.savedCount,
        villageWins: clean.villageWins,
        werewolfWins: clean.werewolfWins,
        foxWins: clean.foxWins,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
