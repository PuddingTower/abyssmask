import {
  PARTICLE_BUS,
  PARTICLE_KIND,
  type SoaParticlePool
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

/**
 * Mountain Stream (`mountain-stream`):
 * - High-density power-law Minnaert bubble chorus cavity (a in [1.15, 4.8] mm => 680-2835 Hz,
 *   upward chirp glide) + shallow rock-cavity allpass waveguide diffusion + laminar water underbed.
 * - Automatically softens high-frequency bubble rate during deep-sleep.
 */
export class MountainStreamModule {
  private readonly sr: number;
  private readonly rng: FastRng;
  private readonly waterL: PinkBrownCore;
  private readonly waterR: PinkBrownCore;
  private readonly flowOu: OuDrift;

  private readonly bedHpL = new CytomicSvf();
  private readonly bedHpR = new CytomicSvf();
  private readonly bedBpL = new CytomicSvf();
  private readonly bedBpR = new CytomicSvf();
  private readonly bedLpL = new CytomicSvf();
  private readonly bedLpR = new CytomicSvf();

  private readonly rockApL: AllpassStage;
  private readonly rockApR: AllpassStage;

  private bubbleCountdownSamples = 200;
  private flowMod = 1.0;
  private deepSoftFactor = 0;

  constructor(sr = 48000, seed = 0x5354524d) {
    this.sr = Math.max(8000, sr);
    this.rng = new FastRng(seed);
    this.waterL = new PinkBrownCore(seed ^ 0x22446688);
    this.waterR = new PinkBrownCore(seed ^ 0x88664422);
    this.flowOu = new OuDrift(seed ^ 0x1357, 0, 9.2, 0.30, -1, 1);

    this.bedHpL.setHighpass(175, 0.66, this.sr);
    this.bedHpR.setHighpass(180, 0.66, this.sr);
    this.bedBpL.setBandpassNorm(460, 0.9, this.sr);
    this.bedBpR.setBandpassNorm(495, 0.9, this.sr);
    this.bedLpL.setLowpass(2650, INV_SQRT2, this.sr);
    this.bedLpR.setLowpass(2650, INV_SQRT2, this.sr);

    const apL = Math.round(0.0029 * this.sr);
    const apR = Math.round(0.0047 * this.sr);
    this.rockApL = new AllpassStage(apL + 8, apL, 0.46);
    this.rockApR = new AllpassStage(apR + 8, apR, 0.46);
  }

  public reset(): void {
    this.bedHpL.reset();
    this.bedHpR.reset();
    this.bedBpL.reset();
    this.bedBpR.reset();
    this.bedLpL.reset();
    this.bedLpR.reset();
    this.rockApL.reset();
    this.rockApR.reset();
  }

  public updateControl(dtSec: number, deepSleepFactor01: number): void {
    const fl = this.flowOu.step(dtSec);
    this.deepSoftFactor = clamp(deepSleepFactor01, 0, 1);
    this.flowMod = clamp(1.0 + 0.22 * fl, 0.68, 1.32);
    const lpHz = 2750 - 750 * this.deepSoftFactor;
    this.bedLpL.setLowpass(lpHz, INV_SQRT2, this.sr);
    this.bedLpR.setLowpass(lpHz, INV_SQRT2, this.sr);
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

    // Power-law Minnaert bubble chorus (~28 bubbles/s, skewed toward warm larger radii)
    if (--this.bubbleCountdownSamples <= 0) {
      const u = this.rng.next01();
      // Skew toward larger 2.2 - 4.8 mm bubbles (680 - 1500 Hz) for warm non-splashy brook tone
      const minMm = 1.18 + 0.55 * this.deepSoftFactor;
      const radiusMm = minMm + (4.8 - minMm) * Math.pow(u, 0.62);
      const f0 = clamp(3260 / radiusMm, 680, 2750);
      const durTau = 0.012 + 0.010 * (radiusMm / 4.8);
      const chirpHzPerSec = (f0 * 0.075) / durTau;

      pool.spawn({
        kind: PARTICLE_KIND.MINNAERT_BUBBLE,
        freqHz: f0,
        q: 5.8,
        chirpHzPerSec,
        amp: (0.016 + 0.018 * (radiusMm / 4.8)) * weight * (1 - 0.25 * this.deepSoftFactor),
        attackSec: 0.0018,
        decayTauSec: durTau,
        toneMix: 0.78,
        pan: this.rng.nextRange(-0.68, 0.68),
        busId: PARTICLE_BUS.MAIN,
        sr: this.sr
      });

      const rateHz = 26 * this.flowMod * (1 - 0.35 * this.deepSoftFactor);
      const dt = this.rng.nextShiftedPoisson(0.2 / rateHz, 0.8 / rateHz);
      this.bubbleCountdownSamples = Math.max(12, Math.floor(dt * this.sr));
    }

    // Laminar water underbed + shallow rock-cavity allpass diffusion
    const pL = this.waterL.step();
    const pR = this.waterR.step();

    const lamL = this.bedLpL.process(
      this.bedHpL.process(pL * 0.76 + this.waterL.brown * 0.20) * 0.62 +
        this.bedBpL.process(pL) * 0.38
    );
    const lamR = this.bedLpR.process(
      this.bedHpR.process(pR * 0.76 + this.waterR.brown * 0.20) * 0.62 +
        this.bedBpR.process(pR) * 0.38
    );

    const cavL = (0.64 * lamL + 0.36 * this.rockApL.process(lamL)) * 0.27 * this.flowMod * weight;
    const cavR = (0.64 * lamR + 0.36 * this.rockApR.process(lamR)) * 0.27 * this.flowMod * weight;

    const mid = 0.5 * (cavL + cavR);
    const side = 0.5 * (cavL - cavR) * stereoWidth;
    outExtLR[0] = mid + side;
    outExtLR[1] = mid - side;
  }
}

/**
 * Distant Cloud-Shielded Horizon Thunder (`distant-thunder`):
 * - >4 km shifted-Poisson 3-lobe overlapping slow envelope, STRICTLY enforcing `attack >= 450 ms`
 *   on every lobe (zero sharp lightning cracks!).
 * - Atmospheric acoustic absorption time-varying ZDF-SVF lowpass sweeping downward `240 Hz -> 58 Hz`.
 * - Dedicated internal 4x4 Householder multipath cloud-scattering network for vast horizon roll.
 */
export class DistantThunderModule {
  private readonly sr: number;
  private readonly rng: FastRng;
  private readonly rumbleCore: PinkBrownCore;

  private readonly sweepLp = new CytomicSvf();
  private readonly subHp = new CytomicSvf();

  // 3 overlapping slow lobes (zero allocation)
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

  // Dedicated 4x4 Householder multipath horizon scatter delays (~23, 37, 53, 79 ms)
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

    this.sweepLp.setLowpass(240, 0.85, this.sr);
    this.subHp.setHighpass(38, INV_SQRT2, this.sr);

    const scale = this.sr / 48000;
    this.d0 = new Float32Array(Math.max(64, Math.round(1103 * scale)));
    this.d1 = new Float32Array(Math.max(64, Math.round(1777 * scale)));
    this.d2 = new Float32Array(Math.max(64, Math.round(2549 * scale)));
    this.d3 = new Float32Array(Math.max(64, Math.round(3793 * scale)));

    // First distant roll arrives within 3.5 - 8.5s when enabled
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
    this.sweepLp.setLowpass(240, 0.85, sr);

    const pan = rng.nextRange(-0.52, 0.52);
    const theta = (pan + 1) * QUARTER_PI;
    this.panL = Math.cos(theta) * Math.SQRT2;
    this.panR = Math.sin(theta) * Math.SQRT2;
  }

  /**
   * Advances distant thunder roll. Writes stereo multipath horizon scatter into `outExtLR[0..1]`
   * and returns `<140 Hz` mono sub-rumble cognitive camouflage component.
   */
  public step(weight: number, stereoWidth: number, outExtLR: Float32Array): number {
    if (weight < 0.001 && !this.eventActive && this.tailEnergy < 1e-8) {
      outExtLR[0] = 0;
      outExtLR[1] = 0;
      return 0;
    }

    if (!this.eventActive && weight >= 0.001) {
      if (--this.nextEventCountdown <= 0) {
        this.triggerThreeLobeRumble();
        // Shifted-Poisson 22 - 58s horizon interval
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
              // Smooth raised-cosine attack (>= 480 ms, zero derivative discontinuity!)
              e = 0.5 * (1 - Math.cos((Math.PI * local) / atk));
            } else {
              const rem01 = (local - atk) / Math.max(1, tot - atk);
              e = 0.5 * (1 + Math.cos(Math.PI * rem01));
            }
            envSum += e * this.lobeAmp[k];
          }
        }
        envSum = Math.min(1.25, envSum);

        // Atmospheric dispersion & absorption LPF sweep: 240 Hz -> 58 Hz
        if ((++this.sweepUpdateCounter & 31) === 0) {
          const prog = clamp(n / Math.max(1, this.eventTotalSamples), 0, 1);
          const cutoffHz = 240 * Math.pow(58 / 240, prog);
          this.sweepLp.setLowpass(cutoffHz, 0.88, this.sr);
        }
      }
    }

    let dryRumble = 0;
    if (envSum > 1e-5) {
      this.rumbleCore.step();
      // Nonlinear brownian cloud-shear turbulence
      const nonLin = fastTanh(this.rumbleCore.brown * 1.65 + this.rumbleCore.pink * 0.45);
      dryRumble = this.subHp.process(this.sweepLp.process(nonLin)) * envSum * 0.42;
    }

    // 4x4 Householder multipath cloud-scattering network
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

    const scatL = (dryRumble * 0.45 + (r0 - r2) * 0.34) * this.panL * weight;
    const scatR = (dryRumble * 0.45 + (r1 - r3) * 0.34) * this.panR * weight;

    const mid = 0.5 * (scatL + scatR);
    const side = 0.5 * (scatL - scatR) * stereoWidth;
    outExtLR[0] = mid + side;
    outExtLR[1] = mid - side;

    return (dryRumble * 0.42 + 0.18 * (r0 + r1)) * weight;
  }
}
