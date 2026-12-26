// AI 點餐的付款：有哪些方式、卡片上怎麼選、付這張訂單。原本的付款頁在 pages/customer.js
//
// method 是後端的付款方式（cash_on_pickup、line_pay…）；way 是對話裡的說法：counter（取餐時付）、
// 指名的那一種（line_pay…），或只說了 online（線上付，那就用上次線上付的那種）
import { api } from './api.js';
import { t, problem } from './i18n.js';
import { read, write, remove } from './store.js';
import { esc } from './components.js';
import * as U from './parts.js';

const CASH = 'cash_on_pickup';
let online = []; // 現在開放的線上付款。沒接金流的時候只有 mock（測試用的付款頁）
export async function loadPayMethods() {
  if (!online.length) online = (await api.listPaymentMethods()).map((m) => m.method).filter((m) => m !== CASH);
}
// 說刷卡或 Apple Pay，可能是綠界的，也可能是 Stripe 的
const AT_STRIPE = { credit_card: 'stripe', apple_pay: 'stripe_apple' };
const onlineFor = (way) => [way, AT_STRIPE[way]].find((m) => online.includes(m));
export const canPayOnline = () => online.length > 0;
// 這樣付可不可以。測試用的付款頁代替每一種線上付款
export const offered = (way) => way === 'counter' || (way === 'online' ? canPayOnline() : !!onlineFor(way) || online.includes('mock'));
export const wayOf = (method) => (method === CASH ? 'counter' : method);
export function methodOf(way) {
  if (way === 'counter' || !online.length) return CASH;
  return onlineFor(way) ?? onlineFor(read('pay_online', null)) ?? online[0];
}
export const lastPay = () => read('pay_last', 'counter');
export const unpaid = (o) => o.status === 'pending_payment' && !o.payment_method; // 還沒付，也沒說要取餐時付

// 卡片下面：怎麼付（選好的變深色），和一顆寫著金額的按鈕。key：選的時候要知道是哪一張（r攤位、o訂單）
export function payPart({ key, pay, total, action, data }) {
  const method = methodOf(pay ?? lastPay());
  const way = (m) => U.option({ id: `way-${key}-${m}`, name: `way-${key}`, value: wayOf(m), on: m === method, text: esc(t(m === 'mock' ? 'way.mock' : `pay.method.${m}`)), input: 'chat-way', data: { key } });
  const attrs = Object.entries({ ...data, pay: wayOf(method) }).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('');
  return `${canPayOnline() ? `<fieldset class="group"><legend><b>${esc(t('chat.pay'))}</b></legend><div class="opts">${[...online, CASH].map(way).join('')}</div></fieldset>` : ''}
    <button type="button" class="btn" data-action="${action}"${attrs}><span>${esc(t(method === CASH ? 'pay.place_cash' : 'pay.now'))}</span> ${U.price(total)}</button>`;
}

// 付這張訂單。線上付款會離開這一頁；付完被導回來時要接著做的事（back）記在 pay_back，見 pages/chat.js 的 backFromPayment
export async function payOrder(oid, method, back) {
  write('pay_last', wayOf(method));
  if (method !== CASH) write('pay_online', method);
  const res = await api.pay(oid, method);
  if (res.status !== 'redirect') return;
  write('pay_back', { oid, ...back });
  location.assign(res.url);
  // 站內付款頁（/#card-…）只換 # 後面，網頁不會重新載入：自己重新載入，跟去別的網站付款一樣從頭開始
  if (res.url.startsWith('/#')) location.reload();
  // 等瀏覽器離開這頁，按鈕維持處理中。在付款頁按「上一頁」的話，這頁會從停住的地方接下去
  await new Promise((_, reject) => window.addEventListener('pageshow', (ev) => {
    if (!ev.persisted) return;
    remove('pay_back');
    reject(problem('chat.pay_failed'));
  }));
}
