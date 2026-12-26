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
  INV_SQRT2,
  OnePoleSmoother,
  OuDrift,
  PinkBrownCore,
  QUARTER_PI
} from '../primitives';

/**
 * Andy Farnell Physical Dry-Wood Campfire (`campfire`) calibrated against Bilibili "自然音乐"
 * lakeside wood-fire field recording (`BV1Me4y1M7tZ`):
 * 1. Breathing convective buoyancy flame plume (56-180 Hz, variance-restored non-Gaussian flicker).
 * 2. Subtle wood-core pyrolysis steam & glowing-ember hiss (980-2250 Hz).
 * 3. Hawkes self-exciting clustered firewood crackles:
 *    - Ultra-short 0.25 ms bipolar acoustic-dipole wood-fiber fracture impulse (1.2-7.8 kHz crisp snap).
 *    - Coupled 460-5600 Hz resin-pocket & log-cavity modal burst particles.
 *    - Continuous C2 sleep-protection (`sleepProtect01`: 0 = crisp open hearth -> 1 = smooth warm glass door
 *      at 2.3 kHz, 0.24x density, 0.16 peak ceiling so sleepers are never startled).
 */
export class CampfireFarnellModule {
  private readonly sr: number;
  private readonly rng: FastRng;
  private readonly turbCore: PinkBrownCore;
  private readonly steamCoreL: PinkBrownCore;
  private readonly steamCoreR: PinkBrownCore;
  private readonly steamOu: OuDrift;
  private readonly flameOu: OuDrift;

  private readonly flickerLp = new CytomicSvf();
  private readonly plumeLp = new CytomicSvf();
  private readonly plumeHp = new CytomicSvf();
  private readonly hearthModeA = new CytomicSvf();
  private readonly hearthModeB = new CytomicSvf();

  private readonly steamBpL = new CytomicSvf();
  private readonly steamBpR = new CytomicSvf();

  private readonly snapHpL = new CytomicSvf();
  private readonly snapHpR = new CytomicSvf();
  private readonly snapWoodA_L = new CytomicSvf();
  private readonly snapWoodA_R = new CytomicSvf();
  private readonly snapWoodB_L = new CytomicSvf();
  private readonly snapWoodB_R = new CytomicSvf();

  private readonly doorLpL = new CytomicSvf();
  private readonly doorLpR = new CytomicSvf();
  private readonly doorCutoffSmoother: OnePoleSmoother;
  private readonly ceilSmoother: OnePoleSmoother;
  private lastAppliedDoorHz = 8600;

  private snapEnvL = 0;
  private snapPrevL = 0;
  private snapEnvR = 0;
  private snapPrevR = 0;
  private readonly snapDecayPerSample: number;
  private snapScale = 1.0;
  private sleepProtect01 = 0;

  private hawkesExc = 0;
  private readonly hawkesDecayPerSample: number;
  private crackleCheckSamples = 144;
  private readonly checkStepSamples: number;
  private readonly checkDtSec: number;

  private densityScale = 1.0;
  private steamGain = 0.34;
  private flameGain = 0.86;
  private readonly spawnDesc: SpawnParticleParams;

  constructor(sr = 48000, seed = 0x46495245) {
    this.sr = Math.max(8000, sr);
    this.rng = new FastRng(seed);
    this.turbCore = new PinkBrownCore(seed ^ 0x10203040);
    this.steamCoreL = new PinkBrownCore(seed ^ 0x50607080);
    this.steamCoreR = new PinkBrownCore(seed ^ 0x90a0b0c0);
    this.steamOu = new OuDrift(seed ^ 0x11223344, 0, 4.2, 0.42, -1, 1);
    this.flameOu = new OuDrift(seed ^ 0x55667788, 0, 5.8, 0.38, -1, 1);

    this.flickerLp.setLowpass(9.5, 0.68, this.sr);
    this.plumeLp.setLowpass(142, 0.72, this.sr);
    this.plumeHp.setHighpass(56, INV_SQRT2, this.sr);
    this.hearthModeA.setBandpassNorm(92, 1.15, this.sr);
    this.hearthModeB.setBandpassNorm(168, 1.10, this.sr);

    this.steamBpL.setBandpassNorm(1450, 0.75, this.sr);
    this.steamBpR.setBandpassNorm(1580, 0.75, this.sr);

    this.snapHpL.setHighpass(1250, 0.70, this.sr);
    this.snapHpR.setHighpass(1280, 0.70, this.sr);
    this.snapWoodA_L.setBandpassNorm(2450, 1.15, this.sr);
    this.snapWoodA_R.setBandpassNorm(2580, 1.15, this.sr);
    this.snapWoodB_L.setBandpassNorm(5350, 0.95, this.sr);
    this.snapWoodB_R.setBandpassNorm(5550, 0.95, this.sr);

    this.doorCutoffSmoother = new OnePoleSmoother(8600, 0.18, this.sr);
    this.ceilSmoother = new OnePoleSmoother(0.62, 0.18, this.sr);
    this.doorLpL.setLowpass(8600, INV_SQRT2, this.sr);
    this.doorLpR.setLowpass(8600, INV_SQRT2, this.sr);

    this.snapDecayPerSample = Math.exp(-1 / Math.max(2.0, 0.00025 * this.sr));
    this.hawkesDecayPerSample = Math.exp(-1 / (0.115 * this.sr));
    this.checkStepSamples = Math.max(16, Math.floor(0.0025 * this.sr));
    this.checkDtSec = this.checkStepSamples / this.sr;
    this.crackleCheckSamples = this.checkStepSamples;

    this.spawnDesc = {
      kind: PARTICLE_KIND.RESIN_CRACKLE,
      freqHz: 2200,
      q: 1.8,
      chirpHzPerSec: 0,
      amp: 0.2,
      attackSec: 0.00025,
      decayTauSec: 0.003,
      toneMix: 0,
      excDecaySec: 0.001,
      noiseLpAlpha: 0.8,
      impulseKick: 0.5,
      pan: 0,
      busId: PARTICLE_BUS.FIRE,
      sr: this.sr,
      sleepSensitive: true
    };
  }

  public reset(): void {
    this.flickerLp.reset();
    this.plumeLp.reset();
    this.plumeHp.reset();
    this.hearthModeA.reset();
    this.hearthModeB.reset();
    this.steamBpL.reset();
    this.steamBpR.reset();
    this.snapHpL.reset();
    this.snapHpR.reset();
    this.snapWoodA_L.reset();
    this.snapWoodA_R.reset();
    this.snapWoodB_L.reset();
    this.snapWoodB_R.reset();
    this.doorLpL.reset();
    this.doorLpR.reset();
    this.snapEnvL = 0;
    this.snapPrevL = 0;
    this.snapEnvR = 0;
    this.snapPrevR = 0;
    this.hawkesExc = 0;
  }

  public updateControl(dtSec: number, sleepProtectOrFlag: number | boolean): void {
    const sDrift = this.steamOu.step(dtSec);
    const fDrift = this.flameOu.step(dtSec);

    const sp =
      typeof sleepProtectOrFlag === 'boolean'
        ? sleepProtectOrFlag
          ? 1.0
          : 0.0
        : clamp(sleepProtectOrFlag, 0, 1);
    this.sleepProtect01 = sp;

    this.densityScale = 1.0 - 0.76 * sp;
    this.snapScale = 1.0 - 0.80 * sp;
    this.doorCutoffSmoother.setTarget(8600 * Math.pow(2250 / 8600, sp));
    this.ceilSmoother.setTarget(0.62 - 0.46 * sp);

    const doorHz = this.doorCutoffSmoother.current;
    if (Math.abs(doorHz - this.lastAppliedDoorHz) > 12.0) {
      this.lastAppliedDoorHz = doorHz;
      this.doorLpL.setLowpass(doorHz, INV_SQRT2, this.sr);
      this.doorLpR.setLowpass(doorHz, INV_SQRT2, this.sr);
    }

    const steamCenter = clamp(1520 + 380 * sDrift, 980, 2250);
    this.steamBpL.setBandpassNorm(steamCenter * 0.96, 0.75, this.sr);
    this.steamBpR.setBandpassNorm(steamCenter * 1.04, 0.75, this.sr);

    this.steamGain = clamp((0.26 + 0.14 * sDrift) * (0.94 - 0.40 * sp), 0.08, 0.44);
    this.flameGain = clamp(0.84 + 0.26 * fDrift, 0.54, 1.14);
  }

  private maybeSpawnHawkesCrackle(pool: SoaParticlePool): void {
    const muBaseHz = 1.65;
    const lambdaHz = clamp((muBaseHz + this.hawkesExc) * this.densityScale, 0.18, 16.5);
    const pFire = lambdaHz * this.checkDtSec;

    if (this.rng.next01() < pFire) {
      const excBoost = (this.sleepProtect01 > 0.5 ? 2.1 : 4.15) * this.densityScale;
      this.hawkesExc = Math.min(11.5, this.hawkesExc + excBoost);

      const u = this.rng.next01();
      const pan = this.rng.nextRange(-0.36, 0.44);
      const isBrittleSnap = u > 0.28;

      if (isBrittleSnap) {
        const theta = (pan + 1) * QUARTER_PI;
        const vAmp = this.rng.next01();
        const snapKick = (0.19 + 0.42 * vAmp * vAmp) * this.snapScale;
        this.snapEnvL = Math.min(1.25, this.snapEnvL + snapKick * Math.cos(theta));
        this.snapEnvR = Math.min(1.25, this.snapEnvR + snapKick * Math.sin(theta));
      }

      const freqHz = isBrittleSnap
        ? clamp(1400 + 4200 * u * u, 1400, 5600)
        : clamp(460 + 920 * (u / 0.28), 460, 1380);
      const decayTauSec = isBrittleSnap
        ? 0.0018 + 0.0034 * (1 - u)
        : 0.0058 + 0.0075 * (1 - u);
      const amp =
        (isBrittleSnap ? 0.21 + 0.24 * this.rng.next01() : 0.15 + 0.16 * this.rng.next01()) *
        (0.38 + 0.62 * this.snapScale);

      const d = this.spawnDesc;
      d.freqHz = freqHz;
      d.q = isBrittleSnap ? 1.55 + 1.15 * u : 2.1 + 0.9 * u;
      d.amp = amp;
      d.attackSec = (isBrittleSnap ? 0.00022 : 0.00038) + 0.0016 * this.sleepProtect01;
      d.decayTauSec = decayTauSec;
      d.excDecaySec = isBrittleSnap ? 0.00085 : 0.0018;
      d.noiseLpAlpha = (isBrittleSnap ? 0.86 : 0.54) * (1 - 0.52 * this.sleepProtect01);
      d.impulseKick = isBrittleSnap ? 0.62 : 0.44;
      d.pan = pan;
      d.sr = this.sr;
      pool.spawn(d);
    }
  }

  public step(
    pool: SoaParticlePool,
    fireParticleBusLR: Float32Array,
    weight: number,
    stereoWidth: number,
    outLR: Float32Array
  ): number {
    this.hawkesExc *= this.hawkesDecayPerSample;
    this.doorCutoffSmoother.step();
    const ceil = this.ceilSmoother.step();

    const busEnergy =
      Math.abs(fireParticleBusLR[0]) +
      Math.abs(fireParticleBusLR[1]) +
      this.snapEnvL +
      this.snapEnvR;

    if (weight < 0.001 && busEnergy < 1e-7) {
      outLR[0] = 0;
      outLR[1] = 0;
      return 0;
    }

    if (weight >= 0.001 && --this.crackleCheckSamples <= 0) {
      this.crackleCheckSamples = this.checkStepSamples;
      this.maybeSpawnHawkesCrackle(pool);
    }

    this.turbCore.step();
    const flicker = this.flickerLp.process(this.turbCore.white * 28.0);
    const fPos = flicker > 0 ? flicker : 0;
    const fSq = flicker * flicker;
    const nonGaussEnv = clamp(0.12 + 1.85 * fSq + 0.95 * fPos * fSq, 0.08, 1.55);

    const rawPlume =
      this.plumeHp.process(this.plumeLp.process(this.turbCore.brown * 0.76 + this.turbCore.pink * 0.24)) *
      nonGaussEnv;
    const plumeMono =
      (rawPlume * 0.52 +
        this.hearthModeA.process(rawPlume) * 0.34 +
        this.hearthModeB.process(rawPlume) * 0.26) *
      this.flameGain *
      0.27 *
      weight;

    const sPinkL = this.steamCoreL.step();
    const sPinkR = this.steamCoreR.step();
    const stL =
      this.steamBpL.process(sPinkL * 0.62 + this.steamCoreL.white * 0.38) *
      this.steamGain *
      0.062 *
      weight;
    const stR =
      this.steamBpR.process(sPinkR * 0.62 + this.steamCoreR.white * 0.38) *
      this.steamGain *
      0.062 *
      weight;

    this.snapEnvL *= this.snapDecayPerSample;
    this.snapEnvR *= this.snapDecayPerSample;
    if (this.snapEnvL < DENORMAL_EPS) this.snapEnvL = 0;
    if (this.snapEnvR < DENORMAL_EPS) this.snapEnvR = 0;

    const dipoleL = (this.snapEnvL - this.snapPrevL * 0.84) * (1.0 + 0.45 * this.steamCoreL.white);
    const dipoleR = (this.snapEnvR - this.snapPrevR * 0.84) * (1.0 + 0.45 * this.steamCoreR.white);
    this.snapPrevL = this.snapEnvL;
    this.snapPrevR = this.snapEnvR;

    const fracL =
      this.snapHpL.process(dipoleL) * 0.58 +
      this.snapWoodA_L.process(dipoleL) * 0.48 +
      this.snapWoodB_L.process(dipoleL) * 0.52;
    const fracR =
      this.snapHpR.process(dipoleR) * 0.58 +
      this.snapWoodA_R.process(dipoleR) * 0.48 +
      this.snapWoodB_R.process(dipoleR) * 0.52;

    const crkLpL = this.doorLpL.process(fireParticleBusLR[0] * 0.92 + fracL * 1.15);
    const crkLpR = this.doorLpR.process(fireParticleBusLR[1] * 0.92 + fracR * 1.15);

    const safeCeil = Math.max(0.05, ceil);
    const crkSafeL = safeCeil * fastTanh(crkLpL / safeCeil) * weight;
    const crkSafeR = safeCeil * fastTanh(crkLpR / safeCeil) * weight;

    const midHighL = stL + crkSafeL;
    const midHighR = stR + crkSafeR;
    const mid = 0.5 * (midHighL + midHighR);
    const side = 0.5 * (midHighL - midHighR) * stereoWidth * 0.78;

    outLR[0] = plumeMono + mid + side;
    outLR[1] = plumeMono + mid - side;
    return plumeMono;
  }
}
