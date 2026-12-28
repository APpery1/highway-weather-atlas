import test from 'node:test';
import assert from 'node:assert/strict';
import { createBeatDetector } from '../src/audio/beatDetector.js';

const DT = 1 / 60;

function assertFiniteState(state) {
  assert.deepEqual(Object.keys(state), [
    'beatPulse',
    'bassEnergy',
    'chorusIntensity',
    'chorusActive',
    'inBeatWindow',
    'beatCount',
    'bpmEstimate'
  ]);
  for (const key of ['beatPulse', 'bassEnergy', 'chorusIntensity', 'beatCount', 'bpmEstimate']) {
    assert.ok(Number.isFinite(state[key]), `${key} must be finite, got ${state[key]}`);
  }
  assert.ok(state.beatPulse >= 0 && state.beatPulse <= 1);
  assert.ok(state.bassEnergy >= 0 && state.bassEnergy <= 1);
  assert.ok(state.chorusIntensity >= 0 && state.chorusIntensity <= 1);
  assert.equal(typeof state.chorusActive, 'boolean');
  assert.equal(typeof state.inBeatWindow, 'boolean');
}

function fillKickFrame(bins, amp, floor = 18) {
  bins.fill(floor);
  for (let i = 0; i < 5; i++) {
    bins[i] = Math.min(255, Math.round(floor + amp * (1 - i * 0.08)));
  }
  for (let i = 5; i < 10; i++) {
    bins[i] = Math.min(255, Math.round(floor + amp * 0.25));
  }
}

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('inactive and silent inputs decay smoothly to zero and never trigger beats', () => {
  const detector = createBeatDetector();
  const stateRef = detector.getState();
  assertFiniteState(stateRef);

  // Loud kick frames while active=false must never trigger a beat
  const loudBins = new Uint8Array(32);
  for (let i = 0; i < 120; i++) {
    fillKickFrame(loudBins, i % 15 === 0 ? 235 : 0, 10);
    detector.update(loudBins, DT, false);
    assert.equal(detector.getState(), stateRef);
    assertFiniteState(stateRef);
  }
  assert.equal(stateRef.beatCount, 0);
  assert.equal(stateRef.beatPulse, 0);
  assert.equal(stateRef.bassEnergy, 0);
  assert.equal(stateRef.chorusIntensity, 0);
  assert.equal(stateRef.chorusActive, false);
  assert.equal(stateRef.inBeatWindow, false);

  // Seed non-zero state via injectBeat, then confirm monotonic smooth decay when inactive
  detector.injectBeat(1, 0.9, true);
  let prevPulse = stateRef.beatPulse;
  let prevBass = stateRef.bassEnergy;
  let prevChorus = stateRef.chorusIntensity;
  const countBefore = stateRef.beatCount;

  // Step 5 frames: values should be decaying smoothly (strictly between 0 and initial)
  for (let i = 0; i < 5; i++) {
    detector.update(loudBins, DT, false);
    assert.ok(stateRef.beatPulse < prevPulse && stateRef.beatPulse > 0);
    assert.ok(stateRef.bassEnergy < prevBass && stateRef.bassEnergy > 0);
    assert.ok(stateRef.chorusIntensity < prevChorus && stateRef.chorusIntensity > 0);
    prevPulse = stateRef.beatPulse;
    prevBass = stateRef.bassEnergy;
    prevChorus = stateRef.chorusIntensity;
  }

  // After ~2.5s inactive, all decayed values snap cleanly to 0 with no new beats
  for (let i = 0; i < 150; i++) {
    detector.update(loudBins, DT, false);
  }
  assertFiniteState(stateRef);
  assert.equal(stateRef.beatCount, countBefore);
  assert.equal(stateRef.beatPulse, 0);
  assert.equal(stateRef.bassEnergy, 0);
  assert.equal(stateRef.chorusIntensity, 0);
  assert.equal(stateRef.chorusActive, false);
  assert.equal(stateRef.inBeatWindow, false);

  // Active silence and defensive null/short buffers never trigger beats or NaN
  const silent = new Uint8Array(32);
  const shortBins = new Uint8Array(4);
  for (let i = 0; i < 60; i++) {
    detector.update(i % 3 === 0 ? null : i % 3 === 1 ? shortBins : silent, DT, true);
    assertFiniteState(stateRef);
  }
  assert.equal(stateRef.beatCount, countBefore);
  assert.equal(stateRef.beatPulse, 0);
  assert.equal(stateRef.bassEnergy, 0);
});

test('120 BPM periodic kicks trigger reliably, respect cooldown, and lock BPM near 120', () => {
  const detector = createBeatDetector();
  const bins = new Uint8Array(32);
  const state = detector.getState();

  // 4.5 s at 60 Hz (270 frames): kicks at frames 30, 60, 90, 120, 150, 180, 210, 240 (8 kicks)
  // Each kick has a 2-frame double-hit attack to verify cooldown prevents double triggering
  const triggerFrames = [];
  for (let f = 0; f < 270; f++) {
    const phase = f % 30;
    let amp = 0;
    if (f >= 30) {
      if (phase === 0) amp = 210;
      else if (phase === 1) amp = 235; // rapid re-rise inside cooldown window
      else if (phase === 2) amp = 160;
      else if (phase === 3) amp = 90;
      else if (phase === 4) amp = 40;
    }
    fillKickFrame(bins, amp, 16);

    const prevCount = state.beatCount;
    detector.update(bins, DT, true);
    if (state.beatCount > prevCount) {
      triggerFrames.push(f);
      assert.equal(state.beatPulse, 1);
      assert.equal(state.inBeatWindow, true);
    }
  }

  assert.equal(state.beatCount, 8);
  assert.equal(triggerFrames.length, 8);
  for (let i = 1; i < triggerFrames.length; i++) {
    const gapSec = (triggerFrames[i] - triggerFrames[i - 1]) * DT;
    assert.ok(gapSec >= 0.24, `cooldown violated: gap=${gapSec}s`);
    assert.ok(Math.abs(gapSec - 0.5) <= DT + 1e-6, `expected 0.5s beat spacing, got ${gapSec}s`);
  }
  assert.ok(
    Math.abs(state.bpmEstimate - 120) <= 2,
    `expected BPM near 120, got ${state.bpmEstimate}`
  );
  assertFiniteState(state);
});

test('steady flat energy and broadband noise do not spam false beats', () => {
  // 1. Flat constant high energy
  const flatDetector = createBeatDetector();
  const flatBins = new Uint8Array(32).fill(150);
  for (let f = 0; f < 240; f++) {
    flatDetector.update(flatBins, DT, true);
  }
  assert.equal(flatDetector.getState().beatCount, 0);
  assertFiniteState(flatDetector.getState());

  // 2. Steady broadband noise with realistic frame-to-frame jitter
  const jitterDetector = createBeatDetector();
  const jitterBins = new Uint8Array(32);
  const rng = makeRng(4242);
  for (let f = 0; f < 300; f++) {
    for (let i = 0; i < 32; i++) {
      jitterBins[i] = Math.round(120 + (rng() * 2 - 1) * 30);
    }
    jitterDetector.update(jitterBins, DT, true);
  }
  assert.equal(jitterDetector.getState().beatCount, 0);
  assertFiniteState(jitterDetector.getState());

  // 3. Full-range uncorrelated white noise (0..255)
  const whiteDetector = createBeatDetector();
  const whiteBins = new Uint8Array(32);
  const rng2 = makeRng(9001);
  for (let f = 0; f < 300; f++) {
    for (let i = 0; i < 32; i++) {
      whiteBins[i] = Math.floor(rng2() * 256);
    }
    whiteDetector.update(whiteBins, DT, true);
  }
  assert.ok(
    whiteDetector.getState().beatCount <= 1,
    `white noise spammed beats: ${whiteDetector.getState().beatCount}`
  );
  assertFiniteState(whiteDetector.getState());
});

test('inBeatWindow opens on beat, closes after 0.22s, and opens 0.11s pre-beat when BPM locked', () => {
  const detector = createBeatDetector();
  const bins = new Uint8Array(32);
  const state = detector.getState();

  // Feed 4 clean 120 BPM kicks (frames 30, 60, 90, 120) to lock BPM at 120 (period = 0.50s)
  for (let f = 0; f <= 120; f++) {
    const amp = f >= 30 && f % 30 === 0 ? 225 : 0;
    fillKickFrame(bins, amp, 14);
    detector.update(bins, DT, true);
  }
  assert.equal(state.beatCount, 4);
  assert.ok(Math.abs(state.bpmEstimate - 120) <= 1);
  assert.equal(state.inBeatWindow, true);

  // Now feed quiet frames after frame 120 and trace post-beat close + pre-beat open + miss close
  fillKickFrame(bins, 0, 14);

  // +0.15s (9 frames): still inside 0.22s post-beat grace window
  for (let k = 1; k <= 9; k++) detector.update(bins, DT, true);
  assert.equal(state.inBeatWindow, true);

  // +0.25s (6 more frames, total 15 frames): post-beat window closed, next beat still 0.25s away
  for (let k = 10; k <= 15; k++) detector.update(bins, DT, true);
  assert.equal(state.inBeatWindow, false);

  // +0.35s (6 more frames, total 21 frames): next beat 0.15s away (> 0.11s), still closed
  for (let k = 16; k <= 21; k++) detector.update(bins, DT, true);
  assert.equal(state.inBeatWindow, false);

  // +0.417s (4 more frames, total 25 frames): next beat 0.083s away (<= 0.11s), pre-beat window opens
  for (let k = 22; k <= 25; k++) detector.update(bins, DT, true);
  assert.equal(state.inBeatWindow, true);

  // +0.55s (8 more frames, total 33 frames): beat never arrived, window closes again
  for (let k = 26; k <= 33; k++) detector.update(bins, DT, true);
  assert.equal(state.inBeatWindow, false);
});

test('sustained high energy activates chorusActive after >= 2.0s and deactivates when energy drops', () => {
  const detector = createBeatDetector();
  const bins = new Uint8Array(32);
  const state = detector.getState();

  // Sustained high-energy chorus (~0.86 RMS, above 0.72 threshold)
  bins.fill(220);

  // After 1.8s (108 frames), chorusIntensity is high but chorusDuration < 2.0s -> not yet active
  for (let f = 0; f < 108; f++) {
    detector.update(bins, DT, true);
  }
  assert.ok(state.chorusIntensity > 0.72);
  assert.equal(state.chorusActive, false);

  // Continue up to 4.0s total (132 more frames): chorusActive must activate and stay latched
  for (let f = 0; f < 132; f++) {
    detector.update(bins, DT, true);
  }
  assert.equal(state.chorusActive, true);
  assert.ok(state.chorusIntensity > 0.8);

  // Even after a long chorus (another 5s), dropping energy should deactivate chorus cleanly
  for (let f = 0; f < 300; f++) {
    detector.update(bins, DT, true);
  }
  assert.equal(state.chorusActive, true);

  // Drop to quiet verse (~0.16 RMS) for 2.5s
  bins.fill(40);
  for (let f = 0; f < 150; f++) {
    detector.update(bins, DT, true);
  }
  assert.equal(state.chorusActive, false);
  assert.ok(state.chorusIntensity < 0.3);
  assertFiniteState(state);
});

test('injectBeat and reset are deterministic and immune to NaN/Inf inputs', () => {
  const detector = createBeatDetector();
  const state = detector.getState();

  // Explicit chorusActive=true
  detector.injectBeat(0.9, 0.8, true);
  assert.equal(state.beatPulse, 0.9);
  assert.equal(state.bassEnergy, 0.8);
  assert.equal(state.chorusIntensity, 0.85);
  assert.equal(state.chorusActive, true);
  assert.equal(state.inBeatWindow, true);
  assert.equal(state.beatCount, 1);

  // Omitting chorusActive leaves chorus state untouched
  detector.injectBeat(0.6, 0.5);
  assert.equal(state.beatPulse, 0.6);
  assert.equal(state.bassEnergy, 0.5);
  assert.equal(state.chorusActive, true);
  assert.equal(state.chorusIntensity, 0.85);
  assert.equal(state.beatCount, 2);

  // Explicit chorusActive=false clears chorus immediately
  detector.injectBeat(1, 0.85, false);
  assert.equal(state.chorusActive, false);
  assert.equal(state.chorusIntensity, 0);
  assert.equal(state.beatCount, 3);

  // Out-of-range and NaN/Inf inputs never corrupt state
  detector.injectBeat(NaN, Infinity, true);
  assertFiniteState(state);
  assert.equal(state.beatPulse, 1);
  assert.equal(state.bassEnergy, 0.85);

  detector.update([NaN, Infinity, -50, 999], NaN, true);
  assertFiniteState(state);
  detector.update([NaN, Infinity, -50, 999], Infinity, true);
  assertFiniteState(state);

  // reset() zeroes all buffers, timers, and state fields cleanly
  detector.reset();
  assertFiniteState(state);
  assert.equal(state.beatPulse, 0);
  assert.equal(state.bassEnergy, 0);
  assert.equal(state.chorusIntensity, 0);
  assert.equal(state.chorusActive, false);
  assert.equal(state.inBeatWindow, false);
  assert.equal(state.beatCount, 0);
  assert.equal(state.bpmEstimate, 0);

  // Detector continues functioning cleanly after reset
  const bins = new Uint8Array(32);
  for (let f = 0; f < 121; f++) {
    fillKickFrame(bins, f >= 30 && f % 30 === 0 ? 220 : 0, 15);
    detector.update(bins, DT, true);
  }
  assert.equal(state.beatCount, 4);
  assert.ok(Math.abs(state.bpmEstimate - 120) <= 1);
});
