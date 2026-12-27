// 校園裡的東西：排隊的人、攤位、樹、湖、步道。
import { G, INK } from './grids.js';
import { sprite } from './pen.js';
import { FOOT, panda } from './panda.js';

// ---------- 人、攤位、植物 ----------
const LOOKS = [['#3A2A22', '#E76F51', '#2F5C9E'], ['#17242E', '#4F9DDE', '#FFC93C'], ['#6B4425', '#7BC47F', '#D9402F'], ['#17242E', '#F4F7EA', '#3AA66B'], ['#4A2F27', '#C08BD6', '#17242E']];
export const person = (i) => sprite('p' + i, 10, 16, (p) => { // 排隊的人（背面）
  const [hair, top, sack] = LOOKS[i % 5];
  p.r(3, 1, 4, 4, hair); p.r(2, 2, 6, 3, hair); p.r(4, 5, 2, 1, '#F0C08F'); p.r(2, 6, 6, 5, top); p.r(3, 7, 4, 4, sack); p.r(3, 11, 1, 3, '#33475B'); p.r(6, 11, 1, 3, '#33475B');
});
export const friend = (i) => sprite('f' + i, 14, 17, (p) => { // 坐著的朋友（正面）
  const [hair, top] = LOOKS[i % 5];
  p.e(7, 5.5, 5, 4.6, hair); p.r(4, 5, 6, 5, '#F6CDA4'); p.r(3, 3, 8, 2, hair); if (i % 2) { p.r(2, 5, 2, 6, hair); p.r(10, 5, 2, 6, hair); }
  p.dots([[5, 7], [8, 7]], INK); p.r(6, 9, 2, 1, '#C9705A'); p.r(3, 11, 8, 5, top); p.r(2, 12, 1, 3, top); p.r(11, 12, 1, 3, top); p.r(6, 11, 2, 1, '#F6CDA4');
});
const grey = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); const v = Math.round((r * 0.3 + g * 0.59 + b * 0.11) * 0.7 + 50); return `rgb(${v},${v + 4},${v + 3})`; };
// 一家攤位，59×53。v＝looks.js 的樣子再加上 { id, ahead: 前面幾單, shut: 沒在接單 }。
// 櫃檯前站幾個人＝前面有幾單（最多畫 5 個，再多就站不下）
export const SW = 59;
export const SH = 53;
const QUEUE = 5;
export const drawStall = (v, f, people = true) => sprite(`s${v.id}/${f}/${v.shut ? 'x' : people ? Math.min(QUEUE, v.ahead) : ''}`, SW, SH, (p) => {
  const at = (img, x, y) => p.ctx.drawImage(img, x, y);
  at(sprite(`b${v.id}/${v.shut}`, SW, SH, (q) => {
    q.ctx.translate(0, -3);
    q.r(6, 21, 47, 27, v.wall);
    q.r(4, 16, 51, 5, v.roof); q.r(4, 16, 51, 1, '#FFFFFF33');
    for (let i = 0; i < 17; i++) q.r(4 + i * 3, 21, 3, i % 2 ? 7 : 8, v.awn[i % 2]);
    q.r(4, 21, 51, 1, '#17242E22'); q.r(4, 27, 51, 1, '#17242E2E');
    if (v.shut) { q.r(10, 30, 39, 10, '#AEB8B5'); for (let y = 31; y < 40; y += 2) q.r(10, y, 39, 1, '#8D9A98'); }
    else {
      q.r(10, 30, 39, 10, '#3B2B30'); q.r(10, 30, 39, 1, INK); q.r(13, 30, 2, 2, '#FFE08A'); q.r(44, 30, 2, 2, '#FFE08A');
      q.r(12, 36, 5, 4, '#B9C5CE'); q.r(42, 35, 5, 5, '#C98A4B');
      q.r(35, 33, 5, 4, '#F0C08F'); q.r(35, 31, 5, 2, '#FFFFFF'); q.r(34, 37, 7, 3, v.awn[0]); q.dots([[36, 34], [38, 34]], INK);
      if (v.extra === 'noren') for (let i = 0; i < 5; i++) q.r(10 + i * 8, 29, 7, 4, '#2F5C9E');
    }
    q.r(7, 40, 45, 2, '#E0AE72'); q.r(8, 42, 43, 6, '#B87C46'); for (let x = 14; x < 50; x += 7) q.r(x, 42, 1, 6, '#8F5A2E');
    if (v.extra === 'lantern') for (const x of [6, 51]) { q.r(x, 28, 1, 2, INK); q.e(x + 0.5, 33, 3, 3.5, '#E2402F'); q.r(x - 2, 33, 5, 1, '#FFC93C'); }
    q.ctx.setTransform(1, 0, 0, 1, 0, 0);
  }), 0, 0);
  const rows = G[v.icon], last = rows.findLastIndex((row) => row.includes('k'));
  p.grid(v.icon, 23, 12 - last, v.shut ? grey : undefined);
  if (!v.shut && v.icon !== 'cup') p.dots(f ? [[19, 5, 1, 3], [18, 2, 1, 2], [38, 3, 1, 3], [39, 7, 1, 2]] : [[18, 6, 1, 3], [19, 3, 1, 2], [39, 4, 1, 3], [38, 8, 1, 2]], '#FFFFFF'); // 熱氣
  if (people && !v.shut) for (let i = 0; i < Math.min(QUEUE, v.ahead); i++) at(person(i), 25 - i * 9 + (i > 2 ? 45 : 0), 34 + (i % 2));
}, null);
// 遮雨棚的一小段，16×9：掛在菜單和帳單上面，橫向重複
export const awning = (v) => sprite('a' + v.id, 16, 9, (p) => {
  for (const i of [0, 1]) { p.r(i * 8, 0, 8, 7, INK); p.r(i * 8, 0, 8, 6, v.awn[i]); p.r(i * 8 + 1, 6, 6, 2, INK); p.r(i * 8 + 1, 6, 6, 1, v.awn[i]); }
  p.r(0, 0, 16, 1, INK); p.r(0, 1, 16, 1, '#17242E22');
}, null);
export const tree = (k) => sprite('tree' + k, 40, 50, (p) => {
  p.r(18, 34, 5, 14, '#8A5A34'); p.r(18, 34, 2, 14, '#6B4425');
  const [a, b, c] = k ? ['#3F9150', '#5DB35B', '#86CF6B'] : ['#2F7D58', '#46A066', '#79C878'];
  p.e(20, 20, 17, 13, a); p.e(12, 26, 10, 9, a); p.e(29, 26, 9, 9, a); p.e(19, 17, 13, 9, b); p.e(28, 22, 7, 6, b); p.e(16, 14, 6, 4, c); p.e(27, 19, 4, 2.5, c);
});
export const lamp = () => sprite('lamp', 9, 40, (p) => { p.r(4, 8, 1, 31, '#33475B'); p.r(2, 2, 5, 6, '#FFE9A8'); p.r(1, 1, 7, 1, '#33475B'); p.r(2, 38, 5, 1, '#33475B'); });
const leaf = (p, x, y, d, c, n = 7) => { for (let i = 0; i < n; i++) p.r(x + d * i, y + (i >> 1), 1, i < n - 2 ? 2 : 1, c); };
// 一叢竹子，40×64，根在最後一列
export const bamboo = () => sprite('bamboo', 40, 64, (p) => {
  for (const [x, top, dark] of [[8, 14, 1], [27, 8, 1], [17, 3, 0]]) {
    const [a, b, c] = dark ? ['#4E9F55', '#76BE68', '#35783F'] : ['#6DBB58', '#A5E07F', '#478F45'];
    p.r(x, top, 4, 63 - top, a); p.r(x, top, 1, 63 - top, b); p.r(x + 3, top, 1, 63 - top, c);
    for (let y = top + 8, i = 0; y < 60; y += 10, i++) { p.r(x - 1, y, 6, 1, c); p.r(x, y + 1, 4, 1, b); if (i < 3) { const d = (i + dark) % 2 ? 1 : -1; leaf(p, d > 0 ? x + 4 : x - 1, y - 3, d, dark ? '#3F9150' : '#5DB35B'); leaf(p, d > 0 ? x + 4 : x - 1, y + 1, d, dark ? '#2F7D58' : '#3F9150'); } }
    leaf(p, x + 3, top - 2, 1, '#5DB35B'); leaf(p, x, top - 2, -1, '#3F9150');
  }
}, '#22563A');
// 盆栽，24×32：架子上空一格時放這個
export const potted = () => sprite('pot', 24, 32, (p) => {
  for (const [x, top, c] of [[8, 10, '#5DB35B'], [14, 6, '#6DBB58'], [11, 13, '#4E9F55']]) { p.r(x, top, 2, 14, c); for (let y = top + 3; y < 21; y += 4) p.r(x, y, 2, 1, '#35783F'); leaf(p, x + 2, top - 1, 1, '#5DB35B', 6); leaf(p, x - 1, top, -1, '#3F9150', 6); }
  p.r(6, 20, 12, 2, '#E8693A'); p.r(7, 22, 10, 7, '#C8502A'); p.r(7, 22, 2, 7, '#E8693A');
});

// ---------- 背景 ----------
export const sky = (p, W, H) => { p.r(0, 0, W, H, '#9ADCEC'); p.r(0, H * 0.45, W, H, '#B8E8EF'); p.r(0, H * 0.72, W, H, '#D3F1F0'); };
export const cloud = (p, x, y, k = 1) => { p.r(x + 4 * k, y, 9 * k, 3, '#FFFFFF'); p.r(x, y + 3, 20 * k, 4, '#FFFFFF'); p.r(x + 2, y + 7, 16 * k, 1, '#E4F6F8'); };
export const hills = (p, W, y, off = 0) => { for (let i = -1; i < W / 14 + 2; i++) { const x = i * 14 - (off % 14); const n = (i + Math.floor(off / 14)) * 7919 % 5; p.e(x + 7, y + 4 - (n + 5) % 5, 10, 9, '#6DB886'); } p.r(0, y + 4, W, 14, '#6DB886'); for (let i = 0; i < W; i += 5) p.r(i, y + 3 + (i % 3), 2, 1, '#8FCF9A'); };
export const pond = (p, W, y, h, t) => {
  p.r(0, y, W, h, '#3FA3AE'); p.r(0, y, W, 1, '#2B7D88'); p.r(0, y + 1, W, 2, '#69C0C4');
  for (let i = 0; i < 9; i++) p.r((i * 37 + (t >> 3) % 2 * 2) % W, y + 4 + (i * 5) % Math.max(1, h - 5), 5 + i % 4, 1, i % 3 ? '#69C0C4' : '#C6ECEB');
};
export const bank = (p, W, y, H, off = 0) => {
  p.r(0, y, W, H - y, '#A6D86E'); p.r(0, y, W, 1, '#5E9A3C'); p.r(0, y + 1, W, 1, '#C4EA8E');
  for (let i = 0; i < 26; i++) { const x = ((i * 53 + i * i * 7 - off) % (W + 40) + W + 40) % (W + 40) - 4; const yy = y + 4 + (i * 11 + i * i * 5) % Math.max(4, H - y - 5); p.dots([[x, yy], [x + 2, yy], [x + 1, yy + 1]], '#7DB94C'); }
};
export const paving = (p, W, y, off = 0) => { p.r(0, y, W, 18, '#EBD9AE'); p.r(0, y, W, 1, '#B99B62'); for (let x = -(off % 12); x < W; x += 12) { p.r(x, y + 1, 1, 8, '#D8C08C'); p.r(x + 6, y + 9, 1, 9, '#D8C08C'); } p.r(0, y + 9, W, 1, '#D8C08C'); };
export const shade = (p, x, y, w) => p.e(x, y, w, 2, '#7DB94C');
// 把熊貓放在 (x, y)：兩腳中間的位置
export const place = (p, o, x, y) => p.ctx.drawImage(panda(o), x - 30, y - FOOT);
const SMALL = { N: ['#..#', '##.#', '#.##', '#..#', '#..#'], T: ['###', '.#.', '.#.', '.#.', '.#.'], H: ['#.#', '#.#', '###', '#.#', '#.#'], U: ['#.#', '#.#', '#.#', '#.#', '###'] };
export const word = (p, text, x, y, c) => { for (const ch of text) { SMALL[ch].forEach((row, j) => [...row].forEach((k, i) => { if (k === '#') p.r(x + i, y + j, 1, 1, c); })); x += SMALL[ch][0].length + 1; } };
