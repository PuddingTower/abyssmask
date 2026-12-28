import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BellOff,
  BellRing,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  CloudRain,
  Cpu,
  Crosshair,
  Eye,
  EyeOff,
  FastForward,
  Footprints,
  Headphones,
  HelpCircle,
  Lamp,
  Leaf,
  Moon,
  Pause,
  Play,
  RotateCcw,
  Sliders,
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
  DEFAULT_GPU_QUALITY,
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
  type CameraPresetId,
  type CameraPresetMeta,
  type DisplayMode,
  type ExportProgress,
  type GpuQualityTier,
  type GpuTelemetrySnapshot,
  type HardwareProfile,
  type HotspotClickFeedback,
  type HotspotHoverState,
  type LayerMix,
  type NatureMix,
  type NatureTrackId,
  type PeqBand,
  type PodSceneId,
  type ProjectedHotspotPin,
  type RoomPropsState,
  type RoomSwitchKey,
  type SceneId,
  type SleepScheduleConfig,
  type SoundPreset,
  type VisualControlState,
  type VisualEngineApi,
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
const VALID_GPU_QUALITIES = new Set<string>(['eco', 'balanced', 'ultra']);

type ActiveVisualEngine = VisualEngineApi & {
  setClockDisplay?: (clockText: string, stageTag: string) => void;
};

const POD_SHORT_LABELS: Record<PodSceneId, string> = {
  abyss: '深海舱',
  train: '软卧舱',
  space: '太空舱',
  tent: '雨夜帐'
};

const FALLBACK_POD_PRESETS: Record<PodSceneId, readonly CameraPresetMeta[]> = {
  abyss: [
    { id: 'hero', label: '枕边全景', shortLabel: '全景', description: '22° 侧卧庇护主视角' },
    { id: 'portal', label: '深海舷窗', shortLabel: '舷窗', description: '直视螺栓法兰与发光水母' },
    { id: 'craft', label: '仪台壁灯', shortLabel: '仪台', description: '铜笼壁灯、深度表与微钟' },
    { id: 'canopy', label: '耐压穹顶', shortLabel: '穹顶', description: '仰观弧肋水下焦散漫游' }
  ],
  train: [
    { id: 'hero', label: '卧铺全景', shortLabel: '全景', description: '胡桃木护墙与雨夜车窗' },
    { id: 'portal', label: '夜雨车窗', shortLabel: '车窗', description: '斜滑雨珠与过站暖灯焦外' },
    { id: 'craft', label: '窗台茶案', shortLabel: '茶案', description: '热茶陶杯、书页与拉珠壁灯' },
    { id: 'canopy', label: '穹顶车厢', shortLabel: '穹顶', description: '木梁行李架与 15s 扫光' }
  ],
  space: [
    { id: 'hero', label: '舱内全景', shortLabel: '全景', description: '失重静音茧与全景穹窗' },
    { id: 'portal', label: '低轨地球', shortLabel: '地球', description: '晨昏弧、城市脉络与极光' },
    { id: 'craft', label: '扶手仪控', shortLabel: '仪控', description: '悬浮磁吸杯与触控灯槽' },
    { id: 'canopy', label: '穹顶星窗', shortLabel: '星窗', description: '仰望 25° 轨道天窗繁星' }
  ],
  tent: [
    { id: 'hero', label: '营帐全景', shortLabel: '全景', description: '双坡帆布庇护与竹铜暖灯' },
    { id: 'portal', label: '林雨篝火', shortLabel: '篝火', description: '檐下雨珠、密林与岩檐余烬' },
    { id: 'craft', label: '木箱暖灯', shortLabel: '木箱', description: '竹编暖灯、木箱与热茶杯' },
    { id: 'canopy', label: '帆布脊梁', shortLabel: '脊梁', description: '仰望微风帆布与篝火背透' }
  ]
};

const GPU_QUALITY_OPTIONS: ReadonlyArray<{
  id: GpuQualityTier | 'shader25d';
  label: string;
  shortLabel: string;
  badge: string;
  desc: string;
}> = [
  {
    id: 'eco',
    label: '3D 节能',
    shortLabel: '3D 节能',
    badge: '省电推荐',
    desc: '直出无 FBO · DPR≤1.0 · 16fps 静息 · 极低 GPU 占用'
  },
  {
    id: 'balanced',
    label: '3D 均衡',
    shortLabel: '3D 均衡',
    badge: '默认平衡',
    desc: '直出零过绘 + 暖灯解析晕光 · DPR≤1.25 · 20fps 静息'
  },
  {
    id: 'ultra',
    label: '3D 臻享',
    shortLabel: '3D 臻享',
    badge: 'HDR 微辉光',
    desc: '全精度 RGBA16F HDR 管线 + 1/4 分辨率微辉光 · DPR≤1.75'
  },
  {
    id: 'shader25d',
    label: '2.5D 极省',
    shortLabel: '2.5D 极省',
    badge: '1 Draw Call',
    desc: '单 Pass 纯代码着色器 · 释放全部 3D 显存，整夜超长续航'
  }
];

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

type ActivePopover = 'output' | 'gpu' | 'alarm' | 'room' | null;

function fmtSignedDb(db: number): string {
  const r = Math.round(db);
  return `${r > 0 ? `+${r}` : r} dB`;
}

function fmtCompactTris(tris: number): string {
  if (tris >= 1000) return `${(tris / 1000).toFixed(1)}k`;
  return String(Math.round(tris));
}

function renderOutputIcon(profile: HardwareProfile, size = 14) {
  if (profile === 'ipad-speakers') return <Smartphone size={size} />;
  if (profile === 'desktop-speakers') return <Speaker size={size} />;
  return <Headphones size={size} />;
}

function renderHotspotIcon(key: RoomSwitchKey, size = 13) {
  if (key === 'lamp') return <Lamp size={size} />;
  if (key === 'curtain') return <Sliders size={size} />;
  if (key === 'weather') return <CloudRain size={size} />;
  return <Clock size={size} />;
}

function readOnboardingDone(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(ONBOARDING_KEY) === '1';
  } catch {
    return true;
  }
}

interface PersistedState {
  config?: Partial<SleepScheduleConfig>;
  hardwareProfile?: HardwareProfile;
  layerMix?: Partial<LayerMix>;
  natureMix?: Record<string, number>;
  peqBands?: PeqBand[];
  roomProps?: Partial<RoomPropsState>;
  visualMode?: VisualRenderMode;
  gpuQuality?: GpuQualityTier;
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

function computeNextPinCycle(prev: RoomPropsState, key: RoomSwitchKey): RoomPropsState {
  const next: RoomPropsState = { ...prev };
  if (key === 'lamp') {
    if (prev.lampLevel <= 0.03) next.lampLevel = 0.45;
    else if (prev.lampLevel < 0.3) next.lampLevel = 0.0;
    else if (prev.lampLevel < 0.68) next.lampLevel = 0.88;
    else next.lampLevel = 0.18;
  } else if (key === 'curtain') {
    if (prev.curtainClose < 0.25) next.curtainClose = 0.5;
    else if (prev.curtainClose < 0.82) next.curtainClose = 1.0;
    else next.curtainClose = 0.0;
  } else if (key === 'weather') {
    if (prev.weatherIntensity < 0.45) next.weatherIntensity = 0.65;
    else if (prev.weatherIntensity < 0.85) next.weatherIntensity = 1.0;
    else next.weatherIntensity = 0.28;
  } else {
    if (prev.clockMode === 'wall') next.clockMode = 'countdown';
    else if (prev.clockMode === 'countdown') next.clockMode = 'off';
    else next.clockMode = 'wall';
  }
  return next;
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
  const [nowClockMs, setNowClockMs] = useState(() => Date.now());
  const [roomProps, setRoomProps] = useState<RoomPropsState>(() => ({
    ...DEFAULT_ROOM_PROPS,
    ...(persisted.roomProps ?? {}),
    clockText: formatClockTime(Date.now()),
    stageTag: '待命护盾'
  }));
  const [visualMode, setVisualMode] = useState<VisualRenderMode>(
    persisted.visualMode === 'shader25d' ? 'shader25d' : '3d'
  );
  const [gpuQuality, setGpuQuality] = useState<GpuQualityTier>(() => {
    if (persisted.gpuQuality && VALID_GPU_QUALITIES.has(persisted.gpuQuality)) {
      return persisted.gpuQuality;
    }
    return DEFAULT_GPU_QUALITY;
  });

  const [displayMode, setDisplayMode] = useState<DisplayMode>('vivid');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'nature' | 'tuning'>('nature');
  const [dockExpanded, setDockExpanded] = useState(false);
  const [sceneEditSlot, setSceneEditSlot] = useState<'sleep' | 'shield'>('sleep');
  const [previewScene, setPreviewScene] = useState<PodSceneId>(() =>
    normalizeSceneId(persisted.config?.sleepScene ?? DEFAULT_CONFIG.sleepScene)
  );
  const [hasWebGL2, setHasWebGL2] = useState(true);
  const [audioState, setAudioState] = useState<AudioRuntimeState>(INITIAL_AUDIO_STATE);
  const [exportProgress, setExportProgress] = useState<ExportProgress>(INITIAL_EXPORT_PROGRESS);
  const [footstepHint, setFootstepHint] = useState(false);
  // HUD stays visible by default — NEVER auto-hidden 5s after mount (fixes #8 UX trap!)
  const [hudHidden, setHudHidden] = useState(false);
  const [roomToast, setRoomToast] = useState<string | null>(null);
  const [onboardingOpen, setOnboardingOpen] = useState(() => !readOnboardingDone());
  const [openPopover, setOpenPopover] = useState<ActivePopover>(null);

  // Camera presets, 3D hotspot tooltips, pins, click ripples & GPU telemetry
  const [engineReadySeq, setEngineReadySeq] = useState(0);
  const [activePresetId, setActivePresetId] = useState<CameraPresetId | null>('hero');
  const [podPresets, setPodPresets] = useState<readonly CameraPresetMeta[]>(() =>
    FALLBACK_POD_PRESETS[normalizeSceneId(persisted.config?.sleepScene ?? DEFAULT_CONFIG.sleepScene)]
  );
  const [hoveredHotspot, setHoveredHotspot] = useState<HotspotHoverState | null>(null);
  const [clickRipple, setClickRipple] = useState<HotspotClickFeedback | null>(null);
  const [showHotspotPins, setShowHotspotPins] = useState(false);
  const [projectedPins, setProjectedPins] = useState<readonly ProjectedHotspotPin[]>([]);
  const [telemetry, setTelemetry] = useState<GpuTelemetrySnapshot | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const visualRef = useRef<ActiveVisualEngine | null>(null);
  const audioRef = useRef<AudioEngine | null>(null);
  const popoverAnchorRef = useRef<HTMLDivElement | null>(null);
  const roomPopoverRef = useRef<HTMLDivElement | null>(null);
  const pulseTimerRef = useRef<number[]>([]);
  const toastTimerRef = useRef<number | null>(null);
  const rippleTimerRef = useRef<number | null>(null);
  const impulseStartRef = useRef<number>(0);
  const wakeGuardUntilRef = useRef<number>(0);

  const configRef = useRef<SleepScheduleConfig>(config);
  configRef.current = config;
  const layerMixRef = useRef<LayerMix>(layerMix);
  layerMixRef.current = layerMix;
  const natureMixRef = useRef<NatureMix>(natureMix);
  natureMixRef.current = natureMix;
  const roomPropsRef = useRef<RoomPropsState>(roomProps);
  roomPropsRef.current = roomProps;
  const gpuQualityRef = useRef<GpuQualityTier>(gpuQuality);
  gpuQualityRef.current = gpuQuality;

  const armWakeGuard = useCallback((ms = 500) => {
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

  const triggerClickRipple = useCallback((feedback: HotspotClickFeedback) => {
    setClickRipple(feedback);
    if (rippleTimerRef.current !== null) {
      window.clearTimeout(rippleTimerRef.current);
    }
    rippleTimerRef.current = window.setTimeout(() => {
      setClickRipple(null);
      rippleTimerRef.current = null;
    }, 520);
  }, []);

  // Close popovers on outside pointerdown
  useEffect(() => {
    if (!openPopover) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      const inTop = popoverAnchorRef.current?.contains(target) ?? false;
      const inRoom = roomPopoverRef.current?.contains(target) ?? false;
      if (!inTop && !inRoom) {
        setOpenPopover(null);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [openPopover]);

  const handleCloseOnboarding = useCallback(() => {
    setOnboardingOpen(false);
    try {
      window.localStorage.setItem(ONBOARDING_KEY, '1');
    } catch {
      // Ignore storage quota errors in private browsing
    }
  }, []);

  // Auto-wake display from OLED blackout / hidden HUD whenever continuous morning alarm rings
  useEffect(() => {
    if (audioState.alarmRinging) {
      if (displayMode === 'blackout') setDisplayMode('vivid');
      setHudHidden(false);
    }
  }, [audioState.alarmRinging, displayMode]);

  // Persist user preferences locally (zero backend, backwards-compatible)
  useEffect(() => {
    try {
      const payload: PersistedState = {
        config,
        hardwareProfile,
        layerMix,
        natureMix,
        peqBands,
        roomProps: {
          lampLevel: roomProps.lampLevel,
          curtainClose: roomProps.curtainClose,
          weatherIntensity: roomProps.weatherIntensity,
          clockMode: roomProps.clockMode
        },
        visualMode,
        gpuQuality,
        hasExplicitNatureMix: true
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota errors in private browsing
    }
  }, [config, hardwareProfile, layerMix, natureMix, peqBands, roomProps, visualMode, gpuQuality]);

  // Minute-aligned live wall clock refresh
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

  const liveStageTag = audioState.isPlaying ? activeEval.stageLabel : '待命护盾';
  const liveClockText =
    roomProps.clockMode === 'countdown' && audioState.isPlaying
      ? formatDurationMs(activeEval.remainingMs)
      : clockDisplay;

  const liveClockRef = useRef({ clockText: liveClockText, stageTag: liveStageTag });
  liveClockRef.current = { clockText: liveClockText, stageTag: liveStageTag };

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

  const effectiveSceneRef = useRef<PodSceneId>(effectiveDisplayScene);
  effectiveSceneRef.current = effectiveDisplayScene;

  // Initialize Visual Engine: lazily load Three.js 3D Engine OR ultra-lightweight 2.5D Shader Engine
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    let mountedEngine: ActiveVisualEngine | null = null;

    const initialProps: RoomPropsState = {
      ...roomPropsRef.current,
      clockText: liveClockRef.current.clockText,
      stageTag: liveClockRef.current.stageTag
    };

    const initVisual = async () => {
      if (visualMode === 'shader25d') {
        const engine: ActiveVisualEngine = new LowPowerShaderEngine(canvas, {
          scene: effectiveSceneRef.current,
          secondaryScene: configRef.current.shieldScene,
          morphMix: 0,
          dimming: displayMode === 'blackout' ? 0 : displayMode === 'dim' ? 0.06 : 1.0,
          fpsCap: displayMode === 'blackout' ? 0 : displayMode === 'dim' ? 10 : 20,
          loopDurationSec: 30,
          roomProps: initialProps,
          onBlankCanvasTap: () => {
            setHudHidden((prev) => !prev);
          }
        });
        if (cancelled) {
          engine.dispose();
          return;
        }
        mountedEngine = engine;
        visualRef.current = engine;
        setHoveredHotspot(null);
        setProjectedPins([]);
        const log = engine.getCompilerLog();
        setHasWebGL2(log.hasWebGL2 && log.ok);
        setEngineReadySeq((n) => n + 1);
      } else {
        const { SleepVisualEngine } = await import('./visuals/SleepVisualEngine');
        if (cancelled || !canvasRef.current) return;
        const freshProps: RoomPropsState = {
          ...roomPropsRef.current,
          clockText: liveClockRef.current.clockText,
          stageTag: liveClockRef.current.stageTag
        };
        const engine: ActiveVisualEngine = new SleepVisualEngine(canvasRef.current, {
          scene: effectiveSceneRef.current,
          secondaryScene: configRef.current.shieldScene,
          morphMix: 0,
          dimming: displayMode === 'blackout' ? 0 : displayMode === 'dim' ? 0.06 : 1.0,
          fpsCap: displayMode === 'blackout' ? 0 : displayMode === 'dim' ? 12 : 60,
          loopDurationSec: 30,
          gpuQuality: gpuQualityRef.current,
          roomProps: freshProps,
          onRoomPropsChange: (nextProps, changedKey) => {
            const merged: RoomPropsState = {
              ...nextProps,
              clockText: liveClockRef.current.clockText,
              stageTag: liveClockRef.current.stageTag
            };
            setRoomProps(merged);
            if (changedKey === 'curtain') {
              audioRef.current?.setOcclusion(merged.curtainClose);
            } else if (changedKey === 'weather') {
              audioRef.current?.setWeatherIntensity(merged.weatherIntensity);
            }
            showToast(formatSwitchToast(merged, changedKey));
          },
          onHotspotHoverChange: (hover) => {
            setHoveredHotspot(hover);
          },
          onHotspotClickFeedback: (feedback) => {
            triggerClickRipple(feedback);
          },
          onPresetChange: (presetId) => {
            setActivePresetId(presetId);
          },
          onBlankCanvasTap: () => {
            setOpenPopover(null);
            setHudHidden((prev) => !prev);
          }
        });
        if (cancelled) {
          engine.dispose();
          return;
        }
        // Immediately sync live wall clock, stage tag, GPU tier & pod camera presets (fixes #8 clock desync!)
        if (engine.setClockDisplay) {
          engine.setClockDisplay(liveClockRef.current.clockText, liveClockRef.current.stageTag);
        } else {
          engine.setRoomProps({
            clockText: liveClockRef.current.clockText,
            stageTag: liveClockRef.current.stageTag
          });
        }
        const effectiveTier = engine.getGpuQuality?.();
        if (effectiveTier && effectiveTier !== gpuQualityRef.current) {
          gpuQualityRef.current = effectiveTier;
          setGpuQuality(effectiveTier);
        } else {
          engine.setGpuQuality?.(gpuQualityRef.current);
        }
        const livePresets = engine.getActivePodPresets?.();
        if (livePresets && livePresets.length > 0) {
          setPodPresets(livePresets);
        } else {
          setPodPresets(FALLBACK_POD_PRESETS[effectiveSceneRef.current]);
        }
        setActivePresetId('hero');

        mountedEngine = engine;
        visualRef.current = engine;
        const log = engine.getCompilerLog();
        setHasWebGL2(log.hasWebGL2 && log.ok);
        setEngineReadySeq((n) => n + 1);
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
      if (rippleTimerRef.current !== null) window.clearTimeout(rippleTimerRef.current);
      engine.dispose();
      audioRef.current = null;
    };
  }, []);

  // Sync visual engine with display mode, stage, morph, audition, energy & gpuQuality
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
    const syncedProps: RoomPropsState = {
      ...roomProps,
      clockText: liveClockText,
      stageTag: liveStageTag
    };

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
        gpuQuality,
        roomProps: syncedProps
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
        gpuQuality,
        roomProps: syncedProps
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
        gpuQuality,
        roomProps: syncedProps
      });
    }
  }, [
    engineReadySeq,
    visualMode,
    gpuQuality,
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
    roomProps,
    liveClockText,
    liveStageTag
  ]);

  // Keep 3D bedside clock & stage tag tightly synchronized on every tick / pod change / engine ready
  useEffect(() => {
    const visual = visualRef.current;
    if (!visual) return;
    if (visual.setClockDisplay) {
      visual.setClockDisplay(liveClockText, liveStageTag);
    } else {
      visual.setRoomProps({
        clockText: liveClockText,
        stageTag: liveStageTag
      });
    }
  }, [engineReadySeq, effectiveDisplayScene, liveClockText, liveStageTag]);

  // Sync camera presets list whenever active pod or engine changes
  useEffect(() => {
    setActivePresetId('hero');
    setHoveredHotspot(null);
    const enginePresets = visualRef.current?.getActivePodPresets?.();
    if (enginePresets && enginePresets.length > 0) {
      setPodPresets(enginePresets);
    } else {
      setPodPresets(FALLBACK_POD_PRESETS[effectiveDisplayScene]);
    }
    // Re-read after eye-blink swap midpoint (~520ms) when switching pods live
    const timer = window.setTimeout(() => {
      const visual = visualRef.current;
      const refreshed = visual?.getActivePodPresets?.();
      if (refreshed && refreshed.length > 0) {
        setPodPresets(refreshed);
      }
      if (visual?.setClockDisplay) {
        visual.setClockDisplay(liveClockRef.current.clockText, liveClockRef.current.stageTag);
      } else {
        visual?.setRoomProps({
          clockText: liveClockRef.current.clockText,
          stageTag: liveClockRef.current.stageTag
        });
      }
    }, 560);
    return () => window.clearTimeout(timer);
  }, [effectiveDisplayScene, engineReadySeq]);

  // Sample live GPU telemetry at 1 Hz ONLY when the GPU Quality popover is open
  useEffect(() => {
    if (openPopover !== 'gpu') return;
    const readTelemetry = () => {
      const snap = visualRef.current?.getTelemetry?.() ?? null;
      if (snap) setTelemetry(snap);
    };
    readTelemetry();
    const id = window.setInterval(readTelemetry, 1000);
    return () => window.clearInterval(id);
  }, [openPopover, gpuQuality, visualMode, effectiveDisplayScene, engineReadySeq]);

  // Sample projected 2D hotspot pins at gentle ~12 Hz ONLY when user toggles Hotspot Pins ON
  useEffect(() => {
    if (!showHotspotPins || visualMode !== '3d' || hudHidden || displayMode === 'blackout') {
      setProjectedPins([]);
      return;
    }
    const updatePins = () => {
      const next = visualRef.current?.getProjectedHotspots?.();
      if (!next) return;
      setProjectedPins((prev) => {
        if (prev.length === next.length) {
          let changed = false;
          for (let i = 0; i < next.length; i++) {
            const a = prev[i]!;
            const b = next[i]!;
            if (
              a.key !== b.key ||
              a.visible !== b.visible ||
              a.valueText !== b.valueText ||
              Math.abs(a.screenX - b.screenX) > 1.2 ||
              Math.abs(a.screenY - b.screenY) > 1.2
            ) {
              changed = true;
              break;
            }
          }
          if (!changed) return prev;
        }
        return next;
      });
    };
    updatePins();
    const id = window.setInterval(updatePins, 85);
    return () => window.clearInterval(id);
  }, [showHotspotPins, visualMode, hudHidden, displayMode, effectiveDisplayScene, engineReadySeq]);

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

  const handleUpdateRoomProp = useCallback(
    (patch: Partial<RoomPropsState>, changedKey: RoomSwitchKey, withToast = false) => {
      const next: RoomPropsState = {
        ...roomPropsRef.current,
        ...patch,
        clockText: liveClockRef.current.clockText,
        stageTag: liveClockRef.current.stageTag
      };
      roomPropsRef.current = next;
      setRoomProps(next);
      visualRef.current?.setRoomProps(next);
      if (changedKey === 'curtain') {
        audioRef.current?.setOcclusion(next.curtainClose);
      } else if (changedKey === 'weather') {
        audioRef.current?.setWeatherIntensity(next.weatherIntensity);
      }
      if (withToast) {
        showToast(formatSwitchToast(next, changedKey));
      }
    },
    [showToast]
  );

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
        audioRef.current.setOcclusion(roomPropsRef.current.curtainClose);
        await audioRef.current.start(configRef.current, hardwareProfile, layerMixRef.current, peqBands);
      }
    },
    [audioState.isPlaying, hardwareProfile, peqBands]
  );

  const handleApplyPreset = useCallback(
    async (preset: SoundPreset) => {
      if (performance.now() < wakeGuardUntilRef.current) return;
      const sleepPod = normalizeSceneId(preset.sleepScene);
      const shieldPod = configRef.current.autoMorphShieldScene
        ? normalizeSceneId(preset.shieldScene)
        : sleepPod;
      const nextConfig: SleepScheduleConfig = {
        ...configRef.current,
        sleepScene: sleepPod,
        shieldScene: shieldPod
      };
      const nextRoom: RoomPropsState = {
        ...roomPropsRef.current,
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
        await audioRef.current.start(nextConfig, hardwareProfile, layerMixRef.current, peqBands);
      }
    },
    [audioState.isPlaying, hardwareProfile, peqBands, showToast]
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
      engine.setNatureMix(natureMixRef.current);
      engine.setOcclusion(roomPropsRef.current.curtainClose);
      engine.setWeatherIntensity(roomPropsRef.current.weatherIntensity);
      await engine.start(configRef.current, hardwareProfile, layerMixRef.current, peqBands);
    }
  }, [audioState.isPlaying, hardwareProfile, peqBands]);

  const handleToggleWarp = useCallback(async () => {
    const engine = audioRef.current;
    if (!engine) return;
    engine.setAuditionScene(null);
    const warpAutoRunning = audioState.timeWarpActive && audioState.timeWarpAutoAdvance;
    if (!audioState.isPlaying) {
      engine.setNatureMix(natureMixRef.current);
      engine.setOcclusion(roomPropsRef.current.curtainClose);
      await engine.start(configRef.current, hardwareProfile, layerMixRef.current, peqBands);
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
    hardwareProfile,
    peqBands
  ]);

  const handleScrub = useCallback(
    async (p01: number) => {
      const engine = audioRef.current;
      if (!engine) return;
      engine.setAuditionScene(null);
      if (!audioState.isPlaying) {
        engine.setNatureMix(natureMixRef.current);
        engine.setOcclusion(roomPropsRef.current.curtainClose);
        await engine.start(configRef.current, hardwareProfile, layerMixRef.current, peqBands);
      }
      engine.scrubTo(p01);
    },
    [audioState.isPlaying, hardwareProfile, peqBands]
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
        engine.setNatureMix(natureMixRef.current);
        engine.setOcclusion(roomPropsRef.current.curtainClose);
        engine.setWeatherIntensity(roomPropsRef.current.weatherIntensity);
        await engine.start(configRef.current, hardwareProfile, layerMixRef.current, peqBands);
      }
      engine.holdAtStage(stage);
      const meta = STAGE_VOL_META.find((m) => m.stage === stage);
      const dbVal = meta ? configRef.current[meta.field] : 0;
      showToast(
        `正在试听${meta?.label ?? '阶段'}：${fmtSignedDb(dbVal)} · 拖动滑杆或曲线圆点实时生效`
      );
    },
    [audioState.isPlaying, audioState.auditionStage, hardwareProfile, peqBands, showToast]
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
      engine.setNatureMix(natureMixRef.current);
      engine.setOcclusion(roomPropsRef.current.curtainClose);
      await engine.start(configRef.current, hardwareProfile, layerMixRef.current, peqBands);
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
  }, [audioState.isPlaying, hardwareProfile, peqBands, emitFootstepPulse]);

  const handleSceneChip = useCallback(
    (sceneId: SceneId) => {
      if (performance.now() < wakeGuardUntilRef.current) return;
      const podId = normalizeSceneId(sceneId);
      const preset = POD_PRESET_MAP[podId];
      setPreviewScene(podId);

      if (!configRef.current.autoMorphShieldScene || sceneEditSlot === 'sleep') {
        const nextNature = { ...preset.natureMix };
        natureMixRef.current = nextNature;
        setNatureMix(nextNature);
        setRoomProps((prev) => ({
          ...prev,
          lampLevel: preset.defaultLampLevel,
          weatherIntensity: preset.defaultWeatherIntensity,
          clockText: liveClockRef.current.clockText,
          stageTag: liveClockRef.current.stageTag
        }));
        audioRef.current?.setNatureMix(nextNature);
        audioRef.current?.setWeatherIntensity(preset.defaultWeatherIntensity);

        handleConfigChange(
          configRef.current.autoMorphShieldScene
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
    [audioState.isPlaying, handleConfigChange, sceneEditSlot, showToast]
  );

  const handleSelectRenderQuality = useCallback(
    (choice: GpuQualityTier | 'shader25d') => {
      if (choice === 'shader25d') {
        setVisualMode('shader25d');
        setOpenPopover(null);
        showToast('已切换至 2.5D 极省模式（1 Draw Call · 释放 3D 显存）');
        return;
      }
      setGpuQuality(choice);
      gpuQualityRef.current = choice;
      if (visualMode !== '3d') {
        setVisualMode('3d');
      } else {
        visualRef.current?.setGpuQuality?.(choice);
        const snap = visualRef.current?.getTelemetry?.();
        if (snap) setTelemetry(snap);
      }
      const meta = GPU_QUALITY_OPTIONS.find((o) => o.id === choice);
      showToast(`已切换画质：${meta?.label ?? choice} · ${meta?.badge ?? ''}`);
    },
    [visualMode, showToast]
  );

  const handleSelectCameraPreset = useCallback(
    (presetId: CameraPresetId) => {
      if (visualMode !== '3d') return;
      visualRef.current?.setCameraPreset?.(presetId);
      setActivePresetId(presetId);
    },
    [visualMode]
  );

  const handleCycleCameraPreset = useCallback(() => {
    if (visualMode !== '3d') return;
    const nextId = visualRef.current?.cycleCameraPreset?.();
    if (nextId) {
      setActivePresetId(nextId);
      const found = podPresets.find((p) => p.id === nextId);
      if (found) showToast(`视角切换 · ${found.label}`);
    }
  }, [visualMode, podPresets, showToast]);

  const handleResetCamera = useCallback(() => {
    if (visualMode !== '3d') return;
    visualRef.current?.resetCameraView?.();
    setActivePresetId('hero');
    showToast('视角已复位至主景');
  }, [visualMode, showToast]);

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
        config: configRef.current,
        hardwareProfile,
        layerMix: layerMixRef.current,
        peqBands,
        natureMix: natureMixRef.current,
        curtainClose: roomPropsRef.current.curtainClose,
        weatherIntensity: roomPropsRef.current.weatherIntensity,
        anchorMode: 'sleepTime',
        onProgress: (p) => setExportProgress(p)
      });
    },
    [hardwareProfile, peqBands]
  );

  const getFrequencyData = useCallback((target: Uint8Array) => {
    return audioRef.current?.getFrequencyData(target) ?? false;
  }, []);

  const getFrequencyBinCount = useCallback(() => {
    return audioRef.current?.getFrequencyBinCount() ?? 2048;
  }, []);

  const handleDismissAlarm = useCallback(() => {
    armWakeGuard(500);
    audioRef.current?.stopAlarm();
    showToast('唤醒闹钟已关闭');
  }, [armWakeGuard, showToast]);

  const handleSnoozeAlarm = useCallback(
    (minutes: number) => {
      armWakeGuard(500);
      audioRef.current?.snoozeAlarm(minutes);
      showToast(`已贪睡 ${minutes} 分钟 · 护盾持续运行，到点再次持续响铃`);
    },
    [armWakeGuard, showToast]
  );

  // Global keyboard shortcuts (guarded against inputs/textarea/select & Ctrl/Meta/Alt modifiers)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (audioState.alarmRinging || displayMode === 'blackout') return;

      if (e.key === 'Escape') {
        if (openPopover) {
          setOpenPopover(null);
          return;
        }
        if (drawerOpen) {
          setDrawerOpen(false);
          return;
        }
        if (dockExpanded) {
          setDockExpanded(false);
          return;
        }
        if (hudHidden) {
          setHudHidden(false);
          return;
        }
        return;
      }

      if (onboardingOpen) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const el = document.activeElement as HTMLElement | null;
      const tag = el?.tagName?.toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) {
        return;
      }

      if (e.key === '1') {
        handleSceneChip('abyss');
      } else if (e.key === '2') {
        handleSceneChip('train');
      } else if (e.key === '3') {
        handleSceneChip('space');
      } else if (e.key === '4') {
        handleSceneChip('tent');
      } else if (e.key === 'v' || e.key === 'V') {
        handleCycleCameraPreset();
      } else if (e.key === 'r' || e.key === 'R') {
        handleResetCamera();
      } else if (e.key === 'h' || e.key === 'H') {
        setOpenPopover(null);
        setHudHidden((v) => !v);
      } else if (e.key === 'd' || e.key === 'D') {
        setDisplayMode((m) => (m === 'dim' ? 'vivid' : 'dim'));
      } else if (e.code === 'Space') {
        e.preventDefault();
        void handleTogglePlay();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    audioState.alarmRinging,
    displayMode,
    dockExpanded,
    drawerOpen,
    handleCycleCameraPreset,
    handleResetCamera,
    handleSceneChip,
    handleTogglePlay,
    hudHidden,
    onboardingOpen,
    openPopover
  ]);

  const slopeOk = activeEval.peakSlopeDbPerMin <= 0.5;
  const activeNatureCount = Object.values(natureMix).filter((v) => (v ?? 0) > 0.01).length;
  const activeSceneMeta = SCENE_CATALOG[effectiveDisplayScene];
  const spectrumVisible = dockExpanded && !hudHidden && displayMode !== 'blackout';
  const warpAutoRunning = audioState.timeWarpActive && audioState.timeWarpAutoAdvance;
  const pinnedAuditionActive =
    audioState.auditionStage !== null ||
    (audioState.timeWarpActive && !audioState.timeWarpAutoAdvance);
  const activeAuditionMeta = audioState.auditionStage
    ? STAGE_VOL_META.find((m) => m.stage === audioState.auditionStage) ?? null
    : null;
  const outputMeta = HARDWARE_PROFILE_MAP[hardwareProfile];
  const activeQualityChoice = visualMode === 'shader25d' ? 'shader25d' : gpuQuality;
  const activeQualityMeta =
    GPU_QUALITY_OPTIONS.find((o) => o.id === activeQualityChoice) ?? GPU_QUALITY_OPTIONS[1]!;

  const stageSummaryText = audioState.alarmSnoozeUntilMs
    ? `贪睡 · ${formatClockTime(audioState.alarmSnoozeUntilMs)}`
    : audioState.auditionScene
      ? `试听 · ${POD_SHORT_LABELS[audioState.auditionScene]}`
      : activeAuditionMeta
        ? `试听${activeAuditionMeta.label} ${fmtSignedDb(config[activeAuditionMeta.field])}`
        : audioState.isPlaying
          ? activeEval.stageLabel
          : '待命护盾';

  // Clamp projected hover tooltip cleanly inside viewport bounds
  const tooltipStyle = useMemo<React.CSSProperties | undefined>(() => {
    if (!hoveredHotspot || typeof window === 'undefined') return undefined;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cx = Math.max(108, Math.min(vw - 108, hoveredHotspot.screenX));
    const cy = Math.max(82, Math.min(vh - 148, hoveredHotspot.screenY - 22));
    return {
      transform: `translate3d(${cx}px, ${cy}px, 0) translate(-50%, -100%)`
    };
  }, [hoveredHotspot]);

  return (
    <div
      className="app-shell"
      data-pod={effectiveDisplayScene}
      data-hud={hudHidden ? 'hidden' : 'visible'}
    >
      {hasWebGL2 ? (
        <canvas key={visualMode} ref={canvasRef} className="visual-canvas" />
      ) : (
        <div className="visual-fallback" />
      )}
      <div
        className={`hud-scrim ${displayMode === 'dim' ? 'dimmed' : ''} ${hudHidden ? 'immersive' : ''}`}
      />

      {/* Spatial 2D Hotspot Discovery Pins (Optional toggle; never blocks blank 3D orbit) */}
      {visualMode === '3d' &&
        showHotspotPins &&
        !hudHidden &&
        displayMode !== 'blackout' &&
        projectedPins.length > 0 && (
          <div className="hotspot-pins-layer" aria-label="舱内可交互热点">
            {projectedPins.map((pin) => {
              if (!pin.visible) return null;
              return (
                <button
                  key={pin.key}
                  type="button"
                  className={`hotspot-pin ${hoveredHotspot?.key === pin.key ? 'hovered' : ''}`}
                  style={{
                    transform: `translate3d(${pin.screenX}px, ${pin.screenY}px, 0) translate(-50%, -50%)`
                  }}
                  onClick={() => {
                    const cycled = computeNextPinCycle(roomPropsRef.current, pin.key);
                    handleUpdateRoomProp(cycled, pin.key, true);
                    triggerClickRipple({
                      key: pin.key,
                      label: pin.label,
                      screenX: pin.screenX,
                      screenY: pin.screenY,
                      timestampMs: performance.now()
                    });
                  }}
                  onDoubleClick={() => {
                    visualRef.current?.focusHotspot?.(pin.key);
                  }}
                  title={`${pin.label} (${pin.valueText}) · 点击切换 · 双击聚焦`}
                >
                  <span className="hotspot-pin-ring" />
                  <span className="hotspot-pin-dot" />
                  <span className="hotspot-pin-tag">
                    {pin.label} · {pin.valueText}
                  </span>
                </button>
              );
            })}
          </div>
        )}

      {/* Floating Smoked-Glass 3D Hotspot Hover Tooltip (works even when HUD is hidden!) */}
      {hoveredHotspot &&
        visualMode === '3d' &&
        displayMode !== 'blackout' &&
        !drawerOpen &&
        !onboardingOpen && (
          <div
            className={`hotspot-tooltip ${hoveredHotspot.isDragging ? 'dragging' : ''}`}
            style={tooltipStyle}
            role="status"
            aria-live="polite"
          >
            <div className="hotspot-tooltip-head">
              <span className="hotspot-tooltip-icon">{renderHotspotIcon(hoveredHotspot.key, 13)}</span>
              <strong>{hoveredHotspot.label}</strong>
              <span className="hotspot-tooltip-val">{hoveredHotspot.valueText}</span>
            </div>
            <div className="hotspot-tooltip-hint">{hoveredHotspot.actionHint}</div>
          </div>
        )}

      {/* Tactile Click Ripple Ring at Projected 3D Hotspot Position */}
      {clickRipple && displayMode !== 'blackout' && (
        <div
          key={clickRipple.timestampMs}
          className="hotspot-ripple"
          style={{
            left: `${clickRipple.screenX}px`,
            top: `${clickRipple.screenY}px`
          }}
          aria-hidden="true"
        />
      )}

      {/* Non-intrusive Restore HUD Floating Pill when HUD is hidden (NO full-screen wake shield!) */}
      {hudHidden &&
        displayMode !== 'blackout' &&
        !drawerOpen &&
        !onboardingOpen &&
        !audioState.alarmRinging && (
          <button
            type="button"
            className="hud-restore-pill"
            onClick={() => setHudHidden(false)}
            title="恢复显示控制界面 (快捷键 H)"
          >
            <Eye size={14} />
            <span>显示界面</span>
            <kbd>H</kbd>
          </button>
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
        className={`hud-root ${displayMode === 'dim' ? 'mode-dim' : ''} ${hudHidden ? 'immersive' : ''}`}
        onPointerDownCapture={(e) => {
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
        {/* Split Minimal Floating Top Islands (Center stays completely unobstructed!) */}
        <header className="top-bar" ref={popoverAnchorRef}>
          {/* Left Island: Brand + Stage + Compact Clock/Alarm Chip + Audio Output */}
          <div className="top-island top-island-left hud-interactive">
            <div className="brand-group">
              <span className={`brand-dot ${audioState.isPlaying ? 'playing' : 'idle'}`} />
              <div className="brand-title">
                静界 <span>AbyssMask</span>
              </div>
            </div>

            <span className="island-sep" aria-hidden="true" />

            <span className={`stage-whisper ${audioState.isPlaying ? 'live' : ''}`}>
              {stageSummaryText}
            </span>

            <span className="island-sep hide-sm" aria-hidden="true" />

            {/* Compact Time & Morning Alarm Micro-Pill (replaces viewport-blocking center-stage!) */}
            <div className="popover-wrap alarm-hero-bar">
              <button
                type="button"
                className={`micro-chip clock-alarm-chip ${config.alarmEnabled ? 'alarm-on' : ''} ${openPopover === 'alarm' ? 'open' : ''}`}
                onClick={() => setOpenPopover((p) => (p === 'alarm' ? null : 'alarm'))}
                aria-expanded={openPopover === 'alarm'}
                title="查看当前时刻、管理晨间持续渐强闹钟与脱敏日程"
              >
                <span className="tabular-clock">{clockDisplay}</span>
                <span className="chip-dot" aria-hidden="true" />
                {config.alarmEnabled ? (
                  <BellRing size={12} className="alarm-bell-anim" />
                ) : (
                  <BellOff size={12} />
                )}
                <span className="alarm-time-mini">
                  {config.alarmEnabled ? config.alarmTime : '闹钟关'}
                </span>
              </button>

              {openPopover === 'alarm' && (
                <div className="floating-popover alarm-popover" role="dialog" aria-label="晨间闹钟与护眠日程">
                  <div className="popover-header">
                    <strong>内置晨间渐强闹钟</strong>
                    <button
                      type="button"
                      className={`alarm-pill-action ${config.alarmEnabled ? 'toggle-on' : ''}`}
                      onClick={() => {
                        const next = !config.alarmEnabled;
                        handleConfigChange({ alarmEnabled: next });
                        showToast(next ? `已开启晨间闹钟 · ${config.alarmTime}` : '已关闭晨间闹钟');
                      }}
                    >
                      {config.alarmEnabled ? '开启中' : '已关闭'}
                    </button>
                  </div>

                  <div className="alarm-popover-row">
                    <label className="time-field">
                      唤醒时刻
                      <input
                        type="time"
                        value={config.alarmTime}
                        disabled={!config.alarmEnabled}
                        onChange={(e) => handleConfigChange({ alarmTime: e.target.value })}
                      />
                    </label>
                    <button
                      type="button"
                      className={`alarm-pill-action ${audioState.alarmRinging && audioState.alarmIsPreview ? 'ringing' : ''}`}
                      onClick={() => audioRef.current?.toggleAlarmPreview()}
                    >
                      {audioState.alarmRinging && audioState.alarmIsPreview ? '停止试听' : '持续试听'}
                    </button>
                  </div>

                  <div className="alarm-popover-meta">
                    <span>入睡 {config.sleepTime}</span>
                    <span>·</span>
                    <span>楼上 {config.morningNoiseTime}</span>
                    <span>·</span>
                    <span>无感爬坡 {Math.round(activeResolved.effectiveRampMin)}m</span>
                  </div>

                  {audioState.isPlaying && (
                    <div className="alarm-popover-countdown">
                      距持续唤醒 {formatDurationMs(activeEval.remainingMs)} · 增益{' '}
                      {activeEval.targetDb >= 0
                        ? `+${activeEval.targetDb.toFixed(1)}`
                        : activeEval.targetDb.toFixed(1)}{' '}
                      dB
                    </div>
                  )}

                  <button
                    type="button"
                    className="output-popover-foot"
                    onClick={() => {
                      setOpenPopover(null);
                      setDockExpanded(true);
                    }}
                  >
                    展开四阶段脱敏曲线 →
                  </button>
                </div>
              )}
            </div>

            <span className="island-sep hide-md" aria-hidden="true" />

            {/* Audio Output Hardware Profile Popover */}
            <div className="popover-wrap output-selector-wrap">
              <button
                type="button"
                className={`micro-chip output-trigger-btn ${openPopover === 'output' ? 'open' : ''}`}
                onClick={() => setOpenPopover((p) => (p === 'output' ? null : 'output'))}
                aria-expanded={openPopover === 'output'}
                aria-haspopup="listbox"
                title="切换播放输出设备声学适配"
              >
                {renderOutputIcon(hardwareProfile, 13)}
                <span className="hide-md">{outputMeta.shortLabel}</span>
                <ChevronDown size={12} className={openPopover === 'output' ? 'rotated' : ''} />
              </button>

              {openPopover === 'output' && (
                <div className="floating-popover output-popover" role="listbox" aria-label="选择播放输出设备">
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
                          setOpenPopover(null);
                          showToast(`已切换输出适配：${p.shortLabel} · ${p.badge}`);
                        }}
                      >
                        <div className="output-option-icon">{renderOutputIcon(p.id, 15)}</div>
                        <div className="output-option-body">
                          <div className="output-option-title">
                            <strong>{p.title}</strong>
                            <span>{p.badge}</span>
                          </div>
                          <small>{p.spec}</small>
                        </div>
                        {active && <Check size={14} className="output-option-check" />}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    className="output-popover-foot"
                    onClick={() => {
                      setOpenPopover(null);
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

          {/* Right Island: GPU Quality Pill + Soundscapes + Footstep + Night Modes + Utilities */}
          <div className="top-island top-island-right hud-interactive">
            {/* Compact GPU / Render Quality Mode Pill + Live Telemetry Popover */}
            <div className="popover-wrap gpu-selector-wrap">
              <button
                type="button"
                className={`micro-chip gpu-pill-btn ${activeQualityChoice === 'shader25d' ? 'eco-active' : activeQualityChoice === 'ultra' ? 'amber-active' : ''} ${openPopover === 'gpu' ? 'open' : ''}`}
                onClick={() => setOpenPopover((p) => (p === 'gpu' ? null : 'gpu'))}
                aria-expanded={openPopover === 'gpu'}
                aria-haspopup="listbox"
                title="切换 3D GPU 渲染品质或 2.5D 低功耗模式，并查看实时 GPU 遥测"
              >
                {activeQualityChoice === 'shader25d' ? <Leaf size={13} /> : <Cpu size={13} />}
                <span>{activeQualityMeta.shortLabel}</span>
                <ChevronDown size={12} className={openPopover === 'gpu' ? 'rotated' : ''} />
              </button>

              {openPopover === 'gpu' && (
                <div className="floating-popover gpu-popover" role="listbox" aria-label="渲染画质与 GPU 功耗模式">
                  <div className="popover-header">
                    <strong>渲染画质与功耗</strong>
                    <span className="popover-sub">切换零编译卡顿</span>
                  </div>
                  <div className="gpu-option-list">
                    {GPU_QUALITY_OPTIONS.map((opt) => {
                      const active = activeQualityChoice === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          className={`gpu-option ${active ? 'active' : ''}`}
                          onClick={() => handleSelectRenderQuality(opt.id)}
                        >
                          <div className="gpu-option-top">
                            <strong>{opt.label}</strong>
                            <span>{opt.badge}</span>
                            {active && <Check size={13} className="output-option-check" />}
                          </div>
                          <small>{opt.desc}</small>
                        </button>
                      );
                    })}
                  </div>

                  {/* Live GPU Telemetry Strip (sampled at 1 Hz only while popover is open) */}
                  <div className="gpu-telemetry-box">
                    <div className="gpu-telemetry-head">
                      <Activity size={12} />
                      <span>实时 GPU 遥测</span>
                      <code>
                        {telemetry
                          ? `${telemetry.canvasWidth}×${telemetry.canvasHeight}`
                          : '采样中…'}
                      </code>
                    </div>
                    {telemetry ? (
                      <div className="gpu-telemetry-grid">
                        <div>
                          <span>Draw Calls</span>
                          <strong>{telemetry.drawCalls}</strong>
                        </div>
                        <div>
                          <span>三角面</span>
                          <strong>{fmtCompactTris(telemetry.triangles)}</strong>
                        </div>
                        <div>
                          <span>着色器</span>
                          <strong>{telemetry.programs}</strong>
                        </div>
                        <div>
                          <span>帧率</span>
                          <strong>
                            {Math.round(telemetry.fps)}/{telemetry.targetFps}
                          </strong>
                        </div>
                        <div>
                          <span>DPR</span>
                          <strong>{telemetry.dpr.toFixed(2)}</strong>
                        </div>
                        <div>
                          <span>后处理通道</span>
                          <strong>{telemetry.postPasses}</strong>
                        </div>
                      </div>
                    ) : (
                      <div className="gpu-telemetry-empty">正在读取 WebGL2 渲染管线遥测…</div>
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              className={`micro-chip ${activeNatureCount > 0 ? 'pod-active' : ''}`}
              onClick={() => {
                setOpenPopover(null);
                setDrawerTab('nature');
                setDrawerOpen(true);
              }}
              title="100% 纯代码实时演算 9 路独立物理声轨与 4 大定制睡眠舱预设"
            >
              <Waves size={14} />
              <span className="hide-sm">声景</span>
              {activeNatureCount > 0 && <em className="chip-count">{activeNatureCount}</em>}
            </button>

            <button
              type="button"
              className={`micro-chip ${footstepHint ? 'amber-active' : ''}`}
              onClick={handleFootstepDemo}
              title="播放 3 声 58–78Hz 混凝土重步模拟，直测当前声景信噪比掩蔽效果"
            >
              <Footprints size={14} />
              <span className="hide-lg">{footstepHint ? '重步测试中' : '测脚步'}</span>
            </button>

            <span className="island-sep hide-sm" aria-hidden="true" />

            {/* Compact Night Display Segmented Toggle (Dim + Blackout) */}
            <div className="night-seg-group">
              <button
                type="button"
                className={`micro-chip seg-left ${displayMode === 'dim' ? 'pod-active' : ''}`}
                onClick={() => setDisplayMode((m) => (m === 'dim' ? 'vivid' : 'dim'))}
                title="切换极暗护眼低帧率模式 (快捷键 D)"
              >
                {displayMode === 'dim' ? <SunMedium size={13} /> : <Sparkles size={13} />}
                <span className="hide-md">{displayMode === 'dim' ? '明亮' : '极暗'}</span>
              </button>
              <button
                type="button"
                className="micro-chip seg-right"
                onClick={() => {
                  setOpenPopover(null);
                  setDisplayMode('blackout');
                }}
                title="进入 0-nit 纯黑低耗熄屏模式（双击唤醒，闹钟准时响铃）"
              >
                <Moon size={13} />
                <span className="hide-md">熄屏</span>
              </button>
            </div>

            <span className="island-sep" aria-hidden="true" />

            <button
              type="button"
              className="island-icon-btn"
              onClick={() => {
                setOpenPopover(null);
                setHudHidden(true);
              }}
              title="隐藏界面，纯享 3D 睡眠舱互动 (快捷键 H)"
              aria-label="隐藏界面"
            >
              <EyeOff size={15} />
            </button>

            <button
              type="button"
              className="island-icon-btn"
              onClick={() => {
                setOpenPopover(null);
                setDrawerTab('tuning');
                setDrawerOpen(true);
              }}
              title="打开声学调音控制台与设备自检"
              aria-label="打开声学控制台"
            >
              <SlidersHorizontal size={15} />
            </button>

            <button
              type="button"
              className="island-icon-btn hide-xs"
              onClick={() => {
                setOpenPopover(null);
                setOnboardingOpen(true);
              }}
              title="查看使用引导"
              aria-label="查看使用引导"
            >
              <HelpCircle size={15} />
            </button>
          </div>
        </header>

        {/* Bottom Dock Stack: Floating Camera Preset Bar + 2-State Collapsible Glass Dock */}
        <footer className="bottom-stack">
          {/* Floating Camera Presets & Room Quick Controls Bar (unobtrusively above dock) */}
          <div className="camera-bar-wrap hud-interactive" ref={roomPopoverRef}>
            <div className="camera-bar" role="toolbar" aria-label="视角机位与舱内快捷控制">
              {visualMode === '3d' ? (
                <>
                  <span className="camera-bar-icon" aria-hidden="true">
                    <Camera size={13} />
                  </span>
                  <div className="camera-presets-scroll">
                    {podPresets.map((preset) => {
                      const active = activePresetId === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          className={`camera-preset-btn ${active ? 'active' : ''}`}
                          onClick={() => handleSelectCameraPreset(preset.id)}
                          title={`${preset.label} · ${preset.description} (按 V 循环切换)`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                  <span className="island-sep" aria-hidden="true" />
                  <button
                    type="button"
                    className={`camera-tool-btn ${activePresetId !== 'hero' ? 'highlight' : ''}`}
                    onClick={handleResetCamera}
                    title="复位默认主视角 (快捷键 R / 双击空白画面)"
                    aria-label="复位视角"
                  >
                    <RotateCcw size={13} />
                  </button>
                  <button
                    type="button"
                    className={`camera-tool-btn ${showHotspotPins ? 'active' : ''}`}
                    onClick={() => setShowHotspotPins((v) => !v)}
                    title={showHotspotPins ? '隐藏舱内热点标记' : '显示舱内可交互器物热点标记'}
                    aria-label="切换舱内热点标记"
                  >
                    <Crosshair size={13} />
                  </button>
                </>
              ) : (
                <span className="camera-25d-badge">
                  <Leaf size={12} />
                  2.5D 低功耗视窗 · 可在右侧微调舱内光影
                </span>
              )}

              <span className="island-sep" aria-hidden="true" />

              <button
                type="button"
                className={`camera-tool-btn room-quick-btn ${openPopover === 'room' ? 'active' : ''}`}
                onClick={() => setOpenPopover((p) => (p === 'room' ? null : 'room'))}
                aria-expanded={openPopover === 'room'}
                title="快捷调节舱内暖灯、遮光帘、天气与微钟"
              >
                <Lamp size={13} />
                <span>舱内器物</span>
              </button>
            </div>

            {openPopover === 'room' && (
              <div className="floating-popover room-props-popover" role="dialog" aria-label="舱内器物快捷调节">
                <div className="popover-header">
                  <strong>舱内实体联动</strong>
                  <span className="popover-sub">与 3D 场景双向同步</span>
                </div>

                <div className="slider-row">
                  <div className="slider-label">
                    <span>床头 1950K 暖灯</span>
                    <code>{Math.round(roomProps.lampLevel * 100)}%</code>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={roomProps.lampLevel}
                    onChange={(e) =>
                      handleUpdateRoomProp({ lampLevel: Number(e.target.value) }, 'lamp')
                    }
                  />
                </div>

                <div className="slider-row">
                  <div className="slider-label">
                    <span>遮光隔音帘（同步高频柔化）</span>
                    <code>{Math.round(roomProps.curtainClose * 100)}%</code>
                  </div>
                  <input
                    type="range"
                    className="teal"
                    min={0}
                    max={1}
                    step={0.05}
                    value={roomProps.curtainClose}
                    onChange={(e) =>
                      handleUpdateRoomProp({ curtainClose: Number(e.target.value) }, 'curtain')
                    }
                  />
                </div>

                <div className="slider-row">
                  <div className="slider-label">
                    <span>窗外天气 / 暗涌强度</span>
                    <code>{Math.round(roomProps.weatherIntensity * 100)}%</code>
                  </div>
                  <input
                    type="range"
                    className="teal"
                    min={0.1}
                    max={1}
                    step={0.05}
                    value={roomProps.weatherIntensity}
                    onChange={(e) =>
                      handleUpdateRoomProp({ weatherIntensity: Number(e.target.value) }, 'weather')
                    }
                  />
                </div>

                <div className="room-clock-row">
                  <span>舱内微钟</span>
                  <div className="room-clock-seg">
                    {(
                      [
                        { id: 'wall', label: '时间' },
                        { id: 'countdown', label: '倒计' },
                        { id: 'off', label: '熄灭' }
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className={`room-clock-btn ${roomProps.clockMode === m.id ? 'active' : ''}`}
                        onClick={() => handleUpdateRoomProp({ clockMode: m.id }, 'clock', true)}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Expanded Acoustic Studio Sheet (Collapsible — 100% Feature Parity!) */}
          {dockExpanded && (
            <div className="dock-studio glass-card hud-interactive">
              <div className="studio-header">
                <div className="studio-title-group">
                  <span className="card-title">四阶段脱敏曲线 &amp; 声场工作台</span>
                  <div className="studio-metrics-inline">
                    <span className="metric-chip">
                      增益{' '}
                      {activeEval.targetDb >= 0
                        ? `+${activeEval.targetDb.toFixed(1)}`
                        : activeEval.targetDb.toFixed(1)}{' '}
                      dB
                    </span>
                    <span className={`metric-chip ${slopeOk ? 'safe' : 'warn'}`}>
                      斜率 {activeEval.peakSlopeDbPerMin.toFixed(2)} dB/min
                    </span>
                    <span className="metric-chip">
                      ISO226 {activeEval.highShelfDb.toFixed(1)} dB
                    </span>
                  </div>
                </div>

                <div className="studio-head-actions">
                  {pinnedAuditionActive && (
                    <button
                      type="button"
                      className="mini-btn compact-action"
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
                    className={`mini-btn compact-action ${warpAutoRunning ? 'active' : ''}`}
                    onClick={handleToggleWarp}
                  >
                    <FastForward size={12} />
                    {warpAutoRunning ? '退出 30s 试听' : '30s 极速试听'}
                  </button>
                  <button
                    type="button"
                    className="mini-btn compact-action"
                    onClick={() => setDockExpanded(false)}
                    aria-label="收起声场曲线面板"
                  >
                    <ChevronDown size={14} />
                    收起
                  </button>
                </div>
              </div>

              <div className="dock-studio-grid">
                <div className="timeline-card">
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
                              <Volume2 size={10} />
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
                        {config.alarmEnabled ? <BellRing size={12} /> : <BellOff size={12} />}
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

                <div className="studio-side">
                  {config.autoMorphShieldScene ? (
                    <div className="mini-action-row">
                      <button
                        type="button"
                        className={`mini-btn ${sceneEditSlot === 'sleep' ? 'active' : ''}`}
                        onClick={() => {
                          const sleepPod = normalizeSceneId(config.sleepScene);
                          setSceneEditSlot('sleep');
                          setPreviewScene(sleepPod);
                          audioRef.current?.setAuditionScene(null);
                        }}
                      >
                        入睡舱：{POD_SHORT_LABELS[normalizeSceneId(config.sleepScene)]}
                      </button>
                      <button
                        type="button"
                        className={`mini-btn ${sceneEditSlot === 'shield' ? 'active' : ''}`}
                        onClick={() => {
                          const shieldPod = normalizeSceneId(config.shieldScene);
                          setSceneEditSlot('shield');
                          setPreviewScene(shieldPod);
                          if (audioState.isPlaying) {
                            audioRef.current?.setAuditionScene(shieldPod);
                          }
                        }}
                      >
                        抗震舱：{POD_SHORT_LABELS[normalizeSceneId(config.shieldScene)]}
                      </button>
                    </div>
                  ) : (
                    <div className="studio-lock-note">
                      <span>{activeSceneMeta.name}</span>
                      <code>{activeSceneMeta.targetHz} · 整夜锁定</code>
                    </div>
                  )}

                  <SpectrumHud
                    sampleRate={audioState.sampleRate}
                    isPlaying={audioState.isPlaying || audioState.alarmRinging}
                    isVisible={spectrumVisible}
                    accentHex={activeSceneMeta.accentHex}
                    footstepActive={footstepHint}
                    getFrequencyData={getFrequencyData}
                    getFrequencyBinCount={getFrequencyBinCount}
                  />

                  <div className="mini-action-row">
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => {
                        setDrawerTab('nature');
                        setDrawerOpen(true);
                      }}
                    >
                      <Waves size={13} />
                      9 路物理声景
                    </button>
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => {
                        setDrawerTab('tuning');
                        setDrawerOpen(true);
                      }}
                    >
                      <SlidersHorizontal size={13} />
                      驻波 PEQ &amp; 导出
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Default Compact Sanctuary Floating Bottom Glass Dock (~62px tall) */}
          <div className="dock-compact control-card glass-card hud-interactive">
            <button
              type="button"
              className={`play-btn ${audioState.isPlaying ? 'playing' : ''}`}
              onClick={handleTogglePlay}
              title="播放 / 暂停静界护眠 (快捷键 Space)"
            >
              {audioState.isPlaying ? <Pause size={16} /> : <Play size={16} />}
              <span>{audioState.isPlaying ? '暂停护眠' : '开始护眠'}</span>
            </button>

            <div className="dock-pods" role="tablist" aria-label="四大旗舰睡眠舱切换">
              {POD_SCENE_IDS.map((id, idx) => {
                const meta = SCENE_CATALOG[id];
                const isActive =
                  !config.autoMorphShieldScene || sceneEditSlot === 'sleep'
                    ? normalizeSceneId(config.sleepScene) === id
                    : normalizeSceneId(config.shieldScene) === id;
                const isShieldSlot = config.autoMorphShieldScene && sceneEditSlot === 'shield';
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`pod-pill ${isActive ? (isShieldSlot ? 'shield-active' : 'active') : ''}`}
                    style={{ '--chip-color': meta.accentHex } as React.CSSProperties}
                    onClick={() => handleSceneChip(id)}
                    title={`${meta.name} · ${meta.tag} (快捷键 ${idx + 1})`}
                  >
                    <span className="pod-pill-dot" />
                    <span className="pod-pill-name">{POD_SHORT_LABELS[id]}</span>
                    <small className="pod-pill-tag">{meta.tag}</small>
                  </button>
                );
              })}
            </div>

            <div className="dock-volume" title="主输出音量（先定早间舒适响度）">
              <Volume2 size={14} className="dock-volume-icon" />
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.01}
                value={config.masterVolume}
                aria-label="主输出音量"
                onChange={(e) => handleConfigChange({ masterVolume: Number(e.target.value) })}
              />
              <code>{Math.round(config.masterVolume * 100)}%</code>
            </div>

            <button
              type="button"
              className={`dock-alarm-btn ${config.alarmEnabled ? 'on' : ''}`}
              onClick={() => {
                const next = !config.alarmEnabled;
                handleConfigChange({ alarmEnabled: next });
                showToast(next ? `晨间闹钟已开启 · ${config.alarmTime}` : '晨间闹钟已关闭');
              }}
              title={config.alarmEnabled ? `晨间闹钟 ${config.alarmTime} 开启中（点击关闭）` : `开启 ${config.alarmTime} 晨间闹钟`}
              aria-label={config.alarmEnabled ? '关闭晨间闹钟' : '开启晨间闹钟'}
              aria-pressed={config.alarmEnabled}
            >
              {config.alarmEnabled ? <BellRing size={14} className="alarm-bell-anim" /> : <BellOff size={14} />}
            </button>

            <button
              type="button"
              className={`dock-expand-btn ${dockExpanded ? 'expanded' : ''} ${warpAutoRunning || pinnedAuditionActive ? 'audition-hot' : ''}`}
              onClick={() => setDockExpanded((v) => !v)}
              aria-expanded={dockExpanded}
              title="展开或收起四阶段脱敏曲线、三段试听与实时频谱"
            >
              <span>声场与曲线</span>
              {dockExpanded ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
            </button>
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
          armWakeGuard(500);
          setDisplayMode('vivid');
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
