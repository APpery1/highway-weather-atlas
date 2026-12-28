import * as T from 'three';
import {
  getBikeLivery, getHelmetSkin, loadCustomization, normalizeCustomization, saveCustomization, LAOSJI,
  getBikeTuning, getFlameTheme, normalizePlate, loadGarageExtras, saveGarageExtras
} from './config/customization.js';
import { createChallengeRecord } from './config/achievements.js';
import { createAchievementStore } from './config/badges.js';
import { createWeatherMachine, weatherPresets } from './config/weather.js';
import { createDrivingMechanics, createAutoWeatherCycle, resolveWeatherPhysicsActive } from './gameplay/drivingMechanics.js';
import { createPelicanExpress } from './gameplay/pelicanExpress.js';
import { createGhostReplay } from './gameplay/ghostReplay.js';
import { createMultiplayerExpress, getGridSlotPose } from './gameplay/multiplayerExpress.js';
import { createRoomClient } from './net/roomClient.js';
import { createP2pRoom, parseInviteParams } from './net/p2pRoom.js';
import { createRivalPool } from './entities/rivalPool.js';
import { frameUniforms, syncWeather } from './graphics/mrtMaterials.js';
import { createPipeline } from './graphics/postPipeline.js';
import { createCityTextures, createRoadTextures } from './graphics/textures.js';
import { createSkyWeather } from './world/skyWeather.js';
import { createPelicanBike } from './entities/pelicanBike.js';
import { createTrafficSystem, sweptOverlap } from './entities/traffic.js';
import { createRoadworkSystem } from './entities/roadwork.js';
import { createCheckpointGantry } from './entities/checkpointGantry.js';
import { createGhostRider } from './entities/ghostRider.js';
import { sampleRoadworkZone, createJumpController, evaluateSpecialPass, AIR_STEER_SCALE } from './gameplay/roadEvents.js';
import { createExplosionSystem, CRASH_TIME } from './entities/explosion.js';
import { createViaductSystem } from './world/viaduct.js';
import { createCityscapeSystem } from './world/cityscape.js';
import { CHUNK_LENGTH, ROUTE_CHUNKS, ROUTE_PERIOD, TUNNEL, RAMP, LANE_COUNT, laneOffset, sampleLane, sampleTrack, roadCrown, getShelterAmount } from './world/trackMath.js';
import { createSoundEngine } from './audio/soundEngine.js';
import { createBeatDetector } from './audio/beatDetector.js';
import { createRadioPlayer } from './audio/radioPlayer.js';
import defaultTrackUrl from './assets/audio/internationale.mp3';
import { createCloud } from './platform/toy.js';
import { createInputSafetyChecker, SAFE_RIDER_CALLSIGNS } from './platform/inputSafety.js';
import { createHUD } from './ui/hud.js';

const $ = id => document.getElementById(id);
const isLocalHost = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/.test(location.hostname) || location.protocol === 'file:';
const debugRequested = new URLSearchParams(location.search).get('debug') === '1';
const debug = isLocalHost && debugRequested;
const QUALITY_KEY = 'highway-atlas-quality-v1';
const AUTO_WEATHER_KEY = 'highway-atlas-auto-weather-v1';
const WEATHER_PHYSICS_KEY = 'highway-atlas-weather-physics-v1';
const trafficModeFor = mode => mode === 'casual' ? 'casual' : 'challenge';
const validWeatherPolicy = policy => policy === 'auto' || policy === 'on' || policy === 'off';
function saveWeatherPreference(key, value) {
  if (debugRequested) return;
  try { localStorage.setItem(key, String(value)); } catch { /* Keep the session choice. */ }
}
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
  renderer.debug.checkShaderErrors = debug;
  const gl = renderer.getContext(), scene = new T.Scene(), fx = new T.Scene(), u = frameUniforms();
  const machine = createWeatherMachine(), s = machine.state;
  let autoWeather = false, weatherPhysicsPolicy = 'auto';
  if (!debugRequested) {
    try {
      autoWeather = localStorage.getItem(AUTO_WEATHER_KEY) === 'true';
      const policy = localStorage.getItem(WEATHER_PHYSICS_KEY);
      if (validWeatherPolicy(policy)) weatherPhysicsPolicy = policy;
    } catch { /* Storage is optional. */ }
  }
  const camera = new T.PerspectiveCamera(48, 1, u.uClip.value.x, u.uClip.value.y);
  const pipeline = createPipeline(renderer, u), sky = createSkyWeather(renderer, scene, fx, u);
  let qualityTier = initialQuality();
  applyQuality();
  const textures = createRoadTextures(renderer), viaduct = createViaductSystem(scene, fx, u, textures);
  const cityTextures = createCityTextures(renderer), cityscape = createCityscapeSystem(scene, fx, u, cityTextures);
  const bike = createPelicanBike(scene, fx, u);
  const traffic = createTrafficSystem(scene, fx, u), explosion = createExplosionSystem(scene, fx, u);
  const roadwork = createRoadworkSystem(scene,u), jump = createJumpController(), rwState = {};
  const express = createPelicanExpress({ segmentMeters: ROUTE_PERIOD, readOnly: debugRequested });
  const ghost = createGhostReplay({ readOnly: debugRequested });
  const gantry = createCheckpointGantry(scene, fx, u);
  const ghostRider = createGhostRider(fx, u);
  const multi = createMultiplayerExpress();
  const rivalPool = createRivalPool(fx, u);
  const spectateFrame = sampleLane(0, 1);
  let multiModalOpen = false, multiGoUntil = 0, lastCountdownBeep = 0;
  let lastRoomState = null;
  const ghostSample = { active: false, runDistanceS: 0, lane: 1, lean: 0, deltaMeters: 0, finished: false };
  let runElapsed = 0;
  let currentRunSeed = 83617;
  let weatherRngSeed = 83617;
  function nextWeatherRand() {
    weatherRngSeed = (Math.imul(weatherRngSeed, 1664525) + 1013904223) >>> 0;
    return weatherRngSeed / 4294967296;
  }
  function generateRunSeed() {
    return ((Math.random() * 0xffffffff) >>> 0) || 1;
  }
  let shadowActive = false;
  let shadowTarget = null;
  let shadowTargetPayload = null;
  let shadowVerdict = null;
  let savedAutoWeatherBeforeShadow = null;
  let savedPolicyBeforeShadow = null;
  let shutterUntil=0, patrolFlashCount=0;
  let previousJumpHeight=0, previousJumpPitch=0;
  const radio = createRadioPlayer({ defaultTrackUrl, debug: debugRequested });
  const sound = createSoundEngine(radio);
  const beat = createBeatDetector();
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
  let pendingExpressOrigin = false;
  let rotateBlocked = false, garageOpen = false, garageTab = 'look', radioModalOpen = false;
  let previewWidth = 1, previewHeight = 1;
  let preset = 0, speed = TITLE_SPEED, paused = false, tabHidden = document.hidden, time = 0, yaw = 0, pitch = 0, fps = 0;
  let distanceS = 0, lane = 1, targetLane = 1, laneVelocity = 0, lean = 0, steer = 0, braking = false, throttling = false, shotSide = 1;
  let steerHoldDir = 0, steerHoldTime = 0, lastLaneSound = -Infinity;
  let previousS = distanceS, previousLane = lane, previousLean = lean, previousSteer = steer;
  let jointTime = -Infinity;
  let gameMode = 'casual', crashing = false, crashElapsed = 0, invulnerability = 0, culprit = 0;
  let syncCount = 0, syncCombo = 0, syncBadgeUntil = 0, syncBadgeText = '';
  let challengeGameOver = false, settlementDelay = 0, settlementOpen = false;
  let collisionCount = 0, nearMissCount = 0, combo = 0, bestCombo = 0, comboUntil = 0;
  const record = createChallengeRecord({ readOnly: debug, local: !sdk });
  const garageExtras = loadGarageExtras(debugRequested);
  const badges = createAchievementStore({ readOnly: debugRequested });
  if (!debug && !badges.isFlameUnlocked(garageExtras.flameId)) garageExtras.flameId = 'stock';
  let currentTuning = getBikeTuning(garageExtras.tuningId);
  const badgeMetrics = {
    syncCount: 0, slingshotCount: 0, blizzardSafeMeters: 0,
    thunderPasses: 0, mistPasses: 0, patrolFlashCount: 0,
    busPassCount: 0, jumpCount: 0, expressDeliveries: 0,
    expressFiveStarCount: 0, peakSpeedKmh: 0
  };
  function resetBadgeMetrics() {
    badgeMetrics.syncCount = 0;
    badgeMetrics.slingshotCount = 0;
    badgeMetrics.blizzardSafeMeters = 0;
    badgeMetrics.thunderPasses = 0;
    badgeMetrics.mistPasses = 0;
    badgeMetrics.patrolFlashCount = 0;
    badgeMetrics.busPassCount = 0;
    badgeMetrics.jumpCount = 0;
    badgeMetrics.expressDeliveries = 0;
    badgeMetrics.expressFiveStarCount = 0;
    badgeMetrics.peakSpeedKmh = 0;
  }
  let photoModeOpen = false, photoYaw = 0.42, photoPitch = 0.14, photoDist = 4.6, photoRoll = 0, photoFov = 46;
  let photoComicFrame = true, photoSavedWeather = null;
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
  const mechanics = createDrivingMechanics();
  const autoCycle = createAutoWeatherCycle({ segmentMeters: ROUTE_PERIOD, rng: nextWeatherRand });
  const mechInput = {
    dt: stepSize, time: 0, distanceS: 0, lane: 1, targetLane: 1, speedKmh: 90, shelter: 0,
    weatherKey: 'sunny', weatherState: s, weatherPhysicsPolicy: 'auto', gameMode: 'casual',
    cars: traffic.slots, lightningFlashed: false
  };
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
    draftCharge: 0, crosswindStrength: 0,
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
    autoWeather, weatherPhysicsPolicy, weatherPhysicsActive: resolveWeatherPhysicsActive(weatherPhysicsPolicy, gameMode),
    draftCharge: 0, drafting: false, slingshotActive: false,
    crosswindPhase: 'calm', crosswindDir: 0, thunderChargeActive: false, weatherTag: '',
    weatherDescription: s.description,
    transitioning: s.transitioning,
    transitionProgress: s.transitionProgress,
    gameMode,
    syncActive: false, syncText: '', chorusActive: false, beatPulse: 0,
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
    gear: 1,
    expressActive: false,
    expressTimeLeft: 45,
    expressIntegrity: 100,
    expressDeliveries: 0,
    expressFiveStarRate: 0,
    expressTips: 0,
    expressBestTips: 0,
    expressIsNewBest: false,
    expressOrderName: '',
    expressDistanceToGate: ROUTE_PERIOD,
    expressFinishReason: '',
    shadowActive: false,
    shadowFinished: false,
    shadowDeltaMeters: 0,
    shadowTargetScore: 0,
    shadowTargetMode: '',
    shadowVerdict: null,
    multiActive: false,
    multiOnline: false,
    multiPhase: 'idle',
    multiCountdownBeep: 0,
    multiGoActive: false,
    multiAliveCount: 0,
    multiSpectateName: '',
    multiStandings: null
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
    const m = mechanics.getState(), driving = !titleOpen && !audioFrame.crashing;
    audioFrame.draftCharge = driving ? m.draftCharge : 0;
    audioFrame.crosswindStrength = driving ? m.crosswindStrength : 0;
    audioFrame.sectionTheme = track.zone;
    audioFrame.shelter = track.shelter;
    audioFrame.weather = s;
    audioFrame.cameraPreset = preset;
    audioFrame.airborne = jump.getState().airborne;
    let nearest=Infinity, relSpeed=0;
    if (driving) {
      for(const v of traffic.slots) if(v.active&&v.spec.type==='patrol') { const d=Math.abs(v.s-distanceS); if(d<nearest&&d<65){nearest=d;relSpeed=speed-v.v*3.6;} }
    }
    audioFrame.patrolProximity=nearest<65?1-nearest/65:0; audioFrame.patrolRelSpeed=relSpeed;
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
  function setAutoWeather(enabled) {
    autoWeather = !!enabled;
    autoCycle.syncToWeather(s.weatherKey, distanceS);
    saveWeatherPreference(AUTO_WEATHER_KEY, autoWeather);
    notify(autoWeather ? '自动气象环游 · 每 1.6 KM 轮换' : '自动气象环游 · 已关闭');
  }
  function setWeatherPhysicsPolicy(policy) {
    if (!validWeatherPolicy(policy)) throw new RangeError('未知天气物理设置');
    weatherPhysicsPolicy = policy;
    saveWeatherPreference(WEATHER_PHYSICS_KEY, policy);
    dirty = true;
  }
  function cycleWeatherPhysicsPolicy() {
    setWeatherPhysicsPolicy(weatherPhysicsPolicy === 'auto' ? 'on' : weatherPhysicsPolicy === 'on' ? 'off' : 'auto');
  }
  function recordWeatherIfActive(key) {
    if (!titleOpen && !crashing && !challengeGameOver && (gameMode === 'challenge' || gameMode === 'express')) {
      ghost.recordWeatherChange(runElapsed, key);
    }
  }
  function isWeatherManualLocked() {
    return !titleOpen && !photoModeOpen && (gameMode === 'challenge' || gameMode === 'express');
  }
  function setWeather(key, instant = false, fromUser = false) {
    if (fromUser && isWeatherManualLocked()) {
      notify('挑战 / 急送模式下气象自动轮换，不可手动切换', 1.5);
      dirty = true;
      return false;
    }
    machine.setWeather(key, instant);
    if (autoWeather) {
      autoWeather = false;
      saveWeatherPreference(AUTO_WEATHER_KEY, false);
    }
    autoCycle.syncToWeather(key, distanceS);
    recordWeatherIfActive(key);
    if (instant) resetEyeAdapt();
    dirty = true;
    return true;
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
    const ms = multi.getState();
    const multiLocked = ms.active && ms.phase !== 'racing';
    return !titleOpen && !titleRemaining && !paused && !radioModalOpen && !multiModalOpen && !multiLocked &&
      !tabHidden && !rotateBlocked && !crashing && !challengeGameOver && !hud.isPauseMenuOpen() && !hud.isGuideOpen();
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
    overloadTimer = OVERLOAD_SECONDS * currentTuning.overloadDurScale + (triggerBeatSync() ? .35 : 0);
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
  function triggerBeatSync() {
    if (!beat.getState().inBeatWindow) return false;
    syncCount++; syncCombo++;
    u.uSyncPulse.value = 1;
    syncBadgeUntil = time + 1.15;
    syncBadgeText = syncCombo >= 2 ? `SYNC ×${syncCombo}` : 'SYNC!';
    sound.playBeatSync(syncCombo);
    dirty = true;
    return true;
  }
  // Count the last powered tick (including encounters) before the fuse goes out.
  function advanceOverload() {
    if (overloadTimer > 0) {
      overloadTimer -= stepSize * (beat.getState().chorusActive ? .80 : 1.0);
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
    currentMaxSpeed = BASE_MAX_SPEED + currentTuning.speedCapBonusKmh + overdriveStacks * OVERDRIVE_STEP_KMH;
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
    speed = Math.min(speed, BASE_MAX_SPEED + currentTuning.speedCapBonusKmh);
    pendingDodge.serial = overdrivePulse = combo = comboUntil = 0;
    eventGrade = '';
    applyStacks(0);
  }
  function resetMechanics() {
    mechanics.reset();
    mechInput.lightningFlashed = false;
    u.uDraftCharge.value = u.uSlingshotPulse.value = 0;
  }
  function clearScore() {
    jump.reset();
    resetMechanics();
    resetBadgeMetrics();
    syncCount = syncCombo = 0; syncBadgeUntil = 0; syncBadgeText = ''; u.uSyncPulse.value = 0;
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
  function finishExpressRun(ex, delaySec = 0.35) {
    runPeakSpeed = Math.max(runPeakSpeed, speed);
    runPeakOverdrive = Math.max(runPeakOverdrive, overdriveStacks);
    hud.clearInputs();
    braking = throttling = false;
    speed = laneVelocity = lean = steer = fovRelease = 0;
    const ms = multi.getState();
    if (ms.active) {
      const localSlot = ms.players[ms.localSlot];
      const localDist = Math.max(0, distanceS - (runOriginS + localSlot.gridOffsetS));
      multi.syncLocalPlayer({
        s: distanceS - runOriginS,
        runDistanceS: localDist,
        lane,
        lean: 0,
        speedKmh: 0,
        airHeight: 0,
        tips: ex.tips,
        deliveries: ex.deliveries,
        fiveStarCount: ex.fiveStarCount,
        integrity: ex.integrity,
        timeLeft: ex.timeLeft,
        finished: true,
        finishReason: ex.finishReason || 'timeout'
      });
      if (ms.online) sendOnlineState(multi.buildLocalPacket(), true);
      multi.step(0.001);
      clearOverdrive();
      resetInterpolation();
      dirty = true;
      return;
    }
    challengeGameOver = true;
    settlementDelay = delaySec;
    settlementOpen = false;
    const tips = Math.round(ex.tips || 0);
    if (tips > 0) {
      ghost.saveRecordedRun({ score: tips, at: Date.now() });
      hud.refreshRuns();
    }
    if (shadowActive && shadowTarget) {
      shadowVerdict = {
        won: tips > shadowTarget.score,
        diff: tips - shadowTarget.score,
        targetScore: shadowTarget.score,
        mode: 'express'
      };
    }
    clearOverdrive();
    resetInterpolation();
    dirty = true;
  }
  function restoreShadowSettingsIfNeeded() {
    if (savedAutoWeatherBeforeShadow !== null) {
      autoWeather = savedAutoWeatherBeforeShadow;
      savedAutoWeatherBeforeShadow = null;
    }
    if (savedPolicyBeforeShadow !== null) {
      weatherPhysicsPolicy = savedPolicyBeforeShadow;
      savedPolicyBeforeShadow = null;
    }
  }
  function setMode(mode) {
    if (mode !== 'casual' && mode !== 'challenge' && mode !== 'express') return;
    if (mode === gameMode && !shadowActive && !multi.getState().active) return;
    const wasEnded = challengeGameOver || settlementOpen || crashing || multi.getState().active;
    const label = mode === 'casual' ? '休闲模式 · 自由巡航' : mode === 'challenge' ? '挑战模式 · 高速穿插' : '鹈鹕急送 · 限时送达';
    if (multi.getState().active) { multi.stop(); disconnectAllOnline(); }
    ghost.stopPlayback();
    shadowActive = false;
    shadowTarget = null;
    shadowTargetPayload = null;
    shadowVerdict = null;
    restoreShadowSettingsIfNeeded();
    gameMode = mode;
    if (wasEnded) {
      resetRun();
      notify(label);
      return;
    }
    currentRunSeed = mode === 'casual' ? 83617 : generateRunSeed();
    weatherRngSeed = (currentRunSeed ^ 0x9e3779b9) >>> 0 || 1;
    traffic.reset(trafficModeFor(mode), distanceS, lane, mode === 'casual' ? undefined : currentRunSeed);
    if (titleOpen) {
      if (mode !== 'express') express.stop();
      syncHud();
      return;
    }
    // Apply the hard cap immediately, ease the extra angle out over a few frames.
    fovRelease = T.MathUtils.smoothstep(speed, BASE_MAX_SPEED, 350);
    clearScore();
    runElapsed = 0;
    ghostSample.active = false;
    ghostSample.finished = false;
    ghostSample.deltaMeters = 0;
    if (mode === 'express') {
      if (paused) pendingExpressOrigin = true;
      else { pendingExpressOrigin = false; runOriginS = distanceS; }
      express.start();
      autoCycle.syncToWeather(s.weatherKey, distanceS);
      ghost.beginRecording({
        mode: 'express',
        seed: traffic.seed,
        startS: distanceS,
        initialWeather: s.weatherKey,
        autoWeather,
        weatherPhysicsPolicy
      });
      ghost.record(0, 0, lane, lean);
    } else {
      pendingExpressOrigin = false;
      express.stop();
      if (mode === 'challenge') {
        if (paused) pendingExpressOrigin = true;
        else runOriginS = distanceS;
        ghost.beginRecording({
          mode: 'challenge',
          seed: traffic.seed,
          startS: distanceS,
          initialWeather: s.weatherKey,
          autoWeather,
          weatherPhysicsPolicy
        });
        ghost.record(0, 0, lane, lean);
      } else {
        ghost.beginRecording({ mode: '' });
      }
    }
    syncAudioFrame(); sound.update(0, audioFrame);
    notify(label);
  }
  function toggleMode() {
    setMode(gameMode === 'casual' ? 'challenge' : gameMode === 'challenge' ? 'express' : 'casual');
  }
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

  function prepareRun(startS, initialSpeed, shadowRun = null) {
    if (photoModeOpen) exitPhotoMode(false);
    jump.reset();
    resetBadgeMetrics();
    patrolFlashCount = 0;
    syncCount = syncCombo = 0; syncBadgeUntil = 0; syncBadgeText = ''; u.uSyncPulse.value = 0;
    jointTime = lastLaneSound = -Infinity;
    challengeGameOver = false; settlementDelay = 0; settlementOpen = false;
    hud.clearInputs(); braking = throttling = crashing = false; explosion.reset();
    crashElapsed = invulnerability = culprit = collisionCount = nearMissCount = combo = bestCombo = comboUntil = 0;
    distanceS = runOriginS = startS;
    pendingExpressOrigin = false;
    eventUntil = laneVelocity = lean = steer = accumulator = 0;
    lane = targetLane = shotSide = 1; speed = initialSpeed;
    runElapsed = 0;
    clearScore(); fovRelease = 0;
    shadowVerdict = null;
    if (shadowRun) {
      if (savedAutoWeatherBeforeShadow === null) savedAutoWeatherBeforeShadow = autoWeather;
      if (savedPolicyBeforeShadow === null) savedPolicyBeforeShadow = weatherPhysicsPolicy;
      shadowActive = true;
      shadowTarget = shadowRun;
      autoWeather = !!shadowRun.autoWeather;
      weatherPhysicsPolicy = validWeatherPolicy(shadowRun.weatherPhysicsPolicy) ? shadowRun.weatherPhysicsPolicy : 'auto';
      machine.setWeather(shadowRun.initialWeather, true);
      currentRunSeed = shadowRun.seed;
    } else {
      ghost.stopPlayback();
      shadowActive = false;
      shadowTarget = null;
      shadowTargetPayload = null;
      restoreShadowSettingsIfNeeded();
      currentRunSeed = gameMode === 'casual' ? 83617 : generateRunSeed();
    }
    weatherRngSeed = (currentRunSeed ^ 0x9e3779b9) >>> 0 || 1;
    if (!titleOpen && gameMode === 'express') express.start();
    else express.stop();
    ghostSample.active = false;
    ghostSample.finished = false;
    ghostSample.deltaMeters = 0;
    autoCycle.syncToWeather(s.weatherKey, distanceS);
    sampleRoadworkZone(distanceS, rwState);
    traffic.reset(trafficModeFor(gameMode), distanceS, lane, gameMode === 'casual' ? undefined : currentRunSeed);
    if (!titleOpen && (gameMode === 'challenge' || gameMode === 'express')) {
      ghost.beginRecording({
        mode: gameMode,
        seed: traffic.seed,
        startS: distanceS,
        initialWeather: s.weatherKey,
        autoWeather,
        weatherPhysicsPolicy
      });
      ghost.record(0, 0, lane, lean);
    } else {
      ghost.beginRecording({ mode: '' });
    }
    resetInterpolation(); syncTrack();
    resetEyeAdapt();
    syncAudioFrame(); sound.update(0, audioFrame);
    dirty = true;
  }
  function startShadowChallenge(runOrId) {
    const target = ghost.startPlayback(runOrId);
    if (!target) {
      notify('暂无可挑战的影子记录');
      return false;
    }
    shadowTargetPayload = typeof runOrId === 'object' && runOrId !== null ? runOrId : null;
    if (photoModeOpen) exitPhotoMode(false);
    if (titleOpen || titleRemaining > 0) setTitle(false, true);
    hud.setRadioModalOpen(false);
    hud.setGarageModalOpen(false);
    if (hud.isPauseMenuOpen()) setPauseMenuOpen(false);
    hud.setGuideOpen(false);
    hud.setDrawerOpen(false);
    hud.closeRunsModal();
    paused = false;
    gameMode = target.mode;
    prepareRun(Number.isFinite(target.startS) ? target.startS : 0, 90, target);
    syncSuspension();
    const scoreTag = target.mode === 'express'
      ? `急送 ¥${target.score.toLocaleString('en-US')}`
      : `${target.score.toLocaleString('en-US')} 分`;
    notify(`⚡ 影战开启 · 目标 ${scoreTag} · 同车流同气象`, 2.4, 'extreme');
    syncHud();
    return true;
  }
  function retryShadowChallenge() {
    if (!shadowTarget) return false;
    return startShadowChallenge(shadowTargetPayload || shadowTarget.id);
  }
  function startMultiRace({
    online = false,
    roomCode = '',
    roomSeed = generateRunSeed(),
    weatherKey = s.weatherKey,
    localSlot = 5,
    localName = '鹈鹕一号',
    roster = null,
    fillBots = true
  } = {}) {
    if (photoModeOpen) exitPhotoMode(false);
    if (titleOpen || titleRemaining > 0) setTitle(false, true);
    hud.setRadioModalOpen(false);
    hud.setGarageModalOpen(false);
    hud.setMultiModalOpen(false);
    if (hud.isPauseMenuOpen()) setPauseMenuOpen(false);
    hud.setGuideOpen(false);
    hud.setDrawerOpen(false);
    hud.closeRunsModal();
    paused = false;

    ghost.stopPlayback();
    shadowActive = false;
    shadowTarget = null;
    shadowTargetPayload = null;
    shadowVerdict = null;
    restoreShadowSettingsIfNeeded();

    gameMode = 'express';
    const ms = multi.startRace({ online, roomCode, roomSeed, weatherKey, localSlot, localName, roster, fillBots });
    const grid = getGridSlotPose(ms.localSlot);
    lastCountdownBeep = ms.countdownBeep;
    multiGoUntil = 0;

    jump.reset();
    resetBadgeMetrics();
    patrolFlashCount = 0;
    syncCount = syncCombo = 0; syncBadgeUntil = 0; syncBadgeText = ''; u.uSyncPulse.value = 0;
    jointTime = lastLaneSound = -Infinity;
    challengeGameOver = false; settlementDelay = 0; settlementOpen = false;
    hud.clearInputs(); braking = throttling = crashing = false; explosion.reset();
    crashElapsed = invulnerability = culprit = collisionCount = nearMissCount = combo = bestCombo = comboUntil = 0;
    runOriginS = 0;
    distanceS = grid.gridOffsetS;
    pendingExpressOrigin = false;
    eventUntil = laneVelocity = lean = steer = accumulator = 0;
    lane = targetLane = grid.lane;
    shotSide = lane < 1.5 ? 1 : -1;
    speed = 0;
    runElapsed = 0;
    clearScore(); fovRelease = 0;
    express.start();
    machine.setWeather(ms.weatherKey, true);
    currentRunSeed = ms.roomSeed;
    weatherRngSeed = (ms.roomSeed ^ 0x9e3779b9) >>> 0 || 1;
    autoCycle.syncToWeather(s.weatherKey, 0);
    sampleRoadworkZone(0, rwState);
    traffic.reset('challenge', 0, grid.lane, ms.roomSeed);
    // Keep the 2x4 starting grid and opening 55m launch runway clear across all 4 lanes.
    for (let l = 0; l < LANE_COUNT; l++) traffic.clearRecovery(0, l, 0);
    ghost.beginRecording({ mode: '' });
    resetInterpolation(); syncTrack(); resetEyeAdapt();
    syncSuspension();
    syncAudioFrame(); sound.update(0, audioFrame);
    notify(`🏁 八人急送发车位 · ${grid.row === 0 ? '前排' : '后排'} ${grid.lane + 1} 车道 · 准备发车!`, 2.2, 'extreme');
    dirty = true;
    syncHud();
    return ms;
  }

  function exitMultiRace(reopenLobby = false) {
    multi.stop();
    disconnectAllOnline();
    prepareRun(0, 90);
    if (reopenLobby) hud.setMultiModalOpen(true);
    else notify('已退出八人急送赛');
    syncHud();
  }

  function resetRun() {
    if (titleOpen || titleRemaining > 0) setTitle(false, true);
    const ms = multi.getState();
    if (ms.active) {
      if (!ms.online) {
        const local = ms.players[ms.localSlot];
        startMultiRace({ localSlot: ms.localSlot, localName: local.name, weatherKey: s.weatherKey });
        return;
      }
      exitMultiRace(false);
      return;
    }
    prepareRun(0, 90);
    notify('重新出发');
    syncHud();
  }
  function setTitle(open, instant) {
    if (photoModeOpen) exitPhotoMode(false);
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
      cityscape.recenter(delta); sky.recenter(delta); bike.recenter(delta); roadwork.recenter(delta);
      gantry.recenter();
      traffic.recenter(delta); explosion.recenter(delta);
      pos.sub(delta); view.pos.sub(delta); camera.position.sub(delta); focus.sub(delta);
    }
    sky.follow(pos, tangent, right);
  }
  function resetInterpolation() {
    previousS = distanceS; previousLane = lane; previousLean = lean; previousSteer = steer;
    previousJumpHeight = 0;
    previousJumpPitch = 0;
  }
  function teleport(metres) {
    if (!Number.isFinite(metres)) throw new RangeError('Invalid distance');
    jump.reset();
    pendingDodge.serial = 0;
    resetMechanics();
    jointTime = -Infinity;
    runOriginS = 0;
    distanceS = metres; sampleRoadworkZone(distanceS, rwState); traffic.reset(trafficModeFor(gameMode), distanceS, lane); resetInterpolation(); syncTrack();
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
    const msCam = multi.getState();
    if (!garageOpen && !photoModeOpen && msCam.active && msCam.phase === 'spectating' && msCam.spectateSlot >= 0) {
      const target = msCam.players[msCam.spectateSlot];
      if (target && target.active) {
        sampleLane(runOriginS + target.s, target.lane, target.airHeight || 0, spectateFrame);
        spectateFrame.pos.sub(origin);
        camera.position.copy(spectateFrame.pos)
          .addScaledVector(spectateFrame.right, 0.85)
          .addScaledVector(spectateFrame.up, 2.25)
          .addScaledVector(spectateFrame.tangent, -5.4);
        focus.copy(spectateFrame.pos)
          .addScaledVector(spectateFrame.up, 1.30)
          .addScaledVector(spectateFrame.tangent, 8.5);
        camera.up.copy(spectateFrame.up);
        camera.lookAt(focus);
        camera.fov = 52;
        camera.updateProjectionMatrix();
        return;
      }
    }
    if (garageOpen) {
      const side = laneNow < 1.5 ? 1 : -1;
      focus.copy(pos).addScaledVector(up, .89).addScaledVector(right, -.78 * Math.sin(roll));
      const rearView = garageTab === 'tuning';
      camera.position.copy(focus)
        .addScaledVector(right, side * (rearView ? 1.85 : 2.35))
        .addScaledVector(tangent, rearView ? -2.05 : 1.58)
        .addScaledVector(up, rearView ? .54 : .62);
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
    if (photoModeOpen) {
      focus.copy(pos).addScaledVector(up, 0.85);
      const cosP = Math.cos(photoPitch), sinP = Math.sin(photoPitch);
      const sinY = Math.sin(photoYaw), cosY = Math.cos(photoYaw);
      camera.position.copy(focus)
        .addScaledVector(right, sinY * cosP * photoDist)
        .addScaledVector(up, sinP * photoDist)
        .addScaledVector(tangent, -cosY * cosP * photoDist);
      const localBack = cameraDelta.copy(pos).sub(camera.position).dot(tangent);
      const local = sampleTrack(view.s - localBack, cameraFrame);
      cameraDelta.copy(camera.position).add(origin).sub(local.pos);
      const camX = cameraDelta.dot(local.right);
      const camH = cameraDelta.dot(local.up) - roadCrown(camX);
      const maxH = (view.shelter > .05 || getShelterAmount(view.s - localBack) > .05) ? 5.5 : 14.0;
      camera.position.addScaledVector(local.up, clamp(camH, 0.45, maxH) - camH);
      camera.up.copy(up);
      camera.lookAt(focus);
      camera.rotateZ(photoRoll);
      camera.fov = clamp(photoFov, 26, 85);
      camera.updateProjectionMatrix();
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
    const jumpHeight=jump.getState().height;
    let fov = T.MathUtils.lerp(shot.fov, shot.maxFov, rush) + (shot.odFov - shot.maxFov) * Math.max(od, fovRelease) + 1.65 * kick + 3.5*T.MathUtils.smoothstep(jumpHeight,0,2.2);
    fov += u.uOverload.value * (2 + 4 * T.MathUtils.smoothstep(speed, OVERLOAD_INFERNO_KMH, 700)) + u.uOverloadThrust.value * 1.5;
    if (shot.firstPerson) {
      // Reserve horizontal space for both hands in portrait without stretching the projection.
      const narrow = clamp((1 / camera.aspect - 1.05) / 1.12, 0, 1);
      const height = 1.315 + .12 * narrow - .018 * rush + vibration * .36;
      const back = Math.max(.165, .28 + .24 * narrow + .19 * Math.abs(roll) - .052 * rush - .022 * od - .01 * kick);
      fov += 2 * (1 - od) + narrow * (31 - 10 * rush - 5 * od);
      camera.position.copy(pos).addScaledVector(up, height * Math.cos(roll)+jumpHeight*.65)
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
      camera.position.copy(pos).addScaledVector(right, lateral).addScaledVector(up, height+jumpHeight*.65).addScaledVector(tangent, -back + .09 * kick);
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
    bike.setFirstPerson(!garageOpen && !photoModeOpen && preset === 3 && titleTransition <= COCKPIT_ENTRY);
    shotSide = lane < 1.5 ? 1 : -1; yaw = pitch = 0; dirty = true;
  }
  function trigger(zone = 1, fromUser = false) {
    if (fromUser && isWeatherManualLocked()) {
      notify('挑战 / 急送模式下不可手动触发闪电', 1.3);
      dirty = true;
      return;
    }
    const z = clamp(Math.trunc(zone) || 0, 0, 2);
    sky.triggerLightning(z);
    lastThunderTime = time;
    if (s.weatherKey === 'thunder' && resolveWeatherPhysicsActive(weatherPhysicsPolicy, gameMode)) mechanics.triggerThunderCharge();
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
    sound.setPaused(titleOpen || paused || rotateBlocked || radioModalOpen || multiModalOpen, radioModalOpen, tabHidden);
  }
  function pause(value) {
    jointTime = -Infinity;
    if (value) { hud.clearSteering(); record.flush(); cloud.sync(); }
    paused = !!value; accumulator = 0; last = performance.now(); resetInterpolation();
    if (!paused && photoModeOpen) exitPhotoMode(false);
    if (!paused && pendingExpressOrigin) {
      pendingExpressOrigin = false; runOriginS = distanceS;
      if (gameMode === 'express') express.start();
      if (gameMode === 'express' || gameMode === 'challenge') {
        ghost.beginRecording({
          mode: gameMode,
          seed: traffic.seed,
          startS: distanceS,
          initialWeather: s.weatherKey,
          autoWeather,
          weatherPhysicsPolicy
        });
        ghost.record(0, 0, lane, lean);
      }
    }
    syncSuspension();
    if (!paused && hud.isPauseMenuOpen()) hud.setPauseMenuOpen(false);
    dirty = true;
  }

  function setPauseMenuOpen(open) {
    if (photoModeOpen && open) exitPhotoMode(false);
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
    hud.syncGarage(
      getBikeLivery(customization.liveryId),
      getHelmetSkin(customization.helmetSkinId),
      customization.outfitId === LAOSJI.id,
      record.best,
      {
        tuningId: garageExtras.tuningId,
        flameId: garageExtras.flameId,
        plateText: garageExtras.plateText,
        unlockedIds: badges.getUnlockedIds(),
        unlockedCount: badges.getUnlockedCount(),
        plateUnlocked: badges.isPlateUnlocked()
      }
    );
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
  function setTuning(id) {
    const next = getBikeTuning(id);
    garageExtras.tuningId = next.id;
    currentTuning = next;
    saveGarageExtras(garageExtras, debugRequested);
    applyStacks(overdriveStacks);
    syncGarage();
    dirty = true;
    return next.id;
  }
  function setFlame(id) {
    const next = getFlameTheme(id);
    if (!debug && !badges.isFlameUnlocked(next.id)) return false;
    garageExtras.flameId = next.id;
    saveGarageExtras(garageExtras, debugRequested);
    bike.setFlameTheme(next);
    syncGarage();
    dirty = true;
    return true;
  }
  const inputSafety = createInputSafetyChecker(sdk, { readOnly: debugRequested });

  async function verifyMultiInputs({ name = '', roomCode = '', serverUrl = '' } = {}) {
    const cleanName = String(name || '').trim() || SAFE_RIDER_CALLSIGNS[0];
    if (inputSafety.inToy) hud.setMultiStatus('正在进行内容安全检测…');
    const nameCheck = await inputSafety.check(cleanName, 'racer_name');
    if (!nameCheck.ok) {
      hud.setMultiStatus(nameCheck.reason);
      return { ok: false, reason: nameCheck.reason };
    }
    hud.setVerifiedMultiName(cleanName);
    if (roomCode && String(roomCode).trim()) {
      const codeCheck = await inputSafety.check(String(roomCode).trim(), 'room_code');
      if (!codeCheck.ok) {
        hud.setMultiStatus(codeCheck.reason);
        return { ok: false, reason: codeCheck.reason };
      }
    }
    if (serverUrl && String(serverUrl).trim()) {
      const urlCheck = await inputSafety.check(String(serverUrl).trim(), 'server_url');
      if (!urlCheck.ok) {
        hud.setMultiStatus(urlCheck.reason);
        return { ok: false, reason: urlCheck.reason };
      }
    }
    return { ok: true, name: cleanName };
  }

  function applyPlateVerified(normalized) {
    garageExtras.plateText = normalized;
    saveGarageExtras(garageExtras, debugRequested);
    bike.setPlateText(normalized);
    syncGarage();
    if (photoModeOpen) syncPhotoHud();
    dirty = true;
    return normalized;
  }

  function setPlate(text) {
    if (!debug && !badges.isPlateUnlocked()) return { ok: false, reason: '尚未解锁定制尾牌' };
    const normalized = normalizePlate(text);
    if (debug || !inputSafety.inToy) {
      return applyPlateVerified(normalized);
    }
    return inputSafety.check(normalized, 'license_plate').then(verdict => {
      if (!verdict.ok) {
        hud.setPlateFeedback(verdict.reason, true);
        return { ok: false, reason: verdict.reason };
      }
      return applyPlateVerified(normalized);
    });
  }
  function resetGarage() {
    applyCustomization('emerald', 'classic');
    garageExtras.tuningId = 'balanced';
    garageExtras.flameId = 'stock';
    currentTuning = getBikeTuning('balanced');
    saveGarageExtras(garageExtras, debugRequested);
    applyStacks(overdriveStacks);
    bike.setFlameTheme(getFlameTheme('stock'));
    syncGarage();
    dirty = true;
  }

  function photoUiState() {
    return {
      yaw: photoYaw,
      pitch: photoPitch,
      dist: photoDist,
      roll: photoRoll,
      fov: photoFov,
      comicFrame: photoComicFrame,
      weatherKey: s.weatherKey,
      speedKmh: speed,
      plateText: garageExtras.plateText
    };
  }
  function syncPhotoHud() {
    hud.syncPhotoUI(photoUiState());
  }
  function exitPhotoMode(reopenPause = true) {
    if (!photoModeOpen) return false;
    if (photoSavedWeather && photoSavedWeather !== s.weatherKey) {
      machine.setWeather(photoSavedWeather, true);
      resetEyeAdapt();
    }
    photoSavedWeather = null;
    photoModeOpen = false;
    bike.setFirstPerson(!garageOpen && preset === 3 && titleTransition <= COCKPIT_ENTRY);
    hud.setPhotoModeOpen(false);
    if (reopenPause && !titleOpen && paused) {
      syncHud();
      hud.setPauseMenuOpen(true);
    }
    dirty = true;
    draw(1, true);
    return false;
  }
  function setPhotoModeOpen(open) {
    const next = !!open;
    if (next === photoModeOpen) return photoModeOpen;
    if (!next) return exitPhotoMode(true);
    if (titleOpen) return false;
    photoSavedWeather = s.weatherKey;
    photoYaw = 0.42;
    photoPitch = 0.14;
    photoDist = 4.6;
    photoRoll = 0;
    photoFov = 46;
    if (!paused) pause(true);
    hud.setPauseMenuOpen(false);
    hud.setDrawerOpen(false);
    hud.setGarageModalOpen(false);
    hud.setGuideOpen(false);
    photoModeOpen = true;
    bike.setFirstPerson(false);
    hud.setPhotoModeOpen(true, photoUiState());
    dirty = true;
    draw(1, true);
    return true;
  }
  function setPhotoParams(params = {}) {
    if (!params || typeof params !== 'object') return photoUiState();
    if (Number.isFinite(params.yaw)) photoYaw = params.yaw;
    if (Number.isFinite(params.pitch)) photoPitch = clamp(params.pitch, -0.20, 0.80);
    if (Number.isFinite(params.roll)) photoRoll = clamp(params.roll, -0.55, 0.55);
    if (Number.isFinite(params.fov)) photoFov = clamp(params.fov, 26, 85);
    if (Number.isFinite(params.dist)) photoDist = clamp(params.dist, 2.4, 9.5);
    if (typeof params.comicFrame === 'boolean') photoComicFrame = params.comicFrame;
    syncPhotoHud();
    dirty = true;
    if (photoModeOpen) draw(1, true);
    return photoUiState();
  }
  function setPhotoWeather(key) {
    if (!photoModeOpen || !(key in weatherPresets)) return;
    machine.setWeather(key, true);
    resetEyeAdapt();
    syncPhotoHud();
    dirty = true;
    draw(1, true);
  }
  function dragPhotoCamera(dx, dy) {
    if (!photoModeOpen) return;
    photoYaw -= dx * 0.0065;
    photoPitch = clamp(photoPitch + dy * 0.005, -0.18, 0.78);
    dirty = true;
    draw(1, true);
  }
  function zoomPhotoCamera(deltaY) {
    if (!photoModeOpen || !Number.isFinite(deltaY)) return;
    photoDist = clamp(photoDist + Math.sign(deltaY) * 0.35, 2.4, 9.5);
    dirty = true;
    draw(1, true);
  }
  function capturePhoto() {
    draw(1, true);
    const w = canvas.width || gl.drawingBufferWidth || 1280;
    const h = canvas.height || gl.drawingBufferHeight || 720;
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const ctx = out.getContext('2d');
    if (!ctx) return { ok: false, width: 0, height: 0 };
    ctx.drawImage(canvas, 0, 0, w, h);
    if (photoComicFrame) {
      const unit = Math.max(1, Math.min(w, h) / 720);
      const border = Math.round(18 * unit);
      ctx.save();
      ctx.strokeStyle = '#141418';
      ctx.lineWidth = border * 2;
      ctx.strokeRect(0, 0, w, h);
      ctx.strokeStyle = '#fff9ed';
      ctx.lineWidth = Math.max(2, Math.round(2.5 * unit));
      ctx.strokeRect(border + 2 * unit, border + 2 * unit, w - 2 * (border + 2 * unit), h - 2 * (border + 2 * unit));
      const slashLen = Math.round(86 * unit);
      const slashThick = Math.round(12 * unit);
      ctx.fillStyle = '#00e5a0';
      ctx.beginPath();
      ctx.moveTo(border, border);
      ctx.lineTo(border + slashLen, border);
      ctx.lineTo(border + slashLen - slashThick, border + slashThick);
      ctx.lineTo(border, border + slashThick);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#ff6b1a';
      ctx.beginPath();
      ctx.moveTo(w - border, border);
      ctx.lineTo(w - border - slashLen, border);
      ctx.lineTo(w - border - slashLen + slashThick, border + slashThick);
      ctx.lineTo(w - border, border + slashThick);
      ctx.closePath();
      ctx.fill();
      const padX = Math.round(26 * unit);
      const padY = Math.round(24 * unit);
      const stampH = Math.round(56 * unit);
      const weatherName = weatherPresets[s.weatherKey]?.label || s.label || '晴天';
      const subLine = `${weatherName} · ${Math.round(speed)} KM/H · ${garageExtras.plateText}`;
      const mainLine = 'HIGHWAY ATLAS // 高架环游';
      ctx.font = `900 ${Math.round(18 * unit)}px "Arial Black", "Microsoft YaHei", sans-serif`;
      const w1 = ctx.measureText(mainLine).width;
      ctx.font = `700 ${Math.round(13 * unit)}px Consolas, "Microsoft YaHei", monospace`;
      const w2 = ctx.measureText(subLine).width;
      const boxW = Math.round(Math.max(w1, w2) + 34 * unit);
      const boxX = border + padX;
      const boxY = h - border - padY - stampH;
      ctx.fillStyle = '#141418';
      ctx.fillRect(boxX + Math.round(5 * unit), boxY + Math.round(5 * unit), boxW, stampH);
      ctx.fillStyle = '#fff9ed';
      ctx.fillRect(boxX, boxY, boxW, stampH);
      ctx.fillStyle = '#ff6b1a';
      ctx.fillRect(boxX, boxY, Math.round(8 * unit), stampH);
      ctx.strokeStyle = '#141418';
      ctx.lineWidth = Math.max(2, Math.round(3 * unit));
      ctx.strokeRect(boxX, boxY, boxW, stampH);
      ctx.fillStyle = '#141418';
      ctx.textBaseline = 'top';
      ctx.font = `900 ${Math.round(18 * unit)}px "Arial Black", "Microsoft YaHei", sans-serif`;
      ctx.fillText(mainLine, boxX + Math.round(18 * unit), boxY + Math.round(9 * unit));
      ctx.fillStyle = '#df4600';
      ctx.font = `700 ${Math.round(13 * unit)}px Consolas, "Microsoft YaHei", monospace`;
      ctx.fillText(subLine, boxX + Math.round(18 * unit), boxY + Math.round(33 * unit));
      ctx.restore();
    }
    const filename = 'highway-atlas-photo.png';
    if (typeof out.toBlob === 'function') {
      out.toBlob(blob => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
      }, 'image/png');
    } else {
      const a = document.createElement('a');
      a.href = out.toDataURL('image/png');
      a.download = filename;
      a.click();
    }
    sound.playShutter();
    return { ok: true, width: w, height: h };
  }

  let activeNetTransport = '';

  function sendOnlineState(packet, force = false) {
    if (activeNetTransport === 'p2p') p2pRoom.sendState(packet, force);
    else if (activeNetTransport === 'ws') roomClient.sendState(packet, force);
  }

  function disconnectAllOnline(silent = true) {
    activeNetTransport = '';
    p2pRoom.disconnect(silent);
    roomClient.disconnect(silent);
    lastRoomState = null;
    hud?.syncMultiLobby?.(null);
  }

  const p2pRoom = createP2pRoom({
    collectBotResults: () => multi.collectBotFinalResults(),
    onRoomState(room) {
      if (activeNetTransport !== 'p2p') return;
      lastRoomState = room;
      hud.syncMultiLobby(room);
    },
    onMatchStart(info) {
      activeNetTransport = 'p2p';
      startMultiRace({
        online: true,
        roomCode: info.roomCode,
        roomSeed: info.roomSeed,
        weatherKey: info.weatherKey || s.weatherKey,
        localSlot: info.mySlot,
        roster: info.roster,
        fillBots: info.fillBots !== false
      });
    },
    onRemoteState(packet) {
      multi.applyRemoteState(packet);
    },
    onMatchResult(results) {
      multi.forceSettleFromServer(results);
      dirty = true;
    },
    onStatus(msg) {
      hud.setMultiStatus(msg);
    }
  });

  const roomClient = createRoomClient({
    onRoomState(room) {
      if (activeNetTransport !== 'ws') return;
      lastRoomState = { ...room, transport: 'ws' };
      hud.syncMultiLobby(lastRoomState);
    },
    onMatchStart(info) {
      activeNetTransport = 'ws';
      startMultiRace({
        online: true,
        roomCode: info.roomCode,
        roomSeed: info.roomSeed,
        weatherKey: info.weatherKey || s.weatherKey,
        localSlot: info.mySlot,
        roster: info.roster,
        fillBots: info.fillBots !== false
      });
    },
    onRemoteState(packet) {
      multi.applyRemoteState(packet);
    },
    onMatchResult(results) {
      multi.forceSettleFromServer(results);
      dirty = true;
    },
    onStatus(msg) {
      hud.setMultiStatus(msg);
    }
  });

  const initialInvite = debug ? { p2pCode: '', wsUrl: '', wsRoom: '' } : parseInviteParams(location.search);

  let multiStartWeather = s.weatherKey;

  const hud = createHUD({
    sdk, radio,
    getRuns: () => record.runs,
    getShadowRuns: () => ghost.listRuns(),
    getTopShadowRun: mode => ghost.getTopRun(mode),
    startShadowChallenge,
    retryShadowChallenge,
    onSafetyAccepted() {
      if (initialInvite.p2pCode || initialInvite.wsRoom) {
        hud.prefillMultiInvite(initialInvite);
      }
    },
    getMultiRoomState: () => lastRoomState,
    onMultiModalChange(open) {
      multiModalOpen = open;
      if (open) multiStartWeather = s.weatherKey;
      jointTime = -Infinity;
      braking = throttling = false;
      last = performance.now(); accumulator = 0; resetInterpolation();
      syncSuspension();
      dirty = true;
    },
    setMultiWeather(key) {
      if (!(key in weatherPresets)) return;
      multiStartWeather = key;
      if (titleOpen) setWeather(key, false, false);
      dirty = true;
    },
    async startMultiOffline({ localSlot = 5, localName = '鹈鹕一号' } = {}) {
      const check = await verifyMultiInputs({ name: localName });
      if (!check.ok) return;
      disconnectAllOnline(true);
      startMultiRace({ online: false, localSlot, localName: check.name, weatherKey: multiStartWeather });
    },
    async rematchMulti({ localSlot = 5, localName = '鹈鹕一号' } = {}) {
      if (multi.getState().online) {
        exitMultiRace(true);
        return;
      }
      const check = await verifyMultiInputs({ name: localName });
      if (!check.ok) return;
      disconnectAllOnline(true);
      startMultiRace({ online: false, localSlot, localName: check.name, weatherKey: multiStartWeather });
    },
    async createMultiP2p(name) {
      const check = await verifyMultiInputs({ name });
      if (!check.ok) return;
      roomClient.disconnect(true);
      activeNetTransport = 'p2p';
      p2pRoom.createRoom({ name: check.name, weatherKey: multiStartWeather, fillBots: true, enableMqtt: true });
    },
    async joinMultiP2p(roomCode, name) {
      const check = await verifyMultiInputs({ name, roomCode });
      if (!check.ok) return;
      roomClient.disconnect(true);
      activeNetTransport = 'p2p';
      p2pRoom.joinRoom({ roomCode, name: check.name, enableMqtt: true });
    },
    leaveMultiRoom() {
      disconnectAllOnline(false);
    },
    async createMultiRoom(url, name) {
      const check = await verifyMultiInputs({ name, serverUrl: url });
      if (!check.ok) return;
      p2pRoom.disconnect(true);
      activeNetTransport = 'ws';
      roomClient.createRoom(url, { name: check.name, weatherKey: multiStartWeather, fillBots: true });
    },
    async joinMultiRoom(url, roomCode, name) {
      const check = await verifyMultiInputs({ name, roomCode, serverUrl: url });
      if (!check.ok) return;
      p2pRoom.disconnect(true);
      activeNetTransport = 'ws';
      roomClient.joinRoom(url, { roomCode, name: check.name });
    },
    startMultiOnline() {
      if (activeNetTransport === 'p2p') p2pRoom.startMatch({ weatherKey: multiStartWeather, fillBots: true });
      else if (activeNetTransport === 'ws') roomClient.startMatch({ weatherKey: multiStartWeather, fillBots: true });
    },
    cycleMultiSpectate() {
      multi.cycleSpectateTarget();
      dirty = true;
    },
    fastForwardMulti() {
      if (multi.fastForwardToSettlement()) {
        dirty = true;
        syncHud();
      }
    },
    exitMulti(reopenLobby = false) {
      exitMultiRace(reopenLobby);
    },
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
    setTuning, setFlame, setPlate,
    resetGarage,
    onGarageChange(open) {
      garageOpen = open;
      if (open) { syncGarage(); measurePreview(); }
      else { garageTab = 'look'; cloud.sync(); }
      bike.setFirstPerson(!open && !photoModeOpen && preset === 3 && titleTransition <= COCKPIT_ENTRY);
      dirty = true;
    },
    onGarageTabChange(tab) {
      garageTab = tab || 'look';
      dirty = true;
    },
    setPhotoModeOpen,
    setPhotoParams,
    setPhotoWeather,
    dragPhotoCamera,
    zoomPhotoCamera,
    capturePhoto,
    startGame(userGesture) { startGame(false, userGesture); },
    onUserGesture() { if (!titleOpen) sound.unlock(); dirty = true; },
    setWeather(key) { setWeather(key, false, true); },
    toggleAutoWeather() { setAutoWeather(!autoWeather); },
    cycleWeatherPhysicsPolicy,
    cycleCamera() { setCamera((preset + 1) % shots.length); },
    setCamera,
    setMode,
    setPauseMenuOpen, triggerOverload,
    triggerLightning() { trigger(1, true); },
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
  bike.setFlameTheme(getFlameTheme(garageExtras.flameId));
  bike.setPlateText(garageExtras.plateText);
  applyStacks(overdriveStacks);

  const cloud = createCloud(debug ? null : sdk, record, customization, best => {
    previousBestScore = Math.max(previousBestScore, best);
    if (challengeGameOver && finalScore <= previousBestScore) isNewBest = false;
    applyCustomization(customization.liveryId, customization.helmetSkinId, customization.outfitId, false);
    hud.refreshRuns();
    syncHud();
  }, hud.setSaveStatus);
  if (debug) hud.setSaveStatus('调试模式 · 不保存成绩');

  function syncHud() {
    const bs = beat.getState();
    const m = mechanics.getState(), driving = !titleOpen && !crashing && !challengeGameOver;
    sound.getState(hudView);
    hudView.qualityTier = qualityTier;
    hudView.weatherKey = s.weatherKey;
    hudView.weatherLocked = isWeatherManualLocked();
    hudView.multiWeatherKey = multiStartWeather;
    hudView.autoWeather = autoWeather;
    hudView.weatherPhysicsPolicy = weatherPhysicsPolicy;
    hudView.weatherPhysicsActive = resolveWeatherPhysicsActive(weatherPhysicsPolicy, gameMode);
    hudView.draftCharge = driving ? m.draftCharge : 0;
    hudView.drafting = driving && m.drafting;
    hudView.slingshotActive = driving && m.slingshotTimer > 0;
    hudView.crosswindPhase = driving && hudView.weatherPhysicsActive ? m.crosswindPhase : 'calm';
    hudView.crosswindDir = m.crosswindDir;
    hudView.thunderChargeActive = driving && hudView.weatherPhysicsActive && m.thunderChargeTimer > 0;
    hudView.weatherTag = driving && hudView.weatherPhysicsActive ? m.weatherTag : '';
    hudView.weatherDescription = s.description;
    hudView.transitioning = s.transitioning;
    hudView.transitionProgress = s.transitionProgress;
    hudView.gameMode = gameMode;
    hudView.titleOpen = titleOpen;
    hudView.roadworkWarning=!!rwState.inWarning; hudView.roadworkInZone=!!rwState.inZone; hudView.roadworkLane=rwState.lane;
    hudView.shutterFlash=time<shutterUntil;
    hudView.syncActive = !titleOpen && !crashing && time < syncBadgeUntil;
    hudView.syncText = syncBadgeText;
    hudView.chorusActive = !titleOpen && !crashing && bs.chorusActive;
    hudView.beatPulse = u.uBeatPulse.value;
    hudView.crashing = crashing;
    hudView.challengeGameOver = challengeGameOver;
    hudView.settlementOpen = settlementOpen;
    hudView.crashRemaining = Math.max(0, CRASH_TIME - crashElapsed);
    hudView.invulnerability = invulnerability;
    hudView.paused = paused || radioModalOpen;
    const msHudEarly = multi.getState();
    const localOffsetHud = msHudEarly.active ? msHudEarly.players[msHudEarly.localSlot].gridOffsetS : 0;
    hudView.speed = speed;
    hudView.distanceS = msHudEarly.active ? Math.max(0, runDistanceS() - localOffsetHud) : runDistanceS();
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
    hudView.overloadDuration = OVERLOAD_SECONDS * currentTuning.overloadDurScale;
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
    const ex = express.getState();
    hudView.expressActive = ex.active;
    hudView.expressTimeLeft = ex.timeLeft;
    hudView.expressIntegrity = ex.integrity;
    hudView.expressDeliveries = ex.deliveries;
    hudView.expressFiveStarRate = ex.fiveStarRate;
    hudView.expressTips = ex.tips;
    hudView.expressBestTips = ex.bestTips;
    hudView.expressIsNewBest = ex.isNewBest;
    hudView.expressOrderName = ex.orderName;
    hudView.expressDistanceToGate = ex.distanceToGate;
    hudView.expressFinishReason = ex.finishReason;
    hudView.shadowActive = shadowActive && (gameMode === 'challenge' || gameMode === 'express');
    hudView.shadowFinished = shadowActive && ghostSample.finished;
    hudView.shadowDeltaMeters = ghostSample.deltaMeters;
    hudView.shadowTargetScore = shadowTarget?.score ?? 0;
    hudView.shadowTargetMode = shadowTarget?.mode ?? '';
    hudView.shadowVerdict = shadowVerdict;
    const msHud = multi.getState();
    hudView.multiActive = msHud.active;
    hudView.multiOnline = msHud.online;
    hudView.multiPhase = msHud.phase;
    hudView.multiCountdownBeep = msHud.countdownBeep;
    hudView.multiGoActive = msHud.active && time < multiGoUntil;
    hudView.multiAliveCount = msHud.aliveCount;
    const sp = msHud.spectateSlot >= 0 ? msHud.players[msHud.spectateSlot] : null;
    hudView.multiSpectateName = sp ? `#${sp.rank} ${sp.name}` : '';
    hudView.multiStandings = msHud.active ? msHud.standings : null;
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
    mechInput.time = time;
    mechInput.distanceS = distanceS;
    mechInput.lane = lane;
    mechInput.targetLane = targetLane;
    mechInput.speedKmh = speed;
    mechInput.shelter = track.shelter;
    mechInput.weatherKey = s.weatherKey;
    mechInput.weatherPhysicsPolicy = weatherPhysicsPolicy;
    mechInput.gameMode = gameMode;
    const m = mechanics.step(mechInput);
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
    if (m.drafting && throttling && !braking && speed < currentMaxSpeed) {
      speed = Math.min(currentMaxSpeed, speed + stepSize * m.draftSpeedAssistKmh * currentTuning.draftBoostScale);
    }
    if (m.puddleDragKmh > 0) speed = Math.max(0, speed - stepSize * m.puddleDragKmh);
    if (m.puddleSplashJustHit) sound.playPuddleSplash();
    if (m.slingshotJustTriggered) {
      const slingBoost = 28 + currentTuning.slingshotBonusKmh;
      speed = Math.min(burning ? SPEED_SAFETY_LIMIT : currentMaxSpeed + 36 + currentTuning.slingshotBonusKmh, speed + slingBoost);
      badgeMetrics.slingshotCount++;
      sound.playSlingshot();
      if (m.slingshotAwardStack) {
        if (overdriveStacks < MAX_OVERDRIVE_STACKS) applyStacks(overdriveStacks + 1);
        else if (overloadTimer > 0) overloadTimer += .35;
      }
      const slingTip = gameMode === 'express' ? express.addBonusTip(m.slingshotAwardStack ? 120 : 80) : 0;
      notify((m.slingshotAwardStack ? `弹弓超车 SLINGSHOT · +${slingBoost} KM/H · 过载充能!` : `弹弓超车 SLINGSHOT · +${slingBoost} KM/H`) + (slingTip > 0 ? ` · +¥${slingTip}` : ''));
    }
    runPeakSpeed = Math.max(runPeakSpeed, speed);
    if (wasArmed !== isAtCurrentCap() || wasOD !== (speed > BASE_MAX_SPEED)) dirty = true;
    distanceS += speed * stepSize / 3.6;
    // Timestamp the actual crossing within this fixed tick, not the next rendered frame.
    const joint = Math.floor(distanceS / 40) * 40;
    if (speed > 110 && previousS < joint) jointTime = time - (distanceS - joint) * 3.6 / speed;
    // Critically damped lateral spring, in lanes per second. Road bank is already in the frame.
    const steerScale = jump.getState().airborne ? AIR_STEER_SCALE : 1;
    const omega = m.lateralOmega * currentTuning.omegaScale * steerScale;
    laneVelocity += stepSize * (omega * omega * (targetLane - lane) - 2 * omega * laneVelocity + m.crosswindAccel);
    laneVelocity = clamp(laneVelocity, -4.3, 4.3);
    lane = clamp(lane + stepSize * laneVelocity, 0, LANE_COUNT - 1);
    if ((lane === 0 && laneVelocity < 0) || (lane === LANE_COUNT - 1 && laneVelocity > 0)) laneVelocity = 0;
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

  function settleDodge(m) {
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
      const isExpress = gameMode === 'express';
      const tight = p.ttc <= .38 || p.gap <= 9.5;
      const extreme = p.wasAtCap && tight;
      const close = p.ttc <= .68 || p.gap <= 18;
      if (!close && p.ttc > 1.15 && p.gap > 32) return;
      const speedMult = Math.pow(Math.max(1, p.speedAtStart / 100), 1.35);
      const comboMult = 1 + Math.min(combo, 15) * .18;
      const basePts = extreme ? (1600 + 180 * (overdriveStacks + 1)) : close ? 620 : 240;
      let pts = Math.round(basePts * speedMult * comboMult * m.passScoreMult) * scoreMultiplier();
      if (close && triggerBeatSync() && challenge) pts = Math.round(pts * 1.35);
      if (challenge) {
        dodgeScore += pts;
        score += pts;
      }
      const expressTip = isExpress ? express.addBonusTip(extreme ? 150 : close ? 75 : 35) : 0;
      if (close) {
        combo++; comboUntil = time + 4.8 + m.comboGraceBonusSec;
        bestCombo = Math.max(bestCombo, combo);
      }
      lastDodgeGrade = extreme ? 'extreme' : close ? 'close' : 'safe';
      const tag = m.weatherTag ? ` · ${m.weatherTag}` : '';
      if (extreme) {
        extremeDodgeCount++;
        if (overdriveStacks < MAX_OVERDRIVE_STACKS) {
          applyStacks(overdriveStacks + 1);
          if (throttling && !braking && speed < currentMaxSpeed) speed = Math.min(currentMaxSpeed, speed + 3.5);
        }
        overdrivePulse = 1;
        sound.playExtremeDodge(overdriveStacks);
        const bonus = challenge ? ` (+${pts})` : expressTip > 0 ? ` (+¥${expressTip})` : '';
        notify(`【极限避让】过载 ×${overdriveStacks} · 上限 ${currentMaxSpeed} KM/H${bonus}${tag}`, 1.85, 'extreme');
      } else {
        sound.playDodge(lastDodgeGrade);
        const label = close ? '惊险避让' : '安全避让';
        const hint = tight && !p.wasAtCap ? '满速可触发极限避让 ' : '';
        const text = challenge ? `${label} · ${hint}+${pts}` : expressTip > 0 ? `${label} · ${hint}+¥${expressTip}` : label;
        notify(text + tag, 1.45, lastDodgeGrade);
      }
      return;
    }
    p.serial = 0;
  }

  function handleCrash(culpritSerial) {
    culprit = culpritSerial;
    crashing = true;
    crashElapsed = 0;
    collisionCount++;
    syncCombo = 0;
    badgeMetrics.blizzardSafeMeters = 0;
    runPeakSpeed = Math.max(runPeakSpeed, speed);
    runPeakOverdrive = Math.max(runPeakOverdrive, overdriveStacks);
    hud.clearInputs();
    braking = throttling = false;
    speed = laneVelocity = lean = steer = fovRelease = 0;
    if (gameMode === 'challenge') {
      finalScore = Math.round(score);
      isNewBest = finalScore > previousBestScore && finalScore > 0;
      // Commit once when the score freezes, even if the player skips the animation.
      const savedEntry = record.finish(finalScore);
      if (finalScore > 0) {
        ghost.saveRecordedRun({
          id: savedEntry?.id,
          score: finalScore,
          at: savedEntry?.at ?? Date.now()
        });
        hud.refreshRuns();
      }
      if (shadowActive && shadowTarget) {
        shadowVerdict = {
          won: finalScore > shadowTarget.score,
          diff: finalScore - shadowTarget.score,
          targetScore: shadowTarget.score,
          mode: 'challenge'
        };
      }
      cloud.sync();
      challengeGameOver = true;
      settlementDelay = 0.72;
      settlementOpen = false;
      clearOverdrive();
      resetInterpolation();
    } else if (gameMode === 'express') {
      const res = express.onCrash();
      if (res.survived) {
        clearOverdrive();
        resetInterpolation();
        notify(`餐箱受损 · 完好度 ${res.integrity}%`, 2.0);
      } else {
        finishExpressRun(express.getState(), 0.72);
      }
    } else {
      clearOverdrive();
      resetInterpolation();
    }
    explosion.trigger(track.pos, track.right, track.up, track.tangent);
    sound.playExplosion();
    dirty = true;
  }

  function checkEncounters() {
    const cars = traffic.slots;
    const jumpState = jump.getState();
    // Resolve ramp launches, aerial vaults, and impacts first, so a simultaneous adjacent pass cannot award a combo.
    for (let i = 0; i < cars.length; i++) {
      const v = cars[i]; if (!v.active) continue;
      if (jump.canLaunchFromRamp(v, distanceS, previousS, lane, speed)) {
        jump.launch(v.serial, speed);
        badgeMetrics.jumpCount++;
        sound.playRampLaunch();
        notify('跳台起飞!');
        continue;
      }
      if (!sweptOverlap(v.prevS - previousS, v.s - distanceS, v.prevLane - previousLane, v.lane - lane,
        1.15 + v.spec.length * .5, .26 + .33)) continue;
      if (jump.clearsVehicle(v)) {
        if (jumpState.airborne && v.serial !== jumpState.launchRampSerial) jump.recordVault(v.serial);
        continue;
      }
      if (invulnerability > 0) continue;
      handleCrash(v.serial);
      return;
    }
    if (invulnerability <= 0 && !jumpState.airborne && jumpState.landingGrace <= 0 && rwState.inZone && Math.abs(lane - rwState.lane) < .48) {
      handleCrash(0);
      return;
    }
    const m = mechanics.getState();
    settleDodge(m);
    for (let i = 0; i < cars.length; i++) {
      const v = cars[i]; if (!v.active) continue;
      const before = v.prevS - previousS, now = v.s - distanceS;
      if (now > 6) v.passed = false;
      if (speed <= 100 || v.passed || before < 0 || now >= before || now >= 3.4) continue;
      const separation = Math.abs(lane - v.lane);
      if (separation < .60 || separation > 1.38 + currentTuning.nearMissPad) continue;
      v.passed = true; nearMissCount++; combo++; comboUntil = Math.max(comboUntil, time + 4.2 + m.comboGraceBonusSec);
      if (m.thunderChargeTimer > 0) badgeMetrics.thunderPasses++;
      if (s.weatherKey === 'smog') badgeMetrics.mistPasses++;
      const synced = triggerBeatSync();
      const relSpeedKmh = Math.max(0, speed - v.v * 3.6);
      const special = evaluateSpecialPass(v.spec.type, relSpeedKmh, speed);
      let nmTip = 0;
      if (gameMode === 'challenge') {
        let nmPts = Math.round(260 * (1 + combo * .28) * Math.pow(Math.max(1, speed / 110), 1.25) * m.passScoreMult) * scoreMultiplier();
        if (special) nmPts = Math.round(nmPts * special.scoreMult);
        if (synced) nmPts = Math.round(nmPts * 1.35);
        nearMissScore += nmPts;
        score += nmPts;
      } else if (gameMode === 'express') {
        nmTip = express.addBonusTip(Math.round((45 + Math.min(combo, 15) * 8) * (special ? special.scoreMult : 1) * (synced ? 1.35 : 1)));
      }
      bestCombo = Math.max(bestCombo, combo);
      if(special?.triggerShutter){shutterUntil=time+.26;patrolFlashCount++;badgeMetrics.patrolFlashCount++;sound.playShutter();}
      if(special?.kind==='titanPass'){badgeMetrics.busPassCount++;sound.playTitanWhoosh();}
      sound.playNearMiss(relSpeedKmh, combo);
      if (!eventGrade || time >= eventUntil) {
        const tag = m.weatherTag ? ` · ${m.weatherTag}` : '';
        const tipTag = nmTip > 0 ? ` · +¥${nmTip}` : '';
        notify(`擦肩超车 ×${combo} · 差速 +${Math.round(relSpeedKmh)} KM/H${synced ? ' · SYNC!' : ''}${special?` · ${special.label}`:''}${tipTag}${tag}`, 1.28);
      }
      dirty = true;
    }
    if (gameMode === 'challenge' && !crashing && !challengeGameOver) {
      if (speed >= 70) {
        const vFactor = Math.pow((speed - 50) / 100, 1.75);
        const odFactor = 1 + overdriveStacks * .24;
        const cFactor = 1 + Math.min(combo, 15) * .08;
        const dc = stepSize * 46 * vFactor * odFactor * cFactor * scoreMultiplier() * m.cruiseScoreMult;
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
    jump.reset();
    resetMechanics();
    crashing = false; crashElapsed = 0; invulnerability = 2.5;
    lane = targetLane = Math.round(lane); laneVelocity = lean = steer = 0; shotSide = lane < 1.5 ? 1 : -1;
    traffic.clearRecovery(distanceS, lane, culprit);
    resetInterpolation(); syncTrack(); notify('恢复驾驶 · 保护 2.5 s');
  }

  function tick() {
    resetInterpolation(); time += stepSize;
    sampleRoadworkZone(distanceS,rwState);
    const oldJump=jump.getState(); previousJumpHeight=oldJump.height; previousJumpPitch=oldJump.pitch;
    const jumpTick=(!titleOpen&&!crashing&&!challengeGameOver)?jump.step(stepSize):jump.getState();
    if(jumpTick.justLanded){
      sound.playJumpLand(jumpTick.lastLandedVaults);
      let landTip = 0;
      if(gameMode==='challenge'){
        score+=(1200+jumpTick.lastLandedVaults*800)*scoreMultiplier();
        combo++;comboUntil=time+4.2;
        if(overdriveStacks<MAX_OVERDRIVE_STACKS)applyStacks(overdriveStacks+1);
      } else if (gameMode==='express') {
        landTip = express.addBonusTip(120 + jumpTick.lastLandedVaults * 100);
        combo++; comboUntil = time + 4.2;
        if (overdriveStacks < MAX_OVERDRIVE_STACKS) applyStacks(overdriveStacks + 1);
      }
      notify((jumpTick.lastLandedVaults>0?`凌空越阵 · 飞越 ${jumpTick.lastLandedVaults} 车!`:'跳台飞跃 · 完美落地!') + (landTip > 0 ? ` · +¥${landTip}` : ''));
    }
    overdrivePulse = Math.max(0, overdrivePulse - stepSize / .24);
    fovRelease = Math.max(0, fovRelease - stepSize / .2);
    if (combo && time + 1e-9 >= comboUntil) { combo = 0; syncCombo = 0; dirty = true; }
    u.uSyncPulse.value = Math.max(0, u.uSyncPulse.value - stepSize / .42);
    const bs = beat.getState();
    u.uBeatPulse.value = bs.beatPulse;
    u.uBeatEnergy.value = bs.chorusActive ? Math.min(1, .68 + .32 * bs.chorusIntensity) : bs.bassEnergy * .55;
    const msTick = multi.getState();
    const multiCountdown = msTick.active && msTick.phase === 'countdown';
    const multiSpectating = msTick.active && (msTick.phase === 'spectating' || msTick.phase === 'settled');
    if (titleOpen) distanceS += TITLE_SPEED * stepSize / 3.6;
    else if (multiCountdown) {
      speed = laneVelocity = lean = steer = 0;
      multi.step(stepSize);
      if (msTick.countdownBeep !== lastCountdownBeep && msTick.countdownBeep > 0) {
        lastCountdownBeep = msTick.countdownBeep;
        sound.playBeatSync(4 - msTick.countdownBeep);
        dirty = true;
      }
      if (msTick.justLaunched) {
        speed = 90;
        multiGoUntil = time + 0.85;
        sound.playCheckpoint(5);
        notify('GO! 八人同台急送出发!', 1.6, 'extreme');
        dirty = true;
      }
    } else if (multiSpectating) {
      speed = laneVelocity = lean = steer = 0;
      if (crashing && crashElapsed < CRASH_TIME) {
        crashElapsed = Math.min(CRASH_TIME, crashElapsed + stepSize);
        explosion.update(stepSize);
      }
      multi.step(stepSize);
      dirty = true;
    } else if (!crashing && !challengeGameOver) drive();
    syncTrack();
    if (!multiCountdown) traffic.step(stepSize, distanceS, lane, speed);
    if (titleOpen) {
      // Reserve the cruising lane so traffic cannot pass through the unattended rider.
      traffic.clearRecovery(distanceS, 1, 0);
    } else if (multiCountdown || multiSpectating) {
      // Grid launch or post-finish spectate: skip local collision / express countdown.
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
    } else if (challengeGameOver) {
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
      checkEncounters();
      if (invulnerability > 0) invulnerability = invulnerability <= stepSize + 1e-9 ? 0 : invulnerability - stepSize;
      if (!crashing && !challengeGameOver) {
        runElapsed += stepSize;
        if (gameMode === 'challenge' || gameMode === 'express') {
          ghost.record(stepSize, runDistanceS(), lane, lean);
          if (shadowActive) {
            const nextShadowWeather = ghost.pollWeatherEvent(runElapsed);
            if (nextShadowWeather && nextShadowWeather !== s.weatherKey) {
              machine.setWeather(nextShadowWeather, false);
              autoCycle.syncToWeather(nextShadowWeather, distanceS);
              recordWeatherIfActive(nextShadowWeather);
              notify(`影战气象同步 · ${weatherPresets[nextShadowWeather].label}`, 1.4);
            }
          }
        }
        if (gameMode === 'express') {
          const localOffsetS = msTick.active ? msTick.players[msTick.localSlot].gridOffsetS : 0;
          const localRunS = Math.max(0, runDistanceS() - localOffsetS);
          const ex = express.step(stepSize, localRunS, speed, combo);
          if (msTick.active) {
            multi.syncLocalPlayer({
              s: distanceS - runOriginS,
              runDistanceS: localRunS,
              lane,
              lean,
              speedKmh: speed,
              airHeight: jump.getState().height,
              tips: ex.tips,
              deliveries: ex.deliveries,
              fiveStarCount: ex.fiveStarCount,
              integrity: ex.integrity,
              timeLeft: ex.timeLeft,
              finished: ex.finished,
              finishReason: ex.finishReason
            });
            multi.step(stepSize);
            if (msTick.online) sendOnlineState(multi.buildLocalPacket(), ex.finished);
          }
          if (ex.justDelivered) {
            sound.playCheckpoint(ex.lastStars);
            gantry.triggerFlash();
            if (!shadowActive || ghostSample.finished) {
              autoCycle.syncToWeather(s.weatherKey, distanceS);
              const nextAw = autoCycle.update(distanceS + ROUTE_PERIOD, true);
              if (nextAw.changed) {
                machine.setWeather(nextAw.weatherKey, false);
                autoCycle.syncToWeather(nextAw.weatherKey, distanceS);
                recordWeatherIfActive(nextAw.weatherKey);
              }
            }
            notify(`第 ${ex.deliveries} 单送达 · ${'★'.repeat(ex.lastStars)} · +${ex.lastTimeBonus}s · 小费 +${ex.lastTipBonus}`, 2.2);
          } else if (ex.finished) {
            finishExpressRun(ex, 0.35);
            notify('时间耗尽 · 派单结束', 1.8);
          }
        }
        if (s.weatherKey === 'blizzard') {
          badgeMetrics.blizzardSafeMeters += speed * stepSize / 3.6;
        }
        const exBadge = express.getState();
        badgeMetrics.syncCount = syncCount;
        badgeMetrics.expressDeliveries = exBadge.deliveries;
        badgeMetrics.expressFiveStarCount = exBadge.fiveStarCount;
        badgeMetrics.peakSpeedKmh = runPeakSpeed;
        const newlyUnlocked = badges.evaluate(badgeMetrics);
        if (newlyUnlocked) {
          notify(`成就解锁 · ${newlyUnlocked.icon} ${newlyUnlocked.name}`, 2.6, 'extreme');
          sound.playCheckpoint(5);
          syncGarage();
        }
      }
    }
    advanceOverload();
    const driving = !titleOpen && !crashing && !challengeGameOver;
    const m = mechanics.getState();
    u.uDraftCharge.value = driving ? m.draftCharge : 0;
    u.uSlingshotPulse.value = driving ? m.slingshotPulse : 0;
    if (driving && (autoWeather || gameMode === 'challenge') && gameMode !== 'express' && (!shadowActive || ghostSample.finished)) {
      const aw = autoCycle.update(distanceS, true);
      if (aw.changed) {
        machine.setWeather(aw.weatherKey, false);
        recordWeatherIfActive(aw.weatherKey);
        notify(`气象环游 · ${aw.milestoneKm.toFixed(1)} KM · ${weatherPresets[aw.weatherKey].label}`);
      }
    }
    machine.update(stepSize);
    eyeAdapt();
    sky.step(stepSize, s, speed);

    // Auto-detect rising lightning edge without touching skyWeather.js; ignore secondary fork re-flash
    const currFlash = u.uFlash.value;
    // Latch the sky edge for the next fixed step, not every frame of the flash.
    mechInput.lightningFlashed = false;
    if (prevFlash < 0.12 && currFlash > 0.35 && time - lastThunderTime > 0.55) {
      mechInput.lightningFlashed = driving && s.weatherKey === 'thunder' && resolveWeatherPhysicsActive(weatherPhysicsPolicy, gameMode);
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
      const beatGain = 1 + .30 * u.uBeatPulse.value;
      putLight(1, 5.8, .08 * beatGain, .95 * beatGain, .82 * beatGain, .64);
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
      const districtBeat = (i === 2 || i === 3) ? 1 + .28 * u.uBeatPulse.value + .14 * u.uBeatEnergy.value : 1;
      putTint(2 + i, lamp.radius, lamp.color, lamp.power * districtBeat, 1.16);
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
      if(v.spec.type==='patrol'){const red=(Math.floor(time*7.5+v.slot)&1)===0;lightVec.set(0,1.68,0).applyQuaternion(v.car.quaternion).add(v.car.position);putLight(6+i,16.5,red?3.1:.14,red?.14:.85,red?.22:3.2,1.55);}
      else if (v.braking) putLight(6 + i, 12.5, 2.6, .14, .08, 1.36);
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
        putTint(10 + i, 26, neon[hue], power * (1 + .28 * u.uBeatPulse.value + .14 * u.uBeatEnergy.value), .78);
      }
    }
  }

  function draw(alpha = 1, forceShadows = false) {
    const bs = beat.getState();
    u.uBeatPulse.value = bs.beatPulse;
    u.uBeatEnergy.value = bs.chorusActive ? Math.min(1, .68 + .32 * bs.chorusIntensity) : bs.bassEnergy * .55;
    const metres = T.MathUtils.lerp(previousS, distanceS, alpha), laneNow = T.MathUtils.lerp(previousLane, lane, alpha);
    const roll = T.MathUtils.lerp(previousLean, lean, alpha), steerNow = T.MathUtils.lerp(previousSteer, steer, alpha);
    const jumpState=jump.getState(), jumpHeight=T.MathUtils.lerp(previousJumpHeight,jumpState.height,alpha), jumpPitch=T.MathUtils.lerp(previousJumpPitch,jumpState.pitch,alpha);
    const { pos, tangent, right, up } = sampleLane(metres, laneNow, jumpHeight, view);
    u.uShelter.value = view.shelter;
    pos.sub(origin); u.uDeckY.value = pos.y;
    const msDraw = multi.getState();
    const localGridOffset = msDraw.active ? msDraw.players[msDraw.localSlot].gridOffsetS : 0;
    const focusStation = (msDraw.active && msDraw.phase === 'spectating' && msDraw.spectateSlot >= 0)
      ? runOriginS + msDraw.players[msDraw.spectateSlot].s
      : metres;
    viaduct.update(focusStation); cityscape.update(focusStation, pos);
    bike.setPose(pos, tangent, right, up, roll, steerNow, jumpPitch);
    roadwork.update(focusStation, rwState, time);
    const runS = titleOpen ? 0 : metres - runOriginS;
    const ghostTime = (!titleOpen && !crashing && !challengeGameOver)
      ? Math.max(0, runElapsed - (1 - alpha) * stepSize)
      : runElapsed;
    ghost.sample(ghostTime, runS, ghostSample);
    ghostRider.update(
      ghostSample,
      runOriginS,
      runS,
      !msDraw.active && shadowActive && !titleOpen && !garageOpen && (gameMode === 'challenge' || gameMode === 'express'),
      time
    );
    gantry.update(express.getState(), runOriginS + localGridOffset, focusStation, time);
    cameraPose(laneNow, roll, time - (1 - alpha) * stepSize);
    rivalPool.update(msDraw, runOriginS, camera, msDraw.active && !titleOpen && !garageOpen, time);
    traffic.present(alpha, s);
    const visible = !crashing && !(msDraw.active && msDraw.phase === 'spectating') &&
      (invulnerability <= 0 || Math.floor((2.5 - invulnerability) * 20 + 1e-7) % 2 === 0);
    bike.setVisible(garageOpen || photoModeOpen || visible, garageOpen);
    const light = explosion.getFlashAmount();
    if (flashLevel !== light) { flashLevel = light; flash.style.opacity = String(light); }
    const shutter=$('shutterFlash'); if(shutter) shutter.style.opacity=String(Math.max(0,Math.min(1,(shutterUntil-time)/.26)));
    sky.present(s);
    syncWeather(u, s, time, speed, overdrivePulse);
    if (!ticked) updateRider(0);
    ticked = false;
    collectLocalLights(metres, alpha);
    pipeline.render(scene, fx, camera, pos, tangent, forceShadows || (paused && dirty));
    if (debug) { for (let i = 0, e; (e = gl.getError()) !== gl.NO_ERROR && i < 16; i++) webglErrors++; }
    const now = performance.now();
    if (dirty || (!titleOpen && now - hudTime > (overloadTimer > 0 || u.uDraftCharge.value > .01 || gameMode === 'express' ? 35 : 140))) { syncHud(); hudTime = now; }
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
    const suspended = paused || radioModalOpen || multiModalOpen || rotateBlocked || hud.isSafetyOpen();
    if (!suspended) {
      if (elapsed > 0) fps = fps ? (fps * .91 + Math.min(240, 1 / elapsed) * .09) : 1 / elapsed;
      advance(Math.min(elapsed, .2));
    }
    if (!suspended || dirty) draw(suspended ? 1 : clamp(accumulator / stepSize, 0, 1));
    const bins = sound.tickRadio();
    const radioAudible = radio.enabled && !radio.audio.paused && !sound.isMuted() && !tabHidden && radio.volume > 0;
    beat.update(bins, elapsed, radioAudible);
    hud.tickRadio(bins, sound.isMuted() || tabHidden);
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
    const m = mechanics.getState();
    const ex = express.getState();
    const { activeChunks, recenterCount, seamMaxError, landmarkCount } = viaduct.getMetrics();
    const { tuck, sparkMode, headlightMode, wheelSpinRad, liveryId, helmetSkinId } = bike.getState();
    const { audioUnlocked, audioMuted, radioEnabled, radioPreview, radioVolume, gear, rpmNorm } = sound.getState();
    const { steerHold, throttle } = hud.getInputs();
    return {
      qualityTier, exposure: u.uExposure.value,
      weatherKey: s.weatherKey, weatherLabel: s.label, transitioning: s.transitioning, transitionProgress: s.transitionProgress,
      titleOpen, titleTransition, guideOpen: hud.isGuideOpen(), runDistanceS: runDistanceS(),
      liveryId, helmetSkinId, garageModalOpen: garageOpen,
      tuningId: garageExtras.tuningId, flameId: garageExtras.flameId, plateText: garageExtras.plateText,
      unlockedBadges: badges.getUnlockedCount(), photoModeOpen,
      outfitId: customization.outfitId, laosjiUnlocked: record.unlocked, earnedThisRun,
      keybindModalOpen: hud.isKeybindModalOpen(), steerHold, throttle,
      paused: paused || radioModalOpen, rotateBlocked, pauseMenuOpen: hud.isPauseMenuOpen(), fullscreen: hud.isFullscreen(), firstPerson: preset === 3,
      radioModalOpen, radioTrackTitle: radio.current.title, radioTrackCount: radio.count,
      painterlyEnabled: painterly, cameraPreset: preset, speedKmh: speed, fps, drawCalls: renderer.info.render.calls,
      distanceS, lane, targetLane, sectionTheme: track.zone, shelter: track.shelter, landmarkCount,
      airborne:jump.getState().airborne,airHeight:jump.getState().height,jumpCount:jump.getState().jumpCount,patrolFlashCount,roadworkActive:rwState.active,roadworkWarning:rwState.inWarning,roadworkLane:rwState.lane,
      activeViaductChunks: activeChunks, recenterCount, seamMaxError,
      gameMode, activeTraffic: traffic.active, trafficMax: traffic.max, trafficAvoidances: traffic.avoidances,
      autoWeather, weatherPhysicsPolicy, weatherPhysicsActive: resolveWeatherPhysicsActive(weatherPhysicsPolicy, gameMode),
      draftCharge: u.uDraftCharge.value, slingshotCount: m.slingshotCount,
      crosswindPhase: m.crosswindPhase, thunderChargeTimer: m.thunderChargeTimer,
      crashing, crashElapsed, invulnerability, collisionCount, nearMissCount, combo, bestCombo,
      beatPulse: u.uBeatPulse.value, chorusActive: beat.getState().chorusActive, syncCount, syncCombo,
      challengeGameOver, settlementOpen, finalScore, isNewBest,
      peakSpeed: runPeakSpeed, peakOverdrive: runPeakOverdrive,
      cruiseScore: Math.round(cruiseScore), dodgeScore: Math.round(dodgeScore), nearMissScore: Math.round(nearMissScore),
      score: Math.round(score), bestScore: record.best, overdriveStacks, currentMaxSpeed, accelMultiplier,
      expressDeliveries: ex.deliveries, expressTimeLeft: ex.timeLeft, expressIntegrity: ex.integrity, expressTips: ex.tips,
      shadowActive, shadowVisible: shadowActive && ghostSample.active, shadowDeltaMeters: ghostSample.deltaMeters,
      shadowTargetScore: shadowTarget?.score ?? 0, trafficSeed: traffic.seed,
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
  const debugApi = debug ? Object.freeze({
    getBeatState() { return { ...beat.getState(), syncCount, syncCombo, syncPulse: u.uSyncPulse.value }; },
    injectBeatForTest(pulse = 1, energy = .85, chorusActive) {
      beat.injectBeat(pulse, energy, chorusActive);
      const bs = beat.getState();
      u.uBeatPulse.value = bs.beatPulse;
      u.uBeatEnergy.value = bs.chorusActive ? Math.min(1, .68 + .32 * bs.chorusIntensity) : bs.bassEnergy * .55;
      dirty = true;
      return { ...bs, syncCount, syncCombo, syncPulse: u.uSyncPulse.value };
    },
    setLivery, setHelmetSkin, setOutfit, setGarageModalOpen: hud.setGarageModalOpen,
    setTuning, setFlame, setPlate,
    unlockBadgeForTest: id => {
      const ok = badges.unlock(id);
      syncGarage();
      dirty = true;
      return ok;
    },
    getBadgeState: () => ({ count: badges.getUnlockedCount(), total: 12, ids: badges.getUnlockedIds() }),
    setPhotoModeOpen,
    setPhotoParams,
    capturePhoto,
    startGame(instant = false) { startGame(instant); }, setTitleOpen, setGuideOpen: hud.setGuideOpen,
    getKeybinds: hud.getKeybinds, setKeybind: hud.setKeybind, resetKeybinds: hud.resetKeybinds,
    setKeybindModalOpen: hud.setKeybindModalOpen,
    getRadioState: radio.getState, setRadioTrack: radio.select, nextRadioTrack: radio.next, prevRadioTrack: radio.prev,
    setRadioVolume: radio.setVolume, setRadioModalOpen: hud.setRadioModalOpen,
    addCustomTrackForTest(file) { return radio.importFiles([file]); },
    setWeather, setQuality, setAutoWeather, setWeatherPhysicsPolicy,
    getExpressState: () => ({ ...express.getState() }),
    getShadowState: () => ({
      active: shadowActive,
      currentSeed: traffic.seed,
      target: shadowTarget ? {
        id: shadowTarget.id,
        mode: shadowTarget.mode,
        score: shadowTarget.score,
        seed: shadowTarget.seed,
        initialWeather: shadowTarget.initialWeather,
        autoWeather: shadowTarget.autoWeather,
        weatherPhysicsPolicy: shadowTarget.weatherPhysicsPolicy
      } : null,
      sample: { ...ghostSample },
      verdict: shadowVerdict ? { ...shadowVerdict } : null,
      savedRuns: ghost.listRuns()
    }),
    startShadowChallengeForTest: runOrId => startShadowChallenge(runOrId),
    saveShadowRunForTest: meta => ghost.saveRecordedRun(meta),
    startMultiOfflineForTest: opts => startMultiRace({ online: false, ...(opts || {}) }),
    getMultiState: () => {
      const m = multi.getState();
      return {
        active: m.active, online: m.online, phase: m.phase, countdownSec: m.countdownSec,
        localSlot: m.localSlot, spectateSlot: m.spectateSlot, aliveCount: m.aliveCount,
        standings: m.standings.map(p => ({
          slot: p.slot, rank: p.rank, name: p.name, isLocal: p.isLocal,
          tips: p.tips, deliveries: p.deliveries, runDistanceS: Number(p.runDistanceS.toFixed(1)),
          finished: p.finished, finishReason: p.finishReason
        }))
      };
    },
    fastForwardMultiForTest: () => { const ok = multi.fastForwardToSettlement(); dirty = true; syncHud(); return ok; },
    exitMultiForTest: () => exitMultiRace(false),
    createP2pRoomForTest: (opts = {}) => {
      roomClient.disconnect(true);
      activeNetTransport = 'p2p';
      return p2pRoom.createRoom({ weatherKey: s.weatherKey, fillBots: true, enableMqtt: false, ...opts });
    },
    joinP2pRoomForTest: (opts = {}) => {
      roomClient.disconnect(true);
      activeNetTransport = 'p2p';
      return p2pRoom.joinRoom({ enableMqtt: false, ...opts });
    },
    startP2pMatchForTest: (opts = {}) => p2pRoom.startMatch({ weatherKey: s.weatherKey, fillBots: true, ...opts }),
    getP2pInfo: () => p2pRoom.getInfo(),
    getGhostState: () => ({
      ...ghostSample,
      shadowActive,
      savedCount: ghost.listRuns().length
    }),
    getMechanicsState: () => ({ ...mechanics.getState() }),
    getJumpState: () => ({...jump.getState()}), getRoadworkState: () => ({...rwState}),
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
  }) : null;

  let disposed = false;
  syncTrack();
  resize();
  sampleLane(distanceS, lane, 0, view);
  view.pos.sub(origin);
  viaduct.update(distanceS);
  cityscape.update(distanceS, view.pos);
  sky.present(s);

  pipeline.warmUp(scene, fx, camera).then(() => {
    if (disposed) return;
    draw();
    if (debug) window.__HIGHWAY_DEBUG__ = debugApi;
    frameId = requestAnimationFrame(frame);
    hud.readySafety();
  }).catch(error => {
    if (!disposed) showBootFault(error);
  });

  function dispose() {
    if (disposed) return;
    disposed = true;
    record.flush();
    cancelAnimationFrame(frameId); abort.abort();
    unsubscribeRadio();
    disconnectAllOnline(true);
    cloud.dispose(); hud.dispose(); sound.dispose(); radio.dispose();
    gantry.dispose(); ghostRider.dispose(); rivalPool.dispose();
    roadwork.dispose(); explosion.dispose(); traffic.dispose(); bike.dispose(); cityscape.dispose(); cityTextures.dispose(); viaduct.dispose(); textures.dispose();
    sky.dispose(); pipeline.dispose(); renderer.dispose();
    if (debug) { delete window.__HIGHWAY_DEBUG__; console.error = originalError; }
  }
  on(window, 'pagehide', e => { if (e.persisted) record.flush(); else dispose(); });
  import.meta.hot?.dispose(dispose);
}

function showBootFault(error) {
  $('acceptSafety').hidden = true;
  $('fault').hidden = false;
  $('fault').textContent = `无法启动观测台：${error?.message ?? error}。请检查浏览器的 WebGL2 与硬件加速。`;
  console.error(error);
}

try {
  const safety = $('safetyScreen');
  if (document.body.classList.contains('safety-pending')) {
    on(safety, 'cancel', event => event.preventDefault());
    if (!safety.open) safety.showModal();
  }
  boot();
} catch (error) {
  showBootFault(error);
}
