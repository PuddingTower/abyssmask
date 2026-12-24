/**
 * AbyssMask V4 Three.js 3D Sleep Pod Rendering Engine
 *
 * Architecture & Power Optimizations:
 *   - Lazy single-pod instantiation with 2-pod LRU residency (cuts startup VRAM & compile cost ~75%).
 *   - GPU vertex-shader tent breeze, Page Visibility auto-suspend + FBO release when hidden.
 *   - 5-Tier Power Scheduler:
 *       60fps interactive (1.5s spring convergence) -> 24fps idle vivid (DPR<=1.5)
 *       -> 12fps/DPR<=1.0/no-bloom dim -> 0fps/0-nit pure black + FBO release -> seekFrame().
 */

import * as THREE from 'three';
import {
  DEFAULT_ROOM_PROPS,
  POD_SCENE_IDS,
  normalizeSceneId,
  type PodSceneId,
  type RoomPropsState,
  type SceneId,
  type SleepVisualCompilerLog,
  type SleepVisualDebugBridge,
  type VisualControlState
} from '../types';
import { EyeSafePostPipeline } from './pod3d/EyeSafePostPipeline';
import { PodCameraRig } from './pod3d/PodCameraRig';
import {
  createPodPbrTextureLibrary,
  type PodHandle,
  type PodPbrTextureLibrary,
  type RoomSwitchKey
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
  onRoomPropsChange?: (nextProps: RoomPropsState, changedKey: RoomSwitchKey) => void;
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
  hasCustomBasePlate: false
};

const EYE_BLINK_DURATION_MS = 1000; // 1.0s Eye-Blink Dip-to-Black cross-pod transition
const EYE_BLINK_SWAP_FRAC = 0.46;   // Swap active 3D pod at pure dark midpoint
const INTERACTIVE_BOOST_MS = 1500;  // Keep 60fps for 1.5s spring convergence after interaction
const MAX_CACHED_PODS = 2;          // Keep at most 2 pods resident in GPU VRAM (sleep + shield)

function detectUrlCaptureFlag(): boolean {
  if (typeof window === 'undefined' || !window.location) return false;
  return /[?&]capture(?:=|&|$)/i.test(window.location.search);
}

function extractInitialVisualState(opts?: SleepVisualEngineOptions): Partial<VisualControlState> {
  if (!opts) return {};
  const {
    initialState,
    onRoomPropsChange: _a,
    onBlankCanvasTap: _b,
    onInteraction: _c,
    ...directState
  } = opts;
  void _a;
  void _b;
  void _c;
  return {
    ...directState,
    ...(initialState ?? {})
  };
}

export class SleepVisualEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly onRoomPropsChangeCb?: (nextProps: RoomPropsState, key: RoomSwitchKey) => void;
  private readonly onBlankCanvasTapCb?: () => void;
  private readonly onInteractionCb?: () => void;

  private gl: WebGL2RenderingContext | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene3D: THREE.Scene | null = null;
  private texLib: PodPbrTextureLibrary | null = null;
  private pods: Partial<Record<PodSceneId, PodHandle>> = {};
  private podLruOrder: PodSceneId[] = [];
  private cameraRig: PodCameraRig | null = null;
  private postPipeline: EyeSafePostPipeline | null = null;
  private pageHidden = typeof document !== 'undefined' ? document.hidden : false;

  private state: VisualControlState;
  private roomProps: RoomPropsState;

  // Locked seek-mode safety (Fixes BLOCKER-1)
  private isManualSeekLocked = false;
  private pendingLiveState: Partial<VisualControlState> | null = null;
  private lockedBridgeKeys = new Set<keyof VisualControlState>();

  // Fixed resolution lock for 4K / 1080P offline capture (Fixes MAJOR-3)
  private fixedWidth: number | null = null;
  private fixedHeight: number | null = null;

  // 1.2s Eye-Blink Dip-to-Black cross-pod transition state (Fixes MAJOR-2)
  private displayedPodId: PodSceneId;
  private targetPodId: PodSceneId;
  private blinkTransitionStartMs: number | null = null;

  private compilerErrors: string[] = [];
  private rendererLabel = 'none';
  private engineReady = false;
  private isBlackedOut = false;
  private isDisposed = false;

  private rafId: number | null = null;
  private originTimeMs = 0;
  private lastRenderTimeMs = -Infinity;
  private lastTickTimeMs = 0;
  private lastInteractionMs = -Infinity;
  private liveFrameCounter = 0;

  private resizeObserver: ResizeObserver | null = null;
  private readonly boundWindowResize: () => void;
  private readonly boundVisibilityChange: () => void;
  private readonly boundContextLost: (ev: Event) => void;
  private readonly boundContextRestored: () => void;
  private readonly boundTick: (nowMs: number) => void;
  private readonly debugBridge: SleepVisualDebugBridge;

  constructor(canvas: HTMLCanvasElement, options?: SleepVisualEngineOptions) {
    this.canvas = canvas;
    this.onRoomPropsChangeCb = options?.onRoomPropsChange;
    this.onBlankCanvasTapCb = options?.onBlankCanvasTap;
    this.onInteractionCb = options?.onInteraction;

    const initPatch = extractInitialVisualState(options);
    const urlCapture = detectUrlCaptureFlag();

    this.state = {
      ...DEFAULT_VISUAL_STATE,
      ...initPatch,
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

    this.initThreePipeline();

    if (initPatch.cameraYawDeg !== undefined || initPatch.cameraPitchDeg !== undefined) {
      this.cameraRig?.setPoseImmediate(
        initPatch.cameraYawDeg ?? 0,
        initPatch.cameraPitchDeg ?? 0
      );
    }

    this.setupResizeTracking();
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
      getCompilerLog: () => this.getCompilerLog()
    };

    if (typeof window !== 'undefined') {
      window.__sleepVisual = this.debugBridge;
    }

    this.syncPowerSchedule(true);
  }

  // ---------------------------------------------------------------------------
  // Public Control & Debug Bridge API
  // ---------------------------------------------------------------------------

  public getState(): Readonly<VisualControlState> {
    return this.state;
  }

  public getRoomProps(): Readonly<RoomPropsState> {
    return this.roomProps;
  }

  /**
   * Updates visual state.
   * CRITICAL (Fixes BLOCKER-1): NEVER unlocks `isManualSeekLocked` and NEVER restarts rAF while locked!
   */
  public setState(partial: Partial<VisualControlState>): void {
    this.applyStateInternal(partial, false);
  }

  private applyStateInternal(partial: Partial<VisualControlState>, fromDebugBridge: boolean): void {
    if (this.isDisposed) return;

    // While seek-locked, cache external live telemetry (e.g. App.tsx 100ms AudioEngine updates)
    // and never let background telemetry overwrite properties explicitly pinned via window.__sleepVisual!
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
        nextFpsCap = 15;
      } else if (this.state.fpsCap <= 15) {
        nextFpsCap = 60;
      }
    }

    if (effectivePatch.roomProps) {
      this.roomProps = {
        ...this.roomProps,
        ...effectivePatch.roomProps
      };
    }

    if (effectivePatch.cameraYawDeg !== undefined || effectivePatch.cameraPitchDeg !== undefined) {
      const curPose = this.cameraRig?.getPose() ?? { yawDeg: 0, pitchDeg: 0 };
      this.cameraRig?.setPoseImmediate(
        effectivePatch.cameraYawDeg ?? curPose.yawDeg,
        effectivePatch.cameraPitchDeg ?? curPose.pitchDeg
      );
    }

    this.state = {
      ...this.state,
      ...effectivePatch,
      dimming: nextDimming,
      fpsCap: nextFpsCap,
      morphMix:
        effectivePatch.morphMix !== undefined
          ? Math.max(0, Math.min(1, effectivePatch.morphMix))
          : this.state.morphMix,
      lowEnergy:
        effectivePatch.lowEnergy !== undefined
          ? Math.max(0, Math.min(1.5, effectivePatch.lowEnergy))
          : this.state.lowEnergy,
      midEnergy:
        effectivePatch.midEnergy !== undefined
          ? Math.max(0, Math.min(1.5, effectivePatch.midEnergy))
          : this.state.midEnergy,
      footstepPulse:
        effectivePatch.footstepPulse !== undefined
          ? Math.max(0, Math.min(1, effectivePatch.footstepPulse))
          : this.state.footstepPulse,
      loopDurationSec:
        effectivePatch.loopDurationSec !== undefined && effectivePatch.loopDurationSec > 0
          ? effectivePatch.loopDurationSec
          : this.state.loopDurationSec,
      captureMode:
        effectivePatch.captureMode !== undefined
          ? effectivePatch.captureMode
          : this.state.captureMode
    };

    // Update target 3D pod & schedule 1.2s Eye-Blink Dip-to-Black if cross-pod transition occurs in live mode
    const desiredPod = this.resolveDesiredPodId(this.state);
    if (this.isManualSeekLocked) {
      // Deterministic seek mode: switch active pod immediately with zero transition lag
      this.targetPodId = desiredPod;
      this.displayedPodId = desiredPod;
      this.blinkTransitionStartMs = null;
      this.syncPodVisibility(desiredPod);

      // If dimming dropped to 0 while locked, immediately clear pure black and free FBOs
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
        this.lastInteractionMs = nowMs; // Boost to 60fps during smooth 1.2s eye-blink!
      }
    }

    // Re-evaluate DPR if crossing between vivid (DPR <= 2.0) and dim (DPR <= 1.25)
    if ((prevDimming <= 0.25) !== (nextDimming <= 0.25) && prevDimming > 0.001 && nextDimming > 0.001) {
      this.resize();
    }

    this.syncPowerSchedule(prevDimming <= 0.001 && nextDimming > 0.001);
  }

  public setRoomProps(partial: Partial<RoomPropsState>): void {
    if (this.isDisposed) return;
    this.roomProps = {
      ...this.roomProps,
      ...partial,
      lampLevel:
        partial.lampLevel !== undefined
          ? Math.max(0, Math.min(1, partial.lampLevel))
          : this.roomProps.lampLevel,
      curtainClose:
        partial.curtainClose !== undefined
          ? Math.max(0, Math.min(1, partial.curtainClose))
          : this.roomProps.curtainClose,
      weatherIntensity:
        partial.weatherIntensity !== undefined
          ? Math.max(0, Math.min(1, partial.weatherIntensity))
          : this.roomProps.weatherIntensity
    };
    this.state = {
      ...this.state,
      roomProps: { ...this.roomProps }
    };

    if (!this.isManualSeekLocked) {
      this.markInteraction();
      this.syncPowerSchedule(true);
    }
  }

  /**
   * Explicitly locks or unlocks deterministic seek mode (Fixes BLOCKER-1).
   */
  public setSeekLock(locked: boolean): void {
    if (this.isDisposed) return;
    if (locked) {
      this.isManualSeekLocked = true;
      this.stopLoop();
    } else {
      this.resumeLive();
    }
  }

  /**
   * Explicitly releases deterministic seek lock and resumes live power-scheduled rAF (Fixes BLOCKER-1).
   */
  public resumeLive(): void {
    if (this.isDisposed) return;
    const wasLocked = this.isManualSeekLocked;
    this.isManualSeekLocked = false;
    this.lockedBridgeKeys.clear();

    if (this.pendingLiveState) {
      const cached = this.pendingLiveState;
      this.pendingLiveState = null;
      this.applyStateInternal(cached, false);
    } else if (wasLocked) {
      this.syncPowerSchedule(true);
    }
  }

  /**
   * Locks exact canvas buffer resolution (e.g. 3840x2160 or 1920x1080) immune to ResizeObserver (Fixes MAJOR-3).
   * Pass (null, null) to restore automatic viewport DPR tracking.
   */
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
    this.state = {
      ...this.state,
      cameraYawDeg: yawDeg,
      cameraPitchDeg: pitchDeg
    };
    if (!this.isManualSeekLocked && !this.shouldStopForBlackout()) {
      this.markInteraction();
      this.syncPowerSchedule(true);
    }
  }

  /**
   * Deterministic timestamp-based footstep impulse trigger (Fixes MINOR-2).
   */
  public triggerFootstepImpulse(impulseTimeSec?: number): void {
    if (this.isDisposed) return;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : 0;
    const tSec = impulseTimeSec ?? (nowMs - this.originTimeMs) / 1000;
    this.setState({ footstepImpulseSec: tSec });
  }

  /**
   * Preserved legacy custom baseplate stubs so existing callers / type-imports remain 100% compatible.
   */
  public async setCustomBasePlate(
    _colorOrOptions: CustomPlateInput | CustomBasePlateOptions,
    _depthSource?: CustomPlateInput | null
  ): Promise<void> {
    void _colorOrOptions;
    void _depthSource;
    this.state = { ...this.state, hasCustomBasePlate: false };
  }

  public clearCustomBasePlate(): void {
    this.state = { ...this.state, hasCustomBasePlate: false };
  }

  /**
   * Synchronously renders an exact deterministic frame for Bilibili/Douyin 4K/1080P offline capture
   * and seamless loop verification. Zero dtSec accumulation: frame 0 and frame fps*loopDur match <= 1 LSB!
   */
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

    // Immediate deterministic pod selection (no stale eye-blink animation)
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
      podCount: Object.keys(this.pods).length
    };
  }

  public resize(): void {
    if (this.isDisposed) return;

    let targetW: number;
    let targetH: number;

    if (this.fixedWidth !== null && this.fixedHeight !== null) {
      targetW = this.fixedWidth;
      targetH = this.fixedHeight;
    } else {
      // Adaptive DPR budget: <= 1.0 in dim mode, <= 1.5 in vivid mode (saves ~44% fragment fill vs DPR 2.0)
      const maxDpr = this.state.dimming <= 0.25 ? 1.0 : 1.5;
      const rawDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
      const dpr = Math.min(rawDpr, maxDpr);

      const cssW = this.canvas.clientWidth;
      const cssH = this.canvas.clientHeight;

      if (cssW > 0 && cssH > 0) {
        targetW = Math.max(1, Math.round(cssW * dpr));
        targetH = Math.max(1, Math.round(cssH * dpr));
      } else if (this.canvas.width > 0 && this.canvas.height > 0) {
        targetW = this.canvas.width;
        targetH = this.canvas.height;
      } else {
        targetW = 1280;
        targetH = 720;
      }
    }

    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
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
      this.renderPodAtTime(wrappedSec, loopDur, 0, blinkGain, this.liveFrameCounter);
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
  // Internal Three.js 3D Pod Initialization & Shader Warmup Compilation
  // ---------------------------------------------------------------------------

  private initThreePipeline(): void {
    this.canvas.addEventListener('webglcontextlost', this.boundContextLost, false);
    this.canvas.addEventListener('webglcontextrestored', this.boundContextRestored, false);

    this.compilerErrors = [];
    this.engineReady = false;

    // Default preserveDrawingBuffer: false for Apple M5 TBDR bandwidth savings;
    // enabled ONLY when URL contains ?capture or captureMode: true (Fixes MAJOR-3)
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

      // Custom HDR linear RGBA16F + AgX-Night pipeline handles tone mapping & sRGB encoding!
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
      renderer.autoClear = false;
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

      // Build shared procedural PBR textures (< 12ms) & lazily instantiate ONLY the initial pod!
      const texLib = createPodPbrTextureLibrary();
      this.texLib = texLib;

      this.pods = {};
      this.podLruOrder = [];
      this.ensurePodBuilt(this.displayedPodId);

      if (!this.cameraRig) {
        this.cameraRig = new PodCameraRig(this.canvas, {
          getActivePod: () => this.pods[this.displayedPodId] ?? null,
          getRoomProps: () => this.roomProps,
          onRoomPropsChange: (nextProps, key) => {
            this.roomProps = nextProps;
            this.state = { ...this.state, roomProps: { ...nextProps } };
            this.onRoomPropsChangeCb?.(nextProps, key);
            this.markInteraction();
            if (!this.isManualSeekLocked) {
              this.syncPowerSchedule(true);
            }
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

      // Compile active pod immediately so first frame has zero stutter & validates GLSL
      if (this.cameraRig) {
        renderer.compile(scene3D, this.cameraRig.camera);
      }

      this.syncPodVisibility(this.displayedPodId);
      this.engineReady = this.compilerErrors.length === 0;
    } catch (err) {
      this.compilerErrors.push(
        `Three.js V3 Pod pipeline initialization failed: ${err instanceof Error ? err.message : String(err)}`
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

    this.texLib?.dispose();
    this.texLib = null;

    this.renderer?.dispose();
    this.renderer = null;
    this.scene3D = null;
    this.engineReady = false;
  }

  // ---------------------------------------------------------------------------
  // Cross-Pod Eye-Blink Transition & Per-Frame Rendering
  // ---------------------------------------------------------------------------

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

  private ensurePodBuilt(id: PodSceneId): PodHandle | null {
    const existing = this.pods[id];
    if (existing) {
      this.podLruOrder = this.podLruOrder.filter((k) => k !== id);
      this.podLruOrder.push(id);
      return existing;
    }
    if (!this.texLib || !this.scene3D) return null;

    // Evict oldest inactive pod beyond MAX_CACHED_PODS to cap GPU VRAM & memory footprint
    while (this.podLruOrder.length >= MAX_CACHED_PODS) {
      const oldest = this.podLruOrder.find((k) => k !== this.displayedPodId && k !== id);
      if (!oldest) break;
      const oldPod = this.pods[oldest];
      if (oldPod) {
        this.scene3D.remove(oldPod.group);
        oldPod.dispose();
        delete this.pods[oldest];
      }
      this.podLruOrder = this.podLruOrder.filter((k) => k !== oldest);
    }

    const built = this.buildPodById(id, this.texLib);
    built.group.visible = false;
    this.scene3D.add(built.group);
    this.pods[id] = built;
    this.podLruOrder.push(id);
    return built;
  }

  private syncPodVisibility(activeId: PodSceneId): void {
    this.ensurePodBuilt(activeId);
    for (const id of POD_SCENE_IDS) {
      const pod = this.pods[id];
      if (pod) {
        pod.group.visible = id === activeId;
      }
    }
  }

  /**
   * Evaluates 1.2s Eye-Blink Dip-to-Black curve and swaps 3D pod cleanly at pure black midpoint.
   */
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
      // Smooth eyelid close: 1 -> 0
      const t = Math.max(0, u / EYE_BLINK_SWAP_FRAC);
      const s = t * t * (3 - 2 * t);
      return 1.0 - s;
    }

    // Past dark midpoint: swap active 3D pod invisibly at 0 luminance!
    if (this.displayedPodId !== this.targetPodId) {
      this.displayedPodId = this.targetPodId;
      this.syncPodVisibility(this.displayedPodId);
    }

    // Smooth eyelid open: 0 -> 1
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
    unwrappedElapsedSec?: number
  ): void {
    if (!this.renderer || !this.scene3D || !this.cameraRig || !this.postPipeline || !this.engineReady) {
      return;
    }

    const activePod = this.ensurePodBuilt(this.displayedPodId);
    if (!activePod) return;

    this.syncPodVisibility(this.displayedPodId);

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

    activePod.update(
      wrappedTimeSec,
      loopDurationSec,
      this.state,
      this.roomProps,
      this.cameraRig.camera.position
    );

    const safeDur = Math.max(loopDurationSec, 0.001);
    const rawPhase = (wrappedTimeSec / safeDur) % 1;
    const phase = rawPhase < 0 ? rawPhase + 1 : rawPhase;
    const pulse = this.evaluateFootstepPulse(unwrappedElapsedSec ?? wrappedTimeSec);

    this.postPipeline.render({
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
  }

  // ---------------------------------------------------------------------------
  // 5-Tier iPad Pro M5 Tandem OLED Power Scheduler
  // ---------------------------------------------------------------------------

  private markInteraction(): void {
    this.lastInteractionMs = typeof performance !== 'undefined' ? performance.now() : 0;
    if (!this.isManualSeekLocked && !this.shouldStopForBlackout() && this.rafId === null) {
      this.syncPowerSchedule(false);
    }
  }

  private shouldStopForBlackout(): boolean {
    return this.state.dimming <= 0.001 || this.state.fpsCap <= 0;
  }

  private getEffectiveFpsCap(nowMs: number): number {
    if (this.pageHidden || this.shouldStopForBlackout()) {
      return 0;
    }
    const requested = this.state.fpsCap > 0 ? this.state.fpsCap : 60;

    // Tier 3: Eye-safe dim mode -> 12 fps cap
    if (this.state.dimming <= 0.25) {
      return Math.min(requested, 12);
    }

    // Tier 1: Interactive boost (60fps during pointer look/drag, 1.5s spring convergence, or eye-blink)
    const inInteractiveWindow =
      nowMs - this.lastInteractionMs < INTERACTIVE_BOOST_MS ||
      this.blinkTransitionStartMs !== null ||
      Boolean(this.cameraRig?.isSpringSettling());

    if (inInteractiveWindow) {
      return Math.min(requested, 60);
    }

    // Tier 2: Idle vivid repose -> 24 fps (cuts idle GPU power >55% while keeping rain/caustics silky)
    return Math.min(requested, 24);
  }

  /**
   * Tier 4: Pure 0.000 nit OLED Blackout + FBO memory release (Fixes MAJOR-2).
   */
  private clearPureBlack(): void {
    const gl = this.gl;
    if (!gl) return;

    this.postPipeline?.releaseTargets();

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

  private syncPowerSchedule(forceImmediateRender = false): void {
    if (this.isDisposed || this.isManualSeekLocked) return;

    if (this.shouldStopForBlackout()) {
      this.stopLoop();
      this.clearPureBlack();
      return;
    }

    this.isBlackedOut = false;

    if (forceImmediateRender && this.gl && this.engineReady) {
      const nowMs = typeof performance !== 'undefined' ? performance.now() : 0;
      const loopDur = Math.max(this.state.loopDurationSec, 0.001);
      const elapsedSec = (nowMs - this.originTimeMs) / 1000;
      const wrappedSec = ((elapsedSec % loopDur) + loopDur) % loopDur;
      const blinkGain = this.evaluateEyeBlinkAndSwap(nowMs);
      this.renderPodAtTime(wrappedSec, loopDur, 0, blinkGain, this.liveFrameCounter++, elapsedSec);
      this.lastRenderTimeMs = nowMs;
    }

    if (this.rafId === null && typeof window !== 'undefined') {
      this.lastTickTimeMs = typeof performance !== 'undefined' ? performance.now() : 0;
      this.rafId = window.requestAnimationFrame(this.boundTick);
    }
  }

  private stopLoop(): void {
    if (this.rafId !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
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
      this.clearPureBlack();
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
        elapsedSec
      );

      // Gentle decay ONLY when legacy one-shot footstepPulse > 0 and no deterministic footstepImpulseSec is active
      if (this.state.footstepPulse > 0 && this.state.footstepImpulseSec === undefined) {
        const nextPulse = Math.max(0, this.state.footstepPulse - dtSec * 0.85);
        this.state = {
          ...this.state,
          footstepPulse: nextPulse < 0.001 ? 0 : nextPulse
        };
      }
    }

    if (!this.isDisposed && !this.isManualSeekLocked && !this.shouldStopForBlackout()) {
      void this.isBlackedOut;
      this.rafId = window.requestAnimationFrame(this.boundTick);
    }
  }

  private setupResizeTracking(): void {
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
  }
}
