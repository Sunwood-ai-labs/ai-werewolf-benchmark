import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROVIDER_TIMEOUTS,
  createTimeoutError,
  pickOpenRouterFallbackModel,
  withTimeout,
} from './requestTimeout.ts';

test('withTimeout resolves fast promises and preserves value', async () => {
  const result = await withTimeout(Promise.resolve('ok'), 500, 'Test');
  assert.equal(result, 'ok');
});

test('withTimeout rejects stalled promises with TimeoutError metadata', async () => {
  const never = new Promise<string>(() => {});
  await assert.rejects(
    () => withTimeout(never, 100, 'Google AI Studio'),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.equal(err.name, 'TimeoutError');
      assert.equal((err as { code?: string }).code, 'TIMEOUT');
      assert.equal((err as { status?: number }).status, 504);
      assert.match(err.message, /Google AI Studio/);
      return true;
    }
  );
});

test('createTimeoutError formats seconds cleanly', () => {
  const err = createTimeoutError('OpenRouter', 12000);
  assert.equal(err.name, 'TimeoutError');
  assert.match(err.message, /12秒/);
});

test('pickOpenRouterFallbackModel cycles fast free models and stops after fastest model', () => {
  assert.equal(pickOpenRouterFallbackModel('openrouter/free'), 'particle-ai/particle-1:free');
  assert.equal(pickOpenRouterFallbackModel('particle-ai/particle-1:free'), 'liquid/lfm-3-1.7b:free');
  assert.equal(pickOpenRouterFallbackModel('liquid/lfm-3-1.7b:free'), null);
  assert.equal(pickOpenRouterFallbackModel('z-ai/glm-5.3:free'), 'liquid/lfm-3-1.7b:free');
});

test('PROVIDER_TIMEOUTS keeps Google bounded and shorter than previous hangs', () => {
  assert.ok(PROVIDER_TIMEOUTS.googleMs > 0 && PROVIDER_TIMEOUTS.googleMs <= 30_000);
  assert.ok(PROVIDER_TIMEOUTS.openrouterFallbackMs < PROVIDER_TIMEOUTS.openrouterMs);
  assert.ok(PROVIDER_TIMEOUTS.openrouterMinIntervalMs < 2_800);
});
