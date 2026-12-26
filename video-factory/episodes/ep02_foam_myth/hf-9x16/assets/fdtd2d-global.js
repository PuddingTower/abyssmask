/**
 * Deterministic 2D Linear Acoustic FDTD Wave Solver (pure function of frameIdx).
 * CFL = c * dt / dx = 0.5 < 1/sqrt(2); 8-cell quadratic sponge PML absorbing border.
 */

function createFdtdState(nx, ny) {
  const n = nx * ny;
  return {
    nx,
    ny,
    pPrev: new Float32Array(n),
    pCurr: new Float32Array(n),
    pNext: new Float32Array(n),
  };
}

function buildScenarioMasks(nx, ny, mode) {
  const n = nx * ny;
  const rhoInv = new Float32Array(n).fill(1.0);
  const sigma = new Float32Array(n).fill(0.0);
  const pad = 8;

  // Quadratic absorbing boundary (PML sponge)
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      const dxEdge = Math.max(0, pad - Math.min(x, nx - 1 - x));
      const dyEdge = Math.max(0, pad - Math.min(y, ny - 1 - y));
      const d = Math.max(dxEdge, dyEdge) / pad;
      if (d > 0) sigma[y * nx + x] = 0.35 * d * d;
    }
  }

  const wallX0 = Math.floor(nx * 0.48);
  const wallX1 = wallX0 + 3;
  const gapY0 = Math.floor(ny * 0.46);
  const gapY1 = gapY0 + 3;

  for (let y = pad; y < ny - pad; y++) {
    for (let x = wallX0; x <= wallX1; x++) {
      const idx = y * nx + x;
      if (mode === 'foam') {
        // Porous open-cell foam: slight viscous damping, almost transparent to wave impedance
        rhoInv[idx] = 0.88;
        sigma[idx] = Math.max(sigma[idx], 0.06);
      } else if (mode === 'mass_wall') {
        // High surface-density barrier: strong impedance mismatch
        rhoInv[idx] = 0.03;
        sigma[idx] = Math.max(sigma[idx], 0.14);
      } else if (mode === 'gap_2mm') {
        if (y >= gapY0 && y <= gapY1) {
          rhoInv[idx] = 1.0; // Unsealed slit acts as open diffraction aperture
        } else {
          rhoInv[idx] = 0.03;
          sigma[idx] = Math.max(sigma[idx], 0.14);
        }
      }
    }
  }
  return { rhoInv, sigma, wallX0, wallX1, gapY0, gapY1 };
}

function stepFdtd(state, rhoInv, sigma, srcX, srcY, srcVal, cfl = 0.5) {
  const { nx, ny, pPrev, pCurr, pNext } = state;
  const c2 = cfl * cfl;
  for (let y = 1; y < ny - 1; y++) {
    const row = y * nx;
    for (let x = 1; x < nx - 1; x++) {
      const i = row + x;
      const rXPlus = 0.5 * (rhoInv[i] + rhoInv[i + 1]);
      const rXMinus = 0.5 * (rhoInv[i] + rhoInv[i - 1]);
      const rYPlus = 0.5 * (rhoInv[i] + rhoInv[i + nx]);
      const rYMinus = 0.5 * (rhoInv[i] + rhoInv[i - nx]);
      const divGrad =
        rXPlus * (pCurr[i + 1] - pCurr[i]) -
        rXMinus * (pCurr[i] - pCurr[i - 1]) +
        rYPlus * (pCurr[i + nx] - pCurr[i]) -
        rYMinus * (pCurr[i] - pCurr[i - nx]);
      const s = sigma[i];
      pNext[i] = ((2.0 - s) * pCurr[i] - (1.0 - s) * pPrev[i] + c2 * divGrad) / (1.0 + s);
    }
  }
  pNext[srcY * nx + srcX] += srcVal;
  state.pPrev = pCurr;
  state.pCurr = pNext;
  state.pNext = pPrev;
}

function simulateAtFrame({ nx = 160, ny = 90, frameIdx = 0, substepsPerFrame = 4, mode = 'foam' }) {
  const state = createFdtdState(nx, ny);
  const { rhoInv, sigma, wallX0, wallX1, gapY0, gapY1 } = buildScenarioMasks(nx, ny, mode);
  const srcX = Math.floor(nx * 0.24);
  const srcY = Math.floor(ny * 0.5);
  const totalSteps = Math.max(0, Math.floor(frameIdx) * substepsPerFrame);

  for (let n = 0; n < totalSteps; n++) {
    const srcVal = Math.sin(2.0 * Math.PI * 0.085 * n) * Math.min(1.0, n / 12.0);
    stepFdtd(state, rhoInv, sigma, srcX, srcY, srcVal, 0.5);
  }

  let sumL = 0;
  let cntL = 0;
  let sumR = 0;
  let cntR = 0;
  for (let y = 10; y < ny - 10; y++) {
    for (let x = 10; x < nx - 10; x++) {
      const v = state.pCurr[y * nx + x];
      if (x < wallX0 - 2) {
        sumL += v * v;
        cntL++;
      } else if (x > wallX1 + 2) {
        sumR += v * v;
        cntR++;
      }
    }
  }
  return {
    p: state.pCurr,
    rmsLeft: Math.sqrt(sumL / Math.max(cntL, 1)),
    rmsRight: Math.sqrt(sumR / Math.max(cntR, 1)),
    wallX0,
    wallX1,
    gapY0,
    gapY1,
  };
}

window.EP02_FDTD = { createFdtdState, buildScenarioMasks, stepFdtd, simulateAtFrame };
