const STORAGE_KEY = 'highway-atlas-custom-v1';

// An overlay, not a sixth paint chip: removing it restores both stock choices.
export const LAOSJI = {
  id: 'laosji', name: '劳斯鸡', fairing: '#ff2876', tank: '#572aaa', accent: '#ffdf14', rim: '#8024be',
  neon: '#13faff', neonBase: '#8affef', windshieldTint: '#8328ee', windshieldEdge: '#ffea38',
  flameOuter: '#ff1885', flameTurbo: '#2bfbff', vest: '#5125ad', legs: '#271349', glove: '#09eceb', scarf: '#03ecf5'
};

export const BIKE_LIVERIES = [
  {
    id: 'emerald', name: '翡翠鬼火', tag: '经典原厂',
    fairing: '#1f846b', tank: '#289c7f', accent: '#e5b864', rim: '#2b3d47',
    neon: '#24ffda', neonBase: '#96fff0', windshieldTint: '#28bfa8', windshieldEdge: '#c6fff6',
    flameOuter: '#0ad9b8', flameTurbo: '#1ef5d8', vest: '#174746', legs: '#1b4e4a', glove: '#1b554e',
    swatches: ['#1f846b', '#e5b864', '#24ffda']
  },
  {
    id: 'cyberMagenta', name: '霓虹夜刃', tag: '赛博粉青',
    fairing: '#1d163b', tank: '#2d1f59', accent: '#ff2d92', rim: '#33234a',
    neon: '#00f5ff', neonBase: '#96faff', windshieldTint: '#921e84', windshieldEdge: '#6dfaff',
    flameOuter: '#ff1d99', flameTurbo: '#00edff', vest: '#24193f', legs: '#17142d', glove: '#422164',
    swatches: ['#2d1f59', '#ff2d92', '#00f5ff']
  },
  {
    id: 'blazeOrange', name: '涂鸦烈焰', tag: '街头橙黑',
    fairing: '#ff5a14', tank: '#ff7b24', accent: '#ffd426', rim: '#1d2126',
    neon: '#ffaa1d', neonBase: '#ffe988', windshieldTint: '#995121', windshieldEdge: '#ffdf85',
    flameOuter: '#ff5411', flameTurbo: '#ffbd22', vest: '#1c2228', legs: '#302b2a', glove: '#ae3c15',
    swatches: ['#ff5a14', '#ffd426', '#1c2228']
  },
  {
    id: 'arcticGhost', name: '极地白魅', tag: '陶瓷冰蓝',
    fairing: '#e6eff6', tank: '#f2f7fb', accent: '#22b8ff', rim: '#788ea0',
    neon: '#5ce1ff', neonBase: '#daffff', windshieldTint: '#69bceb', windshieldEdge: '#f3ffff',
    flameOuter: '#339aff', flameTurbo: '#bbefff', vest: '#a8c8dc', legs: '#445d73', glove: '#d4e9f4',
    swatches: ['#e6eff6', '#22b8ff', '#5ce1ff']
  },
  {
    id: 'crimsonRonin', name: '绯红浪人', tag: '赤红黑金',
    fairing: '#b51428', tank: '#d62038', accent: '#f0bc4e', rim: '#1a1d24',
    neon: '#ff3b5c', neonBase: '#ff9a92', windshieldTint: '#8c142a', windshieldEdge: '#ffdb88',
    flameOuter: '#ff1232', flameTurbo: '#ff942c', vest: '#421c27', legs: '#201b24', glove: '#861c2e',
    swatches: ['#b51428', '#f0bc4e', '#ff3b5c']
  }
];

export const HELMET_SKINS = [
  {
    id: 'classic', name: '翡翠护镜', tag: '经典原厂', addon: 'none',
    shell: '#1b554e', trim: '#e5b864', goggles: '#38e8d8', edge: '#d8ffff', scarf: '#e75b4e',
    swatches: ['#1b554e', '#e5b864', '#38e8d8']
  },
  {
    id: 'cyberCat', name: '霓虹猫耳', tag: '发光猫耳', addon: 'cyberCat',
    shell: '#1e1736', trim: '#ff3898', goggles: '#00f5ff', edge: '#ff85cc', scarf: '#ff2e88',
    swatches: ['#1e1736', '#ff3898', '#00f5ff']
  },
  {
    id: 'mechaHorn', name: '机甲双角', tag: 'V型战角', addon: 'mechaHorn',
    shell: '#252c36', trim: '#f5bf42', goggles: '#ff5a22', edge: '#ffce69', scarf: '#d92638',
    swatches: ['#252c36', '#f5bf42', '#ff5a22']
  },
  {
    id: 'streetCrown', name: '涂鸦皇冠', tag: '街头王冠', addon: 'streetCrown',
    shell: '#ffd426', trim: '#ff5e14', goggles: '#ffbe2e', edge: '#332034', scarf: '#00d9a6',
    swatches: ['#ffd426', '#ff5e14', '#141418']
  },
  {
    id: 'aeroFin', name: '雷霆尾鳍', tag: '空力鲨鳍', addon: 'aeroFin',
    shell: '#eef5fa', trim: '#1b9bff', goggles: '#66e6ff', edge: '#f0ffff', scarf: '#1c7dff',
    swatches: ['#eef5fa', '#1b9bff', '#66e6ff']
  }
];

const liveries = new Map(BIKE_LIVERIES.map(p => [p.id, p]));
const helmets = new Map(HELMET_SKINS.map(p => [p.id, p]));
export const getBikeLivery = id => liveries.get(id) ?? liveries.get('emerald');
export const getHelmetSkin = id => helmets.get(id) ?? helmets.get('classic');

export function normalizeCustomization(value) {
  return {
    liveryId: getBikeLivery(value?.liveryId).id, helmetSkinId: getHelmetSkin(value?.helmetSkinId).id,
    outfitId: value?.outfitId === LAOSJI.id ? LAOSJI.id : 'classic',
    changedAt: Number.isSafeInteger(value?.changedAt) && value.changedAt > 0 ? value.changedAt : 0
  };
}

export function loadCustomization() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
    const selection = normalizeCustomization(stored);
    // Pre-sync saves predate any timestamped selection, but outrank a fresh install.
    if (stored && !selection.changedAt) selection.changedAt = 1;
    return selection;
  } catch { return normalizeCustomization(null); }
}

export function saveCustomization(value) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(normalizeCustomization(value))); }
  catch { /* Keep the live selection usable when storage is unavailable. */ }
}

const GARAGE_EXTRAS_KEY = 'highway-atlas-garage-v3';

export const BIKE_TUNINGS = Object.freeze([
  Object.freeze({
    id: 'balanced', name: '翡翠原厂', tag: '均衡原味', desc: '经典标准手感',
    omegaScale: 1.0, nearMissPad: 0, draftBoostScale: 1.0,
    slingshotBonusKmh: 0, speedCapBonusKmh: 0, overloadDurScale: 1.0
  }),
  Object.freeze({
    id: 'agile', name: '猎隼街车', tag: '敏捷切道', desc: '切道 +18% · 擦肩更宽容',
    omegaScale: 1.18, nearMissPad: 0.14, draftBoostScale: 0.96,
    slingshotBonusKmh: 0, speedCapBonusKmh: -4, overloadDurScale: 0.96
  }),
  Object.freeze({
    id: 'heavy', name: '赤兔重机', tag: '极速弹弓', desc: '尾流与超载 +12% · 极速更高',
    omegaScale: 0.90, nearMissPad: 0, draftBoostScale: 1.20,
    slingshotBonusKmh: 8, speedCapBonusKmh: 12, overloadDurScale: 1.12
  })
]);

export const FLAME_THEMES = Object.freeze([
  Object.freeze({
    id: 'stock', name: '原厂焰色', unlockBadges: 0, outer: null, turbo: null,
    swatches: Object.freeze(['#0ad9b8', '#1ef5d8'])
  }),
  Object.freeze({
    id: 'azure', name: '苍蓝电弧', unlockBadges: 3, outer: '#1484ff', turbo: '#8ceaff',
    swatches: Object.freeze(['#1484ff', '#8ceaff'])
  }),
  Object.freeze({
    id: 'violet', name: '紫电极光', unlockBadges: 6, outer: '#9b2cff', turbo: '#f0a6ff',
    swatches: Object.freeze(['#9b2cff', '#f0a6ff'])
  }),
  Object.freeze({
    id: 'sakura', name: '樱粉焰舞', unlockBadges: 9, outer: '#ff4294', turbo: '#ffc9e4',
    swatches: Object.freeze(['#ff4294', '#ffc9e4'])
  }),
  Object.freeze({
    id: 'molten', name: '熔金烈日', unlockBadges: 12, outer: '#ff9614', turbo: '#fff08a',
    swatches: Object.freeze(['#ff9614', '#fff08a'])
  })
]);

const tunings = new Map(BIKE_TUNINGS.map(p => [p.id, p]));
const flames = new Map(FLAME_THEMES.map(p => [p.id, p]));
export const getBikeTuning = id => tunings.get(id) ?? tunings.get('balanced');
export const getFlameTheme = id => flames.get(id) ?? flames.get('stock');

export function normalizePlate(raw) {
  if (typeof raw !== 'string') return 'GHOST1';
  const cleaned = raw.replace(/[^a-zA-Z0-9-]/g, '').toUpperCase().slice(0, 6);
  return cleaned || 'GHOST1';
}

export function normalizeGarageExtras(value) {
  return {
    tuningId: getBikeTuning(value?.tuningId).id,
    flameId: getFlameTheme(value?.flameId).id,
    plateText: normalizePlate(value?.plateText)
  };
}

export function loadGarageExtras(readOnly = false) {
  if (readOnly) return normalizeGarageExtras(null);
  try {
    return normalizeGarageExtras(JSON.parse(localStorage.getItem(GARAGE_EXTRAS_KEY)));
  } catch { return normalizeGarageExtras(null); }
}

export function saveGarageExtras(value, readOnly = false) {
  const normalized = normalizeGarageExtras(value);
  if (readOnly) return normalized;
  try { localStorage.setItem(GARAGE_EXTRAS_KEY, JSON.stringify(normalized)); }
  catch { /* Keep the live selection usable when storage is unavailable. */ }
  return normalized;
}
