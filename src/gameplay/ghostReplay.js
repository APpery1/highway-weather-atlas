// Deterministic High-Score Shadow Replay Recorder, Store & Playback Engine.
// Pure ES module, zero external dependencies, 100% zero-GC on per-tick hot paths.
// Strictly respects `readOnly` (never touches `localStorage` when `readOnly === true`).

export const GHOST_SAMPLE_DT = 0.25;
export const GHOST_MAX_SAMPLES = 1500;
export const SHADOW_MAX_PER_MODE = 3;
export const SHADOW_MAX_RUNS = SHADOW_MAX_PER_MODE * 2;
export const SHADOW_MAX_WEATHER_EVENTS = 64;

const STORAGE_KEY = 'highway-atlas-shadow-runs-v2';
const VALID_WEATHERS = new Set(['thunder', 'dusk', 'night', 'sunny', 'blizzard', 'smog']);
const VALID_POLICIES = new Set(['auto', 'on', 'off']);
const MIN_COMMIT_SAMPLES = 4;
const MIN_PLAYBACK_SAMPLES = 2;
const SAMPLE_EPS = 1e-9;

function round1(v) {
  const r = Math.round(v * 10) / 10;
  return r === 0 ? 0 : r;
}

function round2(v) {
  const r = Math.round(v * 100) / 100;
  return r === 0 ? 0 : r;
}

function round3(v) {
  const r = Math.round(v * 1000) / 1000;
  return r === 0 ? 0 : r;
}

function validWeather(key) {
  return typeof key === 'string' && VALID_WEATHERS.has(key) ? key : 'sunny';
}

function validPolicy(policy) {
  return typeof policy === 'string' && VALID_POLICIES.has(policy) ? policy : 'auto';
}

function validRunId(id) {
  return typeof id === 'string' && /^[a-z0-9_-]{1,48}$/i.test(id);
}

function validateRecord(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (raw.v !== 2) return null;
  if (!validRunId(raw.id)) return null;
  if (raw.mode !== 'challenge' && raw.mode !== 'express') return null;
  if (!Number.isSafeInteger(raw.score) || raw.score <= 0) return null;
  const at = Number.isSafeInteger(raw.at) && raw.at > 0 ? raw.at : 1;
  const seed = Number.isInteger(raw.seed) ? ((raw.seed >>> 0) || 1) : 1;
  const startS = typeof raw.startS === 'number' && Number.isFinite(raw.startS) ? round1(raw.startS) : 0;
  const initialWeather = validWeather(raw.initialWeather);
  const autoWeather = Boolean(raw.autoWeather);
  const weatherPhysicsPolicy = validPolicy(raw.weatherPhysicsPolicy);

  if (
    !Number.isSafeInteger(raw.count) ||
    raw.count < MIN_PLAYBACK_SAMPLES ||
    raw.count > GHOST_MAX_SAMPLES
  ) {
    return null;
  }
  const { s, l, r, count } = raw;
  if (!Array.isArray(s) || !Array.isArray(l) || !Array.isArray(r)) return null;
  if (s.length !== count || l.length !== count || r.length !== count) return null;
  for (let i = 0; i < count; i++) {
    if (
      typeof s[i] !== 'number' || !Number.isFinite(s[i]) ||
      typeof l[i] !== 'number' || !Number.isFinite(l[i]) ||
      typeof r[i] !== 'number' || !Number.isFinite(r[i])
    ) {
      return null;
    }
  }

  const timeline = [];
  if (Array.isArray(raw.weatherTimeline)) {
    const limit = Math.min(raw.weatherTimeline.length, SHADOW_MAX_WEATHER_EVENTS);
    for (let i = 0; i < limit; i++) {
      const ev = raw.weatherTimeline[i];
      if (!ev || typeof ev !== 'object') continue;
      if (typeof ev.t !== 'number' || !Number.isFinite(ev.t) || ev.t < 0) continue;
      if (typeof ev.key !== 'string' || !VALID_WEATHERS.has(ev.key)) continue;
      timeline.push({ t: round2(ev.t), key: ev.key });
    }
    timeline.sort((a, b) => a.t - b.t);
  }

  return {
    v: 2,
    id: raw.id,
    mode: raw.mode,
    score: raw.score,
    at,
    seed,
    startS,
    initialWeather,
    autoWeather,
    weatherPhysicsPolicy,
    weatherTimeline: timeline,
    count,
    s: s.slice(),
    l: l.slice(),
    r: r.slice()
  };
}

function summarize(rec) {
  return {
    id: rec.id,
    mode: rec.mode,
    score: rec.score,
    at: rec.at,
    seed: rec.seed,
    startS: rec.startS,
    initialWeather: rec.initialWeather,
    autoWeather: rec.autoWeather,
    weatherPhysicsPolicy: rec.weatherPhysicsPolicy,
    weatherEvents: rec.weatherTimeline.length,
    count: rec.count
  };
}

/**
 * Run-keyed deterministic Shadow Challenge recorder & playback interpolator.
 * Captures traffic PRNG seed + weather timeline + 4 Hz trajectory so challenging
 * any saved high-score run reproduces identical traffic & weather evolution.
 */
export function createGhostReplay({ readOnly = false } = {}) {
  const isReadOnly = Boolean(readOnly);

  // Preallocated recording buffers (100% zero-GC during driving).
  const recS = new Float32Array(GHOST_MAX_SAMPLES);
  const recLane = new Float32Array(GHOST_MAX_SAMPLES);
  const recLean = new Float32Array(GHOST_MAX_SAMPLES);
  const recWeatherT = new Float32Array(SHADOW_MAX_WEATHER_EVENTS);
  const recWeatherKeys = new Array(SHADOW_MAX_WEATHER_EVENTS).fill('');

  // Preallocated playback buffers (100% zero-GC during Shadow Challenge playback).
  const pbS = new Float32Array(GHOST_MAX_SAMPLES);
  const pbLane = new Float32Array(GHOST_MAX_SAMPLES);
  const pbLean = new Float32Array(GHOST_MAX_SAMPLES);

  const scratchSample = {
    active: false,
    runDistanceS: 0,
    lane: 1,
    lean: 0,
    deltaMeters: 0,
    finished: false
  };

  let loaded = false;
  let savedRuns = [];

  // Recording state
  let recMode = '';
  let recSeed = 1;
  let recStartS = 0;
  let recInitialWeather = 'sunny';
  let recAutoWeather = false;
  let recPolicy = 'auto';
  let recCount = 0;
  let recAccum = 0;
  let recWeatherCount = 0;

  // Active Shadow Challenge playback state
  let pbCount = 0;
  let activeTarget = null;
  let weatherCursor = 0;

  function sortAndTrimRuns() {
    const cmp = (a, b) => b.score - a.score || b.at - a.at || a.id.localeCompare(b.id);
    const challenge = savedRuns.filter(r => r.mode === 'challenge').sort(cmp).slice(0, SHADOW_MAX_PER_MODE);
    const express = savedRuns.filter(r => r.mode === 'express').sort(cmp).slice(0, SHADOW_MAX_PER_MODE);
    savedRuns = [...challenge, ...express].sort(cmp);
  }

  function ensureLoaded() {
    if (loaded) return;
    loaded = true;
    if (isReadOnly) return;
    try {
      const storage = globalThis.localStorage;
      if (!storage || typeof storage.getItem !== 'function') return;
      const raw = storage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      const seen = new Set();
      const valid = [];
      for (let i = 0; i < parsed.length; i++) {
        const rec = validateRecord(parsed[i]);
        if (!rec || seen.has(rec.id)) continue;
        seen.add(rec.id);
        valid.push(rec);
      }
      savedRuns = valid;
      sortAndTrimRuns();
    } catch {
      savedRuns = [];
    }
  }

  function persist() {
    if (isReadOnly) return;
    try {
      const storage = globalThis.localStorage;
      if (!storage || typeof storage.setItem !== 'function') return;
      storage.setItem(STORAGE_KEY, JSON.stringify(savedRuns));
    } catch {
      // Storage unavailable or quota exceeded: keep in-memory runs.
    }
  }

  function beginRecording({
    mode = 'challenge',
    seed = 1,
    startS = 0,
    initialWeather = 'sunny',
    autoWeather = false,
    weatherPhysicsPolicy = 'auto'
  } = {}) {
    recMode = mode === 'challenge' || mode === 'express' ? mode : '';
    recSeed = Number.isInteger(seed) ? ((seed >>> 0) || 1) : 1;
    recStartS = Number.isFinite(startS) ? round1(startS) : 0;
    recInitialWeather = validWeather(initialWeather);
    recAutoWeather = Boolean(autoWeather);
    recPolicy = validPolicy(weatherPhysicsPolicy);
    recCount = 0;
    recAccum = 0;
    recWeatherCount = 0;
  }

  function recordWeatherChange(runTime, weatherKey) {
    if (!recMode || recWeatherCount >= SHADOW_MAX_WEATHER_EVENTS) return;
    if (typeof weatherKey !== 'string' || !VALID_WEATHERS.has(weatherKey)) return;
    const t = Number.isFinite(runTime) && runTime >= 0 ? runTime : 0;
    if (recWeatherCount > 0 && recWeatherKeys[recWeatherCount - 1] === weatherKey && Math.abs(recWeatherT[recWeatherCount - 1] - t) < 0.05) {
      return;
    }
    recWeatherT[recWeatherCount] = t;
    recWeatherKeys[recWeatherCount] = weatherKey;
    recWeatherCount++;
  }

  function record(dt, runDistanceS, lane, lean) {
    if (!recMode) return;
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    const safeS = Number.isFinite(runDistanceS) ? runDistanceS : 0;
    const safeLane = Number.isFinite(lane) ? lane : 1;
    const safeLean = Number.isFinite(lean) ? lean : 0;

    if (recCount === 0) {
      recS[0] = safeS;
      recLane[0] = safeLane;
      recLean[0] = safeLean;
      recCount = 1;
      recAccum = 0;
      return;
    }

    if (safeDt <= 0 || recCount >= GHOST_MAX_SAMPLES) return;
    recAccum += safeDt;
    while (recAccum + SAMPLE_EPS >= GHOST_SAMPLE_DT && recCount < GHOST_MAX_SAMPLES) {
      recAccum -= GHOST_SAMPLE_DT;
      if (recAccum < 0) recAccum = 0;
      recS[recCount] = safeS;
      recLane[recCount] = safeLane;
      recLean[recCount] = safeLean;
      recCount++;
    }
  }

  function saveRecordedRun({ id, score, at = Date.now() } = {}) {
    ensureLoaded();
    if (!recMode) return null;
    if (recCount < MIN_COMMIT_SAMPLES) return null;
    const points = Math.round(score);
    if (!Number.isSafeInteger(points) || points <= 0) return null;
    const runId = validRunId(id) ? id : `run-${Math.trunc(at).toString(36)}-${recSeed.toString(36)}`;

    const sArr = new Array(recCount);
    const lArr = new Array(recCount);
    const rArr = new Array(recCount);
    for (let i = 0; i < recCount; i++) {
      sArr[i] = round1(recS[i]);
      lArr[i] = round2(recLane[i]);
      rArr[i] = round3(recLean[i]);
    }
    const timeline = new Array(recWeatherCount);
    for (let i = 0; i < recWeatherCount; i++) {
      timeline[i] = { t: round2(recWeatherT[i]), key: recWeatherKeys[i] };
    }

    const recordObj = {
      v: 2,
      id: runId,
      mode: recMode,
      score: points,
      at: Number.isSafeInteger(at) && at > 0 ? at : Date.now(),
      seed: recSeed,
      startS: recStartS,
      initialWeather: recInitialWeather,
      autoWeather: recAutoWeather,
      weatherPhysicsPolicy: recPolicy,
      weatherTimeline: timeline,
      count: recCount,
      s: sArr,
      l: lArr,
      r: rArr
    };

    const existingIdx = savedRuns.findIndex(r => r.id === runId);
    if (existingIdx >= 0) savedRuns[existingIdx] = recordObj;
    else savedRuns.push(recordObj);
    sortAndTrimRuns();

    const kept = savedRuns.some(r => r.id === runId);
    if (kept) persist();
    return kept ? summarize(recordObj) : null;
  }

  function listRuns(mode) {
    ensureLoaded();
    const out = [];
    for (let i = 0; i < savedRuns.length; i++) {
      const r = savedRuns[i];
      if (mode && r.mode !== mode) continue;
      out.push(summarize(r));
    }
    return out;
  }

  function getRun(id) {
    ensureLoaded();
    if (!validRunId(id)) return null;
    const found = savedRuns.find(r => r.id === id);
    return found ? { ...found, weatherTimeline: found.weatherTimeline.map(e => ({ ...e })) } : null;
  }

  function getTopRun(mode) {
    ensureLoaded();
    for (let i = 0; i < savedRuns.length; i++) {
      if (!mode || savedRuns[i].mode === mode) {
        const r = savedRuns[i];
        return { ...r, weatherTimeline: r.weatherTimeline.map(e => ({ ...e })) };
      }
    }
    return null;
  }

  function startPlayback(runOrId) {
    ensureLoaded();
    let rec = null;
    if (typeof runOrId === 'string') {
      rec = savedRuns.find(r => r.id === runOrId) || null;
    } else if (runOrId && typeof runOrId === 'object') {
      rec = validateRecord(runOrId);
    }
    if (!rec) {
      stopPlayback();
      return null;
    }

    for (let i = 0; i < rec.count; i++) {
      pbS[i] = rec.s[i];
      pbLane[i] = rec.l[i];
      pbLean[i] = rec.r[i];
    }
    pbCount = rec.count;
    weatherCursor = 0;
    activeTarget = {
      id: rec.id,
      mode: rec.mode,
      score: rec.score,
      at: rec.at,
      seed: rec.seed,
      startS: rec.startS,
      initialWeather: rec.initialWeather,
      autoWeather: rec.autoWeather,
      weatherPhysicsPolicy: rec.weatherPhysicsPolicy,
      weatherTimeline: rec.weatherTimeline
    };
    return activeTarget;
  }

  function stopPlayback() {
    pbCount = 0;
    weatherCursor = 0;
    activeTarget = null;
  }

  function pollWeatherEvent(runTime) {
    if (!activeTarget) return null;
    const tl = activeTarget.weatherTimeline;
    if (!tl || weatherCursor >= tl.length) return null;
    let nextKey = null;
    while (weatherCursor < tl.length && tl[weatherCursor].t <= runTime + 1e-6) {
      nextKey = tl[weatherCursor].key;
      weatherCursor++;
    }
    return nextKey;
  }

  function sample(runTime, currentRunDistanceS, out = scratchSample) {
    const target = out && typeof out === 'object' ? out : scratchSample;
    const curS = Number.isFinite(currentRunDistanceS) ? currentRunDistanceS : 0;

    if (!activeTarget || pbCount < MIN_PLAYBACK_SAMPLES || !Number.isFinite(runTime) || runTime < 0) {
      target.active = false;
      target.runDistanceS = 0;
      target.lane = 1;
      target.lean = 0;
      target.deltaMeters = 0;
      target.finished = false;
      return target;
    }

    const pos = runTime / GHOST_SAMPLE_DT;
    const idx = Math.floor(pos);
    const lastIdx = pbCount - 1;

    if (idx >= lastIdx) {
      const endS = pbS[lastIdx];
      target.active = false;
      target.runDistanceS = endS;
      target.lane = pbLane[lastIdx];
      target.lean = pbLean[lastIdx];
      target.deltaMeters = curS - endS;
      target.finished = true;
      return target;
    }

    const frac = pos - idx;
    const ghostS = pbS[idx] + (pbS[idx + 1] - pbS[idx]) * frac;
    const ghostLane = pbLane[idx] + (pbLane[idx + 1] - pbLane[idx]) * frac;
    const ghostLean = pbLean[idx] + (pbLean[idx + 1] - pbLean[idx]) * frac;

    target.active = true;
    target.runDistanceS = ghostS;
    target.lane = ghostLane;
    target.lean = ghostLean;
    target.deltaMeters = curS - ghostS;
    target.finished = false;
    return target;
  }

  function getActiveTarget() {
    return activeTarget;
  }

  function clear() {
    loaded = true;
    savedRuns = [];
    stopPlayback();
    recCount = 0;
    recAccum = 0;
    recWeatherCount = 0;
    if (!isReadOnly) {
      try {
        const storage = globalThis.localStorage;
        if (storage && typeof storage.removeItem === 'function') {
          storage.removeItem(STORAGE_KEY);
        }
      } catch {
        // Ignore storage restrictions.
      }
    }
  }

  return {
    beginRecording,
    recordWeatherChange,
    record,
    saveRecordedRun,
    listRuns,
    getRun,
    getTopRun,
    startPlayback,
    stopPlayback,
    pollWeatherEvent,
    sample,
    getActiveTarget,
    clear
  };
}
