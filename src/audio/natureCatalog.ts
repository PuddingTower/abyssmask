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
    subtitle: '阻尼接触冲量雨滴 · 圆膜醇厚鼓振与微脉动雨幕',
    group: 'rain',
    physicsModel: '2D Damped Circular Membrane (Pure Modal, Zero Bubble) + Soft Contact Impulse + <1820Hz Curtain',
    freqRange: '94–1820 Hz',
    sleepSensitive: false,
    realismScore: '95%'
  },
  {
    id: 'rain-window',
    name: '雨打木窗玻璃',
    subtitle: '双层夹胶车窗柔叩 · 胡桃木框共鸣与低通雨幕',
    group: 'rain',
    physicsModel: 'Laminated Double-Glaze Damped Tap (680–1420Hz) + Walnut Frame Resonance + <1660Hz Curtain',
    freqRange: '135–1660 Hz',
    sleepSensitive: false,
    realismScore: '94%'
  },
  {
    id: 'rain-forest',
    name: '深林阔叶中雨',
    subtitle: '湿润柔性叶面轻拍 · 树冠重滴与温润散射雨幕',
    group: 'rain',
    physicsModel: 'Broadleaf Damped Modal Impact (Zero Bubble) + Canopy Heavy Drips + <2160Hz Curtain',
    freqRange: '150–2160 Hz',
    sleepSensitive: false,
    realismScore: '93%'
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
    subtitle: '热浮力羽流舔舐 · 熟睡自动关炉门压柔温润微裂',
    group: 'pod',
    physicsModel: 'Farnell 3-Subsystem Buoyancy Plume + Warm Steam (<1350Hz) + Soft Modal Crackle',
    freqRange: '45–1420 Hz',
    sleepSensitive: true,
    realismScore: '92%'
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
    name: '山涧溪流清响',
    subtitle: '温润水涡湍流底床 · 短阻尼深水微腔轻滴',
    group: 'nature',
    physicsModel: 'Drifting Eddy Turbulence Bands + Physically Damped Water Cavities (320–960Hz, tau<=8.8ms)',
    freqRange: '140–1560 Hz',
    sleepSensitive: false,
    realismScore: '93%'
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
    natureMix: { 'rain-window': 0.50, 'distant-thunder': 0.22 },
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
    natureMix: { 'rain-forest': 0.42, campfire: 0.44, 'distant-thunder': 0.21 },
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
