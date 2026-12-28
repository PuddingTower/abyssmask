/**
 * WindowPortalShaders.ts
 * 3D World-Ray Seamless 30.0s Exterior Window Portals + Dual-Pane Physical Glass Shader
 *
 * Upgraded V4 Bespoke Portals (strictly 30.0s integer-closed & nocturnal blue-light safe):
 *   1. abyss: Petrol-teal deep sea + basalt trench + m=2,3,5 caustics + twin rising refractive
 *             bubble columns + slow drifting bioluminescent deep-sea jellyfish + 24 marine snow motes.
 *   2. train: Lush 32-deg wind-sheared raindrops & fine wiped trails + rushing pine ridges,
 *             catenary gantries, distant warm village lights + 15s/30s 2000K platform lantern flare.
 *   3. space: LEO curved Earth twilight limb + rich 2000K city-light arteries + dual cloud decks +
 *             soft emerald-amber atmospheric aurora veil + twinkling stars + glinting solar wing.
 *   4. tent:  Crisp layered silver-fir forest + fine multi-depth falling rain filaments + glistening
 *             eave water beads + high-craft sheltered stone campfire (crossed logs, glowing crimson-
 *             amber coal crevices, gentle low flame tongues & 12 crisp rising ember sparks!).
 */

import * as THREE from 'three';
import type { PodSceneId } from '../../types';
import { COMMON_GLSL, DIRECT_EYESAFE_PARS_GLSL } from '../shaders/common.glsl';
import {
  createDirectEyeSafeUniforms,
  type DirectEyeSafeUniforms,
  type PodFeedbackLight
} from './PodMaterialsAndGI';

export type PortalShaderKind = PodSceneId | 'spaceSkylight';

export interface PortalShaderUniforms {
  [uniform: string]: THREE.IUniform;
  uTime: { value: number };
  uLoopDuration: { value: number };
  uWeatherIntensity: { value: number };
  uLampLevel: { value: number };
  uCurtainClose: { value: number };
  uLowEnergy: { value: number };
  uMidEnergy: { value: number };
  uQuality: { value: number }; // 0 = eco, 1 = balanced, 2 = ultra
  uPortalOrigin: { value: THREE.Vector3 };
  uPortalRight: { value: THREE.Vector3 };
  uPortalUp: { value: THREE.Vector3 };
  uPortalForward: { value: THREE.Vector3 };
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
  quality?: number;
  directUniforms?: DirectEyeSafeUniforms;
}): PortalShaderUniforms {
  const direct = options.directUniforms ?? createDirectEyeSafeUniforms();
  return {
    ...direct,
    uTime: { value: 0 },
    uLoopDuration: { value: 30 },
    uWeatherIntensity: { value: 0.65 },
    uLampLevel: { value: 0.45 },
    uCurtainClose: { value: 0.0 },
    uLowEnergy: { value: 0.16 },
    uMidEnergy: { value: 0.12 },
    uQuality: { value: options.quality ?? 1.0 },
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
uniform float uQuality;

uniform vec3 uPortalOrigin;
uniform vec3 uPortalRight;
uniform vec3 uPortalUp;
uniform vec3 uPortalForward;
uniform vec2 uPortalHalfSize;
uniform vec3 uLampWorldPos;
uniform vec3 uLampColor;
uniform float uIsCircular;

${COMMON_GLSL}
${DIRECT_EYESAFE_PARS_GLSL}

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

  return glassMetricP * 0.42 + raySlope * 0.52;
}

vec3 applyDualPanePhysicalGlass(
  vec3 exteriorCol,
  vec3 rayDir,
  vec2 glassP,
  float rimNorm,
  float theta,
  float frostStrength
) {
  vec3 nInward = -uPortalForward;
  float cosTheta = clamp(dot(-rayDir, nInward), 0.0, 1.0);
  float omc = 1.0 - cosTheta;
  float omc2 = omc * omc;
  float fresnel = 0.042 + 0.34 * (omc2 * omc2);

  vec3 col = exteriorCol;
  if (uLampLevel > 0.01) {
    vec3 reflDir = reflect(rayDir, nInward);
    vec3 toLamp = uLampWorldPos - vWorldPos;
    vec3 lampDir = toLamp * inversesqrt(max(dot(toLamp, toLamp), 0.0064));
    float align1 = max(dot(reflDir, lampDir), 0.0);
    if (align1 > 0.65) {
      vec3 ghostDir = normalize(lampDir + uPortalRight * 0.032 - uPortalUp * 0.024);
      float align2 = max(dot(reflDir, ghostDir), 0.0);
      float lampCore1 = pow(align1, 95.0) * 0.65 + pow(align1, 16.0) * 0.14;
      float lampCore2 = align2 > 0.65 ? (pow(align2, 110.0) * 0.28 + pow(align2, 20.0) * 0.06) : 0.0;
      float lampBreath = 0.94 + 0.06 * cos(theta);
      col += uLampColor * (lampCore1 + lampCore2) * (0.45 + 1.35 * fresnel) * uLampLevel * lampBreath * 0.52;
    }
    col += uLampColor * fresnel * uLampLevel * 0.04;
  }

  float outer12Band = smoothstep(0.87, 0.995, rimNorm);
  if (outer12Band > 0.001 && frostStrength > 0.001) {
    vec2 normQ = abs(glassP) / max(uPortalHalfSize, vec2(0.05));
    float cornerBoost = uIsCircular > 0.5 ? 0.72 : smoothstep(0.28, 0.92, normQ.x * normQ.y);
    float crystal = uQuality > 0.5
      ? (noise2D(glassP * 145.0) * 0.55 + noise2D(glassP * 310.0 + 4.7) * 0.45)
      : noise2D(glassP * 145.0);
    float frostMask = outer12Band * (0.30 + 0.70 * cornerBoost) * smoothstep(0.38, 0.84, crystal + outer12Band * 0.22);
    vec3 frostTint = mix(vec3(0.07, 0.11, 0.13), uLampColor * 0.35, uLampLevel * 0.42);
    col = mix(col, col * 0.88 + frostTint * 0.24, frostMask * frostStrength * 0.52);
  }

  col *= 1.0 - 0.34 * smoothstep(0.95, 1.0, rimNorm);
  return col;
}
`;

// -----------------------------------------------------------------------------
// 1. ABYSS PORTAL SHADER (Deep Ocean + Caustics + Rising Bubble Streams + Bioluminescent Jellyfish)
// -----------------------------------------------------------------------------
const ABYSS_PORTAL_FRAG = /* glsl */ `
${PORTAL_SHARED_HEADER_GLSL}

float evalAbyssCaustics3D(vec2 q, float theta) {
  vec2 u = q + vec2(cos(theta), sin(theta)) * 0.085;
  float w2 = sin(dot(u, vec2(10.8, 4.1)) + 2.0 * theta + 1.25 * sin(dot(u, vec2(-3.9, 8.7)) - 2.0 * theta));
  float w3 = sin(dot(u, vec2(-8.3, 8.6)) - 3.0 * theta + 1.15 * sin(dot(u, vec2(6.9, 5.2)) + 3.0 * theta));
  float fA = 1.0 - abs(0.5 * (w2 + w3));
  if (uQuality < 0.5) {
    return pow(clamp(fA * fA * 0.92, 0.0, 1.0), 2.15);
  }
  float w5 = sin(dot(u, vec2(3.6, -11.9)) + 5.0 * theta + 1.05 * cos(dot(u, vec2(9.2, -2.8)) - 5.0 * theta));
  float fB = 1.0 - abs(0.5 * (w3 + w5));
  float fC = 1.0 - abs(0.5 * (w5 + w2));
  return pow(clamp(fA * fB * 0.72 + fB * fC * 0.45, 0.0, 1.0), 2.25);
}

// Peaceful slow-pulsing translucent deep-sea jellyfish silhouette (tight bounding-box early-out!)
vec3 evalBiolumJellyfish(vec2 p, float phase, float theta) {
  vec2 center = vec2(mix(-0.28, 0.30, 0.5 + 0.5 * sin(theta - 0.8)), 0.02 + 0.075 * sin(2.0 * theta + 0.5));
  vec2 d = p - center;
  if (abs(d.x) > 0.095 || d.y < -0.20 || d.y > 0.075) return vec3(0.0);
  float pulse = sin(theta * 5.0);
  // Dome bell shape
  float rx = 0.064 * (1.0 + 0.12 * pulse);
  float ry = 0.044 * (1.0 - 0.10 * pulse);
  vec2 b = vec2(d.x / rx, (d.y - 0.01) / ry);
  float bellDist = length(b);
  float bell = smoothstep(1.05, 0.45, bellDist) * smoothstep(-0.25, 0.12, b.y);
  float bellRim = smoothstep(1.06, 0.86, bellDist) * smoothstep(0.62, 0.88, bellDist) * smoothstep(-0.25, 0.20, b.y);

  // 4 delicate undulating trailing tentacles below the bell
  float tentAcc = 0.0;
  if (d.y < 0.015 && d.y > -0.19 && abs(d.x) < 0.08) {
    float ty = clamp((0.015 - d.y) / 0.19, 0.0, 1.0);
    for (int t = 0; t < 4; t++) {
      float ft = float(t) - 1.5;
      float tx = ft * 0.017 + 0.011 * sin(ty * 11.0 - theta * 5.0 + ft * 1.4) * ty;
      float w = mix(0.0032, 0.0012, ty);
      tentAcc += smoothstep(w * 2.2, w * 0.3, abs(d.x - tx)) * (1.0 - ty) * smoothstep(0.0, 0.12, ty);
    }
  }
  vec3 tealGlow = vec3(0.14, 0.54, 0.56);
  vec3 amberCore = vec3(0.86, 0.48, 0.18);
  return tealGlow * (bell * 0.18 + bellRim * 0.38 + tentAcc * 0.24) + amberCore * bell * pow(max(0.0, 1.0 - bellDist), 2.2) * 0.22;
}

void main() {
  float loopDur = max(uLoopDuration, 0.001);
  float phase = fract(uTime / loopDur);
  float theta = TAU * phase;

  vec3 rayDir;
  vec2 glassP;
  float rimNorm;
  vec2 pRay = computePortalRayCoord(rayDir, glassP, rimNorm);

  vec2 pSea = pRay * (1.0 + 0.11 * rimNorm * rimNorm) + vec2(cos(theta) * 0.012, sin(theta) * 0.015);
  float weather = clamp(uWeatherIntensity, 0.0, 1.0);
  float lowE = clamp(uLowEnergy, 0.0, 1.0);
  float midE = clamp(uMidEnergy, 0.0, 1.0);

  const vec3 C_DEEP = vec3(0.006, 0.030, 0.040);
  const vec3 C_MID  = vec3(0.022, 0.095, 0.120);
  const vec3 C_TOP  = vec3(0.058, 0.228, 0.262);

  int fbmOct = uQuality < 0.5 ? 1 : (uQuality < 1.5 ? 2 : 4);
  float waterTurb = fbmPeriodic3DQuality(pSea * 2.1, theta, 0.34, fbmOct);
  float yGrad = clamp((pSea.y + 0.48) / 0.96 + (waterTurb - 0.5) * 0.15, 0.0, 1.0);
  vec3 seaCol = mix(C_DEEP, C_MID, smoothstep(0.0, 0.55, yGrad));
  seaCol = mix(seaCol, C_TOP, smoothstep(0.38, 1.0, yGrad) * (0.72 + 0.28 * weather));

  // Multi-depth basalt trench ridges
  vec2 pFar = pSea * 0.85;
  float ridgeFarY = -0.07 + 0.09 * pow(abs(pFar.x) * 1.8, 1.35)
    + 0.06 * (noise2D(vec2(pFar.x * 3.6 + 4.7, 2.1)) - 0.5);
  float farMask = smoothstep(ridgeFarY + 0.02, ridgeFarY - 0.025, pFar.y);
  seaCol = mix(seaCol, vec3(0.008, 0.038, 0.048), farMask * 0.65);

  // Peaceful drifting bioluminescent jellyfish in mid-depth trench
  seaCol += evalBiolumJellyfish(pSea, phase, theta) * (1.0 - farMask * 0.35) * (0.75 + 0.35 * weather);

  vec2 pNear = pSea + (pRay - glassP) * 0.35;
  float ridgeNearY = -0.20 + 0.22 * pow(abs(pNear.x) * 1.95, 1.5)
    + 0.065 * (noise2D(vec2(pNear.x * 5.4 + 12.4, 8.2)) - 0.5);
  float nearMask = smoothstep(ridgeNearY + 0.010, ridgeNearY - 0.015, pNear.y);
  float ridgeRim = smoothstep(ridgeNearY - 0.036, ridgeNearY + 0.006, pNear.y) * nearMask;

  // m=2,3,5 coprime caustics + slanting Tyndall shafts
  float caustics = evalAbyssCaustics3D(vec2(pSea.x * 1.15, pSea.y * 1.55 - 0.06), theta);
  float caustMask = smoothstep(-0.35, 0.42, pSea.y) * (1.0 - nearMask * 0.75);
  vec3 caustTint = vec3(0.10, 0.35, 0.38);
  seaCol += caustTint * caustics * caustMask * (0.20 + 0.18 * weather + 0.07 * lowE);

  vec3 nearCliffCol = vec3(0.005, 0.020, 0.026) + caustTint * caustics * ridgeRim * 0.20;
  seaCol = mix(seaCol, nearCliffCol, nearMask * 0.90);

  // Volumetric Tyndall shafts
  float rayAxis = pSea.x * 0.83 + pSea.y * 0.55;
  float rayAlong = -pSea.x * 0.55 + pSea.y * 0.83;
  float b1 = 0.5 + 0.5 * cos(rayAxis * 7.6 + sin(theta) * 0.8);
  float b2 = 0.5 + 0.5 * cos(rayAxis * 13.2 - cos(2.0 * theta) * 0.65 + 1.7);
  float tyndall = pow(b1 * 0.62 + b2 * 0.38, 2.5);
  float tFade = smoothstep(-0.42, 0.42, rayAlong + 0.08) * smoothstep(0.55, -0.15, abs(rayAxis));
  seaCol += vec3(0.065, 0.25, 0.28) * tyndall * tFade * (0.26 + 0.24 * weather) * (0.92 + 0.25 * lowE);

  // Twin rising refractive cold-seep bubble columns (X-band early-out skips ~75% of porthole pixels!)
  vec3 bubbleAcc = vec3(0.0);
  vec2 bPlane = glassP * 1.28;
  if (abs(bPlane.x + 0.19) < 0.105 || abs(bPlane.x - 0.22) < 0.105) {
    int maxBubbles = uQuality < 0.5 ? 6 : (uQuality < 1.5 ? 10 : 14);
    for (int b = 0; b < 14; b++) {
      if (b >= maxBubbles) break;
      float fb = float(b);
      float colSide = (b % 2 == 0) ? -0.19 : 0.22;
      if (abs(bPlane.x - colSide) > 0.105) continue;
      int cyc = 3 + (b % 3);
      float t = fract(phase * float(cyc) + hash11(fb * 11.73));
      float fade = smoothstep(0.0, 0.12, t) * smoothstep(1.0, 0.88, t);
      float wobble = 0.018 * sin(TAU * t * 3.0 + theta * 2.0 + fb * 1.9);
      vec2 bPos = vec2(colSide + (hash11(fb * 23.1) - 0.5) * 0.085 + wobble, mix(-0.40, 0.42, t));
      float bRad = mix(0.006, 0.019, hash11(fb * 37.9));
      vec2 dv = bPlane - bPos;
      float d = length(dv);
      if (d < bRad * 1.35) {
        float rim = smoothstep(bRad * 0.42, bRad * 0.96, d) * smoothstep(bRad * 1.18, bRad * 0.88, d);
        float spec = smoothstep(bRad * 0.48, 0.0, length(dv - vec2(-bRad * 0.30, bRad * 0.34)));
        float body = smoothstep(bRad, bRad * 0.2, d) * 0.14;
        bubbleAcc += (vec3(0.18, 0.56, 0.60) * (rim * 0.72 + body) + vec3(0.75, 0.88, 0.90) * spec * 0.58)
          * fade * (0.55 + 0.45 * weather);
      }
    }
  }
  seaCol += bubbleAcc;

  // Quality-scaled rising bioluminescent marine snow motes (6 eco / 12 balanced / 24 ultra)
  vec3 snowAcc = vec3(0.0);
  int maxSnow = uQuality < 0.5 ? 6 : (uQuality < 1.5 ? 12 : 24);
  for (int i = 0; i < 24; i++) {
    if (i >= maxSnow) break;
    float fi = float(i);
    int kCycles = 1 + (i % 3);
    float seedX = hash11(fi * 19.73 + 1.3);
    float seedY = hash11(fi * 31.17 + 5.9);
    float seedDepth = hash11(fi * 47.29 + 9.4);
    float seedTint = hash11(fi * 61.11 + 2.7);

    float t = fract(phase * float(kCycles) + seedY);
    float swayX = 0.028 * sin(TAU * t + float(1 + (i % 2)) * theta + fi * 1.37);
    vec2 pos = vec2((seedX - 0.5) * 0.90 + swayX, mix(-0.46, 0.46, t));
    vec2 motePlane = mix(pRay * 0.92, glassP * 1.65, seedDepth);
    float rad = mix(0.0042, 0.020, seedDepth * seedDepth);
    vec2 dm = motePlane - pos;
    if (dot(dm, dm) < rad * rad * 1.44) {
      float edgeFade = smoothstep(0.0, 0.14, t) * smoothstep(1.0, 0.86, t);
      float core = smoothstep(rad, rad * 0.42, length(dm));
      float bioPulse = 0.75 + 0.25 * cos(float(1 + (i % 3)) * theta + fi * 2.3);
      vec3 moteCol = mix(vec3(0.16, 0.52, 0.49), vec3(0.88, 0.54, 0.22), step(0.80, seedTint));
      snowAcc += moteCol * core * edgeFade * bioPulse * (0.10 + 0.08 * weather + 0.03 * midE);
    }
  }
  seaCol += snowAcc;

  vec3 finalCol = applyDualPanePhysicalGlass(seaCol, rayDir, glassP, rimNorm, theta, 0.42);
  if (uDirectOutput > 0.5) {
    finalCol = applyDirectEyeSafeOutput(finalCol, gl_FragCoord.xy);
  }
  gl_FragColor = vec4(max(finalCol, vec3(0.0)), 1.0);
}
`;

// -----------------------------------------------------------------------------
// 2. TRAIN PORTAL SHADER (3-Scale Glass Beads & Meandering Rivulets + Defocused Rain-Mist Bokeh + Breath Fog)
// -----------------------------------------------------------------------------
const TRAIN_PORTAL_FRAG = /* glsl */ `
${PORTAL_SHARED_HEADER_GLSL}

// Scale 1: Dense O(1) stationary & micro-breathing fine condensation / mist droplets pinned on glass
vec3 evalMicroPinnedBeads(vec2 glassP, float theta, float freq, float seed, float weather) {
  const float C18 = 0.9510565;
  const float S18 = 0.3090170;
  vec2 g = mat2(C18, S18, -S18, C18) * glassP * freq;
  vec2 id = floor(g);
  vec2 lv = fract(g) - 0.5;
  vec2 rnd = hash22(id + vec2(seed * 13.1, seed * 7.7));

  float spawnThresh = mix(0.62, 0.20, weather);
  if (rnd.x < spawnThresh) {
    return vec3(0.0);
  }

  vec2 center = (rnd - 0.5) * 0.52;
  vec2 dp = lv - center;
  float breath = 0.90 + 0.10 * sin(2.0 * theta + rnd.y * TAU);
  float rad = mix(0.11, 0.26, fract(rnd.x * 17.3)) * breath;
  float dist = length(dp * vec2(1.0, 0.88));
  float mask = smoothstep(rad, rad * 0.38, dist);
  vec2 n2d = mat2(C18, -S18, S18, C18) * (dp / max(rad, 0.02)) * mask;
  return vec3(n2d, mask);
}

// Scale 2 & 3: Wind-sheared sliding raindrops + meandering refractive water-film rivulet trails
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
  const float C32 = 0.8480481;
  const float S32 = 0.5299193;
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

  float threshold = mix(0.48, 0.07, clamp(weather, 0.0, 1.0));
  if (cellRand.y < threshold) {
    return vec4(0.0);
  }

  float slipAngle = float(mSlip) * theta + cellRand.x * TAU;
  float dropY = 0.21 * (sin(slipAngle) + 0.30 * sin(2.0 * slipAngle));
  float meander =
    0.056 * sin(q.y * 11.0 + colSeed * TAU) +
    0.024 * sin(q.y * 27.0 - colSeed * 4.3);
  float xCenter = (cellRand.x - 0.5) * 0.40 + meander;

  vec2 deltaP = vec2((localX - xCenter) / cols, (localY - dropY) / rows);
  float dropRad = mix(0.0092, 0.0185, cellRand.y) * (7.4 / cols);

  vec2 teardrop = deltaP;
  teardrop.y *= (deltaP.y < 0.0) ? 0.62 : 1.12;
  float distDrop = length(teardrop);
  float dropMask = smoothstep(dropRad, dropRad * 0.48, distDrop);
  vec2 headNorm = vec2(deltaP.x, -deltaP.y) / max(dropRad, 0.0005);

  float trailAlong = smoothstep(-0.49, dropY, localY);
  float aboveDrop = smoothstep(dropY + dropRad * rows * 0.28, dropY - 0.006, localY) * trailAlong;
  float trailPinch = 0.78 + 0.22 * sin(q.y * 34.0 + cellRand.y * TAU);
  float trailHalfW = dropRad * mix(0.20, 0.68, trailAlong) * trailPinch;
  float wipedTrail = smoothstep(trailHalfW, trailHalfW * 0.10, abs(deltaP.x)) * aboveDrop;
  vec2 rivuletNorm = vec2(deltaP.x / max(trailHalfW, 0.0004), 0.08) * wipedTrail * 0.44;

  float beadFreq = 44.0;
  float beadLocalY = (fract(q.y * beadFreq + colSeed * 7.0) - 0.5) / beadFreq;
  float beadRad = dropRad * 0.34 * sqrt(trailAlong) * smoothstep(0.0, 0.11, dropY - localY);
  vec2 beadDelta = vec2(deltaP.x, beadLocalY);
  float beadMask =
    smoothstep(beadRad, beadRad * 0.30, length(beadDelta)) *
    aboveDrop *
    step(0.0010, beadRad);
  vec2 beadNorm = vec2(beadDelta.x, -beadDelta.y) / max(beadRad, 0.0005);

  float combinedDrop = clamp(dropMask + beadMask * 0.80, 0.0, 1.0);
  vec2 localNorm = mix(rivuletNorm + beadNorm * beadMask * 0.75, headNorm, dropMask);
  vec2 worldNorm2D = mat2(C32, -S32, S32, C32) * localNorm;

  return vec4(worldNorm2D, combinedDrop, clamp(wipedTrail + combinedDrop, 0.0, 1.0));
}

// Soft defocused wet forest & cinematic bokeh exterior (camera focused on rain-covered glass!)
vec3 evalTrainNightLandscape(vec2 pExt, float phase, float theta, float weather, float blurBoost) {
  const vec3 C_SKY_TOP = vec3(0.007, 0.014, 0.015);
  const vec3 C_SKY_HOR = vec3(0.022, 0.038, 0.040);

  float skyT = clamp((pExt.y + 0.26) / 0.68, 0.0, 1.0);
  vec3 col = mix(C_SKY_HOR, C_SKY_TOP, smoothstep(0.0, 1.0, skyT));

  float cloud = noise2DPeriodicX(vec2(pExt.x * 2.4 + phase * 8.0, pExt.y * 3.6 + 2.1), 8.0);
  col += vec3(0.010, 0.018, 0.019) * (cloud - 0.40) * (0.8 + 0.4 * weather);

  float dofSoft = 0.022 + 0.018 * blurBoost;
  float xFar = pExt.x * 2.6 + phase * 4.0;
  float ridgeFar = -0.005 + 0.080 * (noise2DPeriodicX(vec2(xFar, 1.4), 4.0) - 0.5);
  col = mix(
    col,
    vec3(0.010, 0.020, 0.021),
    smoothstep(ridgeFar + dofSoft, ridgeFar - dofSoft, pExt.y) * 0.88
  );

  // Out-of-focus warm 2000K village & wet-highway bokeh discs
  float vilCoord = pExt.x * 12.0 + phase * 8.0;
  float vilCell = floor(vilCoord);
  float vilLocalX = (fract(vilCoord) - 0.5) / 12.0;
  float vilSeed = hash11(mod(vilCell, 8.0) * 19.3 + 2.7);
  if (vilSeed > 0.46) {
    float vy = -0.092 + (vilSeed - 0.46) * 0.095;
    float bokehR = (0.018 + 0.016 * fract(vilSeed * 13.7)) * (1.0 + 0.35 * blurBoost);
    float vd = length(vec2(vilLocalX, pExt.y - vy));
    float disc = smoothstep(bokehR, bokehR * 0.32, vd);
    float softRing = 0.76 + 0.30 * smoothstep(bokehR * 0.48, bokehR * 0.88, vd);
    vec3 bokehTint = mix(vec3(0.96, 0.52, 0.17), vec3(0.84, 0.60, 0.26), fract(vilSeed * 7.1));
    col += bokehTint * disc * softRing * 0.24;
  }

  // Mid defocused dark-emerald wet forest canopy + luminous wetland rain-fog
  float xMid = pExt.x * 6.0 + phase * 16.0;
  float pineCanopy =
    -0.085 +
    0.070 * (noise2DPeriodicX(vec2(xMid * 0.5, 4.3), 8.0) - 0.5) +
    (uQuality > 0.5 ? 0.028 * (noise2DPeriodicX(vec2(xMid * 2.0, 9.1), 32.0) - 0.5) : 0.0);
  float mistD = (pExt.y + 0.11) * 17.857;
  float marshMist = exp(-mistD * mistD) * (0.42 + 0.52 * weather);
  col += vec3(0.016, 0.029, 0.030) * marshMist;
  col = mix(
    col,
    vec3(0.005, 0.013, 0.013),
    smoothstep(pineCanopy + dofSoft * 0.85, pineCanopy - dofSoft * 0.85, pExt.y) * 0.92
  );

  // Near rushing soft-blurred wet broadleaf & pine tree shadows (skipped only on eco)
  if (uQuality > 0.5) {
    float xNear = pExt.x * 9.5 + phase * 24.0;
    float nearTrees = -0.17 + 0.062 * (noise2DPeriodicX(vec2(xNear, 6.7), 24.0) - 0.5);
    float crownSwirl = uQuality > 1.5
      ? 0.038 * max(0.0, sin(xNear * TAU * 0.25 + 1.1)) * smoothstep(0.3, 0.8, noise2DPeriodicX(vec2(xNear * 0.5, 2.3), 12.0))
      : 0.024 * max(0.0, sin(xNear * TAU * 0.25 + 1.1));
    float nearEdge = nearTrees + crownSwirl;
    col = mix(
      col,
      vec3(0.003, 0.008, 0.008),
      smoothstep(nearEdge + dofSoft * 0.95, nearEdge - dofSoft * 0.95, pExt.y) * 0.94
    );
  }

  // Softly defocused passing overhead catenary gantries (K = 6 per 30s)
  float gantryPhase = fract(pExt.x * 0.55 + phase * 6.0);
  float mastDist = abs(gantryPhase - 0.5);
  float mastMask = smoothstep(0.028, 0.011, mastDist) * step(pExt.y, 0.34);
  float crossArm = smoothstep(0.018, 0.005, abs(pExt.y - 0.27)) * smoothstep(0.15, 0.02, mastDist);
  float wire = smoothstep(0.0055, 0.0014, abs(pExt.y - (0.24 + 0.025 * pow(gantryPhase - 0.5, 2.0) * 4.0)));
  col = mix(col, vec3(0.004, 0.007, 0.007), clamp(mastMask * 0.78 + crossArm * 0.68 + wire * 0.32, 0.0, 1.0) * 0.80);

  // Exterior slanting rain-mist sheen
  float extRain = sin((pExt.x * 18.0 + pExt.y * 9.5) + theta * 12.0);
  col += vec3(0.008, 0.014, 0.014) * smoothstep(0.55, 0.98, extRain) * weather * 0.32;

  // Every 15s (2 cycles per 30s): warm 2000K trackside lantern bokeh + wet-glass anamorphic bloom
  float sigCycle = fract(phase * 2.0 + 0.18);
  float sigX = mix(0.68, -0.68, sigCycle);
  vec2 sigPos = vec2(sigX, -0.045);
  float dSig = length(pExt - sigPos);
  const vec3 C_SIGNAL_2000K = vec3(1.0, 0.56, 0.20);
  float sigWindow = smoothstep(0.0, 0.12, sigCycle) * smoothstep(1.0, 0.88, sigCycle);
  float sigBokeh = smoothstep(0.052 + 0.018 * blurBoost, 0.014, dSig) * 0.52;
  float sigHalo = exp(-dSig * 7.0) * 0.24;
  float anamorphic = exp(-abs(pExt.y - sigPos.y) * 38.0) * exp(-abs(pExt.x - sigPos.x) * 3.4) * 0.22;
  col += C_SIGNAL_2000K * (sigBokeh + sigHalo + anamorphic) * sigWindow;

  // Secondary warm station crossing bokeh cluster (1 cycle per 30s)
  float farCycle = fract(phase + 0.62);
  vec2 farBokeh = vec2(mix(0.58, -0.58, farCycle), -0.10);
  float dFar = length(pExt - farBokeh);
  float farR = 0.048 + 0.014 * blurBoost;
  float farDisc =
    smoothstep(farR, farR * 0.30, dFar) *
    (0.75 + 0.30 * smoothstep(farR * 0.50, farR * 0.90, dFar)) *
    smoothstep(0.0, 0.15, farCycle) *
    smoothstep(1.0, 0.85, farCycle);
  col += vec3(0.94, 0.52, 0.18) * farDisc * 0.28;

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

  vec4 r1 = evalSlantedTrainRain(glassP * 1.44, phase, theta, 7.0, 4.2, 6.0, 6.0, 1, 1.9, weather);
  vec4 r2 = uQuality > 0.5
    ? evalSlantedTrainRain(glassP * 1.44 + vec2(0.07, 0.04), phase, theta, 13.0, 6.8, 12.0, 12.0, 2, 5.7, weather)
    : vec4(0.0);

  float edgeDry = smoothstep(1.0, 0.92, rimNorm);
  r1.zw *= edgeDry;
  r2.zw *= edgeDry;

  float slidingDrop = clamp(r1.z + r2.z * (1.0 - r1.z), 0.0, 1.0);
  float wipedWake = clamp(r1.w + r2.w * (1.0 - r1.w), 0.0, 1.0);

  vec3 m1 = evalMicroPinnedBeads(glassP * 1.44, theta, 26.0, 2.3, weather);
  vec3 m2 = uQuality > 1.5 ? evalMicroPinnedBeads(glassP * 1.44 + vec2(0.13, -0.09), theta, 44.0, 8.9, weather) : vec3(0.0);
  float microMask = clamp(m1.z + m2.z * 0.75, 0.0, 1.0) * (1.0 - wipedWake * 0.88) * edgeDry;
  vec2 microNorm = (m1.xy + m2.xy * 0.70) * (1.0 - wipedWake * 0.88) * edgeDry;

  float sillBias = smoothstep(0.08, -0.26, glassP.y);
  float fogNoise = uQuality > 1.5 ? (0.82 + 0.18 * noise2D(glassP * 9.5 + vec2(1.7, 3.1))) : 0.91;
  float breathFog =
    clamp(smoothstep(0.64, 0.98, rimNorm) * 0.78 + sillBias * 0.34, 0.0, 1.0) *
    fogNoise *
    (1.0 - wipedWake * 0.78) *
    (0.32 + 0.44 * weather);

  float totalDrop = clamp(slidingDrop + microMask * 0.62, 0.0, 1.0);
  float totalWet = clamp(wipedWake + microMask * 0.45, 0.0, 1.0);
  vec2 slidingNorm = mix(r2.xy, r1.xy, clamp(r1.w * 1.15, 0.0, 1.0));
  vec2 dropNorm = slidingNorm + microNorm * 0.46;

  vec2 refr = dropNorm * 0.092 * (0.30 + 0.70 * totalDrop);
  vec3 extCol = evalTrainNightLandscape(pRay + refr, phase, theta, weather, breathFog + microMask * 0.25);

  vec3 fogVeilTint = vec3(0.022, 0.035, 0.036) + uLampColor * (0.025 + 0.045 * uLampLevel);
  extCol = mix(extCol, extCol * 0.86 + fogVeilTint, breathFog * 0.46);

  float dnLen = min(length(dropNorm), 1.25);
  float dropRim = (dnLen * dnLen) * (0.35 + 0.65 * totalDrop);
  float warmCatch = clamp(-dropNorm.y * 0.72 + dropNorm.x * 0.45, 0.0, 1.0) * totalDrop;
  extCol += vec3(0.085, 0.132, 0.136) * (dropRim * 0.38 + totalWet * 0.032);
  extCol += uLampColor * warmCatch * (0.065 + 0.145 * uLampLevel);

  float frostBoost = smoothstep(0.75, 1.0, weather) * 0.22;
  vec3 finalCol = applyDualPanePhysicalGlass(extCol, rayDir, glassP, rimNorm, theta, 0.44 + 0.28 * weather + frostBoost);
  if (uDirectOutput > 0.5) {
    finalCol = applyDirectEyeSafeOutput(finalCol, gl_FragCoord.xy);
  }
  gl_FragColor = vec4(max(finalCol, vec3(0.0)), 1.0);
}
`;

// -----------------------------------------------------------------------------
// 3. SPACE PORTAL SHADER (LEO Curved Earth + City Arteries + Aurora Veil + Stars + Solar Wing)
// -----------------------------------------------------------------------------
const SPACE_PORTAL_FRAG = /* glsl */ `
${PORTAL_SHARED_HEADER_GLSL}

vec3 evalOrbitalStars(vec2 pSky, float freq, float theta, float seed) {
  vec2 gv = pSky * freq;
  vec2 id = floor(gv);
  vec2 lv = fract(gv);
  float spawn = hash12(id * 1.37 + vec2(seed * 3.1, 9.2));
  if (spawn < 0.89) return vec3(0.0);

  vec2 rnd = hash22(id + vec2(seed, seed * 1.7));
  vec2 starPos = vec2(0.20 + 0.60 * rnd.x, 0.20 + 0.60 * rnd.y);
  float d = length(lv - starPos) / freq;

  float core = smoothstep(0.0028, 0.0005, d);
  float halo = exp(-d * 440.0) * 0.34;
  int mHarm = 1 + int(mod(floor(rnd.x * 16.0), 4.0));
  float twinkle = 0.74 + 0.26 * cos(float(mHarm) * theta + rnd.y * TAU);

  vec3 warmStar = vec3(0.80, 0.62, 0.42);
  vec3 tealSlateStar = vec3(0.44, 0.58, 0.62);
  vec3 tint = mix(tealSlateStar, warmStar, step(0.42, rnd.y));
  return tint * (core + halo) * twinkle * mix(0.16, 0.38, fract(spawn * 23.7));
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
  vec2 pSky = pRay + vec2(0.004 * cos(theta), 0.005 * sin(theta));

  vec2 earthCenter = vec2(-0.08, -1.50);
  float earthRadius = 1.46;
  float distEarth = length(pSky - earthCenter);
  float alt = distEarth - earthRadius;

  vec3 col = mix(vec3(0.008, 0.015, 0.022), vec3(0.0015, 0.0025, 0.004), smoothstep(-0.02, 0.45, alt));

  float starMask = smoothstep(0.015, 0.09, alt);
  if (starMask > 0.001) {
    vec3 sLayer = evalOrbitalStars(pSky, 26.0, theta, 4.1);
    if (uQuality > 0.5) {
      sLayer += evalOrbitalStars(pSky, 44.0, theta, 13.7) * 0.75;
    }
    col += sLayer * starMask;
  }

  // LEO Earth night hemisphere
  if (alt < 0.04) {
    float diskMask = smoothstep(0.004, -0.005, alt);
    vec2 nDisk = (pSky - earthCenter) / earthRadius;
    float sphereZ = sqrt(max(0.02, 1.0 - dot(nDisk, nDisk)));
    vec2 geoUv = vec2(atan(nDisk.x, sphereZ) * 2.4, asin(clamp(nDisk.y, -1.0, 1.0)) * 2.6);

    const float PER_X = 6.0;
    float lon1 = geoUv.x * 2.2 + phase * PER_X;
    float lat1 = geoUv.y * 2.4;

    vec3 earthCol = vec3(0.006, 0.014, 0.020);
    float landMask = smoothstep(0.43, 0.56, noise2DPeriodicX(vec2(lon1, lat1 + 3.4), PER_X));
    earthCol = mix(earthCol, vec3(0.013, 0.020, 0.025), landMask);

    float cityRegion = noise2DPeriodicX(vec2(lon1 * 1.8, lat1 * 1.8 + 7.1), PER_X * 2.0);
    float fineWebA = abs(fract(lon1 * 18.0 + 0.35 * sin(lat1 * 16.0)) - 0.5);
    float fineWebB = abs(fract(lat1 * 19.0 + 0.35 * cos(lon1 * 15.0)) - 0.5);
    float arteries = smoothstep(0.055, 0.008, min(fineWebA, fineWebB));
    float metroDots = smoothstep(0.68, 0.89, noise2DPeriodicX(vec2(lon1 * 16.0, lat1 * 16.0), PER_X * 16.0));
    float cityGlow = landMask * smoothstep(0.50, 0.78, cityRegion) * (arteries * 0.32 + metroDots * 1.08);
    vec3 warmGold2000K = vec3(0.96, 0.56, 0.20);

    int c1Oct = uQuality < 0.5 ? 1 : (uQuality < 1.5 ? 2 : 4);
    float c1 = fbmPeriodicXQuality(vec2(lon1 + 0.2, lat1), PER_X, theta, c1Oct);
    float cloudCover = smoothstep(0.38, 0.78, c1) * (uQuality < 0.5 ? 0.92 : 0.70);
    if (uQuality > 0.5) {
      int c2Oct = uQuality < 1.5 ? 1 : 4;
      float c2 = fbmPeriodicXQuality(vec2(geoUv.x * 3.1 + phase * (PER_X * 2.0), lat1 * 1.4 + 4.2), PER_X * 2.0, theta, c2Oct);
      cloudCover = clamp(cloudCover + smoothstep(0.45, 0.82, c2) * 0.40, 0.0, 1.0);
    }

    earthCol += warmGold2000K * cityGlow * (1.0 - 0.72 * cloudCover) * (0.30 + 0.42 * weather);
    earthCol += warmGold2000K * smoothstep(0.54, 0.78, cityRegion) * landMask * cloudCover * 0.045 * weather;

    float limbProximity = exp(alt * 16.0);
    vec3 cloudTopTint = mix(vec3(0.018, 0.042, 0.052), vec3(0.32, 0.17, 0.072), limbProximity * 0.65);
    earthCol = mix(earthCol, earthCol + cloudTopTint * 0.34, cloudCover);

    col = mix(col, earthCol, diskMask);
  }

  // Eye-safe LEO airglow + subtle undulating emerald-amber aurora curtain above limb!
  float airglowBand = exp(-abs(alt - 0.008) * 62.0);
  float rayleighSafe = exp(-max(alt + 0.006, 0.0) * 24.0) * smoothstep(-0.05, 0.005, alt);
  float sunGraze = clamp(0.50 + 0.50 * (pSky.x * 1.3), 0.0, 1.0);
  col += vec3(0.048, 0.175, 0.185) * (airglowBand * 0.52 + rayleighSafe * 0.34) * (0.75 + 0.30 * weather);
  col += vec3(0.58, 0.30, 0.11) * exp(-abs(alt - 0.002) * 80.0) * sunGraze * (0.36 + 0.24 * weather);

  // Soft nocturnal green-gold aurora curtain hugging upper left/center atmospheric limb (zero harsh blue!)
  if (alt > 0.005 && alt < 0.16) {
    float aurWave = 0.5 + 0.5 * sin(pSky.x * 10.5 + theta * 2.0 + 1.4 * sin(pSky.x * 4.2 - theta));
    float aurCurtain = pow(aurWave, 2.8) * exp(-pow((alt - 0.055) / 0.036, 2.0));
    float aurXMask = smoothstep(0.45, -0.15, pSky.x);
    vec3 aurCol = mix(vec3(0.07, 0.36, 0.28), vec3(0.54, 0.36, 0.12), smoothstep(0.04, 0.12, alt));
    col += aurCol * aurCurtain * aurXMask * (0.24 + 0.24 * weather);
  }

  // Space-station solar array wing silhouette in upper-right midground parallax (quadrant early-out!)
  if (pSky.x > 0.02 && pSky.y > -0.04) {
    vec2 pWing = glassP * 0.48 + pRay * 0.62 - vec2(0.28, 0.22);
    mat2 wingRot = mat2(0.906, -0.422, 0.422, 0.906);
    vec2 wLocal = wingRot * pWing;
    float mast = smoothstep(0.0055, 0.0018, abs(wLocal.y)) * step(-0.18, wLocal.x) * step(wLocal.x, 0.36);
    float panelA = smoothstep(0.018, 0.022, abs(wLocal.y)) * smoothstep(0.155, 0.148, abs(wLocal.y))
      * smoothstep(-0.065, -0.058, wLocal.x) * smoothstep(0.325, 0.318, wLocal.x);
    if (mast > 0.01 || panelA > 0.01) {
      vec2 cellFreq = vec2(wLocal.x * 26.0, wLocal.y * 18.0);
      float gx = smoothstep(0.08, 0.02, abs(fract(cellFreq.x) - 0.5));
      float gy = smoothstep(0.10, 0.02, abs(fract(cellFreq.y) - 0.5));
      float cellLines = clamp(gx + gy, 0.0, 1.0);
      float limbSheen = smoothstep(0.30, -0.04, wLocal.x) * (0.45 + 0.55 * sunGraze);
      vec3 wingCol = vec3(0.007, 0.011, 0.016) + vec3(0.014, 0.026, 0.032) * (1.0 - cellLines) * limbSheen;
      wingCol += vec3(0.34, 0.19, 0.08) * (0.10 + 0.22 * cellLines) * limbSheen * panelA;
      wingCol += vec3(0.18, 0.12, 0.07) * mast * 0.35;
      col = mix(col, wingCol, clamp(mast + panelA * 0.95, 0.0, 1.0));
    }
  }

  vec3 finalCol = applyDualPanePhysicalGlass(col, rayDir, glassP, rimNorm, theta, 0.38);
  if (uDirectOutput > 0.5) {
    finalCol = applyDirectEyeSafeOutput(finalCol, gl_FragCoord.xy);
  }
  gl_FragColor = vec4(max(finalCol, vec3(0.0)), 1.0);
}
`;

// -----------------------------------------------------------------------------
// 3B. SPACE SKYLIGHT SHADER (Lightweight Deep-Space Starfield + Soft Aurora — ZERO duplicate Earth FBM!)
// -----------------------------------------------------------------------------
const SPACE_SKYLIGHT_FRAG = /* glsl */ `
${PORTAL_SHARED_HEADER_GLSL}

vec3 evalSkylightStars(vec2 pSky, float freq, float theta, float seed) {
  vec2 gv = pSky * freq;
  vec2 id = floor(gv);
  vec2 lv = fract(gv);
  float spawn = hash12(id * 1.43 + vec2(seed * 2.9, 7.1));
  if (spawn < 0.87) return vec3(0.0);

  vec2 rnd = hash22(id + vec2(seed, seed * 1.9));
  vec2 starPos = vec2(0.18 + 0.64 * rnd.x, 0.18 + 0.64 * rnd.y);
  float d = length(lv - starPos) / freq;
  float core = smoothstep(0.0029, 0.0005, d);
  float halo = exp(-d * 420.0) * 0.30;
  int mHarm = 1 + int(mod(floor(rnd.x * 14.0), 4.0));
  float twinkle = 0.72 + 0.28 * cos(float(mHarm) * theta + rnd.y * TAU);
  vec3 tint = mix(vec3(0.46, 0.62, 0.66), vec3(0.84, 0.64, 0.42), step(0.44, rnd.y));
  return tint * (core + halo) * twinkle * mix(0.18, 0.42, fract(spawn * 19.3));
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
  vec2 pSky = pRay + vec2(0.006 * cos(theta), 0.004 * sin(theta));

  vec3 col = mix(vec3(0.003, 0.006, 0.009), vec3(0.001, 0.002, 0.003), clamp((pSky.y + 0.35) / 0.70, 0.0, 1.0));
  col += evalSkylightStars(pSky, 24.0, theta, 3.7);
  if (uQuality > 0.5) {
    col += evalSkylightStars(pSky, 42.0, theta, 11.3) * 0.72;
  }

  // Gentle overhead emerald-amber orbital aurora veil
  float aurWave = 0.5 + 0.5 * sin(pSky.x * 7.5 + theta * 2.0 + 1.2 * sin(pSky.y * 5.0 - theta));
  float aurBand = pow(aurWave, 2.6) * exp(-pow((pSky.y + 0.04) / 0.24, 2.0));
  vec3 aurCol = mix(vec3(0.05, 0.28, 0.24), vec3(0.44, 0.28, 0.11), smoothstep(-0.22, 0.22, pSky.x));
  col += aurCol * aurBand * (0.16 + 0.18 * weather);

  vec3 finalCol = applyDualPanePhysicalGlass(col, rayDir, glassP, rimNorm, theta, 0.28);
  if (uDirectOutput > 0.5) {
    finalCol = applyDirectEyeSafeOutput(finalCol, gl_FragCoord.xy);
  }
  gl_FragColor = vec4(max(finalCol, vec3(0.0)), 1.0);
}
`;

// -----------------------------------------------------------------------------
// 4. TENT PORTAL SHADER (3-Depth Misty Forest Trunks + Diffused Rain Veil + Drip Ripples + 1600K Campfire)
// -----------------------------------------------------------------------------
const TENT_PORTAL_FRAG = /* glsl */ `
${PORTAL_SHARED_HEADER_GLSL}

// O(1) cell-hashed vertical wet forest tree trunks + bark relief + lateral branch stubs
vec2 evalMistyForestTrunks(
  vec2 p,
  float freq,
  float seed,
  float minY,
  float maxY,
  float spawnKeep,
  float clearCenterX
) {
  float gx = p.x * freq;
  float ix = floor(gx);
  float fx = fract(gx) - 0.5;
  vec2 rnd = hash22(vec2(ix + seed * 11.3, seed * 5.7));

  if (rnd.x < spawnKeep) {
    return vec2(0.0);
  }

  float cellWorldX = (ix + 0.5) / freq;
  if (clearCenterX > 0.0 && abs(cellWorldX - 0.11) < clearCenterX) {
    return vec2(0.0);
  }

  float hNorm = clamp((p.y - minY) / max(maxY - minY, 0.05), 0.0, 1.0);
  float lean = (rnd.y - 0.5) * 0.18 * (hNorm - 0.35);
  float barkWarp = uQuality > 1.5 ? (noise2D(vec2(p.y * 14.0 + seed * 3.0, ix * 2.7)) - 0.5) * 0.045 : 0.0;
  float center = (rnd.x - 0.5) * 0.44 + lean + barkWarp;

  float rootFlare = 1.0 + 0.48 * exp(-hNorm * 7.5);
  float halfW = mix(0.055, 0.125, fract(rnd.y * 13.7)) * rootFlare * (1.05 - 0.22 * hNorm);
  float dx = fx - center;

  float trunk =
    smoothstep(halfW, halfW * 0.68, abs(dx)) *
    smoothstep(minY - 0.02, minY + 0.02, p.y) *
    smoothstep(maxY + 0.05, maxY - 0.04, p.y);

  float boughWave = sin(p.y * 38.0 + ix * 4.1);
  float boughSpan = halfW * (1.0 + 1.85 * smoothstep(0.22, 0.85, hNorm) * smoothstep(0.45, 0.96, boughWave));
  float bough =
    smoothstep(boughSpan, boughSpan * 0.45, abs(dx)) *
    smoothstep(0.20, 0.40, hNorm) *
    smoothstep(1.02, 0.78, hNorm) *
    0.72;

  float mask = clamp(max(trunk, bough), 0.0, 1.0);
  float cylSide = clamp(dx / max(halfW, 0.01), -1.0, 1.0);
  return vec2(mask, cylSide);
}

// Multi-speed, multi-thickness slanted forest rain filaments (exact 30.0s integer speedCycles)
float evalFineForestRainLayer(
  vec2 p,
  float phase,
  float cols,
  float speedCycles,
  float slantSin,
  float widthScale,
  float seed
) {
  float slantCos = sqrt(max(0.0, 1.0 - slantSin * slantSin));
  vec2 q = mat2(slantCos, slantSin, -slantSin, slantCos) * p;
  float gx = q.x * cols;
  float ix = floor(gx);
  float fx = fract(gx) - 0.5;
  float colRnd = hash11(ix * 13.37 + seed * 31.1);
  if (colRnd < 0.16) return 0.0;

  float gy = q.y * 4.0 + phase * speedCycles + colRnd * speedCycles;
  float iy = floor(gy);
  float fy = fract(gy);
  float cellRnd = hash12(vec2(ix + seed * 7.0, mod(iy, speedCycles)));
  if (cellRnd < 0.30) return 0.0;

  float xOff = (cellRnd - 0.5) * 0.64;
  float halfThick = mix(0.022, 0.058, fract(cellRnd * 17.3)) * widthScale;
  float thinLine = smoothstep(halfThick, halfThick * 0.16, abs(fx - xOff));
  float streakLen = smoothstep(0.03, 0.24, fy) * smoothstep(0.84, 0.22, fy);
  return thinLine * streakLen * mix(0.40, 1.0, fract(cellRnd * 9.7));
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

  const vec3 C_NIGHT_TOP = vec3(0.006, 0.013, 0.013);
  const vec3 C_MIST_CANOPY = vec3(0.021, 0.039, 0.037);
  float skyGrad = clamp((pRay.y + 0.30) / 0.72, 0.0, 1.0);
  vec3 col = mix(C_MIST_CANOPY, C_NIGHT_TOP, smoothstep(0.0, 1.0, skyGrad));

  // Soft diffused volumetric rain-curtain shafts filtering down through upper forest canopy
  float curtainAxis = pRay.x * 0.97 + pRay.y * 0.22;
  float rainVeil =
    0.5 +
    0.32 * cos(curtainAxis * 11.0 + sin(theta) * 0.9) +
    0.18 * cos(curtainAxis * 21.0 - cos(2.0 * theta) * 0.7 + 1.4);
  float veilMask = smoothstep(-0.22, 0.36, pRay.y) * (0.35 + 0.65 * weather);
  col += vec3(0.012, 0.024, 0.022) * pow(clamp(rainVeil, 0.0, 1.0), 1.8) * veilMask;

  // Depth 1 (Far): Misty mountain ridge + distant vertical silver-fir trunks veiled in fog
  float r1 = 0.085 + 0.065 * (noise2D(vec2(pRay.x * 2.4 + 3.1, 1.4)) - 0.5);
  col = mix(col, vec3(0.012, 0.023, 0.022), smoothstep(r1 + 0.018, r1 - 0.018, pRay.y) * 0.84);

  vec2 farTrunks = evalMistyForestTrunks(pRay, 19.0, 1.7, -0.14, 0.30, 0.32, 0.0);
  if (farTrunks.x > 0.001) {
    vec3 farBark = vec3(0.010, 0.020, 0.019) + vec3(0.006, 0.012, 0.011) * max(0.0, -farTrunks.y);
    col = mix(col, farBark, farTrunks.x * 0.52);
  }

  // Drifting periodic mid-valley rain mist ribbon (quality-scaled FBM octaves: 1 eco / 2 balanced / 4 ultra)
  int fogOct = uQuality < 0.5 ? 1 : (uQuality < 1.5 ? 2 : 4);
  float fogFlow = fbmPeriodicXQuality(vec2(pRay.x * 2.8 + phase * 6.0, pRay.y * 4.5), 6.0, theta, fogOct);
  float fogD = (pRay.y + 0.01) * 12.195;
  float fogBand = exp(-fogD * fogD) * fogFlow;
  col += vec3(0.018, 0.032, 0.030) * fogBand * (0.52 + 0.62 * weather);

  // Depth 2 (Mid): Lush organic forest understory + mid-depth wet tree trunks
  float firTufts =
    0.046 * (noise2D(vec2(pRay.x * 5.2 + 9.2, 5.1)) - 0.5) +
    0.025 * (noise2D(vec2(pRay.x * 19.0 + 3.7, 8.4)) - 0.5) +
    (uQuality > 1.5 ? 0.012 * (noise2D(vec2(pRay.x * 46.0 + 1.3, 4.2)) - 0.5) : 0.0);
  float r2 = 0.002 + firTufts;
  col = mix(col, vec3(0.007, 0.016, 0.014), smoothstep(r2 + 0.008, r2 - 0.008, pRay.y) * 0.92);

  vec2 emberCenter = vec2(0.14, -0.095);
  vec2 pMid = mix(pRay, glassP * 1.12, 0.12);
  vec2 pNear = mix(pRay, glassP * 1.15, 0.25);

  float emberPulse = 0.80 + 0.12 * sin(theta * 2.0 + 0.4) + 0.08 * cos(theta * 5.0);
  vec3 C_EMBER_1600K = vec3(0.84, 0.20, 0.038);
  vec3 C_FLAME_1850K = vec3(1.18, 0.48, 0.105);
  float rockBounce = exp(-length(pNear - (emberCenter + vec2(0.0, 0.032))) * 7.8) * emberPulse;

  vec2 midTrunks = evalMistyForestTrunks(pMid, 10.5, 4.9, -0.18, 0.34, 0.36, 0.13);
  if (midTrunks.x > 0.001) {
    float toFireDir = sign(emberCenter.x - pMid.x);
    float fireRim = clamp(midTrunks.y * toFireDir, 0.0, 1.0) * exp(-length(pMid - emberCenter) * 4.8);
    float wetSkyGlint = (1.0 - abs(midTrunks.y)) * smoothstep(-0.08, 0.26, pMid.y);
    vec3 midBark =
      vec3(0.006, 0.012, 0.011) +
      vec3(0.010, 0.020, 0.018) * wetSkyGlint * 0.55 +
      C_EMBER_1600K * fireRim * emberPulse * 0.26;
    col = mix(col, midBark, midTrunks.x * 0.84);
  }

  // Depth 3 (Near-Flanking): Large wet moss-bark trunks framing left/right forest clearing
  vec2 nearTrunks = evalMistyForestTrunks(pNear, 5.2, 9.3, -0.26, 0.38, 0.40, 0.22);
  if (nearTrunks.x > 0.001) {
    float toFireNear = sign(emberCenter.x - pNear.x);
    float barkFireRim = pow(clamp(nearTrunks.y * toFireNear, 0.0, 1.0), 1.6) * exp(-length(pNear - emberCenter) * 3.8);
    float mossTex = noise2D(pNear * 48.0 + 2.1);
    vec3 nearBark =
      mix(vec3(0.004, 0.007, 0.006), vec3(0.007, 0.016, 0.011), smoothstep(0.45, 0.82, mossTex)) +
      C_EMBER_1600K * barkFireRim * emberPulse * 0.34;
    col = mix(col, nearBark, nearTrunks.x * 0.94);
  }

  // Damp mossy forest floor & periodic eave-drip puddle ripples
  float groundMask = smoothstep(-0.085, -0.155, pNear.y);
  if (groundMask > 0.001) {
    float mossFloor = noise2D(vec2(pNear.x * 24.0, pNear.y * 52.0));
    vec3 floorCol = mix(vec3(0.004, 0.009, 0.008), vec3(0.009, 0.019, 0.014), mossFloor);
    floorCol += C_EMBER_1600K * rockBounce * 0.22;

    float rippleAcc = 0.0;
    if (pNear.x > -0.28 && pNear.x < 0.18) {
      int maxRip = uQuality < 0.5 ? 2 : (uQuality < 1.5 ? 3 : 4);
      for (int r = 0; r < 4; r++) {
        if (r >= maxRip) break;
        float fr = float(r);
        float cyc = 3.0 + mod(fr, 2.0);
        float rt = fract(phase * cyc + hash11(fr * 19.7 + 1.4));
        vec2 rCenter = vec2(-0.18 + fr * 0.075, -0.155 - 0.028 * hash11(fr * 7.3));
        float rd = length((pNear - rCenter) * vec2(1.0, 3.6));
        float maxR = 0.068 * rt;
        float rDiff = (rd - maxR) * 181.818;
        float ring = exp(-rDiff * rDiff) * (1.0 - rt) * smoothstep(0.0, 0.08, rt);
        rippleAcc += ring;
      }
    }
    vec3 rippleTint = vec3(0.055, 0.092, 0.086) + C_EMBER_1600K * rockBounce * 0.45 + uLampColor * uLampLevel * 0.14;
    floorCol += rippleTint * rippleAcc * (0.35 + 0.65 * weather) * 0.65;
    col = mix(col, floorCol, groundMask * 0.90);
  }

  // Sheltered stone hearth & warm 1600K-1850K campfire clearly framed in lower-right opening
  float rockNoise = (noise2D(pNear * 22.0 + 3.1) - 0.5) * 0.018;
  float rockArch = emberCenter.y + 0.125 + rockNoise - 0.82 * pow(max(0.0, abs(pNear.x - emberCenter.x) - 0.035), 1.5);
  float rockMask =
    smoothstep(rockArch + 0.010, rockArch - 0.010, pNear.y) *
    smoothstep(0.27, 0.11, abs(pNear.x - emberCenter.x));

  col += C_EMBER_1600K * rockBounce * 0.18;

  if (rockMask > 0.001) {
    vec3 rockCol = vec3(0.007, 0.008, 0.008) + C_EMBER_1600K * rockBounce * 0.36;
    col = mix(col, rockCol, rockMask * 0.95);
  }

  vec2 relF = pNear - emberCenter;
  vec2 dEmber = relF / vec2(0.095, 0.025);
  float bedDist = length(dEmber);
  if (bedDist < 1.35) {
    int coalOct = uQuality < 1.5 ? 2 : 3;
    float coalNoise = noise2D(pNear * 115.0) * 0.55 + fbmPeriodic3DQuality(pNear * 42.0, theta * 2.0, 0.30, coalOct) * 0.45;
    float bedMask = smoothstep(1.18, 0.22, bedDist);
    float log1 = smoothstep(0.012, 0.004, abs((relF.y - 0.008) - relF.x * 0.24)) * smoothstep(0.088, 0.052, abs(relF.x));
    float log2 = smoothstep(0.011, 0.004, abs((relF.y - 0.005) + relF.x * 0.30)) * smoothstep(0.080, 0.046, abs(relF.x));
    float charMask = clamp(log1 + log2, 0.0, 0.92);

    float hotCracks = smoothstep(0.32, 0.76, coalNoise + 0.26 * (1.0 - bedDist)) * (1.0 - charMask * 0.85);
    vec3 coalCol = mix(vec3(0.012, 0.006, 0.005), C_EMBER_1600K, hotCracks * emberPulse);
    coalCol += C_FLAME_1850K * pow(hotCracks, 2.2) * emberPulse * 0.72;
    col = mix(col, coalCol, bedMask);
  }

  if (relF.y > -0.005 && relF.y < 0.095 && abs(relF.x) < 0.085) {
    float fy = clamp(relF.y / 0.082, 0.0, 1.0);
    float sway1 = 0.012 * sin(theta * 4.0 + fy * 7.5);
    float sway2 = 0.010 * cos(theta * 5.0 + fy * 8.2 + 1.3);
    float f1 = smoothstep(mix(0.026, 0.003, fy), 0.0, abs(relF.x + 0.012 - sway1)) * (1.0 - fy) * smoothstep(0.0, 0.14, fy);
    float f2 = smoothstep(mix(0.020, 0.002, fy), 0.0, abs(relF.x - 0.018 - sway2)) * (1.0 - fy * 1.15) * smoothstep(0.0, 0.16, fy);
    float flameShape = clamp(f1 + f2 * 0.85, 0.0, 1.0);
    vec3 flameTint = mix(C_FLAME_1850K, C_EMBER_1600K, fy * 0.78);
    col += flameTint * flameShape * emberPulse * 0.65;
  }

  // Tight campfire spark bounding-box early-out skips loop on ~92% of tent portal pixels!
  if (abs(relF.x) < 0.095 && relF.y > -0.01 && relF.y < 0.16) {
    int maxSparks = uQuality < 0.5 ? 4 : (uQuality < 1.5 ? 6 : 12);
    for (int i = 0; i < 12; i++) {
      if (i >= maxSparks) break;
      float fi = float(i);
      float cyc = 2.0 + mod(fi, 3.0);
      float t = fract(phase * cyc + hash11(fi * 17.3));
      float fade = smoothstep(0.0, 0.14, t) * smoothstep(0.92, 0.25, t);
      vec2 sp = emberCenter + vec2((hash11(fi * 9.1) - 0.5) * 0.11 + 0.018 * sin(theta * 3.0 + fi), 0.01 + t * 0.13);
      float sd = length(pNear - sp);
      col += C_FLAME_1850K * smoothstep(0.0036, 0.0007, sd) * fade * emberPulse * 0.68;
    }
  }

  // Multi-speed, multi-thickness slanted rain curtains (1 eco / 2 balanced / 3 ultra)
  float rainFar = uQuality > 1.5 ? evalFineForestRainLayer(pRay, phase, 84.0, 18.0, 0.14, 0.85, 1.3) : 0.0;
  float rainMid = uQuality > 0.5 ? evalFineForestRainLayer(pMid + vec2(0.04, 0.02), phase, 48.0, 24.0, 0.17, 1.05, 4.7) : 0.0;
  float rainNear = evalFineForestRainLayer(glassP * 1.15, phase, 24.0, 30.0, 0.20, 1.35, 9.1);
  float rainVis = (rainFar * 0.42 + rainMid * (uQuality > 1.5 ? 0.76 : 0.88) + rainNear * (uQuality > 0.5 ? 1.04 : 1.35)) * (0.28 + 0.72 * weather);
  float fireRainScatter = exp(-length(pNear - (emberCenter + vec2(0.0, 0.05))) * 4.6) * emberPulse;
  vec3 rainBacklight =
    vec3(0.052, 0.086, 0.082) +
    uLampColor * uLampLevel * 0.12 +
    C_EMBER_1600K * fireRainScatter * 0.44;
  col += rainBacklight * rainVis * 0.58;

  // Foreground swaying wet fern fronds & fir needles framing lower-left & sides
  float sway = 0.008 * sin(theta * 2.0 + pNear.y * 4.5);
  float fernSerration = 0.032 * sin(pNear.y * 95.0 + abs(pNear.x) * 35.0);
  float sideFoliage = smoothstep(
    0.29,
    0.45,
    abs(pNear.x + sway) + pNear.y * 0.16 + fernSerration + (noise2D(pNear * 28.0) - 0.5) * 0.07
  );
  vec3 wetFernCol = vec3(0.004, 0.011, 0.009) + C_EMBER_1600K * rockBounce * 0.08;
  col = mix(col, wetFernCol, sideFoliage * 0.74);

  // Overhanging canvas eave silhouette + glistening periodic water beads along drip edge
  float eaveY = uPortalHalfSize.y * 0.74 - 0.032 * cos(glassP.x * 4.2);
  float eaveMask = smoothstep(eaveY - 0.008, eaveY + 0.008, glassP.y);
  col = mix(col, vec3(0.006, 0.009, 0.008), eaveMask * 0.96);

  float beadCell = floor((glassP.x + 0.6) * 20.0);
  float beadLocalX = (fract((glassP.x + 0.6) * 20.0) - 0.5) / 20.0;
  float beadCyc = 2.0 + mod(abs(beadCell), 3.0);
  float beadGrow = fract(phase * beadCyc + hash11(beadCell * 5.7));
  float beadR = 0.0058 * smoothstep(0.0, 0.72, beadGrow) * smoothstep(1.0, 0.86, beadGrow) * (0.4 + 0.6 * weather);
  float beadDropY = eaveY - beadR * 0.85 - smoothstep(0.84, 1.0, beadGrow) * 0.11;
  float dBead = length(vec2(beadLocalX, glassP.y - beadDropY));
  if (dBead < beadR) {
    float bRim = smoothstep(beadR * 0.25, beadR, dBead);
    col += (vec3(0.09, 0.15, 0.14) + C_EMBER_1600K * 0.26 + uLampColor * uLampLevel * 0.32) * (0.40 + 0.60 * bRim);
  }

  // Subtle dark perimeter mosquito-screen weave (only on ultra + outer rim; zero fwidth quad stall on eco/balanced!)
  if (uQuality > 1.5 && rimNorm > 0.62) {
    vec2 meshCoord = glassP * 175.0;
    vec2 meshFw = fwidth(meshCoord);
    float nyquistSafe = 1.0 - smoothstep(0.28, 0.58, max(meshFw.x, meshFw.y));
    if (nyquistSafe > 0.01) {
      vec2 meshGrid = abs(fract(meshCoord) - 0.5);
      float thread = smoothstep(0.43, 0.495, max(meshGrid.x, meshGrid.y));
      float edgeWeight = smoothstep(0.62, 0.96, rimNorm);
      vec3 meshHighlight = vec3(0.014, 0.019, 0.017) + uLampColor * uLampLevel * 0.028;
      col = mix(col, meshHighlight, thread * nyquistSafe * 0.20 * edgeWeight);
    }
  }

  if (uDirectOutput > 0.5) {
    col = applyDirectEyeSafeOutput(col, gl_FragCoord.xy);
  }
  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;

export function createWindowPortalMaterial(
  scene: PortalShaderKind,
  uniforms: PortalShaderUniforms
): THREE.ShaderMaterial {
  const fragMap: Record<PortalShaderKind, string> = {
    abyss: ABYSS_PORTAL_FRAG,
    train: TRAIN_PORTAL_FRAG,
    space: SPACE_PORTAL_FRAG,
    spaceSkylight: SPACE_SKYLIGHT_FRAG,
    tent: TENT_PORTAL_FRAG
  };

  return new THREE.ShaderMaterial({
    vertexShader: PORTAL_VERTEX_SHADER,
    fragmentShader: fragMap[scene],
    uniforms,
    side: THREE.FrontSide,
    depthWrite: true,
    toneMapped: false
  });
}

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
    const gain = (0.95 + 0.45 * w) * pulse;
    target.windowBounceColor.setRGB(0.062 * gain, 0.235 * gain, 0.268 * gain);
    target.windowBounceStrength = gain;
    target.causticStrength = (0.26 + 0.26 * w) * pulse;
  } else if (scene === 'train') {
    const sigCycle = (phase * 2.0 + 0.18) % 1;
    const distCenter = Math.abs(sigCycle - 0.5);
    const sweepEnv = Math.exp(-Math.pow(distCenter / 0.17, 2.0));
    const azimuth = (0.5 - sigCycle) * 1.65;

    const rainBase = 0.78 + 0.35 * w;
    target.windowBounceColor.setRGB(
      0.044 * rainBase + 0.36 * sweepEnv,
      0.066 * rainBase + 0.20 * sweepEnv,
      0.088 * rainBase + 0.075 * sweepEnv
    );
    target.windowBounceStrength = rainBase;
    target.sweepPhase = azimuth;
    target.sweepStrength = sweepEnv * 0.78;
  } else if (scene === 'space') {
    const orbPulse = 0.90 + 0.10 * Math.cos(theta) + 0.10 * lowE;
    const gain = (0.92 + 0.35 * w) * orbPulse;
    target.windowBounceColor.setRGB(0.10 * gain, 0.175 * gain, 0.195 * gain);
    target.windowBounceStrength = gain;
  } else {
    const emberPulse = 0.80 + 0.12 * Math.sin(theta * 2.0 + 0.4) + 0.08 * Math.cos(theta * 5.0);
    const gain = (0.78 + 0.30 * w);
    target.windowBounceColor.setRGB(
      0.055 * gain + 0.12 * emberPulse,
      0.072 * gain + 0.042 * emberPulse,
      0.068 * gain + 0.014 * emberPulse
    );
    target.windowBounceStrength = gain;
    target.emberStrength = emberPulse * (0.85 + 0.20 * w);
  }

  return target;
}
