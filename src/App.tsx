import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BellOff,
  BellRing,
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  FastForward,
  Footprints,
  Headphones,
  HelpCircle,
  Leaf,
  Moon,
  Pause,
  Play,
  SlidersHorizontal,
  Smartphone,
  Speaker,
  Sparkles,
  SunMedium,
  Volume2,
  Waves
} from 'lucide-react';
import {
  DEFAULT_CONFIG,
  DEFAULT_LAYER_MIX,
  DEFAULT_PEQ_BANDS,
  DEFAULT_ROOM_PROPS,
  HARDWARE_PROFILE_LIST,
  HARDWARE_PROFILE_MAP,
  POD_SCENE_IDS,
  SCENE_CATALOG,
  normalizeSceneId,
  type AuditionStage,
  type AudioRuntimeState,
  type DisplayMode,
  type ExportProgress,
  type HardwareProfile,
  type LayerMix,
  type NatureMix,
  type NatureTrackId,
  type PeqBand,
  type PodSceneId,
  type RoomPropsState,
  type SceneId,
  type SleepScheduleConfig,
  type SoundPreset,
  type VisualControlState,
  type VisualRenderMode
} from './types';
import { AudioEngine } from './audio/AudioEngine';
import {
  evaluateTimelineAt,
  formatClockTime,
  formatDurationMs,
  resolveNightTimeline
} from './audio/curveMath';
import { NATURE_TRACKS, POD_PRESET_MAP } from './audio/natureCatalog';
import { exportNightAudio } from './audio/offlineExporter';
import { LowPowerShaderEngine } from './visuals/LowPowerShaderEngine';
import type { RoomSwitchKey } from './visuals/pod3d/PodMaterialsAndGI';
import { TimelineCurve } from './components/TimelineCurve';
import { SpectrumHud } from './components/SpectrumHud';
import { IpadPreflightDrawer } from './components/IpadPreflightDrawer';
import { OledBlackoutOverlay } from './components/OledBlackoutOverlay';
import { WakeAlarmOverlay } from './components/WakeAlarmOverlay';
import { OnboardingGuide } from './components/OnboardingGuide';

const STORAGE_KEY = 'abyssmask_v4_state';
const PREV_STORAGE_KEY = 'abyssmask_v3_1_state';
const LEGACY_STORAGE_KEY = 'abyssmask_v3_state';
const ONBOARDING_KEY = 'abyssmask_onboarding_v1_done';
const VALID_NATURE_IDS = new Set<string>(NATURE_TRACKS.map((t) => t.id));
const HUD_IDLE_HIDE_MS = 5000;

const STAGE_VOL_META: ReadonlyArray<{
  stage: AuditionStage;
  label: string;
  field: 'fallAsleepDb' | 'deepDb' | 'shieldDb';
  isAmber: boolean;
}> = [
  { stage: 'fall-asleep', label: '入睡音量', field: 'fallAsleepDb', isAmber: false },
  { stage: 'deep-sleep', label: '熟睡谷底', field: 'deepDb', isAmber: false },
  { stage: 'shield', label: '抗震护盾', field: 'shieldDb', isAmber: true }
];

function fmtSignedDb(db: number): string {
  const r = Math.round(db);
  return `${r > 0 ? `+${r}` : r} dB`;
}

function renderOutputIcon(profile: HardwareProfile, size = 14) {
  if (profile === 'ipad-speakers') return <Smartphone size={size} />;
  if (profile === 'desktop-speakers') return <Speaker size={size} />;
  return <Headphones size={size} />;
}

function readOnboardingDone(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(ONBOARDING_KEY) === '1';
  } catch {
    return true;
  }
}

interface ActiveVisualEngineHandle {
  setState: (partial: Partial<VisualControlState>) => void;
  setRoomProps: (partial: Partial<RoomPropsState>) => void;
  getCompilerLog: () => { ok: boolean; hasWebGL2: boolean };
  dispose: () => void;
}

interface PersistedState {
  config?: Partial<SleepScheduleConfig>;
  hardwareProfile?: HardwareProfile;
  layerMix?: Partial<LayerMix>;
  natureMix?: Record<string, number>;
  peqBands?: PeqBand[];
  roomProps?: Partial<RoomPropsState>;
  visualMode?: VisualRenderMode;
  hasExplicitNatureMix?: boolean;
}

function sanitizeNatureMix(raw?: Record<string, number>): NatureMix {
  if (!raw || typeof raw !== 'object') return {};
  const out: NatureMix = {};
  for (const [k, v] of Object.entries(raw)) {
    if (VALID_NATURE_IDS.has(k) && typeof v === 'number' && Number.isFinite(v) && v > 0.005) {
      out[k as NatureTrackId] = Math.min(1, Math.max(0, v));
    }
  }
  return out;
}

function loadPersisted(): PersistedState {
  try {
    const currentRaw = window.localStorage.getItem(STORAGE_KEY);
    if (currentRaw) {
      return JSON.parse(currentRaw) as PersistedState;
    }
    const prevRaw =
      window.localStorage.getItem(PREV_STORAGE_KEY) ??
      window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!prevRaw) return {};
    const parsed = JSON.parse(prevRaw) as PersistedState;
    if (parsed.config && typeof parsed.config === 'object') {
      const cfg = { ...parsed.config };
      if (cfg.masterVolume === 0.85) cfg.masterVolume = 1.0;
      if (cfg.fallAsleepDb === -6) cfg.fallAsleepDb = 0;
      if (cfg.deepDb === -13) cfg.deepDb = -6;
      parsed.config = cfg;
    }
    // Upgrade legacy default layerMix so bespoke pod textures shine cleanly
    if (
      parsed.layerMix &&
      parsed.layerMix.subBed === 1.0 &&
      parsed.layerMix.organicBed === 0.9
    ) {
      parsed.layerMix = { ...DEFAULT_LAYER_MIX };
    }
    return parsed;
  } catch {
    return {};
  }
}

function makeInitialPreviewStart(sleepTime: string): number {
  const parts = (sleepTime || '23:00').split(':');
  const h = Number.parseInt(parts[0] ?? '23', 10);
  const m = Number.parseInt(parts[1] ?? '0', 10);
  const d = new Date();
  d.setHours(Number.isFinite(h) ? h : 23, Number.isFinite(m) ? m : 0, 0, 0);
  return d.getTime();
}

function formatSwitchToast(next: RoomPropsState, key: RoomSwitchKey): string {
  switch (key) {
    case 'lamp':
      return next.lampLevel <= 0.02
        ? '床头暖灯 已关闭'
        : `床头暖灯 ${Math.round(next.lampLevel * 100)}%`;
    case 'curtain':
      return next.curtainClose >= 0.05
        ? `遮光帘 ${Math.round(next.curtainClose * 100)}% · 窗外高频已隔音柔化`
        : '遮光帘 全开 · 窗外声景直通';
    case 'weather': {
      const tier =
        next.weatherIntensity >= 0.85
          ? '浓烈'
          : next.weatherIntensity >= 0.45
            ? '标准'
            : '微澜';
      return `窗外天气 ${tier}`;
    }
    case 'clock':
      return next.clockMode === 'off'
        ? '床头微钟 已熄灭'
        : next.clockMode === 'countdown'
          ? '床头微钟 唤醒倒计时'
          : '床头微钟 当前时间';
  }
}

const INITIAL_AUDIO_STATE: AudioRuntimeState = {
  isPlaying: false,
  usingFallback: false,
  contextState: 'suspended',
  sampleRate: 48000,
  timeWarpActive: false,
  timeWarpAutoAdvance: false,
  warpProgress01: 0,
  auditionStage: null,
  timeline: null,
  resolvedTimeline: null,
  clockDriftSec: 0,
  lowBandEnergy: 0.14,
  midBandEnergy: 0.1,
  peakDb: -75,
  keepAlive: {
    audioSession: 'unknown',
    wakeLock: 'released',
    mediaSession: false,
    charging: null,
    batteryLevel: null
  },
  customStemName: null,
  sweepActive: false,
  sweepFreqHz: 63,
  lastError: null,
  curtainOcclusion: 0,
  alarmRinging: false,
  alarmIsPreview: false,
  alarmSnoozeUntilMs: null,
  auditionScene: null
};

const INITIAL_EXPORT_PROGRESS: ExportProgress = {
  active: false,
  stage: '',
  percent: 0,
  backend: 'idle'
};

export default function App() {
  const persisted = useMemo(() => loadPersisted(), []);

  const [config, setConfig] = useState<SleepScheduleConfig>(() => {
    const merged: SleepScheduleConfig = {
      ...DEFAULT_CONFIG,
      ...(persisted.config ?? {})
    };
    const autoMorphShieldScene = Boolean(merged.autoMorphShieldScene);
    const sleepScene = normalizeSceneId(merged.sleepScene);
    const shieldScene = autoMorphShieldScene ? normalizeSceneId(merged.shieldScene) : sleepScene;
    return {
      ...merged,
      autoMorphShieldScene,
      sleepScene,
      shieldScene
    };
  });
  const [hardwareProfile, setHardwareProfile] = useState<HardwareProfile>(
    persisted.hardwareProfile ?? 'ipad-speakers'
  );
  const [layerMix, setLayerMix] = useState<LayerMix>({
    ...DEFAULT_LAYER_MIX,
    ...(persisted.layerMix ?? {})
  });
  const [natureMix, setNatureMix] = useState<NatureMix>(() => {
    const saved = sanitizeNatureMix(persisted.natureMix);
    if (persisted.hasExplicitNatureMix || Object.keys(saved).length > 0) {
      return saved;
    }
    const initPod = normalizeSceneId(persisted.config?.sleepScene ?? DEFAULT_CONFIG.sleepScene);
    return { ...POD_PRESET_MAP[initPod].natureMix };
  });
  const [peqBands, setPeqBands] = useState<PeqBand[]>(
    Array.isArray(persisted.peqBands) && persisted.peqBands.length === 3
      ? persisted.peqBands
      : DEFAULT_PEQ_BANDS
  );
  const [roomProps, setRoomProps] = useState<RoomPropsState>(() => ({
    ...DEFAULT_ROOM_PROPS,
    ...(persisted.roomProps ?? {})
  }));
  const [visualMode, setVisualMode] = useState<VisualRenderMode>(
    persisted.visualMode === 'shader25d' ? 'shader25d' : '3d'
  );

  const [displayMode, setDisplayMode] = useState<DisplayMode>('vivid');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'nature' | 'tuning'>('nature');
  const [sceneEditSlot, setSceneEditSlot] = useState<'sleep' | 'shield'>('sleep');
  const [previewScene, setPreviewScene] = useState<PodSceneId>(() =>
    normalizeSceneId(persisted.config?.sleepScene ?? DEFAULT_CONFIG.sleepScene)
  );
  const [hasWebGL2, setHasWebGL2] = useState(true);
  const [audioState, setAudioState] = useState<AudioRuntimeState>(INITIAL_AUDIO_STATE);
  const [exportProgress, setExportProgress] = useState<ExportProgress>(INITIAL_EXPORT_PROGRESS);
  const [nowClockMs, setNowClockMs] = useState(() => Date.now());
  const [footstepHint, setFootstepHint] = useState(false);
  const [hudImmersive, setHudImmersive] = useState(false);
  const [hudPinned, setHudPinned] = useState(false);
  const [roomToast, setRoomToast] = useState<string | null>(null);
  const [onboardingOpen, setOnboardingOpen] = useState(() => !readOnboardingDone());
  const [outputMenuOpen, setOutputMenuOpen] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const visualRef = useRef<ActiveVisualEngineHandle | null>(null);
  const audioRef = useRef<AudioEngine | null>(null);
  const outputMenuRef = useRef<HTMLDivElement | null>(null);
  const pulseTimerRef = useRef<number[]>([]);
  const toastTimerRef = useRef<number | null>(null);
  const idleTimerRef = useRef<number | null>(null);
  const impulseStartRef = useRef<number>(0);
  const wakeGuardUntilRef = useRef<number>(0);
  const configRef = useRef<SleepScheduleConfig>(config);
  configRef.current = config;
  const layerMixRef = useRef<LayerMix>(layerMix);
  layerMixRef.current = layerMix;
  const natureMixRef = useRef<NatureMix>(natureMix);
  natureMixRef.current = natureMix;

  const armWakeGuard = useCallback((ms = 700) => {
    wakeGuardUntilRef.current = Math.max(wakeGuardUntilRef.current, performance.now() + ms);
  }, []);

  const showToast = useCallback((msg: string) => {
    setRoomToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setRoomToast(null);
      toastTimerRef.current = null;
    }, 2400);
  }, []);

  const canAutoHideHud =
    displayMode !== 'blackout' &&
    !drawerOpen &&
    !hudPinned &&
    !audioState.sweepActive &&
    !audioState.alarmRinging &&
    !exportProgress.active &&
    !onboardingOpen &&
    !outputMenuOpen;

  useEffect(() => {
    if (!outputMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (outputMenuRef.current && !outputMenuRef.current.contains(e.target as Node)) {
        setOutputMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOutputMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [outputMenuOpen]);

  const handleCloseOnboarding = useCallback(() => {
    setOnboardingOpen(false);
    try {
      window.localStorage.setItem(ONBOARDING_KEY, '1');
    } catch {
      // Ignore storage quota errors in private browsing
    }
  }, []);

  const resetHudIdleTimer = useCallback(() => {
    setHudImmersive(false);
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
    if (!canAutoHideHud) return;
    idleTimerRef.current = window.setTimeout(() => {
      setHudImmersive(true);
      idleTimerRef.current = null;
    }, HUD_IDLE_HIDE_MS);
  }, [canAutoHideHud]);

  useEffect(() => {
    if (!canAutoHideHud) {
      setHudImmersive(false);
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      return;
    }
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
    }
    idleTimerRef.current = window.setTimeout(() => {
      setHudImmersive(true);
      idleTimerRef.current = null;
    }, HUD_IDLE_HIDE_MS);
    return () => {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
    };
  }, [canAutoHideHud]);

  // Auto-wake display from OLED blackout / dim whenever continuous morning alarm starts ringing!
  useEffect(() => {
    if (audioState.alarmRinging) {
      if (displayMode === 'blackout') setDisplayMode('vivid');
      setHudImmersive(false);
    }
  }, [audioState.alarmRinging, displayMode]);

  // Persist user preferences locally (zero backend)
  useEffect(() => {
    try {
      const payload: PersistedState = {
        config,
        hardwareProfile,
        layerMix,
        natureMix,
        peqBands,
        roomProps,
        visualMode,
        hasExplicitNatureMix: true
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota errors in private browsing
    }
  }, [config, hardwareProfile, layerMix, natureMix, peqBands, roomProps, visualMode]);

  // Minute-aligned wall clock refresh
  useEffect(() => {
    let intervalId: number | null = null;
    const msUntilNextMinute = 60_000 - (Date.now() % 60_000) + 50;
    const timeoutId = window.setTimeout(() => {
      setNowClockMs(Date.now());
      intervalId = window.setInterval(() => setNowClockMs(Date.now()), 60_000);
    }, msUntilNextMinute);
    return () => {
      window.clearTimeout(timeoutId);
      if (intervalId !== null) window.clearInterval(intervalId);
    };
  }, []);

  // Initialize Visual Engine: lazily load Three.js 3D Engine OR ultra-lightweight 2.5D Shader Engine!
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    let mountedEngine: ActiveVisualEngineHandle | null = null;

    const initVisual = async () => {
      if (visualMode === 'shader25d') {
        const engine = new LowPowerShaderEngine(canvas, {
          scene: previewScene,
          secondaryScene: config.shieldScene,
          morphMix: 0,
          dimming: displayMode === 'blackout' ? 0 : displayMode === 'dim' ? 0.06 : 1.0,
          fpsCap: displayMode === 'blackout' ? 0 : displayMode === 'dim' ? 10 : 20,
          loopDurationSec: 30,
          roomProps,
          onBlankCanvasTap: () => {
            if (idleTimerRef.current !== null) {
              window.clearTimeout(idleTimerRef.current);
              idleTimerRef.current = null;
            }
            setHudImmersive((prev) => !prev);
          }
        });
        if (cancelled) {
          engine.dispose();
          return;
        }
        mountedEngine = engine;
        visualRef.current = engine;
        const log = engine.getCompilerLog();
        setHasWebGL2(log.hasWebGL2 && log.ok);
      } else {
        const { SleepVisualEngine } = await import('./visuals/SleepVisualEngine');
        if (cancelled || !canvasRef.current) return;
        const engine = new SleepVisualEngine(canvasRef.current, {
          scene: previewScene,
          secondaryScene: config.shieldScene,
          morphMix: 0,
          dimming: displayMode === 'blackout' ? 0 : displayMode === 'dim' ? 0.06 : 1.0,
          fpsCap: displayMode === 'blackout' ? 0 : displayMode === 'dim' ? 12 : 60,
          loopDurationSec: 30,
          roomProps,
          onRoomPropsChange: (nextProps, changedKey) => {
            setRoomProps(nextProps);
            if (changedKey === 'curtain') {
              audioRef.current?.setOcclusion(nextProps.curtainClose);
            } else if (changedKey === 'weather') {
              audioRef.current?.setWeatherIntensity(nextProps.weatherIntensity);
            }
            showToast(formatSwitchToast(nextProps, changedKey));
          },
          onBlankCanvasTap: () => {
            if (idleTimerRef.current !== null) {
              window.clearTimeout(idleTimerRef.current);
              idleTimerRef.current = null;
            }
            setHudImmersive((prev) => !prev);
          }
        });
        if (cancelled) {
          engine.dispose();
          return;
        }
        mountedEngine = engine;
        visualRef.current = engine;
        const log = engine.getCompilerLog();
        setHasWebGL2(log.hasWebGL2 && log.ok);
      }
    };

    void initVisual();

    return () => {
      cancelled = true;
      mountedEngine?.dispose();
      if (visualRef.current === mountedEngine) {
        visualRef.current = null;
      }
    };
  }, [visualMode]);

  // When waking HUD via blank tap, re-arm 5s idle timer
  useEffect(() => {
    if (!hudImmersive && canAutoHideHud) {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
      }
      idleTimerRef.current = window.setTimeout(() => {
        setHudImmersive(true);
        idleTimerRef.current = null;
      }, HUD_IDLE_HIDE_MS);
    }
  }, [hudImmersive, canAutoHideHud]);

  // Initialize Pure-Code Physical Audio Engine synced with persisted user settings
  useEffect(() => {
    const engine = new AudioEngine({
      onStateChange: (next) => setAudioState(next)
    });
    engine.updateConfig(config);
    engine.setHardwareProfile(hardwareProfile);
    engine.setLayerMix(layerMix);
    engine.setPeqBands(peqBands);
    engine.setOcclusion(roomProps.curtainClose);
    engine.setWeatherIntensity(roomProps.weatherIntensity);
    engine.setNatureMix(natureMix);
    audioRef.current = engine;
    return () => {
      pulseTimerRef.current.forEach((t) => window.clearTimeout(t));
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      engine.dispose();
      audioRef.current = null;
    };
  }, []);

  const staticResolved = useMemo(() => {
    return resolveNightTimeline(makeInitialPreviewStart(config.sleepTime), config);
  }, [config]);

  const staticEval = useMemo(() => {
    return evaluateTimelineAt(staticResolved.startMs, staticResolved, config);
  }, [staticResolved, config]);

  const activeResolved = audioState.resolvedTimeline ?? staticResolved;
  const activeEval = audioState.timeline ?? staticEval;

  const clockDisplay =
    audioState.timeWarpActive && audioState.timeline
      ? formatClockTime(audioState.timeline.wallMs)
      : formatClockTime(nowClockMs);

  const effectiveDisplayScene: PodSceneId = useMemo(() => {
    if (audioState.auditionScene) return audioState.auditionScene;
    if (config.autoMorphShieldScene && audioState.isPlaying && audioState.timeline) {
      return normalizeSceneId(
        audioState.timeline.morphMix >= 0.5 ? config.shieldScene : config.sleepScene
      );
    }
    return normalizeSceneId(config.autoMorphShieldScene ? previewScene : config.sleepScene);
  }, [
    audioState.auditionScene,
    audioState.isPlaying,
    audioState.timeline,
    config.autoMorphShieldScene,
    config.shieldScene,
    config.sleepScene,
    previewScene
  ]);

  // Sync visual engine with display mode, stage, morph, audition, and energy
  useEffect(() => {
    const visual = visualRef.current;
    if (!visual) return;

    const dimming = displayMode === 'blackout' ? 0 : displayMode === 'dim' ? 0.06 : 1.0;
    const fpsCap =
      displayMode === 'blackout'
        ? 0
        : displayMode === 'dim'
          ? visualMode === 'shader25d'
            ? 10
            : 12
          : visualMode === 'shader25d'
            ? 20
            : 60;
    const stage = audioState.isPlaying && audioState.timeline ? audioState.timeline.stage : 'idle';

    if (audioState.auditionScene) {
      visual.setState({
        scene: audioState.auditionScene,
        secondaryScene: audioState.auditionScene,
        morphMix: 0,
        dimming,
        fpsCap,
        lowEnergy: audioState.lowBandEnergy,
        midEnergy: audioState.midBandEnergy,
        stage,
        roomProps
      });
    } else if (audioState.isPlaying && audioState.timeline) {
      const morphAllowed = Boolean(config.autoMorphShieldScene);
      visual.setState({
        scene: config.sleepScene,
        secondaryScene: morphAllowed ? config.shieldScene : config.sleepScene,
        morphMix: morphAllowed ? audioState.timeline.morphMix : 0,
        dimming,
        fpsCap,
        lowEnergy: audioState.lowBandEnergy,
        midEnergy: audioState.midBandEnergy,
        stage,
        roomProps
      });
    } else {
      const idleScene = config.autoMorphShieldScene
        ? previewScene
        : normalizeSceneId(config.sleepScene);
      visual.setState({
        scene: idleScene,
        secondaryScene: idleScene,
        morphMix: 0,
        dimming,
        fpsCap,
        lowEnergy: 0.14,
        midEnergy: 0.1,
        stage,
        roomProps
      });
    }
  }, [
    visualMode,
    displayMode,
    previewScene,
    config.autoMorphShieldScene,
    config.sleepScene,
    config.shieldScene,
    audioState.auditionScene,
    audioState.isPlaying,
    audioState.timeline,
    audioState.lowBandEnergy,
    audioState.midBandEnergy,
    roomProps
  ]);

  // Sync diegetic 1900K bedside micro-clock & stage label into 3D pods
  useEffect(() => {
    const stageTag = audioState.isPlaying ? activeEval.stageLabel : '待命护盾';
    const nextClock =
      roomProps.clockMode === 'countdown' && audioState.isPlaying
        ? formatDurationMs(activeEval.remainingMs)
        : clockDisplay;
    visualRef.current?.setRoomProps({
      clockText: nextClock,
      stageTag
    });
  }, [
    clockDisplay,
    roomProps.clockMode,
    audioState.isPlaying,
    activeEval.stageLabel,
    activeEval.remainingMs
  ]);

  const handleConfigChange = useCallback((patch: Partial<SleepScheduleConfig>) => {
    const prev = configRef.current;
    const next: SleepScheduleConfig = { ...prev, ...patch };
    const allowMorph = Boolean(next.autoMorphShieldScene);
    const sleepPod = normalizeSceneId(next.sleepScene);
    next.sleepScene = sleepPod;
    next.shieldScene = allowMorph ? normalizeSceneId(next.shieldScene) : sleepPod;
    configRef.current = next;
    setConfig(next);
    if (!allowMorph) {
      setSceneEditSlot('sleep');
      setPreviewScene(sleepPod);
      audioRef.current?.setAuditionScene(null);
    }
    audioRef.current?.updateConfig(next);
  }, []);

  const handleHardwareChange = useCallback((profile: HardwareProfile) => {
    setHardwareProfile(profile);
    audioRef.current?.setHardwareProfile(profile);
  }, []);

  const handleLayerMixChange = useCallback((patch: Partial<LayerMix>) => {
    const next: LayerMix = { ...layerMixRef.current, ...patch };
    layerMixRef.current = next;
    setLayerMix(next);
    audioRef.current?.setLayerMix(next);
  }, []);

  const handleNatureTrackChange = useCallback(
    async (id: NatureTrackId, value: number) => {
      const next: NatureMix = { ...natureMixRef.current, [id]: value };
      if (value <= 0.005) delete next[id];
      natureMixRef.current = next;
      setNatureMix(next);
      audioRef.current?.setNatureMix(next);
      if (value > 0.01 && !audioState.isPlaying && audioRef.current) {
        audioRef.current.setOcclusion(roomProps.curtainClose);
        await audioRef.current.start(configRef.current, hardwareProfile, layerMixRef.current, peqBands);
      }
    },
    [audioState.isPlaying, hardwareProfile, peqBands, roomProps.curtainClose]
  );

  const handleApplyPreset = useCallback(
    async (preset: SoundPreset) => {
      if (performance.now() < wakeGuardUntilRef.current) return;
      const sleepPod = normalizeSceneId(preset.sleepScene);
      const shieldPod = config.autoMorphShieldScene
        ? normalizeSceneId(preset.shieldScene)
        : sleepPod;
      const nextConfig: SleepScheduleConfig = {
        ...config,
        sleepScene: sleepPod,
        shieldScene: shieldPod
      };
      const nextRoom: RoomPropsState = {
        ...roomProps,
        lampLevel: preset.defaultLampLevel,
        weatherIntensity: preset.defaultWeatherIntensity
      };
      setConfig(nextConfig);
      setSceneEditSlot('sleep');
      setPreviewScene(sleepPod);
      setNatureMix({ ...preset.natureMix });
      setRoomProps(nextRoom);
      audioRef.current?.setAuditionScene(null);
      audioRef.current?.updateConfig(nextConfig);
      audioRef.current?.setNatureMix(preset.natureMix);
      audioRef.current?.setWeatherIntensity(nextRoom.weatherIntensity);
      audioRef.current?.setOcclusion(nextRoom.curtainClose);
      showToast(`${preset.name} · ${preset.signatureTags.slice(0, 3).join(' + ')}`);
      if (!audioState.isPlaying && audioRef.current) {
        await audioRef.current.start(nextConfig, hardwareProfile, layerMix, peqBands);
      }
    },
    [audioState.isPlaying, config, hardwareProfile, layerMix, peqBands, roomProps, showToast]
  );

  const handleClearNature = useCallback(() => {
    setNatureMix({});
    audioRef.current?.setNatureMix({});
  }, []);

  const handlePeqBandsChange = useCallback((bands: PeqBand[]) => {
    setPeqBands(bands);
    audioRef.current?.setPeqBands(bands);
  }, []);

  const handleTogglePlay = useCallback(async () => {
    if (performance.now() < wakeGuardUntilRef.current) return;
    const engine = audioRef.current;
    if (!engine) return;
    if (audioState.isPlaying) {
      await engine.stop();
    } else {
      engine.setAuditionScene(null);
      engine.setNatureMix(natureMix);
      engine.setOcclusion(roomProps.curtainClose);
      engine.setWeatherIntensity(roomProps.weatherIntensity);
      await engine.start(config, hardwareProfile, layerMix, peqBands);
    }
  }, [
    audioState.isPlaying,
    config,
    hardwareProfile,
    layerMix,
    natureMix,
    peqBands,
    roomProps.curtainClose,
    roomProps.weatherIntensity
  ]);

  const handleToggleWarp = useCallback(async () => {
    const engine = audioRef.current;
    if (!engine) return;
    engine.setAuditionScene(null);
    const warpAutoRunning = audioState.timeWarpActive && audioState.timeWarpAutoAdvance;
    if (!audioState.isPlaying) {
      engine.setNatureMix(natureMix);
      engine.setOcclusion(roomProps.curtainClose);
      await engine.start(config, hardwareProfile, layerMix, peqBands);
      engine.setTimeWarp(true, 30);
    } else if (warpAutoRunning) {
      engine.setTimeWarp(false, 30);
    } else {
      engine.setTimeWarp(true, 30);
    }
  }, [
    audioState.isPlaying,
    audioState.timeWarpActive,
    audioState.timeWarpAutoAdvance,
    config,
    hardwareProfile,
    layerMix,
    natureMix,
    peqBands,
    roomProps.curtainClose
  ]);

  const handleScrub = useCallback(
    async (p01: number) => {
      const engine = audioRef.current;
      if (!engine) return;
      engine.setAuditionScene(null);
      if (!audioState.isPlaying) {
        engine.setNatureMix(natureMix);
        engine.setOcclusion(roomProps.curtainClose);
        await engine.start(config, hardwareProfile, layerMix, peqBands);
      }
      engine.scrubTo(p01);
    },
    [audioState.isPlaying, config, hardwareProfile, layerMix, natureMix, peqBands, roomProps.curtainClose]
  );

  const handleStageDbChange = useCallback(
    (stage: AuditionStage, db: number) => {
      const clamped = Math.max(-24, Math.min(3, Math.round(db)));
      const field =
        stage === 'fall-asleep'
          ? 'fallAsleepDb'
          : stage === 'deep-sleep'
            ? 'deepDb'
            : 'shieldDb';
      handleConfigChange({ [field]: clamped });
      if (
        audioState.isPlaying &&
        audioState.timeWarpActive &&
        !audioState.timeWarpAutoAdvance &&
        audioState.auditionStage !== stage
      ) {
        audioRef.current?.holdAtStage(stage);
      }
    },
    [
      audioState.isPlaying,
      audioState.timeWarpActive,
      audioState.timeWarpAutoAdvance,
      audioState.auditionStage,
      handleConfigChange
    ]
  );

  const handleStageHandleActivate = useCallback(
    (stage: AuditionStage) => {
      if (audioState.isPlaying) {
        audioRef.current?.holdAtStage(stage);
      }
    },
    [audioState.isPlaying]
  );

  const handleToggleStageAudition = useCallback(
    async (stage: AuditionStage) => {
      const engine = audioRef.current;
      if (!engine) return;
      if (audioState.isPlaying && audioState.auditionStage === stage) {
        engine.holdAtStage(null);
        showToast('已退出阶段试听 · 恢复实时护眠进度');
        return;
      }
      engine.setAuditionScene(null);
      if (!audioState.isPlaying) {
        engine.setNatureMix(natureMix);
        engine.setOcclusion(roomProps.curtainClose);
        engine.setWeatherIntensity(roomProps.weatherIntensity);
        await engine.start(config, hardwareProfile, layerMix, peqBands);
      }
      engine.holdAtStage(stage);
      const meta = STAGE_VOL_META.find((m) => m.stage === stage);
      const dbVal = meta ? config[meta.field] : 0;
      showToast(
        `正在试听${meta?.label ?? '阶段'}：${fmtSignedDb(dbVal)} · 拖动滑杆或曲线圆点实时生效`
      );
    },
    [
      audioState.isPlaying,
      audioState.auditionStage,
      config,
      hardwareProfile,
      layerMix,
      natureMix,
      peqBands,
      roomProps.curtainClose,
      roomProps.weatherIntensity,
      showToast
    ]
  );

  const emitFootstepPulse = useCallback(() => {
    impulseStartRef.current = performance.now() / 1000;
    visualRef.current?.setState({
      footstepPulse: 1.0,
      footstepImpulseSec: impulseStartRef.current
    });
  }, []);

  const handleFootstepDemo = useCallback(async () => {
    const engine = audioRef.current;
    if (!engine) return;
    if (!audioState.isPlaying) {
      engine.setNatureMix(natureMix);
      engine.setOcclusion(roomProps.curtainClose);
      await engine.start(config, hardwareProfile, layerMix, peqBands);
    }
    engine.triggerFootstepDemo();
    setFootstepHint(true);
    pulseTimerRef.current.forEach((t) => window.clearTimeout(t));
    emitFootstepPulse();
    pulseTimerRef.current = [
      window.setTimeout(emitFootstepPulse, 520),
      window.setTimeout(emitFootstepPulse, 1040),
      window.setTimeout(() => {
        visualRef.current?.setState({ footstepPulse: 0 });
        setFootstepHint(false);
      }, 2100)
    ];
  }, [
    audioState.isPlaying,
    config,
    hardwareProfile,
    layerMix,
    natureMix,
    peqBands,
    roomProps.curtainClose,
    emitFootstepPulse
  ]);

  // Direct bespoke acoustic + visual binding whenever any of the 4 flagship pods is clicked!
  const handleSceneChip = useCallback(
    (sceneId: SceneId) => {
      if (performance.now() < wakeGuardUntilRef.current) return;
      const podId = normalizeSceneId(sceneId);
      const preset = POD_PRESET_MAP[podId];
      setPreviewScene(podId);

      if (!config.autoMorphShieldScene || sceneEditSlot === 'sleep') {
        // Apply full bespoke soundscape recipe + tailored lighting/weather mood only for sleep slot!
        const nextNature = { ...preset.natureMix };
        natureMixRef.current = nextNature;
        setNatureMix(nextNature);
        setRoomProps((prev) => ({
          ...prev,
          lampLevel: preset.defaultLampLevel,
          weatherIntensity: preset.defaultWeatherIntensity
        }));
        audioRef.current?.setNatureMix(nextNature);
        audioRef.current?.setWeatherIntensity(preset.defaultWeatherIntensity);

        handleConfigChange(
          config.autoMorphShieldScene
            ? { sleepScene: podId }
            : { sleepScene: podId, shieldScene: podId }
        );
        setSceneEditSlot('sleep');
        audioRef.current?.setAuditionScene(null);
        showToast(`${preset.name} · ${preset.signatureTags.slice(0, 3).join(' + ')}`);
      } else {
        handleConfigChange({ shieldScene: podId });
        if (audioState.isPlaying) {
          audioRef.current?.setAuditionScene(podId);
          showToast(`试听抗震舱：${preset.name} · 切回「入睡舱」恢复曲线`);
        } else {
          showToast(`抗震舱已设：${preset.name} · ${preset.signatureTags.slice(0, 2).join(' + ')}`);
        }
      }
    },
    [audioState.isPlaying, config.autoMorphShieldScene, handleConfigChange, sceneEditSlot, showToast]
  );

  const handleToggleVisualMode = useCallback(() => {
    setVisualMode((prev) => {
      const next: VisualRenderMode = prev === '3d' ? 'shader25d' : '3d';
      showToast(
        next === 'shader25d'
          ? '已开启低功耗 2.5D Shader 模式（单 Pass 20fps · 释放 3D 显存）'
          : '已切换 3D 交互睡眠舱（支持拖屏环视与实体开关）'
      );
      return next;
    });
  }, [showToast]);

  const handleImportStem = useCallback(async (file: File) => {
    try {
      await audioRef.current?.importCustomStem(file);
    } catch (err) {
      setAudioState((prev) => ({
        ...prev,
        lastError: err instanceof Error ? err.message : '音轨解码失败'
      }));
    }
  }, []);

  const handleExport = useCallback(
    async (durationSec: number) => {
      await exportNightAudio({
        durationSec,
        config,
        hardwareProfile,
        layerMix,
        peqBands,
        natureMix,
        curtainClose: roomProps.curtainClose,
        weatherIntensity: roomProps.weatherIntensity,
        anchorMode: 'sleepTime',
        onProgress: (p) => setExportProgress(p)
      });
    },
    [
      config,
      hardwareProfile,
      layerMix,
      peqBands,
      natureMix,
      roomProps.curtainClose,
      roomProps.weatherIntensity
    ]
  );

  const getFrequencyData = useCallback((target: Uint8Array) => {
    return audioRef.current?.getFrequencyData(target) ?? false;
  }, []);

  const getFrequencyBinCount = useCallback(() => {
    return audioRef.current?.getFrequencyBinCount() ?? 2048;
  }, []);

  const handleDismissAlarm = useCallback(() => {
    armWakeGuard(700);
    audioRef.current?.stopAlarm();
    showToast('唤醒闹钟已关闭');
  }, [armWakeGuard, showToast]);

  const handleSnoozeAlarm = useCallback(
    (minutes: number) => {
      armWakeGuard(700);
      audioRef.current?.snoozeAlarm(minutes);
      showToast(`已贪睡 ${minutes} 分钟 · 护盾持续运行，到点再次持续响铃`);
    },
    [armWakeGuard, showToast]
  );

  const slopeOk = activeEval.peakSlopeDbPerMin <= 0.5;
  const activeNatureCount = Object.values(natureMix).filter((v) => (v ?? 0) > 0.01).length;
  const activeSceneMeta = SCENE_CATALOG[effectiveDisplayScene];
  const spectrumVisible = !hudImmersive && displayMode !== 'blackout';
  const warpAutoRunning = audioState.timeWarpActive && audioState.timeWarpAutoAdvance;
  const pinnedAuditionActive =
    audioState.auditionStage !== null ||
    (audioState.timeWarpActive && !audioState.timeWarpAutoAdvance);
  const activeAuditionMeta = audioState.auditionStage
    ? STAGE_VOL_META.find((m) => m.stage === audioState.auditionStage) ?? null
    : null;
  const outputMeta = HARDWARE_PROFILE_MAP[hardwareProfile];

  return (
    <div className="app-shell">
      {hasWebGL2 ? (
        <canvas key={visualMode} ref={canvasRef} className="visual-canvas" />
      ) : (
        <div className="visual-fallback" />
      )}
      <div
        className={`hud-scrim ${displayMode === 'dim' ? 'dimmed' : ''} ${hudImmersive ? 'immersive' : ''}`}
      />

      {hudImmersive &&
        displayMode !== 'blackout' &&
        !drawerOpen &&
        !onboardingOpen &&
        !audioState.alarmRinging && (
          <div
            className="immersive-wake-shield"
            aria-label="轻点唤醒面板"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onTouchStart={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onPointerUp={(e) => {
              e.preventDefault();
              e.stopPropagation();
              armWakeGuard(700);
              resetHudIdleTimer();
            }}
            onTouchEnd={(e) => {
              e.preventDefault();
              e.stopPropagation();
              armWakeGuard(700);
              resetHudIdleTimer();
            }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              armWakeGuard(700);
              resetHudIdleTimer();
            }}
          />
        )}

      {roomToast && (
        <div className="room-toast" role="status" aria-live="polite">
          {roomToast}
        </div>
      )}

      {audioState.lastError && (
        <div className="error-toast" role="alert">
          {audioState.lastError}
        </div>
      )}

      <div
        className={`hud-root ${displayMode === 'dim' ? 'mode-dim' : ''} ${hudImmersive ? 'immersive' : ''}`}
        onPointerDownCapture={(e) => {
          if (performance.now() < wakeGuardUntilRef.current) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onPointerUpCapture={(e) => {
          if (performance.now() < wakeGuardUntilRef.current) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onTouchStartCapture={(e) => {
          if (performance.now() < wakeGuardUntilRef.current) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onTouchEndCapture={(e) => {
          if (performance.now() < wakeGuardUntilRef.current) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onClickCapture={(e) => {
          if (performance.now() < wakeGuardUntilRef.current) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
      >
        {/* Top bar */}
        <header
          className="top-bar hud-interactive"
          onPointerDown={resetHudIdleTimer}
          onPointerMove={(e) => {
            if (e.buttons > 0) resetHudIdleTimer();
          }}
        >
          <div className="brand-group">
            <span className={`brand-dot ${audioState.isPlaying ? '' : 'idle'}`} />
            <div className="brand-title">
              静界 <span>AbyssMask</span>
            </div>
            <div className="stage-pill">
              <strong>
                {audioState.alarmSnoozeUntilMs
                  ? `贪睡中 · ${formatClockTime(audioState.alarmSnoozeUntilMs)} 再响`
                  : audioState.auditionScene
                    ? `试听抗震舱 · ${SCENE_CATALOG[audioState.auditionScene].name}`
                    : activeAuditionMeta
                      ? `试听${activeAuditionMeta.label} · ${fmtSignedDb(config[activeAuditionMeta.field])}`
                      : audioState.isPlaying
                        ? activeEval.stageLabel
                        : '待命 · 四阶段护盾就绪'}
              </strong>
              <span className="stage-pill-sep" aria-hidden="true" />
              <div className="output-selector-wrap" ref={outputMenuRef}>
                <button
                  type="button"
                  className={`output-trigger-btn ${outputMenuOpen ? 'open' : ''}`}
                  onClick={() => {
                    resetHudIdleTimer();
                    setOutputMenuOpen((v) => !v);
                  }}
                  aria-expanded={outputMenuOpen}
                  aria-haspopup="listbox"
                  title="切换播放输出设备声学适配"
                >
                  {renderOutputIcon(hardwareProfile, 13)}
                  <span>{outputMeta.shortLabel}</span>
                  <ChevronDown size={13} className={outputMenuOpen ? 'rotated' : ''} />
                </button>
                {outputMenuOpen && (
                  <div className="output-popover" role="listbox" aria-label="选择播放输出设备">
                    {HARDWARE_PROFILE_LIST.map((p) => {
                      const active = hardwareProfile === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          className={`output-option ${active ? 'active' : ''}`}
                          onClick={() => {
                            handleHardwareChange(p.id);
                            setOutputMenuOpen(false);
                            showToast(`已切换输出适配：${p.shortLabel} · ${p.badge}`);
                          }}
                        >
                          <div className="output-option-icon">{renderOutputIcon(p.id, 16)}</div>
                          <div className="output-option-body">
                            <div className="output-option-title">
                              <strong>{p.title}</strong>
                              <span>{p.badge}</span>
                            </div>
                            <small>{p.spec}</small>
                          </div>
                          {active && <Check size={15} className="output-option-check" />}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      className="output-popover-foot"
                      onClick={() => {
                        setOutputMenuOpen(false);
                        setDrawerTab('tuning');
                        setDrawerOpen(true);
                      }}
                    >
                      卧室驻波 PEQ 校准 →
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="top-actions">
            <button
              type="button"
              className={`pill-btn ${visualMode === 'shader25d' ? 'eco-active' : ''}`}
              onClick={handleToggleVisualMode}
              title={
                visualMode === 'shader25d'
                  ? '当前为低功耗 2.5D 纯 Shader 模式（点击切回 3D 交互睡眠舱）'
                  : '切换至低功耗 2.5D 纯代码 Shader 模式，显著降低 GPU 与电量消耗'
              }
            >
              <Leaf size={16} />
              {visualMode === 'shader25d' ? '低功耗 2.5D 已开' : '低功耗模式'}
            </button>

            <button
              type="button"
              className={`pill-btn ${activeNatureCount > 0 ? 'teal-active' : ''}`}
              onClick={() => {
                setDrawerTab('nature');
                setDrawerOpen(true);
              }}
              title="100% 纯代码实时演算 9 路独立物理声轨与 4 大定制睡眠舱预设"
            >
              <Waves size={16} />
              物理声景{activeNatureCount > 0 ? ` (${activeNatureCount})` : ''}
            </button>

            <button
              type="button"
              className={`pill-btn ${footstepHint ? 'active' : ''}`}
              onClick={handleFootstepDemo}
              title="播放 3 声 58–78Hz 混凝土重步模拟，直测当前声景信噪比掩蔽效果"
            >
              <Footprints size={16} />
              {footstepHint ? '模拟楼上重步中…' : '模拟楼上脚步声'}
            </button>

            <button
              type="button"
              className={`pill-btn ${hudPinned ? 'teal-active' : ''}`}
              onClick={() => {
                setHudPinned((p) => {
                  const next = !p;
                  if (next) setHudImmersive(false);
                  return next;
                });
              }}
              title={hudPinned ? '取消常显后 5 秒自动隐身沉浸' : '固定显示面板（关闭 5 秒自动隐身）'}
            >
              {hudPinned ? <Eye size={16} /> : <EyeOff size={16} />}
              {hudPinned ? '常显面板' : '5s 隐身'}
            </button>

            <button
              type="button"
              className={`pill-btn ${displayMode === 'dim' ? 'teal-active' : ''}`}
              onClick={() => setDisplayMode((m) => (m === 'dim' ? 'vivid' : 'dim'))}
              title="切换极暗护眼低帧率模式"
            >
              {displayMode === 'dim' ? <SunMedium size={16} /> : <Sparkles size={16} />}
              {displayMode === 'dim' ? '退出极暗' : '极暗护眼'}
            </button>

            <button
              type="button"
              className="pill-btn"
              onClick={() => setDisplayMode('blackout')}
              title="进入纯黑低耗熄屏模式（保持标签页开启，闹钟准时响铃，双击唤醒）"
            >
              <Moon size={16} />
              纯黑熄屏
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={() => {
                resetHudIdleTimer();
                setOnboardingOpen(true);
              }}
              title="查看使用引导"
              aria-label="查看使用引导"
            >
              <HelpCircle size={18} />
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={() => {
                setDrawerTab('tuning');
                setDrawerOpen(true);
              }}
              aria-label="打开声学控制台与设备检测"
            >
              <SlidersHorizontal size={18} />
            </button>
          </div>
        </header>

        {/* Center tranquil clock */}
        <section className="center-stage">
          <div className="clock-readout">{clockDisplay}</div>
          <div className="alarm-hero-bar hud-interactive" onPointerDown={resetHudIdleTimer}>
            {config.alarmEnabled ? (
              <div className="alarm-hero-pill active">
                <BellRing size={15} className="alarm-bell-anim" />
                <span className="alarm-hero-text">
                  {audioState.alarmSnoozeUntilMs
                    ? `贪睡中 · ${formatClockTime(audioState.alarmSnoozeUntilMs)} 再次响铃`
                    : `内置晨间闹钟 · ${config.alarmTime} 持续渐强唤醒`}
                </span>
                <button
                  type="button"
                  className={`alarm-pill-action ${audioState.alarmRinging && audioState.alarmIsPreview ? 'ringing' : ''}`}
                  onClick={() => audioRef.current?.toggleAlarmPreview()}
                >
                  {audioState.alarmRinging && audioState.alarmIsPreview ? '停止试听' : '试听'}
                </button>
                <button
                  type="button"
                  className="alarm-pill-action toggle-on"
                  onClick={() => {
                    handleConfigChange({ alarmEnabled: false });
                    showToast('已关闭晨间唤醒闹钟');
                  }}
                >
                  开启中
                </button>
              </div>
            ) : (
              <div className="alarm-hero-pill muted">
                <button
                  type="button"
                  className="alarm-hero-enable"
                  onClick={() => {
                    handleConfigChange({ alarmEnabled: true });
                    showToast(`已开启晨间闹钟 · ${config.alarmTime} 持续渐强唤醒`);
                  }}
                >
                  <BellOff size={15} />
                  <span>内置晨间闹钟已关 · 点击开启 ({config.alarmTime})</span>
                </button>
                <button
                  type="button"
                  className={`alarm-pill-action ${audioState.alarmRinging && audioState.alarmIsPreview ? 'ringing' : ''}`}
                  onClick={() => audioRef.current?.toggleAlarmPreview()}
                >
                  {audioState.alarmRinging && audioState.alarmIsPreview ? '停止试听' : '试听'}
                </button>
              </div>
            )}
          </div>
          <div className="clock-sub">
            {warpAutoRunning
              ? '30 秒整夜极速试听中 · 拖动下方曲线可跳转任意阶段'
              : pinnedAuditionActive
                ? activeAuditionMeta
                  ? `已锁定试听「${activeAuditionMeta.label}」(${fmtSignedDb(config[activeAuditionMeta.field])}) · 可实时拖动滑杆或曲线圆点`
                  : '已锁定曲线试听点 · 点击「退出试听」恢复实时进度'
                : audioState.isPlaying
                  ? visualMode === 'shader25d'
                    ? `距持续唤醒 ${formatDurationMs(activeEval.remainingMs)} · 低功耗 2.5D 护眠运行中`
                    : `距持续唤醒 ${formatDurationMs(activeEval.remainingMs)} · 轻点舱内灯具/窗帘/微钟交互`
                  : `楼上预计 ${config.morningNoiseTime} 活动 · 提前 ${Math.round(activeResolved.effectiveRampMin)} 分钟无感脱敏 · ${config.alarmEnabled ? `${config.alarmTime} 持续响铃唤醒` : '闹钟已关'}`}
          </div>
          <div className="live-metrics-row">
            <span className="metric-chip">
              当前增益 {activeEval.targetDb >= 0 ? `+${activeEval.targetDb.toFixed(1)}` : activeEval.targetDb.toFixed(1)} dB
            </span>
            <span className={`metric-chip ${slopeOk ? 'safe' : 'warn'}`}>
              峰值斜率 {activeEval.peakSlopeDbPerMin.toFixed(2)} dB/min · {slopeOk ? '无感脱敏' : '偏陡'}
            </span>
            <span className="metric-chip">
              ISO226 压高频 {activeEval.highShelfDb.toFixed(1)} dB
            </span>
            <span className="metric-chip">
              {visualMode === 'shader25d' ? '低功耗 2.5D · 20fps' : `遮光隔音 ${Math.round(roomProps.curtainClose * 100)}%`}
            </span>
          </div>
        </section>

        {/* Bottom dual instrument dock */}
        <footer
          className="dock hud-interactive"
          onPointerDown={resetHudIdleTimer}
          onPointerMove={(e) => {
            if (e.buttons > 0) resetHudIdleTimer();
          }}
          onInput={resetHudIdleTimer}
        >
          <div className="glass-card timeline-card">
            <div className="card-head">
              <div className="card-title">四阶段脱敏曲线（五次 S 型）</div>
              <div className="timeline-meta">
                <span>均值 {activeEval.avgSlopeDbPerMin.toFixed(2)} dB/min</span>
                {config.autoMorphShieldScene && (
                  <span>LPF {Math.round(activeEval.newLpfHz)} Hz</span>
                )}
                {pinnedAuditionActive && (
                  <button
                    type="button"
                    className="mini-btn"
                    style={{ flex: '0 0 auto', minHeight: 28, padding: '0 9px' }}
                    onClick={() => {
                      audioRef.current?.holdAtStage(null);
                      showToast('已退出试听 · 恢复实时护眠进度');
                    }}
                  >
                    退出试听
                  </button>
                )}
                <button
                  type="button"
                  className={`mini-btn ${warpAutoRunning ? 'active' : ''}`}
                  style={{ flex: '0 0 auto', minHeight: 28, padding: '0 10px' }}
                  onClick={handleToggleWarp}
                >
                  <FastForward size={13} />
                  {warpAutoRunning ? '退出 30s 试听' : '30s 极速试听'}
                </button>
              </div>
            </div>

            <TimelineCurve
              config={config}
              resolved={activeResolved}
              evalState={activeEval}
              timeWarpActive={audioState.timeWarpActive}
              auditionStage={audioState.auditionStage}
              onScrub={handleScrub}
              onStageDbChange={handleStageDbChange}
              onStageHandleActivate={handleStageHandleActivate}
            />

            <div className="stage-volumes-grid">
              {STAGE_VOL_META.map((item) => {
                const dbVal = config[item.field];
                const isAud = audioState.isPlaying && audioState.auditionStage === item.stage;
                return (
                  <div
                    key={item.stage}
                    className={`stage-vol-item ${isAud ? 'auditioning' : ''} ${item.isAmber ? 'amber' : ''}`}
                  >
                    <div className="stage-vol-head">
                      <span className="stage-vol-label">{item.label}</span>
                      <code>{fmtSignedDb(dbVal)}</code>
                      <button
                        type="button"
                        className={`stage-audition-btn ${isAud ? 'active' : ''}`}
                        onClick={() => handleToggleStageAudition(item.stage)}
                        title={isAud ? '点击停止并恢复实时进度' : `锁定试听${item.label}`}
                      >
                        <Volume2 size={11} />
                        {isAud ? '试听中' : '试听'}
                      </button>
                    </div>
                    <input
                      type="range"
                      className={item.isAmber ? '' : 'teal'}
                      min={-24}
                      max={3}
                      step={1}
                      value={dbVal}
                      aria-label={`${item.label}音量`}
                      onChange={(e) => handleStageDbChange(item.stage, Number(e.target.value))}
                    />
                  </div>
                );
              })}
            </div>

            <div className="quick-times">
              <label className="time-field">
                入睡
                <input
                  type="time"
                  value={config.sleepTime}
                  onChange={(e) => handleConfigChange({ sleepTime: e.target.value })}
                />
              </label>
              <label className="time-field">
                楼上开吵
                <input
                  type="time"
                  value={config.morningNoiseTime}
                  onChange={(e) => handleConfigChange({ morningNoiseTime: e.target.value })}
                />
              </label>
              <div className={`time-field alarm-field ${config.alarmEnabled ? 'enabled' : 'disabled'}`}>
                <button
                  type="button"
                  className={`alarm-inline-toggle ${config.alarmEnabled ? 'on' : ''}`}
                  onClick={() => {
                    const next = !config.alarmEnabled;
                    handleConfigChange({ alarmEnabled: next });
                    showToast(next ? `已开启晨间闹钟 · ${config.alarmTime}` : '已关闭晨间闹钟');
                  }}
                  title={config.alarmEnabled ? '点击关闭晨间闹钟' : '点击开启晨间闹钟'}
                >
                  {config.alarmEnabled ? <BellRing size={13} /> : <BellOff size={13} />}
                  <span>闹钟</span>
                </button>
                <input
                  type="time"
                  value={config.alarmTime}
                  disabled={!config.alarmEnabled}
                  aria-label="晨间闹钟时间"
                  onChange={(e) => handleConfigChange({ alarmTime: e.target.value })}
                />
                <button
                  type="button"
                  className={`alarm-pill-action compact ${audioState.alarmRinging && audioState.alarmIsPreview ? 'ringing' : ''}`}
                  onClick={() => audioRef.current?.toggleAlarmPreview()}
                >
                  {audioState.alarmRinging && audioState.alarmIsPreview ? '停' : '试听'}
                </button>
              </div>
            </div>
          </div>

          <div className="glass-card control-card">
            <div className="primary-row">
              <button
                type="button"
                className={`play-btn ${audioState.isPlaying ? 'playing' : ''}`}
                onClick={handleTogglePlay}
              >
                {audioState.isPlaying ? <Pause size={18} /> : <Play size={18} />}
                {audioState.isPlaying ? '暂停静界护眠' : '开始静界护眠'}
              </button>
            </div>

            <div className="slider-row">
              <div className="slider-label">
                <span>主输出音量（先定早间舒适响度）</span>
                <code>{Math.round(config.masterVolume * 100)}%</code>
              </div>
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.01}
                value={config.masterVolume}
                onChange={(e) => handleConfigChange({ masterVolume: Number(e.target.value) })}
              />
            </div>

            <div>
              {config.autoMorphShieldScene ? (
                <div className="mini-action-row" style={{ marginBottom: 6 }}>
                  <button
                    type="button"
                    className={`mini-btn ${sceneEditSlot === 'sleep' ? 'active' : ''}`}
                    style={{ minHeight: 30 }}
                    onClick={() => {
                      const sleepPod = normalizeSceneId(config.sleepScene);
                      setSceneEditSlot('sleep');
                      setPreviewScene(sleepPod);
                      audioRef.current?.setAuditionScene(null);
                    }}
                  >
                    入睡舱：{SCENE_CATALOG[config.sleepScene].name}
                  </button>
                  <button
                    type="button"
                    className={`mini-btn ${sceneEditSlot === 'shield' ? 'active' : ''}`}
                    style={{ minHeight: 30 }}
                    onClick={() => {
                      const shieldPod = normalizeSceneId(config.shieldScene);
                      setSceneEditSlot('shield');
                      setPreviewScene(shieldPod);
                      if (audioState.isPlaying) {
                        audioRef.current?.setAuditionScene(shieldPod);
                      }
                    }}
                  >
                    抗震舱：{SCENE_CATALOG[config.shieldScene].name}
                  </button>
                </div>
              ) : (
                <div className="slider-label" style={{ marginBottom: 6 }}>
                  <span>当前睡眠舱：{SCENE_CATALOG[config.sleepScene].name}</span>
                  <code style={{ color: '#7cc7d3' }}>整夜锁定不自动切换</code>
                </div>
              )}
              <div className="scene-switcher">
                {POD_SCENE_IDS.map((id) => {
                  const meta = SCENE_CATALOG[id];
                  const isActive =
                    !config.autoMorphShieldScene || sceneEditSlot === 'sleep'
                      ? normalizeSceneId(config.sleepScene) === id
                      : normalizeSceneId(config.shieldScene) === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`scene-chip ${isActive ? (config.autoMorphShieldScene && sceneEditSlot === 'shield' ? 'shield-active' : 'active') : ''}`}
                      onClick={() => handleSceneChip(id)}
                    >
                      <span>{meta.name}</span>
                      <small>{meta.tag}</small>
                    </button>
                  );
                })}
              </div>
            </div>

            <SpectrumHud
              sampleRate={audioState.sampleRate}
              isPlaying={audioState.isPlaying || audioState.alarmRinging}
              isVisible={spectrumVisible}
              accentHex={activeSceneMeta.accentHex}
              footstepActive={footstepHint}
              getFrequencyData={getFrequencyData}
              getFrequencyBinCount={getFrequencyBinCount}
            />
          </div>
        </footer>
      </div>

      <IpadPreflightDrawer
        open={drawerOpen}
        initialTab={drawerTab}
        onClose={() => setDrawerOpen(false)}
        activePodId={effectiveDisplayScene}
        visualMode={visualMode}
        config={config}
        hardwareProfile={hardwareProfile}
        layerMix={layerMix}
        natureMix={natureMix}
        peqBands={peqBands}
        audioState={audioState}
        exportProgress={exportProgress}
        onConfigChange={handleConfigChange}
        onHardwareChange={handleHardwareChange}
        onLayerMixChange={handleLayerMixChange}
        onNatureTrackChange={handleNatureTrackChange}
        onApplyPreset={handleApplyPreset}
        onClearNature={handleClearNature}
        onPeqBandsChange={handlePeqBandsChange}
        onToggleSweep={(active) => audioRef.current?.toggleRoomSweep(active)}
        onSweepFreqChange={(f) => audioRef.current?.setSweepFreq(f)}
        onImportStem={handleImportStem}
        onClearStem={() => audioRef.current?.clearCustomStem()}
        onExport={handleExport}
        onAlarmPreview={() => audioRef.current?.toggleAlarmPreview()}
        onOpenOnboarding={() => setOnboardingOpen(true)}
      />

      <OledBlackoutOverlay
        visible={displayMode === 'blackout' && !audioState.alarmRinging}
        clockText={clockDisplay}
        stageLabel={audioState.isPlaying ? activeEval.stageLabel : '纯黑待命'}
        alarmLabel={config.alarmEnabled ? `闹钟 ${config.alarmTime}` : '闹钟已关'}
        onExit={() => {
          armWakeGuard(700);
          setDisplayMode('vivid');
          resetHudIdleTimer();
        }}
      />

      <WakeAlarmOverlay
        visible={audioState.alarmRinging}
        isPreview={audioState.alarmIsPreview}
        clockText={clockDisplay}
        sceneName={activeSceneMeta.name}
        onDismiss={handleDismissAlarm}
        onSnooze={handleSnoozeAlarm}
      />

      <OnboardingGuide
        open={onboardingOpen}
        hardwareProfile={hardwareProfile}
        alarmTime={config.alarmTime}
        alarmEnabled={config.alarmEnabled}
        alarmPreviewing={audioState.alarmRinging && audioState.alarmIsPreview}
        onHardwareChange={(p) => {
          handleHardwareChange(p);
          showToast(`已适配：${HARDWARE_PROFILE_MAP[p].shortLabel} · ${HARDWARE_PROFILE_MAP[p].badge}`);
        }}
        onAlarmPreview={() => audioRef.current?.toggleAlarmPreview()}
        onSkip={handleCloseOnboarding}
        onComplete={handleCloseOnboarding}
      />
    </div>
  );
}
