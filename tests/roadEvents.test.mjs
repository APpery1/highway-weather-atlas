import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ROUTE_PERIOD as TRACK_ROUTE_PERIOD,
  BRIDGE,
  TUNNEL,
  RAMP,
  BARRIER,
  getSectionTheme
} from '../src/world/trackMath.js';
import {
  ROUTE_PERIOD,
  AIR_STEER_SCALE,
  sampleRoadworkZone,
  getRoadworkBlockedMask,
  createJumpController,
  evaluateSpecialPass
} from '../src/gameplay/roadEvents.js';

const DT = 1 / 60;

const EXPECTED_ROADWORK_KEYS = [
  'active',
  'cycleIndex',
  'lane',
  'startS',
  'endS',
  'warnStartS',
  'distanceAhead',
  'inZone',
  'inWarning'
];

const EXPECTED_JUMP_KEYS = [
  'airborne',
  'progress',
  'height',
  'pitch',
  'landingGrace',
  'jumpCount',
  'vaultedCars',
  'justLaunched',
  'justLanded',
  'lastLandedVaults',
  'launchRampSerial'
];

function makeRampTruck(overrides = {}) {
  return {
    active: true,
    serial: 101,
    s: 100,
    lane: 2,
    spec: { type: 'ramp', length: 7.4, width: 2.35, height: 1.85 },
    ...overrides
  };
}

test('1. sampleRoadworkZone: inactive in cycle 0, activates from cycle 1+, alternates outer lanes 0/3, 180m warning, and never overlaps special road sections', () => {
  assert.equal(ROUTE_PERIOD, TRACK_ROUTE_PERIOD);
  assert.equal(ROUTE_PERIOD, 1600);

  // Zero-GC scratch reuse & caller-provided out mutation
  const out = {};
  const r0 = sampleRoadworkZone(0, out);
  assert.equal(r0, out, 'must mutate and return caller-provided out object');
  assert.deepEqual(Object.keys(r0), EXPECTED_ROADWORK_KEYS);

  const scratchA = sampleRoadworkZone(2500);
  const scratchB = sampleRoadworkZone(2550);
  assert.equal(scratchA, scratchB, 'omitting out must reuse internal scratch object (zero GC)');

  // Cycle 0 (0..1599.9m) & negative stations must always be inactive so opening frames stay unblocked
  for (const s of [-1600, -100, 0, 250, 720, 860, 900, 945, 990, 1200, 1599.99]) {
    const rw = sampleRoadworkZone(s, out);
    assert.equal(rw.active, false, `cycle <= 0 station ${s} must be inactive`);
    assert.equal(rw.inWarning, false);
    assert.equal(rw.inZone, false);
  }

  // Cycle 1 exact boundaries: startS = 2500, endS = 2590, warnStartS = 2320, active = [2280, 2650]
  sampleRoadworkZone(2279.99, out);
  assert.equal(out.cycleIndex, 1);
  assert.equal(out.lane, 3);
  assert.equal(out.startS, 2500);
  assert.equal(out.endS, 2590);
  assert.equal(out.warnStartS, 2320);
  assert.equal(out.active, false);
  assert.equal(out.inWarning, false);
  assert.equal(out.inZone, false);
  assert.ok(Math.abs(out.distanceAhead - 220.01) < 1e-6);

  sampleRoadworkZone(2280, out);
  assert.equal(out.active, true);
  assert.equal(out.inWarning, false);
  assert.equal(out.inZone, false);
  assert.equal(out.distanceAhead, 220);

  // 180m advance warning window [2320, 2500)
  sampleRoadworkZone(2319.99, out);
  assert.equal(out.active, true);
  assert.equal(out.inWarning, false);

  sampleRoadworkZone(2320, out);
  assert.equal(out.active, true);
  assert.equal(out.inWarning, true);
  assert.equal(out.inZone, false);
  assert.equal(out.distanceAhead, 180);

  sampleRoadworkZone(2499.99, out);
  assert.equal(out.active, true);
  assert.equal(out.inWarning, true);
  assert.equal(out.inZone, false);
  assert.ok(Math.abs(out.distanceAhead - 0.01) < 1e-6);

  // Inside zone [2500, 2590]
  sampleRoadworkZone(2500, out);
  assert.equal(out.active, true);
  assert.equal(out.inWarning, false);
  assert.equal(out.inZone, true);
  assert.equal(out.distanceAhead, 0);

  sampleRoadworkZone(2590, out);
  assert.equal(out.active, true);
  assert.equal(out.inWarning, false);
  assert.equal(out.inZone, true);
  assert.equal(out.distanceAhead, 0);

  // Post-zone trail (2590, 2650] active for exit props, then inactive
  sampleRoadworkZone(2590.01, out);
  assert.equal(out.active, true);
  assert.equal(out.inZone, false);
  assert.equal(out.inWarning, false);

  sampleRoadworkZone(2650, out);
  assert.equal(out.active, true);
  assert.equal(out.inZone, false);

  sampleRoadworkZone(2650.01, out);
  assert.equal(out.active, false);

  // Multi-cycle verification: outer lanes alternate 3, 0, 3, 0, ... and NEVER overlap BRIDGE/TUNNEL/RAMP/BARRIER
  const specialSections = [BRIDGE, TUNNEL, RAMP, BARRIER];
  for (let cycle = 1; cycle <= 10; cycle++) {
    const startS = cycle * ROUTE_PERIOD + 900;
    const endS = startS + 90;
    const expectedLane = (cycle & 1) === 0 ? 0 : 3;

    sampleRoadworkZone(startS + 45, out);
    assert.equal(out.active, true);
    assert.equal(out.inZone, true);
    assert.equal(out.cycleIndex, cycle);
    assert.equal(out.lane, expectedLane);
    assert.ok(out.lane === 0 || out.lane === 3, `roadwork lane must be 0 or 3, got ${out.lane}`);
    assert.equal(out.startS, startS);
    assert.equal(out.endS, endS);
    assert.equal(out.warnStartS, startS - 180);

    // Every point inside the roadwork zone (and even +/-45m traffic margin) must be strictly 'open'
    for (let s = startS - 45; s <= endS + 45; s += 5) {
      assert.equal(
        getSectionTheme(s),
        'open',
        `roadwork/margin at s=${s} must stay in 'open' viaduct section, got ${getSectionTheme(s)}`
      );
      const localS = s - cycle * ROUTE_PERIOD;
      for (const sec of specialSections) {
        assert.ok(
          localS < sec.start || localS >= sec.end,
          `local station ${localS} overlapped section [${sec.start}, ${sec.end})`
        );
      }
    }
  }

  // Non-finite defensive guard
  sampleRoadworkZone(NaN, out);
  assert.equal(out.active, false);
  assert.equal(out.inZone, false);
  assert.equal(out.inWarning, false);
  sampleRoadworkZone(Infinity, out);
  assert.equal(out.active, false);
});

test('2. getRoadworkBlockedMask: returns 1 << lane within [startS - margin, endS + margin] for cycle >= 1, 0 elsewhere, never blocking middle lanes 1 or 2', () => {
  // Cycle 0 is never blocked
  for (let s = -400; s < 1600; s += 25) {
    assert.equal(getRoadworkBlockedMask(s), 0, `cycle 0 station ${s} must return 0 mask`);
  }

  // Cycle 1: [2500, 2590], default margin = 45 -> [2455, 2635], lane 3 -> bitmask 1 << 3 = 8
  assert.equal(getRoadworkBlockedMask(2454.99), 0);
  assert.equal(getRoadworkBlockedMask(2455), 1 << 3);
  assert.equal(getRoadworkBlockedMask(2500), 1 << 3);
  assert.equal(getRoadworkBlockedMask(2545), 1 << 3);
  assert.equal(getRoadworkBlockedMask(2590), 1 << 3);
  assert.equal(getRoadworkBlockedMask(2635), 1 << 3);
  assert.equal(getRoadworkBlockedMask(2635.01), 0);

  // Cycle 2: [4100, 4190], default margin = 45 -> [4055, 4235], lane 0 -> bitmask 1 << 0 = 1
  assert.equal(getRoadworkBlockedMask(4054.99), 0);
  assert.equal(getRoadworkBlockedMask(4055), 1 << 0);
  assert.equal(getRoadworkBlockedMask(4145), 1 << 0);
  assert.equal(getRoadworkBlockedMask(4235), 1 << 0);
  assert.equal(getRoadworkBlockedMask(4235.01), 0);

  // Custom margins (0 and 100)
  assert.equal(getRoadworkBlockedMask(2499.9, 0), 0);
  assert.equal(getRoadworkBlockedMask(2500, 0), 1 << 3);
  assert.equal(getRoadworkBlockedMask(2590, 0), 1 << 3);
  assert.equal(getRoadworkBlockedMask(2590.1, 0), 0);

  assert.equal(getRoadworkBlockedMask(2399.9, 100), 0);
  assert.equal(getRoadworkBlockedMask(2400, 100), 1 << 3);
  assert.equal(getRoadworkBlockedMask(2690, 100), 1 << 3);
  assert.equal(getRoadworkBlockedMask(2690.1, 100), 0);

  // Exhaustive sweep confirming middle lanes 1 (bit 2) and 2 (bit 4) are NEVER blocked
  const middleLanesBits = (1 << 1) | (1 << 2);
  for (let s = -1600; s <= 16000; s += 13) {
    const mask = getRoadworkBlockedMask(s, 45);
    assert.equal(mask & middleLanesBits, 0, `middle lane blocked at s=${s} (mask=${mask})`);
    assert.ok(mask === 0 || mask === (1 << 0) || mask === (1 << 3));
  }

  // Non-finite inputs return 0
  assert.equal(getRoadworkBlockedMask(NaN), 0);
  assert.equal(getRoadworkBlockedMask(Infinity), 0);
});

test('3. createJumpController: ramp launch gating, compact realistic ~2.25m / ~1.05s parabola, fair airborne vehicle clearance, vault dedup & 0.55s landingGrace cushion', () => {
  assert.ok(AIR_STEER_SCALE > 0.5 && AIR_STEER_SCALE < 1.0, 'mid-air steering scale should stay responsive');
  const jump = createJumpController();
  const stateRef = jump.getState();
  assert.deepEqual(Object.keys(stateRef), EXPECTED_JUMP_KEYS);
  assert.equal(stateRef.airborne, false);
  assert.equal(stateRef.height, 0);
  assert.equal(stateRef.pitch, 0);
  assert.equal(stateRef.landingGrace, 0);
  assert.equal(stateRef.jumpCount, 0);

  const ramp = makeRampTruck({ serial: 101, s: 100, lane: 2 }); // rearS = 96.3, frontS = 103.7

  // Launch gating tests
  assert.equal(jump.canLaunchFromRamp(ramp, 95.2, 94.0, 2.0, 85), true, 'exact 85 km/h on-lane rear entry must launch');
  assert.equal(jump.canLaunchFromRamp(ramp, 95.2, 94.0, 2.46, 180), true, 'edge of 0.46 lane tolerance must launch');
  assert.equal(jump.canLaunchFromRamp(ramp, 95.2, 94.0, 2.0, 84.9), false, 'below 85 km/h must reject');
  assert.equal(jump.canLaunchFromRamp(ramp, 95.2, 94.0, 2.47, 180), false, 'off-lane (>0.46) must reject');
  assert.equal(jump.canLaunchFromRamp(ramp, 94.0, 92.5, 2.0, 180), false, 'before rear deck window must reject');
  assert.equal(jump.canLaunchFromRamp(ramp, 104.2, 103.8, 2.0, 180), false, 'already past front of ramp truck must reject');
  assert.equal(jump.canLaunchFromRamp({ ...ramp, active: false }, 95.2, 94.0, 2.0, 180), false, 'inactive ramp must reject');
  assert.equal(
    jump.canLaunchFromRamp({ ...ramp, spec: { type: 'sedan', length: 4.5, height: 1.42 } }, 95.2, 94.0, 2.0, 180),
    false,
    'non-ramp car must reject'
  );

  // Grounded vehicle clearance (with landingGrace === 0) must be false
  const sedan = { serial: 201, spec: { type: 'sedan', height: 1.42 } };
  const suv = { serial: 202, spec: { type: 'suv', height: 1.78 } };
  const van = { serial: 203, spec: { type: 'van', height: 2.48 } };
  const bus = { serial: 204, spec: { type: 'bus', height: 3.65 } };
  assert.equal(jump.clearsVehicle(sedan), false);
  assert.equal(jump.clearsVehicle(ramp), false);

  // Launch at 180 km/h (compact realistic nominal ~2.25m peak, ~1.05s airtime)
  const launched = jump.launch(ramp.serial, 180);
  assert.equal(launched, stateRef, 'launch() must reuse preallocated state object (zero GC)');
  assert.equal(stateRef.airborne, true);
  assert.equal(stateRef.justLaunched, true);
  assert.equal(stateRef.justLanded, false);
  assert.equal(stateRef.landingGrace, 0);
  assert.equal(stateRef.jumpCount, 1);
  assert.equal(stateRef.launchRampSerial, 101);
  assert.ok(Math.abs(stateRef.pitch - 0.24) < 1e-6, 'launch pitch should start ~+0.24 rad nose-up');

  // Cannot re-launch while airborne
  assert.equal(jump.canLaunchFromRamp(ramp, 98.0, 96.5, 2.0, 180), false);
  // Launch ramp itself is immediately cleared while airborne, and ignored by recordVault
  assert.equal(jump.clearsVehicle(ramp), true);
  assert.equal(jump.recordVault(ramp.serial), false);
  assert.equal(stateRef.vaultedCars, 0);

  // Step through entire flight at 60 Hz, tracking apex height, airtime, pitch, clearances, and vault dedup
  let ticks = 0;
  let maxHeight = 0;
  let apexPitch = 999;
  let minPitchBeforeLanding = 999;
  let checkedApexClearance = false;

  while (stateRef.airborne && ticks < 200) {
    const prevPitch = stateRef.pitch;
    const out = jump.step(DT);
    assert.equal(out, stateRef, 'step() must reuse preallocated state object (zero GC)');
    assert.equal(out.justLaunched, false, 'justLaunched must clear on first step');
    ticks += 1;

    if (out.airborne) {
      assert.equal(out.justLanded, false);
      assert.ok(out.progress > 0 && out.progress < 1);
      if (out.height > maxHeight) {
        maxHeight = out.height;
        apexPitch = out.pitch;
      }
      if (out.pitch < minPitchBeforeLanding) {
        minPitchBeforeLanding = out.pitch;
      }
      assert.ok(out.pitch <= prevPitch + 1e-9, 'pitch should smoothly pitch down from launch to touchdown');

      // Around apex (progress ~0.5), ALL vehicles are cleanly cleared so ramp jumps are never unfair traps
      if (!checkedApexClearance && out.progress >= 0.48 && out.progress <= 0.52) {
        checkedApexClearance = true;
        assert.equal(jump.clearsVehicle(sedan), true, 'apex must clear 1.42m sedan');
        assert.equal(jump.clearsVehicle(suv), true, 'apex must clear 1.78m SUV');
        assert.equal(jump.clearsVehicle(van), true, 'apex must clear 2.48m van');
        assert.equal(jump.clearsVehicle(bus), true, 'airborne launch must clear tall vehicles fairly (height >= 0.35m)');

        // Record vaults with duplicate calls to verify Int32Array deduplication
        assert.equal(jump.recordVault(sedan.serial), true);
        assert.equal(jump.recordVault(sedan.serial), false, 'duplicate serial must not double-count');
        assert.equal(jump.recordVault(suv.serial), true);
        assert.equal(jump.recordVault(suv.serial), false);
        assert.equal(jump.recordVault(sedan.serial), false);
        assert.equal(jump.recordVault(0), false, 'zero serial must be ignored');
        assert.equal(out.vaultedCars, 2);
      }
    }
  }

  const airtimeSec = ticks * DT;
  assert.ok(checkedApexClearance, 'flight must pass through apex');
  assert.ok(Math.abs(maxHeight - 2.25) < 0.02, `expected ~2.25m peak height at 180 km/h, got ${maxHeight}`);
  assert.ok(Math.abs(airtimeSec - 1.05) < 0.03, `expected ~1.05s airtime at 180 km/h, got ${airtimeSec}`);
  assert.ok(Math.abs(apexPitch) < 0.03, `expected near-level pitch at apex, got ${apexPitch}`);
  assert.ok(minPitchBeforeLanding < -0.07 && minPitchBeforeLanding > -0.11, `expected slight ~-0.09 rad touchdown pitch, got ${minPitchBeforeLanding}`);

  // Touchdown tick activates 0.55s post-landing safety cushion
  assert.equal(stateRef.airborne, false);
  assert.equal(stateRef.progress, 0);
  assert.equal(stateRef.height, 0);
  assert.equal(stateRef.pitch, 0);
  assert.ok(Math.abs(stateRef.landingGrace - 0.55) < 1e-6, 'landing should activate 0.55s landingGrace cushion');
  assert.equal(stateRef.justLanded, true);
  assert.equal(stateRef.lastLandedVaults, 2);
  assert.equal(stateRef.vaultedCars, 0);
  assert.equal(stateRef.launchRampSerial, 0);
  assert.equal(jump.clearsVehicle(bus), true, 'landingGrace must cushion touchdown against vehicles');
  assert.equal(jump.recordVault(999), false, 'cannot record aerial vault while grounded in landingGrace');

  // Next grounded tick clears justLanded and decays landingGrace
  jump.step(DT);
  assert.equal(stateRef.justLanded, false);
  assert.equal(stateRef.lastLandedVaults, 2);
  assert.ok(stateRef.landingGrace > 0.5 && stateRef.landingGrace < 0.55);

  // After 0.6s grounded, landingGrace expires and collisions resume normally
  for (let i = 0; i < 36; i++) jump.step(DT);
  assert.equal(stateRef.landingGrace, 0);
  assert.equal(jump.clearsVehicle(sedan), false);
  assert.equal(jump.clearsVehicle(bus), false);

  // High-speed launch (350 km/h) scales smoothly within [1.95, 2.55]m / [0.92, 1.18]s
  jump.launch(102, 350);
  assert.equal(stateRef.jumpCount, 2);
  assert.equal(stateRef.landingGrace, 0);
  let highMaxH = 0;
  let highTicks = 0;
  while (stateRef.airborne && highTicks < 200) {
    jump.step(DT);
    highTicks += 1;
    if (stateRef.height > highMaxH) highMaxH = stateRef.height;
  }
  const highAirtime = highTicks * DT;
  assert.ok(highMaxH >= 2.4 && highMaxH <= 2.56, `high-speed peak should cap near 2.55m, got ${highMaxH}`);
  assert.ok(highAirtime >= 1.15 && highAirtime <= 1.21, `high-speed airtime should cap near 1.18s, got ${highAirtime}`);
  assert.equal(stateRef.lastLandedVaults, 0, 'jump with no vaults must report 0 on landing');

  // reset() restores clean baseline with same object reference
  const resetRef = jump.reset();
  assert.equal(resetRef, stateRef);
  assert.equal(stateRef.airborne, false);
  assert.equal(stateRef.landingGrace, 0);
  assert.equal(stateRef.jumpCount, 0);
  assert.equal(stateRef.lastLandedVaults, 0);
  assert.equal(stateRef.vaultedCars, 0);
});

test('4. evaluateSpecialPass: classifies patrol high-speed flash, bus titan pass, ramp pass, and returns null for standard cars', () => {
  // Patrol high-speed flash via absolute speed >= 145 km/h
  const pSpeed = evaluateSpecialPass('patrol', 20, 145);
  assert.deepEqual(pSpeed, {
    kind: 'patrolFlash',
    label: '极速抓拍',
    scoreMult: 1.60,
    triggerShutter: true
  });
  assert.equal(Object.isFrozen(pSpeed), true);

  // Patrol flash via relative speed >= 45 km/h even when absolute speed < 145 km/h
  const pRel = evaluateSpecialPass('patrol', 45, 130);
  assert.equal(pRel, pSpeed, 'must return preallocated frozen descriptor (zero GC)');

  // Patrol below both thresholds returns null
  assert.equal(evaluateSpecialPass('patrol', 44.9, 144.9), null);
  assert.equal(evaluateSpecialPass('patrol', NaN, NaN), null);

  // Bus titan pass
  const busA = evaluateSpecialPass('bus', 30, 120);
  const busB = evaluateSpecialPass('bus', 90, 260);
  assert.equal(busA, busB, 'bus descriptor must be preallocated singleton');
  assert.equal(Object.isFrozen(busA), true);
  assert.deepEqual(busA, {
    kind: 'titanPass',
    label: '巨兽擦肩',
    scoreMult: 1.45,
    triggerShutter: false
  });

  // Ramp pass
  const rampA = evaluateSpecialPass('ramp', 35, 150);
  const rampB = evaluateSpecialPass('ramp', 10, 100);
  assert.equal(rampA, rampB, 'ramp descriptor must be preallocated singleton');
  assert.equal(Object.isFrozen(rampA), true);
  assert.deepEqual(rampA, {
    kind: 'rampPass',
    label: '跳台掠过',
    scoreMult: 1.15,
    triggerShutter: false
  });

  // Standard vehicles and invalid types return null
  for (const stdType of ['sedan', 'suv', 'coupe', 'van', '', null, undefined, 'unknown']) {
    assert.equal(evaluateSpecialPass(stdType, 120, 300), null, `expected null for ${String(stdType)}`);
  }
});
