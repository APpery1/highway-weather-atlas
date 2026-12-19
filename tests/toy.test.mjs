import assert from 'node:assert/strict';
import { setImmediate as nextTurn } from 'node:timers/promises';
import test from 'node:test';
import { createChallengeRecord, mergeRuns } from '../src/config/achievements.js';
import { normalizeCustomization } from '../src/config/customization.js';
import { createCloud } from '../src/platform/toy.js';
import { createContainer } from '../src/platform/container.js';

const run = (id, score, at = 1) => ({ id, score, at });
const items = (changes = {}) => ({ highway_v1: JSON.stringify({
  slot: 'first', best: 0, runs: [], customization: normalizeCustomization(null), ...changes
}) });

function connect(t, initial = {}, methods = {}) {
  const record = createChallengeRecord({ local: false });
  const style = normalizeCustomization(null);
  const status = [], writes = [], reads = [];
  const sdk = {
    data: initial,
    isSupport: async key => ['getCloudStorage', 'setCloudStorage'].includes(key),
    async getCloudStorage(keys) { reads.push(keys); return this.data; },
    async setCloudStorage(value) { writes.push(value); this.data = value; },
    ...methods
  };
  const cloud = createCloud(sdk, record, style, () => {}, text => status.push(text));
  t.after(() => cloud.dispose());
  return { sdk, record, style, status, writes, reads, cloud };
}

test('personal top five deduplicates by run, not score, and ignores bad rows', () => {
  const first = [run('a', 9), run('b', 9, 2), run('c', 8), run('d', 7), run('e', 6)];
  const next = [run('a', 9), run('f', 10), run('g', 0), run('h', 1.5), run('i', 99, -1), null];
  const top = mergeRuns(first, next);
  assert.deepEqual(top.map(r => r.id), ['f', 'b', 'a', 'c', 'd']);
  assert.deepEqual(mergeRuns(next, first, top), top);
});

test('browser saves completed games, debug is read-only and Toy ignores the shared browser record', t => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const store = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value)
  } });
  t.after(() => old ? Object.defineProperty(globalThis, 'localStorage', old) : delete globalThis.localStorage);
  const game = createChallengeRecord();
  game.update(5_000_000, 1);
  assert.equal(game.unlocked, true);
  assert.deepEqual(game.runs, []);
  game.finish(5_000_000);
  game.finish(5_000_000);
  const debug = createChallengeRecord({ readOnly: true });
  debug.update(8_000_000, 5);
  debug.finish(8_000_000);
  debug.flush();
  assert.deepEqual(createChallengeRecord().runs.map(r => r.score), [5_000_000, 5_000_000]);
  assert.equal(createChallengeRecord().best, 5_000_000);
  const isolated = createChallengeRecord({ local: false });
  assert.equal(isolated.best, 0);
  assert.deepEqual(isolated.runs, []);
});

test('private restore merges other device scores and keeps the newer outfit without idle writes', async t => {
  const saved = { best: 6_000_000, runs: [run('a', 6_000_000)],
    customization: normalizeCustomization({ outfitId: 'laosji', changedAt: 8 }) };
  const { sdk, record, style, cloud, writes, reads } = connect(t, items(saved));
  await cloud.ready;
  assert.equal(record.unlocked, true);
  assert.equal(style.outfitId, 'laosji');
  await cloud.sync();
  assert.deepEqual(reads, [['highway_v1']]);
  assert.equal(writes.length, 0);
  record.finish(6_000_000);
  sdk.data = items({ best: 7_000_000, runs: [run('z', 7_000_000), ...saved.runs] });
  await cloud.sync();
  assert.equal(writes.length, 1);
  const data = JSON.parse(writes[0].highway_v1);
  assert.deepEqual(data.runs.map(r => r.score), [7_000_000, 6_000_000, 6_000_000]);
  assert.equal(data.best, 7_000_000);
  assert.equal(data.customization.outfitId, 'laosji');
});

test('invalid saves and account changes cannot be overwritten by an open game', async t => {
  for (const other of [{}, items({ slot: 'second' }), { highway_v1: '{' }, items({ runs: [run('bad', -2)] })]) {
    const { sdk, record, cloud, status, writes } = connect(t, items());
    await cloud.ready;
    record.finish(900);
    sdk.data = other;
    await cloud.sync();
    await cloud.sync();
    assert.match(status.at(-1), /变化|异常/);
    assert.equal(writes.length, 0);
  }
});

test('checkpoints arriving during a write are serialized and coalesced', async t => {
  let release, started;
  const gate = new Promise(resolve => { release = resolve; });
  const writing = new Promise(resolve => { started = resolve; });
  const commits = [];
  const { record, cloud } = connect(t, {}, {
    async setCloudStorage(value) {
      commits.push(value);
      started();
      await gate;
      this.data = value;
    }
  });
  await cloud.ready;
  record.finish(1);
  const first = cloud.sync();
  await writing;
  for (let score = 2; score <= 7; score++) { record.finish(score); cloud.sync(); }
  assert.equal(commits.length, 1);
  release();
  await first;
  assert.equal(commits.length, 2);
  assert.ok(Buffer.byteLength(commits[1].highway_v1) <= 1024);
  assert.deepEqual(JSON.parse(commits[1].highway_v1).runs.map(r => r.score), [7, 6, 5, 4, 3]);
});

test('a lost confirmation after the first commit does not create a second save', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let attempts = 0;
  const { record, cloud, status, sdk } = connect(t, {}, {
    async setCloudStorage(value) {
      attempts++;
      this.data = value;
      throw new Error('lost response');
    }
  });
  await cloud.ready;
  record.finish(42);
  await cloud.sync();
  assert.match(status.at(-1), /重试/);
  t.mock.timers.tick(3000);
  await nextTurn();
  assert.match(status.at(-1), /已连接/);
  assert.equal(attempts, 1);
  assert.deepEqual(JSON.parse(sdk.data.highway_v1).runs, record.runs);
});

test('rate limiting delays repeat requests and preserves the latest game', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let attempts = 0;
  const { record, cloud, status, writes } = connect(t, {}, {
    async getCloudStorage() {
      if (++attempts === 1) throw { type: 'http_error', code: 307044 };
      return this.data;
    }
  });
  await cloud.ready;
  assert.match(status.at(-1), /频繁/);
  record.finish(100);
  await cloud.sync();
  t.mock.timers.tick(14999);
  await nextTurn();
  assert.equal(attempts, 1);
  t.mock.timers.tick(1);
  await nextTurn();
  assert.equal(writes.length, 1);
  assert.equal(JSON.parse(writes[0].highway_v1).best, 100);
});

test('logged-out play stays in memory without publishing or retrying', async t => {
  let attempts = 0;
  const { record, cloud, status, writes } = connect(t, {}, {
    async getCloudStorage() { attempts++; throw { type: 'not_logged_in' }; }
  });
  await cloud.ready;
  record.finish(12);
  await cloud.sync();
  assert.match(status.at(-1), /未登录/);
  assert.equal(record.runs[0].score, 12);
  assert.equal(attempts, 1);
  assert.equal(writes.length, 0);
});

test('immersive mode waits for a notification, follows safe area changes and unsubscribes', async () => {
  const css = new Map(), requests = [];
  let notify, detached = false;
  const sdk = {
    isSupport: async () => true,
    onContainerChange(cb) { notify = cb; return () => { detached = true; }; },
    async getContainerState() { return { immersive: false, safeArea: { top: 44 } }; },
    async setContainerMode(req) { requests.push(req); }
  };
  const container = createContainer(sdk, {
    setProperty: (key, value) => css.set(key, value), removeProperty: key => css.delete(key)
  }, () => {});
  await container.ready;
  assert.equal(css.get('--safe-top'), '44px');
  assert.equal(container.request(true), true);
  await nextTurn();
  assert.equal(container.active, false);
  notify({ immersive: true, safeArea: { top: 50, left: 32, bottom: 18, right: 22 } });
  assert.equal(container.active, true);
  assert.equal(css.get('--safe-top'), '50px');
  assert.equal(css.get('--safe-left'), '32px');
  container.request(false);
  assert.deepEqual(requests, [
    { orientation: 'landscape', immersive: true }, { orientation: 'auto', immersive: false }
  ]);
  container.dispose();
  notify({ immersive: false, safeArea: { top: 20 } });
  assert.equal(css.size, 0);
  assert.equal(detached, true);
});
