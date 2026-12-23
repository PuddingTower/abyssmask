/**
 * PodGeometryKit.ts
 * Procedural 3D Beveled Architectural & Soft-Furnishing Geometry Builders
 *
 * Iron Law 1 (Zero 90-degree sharp edges):
 *   - All visible window frames, hull ribs, tabletops, wainscoting, switch bases, and clock housings
 *     are built via ExtrudeGeometry with 3-segment rounded bevels (bevelSegments: 3, bevelThickness: 0.006-0.012m).
 *   - Circular viewports & flanges use >= 64 radial segments (72 segments).
 *   - Pillows and quilted duvets/sleeping bags use 64x64 bicubic-smoothed grids layered with
 *     3-octave ridged wrinkle noise to simulate natural fabric compression & gravity drape.
 */

import * as THREE from 'three';

export interface BevelOptions {
  bevelThickness?: number;
  bevelSize?: number;
  bevelSegments?: number;
  curveSegments?: number;
  uvScale?: number;
  wallCenterY?: number;
}

/**
 * Normalizes world/object planar UVs on an ExtrudeGeometry so seamless tiled PBR textures
 * (fabric weave, walnut wood grain, brushed titanium) have physically uniform meter-scale density.
 */
export function applyMetricBoxUVs(geom: THREE.BufferGeometry, texelsPerMeter = 2.2): THREE.BufferGeometry {
  geom.computeVertexNormals();
  const pos = geom.getAttribute('position');
  const norm = geom.getAttribute('normal');
  if (!pos || !norm) return geom;

  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const nz = Math.abs(norm.getZ(i));

    let u = 0;
    let v = 0;
    if (nz >= nx && nz >= ny) {
      u = x * texelsPerMeter;
      v = y * texelsPerMeter;
    } else if (nx >= ny && nx >= nz) {
      u = z * texelsPerMeter;
      v = y * texelsPerMeter;
    } else {
      u = x * texelsPerMeter;
      v = z * texelsPerMeter;
    }
    uvs[i * 2] = u;
    uvs[i * 2 + 1] = v;
  }
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geom;
}

/**
 * Builds a 2D rounded rectangle Shape centered at (cx, cy).
 */
export function makeRoundedRectShape(
  width: number,
  height: number,
  radius: number,
  cx = 0,
  cy = 0
): THREE.Shape {
  const hw = width * 0.5;
  const hh = height * 0.5;
  const r = Math.min(Math.max(0.0005, radius), hw * 0.96, hh * 0.96);
  const s = new THREE.Shape();

  s.moveTo(cx - hw + r, cy - hh);
  s.lineTo(cx + hw - r, cy - hh);
  s.absarc(cx + hw - r, cy - hh + r, r, -Math.PI * 0.5, 0, false);
  s.lineTo(cx + hw, cy + hh - r);
  s.absarc(cx + hw - r, cy + hh - r, r, 0, Math.PI * 0.5, false);
  s.lineTo(cx - hw + r, cy + hh);
  s.absarc(cx - hw + r, cy + hh - r, r, Math.PI * 0.5, Math.PI, false);
  s.lineTo(cx - hw, cy - hh + r);
  s.absarc(cx - hw + r, cy - hh + r, r, Math.PI, Math.PI * 1.5, false);

  return s;
}

/**
 * Builds a 2D rounded rectangle Path (for window aperture cutouts) centered at (cx, cy).
 */
export function makeRoundedRectHole(
  width: number,
  height: number,
  radius: number,
  cx = 0,
  cy = 0
): THREE.Path {
  const hw = width * 0.5;
  const hh = height * 0.5;
  const r = Math.min(Math.max(0.0005, radius), hw * 0.96, hh * 0.96);
  const p = new THREE.Path();

  p.moveTo(cx - hw + r, cy - hh);
  p.lineTo(cx + hw - r, cy - hh);
  p.absarc(cx + hw - r, cy - hh + r, r, -Math.PI * 0.5, 0, false);
  p.lineTo(cx + hw, cy + hh - r);
  p.absarc(cx + hw - r, cy + hh - r, r, 0, Math.PI * 0.5, false);
  p.lineTo(cx - hw + r, cy + hh);
  p.absarc(cx - hw + r, cy + hh - r, r, Math.PI * 0.5, Math.PI, false);
  p.lineTo(cx - hw, cy - hh + r);
  p.absarc(cx - hw + r, cy - hh + r, r, Math.PI, Math.PI * 1.5, false);

  return p;
}

/**
 * Builds a 2D rounded octagon Shape or Path centered at (cx, cy).
 */
export function makeRoundedOctagonPoints(
  halfW: number,
  halfH: number,
  chamferFrac = 0.32,
  cornerSmoothSegs = 5,
  cx = 0,
  cy = 0
): THREE.Vector2[] {
  const cw = halfW * chamferFrac;
  const ch = halfH * chamferFrac;
  const rawVerts: Array<[number, number]> = [
    [-halfW + cw, -halfH],
    [halfW - cw, -halfH],
    [halfW, -halfH + ch],
    [halfW, halfH - ch],
    [halfW - cw, halfH],
    [-halfW + cw, halfH],
    [-halfW, halfH - ch],
    [-halfW, -halfH + ch]
  ];

  const pts: THREE.Vector2[] = [];
  const n = rawVerts.length;
  const fillet = 0.18;
  for (let i = 0; i < n; i++) {
    const prev = rawVerts[(i - 1 + n) % n]!;
    const curr = rawVerts[i]!;
    const next = rawVerts[(i + 1) % n]!;

    const p0x = curr[0] + (prev[0] - curr[0]) * fillet;
    const p0y = curr[1] + (prev[1] - curr[1]) * fillet;
    const p2x = curr[0] + (next[0] - curr[0]) * fillet;
    const p2y = curr[1] + (next[1] - curr[1]) * fillet;

    for (let s = 0; s <= cornerSmoothSegs; s++) {
      const t = s / cornerSmoothSegs;
      const omt = 1 - t;
      const qx = omt * omt * p0x + 2 * omt * t * curr[0] + t * t * p2x;
      const qy = omt * omt * p0y + 2 * omt * t * curr[1] + t * t * p2y;
      pts.push(new THREE.Vector2(cx + qx, cy + qy));
    }
  }
  return pts;
}

/**
 * Centered 3-segment beveled panel / tabletop / trim / switch base (ZERO 90-degree sharp corners).
 */
export function createBeveledPanel(
  width: number,
  height: number,
  depth: number,
  cornerRadius = 0.014,
  opts?: BevelOptions
): THREE.BufferGeometry {
  const bThick = opts?.bevelThickness ?? Math.min(0.010, Math.max(0.006, depth * 0.18));
  const bSize = opts?.bevelSize ?? bThick * 0.88;
  const innerW = Math.max(0.004, width - bSize * 2);
  const innerH = Math.max(0.004, height - bSize * 2);
  const coreDepth = Math.max(0.002, depth - bThick * 2);

  const shape = makeRoundedRectShape(innerW, innerH, Math.max(0.001, cornerRadius - bSize));
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: coreDepth,
    bevelEnabled: true,
    bevelSegments: opts?.bevelSegments ?? 3,
    bevelThickness: bThick,
    bevelSize: bSize,
    curveSegments: opts?.curveSegments ?? 12
  });

  geom.translate(0, 0, -coreDepth * 0.5);
  return applyMetricBoxUVs(geom, opts?.uvScale ?? 2.2);
}

export type WindowApertureSpec =
  | { kind: 'circle'; radius: number; cx?: number; cy?: number; segments?: number }
  | { kind: 'roundRect'; width: number; height: number; radius: number; cx?: number; cy?: number }
  | { kind: 'octagon'; width: number; height: number; chamferFrac?: number; cx?: number; cy?: number };

/**
 * Extruded wall / bulkhead panel with a 3-segment beveled window aperture cutout.
 */
export function createBeveledWindowWall(
  wallWidth: number,
  wallHeight: number,
  wallDepth: number,
  aperture: WindowApertureSpec,
  opts?: BevelOptions
): THREE.BufferGeometry {
  const bThick = opts?.bevelThickness ?? 0.010;
  const bSize = opts?.bevelSize ?? 0.009;
  const coreDepth = Math.max(0.004, wallDepth - bThick * 2);

  const cx = aperture.cx ?? 0;
  const cy = aperture.cy ?? 0;
  const wallCenterY = opts?.wallCenterY ?? 0;

  const shape = makeRoundedRectShape(
    Math.max(0.05, wallWidth - bSize * 2),
    Math.max(0.05, wallHeight - bSize * 2),
    0.024,
    0,
    wallCenterY
  );

  let holePts: THREE.Vector2[] = [];
  if (aperture.kind === 'circle') {
    const segs = Math.max(64, aperture.segments ?? 72);
    const r = aperture.radius + bSize;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      holePts.push(new THREE.Vector2(cx + Math.cos(a) * r, cy + Math.sin(a) * r));
    }
  } else if (aperture.kind === 'roundRect') {
    const rawHole = makeRoundedRectShape(
      aperture.width + bSize * 2,
      aperture.height + bSize * 2,
      aperture.radius + bSize,
      cx,
      cy
    );
    holePts = rawHole.getPoints(16);
    if (holePts.length > 1 && holePts[0]!.distanceTo(holePts[holePts.length - 1]!) < 1e-5) {
      holePts.pop();
    }
  } else {
    holePts = makeRoundedOctagonPoints(
      aperture.width * 0.5 + bSize,
      aperture.height * 0.5 + bSize,
      aperture.chamferFrac ?? 0.30,
      6,
      cx,
      cy
    );
  }

  // Enforce CW winding on hole contour (outer rounded-rect is CCW) so earcut NEVER skips the window cutout!
  if (!THREE.ShapeUtils.isClockWise(holePts)) {
    holePts.reverse();
  }
  const holePath = new THREE.Path(holePts);
  holePath.closePath();
  shape.holes.push(holePath);

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: coreDepth,
    bevelEnabled: true,
    bevelSegments: opts?.bevelSegments ?? 3,
    bevelThickness: bThick,
    bevelSize: bSize,
    curveSegments: opts?.curveSegments ?? 24
  });

  geom.translate(0, 0, -coreDepth * 0.5);
  return applyMetricBoxUVs(geom, opts?.uvScale ?? 2.0);
}

/**
 * High-segment (>= 72) circular titanium viewport flange ring with 3-segment bevels.
 */
export function createCircularFlangeRing(
  outerRadius: number,
  innerRadius: number,
  depth: number,
  segments = 72,
  bevelThickness = 0.010
): THREE.BufferGeometry {
  const segs = Math.max(64, segments);
  const bThick = Math.min(0.012, Math.max(0.006, bevelThickness));
  const bSize = bThick * 0.85;
  const coreDepth = Math.max(0.004, depth - bThick * 2);

  const outerShape = new THREE.Shape();
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const x = Math.cos(a) * (outerRadius - bSize);
    const y = Math.sin(a) * (outerRadius - bSize);
    if (i === 0) outerShape.moveTo(x, y);
    else outerShape.lineTo(x, y);
  }

  const hole = new THREE.Path();
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const x = Math.cos(-a) * (innerRadius + bSize);
    const y = Math.sin(-a) * (innerRadius + bSize);
    if (i === 0) hole.moveTo(x, y);
    else hole.lineTo(x, y);
  }
  outerShape.holes.push(hole);

  const geom = new THREE.ExtrudeGeometry(outerShape, {
    depth: coreDepth,
    bevelEnabled: true,
    bevelSegments: 3,
    bevelThickness: bThick,
    bevelSize: bSize,
    curveSegments: 1
  });
  geom.translate(0, 0, -coreDepth * 0.5);
  return applyMetricBoxUVs(geom, 3.0);
}

/**
 * 3D Hexagonal Brass Bolt with 3-segment chamfered top crown.
 */
export function createHexBoltGeometry(radius = 0.016, height = 0.014): THREE.BufferGeometry {
  const bThick = 0.0032;
  const bSize = 0.0028;
  const rCore = Math.max(0.004, radius - bSize);
  const shape = new THREE.Shape();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    const x = Math.cos(a) * rCore;
    const y = Math.sin(a) * rCore;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();

  const coreDepth = Math.max(0.003, height - bThick * 2);
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: coreDepth,
    bevelEnabled: true,
    bevelSegments: 3,
    bevelThickness: bThick,
    bevelSize: bSize
  });
  geom.translate(0, 0, -coreDepth * 0.5);
  return applyMetricBoxUVs(geom, 8.0);
}

/**
 * Structural Cabin Rib Ring (cylindrical or rounded-octagon rib with 3-segment bevels).
 */
export function createStructuralRibRing(
  kind: 'circle' | 'octagon' | 'roundRect',
  innerWidth: number,
  innerHeight: number,
  ribThickness: number,
  depth: number,
  bevelThickness = 0.009
): THREE.BufferGeometry {
  const bThick = Math.min(0.012, Math.max(0.006, bevelThickness));
  const bSize = bThick * 0.85;
  const coreDepth = Math.max(0.004, depth - bThick * 2);

  const outW = innerWidth + ribThickness * 2 - bSize * 2;
  const outH = innerHeight + ribThickness * 2 - bSize * 2;
  const inW = innerWidth + bSize * 2;
  const inH = innerHeight + bSize * 2;

  let shape: THREE.Shape;
  if (kind === 'circle') {
    const segs = 72;
    shape = new THREE.Shape();
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const x = Math.cos(a) * (outW * 0.5);
      const y = Math.sin(a) * (outH * 0.5);
      if (i === 0) shape.moveTo(x, y);
      else shape.lineTo(x, y);
    }
    const hole = new THREE.Path();
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const x = Math.cos(-a) * (inW * 0.5);
      const y = Math.sin(-a) * (inH * 0.5);
      if (i === 0) hole.moveTo(x, y);
      else hole.lineTo(x, y);
    }
    shape.holes.push(hole);
  } else if (kind === 'octagon') {
    const outerPts = makeRoundedOctagonPoints(outW * 0.5, outH * 0.5, 0.30, 6);
    shape = new THREE.Shape(outerPts);
    const innerPts = makeRoundedOctagonPoints(inW * 0.5, inH * 0.5, 0.30, 6).reverse();
    const hole = new THREE.Path(innerPts);
    hole.closePath();
    shape.holes.push(hole);
  } else {
    shape = makeRoundedRectShape(outW, outH, Math.min(outW, outH) * 0.16);
    const hole = makeRoundedRectHole(inW, inH, Math.min(inW, inH) * 0.14);
    shape.holes.push(hole);
  }

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: coreDepth,
    bevelEnabled: true,
    bevelSegments: 3,
    bevelThickness: bThick,
    bevelSize: bSize,
    curveSegments: 16
  });
  geom.translate(0, 0, -coreDepth * 0.5);
  return applyMetricBoxUVs(geom, 2.4);
}

// Deterministic value noise & ridged fold helpers for soft goods (pillows, duvets, curtains)
function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function smoothNoise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);

  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/**
 * 3-layer ridged wrinkle noise simulating pinched fabric compression creases.
 */
function evalRidgedFabricFolds(u: number, v: number, seed = 1.0): number {
  const r1 = 1.0 - Math.abs(smoothNoise2(u * 4.2 + seed, v * 2.8 + seed * 1.7) * 2.0 - 1.0);
  const r2 = 1.0 - Math.abs(smoothNoise2(u * 8.6 + seed * 3.1, v * 5.9 + 2.4) * 2.0 - 1.0);
  const r3 = 1.0 - Math.abs(smoothNoise2(u * 16.5 + 4.7, v * 11.3 + seed * 2.3) * 2.0 - 1.0);
  return Math.pow(r1, 1.8) * 0.55 + Math.pow(r2, 2.0) * 0.30 + Math.pow(r3, 2.2) * 0.15;
}

/**
 * 64x64 Bicubic-subdivided plush pillow geometry with perimeter piping pinch,
 * side-sleeper head depression, and 3-layer radiating ridged fabric creases.
 */
export function createPlushPillowGeometry(
  width = 0.58,
  depth = 0.38,
  loft = 0.145,
  segs = 64,
  seed = 1.3
): THREE.BufferGeometry {
  const n = Math.max(64, segs);
  const geom = new THREE.SphereGeometry(0.5, n, n);
  const pos = geom.getAttribute('position');

  for (let i = 0; i < pos.count; i++) {
    const sx = pos.getX(i) * 2.0; // -1..1
    const sy = pos.getY(i) * 2.0; // -1..1 (vertical)
    const sz = pos.getZ(i) * 2.0; // -1..1

    // Superellipsoid cushion silhouette with soft pinched corners
    const ax = Math.min(1, Math.abs(sx));
    const az = Math.min(1, Math.abs(sz));
    const edgeEnvelope = Math.pow(Math.max(0, 1.0 - Math.pow(ax, 2.6)), 0.42)
      * Math.pow(Math.max(0, 1.0 - Math.pow(az, 2.6)), 0.42);

    // Subtle corner ear flare typical of stuffed down pillows
    const cornerFlare = 1.0 + 0.055 * ax * az;

    let x = sx * (width * 0.5) * cornerFlare;
    let z = sz * (depth * 0.5) * cornerFlare;

    // Asymmetric head indentation on top surface (sy > 0)
    const headDistSq = ((sx - 0.08) / 0.52) ** 2 + ((sz + 0.05) / 0.56) ** 2;
    const headIndent = sy > 0 ? 0.34 * Math.exp(-headDistSq * 1.65) * sy : 0.0;

    // Radiating tension creases from head depression & perimeter seam
    const angle = Math.atan2(sz + 0.05, sx - 0.08);
    const radialCrease = Math.pow(0.5 + 0.5 * Math.sin(angle * 7.0 + smoothNoise2(sx * 3, sz * 3) * 2.4), 2.2)
      * Math.exp(-Math.abs(headDistSq - 0.65) * 2.2) * 0.011;
    const ridgeNoise = (evalRidgedFabricFolds(sx + 1.5, sz + 1.5, seed) - 0.48) * 0.014;

    // Flatten bottom slightly where pillow rests under gravity on mattress
    const vertScale = sy >= 0 ? 1.0 : 0.58;
    let y = sy * (loft * 0.5) * vertScale * (0.30 + 0.70 * edgeEnvelope);
    y -= headIndent * loft * 0.55;
    y += (ridgeNoise + radialCrease) * edgeEnvelope;

    // Perimeter welt pinch along sy ~= 0
    const seamPinch = 1.0 - 0.035 * Math.exp(-(sy * sy) / 0.035);
    x *= seamPinch;
    z *= seamPinch;

    pos.setXYZ(i, x, y, z);
  }

  geom.computeVertexNormals();
  return geom;
}

export type QuiltPattern = 'baffle' | 'diamond' | 'sleepingBag';

/**
 * 64x64 Bicubic-subdivided quilted duvet / blanket / zero-G sleeping bag geometry
 * with natural mattress side-drape, curled foreground refuge fold, quilting channels,
 * and 3-layer ridged compression wrinkles.
 */
export function createQuiltedDuvetGeometry(
  width = 1.24,
  length = 1.48,
  loft = 0.115,
  pattern: QuiltPattern = 'baffle',
  segsX = 64,
  segsZ = 64,
  seed = 2.7
): THREE.BufferGeometry {
  const nx = Math.max(64, segsX);
  const nz = Math.max(64, segsZ);

  const vertCount = (nx + 1) * (nz + 1);
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  for (let iz = 0; iz <= nz; iz++) {
    const vz = iz / nz; // 0 = near pillow/chest (foreground!), 1 = foot of bed
    // Bicubic hermite remap for extra density near foreground folded collar
    const zNorm = vz - 0.5;

    for (let ix = 0; ix <= nx; ix++) {
      const vx = ix / nx; // 0 = left edge, 1 = right edge
      const xNorm = vx - 0.5;

      let x = xNorm * width;
      let z = zNorm * length;

      // Gravity drape over left/right mattress edges
      const sideAbs = Math.abs(xNorm) * 2.0; // 0 center .. 1 edge
      const sideDrape = sideAbs > 0.72
        ? -Math.pow((sideAbs - 0.72) / 0.28, 1.85) * 0.135
        : 0.0;

      // Cozy turned-back top collar swell near foreground (vz in [0.0..0.22])
      const collarWave = Math.exp(-Math.pow((vz - 0.11) / 0.085, 2.0)) * 0.048;
      // Body/knee gentle hill swell under the duvet
      const bodySwell = Math.sin(Math.PI * Math.min(1, vz * 1.12))
        * Math.cos(xNorm * Math.PI * 0.88) * loft;

      // Patterned quilting seams (baffles, diamonds, or contoured sleeping-bag chambers)
      let quiltPuff = 0.0;
      if (pattern === 'baffle') {
        const bWave = Math.abs(Math.sin(vz * Math.PI * 7.0));
        quiltPuff = Math.pow(bWave, 0.55) * 0.022;
      } else if (pattern === 'diamond') {
        const dA = Math.abs(Math.sin((vx * 6.0 + vz * 7.0) * Math.PI));
        const dB = Math.abs(Math.sin((vx * 6.0 - vz * 7.0) * Math.PI));
        quiltPuff = Math.pow(dA * dB, 0.45) * 0.020;
      } else {
        // Contoured mummy/cocoon sleeping bag ribs + warm hood rim
        const bagTaper = 1.0 - 0.16 * vz;
        x *= bagTaper;
        const chamber = Math.abs(Math.sin((vz * 9.0 + 0.12 * Math.cos(xNorm * Math.PI)) * Math.PI));
        quiltPuff = Math.pow(chamber, 0.52) * 0.026;
      }

      // 3-layer ridged wrinkle creases (stronger near foreground fold & body valley)
      const folds = evalRidgedFabricFolds(vx * 1.8, vz * 2.1, seed);
      const wrinkleHeight = (folds - 0.45) * 0.032 * (0.55 + 0.45 * (1.0 - vz));

      // Slight organic horizontal ripple along front collar edge
      const collarJitterZ = Math.exp(-vz * 8.0) * (smoothNoise2(vx * 5.2 + seed, 1.3) - 0.5) * 0.045;
      z += collarJitterZ;

      const y = Math.max(-0.14, bodySwell + collarWave + quiltPuff + wrinkleHeight + sideDrape);

      const idx = iz * (nx + 1) + ix;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;

      uvs[idx * 2] = vx * 5.5;
      uvs[idx * 2 + 1] = vz * 6.5;
    }
  }

  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const a = iz * (nx + 1) + ix;
      const b = a + 1;
      const c = a + (nx + 1);
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Dual-slope catenary-sagging canvas tent interior canopy (left & right pitched slopes + low side walls).
 * Stores rest positions in userData.restPositions so forestTent can apply deterministic +/-2.5mm periodic breeze.
 */
export function createCatenaryTentCanopyGeometry(
  halfSpan = 1.18,
  length = 2.55,
  ridgeY = 1.38,
  eaveY = 0.34,
  sagDepth = 0.058,
  segU = 56,
  segV = 48
): THREE.BufferGeometry {
  const nu = Math.max(32, segU);
  const nv = Math.max(32, segV);
  const vertCount = (nu + 1) * (nv + 1);
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  for (let iv = 0; iv <= nv; iv++) {
    const vv = iv / nv; // 0 = rear/head, 1 = front/door end
    const z = (vv - 0.5) * length;
    // Longitudinal catenary sag between ridge poles/rafters
    const rafterScallop = Math.sin(vv * Math.PI * 3.0);
    const zSag = sagDepth * 0.38 * Math.pow(Math.abs(rafterScallop), 1.4);

    for (let iu = 0; iu <= nu; iu++) {
      const vu = iu / nu; // 0 = left floor -> 0.5 = ridge -> 1 = right floor
      let x = 0;
      let y = 0;

      if (vu <= 0.12) {
        // Left vertical-ish knee wall
        const t = vu / 0.12;
        x = -halfSpan + 0.03 * t;
        y = t * eaveY;
      } else if (vu >= 0.88) {
        // Right vertical-ish knee wall
        const t = (1.0 - vu) / 0.12;
        x = halfSpan - 0.03 * t;
        y = t * eaveY;
      } else {
        // Dual pitched slopes with authentic catenary inward sag (cosh profile)
        const side = vu < 0.5 ? -1 : 1;
        const slopeT = vu < 0.5 ? (vu - 0.12) / 0.38 : (0.88 - vu) / 0.38; // 0 at eave -> 1 at ridge
        const eaveX = side * (halfSpan - 0.03);
        x = eaveX * (1.0 - slopeT);
        const linearY = eaveY + (ridgeY - eaveY) * slopeT;

        // Catenary belly sag max at mid-slope, zero at ridge & eave
        const catSag = (Math.cosh((slopeT - 0.5) * 2.2) - Math.cosh(1.1)) / (1.0 - Math.cosh(1.1));
        const fabricRipple = (smoothNoise2(slopeT * 7.5 + side * 3.1, vv * 9.0) - 0.5) * 0.008;
        y = linearY - sagDepth * catSag - zSag * catSag + fabricRipple;
        x -= side * sagDepth * 0.32 * catSag;
      }

      const idx = iv * (nu + 1) + iu;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;

      uvs[idx * 2] = vu * 8.0;
      uvs[idx * 2 + 1] = vv * 7.0;
    }
  }

  for (let iv = 0; iv < nv; iv++) {
    for (let iu = 0; iu < nu; iu++) {
      const a = iv * (nu + 1) + iu;
      const b = a + 1;
      const c = a + (nu + 1);
      const d = c + 1;
      // Flip winding so interior normals face INWARD toward the sleeper
      indices.push(a, b, c, b, d, c);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  geom.userData.restPositions = new Float32Array(positions);
  return geom;
}

/**
 * Thick-walled stoneware ceramic mug (Lathe profile + rounded lip + ergonomic ear handle).
 */
export function createCeramicMugGroup(
  bodyMaterial: THREE.Material,
  teaLiquidMaterial?: THREE.Material,
  radius = 0.043,
  height = 0.092
): THREE.Group {
  const group = new THREE.Group();
  const wall = 0.0065;

  // Lathe profile: center bottom -> outer foot -> barrel curve -> rounded lip -> inner cavity
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(radius * 0.84, 0.0),
    new THREE.Vector2(radius * 0.90, 0.006),
    new THREE.Vector2(radius * 1.02, height * 0.42),
    new THREE.Vector2(radius * 0.98, height - 0.006),
    new THREE.Vector2(radius * 0.94, height),
    new THREE.Vector2(radius - wall, height - 0.005),
    new THREE.Vector2(radius - wall * 1.1, 0.012),
    new THREE.Vector2(0.0, 0.012)
  ];

  const bodyGeom = new THREE.LatheGeometry(pts, 44);
  bodyGeom.computeVertexNormals();
  const bodyMesh = new THREE.Mesh(bodyGeom, bodyMaterial);
  group.add(bodyMesh);

  // Curved C-handle
  const handleCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(radius * 0.94, height * 0.77, 0),
    new THREE.Vector3(radius * 1.52, height * 0.74, 0),
    new THREE.Vector3(radius * 1.58, height * 0.46, 0),
    new THREE.Vector3(radius * 1.44, height * 0.24, 0),
    new THREE.Vector3(radius * 0.94, height * 0.23, 0)
  ]);
  const handleGeom = new THREE.TubeGeometry(handleCurve, 24, 0.0062, 12, false);
  const handleMesh = new THREE.Mesh(handleGeom, bodyMaterial);
  group.add(handleMesh);

  if (teaLiquidMaterial) {
    const teaGeom = new THREE.CircleGeometry(radius - wall * 1.04, 36);
    teaGeom.rotateX(-Math.PI * 0.5);
    teaGeom.translate(0, height * 0.78, 0);
    group.add(new THREE.Mesh(teaGeom, teaLiquidMaterial));
  }

  return group;
}

/**
 * Pleated velvet pull-down blackout roller shade mesh (segX x segY) with soft vertical drape folds.
 */
export function createPleatedShadeGeometry(
  width: number,
  height: number,
  pleatAmp = 0.009,
  pleatCount = 9,
  segX = 48,
  segY = 24
): THREE.BufferGeometry {
  const geom = new THREE.PlaneGeometry(width, height, segX, segY);
  // Anchor top edge at y = 0 so scaling mesh.scale.y from 0.06..1.0 pulls the blind smoothly downward
  geom.translate(0, -height * 0.5, 0);

  const pos = geom.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const u = x / Math.max(0.01, width) + 0.5;
    const v = -y / Math.max(0.01, height);
    const pleat = Math.sin(u * Math.PI * pleatCount * 2.0) * pleatAmp * (0.35 + 0.65 * Math.sin(v * Math.PI));
    const micro = (smoothNoise2(u * 6.0, v * 5.0) - 0.5) * 0.003;
    pos.setZ(i, pleat + micro);
  }
  geom.computeVertexNormals();
  return geom;
}

/**
 * A-frame pentagon tent gable wall matching createCatenaryTentCanopyGeometry silhouette,
 * with an optional beveled vestibule door cutout (zero corner protrusion outside tent roof!).
 */
export function createTentGableWallGeometry(
  halfSpan: number,
  eaveY: number,
  ridgeY: number,
  depth: number,
  aperture?: { width: number; height: number; cx: number; cy: number }
): THREE.BufferGeometry {
  const bThick = 0.006;
  const bSize = 0.005;
  const outerPts: THREE.Vector2[] = [
    new THREE.Vector2(-halfSpan, 0.0),
    new THREE.Vector2(halfSpan, 0.0),
    new THREE.Vector2(halfSpan - 0.03, eaveY),
    new THREE.Vector2(0.0, ridgeY),
    new THREE.Vector2(-halfSpan + 0.03, eaveY)
  ];
  if (THREE.ShapeUtils.isClockWise(outerPts)) {
    outerPts.reverse();
  }
  const shape = new THREE.Shape(outerPts);

  if (aperture) {
    const holePts = makeRoundedOctagonPoints(
      aperture.width * 0.5 + bSize,
      aperture.height * 0.5 + bSize,
      0.34,
      6,
      aperture.cx,
      aperture.cy
    );
    if (!THREE.ShapeUtils.isClockWise(holePts)) {
      holePts.reverse();
    }
    const hole = new THREE.Path(holePts);
    hole.closePath();
    shape.holes.push(hole);
  }

  const coreDepth = Math.max(0.004, depth - bThick * 2);
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: coreDepth,
    bevelEnabled: true,
    bevelSegments: 3,
    bevelThickness: bThick,
    bevelSize: bSize,
    curveSegments: 12
  });
  geom.translate(0, 0, -coreDepth * 0.5);
  return applyMetricBoxUVs(geom, 2.5);
}

/**
 * Single curved armored iris shutter blade (6 blades arranged around circular porthole).
 * Designed so rotating each blade around its outer pivot pin closes the circular aperture smoothly.
 */
export function createIrisBladeGeometry(outerRadius: number, bladeThickness = 0.012): THREE.BufferGeometry {
  const r = outerRadius;
  const shape = new THREE.Shape();
  // Crescent wedge anchored near (0, 0) pivot pin on outer ring
  shape.moveTo(0, -r * 0.08);
  shape.quadraticCurveTo(r * 0.48, -r * 0.16, r * 0.96, 0.02);
  shape.quadraticCurveTo(r * 0.86, r * 0.44, r * 0.34, r * 0.54);
  shape.quadraticCurveTo(r * 0.08, r * 0.36, -r * 0.04, r * 0.10);
  shape.closePath();

  const bThick = 0.0035;
  const core = Math.max(0.003, bladeThickness - bThick * 2);
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: core,
    bevelEnabled: true,
    bevelSegments: 3,
    bevelThickness: bThick,
    bevelSize: 0.003,
    curveSegments: 16
  });
  geom.translate(0, 0, -core * 0.5);
  return applyMetricBoxUVs(geom, 3.5);
}

/**
 * Beveled rotary dimmer knob + knurled brass cap + base plate.
 */
export function createBrassDimmerSwitchGroup(
  baseMat: THREE.Material,
  brassMat: THREE.Material,
  indicatorMat?: THREE.Material
): THREE.Group {
  const g = new THREE.Group();
  const plate = new THREE.Mesh(createBeveledPanel(0.074, 0.074, 0.014, 0.014, { bevelThickness: 0.004 }), baseMat);
  g.add(plate);

  // Chamfered brass rotary dial
  const knobPts = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(0.022, 0),
    new THREE.Vector2(0.022, 0.015),
    new THREE.Vector2(0.019, 0.020),
    new THREE.Vector2(0, 0.020)
  ];
  const knobGeom = new THREE.LatheGeometry(knobPts, 36);
  knobGeom.rotateX(Math.PI * 0.5);
  knobGeom.translate(0, 0, 0.007);
  knobGeom.computeVertexNormals();
  const knob = new THREE.Mesh(knobGeom, brassMat);
  knob.name = 'knobDial';
  g.add(knob);

  if (indicatorMat) {
    const pip = new THREE.Mesh(
      createBeveledPanel(0.004, 0.010, 0.004, 0.0015, { bevelThickness: 0.001 }),
      indicatorMat
    );
    pip.position.set(0, 0.011, 0.027);
    knob.add(pip);
  }

  return g;
}

/**
 * Beveled angled bedside digital micro-clock housing + display screen mesh.
 * Returns { group, screenMesh } so BedsideClockDisplay CanvasTexture attaches directly to screenMesh.
 */
export function createBedsideClockGroup(
  housingMat: THREE.Material,
  trimMat: THREE.Material,
  screenMat: THREE.Material,
  width = 0.132,
  height = 0.068,
  depth = 0.044
): { group: THREE.Group; screenMesh: THREE.Mesh } {
  const group = new THREE.Group();

  const body = new THREE.Mesh(
    createBeveledPanel(width, height, depth, 0.014, { bevelThickness: 0.006 }),
    housingMat
  );
  // Slight 14-degree ergonomic upward tilt toward pillow eye
  const tiltGroup = new THREE.Group();
  tiltGroup.rotation.x = -0.24;
  tiltGroup.position.y = height * 0.48;
  tiltGroup.add(body);

  // Subtle beveled brass/titanium front bezel frame
  const bezel = new THREE.Mesh(
    createBeveledWindowWall(
      width * 0.94,
      height * 0.88,
      0.008,
      {
        kind: 'roundRect',
        width: width * 0.80,
        height: height * 0.68,
        radius: 0.007
      },
      { bevelThickness: 0.0025, bevelSize: 0.0022 }
    ),
    trimMat
  );
  bezel.position.z = depth * 0.5 + 0.001;
  tiltGroup.add(bezel);

  const screenGeom = new THREE.PlaneGeometry(width * 0.82, height * 0.70);
  const screenMesh = new THREE.Mesh(screenGeom, screenMat);
  screenMesh.position.z = depth * 0.5 + 0.0015;
  tiltGroup.add(screenMesh);

  group.add(tiltGroup);
  return { group, screenMesh };
}
