export const PROVIDER_TIMEOUTS = {
  cloudflareMs: 18_000,
  googleMs: 22_000,
  nvidiaMs: 20_000,
  nvidiaRetryMs: 15_000,
  openrouterMs: 12_000,
  openrouterFallbackMs: 10_000,
  openrouterMinIntervalMs: 1_800,
} as const;

export function createTimeoutError(label: string, timeoutMs: number): Error & { code: string; status: number } {
  return Object.assign(new Error(`${label} の応答がタイムアウトしました (${Math.round(timeoutMs / 1000)}秒)。`), {
    name: 'TimeoutError',
    code: 'TIMEOUT',
    status: 504,
  });
}

export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  const safeMs = Math.max(100, Math.round(timeoutMs));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(createTimeoutError(label, safeMs));
        }, safeMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export function pickOpenRouterFallbackModel(modelId: string): string | null {
  if (modelId === 'openrouter/free') return 'particle-ai/particle-1:free';
  if (modelId === 'particle-ai/particle-1:free') return 'liquid/lfm-3-1.7b:free';
  if (modelId === 'liquid/lfm-3-1.7b:free') return null;
  return 'liquid/lfm-3-1.7b:free';
}
