// 存在瀏覽器裡的狀態：登入資訊、購物車。localStorage 不能用時（私密視窗等）退回記憶體。
const memory = new Map();

export function read(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    if (v !== null) return JSON.parse(v);
  } catch { /* 退回記憶體 */ }
  return memory.has(key) ? structuredClone(memory.get(key)) : structuredClone(fallback);
}

export function write(key, value) {
  memory.set(key, structuredClone(value));
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 只存在記憶體 */ }
}

export function remove(key) {
  memory.delete(key);
  try { localStorage.removeItem(key); } catch { /* 無妨 */ }
}

// { access_token, user: { id, role, student_id, restaurant_id } }
export const session = {
  get: () => read('session', null),
  set: (s) => write('session', s),
  clear: () => remove('session'),
};

// 使用教學（js/tour.js）。進行中的教學：{ role, uid, i: 第幾步, path: 上一次停在哪頁, oid: 店家練習單 }
// 教學進行中＝練習模式：訂單相關的 API 一律走假資料，不會真的下單或改到真的訂單（見 api.js）
export const tourState = {
  get: () => read('tour', null),
  set: (s) => write('tour', s),
  clear: () => remove('tour'),
};
export const inPractice = () => !!tourState.get();
// 看完（或略過）教學的帳號：每台瀏覽器各記一份
const doneKey = (user) => `tour_done:${user.role}:${user.student_id ?? user.id}`;
export const tourDone = {
  has: (user) => !!read(doneKey(user), false),
  set: (user) => write(doneKey(user), true),
};

// 各身分的起始頁：管理員只管平台，不進店家頁。顧客的 start 會轉到 AI 點餐，沒有 AI 就到攤位頁（pages/chat.js）
export const homeOf = (role) => ({ customer: 'start', staff: 'admin-orders', admin: 'admin-platform' }[role] || 'login');

// 購物車可以同時放好幾家的餐點，依店家分組：{ stores: [{ restaurant_id, restaurant_name, items }] }
// 一張訂單仍然只限一家：結帳時每家各自送出一張訂單、各自付款（見 pages/customer.js 的 C05）
// stores 的順序＝最近加過東西的店在最前面
const EMPTY_CART = { stores: [] };
// 舊版購物車（只有一家：{ restaurant_id, restaurant_name, items }）讀出來時轉成新格式
function normalizeCart(c) {
  if (Array.isArray(c?.stores)) return { stores: c.stores.filter((s) => s.items?.length) };
  if (c?.restaurant_id && c.items?.length) return { stores: [{ restaurant_id: c.restaurant_id, restaurant_name: c.restaurant_name, items: c.items }] };
  return structuredClone(EMPTY_CART);
}
export const cart = {
  get: () => normalizeCart(read('cart', EMPTY_CART)),
  set: (c) => write('cart', normalizeCart(c)),
  clear: () => write('cart', EMPTY_CART),
  // 某一家的那一組（沒有就是 null）
  store: (rid) => cart.get().stores.find((s) => s.restaurant_id === rid) || null,
  // 改某一家的品項：items 空了就把這家拿掉；front＝移到最前面（剛加東西）
  setStore(rid, name, items, { front = false } = {}) {
    const c = cart.get();
    const i = c.stores.findIndex((s) => s.restaurant_id === rid);
    const group = { restaurant_id: rid, restaurant_name: name ?? c.stores[i]?.restaurant_name ?? '', items };
    if (i >= 0) c.stores.splice(i, 1);
    if (items.length) {
      if (front || i < 0) c.stores.unshift(group);
      else c.stores.splice(i, 0, group);
    }
    cart.set(c);
  },
  clearStore: (rid) => cart.set({ stores: cart.get().stores.filter((s) => s.restaurant_id !== rid) }),
  // 送出這家訂單時附的識別碼（後端的 Idempotency-Key）。送出後沒收到回應、再按一次時要用同一個，
  // 後端才知道是同一張單，不會變成兩張。存在這家的那一組裡：改了品項（setStore）或付款後清掉
  // （clearStore），識別碼就跟著不見，下次是新的一張單。pickup＝取餐時間，改了也算新的一張；
  // 超過 10 分鐘的不再用（那是之後又點一次，不是重試）
  orderKey(rid, pickup) {
    const c = cart.get();
    const g = c.stores.find((s) => s.restaurant_id === rid);
    if (g.sent?.pickup !== pickup || Date.now() - g.sent.at > 10 * 60000) {
      // 不用 crypto.randomUUID：用 http 加區網 IP 開（示範）時瀏覽器不提供
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      g.sent = { key: [...bytes].map((b) => b.toString(16).padStart(2, '0')).join(''), pickup, at: Date.now() };
      cart.set(c);
    }
    return g.sent.key;
  },
};
// 傳整台購物車（{ stores }）或某一家的那一組（{ items }）都可以
const linesOf = (c) => c?.items ?? c?.stores?.flatMap((s) => s.items) ?? [];
export const cartCount = (c) => linesOf(c).reduce((s, i) => s + i.qty, 0);
export const cartTotal = (c) => linesOf(c).reduce((s, i) => s + i.qty * i.unit_price, 0);

// 正在幫哪個團購點餐：{ code, rid }。設定時，那家攤位的菜單和品項頁會把東西加到團購（不是購物車）
export const groupMode = {
  get: () => read('group_mode', null),
  set: (g) => write('group_mode', g),
  clear: () => remove('group_mode'),
  at: (rid) => { const g = read('group_mode', null); return g && String(g.rid) === String(rid) ? g : null; },
};
// 開團的人選的取餐時間：{ 代碼: 時間 }，送出整團時一起送。沒有就是盡快
export const groupPickup = {
  get: (code) => read('group_pickup', {})[code] ?? null,
  set(code, time) {
    const all = read('group_pickup', {});
    delete all[code];
    write('group_pickup', time ? { ...all, [code]: time } : all);
  },
};
