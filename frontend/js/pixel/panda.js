// 熊貓：60×66，腳底在第 62 列。
// 照清華胖達（NTHU CoLaz 的 Pun）畫的：沒有眼睛，只有兩塊斜斜的黑眼圈；白色口鼻外面一圈黑線、
// 很小的鼻子、大圓耳朵、手掌腳掌有白色肉墊、白色尾巴。
// 四個階段：籃子裡的新生兒 → 寶寶 → 少年 → 成年（帽子看牠吃最多的是什麼）
import { G, INK, PAL } from './grids.js';
import { sprite, spin } from './pen.js';

export const PW = 60;
export const PH = 66;
export const FOOT = 62;
const COAT = { w: '#FFFFFF', s: '#E3EBEE', k: INK, h: '#3B4B57' };
export const SIZE = {
  1: { rx: 12.4, ry: 9.4, hy: 43, ear: 4.9, ex: 8.4, ey: 8, pr: [3.2, 4.5], px: 6.3, mz: [3.7, 2.6], bx: 8.4, by: 6.4, sole: 3.8, sx: 7.6, arm: 2.6 },
  2: { rx: 14, ry: 10.6, hy: 38.5, ear: 5.7, ex: 9.4, ey: 9.2, pr: [3.8, 5.3], px: 7, mz: [4.1, 2.6], bx: 11, by: 8.2, sole: 4.8, sx: 10, arm: 3.2 },
  3: { rx: 15.6, ry: 11.8, hy: 34.5, ear: 6.5, ex: 10.6, ey: 10.4, pr: [4.3, 6], px: 7.9, mz: [5, 3.1], bx: 13.4, by: 9.8, sole: 5.7, sx: 12.2, arm: 3.8 },
};
// 帽子＝牠吃最多的東西：c＝中線，t＝頭頂那一列
const HATS = {
  rice(p, c, t) {
    [[4, 13], [7, 12], [9, 11], [10, 10], [12, 9], [12, 8], [14, 7], [15, 6], [16, 5], [17, 4], [18, 3], [18, 2], [17, 1]].forEach(([w, up]) => p.r(c - w / 2, t - up, w, 1, '#FFFFFF'));
    p.dots([[c - 7, t - 3, 1, 2], [c - 5, t - 8, 1, 1], [c + 6, t - 5, 1, 1], [c + 3, t - 10, 1, 1], [c + 7, t - 2, 1, 1]], '#CFDDE2');
    p.r(c - 4, t - 6, 8, 6, '#24413A'); p.r(c - 4, t - 6, 8, 1, '#3B6156');
    p.r(c - 8, t, 16, 1, INK);
  },
  noodle(p, c, t) { // 整碗麵，連筷子一起
    p.r(c + 3, t - 17, 1, 8, '#9A5A2E'); p.r(c + 6, t - 16, 1, 7, '#9A5A2E');
    p.e(c, t - 9, 9.5, 3, '#FFD968'); p.dots([[c - 8, t - 10, 3, 1], [c - 3, t - 11, 4, 1], [c - 5, t - 9, 4, 1], [c + 2, t - 9, 3, 1]], '#E8962A');
    p.r(c - 5, t - 12, 5, 3, '#FFFFFF'); p.r(c - 4, t - 11, 2, 1, '#FFB02E'); p.dots([[c + 1, t - 11, 2, 1], [c + 7, t - 10, 2, 1]], '#4FA657');
    p.r(c - 11, t - 8, 22, 2, '#A32A25'); p.r(c - 10, t - 6, 20, 2, '#D9402F'); p.r(c - 9, t - 4, 18, 2, '#D9402F'); p.r(c - 7, t - 2, 14, 2, '#D9402F');
    for (let i = 0; i < 4; i++) p.r(c - 8 + i * 5, t - 5, 2, 2, '#FFF3D6');
    p.r(c - 7, t, 14, 1, INK);
  },
  tea(p, c, t) {
    p.r(c + 2, t - 17, 3, 6, '#D9402F'); p.r(c + 2, t - 17, 1, 6, '#F07A66');
    p.r(c - 8, t - 12, 16, 3, '#F4FBFA'); p.r(c - 8, t - 10, 16, 1, '#C6DBDC');
    p.r(c - 7, t - 9, 14, 9, '#D9A066'); p.r(c - 6, t - 8, 2, 6, '#F0C795'); p.r(c + 5, t - 9, 2, 9, '#BD8347');
    p.dots([[c - 5, t - 2, 2, 2], [c - 2, t - 3, 2, 2], [c + 1, t - 2, 2, 2], [c + 3, t - 4, 2, 2], [c - 4, t - 5, 2, 2]], '#3B2116');
    p.r(c - 7, t, 14, 1, INK);
  },
};
// 用布包起來的便當，上面打結：11×9
export const bento = (p, x, y) => { p.r(x + 2, y, 3, 2, '#A32A25'); p.r(x + 6, y, 3, 2, '#A32A25'); p.r(x + 4, y + 1, 3, 2, '#F07A66'); p.r(x, y + 3, 11, 6, '#D9402F'); p.r(x, y + 3, 11, 1, '#F07A66'); p.dots([[x + 2, y + 5], [x + 5, y + 5], [x + 8, y + 5], [x + 3, y + 7], [x + 7, y + 7]], '#FFF3D6'); };

// pose（姿勢）：sit、breath、ear、hi0、hi1、flag0、flag1、nap、nap1、stand、walk0、walk1、wave、catch、chew0、chew1、
//   pat0、pat1（被摸頭）、laugh0、laugh1（被搔癢）
// food＋bite：手上拿的東西、已經咬掉多少；ghost：只畫剪影，填這個顏色
export const panda = ({ stage, pose = 'sit', form = null, bag = false, food = null, bite = 0, ghost = null, look = 1 }) => sprite(`h${stage}${pose}${form}${bag}${food}${bite}${ghost}${look}`, PW, PH, (p) => {
  const c = 30;
  if (stage === 0) newborn(p, c, pose === 'breath' || pose === 'nap1' ? 1 : 0);
  else {
    const z = SIZE[stage], K = COAT.k;
    const up = pose === 'stand' || pose === 'wave' || pose.startsWith('walk'), nap = pose.startsWith('nap'), eating = pose === 'catch' || pose.startsWith('chew');
    const petted = pose.startsWith('pat'), laugh = pose.startsWith('laugh'), hi = pose.startsWith('hi');
    const glad = pose === 'wave' || hi || petted || pose === 'chew1';
    const lift = up ? [0, 3, 4, 5][stage] - (pose === 'walk1' ? 1 : 0) : 0;
    let hx = c, hy = z.hy - lift + (pose === 'breath' ? 1 : 0), tilt = { wave: -11, walk0: -4, walk1: 4, hi0: -5, hi1: -5, flag0: 6, flag1: 6, pat0: -4, pat1: 5, laugh0: -7, laugh1: 7 }[pose] || 0;
    const by = FOOT - z.by - lift * 0.9 + 0.5, neck = by - z.by + 3.5; // 肚子中間、肩膀的高度
    const pad = (x, y, r = 1) => p.e(x, y, r + 0.35, r + 0.35, COAT.w);
    const fuzz = (x, y, w, s = 1) => { for (let i = 0; i < w; i += 2) p.r(x + i, y - (i % 4 ? 0 : 1) * s, 1, 1, K); }; // 毛色交界的鋸齒邊
    const arm = (x0, y0, x1, y1, dot) => { p.limb(x0, y0, x1, y1, z.arm, z.arm * 0.98, K); if (dot) pad(x1, y1, stage === 1 ? 0.7 : 1); };
    if (nap) { // 趴著，下巴貼地
      const w = z.bx * 1.3, h = z.by * 0.86;
      hx = c + z.bx * 0.66; hy = FOOT - z.ry * 0.94 + (pose === 'nap1' ? 0.6 : 0);
      p.e(c - w * 0.5, FOOT - h + 0.5, w, h, COAT.w); p.r(c - w * 0.9, FOOT - 1, w * 1.3, 1, COAT.s);
      p.e(c - w * 1.3, FOOT - z.sole * 0.8, z.sole, z.sole * 0.85, K); pad(c - w * 1.36, FOOT - z.sole * 0.8);
      p.limb(c - 1, FOOT - h * 1.3, c + 2, FOOT - 4, z.arm, z.arm, K);
    } else {
      // 尾巴、腳、肚子、肩膀
      if (pose === 'wave') p.ring(c + z.bx * 0.94 + z.arm * 0.62, by + z.by * 0.3, z.arm * 0.8, z.arm * 0.85, 0, COAT.w, K);
      const legs = () => {
        if (up) {
          const step = pose === 'walk0' ? [2.5, -2] : pose === 'walk1' ? [-2, 2.5] : [0, 0], r = z.sole * 0.86;
          [-1, 1].forEach((s, i) => { const x = c + s * z.sx * 0.54 + step[i], y = FOOT - r + 0.5 - (step[i] > 0 ? 2 : 0); p.limb(x - s * 0.6, by + z.by * 0.55, x + s * 0.5, y, r, r, K); });
          fuzz(c - z.sx * 0.95, by + z.by * 0.55, z.sx * 1.9 | 0, 1);
        } else for (const s of [-1, 1]) {
          const x = c + s * z.sx, y = FOOT - z.sole + 0.5;
          p.e(x, y, z.sole, z.sole, K); pad(x + s * 0.5, y + 0.4, stage === 1 ? 0.9 : 1.4);
        }
      };
      if (up) legs();
      if (pose === 'wave') p.q(c, by - 0.4, z.bx * 0.94 + 1.1, z.by + 0.6, 0, K, 2.3);
      p.q(c, by, z.bx * (up ? 0.94 : 1), z.by, 0, COAT.s, 2.3); p.q(c, by - 0.8, z.bx * (up ? 0.94 : 1), z.by - 0.6, 0, COAT.w, 2.3);
      if (up) fuzz(c - z.bx * 0.62, by + z.by - 1, z.bx * 1.24 | 0);
      p.e(c, neck, z.bx * 0.92, 4.2, K);
      if (!up) legs();
      // 手
      const sx = z.bx * 0.78, far = z.bx + z.arm * 0.7;
      if (pose === 'wave') { arm(c - sx, neck + 1, c - far - z.arm * 1.1, neck + 2.5, 1); }
      else if (up) { const w = pose === 'walk0' ? 2 : pose === 'walk1' ? -2 : 0; arm(c - sx, neck + 0.5, c - far + w, by + z.by * 0.2, 0); arm(c + sx, neck + 0.5, c + far + w, by + z.by * 0.2, 0); }
      else if (!eating) { arm(c - sx, neck + 0.5, c - z.bx * 0.5, by + z.by * 0.28, 0); if (!hi && !pose.startsWith('flag')) arm(c + sx, neck + 0.5, c + z.bx * 0.5, by + z.by * 0.28, 0); }
      else if (pose === 'catch') for (const s of [-1, 1]) arm(c + s * sx, neck + 1, c + s * (far + 1.5), neck - 5, 1);
    }

    // 頭：用自己的（傾斜的）座標畫
    const a = tilt * Math.PI / 180, H = (x, y) => [hx + x * Math.cos(a) - y * Math.sin(a), hy + x * Math.sin(a) + y * Math.cos(a)];
    for (const s of [-1, 1]) { const [x, y] = H(s * z.ex, -z.ey - (pose === 'ear' && s > 0 ? 1 : 0)); p.e(x, y, z.ear, z.ear, K); p.dots([[x - 1.5 + s, y - z.ear * 0.55, 2, 1], [x + s * 2.5 - 0.5, y - z.ear * 0.25, 1, 2]], COAT.h); }
    if (nap) p.q(hx, hy, z.rx + 1, z.ry + 1, 0, K, 2.25, 0.1); // 身體也是白的，頭要自己有一圈線
    p.q(hx, hy, z.rx, z.ry, tilt, COAT.s, 2.25, 0.1); { const [x, y] = H(0, -0.8); p.q(x, y, z.rx - 0.2, z.ry - 0.7, tilt, COAT.w, 2.25, 0.1); }
    const f = look * (stage === 1 ? 1 : 1.5), fy = z.ry * 0.05 - (pose === 'catch' ? 1.5 : 0);
    if (stage === 1) { const [x, y] = H(0, -z.ry); p.dots([[x - 2, y - 2, 1, 3], [x, y - 3, 1, 4], [x + 2, y - 2, 1, 3]], COAT.w); }
    for (const s of [-1, 1]) { const [x, y] = H(f + s * z.px, fy - 0.2); p.q(x, y, z.pr[0], z.pr[1], tilt + s * -28, K, 2.2); }
    const [mx, my] = H(f, fy + 1.2), under = z.mz[1] + 2.4;
    p.ring(mx, my, z.mz[0], z.mz[1], tilt, COAT.w, K);
    { const [x, y] = H(f, fy + 1.2 - z.mz[1] * 0.35); p.r(x - (stage > 1 ? 1.5 : 1), y - 0.5, stage > 1 ? 3 : 2, stage > 2 ? 2 : 1, K); }
    if (glad) { const [x, y] = H(f, fy + 1.2 + under); p.dots([[x - 3, y - 0.5], [x - 2, y + 0.5, 4, 1], [x + 2, y - 0.5]], K); }
    if (petted || laugh) for (const s of [-1, 1]) { const [x, y] = H(f + s * (z.px + z.pr[0] * 0.5), fy + z.pr[1]); p.r(x - 1, y - 0.5, 3, stage > 1 ? 2 : 1, '#F3A7A4'); } // 臉紅
    if (pose === 'catch' || laugh) { const [x, y] = H(f, fy + 1.2 + under - 0.6); p.r(x - 2, y, 4, 2, '#8E2A2F'); p.r(x - 1, y + 1, 2, 1, '#F07A66'); }
    if (form) { const [x, y] = H(0, -z.ry); spin(p, PW, PH, x, y, tilt, (q) => HATS[form](q, Math.round(x), Math.round(y) + 2)); }

    // 在頭前面的東西
    const sx = z.bx * 0.78;
    if (nap) for (const s of [-1, 1]) { const x = hx + s * z.rx * 0.62; p.e(x, FOOT - 2, z.arm + 1, 3, K); pad(x, FOOT - 1.8, 0.8); }
    if (pose === 'wave') arm(c + sx, neck + 1, c + z.rx + z.arm * 0.6, hy + z.ry * 0.2, 1);
    if (hi) arm(c + sx + 1, neck + 1, c + z.rx + z.arm * (pose === 'hi0' ? 0.5 : 1.3), hy + z.ry * 0.25, 1);
    if (pose.startsWith('flag')) { const x = Math.round(c + z.rx + z.arm * 0.4), y = Math.round(hy + 3), w = pose === 'flag0' ? 0 : 1; p.r(x, y - 20, 1, 21, '#9A5A2E'); p.r(x + 1, y - 20 + w, 5, 8, '#FFFFFF'); p.r(x + 6, y - 19 - w, 4, 8, '#FFFFFF'); p.r(x + 6, y - 19 - w, 1, 8, COAT.s); arm(c + sx + 1, neck + 1, x, y, 0); }
    if (eating && pose !== 'catch') {
      const fx = Math.round(mx), y = Math.round(my + z.mz[1] * 0.2);
      if (food) G[food].forEach((row, j) => [...row].forEach((ch, i) => { if (ch === '.' || (food !== 'cup' && ((bite > 0 && (i - 9) ** 2 + (j - 1) ** 2 < 18) || (bite > 1 && (i - 3) ** 2 + (j - 1) ** 2 < 30)))) return; p.r(fx - 6 + i, y + j, 1, 1, food === 'onigiri' && j > 6 && j < 10 && i > 3 && i < 8 ? '#2F5E50' : PAL[ch]); }));
      for (const s of [-1, 1]) { p.limb(c + s * (sx + 1), neck + 2, fx + s * (5.4 + z.arm), y + 7, z.arm, z.arm * 0.95, K); p.r(fx + s * (5.4 + z.arm) - 1, y + 5, 2, 1, COAT.h); }
    }
    if (bag) bento(p, Math.round(c + z.bx - 1), FOOT - 9);
  }
  if (ghost) { p.ctx.globalCompositeOperation = 'source-in'; p.r(0, 0, PW, PH, ghost); p.ctx.globalCompositeOperation = 'source-over'; }
}, ghost || INK);
const newborn = (p, c, b) => {
  const y = 41 + b, K = '#8D8590';
  p.e(c, 52, 16, 8, '#B8864F'); p.e(c, 48, 14, 4, '#7A5230');
  for (const s of [-1, 1]) p.e(c + s * 7.2, y - 6.4, 3.2, 3.2, K);
  p.q(c, y, 10.4, 7.8, 0, '#F6DAD6', 2.2, 0.1); p.q(c, y - 0.7, 10.2, 7.2, 0, '#FFF1EE', 2.2, 0.1);
  p.dots([[c - 2, y - 10, 1, 3], [c, y - 11, 1, 4]], '#FFF1EE');
  for (const s of [-1, 1]) { p.q(c + s * 4.6, y + 0.4, 2.4, 3.2, s * -30, K); p.r(c + s * 8.2 - 1, y + 3, 2, 1, '#F3A7A4'); }
  p.e(c, y + 1.4, 4.2, 3, K); p.e(c, y + 1.4, 3, 1.9, '#FFFFFF'); p.r(c - 1, y, 2, 1, INK);
  p.e(c, 52, 12.5, 4.5, '#BFE3EE'); p.e(c, 51.2, 12, 3.4, '#E4F6F8'); p.dots([[c - 7, 51, 2, 2], [c - 1, 52, 2, 2], [c + 5, 51, 2, 2]], '#8CC6D6');
  p.r(c - 16, 53, 32, 3, '#E2B878'); p.r(c - 16, 55, 32, 1, '#9A6A3C');
  for (let i = 0; i < 6; i++) p.r(c - 11 + i * 4, i % 2 ? 56 : 57, 2, 1, '#8A5F35');
};
