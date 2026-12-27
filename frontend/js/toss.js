// 跟熊貓玩的時候要算的東西（不碰畫面，測試在 tests/js/toss.test.mjs）。手勢本身在 petplay.js。

const FAST = 0.5; // 每毫秒幾像素：比這慢就不算甩
const LATELY = 100; // 只看放開前這幾毫秒

// 放開的時候是不是往 to 甩過去。trail：最近的位置 [{ t, x, y }]，舊的在前；now：放開的時間。
// 方向差不多對（45 度內）就算，不用瞄得很準
export function flung(trail, to, now) {
  const recent = trail.filter((s) => now - s.t <= LATELY);
  if (recent.length < 2) return false; // 停住才放開
  const a = recent[0];
  const b = recent.at(-1);
  const go = [b.x - a.x, b.y - a.y];
  const want = [to.x - b.x, to.y - b.y];
  const far = Math.hypot(...go);
  if (far < FAST * Math.max(1, b.t - a.t)) return false;
  return (go[0] * want[0] + go[1] * want[1]) / (far * Math.hypot(...want) || 1) > Math.SQRT1_2;
}

// 飛到一半的位置：k 從 0 到 1，high＝中間比直線高幾像素
export const arc = (from, to, k, high = 0) => ({
  x: from.x + (to.x - from.x) * k,
  y: from.y + (to.y - from.y) * k - high * 4 * k * (1 - k),
});

// 摸到哪裡：y 從頭頂 0 到腳底 1
export const zoneOf = (y) => (y < 0.62 ? 'head' : y < 0.85 ? 'belly' : 'feet');

// 一直戳：POKES 次都隔不到 GAP 毫秒，牠就不理人了。times：每次摸的時間，新的在後
const POKES = 7;
const GAP = 900;
export function tooMuch(times) {
  const last = times.slice(-POKES);
  return last.length === POKES && last.every((t, i) => !i || t - last[i - 1] <= GAP);
}
