import React from 'react';
import { Sparkles, Trash2, Waves } from 'lucide-react';
import { NATURE_TRACKS, SOUND_PRESETS } from '../audio/natureCatalog';
import type { NatureMix, NatureTrackId, PodSceneId, SoundPreset } from '../types';

interface NatureSoundPanelProps {
  activePodId: PodSceneId;
  natureMix: NatureMix;
  loadingIds: NatureTrackId[];
  onNatureTrackChange: (id: NatureTrackId, value: number) => void;
  onApplyPreset: (preset: SoundPreset) => void;
  onClearAll: () => void;
}

const GROUPS: Array<{ key: 'rain' | 'pod' | 'nature'; label: string }> = [
  { key: 'rain', label: '物理雨景（帆布鼓膜 / 玻璃薄板 / 密林）' },
  { key: 'pod', label: '睡眠舱与暖炉（零循环物理模型）' },
  { key: 'nature', label: '寒风 · 溪流 · 滚雷 · 五音风铃' }
];

export const NatureSoundPanel: React.FC<NatureSoundPanelProps> = ({
  activePodId,
  natureMix,
  onNatureTrackChange,
  onApplyPreset,
  onClearAll
}) => {
  const activeCount = Object.values(natureMix).filter((v) => (v ?? 0) > 0.01).length;

  return (
    <>
      <div className="drawer-section">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3>
            <Sparkles size={15} />
            四大旗舰睡眠舱声画预设
          </h3>
          {activeCount > 0 && (
            <button
              type="button"
              className="mini-btn"
              style={{ flex: '0 0 auto', padding: '0 10px', minHeight: 30 }}
              onClick={onClearAll}
            >
              <Trash2 size={12} />
              清空叠加 ({activeCount})
            </button>
          )}
        </div>
        <p className="section-note">
          ∞ 100% 纯代码实时物理建模 · 0 MB 静态采样 · 永不重复。四大预设均深度定制独立声场、混响空间与专属画面，点选即同步切换；也可在下方自由微调 9 路独立物理声轨。
        </p>
        <div className="preset-grid">
          {SOUND_PRESETS.map((preset) => {
            const isCurrent = activePodId === preset.podId;
            return (
              <button
                key={preset.id}
                type="button"
                className={`preset-card ${isCurrent ? 'current' : ''}`}
                onClick={() => onApplyPreset(preset)}
              >
                <div className="preset-top">
                  <strong>{preset.name}</strong>
                  <span>{preset.subtitle}</span>
                </div>
                <small>{preset.description}</small>
                <div className="preset-tags">
                  {preset.signatureTags.map((tag) => (
                    <em key={tag}>{tag}</em>
                  ))}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {GROUPS.map((grp) => {
        const tracks = NATURE_TRACKS.filter((t) => t.group === grp.key);
        return (
          <div key={grp.key} className="drawer-section">
            <h3>
              <Waves size={15} />
              {grp.label}
            </h3>
            <div className="nature-list">
              {tracks.map((track) => {
                const val = natureMix[track.id] ?? 0;
                const active = val > 0.01;
                return (
                  <div key={track.id} className={`nature-item ${active ? 'active' : ''}`}>
                    <div className="nature-head">
                      <button
                        type="button"
                        className={`nature-toggle ${active ? 'on' : ''}`}
                        onClick={() => onNatureTrackChange(track.id, active ? 0 : 0.45)}
                      >
                        <span className="nature-dot" />
                        <div>
                          <strong>{track.name}</strong>
                          <small>
                            {track.subtitle} · {track.freqRange} · 拟真 {track.realismScore}
                            {track.sleepSensitive ? ' · 熟睡自动柔化' : ''}
                          </small>
                        </div>
                      </button>
                      <code className="nature-pct">{Math.round(val * 100)}%</code>
                    </div>
                    <input
                      type="range"
                      className="teal"
                      min={0}
                      max={1}
                      step={0.05}
                      value={val}
                      onChange={(e) => onNatureTrackChange(track.id, Number(e.target.value))}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </>
  );
};
