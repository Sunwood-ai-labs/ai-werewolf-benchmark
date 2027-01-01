import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Eye,
  EyeOff,
  FastForward,
  Home,
  Layers,
  LayoutGrid,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  Skull,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  CURATED_CLOUDFLARE_MODELS,
  CURATED_GOOGLE_MODELS,
  CURATED_NVIDIA_MODELS,
  CURATED_OPENROUTER_MODELS,
  MODEL_FAMILY_META,
  PHASE_LABELS,
  PROVIDER_META,
  ROLE_META,
  VILLAGE_PRESETS,
  buildDefaultSeats,
  getActiveProvidersFromStatus,
  getModelFamily,
  summarizeRoleDeck,
} from './game/models';
import {
  DEFAULT_DISCUSSION_ROUNDS,
  DEFAULT_DISCUSSION_TIME_LIMIT_SEC,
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
  shouldEndDiscussionByTime,
  tallyVotes,
} from './game/rules';
import {
  SAMPLE_REPLAY_STEPS,
  applyReplayStep,
  createSampleReplayInitialState,
} from './game/sampleMatch';
import {
  buildMatchArchiveEntry,
  clearMatchArchive,
  clearServerMatchArchive,
  fetchServerMatchArchive,
  importMatchesToServerArchive,
  loadMatchArchive,
  mergeMatchArchives,
  replaceLocalMatchArchive,
  saveMatchToArchive,
  saveMatchToServerArchive,
} from './game/archive';
import { countModelAppearances } from './game/batchHelpers';
import type {
  AiTurnParsed,
  AiTurnResponse,
  GameState,
  MatchArchiveEntry,
  MatchMode,
  ModelOption,
  PlayerState,
  ProviderHealthMap,
  ProviderStatus,
  ScreenState,
  SeatConfig,
  VillagePresetId,
} from './game/types';
import type { BatchJobSnapshot } from './game/batchTypes';
import { TitleScreen } from './components/TitleScreen';
import { CouncilTable } from './components/CouncilTable';
import { LogPanel } from './components/LogPanel';
import { GameOverModal } from './components/GameOverModal';
import { ArchiveModal } from './components/ArchiveModal';
import { LeaderboardModal } from './components/LeaderboardModal';
import { BatchSimulationModal } from './components/BatchSimulationModal';
import { playCue } from './utils/sound';
import { useFirebaseAuth } from './firebase/FirebaseProvider';
import { firebaseProjectId, firestoreDatabaseId } from './firebase/config';
import { isQuotaExceededError } from './firebase/errors';
import {
  deleteCloudMatches,
  fetchCloudMatches,
  saveSimulationSummaryToCloud,
  syncMatchesToCloud,
  upsertCloudMatch,
} from './firebase/matchSync';

export default function App() {
  const [screen, setScreen] = useState<ScreenState>('title');
  const [matchMode, setMatchMode] = useState<MatchMode>('all_versus');
  const [villagePreset, setVillagePreset] = useState<VillagePresetId>('std12');
  const [autoSkipOnError, setAutoSkipOnError] = useState<boolean>(true);
  const [maxDiscussionRounds, setMaxDiscussionRounds] = useState<number>(DEFAULT_DISCUSSION_ROUNDS);
  const [discussionTimeLimitSec, setDiscussionTimeLimitSec] = useState<number>(DEFAULT_DISCUSSION_TIME_LIMIT_SEC);
  const [showMobileBoardSheet, setShowMobileBoardSheet] = useState<boolean>(false);
  const [hoveredPlayerId, setHoveredPlayerId] = useState<string | null>(null);
  const [cfModels, setCfModels] = useState<ModelOption[]>(CURATED_CLOUDFLARE_MODELS);
  const [orModels, setOrModels] = useState<ModelOption[]>(CURATED_OPENROUTER_MODELS);
  const [nvModels, setNvModels] = useState<ModelOption[]>(CURATED_NVIDIA_MODELS);
  const [googleModels, setGoogleModels] = useState<ModelOption[]>(CURATED_GOOGLE_MODELS);
  const [seats, setSeats] = useState<SeatConfig[]>(() =>
    buildDefaultSeats(
      'all_versus',
      CURATED_CLOUDFLARE_MODELS,
      CURATED_OPENROUTER_MODELS,
      CURATED_NVIDIA_MODELS,
      CURATED_GOOGLE_MODELS,
      VILLAGE_PRESETS.std12.roles.length
    )
  );
  const [providerStatus, setProviderStatus] = useState<ProviderStatus>({
    cloudflareConfigured: false,
    openrouterConfigured: false,
    nvidiaConfigured: false,
    googleConfigured: false,
  });
  const [liveBlockedReason, setLiveBlockedReason] = useState<string | null>(null);

  const [gameState, setGameState] = useState<GameState>(() => createSampleReplayInitialState());
  const [replayIndex, setReplayIndex] = useState<number>(0);
  const [autoPlay, setAutoPlay] = useState<boolean>(true);
  const [fastSpeed, setFastSpeed] = useState<boolean>(false);
  const [godMode, setGodMode] = useState<boolean>(false);
  const [muted, setMuted] = useState<boolean>(false);
  const [isCallingAi, setIsCallingAi] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);
  const [showGameOverModal, setShowGameOverModal] = useState<boolean>(false);
  const [showArchive, setShowArchive] = useState<boolean>(false);
  const [archiveInitialMatchId, setArchiveInitialMatchId] = useState<string | null>(null);
  const [showLeaderboard, setShowLeaderboard] = useState<boolean>(false);
  const [showSimulation, setShowSimulation] = useState<boolean>(false);
  const [batchJob, setBatchJob] = useState<BatchJobSnapshot | null>(null);
  const [providerHealth, setProviderHealth] = useState<ProviderHealthMap | null>(null);
  const [archive, setArchive] = useState<MatchArchiveEntry[]>(() => loadMatchArchive());

  const { authReady, user, signingIn, authError, signInWithGoogle, signOutUser, clearAuthError } = useFirebaseAuth();
  const [cloudSyncing, setCloudSyncing] = useState<boolean>(false);
  const [cloudCount, setCloudCount] = useState<number | null>(null);
  const [cloudError, setCloudError] = useState<string | null>(null);

  const savedMatchRef = useRef<string | null>(null);
  const aiAbortRef = useRef<boolean>(false);
  const liveStepInFlightRef = useRef<boolean>(false);
  const lastSavedSimCountRef = useRef<number>(0);
  const knownCloudIdsRef = useRef<Set<string>>(new Set());
  const archiveRef = useRef<MatchArchiveEntry[]>(archive);
  const lastSyncedSimKeyRef = useRef<string>('');

  useEffect(() => {
    archiveRef.current = archive;
  }, [archive]);

  // Sync document.body.dataset.state for accessibility & automation
  useEffect(() => {
    document.body.dataset.state = screen;
  }, [screen]);

  // Fetch server-side provider availability & live OpenRouter free models
  useEffect(() => {
    let cancelled = false;
    fetch('/api/models')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        const nextCf: ModelOption[] =
          Array.isArray(data.cloudflare) && data.cloudflare.length > 0
            ? data.cloudflare
            : CURATED_CLOUDFLARE_MODELS;
        const nextOr: ModelOption[] =
          Array.isArray(data.openrouter) && data.openrouter.length > 0
            ? data.openrouter
            : CURATED_OPENROUTER_MODELS;
        const nextNv: ModelOption[] =
          Array.isArray(data.nvidia) && data.nvidia.length > 0
            ? data.nvidia
            : CURATED_NVIDIA_MODELS;
        const nextGoogle: ModelOption[] =
          Array.isArray(data.google) && data.google.length > 0
            ? data.google
            : CURATED_GOOGLE_MODELS;
        const nextStatus: ProviderStatus | undefined = data.status;
        const nextHealth: ProviderHealthMap | undefined = data.health;
        setCfModels(nextCf);
        setOrModels(nextOr);
        setNvModels(nextNv);
        setGoogleModels(nextGoogle);
        if (nextStatus) {
          setProviderStatus(nextStatus);
        }
        if (nextHealth) {
          setProviderHealth(nextHealth);
        }
        setSeats((prev) =>
          buildDefaultSeats(
            'all_versus',
            nextCf,
            nextOr,
            nextNv,
            nextGoogle,
            prev.length || VILLAGE_PRESETS.std12.roles.length,
            nextStatus,
            countModelAppearances(archiveRef.current)
          )
        );
      })
      .catch(() => {
        // Leave curated defaults intact
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const formatCloudError = useCallback((error: unknown): string => {
    if (isQuotaExceededError(error)) {
      return `Firestore無料枠の上限に達しました。翌日リセットされます（確認: https://console.firebase.google.com/project/${firebaseProjectId}/firestore/databases/${firestoreDatabaseId}/data?openUpgradeDialog=true）`;
    }
    const raw = error instanceof Error ? error.message : String(error);
    try {
      const parsed = JSON.parse(raw) as { error?: string; operationType?: string; path?: string | null };
      const detail = String(parsed.error ?? '');
      const lower = detail.toLowerCase();
      const target = parsed.path ? `（${parsed.path}）` : '';
      if (lower.includes('permission') || lower.includes('insufficient')) {
        return `Firestoreの権限エラーが発生しました${target}。再読み込みしても解消しない場合はお知らせください。`;
      }
      if (lower.includes('offline') || lower.includes('unavailable') || lower.includes('network')) {
        return `通信エラーでFirestoreに接続できませんでした${target}。接続を確認してください。`;
      }
      if (detail) {
        return `クラウド同期エラー${target}: ${detail}`;
      }
    } catch {
      // Fall through to plain message checks
    }
    if (raw.toLowerCase().includes('permission') || raw.toLowerCase().includes('insufficient')) {
      return 'Firestoreの権限エラーが発生しました。再読み込み後にお試しください。';
    }
    return 'クラウド同期に失敗しました。再読み込み後にお試しください。';
  }, []);

  const syncWithCloudNow = useCallback(
    async (
      targetUserUid: string,
      candidateEntries?: MatchArchiveEntry[]
    ): Promise<{ ok: boolean; uploaded?: number; totalCloud?: number; message?: string }> => {
      setCloudSyncing(true);
      setCloudError(null);
      try {
        const cloudEntries = await fetchCloudMatches(targetUserUid);
        const cloudIds = new Set(cloudEntries.map((e) => e.id));
        knownCloudIdsRef.current = cloudIds;

        const serverEntries = await fetchServerMatchArchive();
        const combinedLocal = mergeMatchArchives(
          candidateEntries ?? archiveRef.current,
          serverEntries,
          500
        );
        const { uploaded, totalCloud } = await syncMatchesToCloud(
          combinedLocal,
          targetUserUid,
          cloudIds
        );
        setCloudCount(totalCloud);

        setArchive((prev) => {
          const merged = mergeMatchArchives(cloudEntries, mergeMatchArchives(serverEntries, prev, 500), 500);
          replaceLocalMatchArchive(merged);
          return merged;
        });

        return { ok: true, uploaded, totalCloud };
      } catch (error) {
        const msg = formatCloudError(error);
        setCloudError(msg);
        return { ok: false, message: msg };
      } finally {
        setCloudSyncing(false);
      }
    },
    [formatCloudError]
  );

  // Pull cloud matches and upload any unsynced local/server matches when signed in
  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      knownCloudIdsRef.current = new Set();
      setCloudCount(null);
      setCloudError(null);
      return;
    }
    void syncWithCloudNow(user.uid);
  }, [authReady, user, syncWithCloudNow]);

  const refreshArchiveFromServer = useCallback(async () => {
    const serverEntries = await fetchServerMatchArchive();
    if (serverEntries.length === 0) return;
    setArchive((prev) => {
      const merged = mergeMatchArchives(serverEntries, prev, 500);
      replaceLocalMatchArchive(merged);
      return merged;
    });
    if (user) {
      void syncMatchesToCloud(serverEntries, user.uid, knownCloudIdsRef.current)
        .then(({ totalCloud }) => setCloudCount(totalCloud))
        .catch((error) => setCloudError(formatCloudError(error)));
    }
  }, [user, formatCloudError]);

  const pollSimulationStatus = useCallback(async () => {
    try {
      const resp = await fetch('/api/simulations/current');
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        ok?: boolean;
        job?: BatchJobSnapshot | null;
        health?: ProviderHealthMap;
      };
      if (data.health) {
        setProviderHealth(data.health);
      }
      if (data.job !== undefined) {
        const nextJob = data.job ?? null;
        setBatchJob(nextJob);
        const savedCount = nextJob?.savedCount ?? 0;
        if (nextJob && savedCount !== lastSavedSimCountRef.current) {
          lastSavedSimCountRef.current = savedCount;
          if (savedCount > 0) {
            void refreshArchiveFromServer();
          }
        }
        if (user && nextJob && nextJob.status !== 'running') {
          const simKey = `${nextJob.jobId}:${nextJob.status}:${savedCount}`;
          if (lastSyncedSimKeyRef.current !== simKey) {
            lastSyncedSimKeyRef.current = simKey;
            void saveSimulationSummaryToCloud(nextJob, user.uid).catch((error) =>
              setCloudError(formatCloudError(error))
            );
          }
        }
      }
    } catch {
      // Ignore transient network errors
    }
  }, [refreshArchiveFromServer, user, formatCloudError]);

  // Initial check to reattach to any running background simulation
  useEffect(() => {
    void pollSimulationStatus();
  }, [pollSimulationStatus]);

  // Poll every 1.1s while simulation is running or modal is open
  useEffect(() => {
    const shouldPoll = batchJob?.status === 'running' || showSimulation;
    if (!shouldPoll) return;
    const interval = window.setInterval(() => {
      void pollSimulationStatus();
    }, 1100);
    return () => window.clearInterval(interval);
  }, [batchJob?.status, showSimulation, pollSimulationStatus]);

  // Load shared persistent match archive from server and merge with local cache
  useEffect(() => {
    let cancelled = false;
    fetchServerMatchArchive().then((serverEntries) => {
      if (cancelled || serverEntries.length === 0) return;
      setArchive((prev) => mergeMatchArchives(serverEntries, prev, 500));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Archive completed games once (localStorage, shared server DB, and Firestore if signed in)
  useEffect(() => {
    if (gameState.phase === 'GAME_OVER' && gameState.winner && savedMatchRef.current !== gameState.matchId) {
      savedMatchRef.current = gameState.matchId;
      const entry = buildMatchArchiveEntry(gameState);
      const updated = saveMatchToArchive(gameState);
      setArchive(updated);
      if (entry) {
        void saveMatchToServerArchive(entry);
        if (user && !knownCloudIdsRef.current.has(entry.id)) {
          void upsertCloudMatch(entry, user.uid)
            .then((created) => {
              knownCloudIdsRef.current.add(entry.id);
              if (created) {
                setCloudCount((prev) => (prev ?? 0) + 1);
              }
            })
            .catch((error) => setCloudError(formatCloudError(error)));
        }
      }
      setShowGameOverModal(true);
      setScreen('gameover');
      playCue('victory', muted);
    }
  }, [gameState, muted, user, formatCloudError]);

  const handleImportArchiveEntries = useCallback(async (rawEntries: MatchArchiveEntry[]) => {
    const res = await importMatchesToServerArchive(rawEntries);
    if (!res.ok) {
      return { ok: false, message: res.message };
    }
    const serverEntries = res.entries ?? [];
    setArchive((prev) => {
      const merged = mergeMatchArchives(serverEntries, prev, 500);
      replaceLocalMatchArchive(merged);
      return merged;
    });
    if (user && serverEntries.length > 0) {
      void syncMatchesToCloud(serverEntries, user.uid, knownCloudIdsRef.current)
        .then(({ totalCloud }) => setCloudCount(totalCloud))
        .catch((error) => setCloudError(formatCloudError(error)));
    }
    return {
      ok: true,
      imported: res.imported ?? 0,
      skipped: res.skipped ?? 0,
      total: serverEntries.length,
    };
  }, [user, formatCloudError]);

  const handleClearAllArchive = useCallback(() => {
    const existingIds = archiveRef.current.map((e) => e.id);
    setArchive(clearMatchArchive());
    void clearServerMatchArchive();
    if (user && existingIds.length > 0) {
      void deleteCloudMatches(existingIds, user.uid)
        .then(() => {
          knownCloudIdsRef.current = new Set();
          setCloudCount(0);
        })
        .catch((error) => setCloudError(formatCloudError(error)));
    }
    setShowArchive(false);
    setArchiveInitialMatchId(null);
  }, [user, formatCloudError]);

  const cloudSyncProps = {
    signedIn: Boolean(user),
    email: user?.email ?? null,
    signingIn,
    syncing: cloudSyncing,
    cloudCount,
    error: cloudError ?? authError,
    onSignIn: () => {
      void signInWithGoogle();
    },
    onSignOut: () => {
      void signOutUser();
    },
    onSyncNow: async () => {
      if (!user) return { ok: false, message: 'Googleログインが必要です。' };
      return syncWithCloudNow(user.uid);
    },
  };

  const handleChangeMatchMode = useCallback(
    (mode: MatchMode) => {
      setMatchMode(mode);
      setSeats(
        buildDefaultSeats(
          mode,
          cfModels,
          orModels,
          nvModels,
          googleModels,
          VILLAGE_PRESETS[villagePreset].roles.length,
          providerStatus,
          countModelAppearances(archiveRef.current)
        )
      );
      setLiveBlockedReason(null);
    },
    [cfModels, orModels, nvModels, googleModels, villagePreset, providerStatus]
  );

  const handleChangeVillagePreset = useCallback(
    (preset: VillagePresetId) => {
      setVillagePreset(preset);
      setSeats(
        buildDefaultSeats(
          matchMode,
          cfModels,
          orModels,
          nvModels,
          googleModels,
          VILLAGE_PRESETS[preset].roles.length,
          providerStatus,
          countModelAppearances(archiveRef.current)
        )
      );
    },
    [matchMode, cfModels, orModels, nvModels, googleModels, providerStatus]
  );

  const handleUpdateSeatModel = useCallback(
    (seatIndex: number, modelId: string) => {
      setSeats((prev) =>
        prev.map((seat) => {
          if (seat.seatIndex !== seatIndex) return seat;
          const pool =
            seat.provider === 'cloudflare'
              ? cfModels
              : seat.provider === 'nvidia'
                ? nvModels
                : seat.provider === 'google'
                  ? googleModels
                  : orModels;
          const match = pool.find((m) => m.id === modelId);
          return match ? { ...seat, modelId: match.id, modelLabel: match.label } : seat;
        })
      );
    },
    [cfModels, orModels, nvModels, googleModels]
  );

  const startReplayMatch = useCallback(() => {
    aiAbortRef.current = true;
    const fresh = createSampleReplayInitialState();
    setGameState(fresh);
    setReplayIndex(0);
    setSelectedPlayerId(null);
    setErrorMessage(null);
    setShowGameOverModal(false);
    setAutoPlay(true);
    setLiveBlockedReason(null);
    savedMatchRef.current = null;
    setScreen('playing');
    playCue('dawn', muted);
  }, [muted]);

  const checkMissingSecretsMessage = useCallback(
    (mode: MatchMode): string | null => {
      const missing: string[] = [];
      if (mode === 'all_versus') {
        const anyConfigured =
          providerStatus.cloudflareConfigured ||
          providerStatus.openrouterConfigured ||
          providerStatus.nvidiaConfigured ||
          providerStatus.googleConfigured;
        if (!anyConfigured) {
          return 'AI Studio の Secrets パネルに少なくとも1社のAPIキーを設定してください。';
        }
        return null;
      }
      if (mode === 'versus' || mode === 'tri_versus' || mode === 'cloudflare_only') {
        if (!providerStatus.cloudflareConfigured) {
          missing.push('CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN');
        }
      }
      if (mode === 'versus' || mode === 'tri_versus' || mode === 'openrouter_only') {
        if (!providerStatus.openrouterConfigured) {
          missing.push('OPENROUTER_API_KEY');
        }
      }
      if (mode === 'tri_versus' || mode === 'nvidia_only') {
        if (!providerStatus.nvidiaConfigured) {
          missing.push('NVIDIA_API_KEY');
        }
      }
      if (mode === 'google_only') {
        if (!providerStatus.googleConfigured) {
          missing.push('GEMINI_API_KEY');
        }
      }
      if (missing.length === 0) return null;
      return `AI Studio の Secrets パネルに ${missing.join(' と ')} を設定してください。`;
    },
    [providerStatus]
  );

  const startLiveMatch = useCallback(() => {
    const missingMsg = checkMissingSecretsMessage(matchMode);
    if (missingMsg) {
      setLiveBlockedReason(missingMsg);
      return;
    }
    const presetConfig = VILLAGE_PRESETS[villagePreset];
    const activeSeats =
      seats.length === presetConfig.roles.length
        ? seats
        : buildDefaultSeats(
            matchMode,
            cfModels,
            orModels,
            nvModels,
            googleModels,
            presetConfig.roles.length,
            providerStatus,
            countModelAppearances(archiveRef.current)
          );
    aiAbortRef.current = false;
    const fresh = createInitialGameState(activeSeats, {
      source: 'live',
      matchMode,
      villagePreset,
      roles: presetConfig.roles,
      maxDiscussionRounds,
      discussionTimeLimitSec,
    });
    setGameState(fresh);
    setReplayIndex(0);
    setSelectedPlayerId(null);
    setShowMobileBoardSheet(false);
    setHoveredPlayerId(null);
    setErrorMessage(null);
    setShowGameOverModal(false);
    setAutoPlay(true);
    setLiveBlockedReason(null);
    savedMatchRef.current = null;
    setScreen('playing');
    playCue('dawn', muted);
  }, [
    checkMissingSecretsMessage,
    matchMode,
    villagePreset,
    seats,
    cfModels,
    orModels,
    nvModels,
    googleModels,
    providerStatus,
    maxDiscussionRounds,
    discussionTimeLimitSec,
    muted,
  ]);

  // Honor ?autostart=1 to jump directly into the playable board
  const autostartHandledRef = useRef(false);
  useEffect(() => {
    if (autostartHandledRef.current) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      autostartHandledRef.current = true;
      startReplayMatch();
    }
  }, [startReplayMatch]);

  // Advance one step in Sample Replay
  const advanceReplayStep = useCallback(() => {
    if (replayIndex >= SAMPLE_REPLAY_STEPS.length) return;
    const step = SAMPLE_REPLAY_STEPS[replayIndex];
    setGameState((prev) => applyReplayStep(prev, step));
    setReplayIndex((idx) => idx + 1);

    if (step.category === 'discussion') playCue('speech', muted);
    else if (step.phase === 'DAY_EXILE') playCue('exile', muted);
    else if (step.category === 'vote') playCue('vote', muted);
    else if (step.category === 'night') playCue('night', muted);
    else if (step.phase === 'NIGHT_RESOLVE') playCue('dawn', muted);
  }, [replayIndex, muted]);

  // Call backend proxy for a single live AI turn (returns ok/error for transparent turn skipping)
  const invokeAiTurn = useCallback(
    async (
      state: GameState,
      actorId: string,
      phase:
        | 'DAY_DISCUSSION'
        | 'DAY_VOTE'
        | 'NIGHT_SEER'
        | 'NIGHT_KNIGHT'
        | 'NIGHT_WEREWOLF'
        | 'HUNTER_SHOT',
      validTargetIds: string[]
    ): Promise<
      | { ok: true; result: AiTurnParsed }
      | { ok: false; message: string; rateLimited: boolean }
      | null
    > => {
      const actor = state.players.find((p) => p.id === actorId);
      if (!actor) return null;
      try {
        const resp = await fetch('/api/ai/turn', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: actor.provider,
            modelId: actor.modelId,
            phase,
            day: state.day,
            actorName: actor.name,
            actorRole: actor.role,
            systemPrompt: buildSystemPrompt(actor.role),
            userPrompt: buildUserPrompt(state, actor, phase, validTargetIds),
            validTargetIds,
          }),
        });
        const data = (await resp.json()) as AiTurnResponse;
        if (!resp.ok || !data.ok || !data.result) {
          return {
            ok: false,
            message: data.message || 'AIからの応答取得に失敗しました。',
            rateLimited: Boolean(data.rateLimited || resp.status === 429),
          };
        }
        return { ok: true, result: data.result };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : '通信エラーが発生しました。',
          rateLimited: false,
        };
      }
    },
    []
  );

  // Advance one step in Live AI Match
  const advanceLiveStep = useCallback(async () => {
    if (liveStepInFlightRef.current || gameState.phase === 'GAME_OVER') return;
    liveStepInFlightRef.current = true;
    setErrorMessage(null);

    try {
      const state = gameState;

      if (state.phase === 'ROLE_REVEAL') {
        const aliveIds = getAlivePlayers(state.players).map((p) => p.id);
        let next: GameState = {
          ...state,
          phase: 'DAY_MORNING',
          discussionRound: 1,
          discussionElapsedSec: 0,
          speakerQueue: aliveIds,
          activeActorId: null,
        };
        next = appendLog(next, {
          day: state.day,
          phase: 'DAY_MORNING',
          category: 'system',
          visibility: 'public',
          actorId: null,
          targetId: null,
          provider: null,
          modelLabel: null,
          title: `${state.day}日目 朝・議論開始`,
          text: `朝の鐘が響きました。生存者全員で${state.maxDiscussionRounds}周（制限時間${state.discussionTimeLimitSec}秒）の議論を行います。`,
        });
        setGameState(next);
        playCue('dawn', muted);
        return;
      }

      if (state.phase === 'DAY_MORNING') {
        const aliveIds = getAlivePlayers(state.players).map((p) => p.id);
        setGameState({
          ...state,
          phase: 'DAY_DISCUSSION',
          discussionElapsedSec: 0,
          speakerQueue: aliveIds,
          activeActorId: aliveIds[0] ?? null,
        });
        return;
      }

      if (state.phase === 'DAY_DISCUSSION') {
        if (shouldEndDiscussionByTime(state.discussionElapsedSec, state.discussionTimeLimitSec)) {
          const aliveIds = getAlivePlayers(state.players).map((p) => p.id);
          let next: GameState = {
            ...state,
            phase: 'DAY_VOTE',
            speakerQueue: aliveIds,
            currentDayVotes: {},
            activeActorId: aliveIds[0] ?? null,
          };
          next = appendLog(next, {
            day: state.day,
            phase: 'DAY_DISCUSSION',
            category: 'system',
            visibility: 'public',
            actorId: null,
            targetId: null,
            provider: null,
            modelLabel: null,
            title: `${state.day}日目 議論時間終了`,
            text: `制限時間（${state.discussionTimeLimitSec}秒）に達したため、${state.discussionRound}周目で議論を打ち切り、投票フェーズへ移ります。`,
          });
          setGameState(next);
          playCue('vote', muted);
          return;
        }

        const [speakerId, ...rest] = state.speakerQueue;
        if (!speakerId) {
          if (state.discussionRound < state.maxDiscussionRounds) {
            const aliveIds = getAlivePlayers(state.players).map((p) => p.id);
            setGameState({
              ...state,
              discussionRound: state.discussionRound + 1,
              speakerQueue: aliveIds,
              activeActorId: aliveIds[0] ?? null,
            });
            return;
          }
          const aliveIds = getAlivePlayers(state.players).map((p) => p.id);
          setGameState({
            ...state,
            phase: 'DAY_VOTE',
            speakerQueue: aliveIds,
            currentDayVotes: {},
            activeActorId: aliveIds[0] ?? null,
          });
          return;
        }

        const actor = state.players.find((p) => p.id === speakerId && p.alive);
        if (!actor) {
          setGameState({ ...state, speakerQueue: rest, activeActorId: rest[0] ?? null });
          return;
        }

        setGameState((prev) => ({ ...prev, activeActorId: speakerId }));
        setIsCallingAi(true);
        const turn = await invokeAiTurn(state, speakerId, 'DAY_DISCUSSION', []);
        if (aiAbortRef.current || !turn) return;

        if (!turn.ok) {
          if (!autoSkipOnError) {
            throw new Error(turn.message);
          }
          const pTag = PROVIDER_META[actor.provider].shortLabel;
          let skipped: GameState = {
            ...state,
            skippedTurns: state.skippedTurns + 1,
            speakerQueue: rest,
            activeActorId: speakerId,
          };
          skipped = appendLog(skipped, {
            day: state.day,
            phase: 'DAY_DISCUSSION',
            category: 'system',
            visibility: 'public',
            actorId: speakerId,
            targetId: null,
            provider: actor.provider,
            modelLabel: actor.modelLabel,
            title: `発言スキップ・${actor.name}`,
            text: `${actor.name} [${pTag}] は${turn.rateLimited ? 'レート制限' : '応答エラー'}のため、このターンの発言を見送りました（沈黙）。`,
            meta: { skipped: true },
          });
          setGameState(skipped);
          return;
        }

        const result = turn.result;
        let next: GameState = {
          ...state,
          players: state.players.map((p) =>
            p.id === speakerId ? { ...p, lastSpeech: result.speech, lastThought: result.thought } : p
          ),
          speakerQueue: rest,
          activeActorId: speakerId,
        };
        next = appendLog(next, {
          day: state.day,
          phase: 'DAY_DISCUSSION',
          category: 'discussion',
          visibility: 'public',
          actorId: speakerId,
          targetId: null,
          provider: actor.provider,
          modelLabel: actor.modelLabel,
          title: `昼の議論・${actor.name}`,
          text: result.speech,
          thought: result.thought,
        });
        setGameState(next);
        playCue('speech', muted);
        return;
      }

      if (state.phase === 'DAY_VOTE') {
        const [voterId, ...rest] = state.speakerQueue;
        if (!voterId) {
          setGameState({ ...state, phase: 'DAY_EXILE', activeActorId: null });
          return;
        }
        const voter = state.players.find((p) => p.id === voterId && p.alive);
        if (!voter) {
          setGameState({ ...state, speakerQueue: rest, activeActorId: rest[0] ?? null });
          return;
        }

        const validTargets = getValidVoteTargets(state.players, voterId);
        setGameState((prev) => ({ ...prev, activeActorId: voterId }));
        setIsCallingAi(true);
        const turn = await invokeAiTurn(state, voterId, 'DAY_VOTE', validTargets);
        if (aiAbortRef.current || !turn) return;

        if (!turn.ok) {
          if (!autoSkipOnError) {
            throw new Error(turn.message);
          }
          const pTag = PROVIDER_META[voter.provider].shortLabel;
          let skipped: GameState = {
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
          skipped = appendLog(skipped, {
            day: state.day,
            phase: 'DAY_VOTE',
            category: 'system',
            visibility: 'public',
            actorId: voterId,
            targetId: null,
            provider: voter.provider,
            modelLabel: voter.modelLabel,
            title: `投票棄権・${voter.name}`,
            text: `${voter.name} [${pTag}] は${turn.rateLimited ? 'レート制限' : '応答エラー'}のため投票を棄権しました。`,
            meta: { skipped: true },
          });
          setGameState(skipped);
          return;
        }

        const result = turn.result;
        const targetId = result.targetId ?? validTargets[0];
        const target = state.players.find((p) => p.id === targetId);
        const nextDayVotes = { ...state.currentDayVotes, [voterId]: targetId };
        const counts: Record<string, number> = {};
        for (const tid of Object.values(nextDayVotes)) {
          counts[tid] = (counts[tid] ?? 0) + 1;
        }

        let next: GameState = {
          ...state,
          currentDayVotes: nextDayVotes,
          votes: [...state.votes, { day: state.day, voterId, targetId, reason: result.speech }],
          players: state.players.map((p) => ({
            ...p,
            votesReceived: counts[p.id] ?? 0,
            lastThought: p.id === voterId ? result.thought : p.lastThought,
          })),
          speakerQueue: rest,
          activeActorId: voterId,
          phase: rest.length === 0 ? 'DAY_EXILE' : 'DAY_VOTE',
        };
        next = appendLog(next, {
          day: state.day,
          phase: 'DAY_VOTE',
          category: 'vote',
          visibility: 'public',
          actorId: voterId,
          targetId,
          provider: voter.provider,
          modelLabel: voter.modelLabel,
          title: `投票・${voter.name} → ${target?.name ?? targetId}`,
          text: result.speech,
          thought: result.thought,
        });
        setGameState(next);
        playCue('vote', muted);
        return;
      }

      if (state.phase === 'DAY_EXILE') {
        const aliveIds = getAlivePlayers(state.players).map((p) => p.id);
        const tally = tallyVotes(state.currentDayVotes, aliveIds);
        const exiled = state.players.find((p) => p.id === tally.exiledId);
        const voteCount = tally.counts[tally.exiledId] ?? 0;

        let next: GameState = {
          ...state,
          players: state.players.map((p) =>
            p.id === tally.exiledId
              ? { ...p, alive: false, deathDay: state.day, deathCause: 'exiled', votesReceived: 0 }
              : { ...p, votesReceived: 0 }
          ),
          currentDayVotes: {},
          activeActorId: null,
        };
        next = appendLog(next, {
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

        // Automatic secret Medium inspection for exiled player
        const medium = next.players.find((p) => p.alive && p.role === 'medium');
        const mediumRecord = createMediumCheck(exiled, state.day);
        if (medium && mediumRecord) {
          next = { ...next, mediumChecks: [...next.mediumChecks, mediumRecord] };
          next = appendLog(next, {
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

        // Hunter revenge shot if exiled player was the hunter
        if (exiled?.role === 'hunter') {
          const validTargets = getAlivePlayers(next.players).map((p) => p.id);
          if (validTargets.length > 0) {
            setIsCallingAi(true);
            const shotTurn = await invokeAiTurn(next, exiled.id, 'HUNTER_SHOT', validTargets);
            if (aiAbortRef.current) return;
            if (shotTurn?.ok && shotTurn.result.targetId) {
              const victimId = shotTurn.result.targetId;
              const victim = next.players.find((p) => p.id === victimId);
              next = {
                ...next,
                players: next.players.map((p) =>
                  p.id === victimId
                    ? { ...p, alive: false, deathDay: state.day, deathCause: 'shot' }
                    : p
                ),
              };
              next = appendLog(next, {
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
              next = { ...next, skippedTurns: next.skippedTurns + 1 };
              next = appendLog(next, {
                day: state.day,
                phase: 'DAY_EXILE',
                category: 'system',
                visibility: 'public',
                actorId: exiled.id,
                targetId: null,
                provider: exiled.provider,
                modelLabel: exiled.modelLabel,
                title: `ハンター道連れ見送り・${exiled.name}`,
                text: `${exiled.name} は応答制限のため道連れを見送りました。`,
                meta: { skipped: true },
              });
            }
          }
        }

        const win = checkWinCondition(next.players);
        if (win.winner) {
          next = {
            ...next,
            phase: 'GAME_OVER',
            winner: win.winner,
            winReason: win.reason,
            endedAt: Date.now(),
          };
          next = appendLog(next, {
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
          next = {
            ...next,
            pendingNight: { seerTargetId: null, knightTargetId: null, wolfTargetId: null },
            phase: nextNightPhase(next),
          };
        }

        setGameState(next);
        playCue('exile', muted);
        return;
      }

      if (state.phase === 'NIGHT_SEER') {
        const seer = state.players.find((p) => p.alive && p.role === 'seer');
        if (!seer) {
          const knightAlive = state.players.some((p) => p.alive && p.role === 'knight');
          setGameState({ ...state, phase: knightAlive ? 'NIGHT_KNIGHT' : 'NIGHT_WEREWOLF' });
          return;
        }
        const rawTargets = getValidNightTargets(state.players, seer.id, 'seer');
        const checkedIds = new Set(state.seerChecks.map((c) => c.targetId));
        const unchecked = rawTargets.filter((id) => !checkedIds.has(id));
        const validTargets = unchecked.length > 0 ? unchecked : rawTargets;
        setGameState((prev) => ({ ...prev, activeActorId: seer.id }));
        setIsCallingAi(true);
        const turn = await invokeAiTurn(state, seer.id, 'NIGHT_SEER', validTargets);
        if (aiAbortRef.current || !turn) return;

        const knightAlive = state.players.some((p) => p.alive && p.role === 'knight');
        if (!turn.ok) {
          if (!autoSkipOnError) {
            throw new Error(turn.message);
          }
          let skipped: GameState = {
            ...state,
            skippedTurns: state.skippedTurns + 1,
            phase: knightAlive ? 'NIGHT_KNIGHT' : 'NIGHT_WEREWOLF',
            activeActorId: seer.id,
          };
          skipped = appendLog(skipped, {
            day: state.day,
            phase: 'NIGHT_SEER',
            category: 'system',
            visibility: 'secret',
            actorId: seer.id,
            targetId: null,
            provider: seer.provider,
            modelLabel: seer.modelLabel,
            title: `占いスキップ・${seer.name}`,
            text: `${seer.name} は${turn.rateLimited ? 'レート制限' : '応答エラー'}のため今夜の占いを見送りました。`,
            meta: { skipped: true },
          });
          setGameState(skipped);
          return;
        }

        const result = turn.result;
        const targetId = result.targetId ?? validTargets[0];
        const target = state.players.find((p) => p.id === targetId);
        const isWolf = target?.role === 'werewolf';
        const isFox = target?.role === 'fox';

        let next: GameState = {
          ...state,
          pendingNight: { ...state.pendingNight, seerTargetId: targetId },
          phase: knightAlive ? 'NIGHT_KNIGHT' : 'NIGHT_WEREWOLF',
          activeActorId: seer.id,
        };
        next = appendLog(next, {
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
          thought: result.thought,
          meta: { nightResult: isFox ? 'cursed' : isWolf ? 'inspected_wolf' : 'inspected_human' },
        });
        setGameState(next);
        playCue('night', muted);
        return;
      }

      if (state.phase === 'NIGHT_KNIGHT') {
        const knight = state.players.find((p) => p.alive && p.role === 'knight');
        if (!knight) {
          setGameState({ ...state, phase: 'NIGHT_WEREWOLF' });
          return;
        }
        const validTargets = getValidNightTargets(state.players, knight.id, 'knight');
        setGameState((prev) => ({ ...prev, activeActorId: knight.id }));
        setIsCallingAi(true);
        const turn = await invokeAiTurn(state, knight.id, 'NIGHT_KNIGHT', validTargets);
        if (aiAbortRef.current || !turn) return;

        if (!turn.ok) {
          if (!autoSkipOnError) {
            throw new Error(turn.message);
          }
          let skipped: GameState = {
            ...state,
            skippedTurns: state.skippedTurns + 1,
            phase: 'NIGHT_WEREWOLF',
            activeActorId: knight.id,
          };
          skipped = appendLog(skipped, {
            day: state.day,
            phase: 'NIGHT_KNIGHT',
            category: 'system',
            visibility: 'secret',
            actorId: knight.id,
            targetId: null,
            provider: knight.provider,
            modelLabel: knight.modelLabel,
            title: `護衛スキップ・${knight.name}`,
            text: `${knight.name} は${turn.rateLimited ? 'レート制限' : '応答エラー'}のため今夜の護衛を見送りました。`,
            meta: { skipped: true },
          });
          setGameState(skipped);
          return;
        }

        const result = turn.result;
        const targetId = result.targetId ?? validTargets[0];
        const target = state.players.find((p) => p.id === targetId);

        let next: GameState = {
          ...state,
          pendingNight: { ...state.pendingNight, knightTargetId: targetId },
          lastGuardedTargetId: targetId,
          phase: 'NIGHT_WEREWOLF',
          activeActorId: knight.id,
        };
        next = appendLog(next, {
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
          thought: result.thought,
        });
        setGameState(next);
        playCue('night', muted);
        return;
      }

      if (state.phase === 'NIGHT_WEREWOLF') {
        const wolf = state.players.find((p) => p.alive && p.role === 'werewolf');
        if (!wolf) {
          setGameState({ ...state, phase: 'NIGHT_RESOLVE' });
          return;
        }
        const validTargets = getValidNightTargets(state.players, wolf.id, 'werewolf');
        setGameState((prev) => ({ ...prev, activeActorId: wolf.id }));
        setIsCallingAi(true);
        const turn = await invokeAiTurn(state, wolf.id, 'NIGHT_WEREWOLF', validTargets);
        if (aiAbortRef.current || !turn) return;

        if (!turn.ok) {
          if (!autoSkipOnError) {
            throw new Error(turn.message);
          }
          let skipped: GameState = {
            ...state,
            skippedTurns: state.skippedTurns + 1,
            phase: 'NIGHT_RESOLVE',
            activeActorId: wolf.id,
          };
          skipped = appendLog(skipped, {
            day: state.day,
            phase: 'NIGHT_WEREWOLF',
            category: 'system',
            visibility: 'secret',
            actorId: wolf.id,
            targetId: null,
            provider: wolf.provider,
            modelLabel: wolf.modelLabel,
            title: `襲撃スキップ・${wolf.name}`,
            text: `${wolf.name} は${turn.rateLimited ? 'レート制限' : '応答エラー'}のため今夜の襲撃を見送りました。`,
            meta: { skipped: true },
          });
          setGameState(skipped);
          return;
        }

        const result = turn.result;
        const targetId = result.targetId ?? validTargets[0];
        const target = state.players.find((p) => p.id === targetId);
        const guarded = state.pendingNight.knightTargetId === targetId;
        const isFoxTarget = target?.role === 'fox';

        let next: GameState = {
          ...state,
          pendingNight: { ...state.pendingNight, wolfTargetId: targetId },
          phase: 'NIGHT_RESOLVE',
          activeActorId: wolf.id,
        };
        next = appendLog(next, {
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
          thought: result.thought,
          meta: { nightResult: isFoxTarget || guarded ? 'guarded' : 'killed' },
        });
        setGameState(next);
        playCue('night', muted);
        return;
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

        let next: GameState = {
          ...state,
          day: nextDay,
          players: updatedPlayers,
          seerChecks: nextChecks,
          pendingNight: { seerTargetId: null, knightTargetId: null, wolfTargetId: null },
          activeActorId: null,
          discussionRound: 1,
          discussionElapsedSec: 0,
        };

        next = appendLog(next, {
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

        // Hunter revenge shot if hunter died by night attack
        if (attackedVictim?.role === 'hunter') {
          const validTargets = getAlivePlayers(next.players).map((p) => p.id);
          if (validTargets.length > 0) {
            setIsCallingAi(true);
            const shotTurn = await invokeAiTurn(next, attackedVictim.id, 'HUNTER_SHOT', validTargets);
            if (aiAbortRef.current) return;
            if (shotTurn?.ok && shotTurn.result.targetId) {
              const victimId = shotTurn.result.targetId;
              const shotVictim = next.players.find((p) => p.id === victimId);
              next = {
                ...next,
                players: next.players.map((p) =>
                  p.id === victimId
                    ? { ...p, alive: false, deathDay: nextDay, deathCause: 'shot' }
                    : p
                ),
              };
              next = appendLog(next, {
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
              next = { ...next, skippedTurns: next.skippedTurns + 1 };
              next = appendLog(next, {
                day: nextDay,
                phase: 'NIGHT_RESOLVE',
                category: 'system',
                visibility: 'public',
                actorId: attackedVictim.id,
                targetId: null,
                provider: attackedVictim.provider,
                modelLabel: attackedVictim.modelLabel,
                title: `ハンター道連れ見送り・${attackedVictim.name}`,
                text: `${attackedVictim.name} は応答制限のため道連れを見送りました。`,
                meta: { skipped: true },
              });
            }
          }
        }

        const win = checkWinCondition(next.players);
        if (win.winner) {
          next = {
            ...next,
            phase: 'GAME_OVER',
            winner: win.winner,
            winReason: win.reason,
            endedAt: Date.now(),
          };
          next = appendLog(next, {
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
          const aliveIds = getAlivePlayers(next.players).map((p) => p.id);
          next = {
            ...next,
            phase: 'DAY_DISCUSSION',
            speakerQueue: aliveIds,
            activeActorId: aliveIds[0] ?? null,
          };
        }

        setGameState(next);
        playCue('dawn', muted);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AIターン処理中にエラーが発生しました。';
      setErrorMessage(msg);
      setAutoPlay(false);
    } finally {
      setIsCallingAi(false);
      liveStepInFlightRef.current = false;
    }
  }, [gameState, invokeAiTurn, muted, autoSkipOnError]);

  const handleNextStep = useCallback(() => {
    if (gameState.phase === 'GAME_OVER') return;
    if (gameState.source === 'replay') {
      advanceReplayStep();
    } else {
      void advanceLiveStep();
    }
  }, [gameState.phase, gameState.source, advanceReplayStep, advanceLiveStep]);

  // Live discussion countdown timer (1s ticks while actively playing Day Discussion)
  useEffect(() => {
    if (
      screen !== 'playing' ||
      !autoPlay ||
      gameState.source !== 'live' ||
      gameState.phase !== 'DAY_DISCUSSION' ||
      errorMessage
    ) {
      return;
    }
    const interval = window.setInterval(() => {
      setGameState((prev) => {
        if (prev.source !== 'live' || prev.phase !== 'DAY_DISCUSSION') return prev;
        const nextElapsed = Math.min(prev.discussionTimeLimitSec, prev.discussionElapsedSec + 1);
        if (
          !liveStepInFlightRef.current &&
          shouldEndDiscussionByTime(nextElapsed, prev.discussionTimeLimitSec)
        ) {
          const aliveIds = getAlivePlayers(prev.players).map((p) => p.id);
          return appendLog(
            {
              ...prev,
              discussionElapsedSec: nextElapsed,
              phase: 'DAY_VOTE',
              speakerQueue: aliveIds,
              currentDayVotes: {},
              activeActorId: aliveIds[0] ?? null,
            },
            {
              day: prev.day,
              phase: 'DAY_DISCUSSION',
              category: 'system',
              visibility: 'public',
              actorId: null,
              targetId: null,
              provider: null,
              modelLabel: null,
              title: `${prev.day}日目 議論時間終了`,
              text: `制限時間（${prev.discussionTimeLimitSec}秒）に達したため、${prev.discussionRound}周目で議論を打ち切り、投票フェーズへ移ります。`,
            }
          );
        }
        return { ...prev, discussionElapsedSec: nextElapsed };
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [screen, autoPlay, gameState.source, gameState.phase, errorMessage]);

  // Auto-play driver
  useEffect(() => {
    if (screen !== 'playing' || !autoPlay || gameState.phase === 'GAME_OVER' || errorMessage || isCallingAi) {
      return;
    }
    const delayMs = gameState.source === 'replay' ? (fastSpeed ? 650 : 1800) : (fastSpeed ? 350 : 1000);
    const timer = window.setTimeout(() => {
      handleNextStep();
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [screen, autoPlay, fastSpeed, gameState.phase, gameState.source, errorMessage, isCallingAi, handleNextStep]);

  // Keyboard shortcuts (power-user PC controls + modal Escape handling)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

      if (showSimulation && e.key === 'Escape') {
        setShowSimulation(false);
        return;
      }
      if (showArchive && e.key === 'Escape') {
        setShowArchive(false);
        return;
      }
      if (showLeaderboard && e.key === 'Escape') {
        setShowLeaderboard(false);
        return;
      }

      if (
        screen === 'title' &&
        !showSimulation &&
        !showArchive &&
        !showLeaderboard &&
        (e.key === 'Enter' || e.key === ' ')
      ) {
        e.preventDefault();
        const missingMsg = checkMissingSecretsMessage(matchMode);
        if (missingMsg) startReplayMatch();
        else startLiveMatch();
      } else if (screen === 'playing') {
        if (e.key === 'p' || e.key === 'P' || e.key === 'Escape') {
          setScreen('paused');
        } else if (e.key === ' ' && !showSimulation && !showArchive && !showLeaderboard && !showGameOverModal) {
          e.preventDefault();
          if (gameState.phase !== 'GAME_OVER') setAutoPlay((p) => !p);
        } else if (
          (e.key === 'ArrowRight' || e.key === 'n' || e.key === 'N') &&
          !showSimulation &&
          !showArchive &&
          !showLeaderboard &&
          !showGameOverModal &&
          !isCallingAi &&
          gameState.phase !== 'GAME_OVER'
        ) {
          e.preventDefault();
          handleNextStep();
        } else if ((e.key === 'g' || e.key === 'G') && !showSimulation && !showArchive && !showLeaderboard) {
          setGodMode((g) => !g);
        } else if ((e.key === 'f' || e.key === 'F') && !showSimulation && !showArchive && !showLeaderboard) {
          setFastSpeed((f) => !f);
        } else if (e.key === 'm' || e.key === 'M') {
          setMuted((prev) => !prev);
        }
      } else if (screen === 'paused' && (e.key === 'p' || e.key === 'P' || e.key === 'Escape')) {
        setScreen('playing');
      } else if (e.key === 'm' || e.key === 'M') {
        setMuted((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    screen,
    showSimulation,
    showArchive,
    showLeaderboard,
    showGameOverModal,
    isCallingAi,
    gameState.phase,
    handleNextStep,
    matchMode,
    checkMissingSecretsMessage,
    startLiveMatch,
    startReplayMatch,
  ]);

  const latestEntry =
    [...gameState.logs]
      .reverse()
      .find((entry) => godMode || gameState.phase === 'GAME_OVER' || entry.visibility === 'public') ??
    null;

  const handleRestartCurrent = () => {
    if (gameState.source === 'replay') startReplayMatch();
    else startLiveMatch();
  };

  if (screen === 'title') {
    return (
      <>
        <TitleScreen
          matchMode={matchMode}
          onChangeMatchMode={handleChangeMatchMode}
          villagePreset={villagePreset}
          onChangeVillagePreset={handleChangeVillagePreset}
          autoSkipOnError={autoSkipOnError}
          onChangeAutoSkipOnError={setAutoSkipOnError}
          maxDiscussionRounds={maxDiscussionRounds}
          onChangeDiscussionRounds={setMaxDiscussionRounds}
          discussionTimeLimitSec={discussionTimeLimitSec}
          onChangeDiscussionTimeLimit={setDiscussionTimeLimitSec}
          seats={seats}
          cfModels={cfModels}
          orModels={orModels}
          nvModels={nvModels}
          googleModels={googleModels}
          onUpdateSeatModel={handleUpdateSeatModel}
          providerStatus={providerStatus}
          archiveCount={archive.length}
          onOpenArchive={() => {
            setArchiveInitialMatchId(null);
            setShowArchive(true);
          }}
          onOpenLeaderboard={() => setShowLeaderboard(true)}
          onOpenSimulation={() => setShowSimulation(true)}
          activeSimProgress={
            batchJob
              ? {
                  done: batchJob.completedCount + batchJob.failedCount + batchJob.cancelledCount,
                  total: batchJob.config.totalMatches,
                  running: batchJob.status === 'running',
                }
              : null
          }
          onStartLive={startLiveMatch}
          onStartReplay={startReplayMatch}
          liveBlockedReason={liveBlockedReason}
          cloudAuth={{
            signedIn: Boolean(user),
            displayName: user?.displayName ?? null,
            email: user?.email ?? null,
            signingIn,
            syncing: cloudSyncing,
            cloudCount,
            error: cloudError ?? authError,
            onSignIn: () => {
              void signInWithGoogle();
            },
            onSignOut: () => {
              void signOutUser();
            },
            onSyncNow: () => {
              if (user) void syncWithCloudNow(user.uid);
            },
            onClearError: () => {
              setCloudError(null);
              clearAuthError();
            },
          }}
        />
        {showArchive && (
          <ArchiveModal
            entries={archive}
            initialMatchId={archiveInitialMatchId}
            onClose={() => {
              setShowArchive(false);
              setArchiveInitialMatchId(null);
            }}
            onClearAll={handleClearAllArchive}
            onImportEntries={handleImportArchiveEntries}
            cloudSync={cloudSyncProps}
          />
        )}
        {showLeaderboard && (
          <LeaderboardModal
            archive={archive}
            onClose={() => setShowLeaderboard(false)}
            onStartLive={startLiveMatch}
            onOpenSimulation={() => {
              setShowLeaderboard(false);
              setShowSimulation(true);
            }}
            activeSimProgress={
              batchJob
                ? {
                    done: batchJob.completedCount + batchJob.failedCount + batchJob.cancelledCount,
                    total: batchJob.config.totalMatches,
                    running: batchJob.status === 'running',
                  }
                : null
            }
            onOpenMatchLog={(matchId) => {
              setShowLeaderboard(false);
              setArchiveInitialMatchId(matchId);
              setShowArchive(true);
            }}
          />
        )}
        {showSimulation && (
          <BatchSimulationModal
            job={batchJob}
            providerStatus={providerStatus}
            providerHealth={providerHealth}
            onJobChange={(nextJob) => {
              setBatchJob(nextJob);
              if (nextJob) lastSavedSimCountRef.current = nextJob.savedCount;
            }}
            onHealthChange={setProviderHealth}
            onClose={() => setShowSimulation(false)}
            onMatchesUpdated={() => {
              void refreshArchiveFromServer();
            }}
            onOpenMatchLog={(matchId) => {
              void refreshArchiveFromServer();
              setShowSimulation(false);
              setArchiveInitialMatchId(matchId);
              setShowArchive(true);
            }}
          />
        )}
      </>
    );
  }

  const showRolesNow = godMode || gameState.phase === 'GAME_OVER';
  const alivePlayersCount = gameState.players.filter((p) => p.alive).length;
  const activeVotesCount = Object.keys(gameState.currentDayVotes).length;
  const phaseLabel = PHASE_LABELS[gameState.phase] ?? '夜・行動';

  return (
    <div className="h-[100dvh] w-full overflow-hidden bg-[#0B0D14] text-[#F6F0E4] flex flex-col">
      {/* Calm Translucent Single-Row Toolbar */}
      <header className="shrink-0 z-30 px-3 sm:px-5 h-12 border-b border-[#F6F0E4]/8 bg-[#0E111B]/95 backdrop-blur-md flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => {
              aiAbortRef.current = true;
              setAutoPlay(false);
              setScreen('title');
            }}
            className="inline-flex items-center gap-1.5 text-sm font-display font-bold tracking-[0.06em] text-[#F5D68E] hover:text-[#FFE7B0] transition-colors whitespace-nowrap shrink-0 min-h-[40px] px-1"
            aria-label="タイトル画面へ戻る"
          >
            <Home className="w-4 h-4" aria-hidden="true" />
            <span>月下人狼</span>
          </button>
          <span className="text-[#F6F0E4]/25 hidden sm:inline" aria-hidden="true">·</span>
          <span className="hidden sm:inline text-xs text-[#A8B4C9] whitespace-nowrap truncate">
            {gameState.source === 'replay' ? 'サンプル棋譜' : 'ライブAI'}
          </span>
        </div>

        {/* Full playback controls on desktop + clean utility icons on mobile */}
        <div className="flex items-center gap-1">
          <div className="hidden lg:flex items-center gap-1.5 mr-2 pr-3 border-r border-[#F6F0E4]/10">
            <button
              type="button"
              onClick={() => setAutoPlay((p) => !p)}
              disabled={gameState.phase === 'GAME_OVER'}
              title="自動再生 / 一時停止 (Space)"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold bg-[#F0C975] text-[#141008] hover:brightness-105 disabled:opacity-45 transition-all whitespace-nowrap min-h-[34px]"
            >
              {autoPlay ? <Pause className="w-3.5 h-3.5" aria-hidden="true" /> : <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />}
              <span>{autoPlay ? '一時停止' : '再生'}</span>
            </button>

            <button
              type="button"
              onClick={handleNextStep}
              disabled={gameState.phase === 'GAME_OVER' || isCallingAi}
              title="次の手へ進む (→)"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium text-[#E7E0D2] hover:bg-[#F6F0E4]/10 disabled:opacity-45 transition-colors whitespace-nowrap min-h-[34px]"
            >
              <SkipForward className="w-3.5 h-3.5" aria-hidden="true" />
              <span>次の手</span>
            </button>

            <button
              type="button"
              onClick={() => setFastSpeed((f) => !f)}
              aria-pressed={fastSpeed}
              title="再生速度を切替 (F)"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap min-h-[34px] ${
                fastSpeed
                  ? 'bg-[#F0C975]/20 text-[#F5D68E]'
                  : 'text-[#CBD5E1] hover:text-[#F6F0E4] hover:bg-[#F6F0E4]/8'
              }`}
            >
              <FastForward className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{fastSpeed ? '高速' : '通常'}</span>
            </button>

            <button
              type="button"
              onClick={() => setGodMode((g) => !g)}
              aria-pressed={godMode}
              title="役職を表示（神視点）切替 (G)"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap min-h-[34px] ${
                godMode
                  ? 'bg-[#73A3EC]/24 text-[#DCEAFF]'
                  : 'text-[#CBD5E1] hover:text-[#F6F0E4] hover:bg-[#F6F0E4]/8'
              }`}
            >
              {godMode ? <Eye className="w-3.5 h-3.5" aria-hidden="true" /> : <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />}
              <span>{godMode ? '神視点 ON' : '神視点 OFF'}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowSimulation(true)}
            aria-label="一括並列シミュレーション"
            className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap min-w-[40px] min-h-[40px] sm:min-h-[34px] justify-center ${
              batchJob?.status === 'running'
                ? 'bg-[#F0C975]/18 text-[#F5D68E]'
                : 'text-[#DDD6C9] hover:text-[#F5D68E] hover:bg-[#F0C975]/10'
            }`}
          >
            {batchJob?.status === 'running' ? (
              <Loader2 className="w-4 h-4 sm:w-3.5 sm:h-3.5 animate-spin text-[#F5D68E]" aria-hidden="true" />
            ) : (
              <Layers className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-[#F0C975]" aria-hidden="true" />
            )}
            <span className="hidden sm:inline font-mono-tabular">
              {batchJob?.status === 'running'
                ? `模擬戦 ${batchJob.completedCount + batchJob.failedCount + batchJob.cancelledCount}/${batchJob.config.totalMatches}`
                : '模擬戦'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowLeaderboard(true)}
            aria-label="戦歴ダッシュボード"
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-medium text-[#F5D68E] hover:bg-[#F0C975]/12 transition-colors whitespace-nowrap min-w-[40px] min-h-[40px] sm:min-h-[34px] justify-center"
          >
            <BarChart3 className="w-4 h-4 sm:w-3.5 sm:h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">戦歴</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setArchiveInitialMatchId(null);
              setShowArchive(true);
            }}
            aria-label="過去の対局記録"
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-medium text-[#DDD6C9] hover:text-[#F6F0E4] hover:bg-[#F6F0E4]/10 transition-colors whitespace-nowrap min-w-[40px] min-h-[40px] sm:min-h-[34px] justify-center"
          >
            <BookOpen className="w-4 h-4 sm:w-3.5 sm:h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">記録</span>
          </button>

          <button
            type="button"
            onClick={handleRestartCurrent}
            aria-label="最初からやり直す"
            className="hidden sm:flex p-2 rounded-full text-[#CBD5E1] hover:text-[#F6F0E4] hover:bg-[#F6F0E4]/10 transition-colors min-w-[36px] min-h-[36px] items-center justify-center"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            aria-label={muted ? '効果音をオンにする' : '効果音をミュートにする'}
            aria-pressed={muted}
            className="p-2 rounded-full text-[#CBD5E1] hover:text-[#F6F0E4] hover:bg-[#F6F0E4]/10 transition-colors min-w-[40px] min-h-[40px] sm:min-w-[36px] sm:min-h-[36px] flex items-center justify-center"
          >
            {muted ? <VolumeX className="w-4 h-4 sm:w-3.5 sm:h-3.5" /> : <Volume2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />}
          </button>
        </div>
      </header>

      {/* Mobile Compact Phase + Horizontal Avatar Strip (replaces jarring Tab Split!) */}
      <div className="lg:hidden shrink-0 border-b border-[#F6F0E4]/10 bg-[#101521] px-3 pt-1.5 pb-1 space-y-1">
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-display font-bold text-[#F5D68E] font-mono-tabular whitespace-nowrap">
              {gameState.day}日目
            </span>
            <span className="text-[#F6F0E4]/30" aria-hidden="true">/</span>
            <span className="font-semibold text-[#F6F0E4] truncate">{phaseLabel}</span>
            {isCallingAi && (
              <span className="text-[11px] text-[#F5D68E] whitespace-nowrap">· 推理中…</span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setShowMobileBoardSheet(true)}
            className="inline-flex items-center gap-1 min-h-[34px] px-3 rounded-full bg-[#1B2335] hover:bg-[#232D44] text-[11px] font-mono-tabular text-[#E7E0D2] shrink-0 transition-colors"
          >
            <span>生存 {alivePlayersCount}/{gameState.players.length}</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 -mx-1 px-1">
          {gameState.players.map((p) => {
            const isActive = gameState.activeActorId === p.id;
            const isSelected = selectedPlayerId === p.id;
            const fam = MODEL_FAMILY_META[getModelFamily(p.modelId, p.modelLabel)];
            const roleMeta = ROLE_META[p.role];
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelectedPlayerId(isSelected ? null : p.id)}
                aria-pressed={isSelected}
                aria-label={`${p.name} の発言を絞り込む`}
                className="shrink-0 flex flex-col items-center gap-0.5 w-11"
              >
                <div
                  className={`relative w-9 h-9 rounded-full flex items-center justify-center font-display text-sm font-bold transition-all ${
                    !p.alive
                      ? 'grayscale opacity-50 bg-[#141822] ring-1 ring-[#F6F0E4]/14'
                      : isActive
                        ? 'bg-[#292214] ring-2 ring-[#F0C975] shadow-[0_0_12px_rgba(240,201,117,0.45)]'
                        : isSelected
                          ? 'bg-[#1D2840] ring-2 ring-[#F0C975]'
                          : 'bg-[#1A2132] ring-1 ring-[#F6F0E4]/22'
                  }`}
                >
                  <span className={fam.textClass}>{p.monogram}</span>
                  {!p.alive && (
                    <span className="absolute inset-0 rounded-full bg-[#090C12]/65 flex items-center justify-center">
                      <Skull className="w-3.5 h-3.5 text-[#F09296]" aria-hidden="true" />
                    </span>
                  )}
                </div>
                <span
                  className={`text-[10px] leading-none truncate max-w-full ${
                    isSelected
                      ? 'text-[#F5D68E] font-bold'
                      : showRolesNow
                        ? roleMeta.accentClass
                        : 'text-[#CBD5E1]'
                  }`}
                >
                  {showRolesNow ? roleMeta.shortLabel : p.name.slice(0, 3)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Content Area: Full-Height 2-Pane PC (58/42) + Seamless Integrated Timeline Mobile */}
      <main className="flex-1 min-h-0 w-full max-w-[1600px] mx-auto p-0 lg:p-3.5 flex flex-col lg:grid lg:grid-cols-[minmax(0,1.38fr)_minmax(380px,1fr)] gap-0 lg:gap-3.5 overflow-hidden">
        {/* Desktop Left Arena (fills 100% height, ZERO dead black margin!) */}
        <div className="hidden lg:flex flex-col gap-2 min-w-0 min-h-0 h-full">
          <div className="flex-1 min-h-0">
            <CouncilTable
              gameState={gameState}
              godMode={godMode}
              isCallingAi={isCallingAi}
              selectedPlayerId={selectedPlayerId}
              hoveredPlayerId={hoveredPlayerId}
              onSelectPlayer={setSelectedPlayerId}
              latestEntry={latestEntry}
              errorMessage={errorMessage}
              fillHeight
              onRetryStep={() => {
                setErrorMessage(null);
                void advanceLiveStep();
              }}
            />
          </div>

          <div className="shrink-0 px-2 flex items-center justify-between gap-2 text-[11.5px] text-[#A8B4C9]">
            <div className="flex items-center gap-x-3 min-w-0 truncate">
              <span className="truncate">{summarizeRoleDeck(gameState.players.map((p) => p.role))}</span>
              {gameState.skippedTurns > 0 && (
                <span className="font-mono-tabular text-[#F09C42] shrink-0">
                  スキップ {gameState.skippedTurns}回
                </span>
              )}
              {activeVotesCount > 0 && (
                <span className="font-mono-tabular text-[#F59EA3] shrink-0">
                  投票中 {activeVotesCount}票
                </span>
              )}
              {gameState.phase === 'GAME_OVER' && (
                <button
                  type="button"
                  onClick={() => setShowGameOverModal(true)}
                  className="text-[#F5D68E] hover:underline font-medium shrink-0"
                >
                  結果画面を開く
                </button>
              )}
            </div>
            <div className="flex items-center gap-x-2.5 text-[11px] shrink-0">
              {getActiveProvidersFromStatus({
                cloudflareConfigured: gameState.players.some((p) => p.provider === 'cloudflare'),
                openrouterConfigured: gameState.players.some((p) => p.provider === 'openrouter'),
                nvidiaConfigured: gameState.players.some((p) => p.provider === 'nvidia'),
                googleConfigured: gameState.players.some((p) => p.provider === 'google'),
              }).map((pid) => (
                <span key={pid} className={PROVIDER_META[pid].textClass}>
                  {PROVIDER_META[pid].label}
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* Always-Visible Full-Height Chat-Theater Log Panel (Desktop Right + Mobile Main) */}
        <div className="flex-1 min-w-0 min-h-0 flex flex-col">
          <LogPanel
            logs={gameState.logs}
            players={gameState.players}
            godMode={godMode}
            matchEnded={gameState.phase === 'GAME_OVER'}
            winner={gameState.winner}
            winReason={gameState.winReason}
            selectedPlayerId={selectedPlayerId}
            onClearPlayerFilter={() => setSelectedPlayerId(null)}
            hoveredPlayerId={hoveredPlayerId}
            onHoverPlayer={setHoveredPlayerId}
            fillHeight
          />
        </div>
      </main>

      {/* Mobile Bottom Fixed Thumb Dock (5 large 44px+ buttons in thumb zone!) */}
      <nav
        aria-label="モバイル操作バー"
        className="lg:hidden shrink-0 z-30 border-t border-[#F6F0E4]/10 bg-[#0D111A]/96 backdrop-blur-lg px-1.5 pt-1 pb-[max(0.45rem,env(safe-area-inset-bottom))]"
      >
        <div className="grid grid-cols-5 gap-1">
          <button
            type="button"
            onClick={() => setAutoPlay((p) => !p)}
            disabled={gameState.phase === 'GAME_OVER'}
            className="flex flex-col items-center justify-center gap-0.5 min-h-[48px] rounded-xl text-[11px] font-semibold text-[#F6F0E4] disabled:opacity-40"
          >
            {autoPlay ? (
              <Pause className="w-[18px] h-[18px] text-[#F5D68E]" aria-hidden="true" />
            ) : (
              <Play className="w-[18px] h-[18px] text-[#F5D68E]" aria-hidden="true" />
            )}
            <span className="whitespace-nowrap">{autoPlay ? '停止' : '再生'}</span>
          </button>

          <button
            type="button"
            onClick={handleNextStep}
            disabled={gameState.phase === 'GAME_OVER' || isCallingAi}
            className="flex flex-col items-center justify-center gap-0.5 min-h-[48px] rounded-xl text-[11px] font-medium text-[#E7E0D2] disabled:opacity-40"
          >
            <SkipForward className="w-[18px] h-[18px]" aria-hidden="true" />
            <span className="whitespace-nowrap">次の手</span>
          </button>

          <button
            type="button"
            onClick={() => setFastSpeed((f) => !f)}
            aria-pressed={fastSpeed}
            aria-label={fastSpeed ? '再生速度: 高速（通常に戻す）' : '再生速度: 通常（高速にする）'}
            className={`flex flex-col items-center justify-center gap-0.5 min-h-[48px] rounded-xl text-[11px] font-medium transition-colors ${
              fastSpeed ? 'bg-[#F0C975]/16 text-[#F5D68E]' : 'text-[#A8B4C9]'
            }`}
          >
            <FastForward className="w-[18px] h-[18px]" aria-hidden="true" />
            <span className="whitespace-nowrap">{fastSpeed ? '高速' : '通常'}</span>
          </button>

          <button
            type="button"
            onClick={() => setGodMode((g) => !g)}
            aria-pressed={godMode}
            aria-label={godMode ? '神視点をオフにする' : '神視点をオンにする'}
            className={`flex flex-col items-center justify-center gap-0.5 min-h-[48px] rounded-xl text-[11px] font-medium transition-colors ${
              godMode ? 'bg-[#73A3EC]/16 text-[#DCEAFF]' : 'text-[#A8B4C9]'
            }`}
          >
            {godMode ? (
              <Eye className="w-[18px] h-[18px]" aria-hidden="true" />
            ) : (
              <EyeOff className="w-[18px] h-[18px]" aria-hidden="true" />
            )}
            <span className="whitespace-nowrap">神視点</span>
          </button>

          <button
            type="button"
            onClick={() => setShowMobileBoardSheet(true)}
            className="flex flex-col items-center justify-center gap-0.5 min-h-[48px] rounded-xl text-[11px] font-medium text-[#E7E0D2]"
          >
            <LayoutGrid className="w-[18px] h-[18px] text-[#F5D68E]" aria-hidden="true" />
            <span className="whitespace-nowrap">盤面</span>
          </button>
        </div>
      </nav>

      {/* Mobile Full Board / Roster Bottom Sheet */}
      {showMobileBoardSheet && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex flex-col justify-end bg-[#04060A]/76 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowMobileBoardSheet(false);
          }}
        >
          <div className="max-h-[82dvh] rounded-t-2xl bg-[#101521] border-t border-[#F6F0E4]/16 flex flex-col overflow-hidden">
            <div className="flex flex-col items-center pt-2 pb-2 px-4 border-b border-[#F6F0E4]/10 shrink-0">
              <span className="w-10 h-1 rounded-full bg-[#F6F0E4]/22 mb-2" aria-hidden="true" />
              <div className="w-full flex items-center justify-between gap-2">
                <span className="font-display text-sm font-bold text-[#F6F0E4] truncate">
                  盤面・参加者（生存 {alivePlayersCount}/{gameState.players.length}）
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setShowMobileBoardSheet(false);
                      handleRestartCurrent();
                    }}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-full bg-[#1B2335] hover:bg-[#232D44] text-xs font-medium text-[#E7E0D2] transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-[#F5D68E]" aria-hidden="true" />
                    <span>やり直す</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowMobileBoardSheet(false)}
                    aria-label="盤面シートを閉じる"
                    className="min-w-[40px] min-h-[38px] flex items-center justify-center text-[#A8B4C9] hover:text-[#F6F0E4]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto log-scroll p-3 pb-[max(1.2rem,env(safe-area-inset-bottom))]">
              <CouncilTable
                gameState={gameState}
                godMode={godMode}
                isCallingAi={isCallingAi}
                selectedPlayerId={selectedPlayerId}
                onSelectPlayer={(pid) => {
                  setSelectedPlayerId(pid);
                  setShowMobileBoardSheet(false);
                }}
                latestEntry={latestEntry}
                errorMessage={errorMessage}
                onRetryStep={() => {
                  setErrorMessage(null);
                  setShowMobileBoardSheet(false);
                  void advanceLiveStep();
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Pause Modal */}
      {screen === 'paused' && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#080B10]/76 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pause-title"
        >
          <div className="w-full max-w-sm rounded-2xl border border-[#F2ECE0]/18 bg-[#131822] p-6 text-center shadow-2xl">
            <h2 id="pause-title" className="font-display text-2xl font-bold text-[#F2ECE0]">
              一時停止
            </h2>
            <p className="mt-2 text-xs text-[#A8B0BE]">
              {gameState.day}日目 · {gameState.logs.length}件のログが記録されています
            </p>
            <div className="mt-5 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => setScreen('playing')}
                className="w-full py-2.5 rounded-lg text-sm font-bold bg-[#DFC48C] text-[#0E131B] hover:bg-[#EBD5A5] transition-colors"
              >
                対局に戻る
              </button>
              <button
                type="button"
                onClick={handleRestartCurrent}
                className="w-full py-2.5 rounded-lg text-sm font-medium border border-[#F2ECE0]/18 text-[#F2ECE0] hover:border-[#F2ECE0]/40 transition-colors"
              >
                最初からやり直す
              </button>
              <button
                type="button"
                onClick={() => {
                  aiAbortRef.current = true;
                  setAutoPlay(false);
                  setScreen('title');
                }}
                className="w-full py-2.5 rounded-lg text-sm font-medium text-[#A8B0BE] hover:text-[#F2ECE0] transition-colors"
              >
                タイトルへ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Game Over Summary Modal */}
      {showGameOverModal && gameState.phase === 'GAME_OVER' && (
        <GameOverModal
          gameState={gameState}
          onInspectLogs={() => setShowGameOverModal(false)}
          onPlayAgain={handleRestartCurrent}
          onReturnTitle={() => {
            setShowGameOverModal(false);
            setScreen('title');
          }}
        />
      )}

      {/* Historical Match Archive Modal */}
      {showArchive && (
        <ArchiveModal
          entries={archive}
          initialMatchId={archiveInitialMatchId}
          onClose={() => {
            setShowArchive(false);
            setArchiveInitialMatchId(null);
          }}
          onClearAll={handleClearAllArchive}
          onImportEntries={handleImportArchiveEntries}
          cloudSync={cloudSyncProps}
        />
      )}

      {/* Match Analytics Dashboard Modal */}
      {showLeaderboard && (
        <LeaderboardModal
          archive={archive}
          onClose={() => setShowLeaderboard(false)}
          onStartLive={startLiveMatch}
          onOpenSimulation={() => {
            setShowLeaderboard(false);
            setShowSimulation(true);
          }}
          activeSimProgress={
            batchJob
              ? {
                  done: batchJob.completedCount + batchJob.failedCount + batchJob.cancelledCount,
                  total: batchJob.config.totalMatches,
                  running: batchJob.status === 'running',
                }
              : null
          }
          onOpenMatchLog={(matchId) => {
            setShowLeaderboard(false);
            setArchiveInitialMatchId(matchId);
            setShowArchive(true);
          }}
        />
      )}

      {/* Server-side Batch Parallel Simulation Modal */}
      {showSimulation && (
        <BatchSimulationModal
          job={batchJob}
          providerStatus={providerStatus}
          providerHealth={providerHealth}
          onJobChange={(nextJob) => {
            setBatchJob(nextJob);
            if (nextJob) lastSavedSimCountRef.current = nextJob.savedCount;
          }}
          onHealthChange={setProviderHealth}
          onClose={() => setShowSimulation(false)}
          onMatchesUpdated={() => {
            void refreshArchiveFromServer();
          }}
          onOpenMatchLog={(matchId) => {
            void refreshArchiveFromServer();
            setShowSimulation(false);
            setArchiveInitialMatchId(matchId);
            setShowArchive(true);
          }}
        />
      )}
    </div>
  );
}
