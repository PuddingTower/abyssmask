/**
 * orbitalPod.ts
 * Pod 3: Low-Earth-Orbit Zero-G Sleeping Cocoon (轨道太空睡眠舱) — V5 Craft & GPU Upgrade
 *
 * Craft & Visual Fixes (#5 + #8):
 *   - Eliminates severe #8 shadow crush via balanced satin-titanium + quilted acoustic felt-leather
 *     + perforated ECLSS ventilation panels + calibrated Dual-Basis Soft GI dark floor.
 *   - Replaces lone wall glare blob with a sculpted, articulated cantilevered 1900K reading lamp
 *     (brushed titanium swan-neck arm, copper bezel, frosted amber diffuser, balanced-tier warm halo)
 *     paired with a recessed armrest linear touch-dimmer bar & 8 live instanced LED pips.
 *   - Eliminates #8 right-bezel orange aliasing slivers via a 3-step matte-charcoal optical baffle
 *     tunnel (low metalness, high matte roughness + geometric specular AA).
 *   - Uses dedicated lightweight 'spaceSkylight' shader for the 25-deg overhead skylight (zero duplicate
 *     Earth/FBM shader cost!) and completes the upper-right chamfer & full ceiling surround.
 *   - Adds dual anodized-copper EVA assist handles, arched zero-G sleeping bag restraint straps with
 *     quick-release buckles, docked sleep eyemask tray, 48 instanced titanium/copper fasteners & clips,
 *     12 instanced telemetry/dimmer pips, and a single merged LEO telemetry + Cupola scale decal atlas.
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
  createChamferedTubeElbowGeometry,
  createKnurledKnobGeometry,
  createPlushPillowGeometry,
  createQuiltedDuvetGeometry,
  getSoftDetailSegments,
  makeRoundedOctagonPoints,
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
  enhancePodPhysicalMaterial,
  makeBrassMaterial,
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

function createOrbitalDecalAtlasTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Top region (y: 0..112): LEO Orbital Telemetry Strip for armrest console
    ctx.fillStyle = '#070c11';
    ctx.fillRect(0, 0, 256, 112);
    ctx.strokeStyle = 'rgba(110, 152, 174, 0.24)';
    ctx.lineWidth = 2;
    ctx.strokeRect(4, 4, 248, 104);

    // Curved Earth horizon & orbital track arc
    ctx.strokeStyle = 'rgba(84, 174, 184, 0.56)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(128, 134, 96, Math.PI * 1.18, Math.PI * 1.82);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(235, 148, 66, 0.78)';
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.arc(128, 134, 110, Math.PI * 1.21, Math.PI * 1.79);
    ctx.stroke();
    ctx.setLineDash([]);

    // Orbital craft pip
    ctx.fillStyle = '#f4a858';
    ctx.beginPath();
    ctx.arc(162, 29, 4.5, 0, Math.PI * 2);
    ctx.fill();

    // Crisp monochrome telemetry lines
    ctx.fillStyle = 'rgba(232, 186, 132, 0.90)';
    ctx.font = 'bold 14px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText('LEO 408 KM · INC 51.6°', 14, 78);
    ctx.fillStyle = 'rgba(116, 186, 196, 0.80)';
    ctx.font = '600 12px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText('101.3 kPa · O2 21% · SHIELD', 14, 98);

    // Bottom region (y: 112..192): Laser-etched Cupola Bay-2 Pitch & Degree Scale
    ctx.fillStyle = '#141a20';
    ctx.fillRect(0, 112, 256, 80);
    ctx.strokeStyle = 'rgba(208, 150, 92, 0.42)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(16, 144);
    ctx.lineTo(240, 144);
    ctx.stroke();

    for (let i = 0; i <= 12; i++) {
      const tx = 20 + (i / 12) * 216;
      const major = i % 3 === 0;
      ctx.strokeStyle = major ? 'rgba(235, 166, 98, 0.78)' : 'rgba(130, 168, 182, 0.44)';
      ctx.lineWidth = major ? 2 : 1.2;
      ctx.beginPath();
      ctx.moveTo(tx, 144);
      ctx.lineTo(tx, major ? 128 : 135);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(220, 174, 122, 0.82)';
    ctx.font = '600 13px ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('CUPOLA BAY-2   -15°   0°   +15°', 128, 172);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function setPlaneSubUV(
  geom: THREE.PlaneGeometry,
  u0: number,
  v0: number,
  u1: number,
  v1: number
): THREE.PlaneGeometry {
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

function createLeanOctagonRingGeometry(
  innerWidth: number,
  innerHeight: number,
  ribThickness: number,
  depth: number,
  bevelThickness = 0.007,
  bevelSegments = 2,
  cornerSmoothSegs = 3
): THREE.BufferGeometry {
  const bThick = Math.min(0.010, Math.max(0.004, bevelThickness));
  const bSize = bThick * 0.85;
  const coreDepth = Math.max(0.004, depth - bThick * 2);
  const outW = innerWidth + ribThickness * 2 - bSize * 2;
  const outH = innerHeight + ribThickness * 2 - bSize * 2;
  const inW = innerWidth + bSize * 2;
  const inH = innerHeight + bSize * 2;

  const outerPts = makeRoundedOctagonPoints(outW * 0.5, outH * 0.5, 0.30, cornerSmoothSegs);
  const shape = new THREE.Shape(outerPts);
  const innerPts = makeRoundedOctagonPoints(inW * 0.5, inH * 0.5, 0.30, cornerSmoothSegs).reverse();
  const hole = new THREE.Path(innerPts);
  hole.closePath();
  shape.holes.push(hole);

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: coreDepth,
    bevelEnabled: true,
    bevelSegments,
    bevelThickness: bThick,
    bevelSize: bSize,
    curveSegments: 1
  });
  geom.translate(0, 0, -coreDepth * 0.5);
  return applyMetricBoxUVs(geom, 2.4);
}

export function buildOrbitalPod(texLib: PodPbrTextureLibrary): PodHandle {
  const group = new THREE.Group();
  group.name = 'pod-orbital-cocoon';

  const segs = getSoftDetailSegments('balanced');
  const gi = createPodGIUniforms(3);

  // Physical reading lamp emitter sits visibly on the left articulated arm head!
  const lampPos = new THREE.Vector3(-0.46, 0.89, -0.64);
  const winPos = new THREE.Vector3(0.18, 0.82, -1.12);

  gi.uGiLampPos.value.copy(lampPos);
  gi.uGiLampColor.value.setRGB(1.0, 0.56, 0.21); // 1900K warm reading sconce & armrest trough
  gi.uGiWindowPos.value.copy(winPos);
  gi.uGiWindowNormal.value.set(0, -0.10, 0.995);
  // Subtle lifted nocturnal slate floor prevents #8 pure-#000 shadow crush on ribs & ceiling!
  gi.uGiNightFloor.value.setRGB(0.24, 0.31, 0.38);
  gi.uGiRoomCenter.value.set(-0.02, 0.82, -0.26);
  gi.uGiRoomHalf.value.set(1.06, 0.84, 1.32);

  setPodOccluders(gi, [
    [-0.31, 0.45, 0.36, 0.23],   // Headrest pillow crease
    [-0.18, 0.39, -0.24, 0.28],  // Diamond sleeping bag fold
    [-0.58, 0.54, -0.50, 0.15],  // Left armrest console seam
    [-0.50, 0.59, -0.72, 0.068], // Magnetic sipper cup dock shadow
    [-0.58, 0.59, -0.18, 0.065], // Docked sleep eyemask tray
    [0.18, 0.82, -1.08, 0.18]    // Recessed cupola baffle corner
  ]);

  // ---------------------------------------------------------------------------
  // Zero-Clone Shared PBR Materials (all map to ~1 compiled MeshStandard shader!)
  // ---------------------------------------------------------------------------

  // Satin aerospace titanium (moderate metalness prevents #8 black-wall crush!)
  const tiMat = makeTitaniumMaterial(texLib, gi, {
    key: 'space-ti',
    color: 0x455360,
    roughness: 0.46,
    metalness: 0.42,
    repeat: 4.0
  });

  // True anti-reflective matte-charcoal optical baffle (fabricOrm G in [0.80,0.94] * 0.94 -> effective R ~0.82,
  // metalness 0.05 — completely eliminates #20 vertical silver specular stripes on inner-right cupola baffle!)
  const baffleMat = enhancePodPhysicalMaterial(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x1f262e),
      roughness: 0.94,
      metalness: 0.05,
      normalMap: texLib.fabricNormal,
      normalScale: new THREE.Vector2(0.06, 0.06),
      roughnessMap: texLib.fabricOrm,
      aoMap: texLib.fabricOrm,
      aoMapIntensity: 0.55
    }),
    gi,
    {
      variantKey: 'space-baffle-matte',
      sheenBoost: 0.0,
      giScale: 0.95,
      uvRepeat: [6.0, 6.0],
      directUniforms: texLib.directUniforms
    }
  );

  // Quilted acoustic felt-leather tile walls, diamond zero-G sleeping bag & suede headrest
  const quiltedWallMat = makeLeatherMaterial(texLib, gi, {
    key: 'space-quilt',
    color: 0x303d4b,
    roughness: 0.84,
    repeat: 3.6,
    sheenBoost: 0.74
  });

  // Precision perforated ECLSS laminar ventilation grilles
  const perforatedMat = makePerforatedMetalMaterial(texLib, gi, {
    key: 'space-eclss',
    color: 0x3b4856,
    roughness: 0.48,
    metalness: 0.44,
    repeat: 5.5
  });

  // Anodized warm copper hardware (EVA assist handles, restraint buckles, mag ring, bezel trim)
  const copperTrimMat = makeBrassMaterial(texLib, gi, {
    key: 'space-copper',
    color: 0xd08e50,
    roughness: 0.28
  });

  // Dynamic hotspot materials (same GLSL permutation = 0 extra programs, allows per-hotspot hover glow!)
  const shutterPaddleMat = makeBrassMaterial(texLib, gi, {
    key: 'space-shutter-paddle',
    color: 0xd29152,
    roughness: 0.28
  });
  const opticsDialMat = makeKnurledBrassMaterial(texLib, gi, {
    key: 'space-optics-dial',
    color: 0xd29254,
    roughness: 0.30,
    repeat: 4.0
  });
  const cupTiMat = makeTitaniumMaterial(texLib, gi, {
    key: 'space-cup-ti',
    color: 0x566674,
    roughness: 0.36,
    metalness: 0.62,
    repeat: 3.0
  });

  // Instanced satin alloy material (white base so instanceColor tints titanium fasteners + copper clips!)
  const instHardwareMat = makeTitaniumMaterial(texLib, gi, {
    key: 'space-inst-hw',
    color: 0xffffff,
    roughness: 0.36,
    metalness: 0.56,
    repeat: 2.0
  });

  // Reading lamp frosted diffuser + recessed linear armrest trough strip (Dual-GI + warm emissive)
  const lampGlowMat = enhancePodPhysicalMaterial(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xffcfa0),
      emissive: new THREE.Color(0xff8a2c),
      emissiveIntensity: 1.05,
      roughness: 0.36,
      metalness: 0.05
    }),
    gi,
    { directUniforms: texLib.directUniforms, giScale: 0.4 }
  );

  // ---------------------------------------------------------------------------
  // 1. Collect All Static Structural & Craft Parts -> Merged by Material (6 DC!)
  // ---------------------------------------------------------------------------
  const staticParts: StaticMeshPart[] = [];

  const WIN_W = 0.92;
  const WIN_H = 0.60;
  const SKY_W = 0.72;
  const SKY_H = 0.42;

  // Lean bevel presets keep every edge chamfered (zero 90° sharp corners!) while hitting <= 26k tris
  const BEVEL_WALL = { bevelThickness: 0.009, bevelSize: 0.008, bevelSegments: 2, curveSegments: 6 } as const;
  const BEVEL_SMALL = { bevelThickness: 0.004, bevelSize: 0.0035, bevelSegments: 1, curveSegments: 3 } as const;
  const BEVEL_TINY = { bevelThickness: 0.0025, bevelSize: 0.0022, bevelSegments: 1, curveSegments: 2 } as const;

  // 1a. 3 Beveled Octagonal Structural Cabin Ribs (z = 0.34, -0.26, -0.88)
  const ribGeom = createLeanOctagonRingGeometry(1.92, 1.76, 0.15, 0.095, 0.008, 1, 3);
  for (const rz of [0.34, -0.26, -0.88]) {
    staticParts.push({
      geometry: ribGeom,
      material: tiMat,
      position: [0.0, 0.80, rz]
    });
  }

  // 1b. Forward Bulkhead with Octagonal Cupola Aperture + Rear Closure
  staticParts.push({
    geometry: createBeveledWindowWall(
      2.65,
      2.65,
      0.08,
      { kind: 'octagon', width: WIN_W, height: WIN_H, chamferFrac: 0.28, cx: winPos.x, cy: winPos.y },
      { bevelThickness: 0.009, bevelSize: 0.008, bevelSegments: 1, curveSegments: 4, wallCenterY: 0.86 }
    ),
    material: tiMat,
    position: [0, 0, winPos.z + 0.02]
  });

  staticParts.push({
    geometry: new THREE.BoxGeometry(2.25, 2.05, 0.06),
    material: tiMat,
    position: [0, 0.82, 1.15]
  });

  // 1c. 3-Step Matte-Charcoal Optical Baffle Tunnel around Cupola (Fixes #8 orange bezel slivers!)
  const baffleStepDepth = 0.062;
  for (let s = 0; s < 3; s++) {
    const t = s / 2;
    const inset = 0.026 * t;
    const stepGeom = createLeanOctagonRingGeometry(
      WIN_W - 0.01 + inset * 2,
      WIN_H - 0.01 + inset * 2,
      Math.max(0.045, 0.095 - inset),
      baffleStepDepth,
      0.005,
      1,
      3
    );
    staticParts.push({
      geometry: stepGeom,
      material: baffleMat,
      position: [winPos.x, winPos.y, winPos.z + 0.05 + (s - 1) * 0.058]
    });
  }

  // 1d. Complete Pressurized Octagonal Quilted Acoustic Walls + Upper-Right Chamfer + Ceiling Surround
  staticParts.push({
    geometry: createBeveledPanel(2.35, 1.04, 0.06, 0.024, BEVEL_WALL),
    material: quiltedWallMat,
    position: [-0.92, 0.78, -0.18],
    rotation: [0, Math.PI * 0.5, 0]
  });
  staticParts.push({
    geometry: createBeveledPanel(2.35, 1.04, 0.06, 0.024, BEVEL_WALL),
    material: quiltedWallMat,
    position: [0.92, 0.78, -0.18],
    rotation: [0, -Math.PI * 0.5, 0]
  });

  // Symmetric Upper-Left AND Upper-Right Chamfer Walls (fixes missing right chamfer void!)
  const upperLeftRot = new THREE.Euler(0.76, Math.PI * 0.5, 0, 'YXZ');
  const upperRightRot = new THREE.Euler(0.76, -Math.PI * 0.5, 0, 'YXZ');
  staticParts.push({
    geometry: createBeveledPanel(2.35, 0.68, 0.055, 0.022, BEVEL_WALL),
    material: quiltedWallMat,
    position: [-0.68, 1.42, -0.18],
    rotation: upperLeftRot
  });
  staticParts.push({
    geometry: createBeveledPanel(2.35, 0.68, 0.055, 0.022, BEVEL_WALL),
    material: quiltedWallMat,
    position: [0.68, 1.42, -0.18],
    rotation: upperRightRot
  });

  // Rear & Forward Overhead Ceiling Surround Panels enclosing skylight cleanly
  staticParts.push({
    geometry: createBeveledPanel(1.38, 1.08, 0.06, 0.02, BEVEL_SMALL),
    material: quiltedWallMat,
    position: [0.0, 1.66, 0.52],
    rotation: [Math.PI * 0.5, 0, 0]
  });
  staticParts.push({
    geometry: createBeveledPanel(1.42, 0.42, 0.06, 0.02, BEVEL_SMALL),
    material: tiMat,
    position: [0.0, 1.50, -0.96],
    rotation: [Math.PI * 0.5 - 0.36, 0, 0]
  });

  // Modular Overhead Stowage Bay Latch Frames on right upper wall
  staticParts.push({
    geometry: createBeveledPanel(0.46, 0.24, 0.032, 0.014, BEVEL_SMALL),
    material: tiMat,
    position: [0.89, 1.04, -0.56],
    rotation: [0, -Math.PI * 0.5, 0]
  });
  staticParts.push({
    geometry: createBeveledPanel(0.11, 0.018, 0.024, 0.005, BEVEL_TINY),
    material: copperTrimMat,
    position: [0.87, 0.96, -0.56],
    rotation: [0, -Math.PI * 0.5, 0]
  });

  // Skylight Ceiling Frame + Stepped Titanium Bezel (transformed into world space for static merge!)
  const skyOrigin = new THREE.Vector3(0.10, 1.54, -0.54);
  const skyTiltX = Math.PI * 0.5 - THREE.MathUtils.degToRad(25);
  const skyQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(skyTiltX, 0, 0));
  const skyMatrix = new THREE.Matrix4().compose(skyOrigin, skyQuat, new THREE.Vector3(1, 1, 1));

  staticParts.push({
    geometry: createBeveledWindowWall(
      1.78,
      1.26,
      0.07,
      { kind: 'octagon', width: SKY_W, height: SKY_H, chamferFrac: 0.28 },
      { bevelThickness: 0.008, bevelSize: 0.007, bevelSegments: 1, curveSegments: 6 }
    ),
    material: quiltedWallMat,
    matrix: skyMatrix
  });
  staticParts.push({
    geometry: createLeanOctagonRingGeometry(SKY_W - 0.01, SKY_H - 0.01, 0.058, 0.085, 0.006, 1, 3),
    material: baffleMat,
    matrix: skyMatrix
  });

  // 1e. Perforated ECLSS Laminar Ventilation Grilles (left/right walls + forward bulkhead shoulders)
  staticParts.push({
    geometry: createBeveledPanel(0.54, 0.16, 0.022, 0.012, BEVEL_TINY),
    material: perforatedMat,
    position: [-0.885, 1.08, -0.56],
    rotation: [0, Math.PI * 0.5, 0]
  });
  staticParts.push({
    geometry: createBeveledPanel(0.54, 0.16, 0.022, 0.012, BEVEL_TINY),
    material: perforatedMat,
    position: [0.885, 0.66, -0.56],
    rotation: [0, -Math.PI * 0.5, 0]
  });
  staticParts.push({
    geometry: createBeveledPanel(0.32, 0.11, 0.020, 0.010, BEVEL_TINY),
    material: perforatedMat,
    position: [-0.52, 1.24, winPos.z + 0.068]
  });
  staticParts.push({
    geometry: createBeveledPanel(0.32, 0.11, 0.020, 0.010, BEVEL_TINY),
    material: perforatedMat,
    position: [0.58, 1.24, winPos.z + 0.068]
  });

  // 1f. Dual Ergonomic Anodized-Copper EVA Assist Handles Flanking the Cupola Window (outside baffle flange)
  const handleCollarGeom = new THREE.CylinderGeometry(0.016, 0.018, 0.018, 12);
  handleCollarGeom.rotateX(Math.PI * 0.5);
  for (const side of [-1, 1] as const) {
    const hx = winPos.x + side * (WIN_W * 0.5 + 0.135);
    const hzWall = winPos.z + 0.062;
    const hzGrip = winPos.z + 0.132;
    staticParts.push({
      geometry: createChamferedTubeElbowGeometry(
        [
          new THREE.Vector3(hx, winPos.y - 0.18, hzWall),
          new THREE.Vector3(hx, winPos.y - 0.17, hzGrip),
          new THREE.Vector3(hx, winPos.y + 0.17, hzGrip),
          new THREE.Vector3(hx, winPos.y + 0.18, hzWall)
        ],
        0.0095,
        16,
        8
      ),
      material: copperTrimMat
    });
    staticParts.push({
      geometry: handleCollarGeom,
      material: tiMat,
      position: [hx, winPos.y - 0.18, hzWall + 0.006]
    });
    staticParts.push({
      geometry: handleCollarGeom,
      material: tiMat,
      position: [hx, winPos.y + 0.18, hzWall + 0.006]
    });
  }

  // 1g. Sculpted Articulated Bedside Reading Lamp Housing & Cantilevered Arm (Fixes #8 lone glare blob!)
  const lampBaseCollar = new THREE.CylinderGeometry(0.026, 0.032, 0.024, 16);
  staticParts.push({
    geometry: lampBaseCollar,
    material: tiMat,
    position: [-0.58, 0.594, -0.64]
  });
  const lampBaseCopperRing = new THREE.TorusGeometry(0.027, 0.0038, 8, 18);
  lampBaseCopperRing.rotateX(Math.PI * 0.5);
  staticParts.push({
    geometry: lampBaseCopperRing,
    material: copperTrimMat,
    position: [-0.58, 0.606, -0.64]
  });

  // Curved brushed-titanium cantilevered arm arching cleanly into the hero frame
  staticParts.push({
    geometry: createChamferedTubeElbowGeometry(
      [
        new THREE.Vector3(-0.58, 0.604, -0.64),
        new THREE.Vector3(-0.62, 0.77, -0.73),
        new THREE.Vector3(-0.57, 0.905, -0.72),
        new THREE.Vector3(-0.48, 0.905, -0.66)
      ],
      0.0085,
      16,
      8
    ),
    material: tiMat
  });

  // Sculpted reading lamp cylindrical housing + anodized copper bezel aimed toward sleeper/console
  const lampHeadQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.42, 0.68, 0, 'YXZ'));
  const lampHeadMat4 = new THREE.Matrix4().compose(
    new THREE.Vector3(-0.47, 0.90, -0.65),
    lampHeadQuat,
    new THREE.Vector3(1, 1, 1)
  );
  const lampHoodGeom = new THREE.CylinderGeometry(0.028, 0.034, 0.062, 20);
  lampHoodGeom.rotateX(Math.PI * 0.5);
  lampHoodGeom.translate(0, 0, -0.018);
  staticParts.push({
    geometry: lampHoodGeom,
    material: tiMat,
    matrix: lampHeadMat4
  });

  const lampBezelRing = new THREE.TorusGeometry(0.033, 0.0046, 8, 22);
  lampBezelRing.translate(0, 0, 0.012);
  staticParts.push({
    geometry: lampBezelRing,
    material: copperTrimMat,
    matrix: lampHeadMat4
  });

  // 1h. Left Contoured Armrest Console, Recessed Light Trough Base, Clock Housing, Eyemask Tray & Switch Bases
  staticParts.push({
    geometry: createBeveledPanel(0.30, 0.14, 0.96, 0.026, BEVEL_WALL),
    material: tiMat,
    position: [-0.59, 0.51, -0.50],
    rotation: [0, 0.12, 0]
  });

  // Recessed armrest touch-dimmer trough frame + copper end caps
  staticParts.push({
    geometry: createBeveledPanel(0.056, 0.018, 0.34, 0.010, BEVEL_SMALL),
    material: baffleMat,
    position: [-0.65, 0.585, -0.44],
    rotation: [0, 0.12, 0]
  });
  staticParts.push({
    geometry: createBeveledPanel(0.052, 0.012, 0.014, 0.003, BEVEL_TINY),
    material: copperTrimMat,
    position: [-0.67, 0.591, -0.60],
    rotation: [0, 0.12, 0]
  });
  staticParts.push({
    geometry: createBeveledPanel(0.052, 0.012, 0.014, 0.003, BEVEL_TINY),
    material: copperTrimMat,
    position: [-0.63, 0.591, -0.28],
    rotation: [0, 0.12, 0]
  });

  // Magnetic Zero-G Sipper Cup Copper Dock Ring
  const magRingGeom = new THREE.TorusGeometry(0.044, 0.0046, 8, 24);
  magRingGeom.rotateX(Math.PI * 0.5);
  staticParts.push({
    geometry: magRingGeom,
    material: copperTrimMat,
    position: [-0.50, 0.585, -0.72]
  });

  // Docked Sleep Eyemask & Magnetic Tether Tray (fore-end of console)
  staticParts.push({
    geometry: createBeveledPanel(0.14, 0.014, 0.095, 0.014, BEVEL_TINY),
    material: tiMat,
    position: [-0.57, 0.584, -0.17],
    rotation: [0, 0.12, 0]
  });
  staticParts.push({
    geometry: createBeveledPanel(0.115, 0.022, 0.052, 0.022, BEVEL_SMALL),
    material: baffleMat,
    position: [-0.57, 0.596, -0.17],
    rotation: [0, 0.24, 0]
  });

  // Shutter Switch & Optics Dial Stationary Bases (lower-left chamfer shoulder, zero overlap with EVA handle)
  const shSwitchPos = new THREE.Vector3(winPos.x - WIN_W * 0.5 - 0.055, winPos.y - 0.24, winPos.z + 0.132);
  staticParts.push({
    geometry: createBeveledPanel(0.048, 0.094, 0.020, 0.010, BEVEL_TINY),
    material: baffleMat,
    position: shSwitchPos
  });

  const optPos = new THREE.Vector3(-0.62, 0.585, -0.78);
  staticParts.push({
    geometry: createBeveledPanel(0.068, 0.020, 0.068, 0.012, BEVEL_TINY),
    material: baffleMat,
    position: optPos,
    rotation: [Math.PI * 0.5, 0.52, 0]
  });

  // Angled Orbital Clock Housing & Copper Front Bezel (stationary parts merged!)
  const clockPos = new THREE.Vector3(-0.51, 0.584, -0.50);
  const clockTiltMat = new THREE.Matrix4().compose(
    new THREE.Vector3(-0.51, 0.584 + 0.034, -0.50),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.24, 0.78, 0, 'YXZ')),
    new THREE.Vector3(1, 1, 1)
  );
  staticParts.push({
    geometry: createBeveledPanel(0.134, 0.070, 0.040, 0.014, BEVEL_SMALL),
    material: baffleMat,
    matrix: clockTiltMat
  });
  const clockBezelGeom = createBeveledWindowWall(
    0.126,
    0.062,
    0.008,
    { kind: 'roundRect', width: 0.107, height: 0.048, radius: 0.007 },
    { bevelThickness: 0.0025, bevelSize: 0.0022, bevelSegments: 1, curveSegments: 4 }
  );
  clockBezelGeom.translate(0, 0, 0.021);
  staticParts.push({
    geometry: clockBezelGeom,
    material: copperTrimMat,
    matrix: clockTiltMat
  });

  // 1i. Zero-G Sleeping Deck, Quilted Sleeping Bag, Restraint Straps + Quick-Release Buckles, Suede Pillow
  staticParts.push({
    geometry: createBeveledPanel(1.18, 1.98, 0.14, 0.030, BEVEL_WALL),
    material: baffleMat,
    position: [-0.20, 0.38, -0.10],
    rotation: [Math.PI * 0.5, 0, 0]
  });

  staticParts.push({
    geometry: createQuiltedDuvetGeometry(1.14, 1.46, 0.13, 'diamond', segs.duvetSegs, segs.duvetSegs, 7.2),
    material: quiltedWallMat,
    position: [-0.18, 0.45, -0.24]
  });

  staticParts.push({
    geometry: createPlushPillowGeometry(0.58, 0.38, 0.15, segs.pillowSegs, 6.1),
    material: quiltedWallMat,
    position: [-0.31, 0.51, 0.38],
    rotation: [0, 0.20, 0]
  });

  // 2 Arched Zero-G Elastic Body-Restraint Straps Anchored Cleanly into Berth Deck D-Ring Brackets (#20 FIX!)
  const strapProfile = new THREE.Shape();
  const strapPts = 16;
  const strapThick = 0.007;
  const strapLeftX = -0.72;
  const strapRightX = 0.34;
  for (let i = 0; i <= strapPts; i++) {
    const u = i / strapPts;
    const x = THREE.MathUtils.lerp(strapLeftX, strapRightX, u);
    const arch = Math.sin(u * Math.PI);
    // Hugs the sleeping bag crown cleanly and curves all the way down into berth deck rim (y = 0.435)
    const y = 0.435 + 0.168 * Math.pow(arch, 0.68);
    if (i === 0) strapProfile.moveTo(x, y + strapThick);
    else strapProfile.lineTo(x, y + strapThick);
  }
  for (let i = strapPts; i >= 0; i--) {
    const u = i / strapPts;
    const x = THREE.MathUtils.lerp(strapLeftX, strapRightX, u);
    const arch = Math.sin(u * Math.PI);
    const y = 0.435 + 0.168 * Math.pow(arch, 0.68);
    strapProfile.lineTo(x, y);
  }
  strapProfile.closePath();

  const strapBaseGeom = new THREE.ExtrudeGeometry(strapProfile, {
    depth: 0.036,
    bevelEnabled: true,
    bevelThickness: 0.002,
    bevelSize: 0.0018,
    bevelSegments: 1
  });
  strapBaseGeom.translate(0, 0, -0.018);

  const anchorLoopGeom = new THREE.TorusGeometry(0.016, 0.0042, 5, 10);
  anchorLoopGeom.rotateY(Math.PI * 0.5);
  const anchorPlateGeom = new THREE.BoxGeometry(0.034, 0.022, 0.058);

  for (const sz of [-0.14, -0.52]) {
    staticParts.push({
      geometry: strapBaseGeom,
      material: baffleMat,
      position: [0, 0, sz]
    });

    // Anodized-copper quick-release aerospace buckle seated cleanly on strap crest
    staticParts.push({
      geometry: createBeveledPanel(0.066, 0.015, 0.046, 0.006, BEVEL_TINY),
      material: copperTrimMat,
      position: [-0.19, 0.610, sz]
    });

    // Both strap ends bolted cleanly into titanium/copper berth deck D-ring anchor brackets!
    for (const ax of [strapLeftX - 0.006, strapRightX + 0.006]) {
      staticParts.push({
        geometry: anchorPlateGeom,
        material: tiMat,
        position: [ax, 0.445, sz]
      });
      staticParts.push({
        geometry: anchorLoopGeom,
        material: copperTrimMat,
        position: [ax + (ax < 0 ? 0.012 : -0.012), 0.452, sz]
      });
    }
  }

  const staticGroup = mergeStaticByMaterial(staticParts, {
    namePrefix: 'orbital-static',
    disposeInputs: true
  });
  group.add(staticGroup);

  // ---------------------------------------------------------------------------
  // 2. InstancedMesh Micro-Details (48 Fasteners/D-rings/Clips + 12 LED Pips = 2 DC!)
  // ---------------------------------------------------------------------------
  const hardwareTransforms: InstanceTransform[] = [];
  const hardwareColors: THREE.Color[] = [];
  // Recessed dark gunmetal titanium & muted bronze clips blend authentically into dark quilted seams (#20 polish!)
  const tiFastenerCol = new THREE.Color(0x2f3b47);
  const copperClipCol = new THREE.Color(0x8e5c34);

  // 24 Chamfered Rib Fasteners around the 3 octagonal ribs (8 corners × 3 ribs)
  const ribCorners: ReadonlyArray<readonly [number, number]> = [
    [-0.78, 0.14], [0.78, 0.14],
    [0.98, 0.42], [0.98, 1.18],
    [0.64, 1.54], [-0.64, 1.54],
    [-0.98, 1.18], [-0.98, 0.42]
  ];
  for (const rz of [0.34, -0.26, -0.88]) {
    for (const [cx, cy] of ribCorners) {
      hardwareTransforms.push({
        position: [cx, cy, rz + 0.045],
        scale: [0.88, 0.88, 0.65]
      });
      hardwareColors.push(tiFastenerCol);
    }
  }

  // 8 Recessed Low-Rail Zero-G Tether Anchors seated cleanly along lower wall seam (zero pale floating wall hexes!)
  for (const side of [-1, 1] as const) {
    for (const tz of [0.10, -0.24, -0.58, -0.84]) {
      hardwareTransforms.push({
        position: [side * 0.892, 0.56, tz],
        rotation: [0, side * Math.PI * 0.5, 0],
        scale: [0.78, 0.78, 0.45]
      });
      hardwareColors.push(tiFastenerCol);
    }
  }

  // 16 Recessed Bronze Acoustic Panel Seam Retention Clips tucked into upper & lower panel joints
  for (const side of [-1, 1] as const) {
    for (const cz of [0.22, -0.10, -0.44, -0.76]) {
      hardwareTransforms.push({
        position: [side * 0.894, 1.27, cz],
        rotation: [0, side * Math.PI * 0.5, 0],
        scale: [0.92, 0.46, 0.42]
      });
      hardwareColors.push(copperClipCol);
      hardwareTransforms.push({
        position: [side * 0.894, 0.48, cz],
        rotation: [0, side * Math.PI * 0.5, 0],
        scale: [0.92, 0.46, 0.42]
      });
      hardwareColors.push(copperClipCol);
    }
  }

  // Compact 6-sided chamfered hex fastener/clip geometry (24 tris/inst -> 1,152 tris total for 48 instances!)
  const fastenerGeom = new THREE.CylinderGeometry(0.0075, 0.0092, 0.008, 6);
  fastenerGeom.rotateX(Math.PI * 0.5);
  const hardwareInst = buildInstancedDetail(fastenerGeom, instHardwareMat, hardwareTransforms, {
    name: 'orbital-hardware-inst',
    colors: hardwareColors
  });
  group.add(hardwareInst);

  // 12 Muted Telemetry & Live Armrest Dimmer Scale LED Pips (InstancedMesh, direct eye-safe!)
  const pipTransforms: InstanceTransform[] = [];
  const pipColors: THREE.Color[] = [];
  const pipDimOff = new THREE.Color(0x1b1410);
  const pipAmberOn = new THREE.Color(1.05, 0.58, 0.22);
  const pipTealOn = new THREE.Color(0.24, 0.62, 0.68);

  // 0..7: 8 armrest dimmer-level pips aligned beside the touch-dimmer trough
  for (let i = 0; i < 8; i++) {
    const t = i / 7;
    const pz = THREE.MathUtils.lerp(-0.56, -0.32, t);
    const px = -0.608 + (pz + 0.44) * 0.12;
    pipTransforms.push({
      position: [px, 0.593, pz],
      rotation: [Math.PI * 0.5, 0.12, 0]
    });
    pipColors.push(i < 4 ? pipAmberOn : pipDimOff);
  }
  // 8..11: 4 ultra-muted ECLSS & cupola orientation micro-pips
  const statusCoords: ReadonlyArray<readonly [number, number, number, boolean]> = [
    [winPos.x - 0.14, winPos.y + WIN_H * 0.5 + 0.056, winPos.z + 0.142, true],
    [winPos.x + 0.14, winPos.y + WIN_H * 0.5 + 0.056, winPos.z + 0.142, false],
    [0.87, 1.12, -0.44, true],
    [0.87, 1.12, -0.68, false]
  ];
  for (const [sx, sy, sz, isTeal] of statusCoords) {
    pipTransforms.push({
      position: [sx, sy, sz],
      rotation: [0, sx > 0.8 ? -Math.PI * 0.5 : 0, 0]
    });
    pipColors.push(isTeal ? pipTealOn : pipAmberOn);
  }

  const pipMat = applyDirectEyeSafeHook(
    new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
    texLib.directUniforms
  );
  const pipGeom = new THREE.BoxGeometry(0.0085, 0.0045, 0.003);
  const telemetryPipInst = buildInstancedDetail(pipGeom, pipMat, pipTransforms, {
    name: 'orbital-telemetry-pips',
    colors: pipColors
  });
  group.add(telemetryPipInst);

  // ---------------------------------------------------------------------------
  // 3. Single Merged Decal Atlas (LEO Orbital Telemetry + Cupola Bay-2 Scale = 1 DC!)
  // ---------------------------------------------------------------------------
  const decalTex = createOrbitalDecalAtlasTexture();
  const decalMat = applyDirectEyeSafeHook(
    new THREE.MeshBasicMaterial({ map: decalTex, toneMapped: false }),
    texLib.directUniforms
  );
  const leoPlane = setPlaneSubUV(new THREE.PlaneGeometry(0.148, 0.062), 0, 80 / 192, 1, 1);
  const cupolaScalePlane = setPlaneSubUV(new THREE.PlaneGeometry(0.24, 0.044), 0, 0, 1, 80 / 192);
  const decalAtlasGroup = mergeStaticByMaterial(
    [
      {
        geometry: leoPlane,
        material: decalMat,
        position: [-0.54, 0.585, -0.34],
        rotation: [-Math.PI * 0.5, 0, -0.12]
      },
      {
        geometry: cupolaScalePlane,
        material: decalMat,
        position: [winPos.x, winPos.y - WIN_H * 0.5 - 0.056, winPos.z + 0.143]
      }
    ],
    { namePrefix: 'orbital-decal-atlas', disposeInputs: true }
  );
  group.add(decalAtlasGroup);

  // ---------------------------------------------------------------------------
  // 4. Exterior Window Portals (Main LEO Earth + Lightweight Skylight = 2 DC!)
  // ---------------------------------------------------------------------------
  const mainPortalUniforms = createPortalUniforms({
    origin: new THREE.Vector3(winPos.x, winPos.y, winPos.z - 0.03),
    right: new THREE.Vector3(1, 0, 0),
    up: new THREE.Vector3(0, 1, 0),
    forward: new THREE.Vector3(0, 0, -1),
    halfWidth: WIN_W * 0.5,
    halfHeight: WIN_H * 0.5,
    lampPos,
    isCircular: false,
    quality: 1.0,
    directUniforms: texLib.directUniforms
  });
  const mainPortalMat = createWindowPortalMaterial('space', mainPortalUniforms);
  const mainPortalMesh = new THREE.Mesh(new THREE.PlaneGeometry(WIN_W + 0.05, WIN_H + 0.05), mainPortalMat);
  mainPortalMesh.position.set(winPos.x, winPos.y, winPos.z - 0.035);
  group.add(mainPortalMesh);

  // Dedicated lightweight 'spaceSkylight' shader — ZERO duplicate Earth/FBM cost!
  // Matches exact rotated skylight normal: local -Z = (0, +sin65°, -cos65°) outward into deep space
  const skyPortalUniforms = createPortalUniforms({
    origin: new THREE.Vector3(0.10, 1.565, -0.552),
    right: new THREE.Vector3(1, 0, 0),
    up: new THREE.Vector3(0, 0.4226, 0.9063).normalize(),
    forward: new THREE.Vector3(0, 0.9063, -0.4226).normalize(),
    halfWidth: SKY_W * 0.5,
    halfHeight: SKY_H * 0.5,
    lampPos,
    isCircular: false,
    quality: 1.0,
    directUniforms: texLib.directUniforms
  });
  const skyPortalMat = createWindowPortalMaterial('spaceSkylight', skyPortalUniforms);
  const skyPortalMesh = new THREE.Mesh(new THREE.PlaneGeometry(SKY_W + 0.04, SKY_H + 0.04), skyPortalMat);
  skyPortalMesh.position.copy(skyOrigin).add(new THREE.Vector3(0, 0.025, -0.012));
  skyPortalMesh.quaternion.copy(skyQuat);
  group.add(skyPortalMesh);

  // ---------------------------------------------------------------------------
  // 5. Dynamic Interactive Hotspots & Subtle Zero-G Props
  // ---------------------------------------------------------------------------

  // 5a. Lamp Hotspot: Merged Frosted Reading Lamp Diffuser Dome + Armrest 1900K Linear Light Bar (1 DC!)
  const diffuserDome = new THREE.SphereGeometry(0.029, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.55);
  diffuserDome.rotateX(Math.PI * 0.5);
  diffuserDome.translate(0, 0, 0.008);
  const troughStripGeom = new THREE.BoxGeometry(0.018, 0.012, 0.28);

  const lampEmitterGroup = mergeStaticByMaterial(
    [
      { geometry: diffuserDome, material: lampGlowMat, matrix: lampHeadMat4 },
      {
        geometry: troughStripGeom,
        material: lampGlowMat,
        position: [-0.65, 0.592, -0.44],
        rotation: [0, 0.12, 0]
      }
    ],
    { namePrefix: 'orbital-lamp-emitter', disposeInputs: true }
  );
  group.add(lampEmitterGroup);

  // Single-quad balanced-tier warm lamp halo (auto-hidden on eco & ultra!)
  const lampHalo = createWarmLampHalo(texLib, {
    color: 0xff9436,
    radius: 0.23,
    maxOpacity: 0.24
  });
  lampHalo.mesh.position.copy(lampPos);
  group.add(lampHalo.mesh);

  // 5b. Curtain Hotspot: Copper Shutter Paddle (1 DC) + Motorized Shutters (0 DC when open!)
  const shPaddle = new THREE.Mesh(
    createBeveledPanel(0.028, 0.038, 0.024, 0.006, BEVEL_TINY),
    shutterPaddleMat
  );
  shPaddle.position.set(shSwitchPos.x, shSwitchPos.y, shSwitchPos.z + 0.014);
  group.add(shPaddle);

  const shutterClipGroup = new THREE.Group();
  shutterClipGroup.position.set(winPos.x, winPos.y, winPos.z - 0.008);
  const shutterTop = new THREE.Mesh(
    createBeveledPanel(WIN_W + 0.02, WIN_H * 0.52, 0.018, 0.014, BEVEL_SMALL),
    baffleMat
  );
  const shutterBot = new THREE.Mesh(
    createBeveledPanel(WIN_W + 0.02, WIN_H * 0.52, 0.018, 0.014, BEVEL_SMALL),
    baffleMat
  );
  shutterTop.visible = false;
  shutterBot.visible = false;
  shutterClipGroup.add(shutterTop, shutterBot);
  group.add(shutterClipGroup);

  const skyShutter = new THREE.Mesh(
    createBeveledPanel(SKY_W + 0.02, SKY_H + 0.02, 0.016, 0.012, BEVEL_SMALL),
    baffleMat
  );
  skyShutter.position.copy(skyOrigin).add(new THREE.Vector3(0, 0.010, -0.005));
  skyShutter.quaternion.copy(skyQuat);
  skyShutter.visible = false;
  group.add(skyShutter);

  // 5c. Weather Hotspot: Tactile Knurled Copper Orbital Optics Rotary Dial (1 DC!)
  const optDial = new THREE.Mesh(createKnurledKnobGeometry(0.022, 0.022, 24), opticsDialMat);
  optDial.position.set(optPos.x, optPos.y + 0.016, optPos.z);
  group.add(optDial);

  // 5d. Clock Hotspot: Flush 1900K Orbital Micro-Clock Screen (1 DC!)
  const clockDisplay = new BedsideClockDisplay(texLib.directUniforms);
  const clockScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.110, 0.050), clockDisplay.material);
  clockScreen.applyMatrix4(
    new THREE.Matrix4().makeTranslation(0, 0, 0.022).premultiply(clockTiltMat)
  );
  group.add(clockScreen);

  // 5e. Hovering Zero-G Titanium Sipper Cup (1 single Lathe DC!)
  const cupPts = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(0.034, 0),
    new THREE.Vector2(0.041, 0.046),
    new THREE.Vector2(0.043, 0.052),
    new THREE.Vector2(0.040, 0.058),
    new THREE.Vector2(0.037, 0.098),
    new THREE.Vector2(0.022, 0.112),
    new THREE.Vector2(0.007, 0.126),
    new THREE.Vector2(0, 0.126)
  ];
  const zeroGCupMesh = new THREE.Mesh(new THREE.LatheGeometry(cupPts, 32), cupTiMat);
  zeroGCupMesh.position.set(-0.50, 0.594, -0.72);
  group.add(zeroGCupMesh);

  // ---------------------------------------------------------------------------
  // 6. Physical Lights (NO white AmbientLight! Max 2 PointLights; 1 on eco!)
  // ---------------------------------------------------------------------------
  const lampLight = new THREE.PointLight(0xff923b, 0.92, 3.4, 1.65);
  lampLight.position.set(-0.41, 0.85, -0.57);
  group.add(lampLight);

  const earthRimLight = new THREE.PointLight(0x528b9c, 0.62, 3.8, 1.45);
  earthRimLight.position.set(winPos.x, winPos.y + 0.08, winPos.z + 0.30);
  group.add(earthRimLight);

  // ---------------------------------------------------------------------------
  // 7. Curated Collision-Checked Camera Presets (#5), Bounds & Enriched Hotspots
  // ---------------------------------------------------------------------------
  const defaultEye = new THREE.Vector3(-0.27, 0.75, 0.45);
  const defaultTarget = new THREE.Vector3(0.06, 0.76, -1.06);

  const presets: readonly PodCameraPreset[] = [
    {
      id: 'hero',
      label: '舱内全景',
      shortLabel: '全景',
      description: '失重静音茧主构图：菱格睡袋与固定带、古铜扶手仪控与八角轨道全景窗',
      eye: defaultEye.clone(),
      target: defaultTarget.clone(),
      fovLandscape: 44,
      fovPortrait: 54
    },
    {
      id: 'portal',
      label: '低轨地球',
      shortLabel: '舷窗',
      description: '凝视阶梯消光防眩隧道外的地球晨昏弧、2000K 城市脉络与极光帘',
      eye: new THREE.Vector3(0.10, 0.82, -0.22),
      target: new THREE.Vector3(0.18, 0.82, -1.12),
      fovLandscape: 38,
      fovPortrait: 48
    },
    {
      id: 'craft',
      label: '扶手仪控',
      shortLabel: '仪控',
      description: '航天工艺微距视角：悬浮磁吸钛杯、1900K 阅读灯、LEO 遥测条与光学拨盘',
      eye: new THREE.Vector3(0.08, 0.84, -0.02),
      target: new THREE.Vector3(-0.56, 0.68, -0.58),
      fovLandscape: 35,
      fovPortrait: 45
    },
    {
      id: 'canopy',
      label: '穹顶星窗',
      shortLabel: '星窗',
      description: '失重仰望 25° 斜置天窗外的深空繁星、柔和极光与八角钛骨架',
      eye: new THREE.Vector3(-0.12, 0.64, 0.34),
      target: new THREE.Vector3(0.10, 1.48, -0.58),
      fovLandscape: 48,
      fovPortrait: 56
    }
  ];

  const cameraBounds = new THREE.Box3(
    new THREE.Vector3(-0.60, 0.54, -0.45),
    new THREE.Vector3(0.58, 1.30, 0.80)
  );

  const hotspots: InteractiveHotspot[] = [
    {
      key: 'lamp',
      mesh: lampEmitterGroup,
      label: '1900K 阅读暖灯与灯槽',
      actionHint: '左右滑动或点击调光',
      dragAxis: 'horizontal',
      dragSign: 1,
      focusEye: new THREE.Vector3(0.06, 0.86, -0.04),
      focusTarget: new THREE.Vector3(-0.54, 0.74, -0.56)
    },
    {
      key: 'curtain',
      mesh: shPaddle,
      label: '蜂窝装甲电动遮光叶',
      actionHint: '上下拖拽调节遮光隔音',
      dragAxis: 'vertical',
      dragSign: 1,
      focusEye: new THREE.Vector3(-0.04, 0.80, -0.18),
      focusTarget: new THREE.Vector3(0.12, 0.80, -1.10)
    },
    {
      key: 'weather',
      mesh: optDial,
      label: '低轨城光与气辉档位',
      actionHint: '点击切换窗外星云与城光强度',
      focusEye: new THREE.Vector3(0.02, 0.80, -0.14),
      focusTarget: new THREE.Vector3(optPos.x, optPos.y + 0.015, optPos.z)
    },
    {
      key: 'clock',
      mesh: clockScreen,
      label: '轨道睡眠微钟',
      actionHint: '点击切换时间 / 倒计时 / 熄屏',
      focusEye: new THREE.Vector3(-0.04, 0.76, -0.04),
      focusTarget: clockPos.clone()
    }
  ];

  const feedback: PodFeedbackLight = {
    windowBounceColor: new THREE.Color(0.09, 0.16, 0.18),
    windowBounceStrength: 0.9,
    causticStrength: 0,
    sweepPhase: 0,
    sweepStrength: 0,
    emberStrength: 0
  };

  let activeTier: GpuQualityTier = 'balanced';
  let lastPipLitCount = -1;

  const setQualityTier = (tier: GpuQualityTier): void => {
    activeTier = tier;
    const qVal = tier === 'eco' ? 0.0 : tier === 'ultra' ? 2.0 : 1.0;
    gi.uGiQuality.value = qVal;
    mainPortalUniforms.uQuality.value = qVal;
    skyPortalUniforms.uQuality.value = qVal;
    earthRimLight.visible = tier !== 'eco';
    if (tier !== 'balanced') {
      lampHalo.mesh.visible = false;
    }
  };

  return {
    id: 'space',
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

      evaluatePortalLightFeedback('space', timeSec, safeDur, weather, state.lowEnergy, feedback);

      // Smoothly glide dual opposing honeycomb armored shutters + skylight shutter (0 DC when open!)
      const shuttersOpen = curtain <= 0.015;
      shutterTop.visible = !shuttersOpen;
      shutterBot.visible = !shuttersOpen;
      skyShutter.visible = !shuttersOpen;
      if (!shuttersOpen) {
        shutterTop.position.y = THREE.MathUtils.lerp(WIN_H * 0.76, WIN_H * 0.25, curtain);
        shutterBot.position.y = THREE.MathUtils.lerp(-WIN_H * 0.76, -WIN_H * 0.25, curtain);
        skyShutter.scale.y = Math.max(0.02, curtain);
      }
      shPaddle.position.y = shSwitchPos.y + THREE.MathUtils.lerp(0.018, -0.018, curtain);

      // Subtle zero-G magnetic cup micro-hover (strictly 30s closed, zeroed in dim mode!)
      const motionGain = state.dimming > 0.25 ? 1.0 : 0.0;
      zeroGCupMesh.position.y = 0.594 + 0.0025 * Math.sin(theta) * motionGain;
      zeroGCupMesh.rotation.y = 0.08 * Math.cos(theta) * motionGain;

      // Subtle warm hover highlight pulse (zero allocations!)
      const hoverPulse = 0.65 + 0.35 * Math.sin(theta * 10.0);
      const hoverLamp = hoveredKey === 'lamp' ? hoverPulse : 0.0;
      const hoverCurtain = hoveredKey === 'curtain' ? hoverPulse : 0.0;
      const hoverWeather = hoveredKey === 'weather' ? hoverPulse : 0.0;
      const hoverClock = hoveredKey === 'clock' ? hoverPulse : 0.0;

      // Update reading lamp glow, warm halo & live 8-pip armrest dimmer bar
      const lampBreath = 0.96 + 0.04 * Math.cos(theta);
      lampLight.intensity = 0.86 * lampLvl * lampBreath;
      lampGlowMat.emissiveIntensity = 0.08 + 1.15 * lampLvl * lampBreath + 0.22 * hoverLamp;

      if (activeTier === 'balanced') {
        lampHalo.setIntensity(lampLvl * lampBreath * (1.0 + 0.14 * hoverLamp));
      } else {
        lampHalo.mesh.visible = false;
      }

      // Only update InstancedMesh dimmer pip colors when discrete bar level changes!
      const litCount = lampLvl <= 0.02 ? 0 : Math.min(8, Math.max(1, Math.round(lampLvl * 8)));
      if (litCount !== lastPipLitCount) {
        lastPipLitCount = litCount;
        for (let i = 0; i < 8; i++) {
          telemetryPipInst.setColorAt(i, i < litCount ? pipAmberOn : pipDimOff);
        }
        if (telemetryPipInst.instanceColor) {
          telemetryPipInst.instanceColor.needsUpdate = true;
        }
      }

      // Per-hotspot gentle warm hover glint
      shutterPaddleMat.emissive.setRGB(0.28 * hoverCurtain, 0.15 * hoverCurtain, 0.04 * hoverCurtain);
      opticsDialMat.emissive.setRGB(0.28 * hoverWeather, 0.15 * hoverWeather, 0.04 * hoverWeather);
      optDial.rotation.y = (weather - 0.5) * 2.2;
      clockScreen.scale.setScalar(1.0 + 0.025 * hoverClock);

      // Update Earthglow rim & Dual-Basis Soft GI uniforms
      const openGain = 1.0 - 0.90 * curtain;
      earthRimLight.color.copy(feedback.windowBounceColor);
      earthRimLight.intensity = 1.15 * openGain;

      gi.uGiLampLevel.value = lampLvl * lampBreath;
      gi.uGiCurtainClose.value = curtain;
      gi.uGiWindowColor.value.copy(feedback.windowBounceColor);
      gi.uGiPhase.value = phase;

      // Update both portal uniform blocks directly (zero array literal allocation!)
      mainPortalUniforms.uTime.value = timeSec;
      mainPortalUniforms.uLoopDuration.value = safeDur;
      mainPortalUniforms.uWeatherIntensity.value = weather;
      mainPortalUniforms.uLampLevel.value = lampLvl;
      mainPortalUniforms.uCurtainClose.value = curtain;
      mainPortalUniforms.uLowEnergy.value = state.lowEnergy;
      mainPortalUniforms.uMidEnergy.value = state.midEnergy;

      skyPortalUniforms.uTime.value = timeSec;
      skyPortalUniforms.uLoopDuration.value = safeDur;
      skyPortalUniforms.uWeatherIntensity.value = weather;
      skyPortalUniforms.uLampLevel.value = lampLvl;
      skyPortalUniforms.uCurtainClose.value = curtain;
      skyPortalUniforms.uLowEnergy.value = state.lowEnergy;
      skyPortalUniforms.uMidEnergy.value = state.midEnergy;

      clockDisplay.update(roomProps.clockMode, roomProps.clockText, roomProps.stageTag);

      return feedback;
    },
    dispose: () => {
      clockDisplay.dispose();
      lampHalo.dispose();
      mainPortalMat.dispose();
      skyPortalMat.dispose();
      decalTex.dispose();
      decalMat.dispose();
      pipMat.dispose();
      lampGlowMat.dispose();
      disposePodObject3D(group);
    }
  };
}
