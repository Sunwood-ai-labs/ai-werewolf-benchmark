import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBatchProgressPercent,
  buildBatchSeats,
  computeMatchPhaseStep,
  computeMatchProgressPercent,
  countModelAppearances,
  estimateBatchEtaMs,
  formatBytesCompact,
  formatDurationCompact,
  formatEtaClockTime,
  makeModelCountKey,
  resolveAvailableProviders,
  resolveBatchPresetForMatch,
  validateBatchConfig,
} from './batchHelpers';
import type { ProviderHealthMap, ProviderStatus } from './types';

function makeHealth(overrides: Partial<Record<keyof ProviderHealthMap, 'ok' | 'daily_limit' | 'rate_limited' | 'error' | 'unconfigured'>> = {}): ProviderHealthMap {
  const base = (provider: keyof ProviderHealthMap) => ({
    provider,
    configured: overrides[provider] !== 'unconfigured',
    state: overrides[provider] ?? 'ok',
    errorCode: null,
    message: null,
    okCountToday: 0,
    rateLimitCountToday: 0,
    errorCountToday: 0,
    lastSuccessAt: null,
    lastErrorAt: null,
    resetAt: null,
    updatedAt: null,
  });
  return {
    cloudflare: base('cloudflare'),
    openrouter: base('openrouter'),
    nvidia: base('nvidia'),
    google: base('google'),
  };
}

test('validateBatchConfig clamps invalid values and enforces concurrency <= totalMatches', () => {
  const clamped = validateBatchConfig({
    totalMatches: 2,
    concurrency: 9,
    villagePreset: 'invalid-preset',
    matchMode: 'bad-mode',
    maxDiscussionRounds: 99,
    discussionTimeLimitSec: 5,
    avoidDailyLimited: false,
    autoSkipOnError: true,
  });
  assert.equal(clamped.totalMatches, 2);
  assert.equal(clamped.concurrency, 2);
  assert.equal(clamped.villagePreset, 'mix');
  assert.equal(clamped.matchMode, 'all_versus');
  assert.equal(clamped.maxDiscussionRounds, 4);
  assert.equal(clamped.discussionTimeLimitSec, 60);
  assert.equal(clamped.avoidDailyLimited, false);
  assert.equal(clamped.autoSkipOnError, true);
});

test('resolveBatchPresetForMatch cycles mixed presets and preserves fixed preset', () => {
  assert.equal(resolveBatchPresetForMatch('std12', 3), 'std12');
  const first = resolveBatchPresetForMatch('mix', 1);
  const second = resolveBatchPresetForMatch('mix', 2);
  const third = resolveBatchPresetForMatch('mix', 3);
  const ninth = resolveBatchPresetForMatch('mix', 9);
  assert.equal(first, 'fox10');
  assert.equal(second, 'fox12');
  assert.equal(third, 'std12');
  assert.equal(first, ninth);
});

test('resolveAvailableProviders skips daily_limit provider when avoidDailyLimited is enabled', () => {
  const status: ProviderStatus = {
    cloudflareConfigured: true,
    openrouterConfigured: true,
    nvidiaConfigured: true,
    googleConfigured: false,
  };
  const health = makeHealth({ cloudflare: 'daily_limit', google: 'unconfigured' });
  const avoided = resolveAvailableProviders('all_versus', status, health, true);
  assert.deepEqual(avoided.providers, ['openrouter', 'nvidia']);
  assert.deepEqual(avoided.skippedDailyLimited, ['cloudflare']);

  const included = resolveAvailableProviders('all_versus', status, health, false);
  assert.deepEqual(included.providers, ['cloudflare', 'openrouter', 'nvidia']);
  assert.deepEqual(included.skippedDailyLimited, []);
});

test('buildBatchSeats rotates starting providers across matches and fills requested seats', () => {
  const seatsA = buildBatchSeats(['openrouter', 'nvidia'], 6, {}, 0);
  const seatsB = buildBatchSeats(['openrouter', 'nvidia'], 6, {}, 1);
  assert.equal(seatsA.length, 6);
  assert.equal(seatsB.length, 6);
  assert.equal(seatsA[0].provider, 'openrouter');
  assert.equal(seatsB[0].provider, 'nvidia');
});

test('countModelAppearances ignores replays and buildBatchSeats balances least-played models with reservations', () => {
  const counts = countModelAppearances([
    {
      source: 'replay',
      players: [{ provider: 'google', modelId: 'gemma-4-31b-it' }],
    },
    {
      source: 'live',
      players: [
        { provider: 'cloudflare', modelId: '@cf/meta/llama-3.1-8b-instruct-fast' },
        { provider: 'cloudflare', modelId: '@cf/meta/llama-3.1-8b-instruct-fast' },
        { provider: 'openrouter', modelId: 'openrouter/free' },
      ],
    },
  ]);
  assert.equal(counts[makeModelCountKey('google', 'gemma-4-31b-it')] ?? 0, 0);
  assert.equal(counts[makeModelCountKey('cloudflare', '@cf/meta/llama-3.1-8b-instruct-fast')], 2);
  assert.equal(counts[makeModelCountKey('openrouter', 'openrouter/free')], 1);

  const skewedCounts: Record<string, number> = {
    [makeModelCountKey('openrouter', 'openrouter/free')]: 15,
    [makeModelCountKey('openrouter', 'liquid/lfm-3-1.7b:free')]: 14,
    [makeModelCountKey('openrouter', 'particle-ai/particle-1:free')]: 10,
    [makeModelCountKey('openrouter', 'z-ai/glm-5.3:free')]: 10,
    [makeModelCountKey('openrouter', 'nvidia/nemotron-3.5-lightning:free')]: 10,
    [makeModelCountKey('openrouter', 'recursive/flint-v1.1:free')]: 1,
    [makeModelCountKey('google', 'gemma-4-31b-it')]: 2,
    [makeModelCountKey('google', 'gemma-4-26b-a4b-it')]: 2,
    [makeModelCountKey('cloudflare', '@cf/meta/llama-3.1-8b-instruct-fast')]: 12,
    [makeModelCountKey('cloudflare', '@cf/meta/llama-3.3-70b-instruct-fp8-fast')]: 12,
    [makeModelCountKey('cloudflare', '@cf/mistralai/mistral-small-3.1-24b-instruct')]: 12,
    [makeModelCountKey('cloudflare', '@cf/meta/llama-4-scout-17b-16e-instruct')]: 12,
  };

  const reserveCounts: Record<string, number> = {};
  const seats1 = buildBatchSeats(['cloudflare', 'openrouter', 'google'], 6, {}, 0, {
    modelCounts: skewedCounts,
    reserveCounts,
  });
  const ids1 = new Set(seats1.map((s) => s.modelId));
  assert.equal(ids1.size, 6);
  assert.ok(ids1.has('recursive/flint-v1.1:free'));
  assert.ok(ids1.has('gemma-4-31b-it'));
  assert.ok(ids1.has('gemma-4-26b-a4b-it'));
  assert.ok(!ids1.has('openrouter/free'));
  assert.ok(!ids1.has('liquid/lfm-3-1.7b:free'));

  // Next parallel match sees reserved counts and advances to the remaining least-played models
  const mergedCounts = { ...skewedCounts };
  for (const [k, v] of Object.entries(reserveCounts)) {
    mergedCounts[k] = (mergedCounts[k] ?? 0) + v;
  }
  const seats2 = buildBatchSeats(['cloudflare', 'openrouter', 'google'], 6, {}, 1, {
    modelCounts: mergedCounts,
    reserveCounts,
  });
  const ids2 = new Set(seats2.map((s) => s.modelId));
  assert.ok(!ids2.has('openrouter/free'));
  assert.ok(!ids2.has('liquid/lfm-3-1.7b:free'));
  assert.ok(reserveCounts[makeModelCountKey('openrouter', 'recursive/flint-v1.1:free')] === 2);
});

test('formatDurationCompact and buildBatchProgressPercent handle edge values', () => {
  assert.equal(formatDurationCompact(null), '--');
  assert.equal(formatDurationCompact(42_000), '42秒');
  assert.equal(formatDurationCompact(125_000), '2分5秒');
  assert.equal(
    buildBatchProgressPercent({
      config: {
        totalMatches: 10,
        concurrency: 3,
        villagePreset: 'mix',
        matchMode: 'all_versus',
        maxDiscussionRounds: 2,
        discussionTimeLimitSec: 180,
        avoidDailyLimited: true,
        autoSkipOnError: true,
      },
      completedCount: 3,
      failedCount: 1,
      cancelledCount: 0,
    }),
    40
  );
});

test('formatBytesCompact, computeMatchPhaseStep, and computeMatchProgressPercent work across phases', () => {
  assert.equal(formatBytesCompact(null), '--');
  assert.equal(formatBytesCompact(512), '512 B');
  assert.equal(formatBytesCompact(2048), '2.0 KB');
  assert.equal(formatBytesCompact(2 * 1024 * 1024), '2.00 MB');

  assert.equal(computeMatchPhaseStep('ROLE_REVEAL', 'queued'), 0);
  assert.equal(computeMatchPhaseStep('DAY_DISCUSSION', 'running'), 1);
  assert.equal(computeMatchPhaseStep('DAY_VOTE', 'running'), 2);
  assert.equal(computeMatchPhaseStep('DAY_EXILE', 'running'), 3);
  assert.equal(computeMatchPhaseStep('NIGHT_WEREWOLF', 'running'), 4);
  assert.equal(computeMatchPhaseStep('NIGHT_RESOLVE', 'running'), 5);
  assert.equal(computeMatchPhaseStep('GAME_OVER', 'completed'), 6);

  assert.equal(
    computeMatchProgressPercent({ status: 'queued', phase: 'ROLE_REVEAL', aliveCount: 6, totalPlayers: 6 }),
    0
  );
  assert.equal(
    computeMatchProgressPercent({ status: 'completed', phase: 'GAME_OVER', aliveCount: 3, totalPlayers: 6 }),
    100
  );
  const discussionPct = computeMatchProgressPercent({
    status: 'running',
    phase: 'DAY_DISCUSSION',
    aliveCount: 8,
    totalPlayers: 9,
    discussionRound: 1,
    maxDiscussionRounds: 2,
    speakerCompleted: 4,
    speakerTotal: 8,
  });
  const nightPct = computeMatchProgressPercent({
    status: 'running',
    phase: 'NIGHT_WEREWOLF',
    aliveCount: 8,
    totalPlayers: 9,
  });
  assert.ok(discussionPct > 0 && discussionPct < nightPct && nightPct < 100);
});

test('weighted batch progress and ETA work even before first match finishes', () => {
  const now = 1_700_000_360_000;
  const startedAt = now - 300_000; // 5 minutes elapsed
  const mockMatches = [
    { status: 'running', phase: 'DAY_VOTE', aliveCount: 10, totalPlayers: 10 },
    { status: 'running', phase: 'DAY_DISCUSSION', aliveCount: 12, totalPlayers: 12, discussionRound: 2, maxDiscussionRounds: 2, speakerCompleted: 10, speakerTotal: 12 },
    { status: 'running', phase: 'DAY_DISCUSSION', aliveCount: 12, totalPlayers: 12, discussionRound: 1, maxDiscussionRounds: 2, speakerCompleted: 9, speakerTotal: 12 },
    { status: 'running', phase: 'DAY_DISCUSSION', aliveCount: 9, totalPlayers: 9, discussionRound: 2, maxDiscussionRounds: 2, speakerCompleted: 4, speakerTotal: 9 },
  ] as unknown as Parameters<typeof buildBatchProgressPercent>[0]['matches'];

  const snap = {
    status: 'running' as const,
    startedAt,
    config: {
      totalMatches: 4,
      concurrency: 4,
      villagePreset: 'mix' as const,
      matchMode: 'all_versus' as const,
      maxDiscussionRounds: 2,
      discussionTimeLimitSec: 120,
      avoidDailyLimited: true,
      autoSkipOnError: true,
    },
    completedCount: 0,
    failedCount: 0,
    cancelledCount: 0,
    matches: mockMatches,
  };

  const pct = buildBatchProgressPercent(snap);
  assert.ok(pct >= 6 && pct <= 12, `expected weighted pct around 8%, got ${pct}`);

  const etaMs = estimateBatchEtaMs(snap, now);
  assert.ok(etaMs !== null && etaMs > 60_000);

  const clock = formatEtaClockTime(etaMs, now);
  assert.ok(clock && /^\d{2}:\d{2}頃$/.test(clock));

  const cancelledPct = buildBatchProgressPercent({
    config: snap.config,
    completedCount: 0,
    failedCount: 0,
    cancelledCount: 4,
  });
  assert.equal(cancelledPct, 0);
});

