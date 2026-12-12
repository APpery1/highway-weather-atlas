import { weatherKeys, weatherPresets } from '../config/weather.js';
import { LANE_COUNT } from '../world/trackMath.js';

const SWATCHES = ['#7496a7', '#83bbab', '#8395c5', '#ddb675', '#c5dfe3', '#bdad8b'];

function isTouchDevice() {
  return typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(hover: none) and (pointer: coarse)').matches;
}

export function tryLockLandscape() {
  try {
    const p = screen.orientation?.lock?.('landscape');
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch {}
}

function requestDocumentFullscreen() {
  const root = document.documentElement;
  if (!root) return null;
  if (root.requestFullscreen) {
    try {
      return root.requestFullscreen({ navigationUI: 'hide' });
    } catch {
      return root.requestFullscreen();
    }
  }
  if (root.webkitRequestFullscreen) {
    return root.webkitRequestFullscreen();
  }
  return null;
}

export function isFullscreen() {
  return !!(document.fullscreenElement || document.webkitFullscreenElement);
}

export function isFullscreenSupported() {
  const root = document.documentElement;
  return !!(root && (root.requestFullscreen || root.webkitRequestFullscreen));
}

export function toggleFullscreen() {
  const root = document.documentElement;
  if (!root) return false;
  try {
    if (isFullscreen()) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (!exit) return false;
      const p = exit.call(document);
      if (p?.catch) p.catch(() => {});
      return true;
    }
    const request = root.requestFullscreen || root.webkitRequestFullscreen;
    if (!request) return false;
    const p = requestDocumentFullscreen();
    if (p?.catch) p.catch(() => {});
    return true;
  } catch {
    return false;
  }
}

export function createHUD(actions) {
  const $ = id => document.getElementById(id);
  const abort = new AbortController();
  const on = (el, type, fn, opts) => {
    if (!el) return;
    el.addEventListener(type, fn, opts ? { ...opts, signal: abort.signal } : { signal: abort.signal });
  };

  const canvas = $('observatory');
  const eventBar = $('eventBar');
  const weatherBoard = $('weatherBoard');
  const presetsRoot = $('presets');
  const weatherIndex = $('weatherIndex');
  const weatherDetail = $('weatherDetail');
  const progressBar = $('progress');
  const progressValue = $('progressValue');
  const viewBtn = $('view');
  const boltBtn = $('bolt');
  const fullscreenBtn = $('fullscreen');
  const muteBtn = $('mute');
  const radioBtn = $('radio');
  const modeBtn = $('mode');
  const restartBtn = $('restart');
  const speedInput = $('speed');
  const speedValue = $('speedValue');
  const gearBadge = $('gearBadge');
  const lanesRoot = $('lanes');
  const laneLights = lanesRoot ? lanesRoot.children : [];
  const distanceEl = $('distance');
  const sectionEl = $('section');
  const nearMissEl = $('nearMiss');
  const comboEl = $('combo');
  const instruments = $('instruments');
  const raceStats = $('raceStats');
  const scoreEl = $('score');
  const bestEl = $('bestScore');
  const overdriveEl = $('overdrive');
  const fpsEl = $('fps');
  const simStatusEl = $('simStatus');
  const shotNumberEl = $('shotNumber');
  const cameraLabelEl = $('cameraLabel');
  const pauseModal = $('pauseModal');
  const modeOptions = pauseModal.querySelectorAll('[data-mode]');
  const cameraOptions = pauseModal.querySelectorAll('[data-camera]');
  const pauseMute = $('pauseMute');
  const pauseRadio = $('pauseRadio');
  const pauseFullscreen = $('pauseFullscreen');

  // Mobile compact top bar & collapsible weather drawer controls
  const drawerToggleBtn = $('drawerToggle');
  const drawerCloseBtn = $('drawerClose');
  const mobileModeBtn = $('mobileMode');
  const mobileModeLabel = $('mobileModeLabel');
  const mobileMuteBtn = $('mobileMute');
  const mobileMuteLabel = $('mobileMuteLabel');
  const mobileRestartBtn = $('mobileRestart');
  const mobileViewBtn = $('mobileView');
  const touchControls = $('touchControls');
  const touchLeftBtn = $('touchLeft');
  const touchRightBtn = $('touchRight');
  const touchBrakeBtn = $('touchBrake');
  const touchThrottleBtn = $('touchThrottle');
  const rotateEnterLandscapeBtn = $('rotateEnterLandscape');
  const rotateDismissBtn = $('rotateDismiss');
  const settlementOverlay = $('settlementOverlay');
  const settleNewBest = $('settleNewBest');
  const settleScoreEl = $('settleScore');
  const settleBestEl = $('settleBest');
  const settleCruiseEl = $('settleCruise');
  const settleDodgeEl = $('settleDodge');
  const settleNearMissEl = $('settleNearMiss');
  const settleCruiseBar = $('settleCruiseBar');
  const settleDodgeBar = $('settleDodgeBar');
  const settleNearMissBar = $('settleNearMissBar');
  const settleDistanceEl = $('settleDistance');
  const settlePeakSpeedEl = $('settlePeakSpeed');
  const settleExtremeEl = $('settleExtreme');
  const settleBestComboEl = $('settleBestCombo');
  const settleRestartBtn = $('settleRestart');
  const settleCasualBtn = $('settleCasual');

  let drawerOpen = false;
  let isCrashing = false;
  let isChallengeGameOver = false;
  let isSettlementOpen = false;
  let touchThrottle = false;
  let touchBrake = false;
  let fullscreenActive = isFullscreen();
  let renderedFullscreen = null;
  const heldKeys = new Set();
  const inputSnapshot = { throttle: false, brake: false };
  const clearHooks = [];

  function gesture() {
    actions.onUserGesture?.();
  }

  function syncFullscreenUI(active = isFullscreen()) {
    fullscreenActive = active;
    if (renderedFullscreen === active) return;
    renderedFullscreen = active;
    if (fullscreenBtn) {
      fullscreenBtn.setAttribute('aria-pressed', String(active));
      fullscreenBtn.title = active ? '退出全屏 [F]' : '切换全屏 [F]';
      if (fullscreenBtn.firstChild?.nodeType === Node.TEXT_NODE) {
        fullscreenBtn.firstChild.nodeValue = active ? '退出 ' : '全屏 ';
      }
    }
    if (pauseFullscreen) {
      pauseFullscreen.setAttribute('aria-pressed', String(active));
    }
  }

  if (!isFullscreenSupported()) {
    if (fullscreenBtn) fullscreenBtn.hidden = true;
    if (pauseFullscreen) pauseFullscreen.hidden = true;
  }
  syncFullscreenUI(fullscreenActive);

  const handleFullscreenChange = () => {
    const active = isFullscreen();
    const changed = active !== fullscreenActive;
    syncFullscreenUI(active);
    if (active && isTouchDevice()) tryLockLandscape();
    if (changed) actions.onFullscreenChange?.(active);
  };
  on(document, 'fullscreenchange', handleFullscreenChange);
  on(document, 'webkitfullscreenchange', handleFullscreenChange);

  function enterLandscapeFullscreen() {
    if (isFullscreen()) {
      tryLockLandscape();
      return;
    }
    let p = null;
    try {
      p = requestDocumentFullscreen();
    } catch {
      p = null;
    }
    if (p && typeof p.then === 'function') {
      p.then(tryLockLandscape, () => { tryLockLandscape(); }).catch(() => {});
    } else {
      tryLockLandscape();
    }
  }

  on(rotateEnterLandscapeBtn, 'click', () => {
    gesture();
    enterLandscapeFullscreen();
  });
  on(rotateDismissBtn, 'click', () => {
    gesture();
    document.body.classList.add('portrait-dismissed');
  });
  on(settleRestartBtn, 'click', () => {
    gesture();
    actions.resetRun();
  });
  on(settleCasualBtn, 'click', () => {
    gesture();
    actions.setMode('casual');
  });

  function setDrawerOpen(open) {
    drawerOpen = !!open;
    if (weatherBoard) weatherBoard.classList.toggle('open', drawerOpen);
    if (drawerToggleBtn) drawerToggleBtn.setAttribute('aria-expanded', String(drawerOpen));
  }

  function isDrawerOpen() {
    return drawerOpen;
  }

  function clearInputs() {
    dragPointerId = null;
    heldKeys.clear();
    touchThrottle = false;
    touchBrake = false;
    for (let i = 0; i < clearHooks.length; i++) clearHooks[i]();
  }

  function setPauseMenuOpen(open) {
    if (open === pauseModal.open) return;
    if (open) {
      pauseModal.showModal();
      pauseModal.scrollTop = 0;
    } else pauseModal.close();
  }

  function toggleMenu() {
    gesture();
    actions.setPauseMenuOpen(!pauseModal.open);
  }

  on($('menu'), 'click', toggleMenu);
  on($('mobileMenu'), 'click', toggleMenu);
  on($('resume'), 'click', toggleMenu);
  on(pauseModal, 'cancel', e => {
    e.preventDefault();
    actions.setPauseMenuOpen(false);
  });
  for (const btn of modeOptions) on(btn, 'click', () => actions.setMode(btn.dataset.mode));
  for (const btn of cameraOptions) on(btn, 'click', () => actions.setCamera(Number(btn.dataset.camera)));
  on(pauseMute, 'click', actions.toggleMute);
  on(pauseRadio, 'click', actions.toggleRadio);
  on(pauseFullscreen, 'click', () => { gesture(); toggleFullscreen(); });
  on($('pauseRestart'), 'click', () => {
    gesture();
    actions.resetRun();
    actions.setPauseMenuOpen(false);
  });

  function createPreset(root, key, i) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.weather = key;
    const swatch = document.createElement('i');
    btn.style.setProperty('--swatch', SWATCHES[i]);
    if (root === presetsRoot) btn.title = `${weatherPresets[key].label} [${i + 1}]`;
    btn.append(swatch, weatherPresets[key].label);
    root.append(btn);
    on(btn, 'click', () => {
      gesture();
      actions.setWeather(key);
    });
    return btn;
  }
  const presetButtons = weatherKeys.map((key, i) => createPreset(presetsRoot, key, i));
  const pausePresets = weatherKeys.map((key, i) => createPreset($('pauseWeather'), key, i));

  // Desktop & drawer action bindings
  on(viewBtn, 'click', () => { gesture(); actions.cycleCamera(); });
  on(boltBtn, 'click', () => { gesture(); actions.triggerLightning(); });
  on(fullscreenBtn, 'click', () => { gesture(); toggleFullscreen(); });
  on(muteBtn, 'click', () => { gesture(); actions.toggleMute(); });
  on(radioBtn, 'click', () => { gesture(); actions.toggleRadio(); });
  on(modeBtn, 'click', () => { gesture(); actions.toggleMode(); });
  on(restartBtn, 'click', () => { gesture(); actions.resetRun(); });
  on(speedInput, 'input', e => {
    gesture();
    actions.setSpeed(e.target.valueAsNumber);
  });

  // Mobile top bar & drawer toggle bindings
  on(drawerToggleBtn, 'click', () => {
    gesture();
    setDrawerOpen(!drawerOpen);
  });
  on(drawerCloseBtn, 'click', () => {
    gesture();
    setDrawerOpen(false);
  });
  on(mobileModeBtn, 'click', () => { gesture(); actions.toggleMode(); });
  on(mobileMuteBtn, 'click', () => { gesture(); actions.toggleMute(); });
  on(mobileRestartBtn, 'click', () => { gesture(); actions.resetRun(); });
  on(mobileViewBtn, 'click', () => { gesture(); actions.cycleCamera(); });

  // Prevent long-press browser context menu on touch controls
  on(touchControls, 'contextmenu', e => e.preventDefault());

  // Independent multi-touch steer pad buttons (per-button setPointerCapture)
  function bindSteerPad(el, dir) {
    if (!el) return;
    const pointers = new Set();
    const release = id => {
      if (id === undefined) pointers.clear();
      else pointers.delete(id);
      if (pointers.size === 0) el.classList.remove('active');
    };
    on(el, 'pointerdown', e => {
      e.preventDefault();
      e.stopPropagation();
      gesture();
      if (drawerOpen) setDrawerOpen(false);
      if (isCrashing || isChallengeGameOver) return;
      try { el.setPointerCapture(e.pointerId); } catch {}
      pointers.add(e.pointerId);
      el.classList.add('active');
      actions.steer(dir);
    });
    on(el, 'pointerup', e => release(e.pointerId));
    on(el, 'pointercancel', e => release(e.pointerId));
    on(el, 'lostpointercapture', e => release(e.pointerId));
    clearHooks.push(() => release());
  }

  // Independent multi-touch pedal buttons (simultaneous hold + steer, zero stuck keys)
  function bindPedal(el, setActive) {
    if (!el) return;
    const pointers = new Set();
    const release = id => {
      if (id === undefined) pointers.clear();
      else pointers.delete(id);
      const active = pointers.size > 0;
      el.classList.toggle('active', active);
      setActive(active);
    };
    on(el, 'pointerdown', e => {
      e.preventDefault();
      e.stopPropagation();
      gesture();
      if (drawerOpen) setDrawerOpen(false);
      if (isCrashing || isChallengeGameOver) return;
      try { el.setPointerCapture(e.pointerId); } catch {}
      pointers.add(e.pointerId);
      el.classList.add('active');
      setActive(true);
    });
    on(el, 'pointerup', e => release(e.pointerId));
    on(el, 'pointercancel', e => release(e.pointerId));
    on(el, 'lostpointercapture', e => release(e.pointerId));
    clearHooks.push(() => release());
  }

  bindSteerPad(touchLeftBtn, -1);
  bindSteerPad(touchRightBtn, 1);
  bindPedal(touchBrakeBtn, active => { touchBrake = active; });
  bindPedal(touchThrottleBtn, active => { touchThrottle = active; });

  // Canvas pointer drag for camera yaw/pitch micro-adjustment
  let dragPointerId = null;
  let lastX = 0;
  let lastY = 0;
  on(canvas, 'pointerdown', e => {
    gesture();
    if (drawerOpen) setDrawerOpen(false);
    if (dragPointerId !== null) return;
    dragPointerId = e.pointerId;
    lastX = e.clientX;
    lastY = e.clientY;
    try { canvas.setPointerCapture(dragPointerId); } catch {}
  });
  on(canvas, 'pointermove', e => {
    if (dragPointerId !== e.pointerId) return;
    actions.dragCamera(e.clientX - lastX, e.clientY - lastY);
    lastX = e.clientX;
    lastY = e.clientY;
  });
  const endCanvasDrag = e => {
    if (dragPointerId === e.pointerId) dragPointerId = null;
  };
  on(canvas, 'pointerup', endCanvasDrag);
  on(canvas, 'pointercancel', endCanvasDrag);
  on(canvas, 'lostpointercapture', endCanvasDrag);

  // Keyboard bindings
  on(window, 'keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape' || e.code === 'Escape') {
      e.preventDefault();
      if (!e.repeat) toggleMenu();
      return;
    }
    if (pauseModal.open) {
      if (/^(Key[WASD]|Arrow\w+|Space)$/.test(e.code)) e.preventDefault();
      return;
    }
    if (isChallengeGameOver || isSettlementOpen) {
      if (/^(Key[WASD]|Arrow\w+|Space)$/.test(e.code)) {
        e.preventDefault();
        return;
      }
      if (e.repeat) return;
      if (e.code === 'KeyR') {
        gesture();
        actions.resetRun();
      }
      return;
    }
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    if (e.repeat) return;
    gesture();
    if (!isCrashing && (e.code === 'KeyW' || e.code === 'KeyS' || e.code === 'ArrowUp' || e.code === 'ArrowDown')) {
      heldKeys.add(e.code);
    }
    if (e.code === 'KeyA' || e.code === 'ArrowLeft') actions.steer(-1);
    else if (e.code === 'KeyD' || e.code === 'ArrowRight') actions.steer(1);
    else if (/^Digit[1-6]$/.test(e.code)) actions.setWeather(weatherKeys[Number(e.code.slice(-1)) - 1]);
    else if (e.code === 'KeyV') actions.cycleCamera();
    else if (e.code === 'KeyL') actions.triggerLightning();
    else if (e.code === 'KeyF' && !e.shiftKey) toggleFullscreen();
    else if (e.code === 'KeyM') actions.toggleMode();
    else if (e.code === 'KeyR') actions.resetRun();
    else if (e.code === 'KeyN') actions.toggleMute();
    else if (e.code === 'KeyB') actions.toggleRadio();
    else if (e.code === 'Space') actions.togglePause();
  });
  on(window, 'keyup', e => heldKeys.delete(e.code));
  on(window, 'blur', () => {
    clearInputs();
    actions.onBlur?.();
  });
  on(document, 'visibilitychange', () => {
    if (document.hidden) clearInputs();
  });

  function getInputs() {
    if (isCrashing || isChallengeGameOver) {
      inputSnapshot.throttle = false;
      inputSnapshot.brake = false;
      return inputSnapshot;
    }
    inputSnapshot.throttle = touchThrottle || heldKeys.has('KeyW') || heldKeys.has('ArrowUp');
    inputSnapshot.brake = touchBrake || heldKeys.has('KeyS') || heldKeys.has('ArrowDown');
    return inputSnapshot;
  }

  function sync(vm) {
    const over = !!vm.challengeGameOver;
    const settleOpen = !!vm.settlementOpen;
    if ((vm.crashing && !isCrashing) || (over && !isChallengeGameOver) || (settleOpen && !isSettlementOpen)) {
      clearInputs();
    }
    isCrashing = !!vm.crashing;
    isChallengeGameOver = over;
    isSettlementOpen = settleOpen;

    const weatherIdx = weatherKeys.indexOf(vm.weatherKey);
    for (let i = 0; i < presetButtons.length; i++) {
      presetButtons[i].setAttribute('aria-pressed', String(i === weatherIdx));
      pausePresets[i].setAttribute('aria-pressed', String(i === weatherIdx));
    }
    if (weatherIndex) weatherIndex.textContent = `0${weatherIdx + 1} / 06`;
    if (weatherDetail) weatherDetail.textContent = vm.weatherDescription;
    if (progressBar) progressBar.style.transform = `scaleX(${vm.transitionProgress})`;
    if (progressValue) {
      progressValue.textContent = vm.transitioning
        ? `${Math.round(vm.transitionProgress * 100)}%`
        : '稳定';
    }

    const isChallenge = vm.gameMode === 'challenge';
    const soundOn = !vm.audioMuted;
    for (const btn of modeOptions) btn.setAttribute('aria-pressed', String(btn.dataset.mode === vm.gameMode));
    for (const btn of cameraOptions) btn.setAttribute('aria-pressed', String(Number(btn.dataset.camera) === vm.cameraPreset));
    pauseMute.setAttribute('aria-pressed', String(soundOn));
    pauseRadio.setAttribute('aria-pressed', String(vm.radioEnabled));
    syncFullscreenUI(isFullscreen());
    if (muteBtn) muteBtn.setAttribute('aria-pressed', String(soundOn));
    if (radioBtn) radioBtn.setAttribute('aria-pressed', String(vm.radioEnabled));
    if (modeBtn) modeBtn.setAttribute('aria-pressed', String(isChallenge));

    if (mobileModeBtn) mobileModeBtn.setAttribute('aria-pressed', String(isChallenge));
    if (mobileModeLabel) mobileModeLabel.textContent = isChallenge ? '挑战' : '休闲';
    if (mobileMuteBtn) mobileMuteBtn.setAttribute('aria-pressed', String(soundOn));
    if (mobileMuteLabel) mobileMuteLabel.textContent = soundOn ? '音效' : '静音';
    if (drawerToggleBtn) {
      drawerToggleBtn.style.setProperty('--swatch', SWATCHES[weatherIdx] || SWATCHES[0]);
    }

    const roundedSpeed = Math.round(vm.speed);
    const od = vm.speed > 220;
    instruments.classList.toggle('cap-armed', vm.isAtCurrentCap);
    raceStats.hidden = !isChallenge;
    overdriveEl.textContent = `×${vm.overdriveStacks}/13 · ${vm.currentMaxSpeed}`;
    if (isChallenge) {
      scoreEl.textContent = String(vm.score);
      bestEl.textContent = String(vm.bestScore);
    }
    if (speedInput) {
      speedInput.disabled = isCrashing || isChallengeGameOver;
      speedInput.max = String(vm.currentMaxSpeed);
      speedInput.value = String(roundedSpeed);
      speedInput.style.setProperty('--fill', `${100 * roundedSpeed / vm.currentMaxSpeed}%`);
    }
    if (speedValue) {
      speedValue.textContent = String(roundedSpeed).padStart(3, '0');
      speedValue.classList.toggle('fast', vm.speed > 160 && !od);
      speedValue.classList.toggle('overdrive', od);
    }
    if (gearBadge) {
      gearBadge.textContent = od ? 'OD' : `G${vm.gear || 1}`;
      gearBadge.classList.toggle('fast', vm.speed > 160 && !od);
      gearBadge.classList.toggle('overdrive', od);
    }

    if (nearMissEl) nearMissEl.textContent = String(vm.nearMissCount);
    if (comboEl) {
      comboEl.textContent = `×${vm.combo}`;
      comboEl.classList.toggle('on', vm.combo > 0);
    }

    if (eventBar) {
      const showEvent = vm.eventActive && !settleOpen;
      eventBar.hidden = !showEvent;
      eventBar.classList.toggle('crash', isCrashing);
      eventBar.classList.toggle('challenge', isChallenge);
      eventBar.classList.toggle('extreme', !isCrashing && showEvent && vm.eventGrade === 'extreme');
      if (showEvent) {
        eventBar.textContent = isCrashing
          ? (isChallengeGameOver
            ? '碰撞 · 挑战结束 · 按 R 重开'
            : `碰撞 · ${vm.crashRemaining.toFixed(1)} s 后恢复`)
          : vm.eventText;
      }
    }

    if (settlementOverlay) {
      settlementOverlay.hidden = !settleOpen;
      if (settleOpen) {
        const total = Math.max(0, Math.round(vm.finalScore || 0));
        const best = Math.max(0, Math.round(vm.bestScore || 0));
        const cruise = Math.max(0, Math.round(vm.cruiseScore || 0));
        const dodge = Math.max(0, Math.round(vm.dodgeScore || 0));
        const nearMiss = Math.max(0, Math.round(vm.nearMissScore || 0));
        const sum = Math.max(1, cruise + dodge + nearMiss);
        if (settleNewBest) settleNewBest.hidden = !vm.isNewBest;
        if (settleScoreEl) settleScoreEl.textContent = total.toLocaleString('en-US');
        if (settleBestEl) settleBestEl.textContent = best.toLocaleString('en-US');
        if (settleCruiseEl) settleCruiseEl.textContent = cruise.toLocaleString('en-US');
        if (settleDodgeEl) settleDodgeEl.textContent = dodge.toLocaleString('en-US');
        if (settleNearMissEl) settleNearMissEl.textContent = nearMiss.toLocaleString('en-US');
        if (settleCruiseBar) settleCruiseBar.style.transform = `scaleX(${total > 0 ? cruise / sum : 0})`;
        if (settleDodgeBar) settleDodgeBar.style.transform = `scaleX(${total > 0 ? dodge / sum : 0})`;
        if (settleNearMissBar) settleNearMissBar.style.transform = `scaleX(${total > 0 ? nearMiss / sum : 0})`;
        if (settleDistanceEl) settleDistanceEl.textContent = (vm.distanceS / 1000).toFixed(2);
        if (settlePeakSpeedEl) settlePeakSpeedEl.textContent = String(Math.round(vm.peakSpeed || 0));
        if (settleExtremeEl) settleExtremeEl.textContent = String(vm.extremeDodgeCount || 0);
        if (settleBestComboEl) settleBestComboEl.textContent = `×${vm.bestCombo || 0}`;
      }
    }

    if (distanceEl) distanceEl.textContent = (vm.distanceS / 1000).toFixed(2);
    if (sectionEl) sectionEl.textContent = vm.sectionLabel;

    const currentLane = Math.round(vm.lane);
    if (lanesRoot) lanesRoot.setAttribute('aria-label', `第 ${currentLane + 1} 车道，共 ${LANE_COUNT} 条`);
    for (let i = 0; i < laneLights.length; i++) {
      laneLights[i].classList.toggle('current', i === currentLane);
      laneLights[i].classList.toggle('target', i === vm.targetLane);
    }

    if (touchLeftBtn) touchLeftBtn.classList.toggle('at-edge', vm.targetLane <= 0);
    if (touchRightBtn) touchRightBtn.classList.toggle('at-edge', vm.targetLane >= LANE_COUNT - 1);

    if (fpsEl) fpsEl.textContent = String(Math.round(vm.fps));
    if (simStatusEl) {
      simStatusEl.textContent = vm.paused
        ? '暂停'
        : isChallengeGameOver
          ? '已结算'
          : isCrashing
            ? '恢复中'
            : vm.invulnerability > 0
              ? '保护中'
              : '巡航';
    }
    if (shotNumberEl) shotNumberEl.textContent = `0${vm.cameraPreset + 1}`;
    if (cameraLabelEl) cameraLabelEl.textContent = vm.cameraLabel;
  }

  function dispose() {
    setPauseMenuOpen(false);
    if (settlementOverlay) settlementOverlay.hidden = true;
    clearInputs();
    abort.abort();
  }

  return {
    sync,
    getInputs,
    clearInputs,
    setPauseMenuOpen,
    isPauseMenuOpen: () => pauseModal.open,
    setDrawerOpen,
    isDrawerOpen,
    isFullscreen,
    toggleFullscreen,
    dispose
  };
}
