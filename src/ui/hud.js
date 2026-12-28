import { createContainer } from '../platform/container.js';
import { weatherKeys, weatherPresets } from '../config/weather.js';
import { BIKE_LIVERIES, HELMET_SKINS, LAOSJI, BIKE_TUNINGS, FLAME_THEMES } from '../config/customization.js';
import { LAOSJI_TARGET } from '../config/achievements.js';
import { ACHIEVEMENTS, PLATE_UNLOCK_BADGES } from '../config/badges.js';
import { createKeybinds, formatKeyCode } from '../config/keybinds.js';
import { LANE_COUNT } from '../world/trackMath.js';
import { BOT_NAMES, MULTI_MAX_PLAYERS } from '../gameplay/multiplayerExpress.js';
import { SAFE_RIDER_CALLSIGNS } from '../platform/inputSafety.js';
import { createSwipeSteer } from './swipeSteer.js';

const SWATCHES = ['#a993fc', '#ff7034', '#5471cd', '#ffd426', '#b6ecff', '#e8cf9b'];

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
  return !!(root && (root.requestFullscreen ? document.fullscreenEnabled !== false
    : root.webkitRequestFullscreen && document.webkitFullscreenEnabled !== false));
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

function radioTime(seconds) {
  return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

function bindRadio({ radio, unlockRadio }, $, on) {
  const modal = $('radioModal'), list = $('radioPlaylist'), files = $('radioFiles');
  const volume = $('radioVolume'), loop = $('radioLoop'), progress = $('radioProgress');
  const time = $('radioTime'), feedback = $('radioStatus');
  const playButtons = document.querySelectorAll('[data-radio-control="play"]');
  const audio = radio.audio;
  let muted = false, status = '', spinning = false, lastSecond = -1, duration = -1;

  function showStatus() {
    feedback.textContent = [muted ? '全局已静音' : '', status].filter(Boolean).join(' · ') || '就绪 · FM 97.4';
  }

  function libraryRow(track, index) {
    const row = document.createElement('li');
    row.dataset.id = track.id;
    const play = document.createElement('button');
    play.type = 'button';
    play.dataset.index = index;
    play.title = track.title;
    const label = document.createElement('span');
    label.textContent = track.title;
    play.append(label);
    row.append(play);
    if (track.custom) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.dataset.remove = index;
      remove.textContent = '删除';
      remove.setAttribute('aria-label', '删除 ' + track.title);
      row.append(remove);
    }
    return row;
  }

  function render() {
    const state = radio.getState();
    for (const id of ['radioMiniTitle', 'radioTrackTitle']) {
      $(id).textContent = $(id).title = state.title;
    }
    $('radioSource').textContent = state.source;
    for (const button of playButtons) {
      const label = state.enabled ? '暂停' : '播放';
      button.textContent = (state.enabled ? '⏸' : '▶') + (modal.contains(button) ? ' ' + label : '');
      button.setAttribute('aria-label', label);
    }
    loop.textContent = state.loopMode === 'single' ? '单曲循环' : '列表循环';
    loop.setAttribute('aria-label', '切换循环模式：' + loop.textContent);
    volume.value = Math.round(state.volume * 100);
    $('radioVolumeValue').value = volume.value + '%';
    $('radioTrackCount').textContent = String(state.trackCount).padStart(2, '0');
    // Preserve focus and scroll when playback/volume changes or more files arrive.
    state.tracks.forEach((track, i) => {
      let row = list.children[i];
      if (row?.dataset.id !== track.id) {
        const next = libraryRow(track, i);
        if (row) row.replaceWith(next);
        else list.append(next);
        row = next;
      }
      row.firstElementChild.setAttribute('aria-current', String(i === state.index));
    });
    while (list.children.length > state.trackCount) list.lastElementChild.remove();
    status = state.status;
    showStatus();
  }
  const unsubscribe = radio.subscribe(render);
  render();

  for (const button of document.querySelectorAll('[data-radio-control]')) {
    on(button, 'click', () => {
      unlockRadio();
      const command = button.dataset.radioControl;
      if (command === 'play') radio.setEnabled(!radio.enabled);
      else if (command === 'prev') radio.prev();
      else radio.next();
    });
  }
  on(list, 'click', e => {
    const button = e.target.closest('button');
    if (!button) return;
    unlockRadio();
    if (button.dataset.remove !== undefined) {
      const i = Number(button.dataset.remove);
      radio.remove(i);
      list.children[Math.min(i, list.children.length - 1)].firstElementChild.focus();
    } else radio.select(Number(button.dataset.index));
  });
  on(loop, 'click', () => radio.setLoopMode(radio.loopMode === 'list' ? 'single' : 'list'));
  on(volume, 'input', () => radio.setVolume(volume.valueAsNumber / 100));
  on(progress, 'input', () => radio.seek(progress.valueAsNumber));
  on($('importRadioFiles'), 'click', () => { unlockRadio(); files.click(); });
  on(files, 'change', () => {
    if (files.files.length) radio.importFiles(files.files);
    files.value = '';
  });
  on(modal, 'dragover', e => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    modal.classList.add('dragging');
  });
  on(modal, 'dragleave', e => {
    if (!modal.contains(e.relatedTarget)) modal.classList.remove('dragging');
  });
  on(modal, 'drop', e => {
    e.preventDefault();
    modal.classList.remove('dragging');
    unlockRadio();
    radio.importFiles(e.dataTransfer.files);
  });

  // Partition all 32 FFT bins once, with narrower bands for bass and midrange.
  const scales = Array.from({ length: 65 }, (_, i) => `scaleY(${i / 64})`);
  const bars = [];
  for (const meter of document.querySelectorAll('.radio-spectrum')) {
    const count = Number(meter.dataset.spectrum);
    let from = 0;
    for (let i = 1; i <= count; i++) {
      const el = document.createElement('i');
      const to = Math.round(i + (32 - count) * (i / count) ** 2);
      meter.append(el);
      bars.push({ el, from, to, level: -1 });
      from = to;
    }
  }
  function tick(bins, silent) {
    for (let i = 0; i < bars.length; i++) {
      const bar = bars[i];
      let peak = 0;
      for (let j = bar.from; j < bar.to; j++) peak = Math.max(peak, bins[j]);
      const level = Math.round(peak / 4);
      if (bar.level === level) continue;
      bar.level = level;
      bar.el.style.transform = scales[level];
    }
    if (!modal.open) return;
    if (muted !== silent) { muted = silent; showStatus(); }
    const active = !audio.paused && !silent && radio.volume > 0;
    if (spinning !== active) {
      spinning = active;
      modal.classList.toggle('playing', active);
    }
    const end = Number.isFinite(audio.duration) ? audio.duration : 0;
    const position = audio.currentTime || 0;
    if (duration !== end || lastSecond !== Math.floor(position)) {
      duration = end;
      lastSecond = Math.floor(position);
      progress.disabled = !end;
      progress.max = end;
      time.textContent = radioTime(position) + ' / ' + radioTime(end);
      progress.setAttribute('aria-valuetext', time.textContent);
    }
    if (Math.abs(progress.valueAsNumber - position) >= .09) progress.valueAsNumber = position;
  }
  return { tick, unsubscribe };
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
  const weatherToggleBtn = $('weatherToggle');
  const weatherToggleDot = $('weatherToggleDot');
  const weatherToggleLabel = $('weatherToggleLabel');
  const weatherLockBanner = $('weatherLockBanner');
  const pauseWeatherLock = $('pauseWeatherLock');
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
  const draftMeter = $('draftMeter'), draftLabel = $('draftLabel'), draftFill = $('draftFill');
  const raceStats = $('raceStats');
  const scoreEl = $('score');
  const bestEl = $('bestScore');
  const expressHud = $('expressHud');
  const expressTimeEl = $('expressTime');
  const expressIntegrityEl = $('expressIntegrity');
  const expressOrderEl = $('expressOrder');
  const expressGateEl = $('expressGate');
  const expressStatsEl = $('expressStats');
  const ghostDeltaEl = $('ghostDelta');
  const overdriveEl = $('overdrive');
  const odHint = $('odHint'), touchOverload = $('touchOverload');
  const overloadBanner = $('overloadBanner'), overloadLabel = $('overloadLabel');
  const beatAlerts = $('beatAlerts'), syncBadge = $('syncBadge'), chorusBadge = $('chorusBadge');
  const windBadge = $('windBadge'), thunderBadge = $('thunderBadge');
  const roadworkBadge=$('roadworkBadge');
  const overloadChain = $('overloadChain'), overloadTime = $('overloadTime');
  // Dock the live banner in place of the duplicate OD row. No per-frame layout reads.
  const alerts = document.querySelector('.race-alerts');
  const sideHUD = window.matchMedia('(orientation: landscape) and (pointer: coarse), (orientation: landscape) and (max-width: 900px), (orientation: landscape) and (max-height: 520px)');
  function dockOverload() {
    if (sideHUD.matches) instruments.append(overloadBanner);
    else alerts.prepend(overloadBanner);
  }
  on(sideHUD, 'change', dockOverload);
  dockOverload();
  const overloadFuse = $('overloadFuse'), overloadBonus = $('overloadBonus');
  const fpsEl = $('fps');
  const simStatusEl = $('simStatus');
  const shotNumberEl = $('shotNumber');
  const cameraLabelEl = $('cameraLabel');
  const safetyScreen = $('safetyScreen');
  const acceptSafety = $('acceptSafety');
  const pauseModal = $('pauseModal');
  const pauseBack = $('pauseBack');
  const resume = $('resume');
  const driveSummary = $('driveSummary');
  const pauseAutoWeather = $('pauseAutoWeather'), pauseWeatherPhysics = $('pauseWeatherPhysics');
  const weatherPhysicsLabel = $('weatherPhysicsLabel');
  const systemSummary = $('systemSummary');
  const pages = {
    home: { panel: $('pauseHome') },
    drive: { panel: $('driveSettings'), entry: $('openDriveSettings'), title: '驾驶与环境' },
    system: { panel: $('systemSettings'), entry: $('openSystemSettings'), title: '系统设置' }
  };
  const startScreen = $('startScreen');
  const guideModal = $('guideModal');
  const guideTabs = guideModal ? guideModal.querySelectorAll('[data-guide-tab]') : [];
  const guideTabPanels = {
    core: $('guideTabCore'),
    modes: $('guideTabModes'),
    world: $('guideTabWorld')
  };
  const garageModal = $('garageModal');
  const keybindModal = $('keybindModal');
  const radioModal = $('radioModal');
  const multiModal = $('multiModal');
  const multiNameInput = $('multiName');
  const multiRandomNameBtn = $('multiRandomName');
  const multiWeatherPick = $('multiWeatherPick');
  const multiNetTabs = multiModal ? multiModal.querySelectorAll('[data-net-tab]') : [];
  const multiPanelP2p = $('multiPanelP2p');
  const multiPanelWs = $('multiPanelWs');
  const multiP2pCodeInput = $('multiP2pCode');
  const multiInviteCard = $('multiInviteCard');
  const multiShareCodeEl = $('multiShareCode');
  const multiCopyLinkBtn = $('multiCopyLink');
  const multiCopyCodeBtn = $('multiCopyCode');
  const multiLeaveRoomBtn = $('multiLeaveRoom');
  const multiServerUrlInput = $('multiServerUrl');
  const multiRoomCodeInput = $('multiRoomCode');
  const multiGridPreview = $('multiGridPreview');
  const multiStatusEl = $('multiStatus');
  const multiStartOnlineBtn = $('multiStartOnline');
  const multiCountdownEl = $('multiCountdown');
  const multiBoardEl = $('multiBoard');
  const multiAliveTagEl = $('multiAliveTag');
  const multiLiveListEl = $('multiLiveList');
  const multiSpectateBar = $('multiSpectateBar');
  const multiSpectateLabel = $('multiSpectateLabel');
  const multiFastSettleBtn = $('multiFastSettle');
  const multiSettlement = $('multiSettlement');
  const multiMyRankBadge = $('multiMyRankBadge');
  const multiMyTipsEl = $('multiMyTips');
  const multiMyDeliveriesEl = $('multiMyDeliveries');
  const multiMyDistanceEl = $('multiMyDistance');
  const multiRankBody = $('multiRankBody');
  const multiRowButtons = multiModal ? multiModal.querySelectorAll('[data-grid-slot]') : [];
  let selectedGridSlot = 5;
  let currentNetTab = 'p2p';
  let currentInviteUrl = '';
  let currentShareCode = '';
  let callsignIndex = 0;
  let verifiedMultiName = SAFE_RIDER_CALLSIGNS[0];
  let plateFeedbackText = '';
  let plateFeedbackError = false;
  let lastMultiLiveKey = '', lastMultiSettleKey = '';
  if (multiNameInput && actions.sdk) {
    multiNameInput.readOnly = true;
    multiNameInput.value = verifiedMultiName;
    multiNameInput.title = 'B 站 Toy 环境下请点右侧骰子切换预设安全代号';
  }
  const radioUI = bindRadio(actions, $, on);
  let radioTrigger;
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
  const pauseQuality = $('pauseQuality');
  const qualityLabel = $('qualityLabel');
  const pauseRestart = $('pauseRestart');
  const openPhotoModeBtn = $('openPhotoMode');
  const photoToolbar = $('photoToolbar');
  const photoComicOverlay = $('photoComicOverlay');
  const photoStampMeta = $('photoStampMeta');
  const photoRollInput = $('photoRoll');
  const photoRollVal = $('photoRollVal');
  const photoFovInput = $('photoFov');
  const photoFovVal = $('photoFovVal');
  const photoFrameToggle = $('photoFrameToggle');
  const photoWeathersRoot = $('photoWeathers');
  const photoCaptureBtn = $('photoCapture');
  const closePhotoModeBtn = $('closePhotoMode');
  const garageTabs = garageModal.querySelectorAll('[data-garage-tab]');
  const garageTabPanels = {
    look: $('garageTabLook'),
    tuning: $('garageTabTuning'),
    badges: $('garageTabBadges')
  };
  const badgeCountTag = $('badgeCountTag');
  const badgeSummaryLine = $('badgeSummaryLine');
  const plateForm = $('plateForm');
  const plateInput = $('plateInput');
  const savePlateBtn = $('savePlate');
  const plateLockHint = $('plateLockHint');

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
  const steerPad = $('touchSteerPad'), swipeDot = $('swipeDot');
  const swipeLeft = $('swipeLeft'), swipeRight = $('swipeRight');
  const touchBrakeBtn = $('touchBrake');
  const touchThrottleBtn = $('touchThrottle');
  const rotateEnterLandscapeBtn = $('rotateEnterLandscape');
  const rotateDismissBtn = $('rotateDismiss');
  const touchPortrait = window.matchMedia('(hover: none) and (pointer: coarse) and (orientation: portrait)');
  const settlementOverlay = $('settlementOverlay');
  const settleEyebrow = $('settleEyebrow');
  const settleTitle = $('settleTitle');
  const settleTotalLabel = $('settleTotalLabel');
  const settleBar1Label = $('settleBar1Label');
  const settleBar2Label = $('settleBar2Label');
  const settleBar3Label = $('settleBar3Label');
  const settleStat1Label = $('settleStat1Label');
  const settleStat2Label = $('settleStat2Label');
  const settleStat3Label = $('settleStat3Label');
  const settleStat4Label = $('settleStat4Label');
  const settleStat1Unit = $('settleStat1Unit');
  const settleStat2Unit = $('settleStat2Unit');
  const settleStat3Unit = $('settleStat3Unit');
  const settleStat4Unit = $('settleStat4Unit');
  const settleExpressHint = $('settleExpressHint');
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
  const settleRetryShadowBtn = $('settleRetryShadow');
  const settleShadowVerdict = $('settleShadowVerdict');
  const settleActionsEl = $('settleActions');
  const settleCasualBtn = $('settleCasual');
  const challengeTopGhostBtn = $('challengeTopGhost');
  const shadowChallengeHint = $('shadowChallengeHint');
  const shadowExtraWrap = $('shadowExtraWrap');
  const shadowExtraList = $('shadowExtraList');
  let topShadowId = '';

  let titleOpen = true;
  let photoModeOpen = false;
  let drawerOpen = false;
  let isCrashing = false;
  let isChallengeGameOver = false;
  let isSettlementOpen = false;
  const runsModal = $('runsModal');
  const container = createContainer(actions.sdk, document.documentElement.style, handleFullscreenChange);
  const fullscreenState = () => container.enabled ? container.active : isFullscreen();
  let fullscreenActive = fullscreenState();
  let renderedFullscreen = null;
  let recording = null, overloadHint = '', crashHint = '';
  // Keyboard codes (strings) and captured pointers (numbers) have disjoint identities.
  const heldSteers = new Map();
  const throttleSources = new Set(), brakeSources = new Set();
  const inputSnapshot = { throttle: false, brake: false, steerHold: 0 };

  function gesture() {
    actions.onUserGesture?.();
  }

  function syncFullscreenUI(active) {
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

  function handleFullscreenChange() {
    const unsupported = !container.enabled && !isFullscreenSupported();
    if (fullscreenBtn) fullscreenBtn.hidden = unsupported;
    if (pauseFullscreen) pauseFullscreen.hidden = unsupported;
    const active = fullscreenState();
    const changed = active !== fullscreenActive;
    syncFullscreenUI(active);
    if (!changed) return;
    if (active && !container.enabled && isTouchDevice()) tryLockLandscape();
    actions.onFullscreenChange?.(active);
  }
  handleFullscreenChange();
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

  function toggleDisplay() {
    return container.enabled ? container.request(!container.active) : toggleFullscreen();
  }

  function enterDrivingMode() {
    if (!isTouchDevice() && !container.enabled) return;
    if (container.enabled) container.request(true);
    else if (!actions.sdk) enterLandscapeFullscreen();
    else container.ready.then(() => {
      if (abort.signal.aborted) return;
      if (container.enabled) container.request(true);
      else enterLandscapeFullscreen();
    });
  }

  on(touchPortrait, 'change', actions.onRotateChange);
  on(rotateEnterLandscapeBtn, 'click', () => {
    gesture();
    enterDrivingMode();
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
  on(settleRetryShadowBtn, 'click', () => {
    gesture();
    actions.retryShadowChallenge?.();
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
    // Map retains press order across key aliases and the steering finger.
    let dir = 0;
    for (const held of heldSteers.values()) dir = held;
    if (dir !== inputSnapshot.steerHold) actions.resetSteerHold();
    inputSnapshot.steerHold = dir;
  }

  function clearSteering() {
    heldSteers.clear();
    inputSnapshot.steerHold = 0;
    actions.resetSteerHold();
    clearSwipe();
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

  // Keep the document modal until the renderer has completed its first frame.
  function readySafety() {
    if (!safetyScreen.open) return;
    acceptSafety.textContent = '我已知晓';
    acceptSafety.disabled = false;
    acceptSafety.focus();
  }

  function dismissSafety() {
    safetyScreen.close();
    document.body.classList.remove('safety-pending');
  }

  function acceptWarning() {
    if (acceptSafety.disabled || !safetyScreen.open) return;
    dismissSafety();
    setTitleOpen(true, true);
    $('startGame').focus({ preventScroll: true });
    actions.onSafetyAccepted?.();
  }
  on(acceptSafety, 'click', acceptWarning);

  // Modal inertness handles real input; also reject redirected events on hidden controls.
  function guardSafety(e) {
    if (safetyScreen.open && (!(e.target instanceof Node) || !safetyScreen.contains(e.target))) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }
  for (const type of ['click', 'pointerdown', 'input']) on(window, type, guardSafety, { capture: true });

  function setTitleOpen(open, instant) {
    // The local programmatic start can leave the title before a user gesture.
    if (!open && safetyScreen.open) dismissSafety();
    titleOpen = open;
    document.body.classList.toggle('title-active', open);
    document.body.classList.toggle('launching', !open && !instant);
    startScreen.inert = !open || safetyScreen.open;
    startScreen.hidden = safetyScreen.open || (!open && instant);
    startScreen.classList.toggle('leaving', !open && !instant);
    if (open) startScreen.scrollTop = 0;
  }

  let guideTrigger = null;
  function setGuideTab(tab) {
    const key = tab in guideTabPanels ? tab : 'core';
    for (const btn of guideTabs) {
      btn.setAttribute('aria-selected', String(btn.dataset.guideTab === key));
    }
    for (const [name, panel] of Object.entries(guideTabPanels)) {
      if (panel) panel.hidden = name !== key;
    }
    if (guideModal) guideModal.scrollTop = 0;
  }
  for (const btn of guideTabs) {
    on(btn, 'click', () => setGuideTab(btn.dataset.guideTab));
  }

  function setGuideOpen(open, trigger = null) {
    if (open === guideModal.open) return;
    if (open) {
      if (safetyScreen.open) return;
      setRadioModalOpen(false);
      setGarageModalOpen(false);
      setKeybindModalOpen(false);
      setMultiModalOpen(false);
      clearInputs();
      guideTrigger = trigger || document.activeElement;
      setGuideTab('core');
      guideModal.showModal();
      guideModal.scrollTop = 0;
    } else {
      guideModal.close();
      guideTrigger?.focus?.({ preventScroll: true });
      guideTrigger = null;
    }
  }

  function showPage(name) {
    const previous = pages[pauseModal.dataset.page];
    const page = pages[name];
    const home = name === 'home';
    pauseModal.dataset.page = name;
    for (const item of Object.values(pages)) item.panel.hidden = item !== page;
    $('pauseTitle').textContent = page.title || (titleOpen ? '游戏设置' : '游戏暂停');
    resume.hidden = !home;
    pauseBack.hidden = home;
    pauseModal.scrollTop = 0;
    if (pauseModal.open) (home ? previous.entry || resume : pauseBack).focus();
  }

  function backFromMenu() {
    if (pauseModal.dataset.page === 'home') actions.setPauseMenuOpen(false);
    else showPage('home');
  }
  on(pages.drive.entry, 'click', () => showPage('drive'));
  on(pages.system.entry, 'click', () => showPage('system'));
  on(pauseBack, 'click', backFromMenu);

  function refreshRuns() {
    const runs = actions.getRuns();
    const shadowRuns = actions.getShadowRuns?.() || [];
    const shadowById = new Map();
    for (let i = 0; i < shadowRuns.length; i++) {
      shadowById.set(shadowRuns[i].id, shadowRuns[i]);
    }

    const topChallengeShadow = shadowRuns.find(r => r.mode === 'challenge') || shadowRuns[0] || null;
    topShadowId = topChallengeShadow ? topChallengeShadow.id : '';
    if (challengeTopGhostBtn) {
      challengeTopGhostBtn.disabled = !topChallengeShadow;
      if (topChallengeShadow) {
        const scoreLabel = topChallengeShadow.mode === 'express'
          ? `急送 ¥${topChallengeShadow.score.toLocaleString('en-US')}`
          : `${topChallengeShadow.score.toLocaleString('en-US')} 分`;
        challengeTopGhostBtn.textContent = `⚡ 挑战当前最高分影子 · ${scoreLabel}`;
        const wLabel = weatherPresets[topChallengeShadow.initialWeather]?.label || '';
        if (shadowChallengeHint) {
          shadowChallengeHint.textContent = `复现同车流种子 + 同气象演变（${wLabel}开局）`;
        }
      } else {
        challengeTopGhostBtn.textContent = '⚡ 挑战当前最高分影子';
        if (shadowChallengeHint) {
          shadowChallengeHint.textContent = '完成一局挑战或急送即可生成可挑战影子（同车流 · 同气象）';
        }
      }
    }

    $('runsEmpty').hidden = runs.length > 0 || shadowRuns.length > 0;
    const date = new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
    });
    const shownShadowIds = new Set();
    const rows = runs.map(({ id, score, at }, i) => {
      const row = document.createElement('li');
      const rank = document.createElement('b');
      const points = document.createElement('strong');
      const time = document.createElement('time');
      rank.textContent = String(i + 1).padStart(2, '0');
      points.textContent = score.toLocaleString('en-US');
      time.dateTime = new Date(at).toISOString();
      time.textContent = date.format(at);
      row.append(rank, points, time);
      if (id && shadowById.has(id)) {
        shownShadowIds.add(id);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'shadow-row-btn';
        btn.dataset.shadowId = id;
        btn.textContent = '挑战此影';
        row.classList.add('has-shadow');
        row.append(btn);
      }
      return row;
    });
    $('runList').replaceChildren(...rows);

    const extraShadows = shadowRuns.filter(r => !shownShadowIds.has(r.id));
    if (shadowExtraWrap && shadowExtraList) {
      shadowExtraWrap.hidden = extraShadows.length === 0;
      const extraRows = extraShadows.map(rec => {
        const row = document.createElement('li');
        row.className = 'has-shadow';
        const tag = document.createElement('b');
        tag.textContent = rec.mode === 'express' ? '急送' : '挑战';
        const pts = document.createElement('strong');
        pts.textContent = rec.mode === 'express'
          ? `¥${rec.score.toLocaleString('en-US')}`
          : rec.score.toLocaleString('en-US');
        const meta = document.createElement('time');
        const wLabel = weatherPresets[rec.initialWeather]?.label || '';
        meta.textContent = `${wLabel} · ${date.format(rec.at)}`;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'shadow-row-btn';
        btn.dataset.shadowId = rec.id;
        btn.textContent = '挑战此影';
        row.append(tag, pts, meta, btn);
        return row;
      });
      shadowExtraList.replaceChildren(...extraRows);
    }
  }
  function closeRunsModal() {
    if (runsModal.open) runsModal.close();
  }
  function openRuns() {
    refreshRuns();
    runsModal.showModal();
    runsModal.scrollTop = 0;
  }
  on(challengeTopGhostBtn, 'click', () => {
    if (!topShadowId) return;
    gesture();
    actions.startShadowChallenge?.(topShadowId);
  });
  for (const listEl of [$('runList'), shadowExtraList]) {
    on(listEl, 'click', e => {
      const btn = e.target.closest('button[data-shadow-id]');
      if (!btn) return;
      gesture();
      actions.startShadowChallenge?.(btn.dataset.shadowId);
    });
  }
  on($('openRuns'), 'click', openRuns);
  on($('settleRuns'), 'click', openRuns);
  on($('closeRuns'), 'click', closeRunsModal);

  function setPauseMenuOpen(open) {
    if (!open) {
      setRadioModalOpen(false);
      if (runsModal.open) runsModal.close();
      setGarageModalOpen(false);
      setKeybindModalOpen(false);
      setMultiModalOpen(false);
      setGuideOpen(false);
    }
    if (open === pauseModal.open) return;
    if (open) {
      if (garageModal.open) setGarageModalOpen(false);
      clearInputs();
      showPage('home');
      $('resumeLabel').textContent = titleOpen ? '返回标题' : '继续游戏';
      pauseRestart.hidden = titleOpen;
      pauseRestart.disabled = titleOpen;
      openPhotoModeBtn.hidden = titleOpen;
      openPhotoModeBtn.disabled = titleOpen;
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
      setRadioModalOpen(false);
      setGarageModalOpen(false);
      // Keep the parent dialog and its pause state intact; closing restores focus to settings.
      if (!pauseModal.open) actions.setPauseMenuOpen(true);
      clearInputs();
      keybindModal.showModal();
      keybindModal.scrollTop = 0;
    } else {
      keybindModal.close();
      if (pauseModal.dataset.page === 'system') $('openKeybinds').focus();
    }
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
  function setGarageTab(name) {
    const active = name in garageTabPanels ? name : 'look';
    for (const tab of garageTabs) {
      tab.setAttribute('aria-selected', String(tab.dataset.garageTab === active));
    }
    for (const [key, panel] of Object.entries(garageTabPanels)) {
      panel.hidden = key !== active;
    }
    garageModal.scrollTop = 0;
    actions.onGarageTabChange?.(active);
  }
  for (const tab of garageTabs) {
    on(tab, 'click', () => setGarageTab(tab.dataset.garageTab));
  }

  const liveryCards = makeCards($('liveryList'), BIKE_LIVERIES, 'livery', actions.setLivery);
  const helmetCards = makeCards($('helmetList'), HELMET_SKINS, 'helmet', actions.setHelmetSkin);
  const tuningCards = BIKE_TUNINGS.map(tuning => {
    const card = document.createElement('button');
    card.type = 'button';
    card.dataset.tuning = tuning.id;
    const title = document.createElement('strong');
    title.textContent = tuning.name;
    const tag = document.createElement('span');
    tag.className = 'tuning-tag';
    tag.textContent = tuning.tag;
    const desc = document.createElement('small');
    desc.className = 'tuning-desc';
    desc.textContent = tuning.desc;
    card.append(title, tag, desc);
    on(card, 'click', () => actions.setTuning?.(tuning.id));
    $('tuningList').append(card);
    return card;
  });
  const flameCards = FLAME_THEMES.map(flame => {
    const card = document.createElement('button');
    card.type = 'button';
    card.dataset.flame = flame.id;
    const swatch = document.createElement('span');
    swatch.className = 'flame-swatch';
    swatch.setAttribute('aria-hidden', 'true');
    swatch.style.setProperty('--flame0', flame.swatches[0]);
    swatch.style.setProperty('--flame1', flame.swatches[1]);
    const label = document.createElement('span');
    label.textContent = flame.name;
    const note = document.createElement('small');
    note.textContent = flame.unlockBadges ? `需 ${flame.unlockBadges} 徽章` : '原厂自带';
    card.append(swatch, label, note);
    on(card, 'click', () => actions.setFlame?.(flame.id));
    $('flameList').append(card);
    return { card, note, flame };
  });
  function setPlateFeedback(message, isError = false) {
    plateFeedbackText = message || '';
    plateFeedbackError = !!isError;
    if (plateLockHint && plateFeedbackText) {
      plateLockHint.textContent = plateFeedbackText;
      plateLockHint.classList.toggle('error', plateFeedbackError);
    }
  }
  let plateChecking = false;
  on(plateForm, 'submit', async e => {
    e.preventDefault();
    if (plateChecking) return;
    plateChecking = true;
    const prevLabel = savePlateBtn.textContent;
    savePlateBtn.disabled = true;
    savePlateBtn.textContent = '校验中…';
    setPlateFeedback('正在进行内容安全检测…', false);
    try {
      const res = await actions.setPlate?.(plateInput.value);
      if (res && typeof res === 'object' && res.ok === false) {
        setPlateFeedback(res.reason || '尾牌未通过安全检测', true);
      } else if (typeof res === 'string') {
        plateInput.value = res;
        setPlateFeedback(`已保存 · ${res}`, false);
      }
    } finally {
      plateChecking = false;
      savePlateBtn.textContent = prevLabel;
      savePlateBtn.disabled = plateInput.disabled;
    }
  });
  const badgeCards = ACHIEVEMENTS.map(badge => {
    const item = document.createElement('div');
    item.className = 'badge-card';
    item.dataset.badge = badge.id;
    const icon = document.createElement('span');
    icon.className = 'badge-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = badge.icon;
    const meta = document.createElement('div');
    meta.className = 'badge-meta';
    const title = document.createElement('strong');
    title.textContent = badge.name;
    const desc = document.createElement('small');
    desc.textContent = badge.desc;
    meta.append(title, desc);
    const stateEl = document.createElement('span');
    stateEl.className = 'badge-state';
    stateEl.textContent = '未解锁';
    item.append(icon, meta, stateEl);
    $('badgeGrid').append(item);
    return { item, stateEl, id: badge.id };
  });
  const outfitButton = $('toggleOutfit');
  on(outfitButton, 'click', () => actions.setOutfit(outfitButton.getAttribute('aria-pressed') === 'true' ? 'classic' : LAOSJI.id));
  function syncGarage(paint, helmet, equipped, best, extras = null) {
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
    if (extras) {
      const {
        tuningId = 'balanced',
        flameId = 'stock',
        plateText = 'GHOST1',
        unlockedIds = [],
        unlockedCount = 0,
        plateUnlocked = false
      } = extras;
      for (const card of tuningCards) {
        card.setAttribute('aria-pressed', String(card.dataset.tuning === tuningId));
      }
      for (let i = 0; i < flameCards.length; i++) {
        const { card, note, flame } = flameCards[i];
        const unlocked = unlockedCount >= flame.unlockBadges;
        card.disabled = !unlocked;
        card.setAttribute('aria-pressed', String(unlocked && flame.id === flameId));
        note.textContent = !unlocked ? `需 ${flame.unlockBadges} 徽章` : flame.unlockBadges ? '已解锁' : '原厂自带';
      }
      plateInput.disabled = !plateUnlocked;
      savePlateBtn.disabled = !plateUnlocked || plateChecking;
      if (document.activeElement !== plateInput && plateInput.value !== plateText) {
        plateInput.value = plateText;
      }
      if (!plateUnlocked) {
        plateFeedbackText = '';
        plateFeedbackError = false;
        plateLockHint.classList.remove('error');
        plateLockHint.textContent = `解锁 ${PLATE_UNLOCK_BADGES} 枚成就开启 (${unlockedCount}/${PLATE_UNLOCK_BADGES})`;
      } else if (plateFeedbackText) {
        plateLockHint.textContent = plateFeedbackText;
        plateLockHint.classList.toggle('error', plateFeedbackError);
      } else {
        plateLockHint.classList.remove('error');
        plateLockHint.textContent = actions.sdk
          ? '已解锁 · 支持 6 位字母/数字/-（保存时经安全检测）'
          : '已解锁 · 支持 6 位字母/数字/-';
      }
      const unlockedSet = new Set(unlockedIds);
      badgeCountTag.textContent = `${unlockedCount}/${ACHIEVEMENTS.length}`;
      badgeSummaryLine.textContent = `成就解锁进度：${unlockedCount} / ${ACHIEVEMENTS.length} · ${PLATE_UNLOCK_BADGES} 枚解锁尾牌 · 3/6/9/12 枚解锁专属尾焰`;
      for (let i = 0; i < badgeCards.length; i++) {
        const b = badgeCards[i];
        const ok = unlockedSet.has(b.id);
        b.item.classList.toggle('unlocked', ok);
        b.stateEl.textContent = ok ? '已解锁' : '未解锁';
      }
    }
    $('garageSummary').textContent = equipped ? '劳斯鸡 · 街头套装' : paint.name + ' · ' + helmet.name;
    $('riderCaption').textContent = equipped ? '劳斯鸡 · 街头套装' : '鹈鹕骑手 ' + paint.name;
  }

  function setGarageModalOpen(open) {
    if (open === garageModal.open) return;
    if (open) {
      setRadioModalOpen(false);
      setGuideOpen(false);
      setKeybindModalOpen(false);
      if (!titleOpen && !pauseModal.open) actions.setPauseMenuOpen(true);
      clearInputs();
      setGarageTab('look');
      $('closeGarage').firstElementChild.textContent = pauseModal.open ? '返回设置' : '返回标题';
      garageModal.showModal();
      garageModal.scrollTop = 0;
    } else garageModal.close();
    document.body.classList.toggle('garage-open', open);
    if (!open) $(pauseModal.open ? 'openGarage' : 'openTitleGarage').focus();
    actions.onGarageChange(open);
  }
  on($('openGarage'), 'click', () => setGarageModalOpen(true));
  on($('openTitleGarage'), 'click', () => setGarageModalOpen(true));
  on($('closeGarage'), 'click', () => setGarageModalOpen(false));
  on($('finishGarage'), 'click', () => setGarageModalOpen(false));
  on($('resetGarage'), 'click', actions.resetGarage);
  on(garageModal, 'cancel', e => { e.preventDefault(); setGarageModalOpen(false); });

  function setRadioModalOpen(open, trigger = document.activeElement) {
    if (open === radioModal.open) return;
    if (open) {
      if (safetyScreen.open || runsModal.open) return;
      setGuideOpen(false);
      setGarageModalOpen(false);
      setKeybindModalOpen(false);
      clearInputs();
      radioTrigger = trigger;
      radioModal.showModal();
      radioModal.scrollTop = 0;
    } else {
      radioModal.classList.remove('dragging');
      radioModal.close();
      radioTrigger?.focus({ preventScroll: true });
      radioTrigger = null;
    }
    actions.onRadioModalChange(open);
    if (open) actions.unlockRadio();
  }
  for (const id of ['openRadioPlayer', 'openRadioPlaylist']) {
    on($(id), 'click', e => setRadioModalOpen(true, e.currentTarget));
  }
  on($('closeRadio'), 'click', () => setRadioModalOpen(false));
  on(radioModal, 'cancel', e => { e.preventDefault(); setRadioModalOpen(false); });

  function setMultiNetTab(tab) {
    currentNetTab = tab === 'ws' ? 'ws' : 'p2p';
    for (const btn of multiNetTabs) {
      btn.setAttribute('aria-selected', String(btn.dataset.netTab === currentNetTab));
    }
    if (multiPanelP2p) multiPanelP2p.hidden = currentNetTab !== 'p2p';
    if (multiPanelWs) multiPanelWs.hidden = currentNetTab !== 'ws';
  }

  async function copyTextWithFeedback(text, btn, doneLabel) {
    if (!text) return;
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch { /* fallback below */ }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        ta.remove();
      } catch { /* ignore */ }
    }
    if (btn) {
      const prev = btn.dataset.origLabel || btn.textContent;
      btn.dataset.origLabel = prev;
      btn.textContent = ok ? doneLabel : '请手动复制';
      setTimeout(() => { btn.textContent = prev; }, 1600);
    }
  }

  function renderMultiGrid(room = null) {
    if (!multiGridPreview) return;
    const myName = verifiedMultiName || SAFE_RIDER_CALLSIGNS[0];
    const bySlot = new Map();
    if (room && Array.isArray(room.players)) {
      for (const p of room.players) bySlot.set(p.slot, p);
    }
    const mySlot = room && Number.isInteger(room.mySlot) ? room.mySlot : selectedGridSlot;
    const cells = [];
    for (let i = 0; i < MULTI_MAX_PLAYERS; i++) {
      const cell = document.createElement('div');
      cell.className = 'multi-grid-cell';
      const rowLabel = i < 4 ? `前排 ${(i & 3) + 1}道` : `后排 ${(i & 3) + 1}道`;
      const small = document.createElement('small');
      const nameEl = document.createElement('b');
      if (room) {
        const p = bySlot.get(i);
        if (p) {
          cell.classList.add(i === mySlot ? 'me' : 'human');
          const rttTag = room.transport === 'p2p'
            ? (p.viaRelay
              ? (Number.isFinite(p.rttMs) && p.rttMs > 0 ? ` · 中继 ${p.rttMs}ms` : ' · 云中继')
              : (Number.isFinite(p.rttMs) && p.rttMs > 0 ? ` · ${p.rttMs}ms` : ''))
            : '';
          small.textContent = rowLabel + rttTag;
          nameEl.textContent = p.name + (i === room.hostSlot ? ' ★' : '');
        } else {
          small.textContent = rowLabel;
          nameEl.textContent = `AI · ${BOT_NAMES[i]}`;
        }
      } else {
        small.textContent = rowLabel;
        if (i === mySlot) {
          cell.classList.add('me');
          nameEl.textContent = `${myName} (我)`;
        } else {
          nameEl.textContent = `AI · ${BOT_NAMES[i]}`;
        }
      }
      cell.append(small, nameEl);
      cells.push(cell);
    }
    multiGridPreview.replaceChildren(...cells);
  }

  function setMultiStatus(text) {
    if (multiStatusEl) multiStatusEl.textContent = text;
  }

  function syncMultiLobby(room) {
    renderMultiGrid(room);
    if (multiStartOnlineBtn) {
      const isHost = !!(room && room.mySlot === room.hostSlot && !room.started);
      multiStartOnlineBtn.hidden = !room;
      multiStartOnlineBtn.disabled = !isHost;
      multiStartOnlineBtn.textContent = isHost ? '🚀 房主全员发车' : '等待房主发车…';
    }
    const isP2p = room?.transport === 'p2p';
    currentShareCode = isP2p && room.roomCode ? room.roomCode : '';
    currentInviteUrl = isP2p && room.inviteUrl ? room.inviteUrl : '';
    if (multiInviteCard) multiInviteCard.hidden = !currentShareCode;
    if (multiShareCodeEl && currentShareCode) multiShareCodeEl.textContent = currentShareCode;
    if (multiCopyLinkBtn) multiCopyLinkBtn.hidden = !currentInviteUrl;
    if (isP2p && room.roomCode && multiP2pCodeInput && document.activeElement !== multiP2pCodeInput) {
      multiP2pCodeInput.value = room.roomCode;
    } else if (!isP2p && room?.roomCode && multiRoomCodeInput && document.activeElement !== multiRoomCodeInput) {
      multiRoomCodeInput.value = room.roomCode;
    }
  }

  function prefillMultiInvite({ p2pCode = '', wsUrl = '', wsRoom = '' } = {}) {
    if (p2pCode) {
      setMultiNetTab('p2p');
      if (multiP2pCodeInput) multiP2pCodeInput.value = p2pCode;
      setMultiStatus(`已识别邀请房间 ${p2pCode} · 确认车手 ID 后点击「加入房间」即可 P2P 直连`);
      setMultiModalOpen(true);
    } else if (wsRoom) {
      setMultiNetTab('ws');
      if (wsUrl && multiServerUrlInput) multiServerUrlInput.value = wsUrl;
      if (multiRoomCodeInput) multiRoomCodeInput.value = wsRoom;
      setMultiStatus(`已识别房间 ${wsRoom} · 点击「加入房间」即可连接`);
      setMultiModalOpen(true);
    }
  }

  function setMultiModalOpen(open) {
    if (!multiModal || open === multiModal.open) return;
    if (open) {
      if (safetyScreen.open) return;
      setRadioModalOpen(false);
      setGuideOpen(false);
      setGarageModalOpen(false);
      setKeybindModalOpen(false);
      if (runsModal.open) runsModal.close();
      clearInputs();
      renderMultiGrid(actions.getMultiRoomState?.() || null);
      multiModal.showModal();
      multiModal.scrollTop = 0;
    } else {
      multiModal.close();
    }
    actions.onMultiModalChange?.(open);
  }

  for (const btn of multiRowButtons) {
    on(btn, 'click', () => {
      selectedGridSlot = Number(btn.dataset.gridSlot) || 5;
      for (const b of multiRowButtons) b.setAttribute('aria-pressed', String(b === btn));
      renderMultiGrid(actions.getMultiRoomState?.() || null);
    });
  }
  function setVerifiedMultiName(name) {
    const clean = String(name || '').trim();
    if (!clean) return;
    verifiedMultiName = clean;
    if (multiNameInput && document.activeElement !== multiNameInput) multiNameInput.value = clean;
    renderMultiGrid(actions.getMultiRoomState?.() || null);
  }

  on(multiRandomNameBtn, 'click', () => {
    gesture();
    callsignIndex = (callsignIndex + 1) % SAFE_RIDER_CALLSIGNS.length;
    const nextName = SAFE_RIDER_CALLSIGNS[callsignIndex];
    verifiedMultiName = nextName;
    if (multiNameInput) multiNameInput.value = nextName;
    renderMultiGrid(actions.getMultiRoomState?.() || null);
  });
  on(multiNameInput, 'input', () => {
    if (actions.sdk) return;
    const typed = (multiNameInput.value || '').trim();
    if (typed) verifiedMultiName = typed;
    renderMultiGrid(actions.getMultiRoomState?.() || null);
  });
  on($('openTitleMulti'), 'click', () => { gesture(); setMultiModalOpen(true); });
  on($('openPauseMulti'), 'click', () => { gesture(); setMultiModalOpen(true); });
  on($('closeMulti'), 'click', () => setMultiModalOpen(false));
  on(multiModal, 'cancel', e => { e.preventDefault(); setMultiModalOpen(false); });
  on($('startMultiOffline'), 'click', () => {
    gesture();
    actions.startMultiOffline?.({
      localSlot: selectedGridSlot,
      localName: multiNameInput?.value || '鹈鹕一号'
    });
  });
  for (const tabBtn of multiNetTabs) {
    on(tabBtn, 'click', () => setMultiNetTab(tabBtn.dataset.netTab));
  }
  on($('multiCreateP2p'), 'click', () => {
    gesture();
    setMultiNetTab('p2p');
    actions.createMultiP2p?.(multiNameInput?.value || '房主01');
  });
  let lastWeatherName = '晴天';
  let lastWeatherLocked = false;
  function refreshWeatherToggleLabel() {
    if (!weatherToggleLabel) return;
    const label = weatherBoard?.classList.contains('collapsed')
      ? (lastWeatherLocked ? `${lastWeatherName} 🔒` : lastWeatherName)
      : '气象台';
    if (weatherToggleLabel.textContent !== label) weatherToggleLabel.textContent = label;
  }
  function setWeatherBoardCollapsed(collapsed) {
    if (!weatherBoard) return;
    const isCollapsed = !!collapsed;
    weatherBoard.classList.toggle('collapsed', isCollapsed);
    if (weatherToggleBtn) weatherToggleBtn.setAttribute('aria-expanded', String(!isCollapsed));
    refreshWeatherToggleLabel();
  }
  on(weatherToggleBtn, 'click', () => {
    gesture();
    setWeatherBoardCollapsed(!weatherBoard.classList.contains('collapsed'));
  });

  const multiWeatherButtons = multiWeatherPick ? weatherKeys.map((key, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.multiWeather = key;
    btn.setAttribute('aria-pressed', 'false');
    const swatch = document.createElement('i');
    btn.style.setProperty('--swatch', SWATCHES[i]);
    btn.append(swatch, weatherPresets[key].label);
    multiWeatherPick.append(btn);
    on(btn, 'click', () => {
      gesture();
      actions.setMultiWeather?.(key);
    });
    return btn;
  }) : [];

  function extractP2pCode(raw) {
    const str = String(raw || '').trim();
    if (!str) return '';
    try {
      if (/^https?:\/\//i.test(str) || str.includes('?p2p=') || str.includes('&p2p=')) {
        const u = new URL(str, window.location.href);
        const param = u.searchParams.get('p2p');
        if (param) return param.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
      }
    } catch { /* fallback to raw code */ }
    return str.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  }
  on(multiP2pCodeInput, 'input', () => {
    const cleaned = extractP2pCode(multiP2pCodeInput.value);
    if (cleaned !== multiP2pCodeInput.value) multiP2pCodeInput.value = cleaned;
  });
  on(multiP2pCodeInput, 'keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      gesture();
      setMultiNetTab('p2p');
      actions.joinMultiP2p?.(extractP2pCode(multiP2pCodeInput.value), multiNameInput?.value || '骑手');
    }
  });
  on(multiRoomCodeInput, 'keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      gesture();
      setMultiNetTab('ws');
      actions.joinMultiRoom?.(multiServerUrlInput?.value, multiRoomCodeInput.value, multiNameInput?.value || '骑手');
    }
  });

  on($('multiJoinP2p'), 'click', () => {
    gesture();
    setMultiNetTab('p2p');
    actions.joinMultiP2p?.(extractP2pCode(multiP2pCodeInput?.value), multiNameInput?.value || '骑手');
  });
  on(multiCopyLinkBtn, 'click', () => {
    gesture();
    copyTextWithFeedback(currentInviteUrl || currentShareCode, multiCopyLinkBtn, '✓ 已复制链接!');
  });
  on(multiCopyCodeBtn, 'click', () => {
    gesture();
    copyTextWithFeedback(currentShareCode, multiCopyCodeBtn, '✓ 已复制码!');
  });
  on(multiLeaveRoomBtn, 'click', () => {
    gesture();
    actions.leaveMultiRoom?.();
  });
  on($('multiCreateRoom'), 'click', () => {
    gesture();
    setMultiNetTab('ws');
    actions.createMultiRoom?.(multiServerUrlInput?.value, multiNameInput?.value || '房主01');
  });
  on($('multiJoinRoom'), 'click', () => {
    gesture();
    setMultiNetTab('ws');
    actions.joinMultiRoom?.(multiServerUrlInput?.value, multiRoomCodeInput?.value, multiNameInput?.value || '骑手');
  });
  on(multiStartOnlineBtn, 'click', () => {
    gesture();
    actions.startMultiOnline?.();
  });
  on($('multiNextSpectate'), 'click', () => { gesture(); actions.cycleMultiSpectate?.(); });
  on(multiFastSettleBtn, 'click', () => { gesture(); actions.fastForwardMulti?.(); });
  on($('multiRematch'), 'click', () => {
    gesture();
    actions.rematchMulti?.({
      localSlot: selectedGridSlot,
      localName: multiNameInput?.value || '鹈鹕一号'
    });
  });
  on($('multiBackLobby'), 'click', () => {
    gesture();
    actions.exitMulti?.(true);
  });
  on($('multiExit'), 'click', () => {
    gesture();
    actions.exitMulti?.(false);
  });
  renderMultiGrid(null);

  function toggleMenu(event) {
    if (!pauseModal.open) event?.currentTarget.focus({ preventScroll: true });
    gesture();
    actions.setPauseMenuOpen(!pauseModal.open);
  }

  setTitleOpen(true, true);
  on($('startGame'), 'click', e => actions.startGame(e.isTrusted));
  on($('openSettings'), 'click', toggleMenu);
  on($('openGuide'), 'click', e => setGuideOpen(true, e.currentTarget));
  on($('openPauseGuide'), 'click', e => setGuideOpen(true, e.currentTarget));
  on($('closeGuide'), 'click', () => setGuideOpen(false));
  on(guideModal, 'cancel', e => { e.preventDefault(); setGuideOpen(false); });
  on($('menu'), 'click', toggleMenu);
  on($('mobileMenu'), 'click', toggleMenu);
  on($('resume'), 'click', toggleMenu);
  on(pauseModal, 'cancel', e => {
    e.preventDefault();
    backFromMenu();
  });
  for (const btn of modeOptions) on(btn, 'click', () => actions.setMode(btn.dataset.mode));
  for (const btn of cameraOptions) on(btn, 'click', () => actions.setCamera(Number(btn.dataset.camera)));
  on(pauseMute, 'click', actions.toggleMute);
  on(pauseRadio, 'click', actions.toggleRadio);
  on(pauseFullscreen, 'click', () => { gesture(); toggleDisplay(); });
  on(pauseQuality, 'click', actions.toggleQuality);
  on(pauseAutoWeather, 'click', actions.toggleAutoWeather);
  on(pauseWeatherPhysics, 'click', actions.cycleWeatherPhysicsPolicy);
  on(pauseRestart, 'click', () => {
    if (titleOpen) return;
    gesture();
    actions.resetRun();
    actions.setPauseMenuOpen(false);
  });
  on(openPhotoModeBtn, 'click', () => {
    if (titleOpen) return;
    gesture();
    actions.setPhotoModeOpen?.(true);
  });

  const photoWeatherButtons = weatherKeys.map((key, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.photoWeather = key;
    const swatch = document.createElement('i');
    btn.style.setProperty('--swatch', SWATCHES[i]);
    btn.append(swatch, weatherPresets[key].label);
    photoWeathersRoot.append(btn);
    on(btn, 'click', () => {
      gesture();
      actions.setPhotoWeather?.(key);
    });
    return btn;
  });

  function syncPhotoUI(state) {
    if (!state) return;
    const rollDeg = Math.round((state.roll || 0) * 180 / Math.PI);
    const fovDeg = Math.round(state.fov || 46);
    photoRollInput.value = String(rollDeg);
    photoRollVal.textContent = `${rollDeg}°`;
    photoFovInput.value = String(fovDeg);
    photoFovVal.textContent = `${fovDeg}°`;
    photoFrameToggle.setAttribute('aria-pressed', String(!!state.comicFrame));
    photoComicOverlay.hidden = !photoModeOpen || !state.comicFrame;
    for (let i = 0; i < photoWeatherButtons.length; i++) {
      photoWeatherButtons[i].setAttribute('aria-pressed', String(weatherKeys[i] === state.weatherKey));
    }
    const wLabel = weatherPresets[state.weatherKey]?.label || '';
    const meta = `${wLabel} · ${Math.round(state.speedKmh || 0)} KM/H · ${state.plateText || 'GHOST1'}`;
    if (photoStampMeta.textContent !== meta) photoStampMeta.textContent = meta;
  }

  function setPhotoModeOpen(open, state = null) {
    photoModeOpen = !!open;
    document.body.classList.toggle('photo-mode', photoModeOpen);
    photoToolbar.hidden = !photoModeOpen;
    photoComicOverlay.hidden = !photoModeOpen || !state?.comicFrame;
    if (photoModeOpen) {
      clearInputs();
      syncPhotoUI(state);
    }
  }

  on(photoRollInput, 'input', () => {
    const deg = photoRollInput.valueAsNumber;
    photoRollVal.textContent = `${Math.round(deg)}°`;
    actions.setPhotoParams?.({ roll: deg * Math.PI / 180 });
  });
  on(photoFovInput, 'input', () => {
    const fov = photoFovInput.valueAsNumber;
    photoFovVal.textContent = `${Math.round(fov)}°`;
    actions.setPhotoParams?.({ fov });
  });
  on(photoFrameToggle, 'click', () => {
    const next = photoFrameToggle.getAttribute('aria-pressed') !== 'true';
    actions.setPhotoParams?.({ comicFrame: next });
  });
  on(photoCaptureBtn, 'click', () => {
    gesture();
    actions.capturePhoto?.();
  });
  on(closePhotoModeBtn, 'click', () => {
    gesture();
    actions.setPhotoModeOpen?.(false);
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
  on(fullscreenBtn, 'click', () => { gesture(); toggleDisplay(); });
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

  function touchBlocked() {
    return titleOpen || photoModeOpen || guideModal.open || pauseModal.open || radioModal.open || multiModal?.open || isCrashing || isChallengeGameOver || isSettlementOpen;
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
      if (touchBlocked()) return;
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

  // Own one finger locally: the device's primary pointer may already be on the throttle.
  let swipeId = null, swipe, padBounds;
  function clearSwipe() {
    if (swipeId === null) return;
    const id = swipeId;
    swipeId = null;
    if (swipe.end()) releaseSteer(id);
    swipeDot.hidden = true;
    try {
      if (steerPad.hasPointerCapture(id)) steerPad.releasePointerCapture(id);
    } catch {}
  }

  function trackSwipe(e) {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'pointerdown') {
      if (swipeId !== null || touchBlocked()) return;
      gesture();
      if (drawerOpen) setDrawerOpen(false);
      swipeLeft.classList.remove('kick');
      swipeRight.classList.remove('kick');
      try { steerPad.setPointerCapture(e.pointerId); } catch {}
      swipeId = e.pointerId;
      padBounds = steerPad.getBoundingClientRect();
      swipe = createSwipeSteer({ threshold: Math.max(18, Math.min(30, window.innerWidth * .042)) });
      swipe.start(e.clientX, e.clientY);
      swipeDot.hidden = false;
    } else {
      if (e.pointerId !== swipeId) return;
      if (e.type !== 'pointermove' || touchBlocked()) return clearSwipe();
      const event = swipe.move(e.clientX, e.clientY);
      if (event?.release) releaseSteer(swipeId);
      if (event?.press) {
        pressSteer(swipeId, event.press);
        (event.press < 0 ? swipeLeft : swipeRight).classList.add('kick');
      }
    }
    swipeDot.style.transform = `translate3d(${e.clientX - padBounds.left}px, ${e.clientY - padBounds.top}px, 0)`;
  }
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture']) {
    on(steerPad, type, trackSwipe);
  }
  for (const type of ['pointerup', 'pointercancel']) {
    on(window, type, e => {
      if (e.pointerId === swipeId) clearSwipe();
    }, { capture: true });
  }
  for (const arrow of [swipeLeft, swipeRight]) {
    const clearKick = () => arrow.classList.remove('kick');
    on(arrow, 'animationend', clearKick);
    on(arrow, 'animationcancel', clearKick);
  }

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
    if (radioModal.open) return;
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
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    if (photoModeOpen) actions.dragPhotoCamera?.(dx, dy);
    else actions.dragCamera(dx, dy);
    lastX = e.clientX;
    lastY = e.clientY;
  });
  on(canvas, 'wheel', e => {
    if (!photoModeOpen) return;
    e.preventDefault();
    actions.zoomPhotoCamera?.(e.deltaY);
  }, { passive: false });
  const endCanvasDrag = e => {
    if (dragPointerId === e.pointerId) dragPointerId = null;
  };
  on(canvas, 'pointerup', endCanvasDrag);
  on(canvas, 'pointercancel', endCanvasDrag);
  on(canvas, 'lostpointercapture', endCanvasDrag);

  let consentKey = null;
  on(window, 'keydown', e => {
    if (runsModal.open) return;
    const escape = e.key === 'Escape' || e.code === 'Escape';
    const modified = e.ctrlKey || e.metaKey || e.altKey;
    const activate = e.key === 'Enter' || e.code === 'Space' || e.key === ' ';
    if (safetyScreen.open) {
      if (e.key === 'Tab' || escape || activate) e.preventDefault();
      if (e.key === 'Tab') acceptSafety.focus();
      else if (activate && !modified && !e.repeat && !e.isComposing) {
        consentKey = e.code || e.key;
        acceptWarning();
      }
      return;
    }
    if (radioModal.open) {
      if (escape) {
        e.preventDefault();
        if (!e.repeat) setRadioModalOpen(false);
      }
      return; // Leave native button, slider and tab navigation intact.
    }
    if (multiModal?.open) {
      if (escape) {
        e.preventDefault();
        if (!e.repeat) setMultiModalOpen(false);
      }
      return;
    }
    // A held confirmation key must not activate the newly focused control.
    if (activate && e.repeat && (titleOpen || pauseModal.open)) {
      e.preventDefault();
      return;
    }
    if (garageModal.open) {
      if (escape) {
        e.preventDefault();
        if (!e.repeat) setGarageModalOpen(false);
      }
      return;
    }
    if (photoModeOpen) {
      if (escape) {
        e.preventDefault();
        if (!e.repeat) actions.setPhotoModeOpen?.(false);
      } else if (!modified && (e.code === 'Space' || /^Digit[1-6]$/.test(e.code) || keys.actionFor(e.code))) {
        e.preventDefault();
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
      else if (pauseModal.open) backFromMenu();
      else if (!titleOpen) toggleMenu();
      return;
    }
    if (guideModal.open) return;
    const action = keys.actionFor(e.code);
    const weather = /^Digit[1-6]$/.test(e.code);
    if (titleOpen || pauseModal.open) {
      // Keep native keyboard activation for buttons and the 2D link.
      if (activate && document.activeElement?.matches('button, a')) return;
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
      case 'fullscreen': toggleDisplay(); break;
      case 'mode': actions.toggleMode(); break;
      case 'restart': actions.resetRun(); break;
      case 'mute': actions.toggleMute(); break;
      case 'radio': actions.toggleRadio(); break;
      case 'pause': actions.togglePause(); break;
      default: pressControl(action, e.code);
    }
  });
  on(window, 'keyup', e => {
    // Space normally clicks on release. The title may already have focus by then.
    if (consentKey === (e.code || e.key)) {
      consentKey = null;
      e.preventDefault();
      return;
    }
    if (!safetyScreen.open) releaseControl(e.code);
  });
  on(window, 'blur', () => {
    consentKey = null;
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
    const titleOpen = !!vm.titleOpen;
    const hideAlerts = titleOpen || vm.crashing || vm.challengeGameOver;
    syncBadge.hidden = hideAlerts || !vm.syncActive;
    chorusBadge.hidden = hideAlerts || !vm.chorusActive;
    thunderBadge.hidden = hideAlerts || !vm.thunderChargeActive;
    if(roadworkBadge){roadworkBadge.hidden=hideAlerts||!(vm.roadworkWarning||vm.roadworkInZone);const label=vm.roadworkLane===0?'⚠ 左道养护':'右道养护 ⚠';if(roadworkBadge.textContent!==label)roadworkBadge.textContent=label;}
    const gust = vm.crosswindPhase === 'gust';
    windBadge.hidden = hideAlerts || (!gust && vm.crosswindPhase !== 'warn');
    if (!windBadge.hidden) {
      const wind = gust ? '强横风' : '横风预警';
      const direction = vm.crosswindDir < 0 ? `← ${wind}` : `${wind} →`;
      if (windBadge.textContent !== direction) windBadge.textContent = direction;
      windBadge.classList.toggle('gust', gust);
    }
    beatAlerts.hidden = syncBadge.hidden && chorusBadge.hidden && windBadge.hidden && thunderBadge.hidden && roadworkBadge?.hidden !== false;
    draftMeter.hidden = hideAlerts || !(vm.draftCharge > .01 || vm.slingshotActive);
    if (!draftMeter.hidden) {
      const label = vm.slingshotActive ? 'SLINGSHOT!' : '尾流吸风';
      if (draftLabel.textContent !== label) draftLabel.textContent = label;
      draftMeter.classList.toggle('slingshot', vm.slingshotActive);
      draftFill.style.transform = `scaleX(${vm.slingshotActive ? 1 : vm.draftCharge})`;
    }
    if (!syncBadge.hidden) {
      if (syncBadge.textContent !== vm.syncText) {
        syncBadge.textContent = vm.syncText;
        syncBadge.classList.remove('pop');
        requestAnimationFrame(() => syncBadge.classList.add('pop'));
      }
    }
    const over = !!vm.challengeGameOver;
    const settleOpen = !!vm.settlementOpen;
    if ((vm.crashing && !isCrashing) || (over && !isChallengeGameOver) || (settleOpen && !isSettlementOpen)) {
      clearInputs();
    }
    isCrashing = !!vm.crashing;
    isChallengeGameOver = over;
    isSettlementOpen = settleOpen;

    const weatherIdx = weatherKeys.indexOf(vm.weatherKey);
    const weatherLocked = !!vm.weatherLocked;
    const multiWeatherIdx = weatherKeys.indexOf(vm.multiWeatherKey || vm.weatherKey);
    for (let i = 0; i < presetButtons.length; i++) {
      presetButtons[i].setAttribute('aria-pressed', String(i === weatherIdx));
      presetButtons[i].disabled = weatherLocked;
      pausePresets[i].setAttribute('aria-pressed', String(i === weatherIdx));
      pausePresets[i].disabled = weatherLocked;
      if (multiWeatherButtons[i]) multiWeatherButtons[i].setAttribute('aria-pressed', String(i === multiWeatherIdx));
    }
    if (boltBtn) boltBtn.disabled = weatherLocked;
    if (weatherLockBanner) weatherLockBanner.hidden = !weatherLocked;
    if (pauseWeatherLock) pauseWeatherLock.hidden = !weatherLocked;
    if (weatherToggleDot && weatherIdx >= 0) weatherToggleDot.style.setProperty('--swatch', SWATCHES[weatherIdx]);
    lastWeatherName = weatherPresets[vm.weatherKey]?.label || '气象台';
    lastWeatherLocked = weatherLocked;
    refreshWeatherToggleLabel();
    if (weatherIndex) weatherIndex.textContent = `0${weatherIdx + 1} / 06`;
    if (weatherDetail) weatherDetail.textContent = vm.weatherDescription;
    if (progressBar) progressBar.style.transform = `scaleX(${vm.transitionProgress})`;
    if (progressValue) {
      progressValue.textContent = vm.transitioning
        ? `${Math.round(vm.transitionProgress * 100)}%`
        : '稳定';
    }

    const isChallenge = vm.gameMode === 'challenge';
    const isExpress = vm.gameMode === 'express';
    const modeShort = isChallenge ? '挑战' : isExpress ? '急送' : '休闲';
    const soundOn = !vm.audioMuted;
    for (const btn of modeOptions) btn.setAttribute('aria-pressed', String(btn.dataset.mode === vm.gameMode));
    for (const btn of cameraOptions) btn.setAttribute('aria-pressed', String(Number(btn.dataset.camera) === vm.cameraPreset));
    const drive = `${modeShort} · ${vm.cameraLabel} · ${weatherPresets[vm.weatherKey].label}${vm.autoWeather ? ' · 自动' : ''}`;
    const physics = vm.weatherPhysicsPolicy === 'auto' ? '随模式' : vm.weatherPhysicsPolicy === 'on' ? '始终开启' : '纯视觉';
    if (weatherPhysicsLabel.textContent !== physics) weatherPhysicsLabel.textContent = physics;
    pauseAutoWeather.setAttribute('aria-pressed', String(vm.autoWeather));
    pauseWeatherPhysics.setAttribute('aria-pressed', String(vm.weatherPhysicsActive));
    const quality = vm.qualityTier === 'high' ? '高' : '标准';
    const system = `${soundOn ? '音效开启' : '静音'} · 电台${vm.radioEnabled ? '开启' : '关闭'} · ${quality}画质 · 按键`;
    if (qualityLabel.textContent !== quality) qualityLabel.textContent = quality;
    pauseQuality.setAttribute('aria-pressed', String(vm.qualityTier === 'high'));
    if (driveSummary.textContent !== drive) driveSummary.textContent = drive;
    if (systemSummary.textContent !== system) systemSummary.textContent = system;
    pauseMute.setAttribute('aria-pressed', String(soundOn));
    pauseRadio.setAttribute('aria-pressed', String(vm.radioEnabled));
    if (muteBtn) muteBtn.setAttribute('aria-pressed', String(soundOn));
    if (radioBtn) radioBtn.setAttribute('aria-pressed', String(vm.radioEnabled));
    if (modeBtn) {
      modeBtn.setAttribute('aria-pressed', String(vm.gameMode !== 'casual'));
      if (modeBtn.dataset.activeMode !== vm.gameMode) modeBtn.dataset.activeMode = vm.gameMode;
    }

    if (mobileModeBtn) {
      mobileModeBtn.setAttribute('aria-pressed', String(vm.gameMode !== 'casual'));
      if (mobileModeBtn.dataset.activeMode !== vm.gameMode) mobileModeBtn.dataset.activeMode = vm.gameMode;
    }
    if (mobileModeLabel && mobileModeLabel.textContent !== modeShort) mobileModeLabel.textContent = modeShort;
    if (mobileMuteBtn) mobileMuteBtn.setAttribute('aria-pressed', String(soundOn));
    if (mobileMuteLabel) mobileMuteLabel.textContent = soundOn ? '音效' : '静音';
    if (drawerToggleBtn) {
      drawerToggleBtn.style.setProperty('--swatch', SWATCHES[weatherIdx] || SWATCHES[0]);
    }

    if (titleOpen) {
      settlementOverlay.hidden = eventBar.hidden = rewardToast.hidden = overloadBanner.hidden = true;
      if (expressHud) expressHud.hidden = true;
      if (ghostDeltaEl) ghostDeltaEl.hidden = true;
      if (multiCountdownEl) multiCountdownEl.hidden = true;
      if (multiBoardEl) multiBoardEl.hidden = true;
      if (multiSpectateBar) multiSpectateBar.hidden = true;
      if (multiSettlement) multiSettlement.hidden = true;
      touchOverload.disabled = true;
      return;
    }

    const multiActive = !!vm.multiActive;
    const multiPhase = vm.multiPhase || 'idle';
    if (multiCountdownEl) {
      const showCount = multiActive && (multiPhase === 'countdown' || vm.multiGoActive);
      multiCountdownEl.hidden = !showCount;
      if (showCount) {
        const text = multiPhase === 'countdown' ? String(Math.max(1, vm.multiCountdownBeep || 1)) : 'GO!';
        if (multiCountdownEl.textContent !== text) multiCountdownEl.textContent = text;
        multiCountdownEl.classList.toggle('go', multiPhase !== 'countdown');
      }
    }
    if (multiBoardEl) {
      const showBoard = multiActive && multiPhase !== 'settled';
      multiBoardEl.hidden = !showBoard;
      if (showBoard && Array.isArray(vm.multiStandings)) {
        const aliveStr = `${vm.multiAliveCount}/${vm.multiStandings.length} 存活`;
        if (multiAliveTagEl && multiAliveTagEl.textContent !== aliveStr) multiAliveTagEl.textContent = aliveStr;
        let liveKey = '';
        for (let i = 0; i < vm.multiStandings.length; i++) {
          const r = vm.multiStandings[i];
          liveKey += `${r.slot}:${r.rank}:${r.tips}:${r.deliveries}:${r.finished ? 1 : 0}|`;
        }
        if (liveKey !== lastMultiLiveKey && multiLiveListEl) {
          lastMultiLiveKey = liveKey;
          const items = vm.multiStandings.map(r => {
            const li = document.createElement('li');
            if (r.isLocal) li.classList.add('me');
            if (r.rank === 1) li.classList.add('top1');
            if (r.finished) li.classList.add('done');
            const rk = document.createElement('b');
            rk.textContent = `#${r.rank}`;
            const nm = document.createElement('span');
            nm.textContent = r.name;
            const tp = document.createElement('strong');
            if (r.deliveries > 0) {
              const em = document.createElement('em');
              em.textContent = `${r.deliveries}单`;
              tp.append(em);
            }
            tp.append(`¥${r.tips.toLocaleString('en-US')}`);
            li.append(rk, nm, tp);
            return li;
          });
          multiLiveListEl.replaceChildren(...items);
        }
      }
    }
    if (multiSpectateBar) {
      const spectating = multiActive && multiPhase === 'spectating';
      multiSpectateBar.hidden = !spectating;
      if (spectating) {
        const target = vm.multiSpectateName ? `正在观战 ${vm.multiSpectateName}` : '等待其他车手完赛';
        const label = `已完赛 · ${target}`;
        if (multiSpectateLabel && multiSpectateLabel.textContent !== label) multiSpectateLabel.textContent = label;
        if (multiFastSettleBtn) multiFastSettleBtn.hidden = !!vm.multiOnline;
      }
    }
    if (multiSettlement) {
      const showMultiSettle = multiActive && multiPhase === 'settled';
      multiSettlement.hidden = !showMultiSettle;
      if (showMultiSettle && Array.isArray(vm.multiStandings)) {
        let sKey = '';
        for (let i = 0; i < vm.multiStandings.length; i++) {
          const r = vm.multiStandings[i];
          sKey += `${r.slot}:${r.rank}:${r.tips}:${r.deliveries}:${Math.round(r.runDistanceS)}:${r.finishReason}|`;
        }
        if (sKey !== lastMultiSettleKey) {
          lastMultiSettleKey = sKey;
          const me = vm.multiStandings.find(r => r.isLocal) || vm.multiStandings[0];
          if (me) {
            if (multiMyRankBadge) {
              multiMyRankBadge.textContent = `${me.rank === 1 ? '🏆 ' : ''}第 ${me.rank} 名 / ${vm.multiStandings.length}`;
              multiMyRankBadge.classList.toggle('champ', me.rank === 1);
            }
            if (multiMyTipsEl) multiMyTipsEl.textContent = `¥${me.tips.toLocaleString('en-US')}`;
            if (multiMyDeliveriesEl) multiMyDeliveriesEl.textContent = `${me.deliveries} 单`;
            if (multiMyDistanceEl) multiMyDistanceEl.textContent = `${(me.runDistanceS / 1000).toFixed(2)} KM`;
          }
          if (multiRankBody) {
            const trs = vm.multiStandings.map(r => {
              const tr = document.createElement('tr');
              if (r.isLocal) tr.classList.add('me');
              if (r.rank === 1) tr.classList.add('top1');
              const reason = r.finishReason === 'damaged'
                ? '餐箱损毁'
                : (r.finishReason === 'disconnect' || r.finishReason === 'disconnected')
                  ? '已断线'
                  : '时间耗尽';
              const cols = [
                `#${r.rank}`,
                r.name + (r.isLocal ? ' (我)' : ''),
                `¥${r.tips.toLocaleString('en-US')}`,
                `${r.deliveries} 单`,
                `${(r.runDistanceS / 1000).toFixed(2)} KM`,
                reason
              ];
              for (const text of cols) {
                const td = document.createElement('td');
                td.textContent = text;
                tr.append(td);
              }
              return tr;
            });
            multiRankBody.replaceChildren(...trs);
          }
        }
      }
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
    if (expressHud) {
      expressHud.hidden = !isExpress;
      if (isExpress) {
        const tLeft = Math.max(0, Number(vm.expressTimeLeft) || 0);
        const tStr = `${tLeft.toFixed(1)}s`;
        if (expressTimeEl.textContent !== tStr) expressTimeEl.textContent = tStr;
        expressTimeEl.classList.toggle('urgent', tLeft < 10);
        const integ = Math.round(vm.expressIntegrity ?? 100);
        const iStr = `餐箱 ${integ}%`;
        if (expressIntegrityEl.textContent !== iStr) expressIntegrityEl.textContent = iStr;
        expressIntegrityEl.classList.toggle('low', integ <= 50);
        const orderStr = vm.expressOrderName || '';
        if (expressOrderEl.textContent !== orderStr) expressOrderEl.textContent = orderStr;
        const gateStr = `${(Math.max(0, Number(vm.expressDistanceToGate) || 0) / 1000).toFixed(2)} KM`;
        if (expressGateEl.textContent !== gateStr) expressGateEl.textContent = gateStr;
        const statsStr = `${vm.expressDeliveries || 0}单 · ¥${(vm.expressTips || 0).toLocaleString('en-US')}`;
        if (expressStatsEl.textContent !== statsStr) expressStatsEl.textContent = statsStr;
      }
    }
    if (ghostDeltaEl) {
      const showShadow = !!(vm.shadowActive && !isCrashing && !over);
      ghostDeltaEl.hidden = !showShadow;
      if (showShadow) {
        const dm = Math.round(Number(vm.shadowDeltaMeters) || 0);
        const gStr = vm.shadowFinished
          ? (dm >= 0 ? `影战 · 已超越 +${dm}m` : `影战 · 落后 ${dm}m`)
          : (dm >= 0 ? `影战 · 领先 +${dm}m` : `影战 · 落后 ${dm}m`);
        if (ghostDeltaEl.textContent !== gStr) ghostDeltaEl.textContent = gStr;
        ghostDeltaEl.classList.toggle('ahead', dm >= 0);
        ghostDeltaEl.classList.toggle('behind', dm < 0);
      }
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
            ? (isExpress ? '餐箱损毁 · 派单结束' : crashHint)
            : isExpress
              ? `餐箱受损 · 完好度 ${Math.round(vm.expressIntegrity ?? 0)}% · ${vm.crashRemaining.toFixed(1)} s 后恢复`
              : `碰撞 · ${vm.crashRemaining.toFixed(1)} s 后恢复`)
          : vm.eventText;
      }
    }

    if (settlementOverlay) {
      const showSingleSettle = settleOpen && !multiActive;
      settlementOverlay.hidden = !showSingleSettle;
      if (showSingleSettle) {
        const sv = vm.shadowVerdict;
        if (settleShadowVerdict) {
          settleShadowVerdict.hidden = !sv;
          if (sv) {
            const unit = sv.mode === 'express' ? '¥' : '';
            const diffNum = Math.abs(Math.round(sv.diff || 0)).toLocaleString('en-US');
            const targetNum = Math.round(sv.targetScore || 0).toLocaleString('en-US');
            settleShadowVerdict.textContent = sv.won
              ? `⚡ 影战胜利！超越影子 ${unit}${targetNum} (+${unit}${diffNum})`
              : `影战惜败 · 目标 ${unit}${targetNum} (差 ${unit}${diffNum})`;
            settleShadowVerdict.classList.toggle('won', !!sv.won);
            settleShadowVerdict.classList.toggle('lost', !sv.won);
          }
        }
        if (settleRetryShadowBtn) settleRetryShadowBtn.hidden = !sv;
        if (settleActionsEl) settleActionsEl.classList.toggle('has-shadow', !!sv);
        if (isExpress) {
          const reasonLabel = vm.expressFinishReason === 'damaged' ? '餐箱损毁' : '时间耗尽';
          if (settleEyebrow) settleEyebrow.textContent = `PELICAN EXPRESS · ${reasonLabel}`;
          if (settleTitle) settleTitle.textContent = '鹈鹕急送 · 派单结算';
          if (settleTotalLabel) settleTotalLabel.textContent = '累计小费';
          if (settleBar1Label) settleBar1Label.textContent = '送达单数';
          if (settleBar2Label) settleBar2Label.textContent = '五星好评率';
          if (settleBar3Label) settleBar3Label.textContent = '餐箱完好度';
          if (settleStat1Label) settleStat1Label.textContent = '送达单数';
          if (settleStat2Label) settleStat2Label.textContent = '五星率';
          if (settleStat3Label) settleStat3Label.textContent = '里程';
          if (settleStat4Label) settleStat4Label.textContent = '最高时速';
          if (settleStat1Unit) settleStat1Unit.textContent = '单';
          if (settleStat2Unit) settleStat2Unit.textContent = '%';
          if (settleStat3Unit) settleStat3Unit.textContent = 'KM';
          if (settleStat4Unit) settleStat4Unit.textContent = 'KM/H';
          $('settleReward').hidden = true;
          $('settleRestartHint').hidden = true;
          if (settleExpressHint) {
            settleExpressHint.hidden = false;
            settleExpressHint.textContent = `${reasonLabel} · 按重开键再次接单`;
          }
          const tips = Math.max(0, Math.round(vm.expressTips || 0));
          const bestTips = Math.max(0, Math.round(vm.expressBestTips || 0));
          const deliv = Math.max(0, Math.round(vm.expressDeliveries || 0));
          const rate = Math.max(0, Math.min(100, Math.round(vm.expressFiveStarRate || 0)));
          const integ = Math.max(0, Math.min(100, Math.round(vm.expressIntegrity || 0)));
          if (settleNewBest) settleNewBest.hidden = !vm.expressIsNewBest;
          if (settleScoreEl) settleScoreEl.textContent = `¥${tips.toLocaleString('en-US')}`;
          if (settleBestEl) settleBestEl.textContent = `¥${bestTips.toLocaleString('en-US')}`;
          if (settleCruiseEl) settleCruiseEl.textContent = `${deliv} 单`;
          if (settleDodgeEl) settleDodgeEl.textContent = `${rate}%`;
          if (settleNearMissEl) settleNearMissEl.textContent = `${integ}%`;
          if (settleCruiseBar) settleCruiseBar.style.transform = `scaleX(${Math.min(1, deliv / 8)})`;
          if (settleDodgeBar) settleDodgeBar.style.transform = `scaleX(${rate / 100})`;
          if (settleNearMissBar) settleNearMissBar.style.transform = `scaleX(${integ / 100})`;
          if (settleDistanceEl) settleDistanceEl.textContent = String(deliv);
          if (settlePeakSpeedEl) settlePeakSpeedEl.textContent = String(rate);
          if (settleExtremeEl) settleExtremeEl.textContent = (vm.distanceS / 1000).toFixed(2);
          if (settleBestComboEl) settleBestComboEl.textContent = String(Math.round(vm.peakSpeed || 0));
        } else {
          if (settleEyebrow) settleEyebrow.textContent = 'CHALLENGE SETTLEMENT';
          if (settleTitle) settleTitle.textContent = '挑战结算';
          if (settleTotalLabel) settleTotalLabel.textContent = '本局得分';
          if (settleBar1Label) settleBar1Label.textContent = '高速巡航';
          if (settleBar2Label) settleBar2Label.textContent = '极限避让';
          if (settleBar3Label) settleBar3Label.textContent = '擦肩超车';
          if (settleStat1Label) settleStat1Label.textContent = '里程';
          if (settleStat2Label) settleStat2Label.textContent = '最高时速';
          if (settleStat3Label) settleStat3Label.textContent = '极限避让';
          if (settleStat4Label) settleStat4Label.textContent = '最高连击';
          if (settleStat1Unit) settleStat1Unit.textContent = 'KM';
          if (settleStat2Unit) settleStat2Unit.textContent = 'KM/H';
          if (settleStat3Unit) settleStat3Unit.textContent = '次';
          if (settleStat4Unit) settleStat4Unit.textContent = '';
          $('settleReward').hidden = !vm.earnedThisRun;
          $('settleRestartHint').hidden = vm.earnedThisRun;
          if (settleExpressHint) settleExpressHint.hidden = true;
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
    }

    if (distanceEl) distanceEl.textContent = (vm.distanceS / 1000).toFixed(2);
    if (sectionEl) sectionEl.textContent = vm.sectionLabel;

    const currentLane = Math.round(vm.lane);
    if (lanesRoot) lanesRoot.setAttribute('aria-label', `第 ${currentLane + 1} 车道，共 ${LANE_COUNT} 条`);
    for (let i = 0; i < laneLights.length; i++) {
      laneLights[i].classList.toggle('current', i === currentLane);
      laneLights[i].classList.toggle('target', i === vm.targetLane);
    }

    swipeLeft.classList.toggle('at-edge', vm.targetLane <= 0);
    swipeRight.classList.toggle('at-edge', vm.targetLane >= LANE_COUNT - 1);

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
    radioUI.unsubscribe();
    container.dispose();
    setPhotoModeOpen(false);
    setGuideOpen(false);
    setPauseMenuOpen(false);
    if (settlementOverlay) settlementOverlay.hidden = true;
    clearInputs();
    abort.abort();
  }

  return {
    sync,
    tickRadio: radioUI.tick,
    setRadioModalOpen,
    getInputs,
    clearInputs,
    clearSteering,
    getKeybinds: keys.getKeybinds,
    setKeybind,
    resetKeybinds,
    syncGarage,
    setGarageModalOpen,
    setPhotoModeOpen,
    syncPhotoUI,
    isPhotoModeOpen: () => photoModeOpen,
    setKeybindModalOpen,
    isKeybindModalOpen: () => keybindModal.open,
    setMultiModalOpen,
    isMultiModalOpen: () => !!multiModal?.open,
    setMultiStatus,
    setVerifiedMultiName,
    setPlateFeedback,
    syncMultiLobby,
    prefillMultiInvite,
    setTitleOpen,
    setGuideOpen,
    isGuideOpen: () => guideModal.open,
    setPauseMenuOpen,
    isPauseMenuOpen: () => pauseModal.open,
    readySafety,
    isSafetyOpen: () => safetyScreen.open,
    setDrawerOpen,
    isDrawerOpen,
    shouldPromptRotation: () => touchPortrait.matches && !document.body.classList.contains('portrait-dismissed'),
    isFullscreen: fullscreenState,
    toggleFullscreen: toggleDisplay,
    enterDrivingMode,
    refreshRuns,
    closeRunsModal,
    setSaveStatus(text) { $('saveStatus').textContent = text; },
    dispose
  };
}
