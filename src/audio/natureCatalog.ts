import type {
  NatureMix,
  NatureTrackId,
  NatureTrackMeta,
  SoundPreset
} from '../types';

/**
 * 9 Pure-Code Physical Modeling Soundscape Channels (0 static .m4a files, 0 MB PCM RAM, ∞ non-repeating).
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
    realismScore: '93%'
  },
  {
    id: 'rain-window',
    name: '雨打木窗玻璃',
    subtitle: '钢化薄板脆响 · 胡桃木框次级共振与双层隔声',
    group: 'rain',
    physicsModel: 'Clamped Thin-Plate Bending Modes + Walnut Frame Resonance + Double-Glaze LPF',
    freqRange: '260–2350 Hz',
    sleepSensitive: false,
    realismScore: '89%'
  },
  {
    id: 'rain-forest',
    name: '深林阔叶中雨',
    subtitle: '多级柔性叶面拍击 · 树冠重滴与 <2.8kHz 漫射雨幕',
    group: 'rain',
    physicsModel: 'Broadleaf Viscoelastic Impact + Canopy Drip Accents + <2.8kHz Canopy Rolloff',
    freqRange: '380–2750 Hz',
    sleepSensitive: false,
    realismScore: '90%'
  },
  {
    id: 'sleeper-train',
    name: '25m 钢轨夜车',
    subtitle: '双转向架四拍轨缝 da-dum...da-dum · 软卧地板低通',
    group: 'pod',
    physicsModel: '25m Rail Dual-Bogie 4-Axle Kinematics (61–85 km/h O-U) + <340Hz Passing Doppler',
    freqRange: '48–680 Hz',
    sleepSensitive: false,
    realismScore: '94%'
  },
  {
    id: 'campfire',
    name: 'Farnell 暖炉木柴',
    subtitle: '热浮力羽流舔舐 · 熟睡自动关炉门压柔松脂微裂',
    group: 'pod',
    physicsModel: 'Farnell 3-Subsystem Buoyancy Plume + Pyrolysis Steam + Hawkes Soft Crackle',
    freqRange: '45–2300 Hz',
    sleepSensitive: true,
    realismScore: '88%'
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
    realismScore: '88%'
  },
  {
    id: 'distant-thunder',
    name: '远方云后滚雷',
    subtitle: '>4km 三瓣慢起音 (>=450ms) · 多径散射零炸雷',
    group: 'nature',
    physicsModel: 'Shifted-Poisson 3-Lobe Slow Envelope + 240->58Hz Absorption + 4x4 FDN Scatter',
    freqRange: '42–240 Hz',
    sleepSensitive: false,
    realismScore: '89%'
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
 * 6 VRChat-Inspired 3D Sleep Pod Acoustic Presets.
 */
export const SOUND_PRESETS: SoundPreset[] = [
  {
    id: 'orbital-space-pod',
    name: '轨道太空舱',
    inspiration: 'VRChat 低轨穹顶睡眠茧',
    description: '零嗡声 ECLSS 层流消声风道 + 62/98Hz 稳态增压垫，极浅睡人群零波谷铁壁防护',
    sleepScene: 'space',
    shieldScene: 'space',
    natureMix: {}
  },
  {
    id: 'rainy-sleeper-train',
    name: '雨夜软卧舱',
    inspiration: 'VRChat 胡桃木夜行包厢',
    description: '25m 钢轨双转向架四拍节律 + 斜雨打木窗 + 云后远雷，同化早间楼上脚步声王牌配方',
    sleepScene: 'train',
    shieldScene: 'abyss',
    natureMix: { 'sleeper-train': 0.52, 'rain-window': 0.48, 'distant-thunder': 0.22 }
  },
  {
    id: 'forest-rain-tent',
    name: '深林雨夜帐篷',
    inspiration: 'VRChat 双坡帆布庇护营',
    description: '帆布三模态醇厚鼓膜雨滴 + 阔叶密雨 + 远方滚雷，填满 95–240 Hz 温暖包裹近场',
    sleepScene: 'tent',
    shieldScene: 'abyss',
    natureMix: { 'rain-tent': 0.60, 'rain-forest': 0.35, 'distant-thunder': 0.24 }
  },
  {
    id: 'abyss-deep-capsule',
    name: '深海潜眠舱',
    inspiration: 'VRChat 圆筒耐压深海舱',
    description: '双温跃层水压暗涌 + 耐压龙骨慢应力 + 低压远洋滚雷，吞没 58–78 Hz 混凝土重步模态',
    sleepScene: 'abyss',
    shieldScene: 'abyss',
    natureMix: { 'distant-thunder': 0.20 }
  },
  {
    id: 'alpine-hearth-cabin',
    name: '雪山暖炉木屋',
    inspiration: 'VRChat 雪山壁炉木屋',
    description: '窗外 220ms 扫掠卡门寒风与帆布动压闷振 + 室内柔化 Farnell 暖炉木柴，极致庇护反差',
    sleepScene: 'space',
    shieldScene: 'abyss',
    natureMix: { 'blizzard-wind': 0.58, campfire: 0.46 }
  },
  {
    id: 'valley-breeze-chime',
    name: '溪谷夏夜风铃',
    inspiration: '东方静奢山谷亭阁',
    description: '山涧 Minnaert 气泡清溪 + 欧拉横梁五音松风铃 + 轻柔林雨，副交感放松与晨间清润衔接',
    sleepScene: 'tent',
    shieldScene: 'train',
    natureMix: { 'mountain-stream': 0.54, 'pine-chime': 0.24, 'rain-forest': 0.18 }
  }
];
