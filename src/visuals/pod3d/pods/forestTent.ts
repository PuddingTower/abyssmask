/**
 * forestTent.ts
 * Pod 4: Deep-Forest Rainy-Night Waxed Canvas Tent (深林雨夜帆布帐篷) — V5 Craft & GPU Upgrade
 *
 * Craft & Visual Fixes (#5 + #8):
 *   - CRITICAL #8 FIX: Completely removes the rigid dark wooden/plastic doorway picture-frame;
 *     replaces it with a double-stitched waxed olive-canvas rolled hem collar + 20 InstancedMesh
 *     forged brass grommets + dual saddle-leather flap tie-back straps!
 *   - CRITICAL #8 FIX: Replaces the floating plastic left weather switch with a forged brass
 *     aneroid barometer dial (256x256 crisp vintage canvas decal + rotating knurled brass bezel &
 *     pointer needle, 'weather' hotspot) strapped squarely onto the curved left cedar arch rib!
 *   - Adds 2 curved laminated cedar arch ribs matching exact catenary canvas geometry + forged brass
 *     pole ferrules, slatted mortise-and-tenon cedar camp crate with 8 brass L-brackets & wood-burned
 *     stencil decal, woven wool ground rug, overhead paracord ridge loft with hanging camp tin mug &
 *     leather pouch, right-side waxed bushcraft rucksack + folded spare blankets, and 34 instanced
 *     brass crate/pack rivets, lantern guard rods & ridge S-hooks.
 *   - GPU Budget: <= 16 draw calls & <= 26k triangles in balanced mode; zero per-frame allocations.
 */

import * as THREE from 'three';
import type {
  GpuQualityTier,
  RoomPropsState,
  RoomSwitchKey,
  VisualControlState
} from '../../../types';
import {
  applyMetricBoxUVs,
  buildInstancedDetail,
  createBeveledPanel,
  createBeveledWindowWall,
  createCatenaryTentCanopyGeometry,
  createChamferedTubeElbowGeometry,
  createKnurledKnobGeometry,
  createPleatedShadeGeometry,
  createPlushPillowGeometry,
  createQuiltedDuvetGeometry,
  createTentGableWallGeometry,
  getSoftDetailSegments,
  makeRoundedOctagonPoints,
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
  enhancePodPhysicalMaterial,
  makeBrassMaterial,
  makeCedarMaterial,
  makeFabricMaterial,
  makeKnurledBrassMaterial,
  makeLeatherMaterial,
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

/**
 * Single 256x320 CanvasTexture atlas packing BOTH:
 *   - Top 256x256: Forged brass antique aneroid barometer dial (MIST · RAIN · STORM / hPa)
 *   - Bottom 256x64: Wood-burned camp crate stencil (FOREST CAMP · 04 · RAIN SHELTER)
 */
function createTentDecalAtlasTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 320;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    // 1. Top 256x256: Vintage Camping Aneroid Barometer Dial
    ctx.fillStyle = '#18140f';
    ctx.fillRect(0, 0, 256, 256);

    const cx = 128;
    const cy = 128;
    const bgGrad = ctx.createRadialGradient(cx, cy, 18, cx, cy, 122);
    bgGrad.addColorStop(0, '#2a2218');
    bgGrad.addColorStop(0.76, '#1a150f');
    bgGrad.addColorStop(1, '#0e0b08');
    ctx.fillStyle = bgGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, 122, 0, Math.PI * 2);
    ctx.fill();

    // Inner & outer engraved brass scale rings
    ctx.strokeStyle = 'rgba(218, 166, 98, 0.55)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy, 108, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(204, 152, 86, 0.28)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, 78, 0, Math.PI * 2);
    ctx.stroke();

    // 24 precision barometer graduation ticks (-135 deg to +135 deg)
    for (let i = 0; i <= 24; i++) {
      const a = Math.PI * 0.75 + (i / 24) * Math.PI * 1.5;
      const major = i % 4 === 0;
      const r0 = major ? 82 : 93;
      const r1 = 105;
      ctx.strokeStyle = major ? 'rgba(244, 184, 106, 0.92)' : 'rgba(202, 162, 114, 0.48)';
      ctx.lineWidth = major ? 3.2 : 1.5;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.stroke();
    }

    // Weather sector labels (MIST left, RAIN top, STORM right)
    ctx.fillStyle = 'rgba(238, 184, 116, 0.90)';
    ctx.font = 'bold 18px ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('RAIN', cx, 60);
    ctx.font = '600 14px ui-monospace, SFMono-Regular, monospace';
    ctx.fillStyle = 'rgba(166, 192, 166, 0.85)';
    ctx.fillText('MIST', 66, 148);
    ctx.fillStyle = 'rgba(240, 142, 84, 0.90)';
    ctx.fillText('STORM', 188, 148);

    ctx.fillStyle = 'rgba(210, 164, 110, 0.76)';
    ctx.font = '600 15px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText('1004 hPa', cx, 184);
    ctx.font = '500 11px ui-monospace, SFMono-Regular, monospace';
    ctx.fillStyle = 'rgba(190, 154, 112, 0.60)';
    ctx.fillText('ANEROID', cx, 206);

    // 2. Bottom 256x64: Wood-burned Cedar Camp Crate Stencil
    ctx.fillStyle = '#3f2e20';
    ctx.fillRect(0, 256, 256, 64);
    ctx.strokeStyle = 'rgba(24, 15, 9, 0.72)';
    ctx.lineWidth = 3;
    ctx.strokeRect(8, 263, 240, 50);
    ctx.fillStyle = 'rgba(20, 12, 7, 0.86)';
    ctx.font = 'bold 17px ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('FOREST CAMP · 04', 128, 283);
    ctx.font = '600 11px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText('WAXED CANVAS SHELTER', 128, 302);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function remapGeometrySubUV(
  geom: THREE.BufferGeometry,
  u0: number,
  v0: number,
  u1: number,
  v1: number
): THREE.BufferGeometry {
  const uv = geom.getAttribute('uv');
  if (!uv) return geom;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    uv.setXY(i, u0 + u * (u1 - u0), v0 + v * (v1 - v0));
  }
  uv.needsUpdate = true;
  return geom;
}

function createCampMugBodyGeometry(radius = 0.040, height = 0.086): THREE.BufferGeometry {
  const wall = 0.0055;
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(radius * 0.86, 0.0),
    new THREE.Vector2(radius * 0.92, 0.006),
    new THREE.Vector2(radius * 1.01, height * 0.44),
    new THREE.Vector2(radius * 0.98, height - 0.005),
    new THREE.Vector2(radius * 0.94, height),
    new THREE.Vector2(radius - wall, height - 0.004),
    new THREE.Vector2(radius - wall * 1.1, 0.011),
    new THREE.Vector2(0.0, 0.011)
  ];
  const geom = new THREE.LatheGeometry(pts, 28);
  geom.computeVertexNormals();
  return geom;
}

function createRucksackBodyGeometry(): THREE.BufferGeometry {
  // Organic tapered bushcraft canvas pack (soft domed top hood + pinched base, zero boxy flaps!)
  const geom = new THREE.SphereGeometry(0.5, 16, 12);
  const pos = geom.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const sx = pos.getX(i) * 2.0; // -1..1
    const sy = pos.getY(i) * 2.0; // -1..1
    const sz = pos.getZ(i) * 2.0; // -1..1
    const env = Math.pow(Math.max(0, 1.0 - Math.pow(Math.min(1, Math.abs(sx)), 2.8)), 0.36)
      * Math.pow(Math.max(0, 1.0 - Math.pow(Math.min(1, Math.abs(sz)), 2.8)), 0.36);
    // Natural upward taper + subtle cinch waist under domed canvas storm hood (sy ~ 0.38)
    const cinch = 1.0 - 0.11 * Math.exp(-Math.pow((sy - 0.36) / 0.22, 2.0));
    const taper = (1.0 - 0.22 * Math.max(0, sy)) * cinch;
    const x = sx * 0.165 * taper;
    const z = sz * 0.115 * taper;
    // Slight forward droop of soft canvas pack crown
    const zDroop = sy > 0.2 ? 0.018 * (sy - 0.2) : 0;
    const y = sy * 0.205 * (0.44 + 0.56 * env) + (sy < 0 ? 0.028 * Math.abs(sy) : 0);
    pos.setXYZ(i, x, y, z + zDroop);
  }
  geom.computeVertexNormals();
  return geom;
}

function createRolledBedrollGeometry(radius = 0.088, length = 0.44): THREE.BufferGeometry {
  // Organic softly-bulged wool bedroll cylinder with rounded pinched end-caps
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, -length * 0.5),
    new THREE.Vector2(radius * 0.58, -length * 0.5),
    new THREE.Vector2(radius * 0.90, -length * 0.44),
    new THREE.Vector2(radius * 1.02, -length * 0.24),
    new THREE.Vector2(radius * 0.94, -length * 0.16), // subtle strap compression waist
    new THREE.Vector2(radius * 1.04, 0.0),
    new THREE.Vector2(radius * 0.94, length * 0.16),  // subtle strap compression waist
    new THREE.Vector2(radius * 1.02, length * 0.24),
    new THREE.Vector2(radius * 0.90, length * 0.44),
    new THREE.Vector2(radius * 0.58, length * 0.5),
    new THREE.Vector2(0.0, length * 0.5)
  ];
  const geom = new THREE.LatheGeometry(pts, 14);
  geom.rotateZ(Math.PI * 0.5);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Evaluates a point cleanly recessed INSIDE the catenary tent canopy slope so laminated
 * cedar arch ribs hug the olive canvas tightly from floor to ridge ferrule with ZERO spear poke-through!
 */
function evalInteriorTentArchPoint(side: -1 | 1, slopeT: number, z: number): THREE.Vector3 {
  const halfSpan = 1.18;
  const eaveX = halfSpan - 0.03;
  const eaveY = 0.42;
  const ridgeY = 1.44;
  const sagDepth = 0.056;
  const worstZSag = sagDepth * 0.38;

  const catSag =
    (Math.cosh((slopeT - 0.5) * 2.2) - Math.cosh(1.1)) / (1.0 - Math.cosh(1.1));
  const cx = side * (eaveX * (1.0 - slopeT) - sagDepth * 0.32 * catSag);
  const cy = eaveY + (ridgeY - eaveY) * slopeT - (sagDepth + worstZSag) * catSag;

  // Recess 4.8cm inward along slope normal + drop apex cleanly into forged brass ridge socket (y = 1.375)
  const apexDrop = 0.032 * Math.pow(slopeT, 2.0);
  const insetX = -side * 0.034 * (1.0 - 0.65 * Math.pow(slopeT, 3.0));
  const insetY = -0.036 - apexDrop;
  return new THREE.Vector3(cx + insetX, cy + insetY, z);
}

export function buildForestTentPod(texLib: PodPbrTextureLibrary): PodHandle {
  const group = new THREE.Group();
  group.name = 'pod-forest-tent';

  const segs = getSoftDetailSegments('balanced');
  const gi = createPodGIUniforms(4);

  const lampPos = new THREE.Vector3(-0.52, 0.49, -0.54);
  const winPos = new THREE.Vector3(0.10, 0.64, -1.14);

  gi.uGiLampPos.value.copy(lampPos);
  gi.uGiLampColor.value.setRGB(1.0, 0.53, 0.18); // 1850K warm bamboo camp lantern
  gi.uGiWindowPos.value.copy(winPos);
  gi.uGiWindowNormal.value.set(0, 0, 1);
  gi.uGiNightFloor.value.setRGB(0.14, 0.18, 0.15);
  gi.uGiRoomCenter.value.set(-0.02, 0.68, -0.26);
  gi.uGiRoomHalf.value.set(1.10, 0.76, 1.32);
  // Outside right-front sheltered rock campfire ember bed for back-wall canvas SSS
  gi.uGiEmberPos.value.set(0.62, 0.48, -1.48);

  setPodOccluders(gi, [
    [-0.52, 0.36, -0.54, 0.14],  // Lantern base on slatted crate
    [-0.37, 0.36, -0.43, 0.085], // Travel clock on crate
    [-0.43, 0.36, -0.70, 0.072], // Camp mug on crate
    [-0.26, 0.30, 0.38, 0.23],   // Camp pillow on pad
    [-0.14, 0.24, -0.22, 0.28],  // Sleeping bag crease
    [-0.48, 0.14, -0.56, 0.22],  // Slatted crate floor contact
    [0.66, 0.18, -0.52, 0.22],   // Right-side bushcraft rucksack contact
    [0.72, 0.12, -0.16, 0.20]    // Right-side folded blanket stack
  ]);

  // ---------------------------------------------------------------------------
  // Zero-Clone Shared PBR Materials
  // ---------------------------------------------------------------------------

  // Billowing catenary tent canopy (GPU vertex breeze + 1600K campfire ember SSS)
  const oliveCanopyMat = makeFabricMaterial(texLib, gi, {
    key: 'tent-canopy',
    color: 0x222e1d,
    roughness: 0.90,
    repeat: 11,
    sssWeight: 0.94,
    gpuTentBreeze: true,
    side: THREE.DoubleSide
  });

  // Static waxed olive-moss canvas (gables, stitched doorway hem, groundsheet, sleeping bag, rucksack)
  const staticCanvasMat = makeFabricMaterial(texLib, gi, {
    key: 'tent-static-canvas',
    color: 0x273422,
    roughness: 0.89,
    repeat: 9,
    sssWeight: 0.58,
    side: THREE.DoubleSide
  });

  // Warm russet-terracotta wool (folded diagonal throw, woven camp rug, right spare blankets, camp pillow)
  const woolThrowMat = makeFabricMaterial(texLib, gi, {
    key: 'tent-wool',
    color: 0x553827,
    roughness: 0.88,
    repeat: 8
  });

  // Saddle-brown vegetable-tanned leather (tie-back straps, barometer strap, rucksack straps, pouch, paracord)
  const leatherMat = makeLeatherMaterial(texLib, gi, {
    key: 'tent-leather',
    color: 0x442b1b,
    roughness: 0.78,
    repeat: 4.5,
    sheenBoost: 0.42
  });

  // Warm laminated cedar timber (ridge pole, exact-angle A-frame poles, 2 curved arch ribs, slatted crate, lantern wood)
  const cedarMat = makeCedarMaterial(texLib, gi, {
    key: 'tent-cedar',
    tint: 0xd4bb9c,
    repeatX: 4.5,
    repeatY: 4.5,
    roughness: 0.60
  });

  // Forged antique naval brass (pole ferrules, crate L-brackets, lantern bail/collar, barometer case, camp tin mugs)
  const brassMat = makeBrassMaterial(texLib, gi, {
    key: 'tent-brass',
    color: 0xc9964e,
    roughness: 0.28
  });

  // Dynamic hotspot materials (same GLSL permutation = 0 extra programs, per-hotspot hover glow!)
  const barometerControlMat = makeKnurledBrassMaterial(texLib, gi, {
    key: 'tent-baro-knurl',
    color: 0xd09c54,
    roughness: 0.28,
    repeat: 4.0
  });
  const flapToggleMat = makeCedarMaterial(texLib, gi, {
    key: 'tent-flap-toggle',
    tint: 0xe0c49e,
    repeatX: 3.0,
    repeatY: 2.0,
    roughness: 0.56
  });

  // Lantern warm fluted glass chimney (Dual-GI + warm 1850K emissive)
  const chimneyMat = enhancePodPhysicalMaterial(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xffc280),
      emissive: new THREE.Color(0xff8224),
      emissiveIntensity: 0.96,
      roughness: 0.28,
      metalness: 0.04
    }),
    gi,
    { directUniforms: texLib.directUniforms, giScale: 0.45 }
  );

  // ---------------------------------------------------------------------------
  // 1. Billowing Waxed Olive Canvas Canopy (GPU Vertex Breeze = 1 DC)
  // ---------------------------------------------------------------------------
  const canopyMesh = new THREE.Mesh(
    createCatenaryTentCanopyGeometry(1.18, 2.30, 1.38, 0.36, 0.056, segs.canopyU, segs.canopyV),
    oliveCanopyMat
  );
  canopyMesh.position.set(0, 0.06, 0.02);
  group.add(canopyMesh);

  // ---------------------------------------------------------------------------
  // 2. Collect All Static Structural & Craft Parts -> Merged by Material (5 DC!)
  // ---------------------------------------------------------------------------
  const staticParts: StaticMeshPart[] = [];

  const DOOR_W = 0.72;
  const DOOR_H = 0.64;

  // Lean chamfer presets preserve tactile beveled edges while keeping total triangles <= 26k!
  const BEVEL_LARGE = { bevelThickness: 0.008, bevelSize: 0.007, bevelSegments: 2, curveSegments: 5 } as const;
  const BEVEL_SLAT = { bevelThickness: 0.003, bevelSize: 0.0026, bevelSegments: 1, curveSegments: 2 } as const;
  const BEVEL_TINY = { bevelThickness: 0.0016, bevelSize: 0.0014, bevelSegments: 1, curveSegments: 2 } as const;

  // 2a. Tent Floor, Front & Rear A-Frame Gable Canvas Walls + Double-Stitched Rolled Canvas Doorway Hem (#8 FIX!)
  staticParts.push({
    geometry: createBeveledPanel(2.36, 2.32, 0.04, 0.03, BEVEL_LARGE),
    material: staticCanvasMat,
    position: [0, 0.06, 0.02],
    rotation: [Math.PI * 0.5, 0, 0]
  });

  staticParts.push({
    geometry: createTentGableWallGeometry(1.18, 0.42, 1.44, 0.032, {
      width: DOOR_W,
      height: DOOR_H,
      cx: winPos.x,
      cy: winPos.y
    }),
    material: staticCanvasMat,
    position: [0, 0, winPos.z + 0.015]
  });

  // Double-stitched waxed olive-canvas rolled hem collar (replaces #8 rigid wooden/plastic picture-frame!)
  const hemOuterPts = makeRoundedOctagonPoints(DOOR_W * 0.5 + 0.032, DOOR_H * 0.5 + 0.032, 0.34, 3);
  const hemShape = new THREE.Shape(hemOuterPts);
  const hemInnerPts = makeRoundedOctagonPoints(DOOR_W * 0.5 - 0.002, DOOR_H * 0.5 - 0.002, 0.34, 3).reverse();
  const hemHole = new THREE.Path(hemInnerPts);
  hemHole.closePath();
  hemShape.holes.push(hemHole);
  const hemGeom = new THREE.ExtrudeGeometry(hemShape, {
    depth: 0.012,
    bevelEnabled: true,
    bevelSegments: 1,
    bevelThickness: 0.005,
    bevelSize: 0.0045,
    curveSegments: 1
  });
  hemGeom.translate(0, 0, -0.006);
  applyMetricBoxUVs(hemGeom, 2.5);
  staticParts.push({
    geometry: hemGeom,
    material: staticCanvasMat,
    position: [winPos.x, winPos.y, winPos.z + 0.028]
  });

  // Stationary rolled canvas awning valance above doorway + 2 saddle-leather tie-back straps!
  const flapTopY = winPos.y + DOOR_H * 0.5 + 0.01;
  const valanceRollGeom = new THREE.CylinderGeometry(0.036, 0.036, DOOR_W + 0.06, 16);
  valanceRollGeom.rotateZ(Math.PI * 0.5);
  staticParts.push({
    geometry: valanceRollGeom,
    material: staticCanvasMat,
    position: [winPos.x, flapTopY + 0.026, winPos.z + 0.052]
  });

  const tieRingGeom = new THREE.TorusGeometry(0.0385, 0.0055, 6, 16);
  tieRingGeom.rotateY(Math.PI * 0.5);
  for (const tx of [winPos.x - 0.22, winPos.x + 0.22]) {
    staticParts.push({
      geometry: tieRingGeom,
      material: leatherMat,
      position: [tx, flapTopY + 0.026, winPos.z + 0.052]
    });
    staticParts.push({
      geometry: createBeveledPanel(0.014, 0.048, 0.005, 0.003, BEVEL_TINY),
      material: leatherMat,
      position: [tx, flapTopY - 0.018, winPos.z + 0.068]
    });
    // Small brass horn toggle button on each tie-back strap
    const toggleGeom = new THREE.CylinderGeometry(0.0045, 0.0045, 0.022, 8);
    toggleGeom.rotateZ(Math.PI * 0.5);
    staticParts.push({
      geometry: toggleGeom,
      material: brassMat,
      position: [tx, flapTopY - 0.005, winPos.z + 0.073]
    });
  }

  staticParts.push({
    geometry: createTentGableWallGeometry(1.18, 0.42, 1.44, 0.04),
    material: staticCanvasMat,
    position: [0, 0, 1.16]
  });

  // 2b. Chamfered Cedar Ridge Pole + 2 True-Catenary Curved Laminated Cedar Arch Ribs + Forged Brass Sockets!
  // Eliminates #20 straight-pole spear tips poking through the sagging tent canopy!
  const ridgeGeom = new THREE.CylinderGeometry(0.028, 0.030, 2.26, 14);
  ridgeGeom.rotateX(Math.PI * 0.5);
  staticParts.push({
    geometry: ridgeGeom,
    material: cedarMat,
    position: [0, 1.385, 0.01]
  });

  // Forged brass T-ferrules & ridge apex sockets cleanly cradling both curved cedar arch ribs
  const ferruleGeom = new THREE.CylinderGeometry(0.036, 0.036, 0.095, 14);
  ferruleGeom.rotateX(Math.PI * 0.5);
  const archSocketCollar = new THREE.CylinderGeometry(0.025, 0.027, 0.068, 12);

  for (const az of [-0.98, -0.18]) {
    const archPts: THREE.Vector3[] = [
      new THREE.Vector3(-1.08, 0.08, az),
      evalInteriorTentArchPoint(-1, 0.0, az),
      evalInteriorTentArchPoint(-1, 0.25, az),
      evalInteriorTentArchPoint(-1, 0.50, az),
      evalInteriorTentArchPoint(-1, 0.78, az),
      new THREE.Vector3(0.0, 1.365, az),
      evalInteriorTentArchPoint(1, 0.78, az),
      evalInteriorTentArchPoint(1, 0.50, az),
      evalInteriorTentArchPoint(1, 0.25, az),
      evalInteriorTentArchPoint(1, 0.0, az),
      new THREE.Vector3(1.08, 0.08, az)
    ];
    staticParts.push({
      geometry: createChamferedTubeElbowGeometry(archPts, 0.019, 18, 7),
      material: cedarMat
    });

    // Apex forged brass ridge ferrule & twin angled socket collars cleanly terminating the arch top
    staticParts.push({
      geometry: ferruleGeom,
      material: brassMat,
      position: [0, 1.375, az]
    });
    for (const side of [-1, 1] as const) {
      staticParts.push({
        geometry: archSocketCollar,
        material: brassMat,
        position: [side * 0.055, 1.345, az],
        rotation: [0, 0, side * 0.92]
      });
      // Brass eave knuckle ferrules
      staticParts.push({
        geometry: new THREE.CylinderGeometry(0.024, 0.024, 0.052, 10),
        material: brassMat,
        position: [side * 1.075, 0.385, az]
      });
    }
  }

  // 2c. Forged Brass Barometer Housing & Leather Strap Mounted Proudly on Front-Left Curved Cedar Arch Rib (#8/#20 FIX!)
  const baroRibPt = evalInteriorTentArchPoint(-1, 0.48, -0.98);
  const baroPos = new THREE.Vector3(baroRibPt.x + 0.024, baroRibPt.y - 0.006, baroRibPt.z + 0.032);
  const baroQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.08, 0.38, 0, 'YXZ'));
  const baroMat4 = new THREE.Matrix4().compose(baroPos, baroQuat, new THREE.Vector3(1, 1, 1));

  // Leather mounting strap wrapping cleanly around the front-left curved cedar arch rib
  const baroStrapGeom = new THREE.TorusGeometry(0.024, 0.0055, 6, 14);
  baroStrapGeom.rotateY(0.38);
  baroStrapGeom.rotateX(0.84);
  staticParts.push({
    geometry: baroStrapGeom,
    material: leatherMat,
    position: [baroRibPt.x, baroRibPt.y, baroRibPt.z]
  });

  // Forged brass barometer rear drum casing + suspension loop
  const baroCaseGeom = new THREE.CylinderGeometry(0.056, 0.060, 0.024, 24);
  baroCaseGeom.rotateX(Math.PI * 0.5);
  baroCaseGeom.translate(0, 0, -0.004);
  staticParts.push({
    geometry: baroCaseGeom,
    material: brassMat,
    matrix: baroMat4
  });
  const baroHangRing = new THREE.TorusGeometry(0.011, 0.0026, 6, 12);
  baroHangRing.translate(0, 0.066, -0.004);
  staticParts.push({
    geometry: baroHangRing,
    material: brassMat,
    matrix: baroMat4
  });

  // 2d. Slatted Mortise-and-Tenon Cedar Camp Crate + 8 Brass Corner L-Brackets!
  const crateOrigin = new THREE.Vector3(-0.48, 0.06, -0.56);
  const crateQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.22, 0));
  const crateMat4 = new THREE.Matrix4().compose(crateOrigin, crateQuat, new THREE.Vector3(1, 1, 1));

  const CRATE_W = 0.38;
  const CRATE_H = 0.29;
  const CRATE_D = 0.54;

  // Recessed dark interior liner box so slat gaps show rich shadow depth
  const crateInner = new THREE.BoxGeometry(CRATE_W - 0.06, CRATE_H - 0.05, CRATE_D - 0.06);
  crateInner.translate(0, CRATE_H * 0.5, 0);
  staticParts.push({ geometry: crateInner, material: staticCanvasMat, matrix: crateMat4 });

  // 4 corner posts + 8 forged brass corner L-brackets (crisp low-poly joinery!)
  const postGeom = new THREE.BoxGeometry(0.032, CRATE_H, 0.032);
  const brAGeom = new THREE.BoxGeometry(0.044, 0.022, 0.006);
  const brBGeom = new THREE.BoxGeometry(0.006, 0.022, 0.044);
  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      const p = postGeom.clone();
      p.translate(sx * (CRATE_W * 0.5 - 0.018), CRATE_H * 0.5, sz * (CRATE_D * 0.5 - 0.018));
      staticParts.push({ geometry: p, material: cedarMat, matrix: crateMat4 });

      for (const by of [0.032, CRATE_H - 0.034]) {
        const brA = brAGeom.clone();
        brA.translate(sx * (CRATE_W * 0.5 - 0.022), by, sz * (CRATE_D * 0.5 + 0.002));
        staticParts.push({ geometry: brA, material: brassMat, matrix: crateMat4 });
        const brB = brBGeom.clone();
        brB.translate(sx * (CRATE_W * 0.5 + 0.002), by, sz * (CRATE_D * 0.5 - 0.022));
        staticParts.push({ geometry: brB, material: brassMat, matrix: crateMat4 });
      }
    }
  }
  postGeom.dispose();
  brAGeom.dispose();
  brBGeom.dispose();

  // 3 spaced horizontal plank slats along each side face
  const slatSideBase = new THREE.BoxGeometry(0.014, 0.068, CRATE_D);
  const slatEndBase = new THREE.BoxGeometry(CRATE_W, 0.068, 0.014);
  for (const sy of [0.052, 0.145, 0.238]) {
    for (const sx of [-1, 1] as const) {
      const slatSide = slatSideBase.clone();
      slatSide.translate(sx * (CRATE_W * 0.5 - 0.007), sy, 0);
      staticParts.push({ geometry: slatSide, material: cedarMat, matrix: crateMat4 });
    }
    for (const sz of [-1, 1] as const) {
      const slatEnd = slatEndBase.clone();
      slatEnd.translate(0, sy, sz * (CRATE_D * 0.5 - 0.007));
      staticParts.push({ geometry: slatEnd, material: cedarMat, matrix: crateMat4 });
    }
  }
  slatSideBase.dispose();
  slatEndBase.dispose();

  // 4 spaced beveled top lid cedar planks (hero close-up surface!)
  const plankBase = createBeveledPanel(0.088, 0.020, CRATE_D + 0.02, 0.005, BEVEL_SLAT);
  for (let p = 0; p < 4; p++) {
    const px = -CRATE_W * 0.39 + (p / 3) * (CRATE_W * 0.78);
    const plank = plankBase.clone();
    plank.translate(px, CRATE_H + 0.010, 0);
    staticParts.push({ geometry: plank, material: cedarMat, matrix: crateMat4 });
  }
  plankBase.dispose();

  // 2e. Bamboo & Forged Brass 1850K Camp Lantern Stationary Craft Parts (Base, Cap, Collar, Finial, Curved Bail!)
  const lanternBasePos = new THREE.Vector3(-0.52, 0.36, -0.54);
  const lBase = new THREE.CylinderGeometry(0.056, 0.064, 0.036, 20);
  staticParts.push({ geometry: lBase, material: cedarMat, position: [lanternBasePos.x, 0.378, lanternBasePos.z] });
  const lRing = new THREE.CylinderGeometry(0.050, 0.054, 0.014, 20);
  staticParts.push({ geometry: lRing, material: brassMat, position: [lanternBasePos.x, 0.402, lanternBasePos.z] });
  const lCap = new THREE.ConeGeometry(0.072, 0.042, 22);
  staticParts.push({ geometry: lCap, material: cedarMat, position: [lanternBasePos.x, 0.540, lanternBasePos.z] });
  const lFinial = new THREE.SphereGeometry(0.010, 10, 8);
  staticParts.push({ geometry: lFinial, material: brassMat, position: [lanternBasePos.x, 0.565, lanternBasePos.z] });
  staticParts.push({
    geometry: createChamferedTubeElbowGeometry(
      [
        new THREE.Vector3(lanternBasePos.x - 0.055, 0.522, lanternBasePos.z),
        new THREE.Vector3(lanternBasePos.x - 0.066, 0.585, lanternBasePos.z + 0.025),
        new THREE.Vector3(lanternBasePos.x, 0.618, lanternBasePos.z + 0.036),
        new THREE.Vector3(lanternBasePos.x + 0.066, 0.585, lanternBasePos.z + 0.025),
        new THREE.Vector3(lanternBasePos.x + 0.055, 0.522, lanternBasePos.z)
      ],
      0.0032,
      14,
      6
    ),
    material: brassMat
  });

  // 2f. Travel Micro-Clock Housing & Brass Bezel (stationary parts merged!)
  const clockPos = new THREE.Vector3(-0.37, 0.36, -0.43);
  const clockTiltMat = new THREE.Matrix4().compose(
    new THREE.Vector3(-0.37, 0.36 + 0.032, -0.43),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.24, 0.58, 0, 'YXZ')),
    new THREE.Vector3(1, 1, 1)
  );
  staticParts.push({
    geometry: createBeveledPanel(0.126, 0.066, 0.040, 0.014, BEVEL_SLAT),
    material: cedarMat,
    matrix: clockTiltMat
  });
  const clockBezel = createBeveledWindowWall(
    0.118,
    0.058,
    0.008,
    { kind: 'roundRect', width: 0.100, height: 0.045, radius: 0.006 },
    { bevelThickness: 0.0022, bevelSize: 0.002, bevelSegments: 1, curveSegments: 4 }
  );
  clockBezel.translate(0, 0, 0.021);
  staticParts.push({
    geometry: clockBezel,
    material: brassMat,
    matrix: clockTiltMat
  });

  // 2g. Hand-Crafted Camp Mug on Crate + Overhead Paracord Ridge Loft with Hanging Tin Mug & Leather Pouch!
  const mugPos = new THREE.Vector3(-0.43, 0.36, -0.71);
  const mugMat4 = new THREE.Matrix4().compose(
    mugPos,
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -0.5, 0)),
    new THREE.Vector3(1, 1, 1)
  );
  staticParts.push({
    geometry: createCampMugBodyGeometry(0.040, 0.086),
    material: brassMat,
    matrix: mugMat4
  });
  staticParts.push({
    geometry: createChamferedTubeElbowGeometry(
      [
        new THREE.Vector3(0.037, 0.066, 0),
        new THREE.Vector3(0.060, 0.063, 0),
        new THREE.Vector3(0.063, 0.040, 0),
        new THREE.Vector3(0.057, 0.021, 0),
        new THREE.Vector3(0.037, 0.020, 0)
      ],
      0.0056,
      12,
      6
    ),
    material: brassMat,
    matrix: mugMat4
  });
  const teaDisc = new THREE.CircleGeometry(0.033, 18);
  teaDisc.rotateX(-Math.PI * 0.5);
  teaDisc.translate(0, 0.067, 0);
  staticParts.push({ geometry: teaDisc, material: leatherMat, matrix: mugMat4 });

  // Overhead paracord ridge gear line + hanging camp tin mug + small leather gear pouch!
  staticParts.push({
    geometry: createChamferedTubeElbowGeometry(
      [
        new THREE.Vector3(0.0, 1.35, -0.94),
        new THREE.Vector3(0.0, 1.29, -0.56),
        new THREE.Vector3(0.0, 1.28, -0.18),
        new THREE.Vector3(0.0, 1.33, 0.32)
      ],
      0.0034,
      14,
      6
    ),
    material: leatherMat
  });

  // Hanging tin camp mug suspended off ridge line (visible in hero upper & canopy views!)
  const hangMugMat4 = new THREE.Matrix4().compose(
    new THREE.Vector3(0.14, 1.15, -0.78),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0.18, 0.45, -0.22)),
    new THREE.Vector3(0.86, 0.86, 0.86)
  );
  staticParts.push({
    geometry: createCampMugBodyGeometry(0.038, 0.082),
    material: brassMat,
    matrix: hangMugMat4
  });
  // Hanging small saddle-leather trail pouch along ridge line
  staticParts.push({
    geometry: createBeveledPanel(0.072, 0.095, 0.034, 0.014, BEVEL_SLAT),
    material: leatherMat,
    position: [-0.03, 1.21, -0.36],
    rotation: [0.06, 0.35, 0.14]
  });

  // 2h. Woven Wool Ground Rug, Insulated Sleep Pad, Down Sleeping Bag, Russet Throw & Camp Pillow
  staticParts.push({
    geometry: createBeveledPanel(1.52, 1.98, 0.018, 0.024, BEVEL_SLAT),
    material: woolThrowMat,
    position: [0.04, 0.076, -0.14],
    rotation: [Math.PI * 0.5, 0, 0]
  });

  staticParts.push({
    geometry: createBeveledPanel(1.06, 1.92, 0.09, 0.036, BEVEL_LARGE),
    material: staticCanvasMat,
    position: [-0.14, 0.14, -0.08],
    rotation: [Math.PI * 0.5, 0, 0]
  });

  staticParts.push({
    geometry: createQuiltedDuvetGeometry(1.08, 1.44, 0.135, 'sleepingBag', segs.duvetSegs, segs.duvetSegs, 8.9),
    material: staticCanvasMat,
    position: [-0.14, 0.21, -0.22]
  });

  staticParts.push({
    geometry: createQuiltedDuvetGeometry(
      0.96,
      0.82,
      0.075,
      'baffle',
      Math.round(segs.duvetSegs * 0.55),
      Math.round(segs.duvetSegs * 0.50),
      11.3
    ),
    material: woolThrowMat,
    position: [-0.16, 0.275, -0.02],
    rotation: [0, 0.12, 0]
  });

  staticParts.push({
    geometry: createPlushPillowGeometry(0.56, 0.36, 0.15, segs.pillowSegs, 4.2),
    material: woolThrowMat,
    position: [-0.26, 0.295, 0.38],
    rotation: [0, 0.18, 0]
  });

  // 2i. Right-Side Composition Balance: Tapered Organic Waxed-Canvas Bushcraft Pack + Leather-Strapped Wool Bedroll!
  const packOrigin = new THREE.Vector3(0.68, 0.24, -0.68);
  const packQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.12, -0.58, 0.08, 'YXZ'));
  const packMat4 = new THREE.Matrix4().compose(packOrigin, packQuat, new THREE.Vector3(1, 1, 1));

  staticParts.push({
    geometry: createRucksackBodyGeometry(),
    material: staticCanvasMat,
    matrix: packMat4
  });

  // Soft leather drawstring neck collar + twin vertical saddle-leather harness straps & brass roller buckles
  const packCollar = new THREE.TorusGeometry(0.11, 0.009, 6, 16);
  packCollar.rotateX(Math.PI * 0.5);
  packCollar.translate(0, 0.075, 0.005);
  staticParts.push({ geometry: packCollar, material: leatherMat, matrix: packMat4 });

  for (const sx of [-0.068, 0.068]) {
    const strap = new THREE.BoxGeometry(0.020, 0.26, 0.008);
    strap.translate(sx, -0.01, 0.112);
    staticParts.push({ geometry: strap, material: leatherMat, matrix: packMat4 });

    const buckle = new THREE.BoxGeometry(0.028, 0.024, 0.012);
    buckle.translate(sx, -0.03, 0.118);
    staticParts.push({ geometry: buckle, material: brassMat, matrix: packMat4 });
  }

  // Organic rolled wool camp bedroll resting naturally beside the pack with twin leather cinch belts (#20 polish!)
  const rollOrigin = new THREE.Vector3(0.76, 0.165, -0.32);
  const rollQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -1.18, 0));
  const rollMat4 = new THREE.Matrix4().compose(rollOrigin, rollQuat, new THREE.Vector3(1, 1, 1));

  staticParts.push({
    geometry: createRolledBedrollGeometry(0.088, 0.44),
    material: woolThrowMat,
    matrix: rollMat4
  });
  const bedrollBeltGeom = new THREE.TorusGeometry(0.086, 0.0085, 5, 14);
  bedrollBeltGeom.rotateY(Math.PI * 0.5);
  for (const bx of [-0.075, 0.075]) {
    const belt = bedrollBeltGeom.clone();
    belt.translate(bx, 0, 0);
    staticParts.push({ geometry: belt, material: leatherMat, matrix: rollMat4 });

    const beltBuckle = new THREE.BoxGeometry(0.018, 0.022, 0.010);
    beltBuckle.translate(bx, 0.086, 0.018);
    staticParts.push({ geometry: beltBuckle, material: brassMat, matrix: rollMat4 });
  }
  bedrollBeltGeom.dispose();

  const staticGroup = mergeStaticByMaterial(staticParts, {
    namePrefix: 'tent-static',
    disposeInputs: true
  });
  group.add(staticGroup);

  // ---------------------------------------------------------------------------
  // 3. InstancedMesh Craft Micro-Details (20 Doorway Grommets + 34 Brass Hardware = 2 DC!)
  // ---------------------------------------------------------------------------

  // 3a. 20 Forged Brass Doorway Grommets following exact rounded-octagon stitched canvas hem!
  const octPts = makeRoundedOctagonPoints(DOOR_W * 0.5 + 0.020, DOOR_H * 0.5 + 0.020, 0.34, 4, winPos.x, winPos.y);
  const grommetTransforms: InstanceTransform[] = [];
  const GROMMET_COUNT = 20;
  for (let i = 0; i < GROMMET_COUNT; i++) {
    const idx = Math.floor((i / GROMMET_COUNT) * octPts.length) % octPts.length;
    const pt = octPts[idx]!;
    grommetTransforms.push({
      position: [pt.x, pt.y, winPos.z + 0.041]
    });
  }
  const grommetGeom = new THREE.TorusGeometry(0.011, 0.0028, 4, 9);
  grommetGeom.computeVertexNormals();
  const grommetInst = buildInstancedDetail(
    grommetGeom,
    brassMat,
    grommetTransforms,
    { name: 'tent-grommets-inst' }
  );
  group.add(grommetInst);

  // 3b. 34 Instanced Brass Micro-Parts: 24 Crate/Pack Rivets + 4 Lantern Guard Rods + 6 Ridge S-Hooks!
  const hwTransforms: InstanceTransform[] = [];
  const tmpLocal = new THREE.Vector3();

  // 16 Crate L-bracket rivets (2 per each of the 8 corner brackets)
  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      for (const by of [0.032, CRATE_H - 0.034]) {
        tmpLocal.set(sx * (CRATE_W * 0.5 - 0.024), by, sz * (CRATE_D * 0.5 + 0.006)).applyMatrix4(crateMat4);
        hwTransforms.push({
          position: [tmpLocal.x, tmpLocal.y, tmpLocal.z],
          rotation: [Math.PI * 0.5, 0.22, 0],
          scale: [1.0, 0.8, 1.0]
        });
        tmpLocal.set(sx * (CRATE_W * 0.5 + 0.006), by, sz * (CRATE_D * 0.5 - 0.024)).applyMatrix4(crateMat4);
        hwTransforms.push({
          position: [tmpLocal.x, tmpLocal.y, tmpLocal.z],
          rotation: [0, 0.22, Math.PI * 0.5],
          scale: [1.0, 0.8, 1.0]
        });
      }
    }
  }

  // 8 Rucksack & leather tie-strap rivets
  for (const sx of [-0.068, 0.068]) {
    for (const ry of [0.06, -0.09]) {
      tmpLocal.set(sx, ry, 0.118).applyMatrix4(packMat4);
      hwTransforms.push({
        position: [tmpLocal.x, tmpLocal.y, tmpLocal.z],
        rotation: [Math.PI * 0.5, -0.58, 0],
        scale: [1.0, 0.85, 1.0]
      });
    }
  }
  for (const tx of [winPos.x - 0.22, winPos.x + 0.22]) {
    for (const ry of [flapTopY - 0.024, flapTopY - 0.036]) {
      hwTransforms.push({
        position: [tx, ry, winPos.z + 0.072],
        rotation: [Math.PI * 0.5, 0, 0],
        scale: [0.95, 0.75, 0.95]
      });
    }
  }

  // 4 Bamboo Lantern Vertical Brass Guard Rods
  for (let r = 0; r < 4; r++) {
    const a = (r / 4) * Math.PI * 2 + 0.4;
    hwTransforms.push({
      position: [lanternBasePos.x + Math.cos(a) * 0.049, 0.465, lanternBasePos.z + Math.sin(a) * 0.049],
      scale: [0.72, 24.0, 0.72]
    });
  }

  // 6 Overhead Paracord Ridge S-Hook Brass Clips
  for (let h = 0; h < 6; h++) {
    const hz = THREE.MathUtils.lerp(-0.84, 0.18, h / 5);
    const hy = 1.29 + 0.025 * Math.pow((hz + 0.35) / 0.6, 2.0);
    hwTransforms.push({
      position: [0.0, hy - 0.012, hz],
      scale: [0.85, 3.6, 0.85]
    });
  }

  const rivetPinGeom = new THREE.CylinderGeometry(0.0038, 0.0042, 0.0052, 8);
  const brassHardwareInst = buildInstancedDetail(rivetPinGeom, brassMat, hwTransforms, {
    name: 'tent-brass-hw-inst'
  });
  group.add(brassHardwareInst);

  // ---------------------------------------------------------------------------
  // 4. Single Merged Decal Atlas (256x256 Barometer Dial + Crate Brand Stencil = 1 DC!)
  // ---------------------------------------------------------------------------
  const decalTex = createTentDecalAtlasTexture();
  const decalMat = applyDirectEyeSafeHook(
    new THREE.MeshBasicMaterial({ map: decalTex, toneMapped: false }),
    texLib.directUniforms
  );

  // Barometer circular dial (top 256x256 -> V in [64/320, 1.0])
  const baroDialGeom = remapGeometrySubUV(new THREE.CircleGeometry(0.048, 36), 0, 64 / 320, 1, 1);
  baroDialGeom.translate(0, 0, 0.0095);

  // Crate wood-burned stencil on right sleeper-facing middle slat (bottom 256x64 -> V in [0, 64/320])
  const crateStencilGeom = remapGeometrySubUV(new THREE.PlaneGeometry(0.24, 0.056), 0, 0, 1, 64 / 320);
  crateStencilGeom.rotateY(Math.PI * 0.5);
  crateStencilGeom.translate(CRATE_W * 0.5 + 0.002, 0.145, 0.02);

  const decalAtlasGroup = mergeStaticByMaterial(
    [
      { geometry: baroDialGeom, material: decalMat, matrix: baroMat4 },
      { geometry: crateStencilGeom, material: decalMat, matrix: crateMat4 }
    ],
    { namePrefix: 'tent-decal-atlas', disposeInputs: true }
  );
  group.add(decalAtlasGroup);

  // ---------------------------------------------------------------------------
  // 5. Exterior Misty Silver-Fir Forest & 1600K Campfire Portal + Single-Draw Steam
  // ---------------------------------------------------------------------------
  const portalUniforms = createPortalUniforms({
    origin: new THREE.Vector3(winPos.x, winPos.y, winPos.z - 0.02),
    right: new THREE.Vector3(1, 0, 0),
    up: new THREE.Vector3(0, 1, 0),
    forward: new THREE.Vector3(0, 0, -1),
    halfWidth: DOOR_W * 0.5,
    halfHeight: DOOR_H * 0.5,
    lampPos,
    isCircular: false,
    quality: 1.0,
    directUniforms: texLib.directUniforms
  });
  const portalMat = createWindowPortalMaterial('tent', portalUniforms);
  const portalMesh = new THREE.Mesh(new THREE.PlaneGeometry(DOOR_W + 0.04, DOOR_H + 0.04), portalMat);
  portalMesh.position.set(winPos.x, winPos.y, winPos.z - 0.02);
  group.add(portalMesh);

  const steam = createPeriodicMugSteam(4, texLib.directUniforms);
  steam.group.position.set(mugPos.x, mugPos.y + 0.072, mugPos.z);
  group.add(steam.group);

  // ---------------------------------------------------------------------------
  // 6. Dynamic Interactive Hotspots (Lamp Chimney, Storm Flap Toggle, Barometer Ring+Needle, Clock!)
  // ---------------------------------------------------------------------------

  // 6a. Lamp Hotspot: Fluted Glowing Glass Chimney (1 DC!) + Balanced Warm Halo (1 DC!)
  const chimneyGeom = new THREE.CylinderGeometry(0.041, 0.045, 0.118, 28, 2);
  const cPos = chimneyGeom.getAttribute('position');
  for (let i = 0; i < cPos.count; i++) {
    const x = cPos.getX(i);
    const z = cPos.getZ(i);
    const r = Math.hypot(x, z);
    if (r > 0.02) {
      const ang = Math.atan2(z, x);
      const flute = 1.0 + 0.026 * Math.cos(ang * 14.0);
      cPos.setX(i, x * flute);
      cPos.setZ(i, z * flute);
    }
  }
  chimneyGeom.computeVertexNormals();

  const lanternChimney = new THREE.Mesh(chimneyGeom, chimneyMat);
  lanternChimney.position.set(lanternBasePos.x, 0.466, lanternBasePos.z);
  group.add(lanternChimney);

  const lampHalo = createWarmLampHalo(texLib, {
    color: 0xff8a28,
    radius: 0.25,
    maxOpacity: 0.26
  });
  lampHalo.mesh.position.set(lanternBasePos.x, 0.47, lanternBasePos.z);
  group.add(lampHalo.mesh);

  // 6b. Curtain Hotspot: Roll-Up Waxed Canvas Storm Flap (0 DC when open!) + Weighted Cedar Pull Toggle (1 DC!)
  const stormFlapMesh = new THREE.Mesh(
    createPleatedShadeGeometry(DOOR_W + 0.03, DOOR_H + 0.03, 0.010, 6, 32, 16),
    staticCanvasMat
  );
  stormFlapMesh.position.set(winPos.x, flapTopY, winPos.z + 0.044);
  stormFlapMesh.visible = false;
  group.add(stormFlapMesh);

  const flapToggleBar = new THREE.Mesh(
    createBeveledPanel(DOOR_W + 0.04, 0.024, 0.022, 0.007, BEVEL_SLAT),
    flapToggleMat
  );
  flapToggleBar.position.set(winPos.x, flapTopY - 0.004, winPos.z + 0.056);
  group.add(flapToggleBar);

  // 6c. Weather Hotspot: Rotating Knurled Brass Barometer Bezel + Integrated Tapered Pointer Needle (1 DC!)
  const baroControlGroup = new THREE.Group();
  baroControlGroup.position.copy(baroPos);
  baroControlGroup.quaternion.copy(baroQuat);

  const knurledBezelRing = new THREE.TorusGeometry(0.052, 0.0072, 8, 28);
  knurledBezelRing.translate(0, 0, 0.010);

  // Tapered antique barometer needle extending from hub cap (pointing up at angle 0)
  const needleShape = new THREE.Shape();
  needleShape.moveTo(-0.0022, -0.010);
  needleShape.lineTo(0.0022, -0.010);
  needleShape.lineTo(0.0026, 0.0);
  needleShape.lineTo(0.0008, 0.038);
  needleShape.lineTo(-0.0008, 0.038);
  needleShape.lineTo(-0.0026, 0.0);
  needleShape.closePath();
  const needleGeom = new THREE.ExtrudeGeometry(needleShape, {
    depth: 0.0020,
    bevelEnabled: true,
    bevelThickness: 0.0005,
    bevelSize: 0.0004,
    bevelSegments: 1
  });
  needleGeom.translate(0, 0, 0.0125);

  const centerHub = createKnurledKnobGeometry(0.0068, 0.0055, 8);
  centerHub.rotateX(Math.PI * 0.5);
  centerHub.translate(0, 0, 0.014);

  const baroControlMerged = mergeStaticByMaterial(
    [
      { geometry: knurledBezelRing, material: barometerControlMat },
      { geometry: needleGeom, material: barometerControlMat },
      { geometry: centerHub, material: barometerControlMat }
    ],
    { namePrefix: 'tent-barometer-control', disposeInputs: true }
  );
  baroControlGroup.add(baroControlMerged);
  group.add(baroControlGroup);

  // 6d. Clock Hotspot: Compact Travel 1900K Micro-Clock Screen (1 DC!)
  const clockDisplay = new BedsideClockDisplay(texLib.directUniforms);
  const clockScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.102, 0.047), clockDisplay.material);
  clockScreen.applyMatrix4(
    new THREE.Matrix4().makeTranslation(0, 0, 0.022).premultiply(clockTiltMat)
  );
  group.add(clockScreen);

  // ---------------------------------------------------------------------------
  // 7. Physical Lights (NO white AmbientLight! Max 2 PointLights; 1 on eco!)
  // ---------------------------------------------------------------------------
  const lanternLight = new THREE.PointLight(0xff8429, 1.05, 3.3, 1.72);
  lanternLight.position.set(-0.48, 0.52, -0.50);
  group.add(lanternLight);

  const valleyLight = new THREE.PointLight(0x52726c, 0.44, 3.5, 1.5);
  valleyLight.position.set(winPos.x, winPos.y, winPos.z + 0.22);
  group.add(valleyLight);

  // ---------------------------------------------------------------------------
  // 8. Curated Collision-Checked Camera Presets (#5), Bounds & Enriched Hotspots
  // ---------------------------------------------------------------------------
  const defaultEye = new THREE.Vector3(-0.24, 0.65, 0.44);
  const defaultTarget = new THREE.Vector3(0.06, 0.62, -1.08);

  const presets: readonly PodCameraPreset[] = [
    {
      id: 'hero',
      label: '营帐全景',
      shortLabel: '全景',
      description: '双坡帆布庇护主景：红褐羊毛毯、竹铜暖灯木箱与门外雨林篝火',
      eye: defaultEye.clone(),
      target: defaultTarget.clone(),
      fovLandscape: 45,
      fovPortrait: 55
    },
    {
      id: 'portal',
      label: '林雨篝火',
      shortLabel: '篝火',
      description: '聚焦门帘檐下垂滴水珠、三层林间雨幕与岩檐下 1600K 跳动余烬',
      eye: new THREE.Vector3(0.04, 0.64, -0.24),
      target: new THREE.Vector3(0.12, 0.60, -1.14),
      fovLandscape: 38,
      fovPortrait: 48
    },
    {
      id: 'craft',
      label: '木箱暖灯',
      shortLabel: '暖灯',
      description: '露营器物静景：竹编黄铜丝灯、榫卯板条木箱、冒热气铜杯与旅行微钟',
      eye: new THREE.Vector3(0.14, 0.66, -0.04),
      target: new THREE.Vector3(-0.46, 0.44, -0.56),
      fovLandscape: 36,
      fovPortrait: 46
    },
    {
      id: 'canopy',
      label: '帆布脊梁',
      shortLabel: '脊梁',
      description: '低姿仰望随风微息的上蜡悬链帆布、雪松脊梁、吊绳小杯与篝火背透红晕',
      eye: new THREE.Vector3(-0.10, 0.46, 0.48),
      target: new THREE.Vector3(0.06, 1.18, -0.62),
      fovLandscape: 50,
      fovPortrait: 58
    }
  ];

  // Tight A-frame interior bounds so pan/dolly never clip the pitched olive canvas slopes!
  const cameraBounds = new THREE.Box3(
    new THREE.Vector3(-0.42, 0.42, -0.45),
    new THREE.Vector3(0.42, 1.02, 0.78)
  );

  const hotspots: InteractiveHotspot[] = [
    {
      key: 'lamp',
      mesh: lanternChimney,
      label: '竹铜露营暖灯',
      actionHint: '点击切换暖灯亮度档位',
      focusEye: new THREE.Vector3(0.10, 0.64, -0.06),
      focusTarget: new THREE.Vector3(-0.52, 0.47, -0.54)
    },
    {
      key: 'curtain',
      mesh: flapToggleBar,
      label: '防雨帆布卷帘',
      actionHint: '上下拖拽调节防雨遮光与隔音',
      dragAxis: 'vertical',
      dragSign: 1,
      focusEye: new THREE.Vector3(-0.02, 0.68, -0.18),
      focusTarget: new THREE.Vector3(0.10, 0.72, -1.10)
    },
    {
      key: 'weather',
      mesh: baroControlGroup,
      label: '黄铜营地气压表',
      actionHint: '点击切换深林雾雨风势档位',
      focusEye: new THREE.Vector3(-0.06, 0.78, -0.26),
      focusTarget: baroPos.clone()
    },
    {
      key: 'clock',
      mesh: clockScreen,
      label: '木箱旅行微钟',
      actionHint: '点击切换时间 / 倒计时 / 熄屏',
      focusEye: new THREE.Vector3(0.02, 0.58, -0.02),
      focusTarget: clockPos.clone()
    }
  ];

  const feedback: PodFeedbackLight = {
    windowBounceColor: new THREE.Color(0.05, 0.07, 0.07),
    windowBounceStrength: 0.85,
    causticStrength: 0,
    sweepPhase: 0,
    sweepStrength: 0,
    emberStrength: 0.78
  };

  let activeTier: GpuQualityTier = 'balanced';

  const setQualityTier = (tier: GpuQualityTier): void => {
    activeTier = tier;
    const qVal = tier === 'eco' ? 0.0 : tier === 'ultra' ? 2.0 : 1.0;
    gi.uGiQuality.value = qVal;
    portalUniforms.uQuality.value = qVal;
    valleyLight.visible = tier !== 'eco';
    if (tier !== 'balanced') {
      lampHalo.mesh.visible = false;
    }
  };

  return {
    id: 'tent',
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
      void _cameraWorldPos;
      const safeDur = Math.max(loopDur, 0.001);
      const rawPhase = (timeSec / safeDur) % 1;
      const phase = rawPhase < 0 ? rawPhase + 1 : rawPhase;
      const theta = phase * Math.PI * 2;

      const lampLvl = Math.max(0, Math.min(1, roomProps.lampLevel));
      const curtain = Math.max(0, Math.min(1, roomProps.curtainClose));
      const weather = Math.max(0, Math.min(1, roomProps.weatherIntensity));

      evaluatePortalLightFeedback('tent', timeSec, safeDur, weather, state.lowEnergy, feedback);

      // Zero-CPU GPU vertex shader breeze billowing (exact 30s closure, disabled in dim mode)
      gi.uGiTentBreezeAmp.value = state.dimming > 0.25 ? 0.0015 + 0.0012 * weather : 0.0;

      // Unroll canvas storm door flap cleanly from beneath the stationary tied valance!
      const minFlap = 0.02;
      const effFlap = minFlap + (1.0 - minFlap) * curtain;
      stormFlapMesh.scale.y = effFlap;
      stormFlapMesh.visible = curtain > 0.02;
      flapToggleBar.position.y = flapTopY - 0.004 - (DOOR_H + 0.02) * curtain;

      // Rotate forged brass barometer pointer/bezel clockwise: MIST (left +110 deg) -> RAIN (top 0) -> STORM (right -110 deg)
      baroControlMerged.rotation.z =
        THREE.MathUtils.lerp(1.92, -1.92, weather) + 0.022 * Math.sin(theta * 2.0);

      // Subtle warm hover highlight pulse (zero allocations!)
      const hoverPulse = 0.65 + 0.35 * Math.sin(theta * 10.0);
      const hoverLamp = hoveredKey === 'lamp' ? hoverPulse : 0.0;
      const hoverCurtain = hoveredKey === 'curtain' ? hoverPulse : 0.0;
      const hoverWeather = hoveredKey === 'weather' ? hoverPulse : 0.0;
      const hoverClock = hoveredKey === 'clock' ? hoverPulse : 0.0;

      // Update 1850K bamboo camp lantern glow & balanced warm halo
      const lanternFlicker = 0.95 + 0.035 * Math.cos(theta * 2.0) + 0.015 * Math.sin(theta * 5.0);
      lanternLight.intensity = 0.72 * lampLvl * lanternFlicker;
      chimneyMat.emissiveIntensity = 0.06 + 0.96 * lampLvl * lanternFlicker + 0.22 * hoverLamp;

      if (activeTier === 'balanced') {
        lampHalo.setIntensity(lampLvl * lanternFlicker * (1.0 + 0.14 * hoverLamp));
      } else {
        lampHalo.mesh.visible = false;
      }

      // Per-hotspot gentle warm hover feedback
      barometerControlMat.emissive.setRGB(0.28 * hoverWeather, 0.15 * hoverWeather, 0.04 * hoverWeather);
      flapToggleMat.emissive.setRGB(0.24 * hoverCurtain, 0.13 * hoverCurtain, 0.04 * hoverCurtain);
      clockScreen.scale.setScalar(1.0 + 0.025 * hoverClock);

      steam.update(phase, lampLvl);

      // Update valley opening light & 1600K campfire ember SSS uniforms
      const openGain = 1.0 - 0.90 * curtain;
      valleyLight.color.copy(feedback.windowBounceColor);
      valleyLight.intensity = 0.95 * openGain;

      gi.uGiLampLevel.value = lampLvl * lanternFlicker;
      gi.uGiCurtainClose.value = curtain;
      gi.uGiWindowColor.value.copy(feedback.windowBounceColor);
      gi.uGiPhase.value = phase;
      gi.uGiEmberStrength.value = feedback.emberStrength;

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
      steam.dispose();
      lampHalo.dispose();
      portalMat.dispose();
      decalTex.dispose();
      decalMat.dispose();
      chimneyMat.dispose();
      disposePodObject3D(group);
    }
  };
}
