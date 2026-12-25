/// <reference types="vite/client" />
import {
  DEFAULT_CONFIG,
  DEFAULT_LAYER_MIX,
  DEFAULT_PEQ_BANDS,
  normalizeSceneId,
  SCENE_CATALOG,
  type AuditionStage,
  type AudioRuntimeState,
  type HardwareProfile,
  type LayerMix,
  type NatureMix,
  type NatureTrackId,
  type PeqBand,
  type PodSceneId,
  type ResolvedTimeline,
  type SleepScheduleConfig,
  type TimelineEval
} from '../types';
import {
  dbToGain,
  evaluateTimelineAt,
  gainToDb,
  getStageAuditionProgress01,
  resolveNightTimeline
} from './curveMath';
import {
  AbyssDspCore,
  NATURE_TRACK_LIST,
  type DspControlSnapshot,
  type DspTelemetry
} from './dsp/abyssDspCore';
import { clamp } from './dsp/primitives';
import { IPadKeepAlive } from './ipadKeepAlive';
import { loadCustomStem } from './stemLoader';
import abyssWorkletUrl from './worklet/abyssWorkletEntry.ts?worker&url';

interface DecodedCustomStem {
  buffer: AudioBuffer;
  loopStart: number;
  loopEnd: number;
  name: string;
}

interface WorkletHeartbeatEvent {
  type: 'heartbeat';
  audioTime: number;
  telemetry?: DspTelemetry;
}

function computePreviewStartWallMs(sleepTime: string): number {
  const now = new Date();
  const parts = (sleepTime || '23:00').split(':');
  const h = Number.parseInt(parts[0] ?? '23', 10);
  const m = Number.parseInt(parts[1] ?? '0', 10);
  const d = new Date(now.getTime());
  d.setHours(Number.isFinite(h) ? h : 23, Number.isFinite(m) ? m : 0, 0, 0);
  return d.getTime();
}

/**
 * AbyssMask V3 Isomorphic Pure-Code Physical Audio Engine.
 * - Loads Vite content-hashed `abyssWorkletEntry.ts?worker&url` (fixes BLOCKER-3 SW stale cache).
 * - Zero `.m4a` static files, zero `NatureMixer` 45MB PCM buffer residency (fixes MAJOR-6).
 * - Zero main-thread wideband `safetyCompressorNode` ducking `<160 Hz` sub-bed (fixes MAJOR-3).
 * - Sample-accurate 4-stage quintic S-curve, Layer 3 cognitive camouflage, FDN reverb, post-curve
 *   Anti-ErP, and morning wake alarm run 100% inside the real-time AudioWorklet (fixes MAJOR-2 & MAJOR-5).
 * - Real-time `setOcclusion(curtainClose01)` sweeps exterior weather LPF `6500 -> 1500 Hz` (-4.5 dB)
 *   while preserving 100% of `<160 Hz` anti-footstep sub-bed.
 */
export class AudioEngine {
  private readonly onStateChange?: (state: AudioRuntimeState) => void;
  private readonly keepAlive = new IPadKeepAlive();
  private readonly loadingNatureIds: NatureTrackId[] = [];

  private config: SleepScheduleConfig = { ...DEFAULT_CONFIG };
  private hardwareProfile: HardwareProfile = 'ipad-speakers';
  private layerMix: LayerMix = { ...DEFAULT_LAYER_MIX };
  private peqBands: PeqBand[] = DEFAULT_PEQ_BANDS.map((b) => ({ ...b }));
  private natureMix: NatureMix = {};
  private curtainClose = 0;

  private ctx: AudioContext | null = null;
  private workletModuleLoaded = false;
  private workletNode: AudioWorkletNode | null = null;
  private fallbackSource: AudioBufferSourceNode | null = null;
  private fallbackGain: GainNode | null = null;

  // Minimal clean mastering & telemetry output nodes (NO wideband DynamicsCompressorNode!)
  private analyserNode: AnalyserNode | null = null;
  private sessionFadeNode: GainNode | null = null;

  // Optional BYO local custom stem loop nodes (fed into Worklet input 0)
  private pendingStemFile: File | null = null;
  private customStemData: DecodedCustomStem | null = null;
  private customStemSource: AudioBufferSourceNode | null = null;
  private customStemGain: GainNode | null = null;

  // Standalone room standing-wave sweep nodes (used ONLY when calibrating while stopped)
  private standalonePeqNodes: BiquadFilterNode[] = [];
  private standaloneSweepOsc: OscillatorNode | null = null;
  private standaloneSweepGain: GainNode | null = null;
  private sweepActive = false;
  private sweepFreqHz = 63;

  // Session & Dual-Clock state
  private startGen = 0;
  private weatherIntensity = 0.65;
  private isPlaying = false;
  private usingFallback = false;
  private sessionStartWallMs = Date.now();
  private clockAnchorWallMs = Date.now();
  private clockAnchorAudioSec = 0;
  private clockDriftSec = 0;

  // Time-warp & timeline scrubbing
  private timeWarpActive = false;
  private warpAutoAdvance = false;
  private warpDurationSec = 36;
  private warpAnchorPerfMs = 0;
  private warpStartProgress01 = 0;
  private warpProgress01 = 0;

  // Standalone continuous alarm preview nodes (used ONLY when previewing alarm while stopped)
  private standaloneAlarmSrc: AudioBufferSourceNode | null = null;
  private standaloneAlarmGain: GainNode | null = null;
  private alarmRinging = false;
  private alarmIsPreview = false;
  private alarmSnoozeUntilMs: number | null = null;
  private auditionScene: PodSceneId | null = null;
  private auditionStage: AuditionStage | null = null;

  // UI telemetry timer (used ONLY during 30s time-warp for smooth curve scrub; overnight uses 1Hz Worklet heartbeat!)
  private uiTelemetryTimer: number | null = null;
  private readonly fftScratch: Uint8Array<ArrayBuffer> = new Uint8Array(2048);
  private readonly waveScratch: Float32Array<ArrayBuffer> = new Float32Array(2048);

  private resolvedTimeline: ResolvedTimeline | null = null;
  private timelineEval: TimelineEval | null = null;
  private lowBandEnergy = 0;
  private midBandEnergy = 0;
  private peakDb = -75;
  private lastError: string | null = null;
  private lastMediaStage = '';

  constructor(callbacks?: { onStateChange?: (state: AudioRuntimeState) => void }) {
    this.onStateChange = callbacks?.onStateChange;
    this.refreshIdleTimeline();
  }

  public async start(
    config?: SleepScheduleConfig,
    hardwareProfile?: HardwareProfile,
    layerMix?: LayerMix,
    peqBands?: PeqBand[]
  ): Promise<void> {
    const gen = ++this.startGen;
    if (config) this.config = { ...config };
    if (hardwareProfile) this.hardwareProfile = hardwareProfile;
    if (layerMix) this.layerMix = { ...layerMix };
    if (peqBands) this.peqBands = peqBands.map((b) => ({ ...b }));
    this.lastError = null;

    // 1. Synchronous iPadOS Safari / Home Screen PWA user-gesture unlock
    const keepAlivePromise = this.keepAlive.activate(() => {
      this.handleVisibilityWake();
    });

    const ctx = this.ensureAudioContextSync();
    const resumePromise = ctx.state === 'suspended' ? ctx.resume() : Promise.resolve();
    this.fireSilentGestureUnlockPulse(ctx);

    await Promise.all([resumePromise, keepAlivePromise]);
    if (gen !== this.startGen) return;

    this.teardownSessionNodes();
    this.stopStandaloneAlarmPreview();
    this.alarmRinging = false;
    this.alarmIsPreview = false;
    this.alarmSnoozeUntilMs = null;
    this.auditionStage = null;

    // 2. Anchor night timeline & dual clocks
    this.sessionStartWallMs = Date.now();
    this.resolvedTimeline = resolveNightTimeline(this.sessionStartWallMs, this.config);
    this.clockAnchorWallMs = this.sessionStartWallMs;
    this.clockAnchorAudioSec = ctx.currentTime;
    this.clockDriftSec = 0;
    this.isPlaying = true;
    this.timelineEval = evaluateTimelineAt(
      this.sessionStartWallMs,
      this.resolvedTimeline,
      this.config
    );

    // 3. Build unified Worklet session graph
    await this.buildSessionGraph(ctx, gen);
    if (gen !== this.startGen) return;

    // Smooth 1.1s click-free session fade-in to unity (masterVolume lives inside AbyssDspCore)
    if (this.sessionFadeNode) {
      const now = ctx.currentTime;
      const floorGain = dbToGain(-75);
      this.sessionFadeNode.gain.cancelScheduledValues(now);
      this.sessionFadeNode.gain.setValueAtTime(floorGain, now);
      this.sessionFadeNode.gain.setTargetAtTime(1.0, now, 0.34);
    }

    // Decode pending BYO custom stem if selected prior to start()
    if (this.pendingStemFile && !this.customStemData) {
      try {
        this.customStemData = await loadCustomStem(ctx, this.pendingStemFile);
        this.pendingStemFile = null;
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : String(err);
      }
    }
    if (this.customStemData) {
      this.attachCustomStemSource();
    }

    if (this.sweepActive) {
      this.pushSweepToEngine();
    }

    this.syncMediaSessionMetadata(this.timelineEval);
    this.startUiTelemetryLoop();
    this.emitState();
  }

  public async stop(): Promise<void> {
    this.startGen++;
    this.stopUiTelemetryLoop();
    this.isPlaying = false;
    this.timeWarpActive = false;
    this.warpAutoAdvance = false;
    this.sweepActive = false;
    this.alarmRinging = false;
    this.alarmIsPreview = false;
    this.alarmSnoozeUntilMs = null;
    this.auditionScene = null;
    this.auditionStage = null;
    this.stopStandaloneAlarmPreview();

    if (this.ctx && this.sessionFadeNode && this.ctx.state === 'running') {
      const now = this.ctx.currentTime;
      const floorGain = dbToGain(-75);
      this.sessionFadeNode.gain.cancelScheduledValues(now);
      this.sessionFadeNode.gain.setTargetAtTime(floorGain, now, 0.10);
      await new Promise<void>((r) => setTimeout(r, 320));
    }

    this.teardownSessionNodes();
    this.stopStandaloneAlarmPreview();
    this.alarmRinging = false;
    this.alarmIsPreview = false;
    this.alarmSnoozeUntilMs = null;
    await this.keepAlive.release();

    if (this.ctx && this.ctx.state === 'running') {
      try {
        await this.ctx.suspend();
      } catch {
        // Ignore suspend errors
      }
    }

    this.lowBandEnergy = 0;
    this.midBandEnergy = 0;
    this.peakDb = -75;
    this.refreshIdleTimeline();
    this.emitState();
  }

  public setConfig(config: SleepScheduleConfig): void {
    this.config = { ...config };
    if (this.isPlaying) {
      this.resolvedTimeline = resolveNightTimeline(this.sessionStartWallMs, this.config);
      if (this.auditionStage && this.resolvedTimeline) {
        this.warpProgress01 = getStageAuditionProgress01(
          this.auditionStage,
          this.resolvedTimeline
        );
      }
      if (this.timeWarpActive && this.resolvedTimeline) {
        const evalMs =
          this.resolvedTimeline.startMs +
          this.warpProgress01 * this.resolvedTimeline.totalMs;
        this.timelineEval = evaluateTimelineAt(evalMs, this.resolvedTimeline, this.config);
      }
      this.postSnapshot(false);
    } else {
      this.refreshIdleTimeline();
    }
    this.emitState();
  }

  /** Backward-compatible alias for `setConfig`. */
  public updateConfig(config: SleepScheduleConfig): void {
    this.setConfig(config);
  }

  public setHardwareProfile(profile: HardwareProfile): void {
    this.hardwareProfile = profile;
    if (this.isPlaying) {
      this.postSnapshot(false);
    }
    this.emitState();
  }

  public setLayerMix(mix: LayerMix): void {
    this.layerMix = { ...mix };
    if (this.isPlaying) {
      this.postSnapshot(false);
    }
    this.emitState();
  }

  public setPeqBands(bands: PeqBand[]): void {
    this.peqBands = bands.map((b) => ({ ...b }));
    if (this.isPlaying) {
      this.postSnapshot(false);
    } else {
      this.applyStandalonePeqNodes();
    }
    this.emitState();
  }

  /**
   * Instantaneous 0ms, 0MB PCM procedural nature mix control forwarded straight to AudioWorklet.
   */
  public setNatureMix(mix: NatureMix): void {
    const clean: NatureMix = {};
    for (let i = 0; i < NATURE_TRACK_LIST.length; i++) {
      const id = NATURE_TRACK_LIST[i];
      const v = mix[id];
      if (typeof v === 'number' && Number.isFinite(v) && v > 0.001) {
        clean[id] = clamp(v, 0, 1.25);
      }
    }
    this.natureMix = clean;
    if (this.workletNode) {
      this.workletNode.port.postMessage({ type: 'nature-mix', mix: this.natureMix });
    }
    this.emitState();
  }

  public getNatureMix(): NatureMix {
    return { ...this.natureMix };
  }

  /**
   * Physical curtain / window-shutter acoustic occlusion (0 = open 6500 Hz, 1 = closed 1500 Hz -4.5 dB).
   * Preserves 100% of `<160 Hz` anti-footstep sub-bed inside `AbyssDspCore`.
   */
  public setOcclusion(curtainClose01: number): void {
    this.curtainClose = clamp(curtainClose01, 0, 1);
    if (this.workletNode) {
      this.workletNode.port.postMessage({
        type: 'occlusion',
        curtainClose: this.curtainClose
      });
    }
    this.emitState();
  }

  public getOcclusion(): number {
    return this.curtainClose;
  }

  public setWeatherIntensity(intensity01: number): void {
    this.weatherIntensity = clamp(intensity01, 0.15, 1);
    this.postSnapshot(false);
  }

  public setTimeWarp(active: boolean, durationSec = 36): void {
    this.auditionStage = null;
    this.timeWarpActive = active;
    this.warpAutoAdvance = active;
    this.warpDurationSec = Math.max(5, durationSec);
    if (active) {
      this.warpStartProgress01 = this.warpProgress01 >= 0.99 ? 0 : this.warpProgress01;
      this.warpProgress01 = this.warpStartProgress01;
      this.warpAnchorPerfMs = performance.now();
    } else if (this.ctx) {
      this.clockAnchorWallMs = Date.now();
      this.clockAnchorAudioSec = this.ctx.currentTime;
    }

    if (this.isPlaying) {
      this.postSnapshot(false);
      this.syncUiTelemetryLoop();
    } else {
      this.refreshIdleTimeline();
    }
    this.emitState();
  }

  public toggleTimeWarp(forceActive?: boolean, durationSec = 36): boolean {
    const next = typeof forceActive === 'boolean' ? forceActive : !this.timeWarpActive;
    this.setTimeWarp(next, durationSec);
    return next;
  }

  public holdAtStage(stage: AuditionStage | null): void {
    if (stage === null) {
      this.auditionStage = null;
      this.timeWarpActive = false;
      this.warpAutoAdvance = false;
      if (this.ctx) {
        this.clockAnchorWallMs = Date.now();
        this.clockAnchorAudioSec = this.ctx.currentTime;
      }
      if (this.isPlaying) {
        this.postSnapshot(false);
        this.syncUiTelemetryLoop();
      } else {
        this.refreshIdleTimeline();
      }
      this.emitState();
      return;
    }

    if (!this.resolvedTimeline) {
      this.resolvedTimeline = resolveNightTimeline(
        this.isPlaying ? this.sessionStartWallMs : computePreviewStartWallMs(this.config.sleepTime),
        this.config
      );
    }

    const p01 = getStageAuditionProgress01(stage, this.resolvedTimeline);
    this.auditionStage = stage;
    this.auditionScene = null;
    this.timeWarpActive = true;
    this.warpAutoAdvance = false;
    this.warpProgress01 = p01;

    const evalMs = this.resolvedTimeline.startMs + p01 * this.resolvedTimeline.totalMs;
    this.timelineEval = evaluateTimelineAt(evalMs, this.resolvedTimeline, this.config);

    if (this.isPlaying) {
      this.postSnapshot(false);
      this.syncUiTelemetryLoop();
    }
    this.emitState();
  }

  public scrubTo(progress01: number): void {
    const clamped = clamp(progress01, 0, 1);
    this.auditionStage = null;
    this.timeWarpActive = true;
    this.warpProgress01 = clamped;
    if (this.warpAutoAdvance) {
      this.warpStartProgress01 = clamped;
      this.warpAnchorPerfMs = performance.now();
    }

    if (this.resolvedTimeline) {
      const evalMs = this.resolvedTimeline.startMs + clamped * this.resolvedTimeline.totalMs;
      this.timelineEval = evaluateTimelineAt(evalMs, this.resolvedTimeline, this.config);
    }

    if (this.isPlaying) {
      this.postSnapshot(false);
    }
    this.emitState();
  }

  public setAuditionScene(scene: PodSceneId | null): void {
    const next = scene ? normalizeSceneId(scene) : null;
    if (this.auditionScene === next) return;
    this.auditionScene = next;
    if (this.isPlaying) {
      this.postSnapshot(false);
    }
    this.emitState();
  }

  public triggerFootstepDemo(): void {
    if (this.isPlaying && this.workletNode) {
      this.workletNode.port.postMessage({ type: 'footstep-demo' });
      return;
    }
    this.playStandaloneCoreBurst('footstep');
  }

  public toggleAlarmPreview(): void {
    if (this.alarmRinging && this.alarmIsPreview) {
      this.stopAlarm();
      return;
    }
    if (this.isPlaying && this.workletNode) {
      this.alarmRinging = true;
      this.alarmIsPreview = true;
      this.workletNode.port.postMessage({ type: 'alarm-preview' });
      this.emitState();
      return;
    }
    this.startStandaloneAlarmPreview();
  }

  public triggerAlarmPreview(): void {
    this.toggleAlarmPreview();
  }

  public stopAlarm(): void {
    this.alarmRinging = false;
    this.alarmIsPreview = false;
    this.alarmSnoozeUntilMs = null;
    this.stopStandaloneAlarmPreview();
    if (this.isPlaying && this.workletNode) {
      this.workletNode.port.postMessage({ type: 'alarm-stop' });
    }
    this.emitState();
  }

  public snoozeAlarm(minutes = 5): void {
    const safeMin = clamp(minutes, 1, 30);
    this.alarmRinging = false;
    this.alarmIsPreview = false;
    this.alarmSnoozeUntilMs = Date.now() + safeMin * 60_000;
    this.stopStandaloneAlarmPreview();
    if (this.isPlaying && this.workletNode) {
      this.workletNode.port.postMessage({ type: 'alarm-snooze', minutes: safeMin });
    }
    this.emitState();
  }

  public toggleRoomSweep(active?: boolean): void {
    const next = typeof active === 'boolean' ? active : !this.sweepActive;
    this.sweepActive = next;
    if (this.isPlaying && this.workletNode) {
      this.pushSweepToEngine();
    } else {
      const ctx = this.ensureStandaloneOrLiveContext();
      if (ctx) {
        if (next && this.standalonePeqNodes.length === 0) {
          this.ensureStandaloneSweepChain(ctx);
        }
        this.applyStandaloneRoomSweep(next);
      }
    }
    this.emitState();
  }

  public setSweepFreq(freqHz: number): void {
    this.sweepFreqHz = clamp(freqHz, 40, 160);
    if (this.isPlaying && this.workletNode) {
      this.pushSweepToEngine();
    } else if (this.standaloneSweepOsc && this.ctx) {
      this.standaloneSweepOsc.frequency.setTargetAtTime(
        this.sweepFreqHz,
        this.ctx.currentTime,
        0.04
      );
    }
    this.emitState();
  }

  public async loadCustomStemFile(file: File): Promise<string> {
    this.lastError = null;
    const ctx = this.ensureAudioContextSync();
    const stem = await loadCustomStem(ctx, file);
    this.customStemData = stem;
    this.pendingStemFile = null;

    if (this.isPlaying) {
      this.attachCustomStemSource();
    }
    this.emitState();
    return stem.name;
  }

  /** Backward-compatible alias for `loadCustomStemFile`. */
  public async importCustomStem(file: File): Promise<string> {
    return this.loadCustomStemFile(file);
  }

  public clearCustomStem(): void {
    this.pendingStemFile = null;
    this.customStemData = null;
    this.detachCustomStemSource();
    this.emitState();
  }

  public getFrequencyBinCount(): number {
    return this.analyserNode ? this.analyserNode.frequencyBinCount : 2048;
  }

  public getFrequencyData(target: Uint8Array): boolean {
    if (!this.analyserNode || (!this.isPlaying && !this.sweepActive && !this.standaloneAlarmSrc)) {
      target.fill(0);
      return false;
    }
    const binCount = this.analyserNode.frequencyBinCount;
    const view =
      binCount <= this.fftScratch.length
        ? this.fftScratch.subarray(0, binCount)
        : this.fftScratch;
    this.analyserNode.getByteFrequencyData(view);
    const len = Math.min(target.length, view.length);
    target.set(view.subarray(0, len));
    return true;
  }

  /**
   * Zero-React-render live energy sampler pulled directly by the visual engine at its own FPS cap.
   */
  public getLiveBandEnergies(): { low: number; mid: number } {
    return { low: this.lowBandEnergy, mid: this.midBandEnergy };
  }

  public getState(): AudioRuntimeState {
    return {
      isPlaying: this.isPlaying,
      usingFallback: this.usingFallback,
      contextState: this.ctx ? this.ctx.state : 'suspended',
      sampleRate: this.ctx ? this.ctx.sampleRate : 48000,
      timeWarpActive: this.timeWarpActive,
      timeWarpAutoAdvance: this.warpAutoAdvance,
      warpProgress01: this.warpProgress01,
      auditionStage: this.auditionStage,
      timeline: this.timelineEval,
      resolvedTimeline: this.resolvedTimeline,
      clockDriftSec: this.clockDriftSec,
      lowBandEnergy: this.lowBandEnergy,
      midBandEnergy: this.midBandEnergy,
      peakDb: this.peakDb,
      keepAlive: this.keepAlive.getStatus(),
      customStemName: this.customStemData?.name ?? null,
      sweepActive: this.sweepActive,
      sweepFreqHz: this.sweepFreqHz,
      lastError: this.lastError,
      loadingNatureIds: this.loadingNatureIds,
      curtainOcclusion: this.curtainClose,
      alarmRinging: this.alarmRinging,
      alarmIsPreview: this.alarmIsPreview,
      alarmSnoozeUntilMs: this.alarmSnoozeUntilMs,
      auditionScene: this.auditionScene
    };
  }

  public dispose(): void {
    this.stopUiTelemetryLoop();
    this.teardownSessionNodes();
    this.stopStandaloneAlarmPreview();
    this.alarmRinging = false;
    this.alarmIsPreview = false;
    this.alarmSnoozeUntilMs = null;
    void this.keepAlive.release();
    if (this.ctx) {
      try {
        void this.ctx.close();
      } catch {
        // Ignore close errors
      }
      this.ctx = null;
      this.workletModuleLoaded = false;
    }
    this.isPlaying = false;
  }

  // ============================================================================
  // Internal Graph Construction & Isomorphic Worklet Communication
  // ============================================================================

  private ensureAudioContextSync(): AudioContext {
    if (this.ctx && this.ctx.state !== 'closed') {
      return this.ctx;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    try {
      this.ctx = new AudioCtx({ sampleRate: 48000, latencyHint: 'playback' });
    } catch {
      this.ctx = new AudioCtx({ latencyHint: 'playback' });
    }
    const createdCtx = this.ctx;
    createdCtx.addEventListener('statechange', () => {
      if (
        this.isPlaying &&
        this.ctx === createdCtx &&
        (createdCtx.state === 'suspended' || (createdCtx.state as string) === 'interrupted')
      ) {
        void createdCtx.resume();
      }
    });
    this.workletModuleLoaded = false;
    return this.ctx;
  }

  private ensureStandaloneOrLiveContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const ctx = this.ensureAudioContextSync();
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    return ctx;
  }

  private fireSilentGestureUnlockPulse(ctx: AudioContext): void {
    try {
      const buf = ctx.createBuffer(1, 1, ctx.sampleRate);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      // Ignore unlock buffer errors
    }
  }

  private buildControlSnapshot(immediate: boolean): DspControlSnapshot {
    if (!this.resolvedTimeline) {
      this.resolvedTimeline = resolveNightTimeline(this.sessionStartWallMs, this.config);
    }
    return {
      config: this.config,
      resolvedTimeline: this.resolvedTimeline,
      hardwareProfile: this.hardwareProfile,
      layerMix: this.layerMix,
      peqBands: this.peqBands,
      natureMix: this.natureMix,
      curtainClose: this.curtainClose,
      weatherIntensity: this.weatherIntensity,
      wallClockMs: Date.now(),
      auditionScene: this.auditionScene,
      timeWarpActive: this.timeWarpActive,
      warpAutoAdvance: this.warpAutoAdvance,
      warpDurationSec: this.warpDurationSec,
      warpProgress01: this.warpProgress01,
      immediate
    };
  }

  private postSnapshot(immediate: boolean): void {
    if (!this.workletNode) return;
    this.workletNode.port.postMessage({
      type: 'snapshot',
      snapshot: this.buildControlSnapshot(immediate)
    });
  }

  private pushSweepToEngine(): void {
    if (!this.workletNode) return;
    this.workletNode.port.postMessage({
      type: 'sweep',
      active: this.sweepActive,
      freqHz: this.sweepFreqHz
    });
  }

  private async buildSessionGraph(ctx: AudioContext, gen = this.startGen): Promise<void> {
    this.analyserNode = ctx.createAnalyser();
    this.analyserNode.fftSize = 4096;
    this.analyserNode.minDecibels = -92;
    this.analyserNode.maxDecibels = -18;
    this.analyserNode.smoothingTimeConstant = 0.78;

    this.sessionFadeNode = ctx.createGain();
    this.sessionFadeNode.gain.value = dbToGain(-75);

    this.analyserNode.connect(this.sessionFadeNode);
    this.sessionFadeNode.connect(ctx.destination);

    let workletReady = false;
    if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        if (!this.workletModuleLoaded) {
          await ctx.audioWorklet.addModule(abyssWorkletUrl);
          if (gen !== this.startGen) return;
          this.workletModuleLoaded = true;
        }
        const node = new AudioWorkletNode(ctx, 'abyss-mask-processor', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2]
        });
        node.port.onmessage = (ev: MessageEvent<WorkletHeartbeatEvent>) => {
          if (ev.data?.type === 'heartbeat') {
            this.handleWorkletHeartbeat(ev.data);
          }
        };
        node.connect(this.analyserNode);
        this.workletNode = node;
        this.usingFallback = false;
        workletReady = true;
        this.postSnapshot(true);
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : String(err);
        workletReady = false;
      }
    }

    if (!workletReady) {
      this.usingFallback = true;
      this.buildIsomorphicFallbackLoop(ctx);
    }
  }

  /**
   * Zero-divergence fallback: renders a seamless crossfaded 12s stereo loop directly from `AbyssDspCore`
   * if an embedded WebView lacks AudioWorklet support (eliminates 3rd divergent fallback DSP!).
   */
  private buildIsomorphicFallbackLoop(ctx: AudioContext): void {
    if (!this.analyserNode) return;
    const sr = ctx.sampleRate;
    const durSec = 12;
    const len = Math.floor(sr * durSec);
    const fade = Math.floor(sr * 0.5);

    const core = new AbyssDspCore(sr);
    core.applySnapshot(this.buildControlSnapshot(true));

    const rawL = new Float32Array(len + fade);
    const rawR = new Float32Array(len + fade);
    core.renderBlock(rawL, rawR, len + fade);

    const loopBuf = ctx.createBuffer(2, len, sr);
    const dstL = loopBuf.getChannelData(0);
    const dstR = loopBuf.getChannelData(1);
    dstL.set(rawL.subarray(fade, fade + len));
    dstR.set(rawR.subarray(fade, fade + len));

    for (let i = 0; i < fade; i++) {
      const theta = (i / fade) * (Math.PI * 0.5);
      const gOut = Math.cos(theta);
      const gIn = Math.sin(theta);
      const idx = len - fade + i;
      dstL[idx] = dstL[idx] * gOut + rawL[i] * gIn;
      dstR[idx] = dstR[idx] * gOut + rawR[i] * gIn;
    }

    const src = ctx.createBufferSource();
    src.buffer = loopBuf;
    src.loop = true;

    const gain = ctx.createGain();
    gain.gain.value = 1.0;

    src.connect(gain);
    gain.connect(this.analyserNode);
    src.start();

    this.fallbackSource = src;
    this.fallbackGain = gain;
  }

  private startStandaloneAlarmPreview(): void {
    this.stopStandaloneAlarmPreview();
    const ctx = this.ensureStandaloneOrLiveContext();
    if (!ctx) return;

    // Render 2 full alternating alarm phrases (6.8s) cleanly into a seamless looping buffer
    const sr = ctx.sampleRate;
    const loopSec = 6.8;
    const frames = Math.floor(sr * loopSec);
    const core = new AbyssDspCore(sr);
    core.applySnapshot({
      config: { ...this.config, antiErpPulse: false, masterVolume: Math.max(0.75, this.config.masterVolume) },
      layerMix: { subBed: 0, organicBed: 0, microEvents: 0, reverb: 0.28 },
      immediate: true
    });
    core.triggerAlarmPreview();

    const buf = ctx.createBuffer(2, frames, sr);
    core.renderBlock(buf.getChannelData(0), buf.getChannelData(1), frames);

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.setTargetAtTime(1.0, ctx.currentTime, 0.08);

    src.connect(gain);
    gain.connect(this.analyserNode ?? ctx.destination);
    src.start();

    this.standaloneAlarmSrc = src;
    this.standaloneAlarmGain = gain;
    this.alarmRinging = true;
    this.alarmIsPreview = true;
    this.emitState();
  }

  private stopStandaloneAlarmPreview(): void {
    if (!this.standaloneAlarmSrc || !this.standaloneAlarmGain) return;
    const src = this.standaloneAlarmSrc;
    const gain = this.standaloneAlarmGain;
    this.standaloneAlarmSrc = null;
    this.standaloneAlarmGain = null;
    if (this.ctx && this.ctx.state === 'running') {
      const now = this.ctx.currentTime;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setTargetAtTime(0.0001, now, 0.05);
      setTimeout(() => {
        try {
          src.stop();
          src.disconnect();
          gain.disconnect();
        } catch {
          // Ignore
        }
      }, 180);
    } else {
      try {
        src.stop();
        src.disconnect();
        gain.disconnect();
      } catch {
        // Ignore
      }
    }
  }

  /**
   * Renders a short standalone preview burst directly from `AbyssDspCore` when session is stopped.
   */
  private playStandaloneCoreBurst(kind: 'footstep' | 'alarm'): void {
    const ctx = this.ensureStandaloneOrLiveContext();
    if (!ctx) return;

    const durSec = kind === 'footstep' ? 2.1 : 4.2;
    const frames = Math.floor(ctx.sampleRate * durSec);
    const core = new AbyssDspCore(ctx.sampleRate);
    core.applySnapshot({
      config: { ...this.config, antiErpPulse: false },
      layerMix: { subBed: 0, organicBed: 0, microEvents: 0, reverb: 0.25 },
      immediate: true
    });
    if (kind === 'footstep') core.triggerFootstepDemo();
    else core.triggerAlarmPreview();

    const buf = ctx.createBuffer(2, frames, ctx.sampleRate);
    core.renderBlock(buf.getChannelData(0), buf.getChannelData(1), frames);

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.analyserNode ?? ctx.destination);
    src.start();
    src.onended = () => {
      src.disconnect();
    };
  }

  private handleWorkletHeartbeat(ev: WorkletHeartbeatEvent): void {
    if (!this.isPlaying || !this.ctx) return;

    const wallElapsedSec = (Date.now() - this.clockAnchorWallMs) / 1000;
    const audioElapsedSec = ev.audioTime - this.clockAnchorAudioSec;
    const drift = wallElapsedSec - audioElapsedSec;
    this.clockDriftSec = drift;

    if (ev.telemetry) {
      this.timelineEval = ev.telemetry.timeline;
      this.lowBandEnergy = ev.telemetry.lowBandEnergy;
      this.midBandEnergy = ev.telemetry.midBandEnergy;
      this.peakDb = ev.telemetry.peakDb;
      this.alarmRinging = ev.telemetry.alarmRinging;
      this.alarmIsPreview = ev.telemetry.alarmIsPreview;
      this.alarmSnoozeUntilMs = ev.telemetry.alarmSnoozeUntilMs;

      if (this.timeWarpActive) {
        this.warpProgress01 = ev.telemetry.timeline.progress01;
        if (this.warpProgress01 >= 1.0) {
          this.warpAutoAdvance = false;
        }
      }
      this.syncMediaSessionMetadata(ev.telemetry.timeline);
    }

    // Dual-clock self-healing: re-anchor Worklet wallClockMs if system sleep caused >3s drift
    if (!this.timeWarpActive && Math.abs(drift) > 3.0) {
      this.clockAnchorWallMs = Date.now();
      this.clockAnchorAudioSec = ev.audioTime;
      this.postSnapshot(false);
    }

    this.emitState();
  }

  private handleVisibilityWake(): void {
    if (!this.isPlaying || !this.ctx) return;
    if (this.ctx.state === 'suspended' || (this.ctx.state as string) === 'interrupted') {
      void this.ctx.resume();
    }
    this.postSnapshot(false);
    this.emitState();
  }

  private syncMediaSessionMetadata(ev: TimelineEval): void {
    const dominantRaw =
      this.config.autoMorphShieldScene && ev.morphMix >= 0.5
        ? this.config.shieldScene
        : this.config.sleepScene;
    const dominant = normalizeSceneId(dominantRaw);
    const mediaKey = `${ev.stage}:${dominant}`;
    if (mediaKey === this.lastMediaStage) return;
    this.lastMediaStage = mediaKey;
    const sceneMeta = SCENE_CATALOG[dominant];
    this.keepAlive.updateMetadata(
      `AbyssMask · ${ev.stageLabel}`,
      `${sceneMeta.name} (${ev.targetDb.toFixed(1)} dB)`
    );
  }

  private attachCustomStemSource(): void {
    this.detachCustomStemSource();
    if (!this.ctx || !this.customStemData) return;
    const targetNode: AudioNode | null = this.workletNode ?? this.analyserNode;
    if (!targetNode) return;

    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.customStemData.buffer;
    src.loop = true;
    src.loopStart = this.customStemData.loopStart;
    src.loopEnd = this.customStemData.loopEnd;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.setTargetAtTime(0.62, now, 0.25);

    src.connect(gain);
    gain.connect(targetNode);
    src.start(now, this.customStemData.loopStart);

    this.customStemSource = src;
    this.customStemGain = gain;
  }

  private detachCustomStemSource(): void {
    if (!this.customStemSource || !this.customStemGain) return;
    const src = this.customStemSource;
    const gain = this.customStemGain;
    this.customStemSource = null;
    this.customStemGain = null;

    if (this.ctx && this.ctx.state === 'running') {
      const now = this.ctx.currentTime;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setTargetAtTime(0.0001, now, 0.06);
      setTimeout(() => {
        try {
          src.stop();
          src.disconnect();
          gain.disconnect();
        } catch {
          // Ignore
        }
      }, 220);
    } else {
      try {
        src.stop();
        src.disconnect();
        gain.disconnect();
      } catch {
        // Ignore
      }
    }
  }

  private ensureStandaloneSweepChain(ctx: AudioContext): void {
    this.standalonePeqNodes = this.peqBands.map((band) => {
      const node = ctx.createBiquadFilter();
      node.type = 'peaking';
      node.frequency.value = band.freq;
      node.Q.value = band.q;
      node.gain.value = band.enabled ? band.gainDb : 0;
      return node;
    });
    if (!this.analyserNode) {
      this.analyserNode = ctx.createAnalyser();
      this.analyserNode.fftSize = 4096;
      this.analyserNode.minDecibels = -92;
      this.analyserNode.maxDecibels = -18;
      this.analyserNode.smoothingTimeConstant = 0.78;
    }
    let head: AudioNode = this.standalonePeqNodes[0];
    for (let i = 1; i < this.standalonePeqNodes.length; i++) {
      head.connect(this.standalonePeqNodes[i]);
      head = this.standalonePeqNodes[i];
    }
    head.connect(this.analyserNode);
    this.analyserNode.connect(ctx.destination);
  }

  private applyStandalonePeqNodes(): void {
    if (!this.ctx || this.standalonePeqNodes.length === 0) return;
    const now = this.ctx.currentTime;
    for (let i = 0; i < this.standalonePeqNodes.length && i < this.peqBands.length; i++) {
      const band = this.peqBands[i];
      const node = this.standalonePeqNodes[i];
      node.frequency.setTargetAtTime(clamp(band.freq, 30, 400), now, 0.04);
      node.Q.setTargetAtTime(clamp(band.q, 0.5, 12), now, 0.04);
      node.gain.setTargetAtTime(band.enabled ? band.gainDb : 0, now, 0.04);
    }
  }

  private applyStandaloneRoomSweep(active: boolean): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (active) {
      const entry: AudioNode =
        this.standalonePeqNodes[0] ?? this.analyserNode ?? this.ctx.destination;
      if (!this.standaloneSweepOsc || !this.standaloneSweepGain) {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(this.sweepFreqHz, now);
        gain.gain.setValueAtTime(0.0001, now);
        osc.connect(gain);
        gain.connect(entry);
        osc.start(now);
        this.standaloneSweepOsc = osc;
        this.standaloneSweepGain = gain;
      }
      this.standaloneSweepOsc.frequency.setTargetAtTime(this.sweepFreqHz, now, 0.04);
      this.standaloneSweepGain.gain.cancelScheduledValues(now);
      this.standaloneSweepGain.gain.setTargetAtTime(0.20, now, 0.06);
    } else if (this.standaloneSweepOsc && this.standaloneSweepGain) {
      const osc = this.standaloneSweepOsc;
      const gain = this.standaloneSweepGain;
      this.standaloneSweepOsc = null;
      this.standaloneSweepGain = null;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setTargetAtTime(0.0001, now, 0.05);
      setTimeout(() => {
        try {
          osc.stop();
          osc.disconnect();
          gain.disconnect();
        } catch {
          // Ignore
        }
      }, 200);
    }
  }

  private updateAnalyserTelemetry(): void {
    if (!this.analyserNode || !this.ctx || !this.isPlaying) return;

    this.analyserNode.getByteFrequencyData(this.fftScratch);
    const sr = this.ctx.sampleRate;
    const binHz = sr / (this.fftScratch.length * 2);

    const lowStart = Math.max(1, Math.floor(40 / binHz));
    const lowEnd = Math.min(this.fftScratch.length - 1, Math.ceil(160 / binHz));
    let lowSum = 0;
    for (let i = lowStart; i <= lowEnd; i++) lowSum += this.fftScratch[i];
    const rawLow = lowSum / (Math.max(1, lowEnd - lowStart + 1) * 255);

    const midStart = Math.max(lowEnd + 1, Math.floor(180 / binHz));
    const midEnd = Math.min(this.fftScratch.length - 1, Math.ceil(1600 / binHz));
    let midSum = 0;
    for (let i = midStart; i <= midEnd; i++) midSum += this.fftScratch[i];
    const rawMid = midSum / (Math.max(1, midEnd - midStart + 1) * 255);

    this.lowBandEnergy = this.lowBandEnergy * 0.65 + rawLow * 0.35;
    this.midBandEnergy = this.midBandEnergy * 0.65 + rawMid * 0.35;

    this.analyserNode.getFloatTimeDomainData(this.waveScratch);
    let peak = 1e-5;
    for (let i = 0; i < this.waveScratch.length; i++) {
      const a = Math.abs(this.waveScratch[i]);
      if (a > peak) peak = a;
    }
    this.peakDb = clamp(gainToDb(peak), -75, 0);

    // Keep UI progress readout responsive between 1s Worklet heartbeats
    if (this.resolvedTimeline) {
      let evalMs = Date.now();
      if (this.timeWarpActive) {
        if (this.warpAutoAdvance) {
          const elapsedSec = (performance.now() - this.warpAnchorPerfMs) / 1000;
          const nextP = this.warpStartProgress01 + elapsedSec / Math.max(3, this.warpDurationSec);
          if (nextP >= 1.0) {
            this.warpProgress01 = 1.0;
            this.warpAutoAdvance = false;
          } else {
            this.warpProgress01 = Math.max(0, nextP);
          }
        }
        evalMs = this.resolvedTimeline.startMs + this.warpProgress01 * this.resolvedTimeline.totalMs;
      } else {
        this.warpProgress01 = clamp(
          (evalMs - this.resolvedTimeline.startMs) / Math.max(1, this.resolvedTimeline.totalMs),
          0,
          1
        );
      }
      this.timelineEval = evaluateTimelineAt(evalMs, this.resolvedTimeline, this.config);
      this.syncMediaSessionMetadata(this.timelineEval);
    }
  }

  private startUiTelemetryLoop(): void {
    this.syncUiTelemetryLoop();
  }

  /**
   * Power optimization: overnight real-time playback runs at ZERO main-thread timer polling
   * (100% driven by the 1Hz AudioWorklet heartbeat). The 140ms UI timer ONLY runs during
   * 30s Time-Warp preview so the curve playhead glides smoothly!
   */
  private syncUiTelemetryLoop(): void {
    this.stopUiTelemetryLoop();
    if (typeof window === 'undefined' || !this.isPlaying || !this.timeWarpActive) return;
    this.uiTelemetryTimer = window.setInterval(() => {
      if (!this.isPlaying || !this.timeWarpActive) {
        this.stopUiTelemetryLoop();
        return;
      }
      this.updateAnalyserTelemetry();
      this.emitState();
    }, 140);
  }

  private stopUiTelemetryLoop(): void {
    if (typeof window === 'undefined') return;
    if (this.uiTelemetryTimer !== null) {
      window.clearInterval(this.uiTelemetryTimer);
      this.uiTelemetryTimer = null;
    }
  }

  private teardownSessionNodes(): void {
    this.detachCustomStemSource();

    if (this.standaloneSweepOsc && this.standaloneSweepGain) {
      try {
        this.standaloneSweepOsc.stop();
        this.standaloneSweepOsc.disconnect();
        this.standaloneSweepGain.disconnect();
      } catch {
        // Ignore
      }
      this.standaloneSweepOsc = null;
      this.standaloneSweepGain = null;
    }

    if (this.workletNode) {
      try {
        this.workletNode.port.postMessage({ type: 'stop' });
        this.workletNode.port.onmessage = null;
        this.workletNode.disconnect();
      } catch {
        // Ignore
      }
      this.workletNode = null;
    }

    if (this.fallbackSource && this.fallbackGain) {
      try {
        this.fallbackSource.stop();
        this.fallbackSource.disconnect();
        this.fallbackGain.disconnect();
      } catch {
        // Ignore
      }
      this.fallbackSource = null;
      this.fallbackGain = null;
    }

    const nodes: (AudioNode | null)[] = [
      ...this.standalonePeqNodes,
      this.analyserNode,
      this.sessionFadeNode
    ];
    for (const n of nodes) {
      if (n) {
        try {
          n.disconnect();
        } catch {
          // Ignore
        }
      }
    }

    this.standalonePeqNodes = [];
    this.analyserNode = null;
    this.sessionFadeNode = null;
    this.lastMediaStage = '';
  }

  private refreshIdleTimeline(): void {
    const previewStart = computePreviewStartWallMs(this.config.sleepTime);
    this.resolvedTimeline = resolveNightTimeline(previewStart, this.config);
    if (this.auditionStage && this.resolvedTimeline) {
      this.warpProgress01 = getStageAuditionProgress01(
        this.auditionStage,
        this.resolvedTimeline
      );
    }
    const evalMs = this.timeWarpActive
      ? this.resolvedTimeline.startMs + this.warpProgress01 * this.resolvedTimeline.totalMs
      : previewStart;
    this.timelineEval = evaluateTimelineAt(evalMs, this.resolvedTimeline, this.config);
  }

  private emitState(): void {
    this.onStateChange?.(this.getState());
  }
}
