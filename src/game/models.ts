import type {
  MatchMode,
  ModelFamilyId,
  ModelOption,
  ProviderId,
  ProviderStatus,
  RoleId,
  SeatConfig,
  VillagePresetId,
} from './types.ts';

export const MODEL_FAMILY_META: Record<
  ModelFamilyId,
  { label: string; textClass: string; barColor: string }
> = {
  meta: { label: 'Meta Llama', textClass: 'text-[#60A5FA]', barColor: '#60A5FA' },
  nvidia: { label: 'NVIDIA Nemotron', textClass: 'text-[#84C441]', barColor: '#84C441' },
  qwen: { label: 'Alibaba Qwen', textClass: 'text-[#F59E0B]', barColor: '#F59E0B' },
  google: { label: 'Google Gemma', textClass: 'text-[#7DD3FC]', barColor: '#7DD3FC' },
  mistral: { label: 'Mistral', textClass: 'text-[#E8913A]', barColor: '#E8913A' },
  'z-ai': { label: 'Z.ai GLM', textClass: 'text-[#C084FC]', barColor: '#C084FC' },
  liquid: { label: 'Liquid', textClass: 'text-[#4AA8A0]', barColor: '#4AA8A0' },
  other: { label: 'その他', textClass: 'text-[#A8B0BE]', barColor: '#93B4D8' },
};

export function getModelFamily(modelId: string, modelLabel?: string): ModelFamilyId {
  const hay = `${modelId} ${modelLabel ?? ''}`.toLowerCase();
  if (hay.includes('llama') || hay.includes('meta/')) return 'meta';
  if (hay.includes('nemotron') || hay.includes('nvidia/')) return 'nvidia';
  if (hay.includes('qwen')) return 'qwen';
  if (hay.includes('gemma')) return 'google';
  if (hay.includes('mistral')) return 'mistral';
  if (hay.includes('glm') || hay.includes('z-ai')) return 'z-ai';
  if (hay.includes('liquid') || hay.includes('lfm')) return 'liquid';
  return 'other';
}

export const PROVIDER_META: Record<
  ProviderId,
  {
    shortLabel: string;
    label: string;
    textClass: string;
    borderClass: string;
    barColor: string;
  }
> = {
  cloudflare: {
    shortLabel: 'CF',
    label: 'Cloudflare',
    textClass: 'text-[#E8913A]',
    borderClass: 'border-[#E8913A]/28',
    barColor: '#E8913A',
  },
  openrouter: {
    shortLabel: 'OR',
    label: 'OpenRouter',
    textClass: 'text-[#4AA8A0]',
    borderClass: 'border-[#4AA8A0]/28',
    barColor: '#4AA8A0',
  },
  nvidia: {
    shortLabel: 'NV',
    label: 'NVIDIA',
    textClass: 'text-[#84C441]',
    borderClass: 'border-[#84C441]/28',
    barColor: '#84C441',
  },
  google: {
    shortLabel: 'GM',
    label: 'Google AI',
    textClass: 'text-[#60A5FA]',
    borderClass: 'border-[#60A5FA]/28',
    barColor: '#60A5FA',
  },
};

export const ALL_PROVIDER_ORDER: ProviderId[] = ['cloudflare', 'openrouter', 'nvidia', 'google'];

export const SEAT_PERSONAS: Array<{ name: string; monogram: string }> = [
  { name: 'アオイ', monogram: '葵' },
  { name: 'カイト', monogram: '海' },
  { name: 'レン', monogram: '蓮' },
  { name: 'ユキ', monogram: '雪' },
  { name: 'ハルト', monogram: '晴' },
  { name: 'ミオ', monogram: '澪' },
  { name: 'ソラ', monogram: '空' },
  { name: 'ヒナ', monogram: '雛' },
  { name: 'コウ', monogram: '暁' },
  { name: 'リク', monogram: '陸' },
  { name: 'ナツ', monogram: '夏' },
  { name: 'ケイ', monogram: '慧' },
];

export const ROLE_META: Record<
  RoleId,
  {
    label: string;
    shortLabel: string;
    faction: 'village' | 'werewolf' | 'fox';
    factionLabel: string;
    description: string;
    imagePath: string;
    accentClass: string;
  }
> = {
  werewolf: {
    label: '人狼',
    shortLabel: '狼',
    faction: 'werewolf',
    factionLabel: '人狼陣営',
    description: '毎夜1人を襲撃する。正体を隠し、村人側の数を上回れば勝利。仲間がいる場合は誰が人狼か互いに知っている。',
    imagePath: '/src/assets/images/role_werewolf_1798693568859.jpg',
    accentClass: 'text-[#E27B7B]',
  },
  madman: {
    label: '狂人',
    shortLabel: '狂',
    faction: 'werewolf',
    factionLabel: '人狼陣営',
    description: '能力を持たないが人狼の味方。占い結果・霊媒結果では「人狼ではない（白）」と判定される。',
    imagePath: '/src/assets/images/role_werewolf_1798693568859.jpg',
    accentClass: 'text-[#E27B7B]',
  },
  seer: {
    label: '占い師',
    shortLabel: '占',
    faction: 'village',
    factionLabel: '村人陣営',
    description: '毎夜1人を占い、人狼かどうかを知る。妖狐を占うと呪殺できる。',
    imagePath: '/src/assets/images/role_seer_1798693568369.jpg',
    accentClass: 'text-[#DFC48C]',
  },
  medium: {
    label: '霊媒師',
    shortLabel: '霊',
    faction: 'village',
    factionLabel: '村人陣営',
    description: '昼に追放された人物が「人狼」だったかどうかを毎晩知ることができる。',
    imagePath: '/src/assets/images/role_seer_1798693568369.jpg',
    accentClass: 'text-[#7DD3FC]',
  },
  knight: {
    label: '騎士',
    shortLabel: '騎',
    faction: 'village',
    factionLabel: '村人陣営',
    description: '毎夜自分以外の1人を襲撃から護衛する。',
    imagePath: '/src/assets/images/role_knight_1798693568871.jpg',
    accentClass: 'text-[#DFC48C]',
  },
  hunter: {
    label: 'ハンター',
    shortLabel: '猟',
    faction: 'village',
    factionLabel: '村人陣営',
    description: '追放または襲撃で倒れた瞬間、生存者から1人を道連れにする。',
    imagePath: '/src/assets/images/role_knight_1798693568871.jpg',
    accentClass: 'text-[#FBBF24]',
  },
  mason: {
    label: '共有者',
    shortLabel: '共',
    faction: 'village',
    factionLabel: '村人陣営',
    description: 'もう1人の共有者が誰かを最初から知っている確実な村人ペア。',
    imagePath: '/src/assets/images/role_villager_1798693569705.jpg',
    accentClass: 'text-[#86EFAC]',
  },
  fox: {
    label: '妖狐',
    shortLabel: '狐',
    faction: 'fox',
    factionLabel: '妖狐陣営',
    description: '人狼に襲撃されないが、占い師に占われると呪殺される。決着時に生存していれば単独勝利する第三陣営。',
    imagePath: '/src/assets/images/role_seer_1798693568369.jpg',
    accentClass: 'text-[#C084FC]',
  },
  villager: {
    label: '村人',
    shortLabel: '村',
    faction: 'village',
    factionLabel: '村人陣営',
    description: '特別な能力はないが、発言と投票の推理で人狼を追放する。',
    imagePath: '/src/assets/images/role_villager_1798693569705.jpg',
    accentClass: 'text-[#DFC48C]',
  },
};

export interface VillagePreset {
  id: VillagePresetId;
  label: string;
  shortLabel: string;
  playerCount: number;
  tag: string;
  description: string;
  summary: string;
  roles: RoleId[];
}

export const ROLE_DECK_6: RoleId[] = [
  'werewolf',
  'madman',
  'seer',
  'knight',
  'villager',
  'villager',
];

export const VILLAGE_PRESETS: Record<VillagePresetId, VillagePreset> = {
  standard6: {
    id: 'standard6',
    label: '6人 基本',
    shortLabel: '6人・基本',
    playerCount: 6,
    tag: '短時間',
    description: '少人数でテンポよく進む入門構成。',
    summary: '人狼1 · 狂人1 · 占い師1 · 騎士1 · 村人2',
    roles: ROLE_DECK_6,
  },
  fox6: {
    id: 'fox6',
    label: '6人 妖狐',
    shortLabel: '6人・妖狐',
    playerCount: 6,
    tag: '第三陣営',
    description: '少人数でも第三陣営の妖狐が絡む波乱構成。',
    summary: '人狼1 · 狂人1 · 占い師1 · 霊媒師1 · 妖狐1 · 村人1',
    roles: ['werewolf', 'madman', 'seer', 'medium', 'fox', 'villager'],
  },
  all8: {
    id: 'all8',
    label: '8人 均衡',
    shortLabel: '8人・均衡',
    playerCount: 8,
    tag: 'バランス',
    description: '霊媒師とハンター入りで中盤の読み合いが熱い構成。',
    summary: '人狼2 · 狂人1 · 占い師1 · 霊媒師1 · 騎士1 · ハンター1 · 村人1',
    roles: ['werewolf', 'werewolf', 'madman', 'seer', 'medium', 'knight', 'hunter', 'villager'],
  },
  std9: {
    id: 'std9',
    label: '9人 スタンダード',
    shortLabel: '9人・定番',
    playerCount: 9,
    tag: '定番',
    description: '人狼ジャッジメントでも定番の王道9人村。真偽勝負が際立つ構成。',
    summary: '人狼2 · 狂人1 · 占い師1 · 霊媒師1 · 騎士1 · 村人3',
    roles: ['werewolf', 'werewolf', 'madman', 'seer', 'medium', 'knight', 'villager', 'villager', 'villager'],
  },
  full9: {
    id: 'full9',
    label: '9人 共有・妖狐',
    shortLabel: '9人・共有狐',
    playerCount: 9,
    tag: '特殊役職',
    description: '確定白の共有者ペアと妖狐が同居する読み合い重視の9人村。',
    summary: '人狼2 · 狂人1 · 占い師1 · 霊媒師1 · 騎士1 · 共有者2 · 妖狐1',
    roles: ['werewolf', 'werewolf', 'madman', 'seer', 'medium', 'knight', 'mason', 'mason', 'fox'],
  },
  fox10: {
    id: 'fox10',
    label: '10人 妖狐村',
    shortLabel: '10人・妖狐',
    playerCount: 10,
    tag: '人気',
    description: 'ハンターの道連れと妖狐の呪殺が勝敗を左右する中規模部屋。',
    summary: '人狼2 · 狂人1 · 占い師1 · 霊媒師1 · 騎士1 · ハンター1 · 妖狐1 · 村人2',
    roles: ['werewolf', 'werewolf', 'madman', 'seer', 'medium', 'knight', 'hunter', 'fox', 'villager', 'villager'],
  },
  std12: {
    id: 'std12',
    label: '12人 スタンダード',
    shortLabel: '12人・定番',
    playerCount: 12,
    tag: '王道',
    description: '人狼3陣営の本格的な12人村。長期戦のライン考察と票読みが楽しめます。',
    summary: '人狼3 · 狂人1 · 占い師1 · 霊媒師1 · 騎士1 · 村人5',
    roles: [
      'werewolf', 'werewolf', 'werewolf',
      'madman', 'seer', 'medium', 'knight',
      'villager', 'villager', 'villager', 'villager', 'villager',
    ],
  },
  fox12: {
    id: 'fox12',
    label: '12人 共有・妖狐',
    shortLabel: '12人・豪華',
    playerCount: 12,
    tag: 'フル配役',
    description: '人狼3・共有者2・ハンター・妖狐が揃う最大規模の総力戦ルーム。',
    summary: '人狼3 · 狂人1 · 占い師1 · 霊媒師1 · 騎士1 · 共有者2 · ハンター1 · 妖狐1 · 村人1',
    roles: [
      'werewolf', 'werewolf', 'werewolf',
      'madman', 'seer', 'medium', 'knight',
      'mason', 'mason', 'hunter', 'fox', 'villager',
    ],
  },
};

export const VILLAGE_PRESET_LIST: VillagePreset[] = [
  VILLAGE_PRESETS.std12,
  VILLAGE_PRESETS.fox12,
  VILLAGE_PRESETS.fox10,
  VILLAGE_PRESETS.std9,
  VILLAGE_PRESETS.full9,
  VILLAGE_PRESETS.all8,
  VILLAGE_PRESETS.standard6,
  VILLAGE_PRESETS.fox6,
];

export function summarizeRoleDeck(roles: RoleId[]): string {
  const counts = new Map<RoleId, number>();
  for (const r of roles) {
    counts.set(r, (counts.get(r) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([role, count]) => `${ROLE_META[role].label}${count}`)
    .join(' · ');
}

export const CURATED_CLOUDFLARE_MODELS: ModelOption[] = [
  {
    id: '@cf/meta/llama-3.1-8b-instruct-fast',
    label: 'Llama 3.1 8B Fast',
    provider: 'cloudflare',
    note: '高速・疎通確認済み',
    freeTier: true,
  },
  {
    id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    label: 'Llama 3.3 70B Fast',
    provider: 'cloudflare',
    note: '高推論・会話向き',
    freeTier: true,
  },
  {
    id: '@cf/mistralai/mistral-small-3.1-24b-instruct',
    label: 'Mistral Small 3.1 24B',
    provider: 'cloudflare',
    note: 'バランス型・疎通確認済み',
    freeTier: true,
  },
  {
    id: '@cf/meta/llama-4-scout-17b-16e-instruct',
    label: 'Llama 4 Scout 17B',
    provider: 'cloudflare',
    note: 'MoE高速モデル',
    freeTier: true,
  },
];

export const CURATED_OPENROUTER_MODELS: ModelOption[] = [
  {
    id: 'particle-ai/particle-1:free',
    label: 'Particle 1 Free',
    provider: 'openrouter',
    note: '無料・高速応答',
    freeTier: true,
  },
  {
    id: 'openrouter/free',
    label: 'OpenRouter Free Router',
    provider: 'openrouter',
    note: '無料モデルを自動選択',
    freeTier: true,
  },
  {
    id: 'liquid/lfm-3-1.7b:free',
    label: 'LFM 3 1.7B Free',
    provider: 'openrouter',
    note: '無料・軽量高速',
    freeTier: true,
  },
  {
    id: 'z-ai/glm-5.3:free',
    label: 'GLM 5.3 Free',
    provider: 'openrouter',
    note: '無料・多言語対応',
    freeTier: true,
  },
  {
    id: 'nvidia/nemotron-3.5-lightning:free',
    label: 'Nemotron 3.5 Lightning',
    provider: 'openrouter',
    note: '無料・高速推論',
    freeTier: true,
  },
  {
    id: 'recursive/flint-v1.1:free',
    label: 'Flint v1.1 Free',
    provider: 'openrouter',
    note: '無料・日本語対応',
    freeTier: true,
  },
];

export const CURATED_NVIDIA_MODELS: ModelOption[] = [
  {
    id: 'nvidia/nemotron-3-ultra-550b-a55b',
    label: 'Nemotron 3 Ultra 550B',
    provider: 'nvidia',
    note: '旗艦・疎通確認済み (2.7s)',
    freeTier: true,
  },
  {
    id: 'qwen/qwen4-35b-a3b',
    label: 'Qwen 4 35B A3B',
    provider: 'nvidia',
    note: '最速・疎通確認済み (2.0s)',
    freeTier: true,
  },
  {
    id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
    label: 'Nemotron 3 Nano Omni',
    provider: 'nvidia',
    note: '推論型・疎通確認済み (2.4s)',
    freeTier: true,
  },
  {
    id: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    label: 'Nemotron 3.5 Super 120B',
    provider: 'nvidia',
    note: '高推論・疎通確認済み (3.4s)',
    freeTier: true,
  },
  {
    id: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    label: 'Nemotron 3.5 Lightning 30B',
    provider: 'nvidia',
    note: '高速・疎通確認済み (5.0s)',
    freeTier: true,
  },
];

export const CURATED_GOOGLE_MODELS: ModelOption[] = [
  {
    id: 'gemma-4-31b-it',
    label: 'Gemma 4 31B',
    provider: 'google',
    note: 'AI Studio 無料枠・高推論',
    freeTier: true,
  },
  {
    id: 'gemma-4-26b-a4b-it',
    label: 'Gemma 4 26B A4B',
    provider: 'google',
    note: 'AI Studio 無料枠・高速MoE',
    freeTier: true,
  },
];

export function getActiveProvidersFromStatus(status?: ProviderStatus): ProviderId[] {
  if (!status) return [...ALL_PROVIDER_ORDER];
  const configured: ProviderId[] = [];
  if (status.cloudflareConfigured) configured.push('cloudflare');
  if (status.openrouterConfigured) configured.push('openrouter');
  if (status.nvidiaConfigured) configured.push('nvidia');
  if (status.googleConfigured) configured.push('google');
  return configured.length > 0 ? configured : [...ALL_PROVIDER_ORDER];
}

export function buildDefaultSeats(
  mode: MatchMode,
  cfModels: ModelOption[] = CURATED_CLOUDFLARE_MODELS,
  orModels: ModelOption[] = CURATED_OPENROUTER_MODELS,
  nvModels: ModelOption[] = CURATED_NVIDIA_MODELS,
  googleModels: ModelOption[] = CURATED_GOOGLE_MODELS,
  seatCount: number = 6,
  status?: ProviderStatus,
  modelCounts?: Record<string, number>
): SeatConfig[] {
  const safeCount = Math.max(6, Math.min(SEAT_PERSONAS.length, Math.round(seatCount)));
  const pools: Record<ProviderId, ModelOption[]> = {
    cloudflare: cfModels.length > 0 ? cfModels : CURATED_CLOUDFLARE_MODELS,
    openrouter: orModels.length > 0 ? orModels : CURATED_OPENROUTER_MODELS,
    nvidia: nvModels.length > 0 ? nvModels : CURATED_NVIDIA_MODELS,
    google: googleModels.length > 0 ? googleModels : CURATED_GOOGLE_MODELS,
  };

  const activeOrder =
    mode === 'all_versus'
      ? getActiveProvidersFromStatus(status)
      : mode === 'tri_versus'
        ? (['cloudflare', 'openrouter', 'nvidia'] as ProviderId[])
        : mode === 'versus'
          ? (['cloudflare', 'openrouter'] as ProviderId[])
          : mode === 'cloudflare_only'
            ? (['cloudflare'] as ProviderId[])
            : mode === 'openrouter_only'
              ? (['openrouter'] as ProviderId[])
              : mode === 'nvidia_only'
                ? (['nvidia'] as ProviderId[])
                : (['google'] as ProviderId[]);

  if (modelCounts) {
    const candidates: Array<{
      provider: ProviderId;
      model: ModelOption;
      key: string;
      family: ModelFamilyId;
    }> = [];
    const seen = new Set<string>();
    for (const provider of activeOrder) {
      for (const model of pools[provider]) {
        const key = `${provider}::${model.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        candidates.push({
          provider,
          model,
          key,
          family: getModelFamily(model.id, model.label),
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
    const localPickCount: Record<string, number> = {};

    return SEAT_PERSONAS.slice(0, safeCount).map((persona, seatIndex) => {
      const getCount = (key: string) => (modelCounts[key] ?? 0) + (localPickCount[key] ?? 0);
      const chooseFrom = (list: typeof candidates) => {
        let best = list[0];
        for (let i = 1; i < list.length; i += 1) {
          const cur = list[i];
          const bestProv = usedProviderCount[best.provider];
          const curProv = usedProviderCount[cur.provider];
          if (curProv !== bestProv) {
            if (curProv < bestProv) best = cur;
            continue;
          }
          const bestCount = getCount(best.key);
          const curCount = getCount(cur.key);
          if (curCount !== bestCount) {
            if (curCount < bestCount) best = cur;
            continue;
          }
          const bestFamUsed = usedFamilies.has(best.family) ? 1 : 0;
          const curFamUsed = usedFamilies.has(cur.family) ? 1 : 0;
          if (curFamUsed !== bestFamUsed) {
            if (curFamUsed < bestFamUsed) best = cur;
          }
        }
        return best;
      };

      const unused = candidates.filter((c) => !usedModelIds.has(c.model.id));
      const picked = unused.length > 0 ? chooseFrom(unused) : chooseFrom(candidates);

      usedModelIds.add(picked.model.id);
      usedFamilies.add(picked.family);
      usedProviderCount[picked.provider] += 1;
      localPickCount[picked.key] = (localPickCount[picked.key] ?? 0) + 1;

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

  const usedCount: Record<ProviderId, number> = {
    cloudflare: 0,
    openrouter: 0,
    nvidia: 0,
    google: 0,
  };
  const usedModelIds = new Set<string>();
  const usedFamilies = new Set<ModelFamilyId>();

  const pickDiverseModel = (pool: ModelOption[], fallbackIndex: number): ModelOption => {
    // 1st pass: unused model AND unused model family (maximizes true model diversity)
    const freshFamily = pool.find(
      (m) => !usedModelIds.has(m.id) && !usedFamilies.has(getModelFamily(m.id, m.label))
    );
    if (freshFamily) return freshFamily;
    // 2nd pass: any unused model in this gateway pool
    const freshModel = pool.find((m) => !usedModelIds.has(m.id));
    if (freshModel) return freshModel;
    // 3rd pass: cycle deterministically
    return pool[fallbackIndex % pool.length];
  };

  return SEAT_PERSONAS.slice(0, safeCount).map((persona, seatIndex) => {
    const provider = activeOrder[seatIndex % activeOrder.length];
    const poolIndex = usedCount[provider];
    usedCount[provider] += 1;

    const pool = pools[provider];
    const picked = pickDiverseModel(pool, poolIndex);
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

export function isValidFreeModelId(provider: ProviderId, modelId: string): boolean {
  if (!modelId || modelId.length > 120) return false;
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

export const PHASE_LABELS: Record<string, string> = {
  ROLE_REVEAL: '配役確認',
  DAY_MORNING: '朝・状況報告',
  DAY_DISCUSSION: '昼・議論',
  DAY_VOTE: '昼・投票',
  DAY_EXILE: '追放結果',
  NIGHT_SEER: '夜・占い',
  NIGHT_KNIGHT: '夜・護衛',
  NIGHT_WEREWOLF: '夜・襲撃',
  NIGHT_RESOLVE: '夜明け判定',
  GAME_OVER: '終局',
};
