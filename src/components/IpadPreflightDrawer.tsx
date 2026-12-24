import React, { useRef, useState } from 'react';
import {
  Download,
  FileAudio,
  ShieldCheck,
  Sliders,
  Speaker,
  Trash2,
  X
} from 'lucide-react';
import type {
  AudioRuntimeState,
  ExportProgress,
  HardwareProfile,
  LayerMix,
  NatureMix,
  NatureTrackId,
  PeqBand,
  PodSceneId,
  SleepScheduleConfig,
  SoundPreset,
  VisualRenderMode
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
  onAlarmPreview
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
          <h2>{tab === 'nature' ? '纯代码物理声景 & 预设' : '声学控制台 & iPad 自检'}</h2>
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
            四层混音 &amp; iPad 自检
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
            播放硬件模式
          </h3>
          <div className="segmented">
            <button
              type="button"
              className={`seg-btn ${hardwareProfile === 'ipad-speakers' ? 'active' : ''}`}
              onClick={() => onHardwareChange('ipad-speakers')}
            >
              iPad 扬声器
            </button>
            <button
              type="button"
              className={`seg-btn ${hardwareProfile === 'desktop-speakers' ? 'active' : ''}`}
              onClick={() => onHardwareChange('desktop-speakers')}
            >
              桌面有源箱
            </button>
            <button
              type="button"
              className={`seg-btn ${hardwareProfile === 'headphones' ? 'active' : ''}`}
              onClick={() => onHardwareChange('headphones')}
            >
              睡眠耳机
            </button>
          </div>
          <p className="section-note">
            {hardwareProfile === 'ipad-speakers' &&
              '已针对 iPad Pro M5 四扬声器启用 78 Hz 护机高通 + 95–240 Hz 暖低频增强，并禁用外放失真的 HRTF。提醒：平板喇叭物理上只能掩蔽轻中度摩擦与高段拍击，重度楼板咚咚声建议外接 USB-C 光纤/有源音箱。'}
            {hardwareProfile === 'desktop-speakers' &&
              '已开放 42–150 Hz 物理重低频抗震床，强制低频单声道化防房间反相抵消，并禁用 HRTF。请先将 iPad 音量设在 65%，再拧小音箱物理旋钮以防 ErP 半夜休眠。'}
            {hardwareProfile === 'headphones' &&
              '已启用 HRTF 微双耳空间展宽（仅作用于离散微事件），低频下潜至 38 Hz。'}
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
              <span>熟睡谷底相对衰减 (S2)</span>
              <code>{config.deepDb} dB</code>
            </div>
            <input
              type="range"
              min={-24}
              max={0}
              step={1}
              value={config.deepDb}
              onChange={(e) => onConfigChange({ deepDb: Number(e.target.value) })}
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
              <small>每 180s 发送一次无感 38–48 Hz 微涌动保活音箱</small>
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

        {/* iPad Pro M5 Preflight Checklist */}
        <div className="drawer-section">
          <h3>
            <ShieldCheck size={15} />
            iPad Pro M5 睡前 10 秒自检
          </h3>
          <div className="check-list">
            <div className="check-item">
              <span>HTTPS / AudioWorklet 安全上下文</span>
              <span className={isHttps && !audioState.usingFallback ? 'badge-ok' : 'badge-warn'}>
                {audioState.usingFallback ? 'FALLBACK 兼容模式' : isHttps ? 'READY' : 'HTTP'}
              </span>
            </div>
            <div className="check-item">
              <span>AudioSession (穿透静音开关)</span>
              <span className={audioState.keepAlive.audioSession === 'playback' ? 'badge-ok' : 'badge-warn'}>
                {audioState.keepAlive.audioSession}
              </span>
            </div>
            <div className="check-item">
              <span>Screen Wake Lock (OLED 常亮不睡)</span>
              <span
                className={
                  audioState.keepAlive.wakeLock === 'active' || audioState.keepAlive.wakeLock === 'fallback-video'
                    ? 'badge-ok'
                    : 'badge-warn'
                }
              >
                {audioState.keepAlive.wakeLock}
              </span>
            </div>
            <div className="check-item">
              <span>当前渲染管线</span>
              <span className="badge-ok">
                {visualMode === 'shader25d' ? '低功耗 2.5D Shader (20fps)' : '3D 交互舱 (懒加载 24fps)'}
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
            M5 OLED 夜间最佳姿势：① 插电并开启「80% 充电上限」；② 点击顶部「OLED 熄屏」进入 0 nit 纯黑；③ 连按三下电源键开启「引导式访问」隐藏底部白条。
          </p>
        </div>

        {/* Checkbox styles rely on accent color */}
        <div className="drawer-section">
          <h3>
            <Download size={15} />
            流式分块离线导出 (VLC / 图书锁屏播)
          </h3>
          <p className="section-note">
            在 Web Worker 中按 10s 块流式渲染写入 OPFS（峰值内存 &lt;50 MB）；iPadOS 26 原生硬件编码 `.m4a`，100% 同源纯代码物理引擎并默认锚定设定入睡时刻（白天导出亦完整包含次日清晨 6 点爬坡护盾）。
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
          </>
        )}
      </aside>
    </div>
  );
};
