import React from 'react';
import { BellOff, BellRing, Clock } from 'lucide-react';

interface WakeAlarmOverlayProps {
  visible: boolean;
  isPreview: boolean;
  clockText: string;
  sceneName: string;
  onDismiss: () => void;
  onSnooze: (minutes: number) => void;
}

export const WakeAlarmOverlay: React.FC<WakeAlarmOverlayProps> = ({
  visible,
  isPreview,
  clockText,
  sceneName,
  onDismiss,
  onSnooze
}) => {
  if (!visible) return null;

  return (
    <div
      className="wake-alarm-overlay"
      role="alertdialog"
      aria-modal="true"
      aria-label="晨间持续唤醒闹钟"
    >
      <div className="wake-alarm-halo" />
      <div className="wake-alarm-card">
        <div className="wake-alarm-icon-ring">
          <BellRing size={32} />
        </div>
        <div className="wake-alarm-kicker">
          {isPreview ? '持续唤醒闹钟试听中' : '静界 · 晨间柔和唤醒'}
        </div>
        <div className="wake-alarm-clock">{clockText}</div>
        <p className="wake-alarm-desc">
          {isPreview
            ? '五声音阶钟琴正在持续渐强循环响铃，背景护盾已自动压柔，轻点下方即可停止试听。'
            : `整夜「${sceneName}」护眠已完成 · 闹钟将持续渐强循环响铃直至手动关闭或贪睡。`}
        </p>

        <div className="wake-alarm-actions">
          {!isPreview && (
            <button
              type="button"
              className="wake-btn snooze"
              onClick={() => onSnooze(5)}
            >
              <Clock size={18} />
              贪睡 5 分钟
            </button>
          )}
          <button
            type="button"
            className="wake-btn dismiss"
            onClick={onDismiss}
          >
            <BellOff size={18} />
            {isPreview ? '停止试听' : '起床 · 关闭闹钟'}
          </button>
        </div>
      </div>
    </div>
  );
};
