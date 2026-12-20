const defaults = {
  wet: 0, rain: 0, fallSpeed: 1, wind: 0.05, clouds: 0, thunder: 0,
  sunset: 0, rooms: 0, lamps: 0, moon: 0, day: 0, cloudBright: 0,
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
  thunder: preset('雷暴雨', '乌云压境 · 倾盆暴雨', 'low',
    ['#172534', '#3c5468', '#7a96a8', '#6d8596'],
    { day: .44, wet: 1, rain: 1, fallSpeed: 1.55, wind: .65, clouds: 1, cloudBright: .08, thunder: 1, moon: 0, rooms: .66, lamps: .82, fog: .22 }),
  dusk: preset('黄昏', '夕阳西下 · 晚霞斜照', 'low',
    ['#1b2556', '#7a3560', '#ff7832', '#d96c45'],
    { day: .36, sunset: 1, clouds: .56, cloudBright: .42, wind: .16, wet: .06, rain: 0, rooms: .62, lamps: .58, fog: .042 }),
  night: preset('雨夜', '弯月稀星 · 赛博细雨', 'high',
    ['#081321', '#16283b', '#435b6c', '#475c75'],
    { rain: .22, fallSpeed: .52, wind: .08, wet: .82, clouds: .14, moon: 1, rooms: 1, lamps: 1, fog: .10 }),
  sunny: preset('晴天', '堆叠积云 · 干燥桥面', 'daytime',
    ['#1e6eb8', '#5eb4e8', '#d2eeff', '#a8d5f0'],
    { day: 1, clouds: .42, cloudBright: 1.0, rooms: .08, fog: .022 }),
  blizzard: preset('暴雪', '大雪纷飞 · 银装素裹', 'fog-low',
    ['#284666', '#6d91b2', '#cbe0f0', '#bed4e6'],
    { day: .72, flakes: 1, snow: 1, wind: .68, wet: .04, clouds: .68, cloudBright: .35, rooms: .44, lamps: .56, fog: .032 }),
  smog: preset('晨雾', '薄雾初升 · 穿楼晨光', 'fog',
    ['#416484', '#7a98ae', '#f3d8a8', '#9ab2be'],
    { day: .56, fog: .28, clouds: .24, cloudBright: .30, rooms: .20, lamps: .22, hazeBands: 1 })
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
    arc = sun && from !== to && from !== 'dusk' && to !== 'dusk' ? (from === 'night' || to === 'night' ? 1 : .4) : 0;
    target = weatherPresets[to];
    s.weatherKey = to;
    s.label = target.label;
    s.description = target.description;
  }
  function evaluate(u) {
    const t = smooth(u);
    for (const k of scalars) s[k] = origin[k] + (target[k] - origin[k]) * t;
    if (target.snow) s.snowCover = origin.snowCover + (1 - origin.snowCover) * smooth(unit((u - .18) / .82));
    s.sunsetAmount = Math.min(1, s.sunset + (u === 1 ? 0 : arc * Math.sin(Math.PI * u)));
    s.headlight = u < .5 ? origin.headlight : target.headlight;
    s.transitionProgress = u;
    s.transitioning = u < 1;
  }
  return {
    state,
    setWeather(key, instant = false) {
      validate(key);
      if (key === s.weatherKey && !instant) return;
      origin = { ...s, sunset: s.sunsetAmount };
      begin(s.weatherKey, key);
      evaluate(instant ? 1 : 0);
    },
    setTransitionSnapshot(from, to, u) {
      validate(from); validate(to);
      origin = weatherPresets[from];
      begin(from, to);
      evaluate(unit(u));
    },
    update(dt) {
      if (s.transitioning) evaluate(unit(s.transitionProgress + Math.max(0, dt) / duration + 1e-15));
      return state;
    }
  };
}
