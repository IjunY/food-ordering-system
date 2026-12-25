// 學生端共用的畫面小件（店家和平台後台用的在 components.js）。
// 頁面都是純字串；<canvas> 只寫要畫什麼，畫面好了之後由 pixel/paint.js 補圖。
import { t, getLang } from './i18n.js';
import { cart, cartCount, cartTotal } from './store.js';
import { actions } from './router.js';
import { esc, hhmm, money, pickupText } from './components.js';
import { pickupSlots } from './pickup.js';
import { icon } from './pixel/grids.js';
import { PH, PW } from './pixel/panda.js';
import { SH, SW } from './pixel/places.js';
import { SCENES } from './pixel/scenes.js';
import { awningUrl } from './pixel/paint.js';
import { FOODS, feedOf, feedText, givesFood, petHome, petName } from './pet.js';

export { icon };

// ---------- 頁面外框 ----------
// look：背景（預設草地；inside＝攤位裡、floor＝木地板、talk＝AI 點餐）。bottom：固定在下面的東西
export const page = (main, { bottom = '', look = '' } = {}) => `<div class="phone${look ? ` ${look}` : ''}"><main class="main">${main}</main>${bottom ? `<div class="bottom">${bottom}</div>` : ''}</div>`;
export const dock = (inner, cls = '') => `<div class="dock${cls ? ` ${cls}` : ''}" role="region" aria-label="${esc(t('a11y.page_actions'))}">${inner}</div>`;

export const langSwitch = () => `<div class="lang" role="group" aria-label="${esc(t('lang.name'))}">${[['zh', '中'], ['en', 'EN']].map(([lang, text]) => `<button type="button" data-action="set-lang" data-lang="${lang}" aria-pressed="${getLang() === lang}">${text}</button>`).join('')}</div>`;
// back：返回到哪一頁；有返回鍵的頁面預設不放語言切換
export const head = (title, { back = '', lang = !back, sub = '' } = {}) => `<header class="hd">${back ? `<a class="back" href="#${esc(back)}" aria-label="${esc(t('a11y.back'))}">${icon('back')}</a>` : ''}
  <h1 class="pix${[...title].length > 15 ? ' long' : ''}">${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ''}</h1>${lang ? langSwitch() : ''}</header>`;
// 場景（js/pixel/scenes.js）。args 是畫圖要的資料，inner 疊在上面
export function scene(name, { label = '', args = null, inner = '' } = {}) {
  const { h, scale } = SCENES[name];
  return `<div class="scene" style="height:${h * scale}px"><canvas data-scene="${name}"${args ? ` data-args="${esc(JSON.stringify(args))}"` : ''}${label ? ` role="img" aria-label="${esc(label)}"` : ' aria-hidden="true"'}></canvas>${inner}</div>`;
}
// 一般頁面：上面一小條天空和草地
export const plain = (title, opts) => scene('strip', { inner: head(title, opts) });
// 對話框裡的字：\n 換行
export const lines = (text) => esc(text).replace(/\n/g, '<br>');

// 不會動的小圖（pixel/paint.js 的 ART）：[寬, 高, 放大倍數]
const ART = { pot: [24, 32, 3], tree: [40, 50, 3], friend: [14, 17, 3], mine: [PW, PH - 12, 3], mascot: [PW, 34, 3], photo: [42, 42, 2], paws: [40, 8, 3], life: [PW, PH, 1], form: [PW, PH - 4, 2] };
export function art(kind, { pick = '', cls = '' } = {}) {
  const [w, h, k] = ART[kind];
  return `<canvas${cls ? ` class="${cls}"` : ''} data-art="${kind}" data-pick="${esc(pick)}" width="${w}" height="${h}" style="width:${w * k}px;height:${h * k}px" aria-hidden="true"></canvas>`;
}
// 首頁的攤位。r：api 的餐廳
export const stallArt = (r) => `<canvas data-stall="${esc(JSON.stringify({ id: r.id, name: r.name, ahead: r.queue_count, shut: !takesOrders(r) }))}" width="${SW}" height="${SH}" style="width:${SW * 3}px;height:${SH * 3}px" aria-hidden="true"></canvas>`;
// 攤位的遮雨棚：掛在菜單和帳單上面
export const eave = (id, name) => `<div class="eave" style="background-image:url(${awningUrl({ id, name })})"></div>`;
export const empty = (pose, text, button = '') => `<div class="empty">${art('mine', { pick: pose })}<p>${esc(text)}</p>${button}</div>`;

// ---------- 攤位 ----------
export const takesOrders = (r) => r.is_open && r.is_accepting_orders;
// 「前面2單 約14分鐘」；沒在接單就說休息中、暫停接單
export const waitText = (r, w = r) => (takesOrders(r) ? t('wait.line', { q: w.queue_count, n: w.wait_minutes }) : t(r.is_open ? 'restaurant.paused' : 'wait.closed'));
export const waitLong = (r, w = r) => (takesOrders(r) ? t('wait.line_long', { q: w.queue_count, n: w.wait_minutes }) : waitText(r));

// ---------- 照片框 ----------
// 店家上傳的真照片才顯示；內建的示範插圖（img/ 開頭）一律當成還沒有照片
const realPhoto = (url) => (url && !/^\/?img\//.test(url) ? url : '');
export const hasPhoto = (url) => !!realPhoto(url);
export function shot(url, { cls = '', text = '' } = {}) {
  const real = realPhoto(url);
  return `<span class="shot${cls ? ` ${cls}` : ''}${real ? ' has' : ''}">${real ? `<img src="${esc(real)}" alt="" loading="lazy" decoding="async">` : `${icon('photo', 36)}${text ? `<span aria-hidden="true">${esc(text)}</span>` : ''}`}</span>`;
}

// ---------- 控制項 ----------
const dataAttrs = (data) => Object.entries(data).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('');
export const price = (n) => `<span class="num">${money(n)}</span>`;
export function stepper({ qty, name, action, data = {}, min = 0, max = 20 }) {
  // 到底了用 aria-disabled：disabled 的按鈕會丟掉焦點
  const btn = (delta, pic, label, off) => `<button type="button" data-action="${action}"${dataAttrs(data)} data-delta="${delta}" aria-label="${esc(label)}"${off ? ' aria-disabled="true"' : ''}>${icon(pic, 12)}</button>`;
  return `<div class="step" role="group" aria-label="${esc(t('a11y.qty_of', { name, n: qty }))}">${btn(-1, 'minus', t('a11y.decrease_item', { name }), qty <= min)}<output class="num">${qty}</output>${btn(1, 'plus', t('a11y.increase_item', { name }), qty >= max)}</div>`;
}
// 單選、複選。text 是 HTML；id 不能省（重畫後要靠它把焦點放回來）
export const option = ({ type = 'radio', id, name, value, on, text, input = '', data = {}, disabled = false }) => `<label class="opt"><input type="${type}" id="${esc(id)}" name="${esc(name)}" value="${esc(value)}"${input ? ` data-input="${input}"` : ''}${dataAttrs(data)}${on ? ' checked' : ''}${disabled ? ' disabled' : ''}><span>${text}</span></label>`;
export const select = ({ id, label, input, data = {}, options, cls = '' }) => `<label class="pick${cls ? ` ${cls}` : ''}"><span class="visually-hidden">${esc(label)}</span><select id="${esc(id)}" class="num" data-input="${input}"${dataAttrs(data)}>${options}</select>${icon('down', 12)}</label>`;
// 取餐時間，一個選單：盡快，或店家可以預約的時段（r：api 的餐廳）。選好的時段過了也留著，送出時才請他重選
export function whenPick({ id, input, data, r, value }) {
  const slots = r.allow_scheduled_pickup ? pickupSlots(Date.now(), r.pickup_hours || []) : [];
  const times = value && !slots.includes(value) ? [value, ...slots] : slots;
  const soonest = t('cart.soonest', { time: hhmm(new Date(Date.now() + r.wait_minutes * 60000)) });
  return `<div class="group when"><b>${esc(t('cart.pickup_time'))}</b>${select({
    id, label: t('cart.pickup_time'), input, data,
    options: `<option value="">${esc(soonest)}</option>${times.map((s) => `<option value="${esc(s)}"${s === value ? ' selected' : ''}>${esc(pickupText(s))}</option>`).join('')}`,
  })}</div>`;
}
// 文字欄位。after：接在輸入框右邊的按鈕；密碼欄位自動有「顯示」
export function field({ name, label, type = 'text', value = '', placeholder = '', hint = '', attrs = '', after = '' }) {
  const id = `f-${name}`;
  const eye = type === 'password' ? `<button type="button" data-action="show-password" data-for="${id}" aria-pressed="false"><span>${esc(t('auth.show'))}</span><span class="visually-hidden">${esc(label)}</span></button>` : '';
  return `<div class="field"><label for="${id}">${esc(label)}</label>
    <div class="in"><input id="${id}" name="${name}" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}"${hint ? ` aria-describedby="${id}-hint"` : ''} ${attrs}>${eye}${after}</div>
    ${hint ? `<p class="hint" id="${id}-hint">${esc(hint)}</p>` : ''}</div>`;
}
actions['show-password'] = (d, el) => {
  const input = document.getElementById(d.for);
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  el.setAttribute('aria-pressed', String(show));
  el.firstElementChild.textContent = t(show ? 'auth.hide' : 'auth.show');
};
// 哪一欄要改就寫在那一欄下面，游標也移過去（不重畫，打好的字不會不見）
export function fieldError(form, name, text) {
  form.querySelectorAll('[aria-invalid]').forEach(clearError);
  const input = form.querySelector(`[name="${name}"]`);
  const box = input.closest('.in');
  box.classList.add('bad');
  box.insertAdjacentHTML('afterend', `<p class="err" id="${input.id}-err">${esc(text)}</p>`);
  input.setAttribute('aria-invalid', 'true');
  input.dataset.hint = input.getAttribute('aria-describedby') ?? '';
  input.setAttribute('aria-describedby', `${input.id}-err ${input.dataset.hint}`.trim());
  input.focus();
}
function clearError(input) {
  input.removeAttribute('aria-invalid');
  if (input.dataset.hint) input.setAttribute('aria-describedby', input.dataset.hint);
  else input.removeAttribute('aria-describedby');
  input.closest('.in').classList.remove('bad');
  document.getElementById(`${input.id}-err`)?.remove();
}
document.addEventListener('input', (ev) => { if (ev.target.matches?.('.in [aria-invalid]')) clearError(ev.target); });

// 重畫後原本按的東西不見了（例如減到 0 被拿掉）：焦點放回頁面標題，不要掉到頁面外面
export function keepFocus() {
  if (document.getElementById('app').contains(document.activeElement)) return;
  const h = document.querySelector('#app h1');
  if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
}

// ---------- 訂單 ----------
// 訂單狀態 → 走到第幾步：-1 還沒付款、0 等店家確認（到店付款的單也是）、1 製作中、2 可取餐、3 已取餐、4 已取消
const STEP = { paid: 0, accepted: 1, preparing: 1, ready: 2, picked_up: 3, cancelled: 4 };
export const stepOf = (o) => (o.status === 'pending_payment' ? (o.payment_method ? 0 : -1) : STEP[o.status]);
export const stepName = (st) => t(`pass.st.${{ '-1': 'pending_payment', 0: 'paid', 1: 'preparing', 2: 'ready', 3: 'picked_up', 4: 'cancelled' }[st]}`);
export const isActive = (o) => stepOf(o) < 3;
// 進行中的排前面：可以取餐的最先
export const byStep = (a, b) => stepOf(b) - stepOf(a);
export function passCard(o) {
  const st = stepOf(o);
  const line = st === 2 ? t('pass.at', { place: o.restaurant_location })
    : st < 0 ? money(o.total)
    : o.pickup_type === 'scheduled' && o.pickup_time ? t('order.booked_for', { time: pickupText(o.pickup_time) })
    : t('pass.around', { time: hhmm(o.estimated_ready_at) });
  return `<a class="pass s${st}" href="#${st < 0 ? 'pay' : 'order'}-${esc(o.id)}"><span class="code pix">${esc(o.pickup_number)}</span><span class="mid"><b>${esc(o.restaurant_name)}</b><span class="num">${esc(line)}</span></span><span class="chip pix">${esc(stepName(st))}</span></a>`;
}
// 「取餐後，竹竹會得到 2 份飯」。items：[{ food, unit_price, qty }]
export function gift(items, done = false) {
  if (!items.length || !petHome() || !givesFood()) return '';
  const feed = feedOf(items);
  return `<div class="gift"><span class="slot">${icon(FOODS[Object.keys(feed)[0]], 36)}</span><p>${esc(t(done ? 'pet.gift_done' : 'pet.gift', { name: petName(), feed: feedText(feed) }))}</p></div>`;
}

// ---------- 下面的購物車和分頁 ----------
const ready = new Set(); // 可以取餐的訂單：分頁的「訂單」上有紅點
export function noteOrders(list) { ready.clear(); list.forEach(noteOrder); }
export function noteOrder(o) { if (o.status === 'ready') ready.add(o.id); else ready.delete(o.id); }
const TABS = [['home', 'stall', 'nav.home'], ['orders', 'receipt', 'nav.orders_tab'], ['chat', 'chat', 'nav.chat'], ['pet', 'paw', 'nav.pet'], ['profile', 'me', 'nav.profile']];
export const tabs = (on) => `<nav class="bar5" aria-label="${esc(t('nav.main'))}">${TABS.map(([path, pic, key]) => `<a href="#${path}"${path === on ? ' aria-current="page"' : ''}>${icon(pic)}<span>${esc(t(key))}</span>${path === 'orders' && ready.size ? `<i class="dot"></i><span class="visually-hidden">${esc(t('nav.ready'))}</span>` : ''}</a>`).join('')}</nav>`;
export function cartBar() {
  const c = cart.get();
  const n = cartCount(c);
  return n ? `<a class="cartbar" href="#cart">${icon('cart')}<b class="num">${esc(t(n === 1 ? 'cart.bar_one' : 'cart.bar', { n }))}</b>${price(cartTotal(c))}</a>` : '';
}
