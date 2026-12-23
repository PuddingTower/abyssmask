import React from 'react';
import { Activity, RotateCcw } from 'lucide-react';
import { DEFAULT_PEQ_BANDS, type PeqBand } from '../types';

interface StandingWaveCalibratorProps {
  bands: PeqBand[];
  sweepActive: boolean;
  sweepFreqHz: number;
  onBandsChange: (bands: PeqBand[]) => void;
  onToggleSweep: (active: boolean) => void;
  onSweepFreqChange: (freqHz: number) => void;
}

export const StandingWaveCalibrator: React.FC<StandingWaveCalibratorProps> = ({
  bands,
  sweepActive,
  sweepFreqHz,
  onBandsChange,
  onToggleSweep,
  onSweepFreqChange
}) => {
  const updateBand = (id: string, patch: Partial<PeqBand>) => {
    onBandsChange(bands.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  };

  const markBoomPoint = () => {
    const updated = [...bands];
    // Assign the current sweep freq to the first band with 0 dB gain, else band 0
    const targetIdx = updated.findIndex((b) => b.gainDb === 0);
    const idx = targetIdx >= 0 ? targetIdx : 0;
    updated[idx] = {
      ...updated[idx],
      freq: Math.round(sweepFreqHz),
      gainDb: -5.5,
      enabled: true
    };
    onBandsChange(updated);
  };

  return (
    <div className="drawer-section">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h3>
          <Activity size={15} />
          卧室低频驻波校准 (3 段 PEQ)
        </h3>
        <button
          type="button"
          className="mini-btn"
          style={{ flex: '0 0 auto', padding: '0 10px', minHeight: 32 }}
          onClick={() => onBandsChange(DEFAULT_PEQ_BANDS)}
        >
          <RotateCcw size={12} />
          重置
        </button>
      </div>
      <p className="section-note">
        躺在枕头上慢拖 40–160 Hz 扫频：遇到明显“嗡嗡闷头”的驻波点，点一下自动削峰 -5.5 dB。
      </p>

      <div style={{ display: 'flex', gap: 8 }}>
        <button
          type="button"
          className={`mini-btn ${sweepActive ? 'active' : ''}`}
          onClick={() => onToggleSweep(!sweepActive)}
        >
          {sweepActive ? `停止扫频 (${Math.round(sweepFreqHz)} Hz)` : '开启 40–160 Hz 扫频'}
        </button>
        {sweepActive && (
          <button type="button" className="mini-btn active" onClick={markBoomPoint}>
            标记轰头点
          </button>
        )}
      </div>

      {sweepActive && (
        <div className="slider-row">
          <div className="slider-label">
            <span>当前扫频频率</span>
            <code>{Math.round(sweepFreqHz)} Hz</code>
          </div>
          <input
            type="range"
            className="teal"
            min={40}
            max={160}
            step={1}
            value={sweepFreqHz}
            onChange={(e) => onSweepFreqChange(Number(e.target.value))}
          />
        </div>
      )}

      {bands.map((b) => (
        <div key={b.id} className="peq-band-card">
          <div className="slider-label">
            <span>{b.label}</span>
            <code>
              {b.freq} Hz · {b.gainDb > 0 ? `+${b.gainDb.toFixed(1)}` : b.gainDb.toFixed(1)} dB
            </code>
          </div>
          <input
            type="range"
            className="teal"
            min={40}
            max={220}
            step={1}
            value={b.freq}
            onChange={(e) => updateBand(b.id, { freq: Number(e.target.value) })}
          />
          <input
            type="range"
            min={-12}
            max={4}
            step={0.5}
            value={b.gainDb}
            onChange={(e) => updateBand(b.id, { gainDb: Number(e.target.value) })}
          />
        </div>
      ))}
    </div>
  );
};
