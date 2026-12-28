/**
 * abyssCapsule.ts
 * Pod 1: Abyssal Pressure Capsule (深海潜眠舱) — V5 High-Craft GPU-Batched Edition
 *
 * Architectural & Craft Highlights:
 *   - Cylindrical satin gunmetal-titanium pressure hull with 4 chamfered structural ribs,
 *     4 longitudinal hull stringers, toroidal forward bulkhead fillet, and quilted slate acoustic liner.
 *   - Stepped 14cm titanium viewport flange + upper periscope visor hood + elastomer inner gasket,
 *     framed by InstancedMesh 3D hex brass bolts & hull rivets (36 instances) + clamp lugs & overhead louvres (22 instances).
 *   - Curved twin brass hydraulic elbow manifold with wall bracket clamps, manifold block, and spoked handwheel.
 *   - Overhead curved brass grab-rail, ceiling cable conduit, perforated acoustic baffle grille,
 *     curved berth safety rail, and recessed hull logbook cubby.
 *   - Crisp 512x256 CanvasTexture decal atlas: 1200m / 12.1 MPa luminous depth gauge dial (with
 *     properly recessed housing + animated brass needle) + etched brass "NAUTILUS IV · 1200M" nameplate.
 *   - 6-blade single-draw InstancedMesh armored iris shutter, 1950K brass-caged bulkhead sconce +
 *     balanced-tier warm lamp halo, 1900K bedside digital clock, 4 collision-checked camera presets,
 *     <= 16 draw calls, and <= 28k triangles in balanced mode.
 */

import * as THREE from 'three';
import type { GpuQualityTier, RoomPropsState, RoomSwitchKey, VisualControlState } from '../../../types';
import {
  POD_SCRATCH,
  applyMetricBoxUVs,
  buildInstancedDetail,
  createBeveledPanel,
  createBeveledWindowWall,
  createChamferedTubeElbowGeometry,
  createIrisBladeGeometry,
  createKnurledKnobGeometry,
  createPlushPillowGeometry,
  createQuiltedDuvetGeometry,
  getSoftDetailSegments,
  mergeStaticByMaterial,
  type InstanceTransform,
  type StaticMeshPart
} from '../PodGeometryKit';
import {
  BedsideClockDisplay,
  applyDirectEyeSafeHook,
  createPodGIUniforms,
  createWarmLampHalo,
  disposePodObject3D,
  makeBrassMaterial,
  makeFabricMaterial,
  makeKnurledBrassMaterial,
  makeLeatherMaterial,
  makePerforatedMetalMaterial,
  makeTitaniumMaterial,
  setPodOccluders,
  type InteractiveHotspot,
  type PodCameraPreset,
  type PodFeedbackLight,
  type PodHandle,
  type PodPbrTextureLibrary
} from '../PodMaterialsAndGI';
import {
  createPortalUniforms,
  createWindowPortalMaterial,
  evaluatePortalLightFeedback
} from '../WindowPortalShaders';

const LP_PANEL = { bevelSegments: 1, curveSegments: 3 } as const;

function invertGeometryInward(geom: THREE.BufferGeometry): THREE.BufferGeometry {
  const index = geom.getIndex();
  if (index) {
    const arr = index.array as Uint16Array | Uint32Array;
    for (let i = 0; i + 2 < arr.length; i += 3) {
      const tmp = arr[i + 1]!;
      arr[i + 1] = arr[i + 2]!;
      arr[i + 2] = tmp;
    }
    index.needsUpdate = true;
  }
  geom.computeVertexNormals();
  return geom;
}

/**
 * Crisp 1-segment chamfered circular ring (hull ribs, flanges, gauge bezels) at ~1/6th the triangles.
 */
function makeChamferCircularRing(
  outerR: number,
  innerR: number,
  depth: number,
  segs = 36,
  bevelThick = 0.008
): THREE.BufferGeometry {
  const bT = Math.min(bevelThick, depth * 0.28);
  const bS = bT * 0.85;
  const core = Math.max(0.003, depth - bT * 2);

  const outer = new THREE.Shape();
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const x = Math.cos(a) * (outerR - bS);
    const y = Math.sin(a) * (outerR - bS);
    if (i === 0) outer.moveTo(x, y);
    else outer.lineTo(x, y);
  }
  const hole = new THREE.Path();
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const x = Math.cos(-a) * (innerR + bS);
    const y = Math.sin(-a) * (innerR + bS);
    if (i === 0) hole.moveTo(x, y);
    else hole.lineTo(x, y);
  }
  outer.holes.push(hole);

  const geom = new THREE.ExtrudeGeometry(outer, {
    depth: core,
    bevelEnabled: true,
    bevelSegments: 1,
    bevelThickness: bT,
    bevelSize: bS,
    curveSegments: 1
  });
  geom.translate(0, 0, -core * 0.5);
  return applyMetricBoxUVs(geom, 2.6);
}

/**
 * Low-poly 1-segment chamfered hex bolt/rivet (~44 tris vs 92 tris) for InstancedMesh batching.
 */
function makeLowPolyHexBolt(radius = 0.0155, height = 0.016): THREE.BufferGeometry {
  const bT = 0.0026;
  const bS = 0.0022;
  const rCore = Math.max(0.004, radius - bS);
  const shape = new THREE.Shape();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    const x = Math.cos(a) * rCore;
    const y = Math.sin(a) * rCore;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  const core = Math.max(0.003, height - bT * 2);
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: core,
    bevelEnabled: true,
    bevelSegments: 1,
    bevelThickness: bT,
    bevelSize: bS,
    curveSegments: 1
  });
  geom.translate(0, 0, -core * 0.5);
  return applyMetricBoxUVs(geom, 8.0);
}

/**
 * Low-poly chamfered blade for clamp lugs & overhead ventilation louvres (~44 tris vs 620 tris!).
 */
function makeLowPolyChamferBlade(
  width = 0.16,
  height = 0.016,
  thickness = 0.005,
  tiltRad = 0.36
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const hw = width * 0.5 - 0.0012;
  const hh = height * 0.5 - 0.0012;
  shape.moveTo(-hw, -hh);
  shape.lineTo(hw, -hh);
  shape.lineTo(hw, hh);
  shape.lineTo(-hw, hh);
  shape.closePath();
  const core = Math.max(0.002, thickness - 0.002);
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: core,
    bevelEnabled: true,
    bevelSegments: 1,
    bevelThickness: 0.001,
    bevelSize: 0.001,
    curveSegments: 1
  });
  geom.translate(0, 0, -core * 0.5);
  if (Math.abs(tiltRad) > 1e-4) geom.rotateX(tiltRad);
  return applyMetricBoxUVs(geom, 4.0);
}

function createAbyssDecalAtlas(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#070f13';
    ctx.fillRect(0, 0, 512, 256);

    // --- Left half (0..256, 0..256): Precision 1200m / 12.1 MPa Depth & Current Gauge Dial ---
    const cx = 128;
    const cy = 128;
    const dialGrad = ctx.createRadialGradient(cx, cy, 12, cx, cy, 122);
    dialGrad.addColorStop(0, '#0e1d24');
    dialGrad.addColorStop(0.75, '#09141a');
    dialGrad.addColorStop(1, '#040a0d');
    ctx.fillStyle = dialGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, 124, 0, Math.PI * 2);
    ctx.fill();

    // Outer & inner technical rings
    ctx.strokeStyle = 'rgba(92, 188, 198, 0.55)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, 112, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(232, 152, 66, 0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 82, Math.PI * 0.78, Math.PI * 2.22);
    ctx.stroke();

    // High-contrast radial ticks (24 ticks across 260 deg sweep)
    for (let t = 0; t <= 24; t++) {
      const a = Math.PI * 0.78 + (t / 24) * Math.PI * 1.44;
      const major = t % 6 === 0;
      const mid = t % 3 === 0 && !major;
      const r0 = major ? 84 : mid ? 92 : 99;
      const r1 = 109;
      ctx.strokeStyle = major
        ? '#f5a952'
        : mid
          ? 'rgba(238, 178, 108, 0.80)'
          : 'rgba(110, 198, 206, 0.58)';
      ctx.lineWidth = major ? 4.5 : mid ? 2.6 : 1.6;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.stroke();
    }

    // Crisp dial scale numerals (clean upper/side arc spacing — zero overlap with bottom readout!)
    const scaleMarks: Array<[number, string]> = [
      [0, '0'],
      [6, '400'],
      [12, '800'],
      [18, '1200'],
      [24, '16']
    ];
    ctx.fillStyle = '#e4b882';
    ctx.font = '700 13px ui-monospace, "SF Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const [idx, label] of scaleMarks) {
      const a = Math.PI * 0.78 + (idx / 24) * Math.PI * 1.44;
      ctx.fillText(label, cx + Math.cos(a) * 68, cy + Math.sin(a) * 68);
    }

    // Primary readout block centered cleanly in lower dial aperture
    ctx.fillStyle = '#f8b25c';
    ctx.font = '700 22px ui-monospace, "SF Mono", Consolas, monospace';
    ctx.fillText('1200m', cx, 166);
    ctx.fillStyle = '#7cd2dc';
    ctx.font = '600 12px ui-monospace, "SF Mono", Consolas, monospace';
    ctx.fillText('12.1 MPa', cx, 189);

    // Subtle brass center hub glow ring
    ctx.strokeStyle = 'rgba(242, 168, 86, 0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 12, 0, Math.PI * 2);
    ctx.stroke();

    // --- Right half (256..512, 0..256): Etched Naval Brass Hull Nameplate ---
    const px = 270;
    const py = 58;
    const pw = 228;
    const ph = 140;
    const plateGrad = ctx.createLinearGradient(px, py, px + pw, py + ph);
    plateGrad.addColorStop(0, '#3a2b1a');
    plateGrad.addColorStop(0.5, '#4b3721');
    plateGrad.addColorStop(1, '#2b1f13');
    ctx.fillStyle = plateGrad;
    ctx.fillRect(px, py, pw, ph);

    ctx.strokeStyle = '#c49352';
    ctx.lineWidth = 4;
    ctx.strokeRect(px + 6, py + 6, pw - 12, ph - 12);
    ctx.strokeStyle = 'rgba(218, 166, 98, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(px + 13, py + 13, pw - 26, ph - 26);

    ctx.fillStyle = '#d4a15c';
    for (const rx of [px + 20, px + pw - 20]) {
      for (const ry of [py + 20, py + ph - 20]) {
        ctx.beginPath();
        ctx.arc(rx, ry, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.fillStyle = '#f0be7a';
    ctx.font = '700 22px ui-monospace, "SF Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('NAUTILUS · IV', px + pw * 0.5, py + 52);

    ctx.fillStyle = '#c89b62';
    ctx.font = '600 13px ui-monospace, "SF Mono", Consolas, monospace';
    ctx.fillText('PRESSURE HULL · TI-6AL-4V', px + pw * 0.5, py + 84);

    ctx.fillStyle = '#7ac6cf';
    ctx.font = '600 13px ui-monospace, "SF Mono", Consolas, monospace';
    ctx.fillText('TEST DEPTH 1200M · 12.1 MPa', px + pw * 0.5, py + 112);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function remapUVRect(
  geom: THREE.BufferGeometry,
  uMin: number,
  uMax: number,
  vMin: number,
  vMax: number
): THREE.BufferGeometry {
  const uv = geom.getAttribute('uv');
  if (!uv) return geom;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    uv.setXY(i, uMin + u * (uMax - uMin), vMin + v * (vMax - vMin));
  }
  uv.needsUpdate = true;
  return geom;
}

export function buildAbyssCapsulePod(texLib: PodPbrTextureLibrary): PodHandle {
  const group = new THREE.Group();
  group.name = 'pod-abyss-capsule';

  const segs = getSoftDetailSegments('balanced');
  const gi = createPodGIUniforms(1);
  const lampPos = new THREE.Vector3(-0.62, 0.92, -0.44);
  const winPos = new THREE.Vector3(0.20, 0.80, -1.12);

  gi.uGiLampPos.value.copy(lampPos);
  gi.uGiLampColor.value.setRGB(1.0, 0.55, 0.19); // 1950K naval amber
  gi.uGiWindowPos.value.copy(winPos);
  gi.uGiWindowNormal.value.set(0, 0, 1);
  gi.uGiNightFloor.value.setRGB(0.22, 0.35, 0.40);
  gi.uGiRoomCenter.value.set(-0.04, 0.78, -0.28);
  gi.uGiRoomHalf.value.set(1.08, 0.84, 1.32);

  setPodOccluders(gi, [
    [-0.32, 0.44, 0.36, 0.24],
    [-0.18, 0.38, -0.22, 0.30],
    [-0.58, 0.58, -0.58, 0.14],
    [-0.64, 0.90, -0.44, 0.11],
    [0.20, 0.80, -1.08, 0.18],
    [-0.62, 0.40, -0.88, 0.24]
  ]);

  // Zero-Clone Shared PBR Materials
  const hullTiMat = makeTitaniumMaterial(texLib, gi, {
    key: 'abyss-hull',
    color: 0x354854,
    roughness: 0.44,
    metalness: 0.46,
    repeat: 4.5
  });
  const flangeTiMat = makeTitaniumMaterial(texLib, gi, {
    key: 'abyss-flange',
    color: 0x4c616e,
    roughness: 0.35,
    metalness: 0.58,
    repeat: 3.5
  });
  const perfTiMat = makePerforatedMetalMaterial(texLib, gi, {
    key: 'abyss-perf',
    color: 0x2c3b44,
    roughness: 0.46,
    metalness: 0.52,
    repeat: 7.0
  });
  const acousticPadMat = makeLeatherMaterial(texLib, gi, {
    key: 'abyss-acoustic',
    color: 0x1e2c33,
    roughness: 0.89,
    repeat: 6.0,
    sheenBoost: 0.68
  });
  const beddingMat = makeFabricMaterial(texLib, gi, {
    key: 'abyss-bedding',
    color: 0x354047,
    sheenColor: 0xb69272,
    roughness: 0.86,
    repeat: 7.5
  });
  const brassMat = makeBrassMaterial(texLib, gi, {
    key: 'abyss-brass',
    color: 0xcf9b52,
    roughness: 0.28
  });
  const knurledBrassMat = makeKnurledBrassMaterial(texLib, gi, {
    key: 'abyss-knurl',
    color: 0xd4a056,
    roughness: 0.28,
    repeat: 3.5
  });
  const leverBrassMat = makeKnurledBrassMaterial(texLib, gi, {
    key: 'abyss-lever',
    color: 0xd6a258,
    roughness: 0.28,
    repeat: 3.0
  });

  const bulbGlowMat = applyDirectEyeSafeHook(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.45, 0.78, 0.28),
      toneMapped: false
    }),
    texLib.directUniforms
  );
  const depthLedMat = applyDirectEyeSafeHook(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.22, 0.66, 0.22),
      toneMapped: false
    }),
    texLib.directUniforms
  );
  const needleMat = applyDirectEyeSafeHook(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.38, 0.76, 0.26),
      toneMapped: false
    }),
    texLib.directUniforms
  );

  // =========================================================================
  // 1. Static Merged Architecture & Craft Props (6 static merged draw calls)
  // =========================================================================
  const staticParts: StaticMeshPart[] = [];
  const R_GLASS = 0.37;

  // 1A. Cylindrical Submarine Pressure Hull Acoustic Shell (inward-wound!)
  const shellGeom = invertGeometryInward(new THREE.CylinderGeometry(1.16, 1.16, 2.72, 36, 1, true));
  shellGeom.rotateX(Math.PI * 0.5);
  staticParts.push({
    geometry: shellGeom,
    material: acousticPadMat,
    position: [0.0, 0.82, -0.14]
  });

  // 1B. 4 Chamfered Circular Structural Hull Ribs + Toroidal Bulkhead Fillet + 4 Longitudinal Stringers
  const ribGeom = makeChamferCircularRing(1.15, 1.00, 0.088, 36, 0.009);
  for (const rz of [0.35, -0.15, -0.62, -1.03]) {
    staticParts.push({
      geometry: ribGeom,
      material: hullTiMat,
      position: [0.0, 0.82, rz]
    });
  }

  staticParts.push({
    geometry: new THREE.TorusGeometry(1.04, 0.072, 8, 32),
    material: hullTiMat,
    position: [0.0, 0.82, winPos.z + 0.055]
  });

  const stringerGeom = createBeveledPanel(0.056, 0.056, 2.18, 0.010, {
    bevelThickness: 0.005,
    ...LP_PANEL
  });
  const stringerAngles = [0.68, 2.46, -0.32, 3.46];
  for (const ang of stringerAngles) {
    staticParts.push({
      geometry: stringerGeom,
      material: hullTiMat,
      position: [Math.cos(ang) * 1.07, 0.82 + Math.sin(ang) * 1.05, -0.06],
      rotation: [0, 0, ang]
    });
  }

  // Forward & Rear Pressure Bulkheads (clean 1-bevel cutout -> < 1k tris!)
  staticParts.push({
    geometry: createBeveledWindowWall(
      2.62,
      2.62,
      0.08,
      { kind: 'circle', radius: R_GLASS + 0.02, cx: winPos.x, cy: winPos.y, segments: 56 },
      { bevelThickness: 0.010, bevelSize: 0.009, bevelSegments: 1, curveSegments: 4, wallCenterY: 0.82 }
    ),
    material: hullTiMat,
    position: [0, 0, winPos.z + 0.02]
  });
  staticParts.push({
    geometry: createBeveledPanel(2.35, 2.25, 0.06, 0.04, LP_PANEL),
    material: hullTiMat,
    position: [0, 0.82, 1.18]
  });

  // 1C. 14cm Stepped Recessed Titanium Viewport Flange + Elastomer Inner Gasket + Periscope Visor Hood
  staticParts.push({
    geometry: makeChamferCircularRing(0.505, R_GLASS + 0.024, 0.14, 56, 0.011),
    material: flangeTiMat,
    position: [winPos.x, winPos.y, winPos.z + 0.042]
  });
  staticParts.push({
    geometry: makeChamferCircularRing(R_GLASS + 0.032, R_GLASS + 0.002, 0.095, 56, 0.007),
    material: flangeTiMat,
    position: [winPos.x, winPos.y, winPos.z + 0.016]
  });
  staticParts.push({
    geometry: new THREE.TorusGeometry(R_GLASS + 0.004, 0.013, 8, 40),
    material: acousticPadMat,
    position: [winPos.x, winPos.y, winPos.z + 0.004]
  });
  const visorGeom = new THREE.TorusGeometry(0.498, 0.030, 8, 24, Math.PI * 0.82);
  staticParts.push({
    geometry: visorGeom,
    material: flangeTiMat,
    position: [winPos.x, winPos.y, winPos.z + 0.118],
    rotation: [0, 0, Math.PI * 0.09],
    scale: [1, 1, 1.55]
  });

  // 1D. Overhead Perforated Acoustic Baffle Grille + Curved Brass Grab-Rail + Ceiling Conduit
  staticParts.push({
    geometry: createBeveledPanel(0.54, 0.030, 0.78, 0.020, { bevelThickness: 0.005, ...LP_PANEL }),
    material: flangeTiMat,
    position: [0.02, 1.81, -0.38]
  });
  staticParts.push({
    geometry: createBeveledPanel(0.46, 0.014, 0.70, 0.012, { bevelThickness: 0.003, ...LP_PANEL }),
    material: perfTiMat,
    position: [0.02, 1.792, -0.38]
  });
  staticParts.push({
    geometry: createChamferedTubeElbowGeometry(
      [
        new THREE.Vector3(-0.34, 1.78, 0.24),
        new THREE.Vector3(-0.34, 1.66, 0.18),
        new THREE.Vector3(-0.34, 1.66, -0.82),
        new THREE.Vector3(-0.34, 1.78, -0.88)
      ],
      0.011,
      16,
      7
    ),
    material: brassMat
  });
  staticParts.push({
    geometry: createChamferedTubeElbowGeometry(
      [
        new THREE.Vector3(0.44, 1.72, 0.20),
        new THREE.Vector3(0.44, 1.69, -0.40),
        new THREE.Vector3(0.44, 1.72, -0.96)
      ],
      0.0085,
      12,
      6
    ),
    material: brassMat
  });

  // 1E. Right-Side Twin Curved Brass Hydraulic Elbow Manifold + Bracket Clamps + Spoked Valve Handwheel
  staticParts.push({
    geometry: createChamferedTubeElbowGeometry(
      [
        new THREE.Vector3(0.73, 0.24, -0.97),
        new THREE.Vector3(0.73, 1.18, -0.97),
        new THREE.Vector3(0.68, 1.44, -0.97),
        new THREE.Vector3(0.52, 1.64, -0.97)
      ],
      0.0125,
      16,
      8
    ),
    material: brassMat
  });
  staticParts.push({
    geometry: createChamferedTubeElbowGeometry(
      [
        new THREE.Vector3(0.79, 0.24, -0.97),
        new THREE.Vector3(0.79, 1.14, -0.97),
        new THREE.Vector3(0.74, 1.38, -0.97),
        new THREE.Vector3(0.59, 1.59, -0.97)
      ],
      0.011,
      16,
      8
    ),
    material: brassMat
  });
  const pipeClampGeom = createBeveledPanel(0.115, 0.022, 0.042, 0.006, { bevelThickness: 0.003, ...LP_PANEL });
  for (const cy of [0.46, 0.72, 0.98, 1.22]) {
    staticParts.push({
      geometry: pipeClampGeom,
      material: hullTiMat,
      position: [0.76, cy, -0.99]
    });
  }
  staticParts.push({
    geometry: createBeveledPanel(0.068, 0.082, 0.056, 0.010, { bevelThickness: 0.004, ...LP_PANEL }),
    material: flangeTiMat,
    position: [0.75, 0.72, -0.96]
  });
  const wheelCenter: [number, number, number] = [0.72, 0.72, -0.91];
  const wheelRot: [number, number, number] = [0, -0.52, 0];
  staticParts.push({
    geometry: new THREE.TorusGeometry(0.040, 0.0065, 8, 20),
    material: brassMat,
    position: wheelCenter,
    rotation: wheelRot
  });
  const hubStem = new THREE.CylinderGeometry(0.010, 0.012, 0.045, 10);
  hubStem.rotateX(Math.PI * 0.5);
  staticParts.push({
    geometry: hubStem,
    material: brassMat,
    position: [0.735, 0.72, -0.935],
    rotation: wheelRot
  });
  const spokeGeom = new THREE.CylinderGeometry(0.0035, 0.0035, 0.078, 6);
  for (const sa of [0, Math.PI * 0.5]) {
    const s = spokeGeom.clone();
    s.rotateZ(sa);
    staticParts.push({
      geometry: s,
      material: brassMat,
      position: wheelCenter,
      rotation: wheelRot
    });
  }
  spokeGeom.dispose();

  // 1F. Bunk Platform, Berth Brass Safety Rail, Recessed Wall Logbook Cubby & Soft Furnishings
  staticParts.push({
    geometry: createBeveledPanel(1.24, 2.05, 0.16, 0.022, { bevelThickness: 0.010, ...LP_PANEL }),
    material: hullTiMat,
    position: [-0.22, 0.28, -0.10],
    rotation: [Math.PI * 0.5, 0, 0]
  });
  staticParts.push({
    geometry: createBeveledPanel(1.16, 1.96, 0.13, 0.036, { bevelThickness: 0.012, ...LP_PANEL }),
    material: acousticPadMat,
    position: [-0.22, 0.39, -0.10],
    rotation: [Math.PI * 0.5, 0, 0]
  });
  staticParts.push({
    geometry: createChamferedTubeElbowGeometry(
      [
        new THREE.Vector3(0.39, 0.34, 0.20),
        new THREE.Vector3(0.39, 0.49, 0.15),
        new THREE.Vector3(0.39, 0.49, -0.74),
        new THREE.Vector3(0.39, 0.34, -0.80)
      ],
      0.009,
      14,
      8
    ),
    material: brassMat
  });

  // Recessed hull logbook cubby on left bunk wall + leather-bound ship's logbook
  staticParts.push({
    geometry: createBeveledWindowWall(
      0.34,
      0.19,
      0.036,
      { kind: 'roundRect', width: 0.26, height: 0.12, radius: 0.018 },
      { bevelThickness: 0.005, bevelSize: 0.004, bevelSegments: 1, curveSegments: 4 }
    ),
    material: flangeTiMat,
    position: [-0.88, 0.67, -0.02],
    rotation: [0, Math.PI * 0.5, 0]
  });
  staticParts.push({
    geometry: createBeveledPanel(0.18, 0.026, 0.12, 0.005, { bevelThickness: 0.003, ...LP_PANEL }),
    material: acousticPadMat,
    position: [-0.86, 0.625, -0.02],
    rotation: [0, Math.PI * 0.5 + 0.14, 0]
  });

  // Wrinkled velvet duvet, plush side-sleeper pillow, and left hull bolster
  staticParts.push({
    geometry: createQuiltedDuvetGeometry(1.18, 1.46, 0.125, 'baffle', segs.duvetSegs, segs.duvetSegs, 3.1),
    material: beddingMat,
    position: [-0.20, 0.455, -0.26]
  });
  staticParts.push({
    geometry: createPlushPillowGeometry(0.60, 0.38, 0.155, segs.pillowSegs, 1.9),
    material: beddingMat,
    position: [-0.32, 0.51, 0.38],
    rotation: [0, 0.22, 0]
  });
  staticParts.push({
    geometry: createPlushPillowGeometry(0.86, 0.22, 0.16, 22, 4.7),
    material: acousticPadMat,
    position: [-0.74, 0.53, -0.24],
    rotation: [0, Math.PI * 0.5, 0.24]
  });

  // 1G. Static Housings for Sconce, Dimmer Plate, Iris Lever Base, Console Shelf, Gauge, Nameplate, Clock
  const sconceRotY = 1.12;
  const sconceMat4 = new THREE.Matrix4().compose(
    lampPos,
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, sconceRotY, 0)),
    new THREE.Vector3(1, 1, 1)
  );
  const addSconceStatic = (geom: THREE.BufferGeometry, mat: THREE.Material, lx: number, ly: number, lz: number) => {
    const localM = new THREE.Matrix4().makeTranslation(lx, ly, lz);
    staticParts.push({
      geometry: geom,
      material: mat,
      matrix: new THREE.Matrix4().multiplyMatrices(sconceMat4, localM)
    });
  };
  addSconceStatic(createBeveledPanel(0.115, 0.21, 0.026, 0.032, { bevelThickness: 0.006, ...LP_PANEL }), hullTiMat, 0, 0, 0);
  const collarGeom = createBeveledPanel(0.082, 0.022, 0.072, 0.012, { bevelThickness: 0.004, ...LP_PANEL });
  addSconceStatic(collarGeom, brassMat, 0, 0.058, 0.032);
  addSconceStatic(collarGeom.clone(), brassMat, 0, -0.058, 0.032);
  const guardGeom = new THREE.CylinderGeometry(0.0034, 0.0034, 0.116, 6);
  for (const ang of [-0.62, 0, 0.62]) {
    addSconceStatic(guardGeom.clone(), brassMat, Math.sin(ang) * 0.033, 0, 0.034 + Math.cos(ang) * 0.031);
  }
  guardGeom.dispose();
  addSconceStatic(createBeveledPanel(0.076, 0.076, 0.015, 0.014, { bevelThickness: 0.004, ...LP_PANEL }), hullTiMat, 0, -0.148, 0.008);
  const knurlDialGeom = createKnurledKnobGeometry(0.022, 0.019, 14);
  knurlDialGeom.rotateX(Math.PI * 0.5);
  addSconceStatic(knurlDialGeom, brassMat, 0, -0.148, 0.020);

  const irisHandlePos = new THREE.Vector3(winPos.x - 0.44, winPos.y - 0.24, winPos.z + 0.125);
  staticParts.push({
    geometry: createBeveledPanel(0.058, 0.098, 0.022, 0.012, { bevelThickness: 0.005, ...LP_PANEL }),
    material: hullTiMat,
    position: irisHandlePos
  });

  staticParts.push({
    geometry: createBeveledPanel(0.25, 0.034, 0.46, 0.016, { bevelThickness: 0.006, ...LP_PANEL }),
    material: hullTiMat,
    position: [-0.62, 0.57, -0.58],
    rotation: [0, 0.20, 0]
  });
  staticParts.push({
    geometry: createBeveledPanel(0.14, 0.010, 0.16, 0.008, { bevelThickness: 0.002, ...LP_PANEL }),
    material: perfTiMat,
    position: [-0.64, 0.587, -0.71],
    rotation: [0, 0.20, 0]
  });

  // Analog Depth Gauge static housing + brass bezel + center cap (housing strictly behind dial face!)
  const gaugePos = new THREE.Vector3(-0.54, 0.78, -0.74);
  const gaugeRotY = 0.56;
  const gaugeMat4 = new THREE.Matrix4().compose(
    gaugePos,
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, gaugeRotY, 0)),
    new THREE.Vector3(1, 1, 1)
  );
  const addGaugeStatic = (geom: THREE.BufferGeometry, mat: THREE.Material, lz: number) => {
    staticParts.push({
      geometry: geom,
      material: mat,
      matrix: new THREE.Matrix4().multiplyMatrices(gaugeMat4, new THREE.Matrix4().makeTranslation(0, 0, lz))
    });
  };
  const gaugeHouseGeom = new THREE.CylinderGeometry(0.068, 0.072, 0.024, 28);
  gaugeHouseGeom.rotateX(Math.PI * 0.5);
  addGaugeStatic(gaugeHouseGeom, hullTiMat, -0.014);
  addGaugeStatic(makeChamferCircularRing(0.071, 0.053, 0.024, 32, 0.0055), brassMat, 0.002);
  const pivotCapGeom = new THREE.CylinderGeometry(0.0058, 0.0070, 0.0046, 12);
  pivotCapGeom.rotateX(Math.PI * 0.5);
  addGaugeStatic(pivotCapGeom, brassMat, 0.011);

  const nameplatePos = new THREE.Vector3(-0.32, 1.15, winPos.z + 0.064);
  staticParts.push({
    geometry: createBeveledPanel(0.205, 0.125, 0.014, 0.008, { bevelThickness: 0.003, ...LP_PANEL }),
    material: brassMat,
    position: nameplatePos
  });

  // Low-poly angled bedside digital micro-clock housing + bezel merged into staticParts
  const clockPos = new THREE.Vector3(-0.56, 0.588, -0.51);
  const clockRotY = 0.86;
  const clockW = 0.136;
  const clockH = 0.072;
  const clockD = 0.044;
  const clockDisplay = new BedsideClockDisplay(texLib.directUniforms);
  const clockTiltMat4 = new THREE.Matrix4().multiplyMatrices(
    new THREE.Matrix4().compose(
      clockPos,
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, clockRotY, 0)),
      new THREE.Vector3(1, 1, 1)
    ),
    new THREE.Matrix4().compose(
      new THREE.Vector3(0, clockH * 0.48, 0),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.24, 0, 0)),
      new THREE.Vector3(1, 1, 1)
    )
  );
  staticParts.push({
    geometry: createBeveledPanel(clockW, clockH, clockD, 0.014, { bevelThickness: 0.006, ...LP_PANEL }),
    material: flangeTiMat,
    matrix: clockTiltMat4.clone()
  });
  staticParts.push({
    geometry: createBeveledWindowWall(
      clockW * 0.94,
      clockH * 0.88,
      0.008,
      { kind: 'roundRect', width: clockW * 0.80, height: clockH * 0.68, radius: 0.007 },
      { bevelThickness: 0.0025, bevelSize: 0.0022, bevelSegments: 1, curveSegments: 4 }
    ),
    material: brassMat,
    matrix: new THREE.Matrix4().multiplyMatrices(clockTiltMat4, new THREE.Matrix4().makeTranslation(0, 0, clockD * 0.5 + 0.001))
  });

  const staticGroup = mergeStaticByMaterial(staticParts, { namePrefix: 'abyss-static' });
  group.add(staticGroup);

  // =========================================================================
  // 2. InstancedMesh Micro-Details (3 InstancedMeshes = 3 Draw Calls)
  // =========================================================================

  // 2A. 36 Brass Hex Bolts & Hull Rib Rivets (12 viewport hex bolts + 24 rib rivets)
  const boltTransforms: InstanceTransform[] = [];
  const R_BOLT_RING = 0.448;
  for (let i = 0; i < 12; i++) {
    const ang = -Math.PI * 0.5 + ((i + 0.5) / 12) * Math.PI * 2;
    boltTransforms.push({
      position: [
        winPos.x + Math.cos(ang) * R_BOLT_RING,
        winPos.y + Math.sin(ang) * R_BOLT_RING,
        winPos.z + 0.114
      ],
      rotation: [0, 0, ang * 0.7]
    });
  }
  const ribZList = [0.35, -0.15, -0.62, -1.03];
  const rivetAngles = [0.35, 1.05, 1.75, 2.45, -0.18, 3.32];
  for (const rz of ribZList) {
    for (const ang of rivetAngles) {
      boltTransforms.push({
        position: [Math.cos(ang) * 1.03, 0.82 + Math.sin(ang) * 1.01, rz + 0.044],
        rotation: [0, 0, ang],
        scale: [0.68, 0.68, 0.75]
      });
    }
  }
  const brassBoltInst = buildInstancedDetail(
    makeLowPolyHexBolt(0.0155, 0.016),
    knurledBrassMat,
    boltTransforms,
    { name: 'abyss-brass-bolts-rivets' }
  );
  group.add(brassBoltInst);

  // 2B. 22 Titanium Viewport Clamp Lugs (6) & Overhead Ventilation Louvres (16)
  const tiDetailTransforms: InstanceTransform[] = [];
  for (let i = 0; i < 6; i++) {
    const ang = (i / 6) * Math.PI * 2 + Math.PI / 6;
    tiDetailTransforms.push({
      position: [
        winPos.x + Math.cos(ang) * 0.506,
        winPos.y + Math.sin(ang) * 0.506,
        winPos.z + 0.088
      ],
      rotation: [0, 0, ang],
      scale: [0.28, 1.45, 2.2]
    });
  }
  for (let i = 0; i < 16; i++) {
    const lz = -0.68 + (i / 15) * 0.60;
    tiDetailTransforms.push({
      position: [0.02, 1.786, lz],
      rotation: [Math.PI * 0.5, 0, 0],
      scale: [2.6, 0.95, 1.0]
    });
  }
  const tiDetailInst = buildInstancedDetail(
    makeLowPolyChamferBlade(0.16, 0.016, 0.005, 0.36),
    flangeTiMat,
    tiDetailTransforms,
    { name: 'abyss-lugs-louvres' }
  );
  group.add(tiDetailInst);

  // 2C. 8 Warm 2000K Micro-LED Indicator Pips (index 0 = dimmer dial pip updated dynamically!)
  const pipTransforms: InstanceTransform[] = [
    { position: [lampPos.x, lampPos.y - 0.148, lampPos.z + 0.032], scale: [0.55, 0.55, 0.55] },
    { position: [winPos.x, winPos.y - R_BOLT_RING, winPos.z + 0.114], scale: [1.0, 1.0, 1.0] },
    { position: [0.75, 0.745, -0.928], scale: [0.72, 0.72, 0.72] },
    { position: [0.75, 0.695, -0.928], scale: [0.58, 0.58, 0.58] },
    { position: [-0.55, 0.588, -0.74], scale: [0.50, 0.50, 0.50] },
    { position: [-0.56, 0.588, -0.69], scale: [0.50, 0.50, 0.50] },
    { position: [-0.57, 0.588, -0.64], scale: [0.50, 0.50, 0.50] },
    { position: [irisHandlePos.x, irisHandlePos.y + 0.036, irisHandlePos.z + 0.014], scale: [0.60, 0.60, 0.60] }
  ];
  const amberPipInst = buildInstancedDetail(
    new THREE.SphereGeometry(0.0072, 6, 5),
    depthLedMat,
    pipTransforms,
    { name: 'abyss-amber-pips', frustumCulled: false }
  );
  group.add(amberPipInst);

  // =========================================================================
  // 3. Single-Draw Decal Atlas Mesh (1200m Gauge Dial + Etched Brass Nameplate)
  // =========================================================================
  const decalTex = createAbyssDecalAtlas();
  const decalMat = applyDirectEyeSafeHook(
    new THREE.MeshBasicMaterial({ map: decalTex, toneMapped: false }),
    texLib.directUniforms
  );
  const dialCircle = remapUVRect(new THREE.CircleGeometry(0.054, 32), 0.01, 0.49, 0.02, 0.98);
  const nameplateQuad = remapUVRect(new THREE.PlaneGeometry(0.186, 0.112), 0.525, 0.975, 0.22, 0.78);
  const decalAtlasGroup = mergeStaticByMaterial(
    [
      {
        geometry: dialCircle,
        material: decalMat,
        matrix: new THREE.Matrix4().multiplyMatrices(gaugeMat4, new THREE.Matrix4().makeTranslation(0, 0, 0.004))
      },
      {
        geometry: nameplateQuad,
        material: decalMat,
        position: [nameplatePos.x, nameplatePos.y, nameplatePos.z + 0.008]
      }
    ],
    { namePrefix: 'abyss-decals' }
  );
  group.add(decalAtlasGroup);

  // =========================================================================
  // 4. Dynamic Interactive Meshes, Single-Draw Iris InstancedMesh & Portal
  // =========================================================================

  // 4A. 1900K Bedside Clock Screen
  const clockHotspotGroup = new THREE.Group();
  clockHotspotGroup.name = 'abyss-clock-hotspot';
  const detachedClockScreen = new THREE.Mesh(
    new THREE.PlaneGeometry(clockW * 0.82, clockH * 0.70),
    clockDisplay.material
  );
  detachedClockScreen.applyMatrix4(
    new THREE.Matrix4().multiplyMatrices(clockTiltMat4, new THREE.Matrix4().makeTranslation(0, 0, clockD * 0.5 + 0.0018))
  );
  clockHotspotGroup.add(detachedClockScreen);
  group.add(clockHotspotGroup);

  // 4B. 1950K Bulkhead Sconce Bulb Core + Balanced Warm Lamp Halo
  const sconceHotspotGroup = new THREE.Group();
  sconceHotspotGroup.name = 'abyss-lamp-hotspot';
  sconceHotspotGroup.position.copy(lampPos);
  sconceHotspotGroup.rotation.y = sconceRotY;
  const sconceBulbMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.020, 0.098, 16), bulbGlowMat);
  sconceBulbMesh.position.set(0, 0, 0.034);
  sconceHotspotGroup.add(sconceBulbMesh);
  group.add(sconceHotspotGroup);

  const lampHalo = createWarmLampHalo(texLib, { color: 0xff9234, radius: 0.24, maxOpacity: 0.24 });
  lampHalo.mesh.position.set(lampPos.x + 0.05, lampPos.y, lampPos.z + 0.04);
  group.add(lampHalo.mesh);

  // 4C. 6-Blade Rotating Armored Iris Shutter (1 InstancedMesh = 0 DC open, 1 DC closed!)
  const irisBladeGeom = createIrisBladeGeometry(R_GLASS * 1.06, 0.012);
  const irisInst = new THREE.InstancedMesh(irisBladeGeom, flangeTiMat, 6);
  irisInst.name = 'abyss-iris-blades';
  irisInst.position.set(winPos.x, winPos.y, winPos.z + 0.012);
  irisInst.frustumCulled = false;
  irisInst.visible = false;
  group.add(irisInst);

  // Tactile Brass Iris Override Lever (curtain hotspot target)
  const irisHandleGroup = new THREE.Group();
  irisHandleGroup.name = 'abyss-curtain-hotspot';
  irisHandleGroup.position.copy(irisHandlePos);
  const handleLever = new THREE.Mesh(
    createBeveledPanel(0.026, 0.068, 0.026, 0.008, { bevelThickness: 0.004, ...LP_PANEL }),
    leverBrassMat
  );
  handleLever.position.z = 0.018;
  irisHandleGroup.add(handleLever);
  group.add(irisHandleGroup);

  // 4D. Tapered Luminous Depth Gauge Needle (weather hotspot target)
  const gaugeHotspotGroup = new THREE.Group();
  gaugeHotspotGroup.name = 'abyss-weather-hotspot';
  gaugeHotspotGroup.position.copy(gaugePos);
  gaugeHotspotGroup.rotation.y = gaugeRotY;
  const needlePivot = new THREE.Group();
  needlePivot.position.set(0, 0, 0.0085);
  const needleShape = new THREE.Shape();
  needleShape.moveTo(-0.0022, -0.010);
  needleShape.lineTo(0.0022, -0.010);
  needleShape.lineTo(0.0026, 0.0);
  needleShape.lineTo(0.0008, 0.041);
  needleShape.lineTo(-0.0008, 0.041);
  needleShape.lineTo(-0.0026, 0.0);
  needleShape.closePath();
  const needleGeom = new THREE.ExtrudeGeometry(needleShape, {
    depth: 0.0018,
    bevelEnabled: true,
    bevelThickness: 0.0004,
    bevelSize: 0.00035,
    bevelSegments: 1
  });
  needleGeom.translate(0, 0, -0.0009);
  const needleMesh = new THREE.Mesh(needleGeom, needleMat);
  needlePivot.add(needleMesh);
  gaugeHotspotGroup.add(needlePivot);
  group.add(gaugeHotspotGroup);

  // 4E. 3D Deep-Sea Window Portal Disc
  const portalUniforms = createPortalUniforms({
    origin: new THREE.Vector3(winPos.x, winPos.y, winPos.z - 0.02),
    right: new THREE.Vector3(1, 0, 0),
    up: new THREE.Vector3(0, 1, 0),
    forward: new THREE.Vector3(0, 0, -1),
    halfWidth: R_GLASS,
    halfHeight: R_GLASS,
    lampPos,
    isCircular: true,
    quality: 1.0,
    directUniforms: texLib.directUniforms
  });
  const portalMat = createWindowPortalMaterial('abyss', portalUniforms);
  const portalMesh = new THREE.Mesh(new THREE.CircleGeometry(R_GLASS + 0.012, 56), portalMat);
  portalMesh.position.set(winPos.x, winPos.y, winPos.z - 0.02);
  group.add(portalMesh);

  // =========================================================================
  // 5. Physical Local Lights (NO white AmbientLight! 2 PointLights; 1 on eco)
  // =========================================================================
  const lampLight = new THREE.PointLight(0xff923c, 0.92, 3.6, 1.65);
  lampLight.position.set(lampPos.x + 0.10, lampPos.y - 0.02, lampPos.z + 0.08);
  group.add(lampLight);

  const seaRimLight = new THREE.PointLight(0x2d9ba8, 0.62, 3.8, 1.45);
  seaRimLight.position.set(winPos.x, winPos.y + 0.06, winPos.z + 0.22);
  group.add(seaRimLight);

  // =========================================================================
  // 6. Camera Presets, Safe Interior Bounds & Enriched Interactive Hotspots
  // =========================================================================
  const defaultEye = new THREE.Vector3(-0.28, 0.74, 0.44);
  const defaultTarget = new THREE.Vector3(0.06, 0.72, -1.08);

  const presets: readonly PodCameraPreset[] = [
    {
      id: 'hero',
      label: '枕边全景',
      shortLabel: '全景',
      description: '22° 侧卧庇护主视角：前景枕被、铜笼暖灯与深海螺栓舷窗',
      eye: defaultEye.clone(),
      target: defaultTarget.clone(),
      fovLandscape: 44,
      fovPortrait: 54
    },
    {
      id: 'portal',
      label: '深海舷窗',
      shortLabel: '舷窗',
      description: '直视 12 螺栓钛法兰、装甲虹膜叶与深海发光水母气泡柱',
      eye: new THREE.Vector3(0.10, 0.80, -0.24),
      target: new THREE.Vector3(0.20, 0.80, -1.12),
      fovLandscape: 38,
      fovPortrait: 48
    },
    {
      id: 'craft',
      label: '仪台壁灯',
      shortLabel: '仪台',
      description: '器物工艺特写：1950K 铜笼壁灯、1200m 深度压力表与微钟',
      eye: new THREE.Vector3(0.16, 0.78, -0.02),
      target: new THREE.Vector3(-0.58, 0.74, -0.58),
      fovLandscape: 36,
      fovPortrait: 46
    },
    {
      id: 'canopy',
      label: '耐压穹顶',
      shortLabel: '穹顶',
      description: '仰卧观赏水下焦散网在弧形钛肋、桁条与黄铜线管上漫游',
      eye: new THREE.Vector3(-0.14, 0.62, 0.52),
      target: new THREE.Vector3(0.04, 1.38, -0.68),
      fovLandscape: 48,
      fovPortrait: 56
    }
  ];

  const cameraBounds = new THREE.Box3(
    new THREE.Vector3(-0.58, 0.48, -0.45),
    new THREE.Vector3(0.56, 1.38, 0.78)
  );

  const hotspots: InteractiveHotspot[] = [
    {
      key: 'lamp',
      mesh: sconceHotspotGroup,
      label: '潜舱壁灯调光',
      actionHint: '点击切换四档暖光',
      focusEye: new THREE.Vector3(0.14, 0.88, -0.06),
      focusTarget: lampPos.clone()
    },
    {
      key: 'curtain',
      mesh: irisHandleGroup,
      label: '虹膜防爆遮光门',
      actionHint: '上下拖拽或点击旋合遮光隔音',
      dragAxis: 'vertical',
      dragSign: 1,
      focusEye: new THREE.Vector3(0.04, 0.76, -0.20),
      focusTarget: new THREE.Vector3(winPos.x - 0.12, winPos.y - 0.08, winPos.z + 0.06)
    },
    {
      key: 'weather',
      mesh: gaugeHotspotGroup,
      label: '深海暗涌与海雪强度',
      actionHint: '点击切换深海暗涌档位',
      focusEye: new THREE.Vector3(0.10, 0.78, -0.18),
      focusTarget: gaugePos.clone()
    },
    {
      key: 'clock',
      mesh: clockHotspotGroup,
      label: '潜航微光钟模式',
      actionHint: '点击切换当前时间 / 倒计时 / 熄灭',
      focusEye: new THREE.Vector3(0.04, 0.72, -0.04),
      focusTarget: clockPos.clone()
    }
  ];

  const feedback: PodFeedbackLight = {
    windowBounceColor: new THREE.Color(0.05, 0.21, 0.24),
    windowBounceStrength: 1.0,
    causticStrength: 0.32,
    sweepPhase: 0,
    sweepStrength: 0,
    emberStrength: 0
  };

  let currentTier: GpuQualityTier = 'balanced';
  let lastIrisCurtain = -1;
  let lastDimmerLamp = -1;
  const _sconcePipLocal = new THREE.Vector3();

  const updateIrisMatrices = (curtain: number) => {
    const sweep = THREE.MathUtils.lerp(2.26, 0.56, curtain);
    const orbitR = R_GLASS * 0.96;
    for (let i = 0; i < 6; i++) {
      const baseAngle = (i / 6) * Math.PI * 2;
      POD_SCRATCH.vec3a.set(
        Math.cos(baseAngle) * orbitR,
        Math.sin(baseAngle) * orbitR,
        i * 0.0014
      );
      POD_SCRATCH.euler.set(0, 0, baseAngle + sweep);
      POD_SCRATCH.quat.setFromEuler(POD_SCRATCH.euler);
      POD_SCRATCH.vec3b.set(1, 1, 1);
      POD_SCRATCH.mat4.compose(POD_SCRATCH.vec3a, POD_SCRATCH.quat, POD_SCRATCH.vec3b);
      irisInst.setMatrixAt(i, POD_SCRATCH.mat4);
    }
    irisInst.instanceMatrix.needsUpdate = true;
  };

  const updateDimmerPipMatrix = (lampLvl: number) => {
    const dialAngle = (0.5 - lampLvl) * 2.4;
    _sconcePipLocal.set(Math.sin(dialAngle) * 0.013, -0.148 + Math.cos(dialAngle) * 0.013, 0.032);
    _sconcePipLocal.applyMatrix4(sconceMat4);
    POD_SCRATCH.quat.identity();
    POD_SCRATCH.vec3b.set(0.55, 0.55, 0.55);
    POD_SCRATCH.mat4.compose(_sconcePipLocal, POD_SCRATCH.quat, POD_SCRATCH.vec3b);
    amberPipInst.setMatrixAt(0, POD_SCRATCH.mat4);
    amberPipInst.instanceMatrix.needsUpdate = true;
  };

  const setQualityTier = (tier: GpuQualityTier) => {
    currentTier = tier;
    const qVal = tier === 'eco' ? 0 : tier === 'ultra' ? 2 : 1;
    gi.uGiQuality.value = qVal;
    portalUniforms.uQuality.value = qVal;
    seaRimLight.visible = tier !== 'eco';
    if (tier !== 'balanced') {
      lampHalo.mesh.visible = false;
    }
  };

  return {
    id: 'abyss',
    group,
    hotspots,
    defaultEye,
    defaultTarget,
    presets,
    cameraBounds,
    swayAmpRad: 0,
    setQualityTier,
    update: (
      timeSec: number,
      loopDur: number,
      state: VisualControlState,
      roomProps: RoomPropsState,
      _cameraWorldPos: THREE.Vector3,
      hoveredKey?: RoomSwitchKey | null
    ): PodFeedbackLight => {
      const safeDur = Math.max(loopDur, 0.001);
      const rawPhase = (timeSec / safeDur) % 1;
      const phase = rawPhase < 0 ? rawPhase + 1 : rawPhase;
      const theta = phase * Math.PI * 2;

      const lampLvl = Math.max(0, Math.min(1, roomProps.lampLevel));
      const curtain = Math.max(0, Math.min(1, roomProps.curtainClose));
      const weather = Math.max(0, Math.min(1, roomProps.weatherIntensity));

      evaluatePortalLightFeedback('abyss', timeSec, safeDur, weather, state.lowEnergy, feedback);

      const showIris = curtain > 0.02;
      irisInst.visible = showIris;
      if (showIris && Math.abs(curtain - lastIrisCurtain) > 0.001) {
        lastIrisCurtain = curtain;
        updateIrisMatrices(curtain);
      }
      handleLever.position.y = THREE.MathUtils.lerp(0.018, -0.018, curtain);

      const lampBreath = 0.96 + 0.04 * Math.cos(theta);
      const lampHoverBoost = hoveredKey === 'lamp' ? 0.16 : 0.0;
      lampLight.intensity = (0.78 * lampLvl + lampHoverBoost * 0.15) * lampBreath;
      bulbGlowMat.color.setRGB(
        (0.14 + 1.48 * lampLvl + lampHoverBoost) * lampBreath,
        (0.07 + 0.78 * lampLvl + lampHoverBoost * 0.55) * lampBreath,
        (0.02 + 0.25 * lampLvl + lampHoverBoost * 0.18) * lampBreath
      );
      if (currentTier === 'balanced') {
        lampHalo.setIntensity(Math.min(1, lampLvl * lampBreath + lampHoverBoost * 0.5));
      } else {
        lampHalo.mesh.visible = false;
      }
      if (Math.abs(lampLvl - lastDimmerLamp) > 0.002) {
        lastDimmerLamp = lampLvl;
        updateDimmerPipMatrix(lampLvl);
      }

      if (hoveredKey === 'curtain') {
        leverBrassMat.emissive.setRGB(0.28, 0.15, 0.04);
      } else {
        leverBrassMat.emissive.setRGB(0, 0, 0);
      }

      const weatherBoost = hoveredKey === 'weather' ? 0.35 : 0.0;
      needleMat.color.setRGB(1.32 + weatherBoost, 0.74 + weatherBoost * 0.55, 0.24 + weatherBoost * 0.18);
      needlePivot.rotation.z =
        THREE.MathUtils.lerp(Math.PI * 0.75, -Math.PI * 0.75, weather) +
        0.02 * Math.sin(theta * 2.0);

      if (hoveredKey === 'clock') {
        clockDisplay.material.color.setRGB(1.16, 1.12, 1.06);
      } else {
        clockDisplay.material.color.setRGB(1.0, 1.0, 1.0);
      }

      const ledPulse = 0.78 + 0.22 * Math.cos(theta);
      depthLedMat.color.setRGB(1.15 * ledPulse, 0.62 * ledPulse, 0.20 * ledPulse);

      const openGain = 1.0 - 0.90 * curtain;
      seaRimLight.color.copy(feedback.windowBounceColor);
      seaRimLight.intensity = 1.42 * openGain;

      gi.uGiLampLevel.value = lampLvl * lampBreath;
      gi.uGiCurtainClose.value = curtain;
      gi.uGiWindowColor.value.copy(feedback.windowBounceColor);
      gi.uGiPhase.value = phase;
      gi.uGiCausticStrength.value = feedback.causticStrength;

      portalUniforms.uTime.value = timeSec;
      portalUniforms.uLoopDuration.value = safeDur;
      portalUniforms.uWeatherIntensity.value = weather;
      portalUniforms.uLampLevel.value = lampLvl;
      portalUniforms.uCurtainClose.value = curtain;
      portalUniforms.uLowEnergy.value = state.lowEnergy;
      portalUniforms.uMidEnergy.value = state.midEnergy;

      clockDisplay.update(roomProps.clockMode, roomProps.clockText, roomProps.stageTag);

      return feedback;
    },
    dispose: () => {
      clockDisplay.dispose();
      lampHalo.dispose();
      portalMat.dispose();
      decalTex.dispose();
      decalMat.dispose();
      bulbGlowMat.dispose();
      depthLedMat.dispose();
      needleMat.dispose();
      disposePodObject3D(group);
    }
  };
}
