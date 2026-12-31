import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DISCUSSION_ROUNDS,
  DEFAULT_DISCUSSION_TIME_LIMIT_SEC,
  MIN_DISCUSSION_ROUNDS,
  buildUserPrompt,
  checkWinCondition,
  clampDiscussionRounds,
  clampDiscussionTimeLimit,
  createInitialGameState,
  createMediumCheck,
  formatCountdown,
  getValidNightTargets,
  getValidVoteTargets,
  looksLikeReasoningLeak,
  parseAiTurnOutput,
  resolveNightActions,
  shouldEndDiscussionByTime,
  tallyVotes,
} from './rules';
import { VILLAGE_PRESETS, buildDefaultSeats, getModelFamily, isValidFreeModelId } from './models';

test('default seats split evenly between Cloudflare and OpenRouter in versus mode', () => {
  const seats = buildDefaultSeats('versus');
  assert.equal(seats.length, 6);
  const cfCount = seats.filter((s) => s.provider === 'cloudflare').length;
  const orCount = seats.filter((s) => s.provider === 'openrouter').length;
  assert.equal(cfCount, 3);
  assert.equal(orCount, 3);
});

test('default seats split evenly across Cloudflare, OpenRouter, and NVIDIA in tri_versus mode', () => {
  const seats = buildDefaultSeats('tri_versus');
  assert.equal(seats.length, 6);
  assert.equal(seats.filter((s) => s.provider === 'cloudflare').length, 2);
  assert.equal(seats.filter((s) => s.provider === 'openrouter').length, 2);
  assert.equal(seats.filter((s) => s.provider === 'nvidia').length, 2);

  const nvOnly = buildDefaultSeats('nvidia_only');
  assert.equal(nvOnly.filter((s) => s.provider === 'nvidia').length, 6);
});

test('isValidFreeModelId enforces provider prefixes and blocks traversal', () => {
  assert.equal(isValidFreeModelId('cloudflare', '@cf/meta/llama-3.1-8b-instruct-fast'), true);
  assert.equal(isValidFreeModelId('cloudflare', 'openai/gpt-4o'), false);
  assert.equal(isValidFreeModelId('cloudflare', '@cf/../../secret'), false);
  assert.equal(isValidFreeModelId('openrouter', 'openrouter/free'), true);
  assert.equal(isValidFreeModelId('openrouter', 'nvidia/nemotron-3.5-lightning:free'), true);
  assert.equal(isValidFreeModelId('openrouter', 'anthropic/claude-3.5-sonnet'), false);
  assert.equal(isValidFreeModelId('nvidia', 'nvidia/llama-3.1-nemotron-70b-instruct'), true);
  assert.equal(isValidFreeModelId('nvidia', 'meta/llama-3.3-70b-instruct'), true);
  assert.equal(isValidFreeModelId('nvidia', '../etc/passwd'), false);
  assert.equal(isValidFreeModelId('nvidia', 'no-slash-model'), false);
});

test('checkWinCondition handles village win, wolf parity win, and ongoing state', () => {
  const seats = buildDefaultSeats('versus');
  const ongoing = createInitialGameState(seats, {
    source: 'replay',
    matchMode: 'versus',
    roles: ['werewolf', 'madman', 'seer', 'knight', 'villager', 'villager'],
  });
  assert.equal(checkWinCondition(ongoing.players).winner, null);

  const villageWin = ongoing.players.map((p) => (p.role === 'werewolf' ? { ...p, alive: false } : p));
  assert.equal(checkWinCondition(villageWin).winner, 'village');

  const wolfParity = ongoing.players.map((p, idx) => (idx >= 2 ? { ...p, alive: false } : p));
  assert.equal(checkWinCondition(wolfParity).winner, 'werewolf');
});

test('tallyVotes identifies clear majority and handles ties deterministically', () => {
  const clear = tallyVotes({ p1: 'p3', p2: 'p3', p4: 'p5' }, ['p1', 'p2', 'p3', 'p4', 'p5'], () => 0);
  assert.equal(clear.exiledId, 'p3');
  assert.equal(clear.wasTie, false);
  assert.equal(clear.counts.p3, 2);

  const tied = tallyVotes({ p1: 'p2', p3: 'p4' }, ['p1', 'p2', 'p3', 'p4'], () => 0.99);
  assert.equal(tied.wasTie, true);
  assert.deepEqual(tied.tiedIds, ['p2', 'p4']);
  assert.equal(tied.exiledId, 'p4');
});

test('resolveNightActions respects knight guard and distinguishes madman from werewolf', () => {
  const seats = buildDefaultSeats('versus');
  const state = createInitialGameState(seats, {
    source: 'replay',
    matchMode: 'versus',
    roles: ['werewolf', 'madman', 'seer', 'knight', 'villager', 'villager'],
  });

  const saved = resolveNightActions(
    state.players,
    { seerTargetId: 'p2', knightTargetId: 'p3', wolfTargetId: 'p3' },
    1
  );
  assert.equal(saved.guardedSave, true);
  assert.equal(saved.killedId, null);
  assert.equal(saved.seerResult?.result, 'not_werewolf');

  const killed = resolveNightActions(
    state.players,
    { seerTargetId: 'p1', knightTargetId: 'p4', wolfTargetId: 'p5' },
    1
  );
  assert.equal(killed.guardedSave, false);
  assert.equal(killed.killedId, 'p5');
  assert.equal(killed.seerResult?.result, 'werewolf');
});

test('valid targets exclude self and prevent werewolf self-attack', () => {
  const seats = buildDefaultSeats('versus');
  const state = createInitialGameState(seats, {
    source: 'replay',
    matchMode: 'versus',
    roles: ['werewolf', 'madman', 'seer', 'knight', 'villager', 'villager'],
  });
  assert.equal(getValidVoteTargets(state.players, 'p1').includes('p1'), false);
  assert.equal(getValidNightTargets(state.players, 'p1', 'werewolf').includes('p1'), false);
  assert.equal(getValidNightTargets(state.players, 'p4', 'knight').includes('p4'), false);
});

test('parseAiTurnOutput parses clean JSON, fenced JSON, and invalid target fallbacks', () => {
  const clean = parseAiTurnOutput(
    '{"thought":"レンが怪しい","speech":"レンさんの発言を整理したいです。","targetId":"p3"}',
    ['p2', 'p3'],
    true
  );
  assert.equal(clean.thought, 'レンが怪しい');
  assert.equal(clean.targetId, 'p3');

  const fenced = parseAiTurnOutput(
    '<think>internal reasoning</think>\n```json\n{"thought":"様子見","speech":"慎重に進めます。","targetId":"p999"}\n```',
    ['p2', 'p4'],
    true
  );
  assert.equal(fenced.thought, '様子見');
  assert.equal(fenced.speech, '慎重に進めます。');
  assert.equal(fenced.targetId, 'p2');
});

test('createInitialGameState assigns Seer a random Day-0 White check that is never self or werewolf', () => {
  const seats = buildDefaultSeats('versus');
  const state = createInitialGameState(seats, {
    source: 'live',
    matchMode: 'versus',
    roles: ['werewolf', 'madman', 'seer', 'knight', 'villager', 'villager'],
    rng: () => 0.4,
  });
  assert.equal(state.seerChecks.length, 1);
  const check = state.seerChecks[0];
  assert.equal(check.day, 0);
  assert.equal(check.result, 'not_werewolf');
  const target = state.players.find((p) => p.id === check.targetId);
  assert.ok(target);
  assert.notEqual(target.role, 'seer');
  assert.notEqual(target.role, 'werewolf');
  assert.ok(
    state.logs.some((l) => l.visibility === 'secret' && l.category === 'night' && l.title.includes('初日ランダム白'))
  );
});

test('discussion rounds default to and enforce at least 2 rounds', () => {
  assert.equal(MIN_DISCUSSION_ROUNDS, 2);
  assert.equal(clampDiscussionRounds(undefined), DEFAULT_DISCUSSION_ROUNDS);
  assert.equal(clampDiscussionRounds(1), 2);
  assert.equal(clampDiscussionRounds(0), 2);
  assert.equal(clampDiscussionRounds(3), 3);
  assert.equal(clampDiscussionRounds(99), 6);

  const seats = buildDefaultSeats('versus');
  const state = createInitialGameState(seats, {
    source: 'live',
    matchMode: 'versus',
    maxDiscussionRounds: 1,
  });
  assert.equal(state.maxDiscussionRounds, 2);
  assert.equal(state.discussionTimeLimitSec, DEFAULT_DISCUSSION_TIME_LIMIT_SEC);
  assert.equal(state.discussionElapsedSec, 0);
});

test('discussion time limit cutoff and countdown formatting work accurately', () => {
  assert.equal(clampDiscussionTimeLimit(undefined), 90);
  assert.equal(clampDiscussionTimeLimit(10), 30);
  assert.equal(clampDiscussionTimeLimit(120), 120);
  assert.equal(clampDiscussionTimeLimit(999), 600);

  assert.equal(shouldEndDiscussionByTime(89, 90), false);
  assert.equal(shouldEndDiscussionByTime(90, 90), true);
  assert.equal(shouldEndDiscussionByTime(105, 90), true);
  assert.equal(shouldEndDiscussionByTime(10, 0), false);

  assert.equal(formatCountdown(90), '1:30');
  assert.equal(formatCountdown(59.2), '1:00');
  assert.equal(formatCountdown(9), '0:09');
  assert.equal(formatCountdown(-5), '0:00');
});

test('buildUserPrompt includes round number and remaining time for live discussion', () => {
  const seats = buildDefaultSeats('versus');
  const state = {
    ...createInitialGameState(seats, {
      source: 'live',
      matchMode: 'versus',
      maxDiscussionRounds: 3,
      discussionTimeLimitSec: 90,
    }),
    discussionRound: 2,
    discussionElapsedSec: 70,
  };
  const prompt = buildUserPrompt(state, state.players[0], 'DAY_DISCUSSION', []);
  assert.ok(prompt.includes('2/3周目'));
  assert.ok(prompt.includes('残り約20秒'));
  assert.ok(prompt.includes('時間が迫っているため'));
});

test('all_versus distributes 8 seats evenly across all 4 configured providers and validates google models', () => {
  const seats = buildDefaultSeats(
    'all_versus',
    undefined,
    undefined,
    undefined,
    undefined,
    8,
    {
      cloudflareConfigured: true,
      openrouterConfigured: true,
      nvidiaConfigured: true,
      googleConfigured: true,
    }
  );
  assert.equal(seats.length, 8);
  assert.equal(seats.filter((s) => s.provider === 'cloudflare').length, 2);
  assert.equal(seats.filter((s) => s.provider === 'openrouter').length, 2);
  assert.equal(seats.filter((s) => s.provider === 'nvidia').length, 2);
  assert.equal(seats.filter((s) => s.provider === 'google').length, 2);

  assert.equal(isValidFreeModelId('google', 'gemma-4-31b-it'), true);
  assert.equal(isValidFreeModelId('google', 'gemma-4-26b-a4b-it'), true);
  assert.equal(isValidFreeModelId('google', 'gpt-4o'), false);
  assert.equal(isValidFreeModelId('google', '../secret'), false);
});

test('fox curse kill, attack immunity, solo victory, and medium check work properly', () => {
  const seats = buildDefaultSeats('versus');
  const state = createInitialGameState(seats, {
    source: 'live',
    matchMode: 'versus',
    villagePreset: 'fox6',
    roles: ['werewolf', 'seer', 'medium', 'fox', 'villager', 'villager'],
    rng: () => 0,
  });

  // Seer Day-0 white check never picks fox
  assert.notEqual(
    state.players.find((p) => p.id === state.seerChecks[0].targetId)?.role,
    'fox'
  );

  // Night attack on fox is blocked
  const blocked = resolveNightActions(
    state.players,
    { seerTargetId: 'p5', knightTargetId: null, wolfTargetId: 'p4' },
    1
  );
  assert.equal(blocked.foxAttackBlocked, true);
  assert.equal(blocked.killedId, null);
  assert.equal(blocked.cursedFoxId, null);

  // Seer check on fox triggers curse kill
  const cursed = resolveNightActions(
    state.players,
    { seerTargetId: 'p4', knightTargetId: null, wolfTargetId: 'p5' },
    1
  );
  assert.equal(cursed.cursedFoxId, 'p4');
  assert.equal(cursed.seerResult?.result, 'not_werewolf');
  assert.equal(cursed.killedId, 'p5');

  // Fox alive when wolves eliminated steals victory
  const foxWins = state.players.map((p) => (p.role === 'werewolf' ? { ...p, alive: false } : p));
  assert.equal(checkWinCondition(foxWins).winner, 'fox');

  // Medium check identifies werewolf vs non-werewolf (fox shows not_werewolf)
  const wolfCheck = createMediumCheck(state.players.find((p) => p.id === 'p1'), 1);
  assert.equal(wolfCheck?.result, 'werewolf');
  const foxCheck = createMediumCheck(state.players.find((p) => p.id === 'p4'), 1);
  assert.equal(foxCheck?.result, 'not_werewolf');
});

test('12-player Jinro Judgement presets have valid counts and pick diverse models across gateways', () => {
  assert.equal(VILLAGE_PRESETS.std12.roles.length, 12);
  assert.equal(VILLAGE_PRESETS.fox12.roles.length, 12);
  assert.equal(VILLAGE_PRESETS.fox10.roles.length, 10);
  assert.equal(VILLAGE_PRESETS.std9.roles.length, 9);

  const seats12 = buildDefaultSeats('all_versus', undefined, undefined, undefined, undefined, 12, {
    cloudflareConfigured: true,
    openrouterConfigured: true,
    nvidiaConfigured: true,
    googleConfigured: true,
  });
  assert.equal(seats12.length, 12);
  const uniqueModels = new Set(seats12.map((s) => s.modelId));
  assert.ok(uniqueModels.size >= 10, `Expected >=10 unique models in 12 seats, got ${uniqueModels.size}`);

  assert.equal(getModelFamily('@cf/meta/llama-3.1-8b-instruct-fast'), 'meta');
  assert.equal(getModelFamily('qwen/qwen4-35b-a3b'), 'qwen');
  assert.equal(getModelFamily('gemma-4-31b-it'), 'google');
  assert.equal(getModelFamily('nvidia/nemotron-3-ultra-550b-a55b'), 'nvidia');
  assert.equal(getModelFamily('@cf/mistralai/mistral-small-3.1-24b-instruct'), 'mistral');
});

test('looksLikeReasoningLeak and parseAiTurnOutput block English chain-of-thought leaks', () => {
  const leaked =
    'We need to output JSON with thought (short internal voice under 60 chars), speech (90-140 Japanese characters natural), targetId null. We are a werewolf, need to hide identity, speak as Yuki (p4). Need to';
  assert.equal(looksLikeReasoningLeak(leaked), true);
  assert.equal(looksLikeReasoningLeak('まだ初日なので、皆さんの発言を聞いて慎重に判断したいです。'), false);

  const sanitized = parseAiTurnOutput(leaked, ['p1', 'p2'], false);
  assert.equal(sanitized.speech.includes('werewolf'), false);
  assert.equal(sanitized.speech.includes('output JSON'), false);

  const promptEcho =
    'The user wants me to act as an AI player in a Japanese Werewolf game (6-person village). My role: Seer (占い師), Village faction. Current situation: Day 1, Voting Phase. Participants: - p1: アオイ (Alive)';
  assert.equal(looksLikeReasoningLeak(promptEcho), true);
  const sanitizedPromptEcho = parseAiTurnOutput(promptEcho, ['p1', 'p2'], true);
  assert.equal(sanitizedPromptEcho.speech.includes('My role:'), false);
  assert.equal(sanitizedPromptEcho.speech.includes('The user wants'), false);

  const maskedVote = parseAiTurnOutput(
    '{"thought":"We are a werewolf, hide identity","speech":"We need to output JSON","targetId":"p2"}',
    ['p1', 'p2'],
    true
  );
  assert.equal(maskedVote.speech.includes('output JSON'), false);
  assert.equal(maskedVote.thought.includes('werewolf'), false);
  assert.equal(maskedVote.targetId, 'p2');
});
