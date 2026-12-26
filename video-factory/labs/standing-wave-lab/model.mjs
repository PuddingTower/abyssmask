// Deterministic Single Source of Truth simulation model for "standing-wave-lab" (Engine A 3D Studio).
// Models Rayleigh rectangular room eigenmodes (c = 343 m/s) and cut-only negative-gain PEQ peak shaving.

export const VARIANTS = {
  compact: { label: "Compact (4.2×3.3m)", Lx: 4.2, Ly: 3.3, Lz: 2.7, freqHz: 41.0, listenerXFrac: 0.05, peqCutDb: 0.0 },
  long: { label: "Long (5.0×3.8m)", Lx: 5.0, Ly: 3.8, Lz: 2.7, freqHz: 41.0, listenerXFrac: 0.05, peqCutDb: 0.0 },
};

export const BASE_VARIANT = "compact";

function clamp(v, lo, hi) {
  const n = Number(v);
  if (!Number.isFinite(n)) return lo;
  return Math.max(lo, Math.min(hi, n));
}

export function computeRoomModes(Lx, Ly, Lz, c = 343.0, maxFreqHz = 180.0) {
  // Dynamic Rayleigh upper bounds so no modes <= maxFreqHz are truncated at large room dimensions (up to 6m)
  const nxMax = Math.ceil((2.0 * Lx * maxFreqHz) / c);
  const nyMax = Math.ceil((2.0 * Ly * maxFreqHz) / c);
  const nzMax = Math.ceil((2.0 * Lz * maxFreqHz) / c);
  const modes = [];
  for (let nx = 0; nx <= nxMax; nx++) {
    for (let ny = 0; ny <= nyMax; ny++) {
      for (let nz = 0; nz <= nzMax; nz++) {
        if (nx === 0 && ny === 0 && nz === 0) continue;
        const freqHz = 0.5 * c * Math.hypot(nx / Lx, ny / Ly, nz / Lz);
        if (freqHz <= maxFreqHz) {
          const nonZero = Number(nx > 0) + Number(ny > 0) + Number(nz > 0);
          const kind = nonZero === 1 ? "axial" : nonZero === 2 ? "tangential" : "oblique";
          modes.push({ nx, ny, nz, freqHz: Number(freqHz.toFixed(2)), kind });
        }
      }
    }
  }
  return modes.sort((a, b) => a.freqHz - b.freqHz);
}

/**
 * Pure deterministic bedroom standing-wave model.
 * @param {{ Lx?: number, Ly?: number, Lz?: number, freqHz?: number, listenerXFrac?: number, peqCutDb?: number }} [params]
 * @param {string} [variant]
 * @param {number} [t]
 */
export function simModel(params = {}, variant = BASE_VARIANT, t = 0) {
  const spec = VARIANTS[variant] || VARIANTS[BASE_VARIANT];
  const Lx = Number(clamp(params.Lx ?? spec.Lx, 2.8, 6.0).toFixed(2));
  const Ly = Number(clamp(params.Ly ?? spec.Ly, 2.4, 5.0).toFixed(2));
  const Lz = Number(clamp(params.Lz ?? spec.Lz, 2.2, 3.6).toFixed(2));
  const freqHz = Number(clamp(params.freqHz ?? spec.freqHz, 30.0, 160.0).toFixed(2));
  const xFrac = Number(clamp(params.listenerXFrac ?? spec.listenerXFrac, 0.02, 0.98).toFixed(3));
  // Cut-only PEQ safety rule: negative gain [-12, 0] dB only; positive boost clamped to 0 dB.
  const appliedPeqDb = Number(clamp(params.peqCutDb ?? spec.peqCutDb, -12.0, 0.0).toFixed(2));

  const c = 343.0;
  const modes = computeRoomModes(Lx, Ly, Lz, c, 180.0);
  const f100Hz = Number((c / (2.0 * Lx)).toFixed(2));
  const f010Hz = Number((c / (2.0 * Ly)).toFixed(2));
  const f001Hz = Number((c / (2.0 * Lz)).toFixed(2));

  const dampingHz = 2.1;

  // Single unified complex Lorentzian modal field used identically by both telemetry and 3D slices
  function evalSpatialComplex(xf) {
    let re = 0.0;
    let im = 0.0;
    for (const m of modes) {
      const spatial =
        Math.cos(m.nx * Math.PI * xf) *
        Math.cos(m.ny * Math.PI * 0.12) *
        Math.cos(m.nz * Math.PI * 0.25);
      const weight = m.kind === "axial" ? 1.0 : m.kind === "tangential" ? 0.55 : 0.3;
      const df = freqHz - m.freqHz;
      const denom = df * df + dampingHz * dampingHz;
      re += (weight * spatial * dampingHz) / denom;
      im += (-weight * spatial * df) / denom;
    }
    const amp = Math.max(1e-3, Math.hypot(re, im));
    const normAmp = amp * dampingHz;
    const gainDb = 20.0 * Math.log10(normAmp);
    return { re: re * dampingHz, im: im * dampingHz, normAmp, gainDb };
  }

  const listenerField = evalSpatialComplex(xFrac);
  const rawGainDb = Number(listenerField.gainDb.toFixed(2));
  const pillowGainDb = Number((rawGainDb + appliedPeqDb).toFixed(2));
  const cornerGainDb = Number(evalSpatialComplex(0.05).gainDb.toFixed(2));
  const centerGainDb = Number(evalSpatialComplex(0.50).gainDb.toFixed(2));
  const cornerToCenterDropDb = Number((cornerGainDb - centerGainDb).toFixed(2));

  const nearestMode = modes.reduce((best, cur) =>
    Math.abs(cur.freqHz - freqHz) < Math.abs(best.freqHz - freqHz) ? cur : best,
  );

  // Compute 17-slice pressure envelope along x using the EXACT same complex field as telemetry
  const phase = Number.isFinite(t) ? t * 3.2 : 0;
  const peqLinear = Math.pow(10.0, appliedPeqDb / 20.0);
  const slices = [];
  for (let i = 0; i < 17; i++) {
    const xf = i / 16;
    const field = evalSpatialComplex(xf);
    const envelope = Math.min(1.6, field.normAmp * peqLinear);
    const instant = (field.re * Math.cos(phase) - field.im * Math.sin(phase)) * peqLinear;
    slices.push({
      xFrac: Number(xf.toFixed(3)),
      envelope: Number(envelope.toFixed(3)),
      signed: Number(Math.max(-1.6, Math.min(1.6, instant)).toFixed(3)),
    });
  }

  const zoneLabel = xFrac <= 0.15 ? "Corner antinode" : xFrac >= 0.40 && xFrac <= 0.60 ? "Center null" : "Mid-room slope";

  return {
    variant: variant in VARIANTS ? variant : BASE_VARIANT,
    Lx,
    Ly,
    Lz,
    freqHz,
    listenerXFrac: xFrac,
    xFrac,
    peqCutDb: appliedPeqDb,
    appliedPeqDb,
    rawGainDb,
    pillowGainDb,
    cornerGainDb,
    centerGainDb,
    cornerToCenterDropDb,
    f100Hz,
    f010Hz,
    f001Hz,
    nearestModeFreqHz: nearestMode.freqHz,
    nearestModeLabel: `(${nearestMode.nx},${nearestMode.ny},${nearestMode.nz})`,
    nearestMode,
    modesCount: modes.length,
    zoneLabel,
    slices,
  };
}
