import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_AUTO_RESUMES,
  isValidCheckpointState,
  planResumeSnapshot,
  sanitizeMatchId,
  shouldAutoResumeJob,
} from './batchResume.ts';
import type { BatchJobSnapshot } from '../src/game/batchTypes.ts';

function makeSnapshot(overrides: Partial<BatchJobSnapshot> = {}): BatchJobSnapshot {
  return {
    jobId: 'sim-100',
    status: 'running',
    config: {
      totalMatches: 4,
      concurrency: 2,
      villagePreset: 'standard6',
      matchMode: 'all_versus',
      maxDiscussionRounds: 2,
      discussionTimeLimitSec: 180,
      avoidDailyLimited: true,
      autoSkipOnError: true,
    },
    startedAt: 1000,
    endedAt: null,
    completedCount: 1,
    failedCount: 0,
    cancelledCount: 0,
    runningCount: 2,
    queuedCount: 1,
    totalCalls: 40,
    totalSkips: 2,
    totalErrors: 2,
    savedCount: 1,
    wins: { village: 1, werewolf: 0, fox: 0 },
    etaMs: null,
    recentEvents: [],
    warningMessage: null,
    matches: [
      {
        index: 1,
        matchId: 'sim-100-1',
        slotLane: 1,
        villagePreset: 'standard6',
        villageLabel: '6人・基本',
        status: 'running',
        day: 2,
        phase: 'DAY_VOTE',
        phaseLabel: '昼・投票',
        aliveCount: 4,
        totalPlayers: 6,
        activeActorName: 'ユキ',
        activeModelLabel: 'Gemma 4 31B',
        activeProvider: 'google',
        lastEvent: '2日目 投票',
        turnCalls: 20,
        skippedTurns: 1,
        errorCount: 1,
        totalDays: null,
        winner: null,
        winReason: null,
        savedFileName: null,
        startedAt: 1000,
        endedAt: null,
        errorMessage: null,
        playersSummary: [],
      },
      {
        index: 2,
        matchId: 'sim-100-2',
        slotLane: 2,
        villagePreset: 'standard6',
        villageLabel: '6人・基本',
        status: 'completed',
        day: 3,
        phase: 'GAME_OVER',
        phaseLabel: '終局',
        aliveCount: 3,
        totalPlayers: 6,
        activeActorName: null,
        activeModelLabel: null,
        activeProvider: null,
        lastEvent: '決着',
        turnCalls: 15,
        skippedTurns: 1,
        errorCount: 1,
        totalDays: 3,
        winner: 'village',
        winReason: '人狼追放',
        savedFileName: '2027-01-01_sim-100-2.json',
        startedAt: 1000,
        endedAt: 5000,
        errorMessage: null,
        playersSummary: [],
      },
      {
        index: 3,
        matchId: 'sim-100-3',
        slotLane: 2,
        villagePreset: 'standard6',
        villageLabel: '6人・基本',
        status: 'running',
        day: 1,
        phase: 'DAY_DISCUSSION',
        phaseLabel: '昼・議論',
        aliveCount: 6,
        totalPlayers: 6,
        activeActorName: 'アオイ',
        activeModelLabel: 'Llama 3.1 8B Fast',
        activeProvider: 'cloudflare',
        lastEvent: '議論中',
        turnCalls: 5,
        skippedTurns: 0,
        errorCount: 0,
        totalDays: null,
        winner: null,
        winReason: null,
        savedFileName: null,
        startedAt: 5000,
        endedAt: null,
        errorMessage: null,
        playersSummary: [],
      },
      {
        index: 4,
        matchId: 'sim-100-4',
        slotLane: null,
        villagePreset: 'standard6',
        villageLabel: '6人・基本',
        status: 'queued',
        day: 1,
        phase: 'ROLE_REVEAL',
        phaseLabel: '配役',
        aliveCount: 6,
        totalPlayers: 6,
        activeActorName: null,
        activeModelLabel: null,
        activeProvider: null,
        lastEvent: '開始待ち',
        turnCalls: 0,
        skippedTurns: 0,
        errorCount: 0,
        totalDays: null,
        winner: null,
        winReason: null,
        savedFileName: null,
        startedAt: null,
        endedAt: null,
        errorMessage: null,
        playersSummary: [],
      },
    ],
    ...overrides,
  };
}

test('shouldAutoResumeJob only resumes active non-cancelled jobs below max retry cap', () => {
  assert.equal(shouldAutoResumeJob(makeSnapshot()), true);
  assert.equal(shouldAutoResumeJob(makeSnapshot({ status: 'completed' })), false);
  assert.equal(shouldAutoResumeJob(makeSnapshot({ status: 'cancelled' })), false);
  assert.equal(shouldAutoResumeJob(makeSnapshot({ cancelRequested: true })), false);
  assert.equal(shouldAutoResumeJob(makeSnapshot({ resumeCount: MAX_AUTO_RESUMES })), false);
  assert.equal(shouldAutoResumeJob(null), false);
});

test('planResumeSnapshot reconciles already-saved match files and queues only remaining matches', () => {
  const snap = makeSnapshot();
  const plan = planResumeSnapshot(
    snap,
    {
      'sim-100-1': {
        filePath: '/data/matches/2027-01-01_sim-100-1.json',
        fileName: '2027-01-01_sim-100-1.json',
        sizeBytes: 1234,
        logCount: 42,
        winner: 'werewolf',
        totalDays: 2,
      },
    },
    9999
  );

  assert.equal(plan.resumeCount, 1);
  assert.deepEqual(plan.alreadySavedIndices, [1]);
  assert.deepEqual(plan.pendingIndices, [3, 4]);
  assert.equal(plan.snapshot.matches[0].status, 'completed');
  assert.equal(plan.snapshot.matches[0].winner, 'werewolf');
  assert.equal(plan.snapshot.matches[1].status, 'completed');
  assert.equal(plan.snapshot.matches[2].status, 'queued');
  assert.equal(plan.snapshot.matches[2].slotLane, null);
  assert.equal(plan.snapshot.matches[3].status, 'queued');
  assert.equal(plan.snapshot.resumedAt, 9999);
  assert.equal(plan.snapshot.resumeCount, 1);
});

test('isValidCheckpointState checks required shape and matching matchId', () => {
  const valid = {
    matchId: 'sim-100-1',
    phase: 'DAY_VOTE',
    day: 2,
    players: new Array(6).fill({}),
    speakerQueue: ['p1'],
    logs: [],
    votes: [],
    seerChecks: [],
    mediumChecks: [],
    pendingNight: { seerTargetId: null, knightTargetId: null, wolfTargetId: null },
  };
  assert.equal(isValidCheckpointState(valid, 'sim-100-1'), true);
  assert.equal(isValidCheckpointState(valid, 'other-id'), false);
  assert.equal(isValidCheckpointState({ ...valid, players: [] }, 'sim-100-1'), false);
  assert.equal(isValidCheckpointState(null, 'sim-100-1'), false);
});

test('sanitizeMatchId blocks path traversal and invalid chars', () => {
  assert.equal(sanitizeMatchId('sim-1798806965675-1'), 'sim-1798806965675-1');
  assert.equal(sanitizeMatchId('../secret'), null);
  assert.equal(sanitizeMatchId('foo/bar'), null);
  assert.equal(sanitizeMatchId(''), null);
});
