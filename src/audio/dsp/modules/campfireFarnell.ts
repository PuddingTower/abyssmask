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
 *    - Sleep/shield protection: automatically drops cluster density to 0.25-0.35x and lowers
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

  // Subsystem 1: Convective plume filters (14 Hz flicker * 95 Hz brown -> 82/148 Hz hearth cavity)
  private readonly flickerLp = new CytomicSvf();
  private readonly plumeLp = new CytomicSvf();
  private readonly plumeHp = new CytomicSvf();
  private readonly hearthModeA = new CytomicSvf();
  private readonly hearthModeB = new CytomicSvf();

  // Subsystem 2: Pyrolysis steam hiss bandpass
  private readonly steamBpL = new CytomicSvf();
  private readonly steamBpR = new CytomicSvf();

  // Subsystem 3: Glass stove-door lowpass on resin crackle sub-bus (2850 Hz -> 1450 Hz in deep/shield)
  private readonly doorLpL = new CytomicSvf();
  private readonly doorLpR = new CytomicSvf();
  private readonly doorCutoffSmoother: OnePoleSmoother;

  // Hawkes self-exciting point process state
  private hawkesExc = 0;
  private readonly hawkesDecayPerSample: number;
  private crackleCheckSamples = 240;
  private readonly checkStepSamples: number;
  private readonly checkDtSec: number;

  private densityScale = 1.0;
  private steamGain = 0.5;
  private flameGain = 0.85;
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
    this.plumeLp.setLowpass(115, 0.72, this.sr);
    this.plumeHp.setHighpass(44, INV_SQRT2, this.sr);
    this.hearthModeA.setBandpassNorm(84, 1.35, this.sr);
    this.hearthModeB.setBandpassNorm(152, 1.25, this.sr);

    this.steamBpL.setBandpassNorm(1320, 0.88, this.sr);
    this.steamBpR.setBandpassNorm(1480, 0.88, this.sr);

    this.doorCutoffSmoother = new OnePoleSmoother(2750, 0.12, this.sr);
    this.doorLpL.setLowpass(2750, INV_SQRT2, this.sr);
    this.doorLpR.setLowpass(2750, INV_SQRT2, this.sr);

    // Hawkes cluster memory tau ~ 145 ms
    this.hawkesDecayPerSample = Math.exp(-1 / (0.145 * this.sr));
    this.checkStepSamples = Math.max(24, Math.floor(0.004 * this.sr)); // 4 ms thinning grid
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

    // Sleep & morning shield protection: drop crackle density to 0.28x (within 0.25-0.35x)
    // and close glass stove-door lowpass down to 1450 Hz!
    this.densityScale = isProtectedSleepStage ? 0.28 : 1.0;
    this.doorCutoffSmoother.setTarget(isProtectedSleepStage ? 1450 : 2750);

    const steamCenter = clamp(1340 + 480 * sDrift, 650, 2300);
    this.steamBpL.setBandpassNorm(steamCenter * 0.96, 0.88, this.sr);
    this.steamBpR.setBandpassNorm(steamCenter * 1.04, 0.88, this.sr);

    this.steamGain = clamp((0.36 + 0.22 * sDrift) * (isProtectedSleepStage ? 0.68 : 1.0), 0.14, 0.65);
    this.flameGain = clamp(0.78 + 0.24 * fDrift, 0.52, 1.08);
  }

  private maybeSpawnHawkesCrackle(pool: SoaParticlePool): void {
    // Hawkes self-exciting intensity: lambda(t) = (mu + hawkesExc) * densityScale
    const muBaseHz = 1.45;
    const lambdaHz = clamp((muBaseHz + this.hawkesExc) * this.densityScale, 0.15, 11.0);
    const pFire = lambdaHz * this.checkDtSec;

    if (this.rng.next01() < pFire) {
      // Self-excitation jump encourages realistic 2-4 micro-pop resin clusters
      this.hawkesExc = Math.min(8.5, this.hawkesExc + 3.4 * this.densityScale);

      const u = this.rng.next01();
      const freqHz = clamp(520 + 1310 * Math.pow(u, 1.25), 480, 1850);
      // STRICT sleep safety: soft attack >= 3.0 ms (3.2 - 5.0 ms), never sharp clicks!
      const attackSec = 0.0032 + 0.0018 * this.rng.next01();
      const decayTauSec = 0.009 + 0.013 * (1 - u);
      const amp = (0.065 + 0.075 * this.rng.next01()) * (this.densityScale < 0.5 ? 0.78 : 1.0);

      pool.spawn({
        kind: PARTICLE_KIND.RESIN_CRACKLE,
        freqHz,
        q: 2.4 + 1.4 * u,
        chirpHzPerSec: -120,
        amp,
        attackSec,
        decayTauSec,
        toneMix: 0.06,
        impulseKick: 0.26,
        pan: this.rng.nextRange(-0.32, 0.32),
        busId: PARTICLE_BUS.FIRE,
        sr: this.sr,
        sleepSensitive: true
      });
    }
  }

  /**
   * Steps all 3 Farnell subsystems by 1 frame and processes `fireParticleBusLR` through
   * the stove-door LPF + independent `fastTanh` sub-bus limiter.
   * Writes `[outIntL, outIntR]` into `outLR[0..1]` and exposes low-band hearth mono energy.
   */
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

    // 1. Buoyancy flame plume licking (45-210 Hz, multiplicative non-Gaussian convective envelope)
    this.turbCore.step();
    const flicker = this.flickerLp.process(this.turbCore.white * 2.6);
    const nonGaussEnv = 0.32 + 1.55 * flicker * flicker;
    const rawPlume = this.plumeHp.process(this.plumeLp.process(this.turbCore.brown)) * nonGaussEnv;
    const plumeMono =
      (rawPlume * 0.55 +
        this.hearthModeA.process(rawPlume) * 0.42 +
        this.hearthModeB.process(rawPlume) * 0.28) *
      this.flameGain *
      0.34 *
      weight;

    // 2. Pyrolysis wood-core steam hiss (650-2300 Hz)
    const stL = this.steamBpL.process(this.steamCoreL.step()) * this.steamGain * 0.11 * weight;
    const stR = this.steamBpR.process(this.steamCoreR.step()) * this.steamGain * 0.11 * weight;

    // 3. Softened resin crackles -> Glass stove-door LPF -> Independent fastTanh sub-bus limiter!
    const crkLpL = this.doorLpL.process(fireParticleBusLR[0]);
    const crkLpR = this.doorLpR.process(fireParticleBusLR[1]);
    const crkSafeL = fastTanh(crkLpL * 2.35) * 0.26 * weight;
    const crkSafeR = fastTanh(crkLpR * 2.35) * 0.26 * weight;

    const midHighL = stL + crkSafeL;
    const midHighR = stR + crkSafeR;
    const mid = 0.5 * (midHighL + midHighR);
    const side = 0.5 * (midHighL - midHighR) * stereoWidth * 0.72;

    outLR[0] = plumeMono + mid + side;
    outLR[1] = plumeMono + mid - side;
    return plumeMono;
  }
}
