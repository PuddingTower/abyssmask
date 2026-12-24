import type {
  NatureMix,
  NatureTrackId,
  NatureTrackMeta,
  PodSceneId,
  SoundPreset
} from '../types';

/**
 * 9 Pure-Code Physical Modeling Soundscape Channels (0 static audio files, 0 MB PCM RAM, infinite non-repeating).
 */
export const NATURE_TRACKS: NatureTrackMeta[] = [
  {
    id: 'rain-tent',
    name: '雨打帆布帐篷',
    subtitle: 'Marshall-Palmer 幂律雨滴 · 圆膜三模态醇厚鼓振',
    group: 'rain',
    physicsModel: '2D Damped Circular Membrane (3-Mode) + Minnaert Chirp + <1650Hz Water Film',
    freqRange: '95–1650 Hz',
    sleepSensitive: false,
    realismScore: '94%'
  },
  {
    id: 'rain-window',
    name: '雨打木窗玻璃',
    subtitle: '钢化薄板脆响 · 胡桃木框次级共振与双层隔声',
    group: 'rain',
    physicsModel: 'Clamped Thin-Plate Bending Modes + Walnut Frame Resonance + Double-Glaze LPF',
    freqRange: '260–2350 Hz',
    sleepSensitive: false,
    realismScore: '92%'
  },
  {
    id: 'rain-forest',
    name: '深林阔叶中雨',
    subtitle: '多级柔性叶面拍击 · 树冠重滴与 <2.8kHz 漫射雨幕',
    group: 'rain',
    physicsModel: 'Broadleaf Viscoelastic Impact + Canopy Drip Accents + <2.8kHz Canopy Rolloff',
    freqRange: '380–2750 Hz',
    sleepSensitive: false,
    realismScore: '91%'
  },
  {
    id: 'sleeper-train',
    name: '25m 钢轨夜车',
    subtitle: '双转向架四拍轨缝 da-dum...da-dum · 软卧地板低通',
    group: 'pod',
    physicsModel: '25m Rail Dual-Bogie 4-Axle Kinematics (61–85 km/h O-U) + <340Hz Passing Doppler',
    freqRange: '48–680 Hz',
    sleepSensitive: false,
    realismScore: '95%'
  },
  {
    id: 'campfire',
    name: '岩檐暖炉木柴',
    subtitle: '热浮力羽流舔舐 · 熟睡自动关炉门压柔松脂微裂',
    group: 'pod',
    physicsModel: 'Farnell 3-Subsystem Buoyancy Plume + Pyrolysis Steam + Hawkes Soft Crackle',
    freqRange: '45–2300 Hz',
    sleepSensitive: true,
    realismScore: '90%'
  },
  {
    id: 'blizzard-wind',
    name: '雪山卡门寒风',
    subtitle: 'Strouhal 涡街风哨 · 220ms 扫掠与帆布动压闷振',
    group: 'pod',
    physicsModel: 'Dual-Scale O-U Gusts + 3-Branch Strouhal Vortex (Q<=7.2) + 220ms Advection Delay',
    freqRange: '55–760 Hz',
    sleepSensitive: false,
    realismScore: '92%'
  },
  {
    id: 'mountain-stream',
    name: '山涧气泡清溪',
    subtitle: '幂律 Minnaert 上滑气泡合唱腔 · 岩石浅腔扩散',
    group: 'nature',
    physicsModel: 'Power-Law Minnaert Bubble Chorus (+7.5% Chirp) + Rock Cavity Allpass Waveguide',
    freqRange: '180–2850 Hz',
    sleepSensitive: false,
    realismScore: '89%'
  },
  {
    id: 'distant-thunder',
    name: '远方云后滚雷',
    subtitle: '>4km 三瓣慢起音 (>=450ms) · 多径散射零炸雷',
    group: 'nature',
    physicsModel: 'Shifted-Poisson 3-Lobe Slow Envelope + 240->58Hz Absorption + 4x4 FDN Scatter',
    freqRange: '42–240 Hz',
    sleepSensitive: false,
    realismScore: '90%'
  },
  {
    id: 'pine-chime',
    name: '松风五音风铃',
    subtitle: '欧拉-伯努利横梁模态 (1:2.756:5.404) · 东方静奢轻吟',
    group: 'nature',
    physicsModel: 'Euler-Bernoulli Free-Beam Modal Synthesis (1 : 2.756 : 5.404) Pentatonic',
    freqRange: '261–2828 Hz',
    sleepSensitive: true,
    realismScore: '97%'
  }
];

export const NATURE_TRACK_MAP: Record<NatureTrackId, NatureTrackMeta> = {
  'rain-tent': NATURE_TRACKS[0],
  'rain-window': NATURE_TRACKS[1],
  'rain-forest': NATURE_TRACKS[2],
  'sleeper-train': NATURE_TRACKS[3],
  campfire: NATURE_TRACKS[4],
  'blizzard-wind': NATURE_TRACKS[5],
  'mountain-stream': NATURE_TRACKS[6],
  'distant-thunder': NATURE_TRACKS[7],
  'pine-chime': NATURE_TRACKS[8]
};

export const EMPTY_NATURE_MIX: NatureMix = {
  'rain-tent': 0,
  'rain-window': 0,
  'rain-forest': 0,
  campfire: 0,
  'blizzard-wind': 0,
  'sleeper-train': 0,
  'mountain-stream': 0,
  'distant-thunder': 0,
  'pine-chime': 0
};

/**
 * 4 Flagship Bespoke Sleep Pod Presets — each binds its own physical acoustics,
 * signature micro-instruments, room reverberation, and visual staging.
 */
export const SOUND_PRESETS: SoundPreset[] = [
  {
    id: 'abyss-deep-capsule',
    podId: 'abyss',
    name: '深海潜眠舱',
    subtitle: '圆筒耐压深海舱 · 重步专精',
    description: '双温跃层湿润水压暗涌 + 贴窗冷泉成簇上升气泡 + 耐压钛壳慢吟与远距水听声呐回波，专为吞没 58–78 Hz 楼板重步而生',
    signatureTags: ['湿润水压', '上升气泡群', '水听微呐', '暗厅长混响'],
    sleepScene: 'abyss',
    shieldScene: 'abyss',
    natureMix: { 'distant-thunder': 0.22 },
    defaultLampLevel: 0.42,
    defaultWeatherIntensity: 0.72
  },
  {
    id: 'rainy-sleeper-train',
    podId: 'train',
    name: '雨夜软卧舱',
    subtitle: '胡桃木夜行包厢 · 王牌催眠',
    description: '25m 钢轨双转向架四拍节律 da-dum...da-dum + 双层钢化车窗斜雨脆点 + 桥梁隧道低频呼吸 + 云后远雷，同化早间脚步声王牌配方',
    signatureTags: ['25m 钢轨四拍', '斜雨打车窗', '木厢温润共鸣', '云后远雷'],
    sleepScene: 'train',
    shieldScene: 'abyss',
    natureMix: { 'rain-window': 0.64, 'distant-thunder': 0.24 },
    defaultLampLevel: 0.52,
    defaultWeatherIntensity: 0.74
  },
  {
    id: 'orbital-space-pod',
    podId: 'space',
    name: '轨道太空舱',
    subtitle: '低轨穹顶静音茧 · 浅睡铁壁',
    description: '零扇叶嗡声航空级 ECLSS 层流风道 + 62/98 Hz 零波动恒压垫 + 极轻近地轨道电离层五度和声微光，浅睡人群零波谷纯净护盾',
    signatureTags: ['零嗡层流风道', '恒压铁壁垫', '电离层微光', '纯净无雨声'],
    sleepScene: 'space',
    shieldScene: 'space',
    natureMix: {},
    defaultLampLevel: 0.38,
    defaultWeatherIntensity: 0.68
  },
  {
    id: 'forest-rain-tent',
    podId: 'tent',
    name: '深林雨夜帐篷',
    subtitle: '双坡帆布庇护营 · 包裹庇护',
    description: '圆膜三模态醇厚帆布雨滴鼓点 + 银杉阔叶密雨 + 岩檐暖炉木柴羽流与柔化松脂微裂 + 远山闷雷，填满 95–240 Hz 温暖近场包裹感',
    signatureTags: ['帆布鼓膜雨滴', '冷杉林雨', '岩檐篝火', '紧致吸音近场'],
    sleepScene: 'tent',
    shieldScene: 'abyss',
    natureMix: { 'rain-forest': 0.46, campfire: 0.48, 'distant-thunder': 0.22 },
    defaultLampLevel: 0.50,
    defaultWeatherIntensity: 0.75
  }
];

export const POD_PRESET_MAP: Record<PodSceneId, SoundPreset> = {
  abyss: SOUND_PRESETS[0],
  train: SOUND_PRESETS[1],
  space: SOUND_PRESETS[2],
  tent: SOUND_PRESETS[3]
};
