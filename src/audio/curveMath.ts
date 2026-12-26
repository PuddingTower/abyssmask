import type {
  AuditionStage,
  ResolvedTimeline,
  SleepScheduleConfig,
  SleepStage,
  TimelineEval
} from '../types';

const MIN_GAIN_DB = -75;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function normalizeZero(v: number): number {
  return v === 0 || !Number.isFinite(v) ? 0 : v;
}

function parseClockHHMM(hhmm: string, fallbackH: number, fallbackM: number): { h: number; m: number } {
  if (typeof hhmm !== 'string') return { h: fallbackH, m: fallbackM };
  const parts = hhmm.trim().split(':');
  if (parts.length < 2) return { h: fallbackH, m: fallbackM };
  const h = Number.parseInt(parts[0], 10);
  const m = Number.parseInt(parts[1], 10);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return { h: fallbackH, m: fallbackM };
  }
  return { h, m };
}

/**
 * C2-continuous quintic smoothstep: 6u^5 - 15u^4 + 10u^3 for u in [0, 1].
 * Both 1st and 2nd derivatives vanish at u = 0 and u = 1 (zero jerk onset).
 */
export function quinticSmoothstep(u: number): number {
  const c = clamp(u, 0, 1);
  return c * c * c * (c * (c * 6 - 15) + 10);
}

/**
 * First derivative of quinticSmoothstep: 30u^4 - 60u^3 + 30u^2 (peaks at 1.875 for u = 0.5).
 */
export function quinticDerivative(u: number): number {
  const c = clamp(u, 0, 1);
  const t = 1 - c;
  return 30 * c * c * t * t;
}

/**
 * Converts dB to linear amplitude with a strict -75 dB floor (never returns exact 0.0,
 * preventing browser silent-stream freezing and active speaker ErP auto-standby).
 */
export function dbToGain(db: number): number {
  const safeDb = Number.isFinite(db) ? Math.max(MIN_GAIN_DB, db) : MIN_GAIN_DB;
  return Math.pow(10, safeDb / 20);
}

/**
 * Converts linear gain to dB with a 1e-5 (-100 dB) safety floor.
 */
export function gainToDb(gain: number): number {
  const safeGain = Number.isFinite(gain) ? Math.max(1e-5, gain) : 1e-5;
  return 20 * Math.log10(safeGain);
}

/**
 * Computes auto-desensitization ramp duration so peak slope stays <= rMaxPeak (dB/min),
 * clamped within [30, 75] minutes.
 */
export function computeDynamicRampDurationMin(deltaDb: number, rMaxPeak = 0.48): number {
  const safeDelta = Number.isFinite(deltaDb) ? Math.max(0, Math.abs(deltaDb)) : 0;
  const safePeak = Number.isFinite(rMaxPeak) && rMaxPeak > 0.01 ? rMaxPeak : 0.48;
  const rawMin = (1.875 * safeDelta) / safePeak;
  return clamp(rawMin, 30, 75);
}

/**
 * Resolves the wall-clock night timeline from startWallMs across midnight (e.g. 23:00 -> 06:15 -> 07:10),
 * late-night bedtime (e.g. 01:30 -> 06:15 -> 07:10), and near/inside morning window fallbacks.
 * Guarantees alarmMs > startMs and startMs <= deepStartMs <= rampStartMs <= shieldStartMs <= alarmMs.
 */
export function resolveNightTimeline(
  startWallMs: number,
  config: SleepScheduleConfig
): ResolvedTimeline {
  const startMs = Number.isFinite(startWallMs) ? startWallMs : Date.now();
  const alarmClock = parseClockHHMM(config.alarmTime, 7, 10);
  const noiseClock = parseClockHHMM(config.morningNoiseTime, 6, 15);

  // Find the next occurrence of alarmTime strictly after startMs (at least +60s headroom).
  const alarmDate = new Date(startMs);
  alarmDate.setHours(alarmClock.h, alarmClock.m, 0, 0);
  let alarmMs = alarmDate.getTime();
  while (alarmMs <= startMs) {
    alarmDate.setDate(alarmDate.getDate() + 1);
    alarmMs = alarmDate.getTime();
  }
  if (alarmMs - startMs < MINUTE_MS) {
    alarmMs = startMs + MINUTE_MS;
  }

  // Anchor morningNoiseTime to the same morning cycle preceding alarmMs (search 24h window [alarmMs - 16h, alarmMs + 8h]).
  let bestNoiseMs = alarmMs;
  const windowLow = alarmMs - 16 * HOUR_MS;
  const windowHigh = alarmMs + 8 * HOUR_MS;
  for (let dayOffset = -1; dayOffset <= 1; dayOffset++) {
    const candidate = new Date(alarmMs);
    candidate.setDate(candidate.getDate() + dayOffset);
    candidate.setHours(noiseClock.h, noiseClock.m, 0, 0);
    const ts = candidate.getTime();
    if (ts >= windowLow && ts <= windowHigh) {
      bestNoiseMs = ts;
      break;
    }
  }
  const clampedNoiseMs = Math.min(alarmMs, bestNoiseMs);

  const deltaDb = Math.abs((config.shieldDb ?? 0) - (config.deepDb ?? -6));
  const desiredRampMin = config.autoRampDuration
    ? computeDynamicRampDurationMin(deltaDb)
    : clamp(config.rampDurationMin ?? 45, 5, 180);

  // Shield reaches target ceiling 8 minutes ahead of upstairs neighbor noise window.
  const rawShieldStartMs = clampedNoiseMs - 8 * MINUTE_MS;
  const shieldStartMs = clamp(rawShieldStartMs, startMs, alarmMs);

  const rawRampStartMs = shieldStartMs - desiredRampMin * MINUTE_MS;
  const rampStartMs = clamp(rawRampStartMs, startMs, shieldStartMs);

  const fallAsleepMs = Math.max(0, config.fallAsleepMin ?? 40) * MINUTE_MS;
  const deepStartMs = clamp(startMs + fallAsleepMs, startMs, rampStartMs);

  const totalMs = Math.max(MINUTE_MS, alarmMs - startMs);
  const actualRampMin = (shieldStartMs - rampStartMs) / MINUTE_MS;
  const effectiveRampMin = actualRampMin > 0.01 ? actualRampMin : desiredRampMin;

  return {
    startMs,
    deepStartMs,
    rampStartMs,
    shieldStartMs,
    alarmMs,
    totalMs,
    effectiveRampMin,
    deltaDb
  };
}

/**
 * Evaluates instantaneous acoustic & desensitization curve parameters at wallMs.
 */
export function evaluateTimelineAt(
  wallMs: number,
  timeline: ResolvedTimeline,
  config: SleepScheduleConfig
): TimelineEval {
  const t = Number.isFinite(wallMs) ? wallMs : timeline.startMs;
  const totalMs = Math.max(1, timeline.totalMs);
  const progress01 = clamp((t - timeline.startMs) / totalMs, 0, 1);

  let stage: SleepStage;
  let stageLabel: string;
  let stageProgress01: number;
  let targetDb: number;
  let currentSlopeDbPerMin = 0;
  let morphMix = 0;

  if (t >= timeline.alarmMs) {
    stage = 'alarm';
    stageLabel = '晨间柔和唤醒';
    stageProgress01 = 1;
    targetDb = config.shieldDb;
    currentSlopeDbPerMin = 0;
    morphMix = 1;
  } else if (t < timeline.deepStartMs && timeline.deepStartMs > timeline.startMs) {
    stage = 'fall-asleep';
    stageLabel = '入睡掩蔽期';
    const spanMs = timeline.deepStartMs - timeline.startMs;
    const u = clamp((t - timeline.startMs) / spanMs, 0, 1);
    stageProgress01 = u;
    const s = quinticSmoothstep(u);
    targetDb = config.fallAsleepDb + (config.deepDb - config.fallAsleepDb) * s;
    const spanMin = spanMs / MINUTE_MS;
    currentSlopeDbPerMin =
      spanMin > 0 ? ((config.deepDb - config.fallAsleepDb) * quinticDerivative(u)) / spanMin : 0;
    morphMix = 0;
  } else if (t < timeline.rampStartMs && timeline.rampStartMs > timeline.deepStartMs) {
    stage = 'deep-sleep';
    stageLabel = '熟睡降压谷底';
    const spanMs = timeline.rampStartMs - timeline.deepStartMs;
    stageProgress01 = clamp((t - timeline.deepStartMs) / spanMs, 0, 1);
    targetDb = config.deepDb;
    currentSlopeDbPerMin = 0;
    morphMix = 0;
  } else if (t < timeline.shieldStartMs && timeline.shieldStartMs > timeline.rampStartMs) {
    stage = 'ramp';
    stageLabel = '无感脱敏爬坡';
    const spanMs = timeline.shieldStartMs - timeline.rampStartMs;
    const u = clamp((t - timeline.rampStartMs) / spanMs, 0, 1);
    stageProgress01 = u;
    const s = quinticSmoothstep(u);
    targetDb = config.deepDb + (config.shieldDb - config.deepDb) * s;
    const spanMin = spanMs / MINUTE_MS;
    currentSlopeDbPerMin =
      spanMin > 0 ? ((config.shieldDb - config.deepDb) * quinticDerivative(u)) / spanMin : 0;
    morphMix = s;
  } else {
    stage = 'shield';
    stageLabel = '晨间抗震护盾';
    const spanMs = Math.max(1, timeline.alarmMs - timeline.shieldStartMs);
    stageProgress01 = clamp((t - timeline.shieldStartMs) / spanMs, 0, 1);
    targetDb = config.shieldDb;
    currentSlopeDbPerMin = 0;
    morphMix = 1;
  }

  if (!config.autoMorphShieldScene) {
    morphMix = 0;
  }

  const deltaFromDeepDb = Math.max(0, targetDb - config.deepDb);
  const rampMin = Math.max(0.1, timeline.effectiveRampMin);
  const avgSlopeDbPerMin = normalizeZero(timeline.deltaDb / rampMin);
  const peakSlopeDbPerMin = normalizeZero((1.875 * timeline.deltaDb) / rampMin);
  const deepWarmthDb = stage === 'deep-sleep' ? 1.5 : stage === 'ramp' ? 1.5 * (1 - stageProgress01) : 0;
  const highShelfDb = config.isoCompensation
    ? normalizeZero(-(0.36 * deltaFromDeepDb + deepWarmthDb))
    : 0;

  // Bottom-Up acoustic scene crossfade filters (full wideband 8200 Hz unlock at morphMix = 1)
  const clampedMorph = clamp(morphMix, 0, 1);
  const newLpfHz = 90 * Math.pow(8200 / 90, clampedMorph);
  const oldHpfHz = 40 * Math.pow(260 / 40, clampedMorph);

  const remainingMs = Math.max(0, timeline.alarmMs - t);

  return {
    stage,
    stageLabel,
    progress01,
    stageProgress01,
    targetDb,
    deltaFromDeepDb,
    currentSlopeDbPerMin: normalizeZero(currentSlopeDbPerMin),
    peakSlopeDbPerMin,
    avgSlopeDbPerMin,
    highShelfDb,
    morphMix: clampedMorph,
    newLpfHz,
    oldHpfHz,
    remainingMs,
    wallMs: t
  };
}

/**
 * Maps an editable volume stage to a normalized [0, 1) timeline position for live audition.
 * Never reaches 1.0 so auditing the morning shield stage never triggers the wake alarm.
 */
export function getStageAuditionProgress01(
  stage: AuditionStage,
  timeline: ResolvedTimeline
): number {
  const totalMs = Math.max(1, timeline.totalMs);
  if (stage === 'fall-asleep') {
    return 0.0;
  }
  if (stage === 'deep-sleep') {
    const deepMs =
      timeline.rampStartMs > timeline.deepStartMs
        ? (timeline.deepStartMs + timeline.rampStartMs) * 0.5
        : timeline.deepStartMs;
    return clamp((deepMs - timeline.startMs) / totalMs, 0, 0.99);
  }
  const shieldMs =
    timeline.alarmMs > timeline.shieldStartMs
      ? (timeline.shieldStartMs + timeline.alarmMs) * 0.5
      : timeline.shieldStartMs;
  return clamp((shieldMs - timeline.startMs) / totalMs, 0, 0.995);
}

/**
 * Formats millisecond duration into fixed-width HH:MM:SS (or MM:SS when < 1h if compact, always HH:MM:SS for HUD stability).
 */
export function formatDurationMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const hh = Math.floor(totalSec / 3600);
  const mm = Math.floor((totalSec % 3600) / 60);
  const ss = totalSec % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

/**
 * Formats a wall-clock timestamp into local 24-hour HH:MM.
 */
export function formatClockTime(wallMs: number): string {
  const d = new Date(Number.isFinite(wallMs) ? wallMs : Date.now());
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}
