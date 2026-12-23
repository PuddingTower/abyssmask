/**
 * PodCameraRig.ts
 * Side-Lying 22-Degree Asymmetric Perspective Camera, Adaptive Landscape/Portrait vFOV,
 * Zero-Roll Iron Law, tanh Soft-Clamped Critically Damped Spring Look-Around,
 * 30.0s Closed Millimeter Breathing Parallax, and Zero-Conflict 4-Switch Gesture Disambiguation.
 */

import * as THREE from 'three';
import type { RoomPropsState } from '../../types';
import type { InteractiveHotspot, PodHandle, RoomSwitchKey } from './PodMaterialsAndGI';

export interface PodCameraRigCallbacks {
  getActivePod: () => PodHandle | null;
  getRoomProps: () => RoomPropsState;
  onRoomPropsChange: (nextProps: RoomPropsState, changedKey: RoomSwitchKey) => void;
  onBlankCanvasTap?: () => void;
  onInteraction?: () => void;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

// Hard limits: Yaw in [-32, +32] deg, Pitch in [-14, +18] deg; soft tanh knee starts ~75% of range
const YAW_MAX_DEG = 32;
const YAW_KNEE_DEG = 24;
const PITCH_MIN_DEG = -14;
const PITCH_MAX_DEG = 18;
const PITCH_KNEE_NEG_DEG = -10;
const PITCH_KNEE_POS_DEG = 13.5;

function softTanhClampAsymmetric(
  val: number,
  minLim: number,
  kneeNeg: number,
  kneePos: number,
  maxLim: number
): number {
  if (val > kneePos) {
    const span = Math.max(0.1, maxLim - kneePos);
    return kneePos + span * Math.tanh((val - kneePos) / span);
  }
  if (val < kneeNeg) {
    const span = Math.max(0.1, kneeNeg - minLim);
    return kneeNeg - span * Math.tanh((kneeNeg - val) / span);
  }
  return val;
}

/**
 * Exact analytic step for a 2nd-order critically damped spring (zeta = 1.0),
 * unconditionally stable and overshoot-free for any dt > 0.
 */
function stepCriticallyDampedSpring(
  current: number,
  velocity: number,
  target: number,
  omega: number,
  dt: number
): [number, number] {
  if (dt <= 0) return [current, velocity];
  const x0 = current - target;
  const expTerm = Math.exp(-omega * dt);
  const c1 = velocity + omega * x0;
  const nextPos = target + (x0 + c1 * dt) * expTerm;
  const nextVel = (velocity - c1 * omega * dt) * expTerm;
  return [nextPos, nextVel];
}

export class PodCameraRig {
  public readonly camera: THREE.PerspectiveCamera;
  private readonly canvas: HTMLCanvasElement;
  private readonly callbacks: PodCameraRigCallbacks;
  private readonly raycaster = new THREE.Raycaster();

  private targetYawDeg = 0;
  private targetPitchDeg = 0;
  private currentYawDeg = 0;
  private currentPitchDeg = 0;
  private velYaw = 0;
  private velPitch = 0;

  // Pointer gesture disambiguation state
  private activePointerId: number | null = null;
  private downClientX = 0;
  private downClientY = 0;
  private lastClientX = 0;
  private lastClientY = 0;
  private downTimeMs = 0;
  private isDragging = false;
  private dragHotspot: InteractiveHotspot | null = null;
  private dragStartPropVal = 0;
  private lastBlankTapMs = -Infinity;

  private readonly tmpEye = new THREE.Vector3();
  private readonly tmpTarget = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpBox = new THREE.Box3();
  private readonly tmpCenter = new THREE.Vector3();
  private readonly tmpNdc = new THREE.Vector2();

  private readonly boundPointerDown: (e: PointerEvent) => void;
  private readonly boundPointerMove: (e: PointerEvent) => void;
  private readonly boundPointerUp: (e: PointerEvent) => void;
  private readonly boundPointerCancel: (e: PointerEvent) => void;

  constructor(canvas: HTMLCanvasElement, callbacks: PodCameraRigCallbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;

    // Ensure Safari iPadOS does not hijack single-finger diagonal pan gestures (Fixes MINOR-3)
    if (this.canvas.style) {
      this.canvas.style.touchAction = 'none';
    }

    this.camera = new THREE.PerspectiveCamera(44, 16 / 9, 0.08, 25.0);
    this.camera.rotation.order = 'YXZ';

    this.boundPointerDown = (e) => this.onPointerDown(e);
    this.boundPointerMove = (e) => this.onPointerMove(e);
    this.boundPointerUp = (e) => this.onPointerUp(e);
    this.boundPointerCancel = (e) => this.onPointerCancel(e);

    this.canvas.addEventListener('pointerdown', this.boundPointerDown);
    this.canvas.addEventListener('pointermove', this.boundPointerMove);
    this.canvas.addEventListener('pointerup', this.boundPointerUp);
    this.canvas.addEventListener('pointercancel', this.boundPointerCancel);
  }

  /**
   * Deterministic immediate pose override for 4K/1080P offline video capture & debug bridge.
   */
  public setPoseImmediate(yawDeg: number, pitchDeg: number): void {
    const clampedYaw = Math.max(-YAW_MAX_DEG, Math.min(YAW_MAX_DEG, yawDeg));
    const clampedPitch = Math.max(PITCH_MIN_DEG, Math.min(PITCH_MAX_DEG, pitchDeg));
    this.targetYawDeg = clampedYaw;
    this.targetPitchDeg = clampedPitch;
    this.currentYawDeg = clampedYaw;
    this.currentPitchDeg = clampedPitch;
    this.velYaw = 0;
    this.velPitch = 0;
  }

  public getPose(): { yawDeg: number; pitchDeg: number } {
    return {
      yawDeg: this.currentYawDeg,
      pitchDeg: this.currentPitchDeg
    };
  }

  public isSpringSettling(): boolean {
    return (
      this.isDragging ||
      Math.abs(this.targetYawDeg - this.currentYawDeg) > 0.04 ||
      Math.abs(this.targetPitchDeg - this.currentPitchDeg) > 0.04 ||
      Math.abs(this.velYaw) > 0.08 ||
      Math.abs(this.velPitch) > 0.08
    );
  }

  /**
   * Updates camera aspect, adaptive natural vFOV (44 deg landscape / 54 deg portrait),
   * spring look-around, zero-roll constraint, and 30.0s periodic millimeter breathing parallax.
   */
  public updateCamera(
    pod: PodHandle,
    width: number,
    height: number,
    timeSec: number,
    loopDur: number,
    dtSec: number,
    dimming: number,
    isSeekLocked: boolean
  ): void {
    const safeW = Math.max(1, width);
    const safeH = Math.max(1, height);
    const aspect = safeW / safeH;

    // Adaptive natural focal length: Landscape vFOV = 44 deg, Portrait vFOV = 54 deg (no window distortion!)
    const targetFov =
      aspect >= 1.05
        ? 44
        : aspect <= 0.85
          ? 54
          : THREE.MathUtils.lerp(54, 44, (aspect - 0.85) / 0.20);

    if (Math.abs(this.camera.fov - targetFov) > 0.01 || Math.abs(this.camera.aspect - aspect) > 0.0005) {
      this.camera.fov = targetFov;
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }

    if (isSeekLocked) {
      this.currentYawDeg = this.targetYawDeg;
      this.currentPitchDeg = this.targetPitchDeg;
      this.velYaw = 0;
      this.velPitch = 0;
    } else if (dtSec > 0) {
      const omega = 18.0; // tau ~= 55ms critically damped response, zero bounce!
      [this.currentYawDeg, this.velYaw] = stepCriticallyDampedSpring(
        this.currentYawDeg,
        this.velYaw,
        this.targetYawDeg,
        omega,
        dtSec
      );
      [this.currentPitchDeg, this.velPitch] = stepCriticallyDampedSpring(
        this.currentPitchDeg,
        this.velPitch,
        this.targetPitchDeg,
        omega,
        dtSec
      );
    }

    // Base asymmetric 22-deg side-lying pillow viewpoint & target
    this.tmpEye.copy(pod.defaultEye);
    this.tmpTarget.copy(pod.defaultTarget);

    // In narrow portrait (9:16 / 3:4), ease back 54cm and center look-target so BOTH
    // the left bedside lamp/clock AND the entire right window flange fit comfortably inside portrait!
    if (aspect < 1.0) {
      const portraitWeight = THREE.MathUtils.clamp((1.0 - aspect) / 0.44, 0, 1);
      this.tmpEye.z += 0.54 * portraitWeight;
      this.tmpEye.x += 0.12 * portraitWeight;
      this.tmpEye.y += 0.03 * portraitWeight;
      this.tmpTarget.x -= 0.19 * portraitWeight;
      this.tmpTarget.y += 0.03 * portraitWeight;
    }

    // Compute base yaw & pitch from defaultEye -> defaultTarget
    this.tmpForward.subVectors(this.tmpTarget, this.tmpEye).normalize();
    const baseYawRad = Math.atan2(-this.tmpForward.x, -this.tmpForward.z);
    const basePitchRad = Math.asin(THREE.MathUtils.clamp(this.tmpForward.y, -0.98, 0.98));

    // Exact 30.0s integer-closed millimeter breathing micro-displacement
    // dx = 1.8mm cos(2*pi*t/30), dy = 2.4mm sin(2*pi*t/30); zeroed in dim mode (dimming <= 0.25)
    const safeDur = Math.max(loopDur, 0.001);
    const rawPhase = (timeSec / safeDur) % 1;
    const phase = rawPhase < 0 ? rawPhase + 1 : rawPhase;
    const theta = phase * Math.PI * 2;

    const motionScale = dimming <= 0.25 ? 0.0 : 1.0;
    const breathDx = 0.0018 * Math.cos(theta) * motionScale;
    const breathDy = 0.0024 * Math.sin(theta) * motionScale;

    // Apply breathing along camera local right & world up
    this.tmpRight.set(Math.cos(baseYawRad), 0, -Math.sin(baseYawRad));
    this.tmpUp.set(0, 1, 0);

    this.camera.position
      .copy(this.tmpEye)
      .addScaledVector(this.tmpRight, breathDx)
      .addScaledVector(this.tmpUp, breathDy);

    // Zero-Roll Iron Law: Roll === 0 deg (train allows <= 0.14 deg gentle 30s sway, zeroed in dim mode)
    const userYawRad = -this.currentYawDeg * DEG2RAD;
    const userPitchRad = this.currentPitchDeg * DEG2RAD;
    const gentleSwayRoll = pod.swayAmpRad * Math.sin(theta) * motionScale;

    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.y = baseYawRad + userYawRad;
    this.camera.rotation.x = THREE.MathUtils.clamp(
      basePitchRad + userPitchRad,
      -Math.PI * 0.44,
      Math.PI * 0.44
    );
    this.camera.rotation.z = gentleSwayRoll;
    this.camera.updateMatrixWorld(true);
  }

  // ---------------------------------------------------------------------------
  // Zero-Conflict Gesture Disambiguation & 44x44 CSS px Guaranteed Switch Pick
  // ---------------------------------------------------------------------------

  private pickHotspotAtClientPos(clientX: number, clientY: number): InteractiveHotspot | null {
    const pod = this.callbacks.getActivePod();
    if (!pod || pod.hotspots.length === 0) return null;

    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) return null;

    const localX = clientX - rect.left;
    const localY = clientY - rect.top;

    // Respect bottom 28px iPadOS Home Indicator safe margin so edge swipes don't misfire switches
    if (localY > rect.height - 28) {
      return null;
    }

    this.tmpNdc.set((localX / rect.width) * 2 - 1, -(localY / rect.height) * 2 + 1);
    pod.group.updateMatrixWorld(true);
    this.raycaster.setFromCamera(this.tmpNdc, this.camera);

    // 1. Exact 3D mesh raycast against the 4 physical switches
    let best3DHit: { hotspot: InteractiveHotspot; distance: number } | null = null;
    for (const hs of pod.hotspots) {
      const hits = this.raycaster.intersectObject(hs.mesh, true);
      if (hits.length > 0 && hits[0]!) {
        if (!best3DHit || hits[0]!.distance < best3DHit.distance) {
          best3DHit = { hotspot: hs, distance: hits[0]!.distance };
        }
      }
    }
    if (best3DHit) {
      return best3DHit.hotspot;
    }

    // 2. Screen-space >= 44x44 CSS px guaranteed touch pad expansion around projected 3D switch centers
    const MIN_HIT_RADIUS_PX = 25; // 50x50 CSS px circular pad (>= 44x44 CSS px Apple HIG minimum!)
    let bestScreenHit: { hotspot: InteractiveHotspot; distPx: number } | null = null;

    for (const hs of pod.hotspots) {
      this.tmpBox.setFromObject(hs.mesh);
      if (this.tmpBox.isEmpty()) continue;
      this.tmpBox.getCenter(this.tmpCenter);
      this.tmpCenter.project(this.camera);
      if (this.tmpCenter.z < -1 || this.tmpCenter.z > 1) continue;

      const sx = (this.tmpCenter.x * 0.5 + 0.5) * rect.width;
      const sy = (-this.tmpCenter.y * 0.5 + 0.5) * rect.height;
      const dPx = Math.hypot(localX - sx, localY - sy);
      if (dPx <= MIN_HIT_RADIUS_PX && (!bestScreenHit || dPx < bestScreenHit.distPx)) {
        bestScreenHit = { hotspot: hs, distPx: dPx };
      }
    }

    return bestScreenHit ? bestScreenHit.hotspot : null;
  }

  private cycleSwitchOnTap(key: RoomSwitchKey): void {
    const prev = this.callbacks.getRoomProps();
    const next: RoomPropsState = { ...prev };

    if (key === 'lamp') {
      // 4 tactile dimmer detents: 0.45 -> 0.88 -> 0.18 -> 0.0 -> 0.45
      if (prev.lampLevel <= 0.03) next.lampLevel = 0.45;
      else if (prev.lampLevel < 0.30) next.lampLevel = 0.0;
      else if (prev.lampLevel < 0.68) next.lampLevel = 0.88;
      else next.lampLevel = 0.18;
    } else if (key === 'curtain') {
      // Open (0.0) -> Half-shade (0.5) -> Full blackout (1.0) -> Open (0.0)
      if (prev.curtainClose < 0.25) next.curtainClose = 0.5;
      else if (prev.curtainClose < 0.82) next.curtainClose = 1.0;
      else next.curtainClose = 0.0;
    } else if (key === 'weather') {
      // Gentle (0.28) -> Standard (0.65) -> Intense storm/current (1.0) -> Gentle
      if (prev.weatherIntensity < 0.45) next.weatherIntensity = 0.65;
      else if (prev.weatherIntensity < 0.85) next.weatherIntensity = 1.0;
      else next.weatherIntensity = 0.28;
    } else if (key === 'clock') {
      if (prev.clockMode === 'wall') next.clockMode = 'countdown';
      else if (prev.clockMode === 'countdown') next.clockMode = 'off';
      else next.clockMode = 'wall';
    }

    this.callbacks.onRoomPropsChange(next, key);
  }

  private onPointerDown(e: PointerEvent): void {
    if (this.activePointerId !== null) return;
    this.activePointerId = e.pointerId;
    this.downClientX = e.clientX;
    this.downClientY = e.clientY;
    this.lastClientX = e.clientX;
    this.lastClientY = e.clientY;
    this.downTimeMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.isDragging = false;

    const hit = this.pickHotspotAtClientPos(e.clientX, e.clientY);
    if (hit && hit.dragAxis) {
      this.dragHotspot = hit;
      const props = this.callbacks.getRoomProps();
      this.dragStartPropVal = hit.key === 'curtain' ? props.curtainClose : props.lampLevel;
    } else {
      this.dragHotspot = null;
    }

    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic events without active pointer table safe fallback
    }
    this.callbacks.onInteraction?.();
  }

  private onPointerMove(e: PointerEvent): void {
    if (e.pointerId !== this.activePointerId) return;

    const totalDx = e.clientX - this.downClientX;
    const totalDy = e.clientY - this.downClientY;
    const totalDist = Math.hypot(totalDx, totalDy);

    // Threshold: >= 8 CSS px disambiguates look-around / curtain-drag from tap!
    if (!this.isDragging && totalDist >= 8) {
      this.isDragging = true;
    }

    if (!this.isDragging) return;

    this.callbacks.onInteraction?.();
    const rect = this.canvas.getBoundingClientRect();
    const refSpan = Math.max(240, Math.min(rect.width, rect.height));

    if (this.dragHotspot && this.dragHotspot.dragAxis) {
      const sign = this.dragHotspot.dragSign ?? 1;
      const deltaNorm =
        this.dragHotspot.dragAxis === 'vertical'
          ? (totalDy / (refSpan * 0.42)) * sign
          : (totalDx / (refSpan * 0.35)) * sign;
      const nextVal = Math.max(0, Math.min(1, Number((this.dragStartPropVal + deltaNorm).toFixed(3))));
      const prev = this.callbacks.getRoomProps();

      if (this.dragHotspot.key === 'curtain' && Math.abs(prev.curtainClose - nextVal) > 0.004) {
        this.callbacks.onRoomPropsChange({ ...prev, curtainClose: nextVal }, 'curtain');
      } else if (this.dragHotspot.key === 'lamp' && Math.abs(prev.lampLevel - nextVal) > 0.004) {
        this.callbacks.onRoomPropsChange({ ...prev, lampLevel: nextVal }, 'lamp');
      }
    } else {
      // Smooth 1:1 natural head pan with tanh soft boundary resistance
      const stepDx = e.clientX - this.lastClientX;
      const stepDy = e.clientY - this.lastClientY;
      const degPerPx = (this.camera.fov / Math.max(240, rect.height)) * 0.92;

      const rawYaw = this.targetYawDeg - stepDx * degPerPx;
      const rawPitch = this.targetPitchDeg - stepDy * degPerPx;

      this.targetYawDeg = softTanhClampAsymmetric(
        rawYaw,
        -YAW_MAX_DEG,
        -YAW_KNEE_DEG,
        YAW_KNEE_DEG,
        YAW_MAX_DEG
      );
      this.targetPitchDeg = softTanhClampAsymmetric(
        rawPitch,
        PITCH_MIN_DEG,
        PITCH_KNEE_NEG_DEG,
        PITCH_KNEE_POS_DEG,
        PITCH_MAX_DEG
      );
    }

    this.lastClientX = e.clientX;
    this.lastClientY = e.clientY;
  }

  private onPointerUp(e: PointerEvent): void {
    if (e.pointerId !== this.activePointerId) return;
    try {
      this.canvas.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const totalDist = Math.hypot(e.clientX - this.downClientX, e.clientY - this.downClientY);
    const durationMs = nowMs - this.downTimeMs;

    const wasDragging = this.isDragging;
    this.activePointerId = null;
    this.isDragging = false;
    this.dragHotspot = null;

    // Tap disambiguation: < 8px movement and < 280ms press
    if (!wasDragging && totalDist < 8 && durationMs < 280) {
      const hit = this.pickHotspotAtClientPos(e.clientX, e.clientY);
      if (hit) {
        this.cycleSwitchOnTap(hit.key);
      } else {
        // Blank canvas tap: check double-tap (< 320ms) to recenter view smoothly!
        if (nowMs - this.lastBlankTapMs < 320) {
          this.targetYawDeg = 0;
          this.targetPitchDeg = 0;
          this.lastBlankTapMs = -Infinity;
        } else {
          this.lastBlankTapMs = nowMs;
        }
        this.callbacks.onBlankCanvasTap?.();
      }
    }

    void RAD2DEG;
  }

  private onPointerCancel(e: PointerEvent): void {
    if (e.pointerId !== this.activePointerId) return;
    this.activePointerId = null;
    this.isDragging = false;
    this.dragHotspot = null;
  }

  public dispose(): void {
    this.canvas.removeEventListener('pointerdown', this.boundPointerDown);
    this.canvas.removeEventListener('pointermove', this.boundPointerMove);
    this.canvas.removeEventListener('pointerup', this.boundPointerUp);
    this.canvas.removeEventListener('pointercancel', this.boundPointerCancel);
  }
}
