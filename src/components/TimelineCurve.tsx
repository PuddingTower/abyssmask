import React, { useEffect, useRef } from 'react';
import type { ResolvedTimeline, SleepScheduleConfig, TimelineEval } from '../types';

interface TimelineCurveProps {
  config: SleepScheduleConfig;
  resolved: ResolvedTimeline | null;
  evalState: TimelineEval | null;
  timeWarpActive: boolean;
  onScrub?: (progress01: number) => void;
}

function quintic(u: number): number {
  const c = Math.max(0, Math.min(1, u));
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

export const TimelineCurve: React.FC<TimelineCurveProps> = ({
  config,
  resolved,
  evalState,
  timeWarpActive,
  onScrub
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingRef = useRef(false);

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

    const padX = 16;
    const padTop = 18;
    const padBottom = 22;
    const plotW = w - padX * 2;
    const plotH = h - padTop - padBottom;

    const minDb = Math.min(config.deepDb - 3, -18);
    const maxDb = Math.max(config.shieldDb + 2, 2);
    const xOfMs = (ms: number) => padX + ((ms - resolved.startMs) / Math.max(1, resolved.totalMs)) * plotW;
    const yOfDb = (db: number) => padTop + (1 - (db - minDb) / Math.max(1, maxDb - minDb)) * plotH;

    // Highlight morning anti-footstep window
    const rampX = xOfMs(resolved.rampStartMs);
    const shieldX = xOfMs(resolved.shieldStartMs);
    const endX = padX + plotW;
    const gradZone = ctx.createLinearGradient(rampX, 0, endX, 0);
    gradZone.addColorStop(0, 'rgba(217, 138, 60, 0.04)');
    gradZone.addColorStop(0.55, 'rgba(217, 138, 60, 0.14)');
    gradZone.addColorStop(1, 'rgba(217, 138, 60, 0.08)');
    ctx.fillStyle = gradZone;
    ctx.fillRect(rampX, padTop, Math.max(2, endX - rampX), plotH);

    // Subtle horizontal grid lines
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    [config.shieldDb, config.fallAsleepDb, config.deepDb].forEach((db) => {
      const y = yOfDb(db);
      ctx.beginPath();
      ctx.moveTo(padX, y);
      ctx.lineTo(padX + plotW, y);
      ctx.stroke();
    });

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
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, padTop + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(220,225,230,0.48)';
      ctx.fillText(m.label, Math.max(padX + 18, Math.min(padX + plotW - 18, x)), padTop - 5);
    });

    // Curve area fill
    const steps = 160;
    const curveGrad = ctx.createLinearGradient(padX, 0, padX + plotW, 0);
    curveGrad.addColorStop(0, 'rgba(62, 142, 155, 0.28)');
    curveGrad.addColorStop(Math.max(0.1, Math.min(0.9, (rampX - padX) / plotW)), 'rgba(62, 142, 155, 0.14)');
    curveGrad.addColorStop(Math.max(0.15, Math.min(0.95, (shieldX - padX) / plotW)), 'rgba(217, 138, 60, 0.34)');
    curveGrad.addColorStop(1, 'rgba(217, 138, 60, 0.22)');

    ctx.beginPath();
    ctx.moveTo(padX, padTop + plotH);
    for (let i = 0; i <= steps; i++) {
      const p = i / steps;
      const db = evalCurveDb(p, config, resolved);
      ctx.lineTo(padX + p * plotW, yOfDb(db));
    }
    ctx.lineTo(padX + plotW, padTop + plotH);
    ctx.closePath();
    ctx.fillStyle = curveGrad;
    ctx.fill();

    // Curve stroke
    const strokeGrad = ctx.createLinearGradient(padX, 0, padX + plotW, 0);
    strokeGrad.addColorStop(0, '#5bb4c2');
    strokeGrad.addColorStop(Math.max(0.1, Math.min(0.9, (rampX - padX) / plotW)), '#3e8e9b');
    strokeGrad.addColorStop(Math.max(0.15, Math.min(0.95, (shieldX - padX) / plotW)), '#d98a3c');
    strokeGrad.addColorStop(1, '#f0b876');

    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const p = i / steps;
      const db = evalCurveDb(p, config, resolved);
      const x = padX + p * plotW;
      const y = yOfDb(db);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = strokeGrad;
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Bottom clock labels
    ctx.font = '10px ui-monospace, SFMono-Regular, monospace';
    ctx.fillStyle = 'rgba(220,224,228,0.52)';
    ctx.textAlign = 'left';
    ctx.fillText(fmtClock(resolved.startMs), padX, h - 6);
    ctx.textAlign = 'center';
    ctx.fillText(fmtClock(resolved.rampStartMs), rampX, h - 6);
    ctx.textAlign = 'right';
    ctx.fillText(fmtClock(resolved.alarmMs), padX + plotW, h - 6);

    // Current playhead
    const pNow = evalState ? Math.max(0, Math.min(1, evalState.progress01)) : 0;
    const curX = padX + pNow * plotW;
    const curDb = evalCurveDb(pNow, config, resolved);
    const curY = yOfDb(curDb);

    ctx.strokeStyle = timeWarpActive ? 'rgba(240, 184, 118, 0.72)' : 'rgba(255, 255, 255, 0.42)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(curX, padTop);
    ctx.lineTo(curX, padTop + plotH);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(curX, curY, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#f8d29c';
    ctx.fill();
    ctx.strokeStyle = '#070c10';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.restore();
  }, [config, resolved, evalState, timeWarpActive]);

  const handlePointer = (clientX: number) => {
    if (!onScrub || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const padX = 16;
    const plotW = Math.max(1, rect.width - padX * 2);
    const p = Math.max(0, Math.min(1, (clientX - rect.left - padX) / plotW));
    onScrub(p);
  };

  return (
    <div
      className="timeline-canvas-wrap"
      onPointerDown={(e) => {
        draggingRef.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        handlePointer(e.clientX);
      }}
      onPointerMove={(e) => {
        if (!draggingRef.current) return;
        handlePointer(e.clientX);
      }}
      onPointerUp={() => {
        draggingRef.current = false;
      }}
      title="点击或拖动可试听整夜任意阶段声景与爬坡音量"
    >
      <canvas ref={canvasRef} />
    </div>
  );
};
