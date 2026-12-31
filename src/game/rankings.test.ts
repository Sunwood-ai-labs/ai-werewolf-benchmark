import test from 'node:test';
import assert from 'node:assert/strict';
import { computeModelRankings } from './rankings';
import { mergeMatchArchives } from './archive';
import type { MatchArchiveEntry } from './types';

function makeEntry(overrides: Partial<MatchArchiveEntry>): MatchArchiveEntry {
  return {
    id: overrides.id ?? 'm1',
    source: overrides.source ?? 'live',
    matchMode: 'versus',
    winner: overrides.winner ?? 'village',
    winReason: 'test',
    totalDays: 2,
    startedAt: 1000,
    endedAt: 2000,
    logs: [],
    players: overrides.players ?? [
      { id: 'p1', name: 'アオイ', provider: 'cloudflare', modelId: '@cf/meta/a', modelLabel: 'Model A', role: 'seer', alive: true, deathDay: null, deathCause: null },
      { id: 'p2', name: 'カイト', provider: 'openrouter', modelId: 'or/b:free', modelLabel: 'Model B', role: 'werewolf', alive: false, deathDay: 2, deathCause: 'exiled' },
    ],
  };
}

test('computeModelRankings ignores sample replay entries and aggregates live win rates accurately', () => {
  const archive: MatchArchiveEntry[] = [
    makeEntry({ id: 'replay-1', source: 'replay', winner: 'werewolf' }),
    makeEntry({ id: 'live-1', source: 'live', winner: 'village' }),
    makeEntry({
      id: 'live-2',
      source: 'live',
      winner: 'werewolf',
      players: [
        { id: 'p1', name: 'アオイ', provider: 'cloudflare', modelId: '@cf/meta/a', modelLabel: 'Model A', role: 'villager', alive: false, deathDay: 1, deathCause: 'attacked' },
        { id: 'p2', name: 'カイト', provider: 'openrouter', modelId: 'or/b:free', modelLabel: 'Model B', role: 'werewolf', alive: true, deathDay: null, deathCause: null },
      ],
    }),
    makeEntry({
      id: 'live-3',
      source: 'live',
      winner: 'village',
      players: [
        { id: 'p1', name: 'アオイ', provider: 'cloudflare', modelId: '@cf/meta/a', modelLabel: 'Model A', role: 'knight', alive: true, deathDay: null, deathCause: null },
        { id: 'p2', name: 'カイト', provider: 'openrouter', modelId: 'or/b:free', modelLabel: 'Model B', role: 'madman', alive: true, deathDay: null, deathCause: null },
      ],
    }),
  ];

  const summary = computeModelRankings(archive);
  assert.equal(summary.totalLiveMatches, 3);
  assert.equal(summary.villageWins, 2);
  assert.equal(summary.werewolfWins, 1);

  assert.equal(summary.modelStats[0].modelId, '@cf/meta/a');
  assert.equal(summary.modelStats[0].wins, 2);
  assert.equal(summary.modelStats[0].winRate, 66.7);
  assert.equal(summary.modelStats[0].survivalRate, 66.7);

  assert.equal(summary.modelStats[1].modelId, 'or/b:free');
  assert.equal(summary.modelStats[1].wins, 1);
  assert.equal(summary.modelStats[1].wolfGames, 3);
  assert.equal(summary.modelStats[1].wolfWins, 1);

  assert.equal(summary.providerStats.cloudflare.winRate, 66.7);
  assert.equal(summary.providerStats.openrouter.winRate, 33.3);
  assert.equal(summary.totalSeatsPlayed, 6);
  assert.equal(summary.villageWinRate, 66.7);
  assert.equal(summary.werewolfWinRate, 33.3);
  assert.equal(summary.avgDays, 2);
  assert.equal(summary.minDays, 2);
  assert.equal(summary.maxDays, 2);
  assert.deepEqual(summary.causeOfDeath, {
    exiled: 1,
    attacked: 1,
    cursed: 0,
    shot: 0,
    survived: 4,
    totalSeats: 6,
  });
  assert.deepEqual(summary.dayDistribution, [
    { day: 2, label: '2日', villageWins: 2, werewolfWins: 1, foxWins: 0, total: 3 },
  ]);
  const seerStat = summary.roleStats.find((r) => r.role === 'seer');
  assert.equal(seerStat?.games, 1);
  assert.equal(seerStat?.wins, 1);
  assert.equal(seerStat?.winRate, 100);
  const wolfStat = summary.roleStats.find((r) => r.role === 'werewolf');
  assert.equal(wolfStat?.games, 2);
  assert.equal(wolfStat?.wins, 1);
  assert.equal(wolfStat?.exiled, 1);
  assert.equal(summary.modelStats[0].roleBreakdown.seer.wins, 1);
  assert.equal(summary.recentMatches.length, 3);
});

test('computeModelRankings handles day distribution, duration range, and empty live state', () => {
  const empty = computeModelRankings([makeEntry({ id: 'rep', source: 'replay' })]);
  assert.equal(empty.totalLiveMatches, 0);
  assert.equal(empty.avgDays, 0);
  assert.equal(empty.minDays, 0);
  assert.equal(empty.maxDays, 0);
  assert.deepEqual(empty.dayDistribution, []);

  const multi = computeModelRankings([
    { ...makeEntry({ id: 'a', source: 'live', winner: 'village' }), totalDays: 1, endedAt: 100 },
    { ...makeEntry({ id: 'b', source: 'live', winner: 'werewolf' }), totalDays: 3, endedAt: 300 },
    { ...makeEntry({ id: 'c', source: 'live', winner: 'werewolf' }), totalDays: 3, endedAt: 200 },
  ]);
  assert.equal(multi.minDays, 1);
  assert.equal(multi.maxDays, 3);
  assert.equal(multi.avgDays, 2.3);
  assert.deepEqual(
    multi.dayDistribution.map((d) => ({ day: d.day, v: d.villageWins, w: d.werewolfWins })),
    [
      { day: 1, v: 1, w: 0 },
      { day: 3, v: 0, w: 2 },
    ]
  );
  assert.deepEqual(multi.recentMatches.map((m) => m.id), ['b', 'c', 'a']);
});

test('mergeMatchArchives deduplicates by id and sorts newest first', () => {
  const local = [
    { ...makeEntry({ id: 'm1', winner: 'village' }), endedAt: 1000 },
    { ...makeEntry({ id: 'm2', winner: 'werewolf' }), endedAt: 3000 },
  ];
  const server = [
    { ...makeEntry({ id: 'm1', winner: 'werewolf' }), endedAt: 1000 },
    { ...makeEntry({ id: 'm3', winner: 'village' }), endedAt: 5000 },
  ];
  const merged = mergeMatchArchives(server, local);
  assert.deepEqual(merged.map((m) => m.id), ['m3', 'm2', 'm1']);
  assert.equal(merged.find((m) => m.id === 'm1')?.winner, 'werewolf');
});

test('computeModelRankings tracks fox wins, cursed/shot deaths, skipped turns, and google provider', () => {
  const summary = computeModelRankings([
    {
      ...makeEntry({
        id: 'fox-1',
        source: 'live',
        winner: 'fox',
        players: [
          { id: 'p1', name: 'ソラ', provider: 'google', modelId: 'gemma-4-31b-it', modelLabel: 'Gemma 4 31B', role: 'fox', alive: true, deathDay: null, deathCause: null },
          { id: 'p2', name: 'ヒナ', provider: 'nvidia', modelId: 'qwen/qwen4-35b-a3b', modelLabel: 'Qwen 4', role: 'hunter', alive: false, deathDay: 2, deathCause: 'attacked' },
          { id: 'p3', name: 'コウ', provider: 'openrouter', modelId: 'or/x:free', modelLabel: 'OR X', role: 'werewolf', alive: false, deathDay: 2, deathCause: 'shot' },
          { id: 'p4', name: 'レン', provider: 'cloudflare', modelId: '@cf/meta/a', modelLabel: 'CF A', role: 'medium', alive: true, deathDay: null, deathCause: null },
        ],
      }),
      matchMode: 'all_versus',
      skippedTurns: 2,
    },
  ]);

  assert.equal(summary.foxWins, 1);
  assert.equal(summary.foxWinRate, 100);
  assert.equal(summary.providerStats.google.wins, 1);
  assert.equal(summary.providerStats.google.winRate, 100);
  assert.equal(summary.causeOfDeath.shot, 1);
  assert.equal(summary.recentMatches[0].skippedTurns, 2);
  assert.ok(summary.familyStats.some((f) => f.family === 'google' && f.wins === 1 && f.winRate === 100));
  assert.ok(summary.familyStats.some((f) => f.family === 'qwen' && f.seatsPlayed === 1));
  assert.ok(summary.recentMatches[0].modelFamilies.includes('google'));
});

