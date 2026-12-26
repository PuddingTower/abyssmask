import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateAtFrame } from '../fdtd2d.mjs';

test('2D FDTD is 100% bit-exact deterministic for repeated frameIdx queries', () => {
  const a = simulateAtFrame({ nx: 96, ny: 54, frameIdx: 45, substepsPerFrame: 4, mode: 'foam' });
  const b = simulateAtFrame({ nx: 96, ny: 54, frameIdx: 45, substepsPerFrame: 4, mode: 'foam' });
  assert.equal(a.p.length, 96 * 54);
  for (let i = 0; i < a.p.length; i++) {
    assert.equal(a.p[i], b.p[i]);
  }
});

test('mass_wall transmits far less wave energy than porous foam, while gap_2mm leaks through', () => {
  const foam = simulateAtFrame({ nx: 96, ny: 54, frameIdx: 60, substepsPerFrame: 4, mode: 'foam' });
  const wall = simulateAtFrame({ nx: 96, ny: 54, frameIdx: 60, substepsPerFrame: 4, mode: 'mass_wall' });
  const gap = simulateAtFrame({ nx: 96, ny: 54, frameIdx: 60, substepsPerFrame: 4, mode: 'gap_2mm' });
  assert.ok(foam.rmsRight > wall.rmsRight * 3.0, `Expected foam (${foam.rmsRight}) >> mass_wall (${wall.rmsRight})`);
  assert.ok(gap.rmsRight > wall.rmsRight * 1.8, `Expected gap_2mm (${gap.rmsRight}) > mass_wall (${wall.rmsRight})`);
});
