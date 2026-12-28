import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveWeatherPhysicsActive,
  createAutoWeatherCycle,
  sampleStormPuddle,
  createDrivingMechanics
} from '../src/gameplay/drivingMechanics.js';

const DT = 1 / 60;

const EXPECTED_STATE_KEYS = [
  'drafting',
  'draftCharge',
  'draftGap',
  'draftTargetSerial',
  'slingshotTimer',
  'slingshotPulse',
  'slingshotJustTriggered',
  'slingshotAwardStack',
  'slingshotCount',
  'weatherPhysicsActive',
  'lateralOmega',
  'crosswindPhase',
  'crosswindDir',
  'crosswindStrength',
  'crosswindAccel',
  'puddleIntensity',
  'puddleDragKmh',
  'puddleSplashJustHit',
  'thunderChargeTimer',
  'passScoreMult',
  'cruiseScoreMult',
  'comboGraceBonusSec',
  'draftSpeedAssistKmh',
  'weatherTag'
];

function assertValidState(state) {
  assert.deepEqual(Object.keys(state), EXPECTED_STATE_KEYS);
  for (const key of [
    'draftCharge',
    'draftGap',
    'draftTargetSerial',
    'slingshotTimer',
    'slingshotPulse',
    'slingshotCount',
    'lateralOmega',
    'crosswindDir',
    'crosswindStrength',
    'crosswindAccel',
    'puddleIntensity',
    'puddleDragKmh',
    'thunderChargeTimer',
    'passScoreMult',
    'cruiseScoreMult',
    'comboGraceBonusSec',
    'draftSpeedAssistKmh'
  ]) {
    assert.ok(Number.isFinite(state[key]), `${key} must be finite, got ${state[key]}`);
  }
  assert.ok(state.draftCharge >= 0 && state.draftCharge <= 1);
  assert.ok(state.slingshotPulse >= 0 && state.slingshotPulse <= 1);
  assert.ok(state.puddleIntensity >= 0 && state.puddleIntensity <= 1);
  assert.ok(state.crosswindStrength >= 0 && state.crosswindStrength <= 1);
  assert.ok(Math.abs(state.crosswindAccel) <= 0.55);
}

function makeInput(overrides = {}) {
  return {
    dt: DT,
    time: 0,
    distanceS: 0,
    lane: 1,
    targetLane: 1,
    speedKmh: 150,
    shelter: 0,
    weatherKey: 'sunny',
    weatherState: { snow: 0, thunder: 0, hazeBands: 0, weatherKey: 'sunny' },
    weatherPhysicsPolicy: 'auto',
    gameMode: 'challenge',
    cars: [],
    lightningFlashed: false,
    ...overrides
  };
}

function makeCar(overrides = {}) {
  return {
    active: true,
    serial: 1,
    s: 15.4, // with distanceS=0 and length=4.5 -> gap = 15.4 - 2.25 - 1.15 = 12.0 m
    lane: 1,
    v: 30, // 108 km/h
    spec: { length: 4.5 },
    ...overrides
  };
}

test('1. resolveWeatherPhysicsActive respects auto, on, and off policies across game modes', () => {
  // 'auto': ON in challenge & express, OFF in casual
  assert.equal(resolveWeatherPhysicsActive('auto', 'challenge'), true);
  assert.equal(resolveWeatherPhysicsActive('auto', 'express'), true);
  assert.equal(resolveWeatherPhysicsActive('auto', 'casual'), false);
  // Default/undefined policy behaves like 'auto'
  assert.equal(resolveWeatherPhysicsActive(undefined, 'challenge'), true);
  assert.equal(resolveWeatherPhysicsActive(undefined, 'casual'), false);

  // 'on' always enables, even in casual
  assert.equal(resolveWeatherPhysicsActive('on', 'casual'), true);
  assert.equal(resolveWeatherPhysicsActive('on', 'challenge'), true);
  assert.equal(resolveWeatherPhysicsActive('on', 'express'), true);

  // 'off' always disables, even in challenge and express
  assert.equal(resolveWeatherPhysicsActive('off', 'casual'), false);
  assert.equal(resolveWeatherPhysicsActive('off', 'challenge'), false);
  assert.equal(resolveWeatherPhysicsActive('off', 'express'), false);
});

test('2. createAutoWeatherCycle follows smog -> (sunny|blizzard) -> dusk -> (night|thunder) -> smog every 1600m and syncToWeather realigns', () => {
  // Sequence choosing sunny (0.2 < 0.5), night (0.3 < 0.5), then blizzard (0.8 >= 0.5), thunder (0.9 >= 0.5)
  const rolls = [0.2, 0.3, 0.8, 0.9];
  let rollIdx = 0;
  const cycle = createAutoWeatherCycle({
    segmentMeters: 1600,
    rng: () => rolls[rollIdx++ % rolls.length]
  });

  // Before first 1600m boundary -> unchanged
  const r0 = cycle.update(0, true);
  assert.equal(r0.changed, false);
  assert.equal(r0.weatherKey, 'smog');
  assert.equal(r0.milestoneKm, 0);

  const r1 = cycle.update(1599.9, true);
  assert.equal(r1, r0, 'update() must reuse preallocated result object (zero GC)');
  assert.equal(r1.changed, false);

  // Disabled update must not advance even past boundary
  const rDisabled = cycle.update(2000, false);
  assert.equal(rDisabled.changed, false);
  assert.equal(rDisabled.weatherKey, 'smog');

  // Step through 2 full cycles (8 boundaries)
  const expected = [
    [1600, 'sunny', 1.6],
    [3200, 'dusk', 3.2],
    [4800, 'night', 4.8],
    [6400, 'smog', 6.4],
    [8000, 'blizzard', 8.0],
    [9600, 'dusk', 9.6],
    [11200, 'thunder', 11.2],
    [12800, 'smog', 12.8]
  ];
  for (const [dist, expectedKey, expectedKm] of expected) {
    const out = cycle.update(dist, true);
    assert.equal(out, r0);
    assert.equal(out.changed, true);
    assert.equal(out.weatherKey, expectedKey);
    assert.ok(Math.abs(out.milestoneKm - expectedKm) < 1e-9);

    // Immediately after crossing, same distance must not re-trigger
    const after = cycle.update(dist + 1, true);
    assert.equal(after.changed, false);
    assert.equal(after.weatherKey, expectedKey);
    assert.equal(after.milestoneKm, 0);
  }

  // syncToWeather realigns stage & next boundary cleanly
  cycle.syncToWeather('blizzard', 2500);
  assert.equal(cycle.update(3199, true).changed, false);
  assert.equal(cycle.update(3199, true).weatherKey, 'blizzard');
  const syncedNext = cycle.update(3200, true);
  assert.equal(syncedNext.changed, true);
  assert.equal(syncedNext.weatherKey, 'dusk');
  assert.ok(Math.abs(syncedNext.milestoneKm - 3.2) < 1e-9);

  // Syncing to thunder (stage 3) right on boundary 4800 -> next boundary is 6400 -> smog
  cycle.syncToWeather('thunder', 4800);
  assert.equal(cycle.update(4800, true).changed, false);
  const toSmog = cycle.update(6400, true);
  assert.equal(toSmog.changed, true);
  assert.equal(toSmog.weatherKey, 'smog');
  assert.ok(Math.abs(toSmog.milestoneKm - 6.4) < 1e-9);

  // reset() restarts cleanly and large teleport does not hang
  cycle.reset(0, 'smog');
  const teleported = cycle.update(1600 * 1000 + 250, true);
  assert.equal(teleported.changed, true);
  assert.ok(Math.abs(teleported.milestoneKm - 1600) < 1e-9);
  assert.equal(cycle.update(1600 * 1000 + 300, true).changed, false);
});

test('3. sampleStormPuddle is deterministic, sparse (~42%), and strictly guarantees >= 3 dry lanes across 200 stations', () => {
  let cellsWithPuddle = 0;
  const laneCounts = [0, 0, 0, 0];

  // Inspect 200 cells (0..16000 m), sampling inside and outside each strip
  for (let cell = 0; cell < 200; cell++) {
    const baseS = cell * 80;

    // Outside [22, 46] m strip must always be 0 on all lanes
    for (const off of [0, 10, 22, 46, 60, 79.5]) {
      for (let lane = 0; lane < 4; lane++) {
        assert.equal(sampleStormPuddle(baseS + off, lane), 0);
      }
    }

    // Check several longitudinal samples within [22, 46] m
    let cellHasPuddle = false;
    let cellLane = -1;
    for (const off of [24, 28, 34, 40, 44]) {
      let wetLanesHere = 0;
      for (let lane = 0; lane < 4; lane++) {
        const val = sampleStormPuddle(baseS + off, lane);
        assert.ok(Number.isFinite(val) && val >= 0 && val <= 1);
        // Determinism check
        assert.equal(val, sampleStormPuddle(baseS + off, lane));
        if (val > 0) {
          wetLanesHere++;
          if (off === 34) {
            assert.ok(Math.abs(val - 1) < 1e-9, 'center of puddle strip at lane center should peak at 1.0');
            cellHasPuddle = true;
            cellLane = lane;
          }
        }
      }
      assert.ok(
        wetLanesHere <= 1,
        `station ${baseS + off}m had ${wetLanesHere} wet lanes; must leave >= 3 dry lanes`
      );
    }

    if (cellHasPuddle) {
      cellsWithPuddle++;
      laneCounts[cellLane]++;
      // Lateral overlap boundary: < 0.44 wet, >= 0.44 dry
      assert.ok(sampleStormPuddle(baseS + 34, cellLane + 0.2) > 0);
      assert.ok(sampleStormPuddle(baseS + 34, cellLane + 0.43) > 0);
      assert.equal(sampleStormPuddle(baseS + 34, cellLane + 0.44), 0);
      assert.equal(sampleStormPuddle(baseS + 34, cellLane - 0.44), 0);
    }
  }

  // ~42% of 200 cells (~84); allow generous statistical margin [60, 110]
  assert.ok(
    cellsWithPuddle >= 60 && cellsWithPuddle <= 110,
    `expected ~42% puddle cells out of 200, got ${cellsWithPuddle}`
  );
  // All 4 lanes should receive puddles across 200 cells
  for (let lane = 0; lane < 4; lane++) {
    assert.ok(laneCounts[lane] > 0, `lane ${lane} never received a puddle`);
  }
  // Defensive non-finite checks
  assert.equal(sampleStormPuddle(NaN, 1), 0);
  assert.equal(sampleStormPuddle(34, Infinity), 0);
});

test('4. Drafting & Slingshot: charges in ~0.65s behind lead car, triggers on pull-out (>=0.75), boosts passScoreMult, and awards OD stack', () => {
  const mech = createDrivingMechanics();
  const stateRef = mech.getState();
  assertValidState(stateRef);

  const car = makeCar({ serial: 7, s: 15.4, lane: 1, v: 35 }); // 12 m gap
  const input = makeInput({
    speedKmh: 160, // ~44.4 m/s > 35 m/s -> closing cleanly
    lane: 1,
    targetLane: 1,
    cars: [car]
  });

  // 1. Charge to full 1.0 in ~0.65 s (39 frames at 60 Hz)
  for (let f = 0; f < 39; f++) {
    const out = mech.step(input);
    assert.equal(out, stateRef, 'step() must return preallocated state object (zero GC)');
    assert.equal(out.drafting, true);
    assert.equal(out.draftTargetSerial, 7);
    assert.ok(Math.abs(out.draftGap - 12.0) < 1e-6);
    assert.equal(out.draftSpeedAssistKmh, 10);
    assert.equal(out.slingshotJustTriggered, false);
  }
  assert.ok(stateRef.draftCharge >= 0.99, `expected ~1.0 charge in 0.65s, got ${stateRef.draftCharge}`);

  // Pull out to lane 2 -> triggers Slingshot #1 with full charge (>=0.96 => awards OD stack!)
  input.targetLane = 2;
  mech.step(input);
  assert.equal(stateRef.slingshotJustTriggered, true);
  assert.equal(stateRef.slingshotAwardStack, true);
  assert.equal(stateRef.slingshotCount, 1);
  assert.ok(Math.abs(stateRef.slingshotTimer - 1.2) < 1e-9);
  assert.equal(stateRef.slingshotPulse, 1);
  assert.equal(stateRef.draftCharge, 0);
  assert.equal(stateRef.draftTargetSerial, 0);
  assert.ok(Math.abs(stateRef.passScoreMult - 1.35) < 1e-9);

  // Next tick: one-shot flags clear, timer decays, passScoreMult stays 1.35x while active
  input.lane = 1.25;
  mech.step(input);
  assert.equal(stateRef.slingshotJustTriggered, false);
  assert.equal(stateRef.slingshotAwardStack, false);
  assert.equal(stateRef.drafting, false, 'must not re-draft the car we just slingshotted past');
  assert.ok(stateRef.slingshotTimer > 1.1 && stateRef.slingshotTimer < 1.2);
  assert.ok(Math.abs(stateRef.passScoreMult - 1.35) < 1e-9);

  // Let slingshot expire (1.2s = 72 frames)
  input.lane = 2;
  for (let f = 0; f < 75; f++) mech.step(input);
  assert.equal(stateRef.slingshotTimer, 0);
  assert.equal(stateRef.slingshotPulse, 0);
  assert.equal(stateRef.passScoreMult, 1.0);

  // 2. Partial charge (< 0.75) pull-out must NOT trigger slingshot and must decay
  mech.reset();
  const car2 = makeCar({ serial: 12, s: 19.4, lane: 2, v: 36 }); // 16 m gap
  input.lane = 2;
  input.targetLane = 2;
  input.cars = [car2];
  for (let f = 0; f < 24; f++) mech.step(input); // 0.40 s -> ~0.615 < 0.75
  assert.ok(stateRef.draftCharge > 0.55 && stateRef.draftCharge < 0.70);
  input.targetLane = 1;
  mech.step(input);
  assert.equal(stateRef.slingshotJustTriggered, false);
  assert.equal(stateRef.slingshotCount, 0);
  const chargeAfterEarlyPullout = stateRef.draftCharge;
  input.lane = 1.6;
  mech.step(input);
  assert.ok(stateRef.draftCharge < chargeAfterEarlyPullout, 'draftCharge must decay when not drafting');

  // 3. Partial qualifying charge (~0.80): 1st slingshot does NOT award stack, 2nd DOES (every 2nd)
  mech.reset();
  input.lane = 1;
  input.targetLane = 1;
  input.cars = [makeCar({ serial: 21, s: 15.4, lane: 1, v: 35 })];
  for (let f = 0; f < 31; f++) mech.step(input); // 0.517 s -> ~0.795 in [0.75, 0.96)
  assert.ok(stateRef.draftCharge >= 0.75 && stateRef.draftCharge < 0.90);
  input.targetLane = 0;
  mech.step(input);
  assert.equal(stateRef.slingshotJustTriggered, true);
  assert.equal(stateRef.slingshotCount, 1);
  assert.equal(stateRef.slingshotAwardStack, false);

  // Second ~0.80 slingshot (behind a new car in lane 0) awards OD stack because count % 2 === 0
  input.lane = 0;
  input.targetLane = 0;
  input.cars = [makeCar({ serial: 22, s: 15.4, lane: 0, v: 35 })];
  for (let f = 0; f < 31; f++) mech.step(input);
  assert.ok(stateRef.draftCharge >= 0.75 && stateRef.draftCharge < 0.90);
  // Trigger via physical lane offset >= 0.50 even without targetLane change
  input.lane = 0.52;
  mech.step(input);
  assert.equal(stateRef.slingshotJustTriggered, true);
  assert.equal(stateRef.slingshotCount, 2);
  assert.equal(stateRef.slingshotAwardStack, true);

  // 4. Slow speed (< 65 km/h) or out-of-range gap (< 6 m or > 24 m) does not draft
  mech.reset();
  input.lane = 1;
  input.targetLane = 1;
  input.speedKmh = 60;
  input.cars = [makeCar({ serial: 30, s: 15.4, lane: 1, v: 15 })];
  mech.step(input);
  assert.equal(stateRef.drafting, false);
  assert.equal(stateRef.draftCharge, 0);

  input.speedKmh = 160;
  input.cars = [makeCar({ serial: 31, s: 30.0, lane: 1, v: 35 })]; // gap = 26.6 m > 24 m
  mech.step(input);
  assert.equal(stateRef.drafting, false);
});

test('5. 6-Weather differentiated physics & strict neutral reset in casual (auto) mode', () => {
  const mech = createDrivingMechanics();

  // --- (a) Blizzard: tire rut vs snow ridge omega + 1.25x 雪地漂移 ---
  const blizzardIn = makeInput({
    weatherKey: 'blizzard',
    weatherState: { snow: 1, thunder: 0, hazeBands: 0 },
    lane: 1.0,
    targetLane: 1
  });
  let st = mech.step(blizzardIn);
  assert.equal(st.weatherPhysicsActive, true);
  assert.equal(st.lateralOmega, 9.0, 'inside tire rut keeps full 9.0 omega');
  assert.ok(Math.abs(st.passScoreMult - 1.25) < 1e-9);
  assert.equal(st.weatherTag, '雪地漂移');

  blizzardIn.lane = 1.15; // still inside rut (<= 0.16)
  st = mech.step(blizzardIn);
  assert.equal(st.lateralOmega, 9.0);

  blizzardIn.lane = 1.30; // mid ridge (between 0.16 and 0.45)
  st = mech.step(blizzardIn);
  assert.ok(st.lateralOmega < 9.0 && st.lateralOmega > 7.1);

  blizzardIn.lane = 1.48; // snow ridge crest (>= 0.45)
  st = mech.step(blizzardIn);
  assert.ok(Math.abs(st.lateralOmega - 7.1) < 1e-9, `expected ridge omega 7.1, got ${st.lateralOmega}`);

  // Tunnel shelter (>= 0.5) suppresses blizzard physics
  blizzardIn.shelter = 0.8;
  st = mech.step(blizzardIn);
  assert.equal(st.lateralOmega, 9.0);
  assert.equal(st.passScoreMult, 1.0);
  assert.equal(st.weatherTag, '');

  // --- (b) Thunder: puddle drag + rising-edge splash + 11s crosswind cycle + 4s lightning charge ---
  mech.reset();
  // Find a deterministic wet cell & lane from sampleStormPuddle
  let puddleS = -1;
  let puddleLane = -1;
  for (let cell = 0; cell < 100 && puddleS < 0; cell++) {
    const sCenter = cell * 80 + 34;
    for (let l = 0; l < 4; l++) {
      if (sampleStormPuddle(sCenter, l) > 0.99) {
        puddleS = cell * 80;
        puddleLane = l;
        break;
      }
    }
  }
  assert.ok(puddleS >= 0, 'must find at least one puddle cell');

  const thunderIn = makeInput({
    weatherKey: 'thunder',
    weatherState: { snow: 0, thunder: 1, hazeBands: 0 },
    distanceS: puddleS + 10, // dry approach
    lane: puddleLane,
    targetLane: puddleLane,
    speedKmh: 140,
    time: 3.0 // calm phase [0, 7.0)
  });

  st = mech.step(thunderIn);
  assert.equal(st.puddleIntensity, 0);
  assert.equal(st.puddleDragKmh, 0);
  assert.equal(st.puddleSplashJustHit, false);
  assert.equal(st.crosswindPhase, 'calm');
  assert.equal(st.crosswindDir, 0);
  assert.equal(st.crosswindAccel, 0);

  // Enter puddle core -> rising-edge splash fires once, drag scales up to 15 km/h/s
  thunderIn.distanceS = puddleS + 34; // center of puddle strip -> intensity 1.0
  st = mech.step(thunderIn);
  assert.ok(Math.abs(st.puddleIntensity - 1.0) < 1e-9);
  assert.ok(Math.abs(st.puddleDragKmh - 15.0) < 1e-9);
  assert.equal(st.puddleSplashJustHit, true);

  // Staying inside puddle does NOT re-trigger rising-edge splash
  thunderIn.distanceS = puddleS + 35;
  st = mech.step(thunderIn);
  assert.equal(st.puddleSplashJustHit, false);
  assert.ok(st.puddleDragKmh > 10);

  // Crosswind telegraph warn [7.0, 8.2) -> gust [8.2, 11.0), alternating direction every 11s
  thunderIn.distanceS = puddleS + 10;
  thunderIn.lane = 1;
  thunderIn.targetLane = 1;
  thunderIn.time = 7.5;
  st = mech.step(thunderIn);
  assert.equal(st.crosswindPhase, 'warn');
  assert.equal(st.crosswindDir, 1);
  assert.equal(st.crosswindStrength, 0.25);
  assert.equal(st.crosswindAccel, 0);

  thunderIn.time = 9.6; // midpoint of [8.2, 11.0) gust -> peak strength 1.0
  st = mech.step(thunderIn);
  assert.equal(st.crosswindPhase, 'gust');
  assert.equal(st.crosswindDir, 1);
  assert.ok(Math.abs(st.crosswindStrength - 1.0) < 1e-6);
  assert.ok(Math.abs(st.crosswindAccel - 0.52) < 1e-6);
  assert.ok(Math.abs(st.passScoreMult - 1.20) < 1e-9);
  assert.equal(st.weatherTag, '逆风穿插');

  // Guardrail protection: pushing right at lane 3 or left at lane 0 must yield 0 crosswindAccel
  thunderIn.lane = 3;
  st = mech.step(thunderIn);
  assert.equal(st.crosswindAccel, 0, 'crosswind must never push past lane 3');

  thunderIn.time = 11.0 + 9.6; // next cycle reverses direction to -1
  thunderIn.lane = 1;
  st = mech.step(thunderIn);
  assert.equal(st.crosswindPhase, 'gust');
  assert.equal(st.crosswindDir, -1);
  assert.ok(st.crosswindAccel < -0.5);
  thunderIn.lane = 0;
  st = mech.step(thunderIn);
  assert.equal(st.crosswindAccel, 0, 'crosswind must never push past lane 0');

  // Lightning flash triggers 4.0 s thunder charge: 1.25x 雷霆充能 & 1.5x draft charge rate
  thunderIn.lane = 1;
  thunderIn.targetLane = 1;
  thunderIn.lightningFlashed = true;
  st = mech.step(thunderIn);
  assert.equal(st.thunderChargeTimer, 4.0);
  assert.ok(Math.abs(st.passScoreMult - 1.25) < 1e-9);
  assert.equal(st.weatherTag, '雷霆充能');

  thunderIn.lightningFlashed = false;
  thunderIn.cars = [makeCar({ serial: 44, s: thunderIn.distanceS + 15.4, lane: 1, v: 30 })];
  st = mech.step(thunderIn);
  const expectedThunderChargeDelta = DT * (1 / 0.65) * 1.5;
  assert.ok(
    Math.abs(st.draftCharge - expectedThunderChargeDelta) < 1e-6,
    `thunder charge should boost draft rate 1.5x (got ${st.draftCharge}, expected ${expectedThunderChargeDelta})`
  );

  // --- (c) Morning Mist (smog): 1.30x 破雾洞察 ---
  mech.reset();
  st = mech.step(makeInput({
    weatherKey: 'smog',
    weatherState: { snow: 0, thunder: 0, hazeBands: 1 }
  }));
  assert.ok(Math.abs(st.passScoreMult - 1.30) < 1e-9);
  assert.equal(st.weatherTag, '破雾洞察');

  // --- (d) Sunny: 1.10x cruiseScoreMult ---
  mech.reset();
  st = mech.step(makeInput({
    weatherKey: 'sunny',
    weatherState: { snow: 0, thunder: 0, hazeBands: 0 }
  }));
  assert.ok(Math.abs(st.cruiseScoreMult - 1.10) < 1e-9);
  assert.equal(st.passScoreMult, 1.0);
  assert.equal(st.weatherTag, '');

  // --- (e) Dusk: +0.4s comboGraceBonusSec ---
  mech.reset();
  st = mech.step(makeInput({
    weatherKey: 'dusk',
    weatherState: { snow: 0, thunder: 0, hazeBands: 0 }
  }));
  assert.ok(Math.abs(st.comboGraceBonusSec - 0.4) < 1e-9);
  assert.equal(st.passScoreMult, 1.0);

  // --- (f) Night: +15% slipstream draft charge rate ---
  mech.reset();
  const nightIn = makeInput({
    weatherKey: 'night',
    weatherState: { snow: 0, thunder: 0, hazeBands: 0 },
    cars: [makeCar({ serial: 55, s: 15.4, lane: 1, v: 30 })]
  });
  st = mech.step(nightIn);
  const expectedNightDelta = DT * (1 / 0.65) * 1.15;
  assert.ok(
    Math.abs(st.draftCharge - expectedNightDelta) < 1e-6,
    `night rain should boost draft charge +15% (got ${st.draftCharge}, expected ${expectedNightDelta})`
  );

  // --- (g) Casual mode with 'auto' policy resets ALL weather modifiers strictly to neutral ---
  const casualChecks = [
    {
      weatherKey: 'blizzard',
      weatherState: { snow: 1, thunder: 0, hazeBands: 0 },
      lane: 1.48,
      time: 9.6
    },
    {
      weatherKey: 'thunder',
      weatherState: { snow: 0, thunder: 1, hazeBands: 0 },
      distanceS: puddleS + 34,
      lane: puddleLane,
      time: 9.6,
      lightningFlashed: true
    },
    {
      weatherKey: 'smog',
      weatherState: { snow: 0, thunder: 0, hazeBands: 1 }
    },
    {
      weatherKey: 'sunny',
      weatherState: { snow: 0, thunder: 0, hazeBands: 0 }
    },
    {
      weatherKey: 'dusk',
      weatherState: { snow: 0, thunder: 0, hazeBands: 0 }
    },
    {
      weatherKey: 'night',
      weatherState: { snow: 0, thunder: 0, hazeBands: 0 },
      cars: [makeCar({ serial: 66, s: 15.4, lane: 1, v: 30 })]
    }
  ];

  for (const cfg of casualChecks) {
    mech.reset();
    mech.triggerThunderCharge(4.0);
    st = mech.step(makeInput({
      gameMode: 'casual',
      weatherPhysicsPolicy: 'auto',
      ...cfg
    }));
    assertValidState(st);
    assert.equal(st.weatherPhysicsActive, false);
    assert.equal(st.lateralOmega, 9.0);
    assert.equal(st.crosswindPhase, 'calm');
    assert.equal(st.crosswindDir, 0);
    assert.equal(st.crosswindStrength, 0);
    assert.equal(st.crosswindAccel, 0);
    assert.equal(st.puddleIntensity, 0);
    assert.equal(st.puddleDragKmh, 0);
    assert.equal(st.puddleSplashJustHit, false);
    assert.equal(st.thunderChargeTimer, 0);
    assert.equal(st.passScoreMult, 1.0);
    assert.equal(st.cruiseScoreMult, 1.0);
    assert.equal(st.comboGraceBonusSec, 0);
    assert.equal(st.weatherTag, '');
    if (cfg.weatherKey === 'night') {
      // No +15% night boost in casual auto mode
      assert.ok(Math.abs(st.draftCharge - DT * (1 / 0.65)) < 1e-6);
    }
  }

  // --- (h) Express mode with 'auto' policy enables weather physics, and NaN inputs stay finite ---
  mech.reset();
  st = mech.step(makeInput({
    gameMode: 'express',
    weatherPhysicsPolicy: 'auto',
    weatherKey: 'smog',
    weatherState: { snow: 0, thunder: 0, hazeBands: 1 }
  }));
  assert.equal(st.weatherPhysicsActive, true);
  assert.ok(Math.abs(st.passScoreMult - 1.30) < 1e-9);

  st = mech.step({
    dt: NaN,
    time: Infinity,
    distanceS: NaN,
    lane: NaN,
    targetLane: NaN,
    speedKmh: -50,
    shelter: NaN,
    weatherKey: 'thunder',
    weatherState: { snow: NaN, thunder: 1, hazeBands: 0 },
    weatherPhysicsPolicy: 'on',
    gameMode: 'challenge',
    cars: [null, { active: true, s: NaN, lane: NaN, v: NaN, spec: null }],
    lightningFlashed: false
  });
  assertValidState(st);
});
