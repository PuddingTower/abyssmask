/**
 * LowPowerShaderEngine.ts
 * Ultra-Low-Power Single-Pass Pure-Code 2.5D WebGL2 Shader Renderer.
 *
 * - ZERO Three.js scene graph, ZERO 3D geometry/shadow/PBR passes, ZERO offscreen HDR/Bloom FBOs!
 * - Renders directly to canvas in 1 fullscreen triangle draw call at DPR <= 1.0 & 20fps
 *   (10fps in eye-safe dim mode, 0fps in OLED blackout or background tab!).
 * - 4 deeply bespoke 2.5D atmospheric window worlds matching every flagship preset:
 *     0 = abyss: Riveted circular submarine porthole + caustics + bubble streams + jellyfish + iris shutter
 *     1 = train: Matte walnut sleeper carriage window + 32-deg slanted raindrops + wet pines + 2000K lantern sweep
 *     2 = space: Chamfered octagonal orbital viewport + curved LEO Earth + 2000K city grid + aurora + solar wing
 *     3 = tent:  A-frame waxed-canvas doorway + warm 1600K campfire SSS + fine falling forest rain + embers
 */

import {
  DEFAULT_ROOM_PROPS,
  normalizeSceneId,
  type CameraPresetId,
  type CameraPresetMeta,
  type GpuQualityTier,
  type GpuTelemetrySnapshot,
  type PodSceneId,
  type ProjectedHotspotPin,
  type RoomPropsState,
  type RoomSwitchKey,
  type SceneId,
  type SleepVisualCompilerLog,
  type SleepVisualDebugBridge,
  type VisualControlState,
  type VisualEngineApi
} from '../types';
import { COMMON_GLSL } from './shaders/common.glsl';

const VERT_SRC = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  // Single full-screen triangle (no vertex buffer needed!)
  vec2 pos = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = pos;
  gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform vec2 uResolution;
uniform float uTime;
uniform float uLoopDuration;
uniform int uSceneIndex;      // 0=abyss, 1=train, 2=space, 3=tent
uniform float uDimming;       // 1.0 vivid, 0.06 dim, 0.0 blackout
uniform float uLampLevel;     // 0..1 warm interior accent
uniform float uCurtainClose;  // 0..1 blackout shutter/blind/flap
uniform float uWeather;       // 0..1 weather/atmosphere intensity
uniform float uLowEnergy;     // 0..1 audio low-band reactivity
uniform float uMidEnergy;     // 0..1 audio mid-band reactivity
uniform float uFootstepPulse; // 0..1 shield ripple pulse

${COMMON_GLSL}

float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

float sdOctagon(vec2 p, vec2 b, float chamfer) {
  vec2 q = abs(p);
  float dBox = max(q.x - b.x, q.y - b.y);
  float dDiag = (q.x + q.y - (b.x + b.y - chamfer)) * 0.70710678;
  return max(dBox, dDiag);
}

vec3 toneMapAgXNight(vec3 c) {
  c = max(c, vec3(0.0));
  float safeB = min(c.g * 1.06 + 0.012, max(c.r * 0.88, c.g * 1.02) + 0.014);
  c.b = min(c.b, safeB);
  float nightWarm = 1.0 - 0.58 * (1.0 - smoothstep(0.06, 0.35, uDimming));
  c.b *= nightWarm;
  vec3 v = pow(c * 1.06, vec3(1.08));
  vec3 mapped = (v * (1.22 * v + 0.018)) / (v * (1.10 * v + 0.62) + 0.042);
  vec3 lin = clamp(mapped, 0.0, 1.0);
  vec3 lo = lin * 12.92;
  vec3 hi = 1.055 * pow(lin, vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), lin));
}

// ---------- SCENE 0: ABYSS (Deep-Sea Pressure Porthole) ----------
vec3 renderAbyss25D(vec2 p, float phase, float theta) {
  vec2 winCenter = vec2(0.07, 0.03);
  vec2 q = p - winCenter;
  float r = length(q);
  float rad = 0.39;

  // Interior brushed dark-titanium bulkhead + subtle concentric pressure ribs + left warm 1950K lamp pool
  float rib = 0.5 + 0.5 * cos(r * 28.0);
  vec3 interior = vec3(0.008, 0.015, 0.019) + vec3(0.006, 0.012, 0.014) * rib * smoothstep(rad, rad + 0.45, r);
  vec2 lampPos = vec2(-0.56, 0.14);
  float lampGlow = exp(-length(p - lampPos) * 3.4) * uLampLevel;
  interior += vec3(0.95, 0.48, 0.16) * lampGlow * 0.42;
  // Subtle ambient sea bounce onto interior bulkhead
  float openGain = 1.0 - 0.90 * uCurtainClose;
  interior += vec3(0.035, 0.14, 0.16) * exp(-max(0.0, r - rad) * 4.5) * openGain * (0.7 + 0.3 * uWeather);

  // Beveled titanium porthole flange + 12 brass bolts
  float flangeMask = smoothstep(rad + 0.095, rad + 0.078, r) * smoothstep(rad - 0.008, rad + 0.010, r);
  if (flangeMask > 0.001) {
    float bevel = 0.55 + 0.45 * cos((r - rad - 0.042) * 52.0);
    vec3 flangeCol = vec3(0.028, 0.044, 0.052) * bevel + vec3(0.32, 0.17, 0.06) * lampGlow * 0.45;
    float ang = atan(q.y, q.x);
    float boltCell = fract((ang / TAU + 0.5) * 12.0) - 0.5;
    float dBolt = length(vec2(boltCell * 0.24, r - (rad + 0.048)));
    float boltMask = smoothstep(0.015, 0.009, dBolt);
    flangeCol = mix(flangeCol, vec3(0.26, 0.18, 0.08) * (0.7 + 0.7 * lampGlow), boltMask);
    interior = mix(interior, flangeCol, flangeMask);
  }

  if (r > rad + 0.005) return interior;

  // Deep ocean viewport interior
  vec2 pSea = q / rad * 0.52 + vec2(cos(theta) * 0.01, sin(theta) * 0.012);
  float yGrad = clamp((pSea.y + 0.46) / 0.92, 0.0, 1.0);
  vec3 sea = mix(vec3(0.006, 0.030, 0.040), vec3(0.054, 0.215, 0.248), smoothstep(0.0, 1.0, yGrad));

  // Basalt trench silhouette
  float ridge = -0.18 + 0.20 * pow(abs(pSea.x) * 1.9, 1.45) + 0.05 * (noise2D(vec2(pSea.x * 5.0 + 9.2, 3.1)) - 0.5);
  float ridgeMask = smoothstep(ridge + 0.014, ridge - 0.014, pSea.y);

  // Coprime m=2,3,5 caustics
  vec2 cu = vec2(pSea.x * 1.1, pSea.y * 1.5) + vec2(cos(theta), sin(theta)) * 0.08;
  float w2 = sin(dot(cu, vec2(10.2, 4.0)) + 2.0 * theta);
  float w3 = sin(dot(cu, vec2(-8.0, 8.2)) - 3.0 * theta);
  float w5 = sin(dot(cu, vec2(3.5, -11.2)) + 5.0 * theta);
  float caust = pow(clamp((1.0 - abs(0.5 * (w2 + w3))) * (1.0 - abs(0.5 * (w3 + w5))), 0.0, 1.0), 2.1);
  sea += vec3(0.095, 0.34, 0.37) * caust * smoothstep(-0.34, 0.42, pSea.y) * (0.24 + 0.20 * uWeather + 0.08 * uLowEnergy);

  // Drifting bioluminescent jellyfish
  vec2 jc = vec2(0.24 * sin(theta - 0.6), 0.03 + 0.07 * sin(2.0 * theta));
  vec2 jd = pSea - jc;
  float bell = smoothstep(1.0, 0.4, length(vec2(jd.x / 0.068, (jd.y - 0.01) / 0.044))) * smoothstep(-0.2, 0.15, jd.y);
  sea += vec3(0.14, 0.52, 0.54) * bell * 0.34;

  sea = mix(sea, vec3(0.005, 0.019, 0.024), ridgeMask * 0.88);

  // Twin rising cold-seep bubble columns (10 bubbles)
  for (int i = 0; i < 10; i++) {
    float fi = float(i);
    float side = (i < 5) ? -0.18 : 0.20;
    float t = fract(phase * float(3 + (i % 2)) + hash11(fi * 13.7));
    float fade = smoothstep(0.0, 0.14, t) * smoothstep(1.0, 0.86, t);
    vec2 bp = vec2(side + 0.02 * sin(t * TAU * 3.0 + fi), mix(-0.42, 0.42, t));
    float br = mix(0.008, 0.021, hash11(fi * 29.1));
    float d = length(pSea - bp);
    if (d < br * 1.3) {
      float rim = smoothstep(br * 0.45, br * 0.96, d) * smoothstep(br * 1.15, br * 0.88, d);
      sea += vec3(0.24, 0.64, 0.68) * rim * fade * (0.55 + 0.45 * uWeather);
    }
  }

  // Armored iris blackout shutter
  float irisRadius = rad * (1.0 - 0.98 * uCurtainClose);
  float shutter = smoothstep(irisRadius - 0.010, irisRadius + 0.010, r);
  sea = mix(sea, vec3(0.014, 0.022, 0.027), shutter * step(0.01, uCurtainClose));

  float edge = smoothstep(rad + 0.005, rad - 0.006, r);
  return mix(interior, sea, edge);
}

// ---------- SCENE 1: TRAIN (Rainy Sleeper Carriage Window · Multi-Scale Beads & Bokeh) ----------
vec4 evalTrainDropLayer25D(vec2 rq, float phase, float theta, float cols, float rows, float kScroll, int mSlip, float seed) {
  float gx = rq.x * cols;
  float ix = floor(gx);
  float fx = fract(gx) - 0.5;
  float colSeed = hash11(ix * 17.1 + seed * 3.4);
  float gy = rq.y * rows - kScroll * phase + colSeed * kScroll;
  float iy = floor(gy);
  float fy = fract(gy) - 0.5;
  vec2 cr = hash22(vec2(ix + seed * 11.0, mod(iy, kScroll)));
  if (cr.y <= mix(0.50, 0.10, uWeather)) {
    return vec4(0.0);
  }
  float slip = float(mSlip) * theta + cr.x * TAU;
  float dropY = 0.16 * (sin(slip) + 0.28 * sin(2.0 * slip));
  float meander = 0.052 * sin(rq.y * 12.0 + colSeed * TAU);
  float xOff = (cr.x - 0.5) * 0.40 + meander;
  vec2 dp = vec2((fx - xOff) / cols, (fy - dropY) / rows);
  vec2 td = vec2(dp.x, dp.y * (dp.y < 0.0 ? 0.63 : 1.10));
  float dr = mix(0.0060, 0.0125, cr.y) * (14.0 / cols);
  float drop = smoothstep(dr, dr * 0.46, length(td));
  float along = smoothstep(-0.48, dropY, fy) * smoothstep(dropY + 0.02, dropY - 0.01, fy);
  float tw = dr * mix(0.22, 0.64, along);
  float trail = smoothstep(tw, tw * 0.10, abs(dp.x)) * along;
  vec2 norm = mix(vec2(dp.x / max(tw, 0.0005), 0.06) * trail * 0.42, dp / max(dr, 0.0008), drop);
  return vec4(norm, drop, clamp(trail + drop, 0.0, 1.0));
}

vec3 renderTrain25D(vec2 p, float phase, float theta) {
  vec2 winC = vec2(0.06, 0.05);
  vec2 winHalf = vec2(0.42, 0.27);
  vec2 q = p - winC;
  float dWin = sdRoundBox(q, winHalf, 0.045);

  float woodGrain = 0.5 + 0.5 * sin(p.x * 95.0 + 1.4 * noise2D(vec2(p.x * 6.0, p.y * 2.5)));
  vec3 wall = mix(vec3(0.028, 0.016, 0.010), vec3(0.058, 0.034, 0.021), woodGrain);
  float lampGlow = exp(-length(p - vec2(-0.54, 0.16)) * 2.9) * uLampLevel;
  wall += vec3(1.0, 0.55, 0.20) * lampGlow * 0.48;

  float sigCycle = fract(phase * 2.0 + 0.18);
  float sweepEnv = exp(-pow((sigCycle - 0.5) / 0.17, 2.0)) * (1.0 - 0.92 * uCurtainClose);
  float sweepBeam = exp(-abs(p.x - (0.5 - sigCycle) * 1.4) * 2.6) * smoothstep(-0.2, 0.45, p.y);
  wall += vec3(0.95, 0.52, 0.18) * sweepEnv * sweepBeam * 0.26;

  float trimMask = smoothstep(0.042, 0.032, dWin) * smoothstep(-0.004, 0.006, dWin);
  wall = mix(wall, wall * 1.35 + vec3(0.03, 0.018, 0.010), trimMask);

  if (dWin > 0.005) return wall;

  // 3-scale rain on glass: hero sliding drops + medium meandering rivulets + pinned micro-beads
  const float C32 = 0.8480481;
  const float S32 = 0.5299193;
  vec2 rq = mat2(C32, S32, -S32, C32) * vec2(q.x, -q.y);

  vec4 rA = evalTrainDropLayer25D(rq, phase, theta, 11.0, 6.0, 6.0, 1, 1.3);
  vec4 rB = evalTrainDropLayer25D(rq + vec2(0.05, 0.03), phase, theta, 20.0, 10.0, 12.0, 2, 4.7);
  float wake = clamp(rA.w + rB.w * (1.0 - rA.w), 0.0, 1.0);

  vec2 mg = q * 54.0;
  vec2 mid = floor(mg);
  vec2 mlv = fract(mg) - 0.5;
  vec2 mrnd = hash22(mid + 3.9);
  float mRad = mix(0.11, 0.25, mrnd.y) * (0.90 + 0.10 * sin(2.0 * theta + mrnd.x * TAU));
  vec2 mdp = mlv - (mrnd - 0.5) * 0.50;
  float microDrop =
    step(mix(0.60, 0.18, uWeather), mrnd.x) *
    smoothstep(mRad, mRad * 0.36, length(mdp)) *
    (1.0 - wake * 0.86);

  float drop = clamp(rA.z + rB.z * (1.0 - rA.z) + microDrop * 0.58, 0.0, 1.0);
  vec2 slideNorm = mat2(C32, -S32, S32, C32) * mix(rB.xy, rA.xy, clamp(rA.w * 1.15, 0.0, 1.0));
  vec2 dNorm = slideNorm + (mdp / max(mRad, 0.02)) * microDrop * 0.42;

  vec2 rimBox = abs(q) / winHalf;
  float rimNorm = clamp(max(rimBox.x, rimBox.y), 0.0, 1.0);
  float breathFog =
    clamp(smoothstep(0.66, 0.98, rimNorm) * 0.75 + smoothstep(0.02, -0.24, q.y) * 0.35, 0.0, 1.0) *
    (1.0 - wake * 0.78) *
    (0.30 + 0.42 * uWeather);

  vec2 pExt = q + dNorm * (0.026 + 0.048 * drop);
  float skyT = clamp((pExt.y + 0.25) / 0.55, 0.0, 1.0);
  vec3 ext = mix(vec3(0.022, 0.038, 0.040), vec3(0.007, 0.014, 0.015), skyT);

  float vx = pExt.x * 14.0 + phase * 8.0;
  float vId = floor(vx);
  float vFx = (fract(vx) - 0.5) / 14.0;
  float vSeed = hash11(mod(vId, 8.0) * 17.3 + 2.1);
  if (vSeed > 0.48) {
    float vy = -0.075 + (vSeed - 0.48) * 0.08;
    float vr = 0.020 + 0.012 * breathFog;
    float vd = length(vec2(vFx, pExt.y - vy));
    ext += vec3(0.95, 0.52, 0.17) * smoothstep(vr, vr * 0.32, vd) * 0.24;
  }

  float dof = 0.018 + 0.014 * breathFog;
  float mist = exp(-pow((pExt.y + 0.09) / 0.052, 2.0)) * (0.40 + 0.50 * uWeather);
  ext += vec3(0.015, 0.028, 0.029) * mist;
  float pine = -0.065 + 0.062 * (noise2DPeriodicX(vec2(pExt.x * 5.0 + phase * 16.0, 3.3), 16.0) - 0.5);
  ext = mix(ext, vec3(0.004, 0.011, 0.011), smoothstep(pine + dof, pine - dof, pExt.y) * 0.93);

  float sigX = mix(0.58, -0.58, sigCycle);
  float dSig = length(pExt - vec2(sigX, -0.03));
  float sigWin = smoothstep(0.0, 0.12, sigCycle) * smoothstep(1.0, 0.88, sigCycle);
  float sigBokeh = smoothstep(0.050 + 0.015 * breathFog, 0.014, dSig) * 0.52 + exp(-dSig * 6.8) * 0.22;
  ext += vec3(1.0, 0.56, 0.20) * sigBokeh * sigWin;

  ext = mix(ext, ext * 0.86 + vec3(0.022, 0.034, 0.035) + vec3(1.0, 0.56, 0.20) * uLampLevel * 0.035, breathFog * 0.45);
  float dropRim = pow(clamp(length(dNorm), 0.0, 1.20), 2.2) * (0.35 + 0.65 * drop);
  float warmSpec = clamp(-dNorm.y * 0.7 + dNorm.x * 0.4, 0.0, 1.0) * drop;
  ext += vec3(0.085, 0.130, 0.134) * (dropRim * 0.34 + wake * 0.04);
  ext += vec3(1.0, 0.56, 0.20) * warmSpec * (0.06 + 0.14 * uLampLevel + 0.22 * sweepEnv);

  float blindEdge = winHalf.y - (winHalf.y * 2.02) * uCurtainClose;
  float blindMask = smoothstep(blindEdge - 0.008, blindEdge + 0.008, q.y) * step(0.01, uCurtainClose);
  float pleat = 0.82 + 0.18 * cos(q.y * 140.0);
  ext = mix(ext, vec3(0.036, 0.026, 0.030) * pleat * (0.6 + 0.8 * lampGlow), blindMask);

  float winMask = smoothstep(0.005, -0.005, dWin);
  return mix(wall, ext, winMask);
}

// ---------- SCENE 2: SPACE (LEO Octagonal Orbital Viewport) ----------
vec3 renderSpace25D(vec2 p, float phase, float theta) {
  vec2 winC = vec2(0.05, 0.05);
  vec2 winHalf = vec2(0.44, 0.29);
  vec2 q = p - winC;
  float dOct = sdOctagon(q, winHalf, 0.14);

  // Dark matte titanium cabin + fine razor-thin 1900K amber fiber-optic bezel accent
  vec3 wall = vec3(0.011, 0.015, 0.020);
  float lampGlow = exp(-length(p - vec2(-0.52, -0.10)) * 3.0) * uLampLevel;
  wall += vec3(0.95, 0.48, 0.16) * lampGlow * 0.30;
  float bezelMask = smoothstep(0.048, 0.040, dOct) * smoothstep(-0.003, 0.005, dOct);
  wall = mix(wall, vec3(0.024, 0.031, 0.038), bezelMask);
  float fiberTrim = smoothstep(0.0045, 0.0012, abs(dOct - 0.044)) * (0.25 + 0.75 * uLampLevel);
  wall += vec3(0.92, 0.46, 0.14) * fiberTrim * 0.42;

  if (dOct > 0.005) return wall;

  vec2 pSky = q * 1.15 + vec2(0.004 * cos(theta), 0.005 * sin(theta));
  vec2 eCenter = vec2(-0.08, -1.42);
  float eRad = 1.38;
  float alt = length(pSky - eCenter) - eRad;

  vec3 col = mix(vec3(0.007, 0.014, 0.020), vec3(0.001, 0.002, 0.003), smoothstep(-0.02, 0.42, alt));

  // Twinkling stars
  if (alt > 0.02) {
    vec2 gv = pSky * 32.0;
    vec2 id = floor(gv);
    vec2 lv = fract(gv);
    float sp = hash12(id * 1.37 + 4.1);
    if (sp > 0.88) {
      vec2 rnd = hash22(id + 2.3);
      float d = length(lv - (0.2 + 0.6 * rnd)) / 32.0;
      float tw = 0.72 + 0.28 * cos(float(1 + int(mod(rnd.x * 12.0, 4.0))) * theta + rnd.y * TAU);
      col += mix(vec3(0.45, 0.60, 0.64), vec3(0.84, 0.64, 0.42), step(0.45, rnd.y))
        * smoothstep(0.0028, 0.0005, d) * tw * 0.45;
    }
  }

  // Spherical LEO Earth disk + delicate high-res 2000K city-light veins + streaming clouds
  if (alt < 0.03) {
    float disk = smoothstep(0.004, -0.004, alt);
    vec2 nD = (pSky - eCenter) / eRad;
    float sphereZ = sqrt(max(0.02, 1.0 - dot(nD, nD)));
    vec2 geoUv = vec2(atan(nD.x, sphereZ) * 2.4, asin(clamp(nD.y, -1.0, 1.0)) * 2.6);
    const float PER_X = 6.0;
    float lon = geoUv.x * 2.2 + phase * PER_X;
    float lat = geoUv.y * 2.4;
    float land = smoothstep(0.44, 0.56, noise2DPeriodicX(vec2(lon, lat + 3.4), PER_X));
    float cityReg = noise2DPeriodicX(vec2(lon * 1.8, lat * 1.8 + 7.1), PER_X * 2.0);
    float webA = abs(fract(lon * 18.0 + 0.35 * sin(lat * 16.0)) - 0.5);
    float webB = abs(fract(lat * 19.0 + 0.35 * cos(lon * 15.0)) - 0.5);
    float arteries = smoothstep(0.045, 0.007, min(webA, webB));
    float dots = smoothstep(0.72, 0.91, noise2DPeriodicX(vec2(lon * 18.0, lat * 18.0), PER_X * 18.0));
    float cities = land * smoothstep(0.52, 0.78, cityReg) * (arteries * 0.30 + dots * 0.95);
    float clouds = smoothstep(0.40, 0.78, fbmPeriodicX(vec2(lon + 0.3, lat), PER_X, theta));
    vec3 eCol = mix(vec3(0.006, 0.014, 0.020), vec3(0.013, 0.020, 0.026), land);
    eCol += vec3(0.95, 0.55, 0.19) * cities * (1.0 - 0.72 * clouds) * (0.34 + 0.42 * uWeather);
    eCol += vec3(0.035, 0.075, 0.088) * clouds * 0.32;
    col = mix(col, eCol, disk);
  }

  // Airglow + emerald-amber aurora veil
  col += vec3(0.05, 0.18, 0.19) * exp(-abs(alt - 0.008) * 60.0) * (0.75 + 0.3 * uWeather);
  col += vec3(0.56, 0.29, 0.11) * exp(-abs(alt - 0.002) * 80.0) * clamp(0.5 + pSky.x * 1.4, 0.0, 1.0) * 0.45;
  if (alt > 0.005 && alt < 0.15) {
    float aw = pow(0.5 + 0.5 * sin(pSky.x * 10.0 + theta * 2.0), 2.6);
    float ac = aw * exp(-pow((alt - 0.055) / 0.036, 2.0)) * smoothstep(0.45, -0.15, pSky.x);
    col += mix(vec3(0.07, 0.36, 0.28), vec3(0.54, 0.36, 0.12), smoothstep(0.04, 0.12, alt)) * ac * 0.32;
  }

  // Opposing motorized honeycomb blackout shutters
  float shutLim = winHalf.y * (1.0 - uCurtainClose);
  float shutMask = smoothstep(shutLim - 0.008, shutLim + 0.008, abs(q.y)) * step(0.01, uCurtainClose);
  col = mix(col, vec3(0.015, 0.019, 0.024), shutMask);

  float winMask = smoothstep(0.005, -0.005, dOct);
  return mix(wall, col, winMask);
}

// ---------- SCENE 3: TENT (A-Frame Forest Tent · 3-Depth Misty Trunks + Rain Veil + Campfire) ----------
vec2 evalTentTrunk25D(vec2 q, float freq, float seed, float minY, float maxY, float keep, float clearX) {
  float gx = q.x * freq;
  float ix = floor(gx);
  float fx = fract(gx) - 0.5;
  vec2 rnd = hash22(vec2(ix + seed * 9.7, seed * 4.3));
  if (rnd.x < keep) return vec2(0.0);
  float wx = (ix + 0.5) / freq;
  if (clearX > 0.0 && abs(wx - 0.09) < clearX) return vec2(0.0);
  float h = clamp((q.y - minY) / max(maxY - minY, 0.05), 0.0, 1.0);
  float center = (rnd.x - 0.5) * 0.42 + (rnd.y - 0.5) * 0.16 * (h - 0.35);
  float hw = mix(0.055, 0.12, fract(rnd.y * 11.3)) * (1.0 + 0.42 * exp(-h * 7.0)) * (1.04 - 0.20 * h);
  float dx = fx - center;
  float m =
    smoothstep(hw, hw * 0.65, abs(dx)) *
    smoothstep(minY - 0.02, minY + 0.02, q.y) *
    smoothstep(maxY + 0.04, maxY - 0.03, q.y);
  return vec2(m, clamp(dx / max(hw, 0.01), -1.0, 1.0));
}

float evalTentRain25D(vec2 q, float phase, float cols, float cyc, float slantS, float wScale, float seed) {
  float slantC = sqrt(max(0.0, 1.0 - slantS * slantS));
  vec2 rq = mat2(slantC, slantS, -slantS, slantC) * q;
  float rCol = floor(rq.x * cols);
  float rFx = fract(rq.x * cols) - 0.5;
  float rSeed = hash11(rCol * 13.7 + seed * 7.1);
  if (rSeed < 0.20) return 0.0;
  float rGy = rq.y * 4.4 + phase * cyc + rSeed * cyc;
  float rIy = floor(rGy);
  float rFy = fract(rGy);
  float cRnd = hash12(vec2(rCol + seed * 5.0, mod(rIy, cyc)));
  if (cRnd < 0.32) return 0.0;
  float hw = mix(0.024, 0.056, fract(cRnd * 13.1)) * wScale;
  return smoothstep(hw, hw * 0.18, abs(rFx - (cRnd - 0.5) * 0.60)) *
    smoothstep(0.04, 0.24, rFy) *
    smoothstep(0.82, 0.24, rFy);
}

vec3 renderTent25D(vec2 p, float phase, float theta) {
  vec2 winC = vec2(0.04, 0.03);
  vec2 winHalf = vec2(0.36, 0.28);
  vec2 q = p - winC;
  float dDoor = sdOctagon(q, winHalf, 0.12);

  float weave = 0.94 + 0.06 * sin(p.x * 260.0) * sin(p.y * 260.0);
  vec3 canvas = vec3(0.016, 0.022, 0.014) * weave;
  float lanternGlow = exp(-length(p - vec2(-0.44, -0.12)) * 2.8) * uLampLevel;
  float emberPulse = 0.80 + 0.12 * sin(theta * 2.0 + 0.4) + 0.08 * cos(theta * 5.0);
  float emberSss = exp(-length(p - vec2(0.46, -0.14)) * 2.4) * emberPulse;
  canvas += vec3(0.95, 0.46, 0.14) * lanternGlow * 0.46;
  canvas += vec3(0.84, 0.22, 0.045) * emberSss * 0.32;

  float poleL = smoothstep(0.022, 0.012, abs((p.x + 0.04) * 0.72 + (p.y - 0.48) * 0.69));
  float poleR = smoothstep(0.022, 0.012, abs((p.x - 0.04) * 0.72 - (p.y - 0.48) * 0.69));
  canvas = mix(canvas, vec3(0.022, 0.014, 0.009) * (0.6 + 0.8 * lanternGlow), clamp(poleL + poleR, 0.0, 1.0));

  if (dDoor > 0.005) return canvas;

  vec3 ext = mix(vec3(0.021, 0.038, 0.036), vec3(0.006, 0.013, 0.013), clamp((q.y + 0.28) / 0.56, 0.0, 1.0));
  float veil = 0.5 + 0.5 * cos((q.x * 0.96 + q.y * 0.22) * 13.0 + sin(theta));
  ext += vec3(0.011, 0.022, 0.020) * veil * veil * smoothstep(-0.20, 0.28, q.y) * (0.35 + 0.65 * uWeather);

  float fRidge1 = 0.065 + 0.052 * (noise2D(vec2(q.x * 4.2 + 2.1, 1.8)) - 0.5);
  ext = mix(ext, vec3(0.011, 0.022, 0.020), smoothstep(fRidge1 + 0.014, fRidge1 - 0.014, q.y) * 0.85);
  vec2 trFar = evalTentTrunk25D(q, 21.0, 1.4, -0.14, 0.28, 0.34, 0.0);
  ext = mix(ext, vec3(0.010, 0.020, 0.019), trFar.x * 0.50);

  float mistBand = exp(-pow((q.y + 0.01) / 0.075, 2.0)) * noise2DPeriodicX(vec2(q.x * 3.2 + phase * 6.0, q.y * 5.0), 6.0);
  ext += vec3(0.017, 0.031, 0.029) * mistBand * (0.50 + 0.60 * uWeather);

  float fRidge2 = -0.02 + 0.046 * (noise2D(vec2(q.x * 6.5 + 8.7, 4.1)) - 0.5)
    + 0.024 * (noise2D(vec2(q.x * 24.0, 9.3)) - 0.5);
  ext = mix(ext, vec3(0.006, 0.014, 0.012), smoothstep(fRidge2 + 0.008, fRidge2 - 0.008, q.y) * 0.92);

  vec2 ec = vec2(0.11, -0.10);
  vec2 rf = q - ec;
  float fGlow = exp(-length(rf) * 6.2) * emberPulse;

  vec2 trMid = evalTentTrunk25D(q, 11.5, 4.8, -0.18, 0.30, 0.36, 0.12);
  if (trMid.x > 0.001) {
    float rimM = clamp(trMid.y * sign(ec.x - q.x), 0.0, 1.0) * fGlow;
    ext = mix(ext, vec3(0.006, 0.012, 0.011) + vec3(0.84, 0.20, 0.04) * rimM * 0.55, trMid.x * 0.84);
  }
  vec2 trNear = evalTentTrunk25D(q, 5.6, 8.9, -0.26, 0.32, 0.40, 0.19);
  if (trNear.x > 0.001) {
    float rimN = clamp(trNear.y * sign(ec.x - q.x), 0.0, 1.0) * fGlow;
    ext = mix(ext, vec3(0.004, 0.008, 0.007) + vec3(0.88, 0.22, 0.045) * rimN * 0.72, trNear.x * 0.94);
  }

  if (q.y < -0.09) {
    float rip = 0.0;
    for (int r = 0; r < 3; r++) {
      float fr = float(r);
      float rt = fract(phase * (3.0 + mod(fr, 2.0)) + hash11(fr * 13.7));
      vec2 rc = vec2(-0.15 + fr * 0.075, -0.155 - 0.02 * fr);
      float rd = length((q - rc) * vec2(1.0, 3.5));
      rip += exp(-pow((rd - 0.058 * rt) / 0.005, 2.0)) * (1.0 - rt);
    }
    ext += (vec3(0.05, 0.085, 0.08) + vec3(0.85, 0.22, 0.045) * fGlow) * rip * (0.35 + 0.65 * uWeather) * 0.48;
  }

  ext += vec3(0.90, 0.24, 0.045) * fGlow * 0.48;
  float coals = smoothstep(1.1, 0.2, length(rf / vec2(0.088, 0.025)));
  ext = mix(ext, vec3(0.98, 0.36, 0.08) * (0.6 + 0.5 * noise2D(q * 95.0)) * emberPulse, coals);
  if (rf.y > 0.0 && rf.y < 0.09 && abs(rf.x) < 0.065) {
    float fy = rf.y / 0.09;
    float f = smoothstep(mix(0.024, 0.003, fy), 0.0, abs(rf.x - 0.01 * sin(theta * 4.0 + fy * 7.0))) * (1.0 - fy);
    ext += vec3(1.22, 0.50, 0.11) * f * emberPulse * 0.78;
  }
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    float t = fract(phase * (2.0 + mod(fi, 2.0)) + hash11(fi * 17.3));
    vec2 sp = ec + vec2((hash11(fi * 9.1) - 0.5) * 0.09 + 0.015 * sin(theta * 3.0 + fi), 0.01 + t * 0.12);
    ext += vec3(1.15, 0.50, 0.12) * smoothstep(0.004, 0.0008, length(q - sp)) * (1.0 - t) * emberPulse * 0.65;
  }

  float rMid = evalTentRain25D(q, phase, 56.0, 20.0, 0.15, 0.95, 1.7);
  float rNear = evalTentRain25D(q + vec2(0.03, 0.01), phase, 26.0, 28.0, 0.19, 1.30, 6.3);
  float rHit = (rMid * 0.62 + rNear * 0.98) * (0.32 + 0.68 * uWeather);
  ext += (vec3(0.055, 0.088, 0.084) + vec3(0.86, 0.24, 0.05) * fGlow * 0.52) * rHit * 0.64;

  float fernSway = 0.007 * sin(theta * 2.0 + q.y * 5.0);
  float fernEdge = smoothstep(0.26, 0.37, abs(q.x + fernSway) + q.y * 0.14 + 0.025 * sin(q.y * 90.0));
  ext = mix(ext, vec3(0.004, 0.010, 0.008), fernEdge * 0.70);

  float eaveY = winHalf.y * 0.86 - 0.022 * cos(q.x * 4.5);
  ext = mix(ext, vec3(0.006, 0.009, 0.008), smoothstep(eaveY - 0.006, eaveY + 0.006, q.y) * 0.94);
  float bId = floor((q.x + 0.5) * 22.0);
  float bFx = (fract((q.x + 0.5) * 22.0) - 0.5) / 22.0;
  float bT = fract(phase * (2.0 + mod(abs(bId), 3.0)) + hash11(bId * 6.1));
  float bR = 0.0052 * smoothstep(0.0, 0.72, bT) * smoothstep(1.0, 0.86, bT) * (0.4 + 0.6 * uWeather);
  float bY = eaveY - bR * 0.85 - smoothstep(0.84, 1.0, bT) * 0.09;
  float dB = length(vec2(bFx, q.y - bY));
  if (dB < bR) {
    ext += (vec3(0.09, 0.14, 0.13) + vec3(0.90, 0.32, 0.08) * (0.25 + 0.35 * uLampLevel)) * smoothstep(bR, bR * 0.2, dB) * 0.75;
  }

  float flapEdge = winHalf.y - (winHalf.y * 2.02) * uCurtainClose;
  float flapMask = smoothstep(flapEdge - 0.008, flapEdge + 0.008, q.y) * step(0.01, uCurtainClose);
  ext = mix(ext, canvas * 1.15, flapMask);

  float doorMask = smoothstep(0.005, -0.005, dDoor);
  return mix(canvas, ext, doorMask);
}

void main() {
  if (uDimming <= 0.001) {
    fragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 p = (vUv - 0.5) * vec2(aspect, 1.0);

  float loopDur = max(uLoopDuration, 0.001);
  float phase = fract(uTime / loopDur);
  float theta = TAU * phase;

  vec3 hdr;
  if (uSceneIndex == 0) hdr = renderAbyss25D(p, phase, theta);
  else if (uSceneIndex == 1) hdr = renderTrain25D(p, phase, theta);
  else if (uSceneIndex == 2) hdr = renderSpace25D(p, phase, theta);
  else hdr = renderTent25D(p, phase, theta);

  // Footstep acoustic shield damping ripple
  if (uFootstepPulse > 0.001) {
    float d = length(p);
    float r1 = 0.08 + (1.0 - uFootstepPulse) * 0.45;
    float ring = exp(-pow((d - r1) / 0.04, 2.0)) * smoothstep(0.0, 0.15, uFootstepPulse);
    hdr += vec3(0.24, 0.32, 0.26) * ring * 0.06;
  }

  // Calm perimeter vignette
  float vig = length((vUv - 0.5) * vec2(1.12, 1.06));
  hdr *= mix(1.0, 0.78, smoothstep(0.32, 0.90, vig));

  vec3 srgb = toneMapAgXNight(hdr) * uDimming;
  float dither = (ign(gl_FragCoord.xy) * 2.0 - 1.0) * (1.5 / 255.0) * smoothstep(0.001, 0.02, uDimming);
  fragColor = vec4(clamp(srgb + vec3(dither), 0.0, 1.0), 1.0);
}
`;

const SCENE_INDEX_MAP: Record<PodSceneId, number> = {
  abyss: 0,
  train: 1,
  space: 2,
  tent: 3
};

export interface LowPowerShaderEngineOptions extends Partial<VisualControlState> {
  onBlankCanvasTap?: () => void;
  onTelemetry?: (snapshot: GpuTelemetrySnapshot) => void;
}

export class LowPowerShaderEngine implements VisualEngineApi {
  private readonly canvas: HTMLCanvasElement;
  private readonly onBlankCanvasTapCb?: () => void;
  private readonly onTelemetryCb?: (snapshot: GpuTelemetrySnapshot) => void;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};

  private state: VisualControlState = {
    scene: 'train',
    secondaryScene: 'abyss',
    morphMix: 0,
    dimming: 1.0,
    lowEnergy: 0.14,
    midEnergy: 0.10,
    stage: 'idle',
    fpsCap: 20,
    footstepPulse: 0,
    loopDurationSec: 30,
    hasCustomBasePlate: false
  };
  private roomProps: RoomPropsState = { ...DEFAULT_ROOM_PROPS };
  private compilerErrors: string[] = [];
  private rendererLabel = 'WebGL2-2.5D-Eco';
  private isDisposed = false;
  private rafId: number | null = null;
  private idleTimerId: number | null = null;
  private originTimeMs = typeof performance !== 'undefined' ? performance.now() : 0;
  private lastRenderMs = -Infinity;
  private lastPerfFrameMs = -Infinity;
  private lastTelemetryEmitMs = -Infinity;
  private smoothedFps = 0;
  private smoothedFrameTimeMs = 0;
  private currentDpr = 1.0;
  private pageHidden = typeof document !== 'undefined' ? document.hidden : false;
  private isCanvasOffscreen = false;

  private resizeObserver: ResizeObserver | null = null;
  private intersectionObserver: IntersectionObserver | null = null;
  private readonly boundResize: () => void;
  private readonly boundVisChange: () => void;
  private readonly boundPointerUp: () => void;
  private readonly boundTick: (nowMs: number) => void;
  private readonly debugBridge: SleepVisualDebugBridge;

  constructor(canvas: HTMLCanvasElement, options?: LowPowerShaderEngineOptions) {
    this.canvas = canvas;
    this.onBlankCanvasTapCb = options?.onBlankCanvasTap;
    this.onTelemetryCb = options?.onTelemetry;
    if (options) {
      const { onBlankCanvasTap: _t, onTelemetry: _m, ...rest } = options;
      void _t;
      void _m;
      this.state = { ...this.state, ...rest };
      if (rest.roomProps) {
        this.roomProps = { ...this.roomProps, ...rest.roomProps };
      }
    }

    this.boundResize = () => this.resize();
    this.boundVisChange = () => {
      this.pageHidden = typeof document !== 'undefined' ? document.hidden : false;
      if (this.pageHidden) this.stopLoop();
      else this.syncSchedule(true);
    };
    this.boundPointerUp = () => {
      this.onBlankCanvasTapCb?.();
    };
    this.boundTick = (nowMs: number) => this.onFrame(nowMs);

    this.initGL();
    this.resize();

    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this.boundResize, { passive: true });
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.boundVisChange);
    }
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.canvas);
    }
    if (typeof IntersectionObserver !== 'undefined') {
      this.intersectionObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          const off = !entry.isIntersecting && entry.intersectionRatio <= 0.001;
          if (off !== this.isCanvasOffscreen) {
            this.isCanvasOffscreen = off;
            if (off) this.stopLoop();
            else this.syncSchedule(true);
          }
        },
        { threshold: [0, 0.01] }
      );
      this.intersectionObserver.observe(this.canvas);
    }
    this.canvas.addEventListener('click', this.boundPointerUp);

    this.debugBridge = {
      seekFrame: () => {
        this.renderFrame(typeof performance !== 'undefined' ? performance.now() : 0, false);
      },
      setSeekLock: () => undefined,
      resumeLive: () => this.syncSchedule(true),
      setFixedResolution: () => undefined,
      setCameraPose: () => undefined,
      setState: (partial: Partial<VisualControlState>) => this.setState(partial),
      setRoomProps: (partial: Partial<RoomPropsState>) => this.setRoomProps(partial),
      getCompilerLog: () => this.getCompilerLog(),
      setGpuQuality: (tier: GpuQualityTier) => this.setGpuQuality(tier),
      setCameraPreset: (presetId: CameraPresetId, immediate?: boolean) =>
        this.setCameraPreset(presetId, immediate),
      resetCamera: (immediate?: boolean) => this.resetCameraView(immediate),
      getTelemetry: () => this.getTelemetry(),
      getCameraPresets: () => this.getActivePodPresets()
    };

    if (typeof window !== 'undefined') {
      window.__sleepVisual = this.debugBridge;
    }

    this.syncSchedule(true);
  }

  private compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      this.compilerErrors.push(gl.getShaderInfoLog(sh) || 'Shader compile failed');
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  private initGL(): void {
    const gl = this.canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: 'low-power'
    });
    if (!gl) {
      this.compilerErrors.push('WebGL2 unavailable');
      return;
    }
    this.gl = gl;

    const vs = this.compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = this.compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return;

    const prog = gl.createProgram();
    if (!prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      this.compilerErrors.push(gl.getProgramInfoLog(prog) || 'Program link failed');
      gl.deleteProgram(prog);
      return;
    }

    this.program = prog;
    this.vao = gl.createVertexArray();
    for (const name of [
      'uResolution',
      'uTime',
      'uLoopDuration',
      'uSceneIndex',
      'uDimming',
      'uLampLevel',
      'uCurtainClose',
      'uWeather',
      'uLowEnergy',
      'uMidEnergy',
      'uFootstepPulse'
    ]) {
      this.uniforms[name] = gl.getUniformLocation(prog, name);
    }
  }

  public getCompilerLog(): SleepVisualCompilerLog {
    return {
      ok: this.gl !== null && this.program !== null && this.compilerErrors.length === 0,
      errors: [...this.compilerErrors],
      hasWebGL2: this.gl !== null,
      renderer: this.rendererLabel,
      podCount: 4,
      mode: 'shader25d'
    };
  }

  public setState(partial: Partial<VisualControlState>): void {
    if (this.isDisposed) return;
    if (partial.roomProps) {
      this.roomProps = { ...this.roomProps, ...partial.roomProps };
    }
    this.state = { ...this.state, ...partial };
    this.syncSchedule(true);
  }

  public setRoomProps(partial: Partial<RoomPropsState>): void {
    if (this.isDisposed) return;
    this.roomProps = { ...this.roomProps, ...partial };
    this.syncSchedule(true);
  }

  public setClockDisplay(clockText: string, stageTag: string): void {
    this.setRoomProps({ clockText, stageTag });
  }

  public setGpuQuality(_tier: GpuQualityTier): void {
    void _tier;
  }

  public getGpuQuality(): GpuQualityTier {
    return 'eco';
  }

  public setCameraPreset(_presetId: CameraPresetId, _immediate?: boolean): void {
    void _presetId;
    void _immediate;
  }

  public cycleCameraPreset(): CameraPresetId | null {
    return null;
  }

  public resetCameraView(_immediate?: boolean): void {
    void _immediate;
  }

  public focusHotspot(_key: RoomSwitchKey): boolean {
    void _key;
    return false;
  }

  public getActivePodPresets(): readonly CameraPresetMeta[] {
    return [];
  }

  public getProjectedHotspots(): readonly ProjectedHotspotPin[] {
    return [];
  }

  public getTelemetry(): GpuTelemetrySnapshot {
    const activeSceneId: PodSceneId =
      this.state.morphMix >= 0.5
        ? normalizeSceneId(this.state.secondaryScene as SceneId)
        : normalizeSceneId(this.state.scene as SceneId);
    const targetFps = this.getEffectiveFps();
    return {
      mode: 'shader25d',
      gpuQuality: 'eco',
      podId: activeSceneId,
      drawCalls: targetFps > 0 ? 1 : 0,
      triangles: targetFps > 0 ? 1 : 0,
      geometries: 0,
      textures: 0,
      programs: this.program ? 1 : 0,
      fps: targetFps === 0 ? 0 : Math.round(this.smoothedFps * 10) / 10,
      targetFps,
      dpr: Math.round(this.currentDpr * 100) / 100,
      canvasWidth: this.canvas.width,
      canvasHeight: this.canvas.height,
      postPasses: 0,
      frameTimeMs: Math.round(this.smoothedFrameTimeMs * 100) / 100
    };
  }

  public resize(): void {
    if (this.isDisposed) return;
    // Ultra-low-power DPR budget: <= 1.0 in vivid, <= 0.75 in dim!
    const maxDpr = this.state.dimming <= 0.25 ? 0.75 : 1.0;
    const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, maxDpr);
    this.currentDpr = dpr;
    const w = Math.max(2, Math.round((this.canvas.clientWidth || 960) * dpr));
    const h = Math.max(2, Math.round((this.canvas.clientHeight || 540) * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.lastPerfFrameMs = -Infinity;
      this.smoothedFps = 0;
    }
    this.renderFrame(typeof performance !== 'undefined' ? performance.now() : 0, false);
  }

  private renderFrame(nowMs: number, isRafTick = false): void {
    const gl = this.gl;
    if (!gl || !this.program || !this.vao) return;
    const tStart = typeof performance !== 'undefined' ? performance.now() : 0;

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    if (this.state.dimming <= 0.001) {
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      this.smoothedFps = 0;
      return;
    }

    const elapsedSec = (nowMs - this.originTimeMs) / 1000;
    const activeSceneId: PodSceneId =
      this.state.morphMix >= 0.5
        ? normalizeSceneId(this.state.secondaryScene as SceneId)
        : normalizeSceneId(this.state.scene as SceneId);

    let pulse = Math.max(0, Math.min(1, this.state.footstepPulse));
    if (this.state.footstepImpulseSec !== undefined) {
      const age = nowMs / 1000 - this.state.footstepImpulseSec;
      if (age >= 0 && age < 0.95) {
        pulse = Math.max(pulse, Math.pow(1 - age / 0.95, 1.8));
      }
    }

    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.uniform2f(this.uniforms.uResolution, this.canvas.width, this.canvas.height);
    gl.uniform1f(this.uniforms.uTime, elapsedSec);
    gl.uniform1f(this.uniforms.uLoopDuration, Math.max(1, this.state.loopDurationSec));
    gl.uniform1i(this.uniforms.uSceneIndex, SCENE_INDEX_MAP[activeSceneId]);
    gl.uniform1f(this.uniforms.uDimming, this.state.dimming);
    gl.uniform1f(this.uniforms.uLampLevel, this.roomProps.lampLevel);
    gl.uniform1f(this.uniforms.uCurtainClose, this.roomProps.curtainClose);
    gl.uniform1f(this.uniforms.uWeather, this.roomProps.weatherIntensity);
    gl.uniform1f(this.uniforms.uLowEnergy, this.state.lowEnergy);
    gl.uniform1f(this.uniforms.uMidEnergy, this.state.midEnergy);
    gl.uniform1f(this.uniforms.uFootstepPulse, pulse);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);

    if (typeof performance !== 'undefined') {
      const endMs = performance.now();
      const cpuMs = Math.max(0, endMs - tStart);
      this.smoothedFrameTimeMs =
        this.smoothedFrameTimeMs === 0 ? cpuMs : this.smoothedFrameTimeMs * 0.85 + cpuMs * 0.15;
      if (isRafTick) {
        if (this.lastPerfFrameMs > 0) {
          const dt = endMs - this.lastPerfFrameMs;
          if (dt >= 8 && dt < 2000) {
            const instFps = Math.min(60, 1000 / dt);
            this.smoothedFps =
              this.smoothedFps === 0 ? instFps : this.smoothedFps * 0.82 + instFps * 0.18;
          }
        }
        this.lastPerfFrameMs = endMs;
      }
      if (this.onTelemetryCb && endMs - this.lastTelemetryEmitMs >= 1000) {
        this.lastTelemetryEmitMs = endMs;
        this.onTelemetryCb(this.getTelemetry());
      }
    }
  }

  private getEffectiveFps(): number {
    if (this.pageHidden || this.isCanvasOffscreen || this.state.dimming <= 0.001 || this.state.fpsCap <= 0) {
      return 0;
    }
    if (this.state.dimming <= 0.25) return 10;
    return 20;
  }

  private scheduleNext(fps: number): void {
    if (this.isDisposed || typeof window === 'undefined') return;
    if (this.rafId !== null || this.idleTimerId !== null) return;
    if (fps > 0 && fps <= 15) {
      const delayMs = Math.max(16, Math.floor(1000 / fps - 10));
      this.idleTimerId = window.setTimeout(() => {
        this.idleTimerId = null;
        if (!this.isDisposed && this.rafId === null) {
          this.rafId = window.requestAnimationFrame(this.boundTick);
        }
      }, delayMs);
    } else {
      this.rafId = window.requestAnimationFrame(this.boundTick);
    }
  }

  private syncSchedule(forceNow: boolean): void {
    if (this.isDisposed) return;
    const fps = this.getEffectiveFps();
    if (fps <= 0) {
      this.stopLoop();
      this.renderFrame(typeof performance !== 'undefined' ? performance.now() : 0);
      return;
    }
    if (forceNow) {
      const now = typeof performance !== 'undefined' ? performance.now() : 0;
      this.renderFrame(now);
      this.lastRenderMs = now;
    }
    this.scheduleNext(fps);
  }

  private stopLoop(): void {
    if (typeof window !== 'undefined') {
      if (this.rafId !== null) {
        window.cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      if (this.idleTimerId !== null) {
        window.clearTimeout(this.idleTimerId);
        this.idleTimerId = null;
      }
    }
  }

  private onFrame(nowMs: number): void {
    this.rafId = null;
    if (this.isDisposed) return;
    const fps = this.getEffectiveFps();
    if (fps <= 0) {
      this.renderFrame(nowMs);
      return;
    }
    const minMs = 1000 / fps;
    if (nowMs - this.lastRenderMs >= minMs - 2) {
      this.lastRenderMs = nowMs;
      this.renderFrame(nowMs, true);
    }
    this.scheduleNext(fps);
  }

  public dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.stopLoop();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.intersectionObserver?.disconnect();
    this.intersectionObserver = null;
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this.boundResize);
      if (window.__sleepVisual === this.debugBridge) {
        delete window.__sleepVisual;
      }
    }
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.boundVisChange);
    this.canvas.removeEventListener('click', this.boundPointerUp);

    if (this.gl) {
      if (this.vao) this.gl.deleteVertexArray(this.vao);
      if (this.program) this.gl.deleteProgram(this.program);
    }
    this.vao = null;
    this.program = null;
    this.gl = null;
  }
}
