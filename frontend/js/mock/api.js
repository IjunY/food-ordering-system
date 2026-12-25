// 假後端：照 Figma 封面的 API 總表實作，資料存在瀏覽器 localStorage（同一台電腦的分頁共用，
// 所以顧客分頁下的單會出現在店家分頁的接單看板）。
// 有真後端時只在使用教學（練習模式）用到：練習點餐、練習接單都走這裡，不會送到資料庫。
// 沒有真後端時（直接開檔案、claude.ai 上的示範頁）全部畫面都用這裡的資料。
import { kindsOf } from '../taste.js';
import { getLang } from '../i18n.js';
import { session } from '../store.js';
import { shrinkImage } from '../image.js';
import { slotAllowed } from '../pickup.js';
import { SEED_RESTAURANTS, SEED_MENUS, PAYMENT_METHODS, USERS, REPORTS, seedOrders } from './data.js';

// v3: 換成清大學餐的真實店家與菜單；舊版存在瀏覽器裡的示範資料不再沿用
const DB_KEY = 'mockdb_v3';
let memoryDb = null;

function freshDb() {
  return { restaurants: structuredClone(SEED_RESTAURANTS), menus: structuredClone(SEED_MENUS), orders: seedOrders(), seq: 35 };
}
function db() {
  try {
    const s = localStorage.getItem(DB_KEY);
    if (s) return JSON.parse(s);
  } catch { /* 退回記憶體 */ }
  if (!memoryDb) { memoryDb = freshDb(); save(memoryDb); }
  return memoryDb;
}
function save(d) {
  memoryDb = d;
  try { localStorage.setItem(DB_KEY, JSON.stringify(d)); } catch { /* 只存在記憶體 */ }
}
export function resetMockDb() {
  memoryDb = null;
  try { localStorage.removeItem(DB_KEY); } catch { /* 無妨 */ }
}

const sleep = (ms = 120) => new Promise((r) => setTimeout(r, ms));
const iso = (d = new Date()) => d.toISOString();
const loc = (v) => (v && typeof v === 'object' && !Array.isArray(v) && 'zh' in v ? v[getLang()] ?? v.zh : v);
const fail = (msg) => { throw new Error(msg); };
const me = () => session.get()?.user ?? fail('Not signed in');

// ---------- 排隊與等候時間（Demo 用的簡單算法，不是重點） ----------
const isActive = (o) => ['paid', 'accepted', 'preparing'].includes(o.status) || (o.status === 'pending_payment' && o.payment_confirmed);
function estimate(d, r) {
  const active = d.orders.filter((o) => o.restaurant_id === r.id && isActive(o)).length;
  const wait_minutes = r.base_wait + active * 2;
  return { wait_minutes, queue_count: r.base_queue + active, estimated_ready_at: iso(new Date(Date.now() + wait_minutes * 60000)) };
}

// 顧客付款後讓訂單自己往下走，Demo 時不用另開店家分頁也看得到進度；店家一按按鈕就改成手動
const AUTO_STEPS = [['accepted', 8], ['preparing', 15], ['ready', 40]];
function tick(o) {
  if (!o.auto || !o.confirmed_at || ['ready', 'picked_up', 'cancelled'].includes(o.status)) return;
  const t0 = new Date(o.confirmed_at).getTime();
  const sec = (Date.now() - t0) / 1000;
  for (const [status, after] of AUTO_STEPS) {
    if (sec >= after && !o.status_history.some((h) => h.status === status)) {
      o.status = status;
      o.status_history.push({ status, at: iso(new Date(t0 + after * 1000)) });
      if (status === 'ready') o.estimated_ready_at = iso(new Date(t0 + after * 1000));
    }
  }
}

function outRestaurant(d, r) {
  const e = estimate(d, r);
  return {
    id: r.id, area: r.area, name: loc(r.name), location: loc(r.location), location_detail: loc(r.location_detail),
    description: loc(r.description), opening_hours_label: loc(r.opening_hours_label),
    opening_hours: r.opening_hours.map((h) => ({ days: loc(h.days), hours: loc(h.hours) })),
    is_open: r.is_open, is_accepting_orders: r.is_accepting_orders, status: r.status,
    queue_count: e.queue_count, wait_minutes: e.wait_minutes,
    image_url: r.image_url, cover_image_url: r.cover_image_url, phone: r.phone,
    owner_account: r.owner_account, today_order_count: r.today_order_count,
    allow_cash_on_pickup: r.allow_cash_on_pickup, allow_scheduled_pickup: r.allow_scheduled_pickup, pickup_hours: r.pickup_hours || [],
    concurrent_capacity: r.concurrent_capacity, pickup_hold_minutes: r.pickup_hold_minutes,
    kinds: kindsOf(r.name.zh, (d.menus[r.id]?.items || []).map((i) => ({ name: i.name.zh, category: d.menus[r.id].categories.find((c) => c.id === i.category_id)?.name.zh ?? '' }))),
    // 首頁搜尋用：店名和品項名稱，中英文都比對（和 real/api.js 同一個格式）
    search: {
      names: [r.name.zh, r.name.en],
      dishes: (d.menus[r.id]?.items || []).map((i) => ({ id: i.id, name: loc(i.name), price: i.price, keys: [i.name.zh, i.name.en] })),
    },
  };
}
// 飯、麵、茶：取餐後熊貓得到哪一種飼料。真後端的規則在 app/menu/food.py，這裡只要認得示範菜單
const foodOf = (name) => (/麵(?!包)/.test(name.zh) ? 'noodle' : /茶|汁|牛奶|拿鐵|多多|檸檬|飲/.test(name.zh) ? 'tea' : 'rice');
function outItem(i) {
  return {
    id: i.id, category_id: i.category_id, name: loc(i.name), description: loc(i.description), price: i.price,
    prep_minutes: i.prep_minutes, is_available: i.is_available, is_sold_out: i.is_sold_out, image_url: i.image_url,
    dietary_tags: [...(i.dietary_tags ?? [])], food: foodOf(i.name),
    option_groups: i.option_groups.map((g) => ({ id: g.id, name: loc(g.name), required: g.required, max_select: g.max_select,
      choices: g.choices.map((c) => ({ id: c.id, label: loc(c.label), price_delta: c.price_delta })) })),
  };
}
function outOrder(d, o) {
  const r = d.restaurants.find((x) => x.id === o.restaurant_id);
  const ahead = d.orders.filter((x) => x.restaurant_id === o.restaurant_id && isActive(x) && x.created_at < o.created_at).length;
  return {
    id: o.id, pickup_number: o.pickup_number, restaurant_id: o.restaurant_id,
    restaurant_name: loc(r.name), restaurant_location: loc(r.location),
    status: o.status, payment_method: o.payment_method, payment_status: o.payment_status,
    total: o.total, note: loc(o.note), pickup_type: o.pickup_type, pickup_time: o.pickup_time,
    // 假資料沒有備餐時間：建議開始做＝取餐前 10 分鐘
    start_by: o.pickup_time ? iso(new Date(Date.parse(o.pickup_time) - 10 * 60000)) : null,
    items: o.items.map((i) => ({ menu_item_id: i.menu_item_id, name: loc(i.name), qty: i.qty, unit_price: i.unit_price, subtotal: i.subtotal, options_label: loc(i.options_label), option_ids: i.option_ids || [], note: i.note || '', for_name: i.for_name || null, food: foodOf(i.name) })),
    group_code: (d.groups ?? []).find((g) => g.order_id === o.id)?.code ?? null,
    created_at: o.created_at, estimated_ready_at: o.estimated_ready_at,
    queue_ahead: isActive(o) ? ahead : 0, status_history: o.status_history,
  };
}
const findOrder = (d, id) => d.orders.find((o) => o.id === id) ?? fail('Order not found');
const findRestaurant = (d, id) => d.restaurants.find((r) => r.id === id) ?? fail('Restaurant not found');

// ======================= 顧客端 =======================
export async function login(student_id) {
  await sleep();
  const id = String(student_id || '').trim().toLowerCase();
  const role = id === 'admin' ? 'admin' : id === 'staff' ? 'staff' : 'customer';
  const u = USERS[role];
  return { access_token: `mock-${role}`, user: { id: u.id, role, student_id: role === 'customer' ? student_id : null, restaurant_id: u.restaurant_id ?? null } };
}

// 註冊（假資料）：不會真的寄信，驗證碼直接回給畫面顯示；帳號也不會真的建立，驗證碼對了就登入
const mockCodes = new Map();
export async function sendSignupCode(email) {
  await sleep();
  const code = String(Math.floor(Math.random() * 1e6)).padStart(6, '0');
  mockCodes.set(String(email).toLowerCase(), code);
  return { demo_code: code };
}
export async function register({ student_id, email, email_code, password }) {
  const key = String(email).toLowerCase();
  const code = mockCodes.get(key);
  if (!code) fail('The verification code has expired or was not sent; ask for a new one');
  if (code !== email_code) fail('The verification code is incorrect');
  mockCodes.delete(key);
  return login(student_id, password);
}

export async function getMe() {
  await sleep(40);
  const s = me();
  const u = USERS[s.role];
  const d = db();
  const r = s.restaurant_id ? d.restaurants.find((x) => x.id === s.restaurant_id) : null;
  return { id: u.id, role: s.role, name: loc(u.name), first_name: loc(u.first_name), student_id: s.student_id || '112012345', department: loc(u.department), restaurant_id: s.restaurant_id, store_name: r ? loc(r.name) : null };
}

// 假資料模式沒有密碼：一律成功，登入狀態不變
export async function changePassword() {
  await sleep();
  const s = session.get() ?? fail('Not signed in');
  return { access_token: s.access_token, user: { ...s.user, must_change_password: false, must_choose_username: false } };
}

export async function listRestaurants({ location = 'all', sort = 'wait' } = {}) {
  await sleep();
  const d = db();
  let list = d.restaurants.filter((r) => r.status === 'active').map((r) => outRestaurant(d, r));
  if (location !== 'all') list = list.filter((r) => r.area === location);
  const openFirst = (a, b) => Number(b.is_open && b.is_accepting_orders) - Number(a.is_open && a.is_accepting_orders);
  list.sort((a, b) => openFirst(a, b) || (sort === 'wait' ? a.wait_minutes - b.wait_minutes : a.name.localeCompare(b.name)));
  return list;
}

export async function getRestaurant(id) {
  await sleep(60);
  const d = db();
  return outRestaurant(d, findRestaurant(d, id));
}

export async function getMenu(id) {
  await sleep(60);
  const m = db().menus[id] ?? fail('Menu not found');
  return { categories: m.categories.map((c) => ({ id: c.id, name: loc(c.name), items: m.items.filter((i) => i.category_id === c.id).map(outItem) })) };
}

export async function getWaitEstimate(id) {
  await sleep(40);
  const d = db();
  return estimate(d, findRestaurant(d, id));
}

export async function createOrder({ restaurant_id, items, pickup_type = 'asap', pickup_time = null }) {
  await sleep();
  const d = db();
  const r = findRestaurant(d, restaurant_id);
  if (!r.is_open || !r.is_accepting_orders) fail(getLang() === 'en' ? 'This restaurant is not taking orders right now' : '這家餐廳目前暫停接單');
  if (pickup_type === 'scheduled') {
    if (!r.allow_scheduled_pickup) fail(getLang() === 'en' ? 'This restaurant does not take booked pickups' : '這家餐廳不開放預約取餐');
    if (!slotAllowed(pickup_time, Date.now(), r.pickup_hours || [])) fail(getLang() === 'en' ? "Pick a pickup time at least 30 minutes from now, within this stall's pickup hours" : '預約時間要在現在起 30 分鐘以後、店家的可預約時段內');
  }
  const menu = d.menus[restaurant_id];
  const lines = items.map((l) => {
    const mi = menu.items.find((i) => i.id === l.menu_item_id) ?? fail('Item not found');
    if (mi.is_sold_out || !mi.is_available) fail((getLang() === 'en' ? 'Sold out: ' : '已售完：') + loc(mi.name));
    const chosen = mi.option_groups.flatMap((g) => g.choices.filter((c) => (l.option_ids || []).includes(`${g.id}:${c.id}`)));
    const unit_price = mi.price + chosen.reduce((s, c) => s + c.price_delta, 0);
    return {
      menu_item_id: mi.id, name: mi.name, qty: l.qty, unit_price, subtotal: unit_price * l.qty, option_ids: l.option_ids || [],
      options_label: chosen.length ? { zh: chosen.map((c) => c.label.zh).join('、'), en: chosen.map((c) => c.label.en).join(', ') } : null,
      note: l.note || '', for_name: l.for_name || null,
    };
  });
  const notes = lines.filter((l) => l.note).map((l) => l.note).join(' / ');
  const e = estimate(d, r);
  const o = {
    id: 'o' + Date.now(), pickup_number: 'A' + String(d.seq++).padStart(3, '0'), restaurant_id, user_id: me().id,
    status: 'pending_payment', payment_method: null, payment_status: 'unpaid', payment_confirmed: false,
    items: lines, total: lines.reduce((s, l) => s + l.subtotal, 0), note: notes || null,
    pickup_type, pickup_time, created_at: iso(), estimated_ready_at: pickup_time || e.estimated_ready_at,
    status_history: [], auto: true, confirmed_at: null,
  };
  d.orders.push(o);
  save(d);
  return outOrder(d, o);
}

export async function getOrder(id) {
  await sleep(60);
  const d = db();
  const o = findOrder(d, id);
  tick(o);
  save(d);
  return outOrder(d, o);
}

export async function listMyOrders() {
  await sleep();
  const d = db();
  const uid = me().id;
  const mine = d.orders.filter((o) => o.user_id === uid);
  mine.forEach(tick);
  save(d);
  return mine.sort((a, b) => b.created_at.localeCompare(a.created_at)).map((o) => outOrder(d, o));
}

export async function listPaymentMethods() {
  await sleep(40);
  return PAYMENT_METHODS.map((m) => ({ method: m.method, short: loc(m.short), label: loc(m.label), hint: loc(m.hint) }));
}

// 模擬付款：一律成功。到店付款不算付清，但訂單直接進店家的「新訂單」
export async function pay(order_id, method) {
  await sleep(500);
  const d = db();
  const o = findOrder(d, order_id);
  if (o.payment_confirmed) fail('Already paid');
  o.payment_method = method;
  o.payment_confirmed = true;
  o.confirmed_at = iso();
  if (method === 'cash_on_pickup') {
    o.payment_status = 'unpaid';
  } else {
    o.payment_status = 'paid';
    o.status = 'paid';
    o.status_history.push({ status: 'paid', at: o.confirmed_at });
  }
  save(d);
  return { payment_id: 'p' + Date.now(), status: 'succeeded' };
}

// ======================= 店家端 =======================
// 真後端的店家帳號在練習接單時，自己的店不在假資料裡：借用第一家（牛肉先生）的菜單出練習單
const myRestaurantId = () => {
  const rid = me().restaurant_id ?? fail('No restaurant');
  return db().restaurants.some((r) => r.id === rid) ? rid : SEED_RESTAURANTS[0].id;
};

// 店家教學用的練習單：直接放進自己店的「新訂單」，不會自己往下走（auto: false）
export async function addPracticeOrder() {
  const d = db();
  const rid = myRestaurantId();
  const item = d.menus[rid].items.find((i) => i.is_available && !i.is_sold_out) ?? d.menus[rid].items[0];
  const now = iso();
  const o = {
    id: 'o' + Date.now(), pickup_number: 'A' + String(d.seq++).padStart(3, '0'), restaurant_id: rid, user_id: 'practice',
    status: 'paid', payment_method: 'line_pay', payment_status: 'paid', payment_confirmed: true,
    items: [{ menu_item_id: item.id, name: item.name, qty: 1, unit_price: item.price, subtotal: item.price, option_ids: [], options_label: null, note: '' }],
    total: item.price, note: { zh: '教學練習單', en: 'Practice order' },
    pickup_type: 'asap', pickup_time: null, created_at: now, estimated_ready_at: iso(new Date(Date.now() + 10 * 60000)),
    status_history: [{ status: 'paid', at: now }], auto: false, confirmed_at: now,
  };
  d.orders.push(o);
  save(d);
  return { id: o.id, pickup_number: o.pickup_number };
}

export async function adminListOrders() {
  await sleep(60);
  const d = db();
  const rid = myRestaurantId();
  const list = d.orders.filter((o) => o.restaurant_id === rid);
  list.forEach(tick);
  save(d);
  return list.filter((o) => ['paid', 'accepted', 'preparing', 'ready'].includes(o.status) || (o.status === 'pending_payment' && o.payment_confirmed))
    .sort((a, b) => (a.pickup_time || a.created_at).localeCompare(b.pickup_time || b.created_at)).map((o) => outOrder(d, o));
}

export async function adminUpdateOrderStatus(id, status) {
  await sleep();
  const d = db();
  const o = findOrder(d, id);
  o.auto = false;
  const now = iso();
  if (status === 'preparing' && !o.status_history.some((h) => h.status === 'accepted')) o.status_history.push({ status: 'accepted', at: now });
  if (status === 'picked_up' && o.payment_status !== 'paid') o.payment_status = 'paid';
  // 拒絕已經線上付款的單：後端會全額退款
  if (status === 'cancelled' && o.payment_status === 'paid') o.payment_status = 'refunded';
  if (status === 'ready') o.estimated_ready_at = now;
  o.status = status;
  o.status_history.push({ status, at: now });
  save(d);
  return outOrder(d, o);
}

// 店家設定頁編輯用：兩種語言的原始欄位（和 real/api.js 的 edit 一樣）
const editOf = (r) => ({ name: r.name, location: r.location, description: r.description, opening_hours: r.opening_hours_label, area: r.area });

export async function adminGetRestaurant() {
  await sleep(40);
  const d = db();
  const r = findRestaurant(d, myRestaurantId());
  return { ...outRestaurant(d, r), edit: editOf(r) };
}

// patch：name / location / description / opening_hours 是 {zh, en}，其餘照原樣
export async function adminUpdateRestaurant(patch) {
  await sleep();
  const d = db();
  const r = findRestaurant(d, myRestaurantId());
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'opening_hours') r.opening_hours_label = { ...v };
    else if (k === 'location') { r.location = { ...v }; r.location_detail = { ...v }; }
    else if (k === 'pickup_hours') r.pickup_hours = v.map((p) => ({ ...p }));
    else if (v && typeof v === 'object' && 'zh' in v) r[k] = { ...v };
    else r[k] = v;
  }
  save(d);
  return { ...outRestaurant(d, r), edit: editOf(r) };
}

export async function adminListMenuItems() {
  await sleep(60);
  const m = db().menus[myRestaurantId()];
  const cats = m.categories.map((c) => ({ id: c.id, name: loc(c.name), zh: c.name.zh, en: c.name.en }));
  const catOf = (i) => m.categories.find((c) => c.id === i.category_id);
  return {
    categories: cats,
    items: m.items.map((i) => ({
      ...outItem(i), category_name: loc(catOf(i)?.name) ?? '',
      edit: { name: i.name, description: i.description, category: catOf(i)?.name ?? { zh: '', en: '' }, option_groups: i.option_groups },
    })),
  };
}

// data：{ id?, name: {zh,en}, category: {zh,en}, description: {zh,en}, price, prep_minutes, is_available, image_url }
// 分類用中文名稱找，找不到就新增一類
export async function adminSaveMenuItem(data) {
  await sleep();
  const d = db();
  const m = d.menus[myRestaurantId()];
  let cat = m.categories.find((c) => c.name.zh === data.category.zh);
  if (!cat) m.categories.push((cat = { id: 'c' + Date.now(), name: { ...data.category } }));
  let i = data.id ? m.items.find((x) => x.id === data.id) : null;
  if (!i) {
    i = { id: 'm' + Date.now(), option_groups: [], image_url: null };
    m.items.push(i);
  }
  Object.assign(i, {
    name: { ...data.name }, description: { ...data.description }, category_id: cat.id,
    price: data.price, prep_minutes: data.prep_minutes, is_available: data.is_available, is_sold_out: false,
    option_groups: structuredClone(data.option_groups ?? i.option_groups ?? []),
    dietary_tags: [...(data.dietary_tags ?? i.dietary_tags ?? [])],
  });
  if ('image_url' in data) i.image_url = data.image_url || null;
  save(d);
  return outItem(i);
}

// 表格上的「供應中」開關：打開時順便清掉「售完」
export async function adminPatchMenuItem(id, patch) {
  await sleep(60);
  const d = db();
  const i = d.menus[myRestaurantId()].items.find((x) => x.id === id) ?? fail('Item not found');
  Object.assign(i, patch);
  if (patch.is_available) i.is_sold_out = false;
  save(d);
  return outItem(i);
}

export async function adminDeleteMenuItem(id) {
  await sleep();
  const d = db();
  const m = d.menus[myRestaurantId()];
  m.items = m.items.filter((x) => x.id !== id);
  save(d);
  return { ok: true };
}

export async function adminReports(range = 'today') {
  await sleep();
  const k = { today: 1, week: 6.4, month: 27 }[range] ?? 1;
  const s = REPORTS.summary;
  return {
    summary: { ...s, order_count: Math.round(s.order_count * k), revenue: Math.round(s.revenue * k) },
    orders_by_slot: REPORTS.slots.map(([slot, count]) => ({ slot, count: Math.round(count * k) })),
    top_items: REPORTS.top_items.map((x) => ({ name: loc(x.name), qty: Math.round(x.qty * k), revenue: Math.round(x.revenue * k) })),
  };
}

// ======================= 平台管理（admin） =======================
export async function platformOverview() {
  await sleep();
  if (me().role !== 'admin') fail('Forbidden');
  const d = db();
  return { stats: REPORTS.platform, restaurants: d.restaurants.map((r) => outRestaurant(d, r)) };
}

export async function platformSetRestaurantStatus(id, status) {
  await sleep();
  if (me().role !== 'admin') fail('Forbidden');
  const d = db();
  const r = findRestaurant(d, id);
  r.status = status;
  if (status === 'active' && id === 'r5') { r.is_open = true; r.is_accepting_orders = true; }
  save(d);
  return outRestaurant(d, r);
}

// 上傳圖片：假後端把照片縮到長邊 720px、轉成 JPEG data URL（存在 localStorage，不能太大）
export async function uploadImage(file) {
  const canvas = await shrinkImage(file, 720);
  return { url: canvas.toDataURL('image/jpeg', 0.78) };
}

// ======================= 團購（假資料） =======================
// 只有一台瀏覽器、一個人，所以開團時會有一位「示範同學」自己加入、點一樣東西，看得出多人分帳的樣子
const DEMO_FRIEND = 'demo-friend';
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const en = () => getLang() === 'en';
const groupErr = (zh, enMsg) => fail(en() ? enMsg : zh);
const myName = () => { const u = me(); return u.role === 'customer' ? String(u.student_id || '112012345') : loc(USERS[u.role].first_name); };
const defaultIds = (mi) => mi.option_groups.filter((g) => g.required && g.choices.length).map((g) => `${g.id}:${g.choices[0].id}`);
function priceLine(mi, l) {
  const chosen = mi ? mi.option_groups.flatMap((g) => g.choices.filter((c) => (l.option_ids || []).includes(`${g.id}:${c.id}`))) : [];
  const unit_price = (mi?.price ?? 0) + chosen.reduce((s, c) => s + c.price_delta, 0);
  return {
    menu_item_id: l.menu_item_id, name: mi ? loc(mi.name) : '', qty: l.qty, unit_price, subtotal: unit_price * l.qty,
    option_ids: l.option_ids || [], options_label: chosen.map((c) => loc(c.label)).join(en() ? ', ' : '、'), note: l.note || '',
    available: !!mi && mi.is_available !== false && !mi.is_sold_out,
  };
}
function outGroup(d, g) {
  const uid = me().id;
  const mine = g.members.some((m) => m.user_id === uid);
  const r = findRestaurant(d, g.restaurant_id);
  const order = g.order_id ? d.orders.find((o) => o.id === g.order_id) : null;
  if (order) tick(order);
  const items = d.menus[g.restaurant_id].items;
  const members = !mine ? [] : g.members.map((m) => {
    const lines = order
      ? order.items.filter((i) => i.for_name === m.name).map((i) => ({ ...priceLine(null, i), name: loc(i.name), unit_price: i.unit_price, subtotal: i.subtotal, options_label: loc(i.options_label) || '', available: true }))
      : m.lines.map((l) => priceLine(items.find((i) => i.id === l.menu_item_id), l));
    return { user_id: m.user_id, name: m.name, is_host: m.user_id === g.host_id, is_me: m.user_id === uid, lines, subtotal: lines.reduce((s, l) => s + l.subtotal, 0), paid_back: !!m.paid_back };
  });
  const status = { pending_payment: 'confirming', paid: 'confirming', accepted: 'preparing', preparing: 'preparing', ready: 'ready', picked_up: 'picked_up', cancelled: 'cancelled' };
  return {
    code: g.code, status: g.status, created_at: g.created_at, restaurant_id: g.restaurant_id, restaurant_name: loc(r.name),
    host_name: g.members.find((m) => m.user_id === g.host_id).name, is_host: g.host_id === uid, joined: mine,
    members, total: members.reduce((s, m) => s + m.subtotal, 0),
    order_id: mine ? g.order_id : null, order_status: order && mine ? status[order.status] : null,
  };
}
function findGroup(d, code) {
  return (d.groups ?? []).find((g) => g.code === String(code || '').trim().toUpperCase()) ?? groupErr('找不到這個團購代碼', 'No group with that code');
}
const openOnly = (g) => {
  if (g.status === 'submitted') groupErr('這個團購已經結帳了', 'This group has already checked out');
  if (g.status === 'cancelled') groupErr('這個團購已經取消了', 'This group was cancelled');
};
const hostOnly = (g) => { if (g.host_id !== me().id) groupErr('只有開團的人可以這樣做', 'Only the person who started the group can do this'); };
export async function groupCreate(restaurant_id, name) {
  await sleep();
  const d = db();
  const r = findRestaurant(d, restaurant_id);
  if (!r.is_open || !r.is_accepting_orders) groupErr('這家餐廳目前暫停接單', 'This restaurant is not taking orders right now');
  d.groups ??= [];
  let code;
  do { code = Array.from({ length: 6 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join(''); } while (d.groups.some((g) => g.code === code));
  const first = d.menus[restaurant_id].items.find((i) => i.is_available !== false && !i.is_sold_out);
  const g = {
    code, restaurant_id, host_id: me().id, status: 'open', order_id: null, created_at: iso(),
    members: [
      { user_id: me().id, name: (name || myName()).slice(0, 20), lines: [], paid_back: false },
      { user_id: DEMO_FRIEND, name: en() ? 'Sample friend' : '示範同學', lines: first ? [{ menu_item_id: first.id, qty: 1, option_ids: defaultIds(first), note: '' }] : [], paid_back: false },
    ],
  };
  d.groups.push(g);
  save(d);
  return outGroup(d, g);
}
export async function groupGet(code) { await sleep(60); const d = db(); return outGroup(d, findGroup(d, code)); }
export async function groupsMine() {
  await sleep(60);
  const d = db();
  const uid = me().id;
  return (d.groups ?? []).filter((g) => g.members.some((m) => m.user_id === uid)).sort((a, b) => b.created_at.localeCompare(a.created_at)).map((g) => outGroup(d, g));
}
export async function groupJoin(code, name) {
  await sleep();
  const d = db();
  const g = findGroup(d, code);
  if (!g.members.some((m) => m.user_id === me().id)) {
    openOnly(g);
    let n = (name || myName()).slice(0, 20);
    for (let i = 2; g.members.some((m) => m.name === n); i++) n = `${(name || myName()).slice(0, 17)} ${i}`;
    g.members.push({ user_id: me().id, name: n, lines: [], paid_back: false });
    save(d);
  }
  return outGroup(d, g);
}
export async function groupSetItems(code, lines) {
  await sleep(80);
  const d = db();
  const g = findGroup(d, code);
  const m = g.members.find((x) => x.user_id === me().id) ?? groupErr('請先加入團購', 'Join the group first');
  openOnly(g);
  const items = d.menus[g.restaurant_id].items;
  for (const l of lines) {
    const mi = items.find((i) => i.id === l.menu_item_id) ?? groupErr('品項不在這家的菜單上', 'That item is not on this menu');
    if (mi.is_sold_out || mi.is_available === false) groupErr(`已售完：${loc(mi.name)}`, `Sold out: ${loc(mi.name)}`);
  }
  m.lines = lines.map((l) => ({ menu_item_id: l.menu_item_id, qty: l.qty, option_ids: l.option_ids || [], note: l.note || '' }));
  save(d);
  return outGroup(d, g);
}
export async function groupLeave(code) {
  await sleep();
  const d = db();
  const g = findGroup(d, code);
  openOnly(g);
  if (g.host_id === me().id) groupErr('開團的人不能退出，可以取消團購', 'The host cannot leave; cancel the group instead');
  g.members = g.members.filter((m) => m.user_id !== me().id);
  save(d);
  return { ok: true };
}
export async function groupCancel(code) {
  await sleep();
  const d = db();
  const g = findGroup(d, code);
  hostOnly(g); openOnly(g);
  g.status = 'cancelled';
  save(d);
  return outGroup(d, g);
}
export async function groupCheckout(code, pickup_time) {
  const d0 = db();
  const g0 = findGroup(d0, code);
  hostOnly(g0); openOnly(g0);
  const items = g0.members.flatMap((m) => m.lines.map((l) => ({ ...l, for_name: m.name })));
  if (!items.length) groupErr('還沒有人點東西', 'Nobody in the group has added anything yet');
  const order = await createOrder({ restaurant_id: g0.restaurant_id, items, pickup_type: pickup_time ? 'scheduled' : 'asap', pickup_time });
  const d = db();
  const g = findGroup(d, code);
  g.status = 'submitted';
  g.order_id = order.id;
  save(d);
  return outGroup(d, g);
}
export async function groupPaidBack(code, user_id, paid) {
  await sleep(60);
  const d = db();
  const g = findGroup(d, code);
  hostOnly(g);
  if (g.status !== 'submitted') groupErr('結帳之後才能記錄誰還錢了', 'Paying back is tracked after the group checks out');
  const m = g.members.find((x) => x.user_id === user_id) ?? groupErr('找不到這位團員', 'Member not found');
  m.paid_back = !!paid;
  save(d);
  return outGroup(d, g);
}

// ======================= 熊貓（夥伴） =======================
// 規則和 app/pet/service.py 一樣。示範帳號已經養到第 7 週，才看得到長大一點的樣子
const PET_WEEKS = 16;
const PET_WEEKLY = 16;
const PET_GOAL = PET_WEEKS * PET_WEEKLY;
const DAY = 86400000;
const KINDS = ['rice', 'noodle', 'tea'];
const sumOf = (o) => KINDS.reduce((s, k) => s + o[k], 0);
function petsOf(d) {
  d.pets ??= {};
  return (d.pets[me().id] ??= {
    current: { id: 1, name: '竹竹', adopted_at: iso(new Date(Date.now() - 45 * DAY)), ate: { rice: 47, noodle: 29, tea: 22 }, form: null },
    garden: [],
    // 示範訂單以前吃過的（訂單紀錄裡沒有）
    earlier: { rice: 53, noodle: 31, tea: 26 },
  });
}
function petBag(d, mine) {
  const bag = { ...mine.earlier };
  for (const o of d.orders) {
    if (o.user_id !== me().id || o.status !== 'picked_up') continue;
    for (const i of o.items) if (!i.for_name) bag[foodOf(i.name)] += Math.max(1, Math.floor((i.unit_price + 25) / 50)) * i.qty;
  }
  for (const p of [mine.current, ...mine.garden]) if (p) for (const k of KINDS) bag[k] = Math.max(0, bag[k] - p.ate[k]);
  return bag;
}
function outPet(d) {
  const mine = petsOf(d);
  const p = mine.current;
  const week = p ? Math.min(PET_WEEKS, Math.floor((Date.now() - Date.parse(p.adopted_at)) / (7 * DAY)) + 1) : 0;
  return structuredClone({
    pet: p && { ...p, grown: sumOf(p.ate), allowed: PET_WEEKLY * week, week },
    bag: petBag(d, mine), garden: mine.garden, goal: PET_GOAL, weeks: PET_WEEKS,
  });
}
export async function petGet() { await sleep(40); const d = db(); const out = outPet(d); save(d); return out; }
export async function petAdopt(name) {
  await sleep();
  const d = db();
  const mine = petsOf(d);
  const old = mine.current;
  if (old) {
    if (sumOf(old.ate) < PET_GOAL) fail(en() ? 'Your panda is still growing up' : '你的熊貓還沒長大');
    mine.garden.push({ ...old, finished_at: iso() });
  }
  mine.current = { id: Date.now(), name, adopted_at: iso(), ate: { rice: 0, noodle: 0, tea: 0 }, form: null };
  save(d);
  return outPet(d);
}
export async function petRename(name) { await sleep(); const d = db(); petsOf(d).current.name = name; save(d); return outPet(d); }
export async function petFeed(food) {
  await sleep(40);
  const d = db();
  const { current } = petsOf(d);
  const { pet, bag } = outPet(d);
  if (pet.grown >= Math.min(PET_GOAL, pet.allowed) || !bag[food]) fail(en() ? 'Your panda cannot eat that now' : '現在不能餵這個');
  current.ate[food]++;
  if (!current.form && sumOf(current.ate) * 100 >= 80 * PET_GOAL) [current.form] = [...KINDS].sort((a, b) => current.ate[b] - current.ate[a]);
  save(d);
  return outPet(d);
}
