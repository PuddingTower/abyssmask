import React, { useEffect, useRef } from 'react';

interface SpectrumHudProps {
  sampleRate: number;
  isPlaying: boolean;
  isVisible: boolean;
  accentHex?: string;
  footstepActive?: boolean;
  getFrequencyData: (target: Uint8Array) => boolean;
  getFrequencyBinCount?: () => number;
}

const BAR_COUNT = 48;
const TARGET_FRAME_MS = 38; // ~26 fps: silky visual motion at <45% of 60fps canvas power cost!

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [62, 142, 155];
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)
    ? [r, g, b]
    : [62, 142, 155];
}

export const SpectrumHud: React.FC<SpectrumHudProps> = ({
  sampleRate,
  isPlaying,
  isVisible,
  accentHex = '#3E8E9B',
  footstepActive = false,
  getFrequencyData,
  getFrequencyBinCount
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const smoothRef = useRef<Float32Array>(new Float32Array(BAR_COUNT));
  const peakRef = useRef<Float32Array>(new Float32Array(BAR_COUNT));
  const autoGainRef = useRef<number>(1.35);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    // Zero CPU/GPU when HUD is hidden, dimmed to blackout, or tab is hidden!
    if (!isVisible) return;

    let raf = 0;
    let lastDrawMs = -Infinity;
    const [ar, ag, ab] = hexToRgb(accentHex);
    const binCount = Math.max(512, getFrequencyBinCount ? getFrequencyBinCount() : 2048);
    const bins = new Uint8Array(binCount);
    const smoothed = smoothRef.current;
    const peaks = peakRef.current;

    const renderOnce = (nowMs: number) => {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(160, Math.floor(rect.width));
      const h = Math.max(44, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      // Log-frequency mapping: 32 Hz .. 4000 Hz
      const fMin = 32;
      const fMax = 4000;
      const logSpan = Math.log(fMax / fMin);
      const xOfFreq = (f: number) =>
        (Math.log(Math.max(fMin, Math.min(fMax, f)) / fMin) / logSpan) * w;

      const hasData = isPlaying && getFrequencyData(bins);
      const nyquist = Math.max(8000, sampleRate) * 0.5;
      const usableBins = Math.max(1, bins.length);

      // Compute raw per-band energy + rolling frame max for gentle auto-gain normalization
      let framePeak = 0.08;
      let zoneEnergy = 0;
      let zoneCount = 0;
      const rawVals = new Float32Array(BAR_COUNT);

      if (hasData) {
        for (let i = 0; i < BAR_COUNT; i++) {
          const f0 = fMin * Math.pow(fMax / fMin, i / BAR_COUNT);
          const f1 = fMin * Math.pow(fMax / fMin, (i + 1) / BAR_COUNT);
          const fCenter = Math.sqrt(f0 * f1);

          // Exact fractional FFT bin interpolation so 45-160 Hz low bars glide smoothly (no stair-step!)
          const exactBin = (fCenter / nyquist) * usableBins;
          const bLo = Math.max(1, Math.min(usableBins - 2, Math.floor(exactBin)));
          const frac = Math.max(0, Math.min(1, exactBin - bLo));
          const bStart = Math.max(1, Math.floor((f0 / nyquist) * usableBins));
          const bEnd = Math.min(usableBins - 1, Math.ceil((f1 / nyquist) * usableBins));

          let v: number;
          if (bEnd - bStart <= 1) {
            v = (bins[bLo] * (1 - frac) + bins[bLo + 1] * frac) / 255;
          } else {
            let sum = 0;
            for (let b = bStart; b <= bEnd; b++) sum += bins[b];
            v = sum / ((bEnd - bStart + 1) * 255);
          }

          // Perceptual pink-tilt boost for upper frequencies so rain/glass/space air reads vividly
          const tilt = Math.pow(fCenter / 120, 0.22);
          const shaped = Math.min(1.2, v * tilt);
          rawVals[i] = shaped;
          if (shaped > framePeak) framePeak = shaped;
          if (fCenter >= 45 && fCenter <= 165) {
            zoneEnergy += shaped;
            zoneCount++;
          }
        }
        // Smooth AGC keeps spectrum alive & graceful even in -12 dB deep-sleep valleys
        const desiredGain = Math.max(0.88, Math.min(2.35, 0.82 / Math.max(0.22, framePeak)));
        autoGainRef.current = autoGainRef.current * 0.94 + desiredGain * 0.06;
      }

      const avgZone = zoneCount > 0 ? Math.min(1, (zoneEnergy / zoneCount) * autoGainRef.current) : 0;

      // Footstep anti-vibration shield zone (45 - 160 Hz) with living reactive glow
      const z0 = xOfFreq(45);
      const z1 = xOfFreq(160);
      const shieldAlpha = hasData
        ? 0.09 + avgZone * 0.14 + (footstepActive ? 0.14 : 0)
        : 0.08;
      const zoneGrad = ctx.createLinearGradient(0, 0, 0, h);
      zoneGrad.addColorStop(0, `rgba(217, 138, 60, ${shieldAlpha * 0.55})`);
      zoneGrad.addColorStop(1, `rgba(217, 138, 60, ${shieldAlpha * 1.35})`);
      ctx.fillStyle = zoneGrad;
      ctx.fillRect(z0, 0, z1 - z0, h);

      ctx.strokeStyle = footstepActive
        ? 'rgba(246, 186, 102, 0.65)'
        : `rgba(217, 138, 60, ${hasData ? 0.26 + avgZone * 0.24 : 0.22})`;
      ctx.lineWidth = 1;
      ctx.strokeRect(z0 + 0.5, 0.5, z1 - z0 - 1, h - 1);

      // Subtle header labels
      ctx.fillStyle = footstepActive ? 'rgba(248, 206, 138, 0.95)' : 'rgba(217, 138, 60, 0.78)';
      ctx.font = '600 9px ui-monospace, SFMono-Regular, monospace';
      ctx.fillText(footstepActive ? '45–160Hz 护盾承压中' : '45–160Hz 脚步护盾区', z0 + 5, 11);

      ctx.fillStyle = 'rgba(180, 194, 204, 0.45)';
      ctx.textAlign = 'right';
      ctx.fillText(hasData ? 'LIVE · 32Hz–4kHz' : '待命 · 播放即启实时频谱', w - 6, 11);
      ctx.textAlign = 'left';

      // Draw 48 rounded glowing spectrum bars + smooth peak-hold caps
      const gap = 2;
      const barW = Math.max(1.8, (w - 8 - gap * (BAR_COUNT - 1)) / BAR_COUNT);
      const startX = 4;
      const maxBarH = h - 17;

      const amberGrad = ctx.createLinearGradient(0, h, 0, 15);
      amberGrad.addColorStop(0, 'rgba(217, 138, 60, 0.42)');
      amberGrad.addColorStop(0.65, 'rgba(236, 158, 76, 0.84)');
      amberGrad.addColorStop(1, 'rgba(255, 214, 152, 0.95)');

      const accentGrad = ctx.createLinearGradient(0, h, 0, 15);
      accentGrad.addColorStop(0, `rgba(${ar}, ${ag}, ${ab}, 0.34)`);
      accentGrad.addColorStop(0.7, `rgba(${ar}, ${ag}, ${ab}, 0.78)`);
      accentGrad.addColorStop(1, `rgba(${Math.min(255, ar + 70)}, ${Math.min(255, ag + 70)}, ${Math.min(255, ab + 70)}, 0.95)`);

      for (let i = 0; i < BAR_COUNT; i++) {
        const f0 = fMin * Math.pow(fMax / fMin, i / BAR_COUNT);
        const targetVal = hasData ? Math.min(1, rawVals[i] * autoGainRef.current) : 0.05;

        // Asymmetric attack/release smoothing for organic liquid meter feel
        const prev = smoothed[i];
        const next = hasData
          ? targetVal > prev
            ? prev + (targetVal - prev) * 0.44
            : prev + (targetVal - prev) * 0.22
          : 0.05;
        smoothed[i] = next;

        // Peak-hold cap glides smoothly downward
        if (hasData) {
          peaks[i] = next >= peaks[i] ? next : Math.max(next, peaks[i] - 0.016);
        } else {
          peaks[i] = 0.05;
        }

        const barH = Math.max(2.5, next * maxBarH);
        const x = startX + i * (barW + gap);
        const y = h - barH;
        const inZone = f0 >= 45 && f0 <= 165;

        ctx.fillStyle = hasData
          ? inZone
            ? amberGrad
            : accentGrad
          : inZone
            ? 'rgba(217, 138, 60, 0.36)'
            : `rgba(${ar}, ${ag}, ${ab}, 0.32)`;

        const radius = Math.min(2, barW * 0.45);
        ctx.beginPath();
        ctx.roundRect(x, y, barW, barH, [radius, radius, 0, 0]);
        ctx.fill();

        // Crisp peak-hold micro-dot when playing
        if (hasData && peaks[i] > 0.08) {
          const py = Math.max(15, h - peaks[i] * maxBarH - 2);
          ctx.fillStyle = inZone ? 'rgba(255, 218, 162, 0.85)' : `rgba(${Math.min(255, ar + 85)}, ${Math.min(255, ag + 85)}, ${Math.min(255, ab + 85)}, 0.78)`;
          ctx.fillRect(x, py, barW, 1.5);
        }
      }

      // Subtle baseline shimmer when playing
      if (hasData) {
        const pulseX = ((nowMs * 0.06) % (w + 80)) - 40;
        const scanGrad = ctx.createLinearGradient(pulseX - 35, 0, pulseX + 35, 0);
        scanGrad.addColorStop(0, 'rgba(255,255,255,0)');
        scanGrad.addColorStop(0.5, `rgba(${ar}, ${ag}, ${ab}, 0.16)`);
        scanGrad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = scanGrad;
        ctx.fillRect(0, h - 2, w, 2);
      }

      ctx.restore();
    };

    // Draw initial frame immediately
    renderOnce(performance.now());

    // POWER SAVING: When paused/stopped, draw 1 static standby frame and DO NOT loop rAF!
    if (!isPlaying) return;

    const tick = (nowMs: number) => {
      if (document.hidden) {
        raf = requestAnimationFrame(tick);
        return;
      }
      if (nowMs - lastDrawMs >= TARGET_FRAME_MS) {
        lastDrawMs = nowMs;
        renderOnce(nowMs);
      }
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [accentHex, footstepActive, getFrequencyBinCount, getFrequencyData, isPlaying, isVisible, sampleRate]);

  return (
    <div className="spectrum-wrap" aria-label="32至4000Hz实时频谱监控">
      <canvas ref={canvasRef} />
    </div>
  );
};
