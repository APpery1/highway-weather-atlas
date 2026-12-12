import * as T from 'three';
import './ui/styles.css';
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
import { LANE_COUNT, laneOffset, sampleLane } from './world/trackMath.js';
import { createSoundEngine } from './audio/soundEngine.js';
import { createHUD, isFullscreen, toggleFullscreen } from './ui/hud.js';

const $ = id => document.getElementById(id);
const debug = new URLSearchParams(location.search).get('debug') === '1';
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

function boot() {
  const canvas = $('observatory');
  const renderer = new T.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
  const gl = renderer.getContext(), scene = new T.Scene(), fx = new T.Scene(), u = frameUniforms();
  const machine = createWeatherMachine(), s = machine.state;
  const camera = new T.PerspectiveCamera(48, 1, u.uClip.value.x, u.uClip.value.y);
  const pipeline = createPipeline(renderer, u), sky = createSkyWeather(renderer, scene, fx, u);
  const textures = createRoadTextures(renderer), viaduct = createViaductSystem(scene, fx, u, textures);
  const cityTextures = createCityTextures(renderer), cityscape = createCityscapeSystem(scene, fx, u, cityTextures);
  const bike = createPelicanBike(scene, fx, u);
  const traffic = createTrafficSystem(scene, fx, u), explosion = createExplosionSystem(scene, fx, u);
  const sound = createSoundEngine();

  const shots = [
    { eye: [.95, 2.05, 5.15], focus: [-.08, 1.32, -8.5], fov: 48, maxFov: 66, odFov: 75, drop: .22, label: '追尾纵深' },
    { eye: [3.95, 1.48, 2.35], focus: [-.15, 1.08, -.55], fov: 41, maxFov: 50, odFov: 56, drop: 0, label: '电影侧后方' },
    { eye: [1.55, .72, 3.65], focus: [.18, 1.15, -6], fov: 58, maxFov: 72, odFov: 80, drop: .14, label: '低机位狂飙' },
    { label: '第一人称', fov: 62, maxFov: 76, odFov: 84, drop: 0, firstPerson: true }
  ];
  const themeNames = { open: '观景高架', cableBridge: '云江斜拉桥', barrier: '弧形声屏障' };

  const painterly = false;
  let preset = 0, speed = 90, paused = false, tabHidden = false, time = 0, yaw = 0, pitch = 0, fps = 0;
  let distanceS = 0, lane = 1, targetLane = 1, laneVelocity = 0, lean = 0, steer = 0, braking = false, throttling = false, shotSide = 1;
  let previousS = distanceS, previousLane = lane, previousLean = lean, previousSteer = steer;
  let jointTime = -Infinity;
  let gameMode = 'casual', crashing = false, crashElapsed = 0, invulnerability = 0, culprit = 0;
  let challengeGameOver = false, settlementDelay = 0, settlementOpen = false;
  let collisionCount = 0, nearMissCount = 0, combo = 0, bestCombo = 0, comboUntil = 0;
  let score = 0, bestScore = 0, previousBestScore = 0, finalScore = 0, isNewBest = false;
  let cruiseScore = 0, dodgeScore = 0, nearMissScore = 0, runPeakSpeed = speed, runPeakOverdrive = 0;
  let extremeDodgeCount = 0, lastDodgeGrade = '';
  let overdriveStacks = 0, overdrivePulse = 0, currentMaxSpeed = BASE_MAX_SPEED, accelMultiplier = 1;
  let eventGrade = '', fovRelease = 0;
  const pendingDodge = { serial: 0, ttc: 0, gap: 0, wasAtCap: false, speedAtStart: 0, expiresAt: 0 };
  let eventText = '', eventUntil = 0, flashLevel = 0;
  let prevFlash = 0, lastThunderTime = -10;
  const flash = $('impactFlash');
  let last = 0, accumulator = 0, frameId = 0, hudTime = -1, dirty = true, ticked = false;
  const stepSize = 1 / 60, maxLean = T.MathUtils.degToRad(22);
  const track = sampleLane(distanceS, lane), view = sampleLane(distanceS, lane);
  const origin = u.uOriginOffset.value, delta = new T.Vector3(), focus = new T.Vector3();

  // Preallocated view/audio state containers for zero per-frame allocations
  const audioFrame = {
    speedKmh: speed,
    distanceS,
    throttle: false,
    braking: false,
    crashing: false,
    sectionTheme: track.zone,
    weather: s,
    cameraPreset: preset
  };
  const hudView = {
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
    score, bestScore, finalScore, isNewBest,
    cruiseScore, dodgeScore, nearMissScore,
    peakSpeed: runPeakSpeed, peakOverdrive: runPeakOverdrive,
    extremeDodgeCount,
    overdriveStacks, currentMaxSpeed, isAtCurrentCap: false, eventGrade,
    eventText,
    eventActive: false,
    fps,
    cameraPreset: preset,
    cameraLabel: shots[preset].label,
    audioMuted: false,
    radioEnabled: false,
    gear: 1
  };

  function syncAudioFrame() {
    audioFrame.speedKmh = speed;
    audioFrame.distanceS = distanceS;
    audioFrame.throttle = throttling;
    audioFrame.braking = braking;
    audioFrame.crashing = crashing || challengeGameOver;
    audioFrame.sectionTheme = track.zone;
    audioFrame.weather = s;
    audioFrame.cameraPreset = preset;
  }

  function setWeather(key, instant = false) { machine.setWeather(key, instant); dirty = true; }
  function setPainterly() { /* Legacy debug calls no longer change the render path. */ }
  function isAtCurrentCap() {
    return !crashing && !challengeGameOver && speed >= currentMaxSpeed - 1;
  }
  function applyStacks(stacks) {
    overdriveStacks = clamp(Math.trunc(stacks), 0, MAX_OVERDRIVE_STACKS);
    currentMaxSpeed = BASE_MAX_SPEED + overdriveStacks * OVERDRIVE_STEP_KMH;
    accelMultiplier = 1 + overdriveStacks * OVERDRIVE_ACCEL_STEP;
    speed = Math.min(speed, currentMaxSpeed);
    if (!crashing && !challengeGameOver) runPeakOverdrive = Math.max(runPeakOverdrive, overdriveStacks);
    dirty = true;
  }
  function clearOverdrive() {
    pendingDodge.serial = overdrivePulse = combo = comboUntil = 0;
    eventGrade = '';
    applyStacks(0);
  }
  function clearScore() {
    clearOverdrive();
    score = cruiseScore = dodgeScore = nearMissScore = extremeDodgeCount = finalScore = 0;
    isNewBest = false;
    runPeakSpeed = speed;
    runPeakOverdrive = 0;
    lastDodgeGrade = '';
  }
  function setSpeed(kmh) {
    if (!crashing && !challengeGameOver && Number.isFinite(kmh)) {
      speed = clamp(kmh, 0, currentMaxSpeed);
      runPeakSpeed = Math.max(runPeakSpeed, speed);
    }
    syncAudioFrame();
    sound.update(0, audioFrame);
    dirty = true;
  }
  function notify(message, duration = 1.55, grade = '') {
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
    previousBestScore = bestScore;
    traffic.reset(mode, distanceS);
    // Apply the hard cap immediately, ease the extra angle out over a few frames.
    fovRelease = T.MathUtils.smoothstep(speed, BASE_MAX_SPEED, 350);
    clearScore();
    syncAudioFrame(); sound.update(0, audioFrame);
    notify(mode === 'casual' ? '休闲模式 · 自由巡航' : '挑战模式 · 高速穿插');
  }
  function toggleMode() { setMode(gameMode === 'casual' ? 'challenge' : 'casual'); }
  function setAudioMuted(muted) { sound.setMuted(!!muted); dirty = true; }
  function toggleMute() {
    sound.unlock();
    const next = !sound.isMuted();
    sound.setMuted(next);
    notify(next ? '音效已静音' : '音效已开启', 1.2);
  }
  function setRadioEnabled(enabled) { sound.setRadioEnabled(!!enabled); dirty = true; }
  function toggleRadio() {
    sound.unlock();
    const next = !sound.isRadioEnabled();
    sound.setRadioEnabled(next);
    notify(next ? (sound.isMuted() ? '都市电台已开启（当前静音）' : '都市巡航电台 · 已开启') : '都市巡航电台 · 已关闭', 1.35);
  }
  function resetRun() {
    jointTime = -Infinity;
    previousBestScore = bestScore;
    challengeGameOver = false; settlementDelay = 0; settlementOpen = false;
    hud.clearInputs(); braking = throttling = crashing = false; explosion.reset();
    crashElapsed = invulnerability = culprit = collisionCount = nearMissCount = combo = bestCombo = comboUntil = 0;
    distanceS = laneVelocity = lean = steer = accumulator = 0; lane = targetLane = shotSide = 1; speed = 90;
    clearScore(); fovRelease = 0;
    traffic.reset(gameMode, distanceS); resetInterpolation(); syncTrack();
    syncAudioFrame(); sound.update(0, audioFrame);
    notify('重新出发');
    syncHud();
  }
  function syncTrack() {
    const { pos, tangent, right } = sampleLane(distanceS, lane, 0, track);
    pos.sub(origin);
    if (Math.hypot(pos.x, pos.z) > 2000) {
      delta.set(pos.x, 0, pos.z);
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
    distanceS = metres; traffic.reset(gameMode, distanceS); resetInterpolation(); syncTrack();
    syncAudioFrame(); sound.update(0, audioFrame);
    dirty = true; draw();
  }
  function setLane(index, instant = true) {
    if (!Number.isFinite(index)) throw new RangeError('Invalid lane');
    if (crashing || challengeGameOver) return;
    const nextLane = clamp(Math.round(index), 0, LANE_COUNT - 1);
    if (!instant && nextLane !== targetLane) {
      captureDodge();
      sound.playLaneChange(Math.sign(nextLane - targetLane));
    }
    targetLane = nextLane; dirty = true;
    if (instant) {
      pendingDodge.serial = 0;
      lane = targetLane; laneVelocity = lean = steer = 0; shotSide = lane < 1.5 ? 1 : -1;
      resetInterpolation(); syncTrack(); draw();
    }
  }
  function cameraPose(laneNow, roll, renderTime) {
    const { pos, tangent, right, up } = view, shot = shots[preset];
    const rush = T.MathUtils.smoothstep(speed, 115, 220);
    const od = T.MathUtils.smoothstep(speed, BASE_MAX_SPEED, 350);
    const kick = T.MathUtils.smoothstep(overdrivePulse, .25, 1);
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
    if (shot.firstPerson) {
      // Reserve horizontal space for both hands in portrait without stretching the projection.
      const narrow = clamp((1 / camera.aspect - 1.05) / 1.12, 0, 1);
      const height = 1.315 + .17 * narrow - .018 * rush + vibration * .36;
      const back = .23 + .19 * narrow - .068 * rush - .027 * od - .012 * kick;
      fov += narrow * (27 - 10 * rush - 5 * od);
      camera.position.copy(pos).addScaledVector(up, height * Math.cos(roll))
        .addScaledVector(right, -height * Math.sin(roll)).addScaledVector(tangent, -back);
      focus.copy(camera.position).addScaledVector(tangent, 22).addScaledVector(up, -.84 * (1 - rush));
      bank = roll * .55;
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
    camera.up.copy(up); camera.lookAt(focus);
    camera.position.add(explosion.getCameraShake());
    camera.rotateY(yaw); camera.rotateX(-pitch);
    camera.rotateZ(bank);
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  function setCamera(index) {
    preset = clamp(Math.trunc(index) || 0, 0, shots.length - 1);
    bike.setFirstPerson(preset === 3);
    shotSide = lane < 1.5 ? 1 : -1; yaw = pitch = 0; dirty = true;
  }
  function trigger(zone = 1) {
    const z = clamp(Math.trunc(zone) || 0, 0, 2);
    sky.triggerLightning(z);
    lastThunderTime = time;
    sound.playThunder(z);
    dirty = true;
  }
  function pause(value) {
    jointTime = -Infinity;
    paused = !!value; accumulator = 0; last = performance.now(); resetInterpolation();
    sound.setPaused(paused || tabHidden);
    if (!paused && hud.isPauseMenuOpen()) hud.setPauseMenuOpen(false);
    dirty = true;
  }

  function setPauseMenuOpen(open) {
    if (open) {
      hud.setDrawerOpen(false);
      hud.clearInputs();
      braking = throttling = false;
    }
    pause(open);
    if (open) {
      syncHud();
      hud.setPauseMenuOpen(true);
    }
  }

  const hud = createHUD({
    onUserGesture() { sound.unlock(); dirty = true; },
    setWeather(key) { setWeather(key); },
    cycleCamera() { setCamera((preset + 1) % shots.length); },
    setCamera,
    setMode,
    setPauseMenuOpen,
    triggerLightning() { trigger(); },
    toggleMute,
    toggleRadio,
    toggleMode,
    resetRun,
    setSpeed,
    steer(dir) { setLane(targetLane + dir, false); },
    togglePause() { pause(!paused); },
    dragCamera(dx, dy) {
      const limit = shots[preset].firstPerson ? .38 : .62;
      yaw = clamp(yaw - dx * .003, -1.12, 1.12);
      pitch = clamp(pitch + dy * .003, -limit, limit);
      dirty = true;
    },
    onBlur() { braking = throttling = false; },
    onFullscreenChange(active) {
      resize();
      notify(active ? '已进入全屏' : '已退出全屏', 1.2);
    }
  });

  function syncHud() {
    sound.getState(hudView);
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
    hudView.paused = paused;
    hudView.speed = speed;
    hudView.distanceS = distanceS;
    hudView.sectionLabel = themeNames[track.zone] || '观景高架';
    hudView.lane = lane;
    hudView.targetLane = targetLane;
    hudView.nearMissCount = nearMissCount;
    hudView.combo = combo;
    hudView.bestCombo = bestCombo;
    hudView.score = Math.round(score);
    hudView.bestScore = bestScore;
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
    throttling = inputs.throttle;
    braking = inputs.brake;
    const wasArmed = isAtCurrentCap(), wasOD = speed > BASE_MAX_SPEED;
    speed = clamp(speed + stepSize * (braking ? -42 : throttling ? 28 * accelMultiplier : 0), 0, currentMaxSpeed);
    runPeakSpeed = Math.max(runPeakSpeed, speed);
    if (wasArmed !== isAtCurrentCap() || wasOD !== (speed > BASE_MAX_SPEED)) dirty = true;
    distanceS += speed * stepSize / 3.6;
    // Timestamp the actual crossing within this fixed tick, not the next rendered frame.
    const joint = Math.floor(distanceS / 40) * 40;
    if (speed > 110 && previousS < joint) jointTime = time - (distanceS - joint) * 3.6 / speed;
    // Critically damped lateral spring, in lanes per second. Road bank is already in the frame.
    const omega = 9;
    laneVelocity += stepSize * (omega * omega * (targetLane - lane) - 2 * omega * laneVelocity);
    lane = clamp(lane + stepSize * laneVelocity, 0, LANE_COUNT - 1);
    if (Math.abs(lane - targetLane) + Math.abs(laneVelocity) < 1e-5) { lane = targetLane; laneVelocity = 0; }
    const desired = clamp(-laneVelocity * .115, -maxLean, maxLean);
    lean += (desired - lean) * .22;
    const desiredSteer = clamp(-laneVelocity * .055, -.22, .22);
    steer += (desiredSteer - steer) * .28;
  }

  // Bind to the actual lane and the car's lifetime, not its reusable pool slot.
  function captureDodge() {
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
    p.serial = 0;
    if (!nearest || (gap / closing > 1.20 && gap > 34)) return;
    p.serial = nearest.serial; p.gap = gap; p.ttc = gap / closing;
    p.wasAtCap = isAtCurrentCap(); p.speedAtStart = speed; p.expiresAt = time + 1.35;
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
      const pts = Math.round(basePts * speedMult * comboMult);
      if (challenge) {
        dodgeScore += pts;
        score += pts;
        bestScore = Math.max(bestScore, Math.round(score));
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
          if (throttling && !braking) speed = Math.min(currentMaxSpeed, speed + 3.5);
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
          bestScore = Math.max(bestScore, finalScore);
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
        const nmPts = Math.round(260 * (1 + combo * .28) * Math.pow(Math.max(1, speed / 110), 1.25));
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
        const dc = stepSize * 46 * vFactor * odFactor * cFactor;
        cruiseScore += dc;
        score += dc;
      }
      bestScore = Math.max(bestScore, Math.round(score));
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
    if (!crashing && !challengeGameOver) drive();
    syncTrack();
    traffic.step(stepSize, distanceS, lane, speed);
    if (crashing) {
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
    machine.update(stepSize);
    sky.step(stepSize, s, speed);

    // Auto-detect rising lightning edge without touching skyWeather.js; ignore secondary fork re-flash
    const currFlash = u.uFlash.value;
    if (prevFlash < 0.12 && currFlash > 0.35 && time - lastThunderTime > 0.55) {
      lastThunderTime = time;
      const lateralDot = u.uFlashDir.value.dot(track.right);
      const autoZone = lateralDot < -0.18 ? 0 : lateralDot > 0.18 ? 2 : 1;
      sound.playThunder(autoZone);
    }
    prevFlash = currFlash;

    bike.update(stepSize, time, speed, laneVelocity, braking, s, throttling);
    syncAudioFrame();
    sound.update(stepSize, audioFrame);
    ticked = true;
  }

  function advance(seconds) {
    accumulator += seconds;
    while (accumulator + 1e-10 >= stepSize) { tick(); accumulator -= stepSize; }
  }

  function draw(alpha = 1) {
    const metres = T.MathUtils.lerp(previousS, distanceS, alpha), laneNow = T.MathUtils.lerp(previousLane, lane, alpha);
    const roll = T.MathUtils.lerp(previousLean, lean, alpha), steerNow = T.MathUtils.lerp(previousSteer, steer, alpha);
    const { pos, tangent, right, up } = sampleLane(metres, laneNow, 0, view);
    pos.sub(origin); u.uDeckY.value = pos.y;
    viaduct.update(metres); cityscape.update(metres, pos);
    bike.setPose(pos, tangent, right, up, roll, steerNow);
    cameraPose(laneNow, roll, time - (1 - alpha) * stepSize);
    traffic.present(alpha, s);
    const visible = !crashing && !challengeGameOver && (invulnerability <= 0 || Math.floor((2.5 - invulnerability) * 20 + 1e-7) % 2 === 0);
    bike.setVisible(visible);
    const light = explosion.getFlashAmount();
    if (flashLevel !== light) { flashLevel = light; flash.style.opacity = String(light); }
    syncWeather(u, s, time, speed, overdrivePulse);
    if (!ticked) {
      bike.update(0, time, speed, laneVelocity, braking, s, throttling);
      syncAudioFrame();
      sound.update(0, audioFrame);
    }
    ticked = false;
    sky.present(s);
    pipeline.render(scene, fx, camera, pos);
    if (debug) { for (let i = 0, e; (e = gl.getError()) !== gl.NO_ERROR && i < 16; i++) webglErrors++; }
    const now = performance.now();
    if (dirty || now - hudTime > 140) { syncHud(); hudTime = now; }
    dirty = false;
  }

  function resize() {
    const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
    renderer.setPixelRatio(Math.min(Math.max(1, window.devicePixelRatio || 1), 1.5));
    renderer.setSize(w, h, false); camera.aspect = w / h;
    pipeline.resize(gl.drawingBufferWidth, gl.drawingBufferHeight); dirty = true;
  }

  function frame(now) {
    const elapsed = last ? Math.max(0, (now - last) / 1000) : 0; last = now;
    if (!paused) {
      if (elapsed > 0) fps = fps ? (fps * .91 + Math.min(240, 1 / elapsed) * .09) : 1 / elapsed;
      advance(Math.min(elapsed, .2));
    }
    if (!paused || dirty) draw(paused ? 1 : clamp(accumulator / stepSize, 0, 1));
    frameId = requestAnimationFrame(frame);
  }

  on(document, 'visibilitychange', () => {
    tabHidden = document.hidden;
    sound.setPaused(paused || tabHidden);
    if (tabHidden) {
      last = 0; accumulator = 0; resetInterpolation(); braking = throttling = false;
    }
  });
  on(window, 'resize', resize);

  function state() {
    const { activeChunks, recenterCount, seamMaxError } = viaduct.getMetrics();
    const { tuck, sparkMode, headlightMode, wheelSpinRad } = bike.getState();
    const { audioUnlocked, audioMuted, radioEnabled, gear, rpmNorm } = sound.getState();
    return {
      weatherKey: s.weatherKey, weatherLabel: s.label, transitioning: s.transitioning, transitionProgress: s.transitionProgress,
      paused, pauseMenuOpen: hud.isPauseMenuOpen(), fullscreen: isFullscreen(), firstPerson: preset === 3,
      painterlyEnabled: painterly, cameraPreset: preset, speedKmh: speed, fps, drawCalls: renderer.info.render.calls,
      distanceS, lane, targetLane, sectionTheme: track.zone, activeViaductChunks: activeChunks, recenterCount, seamMaxError,
      gameMode, activeTraffic: traffic.active, trafficMax: traffic.max, trafficAvoidances: traffic.avoidances,
      crashing, crashElapsed, invulnerability, collisionCount, nearMissCount, combo, bestCombo,
      challengeGameOver, settlementOpen, finalScore, isNewBest,
      peakSpeed: runPeakSpeed, peakOverdrive: runPeakOverdrive,
      cruiseScore: Math.round(cruiseScore), dodgeScore: Math.round(dodgeScore), nearMissScore: Math.round(nearMissScore),
      score: Math.round(score), bestScore, overdriveStacks, currentMaxSpeed, accelMultiplier,
      isAtCurrentCap: isAtCurrentCap(), extremeDodgeCount, lastDodgeGrade, overdrivePulse,
      trafficSnapshot: traffic.snapshot(distanceS),
      activeCityChunks: cityscape.getMetrics().activeChunks, tuck, sparkMode, headlightMode, wheelSpinRad,
      audioUnlocked, audioMuted, radioEnabled, gear, rpmNorm,
      gpuGeometries: renderer.info.memory.geometries, gpuTextures: renderer.info.memory.textures,
      triangles: renderer.info.render.triangles, mrtActive: pipeline.mrtActive, rt0Type: pipeline.rt0Type, webglErrors, consoleErrors, pageErrors
    };
  }

  function samplePixels() {
    draw();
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
    applyStacks(stacks);
    setSpeed(speed);
  }
  if (debug) window.__HIGHWAY_DEBUG__ = Object.freeze({
    setWeather,
    setTransitionSnapshot(from, to, progress) { machine.setTransitionSnapshot(from, to, progress); dirty = true; },
    setPainterly, setCameraPreset: setCamera, setOverdriveStacks, triggerLightning: trigger, pause, teleport, setLane,
    setSimulatedSpeed(kmh, allowOverdrive = false) {
      if (allowOverdrive && kmh > currentMaxSpeed && Number.isFinite(kmh)) {
        setOverdriveStacks(Math.ceil((kmh - BASE_MAX_SPEED) / OVERDRIVE_STEP_KMH));
      }
      setSpeed(kmh);
    },
    setMode, resetRun, setAudioMuted, setRadioEnabled, setPauseMenuOpen, toggleFullscreen,
    spawnTrafficTest(laneIndex, relMeters, speedKmh, archetypeIndex = 0) {
      dirty = true; return traffic.spawnTrafficTest(distanceS, laneIndex, relMeters, speedKmh, archetypeIndex);
    },
    step(dtSeconds, count = 1) {
      if (!Number.isFinite(dtSeconds * count) || !Number.isFinite(dtSeconds) || dtSeconds < 0 || !Number.isSafeInteger(count) || count < 0) throw new RangeError('Invalid step');
      advance(dtSeconds * count); dirty = true; draw();
    },
    getState: state, samplePixels
  });

  syncTrack(); resize(); draw(); frameId = requestAnimationFrame(frame);

  function dispose() {
    cancelAnimationFrame(frameId); abort.abort();
    hud.dispose(); sound.dispose();
    explosion.dispose(); traffic.dispose(); bike.dispose(); cityscape.dispose(); cityTextures.dispose(); viaduct.dispose(); textures.dispose();
    sky.dispose(); pipeline.dispose(); renderer.dispose();
    if (debug) { delete window.__HIGHWAY_DEBUG__; console.error = originalError; }
  }
  on(window, 'pagehide', e => { if (!e.persisted) dispose(); });
  import.meta.hot?.dispose(dispose);
}

try { boot(); } catch (error) {
  $('fault').hidden = false;
  $('fault').textContent = `无法启动观测台：${error.message}。请检查浏览器的 WebGL2 与硬件加速。`;
  console.error(error);
}
