/**
 * forestTent.ts
 * Pod 4: Deep-Forest Rainy-Night Waxed Canvas Tent (深林雨夜帆布帐篷)
 *
 * Spatial & Material Highlights:
 *   - Dual-slope catenary-sagging deep olive waxed cotton canvas walls & canopy
 *     with warm 1600K campfire-ember back-wall Subsurface Scattering (SSS) and
 *     deterministic +/-2.5 mm 30s-periodic gentle breeze breathing!
 *   - Chamfered cedar/pine timber ridge pole & A-frame poles + stitched canvas seam ribs.
 *   - Roll-up waxed-canvas storm door flap & fine dark mosquito mesh screen opening onto
 *     misty silver-fir valley rain, dripping rain-fly eave beads, and sheltered 1600K dying embers.
 *   - Low beveled weathered-pine wooden crate holding a bamboo-and-brass 1850K warm filament
 *     camping lantern, compact travel 1900K micro-clock, and steaming stoneware camp cup.
 *   - Foreground 64x64 lofty down sleeping bag, russet-olive plaid wool blanket & camp pillow.
 */

import * as THREE from 'three';
import type { RoomPropsState, VisualControlState } from '../../../types';
import {
  createBedsideClockGroup,
  createBeveledPanel,
  createBeveledWindowWall,
  createCatenaryTentCanopyGeometry,
  createCeramicMugGroup,
  createPleatedShadeGeometry,
  createPlushPillowGeometry,
  createQuiltedDuvetGeometry,
  createTentGableWallGeometry
} from '../PodGeometryKit';
import {
  BedsideClockDisplay,
  createPeriodicMugSteam,
  createPodGIUniforms,
  disposePodObject3D,
  makeBrassMaterial,
  makeCeramicMaterial,
  makeFabricMaterial,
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

export function buildForestTentPod(texLib: PodPbrTextureLibrary): PodHandle {
  const group = new THREE.Group();
  group.name = 'pod-forest-tent';

  const gi = createPodGIUniforms(4);
  const lampPos = new THREE.Vector3(-0.50, 0.56, -0.54);
  const winPos = new THREE.Vector3(0.14, 0.72, -1.14);

  gi.uGiLampPos.value.copy(lampPos);
  gi.uGiLampColor.value.setRGB(1.0, 0.52, 0.17); // 1850K warm bamboo camp lantern
  gi.uGiWindowPos.value.copy(winPos);
  gi.uGiWindowNormal.value.set(0, 0, 1);
  gi.uGiNightFloor.value.setRGB(0.09, 0.12, 0.10);
  gi.uGiRoomCenter.value.set(-0.04, 0.68, -0.26);
  gi.uGiRoomHalf.value.set(1.08, 0.74, 1.32);
  // Outside right-front sheltered rock campfire ember bed position for back-wall SSS!
  gi.uGiEmberPos.value.set(0.62, 0.48, -1.48);

  setPodOccluders(gi, [
    [-0.50, 0.36, -0.54, 0.14],  // Lantern base on wooden crate
    [-0.36, 0.36, -0.44, 0.085], // Travel clock on crate
    [-0.42, 0.36, -0.68, 0.072], // Camp mug on crate
    [-0.28, 0.36, 0.38, 0.23],   // Camp pillow on sleeping pad
    [-0.14, 0.30, -0.22, 0.28],  // Sleeping bag crease
    [-0.52, 0.18, -0.56, 0.20]   // Wooden crate contact with tent groundsheet
  ]);

  // PBR Materials
  const oliveCanvasMat = makeFabricMaterial(texLib, gi, {
    key: 'tent-canvas',
    color: 0x1b2418,
    sheenColor: 0x525842,
    roughness: 0.91,
    repeat: 11,
    sssWeight: 0.88, // Enables warm 1600K campfire ember back-wall Subsurface Scattering!
    side: THREE.DoubleSide
  });
  const groundsheetMat = makeFabricMaterial(texLib, gi, {
    key: 'tent-ground',
    color: 0x1b2019,
    sheenColor: 0x4b5246,
    roughness: 0.93,
    repeat: 10
  });
  const sleepingBagMat = makeFabricMaterial(texLib, gi, {
    key: 'tent-bag',
    color: 0x2f3b2f,
    sheenColor: 0xb88f68,
    roughness: 0.85,
    repeat: 7
  });
  const woolThrowMat = makeFabricMaterial(texLib, gi, {
    key: 'tent-throw',
    color: 0x4c3426,
    sheenColor: 0xd99e6c,
    roughness: 0.88,
    repeat: 8
  });
  const campPillowMat = makeFabricMaterial(texLib, gi, {
    key: 'tent-pillow',
    color: 0x524b40,
    sheenColor: 0xdcb892,
    roughness: 0.88,
    repeat: 8
  });
  const cedarTimberMat = makeWalnutMaterial(texLib, gi, {
    key: 'tent-cedar',
    tint: 0x9e8872,
    repeatX: 5.5,
    repeatY: 6.5,
    roughness: 0.54
  });
  const bambooMat = makeWalnutMaterial(texLib, gi, {
    key: 'tent-bamboo',
    tint: 0xf2d4a8,
    repeatX: 3.0,
    repeatY: 2.0,
    roughness: 0.40
  });
  const brassMat = makeBrassMaterial(texLib, gi, {
    key: 'tent-brass',
    color: 0xc9964e,
    roughness: 0.27
  });
  const mugMat = makeCeramicMaterial(gi, 0x3b483d, 0.30);
  const teaMat = makeCeramicMaterial(gi, 0x241308, 0.08);

  // 1. Dual-Slope Catenary-Sagging Waxed Olive Canvas Canopy + Timber Ridge Pole & Seam Ribs
  const canopyGeom = createCatenaryTentCanopyGeometry(1.18, 2.30, 1.38, 0.36, 0.056, 56, 48);
  const canopyMesh = new THREE.Mesh(canopyGeom, oliveCanvasMat);
  canopyMesh.position.set(0, 0.06, 0.02);
  group.add(canopyMesh);

  // Tent floor groundsheet
  const floorMesh = new THREE.Mesh(
    createBeveledPanel(2.36, 2.32, 0.04, 0.03, { bevelThickness: 0.008 }),
    groundsheetMat
  );
  floorMesh.rotation.x = Math.PI * 0.5;
  floorMesh.position.set(0, 0.06, 0.02);
  group.add(floorMesh);

  // Chamfered Cedar Timber Ridge Pole & Front A-Frame Poles
  const ridgePole = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.034, 2.34, 24), cedarTimberMat);
  ridgePole.rotation.x = Math.PI * 0.5;
  ridgePole.position.set(0, 1.41, 0.02);
  group.add(ridgePole);

  const leftFrontPole = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.028, 1.54, 20), cedarTimberMat);
  leftFrontPole.position.set(-0.56, 0.78, -1.09);
  leftFrontPole.rotation.z = -0.72;
  const rightFrontPole = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.028, 1.54, 20), cedarTimberMat);
  rightFrontPole.position.set(0.60, 0.80, -1.09);
  rightFrontPole.rotation.z = 0.72;
  group.add(leftFrontPole, rightFrontPole);

  // 2. Front Gable Canvas Wall matching exact A-frame tent silhouette (zero gaps or protruding corners!)
  const DOOR_W = 0.72;
  const DOOR_H = 0.64;
  const winCenterY = 0.64;
  winPos.set(0.10, winCenterY, -1.14);
  gi.uGiWindowPos.value.copy(winPos);

  const frontGableWall = new THREE.Mesh(
    createTentGableWallGeometry(1.18, 0.42, 1.44, 0.035, {
      width: DOOR_W,
      height: DOOR_H,
      cx: winPos.x,
      cy: winPos.y
    }),
    oliveCanvasMat
  );
  frontGableWall.position.set(0, 0, winPos.z + 0.015);
  group.add(frontGableWall);

  // Stitched canvas door piping & cedar threshold sill
  const doorTrim = new THREE.Mesh(
    createBeveledWindowWall(
      DOOR_W + 0.09,
      DOOR_H + 0.09,
      0.024,
      { kind: 'octagon', width: DOOR_W, height: DOOR_H, chamferFrac: 0.34 },
      { bevelThickness: 0.006 }
    ),
    cedarTimberMat
  );
  doorTrim.position.set(winPos.x, winPos.y, winPos.z + 0.028);
  group.add(doorTrim);

  const rearGableWall = new THREE.Mesh(
    createTentGableWallGeometry(1.18, 0.42, 1.44, 0.04),
    oliveCanvasMat
  );
  rearGableWall.position.set(0, 0, 1.16);
  group.add(rearGableWall);

  // 3. 3D Misty Fir-Forest & 1600K Campfire-Ember Portal (behind fine mosquito mesh!)
  const portalUniforms = createPortalUniforms({
    origin: new THREE.Vector3(winPos.x, winPos.y, winPos.z - 0.02),
    right: new THREE.Vector3(1, 0, 0),
    up: new THREE.Vector3(0, 1, 0),
    forward: new THREE.Vector3(0, 0, -1),
    halfWidth: DOOR_W * 0.5,
    halfHeight: DOOR_H * 0.5,
    lampPos,
    isCircular: false
  });
  const portalMat = createWindowPortalMaterial('tent', portalUniforms);
  const portalMesh = new THREE.Mesh(new THREE.PlaneGeometry(DOOR_W + 0.04, DOOR_H + 0.04), portalMat);
  portalMesh.position.set(winPos.x, winPos.y, winPos.z - 0.02);
  group.add(portalMesh);

  // 4. Roll-Up Waxed-Canvas Storm Flap + Rolled Tie Bundle & Brass Zipper Pull (Curtain Hotspot!)
  const flapTopY = winPos.y + DOOR_H * 0.5 + 0.01;
  const rolledBundle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.038, 0.038, DOOR_W + 0.05, 24),
    oliveCanvasMat
  );
  rolledBundle.rotation.z = Math.PI * 0.5;
  rolledBundle.position.set(winPos.x, flapTopY + 0.024, winPos.z + 0.055);
  group.add(rolledBundle);

  const stormFlapMesh = new THREE.Mesh(
    createPleatedShadeGeometry(DOOR_W + 0.03, DOOR_H + 0.03, 0.010, 6, 40, 20),
    oliveCanvasMat
  );
  stormFlapMesh.position.set(winPos.x, flapTopY, winPos.z + 0.042);
  group.add(stormFlapMesh);

  // Brass & cord zipper/toggle pull tab on the storm flap (Curtain Hotspot!)
  const flapToggleGroup = new THREE.Group();
  const flapBar = new THREE.Mesh(
    createBeveledPanel(DOOR_W + 0.04, 0.022, 0.020, 0.006, { bevelThickness: 0.004 }),
    cedarTimberMat
  );
  const brassToggle = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.052, 16), brassMat);
  brassToggle.rotation.z = Math.PI * 0.5;
  brassToggle.position.set(0, -0.022, 0.012);
  flapToggleGroup.add(flapBar, brassToggle);
  flapToggleGroup.position.set(winPos.x, flapTopY - 0.05, winPos.z + 0.052);
  group.add(flapToggleGroup);

  // Tent Guyline / Rain-Fly Tension Toggle on left A-frame pole (Weather Hotspot!)
  const guylineToggleGroup = new THREE.Group();
  guylineToggleGroup.position.set(winPos.x - DOOR_W * 0.5 - 0.065, winPos.y - 0.04, winPos.z + 0.058);
  const guyBlock = new THREE.Mesh(
    createBeveledPanel(0.046, 0.084, 0.022, 0.010, { bevelThickness: 0.004 }),
    cedarTimberMat
  );
  const guyKnob = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.022, 24), brassMat);
  guyKnob.rotation.x = Math.PI * 0.5;
  guyKnob.position.z = 0.016;
  guylineToggleGroup.add(guyBlock, guyKnob);
  group.add(guylineToggleGroup);

  // 5. Insulated Camp Mat, 64x64 Lofty Down Sleeping Bag, Woven Plaid Throw & Camp Pillow (Foreground!)
  const sleepPad = new THREE.Mesh(
    createBeveledPanel(1.06, 1.92, 0.09, 0.036, { bevelThickness: 0.012 }),
    groundsheetMat
  );
  sleepPad.rotation.x = Math.PI * 0.5;
  sleepPad.position.set(-0.14, 0.14, -0.08);
  group.add(sleepPad);

  const sleepingBag = new THREE.Mesh(
    createQuiltedDuvetGeometry(1.08, 1.44, 0.135, 'sleepingBag', 64, 64, 8.9),
    sleepingBagMat
  );
  sleepingBag.position.set(-0.14, 0.21, -0.22);
  group.add(sleepingBag);

  // Warm russet-plaid wool throw folded diagonally across foreground lower corner
  const plaidThrow = new THREE.Mesh(
    createQuiltedDuvetGeometry(0.96, 0.82, 0.075, 'baffle', 64, 64, 11.3),
    woolThrowMat
  );
  plaidThrow.position.set(-0.16, 0.275, -0.02);
  plaidThrow.rotation.y = 0.12;
  group.add(plaidThrow);

  const pillow = new THREE.Mesh(
    createPlushPillowGeometry(0.56, 0.36, 0.15, 64, 4.2),
    campPillowMat
  );
  pillow.position.set(-0.26, 0.295, 0.38);
  pillow.rotation.y = 0.18;
  group.add(pillow);

  // 6. Low Beveled Weathered-Pine Wooden Crate + Bamboo-Brass 1850K Camp Lantern + Travel Clock + Camp Mug
  const crateBody = new THREE.Mesh(
    createBeveledPanel(0.38, 0.26, 0.54, 0.016, { bevelThickness: 0.008 }),
    cedarTimberMat
  );
  crateBody.position.set(-0.48, 0.21, -0.56);
  crateBody.rotation.y = 0.22;
  group.add(crateBody);

  // Crate top plank slat detail
  const crateTop = new THREE.Mesh(
    createBeveledPanel(0.40, 0.024, 0.56, 0.014, { bevelThickness: 0.006 }),
    cedarTimberMat
  );
  crateTop.position.set(-0.48, 0.348, -0.56);
  crateTop.rotation.y = 0.22;
  group.add(crateTop);

  // Bamboo-and-Brass 1850K Warm Filament Camping Lantern (Lamp Hotspot!)
  const lanternGroup = new THREE.Group();
  lanternGroup.position.set(-0.52, 0.36, -0.54);

  const lanternBase = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.064, 0.036, 32), bambooMat);
  lanternBase.position.y = 0.018;
  const brassBaseRing = new THREE.Mesh(new THREE.CylinderGeometry(0.050, 0.054, 0.014, 32), brassMat);
  brassBaseRing.position.y = 0.042;

  const chimneyMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0xffb56b),
    emissive: new THREE.Color(0xff7e20),
    emissiveIntensity: 0.95,
    roughness: 0.24,
    transparent: true,
    opacity: 0.86
  });
  const glassChimney = new THREE.Mesh(new THREE.CylinderGeometry(0.040, 0.044, 0.115, 28), chimneyMat);
  glassChimney.position.y = 0.105;

  const filamentMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.1, 1.04, 0.32),
    toneMapped: true
  });
  const filamentSpiral = new THREE.Mesh(new THREE.TorusKnotGeometry(0.010, 0.0028, 36, 8, 2, 3), filamentMat);
  filamentSpiral.position.y = 0.098;

  const lanternCap = new THREE.Mesh(new THREE.ConeGeometry(0.072, 0.042, 32), bambooMat);
  lanternCap.position.y = 0.180;
  const brassFinial = new THREE.Mesh(new THREE.SphereGeometry(0.010, 16, 12), brassMat);
  brassFinial.position.y = 0.205;

  // 4 brass guard rods + rotary brass dimmer valve wheel
  for (let r = 0; r < 4; r++) {
    const a = (r / 4) * Math.PI * 2 + 0.4;
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.0026, 0.0026, 0.125, 10), brassMat);
    rod.position.set(Math.cos(a) * 0.049, 0.105, Math.sin(a) * 0.049);
    lanternGroup.add(rod);
  }
  const dimmerWheel = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.010, 20), brassMat);
  dimmerWheel.rotation.z = Math.PI * 0.5;
  dimmerWheel.position.set(0.056, 0.032, 0.015);

  lanternGroup.add(lanternBase, brassBaseRing, glassChimney, filamentSpiral, lanternCap, brassFinial, dimmerWheel);
  group.add(lanternGroup);

  // Compact Travel 1900K Micro-Clock on crate front-right (Clock Hotspot!)
  const clockDisplay = new BedsideClockDisplay();
  const clockUnit = createBedsideClockGroup(cedarTimberMat, brassMat, clockDisplay.material, 0.126, 0.066, 0.040);
  clockUnit.group.position.set(-0.37, 0.36, -0.43);
  clockUnit.group.rotation.y = 0.58;
  group.add(clockUnit.group);

  // Steaming Stoneware Camp Cup on crate rear
  const mugGroup = createCeramicMugGroup(mugMat, teaMat, 0.040, 0.086);
  mugGroup.position.set(-0.43, 0.36, -0.71);
  mugGroup.rotation.y = -0.5;
  group.add(mugGroup);

  const steam = createPeriodicMugSteam(4);
  steam.group.position.set(-0.43, 0.43, -0.71);
  group.add(steam.group);

  // 7. Physical Lights (NO white AmbientLight!)
  const lanternLight = new THREE.PointLight(0xff8429, 1.12, 3.2, 1.75);
  lanternLight.position.set(-0.48, 0.52, -0.50);
  group.add(lanternLight);

  const valleyLight = new THREE.PointLight(0x526e6a, 0.38, 3.4, 1.5);
  valleyLight.position.set(winPos.x, winPos.y, winPos.z + 0.20);
  group.add(valleyLight);

  const hotspots: InteractiveHotspot[] = [
    { key: 'lamp', mesh: lanternGroup, label: '竹铜露营暖灯调光' },
    { key: 'curtain', mesh: flapToggleGroup, label: '防雨帆布卷帘', dragAxis: 'vertical', dragSign: 1 },
    { key: 'weather', mesh: guylineToggleGroup, label: '深林雾雨风势档位' },
    { key: 'clock', mesh: clockUnit.group, label: '木箱旅行微钟' }
  ];

  const feedback: PodFeedbackLight = {
    windowBounceColor: new THREE.Color(0.05, 0.07, 0.07),
    windowBounceStrength: 0.85,
    causticStrength: 0,
    sweepPhase: 0,
    sweepStrength: 0,
    emberStrength: 0.78
  };

  const defaultEye = new THREE.Vector3(-0.28, 0.61, 0.58);
  const defaultTarget = new THREE.Vector3(0.04, 0.58, -1.08);

  const restPos = canopyGeom.userData.restPositions as Float32Array | undefined;

  return {
    id: 'tent',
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

      evaluatePortalLightFeedback('tent', timeSec, safeDur, weather, state.lowEnergy, feedback);

      // Deterministic +/-2.5 mm periodic breeze billowing on catenary tent canvas (exact 30s closure!)
      if (restPos && state.dimming > 0.25) {
        const posAttr = canopyGeom.getAttribute('position') as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        const amp = (0.0014 + 0.0011 * weather); // max +/- 2.5 mm
        for (let i = 0; i < posAttr.count; i++) {
          const rx = restPos[i * 3]!;
          const ry = restPos[i * 3 + 1]!;
          const rz = restPos[i * 3 + 2]!;
          // Zero movement at ridge (ry >= 1.34) and floor (ry <= 0.12); soft wave in mid-slope belly
          const belly = Math.max(0, Math.sin(Math.min(1, Math.max(0, (ry - 0.12) / 1.24)) * Math.PI));
          const wave = Math.sin(theta * 2.0 + rz * 2.4 + rx * 1.8) * amp * belly;
          arr[i * 3] = rx + (rx < 0 ? 1 : -1) * wave * 0.7;
          arr[i * 3 + 1] = ry + wave;
        }
        posAttr.needsUpdate = true;
      }

      // Roll-up / unroll canvas storm door flap & tuck pull-bar right under rolled bundle when open!
      const minFlap = 0.02;
      const effFlap = minFlap + (1.0 - minFlap) * curtain;
      stormFlapMesh.scale.y = effFlap;
      stormFlapMesh.visible = curtain > 0.02;
      flapToggleGroup.position.y = flapTopY + 0.006 - (DOOR_H + 0.02) * curtain;
      const bundleScale = THREE.MathUtils.lerp(1.05, 0.42, curtain);
      rolledBundle.scale.set(bundleScale, 1, bundleScale);
      guyKnob.rotation.z = (weather - 0.5) * 2.0;

      // Update 1850K bamboo camp lantern glow (cozy localized warm pool, zero room blowout!)
      const lanternFlicker = 0.95 + 0.035 * Math.cos(theta * 2.0) + 0.015 * Math.sin(theta * 5.0);
      lanternLight.intensity = 0.68 * lampLvl * lanternFlicker;
      chimneyMat.emissiveIntensity = 0.04 + 0.92 * lampLvl * lanternFlicker;
      filamentMat.color.setRGB(
        0.10 + 1.45 * lampLvl,
        0.05 + 0.74 * lampLvl,
        0.015 + 0.22 * lampLvl
      );
      dimmerWheel.rotation.x = lampLvl * Math.PI * 2;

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
      portalMat.dispose();
      chimneyMat.dispose();
      filamentMat.dispose();
      disposePodObject3D(group);
    }
  };
}
