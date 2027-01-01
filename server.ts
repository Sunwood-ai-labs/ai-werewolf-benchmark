import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';
import { BatchSimulationManager, type BatchRunnerDeps } from './server/batchRunner.ts';
import {
  sanitizeMatchId,
  shouldAutoResumeJob,
  type MatchCheckpointPayload,
  type SavedMatchFileInfo,
} from './server/batchResume.ts';
import {
  PROVIDER_TIMEOUTS,
  pickOpenRouterFallbackModel,
  withTimeout,
} from './server/requestTimeout.ts';
import type { BatchJobSnapshot } from './src/game/batchTypes.ts';
import { countModelAppearances, validateBatchConfig } from './src/game/batchHelpers.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type ProviderId = 'cloudflare' | 'openrouter' | 'nvidia' | 'google';

interface ModelOption {
  id: string;
  label: string;
  provider: ProviderId;
  note: string;
  freeTier: boolean;
}

const CURATED_CLOUDFLARE_MODELS: ModelOption[] = [
  { id: '@cf/meta/llama-3.1-8b-instruct-fast', label: 'Llama 3.1 8B Fast', provider: 'cloudflare', note: '高速・疎通確認済み', freeTier: true },
  { id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', label: 'Llama 3.3 70B Fast', provider: 'cloudflare', note: '高推論・会話向き', freeTier: true },
  { id: '@cf/mistralai/mistral-small-3.1-24b-instruct', label: 'Mistral Small 3.1 24B', provider: 'cloudflare', note: 'バランス型・疎通確認済み', freeTier: true },
  { id: '@cf/meta/llama-4-scout-17b-16e-instruct', label: 'Llama 4 Scout 17B', provider: 'cloudflare', note: 'MoE高速モデル', freeTier: true },
];

const CURATED_OPENROUTER_MODELS: ModelOption[] = [
  { id: 'particle-ai/particle-1:free', label: 'Particle 1 Free', provider: 'openrouter', note: '無料・高速応答', freeTier: true },
  { id: 'openrouter/free', label: 'OpenRouter Free Router', provider: 'openrouter', note: '無料モデルを自動選択', freeTier: true },
  { id: 'liquid/lfm-3-1.7b:free', label: 'LFM 3 1.7B Free', provider: 'openrouter', note: '無料・軽量高速', freeTier: true },
  { id: 'z-ai/glm-5.3:free', label: 'GLM 5.3 Free', provider: 'openrouter', note: '無料・多言語対応', freeTier: true },
  { id: 'nvidia/nemotron-3.5-lightning:free', label: 'Nemotron 3.5 Lightning', provider: 'openrouter', note: '無料・高速推論', freeTier: true },
  { id: 'recursive/flint-v1.1:free', label: 'Flint v1.1 Free', provider: 'openrouter', note: '無料・日本語対応', freeTier: true },
];

const CURATED_NVIDIA_MODELS: ModelOption[] = [
  { id: 'nvidia/nemotron-3-ultra-550b-a55b', label: 'Nemotron 3 Ultra 550B', provider: 'nvidia', note: '旗艦・疎通確認済み (2.7s)', freeTier: true },
  { id: 'qwen/qwen4-35b-a3b', label: 'Qwen 4 35B A3B', provider: 'nvidia', note: '最速・疎通確認済み (2.0s)', freeTier: true },
  { id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', label: 'Nemotron 3 Nano Omni', provider: 'nvidia', note: '推論型・疎通確認済み (2.4s)', freeTier: true },
  { id: 'nvidia/nemotron-3.5-super-vl-120b-a12b', label: 'Nemotron 3.5 Super 120B', provider: 'nvidia', note: '高推論・疎通確認済み (3.4s)', freeTier: true },
  { id: 'nvidia/nemotron-3.5-lightning-30b-a3b', label: 'Nemotron 3.5 Lightning 30B', provider: 'nvidia', note: '高速・疎通確認済み (5.0s)', freeTier: true },
];

const CURATED_GOOGLE_MODELS: ModelOption[] = [
  { id: 'gemma-4-31b-it', label: 'Gemma 4 31B', provider: 'google', note: 'AI Studio 無料枠・高推論', freeTier: true },
  { id: 'gemma-4-26b-a4b-it', label: 'Gemma 4 26B A4B', provider: 'google', note: 'AI Studio 無料枠・高速MoE', freeTier: true },
];

const ALLOWED_PHASES = new Set([
  'DAY_DISCUSSION',
  'DAY_VOTE',
  'NIGHT_SEER',
  'NIGHT_KNIGHT',
  'NIGHT_WEREWOLF',
  'HUNTER_SHOT',
]);

function isValidFreeModelId(provider: ProviderId, modelId: string): boolean {
  if (typeof modelId !== 'string' || !modelId || modelId.length > 120) return false;
  if (!/^[a-zA-Z0-9@/_.:-]+$/.test(modelId)) return false;
  if (modelId.includes('..') || modelId.includes('//')) return false;
  if (provider === 'cloudflare') {
    return modelId.startsWith('@cf/');
  }
  if (provider === 'nvidia') {
    return /^[a-zA-Z0-9][a-zA-Z0-9._-]*\/[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(modelId);
  }
  if (provider === 'google') {
    return /^gemma-[a-zA-Z0-9._-]+$/.test(modelId);
  }
  return modelId === 'openrouter/free' || modelId.endsWith(':free');
}

function sanitizeSingleLine(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function looksLikeReasoningLeak(text: string): boolean {
  const s = text.trim();
  if (!s) return true;
  const leakPatterns = [
    /we need to (?:output|produce|return|generate|respond|write)\s+json/i,
    /internal voice/i,
    /short internal/i,
    /targetid\s*(?:null|:|=|should)/i,
    /we are (?:a )?(?:werewolf|madman|seer|medium|knight|hunter|mason|fox|villager)/i,
    /role:\s*(?:人狼|狂人|占い師|霊媒師|騎士|ハンター|共有者|妖狐|村人|werewolf|madman|seer|knight)/i,
    /need to hide (?:our |my )?identity/i,
    /japanese characters/i,
    /let'?s analyze/i,
    /keys?:\s*thought/i,
    /the user wants me to/i,
    /my role:/i,
    /current situation:/i,
    /participants:/i,
  ];
  if (leakPatterns.some((re) => re.test(s))) return true;
  const jpChars = (s.match(/[\u3040-\u30ff\u4e00-\u9faf]/g) ?? []).length;
  if (s.length >= 20 && jpChars === 0) return true;
  if (s.length >= 40 && jpChars / s.length < 0.15) return true;
  return false;
}

function tryParseJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```json\s*/gi, '')
    .replace(/```/g, '')
    .trim();
  if (!cleaned) return null;

  try {
    const direct = JSON.parse(cleaned);
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      return direct as Record<string, unknown>;
    }
  } catch {
    // fallback to outer brace slicing
  }

  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      const sliced = JSON.parse(cleaned.slice(start, end + 1));
      if (sliced && typeof sliced === 'object' && !Array.isArray(sliced)) {
        return sliced as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function extractRescuedJsonFromReasoning(reasoningText: string): string | null {
  const parsed = tryParseJsonObject(reasoningText);
  if (!parsed) return null;
  const speech = sanitizeSingleLine(parsed.speech ?? parsed.message ?? parsed.reason ?? parsed.text, 260);
  if (!speech || looksLikeReasoningLeak(speech)) return null;
  return JSON.stringify(parsed);
}

function parseAiTurnOutput(
  rawText: string,
  validTargetIds: string[],
  requiresTarget: boolean
): { thought: string; speech: string; targetId: string | null } {
  const cleaned = rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```json\s*/gi, '')
    .replace(/```/g, '')
    .trim();

  const parsed = tryParseJsonObject(cleaned);

  let thought = '';
  let speech = '';
  let rawTarget: string | null = null;

  if (parsed) {
    thought = sanitizeSingleLine(parsed.thought ?? parsed.reasoning ?? parsed.memo, 160);
    speech = sanitizeSingleLine(parsed.speech ?? parsed.message ?? parsed.reason ?? parsed.text, 260);
    if (typeof parsed.targetId === 'string' && parsed.targetId.trim()) {
      rawTarget = parsed.targetId.trim();
    } else if (typeof parsed.target === 'string' && parsed.target.trim()) {
      rawTarget = parsed.target.trim();
    }
  } else {
    if (looksLikeReasoningLeak(cleaned)) {
      throw Object.assign(
        new Error('AIモデルの内部思考テキスト（非JSON）が返されたため、安全のためこのターンをスキップしました。'),
        { code: 'AI_REASONING_LEAK_BLOCKED', status: 502 }
      );
    }
    speech = sanitizeSingleLine(cleaned, 220);
  }

  if (speech && looksLikeReasoningLeak(speech)) {
    throw Object.assign(
      new Error('AIモデルの出力に内部思考テキストが混入したため、安全のためこのターンをスキップしました。'),
      { code: 'AI_REASONING_LEAK_BLOCKED', status: 502 }
    );
  }
  if (thought && looksLikeReasoningLeak(thought)) {
    thought = '公開情報から陣営を整理中。';
  }

  if (!speech) {
    speech = requiresTarget
      ? '状況を見極めた結果、この相手に票を投じます。'
      : 'まだ情報が限られていますが、発言の矛盾に注目していきます。';
  }

  let targetId: string | null = null;
  if (rawTarget && validTargetIds.includes(rawTarget)) {
    targetId = rawTarget;
  } else if (requiresTarget && validTargetIds.length > 0) {
    const matched = validTargetIds.find((id) => cleaned.includes(id));
    targetId = matched ?? validTargetIds[0];
  }

  return {
    thought: thought || '公開情報から陣営を整理中。',
    speech,
    targetId,
  };
}

let openrouterModelsCache: { fetchedAt: number; models: ModelOption[] } | null = null;
const CACHE_TTL_MS = 10 * 60 * 1000;

async function fetchOpenRouterFreeModels(): Promise<ModelOption[]> {
  if (openrouterModelsCache && Date.now() - openrouterModelsCache.fetchedAt < CACHE_TTL_MS) {
    return openrouterModelsCache.models;
  }

  try {
    const resp = await fetch('https://openrouter.ai/api/v1/models', {
      signal: AbortSignal.timeout(7000),
      headers: { Accept: 'application/json' },
    });
    if (!resp.ok) {
      return CURATED_OPENROUTER_MODELS;
    }
    const json = (await resp.json()) as {
      data?: Array<{
        id?: string;
        name?: string;
        pricing?: { prompt?: string; completion?: string };
      }>;
    };
    const freeList: ModelOption[] = [
      {
        id: 'openrouter/free',
        label: 'OpenRouter Free Router',
        provider: 'openrouter',
        note: '無料モデルを自動選択',
        freeTier: true,
      },
    ];

    const orBlockedPattern = /toolcall|embed|rerank|guard|safety|whisper|asr|tts|ocr/i;
    for (const item of json.data ?? []) {
      const id = item.id ?? '';
      const isZeroCost =
        item.pricing?.prompt === '0' && item.pricing?.completion === '0';
      if (
        isZeroCost &&
        id.endsWith(':free') &&
        !orBlockedPattern.test(id) &&
        isValidFreeModelId('openrouter', id)
      ) {
        const shortName = (item.name ?? id).replace(/\(free\)/gi, '').trim().slice(0, 34);
        freeList.push({
          id,
          label: shortName || id,
          provider: 'openrouter',
          note: 'OpenRouter 無料枠',
          freeTier: true,
        });
      }
      if (freeList.length >= 24) break;
    }

    const result = freeList.length > 1 ? freeList : CURATED_OPENROUTER_MODELS;
    openrouterModelsCache = { fetchedAt: Date.now(), models: result };
    return result;
  } catch {
    return CURATED_OPENROUTER_MODELS;
  }
}

let nvidiaModelsCache: { fetchedAt: number; models: ModelOption[] } | null = null;

async function fetchNvidiaModels(): Promise<ModelOption[]> {
  if (nvidiaModelsCache && Date.now() - nvidiaModelsCache.fetchedAt < CACHE_TTL_MS) {
    return nvidiaModelsCache.models;
  }
  try {
    const resp = await fetch('https://integrate.api.nvidia.com/v1/models', {
      signal: AbortSignal.timeout(7000),
      headers: { Accept: 'application/json' },
    });
    if (!resp.ok) return CURATED_NVIDIA_MODELS;
    const json = (await resp.json()) as { data?: Array<{ id?: string }> };
    const blockedPattern = /embed|rerank|reward|guard|parse|ocr|whisper|asr|tts|safety|decision|bolt|gemma-3-|deplot|neva|kosmos|fuyu|vila|flux|sdxl|stable-diffusion|paligemma|molmim|diffdock|esm|alphafold|boltz|corrdiff|fourcastnet|evo2|nemotron-3\.5-super-120b-a12b|nemotron-3-nano-30b-a3b/i;
    const preferredPattern = /nemotron|llama-3|mistral|qwen|gemma|deepseek/i;

    const seen = new Set<string>(CURATED_NVIDIA_MODELS.map((m) => m.id));
    const discovered: ModelOption[] = [...CURATED_NVIDIA_MODELS];

    for (const item of json.data ?? []) {
      const id = item.id ?? '';
      if (!id || seen.has(id) || blockedPattern.test(id) || !preferredPattern.test(id)) continue;
      if (!isValidFreeModelId('nvidia', id)) continue;
      seen.add(id);
      const shortPart = id.split('/')[1] ?? id;
      discovered.push({
        id,
        label: shortPart.slice(0, 32),
        provider: 'nvidia',
        note: 'NVIDIA NIM 無料枠',
        freeTier: true,
      });
      if (discovered.length >= 16) break;
    }

    nvidiaModelsCache = { fetchedAt: Date.now(), models: discovered };
    return discovered;
  } catch {
    return CURATED_NVIDIA_MODELS;
  }
}

function getProviderStatus() {
  const cfToken = Boolean(process.env.CLOUDFLARE_API_TOKEN?.trim());
  const cfAccount = Boolean(process.env.CLOUDFLARE_ACCOUNT_ID?.trim());
  const orKey = Boolean(process.env.OPENROUTER_API_KEY?.trim());
  const nvKey = Boolean(process.env.NVIDIA_API_KEY?.trim());
  const gmKey = Boolean(process.env.GEMINI_API_KEY?.trim());
  return {
    cloudflareConfigured: cfToken && cfAccount,
    openrouterConfigured: orKey,
    nvidiaConfigured: nvKey,
    googleConfigured: gmKey,
  };
}

type ProviderIdServer = 'cloudflare' | 'openrouter' | 'nvidia' | 'google';
type ProviderHealthStateServer =
  | 'ok'
  | 'rate_limited'
  | 'daily_limit'
  | 'error'
  | 'unconfigured';

interface ProviderHealthEntryServer {
  provider: ProviderIdServer;
  configured: boolean;
  state: ProviderHealthStateServer;
  errorCode: string | null;
  message: string | null;
  okCountToday: number;
  rateLimitCountToday: number;
  errorCountToday: number;
  lastSuccessAt: number | null;
  lastErrorAt: number | null;
  resetAt: number | null;
  updatedAt: number | null;
}

interface ProviderHealthStoreFile {
  utcDay: string;
  entries: Partial<Record<ProviderIdServer, Partial<ProviderHealthEntryServer>>>;
}

const PROVIDER_IDS: ProviderIdServer[] = ['cloudflare', 'openrouter', 'nvidia', 'google'];
const PROVIDER_HEALTH_FILE = path.resolve(process.cwd(), 'data', 'provider-health.json');

function getUtcDayKey(ms = Date.now()): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function getNextUtcMidnightMs(ms = Date.now()): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0);
}

function isProviderConfigured(provider: ProviderIdServer): boolean {
  const s = getProviderStatus();
  if (provider === 'cloudflare') return s.cloudflareConfigured;
  if (provider === 'openrouter') return s.openrouterConfigured;
  if (provider === 'nvidia') return s.nvidiaConfigured;
  return s.googleConfigured;
}

function createEmptyHealthEntry(provider: ProviderIdServer): ProviderHealthEntryServer {
  const configured = isProviderConfigured(provider);
  return {
    provider,
    configured,
    state: configured ? 'ok' : 'unconfigured',
    errorCode: null,
    message: null,
    okCountToday: 0,
    rateLimitCountToday: 0,
    errorCountToday: 0,
    lastSuccessAt: null,
    lastErrorAt: null,
    resetAt: null,
    updatedAt: null,
  };
}

let healthStoreDay = getUtcDayKey();
let healthStore: Record<ProviderIdServer, ProviderHealthEntryServer> | null = null;

function ensureHealthStoreLoaded(): Record<ProviderIdServer, ProviderHealthEntryServer> {
  const today = getUtcDayKey();
  if (healthStore && healthStoreDay === today) {
    return healthStore;
  }

  const next: Record<ProviderIdServer, ProviderHealthEntryServer> = {
    cloudflare: createEmptyHealthEntry('cloudflare'),
    openrouter: createEmptyHealthEntry('openrouter'),
    nvidia: createEmptyHealthEntry('nvidia'),
    google: createEmptyHealthEntry('google'),
  };

  if (fs.existsSync(PROVIDER_HEALTH_FILE)) {
    try {
      const raw = JSON.parse(fs.readFileSync(PROVIDER_HEALTH_FILE, 'utf-8')) as Partial<ProviderHealthStoreFile>;
      if (raw && raw.utcDay === today && raw.entries && typeof raw.entries === 'object') {
        for (const p of PROVIDER_IDS) {
          const saved = raw.entries[p];
          if (!saved || typeof saved !== 'object') continue;
          next[p] = {
            ...next[p],
            state:
              saved.state === 'ok' ||
              saved.state === 'rate_limited' ||
              saved.state === 'daily_limit' ||
              saved.state === 'error'
                ? saved.state
                : next[p].state,
            errorCode: typeof saved.errorCode === 'string' ? saved.errorCode.slice(0, 64) : null,
            message: typeof saved.message === 'string' ? saved.message.slice(0, 220) : null,
            okCountToday: typeof saved.okCountToday === 'number' && Number.isFinite(saved.okCountToday) ? saved.okCountToday : 0,
            rateLimitCountToday:
              typeof saved.rateLimitCountToday === 'number' && Number.isFinite(saved.rateLimitCountToday)
                ? saved.rateLimitCountToday
                : 0,
            errorCountToday:
              typeof saved.errorCountToday === 'number' && Number.isFinite(saved.errorCountToday)
                ? saved.errorCountToday
                : 0,
            lastSuccessAt: typeof saved.lastSuccessAt === 'number' ? saved.lastSuccessAt : null,
            lastErrorAt: typeof saved.lastErrorAt === 'number' ? saved.lastErrorAt : null,
            resetAt: typeof saved.resetAt === 'number' ? saved.resetAt : null,
            updatedAt: typeof saved.updatedAt === 'number' ? saved.updatedAt : null,
          };
        }
      }
    } catch {
      // Ignore corrupt health cache and rebuild from live calls
    }
  }

  healthStoreDay = today;
  healthStore = next;
  return next;
}

function persistHealthStore(): void {
  if (!healthStore) return;
  try {
    const dir = path.dirname(PROVIDER_HEALTH_FILE);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${PROVIDER_HEALTH_FILE}.tmp`;
    const payload: ProviderHealthStoreFile = {
      utcDay: healthStoreDay,
      entries: healthStore,
    };
    fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8');
    fs.renameSync(tmp, PROVIDER_HEALTH_FILE);
  } catch {
    // Non-fatal persistence failure
  }
}

function getProviderHealthSnapshot(): Record<ProviderIdServer, ProviderHealthEntryServer> {
  const store = ensureHealthStoreLoaded();
  const now = Date.now();
  let dirty = false;
  const out = {} as Record<ProviderIdServer, ProviderHealthEntryServer>;

  for (const p of PROVIDER_IDS) {
    const configured = isProviderConfigured(p);
    const entry = store[p];
    entry.configured = configured;
    if (!configured) {
      entry.state = 'unconfigured';
    } else if (entry.state === 'unconfigured') {
      entry.state = 'ok';
    } else if (
      (entry.state === 'rate_limited' || entry.state === 'daily_limit') &&
      typeof entry.resetAt === 'number' &&
      now >= entry.resetAt
    ) {
      entry.state = 'ok';
      entry.errorCode = null;
      entry.message = null;
      entry.resetAt = null;
      dirty = true;
    }
    out[p] = { ...entry };
  }

  if (dirty) persistHealthStore();
  return out;
}

function recordProviderSuccess(provider: ProviderIdServer): void {
  const store = ensureHealthStoreLoaded();
  const now = Date.now();
  const entry = store[provider];
  entry.configured = true;
  entry.state = 'ok';
  entry.errorCode = null;
  entry.message = null;
  entry.resetAt = null;
  entry.okCountToday += 1;
  entry.lastSuccessAt = now;
  entry.updatedAt = now;
  persistHealthStore();
}

function recordProviderFailure(
  provider: ProviderIdServer,
  opts: {
    errorCode: string;
    message: string;
    rateLimited?: boolean;
    dailyLimit?: boolean;
    resetAt?: number | null;
  }
): void {
  const store = ensureHealthStoreLoaded();
  const now = Date.now();
  const entry = store[provider];
  entry.configured = isProviderConfigured(provider);
  entry.errorCode = opts.errorCode.slice(0, 64);
  entry.message = opts.message.slice(0, 220);
  entry.lastErrorAt = now;
  entry.updatedAt = now;

  if (!entry.configured) {
    entry.state = 'unconfigured';
    entry.resetAt = null;
  } else if (opts.dailyLimit) {
    entry.state = 'daily_limit';
    entry.rateLimitCountToday += 1;
    entry.resetAt = opts.resetAt ?? getNextUtcMidnightMs(now);
  } else if (opts.rateLimited) {
    // Keep existing daily_limit intact if already exhausted today
    if (entry.state !== 'daily_limit') {
      entry.state = 'rate_limited';
      entry.resetAt = opts.resetAt ?? now + 60_000;
    }
    entry.rateLimitCountToday += 1;
  } else {
    if (entry.state !== 'daily_limit') {
      entry.state = 'error';
    }
    entry.errorCountToday += 1;
  }
  persistHealthStore();
}

function parseRateLimitResetHeader(val: string | null): number | null {
  if (!val) return null;
  const num = Number(val.trim());
  if (!Number.isFinite(num) || num <= 0) return null;
  // Epoch ms vs epoch seconds
  if (num > 1e12) return num;
  if (num > 1e9) return num * 1000;
  return null;
}

function detectUpstreamLimit(
  provider: ProviderIdServer,
  status: number,
  bodyText: string,
  headers?: Headers
): { rateLimited: boolean; dailyLimit: boolean; resetAt: number | null } {
  const lower = bodyText.toLowerCase();
  const isDailyText =
    lower.includes('daily free allocation') ||
    lower.includes('free allocation') ||
    lower.includes('neurons') ||
    lower.includes('free-models-per-day') ||
    lower.includes('per day') ||
    lower.includes('per-day') ||
    lower.includes('daily limit') ||
    lower.includes('generaterequestsperday') ||
    lower.includes('4006') ||
    (provider === 'google' && lower.includes('resource_exhausted') && lower.includes('quota')) ||
    (provider === 'nvidia' && (lower.includes('credits') || lower.includes('quota')));

  const headerReset = parseRateLimitResetHeader(headers?.get('x-ratelimit-reset') ?? null);
  const retryAfterSec = Number(headers?.get('retry-after') ?? '');
  const retryReset =
    Number.isFinite(retryAfterSec) && retryAfterSec > 0 ? Date.now() + retryAfterSec * 1000 : null;

  const is429 = status === 429 || lower.includes('rate limit') || lower.includes('resource_exhausted');
  if (isDailyText && (is429 || status === 402 || status === 403 || status === 400 || lower.includes('4006'))) {
    return {
      rateLimited: true,
      dailyLimit: true,
      resetAt: headerReset ?? getNextUtcMidnightMs(),
    };
  }
  if (is429) {
    return {
      rateLimited: true,
      dailyLimit: false,
      resetAt: retryReset ?? headerReset ?? Date.now() + 60_000,
    };
  }
  return { rateLimited: false, dailyLimit: false, resetAt: null };
}

let cachedGeminiClient: { key: string; client: GoogleGenAI } | null = null;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim() ?? '';
  if (!apiKey) return null;
  if (cachedGeminiClient && cachedGeminiClient.key === apiKey) {
    return cachedGeminiClient.client;
  }
  const client = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  cachedGeminiClient = { key: apiKey, client };
  return client;
}

const OPENROUTER_MIN_INTERVAL_MS = PROVIDER_TIMEOUTS.openrouterMinIntervalMs;
let lastOpenRouterCallAt = 0;

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForOpenRouterSlot(): Promise<void> {
  const now = Date.now();
  const elapsed = now - lastOpenRouterCallAt;
  if (elapsed < OPENROUTER_MIN_INTERVAL_MS) {
    await sleepMs(OPENROUTER_MIN_INTERVAL_MS - elapsed);
  }
  lastOpenRouterCallAt = Date.now();
}

async function callCloudflareWorkersAi(
  modelId: string,
  systemPrompt: string,
  userPrompt: string
): Promise<{ text: string }> {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? '';
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim() ?? '';
  if (!accountId || !apiToken) {
    throw Object.assign(new Error('CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN が未設定です。'), {
      code: 'CLOUDFLARE_NOT_CONFIGURED',
      status: 503,
    });
  }
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(accountId)) {
    throw Object.assign(new Error('CLOUDFLARE_ACCOUNT_ID の形式が正しくありません。'), {
      code: 'INVALID_ACCOUNT_ID',
      status: 500,
    });
  }

  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${modelId}`;
  const resp = await fetch(endpoint, {
    method: 'POST',
    signal: AbortSignal.timeout(PROVIDER_TIMEOUTS.cloudflareMs),
    headers: {
      Authorization: `Bearer ${apiToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      max_tokens: 900,
      temperature: 0.7,
    }),
  });

  if (!resp.ok) {
    const rawErr = await resp.text().catch(() => '');
    const limit = detectUpstreamLimit('cloudflare', resp.status, rawErr, resp.headers);
    const statusMsg = limit.dailyLimit
      ? 'Cloudflare Workers AI の日次無料枠（Neurons）を使い切りました。日本時間 9:00（UTC 0:00）頃にリセットされます。'
      : resp.status === 403
        ? 'Cloudflare 無料プランでこのモデルが制限されているか、トークン権限が不足しています。'
        : resp.status === 410
          ? '指定された Cloudflare モデルは提供終了しました。モデル編成から別のモデルを選んでください。'
          : resp.status === 429
            ? 'Cloudflare Workers AI の無料枠レート制限に達しました。'
            : `Cloudflare API がエラー(${resp.status})を返しました。`;
    throw Object.assign(new Error(statusMsg), {
      code: limit.dailyLimit ? 'CF_DAILY_LIMIT' : `CF_HTTP_${resp.status}`,
      status: resp.status >= 400 && resp.status < 600 ? resp.status : 502,
      rateLimited: limit.rateLimited,
      dailyLimit: limit.dailyLimit,
      resetAt: limit.resetAt,
    });
  }

  const data = (await resp.json()) as {
    success?: boolean;
    result?: {
      response?: unknown;
      choices?: Array<{ message?: { content?: unknown; reasoning?: unknown; reasoning_content?: unknown } }>;
    };
  };

  const extractUpstreamText = (val: unknown): string => {
    if (typeof val === 'string') return val.trim();
    if (Array.isArray(val)) {
      return val
        .map((part) => (typeof part === 'string' ? part : typeof (part as { text?: unknown })?.text === 'string' ? (part as { text: string }).text : ''))
        .join('')
        .trim();
    }
    if (val && typeof val === 'object') {
      return JSON.stringify(val);
    }
    return '';
  };

  const cfMsg = data.result?.choices?.[0]?.message;
  const cfReasoning =
    extractUpstreamText(cfMsg?.reasoning) || extractUpstreamText(cfMsg?.reasoning_content);
  const text =
    extractUpstreamText(data.result?.response) ||
    extractUpstreamText(cfMsg?.content) ||
    (cfReasoning ? extractRescuedJsonFromReasoning(cfReasoning) ?? '' : '');

  if (!text) {
    throw Object.assign(
      new Error(
        cfReasoning
          ? 'Cloudflare モデルが思考途中で出力上限に達したため、このターンを見送りました。'
          : `Cloudflare API から空の応答が返されました (keys: ${Object.keys(data.result ?? {}).join(',') || 'none'})。`
      ),
      {
        code: cfReasoning ? 'CF_REASONING_TRUNCATED' : 'CF_EMPTY_RESPONSE',
        status: 502,
      }
    );
  }

  return { text };
}

async function callOpenRouterOnce(
  modelId: string,
  systemPrompt: string,
  userPrompt: string,
  timeoutMs: number
): Promise<{ text: string; usedModel: string }> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim() ?? '';
  if (!apiKey) {
    throw Object.assign(new Error('OPENROUTER_API_KEY が未設定です。'), {
      code: 'OPENROUTER_NOT_CONFIGURED',
      status: 503,
    });
  }

  const appUrl = process.env.APP_URL?.trim() || 'http://localhost:3000';
  const resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': appUrl,
      'X-Title': 'Gekka Werewolf AI Arena',
    },
    body: JSON.stringify({
      model: modelId,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      max_tokens: 2800,
      temperature: 0.75,
    }),
  });

  if (!resp.ok) {
    const rawErr = await resp.text().catch(() => '');
    const limit = detectUpstreamLimit('openrouter', resp.status, rawErr, resp.headers);
    const retryAfterSec = Number(resp.headers.get('retry-after') ?? '');
    const statusMsg = limit.dailyLimit
      ? 'OpenRouter 無料モデルの日次上限に達しました。日本時間 9:00（UTC 0:00）頃にリセットされます。'
      : resp.status === 429
        ? 'OpenRouter 無料モデルのレート制限（20回/分）に達しました。少し待つか別モデルを選んでください。'
        : resp.status === 404
          ? '指定された OpenRouter 無料モデルは現在利用できません。openrouter/free など別モデルをお試しください。'
          : `OpenRouter API がエラー(${resp.status})を返しました。`;
    throw Object.assign(new Error(statusMsg), {
      code: limit.dailyLimit ? 'OR_DAILY_LIMIT' : `OR_HTTP_${resp.status}`,
      status: resp.status >= 400 && resp.status < 600 ? resp.status : 502,
      retryAfterMs: Number.isFinite(retryAfterSec) && retryAfterSec > 0 ? Math.min(4000, retryAfterSec * 1000) : 0,
      rateLimited: limit.rateLimited,
      dailyLimit: limit.dailyLimit,
      resetAt: limit.resetAt,
    });
  }

  const data = (await resp.json()) as {
    model?: string;
    choices?: Array<{
      finish_reason?: string | null;
      message?: { content?: unknown; reasoning?: unknown; reasoning_content?: unknown };
    }>;
  };
  const msg = data.choices?.[0]?.message;
  const extractContent = (val: unknown): string => {
    if (typeof val === 'string') return val.trim();
    if (Array.isArray(val)) {
      return val
        .map((part) => (typeof part === 'string' ? part : typeof (part as { text?: unknown })?.text === 'string' ? (part as { text: string }).text : ''))
        .join('')
        .trim();
    }
    if (val && typeof val === 'object') return JSON.stringify(val);
    return '';
  };

  const orReasoning =
    extractContent(msg?.reasoning_content) || extractContent(msg?.reasoning);
  const text =
    extractContent(msg?.content) ||
    (orReasoning ? extractRescuedJsonFromReasoning(orReasoning) ?? '' : '');

  if (!text) {
    const info = `model=${data.model ?? modelId}, finish=${data.choices?.[0]?.finish_reason ?? 'unknown'}`;
    throw Object.assign(
      new Error(
        orReasoning
          ? `OpenRouter モデルが思考途中で出力上限に達したため、このターンを見送りました (${info})。`
          : `OpenRouter API から空の応答が返されました (${info})。`
      ),
      {
        code: orReasoning ? 'OR_REASONING_TRUNCATED' : 'OR_EMPTY_RESPONSE',
        status: 502,
      }
    );
  }

  return { text, usedModel: data.model ?? modelId };
}

async function callOpenRouter(
  modelId: string,
  systemPrompt: string,
  userPrompt: string
): Promise<{ text: string; usedModel?: string }> {
  await waitForOpenRouterSlot();
  try {
    return await callOpenRouterOnce(modelId, systemPrompt, userPrompt, PROVIDER_TIMEOUTS.openrouterMs);
  } catch (err) {
    const e = err as Error & { code?: string; status?: number; retryAfterMs?: number; dailyLimit?: boolean };
    if (e.dailyLimit) {
      throw err;
    }
    const isRetryable =
      e.name === 'TimeoutError' ||
      e.name === 'AbortError' ||
      e.status === 429 ||
      e.status === 502 ||
      e.status === 503 ||
      e.status === 404;
    const fallbackModel = pickOpenRouterFallbackModel(modelId);
    if (!isRetryable || !fallbackModel) {
      throw err;
    }
    if (e.status === 429) {
      await sleepMs(e.retryAfterMs && e.retryAfterMs > 0 ? Math.min(2000, e.retryAfterMs) : 1200);
    }
    await waitForOpenRouterSlot();
    return await callOpenRouterOnce(
      fallbackModel,
      systemPrompt,
      userPrompt,
      PROVIDER_TIMEOUTS.openrouterFallbackMs
    );
  }
}

async function callGoogleAiStudio(
  modelId: string,
  systemPrompt: string,
  userPrompt: string
): Promise<{ text: string; usedModel?: string }> {
  const client = getGeminiClient();
  if (!client) {
    throw Object.assign(new Error('GEMINI_API_KEY が未設定です。'), {
      code: 'GOOGLE_NOT_CONFIGURED',
      status: 503,
    });
  }

  try {
    const interaction = await withTimeout(
      client.interactions.create({
        model: modelId,
        system_instruction: systemPrompt,
        input: userPrompt,
        store: false,
      }),
      PROVIDER_TIMEOUTS.googleMs,
      'Google AI Studio'
    );

    const text = (interaction.output_text ?? '').trim();
    if (!text) {
      throw Object.assign(new Error(`Google AI Studio API から空の応答が返されました (model=${modelId})。`), {
        code: 'GM_EMPTY_RESPONSE',
        status: 502,
      });
    }
    return { text, usedModel: modelId };
  } catch (err) {
    const e = err as Error & { code?: string; status?: number };
    const limit = detectUpstreamLimit('google', e.status ?? 0, e.message ?? '');
    if (limit.dailyLimit) {
      throw Object.assign(
        new Error('Google AI Studio (Gemma) の日次クォータ上限に達しました。時間をおいて再試行してください。'),
        { code: 'GM_DAILY_LIMIT', status: 429, rateLimited: true, dailyLimit: true, resetAt: limit.resetAt }
      );
    }
    if (limit.rateLimited) {
      throw Object.assign(
        new Error('Google AI Studio のレート制限に達しました。少し待ってから再試行してください。'),
        { code: 'GM_HTTP_429', status: 429, rateLimited: true, dailyLimit: false, resetAt: limit.resetAt }
      );
    }
    throw err;
  }
}

async function callNvidiaNimOnce(
  modelId: string,
  systemPrompt: string,
  userPrompt: string,
  timeoutMs: number = PROVIDER_TIMEOUTS.nvidiaMs
): Promise<{ text: string; usedModel?: string }> {
  const apiKey = process.env.NVIDIA_API_KEY?.trim() ?? '';
  if (!apiKey) {
    throw Object.assign(new Error('NVIDIA_API_KEY が未設定です。'), {
      code: 'NVIDIA_NOT_CONFIGURED',
      status: 503,
    });
  }

  const resp = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
    method: 'POST',
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: modelId,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      max_tokens: 2800,
      temperature: 0.7,
      stream: false,
    }),
  });

  if (!resp.ok) {
    const rawErr = await resp.text().catch(() => '');
    const limit = detectUpstreamLimit('nvidia', resp.status, rawErr, resp.headers);
    const statusMsg = limit.dailyLimit
      ? 'NVIDIA NIM の無料枠・日次上限に達しました。時間をおいて再試行してください。'
      : resp.status === 401 || resp.status === 403
        ? 'NVIDIA_API_KEY が無効か、このモデルの利用権限がありません。'
        : resp.status === 404 || resp.status === 410
          ? '指定された NVIDIA モデルは提供終了または現在利用できません。モデル編成から別モデルをお試しください。'
          : resp.status === 429
            ? 'NVIDIA NIM の無料枠レート制限に達しました。少し待ってから再試行してください。'
            : `NVIDIA API がエラー(${resp.status})を返しました。`;
    throw Object.assign(new Error(statusMsg), {
      code: limit.dailyLimit ? 'NV_DAILY_LIMIT' : `NV_HTTP_${resp.status}`,
      status: resp.status >= 400 && resp.status < 600 ? resp.status : 502,
      rateLimited: limit.rateLimited,
      dailyLimit: limit.dailyLimit,
      resetAt: limit.resetAt,
    });
  }

  const data = (await resp.json()) as {
    model?: string;
    choices?: Array<{
      finish_reason?: string | null;
      message?: { content?: unknown; reasoning?: unknown; reasoning_content?: unknown };
    }>;
  };
  const msg = data.choices?.[0]?.message;
  const extractContent = (val: unknown): string => {
    if (typeof val === 'string') return val.trim();
    if (Array.isArray(val)) {
      return val
        .map((part) => (typeof part === 'string' ? part : typeof (part as { text?: unknown })?.text === 'string' ? (part as { text: string }).text : ''))
        .join('')
        .trim();
    }
    if (val && typeof val === 'object') return JSON.stringify(val);
    return '';
  };

  const nvReasoning =
    extractContent(msg?.reasoning_content) || extractContent(msg?.reasoning);
  const text =
    extractContent(msg?.content) ||
    (nvReasoning ? extractRescuedJsonFromReasoning(nvReasoning) ?? '' : '');

  if (!text) {
    throw Object.assign(
      new Error(
        nvReasoning
          ? `NVIDIA モデルが思考途中で出力上限に達したため、このターンを見送りました (model=${data.model ?? modelId})。`
          : `NVIDIA API から空の応答が返されました (model=${data.model ?? modelId})。`
      ),
      {
        code: nvReasoning ? 'NV_REASONING_TRUNCATED' : 'NV_EMPTY_RESPONSE',
        status: 502,
      }
    );
  }

  return { text, usedModel: data.model ?? modelId };
}

async function callNvidiaNim(
  modelId: string,
  systemPrompt: string,
  userPrompt: string
): Promise<{ text: string; usedModel?: string }> {
  try {
    return await callNvidiaNimOnce(modelId, systemPrompt, userPrompt);
  } catch (err) {
    const e = err as Error & { code?: string };
    if (e.code !== 'NV_REASONING_TRUNCATED') {
      throw err;
    }
    // Retry once asking the reasoning model to keep internal thought ultra-brief and output Japanese JSON directly
    return await callNvidiaNimOnce(
      modelId,
      `${systemPrompt}\n重要: 内部思考は最小限（1〜2行）にとどめ、直ちに有効な日本語JSONのみを出力してください。`,
      `${userPrompt}\n\n※前置き・英語の考察なしに、JSONのみを返してください。`,
      PROVIDER_TIMEOUTS.nvidiaRetryMs
    );
  }
}

const MATCHES_DATA_DIR = path.resolve(__dirname, 'data');
const LEGACY_MATCHES_FILE_PATH = path.resolve(MATCHES_DATA_DIR, 'matches.json');
const MATCHES_DIR = path.resolve(MATCHES_DATA_DIR, 'matches');
const SIMULATIONS_DIR = path.resolve(MATCHES_DATA_DIR, 'simulations');
const CHECKPOINTS_DIR = path.resolve(SIMULATIONS_DIR, 'checkpoints');
const LATEST_SIMULATION_PATH = path.resolve(SIMULATIONS_DIR, 'latest.json');
const MAX_SERVER_MATCHES = 500;
const MAX_SERVER_LOGS = 800;
const ALLOWED_MODES = new Set([
  'all_versus',
  'tri_versus',
  'versus',
  'cloudflare_only',
  'openrouter_only',
  'nvidia_only',
  'google_only',
]);
const ALLOWED_PRESETS = new Set([
  'standard6',
  'fox6',
  'all8',
  'std9',
  'full9',
  'fox10',
  'std12',
  'fox12',
]);
const ALLOWED_ROLES = new Set([
  'werewolf',
  'madman',
  'seer',
  'medium',
  'knight',
  'hunter',
  'mason',
  'fox',
  'villager',
]);
const ALLOWED_LOG_CATEGORIES = new Set(['discussion', 'vote', 'night', 'system']);

function ensureMatchesDir(): void {
  fs.mkdirSync(MATCHES_DIR, { recursive: true });
}

function getSafeMatchId(rawId: unknown): string | null {
  if (typeof rawId !== 'string') return null;
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(rawId)) return null;
  return rawId;
}

function getMatchFilePath(entry: Record<string, unknown>): string {
  const id = getSafeMatchId(entry.id);
  if (!id) throw new Error('Invalid match id.');
  const ts =
    typeof entry.endedAt === 'number' && Number.isFinite(entry.endedAt)
      ? entry.endedAt
      : Date.now();
  const datePart = new Date(ts).toISOString().slice(0, 10);
  const fileName = `${datePart}_${id}.json`;
  const target = path.resolve(MATCHES_DIR, fileName);
  if (!target.startsWith(MATCHES_DIR + path.sep)) {
    throw new Error('Invalid storage path.');
  }
  return target;
}

function removeExistingMatchFilesForId(id: string, keepPath?: string): void {
  if (!fs.existsSync(MATCHES_DIR)) return;
  for (const name of fs.readdirSync(MATCHES_DIR)) {
    if (!name.endsWith('.json')) continue;
    if (name === `${id}.json` || name.endsWith(`_${id}.json`)) {
      const fullPath = path.resolve(MATCHES_DIR, name);
      if (fullPath !== keepPath && fullPath.startsWith(MATCHES_DIR + path.sep)) {
        fs.unlinkSync(fullPath);
      }
    }
  }
}

function writeSingleMatchFile(entry: Record<string, unknown>): string {
  ensureMatchesDir();
  const id = getSafeMatchId(entry.id);
  if (!id) throw new Error('Invalid match id.');
  const target = getMatchFilePath(entry);
  removeExistingMatchFilesForId(id, target);
  const tmpPath = `${target}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(entry, null, 2)}\n`, 'utf-8');
  fs.renameSync(tmpPath, target);
  return target;
}

function migrateLegacyMatchesFileIfNeeded(): void {
  if (!fs.existsSync(LEGACY_MATCHES_FILE_PATH)) return;
  try {
    const raw = fs.readFileSync(LEGACY_MATCHES_FILE_PATH, 'utf-8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    ensureMatchesDir();
    let migrated = 0;
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      if (!getSafeMatchId(rec.id)) continue;
      writeSingleMatchFile(rec);
      migrated++;
    }
    if (migrated === parsed.length) {
      fs.unlinkSync(LEGACY_MATCHES_FILE_PATH);
    }
  } catch {
    // Keep legacy file intact if migration fails unexpectedly
  }
}

function loadServerMatches(): Array<Record<string, unknown>> {
  migrateLegacyMatchesFileIfNeeded();
  try {
    if (!fs.existsSync(MATCHES_DIR)) return [];
    const files = fs.readdirSync(MATCHES_DIR).filter((name) => name.endsWith('.json'));
    const byId = new Map<string, Record<string, unknown>>();
    for (const name of files) {
      const fullPath = path.resolve(MATCHES_DIR, name);
      if (!fullPath.startsWith(MATCHES_DIR + path.sep)) continue;
      try {
        const raw = fs.readFileSync(fullPath, 'utf-8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && typeof (parsed as Record<string, unknown>).id === 'string') {
          const rec = parsed as Record<string, unknown>;
          byId.set(String(rec.id), rec);
        }
      } catch {
        // Skip unreadable/corrupted individual match file without breaking archive
      }
    }
    return Array.from(byId.values()).sort((a, b) => Number(b.endedAt ?? 0) - Number(a.endedAt ?? 0));
  } catch {
    return [];
  }
}

function clearAllServerMatchFiles(): void {
  if (!fs.existsSync(MATCHES_DIR)) return;
  for (const name of fs.readdirSync(MATCHES_DIR)) {
    if (!name.endsWith('.json') && !name.endsWith('.json.tmp')) continue;
    const fullPath = path.resolve(MATCHES_DIR, name);
    if (fullPath.startsWith(MATCHES_DIR + path.sep)) {
      fs.unlinkSync(fullPath);
    }
  }
}

function getSafeJobId(rawId: unknown): string | null {
  if (typeof rawId !== 'string') return null;
  if (!/^sim-[a-zA-Z0-9_-]{1,64}$/.test(rawId)) return null;
  return rawId;
}

function writeBatchSummaryFile(snapshot: { jobId: string } & Record<string, unknown>): string {
  const safeId = getSafeJobId(snapshot.jobId);
  if (!safeId) throw new Error('Invalid simulation job id.');
  fs.mkdirSync(SIMULATIONS_DIR, { recursive: true });
  const target = path.resolve(SIMULATIONS_DIR, `${safeId}.json`);
  if (!target.startsWith(SIMULATIONS_DIR + path.sep)) {
    throw new Error('Invalid simulation storage path.');
  }
  const serialized = `${JSON.stringify(snapshot, null, 2)}\n`;
  const tmpTarget = `${target}.tmp`;
  fs.writeFileSync(tmpTarget, serialized, 'utf-8');
  fs.renameSync(tmpTarget, target);

  const tmpLatest = `${LATEST_SIMULATION_PATH}.tmp`;
  fs.writeFileSync(tmpLatest, serialized, 'utf-8');
  fs.renameSync(tmpLatest, LATEST_SIMULATION_PATH);
  return target;
}

function loadLatestBatchSummary(): Record<string, unknown> | null {
  if (!fs.existsSync(LATEST_SIMULATION_PATH)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(LATEST_SIMULATION_PATH, 'utf-8'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function loadBatchSummaryById(jobId: string): Record<string, unknown> | null {
  const safeId = getSafeJobId(jobId);
  if (!safeId) return null;
  const target = path.resolve(SIMULATIONS_DIR, `${safeId}.json`);
  if (!target.startsWith(SIMULATIONS_DIR + path.sep) || !fs.existsSync(target)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(target, 'utf-8'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function listBatchSummaries(activeRunningId: string | null = null): Array<Record<string, unknown>> {
  if (!fs.existsSync(SIMULATIONS_DIR)) return [];
  const items: Array<Record<string, unknown>> = [];
  for (const name of fs.readdirSync(SIMULATIONS_DIR)) {
    if (!name.endsWith('.json') || name === 'latest.json') continue;
    const fullPath = path.resolve(SIMULATIONS_DIR, name);
    if (!fullPath.startsWith(SIMULATIONS_DIR + path.sep)) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(fullPath, 'utf-8')) as Record<string, unknown>;
      const config = (raw.config ?? {}) as Record<string, unknown>;
      const wins = (raw.wins ?? {}) as Record<string, unknown>;
      const jobId = String(raw.jobId ?? '');
      const rawStatus = String(raw.status ?? 'completed');
      const status = rawStatus === 'running' && jobId !== activeRunningId ? 'cancelled' : rawStatus;
      items.push({
        jobId,
        status,
        startedAt: Number(raw.startedAt ?? 0),
        endedAt: typeof raw.endedAt === 'number' ? raw.endedAt : null,
        totalMatches: Number(config.totalMatches ?? 0),
        concurrency: Number(config.concurrency ?? 1),
        completedCount: Number(raw.completedCount ?? 0),
        failedCount: Number(raw.failedCount ?? 0),
        cancelledCount: Number(raw.cancelledCount ?? 0),
        savedCount: Number(raw.savedCount ?? 0),
        wins: {
          village: Number(wins.village ?? 0),
          werewolf: Number(wins.werewolf ?? 0),
          fox: Number(wins.fox ?? 0),
        },
        summaryFileName: name,
        config: {
          totalMatches: Number(config.totalMatches ?? 1),
          concurrency: Number(config.concurrency ?? 1),
          ...(typeof config.villagePreset === 'string' ? { villagePreset: config.villagePreset } : {}),
          ...(typeof config.matchMode === 'string' ? { matchMode: config.matchMode } : {}),
          ...(typeof config.maxDiscussionRounds === 'number'
            ? { maxDiscussionRounds: config.maxDiscussionRounds }
            : {}),
          ...(typeof config.discussionTimeLimitSec === 'number'
            ? { discussionTimeLimitSec: config.discussionTimeLimitSec }
            : {}),
          ...(typeof config.avoidDailyLimited === 'boolean'
            ? { avoidDailyLimited: config.avoidDailyLimited }
            : {}),
          ...(typeof config.autoSkipOnError === 'boolean'
            ? { autoSkipOnError: config.autoSkipOnError }
            : {}),
        },
      });
    } catch {
      // Skip unreadable summary file
    }
  }
  return items.sort((a, b) => Number(b.startedAt ?? 0) - Number(a.startedAt ?? 0)).slice(0, 30);
}

function validateMatchEntry(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  if (typeof obj.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(obj.id)) return null;
  if (obj.source !== 'live' && obj.source !== 'replay') return null;
  if (typeof obj.matchMode !== 'string' || !ALLOWED_MODES.has(obj.matchMode)) return null;
  if (obj.winner !== 'village' && obj.winner !== 'werewolf' && obj.winner !== 'fox') return null;
  if (typeof obj.totalDays !== 'number' || !Number.isFinite(obj.totalDays) || obj.totalDays < 1 || obj.totalDays > 30) return null;
  if (typeof obj.startedAt !== 'number' || !Number.isFinite(obj.startedAt)) return null;
  if (typeof obj.endedAt !== 'number' || !Number.isFinite(obj.endedAt)) return null;

  if (!Array.isArray(obj.players) || obj.players.length < 6 || obj.players.length > 12) return null;
  const sanitizedPlayers = [];
  for (const pRaw of obj.players) {
    if (!pRaw || typeof pRaw !== 'object') return null;
    const p = pRaw as Record<string, unknown>;
    if (typeof p.id !== 'string' || !/^[a-zA-Z0-9_-]{1,16}$/.test(p.id)) return null;
    if (typeof p.name !== 'string' || !p.name.trim()) return null;
    if (p.provider !== 'cloudflare' && p.provider !== 'openrouter' && p.provider !== 'nvidia' && p.provider !== 'google') return null;
    if (typeof p.modelId !== 'string' || !isValidFreeModelId(p.provider, p.modelId)) return null;
    if (typeof p.modelLabel !== 'string' || !p.modelLabel.trim()) return null;
    if (typeof p.role !== 'string' || !ALLOWED_ROLES.has(p.role)) return null;
    if (typeof p.alive !== 'boolean') return null;
    const deathDay =
      typeof p.deathDay === 'number' && Number.isFinite(p.deathDay) ? p.deathDay : null;
    const deathCause =
      p.deathCause === 'exiled' ||
      p.deathCause === 'attacked' ||
      p.deathCause === 'cursed' ||
      p.deathCause === 'shot'
        ? p.deathCause
        : null;
    sanitizedPlayers.push({
      id: p.id,
      name: p.name.trim().slice(0, 24),
      provider: p.provider,
      modelId: p.modelId,
      modelLabel: p.modelLabel.trim().slice(0, 60),
      role: p.role,
      alive: p.alive,
      deathDay,
      deathCause,
    });
  }

  if (!Array.isArray(obj.logs) || obj.logs.length > MAX_SERVER_LOGS) return null;
  const sanitizedLogs = [];
  for (const lRaw of obj.logs) {
    if (!lRaw || typeof lRaw !== 'object') return null;
    const l = lRaw as Record<string, unknown>;
    if (typeof l.id !== 'string' || !/^[a-zA-Z0-9_-]{1,32}$/.test(l.id)) return null;
    if (typeof l.seq !== 'number' || !Number.isFinite(l.seq)) return null;
    if (typeof l.day !== 'number' || !Number.isFinite(l.day)) return null;
    if (typeof l.phase !== 'string' || l.phase.length > 32) return null;
    if (typeof l.category !== 'string' || !ALLOWED_LOG_CATEGORIES.has(l.category)) return null;
    if (l.visibility !== 'public' && l.visibility !== 'secret') return null;
    if (typeof l.title !== 'string' || typeof l.text !== 'string') return null;
    if (typeof l.timestamp !== 'number' || !Number.isFinite(l.timestamp)) return null;

    const rawMeta = l.meta && typeof l.meta === 'object' ? (l.meta as Record<string, unknown>) : null;
    const sanitizedMeta: Record<string, string> = {};
    if (rawMeta) {
      if (rawMeta.voteResult === 'exiled' || rawMeta.voteResult === 'tie_break') {
        sanitizedMeta.voteResult = rawMeta.voteResult;
      }
      if (
        rawMeta.nightResult === 'killed' ||
        rawMeta.nightResult === 'guarded' ||
        rawMeta.nightResult === 'cursed' ||
        rawMeta.nightResult === 'inspected_wolf' ||
        rawMeta.nightResult === 'inspected_human'
      ) {
        sanitizedMeta.nightResult = rawMeta.nightResult;
      }
      if (rawMeta.winner === 'village' || rawMeta.winner === 'werewolf' || rawMeta.winner === 'fox') {
        sanitizedMeta.winner = rawMeta.winner;
      }
      if (rawMeta.skipped === true) {
        sanitizedMeta.skipped = 'true';
      }
    }

    const provider =
      l.provider === 'cloudflare' || l.provider === 'openrouter' || l.provider === 'nvidia' || l.provider === 'google'
        ? l.provider
        : null;
    sanitizedLogs.push({
      id: l.id,
      seq: l.seq,
      day: l.day,
      phase: l.phase,
      category: l.category,
      visibility: l.visibility,
      actorId: typeof l.actorId === 'string' && /^[a-zA-Z0-9_-]{1,16}$/.test(l.actorId) ? l.actorId : null,
      targetId: typeof l.targetId === 'string' && /^[a-zA-Z0-9_-]{1,16}$/.test(l.targetId) ? l.targetId : null,
      provider,
      modelLabel: typeof l.modelLabel === 'string' ? l.modelLabel.slice(0, 60) : null,
      title: l.title.slice(0, 120),
      text: l.text.slice(0, 500),
      ...(typeof l.thought === 'string' && l.thought.trim() ? { thought: l.thought.slice(0, 260) } : {}),
      ...(Object.keys(sanitizedMeta).length > 0 ? { meta: sanitizedMeta } : {}),
      timestamp: l.timestamp,
    });
  }

  return {
    id: obj.id,
    source: obj.source,
    matchMode: obj.matchMode,
    ...(typeof obj.villagePreset === 'string' && ALLOWED_PRESETS.has(obj.villagePreset)
      ? { villagePreset: obj.villagePreset }
      : {}),
    winner: obj.winner,
    winReason: typeof obj.winReason === 'string' ? obj.winReason.slice(0, 240) : '',
    totalDays: Math.round(obj.totalDays),
    ...(typeof obj.skippedTurns === 'number' && Number.isFinite(obj.skippedTurns) && obj.skippedTurns >= 0
      ? { skippedTurns: Math.round(obj.skippedTurns) }
      : {}),
    startedAt: obj.startedAt,
    endedAt: obj.endedAt,
    players: sanitizedPlayers,
    logs: sanitizedLogs,
  };
}

async function startServer() {
  const app = express();
  const defaultJsonParser = express.json({ limit: '256kb' });
  app.use((req, res, next) => {
    if (req.path === '/api/matches/import') {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });

  app.get('/api/providers/status', (_req, res) => {
    res.json({
      ...getProviderStatus(),
      health: getProviderHealthSnapshot(),
    });
  });

  app.get('/api/providers/health', (_req, res) => {
    res.json({
      ok: true,
      utcDay: getUtcDayKey(),
      health: getProviderHealthSnapshot(),
    });
  });

  app.post('/api/providers/check', async (req, res) => {
    const provider = (req.body as { provider?: unknown })?.provider;
    if (
      provider !== 'cloudflare' &&
      provider !== 'openrouter' &&
      provider !== 'nvidia' &&
      provider !== 'google'
    ) {
      res.status(400).json({ ok: false, message: '未対応のプロバイダーです。' });
      return;
    }

    if (!isProviderConfigured(provider)) {
      res.json({ ok: true, provider, health: getProviderHealthSnapshot() });
      return;
    }

    const pingModel =
      provider === 'cloudflare'
        ? '@cf/meta/llama-3.1-8b-instruct-fast'
        : provider === 'nvidia'
          ? 'nvidia/nemotron-3.5-lightning-30b-a3b'
          : provider === 'google'
            ? 'gemma-4-26b-a4b-it'
            : 'openrouter/free';

    try {
      if (provider === 'cloudflare') {
        await callCloudflareWorkersAi(pingModel, 'Reply OK.', 'OK');
      } else if (provider === 'nvidia') {
        await callNvidiaNimOnce(pingModel, 'Reply OK.', 'OK');
      } else if (provider === 'google') {
        await callGoogleAiStudio(pingModel, 'Reply OK.', 'OK');
      } else {
        await callOpenRouterOnce(pingModel, 'Reply OK.', 'OK', 12000);
      }
      recordProviderSuccess(provider);
      res.json({ ok: true, provider, health: getProviderHealthSnapshot() });
    } catch (err) {
      const e = err as Error & {
        code?: string;
        status?: number;
        rateLimited?: boolean;
        dailyLimit?: boolean;
        resetAt?: number | null;
      };
      const isTimeout = e.name === 'TimeoutError' || e.name === 'AbortError';
      const rateLimited = Boolean(e.rateLimited || e.status === 429);
      const dailyLimit = Boolean(e.dailyLimit);
      recordProviderFailure(provider, {
        errorCode: isTimeout ? 'TIMEOUT' : e.code ?? 'UPSTREAM_ERROR',
        message: isTimeout ? '応答タイムアウト' : e.message || '接続チェックに失敗しました。',
        rateLimited,
        dailyLimit,
        resetAt: e.resetAt ?? null,
      });
      res.json({ ok: true, provider, health: getProviderHealthSnapshot() });
    }
  });

  app.get('/api/models', async (_req, res) => {
    const [openrouter, nvidia] = await Promise.all([
      fetchOpenRouterFreeModels(),
      fetchNvidiaModels(),
    ]);
    res.json({
      cloudflare: CURATED_CLOUDFLARE_MODELS,
      openrouter,
      nvidia,
      google: CURATED_GOOGLE_MODELS,
      status: getProviderStatus(),
      health: getProviderHealthSnapshot(),
    });
  });

  migrateLegacyMatchesFileIfNeeded();

  app.get('/api/matches', (_req, res) => {
    const entries = loadServerMatches();
    res.json({ ok: true, entries });
  });

  app.get('/api/matches/export', (_req, res) => {
    const entries = loadServerMatches();
    const dateSlug = new Date().toISOString().slice(0, 10);
    const payload = {
      format: 'gekka-jinro-archive',
      version: 1,
      exportedAt: new Date().toISOString(),
      count: entries.length,
      matches: entries,
    };
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="gekka-jinro-matches-${dateSlug}.json"`);
    res.send(JSON.stringify(payload, null, 2));
  });

  app.post('/api/matches/import', express.json({ limit: '5mb' }), (req, res) => {
    const body = req.body as unknown;
    const rawList = Array.isArray(body)
      ? body
      : body && typeof body === 'object'
        ? Array.isArray((body as Record<string, unknown>).matches)
          ? ((body as Record<string, unknown>).matches as unknown[])
          : Array.isArray((body as Record<string, unknown>).entries)
            ? ((body as Record<string, unknown>).entries as unknown[])
            : null
        : null;

    if (!rawList) {
      res.status(400).json({ ok: false, message: '対局JSON配列、または matches 配列を含む形式で指定してください。' });
      return;
    }

    let imported = 0;
    let skipped = 0;
    for (const rawItem of rawList.slice(0, MAX_SERVER_MATCHES)) {
      const validated = validateMatchEntry(rawItem);
      if (!validated) {
        skipped++;
        continue;
      }
      writeSingleMatchFile(validated);
      imported++;
    }

    if (imported === 0) {
      res.status(400).json({ ok: false, message: '取り込み可能な有効な対局データが見つかりませんでした。' });
      return;
    }

    const updated = loadServerMatches();
    res.json({ ok: true, imported, skipped, total: updated.length, entries: updated });
  });

  app.post('/api/matches', (req, res) => {
    const validated = validateMatchEntry(req.body);
    if (!validated) {
      res.status(400).json({ ok: false, message: '対局データの形式が正しくありません。' });
      return;
    }
    const filePath = writeSingleMatchFile(validated);
    const updated = loadServerMatches();
    res.status(201).json({
      ok: true,
      entry: validated,
      file: path.relative(__dirname, filePath),
      total: updated.length,
    });
  });

  app.get('/api/matches/:id/json', (req, res) => {
    const safeId = getSafeMatchId(req.params.id);
    if (!safeId) {
      res.status(400).json({ ok: false, message: '不正な対局IDです。' });
      return;
    }
    const all = loadServerMatches();
    const target = all.find((entry) => entry.id === safeId);
    if (!target) {
      res.status(404).json({ ok: false, message: '指定された対局JSONが見つかりません。' });
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="gekka-jinro-${safeId}.json"`);
    res.send(`${JSON.stringify(target, null, 2)}\n`);
  });

  app.delete('/api/matches', (_req, res) => {
    clearAllServerMatchFiles();
    res.json({ ok: true, total: 0 });
  });

  const crashLogPath = path.resolve(MATCHES_DATA_DIR, 'server-crash.log');
  const writeCrashLog = (kind: string, err: unknown) => {
    try {
      fs.mkdirSync(MATCHES_DATA_DIR, { recursive: true });
      const msg = err instanceof Error ? err.stack ?? err.message : String(err);
      fs.appendFileSync(crashLogPath, `[${new Date().toISOString()}] ${kind}: ${msg}\n`);
    } catch {
      // ignore logging error
    }
  };
  process.on('unhandledRejection', (reason) => {
    console.error('[unhandledRejection]', reason);
    writeCrashLog('unhandledRejection', reason);
  });
  process.on('uncaughtException', (err) => {
    console.error('[uncaughtException]', err);
    writeCrashLog('uncaughtException', err);
    process.exit(1);
  });

  const writeMatchCheckpoint = (matchId: string, payload: MatchCheckpointPayload): void => {
    const safeId = sanitizeMatchId(matchId);
    if (!safeId) return;
    fs.mkdirSync(CHECKPOINTS_DIR, { recursive: true });
    const targetPath = path.join(CHECKPOINTS_DIR, `${safeId}.json`);
    const tmpPath = `${targetPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmpPath, targetPath);
  };

  const loadMatchCheckpoint = (matchId: string): MatchCheckpointPayload | null => {
    const safeId = sanitizeMatchId(matchId);
    if (!safeId) return null;
    const targetPath = path.join(CHECKPOINTS_DIR, `${safeId}.json`);
    if (!fs.existsSync(targetPath)) return null;
    try {
      return JSON.parse(fs.readFileSync(targetPath, 'utf8')) as MatchCheckpointPayload;
    } catch {
      return null;
    }
  };

  const deleteMatchCheckpoint = (matchId: string): void => {
    const safeId = sanitizeMatchId(matchId);
    if (!safeId) return;
    const targetPath = path.join(CHECKPOINTS_DIR, `${safeId}.json`);
    try {
      if (fs.existsSync(targetPath)) {
        fs.unlinkSync(targetPath);
      }
    } catch {
      // ignore deletion error
    }
  };

  const findSavedMatchFile = (matchId: string): SavedMatchFileInfo | null => {
    const safeId = sanitizeMatchId(matchId);
    if (!safeId || !fs.existsSync(MATCHES_DIR)) return null;
    const suffix = `_${safeId}.json`;
    const fileName = fs.readdirSync(MATCHES_DIR).find((f) => f.endsWith(suffix));
    if (!fileName) return null;
    const filePath = path.join(MATCHES_DIR, fileName);
    try {
      const stat = fs.statSync(filePath);
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as {
        winner?: 'village' | 'werewolf' | 'fox';
        totalDays?: number;
        winReason?: string;
        logs?: unknown[];
      };
      return {
        filePath,
        fileName,
        sizeBytes: stat.size,
        logCount: Array.isArray(parsed.logs) ? parsed.logs.length : undefined,
        winner: parsed.winner ?? null,
        totalDays: typeof parsed.totalDays === 'number' ? parsed.totalDays : null,
        winReason: typeof parsed.winReason === 'string' ? parsed.winReason : null,
      };
    } catch {
      return { filePath, fileName };
    }
  };

  const buildBatchRunnerDeps = (): BatchRunnerDeps => ({
    getProviderStatus,
    getProviderHealth: getProviderHealthSnapshot,
    getModels: async () => {
      const [openrouter, nvidia] = await Promise.all([
        fetchOpenRouterFreeModels(),
        fetchNvidiaModels(),
      ]);
      return {
        cloudflare: CURATED_CLOUDFLARE_MODELS,
        openrouter,
        nvidia,
        google: CURATED_GOOGLE_MODELS,
      };
    },
    saveBatchSummary: (snapshot) =>
      writeBatchSummaryFile(snapshot as unknown as { jobId: string } & Record<string, unknown>),
    saveMatchCheckpoint: writeMatchCheckpoint,
    loadMatchCheckpoint,
    deleteMatchCheckpoint,
    findSavedMatchFile,
    getModelPlayCounts: () =>
      countModelAppearances(
        loadServerMatches() as ReadonlyArray<{
          source?: string;
          players?: ReadonlyArray<{ provider?: string; modelId?: string }>;
        }>
      ),
    saveMatchFile: (entry) => {
      const validated = validateMatchEntry(entry);
      if (!validated) {
        throw new Error('保存データの形式検証に失敗しました。');
      }
      const filePath = writeSingleMatchFile(validated);
      let sizeBytes: number | undefined;
      try {
        sizeBytes = fs.statSync(filePath).size;
      } catch {
        sizeBytes = undefined;
      }
      return {
        filePath,
        sizeBytes,
        logCount: Array.isArray(validated.logs) ? validated.logs.length : entry.logs.length,
      };
    },
    callTurn: async ({ provider, modelId, systemPrompt, userPrompt, validTargetIds, requiresTarget }) => {
      try {
        const upstream =
          provider === 'cloudflare'
            ? await callCloudflareWorkersAi(modelId, systemPrompt, userPrompt)
            : provider === 'nvidia'
              ? await callNvidiaNim(modelId, systemPrompt, userPrompt)
              : provider === 'google'
                ? await callGoogleAiStudio(modelId, systemPrompt, userPrompt)
                : await callOpenRouter(modelId, systemPrompt, userPrompt);

        const parsed = parseAiTurnOutput(upstream.text, validTargetIds, requiresTarget);
        recordProviderSuccess(provider);
        return { ok: true, result: parsed };
      } catch (err) {
        const e = err as Error & {
          code?: string;
          status?: number;
          rateLimited?: boolean;
          dailyLimit?: boolean;
          resetAt?: number | null;
        };
        const isTimeout = e.name === 'TimeoutError' || e.name === 'AbortError';
        const rawStatus = typeof e.status === 'number' ? e.status : 502;
        const statusCode = rawStatus >= 400 && rawStatus < 600 ? rawStatus : 502;
        const dailyLimit = Boolean(e.dailyLimit);
        const rateLimited =
          dailyLimit ||
          Boolean(e.rateLimited) ||
          statusCode === 429 ||
          e.code === 'OR_HTTP_429' ||
          e.code === 'CF_HTTP_429' ||
          e.code === 'NV_HTTP_429' ||
          e.code === 'GM_HTTP_429';
        const safeMessage = isTimeout
          ? `${provider} の応答がタイムアウトしました。`
          : e.message || 'AIモデル呼び出しに失敗しました。';
        recordProviderFailure(provider, {
          errorCode: isTimeout ? 'TIMEOUT' : e.code ?? 'UPSTREAM_ERROR',
          message: safeMessage,
          rateLimited,
          dailyLimit,
          resetAt: e.resetAt ?? null,
        });
        return { ok: false, message: safeMessage, rateLimited, dailyLimit };
      }
    },
  });

  const batchManager = new BatchSimulationManager();
  const latestSavedJob = loadLatestBatchSummary() as BatchJobSnapshot | null;
  const pendingAutoResumeJob =
    latestSavedJob && shouldAutoResumeJob(latestSavedJob) ? latestSavedJob : null;
  if (latestSavedJob && !pendingAutoResumeJob) {
    batchManager.restoreSnapshot(latestSavedJob);
  }

  app.get('/api/simulations/current', (_req, res) => {
    res.json({
      ok: true,
      job: batchManager.getSnapshot(),
      health: getProviderHealthSnapshot(),
    });
  });

  app.get('/api/simulations/history', (_req, res) => {
    const activeSnap = batchManager.getSnapshot();
    const activeRunningId = activeSnap?.status === 'running' ? activeSnap.jobId : null;
    res.json({
      ok: true,
      items: listBatchSummaries(activeRunningId),
    });
  });

  app.get('/api/simulations/:jobId/export', (req, res) => {
    const safeJobId = getSafeJobId(req.params.jobId);
    if (!safeJobId) {
      res.status(400).json({ ok: false, message: '不正なシミュレーションIDです。' });
      return;
    }
    const current = batchManager.getSnapshot();
    const summary =
      (current && current.jobId === safeJobId ? (current as unknown as Record<string, unknown>) : null) ??
      loadBatchSummaryById(safeJobId);
    if (!summary) {
      res.status(404).json({ ok: false, message: '指定されたシミュレーション記録が見つかりません。' });
      return;
    }
    const allMatches = loadServerMatches();
    const matches = allMatches.filter((m) => typeof m.id === 'string' && m.id.startsWith(`${safeJobId}-`));
    const payload = {
      format: 'gekka-jinro-simulation-bundle',
      version: 1,
      exportedAt: new Date().toISOString(),
      jobId: safeJobId,
      summary,
      count: matches.length,
      matches,
    };
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="gekka-jinro-${safeJobId}.json"`);
    res.send(`${JSON.stringify(payload, null, 2)}\n`);
  });

  app.post('/api/simulations/start', async (req, res) => {
    const config = validateBatchConfig(req.body);
    const result = await batchManager.start(config, buildBatchRunnerDeps());

    if (!result.ok) {
      res.status(result.status).json({ ok: false, message: result.message });
      return;
    }
    res.status(201).json({
      ok: true,
      job: result.snapshot,
      health: getProviderHealthSnapshot(),
    });
  });

  app.post('/api/simulations/cancel', (_req, res) => {
    const result = batchManager.cancel();
    res.json({ ok: result.ok, job: result.snapshot });
  });

  app.post('/api/ai/turn', async (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ ok: false, errorCode: 'BAD_REQUEST', message: 'リクエスト形式が不正です。' });
      return;
    }

    const provider = body.provider;
    const modelId = body.modelId;
    const phase = body.phase;
    const systemPrompt = body.systemPrompt;
    const userPrompt = body.userPrompt;
    const rawTargets = body.validTargetIds;

    if (
      provider !== 'cloudflare' &&
      provider !== 'openrouter' &&
      provider !== 'nvidia' &&
      provider !== 'google'
    ) {
      res.status(400).json({ ok: false, errorCode: 'INVALID_PROVIDER', message: '未対応のプロバイダーです。' });
      return;
    }
    if (typeof modelId !== 'string' || !isValidFreeModelId(provider, modelId)) {
      res.status(400).json({
        ok: false,
        provider,
        modelId: String(modelId ?? ''),
        errorCode: 'INVALID_MODEL',
        message: '無料枠の許可されたモデルIDのみ指定できます。',
      });
      return;
    }
    if (typeof phase !== 'string' || !ALLOWED_PHASES.has(phase)) {
      res.status(400).json({ ok: false, provider, modelId, errorCode: 'INVALID_PHASE', message: '不正なゲームフェーズです。' });
      return;
    }
    if (
      typeof systemPrompt !== 'string' ||
      typeof userPrompt !== 'string' ||
      systemPrompt.length > 3500 ||
      userPrompt.length > 10000
    ) {
      res.status(400).json({ ok: false, provider, modelId, errorCode: 'INVALID_PROMPT', message: 'プロンプト内容が不正か長すぎます。' });
      return;
    }

    const validTargetIds = Array.isArray(rawTargets)
      ? rawTargets.filter((t): t is string => typeof t === 'string' && /^[a-zA-Z0-9_-]{1,16}$/.test(t)).slice(0, 12)
      : [];

    const requiresTarget = phase !== 'DAY_DISCUSSION';
    const startMs = Date.now();

    try {
      const upstream =
        provider === 'cloudflare'
          ? await callCloudflareWorkersAi(modelId, systemPrompt, userPrompt)
          : provider === 'nvidia'
            ? await callNvidiaNim(modelId, systemPrompt, userPrompt)
            : provider === 'google'
              ? await callGoogleAiStudio(modelId, systemPrompt, userPrompt)
              : await callOpenRouter(modelId, systemPrompt, userPrompt);

      const parsed = parseAiTurnOutput(upstream.text, validTargetIds, requiresTarget);
      recordProviderSuccess(provider);
      res.json({
        ok: true,
        provider,
        modelId,
        result: parsed,
        latencyMs: Date.now() - startMs,
      });
    } catch (err) {
      const e = err as Error & {
        code?: string;
        status?: number;
        rateLimited?: boolean;
        dailyLimit?: boolean;
        resetAt?: number | null;
      };
      const rawStatus = typeof e.status === 'number' ? e.status : 502;
      const statusCode = rawStatus >= 400 && rawStatus < 600 ? rawStatus : 502;
      const providerLabel =
        provider === 'cloudflare'
          ? 'Cloudflare'
          : provider === 'nvidia'
            ? 'NVIDIA'
            : provider === 'google'
              ? 'Google AI'
              : 'OpenRouter';
      const isTimeout = e.name === 'TimeoutError' || e.name === 'AbortError';
      const safeMessage = isTimeout
        ? `${providerLabel} の応答がタイムアウトしました。`
        : e.message || 'AIモデル呼び出しに失敗しました。';
      const dailyLimit = Boolean(e.dailyLimit);
      const rateLimited =
        dailyLimit ||
        Boolean(e.rateLimited) ||
        statusCode === 429 ||
        e.code === 'OR_HTTP_429' ||
        e.code === 'CF_HTTP_429' ||
        e.code === 'NV_HTTP_429' ||
        e.code === 'GM_HTTP_429';
      recordProviderFailure(provider, {
        errorCode: isTimeout ? 'TIMEOUT' : e.code ?? 'UPSTREAM_ERROR',
        message: safeMessage,
        rateLimited,
        dailyLimit,
        resetAt: e.resetAt ?? null,
      });
      res.status(statusCode).json({
        ok: false,
        provider,
        modelId,
        errorCode: isTimeout ? 'TIMEOUT' : e.code ?? 'UPSTREAM_ERROR',
        message: safeMessage,
        rateLimited,
        dailyLimit,
        resetAt: e.resetAt ?? null,
        latencyMs: Date.now() - startMs,
      });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${port}`);
    if (pendingAutoResumeJob) {
      setTimeout(() => {
        void batchManager
          .resume(pendingAutoResumeJob, buildBatchRunnerDeps())
          .then((res) => {
            if (res.ok) {
              console.log(`[batch] Auto-resumed job ${pendingAutoResumeJob.jobId}`);
            } else {
              console.warn(`[batch] Auto-resume skipped: ${res.message}`);
            }
          })
          .catch((err) => {
            console.error('[batch] Auto-resume error:', err);
            writeCrashLog('autoResume', err);
          });
      }, 500);
    }
  });
}

startServer();
