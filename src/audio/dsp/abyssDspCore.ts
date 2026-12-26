import {
  DEFAULT_CONFIG,
  DEFAULT_LAYER_MIX,
  DEFAULT_PEQ_BANDS,
  normalizeSceneId,
  type HardwareProfile,
  type LayerMix,
  type NatureMix,
  type NatureTrackId,
  type PeqBand,
  type PodSceneId,
  type ResolvedTimeline,
  type SceneId,
  type SleepScheduleConfig,
  type SleepStage,
  type TimelineEval
} from '../../types';
import {
  dbToGain,
  evaluateTimelineAt,
  gainToDb,
  quinticSmoothstep,
  resolveNightTimeline
} from '../curveMath';
import { CampfireFarnellModule } from './modules/campfireFarnell';
import { AbyssPodModule, SpaceCabinModule } from './modules/cabinWaveguide';
import {
  FootstepDemoSynth,
  PineChimeModule,
  WakeAlarmSynth
} from './modules/chimeVoice';
import { KarmanWindModule } from './modules/karmanWind';
import { RAIN_VARIANT, RainPhysicsModule } from './modules/rainPhysics';
import { SleeperTrainModule } from './modules/sleeperTrain';
import {
  DistantThunderModule,
  MountainStreamModule
} from './modules/streamThunder';
import { SoaParticlePool } from './particlePool';
import {
  clamp,
  CytomicSvf,
  DENORMAL_EPS,
  FastRng,
  fastTanh,
  HALF_PI,
  INV_SQRT2,
  MacroWeatherState,
  OnePoleSmoother,
  PinkBrownCore,
  QUARTER_PI,
  TWO_PI
} from './primitives';
import { HouseholderFdn4 } from './velvetFdnReverb';

const CTRL_STEP_FRAMES = 64;
const SCENE_XFADE_SEC = 0.150; // 150 ms cosine equal-power scene switch (fixes MAJOR-4)
const LIMITER_LOOKAHEAD_SEC = 0.005; // 5 ms lookahead true-peak limiter (fixes MAJOR-3)
const LIMITER_KNEE = 0.78;
const LIMITER_SOFT_CAP = 0.882;
const LIMITER_TP_CEILING = 0.886; // -1.05 dBTP (strictly <= -1.0 dBTP = 0.89125)
const ANTI_ERP_AMP = 0.0126; // -38.0 dBFS post-curve keep-alive anchor (fixes MAJOR-5)
const OUTPUT_BUS_MAKEUP_GAIN = 3.35; // +10.5 dB nominal bus makeup to standard -14..-16 dBFS listening level

/** Zero-allocation sub-bus soft-knee clipper: 100% linear below knee, prevents <160Hz limiter pumping. */
function subBusSoftClip(x: number, knee: number, cap: number): number {
  const ax = x >= 0 ? x : -x;
  if (ax <= knee) return x;
  const span = cap - knee;
  const y = knee + span * fastTanh((ax - knee) / span);
  return x >= 0 ? y : -y;
}

export const NATURE_TRACK_LIST: readonly NatureTrackId[] = [
  'rain-tent',
  'rain-window',
  'rain-forest',
  'campfire',
  'blizzard-wind',
  'sleeper-train',
  'mountain-stream',
  'distant-thunder',
  'pine-chime'
] as const;

export interface DspControlSnapshot {
  config?: SleepScheduleConfig;
  resolvedTimeline?: ResolvedTimeline;
  hardwareProfile?: HardwareProfile;
  layerMix?: LayerMix;
  peqBands?: PeqBand[];
  natureMix?: NatureMix;
  curtainClose?: number;
  weatherIntensity?: number;
  /** Wall-clock synchronization anchor (ms) for real-time mode. */
  wallClockMs?: number;
  /** Optional scene audition override (used while editing shield slot). */
  auditionScene?: PodSceneId | null;
  /** Time-warp preview controls. */
  timeWarpActive?: boolean;
  warpAutoAdvance?: boolean;
  warpDurationSec?: number;
  warpProgress01?: number;
  /** Offline rendering controls. */
  offlineMode?: boolean;
  offlineTotalFrames?: number;
  offlineCompressPreview?: boolean;
  offlineSuppressAlarm?: boolean;
  /** Snap smoothers immediately (used on initial setup before first block). */
  immediate?: boolean;
}

export interface DspTelemetry {
  sampleCounter: number;
  audioTimeSec: number;
  lowBandEnergy: number;
  midBandEnergy: number;
  peakDb: number;
  layer1RmsDb: number;
  curtainClose: number;
  timeline: TimelineEval;
  alarmTriggered: boolean;
  alarmRinging: boolean;
  alarmIsPreview: boolean;
  alarmSnoozeUntilMs: number | null;
}

/**
 * 5 ms Lookahead -1.0 dBTP True-Peak Soft-Knee Limiter (Zero heap allocation).
 * Leaves signals <= 0.68 (-3.35 dBFS) 100% untouched (zero pumping on 45-160 Hz sub-bed),
 * while guaranteeing 4-point cubic inter-sample True Peak <= -1.0 dBTP under extreme crest sums.
 */
class TruePeakLookaheadLimiter {
  private readonly bufL: Float32Array;
  private readonly bufR: Float32Array;
  private readonly reqBuf: Float32Array;
  private readonly delayLen: number;
  private writeIdx = 0;

  // 4-point history for Lagrange cubic inter-sample midpoint peak estimation
  private hL0 = 0;
  private hL1 = 0;
  private hL2 = 0;
  private hR0 = 0;
  private hR1 = 0;
  private hR2 = 0;

  private gain = 1.0;
  private readonly releaseAlpha: number;
  private readonly holdSamples: number;
  private holdCounter = 0;
  private targetMinGain = 1.0;

  constructor(sr: number) {
    this.delayLen = Math.max(16, Math.ceil(LIMITER_LOOKAHEAD_SEC * sr));
    this.bufL = new Float32Array(this.delayLen);
    this.bufR = new Float32Array(this.delayLen);
    this.reqBuf = new Float32Array(this.delayLen);
    this.reqBuf.fill(1.0);
    this.releaseAlpha = 1 - Math.exp(-1 / (0.095 * sr));
    this.holdSamples = this.delayLen;
  }

  public reset(): void {
    this.bufL.fill(0);
    this.bufR.fill(0);
    this.reqBuf.fill(1.0);
    this.writeIdx = 0;
    this.hL0 = this.hL1 = this.hL2 = 0;
    this.hR0 = this.hR1 = this.hR2 = 0;
    this.gain = 1.0;
    this.holdCounter = 0;
    this.targetMinGain = 1.0;
  }

  private static softKnee(x: number): number {
    if (!Number.isFinite(x)) return 0;
    const ax = Math.abs(x);
    if (ax <= LIMITER_KNEE) return x;
    const span = LIMITER_SOFT_CAP - LIMITER_KNEE;
    const y = LIMITER_KNEE + span * fastTanh((ax - LIMITER_KNEE) / span);
    return x >= 0 ? y : -y;
  }

  public step(inL: number, inR: number, outLR: Float32Array): void {
    const sL = TruePeakLookaheadLimiter.softKnee(inL);
    const sR = TruePeakLookaheadLimiter.softKnee(inR);

    // 4-point cubic inter-sample midpoint estimate between h1 and h2
    const midL = 0.5625 * (this.hL1 + this.hL2) - 0.0625 * (this.hL0 + sL);
    const midR = 0.5625 * (this.hR1 + this.hR2) - 0.0625 * (this.hR0 + sR);
    this.hL0 = this.hL1;
    this.hL1 = this.hL2;
    this.hL2 = sL;
    this.hR0 = this.hR1;
    this.hR1 = this.hR2;
    this.hR2 = sR;

    const tp = Math.max(Math.abs(sL), Math.abs(sR), Math.abs(midL), Math.abs(midR));
    const req = tp > LIMITER_TP_CEILING ? LIMITER_TP_CEILING / tp : 1.0;

    // Read delayed sample exiting the 5ms lookahead window
    const idx = this.writeIdx;
    const dL = this.bufL[idx];
    const dR = this.bufR[idx];

    this.bufL[idx] = sL;
    this.bufR[idx] = sR;
    this.reqBuf[idx] = req;
    if (++this.writeIdx >= this.delayLen) this.writeIdx = 0;

    if (req < this.targetMinGain) {
      this.targetMinGain = req;
      this.holdCounter = this.holdSamples;
    } else if (this.holdCounter > 0) {
      this.holdCounter--;
      if (this.holdCounter === 0) {
        // Rescan lookahead ring for lowest remaining required gain
        let minReq = 1.0;
        for (let i = 0; i < this.delayLen; i++) {
          if (this.reqBuf[i] < minReq) minReq = this.reqBuf[i];
        }
        this.targetMinGain = minReq;
        if (minReq < 0.9999) {
          this.holdCounter = Math.min(32, this.delayLen);
        }
      }
    }

    if (this.targetMinGain < this.gain) {
      // Smooth 5ms linear/exponential ramp down before peak exits delay line
      const maxStep = (this.gain - this.targetMinGain) / Math.max(1, this.delayLen * 0.5);
      this.gain = Math.max(this.targetMinGain, this.gain - Math.max(maxStep, 0.0005));
    } else {
      this.gain += this.releaseAlpha * (1.0 - this.gain);
      if (1.0 - this.gain < 1e-6) this.gain = 1.0;
    }

    outLR[0] = clamp(dL * this.gain, -LIMITER_TP_CEILING, LIMITER_TP_CEILING);
    outLR[1] = clamp(dR * this.gain, -LIMITER_TP_CEILING, LIMITER_TP_CEILING);
  }
}

/**
 * Dual-Slot 150 ms Cosine Equal-Power Pod Scene Bank.
 * Guarantees click-free live scene switching while hibernating inactive pod modules at 0% CPU.
 */
class PodSceneVoiceBank {
  private readonly sr: number;
  private readonly abyssMod: AbyssPodModule;
  private readonly trainMod: SleeperTrainModule;
  private readonly spaceMod: SpaceCabinModule;
  private readonly tentMod: RainPhysicsModule;

  public currentScene: PodSceneId;
  private prevScene: PodSceneId | null = null;
  private xfadePos = 0;
  private readonly xfadeLen: number;

  private readonly scratchA = new Float32Array(2);
  private readonly scratchB = new Float32Array(2);

  constructor(sr: number, initialScene: PodSceneId, seedBase: number) {
    this.sr = sr;
    this.currentScene = initialScene;
    this.xfadeLen = Math.max(32, Math.round(SCENE_XFADE_SEC * sr));
    this.xfadePos = this.xfadeLen;

    this.abyssMod = new AbyssPodModule(sr, seedBase ^ 0x101);
    this.trainMod = new SleeperTrainModule(sr, seedBase ^ 0x202);
    this.spaceMod = new SpaceCabinModule(sr, seedBase ^ 0x303);
    this.tentMod = new RainPhysicsModule(RAIN_VARIANT.TENT, sr, seedBase ^ 0x404);
  }

  public get isCrossfading(): boolean {
    return this.prevScene !== null && this.xfadePos < this.xfadeLen;
  }

  private resetScene(id: PodSceneId): void {
    if (id === 'abyss') this.abyssMod.reset();
    else if (id === 'train') this.trainMod.reset();
    else if (id === 'space') this.spaceMod.reset();
    else this.tentMod.reset();
  }

  public setTargetScene(rawScene: SceneId, immediate = false): void {
    const next = normalizeSceneId(rawScene);
    if (immediate) {
      this.currentScene = next;
      this.prevScene = null;
      this.xfadePos = this.xfadeLen;
      return;
    }
    if (next === this.currentScene) return;

    // Reset incoming slot before 150 ms cosine equal-power crossfade (eliminates frozen filter pops!)
    this.resetScene(next);
    this.prevScene = this.currentScene;
    this.currentScene = next;
    this.xfadePos = 0;
  }

  public updateControl(dtSec: number, macro: MacroWeatherState, deepFactor01: number): void {
    this.updateSingleControl(this.currentScene, dtSec, macro, deepFactor01);
    if (this.prevScene !== null && this.prevScene !== this.currentScene) {
      this.updateSingleControl(this.prevScene, dtSec, macro, deepFactor01);
    }
  }

  private updateSingleControl(
    id: PodSceneId,
    dtSec: number,
    macro: MacroWeatherState,
    deepFactor01: number
  ): void {
    if (id === 'abyss') this.abyssMod.updateControl(dtSec, deepFactor01);
    else if (id === 'train') this.trainMod.updateControl(dtSec, deepFactor01);
    else if (id === 'space') this.spaceMod.updateControl(dtSec, deepFactor01);
    else this.tentMod.updateControl(dtSec, macro, deepFactor01);
  }

  private stepSingle(
    id: PodSceneId,
    pool: SoaParticlePool,
    weight: number,
    stereoWidth: number,
    outExtLR: Float32Array
  ): number {
    if (id === 'abyss') return this.abyssMod.step(pool, weight, stereoWidth, outExtLR);
    if (id === 'train') return this.trainMod.step(weight, stereoWidth, outExtLR);
    if (id === 'space') return this.spaceMod.step(pool, weight, stereoWidth, outExtLR);
    this.tentMod.step(pool, weight, stereoWidth, outExtLR);
    return 0;
  }

  /**
   * Renders active scene (with 150ms cosine equal-power crossfade if switching).
   * Writes exterior/mid-high stereo layer into `outExtLR` and returns `<165 Hz` indoor mono structural sub.
   */
  public step(
    pool: SoaParticlePool,
    roleWeight: number,
    stereoWidth: number,
    outExtLR: Float32Array
  ): number {
    if (roleWeight < 0.0005) {
      outExtLR[0] = 0;
      outExtLR[1] = 0;
      return 0;
    }

    if (this.prevScene !== null && this.xfadePos < this.xfadeLen) {
      this.xfadePos++;
      const u = this.xfadePos / this.xfadeLen;
      const gPrev = Math.cos(u * HALF_PI);
      const gCurr = Math.sin(u * HALF_PI);

      const subPrev = this.stepSingle(
        this.prevScene,
        pool,
        roleWeight * gPrev,
        stereoWidth,
        this.scratchA
      );
      const subCurr = this.stepSingle(
        this.currentScene,
        pool,
        roleWeight * gCurr,
        stereoWidth,
        this.scratchB
      );

      if (this.xfadePos >= this.xfadeLen) {
        this.prevScene = null;
      }

      outExtLR[0] = this.scratchA[0] + this.scratchB[0];
      outExtLR[1] = this.scratchA[1] + this.scratchB[1];
      return subPrev + subCurr;
    }

    return this.stepSingle(this.currentScene, pool, roleWeight, stereoWidth, outExtLR);
  }
}

/**
 * AbyssDspCore — Unified Zero-DOM, Zero-GC Isomorphic Physical Synthesis & Mastering Core.
 * Runs identically in AudioWorklet (`abyssWorkletEntry.ts`), WebWorker (`offlineExportWorker.ts`),
 * and Node CLI (`scripts/render_pure_audio.ts`).
 */
export class AbyssDspCore {
  public readonly sr: number;
  private sampleCounter = 0;
  private ctrlCounter = 0;

  // Configuration & Timeline state
  private config: SleepScheduleConfig = { ...DEFAULT_CONFIG };
  private resolvedTimeline: ResolvedTimeline;
  private timelineEval: TimelineEval;
  private hardwareProfile: HardwareProfile = 'ipad-speakers';
  private layerMix: LayerMix = { ...DEFAULT_LAYER_MIX };
  private peqBands: PeqBand[] = DEFAULT_PEQ_BANDS.map((b) => ({ ...b }));
  private weatherIntensity = 0.65;

  // Clock & Warp / Offline progression state
  private clockAnchorWallMs: number;
  private clockAnchorSample = 0;
  private timeWarpActive = false;
  private warpAutoAdvance = false;
  private warpDurationSec = 36;
  private warpProgress01 = 0;

  private offlineMode = false;
  private offlineTotalFrames = 0;
  private offlineCompressPreview = false;
  private offlineSuppressAlarm = false;
  private alarmTriggered = false;
  private alarmSnoozeUntilMs: number | null = null;
  private auditionScene: PodSceneId | null = null;
  private readonly alarmBedDuckSmoother: OnePoleSmoother;
  private readonly subSceneScaleSmoother: OnePoleSmoother;

  // Shared Macro Weather & 64-slot Zero-GC SoA Particle Pool
  private readonly macroWeather: MacroWeatherState;
  private readonly particlePool: SoaParticlePool;

  // Layer 1: <160 Hz Forced-Mono Anti-Footstep Sub-Bed (LR4 + Independent RMS Lock <= ±0.8 dB)
  private readonly subCoreA: PinkBrownCore;
  private readonly subCoreB: PinkBrownCore;
  private readonly subHp1 = new CytomicSvf();
  private readonly subHp2 = new CytomicSvf();
  private readonly subLp1 = new CytomicSvf();
  private readonly subLp2 = new CytomicSvf();
  // Low-crest 3-mode steady sub-continuum prevents stochastic zero-energy holes
  private readonly subDroneSin = new Float32Array(3);
  private readonly subDroneCos = new Float32Array(3);
  private readonly subDroneEps = new Float32Array(3);
  private subPowerEnv = 0.021;
  private subAgc = 1.0;
  private targetSubAgc = 1.0;
  private subAgcTick = 0;
  private readonly subRmsAlpha: number;
  private readonly subAgcSlew: number;
  private readonly subBedSmoother: OnePoleSmoother;

  // Layer 2: Dual-Slot Pod Scene Banks + Bottom-Up Morph Filters
  private readonly sleepBank: PodSceneVoiceBank;
  private readonly shieldBank: PodSceneVoiceBank;
  private readonly oldHpfL = new CytomicSvf();
  private readonly oldHpfR = new CytomicSvf();
  private readonly newLpfL = new CytomicSvf();
  private readonly newLpfR = new CytomicSvf();
  private lastOldHpfHz = 40;
  private lastNewLpfHz = 90;
  private lastReverbMorph = -1;
  private lastReverbSleep: PodSceneId = 'train';
  private lastReverbShield: PodSceneId = 'abyss';
  private oldPathDormant = false;
  private newPathDormant = true;
  private isWarmingUp = false;
  private morphGainOld = 1.0;
  private morphGainNew = 0.0;
  private readonly morphSmoother: OnePoleSmoother;
  private readonly organicBedSmoother: OnePoleSmoother;

  // 9 Pure-Code Nature Soundscape Modules & Smoothers (0 CPU when weight < 0.001)
  private readonly natRainTent: RainPhysicsModule;
  private readonly natRainWindow: RainPhysicsModule;
  private readonly natRainForest: RainPhysicsModule;
  private readonly natCampfire: CampfireFarnellModule;
  private readonly natWind: KarmanWindModule;
  private readonly natTrain: SleeperTrainModule;
  private readonly natStream: MountainStreamModule;
  private readonly natThunder: DistantThunderModule;
  private readonly natChime: PineChimeModule;
  private readonly natureSmoothers: Record<NatureTrackId, OnePoleSmoother>;
  private readonly smNatArr: OnePoleSmoother[];
  private readonly natDormantBits = new Uint8Array(9);
  private activeNatureMask = 0;

  // Physical Curtain / Shutter Occlusion (`curtainClose: 0..1` -> 6500..1500 Hz LPF + -4.5 dB, preserves <160 Hz)
  private readonly curtainSmoother: OnePoleSmoother;
  private readonly occLp1L = new CytomicSvf();
  private readonly occLp1R = new CytomicSvf();
  private readonly occLp2L = new CytomicSvf();
  private readonly occLp2R = new CytomicSvf();
  private occGain = 1.0;
  private lastOccCutoffHz = 11000;

  // Layer 3: In-Core Shifted-Poisson Micro-Events & Morning 55-160 Hz Cognitive Camouflage
  private readonly microRng: FastRng;
  private readonly microCore: PinkBrownCore;
  private readonly microBpL = new CytomicSvf();
  private readonly microBpR = new CytomicSvf();
  private readonly microSmoother: OnePoleSmoother;
  private microPhase = 0;
  private microAttackSamples = 1;
  private microTotalSamples = 1;
  private microPanL = INV_SQRT2;
  private microPanR = INV_SQRT2;
  private microPeakAmp = 0.14;
  private nextMicroSample = 48000;

  // Layer 4: 4-Channel Householder FDN Velvet Reverb
  private readonly reverbFdn: HouseholderFdn4;
  private readonly reverbSmoother: OnePoleSmoother;

  // Mastering: Even-harmonic warmth, Quintic S-Curve, ISO 226 HighShelf, 3-Band PEQ, Sweep, Anti-ErP, Limiter
  private dcL = 0;
  private dcR = 0;
  private readonly dcAlpha: number;
  private satMix = 0.45;
  private stereoWidth = 0.40;

  private readonly curveGainSmoother: OnePoleSmoother;
  private readonly masterVolSmoother: OnePoleSmoother;
  private readonly isoShelfL = new CytomicSvf();
  private readonly isoShelfR = new CytomicSvf();
  private lastIsoShelfDb = 0;

  private readonly peqSvfL = [new CytomicSvf(), new CytomicSvf(), new CytomicSvf()];
  private readonly peqSvfR = [new CytomicSvf(), new CytomicSvf(), new CytomicSvf()];

  // Post-curve Anti-ErP sub-audible keep-alive quadrature oscillators (41.5 Hz & 44.5 Hz)
  private erpSin1 = 0;
  private erpCos1 = 1;
  private readonly erpEps1: number;
  private erpSin2 = 0;
  private erpCos2 = 1;
  private readonly erpEps2: number;

  // Room standing-wave calibration sine sweep + Wake Alarm + Footstep Demo
  private sweepActive = false;
  private sweepSin = 0;
  private sweepCos = 1;
  private readonly sweepEpsSmoother: OnePoleSmoother;
  private readonly sweepGainSmoother: OnePoleSmoother;

  private readonly wakeAlarm: WakeAlarmSynth;
  private readonly footstepDemo: FootstepDemoSynth;
  private readonly limiter: TruePeakLookaheadLimiter;

  // Preallocated zero-GC scratch tuples & telemetry accumulators
  private readonly partMainLR = new Float32Array(2);
  private readonly partFireLR = new Float32Array(2);
  private readonly modScratchA = new Float32Array(2);
  private readonly modScratchB = new Float32Array(2);
  private readonly reverbWetLR = new Float32Array(2);
  private readonly alarmLR = new Float32Array(2);
  private readonly limOutLR = new Float32Array(2);
  private readonly warmOutL = new Float32Array(256);
  private readonly warmOutR = new Float32Array(256);

  // Telemetry trackers (zero FFT overhead in audio thread)
  private telLowEnv = 0;
  private telMidEnv = 0;
  private telPeak = 1e-5;
  private telLayer1Sq = 0.0009;
  private readonly telLpLow = new CytomicSvf();
  private readonly telBpMid = new CytomicSvf();

  constructor(sr = 48000, seed = 0x41425953) {
    this.sr = Math.max(8000, sr);
    this.clockAnchorWallMs = Date.now();
    this.resolvedTimeline = resolveNightTimeline(this.clockAnchorWallMs, this.config);
    this.timelineEval = evaluateTimelineAt(
      this.clockAnchorWallMs,
      this.resolvedTimeline,
      this.config
    );

    this.macroWeather = new MacroWeatherState(seed ^ 0x57544852);
    this.particlePool = new SoaParticlePool(64);

    this.subCoreA = new PinkBrownCore(seed ^ 0x1111aaaa, 256);
    this.subCoreB = new PinkBrownCore(seed ^ 0x2222bbbb, 256);
    this.subRmsAlpha = 1 - Math.exp(-1 / (0.055 * this.sr));
    this.subAgcSlew = 1 - Math.exp(-1 / (0.020 * this.sr));
    this.subBedSmoother = new OnePoleSmoother(this.layerMix.subBed, 0.04, this.sr);

    const initSleep = normalizeSceneId(this.config.sleepScene);
    const initShield = this.config.autoMorphShieldScene
      ? normalizeSceneId(this.config.shieldScene)
      : initSleep;
    this.sleepBank = new PodSceneVoiceBank(this.sr, initSleep, seed ^ 0x1000);
    this.shieldBank = new PodSceneVoiceBank(this.sr, initShield, seed ^ 0x2000);

    this.oldHpfL.setHighpass(40, 0.68, this.sr);
    this.oldHpfR.setHighpass(40, 0.68, this.sr);
    this.newLpfL.setLowpass(90, 0.68, this.sr);
    this.newLpfR.setLowpass(90, 0.68, this.sr);
    this.morphSmoother = new OnePoleSmoother(0, 0.06, this.sr);
    this.organicBedSmoother = new OnePoleSmoother(this.layerMix.organicBed, 0.04, this.sr);

    this.natRainTent = new RainPhysicsModule(RAIN_VARIANT.TENT, this.sr, seed ^ 0x3101);
    this.natRainWindow = new RainPhysicsModule(RAIN_VARIANT.WINDOW, this.sr, seed ^ 0x3102);
    this.natRainForest = new RainPhysicsModule(RAIN_VARIANT.FOREST, this.sr, seed ^ 0x3103);
    this.natCampfire = new CampfireFarnellModule(this.sr, seed ^ 0x3104);
    this.natWind = new KarmanWindModule(this.sr, seed ^ 0x3105);
    this.natTrain = new SleeperTrainModule(this.sr, seed ^ 0x3106);
    this.natStream = new MountainStreamModule(this.sr, seed ^ 0x3107);
    this.natThunder = new DistantThunderModule(this.sr, seed ^ 0x3108);
    this.natChime = new PineChimeModule(this.sr, seed ^ 0x3109);

    this.natureSmoothers = {
      'rain-tent': new OnePoleSmoother(0, 0.045, this.sr),
      'rain-window': new OnePoleSmoother(0, 0.045, this.sr),
      'rain-forest': new OnePoleSmoother(0, 0.045, this.sr),
      campfire: new OnePoleSmoother(0, 0.045, this.sr),
      'blizzard-wind': new OnePoleSmoother(0, 0.045, this.sr),
      'sleeper-train': new OnePoleSmoother(0, 0.045, this.sr),
      'mountain-stream': new OnePoleSmoother(0, 0.045, this.sr),
      'distant-thunder': new OnePoleSmoother(0, 0.045, this.sr),
      'pine-chime': new OnePoleSmoother(0, 0.045, this.sr)
    };
    this.smNatArr = [
      this.natureSmoothers['rain-tent'],
      this.natureSmoothers['rain-window'],
      this.natureSmoothers['rain-forest'],
      this.natureSmoothers.campfire,
      this.natureSmoothers['blizzard-wind'],
      this.natureSmoothers['sleeper-train'],
      this.natureSmoothers['mountain-stream'],
      this.natureSmoothers['distant-thunder'],
      this.natureSmoothers['pine-chime']
    ];
    this.natDormantBits.fill(1);

    this.curtainSmoother = new OnePoleSmoother(0, 0.04, this.sr);
    this.occLp1L.setLowpass(11000, INV_SQRT2, this.sr);
    this.occLp1R.setLowpass(11000, INV_SQRT2, this.sr);
    this.occLp2L.setLowpass(11000, INV_SQRT2, this.sr);
    this.occLp2R.setLowpass(11000, INV_SQRT2, this.sr);

    this.microRng = new FastRng(seed ^ 0x4d494352);
    this.microCore = new PinkBrownCore(seed ^ 0x43414d4f, 128);
    this.microBpL.setBandpassNorm(96, 1.5, this.sr);
    this.microBpR.setBandpassNorm(99, 1.5, this.sr);
    this.microSmoother = new OnePoleSmoother(this.layerMix.microEvents, 0.04, this.sr);
    this.nextMicroSample = Math.floor(this.sr * 1.8);

    this.reverbFdn = new HouseholderFdn4(this.sr);
    this.reverbSmoother = new OnePoleSmoother(this.layerMix.reverb, 0.05, this.sr);

    this.dcAlpha = 1 - Math.exp((-TWO_PI * 7.0) / this.sr);
    this.curveGainSmoother = new OnePoleSmoother(dbToGain(this.config.fallAsleepDb), 0.06, this.sr);
    this.masterVolSmoother = new OnePoleSmoother(this.config.masterVolume, 0.05, this.sr);
    this.isoShelfL.setHighShelf(2800, 0, this.sr);
    this.isoShelfR.setHighShelf(2800, 0, this.sr);

    this.erpEps1 = 2 * Math.sin((Math.PI * 41.5) / this.sr);
    this.erpEps2 = 2 * Math.sin((Math.PI * 44.5) / this.sr);

    const initSweepEps = 2 * Math.sin((Math.PI * 63) / this.sr);
    this.sweepEpsSmoother = new OnePoleSmoother(initSweepEps, 0.035, this.sr);
    this.sweepGainSmoother = new OnePoleSmoother(0, 0.04, this.sr);

    this.wakeAlarm = new WakeAlarmSynth(this.sr);
    this.alarmBedDuckSmoother = new OnePoleSmoother(1.0, 0.45, this.sr);
    this.subSceneScaleSmoother = new OnePoleSmoother(0.62, 0.20, this.sr);
    this.footstepDemo = new FootstepDemoSynth(this.sr);
    this.limiter = new TruePeakLookaheadLimiter(this.sr);

    this.telLpLow.setLowpass(160, INV_SQRT2, this.sr);
    this.telBpMid.setBandpassNorm(620, 0.75, this.sr);

    this.configureHardwareSubAndWidth(this.hardwareProfile);
    this.configurePeqFilters();
    this.updateControlRate64(true);
    this.warmup(256);
  }

  private configureHardwareSubAndWidth(hw: HardwareProfile): void {
    const loHz = hw === 'ipad-speakers' ? 76 : hw === 'desktop-speakers' ? 42 : 38;
    const hiHz = hw === 'ipad-speakers' ? 195 : hw === 'desktop-speakers' ? 155 : 160;
    this.subHp1.setHighpass(loHz, INV_SQRT2, this.sr);
    this.subHp2.setHighpass(loHz, INV_SQRT2, this.sr);
    this.subLp1.setLowpass(hiHz, INV_SQRT2, this.sr);
    this.subLp2.setLowpass(hiHz, INV_SQRT2, this.sr);

    // 3 incommensurate low-crest sub-continuum frequencies inside passband
    const drones =
      hw === 'ipad-speakers' ? [86.3, 114.7, 151.3] : [53.7, 71.9, 98.3];
    for (let k = 0; k < 3; k++) {
      this.subDroneSin[k] = k * 0.31;
      this.subDroneCos[k] = Math.sqrt(Math.max(0, 1 - this.subDroneSin[k] * this.subDroneSin[k]));
      this.subDroneEps[k] = 2 * Math.sin((Math.PI * drones[k]) / this.sr);
    }

    this.stereoWidth = hw === 'headphones' ? 1.0 : hw === 'desktop-speakers' ? 0.56 : 0.44;
    this.satMix = hw === 'ipad-speakers' ? 0.24 : hw === 'desktop-speakers' ? 0.18 : 0.08;
  }

  private configurePeqFilters(): void {
    for (let i = 0; i < 3; i++) {
      const band = this.peqBands[i];
      if (band && band.enabled && Math.abs(band.gainDb) > 0.02) {
        const freq = clamp(band.freq, 25, 450);
        const q = clamp(band.q, 0.5, 14);
        const g = clamp(band.gainDb, -24, 12);
        this.peqSvfL[i].setBell(freq, q, g, this.sr);
        this.peqSvfR[i].setBell(freq, q, g, this.sr);
      } else {
        this.peqSvfL[i].setBell(100, 1.0, 0, this.sr);
        this.peqSvfR[i].setBell(100, 1.0, 0, this.sr);
      }
    }
  }

  /**
   * Pre-warms Layer 1 LR4 sub filters, RMS AGC tracker, lookahead delay line, and scene filters
   * so frame 0 exits in full steady-state equilibrium with ZERO cold-start 2.6x AGC surge (fixes MINOR-2).
   */
  public warmup(frames = 256): void {
    if (this.isWarmingUp) return;
    this.isWarmingUp = true;
    const savedSampleCounter = this.sampleCounter;
    const savedAlarmTriggered = this.alarmTriggered;

    this.particlePool.clear();
    this.reverbFdn.reset();
    this.occLp1L.reset();
    this.occLp1R.reset();
    this.occLp2L.reset();
    this.occLp2R.reset();
    this.oldHpfL.reset();
    this.oldHpfR.reset();
    this.newLpfL.reset();
    this.newLpfR.reset();
    this.isoShelfL.reset();
    this.isoShelfR.reset();
    for (let b = 0; b < 3; b++) {
      this.peqSvfL[b].reset();
      this.peqSvfR[b].reset();
    }
    this.limiter.reset();
    this.dcL = 0;
    this.dcR = 0;

    // Equilibrate Layer 1 LR4 filter & RMS power estimator over >= 4096 samples first
    const subEquilSteps = Math.max(4096, frames * 8);
    for (let i = 0; i < subEquilSteps; i++) {
      this.stepLayer1SubMono(this.subBedSmoother.current);
    }

    // Run full graph block warmup in 256-frame slices (zero allocation) so lookahead & filters settle
    let rem = Math.max(256, frames);
    while (rem > 0) {
      const chunk = Math.min(256, rem);
      this.renderBlock(this.warmOutL, this.warmOutR, chunk);
      rem -= chunk;
    }

    this.sampleCounter = savedSampleCounter;
    this.clockAnchorSample = savedSampleCounter;
    this.alarmTriggered = savedAlarmTriggered;
    this.telPeak = 1e-5;
    this.isWarmingUp = false;
  }

  public applySnapshot(snap: DspControlSnapshot): void {
    const imm = Boolean(snap.immediate);

    if (snap.offlineMode !== undefined) this.offlineMode = snap.offlineMode;
    if (snap.offlineTotalFrames !== undefined) this.offlineTotalFrames = snap.offlineTotalFrames;
    if (snap.offlineCompressPreview !== undefined) {
      this.offlineCompressPreview = snap.offlineCompressPreview;
    }
    if (snap.offlineSuppressAlarm !== undefined) {
      this.offlineSuppressAlarm = snap.offlineSuppressAlarm;
    }

    if (snap.auditionScene !== undefined) {
      this.auditionScene = snap.auditionScene ? normalizeSceneId(snap.auditionScene) : null;
      const targetSleep = this.auditionScene ?? normalizeSceneId(this.config.sleepScene);
      this.sleepBank.setTargetScene(targetSleep, imm);
    }

    if (snap.config) {
      const prevAlarmEnabled = this.config.alarmEnabled;
      const prevAlarmTime = this.config.alarmTime;
      this.config = { ...snap.config };
      if ((!prevAlarmEnabled && this.config.alarmEnabled) || prevAlarmTime !== this.config.alarmTime) {
        this.alarmTriggered = false;
        this.alarmSnoozeUntilMs = null;
      }
      if (!this.config.alarmEnabled && this.wakeAlarm.isRinging && !this.wakeAlarm.isPreview) {
        this.wakeAlarm.stop();
        this.alarmSnoozeUntilMs = null;
      }
      this.sleepBank.setTargetScene(this.auditionScene ?? this.config.sleepScene, imm);
      this.shieldBank.setTargetScene(
        this.config.autoMorphShieldScene ? this.config.shieldScene : this.config.sleepScene,
        imm
      );
      if (imm) {
        this.masterVolSmoother.snap(this.config.masterVolume);
      } else {
        this.masterVolSmoother.setTarget(this.config.masterVolume);
      }
    }

    if (snap.resolvedTimeline) {
      this.resolvedTimeline = { ...snap.resolvedTimeline };
    } else if (snap.config && !this.offlineMode) {
      this.resolvedTimeline = resolveNightTimeline(this.clockAnchorWallMs, this.config);
    }

    if (typeof snap.wallClockMs === 'number' && Number.isFinite(snap.wallClockMs)) {
      const currentEst = this.estimateCurrentWallMs();
      // Only re-anchor if drift > 2.5s or immediate setup, preventing jitter
      if (imm || Math.abs(snap.wallClockMs - currentEst) > 2500) {
        this.clockAnchorWallMs = snap.wallClockMs;
        this.clockAnchorSample = this.sampleCounter;
      }
    }

    if (snap.hardwareProfile && snap.hardwareProfile !== this.hardwareProfile) {
      this.hardwareProfile = snap.hardwareProfile;
      this.configureHardwareSubAndWidth(this.hardwareProfile);
    } else if (imm && snap.hardwareProfile) {
      this.configureHardwareSubAndWidth(snap.hardwareProfile);
    }

    if (snap.layerMix) {
      this.layerMix = { ...snap.layerMix };
      if (imm) {
        this.subBedSmoother.snap(this.layerMix.subBed);
        this.organicBedSmoother.snap(this.layerMix.organicBed);
        this.microSmoother.snap(this.layerMix.microEvents);
        this.reverbSmoother.snap(this.layerMix.reverb);
      } else {
        this.subBedSmoother.setTarget(this.layerMix.subBed);
        this.organicBedSmoother.setTarget(this.layerMix.organicBed);
        this.microSmoother.setTarget(this.layerMix.microEvents);
        this.reverbSmoother.setTarget(this.layerMix.reverb);
      }
    }

    if (snap.peqBands) {
      this.peqBands = snap.peqBands.map((b) => ({ ...b }));
      this.configurePeqFilters();
    }

    if (snap.natureMix) {
      this.setNatureMix(snap.natureMix, imm);
    }

    if (typeof snap.curtainClose === 'number') {
      this.setOcclusion(snap.curtainClose, imm);
    }

    if (typeof snap.weatherIntensity === 'number') {
      this.weatherIntensity = clamp(snap.weatherIntensity, 0.05, 1.0);
    }

    if (snap.timeWarpActive !== undefined) this.timeWarpActive = snap.timeWarpActive;
    if (snap.warpAutoAdvance !== undefined) this.warpAutoAdvance = snap.warpAutoAdvance;
    if (typeof snap.warpDurationSec === 'number') {
      this.warpDurationSec = Math.max(3, snap.warpDurationSec);
    }
    if (typeof snap.warpProgress01 === 'number') {
      this.warpProgress01 = clamp(snap.warpProgress01, 0, 1);
    }

    this.updateControlRate64(imm);
    if (imm && !this.isWarmingUp) {
      this.warmup(256);
    }
  }

  public setNatureMix(mix: NatureMix, immediate = false): void {
    for (let i = 0; i < NATURE_TRACK_LIST.length; i++) {
      const id = NATURE_TRACK_LIST[i];
      const val = clamp(mix[id] ?? 0, 0, 1.25);
      if (immediate) {
        this.smNatArr[i].snap(val);
      } else {
        this.smNatArr[i].setTarget(val);
      }
    }
    this.refreshActiveNatureMask();
  }

  private refreshActiveNatureMask(): void {
    let mask = 0;
    for (let i = 0; i < 9; i++) {
      const sm = this.smNatArr[i];
      if (sm.current >= 0.001 || sm.target >= 0.001 || this.natDormantBits[i] === 0) {
        mask |= 1 << i;
      }
    }
    this.activeNatureMask = mask;
  }

  public setOcclusion(curtainClose01: number, immediate = false): void {
    const c = clamp(curtainClose01, 0, 1);
    if (immediate) {
      this.curtainSmoother.snap(c);
      this.refreshOcclusionFilters(c);
    } else {
      this.curtainSmoother.setTarget(c);
    }
  }

  public triggerFootstepDemo(): void {
    this.footstepDemo.trigger();
  }

  public triggerAlarmPreview(): void {
    this.wakeAlarm.startContinuous(true, 180);
  }

  public stopAlarm(): void {
    this.wakeAlarm.stop();
    this.alarmSnoozeUntilMs = null;
  }

  public snoozeAlarm(minutes = 5): void {
    this.wakeAlarm.stop();
    const safeMin = clamp(minutes, 1, 30);
    this.alarmSnoozeUntilMs = this.estimateCurrentWallMs() + safeMin * 60_000;
  }

  public get isAlarmRinging(): boolean {
    return this.wakeAlarm.isRinging;
  }

  public setSweep(active: boolean, freqHz = 63): void {
    this.sweepActive = active;
    const f = clamp(freqHz, 35, 200);
    this.sweepEpsSmoother.setTarget(2 * Math.sin((Math.PI * f) / this.sr));
    this.sweepGainSmoother.setTarget(active ? 0.20 : 0.0);
  }

  public getTelemetry(): DspTelemetry {
    const peakDb = clamp(gainToDb(Math.max(1e-5, this.telPeak)), -75, 0);
    this.telPeak = Math.max(1e-5, this.telPeak * 0.65);
    const layer1RmsDb = gainToDb(Math.sqrt(Math.max(1e-10, this.telLayer1Sq)));
    return {
      sampleCounter: this.sampleCounter,
      audioTimeSec: this.sampleCounter / this.sr,
      lowBandEnergy: clamp(this.telLowEnv * 3.2, 0, 1),
      midBandEnergy: clamp(this.telMidEnv * 3.8, 0, 1),
      peakDb,
      layer1RmsDb,
      curtainClose: this.curtainSmoother.current,
      timeline: this.timelineEval,
      alarmTriggered: this.alarmTriggered,
      alarmRinging: this.wakeAlarm.isRinging,
      alarmIsPreview: this.wakeAlarm.isPreview,
      alarmSnoozeUntilMs: this.alarmSnoozeUntilMs
    };
  }

  private estimateCurrentWallMs(): number {
    const tl = this.resolvedTimeline;
    if (this.offlineMode) {
      if (this.offlineCompressPreview && this.offlineTotalFrames > 0) {
        const p = clamp(this.sampleCounter / this.offlineTotalFrames, 0, 1);
        return tl.startMs + p * tl.totalMs;
      }
      return tl.startMs + (this.sampleCounter / this.sr) * 1000;
    }

    if (this.timeWarpActive) {
      return tl.startMs + this.warpProgress01 * tl.totalMs;
    }

    const elapsedSamples = this.sampleCounter - this.clockAnchorSample;
    return this.clockAnchorWallMs + (elapsedSamples / this.sr) * 1000;
  }

  private refreshOcclusionFilters(c: number): void {
    // Smooth exponential sweep: 11000 Hz (open window, transparent air) -> 1550 Hz (closed) + -4.5 dB
    const cutoff = 11000 * Math.pow(1550 / 11000, c);
    if (Math.abs(cutoff - this.lastOccCutoffHz) > 8.0) {
      this.lastOccCutoffHz = cutoff;
      this.occLp1L.setLowpass(cutoff, INV_SQRT2, this.sr);
      this.occLp1R.setLowpass(cutoff, INV_SQRT2, this.sr);
      this.occLp2L.setLowpass(cutoff, INV_SQRT2, this.sr);
      this.occLp2R.setLowpass(cutoff, INV_SQRT2, this.sr);
    }
    this.occGain = dbToGain(-4.5 * c);
  }

  private updateControlRate64(snap = false): void {
    const dtSec = CTRL_STEP_FRAMES / this.sr;

    // Advance time-warp auto-play on the hardware sample clock if active
    if (!this.offlineMode && this.timeWarpActive && this.warpAutoAdvance) {
      const nextP = this.warpProgress01 + dtSec / Math.max(3, this.warpDurationSec);
      if (nextP >= 1.0) {
        this.warpProgress01 = 1.0;
        this.warpAutoAdvance = false;
      } else {
        this.warpProgress01 = nextP;
      }
    }

    const evalWallMs = this.estimateCurrentWallMs();
    const ev = evaluateTimelineAt(evalWallMs, this.resolvedTimeline, this.config);
    if (!this.config.autoMorphShieldScene) {
      ev.morphMix = 0;
    }
    this.timelineEval = ev;

    if (!this.offlineMode && !this.timeWarpActive) {
      this.warpProgress01 = ev.progress01;
    }

    // Trigger continuous progressive morning wake alarm on real-time transition to 'alarm'
    // or when a user-requested snooze window expires!
    if (
      this.config.alarmEnabled &&
      !this.timeWarpActive &&
      !this.offlineSuppressAlarm
    ) {
      if (this.alarmSnoozeUntilMs !== null && evalWallMs >= this.alarmSnoozeUntilMs) {
        this.alarmSnoozeUntilMs = null;
        this.alarmTriggered = true;
        this.wakeAlarm.startContinuous(false, 1200);
      } else if (ev.stage === 'alarm' && !this.alarmTriggered) {
        this.alarmTriggered = true;
        this.wakeAlarm.startContinuous(false, 1200);
      }
    }

    // Smoothly duck sleep noise bed by -10.5 dB while continuous alarm is actively ringing
    const bedDuckTarget = this.wakeAlarm.isRinging ? 0.30 : 1.0;
    if (snap) this.alarmBedDuckSmoother.snap(bedDuckTarget);
    else this.alarmBedDuckSmoother.setTarget(bedDuckTarget);

    // Scene-tailored Layer 1 sub-bed headroom: lets each pod's signature textures shine upfront
    // during fall-asleep/audition while building full anti-footstep sub armor during morning shield!
    const effectiveMorph =
      !this.config.autoMorphShieldScene || this.auditionScene !== null ? 0 : ev.morphMix;
    const activePodForSub =
      effectiveMorph >= 0.5
        ? this.shieldBank.currentScene
        : this.sleepBank.currentScene;
    const baseSubProfile =
      activePodForSub === 'abyss'
        ? 0.56
        : activePodForSub === 'space'
          ? 0.36
          : activePodForSub === 'train'
            ? 0.25
            : 0.32;
    const shieldCeiling =
      activePodForSub === 'train' ? 0.80 : activePodForSub === 'tent' ? 0.88 : 0.94;
    const shieldBoost01 =
      this.auditionScene !== null
        ? 0
        : ev.stage === 'shield' || ev.stage === 'alarm'
          ? 1.0
          : ev.stage === 'ramp'
            ? ev.stageProgress01
            : 0;
    const subScaleTarget = baseSubProfile + (shieldCeiling - baseSubProfile) * shieldBoost01;
    if (snap) this.subSceneScaleSmoother.snap(subScaleTarget);
    else this.subSceneScaleSmoother.setTarget(subScaleTarget);

    // Quintic S-curve gain & Bottom-Up morph targets
    const targetGain = dbToGain(ev.targetDb);
    if (snap) {
      this.curveGainSmoother.snap(targetGain);
      this.morphSmoother.snap(effectiveMorph);
    } else {
      this.curveGainSmoother.setTarget(targetGain);
      this.morphSmoother.setTarget(effectiveMorph);
    }

    // ISO 226 dynamic HighShelf @ 2800 Hz
    if (snap || Math.abs(ev.highShelfDb - this.lastIsoShelfDb) > 0.03) {
      this.lastIsoShelfDb = ev.highShelfDb;
      this.isoShelfL.setHighShelf(2800, ev.highShelfDb, this.sr);
      this.isoShelfR.setHighShelf(2800, ev.highShelfDb, this.sr);
    }

    // Bottom-Up crossfade SVF cutoffs (update only when changed)
    if (snap || Math.abs(ev.oldHpfHz - this.lastOldHpfHz) > 0.25) {
      this.lastOldHpfHz = ev.oldHpfHz;
      this.oldHpfL.setHighpass(ev.oldHpfHz, 0.68, this.sr);
      this.oldHpfR.setHighpass(ev.oldHpfHz, 0.68, this.sr);
    }
    if (snap || Math.abs(ev.newLpfHz - this.lastNewLpfHz) > 0.35) {
      this.lastNewLpfHz = ev.newLpfHz;
      this.newLpfL.setLowpass(ev.newLpfHz, 0.68, this.sr);
      this.newLpfR.setLowpass(ev.newLpfHz, 0.68, this.sr);
    }

    const curMorph = this.morphSmoother.current;
    if (curMorph <= 1e-5) {
      this.morphGainOld = 1.0;
      this.morphGainNew = 0.0;
    } else if (curMorph >= 0.99999) {
      this.morphGainOld = 0.0;
      this.morphGainNew = 1.0;
    } else {
      this.morphGainOld = Math.cos(curMorph * HALF_PI);
      this.morphGainNew = Math.sin(curMorph * HALF_PI);
    }

    // Curtain occlusion update
    this.refreshOcclusionFilters(this.curtainSmoother.current);

    // Advance 4-layer coprime MacroWeatherState (9.7s / 43.3s / 197.9s / 761.3s)
    this.macroWeather.stepControl(dtSec, this.weatherIntensity);

    // Continuous C2 sleep-protection envelope (0 = crisp awake/early fall-asleep, 1 = deep-sleep velvet,
    // 0.75 = REM-safe morning shield; eliminates ramp->shield brightening jump and boolean campfire step)
    const stage: SleepStage = ev.stage;
    const sleepProtect01 =
      stage === 'idle'
        ? 0.0
        : stage === 'fall-asleep'
          ? quinticSmoothstep(clamp((ev.stageProgress01 - 0.35) / 0.65, 0, 1))
          : stage === 'deep-sleep'
            ? 1.0
            : stage === 'ramp'
              ? 1.0 - 0.25 * quinticSmoothstep(ev.stageProgress01)
              : 0.75;

    // Update active Pod Scene banks
    this.sleepBank.updateControl(dtSec, this.macroWeather, sleepProtect01);
    if (
      this.shieldBank.currentScene !== this.sleepBank.currentScene ||
      effectiveMorph > 0.001 ||
      this.shieldBank.isCrossfading
    ) {
      this.shieldBank.updateControl(dtSec, this.macroWeather, sleepProtect01);
    }

    // Update active Nature modules (skip dormant tracks for 0 CPU cost)
    this.refreshActiveNatureMask();
    const mask = this.activeNatureMask;
    if (mask & 1) this.natRainTent.updateControl(dtSec, this.macroWeather, sleepProtect01);
    if (mask & 2) this.natRainWindow.updateControl(dtSec, this.macroWeather, sleepProtect01);
    if (mask & 4) this.natRainForest.updateControl(dtSec, this.macroWeather, sleepProtect01);
    if (mask & 8) this.natCampfire.updateControl(dtSec, sleepProtect01);
    if (mask & 16) this.natWind.updateControl(dtSec, this.macroWeather, sleepProtect01);
    if (mask & 32) this.natTrain.updateControl(dtSec, sleepProtect01);
    if (mask & 64) this.natStream.updateControl(dtSec, sleepProtect01);
    if (mask & 256) this.natChime.updateControl(this.macroWeather, sleepProtect01);

    // Smoothly morph Householder 4x4 FDN Reverb RT60 & damping (only recompute exp/pow when changed)
    const revMorph = effectiveMorph;
    if (
      snap ||
      this.sleepBank.currentScene !== this.lastReverbSleep ||
      this.shieldBank.currentScene !== this.lastReverbShield ||
      Math.abs(revMorph - this.lastReverbMorph) > 0.002
    ) {
      this.lastReverbSleep = this.sleepBank.currentScene;
      this.lastReverbShield = this.shieldBank.currentScene;
      this.lastReverbMorph = revMorph;
      this.reverbFdn.setSceneMorph(
        this.sleepBank.currentScene,
        this.shieldBank.currentScene,
        revMorph,
        snap
      );
    }
  }

  private stepNatureIdx(idx: number, outExtAccLR: Float32Array): number {
    const sm = this.smNatArr[idx];
    const w = sm.step();
    const target = sm.target;

    if (w < 0.001 && target < 0.001 && idx !== 7 && idx !== 8) {
      this.natDormantBits[idx] = 1;
      return 0;
    }

    if (this.natDormantBits[idx] !== 0 && (w >= 0.001 || target >= 0.001)) {
      this.natDormantBits[idx] = 0;
      if (idx === 0) this.natRainTent.reset();
      else if (idx === 1) this.natRainWindow.reset();
      else if (idx === 2) this.natRainForest.reset();
      else if (idx === 4) this.natWind.reset();
      else if (idx === 5) this.natTrain.reset();
      else if (idx === 6) this.natStream.reset();
      else if (idx === 7) this.natThunder.reset();
      else if (idx === 8) this.natChime.reset();
    }

    const tmp = this.modScratchA;
    let subMono = 0;

    if (idx === 0) {
      this.natRainTent.step(this.particlePool, w, this.stereoWidth, tmp);
      outExtAccLR[0] += tmp[0];
      outExtAccLR[1] += tmp[1];
    } else if (idx === 1) {
      this.natRainWindow.step(this.particlePool, w, this.stereoWidth, tmp);
      outExtAccLR[0] += tmp[0];
      outExtAccLR[1] += tmp[1];
    } else if (idx === 2) {
      this.natRainForest.step(this.particlePool, w, this.stereoWidth, tmp);
      outExtAccLR[0] += tmp[0];
      outExtAccLR[1] += tmp[1];
    } else if (idx === 4) {
      subMono = this.natWind.step(w, this.stereoWidth, tmp);
      outExtAccLR[0] += tmp[0];
      outExtAccLR[1] += tmp[1];
    } else if (idx === 5) {
      subMono = this.natTrain.step(w, this.stereoWidth, tmp);
      outExtAccLR[0] += tmp[0];
      outExtAccLR[1] += tmp[1];
    } else if (idx === 6) {
      this.natStream.step(this.particlePool, w, this.stereoWidth, tmp);
      outExtAccLR[0] += tmp[0];
      outExtAccLR[1] += tmp[1];
    } else if (idx === 7) {
      subMono = this.natThunder.step(w, this.stereoWidth, tmp);
      outExtAccLR[0] += tmp[0];
      outExtAccLR[1] += tmp[1];
      if (w < 0.001 && target < 0.001 && Math.abs(tmp[0]) + Math.abs(tmp[1]) < 1e-7) {
        this.natDormantBits[7] = 1;
      }
    } else if (idx === 8) {
      this.natChime.step(w, this.stereoWidth, tmp);
      outExtAccLR[0] += tmp[0];
      outExtAccLR[1] += tmp[1];
      if (w < 0.001 && target < 0.001 && Math.abs(tmp[0]) + Math.abs(tmp[1]) < 1e-7) {
        this.natDormantBits[8] = 1;
      }
    }

    return subMono;
  }

  /**
   * Layer 1: <160 Hz Forced-Mono LR4 Anti-Footstep Sub-Bed with independent RMS lock (<= ±0.8 dB).
   * Completely exempt from MacroWeather negative attenuation and mid/high transient ducking!
   */
  private stepLayer1SubMono(subBedMix: number): number {
    const pA = this.subCoreA.step();
    const pB = this.subCoreB.step();

    // Advance 3 incommensurate low-crest Magic-Circle sub-drones
    let droneSum = 0;
    for (let k = 0; k < 3; k++) {
      const eps = this.subDroneEps[k];
      const s = this.subDroneSin[k] + eps * this.subDroneCos[k];
      const c = this.subDroneCos[k] - eps * s;
      this.subDroneSin[k] = s;
      this.subDroneCos[k] = c;
      droneSum += s;
    }

    const noiseSub =
      (pA + pB) * 0.24 + (this.subCoreA.brown + this.subCoreB.brown) * 0.44 + droneSum * 0.065;
    const filtered = this.subLp2.process(
      this.subLp1.process(this.subHp2.process(this.subHp1.process(noiseSub)))
    );

    this.subPowerEnv += this.subRmsAlpha * (filtered * filtered - this.subPowerEnv);
    if ((++this.subAgcTick & 15) === 0) {
      const rms = Math.sqrt(Math.max(1e-6, this.subPowerEnv));
      this.targetSubAgc = Math.pow(clamp(0.145 / rms, 0.35, 2.35), 0.90);
    }
    this.subAgc += this.subAgcSlew * (this.targetSubAgc - this.subAgc);

    const stabilized =
      fastTanh(filtered * this.subAgc * 1.48) *
      0.22 *
      this.macroWeather.subComplementGain *
      subBedMix;

    const telSub = stabilized * OUTPUT_BUS_MAKEUP_GAIN;
    this.telLayer1Sq += 0.0001 * (telSub * telSub - this.telLayer1Sq);
    return stabilized;
  }

  /**
   * Layer 3: In-Core Shifted-Poisson Micro-Events & Morning 55-160 Hz Cognitive Camouflage.
   * Uses independent noise source (never correlated with Layer 1) and zero main-thread allocations.
   */
  private stepLayer3MicroCamouflage(microMix: number, morph: number, outLR: Float32Array): void {
    if (microMix < 0.005) {
      outLR[0] = 0;
      outLR[1] = 0;
      return;
    }

    const isMorningCamo =
      morph >= 0.40 ||
      this.timelineEval.stage === 'ramp' ||
      this.timelineEval.stage === 'shield' ||
      this.timelineEval.stage === 'alarm';

    if (this.sampleCounter >= this.nextMicroSample) {
      const attackSec = isMorningCamo
        ? this.microRng.nextRange(0.21, 0.34) // >= 200 ms cognitive camouflage slow swell!
        : this.microRng.nextRange(0.24, 0.40);
      const decaySec = isMorningCamo
        ? this.microRng.nextRange(0.92, 1.55)
        : this.microRng.nextRange(0.85, 1.35);

      this.microAttackSamples = Math.max(16, Math.floor(attackSec * this.sr));
      this.microTotalSamples = this.microAttackSamples + Math.max(32, Math.floor(decaySec * this.sr));
      this.microPhase = 1;

      const centerHz = isMorningCamo
        ? this.microRng.nextRange(56, 152)
        : this.microRng.nextRange(155, 310);
      const q = isMorningCamo ? 1.55 : 1.35;
      this.microBpL.setBandpassNorm(centerHz, q, this.sr);
      this.microBpR.setBandpassNorm(centerHz * 1.03, q, this.sr);
      this.microPeakAmp = isMorningCamo ? 0.145 : 0.085;

      const panSpan = this.hardwareProfile === 'headphones' ? 0.45 : 0.16;
      const pan = isMorningCamo
        ? this.microRng.nextRange(-0.14, 0.14)
        : this.microRng.nextRange(-panSpan, panSpan);
      const theta = (pan + 1) * QUARTER_PI;
      this.microPanL = Math.cos(theta) * Math.SQRT2;
      this.microPanR = Math.sin(theta) * Math.SQRT2;

      const gapSec = isMorningCamo
        ? this.microRng.nextShiftedPoisson(2.4, 3.6)
        : this.microRng.nextShiftedPoisson(3.2, 4.4);
      this.nextMicroSample = this.sampleCounter + this.microTotalSamples + Math.floor(gapSec * this.sr);
    }

    if (this.microPhase > 0 && this.microPhase <= this.microTotalSamples) {
      let env: number;
      if (this.microPhase < this.microAttackSamples) {
        env = 0.5 * (1 - Math.cos((Math.PI * this.microPhase) / this.microAttackSamples));
      } else {
        const rem =
          (this.microPhase - this.microAttackSamples) /
          Math.max(1, this.microTotalSamples - this.microAttackSamples);
        env = 0.5 * (1 + Math.cos(Math.PI * rem));
      }
      this.microPhase++;

      const p = this.microCore.step();
      const src = this.microCore.brown * 0.62 + p * 0.38;
      const g = env * this.microPeakAmp * microMix;
      outLR[0] = this.microBpL.process(src) * g * this.microPanL;
      outLR[1] = this.microBpR.process(src + this.microCore.white * 0.08) * g * this.microPanR;
    } else {
      outLR[0] = 0;
      outLR[1] = 0;
    }
  }

  /**
   * Renders `frames` stereo audio samples into `outL` and `outR` with ZERO heap allocations!
   * Optional `extInL`/`extInR` mixes user-imported BYO local stem into the organic bed.
   */
  public renderBlock(
    outL: Float32Array,
    outR: Float32Array,
    frames: number,
    extInL?: Float32Array,
    extInR?: Float32Array
  ): void {
    const nFrames = Math.min(frames, outL.length, outR.length);
    const offlineFadeIn =
      this.offlineMode && this.offlineTotalFrames > 0
        ? Math.min(Math.floor(1.2 * this.sr), Math.floor(this.offlineTotalFrames * 0.12))
        : 0;
    const offlineFadeOut =
      this.offlineMode && this.offlineTotalFrames > 0
        ? Math.min(Math.floor(1.8 * this.sr), Math.floor(this.offlineTotalFrames * 0.15))
        : 0;

    for (let i = 0; i < nFrames; i++) {
      if ((this.ctrlCounter++ & (CTRL_STEP_FRAMES - 1)) === 0) {
        this.updateControlRate64(false);
      }

      const subMix = this.subBedSmoother.step() * this.subSceneScaleSmoother.step();
      const orgMix = this.organicBedSmoother.step();
      const microMix = this.microSmoother.step();
      const revMix = this.reverbSmoother.step();
      const morph = this.morphSmoother.step();
      const alarmBedDuck = this.alarmBedDuckSmoother.step();
      this.curtainSmoother.step();

      // Clear particle bus accumulators
      this.partMainLR[0] = 0;
      this.partMainLR[1] = 0;
      this.partFireLR[0] = 0;
      this.partFireLR[1] = 0;

      // 1. Layer 1: Forced-Mono <160 Hz Anti-Footstep Sub-Bed (exempt from curtain & macro dips)
      const layer1Mono = this.stepLayer1SubMono(subMix);

      // 2. Layer 2A: Dual-Slot Pod Scene Banks + Bottom-Up Spectral Morph
      let podExtL = 0;
      let podExtR = 0;
      let podSubMono = 0;

      const samePod =
        this.sleepBank.currentScene === this.shieldBank.currentScene &&
        !this.sleepBank.isCrossfading &&
        !this.shieldBank.isCrossfading;

      if (orgMix < 0.0005) {
        this.oldPathDormant = true;
        this.newPathDormant = true;
      } else if (samePod) {
        podSubMono = this.sleepBank.step(
          this.particlePool,
          orgMix,
          this.stereoWidth,
          this.modScratchA
        );
        podExtL = this.modScratchA[0];
        podExtR = this.modScratchA[1];
      } else {
        const gOld = this.morphGainOld;
        const gNew = this.morphGainNew;

        if (gOld > 0.0005) {
          if (this.oldPathDormant) {
            this.oldHpfL.reset();
            this.oldHpfR.reset();
            this.oldPathDormant = false;
          }
          podSubMono += this.sleepBank.step(
            this.particlePool,
            orgMix * gOld,
            this.stereoWidth,
            this.modScratchA
          );
          podExtL += this.oldHpfL.process(this.modScratchA[0]);
          podExtR += this.oldHpfR.process(this.modScratchA[1]);
        } else {
          this.oldPathDormant = true;
        }

        if (gNew > 0.0005) {
          if (this.newPathDormant) {
            this.newLpfL.reset();
            this.newLpfR.reset();
            this.newPathDormant = false;
          }
          podSubMono += this.shieldBank.step(
            this.particlePool,
            orgMix * gNew,
            this.stereoWidth,
            this.modScratchB
          );
          podExtL += this.newLpfL.process(this.modScratchB[0]);
          podExtR += this.newLpfR.process(this.modScratchB[1]);
        } else {
          this.newPathDormant = true;
        }
      }

      // 3. Layer 2B: 9-Track Pure-Code Nature Mix Bus (bitmask skips dormant tracks at 0 CPU!)
      this.modScratchB[0] = 0;
      this.modScratchB[1] = 0;
      let natSubMono = 0;
      const nMask = this.activeNatureMask;
      if ((nMask & 0x1f7) !== 0) {
        if (nMask & 1) natSubMono += this.stepNatureIdx(0, this.modScratchB);
        if (nMask & 2) natSubMono += this.stepNatureIdx(1, this.modScratchB);
        if (nMask & 4) natSubMono += this.stepNatureIdx(2, this.modScratchB);
        if (nMask & 16) natSubMono += this.stepNatureIdx(4, this.modScratchB);
        if (nMask & 32) natSubMono += this.stepNatureIdx(5, this.modScratchB);
        if (nMask & 64) natSubMono += this.stepNatureIdx(6, this.modScratchB);
        if (nMask & 128) natSubMono += this.stepNatureIdx(7, this.modScratchB);
        if (nMask & 256) natSubMono += this.stepNatureIdx(8, this.modScratchB);
      }

      const natExtL = this.modScratchB[0];
      const natExtR = this.modScratchB[1];

      // Step 64-slot Zero-GC SoA Particle Pool once per sample (zero Math.sin / Math.exp!)
      if (this.particlePool.activeCount > 0) {
        this.particlePool.stepSample(
          this.subCoreA.white,
          this.subCoreB.white,
          this.partMainLR,
          this.partFireLR
        );
      }

      // Process Farnell Campfire (indoor hearth + stove-door LPF + independent fastTanh sub-limiter)
      let fireIntL = 0;
      let fireIntR = 0;
      if ((nMask & 8) !== 0 || Math.abs(this.partFireLR[0]) + Math.abs(this.partFireLR[1]) > 1e-7) {
        const fireWeight = this.smNatArr[3].step();
        if (
          fireWeight >= 0.001 ||
          this.smNatArr[3].target >= 0.001 ||
          Math.abs(this.partFireLR[0]) + Math.abs(this.partFireLR[1]) > 1e-7
        ) {
          if (this.natDormantBits[3] !== 0) {
            this.natCampfire.reset();
            this.natDormantBits[3] = 0;
          }
          this.natCampfire.step(
            this.particlePool,
            this.partFireLR,
            fireWeight,
            this.stereoWidth,
            this.modScratchA
          );
          fireIntL = this.modScratchA[0];
          fireIntR = this.modScratchA[1];
        } else {
          this.natDormantBits[3] = 1;
        }
      }

      // 4. Physical Curtain / Shutter Acoustic Occlusion (11000 -> 1550 Hz LPF & -4.5 dB on exterior bus)
      // Strictly preserves Layer 1 <160 Hz anti-footstep sub-bed and indoor structural rumble!
      // Soft-shoulder clip on particle main bus protects <160 Hz sub-bed from high-kurtosis transient pumping.
      const safePartL = subBusSoftClip(this.partMainLR[0], 0.24, 0.38);
      const safePartR = subBusSoftClip(this.partMainLR[1], 0.24, 0.38);
      const rawExtL = podExtL + natExtL * orgMix + safePartL * orgMix;
      const rawExtR = podExtR + natExtR * orgMix + safePartR * orgMix;
      const bypassOcc = this.curtainSmoother.current < 0.0005 && this.curtainSmoother.target === 0;
      const occExtL = bypassOcc
        ? rawExtL
        : this.occLp2L.process(this.occLp1L.process(rawExtL)) * this.occGain;
      const occExtR = bypassOcc
        ? rawExtR
        : this.occLp2R.process(this.occLp1R.process(rawExtR)) * this.occGain;

      // Optional BYO external custom stem input
      const byoL = extInL && i < extInL.length ? extInL[i] * orgMix : 0;
      const byoR = extInR && i < extInR.length ? extInR[i] * orgMix : byoL;

      // 5. Layer 3: Shifted-Poisson Micro-Events & Morning 55-160 Hz Cognitive Camouflage
      this.stepLayer3MicroCamouflage(microMix, morph, this.modScratchA);
      const microL = this.modScratchA[0];
      const microR = this.modScratchA[1];

      // Optional Morning Pentatonic Wake Alarm
      this.wakeAlarm.step(this.alarmLR);

      // 6. Layer 4: Pure-JS 4-Channel Householder FDN Velvet Reverb (excludes <225 Hz sub-bed!)
      const revSendL = occExtL + fireIntL * orgMix + microL * 0.65 + byoL + this.alarmLR[0] * 0.9;
      const revSendR = occExtR + fireIntR * orgMix + microR * 0.65 + byoR + this.alarmLR[1] * 0.9;
      this.reverbFdn.step(revSendL, revSendR, this.reverbWetLR);

      // Sub-Exempt Dual-Bus Split (Red-Team F-01 fix):
      // Branch A: Forced-mono <195 Hz anti-footstep shield + indoor structural sub (gets warm sat + room PEQ, 0 pumping!)
      let subBus = layer1Mono + podSubMono + natSubMono * orgMix;
      if (this.satMix > 0.01) {
        const sSub = fastTanh(1.12 * subBus + 0.038 * subBus * subBus);
        this.dcL += this.dcAlpha * (sSub - this.dcL);
        if (Math.abs(this.dcL) < DENORMAL_EPS) this.dcL = 0;
        subBus = subBus * (1 - this.satMix) + (sSub - this.dcL) * this.satMix;
      }

      const cGain = this.curveGainSmoother.step() * OUTPUT_BUS_MAKEUP_GAIN;
      let subCalL = subBus * cGain;
      let subCalR = subCalL;

      // Optional Room Standing-Wave Sine Sweep (routed BEFORE 3-Band PEQ for room calibration)
      const swGain = this.sweepGainSmoother.step();
      if (swGain > 1e-5 || this.sweepActive) {
        const swEps = this.sweepEpsSmoother.step();
        const sNext = this.sweepSin + swEps * this.sweepCos;
        const cNext = this.sweepCos - swEps * sNext;
        this.sweepSin = sNext;
        this.sweepCos = cNext;
        const swSample = sNext * swGain;
        subCalL += swSample;
        subCalR += swSample;
      }

      // 8. 3-Band Standing-Wave Room PEQ (Cytomic ZDF-SVF Bell filters on low-frequency shield bus)
      for (let b = 0; b < 3; b++) {
        subCalL = this.peqSvfL[b].process(subCalL);
        subCalR = this.peqSvfR[b].process(subCalR);
      }

      // Branch B: Wideband natural soundscape stereo texture bus (ISO 226 HighShelf + independent soft ceiling)
      let texL = occExtL + fireIntL * orgMix + byoL + microL + this.reverbWetLR[0] * revMix;
      let texR = occExtR + fireIntR * orgMix + byoR + microR + this.reverbWetLR[1] * revMix;
      texL = subBusSoftClip(this.isoShelfL.process(texL * cGain), 0.48, 0.58);
      texR = subBusSoftClip(this.isoShelfR.process(texR * cGain), 0.48, 0.58);

      let mixL = subCalL + texL;
      let mixR = subCalR + texR;

      // Offline boundary click-free fade-in / fade-out envelope
      let edgeEnv = 1.0;
      if (offlineFadeIn > 0 && this.sampleCounter < offlineFadeIn) {
        edgeEnv = 0.5 * (1 - Math.cos((Math.PI * this.sampleCounter) / offlineFadeIn));
      } else if (
        offlineFadeOut > 0 &&
        this.sampleCounter > this.offlineTotalFrames - offlineFadeOut
      ) {
        const rem = Math.max(0, this.offlineTotalFrames - this.sampleCounter);
        edgeEnv = 0.5 * (1 - Math.cos((Math.PI * rem) / offlineFadeOut));
      }

      const masterVol = this.masterVolSmoother.step();
      const alarmVol = Math.max(0.55, masterVol);
      mixL = (mixL * alarmBedDuck * masterVol + this.alarmLR[0] * 2.15 * alarmVol) * edgeEnv;
      mixR = (mixR * alarmBedDuck * masterVol + this.alarmLR[1] * 2.15 * alarmVol) * edgeEnv;

      // 9. Post-Curve Anti-ErP Sub-Audible Keep-Alive Pulse (~ -38 dBFS @ 41.5/44.5 Hz, fixes MAJOR-5!)
      // Placed AFTER curveGain so -13 ~ -24 dB deep-sleep valley never drops below EU ErP standby gate!
      if (this.config.antiErpPulse && masterVol > 0.01 && edgeEnv > 0.1) {
        const s1 = this.erpSin1 + this.erpEps1 * this.erpCos1;
        const c1 = this.erpCos1 - this.erpEps1 * s1;
        this.erpSin1 = s1;
        this.erpCos1 = c1;

        const s2 = this.erpSin2 + this.erpEps2 * this.erpCos2;
        const c2 = this.erpCos2 - this.erpEps2 * s2;
        this.erpSin2 = s2;
        this.erpCos2 = c2;

        // Smooth 3.0s raised-cosine swell every 60.0s (imperceptible sub-audible breath)
        const modSec = (this.sampleCounter / this.sr) % 60.0;
        if (modSec < 3.0) {
          const erpEnv = 0.5 * (1 - Math.cos((TWO_PI * modSec) / 3.0));
          const pulse = (s1 * 0.65 + s2 * 0.35) * erpEnv * ANTI_ERP_AMP;
          mixL += pulse;
          mixR += pulse;
        }
      }

      // 10. Bypass Concrete Footstep Test Demo (unattenuated by curveGain/PEQ for true A/B comparison)
      const footstepSample = this.footstepDemo.step() * Math.max(0.25, masterVol);
      mixL += footstepSample;
      mixR += footstepSample;

      // 11. Final 5 ms Lookahead -1.0 dBTP True-Peak Soft-Knee Limiter (fixes MAJOR-3!)
      this.limiter.step(mixL, mixR, this.limOutLR);
      const finalL = this.limOutLR[0];
      const finalR = this.limOutLR[1];

      outL[i] = finalL;
      outR[i] = finalR;

      // Lightweight zero-allocation energy telemetry
      const monoOut = 0.5 * (finalL + finalR);
      const lowVal = Math.abs(this.telLpLow.process(monoOut));
      const midVal = Math.abs(this.telBpMid.process(monoOut));
      this.telLowEnv += 0.0005 * (lowVal - this.telLowEnv);
      this.telMidEnv += 0.0005 * (midVal - this.telMidEnv);
      const pk = Math.max(Math.abs(finalL), Math.abs(finalR));
      if (pk > this.telPeak) this.telPeak = pk;

      this.sampleCounter++;
    }
  }
}
