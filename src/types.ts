export type PodSceneId = 'abyss' | 'train' | 'space' | 'tent';

export type SceneId = PodSceneId | 'rain' | 'cabin';

export const POD_SCENE_IDS: PodSceneId[] = ['abyss', 'train', 'space', 'tent'];

export function normalizeSceneId(id: SceneId): PodSceneId {
  if (id === 'rain') return 'tent';
  if (id === 'cabin') return 'space';
  return id;
}

export type VisualRenderMode = '3d' | 'shader25d';

export type GpuQualityTier = 'eco' | 'balanced' | 'ultra';

export const DEFAULT_GPU_QUALITY: GpuQualityTier = 'balanced';

export type RoomSwitchKey = 'lamp' | 'curtain' | 'weather' | 'clock';

export type CameraPresetId = 'hero' | 'portal' | 'craft' | 'canopy';

export interface CameraPresetMeta {
  id: CameraPresetId;
  label: string;
  shortLabel: string;
  description: string;
}

export interface HotspotHoverState {
  key: RoomSwitchKey;
  label: string;
  actionHint: string;
  valueText: string;
  screenX: number;
  screenY: number;
  dragAxis: 'vertical' | 'horizontal' | null;
  isDragging: boolean;
}

export interface HotspotClickFeedback {
  key: RoomSwitchKey;
  label: string;
  screenX: number;
  screenY: number;
  timestampMs: number;
}

export interface ProjectedHotspotPin {
  key: RoomSwitchKey;
  label: string;
  valueText: string;
  screenX: number;
  screenY: number;
  visible: boolean;
}

export interface GpuTelemetrySnapshot {
  mode: VisualRenderMode;
  gpuQuality: GpuQualityTier;
  podId: PodSceneId;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  programs: number;
  fps: number;
  targetFps: number;
  dpr: number;
  canvasWidth: number;
  canvasHeight: number;
  postPasses: number;
  frameTimeMs: number;
}

export type NatureTrackId =
  | 'rain-tent'
  | 'rain-window'
  | 'rain-forest'
  | 'campfire'
  | 'blizzard-wind'
  | 'sleeper-train'
  | 'mountain-stream'
  | 'distant-thunder'
  | 'pine-chime';

export type NatureMix = Partial<Record<NatureTrackId, number>>;

export interface NatureTrackMeta {
  id: NatureTrackId;
  name: string;
  subtitle: string;
  group: 'rain' | 'pod' | 'nature';
  physicsModel: string;
  freqRange: string;
  sleepSensitive: boolean;
  realismScore: string;
}

export interface SoundPreset {
  id: string;
  podId: PodSceneId;
  name: string;
  subtitle: string;
  description: string;
  signatureTags: string[];
  sleepScene: PodSceneId;
  shieldScene: PodSceneId;
  natureMix: NatureMix;
  defaultLampLevel: number;
  defaultWeatherIntensity: number;
}

export interface RoomPropsState {
  lampLevel: number;        // 0..1 bedside 1950K lamp (default 0.45)
  curtainClose: number;     // 0..1 curtain/shutter/zipper (default 0.0; drives audio occlusion!)
  weatherIntensity: number; // 0..1 exterior weather intensity (default 0.65)
  clockMode: 'wall' | 'countdown' | 'off';
  clockText?: string;
  stageTag?: string;
}

export const DEFAULT_ROOM_PROPS: RoomPropsState = {
  lampLevel: 0.45,
  curtainClose: 0.0,
  weatherIntensity: 0.65,
  clockMode: 'wall',
  clockText: '23:00',
  stageTag: 'S1 入睡'
};

export type HardwareProfile = 'ipad-speakers' | 'desktop-speakers' | 'headphones';

export interface HardwareProfileMeta {
  id: HardwareProfile;
  shortLabel: string;
  title: string;
  badge: string;
  spec: string;
  description: string;
}

export const HARDWARE_PROFILE_LIST: HardwareProfileMeta[] = [
  {
    id: 'ipad-speakers',
    shortLabel: '自带扬声器',
    title: '手机 / 平板 / 电脑自带扬声器',
    badge: '护机防破音',
    spec: '78–235 Hz 护机高通 · 暖低频补偿',
    description:
      '专为手机、平板与笔记本内置小喇叭优化：启用 78 Hz 护机高通与 95–240 Hz 暖低频补偿，避免外放破音并关闭外放失真的双耳扩宽。若楼板重低音明显，建议搭配外接蓝牙或桌面音箱。'
  },
  {
    id: 'desktop-speakers',
    shortLabel: '外接音箱',
    title: '外接 / 桌面 / 蓝牙音箱',
    badge: '完整重低频',
    spec: '42–155 Hz 抗震床 · 单声道低频',
    description:
      '开放 42–155 Hz 物理重低频抗震床，强制低频单声道化防房间反相抵消，并关闭双耳扩宽。建议先将设备系统音量设为 60%–70%，再用音箱旋钮定合适响度。'
  },
  {
    id: 'headphones',
    shortLabel: '耳机模式',
    title: '入耳 / 头戴睡眠耳机',
    badge: '双耳空间声场',
    spec: '38–160 Hz 全频下潜 · 微双耳展宽',
    description:
      '启用柔和微双耳空间展宽（仅作用于离散微事件），低频完整下潜至 38 Hz。夜间长时间佩戴请控制适中音量并保持「熟睡降压」以保护听力。'
  }
];

export const HARDWARE_PROFILE_MAP: Record<HardwareProfile, HardwareProfileMeta> = {
  'ipad-speakers': HARDWARE_PROFILE_LIST[0],
  'desktop-speakers': HARDWARE_PROFILE_LIST[1],
  headphones: HARDWARE_PROFILE_LIST[2]
};

export type AuditionStage = 'fall-asleep' | 'deep-sleep' | 'shield';

export type SleepStage =
  | 'idle'
  | 'fall-asleep'
  | 'deep-sleep'
  | 'ramp'
  | 'shield'
  | 'alarm';

export type DisplayMode = 'vivid' | 'dim' | 'blackout';

export interface PeqBand {
  id: string;
  label: string;
  freq: number;
  gainDb: number;
  q: number;
  enabled: boolean;
}

export interface LayerMix {
  /** Layer 1: <160 Hz steady mono anti-footstep sub bed (0..1.5) */
  subBed: number;
  /** Layer 2: Procedural physical scene + nature mix bed (0..1.5) */
  organicBed: number;
  /** Layer 3: Shifted-Poisson discrete micro-events / morning cognitive camouflage (0..1.5) */
  microEvents: number;
  /** Layer 4: Pure JS Householder FDN velvet-noise spatial diffusion (0..1) */
  reverb: number;
}

export interface SleepScheduleConfig {
  /** HH:MM bedtime hint for timeline preview & offline export anchor */
  sleepTime: string;
  /** Fall-asleep duration before dimming down to deep valley (minutes) */
  fallAsleepMin: number;
  /** Relative dB in Stage 1 (0 dB = calibrated shield target ceiling) */
  fallAsleepDb: number;
  /** Relative dB in Stage 2 deep-sleep valley */
  deepDb: number;
  /** Relative dB in Stage 3/4 morning anti-footstep shield */
  shieldDb: number;
  /** HH:MM when upstairs neighbor typically starts moving */
  morningNoiseTime: string;
  /** Manual ramp duration (minutes), ignored when autoRampDuration is true */
  rampDurationMin: number;
  /** Auto-compute ramp duration so peak slope stays gentle */
  autoRampDuration: boolean;
  /** HH:MM morning wake alarm */
  alarmTime: string;
  /** Enable continuous progressive morning wake alarm */
  alarmEnabled: boolean;
  /** Scene played during fall-asleep & deep-sleep */
  sleepScene: SceneId;
  /** Scene morphed into during morning anti-footstep shield */
  shieldScene: SceneId;
  /** Allow morning shield to crossfade to a different secondary pod scene (default false: lock preset all night) */
  autoMorphShieldScene?: boolean;
  /** Periodic subtle 38-48 Hz pulse (post-curve -38 dBFS) to prevent ErP auto-standby */
  antiErpPulse: boolean;
  /** ISO 226 dynamic high-shelf attenuation during morning ramp */
  isoCompensation: boolean;
  /** Master UI gain (0..1) */
  masterVolume: number;
}

export interface ResolvedTimeline {
  startMs: number;
  deepStartMs: number;
  rampStartMs: number;
  shieldStartMs: number;
  alarmMs: number;
  totalMs: number;
  effectiveRampMin: number;
  deltaDb: number;
}

export interface TimelineEval {
  stage: SleepStage;
  stageLabel: string;
  /** Overall night progress (0..1) */
  progress01: number;
  /** Progress inside current stage (0..1) */
  stageProgress01: number;
  /** Target gain in dB relative to calibrated shield ceiling */
  targetDb: number;
  /** dB raised above deep valley (>= 0) */
  deltaFromDeepDb: number;
  /** Current instantaneous slope in dB/min */
  currentSlopeDbPerMin: number;
  /** Peak ramp slope in dB/min */
  peakSlopeDbPerMin: number;
  /** Average ramp slope in dB/min */
  avgSlopeDbPerMin: number;
  /** ISO 226 dynamic HighShelf @ 2500 Hz attenuation in dB (<= 0) */
  highShelfDb: number;
  /** Scene morph mix: 0 = sleepScene, 1 = shieldScene */
  morphMix: number;
  /** Incoming shield scene LPF cutoff Hz (90 -> 1800+) */
  newLpfHz: number;
  /** Outgoing sleep scene HPF cutoff Hz (40 -> 260) */
  oldHpfHz: number;
  /** Milliseconds remaining until alarm */
  remainingMs: number;
  /** Current evaluated wall timestamp (real or warped) */
  wallMs: number;
}

export interface KeepAliveStatus {
  audioSession: 'playback' | 'unsupported' | 'unknown';
  wakeLock: 'active' | 'fallback-video' | 'released' | 'unsupported';
  mediaSession: boolean;
  charging: boolean | null;
  batteryLevel: number | null;
}

export interface ExportProgress {
  active: boolean;
  stage: string;
  percent: number;
  backend: 'webcodecs-m4a' | 'wav-stream' | 'idle';
  error?: string;
  doneBytes?: number;
  fileName?: string;
}

export interface AudioRuntimeState {
  isPlaying: boolean;
  usingFallback: boolean;
  contextState: string;
  sampleRate: number;
  timeWarpActive: boolean;
  timeWarpAutoAdvance: boolean;
  warpProgress01: number;
  auditionStage: AuditionStage | null;
  timeline: TimelineEval | null;
  resolvedTimeline: ResolvedTimeline | null;
  clockDriftSec: number;
  lowBandEnergy: number;
  midBandEnergy: number;
  peakDb: number;
  keepAlive: KeepAliveStatus;
  customStemName: string | null;
  sweepActive: boolean;
  sweepFreqHz: number;
  lastError: string | null;
  loadingNatureIds?: NatureTrackId[];
  curtainOcclusion?: number;
  /** True while the continuous morning alarm (or live preview) is actively ringing */
  alarmRinging: boolean;
  /** True when ringing is triggered by manual preview rather than scheduled morning wake */
  alarmIsPreview: boolean;
  /** Wall timestamp when snooze ends (null if not snoozed) */
  alarmSnoozeUntilMs: number | null;
  /** Optional scene audition override while editing shield slot */
  auditionScene: PodSceneId | null;
}

export interface VisualControlState {
  scene: SceneId;
  secondaryScene: SceneId;
  /** 0 = scene, 1 = secondaryScene */
  morphMix: number;
  /** 1.0 = full preview, 0.06 = eye-safe dim, 0.0 = OLED pure black stop rAF */
  dimming: number;
  lowEnergy: number;
  midEnergy: number;
  stage: SleepStage;
  /** 60 = interactive vivid, 24 = idle vivid, 12 = dim, 0 = stopped blackout */
  fpsCap: number;
  /** Subtle ripple pulse (0..1) triggered on footstep test */
  footstepPulse: number;
  loopDurationSec: number;
  hasCustomBasePlate: boolean;
  roomProps?: Partial<RoomPropsState>;
  cameraYawDeg?: number;
  cameraPitchDeg?: number;
  footstepImpulseSec?: number;
  captureMode?: boolean;
  gpuQuality?: GpuQualityTier;
  cameraPresetId?: CameraPresetId;
}

export interface SleepVisualCompilerLog {
  ok: boolean;
  errors: string[];
  hasWebGL2: boolean;
  renderer?: string;
  podCount?: number;
  mode?: VisualRenderMode;
}

export interface VisualEngineApi {
  setState: (partial: Partial<VisualControlState>) => void;
  setRoomProps: (partial: Partial<RoomPropsState>) => void;
  getCompilerLog: () => SleepVisualCompilerLog;
  setGpuQuality?: (tier: GpuQualityTier) => void;
  getGpuQuality?: () => GpuQualityTier;
  setCameraPreset?: (presetId: CameraPresetId, immediate?: boolean) => void;
  cycleCameraPreset?: () => CameraPresetId | null;
  resetCameraView?: (immediate?: boolean) => void;
  focusHotspot?: (key: RoomSwitchKey) => boolean;
  getActivePodPresets?: () => readonly CameraPresetMeta[];
  getProjectedHotspots?: () => readonly ProjectedHotspotPin[];
  getTelemetry?: () => GpuTelemetrySnapshot;
  dispose: () => void;
}

export interface SleepVisualDebugBridge {
  seekFrame: (frameIdx: number, fps?: number, loopDurationSec?: number) => void;
  setSeekLock: (locked: boolean) => void;
  resumeLive: () => void;
  setFixedResolution: (width: number | null, height: number | null) => void;
  setCameraPose: (yawDeg: number, pitchDeg: number) => void;
  setState: (partial: Partial<VisualControlState>) => void;
  setRoomProps: (partial: Partial<RoomPropsState>) => void;
  getCompilerLog: () => SleepVisualCompilerLog;
  setGpuQuality?: (tier: GpuQualityTier) => void;
  setCameraPreset?: (presetId: CameraPresetId, immediate?: boolean) => void;
  resetCamera?: (immediate?: boolean) => void;
  getTelemetry?: () => GpuTelemetrySnapshot;
  getCameraPresets?: () => readonly CameraPresetMeta[];
}

export interface SceneMeta {
  id: SceneId;
  name: string;
  subtitle: string;
  tag: string;
  accentHex: string;
  targetHz: string;
}

export const SCENE_CATALOG: Record<SceneId, SceneMeta> = {
  abyss: {
    id: 'abyss',
    name: '深海潜眠舱',
    subtitle: '圆筒耐压深海舱 · 丝绒水压暗涌、厚壳低通水流与深海慢潮',
    tag: '重步专精',
    accentHex: '#3E8E9B',
    targetHz: '45–150 Hz'
  },
  train: {
    id: 'train',
    name: '雨夜软卧舱',
    subtitle: '胡桃木夜行包厢 · 25m 钢轨四拍、斜雨打窗与远雷',
    tag: '王牌催眠',
    accentHex: '#C78A4E',
    targetHz: '48–680 Hz'
  },
  space: {
    id: 'space',
    name: '轨道太空舱',
    subtitle: '低轨穹顶静音茧 · 层流风道、恒压护盾与星尘微光',
    tag: '浅睡铁壁',
    accentHex: '#6F8BA0',
    targetHz: '52–1450 Hz'
  },
  tent: {
    id: 'tent',
    name: '深林雨夜帐篷',
    subtitle: '双坡帆布庇护营 · 鼓膜雨滴、银杉林雨与岩檐篝火',
    tag: '包裹庇护',
    accentHex: '#6A8F6B',
    targetHz: '94–1820 Hz'
  },
  rain: {
    id: 'rain',
    name: '深林雨夜帐篷',
    subtitle: '旧版别名 → 映射至深林雨夜帐篷',
    tag: '兼容别名',
    accentHex: '#5D8AA8',
    targetHz: '94–1820 Hz'
  },
  cabin: {
    id: 'cabin',
    name: '轨道太空舱',
    subtitle: '旧版别名 → 映射至轨道太空舱',
    tag: '兼容别名',
    accentHex: '#7A8C99',
    targetHz: '52–1450 Hz'
  }
};

export const DEFAULT_CONFIG: SleepScheduleConfig = {
  sleepTime: '23:00',
  fallAsleepMin: 40,
  fallAsleepDb: 0,
  deepDb: -6,
  shieldDb: 0,
  morningNoiseTime: '06:15',
  rampDurationMin: 45,
  autoRampDuration: true,
  alarmTime: '07:10',
  alarmEnabled: true,
  sleepScene: 'train',
  shieldScene: 'train',
  autoMorphShieldScene: false,
  antiErpPulse: true,
  isoCompensation: true,
  masterVolume: 1.0
};

export const DEFAULT_LAYER_MIX: LayerMix = {
  subBed: 0.76,
  organicBed: 1.12,
  microEvents: 0.58,
  reverb: 0.23
};

export const DEFAULT_PEQ_BANDS: PeqBand[] = [
  { id: 'room-1', label: '主驻波', freq: 63, gainDb: 0, q: 4.5, enabled: true },
  { id: 'room-2', label: '次驻波', freq: 112, gainDb: 0, q: 4.0, enabled: true },
  { id: 'room-3', label: '箱体浑浊', freq: 175, gainDb: 0, q: 3.0, enabled: true }
];
