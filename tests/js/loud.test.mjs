import test from 'node:test';
import assert from 'node:assert/strict';
import { loudness, TICK } from '../../frontend/js/loud.js';

// 說話的音量忽大忽小：每五格有一格很小聲
const speech = (n, peak) => Array.from({ length: n }, (_, i) => (i % 5 === 4 ? peak * 0.2 : peak * (0.7 + 0.3 * Math.sin(i))));
function run(ear, levels, aloud, from = 0) {
  let started = null;
  levels.forEach((x, i) => { ear.sample(x, { aloud, at: from + i * TICK }); if (started == null && ear.talking()) started = (i + 1) * TICK; });
  return started;
}

test('its own voice does not count, a customer on top of it does', () => {
  for (const leak of [0, 0.004, 0.02]) {
    const ear = loudness();
    run(ear, Array(25).fill(0.003), false);
    assert.equal(run(ear, speech(150, leak), true), null, `leaks ${leak}`);
    const took = run(ear, speech(20, Math.max(0.05, leak * 5)), true);
    assert.ok(took && took <= 400, `leaks ${leak}: heard after ${took} ms`);
    assert.equal(ear.clean(), leak < 0.006);
  }
});

test('nothing is decided before it knows how loud it is itself', () => {
  const ear = loudness();
  assert.equal(run(ear, speech(19, 0.1), true), null);
  assert.ok(!ear.clean());
});

test('a cough or a knock is not talking', () => {
  const ear = loudness();
  assert.equal(run(ear, [...Array(25).fill(0.003), 0.3, 0.2, 0.1, ...Array(25).fill(0.003)], false), null);
});

test('a noisy canteen becomes the new silence, somebody talking does not', () => {
  const ear = loudness();
  run(ear, Array(1500).fill(0.03), false);
  ear.forget();
  assert.equal(run(ear, Array(50).fill(0.03), false), null);
  assert.ok(run(ear, speech(20, 0.15), false));
  const quiet = loudness();
  const talk = speech(250, 0.06);
  run(quiet, talk, false);
  assert.ok(quiet.talking(), 'still heard after ten seconds');
});

test('how long it has been silent, and what a mistake teaches', () => {
  const ear = loudness();
  run(ear, speech(20, 0.06), false, 0);
  assert.ok(ear.silent(20 * TICK + 700) >= 700);
  run(ear, speech(60, 0.004), true, 2000);
  assert.ok(run(ear, speech(20, 0.02), true, 5000));
  ear.mistaken({ aloud: true });
  ear.mistaken({ aloud: true });
  assert.equal(run(ear, speech(20, 0.02), true, 7000), null, 'the same sound again');
  ear.right();
});
