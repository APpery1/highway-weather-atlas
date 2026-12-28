import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MULTI_MAX_PLAYERS,
  MULTI_ROW_SPACING_M,
  getGridSlotPose,
  compareStandings,
  createMultiplayerExpress
} from '../src/gameplay/multiplayerExpress.js';
import { createRoomServer } from '../server/roomServer.mjs';

test('1. 2 rows x 4 lanes starting grid layout & 3-2-1-GO launch', () => {
  assert.equal(MULTI_MAX_PLAYERS, 8);
  for (let slot = 0; slot < 8; slot++) {
    const pose = getGridSlotPose(slot);
    assert.equal(pose.row, slot < 4 ? 0 : 1);
    assert.equal(pose.lane, slot & 3);
    assert.equal(pose.gridOffsetS, slot < 4 ? 0 : -MULTI_ROW_SPACING_M);
  }

  const multi = createMultiplayerExpress();
  const st = multi.startRace({ online: false, roomSeed: 7777, localSlot: 5, localName: '主角测试' });
  assert.equal(st.active, true);
  assert.equal(st.phase, 'countdown');
  assert.equal(st.activeCount, 8);
  assert.equal(st.aliveCount, 8);
  assert.equal(st.players[5].isLocal, true);
  assert.equal(st.players[5].name, '主角测试');
  assert.equal(st.players[5].lane, 1);
  assert.equal(st.players[5].s, -7.5);
  assert.equal(st.players[0].lane, 0);
  assert.equal(st.players[0].s, 0);

  // Step 2.9s: still countdown
  for (let i = 0; i < 174; i++) multi.step(1 / 60);
  assert.equal(st.phase, 'countdown');

  // Step past 3.0s: simultaneous launch
  for (let i = 0; i < 10; i++) multi.step(1 / 60);
  assert.equal(st.phase, 'racing');
  assert.ok(st.players[0].s > 0, 'front-row bots must launch forward after GO!');
  assert.ok(st.players[4].s > -7.5, 'back-row bots must launch forward after GO!');
});

test('2. Ranking strictly prioritizes tips -> deliveries -> runDistanceS, spectate & fast-forward settlement', () => {
  const ranked = [
    { slot: 0, tips: 1200, deliveries: 3, runDistanceS: 5000 },
    { slot: 1, tips: 1800, deliveries: 2, runDistanceS: 3400 },
    { slot: 2, tips: 1200, deliveries: 3, runDistanceS: 5600 },
    { slot: 3, tips: 1200, deliveries: 4, runDistanceS: 4900 }
  ].sort(compareStandings);
  assert.deepEqual(ranked.map(r => r.slot), [1, 3, 2, 0]);

  const multi = createMultiplayerExpress();
  const st = multi.startRace({ online: false, roomSeed: 4242, localSlot: 1, localName: '我' });
  for (let i = 0; i < 190; i++) multi.step(1 / 60);
  assert.equal(st.phase, 'racing');

  // Local player finishes early -> enters spectating while bots still run
  multi.syncLocalPlayer({
    s: 1650, runDistanceS: 1650, lane: 1, tips: 2150, deliveries: 1,
    integrity: 0, timeLeft: 18, finished: true, finishReason: 'damaged'
  });
  multi.step(1 / 60);
  assert.equal(st.phase, 'spectating');
  assert.ok(st.spectateSlot >= 0 && st.spectateSlot !== 1);
  const firstSpec = st.spectateSlot;
  multi.cycleSpectateTarget();
  if (st.aliveCount > 1) assert.notEqual(st.spectateSlot, firstSpec);

  // Fast-forward offline bots -> transitions cleanly to settled with all 8 finished & sorted
  assert.equal(multi.fastForwardToSettlement(), true);
  assert.equal(st.phase, 'settled');
  assert.equal(st.aliveCount, 0);
  assert.equal(st.standings.length, 8);
  for (let i = 1; i < st.standings.length; i++) {
    assert.ok(compareStandings(st.standings[i - 1], st.standings[i]) <= 0);
  }
});

test('3. Remote player interpolation & zero-dependency WebSocket roomServer end-to-end 2-player match', async t => {
  const srv = createRoomServer({ port: 0, host: '127.0.0.1' });
  const addr = await srv.start();
  t.after(() => srv.close());
  const url = `ws://127.0.0.1:${addr.port}`;

  function openClient() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const inbox = [];
      const waiters = [];
      ws.addEventListener('message', ev => {
        const msg = JSON.parse(String(ev.data));
        if (waiters.length) waiters.shift()(msg);
        else inbox.push(msg);
      });
      ws.addEventListener('open', () => resolve({
        ws,
        send: obj => ws.send(JSON.stringify(obj)),
        next: type => new Promise((res, rej) => {
          const check = msg => {
            if (!type || msg.type === type) res(msg);
            else waiters.push(check);
          };
          while (inbox.length) {
            const m = inbox.shift();
            if (!type || m.type === type) { res(m); return; }
          }
          waiters.push(check);
          setTimeout(() => rej(new Error(`Timeout waiting for ${type}`)), 4000);
        })
      }));
      ws.addEventListener('error', reject);
    });
  }

  const host = await openClient();
  const guest = await openClient();
  t.after(() => { host.ws.close(); guest.ws.close(); });

  host.send({ type: 'CREATE_ROOM', name: '房主A', weatherKey: 'dusk', fillBots: false });
  const joinedHost = await host.next('JOINED');
  assert.equal(joinedHost.slot, 0);

  guest.send({ type: 'JOIN_ROOM', roomCode: joinedHost.roomCode, name: '车手B' });
  const joinedGuest = await guest.next('JOINED');
  assert.equal(joinedGuest.slot, 1);

  host.send({ type: 'START_MATCH', weatherKey: 'dusk', fillBots: false });
  const [startA, startB] = await Promise.all([host.next('MATCH_START'), guest.next('MATCH_START')]);
  assert.equal(startA.roomSeed, startB.roomSeed);
  assert.equal(startA.roster.length, 2);

  // Relay live state & verify authoritative MATCH_RESULT ranked by tips
  host.send({ type: 'STATE', packet: { t: 1.0, s: 1800, lane: 0, lean: 0, speedKmh: 0, tips: 1200, deliveries: 1, integrity: 0, timeLeft: 10, finished: true, finishReason: 'damaged' } });
  const relayed = await guest.next('PLAYER_STATE');
  assert.equal(relayed.packet.slot, 0);
  assert.equal(relayed.packet.tips, 1200);

  guest.send({ type: 'STATE', packet: { t: 1.5, s: 3400, lane: 1, lean: 0, speedKmh: 0, tips: 2850, deliveries: 2, integrity: 80, timeLeft: 0, finished: true, finishReason: 'timeout' } });
  const [resA, resB] = await Promise.all([host.next('MATCH_RESULT'), guest.next('MATCH_RESULT')]);
  assert.equal(resA.results.length, 2);
  assert.equal(resA.results[0].name, '车手B');
  assert.equal(resA.results[0].tips, 2850);
  assert.equal(resA.results[1].name, '房主A');
  assert.equal(resB.results[0].tips, 2850);
});
