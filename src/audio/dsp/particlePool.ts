import { clamp, DENORMAL_EPS, QUARTER_PI } from './primitives';

/**
 * Particle physical archetypes (plain object constants — NO `const enum` for esbuild/strip-types).
 */
export const PARTICLE_KIND = {
  MINNAERT_BUBBLE: 0,
  CANVAS_MODAL: 1,
  GLASS_WOOD_TAP: 2,
  FOLIAGE_DROP: 3,
  RESIN_CRACKLE: 4,
  HULL_MICRO_CREAK: 5,
  EULER_BEAM_CHIME: 6
} as const;

export type ParticleKind = (typeof PARTICLE_KIND)[keyof typeof PARTICLE_KIND];

export const PARTICLE_BUS = {
  MAIN: 0,
  FIRE: 1
} as const;

export type ParticleBusId = (typeof PARTICLE_BUS)[keyof typeof PARTICLE_BUS];

export interface SpawnParticleParams {
  kind: ParticleKind;
  freqHz: number;
  q: number;
  /** Upward/downward initial chirp rate in Hz/sec (decays exponentially with `chirpTauSec`). */
  chirpHzPerSec: number;
  /** Exponential chirp saturation time constant (seconds; default 0.0055s prevents cartoon runaway). */
  chirpTauSec?: number;
  /** Peak linear amplitude (> 0). */
  amp: number;
  /** Exponential smooth attack time constant (seconds). */
  attackSec: number;
  /** Exponential decay time constant (seconds). */
  decayTauSec: number;
  /** 1.0 = pure Magic-Circle tonal/chirp resonator, 0.0 = pure CytomicSvf modal impact, 0..1 blend. */
  toneMix: number;
  /** Initial SVF velocity impulse kick (0..1) for crisp thin-plate / beam modal strikes. */
  impulseKick?: number;
  /** Contact excitation decay time constant (seconds; short for impacts so tail decays noise-free). */
  excDecaySec?: number;
  /** One-pole lowpass smoothing alpha for contact excitation noise (0.04..1.0; default 0.30). */
  noiseLpAlpha?: number;
  /** Stereo pan in [-1, 1] (equal-power mapped). */
  pan: number;
  /** Target mix sub-bus (MAIN = 0, FIRE = 1 for independent fastTanh crest protection). */
  busId: ParticleBusId;
  /** Sample rate in Hz. */
  sr: number;
  /** Sleep-sensitive flag: recycled first when the particle pool is full to protect calm sleep. */
  sleepSensitive?: boolean;
}

/**
 * 64-Slot Flat Structure-of-Arrays (SoA) Physical Particle Pool.
 * - O(1) swap-and-pop slot reclamation.
 * - Magic-Circle quadrature phasor rotation + optional upward frequency chirp.
 * - Cytomic ZDF-SVF bandpass modal resonator per slot.
 * - ZERO `Math.sin`, ZERO `Math.exp`, ZERO `Math.sqrt`, ZERO heap allocation in `stepSample` hot loop!
 * - Automatic reclamation & denormal zeroing when acoustic energy `< 1e-9` (-90 dBFS).
 */
export class SoaParticlePool {
  public readonly cap: number;
  public activeCount = 0;

  private readonly activeIdx: Uint16Array;
  private readonly freeStack: Uint16Array;
  private freeTop: number;

  private readonly kind: Uint8Array;
  private readonly busId: Uint8Array;
  private readonly sensitive: Uint8Array;

  // Magic-Circle quadrature oscillator states: s_{n+1} = s_n + eps * c_n; c_{n+1} = c_n - eps * s_{n+1}
  private readonly mcSin: Float32Array;
  private readonly mcCos: Float32Array;
  private readonly mcEps: Float32Array;
  private readonly mcChirpStep: Float32Array;
  private readonly mcChirpDecay: Float32Array;

  // Normalized envelope (targetEnv starts at 1.0) + peak gain `amp`
  private readonly amp: Float32Array;
  private readonly env: Float32Array;
  private readonly targetEnv: Float32Array;
  private readonly attackAlpha: Float32Array;
  private readonly decayMult: Float32Array;
  private readonly toneMix: Float32Array;

  // Short contact-force impulse envelope + one-pole lowpass noise softener
  private readonly excEnv: Float32Array;
  private readonly excDecayMult: Float32Array;
  private readonly excLpState: Float32Array;
  private readonly excLpAlpha: Float32Array;

  // Precomputed Cytomic SVF bandpass coefficients & states
  private readonly svfG: Float32Array;
  private readonly svfA1: Float32Array;
  private readonly svfNorm: Float32Array;
  private readonly svfIc1: Float32Array;
  private readonly svfIc2: Float32Array;

  // Equal-power stereo weights & zero-click voice-steal residual
  private readonly panL: Float32Array;
  private readonly panR: Float32Array;
  private readonly lastSig: Float32Array;
  private stealResL = 0;
  private stealResR = 0;

  constructor(capacity = 64) {
    const cap = Math.max(8, Math.min(512, capacity | 0));
    this.cap = cap;
    this.activeIdx = new Uint16Array(cap);
    this.freeStack = new Uint16Array(cap);
    this.freeTop = cap;
    for (let i = 0; i < cap; i++) {
      this.freeStack[i] = cap - 1 - i;
    }

    this.kind = new Uint8Array(cap);
    this.busId = new Uint8Array(cap);
    this.sensitive = new Uint8Array(cap);

    this.mcSin = new Float32Array(cap);
    this.mcCos = new Float32Array(cap);
    this.mcEps = new Float32Array(cap);
    this.mcChirpStep = new Float32Array(cap);
    this.mcChirpDecay = new Float32Array(cap);

    this.amp = new Float32Array(cap);
    this.env = new Float32Array(cap);
    this.targetEnv = new Float32Array(cap);
    this.attackAlpha = new Float32Array(cap);
    this.decayMult = new Float32Array(cap);
    this.toneMix = new Float32Array(cap);

    this.excEnv = new Float32Array(cap);
    this.excDecayMult = new Float32Array(cap);
    this.excLpState = new Float32Array(cap);
    this.excLpAlpha = new Float32Array(cap);

    this.svfG = new Float32Array(cap);
    this.svfA1 = new Float32Array(cap);
    this.svfNorm = new Float32Array(cap);
    this.svfIc1 = new Float32Array(cap);
    this.svfIc2 = new Float32Array(cap);

    this.panL = new Float32Array(cap);
    this.panR = new Float32Array(cap);
    this.lastSig = new Float32Array(cap);
  }

  public clear(): void {
    this.activeCount = 0;
    this.freeTop = this.cap;
    for (let i = 0; i < this.cap; i++) {
      this.freeStack[i] = this.cap - 1 - i;
    }
    this.env.fill(0);
    this.targetEnv.fill(0);
    this.excEnv.fill(0);
    this.excLpState.fill(0);
    this.svfIc1.fill(0);
    this.svfIc2.fill(0);
    this.lastSig.fill(0);
    this.stealResL = 0;
    this.stealResR = 0;
  }

  public spawn(p: SpawnParticleParams): void {
    if (p.amp <= 3.2e-5) {
      // Already below 1e-9 acoustic energy threshold (-90 dBFS); skip zero-energy voice
      return;
    }

    let id: number;
    if (this.freeTop > 0) {
      id = this.freeStack[--this.freeTop];
      this.activeIdx[this.activeCount++] = id;
    } else {
      // Voice steal: recycle the lowest-energy active slot
      let bestSlot = 0;
      let minPower = Infinity;
      for (let i = 0; i < this.activeCount; i++) {
        const cand = this.activeIdx[i];
        const curA = Math.max(this.env[cand], this.targetEnv[cand]) * this.amp[cand];
        const weightedPower = curA * curA * (this.sensitive[cand] ? 0.5 : 1.0);
        if (weightedPower < minPower) {
          minPower = weightedPower;
          bestSlot = i;
        }
      }
      id = this.activeIdx[bestSlot];
      // Bleed stolen voice's instantaneous sample smoothly (~0.6 ms) to eliminate digital pop
      const stolenOut = this.lastSig[id] * this.env[id] * this.amp[id];
      this.stealResL += stolenOut * this.panL[id];
      this.stealResR += stolenOut * this.panR[id];
    }

    const sr = Math.max(8000, p.sr);
    const f0 = clamp(p.freqHz, 28, sr * 0.40);
    const q = clamp(p.q, 0.45, 28);

    this.kind[id] = p.kind;
    this.busId[id] = p.busId;
    this.sensitive[id] = p.sleepSensitive ? 1 : 0;

    // Magic-Circle initialization (2*sin(pi*f/sr)) with exponentially saturating chirp
    const eps0 = 2 * Math.sin((Math.PI * f0) / sr);
    const chirpTauSec = Math.max(0.0005, p.chirpTauSec ?? 0.0055);
    this.mcSin[id] = 0;
    this.mcCos[id] = 1;
    this.mcEps[id] = eps0;
    // Allow authentic van den Doel short-tau bubble chirps (up to 180 kHz/s; Nyquist locked by eps <= 1.28)
    this.mcChirpStep[id] = (2 * Math.PI * clamp(p.chirpHzPerSec, -20000, 180000)) / (sr * sr);
    this.mcChirpDecay[id] = Math.exp(-1 / Math.max(4.0, chirpTauSec * sr));
    this.lastSig[id] = 0;

    // Envelope coefficients (computed once at spawn; zero Math.exp in stepSample)
    // For short impact modal strikes (toneMix < 0.05), keep attack <= 0.55 ms so slow attack
    // never swallows the 1-3 ms fluid/solid contact transient peak while staying click-free.
    const isImpact = p.kind !== PARTICLE_KIND.HULL_MICRO_CREAK && p.toneMix < 0.05;
    const effAttackSec = isImpact ? Math.min(p.attackSec, 0.00055) : p.attackSec;
    const atkSamples = Math.max(1.5, effAttackSec * sr);
    const decSamples = Math.max(4.0, p.decayTauSec * sr);
    this.amp[id] = Math.min(1.5, p.amp);
    this.env[id] = 0;
    this.targetEnv[id] = 1.0;
    this.attackAlpha[id] = 1 - Math.exp(-1 / atkSamples);
    this.decayMult[id] = Math.exp(-1 / decSamples);
    this.toneMix[id] = clamp(p.toneMix, 0, 1);

    // Contact-force excitation envelope: short impulse for impacts (free noise-free modal decay),
    // long smooth envelope for slow continuous hull/pressure swells.
    const defaultExcDecay =
      p.kind === PARTICLE_KIND.HULL_MICRO_CREAK
        ? Math.max(0.25, p.decayTauSec * 1.6)
        : 0.0024;
    const excSamples = Math.max(4.0, (p.excDecaySec ?? defaultExcDecay) * sr);
    const kick = p.impulseKick ? clamp(p.impulseKick, -1, 1) : 0;
    const lpA = clamp(p.noiseLpAlpha ?? 0.30, 0.04, 1.0);
    this.excEnv[id] = 1.0;
    this.excDecayMult[id] = Math.exp(-1 / excSamples);
    this.excLpAlpha[id] = lpA;
    this.excLpState[id] = kick * 0.28;

    // Cytomic ZDF-SVF bandpass precomputation with RMS compensation for 1-pole LP variance loss
    const g = Math.tan((Math.PI * f0) / sr);
    const k = 1 / q;
    this.svfG[id] = g;
    this.svfA1[id] = 1 / (1 + g * (g + k));
    const lpRmsComp = 1 / Math.sqrt(lpA / (2 - lpA));
    const pulseGain = isImpact ? 1.55 * Math.min(2.6, lpRmsComp * 0.78) : 1.35;
    this.svfNorm[id] = Math.sqrt(k) * pulseGain;
    this.svfIc1[id] = kick * (isImpact ? 0.38 : 0.24);
    this.svfIc2[id] = 0;

    // Equal-power stereo panning
    const theta = (clamp(p.pan, -1, 1) + 1) * QUARTER_PI;
    this.panL[id] = Math.cos(theta);
    this.panR[id] = Math.sin(theta);
  }

  /**
   * Sample-level hot loop: advances all active physical particles and accumulates stereo audio
   * into `outMainLR` (length >= 2) and `outFireLR` (length >= 2).
   * Strictly ZERO Math.sin, ZERO Math.exp, ZERO Math.sqrt, ZERO heap allocation!
   */
  public stepSample(
    whiteNoiseA: number,
    whiteNoiseB: number,
    outMainLR: Float32Array,
    outFireLR: Float32Array
  ): void {
    if (this.stealResL !== 0 || this.stealResR !== 0) {
      outMainLR[0] += this.stealResL;
      outMainLR[1] += this.stealResR;
      this.stealResL *= 0.92;
      this.stealResR *= 0.92;
      if (this.stealResL > -1e-7 && this.stealResL < 1e-7) this.stealResL = 0;
      if (this.stealResR > -1e-7 && this.stealResR < 1e-7) this.stealResR = 0;
    }

    const reclaimFloor = this.activeCount > 44 ? 1e-7 : 1e-9;
    let i = 0;
    while (i < this.activeCount) {
      const id = this.activeIdx[i];

      const target = this.targetEnv[id] * this.decayMult[id];
      this.targetEnv[id] = target;
      const e = this.env[id] + this.attackAlpha[id] * (target - this.env[id]);
      this.env[id] = e;

      const peakAmp = this.amp[id];
      const eAmp = e * peakAmp;
      const tAmp = target * peakAmp;
      const energy = eAmp * eAmp + tAmp * tAmp;

      // Reclaim immediately when acoustic power < floor (-90 dBFS nominal, -70 dBFS under high load)
      if (energy < reclaimFloor) {
        this.env[id] = 0;
        this.targetEnv[id] = 0;
        this.excEnv[id] = 0;
        this.excLpState[id] = 0;
        this.svfIc1[id] = 0;
        this.svfIc2[id] = 0;
        this.lastSig[id] = 0;
        this.freeStack[this.freeTop++] = id;
        this.activeCount--;
        this.activeIdx[i] = this.activeIdx[this.activeCount];
        continue;
      }

      let sig = 0;
      const tm = this.toneMix[id];

      if (tm > 0.005) {
        // Magic-Circle quadrature phasor rotation + exponentially saturating chirp
        let eps = this.mcEps[id];
        const step = this.mcChirpStep[id];
        if (step !== 0) {
          eps += step;
          const nextStep = step * this.mcChirpDecay[id];
          this.mcChirpStep[id] =
            nextStep > -DENORMAL_EPS && nextStep < DENORMAL_EPS ? 0 : nextStep;
        }
        if (eps > 1.28) eps = 1.28;
        else if (eps < 0.001) eps = 0.001;
        this.mcEps[id] = eps;

        const sNext = this.mcSin[id] + eps * this.mcCos[id];
        const cNext = this.mcCos[id] - eps * sNext;
        this.mcSin[id] = sNext;
        this.mcCos[id] = cNext;
        sig += sNext * tm;
      }

      if (tm < 0.995) {
        // Lowpass-softened short contact-force pulse exciting Cytomic SVF (noise-free modal tail)
        let eExc = this.excEnv[id] * this.excDecayMult[id];
        if (eExc < DENORMAL_EPS) eExc = 0;
        this.excEnv[id] = eExc;

        const rawWhite = (id & 1) === 0 ? whiteNoiseA : whiteNoiseB;
        const lpA = this.excLpAlpha[id];
        let lp = this.excLpState[id] + lpA * (rawWhite - this.excLpState[id]);
        if (lp > -DENORMAL_EPS && lp < DENORMAL_EPS) lp = 0;
        this.excLpState[id] = lp;

        const exc = lp * eExc * (1 - tm);
        const g = this.svfG[id];
        const a1 = this.svfA1[id];
        const ic1 = this.svfIc1[id];
        const ic2 = this.svfIc2[id];

        const v3 = exc - ic2;
        const v1 = a1 * (ic1 + g * v3);
        const v2 = ic2 + g * v1;

        const n1 = 2 * v1 - ic1;
        const n2 = 2 * v2 - ic2;
        this.svfIc1[id] = n1 > -DENORMAL_EPS && n1 < DENORMAL_EPS ? 0 : n1;
        this.svfIc2[id] = n2 > -DENORMAL_EPS && n2 < DENORMAL_EPS ? 0 : n2;

        const norm = this.svfNorm[id];
        const sigSvf = v1 * norm;
        if (
          tm <= 0.005 &&
          eExc < 1e-4 &&
          (n1 * n1 + n2 * n2) * norm * norm * eAmp * eAmp < 1e-9
        ) {
          this.env[id] = 0;
          this.targetEnv[id] = 0;
        }
        sig += sigSvf;
      }

      this.lastSig[id] = sig;
      const outSample = sig * eAmp;
      if (this.busId[id] === PARTICLE_BUS.FIRE) {
        outFireLR[0] += outSample * this.panL[id];
        outFireLR[1] += outSample * this.panR[id];
      } else {
        outMainLR[0] += outSample * this.panL[id];
        outMainLR[1] += outSample * this.panR[id];
      }

      i++;
    }
  }
}

export { SoaParticlePool as SoAParticlePool };
