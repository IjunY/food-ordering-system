// 店的種類和「常吃的排前面」。node --test tests/js/*.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { byTaste, kindsOf } from '../../frontend/js/taste.js';

const NOW = Date.parse('2026-12-28T04:00:00Z');
const stall = (id, kinds, wait_minutes, more) => ({ id, kinds, wait_minutes, is_open: true, is_accepting_orders: true, ...more });
const order = (restaurant_id, days, status = 'picked_up') => ({ restaurant_id, status, created_at: new Date(NOW - days * 864e5).toISOString() });
const ids = (stalls, orders) => byTaste(stalls, orders, NOW).list.map((s) => s.id).join('');

const STALLS = [stall('a', ['rice'], 9), stall('b', ['noodle'], 5), stall('c', ['drink'], 3), stall('d', ['noodle'], 7)];

test('nothing ordered yet: the fastest first', () => assert.equal(ids(STALLS, []), 'cbda'));
test('the stall ordered from most comes first, then others of that kind', () => {
  assert.equal(ids(STALLS, [order('d', 1), order('d', 2), order('a', 1)]), 'dabc');
});
test('last week counts for more than three months ago', () => {
  assert.equal(ids(STALLS, [order('a', 90), order('a', 91), order('b', 3)])[0], 'b');
});
test('cancelled orders do not count', () => assert.equal(ids(STALLS, [order('a', 1, 'cancelled')]), 'cbda'));
test('a favourite that takes no orders now goes last', () => {
  assert.equal(ids([stall('x', ['rice'], 1, { is_accepting_orders: false }), ...STALLS], [order('x', 1)]).at(-1), 'x');
});

test('kinds of the real stalls', () => {
  const { vendors, items } = JSON.parse(readFileSync(new URL('../../scripts/nthu_menu.json', import.meta.url), 'utf8'));
  const of = (name) => kindsOf(name, items.filter((i) => i.vendor === name).map((i) => ({ name: i.item_name_zh, category: i.category_zh }))).join();
  assert.equal(of('炭烤小姐'), 'rice');
  assert.equal(of('米麵研究所'), 'rice,noodle');
  assert.equal(of('珈名鮮茶'), 'drink');
  assert.equal(of('比司多早午餐'), 'light');
  assert.equal(of('韓棧鍋物'), 'hot');
  assert.equal(of('墨尼捲餅'), 'rice,light');
  assert.ok(vendors.every((v) => of(v.name_zh)), 'every stall is found under some kind');
});
