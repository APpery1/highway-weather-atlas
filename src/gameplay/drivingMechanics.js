// Core gameplay math & physics for Phase V3.2:
// - Auto-Atlas Weather Cycle (smog -> sunny|blizzard -> dusk -> night|thunder)
// - Deterministic sparse storm puddle strip sampling (>= 3 dry lanes guaranteed)
// - Zero-GC Drafting & Slingshot + 6-Weather Differentiated Physics state machine

const BASE_LATERAL_OMEGA = 9.0;
const BLIZZARD_RIDGE_DROP = 1.9; // 9.0 -> 7.1 across snow ridges
const BLIZZARD_RUT_HALF = 0.16;
const BLIZZARD_RIDGE_EDGE = 0.45;

const DRAFT_GAP_MIN = 6.0;
const DRAFT_GAP_MAX = 24.0;
const DRAFT_LANE_TOL = 0.56;
const PLAYER_FRONT_HALF_LEN = 1.15;
const DRAFT_MIN_SPEED_KMH = 65.0;
const DRAFT_MIN_REL_SPEED_MS = -1.5;
const DRAFT_BASE_CHARGE_SEC = 0.65;
const DRAFT_DECAY_PER_SEC = 1.4;
const DRAFT_TRIGGER_MIN_CHARGE = 0.75;
const DRAFT_FULL_STACK_CHARGE = 0.96;
const DRAFT_PULLOUT_LANE_DELTA = 0.50;
const DRAFT_SPEED_ASSIST_KMH = 10.0;

const SLINGSHOT_DURATION_SEC = 1.2;
const SLINGSHOT_PULSE_DECAY_PER_SEC = 2.5;
const SLINGSHOT_PASS_MULT = 1.35;

const NIGHT_DRAFT_CHARGE_MULT = 1.15;
const THUNDER_DRAFT_CHARGE_MULT = 1.5;
const THUNDER_CHARGE_DURATION_SEC = 4.0;

const CROSSWIND_PERIOD_SEC = 11.0;
const CROSSWIND_CALM_END_SEC = 7.0;
const CROSSWIND_WARN_END_SEC = 8.2; // 1.2 s telegraph
const CROSSWIND_GUST_SPAN_SEC = CROSSWIND_PERIOD_SEC - CROSSWIND_WARN_END_SEC; // 2.8 s gust
const CROSSWIND_WARN_STRENGTH = 0.25;
const CROSSWIND_MAX_ACCEL = 0.52;
const LANE_MIN = 0;
const LANE_MAX = 3;
const CROSSWIND_EDGE_MARGIN = 0.2;

const PUDDLE_CELL_METERS = 80;
const PUDDLE_STRIP_START = 22;
const PUDDLE_STRIP_END = 46;
const PUDDLE_STRIP_LEN = PUDDLE_STRIP_END - PUDDLE_STRIP_START; // 24 m
const PUDDLE_HALF_WIDTH = 0.44;
const PUDDLE_PRESENCE_PERMILLE = 420; // ~42% of cells
const PUDDLE_MAX_DRAG_KMH = 15.0;
const PUDDLE_SPLASH_THRESHOLD = 0.25;
const PUDDLE_SPLASH_MIN_SPEED_KMH = 60.0;

const DEFAULT_SEGMENT_METERS = 1600;
const INV_3_6 = 1 / 3.6;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function finitePositive(value, fallback) {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function stageForWeather(weatherKey) {
  if (weatherKey === 'smog') return 0;
  if (weatherKey === 'sunny' || weatherKey === 'blizzard') return 1;
  if (weatherKey === 'dusk') return 2;
  if (weatherKey === 'night' || weatherKey === 'thunder') return 3;
  return -1;
}

/**
 * Resolves whether differentiated weather physics should be active for a given
 * user policy ('auto' | 'on' | 'off') and game mode ('casual' | 'challenge' | 'express').
 */
export function resolveWeatherPhysicsActive(policy, gameMode) {
  if (policy === 'on') return true;
  if (policy === 'off') return false;
  return gameMode !== 'casual';
}

/**
 * Auto-Atlas weather cycle:
 * smog -> random('sunny' | 'blizzard') -> dusk -> random('night' | 'thunder')
 * repeating every `segmentMeters` (default 1600 m = ROUTE_PERIOD).
 * Zero-GC on hot-path `update()`.
 */
export function createAutoWeatherCycle({ segmentMeters = DEFAULT_SEGMENT_METERS, rng = Math.random } = {}) {
  const span = finitePositive(segmentMeters, DEFAULT_SEGMENT_METERS);
  const nextRand = typeof rng === 'function' ? rng : Math.random;

  let stageIndex = 0;
  let currentKey = 'smog';
  let nextBoundaryS = span;

  // Preallocated result object (mutated in-place, zero GC)
  const result = {
    changed: false,
    weatherKey: 'smog',
    milestoneKm: 0
  };

  function pickWeatherForStage(stage) {
    if (stage === 0) return 'smog';
    if (stage === 1) return nextRand() < 0.5 ? 'sunny' : 'blizzard';
    if (stage === 2) return 'dusk';
    return nextRand() < 0.5 ? 'night' : 'thunder';
  }

  function syncToWeather(weatherKey, currentDistanceS) {
    const mapped = stageForWeather(weatherKey);
    if (mapped >= 0) {
      stageIndex = mapped;
      currentKey = weatherKey;
    }
    const dist = Number.isFinite(currentDistanceS) ? currentDistanceS : 0;
    nextBoundaryS = Math.floor(dist / span) * span + span;
    result.changed = false;
    result.weatherKey = currentKey;
    result.milestoneKm = 0;
  }

  function update(distanceS, enabled) {
    if (!enabled || !Number.isFinite(distanceS) || distanceS < nextBoundaryS) {
      result.changed = false;
      result.weatherKey = currentKey;
      result.milestoneKm = 0;
      return result;
    }

    // Floor math safely handles both single-boundary crossings and large teleports in O(1)
    const steps = Math.floor((distanceS - nextBoundaryS) / span) + 1;
    const boundaryS = nextBoundaryS + (steps - 1) * span;
    nextBoundaryS = boundaryS + span;
    if (nextBoundaryS <= distanceS) {
      nextBoundaryS = Math.floor(distanceS / span) * span + span;
    }

    stageIndex = (stageIndex + (steps % 4)) % 4;
    currentKey = pickWeatherForStage(stageIndex);

    result.changed = true;
    result.weatherKey = currentKey;
    result.milestoneKm = boundaryS / 1000;
    return result;
  }

  function reset(distanceS = 0, startWeather = 'smog') {
    const mapped = stageForWeather(startWeather);
    if (mapped >= 0) {
      stageIndex = mapped;
      currentKey = startWeather;
    } else {
      stageIndex = 0;
      currentKey = 'smog';
    }
    const dist = Number.isFinite(distanceS) ? distanceS : 0;
    nextBoundaryS = Math.floor(dist / span) * span + span;
    result.changed = false;
    result.weatherKey = currentKey;
    result.milestoneKm = 0;
  }

  return { syncToWeather, update, reset };
}

/**
 * Deterministic, pure, zero-GC sparse shallow puddle strip check for thunder weather.
 * Divides the highway into 80 m cells; ~42% of cells contain a single 24 m strip
 * (offset [22, 46] m) occupying at most 1 lane (0..3), guaranteeing >= 3 dry lanes
 * at every station. Returns puddle intensity in [0, 1].
 */
export function sampleStormPuddle(distanceS, laneFloat) {
  if (!Number.isFinite(distanceS) || !Number.isFinite(laneFloat)) return 0;

  const cell = Math.floor(distanceS / PUDDLE_CELL_METERS);
  const offset = distanceS - cell * PUDDLE_CELL_METERS;
  if (offset <= PUDDLE_STRIP_START || offset >= PUDDLE_STRIP_END) return 0;

  // Deterministic 32-bit integer mix (works identically for negative and positive cells)
  let h = (cell | 0) ^ 0x27d4eb2d;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = (h ^ (h >>> 16)) >>> 0;

  if (h % 1000 >= PUDDLE_PRESENCE_PERMILLE) return 0;

  // Independent mix for lane selection so presence and lane index are uncorrelated
  const h2 = Math.imul(h ^ 0x85ebca6b, 0xc2b2ae35) >>> 0;
  const puddleLane = (h2 >>> 24) & 3;

  const latDist = Math.abs(laneFloat - puddleLane);
  if (latDist >= PUDDLE_HALF_WIDTH - 1e-12) return 0;

  const u = (offset - PUDDLE_STRIP_START) / PUDDLE_STRIP_LEN;
  const sinU = Math.sin(Math.PI * u);
  const longBell = sinU * sinU;

  const v = 1 - latDist / PUDDLE_HALF_WIDTH;
  const latBell = v * v * (3 - 2 * v);

  return longBell * latBell;
}

/**
 * Creates the zero-GC Driving Mechanics state machine combining:
 * 1. Slipstream Drafting & Slingshot Overtake
 * 2. 6-Weather Differentiated Physics & Score Modifiers
 */
export function createDrivingMechanics(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const baseLateralOmega = finitePositive(opts.baseLateralOmega, BASE_LATERAL_OMEGA);
  const draftChargeSec = finitePositive(opts.draftChargeSec, DRAFT_BASE_CHARGE_SEC);
  const slingshotDuration = finitePositive(opts.slingshotDuration, SLINGSHOT_DURATION_SEC);
  const thunderChargeDuration = finitePositive(opts.thunderChargeDuration, THUNDER_CHARGE_DURATION_SEC);
  const baseChargeRate = 1 / draftChargeSec;

  // Preallocated output state object (mutated in-place every tick, 100% zero GC)
  const state = {
    // Drafting & Slingshot
    drafting: false,
    draftCharge: 0,
    draftGap: 0,
    draftTargetSerial: 0,
    slingshotTimer: 0,
    slingshotPulse: 0,
    slingshotJustTriggered: false,
    slingshotAwardStack: false,
    slingshotCount: 0,
    // Weather Physics
    weatherPhysicsActive: false,
    lateralOmega: baseLateralOmega,
    crosswindPhase: 'calm',
    crosswindDir: 0,
    crosswindStrength: 0,
    crosswindAccel: 0,
    puddleIntensity: 0,
    puddleDragKmh: 0,
    puddleSplashJustHit: false,
    thunderChargeTimer: 0,
    // Score & Gameplay Modifiers
    passScoreMult: 1.0,
    cruiseScoreMult: 1.0,
    comboGraceBonusSec: 0,
    draftSpeedAssistKmh: 0,
    weatherTag: ''
  };

  let draftLane = 1;
  let prevPuddleIntensity = 0;
  let lastSlingshotSerial = 0;

  function step(input) {
    const dt = Number.isFinite(input?.dt) && input.dt > 0 ? input.dt : 0;
    const time = Number.isFinite(input?.time) ? input.time : 0;
    const distanceS = Number.isFinite(input?.distanceS) ? input.distanceS : 0;
    const lane = Number.isFinite(input?.lane) ? input.lane : 1;
    const targetLane = Number.isFinite(input?.targetLane) ? input.targetLane : Math.round(lane);
    const speedKmh = Number.isFinite(input?.speedKmh) ? Math.max(0, input.speedKmh) : 0;
    const shelter = Number.isFinite(input?.shelter) ? clamp(input.shelter, 0, 1) : 0;
    const ws = input?.weatherState || null;
    const weatherKey = typeof input?.weatherKey === 'string'
      ? input.weatherKey
      : (ws && typeof ws.weatherKey === 'string' ? ws.weatherKey : '');
    const weatherPhysicsActive = resolveWeatherPhysicsActive(
      input?.weatherPhysicsPolicy,
      input?.gameMode
    );
    const cars = input?.cars;
    const lightningFlashed = !!input?.lightningFlashed;

    // Reset per-tick one-shot flags and neutral baseline outputs
    state.slingshotJustTriggered = false;
    state.slingshotAwardStack = false;
    state.puddleSplashJustHit = false;
    state.weatherPhysicsActive = weatherPhysicsActive;
    state.lateralOmega = baseLateralOmega;
    state.crosswindPhase = 'calm';
    state.crosswindDir = 0;
    state.crosswindStrength = 0;
    state.crosswindAccel = 0;
    state.puddleIntensity = 0;
    state.puddleDragKmh = 0;
    state.passScoreMult = 1.0;
    state.cruiseScoreMult = 1.0;
    state.comboGraceBonusSec = 0;
    state.draftSpeedAssistKmh = 0;
    state.weatherTag = '';

    // Advance persistent timers
    if (state.slingshotTimer > 0) {
      state.slingshotTimer = Math.max(0, state.slingshotTimer - dt);
      if (state.slingshotTimer === 0) lastSlingshotSerial = 0;
    }
    if (state.slingshotPulse > 0) {
      state.slingshotPulse = Math.max(0, state.slingshotPulse - dt * SLINGSHOT_PULSE_DECAY_PER_SEC);
    }

    if (weatherPhysicsActive) {
      if (state.thunderChargeTimer > 0) {
        state.thunderChargeTimer = Math.max(0, state.thunderChargeTimer - dt);
      }
      if (weatherKey === 'thunder' && lightningFlashed) {
        state.thunderChargeTimer = thunderChargeDuration;
      }
    } else {
      state.thunderChargeTimer = 0;
    }

    // --- Part 1: Drafting & Slingshot ---
    const pulledOut = state.draftTargetSerial !== 0 && (
      Math.round(targetLane) !== Math.round(draftLane) ||
      Math.abs(lane - draftLane) >= DRAFT_PULLOUT_LANE_DELTA
    );

    if (pulledOut && state.draftCharge >= DRAFT_TRIGGER_MIN_CHARGE) {
      const chargeAtTrigger = state.draftCharge;
      lastSlingshotSerial = state.draftTargetSerial;
      state.slingshotTimer = slingshotDuration;
      state.slingshotPulse = 1.0;
      state.slingshotJustTriggered = true;
      state.slingshotCount += 1;
      state.slingshotAwardStack =
        chargeAtTrigger >= DRAFT_FULL_STACK_CHARGE || (state.slingshotCount % 2 === 0);
      state.draftCharge = 0;
      state.draftTargetSerial = 0;
      state.drafting = false;
      state.draftGap = 0;
      state.draftSpeedAssistKmh = 0;
      draftLane = Math.round(lane);
    } else {
      // Zero-allocation scan for nearest active car ahead in same lane within [6, 24] m
      let nearestCar = null;
      let nearestGap = Infinity;
      let nearestSerial = 0;

      if (cars != null && typeof cars.length === 'number') {
        const len = cars.length;
        for (let i = 0; i < len; i++) {
          const v = cars[i];
          if (!v || !v.active) continue;
          if (!Number.isFinite(v.lane) || !Number.isFinite(v.s)) continue;
          if (Math.abs(v.lane - lane) >= DRAFT_LANE_TOL) continue;

          const halfLen = (v.spec && Number.isFinite(v.spec.length)) ? v.spec.length * 0.5 : 2.25;
          const gap = v.s - halfLen - (distanceS + PLAYER_FRONT_HALF_LEN);
          if (gap < DRAFT_GAP_MIN || gap > (v.spec?.type === 'bus' ? 30 : DRAFT_GAP_MAX)) continue;

          if (gap < nearestGap) {
            nearestGap = gap;
            nearestCar = v;
            nearestSerial = (Number.isFinite(v.serial) && v.serial !== 0) ? v.serial : (i + 1);
          }
        }
      }

      const speedMs = speedKmh * INV_3_6;
      const carSpeedMs = nearestCar && Number.isFinite(nearestCar.v) ? nearestCar.v : 0;
      const abandoningDraftedCar = pulledOut && nearestSerial === state.draftTargetSerial;
      const justSlingshottedCar = state.slingshotTimer > 0 && nearestSerial === lastSlingshotSerial;

      const qualifying =
        nearestCar !== null &&
        !abandoningDraftedCar &&
        !justSlingshottedCar &&
        speedKmh >= DRAFT_MIN_SPEED_KMH &&
        (speedMs - carSpeedMs) > DRAFT_MIN_REL_SPEED_MS;

      if (qualifying) {
        let chargeRate = baseChargeRate;
        if (nearestCar.spec?.type === 'bus') chargeRate *= 1.20;
        if (weatherPhysicsActive && weatherKey === 'night' && shelter < 0.5) {
          chargeRate *= NIGHT_DRAFT_CHARGE_MULT;
        }
        if (state.thunderChargeTimer > 0) {
          chargeRate *= THUNDER_DRAFT_CHARGE_MULT;
        }

        state.drafting = true;
        state.draftGap = nearestGap;
        state.draftTargetSerial = nearestSerial;
        draftLane = nearestCar.lane;
        state.draftCharge = clamp(state.draftCharge + dt * chargeRate, 0, 1);
        state.draftSpeedAssistKmh = DRAFT_SPEED_ASSIST_KMH;
      } else {
        state.drafting = false;
        state.draftGap = 0;
        state.draftSpeedAssistKmh = 0;
        state.draftCharge = Math.max(0, state.draftCharge - dt * DRAFT_DECAY_PER_SEC);
        if (state.draftCharge <= 0) {
          state.draftTargetSerial = 0;
        }
      }
    }

    // --- Part 2: 6-Weather Differentiated Physics (strictly neutral if !weatherPhysicsActive) ---
    if (weatherPhysicsActive) {
      const snowAmt = (ws && Number.isFinite(ws.snow))
        ? ws.snow
        : (weatherKey === 'blizzard' ? 1 : 0);
      const thunderAmt = (ws && Number.isFinite(ws.thunder))
        ? ws.thunder
        : (weatherKey === 'thunder' ? 1 : 0);
      const hazeAmt = (ws && Number.isFinite(ws.hazeBands))
        ? ws.hazeBands
        : (weatherKey === 'smog' ? 1 : 0);

      // 1. Blizzard: tire rut vs snow ridge lateral grip + snow drift bonus
      if (snowAmt > 0.45 && shelter < 0.5) {
        const rutOffset = Math.abs(lane - Math.round(lane));
        if (rutOffset > BLIZZARD_RUT_HALF) {
          state.lateralOmega =
            baseLateralOmega -
            BLIZZARD_RIDGE_DROP * smoothstep(BLIZZARD_RUT_HALF, BLIZZARD_RIDGE_EDGE, rutOffset);
        } else {
          state.lateralOmega = baseLateralOmega;
        }
        state.passScoreMult *= 1.25;
        state.weatherTag = '雪地漂移';
      }

      // 2. Thunder: sparse puddles, 11 s crosswind cycle, lightning charge & gust bonuses
      if (thunderAmt > 0.45 && shelter < 0.5) {
        const puddle = sampleStormPuddle(distanceS, lane);
        state.puddleIntensity = puddle;
        state.puddleDragKmh = puddle * PUDDLE_MAX_DRAG_KMH;
        if (
          prevPuddleIntensity < PUDDLE_SPLASH_THRESHOLD &&
          puddle >= PUDDLE_SPLASH_THRESHOLD &&
          speedKmh >= PUDDLE_SPLASH_MIN_SPEED_KMH
        ) {
          state.puddleSplashJustHit = true;
        }
        prevPuddleIntensity = puddle;

        const cycleIndex = Math.floor(time / CROSSWIND_PERIOD_SEC);
        const cycle = time - cycleIndex * CROSSWIND_PERIOD_SEC;
        const dir = (cycleIndex & 1) === 0 ? 1 : -1;

        if (cycle < CROSSWIND_CALM_END_SEC) {
          state.crosswindPhase = 'calm';
          state.crosswindDir = 0;
          state.crosswindStrength = 0;
          state.crosswindAccel = 0;
        } else if (cycle < CROSSWIND_WARN_END_SEC) {
          state.crosswindPhase = 'warn';
          state.crosswindDir = dir;
          state.crosswindStrength = CROSSWIND_WARN_STRENGTH;
          state.crosswindAccel = 0;
        } else {
          const u = (cycle - CROSSWIND_WARN_END_SEC) / CROSSWIND_GUST_SPAN_SEC;
          const gustStrength = Math.sin(Math.PI * clamp(u, 0, 1));
          const edgeScale = dir < 0
            ? smoothstep(0, CROSSWIND_EDGE_MARGIN, lane - LANE_MIN)
            : smoothstep(0, CROSSWIND_EDGE_MARGIN, LANE_MAX - lane);
          const rawAccel = dir * CROSSWIND_MAX_ACCEL * gustStrength * edgeScale;
          state.crosswindPhase = 'gust';
          state.crosswindDir = dir;
          state.crosswindStrength = gustStrength;
          state.crosswindAccel = rawAccel === 0 ? 0 : rawAccel;
        }

        if (state.thunderChargeTimer > 0) {
          state.passScoreMult *= 1.25;
          state.weatherTag = '雷霆充能';
        } else if (state.crosswindPhase === 'gust') {
          state.passScoreMult *= 1.20;
          state.weatherTag = '逆风穿插';
        }
      } else {
        prevPuddleIntensity = 0;
      }

      // 3. Morning Mist (smog): low-visibility pass bonus
      if (hazeAmt > 0.45 && shelter < 0.5) {
        state.passScoreMult *= 1.30;
        state.weatherTag = '破雾洞察';
      }

      // 4. Sunny: high-visibility cruise bonus
      if (weatherKey === 'sunny') {
        state.cruiseScoreMult = 1.10;
      }

      // 5. Dusk: golden-hour combo grace bonus
      if (weatherKey === 'dusk') {
        state.comboGraceBonusSec = 0.4;
      }

      // 6. Night: wet slipstream +15% draft charge boost (applied in Part 1 above)
    } else {
      prevPuddleIntensity = 0;
    }

    // --- Part 3: Slingshot Pass Score Bonus ---
    if (state.slingshotTimer > 0) {
      state.passScoreMult *= SLINGSHOT_PASS_MULT;
    }

    return state;
  }

  function getState() {
    return state;
  }

  function triggerThunderCharge(duration = thunderChargeDuration) {
    const dur = finitePositive(duration, thunderChargeDuration);
    if (dur > state.thunderChargeTimer) {
      state.thunderChargeTimer = dur;
    }
    return state;
  }

  function reset() {
    state.drafting = false;
    state.draftCharge = 0;
    state.draftGap = 0;
    state.draftTargetSerial = 0;
    state.slingshotTimer = 0;
    state.slingshotPulse = 0;
    state.slingshotJustTriggered = false;
    state.slingshotAwardStack = false;
    state.slingshotCount = 0;

    state.weatherPhysicsActive = false;
    state.lateralOmega = baseLateralOmega;
    state.crosswindPhase = 'calm';
    state.crosswindDir = 0;
    state.crosswindStrength = 0;
    state.crosswindAccel = 0;
    state.puddleIntensity = 0;
    state.puddleDragKmh = 0;
    state.puddleSplashJustHit = false;
    state.thunderChargeTimer = 0;

    state.passScoreMult = 1.0;
    state.cruiseScoreMult = 1.0;
    state.comboGraceBonusSec = 0;
    state.draftSpeedAssistKmh = 0;
    state.weatherTag = '';

    draftLane = 1;
    prevPuddleIntensity = 0;
    lastSlingshotSerial = 0;

    return state;
  }

  return { step, getState, reset, triggerThunderCharge };
}
