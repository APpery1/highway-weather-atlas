const defaults = {
  wet: 0, rain: 0, fallSpeed: 1, wind: 0.05, clouds: 0, thunder: 0,
  typhoon: 0, rooms: 0, lamps: 0, moon: 0, day: 0, cloudBright: 0,
  flakes: 0, snow: 0, snowCover: 0, fog: 0.18, hazeBands: 0
};
function preset(label, description, headlight, palette, settings) {
  const p = { ...defaults, ...settings, label, description, headlight };
  // Decode authoring swatches once. Every blend downstream takes place in linear light.
  ['top', 'mid', 'rim', 'mist'].forEach((name, i) => {
    for (const [j, channel] of ['R', 'G', 'B'].entries()) {
      const s = parseInt(palette[i].slice(1 + j * 2, 3 + j * 2), 16) / 255;
      p[name + channel] = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    }
  });
  p.snowCover = p.snow;
  return Object.freeze(p);
}
export const weatherPresets = Object.freeze({
  thunder: preset('雷暴雨', '三区雷云 · 密集斜雨', 'low',
    ['#141e27', '#35434e', '#697880', '#8096a2'],
    { wet: 1, rain: 1, fallSpeed: 1.35, wind: .4, clouds: 1, thunder: 1, rooms: .78, lamps: .95, fog: .29 }),
  typhoon: preset('台风', '强侧风 · 低空水雾', 'low-fog',
    ['#172c31', '#3c5559', '#84948f', '#91aaa6'],
    { wet: 1, rain: 1, fallSpeed: 1.65, wind: 1, clouds: 1, typhoon: 1, rooms: .8, lamps: .8, fog: .46 }),
  night: preset('雨夜', '弯月稀星 · 城市细雨', 'high',
    ['#081321', '#16283b', '#435b6c', '#475c75'],
    { rain: .28, fallSpeed: .55, wind: .08, wet: .78, clouds: .14, moon: 1, rooms: 1, lamps: 1, fog: .12 }),
  sunny: preset('晴天', '堆叠积云 · 干燥桥面', 'daytime',
    ['#1e6eb8', '#5eb4e8', '#d2eeff', '#a8d5f0'],
    { day: 1, clouds: .42, cloudBright: 1.0, rooms: .08, fog: .022 }),
  blizzard: preset('暴雪', '银灰寒雾 · 贴地吹雪', 'fog-low',
    ['#526876', '#91a5b1', '#c5d0d5', '#cddde6'],
    { flakes: 1, snow: 1, wind: .55, wet: .08, clouds: .48, rooms: .38, lamps: .45, fog: .63 }),
  smog: preset('雾霾', '暖灰雾带 · 低能见度', 'fog',
    ['#9ea69a', '#bab8a3', '#cfc8b0', '#c4beaa'],
    { fog: .84, clouds: .18, rooms: .25, lamps: .22, hazeBands: 1 })
});

export const weatherKeys = Object.freeze(Object.keys(weatherPresets));
const scalars = Object.keys(weatherPresets.thunder).filter(k => typeof weatherPresets.thunder[k] === 'number');
const smooth = t => t * t * (3 - 2 * t);
const unit = t => Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0));
function validate(key) {
  if (!Object.hasOwn(weatherPresets, key)) throw new RangeError(`Unknown weather: ${key}`);
}

export function createWeatherMachine() {
  const s = { ...weatherPresets.sunny, weatherKey: 'sunny', transitioning: false,
    transitionProgress: 1, sunsetAmount: 0 };
  const state = Object.freeze(Object.defineProperties({}, Object.fromEntries(
    Object.keys(s).map(k => [k, { enumerable: true, get: () => s[k] }]))));
  let origin = { ...s }, target = weatherPresets[s.weatherKey], duration = 1, arc = 0;
  function begin(from, to) {
    const sun = from === 'sunny' || to === 'sunny';
    duration = sun ? 6.5 : from === 'blizzard' || to === 'blizzard' ? 6 : 4.6;
    arc = sun && from !== to ? (from === 'night' || to === 'night' ? 1 : .4) : 0;
    target = weatherPresets[to];
    s.weatherKey = to;
    s.label = target.label;
    s.description = target.description;
  }
  function evaluate(u) {
    const t = smooth(u);
    for (const k of scalars) s[k] = origin[k] + (target[k] - origin[k]) * t;
    if (target.snow) s.snowCover = origin.snowCover + (1 - origin.snowCover) * smooth(unit((u - .18) / .82));
    s.sunsetAmount = u === 1 ? 0 : Math.min(1, origin.sunsetAmount * (1 - t) + arc * Math.sin(Math.PI * u));
    s.headlight = u < .5 ? origin.headlight : target.headlight;
    s.transitionProgress = u;
    s.transitioning = u < 1;
  }
  return {
    state,
    setWeather(key, instant = false) {
      validate(key);
      if (key === s.weatherKey && !instant) return;
      origin = { ...s };
      begin(s.weatherKey, key);
      evaluate(instant ? 1 : 0);
    },
    setTransitionSnapshot(from, to, u) {
      validate(from); validate(to);
      origin = { ...weatherPresets[from], sunsetAmount: 0 };
      begin(from, to);
      evaluate(unit(u));
    },
    update(dt) {
      if (s.transitioning) evaluate(unit(s.transitionProgress + Math.max(0, dt) / duration + 1e-15));
      return state;
    }
  };
}
