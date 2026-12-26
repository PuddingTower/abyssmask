import {
  AllpassStage,
  clamp,
  CytomicSvf,
  DENORMAL_EPS,
  INV_SQRT2,
  type MacroWeatherState,
  OnePoleSmoother,
  OuDrift,
  PinkBrownCore
} from '../primitives';

export type KarmanWindProfileId = 'forest-snow' | 'canyon-howl';

interface KarmanWindProfile {
  readonly breathTauSec: number;
  readonly mesoTauSec: number;
  readonly eddyTauSec: number;
  readonly gustAtkSec: number;
  readonly gustRelSec: number;
  readonly sweepMinSec: number;
  readonly sweepSpanSec: number;
  readonly baseHpHz: number;
  readonly bodyCenterHz: number;
  readonly f0MinHz: number;
  readonly f0SpanHz: number;
  readonly f1MinHz: number;
  readonly f1SpanHz: number;
  readonly f2MinHz: number;
  readonly f2SpanHz: number;
  readonly qMin: number;
  readonly qSpan: number;
  readonly qMax: number;
  readonly bodyWeight: number;
  readonly f0Weight: number;
  readonly f1Weight: number;
  readonly f2Weight: number;
  readonly needleFreqMinHz: number;
  readonly needleFreqSpanHz: number;
  readonly needleWeight: number;
  readonly snowBrushFreqHz: number;
  readonly snowLpHz: number;
  readonly snowWeight: number;
  readonly outGain: number;
  readonly buffetScale: number;
}

/**
 * Cross-verified alpine & conifer wind profiles calibrated against Bilibili "自然音乐"
 * blizzard & snow-forest field recordings (`BV1yGxsewEGk`, `BV11918Y7Eot`, `BV1xQaJzwEos`):
 * - `forest-snow` (default): Deep mournful breathing alpine canyon/pine howl (195-1150 Hz)
 *   layered with restrained, silky spindrift snow & pine-needle air brush (2-6.8 kHz).
 * - `canyon-howl`: Deep sheltered alpine ridge howl with soft eaves-filtered air tail.
 */
export const KARMAN_WIND_PROFILES: Record<KarmanWindProfileId, KarmanWindProfile> = {
  'forest-snow': {
    breathTauSec: 11.4,
    mesoTauSec: 4.2,
    eddyTauSec: 0.92,
    gustAtkSec: 0.72,
    gustRelSec: 2.75,
    sweepMinSec: 1.40,
    sweepSpanSec: 1.55,
    baseHpHz: 96,
    bodyCenterHz: 162,
    f0MinHz: 192,
    f0SpanHz: 190,
    f1MinHz: 335,
    f1SpanHz: 405,
    f2MinHz: 610,
    f2SpanHz: 560,
    qMin: 2.40,
    qSpan: 2.15,
    qMax: 4.65,
    bodyWeight: 0.28,
    f0Weight: 0.60,
    f1Weight: 0.86,
    f2Weight: 0.40,
    needleFreqMinHz: 2150,
    needleFreqSpanHz: 1250,
    needleWeight: 0.135,
    snowBrushFreqHz: 5400,
    snowLpHz: 6800,
    snowWeight: 0.125,
    outGain: 0.84,
    buffetScale: 0.036
  },
  'canyon-howl': {
    breathTauSec: 12.4,
    mesoTauSec: 4.6,
    eddyTauSec: 1.05,
    gustAtkSec: 0.80,
    gustRelSec: 3.10,
    sweepMinSec: 1.55,
    sweepSpanSec: 1.45,
    baseHpHz: 90,
    bodyCenterHz: 152,
    f0MinHz: 185,
    f0SpanHz: 180,
    f1MinHz: 315,
    f1SpanHz: 380,
    f2MinHz: 560,
    f2SpanHz: 520,
    qMin: 2.55,
    qSpan: 2.20,
    qMax: 4.80,
    bodyWeight: 0.28,
    f0Weight: 0.64,
    f1Weight: 0.82,
    f2Weight: 0.34,
    needleFreqMinHz: 1650,
    needleFreqSpanHz: 950,
    needleWeight: 0.08,
    snowBrushFreqHz: 3600,
    snowLpHz: 4200,
    snowWeight: 0.04,
    outGain: 0.86,
    buffetScale: 0.038
  }
};

const ADVECT_CTRL_CAP = 512;

/**
 * Multi-Scale Atmospheric Boundary-Layer & Pine-Canopy Blizzard Wind (`blizzard-wind`):
 * - Non-Gaussian skewed 3-scale gust field with asymmetric sighing envelope (brisk swell, long exhale).
 * - Wideband mournful canyon/bough vortex formants (190-1150 Hz, strict `Q <= 4.8`, sqrt(Q) compensated).
 * - Restrained silky pine-needle wake & spindrift snow-crystal air brush (1.8-6.8 kHz), smoothly softened
 *   during deep sleep via `sleepProtect01`.
 * - 1.4-3.0s continuous fractional control-envelope spatial traversal across independent binaural streams
 *   (zero 220ms comb filtering, zero boolean sign-flip jumps, zero Math.sin/exp/pow in `step()`).
 */
export class KarmanWindModule {
  private readonly sr: number;
  private readonly cfg: KarmanWindProfile;

  private readonly airL: PinkBrownCore;
  private readonly airR: PinkBrownCore;
  private readonly buffCore: PinkBrownCore;

  private readonly breathOu: OuDrift;
  private readonly mesoGustOu: OuDrift;
  private readonly eddyOu: OuDrift;
  private readonly azimuthOu: OuDrift;

  private readonly windHpL = new CytomicSvf();
  private readonly windHpR = new CytomicSvf();
  private readonly bodyBpL = new CytomicSvf();
  private readonly bodyBpR = new CytomicSvf();

  private readonly svfL0 = new CytomicSvf();
  private readonly svfL1 = new CytomicSvf();
  private readonly svfL2 = new CytomicSvf();
  private readonly svfR0 = new CytomicSvf();
  private readonly svfR1 = new CytomicSvf();
  private readonly svfR2 = new CytomicSvf();

  private readonly airHpL = new CytomicSvf();
  private readonly airHpR = new CytomicSvf();
  private readonly needleBpL = new CytomicSvf();
  private readonly needleBpR = new CytomicSvf();
  private readonly snowBpL = new CytomicSvf();
  private readonly snowBpR = new CytomicSvf();
  private readonly snowLpL = new CytomicSvf();
  private readonly snowLpR = new CytomicSvf();

  private readonly canopyApL: AllpassStage;
  private readonly canopyApR: AllpassStage;

  private readonly buffetHp = new CytomicSvf();
  private readonly buffetModeA = new CytomicSvf();
  private readonly buffetModeB = new CytomicSvf();

  private readonly gustHistory = new Float32Array(ADVECT_CTRL_CAP);
  private gustWriteIdx = 0;
  private gustSampleAccum = 0;
  private readonly gustRecordIntervalSec = 0.008;

  private sighGust01 = 0.38;
  private smoothAzimuth = 0.12;
  private lastAppliedSnowLpHz = 6800;

  private flurryEnvL = 0.5;
  private flurryEnvR = 0.5;
  private readonly flurryAlpha: number;

  private readonly gainHowlLSmoother: OnePoleSmoother;
  private readonly gainHowlRSmoother: OnePoleSmoother;
  private readonly gainSnowLSmoother: OnePoleSmoother;
  private readonly gainSnowRSmoother: OnePoleSmoother;
  private readonly panTiltLSmoother: OnePoleSmoother;
  private readonly panTiltRSmoother: OnePoleSmoother;
  private readonly buffetGainSmoother: OnePoleSmoother;

  constructor(sr = 48000, seed = 0x57494e44, profile: KarmanWindProfileId = 'forest-snow') {
    this.sr = Math.max(8000, sr);
    this.cfg = KARMAN_WIND_PROFILES[profile];

    this.airL = new PinkBrownCore(seed ^ 0x11112222);
    this.airR = new PinkBrownCore(seed ^ 0x33334444);
    this.buffCore = new PinkBrownCore(seed ^ 0x55556666);

    this.breathOu = new OuDrift(seed ^ 0x6677, 0, this.cfg.breathTauSec, 0.52, -1, 1);
    this.mesoGustOu = new OuDrift(seed ^ 0x7788, 0, this.cfg.mesoTauSec, 0.48, -1, 1);
    this.eddyOu = new OuDrift(seed ^ 0x99aa, 0, this.cfg.eddyTauSec, 0.36, -1, 1);
    this.azimuthOu = new OuDrift(seed ^ 0xbbcc, 0.15, 19.5, 0.52, -1, 1);

    const apL = Math.round(0.0041 * this.sr);
    const apR = Math.round(0.0067 * this.sr);
    this.canopyApL = new AllpassStage(apL + 8, apL, 0.36);
    this.canopyApR = new AllpassStage(apR + 8, apR, 0.36);

    this.flurryAlpha = 1 - Math.exp((-2 * Math.PI * 15.5) / this.sr);

    this.gainHowlLSmoother = new OnePoleSmoother(0.32, 0.04, this.sr);
    this.gainHowlRSmoother = new OnePoleSmoother(0.32, 0.04, this.sr);
    this.gainSnowLSmoother = new OnePoleSmoother(0.22, 0.04, this.sr);
    this.gainSnowRSmoother = new OnePoleSmoother(0.22, 0.04, this.sr);
    this.panTiltLSmoother = new OnePoleSmoother(1.0, 0.08, this.sr);
    this.panTiltRSmoother = new OnePoleSmoother(1.0, 0.08, this.sr);
    this.buffetGainSmoother = new OnePoleSmoother(0.01, 0.06, this.sr);

    this.gustHistory.fill(0.38);
    this.configureStaticFilters();
    this.applyFormantFilters(0.40, 0.40);
  }

  private configureStaticFilters(): void {
    const sr = this.sr;
    const c = this.cfg;

    this.windHpL.setHighpass(c.baseHpHz, 0.68, sr);
    this.windHpR.setHighpass(c.baseHpHz * 1.04, 0.68, sr);
    this.bodyBpL.setBandpassNorm(c.bodyCenterHz, 0.86, sr);
    this.bodyBpR.setBandpassNorm(c.bodyCenterHz * 1.05, 0.86, sr);

    this.airHpL.setHighpass(1550, 0.70, sr);
    this.airHpR.setHighpass(1620, 0.70, sr);
    this.needleBpL.setBandpassNorm(c.needleFreqMinHz, 0.90, sr);
    this.needleBpR.setBandpassNorm(c.needleFreqMinHz * 1.05, 0.90, sr);
    this.snowBpL.setBandpassNorm(c.snowBrushFreqHz, 0.72, sr);
    this.snowBpR.setBandpassNorm(c.snowBrushFreqHz * 1.04, 0.72, sr);
    this.snowLpL.setLowpass(c.snowLpHz, INV_SQRT2, sr);
    this.snowLpR.setLowpass(c.snowLpHz, INV_SQRT2, sr);
    this.lastAppliedSnowLpHz = c.snowLpHz;

    this.buffetHp.setHighpass(72, INV_SQRT2, sr);
    this.buffetModeA.setBandpassNorm(96, 1.25, sr);
    this.buffetModeB.setBandpassNorm(168, 1.15, sr);
  }

  public reset(): void {
    this.windHpL.reset();
    this.windHpR.reset();
    this.bodyBpL.reset();
    this.bodyBpR.reset();
    this.svfL0.reset();
    this.svfL1.reset();
    this.svfL2.reset();
    this.svfR0.reset();
    this.svfR1.reset();
    this.svfR2.reset();
    this.airHpL.reset();
    this.airHpR.reset();
    this.needleBpL.reset();
    this.needleBpR.reset();
    this.snowBpL.reset();
    this.snowBpR.reset();
    this.snowLpL.reset();
    this.snowLpR.reset();
    this.canopyApL.reset();
    this.canopyApR.reset();
    this.buffetHp.reset();
    this.buffetModeA.reset();
    this.buffetModeB.reset();
    this.gustHistory.fill(0.38);
    this.gustWriteIdx = 0;
    this.gustSampleAccum = 0;
    this.sighGust01 = 0.38;
    this.flurryEnvL = 0.5;
    this.flurryEnvR = 0.5;
  }

  private readDelayedGust(delaySec: number): number {
    const delaySlots = clamp(delaySec / this.gustRecordIntervalSec, 1, ADVECT_CTRL_CAP - 3);
    let readPos = this.gustWriteIdx - 1 - delaySlots;
    while (readPos < 0) readPos += ADVECT_CTRL_CAP;
    const i0 = Math.floor(readPos);
    const frac = readPos - i0;
    const i1 = i0 + 1 >= ADVECT_CTRL_CAP ? 0 : i0 + 1;
    return this.gustHistory[i0] + frac * (this.gustHistory[i1] - this.gustHistory[i0]);
  }

  private applyFormantFilters(gL: number, gR: number): void {
    const sr = this.sr;
    const c = this.cfg;

    const qL = clamp(c.qMin + c.qSpan * gL, 2.0, c.qMax);
    const qR = clamp(c.qMin + c.qSpan * gR, 2.0, c.qMax);

    const fL0 = c.f0MinHz + c.f0SpanHz * gL;
    const fL1 = c.f1MinHz + c.f1SpanHz * gL;
    const fL2 = c.f2MinHz + c.f2SpanHz * gL;

    const fR0 = (c.f0MinHz + c.f0SpanHz * gR) * 1.045;
    const fR1 = (c.f1MinHz + c.f1SpanHz * gR) * 0.965;
    const fR2 = (c.f2MinHz + c.f2SpanHz * gR) * 1.035;

    this.svfL0.setBandpassNorm(fL0, qL * 0.78, sr);
    this.svfL1.setBandpassNorm(fL1, qL, sr);
    this.svfL2.setBandpassNorm(fL2, qL * 0.84, sr);

    this.svfR0.setBandpassNorm(fR0, qR * 0.78, sr);
    this.svfR1.setBandpassNorm(fR1, qR, sr);
    this.svfR2.setBandpassNorm(fR2, qR * 0.84, sr);

    const needleL = c.needleFreqMinHz + c.needleFreqSpanHz * gL;
    const needleR = (c.needleFreqMinHz + c.needleFreqSpanHz * gR) * 1.04;
    this.needleBpL.setBandpassNorm(needleL, 0.92, sr);
    this.needleBpR.setBandpassNorm(needleR, 0.92, sr);
  }

  public updateControl(dtSec: number, macro: MacroWeatherState, sleepProtect01 = 0): void {
    const c = this.cfg;
    const sp = clamp(sleepProtect01, 0, 1);
    const gBreath = this.breathOu.step(dtSec);
    const gMeso = this.mesoGustOu.step(dtSec);
    const gEddy = this.eddyOu.step(dtSec);
    const rawAz = this.azimuthOu.step(dtSec);

    const azAlpha = clamp(dtSec / (1.6 + dtSec), 0, 1);
    this.smoothAzimuth += azAlpha * (rawAz - this.smoothAzimuth);

    const macroNorm = clamp((macro.windSpeedMps - 3.6) / 14.2, 0.14, 1.0);
    const u = clamp(0.48 + 0.26 * gBreath + 0.30 * gMeso + 0.16 * gEddy, 0.03, 1.0);
    const rawGust = clamp(u * u * (0.52 + 0.48 * u) * (0.55 + 0.75 * macroNorm), 0.05, 1.0);

    const tau = rawGust > this.sighGust01 ? c.gustAtkSec : c.gustRelSec;
    const gAlpha = clamp(dtSec / (tau + dtSec), 0, 1);
    this.sighGust01 = clamp(this.sighGust01 + gAlpha * (rawGust - this.sighGust01), 0.04, 1.0);

    this.gustSampleAccum += dtSec;
    while (this.gustSampleAccum >= this.gustRecordIntervalSec) {
      this.gustSampleAccum -= this.gustRecordIntervalSec;
      this.gustHistory[this.gustWriteIdx] = this.sighGust01;
      if (++this.gustWriteIdx >= ADVECT_CTRL_CAP) this.gustWriteIdx = 0;
    }

    const az = this.smoothAzimuth;
    const absAz = Math.abs(az);
    const sweepDelaySec = c.sweepMinSec + c.sweepSpanSec * absAz;
    const delayedGust = this.readDelayedGust(sweepDelaySec);

    const dirBlend = clamp(0.5 + 0.5 * (az / (0.28 + absAz)), 0, 1);
    const gL = (1 - dirBlend) * this.sighGust01 + dirBlend * delayedGust;
    const gR = dirBlend * this.sighGust01 + (1 - dirBlend) * delayedGust;

    this.applyFormantFilters(gL, gR);

    // Smooth sleep-protection softening of icy spindrift HF tail (6800 -> 3400 Hz)
    const targetSnowLp = clamp(c.snowLpHz * (1 - 0.48 * sp), 2400, c.snowLpHz);
    if (Math.abs(targetSnowLp - this.lastAppliedSnowLpHz) > 35) {
      this.lastAppliedSnowLpHz = targetSnowLp;
      this.snowLpL.setLowpass(targetSnowLp, INV_SQRT2, this.sr);
      this.snowLpR.setLowpass(targetSnowLp, INV_SQRT2, this.sr);
    }

    const qCompL = Math.sqrt(clamp((c.qMin + c.qSpan * gL) / 2.25, 0.9, 1.5));
    const qCompR = Math.sqrt(clamp((c.qMin + c.qSpan * gR) / 2.25, 0.9, 1.5));

    const howlGainL = (0.18 + 0.98 * gL * Math.sqrt(gL)) * qCompL * c.outGain;
    const howlGainR = (0.18 + 0.98 * gR * Math.sqrt(gR)) * qCompR * c.outGain;

    const snowSleepScale = 1 - 0.46 * sp;
    const snowGainL = (0.12 + 1.02 * gL * gL) * c.outGain * snowSleepScale;
    const snowGainR = (0.12 + 1.02 * gR * gR) * c.outGain * snowSleepScale;

    this.gainHowlLSmoother.setTarget(howlGainL);
    this.gainHowlRSmoother.setTarget(howlGainR);
    this.gainSnowLSmoother.setTarget(snowGainL);
    this.gainSnowRSmoother.setTarget(snowGainR);

    this.panTiltLSmoother.setTarget(1.0 - 0.24 * az);
    this.panTiltRSmoother.setTarget(1.0 + 0.24 * az);

    const gMean = 0.5 * (gL + gR);
    this.buffetGainSmoother.setTarget(c.buffetScale * gMean * gMean);
  }

  public step(weight: number, stereoWidth: number, outExtLR: Float32Array): number {
    if (weight < 0.001) {
      outExtLR[0] = 0;
      outExtLR[1] = 0;
      return 0;
    }

    const c = this.cfg;
    const gHowlL = this.gainHowlLSmoother.step();
    const gHowlR = this.gainHowlRSmoother.step();
    const gSnowL = this.gainSnowLSmoother.step();
    const gSnowR = this.gainSnowRSmoother.step();
    const tiltL = this.panTiltLSmoother.step();
    const tiltR = this.panTiltRSmoother.step();
    const gBuff = this.buffetGainSmoother.step();

    const pL = this.airL.step();
    const pR = this.airR.step();
    const wWhiteL = this.airL.white;
    const wWhiteR = this.airR.white;

    const absWL = wWhiteL >= 0 ? wWhiteL : -wWhiteL;
    const absWR = wWhiteR >= 0 ? wWhiteR : -wWhiteR;
    this.flurryEnvL += this.flurryAlpha * (absWL - this.flurryEnvL);
    this.flurryEnvR += this.flurryAlpha * (absWR - this.flurryEnvR);
    const flurryModL = clamp(1.0 + (this.flurryEnvL - 0.5) * 9.5, 0.72, 1.34);
    const flurryModR = clamp(1.0 + (this.flurryEnvR - 0.5) * 9.5, 0.72, 1.34);

    const lowMidSrcL = this.windHpL.process(pL * 0.78 + wWhiteL * 0.14);
    const lowMidSrcR = this.windHpR.process(pR * 0.78 + wWhiteR * 0.14);

    const howlRawL =
      (this.bodyBpL.process(lowMidSrcL) * c.bodyWeight +
        this.svfL0.process(lowMidSrcL) * c.f0Weight +
        this.svfL1.process(lowMidSrcL) * c.f1Weight +
        this.svfL2.process(lowMidSrcL) * c.f2Weight) *
      gHowlL;

    const howlRawR =
      (this.bodyBpR.process(lowMidSrcR) * c.bodyWeight +
        this.svfR0.process(lowMidSrcR) * c.f0Weight +
        this.svfR1.process(lowMidSrcR) * c.f1Weight +
        this.svfR2.process(lowMidSrcR) * c.f2Weight) *
      gHowlR;

    const howlL = 0.72 * howlRawL + 0.28 * this.canopyApL.process(howlRawL);
    const howlR = 0.72 * howlRawR + 0.28 * this.canopyApR.process(howlRawR);

    const hiSrcL = this.airHpL.process(wWhiteL * 0.56 + pL * 0.44);
    const hiSrcR = this.airHpR.process(wWhiteR * 0.56 + pR * 0.44);

    const snowL =
      this.snowLpL.process(
        this.needleBpL.process(hiSrcL) * c.needleWeight +
          this.snowBpL.process(hiSrcL) * c.snowWeight
      ) *
      gSnowL *
      flurryModL;

    const snowR =
      this.snowLpR.process(
        this.needleBpR.process(hiSrcR) * c.needleWeight +
          this.snowBpR.process(hiSrcR) * c.snowWeight
      ) *
      gSnowR *
      flurryModR;

    const chL = (howlL + snowL) * tiltL * weight;
    const chR = (howlR + snowR) * tiltR * weight;

    const mid = 0.5 * (chL + chR);
    const side = 0.5 * (chL - chR) * stereoWidth;
    outExtLR[0] = mid + side;
    outExtLR[1] = mid - side;

    if (gBuff < DENORMAL_EPS) return 0;
    const bPink = this.buffCore.step();
    const buffSrc = this.buffetHp.process(bPink * 0.65 + this.buffCore.brown * 0.35);
    return (
      (this.buffetModeA.process(buffSrc) * 0.56 + this.buffetModeB.process(buffSrc) * 0.44) *
      gBuff *
      weight
    );
  }
}
