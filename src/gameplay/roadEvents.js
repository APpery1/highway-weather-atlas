// Core gameplay logic for Phase V3.3 ("动态特种车流与可交互路况事件"):
// - Part A: Deterministic Outer-Lane Roadwork Zones (sampleRoadworkZone, getRoadworkBlockedMask)
// - Part B: Compact Realistic Ramp Jump & Vault Engine (createJumpController)
// - Part C: Special Traffic Encounter Rules (evaluateSpecialPass)
// Pure ES module, zero external dependencies, 100% zero-GC on all hot paths.

export const ROUTE_PERIOD = 1600;
export const ROADWORK_ZONE_OFFSET = 900;
export const ROADWORK_ZONE_LENGTH = 90;
export const ROADWORK_WARN_LEAD = 180;
export const ROADWORK_ACTIVE_PRE = 40;
export const ROADWORK_ACTIVE_POST = 60;
export const ROADWORK_DEFAULT_MASK_MARGIN = 45;

const DEFAULT_JUMP_DURATION = 1.05;
const DEFAULT_JUMP_PEAK_HEIGHT = 2.25;
const DEFAULT_MIN_LAUNCH_SPEED_KMH = 85;
const DEFAULT_LAUNCH_REF_KMH = 180;
const DEFAULT_RAMP_LENGTH = 7.4;

const JUMP_DURATION_MIN = 0.92;
const JUMP_DURATION_MAX = 1.18;
const JUMP_PEAK_MIN = 1.95;
const JUMP_PEAK_MAX = 2.55;

const RAMP_LANE_TOL = 0.46;
const RAMP_ENTRY_LEAD = 1.4;
const RAMP_EXIT_TRAIL = 0.8;
const AIR_CLEARANCE_MIN_HEIGHT = 0.35;
const DEFAULT_LANDING_GRACE_SEC = 0.55;
export const AIR_STEER_SCALE = 0.68;

const LAUNCH_PITCH_RAD = 0.24;
const VAULT_BUFFER_SIZE = 16;
const VAULT_BUFFER_MASK = VAULT_BUFFER_SIZE - 1;

const PATROL_MIN_SPEED_KMH = 145;
const PATROL_MIN_REL_SPEED_KMH = 45;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function finitePositive(value, fallback) {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

// Preallocated scratch object for sampleRoadworkZone when caller omits `out` (zero GC).
const _roadworkScratch = {
  active: false,
  cycleIndex: 0,
  lane: -1,
  startS: 0,
  endS: 0,
  warnStartS: 0,
  distanceAhead: 0,
  inZone: false,
  inWarning: false
};

// Preallocated frozen special pass descriptors (zero GC, immutable).
const SPECIAL_PASS_PATROL = Object.freeze({
  kind: 'patrolFlash',
  label: '极速抓拍',
  scoreMult: 1.60,
  triggerShutter: true
});

const SPECIAL_PASS_BUS = Object.freeze({
  kind: 'titanPass',
  label: '巨兽擦肩',
  scoreMult: 1.45,
  triggerShutter: false
});

const SPECIAL_PASS_RAMP = Object.freeze({
  kind: 'rampPass',
  label: '跳台掠过',
  scoreMult: 1.15,
  triggerShutter: false
});

/**
 * Samples the deterministic outer-lane roadwork zone for a given route distance `distanceS`.
 * - Cycle 0 (distanceS < 1600 m) and negative stations are always inactive so opening frames stay clear.
 * - From cycle 1 onward, places one 90 m zone at [cycleIndex * 1600 + 900, +990], strictly inside
 *   the open viaduct sightline section (outside BRIDGE/TUNNEL/RAMP/BARRIER).
 * - Occupies strictly one outer lane alternating by cycle parity: even -> lane 0, odd -> lane 3.
 * - Mutates and returns `out` (or an internal scratch object if omitted) with zero heap allocations.
 */
export function sampleRoadworkZone(distanceS, out = _roadworkScratch) {
  const target = out && typeof out === 'object' ? out : _roadworkScratch;

  if (!Number.isFinite(distanceS)) {
    target.active = false;
    target.cycleIndex = 0;
    target.lane = -1;
    target.startS = 0;
    target.endS = 0;
    target.warnStartS = 0;
    target.distanceAhead = 0;
    target.inZone = false;
    target.inWarning = false;
    return target;
  }

  const cycleIndex = Math.floor(distanceS / ROUTE_PERIOD);
  if (cycleIndex < 1) {
    target.active = false;
    target.cycleIndex = cycleIndex;
    target.lane = -1;
    target.startS = 0;
    target.endS = 0;
    target.warnStartS = 0;
    target.distanceAhead = 0;
    target.inZone = false;
    target.inWarning = false;
    return target;
  }

  const lane = (cycleIndex & 1) === 0 ? 0 : 3;
  const startS = cycleIndex * ROUTE_PERIOD + ROADWORK_ZONE_OFFSET;
  const endS = startS + ROADWORK_ZONE_LENGTH;
  const warnStartS = startS - ROADWORK_WARN_LEAD;

  target.active = distanceS >= warnStartS - ROADWORK_ACTIVE_PRE && distanceS <= endS + ROADWORK_ACTIVE_POST;
  target.cycleIndex = cycleIndex;
  target.lane = lane;
  target.startS = startS;
  target.endS = endS;
  target.warnStartS = warnStartS;
  target.distanceAhead = distanceS < startS ? startS - distanceS : 0;
  target.inZone = distanceS >= startS && distanceS <= endS;
  target.inWarning = distanceS >= warnStartS && distanceS < startS;
  return target;
}

/**
 * Returns the outer-lane bitmask (`1 << lane`) blocked by any active roadwork zone
 * (cycleIndex >= 1) within `[startS - margin, endS + margin]` of station `s`, or `0`.
 * Never blocks middle lanes 1 or 2. Pure, O(1), zero GC.
 */
export function getRoadworkBlockedMask(s, margin = ROADWORK_DEFAULT_MASK_MARGIN) {
  if (!Number.isFinite(s)) return 0;
  const pad = Number.isFinite(margin) ? (margin > 0 ? margin : 0) : ROADWORK_DEFAULT_MASK_MARGIN;

  const cMin = Math.max(
    1,
    Math.ceil((s - pad - (ROADWORK_ZONE_OFFSET + ROADWORK_ZONE_LENGTH)) / ROUTE_PERIOD) - 1
  );
  const cMax = Math.floor((s + pad - ROADWORK_ZONE_OFFSET) / ROUTE_PERIOD) + 1;
  if (cMax < 1) return 0;

  let mask = 0;
  const end = cMax < cMin + 3 ? cMax : cMin + 3;
  for (let c = cMin; c <= end; c++) {
    const startS = c * ROUTE_PERIOD + ROADWORK_ZONE_OFFSET;
    const endS = startS + ROADWORK_ZONE_LENGTH;
    if (s >= startS - pad && s <= endS + pad) {
      mask |= 1 << ((c & 1) === 0 ? 0 : 3);
      if (mask === 9) break;
    }
  }
  return mask;
}

/**
 * Compact Realistic ("写实紧凑型") Ramp Jump & Vault physics controller.
 * - Default duration ~1.05 s, peak height ~2.25 m (both softly scaled with launch speed).
 * - Parabolic trajectory `4 * peak * p * (1 - p)` with realistic pitch (+0.24 rad launch -> 0 apex -> -0.09 rad touchdown).
 * - Zero-GC per-tick state & deduplicated vaulted-car ring buffer (`Int32Array(16)`).
 */
export function createJumpController(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const baseDuration = finitePositive(opts.duration, DEFAULT_JUMP_DURATION);
  const basePeakHeight = finitePositive(opts.peakHeight, DEFAULT_JUMP_PEAK_HEIGHT);
  const minLaunchSpeed = Number.isFinite(opts.minLaunchSpeedKmh) && opts.minLaunchSpeedKmh >= 0
    ? opts.minLaunchSpeedKmh
    : DEFAULT_MIN_LAUNCH_SPEED_KMH;
  const landingGraceSec = Number.isFinite(opts.landingGraceSec) && opts.landingGraceSec >= 0
    ? opts.landingGraceSec
    : DEFAULT_LANDING_GRACE_SEC;

  const durationScale = baseDuration / DEFAULT_JUMP_DURATION;
  const peakScale = basePeakHeight / DEFAULT_JUMP_PEAK_HEIGHT;

  // Preallocated state object mutated in-place (zero GC).
  const state = {
    airborne: false,
    progress: 0,
    height: 0,
    pitch: 0,
    landingGrace: 0,
    jumpCount: 0,
    vaultedCars: 0,
    justLaunched: false,
    justLanded: false,
    lastLandedVaults: 0,
    launchRampSerial: 0
  };

  // Preallocated ring buffer for deduplicating vaulted car serials during a single jump.
  const vaultedSerials = new Int32Array(VAULT_BUFFER_SIZE);
  let vaultedCount = 0;
  let elapsed = 0;
  let currentDuration = baseDuration;
  let currentPeakHeight = basePeakHeight;

  function clearVaultBuffer() {
    vaultedSerials.fill(0);
    vaultedCount = 0;
  }

  function canLaunchFromRamp(car, distanceS, prevS, lane, speedKmh) {
    if (state.airborne) return false;
    if (!car || !car.active || !car.spec || car.spec.type !== 'ramp') return false;
    if (
      !Number.isFinite(distanceS) ||
      !Number.isFinite(prevS) ||
      !Number.isFinite(lane) ||
      !Number.isFinite(speedKmh) ||
      !Number.isFinite(car.s) ||
      !Number.isFinite(car.lane)
    ) {
      return false;
    }
    if (speedKmh < minLaunchSpeed) return false;
    if (Math.abs(lane - car.lane) > RAMP_LANE_TOL) return false;

    const length = Number.isFinite(car.spec.length) && car.spec.length > 0
      ? car.spec.length
      : DEFAULT_RAMP_LENGTH;
    const halfLen = length * 0.5;
    const rearS = car.s - halfLen;
    const frontS = car.s + halfLen;

    if (rearS > distanceS + RAMP_ENTRY_LEAD) return false;
    if (frontS < distanceS - RAMP_EXIT_TRAIL) return false;
    if (prevS > frontS) return false;

    return true;
  }

  function launch(rampSerial, speedKmh = DEFAULT_LAUNCH_REF_KMH) {
    const spd = Number.isFinite(speedKmh) ? speedKmh : DEFAULT_LAUNCH_REF_KMH;
    const rawDuration = clamp(0.95 + (spd - 100) * 0.0012, JUMP_DURATION_MIN, JUMP_DURATION_MAX);
    const rawPeak = clamp(
      DEFAULT_JUMP_PEAK_HEIGHT + (spd - DEFAULT_LAUNCH_REF_KMH) * 0.0018,
      JUMP_PEAK_MIN,
      JUMP_PEAK_MAX
    );

    currentDuration = rawDuration * durationScale;
    currentPeakHeight = rawPeak * peakScale;
    elapsed = 0;
    clearVaultBuffer();

    state.airborne = true;
    state.progress = 0;
    state.height = 0;
    state.pitch = LAUNCH_PITCH_RAD;
    state.landingGrace = 0;
    state.jumpCount += 1;
    state.vaultedCars = 0;
    state.justLaunched = true;
    state.justLanded = false;
    state.launchRampSerial = Number.isFinite(rampSerial) ? (rampSerial | 0) : 0;

    return state;
  }

  function step(dt) {
    state.justLaunched = false;
    state.justLanded = false;

    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (safeDt <= 0) return state;

    if (!state.airborne) {
      if (state.landingGrace > 0) {
        state.landingGrace = state.landingGrace > safeDt ? state.landingGrace - safeDt : 0;
      }
      return state;
    }

    elapsed += safeDt;
    if (elapsed >= currentDuration) {
      state.airborne = false;
      state.progress = 0;
      state.height = 0;
      state.pitch = 0;
      state.landingGrace = landingGraceSec;
      state.justLanded = true;
      state.lastLandedVaults = state.vaultedCars;
      state.vaultedCars = 0;
      state.launchRampSerial = 0;
      elapsed = 0;
      return state;
    }

    const p = elapsed / currentDuration;
    state.progress = p;
    state.height = 4 * currentPeakHeight * p * (1 - p);
    // Smooth quadratic pitch: +0.24 rad at p=0, 0.0 rad at apex p=0.5, -0.09 rad at touchdown p=1.
    state.pitch = 0.30 * p * p - 0.63 * p + LAUNCH_PITCH_RAD;
    return state;
  }

  function clearsVehicle(car) {
    if (!car) return false;
    // Brief post-landing safety cushion prevents zero-reaction crashes under touchdown.
    if (state.landingGrace > 0) return true;
    if (!state.airborne) return false;
    if (state.launchRampSerial !== 0 && car.serial === state.launchRampSerial) return true;
    // Any airborne launch clears road vehicles cleanly so a ramp is never a death trap.
    return state.height >= AIR_CLEARANCE_MIN_HEIGHT;
  }

  function recordVault(carSerial) {
    if (!state.airborne || !Number.isFinite(carSerial)) return false;
    const serial = carSerial | 0;
    if (serial === 0) return false;
    if (state.launchRampSerial !== 0 && serial === state.launchRampSerial) return false;

    const len = vaultedCount < VAULT_BUFFER_SIZE ? vaultedCount : VAULT_BUFFER_SIZE;
    for (let i = 0; i < len; i++) {
      if (vaultedSerials[i] === serial) return false;
    }

    vaultedSerials[vaultedCount & VAULT_BUFFER_MASK] = serial;
    vaultedCount += 1;
    state.vaultedCars += 1;
    return true;
  }

  function getState() {
    return state;
  }

  function reset() {
    clearVaultBuffer();
    elapsed = 0;
    currentDuration = baseDuration;
    currentPeakHeight = basePeakHeight;

    state.airborne = false;
    state.progress = 0;
    state.height = 0;
    state.pitch = 0;
    state.landingGrace = 0;
    state.jumpCount = 0;
    state.vaultedCars = 0;
    state.justLaunched = false;
    state.justLanded = false;
    state.lastLandedVaults = 0;
    state.launchRampSerial = 0;
    return state;
  }

  return {
    canLaunchFromRamp,
    launch,
    step,
    clearsVehicle,
    recordVault,
    getState,
    reset
  };
}

/**
 * Classifies a special traffic near-miss / overtake encounter.
 * Pure, zero-GC (returns frozen preallocated descriptors or `null`).
 */
export function evaluateSpecialPass(carType, relSpeedKmh, speedKmh) {
  if (carType === 'patrol') {
    const spd = Number.isFinite(speedKmh) ? speedKmh : 0;
    const rel = Number.isFinite(relSpeedKmh) ? relSpeedKmh : 0;
    return spd >= PATROL_MIN_SPEED_KMH || rel >= PATROL_MIN_REL_SPEED_KMH
      ? SPECIAL_PASS_PATROL
      : null;
  }
  if (carType === 'bus') return SPECIAL_PASS_BUS;
  if (carType === 'ramp') return SPECIAL_PASS_RAMP;
  return null;
}
