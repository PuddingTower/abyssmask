import type { PodSceneId } from '../../types';
import {
  AllpassStage,
  clamp,
  CytomicSvf,
  DENORMAL_EPS,
  INV_SQRT2,
  OnePoleSmoother,
  TWO_PI
} from './primitives';

export interface ReverbScenePreset {
  rt60Sec: number;
  dampingHz: number;
  wetScale: number;
}

export const REVERB_SCENE_PRESETS: Record<PodSceneId, ReverbScenePreset> = {
  abyss: { rt60Sec: 1.95, dampingHz: 1500, wetScale: 0.84 },
  space: { rt60Sec: 1.05, dampingHz: 3750, wetScale: 0.80 },
  tent: { rt60Sec: 0.42, dampingHz: 3800, wetScale: 0.56 },
  train: { rt60Sec: 0.56, dampingHz: 3400, wetScale: 0.62 }
};

// Base coprime prime delay lengths @ 48 kHz (~31.2ms, 41.6ms, 55.4ms, 72.3ms)
const BASE_PRIME_DELAYS_48K = [1499, 1997, 2657, 3469] as const;

function nearestOddCoprime(n: number): number {
  let v = Math.max(127, Math.round(n));
  if ((v & 1) === 0) v += 1;
  while (v % 3 === 0 || v % 5 === 0 || v % 7 === 0) {
    v += 2;
  }
  return v;
}

/**
 * Pure-JS 4-Channel Householder FDN Velvet Spatial Diffusion Reverb.
 * - Mutually coprime prime delay lines + velvet pre-diffusion allpasses.
 * - Strict 185 Hz input HPF so <160 Hz anti-footstep sub-bed remains 100% mono & tight.
 * - Continuous click-free RT60 & damping interpolation across scene morphs (eliminates ConvolverNode swap truncation).
 * - Identical across real-time AudioWorklet, Offline Export Worker, and Node CLI.
 */
export class HouseholderFdn4 {
  private readonly sr: number;
  private readonly preHpfL = new CytomicSvf();
  private readonly preHpfR = new CytomicSvf();
  private readonly preApL1: AllpassStage;
  private readonly preApL2: AllpassStage;
  private readonly preApR1: AllpassStage;
  private readonly preApR2: AllpassStage;

  private readonly buf0: Float32Array;
  private readonly buf1: Float32Array;
  private readonly buf2: Float32Array;
  private readonly buf3: Float32Array;
  private readonly len0: number;
  private readonly len1: number;
  private readonly len2: number;
  private readonly len3: number;
  private idx0 = 0;
  private idx1 = 0;
  private idx2 = 0;
  private idx3 = 0;
  private readonly meanDelaySec: number;

  private lp0 = 0;
  private lp1 = 0;
  private lp2 = 0;
  private lp3 = 0;

  private readonly fbSmoother: OnePoleSmoother;
  private readonly dampAlphaSmoother: OnePoleSmoother;
  private readonly wetScaleSmoother: OnePoleSmoother;

  constructor(sr = 48000) {
    this.sr = Math.max(8000, sr);
    const scale = this.sr / 48000;

    this.preHpfL.setHighpass(225, INV_SQRT2, this.sr);
    this.preHpfR.setHighpass(225, INV_SQRT2, this.sr);

    const apL1Len = nearestOddCoprime(113 * scale);
    const apL2Len = nearestOddCoprime(337 * scale);
    const apR1Len = nearestOddCoprime(149 * scale);
    const apR2Len = nearestOddCoprime(389 * scale);

    this.preApL1 = new AllpassStage(apL1Len + 4, apL1Len, 0.58);
    this.preApL2 = new AllpassStage(apL2Len + 4, apL2Len, 0.52);
    this.preApR1 = new AllpassStage(apR1Len + 4, apR1Len, 0.58);
    this.preApR2 = new AllpassStage(apR2Len + 4, apR2Len, 0.52);

    this.len0 = nearestOddCoprime(BASE_PRIME_DELAYS_48K[0] * scale);
    this.len1 = nearestOddCoprime(BASE_PRIME_DELAYS_48K[1] * scale);
    this.len2 = nearestOddCoprime(BASE_PRIME_DELAYS_48K[2] * scale);
    this.len3 = nearestOddCoprime(BASE_PRIME_DELAYS_48K[3] * scale);

    this.buf0 = new Float32Array(this.len0);
    this.buf1 = new Float32Array(this.len1);
    this.buf2 = new Float32Array(this.len2);
    this.buf3 = new Float32Array(this.len3);

    this.meanDelaySec = (this.len0 + this.len1 + this.len2 + this.len3) / (4 * this.sr);

    this.fbSmoother = new OnePoleSmoother(0.82, 0.08, this.sr);
    this.dampAlphaSmoother = new OnePoleSmoother(0.28, 0.08, this.sr);
    this.wetScaleSmoother = new OnePoleSmoother(0.92, 0.08, this.sr);

    this.setSceneMorph('train', 'abyss', 0, true);
  }

  public reset(): void {
    this.preHpfL.reset();
    this.preHpfR.reset();
    this.preApL1.reset();
    this.preApL2.reset();
    this.preApR1.reset();
    this.preApR2.reset();
    this.buf0.fill(0);
    this.buf1.fill(0);
    this.buf2.fill(0);
    this.buf3.fill(0);
    this.idx0 = 0;
    this.idx1 = 0;
    this.idx2 = 0;
    this.idx3 = 0;
    this.lp0 = 0;
    this.lp1 = 0;
    this.lp2 = 0;
    this.lp3 = 0;
  }

  /**
   * Smoothly interpolates RT60, HF damping cutoff, and wet balance across `sleepScene -> shieldScene`.
   */
  public setSceneMorph(
    sleepScene: PodSceneId,
    shieldScene: PodSceneId,
    morphMix01: number,
    snap = false
  ): void {
    const m = clamp(morphMix01, 0, 1);
    const a = REVERB_SCENE_PRESETS[sleepScene];
    const b = REVERB_SCENE_PRESETS[shieldScene];

    const rt60 = clamp(a.rt60Sec + (b.rt60Sec - a.rt60Sec) * m, 0.35, 4.5);
    const dampHz = clamp(
      a.dampingHz * Math.pow(b.dampingHz / a.dampingHz, m),
      700,
      this.sr * 0.38
    );
    const wetScale = a.wetScale + (b.wetScale - a.wetScale) * m;

    const fb = clamp(Math.pow(10, (-3 * this.meanDelaySec) / rt60), 0.25, 0.935);
    const dampAlpha = clamp(1 - Math.exp((-TWO_PI * dampHz) / this.sr), 0.04, 0.92);

    if (snap) {
      this.fbSmoother.snap(fb);
      this.dampAlphaSmoother.snap(dampAlpha);
      this.wetScaleSmoother.snap(wetScale);
    } else {
      this.fbSmoother.setTarget(fb);
      this.dampAlphaSmoother.setTarget(dampAlpha);
      this.wetScaleSmoother.setTarget(wetScale);
    }
  }

  /**
   * Processes one stereo frame into `outWetLR[0..1]` (zero heap allocation).
   */
  public step(inL: number, inR: number, outWetLR: Float32Array): void {
    const fb = this.fbSmoother.step();
    const dampA = this.dampAlphaSmoother.step();
    const wetScale = this.wetScaleSmoother.step();

    // Pre-HPF (>185 Hz) + dual velvet allpass diffusion
    const dL = this.preApL2.process(this.preApL1.process(this.preHpfL.process(inL))) * 0.36;
    const dR = this.preApR2.process(this.preApR1.process(this.preHpfR.process(inR))) * 0.36;

    // Read delay tails
    const r0 = this.buf0[this.idx0];
    const r1 = this.buf1[this.idx1];
    const r2 = this.buf2[this.idx2];
    const r3 = this.buf3[this.idx3];

    // Per-branch one-pole absorptive HF damping with denormal flush
    let x0 = this.lp0 + dampA * (r0 - this.lp0);
    let x1 = this.lp1 + dampA * (r1 - this.lp1);
    let x2 = this.lp2 + dampA * (r2 - this.lp2);
    let x3 = this.lp3 + dampA * (r3 - this.lp3);
    x0 = x0 > -DENORMAL_EPS && x0 < DENORMAL_EPS ? 0 : x0;
    x1 = x1 > -DENORMAL_EPS && x1 < DENORMAL_EPS ? 0 : x1;
    x2 = x2 > -DENORMAL_EPS && x2 < DENORMAL_EPS ? 0 : x2;
    x3 = x3 > -DENORMAL_EPS && x3 < DENORMAL_EPS ? 0 : x3;
    this.lp0 = x0;
    this.lp1 = x1;
    this.lp2 = x2;
    this.lp3 = x3;

    // Unitary 4x4 Householder reflection: H = I - 0.5 * 1 * 1^T
    const sumHalf = 0.5 * (x0 + x1 + x2 + x3);
    const h0 = (x0 - sumHalf) * fb + dL;
    const h1 = (x1 - sumHalf) * fb + dR;
    const h2 = (x2 - sumHalf) * fb - dL * 0.72;
    const h3 = (x3 - sumHalf) * fb - dR * 0.72;

    this.buf0[this.idx0] = h0 > -DENORMAL_EPS && h0 < DENORMAL_EPS ? 0 : h0;
    this.buf1[this.idx1] = h1 > -DENORMAL_EPS && h1 < DENORMAL_EPS ? 0 : h1;
    this.buf2[this.idx2] = h2 > -DENORMAL_EPS && h2 < DENORMAL_EPS ? 0 : h2;
    this.buf3[this.idx3] = h3 > -DENORMAL_EPS && h3 < DENORMAL_EPS ? 0 : h3;

    if (++this.idx0 >= this.len0) this.idx0 = 0;
    if (++this.idx1 >= this.len1) this.idx1 = 0;
    if (++this.idx2 >= this.len2) this.idx2 = 0;
    if (++this.idx3 >= this.len3) this.idx3 = 0;

    // Decorrelated stereo tap matrix
    outWetLR[0] = ((x0 - x2) * 0.52 + x1 * 0.24) * wetScale;
    outWetLR[1] = ((x1 - x3) * 0.52 + x2 * 0.24) * wetScale;
  }
}
