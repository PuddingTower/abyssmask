import React, { useEffect, useState } from 'react';
import { BellRing, ChevronLeft, ChevronRight, Headphones, Smartphone, Speaker, X } from 'lucide-react';
import { HARDWARE_PROFILE_LIST, type HardwareProfile } from '../types';

interface OnboardingGuideProps {
  open: boolean;
  hardwareProfile: HardwareProfile;
  alarmTime: string;
  alarmEnabled: boolean;
  alarmPreviewing: boolean;
  onHardwareChange: (profile: HardwareProfile) => void;
  onAlarmPreview: () => void;
  onSkip: () => void;
  onComplete: () => void;
}

interface StepSpec {
  id: string;
  kicker: string;
  title: string;
  body: string;
  targetSelector: string | null;
}

const STEPS: StepSpec[] = [
  {
    id: 'welcome',
    kicker: '欢迎使用 · 1/4',
    title: '静界 · AbyssMask 3D 抗噪睡眠舱',
    body: '专为夜间抗楼上低频脚步声与安稳晨间唤醒打造。100% 纯代码实时物理声景，内置四阶段无感脱敏曲线与 4 座可交互 3D 庇护舱。先选一下你今晚的播放设备：',
    targetSelector: null
  },
  {
    id: 'curve',
    kicker: '音量曲线 · 2/4',
    title: '一键展开脱敏曲线 & 分段实时试听',
    body: '点击底部「声场与曲线」即可展开四阶段五次 S 型曲线与实时频谱：上下拖动曲线圆点或滑杆即可调校「入睡 / 熟睡 / 抗震」三段响度，并支持 30 秒整夜极速试听。',
    targetSelector: '.dock-expand-btn'
  },
  {
    id: 'alarm',
    kicker: '内置闹钟 · 3/4',
    title: '顶栏时钟与晨间持续渐强闹钟',
    body: '轻点顶部时刻与闹钟微标即可开关、调时或试听五声音阶钟琴。到点将自动压柔背景白噪并持续渐强唤醒，支持贪睡 5 分钟；睡前建议点右上「熄屏」低耗运行。',
    targetSelector: '.alarm-hero-bar'
  },
  {
    id: 'pods',
    kicker: '3D 交互与省电 · 4/4',
    title: '多机位巡览、舱内交互与 GPU 档位',
    body: '拖屏环视、滚轮缩放、点击「机位条」或按 V 键切换 4 组精选视角；悬停并点击/拖拽舱内暖灯、遮光帘、仪表与微钟即可联动声画；右上角可零卡顿切换 3D 节能/均衡/臻享或 2.5D 极省模式。',
    targetSelector: '.dock-compact'
  }
];

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

function renderProfileIcon(id: HardwareProfile) {
  if (id === 'ipad-speakers') return <Smartphone size={16} />;
  if (id === 'desktop-speakers') return <Speaker size={16} />;
  return <Headphones size={16} />;
}

export const OnboardingGuide: React.FC<OnboardingGuideProps> = ({
  open,
  hardwareProfile,
  alarmTime,
  alarmEnabled,
  alarmPreviewing,
  onHardwareChange,
  onAlarmPreview,
  onSkip,
  onComplete
}) => {
  const [stepIdx, setStepIdx] = useState(0);
  const [spotlight, setSpotlight] = useState<SpotlightRect | null>(null);
  const [viewport, setViewport] = useState<{ w: number; h: number }>({
    w: typeof window !== 'undefined' ? window.innerWidth : 1024,
    h: typeof window !== 'undefined' ? window.innerHeight : 768
  });

  useEffect(() => {
    if (open) {
      setStepIdx(0);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onSkip();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onSkip]);

  useEffect(() => {
    if (!open) {
      setSpotlight(null);
      return;
    }

    const measure = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setViewport({ w: vw, h: vh });
      const sel = STEPS[stepIdx]?.targetSelector;
      if (!sel || vw < 640 || vh < 560) {
        setSpotlight(null);
        return;
      }
      const el = document.querySelector(sel);
      if (!el) {
        setSpotlight(null);
        return;
      }
      const r = el.getBoundingClientRect();
      if (r.width < 10 || r.height < 10) {
        setSpotlight(null);
        return;
      }
      const pad = 8;
      setSpotlight({
        top: Math.max(8, r.top - pad),
        left: Math.max(8, r.left - pad),
        width: Math.min(vw - 16, r.width + pad * 2),
        height: Math.min(vh - 16, r.height + pad * 2)
      });
    };

    measure();
    const raf = requestAnimationFrame(measure);
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', measure);
    };
  }, [open, stepIdx]);

  if (!open) return null;

  const step = STEPS[stepIdx]!;
  const isLast = stepIdx === STEPS.length - 1;

  // Compute safe card placement when spotlight is active
  let cardStyle: React.CSSProperties | undefined;
  if (spotlight) {
    const cardW = Math.min(440, viewport.w - 32);
    const desiredLeft = spotlight.left + spotlight.width * 0.5 - cardW * 0.5;
    const left = Math.max(16, Math.min(viewport.w - cardW - 16, desiredLeft));
    const spaceBelow = viewport.h - (spotlight.top + spotlight.height);
    const spaceAbove = spotlight.top;
    if (spaceBelow >= 230 || spaceBelow >= spaceAbove) {
      cardStyle = {
        position: 'fixed',
        width: `${cardW}px`,
        left: `${left}px`,
        top: `${Math.min(viewport.h - 240, spotlight.top + spotlight.height + 14)}px`
      };
    } else {
      cardStyle = {
        position: 'fixed',
        width: `${cardW}px`,
        left: `${left}px`,
        bottom: `${Math.min(viewport.h - 24, viewport.h - spotlight.top + 14)}px`
      };
    }
  }

  return (
    <div
      className="onboarding-layer"
      role="dialog"
      aria-modal="true"
      aria-label="首次使用引导"
    >
      {spotlight ? (
        <div
          className="onboarding-spotlight"
          style={{
            top: `${spotlight.top}px`,
            left: `${spotlight.left}px`,
            width: `${spotlight.width}px`,
            height: `${spotlight.height}px`
          }}
        />
      ) : (
        <div className="onboarding-backdrop" />
      )}

      <div
        className={`onboarding-card ${spotlight ? 'anchored' : 'centered'}`}
        style={cardStyle}
      >
        <div className="onboarding-head">
          <span className="onboarding-kicker">{step.kicker}</span>
          <button
            type="button"
            className="onboarding-skip-top"
            onClick={onSkip}
          >
            跳过引导
            <X size={13} />
          </button>
        </div>

        <h2 className="onboarding-title">{step.title}</h2>
        <p className="onboarding-body">{step.body}</p>

        {step.id === 'welcome' && (
          <div className="onboarding-device-grid">
            {HARDWARE_PROFILE_LIST.map((p) => {
              const active = hardwareProfile === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`onboarding-device-btn ${active ? 'active' : ''}`}
                  onClick={() => onHardwareChange(p.id)}
                >
                  <div className="onboarding-device-top">
                    {renderProfileIcon(p.id)}
                    <strong>{p.shortLabel}</strong>
                    <span className="onboarding-badge">{p.badge}</span>
                  </div>
                  <small>{p.spec}</small>
                </button>
              );
            })}
          </div>
        )}

        {step.id === 'alarm' && (
          <div className="onboarding-alarm-box">
            <div className="onboarding-alarm-info">
              <BellRing size={16} />
              <span>
                {alarmEnabled
                  ? `当前闹钟：${alarmTime}（已开启）`
                  : `当前闹钟：${alarmTime}（可在顶栏轻点开启）`}
              </span>
            </div>
            <button
              type="button"
              className={`mini-btn ${alarmPreviewing ? 'active' : ''}`}
              style={{ flex: '0 0 auto', padding: '0 12px', minHeight: 34 }}
              onClick={onAlarmPreview}
            >
              {alarmPreviewing ? '停止试听' : '试听闹钟'}
            </button>
          </div>
        )}

        <div className="onboarding-footer">
          <button
            type="button"
            className="onboarding-link-btn"
            onClick={onSkip}
          >
            跳过
          </button>

          <div className="onboarding-step-dots" aria-hidden="true">
            {STEPS.map((s, idx) => (
              <span
                key={s.id}
                className={`onboarding-dot ${idx === stepIdx ? 'active' : ''}`}
              />
            ))}
          </div>

          <div className="onboarding-nav">
            {stepIdx > 0 && (
              <button
                type="button"
                className="onboarding-nav-btn ghost"
                onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
              >
                <ChevronLeft size={15} />
                上一步
              </button>
            )}
            <button
              type="button"
              className="onboarding-nav-btn primary"
              onClick={() => {
                if (isLast) onComplete();
                else setStepIdx((i) => Math.min(STEPS.length - 1, i + 1));
              }}
            >
              {isLast ? '开始使用' : '下一步'}
              {!isLast && <ChevronRight size={15} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
