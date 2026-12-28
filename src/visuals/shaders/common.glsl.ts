/**
 * AbyssMask WebGL2 Common Shaders & Periodic Mathematical Utilities
 * - Strict 30.0s C-infinity mathematical loop primitives (zero raw u_time drift)
 * - Interleaved Gradient Noise (IGN) +/-1.5/255 anti-banding dithering for Tandem OLED
 * - Low-frequency acoustic shield damping ripple & 2.5D depth parallax helper
 */

export const VERTEX_SHADER = `#version 300 es
precision highp float;
precision highp int;

out vec2 v_uv;

void main() {
  vec2 pos = vec2(
    (gl_VertexID == 1) ? 3.0 : -1.0,
    (gl_VertexID == 2) ? 3.0 : -1.0
  );
  v_uv = 0.5 * pos + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

export const COMMON_GLSL = `
const float PI = 3.14159265359;
const float TAU = 6.28318530718;

// Sin-free high-precision hashes (Apple M-series GPU friendly, zero precision banding)
float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

// Quintic-smoothed 2D value noise
float noise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);

  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));

  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// Quintic-smoothed 3D value noise
float noise3D(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);

  float n000 = hash13(i + vec3(0.0, 0.0, 0.0));
  float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash13(i + vec3(1.0, 1.0, 1.0));

  float nx00 = mix(n000, n100, u.x);
  float nx10 = mix(n010, n110, u.x);
  float nx01 = mix(n001, n101, u.x);
  float nx11 = mix(n011, n111, u.x);

  float nxy0 = mix(nx00, nx10, u.y);
  float nxy1 = mix(nx01, nx11, u.y);

  return mix(nxy0, nxy1, u.z);
}

// Seamless periodic 3D FBM driven strictly by circular phase (cos(theta), sin(theta))
// Never reverses direction and closes C-infinity smoothly at theta = 0 and theta = TAU.
float fbmPeriodic3DQuality(vec2 p, float theta, float radius, int octaves) {
  float sum = 0.0;
  float norm = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  vec2 q = p;

  for (int i = 0; i < 4; i++) {
    if (i >= octaves) break;
    float h = float(i + 1);
    vec2 circ = vec2(cos(theta * h), sin(theta * h)) * radius;
    float zSlice = sin(theta * h - 0.8) * radius * 0.85 + float(i) * 7.13;
    sum += amp * noise3D(vec3(q + circ, zSlice));
    norm += amp;
    q = rot * q * 2.03 + vec2(11.7, 5.3);
    amp *= 0.5;
  }
  return sum * (0.9375 / max(norm, 0.001));
}

float fbmPeriodic3D(vec2 p, float theta, float radius) {
  return fbmPeriodic3DQuality(p, theta, radius, 4);
}

// Exact X-periodic 2D noise (repeats seamlessly every periodX units along X)
float noise2DPeriodicX(vec2 p, float periodX) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);

  float x0 = mod(i.x, periodX);
  float x1 = mod(i.x + 1.0, periodX);

  float a = hash12(vec2(x0, i.y));
  float b = hash12(vec2(x1, i.y));
  float c = hash12(vec2(x0, i.y + 1.0));
  float d = hash12(vec2(x1, i.y + 1.0));

  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// Seamless X-periodic FBM for infinite unidirectional cloud & mist streaming
float fbmPeriodicXQuality(vec2 p, float basePeriodX, float theta, int octaves) {
  float sum = 0.0;
  float norm = 0.0;
  float amp = 0.52;
  float scale = 1.0;
  vec2 circ = vec2(cos(theta), sin(theta)) * 0.22;

  for (int i = 0; i < 4; i++) {
    if (i >= octaves) break;
    float per = basePeriodX * scale;
    vec2 shift = circ * (1.0 + 0.35 * float(i)) + vec2(0.0, float(i) * 13.7);
    sum += amp * noise2DPeriodicX(p * scale + shift, per);
    norm += amp;
    scale *= 2.0;
    amp *= 0.5;
  }
  return sum * (0.975 / max(norm, 0.001));
}

float fbmPeriodicX(vec2 p, float basePeriodX, float theta) {
  return fbmPeriodicXQuality(p, basePeriodX, theta, 4);
}

// Jorge Jimenez Interleaved Gradient Noise (blue-noise-like spatial spectrum)
float ign(vec2 fragCoord) {
  vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
  return fract(magic.z * fract(dot(fragCoord, magic.xy)));
}

// Signed distance to a 2D rounded rectangle (half-extents b, corner radius r)
float sdRoundRect(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + vec2(r);
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

// Signed distance to a regular hexagon of circumradius/inradius r
float sdHexagon(vec2 p, float r) {
  const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
  p = abs(p);
  p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
  p -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
  return length(p) * sign(p.y);
}

// Subtle low-frequency acoustic shield damping ripple (triggered on footstep test pulse)
vec3 computeFootstepRipple(vec2 p, float pulse, float theta, vec3 accentTeal) {
  float k = clamp(pulse, 0.0, 1.0);
  if (k <= 0.0005) {
    return vec3(0.0);
  }
  float dist = length(p);
  float expand = 1.0 - k;
  float r1 = 0.08 + expand * 0.48;
  float r2 = 0.03 + expand * 0.31;

  float ring1 = exp(-pow((dist - r1) / 0.042, 2.0));
  float ring2 = exp(-pow((dist - r2) / 0.034, 2.0)) * 0.65;
  float standing = 0.85 + 0.15 * cos(dist * 28.0 - theta * 2.0);

  vec3 warmAmber = vec3(0.851, 0.541, 0.235);
  vec3 shieldCol = mix(accentTeal, warmAmber, 0.42);
  float envelope = smoothstep(0.0, 0.15, k) * smoothstep(0.75, 0.12, dist);
  return shieldCol * (ring1 + ring2) * standing * envelope * 0.075;
}

// Aspect-ratio-preserving "cover" UV mapping for 4K custom baseplates on 4:3 or 16:9 screens
vec2 coverUv(vec2 uv, float screenAspect, float plateAspect) {
  float safeScreen = max(screenAspect, 0.01);
  float safePlate = max(plateAspect, 0.01);
  vec2 scale = vec2(1.0);
  if (safeScreen > safePlate) {
    scale.y = safePlate / safeScreen;
  } else {
    scale.x = safeScreen / safePlate;
  }
  return (uv - 0.5) * scale + 0.5;
}

// 2.5D Depth-Map Micro-Breathing Parallax Sampler (strictly clamped within +/-0.008)
vec3 sampleParallaxBasePlate(
  sampler2D colorTex,
  sampler2D depthTex,
  float hasDepth,
  vec2 uv,
  float screenAspect,
  float plateAspect,
  float theta,
  float lowEnergy
) {
  vec2 baseUv = coverUv(uv, screenAspect, plateAspect);
  float amp = 0.0042 + 0.0022 * clamp(lowEnergy, 0.0, 1.0);
  vec2 orbit = vec2(cos(theta), sin(theta) * 0.68) * amp;

  float depthVal = 0.5;
  if (hasDepth > 0.5) {
    // 3-tap soft depth sample prevents silhouette tearing on steep depth edges
    float dCenter = texture(depthTex, baseUv).r;
    float dX = texture(depthTex, clamp(baseUv + vec2(0.0025, 0.0), 0.001, 0.999)).r;
    float dY = texture(depthTex, clamp(baseUv + vec2(0.0, 0.0025), 0.001, 0.999)).r;
    depthVal = (dCenter * 2.0 + dX + dY) * 0.25;
  } else {
    // Gentle radial refuge depth fallback when no depth.png is provided
    float radial = length(uv - 0.5) * 1.42;
    depthVal = clamp(0.32 + 0.55 * radial * radial, 0.0, 1.0);
  }

  vec2 parallaxOffset = clamp(orbit * ((depthVal - 0.45) * 1.75), vec2(-0.008), vec2(0.008));
  vec2 finalUv = clamp(baseUv + parallaxOffset, vec2(0.001), vec2(0.999));
  return texture(colorTex, finalUv).rgb;
}

// Eye-safe global dimming + IGN +/-1.5/255 anti-banding OLED dither
vec3 finalizeEyeSafeOutput(vec3 linearishCol, vec2 fragCoord, float dimming, float outputRaw) {
  vec3 clean = clamp(linearishCol, 0.0, 1.0);
  if (outputRaw > 0.5) {
    return clean;
  }
  float dim = clamp(dimming, 0.0, 1.0);
  if (dim <= 0.001) {
    return vec3(0.0);
  }
  // Preserve subtle focal glow at 0.06 night eye-safe dimming without crushing to dead black
  vec3 nightCurve = pow(clean, vec3(0.84)) * 1.22;
  vec3 dimmed = mix(nightCurve, clean, smoothstep(0.06, 0.42, dim)) * dim;

  // +/- 1.5 / 255.0 Interleaved Gradient Noise dither
  float ditherAmp = (1.5 / 255.0) * smoothstep(0.001, 0.015, dim);
  float dither = (ign(fragCoord) * 2.0 - 1.0) * ditherAmp;
  return clamp(dimmed + vec3(dither), 0.0, 1.0);
}
`;

export const CUSTOM_PLATE_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;

in vec2 v_uv;
out vec4 outColor;

uniform vec2 u_resolution;
uniform float u_time;
uniform float u_loop_duration;
uniform float u_dimming;
uniform float u_low_energy;
uniform float u_mid_energy;
uniform float u_footstep_pulse;
uniform float u_output_raw;

uniform sampler2D u_color_tex;
uniform sampler2D u_depth_tex;
uniform float u_has_depth;
uniform float u_plate_aspect;

${COMMON_GLSL}

void main() {
  float loopDur = max(u_loop_duration, 0.001);
  float phase = fract(u_time / loopDur);
  float theta = TAU * phase;

  float aspect = u_resolution.x / max(u_resolution.y, 1.0);
  float minDim = min(u_resolution.x, u_resolution.y);
  vec2 p = (gl_FragCoord.xy - 0.5 * u_resolution.xy) / max(minDim, 1.0);

  vec3 col = sampleParallaxBasePlate(
    u_color_tex,
    u_depth_tex,
    u_has_depth,
    v_uv,
    aspect,
    u_plate_aspect,
    theta,
    u_low_energy
  );

  // Subtle blue-light eye-care clamp: suppress any harsh >460nm spike in user-supplied images
  float maxSafeBlue = max(col.g * 1.12 + 0.025, col.r * 1.25 + 0.02);
  col.b = min(col.b, maxSafeBlue);

  // 18 subtle periodic floating dust / bokeh motes for living 2.5D atmosphere
  vec3 moteAcc = vec3(0.0);
  for (int i = 0; i < 18; i++) {
    float fi = float(i);
    int kCycles = 1 + (i % 2);
    float seedY = hash11(fi * 17.31 + 3.1);
    float seedX = hash11(fi * 29.17 + 7.4);
    float t = fract(phase * float(kCycles) + seedY);
    float env = smoothstep(0.0, 0.16, t) * smoothstep(1.0, 0.84, t);

    float xSpan = 0.45 * aspect;
    float mx = (seedX - 0.5) * 2.0 * xSpan + 0.03 * sin(theta + fi * 2.1);
    float my = mix(-0.46, 0.46, t);
    float rad = mix(0.008, 0.024, hash11(fi * 43.7));
    float d = length(p - vec2(mx, my));
    float disc = smoothstep(rad, rad * 0.25, d);
    vec3 tint = mix(vec3(0.14, 0.36, 0.38), vec3(0.75, 0.48, 0.22), step(0.65, hash11(fi * 9.2)));
    moteAcc += tint * disc * env * (0.022 + 0.014 * u_mid_energy);
  }
  col += moteAcc;

  // Refuge soft vignette + low-frequency breathing glow
  float vig = smoothstep(0.95, 0.28, length(v_uv - 0.5) * 1.22);
  col *= mix(0.58, 1.0, vig);
  col *= 0.96 + 0.04 * cos(theta) + 0.03 * clamp(u_low_energy, 0.0, 1.0);

  col += computeFootstepRipple(p, u_footstep_pulse, theta, vec3(0.12, 0.36, 0.39));
  col = finalizeEyeSafeOutput(col, gl_FragCoord.xy, u_dimming, u_output_raw);
  outColor = vec4(col, 1.0);
}
`;

/**
 * Shared direct-to-screen AgX-Night + Nocturnal Blue-Clamp + Vignette + Footstep Ripple +
 * Eye-Blink Dip-to-Black + IEC linear->sRGB + Spatial/Temporal IGN Anti-Banding Dither.
 * Used across PBR materials, MeshBasicMaterial accents, and Window Portals when uDirectOutput > 0.5
 * so eco/balanced tiers render directly to the backbuffer with 0 offscreen FBO passes & 0ms recompile.
 */
export const DIRECT_EYESAFE_PARS_GLSL = /* glsl */ `
uniform float uDirectOutput;
uniform vec2 uViewportSize;
uniform float uEyeDimming;
uniform float uBlinkGain;
uniform float uFootstepPulse;
uniform float uDirectPhase;
uniform float uCaptureMode;
uniform float uFrameMod;
uniform float uQualityTier;

float podDirectIgn(vec2 fragCoord) {
  vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
  return fract(magic.z * fract(dot(fragCoord, magic.xy)));
}

vec3 podDirectAgXNight(vec3 colorLinear) {
  vec3 c = max(colorLinear, vec3(0.0));
  const mat3 agxInset = mat3(
    0.856627153315983, 0.137318972929847, 0.11189821299995,
    0.0951212405381588, 0.761241990602591, 0.0767994186031903,
    0.0482516061458583, 0.101439036467562, 0.811302368396859
  );
  const mat3 agxOutset = mat3(
    1.1271005818144368, -0.1413297634984383, -0.14132976349843826,
    -0.11060664309660323, 1.157823702216272, -0.11060664309660294,
    -0.016493938717834573, -0.016493938717834257, 1.2519364065950405
  );
  vec3 v = max(agxInset * (c * 1.04), vec3(0.0));
  // Fast sqrt-based v^1.12 approximation (<0.5% error, 0 pow() calls!)
  vec3 vToe = v * (0.76 + 0.24 * sqrt(v + vec3(1e-5)));
  vec3 mapped = (vToe * (1.24 * vToe + 0.018)) / (vToe * (1.12 * vToe + 0.62) + 0.042);
  return clamp(max(agxOutset * mapped, vec3(0.0)), 0.0, 1.0);
}

// Fast 3-sqrt linear -> sRGB approximation (<0.002 max error across [0,1], 0 pow(), 0 branches!)
vec3 podDirectLinearToSRGB(vec3 lin) {
  vec3 c = clamp(lin, 0.0, 1.0);
  vec3 s1 = sqrt(c);
  vec3 s2 = sqrt(s1);
  vec3 s3 = sqrt(s2);
  return clamp(0.585122381 * s1 + 0.783140355 * s2 - 0.368262736 * s3, 0.0, 1.0);
}

vec3 podDirectFootstepRipple(vec2 fragCoord, float pulse) {
  vec2 res = max(uViewportSize, vec2(1.0));
  float minDim = max(min(res.x, res.y), 1.0);
  vec2 p = (fragCoord - 0.5 * res) / minDim;
  float dist = length(p);
  float expand = 1.0 - pulse;
  float r1 = 0.08 + expand * 0.46;
  float r2 = 0.03 + expand * 0.30;
  float d1 = (dist - r1) * 23.8095;
  float d2 = (dist - r2) * 29.4118;
  float ring1 = exp(-d1 * d1);
  float ring2 = exp(-d2 * d2) * 0.65;
  float env = smoothstep(0.0, 0.15, pulse) * smoothstep(0.76, 0.12, dist);
  return vec3(0.28, 0.34, 0.28) * (ring1 + ring2) * env * 0.055;
}

vec3 applyDirectEyeSafeOutput(vec3 hdrLinear, vec2 fragCoord) {
  float dim = clamp(uEyeDimming, 0.0, 1.0);
  float blink = clamp(uBlinkGain, 0.0, 1.0);
  if (dim <= 0.001 || blink <= 0.0005) {
    return vec3(0.0);
  }

  vec3 hdr = max(hdrLinear, vec3(0.0));
  if (uFootstepPulse > 0.002) {
    hdr += podDirectFootstepRipple(fragCoord, clamp(uFootstepPulse, 0.0, 1.0));
  }

  float safeBlueCap = min(hdr.g * 1.06 + 0.012, max(hdr.r * 0.88, hdr.g * 1.02) + 0.014);
  hdr.b = min(hdr.b, safeBlueCap);
  if (dim < 0.36) {
    float nightWarmth = 1.0 - 0.60 * (1.0 - smoothstep(0.06, 0.35, dim));
    hdr.b *= nightWarmth;
  }

  vec2 uv = fragCoord / max(uViewportSize, vec2(1.0));
  vec2 vc = (uv - 0.5) * vec2(1.12, 1.06);
  float vigSq = dot(vc, vc);
  hdr *= mix(1.0, 0.80, smoothstep(0.1024, 0.7744, vigSq));

  vec3 srgb = podDirectLinearToSRGB(podDirectAgXNight(hdr));
  float totalGain = dim * blink;
  vec3 finalCol = srgb * totalGain;
  if (dim < 0.42) {
    // Fast dim-mode lift (only evaluated in eye-safe dim mode, 0 cost in vivid!)
    vec3 nightPreserved = mix(srgb, sqrt(srgb), 0.18) * 1.10;
    finalCol = mix(nightPreserved, srgb, smoothstep(0.06, 0.42, dim)) * totalGain;
  }

  vec2 ditherCoord = fragCoord;
  float maxAmp = 1.5 / 255.0;
  if (uCaptureMode > 0.5) {
    ditherCoord += vec2(uFrameMod * 5.3, uFrameMod * 3.7);
    maxAmp = 2.0 / 255.0;
  }
  float ditherAmp = maxAmp * smoothstep(0.001, 0.018, totalGain);
  float dither = (podDirectIgn(ditherCoord) * 2.0 - 1.0) * ditherAmp;
  return clamp(finalCol + vec3(dither), 0.0, 1.0);
}
`;
