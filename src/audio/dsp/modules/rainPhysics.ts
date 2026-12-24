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
 * - `TENT`: High-definition Marshall-Palmer raindrop drumbeats on taut wet cotton canvas
 *   (3-mode circular membrane impacts + warm eave Minnaert water-bead drips + cozy <1650Hz film).
 * - `WINDOW`: Crisp tempered-glass thin-plate bending taps (1150-2350 Hz) + walnut window-sill
 *   woody resonance (260-480 Hz) + double-glazed muted exterior rain sheet.
 * - `FOREST`: Broadleaf flexible foliage impacts + heavy canopy drip accents + <2.75kHz rain curtain.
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

  private dropCountdownSamples = 400;
  private bubbleCountdownSamples = 3200;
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

    this.configureFilters();
    this.dropCountdownSamples = Math.floor(this.sr * 0.015);
    this.bubbleCountdownSamples = Math.floor(this.sr * 0.09);
  }

  private configureFilters(): void {
    const sr = this.sr;
    if (this.variant === RAIN_VARIANT.TENT) {
      this.hpfL.setHighpass(118, 0.68, sr);
      this.hpfR.setHighpass(122, 0.68, sr);
      this.lpf1L.setLowpass(1580, INV_SQRT2, sr);
      this.lpf1R.setLowpass(1600, INV_SQRT2, sr);
      this.lpf2L.setLowpass(1660, 0.65, sr);
      this.lpf2R.setLowpass(1660, 0.65, sr);
      this.bodyBpL.setBandpassNorm(195, 1.15, sr);
      this.bodyBpR.setBandpassNorm(204, 1.15, sr);
    } else if (this.variant === RAIN_VARIANT.WINDOW) {
      this.hpfL.setHighpass(165, 0.66, sr);
      this.hpfR.setHighpass(170, 0.66, sr);
      this.lpf1L.setLowpass(1160, INV_SQRT2, sr);
      this.lpf1R.setLowpass(1180, INV_SQRT2, sr);
      this.lpf2L.setLowpass(1460, 0.62, sr);
      this.lpf2R.setLowpass(1460, 0.62, sr);
      this.bodyBpL.setBandpassNorm(330, 1.25, sr);
      this.bodyBpR.setBandpassNorm(344, 1.25, sr);
    } else {
      this.hpfL.setHighpass(205, 0.66, sr);
      this.hpfR.setHighpass(212, 0.66, sr);
      this.lpf1L.setLowpass(2480, INV_SQRT2, sr);
      this.lpf1R.setLowpass(2520, INV_SQRT2, sr);
      this.lpf2L.setLowpass(2720, 0.68, sr);
      this.lpf2R.setLowpass(2720, 0.68, sr);
      this.bodyBpL.setBandpassNorm(560, 0.95, sr);
      this.bodyBpR.setBandpassNorm(582, 0.95, sr);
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
  }

  public updateControl(
    dtSec: number,
    macro: MacroWeatherState,
    deepSleepFactor01: number
  ): void {
    const swell = this.localSwell.step(dtSec);
    this.deepSoftFactor = clamp(deepSleepFactor01, 0, 1);
    const density = macro.rainDensityMult * (1 + 0.22 * swell) * (1 - 0.22 * this.deepSoftFactor);
    this.activeDensityMult = clamp(density, 0.35, 1.85);
    this.diffuseEnv = clamp(0.66 + 0.28 * macro.gust01 + 0.10 * swell, 0.45, 1.12);
  }

  private spawnDropEvent(pool: SoaParticlePool, weight: number): void {
    const rng = this.rng;
    const sr = this.sr;
    const pan = rng.nextRange(-0.82, 0.82);

    const uSize = rng.next01();
    const dropSize01 = Math.pow(uSize, 2.20);
    const kineticGain = (0.30 + 0.70 * dropSize01) * weight;

    if (this.variant === RAIN_VARIANT.TENT) {
      const r01 = Math.sqrt(rng.next01());
      const baseHz = clamp(192 - 72 * dropSize01 + rng.nextRange(-14, 16), 112, 212);

      const w01 = 1 - 0.62 * r01 * r01;
      const w11 = 4 * r01 * (1 - 0.72 * r01) * 0.88;
      const w21 = r01 * r01 * 0.68;

      // Primary warm canvas drumbeat thud (prominent, tactile, unmistakable!)
      pool.spawn({
        kind: PARTICLE_KIND.CANVAS_MODAL,
        freqHz: baseHz,
        q: 2.6 + 0.8 * (1 - dropSize01),
        chirpHzPerSec: -34,
        amp: 0.215 * kineticGain * w01,
        attackSec: 0.0022 + 0.0014 * dropSize01,
        decayTauSec: 0.034 + 0.018 * dropSize01,
        toneMix: 0.20,
        impulseKick: 0.52 * w01,
        pan,
        busId: PARTICLE_BUS.MAIN,
        sr
      });

      // Secondary membrane overtone (195-450 Hz)
      const highModeHz = clamp(
        baseHz * (r01 > 0.58 ? MEMBRANE_RATIO_21 : MEMBRANE_RATIO_11),
        195,
        450
      );
      const highWeight = Math.max(w11, w21);
      if (highWeight > 0.16) {
        pool.spawn({
          kind: PARTICLE_KIND.CANVAS_MODAL,
          freqHz: highModeHz,
          q: 2.1,
          chirpHzPerSec: 0,
          amp: 0.142 * kineticGain * highWeight,
          attackSec: 0.0018,
          decayTauSec: 0.023 + 0.009 * dropSize01,
          toneMix: 0.09,
          impulseKick: 0.42 * highWeight,
          pan,
          busId: PARTICLE_BUS.MAIN,
          sr
        });
      }
    } else if (this.variant === RAIN_VARIANT.WINDOW) {
      // Tempered carriage glass crisp raindrop tap (1150-2380 Hz)
      const plateHz = clamp(2320 - 1080 * dropSize01 + rng.nextRange(-95, 95), 1140, 2380);
      const softMul = 1 - 0.30 * this.deepSoftFactor;
      pool.spawn({
        kind: PARTICLE_KIND.GLASS_WOOD_TAP,
        freqHz: plateHz,
        q: 5.2 + rng.nextRange(-0.5, 0.9),
        chirpHzPerSec: 0,
        amp: 0.145 * kineticGain * softMul,
        attackSec: 0.0010 + 0.0005 * this.deepSoftFactor,
        decayTauSec: 0.013 + 0.005 * dropSize01,
        toneMix: 0.16,
        impulseKick: 0.68,
        pan,
        busId: PARTICLE_BUS.MAIN,
        sr
      });

      // Coupled walnut window-frame woody secondary resonance (260-480 Hz)
      if (dropSize01 > 0.16 || rng.next01() < 0.62) {
        const woodHz = clamp(448 - 168 * dropSize01 + rng.nextRange(-22, 22), 260, 480);
        pool.spawn({
          kind: PARTICLE_KIND.GLASS_WOOD_TAP,
          freqHz: woodHz,
          q: 2.7,
          chirpHzPerSec: 0,
          amp: 0.118 * kineticGain,
          attackSec: 0.0020,
          decayTauSec: 0.024 + 0.008 * dropSize01,
          toneMix: 0.12,
          impulseKick: 0.46,
          pan: pan * 0.85,
          busId: PARTICLE_BUS.MAIN,
          sr
        });
      }
    } else {
      // Broadleaf flexible foliage impact & heavy canopy drips (420-1150 Hz)
      const isCanopyHeavyDrip = dropSize01 > 0.68;
      const leafHz = isCanopyHeavyDrip
        ? rng.nextRange(420, 640)
        : clamp(1090 - 580 * dropSize01 + rng.nextRange(-55, 55), 420, 1150);

      pool.spawn({
        kind: PARTICLE_KIND.FOLIAGE_DROP,
        freqHz: leafHz,
        q: isCanopyHeavyDrip ? 2.45 : 1.90,
        chirpHzPerSec: isCanopyHeavyDrip ? -72 : 0,
        amp: (isCanopyHeavyDrip ? 0.155 : 0.108) * kineticGain,
        attackSec: isCanopyHeavyDrip ? 0.0036 : 0.0044,
        decayTauSec: isCanopyHeavyDrip ? 0.030 : 0.022,
        toneMix: 0.08,
        impulseKick: 0.38,
        pan,
        busId: PARTICLE_BUS.MAIN,
        sr
      });
    }
  }

  private spawnMinnaertBubble(pool: SoaParticlePool, weight: number): void {
    const rng = this.rng;
    const sr = this.sr;
    const radiusMm = 2.4 + 3.2 * Math.pow(rng.next01(), 1.45);
    const f0 = clamp(3260 / radiusMm, 540, 1380);
    const chirpHzPerSec = (f0 * 0.09) / 0.019;

    pool.spawn({
      kind: PARTICLE_KIND.MINNAERT_BUBBLE,
      freqHz: f0,
      q: 6.5,
      chirpHzPerSec,
      amp: 0.052 * weight * (1 - 0.30 * this.deepSoftFactor),
      attackSec: 0.0018,
      decayTauSec: 0.017 + 0.005 * (radiusMm / 5.6),
      toneMix: 0.85,
      pan: rng.nextRange(-0.74, 0.74),
      busId: PARTICLE_BUS.MAIN,
      sr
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
          ? 24
          : this.variant === RAIN_VARIANT.WINDOW
            ? 25
            : 32;
      const rate = Math.max(4, baseRateHz * this.activeDensityMult);
      const dt = this.rng.nextShiftedPoisson(0.22 / rate, 0.78 / rate);
      this.dropCountdownSamples = Math.max(8, Math.floor(dt * this.sr));
    }

    if (this.variant !== RAIN_VARIANT.WINDOW && --this.bubbleCountdownSamples <= 0) {
      this.spawnMinnaertBubble(pool, weight);
      const bubbleRate = (this.variant === RAIN_VARIANT.TENT ? 3.2 : 4.4) * this.activeDensityMult;
      const dt = this.rng.nextShiftedPoisson(0.08, 1.0 / Math.max(0.6, bubbleRate));
      this.bubbleCountdownSamples = Math.max(32, Math.floor(dt * this.sr));
    }

    const pL = this.bedL.step();
    const pR = this.bedR.step();

    let srcL: number;
    let srcR: number;
    if (this.variant === RAIN_VARIANT.TENT) {
      srcL = pL * 0.74 + this.bedL.brown * 0.22;
      srcR = pR * 0.74 + this.bedR.brown * 0.22;
    } else if (this.variant === RAIN_VARIANT.WINDOW) {
      srcL = pL * 0.68 + this.bedL.brown * 0.26;
      srcR = pR * 0.68 + this.bedR.brown * 0.26;
    } else {
      srcL = pL * 0.82 + this.bedL.brown * 0.14;
      srcR = pR * 0.82 + this.bedR.brown * 0.14;
    }

    const diffL = this.lpf2L.process(this.lpf1L.process(this.hpfL.process(srcL)));
    const diffR = this.lpf2R.process(this.lpf1R.process(this.hpfR.process(srcR)));
    const bodyL = this.bodyBpL.process(srcL) * 0.24;
    const bodyR = this.bodyBpR.process(srcR) * 0.24;

    // Balanced cozy curtain + lively distinct drop presence across all 3 rain materials
    const bedGain =
      this.variant === RAIN_VARIANT.WINDOW
        ? 0.30
        : this.variant === RAIN_VARIANT.TENT
          ? 0.36
          : 0.38;
    const gain = weight * this.diffuseEnv * bedGain;
    const rawL = (diffL + bodyL) * gain;
    const rawR = (diffR + bodyR) * gain;

    const mid = 0.5 * (rawL + rawR);
    const side = 0.5 * (rawL - rawR) * stereoWidth;
    outLR[0] = mid + side;
    outLR[1] = mid - side;
  }
}
