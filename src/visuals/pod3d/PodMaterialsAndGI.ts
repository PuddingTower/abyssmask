/**
 * PodMaterialsAndGI.ts
 * V5 Zero-Clone Shared PBR Texture Atlas (< 18ms startup, ~1.1 MB total VRAM),
 * Dual-Basis Soft Global Illumination + Squared-Distance Contact AO + Instancing Support,
 * Direct-to-Screen AgX-Night Eye-Safe Output Hook (0 FBOs, 0ms recompile across quality tiers),
 * Specular AA, Zero-Allocation Diegetic 1900K Clock, and Single-Draw Merged Mug Steam.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type {
  CameraPresetMeta,
  GpuQualityTier,
  PodSceneId,
  RoomPropsState,
  RoomSwitchKey,
  VisualControlState
} from '../../types';
import { DIRECT_EYESAFE_PARS_GLSL } from '../shaders/common.glsl';

export type { RoomSwitchKey };

export interface DirectEyeSafeUniforms {
  [uniform: string]: THREE.IUniform;
  uDirectOutput: { value: number };   // 1.0 = eco/balanced direct-to-screen, 0.0 = ultra/capture FBO
  uViewportSize: { value: THREE.Vector2 };
  uEyeDimming: { value: number };
  uBlinkGain: { value: number };
  uFootstepPulse: { value: number };
  uDirectPhase: { value: number };
  uCaptureMode: { value: number };
  uFrameMod: { value: number };
  uQualityTier: { value: number };    // 0 = eco, 1 = balanced, 2 = ultra
}

export function createDirectEyeSafeUniforms(): DirectEyeSafeUniforms {
  return {
    uDirectOutput: { value: 0.0 },
    uViewportSize: { value: new THREE.Vector2(1440, 900) },
    uEyeDimming: { value: 1.0 },
    uBlinkGain: { value: 1.0 },
    uFootstepPulse: { value: 0.0 },
    uDirectPhase: { value: 0.0 },
    uCaptureMode: { value: 0.0 },
    uFrameMod: { value: 0.0 },
    uQualityTier: { value: 1.0 }
  };
}

export interface PodCameraPreset extends CameraPresetMeta {
  eye: THREE.Vector3;
  target: THREE.Vector3;
  fovLandscape?: number;
  fovPortrait?: number;
}

export interface InteractiveHotspot {
  key: RoomSwitchKey;
  mesh: THREE.Object3D;
  label: string;
  actionHint?: string;
  dragAxis?: 'vertical' | 'horizontal' | null;
  dragSign?: number;
  focusEye?: THREE.Vector3;
  focusTarget?: THREE.Vector3;
}

export interface PodFeedbackLight {
  windowBounceColor: THREE.Color;
  windowBounceStrength: number;
  causticStrength: number;
  sweepPhase: number;
  sweepStrength: number;
  emberStrength: number;
}

export interface PodHandle {
  id: PodSceneId;
  group: THREE.Group;
  hotspots: InteractiveHotspot[];
  defaultEye: THREE.Vector3;
  defaultTarget: THREE.Vector3;
  presets?: readonly PodCameraPreset[];
  cameraBounds?: THREE.Box3;
  swayAmpRad: number;
  setQualityTier?: (tier: GpuQualityTier) => void;
  update: (
    timeSec: number,
    loopDur: number,
    state: VisualControlState,
    roomProps: RoomPropsState,
    cameraWorldPos: THREE.Vector3,
    hoveredKey?: RoomSwitchKey | null
  ) => PodFeedbackLight;
  dispose: () => void;
}

export const DEFAULT_POD_CAMERA_BOUNDS = new THREE.Box3(
  new THREE.Vector3(-0.62, 0.42, -0.45),
  new THREE.Vector3(0.58, 1.24, 0.78)
);

export interface PodGIUniforms {
  uGiLampPos: { value: THREE.Vector3 };
  uGiLampColor: { value: THREE.Color };
  uGiLampLevel: { value: number };
  uGiWindowPos: { value: THREE.Vector3 };
  uGiWindowNormal: { value: THREE.Vector3 };
  uGiWindowColor: { value: THREE.Color };
  uGiCurtainClose: { value: number };
  uGiNightFloor: { value: THREE.Color };
  uGiRoomCenter: { value: THREE.Vector3 };
  uGiRoomHalf: { value: THREE.Vector3 };
  uGiOccluders: { value: THREE.Vector4[] }; // xyz = center, w = radius
  uGiOccluderCount: { value: number };
  uGiMode: { value: number }; // 1 = abyss, 2 = train, 3 = space, 4 = tent
  uGiPhase: { value: number }; // 0..1 exact 30s loop phase
  uGiCausticStrength: { value: number };
  uGiSweepStrength: { value: number };
  uGiSweepAzimuth: { value: number };
  uGiEmberPos: { value: THREE.Vector3 };
  uGiEmberStrength: { value: number };
  uGiTentBreezeAmp: { value: number };
  uGiQuality: { value: number }; // 0 = eco, 1 = balanced, 2 = ultra
}

export function createPodGIUniforms(mode: 1 | 2 | 3 | 4): PodGIUniforms {
  const occluders: THREE.Vector4[] = [];
  for (let i = 0; i < 8; i++) {
    occluders.push(new THREE.Vector4(0, -10, 0, 0.001));
  }
  return {
    uGiLampPos: { value: new THREE.Vector3(-0.55, 0.72, -0.35) },
    uGiLampColor: { value: new THREE.Color(1.0, 0.56, 0.20) }, // 1950K warm candle-amber
    uGiLampLevel: { value: 0.45 },
    uGiWindowPos: { value: new THREE.Vector3(0.15, 0.72, -1.15) },
    uGiWindowNormal: { value: new THREE.Vector3(0, 0, 1) }, // inward into cabin
    uGiWindowColor: { value: new THREE.Color(0.08, 0.22, 0.25) },
    uGiCurtainClose: { value: 0.0 },
    uGiNightFloor: { value: new THREE.Color(0.14, 0.16, 0.18) },
    uGiRoomCenter: { value: new THREE.Vector3(0, 0.68, -0.35) },
    uGiRoomHalf: { value: new THREE.Vector3(1.15, 0.85, 1.35) },
    uGiOccluders: { value: occluders },
    uGiOccluderCount: { value: 0 },
    uGiMode: { value: mode },
    uGiPhase: { value: 0 },
    uGiCausticStrength: { value: 0 },
    uGiSweepStrength: { value: 0 },
    uGiSweepAzimuth: { value: 0 },
    uGiEmberPos: { value: new THREE.Vector3(0.45, 0.35, -1.85) },
    uGiEmberStrength: { value: 0 },
    uGiTentBreezeAmp: { value: 0 },
    uGiQuality: { value: 1.0 }
  };
}

export function setPodOccluders(
  gi: PodGIUniforms,
  spheres: Array<[number, number, number, number]>
): void {
  const count = Math.min(8, spheres.length);
  gi.uGiOccluderCount.value = count;
  for (let i = 0; i < 8; i++) {
    const target = gi.uGiOccluders.value[i]!;
    if (i < count) {
      const s = spheres[i]!;
      target.set(s[0], s[1], s[2], s[3]);
    } else {
      target.set(0, -99, 0, 0.001);
    }
  }
}

// -----------------------------------------------------------------------------
// Fast Periodic Procedural Seamless PBR Texture Atlas (< 18ms CPU, Zero Clones!)
// -----------------------------------------------------------------------------

function periodicHash(ix: number, iy: number, period: number, seed: number): number {
  const wx = ((ix % period) + period) % period;
  const wy = ((iy % period) + period) % period;
  const h = Math.sin(wx * 127.1 + wy * 311.7 + seed * 74.7) * 43758.5453;
  return h - Math.floor(h);
}

function periodicNoise(u: number, v: number, freq: number, seed: number): number {
  const x = u * freq;
  const y = v * freq;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const a = periodicHash(ix, iy, freq, seed);
  const b = periodicHash(ix + 1, iy, freq, seed);
  const c = periodicHash(ix, iy + 1, freq, seed);
  const d = periodicHash(ix + 1, iy + 1, freq, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function configureSharedDataTexture(
  tex: THREE.DataTexture,
  isSRGB = false,
  clampEdge = false
): THREE.DataTexture {
  tex.wrapS = clampEdge ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.wrapT = clampEdge ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.minFilter = clampEdge ? THREE.LinearFilter : THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = !clampEdge;
  // Anisotropy 2 only on sRGB albedo wood maps; 1 on micro-normal/ORM saves ~50% software/mobile filter cost!
  tex.anisotropy = clampEdge ? 1 : isSRGB ? 2 : 1;
  tex.channel = 0; // Explicitly lock UV0 so Three.js r188 never reads uv1!
  tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.userData.isSharedLibraryTexture = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates seamless Normal + Packed ORM (R=micro-AO, G=Roughness, B=Detail/MetalVar)
 * and optional sRGB Albedo DataTextures. All shared library maps stay at repeat(1,1)
 * and scale in vertex shader via per-material uPodUvRepeat (ZERO GPU texture clones!).
 */
function makeNormalAndOrmFromHeight(
  size: number,
  heightField: Float32Array,
  normalStrength: number,
  roughMin: number,
  roughMax: number,
  aoMin = 0.78,
  albedoFn?: (h: number, u: number, v: number) => [number, number, number]
): {
  normalMap: THREE.DataTexture;
  ormMap: THREE.DataTexture;
  albedoMap?: THREE.DataTexture;
} {
  const normData = new Uint8Array(size * size * 4);
  const ormData = new Uint8Array(size * size * 4);
  const albData = albedoFn ? new Uint8Array(size * size * 4) : null;

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    const v = y / size;

    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const u = x / size;

      const idx = y * size + x;
      const hC = heightField[idx]!;
      const hL = heightField[y * size + xm]!;
      const hR = heightField[y * size + xp]!;
      const hD = heightField[ym * size + x]!;
      const hU = heightField[yp * size + x]!;

      const dx = (hL - hR) * normalStrength;
      const dy = (hD - hU) * normalStrength;
      const invLen = 1.0 / Math.hypot(dx, dy, 1.0);

      const p4 = idx * 4;
      normData[p4] = Math.round((dx * invLen * 0.5 + 0.5) * 255);
      normData[p4 + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      normData[p4 + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      normData[p4 + 3] = 255;

      // R = subtle micro-AO (channel 0), G = calibrated roughness, B = height/sheen variation
      const aoVal = Math.max(0.55, Math.min(1, aoMin + (1.0 - aoMin) * hC));
      const rVal = Math.max(0.22, Math.min(1, roughMin + (roughMax - roughMin) * (1.0 - hC * 0.65)));
      ormData[p4] = Math.round(aoVal * 255);
      ormData[p4 + 1] = Math.round(rVal * 255);
      ormData[p4 + 2] = Math.round(Math.max(0, Math.min(1, 0.72 + 0.28 * hC)) * 255);
      ormData[p4 + 3] = 255;

      if (albData && albedoFn) {
        const [cr, cg, cb] = albedoFn(hC, u, v);
        albData[p4] = Math.round(Math.max(0, Math.min(1, cr)) * 255);
        albData[p4 + 1] = Math.round(Math.max(0, Math.min(1, cg)) * 255);
        albData[p4 + 2] = Math.round(Math.max(0, Math.min(1, cb)) * 255);
        albData[p4 + 3] = 255;
      }
    }
  }

  const normalMap = configureSharedDataTexture(
    new THREE.DataTexture(normData, size, size, THREE.RGBAFormat),
    false
  );
  const ormMap = configureSharedDataTexture(
    new THREE.DataTexture(ormData, size, size, THREE.RGBAFormat),
    false
  );
  const albedoMap = albData
    ? configureSharedDataTexture(new THREE.DataTexture(albData, size, size, THREE.RGBAFormat), true)
    : undefined;

  return { normalMap, ormMap, albedoMap };
}

function createLampHaloDataTexture(size = 64): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const ny = ((y + 0.5) / size) * 2.0 - 1.0;
    for (let x = 0; x < size; x++) {
      const nx = ((x + 0.5) / size) * 2.0 - 1.0;
      const r = Math.hypot(nx, ny);
      const edgeFade = Math.max(0, 1.0 - Math.min(1, r));
      const glow = Math.exp(-r * r * 5.2) * 0.72 + Math.exp(-r * r * 1.9) * 0.28 * edgeFade;
      const v = Math.round(Math.max(0, Math.min(1, glow * edgeFade)) * 255);
      const p4 = (y * size + x) * 4;
      data[p4] = 255;
      data[p4 + 1] = 220;
      data[p4 + 2] = 165;
      data[p4 + 3] = v;
    }
  }
  return configureSharedDataTexture(new THREE.DataTexture(data, size, size, THREE.RGBAFormat), true, true);
}

export interface PodPbrTextureLibrary {
  // Backwards-compatible legacy fields (roughness maps alias packed ORM maps -> 0 extra VRAM!)
  fabricNormal: THREE.DataTexture;
  fabricRoughness: THREE.DataTexture;
  walnutNormal: THREE.DataTexture;
  walnutRoughness: THREE.DataTexture;
  walnutAlbedo: THREE.DataTexture;
  titaniumNormal: THREE.DataTexture;
  titaniumRoughness: THREE.DataTexture;
  brassNormal: THREE.DataTexture;
  brassRoughness: THREE.DataTexture;

  // V5 shared zero-clone ORM, craft detail maps (#5), lamp halo, and direct-output uniforms
  fabricOrm: THREE.DataTexture;
  walnutOrm: THREE.DataTexture;
  titaniumOrm: THREE.DataTexture;
  brassOrm: THREE.DataTexture;
  leatherNormal: THREE.DataTexture;
  leatherOrm: THREE.DataTexture;
  perforatedNormal: THREE.DataTexture;
  perforatedOrm: THREE.DataTexture;
  knurledBrassNormal: THREE.DataTexture;
  knurledBrassOrm: THREE.DataTexture;
  cedarAlbedo: THREE.DataTexture;
  cedarNormal: THREE.DataTexture;
  cedarOrm: THREE.DataTexture;
  lampHaloTexture: THREE.DataTexture;
  directUniforms: DirectEyeSafeUniforms;
  dispose: () => void;
}

export function createPodPbrTextureLibrary(
  directUniforms?: DirectEyeSafeUniforms
): PodPbrTextureLibrary {
  const S = 128; // 128x128 periodic maps: builds in ~14ms total, ~64 KB each
  const TAU = Math.PI * 2;
  const sharedDirect = directUniforms ?? createDirectEyeSafeUniforms();

  // 1. Woven Linen / Wool / Canvas Fabric (roughness 0.80 - 0.94)
  const fabricH = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const warp = 0.5 + 0.5 * Math.cos(u * TAU * 24.0 + 0.35 * Math.sin(v * TAU * 24.0));
      const weft = 0.5 + 0.5 * Math.cos(v * TAU * 24.0 + 0.35 * Math.sin(u * TAU * 24.0));
      const checker = Math.sin(u * TAU * 12.0) * Math.sin(v * TAU * 12.0) >= 0 ? warp : weft * 0.92;
      const fuzz = periodicNoise(u, v, 32, 1.7) * 0.25 + periodicNoise(u, v, 64, 5.1) * 0.15;
      fabricH[y * S + x] = checker * 0.65 + fuzz;
    }
  }
  const fabricSet = makeNormalAndOrmFromHeight(S, fabricH, 1.85, 0.80, 0.94, 0.82);

  // 2. Oiled Matte American Walnut Wood (roughness 0.56 - 0.74, zero plastic gloss)
  const walnutH = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const gentleWarp = periodicNoise(u, v * 0.5, 4, 2.3) * 0.24 + periodicNoise(u, v, 8, 7.9) * 0.08;
      const fineFiber = 0.5 + 0.5 * Math.sin((u * 14.0 + gentleWarp * 1.15) * TAU);
      const subtleCathedral = 0.5 + 0.5 * Math.sin((u * 4.0 + gentleWarp * 1.45) * TAU);
      const poreRaw = periodicNoise(u * 2.0, v * 0.25, 32, 11.4);
      const pore = poreRaw > 0.74 ? -(poreRaw - 0.74) * 1.1 : 0.0;
      walnutH[y * S + x] = Math.max(0, Math.min(1, fineFiber * 0.42 + subtleCathedral * 0.36 + 0.22 + pore));
    }
  }
  const walnutSet = makeNormalAndOrmFromHeight(
    S,
    walnutH,
    0.62,
    0.56,
    0.74,
    0.84,
    (h) => [0.115 + h * 0.13, 0.070 + h * 0.078, 0.046 + h * 0.048]
  );

  // 3. Bead-Blasted / Fine-Brushed Titanium (roughness 0.30 - 0.46, anti-sparkle floor >= 0.30)
  const tiH = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const brush = periodicNoise(u * 0.25, v, 32, 3.7) * 0.55;
      const bead = periodicNoise(u, v, 64, 9.1) * 0.45;
      tiH[y * S + x] = brush + bead;
    }
  }
  const tiSet = makeNormalAndOrmFromHeight(S, tiH, 0.85, 0.30, 0.46, 0.86);

  // 4. Burnished Naval Brass (roughness 0.24 - 0.38)
  const brassH = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const lathe = 0.5 + 0.5 * Math.sin(v * TAU * 28.0 + periodicNoise(u, v, 8, 4.4) * 1.8);
      const patina = periodicNoise(u, v, 24, 13.2);
      brassH[y * S + x] = lathe * 0.45 + patina * 0.55;
    }
  }
  const brassSet = makeNormalAndOrmFromHeight(S, brassH, 0.72, 0.24, 0.38, 0.86);

  // 5. Quilted Diamond-Tufted Leather / Acoustic Velvet (roughness 0.78 - 0.92)
  const leatherH = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      // 2x2 diamond quilting cells with soft pillowed centers & stitched grooves
      const dA = Math.abs(Math.sin((u + v) * Math.PI * 2.0));
      const dB = Math.abs(Math.sin((u - v) * Math.PI * 2.0));
      const pillow = Math.pow(dA * dB, 0.42);
      const stitch = Math.min(dA, dB) < 0.08 ? -0.18 * (0.5 + 0.5 * Math.cos((u + v) * TAU * 28.0)) : 0.0;
      const grain = (periodicNoise(u, v, 32, 17.3) - 0.5) * 0.14;
      leatherH[y * S + x] = Math.max(0, Math.min(1, pillow * 0.86 + 0.14 + stitch + grain));
    }
  }
  const leatherSet = makeNormalAndOrmFromHeight(S, leatherH, 2.2, 0.78, 0.92, 0.66);

  // 6. Precision Perforated Acoustic Metal Grille (roughness 0.34 - 0.52)
  const perfH = new Float32Array(S * S);
  const perfCells = 8;
  for (let y = 0; y < S; y++) {
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const row = Math.floor(v * perfCells);
      const fx = ((u * perfCells + (row % 2) * 0.5) % 1) - 0.5;
      const fy = ((v * perfCells) % 1) - 0.5;
      const r = Math.hypot(fx, fy);
      const hole = r < 0.25 ? 0.08 : r < 0.32 ? 0.08 + ((r - 0.25) / 0.07) * 0.84 : 0.92;
      const micro = (periodicNoise(u, v, 32, 23.1) - 0.5) * 0.10;
      perfH[y * S + x] = Math.max(0, Math.min(1, hole + micro));
    }
  }
  const perfSet = makeNormalAndOrmFromHeight(S, perfH, 2.4, 0.34, 0.52, 0.58);

  // 7. 45-Degree Diamond Knurled Brass Grip (roughness 0.24 - 0.38)
  const knurlH = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const k1 = 1.0 - Math.abs(((u + v) * 16.0) % 1.0 * 2.0 - 1.0);
      const k2 = 1.0 - Math.abs((((u - v + 4.0) * 16.0) % 1.0) * 2.0 - 1.0);
      const pyramid = Math.min(k1, k2);
      const wear = periodicNoise(u, v, 16, 29.4) * 0.12;
      knurlH[y * S + x] = Math.max(0, Math.min(1, pyramid * 0.88 + wear));
    }
  }
  const knurlSet = makeNormalAndOrmFromHeight(S, knurlH, 2.1, 0.24, 0.38, 0.68);

  // 8. Warm Straight-Grain Cedar Plank Timber (roughness 0.58 - 0.76)
  const cedarH = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const plankEdge = Math.min((u * 4.0) % 1.0, 1.0 - ((u * 4.0) % 1.0));
      const seam = plankEdge < 0.045 ? (plankEdge / 0.045) * 0.35 + 0.65 : 1.0;
      const warp = periodicNoise(u * 0.5, v * 0.25, 8, 37.2) * 0.16;
      const grain = 0.5 + 0.5 * Math.sin((u * 22.0 + warp * 1.4) * TAU);
      const subtleRing = 0.5 + 0.5 * Math.sin((u * 6.0 + warp * 1.8) * TAU);
      cedarH[y * S + x] = Math.max(0, Math.min(1, (grain * 0.45 + subtleRing * 0.35 + 0.20) * seam));
    }
  }
  const cedarSet = makeNormalAndOrmFromHeight(
    S,
    cedarH,
    0.85,
    0.58,
    0.76,
    0.76,
    (h) => [0.22 + h * 0.18, 0.15 + h * 0.12, 0.095 + h * 0.075]
  );

  const lampHaloTexture = createLampHaloDataTexture(64);

  const allTextures: THREE.DataTexture[] = [
    fabricSet.normalMap,
    fabricSet.ormMap,
    walnutSet.normalMap,
    walnutSet.ormMap,
    walnutSet.albedoMap!,
    tiSet.normalMap,
    tiSet.ormMap,
    brassSet.normalMap,
    brassSet.ormMap,
    leatherSet.normalMap,
    leatherSet.ormMap,
    perfSet.normalMap,
    perfSet.ormMap,
    knurlSet.normalMap,
    knurlSet.ormMap,
    cedarSet.normalMap,
    cedarSet.ormMap,
    cedarSet.albedoMap!,
    lampHaloTexture
  ];

  return {
    fabricNormal: fabricSet.normalMap,
    fabricRoughness: fabricSet.ormMap,
    walnutNormal: walnutSet.normalMap,
    walnutRoughness: walnutSet.ormMap,
    walnutAlbedo: walnutSet.albedoMap!,
    titaniumNormal: tiSet.normalMap,
    titaniumRoughness: tiSet.ormMap,
    brassNormal: brassSet.normalMap,
    brassRoughness: brassSet.ormMap,
    fabricOrm: fabricSet.ormMap,
    walnutOrm: walnutSet.ormMap,
    titaniumOrm: tiSet.ormMap,
    brassOrm: brassSet.ormMap,
    leatherNormal: leatherSet.normalMap,
    leatherOrm: leatherSet.ormMap,
    perforatedNormal: perfSet.normalMap,
    perforatedOrm: perfSet.ormMap,
    knurledBrassNormal: knurlSet.normalMap,
    knurledBrassOrm: knurlSet.ormMap,
    cedarAlbedo: cedarSet.albedoMap!,
    cedarNormal: cedarSet.normalMap,
    cedarOrm: cedarSet.ormMap,
    lampHaloTexture,
    directUniforms: sharedDirect,
    dispose: () => {
      for (const tex of allTextures) {
        tex.dispose();
      }
    }
  };
}

// -----------------------------------------------------------------------------
// Dual-Basis Soft GI + Squared-Distance Contact AO + Direct Eye-Safe Hook
// -----------------------------------------------------------------------------

const POD_GI_PARS_FRAGMENT = /* glsl */ `
varying vec3 vPodWorldPos;
varying vec3 vPodWorldNormal;

uniform vec3 uGiLampPos;
uniform vec3 uGiLampColor;
uniform float uGiLampLevel;

uniform vec3 uGiWindowPos;
uniform vec3 uGiWindowNormal;
uniform vec3 uGiWindowColor;
uniform float uGiCurtainClose;

uniform vec3 uGiNightFloor;
uniform vec3 uGiRoomCenter;
uniform vec3 uGiRoomHalf;

uniform vec4 uGiOccluders[8];
uniform int uGiOccluderCount;

uniform int uGiMode;
uniform float uGiPhase;
uniform float uGiCausticStrength;
uniform float uGiSweepStrength;
uniform float uGiSweepAzimuth;
uniform vec3 uGiEmberPos;
uniform float uGiEmberStrength;
uniform float uGiQuality;

uniform float uMatSssWeight;
uniform float uMatSheenBoost;
uniform float uMatGiScale;
uniform float uMatMicroAo;

${DIRECT_EYESAFE_PARS_GLSL}

// 3-layer coprime (m=2,3,5) underwater caustic cookie projected into submarine cabin (0 pow()!)
float evalPodInteriorCaustics(vec2 q, float theta) {
  vec2 u = q + vec2(cos(theta), sin(theta)) * 0.08;
  float w2 = sin(dot(u, vec2(9.4, 3.8)) + 2.0 * theta + 1.15 * sin(dot(u, vec2(-3.5, 7.9)) - 2.0 * theta));
  float w3 = sin(dot(u, vec2(-7.6, 8.1)) - 3.0 * theta + 1.10 * sin(dot(u, vec2(6.2, 4.7)) + 3.0 * theta));
  float fA = 1.0 - abs(0.5 * (w2 + w3));
  if (min(uGiQuality, uQualityTier) < 0.5) {
    float c0 = clamp(fA * fA * 0.90, 0.0, 1.0);
    return c0 * c0;
  }
  float w5 = sin(dot(u, vec2(3.2, -10.5)) + 5.0 * theta + 1.00 * cos(dot(u, vec2(8.4, -2.5)) - 5.0 * theta));
  float fB = 1.0 - abs(0.5 * (w3 + w5));
  float c1 = clamp(fA * fB * 0.92, 0.0, 1.0);
  return c1 * c1 * sqrt(c1);
}

// Analytic Room-Corner Dihedral AO + Squared-Distance Culled Contact Shadow AO (inversesqrt, 0 redundant sqrt)
float evalPodContactAO(vec3 wp, vec3 wn) {
  vec3 rel = abs(wp - uGiRoomCenter) / max(uGiRoomHalf, vec3(0.25));
  float wallX = smoothstep(0.74, 1.04, rel.x);
  float wallY = smoothstep(0.74, 1.04, rel.y);
  float wallZ = smoothstep(0.74, 1.04, rel.z);
  float cornerCrease = clamp((wallX * wallY + wallY * wallZ + wallZ * wallX) * 0.55, 0.0, 0.66);
  float ao = 1.0 - cornerCrease * 0.50;

  int maxOcc = min(uGiQuality, uQualityTier) < 0.5 ? min(uGiOccluderCount, 4) : uGiOccluderCount;
  for (int i = 0; i < 8; i++) {
    if (i >= maxOcc) break;
    vec4 occ = uGiOccluders[i];
    vec3 toOcc = occ.xyz - wp;
    float r = max(occ.w, 0.005);
    float maxDist = r * 2.85;
    float distSq = dot(toOcc, toOcc);
    if (distSq < maxDist * maxDist) {
      float invDist = inversesqrt(max(distSq, 1e-8));
      float dist = distSq * invDist;
      vec3 dir = toOcc * invDist;
      float facing = 0.38 + 0.62 * max(dot(wn, dir), 0.0);
      float ratio = r / max(dist, r * 0.55);
      float sphereOcc = clamp(ratio * ratio * facing, 0.0, 0.78);
      ao *= (1.0 - sphereOcc * 0.72);
    }
  }
  return clamp(ao, 0.18, 1.0);
}
`;

const POD_GI_INJECT_BEFORE_END = /* glsl */ `
  vec3 podWorldN = normalize((vec4(geometryNormal, 0.0) * viewMatrix).xyz);
  vec3 podWorldV = normalize(cameraPosition - vPodWorldPos);
  float podAO = evalPodContactAO(vPodWorldPos, podWorldN) * podMicroAO;

  // 1. LampBasis: Warm 1950K bedside lamp localized hemispherical wrap + cozy cabin bounce
  vec3 toLamp = uGiLampPos - vPodWorldPos;
  float lampDistSq = max(dot(toLamp, toLamp), 0.0025);
  float lampInvDist = inversesqrt(lampDistSq);
  float lampDist = lampDistSq * lampInvDist;
  vec3 lampDir = toLamp * lampInvDist;
  float lampWrap = clamp(dot(podWorldN, lampDir) * 0.65 + 0.35, 0.0, 1.0);
  float lampAtten = 0.66 / (0.44 + 2.25 * lampDistSq * (1.0 + 0.40 * lampDist));
  float lampRoomBounce = 0.044 / (0.72 + 0.58 * lampDist);
  float lampBasis = (lampWrap * lampAtten + lampRoomBounce) * uMatGiScale;

  // 2. WindowBasis: Cool/atmospheric exterior portal aperture cosine lobe + soft cabin bounce
  vec3 toWin = vPodWorldPos - uGiWindowPos;
  float winDistSq = max(dot(toWin, toWin), 0.0064);
  float winInvDist = inversesqrt(winDistSq);
  vec3 fromWinDir = toWin * winInvDist;
  float apertureCone = clamp(dot(fromWinDir, uGiWindowNormal) * 0.70 + 0.30, 0.0, 1.0);
  float winSurfFace = clamp(dot(podWorldN, -fromWinDir) * 0.65 + 0.35, 0.0, 1.0);
  float winAtten = 0.78 / (0.46 + 0.78 * winDistSq);
  float windowBasis = (apertureCone * winSurfFace * winAtten + 0.048 * apertureCone) * uMatGiScale;

  float windowOpenGain = 1.0 - 0.86 * clamp(uGiCurtainClose, 0.0, 1.0);

  // Subtle nocturnal dark-floor lift (hemi-shaded so dark titanium ribs & walnut walls retain tactile separation!)
  float hemiFloor = 0.72 + 0.28 * (podWorldN.y * 0.5 + 0.5);
  vec3 podDualGI = (
    lampBasis * uGiLampLevel * uGiLampColor +
    windowBasis * windowOpenGain * uGiWindowColor +
    0.036 * hemiFloor * uGiNightFloor
  ) * podAO;

  irradiance += podDualGI * PI;

  // Soft indirect specular bounce (fast multiply/sqrt — 0 pow() calls!)
  vec3 podReflW = reflect(-podWorldV, podWorldN);
  float sl = clamp(dot(podReflW, lampDir) * 0.5 + 0.5, 0.0, 1.0);
  float specLampAlign = sl * sl * sl;
  float sw = clamp(dot(podReflW, -fromWinDir) * 0.5 + 0.5, 0.0, 1.0);
  float specWinAlign = sw * sw * sqrt(sw);
  vec3 podSpecBounce = (
    uGiLampColor * uGiLampLevel * (0.16 + 0.55 * specLampAlign) * lampAtten +
    uGiWindowColor * windowOpenGain * (0.16 + 0.50 * specWinAlign) * winAtten +
    uGiNightFloor * 0.022
  ) * podAO;
  radiance += podSpecBounce;
`;

const POD_GI_INJECT_AFTER_END = /* glsl */ `
  float directCrease = mix(0.40, 1.0, podAO);
  reflectedLight.directDiffuse *= directCrease;
  reflectedLight.directSpecular *= mix(0.30, 1.0, podAO);

  float podTheta = uGiPhase * 6.28318530718;
  float curtainPass = 1.0 - 0.94 * clamp(uGiCurtainClose, 0.0, 1.0);

  // Velvety Charlie-style microfiber grazing rim sheen (0 pow() calls!)
  if (uMatSheenBoost > 0.05) {
    float g = 1.0 - clamp(dot(geometryNormal, geometryViewDir), 0.0, 1.0);
    float graze = g * g * g;
    reflectedLight.indirectDiffuse += podDualGI * (0.28 + 0.72 * diffuseColor.rgb) * graze * uMatSheenBoost * 0.72;
  }

  // Mode 1 (abyss): Dynamic m=2,3,5 underwater caustics projected onto curved hull ceiling, ribs & duvet
  if (uGiMode == 1 && uGiCausticStrength > 0.001 && curtainPass > 0.01) {
    vec2 caustProj = vec2(vPodWorldPos.x * 1.45, vPodWorldPos.z * 1.25 - vPodWorldPos.y * 0.55);
    float cWeb = evalPodInteriorCaustics(caustProj, podTheta);
    float upperArchBoost = 1.0 + 1.15 * smoothstep(0.92, 1.55, vPodWorldPos.y);
    float ceilingAndBedMask = clamp(0.48 + 0.52 * abs(podWorldN.y), 0.0, 1.0) * apertureCone * upperArchBoost;
    vec3 causticLight = vec3(0.09, 0.34, 0.38) * cWeb * ceilingAndBedMask * uGiCausticStrength * curtainPass * podAO;
    reflectedLight.indirectDiffuse += causticLight * (0.42 + 0.58 * diffuseColor.rgb);
  }

  // Mode 2 (train): Periodic 15s/30s passing 2000K platform signal lantern sweeping across carriage ceiling & wall
  if (uGiMode == 2 && uGiSweepStrength > 0.001 && curtainPass > 0.01) {
    vec3 sweepBeamDir = normalize(vec3(sin(uGiSweepAzimuth), 0.36, 0.92));
    float bDot = clamp(dot(fromWinDir, sweepBeamDir), 0.0, 1.0);
    float b2 = bDot * bDot;
    float beamHit = b2 * b2 * bDot * sqrt(bDot);
    float surfCatch = clamp(dot(podWorldN, -sweepBeamDir) * 0.55 + 0.45, 0.0, 1.0);
    vec3 lantern2000K = vec3(0.96, 0.56, 0.21);
    vec3 sweepCol = lantern2000K * beamHit * surfCatch * uGiSweepStrength * curtainPass * podAO;
    reflectedLight.indirectDiffuse += sweepCol * (0.28 + 0.72 * diffuseColor.rgb);
    reflectedLight.indirectSpecular += sweepCol * 0.22;
  }

  // Mode 4 (tent): Warm 1600K dying campfire ember Subsurface Scattering (SSS) + subtle lantern canvas translucency
  if (uMatSssWeight > 0.001) {
    vec3 toEmber = uGiEmberPos - vPodWorldPos;
    float emberDistSq = max(dot(toEmber, toEmber), 0.01);
    vec3 emberDir = toEmber * inversesqrt(emberDistSq);
    float backFace = clamp(dot(-podWorldN, emberDir) * 0.65 + 0.35, 0.0, 1.0);
    float vt = clamp(dot(-podWorldV, emberDir), 0.0, 1.0);
    float viewThru = 0.45 + 0.55 * (vt * vt);
    float emberFalloff = 1.0 / (0.45 + 0.32 * emberDistSq);
    vec3 ember1600K = vec3(0.95, 0.28, 0.08);
    vec3 sssGlow = ember1600K * backFace * viewThru * emberFalloff * uGiEmberStrength * uMatSssWeight * 0.36;
    sssGlow += uGiLampColor * uGiLampLevel * lampAtten * 0.07 * uMatSssWeight;
    reflectedLight.indirectDiffuse += sssGlow * (0.30 + 0.70 * diffuseColor.rgb);
  }
`;

// Zero-extra-fetch packed ORM micro-AO + anti-sparkle roughness floor (>= 0.22, NO slow dFdx/dFdy quad stalls!)
const POD_ROUGHNESS_AND_AO_SNIPPET = /* glsl */ `
#include <roughnessmap_fragment>
roughnessFactor = max( roughnessFactor, 0.22 );
float podMicroAO = 1.0;
#ifdef USE_ROUGHNESSMAP
  podMicroAO = mix( 1.0, texelRoughness.r, uMatMicroAo );
#endif
`;

export interface PodMaterialOptions {
  variantKey?: string;
  sssWeight?: number;
  sheenBoost?: number;
  giScale?: number;
  microAoIntensity?: number;
  gpuTentBreeze?: boolean;
  uvRepeat?: readonly [number, number];
  directUniforms?: DirectEyeSafeUniforms;
}

const FALLBACK_DIRECT_UNIFORMS = createDirectEyeSafeUniforms();

/**
 * Attaches Dual-Basis Soft GI + Analytic Contact AO + Instancing + Zero-Clone UV Repeat +
 * Zero-Extra-Fetch ORM Micro-AO + Direct-to-Screen AgX-Night Eye-Safe hook onto MeshStandardMaterial/MeshPhysicalMaterial.
 */
export function enhancePodPhysicalMaterial<T extends THREE.MeshStandardMaterial>(
  mat: T,
  gi: PodGIUniforms,
  opts: PodMaterialOptions = {}
): T {
  const sssWeight = opts.sssWeight ?? 0.0;
  const sheenBoost = opts.sheenBoost ?? 0.0;
  const giScale = opts.giScale ?? 1.0;
  const microAo = opts.microAoIntensity ?? 0.45;
  const gpuTentBreeze = Boolean(opts.gpuTentBreeze);
  const uvRepX = opts.uvRepeat?.[0] ?? 1.0;
  const uvRepY = opts.uvRepeat?.[1] ?? 1.0;
  const directUniforms = opts.directUniforms ?? FALLBACK_DIRECT_UNIFORMS;

  // Permutation-only cache key: collapses 20-36 redundant programs/pod -> ~1-2 shared programs!
  mat.customProgramCacheKey = () =>
    `abyss-pod-gi-v5-${mat.type}-${gpuTentBreeze ? 'breeze' : 'std'}`;

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, gi, directUniforms);
    shader.uniforms.uMatSssWeight = { value: sssWeight };
    shader.uniforms.uMatSheenBoost = { value: sheenBoost };
    shader.uniforms.uMatGiScale = { value: giScale };
    shader.uniforms.uMatMicroAo = { value: microAo };
    shader.uniforms.uPodUvRepeat = { value: new THREE.Vector2(uvRepX, uvRepY) };

    const vertHeader = gpuTentBreeze
      ? `#include <common>
varying vec3 vPodWorldPos;
varying vec3 vPodWorldNormal;
uniform vec2 uPodUvRepeat;
uniform float uGiPhase;
uniform float uGiTentBreezeAmp;`
      : `#include <common>
varying vec3 vPodWorldPos;
varying vec3 vPodWorldNormal;
uniform vec2 uPodUvRepeat;`;

    const uvRepeatInject = `#include <uv_vertex>
      #ifdef USE_MAP
        vMapUv *= uPodUvRepeat;
      #endif
      #ifdef USE_NORMALMAP
        vNormalMapUv *= uPodUvRepeat;
      #endif
      #ifdef USE_ROUGHNESSMAP
        vRoughnessMapUv *= uPodUvRepeat;
      #endif
      #ifdef USE_AOMAP
        vAoMapUv *= uPodUvRepeat;
      #endif`;

    const vertDisplace = gpuTentBreeze
      ? `#include <begin_vertex>
        if (uGiTentBreezeAmp > 0.00005) {
          float bBelly = max(0.0, sin(clamp((transformed.y - 0.12) / 1.24, 0.0, 1.0) * 3.14159265));
          float bTheta = uGiPhase * 6.28318530718;
          float bWave = sin(bTheta * 2.0 + transformed.z * 2.4 + transformed.x * 1.8) * uGiTentBreezeAmp * bBelly;
          transformed.x += (transformed.x < 0.0 ? 1.0 : -1.0) * bWave * 0.7;
          transformed.y += bWave;
        }`
      : `#include <begin_vertex>`;

    const worldPosInject = `#include <project_vertex>
        vec4 podWp4 = vec4( transformed, 1.0 );
        vec3 podObjN = objectNormal;
        #ifdef USE_INSTANCING
          podWp4 = instanceMatrix * podWp4;
          podObjN = mat3( instanceMatrix ) * podObjN;
        #endif
        podWp4 = modelMatrix * podWp4;
        vPodWorldPos = podWp4.xyz;
        vPodWorldNormal = normalize( mat3( modelMatrix ) * podObjN );`;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', vertHeader)
      .replace('#include <uv_vertex>', uvRepeatInject)
      .replace('#include <begin_vertex>', vertDisplace)
      .replace('#include <project_vertex>', worldPosInject);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${POD_GI_PARS_FRAGMENT}`)
      .replace('#include <roughnessmap_fragment>', POD_ROUGHNESS_AND_AO_SNIPPET)
      .replace(
        '#include <lights_fragment_end>',
        `${POD_GI_INJECT_BEFORE_END}\n#include <lights_fragment_end>\n${POD_GI_INJECT_AFTER_END}`
      )
      .replace(
        '#include <dithering_fragment>',
        `#include <dithering_fragment>
        if (uDirectOutput > 0.5) {
          gl_FragColor.rgb = applyDirectEyeSafeOutput(gl_FragColor.rgb, gl_FragCoord.xy);
        }`
      );
  };

  return mat;
}

/**
 * Lightweight direct-to-screen eye-safe hook for MeshBasicMaterial (clocks, gauges, LEDs,
 * bulb filaments, telemetry decals) so they obey dimming, Eye-Blink fade, blue-clamp,
 * AgX-Night tone curve, and IGN dithering in 0-FBO eco/balanced tiers!
 */
export function applyDirectEyeSafeHook<T extends THREE.Material>(
  mat: T,
  directUniforms: DirectEyeSafeUniforms,
  opts?: { isAdditiveHalo?: boolean }
): T {
  const isHalo = Boolean(opts?.isAdditiveHalo);
  mat.customProgramCacheKey = () => `abyss-basic-direct-v5-${mat.type}-${isHalo ? 'halo' : 'std'}`;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, directUniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${DIRECT_EYESAFE_PARS_GLSL}`)
      .replace(
        '#include <dithering_fragment>',
        isHalo
          ? `#include <dithering_fragment>
             if (uDirectOutput > 0.5) {
               float haloGain = clamp(uEyeDimming * uBlinkGain, 0.0, 1.0) * smoothstep(0.24, 0.42, uEyeDimming) * step(0.5, uQualityTier);
               gl_FragColor.rgb *= haloGain;
             } else {
               discard;
             }`
          : `#include <dithering_fragment>
             if (uDirectOutput > 0.5) {
               gl_FragColor.rgb = applyDirectEyeSafeOutput(gl_FragColor.rgb, gl_FragCoord.xy);
             }`
      );
  };
  return mat;
}

// -----------------------------------------------------------------------------
// High-Craft Zero-Clone Pod PBR Material Constructors (Shared MeshStandardMaterial)
// -----------------------------------------------------------------------------

export function makeFabricMaterial(
  lib: PodPbrTextureLibrary,
  gi: PodGIUniforms,
  params: {
    key: string;
    color: number | string;
    sheenColor?: number | string;
    roughness?: number;
    repeat?: number;
    normalScale?: number;
    sssWeight?: number;
    gpuTentBreeze?: boolean;
    side?: THREE.Side;
  }
): THREE.MeshStandardMaterial {
  const rep = params.repeat ?? 7;
  const baseCol = new THREE.Color(params.color);

  const mat = new THREE.MeshStandardMaterial({
    color: baseCol,
    roughness: params.roughness ?? 0.90,
    metalness: 0.0,
    normalMap: lib.fabricNormal,
    normalScale: new THREE.Vector2(params.normalScale ?? 0.42, params.normalScale ?? 0.42),
    roughnessMap: lib.fabricOrm,
    side: params.side ?? THREE.FrontSide
  });

  return enhancePodPhysicalMaterial(mat, gi, {
    variantKey: `fabric-${params.key}`,
    sssWeight: params.sssWeight ?? 0.0,
    sheenBoost: 0.72,
    microAoIntensity: 0.45,
    gpuTentBreeze: params.gpuTentBreeze,
    uvRepeat: [rep, rep],
    directUniforms: lib.directUniforms
  });
}

export function makeWalnutMaterial(
  lib: PodPbrTextureLibrary,
  gi: PodGIUniforms,
  params?: { key?: string; tint?: number | string; repeatX?: number; repeatY?: number; roughness?: number }
): THREE.MeshStandardMaterial {
  const rx = params?.repeatX ?? 5.5;
  const ry = params?.repeatY ?? 6.5;

  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(params?.tint ?? 0xd8c4b4),
    map: lib.walnutAlbedo,
    normalMap: lib.walnutNormal,
    normalScale: new THREE.Vector2(0.05, 0.05),
    roughnessMap: lib.walnutOrm,
    roughness: params?.roughness ?? 0.68,
    metalness: 0.0
  });

  return enhancePodPhysicalMaterial(mat, gi, {
    variantKey: `walnut-${params?.key ?? 'std'}`,
    sheenBoost: 0.0,
    microAoIntensity: 0.42,
    uvRepeat: [rx, ry],
    directUniforms: lib.directUniforms
  });
}

export function makeTitaniumMaterial(
  lib: PodPbrTextureLibrary,
  gi: PodGIUniforms,
  params?: { key?: string; color?: number | string; roughness?: number; metalness?: number; repeat?: number }
): THREE.MeshStandardMaterial {
  const rep = params?.repeat ?? 4.0;

  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(params?.color ?? 0x2c363d),
    roughness: Math.max(0.28, params?.roughness ?? 0.42),
    metalness: params?.metalness ?? 0.70,
    normalMap: lib.titaniumNormal,
    normalScale: new THREE.Vector2(0.14, 0.14),
    roughnessMap: lib.titaniumOrm
  });

  return enhancePodPhysicalMaterial(mat, gi, {
    variantKey: `ti-${params?.key ?? 'std'}`,
    sheenBoost: 0.0,
    giScale: 1.18,
    microAoIntensity: 0.40,
    uvRepeat: [rep, rep],
    directUniforms: lib.directUniforms
  });
}

export function makeBrassMaterial(
  lib: PodPbrTextureLibrary,
  gi: PodGIUniforms,
  params?: { key?: string; color?: number | string; roughness?: number }
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(params?.color ?? 0xc2924c),
    roughness: Math.max(0.24, params?.roughness ?? 0.28),
    metalness: 0.85,
    normalMap: lib.brassNormal,
    normalScale: new THREE.Vector2(0.28, 0.28),
    roughnessMap: lib.brassOrm
  });

  return enhancePodPhysicalMaterial(mat, gi, {
    variantKey: `brass-${params?.key ?? 'std'}`,
    sheenBoost: 0.0,
    giScale: 1.25,
    microAoIntensity: 0.35,
    uvRepeat: [3, 3],
    directUniforms: lib.directUniforms
  });
}

export function makeLeatherMaterial(
  lib: PodPbrTextureLibrary,
  gi: PodGIUniforms,
  params?: { key?: string; color?: number | string; roughness?: number; repeat?: number; sheenBoost?: number }
): THREE.MeshStandardMaterial {
  const rep = params?.repeat ?? 3.5;
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(params?.color ?? 0x232d2a),
    roughness: params?.roughness ?? 0.84,
    metalness: 0.0,
    normalMap: lib.leatherNormal,
    normalScale: new THREE.Vector2(0.68, 0.68),
    roughnessMap: lib.leatherOrm
  });

  return enhancePodPhysicalMaterial(mat, gi, {
    variantKey: `leather-${params?.key ?? 'std'}`,
    sheenBoost: params?.sheenBoost ?? 0.62,
    microAoIntensity: 0.72,
    uvRepeat: [rep, rep],
    directUniforms: lib.directUniforms
  });
}

export function makePerforatedMetalMaterial(
  lib: PodPbrTextureLibrary,
  gi: PodGIUniforms,
  params?: { key?: string; color?: number | string; roughness?: number; metalness?: number; repeat?: number }
): THREE.MeshStandardMaterial {
  const rep = params?.repeat ?? 6.0;
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(params?.color ?? 0x222b32),
    roughness: Math.max(0.32, params?.roughness ?? 0.44),
    metalness: params?.metalness ?? 0.68,
    normalMap: lib.perforatedNormal,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughnessMap: lib.perforatedOrm
  });

  return enhancePodPhysicalMaterial(mat, gi, {
    variantKey: `perf-${params?.key ?? 'std'}`,
    sheenBoost: 0.0,
    giScale: 1.12,
    microAoIntensity: 0.85,
    uvRepeat: [rep, rep],
    directUniforms: lib.directUniforms
  });
}

export function makeKnurledBrassMaterial(
  lib: PodPbrTextureLibrary,
  gi: PodGIUniforms,
  params?: { key?: string; color?: number | string; roughness?: number; repeat?: number }
): THREE.MeshStandardMaterial {
  const rep = params?.repeat ?? 4.0;
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(params?.color ?? 0xc8954c),
    roughness: Math.max(0.24, params?.roughness ?? 0.30),
    metalness: 0.86,
    normalMap: lib.knurledBrassNormal,
    normalScale: new THREE.Vector2(0.62, 0.62),
    roughnessMap: lib.knurledBrassOrm
  });

  return enhancePodPhysicalMaterial(mat, gi, {
    variantKey: `knurl-${params?.key ?? 'std'}`,
    sheenBoost: 0.0,
    giScale: 1.25,
    microAoIntensity: 0.65,
    uvRepeat: [rep, rep],
    directUniforms: lib.directUniforms
  });
}

export function makeCedarMaterial(
  lib: PodPbrTextureLibrary,
  gi: PodGIUniforms,
  params?: { key?: string; tint?: number | string; repeatX?: number; repeatY?: number; roughness?: number }
): THREE.MeshStandardMaterial {
  const rx = params?.repeatX ?? 4.0;
  const ry = params?.repeatY ?? 4.0;
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(params?.tint ?? 0xc8b29b),
    map: lib.cedarAlbedo,
    normalMap: lib.cedarNormal,
    normalScale: new THREE.Vector2(0.18, 0.18),
    roughnessMap: lib.cedarOrm,
    roughness: params?.roughness ?? 0.64,
    metalness: 0.0
  });

  return enhancePodPhysicalMaterial(mat, gi, {
    variantKey: `cedar-${params?.key ?? 'std'}`,
    sheenBoost: 0.0,
    microAoIntensity: 0.55,
    uvRepeat: [rx, ry],
    directUniforms: lib.directUniforms
  });
}

export function makeCeramicMaterial(
  gi: PodGIUniforms,
  color: number | string = 0x423a33,
  roughness = 0.28,
  directUniforms?: DirectEyeSafeUniforms
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(color),
    roughness: Math.max(0.22, roughness),
    metalness: 0.04
  });

  return enhancePodPhysicalMaterial(mat, gi, {
    variantKey: 'ceramic',
    sheenBoost: 0.0,
    directUniforms
  });
}

/**
 * Single-quad additive warm 1950K lamp halation sprite replacing 2 fullscreen RGBA16F bloom passes
 * on default balanced tier! Auto-hides on eco, dim mode, or ultra (where real HDR Micro-Bloom runs).
 */
export function createWarmLampHalo(
  lib: PodPbrTextureLibrary,
  opts?: { color?: number | string; radius?: number; maxOpacity?: number }
): { mesh: THREE.Mesh; setIntensity: (lampLevel: number) => void; dispose: () => void } {
  const radius = opts?.radius ?? 0.22;
  const maxOp = opts?.maxOpacity ?? 0.24;
  const col = new THREE.Color(opts?.color ?? 0xff9436);

  const geom = new THREE.PlaneGeometry(radius * 2, radius * 2);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    uniforms: {
      ...lib.directUniforms,
      uHaloTex: { value: lib.lampHaloTexture },
      uHaloColor: { value: col },
      uHaloAlpha: { value: maxOp * 0.45 }
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        // Camera-facing billboard in view space so halo always frames the bulb cleanly
        vec4 mvCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        mvCenter.xy += position.xy;
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec2 vUv;
      uniform sampler2D uHaloTex;
      uniform vec3 uHaloColor;
      uniform float uHaloAlpha;
      uniform float uDirectOutput;
      uniform float uQualityTier;
      uniform float uEyeDimming;
      uniform float uBlinkGain;
      void main() {
        if (uDirectOutput < 0.5 || uQualityTier < 0.5 || uEyeDimming <= 0.25) discard;
        float a = texture2D(uHaloTex, vUv).a * uHaloAlpha * clamp(uEyeDimming * uBlinkGain, 0.0, 1.0);
        if (a < 0.002) discard;
        gl_FragColor = vec4(uHaloColor * a, a);
      }
    `
  });

  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = 'warm-lamp-halo';
  mesh.renderOrder = 4;

  return {
    mesh,
    setIntensity: (lampLevel: number) => {
      const clamped = Math.max(0, Math.min(1, lampLevel));
      mat.uniforms.uHaloAlpha!.value = maxOp * clamped;
      mesh.visible = clamped > 0.02;
    },
    dispose: () => {
      geom.dispose();
      mat.dispose();
    }
  };
}

/**
 * Leak-proof disposal for an entire pod Group:
 * disposes geometries, InstancedMesh GPU buffers, materials, and non-shared per-material textures
 * while never disposing shared PodPbrTextureLibrary maps.
 */
export function disposePodObject3D(root: THREE.Object3D): void {
  const seenGeoms = new Set<THREE.BufferGeometry>();
  const seenMats = new Set<THREE.Material>();
  const seenTex = new Set<THREE.Texture>();

  const disposeIfOwned = (tex: unknown) => {
    if (tex instanceof THREE.Texture && !tex.userData?.isSharedLibraryTexture && !seenTex.has(tex)) {
      seenTex.add(tex);
      tex.dispose();
    }
  };

  root.traverse((obj) => {
    if (obj instanceof THREE.InstancedMesh) {
      obj.dispose();
    }
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry && !seenGeoms.has(mesh.geometry)) {
      seenGeoms.add(mesh.geometry);
      mesh.geometry.dispose();
    }
    const mats = Array.isArray(mesh.material)
      ? mesh.material
      : mesh.material
        ? [mesh.material]
        : [];
    for (const m of mats) {
      if (!seenMats.has(m)) {
        seenMats.add(m);
        const owned = m.userData?.ownedTextures as THREE.Texture[] | undefined;
        if (owned) {
          for (const t of owned) disposeIfOwned(t);
        }
        const std = m as THREE.MeshStandardMaterial;
        disposeIfOwned(std.map);
        disposeIfOwned(std.emissiveMap);
        disposeIfOwned(std.normalMap);
        disposeIfOwned(std.roughnessMap);
        disposeIfOwned(std.aoMap);
        m.dispose();
      }
    }
  });
}

// -----------------------------------------------------------------------------
// Diegetic Bedside 1900K Micro-Glow Digital Clock (Zero Per-Frame Redraw OR GC!)
// -----------------------------------------------------------------------------

export class BedsideClockDisplay {
  public readonly texture: THREE.CanvasTexture;
  public readonly material: THREE.MeshBasicMaterial;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private lastMode: RoomPropsState['clockMode'] | '' = '';
  private lastText = '';
  private lastTag = '';

  constructor(directUniforms?: DirectEyeSafeUniforms) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 256;
    this.canvas.height = 128;
    this.ctx = this.canvas.getContext('2d');

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.anisotropy = 4;

    this.material = new THREE.MeshBasicMaterial({
      map: this.texture,
      toneMapped: false
    });
    if (directUniforms) {
      applyDirectEyeSafeHook(this.material, directUniforms);
    }

    this.update('wall', '23:00', 'S1 入睡');
  }

  public update(
    clockMode: RoomPropsState['clockMode'],
    clockText = '23:00',
    stageTag = 'S1 入睡'
  ): void {
    const safeText = clockText && clockText.length > 0 ? clockText : '23:00';
    const safeTag = stageTag && stageTag.length > 0 ? stageTag : 'S1 入睡';

    // Zero-allocation scalar equality check!
    if (clockMode === this.lastMode && safeText === this.lastText && safeTag === this.lastTag) {
      return;
    }
    this.lastMode = clockMode;
    this.lastText = safeText;
    this.lastTag = safeTag;

    const ctx = this.ctx;
    if (!ctx) return;

    const w = this.canvas.width;
    const h = this.canvas.height;
    const displayTag = clockMode === 'countdown' ? `${safeTag} · 倒计` : safeTag;

    ctx.fillStyle = '#070504';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(218, 132, 48, 0.22)';
    ctx.lineWidth = 3;
    ctx.strokeRect(5, 5, w - 10, h - 10);

    if (clockMode === 'off') {
      ctx.fillStyle = 'rgba(218, 128, 42, 0.36)';
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.5, 4.5, 0, Math.PI * 2);
      ctx.fill();
      this.texture.needsUpdate = true;
      return;
    }

    ctx.fillStyle = 'rgba(225, 132, 42, 0.16)';
    const pillX = 20;
    const pillY = 14;
    const pillW = w - 40;
    const pillH = 26;
    ctx.beginPath();
    ctx.roundRect(pillX, pillY, pillW, pillH, 8);
    ctx.fill();

    ctx.fillStyle = '#EE963C';
    ctx.beginPath();
    ctx.arc(pillX + 14, pillY + pillH * 0.5, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#DFA05A';
    ctx.font = '600 15px "SF Pro Display", "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(displayTag.slice(0, 14), pillX + 26, pillY + pillH * 0.5 + 1);

    const displayDigits = clockMode === 'countdown' && safeText === '23:00' ? '07:10' : safeText;
    ctx.save();
    ctx.shadowColor = 'rgba(242, 138, 38, 0.55)';
    ctx.shadowBlur = 10;
    ctx.fillStyle = '#F6A147';
    ctx.font = '700 56px "JetBrains Mono", "SF Mono", "Consolas", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(displayDigits, w * 0.5, h * 0.69);
    ctx.restore();

    this.texture.needsUpdate = true;
  }

  public dispose(): void {
    this.texture.dispose();
    this.material.dispose();
  }
}

/**
 * Single-draw-call merged 30.0s periodic rising tea/coffee steam wisps (reduces 5 draw calls -> 1!).
 */
export interface PeriodicSteamHandle {
  group: THREE.Group;
  update: (phase: number, lampLevel: number) => void;
  dispose: () => void;
}

export function createPeriodicMugSteam(
  wispCount = 5,
  directUniforms?: DirectEyeSafeUniforms
): PeriodicSteamHandle {
  const group = new THREE.Group();
  const sharedDirect = directUniforms ?? FALLBACK_DIRECT_UNIFORMS;

  const vert = /* glsl */ `
    attribute float aSeed;
    uniform float uPhase;
    varying vec2 vUv;
    varying float vSeed;
    void main() {
      vUv = uv;
      vSeed = aSeed;
      float theta = uPhase * 6.28318530718;
      vec3 p = position;
      float h = uv.y;
      p.x += sin(theta * 2.0 + h * 5.2 + aSeed) * (0.004 + 0.014 * h);
      p.z += cos(theta * 2.0 + h * 4.6 + aSeed * 1.7) * (0.004 + 0.012 * h);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    }
  `;

  const frag = /* glsl */ `
    precision highp float;
    uniform float uPhase;
    uniform float uOpacity;
    uniform vec3 uTint;
    uniform float uDirectOutput;
    uniform float uEyeDimming;
    uniform float uBlinkGain;
    varying vec2 vUv;
    varying float vSeed;
    void main() {
      float theta = uPhase * 6.28318530718;
      float scroll = fract(vUv.y * 1.35 - uPhase * 2.0 + vSeed * 0.37);
      float puff = sin(scroll * 3.14159265);
      float xFade = pow(max(0.0, 1.0 - abs(vUv.x * 2.0 - 1.0)), 1.8);
      float yFade = smoothstep(0.0, 0.22, vUv.y) * smoothstep(1.0, 0.32, vUv.y);
      float breath = 0.82 + 0.18 * cos(theta + vSeed * 2.1);
      float gain = uDirectOutput > 0.5 ? clamp(uEyeDimming * uBlinkGain, 0.0, 1.0) : 1.0;
      float alpha = puff * puff * xFade * yFade * breath * uOpacity * gain;
      if (alpha < 0.002) discard;
      gl_FragColor = vec4(uTint * gain, alpha);
    }
  `;

  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < wispCount; i++) {
    const plane = new THREE.PlaneGeometry(0.046, 0.145, 3, 14).toNonIndexed();
    plane.translate(0, 0.072, 0);
    plane.rotateY((i / wispCount) * Math.PI);
    plane.translate(Math.cos(i * 2.4) * 0.006, 0, Math.sin(i * 2.4) * 0.006);

    const vCount = plane.getAttribute('position').count;
    const seeds = new Float32Array(vCount);
    seeds.fill(i * 1.618 + 0.5);
    plane.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
    parts.push(plane);
  }

  const mergedGeom = (parts.length > 1 ? mergeGeometries(parts, false) : parts[0]) ?? parts[0]!;
  if (parts.length > 1) {
    for (const p of parts) {
      if (p !== mergedGeom) p.dispose();
    }
  }

  const mat = new THREE.ShaderMaterial({
    vertexShader: vert,
    fragmentShader: frag,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
    uniforms: {
      ...sharedDirect,
      uPhase: { value: 0 },
      uOpacity: { value: 0.13 },
      uTint: { value: new THREE.Color(0.86, 0.66, 0.48) }
    }
  });

  const mesh = new THREE.Mesh(mergedGeom, mat);
  mesh.name = 'periodic-mug-steam';
  group.add(mesh);

  return {
    group,
    update: (phase: number, lampLevel: number) => {
      mat.uniforms.uPhase!.value = phase;
      mat.uniforms.uOpacity!.value = 0.06 + 0.13 * lampLevel;
    },
    dispose: () => {
      mergedGeom.dispose();
      mat.dispose();
    }
  };
}
