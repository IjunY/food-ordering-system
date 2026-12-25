// 像素畫筆：在低解析度的畫布上一格一格畫，再由 CSS 放大（image-rendering: pixelated）。
import { G, INK, PAL } from './grids.js';

export const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
export const pen = (ctx) => {
  const p = {
    ctx,
    r(x, y, w, h, c) { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), w, h); },
    // 沒有平滑化的橢圓；y0..y1 只畫這幾列
    e(cx, cy, rx, ry, c, y0 = -1e9, y1 = 1e9) {
      ctx.fillStyle = c;
      for (let y = Math.floor(cy - ry); y < cy + ry; y++) {
        const k = 1 - ((y + 0.5 - cy) / ry) ** 2;
        if (k <= 0 || y < y0 || y > y1) continue;
        const w = Math.sqrt(k) * rx, a = Math.round(cx - w);
        ctx.fillRect(a, y, Math.round(cx + w) - a, 1);
      }
    },
    // 可以傾斜的橢圓；n 越大越方，egg 讓下半部比較寬
    q(cx, cy, rx, ry, deg, c, n = 2, egg = 0) {
      const a = deg * Math.PI / 180, C = Math.cos(a), Z = Math.sin(a), R = Math.max(rx, ry) * (1 + Math.abs(egg)) + 1;
      ctx.fillStyle = c;
      for (let y = Math.floor(cy - R); y <= cy + R; y++) for (let x = Math.floor(cx - R); x <= cx + R; x++) {
        const dx = x + 0.5 - cx, dy = y + 0.5 - cy, u = dx * C + dy * Z, v = dy * C - dx * Z;
        if (Math.abs(v) <= ry && Math.abs(u / (rx * (1 + egg * v / ry))) ** n + Math.abs(v / ry) ** n <= 1) ctx.fillRect(x, y, 1, 1);
      }
    },
    // 白色一塊，外面一圈深色線
    ring(cx, cy, rx, ry, deg, fill, line) {
      const c = canvas(48, 48), x = c.getContext('2d', { willReadFrequently: true }), ox = Math.round(cx) - 24, oy = Math.round(cy) - 24;
      pen(x).q(cx - ox, cy - oy, rx, ry, deg, fill);
      const d = x.getImageData(0, 0, 48, 48).data, on = (i, j) => d[(j * 48 + i) * 4 + 3] > 0;
      ctx.fillStyle = line;
      for (let j = 1; j < 47; j++) for (let i = 1; i < 47; i++) if (!on(i, j) && (on(i - 1, j) || on(i + 1, j) || on(i, j - 1) || on(i, j + 1) || on(i - 1, j - 1) || on(i + 1, j - 1) || on(i - 1, j + 1) || on(i + 1, j + 1))) ctx.fillRect(ox + i, oy + j, 1, 1);
      ctx.drawImage(c, ox, oy);
    },
    // 手腳：兩端是圓的，起點粗 r0、終點粗 r1
    limb(x0, y0, x1, y1, r0, r1, c) {
      const X = x1 - x0, Y = y1 - y0, L = X * X + Y * Y || 1, R = Math.max(r0, r1) + 1;
      ctx.fillStyle = c;
      for (let y = Math.floor(Math.min(y0, y1) - R); y <= Math.max(y0, y1) + R; y++) for (let x = Math.floor(Math.min(x0, x1) - R); x <= Math.max(x0, x1) + R; x++) {
        const t = Math.max(0, Math.min(1, ((x + 0.5 - x0) * X + (y + 0.5 - y0) * Y) / L));
        if (Math.hypot(x + 0.5 - x0 - X * t, y + 0.5 - y0 - Y * t) <= r0 + (r1 - r0) * t) ctx.fillRect(x, y, 1, 1);
      }
    },
    dots(list, c) { ctx.fillStyle = c; for (const [x, y, w = 1, h = 1] of list) ctx.fillRect(Math.round(x), Math.round(y), w, h); },
    grid(name, x, y, tint = (c) => c) { G[name].forEach((row, j) => [...row].forEach((ch, i) => { if (ch !== '.') p.r(x + i, y + j, 1, 1, tint(PAL[ch])); })); },
  };
  return p;
};
// 同一張圖只畫一次（用 key 記住），外面加一格深色線；line 傳 null 就不加
const cache = {};
export const sprite = (key, w, h, draw, line = INK) => cache[key] ??= (() => {
  const c = canvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  draw(pen(ctx));
  if (!line) return c;
  const d = ctx.getImageData(0, 0, w, h).data;
  const on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && d[(y * w + x) * 4 + 3] > 0;
  ctx.fillStyle = line;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!on(x, y) && (on(x - 1, y) || on(x + 1, y) || on(x, y - 1) || on(x, y + 1))) ctx.fillRect(x, y, 1, 1);
  return c;
})();
// 以 (cx, cy) 為中心一格一格轉，邊緣才會維持銳利
export const spin = (p, w, h, cx, cy, deg, draw) => {
  const c = canvas(w, h), x = c.getContext('2d', { willReadFrequently: true });
  draw(pen(x));
  if (!deg) { p.ctx.drawImage(c, 0, 0); return; }
  const d = x.getImageData(0, 0, w, h).data, a = -deg * Math.PI / 180, C = Math.cos(a), Z = Math.sin(a);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const u = Math.floor(cx + (i + 0.5 - cx) * C - (j + 0.5 - cy) * Z), v = Math.floor(cy + (i + 0.5 - cx) * Z + (j + 0.5 - cy) * C), k = (v * w + u) * 4;
    if (u >= 0 && v >= 0 && u < w && v < h && d[k + 3]) p.r(i, j, 1, 1, `rgb(${d[k]},${d[k + 1]},${d[k + 2]})`);
  }
};
