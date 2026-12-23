import {
  clamp,
  CytomicSvf,
  INV_SQRT2,
  type MacroWeatherState,
  OuDrift,
  PinkBrownCore
} from '../primitives';

// Characteristic obstacle diameters (m) for Strouhal Karman vortex shedding f = 0.195 * v / d
// Covers eaves/ridge beam (52mm), pine branch/strut (22mm), taut guyline/crevice (12.5mm)
const OBSTACLE_DIAMETERS_M = [0.052, 0.022, 0.0125] as const;
const STROUHAL = 0.195;
const MAX_WHISTLE_Q = 7.2; // Strictly <= 7.5 to eliminate spooky synthetic whistling!

/**
 * Strouhal Kármán Vortex-Street Blizzard Wind (`blizzard-wind`):
 * - Dual-scale O-U skewed gust velocity field v(t) driving 3 coupled Strouhal vortex whistles
 *   (`f = 0.195 * v / d`, aerodynamic power `gain ∝ v^2.2`, strict `Q <= 7.5`).
 * - 220 ms binaural advection sweep delay line (windward ear -> leeward ear spatial gust travel).
 * - Dynamic pressure `0.5 * rho * v^2` structural buffeting on timber/canvas modes (55-145 Hz).
 */
export class KarmanWindModule {
  private readonly sr: number;
  private readonly airL: PinkBrownCore;
  private readonly airR: PinkBrownCore;
  private readonly buffCore: PinkBrownCore;
  private readonly mesoGustOu: OuDrift;
  private readonly eddyOu: OuDrift;
  private readonly dirOu: OuDrift;

  // 3 Strouhal vortex SVFs per ear
  private readonly svfL0 = new CytomicSvf();
  private readonly svfL1 = new CytomicSvf();
  private readonly svfL2 = new CytomicSvf();
  private readonly svfR0 = new CytomicSvf();
  private readonly svfR1 = new CytomicSvf();
  private readonly svfR2 = new CytomicSvf();

  // Exterior wind-sheen lowpass (keeps snowstorm silky, zero harsh white hiss)
  private readonly sheenLpL = new CytomicSvf();
  private readonly sheenLpR = new CytomicSvf();

  // Dynamic pressure 0.5*rho*v^2 cabin/canvas buffeting modes (55-145 Hz: 66 Hz & 116 Hz)
  private readonly buffetModeA = new CytomicSvf();
  private readonly buffetModeB = new CytomicSvf();
  private readonly buffetLp = new CytomicSvf();

  // 220 ms advection ring buffer for windward -> leeward spatial gust travel
  private readonly advectVelBuf: Float32Array;
  private readonly advectAirBuf: Float32Array;
  private readonly advectCap: number;
  private readonly advectDelaySamples: number;
  private advectWriteIdx = 0;

  private curVelLead = 8.0;
  private curVelLag = 8.0;
  private leadIsLeft = true;
  private gainLead = 0.25;
  private gainLag = 0.25;
  private dynamicPressureGain = 0.22;
  private subUpdateCounter = 0;

  constructor(sr = 48000, seed = 0x57494e44) {
    this.sr = Math.max(8000, sr);
    this.airL = new PinkBrownCore(seed ^ 0x11112222);
    this.airR = new PinkBrownCore(seed ^ 0x33334444);
    this.buffCore = new PinkBrownCore(seed ^ 0x55556666);

    this.mesoGustOu = new OuDrift(seed ^ 0x7788, 0, 4.6, 0.46, -1, 1);
    this.eddyOu = new OuDrift(seed ^ 0x99aa, 0, 1.15, 0.34, -1, 1);
    this.dirOu = new OuDrift(seed ^ 0xbbcc, 0.2, 29.0, 0.38, -1, 1);

    // Exact 220 ms advection delay buffer
    this.advectDelaySamples = Math.max(16, Math.round(0.220 * this.sr));
    this.advectCap = this.advectDelaySamples + 8;
    this.advectVelBuf = new Float32Array(this.advectCap);
    this.advectVelBuf.fill(8.0);
    this.advectAirBuf = new Float32Array(this.advectCap);

    this.sheenLpL.setLowpass(1550, INV_SQRT2, this.sr);
    this.sheenLpR.setLowpass(1550, INV_SQRT2, this.sr);

    this.buffetModeA.setBandpassNorm(66, 1.8, this.sr);
    this.buffetModeB.setBandpassNorm(116, 1.75, this.sr);
    this.buffetLp.setLowpass(145, INV_SQRT2, this.sr);

    this.applyVortexFilters(8.0, 8.0);
  }

  public reset(): void {
    this.svfL0.reset();
    this.svfL1.reset();
    this.svfL2.reset();
    this.svfR0.reset();
    this.svfR1.reset();
    this.svfR2.reset();
    this.sheenLpL.reset();
    this.sheenLpR.reset();
    this.buffetModeA.reset();
    this.buffetModeB.reset();
    this.buffetLp.reset();
    this.advectVelBuf.fill(8.0);
    this.advectAirBuf.fill(0);
    this.advectWriteIdx = 0;
  }

  private applyVortexFilters(vL: number, vR: number): void {
    // Q scales gently with wind speed but is STRICTLY clamped <= 7.2 (<= 7.5 spec!)
    const qL = clamp(2.6 + 0.24 * vL, 2.4, MAX_WHISTLE_Q);
    const qR = clamp(2.6 + 0.24 * vR, 2.4, MAX_WHISTLE_Q);

    const fL0 = clamp((STROUHAL * vL) / OBSTACLE_DIAMETERS_M[0], 24, 900);
    const fL1 = clamp((STROUHAL * vL) / OBSTACLE_DIAMETERS_M[1], 45, 1150);
    const fL2 = clamp((STROUHAL * vL) / OBSTACLE_DIAMETERS_M[2], 75, 1450);

    const fR0 = clamp((STROUHAL * vR) / OBSTACLE_DIAMETERS_M[0], 24, 900);
    const fR1 = clamp((STROUHAL * vR) / OBSTACLE_DIAMETERS_M[1], 45, 1150);
    const fR2 = clamp((STROUHAL * vR) / OBSTACLE_DIAMETERS_M[2], 75, 1450);

    this.svfL0.setBandpassNorm(fL0, qL * 0.72, this.sr);
    this.svfL1.setBandpassNorm(fL1, qL * 0.88, this.sr);
    this.svfL2.setBandpassNorm(fL2, Math.min(MAX_WHISTLE_Q, qL), this.sr);

    this.svfR0.setBandpassNorm(fR0, qR * 0.72, this.sr);
    this.svfR1.setBandpassNorm(fR1, qR * 0.88, this.sr);
    this.svfR2.setBandpassNorm(fR2, Math.min(MAX_WHISTLE_Q, qR), this.sr);
  }

  public updateControl(dtSec: number, macro: MacroWeatherState): void {
    const gMeso = this.mesoGustOu.step(dtSec);
    const gEddy = this.eddyOu.step(dtSec);
    const dir = this.dirOu.step(dtSec);
    this.leadIsLeft = dir >= 0;

    // Skewed non-Gaussian gust speed v(t) in [3.8, 18.5] m/s
    const u = clamp(0.52 + 0.34 * gMeso + 0.16 * gEddy, 0.02, 1.0);
    const skew = u * (0.45 + 0.55 * u);
    this.curVelLead = clamp(macro.windSpeedMps * (0.62 + 0.68 * skew), 3.8, 18.5);
  }

  /**
   * Advances 220 ms advection sweep, 3-branch Strouhal whistles, and 55-145 Hz dynamic-pressure thrum.
   * Writes exterior wind whistles into `outExtLR[0..1]` and returns mono dynamic-pressure structural thrum.
   */
  public step(weight: number, stereoWidth: number, outExtLR: Float32Array): number {
    if (weight < 0.001) {
      outExtLR[0] = 0;
      outExtLR[1] = 0;
      return 0;
    }

    // Write current windward velocity & turbulent stream into 220 ms advection ring buffer
    const pLead = this.airL.step();
    const pIndep = this.airR.step();

    let readIdx = this.advectWriteIdx - this.advectDelaySamples;
    if (readIdx < 0) readIdx += this.advectCap;

    this.curVelLag = this.advectVelBuf[readIdx];
    const advectedAir = this.advectAirBuf[readIdx];

    this.advectVelBuf[this.advectWriteIdx] = this.curVelLead;
    this.advectAirBuf[this.advectWriteIdx] = pLead;
    if (++this.advectWriteIdx >= this.advectCap) this.advectWriteIdx = 0;

    const vL = this.leadIsLeft ? this.curVelLead : this.curVelLag;
    const vR = this.leadIsLeft ? this.curVelLag : this.curVelLead;

    // Refresh ZDF-SVF Strouhal frequencies & gains every 32 samples (~0.66 ms, click-free)
    if ((++this.subUpdateCounter & 31) === 0) {
      this.applyVortexFilters(vL, vR);
      // Aerodynamic whistle power scales as v^2.2
      this.gainLead = Math.pow(clamp(this.curVelLead / 12.5, 0.22, 1.48), 2.2);
      this.gainLag = Math.pow(clamp(this.curVelLag / 12.5, 0.22, 1.48), 2.2);
      // Dynamic pressure 0.5 * rho * v^2 drives structural canvas/timber buffeting
      const vMean = 0.5 * (vL + vR);
      const vNorm = clamp(vMean / 13.0, 0.25, 1.40);
      this.dynamicPressureGain = vNorm * vNorm;
    }

    const gL = this.leadIsLeft ? this.gainLead : this.gainLag;
    const gR = this.leadIsLeft ? this.gainLag : this.gainLead;

    // Blend 65% advected coherent gust packet + 35% local boundary-layer turbulence
    const srcL = this.leadIsLeft ? pLead : 0.65 * advectedAir + 0.35 * pIndep;
    const srcR = this.leadIsLeft ? 0.65 * advectedAir + 0.35 * pIndep : pLead;

    const wL =
      (this.svfL0.process(srcL) * 0.52 +
        this.svfL1.process(srcL) * 0.34 +
        this.svfL2.process(srcL) * 0.19 +
        this.sheenLpL.process(srcL) * 0.18) *
      gL *
      0.34 *
      weight;

    const wR =
      (this.svfR0.process(srcR) * 0.52 +
        this.svfR1.process(srcR) * 0.34 +
        this.svfR2.process(srcR) * 0.19 +
        this.sheenLpR.process(srcR) * 0.18) *
      gR *
      0.34 *
      weight;

    const mid = 0.5 * (wL + wR);
    const side = 0.5 * (wL - wR) * stereoWidth;
    outExtLR[0] = mid + side;
    outExtLR[1] = mid - side;

    // Dynamic pressure structural canvas/cabin wall low-frequency thrum (55-145 Hz, indoor mono)
    this.buffCore.step();
    const buffRaw = this.buffetLp.process(this.buffCore.brown * 0.72 + this.buffCore.pink * 0.28);
    const buffetMono =
      (this.buffetModeA.process(buffRaw) * 0.58 + this.buffetModeB.process(buffRaw) * 0.42) *
      (0.14 + 0.24 * this.dynamicPressureGain) *
      weight;

    return buffetMono;
  }
}
