import React, { useRef, useState } from 'react';
import {
  Download,
  FileAudio,
  HelpCircle,
  ShieldCheck,
  Sliders,
  Speaker,
  Trash2,
  X
} from 'lucide-react';
import {
  HARDWARE_PROFILE_LIST,
  HARDWARE_PROFILE_MAP,
  type AudioRuntimeState,
  type ExportProgress,
  type HardwareProfile,
  type LayerMix,
  type NatureMix,
  type NatureTrackId,
  type PeqBand,
  type PodSceneId,
  type SleepScheduleConfig,
  type SoundPreset,
  type VisualRenderMode
} from '../types';
import { StandingWaveCalibrator } from './StandingWaveCalibrator';
import { NatureSoundPanel } from './NatureSoundPanel';

interface IpadPreflightDrawerProps {
  open: boolean;
  initialTab?: 'nature' | 'tuning';
  onClose: () => void;
  activePodId: PodSceneId;
  visualMode: VisualRenderMode;
  config: SleepScheduleConfig;
  hardwareProfile: HardwareProfile;
  layerMix: LayerMix;
  natureMix: NatureMix;
  peqBands: PeqBand[];
  audioState: AudioRuntimeState;
  exportProgress: ExportProgress;
  onConfigChange: (patch: Partial<SleepScheduleConfig>) => void;
  onHardwareChange: (profile: HardwareProfile) => void;
  onLayerMixChange: (patch: Partial<LayerMix>) => void;
  onNatureTrackChange: (id: NatureTrackId, value: number) => void;
  onApplyPreset: (preset: SoundPreset) => void;
  onClearNature: () => void;
  onPeqBandsChange: (bands: PeqBand[]) => void;
  onToggleSweep: (active: boolean) => void;
  onSweepFreqChange: (freqHz: number) => void;
  onImportStem: (file: File) => void;
  onClearStem: () => void;
  onExport: (durationSec: number) => void;
  onAlarmPreview: () => void;
  onOpenOnboarding?: () => void;
}

export const IpadPreflightDrawer: React.FC<IpadPreflightDrawerProps> = ({
  open,
  initialTab = 'tuning',
  onClose,
  activePodId,
  visualMode,
  config,
  hardwareProfile,
  layerMix,
  natureMix,
  peqBands,
  audioState,
  exportProgress,
  onConfigChange,
  onHardwareChange,
  onLayerMixChange,
  onNatureTrackChange,
  onApplyPreset,
  onClearNature,
  onPeqBandsChange,
  onToggleSweep,
  onSweepFreqChange,
  onImportStem,
  onClearStem,
  onExport,
  onAlarmPreview,
  onOpenOnboarding
}) => {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [tab, setTab] = useState<'nature' | 'tuning'>(initialTab);

  React.useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  if (!open) return null;

  const isHttps = typeof window !== 'undefined' && (window.isSecureContext || location.hostname === 'localhost');
  const activeNatureCount = Object.values(natureMix).filter((v) => (v ?? 0) > 0.01).length;

  return (
    <div
      className="drawer-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="drawer-panel" role="dialog" aria-label="声学控制台与纯代码物理声景混音台">
        <div className="drawer-header">
          <h2>{tab === 'nature' ? '纯代码物理声景 & 预设' : '声学控制台 & 设备检测'}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭面板">
            <X size={18} />
          </button>
        </div>

        <div className="drawer-tabs">
          <button
            type="button"
            className={`drawer-tab ${tab === 'nature' ? 'active' : ''}`}
            onClick={() => setTab('nature')}
          >
            纯代码物理声景{activeNatureCount > 0 ? ` (${activeNatureCount})` : ''}
          </button>
          <button
            type="button"
            className={`drawer-tab ${tab === 'tuning' ? 'active' : ''}`}
            onClick={() => setTab('tuning')}
          >
            声学调音 &amp; 设备检测
          </button>
        </div>

        {tab === 'nature' ? (
          <NatureSoundPanel
            activePodId={activePodId}
            natureMix={natureMix}
            loadingIds={audioState.loadingNatureIds ?? []}
            onNatureTrackChange={onNatureTrackChange}
            onApplyPreset={onApplyPreset}
            onClearAll={onClearNature}
          />
        ) : (
          <>

        {/* Hardware Profile */}
        <div className="drawer-section">
          <h3>
            <Speaker size={15} />
            输出设备声学适配
          </h3>
          <div className="segmented">
            {HARDWARE_PROFILE_LIST.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`seg-btn ${hardwareProfile === p.id ? 'active' : ''}`}
                onClick={() => onHardwareChange(p.id)}
              >
                <span style={{ display: 'block', fontWeight: 500 }}>{p.shortLabel}</span>
                <small style={{ display: 'block', fontSize: 10, opacity: 0.72, marginTop: 2 }}>
                  {p.badge}
                </small>
              </button>
            ))}
          </div>
          <p className="section-note">
            {HARDWARE_PROFILE_MAP[hardwareProfile].description}
          </p>
        </div>

        {/* 4-Layer Mix */}
        <div className="drawer-section">
          <h3>
            <Sliders size={15} />
            3A 四层声景独立混音
          </h3>
          <div className="slider-row">
            <div className="slider-label">
              <span>L1 稳态低频抗震床 (&lt;150 Hz)</span>
              <code>{Math.round(layerMix.subBed * 100)}%</code>
            </div>
            <input
              type="range"
              min={0}
              max={1.5}
              step={0.05}
              value={layerMix.subBed}
              onChange={(e) => onLayerMixChange({ subBed: Number(e.target.value) })}
            />
          </div>
          <div className="slider-row">
            <div className="slider-label">
              <span>L2 有机自然纹理层 (互质循环)</span>
              <code>{Math.round(layerMix.organicBed * 100)}%</code>
            </div>
            <input
              type="range"
              className="teal"
              min={0}
              max={1.5}
              step={0.05}
              value={layerMix.organicBed}
              onChange={(e) => onLayerMixChange({ organicBed: Number(e.target.value) })}
            />
          </div>
          <div className="slider-row">
            <div className="slider-label">
              <span>L3 离散微事件 / 晨间认知伪装</span>
              <code>{Math.round(layerMix.microEvents * 100)}%</code>
            </div>
            <input
              type="range"
              className="teal"
              min={0}
              max={1.5}
              step={0.05}
              value={layerMix.microEvents}
              onChange={(e) => onLayerMixChange({ microEvents: Number(e.target.value) })}
            />
          </div>
          <div className="slider-row">
            <div className="slider-label">
              <span>L4 天鹅绒真卷积混响</span>
              <code>{Math.round(layerMix.reverb * 100)}%</code>
            </div>
            <input
              type="range"
              className="teal"
              min={0}
              max={0.8}
              step={0.02}
              value={layerMix.reverb}
              onChange={(e) => onLayerMixChange({ reverb: Number(e.target.value) })}
            />
          </div>
        </div>

        {/* Custom 3A Stem import */}
        <div className="drawer-section">
          <h3>
            <FileAudio size={15} />
            自定义 3A 音频素材槽 (.m4a / .wav / .mp3)
          </h3>
          <p className="section-note">
            可导入 Sonniss GDC 或 Freesound CC0 精选自然实录，自动跳过 AAC 前导静音缝融入 Layer 2，永久本地运行零流量费。
          </p>
          <input
            ref={fileRef}
            type="file"
            accept="audio/*,.m4a,.wav,.mp3,.flac"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onImportStem(f);
              e.target.value = '';
            }}
          />
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="mini-btn" onClick={() => fileRef.current?.click()}>
              {audioState.customStemName ? `已载入：${audioState.customStemName}` : '导入本地 3A 音轨'}
            </button>
            {audioState.customStemName && (
              <button
                type="button"
                className="icon-btn"
                style={{ width: 40, height: 40 }}
                onClick={onClearStem}
                aria-label="移除自定义音轨"
              >
                <Trash2 size={15} />
              </button>
            )}
          </div>
        </div>

        {/* Schedule & Desensitization Curve Params */}
        <div className="drawer-section">
          <h3>四阶段脱敏曲线参数</h3>
          <div className="slider-row">
            <div className="slider-label">
              <span>入睡期维持时长 (S1)</span>
              <code>{config.fallAsleepMin} 分钟</code>
            </div>
            <input
              type="range"
              className="teal"
              min={10}
              max={90}
              step={5}
              value={config.fallAsleepMin}
              onChange={(e) => onConfigChange({ fallAsleepMin: Number(e.target.value) })}
            />
          </div>
          <div className="slider-row">
            <div className="slider-label">
              <span>入睡音量 (S1)</span>
              <code>{config.fallAsleepDb > 0 ? `+${config.fallAsleepDb}` : config.fallAsleepDb} dB</code>
            </div>
            <input
              type="range"
              className="teal"
              min={-24}
              max={3}
              step={1}
              value={config.fallAsleepDb}
              onChange={(e) => onConfigChange({ fallAsleepDb: Number(e.target.value) })}
            />
          </div>
          <div className="slider-row">
            <div className="slider-label">
              <span>熟睡谷底相对衰减 (S2)</span>
              <code>{config.deepDb > 0 ? `+${config.deepDb}` : config.deepDb} dB</code>
            </div>
            <input
              type="range"
              className="teal"
              min={-24}
              max={3}
              step={1}
              value={config.deepDb}
              onChange={(e) => onConfigChange({ deepDb: Number(e.target.value) })}
            />
          </div>
          <div className="slider-row">
            <div className="slider-label">
              <span>抗震护盾音量 (S4)</span>
              <code>{config.shieldDb > 0 ? `+${config.shieldDb}` : config.shieldDb} dB</code>
            </div>
            <input
              type="range"
              min={-24}
              max={3}
              step={1}
              value={config.shieldDb}
              onChange={(e) => onConfigChange({ shieldDb: Number(e.target.value) })}
            />
          </div>
          <div className="toggle-row">
            <div>
              自动计算无感爬坡时长
              <small>按五次 S 曲线限制峰值斜率 ≤ 0.48 dB/min</small>
            </div>
            <input
              type="checkbox"
              checked={config.autoRampDuration}
              onChange={(e) => onConfigChange({ autoRampDuration: e.target.checked })}
            />
          </div>
          {!config.autoRampDuration && (
            <div className="slider-row">
              <div className="slider-label">
                <span>手动爬坡时长</span>
                <code>{config.rampDurationMin} 分钟</code>
              </div>
              <input
                type="range"
                min={20}
                max={90}
                step={5}
                value={config.rampDurationMin}
                onChange={(e) => onConfigChange({ rampDurationMin: Number(e.target.value) })}
              />
            </div>
          )}
          <div className="toggle-row">
            <div>
              允许清晨自动切换至另一抗震舱
              <small>默认关闭：整夜严格保持您所选的预设声景不自动跳变，仅无感提升低频抗震音量；开启后才允许清晨渐变至另一睡眠舱</small>
            </div>
            <input
              type="checkbox"
              checked={Boolean(config.autoMorphShieldScene)}
              onChange={(e) => {
                const allow = e.target.checked;
                onConfigChange(
                  allow
                    ? { autoMorphShieldScene: true }
                    : { autoMorphShieldScene: false, shieldScene: config.sleepScene }
                );
              }}
            />
          </div>
          <div className="toggle-row">
            <div>
              ISO 226 动态等响补偿
              <small>晨间拉升时自动压暗 2.5 kHz 敏感区防听觉惊醒</small>
            </div>
            <input
              type="checkbox"
              checked={config.isoCompensation}
              onChange={(e) => onConfigChange({ isoCompensation: e.target.checked })}
            />
          </div>
          <div className="toggle-row">
            <div>
              防 ErP 自动待机微脉搏
              <small>每 60s 发送一次无感 38–48 Hz 微涌动保活音箱</small>
            </div>
            <input
              type="checkbox"
              checked={config.antiErpPulse}
              onChange={(e) => onConfigChange({ antiErpPulse: e.target.checked })}
            />
          </div>
          <div className="toggle-row">
            <div>
              启用晨间持续渐强唤醒闹钟
              <small>到点持续循环五声音阶钟琴并压柔底噪，直至手动关闭或贪睡 5 分钟</small>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button
                type="button"
                className={`mini-btn ${audioState.alarmRinging && audioState.alarmIsPreview ? 'active' : ''}`}
                style={{ flex: '0 0 auto', padding: '0 10px', minHeight: 32 }}
                onClick={onAlarmPreview}
              >
                {audioState.alarmRinging && audioState.alarmIsPreview ? '停止试听' : '持续试听'}
              </button>
              <input
                type="checkbox"
                checked={config.alarmEnabled}
                onChange={(e) => onConfigChange({ alarmEnabled: e.target.checked })}
              />
            </div>
          </div>
        </div>

        {/* Standing wave PEQ calibrator */}
        <StandingWaveCalibrator
          bands={peqBands}
          sweepActive={audioState.sweepActive}
          sweepFreqHz={audioState.sweepFreqHz}
          onBandsChange={onPeqBandsChange}
          onToggleSweep={onToggleSweep}
          onSweepFreqChange={onSweepFreqChange}
        />

        {/* Sleep Environment Preflight Checklist */}
        <div className="drawer-section">
          <h3>
            <ShieldCheck size={15} />
            睡前播放环境自检
          </h3>
          <div className="check-list">
            <div className="check-item">
              <span>实时音频合成引擎 (AudioWorklet)</span>
              <span className={isHttps && !audioState.usingFallback ? 'badge-ok' : 'badge-warn'}>
                {audioState.usingFallback ? '兼容模式' : isHttps ? '高精度就绪' : '需 HTTPS 环境'}
              </span>
            </div>
            <div className="check-item">
              <span>系统媒体会话（后台防打断）</span>
              <span className={audioState.keepAlive.audioSession === 'playback' ? 'badge-ok' : 'badge-warn'}>
                {audioState.keepAlive.audioSession === 'playback' ? '已启用' : '系统自动管理'}
              </span>
            </div>
            <div className="check-item">
              <span>屏幕常亮保活保护</span>
              <span
                className={
                  audioState.keepAlive.wakeLock === 'active' || audioState.keepAlive.wakeLock === 'fallback-video'
                    ? 'badge-ok'
                    : 'badge-warn'
                }
              >
                {audioState.keepAlive.wakeLock === 'active'
                  ? '常亮保护中'
                  : audioState.keepAlive.wakeLock === 'fallback-video'
                    ? '兼容保活中'
                    : audioState.keepAlive.wakeLock === 'released'
                      ? '播放后激活'
                      : '未支持'}
              </span>
            </div>
            <div className="check-item">
              <span>当前渲染管线</span>
              <span className="badge-ok">
                {visualMode === 'shader25d' ? '低功耗 2.5D Shader (20fps)' : '3D 交互舱 (按需懒加载)'}
              </span>
            </div>
            <div className="check-item">
              <span>双时钟漂移 (Audio vs 墙钟)</span>
              <span className={Math.abs(audioState.clockDriftSec) < 2 ? 'badge-ok' : 'badge-warn'}>
                {audioState.clockDriftSec.toFixed(2)}s
              </span>
            </div>
          </div>
          <p className="section-note">
            夜间整夜使用建议：① 连接电源适配器；② 点击顶部「纯黑熄屏」进入低耗护眼画面（或切换「低功耗模式」）；③ 保持此网页标签页开启以保证晨间闹钟准时响铃，手机/平板用户可「添加到主屏幕」作为独立应用离线运行。
          </p>
        </div>

        {/* Offline export */}
        <div className="drawer-section">
          <h3>
            <Download size={15} />
            流式分块离线导出（锁屏离线播）
          </h3>
          <p className="section-note">
            在后台 Web Worker 中按 10s 块流式渲染写入本地缓存（峰值内存 &lt;50 MB）；支持 WebCodecs 浏览器自动编码 `.m4a`，其余环境自动回退 16-bit TPDF `.wav`。默认锚定设定入睡时刻（白天导出也完整包含清晨爬坡护盾）。
          </p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="mini-btn"
              disabled={exportProgress.active}
              onClick={() => onExport(60)}
            >
              导出 1 分钟试听
            </button>
            <button
              type="button"
              className="mini-btn active"
              disabled={exportProgress.active}
              onClick={() => onExport(8 * 3600)}
            >
              导出整夜 8 小时
            </button>
          </div>
          {(exportProgress.active || exportProgress.stage) && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div className="slider-label">
                <span>{exportProgress.stage}</span>
                <code>{Math.round(exportProgress.percent)}%</code>
              </div>
              <div className="export-bar-track">
                <div className="export-bar-fill" style={{ width: `${Math.min(100, exportProgress.percent)}%` }} />
              </div>
              {exportProgress.error && (
                <p className="section-note" style={{ color: '#f28b82' }}>
                  {exportProgress.error}
                </p>
              )}
            </div>
          )}
        </div>

        {onOpenOnboarding && (
          <button
            type="button"
            className="mini-btn"
            style={{ width: '100%', flex: '0 0 auto' }}
            onClick={() => {
              onClose();
              onOpenOnboarding();
            }}
          >
            <HelpCircle size={14} />
            重新查看使用引导
          </button>
        )}
          </>
        )}
      </aside>
    </div>
  );
};
