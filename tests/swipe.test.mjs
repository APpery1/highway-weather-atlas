import test from 'node:test';
import assert from 'node:assert/strict';
import { createSwipeSteer } from '../src/ui/swipeSteer.js';

for (const dir of [-1, 1]) {
  test('one press per flick or hold, direction ' + dir, () => {
    const swipe = createSwipeSteer({ threshold: 20 });
    swipe.start(80, 50);
    assert.equal(swipe.move(80 + dir * 19, 50), null);
    assert.deepEqual(swipe.move(80 + dir * 20, 50), { press: dir });
    assert.equal(swipe.move(80 + dir * 11, 50), null); // exactly 55%
    assert.equal(swipe.move(80 + dir * 40, 51), null);
    assert.deepEqual(swipe.end(), { release: true });
    assert.equal(swipe.move(80, 50), null);
    assert.equal(swipe.end(), null);
  });

  test('a single sample can reverse and hold, direction ' + dir, () => {
    const swipe = createSwipeSteer({ threshold: 20 });
    const move = dx => swipe.move(100 + dir * dx, 20);
    swipe.start(100, 20);
    assert.deepEqual(move(70), { press: dir });
    assert.deepEqual(move(30), { release: true, press: -dir }); // exactly 20 past 50
    assert.equal(move(39), null);
    assert.deepEqual(move(40), { release: true });
    assert.deepEqual(move(20), { press: -dir });
    assert.deepEqual(move(80), { release: true, press: dir });
    assert.equal(move(70), null);
    assert.deepEqual(swipe.end(), { release: true });
  });

  test('a short jump past release only unpresses, direction ' + dir, () => {
    const swipe = createSwipeSteer({ threshold: 20 });
    swipe.start(100, 20);
    assert.deepEqual(swipe.move(100 + dir * 25, 20), { press: dir });
    assert.deepEqual(swipe.move(100, 20), { release: true });
    assert.equal(swipe.end(), null);
  });

  test('retreat from an updated peak re-anchors on the same side, direction ' + dir, () => {
    const swipe = createSwipeSteer({ threshold: 20 });
    swipe.start(100, 20);
    const move = dx => swipe.move(100 + dir * dx, 20);
    assert.deepEqual(move(25), { press: dir });
    assert.equal(move(70), null);
    assert.equal(move(50), null);
    assert.deepEqual(move(49), { release: true });
    assert.equal(move(30), null);
    assert.deepEqual(move(29), { press: -dir });
  });
}

test('a small retreat below the release distance allows a zig-zag without lifting', () => {
  const swipe = createSwipeSteer({ threshold: 20 });
  swipe.start(50, 0);
  assert.deepEqual(swipe.move(70, 0), { press: 1 });
  assert.deepEqual(swipe.move(60, 0), { release: true });
  assert.equal(swipe.move(41, 0), null);
  assert.deepEqual(swipe.move(40, 0), { press: -1 });
  assert.deepEqual(swipe.end(), { release: true });
});

test('vertical travel waits for horizontal intent; ending discards the anchor', () => {
  const swipe = createSwipeSteer({ threshold: 30 });
  assert.equal(swipe.move(100, 10), null);
  swipe.start(20, 60);
  assert.equal(swipe.move(55, 120), null);
  assert.equal(swipe.end(), null);
  swipe.start(100, 100);
  assert.equal(swipe.move(70, 51), null);
  assert.deepEqual(swipe.move(70, 52), { press: -1 });
  assert.equal(swipe.move(70, 180), null);
});
