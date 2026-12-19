import { isRun, RUN_LIMIT } from '../config/achievements.js';
import { normalizeCustomization } from '../config/customization.js';
import { supports } from './container.js';

const KEY = 'highway_v1';

function decode(items) {
  if (!items || typeof items !== 'object' || Array.isArray(items)) throw new TypeError();
  if (!Object.hasOwn(items, KEY)) return null;
  const data = JSON.parse(items[KEY]);
  const c = data?.customization;
  const normal = normalizeCustomization(c);
  if (typeof data?.slot !== 'string' || !/^[a-z0-9-]{1,40}$/i.test(data.slot) ||
      !Number.isSafeInteger(data.best) || data.best < 0 || !Array.isArray(data.runs) ||
      data.runs.length > RUN_LIMIT || !data.runs.every(isRun) ||
      !c || Object.keys(normal).some(k => c[k] !== normal[k])) throw new TypeError();
  return data;
}

// Toy pages never import unscoped browser storage. A random save slot also
// guards against sending an open game's records to a different account on resume.
export function createCloud(sdk, record, customization, onRestore, onStatus) {
  let stopped = false, pending = false, busy = false, timer, failures = 0;
  let loaded = false, slot = null, attemptedSlot = null, saved = '';
  const snapshot = () => JSON.stringify({ best: record.best, runs: record.runs, customization });
  const notify = text => { if (!stopped) onStatus(text); };
  function stop(text) {
    notify(text);
    stopped = true;
    clearTimeout(timer);
  }
  async function read() {
    const items = await sdk.getCloudStorage([KEY]);
    if (stopped) return;
    let data;
    try { data = decode(items); }
    catch { stop('云存档格式异常，已暂停同步'); return; }
    // A first write can succeed server-side even when the response is lost.
    // Accept only our own pending slot (or a still-empty save) on retry.
    const incoming = data?.slot ?? null;
    if (loaded && incoming !== slot && !(slot === null && incoming === attemptedSlot)) {
      stop('账号或存档已变化，请重新打开游戏');
      return;
    }
    slot = incoming;
    if (slot) attemptedSlot = null;
    loaded = true;
    if (data) {
      const before = snapshot();
      record.restore(data.best, data.runs);
      if (data.customization.changedAt > customization.changedAt) Object.assign(customization, data.customization);
      if (before !== snapshot()) onRestore(data.best);
      saved = JSON.stringify({ best: data.best, runs: data.runs, customization: data.customization });
    } else {
      saved = JSON.stringify({ best: 0, runs: [], customization: normalizeCustomization(null) });
    }
  }
  async function drain() {
    if (busy || stopped || timer) return;
    busy = true;
    try {
      if (!loaded) await read();
      while (pending && !stopped) {
        pending = false;
        if (saved === snapshot()) continue;
        // Refresh only for a changed checkpoint, never per frame or on a timer.
        await read();
        if (stopped) return;
        const next = snapshot();
        if (saved === next) continue;
        const id = slot ?? attemptedSlot ?? globalThis.crypto?.randomUUID?.() ??
          (Date.now().toString(36) + '-' + Math.random().toString(36).slice(2));
        const text = JSON.stringify({ slot: id, ...JSON.parse(next) });
        if (new TextEncoder().encode(text).length > 1024) return stop('存档过大，已暂停同步');
        if (!slot) attemptedSlot = id;
        await sdk.setCloudStorage({ [KEY]: text });
        slot = id;
        attemptedSlot = null;
        saved = next;
      }
      failures = 0;
      notify('B 站云存档已连接');
    } catch (err) {
      if (stopped) return;
      if (err?.type === 'not_logged_in') return stop('未登录 · 仅本次游戏有效');
      if (err?.type === 'unsupported') return stop('当前环境仅保留本次记录');
      pending = pending || loaded;
      const limited = Number(err?.code) === 307044;
      if (++failures > 3) return stop('云同步失败 · 本次记录仍可查看');
      notify(limited ? '同步频繁，稍后重试' : '暂未同步，稍后重试');
      timer = setTimeout(() => { timer = null; drain(); }, (limited ? 15000 : 3000) * 2 ** (failures - 1));
    } finally { busy = false; }
  }
  let available = false;
  async function init() {
    if (!sdk) return;
    notify('正在读取云存档…');
    const flags = await Promise.all(['getCloudStorage', 'setCloudStorage'].map(k => supports(sdk, k)));
    if (!flags.every(Boolean)) return stop('当前环境仅保留本次记录');
    available = true;
    await drain();
  }
  return {
    ready: init(),
    sync() {
      if (!sdk || stopped) return;
      pending = true;
      if (available && !busy && !timer) {
        if (saved !== snapshot()) notify('正在同步…');
        return drain();
      }
    },
    dispose() { stopped = true; clearTimeout(timer); }
  };
}
