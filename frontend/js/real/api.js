// 真後端（FastAPI，app/）的轉接層：呼叫 /api，再把回傳轉成畫面用的欄位（和 mock/api.js 同一套）。
//
// 資料庫是唯一的資料來源：餐廳、菜單、加點選項、訂單、付款、店家設定、菜單管理、報表、平台管理、照片都走後端。
// 付款：導到後端設定的金流商（LINE Pay 的測試環境，或後端自己的模擬付款頁），付完再導回取餐券；
//       Stripe 不用離開網站，在 #card-… 付（pages/card.js）。
// 還在前端的只有等候時間：用後端給的排隊數（queue_count）和品項的備餐時間估
// 後端回傳的文字都是 {zh, en}，這裡依目前語言換成字串；店家要編輯兩種語言的欄位另外放在 edit 裡。
import { kindsOf } from '../taste.js';
import { both, getLang, problem, t } from '../i18n.js';
import { session } from '../store.js';
import { shrinkImage } from '../image.js';

export const API_BASE = '/api';

const loc = (v) => (v && typeof v === 'object' && 'zh' in v ? v[getLang()] ?? v.zh : v);
const en = () => getLang() === 'en';

// 後端錯誤 → 讀得懂的訊息。422（欄位格式不對）的 detail 是陣列
const MESSAGES = [
  [/appears in existing orders/i, 'err.item_ordered'],
  [/no longer waiting for payment|not awaiting payment/i, 'err.not_payable'],
  [/already paid/i, 'err.already_paid'],
  [/too small to pay by card/i, 'err.too_small'],
  [/could not be refunded/i, 'err.refund'],
  [/payment provider is not available/i, 'err.provider'],
  [/method is not available/i, 'err.method'],
  [/has not been paid yet/i, 'err.unpaid'],
  [/cannot change an order from/i, 'err.order_moved'],
  [/do not have permission|only the vendor's staff|only manage your own|can view orders but not/i, 'err.forbidden'],
  [/too many emails/i, 'err.many_emails'],
  [/already an admin/i, 'err.is_admin'],
  [/at most 5 MB/i, 'err.photo_size'],
  [/Upload a PNG/i, 'err.photo_type'],
  [/^Invalid value$/, 'err.value'],
  [/^((order|vendor|menu item|payment|member) )?not found$|this order has no payment/i, 'common.not_found'],
];
// 畫面上說的（message）；原本的英文留在 detail，給各頁分辨是哪一種錯誤
const inWords = (detail) => {
  const known = MESSAGES.find(([re]) => re.test(detail));
  return known ? t(known[1]) : detail;
};
function errorMessage(body, res) {
  const d = body?.detail;
  if (Array.isArray(d)) return d.map((e) => `${(e.loc || []).slice(-1)[0] ?? ''} ${e.msg}`.trim()).join('；');
  return d || `${res.status} ${res.statusText}`;
}

// 送出請求；失敗就丟出看得懂的錯誤
async function request(method, path, { json, blob, headers, signal } = {}) {
  const token = session.get()?.access_token;
  const res = await fetch(API_BASE + path, {
    method,
    signal,
    headers: {
      ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(blob ? { 'Content-Type': blob.type } : {}),
      'Accept-Language': en() ? 'en' : 'zh-TW',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: blob ?? (json === undefined ? undefined : JSON.stringify(json)),
  });
  // 學生的登入每次用都會延長（一天最多換一次）：後端把新的 token 放在這個標頭。
  // 等回應時已經登出或換了帳號的話就不要放回去
  const renewed = res.headers.get('X-Renewed-Token');
  const now = session.get();
  if (renewed && now?.access_token === token) session.set({ ...now, access_token: renewed });
  if (res.status === 401 && token) {
    // 登入過期：清掉登入狀態回登入頁
    session.clear();
    location.hash = 'login';
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    // 尖峰時伺服器太忙（503），或 nginx 找不到能接的 app（502、504，回的是 nginx 的網頁不是 JSON）：
    // 給看得懂的中英文說明。後端自己的 502（例如金流商沒回應）有 detail，照原本的訊息
    const busy = res.status === 503 || ([502, 504].includes(res.status) && !body?.detail);
    const detail = errorMessage(body, res);
    const err = busy ? problem('common.busy') : Object.assign(new Error(inWords(detail)), { detail });
    err.status = res.status; // 讓呼叫的地方分辨是哪一種錯誤
    err.retryAfter = Number(res.headers.get('Retry-After')) || 0; // 429：要等幾秒
    throw err;
  }
  return res;
}
async function send(method, path, opts) {
  const res = await request(method, path, opts);
  return res.status === 204 ? null : res.json();
}
const http = (method, path, json) => send(method, path, { json });

// 後端是否在線：/api/health 回 {status:'ok'} 才算
export async function isAvailable() {
  try {
    const res = await fetch(API_BASE + '/health', { headers: { Accept: 'application/json' } });
    return res.ok && (await res.json()).status === 'ok';
  } catch {
    return false;
  }
}

// ======================= 餐廳與菜單 =======================
const getVendors = () => http('GET', '/vendors');
const getVendor = (id) => http('GET', `/vendors/${encodeURIComponent(id)}`);
const getItems = (vendorId) => http('GET', vendorId == null ? '/menu-items' : `/menu-items?vendor_id=${encodeURIComponent(vendorId)}`);

// 全部店家的菜單（很大一包）：首頁和訂單畫面定時更新時不用每次重抓，1 分鐘內重複用
// （估等候時間、首頁搜尋餐點用）。
// 攤位頁、購物車另外抓那一家的最新菜單，不受影響；下單時後端也會再檢查價格和有沒有供應
const ALL_ITEMS_MS = 60000;
let allItems = { at: 0, promise: null };
function getAllItems() {
  if (!allItems.promise || Date.now() - allItems.at > ALL_ITEMS_MS) {
    const promise = getItems();
    allItems = { at: Date.now(), promise };
    // 失敗的不留，下次重抓
    promise.catch(() => { if (allItems.promise === promise) allItems.promise = null; });
  }
  return allItems.promise;
}
// 店家改了自己的菜單：看板上的「建議幾點開始做」要馬上用新的備餐時間
function forgetAllItems() {
  allItems = { at: 0, promise: null };
  catalog = { at: 0, data: null };
}

// 等候時間（估計）：供應中品項的備餐時間取中位數，加上前面每張單 2 分鐘
function estimate(v, items) {
  const preps = items.filter((i) => i.is_available).map((i) => i.prep_minutes).sort((a, b) => a - b);
  const prep = preps.length ? preps[Math.floor(preps.length / 2)] : 8;
  const wait_minutes = Math.max(3, prep + v.queue_count * 2);
  return { wait_minutes, queue_count: v.queue_count, estimated_ready_at: new Date(Date.now() + wait_minutes * 60000).toISOString() };
}

function toRestaurant(v, items = []) {
  const e = estimate(v, items);
  return {
    id: String(v.id), area: v.area, name: loc(v.name), location: loc(v.location), location_detail: loc(v.location),
    description: loc(v.description), opening_hours_label: loc(v.opening_hours), opening_hours: [],
    is_open: true, is_accepting_orders: v.is_accepting_orders, status: 'active',
    queue_count: e.queue_count, wait_minutes: e.wait_minutes,
    image_url: v.image_url, cover_image_url: v.cover_image_url, phone: '',
    // 預約取餐由店家開關，時段規則見 js/pickup.js
    allow_scheduled_pickup: v.allow_scheduled_pickup, pickup_hours: v.pickup_hours || [],
    // 店家設定頁編輯用（兩種語言）
    edit: { name: v.name, location: v.location, description: v.description, opening_hours: v.opening_hours, area: v.area },
    kinds: kindsOf(v.name.zh, items.map((i) => ({ name: i.item_name.zh, category: i.category.zh }))),
    // 首頁搜尋用：店名和品項名稱，中英文都比對（js/pages/customer.js 的 matchStall）
    search: {
      names: [v.name.zh, v.name.en],
      dishes: items.map((i) => ({ id: String(i.id), name: loc(i.item_name), price: i.price, keys: [i.item_name.zh, i.item_name.en] })),
    },
  };
}

function toItem(row, category_id) {
  return {
    id: String(row.id), category_id, name: loc(row.item_name), description: loc(row.description),
    price: row.price, prep_minutes: row.prep_minutes,
    // 資料庫只有「供應中」一個開關；關掉就是售完（顧客看得到但不能點）
    is_available: row.is_available, is_sold_out: !row.is_available, image_url: row.image_url,
    dietary_tags: row.dietary_tags ?? [],
    food: row.food_kind, // rice、noodle、tea：取餐後熊貓得到哪一種飼料（js/pet.js）
    option_groups: row.option_groups.map((g) => ({
      id: g.id, name: loc(g.name), required: g.required, max_select: g.max_select,
      choices: g.choices.map((c) => ({ id: c.id, label: loc(c.label), price_delta: c.price_delta })),
    })),
  };
}

// 品項依分類分組，分類照第一次出現的順序（以中文名稱判斷是不是同一類）
function groupByCategory(rows) {
  const cats = [];
  for (const row of rows) {
    let c = cats.find((x) => x.zh === row.category.zh);
    if (!c) cats.push((c = { id: `c${cats.length}`, zh: row.category.zh, en: row.category.en, rows: [] }));
    c.rows.push(row);
  }
  return cats;
}

export async function listRestaurants({ sort = 'wait' } = {}) {
  const [vendors, items] = await Promise.all([getVendors(), getAllItems()]);
  const list = vendors.map((v) => toRestaurant(v, items.filter((i) => i.vendor_id === v.id)));
  const open = (r) => Number(r.is_open && r.is_accepting_orders);
  // 暫停接單的排到後面
  return list.sort((a, b) => open(b) - open(a) || (sort === 'wait' ? a.wait_minutes - b.wait_minutes : a.name.localeCompare(b.name)));
}

export async function getRestaurant(id) {
  const [v, items] = await Promise.all([getVendor(id), getItems(id)]);
  return both(() => toRestaurant(v, items));
}

export async function getMenu(id) {
  const cats = groupByCategory(await getItems(id));
  return both(() => ({ categories: cats.map((c) => ({ id: c.id, name: loc(c), items: c.rows.map((r) => toItem(r, c.id)) })) }));
}

export async function getWaitEstimate(id) {
  const [v, items] = await Promise.all([getVendor(id), getItems(id)]);
  return estimate(v, items);
}

// ======================= AI 點餐 =======================
export async function assistantEnabled() {
  try { return (await http('GET', '/assistant/config')).enabled; } catch { return false; }
}

// 回答是一行一個 JSON：{type:'say', text, lang} 好幾次（目前說到哪裡），最後 {type:'reply', reply} 或 {type:'error', reason}
// signal：不等了（對方又說了別的），後端也會停下來
export async function assistantChat(body, onSay, signal) {
  const res = await request('POST', '/assistant/chat', { json: body, signal }).catch((err) => {
    // 這個帳號這一小時問太多次了
    throw err.status === 429 ? problem('chat.err_limit', { n: Math.max(1, Math.ceil(err.retryAfter / 60)) }) : err;
  });
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    buffer += value ?? '';
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      const event = JSON.parse(line);
      if (event.type === 'say') onSay(event.text, event.lang);
      else if (event.type === 'reply') return event.reply;
      else throw problem(event.reason === 'busy' ? 'chat.err_busy' : 'chat.err');
    }
    if (done) throw problem('chat.err');
  }
}

// ======================= 登入 =======================
// 店家帳號：restaurant_id 是自己那家店（後端的 vendor_id）
function toSessionUser(u) {
  return {
    id: u.id, role: u.role, student_id: u.student_id, vendor_id: u.vendor_id ?? null,
    restaurant_id: u.role === 'staff' && u.vendor_id != null ? String(u.vendor_id) : null,
    must_change_password: !!u.must_change_password,
    must_choose_username: !!u.must_choose_username,
  };
}
const toSession = (res) => ({ access_token: res.access_token, user: toSessionUser(res.user) });

export async function login(student_id, password) {
  try {
    return toSession(await http('POST', '/auth/login', { student_id, password }));
  } catch (err) {
    // 密碼錯太多次，暫時不能再試
    if (err.status === 429) err.message = t('login.too_many', { n: Math.max(1, Math.ceil(err.retryAfter / 60)) });
    throw err;
  }
}

// 註冊第一步：後端寄 6 位數驗證碼到這個 email（一分鐘一封、10 分鐘內有效）
export async function sendSignupCode(email) {
  await http('POST', '/auth/register/send-code', { email });
  return {};
}

export async function register({ student_id, email, email_code, phone_number, password }) {
  await http('POST', '/auth/register', { student_id, email, email_code, phone_number, password });
  return login(student_id, password);
}

// 換密碼；換完舊的登入就失效，所以回傳新的。
// 管理員建立的店家帳號第一次登入時，同時選自己的登入帳號（new_student_id），之後帳號就不能再改
// 後端的錯誤訊息（英文）→ 代碼，畫面再換成翻譯好的說明（pages/customer.js 的 PASSWORD_ERRORS）
const PASSWORD_ERRORS = [
  [/current password is incorrect/i, 'wrong_current'],
  [/must be different/i, 'same'],
  [/already taken/i, 'id_taken'],
  [/invalid or has expired/i, 'link_invalid'],
];
function tagPasswordError(err) {
  if (err.status === 400 || err.status === 409) err.code = PASSWORD_ERRORS.find(([re]) => re.test(err.detail))?.[1];
  return err;
}

export async function changePassword(current_password, new_password, new_student_id) {
  const body = { current_password, new_password, ...(new_student_id ? { new_student_id } : {}) };
  // 目前密碼打錯是 400（不是 401，才不會被當成登入過期而登出）
  try { return toSession(await http('POST', '/auth/change-password', body)); } catch (err) { throw tagPasswordError(err); }
}

// 忘記密碼：後端把一次性的連結寄到帳號的 email（不管帳號存不存在都回一樣的結果）
export async function forgotPassword(account) {
  await http('POST', '/auth/forgot-password', { account });
}

// 從信裡的連結（#reset-<token>）設定新密碼，成功就直接登入
export async function resetPassword(token, new_password) {
  try { return toSession(await http('POST', '/auth/reset-password', { token, new_password })); } catch (err) { throw tagPasswordError(err); }
}

export async function getMe() {
  const u = await http('GET', '/auth/me');
  const vendor = u.role === 'staff' && u.vendor_id != null ? await getVendor(u.vendor_id).catch(() => null) : null;
  return {
    ...toSessionUser(u),
    name: u.student_id, first_name: u.student_id,
    email: u.email, phone_number: u.phone_number, department: '',
    store_name: vendor ? loc(vendor.name) : null,
  };
}

// ======================= 訂單 =======================
// 後端：confirming → preparing → ready → picked up（另有 cancelled）
// 畫面：pending_payment → paid → accepted → preparing → ready → picked_up
const toBackendStatus = (s) => (s === 'picked_up' ? 'picked up' : s === 'accepted' ? 'preparing' : s);

// 後端開放的線上付款方式（methods：mock、line_pay、credit_card、apple_pay、stripe、stripe_apple）。開一次問一次就好
let paymentConfig = null;
function getPaymentConfig() {
  paymentConfig ??= http('GET', '/payments/config').catch((err) => { paymentConfig = null; throw err; });
  return paymentConfig;
}

// 訂單畫面要的店家位置與品項備餐時間：30 秒內重複用（菜單更久，見 getAllItems）
let catalog = { at: 0, data: null };
async function getCatalog() {
  if (!catalog.data || Date.now() - catalog.at > 30000) {
    const [vendors, items] = await Promise.all([getVendors(), getAllItems()]);
    catalog = { at: Date.now(), data: { vendors: new Map(vendors.map((v) => [v.id, v])), dishes: new Map(items.map((i) => [i.id, i])) } };
  }
  return catalog.data;
}

// 後端的訂單 → 畫面的訂單（顧客和店家看到的一樣）
// 「確認中」的單：付好了是 paid（等店家接單）；還沒付是 pending_payment
async function toOrder(o) {
  const { vendors, dishes } = await getCatalog();
  const v = vendors.get(o.vendor_id);
  const id = String(o.id);
  const paid = o.payment_status === 'paid';
  const refunded = o.payment_status === 'refunded'; // 線上付過、訂單取消後已退款
  const method = paid || refunded ? o.payment_method : o.pay_at_pickup ? 'cash_on_pickup' : null; // 以前的訂單可能是到店付款

  let status = o.status === 'picked up' ? 'picked_up' : o.status;
  if (status === 'confirming') status = paid ? 'paid' : 'pending_payment';

  const longest = Math.max(5, ...o.items.map((i) => dishes.get(i.item_id)?.prep_minutes ?? 0));
  const eta = new Date(new Date(o.created_at).getTime() + longest * 60000).toISOString();
  // 預約的單：取餐時間減掉最久的備餐時間＝建議店家幾點開始做
  const pickup_time = o.pickup_time ? new Date(o.pickup_time).toISOString() : null;
  const start_by = pickup_time ? new Date(Date.parse(pickup_time) - longest * 60000).toISOString() : null;
  const history = status === 'pending_payment' || status === 'cancelled' ? [] : [
    { status: 'paid', at: o.created_at },
    { status: 'accepted', at: o.accepted_at },
    { status: 'ready', at: o.ready_at },
    { status: 'picked_up', at: o.picked_up_at },
  ].filter((h) => h.at);
  const notes = o.items.filter((i) => i.note).map((i) => i.note).join(' / ');

  return both(() => ({
    id,
    pickup_number: 'A' + String(o.id).padStart(3, '0'),
    restaurant_id: String(o.vendor_id),
    restaurant_name: loc(o.vendor_name),
    restaurant_location: v ? loc(v.location) : '',
    status,
    payment_method: method,
    // 到店付款的單，取餐時在櫃台付清
    payment_status: refunded ? 'refunded' : paid || (method === 'cash_on_pickup' && status === 'picked_up') ? 'paid' : 'unpaid',
    // 上一次線上付款的結果（failed / expired 時付款頁會說可以再試一次）
    payment_attempt: o.payment_status,
    total: o.total,
    note: notes || null,
    pickup_type: pickup_time ? 'scheduled' : 'asap',
    pickup_time,
    start_by,
    items: o.items.map((i) => ({
      menu_item_id: String(i.item_id), name: loc(i.item_name), qty: i.quantity,
      unit_price: i.unit_price, subtotal: i.subtotal,
      options_label: i.options_label ? loc(i.options_label) : null, option_ids: i.option_ids, note: i.note,
      for_name: i.for_name ?? null, food: dishes.get(i.item_id)?.food_kind ?? 'rice',
    })),
    group_code: o.group_code ?? null,
    created_at: o.created_at,
    estimated_ready_at: o.ready_at || pickup_time || eta, // 做好了就用實際時間
    queue_ahead: 0,
    status_history: history,
  }));
}
// 下單、取消常遇到的錯誤，說成看得懂的話（後端的訊息是英文）
const KNOWN_ERRORS = [
  [/not free/i, 'order.err.free'],
  [/is not available|does not exist|add-on|option/i, 'order.err.sold_out'],
  [/not taking orders/i, 'order.err.paused'],
  [/can no longer be cancelled|Cannot change an order/i, 'order.err.cancel'],
  [/pickup/i, 'order.err.pickup'],
];
async function plainly(work) {
  try {
    return await work;
  } catch (err) {
    const known = KNOWN_ERRORS.find(([re]) => re.test(err.detail));
    throw known ? Object.assign(problem(known[1]), { status: err.status }) : err;
  }
}

// key：這次送出的識別碼（cart.orderKey）。同一個再送一次，後端回同一張單，不會多一張
export async function createOrder({ items, pickup_type = 'asap', pickup_time = null, key }) {
  const lines = items.map((l) => {
    const item_id = Number(l.menu_item_id);
    // 練習模式留下的品項（編號不是數字）不在資料庫裡
    if (!Number.isInteger(item_id)) throw new Error(en() ? 'This item is no longer on the menu. Please add it again.' : '這個品項已經不在菜單上，請重新加入購物車');
    return { item_id, quantity: l.qty, option_ids: l.option_ids || [], note: String(l.note || '').slice(0, 60) };
  });
  const body = { items: lines };
  if (pickup_type === 'scheduled' && pickup_time) body.pickup_time = pickup_time;
  return toOrder(await plainly(send('POST', '/orders', { json: body, headers: { 'Idempotency-Key': key } })));
}

export async function getOrder(id) {
  return toOrder(await http('GET', `/orders/${encodeURIComponent(id)}`));
}

// 店家接單前可以自己取消；線上付過的會全額退款
export async function cancelOrder(id) {
  return toOrder(await plainly(http('POST', `/orders/${encodeURIComponent(id)}/cancel`)));
}

export async function listMyOrders() {
  const list = await http('GET', '/orders?mine=true&limit=100');
  return Promise.all(list.map((o) => toOrder(o)));
}

// 付款方式：後端開放的那幾種。
// Apple Pay 只有 Safari 和 iPhone、iPad 的瀏覽器能用，而且網站要有 https；不能用的裝置不列出來
export async function listPaymentMethods() {
  const { methods } = await getPaymentConfig();
  const apple = 'ApplePaySession' in window && location.protocol === 'https:';
  return methods.filter((m) => apple || m !== 'stripe_apple')
    .map((m) => ({ method: m, label: t(`pay.method.${m}`), hint: t(`pay.hint.${m}`) }));
}

// 後端建立付款，回傳付款頁網址，畫面把瀏覽器導過去，
// 付完（或取消）後金流商把瀏覽器導回後端，後端確認後再導回取餐券（#paid-訂單）或付款頁（#pay-訂單）
export async function pay(order_id, method) {
  const res = await http('POST', '/payments', { order_id: Number(order_id), method });
  return { status: 'redirect', url: res.checkout_url };
}

// Stripe 的站內付款頁（pages/card.js）。token：Stripe.js 給的一次性代號，做完 3D 驗證再來時不用帶
export const cardPayment = (no) => http('GET', `/payments/stripe/${encodeURIComponent(no)}`);
export const payCard = (no, token = null) => http('POST', `/payments/stripe/${encodeURIComponent(no)}/pay`, { confirmation_token: token });

// ======================= 店家接單看板 =======================
// 看板只放店家該處理的單：付好的，以及已接單、可取餐的。
// 還沒付款的單不放，免得顧客沒付錢店家就開始做
export async function adminListOrders() {
  // 只抓還沒結束的單，已取餐、已取消的不用每次重抓
  const list = await http('GET', '/orders?status=confirming&status=preparing&status=ready&limit=200');
  const active = list.filter((o) => (o.status === 'confirming' ? o.payment_status === 'paid' : ['preparing', 'ready'].includes(o.status)));
  const orders = await Promise.all(active.map((o) => toOrder(o)));
  // 照「該開始做的時間」排：一般的單看下單時間，預約的單看建議開始做的時間（遠的預約排後面）
  const due = (o) => Date.parse(o.start_by || o.created_at);
  return orders.sort((a, b) => due(a) - due(b));
}

export async function adminUpdateOrderStatus(id, status) {
  const o = status === 'cancelled'
    ? await http('POST', `/orders/${id}/cancel`)
    : await http('PATCH', `/orders/${id}/status`, { status: toBackendStatus(status) });
  return toOrder(o);
}

// ======================= 店家設定 =======================
async function myVendorId() {
  const id = session.get()?.user?.vendor_id;
  if (id != null) return id;
  return (await http('GET', '/vendors/me')).id;
}

// 看板每 4 秒問一次：今日單數由後端算好（orders_today），不用抓整天的訂單；
// 店家自己的畫面不顯示等候時間，所以也不抓菜單
export async function adminGetRestaurant() {
  const v = await http('GET', '/vendors/me');
  return { ...toRestaurant(v), today_order_count: v.orders_today };
}

// patch 的欄位：name / location / description / opening_hours 是 {zh, en}；area、is_accepting_orders、
// allow_scheduled_pickup、pickup_hours（[{open, close}]）、兩張照片照原樣
export async function adminUpdateRestaurant(patch) {
  const body = {};
  for (const k of ['name', 'location', 'description', 'opening_hours']) {
    if (patch[k]) { body[`${k}_zh`] = patch[k].zh; body[`${k}_en`] = patch[k].en; }
  }
  for (const k of ['area', 'is_accepting_orders', 'allow_scheduled_pickup', 'pickup_hours', 'image_url', 'cover_image_url']) if (k in patch) body[k] = patch[k];
  const v = await http('PATCH', `/vendors/${await myVendorId()}`, body);
  return toRestaurant(v);
}

// ======================= 菜單管理 =======================
export async function adminListMenuItems() {
  const cats = groupByCategory(await getItems(await myVendorId()));
  return {
    categories: cats.map((c) => ({ id: c.id, name: loc(c), zh: c.zh, en: c.en })),
    items: cats.flatMap((c) => c.rows.map((r) => ({
      ...toItem(r, c.id), category_name: loc(c),
      edit: { name: r.item_name, description: r.description, category: r.category, option_groups: r.option_groups },
    }))),
  };
}

// data：{ id?, name: {zh,en}, category: {zh,en}, description: {zh,en}, price, prep_minutes, is_available, image_url,
//         option_groups: [{ id, name: {zh,en}, required, max_select, choices: [{ id, label: {zh,en}, price_delta }] }],
//         dietary_tags: ['vegetarian', 'spicy', 'peanut', …] }
export async function adminSaveMenuItem(data) {
  const body = {
    item_name_zh: data.name.zh, item_name_en: data.name.en,
    category_zh: data.category.zh, category_en: data.category.en,
    description_zh: data.description.zh, description_en: data.description.en,
    price: data.price, prep_minutes: data.prep_minutes, is_available: data.is_available,
    image_url: data.image_url || null,
    option_groups: data.option_groups,
  };
  if (data.dietary_tags) body.dietary_tags = data.dietary_tags;
  const row = data.id
    ? await http('PATCH', `/menu-items/${encodeURIComponent(data.id)}`, body)
    : await http('POST', '/menu-items', { ...body, vendor_id: await myVendorId() });
  forgetAllItems();
  return toItem(row, null);
}

// 表格上的「供應中」開關
export async function adminPatchMenuItem(id, patch) {
  const row = await http('PATCH', `/menu-items/${encodeURIComponent(id)}`, { is_available: patch.is_available });
  forgetAllItems();
  return toItem(row, null);
}

export async function adminDeleteMenuItem(id) {
  await http('DELETE', `/menu-items/${encodeURIComponent(id)}`);
  forgetAllItems();
  return { ok: true };
}

// ======================= 營收報表 =======================
// 數字由後端算好（app/reports），這裡只算和前一段差多少。
// 前一段：今日比上週同一天（到現在這個時間為止）；本週（近 7 天）比再前 7 天；本月（近 30 天）比再前 30 天
const pct = (cur, prev) => (prev ? Math.round(((cur - prev) / prev) * 100) : null);
const round1 = (n) => Math.round(n * 10) / 10;
const placed = (p) => p.order_count + p.cancelled_count;
const cancelRate = (p) => (placed(p) ? round1((p.cancelled_count / placed(p)) * 100) : 0);

export async function adminReports(range = 'today') {
  const { current: cur, previous: prev, orders_by_slot, top_items } = await http('GET', `/vendors/me/report?range=${encodeURIComponent(range)}`);
  return {
    summary: {
      order_count: cur.order_count, revenue: cur.revenue, cancel_rate: cancelRate(cur),
      avg_wait_minutes: cur.avg_wait_minutes,
      delta_orders: pct(cur.order_count, prev.order_count), delta_revenue: pct(cur.revenue, prev.revenue),
      delta_wait: cur.avg_wait_minutes != null && prev.avg_wait_minutes != null ? round1(cur.avg_wait_minutes - prev.avg_wait_minutes) : null,
      delta_cancel: placed(prev) && placed(cur) ? round1(cancelRate(cur) - cancelRate(prev)) : null,
    },
    orders_by_slot,
    top_items: top_items.map((i) => ({ name: loc(i.item_name), qty: i.quantity, revenue: i.revenue })),
  };
}

// ======================= 平台管理（admin） =======================
export async function platformOverview() {
  const o = await http('GET', '/admin/overview');
  return {
    stats: {
      restaurant_count: o.vendors.length,
      accepting_count: o.vendors.filter((row) => row.vendor.is_accepting_orders).length,
      orders_today: o.orders_today,
      users: o.customer_count,
    },
    restaurants: o.vendors.map((row) => ({ ...toRestaurant(row.vendor), owner_account: row.staff_accounts.join(', '), today_order_count: row.orders_today })),
  };
}

// 開一家新店：店家資料和登入帳號一起建立。data：{ vendor: {...後端 VendorCreate}, staff: { student_id, email, phone_number, password } }
export async function platformCreateVendor(data) {
  return http('POST', '/admin/vendors', data);
}

// ======================= 照片上傳 =======================
// 先縮到長邊 1280px 的 JPEG，再把檔案送到 POST /api/uploads，回傳 { url: '/uploads/...' }
export async function uploadImage(file) {
  const canvas = await shrinkImage(file, 1280);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
  if (!blob) throw new Error(en() ? 'This photo could not be processed' : '這張照片處理失敗，請換一張');
  return send('POST', '/uploads', { blob });
}

// ======================= 團購（/api/groups） =======================
// 訂單狀態換成團購頁看得懂的幾種
const GROUP_ORDER_STATUS = { confirming: 'confirming', preparing: 'preparing', ready: 'ready', 'picked up': 'picked_up', cancelled: 'cancelled' };
function toGroup(g) {
  return both(() => ({
    code: g.code, status: g.status, created_at: g.created_at,
    restaurant_id: String(g.vendor_id), restaurant_name: loc(g.vendor_name),
    host_name: g.host_name, is_host: g.is_host, joined: g.joined, total: g.total,
    order_id: g.order_id == null ? null : String(g.order_id),
    order_status: g.order_status ? GROUP_ORDER_STATUS[g.order_status] : null,
    members: g.members.map((m) => ({
      user_id: String(m.user_id), name: m.name, is_host: m.is_host, subtotal: m.subtotal, paid_back: m.paid_back,
      is_me: String(m.user_id) === String(session.get()?.user?.id),
      lines: m.lines.map((l) => ({
        menu_item_id: String(l.item_id), name: loc(l.item_name), qty: l.quantity, unit_price: l.unit_price, subtotal: l.subtotal,
        option_ids: l.option_ids, options_label: l.options_label ? loc(l.options_label) : '', note: l.note, available: l.available,
      })),
    })),
  }));
}
const gpath = (code) => `/groups/${encodeURIComponent(code)}`;
export async function groupCreate(restaurant_id, name) {
  return toGroup(await http('POST', '/groups', { vendor_id: Number(restaurant_id), name: name || null }));
}
export async function groupGet(code) { return toGroup(await http('GET', gpath(code))); }
export async function groupsMine() { return (await http('GET', '/groups')).map(toGroup); }
export async function groupJoin(code, name) { return toGroup(await http('POST', `${gpath(code)}/join`, { name: name || null })); }
export async function groupSetItems(code, lines) {
  const items = lines.map((l) => ({ item_id: Number(l.menu_item_id), quantity: l.qty, option_ids: l.option_ids || [], note: String(l.note || '').slice(0, 60) }));
  return toGroup(await http('PUT', `${gpath(code)}/items`, { items }));
}
export async function groupLeave(code) { await http('POST', `${gpath(code)}/leave`); return { ok: true }; }
export async function groupCancel(code) { return toGroup(await http('POST', `${gpath(code)}/cancel`)); }
export async function groupCheckout(code, pickup_time) { return toGroup(await http('POST', `${gpath(code)}/checkout`, { pickup_time })); }
export async function groupPaidBack(code, user_id, paid) {
  return toGroup(await http('PUT', `${gpath(code)}/members/${encodeURIComponent(user_id)}/paid-back`, { paid_back: paid }));
}

// ======================= 熊貓（夥伴，app/pet/） =======================
// 每一個都回傳整頁的資料：{ pet, bag, garden, goal, weeks }（見 js/pet.js）
export const petGet = () => http('GET', '/pet');
export const petAdopt = (name) => http('POST', '/pet', { name });
export const petRename = (name) => http('PATCH', '/pet', { name });
export const petFeed = (food) => http('POST', '/pet/feed', { food });
