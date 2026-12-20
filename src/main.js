import * as T from 'three';
import { getBikeLivery, getHelmetSkin, loadCustomization, normalizeCustomization, saveCustomization, LAOSJI } from './config/customization.js';
import { createChallengeRecord } from './config/achievements.js';
import { createWeatherMachine } from './config/weather.js';
import { frameUniforms, syncWeather } from './graphics/mrtMaterials.js';
import { createPipeline } from './graphics/postPipeline.js';
import { createCityTextures, createRoadTextures } from './graphics/textures.js';
import { createSkyWeather } from './world/skyWeather.js';
import { createPelicanBike } from './entities/pelicanBike.js';
import { createTrafficSystem, sweptOverlap } from './entities/traffic.js';
import { createExplosionSystem, CRASH_TIME } from './entities/explosion.js';
import { createViaductSystem } from './world/viaduct.js';
import { createCityscapeSystem } from './world/cityscape.js';
import { CHUNK_LENGTH, ROUTE_CHUNKS, TUNNEL, RAMP, LANE_COUNT, laneOffset, sampleLane, sampleTrack, roadCrown, getShelterAmount } from './world/trackMath.js';
import { createSoundEngine } from './audio/soundEngine.js';
import { createRadioPlayer } from './audio/radioPlayer.js';
import defaultTrackUrl from './assets/audio/internationale.mp3';
import { createCloud } from './platform/toy.js';
import { createHUD } from './ui/hud.js';

const $ = id => document.getElementById(id);
const isLocalHost = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/.test(location.hostname) || location.protocol === 'file:';
const debugRequested = new URLSearchParams(location.search).get('debug') === '1';
const debug = isLocalHost && debugRequested;
const QUALITY_KEY = 'highway-atlas-quality-v1';
function initialQuality() {
  if (debug) return 'high';
  try {
    const saved = localStorage.getItem(QUALITY_KEY);
    if (saved === 'high' || saved === 'standard') return saved;
  } catch { /* Storage may be disabled in an embedded game. */ }
  return window.matchMedia('(hover: none) and (pointer: coarse), (max-width: 900px)').matches ? 'standard' : 'high';
}
const sdk = window.toy;
const abort = new AbortController();
const on = (el, name, fn) => el.addEventListener(name, fn, { signal: abort.signal });
let consoleErrors = 0, pageErrors = 0, webglErrors = 0;
const originalError = console.error;
if (debug) {
  console.error = (...args) => { consoleErrors++; originalError.apply(console, args); };
  on(window, 'error', () => pageErrors++);
  on(window, 'unhandledrejection', () => pageErrors++);
}
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const BASE_MAX_SPEED = 220;
const OVERDRIVE_STEP_KMH = 10;
const OVERDRIVE_ACCEL_STEP = .05;
const MAX_OVERDRIVE_STACKS = 13;
const OVERLOAD_SECONDS = 2;
const OVERLOAD_ACCEL_MULT = 1.4;
const OVERLOAD_INFERNO_KMH = 400;
const SPEED_SAFETY_LIMIT = 1200;
const TITLE_SPEED = 72;
const TITLE_DURATION = .55;
const COCKPIT_ENTRY = .16;

function boot() {
  const canvas = $('observatory');
  const renderer = new T.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
  const gl = renderer.getContext(), scene = new T.Scene(), fx = new T.Scene(), u = frameUniforms();
  const machine = createWeatherMachine(), s = machine.state;
  const camera = new T.PerspectiveCamera(48, 1, u.uClip.value.x, u.uClip.value.y);
  const pipeline = createPipeline(renderer, u), sky = createSkyWeather(renderer, scene, fx, u);
  let qualityTier = initialQuality();
  applyQuality();
  const textures = createRoadTextures(renderer), viaduct = createViaductSystem(scene, fx, u, textures);
  const cityTextures = createCityTextures(renderer), cityscape = createCityscapeSystem(scene, fx, u, cityTextures);
  const bike = createPelicanBike(scene, fx, u);
  const traffic = createTrafficSystem(scene, fx, u), explosion = createExplosionSystem(scene, fx, u);
  const radio = createRadioPlayer({ defaultTrackUrl, debug: debugRequested });
  const sound = createSoundEngine(radio);
  sound.setPaused(true, false, document.hidden);

  const shots = [
    { eye: [.95, 2.05, 5.15], focus: [-.08, 1.32, -8.5], fov: 48, maxFov: 66, odFov: 75, drop: .22, label: '追尾纵深' },
    { eye: [3.95, 1.48, 2.35], focus: [-.15, 1.08, -.55], fov: 41, maxFov: 50, odFov: 56, drop: 0, label: '电影侧后方' },
    { eye: [1.55, .72, 3.65], focus: [.18, 1.15, -6], fov: 58, maxFov: 72, odFov: 80, drop: .14, label: '低机位狂飙' },
    { label: '第一人称', fov: 62, maxFov: 76, odFov: 84, drop: 0, firstPerson: true }
  ];
  const themeNames = { open: '观景高架', cableBridge: '云江斜拉桥', bayTunnel: '海湾隧道', spiralRamp: '双层螺旋立交', barrier: '弧形声屏障' };

  const painterly = false;
  let titleOpen = true, titleTransition = 1, titleRemaining = 0, runOriginS = 0;
  let rotateBlocked = false, garageOpen = false, radioModalOpen = false;
  let previewWidth = 1, previewHeight = 1;
  let preset = 0, speed = TITLE_SPEED, paused = false, tabHidden = document.hidden, time = 0, yaw = 0, pitch = 0, fps = 0;
  let distanceS = 0, lane = 1, targetLane = 1, laneVelocity = 0, lean = 0, steer = 0, braking = false, throttling = false, shotSide = 1;
  let steerHoldDir = 0, steerHoldTime = 0, lastLaneSound = -Infinity;
  let previousS = distanceS, previousLane = lane, previousLean = lean, previousSteer = steer;
  let jointTime = -Infinity;
  let gameMode = 'casual', crashing = false, crashElapsed = 0, invulnerability = 0, culprit = 0;
  let challengeGameOver = false, settlementDelay = 0, settlementOpen = false;
  let collisionCount = 0, nearMissCount = 0, combo = 0, bestCombo = 0, comboUntil = 0;
  const record = createChallengeRecord({ readOnly: debug, local: !sdk });
  let score = 0, previousBestScore = record.best, finalScore = 0, isNewBest = false;
  let earnedThisRun = false, rewardUntil = 0;
  let cruiseScore = 0, dodgeScore = 0, nearMissScore = 0, runPeakSpeed = speed, runPeakOverdrive = 0;
  let extremeDodgeCount = 0, lastDodgeGrade = '';
  let overdriveStacks = 0, overdrivePulse = 0, currentMaxSpeed = BASE_MAX_SPEED, accelMultiplier = 1;
  let overloadTimer = 0, overloadChain = 0, overloadBrake = false, overloadInferno = false;
  let eventGrade = '', fovRelease = 0;
  const pendingDodge = { serial: 0, ttc: 0, gap: 0, wasAtCap: false, speedAtStart: 0, expiresAt: 0 };
  let eventText = '', eventUntil = 0, flashLevel = 0;
  let prevFlash = 0, lastThunderTime = -10;
  const flash = $('impactFlash');
  let last = 0, accumulator = 0, frameId = 0, hudTime = -1, dirty = true, ticked = false;
  const stepSize = 1 / 60, maxLean = T.MathUtils.degToRad(22);
  const track = sampleLane(distanceS, lane), view = sampleLane(distanceS, lane);
  let adaptedLuma = environmentLuma();
  const darkRate = 1 - Math.exp(-stepSize / .75), lightRate = 1 - Math.exp(-stepSize / .65);
  const exposureRate = 1 - Math.exp(-stepSize / .08);
  const cameraFrame = sampleTrack(0), cameraDelta = new T.Vector3();
  const origin = u.uOriginOffset.value, delta = new T.Vector3(), focus = new T.Vector3();

  const titleEye = new T.Vector3(), titleAim = new T.Vector3();

  // Preallocated view/audio state containers for zero per-frame allocations
  const audioFrame = {
    speedKmh: speed,
    distanceS,
    throttle: false,
    braking: false,
    overload: 0, overloadThrust: 0, overloadExtreme: false, overloadBraking: false,
    crashing: false,
    sectionTheme: track.zone,
    shelter: track.shelter,
    weather: s,
    cameraPreset: preset
  };
  const hudView = {
    qualityTier,
    weatherKey: s.weatherKey,
    weatherDescription: s.description,
    transitioning: s.transitioning,
    transitionProgress: s.transitionProgress,
    gameMode,
    crashing,
    challengeGameOver,
    settlementOpen,
    crashRemaining: 0,
    invulnerability,
    paused,
    speed,
    distanceS,
    sectionLabel: themeNames[track.zone],
    lane,
    targetLane,
    nearMissCount,
    combo,
    bestCombo,
    score, bestScore: record.best, finalScore, isNewBest, earnedThisRun, rewardActive: false,
    cruiseScore, dodgeScore, nearMissScore,
    peakSpeed: runPeakSpeed, peakOverdrive: runPeakOverdrive,
    extremeDodgeCount,
    overdriveStacks, currentMaxSpeed, isAtCurrentCap: false, eventGrade,
    overloadTimer, overloadDuration: OVERLOAD_SECONDS, overloadChain, overloadExtreme: false, overloadBraking: false, scoreMultiplier: 1,
    eventText,
    eventActive: false,
    fps,
    cameraPreset: preset,
    cameraLabel: shots[preset].label,
    audioMuted: false,
    radioEnabled: false,
    gear: 1
  };

  const telemetry = { gear: 1, rpmNorm: 0, overdriveStacks: 0 };
  function updateRider(dt) {
    syncAudioFrame();
    sound.update(dt, audioFrame);
    sound.getState(telemetry);
    telemetry.overdriveStacks = overdriveStacks;
    bike.update(dt, time, speed, laneVelocity, braking, s, throttling, telemetry);
  }

  function syncAudioFrame() {
    audioFrame.speedKmh = speed;
    audioFrame.distanceS = distanceS;
    audioFrame.throttle = throttling;
    audioFrame.braking = braking;
    const inferno = isOverloadExtreme();
    audioFrame.overload = inferno ? 1 : 0;
    audioFrame.overloadThrust = overloadTimer > 0 && !inferno ? 1 : 0;
    audioFrame.overloadExtreme = inferno;
    audioFrame.overloadBraking = overloadBrake;
    audioFrame.crashing = crashing || challengeGameOver;
    audioFrame.sectionTheme = track.zone;
    audioFrame.shelter = track.shelter;
    audioFrame.weather = s;
    audioFrame.cameraPreset = preset;
  }

  function applyQuality() {
    pipeline.setQuality(qualityTier);
    sky.setQualityScale(qualityTier === 'standard' ? .6 : 1);
  }
  function setQuality(tier) {
    if (tier !== 'high' && tier !== 'standard') throw new RangeError('未知画面品质');
    if (qualityTier === tier) return;
    qualityTier = tier;
    applyQuality();
    resize();
    syncHud();
    if (!debug) {
      try { localStorage.setItem(QUALITY_KEY, tier); } catch { /* Keep the session choice. */ }
    }
  }
  function environmentLuma() {
    const daylight = .78 * Math.max(s.day, s.sunsetAmount * .72) + .14 * s.snowCover;
    return clamp(.18 + daylight * (1 - .84 * track.shelter), .15, 1);
  }
  function resetEyeAdapt() {
    adaptedLuma = environmentLuma();
    u.uExposure.value = 1;
  }
  function eyeAdapt() {
    const envLuma = environmentLuma();
    adaptedLuma += (envLuma - adaptedLuma) * (envLuma < adaptedLuma ? darkRate : lightRate);
    const targetExposure = clamp(Math.pow(envLuma / Math.max(adaptedLuma, .12), .34), .76, 1.32);
    // Dampen the bright overshoot and ease the small interior lift in with the pupil.
    const response = 1 + (targetExposure - 1) * (targetExposure > 1 ? .78 : 1) + .055 * track.shelter;
    u.uExposure.value += (response - u.uExposure.value) * exposureRate;
  }
  function setWeather(key, instant = false) {
    machine.setWeather(key, instant);
    if (instant) resetEyeAdapt();
    dirty = true;
  }
  function setPainterly() { /* Legacy debug calls no longer change the render path. */ }
  function isAtCurrentCap() {
    return !crashing && !challengeGameOver && speed >= currentMaxSpeed - 1;
  }
  function isOverloadExtreme() {
    return overloadTimer > 0 && !crashing && !challengeGameOver && speed >= OVERLOAD_INFERNO_KMH - .5;
  }
  function scoreMultiplier() { return gameMode === 'challenge' && isOverloadExtreme() ? 2 : 1; }
  function canDrive() {
    return !titleOpen && !titleRemaining && !paused && !radioModalOpen && !tabHidden && !rotateBlocked &&
      !crashing && !challengeGameOver && !hud.isPauseMenuOpen() && !hud.isGuideOpen();
  }
  function setOverloadBrake(active) {
    if (active === overloadBrake) return;
    overloadBrake = active;
    u.uOverloadBrake.value = active ? 1 : 0;
    if (active) sound.playOverloadBrake();
    dirty = true;
  }
  function triggerOverload() {
    if (!canDrive()) return false;
    if (!overdriveStacks) {
      notify('过载层数不足 · 满速极限避让充能');
      return false;
    }
    applyStacks(overdriveStacks - 1);
    overloadTimer = OVERLOAD_SECONDS;
    overloadChain++;
    const inferno = isOverloadExtreme();
    overloadInferno = inferno;
    u.uOverloadExtreme.value = inferno ? 1 : 0;
    if (inferno) {
      u.uOverloadPulse.value = 1;
      u.uOverload.value = Math.max(u.uOverload.value, .45);
      sound.playOverloadIgnite(true);
    } else {
      u.uOverloadThrustPulse.value = 1;
      u.uOverloadThrust.value = Math.max(u.uOverloadThrust.value, .55);
      sound.playOverloadThrust();
    }
    setOverloadBrake(hud.getInputs().brake);
    return true;
  }
  // Count the last powered tick (including encounters) before the fuse goes out.
  function advanceOverload() {
    if (overloadTimer > 0) {
      overloadTimer -= stepSize;
      if (overloadTimer <= 1e-9) {
        overloadTimer = overloadChain = 0;
        overloadInferno = false;
        setOverloadBrake(false);
        dirty = true;
      }
    }
    const burning = overloadTimer > 0;
    const inferno = isOverloadExtreme();
    if (inferno && !overloadInferno) {
      u.uOverloadPulse.value = 1;
      u.uOverload.value = Math.max(u.uOverload.value, .45);
      sound.playOverloadIgnite(true);
      dirty = true;
    }
    overloadInferno = inferno;
    u.uOverload.value = clamp(u.uOverload.value + stepSize * (inferno ? 12 : -6.5), 0, 1);
    u.uOverloadPulse.value = Math.max(0, u.uOverloadPulse.value - stepSize / .35);
    u.uOverloadExtreme.value = inferno ? 1 : 0;
    u.uOverloadThrust.value = clamp(u.uOverloadThrust.value + stepSize * (burning && !inferno ? 12 : -6.5), 0, 1);
    u.uOverloadThrustPulse.value = Math.max(0, u.uOverloadThrustPulse.value - stepSize / .36);
  }
  function applyStacks(stacks) {
    overdriveStacks = clamp(Math.trunc(stacks), 0, MAX_OVERDRIVE_STACKS);
    currentMaxSpeed = BASE_MAX_SPEED + overdriveStacks * OVERDRIVE_STEP_KMH;
    accelMultiplier = 1 + overdriveStacks * OVERDRIVE_ACCEL_STEP;
    // Changing the cap during a burn or its coast-out must never truncate momentum.
    if (!crashing && !challengeGameOver) runPeakOverdrive = Math.max(runPeakOverdrive, overdriveStacks);
    dirty = true;
  }
  function clearOverdrive() {
    overloadTimer = overloadChain = 0;
    overloadBrake = overloadInferno = false;
    u.uOverload.value = u.uOverloadExtreme.value = u.uOverloadPulse.value = u.uOverloadBrake.value = 0;
    u.uOverloadThrust.value = u.uOverloadThrustPulse.value = 0;
    speed = Math.min(speed, BASE_MAX_SPEED);
    pendingDodge.serial = overdrivePulse = combo = comboUntil = 0;
    eventGrade = '';
    applyStacks(0);
  }
  function clearScore() {
    record.flush();
    if (score > 0) cloud.sync();
    previousBestScore = record.best;
    earnedThisRun = false; rewardUntil = 0;
    clearOverdrive();
    score = cruiseScore = dodgeScore = nearMissScore = extremeDodgeCount = finalScore = 0;
    isNewBest = false;
    runPeakSpeed = speed;
    runPeakOverdrive = 0;
    lastDodgeGrade = '';
  }
  function setSpeed(kmh) {
    if (!crashing && !challengeGameOver && Number.isFinite(kmh)) {
      speed = clamp(kmh, 0, overloadTimer > 0 ? SPEED_SAFETY_LIMIT : currentMaxSpeed);
      runPeakSpeed = Math.max(runPeakSpeed, speed);
    }
    syncAudioFrame();
    sound.update(0, audioFrame);
    dirty = true;
  }
  function notify(message, duration = 1.55, grade = '') {
    if (titleOpen) { dirty = true; return; }
    eventText = message; eventGrade = grade; eventUntil = time + duration; dirty = true;
  }
  function setMode(mode) {
    if (mode === gameMode) return;
    const wasEnded = challengeGameOver || settlementOpen || crashing;
    gameMode = mode;
    if (wasEnded) {
      resetRun();
      notify(mode === 'casual' ? '休闲模式 · 自由巡航' : '挑战模式 · 高速穿插');
      return;
    }
    traffic.reset(mode, distanceS, lane);
    if (titleOpen) { syncHud(); return; }
    // Apply the hard cap immediately, ease the extra angle out over a few frames.
    fovRelease = T.MathUtils.smoothstep(speed, BASE_MAX_SPEED, 350);
    clearScore();
    syncAudioFrame(); sound.update(0, audioFrame);
    notify(mode === 'casual' ? '休闲模式 · 自由巡航' : '挑战模式 · 高速穿插');
  }
  function toggleMode() { setMode(gameMode === 'casual' ? 'challenge' : 'casual'); }
  function setAudioMuted(muted) { sound.setMuted(!!muted); dirty = true; }
  function toggleMute() {
    if (!titleOpen) sound.unlock();
    const next = !sound.isMuted();
    sound.setMuted(next);
    notify(next ? '音效已静音' : '音效已开启', 1.2);
  }
  function setRadioEnabled(enabled) { radio.setEnabled(enabled); }
  function toggleRadio() {
    if (!radio.enabled) sound.unlock();
    setRadioEnabled(!radio.enabled);
  }
  function runDistanceS() { return titleOpen ? 0 : distanceS - runOriginS; }

  function prepareRun(startS, initialSpeed) {
    jointTime = lastLaneSound = -Infinity;
    challengeGameOver = false; settlementDelay = 0; settlementOpen = false;
    hud.clearInputs(); braking = throttling = crashing = false; explosion.reset();
    crashElapsed = invulnerability = culprit = collisionCount = nearMissCount = combo = bestCombo = comboUntil = 0;
    distanceS = runOriginS = startS;
    eventUntil = laneVelocity = lean = steer = accumulator = 0;
    lane = targetLane = shotSide = 1; speed = initialSpeed;
    clearScore(); fovRelease = 0;
    traffic.reset(gameMode, distanceS); resetInterpolation(); syncTrack();
    resetEyeAdapt();
    syncAudioFrame(); sound.update(0, audioFrame);
    dirty = true;
  }
  function resetRun() {
    if (titleOpen || titleRemaining > 0) setTitle(false, true);
    prepareRun(0, 90);
    notify('重新出发');
    syncHud();
  }
  function setTitle(open, instant) {
    hud.setRadioModalOpen(false);
    hud.setGarageModalOpen(false);
    if (hud.isPauseMenuOpen()) setPauseMenuOpen(false);
    hud.setGuideOpen(false);
    hud.setDrawerOpen(false);
    titleOpen = open;
    titleRemaining = open || instant ? 0 : TITLE_DURATION;
    titleTransition = open || titleRemaining > 0 ? 1 : 0;
    hud.setTitleOpen(open, instant);
    syncSuspension();
    setCamera(preset);
    last = performance.now();
  }
  function startGame(instant = false, userGesture = false) {
    if (!titleOpen) return;
    if (userGesture) { sound.unlock(); hud.enterDrivingMode(); }
    setTitle(false, instant);
    // Keep the road, city and weather at the same station; only the trip meter restarts.
    prepareRun(distanceS, 90);
    syncHud();
  }
  function setTitleOpen(open) {
    if (!open) {
      if (titleOpen) startGame(true);
      else if (titleRemaining > 0) advanceTitle(titleRemaining);
      return;
    }
    if (titleOpen) return;
    setTitle(true, true);
    prepareRun(distanceS, TITLE_SPEED);
    syncHud();
  }
  function advanceTitle(seconds) {
    if (titleRemaining <= 0) return;
    titleRemaining = seconds + 1e-9 >= titleRemaining ? 0 : titleRemaining - seconds;
    const weight = (titleRemaining / TITLE_DURATION) ** 3;
    // Switch rigs once, before the approaching eye could intersect the rider.
    if (!garageOpen && preset === 3 && titleTransition > COCKPIT_ENTRY && weight <= COCKPIT_ENTRY) bike.setFirstPerson(true);
    titleTransition = weight;
    if (!titleRemaining) {
      hud.setTitleOpen(false, true);
      syncSuspension();
    }
    if (paused) dirty = true;
  }
  function syncTrack() {
    const { pos, tangent, right } = sampleLane(distanceS, lane, 0, track);
    u.uShelter.value = track.shelter;
    pos.sub(origin);
    if (Math.hypot(pos.x, pos.z) > 2000) {
      delta.set(Math.round(pos.x), 0, Math.round(pos.z));
      // The viaduct owns the shared absolute origin; shift it exactly once, before particle phases.
      viaduct.recenter(delta.x, delta.y, delta.z);
      cityscape.recenter(delta); sky.recenter(delta); bike.recenter(delta);
      traffic.recenter(delta); explosion.recenter(delta);
      pos.sub(delta); view.pos.sub(delta); camera.position.sub(delta); focus.sub(delta);
    }
    sky.follow(pos, tangent, right);
  }
  function resetInterpolation() {
    previousS = distanceS; previousLane = lane; previousLean = lean; previousSteer = steer;
  }
  function teleport(metres) {
    if (!Number.isFinite(metres)) throw new RangeError('Invalid distance');
    pendingDodge.serial = 0;
    jointTime = -Infinity;
    runOriginS = 0;
    distanceS = metres; traffic.reset(gameMode, distanceS, lane); resetInterpolation(); syncTrack();
    resetEyeAdapt();
    syncAudioFrame(); sound.update(0, audioFrame);
    dirty = true; draw(1, true);
  }
  function resetSteerHold() {
    steerHoldDir = steerHoldTime = 0;
  }
  function setLane(index, instant = true, fromHold = false) {
    if (!Number.isFinite(index)) throw new RangeError('Invalid lane');
    if (crashing || challengeGameOver) return;
    const nextLane = clamp(Math.round(index), 0, LANE_COUNT - 1);
    if (!instant && nextLane !== targetLane) {
      captureDodge(fromHold);
      if (!fromHold || time - lastLaneSound >= .19) {
        sound.playLaneChange(Math.sign(nextLane - targetLane));
        lastLaneSound = time;
      }
    }
    targetLane = nextLane; dirty = true;
    if (instant) {
      pendingDodge.serial = 0;
      lane = targetLane; laneVelocity = lean = steer = 0; shotSide = lane < 1.5 ? 1 : -1;
      resetInterpolation(); syncTrack(); draw();
    }
  }
  // Measure only on open/resize. Use the unobstructed region of the real canvas,
  // not a second renderer or a duplicated bike, even while the ride is paused.
  function measurePreview() {
    const panel = $('garageModal');
    const w = Math.max(1, innerWidth), h = Math.max(1, innerHeight);
    const beside = panel.offsetLeft > w * .2;
    previewWidth = beside ? Math.max(.1, panel.offsetLeft / w) : 1;
    previewHeight = beside ? 1 : Math.max(.1, panel.offsetTop / h);
  }

  function cameraPose(laneNow, roll, renderTime) {
    const { pos, tangent, right, up } = view, shot = shots[preset];
    if (garageOpen) {
      const side = laneNow < 1.5 ? 1 : -1;
      focus.copy(pos).addScaledVector(up, .89).addScaledVector(right, -.78 * Math.sin(roll));
      camera.position.copy(focus).addScaledVector(right, side * 2.35).addScaledVector(tangent, 1.58).addScaledVector(up, .62);
      camera.up.copy(up);
      camera.lookAt(focus);
      const span = Math.max(2.42 / previewHeight, 2.88 / (camera.aspect * previewWidth));
      camera.fov = T.MathUtils.radToDeg(2 * Math.atan(.5 * span / camera.position.distanceTo(focus)));
      camera.updateProjectionMatrix();
      // Off-axis projection keeps the wheels round. The normal camera rebuilds it on exit.
      camera.projectionMatrix.elements[8] = 1 - previewWidth;
      camera.projectionMatrix.elements[9] = previewHeight - 1;
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      return;
    }
    const rush = T.MathUtils.smoothstep(speed, 115, 220);
    const od = T.MathUtils.smoothstep(speed, BASE_MAX_SPEED, 350);
    const kick = T.MathUtils.smoothstep(overdrivePulse, .25, 1) + u.uOverloadPulse.value * 1.6 + u.uOverloadThrustPulse.value * 1.35;
    let vibration = 0;
    if (!paused && !crashing && speed > 110) {
      vibration = rush * rush * (.010 * Math.sin(renderTime * 87) + .007 * Math.sin(renderTime * 139));
      vibration += od * (.004 * Math.sin(renderTime * 112) + .003 * Math.cos(renderTime * 73));
      const phase = (renderTime - jointTime) / .09;
      if (phase >= 0 && phase < 1) {
        vibration += .025 * Math.cos(phase * 5.1) * (1 - phase) ** 2;
      }
    }
    let bank;
    let fov = T.MathUtils.lerp(shot.fov, shot.maxFov, rush) + (shot.odFov - shot.maxFov) * Math.max(od, fovRelease) + 1.65 * kick;
    fov += u.uOverload.value * (2 + 4 * T.MathUtils.smoothstep(speed, OVERLOAD_INFERNO_KMH, 700)) + u.uOverloadThrust.value * 1.5;
    if (shot.firstPerson) {
      // Reserve horizontal space for both hands in portrait without stretching the projection.
      const narrow = clamp((1 / camera.aspect - 1.05) / 1.12, 0, 1);
      const height = 1.315 + .12 * narrow - .018 * rush + vibration * .36;
      const back = Math.max(.165, .28 + .24 * narrow + .19 * Math.abs(roll) - .052 * rush - .022 * od - .01 * kick);
      fov += 2 * (1 - od) + narrow * (31 - 10 * rush - 5 * od);
      camera.position.copy(pos).addScaledVector(up, height * Math.cos(roll))
        .addScaledVector(right, -height * Math.sin(roll)).addScaledVector(tangent, -back);
      focus.copy(camera.position).addScaledVector(tangent, 22).addScaledVector(up, -1.84 + .86 * rush);
      bank = roll * .75;
    } else {
      const { eye, focus: aim } = shot;
      const narrow = clamp((1.15 - camera.aspect) / .72, 0, 1);
      // Keep the eye inside the parapet, trading lateral reach for trailing distance.
      const side = preset === 0 ? 1 : shotSide, x = laneOffset(laneNow);
      const lateral = clamp(eye[0] * side, -6.55 - x, 6.55 - x);
      const back = Math.sqrt(eye[2] ** 2 + eye[0] ** 2 - lateral ** 2) + narrow * 2.8 + (preset === 0 ? rush * .55 : 0);
      const height = eye[1] - rush * shot.drop + vibration;
      camera.position.copy(pos).addScaledVector(right, lateral).addScaledVector(up, height).addScaledVector(tangent, -back + .09 * kick);
      focus.copy(pos).addScaledVector(right, aim[0] * side).addScaledVector(up, aim[1]).addScaledVector(tangent, -aim[2]);
      bank = preset === 0 ? roll * (.14 + .11 * rush) + right.y * .46 * rush : roll * .06;
    }
    if (titleTransition > 0) {
      // Look down the bridge past the rider. Blend unit sight lines, not focus
      // distances: the cockpit looks 22 m ahead while the side shot aims nearby.
      const narrow = clamp((1.45 - camera.aspect) / 1.05, 0, 1);
      const x = laneOffset(laneNow);
      // Start farther back than the chase shots, near the lane divider. Pan
      // toward the rider on narrow displays to keep the bike in frame.
      const side = clamp(1.8 - .86 * narrow, -6.5 - x, 6.5 - x);
      titleEye.copy(pos).addScaledVector(right, side).addScaledVector(up, 1.08)
        .addScaledVector(tangent, -6 - narrow * 2.8);
      // In portrait the open stretch of road is below, not beside, the buttons.
      titleAim.copy(tangent).addScaledVector(right, .16 - .30 * narrow)
        .addScaledVector(up, .12 + .16 * narrow).normalize();
      focus.sub(camera.position).normalize().lerp(titleAim, titleTransition);
      camera.position.lerp(titleEye, titleTransition);
      focus.add(camera.position);
      fov = T.MathUtils.lerp(fov, 55 + narrow * 9, titleTransition);
      bank = T.MathUtils.lerp(bank, -.038, titleTransition);
    }
    camera.up.copy(up); camera.lookAt(focus);
    camera.position.add(explosion.getCameraShake());
    if (!shot.firstPerson || titleTransition > 0) {
      // Guard the eye's actual station, including the last few metres after the bike exits.
      const back = cameraDelta.copy(pos).sub(camera.position).dot(tangent);
      if (view.shelter > .05 || getShelterAmount(view.s - back) > .05) {
        const local = sampleTrack(view.s - back, cameraFrame);
        cameraDelta.copy(camera.position).add(origin).sub(local.pos);
        const x = cameraDelta.dot(local.right), height = cameraDelta.dot(local.up) - roadCrown(x);
        camera.position.addScaledVector(local.up, clamp(height, .45, 5.6) - height);
      }
    }
    camera.rotateY(yaw); camera.rotateX(-pitch);
    camera.rotateZ(bank);
    camera.fov = Math.min(fov, camera.aspect >= 1 ? 92 : 104);
    camera.updateProjectionMatrix();
  }
  function setCamera(index) {
    preset = clamp(Math.trunc(index) || 0, 0, shots.length - 1);
    bike.setFirstPerson(!garageOpen && preset === 3 && titleTransition <= COCKPIT_ENTRY);
    shotSide = lane < 1.5 ? 1 : -1; yaw = pitch = 0; dirty = true;
  }
  function trigger(zone = 1) {
    const z = clamp(Math.trunc(zone) || 0, 0, 2);
    sky.triggerLightning(z);
    lastThunderTime = time;
    if (!titleOpen) sound.playThunder(z);
    dirty = true;
  }
  function syncSuspension() {
    const blocked = !titleOpen && titleRemaining === 0 && hud.shouldPromptRotation();
    if (blocked !== rotateBlocked) {
      rotateBlocked = blocked;
      if (blocked) {
        hud.clearInputs();
        braking = throttling = false;
      } else last = performance.now();
      dirty = true;
    }
    sound.setPaused(titleOpen || paused || rotateBlocked || radioModalOpen, radioModalOpen, tabHidden);
  }
  function pause(value) {
    jointTime = -Infinity;
    if (value) { hud.clearSteering(); record.flush(); cloud.sync(); }
    paused = !!value; accumulator = 0; last = performance.now(); resetInterpolation();
    syncSuspension();
    if (!paused && hud.isPauseMenuOpen()) hud.setPauseMenuOpen(false);
    dirty = true;
  }

  function setPauseMenuOpen(open) {
    if (open) hud.setGuideOpen(false);
    if (titleOpen) {
      // Settings are a live preview, not a simulation pause.
      hud.setPauseMenuOpen(open);
      return;
    }
    if (open) {
      hud.setDrawerOpen(false);
      braking = throttling = false;
    }
    pause(open);
    if (open) {
      syncHud();
      hud.setPauseMenuOpen(true);
    }
  }

  const customization = sdk ? normalizeCustomization(null) : loadCustomization();
  function syncGarage() {
    hud.syncGarage(getBikeLivery(customization.liveryId), getHelmetSkin(customization.helmetSkinId),
      customization.outfitId === LAOSJI.id, record.best);
  }
  function applyCustomization(liveryId, helmetSkinId, outfitId = 'classic', persist = true) {
    const paint = getBikeLivery(liveryId), helmet = getHelmetSkin(helmetSkinId);
    const equipped = outfitId === LAOSJI.id && record.unlocked;
    const nextOutfit = equipped ? LAOSJI.id : 'classic';
    const changed = customization.liveryId !== paint.id || customization.helmetSkinId !== helmet.id || customization.outfitId !== nextOutfit;
    customization.liveryId = paint.id;
    customization.helmetSkinId = helmet.id;
    customization.outfitId = nextOutfit;
    u.uGraffiti.value = equipped ? 1 : 0;
    bike.setCustomization(paint, helmet, equipped);
    explosion.setAccentColor(equipped ? LAOSJI.fairing : paint.fairing);
    syncGarage();
    if (persist && changed && !debug) {
      customization.changedAt = Date.now();
      if (!sdk) saveCustomization(customization);
    }
    dirty = true;
  }
  function setLivery(id) { applyCustomization(id, customization.helmetSkinId); }
  function setHelmetSkin(id) { applyCustomization(customization.liveryId, id); }
  function setOutfit(id) { applyCustomization(customization.liveryId, customization.helmetSkinId, id); }

  const hud = createHUD({
    sdk, radio, getRuns: () => record.runs,
    unlockRadio: sound.unlock,
    onRadioModalChange(open) {
      radioModalOpen = open;
      jointTime = -Infinity;
      braking = throttling = false;
      last = performance.now(); accumulator = 0; resetInterpolation();
      syncSuspension();
      dirty = true;
    },
    setLivery, setHelmetSkin, setOutfit,
    resetGarage() { applyCustomization('emerald', 'classic'); },
    onGarageChange(open) {
      garageOpen = open;
      if (open) { syncGarage(); measurePreview(); }
      else cloud.sync();
      bike.setFirstPerson(!open && preset === 3 && titleTransition <= COCKPIT_ENTRY);
      dirty = true;
    },
    startGame(userGesture) { startGame(false, userGesture); },
    onUserGesture() { if (!titleOpen) sound.unlock(); dirty = true; },
    setWeather(key) { setWeather(key); },
    cycleCamera() { setCamera((preset + 1) % shots.length); },
    setCamera,
    setMode,
    setPauseMenuOpen, triggerOverload,
    triggerLightning() { trigger(); },
    toggleMute,
    toggleRadio,
    toggleQuality() { setQuality(qualityTier === 'high' ? 'standard' : 'high'); },
    toggleMode,
    resetRun,
    setSpeed,
    resetSteerHold,
    steer(dir) { resetSteerHold(); setLane(targetLane + dir, false); },
    onKeybindChange: syncHud,
    togglePause() { pause(!paused); },
    dragCamera(dx, dy) {
      const limit = shots[preset].firstPerson ? .38 : .62;
      yaw = clamp(yaw - dx * .003, -1.12, 1.12);
      pitch = clamp(pitch + dy * .003, -limit, limit);
      dirty = true;
    },
    onBlur() { braking = throttling = false; },
    onRotateChange: syncSuspension,
    onFullscreenChange(active) {
      resize();
      notify(active ? '已进入全屏' : '已退出全屏', 1.2);
    }
  });
  const unsubscribeRadio = radio.subscribe(() => {
    if (hudView.radioEnabled !== radio.enabled) dirty = true;
  });

  applyCustomization(customization.liveryId, customization.helmetSkinId, customization.outfitId, false);

  const cloud = createCloud(debug ? null : sdk, record, customization, best => {
    previousBestScore = Math.max(previousBestScore, best);
    if (challengeGameOver && finalScore <= previousBestScore) isNewBest = false;
    applyCustomization(customization.liveryId, customization.helmetSkinId, customization.outfitId, false);
    hud.refreshRuns();
    syncHud();
  }, hud.setSaveStatus);
  if (debug) hud.setSaveStatus('调试模式 · 不保存成绩');

  function syncHud() {
    sound.getState(hudView);
    hudView.qualityTier = qualityTier;
    hudView.weatherKey = s.weatherKey;
    hudView.weatherDescription = s.description;
    hudView.transitioning = s.transitioning;
    hudView.transitionProgress = s.transitionProgress;
    hudView.gameMode = gameMode;
    hudView.crashing = crashing;
    hudView.challengeGameOver = challengeGameOver;
    hudView.settlementOpen = settlementOpen;
    hudView.crashRemaining = Math.max(0, CRASH_TIME - crashElapsed);
    hudView.invulnerability = invulnerability;
    hudView.paused = paused || radioModalOpen;
    hudView.speed = speed;
    hudView.distanceS = runDistanceS();
    hudView.sectionLabel = themeNames[track.zone] || '观景高架';
    hudView.lane = lane;
    hudView.targetLane = targetLane;
    hudView.nearMissCount = nearMissCount;
    hudView.combo = combo;
    hudView.bestCombo = bestCombo;
    hudView.score = Math.round(score);
    hudView.bestScore = record.best;
    hudView.earnedThisRun = earnedThisRun;
    hudView.rewardActive = time < rewardUntil;
    hudView.finalScore = finalScore;
    hudView.isNewBest = isNewBest;
    hudView.cruiseScore = Math.round(cruiseScore);
    hudView.dodgeScore = Math.round(dodgeScore);
    hudView.nearMissScore = Math.round(nearMissScore);
    hudView.peakSpeed = runPeakSpeed;
    hudView.peakOverdrive = runPeakOverdrive;
    hudView.extremeDodgeCount = extremeDodgeCount;
    hudView.overdriveStacks = overdriveStacks;
    hudView.currentMaxSpeed = currentMaxSpeed;
    hudView.overloadTimer = overloadTimer;
    hudView.overloadChain = overloadChain;
    hudView.overloadExtreme = isOverloadExtreme();
    hudView.overloadBraking = overloadBrake;
    hudView.scoreMultiplier = scoreMultiplier();
    hudView.isAtCurrentCap = isAtCurrentCap();
    hudView.eventGrade = eventGrade;
    hudView.eventText = eventText;
    hudView.eventActive = crashing || time < eventUntil;
    hudView.fps = fps;
    hudView.cameraPreset = preset;
    hudView.cameraLabel = shots[preset].label;
    hud.sync(hudView);
  }

  function drive() {
    if (crashing || challengeGameOver) return;
    const inputs = hud.getInputs();
    const dir = inputs.steerHold;
    if (dir !== steerHoldDir) {
      steerHoldDir = dir;
      steerHoldTime = 0;
    } else if (dir) {
      // A tap already moved the target. Lead the spring again before it levels out.
      steerHoldTime += stepSize;
      const next = targetLane + dir;
      if (steerHoldTime >= .16 && next >= 0 && next < LANE_COUNT && Math.abs(targetLane - lane) <= .56) {
        setLane(next, false, true);
      }
    }
    throttling = inputs.throttle;
    braking = inputs.brake;
    const wasArmed = isAtCurrentCap(), wasOD = speed > BASE_MAX_SPEED;
    const burning = overloadTimer > 0;
    setOverloadBrake(burning && braking);
    if (!burning && speed > currentMaxSpeed) {
      const decay = Math.max(52, (speed - currentMaxSpeed) * 1.15);
      speed = Math.max(currentMaxSpeed, speed - stepSize * decay) - (braking ? stepSize * 42 : 0);
    } else {
      const accel = braking ? -42 : throttling ? 28 * accelMultiplier : 0;
      speed = clamp(speed + stepSize * accel * (burning ? OVERLOAD_ACCEL_MULT : 1), 0, burning ? SPEED_SAFETY_LIMIT : currentMaxSpeed);
    }
    runPeakSpeed = Math.max(runPeakSpeed, speed);
    if (wasArmed !== isAtCurrentCap() || wasOD !== (speed > BASE_MAX_SPEED)) dirty = true;
    distanceS += speed * stepSize / 3.6;
    // Timestamp the actual crossing within this fixed tick, not the next rendered frame.
    const joint = Math.floor(distanceS / 40) * 40;
    if (speed > 110 && previousS < joint) jointTime = time - (distanceS - joint) * 3.6 / speed;
    // Critically damped lateral spring, in lanes per second. Road bank is already in the frame.
    const omega = 9;
    laneVelocity += stepSize * (omega * omega * (targetLane - lane) - 2 * omega * laneVelocity);
    laneVelocity = clamp(laneVelocity, -4.3, 4.3);
    lane = clamp(lane + stepSize * laneVelocity, 0, LANE_COUNT - 1);
    if (Math.abs(lane - targetLane) + Math.abs(laneVelocity) < 1e-5) { lane = targetLane; laneVelocity = 0; }
    const desired = clamp(-laneVelocity * .115, -maxLean, maxLean);
    lean += (desired - lean) * .22;
    const desiredSteer = clamp(-laneVelocity * .055, -.22, .22);
    steer += (desiredSteer - steer) * .28;
  }

  // Bind to the actual lane and the car's lifetime, not its reusable pool slot.
  function captureDodge(fromHold) {
    const cars = traffic.slots;
    let nearest = null, gap = Infinity, closing = 0;
    for (let i = 0; i < cars.length; i++) {
      const v = cars[i];
      if (!v.active || Math.abs(v.lane - lane) >= .56) continue;
      const d = v.s - v.spec.length * .5 - (distanceS + 1.15);
      const vRel = speed / 3.6 - v.v;
      if (d > 0 && d < gap && vRel > 2.5) {
        nearest = v; gap = d; closing = vRel;
      }
    }
    const p = pendingDodge;
    const newTtc = gap / closing;
    // An automatic lead into open road must not erase an unsettled pass or downgrade its grade.
    if (!nearest || (newTtc > 1.20 && gap > 34)) {
      if (!fromHold) p.serial = 0;
      return;
    }
    const capNow = isAtCurrentCap();
    if (fromHold && p.serial && time <= p.expiresAt + 1e-9) {
      if (nearest.serial === p.serial) return;
      const oldTight = p.ttc <= .38 || p.gap <= 9.5;
      const oldExtreme = p.wasAtCap && oldTight;
      const newTight = newTtc <= .38 || gap <= 9.5;
      const newExtreme = capNow && newTight;
      if (oldExtreme && !newExtreme) return;
      if (oldTight && !newTight) return;
      if (!(newExtreme && !oldExtreme) && !(newTtc < p.ttc || gap < p.gap)) return;
    }
    p.serial = nearest.serial; p.gap = gap; p.ttc = newTtc;
    p.wasAtCap = capNow; p.speedAtStart = speed; p.expiresAt = time + 1.35;
  }

  function settleDodge() {
    const p = pendingDodge;
    if (!p.serial) return;
    if (time > p.expiresAt + 1e-9) { p.serial = 0; return; }
    const cars = traffic.slots;
    for (let i = 0; i < cars.length; i++) {
      const v = cars[i];
      if (!v.active || v.serial !== p.serial) continue;
      if (Math.abs(lane - v.lane) <= .62 || v.s - distanceS > 4.5) return;
      p.serial = 0;
      const challenge = gameMode === 'challenge';
      const tight = p.ttc <= .38 || p.gap <= 9.5;
      const extreme = p.wasAtCap && tight;
      const close = p.ttc <= .68 || p.gap <= 18;
      if (!close && p.ttc > 1.15 && p.gap > 32) return;
      const speedMult = Math.pow(Math.max(1, p.speedAtStart / 100), 1.35);
      const comboMult = 1 + Math.min(combo, 15) * .18;
      const basePts = extreme ? (1600 + 180 * (overdriveStacks + 1)) : close ? 620 : 240;
      const pts = Math.round(basePts * speedMult * comboMult) * scoreMultiplier();
      if (challenge) {
        dodgeScore += pts;
        score += pts;
      }
      if (close) {
        combo++; comboUntil = time + 4.8;
        bestCombo = Math.max(bestCombo, combo);
      }
      lastDodgeGrade = extreme ? 'extreme' : close ? 'close' : 'safe';
      if (extreme) {
        extremeDodgeCount++;
        if (overdriveStacks < MAX_OVERDRIVE_STACKS) {
          applyStacks(overdriveStacks + 1);
          if (throttling && !braking && speed < currentMaxSpeed) speed = Math.min(currentMaxSpeed, speed + 3.5);
        }
        overdrivePulse = 1;
        sound.playExtremeDodge(overdriveStacks);
        const bonus = challenge ? ` (+${pts})` : '';
        notify(`【极限避让】过载 ×${overdriveStacks} · 上限 ${currentMaxSpeed} KM/H${bonus}`, 1.85, 'extreme');
      } else {
        sound.playDodge(lastDodgeGrade);
        const label = close ? '惊险避让' : '安全避让';
        const hint = tight && !p.wasAtCap ? '满速可触发极限避让 ' : '';
        notify(challenge ? `${label} · ${hint}+${pts}` : label, 1.45, lastDodgeGrade);
      }
      return;
    }
    p.serial = 0;
  }

  function checkEncounters() {
    const cars = traffic.slots;
    // Resolve impacts first, so a simultaneous adjacent pass cannot award a combo.
    if (invulnerability <= 0) {
      for (let i = 0; i < cars.length; i++) {
        const v = cars[i]; if (!v.active) continue;
        if (!sweptOverlap(v.prevS - previousS, v.s - distanceS, v.prevLane - previousLane, v.lane - lane,
          1.15 + v.spec.length * .5, .26 + .33)) continue;
        culprit = v.serial; crashing = true; crashElapsed = 0; collisionCount++;
        runPeakSpeed = Math.max(runPeakSpeed, speed);
        runPeakOverdrive = Math.max(runPeakOverdrive, overdriveStacks);
        hud.clearInputs(); braking = throttling = false; speed = laneVelocity = lean = steer = fovRelease = 0;
        if (gameMode === 'challenge') {
          finalScore = Math.round(score);
          isNewBest = finalScore > previousBestScore && finalScore > 0;
          // Commit once when the score freezes, even if the player skips the animation.
          record.finish(finalScore);
          cloud.sync();
          challengeGameOver = true;
          settlementDelay = 0.72;
          settlementOpen = false;
        }
        clearOverdrive();
        resetInterpolation();
        explosion.trigger(track.pos, track.right, track.up, track.tangent);
        sound.playExplosion();
        dirty = true; return;
      }
    }
    settleDodge();
    for (let i = 0; i < cars.length; i++) {
      const v = cars[i]; if (!v.active) continue;
      const before = v.prevS - previousS, now = v.s - distanceS;
      if (now > 6) v.passed = false;
      if (speed <= 100 || v.passed || before < 0 || now >= before || now >= 3.4) continue;
      const separation = Math.abs(lane - v.lane);
      if (separation < .60 || separation > 1.38) continue;
      v.passed = true; nearMissCount++; combo++; comboUntil = Math.max(comboUntil, time + 4.2);
      if (gameMode === 'challenge') {
        const nmPts = Math.round(260 * (1 + combo * .28) * Math.pow(Math.max(1, speed / 110), 1.25)) * scoreMultiplier();
        nearMissScore += nmPts;
        score += nmPts;
      }
      bestCombo = Math.max(bestCombo, combo);
      const relSpeedKmh = Math.max(0, speed - v.v * 3.6);
      sound.playNearMiss(relSpeedKmh, combo);
      if (!eventGrade || time >= eventUntil) notify(`擦肩超车 ×${combo} · 差速 +${Math.round(relSpeedKmh)} KM/H`, 1.28);
      dirty = true;
    }
    if (gameMode === 'challenge' && !crashing && !challengeGameOver) {
      if (speed >= 70) {
        const vFactor = Math.pow((speed - 50) / 100, 1.75);
        const odFactor = 1 + overdriveStacks * .24;
        const cFactor = 1 + Math.min(combo, 15) * .08;
        const dc = stepSize * 46 * vFactor * odFactor * cFactor * scoreMultiplier();
        cruiseScore += dc;
        score += dc;
      }
      if (record.update(score, time)) {
        earnedThisRun = true;
        rewardUntil = time + 4;
        cloud.sync();
        syncGarage();
        dirty = true;
      }
    }
  }

  function recover() {
    crashing = false; crashElapsed = 0; invulnerability = 2.5;
    lane = targetLane = Math.round(lane); laneVelocity = lean = steer = 0; shotSide = lane < 1.5 ? 1 : -1;
    traffic.clearRecovery(distanceS, lane, culprit);
    resetInterpolation(); syncTrack(); notify('恢复驾驶 · 保护 2.5 s');
  }

  function tick() {
    resetInterpolation(); time += stepSize;
    overdrivePulse = Math.max(0, overdrivePulse - stepSize / .24);
    fovRelease = Math.max(0, fovRelease - stepSize / .2);
    if (combo && time + 1e-9 >= comboUntil) { combo = 0; dirty = true; }
    if (titleOpen) distanceS += TITLE_SPEED * stepSize / 3.6;
    else if (!crashing && !challengeGameOver) drive();
    syncTrack();
    traffic.step(stepSize, distanceS, lane, speed);
    if (titleOpen) {
      // Reserve the cruising lane so traffic cannot pass through the unattended rider.
      traffic.clearRecovery(distanceS, 1, 0);
    } else if (crashing) {
      if (challengeGameOver) {
        if (crashElapsed < CRASH_TIME) {
          crashElapsed = Math.min(CRASH_TIME, crashElapsed + stepSize);
          explosion.update(stepSize);
        }
        if (!settlementOpen) {
          settlementDelay = Math.max(0, settlementDelay - stepSize);
          if (settlementDelay <= 1e-9) {
            settlementOpen = true;
            hud.clearInputs();
            hud.setDrawerOpen(false);
            dirty = true;
          }
        }
      } else {
        crashElapsed += stepSize; explosion.update(stepSize);
        if (crashElapsed + 1e-9 >= CRASH_TIME) recover();
      }
    } else if (!challengeGameOver) {
      checkEncounters();
      if (invulnerability > 0) invulnerability = invulnerability <= stepSize + 1e-9 ? 0 : invulnerability - stepSize;
    }
    advanceOverload();
    machine.update(stepSize);
    eyeAdapt();
    sky.step(stepSize, s, speed);

    // Auto-detect rising lightning edge without touching skyWeather.js; ignore secondary fork re-flash
    const currFlash = u.uFlash.value;
    if (prevFlash < 0.12 && currFlash > 0.35 && time - lastThunderTime > 0.55) {
      lastThunderTime = time;
      const lateralDot = u.uFlashDir.value.dot(track.right);
      const autoZone = lateralDot < -0.18 ? 0 : lateralDot > 0.18 ? 2 : 1;
      if (!titleOpen) sound.playThunder(autoZone);
    }
    prevFlash = currFlash;

    updateRider(stepSize);
    ticked = true;
  }

  function advance(seconds) {
    accumulator += seconds;
    while (accumulator + 1e-10 >= stepSize) { tick(); accumulator -= stepSize; }
  }

  // Reuse four ordered candidates for both searches. Sample the track only for
  // winners, never for each fixture in a tunnel or for already posed vehicles.
  const lightSample = sampleTrack(0), lightVec = new T.Vector3();
  const nearest = Array.from({ length: 4 }, () => ({
    distance: Infinity, station: 0, x: 0, y: 0, radius: 0, color: null, power: 0, car: null
  }));
  const nearestCars = Array.from({ length: 4 }, () => ({ distance: Infinity, station: 0, car: null }));
  const headWhite = new T.Color('#d8fff5'), fogGold = new T.Color('#ffca74');
  const sodium = new T.Color('#ffd28a'), cyan = new T.Color('#62e8ff'), ice = new T.Color('#bfefff');
  const neon = [new T.Color('#41deff'), new T.Color('#ff976a'), new T.Color('#ba71ff'), new T.Color('#3fffc5')];
  function rankLight(distance) {
    if (distance >= nearest[3].distance) return null;
    const entry = nearest[3];
    let i = 3;
    while (i > 0 && distance < nearest[i-1].distance) {
      nearest[i] = nearest[i-1]; i--;
    }
    nearest[i] = entry; entry.distance = distance;
    return entry;
  }
  function fixture(metres, station, x, y, radius, color, power) {
    const entry = rankLight(Math.abs(station - metres));
    if (!entry) return;
    entry.station = station; entry.x = x; entry.y = y;
    entry.radius = radius; entry.color = color; entry.power = power;
  }
  function trackLight(station, x, y) {
    sampleTrack(station, lightSample);
    lightVec.copy(lightSample.pos).sub(origin).addScaledVector(lightSample.right, x).addScaledVector(lightSample.up, y);
  }
  function putLight(slot, radius, r, g, b, spec) {
    u.uLocalPos.value[slot].set(lightVec.x, lightVec.y, lightVec.z, 1 / (radius * radius));
    u.uLocalColor.value[slot].set(r, g, b, spec);
    // High-water mark, not population: daylight can leave holes in the bank.
    u.uLocalCount.value = slot + 1;
  }
  function putTint(slot, radius, color, power, spec) {
    putLight(slot, radius, color.r * power, color.g * power, color.b * power, spec);
  }
  function collectLocalLights(metres, alpha) {
    u.uLocalCount.value = 0;
    for (let i = 0; i < 12; i++) u.uLocalPos.value[i].w = 0;
    const sheltered = view.shelter > .25, mode = s.headlight;
    if (mode !== 'daytime' || sheltered) {
      const high = mode === 'high', fog = mode === 'fog' || mode === 'fog-low' || mode === 'low-fog';
      lightVec.copy(view.pos).addScaledVector(view.tangent, high ? 7.4 : 5.5).addScaledVector(view.up, 1.05);
      putTint(0, high ? 22 : 16, fog ? fogGold : headWhite, high ? 2.45 : 1.58, 1.04);
    }
    const fire = u.uOverload.value;
    if (fire > .05) {
      lightVec.copy(view.pos).addScaledVector(view.tangent, -1.3).addScaledVector(view.up, .75);
      putLight(1, 13.5, 3.2 * fire, .52 * fire, .08 * fire, 1.4);
    } else if (s.lamps > .25 || sheltered) {
      lightVec.copy(view.pos).addScaledVector(view.up, .32);
      putLight(1, 5.8, .08, .95, .82, .64);
    }

    // Search across section boundaries so the next portal lights lead the ride.
    const chunk = Math.floor(metres / CHUNK_LENGTH);
    for (let i = 0; i < 4; i++) nearest[i].distance = Infinity;
    for (let id = chunk - 2; id <= chunk + 2; id++) {
      const phase = T.MathUtils.euclideanModulo(id, ROUTE_CHUNKS), start = id * CHUNK_LENGTH;
      if (phase >= TUNNEL.first && phase <= TUNNEL.last) {
        for (let d = 4; d < CHUNK_LENGTH; d += 8) {
          const tint = d % 16 === 4 ? cyan : ice;
          fixture(metres, start + d, -4.9, 6.43, 15, tint, 6.4);
          fixture(metres, start + d, 4.9, 6.43, 15, tint, 6.4);
        }
      } else if (phase >= RAMP.first && phase <= RAMP.last) {
        for (let d = 10; d < CHUNK_LENGTH; d += 20) {
          fixture(metres, start + d, -6.2, 7.2, 18, cyan, 7.2);
          fixture(metres, start + d, 6.2, 7.2, 18, sodium, 7.2);
        }
      } else if (s.lamps > .08) {
        fixture(metres, start + 26.8, phase % 2 ? 4.7 : -4.7, 7.3, 21, sodium, 9 * s.lamps);
      }
    }
    for (let i = 0; i < 4; i++) {
      const lamp = nearest[i];
      if (lamp.distance === Infinity) break;
      trackLight(lamp.station, lamp.x, lamp.y);
      putTint(2 + i, lamp.radius, lamp.color, lamp.power, 1.16);
      lamp.distance = Infinity;
    }

    const cars = traffic.slots;
    for (let i = 0; i < 4; i++) { nearestCars[i].distance = Infinity; nearestCars[i].car = null; }
    for (let i = 0; i < cars.length; i++) {
      const v = cars[i];
      if (!v.active) continue;
      const station = T.MathUtils.lerp(v.prevS, v.s, alpha), rel = station - metres;
      if (rel < -10 || rel > 42 || (!v.braking && s.lamps <= .25 && !sheltered && getShelterAmount(station) <= .25)) continue;
      const distance = Math.abs(rel);
      if (distance >= nearestCars[3].distance) continue;
      let at = 3;
      while (at > 0 && distance < nearestCars[at - 1].distance) {
        nearestCars[at].distance = nearestCars[at - 1].distance;
        nearestCars[at].station = nearestCars[at - 1].station;
        nearestCars[at].car = nearestCars[at - 1].car;
        at--;
      }
      nearestCars[at].distance = distance;
      nearestCars[at].station = station;
      nearestCars[at].car = v;
    }
    for (let i = 0; i < 4; i++) {
      const entry = nearestCars[i];
      if (entry.distance === Infinity) break;
      const v = entry.car, front = !v.braking && entry.station < metres;
      // traffic.present has already applied steering and the floating origin.
      const z = v.spec.length * .5;
      lightVec.set(0, .76, front ? -z - 2.8 : z + .22).applyQuaternion(v.car.quaternion).add(v.car.position);
      if (v.braking) putLight(6 + i, 12.5, 2.6, .14, .08, 1.36);
      else if (front) putLight(6 + i, 13, 1.42, 1.24, .94, .94);
      else putLight(6 + i, 8.5, 1.05, .12, .09, .82);
    }
    if (s.lamps > .25) {
      // Fixed centres, not camera-following fill. The squared window fades
      // between neighbouring blocks and the two waterfront palettes.
      const district = T.MathUtils.euclideanModulo(Math.floor(chunk / 2), 4);
      const power = 18 * s.lamps * (1 - .88 * view.shelter);
      for (let i = 0; i < 2; i++) {
        const hue = (district + 1 - i) % 4;
        trackLight((chunk + .5) * CHUNK_LENGTH, i ? 17 : -17, 6 + 2 * hue);
        putTint(10 + i, 26, neon[hue], power, .78);
      }
    }
  }

  function draw(alpha = 1, forceShadows = false) {
    const metres = T.MathUtils.lerp(previousS, distanceS, alpha), laneNow = T.MathUtils.lerp(previousLane, lane, alpha);
    const roll = T.MathUtils.lerp(previousLean, lean, alpha), steerNow = T.MathUtils.lerp(previousSteer, steer, alpha);
    const { pos, tangent, right, up } = sampleLane(metres, laneNow, 0, view);
    u.uShelter.value = view.shelter;
    pos.sub(origin); u.uDeckY.value = pos.y;
    viaduct.update(metres); cityscape.update(metres, pos);
    bike.setPose(pos, tangent, right, up, roll, steerNow);
    cameraPose(laneNow, roll, time - (1 - alpha) * stepSize);
    traffic.present(alpha, s);
    const visible = !crashing && !challengeGameOver && (invulnerability <= 0 || Math.floor((2.5 - invulnerability) * 20 + 1e-7) % 2 === 0);
    bike.setVisible(garageOpen || visible);
    const light = explosion.getFlashAmount();
    if (flashLevel !== light) { flashLevel = light; flash.style.opacity = String(light); }
    sky.present(s);
    syncWeather(u, s, time, speed, overdrivePulse);
    if (!ticked) updateRider(0);
    ticked = false;
    collectLocalLights(metres, alpha);
    pipeline.render(scene, fx, camera, pos, tangent, forceShadows || (paused && dirty));
    if (debug) { for (let i = 0, e; (e = gl.getError()) !== gl.NO_ERROR && i < 16; i++) webglErrors++; }
    const now = performance.now();
    if (dirty || (!titleOpen && now - hudTime > (overloadTimer > 0 ? 35 : 140))) { syncHud(); hudTime = now; }
    dirty = false;
  }

  function resize() {
    if (garageOpen) measurePreview();
    const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
    renderer.setPixelRatio(Math.min(Math.max(1, window.devicePixelRatio || 1), qualityTier === 'high' ? 1.5 : 1.25));
    renderer.setSize(w, h, false); camera.aspect = w / h;
    pipeline.resize(gl.drawingBufferWidth, gl.drawingBufferHeight); dirty = true;
  }

  function frame(now) {
    const elapsed = last ? Math.max(0, (now - last) / 1000) : 0; last = now;
    if (!radioModalOpen) advanceTitle(elapsed);
    // Only suspend real-time play; explicit debug steps still advance the simulation.
    const suspended = paused || radioModalOpen || rotateBlocked || hud.isSafetyOpen();
    if (!suspended) {
      if (elapsed > 0) fps = fps ? (fps * .91 + Math.min(240, 1 / elapsed) * .09) : 1 / elapsed;
      advance(Math.min(elapsed, .2));
    }
    if (!suspended || dirty) draw(suspended ? 1 : clamp(accumulator / stepSize, 0, 1));
    hud.tickRadio(sound.tickRadio(), sound.isMuted() || tabHidden);
    frameId = requestAnimationFrame(frame);
  }

  on(document, 'visibilitychange', () => {
    tabHidden = document.hidden;
    syncSuspension();
    if (tabHidden) {
      record.flush();
      cloud.sync();
      last = 0; accumulator = 0; resetInterpolation(); braking = throttling = false;
    }
  });
  on(window, 'resize', resize);

  function state() {
    const { activeChunks, recenterCount, seamMaxError, landmarkCount } = viaduct.getMetrics();
    const { tuck, sparkMode, headlightMode, wheelSpinRad, liveryId, helmetSkinId } = bike.getState();
    const { audioUnlocked, audioMuted, radioEnabled, radioPreview, radioVolume, gear, rpmNorm } = sound.getState();
    const { steerHold, throttle } = hud.getInputs();
    return {
      qualityTier, exposure: u.uExposure.value,
      weatherKey: s.weatherKey, weatherLabel: s.label, transitioning: s.transitioning, transitionProgress: s.transitionProgress,
      titleOpen, titleTransition, guideOpen: hud.isGuideOpen(), runDistanceS: runDistanceS(),
      liveryId, helmetSkinId, garageModalOpen: garageOpen,
      outfitId: customization.outfitId, laosjiUnlocked: record.unlocked, earnedThisRun,
      keybindModalOpen: hud.isKeybindModalOpen(), steerHold, throttle,
      paused: paused || radioModalOpen, rotateBlocked, pauseMenuOpen: hud.isPauseMenuOpen(), fullscreen: hud.isFullscreen(), firstPerson: preset === 3,
      radioModalOpen, radioTrackTitle: radio.current.title, radioTrackCount: radio.count,
      painterlyEnabled: painterly, cameraPreset: preset, speedKmh: speed, fps, drawCalls: renderer.info.render.calls,
      distanceS, lane, targetLane, sectionTheme: track.zone, shelter: track.shelter, landmarkCount,
      activeViaductChunks: activeChunks, recenterCount, seamMaxError,
      gameMode, activeTraffic: traffic.active, trafficMax: traffic.max, trafficAvoidances: traffic.avoidances,
      crashing, crashElapsed, invulnerability, collisionCount, nearMissCount, combo, bestCombo,
      challengeGameOver, settlementOpen, finalScore, isNewBest,
      peakSpeed: runPeakSpeed, peakOverdrive: runPeakOverdrive,
      cruiseScore: Math.round(cruiseScore), dodgeScore: Math.round(dodgeScore), nearMissScore: Math.round(nearMissScore),
      score: Math.round(score), bestScore: record.best, overdriveStacks, currentMaxSpeed, accelMultiplier,
      isAtCurrentCap: isAtCurrentCap(), extremeDodgeCount, lastDodgeGrade, overdrivePulse,
      overloadActive: overloadTimer > 0, overloadTimer, overloadChain, overloadExtreme: isOverloadExtreme(),
      overloadBraking: overloadBrake, scoreMultiplier: scoreMultiplier(), overloadReady: overdriveStacks > 0 && canDrive(),
      trafficSnapshot: traffic.snapshot(distanceS),
      activeCityChunks: cityscape.getMetrics().activeChunks, tuck, sparkMode, headlightMode, wheelSpinRad,
      audioUnlocked, audioMuted, radioEnabled, radioPreview, radioVolume, gear, rpmNorm,
      gpuGeometries: renderer.info.memory.geometries, gpuTextures: renderer.info.memory.textures,
      triangles: renderer.info.render.triangles, mrtActive: pipeline.mrtActive, rt0Type: pipeline.rt0Type, webglErrors, consoleErrors, pageErrors
    };
  }

  function samplePixels() {
    draw(1, true);
    const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight, n = width * height;
    const bytes = new Uint8Array(n * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    let sum = 0, sq = 0, black = 0, white = 0;
    for (let i = 0; i < bytes.length; i += 4) {
      const l = (bytes[i] * .2126 + bytes[i + 1] * .7152 + bytes[i + 2] * .0722) / 255;
      sum += l; sq += l * l; black += +(l < .008); white += +(l > .992);
    }
    const mean = sum / n;
    return {
      width, height, meanLuma: mean, stdLuma: Math.sqrt(Math.max(0, sq / n - mean * mean)),
      blackRatio: black / n, whiteRatio: white / n, hasNaN: pipeline.checkNonFinite()
    };
  }

  function setOverdriveStacks(stacks) {
    if (crashing || challengeGameOver || !Number.isFinite(stacks)) return;
    pendingDodge.serial = 0;
    const coasting = speed > currentMaxSpeed;
    applyStacks(stacks);
    if (!coasting) setSpeed(speed);
  }
  if (debug) window.__HIGHWAY_DEBUG__ = Object.freeze({
    setLivery, setHelmetSkin, setOutfit, setGarageModalOpen: hud.setGarageModalOpen,
    startGame(instant = false) { startGame(instant); }, setTitleOpen, setGuideOpen: hud.setGuideOpen,
    getKeybinds: hud.getKeybinds, setKeybind: hud.setKeybind, resetKeybinds: hud.resetKeybinds,
    setKeybindModalOpen: hud.setKeybindModalOpen,
    getRadioState: radio.getState, setRadioTrack: radio.select, nextRadioTrack: radio.next, prevRadioTrack: radio.prev,
    setRadioVolume: radio.setVolume, setRadioModalOpen: hud.setRadioModalOpen,
    addCustomTrackForTest(file) { return radio.importFiles([file]); },
    setWeather, setQuality,
    setTransitionSnapshot(from, to, progress) {
      machine.setTransitionSnapshot(from, to, progress); resetEyeAdapt(); dirty = true;
    },
    setPainterly, setCameraPreset: setCamera, setOverdriveStacks, triggerOverload, triggerLightning: trigger, pause, teleport, setLane,
    setSimulatedSpeed(kmh, allowOverdrive = false) {
      if (allowOverdrive && !overloadTimer && kmh > currentMaxSpeed && Number.isFinite(kmh)) {
        setOverdriveStacks(Math.ceil((kmh - BASE_MAX_SPEED) / OVERDRIVE_STEP_KMH));
      }
      setSpeed(kmh);
    },
    setMode, resetRun, setAudioMuted, setRadioEnabled, setPauseMenuOpen, toggleFullscreen: hud.toggleFullscreen,
    spawnTrafficTest(laneIndex, relMeters, speedKmh, archetypeIndex = 0) {
      dirty = true; return traffic.spawnTrafficTest(distanceS, laneIndex, relMeters, speedKmh, archetypeIndex);
    },
    step(dtSeconds, count = 1) {
      if (!Number.isFinite(dtSeconds * count) || !Number.isFinite(dtSeconds) || dtSeconds < 0 || !Number.isSafeInteger(count) || count < 0) throw new RangeError('Invalid step');
      advanceTitle(dtSeconds * count);
      advance(dtSeconds * count); dirty = true; draw();
    },
    getState: state, samplePixels
  });

  syncTrack(); resize(); draw();
  frameId = requestAnimationFrame(frame);
  hud.readySafety();

  function dispose() {
    record.flush();
    cancelAnimationFrame(frameId); abort.abort();
    unsubscribeRadio();
    cloud.dispose(); hud.dispose(); sound.dispose(); radio.dispose();
    explosion.dispose(); traffic.dispose(); bike.dispose(); cityscape.dispose(); cityTextures.dispose(); viaduct.dispose(); textures.dispose();
    sky.dispose(); pipeline.dispose(); renderer.dispose();
    if (debug) { delete window.__HIGHWAY_DEBUG__; console.error = originalError; }
  }
  on(window, 'pagehide', e => { if (e.persisted) record.flush(); else dispose(); });
  import.meta.hot?.dispose(dispose);
}

try {
  const safety = $('safetyScreen');
  if (document.body.classList.contains('safety-pending')) {
    on(safety, 'cancel', event => event.preventDefault());
    if (!safety.open) safety.showModal();
  }
  boot();
} catch (error) {
  $('acceptSafety').hidden = true;
  $('fault').hidden = false;
  $('fault').textContent = `无法启动观测台：${error.message}。请检查浏览器的 WebGL2 与硬件加速。`;
  console.error(error);
}
