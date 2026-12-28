/**
 * AbyssMask V5 Three.js 3D Sleep Pod Rendering Engine
 *
 * Architecture & GPU Efficiency Highlights:
 *   - 3-Tier GPU Quality System ('eco' | 'balanced' [default] | 'ultra'):
 *       * eco / balanced: Direct-to-Screen 0-FBO AgX-Night + Blue-Clamp + Vignette + IGN (0ms recompile!),
 *         analytical lamp halo quad, adaptive DPR (1.0 / 1.25 vivid, 0.75 / 0.90 dim), scaled portal ALU.
 *       * ultra / captureMode: Full RGBA16F HDR + quarter-res Micro-Bloom EyeSafePostPipeline (2 passes).
 *   - Lazy single-pod instantiation with 2-pod LRU residency + renderer.renderLists.dispose() on eviction.
 *   - Timer-gated idle scheduler (<= 18fps deep-idle/dim avoids 120Hz rAF wakeups) + IntersectionObserver
 *     + Page Visibility auto-suspend + FBO release when offscreen/hidden/blackout.
 *   - Full VisualEngineApi: camera presets, hotspot hover/click/pins, 3D clock sync, live GPU telemetry.
 */

import * as THREE from 'three';
import {
  DEFAULT_GPU_QUALITY,
  DEFAULT_ROOM_PROPS,
  POD_SCENE_IDS,
  normalizeSceneId,
  type CameraPresetId,
  type CameraPresetMeta,
  type GpuQualityTier,
  type GpuTelemetrySnapshot,
  type HotspotClickFeedback,
  type HotspotHoverState,
  type PodSceneId,
  type ProjectedHotspotPin,
  type RoomPropsState,
  type RoomSwitchKey,
  type SceneId,
  type SleepVisualCompilerLog,
  type SleepVisualDebugBridge,
  type VisualControlState,
  type VisualEngineApi
} from '../types';
import { EyeSafePostPipeline } from './pod3d/EyeSafePostPipeline';
import { PodCameraRig } from './pod3d/PodCameraRig';
import {
  createDirectEyeSafeUniforms,
  createPodPbrTextureLibrary,
  type DirectEyeSafeUniforms,
  type PodHandle,
  type PodPbrTextureLibrary
} from './pod3d/PodMaterialsAndGI';
import { buildAbyssCapsulePod } from './pod3d/pods/abyssCapsule';
import { buildForestTentPod } from './pod3d/pods/forestTent';
import { buildOrbitalPod } from './pod3d/pods/orbitalPod';
import { buildSleeperTrainPod } from './pod3d/pods/sleeperTrain';

export type { SleepVisualCompilerLog, SleepVisualDebugBridge };

export type CustomPlateInput = TexImageSource | Blob | string;

export interface CustomBasePlateOptions {
  color: CustomPlateInput;
  depth?: CustomPlateInput | null;
}

export interface SleepVisualEngineOptions extends Partial<VisualControlState> {
  initialState?: Partial<VisualControlState>;
  gpuQuality?: GpuQualityTier;
  onRoomPropsChange?: (nextProps: RoomPropsState, changedKey: RoomSwitchKey) => void;
  onHotspotHoverChange?: (hover: HotspotHoverState | null) => void;
  onHotspotClickFeedback?: (feedback: HotspotClickFeedback) => void;
  onPresetChange?: (presetId: CameraPresetId | null) => void;
  onTelemetry?: (snapshot: GpuTelemetrySnapshot) => void;
  onBlankCanvasTap?: () => void;
  onInteraction?: () => void;
}

declare global {
  interface Window {
    __sleepVisual?: SleepVisualDebugBridge;
  }
}

const DEFAULT_VISUAL_STATE: VisualControlState = {
  scene: 'abyss',
  secondaryScene: 'abyss',
  morphMix: 0,
  dimming: 1.0,
  lowEnergy: 0.14,
  midEnergy: 0.10,
  stage: 'idle',
  fpsCap: 60,
  footstepPulse: 0,
  loopDurationSec: 30,
  hasCustomBasePlate: false,
  gpuQuality: DEFAULT_GPU_QUALITY
};

const EYE_BLINK_DURATION_MS = 1000; // 1.0s Eye-Blink Dip-to-Black cross-pod transition
const EYE_BLINK_SWAP_FRAC = 0.46;   // Swap active 3D pod at pure dark midpoint
const INTERACTIVE_BOOST_MS = 1500;  // Keep full interactive FPS during spring convergence
const DEEP_IDLE_AFTER_MS = 8000;    // Drop to deep-idle repose FPS after 8s inactivity
const MAX_CACHED_PODS = 2;          // Keep at most 2 pods resident in GPU VRAM
const MAX_ULTRA_PIXELS = 4_100_000; // 4.1M pixel budget ceiling on ultra live displays
const TELEMETRY_EMIT_MS = 1000;     // 1 Hz throttled telemetry push

function detectUrlCaptureFlag(): boolean {
  if (typeof window === 'undefined' || !window.location) return false;
  return /[?&]capture(?:=|&|$)/i.test(window.location.search);
}

function detectUrlQualityOverride(): GpuQualityTier | null {
  if (typeof window === 'undefined' || !window.location) return null;
  const m = /[?&]quality=(eco|balanced|ultra)(?:&|$)/i.exec(window.location.search);
  return m ? (m[1]!.toLowerCase() as GpuQualityTier) : null;
}

function qualityToUniformValue(tier: GpuQualityTier): number {
  if (tier === 'eco') return 0.0;
  if (tier === 'ultra') return 2.0;
  return 1.0;
}

function extractInitialVisualState(opts?: SleepVisualEngineOptions): Partial<VisualControlState> {
  if (!opts) return {};
  const {
    initialState,
    onRoomPropsChange: _a,
    onHotspotHoverChange: _b,
    onHotspotClickFeedback: _c,
    onPresetChange: _d,
    onTelemetry: _e,
    onBlankCanvasTap: _f,
    onInteraction: _g,
    ...directState
  } = opts;
  void _a;
  void _b;
  void _c;
  void _d;
  void _e;
  void _f;
  void _g;
  return {
    ...directState,
    ...(initialState ?? {})
  };
}

export class SleepVisualEngine implements VisualEngineApi {
  private readonly canvas: HTMLCanvasElement;
  private readonly onRoomPropsChangeCb?: (nextProps: RoomPropsState, key: RoomSwitchKey) => void;
  private readonly onHotspotHoverChangeCb?: (hover: HotspotHoverState | null) => void;
  private readonly onHotspotClickFeedbackCb?: (feedback: HotspotClickFeedback) => void;
  private readonly onPresetChangeCb?: (presetId: CameraPresetId | null) => void;
  private readonly onTelemetryCb?: (snapshot: GpuTelemetrySnapshot) => void;
  private readonly onBlankCanvasTapCb?: () => void;
  private readonly onInteractionCb?: () => void;

  private gl: WebGL2RenderingContext | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene3D: THREE.Scene | null = null;
  private directUniforms: DirectEyeSafeUniforms = createDirectEyeSafeUniforms();
  private texLib: PodPbrTextureLibrary | null = null;
  private pods: Partial<Record<PodSceneId, PodHandle>> = {};
  private podLruOrder: PodSceneId[] = [];
  private lastVisiblePodId: PodSceneId | null = null;
  private cameraRig: PodCameraRig | null = null;
  private postPipeline: EyeSafePostPipeline | null = null;
  private pageHidden = typeof document !== 'undefined' ? document.hidden : false;
  private isCanvasOffscreen = false;

  private state: VisualControlState;
  private roomProps: RoomPropsState;
  private gpuQuality: GpuQualityTier;
  private currentDpr = 1.0;

  // Locked seek-mode safety
  private isManualSeekLocked = false;
  private pendingLiveState: Partial<VisualControlState> | null = null;
  private lockedBridgeKeys = new Set<keyof VisualControlState>();

  // Fixed resolution lock for 4K / 1080P offline capture
  private fixedWidth: number | null = null;
  private fixedHeight: number | null = null;

  // 1.0s Eye-Blink Dip-to-Black cross-pod transition state
  private displayedPodId: PodSceneId;
  private targetPodId: PodSceneId;
  private blinkTransitionStartMs: number | null = null;

  private compilerErrors: string[] = [];
  private rendererLabel = 'none';
  private engineReady = false;
  private isBlackedOut = false;
  private isDisposed = false;

  // Adaptive loop & timer-gated wakeup state
  private rafId: number | null = null;
  private idleTimerId: number | null = null;
  private originTimeMs = 0;
  private lastRenderTimeMs = -Infinity;
  private lastTickTimeMs = 0;
  private lastInteractionMs = -Infinity;
  private liveFrameCounter = 0;

  // Live GPU telemetry accumulators (zero allocations in hot loop)
  private lastFrameDrawCalls = 0;
  private lastFrameTriangles = 0;
  private lastPostPasses = 0;
  private smoothedFps = 0;
  private smoothedFrameTimeMs = 0;
  private lastTelemetryEmitMs = -Infinity;
  private lastPerfFrameMs = -Infinity;

  private resizeObserver: ResizeObserver | null = null;
  private intersectionObserver: IntersectionObserver | null = null;
  private readonly boundWindowResize: () => void;
  private readonly boundVisibilityChange: () => void;
  private readonly boundContextLost: (ev: Event) => void;
  private readonly boundContextRestored: () => void;
  private readonly boundTick: (nowMs: number) => void;
  private readonly debugBridge: SleepVisualDebugBridge;

  constructor(canvas: HTMLCanvasElement, options?: SleepVisualEngineOptions) {
    this.canvas = canvas;
    this.onRoomPropsChangeCb = options?.onRoomPropsChange;
    this.onHotspotHoverChangeCb = options?.onHotspotHoverChange;
    this.onHotspotClickFeedbackCb = options?.onHotspotClickFeedback;
    this.onPresetChangeCb = options?.onPresetChange;
    this.onTelemetryCb = options?.onTelemetry;
    this.onBlankCanvasTapCb = options?.onBlankCanvasTap;
    this.onInteractionCb = options?.onInteraction;

    const initPatch = extractInitialVisualState(options);
    const urlCapture = detectUrlCaptureFlag();
    const urlQuality = detectUrlQualityOverride();

    this.gpuQuality = urlQuality ?? options?.gpuQuality ?? initPatch.gpuQuality ?? DEFAULT_GPU_QUALITY;

    this.state = {
      ...DEFAULT_VISUAL_STATE,
      ...initPatch,
      gpuQuality: this.gpuQuality,
      captureMode: Boolean(initPatch.captureMode || urlCapture)
    };

    this.roomProps = {
      ...DEFAULT_ROOM_PROPS,
      ...(initPatch.roomProps ?? {})
    };

    const initialPod = this.resolveDesiredPodId(this.state);
    this.displayedPodId = initialPod;
    this.targetPodId = initialPod;

    this.originTimeMs = typeof performance !== 'undefined' ? performance.now() : 0;
    this.lastTickTimeMs = this.originTimeMs;

    this.boundWindowResize = () => this.resize();
    this.boundVisibilityChange = () => {
      this.pageHidden = typeof document !== 'undefined' ? document.hidden : false;
      if (this.pageHidden && !this.isManualSeekLocked) {
        this.stopLoop();
        this.postPipeline?.releaseTargets();
      } else if (!this.pageHidden && !this.isManualSeekLocked) {
        this.syncPowerSchedule(true);
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.boundVisibilityChange);
    }

    this.boundContextLost = (ev: Event) => {
      ev.preventDefault();
      this.stopLoop();
      this.engineReady = false;
    };
    this.boundContextRestored = () => {
      if (this.isDisposed) return;
      this.disposeThreeResources();
      this.initThreePipeline();
      this.resize();
      if (!this.isManualSeekLocked) {
        this.syncPowerSchedule(true);
      }
    };
    this.boundTick = (nowMs: number) => this.onAnimationFrame(nowMs);

    // Register WebGL context lifecycle listeners ONCE in constructor (prevents duplicate bindings on restore!)
    this.canvas.addEventListener('webglcontextlost', this.boundContextLost, false);
    this.canvas.addEventListener('webglcontextrestored', this.boundContextRestored, false);

    this.initThreePipeline();

    if (initPatch.cameraPresetId) {
      this.setCameraPreset(initPatch.cameraPresetId, true);
    }
    if (initPatch.cameraYawDeg !== undefined || initPatch.cameraPitchDeg !== undefined) {
      this.cameraRig?.setPoseImmediate(
        initPatch.cameraYawDeg ?? 0,
        initPatch.cameraPitchDeg ?? 0
      );
    }

    this.setupResizeAndVisibilityObservers();
    this.resize();

    this.debugBridge = {
      seekFrame: (frameIdx: number, fps = 30, loopDurationSec = 30) =>
        this.seekFrame(frameIdx, fps, loopDurationSec),
      setSeekLock: (locked: boolean) => this.setSeekLock(locked),
      resumeLive: () => this.resumeLive(),
      setFixedResolution: (width: number | null, height: number | null) =>
        this.setFixedResolution(width, height),
      setCameraPose: (yawDeg: number, pitchDeg: number) => this.setCameraPose(yawDeg, pitchDeg),
      setState: (partial: Partial<VisualControlState>) => this.applyStateInternal(partial, true),
      setRoomProps: (partial: Partial<RoomPropsState>) => this.setRoomProps(partial),
      getCompilerLog: () => this.getCompilerLog(),
      setGpuQuality: (tier: GpuQualityTier) => this.setGpuQuality(tier),
      setCameraPreset: (presetId: CameraPresetId, immediate = false) =>
        this.setCameraPreset(presetId, immediate),
      resetCamera: (immediate = false) => this.resetCameraView(immediate),
      getTelemetry: () => this.getTelemetry(),
      getCameraPresets: () => this.getActivePodPresets()
    };

    if (typeof window !== 'undefined') {
      window.__sleepVisual = this.debugBridge;
    }

    this.syncPowerSchedule(true);
  }

  // ---------------------------------------------------------------------------
  // Public VisualEngineApi & Debug Bridge Controls
  // ---------------------------------------------------------------------------

  public getState(): Readonly<VisualControlState> {
    return this.state;
  }

  public getRoomProps(): Readonly<RoomPropsState> {
    return this.roomProps;
  }

  public getGpuQuality(): GpuQualityTier {
    return this.gpuQuality;
  }

  private resetFpsTelemetry(): void {
    this.lastPerfFrameMs = -Infinity;
    this.smoothedFps = 0;
  }

  public setGpuQuality(tier: GpuQualityTier): void {
    if (this.isDisposed || this.gpuQuality === tier) return;
    this.gpuQuality = tier;
    this.state.gpuQuality = tier;
    this.directUniforms.uQualityTier.value = qualityToUniformValue(tier);
    this.resetFpsTelemetry();

    if (!this.shouldUsePostPipeline()) {
      this.postPipeline?.releaseTargets();
      this.lastPostPasses = 0;
    }

    for (const id of POD_SCENE_IDS) {
      const pod = this.pods[id];
      if (pod) this.applyQualityToPod(pod, tier);
    }

    // Recompute DPR budget & immediately re-render at new tier (0ms shader recompile!)
    this.resize();
    if (!this.isManualSeekLocked) {
      this.markInteraction();
      this.syncPowerSchedule(true);
    }
  }

  public setCameraPreset(presetId: CameraPresetId, immediate = false): void {
    if (this.isDisposed) return;
    const pod = this.ensurePodBuilt(this.displayedPodId);
    this.cameraRig?.setPreset(presetId, pod, immediate);
    this.state.cameraPresetId = presetId;
    if (!this.isManualSeekLocked && !this.shouldStopForBlackout()) {
      this.markInteraction();
      this.syncPowerSchedule(immediate);
    }
  }

  public cycleCameraPreset(): CameraPresetId | null {
    if (this.isDisposed) return null;
    const pod = this.ensurePodBuilt(this.displayedPodId);
    const next = this.cameraRig?.cyclePreset(pod) ?? null;
    if (next) this.state.cameraPresetId = next;
    if (!this.isManualSeekLocked && !this.shouldStopForBlackout()) {
      this.markInteraction();
      this.syncPowerSchedule(false);
    }
    return next;
  }

  public resetCameraView(immediate = false): void {
    this.setCameraPreset('hero', immediate);
  }

  public focusHotspot(key: RoomSwitchKey): boolean {
    if (this.isDisposed) return false;
    const pod = this.ensurePodBuilt(this.displayedPodId);
    const ok = this.cameraRig?.focusHotspot(key, pod) ?? false;
    if (ok && !this.isManualSeekLocked && !this.shouldStopForBlackout()) {
      this.markInteraction();
      this.syncPowerSchedule(false);
    }
    return ok;
  }

  public getActivePodPresets(): readonly CameraPresetMeta[] {
    const pod = this.pods[this.displayedPodId] ?? null;
    return this.cameraRig?.getPresetsMeta(pod) ?? [];
  }

  public getProjectedHotspots(): readonly ProjectedHotspotPin[] {
    const pod = this.pods[this.displayedPodId] ?? null;
    return this.cameraRig?.getProjectedHotspots(pod) ?? [];
  }

  public getTelemetry(): GpuTelemetrySnapshot {
    const nowMs = typeof performance !== 'undefined' ? performance.now() : 0;
    const info = this.renderer?.info;
    const targetFps = this.isManualSeekLocked ? 0 : this.getEffectiveFpsCap(nowMs);
    return {
      mode: '3d',
      gpuQuality: this.gpuQuality,
      podId: this.displayedPodId,
      drawCalls: this.lastFrameDrawCalls,
      triangles: this.lastFrameTriangles,
      geometries: info?.memory.geometries ?? 0,
      textures: info?.memory.textures ?? 0,
      programs: info?.programs?.length ?? 0,
      fps: targetFps === 0 ? 0 : Math.round(this.smoothedFps * 10) / 10,
      targetFps,
      dpr: Math.round(this.currentDpr * 100) / 100,
      canvasWidth: this.canvas.width,
      canvasHeight: this.canvas.height,
      postPasses: this.lastPostPasses,
      frameTimeMs: Math.round(this.smoothedFrameTimeMs * 100) / 100
    };
  }

  public setState(partial: Partial<VisualControlState>): void {
    this.applyStateInternal(partial, false);
  }

  private applyStateInternal(partial: Partial<VisualControlState>, fromDebugBridge: boolean): void {
    if (this.isDisposed) return;

    let effectivePatch: Partial<VisualControlState> = partial;
    if (this.isManualSeekLocked) {
      if (fromDebugBridge) {
        for (const k of Object.keys(partial) as Array<keyof VisualControlState>) {
          this.lockedBridgeKeys.add(k);
        }
      } else {
        this.pendingLiveState = {
          ...(this.pendingLiveState ?? {}),
          ...partial
        };
        const filtered: Partial<VisualControlState> = {};
        for (const k of Object.keys(partial) as Array<keyof VisualControlState>) {
          if (!this.lockedBridgeKeys.has(k)) {
            (filtered as Record<string, unknown>)[k] = partial[k];
          }
        }
        effectivePatch = filtered;
      }
    }

    if (effectivePatch.gpuQuality !== undefined && effectivePatch.gpuQuality !== this.gpuQuality) {
      this.setGpuQuality(effectivePatch.gpuQuality);
    }

    const prevDimming = this.state.dimming;
    const nextDimming =
      effectivePatch.dimming !== undefined
        ? Math.max(0, Math.min(1, effectivePatch.dimming))
        : prevDimming;

    let nextFpsCap =
      effectivePatch.fpsCap !== undefined ? effectivePatch.fpsCap : this.state.fpsCap;
    if (effectivePatch.dimming !== undefined && effectivePatch.fpsCap === undefined) {
      if (nextDimming <= 0.001) {
        nextFpsCap = 0;
      } else if (nextDimming <= 0.25) {
        nextFpsCap = 12;
      } else if (this.state.fpsCap <= 15) {
        nextFpsCap = 60;
      }
    }

    if (effectivePatch.roomProps) {
      this.mergeRoomPropsInPlace(effectivePatch.roomProps);
    }

    if (effectivePatch.cameraYawDeg !== undefined || effectivePatch.cameraPitchDeg !== undefined) {
      const curPose = this.cameraRig?.getPose() ?? { yawDeg: 0, pitchDeg: 0 };
      this.cameraRig?.setPoseImmediate(
        effectivePatch.cameraYawDeg ?? curPose.yawDeg,
        effectivePatch.cameraPitchDeg ?? curPose.pitchDeg
      );
    }

    // Mutate hot telemetry fields in place to avoid high-frequency object churn (10Hz AudioEngine updates!)
    if (effectivePatch.scene !== undefined) this.state.scene = effectivePatch.scene;
    if (effectivePatch.secondaryScene !== undefined) this.state.secondaryScene = effectivePatch.secondaryScene;
    if (effectivePatch.morphMix !== undefined) {
      this.state.morphMix = Math.max(0, Math.min(1, effectivePatch.morphMix));
    }
    this.state.dimming = nextDimming;
    this.state.fpsCap = nextFpsCap;
    if (effectivePatch.lowEnergy !== undefined) {
      this.state.lowEnergy = Math.max(0, Math.min(1.5, effectivePatch.lowEnergy));
    }
    if (effectivePatch.midEnergy !== undefined) {
      this.state.midEnergy = Math.max(0, Math.min(1.5, effectivePatch.midEnergy));
    }
    if (effectivePatch.stage !== undefined) this.state.stage = effectivePatch.stage;
    if (effectivePatch.footstepPulse !== undefined) {
      this.state.footstepPulse = Math.max(0, Math.min(1, effectivePatch.footstepPulse));
    }
    if (effectivePatch.footstepImpulseSec !== undefined) {
      this.state.footstepImpulseSec = effectivePatch.footstepImpulseSec;
    }
    if (effectivePatch.loopDurationSec !== undefined && effectivePatch.loopDurationSec > 0) {
      this.state.loopDurationSec = effectivePatch.loopDurationSec;
    }
    if (effectivePatch.captureMode !== undefined) {
      this.state.captureMode = effectivePatch.captureMode;
    }
    if (effectivePatch.cameraPresetId !== undefined) {
      this.setCameraPreset(effectivePatch.cameraPresetId, this.isManualSeekLocked);
    }

    const desiredPod = this.resolveDesiredPodId(this.state);
    if (this.isManualSeekLocked) {
      this.targetPodId = desiredPod;
      this.displayedPodId = desiredPod;
      this.blinkTransitionStartMs = null;
      this.syncPodVisibility(desiredPod);
      if (this.state.dimming <= 0.001) {
        this.clearPureBlack();
      }
      return;
    }

    if (desiredPod !== this.targetPodId) {
      this.targetPodId = desiredPod;
      const nowMs = typeof performance !== 'undefined' ? performance.now() : 0;
      if (desiredPod !== this.displayedPodId) {
        this.blinkTransitionStartMs = nowMs;
        this.markInteraction();
      }
    }

    // Re-evaluate DPR when crossing between vivid and dim mode
    if ((prevDimming <= 0.25) !== (nextDimming <= 0.25) && prevDimming > 0.001 && nextDimming > 0.001) {
      this.resize();
    }

    const wokeFromBlackout = prevDimming <= 0.001 && nextDimming > 0.001;
    const enteredBlackout = prevDimming > 0.001 && nextDimming <= 0.001;
    if (wokeFromBlackout || enteredBlackout || this.rafId === null && this.idleTimerId === null) {
      this.syncPowerSchedule(wokeFromBlackout);
    }
  }

  private mergeRoomPropsInPlace(partial: Partial<RoomPropsState>): void {
    if (partial.lampLevel !== undefined) {
      this.roomProps.lampLevel = Math.max(0, Math.min(1, partial.lampLevel));
    }
    if (partial.curtainClose !== undefined) {
      this.roomProps.curtainClose = Math.max(0, Math.min(1, partial.curtainClose));
    }
    if (partial.weatherIntensity !== undefined) {
      this.roomProps.weatherIntensity = Math.max(0, Math.min(1, partial.weatherIntensity));
    }
    if (partial.clockMode !== undefined) this.roomProps.clockMode = partial.clockMode;
    if (partial.clockText !== undefined) this.roomProps.clockText = partial.clockText;
    if (partial.stageTag !== undefined) this.roomProps.stageTag = partial.stageTag;
  }

  public setRoomProps(partial: Partial<RoomPropsState>): void {
    if (this.isDisposed) return;
    const onlyClockChanged =
      partial.lampLevel === undefined &&
      partial.curtainClose === undefined &&
      partial.weatherIntensity === undefined;

    this.mergeRoomPropsInPlace(partial);
    this.state.roomProps = this.roomProps;

    if (!this.isManualSeekLocked) {
      if (!onlyClockChanged) {
        this.markInteraction();
      }
      this.syncPowerSchedule(true);
    }
  }

  /**
   * Synchronizes the 3D diegetic bedside clock text & stage tag immediately (#8 desync fix).
   */
  public setClockDisplay(clockText: string, stageTag: string): void {
    this.setRoomProps({ clockText, stageTag });
  }

  public setSeekLock(locked: boolean): void {
    if (this.isDisposed) return;
    if (locked) {
      this.isManualSeekLocked = true;
      this.stopLoop();
    } else {
      this.resumeLive();
    }
  }

  public resumeLive(): void {
    if (this.isDisposed) return;
    const wasLocked = this.isManualSeekLocked;
    this.isManualSeekLocked = false;
    this.lockedBridgeKeys.clear();
    this.resetFpsTelemetry();

    if (this.pendingLiveState) {
      const cached = this.pendingLiveState;
      this.pendingLiveState = null;
      this.applyStateInternal(cached, false);
    } else if (wasLocked) {
      this.syncPowerSchedule(true);
    }
  }

  public setFixedResolution(width: number | null, height: number | null): void {
    if (this.isDisposed) return;
    if (width !== null && height !== null && width > 0 && height > 0) {
      this.fixedWidth = Math.max(1, Math.round(width));
      this.fixedHeight = Math.max(1, Math.round(height));
    } else {
      this.fixedWidth = null;
      this.fixedHeight = null;
    }
    this.resize();
  }

  public setCameraPose(yawDeg: number, pitchDeg: number): void {
    if (this.isDisposed) return;
    this.cameraRig?.setPoseImmediate(yawDeg, pitchDeg);
    this.state.cameraYawDeg = yawDeg;
    this.state.cameraPitchDeg = pitchDeg;
    if (!this.isManualSeekLocked && !this.shouldStopForBlackout()) {
      this.markInteraction();
      this.syncPowerSchedule(true);
    }
  }

  public triggerFootstepImpulse(impulseTimeSec?: number): void {
    if (this.isDisposed) return;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : 0;
    const tSec = impulseTimeSec ?? (nowMs - this.originTimeMs) / 1000;
    this.setState({ footstepImpulseSec: tSec });
  }

  public async setCustomBasePlate(
    _colorOrOptions: CustomPlateInput | CustomBasePlateOptions,
    _depthSource?: CustomPlateInput | null
  ): Promise<void> {
    void _colorOrOptions;
    void _depthSource;
    this.state.hasCustomBasePlate = false;
  }

  public clearCustomBasePlate(): void {
    this.state.hasCustomBasePlate = false;
  }

  public seekFrame(frameIdx: number, fps = 30, loopDurationSec = 30): void {
    if (this.isDisposed) return;

    this.isManualSeekLocked = true;
    this.stopLoop();

    if (!this.gl || !this.renderer || !this.engineReady) return;

    const safeFps = fps > 0 ? fps : 30;
    const safeLoop = loopDurationSec > 0 ? loopDurationSec : 30;

    if (this.canvas.width <= 0 || this.canvas.height <= 0) {
      this.resize();
    }

    if (this.state.dimming <= 0.001) {
      this.clearPureBlack();
      return;
    }

    const desiredPod = this.resolveDesiredPodId(this.state);
    this.displayedPodId = desiredPod;
    this.targetPodId = desiredPod;
    this.blinkTransitionStartMs = null;
    this.syncPodVisibility(desiredPod);

    const rawTime = (frameIdx / safeFps) % safeLoop;
    const exactTimeSec = rawTime < 0 ? rawTime + safeLoop : rawTime;

    this.isBlackedOut = false;
    this.renderPodAtTime(exactTimeSec, safeLoop, 0, 1.0, Math.round(frameIdx));
    this.gl.flush();
  }

  public getCompilerLog(): SleepVisualCompilerLog {
    return {
      ok: this.gl !== null && this.engineReady && this.compilerErrors.length === 0,
      errors: [...this.compilerErrors],
      hasWebGL2: this.gl !== null,
      renderer: this.rendererLabel,
      podCount: Object.keys(this.pods).length,
      mode: '3d'
    };
  }

  private getMaxDprForCurrentState(): number {
    const isDim = this.state.dimming <= 0.25;
    if (this.gpuQuality === 'eco') return isDim ? 0.75 : 1.0;
    if (this.gpuQuality === 'ultra') return isDim ? 1.0 : 1.75;
    return isDim ? 0.9 : 1.25; // balanced default (-31% fragment fill vs 1.5!)
  }

  public resize(): void {
    if (this.isDisposed) return;

    let targetW: number;
    let targetH: number;

    if (this.fixedWidth !== null && this.fixedHeight !== null) {
      targetW = this.fixedWidth;
      targetH = this.fixedHeight;
      this.currentDpr = 1.0;
    } else {
      const maxDpr = this.getMaxDprForCurrentState();
      const rawDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
      let dpr = Math.min(rawDpr, maxDpr);

      const cssW = this.canvas.clientWidth;
      const cssH = this.canvas.clientHeight;

      if (cssW > 0 && cssH > 0) {
        if (this.gpuQuality === 'ultra') {
          const estPixels = cssW * dpr * cssH * dpr;
          if (estPixels > MAX_ULTRA_PIXELS) {
            dpr *= Math.sqrt(MAX_ULTRA_PIXELS / estPixels);
          }
        }
        this.currentDpr = dpr;
        targetW = Math.max(1, Math.round(cssW * dpr));
        targetH = Math.max(1, Math.round(cssH * dpr));
      } else if (this.canvas.width > 0 && this.canvas.height > 0) {
        this.currentDpr = dpr;
        targetW = this.canvas.width;
        targetH = this.canvas.height;
      } else {
        this.currentDpr = 1.0;
        targetW = 1280;
        targetH = 720;
      }
    }

    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
      this.resetFpsTelemetry();
    }

    if (this.renderer) {
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(targetW, targetH, false);
    }

    if (!this.gl || this.isManualSeekLocked) return;

    if (this.shouldStopForBlackout()) {
      this.isBlackedOut = false;
      this.clearPureBlack();
    } else if (this.engineReady) {
      const nowMs = typeof performance !== 'undefined' ? performance.now() : 0;
      const loopDur = Math.max(this.state.loopDurationSec, 0.001);
      const elapsedSec = (nowMs - this.originTimeMs) / 1000;
      const wrappedSec = ((elapsedSec % loopDur) + loopDur) % loopDur;
      const blinkGain = this.evaluateEyeBlinkAndSwap(nowMs);
      this.renderPodAtTime(wrappedSec, loopDur, 0, blinkGain, this.liveFrameCounter, elapsedSec);
    }
  }

  public dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.stopLoop();

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    if (this.intersectionObserver) {
      this.intersectionObserver.disconnect();
      this.intersectionObserver = null;
    }

    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this.boundWindowResize);
      if (window.__sleepVisual === this.debugBridge) {
        delete window.__sleepVisual;
      }
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.boundVisibilityChange);
    }

    this.canvas.removeEventListener('webglcontextlost', this.boundContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.boundContextRestored);

    this.cameraRig?.dispose();
    this.cameraRig = null;
    this.disposeThreeResources();
    this.gl = null;
  }

  // ---------------------------------------------------------------------------
  // Internal Three.js 3D Pod Initialization & Shader Warmup
  // ---------------------------------------------------------------------------

  private initThreePipeline(): void {
    this.compilerErrors = [];
    this.engineReady = false;
    this.lastVisiblePodId = null;

    const preserveBuffer = Boolean(this.state.captureMode || detectUrlCaptureFlag());

    let gl: WebGL2RenderingContext | null = null;
    try {
      gl = this.canvas.getContext('webgl2', {
        alpha: false,
        antialias: false,
        depth: true,
        stencil: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: preserveBuffer,
        powerPreference: 'low-power'
      });
    } catch (err) {
      this.compilerErrors.push(
        `WebGL2 context creation threw: ${err instanceof Error ? err.message : String(err)}`
      );
    }

    if (!gl) {
      this.compilerErrors.push('WebGL2 is not supported in this browser/device context.');
      this.gl = null;
      return;
    }

    this.gl = gl;

    try {
      const dbgExt = gl.getExtension('WEBGL_debug_renderer_info');
      const unmasked = dbgExt ? gl.getParameter(dbgExt.UNMASKED_RENDERER_WEBGL) : null;
      this.rendererLabel = String(unmasked || gl.getParameter(gl.RENDERER) || 'WebGL2');

      const renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        context: gl,
        alpha: false,
        antialias: false,
        depth: true,
        stencil: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: preserveBuffer,
        powerPreference: 'low-power'
      });

      // Keep NoToneMapping + LinearSRGBColorSpace across ALL 3 tiers so toggling
      // eco <-> balanced <-> ultra runs inline AgX-Night with 0ms shader recompilation!
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
      renderer.autoClear = false;
      renderer.info.autoReset = false;
      renderer.debug.checkShaderErrors = true;
      renderer.debug.onShaderError = (_glCtx, _prog, vs, fs) => {
        const vsLog = gl.getShaderInfoLog(vs)?.trim();
        const fsLog = gl.getShaderInfoLog(fs)?.trim();
        if (vsLog) this.compilerErrors.push(`[VertexShader] ${vsLog}`);
        if (fsLog) this.compilerErrors.push(`[FragmentShader] ${fsLog}`);
      };
      this.renderer = renderer;

      const scene3D = new THREE.Scene();
      scene3D.background = new THREE.Color(0x000000);
      this.scene3D = scene3D;

      this.directUniforms = createDirectEyeSafeUniforms();
      this.directUniforms.uQualityTier.value = qualityToUniformValue(this.gpuQuality);
      this.directUniforms.uDirectOutput.value = this.shouldUsePostPipeline() ? 0.0 : 1.0;

      const texLib = createPodPbrTextureLibrary(this.directUniforms);
      this.texLib = texLib;

      this.pods = {};
      this.podLruOrder = [];
      this.ensurePodBuilt(this.displayedPodId);

      if (!this.cameraRig) {
        this.cameraRig = new PodCameraRig(this.canvas, {
          getActivePod: () => this.pods[this.displayedPodId] ?? null,
          getRoomProps: () => this.roomProps,
          onRoomPropsChange: (nextProps, key) => {
            this.mergeRoomPropsInPlace(nextProps);
            this.state.roomProps = this.roomProps;
            this.onRoomPropsChangeCb?.({ ...this.roomProps }, key);
            this.markInteraction();
            if (!this.isManualSeekLocked) {
              this.syncPowerSchedule(true);
            }
          },
          onHotspotHoverChange: (hover) => {
            this.onHotspotHoverChangeCb?.(hover);
          },
          onHotspotClickFeedback: (fb) => {
            this.onHotspotClickFeedbackCb?.(fb);
          },
          onPresetChange: (presetId) => {
            if (presetId) this.state.cameraPresetId = presetId;
            this.onPresetChangeCb?.(presetId);
          },
          onBlankCanvasTap: () => {
            this.markInteraction();
            this.onBlankCanvasTapCb?.();
          },
          onInteraction: () => {
            this.markInteraction();
            this.onInteractionCb?.();
          }
        });
      }

      this.postPipeline = new EyeSafePostPipeline(renderer);

      this.syncPodVisibility(this.displayedPodId);
      if (this.cameraRig) {
        renderer.compile(scene3D, this.cameraRig.camera);
      }

      this.engineReady = this.compilerErrors.length === 0;
    } catch (err) {
      this.compilerErrors.push(
        `Three.js V5 Pod pipeline initialization failed: ${err instanceof Error ? err.message : String(err)}`
      );
      this.engineReady = false;
    }
  }

  private disposeThreeResources(): void {
    this.postPipeline?.dispose();
    this.postPipeline = null;

    for (const id of POD_SCENE_IDS) {
      this.pods[id]?.dispose();
    }
    this.pods = {};
    this.podLruOrder = [];
    this.lastVisiblePodId = null;

    this.texLib?.dispose();
    this.texLib = null;

    this.renderer?.renderLists.dispose();
    this.renderer?.dispose();
    this.renderer = null;
    this.scene3D = null;
    this.engineReady = false;
  }

  // ---------------------------------------------------------------------------
  // Cross-Pod Eye-Blink Transition, Quality Sync & Per-Frame Rendering
  // ---------------------------------------------------------------------------

  private shouldUsePostPipeline(): boolean {
    return this.gpuQuality === 'ultra' || Boolean(this.state.captureMode);
  }

  private resolveDesiredPodId(st: VisualControlState): PodSceneId {
    const primary = normalizeSceneId(st.scene as SceneId);
    const secondary = normalizeSceneId(st.secondaryScene as SceneId);
    if (st.morphMix >= 0.5 && secondary !== primary) {
      return secondary;
    }
    return primary;
  }

  private buildPodById(id: PodSceneId, texLib: PodPbrTextureLibrary): PodHandle {
    if (id === 'abyss') return buildAbyssCapsulePod(texLib);
    if (id === 'train') return buildSleeperTrainPod(texLib);
    if (id === 'space') return buildOrbitalPod(texLib);
    return buildForestTentPod(texLib);
  }

  private applyQualityToPod(pod: PodHandle, tier: GpuQualityTier): void {
    pod.setQualityTier?.(tier);
    const qVal = qualityToUniformValue(tier);
    // Belt-and-suspenders: also sync uQuality on any portal ShaderMaterial & uGiQuality on materials
    pod.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      const mat = mesh.material;
      if (mat instanceof THREE.ShaderMaterial && mat.uniforms) {
        if (mat.uniforms.uQuality) mat.uniforms.uQuality.value = qVal;
        if (mat.uniforms.uGiQuality) mat.uniforms.uGiQuality.value = qVal;
      }
    });
  }

  private touchLruOrderInPlace(id: PodSceneId): void {
    const len = this.podLruOrder.length;
    if (len > 0 && this.podLruOrder[len - 1] === id) {
      return; // Zero allocations on steady-state frames!
    }
    const idx = this.podLruOrder.indexOf(id);
    if (idx !== -1) {
      this.podLruOrder.splice(idx, 1);
    }
    this.podLruOrder.push(id);
  }

  private ensurePodBuilt(id: PodSceneId): PodHandle | null {
    const existing = this.pods[id];
    if (existing) {
      this.touchLruOrderInPlace(id);
      return existing;
    }
    if (!this.texLib || !this.scene3D) return null;

    // Evict oldest inactive pod beyond MAX_CACHED_PODS + clear Three.js renderLists to prevent leaks!
    let evictedAny = false;
    while (this.podLruOrder.length >= MAX_CACHED_PODS) {
      const oldest = this.podLruOrder.find((k) => k !== this.displayedPodId && k !== id);
      if (!oldest) break;
      const oldPod = this.pods[oldest];
      if (oldPod) {
        this.scene3D.remove(oldPod.group);
        oldPod.dispose();
        delete this.pods[oldest];
        evictedAny = true;
      }
      const rmIdx = this.podLruOrder.indexOf(oldest);
      if (rmIdx !== -1) this.podLruOrder.splice(rmIdx, 1);
    }
    if (evictedAny) {
      this.renderer?.renderLists.dispose();
    }

    const built = this.buildPodById(id, this.texLib);
    this.applyQualityToPod(built, this.gpuQuality);
    built.group.visible = false;
    this.scene3D.add(built.group);
    this.pods[id] = built;
    this.podLruOrder.push(id);
    this.lastVisiblePodId = null;
    return built;
  }

  private syncPodVisibility(activeId: PodSceneId): PodHandle | null {
    const activePod = this.ensurePodBuilt(activeId);
    if (this.lastVisiblePodId === activeId) {
      return activePod;
    }
    if (this.lastVisiblePodId !== activeId) {
      this.resetFpsTelemetry();
    }
    for (let i = 0; i < POD_SCENE_IDS.length; i++) {
      const id = POD_SCENE_IDS[i]!;
      const pod = this.pods[id];
      if (pod) {
        pod.group.visible = id === activeId;
      }
    }
    this.lastVisiblePodId = activeId;
    return activePod;
  }

  private evaluateEyeBlinkAndSwap(nowMs: number): number {
    if (this.blinkTransitionStartMs === null) {
      if (this.displayedPodId !== this.targetPodId) {
        this.displayedPodId = this.targetPodId;
        this.syncPodVisibility(this.displayedPodId);
      }
      return 1.0;
    }

    const u = (nowMs - this.blinkTransitionStartMs) / EYE_BLINK_DURATION_MS;
    if (u >= 1.0) {
      this.displayedPodId = this.targetPodId;
      this.syncPodVisibility(this.displayedPodId);
      this.blinkTransitionStartMs = null;
      return 1.0;
    }

    if (u < EYE_BLINK_SWAP_FRAC) {
      const t = Math.max(0, u / EYE_BLINK_SWAP_FRAC);
      const s = t * t * (3 - 2 * t);
      return 1.0 - s;
    }

    if (this.displayedPodId !== this.targetPodId) {
      this.displayedPodId = this.targetPodId;
      this.syncPodVisibility(this.displayedPodId);
    }

    const t = Math.max(0, Math.min(1, (u - EYE_BLINK_SWAP_FRAC) / (1.0 - EYE_BLINK_SWAP_FRAC)));
    return t * t * (3 - 2 * t);
  }

  private evaluateFootstepPulse(currentElapsedSec: number): number {
    let pulse = Math.max(0, Math.min(1, this.state.footstepPulse));
    if (this.state.footstepImpulseSec !== undefined) {
      const age = currentElapsedSec - this.state.footstepImpulseSec;
      if (age >= 0 && age < 0.95) {
        const detEnv = Math.pow(1.0 - age / 0.95, 1.8);
        pulse = Math.max(pulse, detEnv);
      }
    }
    return pulse;
  }

  private renderPodAtTime(
    wrappedTimeSec: number,
    loopDurationSec: number,
    dtSec: number,
    blinkGain: number,
    frameIndex: number,
    unwrappedElapsedSec?: number,
    isRafTick = false
  ): void {
    if (!this.renderer || !this.scene3D || !this.cameraRig || !this.postPipeline || !this.engineReady) {
      return;
    }

    const tStart = typeof performance !== 'undefined' ? performance.now() : 0;

    const activePod = this.syncPodVisibility(this.displayedPodId);
    if (!activePod) return;

    const width = Math.max(1, this.canvas.width);
    const height = Math.max(1, this.canvas.height);

    this.cameraRig.updateCamera(
      activePod,
      width,
      height,
      wrappedTimeSec,
      loopDurationSec,
      dtSec,
      this.state.dimming,
      this.isManualSeekLocked
    );

    const safeDur = Math.max(loopDurationSec, 0.001);
    const rawPhase = (wrappedTimeSec / safeDur) % 1;
    const phase = rawPhase < 0 ? rawPhase + 1 : rawPhase;
    const pulse = this.evaluateFootstepPulse(unwrappedElapsedSec ?? wrappedTimeSec);
    const usePost = this.shouldUsePostPipeline();

    // Update shared direct-output & eye-safe uniforms once per frame
    const du = this.directUniforms;
    du.uDirectOutput.value = usePost ? 0.0 : 1.0;
    du.uViewportSize.value.set(width, height);
    du.uEyeDimming.value = this.state.dimming;
    du.uBlinkGain.value = blinkGain;
    du.uFootstepPulse.value = pulse;
    du.uDirectPhase.value = phase;
    du.uCaptureMode.value = this.state.captureMode ? 1.0 : 0.0;
    du.uFrameMod.value = ((frameIndex % 12) + 12) % 12;
    du.uQualityTier.value = qualityToUniformValue(this.gpuQuality);

    activePod.update(
      wrappedTimeSec,
      safeDur,
      this.state,
      this.roomProps,
      this.cameraRig.camera.position,
      this.cameraRig.getHoveredHotspotKey()
    );

    this.renderer.info.reset();

    if (usePost) {
      this.lastPostPasses = this.postPipeline.render({
        scene: this.scene3D,
        camera: this.cameraRig.camera,
        width,
        height,
        dimming: this.state.dimming,
        blinkGain,
        footstepPulse: pulse,
        phase,
        captureMode: Boolean(this.state.captureMode),
        frameIndex
      });
    } else {
      // Zero-FBO Direct-to-Screen Single Pass!
      if (this.postPipeline.hasAllocatedTargets()) {
        this.postPipeline.releaseTargets();
      }
      this.renderer.setRenderTarget(null);
      this.renderer.setClearColor(0x000000, 1);
      this.renderer.clear(true, true, false);
      this.renderer.render(this.scene3D, this.cameraRig.camera);
      this.lastPostPasses = 0;
    }

    this.lastFrameDrawCalls = this.renderer.info.render.calls;
    this.lastFrameTriangles = this.renderer.info.render.triangles;

    if (typeof performance !== 'undefined') {
      const nowMs = performance.now();
      const cpuMs = Math.max(0, nowMs - tStart);
      this.smoothedFrameTimeMs =
        this.smoothedFrameTimeMs === 0 ? cpuMs : this.smoothedFrameTimeMs * 0.85 + cpuMs * 0.15;

      // Gate FPS EMA strictly to genuine rAF-to-rAF intervals >= 8ms (prevents <5ms sync render spikes!)
      if (isRafTick) {
        if (this.lastPerfFrameMs > 0) {
          const frameDelta = nowMs - this.lastPerfFrameMs;
          if (frameDelta >= 8 && frameDelta < 2000) {
            const cap = Math.max(60, this.getEffectiveFpsCap(nowMs) * 1.15);
            const instFps = Math.min(cap, 1000 / frameDelta);
            this.smoothedFps =
              this.smoothedFps === 0 ? instFps : this.smoothedFps * 0.82 + instFps * 0.18;
          }
        }
        this.lastPerfFrameMs = nowMs;
      }

      if (this.onTelemetryCb && nowMs - this.lastTelemetryEmitMs >= TELEMETRY_EMIT_MS) {
        this.lastTelemetryEmitMs = nowMs;
        this.onTelemetryCb(this.getTelemetry());
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Adaptive 3-Tier Power Scheduler (Timer-Gated Idle + Offscreen/Blackout Stop)
  // ---------------------------------------------------------------------------

  private markInteraction(): void {
    this.lastInteractionMs = typeof performance !== 'undefined' ? performance.now() : 0;
    // Immediately cancel slow idle timer so user drag/preset/switch gets instant 60fps wakeup!
    if (this.idleTimerId !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.idleTimerId);
      this.idleTimerId = null;
    }
    if (!this.isManualSeekLocked && !this.shouldStopForBlackout() && this.rafId === null) {
      this.syncPowerSchedule(false);
    }
  }

  private shouldStopForBlackout(): boolean {
    return this.state.dimming <= 0.001 || this.state.fpsCap <= 0;
  }

  private getEffectiveFpsCap(nowMs: number): number {
    if (this.pageHidden || this.isCanvasOffscreen || this.shouldStopForBlackout()) {
      return 0;
    }
    const requested = this.state.fpsCap > 0 ? this.state.fpsCap : 60;

    // Eye-safe dim mode: ultra-low FPS
    if (this.state.dimming <= 0.25) {
      const dimCap = this.gpuQuality === 'eco' ? 8 : this.gpuQuality === 'ultra' ? 12 : 10;
      return Math.min(requested, dimCap);
    }

    const idleMs = nowMs - this.lastInteractionMs;
    const inInteractiveWindow =
      idleMs < INTERACTIVE_BOOST_MS ||
      this.blinkTransitionStartMs !== null ||
      Boolean(this.cameraRig?.isSpringSettling());

    if (inInteractiveWindow) {
      const activeCap = this.gpuQuality === 'eco' ? 45 : 60;
      return Math.min(requested, activeCap);
    }

    // Deep-idle repose after 8s of inactivity
    if (idleMs >= DEEP_IDLE_AFTER_MS) {
      const deepCap = this.gpuQuality === 'eco' ? 12 : this.gpuQuality === 'ultra' ? 24 : 15;
      return Math.min(requested, deepCap);
    }

    // Normal idle vivid
    const idleCap = this.gpuQuality === 'eco' ? 16 : this.gpuQuality === 'ultra' ? 30 : 20;
    return Math.min(requested, idleCap);
  }

  private clearPureBlack(): void {
    const gl = this.gl;
    if (!gl) return;

    this.postPipeline?.releaseTargets();
    this.lastPostPasses = 0;
    this.smoothedFps = 0;

    if (this.renderer) {
      this.renderer.setRenderTarget(null);
      this.renderer.setClearColor(0x000000, 1);
      this.renderer.clear(true, true, false);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, Math.max(1, this.canvas.width), Math.max(1, this.canvas.height));
    gl.clearColor(0.0, 0.0, 0.0, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.flush();

    this.isBlackedOut = true;
  }

  private scheduleNextTick(effectiveFps: number): void {
    if (this.isDisposed || this.isManualSeekLocked || typeof window === 'undefined') return;
    if (this.rafId !== null || this.idleTimerId !== null) return;

    // Timer-gated wakeup at <= 18fps eliminates 60-120Hz empty rAF wakeups on ProMotion displays!
    if (effectiveFps > 0 && effectiveFps <= 18) {
      const delayMs = Math.max(16, Math.floor(1000 / effectiveFps - 10));
      this.idleTimerId = window.setTimeout(() => {
        this.idleTimerId = null;
        if (!this.isDisposed && !this.isManualSeekLocked && this.rafId === null) {
          this.rafId = window.requestAnimationFrame(this.boundTick);
        }
      }, delayMs);
    } else {
      this.rafId = window.requestAnimationFrame(this.boundTick);
    }
  }

  private syncPowerSchedule(forceImmediateRender = false): void {
    if (this.isDisposed || this.isManualSeekLocked) return;

    if (this.shouldStopForBlackout()) {
      this.stopLoop();
      this.clearPureBlack();
      return;
    }

    if (this.pageHidden || this.isCanvasOffscreen) {
      this.stopLoop();
      return;
    }

    this.isBlackedOut = false;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : 0;

    if (forceImmediateRender && this.gl && this.engineReady) {
      const loopDur = Math.max(this.state.loopDurationSec, 0.001);
      const elapsedSec = (nowMs - this.originTimeMs) / 1000;
      const wrappedSec = ((elapsedSec % loopDur) + loopDur) % loopDur;
      const blinkGain = this.evaluateEyeBlinkAndSwap(nowMs);
      this.renderPodAtTime(wrappedSec, loopDur, 0, blinkGain, this.liveFrameCounter++, elapsedSec);
      this.lastRenderTimeMs = nowMs;
    }

    if (this.rafId === null && this.idleTimerId === null) {
      this.lastTickTimeMs = nowMs;
      this.scheduleNextTick(this.getEffectiveFpsCap(nowMs));
    }
  }

  private stopLoop(): void {
    if (typeof window !== 'undefined') {
      if (this.rafId !== null) {
        window.cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      if (this.idleTimerId !== null) {
        window.clearTimeout(this.idleTimerId);
        this.idleTimerId = null;
      }
    }
  }

  private onAnimationFrame(nowMs: number): void {
    this.rafId = null;
    if (this.isDisposed || this.isManualSeekLocked) return;

    if (this.shouldStopForBlackout()) {
      this.clearPureBlack();
      return;
    }

    const effectiveFps = this.getEffectiveFpsCap(nowMs);
    if (effectiveFps <= 0) {
      return;
    }

    const minIntervalMs = 1000 / effectiveFps;
    if (nowMs - this.lastRenderTimeMs >= minIntervalMs - 2.5) {
      const dtSec = Math.max(0, Math.min(0.25, (nowMs - this.lastTickTimeMs) / 1000));
      this.lastTickTimeMs = nowMs;
      this.lastRenderTimeMs = nowMs;

      const loopDur = Math.max(this.state.loopDurationSec, 0.001);
      const elapsedSec = (nowMs - this.originTimeMs) / 1000;
      const wrappedSec = ((elapsedSec % loopDur) + loopDur) % loopDur;
      const blinkGain = this.evaluateEyeBlinkAndSwap(nowMs);

      this.isBlackedOut = false;
      this.renderPodAtTime(
        wrappedSec,
        loopDur,
        dtSec,
        blinkGain,
        this.liveFrameCounter++,
        elapsedSec,
        true
      );

      if (this.state.footstepPulse > 0 && this.state.footstepImpulseSec === undefined) {
        const nextPulse = Math.max(0, this.state.footstepPulse - dtSec * 0.85);
        this.state.footstepPulse = nextPulse < 0.001 ? 0 : nextPulse;
      }
    }

    if (!this.isDisposed && !this.isManualSeekLocked && !this.shouldStopForBlackout()) {
      void this.isBlackedOut;
      this.scheduleNextTick(this.getEffectiveFpsCap(nowMs));
    }
  }

  private setupResizeAndVisibilityObservers(): void {
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this.boundWindowResize, { passive: true });
    }

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.fixedWidth === null || this.fixedHeight === null) {
          this.resize();
        }
      });
      this.resizeObserver.observe(this.canvas);
      if (this.canvas.parentElement) {
        this.resizeObserver.observe(this.canvas.parentElement);
      }
    }

    if (typeof IntersectionObserver !== 'undefined') {
      this.intersectionObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          const offscreen = !entry.isIntersecting && entry.intersectionRatio <= 0.001;
          if (offscreen !== this.isCanvasOffscreen) {
            this.isCanvasOffscreen = offscreen;
            if (offscreen && !this.isManualSeekLocked) {
              this.stopLoop();
              this.postPipeline?.releaseTargets();
            } else if (!offscreen && !this.isManualSeekLocked) {
              this.syncPowerSchedule(true);
            }
          }
        },
        { threshold: [0, 0.01] }
      );
      this.intersectionObserver.observe(this.canvas);
    }
  }
}
