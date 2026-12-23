/**
 * WindowPortalShaders.ts
 * 3D World-Ray Seamless 30.0s Exterior Window Portals + Dual-Pane Physical Glass Shader
 *
 * Runs ONLY on the 3D window aperture pixels (zero fullscreen overdraw, zero 2D aspect stretching):
 *   1. abyss: Petrol-teal deep sea (#030B0E -> #0F333B) + 3D parallax basalt trench arches +
 *             m=2,3,5 coprime caustics + 48 rising bioluminescent marine snow motes +
 *             CPU-coupled ceiling/duvet caustic projection coefficient.
 *   2. train: Gravity + 32-deg wind-sheared stick-slip raindrops & wiped trails + speeding wet pine
 *             forest ridges & catenary gantries + 15s/30s integer-periodic passing 2000K platform
 *             lantern (coupled with interior carriage ceiling warm sweep!).
 *   3. space: Low-Earth-Orbit (LEO) curved spherical Earth twilight limb + subtle 2000K city-grid
 *             filaments + dual integer-periodic cloud decks + twinkling stars + solar array wing.
 *   4. tent:  Silver-fir misty valley rain + overhanging canvas eave water beads + sheltered rock
 *             1600K dying campfire embers (coupled with waxed-canvas back-wall SSS!).
 *
 * Dual-Pane Physical Glass Layer:
 *   - Schlick Fresnel indoor 1950K bedside lamp virtual reflection (extinguishes cleanly as lampLevel -> 0).
 *   - Corner micro-condensation / frost restricted strictly to outer 12% rim (crystal-clear 88% center!).
 */

import * as THREE from 'three';
import type { PodSceneId } from '../../types';
import { COMMON_GLSL } from '../shaders/common.glsl';
import type { PodFeedbackLight } from './PodMaterialsAndGI';

export interface PortalShaderUniforms {
  [uniform: string]: THREE.IUniform;
  uTime: { value: number };
  uLoopDuration: { value: number };
  uWeatherIntensity: { value: number };
  uLampLevel: { value: number };
  uCurtainClose: { value: number };
  uLowEnergy: { value: number };
  uMidEnergy: { value: number };
  uPortalOrigin: { value: THREE.Vector3 };
  uPortalRight: { value: THREE.Vector3 };
  uPortalUp: { value: THREE.Vector3 };
  uPortalForward: { value: THREE.Vector3 }; // Outward exterior direction
  uPortalHalfSize: { value: THREE.Vector2 };
  uLampWorldPos: { value: THREE.Vector3 };
  uLampColor: { value: THREE.Color };
  uIsCircular: { value: number };
}

export function createPortalUniforms(options: {
  origin: THREE.Vector3;
  right?: THREE.Vector3;
  up?: THREE.Vector3;
  forward?: THREE.Vector3;
  halfWidth: number;
  halfHeight: number;
  lampPos: THREE.Vector3;
  isCircular?: boolean;
}): PortalShaderUniforms {
  return {
    uTime: { value: 0 },
    uLoopDuration: { value: 30 },
    uWeatherIntensity: { value: 0.65 },
    uLampLevel: { value: 0.45 },
    uCurtainClose: { value: 0.0 },
    uLowEnergy: { value: 0.16 },
    uMidEnergy: { value: 0.12 },
    uPortalOrigin: { value: options.origin.clone() },
    uPortalRight: { value: (options.right ?? new THREE.Vector3(1, 0, 0)).clone().normalize() },
    uPortalUp: { value: (options.up ?? new THREE.Vector3(0, 1, 0)).clone().normalize() },
    uPortalForward: { value: (options.forward ?? new THREE.Vector3(0, 0, -1)).clone().normalize() },
    uPortalHalfSize: { value: new THREE.Vector2(options.halfWidth, options.halfHeight) },
    uLampWorldPos: { value: options.lampPos.clone() },
    uLampColor: { value: new THREE.Color(1.0, 0.56, 0.20) },
    uIsCircular: { value: options.isCircular ? 1.0 : 0.0 }
  };
}

const PORTAL_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const PORTAL_SHARED_HEADER_GLSL = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

uniform float uTime;
uniform float uLoopDuration;
uniform float uWeatherIntensity;
uniform float uLampLevel;
uniform float uCurtainClose;
uniform float uLowEnergy;
uniform float uMidEnergy;

uniform vec3 uPortalOrigin;
uniform vec3 uPortalRight;
uniform vec3 uPortalUp;
uniform vec3 uPortalForward;
uniform vec2 uPortalHalfSize;
uniform vec3 uLampWorldPos;
uniform vec3 uLampColor;
uniform float uIsCircular;

${COMMON_GLSL}

// Projects 3D camera->window ray into the portal's orthonormal basis so camera breathing & head-pan
// produce true multi-depth 3D parallax through the window aperture (zero flat 2D sticker feel!).
vec2 computePortalRayCoord(out vec3 rayDir, out vec2 glassMetricP, out float rimNorm) {
  rayDir = normalize(vWorldPos - cameraPosition);
  vec3 rel = vWorldPos - uPortalOrigin;
  glassMetricP = vec2(dot(rel, uPortalRight), dot(rel, uPortalUp));

  float fwd = max(dot(rayDir, uPortalForward), 0.22);
  vec2 raySlope = vec2(dot(rayDir, uPortalRight), dot(rayDir, uPortalUp)) / fwd;

  if (uIsCircular > 0.5) {
    rimNorm = clamp(length(glassMetricP) / max(uPortalHalfSize.x, 0.05), 0.0, 1.0);
  } else {
    vec2 boxN = abs(glassMetricP) / max(uPortalHalfSize, vec2(0.05));
    rimNorm = clamp(max(boxN.x, boxN.y), 0.0, 1.0);
  }

  // Blend metric window coordinate with optical infinity ray slope
  return glassMetricP * 0.42 + raySlope * 0.52;
}

// Dual-pane physical glass overlay:
//   1. Schlick Fresnel virtual reflection of the indoor 1950K bedside warm lamp (fades to 0 as lampLevel -> 0!)
//   2. Delicate outer-12% corner micro-condensation / frost filigree (88% center stays crystal clear!)
vec3 applyDualPanePhysicalGlass(
  vec3 exteriorCol,
  vec3 rayDir,
  vec2 glassP,
  float rimNorm,
  float theta,
  float frostStrength
) {
  vec3 nInward = normalize(-uPortalForward);
  float cosTheta = clamp(dot(-rayDir, nInward), 0.0, 1.0);
  // Dual-pane Schlick Fresnel (R0 = 0.04 per glass surface)
  float fresnel = 0.042 + 0.34 * pow(1.0 - cosTheta, 4.2);

  // Virtual image of indoor bedside lamp reflected across the glass plane
  vec3 reflDir = reflect(rayDir, nInward);
  vec3 toLamp = uLampWorldPos - vWorldPos;
  float lampDist = length(toLamp);
  vec3 lampDir = toLamp / max(lampDist, 0.08);

  // Double-pane ghost offset (primary inner pane + slightly shifted outer pane ghost!)
  float align1 = max(dot(reflDir, lampDir), 0.0);
  vec3 ghostDir = normalize(lampDir + uPortalRight * 0.032 - uPortalUp * 0.024);
  float align2 = max(dot(reflDir, ghostDir), 0.0);

  float lampCore1 = pow(align1, 95.0) * 0.65 + pow(align1, 16.0) * 0.14;
  float lampCore2 = pow(align2, 110.0) * 0.28 + pow(align2, 20.0) * 0.06;
  float lampBreath = 0.94 + 0.06 * cos(theta);

  vec3 col = exteriorCol;
  // Virtual lamp reflection genuinely extinguishes when uLampLevel -> 0!
  col += uLampColor * (lampCore1 + lampCore2) * (0.45 + 1.35 * fresnel) * uLampLevel * lampBreath * 0.55;
  // Subtle warm ambient room graze on oblique glass rim
  col += uLampColor * fresnel * uLampLevel * 0.045;

  // Strictly outer-12% edge/corner micro-condensation & frost filigree (rimNorm in [0.88 .. 1.0])
  float outer12Band = smoothstep(0.86, 0.995, rimNorm);
  if (outer12Band > 0.001 && frostStrength > 0.001) {
    vec2 normQ = abs(glassP) / max(uPortalHalfSize, vec2(0.05));
    float cornerBoost = uIsCircular > 0.5 ? 0.75 : smoothstep(0.28, 0.92, normQ.x * normQ.y);
    float crystal = noise2D(glassP * 145.0) * 0.55 + noise2D(glassP * 310.0 + 4.7) * 0.45;
    float frostMask = outer12Band * (0.32 + 0.68 * cornerBoost) * smoothstep(0.36, 0.82, crystal + outer12Band * 0.25);
    vec3 frostTint = mix(vec3(0.07, 0.11, 0.13), uLampColor * 0.35, uLampLevel * 0.42);
    col = mix(col, col * 0.88 + frostTint * 0.26, frostMask * frostStrength * 0.58);
  }

  // Subtle deep rebate shadow right at the gasket seal (outermost 3%)
  col *= 1.0 - 0.32 * smoothstep(0.95, 1.0, rimNorm);
  return col;
}
`;

// -----------------------------------------------------------------------------
// 1. ABYSS PORTAL SHADER (Deep Petrol-Teal Ocean + m=2,3,5 Caustics + 48 Marine Snow)
// -----------------------------------------------------------------------------
const ABYSS_PORTAL_FRAG = /* glsl */ `
${PORTAL_SHARED_HEADER_GLSL}

float evalAbyssCaustics3D(vec2 q, float theta) {
  vec2 u = q + vec2(cos(theta), sin(theta)) * 0.085;
  float w2 = sin(dot(u, vec2(10.8, 4.1)) + 2.0 * theta + 1.25 * sin(dot(u, vec2(-3.9, 8.7)) - 2.0 * theta));
  float w3 = sin(dot(u, vec2(-8.3, 8.6)) - 3.0 * theta + 1.15 * sin(dot(u, vec2(6.9, 5.2)) + 3.0 * theta));
  float w5 = sin(dot(u, vec2(3.6, -11.9)) + 5.0 * theta + 1.05 * cos(dot(u, vec2(9.2, -2.8)) - 5.0 * theta));

  float fA = 1.0 - abs(0.5 * (w2 + w3));
  float fB = 1.0 - abs(0.5 * (w3 + w5));
  float fC = 1.0 - abs(0.5 * (w5 + w2));
  return pow(clamp(fA * fB * 0.72 + fB * fC * 0.45, 0.0, 1.0), 2.35);
}

void main() {
  float loopDur = max(uLoopDuration, 0.001);
  float phase = fract(uTime / loopDur);
  float theta = TAU * phase;

  vec3 rayDir;
  vec2 glassP;
  float rimNorm;
  vec2 pRay = computePortalRayCoord(rayDir, glassP, rimNorm);

  // Thick domed acrylic underwater refraction + slow 30s deep-current sway
  vec2 pSea = pRay * (1.0 + 0.11 * rimNorm * rimNorm) + vec2(cos(theta) * 0.012, sin(theta) * 0.015);
  float weather = clamp(uWeatherIntensity, 0.0, 1.0);
  float lowE = clamp(uLowEnergy, 0.0, 1.0);
  float midE = clamp(uMidEnergy, 0.0, 1.0);

  // Petrol-teal deep ocean gradient (#030B0E -> #081C22 -> #0F333B), zero 460-480nm harsh blue
  const vec3 C_DEEP = vec3(0.007, 0.032, 0.042);
  const vec3 C_MID  = vec3(0.024, 0.098, 0.122);
  const vec3 C_TOP  = vec3(0.056, 0.215, 0.248);

  float waterTurb = fbmPeriodic3D(pSea * 2.1, theta, 0.34);
  float yGrad = clamp((pSea.y + 0.48) / 0.96 + (waterTurb - 0.5) * 0.15, 0.0, 1.0);
  vec3 seaCol = mix(C_DEEP, C_MID, smoothstep(0.0, 0.55, yGrad));
  seaCol = mix(seaCol, C_TOP, smoothstep(0.38, 1.0, yGrad) * (0.72 + 0.28 * weather));

  // Multi-depth basalt trench ridges (parallax separated between glassP and pRay!)
  vec2 pFar = pSea * 0.85;
  float ridgeFarY = -0.07 + 0.09 * pow(abs(pFar.x) * 1.8, 1.35)
    + 0.06 * (noise2D(vec2(pFar.x * 3.6 + 4.7, 2.1)) - 0.5);
  float farMask = smoothstep(ridgeFarY + 0.02, ridgeFarY - 0.025, pFar.y);
  seaCol = mix(seaCol, vec3(0.008, 0.038, 0.048), farMask * 0.62);

  vec2 pNear = pSea + (pRay - glassP) * 0.35;
  float ridgeNearY = -0.20 + 0.22 * pow(abs(pNear.x) * 1.95, 1.5)
    + 0.065 * (noise2D(vec2(pNear.x * 5.4 + 12.4, 8.2)) - 0.5);
  float nearMask = smoothstep(ridgeNearY + 0.010, ridgeNearY - 0.015, pNear.y);
  float ridgeRim = smoothstep(ridgeNearY - 0.036, ridgeNearY + 0.006, pNear.y) * nearMask;

  // m=2,3,5 coprime caustics + slanting Tyndall beams
  float caustics = evalAbyssCaustics3D(vec2(pSea.x * 1.15, pSea.y * 1.55 - 0.06), theta);
  float caustMask = smoothstep(-0.35, 0.42, pSea.y) * (1.0 - nearMask * 0.75);
  vec3 caustTint = vec3(0.095, 0.32, 0.35);
  float caustGain = (0.18 + 0.16 * weather + 0.06 * lowE);
  seaCol += caustTint * caustics * caustMask * caustGain;

  vec3 nearCliffCol = vec3(0.005, 0.020, 0.026) + caustTint * caustics * ridgeRim * 0.18;
  seaCol = mix(seaCol, nearCliffCol, nearMask * 0.90);

  // Volumetric Tyndall shafts from thermocline above
  float rayAxis = pSea.x * 0.83 + pSea.y * 0.55;
  float rayAlong = -pSea.x * 0.55 + pSea.y * 0.83;
  float b1 = 0.5 + 0.5 * cos(rayAxis * 7.6 + sin(theta) * 0.8);
  float b2 = 0.5 + 0.5 * cos(rayAxis * 13.2 - cos(2.0 * theta) * 0.65 + 1.7);
  float tyndall = pow(b1 * 0.62 + b2 * 0.38, 2.6);
  float tFade = smoothstep(-0.42, 0.42, rayAlong + 0.08) * smoothstep(0.55, -0.15, abs(rayAxis));
  seaCol += vec3(0.065, 0.24, 0.27) * tyndall * tFade * (0.24 + 0.22 * weather) * (0.92 + 0.25 * lowE);

  // 48 unidirectional rising bioluminescent marine snow motes (exact integer cycles per 30s!)
  vec3 snowAcc = vec3(0.0);
  float snowDensity = 0.35 + 0.65 * weather;
  for (int i = 0; i < 48; i++) {
    float fi = float(i);
    if (hash11(fi * 13.7 + 0.4) > snowDensity + 0.25) continue;

    int kCycles = 1 + (i % 3);
    float seedX = hash11(fi * 19.73 + 1.3);
    float seedY = hash11(fi * 31.17 + 5.9);
    float seedDepth = hash11(fi * 47.29 + 9.4);
    float seedTint = hash11(fi * 61.11 + 2.7);

    float t = fract(phase * float(kCycles) + seedY);
    float edgeFade = smoothstep(0.0, 0.14, t) * smoothstep(1.0, 0.86, t);

    int swayHarm = 1 + (i % 2);
    float swayX = 0.030 * sin(TAU * t + float(swayHarm) * theta + fi * 1.37);
    float posX = (seedX - 0.5) * 0.92 + swayX;
    float posY = mix(-0.48, 0.48, t);

    // Depth-dependent parallax between near motes and far motes
    vec2 motePlane = mix(pRay * 0.92, glassP * 1.65, seedDepth);
    float rad = mix(0.0045, 0.026, pow(seedDepth, 1.6));
    float d = length(motePlane - vec2(posX, posY));
    if (d < rad * 1.25) {
      float core = smoothstep(rad, rad * 0.48, d);
      float ring = smoothstep(rad * 0.28, rad * 0.84, d) * smoothstep(rad * 1.06, rad * 0.76, d);
      float profile = mix(core, core * 0.65 + ring * 0.55, smoothstep(0.010, 0.022, rad));

      int pulseHarm = 1 + (i % 3);
      float bioPulse = 0.75 + 0.25 * cos(float(pulseHarm) * theta + fi * 2.3);
      vec3 bioTeal = vec3(0.16, 0.52, 0.49);
      vec3 bioAmber = vec3(0.88, 0.54, 0.22);
      vec3 moteCol = mix(bioTeal, bioAmber, step(0.82, seedTint));
      float energyNorm = mix(1.0, 0.34, smoothstep(0.005, 0.025, rad));

      snowAcc += moteCol * profile * edgeFade * bioPulse * energyNorm * (0.09 + 0.09 * weather + 0.03 * midE);
    }
  }
  seaCol += snowAcc;

  vec3 finalCol = applyDualPanePhysicalGlass(seaCol, rayDir, glassP, rimNorm, theta, 0.45);
  gl_FragColor = vec4(max(finalCol, vec3(0.0)), 1.0);
}
`;

// -----------------------------------------------------------------------------
// 2. TRAIN PORTAL SHADER (Gravity + 32-deg Slanted Rain + Speeding Pines/Gantries + 15s/30s 2000K Signal)
// -----------------------------------------------------------------------------
const TRAIN_PORTAL_FRAG = /* glsl */ `
${PORTAL_SHARED_HEADER_GLSL}

// 32-degree wind-sheared periodic stick-slip raindrop & wiped trail layer on speeding carriage glass
vec4 evalSlantedTrainRain(
  vec2 glassP,
  float phase,
  float theta,
  float cols,
  float rows,
  float modM,
  float kScroll,
  int mSlip,
  float layerSeed,
  float weather
) {
  // Rotate -32 deg so gravity + train headwind drives raindrops diagonally down-left/right!
  const float C32 = 0.8480481; // cos(32 deg)
  const float S32 = 0.5299193; // sin(32 deg)
  vec2 q = mat2(C32, S32, -S32, C32) * vec2(glassP.x, -glassP.y);

  float gx = q.x * cols;
  float ix = floor(gx);
  float localX = fract(gx) - 0.5;
  float colSeed = hash12(vec2(ix, layerSeed));

  float gy = q.y * rows - kScroll * phase + colSeed * modM;
  float iy = floor(gy);
  float localY = fract(gy) - 0.5;

  float wrappedIy = mod(iy, modM);
  vec2 cellRand = hash22(vec2(ix + layerSeed * 17.0, wrappedIy + layerSeed * 11.0));

  float threshold = mix(0.62, 0.14, clamp(weather, 0.0, 1.0));
  if (cellRand.y < threshold) {
    return vec4(0.0);
  }

  float slipAngle = float(mSlip) * theta + cellRand.x * TAU;
  float dropY = 0.18 * (sin(slipAngle) + 0.25 * sin(2.0 * slipAngle));
  float meander = 0.055 * sin(q.y * 11.0 + colSeed * TAU);
  float xCenter = (cellRand.x - 0.5) * 0.40 + meander;

  vec2 deltaP = vec2((localX - xCenter) / cols, (localY - dropY) / rows);
  float dropRad = mix(0.0085, 0.0155, cellRand.y) * (7.2 / cols);

  vec2 teardrop = deltaP;
  teardrop.y *= (deltaP.y < 0.0) ? 0.66 : 1.08;
  float distDrop = length(teardrop);
  float dropMask = smoothstep(dropRad, dropRad * 0.58, distDrop);

  vec2 localNorm = vec2(deltaP.x, -deltaP.y) / max(dropRad, 0.0005);
  // Rotate normal back from 32-deg streak space
  vec2 worldNorm2D = mat2(C32, -S32, S32, C32) * localNorm;

  float trailAlong = smoothstep(-0.48, dropY, localY);
  float aboveDrop = smoothstep(dropY + dropRad * rows * 0.25, dropY - 0.008, localY) * trailAlong;
  float trailHalfW = dropRad * mix(0.22, 0.68, trailAlong);
  float wipedTrail = smoothstep(trailHalfW, trailHalfW * 0.15, abs(deltaP.x)) * aboveDrop;

  // Residual micro-beads along freshly wiped diagonal rain streak
  float beadFreq = 38.0;
  float beadLocalY = (fract(q.y * beadFreq + colSeed * 7.0) - 0.5) / beadFreq;
  float beadRad = dropRad * 0.28 * sqrt(trailAlong) * smoothstep(0.0, 0.12, dropY - localY);
  float beadMask = smoothstep(beadRad, beadRad * 0.35, length(vec2(deltaP.x, beadLocalY))) * aboveDrop * step(0.0014, beadRad);

  float combinedDrop = clamp(dropMask + beadMask * 0.70, 0.0, 1.0);
  return vec4(worldNorm2D, combinedDrop, clamp(wipedTrail + combinedDrop, 0.0, 1.0));
}

vec3 evalTrainNightLandscape(vec2 pExt, float phase, float theta, float weather) {
  // Deep crisp nocturnal rain sky (NO muddy grey fog veil!)
  const vec3 C_SKY_TOP = vec3(0.009, 0.015, 0.022);
  const vec3 C_SKY_HOR = vec3(0.028, 0.042, 0.056);

  float skyT = clamp((pExt.y + 0.26) / 0.68, 0.0, 1.0);
  vec3 col = mix(C_SKY_HOR, C_SKY_TOP, smoothstep(0.0, 1.0, skyT));

  // Passing storm cloud billows (1 integer period = 8.0 units)
  float cloud = noise2DPeriodicX(vec2(pExt.x * 2.4 + phase * 8.0, pExt.y * 3.8 + 2.1), 8.0);
  col += vec3(0.010, 0.016, 0.021) * (cloud - 0.42);

  // Far misty mountain ridge (slow parallax: 4.0 units per 30s)
  float xFar = pExt.x * 2.6 + phase * 4.0;
  float ridgeFar = -0.02 + 0.075 * (noise2DPeriodicX(vec2(xFar, 1.4), 4.0) - 0.5);
  col = mix(col, vec3(0.013, 0.020, 0.027), smoothstep(ridgeFar + 0.014, ridgeFar - 0.014, pExt.y) * 0.88);

  // Mid speeding wetland pine forest silhouette (16.0 units per 30s)
  float xMid = pExt.x * 6.5 + phase * 16.0;
  float pineCanopy = -0.10 + 0.065 * (noise2DPeriodicX(vec2(xMid * 0.5, 4.3), 8.0) - 0.5)
    + 0.028 * (noise2DPeriodicX(vec2(xMid * 3.0, 9.1), 48.0) - 0.5);
  // Subtle wetland mist ribbon hovering below mid pines
  float marshMist = exp(-pow((pExt.y + 0.13) / 0.042, 2.0)) * (0.35 + 0.45 * weather);
  col += vec3(0.016, 0.024, 0.030) * marshMist;
  col = mix(col, vec3(0.006, 0.010, 0.014), smoothstep(pineCanopy + 0.010, pineCanopy - 0.010, pExt.y) * 0.94);

  // Near rushing pine tree tops (32.0 units per 30s)
  float xNear = pExt.x * 11.0 + phase * 32.0;
  float nearPines = -0.18 + 0.055 * (noise2DPeriodicX(vec2(xNear, 6.7), 32.0) - 0.5);
  col = mix(col, vec3(0.003, 0.005, 0.007), smoothstep(nearPines + 0.012, nearPines - 0.012, pExt.y) * 0.96);

  // Passing overhead railway catenary gantries (K = 6 integer gantries per 30s loop!)
  float gantryPhase = fract(pExt.x * 0.55 + phase * 6.0);
  float mastDist = abs(gantryPhase - 0.5);
  float mastMask = smoothstep(0.022, 0.010, mastDist) * step(pExt.y, 0.34);
  float crossArm = smoothstep(0.014, 0.005, abs(pExt.y - 0.27)) * smoothstep(0.14, 0.02, mastDist);
  float wire = smoothstep(0.0045, 0.0012, abs(pExt.y - (0.24 + 0.025 * pow(gantryPhase - 0.5, 2.0) * 4.0)));
  float catenary = clamp(mastMask * 0.85 + crossArm * 0.75 + wire * 0.38, 0.0, 1.0);
  col = mix(col, vec3(0.004, 0.005, 0.007), catenary * 0.82);

  // Every 15s (2 integer cycles per 30s loop): warm 2000K trackside platform signal lantern sweeps across!
  float sigCycle = fract(phase * 2.0 + 0.18);
  float sigX = mix(0.68, -0.68, sigCycle);
  vec2 sigPos = vec2(sigX, -0.045);
  float dSig = length(pExt - sigPos);
  const vec3 C_SIGNAL_2000K = vec3(1.0, 0.56, 0.20);
  float sigWindow = smoothstep(0.0, 0.12, sigCycle) * smoothstep(1.0, 0.88, sigCycle);
  float sigCore = exp(-dSig * 28.0) * 0.52 + exp(-dSig * 7.5) * 0.16;
  // Horizontal motion-blurred rain glare streak
  float anamorphic = exp(-abs(pExt.y - sigPos.y) * 46.0) * exp(-abs(pExt.x - sigPos.x) * 4.2) * 0.18;
  col += C_SIGNAL_2000K * (sigCore + anamorphic) * sigWindow;

  // Secondary distant warm cottage/harbor bokeh pulse (1 cycle per 30s)
  float farCycle = fract(phase + 0.62);
  vec2 farBokeh = vec2(mix(0.55, -0.55, farCycle), -0.12);
  float dFar = length(pExt - farBokeh);
  float farDisc = smoothstep(0.042, 0.016, dFar) * smoothstep(0.0, 0.15, farCycle) * smoothstep(1.0, 0.85, farCycle);
  col += vec3(0.88, 0.48, 0.18) * farDisc * 0.18;

  return col;
}

void main() {
  float loopDur = max(uLoopDuration, 0.001);
  float phase = fract(uTime / loopDur);
  float theta = TAU * phase;
  float weather = clamp(uWeatherIntensity, 0.0, 1.0);

  vec3 rayDir;
  vec2 glassP;
  float rimNorm;
  vec2 pRay = computePortalRayCoord(rayDir, glassP, rimNorm);

  // Two layers of 32-deg wind-sheared raindrops on outer pane (exact integer scrolling K=8/M=8, K=12/M=12)
  vec4 r1 = evalSlantedTrainRain(glassP * 1.45, phase, theta, 6.4, 4.0, 8.0, 8.0, 2, 1.9, weather);
  vec4 r2 = evalSlantedTrainRain(glassP * 1.45 + vec2(0.08, 0.05), phase, theta, 10.8, 5.8, 12.0, 12.0, 3, 5.7, weather);

  float edgeDry = smoothstep(1.0, 0.92, rimNorm);
  r1.zw *= edgeDry;
  r2.zw *= edgeDry;

  float totalDrop = clamp(r1.z + r2.z * (1.0 - r1.z), 0.0, 1.0);
  vec2 dropNorm = mix(r2.xy * r2.z, r1.xy, r1.z);

  vec2 refr = dropNorm * 0.068 * (0.35 + 0.65 * totalDrop);
  vec3 extCol = evalTrainNightLandscape(pRay + refr, phase, theta, weather);

  // Raindrop convex catchlights (catches both exterior passing 2000K signal AND indoor bedside 1950K lamp!)
  float dropRim = pow(clamp(length(dropNorm), 0.0, 1.15), 2.4) * totalDrop;
  float warmCatch = clamp(-dropNorm.y * 0.7 + dropNorm.x * 0.4, 0.0, 1.0) * totalDrop;
  extCol += vec3(0.08, 0.12, 0.15) * dropRim * 0.30;
  extCol += uLampColor * warmCatch * (0.04 + 0.09 * uLampLevel);

  // Outer 12% corner frost only (zero full-screen grey veil!)
  vec3 finalCol = applyDualPanePhysicalGlass(extCol, rayDir, glassP, rimNorm, theta, 0.55 + 0.35 * weather);
  gl_FragColor = vec4(max(finalCol, vec3(0.0)), 1.0);
}
`;

// -----------------------------------------------------------------------------
// 3. SPACE PORTAL SHADER (LEO Curved Earth Limb + 2000K City Grid + Cloud Sea + Stars + Solar Wing)
// -----------------------------------------------------------------------------
const SPACE_PORTAL_FRAG = /* glsl */ `
${PORTAL_SHARED_HEADER_GLSL}

vec3 evalOrbitalStars(vec2 pSky, float freq, float theta, float seed) {
  vec2 gv = pSky * freq;
  vec2 id = floor(gv);
  vec2 lv = fract(gv);
  float spawn = hash12(id * 1.37 + vec2(seed * 3.1, 9.2));
  if (spawn < 0.90) return vec3(0.0);

  vec2 rnd = hash22(id + vec2(seed, seed * 1.7));
  vec2 starPos = vec2(0.20 + 0.60 * rnd.x, 0.20 + 0.60 * rnd.y);
  float d = length(lv - starPos) / freq;

  float core = smoothstep(0.0028, 0.0005, d);
  float halo = exp(-d * 440.0) * 0.32;
  int mHarm = 1 + int(mod(floor(rnd.x * 16.0), 4.0));
  float twinkle = 0.74 + 0.26 * cos(float(mHarm) * theta + rnd.y * TAU);

  vec3 warmStar = vec3(0.76, 0.60, 0.42);
  vec3 tealSlateStar = vec3(0.42, 0.56, 0.60);
  vec3 tint = mix(tealSlateStar, warmStar, step(0.42, rnd.y));
  return tint * (core + halo) * twinkle * mix(0.14, 0.34, fract(spawn * 23.7));
}

void main() {
  float loopDur = max(uLoopDuration, 0.001);
  float phase = fract(uTime / loopDur);
  float theta = TAU * phase;
  float weather = clamp(uWeatherIntensity, 0.0, 1.0);

  vec3 rayDir;
  vec2 glassP;
  float rimNorm;
  vec2 pRay = computePortalRayCoord(rayDir, glassP, rimNorm);

  // Ultra-gentle orbital attitude drift (strictly 30s closed)
  vec2 pSky = pRay + vec2(0.004 * cos(theta), 0.005 * sin(theta));

  // Spherical LEO Earth horizon arc
  vec2 earthCenter = vec2(-0.08, -1.52);
  float earthRadius = 1.46;
  float distEarth = length(pSky - earthCenter);
  float alt = distEarth - earthRadius; // < 0 on Earth disk, > 0 in deep space

  // Deep cosmos background (true OLED black-velvet zenith)
  vec3 col = mix(vec3(0.008, 0.015, 0.022), vec3(0.0015, 0.0025, 0.004), smoothstep(-0.02, 0.45, alt));

  // Integer-harmonic twinkling starfield above atmospheric limb
  float starMask = smoothstep(0.015, 0.09, alt);
  if (starMask > 0.001) {
    col += (evalOrbitalStars(pSky, 26.0, theta, 4.1) + evalOrbitalStars(pSky, 44.0, theta, 13.7) * 0.75) * starMask;
  }

  // LEO Earth night hemisphere: 2000K warm-gold city-light veins + dual streaming orbital cloud decks
  if (alt < 0.04) {
    float diskMask = smoothstep(0.004, -0.005, alt);
    vec2 nDisk = (pSky - earthCenter) / earthRadius;
    float sphereZ = sqrt(max(0.02, 1.0 - dot(nDisk, nDisk)));
    vec2 geoUv = vec2(atan(nDisk.x, sphereZ) * 2.4, asin(clamp(nDisk.y, -1.0, 1.0)) * 2.6);

    const float PER_X = 6.0;
    float lon1 = geoUv.x * 2.2 + phase * PER_X;
    float lat1 = geoUv.y * 2.4;

    // Nocturnal Earth ocean/continent deep base
    vec3 earthCol = vec3(0.006, 0.014, 0.020);
    float landMask = smoothstep(0.44, 0.56, noise2DPeriodicX(vec2(lon1, lat1 + 3.4), PER_X));
    earthCol = mix(earthCol, vec3(0.012, 0.019, 0.024), landMask);

    // Subtle 2000K warm-gold nocturnal city clusters & fine coastal arteries on land
    float cityRegion = noise2DPeriodicX(vec2(lon1 * 1.8, lat1 * 1.8 + 7.1), PER_X * 2.0);
    float fineWebA = abs(fract(lon1 * 18.0 + 0.35 * sin(lat1 * 16.0)) - 0.5);
    float fineWebB = abs(fract(lat1 * 19.0 + 0.35 * cos(lon1 * 15.0)) - 0.5);
    float arteries = smoothstep(0.055, 0.008, min(fineWebA, fineWebB));
    float metroDots = smoothstep(0.70, 0.90, noise2DPeriodicX(vec2(lon1 * 16.0, lat1 * 16.0), PER_X * 16.0));
    float cityGlow = landMask * smoothstep(0.54, 0.80, cityRegion) * (arteries * 0.26 + metroDots * 0.95);
    vec3 warmGold2000K = vec3(0.92, 0.52, 0.18);

    // Dual-layer orbital clouds partially veiling & diffusing the warm city lights below
    float c1 = fbmPeriodicX(vec2(lon1 + 0.2, lat1), PER_X, theta);
    float c2 = fbmPeriodicX(vec2(geoUv.x * 3.1 + phase * (PER_X * 2.0), lat1 * 1.4 + 4.2), PER_X * 2.0, theta);
    float cloudCover = clamp(smoothstep(0.38, 0.78, c1) * 0.72 + smoothstep(0.45, 0.82, c2) * 0.42, 0.0, 1.0);

    // Warm city glow pierces clear gaps and softly under-lights thin cloud edges!
    earthCol += warmGold2000K * cityGlow * (1.0 - 0.76 * cloudCover) * (0.24 + 0.38 * weather);
    earthCol += warmGold2000K * smoothstep(0.55, 0.78, cityRegion) * landMask * cloudCover * 0.038 * weather;

    // Terminator twilight grazing upper cloud tops near limb (restrained, eye-safe)
    float limbProximity = exp(alt * 16.0);
    vec3 cloudTopTint = mix(vec3(0.016, 0.038, 0.048), vec3(0.28, 0.15, 0.065), limbProximity * 0.62);
    earthCol = mix(earthCol, earthCol + cloudTopTint * 0.32, cloudCover);

    col = mix(col, earthCol, diskMask);
  }

  // Eye-safe LEO atmospheric airglow & warm terminator arc (508nm emerald-slate + 2000K amber sunset graze)
  float airglowBand = exp(-abs(alt - 0.008) * 64.0);
  float rayleighSafe = exp(-max(alt + 0.006, 0.0) * 24.0) * smoothstep(-0.05, 0.005, alt);
  float sunGraze = clamp(0.50 + 0.50 * (pSky.x * 1.3), 0.0, 1.0);
  col += vec3(0.042, 0.155, 0.168) * (airglowBand * 0.48 + rayleighSafe * 0.32) * (0.72 + 0.30 * weather);
  col += vec3(0.52, 0.27, 0.10) * exp(-abs(alt - 0.002) * 82.0) * sunGraze * (0.32 + 0.22 * weather);

  // Space-station solar array wing silhouette in upper-right midground parallax
  vec2 pWing = glassP * 0.48 + pRay * 0.62 - vec2(0.28, 0.22);
  mat2 wingRot = mat2(0.906, -0.422, 0.422, 0.906);
  vec2 wLocal = wingRot * pWing;
  float mast = smoothstep(0.006, 0.002, abs(wLocal.y)) * step(-0.18, wLocal.x) * step(wLocal.x, 0.36);
  float panelA = step(0.02, abs(wLocal.y)) * step(abs(wLocal.y), 0.16) * step(-0.06, wLocal.x) * step(wLocal.x, 0.32);
  if (mast > 0.01 || panelA > 0.5) {
    float cellGrid = smoothstep(0.06, 0.02, abs(fract(wLocal.x * 26.0) - 0.5))
      + smoothstep(0.08, 0.02, abs(fract(wLocal.y * 18.0) - 0.5));
    vec3 wingCol = vec3(0.008, 0.010, 0.013);
    // Warm kapton gold solar-cell rim catchlight from Earth's twilight limb
    wingCol += vec3(0.45, 0.25, 0.09) * (0.14 + 0.18 * clamp(cellGrid, 0.0, 1.0)) * panelA;
    col = mix(col, wingCol, clamp(mast + panelA * 0.94, 0.0, 1.0));
  }

  vec3 finalCol = applyDualPanePhysicalGlass(col, rayDir, glassP, rimNorm, theta, 0.42);
  gl_FragColor = vec4(max(finalCol, vec3(0.0)), 1.0);
}
`;

// -----------------------------------------------------------------------------
// 4. TENT PORTAL SHADER (Silver-Fir Misty Valley Rain + Overhanging Eave Beads + 1600K Campfire Embers)
// -----------------------------------------------------------------------------
const TENT_PORTAL_FRAG = /* glsl */ `
${PORTAL_SHARED_HEADER_GLSL}

void main() {
  float loopDur = max(uLoopDuration, 0.001);
  float phase = fract(uTime / loopDur);
  float theta = TAU * phase;
  float weather = clamp(uWeatherIntensity, 0.0, 1.0);

  vec3 rayDir;
  vec2 glassP;
  float rimNorm;
  vec2 pRay = computePortalRayCoord(rayDir, glassP, rimNorm);

  // Deep forest night sky & valley mist gradient (rich deep pine-charcoal darks, zero washed grey!)
  const vec3 C_NIGHT_TOP = vec3(0.007, 0.012, 0.014);
  const vec3 C_VALLEY_MIST = vec3(0.022, 0.035, 0.036);
  float skyGrad = clamp((pRay.y + 0.30) / 0.72, 0.0, 1.0);
  vec3 col = mix(C_VALLEY_MIST, C_NIGHT_TOP, smoothstep(0.0, 1.0, skyGrad));

  // Layer 1: Far misty spruce ridge
  float r1 = 0.06 + 0.07 * (noise2D(vec2(pRay.x * 2.4 + 3.1, 1.4)) - 0.5);
  col = mix(col, vec3(0.013, 0.022, 0.023), smoothstep(r1 + 0.016, r1 - 0.016, pRay.y) * 0.86);

  // Drifting periodic valley fog ribbon between ridges
  float fogFlow = fbmPeriodicX(vec2(pRay.x * 2.8 + phase * 6.0, pRay.y * 4.5), 6.0, theta);
  float fogBand = exp(-pow((pRay.y + 0.02) / 0.075, 2.0)) * fogFlow;
  col += vec3(0.018, 0.028, 0.029) * fogBand * (0.55 + 0.65 * weather);

  // Layer 2: Mid silver-fir serrated tree line
  float firSpikes = (noise2D(vec2(pRay.x * 46.0, 4.2)) - 0.5) * 0.032;
  float r2 = -0.04 + 0.065 * (noise2D(vec2(pRay.x * 3.6 + 9.2, 5.1)) - 0.5) + firSpikes;
  col = mix(col, vec3(0.007, 0.013, 0.013), smoothstep(r2 + 0.008, r2 - 0.008, pRay.y) * 0.94);

  // Sheltered rock overhang on lower-right housing dying 1600K dark-red campfire embers!
  vec2 emberCenter = vec2(0.15, -0.22);
  vec2 pNear = mix(pRay, glassP * 1.15, 0.28);

  // Protective rock shelter silhouette behind & above the embers so rain doesn't douse them
  float rockNoise = (noise2D(pNear * 18.0 + 3.1) - 0.5) * 0.022;
  float rockArch = emberCenter.y + 0.105 + rockNoise - 0.85 * pow(max(0.0, abs(pNear.x - emberCenter.x) - 0.03), 1.55);
  float rockMask = smoothstep(rockArch + 0.012, rockArch - 0.012, pNear.y)
    * smoothstep(0.26, 0.11, abs(pNear.x - emberCenter.x));

  // Dying 1600K campfire ember bed (#B8290A -> #E85D18, warm crimson-amber, never white-clipped!)
  float emberPulse = 0.78 + 0.14 * sin(theta * 2.0 + 0.4) + 0.08 * cos(theta * 5.0);
  vec2 dEmber = (pNear - emberCenter) / vec2(0.092, 0.024);
  float bedDist = length(dEmber + vec2(0.0, 0.12 * sin((pNear.x - emberCenter.x) * 32.0)));

  vec3 C_EMBER_1600K = vec3(0.72, 0.16, 0.035);
  vec3 C_CORE_1800K  = vec3(0.95, 0.36, 0.085);
  float rockBounce = exp(-length(pNear - (emberCenter + vec2(0.0, 0.025))) * 8.5) * emberPulse;
  col += C_EMBER_1600K * rockBounce * 0.16;

  if (rockMask > 0.001) {
    vec3 rockCol = vec3(0.006, 0.007, 0.008) + C_EMBER_1600K * rockBounce * 0.32;
    col = mix(col, rockCol, rockMask * 0.94);
  }

  if (bedDist < 1.25) {
    float coalNoise = noise2D(pNear * 85.0) * 0.55 + fbmPeriodic3D(pNear * 36.0, theta * 2.0, 0.32) * 0.45;
    float bedMask = smoothstep(1.15, 0.18, bedDist);
    // Crossed charred firewood log silhouettes resting over glowing coals
    float log1 = smoothstep(0.011, 0.004, abs((pNear.y - emberCenter.y - 0.006) - (pNear.x - emberCenter.x) * 0.24))
      * smoothstep(0.085, 0.05, abs(pNear.x - emberCenter.x));
    float log2 = smoothstep(0.010, 0.003, abs((pNear.y - emberCenter.y - 0.003) + (pNear.x - emberCenter.x) * 0.31))
      * smoothstep(0.075, 0.04, abs(pNear.x - emberCenter.x));
    float charMask = clamp(log1 + log2, 0.0, 0.88);

    float hotCracks = smoothstep(0.36, 0.78, coalNoise + 0.22 * (1.0 - bedDist)) * (1.0 - charMask * 0.82);
    vec3 coalCol = mix(vec3(0.012, 0.006, 0.005), C_EMBER_1600K, hotCracks * emberPulse);
    coalCol += C_CORE_1800K * pow(hotCracks, 2.6) * emberPulse * 0.55;
    col = mix(col, coalCol, bedMask);
  }

  // 8 tiny rising dying-ember micro-sparks drifting under the rock lip (exact integer cycles)
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    float t = fract(phase * float(2 + (i % 2)) + hash11(fi * 17.3));
    float fade = smoothstep(0.0, 0.15, t) * smoothstep(0.85, 0.25, t);
    vec2 sp = emberCenter + vec2((hash11(fi * 9.1) - 0.5) * 0.10 + 0.02 * sin(theta * 3.0 + fi), t * 0.10);
    float sd = length(pNear - sp);
    col += C_CORE_1800K * smoothstep(0.0048, 0.001, sd) * fade * emberPulse * 0.36;
  }

  // Layer 3: Foreground swaying wet fir branches framing sides
  float sway = 0.008 * sin(theta * 2.0 + pNear.y * 4.0);
  float sideBranch = smoothstep(0.26, 0.44, abs(pNear.x + sway) + pNear.y * 0.18 + (noise2D(pNear * 28.0) - 0.5) * 0.08);
  col = mix(col, vec3(0.004, 0.007, 0.007), sideBranch * 0.65);

  // Softly back-lit diagonal falling forest rain streaks outside the tent mesh (NO lightning!)
  vec2 rainUv = mat2(0.97, 0.24, -0.24, 0.97) * pRay;
  float rainStreak1 = noise2DPeriodicX(vec2(rainUv.x * 42.0, rainUv.y * 4.5 + phase * 24.0), 24.0);
  float rainStreak2 = noise2DPeriodicX(vec2(rainUv.x * 68.0 + 3.7, rainUv.y * 6.0 + phase * 36.0), 36.0);
  float rainVis = (smoothstep(0.68, 0.92, rainStreak1) + smoothstep(0.72, 0.94, rainStreak2) * 0.65)
    * (0.25 + 0.75 * weather);
  vec3 rainBacklight = vec3(0.045, 0.068, 0.068) + uLampColor * uLampLevel * 0.09 + C_EMBER_1600K * rockBounce * 0.18;
  col += rainBacklight * rainVis * 0.42;

  // Top overhanging tent rain-fly eave silhouette + trembling periodic water beads along drip edge
  float eaveY = uPortalHalfSize.y * 0.74 - 0.035 * cos(glassP.x * 4.2);
  float eaveMask = smoothstep(eaveY - 0.008, eaveY + 0.008, glassP.y);
  col = mix(col, vec3(0.006, 0.009, 0.008), eaveMask * 0.96);

  // Hanging water droplets along canvas eave lip
  float beadCell = floor((glassP.x + 0.6) * 18.0);
  float beadLocalX = (fract((glassP.x + 0.6) * 18.0) - 0.5) / 18.0;
  float beadGrow = fract(phase * float(1 + int(mod(abs(beadCell), 3.0))) + hash11(beadCell * 5.7));
  float beadR = 0.0055 * smoothstep(0.0, 0.72, beadGrow) * smoothstep(1.0, 0.86, beadGrow) * (0.4 + 0.6 * weather);
  float beadDropY = eaveY - beadR * 0.9 - smoothstep(0.84, 1.0, beadGrow) * 0.08;
  float dBead = length(vec2(beadLocalX, glassP.y - beadDropY));
  if (dBead < beadR) {
    float bRim = smoothstep(beadR * 0.3, beadR, dBead);
    col += (vec3(0.08, 0.12, 0.12) + C_EMBER_1600K * 0.18 + uLampColor * uLampLevel * 0.25) * (0.35 + 0.65 * bRim);
  }

  // Fine dark mosquito-screen mesh weave across the tent opening!
  vec2 meshGrid = abs(fract(glassP * 190.0) - 0.5);
  float thread = smoothstep(0.42, 0.49, max(meshGrid.x, meshGrid.y));
  vec3 meshHighlight = vec3(0.015, 0.020, 0.018) + uLampColor * uLampLevel * 0.035;
  col = mix(col, meshHighlight, thread * 0.36);

  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;

export function createWindowPortalMaterial(
  scene: PodSceneId,
  uniforms: PortalShaderUniforms
): THREE.ShaderMaterial {
  const fragMap: Record<PodSceneId, string> = {
    abyss: ABYSS_PORTAL_FRAG,
    train: TRAIN_PORTAL_FRAG,
    space: SPACE_PORTAL_FRAG,
    tent: TENT_PORTAL_FRAG
  };

  return new THREE.ShaderMaterial({
    vertexShader: PORTAL_VERTEX_SHADER,
    fragmentShader: fragMap[scene],
    uniforms,
    side: THREE.FrontSide,
    depthWrite: true,
    toneMapped: false // Rendered straight into linear HDR RGBA16F target for EyeSafePostPipeline!
  });
}

/**
 * Deterministic CPU evaluation of exterior portal dynamic light bounce & projection coefficients,
 * feeding PodMaterialsAndGI so interior walls/ceilings/canvas respond in sync with the window shader!
 */
export function evaluatePortalLightFeedback(
  scene: PodSceneId,
  timeSec: number,
  loopDur: number,
  weatherIntensity: number,
  lowEnergy: number,
  target: PodFeedbackLight
): PodFeedbackLight {
  const safeDur = Math.max(loopDur, 0.001);
  const rawPhase = (timeSec / safeDur) % 1;
  const phase = rawPhase < 0 ? rawPhase + 1 : rawPhase;
  const theta = phase * Math.PI * 2;
  const w = Math.max(0, Math.min(1, weatherIntensity));
  const lowE = Math.max(0, Math.min(1, lowEnergy));

  target.sweepPhase = phase;
  target.causticStrength = 0;
  target.sweepStrength = 0;
  target.emberStrength = 0;

  if (scene === 'abyss') {
    const pulse = 0.88 + 0.12 * Math.cos(theta * 2.0) + 0.14 * lowE;
    const gain = (0.85 + 0.45 * w) * pulse;
    // Deep petrol-teal thermocline scatter bounce
    target.windowBounceColor.setRGB(0.055 * gain, 0.215 * gain, 0.245 * gain);
    target.windowBounceStrength = gain;
    target.causticStrength = (0.22 + 0.24 * w) * pulse;
  } else if (scene === 'train') {
    // Passing 2000K platform lantern every 15s (2 cycles per 30s loop)
    const sigCycle = (phase * 2.0 + 0.18) % 1;
    const distCenter = Math.abs(sigCycle - 0.5);
    const sweepEnv = Math.exp(-Math.pow(distCenter / 0.17, 2.0));
    const azimuth = (0.5 - sigCycle) * 1.65; // sweeps across compartment ceiling!

    const rainBase = 0.75 + 0.35 * w;
    target.windowBounceColor.setRGB(
      0.042 * rainBase + 0.34 * sweepEnv,
      0.064 * rainBase + 0.19 * sweepEnv,
      0.082 * rainBase + 0.07 * sweepEnv
    );
    target.windowBounceStrength = rainBase + sweepEnv * 0.85;
    target.sweepStrength = sweepEnv * 0.52;
    target.sweepPhase = azimuth;
  } else if (scene === 'space') {
    // Calm LEO Earthglow (508nm emerald-slate airglow + subtle 2000K warm city/terminator hint)
    const orbitBreath = 0.92 + 0.08 * Math.cos(theta);
    const gain = (0.82 + 0.38 * w) * orbitBreath;
    target.windowBounceColor.setRGB(0.095 * gain, 0.165 * gain, 0.185 * gain);
    target.windowBounceStrength = gain;
  } else {
    // tent: misty valley slate-pine ambient + 1600K sheltered campfire ember SSS pulse
    const emberPulse = 0.78 + 0.14 * Math.sin(theta * 2.0 + 0.4) + 0.08 * Math.cos(theta * 5.0);
    const mistGain = 0.72 + 0.38 * w;
    target.windowBounceColor.setRGB(
      0.045 * mistGain + 0.065 * emberPulse,
      0.072 * mistGain + 0.025 * emberPulse,
      0.070 * mistGain + 0.012 * emberPulse
    );
    target.windowBounceStrength = mistGain;
    target.emberStrength = emberPulse * (0.72 + 0.28 * (1.0 - w * 0.3));
  }

  return target;
}
