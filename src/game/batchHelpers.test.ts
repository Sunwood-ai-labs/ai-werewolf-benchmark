import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBatchProgressPercent,
  buildBatchSeats,
  computeMatchPhaseStep,
  computeMatchProgressPercent,
  formatBytesCompact,
  formatDurationCompact,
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
  const sixth = resolveBatchPresetForMatch('mix', 6);
  assert.notEqual(first, second);
  assert.equal(first, sixth);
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
