// Browser-native WebRTC DataChannel star-topology P2P room for 8-Player Pelican Express,
// with automatic seamless Cloud-Relay fallback for Symmetric 4G/5G NAT / strict firewalls.
// - Primary path: real WebRTC DataChannel (reliable `ctrl` + fast zero-retransmit `state`)
//   using verified Mainland China & global STUN servers + Vanilla-ICE SDP candidate bundling.
// - Automatic fallback: if WebRTC ICE fails or times out (e.g. mobile Symmetric 5G NAT),
//   automatically upgrades that peer to 8 Hz compact relay over the already-connected TLS
//   signaling channel so Phone <-> PC ALWAYS connects with zero self-hosted server!

import {
  MULTI_MAX_PLAYERS,
  MULTI_ROW_SPACING_M,
  compareStandings,
  sanitizePlayerName
} from '../gameplay/multiplayerExpress.js';
import { createHybridSignaling } from './p2pSignaling.js';

export const DEFAULT_ICE_SERVERS = Object.freeze([
  { urls: 'stun:stun.chat.bilibili.com:3478' },
  { urls: 'stun:stun.hitv.com:3478' },
  { urls: 'stun:stun.nextcloud.com:443' },
  { urls: 'stun:stun.freeswitch.org:3478' },
  { urls: 'stun:stun.l.google.com:19302' }
]);

const CODE_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const ICE_GATHER_WAIT_MS = 950;
const P2P_FALLBACK_TIMEOUT_MS = 4500;
const P2P_SEND_INTERVAL_MS = 62;    // ~16 Hz direct WebRTC DataChannel
const RELAY_SEND_INTERVAL_MS = 125; // ~8 Hz smooth cloud relay (matches 100ms interpolation buffer)

export function generateP2pRoomCode(length = 5) {
  let out = '';
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    for (let i = 0; i < length; i++) out += CODE_CHARS[bytes[i] % CODE_CHARS.length];
    return out;
  }
  for (let i = 0; i < length; i++) out += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return out;
}

export function sanitizeRoomCode(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

export function buildInviteUrl(roomCode, loc = typeof window !== 'undefined' ? window.location : null) {
  const code = sanitizeRoomCode(roomCode);
  if (!code || !loc || (loc.protocol !== 'http:' && loc.protocol !== 'https:')) return '';
  try {
    const url = new URL(loc.href);
    url.searchParams.delete('debug');
    url.searchParams.delete('ws');
    url.searchParams.delete('room');
    url.searchParams.set('p2p', code);
    return url.toString();
  } catch {
    return '';
  }
}

export function parseInviteParams(search = typeof window !== 'undefined' ? window.location.search : '') {
  const params = new URLSearchParams(search || '');
  return {
    p2pCode: sanitizeRoomCode(params.get('p2p')),
    wsUrl: (params.get('ws') || '').trim(),
    wsRoom: sanitizeRoomCode(params.get('room'))
  };
}

function makePeerId() {
  return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

// Wait briefly for ICE gathering so public srflx candidates are bundled right inside
// the OFFER / ANSWER SDP (dramatically reducing trickle-ICE drops over public MQTT).
function waitForIceBundle(pc, maxMs = ICE_GATHER_WAIT_MS) {
  if (!pc || pc.iceGatheringState === 'complete' || maxMs <= 0) return Promise.resolve();
  return new Promise(resolve => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (typeof pc.removeEventListener === 'function') {
        pc.removeEventListener('icegatheringstatechange', onState);
      }
      resolve();
    };
    const onState = () => {
      if (pc.iceGatheringState === 'complete') finish();
    };
    const timer = setTimeout(finish, maxMs);
    if (typeof pc.addEventListener === 'function') {
      pc.addEventListener('icegatheringstatechange', onState);
    }
  });
}

export function createP2pRoom({
  onRoomState = () => {},
  onMatchStart = () => {},
  onRemoteState = () => {},
  onMatchResult = () => {},
  onStatus = () => {},
  collectBotResults = () => [],
  iceServers = DEFAULT_ICE_SERVERS,
  iceGatherWaitMs = ICE_GATHER_WAIT_MS,
  p2pFallbackTimeoutMs = P2P_FALLBACK_TIMEOUT_MS,
  signalingFactory = createHybridSignaling,
  rtcFactory = cfg => new RTCPeerConnection(cfg)
} = {}) {
  let peerId = '';
  let active = false;
  let isHost = false;
  let roomCode = '';
  let inviteUrl = '';
  let mySlot = -1;
  let hostPeerId = '';
  let hostName = '房主01';
  let myGuestName = '骑手02';
  let roomWeatherKey = 'sunny';
  let roomFillBots = true;
  let matchStarted = false;
  let matchSettled = false;
  let signaling = null;
  let lastSendMs = 0;
  let pingTimer = null;
  let helloTimer = null;
  let guestFallbackTimer = null;
  let helloAttempts = 0;
  let signalStatus = { localReady: false, ready: false, failed: false, brokerUrl: '' };

  // Host owns slots 0..7; slot 0 is local host, slots 1..7 are guest peers.
  const hostSlots = new Array(MULTI_MAX_PLAYERS).fill(null);
  const guestByPeerId = new Map();

  // Guest owns a single RTCPeerConnection to host, or falls back seamlessly to cloud relay.
  let guestPc = null;
  let guestCtrl = null;
  let guestStateCh = null;
  let guestViaRelay = false;
  let guestIceQueue = [];
  let guestRemoteReady = false;
  let guestRttMs = -1;
  let latestRoomSnapshot = null;

  function safeSend(ch, obj) {
    if (!ch || ch.readyState !== 'open') return false;
    try { ch.send(JSON.stringify(obj)); return true; }
    catch { return false; }
  }

  function sendToGuest(entry, obj, reliable = true) {
    if (!entry || !entry.connected) return false;
    if (entry.viaRelay) {
      return Boolean(signaling?.send({ type: 'R_MSG', to: entry.id, payload: obj }));
    }
    const ch = reliable ? entry.ctrl : (entry.stateCh?.readyState === 'open' ? entry.stateCh : entry.ctrl);
    return safeSend(ch, obj);
  }

  function sendToHost(obj, reliable = true) {
    if (!active || isHost) return false;
    if (guestViaRelay) {
      return Boolean(signaling?.send({ type: 'R_MSG', to: hostPeerId, payload: obj }));
    }
    const ch = reliable ? guestCtrl : (guestStateCh?.readyState === 'open' ? guestStateCh : guestCtrl);
    return safeSend(ch, obj);
  }

  function hasAnyRelayedGuest() {
    for (let i = 1; i < MULTI_MAX_PLAYERS; i++) {
      if (hostSlots[i]?.connected && hostSlots[i]?.viaRelay) return true;
    }
    return false;
  }

  function buildHostSnapshot() {
    const players = hostSlots.filter(Boolean).map(p => ({
      slot: p.slot,
      id: p.id,
      name: p.name,
      connected: p.slot === 0 ? true : p.connected,
      viaRelay: p.slot === 0 ? false : Boolean(p.viaRelay),
      rttMs: p.slot === 0 ? 0 : p.rttMs
    }));
    const snap = {
      type: 'ROOM_STATE',
      transport: 'p2p',
      roomCode,
      inviteUrl,
      hostSlot: 0,
      mySlot: 0,
      started: matchStarted,
      weatherKey: roomWeatherKey,
      fillBots: roomFillBots,
      signalReady: signalStatus.ready,
      signalLocal: signalStatus.localReady,
      players
    };
    latestRoomSnapshot = snap;
    return snap;
  }

  function broadcastRoomState() {
    if (!isHost || !active) return;
    const snap = buildHostSnapshot();
    onRoomState(snap);
    for (let i = 1; i < MULTI_MAX_PLAYERS; i++) {
      const g = hostSlots[i];
      if (g && g.connected) {
        sendToGuest(g, { ...snap, mySlot: g.slot }, true);
      }
    }
  }

  function checkHostMatchComplete() {
    if (!isHost || !matchStarted || matchSettled) return;
    const humans = hostSlots.filter(Boolean);
    if (!humans.length || !humans.every(p => p.finished)) return;
    matchSettled = true;
    const humanRows = humans.map(p => ({
      slot: p.slot,
      id: p.id,
      name: p.name,
      tips: p.tips,
      deliveries: p.deliveries,
      runDistanceS: Number(p.runDistanceS.toFixed(1)),
      finished: true,
      finishReason: p.finishReason || 'timeout'
    }));
    const botRows = roomFillBots ? (collectBotResults() || []) : [];
    const results = [...humanRows, ...botRows].sort(compareStandings);
    for (let i = 1; i < MULTI_MAX_PLAYERS; i++) {
      const g = hostSlots[i];
      if (g && g.connected) sendToGuest(g, { type: 'MATCH_RESULT', results }, true);
    }
    onMatchResult(results);
  }

  function recordAuthoritativePacket(entry, packet) {
    if (!entry || !packet) return;
    entry.lastSeenMs = Date.now();
    const s = Number(packet.s);
    if (Number.isFinite(s)) entry.s = s;
    const lane = Number(packet.lane);
    if (Number.isFinite(lane)) entry.lane = lane;
    entry.tips = Math.max(0, Math.round(Number(packet.tips) || 0));
    entry.deliveries = Math.max(0, Math.trunc(Number(packet.deliveries) || 0));
    entry.integrity = Math.max(0, Math.min(100, Math.round(Number(packet.integrity) || 0)));
    entry.runDistanceS = Math.max(0, entry.s - (entry.slot < 4 ? 0 : -MULTI_ROW_SPACING_M));
    if (packet.finished && !entry.finished) {
      entry.finished = true;
      entry.finishReason = packet.finishReason || 'timeout';
    }
  }

  function relayPlayerState(fromSlot, packet, reliable = false) {
    const out = { type: 'PLAYER_STATE', packet: { ...packet, slot: fromSlot } };
    for (let i = 1; i < MULTI_MAX_PLAYERS; i++) {
      if (i === fromSlot) continue;
      const g = hostSlots[i];
      if (!g || !g.connected) continue;
      sendToGuest(g, out, reliable);
    }
  }

  function handleHostDataFromGuest(entry, data, reliable) {
    if (!active || !entry || !data || typeof data !== 'object') return;
    entry.lastSeenMs = Date.now();
    if (data.type === 'PONG' && Number.isFinite(data.ts)) {
      entry.rttMs = Math.max(1, Math.round(Date.now() - data.ts));
      if (!matchStarted) broadcastRoomState();
      return;
    }
    if (data.type === 'BYE') {
      cleanupGuestEntry(entry);
      return;
    }
    if ((data.type === 'STATE' || data.type === 'STATE_FINAL') && data.packet) {
      const pkt = { ...data.packet, slot: entry.slot };
      recordAuthoritativePacket(entry, pkt);
      onRemoteState(pkt);
      relayPlayerState(entry.slot, pkt, Boolean(reliable || pkt.finished || data.type === 'STATE_FINAL'));
      if (entry.finished) checkHostMatchComplete();
    }
  }

  function cleanupGuestEntry(entry) {
    if (!entry) return;
    guestByPeerId.delete(entry.id);
    if (entry.iceFlushTimer) { clearTimeout(entry.iceFlushTimer); entry.iceFlushTimer = null; }
    if (entry.pc) {
      try {
        entry.ctrl?.close();
        entry.stateCh?.close();
        entry.pc.onicecandidate = entry.pc.onconnectionstatechange = null;
        entry.pc.close();
      } catch { /* ignore */ }
      entry.pc = null;
    }
    entry.ctrl = null;
    entry.stateCh = null;
    entry.viaRelay = false;
    if (matchStarted && !matchSettled) {
      entry.connected = false;
      if (!entry.finished) {
        entry.finished = true;
        entry.finishReason = 'disconnect';
        const discPkt = {
          slot: entry.slot,
          t: 0,
          s: entry.s,
          lane: entry.lane,
          lean: 0,
          speedKmh: 0,
          airHeight: 0,
          tips: entry.tips,
          deliveries: entry.deliveries,
          integrity: entry.integrity,
          timeLeft: 0,
          finished: true,
          finishReason: 'disconnect'
        };
        relayPlayerState(entry.slot, discPkt, true);
        onRemoteState(discPkt);
        checkHostMatchComplete();
      }
      return;
    }
    if (hostSlots[entry.slot] === entry) hostSlots[entry.slot] = null;
    broadcastRoomState();
  }

  function handleHostRelayUpgrade(msg) {
    const gid = String(msg.from || '');
    if (!gid) return;
    if (matchStarted) {
      signaling?.send({ type: 'REJECT', to: gid, reason: '该房间比赛已开始' });
      return;
    }
    let entry = guestByPeerId.get(gid);
    if (!entry) {
      const openSlot = hostSlots.findIndex((p, idx) => idx > 0 && p === null);
      if (openSlot < 0) {
        signaling?.send({ type: 'REJECT', to: gid, reason: '房间已满（最多 8 人）' });
        return;
      }
      entry = {
        slot: openSlot,
        id: gid,
        name: sanitizePlayerName(msg.name, `骑手0${openSlot + 1}`),
        pc: null,
        ctrl: null,
        stateCh: null,
        connected: false,
        viaRelay: true,
        remoteReady: false,
        offerSent: true,
        localIceQueue: [],
        iceQueue: [],
        iceFlushTimer: null,
        rttMs: -1,
        lastSeenMs: Date.now(),
        s: openSlot < 4 ? 0 : -MULTI_ROW_SPACING_M,
        lane: openSlot % 4,
        tips: 0,
        deliveries: 0,
        integrity: 100,
        runDistanceS: 0,
        finished: false,
        finishReason: ''
      };
      hostSlots[openSlot] = entry;
      guestByPeerId.set(gid, entry);
    } else {
      // Tear down the stalled RTCPeerConnection cleanly while keeping the guest's slot!
      if (entry.iceFlushTimer) { clearTimeout(entry.iceFlushTimer); entry.iceFlushTimer = null; }
      if (entry.pc) {
        try {
          entry.pc.onicecandidate = entry.pc.onconnectionstatechange = null;
          entry.ctrl && (entry.ctrl.onopen = entry.ctrl.onclose = entry.ctrl.onmessage = null);
          entry.stateCh && (entry.stateCh.onopen = entry.stateCh.onclose = entry.stateCh.onmessage = null);
          entry.pc.close();
        } catch { /* ignore */ }
        entry.pc = null;
        entry.ctrl = null;
        entry.stateCh = null;
      }
      entry.viaRelay = true;
      entry.lastSeenMs = Date.now();
    }

    entry.connected = true;
    signaling?.send({ type: 'RELAY_ACK', to: gid, slot: entry.slot, hostName });
    onStatus(`好友 ${entry.name} 已通过云中继连通（${hostSlots.filter(Boolean).length}/8）`);
    broadcastRoomState();
  }

  async function handleHostHello(msg) {
    const gid = String(msg.from || '');
    if (!gid) return;
    if (guestByPeerId.has(gid)) return; // Already handshaking / connected
    if (matchStarted) {
      signaling?.send({ type: 'REJECT', to: gid, reason: '该房间比赛已开始' });
      return;
    }
    const openSlot = hostSlots.findIndex((p, idx) => idx > 0 && p === null);
    if (openSlot < 0) {
      signaling?.send({ type: 'REJECT', to: gid, reason: '房间已满（最多 8 人）' });
      return;
    }

    const pc = rtcFactory({ iceServers });
    const entry = {
      slot: openSlot,
      id: gid,
      name: sanitizePlayerName(msg.name, `骑手0${openSlot + 1}`),
      pc,
      ctrl: null,
      stateCh: null,
      connected: false,
      viaRelay: false,
      remoteReady: false,
      offerSent: false,
      localIceQueue: [],
      iceQueue: [],
      iceFlushTimer: null,
      rttMs: -1,
      lastSeenMs: Date.now(),
      s: openSlot < 4 ? 0 : -MULTI_ROW_SPACING_M,
      lane: openSlot % 4,
      tips: 0,
      deliveries: 0,
      integrity: 100,
      runDistanceS: 0,
      finished: false,
      finishReason: ''
    };
    hostSlots[openSlot] = entry;
    guestByPeerId.set(gid, entry);

    const ctrl = pc.createDataChannel('ctrl', { ordered: true });
    const stateCh = pc.createDataChannel('state', { ordered: false, maxRetransmits: 0 });
    entry.ctrl = ctrl;
    entry.stateCh = stateCh;

    ctrl.onopen = () => {
      if (!active || hostSlots[entry.slot] !== entry || entry.viaRelay) return;
      entry.connected = true;
      entry.lastSeenMs = Date.now();
      onStatus(`P2P 好友 ${entry.name} 已直连（${hostSlots.filter(Boolean).length}/8）`);
      broadcastRoomState();
    };
    ctrl.onclose = () => {
      if (active && hostSlots[entry.slot] === entry && !entry.viaRelay) cleanupGuestEntry(entry);
    };
    ctrl.onmessage = ev => {
      let data;
      try { data = JSON.parse(ev.data); } catch { return; }
      handleHostDataFromGuest(entry, data, true);
    };

    stateCh.onmessage = ev => {
      let data;
      try { data = JSON.parse(ev.data); } catch { return; }
      handleHostDataFromGuest(entry, data, false);
    };

    const flushHostIceBatch = () => {
      entry.iceFlushTimer = null;
      if (!active || !entry.offerSent || entry.viaRelay || !entry.localIceQueue.length) return;
      const batch = entry.localIceQueue.splice(0, entry.localIceQueue.length);
      signaling?.send({ type: 'ICE_BATCH', to: gid, candidates: batch });
    };

    pc.onicecandidate = ev => {
      if (!ev.candidate || !active || entry.viaRelay) return;
      const cand = ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate;
      if (entry.localIceQueue.length < 48) entry.localIceQueue.push(cand);
      if (entry.offerSent && !entry.iceFlushTimer) {
        entry.iceFlushTimer = setTimeout(flushHostIceBatch, 120);
      }
    };
    pc.onconnectionstatechange = () => {
      if (!active || entry.viaRelay) return;
      const st = pc.connectionState;
      // Do not immediately drop on pre-connect failure so guest has time to send RELAY_UPGRADE!
      if (st === 'closed' || (st === 'failed' && entry.connected)) {
        cleanupGuestEntry(entry);
      }
    };

    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitForIceBundle(pc, iceGatherWaitMs);
      if (!active || hostSlots[entry.slot] !== entry || entry.viaRelay) return;
      const finalOffer = pc.localDescription || offer;
      entry.localIceQueue.length = 0; // Candidates gathered so far are already inside finalOffer.sdp
      signaling?.send({
        type: 'OFFER',
        to: gid,
        slot: openSlot,
        hostName,
        sdp: { type: finalOffer.type, sdp: finalOffer.sdp }
      });
      entry.offerSent = true;
    } catch {
      cleanupGuestEntry(entry);
    }
  }

  async function handleHostAnswer(msg) {
    const entry = guestByPeerId.get(String(msg.from || ''));
    if (!entry || !entry.pc || entry.viaRelay || !msg.sdp) return;
    try {
      await entry.pc.setRemoteDescription(msg.sdp);
      entry.remoteReady = true;
      for (const c of entry.iceQueue) {
        try { await entry.pc.addIceCandidate(c); } catch { /* ignore */ }
      }
      entry.iceQueue.length = 0;
    } catch {
      // Wait for guest RELAY_UPGRADE instead of dropping immediately before start
      if (entry.connected) cleanupGuestEntry(entry);
    }
  }

  async function handleHostIce(msg) {
    const entry = guestByPeerId.get(String(msg.from || ''));
    if (!entry || !entry.pc || entry.viaRelay) return;
    const list = Array.isArray(msg.candidates) ? msg.candidates : (msg.candidate ? [msg.candidate] : []);
    for (const cand of list) {
      if (!cand) continue;
      if (entry.remoteReady) {
        try { await entry.pc.addIceCandidate(cand); } catch { /* ignore */ }
      } else if (entry.iceQueue.length < 48) {
        entry.iceQueue.push(cand);
      }
    }
  }

  function handleGuestPayload(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'PING') {
      sendToHost({ type: 'PONG', ts: msg.ts }, true);
      return;
    }
    if (msg.type === 'BYE') {
      onStatus('房主已解散房间');
      disconnect(true);
      return;
    }
    if (msg.type === 'ROOM_STATE') {
      mySlot = Number.isInteger(msg.mySlot) ? msg.mySlot : mySlot;
      latestRoomSnapshot = { ...msg, transport: 'p2p', roomCode, inviteUrl, mySlot, viaRelay: guestViaRelay };
      onRoomState(latestRoomSnapshot);
      const count = Array.isArray(msg.players) ? msg.players.length : 1;
      const modeTag = guestViaRelay ? '云中继直通' : 'P2P 已直连';
      onStatus(`${modeTag} · 房间 ${roomCode}（${count}/8 人，等待房主开赛）`);
      return;
    }
    if (msg.type === 'MATCH_START') {
      matchStarted = true;
      matchSettled = false;
      if (!guestViaRelay) {
        // Direct P2P active: drop signaling cleanly so gameplay is 100% peer-to-peer.
        signaling?.close();
        signaling = null;
      }
      onMatchStart({
        roomCode: msg.roomCode || roomCode,
        roomSeed: msg.roomSeed,
        weatherKey: msg.weatherKey,
        fillBots: msg.fillBots !== false,
        roster: msg.roster || [],
        mySlot
      });
      return;
    }
    if (msg.type === 'PLAYER_STATE' && msg.packet) {
      onRemoteState(msg.packet);
      return;
    }
    if (msg.type === 'MATCH_RESULT' && Array.isArray(msg.results)) {
      matchSettled = true;
      onMatchResult(msg.results);
    }
  }

  function upgradeGuestToRelay(reasonText = '对称 NAT 受限，已自动切换云中继直通…') {
    if (!active || isHost || guestViaRelay || !signaling) return;
    if (guestFallbackTimer) { clearTimeout(guestFallbackTimer); guestFallbackTimer = null; }
    guestViaRelay = true;
    if (guestPc) {
      try {
        guestPc.onicecandidate = guestPc.onconnectionstatechange = guestPc.ondatachannel = null;
        if (guestCtrl) guestCtrl.onopen = guestCtrl.onclose = guestCtrl.onmessage = null;
        if (guestStateCh) guestStateCh.onopen = guestStateCh.onclose = guestStateCh.onmessage = null;
        guestPc.close();
      } catch { /* ignore */ }
      guestPc = null;
      guestCtrl = null;
      guestStateCh = null;
    }
    onStatus(reasonText);
    signaling.send({ type: 'RELAY_UPGRADE', to: hostPeerId, name: myGuestName });
  }

  async function handleGuestOffer(msg) {
    if (!active || isHost || guestPc || guestViaRelay) return;
    if (msg.to && msg.to !== peerId) return;
    if (helloTimer) { clearInterval(helloTimer); helloTimer = null; }
    hostPeerId = String(msg.from || '');
    mySlot = Number.isInteger(msg.slot) ? msg.slot : 1;
    onStatus(`已找到房间 ${roomCode}，正在进行 NAT 穿透直连…`);

    const pc = rtcFactory({ iceServers });
    guestPc = pc;
    guestRemoteReady = false;
    let guestAnswerSent = false;
    const guestLocalIceQueue = [];
    let guestIceFlushTimer = null;

    if (p2pFallbackTimeoutMs > 0) {
      guestFallbackTimer = setTimeout(() => {
        if (active && !guestViaRelay && guestCtrl?.readyState !== 'open') {
          upgradeGuestToRelay(`NAT 穿透超时，已自动切换云中继直通房间 ${roomCode}…`);
        }
      }, p2pFallbackTimeoutMs);
    }

    const maybeCloseGuestSignaling = () => {
      if (guestViaRelay) return;
      if (guestPc?.connectionState === 'connected' && guestCtrl?.readyState === 'open' && guestStateCh?.readyState === 'open') {
        if (guestFallbackTimer) { clearTimeout(guestFallbackTimer); guestFallbackTimer = null; }
        signaling?.close();
        signaling = null;
      }
    };

    pc.ondatachannel = ev => {
      const ch = ev.channel;
      if (!ch || guestViaRelay) return;
      if (ch.label === 'ctrl') {
        guestCtrl = ch;
        ch.onopen = () => {
          if (!active || guestViaRelay) return;
          if (guestFallbackTimer) { clearTimeout(guestFallbackTimer); guestFallbackTimer = null; }
          onStatus(`P2P 穿透成功！已直连房间 ${roomCode}`);
          maybeCloseGuestSignaling();
        };
        ch.onmessage = e => {
          try { handleGuestPayload(JSON.parse(e.data)); } catch { /* ignore */ }
        };
        ch.onclose = () => {
          if (active && !guestViaRelay) {
            onStatus('与 P2P 房主断开连接');
            disconnect(true);
          }
        };
      } else if (ch.label === 'state') {
        guestStateCh = ch;
        ch.onopen = () => { if (active && !guestViaRelay) maybeCloseGuestSignaling(); };
        ch.onmessage = e => {
          try {
            const data = JSON.parse(e.data);
            if (data?.type === 'PLAYER_STATE' && data.packet) onRemoteState(data.packet);
          } catch { /* ignore */ }
        };
      }
    };

    const flushGuestIceBatch = () => {
      guestIceFlushTimer = null;
      if (!active || !guestAnswerSent || guestViaRelay || !guestLocalIceQueue.length) return;
      const batch = guestLocalIceQueue.splice(0, guestLocalIceQueue.length);
      signaling?.send({ type: 'ICE_BATCH', to: hostPeerId, candidates: batch });
    };

    pc.onicecandidate = ev => {
      if (!ev.candidate || !active || guestViaRelay) return;
      const cand = ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate;
      if (guestLocalIceQueue.length < 48) guestLocalIceQueue.push(cand);
      if (guestAnswerSent && !guestIceFlushTimer) {
        guestIceFlushTimer = setTimeout(flushGuestIceBatch, 120);
      }
    };

    pc.onconnectionstatechange = () => {
      if (!active || guestViaRelay) return;
      const st = pc.connectionState;
      if (st === 'connected') {
        maybeCloseGuestSignaling();
      } else if (st === 'failed') {
        if (!matchStarted && signaling) {
          upgradeGuestToRelay(`移动网络/对称 NAT 受限，已自动切换云中继直通房间 ${roomCode}…`);
        } else {
          onStatus('P2P 连接已断开');
          disconnect(true);
        }
      } else if (st === 'closed') {
        if (active && !guestViaRelay) disconnect(true);
      }
    };

    try {
      await pc.setRemoteDescription(msg.sdp);
      guestRemoteReady = true;
      for (const c of guestIceQueue) {
        try { await pc.addIceCandidate(c); } catch { /* ignore */ }
      }
      guestIceQueue.length = 0;
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await waitForIceBundle(pc, iceGatherWaitMs);
      if (!active || guestViaRelay) return;
      const finalAnswer = pc.localDescription || answer;
      guestLocalIceQueue.length = 0; // Candidates gathered so far are bundled inside finalAnswer.sdp
      signaling?.send({
        type: 'ANSWER',
        to: hostPeerId,
        sdp: { type: finalAnswer.type, sdp: finalAnswer.sdp }
      });
      guestAnswerSent = true;
    } catch {
      if (!matchStarted && signaling) upgradeGuestToRelay(`P2P 握手受限，已自动切换云中继直通房间 ${roomCode}…`);
      else { onStatus('P2P 握手失败，请重试'); disconnect(true); }
    }
  }

  async function handleGuestIce(msg) {
    if (!active || isHost || guestViaRelay) return;
    if (msg.to && msg.to !== peerId) return;
    const list = Array.isArray(msg.candidates) ? msg.candidates : (msg.candidate ? [msg.candidate] : []);
    for (const cand of list) {
      if (!cand) continue;
      if (guestPc && guestRemoteReady) {
        try { await guestPc.addIceCandidate(cand); } catch { /* ignore */ }
      } else if (guestIceQueue.length < 48) {
        guestIceQueue.push(cand);
      }
    }
  }

  function disconnect(silent = false) {
    if (active && !isHost && guestViaRelay && hostPeerId) {
      signaling?.send({ type: 'R_MSG', to: hostPeerId, payload: { type: 'BYE' } });
    } else if (active && isHost) {
      for (let i = 1; i < MULTI_MAX_PLAYERS; i++) {
        const p = hostSlots[i];
        if (p?.connected) sendToGuest(p, { type: 'BYE' }, true);
      }
    }
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    if (helloTimer) { clearInterval(helloTimer); helloTimer = null; }
    if (guestFallbackTimer) { clearTimeout(guestFallbackTimer); guestFallbackTimer = null; }
    signaling?.close();
    signaling = null;
    for (let i = 0; i < MULTI_MAX_PLAYERS; i++) {
      const p = hostSlots[i];
      if (p) {
        if (p.iceFlushTimer) clearTimeout(p.iceFlushTimer);
        try { p.ctrl?.close(); p.stateCh?.close(); } catch { /* ignore */ }
        if (p.pc) {
          try { p.pc.onicecandidate = p.pc.onconnectionstatechange = null; p.pc.close(); } catch { /* ignore */ }
        }
      }
      hostSlots[i] = null;
    }
    guestByPeerId.clear();
    try { guestCtrl?.close(); guestStateCh?.close(); } catch { /* ignore */ }
    if (guestPc) {
      try { guestPc.onicecandidate = guestPc.onconnectionstatechange = guestPc.ondatachannel = null; guestPc.close(); } catch { /* ignore */ }
      guestPc = null;
    }
    guestCtrl = null;
    guestStateCh = null;
    guestViaRelay = false;
    guestIceQueue = [];
    guestRemoteReady = false;
    guestRttMs = -1;
    latestRoomSnapshot = null;
    active = false;
    isHost = false;
    matchStarted = false;
    matchSettled = false;
    roomCode = '';
    inviteUrl = '';
    mySlot = -1;
    hostPeerId = '';
    if (!silent) onStatus('已离开联机房间');
  }

  function createRoom({ name = '鹈鹕一号', weatherKey = 'sunny', fillBots = true, code = '', enableMqtt = true } = {}) {
    disconnect(true);
    if (typeof rtcFactory !== 'function' || (typeof RTCPeerConnection === 'undefined' && rtcFactory.toString().includes('RTCPeerConnection'))) {
      onStatus('当前浏览器不支持 WebRTC 联机');
      return null;
    }
    peerId = makePeerId();
    active = true;
    isHost = true;
    matchStarted = false;
    matchSettled = false;
    mySlot = 0;
    roomCode = sanitizeRoomCode(code) || generateP2pRoomCode(5);
    inviteUrl = buildInviteUrl(roomCode);
    hostName = sanitizePlayerName(name, '房主01');
    roomWeatherKey = weatherKey || 'sunny';
    roomFillBots = fillBots !== false;
    signalStatus = { localReady: false, ready: false, failed: false, brokerUrl: '' };

    hostSlots[0] = {
      slot: 0,
      id: peerId,
      name: hostName,
      connected: true,
      viaRelay: false,
      rttMs: 0,
      lastSeenMs: Date.now(),
      s: 0,
      lane: 0,
      tips: 0,
      deliveries: 0,
      integrity: 100,
      runDistanceS: 0,
      finished: false,
      finishReason: ''
    };

    onStatus(`正在开启房间 ${roomCode}…`);
    signaling = signalingFactory({
      roomCode,
      peerId,
      enableMqtt,
      onMessage(msg) {
        if (!active || !isHost) return;
        if (msg.to && msg.to !== peerId) return;
        if (msg.type === 'HELLO') handleHostHello(msg);
        else if (msg.type === 'ANSWER') handleHostAnswer(msg);
        else if (msg.type === 'ICE' || msg.type === 'ICE_BATCH') handleHostIce(msg);
        else if (msg.type === 'RELAY_UPGRADE') handleHostRelayUpgrade(msg);
        else if (msg.type === 'R_MSG') {
          const entry = guestByPeerId.get(String(msg.from || ''));
          if (entry && entry.viaRelay) handleHostDataFromGuest(entry, msg.payload, true);
        }
      },
      onStatus(st) {
        signalStatus = st;
        if (!active) return;
        if (st.ready) {
          onStatus(`房间 ${roomCode} 已就绪（支持手机↔电脑跨网直连/自动云中继）· 发房间码给好友`);
        } else if (st.failed) {
          onStatus(`房间 ${roomCode} 仅同设备标签页可用（公网信令未连通）`);
        } else {
          onStatus(`房间 ${roomCode} 正在连接跨网信令…`);
        }
        broadcastRoomState();
      }
    });

    pingTimer = setInterval(() => {
      if (!active || !isHost) return;
      const now = Date.now();
      for (let i = 1; i < MULTI_MAX_PLAYERS; i++) {
        const g = hostSlots[i];
        if (!g || !g.connected) continue;
        if (!matchStarted) {
          sendToGuest(g, { type: 'PING', ts: now }, true);
        } else if (g.viaRelay && !g.finished && now - g.lastSeenMs > 14000) {
          cleanupGuestEntry(g);
        }
      }
    }, 2500);

    broadcastRoomState();
    return { roomCode, inviteUrl, slot: 0 };
  }

  function joinRoom({ roomCode: rawCode, name = '骑手02', enableMqtt = true } = {}) {
    const code = sanitizeRoomCode(rawCode);
    if (!code) {
      onStatus('请输入有效的房间码');
      return false;
    }
    disconnect(true);
    peerId = makePeerId();
    active = true;
    isHost = false;
    matchStarted = false;
    matchSettled = false;
    roomCode = code;
    inviteUrl = buildInviteUrl(code);
    mySlot = -1;
    helloAttempts = 0;
    myGuestName = sanitizePlayerName(name, '骑手02');
    onStatus(`正在寻找房间 ${code}…`);

    const sendHello = () => {
      if (!active || guestPc || guestViaRelay) return;
      helloAttempts++;
      signaling?.send({ type: 'HELLO', name: myGuestName });
      if (helloAttempts >= 10 && !guestPc && !guestViaRelay) {
        if (helloTimer) { clearInterval(helloTimer); helloTimer = null; }
        onStatus(`未找到房间 ${code}，请确认房主仍在房间大厅且房间码无误`);
        disconnect(true);
      }
    };

    signaling = signalingFactory({
      roomCode: code,
      peerId,
      enableMqtt,
      onMessage(msg) {
        if (!active || isHost) return;
        if (msg.to && msg.to !== peerId) return;
        if (msg.type === 'REJECT') {
          onStatus(msg.reason || '无法加入该房间');
          disconnect(true);
        } else if (msg.type === 'OFFER') {
          handleGuestOffer(msg);
        } else if (msg.type === 'ICE' || msg.type === 'ICE_BATCH') {
          handleGuestIce(msg);
        } else if (msg.type === 'RELAY_ACK') {
          if (guestFallbackTimer) { clearTimeout(guestFallbackTimer); guestFallbackTimer = null; }
          mySlot = Number.isInteger(msg.slot) ? msg.slot : mySlot;
          onStatus(`云中继已直通房间 ${code}（手机/复杂网络稳定模式）`);
        } else if (msg.type === 'R_MSG' && guestViaRelay) {
          handleGuestPayload(msg.payload);
        }
      },
      onStatus(st) {
        signalStatus = st;
        if (!active || guestPc || guestViaRelay) return;
        if (st.ready) sendHello();
      }
    });

    sendHello();
    helloTimer = setInterval(sendHello, 1100);
    return true;
  }

  function startMatch({ weatherKey, fillBots } = {}) {
    if (!active || !isHost || matchStarted) return false;
    matchStarted = true;
    matchSettled = false;
    if (weatherKey) roomWeatherKey = weatherKey;
    if (typeof fillBots === 'boolean') roomFillBots = fillBots;

    // Purge any half-open guests before starting
    for (let i = 1; i < MULTI_MAX_PLAYERS; i++) {
      const g = hostSlots[i];
      if (g && !g.connected) {
        if (g.iceFlushTimer) clearTimeout(g.iceFlushTimer);
        try { g.pc?.close(); } catch { /* ignore */ }
        guestByPeerId.delete(g.id);
        hostSlots[i] = null;
      }
    }

    // Close signaling ONLY if every guest succeeded with direct WebRTC P2P!
    // If any guest is using Cloud Relay (e.g. mobile Symmetric 5G NAT), keep signaling open for relay.
    if (!hasAnyRelayedGuest()) {
      if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
      signaling?.close();
      signaling = null;
    }

    const roomSeed = ((Math.random() * 0xffffffff) >>> 0) || 1;
    const roster = hostSlots.filter(Boolean).map(p => ({
      slot: p.slot,
      id: p.id,
      name: p.name,
      isBot: false
    }));
    const payload = {
      type: 'MATCH_START',
      roomCode,
      roomSeed,
      weatherKey: roomWeatherKey,
      fillBots: roomFillBots,
      roster
    };
    for (let i = 1; i < MULTI_MAX_PLAYERS; i++) {
      const g = hostSlots[i];
      if (g && g.connected) sendToGuest(g, payload, true);
    }
    onMatchStart({ ...payload, mySlot: 0 });
    return true;
  }

  function sendState(packet, force = false) {
    if (!active || !matchStarted || !packet) return;
    const now = performance.now ? performance.now() : Date.now();
    const minGap = (guestViaRelay || (isHost && hasAnyRelayedGuest())) ? RELAY_SEND_INTERVAL_MS : P2P_SEND_INTERVAL_MS;
    if (!force && !packet.finished && now - lastSendMs < minGap) return;
    lastSendMs = now;

    if (isHost) {
      const hostEntry = hostSlots[0];
      const pkt = { ...packet, slot: 0 };
      recordAuthoritativePacket(hostEntry, pkt);
      relayPlayerState(0, pkt, Boolean(force || packet.finished));
      if (hostEntry.finished) checkHostMatchComplete();
    } else {
      const reliable = Boolean(force || packet.finished);
      const msg = { type: reliable ? 'STATE_FINAL' : 'STATE', packet };
      sendToHost(msg, reliable);
    }
  }

  function getInfo() {
    return {
      active,
      isHost,
      roomCode,
      inviteUrl,
      mySlot,
      started: matchStarted,
      viaRelay: guestViaRelay || (isHost && hasAnyRelayedGuest()),
      rttMs: guestRttMs,
      signalStatus,
      room: latestRoomSnapshot
    };
  }

  return {
    createRoom,
    joinRoom,
    startMatch,
    sendState,
    disconnect,
    getInfo
  };
}
