import test from 'node:test';
import assert from 'node:assert/strict';

import {
  interpretSafetyResponse,
  createInputSafetyChecker,
  SAFE_RIDER_CALLSIGNS
} from '../src/platform/inputSafety.js';

test('1. interpretSafetyResponse handles boolean, standard fields, status/action strings & fails closed', () => {
  assert.equal(interpretSafetyResponse(true), true);
  assert.equal(interpretSafetyResponse(false), false);
  assert.equal(interpretSafetyResponse({ safe: true }), true);
  assert.equal(interpretSafetyResponse({ safe: false }), false);
  assert.equal(interpretSafetyResponse({ pass: true }), true);
  assert.equal(interpretSafetyResponse({ pass: false }), false);
  assert.equal(interpretSafetyResponse({ allowed: true }), true);
  assert.equal(interpretSafetyResponse({ blocked: true }), false);
  assert.equal(interpretSafetyResponse({ blocked: false }), true);
  assert.equal(interpretSafetyResponse({ status: 'pass' }), true);
  assert.equal(interpretSafetyResponse({ status: 'rejected' }), false);
  assert.equal(interpretSafetyResponse({ action: 'allow' }), true);
  assert.equal(interpretSafetyResponse({ action: 'block' }), false);
  assert.equal(interpretSafetyResponse({}), false);
  assert.equal(interpretSafetyResponse(null), false);
});

test('2. Standalone web & debug readOnly mode allow valid non-empty input without calling SDK', async () => {
  const webChecker = createInputSafetyChecker(null);
  assert.equal(webChecker.inToy, false);
  assert.equal((await webChecker.check('GHOST1', 'license_plate')).ok, true);
  assert.equal((await webChecker.check('   ', 'license_plate')).ok, false);

  let called = 0;
  const fakeSdk = {
    isSupport: async () => { called++; return true; },
    checkInputSafety: async () => { called++; return { safe: true }; }
  };
  const debugChecker = createInputSafetyChecker(fakeSdk, { readOnly: true });
  assert.equal((await debugChecker.check('GHOST1', 'license_plate')).ok, true);
  assert.equal(called, 0, 'debug readOnly mode must never invoke network/SDK calls');
});

test('3. Toy SDK integration invokes checkInputSafety with sanitized scene and fails closed on reject/error', async () => {
  const calls = [];
  let nextResp = { safe: true };
  let nextErr = null;
  const mockSdk = {
    async isSupport(name) { return name === 'checkInputSafety'; },
    async checkInputSafety(req) {
      calls.push(req);
      if (nextErr) throw nextErr;
      return nextResp;
    }
  };

  const checker = createInputSafetyChecker(mockSdk);
  assert.equal(checker.inToy, true);

  const ok = await checker.check('PELI88', 'license_plate');
  assert.equal(ok.ok, true);
  assert.deepEqual(calls[0], { text: 'PELI88', scene: 'license_plate' });

  nextResp = { safe: false };
  const blocked = await checker.check('BADTXT', 'license_plate');
  assert.equal(blocked.ok, false);
  assert.match(blocked.reason, /未通过安全检测/);

  nextErr = Object.assign(new Error('not logged in'), { type: 'not_logged_in' });
  const unauth = await checker.check('PELI88', 'racer_name');
  assert.equal(unauth.ok, false);
  assert.match(unauth.reason, /登录/);

  nextErr = Object.assign(new Error('rate limited'), { code: 307044 });
  const limited = await checker.check('PELI88', 'room_code');
  assert.equal(limited.ok, false);
  assert.match(limited.reason, /频繁/);

  assert.ok(SAFE_RIDER_CALLSIGNS.length >= 8);
});
