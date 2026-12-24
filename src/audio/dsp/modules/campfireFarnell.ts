import {
  PARTICLE_BUS,
  PARTICLE_KIND,
  type SoaParticlePool
} from '../particlePool';
import {
  clamp,
  CytomicSvf,
  FastRng,
  fastTanh,
  INV_SQRT2,
  OnePoleSmoother,
  OuDrift,
  PinkBrownCore
} from '../primitives';

/**
 * Andy Farnell 3-Subsystem Physical Campfire (`campfire`):
 * 1. Low-frequency convective buoyancy plume licking (45-210 Hz, multiplicative non-Gaussian flicker).
 * 2. Wood-core pyrolysis steam hiss (650-2300 Hz, slow thermal O-U drift).
 * 3. Hawkes self-exciting clustered resin micro-crackles:
 *    - Enforces soft attack >= 3.0 ms (never single-sample Dirac clicks).
 *    - Dedicated fire sub-bus `fastTanh` soft limiter caps transient crest factor to prevent startling.
 *    - Sleep/shield protection: automatically drops cluster density to 0.28x and lowers
 *      glass stove-door lowpass to 1.45 kHz during deep-sleep / ramp / shield / alarm stages!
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

  private readonly doorLpL = new CytomicSvf();
  private readonly doorLpR = new CytomicSvf();
  private readonly doorCutoffSmoother: OnePoleSmoother;

  private hawkesExc = 0;
  private readonly hawkesDecayPerSample: number;
  private crackleCheckSamples = 240;
  private readonly checkStepSamples: number;
  private readonly checkDtSec: number;

  private densityScale = 1.0;
  private steamGain = 0.5;
  private flameGain = 0.88;
  private ctrlSubCounter = 0;

  constructor(sr = 48000, seed = 0x46495245) {
    this.sr = Math.max(8000, sr);
    this.rng = new FastRng(seed);
    this.turbCore = new PinkBrownCore(seed ^ 0x10203040);
    this.steamCoreL = new PinkBrownCore(seed ^ 0x50607080);
    this.steamCoreR = new PinkBrownCore(seed ^ 0x90a0b0c0);
    this.steamOu = new OuDrift(seed ^ 0x11223344, 0, 3.6, 0.42, -1, 1);
    this.flameOu = new OuDrift(seed ^ 0x55667788, 0, 6.8, 0.35, -1, 1);

    this.flickerLp.setLowpass(13.5, 0.65, this.sr);
    this.plumeLp.setLowpass(122, 0.72, this.sr);
    this.plumeHp.setHighpass(44, INV_SQRT2, this.sr);
    this.hearthModeA.setBandpassNorm(86, 1.35, this.sr);
    this.hearthModeB.setBandpassNorm(156, 1.25, this.sr);

    this.steamBpL.setBandpassNorm(1320, 0.88, this.sr);
    this.steamBpR.setBandpassNorm(1480, 0.88, this.sr);

    this.doorCutoffSmoother = new OnePoleSmoother(2850, 0.12, this.sr);
    this.doorLpL.setLowpass(2850, INV_SQRT2, this.sr);
    this.doorLpR.setLowpass(2850, INV_SQRT2, this.sr);

    this.hawkesDecayPerSample = Math.exp(-1 / (0.145 * this.sr));
    this.checkStepSamples = Math.max(24, Math.floor(0.004 * this.sr));
    this.checkDtSec = this.checkStepSamples / this.sr;
    this.crackleCheckSamples = this.checkStepSamples;
  }

  public reset(): void {
    this.flickerLp.reset();
    this.plumeLp.reset();
    this.plumeHp.reset();
    this.hearthModeA.reset();
    this.hearthModeB.reset();
    this.steamBpL.reset();
    this.steamBpR.reset();
    this.doorLpL.reset();
    this.doorLpR.reset();
    this.hawkesExc = 0;
  }

  public updateControl(dtSec: number, isProtectedSleepStage: boolean): void {
    const sDrift = this.steamOu.step(dtSec);
    const fDrift = this.flameOu.step(dtSec);

    this.densityScale = isProtectedSleepStage ? 0.28 : 1.15;
    this.doorCutoffSmoother.setTarget(isProtectedSleepStage ? 1450 : 2850);

    const steamCenter = clamp(1340 + 480 * sDrift, 650, 2300);
    this.steamBpL.setBandpassNorm(steamCenter * 0.96, 0.88, this.sr);
    this.steamBpR.setBandpassNorm(steamCenter * 1.04, 0.88, this.sr);

    this.steamGain = clamp((0.40 + 0.24 * sDrift) * (isProtectedSleepStage ? 0.65 : 1.0), 0.14, 0.72);
    this.flameGain = clamp(0.84 + 0.26 * fDrift, 0.56, 1.15);
  }

  private maybeSpawnHawkesCrackle(pool: SoaParticlePool): void {
    const muBaseHz = 2.05;
    const lambdaHz = clamp((muBaseHz + this.hawkesExc) * this.densityScale, 0.18, 12.5);
    const pFire = lambdaHz * this.checkDtSec;

    if (this.rng.next01() < pFire) {
      this.hawkesExc = Math.min(9.0, this.hawkesExc + 3.6 * this.densityScale);

      const u = this.rng.next01();
      const freqHz = clamp(540 + 1380 * Math.pow(u, 1.2), 500, 1940);
      const attackSec = 0.0031 + 0.0017 * this.rng.next01();
      const decayTauSec = 0.010 + 0.014 * (1 - u);
      const amp = (0.095 + 0.098 * this.rng.next01()) * (this.densityScale < 0.5 ? 0.72 : 1.0);

      pool.spawn({
        kind: PARTICLE_KIND.RESIN_CRACKLE,
        freqHz,
        q: 2.5 + 1.5 * u,
        chirpHzPerSec: -120,
        amp,
        attackSec,
        decayTauSec,
        toneMix: 0.08,
        impulseKick: 0.36,
        pan: this.rng.nextRange(-0.28, 0.42),
        busId: PARTICLE_BUS.FIRE,
        sr: this.sr,
        sleepSensitive: true
      });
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

    const doorHz = this.doorCutoffSmoother.step();
    if ((++this.ctrlSubCounter & 31) === 0) {
      this.doorLpL.setLowpass(doorHz, INV_SQRT2, this.sr);
      this.doorLpR.setLowpass(doorHz, INV_SQRT2, this.sr);
    }

    if (weight < 0.001 && Math.abs(fireParticleBusLR[0]) + Math.abs(fireParticleBusLR[1]) < 1e-7) {
      outLR[0] = 0;
      outLR[1] = 0;
      return 0;
    }

    if (weight >= 0.001 && --this.crackleCheckSamples <= 0) {
      this.crackleCheckSamples = this.checkStepSamples;
      this.maybeSpawnHawkesCrackle(pool);
    }

    this.turbCore.step();
    const flicker = this.flickerLp.process(this.turbCore.white * 2.6);
    const nonGaussEnv = 0.34 + 1.60 * flicker * flicker;
    const rawPlume = this.plumeHp.process(this.plumeLp.process(this.turbCore.brown)) * nonGaussEnv;
    const plumeMono =
      (rawPlume * 0.55 +
        this.hearthModeA.process(rawPlume) * 0.44 +
        this.hearthModeB.process(rawPlume) * 0.30) *
      this.flameGain *
      0.52 *
      weight;

    const stL = this.steamBpL.process(this.steamCoreL.step()) * this.steamGain * 0.18 * weight;
    const stR = this.steamBpR.process(this.steamCoreR.step()) * this.steamGain * 0.18 * weight;

    const crkLpL = this.doorLpL.process(fireParticleBusLR[0]);
    const crkLpR = this.doorLpR.process(fireParticleBusLR[1]);
    const crkSafeL = fastTanh(crkLpL * 2.55) * 0.44 * weight;
    const crkSafeR = fastTanh(crkLpR * 2.55) * 0.44 * weight;

    const midHighL = stL + crkSafeL;
    const midHighR = stR + crkSafeR;
    const mid = 0.5 * (midHighL + midHighR);
    const side = 0.5 * (midHighL - midHighR) * stereoWidth * 0.72;

    outLR[0] = plumeMono + mid + side;
    outLR[1] = plumeMono + mid - side;
    return plumeMono;
  }
}
