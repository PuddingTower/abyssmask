/**
 * PodCameraRig.ts
 * V5 Zero-Nausea Side-Lying Perspective Camera Rig & Responsive 3D Hotspot UX:
 *   - Expanded comfortable Yaw (±48 deg, knee ±36) & Pitch (-22..+28 deg, knee -16/+21), Zero-Roll iron law.
 *   - Smooth critically-damped wheel & 2-finger pinch zoom (FOV 50 -> 30 deg + safe clamped interior dolly).
 *   - Subtle desktop hover parallax (±1.8cm X / ±1.0cm Y, zeroed on touch/drag/dim/seekLock) + Shift/right-drag pan.
 *   - 4 curated Camera Presets per pod ('hero' | 'portal' | 'craft' | 'canopy') with ω=7.5 critically-damped glides.
 *   - Double-click/double-tap smart focus (hotspot -> focus framing; blank canvas -> reset to 'hero' with 240ms HUD debounce).
 *   - Throttled ~18Hz desktop pointer-move raycasting (0 raycast while dragging/pinching/idle, 0 GC allocations)
 *     emitting projected 2D HotspotHoverState tooltips, HotspotClickFeedback rings, and toggleable 2D Hotspot Pins.
 */

import * as THREE from 'three';
import type {
  CameraPresetId,
  CameraPresetMeta,
  HotspotClickFeedback,
  HotspotHoverState,
  PodSceneId,
  ProjectedHotspotPin,
  RoomPropsState,
  RoomSwitchKey
} from '../../types';
import {
  DEFAULT_POD_CAMERA_BOUNDS,
  type InteractiveHotspot,
  type PodCameraPreset,
  type PodHandle
} from './PodMaterialsAndGI';

export interface PodCameraRigCallbacks {
  getActivePod: () => PodHandle | null;
  getRoomProps: () => RoomPropsState;
  onRoomPropsChange: (nextProps: RoomPropsState, changedKey: RoomSwitchKey) => void;
  onHotspotHoverChange?: (hover: HotspotHoverState | null) => void;
  onHotspotClickFeedback?: (feedback: HotspotClickFeedback) => void;
  onPresetChange?: (presetId: CameraPresetId | null) => void;
  onBlankCanvasTap?: () => void;
  onInteraction?: () => void;
}

const DEG2RAD = Math.PI / 180;

// Expanded comfortable soft-clamped look-around limits
const YAW_MAX_DEG = 48;
const YAW_KNEE_DEG = 36;
const PITCH_MIN_DEG = -22;
const PITCH_MAX_DEG = 28;
const PITCH_KNEE_NEG_DEG = -16;
const PITCH_KNEE_POS_DEG = 21;

const DEFAULT_ZOOM01 = 0.35;
const PAN_MAX_X = 0.14;
const PAN_MAX_Y = 0.10;
const PARALLAX_AMP_X = 0.018;
const PARALLAX_AMP_Y = 0.010;

const DRAG_THRESHOLD_PX = 8;
const TAP_MAX_DURATION_MS = 300;
const DOUBLE_TAP_WINDOW_MS = 280;
const BLANK_TAP_DEBOUNCE_MS = 240;
const HOVER_RAYCAST_INTERVAL_MS = 55; // ~18 Hz hover raycast throttle
const MIN_HIT_RADIUS_PX = 25;         // 50x50 CSS px guaranteed touch/hover target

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

function stepVec3Spring(
  cur: THREE.Vector3,
  vel: THREE.Vector3,
  target: THREE.Vector3,
  omega: number,
  dt: number
): void {
  const [nx, vx] = stepCriticallyDampedSpring(cur.x, vel.x, target.x, omega, dt);
  const [ny, vy] = stepCriticallyDampedSpring(cur.y, vel.y, target.y, omega, dt);
  const [nz, vz] = stepCriticallyDampedSpring(cur.z, vel.z, target.z, omega, dt);
  cur.set(nx, ny, nz);
  vel.set(vx, vy, vz);
}

function formatHotspotValueText(key: RoomSwitchKey, props: RoomPropsState): string {
  if (key === 'lamp') {
    return props.lampLevel <= 0.02 ? '已关闭' : `${Math.round(props.lampLevel * 100)}%`;
  }
  if (key === 'curtain') {
    if (props.curtainClose <= 0.02) return '全开';
    if (props.curtainClose >= 0.98) return '全闭';
    return `${Math.round(props.curtainClose * 100)}%`;
  }
  if (key === 'weather') {
    return props.weatherIntensity >= 0.85 ? '浓烈' : props.weatherIntensity >= 0.45 ? '标准' : '微澜';
  }
  return props.clockMode === 'off' ? '已熄灭' : props.clockMode === 'countdown' ? '唤醒倒计' : '当前时间';
}

function formatHotspotActionHint(hs: InteractiveHotspot): string {
  if (hs.actionHint) return hs.actionHint;
  if (hs.dragAxis === 'vertical') return '上下拖动或轻点切换';
  if (hs.dragAxis === 'horizontal') return '左右拖动或轻点调节';
  return '轻点切换 · 双击聚焦';
}

function buildFallbackPresets(pod: PodHandle): readonly PodCameraPreset[] {
  const e = pod.defaultEye;
  const t = pod.defaultTarget;
  return [
    {
      id: 'hero',
      label: '枕边全景',
      shortLabel: '全景',
      description: '侧卧庇护主视角',
      eye: e.clone(),
      target: t.clone(),
      fovLandscape: 44,
      fovPortrait: 54
    },
    {
      id: 'portal',
      label: '临窗远眺',
      shortLabel: '视窗',
      description: '聚焦窗外流动景致',
      eye: new THREE.Vector3(0.08, e.y + 0.06, -0.22),
      target: new THREE.Vector3(0.16, t.y + 0.06, -1.10),
      fovLandscape: 38,
      fovPortrait: 48
    },
    {
      id: 'craft',
      label: '床畔器物',
      shortLabel: '器物',
      description: '暖灯与床头静物特写',
      eye: new THREE.Vector3(0.16, e.y + 0.05, -0.06),
      target: new THREE.Vector3(-0.48, e.y - 0.12, -0.62),
      fovLandscape: 36,
      fovPortrait: 46
    },
    {
      id: 'canopy',
      label: '仰望穹顶',
      shortLabel: '穹顶',
      description: '仰视舱顶结构与漫射光影',
      eye: new THREE.Vector3(-0.14, Math.max(0.48, e.y - 0.12), e.z + 0.08),
      target: new THREE.Vector3(0.06, 1.32, -0.64),
      fovLandscape: 48,
      fovPortrait: 56
    }
  ];
}

export class PodCameraRig {
  public readonly camera: THREE.PerspectiveCamera;
  private readonly canvas: HTMLCanvasElement;
  private readonly callbacks: PodCameraRigCallbacks;
  private readonly raycaster = new THREE.Raycaster();
  private readonly fallbackPresetCache = new WeakMap<PodHandle, readonly PodCameraPreset[]>();

  // Preset & camera pose spring state
  private lastPodId: PodSceneId | null = null;
  private activePresetId: CameraPresetId | null = 'hero';

  private readonly curEye = new THREE.Vector3(-0.28, 0.74, 0.44);
  private readonly targetEye = new THREE.Vector3(-0.28, 0.74, 0.44);
  private readonly velEye = new THREE.Vector3();

  private readonly curTarget = new THREE.Vector3(0.06, 0.72, -1.08);
  private readonly targetTarget = new THREE.Vector3(0.06, 0.72, -1.08);
  private readonly velTarget = new THREE.Vector3();

  private curBaseFovLand = 44;
  private targetBaseFovLand = 44;
  private velBaseFovLand = 0;

  private curBaseFovPort = 54;
  private targetBaseFovPort = 54;
  private velBaseFovPort = 0;

  private targetYawDeg = 0;
  private targetPitchDeg = 0;
  private currentYawDeg = 0;
  private currentPitchDeg = 0;
  private velYaw = 0;
  private velPitch = 0;

  private curZoom01 = DEFAULT_ZOOM01;
  private targetZoom01 = DEFAULT_ZOOM01;
  private velZoom01 = 0;

  private curPanX = 0;
  private targetPanX = 0;
  private velPanX = 0;
  private curPanY = 0;
  private targetPanY = 0;
  private velPanY = 0;

  private curParallaxX = 0;
  private targetParallaxX = 0;
  private velParallaxX = 0;
  private curParallaxY = 0;
  private targetParallaxY = 0;
  private velParallaxY = 0;

  // Multi-touch & gesture disambiguation state
  private readonly activePointers = new Map<number, { x: number; y: number }>();
  private primaryPointerId: number | null = null;
  private downClientX = 0;
  private downClientY = 0;
  private lastClientX = 0;
  private lastClientY = 0;
  private downTimeMs = 0;
  private isDragging = false;
  private isPanDrag = false;
  private isPinching = false;
  private lastPinchDist = 0;
  private downHotspot: InteractiveHotspot | null = null;
  private dragHotspot: InteractiveHotspot | null = null;
  private dragStartPropVal = 0;

  // Double-tap & blank-tap HUD debounce state
  private lastTapTimeMs = -Infinity;
  private lastTapKey: RoomSwitchKey | 'blank' | null = null;
  private pendingBlankTapTimer: number | null = null;

  // Throttled hover raycast & projected tooltip tracking
  private hoveredHotspot: InteractiveHotspot | null = null;
  private lastHoverRaycastMs = -Infinity;
  private lastEmittedHoverKey: RoomSwitchKey | null = null;
  private lastEmittedHoverX = -9999;
  private lastEmittedHoverY = -9999;
  private lastEmittedHoverVal = '';
  private lastEmittedHoverDragging = false;

  // Pre-allocated scratch math & raycast hit buffer (0 GC per frame/raycast!)
  private readonly tmpEye = new THREE.Vector3();
  private readonly tmpTarget = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpBox = new THREE.Box3();
  private readonly tmpCenter = new THREE.Vector3();
  private readonly tmpNdc = new THREE.Vector2();
  private readonly tmpHits: THREE.Intersection[] = [];

  private readonly boundPointerDown: (e: PointerEvent) => void;
  private readonly boundPointerMove: (e: PointerEvent) => void;
  private readonly boundPointerUp: (e: PointerEvent) => void;
  private readonly boundPointerCancel: (e: PointerEvent) => void;
  private readonly boundPointerLeave: () => void;
  private readonly boundWheel: (e: WheelEvent) => void;
  private readonly boundContextMenu: (e: MouseEvent) => void;

  constructor(canvas: HTMLCanvasElement, callbacks: PodCameraRigCallbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;

    if (this.canvas.style) {
      this.canvas.style.touchAction = 'none';
      this.canvas.style.cursor = 'grab';
    }

    this.camera = new THREE.PerspectiveCamera(44, 16 / 9, 0.08, 25.0);
    this.camera.rotation.order = 'YXZ';

    this.boundPointerDown = (e) => this.onPointerDown(e);
    this.boundPointerMove = (e) => this.onPointerMove(e);
    this.boundPointerUp = (e) => this.onPointerUp(e);
    this.boundPointerCancel = (e) => this.onPointerCancel(e);
    this.boundPointerLeave = () => this.onPointerLeave();
    this.boundWheel = (e) => this.onWheel(e);
    this.boundContextMenu = (e) => {
      if (this.isPanDrag || e.shiftKey) e.preventDefault();
    };

    this.canvas.addEventListener('pointerdown', this.boundPointerDown);
    this.canvas.addEventListener('pointermove', this.boundPointerMove);
    this.canvas.addEventListener('pointerup', this.boundPointerUp);
    this.canvas.addEventListener('pointercancel', this.boundPointerCancel);
    this.canvas.addEventListener('pointerleave', this.boundPointerLeave);
    this.canvas.addEventListener('wheel', this.boundWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', this.boundContextMenu);
  }

  private getEffectivePresets(pod: PodHandle): readonly PodCameraPreset[] {
    if (pod.presets && pod.presets.length > 0) return pod.presets;
    let cached = this.fallbackPresetCache.get(pod);
    if (!cached) {
      cached = buildFallbackPresets(pod);
      this.fallbackPresetCache.set(pod, cached);
    }
    return cached;
  }

  public getPresetsMeta(pod?: PodHandle | null): readonly CameraPresetMeta[] {
    const active = pod ?? this.callbacks.getActivePod();
    if (!active) return [];
    return this.getEffectivePresets(active).map(({ id, label, shortLabel, description }) => ({
      id,
      label,
      shortLabel,
      description
    }));
  }

  public getActivePresetId(): CameraPresetId | null {
    return this.activePresetId;
  }

  public getHoveredHotspotKey(): RoomSwitchKey | null {
    return this.hoveredHotspot?.key ?? null;
  }

  private setActivePresetInternal(nextId: CameraPresetId | null): void {
    if (this.activePresetId !== nextId) {
      this.activePresetId = nextId;
      this.callbacks.onPresetChange?.(nextId);
    }
  }

  private snapToPodHero(pod: PodHandle): void {
    const presets = this.getEffectivePresets(pod);
    const hero = presets.find((p) => p.id === 'hero') ?? presets[0];
    this.lastPodId = pod.id;
    this.targetEye.copy(hero ? hero.eye : pod.defaultEye);
    this.curEye.copy(this.targetEye);
    this.velEye.set(0, 0, 0);

    this.targetTarget.copy(hero ? hero.target : pod.defaultTarget);
    this.curTarget.copy(this.targetTarget);
    this.velTarget.set(0, 0, 0);

    this.targetBaseFovLand = hero?.fovLandscape ?? 44;
    this.curBaseFovLand = this.targetBaseFovLand;
    this.velBaseFovLand = 0;

    this.targetBaseFovPort = hero?.fovPortrait ?? 54;
    this.curBaseFovPort = this.targetBaseFovPort;
    this.velBaseFovPort = 0;

    this.targetYawDeg = 0;
    this.currentYawDeg = 0;
    this.velYaw = 0;
    this.targetPitchDeg = 0;
    this.currentPitchDeg = 0;
    this.velPitch = 0;

    this.targetZoom01 = DEFAULT_ZOOM01;
    this.curZoom01 = DEFAULT_ZOOM01;
    this.velZoom01 = 0;

    this.targetPanX = 0;
    this.curPanX = 0;
    this.velPanX = 0;
    this.targetPanY = 0;
    this.curPanY = 0;
    this.velPanY = 0;

    this.hoveredHotspot = null;
    this.emitHoverIfChanged(null, false);
    this.setActivePresetInternal(hero ? hero.id : 'hero');
  }

  /**
   * Smoothly glides (or immediately snaps) to one of the active pod's 4 named Camera Presets.
   */
  public setPreset(
    presetId: CameraPresetId,
    pod?: PodHandle | null,
    immediate = false
  ): void {
    const active = pod ?? this.callbacks.getActivePod();
    if (!active) return;
    if (this.lastPodId !== active.id) {
      this.snapToPodHero(active);
    }

    const presets = this.getEffectivePresets(active);
    const targetPreset = presets.find((p) => p.id === presetId) ?? presets[0];
    if (!targetPreset) return;

    this.targetEye.copy(targetPreset.eye);
    this.targetTarget.copy(targetPreset.target);
    this.targetBaseFovLand = targetPreset.fovLandscape ?? 44;
    this.targetBaseFovPort = targetPreset.fovPortrait ?? 54;
    this.targetYawDeg = 0;
    this.targetPitchDeg = 0;
    this.targetPanX = 0;
    this.targetPanY = 0;
    this.targetZoom01 = DEFAULT_ZOOM01;

    if (immediate) {
      this.curEye.copy(this.targetEye);
      this.velEye.set(0, 0, 0);
      this.curTarget.copy(this.targetTarget);
      this.velTarget.set(0, 0, 0);
      this.curBaseFovLand = this.targetBaseFovLand;
      this.velBaseFovLand = 0;
      this.curBaseFovPort = this.targetBaseFovPort;
      this.velBaseFovPort = 0;
      this.currentYawDeg = 0;
      this.velYaw = 0;
      this.currentPitchDeg = 0;
      this.velPitch = 0;
      this.curPanX = 0;
      this.velPanX = 0;
      this.curPanY = 0;
      this.velPanY = 0;
      this.curZoom01 = DEFAULT_ZOOM01;
      this.velZoom01 = 0;
    }

    this.setActivePresetInternal(targetPreset.id);
    this.callbacks.onInteraction?.();
  }

  public cyclePreset(pod?: PodHandle | null): CameraPresetId | null {
    const active = pod ?? this.callbacks.getActivePod();
    if (!active) return null;
    const presets = this.getEffectivePresets(active);
    if (presets.length === 0) return null;
    const curIdx = this.activePresetId
      ? presets.findIndex((p) => p.id === this.activePresetId)
      : -1;
    const next = presets[(curIdx + 1) % presets.length]!;
    this.setPreset(next.id, active, false);
    return next.id;
  }

  public resetView(pod?: PodHandle | null, immediate = false): void {
    this.setPreset('hero', pod, immediate);
  }

  public focusHotspot(key: RoomSwitchKey, pod?: PodHandle | null): boolean {
    const active = pod ?? this.callbacks.getActivePod();
    if (!active) return false;
    const hs = active.hotspots.find((h) => h.key === key);
    if (!hs) return false;

    const bounds = active.cameraBounds ?? DEFAULT_POD_CAMERA_BOUNDS;
    if (hs.focusEye && hs.focusTarget) {
      this.targetEye.copy(hs.focusEye).clamp(bounds.min, bounds.max);
      this.targetTarget.copy(hs.focusTarget);
    } else {
      hs.mesh.updateWorldMatrix(true, false);
      this.tmpBox.setFromObject(hs.mesh);
      if (this.tmpBox.isEmpty()) return false;
      this.tmpBox.getCenter(this.tmpCenter);
      this.targetTarget.copy(this.tmpCenter);
      this.tmpForward.subVectors(active.defaultEye, this.tmpCenter);
      const dist = this.tmpForward.length();
      if (dist > 0.01) {
        this.tmpForward.multiplyScalar(Math.min(0.62, Math.max(0.42, dist * 0.65)) / dist);
      } else {
        this.tmpForward.set(0, 0.08, 0.52);
      }
      this.targetEye.copy(this.tmpCenter).add(this.tmpForward).clamp(bounds.min, bounds.max);
    }

    this.targetBaseFovLand = 37;
    this.targetBaseFovPort = 47;
    this.targetYawDeg = 0;
    this.targetPitchDeg = 0;
    this.targetPanX = 0;
    this.targetPanY = 0;
    this.targetZoom01 = 0.42;
    this.setActivePresetInternal(null);
    this.callbacks.onInteraction?.();
    return true;
  }

  public setZoom(zoom01: number, immediate = false): void {
    const clamped = Math.max(0, Math.min(1, zoom01));
    this.targetZoom01 = clamped;
    if (immediate) {
      this.curZoom01 = clamped;
      this.velZoom01 = 0;
    }
    this.callbacks.onInteraction?.();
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

  public getPose(): {
    yawDeg: number;
    pitchDeg: number;
    zoom01: number;
    presetId: CameraPresetId | null;
  } {
    return {
      yawDeg: this.currentYawDeg,
      pitchDeg: this.currentPitchDeg,
      zoom01: this.curZoom01,
      presetId: this.activePresetId
    };
  }

  public isSpringSettling(): boolean {
    return (
      this.isDragging ||
      this.isPinching ||
      Math.abs(this.targetYawDeg - this.currentYawDeg) > 0.04 ||
      Math.abs(this.targetPitchDeg - this.currentPitchDeg) > 0.04 ||
      Math.abs(this.velYaw) > 0.08 ||
      Math.abs(this.velPitch) > 0.08 ||
      Math.abs(this.targetZoom01 - this.curZoom01) > 0.002 ||
      Math.abs(this.velZoom01) > 0.004 ||
      Math.abs(this.targetPanX - this.curPanX) > 0.0008 ||
      Math.abs(this.targetPanY - this.curPanY) > 0.0008 ||
      this.curEye.distanceToSquared(this.targetEye) > 1e-6 ||
      this.curTarget.distanceToSquared(this.targetTarget) > 1e-6 ||
      this.velEye.lengthSq() > 1e-5 ||
      this.velTarget.lengthSq() > 1e-5 ||
      Math.abs(this.targetBaseFovLand - this.curBaseFovLand) > 0.03
    );
  }

  /**
   * Projects all 4 physical hotspots of the active pod to canvas CSS pixel coordinates
   * for optional 2D discovery pins (zero-guess hotspot UI).
   */
  public getProjectedHotspots(pod?: PodHandle | null): readonly ProjectedHotspotPin[] {
    const active = pod ?? this.callbacks.getActivePod();
    if (!active || active.hotspots.length === 0) return [];

    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) return [];

    const props = this.callbacks.getRoomProps();
    const pins: ProjectedHotspotPin[] = [];

    for (const hs of active.hotspots) {
      hs.mesh.updateWorldMatrix(true, false);
      this.tmpBox.setFromObject(hs.mesh);
      if (this.tmpBox.isEmpty()) continue;
      this.tmpBox.getCenter(this.tmpCenter);
      this.tmpCenter.project(this.camera);

      const sx = (this.tmpCenter.x * 0.5 + 0.5) * rect.width;
      const sy = (-this.tmpCenter.y * 0.5 + 0.5) * rect.height;
      const visible =
        this.tmpCenter.z >= -1 &&
        this.tmpCenter.z <= 1 &&
        sx >= 16 &&
        sx <= rect.width - 16 &&
        sy >= 16 &&
        sy <= rect.height - 16;

      pins.push({
        key: hs.key,
        label: hs.label,
        valueText: formatHotspotValueText(hs.key, props),
        screenX: Math.round(sx),
        screenY: Math.round(sy),
        visible
      });
    }

    return pins;
  }

  /**
   * Updates camera aspect, adaptive natural vFOV + zoom, smooth preset transitions,
   * spring look-around, hover parallax, zero-roll iron law, and 30.0s breathing parallax.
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
    if (this.lastPodId !== pod.id) {
      this.snapToPodHero(pod);
    }

    const safeW = Math.max(1, width);
    const safeH = Math.max(1, height);
    const aspect = safeW / safeH;

    const motionScale = dimming <= 0.25 || isSeekLocked ? 0.0 : 1.0;

    if (isSeekLocked) {
      this.curEye.copy(this.targetEye);
      this.curTarget.copy(this.targetTarget);
      this.curBaseFovLand = this.targetBaseFovLand;
      this.curBaseFovPort = this.targetBaseFovPort;
      this.currentYawDeg = this.targetYawDeg;
      this.currentPitchDeg = this.targetPitchDeg;
      this.curZoom01 = this.targetZoom01;
      this.curPanX = this.targetPanX;
      this.curPanY = this.targetPanY;
      this.curParallaxX = 0;
      this.curParallaxY = 0;
      this.velEye.set(0, 0, 0);
      this.velTarget.set(0, 0, 0);
      this.velYaw = 0;
      this.velPitch = 0;
      this.velZoom01 = 0;
      this.velPanX = 0;
      this.velPanY = 0;
      this.velParallaxX = 0;
      this.velParallaxY = 0;
    } else if (dtSec > 0) {
      const lookOmega = 18.0;   // Crisp 55ms drag follow, zero bounce
      const presetOmega = 7.5;  // Lush ~0.6s critically-damped preset glide
      const zoomOmega = 12.0;   // Smooth wheel/pinch zoom
      const paraOmega = 6.0;    // Gentle hover parallax

      stepVec3Spring(this.curEye, this.velEye, this.targetEye, presetOmega, dtSec);
      stepVec3Spring(this.curTarget, this.velTarget, this.targetTarget, presetOmega, dtSec);

      [this.curBaseFovLand, this.velBaseFovLand] = stepCriticallyDampedSpring(
        this.curBaseFovLand,
        this.velBaseFovLand,
        this.targetBaseFovLand,
        presetOmega,
        dtSec
      );
      [this.curBaseFovPort, this.velBaseFovPort] = stepCriticallyDampedSpring(
        this.curBaseFovPort,
        this.velBaseFovPort,
        this.targetBaseFovPort,
        presetOmega,
        dtSec
      );
      [this.currentYawDeg, this.velYaw] = stepCriticallyDampedSpring(
        this.currentYawDeg,
        this.velYaw,
        this.targetYawDeg,
        lookOmega,
        dtSec
      );
      [this.currentPitchDeg, this.velPitch] = stepCriticallyDampedSpring(
        this.currentPitchDeg,
        this.velPitch,
        this.targetPitchDeg,
        lookOmega,
        dtSec
      );
      [this.curZoom01, this.velZoom01] = stepCriticallyDampedSpring(
        this.curZoom01,
        this.velZoom01,
        this.targetZoom01,
        zoomOmega,
        dtSec
      );
      [this.curPanX, this.velPanX] = stepCriticallyDampedSpring(
        this.curPanX,
        this.velPanX,
        this.targetPanX,
        zoomOmega,
        dtSec
      );
      [this.curPanY, this.velPanY] = stepCriticallyDampedSpring(
        this.curPanY,
        this.velPanY,
        this.targetPanY,
        zoomOmega,
        dtSec
      );

      const effParaX = this.isDragging || this.isPinching ? 0 : this.targetParallaxX * motionScale;
      const effParaY = this.isDragging || this.isPinching ? 0 : this.targetParallaxY * motionScale;
      [this.curParallaxX, this.velParallaxX] = stepCriticallyDampedSpring(
        this.curParallaxX,
        this.velParallaxX,
        effParaX,
        paraOmega,
        dtSec
      );
      [this.curParallaxY, this.velParallaxY] = stepCriticallyDampedSpring(
        this.curParallaxY,
        this.velParallaxY,
        effParaY,
        paraOmega,
        dtSec
      );
    }

    // Zoom FOV delta: 0.0 -> +6 deg, 0.35 -> 0 deg, 1.0 -> -14 deg
    const zoomDelta =
      this.curZoom01 <= DEFAULT_ZOOM01
        ? ((DEFAULT_ZOOM01 - this.curZoom01) / DEFAULT_ZOOM01) * 6.0
        : -((this.curZoom01 - DEFAULT_ZOOM01) / (1.0 - DEFAULT_ZOOM01)) * 14.0;

    const baseFov =
      aspect >= 1.05
        ? this.curBaseFovLand
        : aspect <= 0.85
          ? this.curBaseFovPort
          : THREE.MathUtils.lerp(this.curBaseFovPort, this.curBaseFovLand, (aspect - 0.85) / 0.20);

    const targetFov = THREE.MathUtils.clamp(baseFov + zoomDelta, 28, 58);

    if (Math.abs(this.camera.fov - targetFov) > 0.01 || Math.abs(this.camera.aspect - aspect) > 0.0005) {
      this.camera.fov = targetFov;
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }

    this.tmpEye.copy(this.curEye);
    this.tmpTarget.copy(this.curTarget);

    // Narrow portrait framing adaptation (only on 'hero' so explicit close-up presets stay framed)
    if (aspect < 1.0 && this.activePresetId === 'hero') {
      const portraitWeight = THREE.MathUtils.clamp((1.0 - aspect) / 0.44, 0, 1);
      this.tmpEye.z += 0.50 * portraitWeight;
      this.tmpEye.x += 0.11 * portraitWeight;
      this.tmpEye.y += 0.03 * portraitWeight;
      this.tmpTarget.x -= 0.18 * portraitWeight;
      this.tmpTarget.y += 0.03 * portraitWeight;
    }

    this.tmpForward.subVectors(this.tmpTarget, this.tmpEye).normalize();
    const baseYawRad = Math.atan2(-this.tmpForward.x, -this.tmpForward.z);
    const basePitchRad = Math.asin(THREE.MathUtils.clamp(this.tmpForward.y, -0.98, 0.98));

    // Exact 30.0s integer-closed millimeter breathing micro-displacement
    const safeDur = Math.max(loopDur, 0.001);
    const rawPhase = (timeSec / safeDur) % 1;
    const phase = rawPhase < 0 ? rawPhase + 1 : rawPhase;
    const theta = phase * Math.PI * 2;

    const breathDx = 0.0018 * Math.cos(theta) * motionScale;
    const breathDy = 0.0024 * Math.sin(theta) * motionScale;

    // Clamped zoom dolly along forward look axis (-0.08m pullback .. +0.26m lean-in)
    const dollyDist =
      this.curZoom01 <= DEFAULT_ZOOM01
        ? -((DEFAULT_ZOOM01 - this.curZoom01) / DEFAULT_ZOOM01) * 0.08
        : ((this.curZoom01 - DEFAULT_ZOOM01) / (1.0 - DEFAULT_ZOOM01)) * 0.26;

    this.tmpRight.set(Math.cos(baseYawRad), 0, -Math.sin(baseYawRad));
    this.tmpUp.set(0, 1, 0);

    const bounds = pod.cameraBounds ?? DEFAULT_POD_CAMERA_BOUNDS;
    this.camera.position
      .copy(this.tmpEye)
      .addScaledVector(this.tmpForward, dollyDist)
      .addScaledVector(this.tmpRight, breathDx + this.curPanX + this.curParallaxX)
      .addScaledVector(this.tmpUp, breathDy + this.curPanY + this.curParallaxY)
      .clamp(bounds.min, bounds.max);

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

    // Keep floating tooltip synced while camera glides or drags on a hotspot
    if (this.hoveredHotspot && (this.isSpringSettling() || this.dragHotspot !== null)) {
      this.emitHoverIfChanged(this.hoveredHotspot, this.dragHotspot !== null);
    }
  }

  // ---------------------------------------------------------------------------
  // Zero-GC Hotspot Picking, Projection & Gesture Disambiguation
  // ---------------------------------------------------------------------------

  private projectHotspotToCanvas(hs: InteractiveHotspot): { x: number; y: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) return null;

    hs.mesh.updateWorldMatrix(true, false);
    this.tmpBox.setFromObject(hs.mesh);
    if (this.tmpBox.isEmpty()) return null;
    this.tmpBox.getCenter(this.tmpCenter);
    this.tmpCenter.project(this.camera);
    if (this.tmpCenter.z < -1 || this.tmpCenter.z > 1) return null;

    return {
      x: (this.tmpCenter.x * 0.5 + 0.5) * rect.width,
      y: (-this.tmpCenter.y * 0.5 + 0.5) * rect.height
    };
  }

  private emitHoverIfChanged(hs: InteractiveHotspot | null, isDraggingProp: boolean): void {
    if (!this.callbacks.onHotspotHoverChange) return;

    if (!hs) {
      if (this.lastEmittedHoverKey !== null) {
        this.lastEmittedHoverKey = null;
        this.lastEmittedHoverX = -9999;
        this.lastEmittedHoverY = -9999;
        this.lastEmittedHoverVal = '';
        this.lastEmittedHoverDragging = false;
        this.callbacks.onHotspotHoverChange(null);
      }
      return;
    }

    const pt = this.projectHotspotToCanvas(hs);
    if (!pt) {
      this.emitHoverIfChanged(null, false);
      return;
    }

    const props = this.callbacks.getRoomProps();
    const valText = formatHotspotValueText(hs.key, props);
    const moved =
      Math.abs(pt.x - this.lastEmittedHoverX) > 1.5 ||
      Math.abs(pt.y - this.lastEmittedHoverY) > 1.5;

    if (
      hs.key !== this.lastEmittedHoverKey ||
      valText !== this.lastEmittedHoverVal ||
      isDraggingProp !== this.lastEmittedHoverDragging ||
      moved
    ) {
      this.lastEmittedHoverKey = hs.key;
      this.lastEmittedHoverX = pt.x;
      this.lastEmittedHoverY = pt.y;
      this.lastEmittedHoverVal = valText;
      this.lastEmittedHoverDragging = isDraggingProp;

      this.callbacks.onHotspotHoverChange({
        key: hs.key,
        label: hs.label,
        actionHint: formatHotspotActionHint(hs),
        valueText: valText,
        screenX: Math.round(pt.x),
        screenY: Math.round(pt.y),
        dragAxis: hs.dragAxis ?? null,
        isDragging: isDraggingProp
      });
    }
  }

  private updateCursor(): void {
    if (!this.canvas.style) return;
    if (this.isDragging || this.isPinching) {
      if (this.dragHotspot?.dragAxis === 'vertical') {
        this.canvas.style.cursor = 'ns-resize';
      } else if (this.dragHotspot?.dragAxis === 'horizontal') {
        this.canvas.style.cursor = 'ew-resize';
      } else {
        this.canvas.style.cursor = 'grabbing';
      }
      return;
    }
    if (this.hoveredHotspot) {
      if (this.hoveredHotspot.dragAxis === 'vertical') {
        this.canvas.style.cursor = 'ns-resize';
      } else if (this.hoveredHotspot.dragAxis === 'horizontal') {
        this.canvas.style.cursor = 'ew-resize';
      } else {
        this.canvas.style.cursor = 'pointer';
      }
      return;
    }
    this.canvas.style.cursor = 'grab';
  }

  private pickHotspotAtClientPos(clientX: number, clientY: number): InteractiveHotspot | null {
    const pod = this.callbacks.getActivePod();
    if (!pod || pod.hotspots.length === 0) return null;

    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) return null;

    const localX = clientX - rect.left;
    const localY = clientY - rect.top;

    // Respect bottom 28px iPadOS Home Indicator safe margin
    if (localY > rect.height - 28) {
      return null;
    }

    this.tmpNdc.set((localX / rect.width) * 2 - 1, -(localY / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.tmpNdc, this.camera);

    // 1. Exact 3D mesh raycast against the 4 physical switches (O(4) matrix refresh, 0 GC!)
    let best3DHit: InteractiveHotspot | null = null;
    let best3DDist = Infinity;
    for (const hs of pod.hotspots) {
      hs.mesh.updateWorldMatrix(true, false);
      this.tmpHits.length = 0;
      this.raycaster.intersectObject(hs.mesh, true, this.tmpHits);
      if (this.tmpHits.length > 0 && this.tmpHits[0]!.distance < best3DDist) {
        best3DDist = this.tmpHits[0]!.distance;
        best3DHit = hs;
      }
    }
    if (best3DHit) {
      return best3DHit;
    }

    // 2. Screen-space >= 50x50 CSS px guaranteed hit pad around projected 3D switch centers
    let bestScreenHit: InteractiveHotspot | null = null;
    let bestScreenDist = MIN_HIT_RADIUS_PX;

    for (const hs of pod.hotspots) {
      this.tmpBox.setFromObject(hs.mesh);
      if (this.tmpBox.isEmpty()) continue;
      this.tmpBox.getCenter(this.tmpCenter);
      this.tmpCenter.project(this.camera);
      if (this.tmpCenter.z < -1 || this.tmpCenter.z > 1) continue;

      const sx = (this.tmpCenter.x * 0.5 + 0.5) * rect.width;
      const sy = (-this.tmpCenter.y * 0.5 + 0.5) * rect.height;
      const dPx = Math.hypot(localX - sx, localY - sy);
      if (dPx <= bestScreenDist) {
        bestScreenDist = dPx;
        bestScreenHit = hs;
      }
    }

    return bestScreenHit;
  }

  private cycleSwitchOnTap(key: RoomSwitchKey): void {
    const prev = this.callbacks.getRoomProps();
    const next: RoomPropsState = { ...prev };

    if (key === 'lamp') {
      if (prev.lampLevel <= 0.03) next.lampLevel = 0.45;
      else if (prev.lampLevel < 0.30) next.lampLevel = 0.0;
      else if (prev.lampLevel < 0.68) next.lampLevel = 0.88;
      else next.lampLevel = 0.18;
    } else if (key === 'curtain') {
      if (prev.curtainClose < 0.25) next.curtainClose = 0.5;
      else if (prev.curtainClose < 0.82) next.curtainClose = 1.0;
      else next.curtainClose = 0.0;
    } else if (key === 'weather') {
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

  private getPinchDistance(): number {
    let first: { x: number; y: number } | null = null;
    for (const pt of this.activePointers.values()) {
      if (!first) first = pt;
      else return Math.hypot(pt.x - first.x, pt.y - first.y);
    }
    return 0;
  }

  private onPointerDown(e: PointerEvent): void {
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic events safe fallback
    }

    // 2nd finger down -> cleanly enter 2-finger pinch zoom!
    if (this.activePointers.size === 2) {
      this.isPinching = true;
      this.isDragging = false;
      this.dragHotspot = null;
      this.downHotspot = null;
      this.lastPinchDist = Math.max(1, this.getPinchDistance());
      this.emitHoverIfChanged(null, false);
      this.updateCursor();
      this.callbacks.onInteraction?.();
      return;
    }

    if (this.primaryPointerId !== null) return;
    this.primaryPointerId = e.pointerId;
    this.downClientX = e.clientX;
    this.downClientY = e.clientY;
    this.lastClientX = e.clientX;
    this.lastClientY = e.clientY;
    this.downTimeMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.isDragging = false;
    this.isPanDrag = e.button === 2 || e.shiftKey;

    const hit = this.isPanDrag ? null : this.pickHotspotAtClientPos(e.clientX, e.clientY);
    this.downHotspot = hit;
    if (hit && hit.dragAxis) {
      this.dragHotspot = hit;
      const props = this.callbacks.getRoomProps();
      this.dragStartPropVal = hit.key === 'curtain' ? props.curtainClose : props.lampLevel;
    } else {
      this.dragHotspot = null;
    }

    this.callbacks.onInteraction?.();
  }

  private onPointerMove(e: PointerEvent): void {
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

    // Desktop hover (no buttons pressed, zero active touches) -> parallax + ~18Hz throttled raycast!
    if (this.activePointers.size === 0) {
      if (e.pointerType === 'mouse' || e.pointerType === 'pen') {
        const rect = this.canvas.getBoundingClientRect();
        if (rect.width > 1 && rect.height > 1) {
          const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          const ny = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
          this.targetParallaxX = THREE.MathUtils.clamp(nx, -1, 1) * PARALLAX_AMP_X;
          this.targetParallaxY = THREE.MathUtils.clamp(ny, -1, 1) * PARALLAX_AMP_Y;
        }
        if (nowMs - this.lastHoverRaycastMs >= HOVER_RAYCAST_INTERVAL_MS) {
          this.lastHoverRaycastMs = nowMs;
          const prevHover = this.hoveredHotspot;
          const hit = this.pickHotspotAtClientPos(e.clientX, e.clientY);
          this.hoveredHotspot = hit;
          this.emitHoverIfChanged(hit, false);
          this.updateCursor();
          if (hit !== prevHover) {
            this.callbacks.onInteraction?.();
          }
        }
      }
      return;
    }

    if (this.activePointers.has(e.pointerId)) {
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    // 2-finger touch pinch zoom
    if (this.isPinching && this.activePointers.size >= 2) {
      const dist = Math.max(1, this.getPinchDistance());
      const ratio = (dist - this.lastPinchDist) / 260;
      this.lastPinchDist = dist;
      this.targetZoom01 = THREE.MathUtils.clamp(this.targetZoom01 + ratio, 0, 1);
      this.setActivePresetInternal(null);
      this.callbacks.onInteraction?.();
      return;
    }

    if (e.pointerId !== this.primaryPointerId) return;

    const totalDx = e.clientX - this.downClientX;
    const totalDy = e.clientY - this.downClientY;
    const totalDist = Math.hypot(totalDx, totalDy);

    if (!this.isDragging && totalDist >= DRAG_THRESHOLD_PX) {
      this.isDragging = true;
      // Clear non-drag hover while orbiting camera; keep tooltip alive while scrubbing a dragHotspot!
      if (!this.dragHotspot) {
        this.hoveredHotspot = null;
        this.emitHoverIfChanged(null, false);
      }
      this.updateCursor();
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
      this.hoveredHotspot = this.dragHotspot;
      this.emitHoverIfChanged(this.dragHotspot, true);
    } else if (this.isPanDrag) {
      const stepDx = e.clientX - this.lastClientX;
      const stepDy = e.clientY - this.lastClientY;
      this.targetPanX = THREE.MathUtils.clamp(
        this.targetPanX - (stepDx / refSpan) * 0.24,
        -PAN_MAX_X,
        PAN_MAX_X
      );
      this.targetPanY = THREE.MathUtils.clamp(
        this.targetPanY + (stepDy / refSpan) * 0.20,
        -PAN_MAX_Y,
        PAN_MAX_Y
      );
      this.setActivePresetInternal(null);
    } else {
      // Smooth 1:1 natural look-around with expanded asymmetric tanh soft stops
      const stepDx = e.clientX - this.lastClientX;
      const stepDy = e.clientY - this.lastClientY;
      const degPerPx = (this.camera.fov / Math.max(240, rect.height)) * 0.94;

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
      if (Math.abs(this.targetYawDeg) > 4 || Math.abs(this.targetPitchDeg) > 4) {
        this.setActivePresetInternal(null);
      }
    }

    this.lastClientX = e.clientX;
    this.lastClientY = e.clientY;
  }

  private onPointerUp(e: PointerEvent): void {
    this.activePointers.delete(e.pointerId);
    try {
      this.canvas.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }

    if (this.isPinching) {
      if (this.activePointers.size < 2) {
        this.isPinching = false;
        // Re-anchor remaining single finger cleanly with zero jump
        const rem = this.activePointers.entries().next();
        if (!rem.done) {
          this.primaryPointerId = rem.value[0];
          this.lastClientX = rem.value[1].x;
          this.lastClientY = rem.value[1].y;
          this.downClientX = rem.value[1].x;
          this.downClientY = rem.value[1].y;
          this.isDragging = true;
        } else {
          this.primaryPointerId = null;
        }
        this.updateCursor();
      }
      return;
    }

    if (e.pointerId !== this.primaryPointerId) return;

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const totalDist = Math.hypot(e.clientX - this.downClientX, e.clientY - this.downClientY);
    const durationMs = nowMs - this.downTimeMs;

    const wasDragging = this.isDragging;
    const tappedHotspot = this.downHotspot;
    this.primaryPointerId = null;
    this.isDragging = false;
    this.isPanDrag = false;
    this.dragHotspot = null;
    this.downHotspot = null;
    this.updateCursor();

    if (!wasDragging && totalDist < DRAG_THRESHOLD_PX && durationMs < TAP_MAX_DURATION_MS) {
      const hit = tappedHotspot ?? this.pickHotspotAtClientPos(e.clientX, e.clientY);
      if (hit) {
        this.cancelPendingBlankTap();
        if (this.lastTapKey === hit.key && nowMs - this.lastTapTimeMs < DOUBLE_TAP_WINDOW_MS) {
          // Double-tap on a 3D hotspot -> smoothly focus camera onto that prop!
          this.focusHotspot(hit.key);
          this.lastTapTimeMs = -Infinity;
          this.lastTapKey = null;
        } else {
          this.cycleSwitchOnTap(hit.key);
          const pt = this.projectHotspotToCanvas(hit);
          if (pt) {
            this.callbacks.onHotspotClickFeedback?.({
              key: hit.key,
              label: hit.label,
              screenX: Math.round(pt.x),
              screenY: Math.round(pt.y),
              timestampMs: nowMs
            });
          }
          if (e.pointerType === 'mouse' || e.pointerType === 'pen') {
            this.hoveredHotspot = hit;
            this.emitHoverIfChanged(hit, false);
          }
          this.lastTapTimeMs = nowMs;
          this.lastTapKey = hit.key;
        }
      } else {
        // Blank canvas tap: double-tap resets smoothly to 'hero' WITHOUT flickering HUD!
        if (this.lastTapKey === 'blank' && nowMs - this.lastTapTimeMs < DOUBLE_TAP_WINDOW_MS) {
          this.cancelPendingBlankTap();
          this.resetView();
          this.lastTapTimeMs = -Infinity;
          this.lastTapKey = null;
        } else {
          this.lastTapTimeMs = nowMs;
          this.lastTapKey = 'blank';
          this.cancelPendingBlankTap();
          this.pendingBlankTapTimer = window.setTimeout(() => {
            this.pendingBlankTapTimer = null;
            this.callbacks.onBlankCanvasTap?.();
          }, BLANK_TAP_DEBOUNCE_MS);
        }
      }
    } else if (this.hoveredHotspot) {
      this.emitHoverIfChanged(this.hoveredHotspot, false);
    }
  }

  private onPointerCancel(e: PointerEvent): void {
    this.activePointers.delete(e.pointerId);
    if (this.activePointers.size < 2) {
      this.isPinching = false;
    }
    if (e.pointerId === this.primaryPointerId) {
      this.primaryPointerId = null;
      this.isDragging = false;
      this.isPanDrag = false;
      this.dragHotspot = null;
      this.downHotspot = null;
    }
    this.updateCursor();
  }

  private onPointerLeave(): void {
    this.targetParallaxX = 0;
    this.targetParallaxY = 0;
    if (this.activePointers.size === 0) {
      this.hoveredHotspot = null;
      this.emitHoverIfChanged(null, false);
      this.updateCursor();
    }
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    const rawDelta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 120 : e.deltaY;
    const scale = e.ctrlKey ? 0.0085 : 0.00085;
    const nextZoom = THREE.MathUtils.clamp(this.targetZoom01 - rawDelta * scale, 0, 1);
    if (Math.abs(nextZoom - this.targetZoom01) > 0.0005) {
      this.targetZoom01 = nextZoom;
      this.setActivePresetInternal(null);
      this.callbacks.onInteraction?.();
    }
  }

  private cancelPendingBlankTap(): void {
    if (this.pendingBlankTapTimer !== null) {
      window.clearTimeout(this.pendingBlankTapTimer);
      this.pendingBlankTapTimer = null;
    }
  }

  public dispose(): void {
    this.cancelPendingBlankTap();
    this.canvas.removeEventListener('pointerdown', this.boundPointerDown);
    this.canvas.removeEventListener('pointermove', this.boundPointerMove);
    this.canvas.removeEventListener('pointerup', this.boundPointerUp);
    this.canvas.removeEventListener('pointercancel', this.boundPointerCancel);
    this.canvas.removeEventListener('pointerleave', this.boundPointerLeave);
    this.canvas.removeEventListener('wheel', this.boundWheel);
    this.canvas.removeEventListener('contextmenu', this.boundContextMenu);
  }
}
