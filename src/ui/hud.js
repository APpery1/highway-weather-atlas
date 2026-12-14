import { weatherKeys, weatherPresets } from '../config/weather.js';
import { BIKE_LIVERIES, HELMET_SKINS, LAOSJI } from '../config/customization.js';
import { LAOSJI_TARGET } from '../config/achievements.js';
import { createKeybinds, formatKeyCode } from '../config/keybinds.js';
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
  const rewardToast = $('rewardToast');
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
  const garageModal = $('garageModal');
  const keybindModal = $('keybindModal');
  const keybindStatus = $('keybindStatus');
  const keybindHelp = keybindStatus.textContent;
  const keybindButtons = new Map();
  const keys = createKeybinds();
  const compactHUD = window.matchMedia('(hover: none) and (pointer: coarse), (max-width: 900px), (max-height: 520px)');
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
  let fullscreenActive = isFullscreen();
  let renderedFullscreen = null;
  let recording = null, overloadHint = '', crashHint = '';
  // Keyboard codes (strings) and captured pointers (numbers) have disjoint identities.
  const heldSteers = new Map();
  const throttleSources = new Set(), brakeSources = new Set();
  const inputSnapshot = { throttle: false, brake: false, steerHold: 0 };

  function gesture() {
    actions.onUserGesture?.();
  }

  function syncFullscreenUI(active = isFullscreen()) {
    fullscreenActive = active;
    if (renderedFullscreen === active) return;
    renderedFullscreen = active;
    if (fullscreenBtn) {
      fullscreenBtn.setAttribute('aria-pressed', String(active));
      fullscreenBtn.dataset.title = active ? '退出全屏' : '切换全屏';
      fullscreenBtn.title = fullscreenBtn.dataset.title + ' [' + keys.labelFor('fullscreen') + ']';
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

  function pressSteer(id, dir) {
    if (heldSteers.has(id)) return;
    heldSteers.set(id, dir);
    inputSnapshot.steerHold = dir;
    actions.steer(dir);
  }

  function releaseSteer(id) {
    if (!heldSteers.delete(id)) return;
    // Map retains press order, including both aliases and multiple fingers on one side.
    let dir = 0;
    for (const held of heldSteers.values()) dir = held;
    if (dir !== inputSnapshot.steerHold) actions.resetSteerHold();
    inputSnapshot.steerHold = dir;
  }

  function clearSteering() {
    heldSteers.clear();
    inputSnapshot.steerHold = 0;
    actions.resetSteerHold();
    clearLeft();
    clearRight();
  }

  function clearInputs() {
    dragPointerId = null;
    clearSteering();
    throttleSources.clear();
    brakeSources.clear();
    inputSnapshot.throttle = inputSnapshot.brake = false;
    clearBrake();
    clearThrottle();
    clearOverload();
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
      setGarageModalOpen(false);
      if (pauseModal.open) actions.setPauseMenuOpen(false);
      clearInputs();
      guideModal.showModal();
      guideModal.scrollTop = 0;
    } else guideModal.close();
  }

  function setPauseMenuOpen(open) {
    if (!open) {
      setGarageModalOpen(false);
      setKeybindModalOpen(false);
    }
    if (open === pauseModal.open) return;
    if (open) {
      if (garageModal.open) setGarageModalOpen(false);
      clearInputs();
      $('pauseTitle').textContent = titleOpen ? '系统设置' : '暂停 · 系统设置';
      $('resumeLabel').textContent = titleOpen ? '返回标题' : '继续游戏';
      pauseRestart.hidden = titleOpen;
      pauseRestart.disabled = titleOpen;
      pauseModal.showModal();
      pauseModal.scrollTop = 0;
    } else pauseModal.close();
  }

  // Format shortcuts only at startup and on edits, never in the driving loop.
  function syncKeyHints() {
    for (const cap of document.querySelectorAll('[data-keys]')) {
      const names = cap.dataset.keys.split(' ');
      const labels = names.map(keys.labelFor);
      let hint = labels.join('/');
      if (cap.hasAttribute('data-alts')) {
        const alts = names.map(name => formatKeyCode(keys.secondaryFor(name)));
        if (alts.every(Boolean)) hint += ' 或 ' + alts.join('/');
        else hint = labels.map((label, i) => alts[i] ? label + '（或 ' + alts[i] + '）' : label).join('/');
      }
      cap.textContent = hint;
      cap.hidden = !hint;
      const button = cap.parentElement;
      if (button.dataset.title) button.title = button.dataset.title + (hint ? ' [' + hint + ']' : '');
    }
    speedInput.title = '巡航车速 [' + keys.labelFor('throttle') + ' / ' + keys.labelFor('brake') + ']';
    overloadHint = '[' + keys.labelFor('overload') + '] 超载';
    crashHint = '碰撞 · 挑战结束 · 按 ' + keys.labelFor('restart') + ' 重开';
  }

  function showRecording(action = null, message = keybindHelp) {
    recording = action;
    keybindStatus.textContent = message;
    keybindStatus.classList.toggle('recording', !!action);
    for (const [name, button] of keybindButtons) {
      const listening = name === action;
      button.setAttribute('aria-pressed', String(listening));
      button.lastElementChild.textContent = listening ? '按键中...' : keys.labelFor(name);
    }
  }

  function bindingChanged(message) {
    clearInputs();
    showRecording(null, message);
    syncKeyHints();
    actions.onKeybindChange();
  }

  function setKeybind(action, code) {
    const result = keys.setKeybind(action, code);
    if (result.ok) {
      const other = keybindButtons.get(result.swappedAction);
      bindingChanged(other ? '已与「' + other.firstElementChild.textContent + '」互换键位'
        : '「' + keybindButtons.get(action).firstElementChild.textContent + '」已绑定 ' + keys.labelFor(action));
    } else if (keybindModal.open) keybindStatus.textContent = result.message;
    return result;
  }

  function resetKeybinds() {
    keys.resetKeybinds();
    bindingChanged('已恢复默认按键');
  }

  function setKeybindModalOpen(open) {
    if (open === keybindModal.open) return;
    showRecording();
    if (open) {
      setGarageModalOpen(false);
      // Keep the parent dialog and its pause state intact; closing restores focus to settings.
      if (!pauseModal.open) actions.setPauseMenuOpen(true);
      clearInputs();
      keybindModal.showModal();
      keybindModal.scrollTop = 0;
    } else keybindModal.close();
  }

  function cancelKeybind() {
    if (recording) showRecording();
    else setKeybindModalOpen(false);
  }

  for (const button of keybindModal.querySelectorAll('[data-keybind]')) {
    const action = button.dataset.keybind;
    keybindButtons.set(action, button);
    on(button, 'click', () => {
      if (recording === action) showRecording();
      else showRecording(action, '正在录键：请为「' + button.firstElementChild.textContent + '」按下新按键（ESC 取消）');
    });
  }
  on($('openKeybinds'), 'click', () => setKeybindModalOpen(true));
  on($('closeKeybinds'), 'click', () => setKeybindModalOpen(false));
  on($('finishKeybinds'), 'click', () => setKeybindModalOpen(false));
  on($('resetKeybinds'), 'click', resetKeybinds);
  on(keybindModal, 'cancel', e => { e.preventDefault(); cancelKeybind(); });
  syncKeyHints();
  showRecording();

  function makeCards(list, presets, type, select) {
    return presets.map(preset => {
      const card = document.createElement('button');
      card.type = 'button';
      card.dataset[type] = preset.id;
      const swatch = document.createElement('span');
      swatch.className = 'paint-swatch';
      swatch.setAttribute('aria-hidden', 'true');
      preset.swatches.forEach((color, i) => swatch.style.setProperty('--paint' + i, color));
      const tag = document.createElement('small');
      tag.textContent = preset.tag;
      card.append(swatch, preset.name, tag);
      on(card, 'click', () => select(preset.id));
      list.append(card);
      return card;
    });
  }
  const liveryCards = makeCards($('liveryList'), BIKE_LIVERIES, 'livery', actions.setLivery);
  const helmetCards = makeCards($('helmetList'), HELMET_SKINS, 'helmet', actions.setHelmetSkin);
  const outfitButton = $('toggleOutfit');
  on(outfitButton, 'click', () => actions.setOutfit(outfitButton.getAttribute('aria-pressed') === 'true' ? 'classic' : LAOSJI.id));
  function syncGarage(paint, helmet, equipped, best) {
    const locked = best < LAOSJI_TARGET;
    document.body.classList.toggle('graffiti', equipped);
    $('rewardState').textContent = locked ? '成就限定 · 街头套装' : equipped ? '街头套装 · 已装备' : '成就达成 · 街头套装';
    $('rewardScore').textContent = `${best.toLocaleString('en-US')} / ${LAOSJI_TARGET.toLocaleString('en-US')}`;
    $('rewardFill').style.width = `${Math.min(1, best / LAOSJI_TARGET) * 100}%`;
    outfitButton.disabled = locked;
    outfitButton.setAttribute('aria-pressed', String(equipped));
    outfitButton.textContent = locked ? '未解锁' : equipped ? '卸下套装' : '装备套装';
    for (const card of liveryCards) card.setAttribute('aria-pressed', String(!equipped && card.dataset.livery === paint.id));
    for (const card of helmetCards) card.setAttribute('aria-pressed', String(!equipped && card.dataset.helmet === helmet.id));
    $('garageSummary').textContent = equipped ? '劳斯鸡 · 街头套装' : paint.name + ' · ' + helmet.name;
    $('riderCaption').textContent = equipped ? '劳斯鸡 · 街头套装' : '鹈鹕骑手 ' + paint.name;
  }

  function setGarageModalOpen(open) {
    if (open === garageModal.open) return;
    if (open) {
      setGuideOpen(false);
      setKeybindModalOpen(false);
      if (!titleOpen && !pauseModal.open) actions.setPauseMenuOpen(true);
      clearInputs();
      $('closeGarage').firstElementChild.textContent = pauseModal.open ? '返回设置' : '返回标题';
      garageModal.showModal();
      garageModal.scrollTop = 0;
    } else garageModal.close();
    document.body.classList.toggle('garage-open', open);
    actions.onGarageChange(open);
  }
  on($('openGarage'), 'click', () => setGarageModalOpen(true));
  on($('openTitleGarage'), 'click', () => setGarageModalOpen(true));
  on($('closeGarage'), 'click', () => setGarageModalOpen(false));
  on($('finishGarage'), 'click', () => setGarageModalOpen(false));
  on($('resetGarage'), 'click', actions.resetGarage);
  on(garageModal, 'cancel', e => { e.preventDefault(); setGarageModalOpen(false); });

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

  function pressControl(action, id) {
    if (isCrashing || isChallengeGameOver || isSettlementOpen) return;
    switch (action) {
      case 'left': pressSteer(id, -1); break;
      case 'right': pressSteer(id, 1); break;
      case 'throttle': throttleSources.add(id); break;
      case 'brake': brakeSources.add(id); break;
      case 'overload': actions.triggerOverload(); break;
    }
  }

  function releaseControl(id) {
    throttleSources.delete(id);
    brakeSources.delete(id);
    releaseSteer(id);
  }

  // Capture each finger independently, even when a second finger presses the same button.
  function bindTouch(el, action) {
    const pointers = new Set();
    const release = e => {
      if (!pointers.delete(e.pointerId)) return;
      releaseControl(e.pointerId);
      if (!pointers.size) el.classList.remove('active');
    };
    on(el, 'pointerdown', e => {
      e.preventDefault();
      e.stopPropagation();
      if (titleOpen || guideModal.open || pauseModal.open || isCrashing || isChallengeGameOver) return;
      gesture();
      if (drawerOpen) setDrawerOpen(false);
      try { el.setPointerCapture(e.pointerId); } catch {}
      pointers.add(e.pointerId);
      el.classList.add('active');
      pressControl(action, e.pointerId);
    });
    on(el, 'pointerup', release);
    on(el, 'pointercancel', release);
    on(el, 'lostpointercapture', release);
    return () => {
      pointers.clear();
      el.classList.remove('active');
    };
  }

  const clearLeft = bindTouch(touchLeftBtn, 'left');
  const clearRight = bindTouch(touchRightBtn, 'right');
  const clearBrake = bindTouch(touchBrakeBtn, 'brake');
  const clearThrottle = bindTouch(touchThrottleBtn, 'throttle');
  const clearOverload = bindTouch(touchOverload, 'overload');
  on(touchOverload, 'click', e => {
    if (e.detail === 0) actions.triggerOverload(); // Keyboard / assistive activation, not the pointer click.
  });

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

  on(window, 'keydown', e => {
    const escape = e.key === 'Escape' || e.code === 'Escape';
    const modified = e.ctrlKey || e.metaKey || e.altKey;
    if (garageModal.open) {
      if (escape) {
        e.preventDefault();
        if (!e.repeat) setGarageModalOpen(false);
      }
      return;
    }
    // Capture before modifier checks or native dialog shortcuts, including Space and Enter.
    if (keybindModal.open) {
      if (recording || escape) {
        e.preventDefault();
        if (e.repeat) return;
        if (escape) cancelKeybind();
        else if (modified) keybindStatus.textContent = '系统键和组合键不可绑定，请按单个按键';
        else setKeybind(recording, e.code);
      }
      return;
    }
    if (modified) return;
    if (escape) {
      e.preventDefault();
      if (e.repeat) return;
      if (guideModal.open) setGuideOpen(false);
      else if (pauseModal.open || !titleOpen) toggleMenu();
      return;
    }
    if (guideModal.open) return;
    const action = keys.actionFor(e.code);
    const weather = /^Digit[1-6]$/.test(e.code);
    if (titleOpen || pauseModal.open) {
      // Keep native keyboard activation for buttons and the 2D link.
      if (e.code === 'Space' && document.activeElement?.matches('button')) return;
      if (!pauseModal.open && e.key === 'Enter' && !e.repeat && !document.activeElement?.matches('button, a')) {
        e.preventDefault();
        actions.startGame(e.isTrusted);
      } else if (action || weather || e.code === 'Space') e.preventDefault();
      return;
    }
    if (action || weather || e.code === 'Space') e.preventDefault();
    if (e.repeat || (!action && !weather)) return;
    if ((isChallengeGameOver || isSettlementOpen) && action !== 'restart') return;
    gesture();
    if (weather) {
      actions.setWeather(weatherKeys[Number(e.code.at(-1)) - 1]);
      return;
    }
    switch (action) {
      case 'camera': actions.cycleCamera(); break;
      case 'lightning': actions.triggerLightning(); break;
      case 'fullscreen': toggleFullscreen(); break;
      case 'mode': actions.toggleMode(); break;
      case 'restart': actions.resetRun(); break;
      case 'mute': actions.toggleMute(); break;
      case 'radio': actions.toggleRadio(); break;
      case 'pause': actions.togglePause(); break;
      default: pressControl(action, e.code);
    }
  });
  on(window, 'keyup', e => releaseControl(e.code));
  on(window, 'blur', () => {
    clearInputs();
    actions.onBlur?.();
  });
  on(document, 'visibilitychange', clearInputs);

  function getInputs() {
    inputSnapshot.throttle = throttleSources.size > 0;
    inputSnapshot.brake = brakeSources.size > 0;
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
      settlementOverlay.hidden = eventBar.hidden = rewardToast.hidden = overloadBanner.hidden = true;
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
      odHint.textContent = ready ? (compactHUD.matches ? '超载就绪' : overloadHint) : 'OD';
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
      rewardToast.hidden = !vm.rewardActive || settleOpen || isCrashing;
      const showEvent = vm.eventActive && !settleOpen && rewardToast.hidden;
      eventBar.hidden = !showEvent;
      eventBar.classList.toggle('crash', isCrashing);
      eventBar.classList.toggle('challenge', isChallenge);
      eventBar.classList.toggle('extreme', !isCrashing && showEvent && vm.eventGrade === 'extreme');
      if (showEvent) {
        eventBar.textContent = isCrashing
          ? (isChallengeGameOver
            ? crashHint
            : `碰撞 · ${vm.crashRemaining.toFixed(1)} s 后恢复`)
          : vm.eventText;
      }
    }

    if (settlementOverlay) {
      settlementOverlay.hidden = !settleOpen;
      if (settleOpen) {
        $('settleReward').hidden = !vm.earnedThisRun;
        $('settleRestart').hidden = vm.earnedThisRun;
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
    clearSteering,
    getKeybinds: keys.getKeybinds,
    setKeybind,
    resetKeybinds,
    syncGarage,
    setGarageModalOpen,
    setKeybindModalOpen,
    isKeybindModalOpen: () => keybindModal.open,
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
