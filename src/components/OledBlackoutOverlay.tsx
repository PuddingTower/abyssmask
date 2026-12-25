import React, { useEffect, useRef, useState } from 'react';

interface OledBlackoutOverlayProps {
  visible: boolean;
  clockText: string;
  stageLabel: string;
  alarmLabel?: string;
  onExit: () => void;
}

const SAFE_OFFSETS = [
  { x: 18, y: 20 },
  { x: 74, y: 24 },
  { x: 46, y: 50 },
  { x: 22, y: 76 },
  { x: 76, y: 72 },
  { x: 52, y: 22 }
];

export const OledBlackoutOverlay: React.FC<OledBlackoutOverlayProps> = ({
  visible,
  clockText,
  stageLabel,
  alarmLabel,
  onExit
}) => {
  const [slot, setSlot] = useState(2);
  const [deepBlack, setDeepBlack] = useState(false);
  const sleepTimerRef = useRef<number | null>(null);
  const lastTapMsRef = useRef<number>(-1e9);
  const lastTapPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const scheduleZeroNit = () => {
    if (sleepTimerRef.current !== null) {
      window.clearTimeout(sleepTimerRef.current);
    }
    sleepTimerRef.current = window.setTimeout(() => {
      setDeepBlack(true);
    }, 5000);
  };

  useEffect(() => {
    if (!visible) {
      setDeepBlack(false);
      if (sleepTimerRef.current !== null) {
        window.clearTimeout(sleepTimerRef.current);
        sleepTimerRef.current = null;
      }
      return;
    }

    setDeepBlack(false);
    scheduleZeroNit();

    // Pixel-shift every 60s when text is awake to protect Tandem OLED
    const shiftId = window.setInterval(() => {
      setSlot((prev) => (prev + 1) % SAFE_OFFSETS.length);
    }, 60_000);

    return () => {
      window.clearInterval(shiftId);
      if (sleepTimerRef.current !== null) {
        window.clearTimeout(sleepTimerRef.current);
        sleepTimerRef.current = null;
      }
    };
  }, [visible]);

  const triggerPeek = () => {
    // Single tap peeks 1800K clock for 3s, then drops back to strict 0.000 nit (zero CSS animations)
    setDeepBlack(false);
    if (sleepTimerRef.current !== null) {
      window.clearTimeout(sleepTimerRef.current);
    }
    sleepTimerRef.current = window.setTimeout(() => {
      setDeepBlack(true);
    }, 3000);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const now = performance.now();
    const dt = now - lastTapMsRef.current;
    const dx = e.clientX - lastTapPosRef.current.x;
    const dy = e.clientY - lastTapPosRef.current.y;
    if (dt > 0 && dt < 420 && dx * dx + dy * dy < 64 * 64) {
      e.preventDefault();
      e.stopPropagation();
      lastTapMsRef.current = -1e9;
      onExit();
      return;
    }
    lastTapMsRef.current = now;
    lastTapPosRef.current = { x: e.clientX, y: e.clientY };
    triggerPeek();
  };

  if (!visible) return null;
  const pos = SAFE_OFFSETS[slot];

  return (
    <div
      className="oled-blackout"
      onPointerUp={handlePointerUp}
      onDoubleClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        lastTapMsRef.current = -1e9;
        onExit();
      }}
      role="button"
      aria-label="纯黑熄屏模式，轻点微亮时钟，双击退出"
    >
      <div
        className={`oled-float ${deepBlack ? 'zero-nit' : ''}`}
        style={{
          left: `${pos.x}%`,
          top: `${pos.y}%`,
          transform: 'translate(-50%, -50%)'
        }}
      >
        <span className={`oled-dot ${deepBlack ? 'zero-nit' : ''}`} />
        <span className="oled-time">{clockText}</span>
        <span className="oled-hint">
          {stageLabel}
          {alarmLabel ? ` · ${alarmLabel}` : ''} · 轻点看时间 · 双击唤醒
        </span>
      </div>
    </div>
  );
};
