// Real-time audio beat detector for 32-bin WebAudio FFT spectra (zero-GC hot path).

const BIN_COUNT = 32;
const KICK_BIN_COUNT = 5; // bins[0..4]: low-frequency kick band
const FLUX_BIN_COUNT = 12; // bins[0..11]: low/mid-kick spectral flux band
const HISTORY_SIZE = 43; // ~0.72 s sliding baseline at 60 Hz
const INTERVAL_HISTORY_SIZE = 4;
const INV_255 = 1 / 255;
const EPSILON = 1e-4;
const MAX_DT = 0.1;

// Spectral flux weights emphasizing sub-bass & kick punch (bins 0..11)
const FLUX_WEIGHTS = new Float32Array([
  1.0, 1.0, 0.9, 0.75, 0.65,
  0.45, 0.35, 0.25, 0.2, 0.15, 0.12, 0.1
]);
let FLUX_WEIGHT_SUM = 0;
for (let i = 0; i < FLUX_BIN_COUNT; i++) FLUX_WEIGHT_SUM += FLUX_WEIGHTS[i];
const INV_FLUX_WEIGHT_SUM = 1 / FLUX_WEIGHT_SUM;

const MIN_BPM = 60;
const MAX_BPM = 200;
// Accept slightly jittered inter-beat intervals around 60..200 BPM (0.30..1.00 s)
const MIN_VALID_INTERVAL_SEC = 0.24;
const MAX_VALID_INTERVAL_SEC = 1.15;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function finitePositive(value, fallback) {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function finiteNonNeg(value, fallback) {
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

/**
 * Creates a zero-GC beat detector operating on 32-bin Uint8Array FFT frames.
 *
 * Sync window (`inBeatWindow`) covers ±110 ms around locked beats:
 * - Post-beat grace window: opens for `windowSec` (default 0.22 s) on every detected/injected beat.
 * - Pre-beat phase prediction: when `bpmEstimate > 0` and music is active, opens up to
 *   `preBeatWindowSec` (default 0.11 s) before the next predicted beat arrival.
 */
export function createBeatDetector(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};

  const cooldownSec = finitePositive(opts.cooldownSec, 0.24);
  const windowSec = finitePositive(opts.windowSec, 0.22);
  const preBeatWindowSec = finiteNonNeg(opts.preBeatWindowSec, 0.11);
  const sensitivity = finitePositive(opts.sensitivity, 2.1);
  const stdWeight = finiteNonNeg(opts.stdWeight, 1.15);
  const fluxFloor = finiteNonNeg(opts.fluxFloor, 0.022);
  const minKickEnergy = finiteNonNeg(opts.minKickEnergy, 0.12);
  const pulseDecayRate = finitePositive(opts.pulseDecayRate, 7.5);
  const inactiveDecayRate = finitePositive(opts.inactiveDecayRate, 6.0);
  const bassAttackSec = finitePositive(opts.bassAttackSec, 0.03);
  const bassReleaseSec = finitePositive(opts.bassReleaseSec, 0.14);
  const chorusThreshold = clamp(finiteNonNeg(opts.chorusThreshold, 0.72), 0.05, 0.99);
  const chorusMinDuration = finitePositive(opts.chorusMinDuration, 2.0);
  const chorusMaxDuration = Math.max(
    chorusMinDuration,
    finitePositive(opts.chorusMaxDuration, chorusMinDuration + 0.5)
  );
  const chorusAttackSec = finitePositive(opts.chorusAttackSec, 0.35);
  const chorusReleaseSec = finitePositive(opts.chorusReleaseSec, 0.9);
  const chorusDecayRate = finitePositive(opts.chorusDecayRate, 1.5);
  const warmupFrames = Math.max(
    1,
    Math.min(HISTORY_SIZE, Math.trunc(finiteNonNeg(opts.warmupFrames, 10)))
  );

  // Preallocated ring buffers (zero heap allocation after construction)
  const prevBins = new Float32Array(BIN_COUNT);
  const fluxHistory = new Float32Array(HISTORY_SIZE);
  const intervalHistory = new Float32Array(INTERVAL_HISTORY_SIZE);

  // Preallocated output state object (mutated in-place)
  const state = {
    beatPulse: 0,
    bassEnergy: 0,
    chorusIntensity: 0,
    chorusActive: false,
    inBeatWindow: false,
    beatCount: 0,
    bpmEstimate: 0
  };

  let fluxWriteIdx = 0;
  let fluxCount = 0;
  let intervalWriteIdx = 0;
  let intervalCount = 0;
  let primed = false;
  let hasBeatOnce = false;

  let beatPulse = 0;
  let bassEnergy = 0;
  let chorusIntensity = 0;
  let chorusDuration = 0;
  let beatWindowRemaining = 0;
  let cooldownRemaining = 0;
  let timeSinceLastBeat = 0;
  let beatCount = 0;
  let bpmEstimate = 0;

  function syncState(inBeatWindow) {
    state.beatPulse = Number.isFinite(beatPulse) ? clamp(beatPulse, 0, 1) : 0;
    state.bassEnergy = Number.isFinite(bassEnergy) ? clamp(bassEnergy, 0, 1) : 0;
    state.chorusIntensity = Number.isFinite(chorusIntensity) ? clamp(chorusIntensity, 0, 1) : 0;
    state.chorusActive = chorusDuration >= chorusMinDuration;
    state.inBeatWindow = !!inBeatWindow;
    state.beatCount = beatCount;
    state.bpmEstimate = Number.isFinite(bpmEstimate) ? bpmEstimate : 0;
    return state;
  }

  function recordInterval(intervalSec) {
    if (intervalSec < MIN_VALID_INTERVAL_SEC || intervalSec > MAX_VALID_INTERVAL_SEC) return;
    intervalHistory[intervalWriteIdx] = intervalSec;
    intervalWriteIdx = (intervalWriteIdx + 1) & 3;
    if (intervalCount < INTERVAL_HISTORY_SIZE) intervalCount++;

    if (intervalCount >= 2) {
      let sum = 0;
      for (let i = 0; i < intervalCount; i++) sum += intervalHistory[i];
      const avg = sum / intervalCount;
      if (avg > 0) {
        bpmEstimate = clamp(60 / avg, MIN_BPM, MAX_BPM);
      }
    }
  }

  function update(bins, dt, active) {
    const safeDt = Number.isFinite(dt) ? clamp(dt, 0, MAX_DT) : 0;
    if (safeDt <= 0) {
      return state;
    }

    // Advance timers & smooth pulse decay regardless of active state
    cooldownRemaining = cooldownRemaining > safeDt ? cooldownRemaining - safeDt : 0;
    beatWindowRemaining = beatWindowRemaining > safeDt ? beatWindowRemaining - safeDt : 0;
    if (hasBeatOnce) {
      timeSinceLastBeat += safeDt;
    }

    beatPulse *= Math.exp(-safeDt * pulseDecayRate);
    if (beatPulse < EPSILON) beatPulse = 0;

    if (!active) {
      // Smoothly decay all energies and timers to zero; never trigger beats while inactive
      const inactiveDecay = Math.exp(-safeDt * inactiveDecayRate);
      bassEnergy *= inactiveDecay;
      if (bassEnergy < EPSILON) bassEnergy = 0;

      chorusIntensity *= inactiveDecay;
      if (chorusIntensity < EPSILON) chorusIntensity = 0;

      chorusDuration = Math.max(0, chorusDuration - safeDt * chorusDecayRate);
      if (chorusDuration < EPSILON) chorusDuration = 0;

      // Re-prime spectral delta baseline on next active frame to avoid resume transient spikes
      primed = false;
      return syncState(beatWindowRemaining > 0);
    }

    // Defensive read of 32-bin FFT buffer (handles null/short/corrupt inputs)
    const hasBins = bins != null && typeof bins.length === 'number';
    const binLen = hasBins ? (bins.length < BIN_COUNT ? bins.length : BIN_COUNT) : 0;

    let kickSumSq = 0;
    let totalSumSq = 0;
    let fluxAccum = 0;

    for (let i = 0; i < BIN_COUNT; i++) {
      const raw = i < binLen ? bins[i] : 0;
      const norm = Number.isFinite(raw) ? clamp(raw, 0, 255) * INV_255 : 0;

      totalSumSq += norm * norm;
      if (i < KICK_BIN_COUNT) {
        kickSumSq += norm * norm;
      }
      if (i < FLUX_BIN_COUNT && primed) {
        const diff = norm - prevBins[i];
        if (diff > 0) {
          fluxAccum += diff * FLUX_WEIGHTS[i];
        }
      }
      prevBins[i] = norm;
    }

    const kickEnergy = Math.sqrt(kickSumSq / KICK_BIN_COUNT);
    const overallRms = Math.sqrt(totalSumSq / BIN_COUNT);
    const flux = primed ? fluxAccum * INV_FLUX_WEIGHT_SUM : 0;

    // Smooth bassEnergy (fast attack, smooth visual release)
    const bassTau = kickEnergy > bassEnergy ? bassAttackSec : bassReleaseSec;
    const bassAlpha = 1 - Math.exp(-safeDt / bassTau);
    bassEnergy += (kickEnergy - bassEnergy) * bassAlpha;
    if (bassEnergy < EPSILON) bassEnergy = 0;

    // Smooth chorusIntensity (attack ~0.35s, release ~0.9s) and accumulate chorusDuration
    const chorusTau = overallRms > chorusIntensity ? chorusAttackSec : chorusReleaseSec;
    const chorusAlpha = 1 - Math.exp(-safeDt / chorusTau);
    chorusIntensity += (overallRms - chorusIntensity) * chorusAlpha;
    if (chorusIntensity < EPSILON) chorusIntensity = 0;

    if (chorusIntensity > chorusThreshold) {
      chorusDuration = Math.min(chorusMaxDuration, chorusDuration + safeDt);
    } else {
      chorusDuration = Math.max(0, chorusDuration - safeDt * chorusDecayRate);
      if (chorusDuration < EPSILON) chorusDuration = 0;
    }

    // Evaluate beat onset against prior 43-frame sliding mean + standard deviation baseline
    let triggered = false;
    if (primed && fluxCount >= warmupFrames && cooldownRemaining <= 1e-6 && kickEnergy >= minKickEnergy) {
      let fluxSum = 0;
      for (let i = 0; i < fluxCount; i++) fluxSum += fluxHistory[i];
      const fluxMean = fluxSum / fluxCount;

      let varSum = 0;
      for (let i = 0; i < fluxCount; i++) {
        const d = fluxHistory[i] - fluxMean;
        varSum += d * d;
      }
      const fluxStd = fluxCount > 1 ? Math.sqrt(varSum / fluxCount) : 0;

      const threshold = fluxMean * sensitivity + fluxStd * stdWeight + fluxFloor;
      if (flux > threshold) {
        triggered = true;
      }
    }

    // Push current flux into ring buffer after threshold evaluation so peaks don't mask themselves
    if (primed) {
      fluxHistory[fluxWriteIdx] = flux;
      fluxWriteIdx = (fluxWriteIdx + 1) % HISTORY_SIZE;
      if (fluxCount < HISTORY_SIZE) fluxCount++;
    } else {
      primed = true;
    }

    if (triggered) {
      if (hasBeatOnce) {
        recordInterval(timeSinceLastBeat);
      }
      hasBeatOnce = true;
      timeSinceLastBeat = 0;
      beatCount++;
      beatPulse = 1;
      beatWindowRemaining = windowSec;
      cooldownRemaining = cooldownSec;
    }

    // Sync window: post-beat grace window OR pre-beat phase prediction when BPM is locked
    let inPreBeatWindow = false;
    if (bpmEstimate > 0 && hasBeatOnce && preBeatWindowSec > 0) {
      const beatPeriod = 60 / bpmEstimate;
      if (timeSinceLastBeat > 0 && timeSinceLastBeat <= beatPeriod + EPSILON) {
        const timeToNextBeat = beatPeriod - timeSinceLastBeat;
        if (timeToNextBeat <= preBeatWindowSec) {
          inPreBeatWindow = true;
        }
      }
    }

    return syncState(beatWindowRemaining > 0 || inPreBeatWindow);
  }

  function getState() {
    return state;
  }

  function injectBeat(pulse = 1, energy = 0.85, chorusActive) {
    beatPulse = Number.isFinite(pulse) ? clamp(pulse, 0, 1) : 1;
    bassEnergy = Number.isFinite(energy) ? clamp(energy, 0, 1) : 0.85;
    beatWindowRemaining = windowSec;
    beatCount++;

    if (typeof chorusActive === 'boolean') {
      if (chorusActive) {
        chorusIntensity = 0.85;
        chorusDuration = chorusMaxDuration;
      } else {
        chorusIntensity = 0;
        chorusDuration = 0;
      }
    }

    return syncState(true);
  }

  function reset() {
    prevBins.fill(0);
    fluxHistory.fill(0);
    intervalHistory.fill(0);
    fluxWriteIdx = 0;
    fluxCount = 0;
    intervalWriteIdx = 0;
    intervalCount = 0;
    primed = false;
    hasBeatOnce = false;

    beatPulse = 0;
    bassEnergy = 0;
    chorusIntensity = 0;
    chorusDuration = 0;
    beatWindowRemaining = 0;
    cooldownRemaining = 0;
    timeSinceLastBeat = 0;
    beatCount = 0;
    bpmEstimate = 0;

    return syncState(false);
  }

  return { update, getState, injectBeat, reset };
}
