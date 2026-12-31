import { MODEL_FAMILY_META, ROLE_META, getModelFamily } from './models';
import type {
  FactionId,
  MatchArchiveEntry,
  MatchMode,
  ModelFamilyId,
  ProviderId,
  RoleId,
  VillagePresetId,
} from './types';

export const ROLE_ORDER: RoleId[] = [
  'werewolf',
  'madman',
  'seer',
  'medium',
  'knight',
  'hunter',
  'mason',
  'fox',
  'villager',
];

export interface ModelRoleCell {
  games: number;
  wins: number;
}

export interface ModelRankingRow {
  modelId: string;
  modelLabel: string;
  provider: ProviderId;
  games: number;
  wins: number;
  winRate: number;
  survived: number;
  survivalRate: number;
  villageGames: number;
  villageWins: number;
  wolfGames: number;
  wolfWins: number;
  foxGames: number;
  foxWins: number;
  exiled: number;
  attacked: number;
  roleBreakdown: Record<RoleId, ModelRoleCell>;
}

export interface ProviderSummary {
  provider: ProviderId;
  seatsPlayed: number;
  wins: number;
  winRate: number;
}

export interface ModelFamilySummary {
  family: ModelFamilyId;
  label: string;
  barColor: string;
  textClass: string;
  seatsPlayed: number;
  wins: number;
  winRate: number;
  modelCount: number;
}

export interface RoleStatRow {
  role: RoleId;
  label: string;
  faction: FactionId;
  games: number;
  wins: number;
  winRate: number;
  survived: number;
  survivalRate: number;
  exiled: number;
  attacked: number;
}

export interface DayDistributionBucket {
  day: number;
  label: string;
  villageWins: number;
  werewolfWins: number;
  foxWins: number;
  total: number;
}

export interface DeathCauseSummary {
  exiled: number;
  attacked: number;
  cursed: number;
  shot: number;
  survived: number;
  totalSeats: number;
}

export interface RecentMatchItem {
  id: string;
  endedAt: number;
  winner: FactionId;
  winReason: string;
  matchMode: MatchMode;
  villagePreset?: VillagePresetId;
  totalDays: number;
  skippedTurns: number;
  logCount: number;
  survivors: number;
  totalPlayers: number;
  modelFamilies: ModelFamilyId[];
  players: Array<{
    name: string;
    provider: ProviderId;
    modelLabel: string;
    role: RoleId;
    alive: boolean;
  }>;
}

export interface ChampionshipSummary {
  totalLiveMatches: number;
  totalSeatsPlayed: number;
  villageWins: number;
  werewolfWins: number;
  foxWins: number;
  villageWinRate: number;
  werewolfWinRate: number;
  foxWinRate: number;
  avgDays: number;
  minDays: number;
  maxDays: number;
  causeOfDeath: DeathCauseSummary;
  dayDistribution: DayDistributionBucket[];
  roleStats: RoleStatRow[];
  modelStats: ModelRankingRow[];
  familyStats: ModelFamilySummary[];
  providerStats: Record<ProviderId, ProviderSummary>;
  recentMatches: RecentMatchItem[];
}

function pct(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 1000) / 10 : 0;
}

function emptyRoleBreakdown(): Record<RoleId, ModelRoleCell> {
  return {
    werewolf: { games: 0, wins: 0 },
    madman: { games: 0, wins: 0 },
    seer: { games: 0, wins: 0 },
    medium: { games: 0, wins: 0 },
    knight: { games: 0, wins: 0 },
    hunter: { games: 0, wins: 0 },
    mason: { games: 0, wins: 0 },
    fox: { games: 0, wins: 0 },
    villager: { games: 0, wins: 0 },
  };
}

function makeRoleStat(role: RoleId): RoleStatRow {
  return {
    role,
    label: ROLE_META[role].label,
    faction: ROLE_META[role].faction,
    games: 0,
    wins: 0,
    winRate: 0,
    survived: 0,
    survivalRate: 0,
    exiled: 0,
    attacked: 0,
  };
}

export function computeModelRankings(archive: MatchArchiveEntry[]): ChampionshipSummary {
  const liveMatches = archive
    .filter((entry) => entry.source === 'live')
    .sort((a, b) => b.endedAt - a.endedAt);

  const modelMap = new Map<string, ModelRankingRow>();
  const dayMap = new Map<number, DayDistributionBucket>();

  const roleTotals: Record<RoleId, RoleStatRow> = {
    werewolf: makeRoleStat('werewolf'),
    madman: makeRoleStat('madman'),
    seer: makeRoleStat('seer'),
    medium: makeRoleStat('medium'),
    knight: makeRoleStat('knight'),
    hunter: makeRoleStat('hunter'),
    mason: makeRoleStat('mason'),
    fox: makeRoleStat('fox'),
    villager: makeRoleStat('villager'),
  };

  const providerTotals: Record<ProviderId, { seatsPlayed: number; wins: number }> = {
    cloudflare: { seatsPlayed: 0, wins: 0 },
    openrouter: { seatsPlayed: 0, wins: 0 },
    nvidia: { seatsPlayed: 0, wins: 0 },
    google: { seatsPlayed: 0, wins: 0 },
  };
  const familyTotals = new Map<
    ModelFamilyId,
    { seatsPlayed: number; wins: number; models: Set<string> }
  >();

  let villageWins = 0;
  let werewolfWins = 0;
  let foxWins = 0;
  let totalDaysSum = 0;
  let minDays = Infinity;
  let maxDays = 0;
  let totalSeatsPlayed = 0;
  let exiledTotal = 0;
  let attackedTotal = 0;
  let cursedTotal = 0;
  let shotTotal = 0;
  let survivedTotal = 0;

  const recentMatches: RecentMatchItem[] = [];

  for (const match of liveMatches) {
    if (match.winner === 'village') villageWins += 1;
    else if (match.winner === 'fox') foxWins += 1;
    else werewolfWins += 1;

    const days = Math.max(1, Math.round(match.totalDays || 1));
    totalDaysSum += days;
    if (days < minDays) minDays = days;
    if (days > maxDays) maxDays = days;

    let bucket = dayMap.get(days);
    if (!bucket) {
      bucket = { day: days, label: `${days}日`, villageWins: 0, werewolfWins: 0, foxWins: 0, total: 0 };
      dayMap.set(days, bucket);
    }
    bucket.total += 1;
    if (match.winner === 'village') bucket.villageWins += 1;
    else if (match.winner === 'fox') bucket.foxWins += 1;
    else bucket.werewolfWins += 1;

    let survivors = 0;

    for (const player of match.players) {
      totalSeatsPlayed += 1;

      const key = `${player.provider}:${player.modelId}`;
      let row = modelMap.get(key);
      if (!row) {
        row = {
          modelId: player.modelId,
          modelLabel: player.modelLabel,
          provider: player.provider,
          games: 0,
          wins: 0,
          winRate: 0,
          survived: 0,
          survivalRate: 0,
          villageGames: 0,
          villageWins: 0,
          wolfGames: 0,
          wolfWins: 0,
          foxGames: 0,
          foxWins: 0,
          exiled: 0,
          attacked: 0,
          roleBreakdown: emptyRoleBreakdown(),
        };
        modelMap.set(key, row);
      }

      const roleFaction = ROLE_META[player.role].faction;
      const didWin = roleFaction === match.winner;
      const roleRow = roleTotals[player.role];

      row.games += 1;
      row.roleBreakdown[player.role].games += 1;
      roleRow.games += 1;
      providerTotals[player.provider].seatsPlayed += 1;

      const familyId = getModelFamily(player.modelId, player.modelLabel);
      let fam = familyTotals.get(familyId);
      if (!fam) {
        fam = { seatsPlayed: 0, wins: 0, models: new Set() };
        familyTotals.set(familyId, fam);
      }
      fam.seatsPlayed += 1;
      fam.models.add(player.modelId);

      if (didWin) {
        row.wins += 1;
        row.roleBreakdown[player.role].wins += 1;
        roleRow.wins += 1;
        providerTotals[player.provider].wins += 1;
        fam.wins += 1;
      }

      if (player.alive) {
        row.survived += 1;
        roleRow.survived += 1;
        survivedTotal += 1;
        survivors += 1;
      } else if (player.deathCause === 'exiled') {
        row.exiled += 1;
        roleRow.exiled += 1;
        exiledTotal += 1;
      } else if (player.deathCause === 'attacked') {
        row.attacked += 1;
        roleRow.attacked += 1;
        attackedTotal += 1;
      } else if (player.deathCause === 'cursed') {
        cursedTotal += 1;
      } else if (player.deathCause === 'shot') {
        shotTotal += 1;
      }

      if (roleFaction === 'village') {
        row.villageGames += 1;
        if (didWin) row.villageWins += 1;
      } else if (roleFaction === 'fox') {
        row.foxGames += 1;
        if (didWin) row.foxWins += 1;
      } else {
        row.wolfGames += 1;
        if (didWin) row.wolfWins += 1;
      }
    }

    const matchFamilies = Array.from(
      new Set(match.players.map((p) => getModelFamily(p.modelId, p.modelLabel)))
    );

    recentMatches.push({
      id: match.id,
      endedAt: match.endedAt,
      winner: match.winner,
      winReason: match.winReason,
      matchMode: match.matchMode,
      villagePreset: match.villagePreset,
      totalDays: days,
      skippedTurns: match.skippedTurns ?? 0,
      logCount: Array.isArray(match.logs) ? match.logs.length : 0,
      survivors,
      totalPlayers: match.players.length,
      modelFamilies: matchFamilies,
      players: match.players.map((p) => ({
        name: p.name,
        provider: p.provider,
        modelLabel: p.modelLabel,
        role: p.role,
        alive: p.alive,
      })),
    });
  }

  const modelStats = Array.from(modelMap.values())
    .map((row) => ({
      ...row,
      winRate: pct(row.wins, row.games),
      survivalRate: pct(row.survived, row.games),
    }))
    .sort((a, b) => {
      if (b.winRate !== a.winRate) return b.winRate - a.winRate;
      if (b.wins !== a.wins) return b.wins - a.wins;
      if (b.games !== a.games) return b.games - a.games;
      return b.survivalRate - a.survivalRate;
    });

  const roleStats = ROLE_ORDER.map((role) => {
    const r = roleTotals[role];
    return {
      ...r,
      winRate: pct(r.wins, r.games),
      survivalRate: pct(r.survived, r.games),
    };
  }).filter((r) => r.games > 0 || ['werewolf', 'madman', 'seer', 'medium', 'knight', 'hunter', 'mason', 'fox', 'villager'].includes(r.role));

  const dayDistribution = Array.from(dayMap.values()).sort((a, b) => a.day - b.day);

  const makeProviderSummary = (provider: ProviderId): ProviderSummary => {
    const t = providerTotals[provider];
    return {
      provider,
      seatsPlayed: t.seatsPlayed,
      wins: t.wins,
      winRate: pct(t.wins, t.seatsPlayed),
    };
  };

  const familyStats: ModelFamilySummary[] = Array.from(familyTotals.entries())
    .map(([family, stats]) => ({
      family,
      label: MODEL_FAMILY_META[family].label,
      barColor: MODEL_FAMILY_META[family].barColor,
      textClass: MODEL_FAMILY_META[family].textClass,
      seatsPlayed: stats.seatsPlayed,
      wins: stats.wins,
      winRate: pct(stats.wins, stats.seatsPlayed),
      modelCount: stats.models.size,
    }))
    .sort((a, b) => {
      if (b.winRate !== a.winRate) return b.winRate - a.winRate;
      if (b.wins !== a.wins) return b.wins - a.wins;
      return b.seatsPlayed - a.seatsPlayed;
    });

  return {
    totalLiveMatches: liveMatches.length,
    totalSeatsPlayed,
    villageWins,
    werewolfWins,
    foxWins,
    villageWinRate: pct(villageWins, liveMatches.length),
    werewolfWinRate: pct(werewolfWins, liveMatches.length),
    foxWinRate: pct(foxWins, liveMatches.length),
    avgDays: liveMatches.length > 0 ? Math.round((totalDaysSum / liveMatches.length) * 10) / 10 : 0,
    minDays: liveMatches.length > 0 ? minDays : 0,
    maxDays: liveMatches.length > 0 ? maxDays : 0,
    causeOfDeath: {
      exiled: exiledTotal,
      attacked: attackedTotal,
      cursed: cursedTotal,
      shot: shotTotal,
      survived: survivedTotal,
      totalSeats: totalSeatsPlayed,
    },
    dayDistribution,
    roleStats,
    modelStats,
    familyStats,
    providerStats: {
      cloudflare: makeProviderSummary('cloudflare'),
      openrouter: makeProviderSummary('openrouter'),
      nvidia: makeProviderSummary('nvidia'),
      google: makeProviderSummary('google'),
    },
    recentMatches,
  };
}
