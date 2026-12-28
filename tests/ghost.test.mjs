import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GHOST_SAMPLE_DT,
  GHOST_MAX_SAMPLES,
  SHADOW_MAX_PER_MODE,
  SHADOW_MAX_RUNS,
  SHADOW_MAX_WEATHER_EVENTS,
  createGhostReplay
} from '../src/gameplay/ghostReplay.js';

const STORAGE_KEY = 'highway-atlas-shadow-runs-v2';

function installMockStorage(t, initial = {}) {
  const store = new Map(Object.entries(initial));
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let reads = 0;
  let writes = 0;
  let removes = 0;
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
        removes += 1;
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
    get writes() { return writes; },
    get removes() { return removes; }
  };
}

test('1. 4 Hz recording, deterministic seed & weather timeline replay, exact interpolation & zero-GC out reuse', () => {
  assert.equal(GHOST_SAMPLE_DT, 0.25);
  assert.equal(GHOST_MAX_SAMPLES, 1500);
  assert.equal(SHADOW_MAX_PER_MODE, 3);
  assert.equal(SHADOW_MAX_RUNS, 6);
  assert.equal(SHADOW_MAX_WEATHER_EVENTS, 64);

  const ghost = createGhostReplay({ readOnly: true });
  assert.equal(ghost.listRuns().length, 0);
  assert.equal(ghost.getTopRun('challenge'), null);
  assert.equal(ghost.getActiveTarget(), null);

  // Record 1.0 s at 60 Hz with deterministic seed + startS + two weather changes
  ghost.beginRecording({
    mode: 'challenge',
    seed: 135792468,
    startS: 320.44,
    initialWeather: 'smog',
    autoWeather: true,
    weatherPhysicsPolicy: 'on'
  });
  const dt = 1 / 60;
  ghost.record(0, 0, 1.0, -0.2);
  for (let i = 1; i <= 60; i++) {
    const t = i * dt;
    if (i === 18) ghost.recordWeatherChange(t, 'sunny');
    if (i === 42) ghost.recordWeatherChange(t, 'thunder');
    ghost.record(dt, 40 * t, 1.0 + 2.0 * t, -0.2 + 0.4 * t);
  }

  const saved = ghost.saveRecordedRun({ id: 'run-alpha', score: 12000, at: 1700000000000 });
  assert.ok(saved);
  assert.equal(saved.id, 'run-alpha');
  assert.equal(saved.seed, 135792468);
  assert.equal(saved.startS, 320.4);
  assert.equal(saved.initialWeather, 'smog');
  assert.equal(saved.autoWeather, true);
  assert.equal(saved.weatherPhysicsPolicy, 'on');
  assert.equal(saved.weatherEvents, 2);
  assert.equal(saved.count, 5);

  // Playback is NOT automatic until explicitly started
  const out = {};
  ghost.sample(0.25, 10, out);
  assert.equal(out.active, false);
  assert.equal(out.finished, false);

  // Start explicit Shadow Challenge against 'run-alpha'
  const target = ghost.startPlayback('run-alpha');
  assert.ok(target);
  assert.equal(target.id, 'run-alpha');
  assert.equal(target.seed, 135792468);
  assert.equal(target.initialWeather, 'smog');
  assert.equal(ghost.getActiveTarget().id, 'run-alpha');

  // Exact weather timeline polling in chronological order
  assert.equal(ghost.pollWeatherEvent(0.1), null);
  assert.equal(ghost.pollWeatherEvent(0.30), 'sunny');
  assert.equal(ghost.pollWeatherEvent(0.50), null);
  assert.equal(ghost.pollWeatherEvent(0.70), 'thunder');
  assert.equal(ghost.pollWeatherEvent(1.00), null);

  // Linear interpolation & zero-GC `out` reuse
  const r0 = ghost.sample(0.0, 2.5, out);
  assert.equal(r0, out);
  assert.equal(out.active, true);
  assert.equal(out.finished, false);
  assert.ok(Math.abs(out.runDistanceS - 0) < 1e-5);
  assert.ok(Math.abs(out.lane - 1.0) < 1e-5);
  assert.ok(Math.abs(out.lean - (-0.2)) < 1e-5);
  assert.ok(Math.abs(out.deltaMeters - 2.5) < 1e-5);

  ghost.sample(0.125, 14.0, out);
  assert.equal(out.active, true);
  assert.ok(Math.abs(out.runDistanceS - 5.0) < 1e-5);
  assert.ok(Math.abs(out.lane - 1.25) < 1e-5);
  assert.ok(Math.abs(out.lean - (-0.15)) < 1e-5);
  assert.ok(Math.abs(out.deltaMeters - 9.0) < 1e-5);

  ghost.sample(0.3125, 8.5, out);
  assert.equal(out.active, true);
  assert.ok(Math.abs(out.runDistanceS - 12.5) < 1e-5);
  assert.ok(Math.abs(out.deltaMeters - (-4.0)) < 1e-5);

  // At and past end sample -> active=false, finished=true
  ghost.sample(1.0, 45.0, out);
  assert.equal(out.active, false);
  assert.equal(out.finished, true);
  assert.ok(Math.abs(out.runDistanceS - 40.0) < 1e-5);
  assert.ok(Math.abs(out.deltaMeters - 5.0) < 1e-5);

  // Omitting out reuses internal scratch object
  const a = ghost.sample(0.5, 20);
  const b = ghost.sample(0.625, 25);
  assert.equal(a, b);

  // stopPlayback() cleanly deactivates ghost
  ghost.stopPlayback();
  assert.equal(ghost.getActiveTarget(), null);
  ghost.sample(0.25, 10, out);
  assert.equal(out.active, false);
  assert.equal(out.finished, false);
});

test('2. Top-3 per-mode retention across runs, min samples & GHOST_MAX_SAMPLES cap', () => {
  const ghost = createGhostReplay({ readOnly: true });

  // Fewer than 4 samples rejected
  ghost.beginRecording({ mode: 'challenge', seed: 10 });
  ghost.record(0, 0, 1, 0);
  ghost.record(0.25, 10, 1, 0);
  ghost.record(0.25, 20, 1, 0);
  assert.equal(ghost.saveRecordedRun({ id: 'too-short', score: 9999 }), null);

  // Invalid mode rejected
  ghost.beginRecording({ mode: 'casual', seed: 11 });
  for (let i = 0; i < 5; i++) ghost.record(i === 0 ? 0 : 0.25, i * 10, 1, 0);
  assert.equal(ghost.saveRecordedRun({ id: 'casual-run', score: 9999 }), null);

  // Save 5 challenge runs + 4 express runs: strictly Top 3 per mode retained
  const chScores = [5000, 15000, 9000, 22000, 18000];
  for (let k = 0; k < chScores.length; k++) {
    ghost.beginRecording({ mode: 'challenge', seed: 100 + k, initialWeather: 'night' });
    for (let i = 0; i < 5; i++) ghost.record(i === 0 ? 0 : 0.25, i * 12, 1, 0);
    ghost.saveRecordedRun({ id: `ch-${k}`, score: chScores[k], at: 1700000000000 + k * 1000 });
  }
  const exScores = [1200, 2400, 1850, 900];
  for (let k = 0; k < exScores.length; k++) {
    ghost.beginRecording({ mode: 'express', seed: 700 + k, initialWeather: 'dusk' });
    const count = k === 1 ? GHOST_MAX_SAMPLES + 25 : 5;
    for (let i = 0; i < count; i++) ghost.record(i === 0 ? 0 : 0.25, i * 2, 2, 0);
    const saved = ghost.saveRecordedRun({ id: `ex-${k}`, score: exScores[k], at: 1700000010000 + k * 1000 });
    if (k === 1) assert.equal(saved.count, GHOST_MAX_SAMPLES);
  }

  assert.deepEqual(ghost.listRuns('challenge').map(r => r.score), [22000, 18000, 15000]);
  assert.deepEqual(ghost.listRuns('express').map(r => r.score), [2400, 1850, 1200]);
  assert.equal(ghost.listRuns().length, 6);
  assert.equal(ghost.getTopRun('challenge').score, 22000);
  assert.equal(ghost.getTopRun('express').score, 2400);
  assert.equal(ghost.getRun('ch-0'), null, 'outside top-3 challenge run should be pruned');
  assert.equal(ghost.getRun('ex-3'), null, 'outside top-3 express run should be pruned');
});

test('3. Persistence round-trip, direct payload playback, malformed rejection & clear()', t => {
  const mock = installMockStorage(t);
  const recorder = createGhostReplay({ readOnly: false });

  recorder.beginRecording({
    mode: 'express',
    seed: 555123,
    initialWeather: 'blizzard',
    autoWeather: false,
    weatherPhysicsPolicy: 'auto'
  });
  recorder.record(0, 0.04, 1.234, -0.0002);
  recorder.recordWeatherChange(0.5, 'dusk');
  recorder.record(0.25, 12.36, 1.567, 0.1236);
  recorder.record(0.25, 25.44, 2.004, -0.2344);
  recorder.record(0.25, 38.95, 2.499, 0.3456);
  const saved = recorder.saveRecordedRun({ id: 'exp-1', score: 3100, at: 1700000000123 });
  assert.ok(saved);
  assert.equal(mock.store.has(STORAGE_KEY), true);

  // Round-trip into a brand-new instance from localStorage
  const loader = createGhostReplay({ readOnly: false });
  const runs = loader.listRuns();
  assert.equal(runs.length, 1);
  assert.equal(runs[0].id, 'exp-1');
  assert.equal(runs[0].seed, 555123);
  assert.equal(runs[0].initialWeather, 'blizzard');

  const target = loader.startPlayback('exp-1');
  assert.ok(target);
  assert.equal(target.seed, 555123);
  assert.equal(loader.pollWeatherEvent(0.5), 'dusk');
  const mid = loader.sample(0.125, 10.0);
  assert.equal(mid.active, true);
  assert.ok(Math.abs(mid.runDistanceS - 6.2) < 1e-4);

  // Malformed payloads must fail cleanly
  const badPayloads = [
    null,
    undefined,
    'nonexistent-id',
    { v: 1, id: 'old', mode: 'challenge', score: 1000, count: 2, s: [0, 10], l: [1, 1], r: [0, 0] },
    { v: 2, id: 'bad score', mode: 'challenge', score: 1000, count: 2, s: [0, 10], l: [1, 1], r: [0, 0] },
    { v: 2, id: 'zero', mode: 'challenge', score: 0, count: 2, s: [0, 10], l: [1, 1], r: [0, 0] },
    { v: 2, id: 'mismatch', mode: 'challenge', score: 500, count: 3, s: [0, 10], l: [1, 1, 1], r: [0, 0, 0] },
    { v: 2, id: 'nan', mode: 'challenge', score: 500, count: 2, s: [0, NaN], l: [1, 1], r: [0, 0] }
  ];
  for (const bad of badPayloads) {
    assert.equal(loader.startPlayback(bad), null, `must reject payload: ${String(bad)}`);
  }

  // Valid object payload works directly
  const direct = loader.startPlayback({
    v: 2,
    id: 'direct-test',
    mode: 'challenge',
    score: 42000,
    at: 1700000000555,
    seed: 99999,
    initialWeather: 'night',
    autoWeather: true,
    weatherPhysicsPolicy: 'on',
    weatherTimeline: [{ t: 0.2, key: 'thunder' }],
    count: 2,
    s: [0, 50],
    l: [1, 2],
    r: [0, 0.2]
  });
  assert.ok(direct);
  assert.equal(direct.seed, 99999);
  assert.equal(loader.pollWeatherEvent(0.2), 'thunder');

  // clear() wipes memory and localStorage
  loader.clear();
  assert.equal(loader.listRuns().length, 0);
  assert.equal(loader.getActiveTarget(), null);
  assert.equal(mock.store.has(STORAGE_KEY), false);
});

test('4. readOnly mode NEVER touches localStorage across all lifecycle methods', t => {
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

  const ghost = createGhostReplay({ readOnly: true });
  assert.deepEqual(ghost.listRuns(), []);
  assert.equal(ghost.getTopRun('challenge'), null);

  ghost.beginRecording({ mode: 'challenge', seed: 12345, initialWeather: 'sunny' });
  ghost.record(0, 0, 1, 0);
  ghost.record(0.25, 10, 1.5, 0.05);
  ghost.record(0.25, 20, 2.0, 0.10);
  ghost.record(0.25, 30, 2.5, 0.15);
  const saved = ghost.saveRecordedRun({ id: 'ro-1', score: 88000 });
  assert.ok(saved);
  assert.ok(ghost.startPlayback('ro-1'));
  const sample = ghost.sample(0.125, 12);
  assert.equal(sample.active, true);
  assert.ok(Math.abs(sample.deltaMeters - 7) < 1e-5);
  ghost.clear();
  assert.equal(storageAccesses, 0, 'readOnly mode must have 0 localStorage accesses');
});
