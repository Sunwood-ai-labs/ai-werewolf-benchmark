import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_LOGS_PER_MATCH,
  MAX_PLAYERS_PER_MATCH,
  MAX_WIN_REASON_LEN,
  findUnsyncedMatchEntries,
  isSafeMatchId,
  isSafeSimJobId,
  sanitizeMatchForFirestore,
  sanitizeSimulationForFirestore,
} from './matchPayload';
import type { MatchArchiveEntry } from '../game/types';
import type { BatchJobSnapshot } from '../game/batchTypes';

function makeEntry(overrides: Partial<MatchArchiveEntry> = {}): MatchArchiveEntry {
  return {
    id: 'par10-12345-1',
    source: 'live',
    matchMode: 'versus',
    villagePreset: 'full9',
    winner: 'fox',
    winReason: '妖狐が生き残りました。',
    totalDays: 3,
    skippedTurns: 2,
    startedAt: 1700000000000,
    endedAt: 1700000050000,
    players: [
      {
        id: 'p1',
        name: 'アオイ',
        provider: 'nvidia',
        modelId: 'model-1',
        modelLabel: 'Model 1',
        role: 'werewolf',
        alive: true,
        deathDay: null,
        deathCause: null,
      },
    ],
    logs: [
      {
        id: 'l1',
        seq: 1,
        day: 1,
        phase: 'DAY_DISCUSSION',
        category: 'discussion',
        visibility: 'public',
        actorId: 'p1',
        targetId: null,
        provider: 'nvidia',
        modelLabel: 'Model 1',
        title: '発言',
        text: 'こんにちは',
        thought: undefined,
        timestamp: 1700000010000,
      },
    ],
    ...overrides,
  };
}

test('isSafeMatchId and isSafeSimJobId reject traversal and oversized ids', () => {
  assert.equal(isSafeMatchId('par10-12345-1'), true);
  assert.equal(isSafeMatchId('../evil'), false);
  assert.equal(isSafeMatchId('a'.repeat(81)), false);
  assert.equal(isSafeSimJobId('sim-abc-123'), true);
  assert.equal(isSafeSimJobId('bad-abc-123'), false);
});

test('sanitizeMatchForFirestore strips undefined fields and bounds lists/strings', () => {
  const longReason = 'あ'.repeat(MAX_WIN_REASON_LEN + 100);
  const manyPlayers = Array.from({ length: MAX_PLAYERS_PER_MATCH + 4 }, (_, i) => ({
    ...makeEntry().players[0],
    id: `p${i}`,
  }));
  const manyLogs = Array.from({ length: MAX_LOGS_PER_MATCH + 50 }, (_, i) => ({
    ...makeEntry().logs[0],
    id: `l${i}`,
    seq: i + 1,
  }));

  const clean = sanitizeMatchForFirestore(
    makeEntry({
      winReason: longReason,
      players: manyPlayers,
      logs: manyLogs,
      skippedTurns: undefined,
      villagePreset: undefined,
    }),
    'user_uid_1'
  );

  assert.ok(clean);
  assert.equal(clean.ownerId, 'user_uid_1');
  assert.equal(clean.winReason.length, MAX_WIN_REASON_LEN);
  assert.equal(clean.players.length, MAX_PLAYERS_PER_MATCH);
  assert.equal(clean.logs.length, MAX_LOGS_PER_MATCH);
  assert.equal('skippedTurns' in clean, false);
  assert.equal('villagePreset' in clean, false);
  assert.equal('thought' in clean.logs[0], false);
});

test('sanitizeMatchForFirestore ensures endedAt >= startedAt and rejects invalid ids', () => {
  assert.equal(sanitizeMatchForFirestore(makeEntry({ id: '../hack' }), 'uid1'), null);
  const fixed = sanitizeMatchForFirestore(
    makeEntry({ startedAt: 2000, endedAt: 1000 }),
    'uid1'
  );
  assert.ok(fixed);
  assert.equal(fixed.endedAt, fixed.startedAt);
});

test('findUnsyncedMatchEntries skips duplicates and existing cloud IDs', () => {
  const entries = [makeEntry({ id: 'a' }), makeEntry({ id: 'b' }), makeEntry({ id: 'b' }), makeEntry({ id: 'c' })];
  const unsynced = findUnsyncedMatchEntries(entries, new Set(['a']));
  assert.deepEqual(
    unsynced.map((e) => e.id),
    ['b', 'c']
  );
});

test('sanitizeSimulationForFirestore formats batch summary strictly', () => {
  const job = {
    jobId: 'sim-20270101-1',
    status: 'completed',
    config: { totalMatches: 10, concurrency: 3 },
    startedAt: 1700000000000,
    endedAt: 1700000500000,
    completedCount: 10,
    failedCount: 0,
    cancelledCount: 0,
    savedCount: 10,
    wins: { village: 4, werewolf: 4, fox: 2 },
  } as unknown as BatchJobSnapshot;

  const doc = sanitizeSimulationForFirestore(job, 'uid1');
  assert.ok(doc);
  assert.equal(doc.ownerId, 'uid1');
  assert.equal(doc.totalMatches, 10);
  assert.equal(doc.villageWins, 4);
  assert.equal(doc.foxWins, 2);
});
