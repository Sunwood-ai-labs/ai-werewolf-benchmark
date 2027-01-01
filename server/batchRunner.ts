import path from 'node:path';
import type {
  BatchEventEntry,
  BatchEventLevel,
  BatchJobSnapshot,
  BatchMatchProgress,
  BatchSimulationConfig,
} from '../src/game/batchTypes.ts';
import {
  buildBatchSeats,
  estimateBatchEtaMs,
  resolveAvailableProviders,
  resolveBatchPresetForMatch,
} from '../src/game/batchHelpers.ts';
import {
  isValidCheckpointState,
  planResumeSnapshot,
  type MatchCheckpointPayload,
  type SavedMatchFileInfo,
} from './batchResume.ts';
import { buildMatchArchiveEntry } from '../src/game/archive.ts';
import { PHASE_LABELS, PROVIDER_META, ROLE_META, VILLAGE_PRESETS } from '../src/game/models.ts';
import {
  appendLog,
  buildSystemPrompt,
  buildUserPrompt,
  checkWinCondition,
  createInitialGameState,
  createMediumCheck,
  getAlivePlayers,
  getFactionLabel,
  getValidNightTargets,
  getValidVoteTargets,
  nextNightPhase,
  resolveNightActions,
  tallyVotes,
} from '../src/game/rules.ts';
import type {
  AiTurnParsed,
  GameState,
  MatchArchiveEntry,
  ModelOption,
  PlayerState,
  ProviderHealthMap,
  ProviderId,
  ProviderStatus,
} from '../src/game/types.ts';

export interface BatchRunnerDeps {
  callTurn: (params: {
    provider: ProviderId;
    modelId: string;
    systemPrompt: string;
    userPrompt: string;
    validTargetIds: string[];
    requiresTarget: boolean;
  }) => Promise<{ ok: true; result: AiTurnParsed } | { ok: false; message: string; rateLimited?: boolean; dailyLimit?: boolean }>;
  getModels: () => Promise<Record<ProviderId, ModelOption[]>>;
  getProviderStatus: () => ProviderStatus;
  getProviderHealth: () => ProviderHealthMap;
  saveMatchFile: (entry: MatchArchiveEntry) => string | { filePath: string; sizeBytes?: number; logCount?: number };
  saveBatchSummary?: (snapshot: BatchJobSnapshot) => string; // returns filename or path
  saveMatchCheckpoint?: (matchId: string, payload: MatchCheckpointPayload) => void;
  loadMatchCheckpoint?: (matchId: string) => MatchCheckpointPayload | null;
  deleteMatchCheckpoint?: (matchId: string) => void;
  findSavedMatchFile?: (matchId: string) => SavedMatchFileInfo | null;
  getModelPlayCounts?: () => Record<string, number>;
}

const MAX_RECENT_EVENTS = 120;
const MAX_MATCH_EVENTS = 8;
const MAX_SIM_DAYS = 10;

class BatchAbortError extends Error {
  constructor() {
    super('Simulation cancelled');
    this.name = 'BatchAbortError';
  }
}

function summarizeSnippet(text: string, maxLen = 64): string {
  const s = text.replace(/\s+/g, ' ').trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, maxLen - 1)}…`;
}

export class BatchSimulationManager {
  private currentJob: BatchJobSnapshot | null = null;
  private abortController: AbortController | null = null;
  private nextEventId = 1;
  private activeSaveSummary: ((snapshot: BatchJobSnapshot) => string) | null = null;
  private activeSaveCheckpoint: ((matchId: string, payload: MatchCheckpointPayload) => void) | null = null;
  private activeDeleteCheckpoint: ((matchId: string) => void) | null = null;
  private activeReservedCounts: Record<string, number> = {};
  private lastPersistAt = 0;

  public restoreSnapshot(snapshot: BatchJobSnapshot | null): void {
    if (!snapshot || typeof snapshot !== 'object' || !snapshot.jobId) return;
    if (snapshot.status === 'running') {
      const now = Date.now();
      const restoredMatches = (snapshot.matches ?? []).map((m) =>
        m.status === 'running' || m.status === 'queued'
          ? {
              ...m,
              status: 'cancelled' as const,
              endedAt: m.endedAt ?? now,
              lastEvent: 'サーバー再起動のため中断されました',
            }
          : m
      );
      this.currentJob = {
        ...snapshot,
        status: 'cancelled',
        endedAt: snapshot.endedAt ?? now,
        etaMs: null,
        matches: restoredMatches,
        warningMessage:
          snapshot.warningMessage ??
          'サーバー再起動により前回の実行が中断されました（完了済みの対戦JSONは保持されています）。',
      };
      this.recomputeCounters();
    } else {
      this.currentJob = snapshot;
    }
    const maxId = this.currentJob.recentEvents.reduce((acc, ev) => Math.max(acc, ev.id || 0), 0);
    this.nextEventId = maxId + 1;
  }

  public getSnapshot(): BatchJobSnapshot | null {
    if (!this.currentJob) return null;
    const snap = this.currentJob;
    return {
      ...snap,
      wins: { ...snap.wins },
      etaMs: estimateBatchEtaMs(snap),
      matches: snap.matches.map((m) => ({
        ...m,
        recentEvents: m.recentEvents ? m.recentEvents.map((ev) => ({ ...ev })) : [],
        playersSummary: m.playersSummary.map((p) => ({ ...p })),
      })),
      recentEvents: snap.recentEvents.map((e) => ({ ...e })),
    };
  }

  private persistSummary(): void {
    if (!this.currentJob || !this.activeSaveSummary) return;
    try {
      const snap = this.getSnapshot();
      if (!snap) return;
      const saved = this.activeSaveSummary(snap);
      if (saved) {
        this.currentJob.summaryFileName = path.basename(saved);
      }
      this.lastPersistAt = Date.now();
    } catch {
      // Non-fatal summary write error
    }
  }

  private persistSummaryIfDue(): void {
    if (!this.currentJob || !this.activeSaveSummary) return;
    if (Date.now() - this.lastPersistAt >= 10_000) {
      this.persistSummary();
    }
  }

  public isRunning(): boolean {
    return this.currentJob?.status === 'running';
  }

  public cancel(): { ok: boolean; snapshot: BatchJobSnapshot | null } {
    if (!this.currentJob || this.currentJob.status !== 'running') {
      return { ok: false, snapshot: this.getSnapshot() };
    }
    this.currentJob.cancelRequested = true;
    this.abortController?.abort();
    const now = Date.now();
    for (const m of this.currentJob.matches) {
      if (m.status === 'queued') {
        m.status = 'cancelled';
        m.endedAt = now;
        m.lastEvent = '開始前に中断されました';
        this.activeDeleteCheckpoint?.(m.matchId);
      } else if (m.status === 'running') {
        m.lastEvent = '停止処理中（応答完了待ち）…';
      }
    }
    this.recomputeCounters();
    this.pushEvent(null, null, 'warn', 'ユーザー操作により停止リクエストを受け付けました（進行中の応答が完了次第停止します）…');
    this.persistSummary();
    return { ok: true, snapshot: this.getSnapshot() };
  }

  public async start(
    config: BatchSimulationConfig,
    deps: BatchRunnerDeps
  ): Promise<{ ok: true; snapshot: BatchJobSnapshot } | { ok: false; status: number; message: string }> {
    if (this.isRunning()) {
      return {
        ok: false,
        status: 409,
        message: 'すでに別のシミュレーションが実行中です。完了またはキャンセル後に開始してください。',
      };
    }

    const status = deps.getProviderStatus();
    const health = deps.getProviderHealth();
    const providerSelection = resolveAvailableProviders(
      config.matchMode,
      status,
      health,
      config.avoidDailyLimited
    );

    if (providerSelection.providers.length === 0) {
      if (providerSelection.skippedDailyLimited.length > 0) {
        const names = providerSelection.skippedDailyLimited
          .map((p) => PROVIDER_META[p].label)
          .join('・');
        return {
          ok: false,
          status: 400,
          message: `選択中の窓口（${names}）は現在日次上限に達しています。別の窓口を選ぶか、「日次上限を自動で避ける」をオフにしてください。`,
        };
      }
      return {
        ok: false,
        status: 400,
        message: '選択中のモードで利用できるAPIキーが設定されていません。',
      };
    }

    let warningMessage: string | null = null;
    if (providerSelection.skippedDailyLimited.length > 0) {
      const skippedNames = providerSelection.skippedDailyLimited
        .map((p) => PROVIDER_META[p].label)
        .join('・');
      const activeNames = providerSelection.providers
        .map((p) => PROVIDER_META[p].label)
        .join('・');
      warningMessage = `日次上限の ${skippedNames} を自動で回避し、${activeNames} で実行します。`;
    }

    const now = Date.now();
    const jobId = `sim-${now}`;
    const pools = await deps.getModels();

    const matches: BatchMatchProgress[] = Array.from({ length: config.totalMatches }, (_, idx) => {
      const oneBased = idx + 1;
      const presetId = resolveBatchPresetForMatch(config.villagePreset, oneBased);
      const preset = VILLAGE_PRESETS[presetId];
      const matchId = `${jobId}-${oneBased}`;
      return {
        index: oneBased,
        matchId,
        slotLane: null,
        villagePreset: presetId,
        villageLabel: preset.shortLabel,
        status: 'queued',
        day: 1,
        phase: 'ROLE_REVEAL',
        phaseLabel: PHASE_LABELS.ROLE_REVEAL,
        discussionRound: 0,
        maxDiscussionRounds: config.maxDiscussionRounds,
        speakerCompleted: 0,
        speakerTotal: preset.playerCount,
        aliveCount: preset.playerCount,
        totalPlayers: preset.playerCount,
        activeActorName: null,
        activeModelLabel: null,
        activeProvider: null,
        lastEvent: '開始待ち',
        recentEvents: [],
        turnCalls: 0,
        skippedTurns: 0,
        errorCount: 0,
        totalDays: null,
        winner: null,
        winReason: null,
        savedFileName: null,
        savedFileSizeBytes: null,
        logCount: null,
        startedAt: null,
        endedAt: null,
        errorMessage: null,
        playersSummary: [],
      };
    });

    this.nextEventId = 1;
    this.activeSaveSummary = deps.saveBatchSummary ?? null;
    this.activeSaveCheckpoint = deps.saveMatchCheckpoint ?? null;
    this.activeDeleteCheckpoint = deps.deleteMatchCheckpoint ?? null;
    this.activeReservedCounts = {};
    this.abortController = new AbortController();
    this.currentJob = {
      jobId,
      status: 'running',
      config: { ...config },
      startedAt: now,
      endedAt: null,
      completedCount: 0,
      failedCount: 0,
      cancelledCount: 0,
      runningCount: 0,
      queuedCount: config.totalMatches,
      totalCalls: 0,
      totalSkips: 0,
      totalErrors: 0,
      savedCount: 0,
      summaryFileName: `${jobId}.json`,
      wins: { village: 0, werewolf: 0, fox: 0 },
      etaMs: null,
      matches,
      recentEvents: [],
      warningMessage,
      cancelRequested: false,
      resumeCount: 0,
      resumedAt: null,
    };

    this.pushEvent(
      null,
      null,
      'info',
      `${config.totalMatches}戦（${config.concurrency}並列）のシミュレーションを開始しました。窓口: ${providerSelection.providers.map((p) => PROVIDER_META[p].shortLabel).join(' / ')}`
    );
    if (warningMessage) {
      this.pushEvent(null, null, 'warn', warningMessage);
    }
    this.persistSummary();

    const signal = this.abortController.signal;
    void this.runPool(config, pools, providerSelection.providers, deps, signal);

    return { ok: true, snapshot: this.getSnapshot()! };
  }

  public async resume(
    snapshot: BatchJobSnapshot,
    deps: BatchRunnerDeps
  ): Promise<{ ok: true; snapshot: BatchJobSnapshot } | { ok: false; status: number; message: string }> {
    if (this.isRunning()) {
      return { ok: false, status: 409, message: 'すでに別のシミュレーションが実行中です。' };
    }

    const config = snapshot.config;
    const status = deps.getProviderStatus();
    const health = deps.getProviderHealth();
    const providerSelection = resolveAvailableProviders(
      config.matchMode,
      status,
      health,
      config.avoidDailyLimited
    );

    if (providerSelection.providers.length === 0) {
      this.restoreSnapshot(snapshot);
      return { ok: false, status: 400, message: '自動再開に利用できるAPIキーが設定されていません。' };
    }

    const savedByMatchId: Record<string, SavedMatchFileInfo> = {};
    if (deps.findSavedMatchFile) {
      for (const m of snapshot.matches) {
        if (m.status === 'running' || m.status === 'queued') {
          const found = deps.findSavedMatchFile(m.matchId);
          if (found) {
            savedByMatchId[m.matchId] = found;
          }
        }
      }
    }

    const plan = planResumeSnapshot(snapshot, savedByMatchId, Date.now());
    this.activeSaveSummary = deps.saveBatchSummary ?? null;
    this.activeSaveCheckpoint = deps.saveMatchCheckpoint ?? null;
    this.activeDeleteCheckpoint = deps.deleteMatchCheckpoint ?? null;
    this.activeReservedCounts = {};
    this.currentJob = plan.snapshot;
    const maxId = this.currentJob.recentEvents.reduce((acc, ev) => Math.max(acc, ev.id || 0), 0);
    this.nextEventId = maxId + 1;
    this.recomputeCounters();

    if (plan.alreadySavedIndices.length > 0) {
      for (const idx of plan.alreadySavedIndices) {
        const slot = this.currentJob.matches.find((m) => m.index === idx);
        if (slot) {
          this.activeDeleteCheckpoint?.(slot.matchId);
        }
      }
      this.pushEvent(
        null,
        null,
        'save',
        `再起動前に保存済みの対局を復元しました（#${plan.alreadySavedIndices.join(', #')}）。`
      );
    }

    if (plan.pendingIndices.length === 0) {
      this.currentJob.status = 'completed';
      this.currentJob.endedAt = Date.now();
      this.currentJob.etaMs = null;
      this.currentJob.warningMessage = null;
      this.pushEvent(null, null, 'win', 'すべての対局が再起動前に保存済みだったため完了として復元しました。');
      this.persistSummary();
      return { ok: true, snapshot: this.getSnapshot()! };
    }

    const pools = await deps.getModels();
    this.abortController = new AbortController();
    this.pushEvent(
      null,
      null,
      'warn',
      `サーバー再起動を検知したため、前回のシミュレーションを自動再開しました（再開 ${plan.resumeCount}回目 / 残り ${plan.pendingIndices.length}戦・${config.concurrency}並列）。`
    );
    this.persistSummary();

    const signal = this.abortController.signal;
    void this.runPool(config, pools, providerSelection.providers, deps, signal);

    return { ok: true, snapshot: this.getSnapshot()! };
  }

  private pushEvent(
    matchIndex: number | null,
    slotLane: number | null,
    level: BatchEventLevel,
    message: string
  ): void {
    if (!this.currentJob) return;
    const entry: BatchEventEntry = {
      id: this.nextEventId++,
      timestamp: Date.now(),
      matchIndex,
      slotLane,
      level,
      message,
    };
    this.currentJob.recentEvents.push(entry);
    if (this.currentJob.recentEvents.length > MAX_RECENT_EVENTS) {
      this.currentJob.recentEvents.splice(
        0,
        this.currentJob.recentEvents.length - MAX_RECENT_EVENTS
      );
    }
    this.persistSummaryIfDue();
  }

  private recomputeCounters(): void {
    if (!this.currentJob) return;
    let completed = 0;
    let failed = 0;
    let cancelled = 0;
    let running = 0;
    let queued = 0;
    let totalCalls = 0;
    let totalSkips = 0;
    let totalErrors = 0;
    let saved = 0;
    const wins = { village: 0, werewolf: 0, fox: 0 };

    for (const m of this.currentJob.matches) {
      if (m.status === 'completed') {
        completed += 1;
        if (m.winner === 'village') wins.village += 1;
        else if (m.winner === 'werewolf') wins.werewolf += 1;
        else if (m.winner === 'fox') wins.fox += 1;
      } else if (m.status === 'failed') failed += 1;
      else if (m.status === 'cancelled') cancelled += 1;
      else if (m.status === 'running') running += 1;
      else queued += 1;

      totalCalls += m.turnCalls;
      totalSkips += m.skippedTurns;
      totalErrors += m.errorCount;
      if (m.savedFileName) saved += 1;
    }

    this.currentJob.completedCount = completed;
    this.currentJob.failedCount = failed;
    this.currentJob.cancelledCount = cancelled;
    this.currentJob.runningCount = running;
    this.currentJob.queuedCount = queued;
    this.currentJob.totalCalls = totalCalls;
    this.currentJob.totalSkips = totalSkips;
    this.currentJob.totalErrors = totalErrors;
    this.currentJob.savedCount = saved;
    this.currentJob.wins = wins;
    if (this.currentJob.status === 'running') {
      this.persistSummaryIfDue();
    }
  }

  private syncMatchFromState(
    m: BatchMatchProgress,
    state: GameState,
    lastEvent?: string,
    eventLevel: BatchEventLevel = 'info'
  ): void {
    m.day = state.day;
    m.phase = state.phase;
    m.phaseLabel = PHASE_LABELS[state.phase] ?? state.phase;
    m.discussionRound = state.discussionRound;
    m.maxDiscussionRounds = state.maxDiscussionRounds;
    const aliveList = state.players.filter((p) => p.alive);
    m.aliveCount = aliveList.length;
    m.totalPlayers = state.players.length;
    if (state.phase === 'DAY_DISCUSSION' || state.phase === 'DAY_VOTE') {
      const spTotal = Math.max(1, aliveList.length);
      m.speakerTotal = spTotal;
      m.speakerCompleted = Math.max(0, Math.min(spTotal, spTotal - state.speakerQueue.length));
    } else if (state.phase === 'GAME_OVER') {
      m.speakerTotal = aliveList.length;
      m.speakerCompleted = aliveList.length;
    }
    m.skippedTurns = state.skippedTurns;
    const active = state.activeActorId
      ? state.players.find((p) => p.id === state.activeActorId) ?? null
      : null;
    m.activeActorName = active?.name ?? null;
    m.activeModelLabel = active?.modelLabel ?? null;
    m.activeProvider = active?.provider ?? null;
    m.playersSummary = state.players.map((p) => ({
      name: p.name,
      provider: p.provider,
      modelLabel: p.modelLabel,
      role: ROLE_META[p.role].label,
      alive: p.alive,
    }));
    if (lastEvent) {
      const summarized = summarizeSnippet(lastEvent, 80);
      m.lastEvent = summarized;
      if (!m.recentEvents) m.recentEvents = [];
      const prev = m.recentEvents[m.recentEvents.length - 1];
      if (!prev || prev.message !== summarized) {
        m.recentEvents.push({
          timestamp: Date.now(),
          level: eventLevel,
          message: summarized,
        });
        if (m.recentEvents.length > MAX_MATCH_EVENTS) {
          m.recentEvents.splice(0, m.recentEvents.length - MAX_MATCH_EVENTS);
        }
      }
    }
    if (state.phase !== 'GAME_OVER' && this.activeSaveCheckpoint) {
      try {
        this.activeSaveCheckpoint(state.matchId, {
          state,
          turnCalls: m.turnCalls,
          errorCount: m.errorCount,
          savedAt: Date.now(),
        });
      } catch {
        // Non-fatal checkpoint write error
      }
    }
  }

  private async runPool(
    config: BatchSimulationConfig,
    pools: Record<ProviderId, ModelOption[]>,
    initialProviders: ProviderId[],
    deps: BatchRunnerDeps,
    signal: AbortSignal
  ): Promise<void> {
    let cursor = 0;

    const worker = async (lane: number) => {
      while (true) {
        if (!this.currentJob) return;
        const idx = cursor++;
        if (idx >= this.currentJob.matches.length) return;
        const slot = this.currentJob.matches[idx];
        if (slot.status === 'completed' || slot.status === 'failed' || slot.status === 'cancelled') {
          continue;
        }

        if (signal.aborted) {
          slot.status = 'cancelled';
          slot.slotLane = lane;
          slot.endedAt = Date.now();
          slot.lastEvent = '開始前に中断されました';
          this.activeDeleteCheckpoint?.(slot.matchId);
          this.recomputeCounters();
          continue;
        }

        await this.runSingleMatch(slot, lane, config, pools, initialProviders, deps, signal);
      }
    };

    const lanes = Array.from({ length: config.concurrency }, (_, i) => worker(i + 1));
    await Promise.allSettled(lanes);

    if (!this.currentJob) return;
    this.recomputeCounters();
    this.currentJob.endedAt = Date.now();
    if (signal.aborted) {
      this.currentJob.status = 'cancelled';
      this.pushEvent(
        null,
        null,
        'warn',
        `シミュレーションを中断しました（完了 ${this.currentJob.completedCount}/${config.totalMatches}戦、JSON保存 ${this.currentJob.savedCount}件）。`
      );
    } else if (this.currentJob.completedCount === 0 && this.currentJob.failedCount > 0) {
      this.currentJob.status = 'failed';
      this.pushEvent(
        null,
        null,
        'error',
        `すべての対局が失敗しました（失敗 ${this.currentJob.failedCount}戦）。窓口の稼働状況を確認してください。`
      );
    } else {
      this.currentJob.status = 'completed';
      this.pushEvent(
        null,
        null,
        'win',
        `全対局が完了しました（完了 ${this.currentJob.completedCount}戦 / 村${this.currentJob.wins.village} · 狼${this.currentJob.wins.werewolf} · 狐${this.currentJob.wins.fox} / JSON保存 ${this.currentJob.savedCount}件）。`
      );
    }
    this.persistSummary();
  }

  private async runSingleMatch(
    slot: BatchMatchProgress,
    lane: number,
    config: BatchSimulationConfig,
    pools: Record<ProviderId, ModelOption[]>,
    initialProviders: ProviderId[],
    deps: BatchRunnerDeps,
    signal: AbortSignal
  ): Promise<void> {
    slot.status = 'running';
    slot.slotLane = lane;
    slot.startedAt = Date.now();
    slot.lastEvent = '配役を初期化中…';
    this.recomputeCounters();

    try {
      // Refresh active provider filter at the start of each match so mid-batch daily limits are avoided
      const liveHealth = deps.getProviderHealth();
      const filteredProviders = config.avoidDailyLimited
        ? initialProviders.filter((p) => liveHealth[p]?.state !== 'daily_limit')
        : initialProviders;

      if (filteredProviders.length === 0) {
        throw new Error('利用可能な窓口がすべて日次上限に達しました。');
      }

      const preset = VILLAGE_PRESETS[slot.villagePreset];
      let state: GameState;
      const checkpoint = deps.loadMatchCheckpoint?.(slot.matchId) ?? null;
      if (checkpoint && isValidCheckpointState(checkpoint.state, slot.matchId)) {
        state = checkpoint.state;
        if (typeof checkpoint.turnCalls === 'number' && checkpoint.turnCalls > slot.turnCalls) {
          slot.turnCalls = checkpoint.turnCalls;
        }
        if (typeof checkpoint.errorCount === 'number' && checkpoint.errorCount > slot.errorCount) {
          slot.errorCount = checkpoint.errorCount;
        }
        this.syncMatchFromState(
          slot,
          state,
          `チェックポイントから再開（${state.day}日目・${PHASE_LABELS[state.phase] ?? state.phase}）`,
          'warn'
        );
        this.pushEvent(
          slot.index,
          lane,
          'warn',
          `#${slot.index} をチェックポイントから再開しました（${state.day}日目・${PHASE_LABELS[state.phase] ?? state.phase}）`
        );
      } else {
        const baseCounts = deps.getModelPlayCounts ? deps.getModelPlayCounts() : undefined;
        const effectiveCounts: Record<string, number> | undefined = baseCounts
          ? { ...baseCounts }
          : undefined;
        if (effectiveCounts) {
          for (const [k, v] of Object.entries(this.activeReservedCounts)) {
            effectiveCounts[k] = (effectiveCounts[k] ?? 0) + v;
          }
        }
        const seats = buildBatchSeats(
          filteredProviders,
          preset.playerCount,
          pools,
          slot.index - 1,
          effectiveCounts
            ? { modelCounts: effectiveCounts, reserveCounts: this.activeReservedCounts }
            : undefined
        );
        const shuffledRoles = [...preset.roles];
        for (let i = shuffledRoles.length - 1; i > 0; i -= 1) {
          const j = Math.floor(Math.random() * (i + 1));
          [shuffledRoles[i], shuffledRoles[j]] = [shuffledRoles[j], shuffledRoles[i]];
        }
        state = createInitialGameState(seats, {
          matchId: slot.matchId,
          source: 'live',
          matchMode: config.matchMode,
          villagePreset: slot.villagePreset,
          maxDiscussionRounds: config.maxDiscussionRounds,
          discussionTimeLimitSec: config.discussionTimeLimitSec,
          roles: shuffledRoles,
          now: Date.now(),
        });

        this.syncMatchFromState(slot, state, `${preset.shortLabel} を開始`);
        this.pushEvent(slot.index, lane, 'info', `#${slot.index} ${preset.shortLabel} を開始`);
      }

      const callActorTurn = async (
        curState: GameState,
        actor: PlayerState,
        phase:
          | 'DAY_DISCUSSION'
          | 'DAY_VOTE'
          | 'NIGHT_SEER'
          | 'NIGHT_KNIGHT'
          | 'NIGHT_WEREWOLF'
          | 'HUNTER_SHOT',
        validTargetIds: string[]
      ) => {
        if (signal.aborted) throw new BatchAbortError();

        // Check mid-batch daily limit if avoidDailyLimited is enabled
        const latestHealth = deps.getProviderHealth();
        if (config.avoidDailyLimited && latestHealth[actor.provider]?.state === 'daily_limit') {
          slot.errorCount += 1;
          return {
            ok: false as const,
            message: `${PROVIDER_META[actor.provider].label} が日次上限に達したためスキップしました。`,
            rateLimited: true,
            dailyLimit: true,
          };
        }

        slot.activeActorName = actor.name;
        slot.activeModelLabel = actor.modelLabel;
        slot.activeProvider = actor.provider;
        slot.turnCalls += 1;
        this.recomputeCounters();

        const res = await deps.callTurn({
          provider: actor.provider,
          modelId: actor.modelId,
          systemPrompt: buildSystemPrompt(actor.role),
          userPrompt: buildUserPrompt(curState, actor, phase, validTargetIds),
          validTargetIds,
          requiresTarget: phase !== 'DAY_DISCUSSION',
        });

        if (signal.aborted) throw new BatchAbortError();
        if (!res.ok) {
          slot.errorCount += 1;
          this.recomputeCounters();
        }
        return res;
      };

      while (state.phase !== 'GAME_OVER') {
        if (signal.aborted) throw new BatchAbortError();

        if (state.day > MAX_SIM_DAYS) {
          const aliveWolves = state.players.filter((p) => p.alive && p.role === 'werewolf').length;
          const aliveFox = state.players.some((p) => p.alive && p.role === 'fox');
          const forcedWinner = aliveFox ? 'fox' : aliveWolves > 0 ? 'werewolf' : 'village';
          state = {
            ...state,
            phase: 'GAME_OVER',
            winner: forcedWinner,
            winReason: `規定日数（${MAX_SIM_DAYS}日）に到達したため生存陣営判定で決着しました。`,
            endedAt: Date.now(),
          };
          state = appendLog(state, {
            day: state.day,
            phase: 'GAME_OVER',
            category: 'system',
            visibility: 'public',
            actorId: null,
            targetId: null,
            provider: null,
            modelLabel: null,
            title: `終局・${getFactionLabel(forcedWinner)}`,
            text: state.winReason ?? '',
            meta: { winner: forcedWinner },
          });
          break;
        }

        if (state.phase === 'ROLE_REVEAL') {
          state = {
            ...state,
            phase: 'DAY_MORNING',
            discussionRound: 1,
            discussionElapsedSec: 0,
          };
          state = appendLog(state, {
            day: state.day,
            phase: 'DAY_MORNING',
            category: 'system',
            visibility: 'public',
            actorId: null,
            targetId: null,
            provider: null,
            modelLabel: null,
            title: `${state.day}日目 朝・議論開始`,
            text: `朝の鐘が響きました。生存者全員で${state.maxDiscussionRounds}周の議論を行います。`,
          });
          this.syncMatchFromState(slot, state, `${state.day}日目の朝`);
          continue;
        }

        if (state.phase === 'DAY_MORNING') {
          const aliveIds = getAlivePlayers(state.players).map((p) => p.id);
          state = {
            ...state,
            phase: 'DAY_DISCUSSION',
            discussionElapsedSec: 0,
            speakerQueue: aliveIds,
            activeActorId: aliveIds[0] ?? null,
          };
          this.syncMatchFromState(slot, state, `${state.day}日目 議論開始`);
          continue;
        }

        if (state.phase === 'DAY_DISCUSSION') {
          const [speakerId, ...rest] = state.speakerQueue;
          if (!speakerId) {
            if (state.discussionRound < state.maxDiscussionRounds) {
              const aliveIds = getAlivePlayers(state.players).map((p) => p.id);
              state = {
                ...state,
                discussionRound: state.discussionRound + 1,
                speakerQueue: aliveIds,
                activeActorId: aliveIds[0] ?? null,
              };
              this.syncMatchFromState(
                slot,
                state,
                `${state.day}日目 議論${state.discussionRound}周目へ`
              );
              continue;
            }
            const aliveIds = getAlivePlayers(state.players).map((p) => p.id);
            state = {
              ...state,
              phase: 'DAY_VOTE',
              speakerQueue: aliveIds,
              currentDayVotes: {},
              activeActorId: aliveIds[0] ?? null,
            };
            this.syncMatchFromState(slot, state, `${state.day}日目 投票開始`);
            this.pushEvent(slot.index, lane, 'info', `#${slot.index} ${state.day}日目 投票フェーズへ`);
            continue;
          }

          const actor = state.players.find((p) => p.id === speakerId && p.alive);
          if (!actor) {
            state = { ...state, speakerQueue: rest, activeActorId: rest[0] ?? null };
            continue;
          }

          state = { ...state, activeActorId: speakerId };
          this.syncMatchFromState(
            slot,
            state,
            `${state.day}日目 議論${state.discussionRound}周目: ${actor.name}が発言中`
          );

          const turn = await callActorTurn(state, actor, 'DAY_DISCUSSION', []);
          if (!turn.ok) {
            if (!config.autoSkipOnError) {
              throw new Error(turn.message);
            }
            state = {
              ...state,
              skippedTurns: state.skippedTurns + 1,
              speakerQueue: rest,
              activeActorId: speakerId,
            };
            state = appendLog(state, {
              day: state.day,
              phase: 'DAY_DISCUSSION',
              category: 'system',
              visibility: 'public',
              actorId: speakerId,
              targetId: null,
              provider: actor.provider,
              modelLabel: actor.modelLabel,
              title: `発言スキップ・${actor.name}`,
              text: `${actor.name} は${turn.dailyLimit ? '日次上限' : turn.rateLimited ? 'レート制限' : '応答エラー'}のため発言を見送りました。`,
              meta: { skipped: true },
            });
            this.syncMatchFromState(slot, state, `${actor.name}: 発言スキップ`);
            continue;
          }

          state = {
            ...state,
            players: state.players.map((p) =>
              p.id === speakerId
                ? { ...p, lastSpeech: turn.result.speech, lastThought: turn.result.thought }
                : p
            ),
            speakerQueue: rest,
            activeActorId: speakerId,
          };
          state = appendLog(state, {
            day: state.day,
            phase: 'DAY_DISCUSSION',
            category: 'discussion',
            visibility: 'public',
            actorId: speakerId,
            targetId: null,
            provider: actor.provider,
            modelLabel: actor.modelLabel,
            title: `昼の議論・${actor.name}`,
            text: turn.result.speech,
            thought: turn.result.thought,
          });
          this.syncMatchFromState(slot, state, `${actor.name}: 「${turn.result.speech}」`);
          continue;
        }

        if (state.phase === 'DAY_VOTE') {
          const [voterId, ...rest] = state.speakerQueue;
          if (!voterId) {
            state = { ...state, phase: 'DAY_EXILE', activeActorId: null };
            continue;
          }
          const voter = state.players.find((p) => p.id === voterId && p.alive);
          if (!voter) {
            state = { ...state, speakerQueue: rest, activeActorId: rest[0] ?? null };
            continue;
          }

          const validTargets = getValidVoteTargets(state.players, voterId);
          state = { ...state, activeActorId: voterId };
          this.syncMatchFromState(slot, state, `${state.day}日目 投票: ${voter.name}が投票中`);

          const turn = await callActorTurn(state, voter, 'DAY_VOTE', validTargets);
          if (!turn.ok) {
            if (!config.autoSkipOnError) throw new Error(turn.message);
            state = {
              ...state,
              skippedTurns: state.skippedTurns + 1,
              votes: [
                ...state.votes,
                { day: state.day, voterId, targetId: null, reason: '応答制限のため棄権', skipped: true },
              ],
              speakerQueue: rest,
              activeActorId: voterId,
              phase: rest.length === 0 ? 'DAY_EXILE' : 'DAY_VOTE',
            };
            state = appendLog(state, {
              day: state.day,
              phase: 'DAY_VOTE',
              category: 'system',
              visibility: 'public',
              actorId: voterId,
              targetId: null,
              provider: voter.provider,
              modelLabel: voter.modelLabel,
              title: `投票棄権・${voter.name}`,
              text: `${voter.name} は${turn.dailyLimit ? '日次上限' : turn.rateLimited ? 'レート制限' : '応答エラー'}のため投票を棄権しました。`,
              meta: { skipped: true },
            });
            this.syncMatchFromState(slot, state, `${voter.name}: 投票棄権`);
            continue;
          }

          const targetId = turn.result.targetId ?? validTargets[0];
          const target = state.players.find((p) => p.id === targetId);
          const nextDayVotes = { ...state.currentDayVotes, [voterId]: targetId };
          const counts: Record<string, number> = {};
          for (const tid of Object.values(nextDayVotes)) {
            counts[tid] = (counts[tid] ?? 0) + 1;
          }
          state = {
            ...state,
            currentDayVotes: nextDayVotes,
            votes: [
              ...state.votes,
              { day: state.day, voterId, targetId, reason: turn.result.speech },
            ],
            players: state.players.map((p) => ({
              ...p,
              votesReceived: counts[p.id] ?? 0,
              lastThought: p.id === voterId ? turn.result.thought : p.lastThought,
            })),
            speakerQueue: rest,
            activeActorId: voterId,
            phase: rest.length === 0 ? 'DAY_EXILE' : 'DAY_VOTE',
          };
          state = appendLog(state, {
            day: state.day,
            phase: 'DAY_VOTE',
            category: 'vote',
            visibility: 'public',
            actorId: voterId,
            targetId,
            provider: voter.provider,
            modelLabel: voter.modelLabel,
            title: `投票・${voter.name} → ${target?.name ?? targetId}`,
            text: turn.result.speech,
            thought: turn.result.thought,
          });
          this.syncMatchFromState(slot, state, `${voter.name} → ${target?.name ?? targetId} に投票`);
          continue;
        }

        if (state.phase === 'DAY_EXILE') {
          const aliveIds = getAlivePlayers(state.players).map((p) => p.id);
          const tally = tallyVotes(state.currentDayVotes, aliveIds);
          const exiled = state.players.find((p) => p.id === tally.exiledId);
          const voteCount = tally.counts[tally.exiledId] ?? 0;

          state = {
            ...state,
            players: state.players.map((p) =>
              p.id === tally.exiledId
                ? { ...p, alive: false, deathDay: state.day, deathCause: 'exiled', votesReceived: 0 }
                : { ...p, votesReceived: 0 }
            ),
            currentDayVotes: {},
            activeActorId: null,
          };
          state = appendLog(state, {
            day: state.day,
            phase: 'DAY_EXILE',
            category: 'vote',
            visibility: 'public',
            actorId: null,
            targetId: tally.exiledId,
            provider: null,
            modelLabel: null,
            title: `${state.day}日目 追放決定`,
            text: tally.wasTie
              ? `同票のため決選抽選の結果、${exiled?.name ?? tally.exiledId}（${voteCount}票）が追放されました。`
              : `投票の結果、最多${voteCount}票を集めた ${exiled?.name ?? tally.exiledId} が追放されました。`,
            meta: { voteResult: tally.wasTie ? 'tie_break' : 'exiled' },
          });
          this.pushEvent(
            slot.index,
            lane,
            'info',
            `#${slot.index} ${state.day}日目 追放: ${exiled?.name ?? tally.exiledId}`
          );

          const medium = state.players.find((p) => p.alive && p.role === 'medium');
          const mediumRecord = createMediumCheck(exiled, state.day);
          if (medium && mediumRecord) {
            state = { ...state, mediumChecks: [...state.mediumChecks, mediumRecord] };
            state = appendLog(state, {
              day: state.day,
              phase: 'DAY_EXILE',
              category: 'night',
              visibility: 'secret',
              actorId: medium.id,
              targetId: mediumRecord.targetId,
              provider: medium.provider,
              modelLabel: medium.modelLabel,
              title: `霊媒結果・${medium.name}`,
              text: `追放された ${exiled?.name ?? mediumRecord.targetId} は「${mediumRecord.result === 'werewolf' ? '人狼（黒）' : '人狼ではない（白）'}」でした。`,
              meta: {
                nightResult:
                  mediumRecord.result === 'werewolf' ? 'inspected_wolf' : 'inspected_human',
              },
            });
          }

          if (exiled?.role === 'hunter') {
            const validTargets = getAlivePlayers(state.players).map((p) => p.id);
            if (validTargets.length > 0) {
              const shotTurn = await callActorTurn(state, exiled, 'HUNTER_SHOT', validTargets);
              if (shotTurn.ok && shotTurn.result.targetId) {
                const victimId = shotTurn.result.targetId;
                const victim = state.players.find((p) => p.id === victimId);
                state = {
                  ...state,
                  players: state.players.map((p) =>
                    p.id === victimId
                      ? { ...p, alive: false, deathDay: state.day, deathCause: 'shot' }
                      : p
                  ),
                };
                state = appendLog(state, {
                  day: state.day,
                  phase: 'DAY_EXILE',
                  category: 'vote',
                  visibility: 'public',
                  actorId: exiled.id,
                  targetId: victimId,
                  provider: exiled.provider,
                  modelLabel: exiled.modelLabel,
                  title: `ハンター道連れ・${exiled.name} → ${victim?.name ?? victimId}`,
                  text: shotTurn.result.speech,
                  thought: shotTurn.result.thought,
                });
              } else {
                state = { ...state, skippedTurns: state.skippedTurns + 1 };
              }
            }
          }

          const win = checkWinCondition(state.players);
          if (win.winner) {
            state = {
              ...state,
              phase: 'GAME_OVER',
              winner: win.winner,
              winReason: win.reason,
              endedAt: Date.now(),
            };
            state = appendLog(state, {
              day: state.day,
              phase: 'GAME_OVER',
              category: 'system',
              visibility: 'public',
              actorId: null,
              targetId: null,
              provider: null,
              modelLabel: null,
              title: `終局・${getFactionLabel(win.winner)}`,
              text: win.reason ?? '',
              meta: { winner: win.winner },
            });
          } else {
            state = {
              ...state,
              pendingNight: { seerTargetId: null, knightTargetId: null, wolfTargetId: null },
              phase: nextNightPhase(state),
            };
          }
          this.syncMatchFromState(slot, state, `${state.day}日目 追放: ${exiled?.name ?? tally.exiledId}`);
          continue;
        }

        if (state.phase === 'NIGHT_SEER') {
          const seer = state.players.find((p) => p.alive && p.role === 'seer');
          const knightAlive = state.players.some((p) => p.alive && p.role === 'knight');
          if (!seer) {
            state = { ...state, phase: knightAlive ? 'NIGHT_KNIGHT' : 'NIGHT_WEREWOLF' };
            continue;
          }
          const rawTargets = getValidNightTargets(state.players, seer.id, 'seer');
          const checkedIds = new Set(state.seerChecks.map((c) => c.targetId));
          const unchecked = rawTargets.filter((id) => !checkedIds.has(id));
          const validTargets = unchecked.length > 0 ? unchecked : rawTargets;
          this.syncMatchFromState(slot, state, `${state.day}日目 夜: 占い師が行動中`);

          const turn = await callActorTurn(state, seer, 'NIGHT_SEER', validTargets);
          if (!turn.ok) {
            if (!config.autoSkipOnError) throw new Error(turn.message);
            state = {
              ...state,
              skippedTurns: state.skippedTurns + 1,
              phase: knightAlive ? 'NIGHT_KNIGHT' : 'NIGHT_WEREWOLF',
              activeActorId: seer.id,
            };
            continue;
          }
          const targetId = turn.result.targetId ?? validTargets[0];
          const target = state.players.find((p) => p.id === targetId);
          const isWolf = target?.role === 'werewolf';
          const isFox = target?.role === 'fox';
          state = {
            ...state,
            pendingNight: { ...state.pendingNight, seerTargetId: targetId },
            phase: knightAlive ? 'NIGHT_KNIGHT' : 'NIGHT_WEREWOLF',
            activeActorId: seer.id,
          };
          state = appendLog(state, {
            day: state.day,
            phase: 'NIGHT_SEER',
            category: 'night',
            visibility: 'secret',
            actorId: seer.id,
            targetId,
            provider: seer.provider,
            modelLabel: seer.modelLabel,
            title: `夜の占い・${seer.name}`,
            text: isFox
              ? `${target?.name ?? targetId} を占った結果……「人狼ではない」と見えましたが、強烈な呪いの気配が走りました。`
              : `${target?.name ?? targetId} を占った結果……「${isWolf ? '人狼' : '人狼ではない'}」と判明しました。`,
            thought: turn.result.thought,
            meta: { nightResult: isFox ? 'cursed' : isWolf ? 'inspected_wolf' : 'inspected_human' },
          });
          this.syncMatchFromState(slot, state, `${state.day}日目 夜: 占い完了`);
          continue;
        }

        if (state.phase === 'NIGHT_KNIGHT') {
          const knight = state.players.find((p) => p.alive && p.role === 'knight');
          if (!knight) {
            state = { ...state, phase: 'NIGHT_WEREWOLF' };
            continue;
          }
          const validTargets = getValidNightTargets(state.players, knight.id, 'knight');
          this.syncMatchFromState(slot, state, `${state.day}日目 夜: 騎士が行動中`);

          const turn = await callActorTurn(state, knight, 'NIGHT_KNIGHT', validTargets);
          if (!turn.ok) {
            if (!config.autoSkipOnError) throw new Error(turn.message);
            state = {
              ...state,
              skippedTurns: state.skippedTurns + 1,
              phase: 'NIGHT_WEREWOLF',
              activeActorId: knight.id,
            };
            continue;
          }
          const targetId = turn.result.targetId ?? validTargets[0];
          const target = state.players.find((p) => p.id === targetId);
          state = {
            ...state,
            pendingNight: { ...state.pendingNight, knightTargetId: targetId },
            lastGuardedTargetId: targetId,
            phase: 'NIGHT_WEREWOLF',
            activeActorId: knight.id,
          };
          state = appendLog(state, {
            day: state.day,
            phase: 'NIGHT_KNIGHT',
            category: 'night',
            visibility: 'secret',
            actorId: knight.id,
            targetId,
            provider: knight.provider,
            modelLabel: knight.modelLabel,
            title: `夜の護衛・${knight.name}`,
            text: `${knight.name} は ${target?.name ?? targetId} を夜の襲撃から護衛する配置につきました。`,
            thought: turn.result.thought,
          });
          this.syncMatchFromState(slot, state, `${state.day}日目 夜: 護衛完了`);
          continue;
        }

        if (state.phase === 'NIGHT_WEREWOLF') {
          const wolf = state.players.find((p) => p.alive && p.role === 'werewolf');
          if (!wolf) {
            state = { ...state, phase: 'NIGHT_RESOLVE' };
            continue;
          }
          const validTargets = getValidNightTargets(state.players, wolf.id, 'werewolf');
          this.syncMatchFromState(slot, state, `${state.day}日目 夜: 人狼が行動中`);

          const turn = await callActorTurn(state, wolf, 'NIGHT_WEREWOLF', validTargets);
          if (!turn.ok) {
            if (!config.autoSkipOnError) throw new Error(turn.message);
            state = {
              ...state,
              skippedTurns: state.skippedTurns + 1,
              phase: 'NIGHT_RESOLVE',
              activeActorId: wolf.id,
            };
            continue;
          }
          const targetId = turn.result.targetId ?? validTargets[0];
          const target = state.players.find((p) => p.id === targetId);
          const guarded = state.pendingNight.knightTargetId === targetId;
          const isFoxTarget = target?.role === 'fox';
          state = {
            ...state,
            pendingNight: { ...state.pendingNight, wolfTargetId: targetId },
            phase: 'NIGHT_RESOLVE',
            activeActorId: wolf.id,
          };
          state = appendLog(state, {
            day: state.day,
            phase: 'NIGHT_WEREWOLF',
            category: 'night',
            visibility: 'secret',
            actorId: wolf.id,
            targetId,
            provider: wolf.provider,
            modelLabel: wolf.modelLabel,
            title: `夜の襲撃・${wolf.name}`,
            text: isFoxTarget
              ? `${wolf.name} は ${target?.name ?? targetId} に襲いかかりましたが、妖狐の妖気に阻まれました。`
              : guarded
                ? `${wolf.name} は ${target?.name ?? targetId} に襲いかかりましたが、騎士の護衛に阻まれました。`
                : `${wolf.name} は闇の中で ${target?.name ?? targetId} を襲撃しました。`,
            thought: turn.result.thought,
            meta: { nightResult: isFoxTarget || guarded ? 'guarded' : 'killed' },
          });
          this.syncMatchFromState(slot, state, `${state.day}日目 夜: 襲撃判定へ`);
          continue;
        }

        if (state.phase === 'NIGHT_RESOLVE') {
          const resolved = resolveNightActions(state.players, state.pendingNight, state.day);
          const nextDay = state.day + 1;
          const deadNames: string[] = [];
          let updatedPlayers = state.players;
          let attackedVictim: PlayerState | undefined;

          if (resolved.killedId) {
            attackedVictim = updatedPlayers.find((p) => p.id === resolved.killedId);
            if (attackedVictim) deadNames.push(attackedVictim.name);
            updatedPlayers = updatedPlayers.map((p) =>
              p.id === resolved.killedId
                ? { ...p, alive: false, deathDay: state.day, deathCause: 'attacked' }
                : p
            );
          }

          if (resolved.cursedFoxId && resolved.cursedFoxId !== resolved.killedId) {
            const foxVictim = updatedPlayers.find((p) => p.id === resolved.cursedFoxId);
            if (foxVictim) deadNames.push(foxVictim.name);
            updatedPlayers = updatedPlayers.map((p) =>
              p.id === resolved.cursedFoxId
                ? { ...p, alive: false, deathDay: state.day, deathCause: 'cursed' }
                : p
            );
          }

          const nextChecks = resolved.seerResult
            ? [...state.seerChecks, resolved.seerResult]
            : state.seerChecks;

          state = {
            ...state,
            day: nextDay,
            players: updatedPlayers,
            seerChecks: nextChecks,
            pendingNight: { seerTargetId: null, knightTargetId: null, wolfTargetId: null },
            activeActorId: null,
            discussionRound: 1,
            discussionElapsedSec: 0,
          };
          state = appendLog(state, {
            day: nextDay,
            phase: 'NIGHT_RESOLVE',
            category: 'system',
            visibility: 'public',
            actorId: null,
            targetId: resolved.killedId ?? resolved.cursedFoxId,
            provider: null,
            modelLabel: null,
            title: deadNames.length > 0 ? `${nextDay}日目 朝・犠牲者発生` : `${nextDay}日目 朝・平和な夜明け`,
            text:
              deadNames.length > 0
                ? `朝の鐘が鳴りました。昨晩、${deadNames.join(' と ')} が無残な姿で発見されました。`
                : '朝の鐘が鳴りました。昨晩は誰一人として倒れませんでした。騎士の護衛成功や妖狐生存の可能性があります。',
          });

          if (attackedVictim?.role === 'hunter') {
            const validTargets = getAlivePlayers(state.players).map((p) => p.id);
            if (validTargets.length > 0) {
              const shotTurn = await callActorTurn(state, attackedVictim, 'HUNTER_SHOT', validTargets);
              if (shotTurn.ok && shotTurn.result.targetId) {
                const victimId = shotTurn.result.targetId;
                const shotVictim = state.players.find((p) => p.id === victimId);
                state = {
                  ...state,
                  players: state.players.map((p) =>
                    p.id === victimId
                      ? { ...p, alive: false, deathDay: nextDay, deathCause: 'shot' }
                      : p
                  ),
                };
                state = appendLog(state, {
                  day: nextDay,
                  phase: 'NIGHT_RESOLVE',
                  category: 'vote',
                  visibility: 'public',
                  actorId: attackedVictim.id,
                  targetId: victimId,
                  provider: attackedVictim.provider,
                  modelLabel: attackedVictim.modelLabel,
                  title: `ハンター道連れ・${attackedVictim.name} → ${shotVictim?.name ?? victimId}`,
                  text: shotTurn.result.speech,
                  thought: shotTurn.result.thought,
                });
              } else {
                state = { ...state, skippedTurns: state.skippedTurns + 1 };
              }
            }
          }

          const win = checkWinCondition(state.players);
          if (win.winner) {
            state = {
              ...state,
              phase: 'GAME_OVER',
              winner: win.winner,
              winReason: win.reason,
              endedAt: Date.now(),
            };
            state = appendLog(state, {
              day: nextDay,
              phase: 'GAME_OVER',
              category: 'system',
              visibility: 'public',
              actorId: null,
              targetId: null,
              provider: null,
              modelLabel: null,
              title: `終局・${getFactionLabel(win.winner)}`,
              text: win.reason ?? '',
              meta: { winner: win.winner },
            });
          } else {
            const aliveIds = getAlivePlayers(state.players).map((p) => p.id);
            state = {
              ...state,
              phase: 'DAY_DISCUSSION',
              speakerQueue: aliveIds,
              activeActorId: aliveIds[0] ?? null,
            };
          }

          this.syncMatchFromState(
            slot,
            state,
            deadNames.length > 0 ? `${nextDay}日目 朝: ${deadNames.join('・')} 脱落` : `${nextDay}日目 朝: 平和な夜明け`
          );
          continue;
        }
      }

      const archiveEntry = buildMatchArchiveEntry(state);
      if (!archiveEntry) {
        throw new Error('終局データの生成に失敗しました。');
      }

      const saveResult = deps.saveMatchFile(archiveEntry);
      const savedPath = typeof saveResult === 'string' ? saveResult : saveResult.filePath;
      const savedFileName = path.basename(savedPath);
      const savedFileSizeBytes =
        typeof saveResult === 'string' ? null : (saveResult.sizeBytes ?? null);
      const logCount =
        typeof saveResult === 'string' ? archiveEntry.logs.length : (saveResult.logCount ?? archiveEntry.logs.length);

      slot.status = 'completed';
      slot.winner = archiveEntry.winner;
      slot.winReason = archiveEntry.winReason;
      slot.totalDays = archiveEntry.totalDays;
      slot.savedFileName = savedFileName;
      slot.savedFileSizeBytes = savedFileSizeBytes;
      slot.logCount = logCount;
      slot.endedAt = Date.now();
      this.activeDeleteCheckpoint?.(slot.matchId);
      this.syncMatchFromState(
        slot,
        state,
        `終局・${getFactionLabel(archiveEntry.winner)}（${savedFileName}）`,
        'save'
      );
      this.recomputeCounters();

      this.pushEvent(
        slot.index,
        lane,
        'save',
        `#${slot.index} 決着（${getFactionLabel(archiveEntry.winner)}・${archiveEntry.totalDays}日）→ JSON保存: ${savedFileName}`
      );
      this.persistSummary();
    } catch (err) {
      if (err instanceof BatchAbortError || signal.aborted) {
        slot.status = 'cancelled';
        slot.endedAt = Date.now();
        slot.lastEvent = '中断されました';
        this.activeDeleteCheckpoint?.(slot.matchId);
        this.recomputeCounters();
        this.pushEvent(slot.index, lane, 'warn', `#${slot.index} を中断しました`);
        this.persistSummary();
        return;
      }
      const msg = err instanceof Error ? err.message : '対局中にエラーが発生しました。';
      slot.status = 'failed';
      slot.endedAt = Date.now();
      slot.errorMessage = msg;
      slot.lastEvent = `エラー: ${msg}`;
      this.activeDeleteCheckpoint?.(slot.matchId);
      this.recomputeCounters();
      this.pushEvent(slot.index, lane, 'error', `#${slot.index} 失敗: ${msg}`);
      this.persistSummary();
    }
  }
}
