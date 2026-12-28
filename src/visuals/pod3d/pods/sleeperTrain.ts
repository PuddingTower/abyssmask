/**
 * sleeperTrain.ts
 * Pod 2: Nocturnal Luxury Sleeper Train Compartment (雨夜火车软卧舱) — V5 High-Craft GPU-Batched Edition
 *
 * Architectural & Craft Highlights:
 *   - Flush-joined oiled American walnut wainscoting with beveled stiles & rails, recessed dado rail
 *     (eliminating #8's protruding upper-left specular spike glitch!), side curtain light-trap channels,
 *     and properly overhead arched carriage ceiling + 4 curved walnut ceiling ribs catching the 15s lantern sweep.
 *   - Deep forest-emerald diamond-tufted velvet berth wall (`makeLeatherMaterial`) studded with 33
 *     InstancedMesh recessed brass tuft buttons & casing tacks.
 *   - Overhead brass luggage rack (curved cantilever brackets + InstancedMesh cross-rods) sharing a single
 *     InstancedMesh with the gently swinging vintage brass bead pull-chain (20 instances total).
 *   - Grounded under-window walnut side-table supported by twin folding brass scissor-brackets, holding
 *     a stoneware ceramic tea mug with single-draw rising steam, open hardcover book with printed cream
 *     pages, wire-rim brass spectacles, and angled 1900K micro-clock.
 *   - Readable right-hand oiled walnut compartment wall & recessed door with mortised brass sliding
 *     deadbolt latch, 8 InstancedMesh door-bottom ventilation louvres, unclipped framed night-express
 *     route card, and unclipped engraved "CAR 07 · BERTH B · LOCKED" brass plaque.
 *   - 4 collision-checked camera presets, enriched hotspots, <= 16 draw calls, and <= 26k triangles.
 */

import * as THREE from 'three';
import type { GpuQualityTier, RoomPropsState, RoomSwitchKey, VisualControlState } from '../../../types';
import {
  POD_SCRATCH,
  applyMetricBoxUVs,
  buildInstancedDetail,
  createBeveledPanel,
  createBeveledWindowWall,
  createCeramicMugGroup,
  createChamferedTubeElbowGeometry,
  createPleatedShadeGeometry,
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
  createPeriodicMugSteam,
  createPodGIUniforms,
  createWarmLampHalo,
  disposePodObject3D,
  makeBrassMaterial,
  makeCeramicMaterial,
  makeFabricMaterial,
  makeKnurledBrassMaterial,
  makeLeatherMaterial,
  makeTitaniumMaterial,
  makeWalnutMaterial,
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

function makeChamferRing(
  outerR: number,
  innerR: number,
  depth: number,
  segs = 28,
  bevelThick = 0.004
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
  return applyMetricBoxUVs(geom, 3.0);
}

function makeLowPolyLouverBlade(
  width = 0.16,
  height = 0.016,
  thickness = 0.005,
  tiltRad = 0.44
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

/**
 * Single 512x256 CanvasTexture atlas packing:
 *   - Top-left (0..256, 0..108):      "CAR 07 · BERTH B · LOCKED" brass door safety plaque
 *   - Bottom-left (0..256, 108..256): Vintage nocturnal night-express route card
 *   - Right half (256..512, 0..256):  Open hardcover book warm cream printed pages
 */
function createTrainDecalAtlas(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#0c0907';
    ctx.fillRect(0, 0, 512, 256);

    // 1. Top-left (6..250, 6..102): Engraved Brass "CAR 07 · BERTH B · LOCKED" Safety Plaque
    const g1 = ctx.createLinearGradient(6, 6, 250, 102);
    g1.addColorStop(0, '#362616');
    g1.addColorStop(0.5, '#4c3721');
    g1.addColorStop(1, '#261a10');
    ctx.fillStyle = g1;
    ctx.fillRect(6, 6, 244, 96);
    ctx.strokeStyle = '#c8954e';
    ctx.lineWidth = 3;
    ctx.strokeRect(11, 11, 234, 86);

    ctx.fillStyle = '#f2c482';
    ctx.font = '700 18px ui-monospace, "SF Mono", Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('CAR 07 · BERTH B', 22, 36);

    ctx.fillStyle = '#3dc288';
    ctx.shadowColor = 'rgba(61, 194, 136, 0.75)';
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.arc(30, 72, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.fillStyle = '#e8963e';
    ctx.beginPath();
    ctx.arc(52, 72, 4.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#9fe3c2';
    ctx.font = '600 14px ui-monospace, "SF Mono", Consolas, monospace';
    ctx.fillText('DOOR LOCKED · QUIET', 68, 73);

    // 2. Bottom-left (6..250, 114..250): Framed Night Express Route Card
    const g2 = ctx.createLinearGradient(6, 114, 250, 250);
    g2.addColorStop(0, '#2a2018');
    g2.addColorStop(1, '#1c1510');
    ctx.fillStyle = g2;
    ctx.fillRect(6, 114, 244, 136);
    ctx.strokeStyle = 'rgba(208, 158, 96, 0.55)';
    ctx.lineWidth = 2;
    ctx.strokeRect(14, 122, 228, 120);

    ctx.fillStyle = '#d9b17e';
    ctx.font = '600 13px ui-monospace, "SF Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('MIDNIGHT EXPRESS · 07', 128, 141);

    ctx.strokeStyle = '#c98e4c';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(32, 206);
    ctx.bezierCurveTo(80, 174, 146, 212, 224, 168);
    ctx.stroke();

    const stops: Array<[number, number, string]> = [
      [34, 205, '22:40'],
      [88, 189, '00:15'],
      [142, 195, '03:20'],
      [220, 170, '07:10']
    ];
    for (const [sx, sy, st] of stops) {
      ctx.fillStyle = '#f5ba6e';
      ctx.beginPath();
      ctx.arc(sx, sy, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(218, 184, 142, 0.78)';
      ctx.font = '500 10px ui-monospace, monospace';
      ctx.fillText(st, sx, sy + 18);
    }

    // 3. Right half (262..506, 8..248): Open Hardcover Book Warm Cream Printed Pages
    const g3 = ctx.createLinearGradient(262, 8, 506, 8);
    g3.addColorStop(0, '#a89072');
    g3.addColorStop(0.46, '#c2aa8a');
    g3.addColorStop(0.50, '#5a4532');
    g3.addColorStop(0.54, '#c2aa8a');
    g3.addColorStop(1, '#a48c6e');
    ctx.fillStyle = g3;
    ctx.fillRect(262, 8, 244, 240);

    ctx.fillStyle = 'rgba(54, 40, 28, 0.56)';
    for (let page = 0; page < 2; page++) {
      const x0 = page === 0 ? 278 : 398;
      for (let line = 0; line < 13; line++) {
        const ly = 34 + line * 15;
        const w = line === 0 ? 64 : line === 12 ? 58 : 84 + ((line * 17 + page * 11) % 14);
        ctx.fillRect(x0, ly, w, line === 0 ? 4 : 2.5);
      }
    }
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

export function buildSleeperTrainPod(texLib: PodPbrTextureLibrary): PodHandle {
  const group = new THREE.Group();
  group.name = 'pod-sleeper-train';

  const segs = getSoftDetailSegments('balanced');
  const gi = createPodGIUniforms(2);
  const lampWallPos = new THREE.Vector3(-0.695, 0.96, -0.46);
  const lampBulbPos = new THREE.Vector3(-0.56, 0.924, -0.46);
  const winPos = new THREE.Vector3(0.18, 0.86, -1.10);

  gi.uGiLampPos.value.copy(lampBulbPos);
  gi.uGiLampColor.value.setRGB(1.0, 0.57, 0.21);
  gi.uGiWindowPos.value.copy(winPos);
  gi.uGiWindowNormal.value.set(0, 0, 1);
  gi.uGiNightFloor.value.setRGB(0.24, 0.21, 0.19);
  gi.uGiRoomCenter.value.set(0.02, 0.80, -0.26);
  gi.uGiRoomHalf.value.set(1.02, 0.84, 1.32);

  setPodOccluders(gi, [
    [-0.05, 0.59, -0.76, 0.075],
    [-0.29, 0.59, -0.73, 0.085],
    [-0.33, 0.46, 0.36, 0.23],
    [-0.20, 0.39, -0.22, 0.28],
    [-0.68, 0.95, -0.46, 0.10],
    [-0.17, 0.49, -0.94, 0.16]
  ]);

  // Zero-Clone Shared PBR Materials
  const walnutMat = makeWalnutMaterial(texLib, gi, {
    key: 'train-walnut',
    tint: 0xf2d9c2,
    repeatX: 4.2,
    repeatY: 3.0,
    roughness: 0.66
  });
  const emeraldTuftMat = makeLeatherMaterial(texLib, gi, {
    key: 'train-emerald-tuft',
    color: 0x1a382e,
    roughness: 0.86,
    repeat: 3.6,
    sheenBoost: 0.72
  });
  const woolFabricMat = makeFabricMaterial(texLib, gi, {
    key: 'train-wool',
    color: 0x453e37,
    sheenColor: 0xd9b086,
    roughness: 0.89,
    repeat: 8.0
  });
  const velvetShadeMat = makeFabricMaterial(texLib, gi, {
    key: 'train-velvet-shade',
    color: 0x33282c,
    sheenColor: 0x8f7c85,
    roughness: 0.89,
    repeat: 8.0,
    side: THREE.DoubleSide
  });
  const brassMat = makeBrassMaterial(texLib, gi, {
    key: 'train-brass',
    color: 0xd49f54,
    roughness: 0.26
  });
  const knurledBrassMat = makeKnurledBrassMaterial(texLib, gi, {
    key: 'train-knurl',
    color: 0xd6a156,
    roughness: 0.28,
    repeat: 3.0
  });
  const pullBarBrassMat = makeBrassMaterial(texLib, gi, {
    key: 'train-pullbar',
    color: 0xd8a358,
    roughness: 0.26
  });
  const latchBrassMat = makeKnurledBrassMaterial(texLib, gi, {
    key: 'train-latch',
    color: 0xd49f54,
    roughness: 0.28,
    repeat: 3.0
  });
  const darkMetalMat = makeTitaniumMaterial(texLib, gi, {
    key: 'train-darkmetal',
    color: 0x2c3236,
    roughness: 0.42,
    metalness: 0.56,
    repeat: 4.0
  });
  const mugCeramicMat = makeCeramicMaterial(gi, 0x625448, 0.28, texLib.directUniforms);

  // =========================================================================
  // 1. Static Merged Compartment Architecture & Props (5 static merged draw calls)
  // =========================================================================
  const staticParts: StaticMeshPart[] = [];
  const WIN_W = 0.86;
  const WIN_H = 0.56;
  const WIN_R = 0.075;

  // 1A. Front Window Wall + Raised Walnut Casing + Side Curtain Light-Traps + Wainscoting Rails
  staticParts.push({
    geometry: createBeveledWindowWall(
      2.45,
      2.45,
      0.08,
      { kind: 'roundRect', width: WIN_W, height: WIN_H, radius: WIN_R, cx: winPos.x, cy: winPos.y },
      { bevelThickness: 0.010, bevelSize: 0.009, bevelSegments: 1, curveSegments: 6, wallCenterY: 0.86 }
    ),
    material: walnutMat,
    position: [0, 0, winPos.z + 0.02]
  });
  staticParts.push({
    geometry: createBeveledWindowWall(
      WIN_W + 0.14,
      WIN_H + 0.13,
      0.045,
      { kind: 'roundRect', width: WIN_W + 0.01, height: WIN_H + 0.01, radius: WIN_R },
      { bevelThickness: 0.008, bevelSize: 0.007, bevelSegments: 1, curveSegments: 6 }
    ),
    material: walnutMat,
    position: [winPos.x, winPos.y, winPos.z + 0.055]
  });
  staticParts.push({
    geometry: createBeveledPanel(WIN_W + 0.20, 0.032, 0.125, 0.010, { bevelThickness: 0.006, ...LP_PANEL }),
    material: walnutMat,
    position: [winPos.x, winPos.y - WIN_H * 0.5 - 0.045, winPos.z + 0.078]
  });
  // Pelmet width = WIN_W + 0.14 (= 1.00 -> right edge x = 0.680, cleanly clear of right-wall plaques!)
  const shadeTopY = winPos.y + WIN_H * 0.5 + 0.02;
  staticParts.push({
    geometry: createBeveledPanel(WIN_W + 0.14, 0.068, 0.082, 0.012, { bevelThickness: 0.006, ...LP_PANEL }),
    material: walnutMat,
    position: [winPos.x, shadeTopY + 0.026, winPos.z + 0.082]
  });
  const channelGeom = createBeveledPanel(0.030, WIN_H + 0.04, 0.032, 0.005, { bevelThickness: 0.004, ...LP_PANEL });
  for (const side of [-1, 1]) {
    staticParts.push({
      geometry: channelGeom,
      material: walnutMat,
      position: [winPos.x + side * (WIN_W * 0.5 + 0.034), winPos.y, winPos.z + 0.072]
    });
  }
  staticParts.push({
    geometry: createBeveledPanel(0.46, 0.026, 0.022, 0.005, { bevelThickness: 0.004, ...LP_PANEL }),
    material: walnutMat,
    position: [-0.46, 0.735, winPos.z + 0.068]
  });
  staticParts.push({
    geometry: createBeveledPanel(0.20, 0.026, 0.022, 0.005, { bevelThickness: 0.004, ...LP_PANEL }),
    material: walnutMat,
    position: [0.76, 0.735, winPos.z + 0.068]
  });

  const guardRailGeom = new THREE.CylinderGeometry(0.0055, 0.0055, WIN_W + 0.02, 10);
  guardRailGeom.rotateZ(Math.PI * 0.5);
  staticParts.push({
    geometry: guardRailGeom,
    material: brassMat,
    position: [winPos.x, winPos.y - WIN_H * 0.32, winPos.z + 0.046]
  });

  // 1B. Left Berth Wall — Flush Architectural Joinery (z in [-1.05, +1.05])
  staticParts.push({
    geometry: createBeveledPanel(2.10, 0.74, 0.044, 0.012, { bevelThickness: 0.006, ...LP_PANEL }),
    material: walnutMat,
    position: [-0.72, 0.37, 0.0],
    rotation: [0, Math.PI * 0.5, 0]
  });
  staticParts.push({
    geometry: createBeveledPanel(2.08, 0.036, 0.056, 0.008, { bevelThickness: 0.005, ...LP_PANEL }),
    material: walnutMat,
    position: [-0.716, 0.745, 0.0],
    rotation: [0, Math.PI * 0.5, 0]
  });
  staticParts.push({
    geometry: createBeveledPanel(2.08, 0.052, 0.052, 0.008, { bevelThickness: 0.005, ...LP_PANEL }),
    material: walnutMat,
    position: [-0.718, 1.445, 0.0],
    rotation: [0, Math.PI * 0.5, 0]
  });
  const stileGeom = createBeveledPanel(0.042, 0.70, 0.052, 0.006, { bevelThickness: 0.004, ...LP_PANEL });
  for (const sz of [0.96, 0.28, -0.38, -1.03]) {
    staticParts.push({
      geometry: stileGeom,
      material: walnutMat,
      position: [-0.718, 1.095, sz],
      rotation: [0, Math.PI * 0.5, 0]
    });
  }
  const tuftPanelGeom = createBeveledPanel(0.62, 0.64, 0.042, 0.016, { bevelThickness: 0.009, ...LP_PANEL });
  const tuftZCenters = [0.62, -0.05, -0.71];
  for (const tz of tuftZCenters) {
    staticParts.push({
      geometry: tuftPanelGeom,
      material: emeraldTuftMat,
      position: [-0.719, 1.095, tz],
      rotation: [0, Math.PI * 0.5, 0]
    });
  }

  // 1C. Right Compartment Wall + Recessed Door + Mortised Brass Deadbolt + Unclipped Plaques (#20 BLOCKER #1B FIX!)
  staticParts.push({
    geometry: createBeveledPanel(2.14, 1.85, 0.048, 0.014, { bevelThickness: 0.007, ...LP_PANEL }),
    material: walnutMat,
    position: [0.88, 0.88, 0.0],
    rotation: [0, -Math.PI * 0.5, 0]
  });
  staticParts.push({
    geometry: createBeveledPanel(0.62, 1.48, 0.036, 0.014, { bevelThickness: 0.007, ...LP_PANEL }),
    material: walnutMat,
    position: [0.854, 0.78, -0.54],
    rotation: [0, -Math.PI * 0.5, 0]
  });
  staticParts.push({
    geometry: createBeveledWindowWall(
      0.38,
      0.24,
      0.022,
      { kind: 'roundRect', width: 0.30, height: 0.17, radius: 0.008 },
      { bevelThickness: 0.004, bevelSize: 0.003, bevelSegments: 1, curveSegments: 3 }
    ),
    material: walnutMat,
    position: [0.838, 0.42, -0.54],
    rotation: [0, -Math.PI * 0.5, 0]
  });
  staticParts.push({
    geometry: createBeveledPanel(0.095, 0.042, 0.014, 0.006, { bevelThickness: 0.003, ...LP_PANEL }),
    material: brassMat,
    position: [0.835, 0.96, -0.80],
    rotation: [0, -Math.PI * 0.5, 0]
  });
  const boltBarGeom = new THREE.CylinderGeometry(0.0075, 0.0075, 0.082, 8);
  boltBarGeom.rotateX(Math.PI * 0.5);
  staticParts.push({
    geometry: boltBarGeom,
    material: brassMat,
    position: [0.824, 0.96, -0.82]
  });

  // Positioned cleanly at x = 0.768 (spans x = 0.700..0.836 — 2cm clear of pelmet/casing right edge 0.680 & right wall 0.856!)
  const lockPlaquePos = new THREE.Vector3(0.768, 1.24, -1.028);
  staticParts.push({
    geometry: createBeveledPanel(0.136, 0.056, 0.014, 0.006, { bevelThickness: 0.003, ...LP_PANEL }),
    material: brassMat,
    position: lockPlaquePos
  });
  const routeCardPos = new THREE.Vector3(0.768, 0.96, -1.028);
  staticParts.push({
    geometry: createBeveledPanel(0.142, 0.094, 0.016, 0.007, { bevelThickness: 0.003, ...LP_PANEL }),
    material: walnutMat,
    position: routeCardPos
  });

  // 1D. Properly Oriented OVERHEAD Arched Carriage Ceiling + 4 Curved Walnut Ribs (#20 BLOCKER #1A FIX!)
  // CylinderGeometry arc centers on +Z; rotateX(-PI/2) puts apex cleanly overhead at +Y along Z with inward -Y normals!
  const archGeom = invertGeometryInward(
    new THREE.CylinderGeometry(1.06, 1.06, 2.26, 28, 1, true, -Math.PI * 0.44, Math.PI * 0.88)
  );
  archGeom.rotateX(-Math.PI * 0.5);
  {
    const pos = archGeom.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, pos.getY(i) * 0.42);
    }
    pos.needsUpdate = true;
    archGeom.computeVertexNormals();
  }
  staticParts.push({
    geometry: archGeom,
    material: woolFabricMat,
    position: [0.08, 1.18, -0.02]
  });

  // 4 Curved Walnut Arched Ceiling Ribs hugging the overhead ceiling ellipse
  const archPts: THREE.Vector3[] = [];
  for (let s = 0; s <= 10; s++) {
    const a = THREE.MathUtils.lerp(-Math.PI * 0.41, Math.PI * 0.41, s / 10);
    archPts.push(new THREE.Vector3(0.08 + Math.sin(a) * 1.01, 1.18 + Math.cos(a) * 1.01 * 0.42, 0));
  }
  const ceilingRibGeom = createChamferedTubeElbowGeometry(archPts, 0.022, 16, 6);
  for (const rz of [0.62, 0.12, -0.38, -0.88]) {
    staticParts.push({
      geometry: ceilingRibGeom,
      material: walnutMat,
      position: [0, 0, rz]
    });
  }

  // Overhead Brass Luggage Rack along upper-left wall
  const rackBracketGeom = createChamferedTubeElbowGeometry(
    [
      new THREE.Vector3(-0.69, 1.28, 0),
      new THREE.Vector3(-0.63, 1.35, 0),
      new THREE.Vector3(-0.44, 1.38, 0),
      new THREE.Vector3(-0.34, 1.40, 0)
    ],
    0.0085,
    10,
    6
  );
  for (const bz of [0.46, -0.14, -0.74]) {
    staticParts.push({
      geometry: rackBracketGeom,
      material: brassMat,
      position: [0, 0, bz]
    });
  }
  const rackFrontRail = new THREE.CylinderGeometry(0.009, 0.009, 1.28, 8);
  rackFrontRail.rotateX(Math.PI * 0.5);
  staticParts.push({
    geometry: rackFrontRail,
    material: brassMat,
    position: [-0.34, 1.40, -0.14]
  });

  // Rear Compartment Partition behind pillow
  staticParts.push({
    geometry: createBeveledPanel(1.85, 1.85, 0.05, 0.02, LP_PANEL),
    material: walnutMat,
    position: [0.06, 0.85, 1.10]
  });

  // 1E. Lower Sleeper Berth, Emerald Mattress, Wool Blanket & Plush Linen Pillow
  staticParts.push({
    geometry: createBeveledPanel(1.08, 2.02, 0.20, 0.018, { bevelThickness: 0.009, ...LP_PANEL }),
    material: walnutMat,
    position: [-0.24, 0.27, -0.08],
    rotation: [Math.PI * 0.5, 0, 0]
  });
  staticParts.push({
    geometry: createBeveledPanel(1.02, 1.94, 0.14, 0.032, { bevelThickness: 0.012, ...LP_PANEL }),
    material: emeraldTuftMat,
    position: [-0.24, 0.39, -0.08],
    rotation: [Math.PI * 0.5, 0, 0]
  });
  staticParts.push({
    geometry: createQuiltedDuvetGeometry(1.06, 1.42, 0.115, 'baffle', segs.duvetSegs, segs.duvetSegs, 5.4),
    material: woolFabricMat,
    position: [-0.22, 0.452, -0.22]
  });
  staticParts.push({
    geometry: createPlushPillowGeometry(0.58, 0.38, 0.15, segs.pillowSegs, 2.8),
    material: woolFabricMat,
    position: [-0.33, 0.515, 0.38],
    rotation: [0, 0.18, 0]
  });

  // 1F. Grounded Under-Window Folding Walnut Side-Table + Twin Brass Scissor-Brackets + Tea Mug + Book + Spectacles
  const tableY = 0.562;
  staticParts.push({
    geometry: createBeveledPanel(0.49, 0.028, 0.34, 0.024, { bevelThickness: 0.007, ...LP_PANEL }),
    material: walnutMat,
    position: [-0.17, tableY, -0.80]
  });
  const bracketGeom = createChamferedTubeElbowGeometry(
    [
      new THREE.Vector3(0, tableY - 0.014, -0.70),
      new THREE.Vector3(0, tableY - 0.095, -0.86),
      new THREE.Vector3(0, tableY - 0.175, -1.03)
    ],
    0.0075,
    10,
    6
  );
  for (const bx of [-0.35, 0.01]) {
    staticParts.push({ geometry: bracketGeom, material: brassMat, position: [bx, 0, 0] });
    staticParts.push({
      geometry: createBeveledPanel(0.022, 0.18, 0.016, 0.004, { bevelThickness: 0.002, ...LP_PANEL }),
      material: brassMat,
      position: [bx, tableY - 0.10, -1.035]
    });
  }
  staticParts.push({
    geometry: createBeveledPanel(0.45, 0.011, 0.008, 0.003, { bevelThickness: 0.002, ...LP_PANEL }),
    material: brassMat,
    position: [-0.17, tableY + 0.018, -0.638]
  });

  // Walnut coaster + Stoneware Ceramic Tea Mug
  const mugPos = new THREE.Vector3(-0.05, tableY + 0.018, -0.76);
  staticParts.push({
    geometry: new THREE.CylinderGeometry(0.052, 0.054, 0.005, 18),
    material: walnutMat,
    position: [mugPos.x, tableY + 0.0155, mugPos.z]
  });
  const tmpMugGroup = createCeramicMugGroup(mugCeramicMat, mugCeramicMat, 0.042, 0.090);
  tmpMugGroup.position.copy(mugPos);
  tmpMugGroup.rotation.y = -0.75;
  tmpMugGroup.updateMatrixWorld(true);
  tmpMugGroup.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      staticParts.push({
        geometry: obj.geometry,
        material: mugCeramicMat,
        matrix: obj.matrixWorld.clone()
      });
    }
  });

  // Open Hardcover Book dark emerald velvet cover
  const bookPos = new THREE.Vector3(-0.18, tableY + 0.017, -0.86);
  const bookRotY = 0.24;
  staticParts.push({
    geometry: createBeveledPanel(0.168, 0.009, 0.120, 0.004, { bevelThickness: 0.002, ...LP_PANEL }),
    material: emeraldTuftMat,
    position: bookPos,
    rotation: [0, bookRotY, 0]
  });

  // Delicate Wire-Rim Brass Spectacles resting beside open book
  const specPos = new THREE.Vector3(-0.08, tableY + 0.022, -0.90);
  const specMat4 = new THREE.Matrix4().compose(
    specPos,
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -0.45, 0)),
    new THREE.Vector3(1, 1, 1)
  );
  const lensRimGeom = new THREE.TorusGeometry(0.016, 0.0018, 6, 16);
  lensRimGeom.rotateX(Math.PI * 0.5);
  for (const lx of [-0.020, 0.020]) {
    staticParts.push({
      geometry: lensRimGeom,
      material: brassMat,
      matrix: new THREE.Matrix4().multiplyMatrices(specMat4, new THREE.Matrix4().makeTranslation(lx, 0, 0))
    });
  }
  const bridgeGeom = new THREE.CylinderGeometry(0.0016, 0.0016, 0.014, 6);
  bridgeGeom.rotateZ(Math.PI * 0.5);
  staticParts.push({
    geometry: bridgeGeom,
    material: brassMat,
    matrix: specMat4.clone()
  });
  const templeGeom = new THREE.CylinderGeometry(0.0014, 0.0014, 0.068, 6);
  templeGeom.rotateX(Math.PI * 0.5);
  for (const lx of [-0.036, 0.036]) {
    staticParts.push({
      geometry: templeGeom,
      material: brassMat,
      matrix: new THREE.Matrix4().multiplyMatrices(specMat4, new THREE.Matrix4().makeTranslation(lx, 0, -0.034))
    });
  }

  // 1G. Static Brass Sconce Wall Rosette & Curved Arm + Weather Latch Backplate + Low-Poly Clock Housing
  const sconceMat4 = new THREE.Matrix4().compose(
    lampWallPos,
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI * 0.5, 0)),
    new THREE.Vector3(1, 1, 1)
  );
  staticParts.push({
    geometry: makeChamferRing(0.056, 0.008, 0.018, 28, 0.004),
    material: brassMat,
    matrix: sconceMat4.clone()
  });
  staticParts.push({
    geometry: createChamferedTubeElbowGeometry(
      [
        new THREE.Vector3(0, 0, 0.006),
        new THREE.Vector3(0, 0.036, 0.075),
        new THREE.Vector3(0, 0.012, 0.135)
      ],
      0.0072,
      12,
      8
    ),
    material: brassMat,
    matrix: sconceMat4.clone()
  });

  const weatherLatchPos = new THREE.Vector3(winPos.x - WIN_W * 0.5 - 0.068, winPos.y - 0.08, winPos.z + 0.082);
  staticParts.push({
    geometry: createBeveledPanel(0.044, 0.082, 0.018, 0.010, { bevelThickness: 0.004, ...LP_PANEL }),
    material: brassMat,
    position: weatherLatchPos
  });

  const clockPos = new THREE.Vector3(-0.29, tableY + 0.014, -0.73);
  const clockRotY = 0.42;
  const clockW = 0.132;
  const clockH = 0.068;
  const clockD = 0.042;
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
    material: walnutMat,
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

  const staticGroup = mergeStaticByMaterial(staticParts, { namePrefix: 'train-static' });
  group.add(staticGroup);

  // =========================================================================
  // 2. InstancedMesh Micro-Details (3 InstancedMeshes = 3 Draw Calls)
  // =========================================================================

  // 2A. 33 Brass Diamond-Tuft Buttons (27) & Window Casing Corner Tacks (6)
  const tuftTransforms: InstanceTransform[] = [];
  for (const tz of tuftZCenters) {
    for (const dy of [-0.18, 0.0, 0.18]) {
      for (const dz of [-0.18, 0.0, 0.18]) {
        tuftTransforms.push({
          position: [-0.697, 1.095 + dy, tz + dz],
          scale: [0.55, 1.0, 1.0]
        });
      }
    }
  }
  for (const sx of [-1, 0, 1]) {
    tuftTransforms.push({
      position: [winPos.x + sx * (WIN_W * 0.44), shadeTopY + 0.026, winPos.z + 0.123],
      scale: [0.85, 0.85, 0.55]
    });
    tuftTransforms.push({
      position: [winPos.x + sx * (WIN_W * 0.44), winPos.y - WIN_H * 0.5 - 0.045, winPos.z + 0.141],
      scale: [0.85, 0.85, 0.55]
    });
  }
  const tuftButtonInst = buildInstancedDetail(
    new THREE.SphereGeometry(0.0082, 7, 5),
    knurledBrassMat,
    tuftTransforms,
    { name: 'train-tuft-buttons-tacks' }
  );
  group.add(tuftButtonInst);

  // 2B. 20 Brass Luggage Rack Cross-Rods (10 static) + Swinging Sconce Pull-Chain Beads & Acorn (10 animated)
  const rackChainTransforms: InstanceTransform[] = [];
  for (let i = 0; i < 10; i++) {
    const rz = 0.42 - (i / 9) * 1.12;
    rackChainTransforms.push({
      position: [-0.51, 1.385, rz],
      rotation: [0, 0, Math.PI * 0.5 + 0.12],
      scale: [1.0, 40.0, 1.0]
    });
  }
  const chainAnchor = new THREE.Vector3(lampWallPos.x + 0.075, lampWallPos.y + 0.028, lampWallPos.z);
  for (let b = 0; b < 9; b++) {
    rackChainTransforms.push({
      position: [chainAnchor.x, chainAnchor.y - b * 0.0115, chainAnchor.z],
      scale: [1.0, 1.0, 1.0]
    });
  }
  rackChainTransforms.push({
    position: [chainAnchor.x, chainAnchor.y - 0.112, chainAnchor.z],
    scale: [1.75, 2.75, 1.75]
  });
  const rackAndChainInst = buildInstancedDetail(
    new THREE.SphereGeometry(0.0038, 7, 5),
    brassMat,
    rackChainTransforms,
    { name: 'train-rack-rods-and-pullchain', frustumCulled: false }
  );
  group.add(rackAndChainInst);

  // 2C. 8 Compartment Door Lower Ventilation Louvres
  const louverTransforms: InstanceTransform[] = [];
  for (let i = 0; i < 8; i++) {
    const ly = 0.345 + (i / 7) * 0.15;
    louverTransforms.push({
      position: [0.836, ly, -0.54],
      rotation: [0, -Math.PI * 0.5, 0],
      scale: [1.75, 0.92, 1.0]
    });
  }
  const louverInst = buildInstancedDetail(
    makeLowPolyLouverBlade(0.16, 0.016, 0.005, 0.44),
    darkMetalMat,
    louverTransforms,
    { name: 'train-door-louvres' }
  );
  group.add(louverInst);

  // =========================================================================
  // 3. Single-Draw Decal Atlas Mesh (CAR 07 Plaque + Route Card + Book Pages)
  // =========================================================================
  const decalTex = createTrainDecalAtlas();
  const decalMat = applyDirectEyeSafeHook(
    new THREE.MeshBasicMaterial({ map: decalTex, toneMapped: false }),
    texLib.directUniforms
  );
  const plaqueQuad = remapUVRect(new THREE.PlaneGeometry(0.124, 0.048), 0.012, 0.488, 0.60, 0.976);
  const routeQuad = remapUVRect(new THREE.PlaneGeometry(0.126, 0.078), 0.012, 0.488, 0.024, 0.555);
  const pageLeftQuad = remapUVRect(new THREE.PlaneGeometry(0.075, 0.108), 0.512, 0.748, 0.032, 0.968);
  pageLeftQuad.rotateX(-Math.PI * 0.5);
  const pageRightQuad = remapUVRect(new THREE.PlaneGeometry(0.075, 0.108), 0.752, 0.988, 0.032, 0.968);
  pageRightQuad.rotateX(-Math.PI * 0.5);

  const bookMat4 = new THREE.Matrix4().compose(
    bookPos,
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, bookRotY, 0)),
    new THREE.Vector3(1, 1, 1)
  );
  const pLeftLocal = new THREE.Matrix4().compose(
    new THREE.Vector3(-0.038, 0.0085, 0),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -0.05)),
    new THREE.Vector3(1, 1, 1)
  );
  const pRightLocal = new THREE.Matrix4().compose(
    new THREE.Vector3(0.038, 0.0085, 0),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0.05)),
    new THREE.Vector3(1, 1, 1)
  );

  const decalAtlasGroup = mergeStaticByMaterial(
    [
      {
        geometry: plaqueQuad,
        material: decalMat,
        position: [lockPlaquePos.x, lockPlaquePos.y, lockPlaquePos.z + 0.0085]
      },
      {
        geometry: routeQuad,
        material: decalMat,
        position: [routeCardPos.x, routeCardPos.y, routeCardPos.z + 0.0095]
      },
      {
        geometry: pageLeftQuad,
        material: decalMat,
        matrix: new THREE.Matrix4().multiplyMatrices(bookMat4, pLeftLocal)
      },
      {
        geometry: pageRightQuad,
        material: decalMat,
        matrix: new THREE.Matrix4().multiplyMatrices(bookMat4, pRightLocal)
      }
    ],
    { namePrefix: 'train-decals' }
  );
  group.add(decalAtlasGroup);

  // =========================================================================
  // 4. Dynamic Interactive Meshes, Single-Draw Steam & Rainy Window Portal
  // =========================================================================

  // 4A. 1900K Bedside Clock Screen
  const clockHotspotGroup = new THREE.Group();
  clockHotspotGroup.name = 'train-clock-hotspot';
  const detachedClockScreen = new THREE.Mesh(
    new THREE.PlaneGeometry(clockW * 0.82, clockH * 0.70),
    clockDisplay.material
  );
  detachedClockScreen.applyMatrix4(
    new THREE.Matrix4().multiplyMatrices(clockTiltMat4, new THREE.Matrix4().makeTranslation(0, 0, clockD * 0.5 + 0.0018))
  );
  clockHotspotGroup.add(detachedClockScreen);
  group.add(clockHotspotGroup);

  // 4B. Vintage Flared Amber Glass Bell Shade + Balanced Warm Lamp Halo
  const lampHotspotGroup = new THREE.Group();
  lampHotspotGroup.name = 'train-lamp-hotspot';
  lampHotspotGroup.position.copy(lampBulbPos);
  const shadePts = [
    new THREE.Vector2(0.018, 0.052),
    new THREE.Vector2(0.036, 0.030),
    new THREE.Vector2(0.064, -0.034),
    new THREE.Vector2(0.059, -0.036),
    new THREE.Vector2(0.031, 0.026),
    new THREE.Vector2(0.015, 0.048)
  ];
  const glassBellMat = applyDirectEyeSafeHook(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.08, 0.52, 0.14),
      side: THREE.DoubleSide,
      toneMapped: false
    }),
    texLib.directUniforms
  );
  const bellShade = new THREE.Mesh(new THREE.LatheGeometry(shadePts, 24), glassBellMat);
  bellShade.position.set(0, 0, 0);
  lampHotspotGroup.add(bellShade);
  group.add(lampHotspotGroup);

  const lampHalo = createWarmLampHalo(texLib, { color: 0xff983c, radius: 0.24, maxOpacity: 0.24 });
  lampHalo.mesh.position.set(lampBulbPos.x + 0.02, lampBulbPos.y - 0.015, lampBulbPos.z + 0.02);
  group.add(lampHalo.mesh);

  // 4C. Pleated Velvet Pull-Down Roller Blind + Weighted Brass Pull-Bar & Ring
  const shadeMesh = new THREE.Mesh(
    createPleatedShadeGeometry(WIN_W + 0.04, WIN_H + 0.04, 0.0085, 10, 28, 14),
    velvetShadeMat
  );
  shadeMesh.position.set(winPos.x, shadeTopY, winPos.z + 0.056);
  shadeMesh.visible = false;
  group.add(shadeMesh);

  const shadePullGroup = mergeStaticByMaterial(
    [
      {
        geometry: createBeveledPanel(WIN_W + 0.055, 0.022, 0.022, 0.006, { bevelThickness: 0.004, ...LP_PANEL }),
        material: pullBarBrassMat
      },
      {
        geometry: new THREE.TorusGeometry(0.018, 0.0038, 8, 16),
        material: pullBarBrassMat,
        position: [0, -0.024, 0.006]
      }
    ],
    { namePrefix: 'train-curtain-hotspot' }
  );
  shadePullGroup.position.set(winPos.x, shadeTopY - 0.022, winPos.z + 0.068);
  group.add(shadePullGroup);

  // 4D. Brass Storm-Vent / Weather Latch Lever
  const weatherLatchGroup = new THREE.Group();
  weatherLatchGroup.name = 'train-weather-hotspot';
  weatherLatchGroup.position.copy(weatherLatchPos);
  const latchHandle = new THREE.Mesh(
    createBeveledPanel(0.018, 0.056, 0.022, 0.006, { bevelThickness: 0.003, ...LP_PANEL }),
    latchBrassMat
  );
  latchHandle.position.z = 0.014;
  weatherLatchGroup.add(latchHandle);
  group.add(weatherLatchGroup);

  // 4E. Single-Draw Periodic Rising Tea Mug Steam
  const steam = createPeriodicMugSteam(5, texLib.directUniforms);
  steam.group.position.set(mugPos.x, mugPos.y + 0.075, mugPos.z);
  group.add(steam.group);

  // 4F. 3D Rainy-Night Window Portal
  const portalUniforms = createPortalUniforms({
    origin: new THREE.Vector3(winPos.x, winPos.y, winPos.z - 0.015),
    right: new THREE.Vector3(1, 0, 0),
    up: new THREE.Vector3(0, 1, 0),
    forward: new THREE.Vector3(0, 0, -1),
    halfWidth: WIN_W * 0.5,
    halfHeight: WIN_H * 0.5,
    lampPos: lampBulbPos,
    isCircular: false,
    quality: 1.0,
    directUniforms: texLib.directUniforms
  });
  const portalMat = createWindowPortalMaterial('train', portalUniforms);
  const portalMesh = new THREE.Mesh(new THREE.PlaneGeometry(WIN_W + 0.03, WIN_H + 0.03), portalMat);
  portalMesh.position.set(winPos.x, winPos.y, winPos.z - 0.015);
  group.add(portalMesh);

  // =========================================================================
  // 5. Physical Local Lights (NO white AmbientLight! 2 PointLights; 1 on eco)
  // =========================================================================
  const lampLight = new THREE.PointLight(0xff943c, 1.05, 3.8, 1.55);
  lampLight.position.set(lampBulbPos.x + 0.08, lampBulbPos.y - 0.04, lampBulbPos.z + 0.04);
  group.add(lampLight);

  const winLight = new THREE.PointLight(0x5a829e, 0.48, 3.8, 1.45);
  winLight.position.set(winPos.x, winPos.y, winPos.z + 0.22);
  group.add(winLight);

  // =========================================================================
  // 6. Camera Presets, Safe Interior Bounds & Enriched Interactive Hotspots
  // =========================================================================
  const defaultEye = new THREE.Vector3(-0.29, 0.75, 0.46);
  const defaultTarget = new THREE.Vector3(0.07, 0.73, -1.06);

  const presets: readonly PodCameraPreset[] = [
    {
      id: 'hero',
      label: '卧铺全景',
      shortLabel: '全景',
      description: '胡桃木护墙、拉扣祖母绿丝绒、丝绒遮光帘与窗台热茶全景',
      eye: defaultEye.clone(),
      target: defaultTarget.clone(),
      fovLandscape: 44,
      fovPortrait: 54
    },
    {
      id: 'portal',
      label: '夜雨车窗',
      shortLabel: '车窗',
      description: '贴近 32° 斜滑雨珠、呼吸雾霜与窗外 2000K 过站焦外光斑',
      eye: new THREE.Vector3(0.08, 0.84, -0.22),
      target: new THREE.Vector3(0.18, 0.85, -1.10),
      fovLandscape: 38,
      fovPortrait: 48
    },
    {
      id: 'craft',
      label: '窗台茶案',
      shortLabel: '茶案',
      description: '静物慢享：袅袅热茶陶杯、翻开精装书、眼镜、微钟与复古壁灯',
      eye: new THREE.Vector3(0.22, 0.82, -0.18),
      target: new THREE.Vector3(-0.20, 0.62, -0.76),
      fovLandscape: 36,
      fovPortrait: 46
    },
    {
      id: 'canopy',
      label: '穹顶车厢',
      shortLabel: '穹顶',
      description: '仰视弧形胡桃木穹梁、黄铜行李架与反锁车门微光安全标',
      eye: new THREE.Vector3(-0.18, 0.64, 0.62),
      target: new THREE.Vector3(0.16, 1.26, -0.64),
      fovLandscape: 48,
      fovPortrait: 56
    }
  ];

  const cameraBounds = new THREE.Box3(
    new THREE.Vector3(-0.56, 0.54, -0.42),
    new THREE.Vector3(0.68, 1.42, 0.84)
  );

  const hotspots: InteractiveHotspot[] = [
    {
      key: 'lamp',
      mesh: lampHotspotGroup,
      label: '复古黄铜拉珠壁灯',
      actionHint: '点击切换四档暖光',
      focusEye: new THREE.Vector3(0.12, 0.90, -0.04),
      focusTarget: lampBulbPos.clone()
    },
    {
      key: 'curtain',
      mesh: shadePullGroup,
      label: '丝绒下拉遮光帘',
      actionHint: '上下拖拽或点击调节遮光隔音',
      dragAxis: 'vertical',
      dragSign: 1,
      focusEye: new THREE.Vector3(0.08, 0.86, -0.18),
      focusTarget: new THREE.Vector3(winPos.x, winPos.y + 0.14, winPos.z + 0.06)
    },
    {
      key: 'weather',
      mesh: weatherLatchGroup,
      label: '窗外夜雨风势档位',
      actionHint: '点击切换夜雨风势强度',
      focusEye: new THREE.Vector3(0.08, 0.82, -0.22),
      focusTarget: weatherLatchPos.clone()
    },
    {
      key: 'clock',
      mesh: clockHotspotGroup,
      label: '胡桃木桌角微钟',
      actionHint: '点击切换当前时间 / 倒计时 / 熄灭',
      focusEye: new THREE.Vector3(0.12, 0.74, -0.18),
      focusTarget: clockPos.clone()
    }
  ];

  const feedback: PodFeedbackLight = {
    windowBounceColor: new THREE.Color(0.05, 0.08, 0.10),
    windowBounceStrength: 0.9,
    causticStrength: 0,
    sweepPhase: 0,
    sweepStrength: 0,
    emberStrength: 0
  };

  let currentTier: GpuQualityTier = 'balanced';
  let lastSwingQuant = -999;

  const updatePullChainPendulum = (swingRad: number) => {
    const sinA = Math.sin(swingRad);
    const cosA = Math.cos(swingRad);
    POD_SCRATCH.quat.identity();
    for (let b = 0; b < 9; b++) {
      const dist = b * 0.0115;
      POD_SCRATCH.vec3a.set(
        chainAnchor.x + sinA * dist,
        chainAnchor.y - cosA * dist,
        chainAnchor.z
      );
      POD_SCRATCH.vec3b.set(1.0, 1.0, 1.0);
      POD_SCRATCH.mat4.compose(POD_SCRATCH.vec3a, POD_SCRATCH.quat, POD_SCRATCH.vec3b);
      rackAndChainInst.setMatrixAt(10 + b, POD_SCRATCH.mat4);
    }
    const acornDist = 0.112;
    POD_SCRATCH.vec3a.set(
      chainAnchor.x + sinA * acornDist,
      chainAnchor.y - cosA * acornDist,
      chainAnchor.z
    );
    POD_SCRATCH.euler.set(0, 0, swingRad);
    POD_SCRATCH.quat.setFromEuler(POD_SCRATCH.euler);
    POD_SCRATCH.vec3b.set(1.75, 2.75, 1.75);
    POD_SCRATCH.mat4.compose(POD_SCRATCH.vec3a, POD_SCRATCH.quat, POD_SCRATCH.vec3b);
    rackAndChainInst.setMatrixAt(19, POD_SCRATCH.mat4);
    rackAndChainInst.instanceMatrix.needsUpdate = true;
  };

  const setQualityTier = (tier: GpuQualityTier) => {
    currentTier = tier;
    const qVal = tier === 'eco' ? 0 : tier === 'ultra' ? 2 : 1;
    gi.uGiQuality.value = qVal;
    portalUniforms.uQuality.value = qVal;
    winLight.visible = tier !== 'eco';
    if (tier !== 'balanced') {
      lampHalo.mesh.visible = false;
    }
  };

  return {
    id: 'train',
    group,
    hotspots,
    defaultEye,
    defaultTarget,
    presets,
    cameraBounds,
    swayAmpRad: 0.0022,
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

      evaluatePortalLightFeedback('train', timeSec, safeDur, weather, state.lowEnergy, feedback);

      const showShade = curtain > 0.02;
      shadeMesh.visible = showShade;
      const minScale = 0.035;
      const effScale = minScale + (1.0 - minScale) * curtain;
      if (showShade) {
        shadeMesh.scale.y = effScale;
      }
      shadePullGroup.position.y = shadeTopY - (WIN_H + 0.02) * effScale;

      const swingRad = state.dimming > 0.25 ? 0.026 * Math.sin(theta * 2.0) : 0.0;
      const swingQuant = Math.round(swingRad * 1000);
      if (swingQuant !== lastSwingQuant) {
        lastSwingQuant = swingQuant;
        updatePullChainPendulum(swingRad);
      }

      latchHandle.rotation.z = (weather - 0.5) * 0.95;

      // Rich warm 1900K honey-amber sconce shade glow (zero flat cream blowout!)
      const lampBreath = 0.96 + 0.04 * Math.cos(theta);
      const lampHoverBoost = hoveredKey === 'lamp' ? 0.16 : 0.0;
      lampLight.intensity = (0.82 * lampLvl + lampHoverBoost * 0.16) * lampBreath;
      glassBellMat.color.setRGB(
        (0.09 + 1.06 * lampLvl + lampHoverBoost) * lampBreath,
        (0.04 + 0.49 * lampLvl + lampHoverBoost * 0.45) * lampBreath,
        (0.012 + 0.13 * lampLvl + lampHoverBoost * 0.12) * lampBreath
      );
      if (currentTier === 'balanced') {
        lampHalo.setIntensity(Math.min(1, lampLvl * lampBreath + lampHoverBoost * 0.5));
      } else {
        lampHalo.mesh.visible = false;
      }

      const decalGain = 0.56 + 0.44 * lampLvl;
      decalMat.color.setRGB(decalGain, decalGain, decalGain);

      if (hoveredKey === 'curtain') {
        pullBarBrassMat.emissive.setRGB(0.28, 0.15, 0.04);
      } else {
        pullBarBrassMat.emissive.setRGB(0, 0, 0);
      }
      if (hoveredKey === 'weather') {
        latchBrassMat.emissive.setRGB(0.28, 0.15, 0.04);
      } else {
        latchBrassMat.emissive.setRGB(0, 0, 0);
      }
      if (hoveredKey === 'clock') {
        clockDisplay.material.color.setRGB(1.16, 1.12, 1.06);
      } else {
        clockDisplay.material.color.setRGB(1.0, 1.0, 1.0);
      }

      steam.update(phase, lampLvl);

      const openGain = 1.0 - 0.92 * curtain;
      winLight.color.copy(feedback.windowBounceColor);
      winLight.intensity = 1.18 * openGain;

      gi.uGiLampLevel.value = lampLvl * lampBreath;
      gi.uGiCurtainClose.value = curtain;
      gi.uGiWindowColor.value.copy(feedback.windowBounceColor);
      gi.uGiPhase.value = phase;
      gi.uGiSweepStrength.value = feedback.sweepStrength;
      gi.uGiSweepAzimuth.value = feedback.sweepPhase;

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
      steam.dispose();
      portalMat.dispose();
      decalTex.dispose();
      decalMat.dispose();
      glassBellMat.dispose();
      disposePodObject3D(group);
    }
  };
}
