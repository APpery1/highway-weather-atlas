// Bilibili Toy content safety adapter wrapping `window.toy.checkInputSafety({ text, scene })`.
// Fails closed inside the Toy runtime whenever an input is rejected or cannot be verified,
// while staying non-blocking on standalone web builds and read-only `?debug=1` QA runs.

import { supports } from './container.js';

const SCENE_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
const MAX_UTF8_BYTES = 16384;
const enc = new TextEncoder();

export const SAFE_RIDER_CALLSIGNS = Object.freeze([
  '鹈鹕一号',
  '翡翠鬼火',
  '云江快送',
  '海湾飞鸟',
  '晚霞骑士',
  '极速生煎',
  '晨雾猎手',
  '斜拉之星'
]);

export function interpretSafetyResponse(res) {
  if (typeof res === 'boolean') return res;
  if (!res || typeof res !== 'object') return false;
  if (typeof res.safe === 'boolean') return res.safe;
  if (typeof res.pass === 'boolean') return res.pass;
  if (typeof res.passed === 'boolean') return res.passed;
  if (typeof res.allowed === 'boolean') return res.allowed;
  if (typeof res.isSafe === 'boolean') return res.isSafe;
  if (typeof res.blocked === 'boolean') return !res.blocked;
  if (typeof res.hit === 'boolean') return !res.hit;
  if (typeof res.risk === 'boolean') return !res.risk;
  if (typeof res.status === 'string') {
    const st = res.status.toLowerCase();
    if (st === 'pass' || st === 'safe' || st === 'ok' || st === 'allow' || st === 'allowed') return true;
    if (st === 'block' || st === 'blocked' || st === 'reject' || st === 'rejected' || st === 'unsafe' || st === 'deny' || st === 'denied') return false;
  }
  if (typeof res.action === 'string') {
    const act = res.action.toLowerCase();
    if (act === 'pass' || act === 'allow') return true;
    if (act === 'block' || act === 'reject' || act === 'replace' || act === 'deny') return false;
  }
  // Fail-closed for any unrecognized payload in Toy so unsafe text never slips through.
  return false;
}

function normalizeScene(scene) {
  const s = typeof scene === 'string' ? scene.trim() : '';
  return SCENE_RE.test(s) ? s : 'user_input';
}

export function createInputSafetyChecker(sdk, { readOnly = false } = {}) {
  const inToy = Boolean(sdk && typeof sdk.checkInputSafety === 'function');
  let supportPromise = null;

  function isSupported() {
    if (!inToy) return Promise.resolve(false);
    if (!supportPromise) supportPromise = supports(sdk, 'checkInputSafety');
    return supportPromise;
  }

  async function check(rawText, scene = 'user_input') {
    const text = String(rawText ?? '').trim();
    if (!text) return { ok: false, reason: '输入内容不能为空' };
    if (enc.encode(text).length > MAX_UTF8_BYTES) {
      return { ok: false, reason: '输入内容过长，请精简后重试' };
    }
    if (readOnly) return { ok: true, mode: 'debug' };
    if (!inToy) return { ok: true, mode: 'web' };

    const canUse = await isSupported();
    if (!canUse) {
      return { ok: false, reason: '当前版本容器暂不支持自定义文本校验，请使用默认预设' };
    }

    try {
      const payload = { text, scene: normalizeScene(scene) };
      const res = await sdk.checkInputSafety(payload);
      if (interpretSafetyResponse(res)) {
        return { ok: true, mode: 'toy' };
      }
      return { ok: false, reason: '输入内容未通过安全检测，请更换其他字符' };
    } catch (err) {
      if (err?.type === 'not_logged_in') {
        return { ok: false, reason: '请先登录 B 站账号后再使用自定义文本' };
      }
      if (Number(err?.code) === 307044) {
        return { ok: false, reason: '安全检测请求频繁，请稍后再试' };
      }
      if (err?.type === 'unsupported') {
        return { ok: false, reason: '当前预览/容器不支持提交自定义文本，请使用默认预设' };
      }
      return { ok: false, reason: '内容安全检测暂不可用，请稍后重试' };
    }
  }

  return {
    inToy,
    isSupported,
    check
  };
}
