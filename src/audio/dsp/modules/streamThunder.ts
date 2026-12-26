import {
  PARTICLE_BUS,
  PARTICLE_KIND,
  type SoaParticlePool,
  type SpawnParticleParams
} from '../particlePool';
import {
  AllpassStage,
  clamp,
  CytomicSvf,
  DENORMAL_EPS,
  FastRng,
  fastTanh,
  INV_SQRT2,
  OuDrift,
  PinkBrownCore,
  QUARTER_PI
} from '../primitives';

const BUBBLE_SLOTS = 16;
const BUBBLE_BINS = 24;
const INV_255 = 1 / 255;

const STREAM_EXP_LUT = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  STREAM_EXP_LUT[i] = -Math.log(1 - (i + 0.5) / 256);
}

function sampleStreamExp(rng: FastRng): number {
  const u = rng.nextU32();
  return STREAM_EXP_LUT[u & 255] * (0.88 + 0.24 * (((u >>> 8) & 255) * INV_255));
}

function fastPanL(pan: number): number {
  const x = 0.5 * (1 - pan);
  return x * (1.555 - 0.555 * x * x);
}

function fastPanR(pan: number): number {
  const x = 0.5 * (1 + pan);
  return x * (1.555 - 0.555 * x * x);
}

/**
 * Mountain Stream (`mountain-stream`) calibrated against Bilibili "自然音乐" mountain spring
 * (`BV1gz4y1e7eu`: Centroid ~2176 Hz, R85 ~3428 Hz, R95 ~5982 Hz, Kurt ~22, ICC_Mid ~0.75):
 * - Wideband rippling water-over-stones bed (340-5200 Hz, 6-14 Hz liquid eddy modulation, zero sub mud).
 * - In-module 16-slot Zero-GC van den Doel chirping Minnaert micro-bubble bank (30-56 clustered bubbles/sec,
 *   640-3100 Hz, 2.0-6.8 ms decay, natural +13% upward pitch chirp, zero xylophone tonality) +
 *   crisp stone-splashlet bursts via SoaParticlePool.
 * - Smooth sleep-protection HF softening (`5200 -> 2850 Hz` & reduced splash crest during deep sleep).
 */
export class MountainStreamModule {
  private readonly sr: number;
  private readonly rng: FastRng;
  private readonly waterL: PinkBrownCore;
  private readonly waterR: PinkBrownCore;
  private readonly flowOu: OuDrift;
  private readonly eddyOu: OuDrift;

  private readonly ripLpL = new CytomicSvf();
  private readonly ripLpR = new CytomicSvf();
  private readonly bedHpL = new CytomicSvf();
  private readonly bedHpR = new CytomicSvf();
  private readonly bedBpL = new CytomicSvf();
  private readonly bedBpR = new CytomicSvf();
  private readonly bedLpL = new CytomicSvf();
  private readonly bedLpR = new CytomicSvf();

  // Crisp water-over-pebble splash micro-shaper (boosts authentic liquid sparkle & kurtosis)
  private readonly splashBpL = new CytomicSvf();
  private readonly splashBpR = new CytomicSvf();
  private splashEnvL = 0;
  private splashEnvR = 0;
  private readonly splashDecay: number;

  private readonly rockApL: AllpassStage;
  private readonly rockApR: AllpassStage;

  // Precomputed 24-bin van den Doel bubble tables (zero Math.sin/exp in step())
  private readonly binEps = new Float32Array(BUBBLE_BINS);
  private readonly binChirp = new Float32Array(BUBBLE_BINS);
  private readonly binDecay = new Float32Array(BUBBLE_BINS);

  // 16-slot Zero-GC in-module Minnaert chirping bubble bank
  private readonly bAct = new Uint8Array(BUBBLE_SLOTS);
  private readonly bSin = new Float32Array(BUBBLE_SLOTS);
  private readonly bCos = new Float32Array(BUBBLE_SLOTS);
  private readonly bEps = new Float32Array(BUBBLE_SLOTS);
  private readonly bChirp = new Float32Array(BUBBLE_SLOTS);
  private readonly bEnv = new Float32Array(BUBBLE_SLOTS);
  private readonly bDec = new Float32Array(BUBBLE_SLOTS);
  private readonly bAmp = new Float32Array(BUBBLE_SLOTS);
  private readonly bPanL = new Float32Array(BUBBLE_SLOTS);
  private readonly bPanR = new Float32Array(BUBBLE_SLOTS);
  private nextBubbleSlot = 0;

  private readonly spawnDesc: SpawnParticleParams;
  private bubbleCountdown = 600;
  private splashCountdown = 2400;
  private clusterRem = 0;
  private flowMod = 1.0;
  private deepSoftFactor = 0;
  private lastAppliedDeep = -1;

  constructor(sr = 48000, seed = 0x5354524d) {
    this.sr = Math.max(8000, sr);
    this.rng = new FastRng(seed);
    this.waterL = new PinkBrownCore(seed ^ 0x22446688);
    this.waterR = new PinkBrownCore(seed ^ 0x88664422);
    this.flowOu = new OuDrift(seed ^ 0x1357, 0, 7.8, 0.34, -1, 1);
    this.eddyOu = new OuDrift(seed ^ 0x2468, 1520, 10.5, 220, 1180, 1920);

    this.ripLpL.setLowpass(8.5, 0.70, this.sr);
    this.ripLpR.setLowpass(10.2, 0.70, this.sr);
    this.bedHpL.setHighpass(330, 0.66, this.sr);
    this.bedHpR.setHighpass(348, 0.66, this.sr);
    this.bedBpL.setBandpassNorm(1520, 0.74, this.sr);
    this.bedBpR.setBandpassNorm(1610, 0.74, this.sr);
    this.bedLpL.setLowpass(5250, 0.65, this.sr);
    this.bedLpR.setLowpass(5450, 0.65, this.sr);

    this.splashBpL.setBandpassNorm(2450, 0.92, this.sr);
    this.splashBpR.setBandpassNorm(2620, 0.92, this.sr);
    this.splashDecay = Math.exp(-1 / Math.max(4.0, 0.0022 * this.sr));

    const apL = Math.round(0.0023 * this.sr);
    const apR = Math.round(0.0039 * this.sr);
    this.rockApL = new AllpassStage(apL + 8, apL, 0.38);
    this.rockApR = new AllpassStage(apR + 8, apR, 0.38);

    this.spawnDesc = {
      kind: PARTICLE_KIND.MINNAERT_BUBBLE,
      freqHz: 1100,
      q: 3.2,
      chirpHzPerSec: 32000,
      chirpTauSec: 0.0038,
      amp: 0.04,
      attackSec: 0.0005,
      decayTauSec: 0.0045,
      toneMix: 0.22,
      excDecaySec: 0.0016,
      noiseLpAlpha: 0.64,
      impulseKick: 0.26,
      pan: 0,
      busId: PARTICLE_BUS.MAIN,
      sr: this.sr,
      sleepSensitive: false
    };

    this.rebuildBubbleTables(0);
  }

  private rebuildBubbleTables(d: number): void {
    this.lastAppliedDeep = d;
    const fMin = 580 - 100 * d;
    const fMax = 3050 - 1200 * d;
    const logRatio = Math.log(fMax / fMin);
    for (let b = 0; b < BUBBLE_BINS; b++) {
      const frac = b / (BUBBLE_BINS - 1);
      const f0 = fMin * Math.exp(logRatio * frac);
      const tau = clamp(5.2 / (Math.PI * f0), 0.0019, 0.0066);
      this.binEps[b] = 2 * Math.sin((Math.PI * f0) / this.sr);
      // Authentic Minnaert +13% upward pitch chirp as bubble rises toward free surface
      this.binChirp[b] = (2 * Math.PI * ((f0 * 0.13) / tau)) / (this.sr * this.sr);
      this.binDecay[b] = Math.exp(-1 / Math.max(6.0, tau * this.sr));
    }
    const lpHz = 5250 - 2300 * d;
    this.bedLpL.setLowpass(lpHz, 0.65, this.sr);
    this.bedLpR.setLowpass(lpHz * 1.03, 0.65, this.sr);
  }

  public reset(): void {
    this.ripLpL.reset();
    this.ripLpR.reset();
    this.bedHpL.reset();
    this.bedHpR.reset();
    this.bedBpL.reset();
    this.bedBpR.reset();
    this.bedLpL.reset();
    this.bedLpR.reset();
    this.splashBpL.reset();
    this.splashBpR.reset();
    this.rockApL.reset();
    this.rockApR.reset();
    this.bAct.fill(0);
    this.bEnv.fill(0);
    this.splashEnvL = 0;
    this.splashEnvR = 0;
  }

  public updateControl(dtSec: number, deepSleepFactor01: number): void {
    const fl = this.flowOu.step(dtSec);
    const fEddy = this.eddyOu.step(dtSec);
    this.deepSoftFactor = clamp(deepSleepFactor01, 0, 1);
    this.flowMod = clamp(1.0 + 0.22 * fl, 0.72, 1.32);

    this.bedBpL.setBandpassNorm(fEddy * 0.97, 0.74, this.sr);
    this.bedBpR.setBandpassNorm(fEddy * 1.03, 0.74, this.sr);

    if (Math.abs(this.deepSoftFactor - this.lastAppliedDeep) > 0.015) {
      this.rebuildBubbleTables(this.deepSoftFactor);
    }
  }

  private spawnMicroBubble(weight: number): void {
    const id = this.nextBubbleSlot;
    this.nextBubbleSlot = (this.nextBubbleSlot + 1) & (BUBBLE_SLOTS - 1);
    const u = this.rng.next01();
    const bin = Math.min(BUBBLE_BINS - 1, Math.floor(u * u * BUBBLE_BINS));
    this.bSin[id] = 0;
    this.bCos[id] = 1;
    this.bEps[id] = this.binEps[bin];
    this.bChirp[id] = this.binChirp[bin];
    this.bEnv[id] = 1.0;
    this.bDec[id] = this.binDecay[bin];
    const soft = 1 - 0.42 * this.deepSoftFactor;
    this.bAmp[id] =
      (0.036 + 0.092 * (1 - u) * (1 - u)) * this.rng.nextRange(0.55, 1.25) * weight * soft;
    const pan = this.rng.nextRange(-0.52, 0.52);
    this.bPanL[id] = fastPanL(pan);
    this.bPanR[id] = fastPanR(pan);
    this.bAct[id] = 1;
  }

  public step(
    pool: SoaParticlePool,
    weight: number,
    stereoWidth: number,
    outExtLR: Float32Array
  ): void {
    if (weight < 0.001) {
      outExtLR[0] = 0;
      outExtLR[1] = 0;
      return;
    }

    // 1. Clustered van den Doel chirping micro-bubbles (organic ~36-52 bubbles/sec, zero pool load!)
    if (--this.bubbleCountdown <= 0) {
      this.spawnMicroBubble(weight);
      if (this.clusterRem > 0) {
        this.clusterRem--;
        this.bubbleCountdown = Math.max(18, Math.floor(this.rng.nextRange(0.003, 0.011) * this.sr));
      } else {
        if (this.rng.next01() < 0.42) {
          this.clusterRem = 1 + (this.rng.nextU32() % 3);
        }
        const rate = 38.0 * this.flowMod * (1 - 0.35 * this.deepSoftFactor);
        const dt = (0.18 + 0.82 * sampleStreamExp(this.rng)) / Math.max(8, rate);
        this.bubbleCountdown = Math.max(24, (dt * this.sr) | 0);
      }
    }

    // 2. Crisp water-over-stone splashlet bursts (drives sparkling Kurt ~12-22 like real stream)
    if (--this.splashCountdown <= 0) {
      const pan = this.rng.nextRange(-0.48, 0.48);
      const spAmp = (0.18 + 0.52 * this.rng.next01() * this.rng.next01()) * (1 - 0.48 * this.deepSoftFactor);
      this.splashEnvL = Math.min(1.4, this.splashEnvL + spAmp * fastPanL(pan));
      this.splashEnvR = Math.min(1.4, this.splashEnvR + spAmp * fastPanR(pan));

      // Occasional larger pebble-cavity glug via shared particlePool
      if (this.rng.next01() < 0.32) {
        const u = this.rng.next01();
        const f0 = 620 + (1850 - 750 * this.deepSoftFactor) * u * u;
        const d = this.spawnDesc;
        d.freqHz = f0;
        d.chirpHzPerSec = f0 * 0.14 / 0.0042;
        d.chirpTauSec = 0.0042;
        d.amp = (0.048 + 0.042 * (1 - u)) * weight * (1 - 0.40 * this.deepSoftFactor);
        d.attackSec = 0.00045 + 0.0012 * this.deepSoftFactor;
        d.decayTauSec = clamp(5.8 / (Math.PI * f0), 0.0024, 0.0068);
        d.toneMix = 0.28;
        d.noiseLpAlpha = 0.62 - 0.22 * this.deepSoftFactor;
        d.pan = pan;
        d.sr = this.sr;
        pool.spawn(d);
      }

      const spRate = 14.0 * this.flowMod * (1 - 0.35 * this.deepSoftFactor);
      const dt = (0.20 + 0.80 * sampleStreamExp(this.rng)) / Math.max(3, spRate);
      this.splashCountdown = Math.max(48, (dt * this.sr) | 0);
    }

    // 3. Rippling wideband water-over-stones bed
    const pL = this.waterL.step();
    const pR = this.waterR.step();
    const modL = clamp(1.0 + this.ripLpL.process(this.waterL.white * 3.6), 0.54, 1.56);
    const modR = clamp(1.0 + this.ripLpR.process(this.waterR.white * 3.6), 0.54, 1.56);

    const srcL = (pL * 0.64 + this.waterL.white * 0.18) * modL;
    const srcR = (pR * 0.64 + this.waterR.white * 0.18) * modR;

    const bedL =
      (this.bedLpL.process(this.bedHpL.process(srcL)) * 0.68 + this.bedBpL.process(srcL) * 0.42) *
      0.24 *
      this.flowMod *
      weight;
    const bedR =
      (this.bedLpR.process(this.bedHpR.process(srcR)) * 0.68 + this.bedBpR.process(srcR) * 0.42) *
      0.24 *
      this.flowMod *
      weight;

    // 4. Advance crisp splashlets & 16-slot chirping micro-bubble bank
    this.splashEnvL *= this.splashDecay;
    this.splashEnvR *= this.splashDecay;
    if (this.splashEnvL < DENORMAL_EPS) this.splashEnvL = 0;
    if (this.splashEnvR < DENORMAL_EPS) this.splashEnvR = 0;
    const spL = this.splashBpL.process(this.waterL.white * this.splashEnvL) * 0.24 * weight;
    const spR = this.splashBpR.process(this.waterR.white * this.splashEnvR) * 0.24 * weight;

    let bL = 0;
    let bR = 0;
    for (let id = 0; id < BUBBLE_SLOTS; id++) {
      if (this.bAct[id] === 0) continue;
      const e = this.bEnv[id] * this.bDec[id];
      this.bEnv[id] = e;
      if (e < 1e-4) {
        this.bAct[id] = 0;
        continue;
      }
      let eps = this.bEps[id] + this.bChirp[id];
      if (eps > 1.15) eps = 1.15;
      this.bEps[id] = eps;
      const s = this.bSin[id] + eps * this.bCos[id];
      const c = this.bCos[id] - eps * s;
      this.bSin[id] = s;
      this.bCos[id] = c;
      const v = s * e * this.bAmp[id];
      bL += v * this.bPanL[id];
      bR += v * this.bPanR[id];
    }

    const mixL = bedL + spL + bL;
    const mixR = bedR + spR + bR;
    const cavL = 0.74 * mixL + 0.26 * this.rockApL.process(mixL);
    const cavR = 0.74 * mixR + 0.26 * this.rockApR.process(mixR);

    // Cohesive natural creek spatial focus (ICC_Mid ~ 0.65-0.75)
    const mid = 0.5 * (cavL + cavR);
    const side = 0.5 * (cavL - cavR) * stereoWidth * 0.58;
    outExtLR[0] = mid + side;
    outExtLR[1] = mid - side;
  }
}

/**
 * Distant Cloud-Shielded Horizon Thunder (`distant-thunder`):
 * - >4 km shifted-Poisson 3-lobe overlapping slow envelope, STRICTLY enforcing `attack >= 480 ms`
 *   on every lobe (zero sharp lightning cracks!).
 * - Atmospheric acoustic dispersion ZDF-SVF lowpass sweeping downward `420 Hz -> 60 Hz`
 *   (restores realistic upper-cloud horizon roll before low-frequency absorption tail).
 * - Dedicated internal 4x4 Householder multipath cloud-scattering network.
 */
export class DistantThunderModule {
  private readonly sr: number;
  private readonly rng: FastRng;
  private readonly rumbleCore: PinkBrownCore;

  private readonly sweepLp = new CytomicSvf();
  private readonly subHp = new CytomicSvf();

  private readonly lobeStartSample = new Int32Array(3);
  private readonly lobeAttackSamples = new Int32Array(3);
  private readonly lobeTotalSamples = new Int32Array(3);
  private readonly lobeAmp = new Float32Array(3);

  private eventSample = 0;
  private eventTotalSamples = 0;
  private eventActive = false;
  private nextEventCountdown: number;
  private panL = INV_SQRT2;
  private panR = INV_SQRT2;
  private sweepUpdateCounter = 0;

  private readonly d0: Float32Array;
  private readonly d1: Float32Array;
  private readonly d2: Float32Array;
  private readonly d3: Float32Array;
  private i0 = 0;
  private i1 = 0;
  private i2 = 0;
  private i3 = 0;
  private tailEnergy = 0;

  constructor(sr = 48000, seed = 0x54484e44) {
    this.sr = Math.max(8000, sr);
    this.rng = new FastRng(seed);
    this.rumbleCore = new PinkBrownCore(seed ^ 0x77665544);

    this.sweepLp.setLowpass(420, 0.85, this.sr);
    this.subHp.setHighpass(40, INV_SQRT2, this.sr);

    const scale = this.sr / 48000;
    this.d0 = new Float32Array(Math.max(64, Math.round(1103 * scale)));
    this.d1 = new Float32Array(Math.max(64, Math.round(1777 * scale)));
    this.d2 = new Float32Array(Math.max(64, Math.round(2549 * scale)));
    this.d3 = new Float32Array(Math.max(64, Math.round(3793 * scale)));

    this.nextEventCountdown = Math.floor(this.rng.nextRange(3.5, 8.5) * this.sr);
  }

  public reset(): void {
    this.sweepLp.reset();
    this.subHp.reset();
    this.d0.fill(0);
    this.d1.fill(0);
    this.d2.fill(0);
    this.d3.fill(0);
    this.i0 = 0;
    this.i1 = 0;
    this.i2 = 0;
    this.i3 = 0;
    this.eventActive = false;
    this.tailEnergy = 0;
  }

  private triggerThreeLobeRumble(): void {
    const sr = this.sr;
    const rng = this.rng;

    let maxEnd = 0;
    let offsetSec = 0;
    for (let k = 0; k < 3; k++) {
      // STRICT sleep-safety invariant: every lobe attack >= 450 ms (480 - 780 ms)!
      const atkSec = rng.nextRange(0.48, 0.78);
      const decSec = rng.nextRange(1.45, 2.55);
      const start = Math.floor(offsetSec * sr);
      const atk = Math.floor(atkSec * sr);
      const tot = atk + Math.floor(decSec * sr);

      this.lobeStartSample[k] = start;
      this.lobeAttackSamples[k] = atk;
      this.lobeTotalSamples[k] = tot;
      this.lobeAmp[k] = (k === 0 ? 1.0 : k === 1 ? 0.82 : 0.60) * rng.nextRange(0.82, 1.08);

      if (start + tot > maxEnd) maxEnd = start + tot;
      offsetSec += rng.nextRange(0.85, 1.45);
    }

    this.eventSample = 0;
    this.eventTotalSamples = maxEnd;
    this.eventActive = true;
    this.sweepLp.setLowpass(420, 0.85, sr);

    const pan = rng.nextRange(-0.56, 0.56);
    const theta = (pan + 1) * QUARTER_PI;
    this.panL = Math.cos(theta) * Math.SQRT2;
    this.panR = Math.sin(theta) * Math.SQRT2;
  }

  public step(weight: number, stereoWidth: number, outExtLR: Float32Array): number {
    if (weight < 0.001 && !this.eventActive && this.tailEnergy < 1e-8) {
      outExtLR[0] = 0;
      outExtLR[1] = 0;
      return 0;
    }

    if (!this.eventActive && weight >= 0.001) {
      if (--this.nextEventCountdown <= 0) {
        this.triggerThreeLobeRumble();
        this.nextEventCountdown = Math.floor(this.rng.nextShiftedPoisson(22, 16) * this.sr);
      }
    }

    let envSum = 0;
    if (this.eventActive) {
      const n = this.eventSample++;
      if (n >= this.eventTotalSamples) {
        this.eventActive = false;
      } else {
        for (let k = 0; k < 3; k++) {
          const local = n - this.lobeStartSample[k];
          const tot = this.lobeTotalSamples[k];
          if (local > 0 && local < tot) {
            const atk = this.lobeAttackSamples[k];
            let e: number;
            if (local < atk) {
              e = 0.5 * (1 - Math.cos((Math.PI * local) / atk));
            } else {
              const rem01 = (local - atk) / Math.max(1, tot - atk);
              e = 0.5 * (1 + Math.cos(Math.PI * rem01));
            }
            envSum += e * this.lobeAmp[k];
          }
        }
        envSum = Math.min(1.25, envSum);

        // Cloud-echo dispersion & atmospheric absorption LPF sweep: 420 Hz -> 60 Hz
        if ((++this.sweepUpdateCounter & 31) === 0) {
          const prog = clamp(n / Math.max(1, this.eventTotalSamples), 0, 1);
          const cutoffHz = 420 * Math.pow(60 / 420, prog);
          this.sweepLp.setLowpass(cutoffHz, 0.86, this.sr);
        }
      }
    }

    let dryRumble = 0;
    if (envSum > 1e-5) {
      this.rumbleCore.step();
      const nonLin = fastTanh(this.rumbleCore.brown * 1.45 + this.rumbleCore.pink * 0.65);
      dryRumble = this.subHp.process(this.sweepLp.process(nonLin)) * envSum * 0.38;
    }

    const r0 = this.d0[this.i0];
    const r1 = this.d1[this.i1];
    const r2 = this.d2[this.i2];
    const r3 = this.d3[this.i3];

    const sumHalf = 0.5 * (r0 + r1 + r2 + r3);
    const fb = 0.72;
    const h0 = (r0 - sumHalf) * fb + dryRumble;
    const h1 = (r1 - sumHalf) * fb + dryRumble * 0.85;
    const h2 = (r2 - sumHalf) * fb - dryRumble * 0.65;
    const h3 = (r3 - sumHalf) * fb - dryRumble * 0.50;

    this.d0[this.i0] = h0 > -DENORMAL_EPS && h0 < DENORMAL_EPS ? 0 : h0;
    this.d1[this.i1] = h1 > -DENORMAL_EPS && h1 < DENORMAL_EPS ? 0 : h1;
    this.d2[this.i2] = h2 > -DENORMAL_EPS && h2 < DENORMAL_EPS ? 0 : h2;
    this.d3[this.i3] = h3 > -DENORMAL_EPS && h3 < DENORMAL_EPS ? 0 : h3;

    if (++this.i0 >= this.d0.length) this.i0 = 0;
    if (++this.i1 >= this.d1.length) this.i1 = 0;
    if (++this.i2 >= this.d2.length) this.i2 = 0;
    if (++this.i3 >= this.d3.length) this.i3 = 0;

    this.tailEnergy = r0 * r0 + r1 * r1 + r2 * r2 + r3 * r3;

    const scatL = (dryRumble * 0.48 + (r0 - r2) * 0.36) * this.panL * weight;
    const scatR = (dryRumble * 0.48 + (r1 - r3) * 0.36) * this.panR * weight;

    const mid = 0.5 * (scatL + scatR);
    const side = 0.5 * (scatL - scatR) * stereoWidth;
    outExtLR[0] = mid + side;
    outExtLR[1] = mid - side;

    return (dryRumble * 0.25 + 0.10 * (r0 + r1)) * weight;
  }
}
