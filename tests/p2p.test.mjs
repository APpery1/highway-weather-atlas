import test from 'node:test';
import assert from 'node:assert/strict';

import {
  encodeRemainingLength,
  decodeRemainingLength,
  encodeMqttConnect,
  encodeMqttSubscribe,
  encodeMqttPublish,
  encodeMqttPingreq,
  encodeMqttDisconnect,
  createMqttPacketParser
} from '../src/net/p2pSignaling.js';
import {
  generateP2pRoomCode,
  sanitizeRoomCode,
  buildInviteUrl,
  parseInviteParams,
  createP2pRoom
} from '../src/net/p2pRoom.js';

test('1. Pure-JS MQTT 3.1.1 codec encodes & parses multi-byte SDP payloads across fragmented chunks', () => {
  for (const len of [0, 1, 127, 128, 16383, 16384, 65535]) {
    const enc = encodeRemainingLength(len);
    const dec = decodeRemainingLength(new Uint8Array(enc), 0);
    assert.equal(dec.length, len);
    assert.equal(dec.nextOffset, enc.length);
  }

  const conn = encodeMqttConnect('hwa_test_1', 30);
  assert.equal(conn[0], 0x10);
  const sub = encodeMqttSubscribe(1, 'highway-atlas/p2p/v1/AB23C');
  assert.equal(sub[0], 0x82);
  assert.deepEqual(Array.from(encodeMqttPingreq()), [0xc0, 0x00]);
  assert.deepEqual(Array.from(encodeMqttDisconnect()), [0xe0, 0x00]);

  const bigSdp = JSON.stringify({
    type: 'OFFER',
    from: 'p_host',
    name: '鹈鹕房主',
    sdp: { type: 'offer', sdp: 'v=0\r\n' + 'a=candidate:1 1 udp 2122260223 192.168.1.2 54321 typ host\r\n'.repeat(25) }
  });
  const pub = encodeMqttPublish('highway-atlas/p2p/v1/K7M9P', bigSdp);
  assert.ok(pub.length > 1000, 'large SDP payload should use multi-byte remaining length');

  const connack = new Uint8Array([0x20, 0x02, 0x00, 0x00]);
  const suback = new Uint8Array([0x90, 0x03, 0x00, 0x01, 0x00]);
  const pingresp = new Uint8Array([0xd0, 0x00]);
  const stream = new Uint8Array(connack.length + suback.length + pub.length + pingresp.length);
  let off = 0;
  for (const part of [connack, suback, pub, pingresp]) { stream.set(part, off); off += part.length; }

  const parsed = [];
  const push = createMqttPacketParser(pkt => parsed.push(pkt));
  // Feed in tiny uneven chunks to exercise partial header & payload reassembly
  for (let i = 0; i < stream.length; i += 7) {
    push(stream.subarray(i, Math.min(stream.length, i + 7)));
  }

  assert.equal(parsed.length, 4);
  assert.deepEqual(parsed[0], { type: 'CONNACK', returnCode: 0 });
  assert.deepEqual(parsed[1], { type: 'SUBACK' });
  assert.equal(parsed[2].type, 'PUBLISH');
  assert.equal(parsed[2].topic, 'highway-atlas/p2p/v1/K7M9P');
  assert.equal(parsed[2].payload, bigSdp);
  assert.deepEqual(parsed[3], { type: 'PINGRESP' });
});

test('2. Room code generator, invite URL builder & URL query parser', () => {
  const code = generateP2pRoomCode(5);
  assert.match(code, /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{5}$/);
  assert.equal(sanitizeRoomCode(' a-b_1 2 '), 'AB12');

  const url = buildInviteUrl(code, { protocol: 'https:', href: 'https://example.com/highway/?debug=1&room=OLD' });
  assert.equal(url, `https://example.com/highway/?p2p=${code}`);
  assert.equal(buildInviteUrl(code, { protocol: 'file:', href: 'file:///D:/index.html' }), '');

  const parsed = parseInviteParams(`?p2p=${code.toLowerCase()}&ws=wss://relay.test&room=xy99`);
  assert.equal(parsed.p2pCode, code);
  assert.equal(parsed.wsUrl, 'wss://relay.test');
  assert.equal(parsed.wsRoom, 'XY99');
});

// Deterministic in-memory mock RTCPeerConnection + RTCDataChannel pair for unit testing star topology
function createMockRtcEnvironment() {
  const pcs = [];
  class MockChannel {
    constructor(label) {
      this.label = label;
      this.readyState = 'connecting';
      this.peer = null;
      this.onopen = null;
      this.onmessage = null;
      this.onclose = null;
    }
    send(data) {
      if (this.readyState !== 'open' || !this.peer || this.peer.readyState !== 'open') return;
      const target = this.peer;
      queueMicrotask(() => { target.onmessage?.({ data }); });
    }
    close() {
      if (this.readyState === 'closed') return;
      this.readyState = 'closed';
      this.onclose?.();
      if (this.peer && this.peer.readyState !== 'closed') {
        this.peer.readyState = 'closed';
        this.peer.onclose?.();
      }
    }
  }

  class MockPeerConnection {
    constructor() {
      this.id = pcs.length;
      pcs.push(this);
      this.connectionState = 'new';
      this.channels = [];
      this.remotePc = null;
      this.onicecandidate = null;
      this.ondatachannel = null;
      this.onconnectionstatechange = null;
    }
    createDataChannel(label) {
      const ch = new MockChannel(label);
      this.channels.push(ch);
      return ch;
    }
    async createOffer() {
      return { type: 'offer', sdp: `mock-offer:${this.id}` };
    }
    async setLocalDescription(desc) {
      this.localDescription = desc;
      queueMicrotask(() => {
        this.onicecandidate?.({ candidate: { candidate: `mock-ice:${this.id}` } });
      });
    }
    async setRemoteDescription(desc) {
      this.remoteDescription = desc;
      const remoteId = Number(String(desc.sdp || '').split(':')[1]);
      const other = pcs[remoteId];
      if (other) {
        this.remotePc = other;
        other.remotePc = this;
        if (desc.type === 'answer') {
          this.connectionState = 'connected';
          other.connectionState = 'connected';
          this.onconnectionstatechange?.();
          other.onconnectionstatechange?.();
          for (const hostCh of this.channels) {
            const guestCh = new MockChannel(hostCh.label);
            other.channels.push(guestCh);
            hostCh.peer = guestCh;
            guestCh.peer = hostCh;
            other.ondatachannel?.({ channel: guestCh });
            hostCh.readyState = 'open';
            guestCh.readyState = 'open';
            hostCh.onopen?.();
            guestCh.onopen?.();
          }
        }
      }
    }
    async createAnswer() {
      return { type: 'answer', sdp: `mock-answer:${this.id}` };
    }
    async addIceCandidate() {}
    close() {
      this.connectionState = 'closed';
      for (const ch of this.channels) ch.close();
      this.onconnectionstatechange?.();
    }
  }

  // Shared signaling bus per room
  const bus = new Map();
  let closedCount = 0;
  function signalingFactory({ roomCode, peerId, onMessage, onStatus }) {
    if (!bus.has(roomCode)) bus.set(roomCode, new Set());
    const peers = bus.get(roomCode);
    const node = { peerId, onMessage };
    peers.add(node);
    queueMicrotask(() => onStatus?.({ localReady: true, ready: true, failed: false, brokerUrl: 'mock://bus' }));
    return {
      send(msg) {
        const wrapped = { ...msg, from: peerId };
        for (const p of peers) {
          if (p.peerId !== peerId) queueMicrotask(() => p.onMessage(wrapped));
        }
        return true;
      },
      close() {
        if (peers.delete(node)) closedCount++;
      }
    };
  }

  return {
    rtcFactory: () => new MockPeerConnection(),
    signalingFactory,
    getClosedSignalingCount: () => closedCount
  };
}

test('3. Star-topology WebRTC P2P room: Host + 2 Guests join, race, relay 15Hz states, settle identically & handle disconnect', async () => {
  const env = createMockRtcEnvironment();
  const hostEvents = { rooms: [], starts: [], remotes: [], results: [] };
  const g1Events = { rooms: [], starts: [], remotes: [], results: [] };
  const g2Events = { rooms: [], starts: [], remotes: [], results: [] };

  const host = createP2pRoom({
    ...env,
    iceGatherWaitMs: 0,
    collectBotResults: () => [
      { slot: 3, id: 'bot-3', name: '海湾猎隼', tips: 1200, deliveries: 1, runDistanceS: 2100, finished: true, finishReason: 'timeout' }
    ],
    onRoomState: r => hostEvents.rooms.push(r),
    onMatchStart: s => hostEvents.starts.push(s),
    onRemoteState: p => hostEvents.remotes.push(p),
    onMatchResult: res => hostEvents.results.push(res)
  });

  const g1 = createP2pRoom({
    ...env,
    iceGatherWaitMs: 0,
    onRoomState: r => g1Events.rooms.push(r),
    onMatchStart: s => g1Events.starts.push(s),
    onRemoteState: p => g1Events.remotes.push(p),
    onMatchResult: res => g1Events.results.push(res)
  });

  const g2 = createP2pRoom({
    ...env,
    iceGatherWaitMs: 0,
    onRoomState: r => g2Events.rooms.push(r),
    onMatchStart: s => g2Events.starts.push(s),
    onRemoteState: p => g2Events.remotes.push(p),
    onMatchResult: res => g2Events.results.push(res)
  });

  const created = host.createRoom({ name: '房主鹈鹕', code: 'TEST8', weatherKey: 'dusk', fillBots: true });
  assert.equal(created.roomCode, 'TEST8');

  g1.joinRoom({ roomCode: 'TEST8', name: '穿透骑手1' });
  g2.joinRoom({ roomCode: 'TEST8', name: '穿透骑手2' });

  await new Promise(r => setTimeout(r, 40));

  const latestHostRoom = hostEvents.rooms.at(-1);
  assert.equal(latestHostRoom.players.length, 3, 'Host should see 3 connected P2P players');
  assert.equal(g1Events.rooms.at(-1).mySlot, 1);
  assert.equal(g2Events.rooms.at(-1).mySlot, 2);

  // Host starts race -> signaling must close on Host and Guests!
  assert.equal(host.startMatch({ weatherKey: 'dusk', fillBots: true }), true);
  await new Promise(r => setTimeout(r, 30));

  assert.equal(hostEvents.starts.length, 1);
  assert.equal(g1Events.starts.length, 1);
  assert.equal(g2Events.starts.length, 1);
  assert.equal(hostEvents.starts[0].roomSeed, g1Events.starts[0].roomSeed);
  assert.equal(hostEvents.starts[0].roomSeed, g2Events.starts[0].roomSeed);
  assert.ok(env.getClosedSignalingCount() >= 3, 'all 3 peers should close signaling once P2P race begins');

  // Guest 1 sends live state -> Host receives AND relays to Guest 2!
  g1.sendState({ s: 420, lane: 2, lean: -0.1, speedKmh: 190, airHeight: 0, tips: 680, deliveries: 1, integrity: 100, timeLeft: 32, finished: false, finishReason: '' }, true);
  await new Promise(r => setTimeout(r, 25));

  assert.ok(hostEvents.remotes.some(p => p.slot === 1 && p.tips === 680));
  assert.ok(g2Events.remotes.some(p => p.slot === 1 && p.tips === 680), 'Host must fan out Guest 1 state to Guest 2');

  // Guest 2 disconnects mid-race; Host & Guest 1 finish -> authoritative MATCH_RESULT must still fire!
  g2.disconnect(true);
  host.sendState({ s: 3200, lane: 0, lean: 0, speedKmh: 0, airHeight: 0, tips: 2450, deliveries: 2, integrity: 100, timeLeft: 0, finished: true, finishReason: 'timeout' }, true);
  g1.sendState({ s: 2900, lane: 1, lean: 0, speedKmh: 0, airHeight: 0, tips: 3100, deliveries: 2, integrity: 75, timeLeft: 0, finished: true, finishReason: 'timeout' }, true);

  await new Promise(r => setTimeout(r, 40));

  assert.equal(hostEvents.results.length, 1);
  assert.equal(g1Events.results.length, 1);
  assert.deepEqual(hostEvents.results[0], g1Events.results[0], 'Host and Guest must receive identical authoritative final standings');
  // Strict money-first ordering: Guest 1 (3100) > Host (2450) > Bot (1200) > Disconnected Guest 2 (0)
  assert.equal(hostEvents.results[0][0].slot, 1);
  assert.equal(hostEvents.results[0][0].tips, 3100);
  assert.equal(hostEvents.results[0][1].slot, 0);
  assert.equal(hostEvents.results[0][1].tips, 2450);
  assert.equal(hostEvents.results[0][2].slot, 3);
  assert.equal(hostEvents.results[0][3].finishReason, 'disconnect');

  host.disconnect(true);
  g1.disconnect(true);
});

test('4. Symmetric 5G NAT (WebRTC ICE failure) seamlessly falls back to Cloud Relay and completes full match', async () => {
  const env = createMockRtcEnvironment();
  // Override RTC factory so every ICE handshake fails immediately (simulating mobile Symmetric 5G NAT)
  const failingRtcFactory = () => ({
    connectionState: 'new',
    iceGatheringState: 'complete',
    createDataChannel: () => ({ label: 'ctrl', readyState: 'connecting', send() {}, close() {} }),
    async createOffer() { return { type: 'offer', sdp: 'v=0' }; },
    async createAnswer() { return { type: 'answer', sdp: 'v=0' }; },
    async setLocalDescription(d) { this.localDescription = d; },
    async setRemoteDescription() {
      queueMicrotask(() => {
        this.connectionState = 'failed';
        this.onconnectionstatechange?.();
      });
    },
    async addIceCandidate() {},
    close() { this.connectionState = 'closed'; }
  });

  const hostEvents = { rooms: [], starts: [], remotes: [], results: [] };
  const phoneEvents = { rooms: [], starts: [], remotes: [], results: [] };

  const pcHost = createP2pRoom({
    signalingFactory: env.signalingFactory,
    rtcFactory: failingRtcFactory,
    iceGatherWaitMs: 0,
    p2pFallbackTimeoutMs: 120,
    collectBotResults: () => [
      { slot: 2, id: 'bot-2', name: '赤兔急送', tips: 900, deliveries: 1, runDistanceS: 1700, finished: true, finishReason: 'timeout' }
    ],
    onRoomState: r => hostEvents.rooms.push(r),
    onMatchStart: s => hostEvents.starts.push(s),
    onRemoteState: p => hostEvents.remotes.push(p),
    onMatchResult: res => hostEvents.results.push(res)
  });

  const phoneGuest = createP2pRoom({
    signalingFactory: env.signalingFactory,
    rtcFactory: failingRtcFactory,
    iceGatherWaitMs: 0,
    p2pFallbackTimeoutMs: 120,
    onRoomState: r => phoneEvents.rooms.push(r),
    onMatchStart: s => phoneEvents.starts.push(s),
    onRemoteState: p => phoneEvents.remotes.push(p),
    onMatchResult: res => phoneEvents.results.push(res)
  });

  pcHost.createRoom({ name: '电脑房主', code: 'MOB5G', weatherKey: 'sunny', fillBots: true });
  phoneGuest.joinRoom({ roomCode: 'MOB5G', name: '手机5G骑手' });

  await new Promise(r => setTimeout(r, 80));

  // Even though WebRTC ICE failed immediately, both sides must be connected seamlessly via Cloud Relay!
  assert.equal(phoneGuest.getInfo().viaRelay, true);
  assert.equal(pcHost.getInfo().viaRelay, true);
  const roomSnap = hostEvents.rooms.at(-1);
  assert.equal(roomSnap.players.length, 2);
  assert.equal(roomSnap.players[1].viaRelay, true);

  // Start match -> both launch & exchange states over relay -> settle with identical rankings!
  assert.equal(pcHost.startMatch({ weatherKey: 'sunny', fillBots: true }), true);
  await new Promise(r => setTimeout(r, 40));

  assert.equal(hostEvents.starts.length, 1);
  assert.equal(phoneEvents.starts.length, 1);
  assert.equal(hostEvents.starts[0].roomSeed, phoneEvents.starts[0].roomSeed);

  phoneGuest.sendState({ s: 520, lane: 2, lean: 0.1, speedKmh: 180, airHeight: 0, tips: 1500, deliveries: 1, integrity: 100, timeLeft: 25, finished: false, finishReason: '' }, true);
  pcHost.sendState({ s: 490, lane: 0, lean: -0.05, speedKmh: 172, airHeight: 0, tips: 1100, deliveries: 1, integrity: 100, timeLeft: 25, finished: false, finishReason: '' }, true);
  await new Promise(r => setTimeout(r, 40));

  assert.ok(hostEvents.remotes.some(p => p.slot === 1 && p.tips === 1500));
  assert.ok(phoneEvents.remotes.some(p => p.slot === 0 && p.tips === 1100));

  // Both finish -> authoritative standings identical across PC and Phone!
  pcHost.sendState({ s: 2500, lane: 0, lean: 0, speedKmh: 0, airHeight: 0, tips: 2100, deliveries: 2, integrity: 100, timeLeft: 0, finished: true, finishReason: 'timeout' }, true);
  phoneGuest.sendState({ s: 3100, lane: 1, lean: 0, speedKmh: 0, airHeight: 0, tips: 2800, deliveries: 2, integrity: 75, timeLeft: 0, finished: true, finishReason: 'timeout' }, true);
  await new Promise(r => setTimeout(r, 50));

  assert.equal(hostEvents.results.length, 1);
  assert.equal(phoneEvents.results.length, 1);
  assert.deepEqual(hostEvents.results[0], phoneEvents.results[0]);
  assert.equal(hostEvents.results[0][0].name, '手机5G骑手');
  assert.equal(hostEvents.results[0][0].tips, 2800);

  pcHost.disconnect(true);
  phoneGuest.disconnect(true);
});
