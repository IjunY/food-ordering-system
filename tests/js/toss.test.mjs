// 餵熊貓時的手勢：甩出去算不算丟中、飛的路線、摸到哪裡、戳太多次。node --test tests/js/*.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { arc, flung, tooMuch, zoneOf } from '../../frontend/js/toss.js';

const MOUTH = { x: 200, y: 100 };
// 從 (200, 500) 開始，每 10 毫秒移動 (dx, dy)
const swipe = (dx, dy, n = 8) => Array.from({ length: n }, (_, i) => ({ t: i * 10, x: 200 + dx * i, y: 500 + dy * i }));

test('a quick flick towards the panda reaches it', () => assert.equal(flung(swipe(0, -12), MOUTH, 72), true));
test('the aim does not have to be perfect', () => {
  assert.equal(flung(swipe(6, -12), MOUTH, 72), true);
  assert.equal(flung(swipe(-6, -12), MOUTH, 72), true);
});
test('sideways, down, or slow: the food goes back to the bag', () => {
  assert.equal(flung(swipe(12, 0), MOUTH, 72), false);
  assert.equal(flung(swipe(0, 12), MOUTH, 72), false);
  assert.equal(flung(swipe(0, -2), MOUTH, 72), false);
});
test('moved fast, then held still before letting go: not a flick', () => {
  assert.equal(flung(swipe(0, -12), MOUTH, 400), false);
});
test('no movement at all', () => {
  assert.equal(flung([], MOUTH, 0), false);
  assert.equal(flung([{ t: 0, x: 1, y: 1 }], MOUTH, 0), false);
  assert.equal(flung(swipe(0, 0), MOUTH, 72), false);
});

test('the food flies from the hand to the mouth, over the straight line', () => {
  const from = { x: 0, y: 500 };
  assert.deepEqual(arc(from, MOUTH, 0, 60), from);
  assert.deepEqual(arc(from, MOUTH, 1, 60), MOUTH);
  assert.deepEqual(arc(from, MOUTH, 0.5, 60), { x: 100, y: 240 });
});

test('head, belly, feet', () => assert.deepEqual([0, 0.5, 0.7, 0.95].map(zoneOf), ['head', 'head', 'belly', 'feet']));

test('seven quick pokes are too much, slow ones are fine', () => {
  const every = (ms, n) => Array.from({ length: n }, (_, i) => i * ms);
  assert.equal(tooMuch(every(300, 6)), false);
  assert.equal(tooMuch(every(300, 7)), true);
  assert.equal(tooMuch(every(1500, 20)), false);
  assert.equal(tooMuch([...every(300, 5), 9000, 9300]), false);
});
