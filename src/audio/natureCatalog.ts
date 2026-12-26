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
    subtitle: '多尺度散粒微雨滴 · 帆布圆膜弹振与 4.5kHz 自然雨幕',
    group: 'rain',
    physicsModel: 'Multi-Scale Poisson Shot-Noise + Circular Membrane Contact/Body + 4.5kHz Curtain',
    freqRange: '158–4600 Hz',
    sleepSensitive: false,
    realismScore: '97%'
  },
  {
    id: 'rain-window',
    name: '雨打木窗玻璃',
    subtitle: '车窗实录级清脆玻璃敲击 · 阵雨簇节奏与胡桃木腔共鸣',
    group: 'rain',
    physicsModel: 'Gust-Clustered Glass Contact Taps + Cohesive Cabin Cavity (ICC~0.75) + 2.8kHz Wash',
    freqRange: '122–3350 Hz',
    sleepSensitive: false,
    realismScore: '97%'
  },
  {
    id: 'rain-forest',
    name: '深林阔叶中雨',
    subtitle: '245/s 阔叶微雨拍击 · 丝滑宽频林雨空气幕与树冠重滴',
    group: 'rain',
    physicsModel: 'Marshall-Palmer Leaf Shot-Noise + Broadleaf Slaps + 4.8kHz Natural Forest Curtain',
    freqRange: '235–5200 Hz',
    sleepSensitive: false,
    realismScore: '97%'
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
    subtitle: '热浮力火苗呼吸 · 干柴双极脆裂微簇与熟睡平滑关门',
    group: 'pod',
    physicsModel: 'Farnell Buoyancy Plume + 0.25ms Wood-Fiber Dipole Crackles (Hawkes) + C2 Sleep Door',
    freqRange: '56–7800 Hz',
    sleepSensitive: true,
    realismScore: '97%'
  },
  {
    id: 'blizzard-wind',
    name: '雪山卡门寒风',
    subtitle: '林海宽气感长叹呼啸 · 飞雪气刷与 1.4–3s 全景风阵扫掠',
    group: 'pod',
    physicsModel: '3-Scale Asymmetric Sigh Gusts + 200-1150Hz Canyon Formants + 6.8kHz Spindrift Brush',
    freqRange: '96–6800 Hz',
    sleepSensitive: false,
    realismScore: '96%'
  },
  {
    id: 'mountain-stream',
    name: '山涧溪流清响',
    subtitle: '清澈石滩涟漪水幕 · van den Doel 灵动微水泡簇',
    group: 'nature',
    physicsModel: 'Rippling Stone-Bed Turbulence (340-5200Hz) + 16-Slot Clustered Minnaert Micro-Bubbles',
    freqRange: '330–5400 Hz',
    sleepSensitive: false,
    realismScore: '96%'
  },
  {
    id: 'distant-thunder',
    name: '远方云后滚雷',
    subtitle: '>4km 三瓣慢起音 (>=480ms) · 420->60Hz 云层多径滚雷',
    group: 'nature',
    physicsModel: 'Shifted-Poisson 3-Lobe Slow Envelope + 420->60Hz Cloud Dispersion + 4x4 FDN Scatter',
    freqRange: '40–420 Hz',
    sleepSensitive: false,
    realismScore: '93%'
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
    description: '双温跃层丝绒水压暗涌 + 厚壳低通水流抚过 + 深海慢潮呼吸，零气泡零尖音，专为沉稳吞没 45–150 Hz 楼板重步而生',
    signatureTags: ['丝绒水压暗涌', '厚壳水流低通', '深海慢潮', '零气泡零尖音'],
    sleepScene: 'abyss',
    shieldScene: 'abyss',
    natureMix: {},
    defaultLampLevel: 0.42,
    defaultWeatherIntensity: 0.72
  },
  {
    id: 'rainy-sleeper-train',
    podId: 'train',
    name: '雨夜软卧舱',
    subtitle: '胡桃木夜行包厢 · 王牌催眠',
    description: '25m 钢轨双转向架四拍节律 da-dum...da-dum + 双层夹胶车窗柔叩雨点 + 桥梁隧道低频呼吸 + 云后远雷，同化早间脚步声王牌配方',
    signatureTags: ['25m 钢轨四拍', '夹胶窗柔雨', '木厢温润共鸣', '云后远雷'],
    sleepScene: 'train',
    shieldScene: 'train',
    natureMix: { 'rain-window': 0.85, 'distant-thunder': 0.18 },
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
    description: '圆膜阻尼帆布雨滴鼓点 + 银杉阔叶柔雨 + 岩檐暖炉木柴羽流与温润微裂 + 远山闷雷，填满 92–240 Hz 温暖近场包裹感',
    signatureTags: ['帆布鼓膜雨滴', '冷杉柔雨', '岩檐篝火', '紧致吸音近场'],
    sleepScene: 'tent',
    shieldScene: 'tent',
    natureMix: { 'rain-forest': 0.54, campfire: 0.52, 'distant-thunder': 0.16 },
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
