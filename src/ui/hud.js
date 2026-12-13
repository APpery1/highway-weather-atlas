import { weatherKeys, weatherPresets } from '../config/weather.js';
import { LANE_COUNT } from '../world/trackMath.js';

const SWATCHES = ['#a993fc', '#00e5a0', '#5471cd', '#ffd426', '#b6ecff', '#bbaba2'];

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
  const odHint = $('odHint'), touchOverload = $('touchOverload');
  const overloadBanner = $('overloadBanner'), overloadLabel = $('overloadLabel');
  const overloadChain = $('overloadChain'), overloadTime = $('overloadTime');
  const overloadFuse = $('overloadFuse'), overloadBonus = $('overloadBonus');
  const fpsEl = $('fps');
  const simStatusEl = $('simStatus');
  const shotNumberEl = $('shotNumber');
  const cameraLabelEl = $('cameraLabel');
  const pauseModal = $('pauseModal');
  const startScreen = $('startScreen');
  const guideModal = $('guideModal');
  const modeOptions = document.querySelectorAll('[data-mode]');
  const cameraOptions = pauseModal.querySelectorAll('[data-camera]');
  const pauseMute = $('pauseMute');
  const pauseRadio = $('pauseRadio');
  const pauseFullscreen = $('pauseFullscreen');
  const pauseRestart = $('pauseRestart');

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
  const touchPortrait = window.matchMedia('(hover: none) and (pointer: coarse) and (orientation: portrait)');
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

  let titleOpen = true;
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

  on(touchPortrait, 'change', actions.onRotateChange);
  on(rotateEnterLandscapeBtn, 'click', () => {
    gesture();
    enterLandscapeFullscreen();
  });
  on(rotateDismissBtn, 'click', () => {
    gesture();
    document.body.classList.add('portrait-dismissed');
    actions.onRotateChange();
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

  function setTitleOpen(open, instant) {
    titleOpen = open;
    document.body.classList.toggle('title-active', open);
    document.body.classList.toggle('launching', !open && !instant);
    startScreen.inert = !open;
    startScreen.hidden = !open && instant;
    startScreen.classList.toggle('leaving', !open && !instant);
    if (open) startScreen.scrollTop = 0;
  }

  function setGuideOpen(open) {
    if (open === guideModal.open) return;
    if (open) {
      if (pauseModal.open) actions.setPauseMenuOpen(false);
      guideModal.showModal();
      guideModal.scrollTop = 0;
    } else guideModal.close();
  }

  function setPauseMenuOpen(open) {
    if (open === pauseModal.open) return;
    if (open) {
      $('pauseTitle').textContent = titleOpen ? '系统设置' : '暂停 · 系统设置';
      $('resumeLabel').textContent = titleOpen ? '返回标题' : '继续游戏';
      pauseRestart.hidden = titleOpen;
      pauseRestart.disabled = titleOpen;
      pauseModal.showModal();
      pauseModal.scrollTop = 0;
    } else pauseModal.close();
  }

  function toggleMenu() {
    gesture();
    actions.setPauseMenuOpen(!pauseModal.open);
  }

  setTitleOpen(true, true);
  on($('startGame'), 'click', e => actions.startGame(e.isTrusted));
  on($('openSettings'), 'click', toggleMenu);
  on($('openGuide'), 'click', () => setGuideOpen(true));
  on($('closeGuide'), 'click', () => setGuideOpen(false));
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
  on(pauseRestart, 'click', () => {
    if (titleOpen) return;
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

  // One activation per press; capture independently of held pedals.
  function bindPress(el, activate) {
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
      activate();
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

  bindPress(touchLeftBtn, () => actions.steer(-1));
  bindPress(touchRightBtn, () => actions.steer(1));
  bindPress(touchOverload, actions.triggerOverload);
  on(touchOverload, 'click', e => {
    if (e.detail === 0) actions.triggerOverload(); // Keyboard / assistive activation, not the pointer click.
  });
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
      if (e.repeat) return;
      if (guideModal.open) setGuideOpen(false);
      else if (pauseModal.open || !titleOpen) toggleMenu();
      return;
    }
    if (guideModal.open) return;
    if (e.code === 'Space' && (titleOpen || pauseModal.open)) {
      if (!document.activeElement?.matches('button')) e.preventDefault();
      return;
    }
    if (titleOpen) {
      // Enter activates a focused control natively, including the 2D link.
      if (!pauseModal.open && e.key === 'Enter' && !e.repeat && !document.activeElement?.matches('button, a')) {
        e.preventDefault();
        actions.startGame(e.isTrusted);
      } else if (/^(Key[WASDVLMRNBF]|Digit[1-6]|Arrow\w+)$/.test(e.code)) e.preventDefault();
      return;
    }
    if (pauseModal.open) {
      if (/^(Key[WASD]|Arrow\w+)$/.test(e.code)) e.preventDefault();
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
    else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') actions.triggerOverload();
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

    if (titleOpen) {
      settlementOverlay.hidden = eventBar.hidden = overloadBanner.hidden = true;
      touchOverload.disabled = true;
      return;
    }

    const roundedSpeed = Math.round(vm.speed);
    const active = vm.overloadTimer > 0;
    const inferno = active && !!vm.overloadExtreme;
    const thrusting = active && !inferno;
    const ready = vm.overdriveStacks > 0 && !isCrashing && !over;
    const od = vm.speed > 220 && !inferno;
    const maxSpeed = Math.max(vm.currentMaxSpeed, Math.ceil(vm.speed));
    instruments.classList.toggle('burning', inferno);
    instruments.classList.toggle('thrusting', thrusting);
    instruments.classList.toggle('charged', ready);
    instruments.classList.toggle('four-digit', roundedSpeed >= 1000);
    touchOverload.disabled = !ready || vm.paused;
    touchOverload.classList.toggle('burning', inferno);
    touchOverload.classList.toggle('thrusting', thrusting);
    overloadBanner.hidden = !active;
    if (active) {
      const seconds = (Math.ceil(vm.overloadTimer * 10 - 1e-8) / 10).toFixed(1) + 's';
      const fuse = `scaleX(${Math.min(1, Math.max(0, vm.overloadTimer / (vm.overloadDuration || 2)))})`;
      overloadBanner.classList.toggle('extreme', inferno);
      overloadBanner.classList.toggle('thrusting', thrusting);
      overloadBanner.classList.toggle('venting', vm.overloadBraking);
      overloadLabel.textContent = inferno ? '极限超载' : vm.overloadBraking ? '超载急刹' : '超载推进';
      overloadChain.textContent = `CHAIN ×${vm.overloadChain}`;
      overloadTime.textContent = seconds;
      overloadBonus.hidden = vm.scoreMultiplier !== 2;
      overloadFuse.style.transform = fuse;
      instruments.style.setProperty('--fuse', fuse);
      odHint.textContent = 'OL ' + seconds;
    } else {
      odHint.textContent = ready ? (isTouchDevice() || window.innerWidth <= 900 ? '超载就绪' : '[SHIFT] 超载') : 'OD';
    }
    instruments.classList.toggle('cap-armed', vm.isAtCurrentCap);
    raceStats.hidden = !isChallenge;
    overdriveEl.textContent = `×${vm.overdriveStacks}/13 · ${vm.currentMaxSpeed}`;
    if (isChallenge) {
      scoreEl.textContent = String(vm.score);
      bestEl.textContent = String(vm.bestScore);
    }
    if (speedInput) {
      speedInput.disabled = isCrashing || isChallengeGameOver;
      speedInput.max = String(maxSpeed);
      speedInput.value = String(roundedSpeed);
      speedInput.style.setProperty('--fill', `${100 * roundedSpeed / maxSpeed}%`);
    }
    if (speedValue) {
      speedValue.textContent = String(roundedSpeed).padStart(3, '0');
      speedValue.classList.toggle('fast', vm.speed > 160 && !od);
      speedValue.classList.toggle('overdrive', od);
    }
    if (gearBadge) {
      gearBadge.textContent = active ? 'OL' : od ? 'OD' : `G${vm.gear || 1}`;
      gearBadge.classList.toggle('fast', vm.speed > 160 && !od && !active);
      gearBadge.classList.toggle('overdrive', od && !active);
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
    setGuideOpen(false);
    setPauseMenuOpen(false);
    if (settlementOverlay) settlementOverlay.hidden = true;
    clearInputs();
    abort.abort();
  }

  return {
    sync,
    getInputs,
    clearInputs,
    setTitleOpen,
    setGuideOpen,
    isGuideOpen: () => guideModal.open,
    setPauseMenuOpen,
    isPauseMenuOpen: () => pauseModal.open,
    setDrawerOpen,
    isDrawerOpen,
    shouldPromptRotation: () => touchPortrait.matches && !document.body.classList.contains('portrait-dismissed'),
    isFullscreen,
    toggleFullscreen,
    dispose
  };
}
