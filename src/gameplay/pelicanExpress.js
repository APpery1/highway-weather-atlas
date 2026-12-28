// Core gameplay logic for Phase V3.4: Pelican Express checkpoint delivery mode.
// Pure ES module, zero external dependencies, 100% zero-GC on per-tick hot paths.
// Strictly respects `readOnly` (never touches `localStorage` when `readOnly === true`).

export const EXPRESS_ORDERS = Object.freeze([
  '滚烫生煎包',
  '冰镇手打柠檬茶',
  '加急演出黑胶',
  '现烤葱油饼',
  '热腾腾小笼包',
  '限量潮玩盲盒',
  '深夜糖水炖蛋',
  '刚出炉葡式蛋挞'
]);

const STORAGE_KEY = 'highway-atlas-express-best-v1';
const DEFAULT_SEGMENT_METERS = 1600;
const INITIAL_TIME_SEC = 45;
const MAX_TIME_SEC = 65;
const INITIAL_INTEGRITY = 100;
const CRASH_INTEGRITY_LOSS = 25;
const DELIVERY_INTEGRITY_RESTORE = 15;
const MAX_COMBO_TIP_STACK = 15;

const INACTIVE_CRASH_RESULT = Object.freeze({
  survived: false,
  finished: true
});

function finitePositive(value, fallback) {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function sanitizeBestCount(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

/**
 * Creates a Pelican Express checkpoint-delivery state machine.
 * Mutates a single preallocated `state` object in-place on every `step()` call (zero GC).
 */
export function createPelicanExpress({ segmentMeters = DEFAULT_SEGMENT_METERS, readOnly = false } = {}) {
  const segMeters = finitePositive(segmentMeters, DEFAULT_SEGMENT_METERS);
  const isReadOnly = Boolean(readOnly);

  function loadBestFromStorage() {
    if (isReadOnly) return { bestTips: 0, bestDeliveries: 0 };
    try {
      const storage = globalThis.localStorage;
      if (!storage || typeof storage.getItem !== 'function') {
        return { bestTips: 0, bestDeliveries: 0 };
      }
      const raw = storage.getItem(STORAGE_KEY);
      if (!raw) return { bestTips: 0, bestDeliveries: 0 };
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { bestTips: 0, bestDeliveries: 0 };
      }
      return {
        bestTips: sanitizeBestCount(parsed.bestTips),
        bestDeliveries: sanitizeBestCount(parsed.bestDeliveries)
      };
    } catch {
      return { bestTips: 0, bestDeliveries: 0 };
    }
  }

  const initialBest = loadBestFromStorage();

  // Preallocated state object mutated in-place (zero GC on per-tick hot paths).
  const state = {
    active: false,
    timeLeft: INITIAL_TIME_SEC,
    integrity: INITIAL_INTEGRITY,
    deliveries: 0,
    fiveStarCount: 0,
    fiveStarRate: 0,
    tips: 0,
    bestTips: initialBest.bestTips,
    bestDeliveries: initialBest.bestDeliveries,
    isNewBest: false,
    nextCheckpointS: segMeters,
    distanceToGate: segMeters,
    orderName: EXPRESS_ORDERS[0],
    lastStars: 0,
    lastTipBonus: 0,
    lastTimeBonus: 0,
    justDelivered: false,
    finished: false,
    finishReason: ''
  };

  let orderOffset = 0;

  function saveBest() {
    let improved = false;
    if (state.tips > state.bestTips) {
      state.bestTips = state.tips;
      improved = true;
    }
    if (state.deliveries > state.bestDeliveries) {
      state.bestDeliveries = state.deliveries;
      improved = true;
    }
    if (improved) {
      state.isNewBest = true;
    }

    if (isReadOnly || !improved) return;

    try {
      const storage = globalThis.localStorage;
      if (!storage || typeof storage.setItem !== 'function') return;
      const disk = loadBestFromStorage();
      const mergedTips = state.bestTips > disk.bestTips ? state.bestTips : disk.bestTips;
      const mergedDeliveries = state.bestDeliveries > disk.bestDeliveries
        ? state.bestDeliveries
        : disk.bestDeliveries;
      state.bestTips = mergedTips;
      state.bestDeliveries = mergedDeliveries;
      if (mergedTips > disk.bestTips || mergedDeliveries > disk.bestDeliveries) {
        storage.setItem(
          STORAGE_KEY,
          JSON.stringify({ bestTips: mergedTips, bestDeliveries: mergedDeliveries })
        );
      }
    } catch {
      // Private storage or quota full: keep in-memory personal best.
    }
  }

  function start(initialOrderIndex = 0) {
    const rawIdx = Number.isFinite(initialOrderIndex) ? Math.floor(initialOrderIndex) : 0;
    const len = EXPRESS_ORDERS.length;
    orderOffset = ((rawIdx % len) + len) % len;

    state.active = true;
    state.timeLeft = INITIAL_TIME_SEC;
    state.integrity = INITIAL_INTEGRITY;
    state.deliveries = 0;
    state.fiveStarCount = 0;
    state.fiveStarRate = 0;
    state.tips = 0;
    state.isNewBest = false;
    state.nextCheckpointS = segMeters;
    state.distanceToGate = segMeters;
    state.orderName = EXPRESS_ORDERS[orderOffset];
    state.lastStars = 0;
    state.lastTipBonus = 0;
    state.lastTimeBonus = 0;
    state.justDelivered = false;
    state.finished = false;
    state.finishReason = '';
    return state;
  }

  function step(dt, runDistanceS, speedKmh, combo) {
    state.justDelivered = false;
    if (!state.active || state.finished) return state;

    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    const safeDist = Number.isFinite(runDistanceS) ? runDistanceS : 0;
    const safeSpeed = Number.isFinite(speedKmh) ? speedKmh : 0;
    const safeCombo = Number.isFinite(combo) && combo > 0 ? Math.floor(combo) : 0;

    state.timeLeft = state.timeLeft > safeDt ? state.timeLeft - safeDt : 0;
    const distRem = state.nextCheckpointS - safeDist;
    state.distanceToGate = distRem > 0 ? distRem : 0;

    const orderCount = EXPRESS_ORDERS.length;
    while (safeDist >= state.nextCheckpointS) {
      state.deliveries += 1;
      const stars = state.integrity >= 95 ? 5 : state.integrity >= 70 ? 4 : 3;
      if (stars === 5) {
        state.fiveStarCount += 1;
      }
      state.fiveStarRate = Math.round((state.fiveStarCount / state.deliveries) * 100);

      const rawTimeBonus = 20 - Math.floor((state.deliveries - 1) / 2);
      const timeBonus = rawTimeBonus > 14 ? rawTimeBonus : 14;
      const nextTime = state.timeLeft + timeBonus;
      state.timeLeft = nextTime < MAX_TIME_SEC ? nextTime : MAX_TIME_SEC;

      const tipBase = stars === 5 ? 500 : stars === 4 ? 300 : 150;
      const overSpeed = safeSpeed > 90 ? safeSpeed - 90 : 0;
      const speedTip = Math.round(overSpeed * 1.5);
      const cappedCombo = safeCombo < MAX_COMBO_TIP_STACK ? safeCombo : MAX_COMBO_TIP_STACK;
      const comboTip = cappedCombo * 30;
      const tipBonus = tipBase + speedTip + comboTip;

      state.tips += tipBonus;
      state.lastStars = stars;
      state.lastTipBonus = tipBonus;
      state.lastTimeBonus = timeBonus;
      state.justDelivered = true;

      const restoredIntegrity = state.integrity + DELIVERY_INTEGRITY_RESTORE;
      state.integrity = restoredIntegrity < INITIAL_INTEGRITY ? restoredIntegrity : INITIAL_INTEGRITY;

      state.nextCheckpointS += segMeters;
      const nextRem = state.nextCheckpointS - safeDist;
      state.distanceToGate = nextRem > 0 ? nextRem : 0;
      state.orderName = EXPRESS_ORDERS[(orderOffset + state.deliveries) % orderCount];
    }

    if (!state.justDelivered && state.timeLeft <= 0) {
      state.finished = true;
      state.finishReason = 'timeout';
      saveBest();
    }

    return state;
  }

  function onCrash() {
    if (!state.active || state.finished) {
      return INACTIVE_CRASH_RESULT;
    }

    const nextIntegrity = state.integrity - CRASH_INTEGRITY_LOSS;
    state.integrity = nextIntegrity > 0 ? nextIntegrity : 0;

    if (state.integrity <= 0) {
      state.finished = true;
      state.finishReason = 'damaged';
      saveBest();
      return { survived: false, finished: true, integrity: 0 };
    }

    return { survived: true, finished: false, integrity: state.integrity };
  }

  function addBonusTip(amount) {
    if (!state.active || state.finished) return 0;
    if (!Number.isFinite(amount) || amount <= 0) return 0;
    const bonus = Math.round(amount);
    if (bonus <= 0) return 0;
    state.tips += bonus;
    return bonus;
  }

  function getState() {
    return state;
  }

  function stop() {
    state.active = false;
    return state;
  }

  return {
    start,
    step,
    onCrash,
    addBonusTip,
    getState,
    stop
  };
}
