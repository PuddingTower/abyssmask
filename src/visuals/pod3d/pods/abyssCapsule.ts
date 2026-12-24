/**
 * abyssCapsule.ts
 * Pod 1: Abyssal Pressure Capsule (深海胶囊潜眠舱)
 *
 * Spatial & Material Highlights:
 *   - Cylindrical submarine pressure hull with 4 beveled dark-titanium structural ribs
 *     and quilted dark-slate acoustic hull liners.
 *   - 14 cm thick recessed 3-bevel titanium circular viewport flange (>= 72 segs) studded with
 *     12 3D hexagonal burnished naval-brass bolts + bottom 2000K depth indicator micro-LED.
 *   - 6-blade rotating armored iris blackout shutter (curtainClose: 0 -> 1 swirls blades shut).
 *   - Dynamic m=2,3,5 coprime underwater caustics projected onto curved hull ceiling & foreground duvet.
 *   - Foreground 64x64 wrinkled basalt-grey velvet duvet & charcoal pillow; left brass-caged
 *     1950K bulkhead sconce lamp, recessed 1900K digital micro-clock, and analog brass depth gauge.
 */

import * as THREE from 'three';
import type { RoomPropsState, VisualControlState } from '../../../types';
import {
  createBedsideClockGroup,
  createBeveledPanel,
  createBeveledWindowWall,
  createBrassDimmerSwitchGroup,
  createCircularFlangeRing,
  createHexBoltGeometry,
  createIrisBladeGeometry,
  createPlushPillowGeometry,
  createQuiltedDuvetGeometry,
  createStructuralRibRing
} from '../PodGeometryKit';
import {
  BedsideClockDisplay,
  createPodGIUniforms,
  disposePodObject3D,
  makeBrassMaterial,
  makeFabricMaterial,
  makeTitaniumMaterial,
  setPodOccluders,
  type InteractiveHotspot,
  type PodFeedbackLight,
  type PodHandle,
  type PodPbrTextureLibrary
} from '../PodMaterialsAndGI';
import {
  createPortalUniforms,
  createWindowPortalMaterial,
  evaluatePortalLightFeedback
} from '../WindowPortalShaders';

export function buildAbyssCapsulePod(texLib: PodPbrTextureLibrary): PodHandle {
  const group = new THREE.Group();
  group.name = 'pod-abyss-capsule';

  const gi = createPodGIUniforms(1);
  const lampPos = new THREE.Vector3(-0.62, 0.92, -0.44);
  const winPos = new THREE.Vector3(0.20, 0.80, -1.12);

  gi.uGiLampPos.value.copy(lampPos);
  gi.uGiLampColor.value.setRGB(1.0, 0.55, 0.19); // 1950K naval amber
  gi.uGiWindowPos.value.copy(winPos);
  gi.uGiWindowNormal.value.set(0, 0, 1);
  gi.uGiNightFloor.value.setRGB(0.14, 0.25, 0.29);
  gi.uGiRoomCenter.value.set(-0.05, 0.76, -0.30);
  gi.uGiRoomHalf.value.set(1.05, 0.78, 1.32);

  // Analytic Contact AO spheres (pillow crease, duvet fold, instrument shelf, flange collar, bunk corner)
  setPodOccluders(gi, [
    [-0.32, 0.44, 0.36, 0.24],
    [-0.18, 0.38, -0.22, 0.30],
    [-0.58, 0.58, -0.58, 0.14],
    [-0.64, 0.90, -0.44, 0.11],
    [0.20, 0.80, -1.08, 0.18],
    [-0.62, 0.40, -0.88, 0.24]
  ]);

  // PBR Materials
  const hullTiMat = makeTitaniumMaterial(texLib, gi, {
    key: 'abyss-hull',
    color: 0x1d272c,
    roughness: 0.42,
    metalness: 0.68,
    repeat: 5
  });
  const flangeTiMat = makeTitaniumMaterial(texLib, gi, {
    key: 'abyss-flange',
    color: 0x2b3940,
    roughness: 0.31,
    metalness: 0.78,
    repeat: 3.5
  });
  const acousticPadMat = makeFabricMaterial(texLib, gi, {
    key: 'abyss-acoustic',
    color: 0x161f24,
    sheenColor: 0x45626b,
    roughness: 0.91,
    repeat: 9
  });
  const duvetMat = makeFabricMaterial(texLib, gi, {
    key: 'abyss-duvet',
    color: 0x2b343a,
    sheenColor: 0x9b7e63,
    roughness: 0.86,
    repeat: 7
  });
  const pillowMat = makeFabricMaterial(texLib, gi, {
    key: 'abyss-pillow',
    color: 0x384248,
    sheenColor: 0xd0a882,
    roughness: 0.88,
    repeat: 8
  });
  const mattressMat = makeFabricMaterial(texLib, gi, {
    key: 'abyss-mattress',
    color: 0x1b2226,
    roughness: 0.92,
    repeat: 6
  });
  const brassMat = makeBrassMaterial(texLib, gi, {
    key: 'abyss-brass',
    color: 0xc9964e,
    roughness: 0.26
  });

  const filamentMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.8, 0.96, 0.34),
    toneMapped: true
  });
  const depthLedMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.25, 0.68, 0.22),
    toneMapped: true
  });

  // 1. Cylindrical Submarine Pressure Hull Shell + 4 Beveled Structural Ribs
  const shellGeom = new THREE.CylinderGeometry(1.16, 1.16, 2.75, 64, 1, true);
  shellGeom.rotateX(Math.PI * 0.5);
  // Flip inward
  shellGeom.scale(-1, 1, 1);
  shellGeom.computeVertexNormals();
  const shellMesh = new THREE.Mesh(shellGeom, acousticPadMat);
  shellMesh.position.set(0.0, 0.82, -0.15);
  group.add(shellMesh);

  const ribGeom = createStructuralRibRing('circle', 2.02, 1.98, 0.14, 0.09, 0.010);
  for (const rz of [0.35, -0.15, -0.62, -1.04]) {
    const rib = new THREE.Mesh(ribGeom, hullTiMat);
    rib.position.set(0.0, 0.82, rz);
    group.add(rib);
  }

  // Forward Pressure Bulkhead with Circular Viewport Cutout (R_glass = 0.37m)
  const R_GLASS = 0.37;
  const bulkhead = new THREE.Mesh(
    createBeveledWindowWall(
      2.65,
      2.65,
      0.08,
      { kind: 'circle', radius: R_GLASS + 0.02, cx: winPos.x, cy: winPos.y, segments: 72 },
      { bevelThickness: 0.010, bevelSize: 0.009, wallCenterY: 0.82 }
    ),
    hullTiMat
  );
  bulkhead.position.set(0, 0, winPos.z + 0.02);
  group.add(bulkhead);

  // Rear head-wall closure behind camera so grazing reflections/AO stay enclosed
  const rearBulkhead = new THREE.Mesh(
    createBeveledPanel(2.35, 2.25, 0.06, 0.04),
    hullTiMat
  );
  rearBulkhead.position.set(0, 0.82, 1.18);
  group.add(rearBulkhead);

  // 2. 14 cm Thick Recessed 3-Bevel Titanium Viewport Flange + 12 3D Hex Brass Bolts
  const outerFlange = new THREE.Mesh(
    createCircularFlangeRing(0.50, R_GLASS + 0.025, 0.14, 72, 0.011),
    flangeTiMat
  );
  outerFlange.position.set(winPos.x, winPos.y, winPos.z + 0.04);
  group.add(outerFlange);

  const innerCollar = new THREE.Mesh(
    createCircularFlangeRing(R_GLASS + 0.032, R_GLASS - 0.006, 0.10, 72, 0.008),
    flangeTiMat
  );
  innerCollar.position.set(winPos.x, winPos.y, winPos.z + 0.015);
  group.add(innerCollar);

  const boltGeom = createHexBoltGeometry(0.0155, 0.016);
  const R_BOLT_RING = 0.448;
  for (let i = 0; i < 12; i++) {
    // Straddle bottom-dead-center cleanly so bottom houses 2000K depth indicator LED
    const ang = -Math.PI * 0.5 + ((i + 0.5) / 12) * Math.PI * 2;
    const bolt = new THREE.Mesh(boltGeom, brassMat);
    bolt.position.set(
      winPos.x + Math.cos(ang) * R_BOLT_RING,
      winPos.y + Math.sin(ang) * R_BOLT_RING,
      winPos.z + 0.112
    );
    bolt.rotation.z = ang * 0.7;
    group.add(bolt);
  }

  // Bottom 2000K warm amber depth-indicator micro-light embedded in flange
  const depthLed = new THREE.Mesh(new THREE.SphereGeometry(0.0075, 16, 12), depthLedMat);
  depthLed.position.set(winPos.x, winPos.y - R_BOLT_RING, winPos.z + 0.112);
  group.add(depthLed);

  // 3. 6-Blade Rotating Armored Iris Blackout Shutter + Manual Brass Override Handle (Curtain Hotspot!)
  const irisGroup = new THREE.Group();
  irisGroup.position.set(winPos.x, winPos.y, winPos.z + 0.012);
  group.add(irisGroup);

  const bladeGeom = createIrisBladeGeometry(R_GLASS * 1.06, 0.012);
  const irisPivots: THREE.Group[] = [];
  for (let i = 0; i < 6; i++) {
    const baseAngle = (i / 6) * Math.PI * 2;
    const pivot = new THREE.Group();
    pivot.position.set(
      Math.cos(baseAngle) * (R_GLASS * 0.96),
      Math.sin(baseAngle) * (R_GLASS * 0.96),
      i * 0.0014
    );
    const bladeMesh = new THREE.Mesh(bladeGeom, flangeTiMat);
    pivot.add(bladeMesh);
    pivot.userData.baseAngle = baseAngle;
    irisGroup.add(pivot);
    irisPivots.push(pivot);
  }

  // Tactile Brass Iris Lever Handle on lower-left of flange (easy thumb reach!)
  const irisHandleGroup = new THREE.Group();
  irisHandleGroup.position.set(winPos.x - 0.44, winPos.y - 0.24, winPos.z + 0.125);
  const handleBase = new THREE.Mesh(
    createBeveledPanel(0.056, 0.095, 0.022, 0.012, { bevelThickness: 0.005 }),
    hullTiMat
  );
  const handleLever = new THREE.Mesh(
    createBeveledPanel(0.024, 0.068, 0.026, 0.008, { bevelThickness: 0.004 }),
    brassMat
  );
  handleLever.position.z = 0.018;
  irisHandleGroup.add(handleBase, handleLever);
  group.add(irisHandleGroup);

  // 4. 3D Deep-Sea Window Portal Disc
  const portalUniforms = createPortalUniforms({
    origin: new THREE.Vector3(winPos.x, winPos.y, winPos.z - 0.02),
    right: new THREE.Vector3(1, 0, 0),
    up: new THREE.Vector3(0, 1, 0),
    forward: new THREE.Vector3(0, 0, -1),
    halfWidth: R_GLASS,
    halfHeight: R_GLASS,
    lampPos,
    isCircular: true
  });
  const portalMat = createWindowPortalMaterial('abyss', portalUniforms);
  const portalMesh = new THREE.Mesh(new THREE.CircleGeometry(R_GLASS + 0.012, 72), portalMat);
  portalMesh.position.set(winPos.x, winPos.y, winPos.z - 0.02);
  group.add(portalMesh);

  // 5. Bunk Platform, 64x64 Wrinkled Duvet & Side-Sleeper Pillow (Foreground Refuge Layer!)
  const bunkDeck = new THREE.Mesh(
    createBeveledPanel(1.24, 2.05, 0.16, 0.022, { bevelThickness: 0.010 }),
    hullTiMat
  );
  bunkDeck.rotation.x = Math.PI * 0.5;
  bunkDeck.position.set(-0.22, 0.28, -0.10);
  group.add(bunkDeck);

  const mattress = new THREE.Mesh(
    createBeveledPanel(1.16, 1.96, 0.13, 0.036, { bevelThickness: 0.012 }),
    mattressMat
  );
  mattress.rotation.x = Math.PI * 0.5;
  mattress.position.set(-0.22, 0.39, -0.10);
  group.add(mattress);

  const duvet = new THREE.Mesh(
    createQuiltedDuvetGeometry(1.18, 1.46, 0.125, 'baffle', 64, 64, 3.1),
    duvetMat
  );
  duvet.position.set(-0.20, 0.455, -0.26);
  group.add(duvet);

  const pillow = new THREE.Mesh(
    createPlushPillowGeometry(0.60, 0.38, 0.155, 64, 1.9),
    pillowMat
  );
  pillow.position.set(-0.32, 0.51, 0.38);
  pillow.rotation.y = 0.22;
  group.add(pillow);

  // Secondary bolster cushion along left curved hull wall
  const bolster = new THREE.Mesh(
    createPlushPillowGeometry(0.86, 0.22, 0.16, 64, 4.7),
    acousticPadMat
  );
  bolster.rotation.y = Math.PI * 0.5;
  bolster.rotation.z = 0.24;
  bolster.position.set(-0.74, 0.53, -0.24);
  group.add(bolster);

  // 6. Left Wall Brass-Caged 1950K Bulkhead Sconce Lamp + Dimmer Wheel (Lamp Hotspot!)
  const sconceGroup = new THREE.Group();
  sconceGroup.position.copy(lampPos);
  sconceGroup.rotation.y = 1.12;

  const sconceBack = new THREE.Mesh(
    createBeveledPanel(0.11, 0.20, 0.024, 0.032, { bevelThickness: 0.006 }),
    hullTiMat
  );
  sconceGroup.add(sconceBack);

  const brassCollarTop = new THREE.Mesh(
    createBeveledPanel(0.078, 0.022, 0.068, 0.012, { bevelThickness: 0.004 }),
    brassMat
  );
  brassCollarTop.position.set(0, 0.058, 0.032);
  const brassCollarBot = brassCollarTop.clone();
  brassCollarBot.position.set(0, -0.058, 0.032);
  sconceGroup.add(brassCollarTop, brassCollarBot);

  const glassTubeMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0xffb468),
    emissive: new THREE.Color(0xff8424),
    emissiveIntensity: 1.2,
    roughness: 0.22,
    transmission: 0.0,
    transparent: true,
    opacity: 0.92
  });
  const bulbCore = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.020, 0.095, 24), glassTubeMat);
  bulbCore.position.set(0, 0, 0.034);
  const innerFilament = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.075, 12), filamentMat);
  innerFilament.position.set(0, 0, 0.034);
  sconceGroup.add(bulbCore, innerFilament);

  // 3 curved brass protective cage ribs over bulb
  for (const ang of [-0.55, 0, 0.55]) {
    const guardBar = new THREE.Mesh(new THREE.CylinderGeometry(0.0032, 0.0032, 0.115, 10), brassMat);
    guardBar.position.set(Math.sin(ang) * 0.032, 0, 0.034 + Math.cos(ang) * 0.030);
    sconceGroup.add(guardBar);
  }

  const dimmerSwitch = createBrassDimmerSwitchGroup(hullTiMat, brassMat, depthLedMat);
  dimmerSwitch.position.set(0, -0.145, 0.008);
  sconceGroup.add(dimmerSwitch);
  group.add(sconceGroup);

  // 7. Left Instrument Shelf: Diegetic 1900K Micro-Clock + Analog Brass Depth Gauge (Clock & Weather Hotspots!)
  const consoleShelf = new THREE.Mesh(
    createBeveledPanel(0.24, 0.034, 0.44, 0.016, { bevelThickness: 0.006 }),
    hullTiMat
  );
  consoleShelf.position.set(-0.62, 0.57, -0.58);
  consoleShelf.rotation.y = 0.20;
  group.add(consoleShelf);

  const clockDisplay = new BedsideClockDisplay();
  const clockUnit = createBedsideClockGroup(flangeTiMat, brassMat, clockDisplay.material, 0.136, 0.072, 0.044);
  clockUnit.group.position.set(-0.56, 0.588, -0.51);
  clockUnit.group.rotation.y = 0.86;
  group.add(clockUnit.group);

  // Analog Brass Pressure / Ocean Current Gauge with precision 1200m CanvasTexture dial (Weather Hotspot)
  const gaugeGroup = new THREE.Group();
  gaugeGroup.position.set(-0.54, 0.78, -0.74);
  gaugeGroup.rotation.y = 0.56;

  const gaugeHousing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.067, 0.070, 0.026, 48),
    hullTiMat
  );
  gaugeHousing.rotation.x = Math.PI * 0.5;
  gaugeHousing.position.z = -0.005;

  const gaugeBezel = new THREE.Mesh(
    createCircularFlangeRing(0.068, 0.052, 0.024, 64, 0.006),
    brassMat
  );
  gaugeBezel.position.z = 0.001;

  const dialCanvas = document.createElement('canvas');
  dialCanvas.width = 512;
  dialCanvas.height = 512;
  const dCtx = dialCanvas.getContext('2d');
  if (dCtx) {
    dCtx.fillStyle = '#071115';
    dCtx.fillRect(0, 0, 512, 512);
    dCtx.strokeStyle = 'rgba(72, 168, 178, 0.34)';
    dCtx.lineWidth = 6;
    dCtx.beginPath();
    dCtx.arc(256, 256, 220, 0, Math.PI * 2);
    dCtx.stroke();
    for (let t = 0; t <= 16; t++) {
      const a = Math.PI * 0.75 + (t / 16) * Math.PI * 1.5;
      const major = t % 4 === 0;
      const r0 = major ? 164 : 184;
      const r1 = 208;
      dCtx.strokeStyle = major ? 'rgba(235, 162, 86, 0.90)' : 'rgba(95, 170, 178, 0.48)';
      dCtx.lineWidth = major ? 8 : 4;
      dCtx.beginPath();
      dCtx.moveTo(256 + Math.cos(a) * r0, 256 + Math.sin(a) * r0);
      dCtx.lineTo(256 + Math.cos(a) * r1, 256 + Math.sin(a) * r1);
      dCtx.stroke();
    }
    dCtx.fillStyle = 'rgba(225, 162, 92, 0.86)';
    dCtx.font = 'bold 48px ui-monospace, monospace';
    dCtx.textAlign = 'center';
    dCtx.fillText('1200m', 256, 354);
    dCtx.fillStyle = 'rgba(90, 175, 185, 0.72)';
    dCtx.font = '32px ui-monospace, monospace';
    dCtx.fillText('DEPTH', 256, 398);
  }
  const dialTex = new THREE.CanvasTexture(dialCanvas);
  dialTex.colorSpace = THREE.SRGBColorSpace;
  const gaugeFaceMat = new THREE.MeshBasicMaterial({ map: dialTex });
  const gaugeFace = new THREE.Mesh(new THREE.CircleGeometry(0.053, 64), gaugeFaceMat);
  gaugeFace.position.set(0, 0, 0.004);

  // True-center tapered watch/pressure-gauge needle mounted on pivot at (0, 0, 0.0085)
  const needlePivot = new THREE.Group();
  needlePivot.position.set(0, 0, 0.0085);
  const needleShape = new THREE.Shape();
  needleShape.moveTo(-0.0020, -0.010);
  needleShape.lineTo(0.0020, -0.010);
  needleShape.lineTo(0.0025, 0.0);
  needleShape.lineTo(0.0007, 0.039);
  needleShape.lineTo(-0.0007, 0.039);
  needleShape.lineTo(-0.0025, 0.0);
  needleShape.closePath();
  const needleGeom = new THREE.ExtrudeGeometry(needleShape, {
    depth: 0.0018,
    bevelEnabled: true,
    bevelThickness: 0.0004,
    bevelSize: 0.00035,
    bevelSegments: 2
  });
  needleGeom.translate(0, 0, -0.0009);
  const needleMesh = new THREE.Mesh(needleGeom, depthLedMat);
  needleMesh.position.set(0, 0, 0);
  needlePivot.add(needleMesh);

  const pivotCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0052, 0.0064, 0.0042, 24),
    brassMat
  );
  pivotCap.rotation.x = Math.PI * 0.5;
  pivotCap.position.set(0, 0, 0.0102);

  const gaugeGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x102228,
    roughness: 0.08,
    metalness: 0.1,
    transparent: true,
    opacity: 0.14,
    depthWrite: false
  });
  const gaugeGlass = new THREE.Mesh(new THREE.CircleGeometry(0.0535, 48), gaugeGlassMat);
  gaugeGlass.position.set(0, 0, 0.0124);

  gaugeGroup.add(gaugeHousing, gaugeBezel, gaugeFace, needlePivot, pivotCap, gaugeGlass);
  group.add(gaugeGroup);

  // Right-side brushed brass vertical hydraulic pressure pipes & warm micro-valve indicator
  for (const px of [0.76, 0.81]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 1.38, 16), brassMat);
    pipe.position.set(px, 0.84, -0.96);
    group.add(pipe);
  }
  const valveWheel = new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.006, 12, 28), brassMat);
  valveWheel.position.set(0.76, 0.72, -0.93);
  valveWheel.rotation.y = -0.52;
  group.add(valveWheel);

  // 8. Physical Lights (NO white AmbientLight! Purely local 1950K lamp specular + deep-sea window rim)
  const lampLight = new THREE.PointLight(0xff8e36, 0.95, 3.2, 1.75);
  lampLight.position.set(lampPos.x + 0.08, lampPos.y - 0.02, lampPos.z + 0.06);
  group.add(lampLight);

  const seaRimLight = new THREE.PointLight(0x28909e, 0.55, 3.6, 1.5);
  seaRimLight.position.set(winPos.x, winPos.y + 0.05, winPos.z + 0.18);
  group.add(seaRimLight);

  const hotspots: InteractiveHotspot[] = [
    { key: 'lamp', mesh: sconceGroup, label: '潜舱壁灯调光' },
    { key: 'curtain', mesh: irisHandleGroup, label: '虹膜防爆遮光门', dragAxis: 'vertical', dragSign: 1 },
    { key: 'weather', mesh: gaugeGroup, label: '深海暗涌与海雪强度' },
    { key: 'clock', mesh: clockUnit.group, label: '潜航微光钟模式' }
  ];

  const feedback: PodFeedbackLight = {
    windowBounceColor: new THREE.Color(0.05, 0.21, 0.24),
    windowBounceStrength: 1.0,
    causticStrength: 0.32,
    sweepPhase: 0,
    sweepStrength: 0,
    emberStrength: 0
  };

  const defaultEye = new THREE.Vector3(-0.28, 0.74, 0.44);
  const defaultTarget = new THREE.Vector3(0.06, 0.72, -1.08);

  return {
    id: 'abyss',
    group,
    hotspots,
    defaultEye,
    defaultTarget,
    swayAmpRad: 0,
    update: (
      timeSec: number,
      loopDur: number,
      state: VisualControlState,
      roomProps: RoomPropsState
    ): PodFeedbackLight => {
      const safeDur = Math.max(loopDur, 0.001);
      const rawPhase = (timeSec / safeDur) % 1;
      const phase = rawPhase < 0 ? rawPhase + 1 : rawPhase;
      const theta = phase * Math.PI * 2;

      const lampLvl = Math.max(0, Math.min(1, roomProps.lampLevel));
      const curtain = Math.max(0, Math.min(1, roomProps.curtainClose));
      const weather = Math.max(0, Math.min(1, roomProps.weatherIntensity));

      evaluatePortalLightFeedback('abyss', timeSec, safeDur, weather, state.lowEnergy, feedback);

      // Update 6-blade rotating armored iris shutter:
      // At curtainClose = 0.0, blades retract outward behind the titanium flange ring;
      // as curtainClose -> 1.0, blades swirl inward to seal the circular porthole!
      for (const pivot of irisPivots) {
        const baseA = pivot.userData.baseAngle as number;
        const sweep = THREE.MathUtils.lerp(2.26, 0.56, curtain);
        pivot.rotation.z = baseA + sweep;
      }
      irisGroup.visible = curtain > 0.02;
      handleLever.position.y = THREE.MathUtils.lerp(0.018, -0.018, curtain);

      // Update lamp glow & knob rotation
      const lampBreath = 0.96 + 0.04 * Math.cos(theta);
      lampLight.intensity = 0.75 * lampLvl * lampBreath;
      glassTubeMat.emissiveIntensity = 0.06 + 1.12 * lampLvl * lampBreath;
      filamentMat.color.setRGB(
        0.12 + 1.45 * lampLvl,
        0.06 + 0.76 * lampLvl,
        0.02 + 0.24 * lampLvl
      );
      const knob = dimmerSwitch.getObjectByName('knobDial');
      if (knob) knob.rotation.z = (0.5 - lampLvl) * 2.4;

      // Update gauge needle by weatherIntensity & depth LED breathing (clockwise: 0 -> bottom-left, 0.5 -> top, 1 -> bottom-right)
      needlePivot.rotation.z =
        THREE.MathUtils.lerp(Math.PI * 0.75, -Math.PI * 0.75, weather) +
        0.02 * Math.sin(theta * 2.0);
      const ledPulse = 0.78 + 0.22 * Math.cos(theta);
      depthLedMat.color.setRGB(1.15 * ledPulse, 0.62 * ledPulse, 0.20 * ledPulse);

      // Update window rim light & Dual-Basis Soft GI uniforms
      const openGain = 1.0 - 0.90 * curtain;
      seaRimLight.color.copy(feedback.windowBounceColor);
      seaRimLight.intensity = 1.35 * openGain;

      gi.uGiLampLevel.value = lampLvl * lampBreath;
      gi.uGiCurtainClose.value = curtain;
      gi.uGiWindowColor.value.copy(feedback.windowBounceColor);
      gi.uGiPhase.value = phase;
      gi.uGiCausticStrength.value = feedback.causticStrength;

      // Update portal uniforms
      portalUniforms.uTime.value = timeSec;
      portalUniforms.uLoopDuration.value = safeDur;
      portalUniforms.uWeatherIntensity.value = weather;
      portalUniforms.uLampLevel.value = lampLvl;
      portalUniforms.uCurtainClose.value = curtain;
      portalUniforms.uLowEnergy.value = state.lowEnergy;
      portalUniforms.uMidEnergy.value = state.midEnergy;

      // Update zero-per-frame cached 1900K bedside digital clock
      clockDisplay.update(roomProps.clockMode, roomProps.clockText, roomProps.stageTag);

      return feedback;
    },
    dispose: () => {
      clockDisplay.dispose();
      portalMat.dispose();
      glassTubeMat.dispose();
      filamentMat.dispose();
      depthLedMat.dispose();
      dialTex.dispose();
      gaugeFaceMat.dispose();
      gaugeGlassMat.dispose();
      disposePodObject3D(group);
    }
  };
}
