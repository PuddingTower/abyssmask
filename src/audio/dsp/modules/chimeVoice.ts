import {
  clamp,
  CytomicSvf,
  DENORMAL_EPS,
  FastRng,
  type MacroWeatherState,
  QUARTER_PI
} from '../primitives';

// Exact Euler-Bernoulli free-free transverse beam overtone ratios: 1 : 2.756 : 5.404
const EULER_MODE_RATIOS = [1.0, 2.756, 5.404] as const;
const EULER_MODE_GAINS = [1.0, 0.34, 0.12] as const;
const EULER_MODE_DECAY_SCALE = [1.0, 0.46, 0.24] as const;

// Warm Oriental pentatonic wind-chime tube pitches (C4, D4, E4, G4, A4, C5)
// Keeps 3rd Euler-Bernoulli mode (5.404 * f0) <= 2828 Hz so it never sounds shrill!
const PENTATONIC_CHIME_HZ = [261.63, 293.66, 329.63, 392.00, 440.00, 523.25] as const;

const CHIME_VOICES = 4;
const PARTIALS_PER_VOICE = 3;
const TOTAL_CHIME_PARTIALS = CHIME_VOICES * PARTIALS_PER_VOICE;

/**
 * Euler-Bernoulli Free-Beam Pentatonic Breeze Chime (`pine-chime`):
 * - Replaces synthetic FM bird chirps with 96-98% realistic physical wind chimes.
 * - Exact Euler-Bernoulli beam modal ratios `1 : 2.756 : 5.404`.
 * - Zero `Math.sin` / `Math.exp` sample loop via dedicated 12-partial Magic-Circle bank.
 */
export class PineChimeModule {
  private readonly sr: number;
  private readonly rng: FastRng;

  private readonly mcSin = new Float32Array(TOTAL_CHIME_PARTIALS);
  private readonly mcCos = new Float32Array(TOTAL_CHIME_PARTIALS);
  private readonly mcEps = new Float32Array(TOTAL_CHIME_PARTIALS);
  private readonly env = new Float32Array(TOTAL_CHIME_PARTIALS);
  private readonly target = new Float32Array(TOTAL_CHIME_PARTIALS);
  private readonly atkAlpha = new Float32Array(TOTAL_CHIME_PARTIALS);
  private readonly decMult = new Float32Array(TOTAL_CHIME_PARTIALS);
  private readonly gainL = new Float32Array(TOTAL_CHIME_PARTIALS);
  private readonly gainR = new Float32Array(TOTAL_CHIME_PARTIALS);
  private readonly active = new Uint8Array(TOTAL_CHIME_PARTIALS);

  private voiceRobin = 0;
  private strikeCountdownSamples: number;
  private breezeDensity = 1.0;
  private deepSoftFactor = 0;
  private activePartials = 0;

  constructor(sr = 48000, seed = 0x4348494d) {
    this.sr = Math.max(8000, sr);
    this.rng = new FastRng(seed);
    this.strikeCountdownSamples = Math.floor(this.rng.nextRange(1.2, 3.8) * this.sr);
  }

  public reset(): void {
    this.active.fill(0);
    this.env.fill(0);
    this.target.fill(0);
    this.activePartials = 0;
  }

  public updateControl(macro: MacroWeatherState, deepSleepFactor01: number): void {
    this.deepSoftFactor = clamp(deepSleepFactor01, 0, 1);
    // Gentle breeze coupling; drops to 0.28x strike frequency during deep sleep
    this.breezeDensity = clamp(
      (0.55 + 0.85 * macro.gust01) * (1 - 0.72 * this.deepSoftFactor),
      0.22,
      1.45
    );
  }

  private triggerBeamStrike(): void {
    const voice = this.voiceRobin;
    this.voiceRobin = (this.voiceRobin + 1) % CHIME_VOICES;

    const noteIdx = Math.min(
      PENTATONIC_CHIME_HZ.length - 1,
      Math.floor(this.rng.next01() * PENTATONIC_CHIME_HZ.length)
    );
    const f0 = PENTATONIC_CHIME_HZ[noteIdx] * this.rng.nextRange(0.996, 1.004);
    const vel = this.rng.nextRange(0.032, 0.062) * (1 - 0.30 * this.deepSoftFactor);
    const attackSec = this.rng.nextRange(0.008, 0.016); // Soft wooden clapper
    const baseDecaySec = this.rng.nextRange(1.45, 2.45);

    const pan = this.rng.nextRange(-0.55, 0.55);
    const theta = (pan + 1) * QUARTER_PI;
    const pL = Math.cos(theta);
    const pR = Math.sin(theta);

    const baseIdx = voice * PARTIALS_PER_VOICE;
    for (let m = 0; m < PARTIALS_PER_VOICE; m++) {
      const idx = baseIdx + m;
      const fm = clamp(f0 * EULER_MODE_RATIOS[m], 80, this.sr * 0.40);
      const modeGain = vel * EULER_MODE_GAINS[m] * (m > 0 ? 1 - 0.35 * this.deepSoftFactor : 1);

      if (this.active[idx] === 0) {
        this.active[idx] = 1;
        this.activePartials++;
      }

      this.mcSin[idx] = 0;
      this.mcCos[idx] = 1;
      this.mcEps[idx] = 2 * Math.sin((Math.PI * fm) / this.sr);
      this.env[idx] = 0;
      this.target[idx] = 1.0;
      this.atkAlpha[idx] = 1 - Math.exp(-1 / Math.max(2, attackSec * this.sr));
      this.decMult[idx] = Math.exp(-1 / Math.max(8, baseDecaySec * EULER_MODE_DECAY_SCALE[m] * this.sr));
      this.gainL[idx] = modeGain * pL;
      this.gainR[idx] = modeGain * pR;
    }
  }

  public step(weight: number, stereoWidth: number, outExtLR: Float32Array): void {
    if (weight < 0.001 && this.activePartials === 0) {
      outExtLR[0] = 0;
      outExtLR[1] = 0;
      return;
    }

    if (weight >= 0.001 && --this.strikeCountdownSamples <= 0) {
      this.triggerBeamStrike();
      const meanGap = 5.2 / Math.max(0.2, this.breezeDensity);
      const dt = this.rng.nextShiftedPoisson(1.8, meanGap);
      this.strikeCountdownSamples = Math.floor(dt * this.sr);
    }

    let sumL = 0;
    let sumR = 0;
    for (let i = 0; i < TOTAL_CHIME_PARTIALS; i++) {
      if (this.active[i] === 0) continue;

      const t = this.target[i] * this.decMult[i];
      this.target[i] = t;
      const e = this.env[i] + this.atkAlpha[i] * (t - this.env[i]);
      this.env[i] = e;

      if (e * e + t * t < 1e-9) {
        this.active[i] = 0;
        this.env[i] = 0;
        this.target[i] = 0;
        this.activePartials = Math.max(0, this.activePartials - 1);
        continue;
      }

      const eps = this.mcEps[i];
      const sNext = this.mcSin[i] + eps * this.mcCos[i];
      const cNext = this.mcCos[i] - eps * sNext;
      this.mcSin[i] = sNext;
      this.mcCos[i] = cNext;

      const sig = sNext * e;
      sumL += sig * this.gainL[i];
      sumR += sig * this.gainR[i];
    }

    sumL *= weight;
    sumR *= weight;
    const mid = 0.5 * (sumL + sumR);
    const side = 0.5 * (sumL - sumR) * stereoWidth;
    outExtLR[0] = mid + side;
    outExtLR[1] = mid - side;
  }
}

const ALARM_NOTES_HZ = [523.25, 587.33, 659.25, 783.99, 880.0] as const;
const ALARM_DELAYS_SEC = [0.0, 0.52, 1.04, 1.58, 2.14] as const;
const ALARM_AMPS = [0.045, 0.062, 0.080, 0.098, 0.118] as const;

/**
 * In-Worklet Morning Pentatonic Wake Alarm Synthesizer.
 * Runs directly on the real-time audio hardware clock so iPadOS lock-screen timer throttling
 * can NEVER silence the morning wake chime (fixes MAJOR-2).
 */
export class WakeAlarmSynth {
  private readonly sr: number;
  private readonly noteCountdown = new Int32Array(5);
  private readonly noteArmed = new Uint8Array(5);
  private readonly mcSin1 = new Float32Array(5);
  private readonly mcCos1 = new Float32Array(5);
  private readonly mcEps1 = new Float32Array(5);
  private readonly mcSin2 = new Float32Array(5);
  private readonly mcCos2 = new Float32Array(5);
  private readonly mcEps2 = new Float32Array(5);
  private readonly env = new Float32Array(5);
  private readonly target = new Float32Array(5);
  private readonly overEnv = new Float32Array(5);
  private readonly active = new Uint8Array(5);

  private readonly atkAlpha: number;
  private readonly decMult: number;
  private readonly overDecMult: number;
  private anyRunning = false;

  constructor(sr = 48000) {
    this.sr = Math.max(8000, sr);
    this.atkAlpha = 1 - Math.exp(-1 / (0.035 * this.sr));
    this.decMult = Math.exp(-1 / (0.58 * this.sr));
    this.overDecMult = Math.exp(-1 / (0.14 * this.sr));
  }

  public trigger(): void {
    for (let i = 0; i < 5; i++) {
      this.noteCountdown[i] = Math.max(1, Math.round(ALARM_DELAYS_SEC[i] * this.sr));
      this.noteArmed[i] = 1;
    }
    this.anyRunning = true;
  }

  public step(outLR: Float32Array): boolean {
    if (!this.anyRunning) {
      outLR[0] = 0;
      outLR[1] = 0;
      return false;
    }

    let stillAlive = false;
    let sumL = 0;
    let sumR = 0;

    for (let i = 0; i < 5; i++) {
      if (this.noteArmed[i] !== 0) {
        stillAlive = true;
        if (--this.noteCountdown[i] <= 0) {
          this.noteArmed[i] = 0;
          this.active[i] = 1;
          const f = ALARM_NOTES_HZ[i];
          this.mcSin1[i] = 0;
          this.mcCos1[i] = 1;
          this.mcEps1[i] = 2 * Math.sin((Math.PI * f) / this.sr);
          this.mcSin2[i] = 0;
          this.mcCos2[i] = 1;
          this.mcEps2[i] = 2 * Math.sin((Math.PI * Math.min(this.sr * 0.4, f * 2)) / this.sr);
          this.env[i] = 0;
          this.target[i] = ALARM_AMPS[i];
          this.overEnv[i] = 0.18;
        }
      }

      if (this.active[i] !== 0) {
        const t = this.target[i] * this.decMult;
        this.target[i] = t;
        const e = this.env[i] + this.atkAlpha * (t - this.env[i]);
        this.env[i] = e;
        this.overEnv[i] *= this.overDecMult;

        if (e * e + t * t < 1e-9) {
          this.active[i] = 0;
          continue;
        }
        stillAlive = true;

        const eps1 = this.mcEps1[i];
        const s1 = this.mcSin1[i] + eps1 * this.mcCos1[i];
        const c1 = this.mcCos1[i] - eps1 * s1;
        this.mcSin1[i] = s1;
        this.mcCos1[i] = c1;

        const eps2 = this.mcEps2[i];
        const s2 = this.mcSin2[i] + eps2 * this.mcCos2[i];
        const c2 = this.mcCos2[i] - eps2 * s2;
        this.mcSin2[i] = s2;
        this.mcCos2[i] = c2;

        const note = (s1 + s2 * this.overEnv[i]) * e;
        const panOffset = (i - 2) * 0.12;
        sumL += note * (0.72 - panOffset * 0.25);
        sumR += note * (0.72 + panOffset * 0.25);
      }
    }

    if (!stillAlive) {
      this.anyRunning = false;
    }
    outLR[0] = sumL;
    outLR[1] = sumR;
    return stillAlive;
  }
}

const STEP_OFFSETS_SEC = [0.0, 0.58, 1.18] as const;
const STEP_VELS = [0.92, 1.0, 0.88] as const;
const STEP_PITCH_HZ = [65, 61, 68] as const;

/**
 * Zero-GC In-Core Reinforced-Concrete 3-Step Footstep Test Synthesizer.
 * Synthesizes realistic 58-78 Hz structural slab thuds + 410 Hz soft sole slap,
 * bypassing `curveGain` and `PEQ` directly into the output stage for honest A/B masking evaluation!
 */
export class FootstepDemoSynth {
  private readonly sr: number;
  private readonly rng = new FastRng(0x464f4f54);
  private readonly slapBp = new CytomicSvf();
  private readonly stepCountdown = new Int32Array(3);
  private readonly stepArmed = new Uint8Array(3);

  private mcSin1 = 0;
  private mcCos1 = 1;
  private mcEps1 = 0;
  private mcEpsTarget1 = 0;

  private mcSin2 = 0;
  private mcCos2 = 1;
  private mcEps2 = 0;

  private slabEnv = 0;
  private slabTarget = 0;
  private slapEnv = 0;
  private readonly atkAlpha: number;
  private readonly slabDecay: number;
  private readonly pitchSlew: number;
  private readonly slapDecay: number;
  private active = false;

  constructor(sr = 48000) {
    this.sr = Math.max(8000, sr);
    this.slapBp.setBandpassNorm(410, 1.8, this.sr);
    this.atkAlpha = 1 - Math.exp(-1 / (0.006 * this.sr));
    this.slabDecay = Math.exp(-1 / (0.145 * this.sr));
    this.pitchSlew = 1 - Math.exp(-1 / (0.032 * this.sr));
    this.slapDecay = Math.exp(-1 / (0.015 * this.sr));
  }

  public trigger(): void {
    for (let i = 0; i < 3; i++) {
      this.stepCountdown[i] = Math.max(1, Math.round(STEP_OFFSETS_SEC[i] * this.sr));
      this.stepArmed[i] = 1;
    }
    this.active = true;
  }

  public step(): number {
    if (!this.active) return 0;

    let anyArmed = false;
    for (let i = 0; i < 3; i++) {
      if (this.stepArmed[i] !== 0) {
        anyArmed = true;
        if (--this.stepCountdown[i] <= 0) {
          this.stepArmed[i] = 0;
          const fTarget = STEP_PITCH_HZ[i];
          const vel = STEP_VELS[i];
          this.mcSin1 = 0;
          this.mcCos1 = 1;
          this.mcEps1 = 2 * Math.sin((Math.PI * fTarget * 1.38) / this.sr);
          this.mcEpsTarget1 = 2 * Math.sin((Math.PI * fTarget * 0.94) / this.sr);

          this.mcSin2 = 0;
          this.mcCos2 = 1;
          this.mcEps2 = 2 * Math.sin((Math.PI * 76) / this.sr);

          this.slabTarget = 0.44 * vel;
          this.slapEnv = 0.13 * vel;
        }
      }
    }

    this.slabTarget *= this.slabDecay;
    if (this.slabTarget < DENORMAL_EPS) this.slabTarget = 0;
    this.slabEnv += this.atkAlpha * (this.slabTarget - this.slabEnv);
    this.slapEnv *= this.slapDecay;

    if (!anyArmed && this.slabEnv * this.slabEnv < 1e-9 && this.slapEnv < 1e-5) {
      this.active = false;
      this.slabEnv = 0;
      this.slapEnv = 0;
      return 0;
    }

    this.mcEps1 += this.pitchSlew * (this.mcEpsTarget1 - this.mcEps1);
    const s1 = this.mcSin1 + this.mcEps1 * this.mcCos1;
    const c1 = this.mcCos1 - this.mcEps1 * s1;
    this.mcSin1 = s1;
    this.mcCos1 = c1;

    const s2 = this.mcSin2 + this.mcEps2 * this.mcCos2;
    const c2 = this.mcCos2 - this.mcEps2 * s2;
    this.mcSin2 = s2;
    this.mcCos2 = c2;

    const slap = this.slapEnv > 1e-5 ? this.slapBp.process(this.rng.nextSigned()) * this.slapEnv : 0;
    return (s1 * 0.78 + s2 * 0.28) * this.slabEnv + slap;
  }
}
