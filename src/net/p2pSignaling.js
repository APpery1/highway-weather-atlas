// Zero-dependency dual-channel WebRTC signaling layer for Highway Weather Atlas.
// Combines:
//   1. BroadcastChannel (instant same-browser / same-device signaling, works offline)
//   2. Pure-JS MQTT 3.1.1 over WebSocket (cross-network Internet signaling via public brokers)
// Signaling is ONLY active during the short ~2s WebRTC handshake; once DataChannels open
// (or match starts), signaling disconnects cleanly so 100% of gameplay runs P2P.

const enc = new TextEncoder();
const dec = new TextDecoder();

export const DEFAULT_MQTT_BROKERS = Object.freeze([
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt'
]);

export function encodeRemainingLength(length) {
  const bytes = [];
  let x = Math.max(0, Math.trunc(length));
  do {
    let digit = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) digit |= 0x80;
    bytes.push(digit);
  } while (x > 0);
  return bytes;
}

export function decodeRemainingLength(buf, offset) {
  let mult = 1;
  let value = 0;
  let idx = offset;
  for (let i = 0; i < 4; i++) {
    if (idx >= buf.length) return null; // Need more bytes
    const byte = buf[idx++];
    value += (byte & 0x7f) * mult;
    if ((byte & 0x80) === 0) return { length: value, nextOffset: idx };
    mult *= 128;
  }
  return { length: -1, nextOffset: idx }; // Malformed
}

function encodeUtf8Field(str) {
  const bytes = enc.encode(str);
  const out = new Uint8Array(2 + bytes.length);
  out[0] = (bytes.length >> 8) & 0xff;
  out[1] = bytes.length & 0xff;
  out.set(bytes, 2);
  return out;
}

function concatBytes(...chunks) {
  let total = 0;
  for (let i = 0; i < chunks.length; i++) total += chunks[i].length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (let i = 0; i < chunks.length; i++) {
    out.set(chunks[i], pos);
    pos += chunks[i].length;
  }
  return out;
}

function buildPacket(headerByte, body) {
  const rem = encodeRemainingLength(body.length);
  const out = new Uint8Array(1 + rem.length + body.length);
  out[0] = headerByte;
  for (let i = 0; i < rem.length; i++) out[1 + i] = rem[i];
  out.set(body, 1 + rem.length);
  return out;
}

export function encodeMqttConnect(clientId, keepAliveSec = 30) {
  // MQTT 3.1.1 variable header: "MQTT" (len 4), level 4, clean session flag 0x02, keepAlive
  const proto = new Uint8Array([0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, 0x04, 0x02, (keepAliveSec >> 8) & 0xff, keepAliveSec & 0xff]);
  const cid = encodeUtf8Field(clientId);
  return buildPacket(0x10, concatBytes(proto, cid));
}

export function encodeMqttSubscribe(packetId, topic) {
  const pid = new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff]);
  const topicBytes = encodeUtf8Field(topic);
  const qos = new Uint8Array([0x00]); // QoS 0
  return buildPacket(0x82, concatBytes(pid, topicBytes, qos));
}

export function encodeMqttPublish(topic, payloadText) {
  const topicBytes = encodeUtf8Field(topic);
  const payloadBytes = enc.encode(payloadText);
  return buildPacket(0x30, concatBytes(topicBytes, payloadBytes));
}

export function encodeMqttPingreq() {
  return new Uint8Array([0xc0, 0x00]);
}

export function encodeMqttDisconnect() {
  return new Uint8Array([0xe0, 0x00]);
}

export function createMqttPacketParser(onPacket) {
  let buffer = new Uint8Array(0);

  return function push(chunk) {
    const incoming = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
    if (incoming.length === 0) return;
    buffer = buffer.length ? concatBytes(buffer, incoming) : incoming;

    while (buffer.length >= 2) {
      const header = buffer[0];
      const rem = decodeRemainingLength(buffer, 1);
      if (!rem) return; // Wait for remaining-length bytes
      if (rem.length < 0) {
        buffer = new Uint8Array(0);
        return;
      }
      const end = rem.nextOffset + rem.length;
      if (buffer.length < end) return; // Wait for full payload

      const type = header >> 4;
      const body = buffer.subarray(rem.nextOffset, end);
      buffer = end < buffer.length ? buffer.slice(end) : new Uint8Array(0);

      if (type === 2 && body.length >= 2) {
        onPacket({ type: 'CONNACK', returnCode: body[1] });
      } else if (type === 3 && body.length >= 2) {
        const qos = (header >> 1) & 0x03;
        const topicLen = (body[0] << 8) | body[1];
        let payloadStart = 2 + topicLen;
        if (payloadStart <= body.length) {
          const topic = dec.decode(body.subarray(2, payloadStart));
          if (qos > 0) payloadStart += 2; // Skip packet identifier if broker upgrades QoS
          const payload = payloadStart <= body.length ? dec.decode(body.subarray(payloadStart)) : '';
          onPacket({ type: 'PUBLISH', topic, payload });
        }
      } else if (type === 9) {
        onPacket({ type: 'SUBACK' });
      } else if (type === 13) {
        onPacket({ type: 'PINGRESP' });
      }
    }
  };
}

export function createMqttSignaling({
  roomCode,
  peerId,
  brokers = DEFAULT_MQTT_BROKERS,
  onMessage = () => {},
  onStateChange = () => {},
  wsFactory = (url, proto) => new WebSocket(url, proto)
} = {}) {
  const topic = `highway-atlas/p2p/v1/${String(roomCode || '').toUpperCase()}`;
  const clientId = `hwa_${String(peerId || '').slice(0, 12)}_${Math.random().toString(36).slice(2, 6)}`;
  let ws = null;
  let closed = false;
  let ready = false;
  let brokerIdx = 0;
  let activeBroker = '';
  let pingTimer = null;
  let connectTimer = null;
  const outbox = [];

  function clearTimers() {
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
  }

  function flushOutbox() {
    if (!ready || !ws || ws.readyState !== 1) return;
    while (outbox.length) {
      const text = outbox.shift();
      try { ws.send(encodeMqttPublish(topic, text)); } catch { /* ignore */ }
    }
  }

  function tryNextBroker() {
    if (closed) return;
    clearTimers();
    if (ws) {
      try { ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null; ws.close(); } catch { /* ignore */ }
      ws = null;
    }
    if (brokerIdx >= brokers.length) {
      ready = false;
      activeBroker = '';
      onStateChange({ ready: false, failed: true, brokerUrl: '' });
      return;
    }

    const url = brokers[brokerIdx++];
    activeBroker = url;
    onStateChange({ ready: false, failed: false, brokerUrl: url });

    let socket;
    try {
      socket = wsFactory(url, ['mqtt']);
      socket.binaryType = 'arraybuffer';
    } catch {
      tryNextBroker();
      return;
    }
    ws = socket;

    const parser = createMqttPacketParser(pkt => {
      if (closed || ws !== socket) return;
      if (pkt.type === 'CONNACK') {
        if (pkt.returnCode === 0) {
          try { socket.send(encodeMqttSubscribe(1, topic)); } catch { /* ignore */ }
        } else {
          tryNextBroker();
        }
      } else if (pkt.type === 'SUBACK') {
        if (!ready) {
          ready = true;
          clearTimeout(connectTimer);
          connectTimer = null;
          onStateChange({ ready: true, failed: false, brokerUrl: url });
          flushOutbox();
          pingTimer = setInterval(() => {
            if (ws && ws.readyState === 1) {
              try { ws.send(encodeMqttPingreq()); } catch { /* ignore */ }
            }
          }, 22000);
        }
      } else if (pkt.type === 'PUBLISH' && pkt.payload) {
        try {
          const msg = JSON.parse(pkt.payload);
          if (msg && msg.from !== peerId) onMessage(msg);
        } catch { /* ignore non-JSON traffic */ }
      }
    });

    connectTimer = setTimeout(() => {
      if (!ready && !closed && ws === socket) tryNextBroker();
    }, 5500);

    socket.onopen = () => {
      if (closed || ws !== socket) return;
      try { socket.send(encodeMqttConnect(clientId, 30)); }
      catch { tryNextBroker(); }
    };

    socket.onmessage = ev => {
      if (closed || ws !== socket) return;
      if (ev.data instanceof ArrayBuffer) {
        parser(new Uint8Array(ev.data));
      } else if (ev.data instanceof Uint8Array) {
        parser(ev.data);
      } else if (typeof Blob !== 'undefined' && ev.data instanceof Blob) {
        ev.data.arrayBuffer().then(buf => { if (!closed && ws === socket) parser(new Uint8Array(buf)); }).catch(() => {});
      }
    };

    socket.onerror = () => {
      if (!ready && !closed && ws === socket) tryNextBroker();
    };

    socket.onclose = () => {
      if (closed || ws !== socket) return;
      if (!ready) tryNextBroker();
      else {
        ready = false;
        clearTimers();
        onStateChange({ ready: false, failed: false, brokerUrl: '' });
      }
    };
  }

  tryNextBroker();

  return {
    send(msg) {
      if (closed) return false;
      const text = JSON.stringify(msg);
      if (ready && ws && ws.readyState === 1) {
        try { ws.send(encodeMqttPublish(topic, text)); return true; }
        catch { return false; }
      }
      if (outbox.length < 32) outbox.push(text);
      return true;
    },
    isReady() { return ready; },
    getBrokerUrl() { return activeBroker; },
    close() {
      if (closed) return;
      closed = true;
      ready = false;
      outbox.length = 0;
      clearTimers();
      if (ws) {
        try {
          if (ws.readyState === 1) ws.send(encodeMqttDisconnect());
          ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
          ws.close();
        } catch { /* ignore */ }
        ws = null;
      }
    }
  };
}

export function createBroadcastSignaling({ roomCode, peerId, onMessage = () => {} } = {}) {
  if (typeof BroadcastChannel !== 'function') {
    return { send: () => false, isReady: () => false, close: () => {} };
  }
  const channel = new BroadcastChannel(`highway-atlas-p2p-${String(roomCode || '').toUpperCase()}`);
  let closed = false;
  channel.onmessage = ev => {
    if (closed) return;
    const msg = ev.data;
    if (msg && typeof msg === 'object' && msg.from !== peerId) onMessage(msg);
  };
  return {
    send(msg) {
      if (closed) return false;
      try { channel.postMessage(msg); return true; }
      catch { return false; }
    },
    isReady() { return !closed; },
    close() {
      if (closed) return;
      closed = true;
      try { channel.close(); } catch { /* ignore */ }
    }
  };
}

/**
 * Dual-channel hybrid signaling:
 * - Same-browser tabs connect instantaneously via BroadcastChannel (zero external traffic).
 * - Cross-device / cross-network players connect via pure-JS MQTT-over-WS public signaling.
 * Deduplicates incoming messages seamlessly across both channels.
 */
export function createHybridSignaling({
  roomCode,
  peerId,
  enableMqtt = true,
  brokers = DEFAULT_MQTT_BROKERS,
  onMessage = () => {},
  onStatus = () => {},
  wsFactory
} = {}) {
  let msgSeq = 0;
  let closed = false;
  const seenIds = [];
  const seenSet = new Set();

  function handleIncoming(msg) {
    if (closed || !msg || typeof msg !== 'object') return;
    if (msg.id) {
      if (seenSet.has(msg.id)) return;
      seenSet.add(msg.id);
      seenIds.push(msg.id);
      if (seenIds.length > 192) seenSet.delete(seenIds.shift());
    }
    onMessage(msg);
  }

  const local = createBroadcastSignaling({ roomCode, peerId, onMessage: handleIncoming });
  let publicState = { ready: false, failed: !enableMqtt, brokerUrl: '' };

  const mqtt = enableMqtt ? createMqttSignaling({
    roomCode,
    peerId,
    brokers,
    wsFactory,
    onMessage: handleIncoming,
    onStateChange(st) {
      publicState = st;
      if (!closed) onStatus({ localReady: local.isReady(), ...publicState });
    }
  }) : null;

  if (!enableMqtt) {
    onStatus({ localReady: local.isReady(), ...publicState });
  }

  return {
    send(payload) {
      if (closed) return false;
      const wrapped = {
        ...payload,
        from: peerId,
        id: `${peerId}_${++msgSeq}`
      };
      const a = local.send(wrapped);
      const b = mqtt ? mqtt.send(wrapped) : false;
      return a || b;
    },
    getStatus() {
      return { localReady: local.isReady(), ...publicState };
    },
    close() {
      if (closed) return;
      closed = true;
      local.close();
      mqtt?.close();
    }
  };
}
