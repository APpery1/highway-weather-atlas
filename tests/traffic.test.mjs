import assert from 'node:assert/strict';
import test from 'node:test';
import { Scene } from 'three';
import { createTrafficSystem } from '../src/entities/traffic.js';
import { frameUniforms } from '../src/graphics/mrtMaterials.js';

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
