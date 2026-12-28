import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXPRESS_ORDERS,
  createPelicanExpress
} from '../src/gameplay/pelicanExpress.js';

const DT = 1 / 60;
const STORAGE_KEY = 'highway-atlas-express-best-v1';

const EXPECTED_STATE_KEYS = [
  'active',
  'timeLeft',
  'integrity',
  'deliveries',
  'fiveStarCount',
  'fiveStarRate',
  'tips',
  'bestTips',
  'bestDeliveries',
  'isNewBest',
  'nextCheckpointS',
  'distanceToGate',
  'orderName',
  'lastStars',
  'lastTipBonus',
  'lastTimeBonus',
  'justDelivered',
  'finished',
  'finishReason'
];

function installMockStorage(t, initial = {}) {
  const store = new Map(Object.entries(initial));
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let reads = 0;
  let writes = 0;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem(key) {
        reads += 1;
        return store.has(key) ? store.get(key) : null;
      },
      setItem(key, value) {
        writes += 1;
        store.set(key, String(value));
      },
      removeItem(key) {
        store.delete(key);
      }
    }
  });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'localStorage', old);
    else delete globalThis.localStorage;
  });
  return {
    store,
    get reads() { return reads; },
    get writes() { return writes; }
  };
}

test('1. EXPRESS_ORDERS & initial 45s / 100% state with zero-GC preallocated state reuse', () => {
  assert.equal(Object.isFrozen(EXPRESS_ORDERS), true);
  assert.deepEqual(EXPRESS_ORDERS, [
    '滚烫生煎包',
    '冰镇手打柠檬茶',
    '加急演出黑胶',
    '现烤葱油饼',
    '热腾腾小笼包',
    '限量潮玩盲盒',
    '深夜糖水炖蛋',
    '刚出炉葡式蛋挞'
  ]);

  const express = createPelicanExpress({ readOnly: true });
  const stateRef = express.getState();
  assert.deepEqual(Object.keys(stateRef), EXPECTED_STATE_KEYS);
  assert.equal(stateRef.active, false);
  assert.equal(stateRef.timeLeft, 45);
  assert.equal(stateRef.integrity, 100);
  assert.equal(stateRef.deliveries, 0);
  assert.equal(stateRef.nextCheckpointS, 1600);
  assert.equal(stateRef.distanceToGate, 1600);
  assert.equal(stateRef.orderName, '滚烫生煎包');
  assert.equal(stateRef.finished, false);
  assert.equal(stateRef.finishReason, '');

  // Inactive step is a zero-GC no-op
  const idleOut = express.step(1.0, 500, 150, 5);
  assert.equal(idleOut, stateRef);
  assert.equal(stateRef.timeLeft, 45);
  assert.equal(stateRef.deliveries, 0);

  // start() resets and mutates state in-place
  const started = express.start(0);
  assert.equal(started, stateRef);
  assert.equal(stateRef.active, true);
  assert.equal(stateRef.timeLeft, 45);
  assert.equal(stateRef.integrity, 100);
  assert.equal(stateRef.deliveries, 0);
  assert.equal(stateRef.fiveStarCount, 0);
  assert.equal(stateRef.fiveStarRate, 0);
  assert.equal(stateRef.tips, 0);
  assert.equal(stateRef.nextCheckpointS, 1600);
  assert.equal(stateRef.distanceToGate, 1600);
  assert.equal(stateRef.orderName, EXPRESS_ORDERS[0]);
  assert.equal(stateRef.finished, false);
  assert.equal(stateRef.finishReason, '');

  // Regular tick updates timer and distanceToGate without allocating a new state object
  const ticked = express.step(0.5, 400, 150, 3);
  assert.equal(ticked, stateRef);
  assert.equal(stateRef.timeLeft, 44.5);
  assert.equal(stateRef.distanceToGate, 1200);
  assert.equal(stateRef.justDelivered, false);

  // addBonusTip adds integer tips while active, and stop() halts progression
  assert.equal(express.addBonusTip(45), 45);
  assert.equal(stateRef.tips, 45);
  assert.equal(express.addBonusTip(-10), 0);
  assert.equal(express.addBonusTip(NaN), 0);
  express.stop();
  assert.equal(stateRef.active, false);
  assert.equal(express.addBonusTip(100), 0);
  express.step(5, 2000, 200, 10);
  assert.equal(stateRef.deliveries, 0);
  assert.equal(stateRef.timeLeft, 44.5);
});

test('2. Checkpoint delivery: +20s down to +14s floor, 5/4/3-star integrity brackets, tip math, +15% integrity cap & order cycling', () => {
  const express = createPelicanExpress({ segmentMeters: 1600, readOnly: true });
  const st = express.start(0);

  // Delivery #1 at 100% integrity (5-star), speed 150 km/h, combo 4, after 15s (timeLeft -> 30 + 20 = 50)
  // tipBase = 500, speedTip = round((150 - 90) * 1.5) = 90, comboTip = 4 * 30 = 120 => 710
  express.step(15, 1600, 150, 4);
  assert.equal(st.justDelivered, true);
  assert.equal(st.deliveries, 1);
  assert.equal(st.lastStars, 5);
  assert.equal(st.fiveStarCount, 1);
  assert.equal(st.fiveStarRate, 100);
  assert.equal(st.lastTimeBonus, 20);
  assert.equal(st.timeLeft, 50);
  assert.equal(st.lastTipBonus, 710);
  assert.equal(st.tips, 710);
  assert.equal(st.integrity, 100, 'integrity restoration must cap at 100%');
  assert.equal(st.nextCheckpointS, 3200);
  assert.equal(st.distanceToGate, 1600);
  assert.equal(st.orderName, EXPRESS_ORDERS[1]);

  // Next tick clears justDelivered
  express.step(DT, 1620, 150, 4);
  assert.equal(st.justDelivered, false);

  // Delivery #2: test timeLeft 65s cap, 1 crash -> 75% integrity (4-star bracket 70..94),
  // speed < 90 (0 speedTip), combo 20 (capped at 15 * 30 = 450)
  express.onCrash(); // 100 -> 75
  assert.equal(st.integrity, 75);
  // timeLeft is ~49.98 + 20 = 69.98 -> capped at 65
  express.step(0, 3200, 80, 20);
  assert.equal(st.justDelivered, true);
  assert.equal(st.deliveries, 2);
  assert.equal(st.lastStars, 4);
  assert.equal(st.fiveStarCount, 1);
  assert.equal(st.fiveStarRate, 50);
  assert.equal(st.lastTimeBonus, 20);
  assert.equal(st.timeLeft, 65, 'timeLeft must cap at 65s');
  // tipBase = 300, speedTip = 0, comboTip = 15 * 30 = 450 => 750
  assert.equal(st.lastTipBonus, 750);
  assert.equal(st.tips, 710 + 750);
  assert.equal(st.integrity, 90, '75% + 15% restoration must equal 90%');
  assert.equal(st.orderName, EXPRESS_ORDERS[2]);

  // Delivery #3: 2 crashes from 90% -> 40% (3-star bracket < 70), timeBonus drops to 19s
  express.onCrash(); // 90 -> 65
  express.onCrash(); // 65 -> 40
  assert.equal(st.integrity, 40);
  express.step(20, 4800, 100, 0);
  // tipBase = 150, speedTip = round(10 * 1.5) = 15, comboTip = 0 => 165
  assert.equal(st.deliveries, 3);
  assert.equal(st.lastStars, 3);
  assert.equal(st.fiveStarCount, 1);
  assert.equal(st.fiveStarRate, 33);
  assert.equal(st.lastTimeBonus, 19);
  assert.equal(st.timeLeft, 64); // 65 - 20 + 19 = 64
  assert.equal(st.lastTipBonus, 165);
  assert.equal(st.integrity, 55, '40% + 15% restoration must equal 55%');
  assert.equal(st.orderName, EXPRESS_ORDERS[3]);

  // Verify exact boundary integrity values (70 -> 4 stars, 85 -> 4 stars, 100 -> 5 stars)
  // Delivery #4: at 55% (<70 -> 3 stars, restores to 70%)
  express.step(10, 6400, 90, 0);
  assert.equal(st.lastStars, 3);
  assert.equal(st.integrity, 70);
  assert.equal(st.lastTimeBonus, 19);

  // Delivery #5: at 70% (exact 4-star boundary -> 4 stars, restores to 85%)
  express.step(10, 8000, 90, 0);
  assert.equal(st.lastStars, 4);
  assert.equal(st.integrity, 85);
  assert.equal(st.lastTimeBonus, 18);

  // Delivery #6: at 85% (4 stars, restores to 100%)
  express.step(10, 9600, 90, 0);
  assert.equal(st.lastStars, 4);
  assert.equal(st.integrity, 100);
  assert.equal(st.lastTimeBonus, 18);

  // Delivery #7..#15: verify exact time bonus schedule 17, 17, 16, 16, 15, 15, 14, 14, 14 (floor)
  // and full wrap-around of all 8 EXPRESS_ORDERS
  const expectedTimeBonuses = [17, 17, 16, 16, 15, 15, 14, 14, 14];
  for (let i = 0; i < expectedTimeBonuses.length; i++) {
    const delNum = 7 + i;
    express.step(10, delNum * 1600, 90, 0);
    assert.equal(st.deliveries, delNum);
    assert.equal(st.lastStars, 5);
    assert.equal(st.lastTimeBonus, expectedTimeBonuses[i], `delivery #${delNum} time bonus`);
    assert.equal(st.orderName, EXPRESS_ORDERS[delNum % EXPRESS_ORDERS.length]);
  }

  // Test exact 95% 5-star boundary & multi-gate teleport in a single step
  express.start(3);
  assert.equal(st.orderName, EXPRESS_ORDERS[3]);
  // Crash once (75), deliver (90), crash once (65), deliver (80), deliver (95)
  express.onCrash(); // 75
  express.step(5, 1600, 90, 0); // del 1 -> 90
  express.onCrash(); // 65
  express.step(5, 3200, 90, 0); // del 2 -> 80
  express.step(5, 4800, 90, 0); // del 3 -> 95
  assert.equal(st.integrity, 95);
  express.step(5, 6400, 90, 0); // del 4 at exact 95% -> 5 stars!
  assert.equal(st.lastStars, 5);
  assert.equal(st.integrity, 100);
  assert.equal(st.orderName, EXPRESS_ORDERS[(3 + 4) % EXPRESS_ORDERS.length]);

  // Debug teleport crossing 2 gates at once (6400 -> 9700 crosses 8000 and 9600)
  express.step(1, 9700, 90, 0);
  assert.equal(st.deliveries, 6);
  assert.equal(st.justDelivered, true);
  assert.equal(st.nextCheckpointS, 11200);
  assert.equal(st.distanceToGate, 1500);
});

test('3. Crash survival (-25% x 3 survives, 4th crash finishes damaged) & timeout finish', t => {
  const mock = installMockStorage(t);
  const express = createPelicanExpress({ readOnly: false });
  const st = express.start();

  // Deliver once first so tips & deliveries > 0 before damaging out
  express.step(10, 1600, 150, 2); // 500 + 90 + 60 = 650 tips, 1 delivery
  assert.equal(st.tips, 650);
  assert.equal(st.deliveries, 1);

  const c1 = express.onCrash();
  assert.deepEqual(c1, { survived: true, finished: false, integrity: 75 });
  assert.equal(st.finished, false);

  const c2 = express.onCrash();
  assert.deepEqual(c2, { survived: true, finished: false, integrity: 50 });
  assert.equal(st.finished, false);

  const c3 = express.onCrash();
  assert.deepEqual(c3, { survived: true, finished: false, integrity: 25 });
  assert.equal(st.finished, false);

  const c4 = express.onCrash();
  assert.deepEqual(c4, { survived: false, finished: true, integrity: 0 });
  assert.equal(st.integrity, 0);
  assert.equal(st.finished, true);
  assert.equal(st.finishReason, 'damaged');
  assert.equal(st.bestTips, 650);
  assert.equal(st.bestDeliveries, 1);
  assert.equal(st.isNewBest, true);

  // Subsequent crash while already finished returns inactive guard result
  const c5 = express.onCrash();
  assert.deepEqual(c5, { survived: false, finished: true });

  // Verify persisted to localStorage
  assert.deepEqual(JSON.parse(mock.store.get(STORAGE_KEY)), {
    bestTips: 650,
    bestDeliveries: 1
  });

  // Second run: timeout finish with higher score updates PB
  express.start();
  assert.equal(st.isNewBest, false);
  assert.equal(st.bestTips, 650);
  express.step(10, 1600, 190, 5); // del 1: 500 + 150 + 150 = 800, timeLeft = 35 + 20 = 55
  express.step(10, 3200, 190, 5); // del 2: +800 = 1600, timeLeft = min(65, 45 + 20) = 65
  // Run out the clock without reaching 4800m
  express.step(64.5, 4700, 120, 0);
  assert.equal(st.finished, false);
  assert.equal(st.timeLeft, 0.5);
  express.step(0.6, 4750, 120, 0);
  assert.equal(st.timeLeft, 0);
  assert.equal(st.finished, true);
  assert.equal(st.finishReason, 'timeout');
  assert.equal(st.bestTips, 1600);
  assert.equal(st.bestDeliveries, 2);
  assert.equal(st.isNewBest, true);
  assert.deepEqual(JSON.parse(mock.store.get(STORAGE_KEY)), {
    bestTips: 1600,
    bestDeliveries: 2
  });

  // Fresh instance reloads PB from storage; lower run does not overwrite PB
  const writesBefore = mock.writes;
  const reloaded = createPelicanExpress({ readOnly: false });
  assert.equal(reloaded.getState().bestTips, 1600);
  assert.equal(reloaded.getState().bestDeliveries, 2);
  reloaded.start();
  reloaded.step(50, 500, 90, 0);
  assert.equal(reloaded.getState().finished, true);
  assert.equal(reloaded.getState().finishReason, 'timeout');
  assert.equal(reloaded.getState().isNewBest, false);
  assert.equal(reloaded.getState().bestTips, 1600);
  assert.equal(mock.writes, writesBefore, 'non-PB run must not rewrite storage');

  // Photo-finish: crossing checkpoint on the exact tick timeLeft hits 0 survives!
  reloaded.start();
  reloaded.step(45, 1600, 120, 0);
  assert.equal(reloaded.getState().justDelivered, true);
  assert.equal(reloaded.getState().finished, false);
  assert.equal(reloaded.getState().finishReason, '');
  assert.equal(reloaded.getState().timeLeft, 20);
});

test('4. readOnly never touches localStorage and corrupt storage is safely ignored', t => {
  let storageAccesses = 0;
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      storageAccesses += 1;
      throw new Error('localStorage must not be accessed in readOnly mode');
    }
  });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'localStorage', old);
    else delete globalThis.localStorage;
  });

  const debugExpress = createPelicanExpress({ readOnly: true });
  debugExpress.start();
  debugExpress.step(10, 1600, 170, 5);
  debugExpress.step(60, 2000, 100, 0); // timeout -> triggers saveBest()
  assert.equal(debugExpress.getState().finished, true);
  assert.equal(debugExpress.getState().finishReason, 'timeout');
  assert.equal(debugExpress.getState().isNewBest, true);
  assert.ok(debugExpress.getState().bestTips > 0);

  // Also test damaged finish path in readOnly mode
  debugExpress.start();
  for (let i = 0; i < 4; i++) debugExpress.onCrash();
  assert.equal(debugExpress.getState().finishReason, 'damaged');
  assert.equal(storageAccesses, 0, 'readOnly mode must have 0 localStorage accesses');

  // Corrupt storage in non-readOnly mode falls back cleanly to 0
  installMockStorage(t, { [STORAGE_KEY]: '{not-valid-json' });
  const recovered = createPelicanExpress({ readOnly: false });
  assert.equal(recovered.getState().bestTips, 0);
  assert.equal(recovered.getState().bestDeliveries, 0);
});
