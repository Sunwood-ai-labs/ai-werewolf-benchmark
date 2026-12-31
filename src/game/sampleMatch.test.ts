import test from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLE_REPLAY_STEPS, applyReplayStep, createSampleReplayInitialState } from './sampleMatch';

test('sample replay plays cleanly from start to legal village victory', () => {
  let state = createSampleReplayInitialState(1700000000000);
  assert.equal(state.players.length, 6);
  assert.equal(state.winner, null);

  for (const [idx, step] of SAMPLE_REPLAY_STEPS.entries()) {
    state = applyReplayStep(state, step, 1700000000000 + (idx + 1) * 1000);
  }

  assert.equal(state.phase, 'GAME_OVER');
  assert.equal(state.winner, 'village');
  assert.equal(state.players.find((p) => p.id === 'p3')?.alive, false);
  assert.equal(state.players.find((p) => p.id === 'p5')?.alive, false);
  assert.equal(state.players.find((p) => p.id === 'p2')?.alive, true);
  assert.ok(state.logs.some((l) => l.visibility === 'secret' && l.category === 'night'));
  assert.ok(state.logs.some((l) => l.category === 'vote' && l.meta?.voteResult === 'exiled'));
  assert.ok(state.logs.some((l) => l.category === 'discussion'));
});
