import {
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

const RAIL_PANEL_METERS = 25.0;
const BOGIE_WHEELBASE_METERS = 2.45;
const COUPLER_ADJACENT_BOGIE_METERS = 5.20;
const QUEUE_SLOTS = 12;

/**
 * 25m Rail Dual-Bogie Kinematic Sleeper Train (`train` Pod Scene & `sleeper-train` Nature Track):
 * - Cruise velocity O-U slow grade drift across 61-85 km/h (16.94 - 23.61 m/s).
 * - Exact 25m rail-joint 4-beat cadence (`da-dum ... da-dum`) with per-joint randomized gap width,
 *   pillow/foot dual-bogie micro-panning, and heavy sleeper-berth suspension LPF (< 165-680 Hz).
 * - Continuous wheel-rail rolling low-frequency bed (48-175 Hz) + 0.82 Hz air-spring coach sway.
 * - Ultra-rare distant-track passing-train Doppler airflow sweep strictly lowpassed < 340 Hz.
 */
export class SleeperTrainModule {
  private readonly sr: number;
  private readonly rng: FastRng;
  private readonly rollCoreL: PinkBrownCore;
  private readonly rollCoreR: PinkBrownCore;
  private readonly hitNoise: PinkBrownCore;
  private readonly passNoise: PinkBrownCore;
  private readonly speedOu: OuDrift;

  // Preallocated zero-GC ring queue for scheduled axle-over-joint hits
  private readonly qCountdown: Int32Array;
  private readonly qAmp: Float32Array;
  private readonly qPanL: Float32Array;
  private readonly qPanR: Float32Array;
  private readonly qActive: Uint8Array;

  // Bogie suspension modal resonators + berth floor lowpass (165-680 Hz)
  private readonly springModeL = new CytomicSvf();  // 68 Hz coil spring
  private readonly springModeR = new CytomicSvf();
  private readonly bolsterModeL = new CytomicSvf(); // 138 Hz steel bolster
  private readonly bolsterModeR = new CytomicSvf();
  private readonly timberModeL = new CytomicSvf();  // 285 Hz walnut berth floor
  private readonly timberModeR = new CytomicSvf();
  private readonly berthLpfL = new CytomicSvf();
  private readonly berthLpfR = new CytomicSvf();

  // Continuous wheel-rail rolling bed (48-175 Hz) + interior cabin hush
  private readonly rollHp = new CytomicSvf();
  private readonly rollLp = new CytomicSvf();
  private readonly railSheenLpL = new CytomicSvf();
  private readonly railSheenLpR = new CytomicSvf();

  // Rare passing-train Doppler sweep (< 340 Hz LPF)
  private readonly passBp = new CytomicSvf();
  private readonly passLpf = new CytomicSvf();
  private passPhase = 0;
  private passDurSamples = 1;
  private passCountdownSamples: number;
  private passStartRight = false;

  // Soft-attack impulse envelopes for left/right bogie suspension excitation
  private hitTargetL = 0;
  private hitEnvL = 0;
  private hitTargetR = 0;
  private hitEnvR = 0;
  private readonly hitAttackAlpha: number;
  private readonly hitDecayMult: number;

  private speedMps = 20.2; // ~72.7 km/h
  private railPosMeters = 18.5; // Start near first joint for immediate tactile realism
  private swaySin = 0;
  private swayCos = 1;
  private readonly swayEps: number;
  private deepSoftFactor = 0;
  private passSubCounter = 0;

  constructor(sr = 48000, seed = 0x54524149) {
    this.sr = Math.max(8000, sr);
    this.rng = new FastRng(seed);
    this.rollCoreL = new PinkBrownCore(seed ^ 0x12345678);
    this.rollCoreR = new PinkBrownCore(seed ^ 0x87654321);
    this.hitNoise = new PinkBrownCore(seed ^ 0xabcdef01);
    this.passNoise = new PinkBrownCore(seed ^ 0x10fedcba);

    // Grade drift tau = 45s across 61..85 km/h (mean 73 km/h = 20.28 m/s)
    this.speedOu = new OuDrift(seed ^ 0x7373, 73.0, 45.0, 5.2, 61.0, 85.0);

    this.qCountdown = new Int32Array(QUEUE_SLOTS);
    this.qAmp = new Float32Array(QUEUE_SLOTS);
    this.qPanL = new Float32Array(QUEUE_SLOTS);
    this.qPanR = new Float32Array(QUEUE_SLOTS);
    this.qActive = new Uint8Array(QUEUE_SLOTS);

    this.springModeL.setBandpassNorm(68, 3.0, this.sr);
    this.springModeR.setBandpassNorm(69, 3.0, this.sr);
    this.bolsterModeL.setBandpassNorm(138, 2.5, this.sr);
    this.bolsterModeR.setBandpassNorm(141, 2.5, this.sr);
    this.timberModeL.setBandpassNorm(290, 1.75, this.sr);
    this.timberModeR.setBandpassNorm(298, 1.75, this.sr);

    this.berthLpfL.setLowpass(460, INV_SQRT2, this.sr);
    this.berthLpfR.setLowpass(460, INV_SQRT2, this.sr);

    this.rollHp.setHighpass(46, INV_SQRT2, this.sr);
    this.rollLp.setLowpass(172, INV_SQRT2, this.sr);
    this.railSheenLpL.setLowpass(540, 0.68, this.sr);
    this.railSheenLpR.setLowpass(540, 0.68, this.sr);

    this.passBp.setBandpassNorm(210, 1.6, this.sr);
    this.passLpf.setLowpass(340, INV_SQRT2, this.sr);
    this.passCountdownSamples = Math.floor(this.rng.nextRange(48, 115) * this.sr);

    // 4.5 ms cushioned berth attack, 42 ms mechanical excitation pulse
    this.hitAttackAlpha = 1 - Math.exp(-1 / (0.0045 * this.sr));
    this.hitDecayMult = Math.exp(-1 / (0.042 * this.sr));
    this.swayEps = 2 * Math.sin((Math.PI * 0.82) / this.sr);
  }

  public reset(): void {
    this.qActive.fill(0);
    this.hitTargetL = 0;
    this.hitEnvL = 0;
    this.hitTargetR = 0;
    this.hitEnvR = 0;
    this.springModeL.reset();
    this.springModeR.reset();
    this.bolsterModeL.reset();
    this.bolsterModeR.reset();
    this.timberModeL.reset();
    this.timberModeR.reset();
    this.berthLpfL.reset();
    this.berthLpfR.reset();
    this.rollHp.reset();
    this.rollLp.reset();
    this.railSheenLpL.reset();
    this.railSheenLpR.reset();
    this.passBp.reset();
    this.passLpf.reset();
    this.passPhase = 0;
  }

  public updateControl(dtSec: number, deepSleepFactor01: number): void {
    const vKmh = clamp(this.speedOu.step(dtSec), 61.0, 85.0);
    this.speedMps = vKmh / 3.6;
    this.deepSoftFactor = clamp(deepSleepFactor01, 0, 1);

    // Suspension floor lowpass sweeps within 165..680 Hz based on speed & sleep stage
    const speedRatio = (vKmh - 61.0) / 24.0;
    const floorCutoff = clamp(
      (340 + 260 * speedRatio) * (1 - 0.36 * this.deepSoftFactor),
      165,
      680
    );
    this.berthLpfL.setLowpass(floorCutoff, INV_SQRT2, this.sr);
    this.berthLpfR.setLowpass(floorCutoff, INV_SQRT2, this.sr);
  }

  private enqueueAxleHit(delaySec: number, amp: number, pan: number): void {
    let slot = -1;
    for (let i = 0; i < QUEUE_SLOTS; i++) {
      if (this.qActive[i] === 0) {
        slot = i;
        break;
      }
    }
    if (slot < 0) return;

    const theta = (clamp(pan, -1, 1) + 1) * QUARTER_PI;
    this.qActive[slot] = 1;
    this.qCountdown[slot] = Math.max(1, Math.round(delaySec * this.sr));
    this.qAmp[slot] = amp;
    this.qPanL[slot] = Math.cos(theta);
    this.qPanR[slot] = Math.sin(theta);
  }

  private scheduleRailJointFourBeat(): void {
    const v = Math.max(15.0, this.speedMps);
    // Random joint gap width factor (welded seam vs thermal expansion gap)
    const gapFactor = this.rng.nextRange(0.72, 1.28) * (1 - 0.18 * this.deepSoftFactor);
    const dtIntra = BOGIE_WHEELBASE_METERS / v;
    const dtCoupler = (BOGIE_WHEELBASE_METERS + COUPLER_ADJACENT_BOGIE_METERS) / v;

    // Bogie A (pillow end: subtle left micro-stage) -> `da-dum`
    this.enqueueAxleHit(0.001, 0.88 * gapFactor, -0.16);
    this.enqueueAxleHit(dtIntra, 1.00 * gapFactor, -0.11);

    // Adjacent Bogie B across car coupler (foot end: subtle right micro-stage) -> `... da-dum`
    const adjScale = this.rng.nextRange(0.74, 0.94);
    this.enqueueAxleHit(dtCoupler, 0.80 * gapFactor * adjScale, 0.13);
    this.enqueueAxleHit(dtCoupler + dtIntra, 0.92 * gapFactor * adjScale, 0.17);
  }

  /**
   * Advances 25m rail kinematics, wheel-rail rolling bed, and rare passing-train Doppler.
   * Writes stereo cabin output (>165 Hz) into `outExtLR[0..1]` and returns `<175 Hz` mono coach bed.
   */
  public step(weight: number, stereoWidth: number, outExtLR: Float32Array): number {
    if (weight < 0.001) {
      outExtLR[0] = 0;
      outExtLR[1] = 0;
      return 0;
    }

    // 1. Advance kinematic position along 25m rail panels
    this.railPosMeters += this.speedMps / this.sr;
    if (this.railPosMeters >= RAIL_PANEL_METERS) {
      this.railPosMeters -= RAIL_PANEL_METERS;
      this.scheduleRailJointFourBeat();
    }

    // Tick scheduled 4-axle hits
    for (let i = 0; i < QUEUE_SLOTS; i++) {
      if (this.qActive[i] !== 0) {
        const rem = this.qCountdown[i] - 1;
        if (rem <= 0) {
          this.qActive[i] = 0;
          const a = this.qAmp[i];
          this.hitTargetL = Math.min(1.8, this.hitTargetL + a * this.qPanL[i]);
          this.hitTargetR = Math.min(1.8, this.hitTargetR + a * this.qPanR[i]);
        } else {
          this.qCountdown[i] = rem;
        }
      }
    }

    this.hitTargetL *= this.hitDecayMult;
    this.hitTargetR *= this.hitDecayMult;
    if (this.hitTargetL < DENORMAL_EPS) this.hitTargetL = 0;
    if (this.hitTargetR < DENORMAL_EPS) this.hitTargetR = 0;
    this.hitEnvL += this.hitAttackAlpha * (this.hitTargetL - this.hitEnvL);
    this.hitEnvR += this.hitAttackAlpha * (this.hitTargetR - this.hitEnvR);
    if (this.hitEnvL < DENORMAL_EPS) this.hitEnvL = 0;
    if (this.hitEnvR < DENORMAL_EPS) this.hitEnvR = 0;

    this.hitNoise.step();
    const mechExc = this.hitNoise.brown * 0.58 + this.hitNoise.pink * 0.42;
    const excL = mechExc * this.hitEnvL;
    const excR = mechExc * this.hitEnvR;

    // Mono-safe <150 Hz bogie coil-spring & steel-bolster thud
    const bogieLowL = this.springModeL.process(excL) * 0.68 + this.bolsterModeL.process(excL) * 0.46;
    const bogieLowR = this.springModeR.process(excR) * 0.68 + this.bolsterModeR.process(excR) * 0.46;
    const bogieLowMono = 0.5 * (bogieLowL + bogieLowR) * 0.52;

    // Mid-low walnut floor cushioned cadence filtered through berth suspension LPF (165-680 Hz)
    const berthMidL = this.berthLpfL.process(this.timberModeL.process(excL) * 0.42 + bogieLowL * 0.35);
    const berthMidR = this.berthLpfR.process(this.timberModeR.process(excR) * 0.42 + bogieLowR * 0.35);

    // 2. Continuous 48-175 Hz wheel-rail rolling bed + 0.82 Hz air-spring sway (Magic-Circle, 0 Math.sin)
    const pL = this.rollCoreL.step();
    const pR = this.rollCoreR.step();
    const sNext = this.swaySin + this.swayEps * this.swayCos;
    const cNext = this.swayCos - this.swayEps * sNext;
    this.swaySin = sNext;
    this.swayCos = cNext;
    const sway = 1.0 + 0.065 * sNext;

    const rollRaw = 0.5 * (this.rollCoreL.brown + this.rollCoreR.brown) * 0.65 + 0.25 * (pL + pR);
    const rollMono = this.rollLp.process(this.rollHp.process(rollRaw)) * 0.32 * sway;

    const sheenL = this.railSheenLpL.process(pL) * 0.14 * sway;
    const sheenR = this.railSheenLpR.process(pR) * 0.14 * sway;

    // 3. Ultra-rare distant-track passing-train Doppler airflow sweep (< 340 Hz LPF)
    let dopplerL = 0;
    let dopplerR = 0;
    if (this.passPhase > 0) {
      const u = this.passPhase / this.passDurSamples;
      if (u >= 1.0) {
        this.passPhase = 0;
      } else {
        this.passPhase++;
        // Smooth raised-cosine passing bell envelope
        const bell = 0.5 * (1 - Math.cos(TWO_PI * u));
        if ((++this.passSubCounter & 63) === 0) {
          // Smooth S-curve Doppler pitch drop from 248 Hz -> 142 Hz
          const dopplerHz = 195 - 53 * Math.tanh((u - 0.5) * 5.2);
          this.passBp.setBandpassNorm(dopplerHz, 1.55, this.sr);
        }
        this.passNoise.step();
        const whoosh = this.passLpf.process(
          this.passBp.process(this.passNoise.brown * 0.55 + this.passNoise.pink * 0.45)
        ) * bell * 0.19;
        const pan = (this.passStartRight ? 1 : -1) * (0.38 - 0.76 * u);
        const theta = (pan + 1) * QUARTER_PI;
        dopplerL = whoosh * Math.cos(theta);
        dopplerR = whoosh * Math.sin(theta);
      }
    } else if (--this.passCountdownSamples <= 0) {
      this.passDurSamples = Math.floor(this.rng.nextRange(3.4, 5.4) * this.sr);
      this.passPhase = 1;
      this.passStartRight = this.rng.next01() >= 0.5;
      this.passCountdownSamples = Math.floor(this.rng.nextShiftedPoisson(68, 52) * this.sr);
    }

    const cabL = (berthMidL * 0.46 + sheenL + dopplerL) * weight;
    const cabR = (berthMidR * 0.46 + sheenR + dopplerR) * weight;
    const mid = 0.5 * (cabL + cabR);
    const side = 0.5 * (cabL - cabR) * stereoWidth;
    outExtLR[0] = mid + side;
    outExtLR[1] = mid - side;

    return (rollMono + bogieLowMono) * weight;
  }
}
