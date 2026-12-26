// 夥伴頁的手勢：把飼料拖到熊貓嘴邊（或往牠甩過去），還有來回撫摸牠。
// 這裡只管手指（滑鼠）和飛來飛去的飼料；吃不吃得下、說什麼話由 pages/pet.js 決定。
// 拖曳不是唯一的方法：點一下飼料、用鍵盤按也會餵（pages/pet.js 的 pet-feed）。
import { CATCH, EAT, FOODS, fx } from './pet.js';
import { icon } from './pixel/grids.js';
import { still } from './pixel/paint.js';
import { SCENES, mouth } from './pixel/scenes.js';
import { arc, flung } from './toss.js';

const SIZE = 48; // 飼料圖示的大小，跟場景裡的格子一樣大（12 格 × 4）
const START = 8; // 手指移動幾像素才算拖，不到就是點一下
const LIFT = 34; // 用手指拖的時候，飼料浮在手指上面，才看得到
const ROOM = 18; // 離熊貓多近就算送到嘴邊
const STROKE = 44; // 每摸這麼長的距離，冒一顆愛心
const TICK = 110; // 場景一格的時間（pixel/paint.js）

let on = {}; // pages/pet.js 給的：give(food, near) → 吃了沒；aim(near)；stroke(spot)；end()
let held = null; // 正拿著的飼料
let rub = null; // 正在摸
export const busy = () => !!(held?.el || rub?.far);

// ---------- 位置 ----------
const canvas = () => document.querySelector('canvas[data-scene=pet]');
function mouthAt() {
  const c = canvas();
  if (!c) return null; // 已經換頁了
  const box = c.getBoundingClientRect(), k = SCENES.pet.scale, m = mouth(c.width);
  return { x: box.left + m.x * k, y: box.top + m.y * k };
}
// 畫面上的位置 → 場景裡的第幾格
export function spotAt(x, y) {
  const box = canvas().getBoundingClientRect(), k = SCENES.pet.scale;
  return { x: Math.round((x - box.left) / k), y: Math.round((y - box.top) / k) };
}
const slotAt = (food) => () => {
  const box = document.querySelector(`[data-food="${food}"] .pixi`)?.getBoundingClientRect();
  return box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null;
};
function onPanda({ x, y }, room = 0) {
  const b = document.querySelector('.pat')?.getBoundingClientRect();
  return !!b && x > b.left - room && x < b.right + room && y > b.top - room && y < b.bottom + room;
}

// ---------- 飛在畫面上的飼料 ----------
function sprite(food, at) {
  const el = document.createElement('div');
  el.className = 'flying';
  el.innerHTML = icon(FOODS[food], SIZE);
  put(el, at);
  document.body.append(el);
  return el;
}
const put = (el, { x, y }) => { el.style.transform = `translate(${Math.round(x - SIZE / 2)}px,${Math.round(y - SIZE / 2)}px)`; };
// to 每一格重新問：頁面可能正在捲動或重畫。ready：到了以後還要等什麼
function fly(el, from, to, ms, { high = 0, ready = () => true, done } = {}) {
  const start = performance.now();
  const frame = (now) => {
    const goal = to(), k = Math.min(1, Math.max(0, (now - start) / ms));
    if (!goal || still.matches || (k === 1 && (ready() || now - start > ms + 300))) { el.remove(); done?.(); return; }
    put(el, arc(from, goal, k, high));
    requestAnimationFrame(frame);
  };
  frame(start);
}
// 飛進嘴裡：場景裡的熊貓張著嘴等 CATCH 格，然後手上拿著同一個飼料開始咬
function toMouth(el, from, ticks) {
  if (still.matches) { el.remove(); return; } // 關掉動畫：畫面已經是吃完的樣子
  fx.eat = EAT - CATCH + ticks;
  fly(el, from, mouthAt, (ticks - 0.5) * TICK, { high: ticks > 2 ? 70 : 0, ready: () => fx.eat <= EAT - CATCH });
}
// 點一下就餵：飼料自己從袋子飛過去
export function toss(food, from) {
  if (still.matches) return;
  toMouth(sprite(food, from), from, CATCH);
}
export const inBag = (food) => slotAt(food)();

// ---------- 拖飼料 ----------
function lift() {
  const c = canvas();
  held.el = sprite(held.food, held);
  held.btn.classList.add('held');
  document.documentElement.classList.add('dragging');
  // 熊貓不在畫面上就捲回去，才有地方放
  if (c && c.getBoundingClientRect().top < 0) scrollTo({ top: 0, behavior: still.matches ? 'auto' : 'smooth' });
}
function drag(ev) {
  if (!held.el) {
    if (Math.hypot(ev.clientX - held.x0, ev.clientY - held.y0) < START) return;
    lift();
  }
  held.x = ev.clientX;
  held.y = ev.clientY - (ev.pointerType === 'mouse' ? 0 : LIFT);
  held.trail.push({ t: ev.timeStamp, x: held.x, y: held.y });
  if (held.trail.length > 20) held.trail.shift();
  put(held.el, held);
  const near = onPanda(held, ROOM), was = fx.hold?.near ?? false;
  fx.hold = { near, side: held.x < (mouthAt()?.x ?? 0) ? -1 : 1 };
  if (near !== was) on.aim(near);
}
function letGo(ev) {
  const { el, btn, food, x, y, trail } = held, goal = mouthAt();
  held = fx.hold = null;
  if (!el) return; // 沒有移動：是點一下，交給 pet-feed
  swallowClick();
  document.documentElement.classList.remove('dragging');
  const near = onPanda({ x, y }, ROOM);
  const thrown = !near && !!goal && ev.type === 'pointerup' && flung(trail, goal, ev.timeStamp);
  if (ev.type === 'pointerup' && (near || thrown) && on.give(food, near)) toMouth(el, { x, y }, near ? 2 : CATCH);
  // 沒送到，或牠吃不下：回到袋子裡
  else fly(el, { x, y }, slotAt(food), 220, { done: () => btn.classList.remove('held') });
  on.end();
}

// ---------- 摸熊貓 ----------
function stroke(ev) {
  rub.far += Math.hypot(ev.clientX - rub.x, ev.clientY - rub.y);
  rub.x = ev.clientX;
  rub.y = ev.clientY;
  if (rub.far - rub.last < STROKE || !onPanda(rub)) return;
  rub.last = rub.far;
  rub.on = true;
  on.stroke(spotAt(rub.x, rub.y));
}

// ---------- 事件 ----------
// 都掛在 document 上：餵完會重畫頁面，原本按著的按鈕可能已經不在了
export function startPlay(handlers) {
  on = handlers;
  document.addEventListener('pointerdown', (ev) => {
    if (!ev.isPrimary || ev.button) return; // 第二根手指、滑鼠右鍵
    if (held) letGo({ type: 'pointercancel' }); // 上一次沒收到放開（例如在視窗外面放的）
    rub = null;
    const btn = ev.target.closest('.food:not(:disabled)');
    const at = { x: ev.clientX, y: ev.clientY, id: ev.pointerId };
    if (btn) held = { ...at, x0: at.x, y0: at.y, btn, food: btn.dataset.food, trail: [] };
    else if (ev.target.closest('.pat')) rub = { ...at, far: 0, last: 0 };
  });
  document.addEventListener('pointermove', (ev) => {
    if (held?.id === ev.pointerId) drag(ev);
    else if (rub?.id === ev.pointerId) stroke(ev);
  });
  for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, (ev) => {
    if (held?.id === ev.pointerId) letGo(ev);
    else if (rub?.id === ev.pointerId) { if (rub.on) swallowClick(); rub = null; on.end(); }
  });
  document.addEventListener('click', (ev) => {
    if (!swallow) return;
    ev.stopPropagation();
    ev.preventDefault();
  }, true);
}
// 拖完、摸完放開時瀏覽器還會送一次 click，不要當成又點了一下
let swallow = false;
function swallowClick() {
  swallow = true;
  setTimeout(() => { swallow = false; }, 40);
}
