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
  INV_SQRT2,
  OuDrift,
  PinkBrownCore,
  QUARTER_PI,
  TWO_PI
} from '../primitives';

/**
 * Orbital Space Pod (`space` / `cabin`):
 * - Precision -5.5 dB/oct ECLSS zero-blade-tone laminar life-support air duct with
 *   subtle 2-mode hollow ventilation plenum resonance (310 Hz & 575 Hz) — crisp, dry,
 *   completely distinct from ocean/train/rain.
 * - Weak modulated allpass micro-waveguide diffusion (3.7 ms & 6.1 ms) + multiplicative boundary
 *   shear envelope to eliminate stationary Gaussian white-noise fatigue.
 * - 62 Hz & 98 Hz ultra-steady mono hull pressurization pad (<= +-0.35 dB).
 * - Ethereal Deep-Space Ionosphere / Gyroscope open-fifth harmonic breath (D3/A3/D4, Magic-Circle,
 *   gently dimmed by 75% during deep sleep).
 * - Slow orbital solar-terminator thermal hull stress (`attack >= 340 ms`).
 */
export class SpaceCabinModule {
  private readonly sr: number;
  private readonly rng: FastRng;
  private readonly airL: PinkBrownCore;
  private readonly airR: PinkBrownCore;
  private readonly padCore: PinkBrownCore;
  private readonly shearOu: OuDrift;
  private readonly shimmerOuA: OuDrift;
  private readonly shimmerOuB: OuDrift;

  private tiltL = 0;
  private tiltR = 0;
  private readonly tiltAlpha: number;

  private readonly ductHpL = new CytomicSvf();
  private readonly ductHpR = new CytomicSvf();
  private readonly ductBodyL = new CytomicSvf();
  private readonly ductBodyR = new CytomicSvf();
  private readonly plenumA_L = new CytomicSvf();
  private readonly plenumA_R = new CytomicSvf();
  private readonly plenumB_L = new CytomicSvf();
  private readonly plenumB_R = new CytomicSvf();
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

  // Ethereal open-fifth orbital harmonic breath (D3 = 146.83, A3 = 220.0, D4 = 293.66 Hz)
  private readonly orbSin = new Float32Array(3);
  private readonly orbCos = new Float32Array(3);
  private readonly orbEps = new Float32Array(3);
  private shimmerGainA = 0.014;
  private shimmerGainB = 0.010;
  private deepSoftFactor = 0;

  private creakCountdownSamples: number;
  private shearEnv = 1.0;

  constructor(sr = 48000, seed = 0x53504143) {
    this.sr = Math.max(8000, sr);
    this.rng = new FastRng(seed);
    this.airL = new PinkBrownCore(seed ^ 0x1122aabb);
    this.airR = new PinkBrownCore(seed ^ 0x3344ccdd);
    this.padCore = new PinkBrownCore(seed ^ 0x5566eeff);
    this.shearOu = new OuDrift(seed ^ 0x9988, 0, 8.4, 0.25, -1, 1);
    this.shimmerOuA = new OuDrift(seed ^ 0x7711, 0.2, 11.3, 0.45, -1, 1);
    this.shimmerOuB = new OuDrift(seed ^ 0x6622, -0.1, 17.9, 0.45, -1, 1);

    // -5.5 dB/oct gentle tilt pole around 340 Hz
    this.tiltAlpha = 1 - Math.exp((-TWO_PI * 340) / this.sr);

    this.ductHpL.setHighpass(118, 0.65, this.sr);
    this.ductHpR.setHighpass(120, 0.65, this.sr);
    this.ductBodyL.setBandpassNorm(235, 0.72, this.sr);
    this.ductBodyR.setBandpassNorm(244, 0.72, this.sr);
    this.plenumA_L.setBandpassNorm(312, 1.65, this.sr);
    this.plenumA_R.setBandpassNorm(322, 1.65, this.sr);
    this.plenumB_L.setBandpassNorm(572, 1.55, this.sr);
    this.plenumB_R.setBandpassNorm(590, 1.55, this.sr);
    this.ductLp1L.setLowpass(1580, INV_SQRT2, this.sr);
    this.ductLp1R.setLowpass(1600, INV_SQRT2, this.sr);
    this.ductLp2L.setLowpass(1680, 0.66, this.sr);
    this.ductLp2R.setLowpass(1680, 0.66, this.sr);

    // 3.7 ms & 6.1 ms weak allpass waveguide diffusers (zero tonal comb peak)
    this.baseApDelayL = 0.0037 * this.sr;
    this.baseApDelayR = 0.0061 * this.sr;
    this.apL = new AllpassStage(this.baseApDelayL + 24, this.baseApDelayL, 0.38);
    this.apR = new AllpassStage(this.baseApDelayR + 24, this.baseApDelayR, 0.38);
    this.lfoInc = (TWO_PI * 0.065) / this.sr;

    this.pad62.setBandpassNorm(62, 1.15, this.sr);
    this.pad98.setBandpassNorm(98, 1.15, this.sr);

    const orbFreqs = [146.83, 220.0, 293.66] as const;
    for (let k = 0; k < 3; k++) {
      this.orbSin[k] = k * 0.41;
      this.orbCos[k] = Math.sqrt(Math.max(0, 1 - this.orbSin[k] * this.orbSin[k]));
      this.orbEps[k] = 2 * Math.sin((Math.PI * orbFreqs[k]) / this.sr);
    }

    this.creakCountdownSamples = Math.floor(this.rng.nextRange(12, 24) * this.sr);
  }

  public reset(): void {
    this.tiltL = 0;
    this.tiltR = 0;
    this.ductHpL.reset();
    this.ductHpR.reset();
    this.ductBodyL.reset();
    this.ductBodyR.reset();
    this.plenumA_L.reset();
    this.plenumA_R.reset();
    this.plenumB_L.reset();
    this.plenumB_R.reset();
    this.ductLp1L.reset();
    this.ductLp1R.reset();
    this.ductLp2L.reset();
    this.ductLp2R.reset();
    this.apL.reset();
    this.apR.reset();
    this.pad62.reset();
    this.pad98.reset();
  }

  public updateControl(dtSec: number, deepSleepFactor01 = 0): void {
    this.deepSoftFactor = clamp(deepSleepFactor01, 0, 1);
    const sh = this.shearOu.step(dtSec);
    this.shearEnv = 1.0 + 0.09 * sh + 0.05 * sh * sh;

    const sA = 0.5 + 0.5 * this.shimmerOuA.step(dtSec);
    const sB = 0.5 + 0.5 * this.shimmerOuB.step(dtSec);
    const awakeScale = 1.0 - 0.72 * this.deepSoftFactor;
    this.shimmerGainA = (0.028 + 0.036 * sA * sA) * awakeScale;
    this.shimmerGainB = (0.020 + 0.028 * sB * sB) * awakeScale;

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

    // Slow solar-terminator thermal hull micro-stress (strictly attack >= 340 ms!)
    if (--this.creakCountdownSamples <= 0) {
      const f0 = this.rng.nextRange(112, 210);
      pool.spawn({
        kind: PARTICLE_KIND.HULL_MICRO_CREAK,
        freqHz: f0,
        q: 4.8,
        chirpHzPerSec: this.rng.nextRange(-14, 16),
        amp: 0.044 * weight * (1 - 0.45 * this.deepSoftFactor),
        attackSec: this.rng.nextRange(0.35, 0.52),
        decayTauSec: this.rng.nextRange(0.95, 1.55),
        toneMix: 0.34,
        pan: this.rng.nextRange(-0.55, 0.55),
        busId: PARTICLE_BUS.MAIN,
        sr: this.sr
      });
      this.creakCountdownSamples = Math.floor(this.rng.nextShiftedPoisson(18, 16) * this.sr);
    }

    // -5.5 dB/oct laminar ECLSS air duct + hollow spacecraft ventilation plenum + weak allpass diffusion
    const pL = this.airL.step();
    const pR = this.airR.step();
    this.tiltL += this.tiltAlpha * (pL - this.tiltL);
    this.tiltR += this.tiltAlpha * (pR - this.tiltR);

    const lamL = this.tiltL * 0.60 + pL * 0.28 + this.airL.brown * 0.12;
    const lamR = this.tiltR * 0.60 + pR * 0.28 + this.airR.brown * 0.12;

    const shapedL =
      this.ductLp2L.process(this.ductLp1L.process(this.ductHpL.process(lamL))) +
      this.ductBodyL.process(lamL) * 0.24 +
      this.plenumA_L.process(lamL) * 0.24 +
      this.plenumB_L.process(lamL) * 0.16;
    const shapedR =
      this.ductLp2R.process(this.ductLp1R.process(this.ductHpR.process(lamR))) +
      this.ductBodyR.process(lamR) * 0.24 +
      this.plenumA_R.process(lamR) * 0.24 +
      this.plenumB_R.process(lamR) * 0.16;

    // Advance ethereal open-fifth orbital harmonic breath (zero Math.sin in hot loop)
    let orbL = 0;
    let orbR = 0;
    for (let k = 0; k < 3; k++) {
      const eps = this.orbEps[k];
      const s = this.orbSin[k] + eps * this.orbCos[k];
      const c = this.orbCos[k] - eps * s;
      this.orbSin[k] = s;
      this.orbCos[k] = c;
      if (k === 0) {
        const v = s * this.shimmerGainA * 0.85;
        orbL += v;
        orbR += v;
      } else if (k === 1) {
        orbL += s * this.shimmerGainA * 0.72;
        orbR += c * this.shimmerGainA * 0.72;
      } else {
        orbL += c * this.shimmerGainB * 0.65;
        orbR += s * this.shimmerGainB * 0.65;
      }
    }

    const diffL =
      ((0.68 * shapedL + 0.32 * this.apL.process(shapedL)) * this.shearEnv * 0.62 + orbL) * weight;
    const diffR =
      ((0.68 * shapedR + 0.32 * this.apR.process(shapedR)) * this.shearEnv * 0.62 + orbR) * weight;

    const mid = 0.5 * (diffL + diffR);
    const side = 0.5 * (diffL - diffR) * stereoWidth;
    outExtLR[0] = mid + side;
    outExtLR[1] = mid - side;

    // 62 Hz & 98 Hz steady mono hull pressurization pad
    this.padCore.step();
    const padSrc = this.padCore.brown * 0.68 + this.padCore.pink * 0.32;
    const padMono =
      (this.pad62.process(padSrc) * 0.56 + this.pad98.process(padSrc) * 0.44) * 0.22 * weight;
    return padMono;
  }
}

/**
 * Deep-Sea Pressure Observation Capsule (`abyss`):
 * - Dual-thermocline O-U deep-ocean undercurrent (72-148 Hz & 160-320 Hz) with multiplicative
 *   fluid buoyancy envelope.
 * - Clustered rising cold-seep Minnaert bubbles outside the acrylic viewport (immediate underwater
 *   acoustic identity: staggered 2-5 bubble streams, 195-560 Hz muffled upward chirp!).
 * - Hydrostatic pressure hull keel slow groan & distant marine trench swell (`attack >= 300 ms`).
 * - Velvet muffled passive bathyscaphe hydrophone echo (610 -> 592 Hz liquid ping, fades out in deep sleep).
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

  // Velvet muffled passive hydrophone echo (Magic-Circle quadrature, zero Math.sin per sample)
  private sonarSin = 0;
  private sonarCos = 1;
  private sonarEps = 0;
  private sonarEnv = 0;
  private sonarTarget = 0;
  private readonly sonarAtkAlpha: number;
  private readonly sonarDecMult: number;
  private sonarEchoCountdown = 0;
  private sonarEchoPending = false;
  private sonarPanL = INV_SQRT2;
  private sonarPanR = INV_SQRT2;
  private sonarCountdownSamples: number;

  // Rising cold-seep bubble cluster scheduler
  private bubbleClusterRemaining = 0;
  private bubbleCountdownSamples: number;
  private bubbleClusterPan = 0;

  private keelCountdownSamples: number;
  private deepSoftFactor = 0;
  private eqPanL = INV_SQRT2;
  private eqPanR = INV_SQRT2;

  constructor(sr = 48000, seed = 0x41425953) {
    this.sr = Math.max(8000, sr);
    this.rng = new FastRng(seed);
    this.flowL = new PinkBrownCore(seed ^ 0x44332211);
    this.flowR = new PinkBrownCore(seed ^ 0x88776655);
    this.buoyCore = new PinkBrownCore(seed ^ 0xccbb9900);

    this.thermOuA = new OuDrift(seed ^ 0x1010, 102, 16.5, 24, 68, 146);
    this.thermOuB = new OuDrift(seed ^ 0x2020, 232, 24.3, 48, 158, 335);
    this.panOu = new OuDrift(seed ^ 0x3030, 0, 21.0, 0.30, -0.50, 0.50);

    this.buoyLp.setLowpass(7.5, 0.65, this.sr);
    this.subThermMono.setBandpassNorm(102, 1.15, this.sr);
    this.subCutLp.setLowpass(148, INV_SQRT2, this.sr);

    this.upperHpL.setHighpass(152, INV_SQRT2, this.sr);
    this.upperHpR.setHighpass(152, INV_SQRT2, this.sr);
    this.upperThermL.setBandpassNorm(228, 1.25, this.sr);
    this.upperThermR.setBandpassNorm(238, 1.25, this.sr);
    this.hullLpL.setLowpass(560, 0.70, this.sr);
    this.hullLpR.setLowpass(560, 0.70, this.sr);

    const dL = Math.round(0.0043 * this.sr);
    const dR = Math.round(0.0071 * this.sr);
    this.quadApL = new AllpassStage(dL + 8, dL, 0.56);
    this.quadApR = new AllpassStage(dR + 8, dR, -0.56);

    this.sonarAtkAlpha = 1 - Math.exp(-1 / (0.032 * this.sr));
    this.sonarDecMult = Math.exp(-1 / (0.44 * this.sr));

    // Immediate underwater signature cues within first 0.5 - 3.5 seconds!
    this.bubbleCountdownSamples = Math.floor(this.rng.nextRange(0.4, 1.1) * this.sr);
    this.keelCountdownSamples = Math.floor(this.rng.nextRange(3.2, 6.5) * this.sr);
    this.sonarCountdownSamples = Math.floor(this.rng.nextRange(4.8, 8.5) * this.sr);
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
    this.sonarEnv = 0;
    this.sonarTarget = 0;
    this.sonarEchoPending = false;
    this.bubbleClusterRemaining = 0;
    this.bubbleCountdownSamples = Math.floor(this.rng.nextRange(0.35, 0.95) * this.sr);
  }

  public updateControl(dtSec: number, deepSleepFactor01 = 0): void {
    this.deepSoftFactor = clamp(deepSleepFactor01, 0, 1);
    const fSub = this.thermOuA.step(dtSec);
    const fUp = this.thermOuB.step(dtSec);
    const pan = this.panOu.step(dtSec);

    this.subThermMono.setBandpassNorm(fSub, 1.15, this.sr);
    this.upperThermL.setBandpassNorm(fUp * 0.97, 1.25, this.sr);
    this.upperThermR.setBandpassNorm(fUp * 1.03, 1.25, this.sr);

    const theta = (clamp(pan, -1, 1) + 1) * QUARTER_PI;
    this.eqPanL = Math.cos(theta) * Math.SQRT2;
    this.eqPanR = Math.sin(theta) * Math.SQRT2;
  }

  private triggerSonarPulse(freqHz: number, amp: number, pan: number): void {
    this.sonarSin = 0;
    this.sonarCos = 1;
    this.sonarEps = 2 * Math.sin((Math.PI * freqHz) / this.sr);
    this.sonarTarget = amp;
    const theta = (clamp(pan, -1, 1) + 1) * QUARTER_PI;
    this.sonarPanL = Math.cos(theta);
    this.sonarPanR = Math.sin(theta);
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

    // 1. Hydrostatic keel slow pressure stress groan & distant trench resonance (`attack >= 300 ms`!)
    if (--this.keelCountdownSamples <= 0) {
      const isWhaleLike = this.rng.next01() < 0.45;
      const keelHz = isWhaleLike ? this.rng.nextRange(132, 224) : this.rng.nextRange(78, 142);
      pool.spawn({
        kind: PARTICLE_KIND.HULL_MICRO_CREAK,
        freqHz: keelHz,
        q: isWhaleLike ? 5.2 : 3.8,
        chirpHzPerSec: isWhaleLike ? this.rng.nextRange(-24, -10) : this.rng.nextRange(-9, 8),
        amp: (isWhaleLike ? 0.115 : 0.095) * weight * (1 - 0.35 * this.deepSoftFactor),
        attackSec: this.rng.nextRange(0.32, 0.50),
        decayTauSec: this.rng.nextRange(1.25, 2.05),
        toneMix: isWhaleLike ? 0.56 : 0.28,
        pan: this.rng.nextRange(-0.42, 0.42),
        busId: PARTICLE_BUS.MAIN,
        sr: this.sr
      });
      this.keelCountdownSamples = Math.floor(this.rng.nextShiftedPoisson(7.5, 7.5) * this.sr);
    }

    // 2. Clustered rising cold-seep bubbles outside porthole (staggered 2-5 bubble streams!)
    if (--this.bubbleCountdownSamples <= 0) {
      if (this.bubbleClusterRemaining <= 0) {
        this.bubbleClusterRemaining = 3 + Math.floor(this.rng.next01() * 4);
        this.bubbleClusterPan = this.rng.nextRange(-0.55, 0.55);
      }
      const bHz = this.rng.nextRange(220, 640);
      const durTau = this.rng.nextRange(0.030, 0.062);
      pool.spawn({
        kind: PARTICLE_KIND.MINNAERT_BUBBLE,
        freqHz: bHz,
        q: 5.8,
        chirpHzPerSec: (bHz * 0.105) / durTau,
        amp: this.rng.nextRange(0.115, 0.175) * weight * (1 - 0.42 * this.deepSoftFactor),
        attackSec: 0.0055,
        decayTauSec: durTau,
        toneMix: 0.86,
        pan: clamp(this.bubbleClusterPan + this.rng.nextRange(-0.14, 0.14), -0.75, 0.75),
        busId: PARTICLE_BUS.MAIN,
        sr: this.sr
      });
      this.bubbleClusterRemaining--;
      if (this.bubbleClusterRemaining > 0) {
        this.bubbleCountdownSamples = Math.floor(this.rng.nextRange(0.075, 0.18) * this.sr);
      } else {
        const sleepStretch = 1 + 1.4 * this.deepSoftFactor;
        this.bubbleCountdownSamples = Math.floor(
          this.rng.nextShiftedPoisson(1.0 * sleepStretch, 1.6 * sleepStretch) * this.sr
        );
      }
    }

    // 3. Soft passive bathyscaphe liquid hydrophone echo (automatically silent during deep sleep!)
    if (this.deepSoftFactor < 0.72) {
      if (--this.sonarCountdownSamples <= 0) {
        const soft = (1 - this.deepSoftFactor / 0.75) * weight;
        const basePing = this.rng.nextRange(585, 645);
        this.triggerSonarPulse(basePing, 0.068 * soft, this.rng.nextRange(-0.35, 0.35));
        this.sonarEchoPending = true;
        this.sonarEchoCountdown = Math.floor(this.rng.nextRange(0.72, 0.96) * this.sr);
        this.sonarCountdownSamples = Math.floor(this.rng.nextShiftedPoisson(12.0, 8.0) * this.sr);
      } else if (this.sonarEchoPending && --this.sonarEchoCountdown <= 0) {
        this.sonarEchoPending = false;
        const soft = (1 - this.deepSoftFactor / 0.75) * weight;
        this.triggerSonarPulse(596, 0.032 * soft, -this.sonarPanL * 0.4);
      }
    }

    let sonarL = 0;
    let sonarR = 0;
    if (this.sonarEnv > 1e-6 || this.sonarTarget > 1e-6) {
      this.sonarTarget *= this.sonarDecMult;
      if (this.sonarTarget < DENORMAL_EPS) this.sonarTarget = 0;
      this.sonarEnv += this.sonarAtkAlpha * (this.sonarTarget - this.sonarEnv);
      if (this.sonarEnv < DENORMAL_EPS) this.sonarEnv = 0;

      const s = this.sonarSin + this.sonarEps * this.sonarCos;
      const c = this.sonarCos - this.sonarEps * s;
      this.sonarSin = s;
      this.sonarCos = c;
      const out = s * this.sonarEnv;
      sonarL = out * this.sonarPanL;
      sonarR = out * this.sonarPanR;
    }

    // 4. Non-Gaussian buoyancy turbulence envelope
    this.buoyCore.step();
    const buoy = this.buoyLp.process(this.buoyCore.white * 2.2);
    const fluidEnv = 0.72 + 0.56 * buoy * buoy;

    const pL = this.flowL.step();
    const pR = this.flowR.step();
    const sL = (pL * 0.46 + this.flowL.brown * 0.54) * fluidEnv;
    const sR = (pR * 0.46 + this.flowR.brown * 0.54) * fluidEnv;

    // Strictly <150 Hz forced MONO thermocline bed
    const monoSrc = 0.5 * (sL + sR);
    const subMono =
      this.subCutLp.process(this.subThermMono.process(monoSrc) * 0.72 + monoSrc * 0.28) *
      0.34 *
      weight;

    // >150 Hz quadrature allpass spatial diffusion + equal-power current drift + hydrophone echo
    const upL = this.hullLpL.process(
      this.upperThermL.process(this.upperHpL.process(sL)) * 0.78 + this.upperHpL.hp * 0.22
    );
    const upR = this.hullLpR.process(
      this.upperThermR.process(this.upperHpR.process(sR)) * 0.78 + this.upperHpR.hp * 0.22
    );

    const diffL = this.quadApL.process(upL) * this.eqPanL * 0.44 * weight + sonarL;
    const diffR = this.quadApR.process(upR) * this.eqPanR * 0.44 * weight + sonarR;

    const mid = 0.5 * (diffL + diffR);
    const side = 0.5 * (diffL - diffR) * stereoWidth;
    outExtLR[0] = mid + side;
    outExtLR[1] = mid - side;

    return subMono;
  }
}
