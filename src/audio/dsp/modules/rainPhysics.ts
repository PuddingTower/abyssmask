import {
  PARTICLE_BUS,
  PARTICLE_KIND,
  type SoaParticlePool,
  type SpawnParticleParams
} from '../particlePool';
import {
  clamp,
  CytomicSvf,
  DENORMAL_EPS,
  FastRng,
  fastTanh,
  type MacroWeatherState,
  OuDrift,
  PinkBrownCore
} from '../primitives';

export const RAIN_VARIANT = {
  TENT: 0,
  WINDOW: 1,
  FOREST: 2
} as const;

export type RainVariant = (typeof RAIN_VARIANT)[keyof typeof RAIN_VARIANT];

// Circular membrane normalized modal ratios (Bessel J_mn zeros: 2.4048, 3.8317, 5.1356)
const MEMBRANE_RATIO_11 = 1.593;
const MEMBRANE_RATIO_21 = 2.135;

const MICRO_SLOTS = 8;
const MICRO_BINS = 16;
const INV_255 = 1 / 255;

/**
 * Static 1 KiB exponential quantile LUT: -ln(1 - (i + 0.5) / 256), mean === 1.000.
 * Eliminates Math.log completely from 48 kHz Poisson shot-noise inter-arrival sampling.
 */
const POISSON_EXP_LUT = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  POISSON_EXP_LUT[i] = -Math.log(1 - (i + 0.5) / 256);
}

/** Zero-Math.log exponential unit variate from 32-bit PRNG integer. */
function sampleExpUnit(rng: FastRng): number {
  const u = rng.nextU32();
  const base = POISSON_EXP_LUT[u & 255];
  const jitter = 0.88 + 0.24 * (((u >>> 8) & 255) * INV_255);
  return base * jitter;
}

/**
 * Zero-trig algebraic equal-power stereo pan law on pan in [-1, 1]:
 * panL^2 + panR^2 in [0.996, 1.013] (< 0.06 dB error), 0 Math.sin/cos/sqrt.
 */
function evalFastEqualPowerL(pan: number): number {
  const x = 0.5 * (1 - pan);
  return x * (1.555 - 0.555 * x * x);
}

function evalFastEqualPowerR(pan: number): number {
  const x = 0.5 * (1 + pan);
  return x * (1.555 - 0.555 * x * x);
}

/**
 * Multi-Scale Poisson Shot-Noise + Dual-Layer Hydrodynamic Contact/Body Rain Synthesizer
 * calibrated against real-world field recordings (Bilibili "自然音乐" forest, eave & car-window rain):
 * 1. Wideband natural-slope diffuse rain mist curtain (silky air up to 4.5-5.5 kHz, zero 1.2 kHz mud).
 * 2. In-loop 8-slot Zero-GC SoA Poisson Shot-Noise Micro-Patter Bank (150-380 impacts/sec,
 *    0 SoaParticlePool slots used, restores natural Kurtosis(HP) 5.5-18 & crisp wet micro-patter).
 * 3. Synchronous Dual-Layer Foreground Drops: every structural modal resonance in SoaParticlePool
 *    is paired with an exact-pan broadband hydrodynamic surface contact slap (1.1-4.6 kHz, 0.7-2.0 ms),
 *    strictly ZERO underwater Minnaert sine bubbles, with smooth cubic sleep-protection softening.
 */
export class RainPhysicsModule {
  private readonly variant: RainVariant;
  private readonly sr: number;
  private readonly rng: FastRng;
  private readonly bedL: PinkBrownCore;
  private readonly bedR: PinkBrownCore;
  private readonly localSwell: OuDrift;
  private readonly squallSlowOu: OuDrift;
  private readonly squallFastOu: OuDrift;

  // Diffuse curtain spectral shaping (single smooth air LPF + presence formant + mud-clearing HPF)
  private readonly hpfL = new CytomicSvf();
  private readonly hpfR = new CytomicSvf();
  private readonly formantL = new CytomicSvf();
  private readonly formantR = new CytomicSvf();
  private readonly airLpfL = new CytomicSvf();
  private readonly airLpfR = new CytomicSvf();

  // Coupled enclosure structural resonators excited directly by in-loop micro-impacts
  private readonly enclosureLowL = new CytomicSvf();
  private readonly enclosureLowR = new CytomicSvf();
  private readonly enclosureMidL = new CytomicSvf();
  private readonly enclosureMidR = new CytomicSvf();
  private encPulseL = 0;
  private encPulseR = 0;

  // 16 precomputed material splash resonator bins (updated at control rate; 0 trig/exp in step())
  private readonly binSvfG = new Float32Array(MICRO_BINS);
  private readonly binSvfA1 = new Float32Array(MICRO_BINS);
  private readonly binSvfNorm = new Float32Array(MICRO_BINS);
  private readonly binDecayMult = new Float32Array(MICRO_BINS);
  private readonly binLpAlpha = new Float32Array(MICRO_BINS);

  // 8-slot Zero-GC internal SoA Micro-Patter & Contact-Transient Voice Bank
  private microActiveCount = 0;
  private readonly microActiveIdx = new Uint8Array(MICRO_SLOTS);
  private readonly microFreeStack = new Uint8Array(MICRO_SLOTS);
  private microFreeTop = MICRO_SLOTS;

  private readonly mAmp = new Float32Array(MICRO_SLOTS);
  private readonly mEnv = new Float32Array(MICRO_SLOTS);
  private readonly mAtkState = new Float32Array(MICRO_SLOTS);
  private readonly mDecay = new Float32Array(MICRO_SLOTS);
  private readonly mExcEnv = new Float32Array(MICRO_SLOTS);
  private readonly mLpState = new Float32Array(MICRO_SLOTS);
  private readonly mLpAlpha = new Float32Array(MICRO_SLOTS);
  private readonly mSvfG = new Float32Array(MICRO_SLOTS);
  private readonly mSvfA1 = new Float32Array(MICRO_SLOTS);
  private readonly mSvfNorm = new Float32Array(MICRO_SLOTS);
  private readonly mIc1 = new Float32Array(MICRO_SLOTS);
  private readonly mIc2 = new Float32Array(MICRO_SLOTS);
  private readonly mPanL = new Float32Array(MICRO_SLOTS);
  private readonly mPanR = new Float32Array(MICRO_SLOTS);

  private readonly microAtkAlpha: number;
  private readonly microExcDecay: number;

  // Pre-allocated descriptor for SoaParticlePool.spawn (0 object literals allocated in hot loop)
  private readonly spawnDesc: SpawnParticleParams;

  // Fast in-loop gust turbulence envelope for WINDOW intermittent rain-sheet knocking
  private gustFastLP = 0;
  private readonly gustFastAlpha: number;

  private microCountdownSamples = 96;
  private dropCountdownSamples = 600;
  private dripCountdownSamples = 18000;

  private diffuseEnv = 0.78;
  private activeDensityMult = 1.0;
  private squallRateMod = 1.0;
  private deepSmooth = 0;
  private contactSoftGain = 1.0;
  private lastAppliedDeep = -1;

  // Calibrated Mid/Side bed weights for realistic stereo coherence (ICC_Mid)
  private bedMidGain = 0.775;
  private bedSideGain = 0.632;

  constructor(variant: RainVariant, sr = 48000, seed = 0x5241494e) {
    this.variant = variant;
    this.sr = Math.max(8000, sr);
    const vSeed = (seed ^ (variant * 0x19e3779b)) >>> 0;
    this.rng = new FastRng(vSeed);
    this.bedL = new PinkBrownCore(vSeed ^ 0x13579bdf);
    this.bedR = new PinkBrownCore(vSeed ^ 0x2468ace0);
    this.localSwell = new OuDrift(vSeed ^ 0x55aa33cc, 0, 12.4, 0.34, -1, 1);
    this.squallSlowOu = new OuDrift(vSeed ^ 0x6c8e9cf5, 0, 1.35, 0.58, -1, 1);
    this.squallFastOu = new OuDrift(vSeed ^ 0x3b9a71d3, 0, 0.26, 0.65, -1, 1);

    this.microAtkAlpha = 1 - Math.exp(-1 / Math.max(1.5, 0.00024 * this.sr));
    this.microExcDecay = Math.exp(-1 / Math.max(3.0, 0.00068 * this.sr));
    this.gustFastAlpha = 1 - Math.exp((-2 * Math.PI * 3.4) / this.sr);

    this.spawnDesc = {
      kind: PARTICLE_KIND.CANVAS_MODAL,
      freqHz: 220,
      q: 1.8,
      chirpHzPerSec: 0,
      amp: 0.05,
      attackSec: 0.00045,
      decayTauSec: 0.018,
      toneMix: 0,
      excDecaySec: 0.0028,
      noiseLpAlpha: 0.34,
      impulseKick: 0.3,
      pan: 0,
      busId: PARTICLE_BUS.MAIN,
      sr: this.sr,
      sleepSensitive: false
    };

    this.clearMicroPool();
    this.configureStaticFilters();
    this.rebuildDynamicTables(0);

    this.microCountdownSamples = Math.max(8, Math.floor(this.sr * 0.004));
    this.dropCountdownSamples = Math.floor(this.sr * 0.024);
    this.dripCountdownSamples = Math.floor(this.sr * 0.42);
  }

  private clearMicroPool(): void {
    this.microActiveCount = 0;
    this.microFreeTop = MICRO_SLOTS;
    for (let i = 0; i < MICRO_SLOTS; i++) {
      this.microFreeStack[i] = MICRO_SLOTS - 1 - i;
    }
    this.mEnv.fill(0);
    this.mAtkState.fill(0);
    this.mExcEnv.fill(0);
    this.mLpState.fill(0);
    this.mIc1.fill(0);
    this.mIc2.fill(0);
    this.encPulseL = 0;
    this.encPulseR = 0;
  }

  private configureStaticFilters(): void {
    const sr = this.sr;
    if (this.variant === RAIN_VARIANT.FOREST) {
      // Broadleaf forest dipole radiation rolloff <240 Hz + lush mid-canopy presence
      this.hpfL.setHighpass(235, 0.66, sr);
      this.hpfR.setHighpass(246, 0.66, sr);
      this.formantL.setBell(1480, 0.78, 2.2, sr);
      this.formantR.setBell(1560, 0.78, 2.2, sr);
      this.enclosureLowL.setBandpassNorm(340, 0.95, sr);
      this.enclosureLowR.setBandpassNorm(358, 0.95, sr);
      this.enclosureMidL.setBandpassNorm(780, 0.9, sr);
      this.enclosureMidR.setBandpassNorm(815, 0.9, sr);
      // Target ICC_Mid ~ 0.22 (matches natural forest field recording)
      this.bedMidGain = Math.sqrt(0.61);
      this.bedSideGain = Math.sqrt(0.39);
    } else if (this.variant === RAIN_VARIANT.TENT) {
      // Taut waterproof ripstop outer fly + warm interior tent membrane
      this.hpfL.setHighpass(158, 0.67, sr);
      this.hpfR.setHighpass(166, 0.67, sr);
      this.formantL.setBell(1680, 0.85, 2.0, sr);
      this.formantR.setBell(1760, 0.85, 2.0, sr);
      this.enclosureLowL.setBandpassNorm(168, 1.25, sr);
      this.enclosureLowR.setBandpassNorm(177, 1.25, sr);
      this.enclosureMidL.setBandpassNorm(315, 1.1, sr);
      this.enclosureMidR.setBandpassNorm(332, 1.1, sr);
      // Target ICC_Mid ~ 0.19
      this.bedMidGain = Math.sqrt(0.59);
      this.bedSideGain = Math.sqrt(0.41);
    } else {
      // Car / sleeper cabin laminated window: exterior hiss muffled by glass + interior cabin cavity
      this.hpfL.setHighpass(122, 0.68, sr);
      this.hpfR.setHighpass(128, 0.68, sr);
      this.formantL.setBell(242, 1.05, 3.2, sr);
      this.formantR.setBell(256, 1.05, 3.2, sr);
      this.enclosureLowL.setBandpassNorm(224, 1.42, sr);
      this.enclosureLowR.setBandpassNorm(238, 1.42, sr);
      this.enclosureMidL.setBandpassNorm(560, 1.32, sr);
      this.enclosureMidR.setBandpassNorm(592, 1.32, sr);
      // Target ICC_Mid ~ 0.72 (cohesive enclosed cabin, matches car-window field recording)
      this.bedMidGain = Math.sqrt(0.86);
      this.bedSideGain = Math.sqrt(0.14);
    }
  }

  /**
   * Recomputes air-absorption LPF and 16-bin shot-noise resonator table at control rate
   * whenever smoothstep(deepSoftFactor) moves by > 1.2%. Zero trig/exp in audio hot loop.
   */
  private rebuildDynamicTables(dSmooth: number): void {
    this.lastAppliedDeep = dSmooth;
    const sr = this.sr;

    let airHz: number;
    let fMin: number;
    let fMax: number;
    let qMin: number;
    let qMax: number;
    let tauMax: number;
    let tauMin: number;

    if (this.variant === RAIN_VARIANT.FOREST) {
      // Calibrated to Bilibili "自然音乐" BV1Vg4y157LF (Cent ~1858 Hz, R95 ~5490 Hz, Kurt ~6.8)
      airHz = 4750 - 1850 * dSmooth;
      fMin = 780 - 140 * dSmooth;
      fMax = 4850 - 1950 * dSmooth;
      qMin = 1.18;
      qMax = 1.62;
      tauMax = 0.0021;
      tauMin = 0.00072;
    } else if (this.variant === RAIN_VARIANT.TENT) {
      // Warm taut canvas + eave shelter (Cent ~1650 Hz, R95 ~4900 Hz, Kurt ~6-9)
      airHz = 4450 - 1750 * dSmooth;
      fMin = 840 - 160 * dSmooth;
      fMax = 4400 - 1750 * dSmooth;
      qMin = 1.28;
      qMax = 1.76;
      tauMax = 0.0019;
      tauMin = 0.00066;
    } else {
      // Calibrated to Bilibili "自然音乐" BV12X4y1H7LC car-window rain (Cent ~805 Hz, R95 ~2648 Hz, Kurt ~16)
      airHz = 2150 - 700 * dSmooth;
      fMin = 840 - 150 * dSmooth;
      fMax = 3350 - 1150 * dSmooth;
      qMin = 1.46;
      qMax = 2.02;
      tauMax = 0.0024;
      tauMin = 0.00084;
    }

    this.airLpfL.setLowpass(airHz * 0.985, 0.67, sr);
    this.airLpfR.setLowpass(airHz * 1.015, 0.67, sr);

    const logRatio = Math.log(fMax / fMin);
    for (let b = 0; b < MICRO_BINS; b++) {
      const frac = b / (MICRO_BINS - 1);
      const fc = clamp(fMin * Math.exp(logRatio * frac), 120, sr * 0.41);
      const q = qMin + (qMax - qMin) * frac;
      const k = 1 / q;
      const g = Math.tan((Math.PI * fc) / sr);
      const lpA = clamp(0.30 + 0.54 * frac, 0.18, 0.88);
      const lpComp = 1 / Math.sqrt(lpA / (2 - lpA));
      const tau = tauMax + (tauMin - tauMax) * frac;

      this.binSvfG[b] = g;
      this.binSvfA1[b] = 1 / (1 + g * (g + k));
      this.binSvfNorm[b] = Math.sqrt(k) * 1.56 * Math.min(2.4, lpComp * 0.8);
      this.binDecayMult[b] = Math.exp(-1 / Math.max(4.0, tau * sr));
      this.binLpAlpha[b] = lpA;
    }
  }

  public reset(): void {
    this.hpfL.reset();
    this.hpfR.reset();
    this.formantL.reset();
    this.formantR.reset();
    this.airLpfL.reset();
    this.airLpfR.reset();
    this.enclosureLowL.reset();
    this.enclosureLowR.reset();
    this.enclosureMidL.reset();
    this.enclosureMidR.reset();
    this.gustFastLP = 0;
    this.clearMicroPool();
  }

  public updateControl(
    dtSec: number,
    macro: MacroWeatherState,
    deepSleepFactor01: number
  ): void {
    const swell = this.localSwell.step(dtSec);
    const sqSlow = this.squallSlowOu.step(dtSec);
    const sqFast = this.squallFastOu.step(dtSec);

    const d = clamp(deepSleepFactor01, 0, 1);
    const dSmooth = d * d * (3 - 2 * d);
    this.deepSmooth = dSmooth;
    this.contactSoftGain = 1 - 0.44 * dSmooth;

    if (Math.abs(dSmooth - this.lastAppliedDeep) > 0.012) {
      this.rebuildDynamicTables(dSmooth);
    }

    const density = macro.rainDensityMult * (1 + 0.24 * swell) * (1 - 0.22 * dSmooth);
    this.activeDensityMult = clamp(density, 0.34, 1.75);

    if (this.variant === RAIN_VARIANT.WINDOW) {
      const wave = clamp(
        0.52 + 0.36 * sqSlow + 0.28 * sqFast + 0.22 * (macro.gust01 - 0.5),
        0.06,
        1.35
      );
      const depth = 1 - 0.44 * dSmooth;
      this.squallRateMod = clamp(0.24 + depth * 2.35 * wave * wave, 0.22, 3.10);
      this.diffuseEnv = clamp(0.60 + 0.24 * macro.gust01 + 0.12 * swell, 0.44, 1.0);
    } else {
      const breeze = 1 + (0.16 * sqSlow + 0.10 * sqFast) * (1 - 0.35 * dSmooth);
      this.squallRateMod = clamp(breeze, 0.72, 1.34);
      this.diffuseEnv = clamp(0.68 + 0.24 * macro.gust01 + 0.10 * swell, 0.48, 1.08);
    }
  }

  private triggerMicroImpact(binIdx: number, amp: number, pan: number, kickSign: number): void {
    if (amp <= 4e-5) return;

    let slot: number;
    if (this.microFreeTop > 0) {
      slot = this.microFreeStack[--this.microFreeTop];
      this.microActiveIdx[this.microActiveCount++] = slot;
    } else {
      let bestIdx = 0;
      let minAmp = 1e9;
      for (let i = 0; i < this.microActiveCount; i++) {
        const s = this.microActiveIdx[i];
        const cur = this.mEnv[s] * this.mAmp[s];
        if (cur < minAmp) {
          minAmp = cur;
          bestIdx = i;
        }
      }
      slot = this.microActiveIdx[bestIdx];
    }

    const b = binIdx < 0 ? 0 : binIdx >= MICRO_BINS ? MICRO_BINS - 1 : binIdx;
    this.mAmp[slot] = amp;
    this.mEnv[slot] = 1.0;
    this.mAtkState[slot] = 0;
    this.mDecay[slot] = this.binDecayMult[b];
    this.mExcEnv[slot] = 1.0;
    this.mLpAlpha[slot] = this.binLpAlpha[b];
    this.mLpState[slot] = kickSign * 0.28;
    this.mSvfG[slot] = this.binSvfG[b];
    this.mSvfA1[slot] = this.binSvfA1[b];
    this.mSvfNorm[slot] = this.binSvfNorm[b];
    this.mIc1[slot] = kickSign * 0.38;
    this.mIc2[slot] = 0;
    this.mPanL[slot] = evalFastEqualPowerL(pan);
    this.mPanR[slot] = evalFastEqualPowerR(pan);
  }

  private spawnShotMicroDroplet(weight: number): void {
    const rng = this.rng;
    const u = rng.next01();
    const size01 = u * u * (0.82 + 0.18 * u);
    const kickSign = (rng.nextU32() & 1) === 0 ? 1 : -1;

    if (this.variant === RAIN_VARIANT.FOREST) {
      const pan = rng.nextRange(-0.84, 0.84);
      const bin = ((1 - 0.72 * size01) * 15 + rng.nextRange(-1.8, 1.8)) | 0;
      // Distinct wet leaf micro-pat impulse (raises Kurt(HP) to ~6-8 like real forest rain)
      const amp = (0.032 + 0.088 * size01) * weight * this.contactSoftGain;
      this.triggerMicroImpact(bin, amp, pan, kickSign);
      if (size01 > 0.36) {
        const bodyImp = 0.034 * size01 * weight * kickSign;
        this.encPulseL += bodyImp * evalFastEqualPowerL(pan * 0.8);
        this.encPulseR += bodyImp * evalFastEqualPowerR(pan * 0.8);
      }
    } else if (this.variant === RAIN_VARIANT.TENT) {
      const pan = rng.nextRange(-0.85, 0.85);
      const bin = ((1 - 0.68 * size01) * 15 + rng.nextRange(-1.6, 1.6)) | 0;
      const amp = (0.030 + 0.082 * size01) * weight * this.contactSoftGain;
      this.triggerMicroImpact(bin, amp, pan, kickSign);
      const membImp = (0.022 + 0.048 * size01) * weight * kickSign;
      this.encPulseL += membImp * evalFastEqualPowerL(pan * 0.72);
      this.encPulseR += membImp * evalFastEqualPowerR(pan * 0.72);
    } else {
    if (this.variant === RAIN_VARIANT.WINDOW) {
      const pan = rng.nextRange(-0.44, 0.44);
      const bin = ((1 - 0.65 * size01) * 15 + rng.nextRange(-1.5, 1.5)) | 0;
      const amp = (0.068 + 0.175 * size01) * weight * this.contactSoftGain;
      this.triggerMicroImpact(bin, amp, pan, kickSign);
      const cabImp = (0.064 + 0.172 * size01) * weight * kickSign;
      this.encPulseL += cabImp * evalFastEqualPowerL(pan * 0.55);
      this.encPulseR += cabImp * evalFastEqualPowerR(pan * 0.55);
    }
    }
  }

  private spawnForegroundDrop(pool: SoaParticlePool, weight: number): void {
    const rng = this.rng;
    const u = rng.next01();
    const cappedU = u * (1 - 0.22 * this.deepSmooth);
    const dropSize01 = cappedU * cappedU * (0.85 + 0.15 * cappedU);
    const kineticGain = (0.36 + 0.64 * dropSize01) * weight;
    const kickSign = (rng.nextU32() & 1) === 0 ? 1 : -1;
    const d = this.spawnDesc;
    d.sr = this.sr;
    d.busId = PARTICLE_BUS.MAIN;
    d.toneMix = 0;
    d.chirpHzPerSec = 0;
    const sleepAtkStretch = 0.00042 + 0.0014 * this.deepSmooth;

    if (this.variant === RAIN_VARIANT.TENT) {
      const pan = rng.nextRange(-0.80, 0.80);
      const u1 = rng.next01();
      const u2 = rng.next01();
      const r01 = u1 > u2 ? u1 : u2;
      const baseHz = clamp(198 - 82 * dropSize01 + rng.nextRange(-10, 12), 112, 204);

      const w01 = 1 - 0.60 * r01 * r01;
      const w11 = 4 * r01 * (1 - 0.72 * r01) * 0.84;
      const w21 = r01 * r01 * 0.64;

      const contactBin = 9 + (((1 - dropSize01) * 5) | 0);
      this.triggerMicroImpact(
        contactBin,
        0.095 * kineticGain * this.contactSoftGain,
        pan,
        kickSign
      );

      d.kind = PARTICLE_KIND.CANVAS_MODAL;
      d.freqHz = baseHz;
      d.q = 1.95 + 0.45 * (1 - dropSize01);
      d.amp = 0.205 * kineticGain * w01;
      d.attackSec = sleepAtkStretch;
      d.decayTauSec = 0.025 + 0.013 * dropSize01;
      d.excDecaySec = 0.0030;
      d.noiseLpAlpha = 0.36 - 0.12 * this.deepSmooth;
      d.impulseKick = 0.34 * w01;
      d.pan = pan;
      d.sleepSensitive = false;
      pool.spawn(d);

      const highWeight = w11 > w21 ? w11 : w21;
      if (highWeight > 0.20) {
        d.freqHz = clamp(
          baseHz * (r01 > 0.58 ? MEMBRANE_RATIO_21 : MEMBRANE_RATIO_11),
          215,
          445
        );
        d.q = 1.60;
        d.amp = 0.120 * kineticGain * highWeight;
        d.attackSec = sleepAtkStretch;
        d.decayTauSec = 0.015 + 0.007 * dropSize01;
        d.excDecaySec = 0.0025;
        d.noiseLpAlpha = 0.44 - 0.14 * this.deepSmooth;
        d.impulseKick = 0.26 * highWeight;
        pool.spawn(d);
      }
    } else if (this.variant === RAIN_VARIANT.WINDOW) {
      const pan = rng.nextRange(-0.44, 0.44);
      const glassBin = 8 + (((1 - dropSize01) * 6) | 0);
      this.triggerMicroImpact(
        glassBin,
        0.215 * kineticGain * this.contactSoftGain,
        pan,
        kickSign
      );

      d.kind = PARTICLE_KIND.GLASS_WOOD_TAP;
      d.freqHz = clamp(1480 - 760 * dropSize01 + rng.nextRange(-65, 65), 680, 1480);
      d.q = 1.75 + rng.nextRange(0, 0.45);
      d.amp = 0.255 * kineticGain * (1 - 0.32 * this.deepSmooth);
      d.attackSec = sleepAtkStretch;
      d.decayTauSec = 0.0085 + 0.0045 * dropSize01;
      d.excDecaySec = 0.0022;
      d.noiseLpAlpha = 0.54 - 0.20 * this.deepSmooth;
      d.impulseKick = 0.40;
      d.pan = pan;
      d.sleepSensitive = dropSize01 > 0.65;
      pool.spawn(d);

      if (dropSize01 > 0.10 || rng.next01() < 0.72) {
        d.freqHz = clamp(350 - 165 * dropSize01 + rng.nextRange(-15, 15), 175, 355);
        d.q = 1.65;
        d.amp = 0.240 * kineticGain;
        d.attackSec = sleepAtkStretch;
        d.decayTauSec = 0.018 + 0.008 * dropSize01;
        d.excDecaySec = 0.0032;
        d.noiseLpAlpha = 0.32;
        d.impulseKick = 0.32;
        d.pan = pan * 0.65;
        d.sleepSensitive = false;
        pool.spawn(d);
      }
    } else {
      // FOREST: Wet broadleaf slap (1.4-4.2 kHz contact + 340-1120 Hz leaf flex)
      const pan = rng.nextRange(-0.82, 0.82);
      const isHeavyLeaf = dropSize01 > 0.64;
      const leafContactBin = isHeavyLeaf ? 7 : 10 + (((1 - dropSize01) * 5) | 0);
      this.triggerMicroImpact(
        leafContactBin,
        (isHeavyLeaf ? 0.115 : 0.095) * kineticGain * this.contactSoftGain,
        pan,
        kickSign
      );

      d.kind = PARTICLE_KIND.FOLIAGE_DROP;
      d.freqHz = isHeavyLeaf
        ? rng.nextRange(285, 480)
        : clamp(1140 - 680 * dropSize01 + rng.nextRange(-50, 50), 360, 1140);
      d.q = isHeavyLeaf ? 1.62 : 1.30 + 0.34 * (1 - dropSize01);
      d.amp = (isHeavyLeaf ? 0.132 : 0.112) * kineticGain;
      d.attackSec = sleepAtkStretch;
      d.decayTauSec = 0.012 + 0.008 * dropSize01;
      d.excDecaySec = 0.0028;
      d.noiseLpAlpha = 0.46 - 0.16 * this.deepSmooth;
      d.impulseKick = 0.32;
      d.pan = pan;
      d.sleepSensitive = isHeavyLeaf;
      pool.spawn(d);
    }
  }

  private spawnHeavyDripAccent(pool: SoaParticlePool, weight: number): void {
    const rng = this.rng;
    const isTent = this.variant === RAIN_VARIANT.TENT;
    const pan = rng.nextRange(-0.74, 0.74);
    const soft = 1 - 0.38 * this.deepSmooth;
    const kickSign = (rng.nextU32() & 1) === 0 ? 1 : -1;

    this.triggerMicroImpact(isTent ? 6 : 8, 0.088 * weight * this.contactSoftGain, pan, kickSign);

    const d = this.spawnDesc;
    d.sr = this.sr;
    d.busId = PARTICLE_BUS.MAIN;
    d.kind = isTent ? PARTICLE_KIND.CANVAS_MODAL : PARTICLE_KIND.FOLIAGE_DROP;
    d.freqHz = isTent ? rng.nextRange(165, 310) : rng.nextRange(235, 440);
    d.q = isTent ? 1.62 : 1.50;
    d.chirpHzPerSec = 0;
    d.amp = (isTent ? 0.115 : 0.110) * weight * soft;
    d.attackSec = 0.00055 + 0.0014 * this.deepSmooth;
    d.decayTauSec = isTent ? 0.024 : 0.021;
    d.toneMix = 0;
    d.excDecaySec = 0.0034;
    d.noiseLpAlpha = 0.32;
    d.impulseKick = 0.28;
    d.pan = pan;
    d.sleepSensitive = true;
    pool.spawn(d);
  }

  public step(
    pool: SoaParticlePool,
    weight: number,
    stereoWidth: number,
    outLR: Float32Array
  ): void {
    if (weight < 0.001) {
      outLR[0] = 0;
      outLR[1] = 0;
      return;
    }

    const pL = this.bedL.step();
    const pR = this.bedR.step();
    const wL = this.bedL.white;
    const wR = this.bedR.white;

    this.gustFastLP += this.gustFastAlpha * (wL * 1.4 - this.gustFastLP);
    const fastBurst =
      this.variant === RAIN_VARIANT.WINDOW
        ? clamp(1.0 + 0.85 * this.gustFastLP, 0.28, 2.25)
        : clamp(1.0 + 0.25 * this.gustFastLP, 0.75, 1.30);

    // 1. Mid-Field Shot-Noise Micro-Patter Poisson Trigger (0 Math.log, 0 particlePool slots)
    if (--this.microCountdownSamples <= 0) {
      this.spawnShotMicroDroplet(weight);
      const baseShotRateHz =
        this.variant === RAIN_VARIANT.FOREST
          ? 245.0
          : this.variant === RAIN_VARIANT.TENT
            ? 195.0
            : 56.0;
      const effShotRate = clamp(
        baseShotRateHz * this.activeDensityMult * this.squallRateMod * fastBurst,
        8.0,
        540.0
      );
      const dt = (0.14 + 0.86 * sampleExpUnit(this.rng)) / effShotRate;
      this.microCountdownSamples = Math.max(4, (dt * this.sr) | 0);
    }

    // 2. Near-Field Foreground Dual-Layer Drop Trigger
    if (--this.dropCountdownSamples <= 0) {
      this.spawnForegroundDrop(pool, weight);
      const baseFgRateHz =
        this.variant === RAIN_VARIANT.FOREST
          ? 24.0
          : this.variant === RAIN_VARIANT.TENT
            ? 20.5
            : 21.0;
      const fgMod =
        this.variant === RAIN_VARIANT.WINDOW ? this.squallRateMod * fastBurst : this.squallRateMod;
      const rate = clamp(baseFgRateHz * this.activeDensityMult * fgMod, 3.0, 95.0);
      const dt = (0.20 + 0.80 * sampleExpUnit(this.rng)) / rate;
      this.dropCountdownSamples = Math.max(16, (dt * this.sr) | 0);
    }

    // 3. Rare Eave / Canopy Heavy Drip Accent
    if (this.variant !== RAIN_VARIANT.WINDOW && --this.dripCountdownSamples <= 0) {
      this.spawnHeavyDripAccent(pool, weight);
      const dripRate =
        (this.variant === RAIN_VARIANT.TENT ? 1.25 : 2.10) *
        this.activeDensityMult *
        (1 - 0.30 * this.deepSmooth);
      const dt = 0.18 + sampleExpUnit(this.rng) / Math.max(0.35, dripRate);
      this.dripCountdownSamples = Math.max(64, (dt * this.sr) | 0);
    }

    // 4. Advance Active 8-Slot Internal Micro-Patter Voices
    let patterL = 0;
    let patterR = 0;
    let idx = 0;
    while (idx < this.microActiveCount) {
      const s = this.microActiveIdx[idx];
      const env = this.mEnv[s] * this.mDecay[s];
      const peakAmp = this.mAmp[s];
      const eAmp = env * peakAmp;

      if (eAmp < 3.5e-5) {
        this.mEnv[s] = 0;
        this.mExcEnv[s] = 0;
        this.mLpState[s] = 0;
        this.mIc1[s] = 0;
        this.mIc2[s] = 0;
        this.microFreeStack[this.microFreeTop++] = s;
        this.microActiveCount--;
        this.microActiveIdx[idx] = this.microActiveIdx[this.microActiveCount];
        continue;
      }
      this.mEnv[s] = env;

      const atk = this.mAtkState[s] + this.microAtkAlpha * (1.0 - this.mAtkState[s]);
      this.mAtkState[s] = atk;

      let eExc = this.mExcEnv[s] * this.microExcDecay;
      if (eExc < DENORMAL_EPS) eExc = 0;
      this.mExcEnv[s] = eExc;

      const noiseIn = (s & 1) === 0 ? wL : wR;
      let lp = this.mLpState[s] + this.mLpAlpha[s] * (noiseIn - this.mLpState[s]);
      if (lp > -DENORMAL_EPS && lp < DENORMAL_EPS) lp = 0;
      this.mLpState[s] = lp;

      const exc = lp * eExc;
      const g = this.mSvfG[s];
      const a1 = this.mSvfA1[s];
      const ic1 = this.mIc1[s];
      const ic2 = this.mIc2[s];

      const v3 = exc - ic2;
      const v1 = a1 * (ic1 + g * v3);
      const v2 = ic2 + g * v1;

      const n1 = 2 * v1 - ic1;
      const n2 = 2 * v2 - ic2;
      this.mIc1[s] = n1 > -DENORMAL_EPS && n1 < DENORMAL_EPS ? 0 : n1;
      this.mIc2[s] = n2 > -DENORMAL_EPS && n2 < DENORMAL_EPS ? 0 : n2;

      const sample = v1 * this.mSvfNorm[s] * eAmp * atk;
      patterL += sample * this.mPanL[s];
      patterR += sample * this.mPanR[s];
      idx++;
    }

    // 5. Coupled Structural Enclosure Resonance (cabin glass/frame thump or tent membrane breath)
    const inPulseL = this.encPulseL;
    const inPulseR = this.encPulseR;
    this.encPulseL = 0;
    this.encPulseR = 0;
    const encL =
      this.enclosureLowL.process(inPulseL) * 1.15 + this.enclosureMidL.process(inPulseL) * 0.85;
    const encR =
      this.enclosureLowR.process(inPulseR) * 1.15 + this.enclosureMidR.process(inPulseR) * 0.85;

    // 6. Wideband Silky Rain Mist Curtain (calibrated natural air slope)
    const whiteLift = 1 - 0.50 * this.deepSmooth;
    let srcL: number;
    let srcR: number;
    let curtainGain: number;

    if (this.variant === RAIN_VARIANT.FOREST) {
      srcL = pL * 0.78 + wL * 0.105 * whiteLift + this.bedL.brown * 0.03;
      srcR = pR * 0.78 + wR * 0.105 * whiteLift + this.bedR.brown * 0.03;
      curtainGain = 0.168;
    } else if (this.variant === RAIN_VARIANT.TENT) {
      srcL = pL * 0.80 + wL * 0.092 * whiteLift + this.bedL.brown * 0.055;
      srcR = pR * 0.80 + wR * 0.092 * whiteLift + this.bedR.brown * 0.055;
      curtainGain = 0.176;
    } else {
      srcL = pL * 0.72 + this.bedL.brown * 0.18;
      srcR = pR * 0.72 + this.bedR.brown * 0.18;
      curtainGain = 0.102;
    }

    const bedRawL =
      this.airLpfL.process(this.formantL.process(this.hpfL.process(srcL))) *
      weight *
      this.diffuseEnv *
      curtainGain;
    const bedRawR =
      this.airLpfR.process(this.formantR.process(this.hpfR.process(srcR))) *
      weight *
      this.diffuseEnv *
      curtainGain;

    const bMid = 0.70710678 * (bedRawL + bedRawR) * this.bedMidGain;
    const bSide = 0.70710678 * (bedRawL - bedRawR) * this.bedSideGain * stereoWidth;
    const bedLOut = bMid + bSide;
    const bedROut = bMid - bSide;

    const patSumL = patterL + encL;
    const patSumR = patterR + encR;
    const pMid = 0.5 * (patSumL + patSumR);
    const pSide = 0.5 * (patSumL - patSumR) * stereoWidth;

    outLR[0] = 0.72 * fastTanh((bedLOut + pMid + pSide) * 1.389);
    outLR[1] = 0.72 * fastTanh((bedROut + pMid - pSide) * 1.389);
  }
}
