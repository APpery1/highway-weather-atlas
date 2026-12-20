const DB_NAME = 'highway-atlas-radio-db-v1';
const PREFS_KEY = 'highway-atlas-radio-prefs-v1';
const AUDIO_EXT = /\.(mp3|wav|ogg|m4a|flac|aac|webm)$/i;

export function isAudioFile(file) {
  return file instanceof Blob && file.size > 0 &&
    (file.type.startsWith('audio/') || AUDIO_EXT.test(file.name));
}

export function trackTitle(name) {
  const text = String(name || '').replace(/\.[^.]+$/, '').replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ').trim();
  const chars = Array.from(text);
  return chars.length > 48 ? chars.slice(0, 47).join('') + '…' : text || '未命名音频';
}

function openLibrary() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    let blocked = false;
    request.onupgradeneeded = () => request.result.createObjectStore('tracks', { keyPath: 'id' });
    request.onerror = reject;
    request.onblocked = () => { blocked = true; reject(); };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      if (blocked) db.close();
      else resolve(db);
    };
  });
}

// A successful request can still be rolled back (e.g. quota exceeded at commit).
function transact(db, operation, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('tracks', operation === 'getAll' ? 'readonly' : 'readwrite');
    const store = tx.objectStore('tracks');
    const request = operation === 'getAll' ? store.getAll() : store[operation](value);
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = reject;
  });
}

// The browser entry supplies Vite's asset URL. Tests can use a media double without a DOM.
export function createRadioPlayer({ defaultTrackUrl, debug = false, createAudio = () => new Audio() }) {
  const tracks = [{ id: 'default', title: '国际歌 - 唐朝 [侵删，仅供欣赏]', source: '默认内置', url: defaultTrackUrl }];
  const listeners = new Set();
  const probes = new Set();
  const audio = createAudio();
  let current = tracks[0], enabled = false, allowed = false, playing = false;
  let volume = .8, loopMode = 'list', status = '', playbackWarning = '', storageWarning = '';
  let db, disposed = false, playId = 0, addedAt = 0;
  const notify = () => { if (!disposed) for (const fn of listeners) fn(); };
  const report = message => { status = message; notify(); };
  if (!debug) {
    try {
      const prefs = JSON.parse(localStorage.getItem(PREFS_KEY));
      if (Number.isFinite(prefs?.volume)) volume = Math.max(0, Math.min(1, prefs.volume));
      if (prefs?.loopMode === 'single') loopMode = 'single';
    } catch { /* Private browsing may disable preferences. */ }
  }

  function savePrefs() {
    if (!debug) {
      try { localStorage.setItem(PREFS_KEY, JSON.stringify({ volume, loopMode })); }
      catch { storageWarning = '设置仅在本次会话生效'; }
    }
    notify();
  }

  function localTrack(row, url) {
    return { id: row.id, title: row.title, source: '本地导入', custom: true, url };
  }

  async function restore() {
    if (debug) return;
    try {
      const connection = await openLibrary();
      if (disposed) { connection.close(); return; }
      db = connection;
      const rows = await transact(db, 'getAll');
      if (disposed) return;
      // Keep imports made while the database was opening after the restored songs.
      let index = 1;
      for (const row of rows.sort((a, b) => a.addedAt - b.addedAt)) {
        if (!(row.blob instanceof Blob) || !row.blob.size) continue;
        tracks.splice(index++, 0, localTrack(row, URL.createObjectURL(row.blob)));
        addedAt = Math.max(addedAt, Number(row.addedAt) || 0);
      }
    } catch { storageWarning = '本地曲库不可用，导入仅在本次会话有效'; }
    notify();
  }
  const ready = restore();

  async function persist(operation, value) {
    if (debug) return;
    await ready;
    if (!db || disposed) return;
    try { await transact(db, operation, value); }
    catch {
      storageWarning = operation === 'delete' ? '本机删除失败，刷新后曲目可能恢复' : '本机保存失败，导入仅在本次会话有效';
      notify();
    }
  }

  function resetMedia(el) {
    el.pause();
    el.removeAttribute('src');
    el.load();
  }
  function failPlayback(error) {
    if (disposed) return;
    enabled = playing = false;
    playId++;
    audio.pause();
    playbackWarning = error?.name === 'NotAllowedError' ? '请再次点击播放以允许浏览器发声' : '无法播放此曲，文件可能损坏或格式不受支持';
    notify();
  }
  function syncPlayback() {
    const play = enabled && allowed && !disposed;
    if (playing === play) return;
    playing = play;
    const id = ++playId;
    if (!play) { audio.pause(); return; }
    if (audio.error) audio.load();
    try {
      audio.play().catch(error => {
        // Changing tracks or pausing cancels pending play promises.
        if (id === playId) failPlayback(error);
      });
    } catch (error) { failPlayback(error); }
  }
  function setEnabled(value) {
    if (disposed) return;
    if (value) playbackWarning = '';
    enabled = !!value;
    syncPlayback();
    notify();
  }
  function select(index, autoplay = true) {
    if (!Number.isInteger(index) || !tracks[index] || disposed) return false;
    const track = tracks[index];
    if (track !== current) {
      ++playId;
      playing = false;
      audio.pause();
      current = track;
      audio.src = track.url;
    } else audio.currentTime = 0; // Explicit selection/skip restarts even a one-song list.
    status = '';
    setEnabled(autoplay);
    return true;
  }
  function skip(delta) {
    return select((tracks.indexOf(current) + tracks.length + delta) % tracks.length);
  }
  function ended() {
    if (!enabled || !audio.ended) return;
    playing = false;
    skip(loopMode === 'list' ? 1 : 0);
  }
  function mediaError() { if (audio.error) failPlayback(audio.error); }
  audio.addEventListener('ended', ended);
  audio.addEventListener('error', mediaError);
  audio.preload = 'metadata';
  audio.src = current.url;

  // Check one file at a time, without decoding the entire playlist into PCM.
  function probe(url) {
    return new Promise(resolve => {
      const el = createAudio();
      const cancel = () => finish(false);
      const loaded = () => finish(Number.isFinite(el.duration) && el.duration > 0);
      const timer = setTimeout(cancel, 12000);
      function finish(valid) {
        clearTimeout(timer);
        probes.delete(cancel);
        el.removeEventListener('loadedmetadata', loaded);
        el.removeEventListener('error', cancel);
        resetMedia(el);
        if (!valid) URL.revokeObjectURL(url);
        resolve(valid);
      }
      probes.add(cancel);
      el.addEventListener('loadedmetadata', loaded);
      el.addEventListener('error', cancel);
      el.preload = 'metadata';
      el.src = url;
    });
  }
  async function importFiles(files) {
    let count = 0, rejected = 0;
    report('正在检查音频…');
    for (const file of Array.from(files)) {
      if (disposed) break;
      if (!isAudioFile(file)) { rejected++; continue; }
      let url;
      try {
        url = URL.createObjectURL(file);
        if (!await probe(url)) { rejected++; continue; }
      } catch {
        if (url) URL.revokeObjectURL(url);
        rejected++;
        continue;
      }
      if (disposed) { URL.revokeObjectURL(url); break; }
      addedAt = Math.max(addedAt + 1, Date.now());
      const row = { id: `${addedAt}-${Math.random().toString(36).slice(2)}`, blob: file,
        name: file.name || '本地音频', title: trackTitle(file.name), addedAt };
      tracks.push(localTrack(row, url));
      persist('put', row);
      if (!count++) select(tracks.length - 1);
      else notify();
    }
    if (!disposed) report(`已导入 ${count} 首` + (rejected ? ` · 跳过 ${rejected} 个非音频、损坏或不支持的文件` : ''));
    return count;
  }
  function remove(index) {
    const track = tracks[index];
    if (disposed || !Number.isInteger(index) || !track?.custom) return false;
    tracks.splice(index, 1);
    if (track === current) select(index % tracks.length, enabled);
    URL.revokeObjectURL(track.url);
    persist('delete', track.id);
    report('已从歌单删除');
    return true;
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    enabled = playing = false;
    ++playId;
    listeners.clear();
    audio.removeEventListener('ended', ended);
    audio.removeEventListener('error', mediaError);
    resetMedia(audio);
    for (const cancel of probes) cancel();
    for (const track of tracks) if (track.custom) URL.revokeObjectURL(track.url);
    db?.close();
  }
  return {
    audio, ready, dispose, select, setEnabled, importFiles, remove,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    get current() { return current; },
    get count() { return tracks.length; },
    get enabled() { return enabled; },
    get volume() { return volume; },
    get loopMode() { return loopMode; },
    setAllowed(value) { allowed = value; syncPlayback(); },
    next: () => skip(1), prev: () => skip(-1),
    seek(seconds) {
      if (Number.isFinite(seconds) && Number.isFinite(audio.duration))
        audio.currentTime = Math.min(audio.duration, Math.max(0, seconds));
    },
    setVolume(value) {
      if (!Number.isFinite(value)) return;
      volume = Math.min(1, Math.max(0, value));
      savePrefs();
    },
    setLoopMode(value) { loopMode = value === 'single' ? 'single' : 'list'; savePrefs(); },
    getState() {
      return {
        index: tracks.indexOf(current), title: current.title, source: current.source, enabled, volume, loopMode,
        trackCount: tracks.length, playing: playing && !audio.paused,
        currentTime: audio.currentTime || 0, duration: Number.isFinite(audio.duration) ? audio.duration : 0,
        status: [playbackWarning, status, storageWarning].filter(Boolean).join(' · '),
        tracks: tracks.map(({ id, title, source, custom = false }) => ({ id, title, source, custom }))
      };
    }
  };
}
