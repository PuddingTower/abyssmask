import {
  PARTICLE_BUS,
  PARTICLE_KIND,
  type SoaParticlePool
} from '../particlePool';
import {
  clamp,
  CytomicSvf,
  FastRng,
  INV_SQRT2,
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

/**
 * 3-State Physical Rain Synthesizer (`rain-tent` | `rain-window` | `rain-forest`):
 * - Strictly ZERO underwater Minnaert sine bubbles across all rain materials.
 * - All raindrops are pure damped physical modal impacts (`toneMix = 0`) driven by short
 *   lowpass-softened fluid contact impulses, layered over micro-pulsing velvet brown/pink curtains.
 * - `TENT`: Warm damped circular-membrane canvas thuds + rare mossy eave heavy drips.
 * - `WINDOW`: Laminated double-glaze damped rain taps (440-980 Hz) + walnut frame resonance (190-355 Hz).
 * - `FOREST`: Soft wet broadleaf pats + rare heavy canopy drips + warm rolled-off forest rain curtain.
 */
export class RainPhysicsModule {
  private readonly variant: RainVariant;
  private readonly sr: number;
  private readonly rng: FastRng;
  private readonly bedL: PinkBrownCore;
  private readonly bedR: PinkBrownCore;
  private readonly localSwell: OuDrift;

  private readonly hpfL = new CytomicSvf();
  private readonly hpfR = new CytomicSvf();
  private readonly lpf1L = new CytomicSvf();
  private readonly lpf1R = new CytomicSvf();
  private readonly lpf2L = new CytomicSvf();
  private readonly lpf2R = new CytomicSvf();
  private readonly bodyBpL = new CytomicSvf();
  private readonly bodyBpR = new CytomicSvf();

  // ~22 Hz shot-noise micro-patter envelope followers (breaks stationary flat-noise fatigue)
  private patterEnvL = 0.5;
  private patterEnvR = 0.5;
  private readonly patterAlpha: number;

  private dropCountdownSamples = 400;
  private dripCountdownSamples = 18000;
  private diffuseEnv = 0.75;
  private activeDensityMult = 1.0;
  private deepSoftFactor = 0;

  constructor(variant: RainVariant, sr = 48000, seed = 0x5241494e) {
    this.variant = variant;
    this.sr = Math.max(8000, sr);
    const vSeed = (seed ^ (variant * 0x19e3779b)) >>> 0;
    this.rng = new FastRng(vSeed);
    this.bedL = new PinkBrownCore(vSeed ^ 0x13579bdf);
    this.bedR = new PinkBrownCore(vSeed ^ 0x2468ace0);
    this.localSwell = new OuDrift(vSeed ^ 0x55aa33cc, 0, 13.7, 0.32, -1, 1);
    this.patterAlpha = 1 - Math.exp((-2 * Math.PI * 22.0) / this.sr);

    this.configureFilters();
    this.dropCountdownSamples = Math.floor(this.sr * 0.028);
    this.dripCountdownSamples = Math.floor(this.sr * 0.45);
  }

  private configureFilters(): void {
    const sr = this.sr;
    if (this.variant === RAIN_VARIANT.TENT) {
      this.hpfL.setHighpass(94, 0.68, sr);
      this.hpfR.setHighpass(98, 0.68, sr);
      this.lpf1L.setLowpass(1320, INV_SQRT2, sr);
      this.lpf1R.setLowpass(1350, INV_SQRT2, sr);
      this.lpf2L.setLowpass(1780, 0.64, sr);
      this.lpf2R.setLowpass(1820, 0.64, sr);
      this.bodyBpL.setBandpassNorm(174, 1.05, sr);
      this.bodyBpR.setBandpassNorm(180, 1.05, sr);
    } else if (this.variant === RAIN_VARIANT.WINDOW) {
      this.hpfL.setHighpass(135, 0.66, sr);
      this.hpfR.setHighpass(140, 0.66, sr);
      this.lpf1L.setLowpass(1160, INV_SQRT2, sr);
      this.lpf1R.setLowpass(1190, INV_SQRT2, sr);
      this.lpf2L.setLowpass(1620, 0.62, sr);
      this.lpf2R.setLowpass(1660, 0.62, sr);
      this.bodyBpL.setBandpassNorm(265, 1.15, sr);
      this.bodyBpR.setBandpassNorm(275, 1.15, sr);
    } else {
      this.hpfL.setHighpass(150, 0.66, sr);
      this.hpfR.setHighpass(156, 0.66, sr);
      this.lpf1L.setLowpass(1580, INV_SQRT2, sr);
      this.lpf1R.setLowpass(1620, INV_SQRT2, sr);
      this.lpf2L.setLowpass(2120, 0.64, sr);
      this.lpf2R.setLowpass(2160, 0.64, sr);
      this.bodyBpL.setBandpassNorm(365, 0.92, sr);
      this.bodyBpR.setBandpassNorm(378, 0.92, sr);
    }
  }

  public reset(): void {
    this.hpfL.reset();
    this.hpfR.reset();
    this.lpf1L.reset();
    this.lpf1R.reset();
    this.lpf2L.reset();
    this.lpf2R.reset();
    this.bodyBpL.reset();
    this.bodyBpR.reset();
    this.patterEnvL = 0.5;
    this.patterEnvR = 0.5;
  }

  public updateControl(
    dtSec: number,
    macro: MacroWeatherState,
    deepSleepFactor01: number
  ): void {
    const swell = this.localSwell.step(dtSec);
    this.deepSoftFactor = clamp(deepSleepFactor01, 0, 1);
    const density = macro.rainDensityMult * (1 + 0.24 * swell) * (1 - 0.22 * this.deepSoftFactor);
    this.activeDensityMult = clamp(density, 0.32, 1.75);
    this.diffuseEnv = clamp(0.64 + 0.26 * macro.gust01 + 0.10 * swell, 0.44, 1.08);
  }

  private spawnDropEvent(pool: SoaParticlePool, weight: number): void {
    const rng = this.rng;
    const sr = this.sr;
    const pan = rng.nextRange(-0.78, 0.78);

    const uSize = rng.next01();
    const dropSize01 = Math.pow(uSize, 2.15);
    const kineticGain = (0.34 + 0.66 * dropSize01) * weight;

    if (this.variant === RAIN_VARIANT.TENT) {
      const r01 = Math.sqrt(rng.next01());
      const baseHz = clamp(190 - 85 * dropSize01 + rng.nextRange(-10, 12), 105, 190);

      const w01 = 1 - 0.62 * r01 * r01;
      const w11 = 4 * r01 * (1 - 0.72 * r01) * 0.84;
      const w21 = r01 * r01 * 0.64;

      // Primary warm wet-canvas drumbeat thud (100% physical modal decay, zero sine tone)
      pool.spawn({
        kind: PARTICLE_KIND.CANVAS_MODAL,
        freqHz: baseHz,
        q: 2.0 + 0.5 * (1 - dropSize01),
        chirpHzPerSec: 0,
        amp: 0.215 * kineticGain * w01,
        attackSec: 0.0005,
        decayTauSec: 0.032 + 0.016 * dropSize01,
        toneMix: 0,
        excDecaySec: 0.0038,
        noiseLpAlpha: 0.28,
        impulseKick: 0.36 * w01,
        pan,
        busId: PARTICLE_BUS.MAIN,
        sr
      });

      // Secondary damped fabric overtone (205-420 Hz)
      const highModeHz = clamp(
        baseHz * (r01 > 0.58 ? MEMBRANE_RATIO_21 : MEMBRANE_RATIO_11),
        205,
        420
      );
      const highWeight = Math.max(w11, w21);
      if (highWeight > 0.18) {
        pool.spawn({
          kind: PARTICLE_KIND.CANVAS_MODAL,
          freqHz: highModeHz,
          q: 1.65,
          chirpHzPerSec: 0,
          amp: 0.120 * kineticGain * highWeight,
          attackSec: 0.00045,
          decayTauSec: 0.018 + 0.008 * dropSize01,
          toneMix: 0,
          excDecaySec: 0.0030,
          noiseLpAlpha: 0.35,
          impulseKick: 0.26 * highWeight,
          pan,
          busId: PARTICLE_BUS.MAIN,
          sr
        });
      }
    } else if (this.variant === RAIN_VARIANT.WINDOW) {
      // Laminated double-glaze sleeper window muted tap (680-1420 Hz, clear glass character without >1.6kHz shrillness)
      const plateHz = clamp(1420 - 740 * dropSize01 + rng.nextRange(-65, 65), 680, 1420);
      const softMul = 1 - 0.28 * this.deepSoftFactor;
      pool.spawn({
        kind: PARTICLE_KIND.GLASS_WOOD_TAP,
        freqHz: plateHz,
        q: 1.95 + rng.nextRange(0, 0.55),
        chirpHzPerSec: 0,
        amp: 0.096 * kineticGain * softMul,
        attackSec: 0.00045,
        decayTauSec: 0.010 + 0.005 * dropSize01,
        toneMix: 0,
        excDecaySec: 0.0024,
        noiseLpAlpha: 0.42,
        impulseKick: 0.36,
        pan,
        busId: PARTICLE_BUS.MAIN,
        sr
      });

      // Coupled walnut window-frame warm wood resonance (200-365 Hz)
      if (dropSize01 > 0.14 || rng.next01() < 0.65) {
        const woodHz = clamp(365 - 165 * dropSize01 + rng.nextRange(-16, 16), 200, 365);
        pool.spawn({
          kind: PARTICLE_KIND.GLASS_WOOD_TAP,
          freqHz: woodHz,
          q: 1.95,
          chirpHzPerSec: 0,
          amp: 0.092 * kineticGain,
          attackSec: 0.00055,
          decayTauSec: 0.022 + 0.008 * dropSize01,
          toneMix: 0,
          excDecaySec: 0.0034,
          noiseLpAlpha: 0.26,
          impulseKick: 0.28,
          pan: pan * 0.85,
          busId: PARTICLE_BUS.MAIN,
          sr
        });
      }
    } else {
      // Soft wet broadleaf foliage pats (290-980 Hz, heavy canopy drops 240-410 Hz, zero sine tone)
      const isHeavyLeaf = dropSize01 > 0.68;
      const leafHz = isHeavyLeaf
        ? rng.nextRange(240, 410)
        : clamp(980 - 620 * dropSize01 + rng.nextRange(-45, 45), 290, 980);

      pool.spawn({
        kind: PARTICLE_KIND.FOLIAGE_DROP,
        freqHz: leafHz,
        q: isHeavyLeaf ? 1.75 : 1.35 + 0.35 * (1 - dropSize01),
        chirpHzPerSec: 0,
        amp: (isHeavyLeaf ? 0.106 : 0.090) * kineticGain,
        attackSec: 0.00055,
        decayTauSec: 0.016 + 0.009 * dropSize01,
        toneMix: 0,
        excDecaySec: 0.0035,
        noiseLpAlpha: 0.34,
        impulseKick: 0.28,
        pan,
        busId: PARTICLE_BUS.MAIN,
        sr
      });
    }
  }

  private spawnHeavyDripAccent(pool: SoaParticlePool, weight: number): void {
    const rng = this.rng;
    const isTent = this.variant === RAIN_VARIANT.TENT;
    const freqHz = isTent ? rng.nextRange(155, 295) : rng.nextRange(195, 385);
    const amp = (isTent ? 0.088 : 0.084) * weight * (1 - 0.25 * this.deepSoftFactor);

    pool.spawn({
      kind: isTent ? PARTICLE_KIND.CANVAS_MODAL : PARTICLE_KIND.FOLIAGE_DROP,
      freqHz,
      q: isTent ? 1.65 : 1.55,
      chirpHzPerSec: 0,
      amp,
      attackSec: 0.0006,
      decayTauSec: isTent ? 0.028 : 0.026,
      toneMix: 0,
      excDecaySec: 0.0038,
      noiseLpAlpha: isTent ? 0.26 : 0.28,
      impulseKick: isTent ? 0.28 : 0.24,
      pan: rng.nextRange(-0.72, 0.72),
      busId: PARTICLE_BUS.MAIN,
      sr: this.sr
    });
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

    if (--this.dropCountdownSamples <= 0) {
      this.spawnDropEvent(pool, weight);
      const baseRateHz =
        this.variant === RAIN_VARIANT.TENT
          ? 15.5
          : this.variant === RAIN_VARIANT.WINDOW
            ? 13.0
            : 17.5;
      const rate = Math.max(3, baseRateHz * this.activeDensityMult);
      const dt = this.rng.nextShiftedPoisson(0.24 / rate, 0.76 / rate);
      this.dropCountdownSamples = Math.max(16, Math.floor(dt * this.sr));
    }

    if (this.variant !== RAIN_VARIANT.WINDOW && --this.dripCountdownSamples <= 0) {
      this.spawnHeavyDripAccent(pool, weight);
      const dripRate = (this.variant === RAIN_VARIANT.TENT ? 1.1 : 1.8) * this.activeDensityMult;
      const dt = this.rng.nextShiftedPoisson(0.18, 1.0 / Math.max(0.4, dripRate));
      this.dripCountdownSamples = Math.max(64, Math.floor(dt * this.sr));
    }

    const pL = this.bedL.step();
    const pR = this.bedR.step();

    // Independent ~22 Hz shot-noise micro-patter modulation (gain 7.2 compensates 695-sample variance collapse -> ~±0.65 dB natural texture)
    this.patterEnvL += this.patterAlpha * (Math.abs(this.bedL.white) - this.patterEnvL);
    this.patterEnvR += this.patterAlpha * (Math.abs(this.bedR.white) - this.patterEnvR);
    const modL = clamp(1.0 + (this.patterEnvL - 0.5) * 7.2, 0.85, 1.15);
    const modR = clamp(1.0 + (this.patterEnvR - 0.5) * 7.2, 0.85, 1.15);

    let srcL: number;
    let srcR: number;
    if (this.variant === RAIN_VARIANT.TENT) {
      srcL = (pL * 0.64 + this.bedL.brown * 0.28) * modL;
      srcR = (pR * 0.64 + this.bedR.brown * 0.28) * modR;
    } else if (this.variant === RAIN_VARIANT.WINDOW) {
      srcL = (pL * 0.60 + this.bedL.brown * 0.30) * modL;
      srcR = (pR * 0.60 + this.bedR.brown * 0.30) * modR;
    } else {
      srcL = (pL * 0.68 + this.bedL.brown * 0.24) * modL;
      srcR = (pR * 0.68 + this.bedR.brown * 0.24) * modR;
    }

    const diffL = this.lpf2L.process(this.lpf1L.process(this.hpfL.process(srcL)));
    const diffR = this.lpf2R.process(this.lpf1R.process(this.hpfR.process(srcR)));
    const bodyL = this.bodyBpL.process(srcL) * 0.22;
    const bodyR = this.bodyBpR.process(srcR) * 0.22;

    const bedGain =
      this.variant === RAIN_VARIANT.WINDOW
        ? 0.23
        : this.variant === RAIN_VARIANT.TENT
          ? 0.36
          : 0.25;
    const gain = weight * this.diffuseEnv * bedGain;
    const rawL = (diffL + bodyL) * gain;
    const rawR = (diffR + bodyR) * gain;

    const mid = 0.5 * (rawL + rawR);
    const side = 0.5 * (rawL - rawR) * stereoWidth;
    outLR[0] = mid + side;
    outLR[1] = mid - side;
  }
}
