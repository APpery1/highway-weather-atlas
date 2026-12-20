import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import { setImmediate as settle } from 'node:timers/promises';
import { createRadioPlayer, isAudioFile, trackTitle } from '../src/audio/radioPlayer.js';

const song = name => new File(['sound'], name, { type: 'audio/mpeg' });

class Media extends EventTarget {
  paused = true;
  plays = 0;
  set src(url) {
    this.url = url;
    this.currentTime = 0;
    this.duration = 180;
    this.ended = false;
    this.error = null;
    queueMicrotask(() => {
      if (this.url !== url) return;
      if (this.corrupt) this.error = { code: 4 };
      this.dispatchEvent(new Event(this.error ? 'error' : 'loadedmetadata'));
    });
  }
  play() {
    this.plays++;
    if (this.denied) return Promise.reject(new DOMException('blocked', 'NotAllowedError'));
    this.paused = this.ended = false;
    return Promise.resolve();
  }
  pause() { this.paused = true; }
  finish() {
    this.paused = this.ended = true;
    this.currentTime = this.duration;
    this.dispatchEvent(new Event('ended'));
  }
  removeAttribute(key) { if (key === 'src') this.url = null; }
  load() { this.error = null; }
}

function player(t, options) {
  const radio = createRadioPlayer({
    defaultTrackUrl: 'internationale.mp3', debug: true, createAudio: () => new Media(), ...options
  });
  t.after(radio.dispose);
  radio.setAllowed(true);
  return radio;
}

function replaceGlobal(t, key, get) {
  const original = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, get });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, key, original);
    else delete globalThis[key];
  });
}

test('唯一内置曲不可删；单首歌单上下切换和自然结束均从头播放', t => {
  const radio = player(t);
  assert.deepEqual(radio.getState().tracks, [
    { id: 'default', title: '国际歌 - 唐朝 [侵删，仅供欣赏]', source: '默认内置', custom: false }
  ]);
  assert.equal(radio.audio.url, 'internationale.mp3');
  assert.equal(radio.enabled, false);
  assert.equal(radio.remove(0), false);
  assert.equal(radio.select(1), false);
  radio.setEnabled(true);
  for (const skip of [radio.next, radio.prev, () => radio.audio.finish()]) {
    radio.seek(45);
    skip();
    assert.equal(radio.getState().currentTime, 0);
    assert.equal(radio.getState().playing, true);
  }
});

test('多选首曲立即播放，列表循环、单曲循环与手动切歌相互独立', async t => {
  const radio = player(t);
  assert.equal(await radio.importFiles([song('一.mp3'), song('二.mp3')]), 2);
  assert.equal(radio.getState().playing, true);
  assert.equal(radio.current.title, '一');
  assert.equal(radio.current.source, '本地导入');
  radio.audio.finish();
  assert.equal(radio.current.title, '二');
  radio.audio.finish();
  assert.equal(radio.getState().index, 0);
  radio.prev();
  radio.setLoopMode('single');
  radio.audio.finish();
  assert.equal(radio.current.title, '二');
  assert.equal(radio.getState().currentTime, 0);
  assert.equal(radio.getState().playing, true);
  radio.next();
  assert.equal(radio.getState().index, 0);
  radio.select(1);
  const firstUrl = radio.audio.url;
  assert.ok(resolveObjectURL(firstUrl));
  assert.equal(radio.remove(1), true);
  assert.equal(resolveObjectURL(firstUrl), undefined);
  assert.equal(radio.current.title, '二');
  assert.equal(radio.getState().playing, true);
  radio.remove(1);
  assert.equal(radio.current.id, 'default');
  assert.equal(radio.count, 1);
});

test('格式、空文件、损坏音频与长文件名处理，释放探测与在播资源', async t => {
  for (const ext of ['mp3', 'WAV', 'ogg', 'm4a', 'flac', 'aac', 'webm']) {
    assert.ok(isAudioFile(new File(['data'], `song.${ext}`)));
  }
  assert.ok(isAudioFile(song('no-extension')));
  assert.equal(isAudioFile(new File([], 'empty.mp3')), false);
  assert.equal(trackTitle(' \u202e 测试   歌曲\u0000.mp3'), '测试 歌曲');
  assert.equal(trackTitle('.mp3'), '未命名音频');
  assert.equal(trackTitle('🎵'.repeat(50) + '.mp3'), '🎵'.repeat(47) + '…');
  const media = [];
  const radio = player(t, { createAudio() {
    const el = new Media();
    el.corrupt = media.length === 1;
    media.push(el);
    return el;
  } });
  assert.equal(await radio.importFiles([new File(['x'], 'x.txt'), song('损坏.mp3'), song('正常.mp3')]), 1);
  assert.match(radio.getState().status, /跳过 2/);
  assert.equal(radio.current.title, '正常');
  assert.ok(media.slice(1).every(el => el.url === null));
  const url = radio.audio.url;
  const pending = radio.importFiles([song('未完成.mp3')]);
  radio.dispose();
  assert.equal(await pending, 0);
  assert.equal(resolveObjectURL(url), undefined);
  assert.ok(media.every(el => el.paused && !el.url));
});

test('暂停、静音或切后台不重置进度；过期的拒播不会中断新播放', async t => {
  const radio = player(t);
  radio.setEnabled(true);
  radio.seek(42);
  radio.setAllowed(false);
  assert.equal(radio.enabled, true);
  assert.equal(radio.getState().playing, false);
  radio.setAllowed(true);
  assert.equal(radio.getState().currentTime, 42);
  radio.seek(999);
  assert.equal(radio.getState().currentTime, 180);
  radio.setEnabled(false);
  radio.audio.denied = true;
  radio.setEnabled(true);
  radio.setEnabled(false);
  radio.audio.denied = false;
  radio.setEnabled(true);
  await settle();
  assert.equal(radio.getState().playing, true);
  radio.setEnabled(false);
  radio.audio.denied = true;
  radio.setEnabled(true);
  await settle();
  assert.equal(radio.enabled, false);
  assert.match(radio.getState().status, /再次点击播放/);
  radio.audio.error = { code: 3 };
  radio.audio.dispatchEvent(new Event('error'));
  assert.match(radio.getState().status, /无法播放/);
});

test('debug 不探测、不读写两种本地存储；不可用时正常模式降级', async t => {
  let accesses = 0;
  for (const key of ['localStorage', 'indexedDB']) {
    replaceGlobal(t, key, () => { accesses++; throw new Error('unavailable'); });
  }
  for (const debug of [true, false]) {
    const radio = player(t, { debug });
    await radio.ready;
    radio.setVolume(2);
    assert.equal(radio.volume, 1);
    radio.setLoopMode('single');
    await radio.importFiles([song('测试.mp3')]);
    assert.equal(radio.getState().playing, true);
    if (!debug) assert.match(radio.getState().status, /仅在本次会话/);
    radio.remove(1);
    await settle();
    if (debug) assert.equal(accesses, 0);
    else assert.ok(accesses > 0);
  }
});

test('持久化曲目、顺序、音量及模式，清除已删曲目，提交失败时保留会话播放', async t => {
  const prefs = new Map(), songs = new Map();
  let closed = 0, quotaFull = false;
  replaceGlobal(t, 'localStorage', () => ({
    getItem: key => prefs.get(key) ?? null, setItem: (key, value) => prefs.set(key, value)
  }));
  replaceGlobal(t, 'indexedDB', () => ({
    open(name, version) {
      assert.equal(name, 'highway-atlas-radio-db-v1');
      assert.equal(version, 1);
      const request = { result: {
        close() { closed++; },
        transaction(table) {
          assert.equal(table, 'tracks');
          const tx = { objectStore: () => ({
            getAll() { return { result: [...songs.values()].reverse() }; },
            put(row) { if (!quotaFull) songs.set(row.id, row); return {}; },
            delete(id) { songs.delete(id); return {}; }
          }) };
          queueMicrotask(() => quotaFull ? tx.onabort() : tx.oncomplete());
          return tx;
        }
      } };
      queueMicrotask(() => request.onsuccess());
      return request;
    }
  }));
  const first = player(t, { debug: false });
  first.setVolume(.35);
  first.setLoopMode('single');
  assert.ok(prefs.has('highway-atlas-radio-prefs-v1'));
  await first.importFiles([song('A.mp3'), song('B.mp3')]);
  await settle();
  first.dispose();
  assert.equal(closed, 1);
  assert.ok([...songs.values()].every(row => row.blob instanceof Blob && row.name && row.addedAt));
  const second = player(t, { debug: false });
  await second.ready;
  assert.deepEqual(second.getState().tracks.map(track => track.title), ['国际歌 - 唐朝 [侵删，仅供欣赏]', 'A', 'B']);
  assert.equal(second.loopMode, 'single');
  assert.equal(second.volume, .35);
  second.remove(2);
  await settle();
  assert.equal(songs.size, 1);
  quotaFull = true;
  await second.importFiles([song('C.mp3')]);
  await settle();
  assert.equal(second.current.title, 'C');
  assert.equal(second.getState().playing, true);
  assert.match(second.getState().status, /本机保存失败/);
  assert.equal(songs.size, 1);
});
