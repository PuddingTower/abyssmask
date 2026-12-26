/**
 * VERIFIED_ARCHITECTURE — Rectangular Residential Bedroom Standing-Wave Cutaway (Engine A)
 * - Interior room geometry: Compact 4.2 m (X) × 3.3 m (Y/depth) × 2.7 m (Z/height)
 *   or Long 5.0 m × 3.8 m × 2.7 m; rigid masonry walls & concrete slab (c = 343 m/s).
 * - Canonical eigenmodes (4.2 × 3.3 × 2.7 m): f(1,0,0) = 40.83 Hz, f(0,1,0) = 51.97 Hz, f(0,0,1) = 63.52 Hz.
 * - Acoustic load path: Exterior building mechanical riser pipe on left structural wall (-X) couples
 *   40-160 Hz vibration into rigid enclosure -> constructive pressure antinodes at x=0 and x=Lx,
 *   destructive pressure null for odd modes at x=Lx/2.
 * - Mitigation path: Bedside cut-only high-Q PEQ unit (-12..0 dB) connected to ear-position probe on
 *   bolted front floor guide rail shaves modal pressure peaks without boosting spatial nulls.
 */

import * as THREE from "three";
import {
  ACCENT_TOKENS,
  addArchitecturalEdges,
  airVolume,
  baseMount,
  boxPlate,
  createStudioStage,
  createSurfaceMaterial,
  cutawayCylinder,
  fastenerRing,
  pipe,
  strut,
  strutBatch,
} from "../../../../Users/Administrator/.local/share/visualize/src/studio/engine-a.ts";

const CAMERA_PRESETS = {
  hero: { position: [-3.3, 3.6, 9.6], target: [0.0, -0.32, 0.0], zoom: 0.94 },
  corner: { position: [-1.8, 2.9, 8.2], target: [-0.85, -0.30, 0.15], zoom: 1.08 },
  center: { position: [0.4, 3.1, 9.4], target: [0.0, -0.32, 0.0], zoom: 0.95 },
  compare: { position: [-4.2, 3.9, 10.2], target: [0.0, -0.34, 0.0], zoom: 0.88 },
  peq: { position: [2.8, 2.9, 8.2], target: [0.35, -0.30, 0.25], zoom: 1.06 },
};

const SCALE = 0.95; // meters -> scene units (4.2m -> ~4.0 units wide)

export function mount(canvas, ctx = {}) {
  const stage = createStudioStage(canvas, {
    theme: ctx.theme === "dark" ? "dark" : "light",
    frustumSize: 6.6,
    cameraMode: "telephoto",
    fov: 27,
    cameraPresets: CAMERA_PRESETS,
    initialCamera: "hero",
    pixelRatioCap: 2,
  });

  const registeredIds = [];
  const register = (id, object, opts) => {
    registeredIds.push(id);
    stage.registerPart(id, object, opts);
  };

  const floorY = -1.12;
  stage.root.add(baseMount({ y: floorY - 0.16, radius: 4.35 }));

  // 1. Stepped architectural cutaway rectangular bedroom shell (scales smoothly along X with Lx)
  const roomGroup = new THREE.Group();
  const baseW = 4.2 * SCALE;
  const baseH = 2.55 * SCALE;
  const baseD = 3.1 * SCALE;
  const wallT = 0.14;

  // Compact concrete floor slab with tight left porch for the exterior riser plinth (no wasted empty porch)
  const leftPorch = 0.44;
  const floorSlab = boxPlate({
    w: baseW + wallT * 2 + leftPorch,
    h: 0.16,
    d: baseD + wallT,
    tone: "clayDark",
    finish: "panelSeams",
    bevel: 0.02,
  });
  floorSlab.position.set(-leftPorch * 0.5, floorY - 0.08, 0);
  roomGroup.add(floorSlab);

  const rearWall = boxPlate({ w: baseW + wallT * 2, h: baseH, d: wallT, tone: "clayLight", finish: "panelSeams", bevel: 0.015 });
  rearWall.position.set(0, floorY + baseH * 0.5, -baseD * 0.5 - wallT * 0.5);
  roomGroup.add(rearWall);

  // Stepped cutaway side walls: full height at back half, low cutaway wainscot in front
  const leftBack = boxPlate({ w: wallT, h: baseH, d: baseD * 0.52, tone: "clayMid", finish: "panelSeams", bevel: 0.015 });
  leftBack.position.set(-baseW * 0.5 - wallT * 0.5, floorY + baseH * 0.5, -baseD * 0.24);
  roomGroup.add(leftBack);

  const leftFrontLow = boxPlate({ w: wallT, h: 0.52, d: baseD * 0.48, tone: "clayMid", finish: "panelSeams", bevel: 0.015 });
  leftFrontLow.position.set(-baseW * 0.5 - wallT * 0.5, floorY + 0.26, baseD * 0.26);
  roomGroup.add(leftFrontLow);

  const rightBack = boxPlate({ w: wallT, h: baseH, d: baseD * 0.52, tone: "clayMid", finish: "panelSeams", bevel: 0.015 });
  rightBack.position.set(baseW * 0.5 + wallT * 0.5, floorY + baseH * 0.5, -baseD * 0.24);
  roomGroup.add(rightBack);

  const rightFrontLow = boxPlate({ w: wallT, h: 0.52, d: baseD * 0.48, tone: "clayMid", finish: "panelSeams", bevel: 0.015 });
  rightFrontLow.position.set(baseW * 0.5 + wallT * 0.5, floorY + 0.26, baseD * 0.26);
  roomGroup.add(rightFrontLow);

  const topBeam = boxPlate({ w: baseW + wallT * 2, h: 0.11, d: 0.34, tone: "clayDark", bevel: 0.015 });
  topBeam.position.set(0, floorY + baseH + 0.055, -baseD * 0.5 + 0.10);
  roomGroup.add(topBeam);

  // Front floor guide rails anchored solidly into bolted end-stop pillow blocks flush against BOTH side walls
  const railZ0 = 0.54;
  const railZ1 = 0.90;
  const railSpan = baseW * 0.5 - 0.08;
  const rail = strutBatch({
    segments: [
      { from: [-railSpan, floorY + 0.045, railZ0], to: [railSpan, floorY + 0.045, railZ0], r: 0.022 },
      { from: [-railSpan, floorY + 0.045, railZ1], to: [railSpan, floorY + 0.045, railZ1], r: 0.022 },
    ],
    tone: "graphite",
    finish: "brushed",
  });
  roomGroup.add(rail);

  // Machined left and right rail end-stop pillow blocks seated solidly on floor slab and keyed to side walls
  for (const sign of [-1, 1]) {
    const bx = sign * (baseW * 0.5 - 0.07);
    const block = boxPlate({ w: 0.14, h: 0.11, d: 0.52, tone: "clayDark", finish: "brushed", bevel: 0.014 });
    block.position.set(bx, floorY + 0.055, (railZ0 + railZ1) * 0.5);
    roomGroup.add(block);
    const bolts = fastenerRing({ radius: 0.045, count: 4, boltRadius: 0.01, boltHeight: 0.014, axis: "y", tone: "graphite" });
    bolts.position.set(bx, floorY + 0.112, (railZ0 + railZ1) * 0.5);
    roomGroup.add(bolts);
  }

  // Room-midpoint floor null reference line (x = Lx / 2)
  const midTick = boxPlate({ w: 0.04, h: 0.014, d: baseD * 0.86, tone: "clayDark", bevel: 0.0 });
  midTick.position.set(0, floorY + 0.007, 0.0);
  roomGroup.add(midTick);

  register("room_shell", roomGroup, {
    anchor: [1.55, floorY + baseH - 0.15, -baseD * 0.45],
    accent: "cobalt",
  });

  // 2. Exterior building mechanical riser / pump vibration source seated on left floor porch
  // Brushed clayDark finish maintains crisp figure-ground silhouette in both Light and Dark modes
  const sourceGroup = new THREE.Group();
  const pipeX = -baseW * 0.5 - wallT - 0.20;
  const pipeZ = -0.62;

  const pumpPlinth = boxPlate({ w: 0.36, h: 0.12, d: 0.42, tone: "clayDark", finish: "brushed", bevel: 0.015 });
  pumpPlinth.position.set(pipeX, floorY + 0.06, pipeZ);
  sourceGroup.add(pumpPlinth);

  const riserPipe = pipe({
    points: [
      [pipeX, floorY + 0.12, pipeZ],
      [pipeX, floorY + 1.15, pipeZ],
      [pipeX, floorY + 2.28, pipeZ],
    ],
    r: 0.095,
    tone: "clayDark",
    metalness: 0.35,
    roughness: 0.42,
    flanges: true,
  });
  sourceGroup.add(riserPipe);

  const pumpHousing = cutawayCylinder({
    length: 0.36,
    rOuter: 0.19,
    rInner: 0.12,
    openDeg: 0,
    axis: "y",
    tone: "clayMid",
  });
  pumpHousing.position.set(pipeX, floorY + 0.30, pipeZ);
  sourceGroup.add(pumpHousing);

  const mountBracket = boxPlate({ w: 0.05, h: 0.28, d: 0.28, tone: "clayMid", finish: "brushed", bevel: 0.01 });
  mountBracket.position.set(-baseW * 0.5 - wallT - 0.02, floorY + 1.28, pipeZ);
  sourceGroup.add(mountBracket);

  const wallCouplers = strutBatch({
    segments: [
      { from: [pipeX, floorY + 0.38, pipeZ], to: [-baseW * 0.5 - wallT, floorY + 0.38, pipeZ], r: 0.04 },
      { from: [pipeX, floorY + 1.28, pipeZ], to: [-baseW * 0.5 - wallT, floorY + 1.28, pipeZ], r: 0.042 },
      { from: [pipeX, floorY + 2.02, pipeZ], to: [-baseW * 0.5 - wallT, floorY + 2.02, pipeZ], r: 0.032 },
    ],
    tone: "clayDark",
    finish: "brushed",
  });
  sourceGroup.add(wallCouplers);

  register("noise_source", sourceGroup, {
    anchor: [pipeX, floorY + 1.48, pipeZ],
    accent: "ember",
  });

  // 3. 3D Volumetric Standing-Wave Pressure Curtain strictly confined to rear acoustic wall zone
  // Rear wall inner face = -1.55; pressure slabs occupy z in [-1.46, -1.24] -> 100% clear of bed (z >= -1.08)!
  const waveGroup = new THREE.Group();
  const sliceMeshes = [];
  const barMeshes = [];
  const sliceGeo = new THREE.BoxGeometry(0.075, baseH * 0.68, 0.22);
  const barGeo = new THREE.CylinderGeometry(0.032, 0.032, 1.0, 14);

  for (let i = 0; i < 17; i++) {
    const xf = i / 16;
    const xPos = (xf - 0.5) * (baseW - 0.24);
    const sMat = new THREE.MeshStandardMaterial({
      color: ACCENT_TOKENS.ember,
      emissive: ACCENT_TOKENS.ember,
      emissiveIntensity: 0.22,
      roughness: 0.45,
      metalness: 0.0,
      transparent: true,
      opacity: 0.20,
      depthWrite: false,
    });
    const sheet = new THREE.Mesh(sliceGeo, sMat);
    sheet.position.set(xPos, floorY + baseH * 0.44, -1.35);
    waveGroup.add(sheet);
    sliceMeshes.push(sheet);

    const bMat = new THREE.MeshStandardMaterial({
      color: ACCENT_TOKENS.orange,
      roughness: 0.32,
      metalness: 0.15,
    });
    const bar = new THREE.Mesh(barGeo, bMat);
    bar.position.set(xPos, floorY + 0.55, -1.43);
    waveGroup.add(bar);
    barMeshes.push(bar);
  }

  // Soft volumetric wave glow riding cleanly above the bed in the upper air volume (y = floorY + 1.38, z = -1.10)
  const ambientWave = airVolume({
    x0: -baseW * 0.44,
    length: baseW * 0.88,
    rInner: 0.12,
    rOuter: 0.38,
    color: "ember",
    secondaryColor: "cobalt",
    opacity: 0.15,
    speed: 0.35,
    puffCount: 14,
  });
  ambientWave.group.position.set(0, floorY + 1.38, -1.08);
  waveGroup.add(ambientWave.group);

  register("standing_wave", waveGroup, {
    anchor: [-0.95, floorY + 1.72, -1.35],
    accent: "ember",
  });

  // Dedicated center node-zone floor marker at x = 0
  const nodeGroup = new THREE.Group();
  const nodeRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.18, 0.018, 12, 32),
    createSurfaceMaterial("clayDark", { roughness: 0.35, metalness: 0.25 }),
  );
  nodeRing.rotation.x = Math.PI * 0.5;
  nodeRing.position.set(0, floorY + 0.035, -0.30);
  nodeGroup.add(nodeRing);
  register("node_zone", nodeGroup, {
    anchor: [0.0, floorY + 0.06, -0.18],
    accent: "cobalt",
  });

  // 4a. Grounded Corner Platform Bed (z in [-1.06, +0.10]: strictly clear of rear slabs [-1.46,-1.24] & front rails [+0.54,+0.90]!)
  const bedGroup = new THREE.Group();
  const woodMat = createSurfaceMaterial("clayDark", {
    finish: "woodGrain",
    tintHex: 0x8b6748,
    darkTintHex: 0x73543a,
    roughness: 0.62,
    lockColor: true,
  });
  const bedZ = -0.48;
  const bedFrame = new THREE.Mesh(new THREE.BoxGeometry(1.40, 0.24, 1.16), woodMat);
  bedFrame.position.set(-baseW * 0.5 + 0.78, floorY + 0.14, bedZ);
  addArchitecturalEdges(bedFrame, 26);
  bedGroup.add(bedFrame);

  const headboard = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.78, 1.18), woodMat);
  headboard.position.set(-baseW * 0.5 + 0.10, floorY + 0.41, bedZ);
  addArchitecturalEdges(headboard, 26);
  bedGroup.add(headboard);

  const mattress = boxPlate({ w: 1.30, h: 0.18, d: 1.06, tone: "clayLight", finish: "felt", bevel: 0.035 });
  mattress.position.set(-baseW * 0.5 + 0.78, floorY + 0.35, bedZ);
  bedGroup.add(mattress);

  const pillow = boxPlate({ w: 0.34, h: 0.12, d: 0.58, tone: "clayMid", finish: "felt", bevel: 0.04 });
  pillow.position.set(-baseW * 0.5 + 0.34, floorY + 0.49, bedZ);
  bedGroup.add(pillow);

  register("bed_unit", bedGroup, {
    anchor: [-baseW * 0.5 + 0.55, floorY + 0.62, bedZ],
    accent: "orange",
  });

  // 4b. Mobile Acoustic Ear-Probe Carriage riding solidly on the front rails with a mechanically joined 3-arm gimbal halo
  const probeGroup = new THREE.Group();
  const probeZ = (railZ0 + railZ1) * 0.5;
  const sled = boxPlate({ w: 0.32, h: 0.09, d: 0.52, tone: "graphite", finish: "brushed", bevel: 0.015 });
  sled.position.set(0, floorY + 0.08, probeZ);
  probeGroup.add(sled);

  const standMast = strut({ from: [0, floorY + 0.12, probeZ], to: [0, floorY + 0.92, probeZ], r: 0.026, tone: "graphite" });
  probeGroup.add(standMast);

  // Machined neck collar seating the acoustic sphere + gimbal arms (zero floating parts!)
  const neckCollar = cutawayCylinder({ length: 0.08, rOuter: 0.055, rInner: 0.026, openDeg: 0, axis: "y", tone: "clayDark" });
  neckCollar.position.set(0, floorY + 0.87, probeZ);
  probeGroup.add(neckCollar);

  const earHead = new THREE.Mesh(
    new THREE.SphereGeometry(0.125, 24, 24),
    createSurfaceMaterial("clayLight", { roughness: 0.32, metalness: 0.1 }),
  );
  earHead.position.set(0, floorY + 1.03, probeZ);
  probeGroup.add(earHead);

  // Bold brushed-metal radial cross-spokes + 2 thick diagonal yoke struts visibly joining sphere, mast collar, and halo ring
  const spokeMat = createSurfaceMaterial("clayLight", { finish: "brushed", roughness: 0.32, metalness: 0.55 });
  const spokeX = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.036, 0.036), spokeMat);
  spokeX.position.set(0, floorY + 1.03, probeZ);
  addArchitecturalEdges(spokeX, 25);
  probeGroup.add(spokeX);

  const spokeZ = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.036, 0.38), spokeMat);
  spokeZ.position.set(0, floorY + 1.03, probeZ);
  addArchitecturalEdges(spokeZ, 25);
  probeGroup.add(spokeZ);

  const yokeL = strut({ from: [0, floorY + 0.85, probeZ], to: [-0.19, floorY + 1.03, probeZ], r: 0.024, tone: "clayMid", finish: "brushed" });
  const yokeR = strut({ from: [0, floorY + 0.85, probeZ], to: [0.19, floorY + 1.03, probeZ], r: 0.024, tone: "clayMid", finish: "brushed" });
  probeGroup.add(yokeL, yokeR);

  const probeRingMat = new THREE.MeshStandardMaterial({
    color: ACCENT_TOKENS.ember,
    emissive: ACCENT_TOKENS.ember,
    emissiveIntensity: 0.45,
    roughness: 0.28,
    metalness: 0.2,
  });
  const probeRing = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.028, 14, 36), probeRingMat);
  probeRing.rotation.x = Math.PI * 0.5;
  probeRing.position.set(0, floorY + 1.03, probeZ);
  probeGroup.add(probeRing);

  register("bed_listener", probeGroup, {
    anchor: [0, floorY + 1.18, probeZ],
    accent: "orange",
  });

  // 5. Cut-Only Parametric EQ (PEQ) Bedside Hardware Shaver Unit placed cleanly BEHIND the front rails
  // Occupies z in [-0.51, -0.13]: 100% clear of rear slabs (z <= -1.24) AND 100% clear of front rails (z >= +0.54)!
  const peqGroup = new THREE.Group();
  const peqX = baseW * 0.5 - 0.58;
  const peqZ = -0.32;

  const peqChassis = boxPlate({ w: 0.62, h: 0.34, d: 0.38, tone: "clayMid", finish: "brushed", bevel: 0.028 });
  peqChassis.position.set(peqX, floorY + 0.17, peqZ);
  peqGroup.add(peqChassis);

  // Dark recessed instrument face bezel facing the viewer (+Z)
  const peqFace = boxPlate({ w: 0.54, h: 0.23, d: 0.02, tone: "graphite", bevel: 0.008 });
  peqFace.position.set(peqX, floorY + 0.17, peqZ + 0.19);
  peqGroup.add(peqFace);

  // Tactile machined aluminum rotary gain knob + concentric scale ring
  const peqKnob = cutawayCylinder({ length: 0.05, rOuter: 0.070, rInner: 0.01, openDeg: 0, axis: "z", tone: "clayLight" });
  peqKnob.position.set(peqX - 0.13, floorY + 0.16, peqZ + 0.205);
  peqGroup.add(peqKnob);

  const peqDial = fastenerRing({
    radius: 0.090,
    count: 6,
    boltRadius: 0.009,
    boltHeight: 0.012,
    axis: "z",
    tone: "clayMid",
  });
  peqDial.position.set(peqX - 0.13, floorY + 0.16, peqZ + 0.202);
  peqGroup.add(peqDial);

  // Secondary Q-factor trimmer knob
  const peqKnobQ = cutawayCylinder({ length: 0.04, rOuter: 0.044, rInner: 0.008, openDeg: 0, axis: "z", tone: "clayLight" });
  peqKnobQ.position.set(peqX + 0.14, floorY + 0.14, peqZ + 0.202);
  peqGroup.add(peqKnobQ);

  // Status LED strip (lockColor so standby gold at 0 dB is never overwritten by teal focus tint!)
  const peqLedMat = new THREE.MeshStandardMaterial({
    color: ACCENT_TOKENS.gold,
    emissive: ACCENT_TOKENS.gold,
    emissiveIntensity: 0.22,
    roughness: 0.22,
    metalness: 0.15,
  });
  peqLedMat.userData = { lockColor: true };
  const peqLed = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.038, 0.022), peqLedMat);
  peqLed.position.set(peqX + 0.11, floorY + 0.23, peqZ + 0.202);
  peqGroup.add(peqLed);

  // Bolted side socket flange + low floor conduit running cleanly into the right rail pillow-block (no rail intersection!)
  const peqCollar = cutawayCylinder({ length: 0.05, rOuter: 0.042, rInner: 0.020, openDeg: 0, axis: "x", tone: "graphite" });
  peqCollar.position.set(peqX + 0.32, floorY + 0.05, peqZ);
  peqGroup.add(peqCollar);

  const peqConduit = pipe({
    points: [
      [peqX + 0.32, floorY + 0.05, peqZ],
      [baseW * 0.5 - 0.08, floorY + 0.05, peqZ],
      [baseW * 0.5 - 0.08, floorY + 0.05, railZ0 - 0.06],
    ],
    r: 0.02,
    tone: "graphite",
  });
  peqGroup.add(peqConduit);

  // Anchor near upper front instrument panel of PEQ unit
  register("peq_shaver", peqGroup, {
    anchor: [peqX + 0.10, floorY + 0.28, peqZ + 0.20],
    accent: "teal",
  });

  const colEmber = new THREE.Color(ACCENT_TOKENS.ember);
  const colCobalt = new THREE.Color(ACCENT_TOKENS.cobalt);
  const colTeal = new THREE.Color(ACCENT_TOKENS.teal);
  const colGold = new THREE.Color(ACCENT_TOKENS.gold);
  const tmpColor = new THREE.Color();

  let animTime = 0;

  return {
    engineKind: "A",
    getRegisteredIds() {
      return typeof stage.getRegisteredIds === "function" ? stage.getRegisteredIds() : [...registeredIds];
    },
    getCameraPresets() {
      return typeof stage.getCameraPresets === "function" ? stage.getCameraPresets() : Object.keys(CAMERA_PRESETS);
    },
    setFocus(ids, accents) {
      stage.setFocus(ids ?? null, accents || undefined);
    },
    setReveal(ids) {
      stage.setReveal(ids ?? null);
    },
    setCamera(preset, zoom) {
      stage.goToCamera(preset || "hero", zoom);
    },
    resetCamera() {
      stage.resetCamera();
    },
    setTheme(theme) {
      stage.setTheme(theme === "dark" ? "dark" : "light");
    },
    resize() {
      stage.resize();
    },
    getCalloutPos(targetId) {
      return stage.projectAnchor(targetId);
    },
    update(dt, sim = {}) {
      const safeDt = Number.isFinite(dt) ? Math.max(0, Math.min(dt, 0.1)) : 0.016;
      animTime += safeDt;

      const Lx = Number(sim.Lx ?? 4.2);
      const scaleX = Math.max(0.68, Math.min(1.42, Lx / 4.2));
      const roomSpan = baseW * scaleX;

      roomGroup.scale.set(scaleX, 1, 1);
      waveGroup.scale.set(scaleX, 1, 1);
      sourceGroup.position.x = -(roomSpan - baseW) * 0.5;
      bedGroup.position.x = -(roomSpan - baseW) * 0.5;
      peqGroup.position.x = (roomSpan - baseW) * 0.5;

      // Move probeGroup along the exact inner rail span so callout anchor tracks the probe cleanly
      const xFrac = Number(sim.listenerXFrac ?? 0.05);
      probeGroup.position.x = (xFrac - 0.5) * (roomSpan - 0.44);

      const slices = Array.isArray(sim.slices) ? sim.slices : [];
      const peqDb = Number(sim.appliedPeqDb ?? 0);
      const peqFrac = Math.min(1.0, Math.abs(peqDb) / 12.0);
      const osc = 0.80 + 0.20 * Math.sin(animTime * 4.5);

      for (let i = 0; i < sliceMeshes.length; i++) {
        const sl = slices[i] || { envelope: 0.3, signed: 0.0 };
        const env = Math.max(0.01, Math.min(1.5, sl.envelope));
        const hot = Math.min(1.0, env / 1.15);

        tmpColor.copy(colCobalt).lerp(peqFrac > 0.35 ? colTeal : colEmber, hot);
        const sMesh = sliceMeshes[i];
        sMesh.material.color.copy(tmpColor);
        sMesh.material.emissive.copy(tmpColor);
        sMesh.material.opacity = 0.04 + hot * 0.34 * osc;
        sMesh.scale.y = 0.16 + hot * 0.86;

        const bar = barMeshes[i];
        const barH = 0.04 + hot * 1.48;
        bar.scale.y = barH;
        bar.position.y = floorY + 0.04 + barH * 0.5;
        bar.material.color.copy(tmpColor);
      }

      const gainDb = Number(sim.pillowGainDb ?? 0);
      const hotProbe = Math.max(0, Math.min(1, (gainDb + 10) / 18));
      tmpColor.copy(colCobalt).lerp(peqFrac > 0.35 && gainDb <= 2.5 ? colTeal : colEmber, hotProbe);
      probeRingMat.color.copy(tmpColor);
      probeRingMat.emissive.copy(tmpColor);
      probeRingMat.emissiveIntensity = 0.25 + hotProbe * 0.65;

      // Standby warm gold at 0 dB, crisp teal when cut-only PEQ is engaged
      peqLedMat.color.copy(peqFrac > 0.05 ? colTeal : colGold);
      peqLedMat.emissive.copy(peqFrac > 0.05 ? colTeal : colGold);
      peqLedMat.emissiveIntensity = peqFrac > 0.05 ? 0.35 + peqFrac * 1.1 : 0.25;

      ambientWave.update(safeDt, {
        speedScale: 0.45 + (Number(sim.freqHz ?? 41) / 160) * 0.9,
        opacityScale: 0.28 + (1 - peqFrac * 0.5) * 0.48,
        colorHex: peqFrac > 0.4 ? ACCENT_TOKENS.teal : ACCENT_TOKENS.ember,
      });

      stage.render(safeDt);
    },
  };
}

globalThis.STUDIO_SCENE = { mount };
