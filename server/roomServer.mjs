// Lightweight zero-dependency RFC 6455 WebSocket Room Server for
// 8-Player Simultaneous Pelican Express ("八人急送大奖赛").
// Run locally: node server/roomServer.mjs   (default ws://127.0.0.1:8787)

import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { MULTI_MAX_PLAYERS, compareStandings, sanitizePlayerName } from '../src/gameplay/multiplayerExpress.js';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const VALID_WEATHERS = new Set(['thunder', 'dusk', 'night', 'sunny', 'blizzard', 'smog']);

function encodeFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81; // FIN + text frame
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function attachWsClient(socket, onMessage, onClose) {
  let buf = Buffer.alloc(0);
  let closed = false;

  const client = {
    send(obj) {
      if (closed || socket.destroyed) return;
      try {
        socket.write(encodeFrame(JSON.stringify(obj)));
      } catch { /* Ignore broken pipe */ }
    },
    close() {
      if (closed) return;
      closed = true;
      try { socket.end(Buffer.from([0x88, 0x00])); } catch {}
      socket.destroy();
    }
  };

  socket.on('data', chunk => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const b0 = buf[0];
      const b1 = buf[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2));
        offset = 10;
      }
      if (len > 65536) { client.close(); return; }
      const maskLen = masked ? 4 : 0;
      if (buf.length < offset + maskLen + len) return;

      const payload = Buffer.alloc(len);
      if (masked) {
        const mask = buf.subarray(offset, offset + 4);
        const data = buf.subarray(offset + 4, offset + 4 + len);
        for (let i = 0; i < len; i++) payload[i] = data[i] ^ mask[i & 3];
      } else {
        buf.copy(payload, 0, offset, offset + len);
      }
      buf = buf.subarray(offset + maskLen + len);

      if (opcode === 0x08) {
        client.close();
        return;
      }
      if (opcode === 0x09) { // Ping -> Pong
        try { socket.write(Buffer.concat([Buffer.from([0x8a, payload.length]), payload])); } catch {}
        continue;
      }
      if (opcode === 0x01) {
        try {
          const msg = JSON.parse(payload.toString('utf8'));
          onMessage(msg);
        } catch { /* Ignore malformed JSON */ }
      }
    }
  });

  const handleClose = () => {
    if (closed) return;
    closed = true;
    onClose();
  };
  socket.on('close', handleClose);
  socket.on('error', handleClose);
  return client;
}

function makeRoomCode(rooms) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let tries = 0; tries < 32; tries++) {
    let code = '';
    for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
    if (!rooms.has(code)) return code;
  }
  return String(Date.now()).slice(-4);
}

export function createRoomServer({ port = 8787, host = '0.0.0.0' } = {}) {
  const rooms = new Map();

  function roomSnapshot(room) {
    return {
      type: 'ROOM_STATE',
      roomCode: room.code,
      hostSlot: room.hostSlot,
      started: room.started,
      weatherKey: room.weatherKey,
      fillBots: room.fillBots,
      players: room.players.filter(Boolean).map(p => ({
        slot: p.slot,
        id: p.id,
        name: p.name,
        isBot: false,
        connected: p.connected
      }))
    };
  }

  function broadcast(room, msg, excludeSlot = -1) {
    for (let i = 0; i < room.players.length; i++) {
      const p = room.players[i];
      if (!p || !p.connected || p.slot === excludeSlot) continue;
      p.client.send(msg);
    }
  }

  function checkMatchComplete(room) {
    if (!room.started || room.settled) return;
    const humans = room.players.filter(Boolean);
    if (!humans.length) return;
    if (humans.every(p => p.finished || !p.connected)) {
      room.settled = true;
      const results = humans.map(p => ({
        slot: p.slot,
        id: p.id,
        name: p.name,
        tips: p.tips,
        deliveries: p.deliveries,
        runDistanceS: p.runDistanceS,
        finishReason: p.finishReason || (p.connected ? 'timeout' : 'disconnected')
      })).sort(compareStandings);
      broadcast(room, { type: 'MATCH_RESULT', roomCode: room.code, results });
    }
  }

  function leaveRoom(member) {
    const room = member.room;
    if (!room) return;
    member.room = null;
    if (!room.started) {
      room.players[member.slot] = null;
      const remaining = room.players.filter(Boolean);
      if (!remaining.length) {
        rooms.delete(room.code);
        return;
      }
      if (room.hostSlot === member.slot) room.hostSlot = remaining[0].slot;
      broadcast(room, roomSnapshot(room));
    } else {
      member.connected = false;
      member.finished = true;
      member.finishReason = member.finishReason || 'disconnected';
      broadcast(room, {
        type: 'PLAYER_STATE',
        packet: {
          slot: member.slot,
          t: member.lastT,
          s: member.s,
          lane: member.lane,
          lean: 0,
          speedKmh: 0,
          airHeight: 0,
          tips: member.tips,
          deliveries: member.deliveries,
          integrity: member.integrity,
          timeLeft: 0,
          finished: true,
          finishReason: member.finishReason
        }
      }, member.slot);
      checkMatchComplete(room);
      if (room.players.every(p => !p || !p.connected)) rooms.delete(room.code);
    }
  }

  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
  });

  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    if (!key) { socket.destroy(); return; }
    const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );

    const member = {
      id: crypto.randomUUID(),
      slot: -1,
      name: '骑手',
      room: null,
      connected: true,
      finished: false,
      finishReason: '',
      tips: 0,
      deliveries: 0,
      runDistanceS: 0,
      integrity: 100,
      s: 0,
      lane: 0,
      lastT: 0,
      client: null
    };

    member.client = attachWsClient(socket, msg => {
      if (!msg || typeof msg.type !== 'string') return;

      if (msg.type === 'CREATE_ROOM') {
        leaveRoom(member);
        const code = makeRoomCode(rooms);
        const weatherKey = VALID_WEATHERS.has(msg.weatherKey) ? msg.weatherKey : 'sunny';
        const room = {
          code,
          hostSlot: 0,
          started: false,
          settled: false,
          weatherKey,
          fillBots: msg.fillBots !== false,
          roomSeed: ((Math.random() * 0xffffffff) >>> 0) || 1,
          players: new Array(MULTI_MAX_PLAYERS).fill(null)
        };
        member.slot = 0;
        member.name = sanitizePlayerName(msg.name, '房主01');
        member.room = room;
        room.players[0] = member;
        rooms.set(code, room);
        member.client.send({ type: 'JOINED', roomCode: code, slot: 0, hostSlot: 0 });
        broadcast(room, roomSnapshot(room));
        return;
      }

      if (msg.type === 'JOIN_ROOM') {
        const code = String(msg.roomCode || '').trim().toUpperCase();
        const room = rooms.get(code);
        if (!room) { member.client.send({ type: 'ERROR', message: '未找到该房间码' }); return; }
        if (room.started) { member.client.send({ type: 'ERROR', message: '该房间比赛已开始' }); return; }
        const openSlot = room.players.findIndex(p => p === null);
        if (openSlot < 0) { member.client.send({ type: 'ERROR', message: '房间已满（最多 8 人）' }); return; }
        leaveRoom(member);
        member.slot = openSlot;
        member.name = sanitizePlayerName(msg.name, `骑手0${openSlot + 1}`);
        member.room = room;
        room.players[openSlot] = member;
        member.client.send({ type: 'JOINED', roomCode: code, slot: openSlot, hostSlot: room.hostSlot });
        broadcast(room, roomSnapshot(room));
        return;
      }

      if (msg.type === 'START_MATCH') {
        const room = member.room;
        if (!room || room.started || room.hostSlot !== member.slot) return;
        room.started = true;
        room.settled = false;
        room.roomSeed = ((Math.random() * 0xffffffff) >>> 0) || 1;
        if (VALID_WEATHERS.has(msg.weatherKey)) room.weatherKey = msg.weatherKey;
        if (typeof msg.fillBots === 'boolean') room.fillBots = msg.fillBots;
        const roster = room.players.filter(Boolean).map(p => ({
          slot: p.slot,
          id: p.id,
          name: p.name,
          isBot: false
        }));
        broadcast(room, {
          type: 'MATCH_START',
          roomCode: room.code,
          roomSeed: room.roomSeed,
          weatherKey: room.weatherKey,
          fillBots: room.fillBots,
          roster
        });
        return;
      }

      if (msg.type === 'STATE') {
        const room = member.room;
        const p = msg.packet;
        if (!room || !room.started || !p) return;
        member.lastT = Number(p.t) || member.lastT;
        member.s = Number(p.s) || member.s;
        member.lane = Number(p.lane) || member.lane;
        member.tips = Math.max(0, Math.round(Number(p.tips) || 0));
        member.deliveries = Math.max(0, Math.trunc(Number(p.deliveries) || 0));
        member.integrity = Math.max(0, Math.min(100, Math.round(Number(p.integrity) || 0)));
        member.runDistanceS = Math.max(0, member.s - (member.slot < 4 ? 0 : -7.5));
        if (p.finished && !member.finished) {
          member.finished = true;
          member.finishReason = p.finishReason || 'timeout';
        }
        broadcast(room, {
          type: 'PLAYER_STATE',
          packet: { ...p, slot: member.slot }
        }, member.slot);
        if (member.finished) checkMatchComplete(room);
      }
    }, () => leaveRoom(member));
  });

  return {
    server,
    start() {
      return new Promise(resolve => {
        server.listen(port, host, () => resolve(server.address()));
      });
    },
    close() {
      for (const room of rooms.values()) {
        for (const p of room.players) p?.client?.close();
      }
      rooms.clear();
      return new Promise(resolve => server.close(() => resolve()));
    }
  };
}

// CLI entrypoint: `node server/roomServer.mjs`
const isMain = !!process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  const port = Number(process.env.PORT || 8787);
  const srv = createRoomServer({ port });
  srv.start().then(addr => {
    console.log(`[Highway Atlas] 8-Player Express Room Server listening on ws://127.0.0.1:${addr.port}`);
  });
}
