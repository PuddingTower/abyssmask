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
 * 3-State Physical Rain Synthesizer (`rain-tent` | `rain-window` | `rain-forest`).
 * Eliminates AM-gated correlated pink noise and sine-wave bloops (fixes BLOCKER-1):
 * - `TENT`: Marshall-Palmer power-law raindrop distribution + 2D damped circular canvas membrane
 *   3-mode impacts (random radial coordinate determines modal weights, 115-440 Hz, low Q) +
 *   sparse Minnaert upward-chirp eave bubbles + <1650 Hz diffuse water-film bed.
 * - `WINDOW`: Clamped tempered-glass thin-plate bending modes (1150-2350 Hz, short damping) +
 *   walnut frame secondary woody resonance (260-480 Hz) + double-glazed <1100 Hz exterior rain bed.
 * - `FOREST`: Flexible broadleaf impacts (420-1150 Hz) + heavy canopy drip accents +
 *   dense forest diffuse rain curtain strictly rolled off <2.8 kHz (zero frying-bacon hiss).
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
    this.dropCountdownSamples = Math.floor(this.sr * 0.02);
    this.bubbleCountdownSamples = Math.floor(this.sr * 0.12);
  }

  private configureFilters(): void {
    const sr = this.sr;
    if (this.variant === RAIN_VARIANT.TENT) {
      // Taut wet cotton-canvas diffuse water sheet: strictly < 1650 Hz
      this.hpfL.setHighpass(118, 0.68, sr);
      this.hpfR.setHighpass(122, 0.68, sr);
      this.lpf1L.setLowpass(1560, INV_SQRT2, sr);
      this.lpf1R.setLowpass(1580, INV_SQRT2, sr);
      this.lpf2L.setLowpass(1640, 0.65, sr);
      this.lpf2R.setLowpass(1640, 0.65, sr);
      this.bodyBpL.setBandpassNorm(195, 1.15, sr);
      this.bodyBpR.setBandpassNorm(204, 1.15, sr);
    } else if (this.variant === RAIN_VARIANT.WINDOW) {
      // Double-glazed walnut window: muffled exterior rain sheet < 1100 Hz
      this.hpfL.setHighpass(155, 0.66, sr);
      this.hpfR.setHighpass(160, 0.66, sr);
      this.lpf1L.setLowpass(1080, INV_SQRT2, sr);
      this.lpf1R.setLowpass(1100, INV_SQRT2, sr);
      this.lpf2L.setLowpass(1380, 0.62, sr);
      this.lpf2R.setLowpass(1380, 0.62, sr);
      this.bodyBpL.setBandpassNorm(320, 1.25, sr);
      this.bodyBpR.setBandpassNorm(334, 1.25, sr);
    } else {
      // Forest broadleaf canopy diffuse rain curtain: strictly rolled off < 2.8 kHz
      this.hpfL.setHighpass(190, 0.66, sr);
      this.hpfR.setHighpass(196, 0.66, sr);
      this.lpf1L.setLowpass(2480, INV_SQRT2, sr);
      this.lpf1R.setLowpass(2520, INV_SQRT2, sr);
      this.lpf2L.setLowpass(2720, 0.68, sr);
      this.lpf2R.setLowpass(2720, 0.68, sr);
      this.bodyBpL.setBandpassNorm(540, 0.95, sr);
      this.bodyBpR.setBandpassNorm(562, 0.95, sr);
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
    const density = macro.rainDensityMult * (1 + 0.22 * swell) * (1 - 0.24 * this.deepSoftFactor);
    this.activeDensityMult = clamp(density, 0.35, 1.75);
    this.diffuseEnv = clamp(0.68 + 0.26 * macro.gust01 + 0.10 * swell, 0.48, 1.12);
  }

  private spawnDropEvent(pool: SoaParticlePool, weight: number): void {
    const rng = this.rng;
    const sr = this.sr;
    const pan = rng.nextRange(-0.78, 0.78);

    // Marshall-Palmer power-law drop diameter D in [0.85, 4.4] mm (small drops frequent, large rare)
    const uSize = rng.next01();
    const dropSize01 = Math.pow(uSize, 2.35);
    const kineticGain = (0.28 + 0.72 * dropSize01) * weight;

    if (this.variant === RAIN_VARIANT.TENT) {
      // 2D circular taut canvas membrane: random radial coordinate r01 in [0, 1]
      // Center hits strongly excite fundamental (0,1); off-center edge hits emphasize (1,1) & (2,1)
      const r01 = Math.sqrt(rng.next01());
      const baseHz = clamp(188 - 68 * dropSize01 + rng.nextRange(-12, 14), 115, 206);

      const w01 = (1 - 0.65 * r01 * r01);
      const w11 = 4 * r01 * (1 - 0.72 * r01) * 0.85;
      const w21 = r01 * r01 * 0.65;

      // Primary canvas thud mode (115-206 Hz, low Q, soft felt attack)
      pool.spawn({
        kind: PARTICLE_KIND.CANVAS_MODAL,
        freqHz: baseHz,
        q: 2.3 + 0.7 * (1 - dropSize01),
        chirpHzPerSec: -28,
        amp: 0.088 * kineticGain * w01,
        attackSec: 0.0024 + 0.0014 * dropSize01,
        decayTauSec: 0.030 + 0.016 * dropSize01,
        toneMix: 0.14,
        impulseKick: 0.35 * w01,
        pan,
        busId: PARTICLE_BUS.MAIN,
        sr
      });

      // Secondary membrane overtone (195-440 Hz) weighted by off-center impact radius
      const highModeHz = clamp(
        baseHz * (r01 > 0.58 ? MEMBRANE_RATIO_21 : MEMBRANE_RATIO_11),
        195,
        440
      );
      const highWeight = Math.max(w11, w21);
      if (highWeight > 0.18) {
        pool.spawn({
          kind: PARTICLE_KIND.CANVAS_MODAL,
          freqHz: highModeHz,
          q: 1.95,
          chirpHzPerSec: 0,
          amp: 0.056 * kineticGain * highWeight,
          attackSec: 0.0020,
          decayTauSec: 0.020 + 0.008 * dropSize01,
          toneMix: 0.06,
          impulseKick: 0.28 * highWeight,
          pan,
          busId: PARTICLE_BUS.MAIN,
          sr
        });
      }
    } else if (this.variant === RAIN_VARIANT.WINDOW) {
      // Tempered glass clamped thin-plate bending mode (1150-2350 Hz, short crisp damping)
      const plateHz = clamp(2280 - 1020 * dropSize01 + rng.nextRange(-90, 90), 1150, 2350);
      const softMul = 1 - 0.32 * this.deepSoftFactor;
      pool.spawn({
        kind: PARTICLE_KIND.GLASS_WOOD_TAP,
        freqHz: plateHz,
        q: 4.8 + rng.nextRange(-0.5, 0.8),
        chirpHzPerSec: 0,
        amp: 0.054 * kineticGain * softMul,
        attackSec: 0.0011 + 0.0005 * this.deepSoftFactor,
        decayTauSec: 0.011 + 0.005 * dropSize01,
        toneMix: 0.10,
        impulseKick: 0.52,
        pan,
        busId: PARTICLE_BUS.MAIN,
        sr
      });

      // Coupled walnut window-sill / frame woody secondary resonance (260-480 Hz)
      if (dropSize01 > 0.18 || rng.next01() < 0.55) {
        const woodHz = clamp(445 - 165 * dropSize01 + rng.nextRange(-22, 22), 260, 480);
        pool.spawn({
          kind: PARTICLE_KIND.GLASS_WOOD_TAP,
          freqHz: woodHz,
          q: 2.55,
          chirpHzPerSec: 0,
          amp: 0.048 * kineticGain,
          attackSec: 0.0022,
          decayTauSec: 0.023 + 0.007 * dropSize01,
          toneMix: 0.08,
          impulseKick: 0.32,
          pan: pan * 0.85,
          busId: PARTICLE_BUS.MAIN,
          sr
        });
      }
    } else {
      // Broadleaf flexible foliage bending impact (420-1150 Hz, gentle 4-6ms cushioned attack)
      const isCanopyHeavyDrip = dropSize01 > 0.72;
      const leafHz = isCanopyHeavyDrip
        ? rng.nextRange(420, 640)
        : clamp(1090 - 580 * dropSize01 + rng.nextRange(-55, 55), 420, 1150);

      pool.spawn({
        kind: PARTICLE_KIND.FOLIAGE_DROP,
        freqHz: leafHz,
        q: isCanopyHeavyDrip ? 2.25 : 1.80,
        chirpHzPerSec: isCanopyHeavyDrip ? -65 : 0,
        amp: (isCanopyHeavyDrip ? 0.076 : 0.056) * kineticGain,
        attackSec: isCanopyHeavyDrip ? 0.0038 : 0.0048,
        decayTauSec: isCanopyHeavyDrip ? 0.028 : 0.021,
        toneMix: 0.05,
        impulseKick: 0.24,
        pan,
        busId: PARTICLE_BUS.MAIN,
        sr
      });
    }
  }

  private spawnMinnaertBubble(pool: SoaParticlePool, weight: number): void {
    const rng = this.rng;
    const sr = this.sr;
    // Minnaert resonance f0 = 3.26 / radius_m (radius 2.1 - 5.2 mm => ~625 - 1550 Hz)
    const radiusMm = 2.1 + 3.1 * Math.pow(rng.next01(), 1.55);
    const f0 = clamp(3260 / radiusMm, 620, 1580);
    // Physical upward frequency glide (+8% over ~18ms as cavity closes)
    const chirpHzPerSec = (f0 * 0.085) / 0.018;

    pool.spawn({
      kind: PARTICLE_KIND.MINNAERT_BUBBLE,
      freqHz: f0,
      q: 6.5,
      chirpHzPerSec,
      amp: 0.024 * weight * (1 - 0.30 * this.deepSoftFactor),
      attackSec: 0.0018,
      decayTauSec: 0.015 + 0.004 * (radiusMm / 5.2),
      toneMix: 0.84,
      pan: rng.nextRange(-0.72, 0.72),
      busId: PARTICLE_BUS.MAIN,
      sr
    });
  }

  /**
   * Advances diffuse rain bed & stochastic particle triggers by 1 sample.
   * Writes stereo diffuse rain output into `outLR[0..1]` (particles accumulate directly into `pool`).
   */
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

    // Trigger discrete physical raindrop impacts via shifted-Poisson countdown
    if (--this.dropCountdownSamples <= 0) {
      this.spawnDropEvent(pool, weight);
      const baseRateHz =
        this.variant === RAIN_VARIANT.TENT
          ? 26
          : this.variant === RAIN_VARIANT.WINDOW
            ? 22
            : 34;
      const rate = Math.max(4, baseRateHz * this.activeDensityMult);
      const dt = this.rng.nextShiftedPoisson(0.22 / rate, 0.78 / rate);
      this.dropCountdownSamples = Math.max(8, Math.floor(dt * this.sr));
    }

    // Trigger sparse Minnaert water-film / puddle upward-chirp bubbles (tent & forest)
    if (this.variant !== RAIN_VARIANT.WINDOW && --this.bubbleCountdownSamples <= 0) {
      this.spawnMinnaertBubble(pool, weight);
      const bubbleRate = (this.variant === RAIN_VARIANT.TENT ? 2.4 : 4.2) * this.activeDensityMult;
      const dt = this.rng.nextShiftedPoisson(0.08, 1.0 / Math.max(0.6, bubbleRate));
      this.bubbleCountdownSamples = Math.max(32, Math.floor(dt * this.sr));
    }

    // Decorrelated diffuse water-film / canopy curtain (strictly never AM-gated!)
    const pL = this.bedL.step();
    const pR = this.bedR.step();

    let srcL: number;
    let srcR: number;
    if (this.variant === RAIN_VARIANT.TENT) {
      srcL = pL * 0.72 + this.bedL.brown * 0.24;
      srcR = pR * 0.72 + this.bedR.brown * 0.24;
    } else if (this.variant === RAIN_VARIANT.WINDOW) {
      srcL = pL * 0.65 + this.bedL.brown * 0.30;
      srcR = pR * 0.65 + this.bedR.brown * 0.30;
    } else {
      srcL = pL * 0.80 + this.bedL.brown * 0.16;
      srcR = pR * 0.80 + this.bedR.brown * 0.16;
    }

    const diffL = this.lpf2L.process(this.lpf1L.process(this.hpfL.process(srcL)));
    const diffR = this.lpf2R.process(this.lpf1R.process(this.hpfR.process(srcR)));
    const bodyL = this.bodyBpL.process(srcL) * 0.26;
    const bodyR = this.bodyBpR.process(srcR) * 0.26;

    const gain = weight * this.diffuseEnv * (this.variant === RAIN_VARIANT.WINDOW ? 0.30 : 0.36);
    const rawL = (diffL + bodyL) * gain;
    const rawR = (diffR + bodyR) * gain;

    const mid = 0.5 * (rawL + rawR);
    const side = 0.5 * (rawL - rawR) * stereoWidth;
    outLR[0] = mid + side;
    outLR[1] = mid - side;
  }
}
