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

// Warm pentatonic wind-chime tube pitches (C4, D4, E4, G4, A4, C5)
const PENTATONIC_CHIME_HZ = [261.63, 293.66, 329.63, 392.00, 440.00, 523.25] as const;

const CHIME_VOICES = 4;
const PARTIALS_PER_VOICE = 3;
const TOTAL_CHIME_PARTIALS = CHIME_VOICES * PARTIALS_PER_VOICE;

/**
 * Euler-Bernoulli Free-Beam Pentatonic Breeze Chime (`pine-chime`):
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
    const vel = this.rng.nextRange(0.036, 0.068) * (1 - 0.30 * this.deepSoftFactor);
    const attackSec = this.rng.nextRange(0.008, 0.016);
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
      this.decMult[idx] = Math.exp(
        -1 / Math.max(8, baseDecaySec * EULER_MODE_DECAY_SCALE[m] * this.sr)
      );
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

// Two alternating gentle sunrise pentatonic bell-harp phrases (6 notes per cycle, 3.4s loop)
const ALARM_PHRASE_A_HZ = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5] as const; // C5 D5 E5 G5 A5 C6
const ALARM_PHRASE_B_HZ = [392.0, 440.0, 523.25, 659.25, 783.99, 880.0] as const;  // G4 A4 C5 E5 G5 A5
const ALARM_DELAYS_SEC = [0.0, 0.42, 0.84, 1.28, 1.72, 2.18] as const;
const ALARM_NOTE_WEIGHTS = [0.68, 0.78, 0.88, 0.96, 1.04, 1.12] as const;
const ALARM_VOICES = 6;
const ALARM_CYCLE_SEC = 3.4;

/**
 * In-Worklet Continuous Progressive Morning Wake Alarm Synthesizer.
 * - Loops warm alternating sunrise pentatonic bell-harp phrases every 3.4s continuously
 *   until explicitly dismissed or snoozed (with a 20-minute unattended safety cap).
 * - Progressive 45-second crescendo (0.45x -> 1.32x) with gentle harmonic shimmer so it never
 *   startles the heart at t=0 yet guarantees a reliable wake-up!
 * - Runs directly on the real-time AudioWorklet hardware clock (immune to lock-screen JS throttling).
 */
export class WakeAlarmSynth {
  private readonly sr: number;
  private readonly noteCountdown = new Int32Array(ALARM_VOICES);
  private readonly noteArmed = new Uint8Array(ALARM_VOICES);
  private readonly noteFreq = new Float32Array(ALARM_VOICES);
  private readonly noteAmp = new Float32Array(ALARM_VOICES);

  private readonly mcSin1 = new Float32Array(ALARM_VOICES);
  private readonly mcCos1 = new Float32Array(ALARM_VOICES);
  private readonly mcEps1 = new Float32Array(ALARM_VOICES);
  private readonly mcSin2 = new Float32Array(ALARM_VOICES);
  private readonly mcCos2 = new Float32Array(ALARM_VOICES);
  private readonly mcEps2 = new Float32Array(ALARM_VOICES);
  private readonly mcSin3 = new Float32Array(ALARM_VOICES);
  private readonly mcCos3 = new Float32Array(ALARM_VOICES);
  private readonly mcEps3 = new Float32Array(ALARM_VOICES);

  private readonly env = new Float32Array(ALARM_VOICES);
  private readonly target = new Float32Array(ALARM_VOICES);
  private readonly overEnv = new Float32Array(ALARM_VOICES);
  private readonly active = new Uint8Array(ALARM_VOICES);

  private readonly atkAlpha: number;
  private readonly decMult: number;
  private readonly overDecMult: number;

  private continuousRinging = false;
  private previewMode = false;
  private cycleIndex = 0;
  private nextCycleCountdown = 0;
  private ringElapsedSamples = 0;
  private maxRingSamples = 0;
  private anyTailRunning = false;

  constructor(sr = 48000) {
    this.sr = Math.max(8000, sr);
    this.atkAlpha = 1 - Math.exp(-1 / (0.028 * this.sr));
    this.decMult = Math.exp(-1 / (0.72 * this.sr));
    this.overDecMult = Math.exp(-1 / (0.18 * this.sr));
  }

  public get isRinging(): boolean {
    return this.continuousRinging;
  }

  public get isPreview(): boolean {
    return this.continuousRinging && this.previewMode;
  }

  /**
   * Starts continuous looping wake alarm until `stop()` is called or `maxDurationSec` elapses.
   */
  public startContinuous(isPreview = false, maxDurationSec = 1200): void {
    this.continuousRinging = true;
    this.previewMode = isPreview;
    this.cycleIndex = 0;
    this.ringElapsedSamples = 0;
    this.maxRingSamples = Math.max(Math.round(4 * this.sr), Math.round(maxDurationSec * this.sr));
    this.armPhraseCycle();
  }

  /** Backward-compatible single/continuous trigger alias (starts continuous ringing). */
  public trigger(): void {
    this.startContinuous(false, 1200);
  }

  /** Smoothly stops future alarm cycles and lets active chimes fade out cleanly without clicks. */
  public stop(): void {
    this.continuousRinging = false;
    this.previewMode = false;
    this.nextCycleCountdown = 0;
    this.noteArmed.fill(0);
    // Gently shorten remaining targets so stop feels responsive (~200ms natural chime release)
    for (let i = 0; i < ALARM_VOICES; i++) {
      this.target[i] *= 0.25;
    }
  }

  private armPhraseCycle(): void {
    const elapsedSec = this.ringElapsedSamples / this.sr;
    // Smooth 45s progressive crescendo: 0.45 -> 1.32 (preview starts clear at 0.90)
    const prog01 = this.previewMode ? clamp(0.55 + elapsedSec / 25, 0.55, 1.0) : clamp(elapsedSec / 45, 0, 1);
    const crescendo = this.previewMode
      ? 0.85 + 0.35 * prog01
      : 0.46 + 0.86 * (prog01 * prog01 * (3 - 2 * prog01));

    const phrase = (this.cycleIndex & 1) === 0 ? ALARM_PHRASE_A_HZ : ALARM_PHRASE_B_HZ;
    for (let i = 0; i < ALARM_VOICES; i++) {
      this.noteCountdown[i] = Math.max(1, Math.round(ALARM_DELAYS_SEC[i] * this.sr));
      this.noteArmed[i] = 1;
      this.noteFreq[i] = phrase[i];
      this.noteAmp[i] = 0.088 * ALARM_NOTE_WEIGHTS[i] * crescendo;
    }
    this.cycleIndex++;
    this.nextCycleCountdown = Math.round(ALARM_CYCLE_SEC * this.sr);
    this.anyTailRunning = true;
  }

  public step(outLR: Float32Array): boolean {
    if (!this.continuousRinging && !this.anyTailRunning) {
      outLR[0] = 0;
      outLR[1] = 0;
      return false;
    }

    if (this.continuousRinging) {
      this.ringElapsedSamples++;
      if (this.ringElapsedSamples >= this.maxRingSamples) {
        this.stop();
      } else if (--this.nextCycleCountdown <= 0) {
        this.armPhraseCycle();
      }
    }

    let stillAlive = this.continuousRinging;
    let sumL = 0;
    let sumR = 0;

    for (let i = 0; i < ALARM_VOICES; i++) {
      if (this.noteArmed[i] !== 0) {
        stillAlive = true;
        if (--this.noteCountdown[i] <= 0) {
          this.noteArmed[i] = 0;
          this.active[i] = 1;
          const f = this.noteFreq[i];
          this.mcSin1[i] = 0;
          this.mcCos1[i] = 1;
          this.mcEps1[i] = 2 * Math.sin((Math.PI * f) / this.sr);

          this.mcSin2[i] = 0;
          this.mcCos2[i] = 1;
          this.mcEps2[i] = 2 * Math.sin((Math.PI * Math.min(this.sr * 0.4, f * 2.0)) / this.sr);

          this.mcSin3[i] = 0;
          this.mcCos3[i] = 1;
          this.mcEps3[i] = 2 * Math.sin((Math.PI * Math.min(this.sr * 0.4, f * 2.998)) / this.sr);

          this.env[i] = 0;
          this.target[i] = this.noteAmp[i];
          this.overEnv[i] = 0.24;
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

        const eps3 = this.mcEps3[i];
        const s3 = this.mcSin3[i] + eps3 * this.mcCos3[i];
        const c3 = this.mcCos3[i] - eps3 * s3;
        this.mcSin3[i] = s3;
        this.mcCos3[i] = c3;

        const note = (s1 + (s2 * 0.72 + s3 * 0.28) * this.overEnv[i]) * e;
        const panOffset = (i - 2.5) * 0.11;
        sumL += note * (0.74 - panOffset * 0.22);
        sumR += note * (0.74 + panOffset * 0.22);
      }
    }

    if (!stillAlive) {
      this.anyTailRunning = false;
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
