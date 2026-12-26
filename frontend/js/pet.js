// 熊貓（「夥伴」）：全站共用一份資料，牠會出現在首頁、攤位、訂單、帳號等頁面。
// 規則在後端（app/pet/service.py）：取餐後得到飼料，種類看品項、份數看價格；每週能吃的份數有上限，
// 一學期（16 週）剛好養大。長大後住進花園，再養下一隻。
import { api } from './api.js';
import { t } from './i18n.js';
import { inPractice, session } from './store.js';

// 長到幾 % 變成寶寶、少年、成年
export const STEPS = [20, 50, 80];
// 三種飼料 → 圖示（pixel/grids.js）
export const FOODS = { rice: 'onigiri', noodle: 'noodles', tea: 'cup' };

let home = null; // GET /api/pet：{ pet, bag, garden, goal, weeks }
let owner = null; // home 是哪個帳號的
const me = () => session.get()?.user?.id ?? null;

// 其他頁面只是要知道牠長什麼樣子：抓過一次就重複用。抓不到也不要讓整頁失敗，先用剛出生的樣子
export async function warmPet() {
  if (home && owner === me()) return;
  try { await loadPet(); } catch { home = null; }
}
// 夥伴頁：每次都抓最新的
export async function loadPet() {
  const user = me();
  const next = await api.pet.get();
  keep(next, user);
  return next;
}
export function keep(next, user = me()) {
  home = next;
  owner = user;
}
export const petHome = () => (owner === me() ? home : null);

const pet = () => petHome()?.pet ?? null;
export const percent = (p = pet()) => (p ? Math.min(100, (p.grown / petHome().goal) * 100) : 0);
export const percentText = (n) => (n >= 100 ? '100%' : `${n.toFixed(1)}%`);
export const stage = () => STEPS.filter((x) => percent() >= x).length;
export const isGrown = () => percent() >= 100;
// 畫熊貓要的樣子（pixel/panda.js）
export const look = () => ({ stage: stage(), form: pet()?.form ?? null });
export const petName = () => pet()?.name ?? t('pet.someone');
// 目前吃最多的（還沒吃過就是 null）
export function favourite() {
  const ate = pet()?.ate;
  if (!ate) return null;
  const [kind, n] = Object.entries(ate).sort((a, b) => b[1] - a[1])[0];
  return n ? kind : null;
}

// ---------- 一筆餐點有幾份飼料（和後端 app/pet/service.py 的 portions 同一個算法） ----------
export const portionsOf = (unitPrice, qty = 1) => Math.max(1, Math.floor((unitPrice + 25) / 50)) * qty;
// lines：[{ food, unit_price, qty }] → { rice: 2, tea: 1 }
export function feedOf(lines) {
  const sum = {};
  for (const l of lines) sum[l.food ?? 'rice'] = (sum[l.food ?? 'rice'] || 0) + portionsOf(l.unit_price, l.qty);
  return sum;
}
export const feedText = (feed) => Object.entries(feed).map(([k, n]) => t(`pet.portions.${k}`, { n })).join(t('pet.and'));
// 練習單不會有飼料，教學時不要承諾
export const givesFood = () => !inPractice();

// ---------- 動畫 ----------
export const EAT = 17; // 吃一口的長度（格）：張嘴等東西飛過來、咬三口、開心
export const CATCH = 6; // 其中張嘴等的長度（飛過來的飼料由 js/petplay.js 畫）
// 正在播的：吃東西、長大、搖頭、揮手各剩幾格；from＝長大前的樣子；say＝暫時說的話；plus＝飄起來的「+0.4%」
// 跟牠玩（js/petplay.js）：hold＝手上拿著飼料 { near: 到嘴邊了, side: 在牠的左邊 -1 或右邊 1 }；
// act＝被摸的反應 { name, left: 剩幾格 }；hearts＝飄起來的愛心 [{ x, y, t: 第幾格 }]
export const fx = { eat: 0, food: null, grow: 0, from: null, no: 0, hi: 0, say: null, plus: false, hold: null, act: null, hearts: [] };

// ---------- 餵食 ----------
let queue = Promise.resolve(); // 連續按的時候照順序一個一個送出
let waiting = 0;
// 先在畫面上餵，再告訴後端。回傳 'ok'、'full'（這週吃飽了）、'grown'（已經長大）、'empty'
// failed：後端沒有成功時呼叫（例如另一台裝置剛餵過）
export function feed(kind, failed) {
  const h = petHome();
  const p = h?.pet;
  if (!p || !h.bag[kind]) return 'empty';
  if (p.grown >= h.goal) return 'grown';
  if (p.grown >= p.allowed) return 'full';
  const before = look();
  h.bag[kind]--;
  p.ate[kind]++;
  p.grown++;
  if (!p.form && p.grown * 100 >= STEPS[2] * h.goal) p.form = favourite();
  if (!fx.eat) fx.grow = 0; // 再餵一次就不用等長大的動畫播完
  if (stage() > before.stage) { fx.from = before; fx.grow = 20; }
  Object.assign(fx, { food: FOODS[kind], eat: EAT, no: 0, act: null });
  waiting++;
  queue = queue.then(() => api.pet.feed(kind)).then((next) => {
    // 後面還有沒回來的，這份已經舊了
    if (!--waiting) keep(next);
  }, async (err) => {
    waiting--;
    queue = Promise.resolve();
    await loadPet().catch(() => {});
    failed?.(err);
  });
  return 'ok';
}
