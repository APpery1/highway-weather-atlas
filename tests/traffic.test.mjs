import assert from 'node:assert/strict';
import test from 'node:test';
import { Scene } from 'three';
import { createTrafficSystem } from '../src/entities/traffic.js';
import { frameUniforms } from '../src/graphics/mrtMaterials.js';
import { getRoadworkBlockedMask } from '../src/gameplay/roadEvents.js';

function makeTraffic(t) {
  const traffic = createTrafficSystem(new Scene(), new Scene(), frameUniforms());
  t.after(() => traffic.dispose());
  return traffic;
}

function checkRows(traffic) {
  for (const rear of traffic.slots) {
    if (!rear.active) continue;
    let count = 0, lanes = 0, wide = 0;
    for (const car of traffic.slots) {
      if (!car.active || car.s < rear.s) continue;
      const gap = car.s - rear.s;
      if (gap <= 36) { count++; lanes |= car.mask; }
      if (gap <= 56) wide |= car.mask;
    }
    assert.ok(count <= 2, 'three cars in a 36 m row');
    assert.ok(![7, 11, 13, 14, 15].includes(lanes), 'three reserved lanes in a row');
    assert.notEqual(wide, 15, 'four-lane wall within 56 m');
  }
}

test('challenge varies opening and refill; casual layout stays repeatable', t => {
  const traffic = makeTraffic(t);
  const casual = traffic.snapshot(0);
  const opening = new Set(), refill = new Set();
  for (let i = 1; i <= 12; i++) {
    const random = t.mock.method(Math, 'random', () => i / 13);
    traffic.reset('challenge', 0, 2);
    random.mock.restore();
    const cars = traffic.snapshot(0);
    assert.equal(cars.length, 8);
    assert.ok(cars.every(car => car.lane !== 2 || car.relS >= 75));
    opening.add(cars.map(car => car.lane).join(','));
    checkRows(traffic);
    for (let tick = 1; tick <= 300; tick++) traffic.step(1 / 60, tick * 3, 2, 648);
    refill.add(traffic.snapshot(900).map(car => car.lane).join(','));
  }
  assert.ok(opening.size > 1 && refill.size > 1);
  traffic.reset('casual');
  assert.deepEqual(traffic.snapshot(0), casual);
  traffic.step(1 / 60, 3, 1, 648);
  assert.equal(traffic.max, 6);
});

test('lane changes and sudden deceleration preserve two open lanes', t => {
  const traffic = makeTraffic(t);
  t.mock.method(Math, 'random', () => 0.84650159);
  traffic.reset('challenge');
  let s = 0;
  for (let tick = 0; tick < 7200; tick++) {
    const speed = tick < 3600 ? 120 : tick % 600 < 240 ? 800 : 90;
    s += speed / 216;
    traffic.step(1 / 60, s, 1, speed);
    checkRows(traffic);
    assert.ok(traffic.active <= 14);
  }
  assert.ok(traffic.avoidances > 0);
});

test('600 km/h increases both capacity and the average number ahead', t => {
  const traffic = makeTraffic(t);
  t.mock.method(Math, 'random', () => 0.12);
  function averageAhead(speed, capacity) {
    traffic.reset('challenge');
    let ahead = 0;
    for (let tick = 1; tick <= 3600; tick++) {
      const s = tick * speed / 216;
      traffic.step(1 / 60, s, 1, speed);
      assert.equal(traffic.max, capacity);
      assert.ok(traffic.active <= capacity);
      if (tick > 600) for (const car of traffic.slots) if (car.active && car.s > s) ahead++;
    }
    return ahead / 3000;
  }
  const delta = averageAhead(600, 14) - averageAhead(599, 12);
  assert.ok(delta > 1 && delta < 3, 'unexpected density change: ' + delta);
  assert.ok(averageAhead(1200, 14) > 5.5);
});

test('seven archetypes expose their exact geometry specs and dispose cleanly', t => {
  const traffic=makeTraffic(t), expected=[
    ['sedan',4.50,1.84,1.42,.315,-1.39,1.37],['suv',4.75,1.96,1.78,.375,-1.46,1.45],
    ['coupe',4.45,1.92,1.24,.32,-1.36,1.39],['van',5.40,2.04,2.48,.38,-1.81,1.61],
    ['patrol',4.70,1.90,1.56,.33,-1.44,1.42],['bus',9.20,2.34,3.65,.46,-2.85,2.65],['ramp',7.40,2.24,2.15,.41,-2.45,2.05]
  ];
  for(let i=0;i<expected.length;i++){
    traffic.reset('casual'); const slot=traffic.spawnTrafficTest(0,i===6?1:0,260,120,i), car=traffic.slots[slot];
    const [type,length,width,height,r,front,rear]=expected[i];
    assert.equal(car.spec.type,type); assert.deepEqual([car.spec.length,car.spec.width,car.spec.height,car.spec.r,car.spec.front,car.spec.rear],[length,width,height,r,front,rear]);
    assert.ok(car.car.children.length>0); if(type==='ramp') assert.ok(car.lane===1||car.lane===2);
  }
});

test('600 km/h roadwork stress keeps rows open, specials present, and blocked lanes clear', t => {
  const traffic=makeTraffic(t); t.mock.method(Math,'random',()=>.314159);
  traffic.reset('challenge',0,1); const seen=new Set(); let s=0;
  for(let tick=0;tick<9600*216/600;tick++){
    s+=600/216; traffic.step(1/60,s,1,600); checkRows(traffic);
    const cycle=Math.floor(s/1600), lane=(cycle&1)?3:0, start=cycle*1600+900, end=start+90;
    if(cycle>0&&s>=start&&s<=end) for(const car of traffic.slots) if(car.active&&car.s>=start&&car.s<=end)
      assert.notEqual(Math.round(car.lane),lane,'car entered roadwork zone');
    for(const car of traffic.slots)if(car.active){
      seen.add(car.spec.type);
      assert.equal(car.mask&getRoadworkBlockedMask(car.s,0),0,'car occupies an active roadwork lane');
      if(car.spec.type==='ramp'){
        assert.ok(car.lane===1||car.lane===2);
        assert.equal(car.state,'cruising');
        assert.equal(car.signal,0);
      }
    }
  }
  for(const type of ['patrol','bus','ramp'])assert.ok(seen.has(type),`missing natural ${type}`);
});

test('deterministic customSeed produces identical traffic snapshots across 600 ticks without Math.random', t => {
  const trafficA = makeTraffic(t);
  const trafficB = makeTraffic(t);
  const spy = t.mock.method(Math, 'random', () => { throw new Error('Math.random must not be called when customSeed is set'); });
  trafficA.reset('challenge', 0, 1, 987654321);
  trafficB.reset('challenge', 0, 1, 987654321);
  assert.equal(trafficA.seed, 987654321);
  assert.equal(trafficB.seed, 987654321);
  assert.deepEqual(trafficA.snapshot(0), trafficB.snapshot(0));
  let s = 0;
  for (let tick = 1; tick <= 600; tick++) {
    s += 180 / 216;
    trafficA.step(1 / 60, s, 1, 180);
    trafficB.step(1 / 60, s, 1, 180);
    if (tick % 60 === 0) {
      assert.deepEqual(trafficA.snapshot(s), trafficB.snapshot(s), `snapshot diverged at tick ${tick}`);
    }
  }
  assert.equal(spy.mock.callCount(), 0);
});

test('strict roadwork taper exclusion [startS-20, endS] and 85m ramp tall-vehicle clearance across dense traffic', t => {
  const traffic = makeTraffic(t);
  traffic.reset('challenge', 0, 1, 424242);
  let s = 0;
  let checkedRoadworkTicks = 0;
  for (let tick = 0; tick < 8400; tick++) {
    const speed = tick % 900 < 450 ? 220 : 130;
    s += speed / 216;
    traffic.step(1 / 60, s, 1, speed);
    checkRows(traffic);

    // 1) ZERO cars may ever enter [startS - 20, endS] in the closed outer roadwork lane
    for (const car of traffic.slots) {
      if (!car.active) continue;
      const blocked = getRoadworkBlockedMask(car.s + 10, 10); // exact [startS - 20, endS]
      if (blocked !== 0) {
        checkedRoadworkTicks++;
        assert.equal(car.mask & blocked, 0, `car ${car.spec.type} at s=${car.s.toFixed(1)} lane=${car.lane.toFixed(2)} entered closed roadwork lane`);
      }
      // 2) No tall vehicle (bus/van, height >= 2.4m) may occupy the 85m corridor ahead of a ramp truck in the same lane
      if (car.spec.type === 'ramp') {
        for (const other of traffic.slots) {
          if (!other.active || other === car || other.spec.height < 2.4) continue;
          if ((other.mask & car.mask) && other.s >= car.s - 2 && other.s <= car.s + 80) {
            assert.fail(`tall ${other.spec.type} at s=${other.s.toFixed(1)} blocked ramp corridor (ramp at s=${car.s.toFixed(1)}, gap=${(other.s - car.s).toFixed(1)}m)`);
          }
        }
      }
    }
  }
  assert.ok(checkedRoadworkTicks > 50, 'stress test must pass through multiple roadwork zones');
});
