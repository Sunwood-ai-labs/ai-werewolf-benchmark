import { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Cloud,
  Layers,
  LayoutGrid,
  Loader2,
  LogOut,
  Play,
  RefreshCw,
  Shuffle,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  MODEL_FAMILY_META,
  PROVIDER_META,
  ROLE_META,
  VILLAGE_PRESETS,
  VILLAGE_PRESET_LIST,
  getModelFamily,
} from '../game/models';
import { DISCUSSION_ROUND_OPTIONS, DISCUSSION_TIME_OPTIONS } from '../game/rules';
import type {
  MatchMode,
  ModelOption,
  ProviderStatus,
  SeatConfig,
  VillagePresetId,
} from '../game/types';

interface TitleScreenProps {
  matchMode: MatchMode;
  onChangeMatchMode: (mode: MatchMode) => void;
  villagePreset: VillagePresetId;
  onChangeVillagePreset: (preset: VillagePresetId) => void;
  autoSkipOnError: boolean;
  onChangeAutoSkipOnError: (enabled: boolean) => void;
  maxDiscussionRounds: number;
  onChangeDiscussionRounds: (rounds: number) => void;
  discussionTimeLimitSec: number;
  onChangeDiscussionTimeLimit: (sec: number) => void;
  seats: SeatConfig[];
  cfModels: ModelOption[];
  orModels: ModelOption[];
  nvModels: ModelOption[];
  googleModels: ModelOption[];
  onUpdateSeatModel: (seatIndex: number, modelId: string) => void;
  providerStatus: ProviderStatus;
  archiveCount: number;
  onOpenArchive: () => void;
  onOpenLeaderboard: () => void;
  onOpenSimulation: () => void;
  activeSimProgress?: { done: number; total: number; running: boolean } | null;
  onStartLive: () => void;
  onStartReplay: () => void;
  liveBlockedReason: string | null;
  cloudAuth?: {
    signedIn: boolean;
    displayName: string | null;
    email: string | null;
    signingIn: boolean;
    syncing: boolean;
    cloudCount: number | null;
    error?: string | null;
    onSignIn: () => void;
    onSignOut: () => void;
    onSyncNow?: () => void;
    onClearError?: () => void;
  };
}

const MODE_OPTIONS: Array<{ id: MatchMode; label: string; hint: string }> = [
  { id: 'all_versus', label: 'おまかせ混合', hint: '設定済みの全プロバイダーから自動で分散選出' },
  { id: 'tri_versus', label: '3窓口バランス', hint: 'Cloudflare・OpenRouter・NVIDIAから選出' },
  { id: 'versus', label: '2窓口バランス', hint: 'Cloudflare・OpenRouterから選出' },
  { id: 'cloudflare_only', label: 'Cloudflareのみ', hint: 'Cloudflare Workers AIのモデルのみ' },
  { id: 'openrouter_only', label: 'OpenRouterのみ', hint: 'OpenRouter無料枠のモデルのみ' },
  { id: 'nvidia_only', label: 'NVIDIAのみ', hint: 'NVIDIA NIMのモデルのみ' },
  { id: 'google_only', label: 'Google AIのみ', hint: 'Google AI Studio (Gemma) のみ' },
];

const QUICK_ROOM_IDS: VillagePresetId[] = ['std12', 'fox12', 'std9', 'standard6'];

function countFaction(roles: VillagePresetId | string[]) {
  const list = Array.isArray(roles) ? roles : VILLAGE_PRESETS[roles as VillagePresetId].roles;
  let village = 0;
  let wolf = 0;
  let fox = 0;
  for (const r of list) {
    const f = ROLE_META[r as keyof typeof ROLE_META]?.faction;
    if (f === 'werewolf') wolf += 1;
    else if (f === 'fox') fox += 1;
    else village += 1;
  }
  return { village, wolf, fox };
}

export function TitleScreen({
  matchMode,
  onChangeMatchMode,
  villagePreset,
  onChangeVillagePreset,
  autoSkipOnError,
  onChangeAutoSkipOnError,
  maxDiscussionRounds,
  onChangeDiscussionRounds,
  discussionTimeLimitSec,
  onChangeDiscussionTimeLimit,
  seats,
  cfModels,
  orModels,
  nvModels,
  googleModels,
  onUpdateSeatModel,
  providerStatus,
  archiveCount,
  onOpenArchive,
  onOpenLeaderboard,
  onOpenSimulation,
  activeSimProgress,
  onStartLive,
  onStartReplay,
  liveBlockedReason,
  cloudAuth,
}: TitleScreenProps) {
  const [showRoster, setShowRoster] = useState(false);
  const [showRoomPicker, setShowRoomPicker] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showCloudMenu, setShowCloudMenu] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1024 : false
  );
  const cloudMenuRef = useRef<HTMLDivElement | null>(null);
  const advancedPanelRef = useRef<HTMLDivElement | null>(null);

  const currentPreset = VILLAGE_PRESETS[villagePreset];
  const currentModeOption = MODE_OPTIONS.find((m) => m.id === matchMode) ?? MODE_OPTIONS[0];
  const uniqueModelCount = new Set(seats.map((s) => s.modelId)).size;
  const uniqueFamilies = Array.from(
    new Set(seats.map((s) => getModelFamily(s.modelId, s.modelLabel)))
  );
  const uniqueFamilyCount = uniqueFamilies.length;
  const configuredCount = [
    providerStatus.cloudflareConfigured,
    providerStatus.openrouterConfigured,
    providerStatus.nvidiaConfigured,
    providerStatus.googleConfigured,
  ].filter(Boolean).length;

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(max-width: 1023px)');
    const sync = () => setIsMobileViewport(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (!showAdvanced || isMobileViewport) return;
    const timer = window.setTimeout(() => {
      advancedPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [showAdvanced, isMobileViewport]);

  useEffect(() => {
    if (!showRoster && !showRoomPicker && !showCloudMenu && !(showAdvanced && isMobileViewport)) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (showCloudMenu) setShowCloudMenu(false);
        else if (showRoomPicker) setShowRoomPicker(false);
        else if (showRoster) setShowRoster(false);
        else if (showAdvanced && isMobileViewport) setShowAdvanced(false);
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      if (showCloudMenu && cloudMenuRef.current && !cloudMenuRef.current.contains(e.target as Node)) {
        setShowCloudMenu(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('mousedown', onPointerDown);
    };
  }, [showRoster, showRoomPicker, showCloudMenu, showAdvanced, isMobileViewport]);

  const canRunLive =
    matchMode === 'all_versus'
      ? configuredCount > 0
      : matchMode === 'tri_versus'
        ? providerStatus.cloudflareConfigured &&
          providerStatus.openrouterConfigured &&
          providerStatus.nvidiaConfigured
        : matchMode === 'versus'
          ? providerStatus.cloudflareConfigured && providerStatus.openrouterConfigured
          : matchMode === 'cloudflare_only'
            ? providerStatus.cloudflareConfigured
            : matchMode === 'nvidia_only'
              ? providerStatus.nvidiaConfigured
              : matchMode === 'google_only'
                ? providerStatus.googleConfigured
                : providerStatus.openrouterConfigured;

  const renderAdvancedSettingsBody = (mobileSheet: boolean) => (
    <div className={mobileSheet ? 'space-y-5' : 'space-y-4'}>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#D8D0C0]">
          <span className="font-medium">AIモデルの集め方</span>
          <span className="font-mono-tabular text-[#F0C975]">
            {uniqueModelCount}モデル · {uniqueFamilyCount}系統
          </span>
        </div>
        <div
          className="flex flex-wrap items-center gap-2"
          role="group"
          aria-label="モデルの接続窓口編成"
        >
          {MODE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onChangeMatchMode(opt.id)}
              aria-pressed={matchMode === opt.id}
              title={opt.hint}
              className={`px-3.5 py-2 text-xs font-medium rounded-full transition-colors whitespace-nowrap ${
                mobileSheet ? 'min-h-[42px]' : 'min-h-[30px] py-1.5 px-3'
              } ${
                matchMode === opt.id
                  ? 'bg-[#F0C975] text-[#141008]'
                  : 'bg-[#1A2030] text-[#C8D0DF] hover:text-[#F6F0E4]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <p className="text-[11.5px] leading-relaxed text-[#A6B0C3]">{currentModeOption.hint}</p>
      </div>

      <div className={mobileSheet ? 'grid grid-cols-1 gap-4 pt-3 border-t border-[#F6F0E4]/10' : 'flex flex-col sm:flex-row sm:items-center gap-3'}>
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-[#D8D0C0]">昼の議論周回</div>
          <div className="flex flex-wrap items-center gap-1.5">
            {DISCUSSION_ROUND_OPTIONS.map((rounds) => (
              <button
                key={rounds}
                type="button"
                onClick={() => onChangeDiscussionRounds(rounds)}
                aria-pressed={maxDiscussionRounds === rounds}
                className={`px-3.5 text-xs font-medium rounded-full transition-colors whitespace-nowrap ${
                  mobileSheet ? 'min-h-[42px]' : 'min-h-[30px] py-1.5 px-3'
                } ${
                  maxDiscussionRounds === rounds
                    ? 'bg-[#F0C975]/22 text-[#F5D68E] shadow-[inset_0_0_0_1px_rgba(240,201,117,0.45)]'
                    : 'bg-[#1A2030] text-[#A6B0C3] hover:text-[#F6F0E4]'
                }`}
              >
                {rounds}周
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="text-xs font-medium text-[#D8D0C0]">制限時間</div>
          <div className="flex flex-wrap items-center gap-1.5">
            {DISCUSSION_TIME_OPTIONS.map((sec) => (
              <button
                key={sec}
                type="button"
                onClick={() => onChangeDiscussionTimeLimit(sec)}
                aria-pressed={discussionTimeLimitSec === sec}
                className={`px-3 text-xs font-medium font-mono-tabular rounded-full transition-colors whitespace-nowrap ${
                  mobileSheet ? 'min-h-[42px]' : 'min-h-[30px] py-1.5 px-2.5'
                } ${
                  discussionTimeLimitSec === sec
                    ? 'bg-[#F0C975]/22 text-[#F5D68E] shadow-[inset_0_0_0_1px_rgba(240,201,117,0.45)]'
                    : 'bg-[#1A2030] text-[#A6B0C3] hover:text-[#F6F0E4]'
                }`}
              >
                {sec}秒
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className={`flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-[#F6F0E4]/10`}>
        <button
          type="button"
          aria-pressed={autoSkipOnError}
          onClick={() => onChangeAutoSkipOnError(!autoSkipOnError)}
          className={`px-3.5 py-2 rounded-full text-xs font-medium transition-colors whitespace-nowrap ${
            mobileSheet ? 'min-h-[44px]' : 'min-h-[32px] py-1.5 px-3'
          } ${
            autoSkipOnError
              ? 'bg-[#4EC4BA]/20 text-[#9BE6DF]'
              : 'bg-[#1A2030] text-[#A6B0C3]'
          }`}
        >
          エラー自動スキップ: {autoSkipOnError ? 'ON' : 'OFF'}
        </button>

        <button
          type="button"
          onClick={() => {
            if (mobileSheet) setShowAdvanced(false);
            setShowRoster(true);
          }}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium text-[#F5D68E] bg-[#F0C975]/12 hover:bg-[#F0C975]/22 transition-colors whitespace-nowrap ${
            mobileSheet ? 'min-h-[44px]' : 'min-h-[32px] py-1.5 px-3'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
          <span>配席を個別に編集</span>
        </button>
      </div>
    </div>
  );

  return (
    <main className="relative min-h-[100dvh] w-full flex flex-col justify-between bg-[#0B0D14]">
      {/* Fixed full-bleed backdrop layer (never traps scroll or clips on iOS Safari!) */}
      <div className="fixed inset-0 overflow-hidden pointer-events-none select-none z-0" aria-hidden="true">
        <img
          src="/src/assets/images/title_moonlit_village_1798693568300.jpg"
          alt=""
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover object-center scale-[1.03] brightness-110 contrast-[1.05]"
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(circle at 28% 18%, rgba(240, 201, 117, 0.16), transparent 46%), radial-gradient(circle at 82% 72%, rgba(232, 145, 58, 0.14), transparent 42%)',
          }}
        />
        <div
          className="absolute inset-0 bg-gradient-to-t from-[#080A11]/95 via-[#0B0E17]/62 to-[#090C14]/30 sm:bg-gradient-to-r sm:from-[#080B12]/90 sm:via-[#0A0D16]/54 sm:to-[#0A0D16]/12"
        />
      </div>

      {/* Frameless Top Utility Bar */}
      <header className="relative z-20 flex items-center justify-between gap-2 sm:gap-4 px-3 sm:px-10 lg:px-16 pt-2.5 sm:pt-7">
        <span className="font-display text-sm sm:text-lg font-bold tracking-[0.06em] sm:tracking-[0.12em] text-[#F5D68E] drop-shadow-[0_2px_12px_rgba(0,0,0,0.6)] whitespace-nowrap shrink-0">
          月下人狼
        </span>

        <nav aria-label="サブメニュー" className="flex items-center gap-0.5 sm:gap-6 min-w-0">
          <button
            type="button"
            onClick={onOpenSimulation}
            className={`inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-full text-[11px] sm:text-[13px] font-medium transition-colors whitespace-nowrap min-h-[40px] sm:min-h-[34px] drop-shadow-[0_1px_6px_rgba(0,0,0,0.8)] ${
              activeSimProgress?.running
                ? 'bg-[#F0C975]/20 border border-[#F0C975]/45 text-[#F5D68E]'
                : 'text-[#F6F0E4]/90 hover:text-[#F5D68E]'
            }`}
          >
            {activeSimProgress?.running ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F5D68E] shrink-0" aria-hidden="true" />
            ) : (
              <Layers className="w-4 h-4 text-[#F0C975] shrink-0" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">
              {activeSimProgress?.running
                ? `模擬戦 ${activeSimProgress.done}/${activeSimProgress.total}`
                : '一括模擬戦'}
            </span>
            <span className="sm:hidden font-mono-tabular">
              {activeSimProgress?.running
                ? `${activeSimProgress.done}/${activeSimProgress.total}`
                : '模擬戦'}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenLeaderboard}
            aria-label="戦歴ダッシュボード"
            className="inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-0 py-2 text-[11px] sm:text-[13px] font-medium text-[#F6F0E4]/90 hover:text-[#F5D68E] transition-colors whitespace-nowrap min-h-[40px] sm:min-h-0 drop-shadow-[0_1px_6px_rgba(0,0,0,0.8)]"
          >
            <BarChart3 className="w-4 h-4 text-[#F0C975] shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">戦歴ダッシュボード</span>
            <span className="sm:hidden">戦歴</span>
          </button>

          {archiveCount > 0 && (
            <button
              type="button"
              onClick={onOpenArchive}
              aria-label={`記録 (${archiveCount})`}
              className="inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-0 py-2 text-[11px] sm:text-[13px] font-medium text-[#F6F0E4]/90 hover:text-[#F5D68E] transition-colors whitespace-nowrap min-h-[40px] sm:min-h-0 drop-shadow-[0_1px_6px_rgba(0,0,0,0.8)]"
            >
              <BookOpen className="w-4 h-4 text-[#F0C975]/80 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline font-mono-tabular">記録 ({archiveCount})</span>
              <span className="sm:hidden font-mono-tabular">{archiveCount}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowAdvanced(true)}
            aria-label="詳細設定を開く"
            className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-full text-[#F6F0E4]/90 hover:text-[#F5D68E] hover:bg-[#F6F0E4]/10 transition-colors shrink-0 drop-shadow-[0_1px_6px_rgba(0,0,0,0.8)]"
          >
            <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => setShowRoster(true)}
            className="hidden sm:inline-flex items-center gap-1.5 text-[13px] font-medium text-[#F6F0E4]/90 hover:text-[#F5D68E] transition-colors whitespace-nowrap drop-shadow-[0_1px_6px_rgba(0,0,0,0.8)]"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>モデル編成</span>
          </button>

          {cloudAuth && (
            cloudAuth.signedIn ? (
              <div ref={cloudMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setShowCloudMenu((v) => !v)}
                  aria-expanded={showCloudMenu}
                  aria-haspopup="menu"
                  title={`Firestore同期中 (${cloudAuth.email ?? cloudAuth.displayName ?? ''})`}
                  aria-label="クラウド同期メニューを開く"
                  className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-medium bg-[#142626]/85 border border-[#4AA8A0]/45 text-[#9BE6DF] hover:bg-[#1C3333] transition-colors whitespace-nowrap min-h-[44px] sm:min-h-[34px]"
                >
                  {cloudAuth.syncing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                  ) : (
                    <Cloud className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span className="font-mono-tabular">
                    {cloudAuth.cloudCount !== null ? `${cloudAuth.cloudCount}戦` : '同期中'}
                  </span>
                  <ChevronDown className="w-3 h-3 opacity-80 shrink-0" aria-hidden="true" />
                </button>
                {showCloudMenu && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-2 w-60 rounded-2xl border border-[#F6F0E4]/14 bg-[#111520]/98 backdrop-blur-xl shadow-2xl p-2 z-50"
                  >
                    <div className="px-3 py-2 border-b border-[#F6F0E4]/10">
                      <div className="text-[11px] font-medium text-[#9BE6DF]">Firestore同期中</div>
                      <div className="mt-0.5 text-xs text-[#E7E0D2] truncate">
                        {cloudAuth.email ?? cloudAuth.displayName ?? 'ログイン中'}
                      </div>
                      {cloudAuth.cloudCount !== null && (
                        <div className="mt-0.5 text-[11px] text-[#A6B0C3] font-mono-tabular">
                          クラウド保存済み: {cloudAuth.cloudCount}戦
                        </div>
                      )}
                    </div>
                    {cloudAuth.onSyncNow && (
                      <button
                        type="button"
                        role="menuitem"
                        disabled={cloudAuth.syncing}
                        onClick={() => {
                          cloudAuth.onSyncNow?.();
                          setShowCloudMenu(false);
                        }}
                        className="mt-1 w-full flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-medium text-[#F6F0E4] hover:bg-[#F6F0E4]/10 disabled:opacity-50 transition-colors min-h-[42px]"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 text-[#F0C975] shrink-0 ${cloudAuth.syncing ? 'animate-spin' : ''}`} aria-hidden="true" />
                        <span>今すぐ同期</span>
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowCloudMenu(false);
                        cloudAuth.onSignOut();
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-medium text-[#F09296] hover:bg-[#E05252]/12 transition-colors min-h-[42px]"
                    >
                      <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>ログアウト</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={cloudAuth.onSignIn}
                disabled={cloudAuth.signingIn}
                aria-label="Googleでログインしてクラウド同期"
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-medium border border-[#F6F0E4]/22 bg-[#0B0F1A]/60 text-[#F6F0E4]/90 hover:border-[#F0C975]/55 hover:text-[#F5D68E] disabled:opacity-60 transition-colors whitespace-nowrap min-h-[44px] sm:min-h-[34px]"
              >
                {cloudAuth.signingIn ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                ) : (
                  <Cloud className="w-3.5 h-3.5 text-[#F0C975] shrink-0" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">クラウド保存</span>
                <span className="sm:hidden">同期</span>
              </button>
            )
          )}
        </nav>
      </header>

      {cloudAuth?.error && (
        <div
          role="alert"
          className="relative z-20 mx-5 sm:mx-10 lg:mx-16 mt-2 rounded-xl border border-[#F0888C]/35 bg-[#2A1519]/92 backdrop-blur-md px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs text-[#FAD1D3]"
        >
          <span className="leading-relaxed break-words">{cloudAuth.error}</span>
          {cloudAuth.onClearError && (
            <button
              type="button"
              onClick={cloudAuth.onClearError}
              aria-label="エラーを閉じる"
              className="p-1 rounded-full hover:bg-[#F6F0E4]/10 shrink-0"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {/* Main Open-Air Cinema Stage */}
      <div className="relative z-10 flex-1 flex items-start sm:items-center px-4 sm:px-12 lg:px-16 pt-4 sm:pt-8 pb-6 sm:py-10">
        <div className="w-full max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-[minmax(0,580px)_minmax(0,360px)] gap-6 lg:gap-16 items-start lg:items-center justify-between">
          {/* Left: Frameless Hero Typography + Clean Room Tiles + Luminous Gold CTA */}
          <div className="w-full flex flex-col gap-4 sm:gap-7">
            <div className="flex flex-col gap-1.5 sm:gap-3">
              <div className="flex items-center gap-2.5 sm:gap-3 text-[11px] sm:text-xs tracking-[0.18em] sm:tracking-[0.2em] text-[#F0C975]">
                <span className="inline-block w-6 sm:w-8 h-px bg-[#F0C975]/70" aria-hidden="true" />
                <span>AI推理観戦シアター</span>
              </div>

              <h1 className="font-display text-4xl sm:text-7xl font-bold tracking-[0.06em] text-[#F9F4E8] leading-[1.08] drop-shadow-[0_6px_28px_rgba(0,0,0,0.65)] [text-wrap:balance]">
                月下人狼
              </h1>
              <p className="text-[13px] sm:text-[15.5px] leading-relaxed text-[#E7E0D2] max-w-md drop-shadow-[0_2px_10px_rgba(0,0,0,0.7)]">
                多彩なAIモデルが6〜12人の村で
                <span className="inline-block">騙し合い、</span>
                <span className="inline-block">議論し合う観戦型人狼。</span>
              </p>
            </div>

            {/* Room Selection: Clean underline / tonal tiles (no nested dark boxes!) */}
            <div className="flex flex-col gap-2 w-full max-w-lg">
              <div className="flex items-center justify-between gap-2 text-xs text-[#E7E0D2]">
                <span className="font-medium tracking-wide">舞台を選ぶ</span>
                <button
                  type="button"
                  onClick={() => setShowRoomPicker(true)}
                  className="inline-flex items-center gap-1.5 text-[#F5D68E] hover:text-[#FFE7B0] transition-colors whitespace-nowrap font-medium min-h-[40px] sm:min-h-0 px-1 -mr-1"
                >
                  <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>全{VILLAGE_PRESET_LIST.length}種の一覧</span>
                </button>
              </div>

              <div
                className="grid grid-cols-2 sm:grid-cols-4 gap-2"
                role="group"
                aria-label="人気の部屋構成"
              >
                {QUICK_ROOM_IDS.map((id) => {
                  const preset = VILLAGE_PRESETS[id];
                  const active = villagePreset === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onChangeVillagePreset(id)}
                      aria-pressed={active}
                      className={`relative px-3 py-2 text-left rounded-xl transition-all whitespace-nowrap min-h-[48px] sm:min-h-[52px] backdrop-blur-md ${
                        active
                          ? 'bg-[#F0C975]/20 text-[#FFF4D6] shadow-[inset_0_-2px_0_#F0C975,0_8px_24px_rgba(240,201,117,0.14)]'
                          : 'bg-[#0C0F17]/52 text-[#C8D0DF] hover:bg-[#161C2A]/70 hover:text-[#F6F0E4]'
                      }`}
                    >
                      <div className="font-mono-tabular text-sm font-bold leading-tight">
                        {preset.playerCount}人村
                      </div>
                      <div className="mt-0.5 text-[11px] opacity-85 truncate">
                        {preset.tag}
                      </div>
                    </button>
                  );
                })}
              </div>

              <p className="text-[11.5px] sm:text-[12px] text-[#EDE7DA] leading-relaxed bg-[#090C14]/70 backdrop-blur-md rounded-lg px-3 py-1.5 w-fit max-w-full flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                <span className="font-medium shrink-0">{currentPreset.label}</span>
                <span className="text-[#F6F0E4]/35" aria-hidden="true">—</span>
                {currentPreset.summary.split(' · ').map((token, idx) => (
                  <span key={token} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    {idx > 0 && <span className="text-[#F6F0E4]/30" aria-hidden="true">·</span>}
                    <span>{token}</span>
                  </span>
                ))}
              </p>

              {/* Mobile-first compact cast summary trigger */}
              <button
                type="button"
                onClick={() => setShowRoster(true)}
                className="lg:hidden inline-flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-[#0B0E17]/78 backdrop-blur-md text-xs text-[#F6F0E4] min-h-[42px]"
              >
                <span className="font-mono-tabular truncate">
                  {seats.length}名 · {uniqueModelCount}モデル（{uniqueFamilyCount}系統）同卓
                </span>
                <span className="text-[#F5D68E] font-medium shrink-0 whitespace-nowrap">編成を見る →</span>
              </button>
            </div>

            {/* Primary CTA: Luminous Gold Leaf Gradient + Clean Ghost Secondary */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              {canRunLive ? (
                <>
                  <button
                    type="button"
                    data-start="true"
                    onClick={onStartLive}
                    className="inline-flex items-center justify-center gap-2.5 px-7 py-3.5 rounded-full text-[15px] font-bold transition-all hover:scale-[1.01] active:scale-[0.99] whitespace-nowrap min-h-[52px] text-[#171209] bg-gradient-to-r from-[#F6D78F] via-[#ECC065] to-[#DF9E3C] shadow-[0_10px_34px_rgba(236,192,101,0.34)] hover:brightness-105"
                  >
                    <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                    <span>{currentPreset.playerCount}人村で観戦を始める</span>
                  </button>
                  <button
                    type="button"
                    onClick={onStartReplay}
                    className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-full text-sm font-medium transition-colors whitespace-nowrap min-h-[48px] bg-[#0E121B]/62 backdrop-blur-md text-[#F6F0E4] hover:bg-[#192030]/82 hover:text-[#F5D68E]"
                  >
                    <span>サンプル棋譜を試す</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    data-start="true"
                    onClick={onStartReplay}
                    className="inline-flex items-center justify-center gap-2.5 px-7 py-3.5 rounded-full text-[15px] font-bold transition-all hover:scale-[1.01] whitespace-nowrap min-h-[52px] text-[#171209] bg-gradient-to-r from-[#F6D78F] via-[#ECC065] to-[#DF9E3C] shadow-[0_10px_34px_rgba(236,192,101,0.34)]"
                  >
                    <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                    <span>サンプル棋譜を観戦（無料・すぐ体験）</span>
                  </button>
                  <button
                    type="button"
                    onClick={onStartLive}
                    className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-full text-sm font-medium transition-colors whitespace-nowrap min-h-[48px] bg-[#0B0E17]/78 backdrop-blur-md text-[#CBD5E1] hover:bg-[#192030]/90"
                  >
                    <span>ライブAI対局</span>
                    <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-[#E8913A]/20 text-[#F5B76E]">
                      API設定が必要
                    </span>
                  </button>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 -mt-2">
              <button
                type="button"
                onClick={onOpenSimulation}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-medium transition-colors backdrop-blur-md min-h-[40px] sm:min-h-[34px] ${
                  activeSimProgress?.running
                    ? 'bg-[#F0C975]/20 border border-[#F0C975]/50 text-[#F5D68E]'
                    : 'bg-[#0C1019]/68 text-[#E8D5A8] hover:bg-[#192030]/85 hover:text-[#FFE7B0]'
                }`}
              >
                {activeSimProgress?.running ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                ) : (
                  <Layers className="w-3.5 h-3.5 text-[#F0C975] shrink-0" aria-hidden="true" />
                )}
                <span>
                  {activeSimProgress?.running
                    ? `一括模擬戦 実行中（${activeSimProgress.done}/${activeSimProgress.total}戦）— 進捗を見る`
                    : '一括並列シミュレーション（1戦〜・自動保存）'}
                </span>
              </button>
            </div>

            {liveBlockedReason && (
              <div
                role="status"
                className="rounded-xl bg-[#241912]/78 backdrop-blur-md px-4 py-3 text-xs leading-relaxed text-[#F2DFC2]"
              >
                <span className="font-semibold text-[#F09C42]">事前設定: </span>
                {liveBlockedReason}
              </div>
            )}

            {/* Whisper-quiet Progressive Disclosure Trigger (opens bottom sheet on mobile, inline on desktop!) */}
            <div className="max-w-lg">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                aria-expanded={showAdvanced}
                className="w-full py-2 flex items-center justify-between gap-3 text-left border-t border-[#F6F0E4]/16 hover:border-[#F0C975]/50 transition-colors min-h-[44px]"
              >
                <div className="min-w-0">
                  <span className="text-xs font-medium text-[#F6F0E4]">
                    詳細設定（モデル・進行ルール）
                  </span>
                  <span className="block sm:inline sm:ml-2.5 text-[11px] text-[#C8D0DF] truncate font-mono-tabular">
                    {currentModeOption.label} · {maxDiscussionRounds}周 · {discussionTimeLimitSec}秒
                  </span>
                </div>
                <span className="shrink-0 text-[#F0C975] inline-flex items-center gap-1 text-[11px] font-medium">
                  <span className="lg:hidden">開く</span>
                  {showAdvanced && !isMobileViewport ? (
                    <ChevronUp className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-4 h-4" aria-hidden="true" />
                  )}
                </span>
              </button>

              {showAdvanced && !isMobileViewport && (
                <div
                  ref={advancedPanelRef}
                  className="mt-2 scroll-mb-8 rounded-2xl bg-[#0D111A]/88 backdrop-blur-lg p-4 border border-[#F6F0E4]/10"
                >
                  {renderAdvancedSettingsBody(false)}
                </div>
              )}
            </div>
          </div>

          {/* Right (Desktop): Feather-light Translucent Cast List (never hides the glowing lantern village!) */}
          <aside
            aria-label="現在の村の参加予定モデル"
            className="hidden lg:flex flex-col gap-3 w-full"
          >
            <div className="flex items-center justify-between gap-2 rounded-xl bg-[#0B0E17]/76 backdrop-blur-md px-3.5 py-2">
              <h2 className="font-display text-sm font-bold text-[#F9F4E8]">
                登場メンバー（{seats.length}名）
              </h2>
              <button
                type="button"
                onClick={() => onChangeMatchMode(matchMode)}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#F5D68E] hover:text-[#FFE7B0] transition-colors whitespace-nowrap"
              >
                <Shuffle className="w-3.5 h-3.5" aria-hidden="true" />
                <span>シャッフル</span>
              </button>
            </div>

            <div className="rounded-2xl bg-[#0B0E17]/48 backdrop-blur-md px-4 py-3 grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
              {seats.map((seat) => {
                const fam = MODEL_FAMILY_META[getModelFamily(seat.modelId, seat.modelLabel)];
                return (
                  <div key={seat.seatIndex} className="min-w-0">
                    <div className="flex items-baseline justify-between gap-1.5">
                      <span className="font-display font-bold text-[#F9F4E8] truncate">
                        {seat.name}
                      </span>
                      <span className={`text-[10px] font-medium shrink-0 ${fam.textClass}`}>
                        {fam.label.split(' ')[0]}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#C8D0DF] truncate">
                      {seat.modelLabel}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between text-[11.5px] text-[#F6F0E4] bg-[#0B0E17]/78 backdrop-blur-md rounded-xl px-3.5 py-2">
              <span className="font-mono-tabular">
                {uniqueModelCount}種 · {uniqueFamilyCount}系統が同卓
              </span>
              <button
                type="button"
                onClick={() => setShowRoster(true)}
                className="text-[#F5D68E] font-medium hover:underline underline-offset-4"
              >
                個別変更
              </button>
            </div>
          </aside>
        </div>
      </div>

      {/* High-contrast Scrim Footer */}
      <footer className="relative z-10 px-5 sm:px-12 lg:px-16 pb-[max(0.9rem,env(safe-area-inset-bottom))] pt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#EDE7DA]">
        <span className="hidden sm:inline bg-[#090C14]/76 backdrop-blur-md rounded-full px-3.5 py-1">
          Enter 開始 · Space 再生/停止 · → 次の手 · G 神視点 · M 消音
        </span>
        <span className="bg-[#090C14]/76 backdrop-blur-md rounded-full px-3 py-1">
          {currentPreset.label} · {currentPreset.tag}
        </span>
      </footer>

      {/* Room Picker Modal */}
      {showRoomPicker && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#06080E]/82 backdrop-blur-sm p-2.5 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="room-picker-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowRoomPicker(false);
          }}
        >
          <div className="w-full max-w-4xl max-h-[90dvh] rounded-2xl border border-[#F6F0E4]/14 bg-[#111520] shadow-2xl flex flex-col overflow-hidden">
            <div className="px-4 sm:px-6 py-4 border-b border-[#F6F0E4]/10 flex items-center justify-between gap-4 shrink-0">
              <div>
                <h2 id="room-picker-title" className="font-display text-lg sm:text-xl font-bold text-[#F6F0E4]">
                  舞台の構成を選ぶ（全{VILLAGE_PRESET_LIST.length}種）
                </h2>
                <p className="mt-0.5 text-xs text-[#A6B0C3]">
                  定番の6人村から、共有者・妖狐・ハンター入りの12人村まで選べます。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowRoomPicker(false)}
                aria-label="部屋選択を閉じる"
                className="p-2 rounded-full text-[#A6B0C3] hover:text-[#F6F0E4] hover:bg-[#F6F0E4]/10 transition-colors min-w-[44px] min-h-[44px] flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto log-scroll p-4 sm:p-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-stretch">
              {VILLAGE_PRESET_LIST.map((preset) => {
                const selected = preset.id === villagePreset;
                const counts = countFaction(preset.roles);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      onChangeVillagePreset(preset.id);
                      setShowRoomPicker(false);
                    }}
                    aria-pressed={selected}
                    className={`h-auto w-full shrink-0 text-left rounded-2xl p-4 transition-colors flex flex-col gap-2.5 overflow-hidden ${
                      selected
                        ? 'bg-[#F0C975]/16 shadow-[inset_0_0_0_1px_rgba(240,201,117,0.68)]'
                        : 'bg-[#171C2B] hover:bg-[#1F2538]'
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2 w-full">
                      <span className="font-display text-base font-bold text-[#F6F0E4] leading-snug">
                        {preset.label}
                      </span>
                      <span className="text-[11px] font-medium text-[#F5D68E] whitespace-nowrap shrink-0">
                        {preset.tag}
                      </span>
                    </div>

                    <p className="text-xs text-[#C8D0DF] leading-relaxed w-full">
                      {preset.description}
                    </p>

                    <div className="pt-2 border-t border-[#F6F0E4]/10 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono-tabular w-full">
                      <span className="text-[#F5D68E]">村人側 {counts.village}</span>
                      <span className="text-[#F6F0E4]/25" aria-hidden="true">·</span>
                      <span className="text-[#F0888C]">人狼側 {counts.wolf}</span>
                      {counts.fox > 0 && (
                        <>
                          <span className="text-[#F6F0E4]/25" aria-hidden="true">·</span>
                          <span className="text-[#C79BFF]">妖狐 {counts.fox}</span>
                        </>
                      )}
                    </div>

                    <div className="text-[11px] text-[#9AA6BD] leading-relaxed w-full">
                      {preset.summary}
                    </div>
                  </button>
                );
              })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Model Roster Modal */}
      {showRoster && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#06080E]/82 backdrop-blur-sm p-2.5 sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-labelledby="roster-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowRoster(false);
          }}
        >
          <div className="w-full max-w-4xl rounded-2xl border border-[#F6F0E4]/14 bg-[#111520] shadow-2xl overflow-hidden flex flex-col max-h-[90dvh]">
            <div className="px-4 sm:px-6 py-4 border-b border-[#F6F0E4]/10 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h2 id="roster-title" className="font-display text-lg sm:text-xl font-bold text-[#F6F0E4]">
                  モデル編成（{seats.length}名）
                </h2>
                <p className="mt-0.5 text-xs text-[#A6B0C3]">
                  {uniqueModelCount}種・{uniqueFamilyCount}系統を配置中。各席のモデルを自由に変更できます。
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onChangeMatchMode(matchMode)}
                  aria-label="自動再編成"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium text-[#F5D68E] bg-[#F0C975]/14 hover:bg-[#F0C975]/24 transition-colors whitespace-nowrap min-h-[44px] sm:min-h-[36px]"
                >
                  <Shuffle className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">自動再編成</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowRoster(false)}
                  aria-label="モデル編成を閉じる"
                  className="p-2 rounded-full text-[#A6B0C3] hover:text-[#F6F0E4] hover:bg-[#F6F0E4]/10 transition-colors min-w-[44px] min-h-[44px] flex items-center justify-center"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto log-scroll p-4 sm:p-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {seats.map((seat) => {
                const pMeta = PROVIDER_META[seat.provider];
                const famMeta = MODEL_FAMILY_META[getModelFamily(seat.modelId, seat.modelLabel)];
                const pool =
                  seat.provider === 'cloudflare'
                    ? cfModels
                    : seat.provider === 'nvidia'
                      ? nvModels
                      : seat.provider === 'google'
                        ? googleModels
                        : orModels;
                return (
                  <div
                    key={seat.seatIndex}
                    className="rounded-xl bg-[#171C2B] p-3.5 flex flex-col gap-2 shrink-0"
                  >
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <div className="flex items-baseline gap-1.5 min-w-0">
                        <span className="font-display text-sm font-bold text-[#F6F0E4] truncate">
                          {seat.name}
                        </span>
                        <span className={`text-[10px] font-medium truncate ${famMeta.textClass}`}>
                          {famMeta.label}
                        </span>
                      </div>
                      <span className="text-[10.5px] font-medium text-[#A8B4C9] shrink-0">
                        {pMeta.label}経由
                      </span>
                    </div>
                    <label htmlFor={`seat-model-${seat.seatIndex}`} className="sr-only">
                      {seat.name} の使用モデル
                    </label>
                    <select
                      id={`seat-model-${seat.seatIndex}`}
                      value={seat.modelId}
                      onChange={(e) => onUpdateSeatModel(seat.seatIndex, e.target.value)}
                      className="w-full rounded-lg border border-[#F6F0E4]/14 bg-[#0D1018] pl-3 pr-9 py-2.5 sm:py-2 text-base sm:text-xs text-[#F6F0E4] focus:outline-2 focus:outline-[#F0C975] min-h-[44px] sm:min-h-0"
                    >
                      {pool.map((model) => (
                        <option key={model.id} value={model.id}>
                          {model.label}（{model.note}）
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
              </div>
            </div>

            <div className="px-4 sm:px-6 py-3.5 border-t border-[#F6F0E4]/10 flex justify-end shrink-0 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
              <button
                type="button"
                onClick={() => setShowRoster(false)}
                className="px-7 py-2.5 rounded-full text-xs font-bold bg-[#F0C975] text-[#141008] hover:brightness-105 transition-all min-h-[44px] sm:min-h-[38px]"
              >
                完了
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Detailed Settings Bottom Sheet */}
      {showAdvanced && isMobileViewport && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end bg-[#05070C]/80 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="mobile-settings-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowAdvanced(false);
          }}
        >
          <div className="max-h-[88dvh] w-full rounded-t-3xl border-t border-[#F6F0E4]/16 bg-[#111520] shadow-2xl flex flex-col overflow-hidden animate-soft-rise">
            <div className="flex flex-col items-center pt-2.5 pb-3 px-4 border-b border-[#F6F0E4]/10 shrink-0">
              <span className="w-10 h-1 rounded-full bg-[#F6F0E4]/25 mb-2.5" aria-hidden="true" />
              <div className="w-full flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 id="mobile-settings-title" className="font-display text-base font-bold text-[#F6F0E4]">
                    詳細設定（モデル・進行ルール）
                  </h2>
                  <p className="text-[11px] font-mono-tabular text-[#A6B0C3] mt-0.5 truncate">
                    {currentModeOption.label} · {maxDiscussionRounds}周 · {discussionTimeLimitSec}秒
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAdvanced(false)}
                  aria-label="詳細設定を閉じる"
                  className="p-2 rounded-full text-[#A6B0C3] hover:text-[#F6F0E4] hover:bg-[#F6F0E4]/10 transition-colors min-w-[44px] min-h-[44px] flex items-center justify-center shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto log-scroll p-4">
              {renderAdvancedSettingsBody(true)}
            </div>

            <div className="px-4 pt-3 pb-[max(0.9rem,env(safe-area-inset-bottom))] border-t border-[#F6F0E4]/10 bg-[#0D111A] shrink-0">
              <button
                type="button"
                onClick={() => setShowAdvanced(false)}
                className="w-full h-12 rounded-full text-sm font-bold bg-[#F0C975] text-[#141008] hover:brightness-105 transition-all"
              >
                完了
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
