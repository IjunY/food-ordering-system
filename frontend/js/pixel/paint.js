// 把頁面 HTML 裡的 <canvas> 畫上東西。頁面只寫標記（見 parts.js），每次畫面畫好後由這裡補圖：
//   data-scene="名稱" data-args="{…}"   會動的場景（scenes.js）
//   data-stall="{…}"                    首頁的攤位（熱氣會動）
//   data-art="種類" data-args="…"       不會動的小圖：熊貓、朋友、樹、盆栽
import { onRender } from '../router.js';
import { favourite, look, stage } from '../pet.js';
import { INK } from './grids.js';
import { canvas, pen } from './pen.js';
import { panda } from './panda.js';
import { SH, SW, awning, drawStall, friend, potted, tree } from './places.js';
import { SCENES, now, settle, step } from './scenes.js';
import { stallLook } from './looks.js';

const TICK = 110; // 毫秒
export const still = matchMedia('(prefers-reduced-motion: reduce)'); // 使用者關掉動畫

const SHADOW = '#5E9A3C'; // 還沒長成的樣子：草地上的影子
const ART = {
  pot: (x) => x.drawImage(potted(), 0, 0),
  tree: (x) => x.drawImage(tree(1), 0, 0),
  friend: (x, i) => x.drawImage(friend(+i), 0, 0),
  // 自己的熊貓（空的畫面、購物車）
  mine: (x, pose) => x.drawImage(panda({ ...look(), pose }), 0, -6),
  // 登入前的頁面：還不知道是誰，用成年的樣子
  mascot: (x, pose) => x.drawImage(panda({ stage: 3, pose }), 0, -31),
  // 帳號頁的大頭照
  photo: (x) => {
    x.fillStyle = '#D3F1F0';
    x.fillRect(0, 0, 42, 42);
    x.drawImage(panda({ ...look(), form: null }), -9, [-22, -28, -22, -17][stage()]);
  },
  // 趴在照片框上的兩隻手（新生兒還在籃子裡，沒有手）
  paws: (x) => {
    if (!stage()) return;
    const p = pen(x);
    for (const s of [-1, 1]) { p.e(20 + s * 9, 4, 4, 3.4, INK); p.r(18 + s * 9, 2, 3, 1, '#3B4B57'); }
  },
  // 成長進度條上的四個階段
  life: (x, i) => x.drawImage(panda({ stage: +i, form: +i === 3 ? look().form : null, ghost: +i > stage() ? SHADOW : null }), 0, 0),
  // 三種長大的樣子：長成的那一種是彩色，目前吃最多的是深色影子
  form: (x, kind) => {
    const { form } = look();
    x.drawImage(panda({ stage: 3, form: kind, ghost: form === kind ? null : !form && kind === favourite() ? INK : SHADOW }), 0, -4);
  },
};

const parsed = new WeakMap();
const argsOf = (el, json) => {
  if (!parsed.has(el)) parsed.set(el, JSON.parse(json || '{}'));
  return parsed.get(el);
};

function paintScenes() {
  for (const c of document.querySelectorAll('canvas[data-scene]')) {
    const s = SCENES[c.dataset.scene];
    const W = Math.ceil(c.parentNode.clientWidth / s.scale);
    if (!W) continue;
    if (c.width !== W || c.height !== s.h) {
      c.width = W;
      c.height = s.h;
      c.style.width = `${W * s.scale}px`;
      c.style.height = `${s.h * s.scale}px`;
    }
    s.draw(pen(c.getContext('2d')), W, s.h, argsOf(c, c.dataset.args));
  }
}
function paintStalls() {
  for (const c of document.querySelectorAll('canvas[data-stall]')) {
    const x = c.getContext('2d');
    x.clearRect(0, 0, SW, SH);
    x.drawImage(drawStall(stallLook(argsOf(c, c.dataset.stall)), (now() >> 3) % 2), 0, 0);
  }
}
// 不會動的圖：每次重畫頁面畫一次。餵食後熊貓可能長大了，夥伴頁會自己再叫一次
export function paintArt() {
  for (const c of document.querySelectorAll('canvas[data-art]')) {
    const x = c.getContext('2d');
    x.clearRect(0, 0, c.width, c.height);
    ART[c.dataset.art](x, c.dataset.pick);
  }
}

// 遮雨棚是背景圖（要橫向重複），不是 canvas
const awnings = new Map();
export function awningUrl(stall) {
  const v = stallLook(stall);
  const key = v.awn.join();
  if (!awnings.has(key)) awnings.set(key, awning(v).toDataURL());
  return awnings.get(key);
}

let timer = null;
function run() {
  if (document.hidden) return;
  step();
  paintScenes();
  if (now() % 8 === 0) paintStalls(); // 熱氣 8 格才換一次
}
export function paint() {
  const any = document.querySelector('#app canvas');
  if (still.matches) settle();
  if (any) { paintArt(); paintScenes(); paintStalls(); }
  const moving = any && !still.matches;
  if (moving && !timer) timer = setInterval(run, TICK);
  if (!moving && timer) { clearInterval(timer); timer = null; }
}
onRender(paint);
still.addEventListener('change', paint);
addEventListener('resize', paintScenes);

// 草地上的小草（頁面背景）
{
  const a = canvas(48, 40);
  const p = pen(a.getContext('2d'));
  for (const [x, y] of [[6, 7], [31, 3], [18, 21], [41, 27], [7, 34]]) p.dots([[x, y], [x + 2, y], [x + 1, y + 1]], '#8CC75A');
  const b = canvas(144, 120);
  const big = b.getContext('2d');
  big.imageSmoothingEnabled = false;
  big.drawImage(a, 0, 0, 144, 120);
  document.documentElement.style.setProperty('--tuft', `url(${b.toDataURL()})`);
}
