// 站內付款頁（#card-交易編號）：Stripe 的信用卡，或 Apple Pay（只有它的按鈕，不用填卡號），
// 都不用離開我們的網站。
// 卡號欄位是 Stripe 的 iframe，我們的程式讀不到卡號，只拿到一次性的代號交給後端。
// 有沒有付成功以後端說的為準（app/payments/service.py 的 pay_stripe）
import { api } from '../api.js';
import { t, getLang, problem } from '../i18n.js';
import { actions, onRender, redirect } from '../router.js';
import * as C from '../components.js';
import * as U from '../parts.js';

const { esc, money } = C;

// 版本要和後端的 API_VERSION 一樣（app/payments/stripe.py）。Stripe 規定只能從它的網站載入
const STRIPE_JS = 'https://js.stripe.com/endive/stripe.js';
let loading = null;
function loadStripe() {
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = STRIPE_JS;
    script.onload = () => resolve(window.Stripe);
    script.onerror = () => { loading = null; script.remove(); reject(problem('card.load_failed')); };
    document.head.append(script);
  });
  return loading;
}

let now = null; // 這一頁正在付的：{ no, oid, amount, key, stripe, elements }

export async function cardPage({ no }) {
  const [{ payment, publishable_key }] = await Promise.all([api.cardPayment(no), loadStripe()]);
  const oid = String(payment.order_id);
  if (payment.status !== 'pending') { redirect(`${payment.status === 'paid' ? 'paid' : 'pay'}-${oid}`); return ''; }
  const apple = payment.method === 'stripe_apple';
  now = { no, oid, apple, amount: payment.amount, key: publishable_key };
  return U.page(`${U.plain(t(apple ? 'card.apple_title' : 'card.title'), { back: `pay-${oid}` })}
    <section class="tick"><div class="top"><div><span>${esc(t('pay.amount_due'))}</span><b class="huge pix num">${money(payment.amount)}</b></div></div></section>
    <div class="cardbox${apple ? ' apple' : ''}"><div id="card-box" aria-busy="true"></div><p class="err" id="card-error" role="alert"></p></div>`, {
    bottom: apple ? U.dock(`<p>${esc(t('card.apple_note'))}</p>`)
      : U.dock(`<button type="button" class="btn" id="card-pay" data-action="card-pay" disabled><span>${esc(t('pay.now'))}</span> ${U.price(payment.amount)}</button><p>${esc(t('card.test_note'))}</p>`, 'tall'),
  });
}

const say = (text) => { const el = document.getElementById('card-error'); if (el) el.textContent = text; };
function busy(on) {
  const btn = document.getElementById('card-pay');
  if (!btn) return;
  btn.disabled = on;
  btn.toggleAttribute('aria-busy', on);
  btn.querySelector('span').textContent = t(on ? 'pay.processing' : 'pay.now');
}

// 畫面放上去之後，把 Stripe 的欄位裝進來
onRender(() => {
  const box = document.getElementById('card-box');
  if (!box || box.firstElementChild || !now) return;
  const css = getComputedStyle(document.documentElement);
  const color = (name) => css.getPropertyValue(name).trim();
  // 測試環境會在角落放一顆開發者用的浮標，會蓋住下面的字：關掉
  now.stripe = window.Stripe(now.key, { developerTools: { assistant: { enabled: false } } });
  now.elements = now.stripe.elements({
    mode: 'payment',
    amount: now.amount * 100, // Stripe 的台幣以「分」為單位
    currency: 'twd',
    captureMethod: 'manual',
    allowedPaymentMethodTypes: ['card'], // Apple Pay 也算 card
    locale: getLang() === 'en' ? 'en' : 'zh-TW',
    appearance: {
      theme: 'flat',
      variables: { colorText: color('--ink'), colorPrimary: color('--pond'), colorDanger: color('--bad'), colorBackground: color('--sky-lo'), borderRadius: '0px', fontSizeBase: '16px' },
    },
  });
  const loaded = () => box.removeAttribute('aria-busy');
  if (now.apple) {
    const never = Object.fromEntries(['googlePay', 'link', 'paypal', 'klarna', 'amazonPay'].map((k) => [k, 'never']));
    const button = now.elements.create('expressCheckout', { paymentMethods: { applePay: 'always', ...never }, buttonHeight: 50 });
    button.on('availablepaymentmethodschange', ({ paymentMethods }) => { loaded(); say(paymentMethods?.applePay?.available ? '' : t('card.no_apple')); });
    button.on('loaderror', () => { loaded(); say(t('card.load_failed')); });
    // 顧客用 Face ID 或指紋確認之後。沒付成功要告訴 Apple Pay，它的視窗才不會顯示成功
    button.on('confirm', async (ev) => { if (!await payNow()) ev.paymentFailed({ reason: 'fail' }); });
    button.mount(box);
    return;
  }
  const field = now.elements.create('payment', { layout: 'tabs', wallets: { applePay: 'never', googlePay: 'never', link: 'never' } });
  field.on('ready', () => { loaded(); busy(false); });
  field.on('loaderror', () => { loaded(); say(t('card.load_failed')); });
  field.mount(box);
});

// 付款。付成功（或這筆不能再付）會換頁；回傳有沒有付成功
async function payNow() {
  const { no, oid, stripe, elements } = now;
  say('');
  busy(true);
  try {
    const checked = await elements.submit(); // 檢查欄位
    if (checked.error) { say(checked.error.message ?? ''); return false; }
    const made = await stripe.createConfirmationToken({ elements });
    if (made.error) { say(made.error.message ?? t('pay.failed')); return false; }
    let res = await api.payCard(no, made.confirmationToken.id);
    if (res.result === 'action') {
      // 銀行要求 3D 驗證：Stripe 會開一個視窗，驗證完再請後端接著做
      const asked = await stripe.handleNextAction({ clientSecret: res.client_secret });
      if (asked.error) { say(asked.error.message ?? t('pay.failed')); return false; }
      res = await api.payCard(no);
    }
    if (res.result === 'paid') redirect(`paid-${oid}`);
    else if (res.result === 'closed') redirect(`pay-${oid}`);
    else say(t(res.result === 'declined' ? 'card.declined' : 'pay.failed'));
    return res.result === 'paid';
  } catch (err) { // 例如連不上伺服器
    console.error(err);
    say(err.message || t('pay.failed'));
    return false;
  } finally {
    busy(false);
  }
}
actions['card-pay'] = payNow;
