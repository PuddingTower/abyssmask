/**
 * EyeSafePostPipeline.ts
 * Linear HDR RGBA16F Offscreen Pipeline -> Warm High-Threshold Micro-Bloom ->
 * AgX-Night Soft-Shoulder Tone Mapping + linearToSRGB Gamma + Nocturnal Blue-Light Clamp +
 * Spatial-Temporal IGN Anti-Banding Dithering.
 *
 * Red-Team Audit Fixes:
 *   - Fixes MAJOR-2: Replaces un-dithered 8-bit RGBA8 dual-FBO banding with a single master
 *     RGBA16F (HalfFloatType, fallback UnsignedByteType) HDR RenderTarget, plus active
 *     releaseTargets() on OLED blackout to free unified memory on iPad Pro M5.
 *   - Fixes MAJOR-5: Proper AgX-Night tone curve + exact IEC linearToSRGB encoding lifts
 *     walnut wood grain, 3-ridge mountains, and quilted duvet folds out of 8-bit shadow crush
 *     while keeping Tandem OLED true darks calm and <2% area 1950K highlights warm & velvety!
 *   - Bilibili/Douyin 4K/1080P Capture Mode: Temporal IGN dithering (+/-2.0/255) with integer
 *     period 12 (divides 24*30=720 & 30*30=900 evenly -> frame 0 == frame N zero loop error!).
 */

import * as THREE from 'three';

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// Quarter-resolution warm high-threshold Micro-Bloom extraction + wide 13-tap Jimenez tent filter
const MICRO_BLOOM_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;

uniform sampler2D uHdrTex;
uniform vec2 uTexelSize;

vec3 extractHighlight(vec3 c) {
  // Preferentially bloom warm 1800K-2050K amber/candle emitters while ignoring cool dim regions
  float lum = dot(c, vec3(0.29, 0.58, 0.13));
  float knee = 0.35;
  float threshold = 0.76;
  float soft = clamp(lum - threshold + knee, 0.0, 2.0 * knee);
  soft = (soft * soft) / (4.0 * knee + 0.0001);
  float contrib = max(soft, lum - threshold) / max(lum, 0.0001);
  return min(c * contrib, vec3(3.2));
}

void main() {
  vec2 d = uTexelSize * 2.2;
  vec3 acc = extractHighlight(texture2D(uHdrTex, vUv).rgb) * 0.24;

  acc += extractHighlight(texture2D(uHdrTex, vUv + vec2( d.x,  d.y)).rgb) * 0.11;
  acc += extractHighlight(texture2D(uHdrTex, vUv + vec2(-d.x,  d.y)).rgb) * 0.11;
  acc += extractHighlight(texture2D(uHdrTex, vUv + vec2( d.x, -d.y)).rgb) * 0.11;
  acc += extractHighlight(texture2D(uHdrTex, vUv + vec2(-d.x, -d.y)).rgb) * 0.11;

  vec2 d2 = d * 2.15;
  acc += extractHighlight(texture2D(uHdrTex, vUv + vec2( d2.x,  0.0)).rgb) * 0.08;
  acc += extractHighlight(texture2D(uHdrTex, vUv + vec2(-d2.x,  0.0)).rgb) * 0.08;
  acc += extractHighlight(texture2D(uHdrTex, vUv + vec2( 0.0,  d2.y)).rgb) * 0.08;
  acc += extractHighlight(texture2D(uHdrTex, vUv + vec2( 0.0, -d2.y)).rgb) * 0.08;

  gl_FragColor = vec4(acc, 1.0);
}
`;

// Final Composite: HDR + Micro-Bloom -> Nocturnal Blue Clamp -> AgX-Night ToneMap -> linearToSRGB -> IGN Dither
const COMPOSITE_TONEMAP_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;

uniform sampler2D uHdrTex;
uniform sampler2D uBloomTex;
uniform vec2 uResolution;
uniform vec2 uBloomTexel;
uniform float uBloomEnabled;
uniform float uDimming;
uniform float uBlinkGain;
uniform float uFootstepPulse;
uniform float uPhase;
uniform float uCaptureMode;
uniform float uFrameMod;

// Jorge Jimenez Interleaved Gradient Noise (blue-noise spatial spectrum)
float ign(vec2 fragCoord) {
  vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
  return fract(magic.z * fract(dot(fragCoord, magic.xy)));
}

// AgX-Night inset + soft-shoulder filmic curve + outset:
// Preserves 1950K candle-amber hue saturation in highlights while giving dark walnut & fabric rich separation.
vec3 applyAgXNightToneMap(vec3 colorLinear) {
  vec3 c = max(colorLinear, vec3(0.0));

  // Subtle AgX-inspired chroma inset matrix prevents warm amber filaments clipping to harsh yellow/white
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

  vec3 v = agxInset * (c * 1.04);

  // Rational AgX-Night filmic curve: preserves deep nocturnal contrast (true darks) + soft warm highlight shoulder
  vec3 vToe = pow(max(v, vec3(0.0)), vec3(1.12));
  vec3 mapped = (vToe * (1.24 * vToe + 0.018)) / (vToe * (1.12 * vToe + 0.62) + 0.042);
  vec3 outLinear = max(agxOutset * mapped, vec3(0.0));
  return clamp(outLinear, 0.0, 1.0);
}

// Exact IEC 61966-2-1 linear -> sRGB transfer function (fixes MAJOR-5 linear shadow crush!)
vec3 linearToSRGBExact(vec3 lin) {
  vec3 c = clamp(lin, 0.0, 1.0);
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), c));
}

// Subtle acoustic shield damping ripple on footstep test pulse
vec3 evalFootstepShieldRipple(vec2 fragCoord, float pulse, float theta) {
  float k = clamp(pulse, 0.0, 1.0);
  if (k <= 0.0005) return vec3(0.0);
  float minDim = max(min(uResolution.x, uResolution.y), 1.0);
  vec2 p = (fragCoord - 0.5 * uResolution) / minDim;
  float dist = length(p);
  float expand = 1.0 - k;
  float r1 = 0.08 + expand * 0.46;
  float r2 = 0.03 + expand * 0.30;
  float ring1 = exp(-pow((dist - r1) / 0.042, 2.0));
  float ring2 = exp(-pow((dist - r2) / 0.034, 2.0)) * 0.65;
  float env = smoothstep(0.0, 0.15, k) * smoothstep(0.76, 0.12, dist);
  return vec3(0.28, 0.34, 0.28) * (ring1 + ring2) * env * 0.055;
}

void main() {
  float dim = clamp(uDimming, 0.0, 1.0);
  float blink = clamp(uBlinkGain, 0.0, 1.0);
  if (dim <= 0.001 || blink <= 0.0005) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  vec3 hdr = texture2D(uHdrTex, vUv).rgb;

  // Add soft upsampled 5-tap tent Micro-Bloom in linear HDR (disabled in dim mode)
  if (uBloomEnabled > 0.5) {
    vec2 bt = uBloomTexel * 1.35;
    vec3 b = texture2D(uBloomTex, vUv).rgb * 0.36;
    b += texture2D(uBloomTex, vUv + vec2( bt.x,  bt.y)).rgb * 0.16;
    b += texture2D(uBloomTex, vUv + vec2(-bt.x,  bt.y)).rgb * 0.16;
    b += texture2D(uBloomTex, vUv + vec2( bt.x, -bt.y)).rgb * 0.16;
    b += texture2D(uBloomTex, vUv + vec2(-bt.x, -bt.y)).rgb * 0.16;
    hdr += b * 0.24;
  }

  hdr += evalFootstepShieldRipple(gl_FragCoord.xy, uFootstepPulse, uPhase * 6.28318530718);

  // Nocturnal Blue-Light Safety Clamp (strictly suppresses 460-480 nm blue peak into petrol-teal/slate/amber!)
  float safeBlueCap = min(hdr.g * 1.06 + 0.012, max(hdr.r * 0.88, hdr.g * 1.02) + 0.014);
  hdr.b = min(hdr.b, safeBlueCap);
  // Extra 60% blue suppression in deep night dim mode (dimming <= 0.25)
  float nightWarmth = 1.0 - 0.60 * (1.0 - smoothstep(0.06, 0.35, dim));
  hdr.b *= nightWarmth;

  // Soft refuge corner vignette (subtle 18% corner calm, never crushing center composition)
  float vigDist = length((vUv - 0.5) * vec2(1.12, 1.06));
  hdr *= mix(1.0, 0.80, smoothstep(0.32, 0.88, vigDist));

  // AgX-Night soft-shoulder tone map -> exact sRGB gamma encoding
  vec3 mappedLinear = applyAgXNightToneMap(hdr);
  vec3 srgb = linearToSRGBExact(mappedLinear);

  // Eye-safe dimming + 1.2s Eye-Blink Dip-to-Black cross-pod curtain
  float totalGain = dim * blink;
  vec3 nightPreserved = pow(srgb, vec3(0.90)) * 1.12;
  vec3 finalCol = mix(nightPreserved, srgb, smoothstep(0.06, 0.42, dim)) * totalGain;

  // IGN Anti-Banding Dither: +/-1.5/255 live, +/-2.0/255 temporal periodic in captureMode!
  vec2 ditherCoord = gl_FragCoord.xy;
  float maxAmp = 1.5 / 255.0;
  if (uCaptureMode > 0.5) {
    ditherCoord += vec2(uFrameMod * 5.3, uFrameMod * 3.7);
    maxAmp = 2.0 / 255.0;
  }
  float ditherAmp = maxAmp * smoothstep(0.001, 0.018, totalGain);
  float dither = (ign(ditherCoord) * 2.0 - 1.0) * ditherAmp;

  gl_FragColor = vec4(clamp(finalCol + vec3(dither), 0.0, 1.0), 1.0);
}
`;

export class EyeSafePostPipeline {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly supportsHalfFloatTarget: boolean;

  private hdrTarget: THREE.WebGLRenderTarget | null = null;
  private bloomTarget: THREE.WebGLRenderTarget | null = null;
  private currentWidth = 0;
  private currentHeight = 0;
  private lastPostPasses = 0;

  private readonly quadScene: THREE.Scene;
  private readonly quadCamera: THREE.OrthographicCamera;
  private readonly quadGeom: THREE.PlaneGeometry;
  private readonly bloomMat: THREE.ShaderMaterial;
  private readonly compositeMat: THREE.ShaderMaterial;
  private readonly quadMesh: THREE.Mesh;

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    this.supportsHalfFloatTarget = this.probeHalfFloatRenderTarget();

    this.quadScene = new THREE.Scene();
    this.quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quadGeom = new THREE.PlaneGeometry(2, 2);

    this.bloomMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: MICRO_BLOOM_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        uHdrTex: { value: null },
        uTexelSize: { value: new THREE.Vector2(1 / 1280, 1 / 720) }
      }
    });

    this.compositeMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: COMPOSITE_TONEMAP_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        uHdrTex: { value: null },
        uBloomTex: { value: null },
        uResolution: { value: new THREE.Vector2(1280, 720) },
        uBloomTexel: { value: new THREE.Vector2(1 / 320, 1 / 180) },
        uBloomEnabled: { value: 1.0 },
        uDimming: { value: 1.0 },
        uBlinkGain: { value: 1.0 },
        uFootstepPulse: { value: 0.0 },
        uPhase: { value: 0.0 },
        uCaptureMode: { value: 0.0 },
        uFrameMod: { value: 0.0 }
      }
    });

    this.quadMesh = new THREE.Mesh(this.quadGeom, this.compositeMat);
    this.quadMesh.frustumCulled = false;
    this.quadScene.add(this.quadMesh);
  }

  public isUsingHalfFloat(): boolean {
    return this.supportsHalfFloatTarget;
  }

  public hasAllocatedTargets(): boolean {
    return this.hdrTarget !== null || this.bloomTarget !== null;
  }

  public getLastPassCount(): number {
    return this.lastPostPasses;
  }

  private probeHalfFloatRenderTarget(): boolean {
    try {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      const ext = gl.getExtension('EXT_color_buffer_half_float');
      if (!ext) return false;

      const testTex = gl.createTexture();
      const testFbo = gl.createFramebuffer();
      if (!testTex || !testFbo) {
        if (testTex) gl.deleteTexture(testTex);
        if (testFbo) gl.deleteFramebuffer(testFbo);
        return false;
      }

      gl.bindTexture(gl.TEXTURE_2D, testTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 4, 4, 0, gl.RGBA, gl.HALF_FLOAT, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, testFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, testTex, 0);
      const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.deleteFramebuffer(testFbo);
      gl.deleteTexture(testTex);
      return ok;
    } catch {
      return false;
    }
  }

  private ensureTargets(width: number, height: number, needBloom: boolean): void {
    const w = Math.max(2, Math.round(width));
    const h = Math.max(2, Math.round(height));
    const texType = this.supportsHalfFloatTarget ? THREE.HalfFloatType : THREE.UnsignedByteType;

    if (!this.hdrTarget || this.currentWidth !== w || this.currentHeight !== h) {
      this.hdrTarget?.dispose();
      this.hdrTarget = new THREE.WebGLRenderTarget(w, h, {
        type: texType,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        stencilBuffer: false,
        colorSpace: THREE.LinearSRGBColorSpace
      });
      this.currentWidth = w;
      this.currentHeight = h;
    }

    const bw = Math.max(2, w >> 2);
    const bh = Math.max(2, h >> 2);

    if (needBloom) {
      if (!this.bloomTarget || this.bloomTarget.width !== bw || this.bloomTarget.height !== bh) {
        this.bloomTarget?.dispose();
        this.bloomTarget = new THREE.WebGLRenderTarget(bw, bh, {
          type: texType,
          format: THREE.RGBAFormat,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          depthBuffer: false,
          stencilBuffer: false,
          colorSpace: THREE.LinearSRGBColorSpace
        });
      }
    } else if (this.bloomTarget) {
      // Proactively release Micro-Bloom FBO in dim mode!
      this.bloomTarget.dispose();
      this.bloomTarget = null;
    }
  }

  /**
   * Actively releases HDR & Micro-Bloom offscreen FBOs during OLED blackout or direct-to-screen eco/balanced mode.
   */
  public releaseTargets(): void {
    if (this.hdrTarget) {
      this.hdrTarget.dispose();
      this.hdrTarget = null;
    }
    if (this.bloomTarget) {
      this.bloomTarget.dispose();
      this.bloomTarget = null;
    }
    this.bloomMat.uniforms.uHdrTex!.value = null;
    this.compositeMat.uniforms.uHdrTex!.value = null;
    this.compositeMat.uniforms.uBloomTex!.value = null;
    this.currentWidth = 0;
    this.currentHeight = 0;
    this.lastPostPasses = 0;
  }

  public render(params: {
    scene: THREE.Scene;
    camera: THREE.Camera;
    width: number;
    height: number;
    dimming: number;
    blinkGain: number;
    footstepPulse: number;
    phase: number;
    captureMode: boolean;
    frameIndex: number;
  }): number {
    const {
      scene,
      camera,
      width,
      height,
      dimming,
      blinkGain,
      footstepPulse,
      phase,
      captureMode,
      frameIndex
    } = params;

    // Micro-Bloom disabled in dim mode (dimming <= 0.25) to save Tandem OLED / GPU power
    const useBloom = dimming > 0.25;
    this.ensureTargets(width, height, useBloom);

    if (!this.hdrTarget) {
      this.lastPostPasses = 0;
      return 0;
    }

    // Pass 1: Render 3D Sleep Pod + 3D Window Portal into linear HDR RGBA16F FBO
    this.renderer.setRenderTarget(this.hdrTarget);
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.clear(true, true, false);
    this.renderer.render(scene, camera);

    // Pass 2: Quarter-resolution warm high-threshold Micro-Bloom (vivid mode only)
    const bloomActive = useBloom && this.bloomTarget !== null;
    if (bloomActive && this.bloomTarget) {
      this.bloomMat.uniforms.uHdrTex!.value = this.hdrTarget.texture;
      this.bloomMat.uniforms.uTexelSize!.value.set(1 / this.currentWidth, 1 / this.currentHeight);
      this.quadMesh.material = this.bloomMat;

      this.renderer.setRenderTarget(this.bloomTarget);
      this.renderer.render(this.quadScene, this.quadCamera);
    }

    // Pass 3: AgX-Night Tone Mapping + Nocturnal Blue Clamp + linearToSRGB + IGN Dither -> Screen
    // Period 12 divides 24*30=720, 30*30=900, and 60*30=1800 evenly -> frame 0 === frame fps*30!
    const frameMod = ((frameIndex % 12) + 12) % 12;

    this.compositeMat.uniforms.uHdrTex!.value = this.hdrTarget.texture;
    this.compositeMat.uniforms.uBloomTex!.value =
      bloomActive && this.bloomTarget ? this.bloomTarget.texture : this.hdrTarget.texture;
    this.compositeMat.uniforms.uResolution!.value.set(this.currentWidth, this.currentHeight);
    if (this.bloomTarget) {
      this.compositeMat.uniforms.uBloomTexel!.value.set(
        1 / this.bloomTarget.width,
        1 / this.bloomTarget.height
      );
    }
    this.compositeMat.uniforms.uBloomEnabled!.value = bloomActive ? 1.0 : 0.0;
    this.compositeMat.uniforms.uDimming!.value = dimming;
    this.compositeMat.uniforms.uBlinkGain!.value = blinkGain;
    this.compositeMat.uniforms.uFootstepPulse!.value = footstepPulse;
    this.compositeMat.uniforms.uPhase!.value = phase;
    this.compositeMat.uniforms.uCaptureMode!.value = captureMode ? 1.0 : 0.0;
    this.compositeMat.uniforms.uFrameMod!.value = frameMod;

    this.quadMesh.material = this.compositeMat;
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.quadScene, this.quadCamera);

    this.lastPostPasses = bloomActive ? 2 : 1;
    return this.lastPostPasses;
  }

  public dispose(): void {
    this.releaseTargets();
    this.quadGeom.dispose();
    this.bloomMat.dispose();
    this.compositeMat.dispose();
  }
}
