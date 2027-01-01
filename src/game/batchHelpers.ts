import type { BatchJobSnapshot, BatchSimulationConfig, BatchVillageChoice } from './batchTypes.ts';
import {
  CURATED_CLOUDFLARE_MODELS,
  CURATED_GOOGLE_MODELS,
  CURATED_NVIDIA_MODELS,
  CURATED_OPENROUTER_MODELS,
  VILLAGE_PRESETS,
  getModelFamily,
} from './models.ts';
import type {
  MatchMode,
  ModelFamilyId,
  ModelOption,
  ProviderHealthMap,
  ProviderId,
  ProviderStatus,
  SeatConfig,
  VillagePresetId,
} from './types.ts';
import { SEAT_PERSONAS } from './models.ts';

export const BATCH_MIX_PRESETS: VillagePresetId[] = [
  'fox10',
  'fox12',
  'std12',
  'full9',
  'all8',
  'std9',
  'fox6',
  'standard6',
];

export const DEFAULT_BATCH_CONFIG: BatchSimulationConfig = {
  totalMatches: 10,
  concurrency: 3,
  villagePreset: 'mix',
  matchMode: 'all_versus',
  maxDiscussionRounds: 2,
  discussionTimeLimitSec: 180,
  avoidDailyLimited: true,
  autoSkipOnError: true,
};

const ALLOWED_MATCH_MODES = new Set<MatchMode>([
  'all_versus',
  'tri_versus',
  'versus',
  'cloudflare_only',
  'openrouter_only',
  'nvidia_only',
  'google_only',
]);

const ALLOWED_PRESET_IDS = new Set<VillagePresetId>(
  Object.keys(VILLAGE_PRESETS) as VillagePresetId[]
);

export function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

export function validateBatchConfig(raw: unknown): BatchSimulationConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const totalMatches = clampInt(obj.totalMatches, DEFAULT_BATCH_CONFIG.totalMatches, 1, 30);
  const rawConcurrency = clampInt(obj.concurrency, DEFAULT_BATCH_CONFIG.concurrency, 1, 5);
  const concurrency = Math.min(rawConcurrency, totalMatches);

  let villagePreset: BatchVillageChoice = DEFAULT_BATCH_CONFIG.villagePreset;
  if (obj.villagePreset === 'mix') {
    villagePreset = 'mix';
  } else if (
    typeof obj.villagePreset === 'string' &&
    ALLOWED_PRESET_IDS.has(obj.villagePreset as VillagePresetId)
  ) {
    villagePreset = obj.villagePreset as VillagePresetId;
  }

  let matchMode: MatchMode = DEFAULT_BATCH_CONFIG.matchMode;
  if (typeof obj.matchMode === 'string' && ALLOWED_MATCH_MODES.has(obj.matchMode as MatchMode)) {
    matchMode = obj.matchMode as MatchMode;
  }

  const maxDiscussionRounds = clampInt(
    obj.maxDiscussionRounds,
    DEFAULT_BATCH_CONFIG.maxDiscussionRounds,
    2,
    4
  );
  const discussionTimeLimitSec = clampInt(
    obj.discussionTimeLimitSec,
    DEFAULT_BATCH_CONFIG.discussionTimeLimitSec,
    60,
    600
  );
  const avoidDailyLimited =
    typeof obj.avoidDailyLimited === 'boolean'
      ? obj.avoidDailyLimited
      : DEFAULT_BATCH_CONFIG.avoidDailyLimited;
  const autoSkipOnError =
    typeof obj.autoSkipOnError === 'boolean'
      ? obj.autoSkipOnError
      : DEFAULT_BATCH_CONFIG.autoSkipOnError;

  return {
    totalMatches,
    concurrency,
    villagePreset,
    matchMode,
    maxDiscussionRounds,
    discussionTimeLimitSec,
    avoidDailyLimited,
    autoSkipOnError,
  };
}

export function resolveBatchPresetForMatch(
  choice: BatchVillageChoice,
  oneBasedIndex: number
): VillagePresetId {
  if (choice !== 'mix') return choice;
  const idx = Math.max(0, Math.floor(oneBasedIndex) - 1);
  return BATCH_MIX_PRESETS[idx % BATCH_MIX_PRESETS.length];
}

export function resolveAvailableProviders(
  mode: MatchMode,
  status: ProviderStatus,
  health?: ProviderHealthMap,
  avoidDailyLimited: boolean = true
): { providers: ProviderId[]; skippedDailyLimited: ProviderId[]; usedFallback: boolean } {
  const isConfigured = (p: ProviderId) => {
    if (p === 'cloudflare') return status.cloudflareConfigured;
    if (p === 'openrouter') return status.openrouterConfigured;
    if (p === 'nvidia') return status.nvidiaConfigured;
    return status.googleConfigured;
  };

  const modeOrder: ProviderId[] =
    mode === 'all_versus'
      ? ['cloudflare', 'openrouter', 'nvidia', 'google']
      : mode === 'tri_versus'
        ? ['cloudflare', 'openrouter', 'nvidia']
        : mode === 'versus'
          ? ['cloudflare', 'openrouter']
          : mode === 'cloudflare_only'
            ? ['cloudflare']
            : mode === 'openrouter_only'
              ? ['openrouter']
              : mode === 'nvidia_only'
                ? ['nvidia']
                : ['google'];

  const configured = modeOrder.filter(isConfigured);
  const skippedDailyLimited: ProviderId[] = [];

  if (configured.length === 0) {
    return { providers: [], skippedDailyLimited, usedFallback: false };
  }

  if (!avoidDailyLimited || !health) {
    return { providers: configured, skippedDailyLimited, usedFallback: false };
  }

  const healthy = configured.filter((p) => {
    const isDaily = health[p]?.state === 'daily_limit';
    if (isDaily) skippedDailyLimited.push(p);
    return !isDaily;
  });

  if (healthy.length > 0) {
    return { providers: healthy, skippedDailyLimited, usedFallback: false };
  }

  // If the selected mode had only daily-limited providers, try falling back to any other configured non-limited provider
  const allOtherHealthy = (['nvidia', 'openrouter', 'google', 'cloudflare'] as ProviderId[]).filter(
    (p) => isConfigured(p) && health[p]?.state !== 'daily_limit'
  );
  if (allOtherHealthy.length > 0 && mode === 'all_versus') {
    return { providers: allOtherHealthy, skippedDailyLimited, usedFallback: true };
  }

  // Caller can decide whether to error or proceed
  return { providers: [], skippedDailyLimited, usedFallback: false };
}

export function makeModelCountKey(provider: ProviderId, modelId: string): string {
  return `${provider}::${modelId}`;
}

export function countModelAppearances(
  matches: ReadonlyArray<{
    source?: string;
    players?: ReadonlyArray<{ provider?: string; modelId?: string }>;
  }>
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const match of matches) {
    if (match.source === 'replay') continue;
    for (const p of match.players ?? []) {
      if (
        (p.provider === 'cloudflare' ||
          p.provider === 'openrouter' ||
          p.provider === 'nvidia' ||
          p.provider === 'google') &&
        typeof p.modelId === 'string' &&
        p.modelId.length > 0
      ) {
        const key = makeModelCountKey(p.provider, p.modelId);
        counts[key] = (counts[key] ?? 0) + 1;
      }
    }
  }
  return counts;
}

export interface BuildBatchSeatsOptions {
  modelCounts?: Record<string, number>;
  reserveCounts?: Record<string, number>;
}

export function buildBatchSeats(
  providers: ProviderId[],
  seatCount: number,
  poolsInput: Partial<Record<ProviderId, ModelOption[]>>,
  matchSeedOffset: number,
  options?: BuildBatchSeatsOptions
): SeatConfig[] {
  const safeCount = Math.max(6, Math.min(SEAT_PERSONAS.length, Math.round(seatCount)));
  const pools: Record<ProviderId, ModelOption[]> = {
    cloudflare:
      poolsInput.cloudflare && poolsInput.cloudflare.length > 0
        ? poolsInput.cloudflare
        : CURATED_CLOUDFLARE_MODELS,
    openrouter:
      poolsInput.openrouter && poolsInput.openrouter.length > 0
        ? poolsInput.openrouter
        : CURATED_OPENROUTER_MODELS,
    nvidia:
      poolsInput.nvidia && poolsInput.nvidia.length > 0
        ? poolsInput.nvidia
        : CURATED_NVIDIA_MODELS,
    google:
      poolsInput.google && poolsInput.google.length > 0
        ? poolsInput.google
        : CURATED_GOOGLE_MODELS,
  };

  if (providers.length === 0) {
    throw new Error('利用可能なAI窓口がありません。');
  }

  const modelCounts = options?.modelCounts;
  const reserveCounts = options?.reserveCounts;

  if (modelCounts) {
    const candidates: Array<{
      provider: ProviderId;
      model: ModelOption;
      key: string;
      family: ModelFamilyId;
      orderIdx: number;
    }> = [];
    const seenKeys = new Set<string>();
    let orderIdx = 0;

    for (const provider of providers) {
      for (const model of pools[provider]) {
        const key = makeModelCountKey(provider, model.id);
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        candidates.push({
          provider,
          model,
          key,
          family: getModelFamily(model.id, model.label),
          orderIdx: orderIdx++,
        });
      }
    }

    const usedProviderCount: Record<ProviderId, number> = {
      cloudflare: 0,
      openrouter: 0,
      nvidia: 0,
      google: 0,
    };
    const usedModelIds = new Set<string>();
    const usedFamilies = new Set<ModelFamilyId>();
    const totalCandidates = Math.max(1, candidates.length);
    const localPickCount: Record<string, number> = {};

    return SEAT_PERSONAS.slice(0, safeCount).map((persona, seatIndex) => {
      const getEffectiveCount = (key: string) =>
        (modelCounts[key] ?? 0) + (localPickCount[key] ?? 0);

      const chooseFrom = (poolList: typeof candidates) => {
        let best = poolList[0];
        for (let i = 1; i < poolList.length; i += 1) {
          const cur = poolList[i];
          const bestProv = usedProviderCount[best.provider];
          const curProv = usedProviderCount[cur.provider];
          if (curProv !== bestProv) {
            if (curProv < bestProv) best = cur;
            continue;
          }
          const bestCount = getEffectiveCount(best.key);
          const curCount = getEffectiveCount(cur.key);
          if (curCount !== bestCount) {
            if (curCount < bestCount) best = cur;
            continue;
          }
          const bestFamUsed = usedFamilies.has(best.family) ? 1 : 0;
          const curFamUsed = usedFamilies.has(cur.family) ? 1 : 0;
          if (curFamUsed !== bestFamUsed) {
            if (curFamUsed < bestFamUsed) best = cur;
            continue;
          }
          const bestRot = (best.orderIdx + matchSeedOffset) % totalCandidates;
          const curRot = (cur.orderIdx + matchSeedOffset) % totalCandidates;
          if (curRot < bestRot) best = cur;
        }
        return best;
      };

      const unusedModels = candidates.filter((c) => !usedModelIds.has(c.model.id));
      const picked =
        unusedModels.length > 0 ? chooseFrom(unusedModels) : chooseFrom(candidates);

      usedModelIds.add(picked.model.id);
      usedFamilies.add(picked.family);
      usedProviderCount[picked.provider] += 1;
      localPickCount[picked.key] = (localPickCount[picked.key] ?? 0) + 1;
      if (reserveCounts) {
        reserveCounts[picked.key] = (reserveCounts[picked.key] ?? 0) + 1;
      }

      return {
        seatIndex,
        name: persona.name,
        monogram: persona.monogram,
        provider: picked.provider,
        modelId: picked.model.id,
        modelLabel: picked.model.label,
      };
    });
  }

  // Rotate starting provider & model offset per match when no play-count map is supplied
  const rotatedProviders = providers.map(
    (_, idx) => providers[(idx + matchSeedOffset) % providers.length]
  );

  const usedCount: Record<ProviderId, number> = {
    cloudflare: 0,
    openrouter: 0,
    nvidia: 0,
    google: 0,
  };
  const usedModelIds = new Set<string>();
  const usedFamilies = new Set<ModelFamilyId>();

  const pickModel = (pool: ModelOption[], localIndex: number): ModelOption => {
    const startIdx = (localIndex + matchSeedOffset) % pool.length;
    for (let i = 0; i < pool.length; i += 1) {
      const candidate = pool[(startIdx + i) % pool.length];
      if (!usedModelIds.has(candidate.id) && !usedFamilies.has(getModelFamily(candidate.id, candidate.label))) {
        return candidate;
      }
    }
    for (let i = 0; i < pool.length; i += 1) {
      const candidate = pool[(startIdx + i) % pool.length];
      if (!usedModelIds.has(candidate.id)) {
        return candidate;
      }
    }
    return pool[startIdx];
  };

  return SEAT_PERSONAS.slice(0, safeCount).map((persona, seatIndex) => {
    const provider = rotatedProviders[seatIndex % rotatedProviders.length];
    const localIdx = usedCount[provider];
    usedCount[provider] += 1;

    const picked = pickModel(pools[provider], localIdx);
    usedModelIds.add(picked.id);
    usedFamilies.add(getModelFamily(picked.id, picked.label));

    return {
      seatIndex,
      name: persona.name,
      monogram: persona.monogram,
      provider,
      modelId: picked.id,
      modelLabel: picked.label,
    };
  });
}

export function estimateBatchEtaMs(
  snapshot: Pick<
    BatchJobSnapshot,
    'status' | 'config' | 'startedAt' | 'completedCount' | 'failedCount' | 'cancelledCount'
  > & { matches?: BatchJobSnapshot['matches'] },
  nowMs: number = Date.now()
): number | null {
  if (snapshot.status !== 'running') return null;
  const doneCount = snapshot.completedCount + snapshot.failedCount + snapshot.cancelledCount;
  const total = Math.max(1, snapshot.config.totalMatches);
  const remaining = Math.max(0, total - doneCount);
  if (remaining === 0) return 0;

  const elapsedMs = Math.max(1000, nowMs - snapshot.startedAt);
  const weightedPct = buildBatchProgressPercent(snapshot);

  if (doneCount > 0 && weightedPct > 0 && weightedPct < 100) {
    const byDone = (elapsedMs / doneCount) * remaining;
    const byWeighted = (elapsedMs * (100 - weightedPct)) / weightedPct;
    return Math.round(byDone * 0.65 + byWeighted * 0.35);
  }
  if (doneCount > 0) {
    return Math.round((elapsedMs / doneCount) * remaining);
  }
  if (elapsedMs >= 10_000 && weightedPct >= 2 && weightedPct < 100) {
    return Math.round((elapsedMs * (100 - weightedPct)) / weightedPct);
  }
  return null;
}

export function formatDurationCompact(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '--';
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}秒`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (min < 60) return sec > 0 ? `${min}分${sec}秒` : `${min}分`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin > 0 ? `${hr}時間${remMin}分` : `${hr}時間`;
}

export function formatEtaClockTime(
  etaMs: number | null | undefined,
  nowMs: number = Date.now()
): string | null {
  if (typeof etaMs !== 'number' || !Number.isFinite(etaMs) || etaMs <= 0) return null;
  const finish = new Date(nowMs + etaMs);
  const hh = String(finish.getHours()).padStart(2, '0');
  const mm = String(finish.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}頃`;
}

export function buildBatchProgressPercent(
  snapshot: Pick<BatchJobSnapshot, 'config' | 'completedCount' | 'failedCount' | 'cancelledCount'> & {
    matches?: BatchJobSnapshot['matches'];
  }
): number {
  const total = Math.max(1, snapshot.config.totalMatches);
  if (Array.isArray(snapshot.matches) && snapshot.matches.length > 0) {
    let sumPct = 0;
    for (const m of snapshot.matches) {
      if (m.status === 'completed' || m.status === 'failed') {
        sumPct += 100;
      } else {
        sumPct += computeMatchProgressPercent(m);
      }
    }
    return Math.max(0, Math.min(100, Math.round(sumPct / total)));
  }
  const done = snapshot.completedCount + snapshot.failedCount;
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
}

export function formatBytesCompact(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '--';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function computeMatchPhaseStep(phase: string, status: string): number {
  if (status === 'completed' || phase === 'GAME_OVER') return 6;
  if (status === 'queued') return 0;
  switch (phase) {
    case 'ROLE_REVEAL':
      return 0;
    case 'DAY_MORNING':
    case 'DAY_DISCUSSION':
      return 1;
    case 'DAY_VOTE':
      return 2;
    case 'DAY_EXILE':
      return 3;
    case 'NIGHT_SEER':
    case 'NIGHT_KNIGHT':
    case 'NIGHT_WEREWOLF':
      return 4;
    case 'NIGHT_RESOLVE':
      return 5;
    default:
      return 1;
  }
}

export function computeMatchProgressPercent(match: {
  status: string;
  phase: string;
  aliveCount: number;
  totalPlayers: number;
  speakerCompleted?: number;
  speakerTotal?: number;
  discussionRound?: number;
  maxDiscussionRounds?: number;
}): number {
  if (match.status === 'completed') return 100;
  if (match.status === 'queued') return 0;
  if (match.status === 'failed' || match.status === 'cancelled') {
    const elimRatio =
      match.totalPlayers > 0
        ? Math.max(0, Math.min(1, (match.totalPlayers - match.aliveCount) / Math.max(1, match.totalPlayers - 2)))
        : 0;
    return Math.round(Math.min(92, 12 + elimRatio * 75));
  }

  const total = Math.max(1, match.totalPlayers);
  const eliminated = Math.max(0, total - match.aliveCount);
  const elimTarget = Math.max(1, total - 3);
  const macro = Math.min(0.82, (eliminated / elimTarget) * 0.78);

  let micro = 0;
  if (match.phase === 'DAY_DISCUSSION') {
    const maxR = Math.max(1, match.maxDiscussionRounds ?? 2);
    const curR = Math.max(1, Math.min(maxR, match.discussionRound ?? 1));
    const spTotal = Math.max(1, match.speakerTotal ?? match.aliveCount);
    const spDone = Math.max(0, Math.min(spTotal, match.speakerCompleted ?? 0));
    micro = (((curR - 1) + spDone / spTotal) / maxR) * 0.1;
  } else if (match.phase === 'DAY_VOTE') {
    micro = 0.11;
  } else if (match.phase === 'DAY_EXILE') {
    micro = 0.13;
  } else if (match.phase === 'NIGHT_SEER' || match.phase === 'NIGHT_KNIGHT' || match.phase === 'NIGHT_WEREWOLF') {
    micro = 0.15;
  } else if (match.phase === 'NIGHT_RESOLVE') {
    micro = 0.17;
  }

  return Math.max(4, Math.min(96, Math.round((macro + micro) * 100)));
}
