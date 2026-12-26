import test from 'node:test';
import assert from 'node:assert/strict';
import { computeRoomModes, simModel } from './model.mjs';

test('Rayleigh axial first modes match c / (2L) for 4.2 x 3.3 x 2.7 m bedroom', () => {
  const modes = computeRoomModes(4.2, 3.3, 2.7, 343.0, 180.0);
  const f100 = modes.find((m) => m.nx === 1 && m.ny === 0 && m.nz === 0);
  const f010 = modes.find((m) => m.nx === 0 && m.ny === 1 && m.nz === 0);
  const f001 = modes.find((m) => m.nx === 0 && m.ny === 0 && m.nz === 1);
  assert.ok(Math.abs(f100.freqHz - 40.83) < 0.05);
  assert.ok(Math.abs(f010.freqHz - 51.97) < 0.05);
  assert.ok(Math.abs(f001.freqHz - 63.52) < 0.05);
});

test('dynamic loop bounds include high-order axial modes at Lx = 6.0 m up to 180 Hz', () => {
  const modes = computeRoomModes(6.0, 3.3, 2.7, 343.0, 180.0);
  const m500 = modes.find((m) => m.nx === 5 && m.ny === 0 && m.nz === 0);
  const m600 = modes.find((m) => m.nx === 6 && m.ny === 0 && m.nz === 0);
  assert.ok(m500 && Math.abs(m500.freqHz - 142.92) < 0.05);
  assert.ok(m600 && Math.abs(m600.freqHz - 171.50) < 0.05);
});

test('corner pillow sits on high-pressure antinode while room center hits pressure null and slices match', () => {
  const corner = simModel({ Lx: 4.2, Ly: 3.3, Lz: 2.7, freqHz: 40.83, listenerXFrac: 0.05, peqCutDb: 0 });
  const center = simModel({ Lx: 4.2, Ly: 3.3, Lz: 2.7, freqHz: 40.83, listenerXFrac: 0.50, peqCutDb: 0 });
  assert.ok(corner.pillowGainDb > center.pillowGainDb + 10.0);
  // Center slice index 8 (xFrac = 0.50) must be the exact spatial minimum of the 17 slices
  const minIdx = corner.slices.reduce((best, s, idx, arr) => (s.envelope < arr[best].envelope ? idx : best), 0);
  assert.equal(minIdx, 8);
});

test('PEQ enforces cut-only peak shaving (clamps positive boost to 0 dB)', () => {
  const cut = simModel({ Lx: 4.2, Ly: 3.3, Lz: 2.7, freqHz: 40.83, listenerXFrac: 0.05, peqCutDb: -7.5 });
  const illegalBoost = simModel({ Lx: 4.2, Ly: 3.3, Lz: 2.7, freqHz: 40.83, listenerXFrac: 0.50, peqCutDb: 9.0 });
  assert.equal(cut.appliedPeqDb, -7.5);
  assert.equal(illegalBoost.appliedPeqDb, 0.0);
});
