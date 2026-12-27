// 每一頁上方會動的場景。draw(p, 寬, 高, d)：d 是頁面給的資料（canvas 的 data-args，見 paint.js）。
// 寬高的單位是「格」，畫好再放大 scale 倍。
import { INK } from './grids.js';
import { sprite } from './pen.js';
import { FOOT, SIZE, bento } from './panda.js';
import { SW, bamboo, bank, cloud, drawStall, friend, hills, lamp, paving, place, pond, shade, sky, tree, word } from './places.js';
import { stallLook } from './looks.js';
import { CATCH, EAT, fx, isGrown, look } from '../pet.js';

let tick = 0;
export const now = () => tick;

// 熊貓在訂單頁等餐的位置：st → 走到哪裡
const SPOT = { '-1': 14, 0: 14, 1: 112, 2: 206, 3: 118, 4: 60 };
// 每張訂單各自記得牠走到哪裡：狀態更新時頁面會重畫，牠要從原本的位置繼續走
const walks = new Map();
function walkOf({ oid, st }) {
  let w = walks.get(oid);
  if (!w) walks.set(oid, (w = { x: SPOT[st], dir: 1, moving: false }));
  w.to = SPOT[st];
  w.home = st === 3 ? -1 : 1; // 取完餐往回走
  return w;
}

// 往前一格（110 毫秒一次，見 paint.js）
export function step() {
  tick++;
  if (fx.no) fx.no--;
  if (fx.hi) fx.hi--;
  if (fx.eat) fx.eat--;
  else if (fx.grow) fx.grow--;
  if (fx.act && !--fx.act.left) fx.act = null;
  if (fx.hearts.length) fx.hearts = fx.hearts.filter((h) => ++h.t < HEART);
  for (const w of walks.values()) {
    const gap = w.to - w.x;
    w.moving = gap !== 0;
    if (gap) { w.dir = Math.sign(gap); w.x += w.dir * Math.min(5, Math.abs(gap)); } else w.dir = w.home;
  }
}
// 使用者關掉動畫時：直接到最後的樣子
export function settle() {
  fx.eat = fx.grow = fx.no = fx.hi = 0;
  fx.act = null;
  fx.hearts = [];
  for (const w of walks.values()) Object.assign(w, { x: w.to, dir: w.home, moving: false });
}

// 坐著呼吸，偶爾動一下耳朵
const idle = (t) => (t % 46 < 2 || (t % 46 > 3 && t % 46 < 6) ? 'ear' : t % 14 < 7 ? 'sit' : 'breath');
const flip = (t, name) => name + (t >> 2) % 2;

// ---------- 夥伴頁：跟熊貓玩 ----------
// 牠站在哪一格、一共佔多大（四個階段的 [寬, 高]，含帽子）：餵食和摸牠都要對準（js/petplay.js）
export const GROUND = 63;
export const BODY = [[36, 34], [34, 34], [42, 41], [48, 48]];
const middle = (W) => Math.round(W / 2 + 14);
// 飼料送到嘴邊時，中心在哪一格
export function mouth(W) {
  const z = SIZE[(fx.grow ? fx.from : look()).stage] || { hy: 41, ry: 8 };
  return { x: middle(W) + 1, y: GROUND - FOOT + Math.round(z.hy + z.ry * 0.05 + 1.5) + 6 };
}
const HEART = 9; // 愛心飄多久（格）
// 被摸的反應：ticks＝多久，at(第幾格) → 姿勢和離開原地幾格
const ACTS = {
  pat: { ticks: 14, at: (n) => ({ pose: flip(n, 'pat') }) },
  laugh: { ticks: 16, at: (n) => ({ pose: `laugh${(n >> 1) % 2}`, dx: n % 2 }) },
  hop: { ticks: 14, at: (n) => { const dy = [0, -3, -5, -6, -5, -3, 0][n % 7]; return { pose: dy ? 'wave' : 'breath', dy }; } },
  sulk: { ticks: 32, at: (n) => ({ pose: flip(n >> 1, 'nap') }) },
  stir: { ticks: 10, at: (n) => ({ pose: 'sit', dx: n % 4 < 2 ? 1 : -1 }) }, // 新生兒在籃子裡動一動
};
export const react = (name) => { fx.act = { name, left: ACTS[name].ticks }; };

export const SCENES = {
  // 首頁：成功湖邊
  home: { scale: 3, h: 88, draw(p, W, H) {
    sky(p, W, 54); cloud(p, 8, 22); cloud(p, W - 34, 26); hills(p, W, 44);
    pond(p, W, 60, 14, tick); p.ctx.drawImage(bamboo(), 8, 15);
    bank(p, W, 72, H); shade(p, W - 28, 82, 18);
    place(p, { ...look(), pose: idle(tick) }, W - 28, 82);
  } },
  // 某一家攤位前面。d＝{ id, name, ahead, shut }
  stall: { scale: 3, h: 80, draw(p, W, H, d) {
    const v = stallLook(d);
    sky(p, W, 50); cloud(p, 26, 24); hills(p, W, 42); bank(p, W, 55, H); paving(p, W, 60);
    p.ctx.drawImage(drawStall(v, (tick >> 3) % 2), W - SW - 5, 20);
    p.e(35, 74, 17, 1.6, '#CDB47C');
    place(p, { ...look(), pose: v.shut ? flip(tick, 'nap') : tick % 60 < 16 ? flip(tick, 'hi') : idle(tick) }, 35, 74);
  } },
  // 品項頁：照片框（HTML 疊在上面，第 25 到 91 列）後面有人在偷看。d＝{ id, name }
  item: { scale: 3, h: 101, draw(p, W, H, d) {
    const v = stallLook(d), me = look(), z = SIZE[me.stage];
    p.r(0, 0, W, H, v.wall); for (let i = 3; i < W; i += 9) p.r(i, 0, 1, H, '#17242E0D');
    place(p, { ...me, form: null, pose: tick % 40 < 20 && z ? 'catch' : idle(tick), look: -1 }, W - 30, z ? 25 + FOOT - Math.round(z.hy + z.ry * 0.55) : 33);
    p.r(0, 91, W, 1, INK); p.r(0, 92, W, 2, '#E0AE72'); p.r(0, 94, W, H, '#C98A4B'); for (let i = 5; i < W; i += 13) p.r(i, 95, 1, H, '#A86E38');
  } },
  // 訂單頁：照訂單狀態往攤位走過去。d＝{ oid, st, id, name }，st 見 parts.js 的 stepOf
  order: { scale: 3, h: 95, draw(p, W, H, d) {
    const { st } = d, v = stallLook(d), w = walkOf(d), mine = look();
    p.r(0, 0, W, 13, '#9ADCEC'); p.ctx.save(); p.ctx.translate(0, 13); // 上面多留一段天空放對話框
    const cam = Math.round(Math.max(0, Math.min(1, (w.x - SPOT[0]) / (SPOT[2] - SPOT[0]))) * (330 - W)), far = Math.round(cam * 0.4);
    sky(p, W, 50); for (let i = 0; i < 4; i++) cloud(p, 14 + i * 74 - Math.round(cam * 0.2), 22 + (i % 2) * 7);
    hills(p, W, 44, far);
    for (const [x, bw, h] of [[44, 46, 24], [150, 60, 30]]) { const X = x - far; p.r(X, 60 - h, bw, h, '#D98F6A'); p.r(X, 60 - h, bw, 2, '#A85F42'); for (let i = 4; i < bw - 5; i += 7) for (let j = 5; j < h - 6; j += 7) p.r(X + i, 60 - h + j, 4, 4, '#FBE8C8'); }
    bank(p, W, 58, H, cam); paving(p, W, 68, cam);
    for (const [x, k] of [[-10, 0], [98, 0], [186, 1]]) p.ctx.drawImage(tree(k), x - cam, 20);
    p.ctx.drawImage(bamboo(), 66 - cam, 6);
    for (const x of [54, 176, 242]) p.ctx.drawImage(lamp(), x - cam, 30);
    p.ctx.drawImage(drawStall(v, (tick >> 3) % 2, false), 270 - cam, 24);
    if (st === 2) p.ctx.drawImage(sprite('lunch', 13, 11, (q) => bento(q, 1, 1)), 281 - cam, 50 - (tick % 8 < 4 ? 0 : 1));
    const pose = w.moving ? (tick % 2 ? 'walk0' : 'walk1') : st === 1 ? flip(tick >> 1, 'nap') : st === 2 ? flip(tick, 'hi') : st === 4 ? flip(tick, 'flag') : idle(tick);
    const x = w.x - cam + 30, dy = 76;
    p.e(x, dy, 17, 1.6, '#CDB47C');
    p.ctx.save(); if (w.dir < 0) { p.ctx.translate(2 * x, 0); p.ctx.scale(-1, 1); }
    place(p, { ...mine, pose, bag: st === 3 }, x, dy); p.ctx.restore(); p.ctx.restore();
  } },
  // 夥伴頁
  pet: { scale: 4, h: 66, draw(p, W, H) {
    sky(p, W, 44); cloud(p, W - 38, 17); hills(p, W, 30); pond(p, W, 44, 10, tick);
    p.ctx.drawImage(bamboo(), W - 21, -6); p.ctx.drawImage(bamboo(), -18, 16);
    bank(p, W, 53, H);
    const x = middle(W), y = GROUND, mine = look();
    const hearts = () => { for (const h of fx.hearts) p.grid('love', h.x - 3 + (h.t >> 1) % 2, h.y - 3 - h.t * 2); };
    p.e(x, y, 20, 2, '#7DB94C');
    if (!fx.eat && fx.grow > 0) { // 長大：新舊兩個樣子輪流閃白
      const old = fx.grow % 4 > 1 && fx.grow > 4;
      place(p, { ...(old ? fx.from : mine), ghost: '#FFFFFF' }, x, y);
      for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, d = 40 - fx.grow; p.r(x + Math.cos(a) * d, 38 + Math.sin(a) * d * 0.7, 2, 2, i % 2 ? '#FFC93C' : '#FFFFFF'); }
      return;
    }
    const me = fx.grow ? fx.from : mine, t = EAT - fx.eat; // 吞下去之前還是原本的大小
    if (!fx.eat) {
      const { act, hold } = fx, { pose, dx = 0, dy = 0 } = act ? ACTS[act.name].at(ACTS[act.name].ticks - act.left)
        : { pose: fx.no ? 'sit' : hold ? (hold.near ? 'catch' : tick % 6 < 3 ? 'ear' : 'sit') : fx.say === 'full' ? flip(tick, 'flag') : isGrown() && tick % 60 < 22 ? 'wave' : fx.hi ? flip(tick, 'hi') : idle(tick) };
      place(p, { ...me, pose, look: hold && !hold.near ? hold.side : 1 }, x + dx + (fx.no ? (fx.no % 4 < 2 ? 1 : -1) : 0), y + dy);
      hearts(); return;
    }
    if (t < CATCH) place(p, { ...me, pose: 'catch' }, x, y); // 飼料正飛過來
    else if (t < 15) place(p, { ...me, pose: t % 2 ? 'chew0' : 'chew1', food: fx.food, bite: Math.floor((t - CATCH) / 3) }, x, y);
    else place(p, { ...me, pose: flip(tick, 'hi') }, x, y);
    if (t > 11) p.grid('heart', x + 17, 30 - (t - 11) * 2);
    hearts();
  } },
  // AI 點餐：站在菜單看板旁邊
  chat: { scale: 3, h: 74, draw(p, W, H) {
    sky(p, W, 44); cloud(p, 30, 21); cloud(p, W - 26, 27); hills(p, W, 40); bank(p, W, 52, H);
    p.ctx.drawImage(sprite('board', 46, 42, (q) => {
      q.r(5, 30, 3, 11, '#8F5A2E'); q.r(38, 30, 3, 11, '#8F5A2E'); q.r(1, 1, 44, 31, '#C98A4B'); q.r(1, 1, 44, 2, '#E0AE72'); q.r(4, 5, 38, 24, '#2F5148');
      [['bowl', 6], ['ramen', 17], ['cup', 28]].forEach(([k, x]) => q.grid(k, x, 7)); for (const [x, w] of [[7, 9], [18, 10], [30, 8]]) { q.r(x, 21, w, 1, '#DCEBDD'); q.r(x, 24, w - 3, 1, '#FFC93C'); }
    }), 14, 27);
    shade(p, W - 48, 69, 18);
    place(p, { ...look(), pose: tick % 80 < 14 ? flip(tick, 'hi') : idle(tick), look: -1 }, W - 48, 69);
  } },
  // 團購：大家圍著野餐墊。d＝{ n: 幾個人 }
  picnic: { scale: 3, h: 80, draw(p, W, H, d) {
    const n = Math.min(5, d.n), cx = Math.round(W * 0.42);
    sky(p, W, 44); cloud(p, 40, 22); hills(p, W, 40); bank(p, W, 50, H); p.ctx.drawImage(tree(1), W - 34, 14);
    for (let i = 0; i < n; i++) p.ctx.drawImage(friend(i), Math.round(cx + (i - (n - 1) / 2) * 17 - 7), 42 + (i % 2 ? 0 : 2) + ((tick + i * 5) % 30 < 2 ? -1 : 0));
    p.ctx.drawImage(sprite('blanket', 86, 20, (q) => { for (let y = 1; y < 19; y++) for (let x = 0; x < 72; x++) { const c = ((x >> 3) + ((y - 1) >> 2)) % 2; q.r(Math.round(x + 13 - y * 0.6), y, 1, 1, c ? '#FFFFFF' : '#E8574A'); } }), cx - 43, 57);
    p.ctx.drawImage(sprite('lunch', 13, 11, (q) => bento(q, 1, 1)), cx - 18, 58); p.ctx.drawImage(sprite('lunch', 13, 11, (q) => bento(q, 1, 1)), cx + 14, 62);
    p.grid('cup', cx - 1, 57);
    place(p, { ...look(), pose: flip(tick >> 1, 'nap'), look: -1 }, W - 24, 78);
  } },
  // 花園：養大的都住在這裡，畫最近的四隻。d＝{ forms: 每一隻長成的樣子 }
  garden: { scale: 2, h: 74, draw(p, W, H, d) {
    sky(p, W, 40); cloud(p, 18, 8); cloud(p, W - 44, 14); hills(p, W, 32); bank(p, W, 46, H);
    p.ctx.drawImage(bamboo(), -12, -8); p.ctx.drawImage(bamboo(), W - 28, -8); p.ctx.drawImage(tree(1), Math.round(W * 0.66), 2);
    d.forms.slice(-4).forEach((form, i, all) => { const X = Math.round(W * (i + 1) / (all.length + 1)), y = 70 - (i % 2) * 4; shade(p, X, y, 18); place(p, { stage: 3, form, pose: (tick + i * 9) % 70 < 18 ? 'wave' : idle(tick + i * 7) }, X, y); });
  } },
  // 帳號頁：宿舍房間，開著冷氣，外面在颳風
  room: { scale: 3, h: 86, draw(p, W, H) {
    p.r(0, 0, W, H, '#F7E2BE'); for (let i = 4; i < W; i += 10) p.r(i, 0, 1, 64, '#EFD3A4');
    p.r(0, 63, W, 1, '#8F5A2E'); p.r(0, 64, W, 3, '#E0AE72'); p.r(0, 67, W, H, '#C98A4B'); for (let y = 71; y < H; y += 5) { p.r(0, y, W, 1, '#B47840'); for (let i = (y * 7) % 23; i < W; i += 31) p.r(i, y - 4, 1, 4, '#B47840'); }
    // 窗戶
    p.r(9, 23, 36, 29, INK); p.r(10, 24, 34, 27, '#8F5A2E'); p.r(12, 26, 30, 23, '#9ADCEC'); p.r(12, 40, 30, 9, '#6DB886'); p.r(12, 38, 12, 4, '#6DB886');
    for (let i = 0; i < 3; i++) { const x = 42 - ((tick * 2 + i * 13) % 42); if (x > 11 && x < 38) p.r(x, 29 + i * 5, 5, 1, '#FFFFFF'); }
    { const x = 42 - (tick * 3) % 60; if (x > 12 && x < 40) p.r(x, 33 + (tick >> 1) % 4, 2, 1, '#4FA657'); }
    p.r(26, 26, 2, 23, '#8F5A2E'); p.r(8, 51, 38, 2, '#E0AE72'); p.r(8, 53, 38, 1, INK);
    // 牆上的三角旗
    if (W > 114) p.ctx.drawImage(sprite('banner', 27, 13, (q) => { q.r(1, 1, 25, 11, '#7B4FA0'); q.r(1, 1, 25, 2, '#9670B8'); for (let i = 0; i < 5; i++) q.ctx.clearRect(21 + i, 6 - i, 1, 1 + i * 2); word(q, 'NTHU', 4, 5, '#FFFFFF'); }), 49, 44);
    // 冷氣
    const ax = 51; p.r(ax - 1, 22, 38, 13, INK); p.r(ax, 23, 36, 11, '#FFFFFF'); p.r(ax, 30, 36, 1, '#C6DBDC'); p.r(ax + 3, 32, 30, 1, '#5C7185'); p.r(ax + 3, 25, 3, 2, '#4FA657');
    for (let i = 0; i < 4; i++) { const k = (tick + i * 4) % 12; if (k < 5) p.dots([[ax + 6 + i * 8 + (k >> 1), 36 + k], [ax + 7 + i * 8 + (k >> 1), 37 + k, 1, 2]], '#6FBFD6'); }
    // 書桌
    p.r(3, 59, 40, 3, INK); p.r(4, 59, 38, 2, '#B87C46'); p.r(6, 62, 3, 14, '#8F5A2E'); p.r(37, 62, 3, 14, '#8F5A2E');
    p.r(16, 50, 15, 9, INK); p.r(17, 51, 13, 7, '#BFE3EE'); p.r(19, 53, 6, 1, '#FFFFFF'); p.r(14, 58, 19, 1, '#5C7185'); p.grid('cup', 31, 48);
    // 懶骨頭
    const bx = W - 27; p.e(bx, 76, 29, 1.8, '#A86E38'); p.e(bx, 66, 27, 10, INK); p.e(bx, 66, 26, 9, '#7B4FA0'); p.e(bx - 6, 62, 14, 4, '#9670B8');
    place(p, { ...look(), pose: idle(tick), look: -1 }, bx, 73);
  } },
  // 登入頁
  gate: { scale: 4, h: 72, draw(p, W, H) {
    sky(p, W, 48); cloud(p, 8, 18); cloud(p, W - 30, 24); hills(p, W, 36); pond(p, W, 50, 10, tick); p.ctx.drawImage(bamboo(), -9, 2); p.ctx.drawImage(bamboo(), W - 25, 6);
    bank(p, W, 58, H); const x = Math.round(W / 2); p.e(x, 69, 20, 2, '#7DB94C'); place(p, { stage: 3, pose: tick % 34 < 26 ? 'wave' : 'stand' }, x, 69);
  } },
  // 一般頁面上方的一小條天空和草地
  strip: { scale: 3, h: 31, draw(p, W, H) { p.r(0, 0, W, H, '#9ADCEC'); p.r(0, 16, W, H, '#B8E8EF'); cloud(p, W - 62, 14); cloud(p, W - 26, 13); hills(p, W, 26); bank(p, W, 27, H); } },
};
