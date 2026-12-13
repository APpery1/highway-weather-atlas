const STORAGE_KEY = 'highway-atlas-keybinds-v1';
const DEFAULTS = Object.freeze({
  left: 'KeyA', right: 'KeyD', throttle: 'KeyW', brake: 'KeyS', overload: 'ShiftLeft', restart: 'KeyR',
  camera: 'KeyV', mode: 'KeyM', pause: 'Space', mute: 'KeyN', radio: 'KeyB', fullscreen: 'KeyF'
});
const ACTIONS = Object.keys(DEFAULTS);
const SECONDARY = {
  left: 'ArrowLeft', right: 'ArrowRight', throttle: 'ArrowUp', brake: 'ArrowDown', overload: 'ShiftRight'
};
const KEY_NAMES = {
  ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓',
  Space: 'Space', ShiftLeft: 'L-Shift', ShiftRight: 'R-Shift',
  BracketLeft: '[', BracketRight: ']', Minus: '-', Equal: '=', Semicolon: ';',
  Quote: "'", Comma: ',', Period: '.', Slash: '/', Backquote: '`'
};

function isBindable(code) {
  return typeof code === 'string' && (Object.hasOwn(KEY_NAMES, code) || /^(Key[A-Z]|Digit[0789]|Numpad[0-9])$/.test(code));
}

export function formatKeyCode(code) {
  if (!isBindable(code)) return '';
  if (Object.hasOwn(KEY_NAMES, code)) return KEY_NAMES[code];
  return code.startsWith('Numpad') ? `Num${code.at(-1)}` : code.at(-1);
}

function loadKeybinds() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved && typeof saved === 'object' && !Array.isArray(saved) &&
        Object.keys(saved).length === ACTIONS.length && new Set(Object.values(saved)).size === ACTIONS.length &&
        ACTIONS.every(action => Object.hasOwn(saved, action) && isBindable(saved[action]))) return saved;
  } catch { /* Storage may be blocked or the saved JSON damaged. */ }
  return { ...DEFAULTS };
}

export function createKeybinds() {
  const bindings = loadKeybinds();
  const byCode = new Map();

  // Only primary bindings are owned (and exchanged). Reclaim free shortcuts after every edit.
  function indexCodes() {
    byCode.clear();
    for (const action of ACTIONS) byCode.set(bindings[action], action);
    for (const [action, code] of Object.entries(SECONDARY)) {
      if (action === 'overload' && bindings.overload !== 'ShiftLeft') continue;
      if (!byCode.has(code)) byCode.set(code, action);
    }
    if (!byCode.has('KeyL')) byCode.set('KeyL', 'lightning');
  }
  indexCodes();

  function save() {
    indexCodes();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(bindings));
    } catch { /* Keep the new bindings for this session even when storage is unavailable. */ }
  }

  function setKeybind(action, code) {
    if (typeof action !== 'string' || !Object.hasOwn(DEFAULTS, action)) return { ok: false, message: '未知操作' };
    if (code === 'Escape') return { ok: false, message: 'ESC 保留用于暂停菜单和取消录键' };
    if (typeof code === 'string' && /^Digit[1-6]$/.test(code)) return { ok: false, message: '数字 1–6 保留用于切换天气' };
    if (!isBindable(code)) return { ok: false, message: '系统键、导航键或不支持的按键，请换一个键' };
    const swappedAction = ACTIONS.find(other => other !== action && bindings[other] === code) || null;
    if (swappedAction) bindings[swappedAction] = bindings[action];
    bindings[action] = code;
    save();
    return { ok: true, swappedAction };
  }

  function resetKeybinds() {
    Object.assign(bindings, DEFAULTS);
    save();
  }

  function secondaryFor(action) {
    const code = SECONDARY[action];
    return code !== bindings[action] && byCode.get(code) === action ? code : null;
  }

  function labelFor(action) {
    if (action === 'lightning') return byCode.get('KeyL') === action ? 'L' : '';
    if (action === 'overload' && secondaryFor(action)) return 'Shift';
    return formatKeyCode(bindings[action]);
  }

  return {
    getKeybinds: () => ({ ...bindings }), setKeybind, resetKeybinds,
    actionFor: code => byCode.get(code), labelFor, secondaryFor
  };
}
