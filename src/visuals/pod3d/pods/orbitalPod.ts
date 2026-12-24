/**
 * orbitalPod.ts
 * Pod 3: Low-Earth-Orbit Zero-G Sleeping Cocoon (轨道太空睡眠舱)
 *
 * Spatial & Material Highlights:
 *   - Rounded-octagon acoustic-felt padded zero-gravity sleeping cocoon with 3 beveled
 *     sandblasted-titanium octagonal ribs.
 *   - Wide panoramic chamfered observation window + overhead 25-degree tilted skylight
 *     looking out onto LEO curved Earth twilight limb, 2000K warm city-light veins,
 *     streaming cloud decks, stars, and space-station solar array wing silhouette.
 *   - Dual opposing honeycomb-armored motorized blackout shutters (curtainClose: 0 -> 1).
 *   - Left armrest console with embedded 1900K linear touch-dimmer light trough & slider,
 *     magnetically docked zero-G titanium sipper cup, 1900K orbital micro-clock, and optics paddle.
 *   - Deep slate-blue diamond-quilted 64x64 zero-G sleeping bag & charcoal suede headrest pillow.
 */

import * as THREE from 'three';
import type { RoomPropsState, VisualControlState } from '../../../types';
import {
  createBedsideClockGroup,
  createBeveledPanel,
  createBeveledWindowWall,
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

export function buildOrbitalPod(texLib: PodPbrTextureLibrary): PodHandle {
  const group = new THREE.Group();
  group.name = 'pod-orbital-cocoon';

  const gi = createPodGIUniforms(3);
  const lampPos = new THREE.Vector3(-0.58, 0.72, -0.46);
  const winPos = new THREE.Vector3(0.18, 0.82, -1.12);

  gi.uGiLampPos.value.copy(lampPos);
  gi.uGiLampColor.value.setRGB(1.0, 0.54, 0.18); // 1900K recessed console warm strip
  gi.uGiWindowPos.value.copy(winPos);
  gi.uGiWindowNormal.value.set(0, -0.14, 0.99);
  gi.uGiNightFloor.value.setRGB(0.15, 0.21, 0.26);
  gi.uGiRoomCenter.value.set(-0.04, 0.78, -0.28);
  gi.uGiRoomHalf.value.set(1.04, 0.80, 1.32);

  setPodOccluders(gi, [
    [-0.32, 0.45, 0.36, 0.23],   // Headrest pillow crease
    [-0.20, 0.38, -0.24, 0.28],  // Diamond sleeping bag fold
    [-0.56, 0.54, -0.52, 0.14],  // Left armrest console seam
    [-0.52, 0.59, -0.68, 0.068], // Magnetic cup dock shadow
    [0.18, 0.82, -1.08, 0.18]    // Deep titanium observation tunnel corner
  ]);

  // PBR Materials
  const tiMat = makeTitaniumMaterial(texLib, gi, {
    key: 'space-ti',
    color: 0x2c363e,
    roughness: 0.34,
    metalness: 0.74,
    repeat: 4
  });
  const darkTiMat = makeTitaniumMaterial(texLib, gi, {
    key: 'space-ti-dark',
    color: 0x1b2228,
    roughness: 0.42,
    metalness: 0.68,
    repeat: 5
  });
  const cocoonFeltMat = makeFabricMaterial(texLib, gi, {
    key: 'space-felt',
    color: 0x1c232b,
    sheenColor: 0x566c7c,
    roughness: 0.91,
    repeat: 10
  });
  const sleepingBagMat = makeFabricMaterial(texLib, gi, {
    key: 'space-bag',
    color: 0x26323d,
    sheenColor: 0x9c826b,
    roughness: 0.85,
    repeat: 8
  });
  const suedePillowMat = makeFabricMaterial(texLib, gi, {
    key: 'space-pillow',
    color: 0x343d46,
    sheenColor: 0xd0ac88,
    roughness: 0.89,
    repeat: 9
  });
  const copperTrimMat = makeBrassMaterial(texLib, gi, {
    key: 'space-copper',
    color: 0xc8884c,
    roughness: 0.26
  });

  // 1. Rounded-Octagon Zero-G Acoustic Cocoon Shell + 3 Beveled Octagonal Structural Ribs
  const ribGeom = createStructuralRibRing('octagon', 1.92, 1.76, 0.15, 0.095, 0.010);
  for (const rz of [0.34, -0.26, -0.88]) {
    const rib = new THREE.Mesh(ribGeom, tiMat);
    rib.position.set(0.0, 0.80, rz);
    group.add(rib);
  }

  // Octagonal padded acoustic wall facets surrounding the sleeper
  const leftAcousticWall = new THREE.Mesh(
    createBeveledPanel(2.35, 1.05, 0.06, 0.024, { bevelThickness: 0.010 }),
    cocoonFeltMat
  );
  leftAcousticWall.rotation.y = Math.PI * 0.5;
  leftAcousticWall.position.set(-0.92, 0.78, -0.18);
  group.add(leftAcousticWall);

  const rightAcousticWall = new THREE.Mesh(
    createBeveledPanel(2.35, 1.05, 0.06, 0.024, { bevelThickness: 0.010 }),
    cocoonFeltMat
  );
  rightAcousticWall.rotation.y = -Math.PI * 0.5;
  rightAcousticWall.position.set(0.92, 0.78, -0.18);
  group.add(rightAcousticWall);

  const upperLeftChamfer = new THREE.Mesh(
    createBeveledPanel(2.35, 0.68, 0.055, 0.022, { bevelThickness: 0.009 }),
    cocoonFeltMat
  );
  upperLeftChamfer.rotation.order = 'YXZ';
  upperLeftChamfer.rotation.y = Math.PI * 0.5;
  upperLeftChamfer.rotation.x = 0.76;
  upperLeftChamfer.position.set(-0.68, 1.42, -0.18);
  group.add(upperLeftChamfer);

  const rearClosure = new THREE.Mesh(createBeveledPanel(2.2, 2.0, 0.06, 0.03), darkTiMat);
  rearClosure.position.set(0, 0.80, 1.15);
  group.add(rearClosure);

  // 2. Main Forward Panoramic Octagonal Observation Window + 18 cm Deep Chamfered Titanium Tunnel
  const WIN_W = 0.92;
  const WIN_H = 0.60;

  const frontBulkhead = new THREE.Mesh(
    createBeveledWindowWall(
      2.65,
      2.65,
      0.08,
      { kind: 'octagon', width: WIN_W, height: WIN_H, chamferFrac: 0.28, cx: winPos.x, cy: winPos.y },
      { bevelThickness: 0.010, bevelSize: 0.009, wallCenterY: 0.86 }
    ),
    darkTiMat
  );
  frontBulkhead.position.set(0, 0, winPos.z + 0.02);
  group.add(frontBulkhead);

  const tunnelFrame = new THREE.Mesh(
    createStructuralRibRing('octagon', WIN_W - 0.01, WIN_H - 0.01, 0.085, 0.18, 0.011),
    tiMat
  );
  tunnelFrame.position.set(winPos.x, winPos.y, winPos.z + 0.05);
  group.add(tunnelFrame);

  // Subtle recessed 1900K warm amber fiber-optic edge bars framing the octagonal viewport
  const fiberMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.05, 0.52, 0.16),
    toneMapped: true
  });
  const topFiber = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.0045, 0.0045), fiberMat);
  topFiber.position.set(winPos.x, winPos.y + WIN_H * 0.5 + 0.055, winPos.z + 0.136);
  const botFiber = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.0045, 0.0045), fiberMat);
  botFiber.position.set(winPos.x, winPos.y - WIN_H * 0.5 - 0.055, winPos.z + 0.136);
  group.add(topFiber, botFiber);

  // Main LEO Window Portal
  const mainPortalUniforms = createPortalUniforms({
    origin: new THREE.Vector3(winPos.x, winPos.y, winPos.z - 0.03),
    right: new THREE.Vector3(1, 0, 0),
    up: new THREE.Vector3(0, 1, 0),
    forward: new THREE.Vector3(0, 0, -1),
    halfWidth: WIN_W * 0.5,
    halfHeight: WIN_H * 0.5,
    lampPos,
    isCircular: false
  });
  const mainPortalMat = createWindowPortalMaterial('space', mainPortalUniforms);
  const mainPortalMesh = new THREE.Mesh(new THREE.PlaneGeometry(WIN_W + 0.05, WIN_H + 0.05), mainPortalMat);
  mainPortalMesh.position.set(winPos.x, winPos.y, winPos.z - 0.035);
  group.add(mainPortalMesh);

  // 3. Overhead 25-Degree Tilted Skylight Viewport + Beveled Titanium Frame
  const skyGroup = new THREE.Group();
  skyGroup.position.set(0.10, 1.54, -0.54);
  // Tilted 25 deg downward/inward from horizontal ceiling toward sleeper eye
  skyGroup.rotation.x = Math.PI * 0.5 - THREE.MathUtils.degToRad(25);

  const SKY_W = 0.72;
  const SKY_H = 0.42;
  const skyCeilingFrame = new THREE.Mesh(
    createBeveledWindowWall(
      1.75,
      1.25,
      0.07,
      { kind: 'octagon', width: SKY_W, height: SKY_H, chamferFrac: 0.28 },
      { bevelThickness: 0.009 }
    ),
    cocoonFeltMat
  );
  const skyTiBezel = new THREE.Mesh(
    createStructuralRibRing('octagon', SKY_W - 0.01, SKY_H - 0.01, 0.055, 0.08, 0.008),
    tiMat
  );
  skyGroup.add(skyCeilingFrame, skyTiBezel);

  const skyPortalUniforms = createPortalUniforms({
    origin: new THREE.Vector3(0.10, 1.48, -0.64),
    right: new THREE.Vector3(1, 0, 0),
    up: new THREE.Vector3(0, 0.42, -0.91).normalize(),
    forward: new THREE.Vector3(0, 0.91, 0.42).normalize(),
    halfWidth: SKY_W * 0.5,
    halfHeight: SKY_H * 0.5,
    lampPos,
    isCircular: false
  });
  const skyPortalMat = createWindowPortalMaterial('space', skyPortalUniforms);
  const skyPortalMesh = new THREE.Mesh(new THREE.PlaneGeometry(SKY_W + 0.04, SKY_H + 0.04), skyPortalMat);
  skyPortalMesh.position.z = -0.028;
  skyGroup.add(skyPortalMesh);
  group.add(skyGroup);

  // 4. Dual Opposing Honeycomb-Armored Motorized Blackout Shutters + Bezel Control Handle (Curtain Hotspot!)
  const shutterTop = new THREE.Mesh(
    createBeveledPanel(WIN_W + 0.02, WIN_H * 0.52, 0.018, 0.014, { bevelThickness: 0.005 }),
    darkTiMat
  );
  const shutterBot = new THREE.Mesh(
    createBeveledPanel(WIN_W + 0.02, WIN_H * 0.52, 0.018, 0.014, { bevelThickness: 0.005 }),
    darkTiMat
  );
  // Subtle warm amber seam guide strip along shutter meeting lip
  const guideMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.95, 0.52, 0.18) });
  const seamStrip = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 0.004), guideMat);
  seamStrip.position.set(0, -WIN_H * 0.25, 0.011);
  shutterTop.add(seamStrip);

  const shutterClipGroup = new THREE.Group();
  shutterClipGroup.position.set(winPos.x, winPos.y, winPos.z - 0.008);
  shutterClipGroup.add(shutterTop, shutterBot);
  group.add(shutterClipGroup);

  // Skylight synchronized blackout shutter panel
  const skyShutter = new THREE.Mesh(
    createBeveledPanel(SKY_W + 0.02, SKY_H + 0.02, 0.016, 0.012, { bevelThickness: 0.004 }),
    darkTiMat
  );
  skyShutter.position.z = -0.012;
  skyGroup.add(skyShutter);

  // Tactile Motorized Shutter Paddle on lower-left viewport frame (Curtain Hotspot!)
  const shutterSwitchGroup = new THREE.Group();
  shutterSwitchGroup.position.set(winPos.x - WIN_W * 0.5 - 0.052, winPos.y - 0.12, winPos.z + 0.125);
  const shBase = new THREE.Mesh(
    createBeveledPanel(0.048, 0.092, 0.020, 0.010, { bevelThickness: 0.004 }),
    darkTiMat
  );
  const shPaddle = new THREE.Mesh(
    createBeveledPanel(0.026, 0.036, 0.024, 0.006, { bevelThickness: 0.003 }),
    copperTrimMat
  );
  shPaddle.position.z = 0.014;
  shutterSwitchGroup.add(shBase, shPaddle);
  group.add(shutterSwitchGroup);

  // 5. Zero-G Sleeping Deck, 64x64 Deep Slate-Blue Diamond-Quilted Sleeping Bag & Suede Headrest
  const deck = new THREE.Mesh(
    createBeveledPanel(1.18, 1.98, 0.14, 0.030, { bevelThickness: 0.010 }),
    cocoonFeltMat
  );
  deck.rotation.x = Math.PI * 0.5;
  deck.position.set(-0.20, 0.38, -0.10);
  group.add(deck);

  const sleepingBag = new THREE.Mesh(
    createQuiltedDuvetGeometry(1.14, 1.46, 0.13, 'diamond', 64, 64, 7.2),
    sleepingBagMat
  );
  sleepingBag.position.set(-0.18, 0.45, -0.24);
  group.add(sleepingBag);

  const pillow = new THREE.Mesh(
    createPlushPillowGeometry(0.58, 0.38, 0.15, 64, 6.1),
    suedePillowMat
  );
  pillow.position.set(-0.31, 0.51, 0.38);
  pillow.rotation.y = 0.20;
  group.add(pillow);

  // 6. Left Contoured Armrest Console: 1900K Touch-Dimmer Trough + Floating Magnetic Cup + Micro-Clock + Optics Toggle
  const armrestConsole = new THREE.Mesh(
    createBeveledPanel(0.28, 0.14, 0.92, 0.026, { bevelThickness: 0.009 }),
    tiMat
  );
  armrestConsole.position.set(-0.62, 0.51, -0.48);
  armrestConsole.rotation.y = 0.14;
  group.add(armrestConsole);

  // Embedded 1900K Linear Touch Light Trough + Anodized Copper Slider Puck (flush on left armrest!)
  const troughGroup = new THREE.Group();
  troughGroup.position.set(-0.68, 0.585, -0.44);
  troughGroup.rotation.y = 0.14;

  const troughFrame = new THREE.Mesh(
    createBeveledPanel(0.052, 0.018, 0.34, 0.010, { bevelThickness: 0.004 }),
    darkTiMat
  );
  const stripMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.55, 0.82, 0.26),
    toneMapped: true
  });
  const lightStrip = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.012, 0.28), stripMat);
  lightStrip.position.set(0, 0.007, 0);

  const sliderPuck = new THREE.Mesh(
    createBeveledPanel(0.030, 0.018, 0.040, 0.006, { bevelThickness: 0.003 }),
    copperTrimMat
  );
  sliderPuck.position.set(0, 0.012, 0);
  troughGroup.add(troughFrame, lightStrip, sliderPuck);
  group.add(troughGroup);

  // Magnetically Docked Zero-G Titanium Sipper Cup (subtle micro-levitation above copper magnetic ring!)
  const magRing = new THREE.Mesh(new THREE.TorusGeometry(0.044, 0.0045, 14, 36), copperTrimMat);
  magRing.rotation.x = Math.PI * 0.5;
  magRing.position.set(-0.54, 0.585, -0.72);
  group.add(magRing);

  const zeroGCupGroup = new THREE.Group();
  const cupPts = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(0.034, 0),
    new THREE.Vector2(0.041, 0.048),
    new THREE.Vector2(0.037, 0.098),
    new THREE.Vector2(0.022, 0.112),
    new THREE.Vector2(0.007, 0.126),
    new THREE.Vector2(0, 0.126)
  ];
  const cupBody = new THREE.Mesh(new THREE.LatheGeometry(cupPts, 40), tiMat);
  const cupBand = new THREE.Mesh(new THREE.TorusGeometry(0.0395, 0.0032, 12, 36), copperTrimMat);
  cupBand.rotation.x = Math.PI * 0.5;
  cupBand.position.y = 0.052;
  zeroGCupGroup.add(cupBody, cupBand);
  zeroGCupGroup.position.set(-0.54, 0.594, -0.72);
  group.add(zeroGCupGroup);

  // Flush 1900K Orbital Micro-Clock (Clock Hotspot!)
  const clockDisplay = new BedsideClockDisplay();
  const clockUnit = createBedsideClockGroup(darkTiMat, copperTrimMat, clockDisplay.material, 0.134, 0.070, 0.040);
  clockUnit.group.position.set(-0.53, 0.584, -0.52);
  clockUnit.group.rotation.y = 0.78;
  group.add(clockUnit.group);

  // Miniature CanvasTexture LEO Orbital Telemetry Strip recessed on armrest console (zero per-frame redraw)
  const orbCanvas = document.createElement('canvas');
  orbCanvas.width = 256;
  orbCanvas.height = 96;
  const oCtx = orbCanvas.getContext('2d');
  if (oCtx) {
    oCtx.fillStyle = '#070b0f';
    oCtx.fillRect(0, 0, 256, 96);
    oCtx.strokeStyle = 'rgba(72, 168, 178, 0.52)';
    oCtx.lineWidth = 2;
    oCtx.beginPath();
    oCtx.arc(128, 128, 92, Math.PI * 1.18, Math.PI * 1.82);
    oCtx.stroke();
    oCtx.strokeStyle = 'rgba(235, 145, 62, 0.72)';
    oCtx.setLineDash([4, 4]);
    oCtx.beginPath();
    oCtx.arc(128, 128, 106, Math.PI * 1.22, Math.PI * 1.78);
    oCtx.stroke();
    oCtx.setLineDash([]);
    oCtx.fillStyle = '#f2a452';
    oCtx.beginPath();
    oCtx.arc(158, 26, 4.5, 0, Math.PI * 2);
    oCtx.fill();
    oCtx.fillStyle = 'rgba(220, 178, 126, 0.85)';
    oCtx.font = 'bold 16px ui-monospace, monospace';
    oCtx.fillText('LEO 408 KM · ECLSS', 16, 82);
  }
  const orbTelemetryTex = new THREE.CanvasTexture(orbCanvas);
  orbTelemetryTex.colorSpace = THREE.SRGBColorSpace;
  const orbTelemetryMat = new THREE.MeshBasicMaterial({ map: orbTelemetryTex });
  const orbDisplay = new THREE.Mesh(new THREE.PlaneGeometry(0.145, 0.054), orbTelemetryMat);
  orbDisplay.rotation.x = -Math.PI * 0.5;
  orbDisplay.rotation.z = -0.14;
  orbDisplay.position.set(-0.56, 0.583, -0.34);
  group.add(orbDisplay);

  // Tactile Orbital Optics Mode Switch (Weather Hotspot!)
  const opticsSwitchGroup = new THREE.Group();
  opticsSwitchGroup.position.set(-0.55, 0.584, -0.84);
  opticsSwitchGroup.rotation.y = 0.52;
  const optBase = new THREE.Mesh(
    createBeveledPanel(0.068, 0.020, 0.068, 0.012, { bevelThickness: 0.004 }),
    darkTiMat
  );
  optBase.rotation.x = Math.PI * 0.5;
  const optDial = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.023, 0.022, 32), copperTrimMat);
  optDial.position.y = 0.016;
  opticsSwitchGroup.add(optBase, optDial);
  group.add(opticsSwitchGroup);

  // 7. Physical Lights (NO white AmbientLight!)
  const lampLight = new THREE.PointLight(0xff8c32, 1.0, 3.2, 1.75);
  lampLight.position.set(lampPos.x + 0.12, lampPos.y + 0.04, lampPos.z);
  group.add(lampLight);

  const earthRimLight = new THREE.PointLight(0x528896, 0.52, 3.8, 1.5);
  earthRimLight.position.set(winPos.x, winPos.y + 0.10, winPos.z + 0.22);
  group.add(earthRimLight);

  const hotspots: InteractiveHotspot[] = [
    { key: 'lamp', mesh: troughGroup, label: '扶手 1900K 触控灯槽', dragAxis: 'horizontal', dragSign: 1 },
    { key: 'curtain', mesh: shutterSwitchGroup, label: '蜂窝装甲电动遮光叶', dragAxis: 'vertical', dragSign: 1 },
    { key: 'weather', mesh: opticsSwitchGroup, label: '低轨城光与气辉档位' },
    { key: 'clock', mesh: clockUnit.group, label: '轨道睡眠微钟' }
  ];

  const feedback: PodFeedbackLight = {
    windowBounceColor: new THREE.Color(0.09, 0.16, 0.18),
    windowBounceStrength: 0.9,
    causticStrength: 0,
    sweepPhase: 0,
    sweepStrength: 0,
    emberStrength: 0
  };

  const defaultEye = new THREE.Vector3(-0.27, 0.75, 0.45);
  const defaultTarget = new THREE.Vector3(0.06, 0.76, -1.06);

  return {
    id: 'space',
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

      evaluatePortalLightFeedback('space', timeSec, safeDur, weather, state.lowEnergy, feedback);

      // Smoothly glide dual opposing honeycomb armored shutters
      const travel = WIN_H * 0.52;
      shutterTop.position.y = THREE.MathUtils.lerp(WIN_H * 0.76, WIN_H * 0.25, curtain);
      shutterBot.position.y = THREE.MathUtils.lerp(-WIN_H * 0.76, -WIN_H * 0.25, curtain);
      shutterTop.visible = curtain > 0.015;
      shutterBot.visible = curtain > 0.015;
      skyShutter.scale.y = Math.max(0.02, curtain);
      skyShutter.position.y = (1.0 - curtain) * (SKY_H * 0.5);
      skyShutter.visible = curtain > 0.015;
      shPaddle.position.y = THREE.MathUtils.lerp(0.018, -0.018, curtain);
      void travel;

      // Subtle zero-G magnetic cup micro-hover (strictly 30s closed!)
      zeroGCupGroup.position.y = 0.594 + 0.0025 * Math.sin(theta);
      zeroGCupGroup.rotation.y = 0.08 * Math.cos(theta);

      // Update 1900K armrest linear touch-dimmer trough & slider puck
      const lampBreath = 0.96 + 0.04 * Math.cos(theta);
      sliderPuck.position.z = (lampLvl - 0.5) * 0.26;
      lampLight.intensity = 0.62 * lampLvl * lampBreath;
      stripMat.color.setRGB(
        0.08 + 1.85 * lampLvl * lampBreath,
        0.04 + 0.95 * lampLvl * lampBreath,
        0.015 + 0.31 * lampLvl * lampBreath
      );
      fiberMat.color.setRGB(
        0.22 + 0.85 * lampLvl * lampBreath,
        0.11 + 0.42 * lampLvl * lampBreath,
        0.03 + 0.13 * lampLvl * lampBreath
      );
      optDial.rotation.y = (weather - 0.5) * 2.2;

      // Update Earthglow rim & Dual-Basis GI
      const openGain = 1.0 - 0.92 * curtain;
      earthRimLight.color.copy(feedback.windowBounceColor);
      earthRimLight.intensity = 1.25 * openGain;

      gi.uGiLampLevel.value = lampLvl * lampBreath;
      gi.uGiCurtainClose.value = curtain;
      gi.uGiWindowColor.value.copy(feedback.windowBounceColor);
      gi.uGiPhase.value = phase;

      for (const u of [mainPortalUniforms, skyPortalUniforms]) {
        u.uTime.value = timeSec;
        u.uLoopDuration.value = safeDur;
        u.uWeatherIntensity.value = weather;
        u.uLampLevel.value = lampLvl;
        u.uCurtainClose.value = curtain;
        u.uLowEnergy.value = state.lowEnergy;
        u.uMidEnergy.value = state.midEnergy;
      }

      clockDisplay.update(roomProps.clockMode, roomProps.clockText, roomProps.stageTag);

      return feedback;
    },
    dispose: () => {
      clockDisplay.dispose();
      mainPortalMat.dispose();
      skyPortalMat.dispose();
      stripMat.dispose();
      fiberMat.dispose();
      orbTelemetryTex.dispose();
      orbTelemetryMat.dispose();
      guideMat.dispose();
      disposePodObject3D(group);
    }
  };
}
