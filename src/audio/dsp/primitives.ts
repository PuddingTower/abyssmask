/**
 * Zero-DOM, Zero-GC Isomorphic Physical DSP Primitives for AbyssMask V3.
 * Shared bit-identically across AudioWorklet, Offline WebWorker, and Node CLI.
 * NOTE: Avoids TypeScript `const enum` for esbuild & Node strip-types compatibility.
 */

export const TWO_PI = Math.PI * 2;
export const HALF_PI = Math.PI * 0.5;
export const QUARTER_PI = Math.PI * 0.25;
export const INV_SQRT2 = 0.7071067811865475;
export const DENORMAL_EPS = 1e-15;

export function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

export function flushDenorm(x: number): number {
  return !Number.isFinite(x) || (x > -DENORMAL_EPS && x < DENORMAL_EPS) ? 0 : x;
}

/**
 * Padé [3/2] rational approximation of tanh(x), C1-smooth everywhere and clamped at |x| >= 3.
 * Zero Math.exp, ~5 FLOPs, strictly bounded in [-1, 1].
 */
export function fastTanh(x: number): number {
  if (!Number.isFinite(x)) return 0;
  if (x >= 3) return 1;
  if (x <= -3) return -1;
  const x2 = x * x;
  return (x * (27 + x2)) / (27 + 9 * x2);
}

/**
 * Computes equal-power stereo panning gains [panL, panR] into a preallocated 2-float tuple/array
 * or via trigonometry at spawn/control rate (panL^2 + panR^2 === 1).
 */
export function writeEqualPowerPan(panNeg1To1: number, outLR: Float32Array, offset = 0): void {
  const theta = (clamp(panNeg1To1, -1, 1) + 1) * QUARTER_PI;
  outLR[offset] = Math.cos(theta);
  outLR[offset + 1] = Math.sin(theta);
}

/**
 * Mulberry32 / Xorshift32 32-bit integer register PRNG.
 * Zero heap allocation, full 2^32 period, strong avalanche decorrelation across adjacent seeds.
 */
export class FastRng {
  private s: number;

  constructor(seed = 0x41425953) {
    let z = (seed >>> 0) || 0x6d2b79f5;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
    this.s = ((z ^ (z >>> 16)) >>> 0) || 0x2468ace1;
  }

  public reseed(seed: number): void {
    let z = (seed >>> 0) || 0x6d2b79f5;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
    this.s = ((z ^ (z >>> 16)) >>> 0) || 0x2468ace1;
  }

  public nextU32(): number {
    let t = (this.s = (this.s + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }

  /** Uniform float in [0, 1). */
  public next01(): number {
    return this.nextU32() * 2.3283064365386963e-10;
  }

  /** Uniform float in [-1, 1). */
  public nextSigned(): number {
    return this.nextU32() * 4.656612873077393e-10 - 1.0;
  }

  public nextRange(lo: number, hi: number): number {
    return lo + (hi - lo) * this.next01();
  }

  /** Zero-trig 3-sum Irwin-Hall approximate unit-variance Gaussian. */
  public nextApproxGauss(): number {
    return (this.nextSigned() + this.nextSigned() + this.nextSigned()) * 0.5773502691896258;
  }

  /** Shifted-Poisson inter-arrival duration: tauMin + Exp(1 / meanExtra). */
  public nextShiftedPoisson(tauMinSec: number, meanExtraSec: number): number {
    const u = Math.min(0.9995, this.next01());
    return tauMinSec - Math.log(1 - u) * meanExtraSec;
  }
}

export const SVF_MODE = {
  LOWPASS: 0,
  BANDPASS: 1,
  BANDPASS_NORM: 2,
  HIGHPASS: 3,
  NOTCH: 4,
  BELL: 5,
  HIGH_SHELF: 6,
  LOW_SHELF: 7
} as const;

export type SvfMode = (typeof SVF_MODE)[keyof typeof SVF_MODE];

/**
 * Andy Simper (Cytomic) Linear Trapezoidal Integrated Zero-Delay Feedback SVF.
 * -Simultaneous LP / BP / HP outputs in a single pass (`stepMulti`).
 * -Click-free rapid cutoff/Q/gain modulation (eliminates TDF-II zipper spikes).
 * -Built-in `|ic| < 1e-15 ? 0 : ic` anti-denormal flush.
 */
export class CytomicSvf {
  private g = 0.1;
  private k = 1.0;
  private a1 = 1 / (1 + 0.1 * 1.1);
  private a2 = 0.1 * this.a1;
  private a3 = 0.1 * this.a2;
  private m0 = 0;
  private m1 = 0;
  private m2 = 1;

  private ic1eq = 0;
  private ic2eq = 0;

  public lp = 0;
  public bp = 0;
  public hp = 0;

  public reset(): void {
    this.ic1eq = 0;
    this.ic2eq = 0;
    this.lp = 0;
    this.bp = 0;
    this.hp = 0;
  }

  private updateKernel(g: number, k: number): void {
    this.g = g;
    this.k = k;
    this.a1 = 1 / (1 + g * (g + k));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
  }

  public setLowpass(fcHz: number, q: number, sr: number): void {
    const fc = clamp(fcHz, 12, sr * 0.44);
    const k = 1 / clamp(q, 0.25, 18);
    const g = Math.tan((Math.PI * fc) / sr);
    this.updateKernel(g, k);
    this.m0 = 0;
    this.m1 = 0;
    this.m2 = 1;
  }

  public setHighpass(fcHz: number, q: number, sr: number): void {
    const fc = clamp(fcHz, 10, sr * 0.44);
    const k = 1 / clamp(q, 0.25, 18);
    const g = Math.tan((Math.PI * fc) / sr);
    this.updateKernel(g, k);
    this.m0 = 1;
    this.m1 = -k;
    this.m2 = -1;
  }

  /** Constant-skirt bandpass (peak gain = Q). */
  public setBandpass(fcHz: number, q: number, sr: number): void {
    const fc = clamp(fcHz, 14, sr * 0.44);
    const k = 1 / clamp(q, 0.25, 18);
    const g = Math.tan((Math.PI * fc) / sr);
    this.updateKernel(g, k);
    this.m0 = 0;
    this.m1 = 1;
    this.m2 = 0;
  }

  /** Unity-peak (0 dB peak) normalized bandpass. */
  public setBandpassNorm(fcHz: number, q: number, sr: number): void {
    const fc = clamp(fcHz, 14, sr * 0.44);
    const k = 1 / clamp(q, 0.25, 18);
    const g = Math.tan((Math.PI * fc) / sr);
    this.updateKernel(g, k);
    this.m0 = 0;
    this.m1 = k;
    this.m2 = 0;
  }

  public setBell(fcHz: number, q: number, gainDb: number, sr: number): void {
    const fc = clamp(fcHz, 18, sr * 0.44);
    const safeQ = clamp(q, 0.25, 18);
    const A = Math.pow(10, clamp(gainDb, -24, 18) / 40);
    const g = Math.tan((Math.PI * fc) / sr);
    const k = 1 / (safeQ * A);
    this.updateKernel(g, k);
    this.m0 = 1;
    this.m1 = k * (A * A - 1);
    this.m2 = 0;
  }

  public setHighShelf(fcHz: number, gainDb: number, sr: number, q = INV_SQRT2): void {
    const fc = clamp(fcHz, 120, sr * 0.44);
    const A = Math.pow(10, clamp(gainDb, -24, 18) / 40);
    const g = Math.tan((Math.PI * fc) / sr) * Math.sqrt(A);
    const k = 1 / clamp(q, 0.3, 4);
    this.updateKernel(g, k);
    this.m0 = A * A;
    this.m1 = k * (1 - A) * A;
    this.m2 = 1 - A * A;
  }

  public setLowShelf(fcHz: number, gainDb: number, sr: number, q = INV_SQRT2): void {
    const fc = clamp(fcHz, 20, sr * 0.44);
    const A = Math.pow(10, clamp(gainDb, -24, 18) / 40);
    const g = Math.tan((Math.PI * fc) / sr) / Math.sqrt(A);
    const k = 1 / clamp(q, 0.3, 4);
    this.updateKernel(g, k);
    this.m0 = 1;
    this.m1 = k * (A - 1);
    this.m2 = A * A - 1;
  }

  /**
   * Computes LP, BP, HP simultaneously into `this.lp`, `this.bp`, `this.hp` (zero allocation)
   * and returns the configured mode output.
   */
  public stepMulti(v0: number): number {
    const v3 = v0 - this.ic2eq;
    const v1 = this.a1 * this.ic1eq + this.a2 * v3;
    const v2 = this.ic2eq + this.a2 * this.ic1eq + this.a3 * v3;

    const n1 = 2 * v1 - this.ic1eq;
    const n2 = 2 * v2 - this.ic2eq;
    this.ic1eq = n1 > -DENORMAL_EPS && n1 < DENORMAL_EPS ? 0 : n1;
    this.ic2eq = n2 > -DENORMAL_EPS && n2 < DENORMAL_EPS ? 0 : n2;

    this.lp = v2;
    this.bp = v1;
    this.hp = v0 - this.k * v1 - v2;
    return this.m0 * v0 + this.m1 * v1 + this.m2 * v2;
  }

  /** Fast single-output filter step. */
  public process(v0: number): number {
    const v3 = v0 - this.ic2eq;
    const v1 = this.a1 * (this.ic1eq + this.g * v3);
    const v2 = this.ic2eq + this.g * v1;

    const n1 = 2 * v1 - this.ic1eq;
    const n2 = 2 * v2 - this.ic2eq;
    this.ic1eq = n1 > -DENORMAL_EPS && n1 < DENORMAL_EPS ? 0 : n1;
    this.ic2eq = n2 > -DENORMAL_EPS && n2 < DENORMAL_EPS ? 0 : n2;

    return this.m0 * v0 + this.m1 * v1 + this.m2 * v2;
  }
}

/**
 * Paul Kellet 7-pole Pink Noise + Leaky Integrator Brown Noise generator.
 * Stores latest `white`, `pink`, `brown` directly on instance fields (zero heap allocation).
 */
export class PinkBrownCore {
  public readonly rng: FastRng;
  private b0 = 0;
  private b1 = 0;
  private b2 = 0;
  private b3 = 0;
  private b4 = 0;
  private b5 = 0;
  private b6 = 0;

  public white = 0;
  public pink = 0;
  public brown = 0;

  constructor(seed: number, warmupSteps = 128) {
    this.rng = new FastRng(seed);
    for (let i = 0; i < warmupSteps; i++) {
      this.step();
    }
  }

  public step(): number {
    const w = this.rng.nextSigned();
    this.white = w;

    this.b0 = 0.99886 * this.b0 + w * 0.0555179;
    this.b1 = 0.99332 * this.b1 + w * 0.0750759;
    this.b2 = 0.96900 * this.b2 + w * 0.1538520;
    this.b3 = 0.86650 * this.b3 + w * 0.3104856;
    this.b4 = 0.55000 * this.b4 + w * 0.5329522;
    this.b5 = -0.7616 * this.b5 - w * 0.0168980;
    const p = (this.b0 + this.b1 + this.b2 + this.b3 + this.b4 + this.b5 + this.b6 + w * 0.5362) * 0.105;
    this.b6 = w * 0.115926;

    let br = 0.989 * this.brown + w * 0.088;
    if (br > 2.4) br = 2.4;
    else if (br < -2.4) br = -2.4;
    this.pink = p > -DENORMAL_EPS && p < DENORMAL_EPS ? 0 : p;
    this.brown = br > -DENORMAL_EPS && br < DENORMAL_EPS ? 0 : br;
    return this.pink;
  }
}

/**
 * Mean-reverting Ornstein-Uhlenbeck stochastic drift oscillator.
 */
export class OuDrift {
  private readonly rng: FastRng;
  public value: number;
  private readonly mean: number;
  private readonly tauSec: number;
  private readonly sigma: number;
  private readonly minVal: number;
  private readonly maxVal: number;

  constructor(
    seed: number,
    mean = 0,
    tauSec = 12.0,
    sigma = 0.35,
    minVal = -1,
    maxVal = 1
  ) {
    this.rng = new FastRng(seed);
    this.mean = mean;
    this.tauSec = Math.max(0.05, tauSec);
    this.sigma = sigma;
    this.minVal = minVal;
    this.maxVal = maxVal;
    this.value = clamp(mean + this.rng.nextSigned() * sigma * 0.25, minVal, maxVal);
  }

  public step(dtSec: number): number {
    const alpha = clamp(dtSec / (this.tauSec + dtSec), 0, 1);
    const diff = this.sigma * Math.sqrt(2 * alpha) * this.rng.nextApproxGauss();
    let next = this.value + alpha * (this.mean - this.value) + diff;
    if (next > this.maxVal) {
      next = this.maxVal - (next - this.maxVal) * 0.35;
    } else if (next < this.minVal) {
      next = this.minVal + (this.minVal - next) * 0.35;
    }
    this.value = clamp(flushDenorm(next), this.minVal, this.maxVal);
    return this.value;
  }
}

/**
 * 4-Layer Coprime Irrational Time-Constant Macro Weather State (9.7s / 43.3s / 197.9s / 761.3s).
 * Orthogonal Masking Invariant:
 * - Modulates >220 Hz raindrop density, wind gusts, and canopy swell so soundscape never repeats.
 * - Strictly exempts <160 Hz anti-footstep sub-bed from negative attenuation (`subComplementGain >= 1.0`).
 */
export class MacroWeatherState {
  private readonly ouMicro: OuDrift;  // 9.7s
  private readonly ouMeso: OuDrift;   // 43.3s
  private readonly ouSynop: OuDrift;  // 197.9s
  private readonly ouEpoch: OuDrift;  // 761.3s

  public gust01 = 0.52;
  public rainDensityMult = 1.0;
  public windSpeedMps = 8.2;
  public subComplementGain = 1.015;

  constructor(seed = 0x57454154) {
    this.ouMicro = new OuDrift(seed ^ 0x1111, 0, 9.7, 0.42, -1, 1);
    this.ouMeso = new OuDrift(seed ^ 0x2222, 0, 43.3, 0.45, -1, 1);
    this.ouSynop = new OuDrift(seed ^ 0x3333, 0, 197.9, 0.40, -1, 1);
    this.ouEpoch = new OuDrift(seed ^ 0x4444, 0, 761.3, 0.35, -1, 1);
  }

  public stepControl(dtSec: number, weatherIntensity01 = 0.65): void {
    const wInt = clamp(weatherIntensity01, 0.1, 1.0);
    const m0 = this.ouMicro.step(dtSec);
    const m1 = this.ouMeso.step(dtSec);
    const m2 = this.ouSynop.step(dtSec);
    const m3 = this.ouEpoch.step(dtSec);

    const raw = 0.30 * m0 + 0.34 * m1 + 0.22 * m2 + 0.14 * m3;
    const norm01 = clamp(0.5 + 0.48 * raw, 0.05, 0.98);
    // Positively skewed gust envelope for natural fluid intermittency
    const skewed = norm01 * norm01 * (0.65 + 0.35 * norm01);

    this.gust01 = clamp(0.18 + (0.35 + 0.55 * wInt) * skewed, 0.15, 1.0);
    this.rainDensityMult = clamp((0.62 + 0.76 * norm01) * (0.55 + 0.68 * wInt), 0.35, 1.65);
    this.windSpeedMps = clamp(3.8 + (5.5 + 9.2 * wInt) * (0.35 * norm01 + 0.65 * skewed), 3.6, 18.8);
    // Complementary slight lift when mid/high weather recedes; NEVER < 1.0!
    this.subComplementGain = 1.0 + 0.035 * Math.max(0, 0.55 - norm01);
  }
}

/**
 * Schroeder / Waveguide Short-Delay Allpass Diffuser with fractional linear delay read
 * and anti-denormal flush. Zero heap allocation after construction.
 */
export class AllpassStage {
  private readonly buf: Float32Array;
  private readonly maskOrLen: number;
  private writeIdx = 0;
  private delaySamples: number;
  public feedback: number;

  constructor(maxDelaySamples: number, initialDelaySamples: number, feedback = 0.5) {
    const cap = Math.max(8, Math.ceil(maxDelaySamples) + 4);
    this.buf = new Float32Array(cap);
    this.maskOrLen = cap;
    this.delaySamples = clamp(initialDelaySamples, 1, cap - 3);
    this.feedback = clamp(feedback, -0.85, 0.85);
  }

  public reset(): void {
    this.buf.fill(0);
    this.writeIdx = 0;
  }

  public setDelaySamples(samples: number): void {
    this.delaySamples = clamp(samples, 1, this.maskOrLen - 3);
  }

  public process(x: number): number {
    const len = this.maskOrLen;
    let readPos = this.writeIdx - this.delaySamples;
    if (readPos < 0) readPos += len;
    const i0 = Math.floor(readPos);
    const frac = readPos - i0;
    const i1 = i0 + 1 >= len ? 0 : i0 + 1;
    const delayed = this.buf[i0] + frac * (this.buf[i1] - this.buf[i0]);

    const g = this.feedback;
    const y = -g * x + delayed;
    const w = x + g * y;
    this.buf[this.writeIdx] = w > -DENORMAL_EPS && w < DENORMAL_EPS ? 0 : w;

    this.writeIdx++;
    if (this.writeIdx >= len) this.writeIdx = 0;
    return flushDenorm(y);
  }
}

/**
 * Click-free exponential one-pole parameter smoother with anti-denormal snap.
 */
export class OnePoleSmoother {
  public current: number;
  public target: number;
  private alpha: number;

  constructor(initialValue = 0, tauSec = 0.03, sr = 48000) {
    this.current = initialValue;
    this.target = initialValue;
    this.alpha = 1 - Math.exp(-1 / Math.max(1, tauSec * sr));
  }

  public setTau(tauSec: number, sr: number): void {
    this.alpha = 1 - Math.exp(-1 / Math.max(1, tauSec * sr));
  }

  public snap(value: number): void {
    this.current = value;
    this.target = value;
  }

  public setTarget(value: number): void {
    this.target = value;
  }

  public step(): number {
    const diff = this.target - this.current;
    if (diff > -DENORMAL_EPS && diff < DENORMAL_EPS) {
      this.current = this.target;
      return this.current;
    }
    this.current += this.alpha * diff;
    return this.current;
  }
}
