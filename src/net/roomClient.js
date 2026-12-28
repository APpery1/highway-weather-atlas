// Lightweight browser WebSocket client for 8-Player Simultaneous Pelican Express rooms.
// Zero external dependencies; degrades cleanly when no local/cloud room server is running.

const SEND_INTERVAL_MS = 66; // ~15 Hz upstream state cadence

export function createRoomClient({
  onRoomState = () => {},
  onMatchStart = () => {},
  onRemoteState = () => {},
  onMatchResult = () => {},
  onStatus = () => {}
} = {}) {
  let ws = null;
  let connected = false;
  let roomCode = '';
  let mySlot = -1;
  let hostSlot = -1;
  let lastSendAt = 0;

  function disconnect(silent = false) {
    if (ws) {
      try { ws.close(); } catch {}
      ws = null;
    }
    connected = false;
    roomCode = '';
    mySlot = -1;
    hostSlot = -1;
    if (!silent) onStatus('已断开联机房间');
  }

  function send(msg) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  function connectAndSend(url, initialMsg) {
    disconnect(true);
    const trimmed = String(url || '').trim() || 'ws://127.0.0.1:8787';
    if (!/^wss?:\/\//i.test(trimmed)) {
      onStatus('服务器地址需以 ws:// 或 wss:// 开头');
      return false;
    }
    onStatus('正在连接房间服…');
    try {
      ws = new WebSocket(trimmed);
    } catch {
      onStatus('无法创建 WebSocket 连接');
      return false;
    }

    const activeWs = ws;
    activeWs.addEventListener('open', () => {
      if (ws !== activeWs) return;
      connected = true;
      send(initialMsg);
    });
    activeWs.addEventListener('message', ev => {
      if (ws !== activeWs) return;
      let msg;
      try { msg = JSON.parse(String(ev.data)); } catch { return; }
      if (msg.type === 'JOINED') {
        roomCode = msg.roomCode || '';
        mySlot = Number.isInteger(msg.slot) ? msg.slot : -1;
        hostSlot = Number.isInteger(msg.hostSlot) ? msg.hostSlot : -1;
        onStatus(`已进入房间 ${roomCode}（${mySlot < 4 ? '前排' : '后排'} ${(mySlot & 3) + 1} 号位）`);
      } else if (msg.type === 'ROOM_STATE') {
        roomCode = msg.roomCode || roomCode;
        hostSlot = Number.isInteger(msg.hostSlot) ? msg.hostSlot : hostSlot;
        onRoomState({ ...msg, mySlot });
      } else if (msg.type === 'MATCH_START') {
        onMatchStart({ ...msg, mySlot });
      } else if (msg.type === 'PLAYER_STATE') {
        onRemoteState(msg.packet);
      } else if (msg.type === 'MATCH_RESULT') {
        onMatchResult(msg.results);
      } else if (msg.type === 'ERROR') {
        onStatus(msg.message || '房间请求失败');
      }
    });
    activeWs.addEventListener('error', () => {
      if (ws !== activeWs) return;
      onStatus('连不上房间服（可先本地运行 node server/roomServer.mjs，或直接点「离线 8 人急送赛」）');
    });
    activeWs.addEventListener('close', () => {
      if (ws !== activeWs) return;
      const wasConnected = connected;
      connected = false;
      ws = null;
      if (wasConnected) onStatus('与房间服断开连接');
    });
    return true;
  }

  return {
    createRoom(url, { name, weatherKey = 'sunny', fillBots = true } = {}) {
      return connectAndSend(url, { type: 'CREATE_ROOM', name, weatherKey, fillBots });
    },
    joinRoom(url, { roomCode: code, name } = {}) {
      return connectAndSend(url, { type: 'JOIN_ROOM', roomCode: code, name });
    },
    startMatch({ weatherKey, fillBots } = {}) {
      return send({ type: 'START_MATCH', weatherKey, fillBots });
    },
    sendState(packet, force = false) {
      if (!connected) return false;
      const now = performance.now();
      if (!force && now - lastSendAt < SEND_INTERVAL_MS) return false;
      lastSendAt = now;
      return send({ type: 'STATE', packet });
    },
    disconnect,
    getState() {
      return { connected, roomCode, mySlot, hostSlot, isHost: connected && mySlot === hostSlot };
    }
  };
}
