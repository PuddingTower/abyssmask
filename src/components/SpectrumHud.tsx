import React, { useEffect, useRef } from 'react';

interface SpectrumHudProps {
  sampleRate: number;
  isPlaying: boolean;
  getFrequencyData: (target: Uint8Array) => boolean;
}

export const SpectrumHud: React.FC<SpectrumHudProps> = ({
  sampleRate,
  isPlaying,
  getFrequencyData
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let raf = 0;
    const bins = new Uint8Array(1024);

    const draw = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const rect = canvas.getBoundingClientRect();
        const w = Math.max(160, Math.floor(rect.width));
        const h = Math.max(40, Math.floor(rect.height));
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
          canvas.width = w * dpr;
          canvas.height = h * dpr;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.save();
          ctx.scale(dpr, dpr);
          ctx.clearRect(0, 0, w, h);

          // Log-frequency mapping: 32 Hz .. 4000 Hz
          const fMin = 32;
          const fMax = 4000;
          const xOfFreq = (f: number) =>
            (Math.log(Math.max(fMin, Math.min(fMax, f)) / fMin) / Math.log(fMax / fMin)) * w;

          // Footstep danger zone highlight (45 - 160 Hz)
          const z0 = xOfFreq(45);
          const z1 = xOfFreq(160);
          ctx.fillStyle = 'rgba(217, 138, 60, 0.11)';
          ctx.fillRect(z0, 0, z1 - z0, h);
          ctx.strokeStyle = 'rgba(217, 138, 60, 0.25)';
          ctx.lineWidth = 1;
          ctx.strokeRect(z0 + 0.5, 0.5, z1 - z0 - 1, h - 1);

          ctx.fillStyle = 'rgba(217, 138, 60, 0.65)';
          ctx.font = '9px ui-monospace, SFMono-Regular, monospace';
          ctx.fillText('45–160Hz 脚步区', z0 + 4, 11);

          const hasData = isPlaying && getFrequencyData(bins);
          const barCount = 48;
          const gap = 2;
          const barW = Math.max(1.5, (w - gap * (barCount - 1)) / barCount);

          for (let i = 0; i < barCount; i++) {
            const f0 = fMin * Math.pow(fMax / fMin, i / barCount);
            const f1 = fMin * Math.pow(fMax / fMin, (i + 1) / barCount);
            const binStart = Math.max(1, Math.floor((f0 * bins.length * 2) / Math.max(8000, sampleRate)));
            const binEnd = Math.min(
              bins.length - 1,
              Math.max(binStart + 1, Math.ceil((f1 * bins.length * 2) / Math.max(8000, sampleRate)))
            );
            let sum = 0;
            for (let b = binStart; b <= binEnd; b++) sum += bins[b];
            const val = hasData ? sum / ((binEnd - binStart + 1) * 255) : 0.04;
            const barH = Math.max(2, val * (h - 17));
            const x = i * (barW + gap);
            const inZone = f0 >= 45 && f0 <= 170;
            ctx.fillStyle = inZone ? 'rgba(217, 138, 60, 0.78)' : 'rgba(62, 142, 155, 0.68)';
            ctx.fillRect(x, h - barH, barW, barH);
          }

          ctx.restore();
        }
      }
      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [getFrequencyData, isPlaying, sampleRate]);

  return (
    <div className="spectrum-wrap" aria-label="40至4000Hz实时频谱监控">
      <canvas ref={canvasRef} />
    </div>
  );
};
