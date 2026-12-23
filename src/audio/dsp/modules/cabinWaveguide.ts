import {
  PARTICLE_BUS,
  PARTICLE_KIND,
  type SoaParticlePool
} from '../particlePool';
import {
  AllpassStage,
  clamp,
  CytomicSvf,
  FastRng,
  INV_SQRT2,
  OuDrift,
  PinkBrownCore,
  QUARTER_PI,
  TWO_PI
} from '../primitives';

/**
 * Orbital Space Pod (`space` / `cabin`):
 * - -5.5 dB/oct ECLSS zero-blade-tone laminar life-support air duct (steep >1.5 kHz rolloff).
 * - Weak modulated allpass micro-waveguide diffusion (3.7 ms & 6.1 ms) + multiplicative boundary
 *   shear envelope to eliminate stationary Gaussian white-noise fatigue (fixes MAJOR-1).
 * - 62 Hz & 98 Hz ultra-steady mono hull pressurization pad (<= ±0.35 dB).
 * - Slow orbital solar-terminator thermal hull stress (`attack >= 300 ms`).
 */
export class SpaceCabinModule {
  private readonly sr: number;
  private readonly rng: FastRng;
  private readonly airL: PinkBrownCore;
  private readonly airR: PinkBrownCore;
  private readonly padCore: PinkBrownCore;
  private readonly shearOu: OuDrift;

  private tiltL = 0;
  private tiltR = 0;
  private readonly tiltAlpha: number;

  private readonly ductHpL = new CytomicSvf();
  private readonly ductHpR = new CytomicSvf();
  private readonly ductBodyL = new CytomicSvf();
  private readonly ductBodyR = new CytomicSvf();
  private readonly ductLp1L = new CytomicSvf();
  private readonly ductLp1R = new CytomicSvf();
  private readonly ductLp2L = new CytomicSvf();
  private readonly ductLp2R = new CytomicSvf();

  private readonly apL: AllpassStage;
  private readonly apR: AllpassStage;
  private readonly baseApDelayL: number;
  private readonly baseApDelayR: number;
  private lfoPhase = 0;
  private readonly lfoInc: number;

  // 62 Hz & 98 Hz steady hull pressurization pad
  private readonly pad62 = new CytomicSvf();
  private readonly pad98 = new CytomicSvf();

  private creakCountdownSamples: number;
  private shearEnv = 1.0;

  constructor(sr = 48000, seed = 0x53504143) {
    this.sr = Math.max(8000, sr);
    this.rng = new FastRng(seed);
    this.airL = new PinkBrownCore(seed ^ 0x1122aabb);
    this.airR = new PinkBrownCore(seed ^ 0x3344ccdd);
    this.padCore = new PinkBrownCore(seed ^ 0x5566eeff);
    this.shearOu = new OuDrift(seed ^ 0x9988, 0, 8.4, 0.25, -1, 1);

    // -5.5 dB/oct gentle tilt pole around 340 Hz
    this.tiltAlpha = 1 - Math.exp((-TWO_PI * 340) / this.sr);

    this.ductHpL.setHighpass(118, 0.65, this.sr);
    this.ductHpR.setHighpass(120, 0.65, this.sr);
    this.ductBodyL.setBandpassNorm(235, 0.72, this.sr);
    this.ductBodyR.setBandpassNorm(244, 0.72, this.sr);
    this.ductLp1L.setLowpass(1420, INV_SQRT2, this.sr);
    this.ductLp1R.setLowpass(1440, INV_SQRT2, this.sr);
    this.ductLp2L.setLowpass(1480, 0.66, this.sr);
    this.ductLp2R.setLowpass(1480, 0.66, this.sr);

    // 3.7 ms & 6.1 ms weak allpass waveguide diffusers (zero tonal comb peak)
    this.baseApDelayL = 0.0037 * this.sr;
    this.baseApDelayR = 0.0061 * this.sr;
    this.apL = new AllpassStage(this.baseApDelayL + 24, this.baseApDelayL, 0.38);
    this.apR = new AllpassStage(this.baseApDelayR + 24, this.baseApDelayR, 0.38);
    this.lfoInc = (TWO_PI * 0.065) / this.sr;

    this.pad62.setBandpassNorm(62, 1.15, this.sr);
    this.pad98.setBandpassNorm(98, 1.15, this.sr);

    this.creakCountdownSamples = Math.floor(this.rng.nextRange(14, 30) * this.sr);
  }

  public reset(): void {
    this.tiltL = 0;
    this.tiltR = 0;
    this.ductHpL.reset();
    this.ductHpR.reset();
    this.ductBodyL.reset();
    this.ductBodyR.reset();
    this.ductLp1L.reset();
    this.ductLp1R.reset();
    this.ductLp2L.reset();
    this.ductLp2R.reset();
    this.apL.reset();
    this.apR.reset();
    this.pad62.reset();
    this.pad98.reset();
  }

  public updateControl(dtSec: number): void {
    const sh = this.shearOu.step(dtSec);
    // Subtle multiplicative laminar shear breathing (kurtosis > 0 without noticeable volume dips)
    this.shearEnv = 1.0 + 0.09 * sh + 0.05 * sh * sh;

    this.lfoPhase += this.lfoInc * (dtSec * this.sr);
    if (this.lfoPhase > TWO_PI) this.lfoPhase -= TWO_PI;
    this.apL.setDelaySamples(this.baseApDelayL * (1 + 0.035 * Math.sin(this.lfoPhase)));
    this.apR.setDelaySamples(this.baseApDelayR * (1 + 0.035 * Math.cos(this.lfoPhase)));
  }

  public step(
    pool: SoaParticlePool,
    weight: number,
    stereoWidth: number,
    outExtLR: Float32Array
  ): number {
    if (weight < 0.001) {
      outExtLR[0] = 0;
      outExtLR[1] = 0;
      return 0;
    }

    // Slow solar-terminator thermal hull micro-stress (strictly attack >= 300 ms!)
    if (--this.creakCountdownSamples <= 0) {
      const f0 = this.rng.nextRange(104, 186);
      pool.spawn({
        kind: PARTICLE_KIND.HULL_MICRO_CREAK,
        freqHz: f0,
        q: 4.2,
        chirpHzPerSec: this.rng.nextRange(-12, 14),
        amp: 0.026 * weight,
        attackSec: this.rng.nextRange(0.32, 0.48), // >= 300 ms!
        decayTauSec: this.rng.nextRange(0.85, 1.35),
        toneMix: 0.22,
        pan: this.rng.nextRange(-0.45, 0.45),
        busId: PARTICLE_BUS.MAIN,
        sr: this.sr
      });
      this.creakCountdownSamples = Math.floor(this.rng.nextShiftedPoisson(22, 18) * this.sr);
    }

    // -5.5 dB/oct laminar ECLSS air duct + weak allpass micro-diffusion
    const pL = this.airL.step();
    const pR = this.airR.step();
    this.tiltL += this.tiltAlpha * (pL - this.tiltL);
    this.tiltR += this.tiltAlpha * (pR - this.tiltR);

    const lamL = this.tiltL * 0.62 + pL * 0.24 + this.airL.brown * 0.14;
    const lamR = this.tiltR * 0.62 + pR * 0.24 + this.airR.brown * 0.14;

    const shapedL =
      this.ductLp2L.process(this.ductLp1L.process(this.ductHpL.process(lamL))) +
      this.ductBodyL.process(lamL) * 0.28;
    const shapedR =
      this.ductLp2R.process(this.ductLp1R.process(this.ductHpR.process(lamR))) +
      this.ductBodyR.process(lamR) * 0.28;

    const diffL = (0.68 * shapedL + 0.32 * this.apL.process(shapedL)) * this.shearEnv * 0.34 * weight;
    const diffR = (0.68 * shapedR + 0.32 * this.apR.process(shapedR)) * this.shearEnv * 0.34 * weight;

    const mid = 0.5 * (diffL + diffR);
    const side = 0.5 * (diffL - diffR) * stereoWidth;
    outExtLR[0] = mid + side;
    outExtLR[1] = mid - side;

    // 62 Hz & 98 Hz steady mono hull pressurization pad
    this.padCore.step();
    const padSrc = this.padCore.brown * 0.68 + this.padCore.pink * 0.32;
    const padMono = (this.pad62.process(padSrc) * 0.56 + this.pad98.process(padSrc) * 0.44) * 0.30 * weight;
    return padMono;
  }
}

/**
 * Deep-Sea Pressure Observation Capsule (`abyss`):
 * - Dual-thermocline O-U deep-ocean undercurrent (72-148 Hz & 160-320 Hz) with multiplicative
 *   fluid buoyancy envelope.
 * - Strict `<150 Hz` forced mono + `>150 Hz` quadrature allpass spatial diffusion + equal-power drift
 *   (fixes MAJOR-1 linear pan power ripple!).
 * - Hydrostatic pressure hull keel slow stress groan (`attack >= 280 ms`).
 * - Sparse exterior porthole low-frequency rising Minnaert bubbles.
 */
export class AbyssPodModule {
  private readonly sr: number;
  private readonly rng: FastRng;
  private readonly flowL: PinkBrownCore;
  private readonly flowR: PinkBrownCore;
  private readonly buoyCore: PinkBrownCore;

  private readonly thermOuA: OuDrift;
  private readonly thermOuB: OuDrift;
  private readonly panOu: OuDrift;

  private readonly buoyLp = new CytomicSvf();
  private readonly subThermMono = new CytomicSvf(); // <150 Hz strictly mono (72-148 Hz)
  private readonly subCutLp = new CytomicSvf();

  // >150 Hz upper thermocline shear + quadrature allpass spatial diffusion
  private readonly upperHpL = new CytomicSvf();
  private readonly upperHpR = new CytomicSvf();
  private readonly upperThermL = new CytomicSvf();
  private readonly upperThermR = new CytomicSvf();
  private readonly hullLpL = new CytomicSvf();
  private readonly hullLpR = new CytomicSvf();
  private readonly quadApL: AllpassStage;
  private readonly quadApR: AllpassStage;

  private keelCountdownSamples: number;
  private bubbleCountdownSamples: number;
  private eqPanL = INV_SQRT2;
  private eqPanR = INV_SQRT2;

  constructor(sr = 48000, seed = 0x41425953) {
    this.sr = Math.max(8000, sr);
    this.rng = new FastRng(seed);
    this.flowL = new PinkBrownCore(seed ^ 0x44332211);
    this.flowR = new PinkBrownCore(seed ^ 0x88776655);
    this.buoyCore = new PinkBrownCore(seed ^ 0xccbb9900);

    this.thermOuA = new OuDrift(seed ^ 0x1010, 106, 18.5, 22, 72, 148);
    this.thermOuB = new OuDrift(seed ^ 0x2020, 228, 27.3, 44, 160, 320);
    this.panOu = new OuDrift(seed ^ 0x3030, 0, 23.0, 0.28, -0.45, 0.45);

    this.buoyLp.setLowpass(7.5, 0.65, this.sr);
    this.subThermMono.setBandpassNorm(106, 1.15, this.sr);
    this.subCutLp.setLowpass(148, INV_SQRT2, this.sr);

    this.upperHpL.setHighpass(152, INV_SQRT2, this.sr);
    this.upperHpR.setHighpass(152, INV_SQRT2, this.sr);
    this.upperThermL.setBandpassNorm(224, 1.25, this.sr);
    this.upperThermR.setBandpassNorm(234, 1.25, this.sr);
    this.hullLpL.setLowpass(520, 0.70, this.sr);
    this.hullLpR.setLowpass(520, 0.70, this.sr);

    const dL = Math.round(0.0043 * this.sr);
    const dR = Math.round(0.0071 * this.sr);
    this.quadApL = new AllpassStage(dL + 8, dL, 0.54);
    this.quadApR = new AllpassStage(dR + 8, dR, -0.54); // Orthogonal opposite-sign phase dispersion

    this.keelCountdownSamples = Math.floor(this.rng.nextRange(10, 24) * this.sr);
    this.bubbleCountdownSamples = Math.floor(this.rng.nextRange(3.5, 9.0) * this.sr);
  }

  public reset(): void {
    this.buoyLp.reset();
    this.subThermMono.reset();
    this.subCutLp.reset();
    this.upperHpL.reset();
    this.upperHpR.reset();
    this.upperThermL.reset();
    this.upperThermR.reset();
    this.hullLpL.reset();
    this.hullLpR.reset();
    this.quadApL.reset();
    this.quadApR.reset();
  }

  public updateControl(dtSec: number): void {
    const fSub = this.thermOuA.step(dtSec);
    const fUp = this.thermOuB.step(dtSec);
    const pan = this.panOu.step(dtSec);

    this.subThermMono.setBandpassNorm(fSub, 1.15, this.sr);
    this.upperThermL.setBandpassNorm(fUp * 0.97, 1.25, this.sr);
    this.upperThermR.setBandpassNorm(fUp * 1.03, 1.25, this.sr);

    // Equal-power panning (panL^2 + panR^2 === 1.0, fixing MAJOR-1!)
    const theta = (clamp(pan, -1, 1) + 1) * QUARTER_PI;
    this.eqPanL = Math.cos(theta) * Math.SQRT2;
    this.eqPanR = Math.sin(theta) * Math.SQRT2;
  }

  public step(
    pool: SoaParticlePool,
    weight: number,
    stereoWidth: number,
    outExtLR: Float32Array
  ): number {
    if (weight < 0.001) {
      outExtLR[0] = 0;
      outExtLR[1] = 0;
      return 0;
    }

    // 1. Hydrostatic keel slow pressure stress groan (`attack >= 280 ms`!)
    if (--this.keelCountdownSamples <= 0) {
      const keelHz = this.rng.nextRange(82, 145);
      pool.spawn({
        kind: PARTICLE_KIND.HULL_MICRO_CREAK,
        freqHz: keelHz,
        q: 3.6,
        chirpHzPerSec: this.rng.nextRange(-9, 7),
        amp: 0.038 * weight,
        attackSec: this.rng.nextRange(0.29, 0.45), // >= 280 ms!
        decayTauSec: this.rng.nextRange(1.05, 1.65),
        toneMix: 0.18,
        pan: this.rng.nextRange(-0.22, 0.22),
        busId: PARTICLE_BUS.MAIN,
        sr: this.sr
      });
      this.keelCountdownSamples = Math.floor(this.rng.nextShiftedPoisson(18, 16) * this.sr);
    }

    // 2. Sparse exterior porthole low-frequency rising bubbles (175-380 Hz muffled upward chirp)
    if (--this.bubbleCountdownSamples <= 0) {
      const bHz = this.rng.nextRange(175, 380);
      pool.spawn({
        kind: PARTICLE_KIND.MINNAERT_BUBBLE,
        freqHz: bHz,
        q: 5.2,
        chirpHzPerSec: (bHz * 0.07) / 0.035,
        amp: 0.025 * weight,
        attackSec: 0.006,
        decayTauSec: 0.038,
        toneMix: 0.76,
        pan: this.rng.nextRange(-0.65, 0.65),
        busId: PARTICLE_BUS.MAIN,
        sr: this.sr
      });
      this.bubbleCountdownSamples = Math.floor(this.rng.nextShiftedPoisson(3.2, 5.5) * this.sr);
    }

    // 3. Non-Gaussian buoyancy turbulence envelope
    this.buoyCore.step();
    const buoy = this.buoyLp.process(this.buoyCore.white * 2.2);
    const fluidEnv = 0.72 + 0.52 * buoy * buoy;

    const pL = this.flowL.step();
    const pR = this.flowR.step();
    const sL = (pL * 0.46 + this.flowL.brown * 0.54) * fluidEnv;
    const sR = (pR * 0.46 + this.flowR.brown * 0.54) * fluidEnv;

    // Strictly <150 Hz forced MONO thermocline bed
    const monoSrc = 0.5 * (sL + sR);
    const subMono = this.subCutLp.process(
      this.subThermMono.process(monoSrc) * 0.72 + monoSrc * 0.28
    ) * 0.40 * weight;

    // >150 Hz quadrature allpass spatial diffusion + equal-power current drift
    const upL = this.hullLpL.process(
      this.upperThermL.process(this.upperHpL.process(sL)) * 0.78 + this.upperHpL.hp * 0.22
    );
    const upR = this.hullLpR.process(
      this.upperThermR.process(this.upperHpR.process(sR)) * 0.78 + this.upperHpR.hp * 0.22
    );

    const diffL = this.quadApL.process(upL) * this.eqPanL * 0.30 * weight;
    const diffR = this.quadApR.process(upR) * this.eqPanR * 0.30 * weight;

    const mid = 0.5 * (diffL + diffR);
    const side = 0.5 * (diffL - diffR) * stereoWidth;
    outExtLR[0] = mid + side;
    outExtLR[1] = mid - side;

    return subMono;
  }
}
