/**
 * sleeperTrain.ts
 * Pod 2: Rainy-Night Luxury Sleeper Train Compartment (雨夜火车软卧舱)
 *
 * Spatial & Material Highlights:
 *   - Domain-warped American walnut wainscoting & beveled window casing paired with
 *     deep forest-emerald (#132A22) tufted wool-velvet berth wall & arched carriage ceiling.
 *   - Under-window beveled folding walnut side-table holding a thick stoneware ceramic tea mug
 *     with deterministic 30s-periodic rising warm steam wisps + angled 1900K micro-clock.
 *   - Vintage burnished-brass wall sconce lamp with hanging brass bead pull-chain (1950K).
 *   - Draggable pleated velvet pull-down blackout roller blind with weighted brass pull-bar.
 *   - Ultra-dim reassuring LOCKED emerald/amber safety micro-indicator above compartment doorframe.
 *   - Every 15s/30s integer cycle, a passing 2000K platform lantern sweeps warm light across the ceiling.
 */

import * as THREE from 'three';
import type { RoomPropsState, VisualControlState } from '../../../types';
import {
  createBedsideClockGroup,
  createBeveledPanel,
  createBeveledWindowWall,
  createCeramicMugGroup,
  createCircularFlangeRing,
  createPleatedShadeGeometry,
  createPlushPillowGeometry,
  createQuiltedDuvetGeometry
} from '../PodGeometryKit';
import {
  BedsideClockDisplay,
  createPeriodicMugSteam,
  createPodGIUniforms,
  disposePodObject3D,
  makeBrassMaterial,
  makeCeramicMaterial,
  makeFabricMaterial,
  makeTitaniumMaterial,
  makeWalnutMaterial,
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

export function buildSleeperTrainPod(texLib: PodPbrTextureLibrary): PodHandle {
  const group = new THREE.Group();
  group.name = 'pod-sleeper-train';

  const gi = createPodGIUniforms(2);
  const lampPos = new THREE.Vector3(-0.62, 0.94, -0.46);
  const winPos = new THREE.Vector3(0.18, 0.86, -1.10);

  gi.uGiLampPos.value.copy(lampPos);
  gi.uGiLampColor.value.setRGB(1.0, 0.56, 0.20); // 1950K warm brass sconce
  gi.uGiWindowPos.value.copy(winPos);
  gi.uGiWindowNormal.value.set(0, 0, 1);
  gi.uGiNightFloor.value.setRGB(0.16, 0.18, 0.21);
  gi.uGiRoomCenter.value.set(-0.04, 0.78, -0.28);
  gi.uGiRoomHalf.value.set(1.04, 0.82, 1.32);

  // Analytic Contact AO spheres: mug base on walnut table, clock base, pillow seam, blanket fold, table bracket
  setPodOccluders(gi, [
    [-0.08, 0.56, -0.78, 0.075], // Ceramic mug contact shadow ring on walnut tabletop!
    [-0.27, 0.56, -0.73, 0.085], // Bedside clock contact shadow on tabletop!
    [-0.33, 0.46, 0.36, 0.23],   // Pillow-to-mattress crease
    [-0.20, 0.39, -0.22, 0.28],  // Duvet crease
    [-0.65, 0.92, -0.46, 0.10],  // Brass sconce wall base
    [-0.16, 0.48, -0.96, 0.16]   // Under-table wall knee shadow
  ]);

  // PBR Materials (matte oiled walnut eliminates plastic specular hotspots)
  const walnutMat = makeWalnutMaterial(texLib, gi, {
    key: 'train-walnut',
    repeatX: 4.5,
    repeatY: 3.0,
    roughness: 0.70
  });
  const darkWalnutTrimMat = makeWalnutMaterial(texLib, gi, {
    key: 'train-walnut-dark',
    tint: 0xc2ab9a,
    repeatX: 4.5,
    repeatY: 3.5,
    roughness: 0.64
  });
  const emeraldUpholsteryMat = makeFabricMaterial(texLib, gi, {
    key: 'train-emerald',
    color: 0x152d25,
    sheenColor: 0x4b7868,
    roughness: 0.88,
    repeat: 8
  });
  const ceilingMat = makeFabricMaterial(texLib, gi, {
    key: 'train-ceiling',
    color: 0x2c2824,
    sheenColor: 0x706254,
    roughness: 0.92,
    repeat: 10
  });
  const linenPillowMat = makeFabricMaterial(texLib, gi, {
    key: 'train-pillow',
    color: 0x60564c,
    sheenColor: 0xe2be98,
    roughness: 0.87,
    repeat: 9
  });
  const woolBlanketMat = makeFabricMaterial(texLib, gi, {
    key: 'train-blanket',
    color: 0x38322c,
    sheenColor: 0xc69b72,
    roughness: 0.88,
    repeat: 7
  });
  const velvetShadeMat = makeFabricMaterial(texLib, gi, {
    key: 'train-velvet-shade',
    color: 0x2d2428,
    sheenColor: 0x82727c,
    roughness: 0.89,
    repeat: 8,
    side: THREE.DoubleSide
  });
  const brassMat = makeBrassMaterial(texLib, gi, {
    key: 'train-brass',
    color: 0xd09c52,
    roughness: 0.25
  });
  const darkMetalMat = makeTitaniumMaterial(texLib, gi, {
    key: 'train-metal',
    color: 0x222629,
    roughness: 0.40
  });
  const mugMat = makeCeramicMaterial(gi, 0x4e433a, 0.28);
  const teaMat = makeCeramicMaterial(gi, 0x221208, 0.08);

  // 1. Compartment Architecture: Walnut Window Wall + Emerald Tufted Berth Wall + Arched Carriage Ceiling
  const WIN_W = 0.86;
  const WIN_H = 0.56;
  const WIN_R = 0.075;

  const frontWall = new THREE.Mesh(
    createBeveledWindowWall(
      2.45,
      2.45,
      0.08,
      { kind: 'roundRect', width: WIN_W, height: WIN_H, radius: WIN_R, cx: winPos.x, cy: winPos.y },
      { bevelThickness: 0.010, bevelSize: 0.009, wallCenterY: 0.86 }
    ),
    walnutMat
  );
  frontWall.position.set(0, 0, winPos.z + 0.02);
  group.add(frontWall);

  // Raised beveled walnut window casing trim & deep windowsill ledge
  const windowTrim = new THREE.Mesh(
    createBeveledWindowWall(
      WIN_W + 0.14,
      WIN_H + 0.13,
      0.045,
      { kind: 'roundRect', width: WIN_W + 0.01, height: WIN_H + 0.01, radius: WIN_R },
      { bevelThickness: 0.008, bevelSize: 0.007 }
    ),
    darkWalnutTrimMat
  );
  windowTrim.position.set(winPos.x, winPos.y, winPos.z + 0.055);
  group.add(windowTrim);

  const windowSill = new THREE.Mesh(
    createBeveledPanel(WIN_W + 0.20, 0.032, 0.12, 0.010, { bevelThickness: 0.006 }),
    darkWalnutTrimMat
  );
  windowSill.position.set(winPos.x, winPos.y - WIN_H * 0.5 - 0.045, winPos.z + 0.075);
  group.add(windowSill);

  // Classic luxury sleeper brass window guard rail across lower pane
  const brassGuardRail = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0052, 0.0052, WIN_W + 0.02, 16),
    brassMat
  );
  brassGuardRail.rotation.z = Math.PI * 0.5;
  brassGuardRail.position.set(winPos.x, winPos.y - WIN_H * 0.32, winPos.z + 0.045);
  group.add(brassGuardRail);

  // Left Compartment Berth Wall: Lower Walnut Wainscoting + Upper Deep Forest-Emerald Tufted Acoustic Panels
  const leftWainscot = new THREE.Mesh(
    createBeveledPanel(2.35, 0.78, 0.05, 0.016, { bevelThickness: 0.008 }),
    walnutMat
  );
  leftWainscot.rotation.y = Math.PI * 0.5;
  leftWainscot.position.set(-0.72, 0.39, -0.10);
  group.add(leftWainscot);

  // 3 tufted emerald soft wall cushions along left sleeper wall
  for (let i = 0; i < 3; i++) {
    const tuftPanel = new THREE.Mesh(
      createBeveledPanel(0.72, 0.76, 0.065, 0.024, { bevelThickness: 0.012 }),
      emeraldUpholsteryMat
    );
    tuftPanel.rotation.y = Math.PI * 0.5;
    tuftPanel.position.set(-0.71, 1.15, 0.58 - i * 0.74);
    group.add(tuftPanel);
  }

  // Horizontal walnut chair-rail molding with brass inlay strip
  const chairRail = new THREE.Mesh(
    createBeveledPanel(2.35, 0.046, 0.068, 0.010, { bevelThickness: 0.006 }),
    darkWalnutTrimMat
  );
  chairRail.rotation.y = Math.PI * 0.5;
  chairRail.position.set(-0.70, 0.77, -0.10);
  group.add(chairRail);

  // Right Compartment Wall + Doorframe + Ultra-Dim LOCKED Safety Micro-Indicator
  const rightWall = new THREE.Mesh(
    createBeveledPanel(2.35, 1.85, 0.05, 0.016, { bevelThickness: 0.008 }),
    walnutMat
  );
  rightWall.rotation.y = -Math.PI * 0.5;
  rightWall.position.set(0.88, 0.88, -0.10);
  group.add(rightWall);

  // Compartment Door Beveled Molding & LOCKED Green/Amber Safety Micro-Indicator
  const doorFrame = new THREE.Mesh(
    createBeveledPanel(0.58, 1.48, 0.035, 0.014, { bevelThickness: 0.007 }),
    darkWalnutTrimMat
  );
  doorFrame.rotation.y = -Math.PI * 0.5;
  doorFrame.position.set(0.855, 0.76, -0.58);
  group.add(doorFrame);

  const lockBadgePlate = new THREE.Mesh(
    createBeveledPanel(0.088, 0.032, 0.016, 0.006, { bevelThickness: 0.003 }),
    darkMetalMat
  );
  lockBadgePlate.position.set(0.72, 1.24, -1.04);
  group.add(lockBadgePlate);

  const lockedGreenMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.18, 0.52, 0.34) });
  const lockedAmberMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.68, 0.40, 0.14) });
  const lockDotGreen = new THREE.Mesh(new THREE.SphereGeometry(0.0042, 12, 10), lockedGreenMat);
  lockDotGreen.position.set(0.70, 1.24, -1.03);
  const lockDotAmber = new THREE.Mesh(new THREE.SphereGeometry(0.0034, 12, 10), lockedAmberMat);
  lockDotAmber.position.set(0.735, 1.24, -1.03);
  group.add(lockDotGreen, lockDotAmber);

  // Gently Arched Carriage Ceiling + Transverse Walnut Ceiling Ribs (catches 15s passing lantern sweep!)
  const archGeom = new THREE.CylinderGeometry(1.06, 1.06, 2.45, 48, 1, true, -Math.PI * 0.44, Math.PI * 0.88);
  archGeom.rotateZ(Math.PI * 0.5);
  archGeom.rotateY(Math.PI * 0.5);
  archGeom.scale(-1, 0.42, 1);
  archGeom.computeVertexNormals();
  const ceilingMesh = new THREE.Mesh(archGeom, ceilingMat);
  ceilingMesh.position.set(0.08, 1.18, -0.10);
  group.add(ceilingMesh);

  // Rear Partition behind pillow
  const rearWall = new THREE.Mesh(createBeveledPanel(1.85, 1.85, 0.05, 0.02), walnutMat);
  rearWall.position.set(0.05, 0.85, 1.12);
  group.add(rearWall);

  // 2. 3D Rainy-Night Window Portal
  const portalUniforms = createPortalUniforms({
    origin: new THREE.Vector3(winPos.x, winPos.y, winPos.z - 0.015),
    right: new THREE.Vector3(1, 0, 0),
    up: new THREE.Vector3(0, 1, 0),
    forward: new THREE.Vector3(0, 0, -1),
    halfWidth: WIN_W * 0.5,
    halfHeight: WIN_H * 0.5,
    lampPos,
    isCircular: false
  });
  const portalMat = createWindowPortalMaterial('train', portalUniforms);
  const portalMesh = new THREE.Mesh(new THREE.PlaneGeometry(WIN_W + 0.03, WIN_H + 0.03), portalMat);
  portalMesh.position.set(winPos.x, winPos.y, winPos.z - 0.015);
  group.add(portalMesh);

  // 3. Pleated Velvet Pull-Down Blackout Roller Blind + Weighted Brass Pull-Bar (Curtain Hotspot!)
  const pelmetBox = new THREE.Mesh(
    createBeveledPanel(WIN_W + 0.16, 0.068, 0.075, 0.012, { bevelThickness: 0.006 }),
    darkWalnutTrimMat
  );
  const shadeTopY = winPos.y + WIN_H * 0.5 + 0.02;
  pelmetBox.position.set(winPos.x, shadeTopY + 0.025, winPos.z + 0.078);
  group.add(pelmetBox);

  const shadeMesh = new THREE.Mesh(
    createPleatedShadeGeometry(WIN_W + 0.04, WIN_H + 0.04, 0.0085, 10, 48, 24),
    velvetShadeMat
  );
  shadeMesh.position.set(winPos.x, shadeTopY, winPos.z + 0.056);
  group.add(shadeMesh);

  const shadePullGroup = new THREE.Group();
  const pullBar = new THREE.Mesh(
    createBeveledPanel(WIN_W + 0.055, 0.022, 0.022, 0.006, { bevelThickness: 0.004 }),
    brassMat
  );
  const pullRing = new THREE.Mesh(new THREE.TorusGeometry(0.018, 0.0038, 12, 28), brassMat);
  pullRing.position.set(0, -0.024, 0.006);
  shadePullGroup.add(pullBar, pullRing);
  shadePullGroup.position.set(winPos.x, shadeTopY - 0.05, winPos.z + 0.066);
  group.add(shadePullGroup);

  // Brass Rain-Vent / Storm Latch Lever on left window frame (Weather Hotspot!)
  const weatherLatchGroup = new THREE.Group();
  weatherLatchGroup.position.set(winPos.x - WIN_W * 0.5 - 0.042, winPos.y - 0.08, winPos.z + 0.082);
  const latchBase = new THREE.Mesh(
    createBeveledPanel(0.044, 0.082, 0.018, 0.010, { bevelThickness: 0.004 }),
    darkMetalMat
  );
  const latchHandle = new THREE.Mesh(
    createBeveledPanel(0.016, 0.054, 0.022, 0.006, { bevelThickness: 0.003 }),
    brassMat
  );
  latchHandle.position.z = 0.014;
  weatherLatchGroup.add(latchBase, latchHandle);
  group.add(weatherLatchGroup);

  // 4. Lower Sleeper Berth, 64x64 Linen Pillow & Herringbone Wool Blanket (Foreground Refuge!)
  const berthFrame = new THREE.Mesh(
    createBeveledPanel(1.08, 2.02, 0.20, 0.018, { bevelThickness: 0.009 }),
    walnutMat
  );
  berthFrame.rotation.x = Math.PI * 0.5;
  berthFrame.position.set(-0.24, 0.27, -0.08);
  group.add(berthFrame);

  const mattress = new THREE.Mesh(
    createBeveledPanel(1.02, 1.94, 0.14, 0.032, { bevelThickness: 0.012 }),
    emeraldUpholsteryMat
  );
  mattress.rotation.x = Math.PI * 0.5;
  mattress.position.set(-0.24, 0.39, -0.08);
  group.add(mattress);

  const blanket = new THREE.Mesh(
    createQuiltedDuvetGeometry(1.06, 1.42, 0.12, 'baffle', 64, 64, 5.4),
    woolBlanketMat
  );
  blanket.position.set(-0.22, 0.455, -0.22);
  group.add(blanket);

  const pillow = new THREE.Mesh(
    createPlushPillowGeometry(0.58, 0.38, 0.15, 64, 2.8),
    linenPillowMat
  );
  pillow.position.set(-0.33, 0.515, 0.38);
  pillow.rotation.y = 0.18;
  group.add(pillow);

  // 5. Under-Window Beveled Folding Walnut Side-Table + Steaming Stoneware Mug + 1900K Micro-Clock
  const tableTop = new THREE.Mesh(
    createBeveledPanel(0.48, 0.028, 0.34, 0.024, { bevelThickness: 0.007 }),
    walnutMat
  );
  tableTop.position.set(-0.17, 0.535, -0.80);
  group.add(tableTop);

  // Brass table rim rail (prevents teacup sliding on train!)
  const tableLip = new THREE.Mesh(
    createBeveledPanel(0.45, 0.010, 0.008, 0.003, { bevelThickness: 0.002 }),
    brassMat
  );
  tableLip.position.set(-0.17, 0.553, -0.638);
  group.add(tableLip);

  const mugGroup = createCeramicMugGroup(mugMat, teaMat, 0.043, 0.092);
  mugGroup.position.set(-0.06, 0.549, -0.77);
  mugGroup.rotation.y = -0.75;
  group.add(mugGroup);

  const steam = createPeriodicMugSteam(5);
  steam.group.position.set(-0.06, 0.625, -0.77);
  group.add(steam.group);

  // Bedside open hardcover book with warm cream pages resting on walnut side-table
  const bookGroup = new THREE.Group();
  const bookCoverMat = makeFabricMaterial(texLib, gi, {
    key: 'train-book-cover',
    color: 0x3b231c,
    roughness: 0.85,
    repeat: 4
  });
  const bookPageMat = makeFabricMaterial(texLib, gi, {
    key: 'train-book-pages',
    color: 0xbda98e,
    roughness: 0.92,
    repeat: 3
  });
  const bookCover = new THREE.Mesh(createBeveledPanel(0.16, 0.008, 0.115, 0.004, { bevelThickness: 0.002 }), bookCoverMat);
  const pageLeft = new THREE.Mesh(createBeveledPanel(0.074, 0.011, 0.106, 0.003, { bevelThickness: 0.002 }), bookPageMat);
  pageLeft.position.set(-0.038, 0.008, 0);
  pageLeft.rotation.z = -0.05;
  const pageRight = new THREE.Mesh(createBeveledPanel(0.074, 0.011, 0.106, 0.003, { bevelThickness: 0.002 }), bookPageMat);
  pageRight.position.set(0.038, 0.008, 0);
  pageRight.rotation.z = 0.05;
  bookGroup.add(bookCover, pageLeft, pageRight);
  bookGroup.position.set(-0.18, 0.553, -0.86);
  bookGroup.rotation.y = 0.24;
  group.add(bookGroup);

  const clockDisplay = new BedsideClockDisplay();
  const clockUnit = createBedsideClockGroup(darkWalnutTrimMat, brassMat, clockDisplay.material, 0.132, 0.068, 0.042);
  clockUnit.group.position.set(-0.28, 0.549, -0.74);
  clockUnit.group.rotation.y = 0.42;
  group.add(clockUnit.group);

  // 6. Vintage Burnished-Brass Wall Sconce Lamp + Hanging Bead Pull-Chain (Lamp Hotspot!)
  const lampGroup = new THREE.Group();
  lampGroup.position.copy(lampPos);
  lampGroup.rotation.y = Math.PI * 0.5;

  const sconceRosette = new THREE.Mesh(
    createCircularFlangeRing(0.056, 0.008, 0.018, 64, 0.004),
    brassMat
  );
  lampGroup.add(sconceRosette);

  const armCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0.01),
    new THREE.Vector3(0, 0.035, 0.08),
    new THREE.Vector3(0, 0.015, 0.135)
  ]);
  const sconceArm = new THREE.Mesh(new THREE.TubeGeometry(armCurve, 18, 0.007, 12, false), brassMat);
  lampGroup.add(sconceArm);

  // Flared pleated amber glass bell shade + warm 1950K bulb core
  const shadePts = [
    new THREE.Vector2(0.018, 0.048),
    new THREE.Vector2(0.034, 0.028),
    new THREE.Vector2(0.062, -0.036),
    new THREE.Vector2(0.058, -0.038),
    new THREE.Vector2(0.030, 0.024),
    new THREE.Vector2(0.015, 0.045)
  ];
  const glassBellMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0xffbd78),
    emissive: new THREE.Color(0xff8a2b),
    emissiveIntensity: 1.0,
    roughness: 0.30,
    side: THREE.DoubleSide
  });
  const bellShade = new THREE.Mesh(new THREE.LatheGeometry(shadePts, 36), glassBellMat);
  bellShade.position.set(0, 0.0, 0.135);
  lampGroup.add(bellShade);

  const bulbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.0, 1.08, 0.38), toneMapped: true });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.018, 16, 12), bulbMat);
  bulb.position.set(0, -0.01, 0.135);
  lampGroup.add(bulb);

  // Hanging brass bead pull-chain + acorn drop finial
  const chainGroup = new THREE.Group();
  chainGroup.position.set(0, -0.01, 0.075);
  for (let b = 0; b < 9; b++) {
    const bead = new THREE.Mesh(new THREE.SphereGeometry(0.0035, 10, 8), brassMat);
    bead.position.y = -b * 0.011;
    chainGroup.add(bead);
  }
  const acornFinial = new THREE.Mesh(new THREE.ConeGeometry(0.0075, 0.020, 16), brassMat);
  acornFinial.rotation.x = Math.PI;
  acornFinial.position.y = -0.108;
  chainGroup.add(acornFinial);
  lampGroup.add(chainGroup);
  group.add(lampGroup);

  // 7. Physical Lights (NO white AmbientLight!)
  const lampLight = new THREE.PointLight(0xff9138, 1.10, 3.4, 1.7);
  lampLight.position.set(lampPos.x + 0.14, lampPos.y - 0.04, lampPos.z);
  group.add(lampLight);

  const winLight = new THREE.PointLight(0x527894, 0.45, 3.6, 1.5);
  winLight.position.set(winPos.x, winPos.y, winPos.z + 0.18);
  group.add(winLight);

  const hotspots: InteractiveHotspot[] = [
    { key: 'lamp', mesh: lampGroup, label: '复古黄铜拉珠壁灯' },
    { key: 'curtain', mesh: shadePullGroup, label: '丝绒下拉遮光帘', dragAxis: 'vertical', dragSign: 1 },
    { key: 'weather', mesh: weatherLatchGroup, label: '窗外夜雨风势档位' },
    { key: 'clock', mesh: clockUnit.group, label: '胡桃木桌角微钟' }
  ];

  const feedback: PodFeedbackLight = {
    windowBounceColor: new THREE.Color(0.05, 0.08, 0.10),
    windowBounceStrength: 0.9,
    causticStrength: 0,
    sweepPhase: 0,
    sweepStrength: 0,
    emberStrength: 0
  };

  const defaultEye = new THREE.Vector3(-0.29, 0.75, 0.46);
  const defaultTarget = new THREE.Vector3(0.07, 0.73, -1.06);

  return {
    id: 'train',
    group,
    hotspots,
    defaultEye,
    defaultTarget,
    swayAmpRad: 0.0022, // ~0.126 deg (<= 0.14 deg!) gentle 30s rail cradle sway, zeroed in dim mode!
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

      evaluatePortalLightFeedback('train', timeSec, safeDur, weather, state.lowEnergy, feedback);

      // Smoothly position pleated velvet pull-down roller blind & weighted brass bar
      const minScale = 0.035;
      const effScale = minScale + (1.0 - minScale) * curtain;
      shadeMesh.scale.y = effScale;
      shadePullGroup.position.y = shadeTopY - (WIN_H + 0.02) * effScale;

      // Subtle 30s-periodic rail cadence micro-pendulum on the brass pull-chain
      chainGroup.rotation.z = 0.025 * Math.sin(theta * 2.0);
      latchHandle.rotation.z = (weather - 0.5) * 0.95;

      // Update 1950K sconce intensity
      const lampBreath = 0.96 + 0.04 * Math.cos(theta);
      lampLight.intensity = 0.76 * lampLvl * lampBreath;
      glassBellMat.emissiveIntensity = 0.04 + 0.98 * lampLvl * lampBreath;
      bulbMat.color.setRGB(
        0.10 + 1.55 * lampLvl,
        0.05 + 0.82 * lampLvl,
        0.02 + 0.26 * lampLvl
      );

      // Update mug periodic steam wisps
      steam.update(phase, lampLvl);

      // Update window light + passing 2000K platform lantern sweep
      const openGain = 1.0 - 0.92 * curtain;
      winLight.color.copy(feedback.windowBounceColor);
      winLight.intensity = 1.15 * openGain;

      gi.uGiLampLevel.value = lampLvl * lampBreath;
      gi.uGiCurtainClose.value = curtain;
      gi.uGiWindowColor.value.copy(feedback.windowBounceColor);
      gi.uGiPhase.value = phase;
      gi.uGiSweepStrength.value = feedback.sweepStrength;
      gi.uGiSweepAzimuth.value = feedback.sweepPhase;

      // Update portal uniforms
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
      portalMat.dispose();
      glassBellMat.dispose();
      bulbMat.dispose();
      lockedGreenMat.dispose();
      lockedAmberMat.dispose();
      disposePodObject3D(group);
    }
  };
}
