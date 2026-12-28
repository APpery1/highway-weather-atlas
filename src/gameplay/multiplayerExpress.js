// 8-Player Simultaneous Pelican Express ("八人急送大奖赛") Core Engine.
// Supports 2 rows × 4 lanes grid launch, 3-2-1-GO synchronized countdown,
// local AI rivals (instant offline Grand Prix & online seat backfill),
// remote player 100ms interpolation snapshots, live tips ranking, spectating,
// and final ranking strictly by tips -> deliveries -> runDistanceS.
// Pure ES module, zero external dependencies, zero-GC per-tick hot paths.

export const MULTI_MAX_PLAYERS = 8;
export const MULTI_ROW_SPACING_M = 7.5;
export const MULTI_COUNTDOWN_SEC = 3.0;
export const MULTI_SEGMENT_METERS = 1600;
export const MULTI_INITIAL_TIME_SEC = 45;
export const MULTI_MAX_TIME_SEC = 65;

export const RIVAL_PALETTES = Object.freeze([
  Object.freeze({ hull: '#06343e', edge: '#00f5d4', badge: '#00e5a0' }), // Slot 0: Emerald Jade
  Object.freeze({ hull: '#422806', edge: '#ffd426', badge: '#ffd426' }), // Slot 1: Solar Gold
  Object.freeze({ hull: '#440c2a', edge: '#ff429c', badge: '#ff4fa0' }), // Slot 2: Neon Sakura
  Object.freeze({ hull: '#082c4e', edge: '#38c8ff', badge: '#38c8ff' }), // Slot 3: Sky Cyan
  Object.freeze({ hull: '#2d124c', edge: '#b86bff', badge: '#b86bff' }), // Slot 4: Electric Violet
  Object.freeze({ hull: '#461a06', edge: '#ff7a22', badge: '#ff7a22' }), // Slot 5: Blaze Orange
  Object.freeze({ hull: '#0a2252', edge: '#5a8cff', badge: '#5a8cff' }), // Slot 6: Cobalt Arc
  Object.freeze({ hull: '#1a3c0c', edge: '#8cff38', badge: '#8cff38' })  // Slot 7: Acid Lime
]);

export const BOT_NAMES = Object.freeze([
  '云江闪电',
  '夜潮飞鸟',
  '赤兔急送',
  '海湾猎隼',
  '斜拉桥车神',
  '霓虹鬼火',
  '午夜生煎王',
  '高架老司机'
]);

const REMOTE_BUF_SIZE = 4;
const INTERP_DELAY_SEC = 0.10;
const MAX_EXTRAP_SEC = 0.25;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function sanitizePlayerName(raw, fallback = '骑手01') {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.replace(/[\r\n\t\x00-\x1f]/g, '').trim().slice(0, 10);
  return trimmed || fallback;
}

/**
 * Returns the 2-rows × 4-lanes grid starting pose for slot 0..7.
 * Front row (slots 0..3): lanes 0..3 at gridOffsetS = 0m.
 * Back row  (slots 4..7): lanes 0..3 at gridOffsetS = -7.5m.
 */
export function getGridSlotPose(slot) {
  const idx = clamp(Math.trunc(Number(slot) || 0), 0, MULTI_MAX_PLAYERS - 1);
  const row = idx < 4 ? 0 : 1;
  const lane = idx & 3;
  return {
    slot: idx,
    row,
    lane,
    gridOffsetS: row === 0 ? 0 : -MULTI_ROW_SPACING_M
  };
}

export function compareStandings(a, b) {
  const tipDiff = (b.tips | 0) - (a.tips | 0);
  if (tipDiff !== 0) return tipDiff;
  const delivDiff = (b.deliveries | 0) - (a.deliveries | 0);
  if (delivDiff !== 0) return delivDiff;
  const distDiff = b.runDistanceS - a.runDistanceS;
  if (Math.abs(distDiff) > 1e-4) return distDiff > 0 ? 1 : -1;
  return a.slot - b.slot;
}

function makeBotProfile(rng, slot) {
  // Varied realistic rider archetypes (safe cruise -> aggressive high-speed demon)
  const tier = rng();
  const baseCruise = 138 + tier * 68; // 138 .. 206 km/h
  const burstCruise = baseCruise + 18 + rng() * 32;
  const lanePeriod = 1.6 + rng() * 2.8;
  const mistakeChancePerMin = 0.22 + (1 - tier) * 0.35 + rng() * 0.25;
  return {
    baseCruise,
    burstCruise,
    lanePeriod,
    mistakeChancePerMin,
    phase: rng() * Math.PI * 2 + slot * 0.85,
    laneTimer: 0.7 + rng() * 1.4,
    burstTimer: 2.0 + rng() * 4.5,
    crashCooldown: 4.5 + rng() * 6.0,
    nextGateS: MULTI_SEGMENT_METERS
  };
}

export function createMultiplayerExpress() {
  // Preallocated 8 racer slots + sorted standings view (zero-GC hot path).
  const players = Array.from({ length: MULTI_MAX_PLAYERS }, (_, slot) => {
    const grid = getGridSlotPose(slot);
    return {
      slot,
      active: false,
      id: `slot-${slot}`,
      name: BOT_NAMES[slot],
      isLocal: false,
      isBot: true,
      palette: RIVAL_PALETTES[slot],
      row: grid.row,
      startLane: grid.lane,
      gridOffsetS: grid.gridOffsetS,
      // Live kinematics & telemetry
      s: grid.gridOffsetS,
      runDistanceS: 0,
      lane: grid.lane,
      targetLane: grid.lane,
      laneVel: 0,
      lean: 0,
      speedKmh: 0,
      airHeight: 0,
      tips: 0,
      deliveries: 0,
      fiveStarCount: 0,
      integrity: 100,
      timeLeft: MULTI_INITIAL_TIME_SEC,
      finished: false,
      finishReason: '',
      rank: slot + 1,
      // Bot internal state
      bot: null,
      // Remote interpolation ring buffer (4 preallocated samples)
      remoteBuf: Array.from({ length: REMOTE_BUF_SIZE }, () => ({
        t: 0, s: 0, lane: 0, lean: 0, speedKmh: 0, airHeight: 0
      })),
      remoteCount: 0,
      remoteHead: 0
    };
  });

  const standings = players.slice();

  const state = {
    active: false,
    online: false,
    roomCode: '',
    roomSeed: 1,
    weatherKey: 'sunny',
    phase: 'idle', // 'idle' | 'countdown' | 'racing' | 'spectating' | 'settled'
    countdownSec: 0,
    countdownBeep: 0,
    justLaunched: false,
    elapsed: 0,
    localSlot: 0,
    spectateSlot: -1,
    activeCount: 0,
    aliveCount: 0,
    players,
    standings
  };

  let rngSeed = 1;
  function rng() {
    rngSeed = (Math.imul(rngSeed, 1664525) + 1013904223) >>> 0;
    return rngSeed / 4294967296;
  }

  function resetSlotToGrid(p) {
    p.s = p.gridOffsetS;
    p.runDistanceS = 0;
    p.lane = p.startLane;
    p.targetLane = p.startLane;
    p.laneVel = 0;
    p.lean = 0;
    p.speedKmh = 0;
    p.airHeight = 0;
    p.tips = 0;
    p.deliveries = 0;
    p.fiveStarCount = 0;
    p.integrity = 100;
    p.timeLeft = MULTI_INITIAL_TIME_SEC;
    p.finished = false;
    p.finishReason = '';
    p.rank = p.slot + 1;
    p.remoteCount = 0;
    p.remoteHead = 0;
  }

  function sortStandings() {
    standings.length = 0;
    for (let i = 0; i < MULTI_MAX_PLAYERS; i++) {
      if (players[i].active) standings.push(players[i]);
    }
    standings.sort(compareStandings);
    let alive = 0;
    for (let i = 0; i < standings.length; i++) {
      standings[i].rank = i + 1;
      if (!standings[i].finished) alive++;
    }
    state.activeCount = standings.length;
    state.aliveCount = alive;
  }

  /**
   * Starts an 8-player (or custom roster) simultaneous Pelican Express race.
   * - In offline mode: places the local player at `localSlot` (default 1 = front row lane 2)
   *   and fills the remaining 7 slots with deterministic AI rivals.
   * - In online mode: populates `roster` descriptors from the room server (with optional bot backfill).
   */
  function startRace({
    online = false,
    roomCode = '',
    roomSeed = 123456,
    weatherKey = 'sunny',
    localSlot = 1,
    localName = '鹈鹕一号',
    roster = null,
    fillBots = true
  } = {}) {
    rngSeed = Number.isInteger(roomSeed) ? ((roomSeed >>> 0) || 1) : 123456;
    state.active = true;
    state.online = !!online;
    state.roomCode = typeof roomCode === 'string' ? roomCode : '';
    state.roomSeed = rngSeed;
    state.weatherKey = weatherKey || 'sunny';
    state.phase = 'countdown';
    state.countdownSec = MULTI_COUNTDOWN_SEC;
    state.countdownBeep = 3;
    state.justLaunched = false;
    state.elapsed = 0;
    state.localSlot = clamp(Math.trunc(Number(localSlot) || 0), 0, MULTI_MAX_PLAYERS - 1);
    state.spectateSlot = -1;

    const bySlot = new Map();
    if (Array.isArray(roster)) {
      for (let i = 0; i < roster.length; i++) {
        const r = roster[i];
        if (!r || !Number.isInteger(r.slot)) continue;
        bySlot.set(r.slot, r);
      }
    }

    for (let i = 0; i < MULTI_MAX_PLAYERS; i++) {
      const p = players[i];
      resetSlotToGrid(p);
      const entry = bySlot.get(i);
      if (i === state.localSlot) {
        p.active = true;
        p.id = entry?.id || 'local';
        p.name = sanitizePlayerName(entry?.name || localName, '鹈鹕一号');
        p.isLocal = true;
        p.isBot = false;
        p.bot = null;
      } else if (entry && !entry.isBot) {
        p.active = true;
        p.id = String(entry.id || `remote-${i}`);
        p.name = sanitizePlayerName(entry.name, `骑手${i + 1}`);
        p.isLocal = false;
        p.isBot = false;
        p.bot = null;
      } else if (fillBots || !online) {
        p.active = true;
        p.id = entry?.id || `bot-${i}`;
        p.name = sanitizePlayerName(entry?.name || BOT_NAMES[i], BOT_NAMES[i]);
        p.isLocal = false;
        p.isBot = true;
        p.bot = makeBotProfile(rng, i);
      } else {
        p.active = false;
        p.isLocal = false;
        p.isBot = false;
        p.bot = null;
      }
    }

    sortStandings();
    return state;
  }

  function stepBot(p, dt) {
    if (p.finished || !p.bot) return;
    const b = p.bot;
    p.timeLeft = p.timeLeft > dt ? p.timeLeft - dt : 0;

    // Periodic lane weave & overtake maneuvers
    b.laneTimer -= dt;
    if (b.laneTimer <= 0) {
      b.laneTimer = b.lanePeriod * (0.65 + rng() * 0.7);
      const dir = rng() < 0.5 ? -1 : 1;
      let next = p.targetLane + dir;
      if (next < 0 || next > 3) next = p.targetLane - dir;
      p.targetLane = clamp(next, 0, 3);
    }

    // Dynamic cruising + drafting/slingshot speed modulation
    b.burstTimer -= dt;
    const boosting = b.burstTimer < 1.3;
    if (b.burstTimer <= 0) b.burstTimer = 3.5 + rng() * 5.0;
    const wave = Math.sin(state.elapsed * 0.85 + b.phase) * 14;
    const targetSpeed = clamp((boosting ? b.burstCruise : b.baseCruise) + wave, 115, 295);
    const accel = targetSpeed > p.speedKmh ? 46 : -48;
    p.speedKmh = clamp(p.speedKmh + accel * dt, 0, 310);

    // Occasional scrape / collision risk
    b.crashCooldown -= dt;
    if (b.crashCooldown <= 0) {
      b.crashCooldown = 6.5 + rng() * 8.5;
      if (rng() < (b.mistakeChancePerMin * 0.14)) {
        p.integrity = Math.max(0, p.integrity - 25);
        p.speedKmh = Math.max(55, p.speedKmh * 0.42);
        if (p.integrity <= 0) {
          p.finished = true;
          p.finishReason = 'damaged';
          p.speedKmh = 0;
          p.lean = 0;
          return;
        }
      }
    }

    // Advance longitudinal distance & smooth lateral spring
    const ds = (p.speedKmh / 3.6) * dt;
    p.s += ds;
    p.runDistanceS = Math.max(0, p.s - p.gridOffsetS);

    const omega = 8.2;
    p.laneVel += dt * (omega * omega * (p.targetLane - p.lane) - 2 * omega * p.laneVel);
    p.laneVel = clamp(p.laneVel, -4.0, 4.0);
    p.lane = clamp(p.lane + p.laneVel * dt, 0, 3);
    const desiredLean = clamp(-p.laneVel * 0.11, -0.34, 0.34);
    p.lean += (desiredLean - p.lean) * Math.min(1, dt * 12);

    // Passive near-miss / slingshot bonus tips while riding fast
    if (p.speedKmh > 145 && rng() < dt * 0.55) {
      p.tips += Math.round(45 + (p.speedKmh - 140) * 0.45);
    }

    // Express 1.6 KM checkpoint deliveries
    while (p.runDistanceS >= b.nextGateS) {
      p.deliveries += 1;
      const stars = p.integrity >= 95 ? 5 : p.integrity >= 70 ? 4 : 3;
      if (stars === 5) p.fiveStarCount += 1;
      const timeBonus = Math.max(14, 20 - Math.floor((p.deliveries - 1) / 2));
      p.timeLeft = Math.min(MULTI_MAX_TIME_SEC, p.timeLeft + timeBonus);
      const tipBase = stars === 5 ? 500 : stars === 4 ? 300 : 150;
      const speedTip = Math.round(Math.max(0, p.speedKmh - 90) * 1.5);
      p.tips += tipBase + speedTip + Math.min(p.deliveries * 45, 300);
      p.integrity = Math.min(100, p.integrity + 15);
      b.nextGateS += MULTI_SEGMENT_METERS;
    }

    if (p.timeLeft <= 0) {
      p.timeLeft = 0;
      p.finished = true;
      p.finishReason = 'timeout';
      p.speedKmh = 0;
      p.lean = 0;
    }
  }

  function interpolateRemote(p, renderTime) {
    if (p.remoteCount === 0) return;
    if (p.remoteCount === 1) {
      const only = p.remoteBuf[0];
      p.s = only.s;
      p.runDistanceS = Math.max(0, p.s - p.gridOffsetS);
      p.lane = only.lane;
      p.lean = only.lean;
      p.speedKmh = only.speedKmh;
      p.airHeight = only.airHeight;
      return;
    }

    // Locate latest and bracketing samples inside ring buffer
    const count = p.remoteCount;
    const latestIdx = (p.remoteHead - 1 + REMOTE_BUF_SIZE) & (REMOTE_BUF_SIZE - 1);
    const oldestIdx = (p.remoteHead - count + REMOTE_BUF_SIZE) & (REMOTE_BUF_SIZE - 1);
    const targetT = renderTime - INTERP_DELAY_SEC;

    let a = p.remoteBuf[oldestIdx];
    let b = p.remoteBuf[latestIdx];
    if (targetT <= a.t) {
      p.s = a.s; p.lane = a.lane; p.lean = a.lean; p.speedKmh = a.speedKmh; p.airHeight = a.airHeight;
      p.runDistanceS = Math.max(0, p.s - p.gridOffsetS);
      return;
    }
    if (targetT >= b.t) {
      const extrap = Math.min(MAX_EXTRAP_SEC, targetT - b.t);
      p.s = b.s + (p.finished ? 0 : (b.speedKmh / 3.6) * extrap);
      p.lane = b.lane;
      p.lean = b.lean;
      p.speedKmh = b.speedKmh;
      p.airHeight = b.airHeight;
      p.runDistanceS = Math.max(0, p.s - p.gridOffsetS);
      return;
    }

    for (let i = 0; i < count - 1; i++) {
      const idx0 = (oldestIdx + i) & (REMOTE_BUF_SIZE - 1);
      const idx1 = (oldestIdx + i + 1) & (REMOTE_BUF_SIZE - 1);
      const s0 = p.remoteBuf[idx0];
      const s1 = p.remoteBuf[idx1];
      if (targetT >= s0.t && targetT <= s1.t) {
        const span = Math.max(1e-4, s1.t - s0.t);
        const f = clamp((targetT - s0.t) / span, 0, 1);
        p.s = s0.s + (s1.s - s0.s) * f;
        p.lane = s0.lane + (s1.lane - s0.lane) * f;
        p.lean = s0.lean + (s1.lean - s0.lean) * f;
        p.speedKmh = s0.speedKmh + (s1.speedKmh - s0.speedKmh) * f;
        p.airHeight = s0.airHeight + (s1.airHeight - s0.airHeight) * f;
        p.runDistanceS = Math.max(0, p.s - p.gridOffsetS);
        return;
      }
    }
  }

  function applyRemoteState(packet) {
    if (!state.active || !packet || !Number.isInteger(packet.slot)) return;
    const slot = packet.slot;
    if (slot < 0 || slot >= MULTI_MAX_PLAYERS || slot === state.localSlot) return;
    const p = players[slot];
    if (!p.active || p.isBot) return;

    const sample = p.remoteBuf[p.remoteHead];
    sample.t = Number.isFinite(packet.t) ? packet.t : state.elapsed;
    sample.s = Number.isFinite(packet.s) ? packet.s : p.s;
    sample.lane = Number.isFinite(packet.lane) ? clamp(packet.lane, 0, 3) : p.lane;
    sample.lean = Number.isFinite(packet.lean) ? clamp(packet.lean, -0.45, 0.45) : p.lean;
    sample.speedKmh = Number.isFinite(packet.speedKmh) ? Math.max(0, packet.speedKmh) : p.speedKmh;
    sample.airHeight = Number.isFinite(packet.airHeight) ? Math.max(0, packet.airHeight) : 0;

    p.remoteHead = (p.remoteHead + 1) & (REMOTE_BUF_SIZE - 1);
    if (p.remoteCount < REMOTE_BUF_SIZE) p.remoteCount++;

    if (Number.isFinite(packet.tips)) p.tips = Math.max(0, Math.round(packet.tips));
    if (Number.isFinite(packet.deliveries)) p.deliveries = Math.max(0, Math.trunc(packet.deliveries));
    if (Number.isFinite(packet.integrity)) p.integrity = clamp(Math.round(packet.integrity), 0, 100);
    if (Number.isFinite(packet.timeLeft)) p.timeLeft = Math.max(0, packet.timeLeft);
    if (packet.finished) {
      p.finished = true;
      p.finishReason = packet.finishReason || 'timeout';
      p.speedKmh = 0;
    }
  }

  function syncLocalPlayer({
    s = 0,
    runDistanceS = 0,
    lane = 1,
    lean = 0,
    speedKmh = 0,
    airHeight = 0,
    tips = 0,
    deliveries = 0,
    fiveStarCount = 0,
    integrity = 100,
    timeLeft = MULTI_INITIAL_TIME_SEC,
    finished = false,
    finishReason = ''
  } = {}) {
    if (!state.active) return;
    const p = players[state.localSlot];
    p.s = Number.isFinite(s) ? s : p.s;
    p.runDistanceS = Number.isFinite(runDistanceS) ? Math.max(0, runDistanceS) : p.runDistanceS;
    p.lane = Number.isFinite(lane) ? clamp(lane, 0, 3) : p.lane;
    p.lean = Number.isFinite(lean) ? clamp(lean, -0.45, 0.45) : p.lean;
    p.speedKmh = Number.isFinite(speedKmh) ? Math.max(0, speedKmh) : p.speedKmh;
    p.airHeight = Number.isFinite(airHeight) ? Math.max(0, airHeight) : 0;
    p.tips = Math.max(0, Math.round(tips || 0));
    p.deliveries = Math.max(0, Math.trunc(deliveries || 0));
    p.fiveStarCount = Math.max(0, Math.trunc(fiveStarCount || 0));
    p.integrity = clamp(Math.round(integrity ?? 100), 0, 100);
    p.timeLeft = Math.max(0, Number(timeLeft) || 0);
    if (finished && !p.finished) {
      p.finished = true;
      p.finishReason = finishReason || 'timeout';
      p.speedKmh = 0;
      p.lean = 0;
    }
  }

  function pickFirstAliveRival() {
    for (let i = 0; i < standings.length; i++) {
      const r = standings[i];
      if (!r.isLocal && !r.finished) return r.slot;
    }
    return -1;
  }

  function cycleSpectateTarget() {
    if (state.phase !== 'spectating') return -1;
    const alive = [];
    for (let i = 0; i < standings.length; i++) {
      if (!standings[i].isLocal && !standings[i].finished) alive.push(standings[i].slot);
    }
    if (!alive.length) {
      state.spectateSlot = -1;
      return -1;
    }
    const idx = alive.indexOf(state.spectateSlot);
    state.spectateSlot = alive[(idx + 1) % alive.length];
    return state.spectateSlot;
  }

  /**
   * In offline/bot races, lets an eliminated player fast-forward remaining bots
   * immediately to view the final 8-player leaderboard without waiting.
   */
  function finishUnfinishedBots() {
    let safety = 0;
    while (safety < 18000) { // up to 300s simulated in 1/30s steps
      let anyAlive = false;
      for (let i = 0; i < MULTI_MAX_PLAYERS; i++) {
        const p = players[i];
        if (!p.active || !p.isBot || p.finished) continue;
        stepBot(p, 1 / 30);
        if (!p.finished) anyAlive = true;
      }
      state.elapsed += 1 / 30;
      safety++;
      if (!anyAlive) break;
    }
    for (let i = 0; i < MULTI_MAX_PLAYERS; i++) {
      const p = players[i];
      if (p.active && p.isBot && !p.finished) {
        p.finished = true;
        p.finishReason = 'timeout';
      }
    }
  }

  function fastForwardToSettlement() {
    if (!state.active || state.online) return false;
    const local = players[state.localSlot];
    if (!local.finished) return false;
    finishUnfinishedBots();
    sortStandings();
    state.phase = 'settled';
    state.spectateSlot = -1;
    return true;
  }

  function collectBotFinalResults() {
    if (!state.active) return [];
    finishUnfinishedBots();
    const out = [];
    for (let i = 0; i < MULTI_MAX_PLAYERS; i++) {
      const p = players[i];
      if (!p.active || !p.isBot) continue;
      out.push({
        slot: p.slot,
        id: p.id,
        name: p.name,
        tips: p.tips,
        deliveries: p.deliveries,
        runDistanceS: Number(p.runDistanceS.toFixed(1)),
        finished: true,
        finishReason: p.finishReason || 'timeout'
      });
    }
    return out;
  }

  function step(dt) {
    state.justLaunched = false;
    if (!state.active || state.phase === 'idle' || state.phase === 'settled') return state;
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(0.1, dt) : 0;
    if (safeDt <= 0) return state;

    if (state.phase === 'countdown') {
      state.countdownSec = state.countdownSec > safeDt ? state.countdownSec - safeDt : 0;
      const ceilSec = Math.ceil(state.countdownSec);
      state.countdownBeep = ceilSec;
      if (state.countdownSec <= 0) {
        state.phase = 'racing';
        state.justLaunched = true;
        for (let i = 0; i < MULTI_MAX_PLAYERS; i++) {
          const p = players[i];
          if (p.active && p.isBot) p.speedKmh = 90;
        }
      }
      return state;
    }

    state.elapsed += safeDt;

    for (let i = 0; i < MULTI_MAX_PLAYERS; i++) {
      const p = players[i];
      if (!p.active || p.isLocal) continue;
      if (p.isBot) stepBot(p, safeDt);
      else interpolateRemote(p, state.elapsed);
    }

    sortStandings();

    const local = players[state.localSlot];
    if (state.aliveCount === 0) {
      state.phase = 'settled';
      state.spectateSlot = -1;
    } else if (local.finished) {
      if (state.phase !== 'spectating') {
        state.phase = 'spectating';
        state.spectateSlot = pickFirstAliveRival();
      } else if (state.spectateSlot < 0 || !players[state.spectateSlot]?.active || players[state.spectateSlot]?.finished) {
        state.spectateSlot = pickFirstAliveRival();
      }
    }

    return state;
  }

  function buildLocalPacket() {
    const p = players[state.localSlot];
    return {
      slot: p.slot,
      t: Number(state.elapsed.toFixed(3)),
      s: Number(p.s.toFixed(1)),
      lane: Number(p.lane.toFixed(2)),
      lean: Number(p.lean.toFixed(3)),
      speedKmh: Math.round(p.speedKmh),
      airHeight: Number(p.airHeight.toFixed(2)),
      tips: p.tips,
      deliveries: p.deliveries,
      integrity: p.integrity,
      timeLeft: Number(p.timeLeft.toFixed(1)),
      finished: p.finished,
      finishReason: p.finishReason
    };
  }

  function forceSettleFromServer(finalResults) {
    if (!state.active) return;
    finishUnfinishedBots();
    if (Array.isArray(finalResults)) {
      for (let i = 0; i < finalResults.length; i++) {
        const r = finalResults[i];
        if (!r || !Number.isInteger(r.slot)) continue;
        const p = players[r.slot];
        if (!p) continue;
        p.tips = Math.max(0, Math.round(r.tips || 0));
        p.deliveries = Math.max(0, Math.trunc(r.deliveries || 0));
        p.runDistanceS = Math.max(0, Number(r.runDistanceS) || 0);
        p.finished = true;
        p.finishReason = r.finishReason || 'timeout';
      }
    }
    sortStandings();
    state.phase = 'settled';
    state.spectateSlot = -1;
  }

  function stop() {
    state.active = false;
    state.online = false;
    state.roomCode = '';
    state.phase = 'idle';
    state.countdownSec = 0;
    state.justLaunched = false;
    state.spectateSlot = -1;
    for (let i = 0; i < MULTI_MAX_PLAYERS; i++) players[i].active = false;
    standings.length = 0;
    state.activeCount = 0;
    state.aliveCount = 0;
    return state;
  }

  function getState() {
    return state;
  }

  return {
    startRace,
    step,
    syncLocalPlayer,
    applyRemoteState,
    buildLocalPacket,
    cycleSpectateTarget,
    fastForwardToSettlement,
    collectBotFinalResults,
    forceSettleFromServer,
    stop,
    getState
  };
}
