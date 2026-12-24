import React, { useEffect, useRef, useState } from 'react';
import type {
  AuditionStage,
  ResolvedTimeline,
  SleepScheduleConfig,
  TimelineEval
} from '../types';

interface TimelineCurveProps {
  config: SleepScheduleConfig;
  resolved: ResolvedTimeline | null;
  evalState: TimelineEval | null;
  timeWarpActive: boolean;
  auditionStage?: AuditionStage | null;
  onScrub?: (progress01: number) => void;
  onStageDbChange?: (stage: AuditionStage, db: number) => void;
  onStageHandleActivate?: (stage: AuditionStage) => void;
}

const MIN_DB = -26;
const MAX_DB = 5;
const PAD_LEFT = 34;
const PAD_RIGHT = 16;
const PAD_TOP = 20;
const PAD_BOTTOM = 22;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function quintic(u: number): number {
  const c = clamp(u, 0, 1);
  return c * c * c * (c * (c * 6 - 15) + 10);
}

function evalCurveDb(p01: number, config: SleepScheduleConfig, resolved: ResolvedTimeline): number {
  const total = Math.max(1, resolved.totalMs);
  const t = resolved.startMs + p01 * total;
  if (t <= resolved.deepStartMs) {
    const u = (t - resolved.startMs) / Math.max(1, resolved.deepStartMs - resolved.startMs);
    return config.fallAsleepDb + (config.deepDb - config.fallAsleepDb) * quintic(u);
  }
  if (t <= resolved.rampStartMs) {
    return config.deepDb;
  }
  if (t <= resolved.shieldStartMs) {
    const u = (t - resolved.rampStartMs) / Math.max(1, resolved.shieldStartMs - resolved.rampStartMs);
    return config.deepDb + (config.shieldDb - config.deepDb) * quintic(u);
  }
  return config.shieldDb;
}

function fmtClock(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function fmtDb(db: number): string {
  const r = Math.round(db);
  return `${r > 0 ? `+${r}` : r}dB`;
}

interface StageHandlePt {
  stage: AuditionStage;
  x: number;
  y: number;
  db: number;
  color: string;
}

function computeGeometry(w: number, h: number, config: SleepScheduleConfig, resolved: ResolvedTimeline) {
  const plotW = Math.max(1, w - PAD_LEFT - PAD_RIGHT);
  const plotH = Math.max(1, h - PAD_TOP - PAD_BOTTOM);
  const xOfMs = (ms: number) =>
    PAD_LEFT + ((ms - resolved.startMs) / Math.max(1, resolved.totalMs)) * plotW;
  const yOfDb = (db: number) =>
    PAD_TOP + (1 - (db - MIN_DB) / (MAX_DB - MIN_DB)) * plotH;
  const dbOfY = (y: number) =>
    MAX_DB - ((y - PAD_TOP) / plotH) * (MAX_DB - MIN_DB);

  const deepMidMs = (resolved.deepStartMs + resolved.rampStartMs) * 0.5;
  const shieldMidMs = (resolved.shieldStartMs + resolved.alarmMs) * 0.5;

  const handles: StageHandlePt[] = [
    {
      stage: 'fall-asleep',
      x: PAD_LEFT + 6,
      y: yOfDb(config.fallAsleepDb),
      db: config.fallAsleepDb,
      color: '#5bb4c2'
    },
    {
      stage: 'deep-sleep',
      x: clamp(xOfMs(deepMidMs), PAD_LEFT + 28, PAD_LEFT + plotW - 42),
      y: yOfDb(config.deepDb),
      db: config.deepDb,
      color: '#3e8e9b'
    },
    {
      stage: 'shield',
      x: clamp(xOfMs(shieldMidMs), PAD_LEFT + 52, PAD_LEFT + plotW - 22),
      y: yOfDb(config.shieldDb),
      db: config.shieldDb,
      color: '#f0b876'
    }
  ];

  return { plotW, plotH, xOfMs, yOfDb, dbOfY, handles };
}

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

export const TimelineCurve: React.FC<TimelineCurveProps> = ({
  config,
  resolved,
  evalState,
  timeWarpActive,
  auditionStage = null,
  onScrub,
  onStageDbChange,
  onStageHandleActivate
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragModeRef = useRef<{ kind: 'scrub' } | { kind: 'handle'; stage: AuditionStage } | null>(
    null
  );
  const [hoverStage, setHoverStage] = useState<AuditionStage | null>(null);
  const [activeDragStage, setActiveDragStage] = useState<AuditionStage | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !resolved) return;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(200, Math.floor(rect.width));
    const h = Math.max(80, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const { plotW, plotH, xOfMs, yOfDb, handles } = computeGeometry(w, h, config, resolved);
    const endX = PAD_LEFT + plotW;

    // Highlight morning anti-footstep window
    const rampX = xOfMs(resolved.rampStartMs);
    const shieldX = xOfMs(resolved.shieldStartMs);
    const gradZone = ctx.createLinearGradient(rampX, 0, endX, 0);
    gradZone.addColorStop(0, 'rgba(217, 138, 60, 0.04)');
    gradZone.addColorStop(0.55, 'rgba(217, 138, 60, 0.14)');
    gradZone.addColorStop(1, 'rgba(217, 138, 60, 0.08)');
    ctx.fillStyle = gradZone;
    ctx.fillRect(rampX, PAD_TOP, Math.max(2, endX - rampX), plotH);

    // Subtle horizontal grid lines + fixed left Y-axis dB labels
    ctx.font = '9.5px ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const gridDbs = [0, -12, -24];
    gridDbs.forEach((db) => {
      const y = yOfDb(db);
      ctx.strokeStyle = db === 0 ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.055)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(PAD_LEFT, y);
      ctx.lineTo(endX, y);
      ctx.stroke();

      ctx.fillStyle = 'rgba(202, 210, 216, 0.44)';
      ctx.fillText(db === 0 ? '0dB' : String(db), PAD_LEFT - 5, y);
    });
    ctx.textBaseline = 'alphabetic';

    // Top-right alarm callout pill width for phase label collision avoidance
    const alarmLabel = config.alarmEnabled ? `闹钟 ${config.alarmTime}` : '闹钟关';
    ctx.font = '600 10px -apple-system, BlinkMacSystemFont, sans-serif';
    const alarmPillW = Math.ceil(ctx.measureText(alarmLabel).width) + 12;
    const alarmPillH = 16;
    const alarmPillX = endX - alarmPillW;
    const alarmPillY = 2;

    // Vertical phase markers
    const markers = [
      { ms: resolved.deepStartMs, label: '熟睡' },
      { ms: resolved.rampStartMs, label: '脱敏爬坡' },
      { ms: resolved.shieldStartMs, label: '抗震' }
    ];
    ctx.font = '10px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    markers.forEach((m) => {
      const x = xOfMs(m.ms);
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(x, PAD_TOP);
      ctx.lineTo(x, PAD_TOP + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(220,225,230,0.52)';
      const maxLabelX = m.label === '抗震' ? alarmPillX - 18 : endX - 18;
      const lx = clamp(x, PAD_LEFT + 18, Math.max(PAD_LEFT + 18, maxLabelX));
      ctx.fillText(m.label, lx, PAD_TOP - 5);
    });

    // Curve area fill
    const steps = 160;
    const curveGrad = ctx.createLinearGradient(PAD_LEFT, 0, endX, 0);
    curveGrad.addColorStop(0, 'rgba(62, 142, 155, 0.28)');
    curveGrad.addColorStop(clamp((rampX - PAD_LEFT) / plotW, 0.1, 0.9), 'rgba(62, 142, 155, 0.14)');
    curveGrad.addColorStop(clamp((shieldX - PAD_LEFT) / plotW, 0.15, 0.95), 'rgba(217, 138, 60, 0.34)');
    curveGrad.addColorStop(1, 'rgba(217, 138, 60, 0.22)');

    ctx.beginPath();
    ctx.moveTo(PAD_LEFT, PAD_TOP + plotH);
    for (let i = 0; i <= steps; i++) {
      const p = i / steps;
      const db = evalCurveDb(p, config, resolved);
      ctx.lineTo(PAD_LEFT + p * plotW, yOfDb(db));
    }
    ctx.lineTo(endX, PAD_TOP + plotH);
    ctx.closePath();
    ctx.fillStyle = curveGrad;
    ctx.fill();

    // Curve stroke
    const strokeGrad = ctx.createLinearGradient(PAD_LEFT, 0, endX, 0);
    strokeGrad.addColorStop(0, '#5bb4c2');
    strokeGrad.addColorStop(clamp((rampX - PAD_LEFT) / plotW, 0.1, 0.9), '#3e8e9b');
    strokeGrad.addColorStop(clamp((shieldX - PAD_LEFT) / plotW, 0.15, 0.95), '#d98a3c');
    strokeGrad.addColorStop(1, '#f0b876');

    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const p = i / steps;
      const db = evalCurveDb(p, config, resolved);
      const x = PAD_LEFT + p * plotW;
      const y = yOfDb(db);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = strokeGrad;
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Right-end alarm vertical dashed line, endpoint dot, and pill callout
    if (config.alarmEnabled) {
      ctx.strokeStyle = 'rgba(240, 184, 118, 0.72)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.moveTo(endX, PAD_TOP);
      ctx.lineTo(endX, PAD_TOP + plotH);
      ctx.stroke();
      ctx.setLineDash([]);

      const ay = yOfDb(config.shieldDb);
      ctx.beginPath();
      ctx.arc(endX, ay, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#ffd59a';
      ctx.fill();
      ctx.strokeStyle = 'rgba(217, 138, 60, 0.85)';
      ctx.lineWidth = 2;
      ctx.stroke();

      drawRoundRect(ctx, alarmPillX, alarmPillY, alarmPillW, alarmPillH, 8);
      ctx.fillStyle = 'rgba(217, 138, 60, 0.24)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(240, 184, 118, 0.65)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#ffd9a6';
      ctx.font = '600 10px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(alarmLabel, alarmPillX + alarmPillW * 0.5, alarmPillY + alarmPillH * 0.5 + 0.5);
      ctx.textBaseline = 'alphabetic';
    } else {
      drawRoundRect(ctx, alarmPillX, alarmPillY, alarmPillW, alarmPillH, 8);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = 'rgba(202, 208, 214, 0.54)';
      ctx.font = '600 10px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(alarmLabel, alarmPillX + alarmPillW * 0.5, alarmPillY + alarmPillH * 0.5 + 0.5);
      ctx.textBaseline = 'alphabetic';
    }

    // Bottom clock labels
    ctx.font = '10px ui-monospace, SFMono-Regular, monospace';
    ctx.fillStyle = 'rgba(220,224,228,0.52)';
    ctx.textAlign = 'left';
    ctx.fillText(fmtClock(resolved.startMs), PAD_LEFT, h - 6);
    ctx.textAlign = 'center';
    ctx.fillText(fmtClock(resolved.rampStartMs), clamp(rampX, PAD_LEFT + 34, endX - 34), h - 6);
    ctx.textAlign = 'right';
    ctx.fillStyle = config.alarmEnabled ? 'rgba(255, 210, 148, 0.85)' : 'rgba(220,224,228,0.52)';
    ctx.fillText(fmtClock(resolved.alarmMs), endX, h - 6);

    // Current playhead
    const pNow = evalState ? clamp(evalState.progress01, 0, 1) : 0;
    const curX = PAD_LEFT + pNow * plotW;
    const curDb = evalCurveDb(pNow, config, resolved);
    const curY = yOfDb(curDb);

    ctx.strokeStyle = timeWarpActive ? 'rgba(240, 184, 118, 0.72)' : 'rgba(255, 255, 255, 0.36)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(curX, PAD_TOP);
    ctx.lineTo(curX, PAD_TOP + plotH);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(curX, curY, 3.8, 0, Math.PI * 2);
    ctx.fillStyle = '#fff0d6';
    ctx.fill();

    // Interactive double-ring draggable stage volume handles + dB tags
    handles.forEach((hd) => {
      const isFocused =
        auditionStage === hd.stage ||
        activeDragStage === hd.stage ||
        hoverStage === hd.stage;

      if (isFocused) {
        ctx.beginPath();
        ctx.arc(hd.x, hd.y, 11, 0, Math.PI * 2);
        ctx.fillStyle =
          hd.stage === 'shield' ? 'rgba(240, 184, 118, 0.24)' : 'rgba(91, 180, 194, 0.24)';
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(hd.x, hd.y, isFocused ? 6.8 : 5.6, 0, Math.PI * 2);
      ctx.fillStyle = '#070c10';
      ctx.fill();
      ctx.strokeStyle = hd.color;
      ctx.lineWidth = isFocused ? 2.4 : 2.0;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(hd.x, hd.y, 2.4, 0, Math.PI * 2);
      ctx.fillStyle = isFocused ? '#fff6e8' : hd.color;
      ctx.fill();

      // Tiny signed dB tag placed cleanly above or below the dot
      const tag = fmtDb(hd.db);
      const placeBelow = hd.y < PAD_TOP + 16;
      const ty = placeBelow ? Math.min(PAD_TOP + plotH - 4, hd.y + 16) : hd.y - 10;
      const tx = clamp(hd.x, PAD_LEFT + 16, endX - 18);
      ctx.font = '600 9.5px ui-monospace, SFMono-Regular, monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = isFocused
        ? hd.stage === 'shield'
          ? '#ffd9a6'
          : '#b4ecf4'
        : 'rgba(226, 232, 238, 0.68)';
      ctx.fillText(tag, tx, ty);
    });

    ctx.restore();
  }, [config, resolved, evalState, timeWarpActive, auditionStage, hoverStage, activeDragStage]);

  const hitTestHandle = (clientX: number, clientY: number): AuditionStage | null => {
    if (!canvasRef.current || !resolved || !onStageDbChange) return null;
    const rect = canvasRef.current.getBoundingClientRect();
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    const { handles } = computeGeometry(rect.width, rect.height, config, resolved);
    let best: AuditionStage | null = null;
    let bestDist = 18;
    for (const hd of handles) {
      const d = Math.hypot(lx - hd.x, ly - hd.y);
      if (d <= bestDist) {
        bestDist = d;
        best = hd.stage;
      }
    }
    return best;
  };

  const applyHandleDrag = (stage: AuditionStage, clientY: number) => {
    if (!canvasRef.current || !resolved || !onStageDbChange) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const ly = clientY - rect.top;
    const { dbOfY } = computeGeometry(rect.width, rect.height, config, resolved);
    const db = Math.round(clamp(dbOfY(ly), -24, 3));
    onStageDbChange(stage, db);
  };

  const applyScrub = (clientX: number) => {
    if (!onScrub || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const plotW = Math.max(1, rect.width - PAD_LEFT - PAD_RIGHT);
    const p = clamp((clientX - rect.left - PAD_LEFT) / plotW, 0, 1);
    onScrub(p);
  };

  return (
    <div
      className="timeline-canvas-wrap"
      style={{
        cursor: activeDragStage || hoverStage ? 'ns-resize' : 'pointer'
      }}
      onPointerDown={(e) => {
        const hit = hitTestHandle(e.clientX, e.clientY);
        e.currentTarget.setPointerCapture(e.pointerId);
        if (hit) {
          dragModeRef.current = { kind: 'handle', stage: hit };
          setActiveDragStage(hit);
          onStageHandleActivate?.(hit);
          applyHandleDrag(hit, e.clientY);
        } else {
          dragModeRef.current = { kind: 'scrub' };
          setActiveDragStage(null);
          applyScrub(e.clientX);
        }
      }}
      onPointerMove={(e) => {
        const mode = dragModeRef.current;
        if (mode?.kind === 'handle') {
          applyHandleDrag(mode.stage, e.clientY);
        } else if (mode?.kind === 'scrub') {
          applyScrub(e.clientX);
        } else {
          setHoverStage(hitTestHandle(e.clientX, e.clientY));
        }
      }}
      onPointerUp={() => {
        dragModeRef.current = null;
        setActiveDragStage(null);
      }}
      onPointerCancel={() => {
        dragModeRef.current = null;
        setActiveDragStage(null);
      }}
      onPointerLeave={() => {
        if (!dragModeRef.current) setHoverStage(null);
      }}
      title="上下拖动曲线圆点调整阶段音量并试听，点击其他区域可跳转试听任意时刻"
    >
      <canvas ref={canvasRef} />
    </div>
  );
};
