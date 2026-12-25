// 顧客端畫面 C01–C11＋註冊頁（紫色取餐券版）
import { api, USE_MOCK } from '../api.js';
import { t, setLang } from '../i18n.js';
import { session, cart, cartCount, cartTotal, homeOf, groupMode } from '../store.js';
import { actions, forms, inputs, navigate, rerender, refresh, poll, toast, announce, openModal, closeModal } from '../router.js';
import { icon } from '../icons.js';
import * as C from '../components.js';
import { maybeStartTour } from '../tour.js';
import { pickupSlots, slotAllowed, hoursText } from '../pickup.js';
import * as D from '../diet.js';
import { addToGroup, groupBanner, groupsSection } from './group.js';

const { esc, money, unit, hhmm } = C;
const phone = (inner) => `<div class="phone">${inner}</div>`;

// 定時更新用：使用者正在打字時不重畫（重畫會打斷中文輸入法選字）
const idleRerender = () => {
  const a = document.activeElement;
  if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')) return;
  refresh();
};

// 訂單狀態剛變的那一次重畫，券上的狀態要「跳」一下
const ACTIVE = ['pending_payment', 'paid', 'accepted', 'preparing', 'ready'];
const lastStatus = {};
function changed(o) {
  const was = lastStatus[o.id];
  lastStatus[o.id] = o.status;
  return !!was && was !== o.status;
}
const passHref = (o) => (o.status === 'pending_payment' && !o.payment_method ? `pay-${o.id}` : `order-${o.id}`);
// 狀態變了：除了券上「跳」一下，也讓螢幕報讀唸出來（看不到畫面的人才知道）
const announceStatus = (o) => announce(t('a11y.order_now', { no: o.pickup_number, name: o.restaurant_name, status: t('pass.st.' + o.status) }));
const miniPass = (o) => {
  const snapping = changed(o);
  if (snapping) announceStatus(o);
  return C.Pass(o, { href: passHref(o), snapping });
};

// 共用動作
actions.back = (d) => navigate(d.to || 'home');
actions.go = (d) => navigate(d.to);
actions['set-lang'] = (d) => { setLang(d.lang); rerender(); };
actions.logout = () => { session.clear(); cart.clear(); C.navState.activeOrders = 0; navigate('login'); };
actions['toggle-password'] = (d, el) => {
  const input = document.getElementById(d.for);
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  el.setAttribute('aria-pressed', String(show));
  el.setAttribute('aria-label', t(show ? 'auth.pw_hide' : 'auth.pw_show'));
  el.innerHTML = icon(show ? 'eyeOff' : 'eye');
};

// ======================= C01 登入 =======================
// 標題裡的「NTHU」用黃色，呼應取餐號的字首
const brand = () => esc(t('app.name')).replace(/^NTHU/, '<span class="pfx">NTHU</span>');

export async function loginPage() {
  forgotSent = false;
  return phone(`<div class="auth">
    <section class="ahero"><div class="bar"><span></span>${C.LangSwitch()}</div>
      <h1>${brand()}</h1><p>${esc(t('login.lead'))}</p></section>
    <form class="acard" data-form="login" novalidate>
      <h2>${esc(t('login.title'))}</h2>
      ${C.TextField({ label: t('login.account'), name: 'student_id', num: true, extra: 'autocomplete="username" inputmode="text" autocapitalize="off" spellcheck="false"' })}
      ${C.TextField({ label: t('login.password'), name: 'password', type: 'password', reveal: true, extra: 'autocomplete="current-password"' })}
      ${C.Cta({ label: t('login.submit'), type: 'submit' })}
      <p class="alink"><a href="#forgot">${esc(t('login.forgot'))}</a></p>
      <p class="alink">${esc(t('login.no_account'))} <a href="#register">${esc(t('login.to_register'))}</a></p>
    </form>
  </div>`);
}
forms.login = async (fd, form) => {
  const id = String(fd.get('student_id') || '').trim();
  if (!id) { toast(t('login.need_id')); form.querySelector('[name=student_id]')?.focus(); return; }
  const res = await api.login(id, fd.get('password'));
  session.set({ access_token: res.access_token, user: res.user });
  // 管理員建立的帳號：先選自己的帳號、換密碼（設定完才開始使用教學）
  if (res.user.must_change_password || res.user.must_choose_username) { navigate('password'); return; }
  await maybeStartTour(res.user); // 這個帳號第一次登入：開始使用教學
  navigate(homeOf(res.user.role));
};

// ======================= 註冊 =======================
export async function registerPage() {
  const rule = `<ul class="checks" id="pw-rules"><li>${icon('dot')}${esc(t('register.pw_rule'))}</li></ul>`;
  return phone(`<div class="auth">
    <section class="ahero"><div class="bar"><a class="back" href="#login" aria-label="${esc(t('a11y.back'))}">${icon('back')}</a>${C.LangSwitch()}</div>
      <h1>${esc(t('register.title'))}</h1><p>${esc(t('register.lead'))}</p></section>
    <form class="acard" data-form="register" novalidate>
      ${C.TextField({ label: t('login.student_id'), name: 'student_id', num: true, extra: 'autocomplete="username" autocapitalize="off" spellcheck="false" maxlength="20"' })}
      ${C.TextField({ label: t('register.email'), name: 'email', type: 'email', extra: 'autocomplete="email"' })}
      <div class="field"><label for="f-email_code">${esc(t('register.code'))}</label>
        <div class="coderow">
          <div class="input"><input type="text" class="num" id="f-email_code" name="email_code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" aria-describedby="code-hint"></div>
          ${codeButton()}
        </div>
        <p class="hint" id="code-hint">${esc(t(codeState.sentTo ? 'register.code_sent' : 'register.code_hint', { email: codeState.sentTo }))}</p>
      </div>
      ${C.TextField({ label: t('register.phone'), name: 'phone_number', type: 'tel', num: true, extra: 'autocomplete="tel" inputmode="tel"' })}
      ${C.TextField({ label: t('login.password'), name: 'password', type: 'password', reveal: true, input: 'password-rule', extra: 'autocomplete="new-password" minlength="8" aria-describedby="pw-rules"', hint: rule })}
      ${C.Cta({ label: t('register.submit'), type: 'submit' })}
      <p class="alink">${esc(t('register.have_account'))} <a href="#login">${esc(t('register.to_login'))}</a></p>
    </form>
  </div>`);
}
// Email 驗證碼：按「寄驗證碼」後 60 秒內不能再按（後端也是一分鐘一封）
const CODE_COOLDOWN = 60;
const codeState = { sentTo: '', until: 0, timer: null };
const codeWait = () => Math.max(0, Math.ceil((codeState.until - Date.now()) / 1000));
function codeButton() {
  const wait = codeWait();
  const label = wait ? t('register.code_wait', { n: wait }) : t(codeState.sentTo ? 'register.code_resend' : 'register.code_send');
  return `<button type="button" class="btn btn--sm" id="code-btn" data-action="send-code"${wait ? ' disabled' : ''}>${esc(label)}</button>`;
}
// 倒數只改按鈕，不重畫整頁（不然打到一半的欄位會清掉）
function tickCodeButton() {
  clearInterval(codeState.timer);
  codeState.timer = setInterval(() => {
    const btn = document.getElementById('code-btn');
    if (btn) btn.outerHTML = codeButton();
    if (!codeWait()) clearInterval(codeState.timer);
  }, 1000);
}
// 後端的錯誤訊息（英文）→ 翻譯好的說明
const SIGNUP_ERRORS = [
  [/email is already registered/i, 'register.err.email_taken'],
  [/student ID is already registered|student ID or email/i, 'register.err.id_taken'],
  [/code was just sent/i, 'register.err.wait'],
  [/code is incorrect/i, 'register.err.code_wrong'],
  [/code has expired|was not sent/i, 'register.err.code_expired'],
];
const signupError = (err) => {
  const hit = SIGNUP_ERRORS.find(([re]) => re.test(err.message || ''));
  return hit ? t(hit[1]) : err.message || String(err);
};
actions['send-code'] = async (_, el) => {
  const input = document.querySelector('[name=email]');
  const email = String(input?.value || '').trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast(t('register.need_email')); input?.focus(); return; }
  el.disabled = true;
  try {
    const res = await api.sendSignupCode(email);
    codeState.sentTo = email;
    codeState.until = Date.now() + CODE_COOLDOWN * 1000;
    const hint = document.getElementById('code-hint');
    if (hint) hint.textContent = t('register.code_sent', { email });
    // 假資料模式不會寄信：直接把驗證碼告訴使用者
    toast(res?.demo_code ? t('register.code_demo', { code: res.demo_code }) : t('register.code_toast', { email }));
    document.querySelector('[name=email_code]')?.focus();
  } catch (err) {
    if (err.status === 429) codeState.until = Date.now() + CODE_COOLDOWN * 1000;
    toast(signupError(err));
  } finally {
    const btn = document.getElementById('code-btn');
    if (btn) btn.outerHTML = codeButton();
    if (codeWait()) tickCodeButton();
  }
};

// 邊打邊檢查密碼長度，不重畫（焦點留在欄位裡）
inputs['password-rule'] = (el) => {
  const li = document.querySelector('#pw-rules li');
  if (!li) return;
  const ok = el.value.length >= 8;
  if (li.classList.contains('ok') === ok) return;
  li.classList.toggle('ok', ok);
  li.querySelector('svg').outerHTML = icon(ok ? 'check' : 'dot');
};
forms.register = async (fd, form) => {
  const data = Object.fromEntries(['student_id', 'email', 'email_code', 'phone_number'].map((k) => [k, String(fd.get(k) || '').trim()]));
  data.password = String(fd.get('password') || '');
  const empty = Object.keys(data).find((k) => !data[k]);
  if (empty === 'email_code') { toast(t(codeState.sentTo ? 'register.need_code' : 'register.send_first')); form.querySelector('[name=email_code]')?.focus(); return; }
  if (empty) { toast(t('register.need_all')); form.querySelector(`[name=${empty}]`)?.focus(); return; }
  if (!/^[0-9]{6}$/.test(data.email_code)) { toast(t('register.code_format')); form.querySelector('[name=email_code]')?.focus(); return; }
  if (data.password.length < 8) { toast(t('register.short_password')); form.querySelector('[name=password]')?.focus(); return; }
  let res;
  try { res = await api.register(data); } catch (err) { toast(signupError(err)); return; }
  Object.assign(codeState, { sentTo: '', until: 0 });
  session.set({ access_token: res.access_token, user: res.user });
  await maybeStartTour(res.user);
  navigate(homeOf(res.user.role));
};

// ======================= 設定新密碼 =======================
// 管理員建立的店家帳號第一次登入時一定會到這裡（main.js 的 guard）：選自己的登入帳號（之後不能改）和密碼。
// 其他時候是一般的「修改密碼」（個人頁、店家後台上方的連結）。換完密碼，舊的登入就失效
const pwRule = () => `<ul class="checks" id="pw-rules"><li>${icon('dot')}${esc(t('register.pw_rule'))}</li></ul>`;
export async function passwordPage() {
  const u = session.get()?.user;
  const pickId = !!u?.must_choose_username;
  const forced = pickId || !!u?.must_change_password;
  const lead = pickId ? 'setup.lead' : forced ? 'password.lead_forced' : 'password.lead';
  return phone(`<div class="auth">
    <section class="ahero"><div class="bar">${forced ? '<span></span>' : `<a class="back" href="#${homeOf(u?.role)}" aria-label="${esc(t('a11y.back'))}">${icon('back')}</a>`}${C.LangSwitch()}</div>
      <h1>${esc(t(pickId ? 'setup.title' : 'password.title'))}</h1><p>${esc(t(lead))}</p></section>
    <form class="acard" data-form="password" novalidate>
      <div class="form-err" aria-live="assertive"></div>
      ${pickId ? C.TextField({ label: t('setup.username'), name: 'new_student_id', extra: 'autocomplete="username" autocapitalize="off" spellcheck="false" maxlength="20" aria-describedby="id-rule"', hint: `<p class="hint" id="id-rule">${esc(t('setup.username_rule'))}</p>` }) : ''}
      ${C.TextField({ label: t(pickId ? 'setup.current' : 'password.current'), name: 'current_password', type: 'password', reveal: true, extra: 'autocomplete="current-password"' })}
      ${C.TextField({ label: t('password.new'), name: 'new_password', type: 'password', reveal: true, input: 'password-rule', extra: 'autocomplete="new-password" minlength="8" aria-describedby="pw-rules"', hint: pwRule() })}
      ${C.TextField({ label: t('password.confirm'), name: 'confirm_password', type: 'password', reveal: true, extra: 'autocomplete="new-password" minlength="8"' })}
      ${USE_MOCK ? `<p class="hint">${esc(t('password.mock'))}</p>` : ''}
      ${C.Cta({ label: t('password.submit'), type: 'submit' })}
      ${forced ? `<p class="alink"><button type="button" class="textlink" data-action="logout">${esc(t('profile.logout'))}</button></p>` : ''}
    </form>
  </div>`);
}
// 錯誤顯示在表單最上面（不重畫，打好的字不會被清掉），游標移到要改的那一欄
function formError(form, text, field) {
  form.querySelector('.form-err').innerHTML = C.Note({ text, kind: 'err' });
  form.querySelector(`[name=${field}]`)?.focus();
}
// 新密碼的兩欄：長度、兩次一樣。不對就顯示錯誤並回傳 null
function readNewPassword(fd, form) {
  const next = String(fd.get('new_password') || '');
  if (next.length < 8) { formError(form, t('register.short_password'), 'new_password'); return null; }
  if (next !== fd.get('confirm_password')) { formError(form, t('password.mismatch'), 'confirm_password'); return null; }
  return next;
}
// 後端拒絕的原因（real/api.js 標上的 code）→ 翻譯好的訊息、要改的欄位
const PASSWORD_ERRORS = {
  wrong_current: ['password.wrong_current', 'current_password'],
  same: ['password.same', 'new_password'],
  id_taken: ['password.id_taken', 'new_student_id'],
};
forms.password = async (fd, form) => {
  const newId = fd.has('new_student_id') ? String(fd.get('new_student_id') || '').trim() : null;
  if (newId !== null && !/^[A-Za-z0-9]{4,20}$/.test(newId)) return formError(form, t('setup.need_username'), 'new_student_id');
  const current = String(fd.get('current_password') || '');
  if (!current) return formError(form, t('password.need_current'), 'current_password');
  const next = readNewPassword(fd, form);
  if (next === null) return;
  if (next === current) return formError(form, t('password.same'), 'new_password');
  let res;
  try {
    res = await api.changePassword(current, next, newId);
  } catch (err) {
    const [key, field] = PASSWORD_ERRORS[err.code] ?? [];
    return formError(form, key ? t(key) : err.message || String(err), field ?? 'current_password');
  }
  session.set({ access_token: res.access_token, user: res.user });
  toast(newId ? t('setup.done', { id: res.user.student_id }) : t('password.done'));
  await maybeStartTour(res.user);
  navigate(homeOf(res.user.role));
};

// ======================= 忘記密碼 =======================
// 輸入登入帳號或 email → 後端把一次性的重設連結寄到帳號的 email。
// 不管帳號存不存在，畫面都一樣（不透露哪些帳號存在）
let forgotSent = false;
export async function forgotPage() {
  const head = `<section class="ahero"><div class="bar"><a class="back" href="#login" aria-label="${esc(t('a11y.back'))}">${icon('back')}</a>${C.LangSwitch()}</div>
      <h1>${esc(t('forgot.title'))}</h1><p>${esc(t(forgotSent ? 'forgot.sent_lead' : 'forgot.lead'))}</p></section>`;
  const back = `<p class="alink"><a href="#login">${esc(t('forgot.back'))}</a></p>`;
  // 假資料模式沒有寄信的後端
  if (!api.forgotPassword) return phone(`<div class="auth">${head}<div class="acard">${C.Note({ text: t('forgot.mock') })}${back}</div></div>`);
  if (forgotSent) {
    return phone(`<div class="auth">${head}<div class="acard">
      ${C.Note({ text: t('forgot.sent_note'), kind: 'ok', ic: 'check' })}
      ${back}
      <p class="alink">${esc(t('forgot.no_email'))} <button type="button" class="textlink" data-action="forgot-again">${esc(t('forgot.again'))}</button></p>
    </div></div>`);
  }
  return phone(`<div class="auth">${head}
    <form class="acard" data-form="forgot" novalidate>
      ${C.TextField({ label: t('forgot.account'), name: 'account', extra: 'autocomplete="username" autocapitalize="off" spellcheck="false" maxlength="255"' })}
      ${C.Cta({ label: t('forgot.submit'), type: 'submit' })}
      ${back}
    </form>
  </div>`);
}
forms.forgot = async (fd, form) => {
  const account = String(fd.get('account') || '').trim();
  if (!account) { toast(t('forgot.need')); form.querySelector('[name=account]')?.focus(); return; }
  await api.forgotPassword(account);
  forgotSent = true;
  rerender();
};
actions['forgot-again'] = () => { forgotSent = false; rerender(); };

// ======================= 從信裡的連結設定新密碼 =======================
// #reset-<token>：連結只能用一次、30 分鐘內有效；設定好就直接登入
export async function resetPage({ token }) {
  return phone(`<div class="auth">
    <section class="ahero"><div class="bar"><a class="back" href="#login" aria-label="${esc(t('a11y.back'))}">${icon('back')}</a>${C.LangSwitch()}</div>
      <h1>${esc(t('reset.title'))}</h1><p>${esc(t('reset.lead'))}</p></section>
    <form class="acard" data-form="reset" novalidate>
      <div class="form-err" aria-live="assertive"></div>
      <input type="hidden" name="token" value="${esc(token)}">
      ${C.TextField({ label: t('password.new'), name: 'new_password', type: 'password', reveal: true, input: 'password-rule', extra: 'autocomplete="new-password" minlength="8" aria-describedby="pw-rules"', hint: pwRule() })}
      ${C.TextField({ label: t('password.confirm'), name: 'confirm_password', type: 'password', reveal: true, extra: 'autocomplete="new-password" minlength="8"' })}
      ${C.Cta({ label: t('reset.submit'), type: 'submit' })}
      <p class="alink"><a href="#forgot">${esc(t('reset.new_link'))}</a></p>
    </form>
  </div>`);
}
forms.reset = async (fd, form) => {
  const next = readNewPassword(fd, form);
  if (next === null) return;
  let res;
  try {
    res = await api.resetPassword(String(fd.get('token')), next);
  } catch (err) {
    // 用過、過期或打錯的連結
    return formError(form, err.code === 'link_invalid' ? t('reset.invalid') : err.message || String(err), 'new_password');
  }
  // 這台裝置上原本登入的若是別人，購物車是他的
  if (session.get()?.user?.id !== res.user.id) cart.clear();
  session.set({ access_token: res.access_token, user: res.user });
  toast(t('password.done'));
  if (res.user.must_change_password || res.user.must_choose_username) { navigate('password'); return; }
  await maybeStartTour(res.user);
  navigate(homeOf(res.user.role));
};

// ======================= C02 首頁：取餐券＋攤位 =======================
const home = { location: 'all', sort: 'wait', q: '', list: [] };
const LOCATIONS = [['all', 'home.loc_all'], ['shuimu', 'home.loc_shuimu'], ['snack', 'home.loc_snack'], ['fengyun', 'home.loc_fengyun']];

// 搜尋：店名或品項名稱含有關鍵字就列出（中英文都比對，不分大小寫、全半形）。
// 回傳 null＝不符合；否則是符合的品項（只符合店名時是空陣列）
const norm = (s) => String(s ?? '').normalize('NFKC').toLowerCase();
function matchStall(r, q) {
  if (!q) return [];
  const has = (keys) => keys.some((k) => norm(k).includes(q));
  const s = r.search || { names: [r.name], dishes: [] };
  const dishes = s.dishes.filter((d) => has(d.keys));
  return dishes.length || has(s.names) ? dishes : null;
}

function restaurantListHtml() {
  const q = norm(home.q.trim());
  const c = cart.get();
  const rows = home.list
    .filter((r) => home.location === 'all' || r.area === home.location)
    .map((r) => [r, matchStall(r, q)])
    .filter(([, hits]) => hits);
  return rows.length
    ? rows.map(([r, hits]) => C.StallCard(r, cartCount(c.stores.find((x) => x.restaurant_id === r.id)), hits)).join('')
    : `<li class="empty">${esc(t('home.empty'))}</li>`;
}

export async function homePage() {
  const [list, orders] = await Promise.all([api.listRestaurants({ location: 'all', sort: home.sort }), api.listMyOrders().catch(() => [])]);
  home.list = list;
  const active = orders.filter((o) => ACTIVE.includes(o.status));
  C.navState.activeOrders = active.length;
  poll(idleRerender, active.length ? 10000 : 30000);
  const areas = LOCATIONS.map(([k, key]) => ({
    name: t(key), selected: home.location === k, action: 'home-location', data: { loc: k },
    count: k === 'all' ? list.length : list.filter((r) => r.area === k).length,
  }));
  return phone(`${C.TopBar({ title: t('nav.home') })}
    <main class="main">
      ${active.length ? `<div class="sec"><h2>${esc(t('home.passes'))}</h2></div><div class="stack">${active.map(miniPass).join('')}</div>` : ''}
      <div class="sec"><h2>${esc(t('home.all'))}</h2>${C.SampleTag()}</div>
      <div class="tools">
        <label class="input input--sm search">${icon('search')}<span class="visually-hidden">${esc(t('home.search_ph'))}</span>
          <input id="home-q" type="search" data-input="home-search" value="${esc(home.q)}" placeholder="${esc(t('home.search_ph'))}" autocomplete="off"></label>
        <button type="button" class="lnk" data-action="home-sort">${esc(t(home.sort === 'wait' ? 'home.sort_wait' : 'home.sort_name'))}</button>
      </div>
      ${C.Tabs(areas, { area: true, label: t('home.all') })}
      <ul class="sgrid" id="restaurant-list">${restaurantListHtml()}</ul>
    </main>
    ${C.BottomNav({ active: 'home' })}`);
}
actions['home-location'] = (d) => { home.location = d.loc; rerender(); };
actions['home-sort'] = () => { home.sort = home.sort === 'wait' ? 'name' : 'wait'; rerender(); };
let searchTimer;
inputs['home-search'] = (el) => {
  home.q = el.value;
  document.getElementById('restaurant-list').innerHTML = restaurantListHtml();
  // 打完字停一下再唸結果，不要每個字都唸
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    const n = document.querySelectorAll('#restaurant-list .scard').length;
    announce(n ? t('a11y.search_found', { n }) : t('home.empty'));
  }, 700);
};

// ======================= C03 攤位頁：菜單 =======================
const selectedCategory = {};
const waitText = (w) => `${t('wait.minutes', { n: w.wait_minutes })} · ${t('home.ahead', { n: w.queue_count })}`;

export async function restaurantPage({ rid }) {
  const [r, menu, wait] = await Promise.all([api.getRestaurant(rid), api.getMenu(rid), api.getWaitEstimate(rid)]);
  const canOrder = r.is_open && r.is_accepting_orders;
  const cat = selectedCategory[rid] ?? menu.categories[0]?.id;
  const all = menu.categories.find((c) => c.id === cat)?.items ?? [];
  // 飲食篩選：這家有任何品項標了飲食標示才出現；篩選條件存在這台裝置上
  const tagged = menu.categories.some((c) => c.items.some((i) => D.tagsOf(i).length));
  const f = D.getFilter();
  const filtering = tagged && D.filterOn(f);
  const items = filtering ? all.filter((i) => D.matches(i, f)) : all;
  // 購物車裡這家的品項（別家的不影響這頁）
  const mine = cart.store(rid)?.items ?? [];
  const inCart = (id) => mine.filter((i) => i.menu_item_id === id).reduce((s, i) => s + i.qty, 0);
  // 正在幫團購點這家：卡片不直接加購物車（點進品項頁加到團購），底下的按鈕回團購
  const gm = groupMode.at(rid);
  const quickQty = (i) => (gm ? null : mine.find(isDefaultLine(i))?.qty ?? 0);
  menuCache[rid] = { r, items: menu.categories.flatMap((x) => x.items) };
  const closedText = r.is_open ? t('restaurant.paused') : t('restaurant.closed_now', { hours: r.opening_hours_label });
  if (canOrder) {
    poll(async () => {
      const el = document.getElementById('wait-slot');
      if (el) el.textContent = waitText(await api.getWaitEstimate(rid));
    }, 30000);
  }
  return phone(`${C.TopBar({ title: r.name, back: 'home' })}
    <main class="main" style="--sc:${C.tint(r.id)}">
      <section class="hero${canOrder ? '' : ' closed'}">
        ${C.Photo({ url: r.cover_image_url, alt: r.name, kind: 'cover' })}
        <div class="hcard">
          <h2>${esc(r.name)}</h2>
          ${r.description ? `<p class="desc">${esc(r.description)}</p>` : ''}
          <div class="chips">
            <span>${esc(r.location_detail)}</span><span>${esc(r.opening_hours_label)}</span>
            <span><b class="${canOrder ? 'on' : 'off'}">${esc(canOrder ? t('home.open') : r.is_open ? t('restaurant.paused') : t('wait.closed'))}</b></span>
            ${canOrder ? `<span id="wait-slot">${esc(waitText(wait))}</span>` : ''}
          </div>
          ${C.SampleTag()}
        </div>
      </section>
      ${canOrder ? '' : C.Note({ text: closedText })}
      ${gm ? groupBanner(gm) : canOrder && session.get()?.user?.role === 'customer' ? groupStart(rid) : ''}
      ${tagged ? dietBar(f, filtering ? { shown: items.length, total: all.length } : null) : ''}
      ${C.Tabs(menu.categories.map((x) => ({ name: x.name, selected: x.id === cat, action: 'menu-category', data: { rid, cat: x.id } })), { sticky: true, label: t('a11y.menu_categories') })}
      <h2 class="visually-hidden">${esc(menu.categories.find((c) => c.id === cat)?.name ?? '')}</h2>
      <ul class="igrid">${items.map((i) => C.ItemCard(i, rid, { inCart: inCart(i.id), canOrder, quickQty: quickQty(i) })).join('') || `<li class="empty">${esc(t(all.length ? 'diet.f.none' : 'menu.empty'))}</li>`}</ul>
    </main>
    ${gm ? `<div class="dock" role="region" aria-label="${esc(t('a11y.page_actions'))}">${C.Cta({ label: t('group.back_to_group'), href: `group-${gm.code}` })}</div>`
      : mine.length ? `<div class="dock" role="region" aria-label="${esc(t('a11y.page_actions'))}">${C.Cta({ label: `${t('menu.checkout')} · ${t('cart.count', { n: cartCount({ items: mine }) })}`, figure: money(cartTotal({ items: mine })), href: 'cart' })}</div>` : ''}`);
}
// 「跟朋友一起點」：開一個團購，代碼傳給朋友
const groupStart = (rid) => `<div class="gstart"><span>${esc(t('group.start_hint'))}</span>${C.Button({ label: t('group.start'), size: 'sm', action: 'group-start', data: { rid } })}</div>`;
// 菜單上方的飲食篩選列：按鈕打開篩選對話框；有篩選時顯示條件和「清除」
function dietBar(f, count) {
  const on = D.filterOn(f);
  return `<div class="dbar" role="group" aria-label="${esc(t('diet.f.title'))}">
    <button type="button" class="btn btn--sm${on ? ' btn--on' : ''}" data-action="diet-open" aria-haspopup="dialog">${esc(t('diet.f.button'))}</button>
    <span class="dsum">${esc(on ? D.filterText(f) : t('diet.f.off'))}${count ? `<span class="num"> · ${esc(t('diet.f.count', { n: count.shown, total: count.total }))}</span>` : ''}</span>
    ${on ? `<button type="button" class="lnk" data-action="diet-clear">${esc(t('diet.f.clear'))}</button>` : ''}
    ${on && f.avoid.length ? `<p class="hint dnote">${esc(t('diet.f.unmarked'))}</p>` : ''}
  </div>`;
}
const radio = (name, value, cur, label) => `<label class="dopt"><input type="radio" name="${name}" value="${esc(value)}"${cur === value ? ' checked' : ''}><span>${esc(label)}</span></label>`;
const check = (name, value, on, label) => `<label class="dopt"><input type="checkbox" name="${name}" value="${esc(value)}"${on ? ' checked' : ''}><span>${esc(label)}</span></label>`;
actions['diet-open'] = () => {
  const f = D.getFilter();
  openModal(`<form class="dialog" data-form="diet-filter" role="dialog" aria-modal="true" aria-labelledby="diet-title">
    <div class="dialog__head"><h2 id="diet-title">${esc(t('diet.f.title'))}</h2><button type="button" class="icon-btn" data-action="modal-close" aria-label="${esc(t('common.close'))}">${icon('x')}</button></div>
    <fieldset class="dset"><legend>${esc(t('diet.f.veg'))}</legend>
      ${radio('veg', '', f.veg, t('diet.f.veg_any'))}${radio('veg', 'vegetarian', f.veg, t('diet.f.veg_vegetarian'))}${radio('veg', 'vegan', f.veg, t('diet.f.veg_vegan'))}
    </fieldset>
    <fieldset class="dset"><legend>${esc(t('diet.f.spicy'))}</legend>${check('no_spicy', '1', f.no_spicy, t('diet.f.no_spicy'))}</fieldset>
    <fieldset class="dset"><legend>${esc(t('diet.f.avoid'))}</legend>
      <div class="dgrid">${D.ALLERGENS.map((x) => check('avoid', x, f.avoid.includes(x), t('diet.name.' + x))).join('')}</div>
    </fieldset>
    <p class="hint">${esc(t('diet.f.disclaimer'))}</p>
    <div class="dialog__foot"><span class="grow"></span>
      ${C.Button({ label: t('common.cancel'), style: 'text', size: 'sm', action: 'modal-close' })}
      ${C.Button({ label: t('diet.f.apply'), style: 'primary', size: 'sm', type: 'submit' })}
    </div>
  </form>`);
};
forms['diet-filter'] = async (fd) => {
  D.setFilter({ veg: String(fd.get('veg') || ''), no_spicy: fd.get('no_spicy') === '1', avoid: D.ALLERGENS.filter((x) => fd.getAll('avoid').includes(x)) });
  closeModal();
  await afterDietChange();
};
actions['diet-clear'] = async () => {
  D.setFilter({ veg: '', no_spicy: false, avoid: [] });
  await afterDietChange();
};
// 重畫後唸出結果：「篩選後這個分類有 3 項」
async function afterDietChange() {
  await rerender();
  if (!document.getElementById('app').contains(document.activeElement)) document.querySelector('[data-action="diet-open"]')?.focus({ preventScroll: true });
  const n = document.querySelectorAll('.igrid .iwrap').length;
  announce(D.filterOn(D.getFilter()) ? t('diet.f.result', { n }) : t('diet.f.cleared', { n }));
}
actions['menu-category'] = async (d, el) => {
  selectedCategory[d.rid] = d.cat;
  await rerender();
  const n = document.querySelectorAll('.igrid .iwrap').length;
  announce(t('a11y.category_items', { name: el.textContent.trim(), n }));
};

// 菜單卡片上直接加減：用預設規格（每個必選群組的第一個選項，跟品項頁一打開的預設一樣；選填的都不選），
// 加減的是購物車裡「預設規格、沒備註」的那一行。要換規格或寫備註就點卡片進品項頁，那會是另外一行
const menuCache = {}; // rid → { r, items }：攤位頁載入時記下，加減時不用再打 API
const defaultChoices = (item) => item.option_groups.filter((g) => g.required && g.choices.length)
  .map((g) => ({ id: `${g.id}:${g.choices[0].id}`, label: g.choices[0].label, price_delta: g.choices[0].price_delta }));
const sameIds = (a, b) => [...a].sort().join() === [...b].sort().join();
const isDefaultLine = (item) => (l) => l.menu_item_id === item.id && !l.note && sameIds(l.option_ids || [], defaultChoices(item).map((x) => x.id));
const newLineId = () => Math.random().toString(36).slice(2, 10);
actions['quick-add'] = async (d) => {
  const cached = menuCache[d.rid];
  const { r, item } = cached ? { r: cached.r, item: cached.items.find((i) => i.id === d.iid) } : await loadItem(d.rid, d.iid);
  if (!item) return;
  const delta = Number(d.delta);
  const items = [...(cart.store(r.id)?.items ?? [])];
  let line = items.find(isDefaultLine(item));
  if (!line) {
    if (delta < 0) return;
    if (!(r.is_open && r.is_accepting_orders) || item.is_sold_out || item.is_available === false) return;
    const chosen = defaultChoices(item);
    line = {
      line_id: newLineId(), menu_item_id: item.id, name: item.name,
      option_ids: chosen.map((x) => x.id), options_label: C.optionsText(chosen.map((x) => x.label)),
      unit_price: item.price + chosen.reduce((s, x) => s + x.price_delta, 0), qty: 0, note: '',
    };
    items.push(line);
  }
  line.qty = Math.max(0, Math.min(20, line.qty + delta));
  cart.setStore(r.id, r.name, items.filter((i) => i.qty > 0), { front: delta > 0 });
  await rerender();
  // 加減鈕換成別的按鈕（0 份時是「＋」）：焦點留在這個品項上
  if (!document.getElementById('app').contains(document.activeElement)) {
    document.querySelector(`.qadd [data-action="quick-add"][data-iid="${esc(d.iid)}"][data-delta="1"]`)?.focus({ preventScroll: true });
  }
  announce(cartSaid(item.name, line.qty));
};
// 「炭烤雞腿飯 2 份，購物車共 3 份」／「已移除炭烤雞腿飯，購物車共 1 份」
const cartSaid = (name, qty) => {
  const total = cartCount(cart.get());
  return qty > 0 ? t('a11y.cart_line', { name, qty, n: total }) : t('a11y.cart_removed', { name, n: total });
};

// ======================= C04 品項 =======================
const itemDraft = {}; // `${rid}/${iid}` → { sel: { groupId: [choiceId] }, qty, note }
const NOTE_MAX = 60;

async function loadItem(rid, iid) {
  const [r, menu] = await Promise.all([api.getRestaurant(rid), api.getMenu(rid)]);
  const item = menu.categories.flatMap((c) => c.items).find((i) => i.id === iid);
  return { r, item };
}
function draftFor(key, item) {
  return (itemDraft[key] ??= {
    sel: Object.fromEntries(item.option_groups.map((g) => [g.id, g.required ? [g.choices[0].id] : []])),
    qty: 1, note: '',
  });
}
function unitPrice(item, d) {
  return item.price + item.option_groups.flatMap((g) => g.choices.filter((c) => d.sel[g.id].includes(c.id))).reduce((s, c) => s + c.price_delta, 0);
}

export async function itemPage({ rid, iid }) {
  const { r, item } = await loadItem(rid, iid);
  if (!item) return phone(`${C.TopBar({ title: t('item.title'), back: `r-${rid}` })}<main class="main"><p class="empty">${esc(t('common.not_found'))}</p></main>`);
  const key = `${rid}/${iid}`;
  const d = draftFor(key, item);
  const sold = item.is_sold_out || !item.is_available;
  const open = r.is_open && r.is_accepting_orders;
  const canOrder = open && !sold;
  const groups = item.option_groups.map((g) => `<fieldset class="ogroup"${canOrder ? '' : ' disabled'}>
      <legend>${esc(g.name)}<small>${esc(g.required ? t('item.required') : t('item.multi', { n: g.max_select }))}</small></legend>
      <div role="${g.required ? 'radiogroup' : 'group'}" aria-label="${esc(g.name)}">
      ${g.choices.map((c) => C.Choice({ label: c.label, aside: c.price_delta ? `+${unit(c.price_delta)}` : '', selected: d.sel[g.id].includes(c.id), multi: !g.required, action: 'pick-option', data: { key, group: g.id, choice: c.id, max: g.max_select, required: g.required ? 1 : 0 }, disabled: !canOrder })).join('')}
      </div>
    </fieldset>`).join('');
  const gm = groupMode.at(rid);
  const label = sold ? t('menu.sold_out') : open ? t(gm ? 'group.add_to_group' : 'item.add') : t(r.is_open ? 'restaurant.paused' : 'wait.closed');
  return phone(`${C.TopBar({ title: item.name, back: `r-${rid}` })}
    <main class="main itempage" style="--sc:${C.tint(r.id)}">
      ${gm ? groupBanner(gm) : ''}
      <div class="himg">${C.Photo({ url: item.image_url, alt: item.name, kind: 'hero' })}${sold ? `<span class="sold sold--big">${esc(t('menu.sold_out'))}</span>` : ''}</div>
      <section class="ihead">
        <h2>${esc(item.name)}</h2><span class="p">${unit(item.price)}</span>
        <p class="mt">${esc(r.name)} · ${esc(r.location)} · ${esc(t('item.prep', { n: item.prep_minutes }))}</p>
        ${item.description ? `<p class="desc">${esc(item.description)}</p>` : ''}
        ${dietLine(item)}
        ${C.SampleTag()}
      </section>
      ${canOrder ? '' : C.Note({ text: t(sold ? 'item.sold_out_hint' : 'item.closed_hint'), kind: sold ? 'err' : '' })}
      ${groups}
      <div class="ogroup"><label class="legend" for="f-note">${esc(t('item.note'))}<small>${esc(t('item.note_optional'))}</small></label>
        <textarea id="f-note" name="note" rows="3" maxlength="${NOTE_MAX}" placeholder="${esc(t('item.note_ph'))}" data-input="item-note" data-key="${esc(key)}"${canOrder ? '' : ' disabled'}>${esc(d.note)}</textarea>
        <span class="hint cnt num" id="note-cnt">${d.note.length} / ${NOTE_MAX}</span></div>
      <div class="qrow"><span>${esc(t('item.qty'))}</span>${canOrder ? C.QtyStepper({ qty: d.qty, action: 'item-qty', data: { key }, min: 1, max: 20, name: item.name }) : ''}</div>
    </main>
    <div class="dock" role="region" aria-label="${esc(t('a11y.page_actions'))}">${C.Cta({ label, figure: canOrder ? money(unitPrice(item, d) * d.qty) : '', action: 'add-to-cart', data: { rid, iid }, disabled: !canOrder })}</div>`);
}
// 品項頁的飲食標示：標籤＋「依店家標示，有過敏請先問店家」
function dietLine(item) {
  const tags = D.tagsOf(item);
  if (!tags.length) return '';
  return `<div class="dline"><span class="visually-hidden">${esc(t('diet.label'))}</span>${C.DietTags(tags)}<p class="hint">${esc(t('diet.disclaimer'))}</p></div>`;
}
actions['pick-option'] = (d) => {
  const sel = itemDraft[d.key].sel;
  const cur = sel[d.group];
  if (d.required === '1') sel[d.group] = [d.choice];
  else if (cur.includes(d.choice)) sel[d.group] = cur.filter((x) => x !== d.choice);
  else if (cur.length < Number(d.max)) sel[d.group] = [...cur, d.choice];
  else { toast(t('item.max_reached', { n: d.max })); return; }
  rerender();
};
actions['item-qty'] = async (d) => {
  const draft = itemDraft[d.key];
  draft.qty = Math.max(1, Math.min(20, draft.qty + Number(d.delta)));
  await rerender();
  const fig = document.querySelector('[data-action="add-to-cart"] .num')?.textContent ?? '';
  announce(t('a11y.qty_total', { n: draft.qty, total: fig }));
};
inputs['item-note'] = (el) => {
  itemDraft[el.dataset.key].note = el.value;
  const cnt = document.getElementById('note-cnt');
  if (cnt) cnt.textContent = `${el.value.length} / ${NOTE_MAX}`;
};
actions['add-to-cart'] = async (d) => {
  const { r, item } = await loadItem(d.rid, d.iid);
  const key = `${d.rid}/${d.iid}`;
  const draft = itemDraft[key];
  // 購物車可以放好幾家：加到這家那一組，別家的不動
  const chosen = item.option_groups.flatMap((g) => g.choices.filter((ch) => draft.sel[g.id].includes(ch.id)).map((ch) => ({ id: `${g.id}:${ch.id}`, label: ch.label })));
  const line = {
    line_id: newLineId(), menu_item_id: item.id, name: item.name,
    option_ids: chosen.map((x) => x.id), options_label: C.optionsText(chosen.map((x) => x.label)),
    unit_price: unitPrice(item, draft), qty: draft.qty, note: draft.note.trim(),
  };
  // 正在幫團購點：加到自己在團購裡的那幾行，不放購物車
  const gm = groupMode.at(r.id);
  if (gm) {
    if (!(await addToGroup(gm, line))) return;
    delete itemDraft[key];
    toast(t('group.added', { name: item.name }));
    navigate(`r-${r.id}`);
    return;
  }
  const items = [...(cart.store(r.id)?.items ?? [])];
  // 同品項、同規格、同備註的併成一行（菜單卡片加減的也是這一行）
  const same = items.find((l) => l.menu_item_id === line.menu_item_id && l.note === line.note && sameIds(l.option_ids, line.option_ids));
  if (same) same.qty = Math.min(20, same.qty + line.qty);
  else items.push(line);
  cart.setStore(r.id, r.name, items, { front: true });
  delete itemDraft[key];
  toast(t('cart.added'));
  navigate(`r-${r.id}`);
};

// ======================= C05 購物車：依店家分組，每家各自結帳 =======================
// 購物車可以同時放好幾家；一張訂單仍然只限一家，所以每家有自己的取餐時間和「結帳這家」，
// 結完一家（付款後）只清掉那一家，其他家留在購物車
const checkouts = {}; // rid → { pickup_type, pickup_time, hours }
const checkoutOf = (rid) => (checkouts[rid] ??= { pickup_type: 'asap', pickup_time: null, hours: [] });

// 預約時段的下拉選單：依日期分組（今天／明天），每 15 分鐘一個
function slotSelect(rid, slots, selected, hours) {
  const rule = hours.length ? t('cart.slot_rule_hours', { hours: hoursText(hours) }) : t('cart.slot_rule');
  if (!slots.length) return `<div class="slotpick"><small>${esc(t('cart.no_slots', { hours: hoursText(hours) }))}</small></div>`;
  const days = [];
  for (const s of slots) {
    const day = new Date(s).toDateString();
    if (days.at(-1)?.day !== day) days.push({ day, label: C.dayLabel(s), slots: [] });
    days.at(-1).slots.push(s);
  }
  return `<div class="slotpick">
    <label class="lab" for="pickup-slot-${esc(rid)}">${esc(t('cart.pick_slot'))}</label>
    <select id="pickup-slot-${esc(rid)}" class="num" data-input="pickup-slot" data-rid="${esc(rid)}">
      ${days.map((g) => `<optgroup label="${esc(g.label)}">${g.slots.map((s) => `<option value="${esc(s)}"${s === selected ? ' selected' : ''}>${hhmm(s)}</option>`).join('')}</optgroup>`).join('')}
    </select>
    <small>${esc(rule)}</small>
  </div>`;
}

function cartLine(rid, line) {
  const meta = [line.options_label, line.note ? t('cart.note_prefix') + line.note : ''].filter(Boolean);
  return `<li class="line">
    <span class="nm">${esc(line.name)}${meta.map((m) => `<span class="lopt">${esc(m)}</span>`).join('')}</span>
    ${C.QtyStepper({ qty: line.qty, action: 'cart-qty', data: { rid, line: line.line_id }, max: 20, name: line.name })}
    <span class="sub">${unit(line.unit_price * line.qty)}</span>
  </li>`;
}

// 一家店那一組：店名、品項、小計、取餐時間、結帳這家
function storeGroup(g, r, wait) {
  const rid = g.restaurant_id;
  const co = checkoutOf(rid);
  const total = cartTotal(g);
  const head = `<div class="sec cgroup__head"><h2><a class="textlink" href="#r-${esc(rid)}">${esc(r?.name || g.restaurant_name)}</a></h2>
    <span class="aside">${r ? `${esc(r.location)} · ` : ''}${esc(t('cart.count', { n: cartCount(g) }))}</span></div>`;
  const lines = `<ul class="linelist">${g.items.map((l) => cartLine(rid, l)).join('')}</ul>
    <div class="sum"><span>${esc(t('cart.subtotal'))}</span><b>${money(total)}</b></div>`;
  if (!r) return `<section class="cgroup" aria-label="${esc(g.restaurant_name)}">${head}${lines}${C.Note({ text: t('cart.store_missing'), kind: 'err' })}</section>`;
  const open = r.is_open && r.is_accepting_orders;
  // 店家的可預約時段（沒設＝全天）；結帳時也要用，所以記在這家的 checkout
  co.hours = r.pickup_hours || [];
  const slots = pickupSlots(Date.now(), co.hours);
  if (!r.allow_scheduled_pickup && co.pickup_type === 'scheduled') Object.assign(co, { pickup_type: 'asap', pickup_time: null });
  const scheduled = co.pickup_type === 'scheduled';
  if (scheduled && !slots.includes(co.pickup_time)) co.pickup_time = slots[0] ?? null;
  const pickup = open ? `<fieldset class="ogroup">
      <legend>${esc(t('cart.pickup_time'))}</legend>
      <div role="radiogroup" aria-label="${esc(t('cart.pickup_time'))}">
        ${C.Choice({ label: t('cart.asap'), aside: wait ? t('cart.around', { time: hhmm(wait.estimated_ready_at) }) : '', selected: !scheduled, action: 'pickup-type', data: { rid, type: 'asap' } })}
        ${C.Choice({ label: t('cart.scheduled'), aside: r.allow_scheduled_pickup ? '' : t('cart.scheduled_off'), selected: scheduled, action: 'pickup-type', data: { rid, type: 'scheduled' }, disabled: !r.allow_scheduled_pickup })}
      </div>
      ${scheduled ? slotSelect(rid, slots, co.pickup_time, co.hours) : ''}
    </fieldset>` : C.Note({ text: t('cart.store_closed') });
  return `<section class="cgroup" style="--sc:${C.tint(rid)}" aria-label="${esc(r.name)}">
    ${head}${lines}${pickup}
    <div class="cgroup__cta">${C.Cta({ label: t('cart.checkout_store'), figure: money(total), action: 'checkout', data: { rid }, disabled: !open })}</div>
  </section>`;
}

export async function cartPage() {
  const c = cart.get();
  if (!c.stores.length) {
    return phone(`${C.TopBar({ title: t('cart.title') })}
      <main class="main"><div class="empty">${esc(t('cart.empty'))}<br><a class="textlink" href="#home">${esc(t('cart.browse'))}</a></div></main>
      ${C.BottomNav({ active: 'cart' })}`);
  }
  // 每家的店家資料和等候時間一起抓；某一家抓不到（被刪掉了）不影響其他家
  const info = await Promise.all(c.stores.map((g) => Promise.all([
    api.getRestaurant(g.restaurant_id).catch(() => null),
    api.getWaitEstimate(g.restaurant_id).catch(() => null),
  ])));
  const many = c.stores.length > 1;
  return phone(`${C.TopBar({ title: t('cart.title') })}
    <main class="main">
      <div class="meta"><span>${esc(many ? `${t('cart.stores', { n: c.stores.length })} · ${t('cart.count', { n: cartCount(c) })}` : t('cart.count', { n: cartCount(c) }))}</span>${C.SampleTag()}</div>
      ${many ? C.Note({ text: t('cart.split_note') }) : ''}
      ${c.stores.map((g, i) => storeGroup(g, ...info[i])).join('')}
      ${C.Note({ text: t('cart.mock_note') })}
    </main>
    ${C.BottomNav({ active: 'cart' })}`);
}
actions['cart-qty'] = async (d) => {
  const g = cart.store(d.rid);
  const line = g?.items.find((i) => i.line_id === d.line);
  if (!line) { rerender(); return; }
  line.qty = Math.max(0, Math.min(20, line.qty + Number(d.delta)));
  cart.setStore(g.restaurant_id, g.restaurant_name, g.items.filter((i) => i.qty > 0));
  await rerender();
  // 這一行被刪掉了：焦點放回頁面標題，不要掉到頁面外面
  if (!document.getElementById('app').contains(document.activeElement)) {
    const h = document.querySelector('#app h1');
    if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
  }
  announce(cartSaid(line.name, line.qty));
};
actions['pickup-type'] = (d) => {
  const co = checkoutOf(d.rid);
  co.pickup_type = d.type;
  if (d.type === 'asap') co.pickup_time = null;
  rerender();
};
inputs['pickup-slot'] = (el) => { checkoutOf(el.dataset.rid).pickup_time = el.value; };
actions.checkout = async (d, el) => {
  const co = checkoutOf(d.rid);
  // 在這頁停太久，選的時段可能已經不到 30 分鐘後了：請顧客重選
  if (co.pickup_type === 'scheduled' && !slotAllowed(co.pickup_time, Date.now(), co.hours)) {
    // 沒有時段可選（店家今天、明天的可預約時段都過了）時另外說
    toast(t(co.pickup_time ? 'cart.slot_expired' : 'cart.no_slot_toast'));
    rerender();
    return;
  }
  const g = cart.store(d.rid);
  if (!g) { rerender(); return; }
  el.disabled = true;
  el.setAttribute('aria-busy', 'true');
  try {
    // 只送這一家：一張訂單一家店
    const pickup_time = co.pickup_type === 'scheduled' ? co.pickup_time : null;
    const order = await api.createOrder({
      key: cart.orderKey(g.restaurant_id, pickup_time),
      restaurant_id: g.restaurant_id,
      items: g.items.map((i) => ({ menu_item_id: i.menu_item_id, qty: i.qty, option_ids: i.option_ids, note: i.note })),
      pickup_type: co.pickup_type,
      pickup_time,
    });
    delete checkouts[d.rid];
    navigate(`pay-${order.id}`);
  } finally { if (el.isConnected) { el.disabled = false; el.removeAttribute('aria-busy'); } }
};

// ======================= C06 付款（模擬） =======================
const payState = { method: 'line_pay' };
const METHOD_ICON = { credit_card: 'card', cash_on_pickup: 'store' };
export async function payPage({ oid }) {
  const [o, methods] = await Promise.all([api.getOrder(oid), api.listPaymentMethods()]);
  if (o.status !== 'pending_payment' || o.payment_method) { navigate(`order-${oid}`); return ''; }
  const rest = await api.getRestaurant(o.restaurant_id);
  const list = methods.filter((m) => m.method !== 'cash_on_pickup' || rest.allow_cash_on_pickup);
  if (!list.some((m) => m.method === payState.method)) payState.method = list[0].method;
  return phone(`${C.TopBar({ title: t('pay.title'), back: `order-${o.id}` })}
    <main class="main">
      <section class="due">
        <span class="lab">${esc(t('pay.amount_due'))}</span>
        <b>${money(o.total)}</b>
        <span class="mt">${esc(t('pay.order_meta', { no: o.pickup_number, name: o.restaurant_name }))}</span>
      </section>
      ${['failed', 'expired'].includes(o.payment_attempt) ? C.Note({ text: t('pay.retry_note'), kind: 'err' }) : ''}
      ${C.Note({ text: t(list.some((m) => ['line_pay', 'credit_card', 'apple_pay'].includes(m.method)) ? 'pay.sandbox_note' : 'pay.mock_note') })}
      <div class="sec"><h2>${esc(t('pay.choose'))}</h2></div>
      <div class="opts" role="radiogroup" aria-label="${esc(t('pay.choose'))}">
        ${list.map((m) => C.OptRow({ label: m.label, sub: m.hint, ic: METHOD_ICON[m.method] || 'wallet', selected: m.method === payState.method, action: 'pick-method', data: { method: m.method } })).join('')}
      </div>
    </main>
    <div class="dock" role="region" aria-label="${esc(t('a11y.page_actions'))}">${C.Cta({ label: t('pay.confirm', { price: '' }).trim(), figure: money(o.total), action: 'pay', data: { oid, rid: o.restaurant_id } })}</div>`);
}
actions['pick-method'] = (d) => { payState.method = d.method; rerender(); };
actions.pay = async (d, el) => {
  el.disabled = true;
  el.setAttribute('aria-busy', 'true');
  el.querySelector('span').textContent = t('pay.processing');
  let res;
  try {
    res = await api.pay(d.oid, payState.method);
  } catch (err) {
    // 按鈕恢復成可以按；如果其實已經付過了，重畫時會直接換到訂單頁
    await rerender();
    throw err;
  }
  if (res.status === 'redirect') {
    // 線上付款：到金流商的付款頁（LINE Pay、綠界或後端的模擬付款頁），付完會被導回這張單的取餐券
    // 購物車只清掉這一家，其他家的還留著等之後結帳
    cart.clearStore(d.rid);
    el.querySelector('span').textContent = t('pay.redirecting');
    location.assign(res.url);
    return;
  }
  if (res.status !== 'succeeded') { toast(t('pay.failed')); rerender(); return; }
  cart.clearStore(d.rid);
  navigate(`paid-${d.oid}`);
};

// ======================= 取餐券下半：明細（C07、C08 共用） =======================
function passLines(o) {
  return `<div class="rule"></div><div class="lines">
    ${o.items.map((i) => `<div><span>${i.for_name ? `<small class="lfor">${esc(i.for_name)}</small>` : ''}${esc(i.name)} × ${esc(i.qty)}${i.options_label ? `<small class="lopt">${esc(i.options_label)}</small>` : ''}</span><span class="num">${unit(i.subtotal ?? i.unit_price * i.qty)}</span></div>`).join('')}
    <div class="t"><span>${esc(t('cart.total'))}</span><span class="num">${money(o.total)}</span></div>
    <div class="pay"><span>${esc(t('order.payment'))}</span><span>${esc(C.paymentText(o))}</span></div>
  </div>`;
}

// ======================= C07 付款完成 =======================
export async function paidPage({ oid }) {
  const o = await api.getOrder(oid);
  lastStatus[o.id] = o.status;
  const cash = o.payment_method === 'cash_on_pickup';
  return phone(`${C.TopBar({ title: t(cash ? 'paid.title_cash' : 'paid.title') })}
    <main class="main">
      ${cash ? C.Note({ text: t('order.pay_at_pickup') }) : ''}
      <div class="passwrap">
        ${C.Pass(o, { mode: 'full', extra: passLines(o) })}
        <p class="msg">${esc(C.readyText(o))}</p>
      </div>
    </main>
    <div class="dock" role="region" aria-label="${esc(t('a11y.page_actions'))}">
      ${C.Cta({ label: t('paid.track'), href: `order-${oid}` })}
      <a class="btn btn--text btn--block" href="#home">${esc(t('paid.home'))}</a>
    </div>`);
}

// ======================= C08 / C09 訂單：整張取餐券 =======================
export async function orderStatusPage({ oid }) {
  const o = await api.getOrder(oid);
  const was = lastStatus[o.id];
  const snapping = changed(o);
  if (was && was !== 'ready' && o.status === 'ready') toast(t('order.ready_toast'));
  else if (snapping) announceStatus(o);
  const live = !['picked_up', 'cancelled'].includes(o.status);
  if (live) poll(idleRerender, 6000);

  const unpaid = o.status === 'pending_payment' && !o.payment_method;
  const when = Object.fromEntries(o.status_history.map((h) => [h.status, h.at]));
  const eta = [C.readyText(o), o.queue_ahead ? t('order.queue_ahead', { n: o.queue_ahead }) : ''].filter(Boolean).join(' · ');
  const msg = o.status === 'ready' ? `<p class="msg msg--ready" role="status">${esc(t('order.ready_alert', { place: o.restaurant_location }))}</p><p class="upd">${esc(t('order.ready_at', { time: hhmm(when.ready || o.estimated_ready_at) }))} · ${esc(t('order.hold'))}</p>`
    : o.status === 'cancelled' ? `<p class="msg msg--cancel">${esc(o.payment_status === 'refunded' ? t('pass.cancel_refunded', { amount: money(o.total) }) : t('pass.cancel_msg'))}</p>`
    : o.status === 'picked_up' ? `<p class="msg">${esc(t('pass.picked_msg'))}</p>`
    : unpaid ? `<p class="msg">${esc(t('pass.unpaid_msg'))}</p>`
    : `<p class="msg">${esc(t('pass.show'))}</p><p class="upd">${esc(eta)}</p>`;
  const dock = unpaid ? C.Cta({ label: t('orders.pay_now'), href: `pay-${o.id}` })
    : o.status === 'cancelled' && o.restaurant_id ? C.Cta({ label: t('pass.back_to_stall'), href: `r-${o.restaurant_id}` }) : '';
  return phone(`${C.TopBar({ title: o.restaurant_name, back: 'orders' })}
    <main class="main">
      <div class="passwrap">
        ${C.Pass(o, { mode: 'full', extra: passLines(o), snapping })}
        ${msg}
        ${live ? `<p class="upd num" data-tick>${esc(t('pass.updated', { time: C.hhmmss() }))}</p>` : ''}
      </div>
    </main>
    ${dock ? `<div class="dock" role="region" aria-label="${esc(t('a11y.page_actions'))}">${dock}</div>` : ''}`);
}

// ======================= C10 我的訂單 =======================
export async function ordersPage() {
  const orders = await api.listMyOrders();
  const active = orders.filter((o) => ACTIVE.includes(o.status));
  const past = orders.filter((o) => !ACTIVE.includes(o.status));
  C.navState.activeOrders = active.length;
  if (active.length) poll(idleRerender, 5000);
  if (!orders.length) {
    return phone(`${C.TopBar({ title: t('nav.orders') })}
      <main class="main"><div class="empty">${esc(t('orders.empty'))}<br><a class="textlink" href="#home">${esc(t('cart.browse'))}</a></div>${await groupsSection()}</main>
      ${C.BottomNav({ active: 'orders' })}`);
  }
  const hist = (o) => `<li class="hist">
      <span class="code">${esc(o.pickup_number)}</span>
      <a class="nm" href="#order-${esc(o.id)}">${esc(o.restaurant_name)}</a>
      <span class="r"><b>${money(o.total)}</b><span${o.status === 'cancelled' ? ' class="x"' : ''}>${esc(t('pass.st.' + o.status))}</span></span>
      <span class="mt num">${C.mmdd(o.created_at)} · ${hhmm(o.created_at)}${o.pickup_type === 'scheduled' ? ` · ${esc(t('order.booked_short', { time: C.pickupText(o.pickup_time) }))}` : ''}</span>
      <span class="its">${esc(C.itemsSummary(o.items, t('fmt.list_sep')))}</span>
      <button type="button" class="lnk" data-action="reorder" data-id="${esc(o.id)}" aria-label="${esc(t('reorder.label', { name: o.restaurant_name, no: o.pickup_number }))}">${esc(t('orders.reorder'))}</button>
    </li>`;
  return phone(`${C.TopBar({ title: t('nav.orders') })}
    <main class="main">
      <div class="sec"><h2>${esc(t('orders.active'))}</h2></div>
      ${active.length ? `<div class="stack">${active.map(miniPass).join('')}</div>` : `<p class="quiet">${esc(t('orders.none_active'))}</p>`}
      <div class="sec"><h2>${esc(t('orders.past'))}</h2>${past.length ? `<span class="aside num">${past.length}</span>` : ''}</div>
      ${past.length ? `<ul class="histlist">${past.map(hist).join('')}</ul>` : `<p class="quiet">${esc(t('orders.none_past'))}</p>`}
      ${await groupsSection()}
    </main>
    ${C.BottomNav({ active: 'orders' })}`);
}
actions.reorder = async (d, el) => {
  // 連點兩下不會加兩次
  if (el?.getAttribute('aria-busy') === 'true') return;
  el?.setAttribute('aria-busy', 'true');
  try {
    const o = await api.getOrder(d.id);
    // 用現在的菜單重算：價格、規格可能改過，品項可能售完或下架了
    const [r, menu] = await Promise.all([api.getRestaurant(o.restaurant_id), api.getMenu(o.restaurant_id)]);
    const now = new Map(menu.categories.flatMap((c) => c.items).map((i) => [i.id, i]));
    const items = [...(cart.store(o.restaurant_id)?.items ?? [])];
    const gone = [];
    let added = 0;
    let repriced = false;
    let adjusted = false;
    for (const line of o.items) {
      const item = now.get(line.menu_item_id);
      if (!item || item.is_sold_out || item.is_available === false) { gone.push(line.name); continue; }
      const { chosen, changed } = reorderChoices(item, line.option_ids || []);
      if (changed) adjusted = true;
      const unit_price = item.price + chosen.reduce((s, x) => s + x.price_delta, 0);
      if (unit_price !== line.unit_price) repriced = true;
      const note = String(line.note || '').trim();
      const option_ids = chosen.map((x) => x.id);
      // 同品項、同規格、同備註的併成一行（跟從品項頁加入一樣）
      const same = items.find((l) => l.menu_item_id === item.id && (l.note || '') === note && sameIds(l.option_ids || [], option_ids));
      if (same) same.qty = Math.min(20, same.qty + line.qty);
      else items.push({ line_id: newLineId(), menu_item_id: item.id, name: item.name, option_ids, options_label: C.optionsText(chosen.map((x) => x.label)), unit_price, qty: Math.min(20, line.qty), note });
      added += line.qty;
    }
    const names = gone.join(t('fmt.list_sep'));
    if (!added) {
      toast(t(gone.length ? 'reorder.none' : 'reorder.empty', { names }));
      return;
    }
    cart.setStore(o.restaurant_id, r?.name || o.restaurant_name, items, { front: true });
    const msg = [t('reorder.added', { n: added }), gone.length && t('reorder.skipped', { names }), repriced && t('reorder.repriced'), adjusted && t('reorder.adjusted')]
      .filter(Boolean).join(t('reorder.sep'));
    navigate('cart');
    toast(msg);
  } finally {
    if (el?.isConnected) el.removeAttribute('aria-busy');
  }
};
// 上次選的規格對到現在的菜單：還在的照舊；必選群組沒選到（選項被拿掉或群組新加的）就用第一個；
// 選填的超過上限就只留前面的
function reorderChoices(item, ids) {
  const picked = new Set(ids);
  const chosen = [];
  let changed = false;
  for (const g of item.option_groups) {
    let hits = g.choices.filter((c) => picked.has(`${g.id}:${c.id}`));
    if (g.required && hits.length !== 1 && g.choices.length) { hits = [hits[0] ?? g.choices[0]]; changed = true; }
    if (!g.required && hits.length > g.max_select) { hits = hits.slice(0, g.max_select); changed = true; }
    chosen.push(...hits.map((c) => ({ id: `${g.id}:${c.id}`, label: c.label, price_delta: c.price_delta })));
  }
  if (chosen.length !== picked.size) changed = true;
  return { chosen, changed };
}

// ======================= C11 我的帳號 =======================
export async function profilePage() {
  const me = await api.me();
  const staff = me.role === 'staff' || me.role === 'admin';
  const fields = [
    me.email && [t('profile.email'), me.email, ''],
    me.phone_number && [t('profile.phone'), me.phone_number, 'num'],
    me.department && [t('profile.dept'), me.department, ''],
  ].filter(Boolean);
  return phone(`${C.TopBar({ title: t('profile.title') })}
    <main class="main">
      <section class="idcard" aria-label="${esc(t('profile.student_id'))} ${esc(me.student_id)}">
        <div class="top"><span class="lab">${esc(t('profile.student_id'))}</span><span class="lab">${esc(t('profile.role'))}</span>
          <span class="code">${esc(me.student_id)}</span><div class="stat"><b>${esc(t('profile.role.' + me.role))}</b></div></div>
        ${fields.length ? `<div class="perf"></div><dl class="fields">${fields.map(([k, v, cls]) => `<div><dt class="lab">${esc(k)}</dt><dd${cls ? ` class="${cls}"` : ''}>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
      </section>
      <div class="sec"><h2>${esc(t('profile.settings'))}</h2></div>
      <div class="acct">
        <div class="setrow"><span class="oi">${icon('lang')}</span><span class="tx"><b>${esc(t('lang.name'))}</b><small>${esc(t('lang.current'))}</small></span>${C.LangSwitch({ light: true })}</div>
        ${me.role === 'admin' ? '' : `<button type="button" class="setrow navrow" data-action="tour-replay"><span class="oi">${icon('info')}</span><span class="tx"><b>${esc(t('tour.replay'))}</b><small>${esc(t('tour.replay_sub'))}</small></span><span class="chev">${icon('chev')}</span></button>`}
        <a class="setrow navrow" href="#password"><span class="oi">${icon('lock')}</span><span class="tx"><b>${esc(t('password.change'))}</b><small>${esc(t('password.change_sub'))}</small></span><span class="chev">${icon('chev')}</span></a>
        ${staff ? `<a class="setrow navrow" href="#${homeOf(me.role)}"><span class="oi">${icon('store')}</span><span class="tx"><b>${esc(t('profile.dashboard'))}</b></span><span class="chev">${icon('chev')}</span></a>` : ''}
      </div>
      <button type="button" class="signout" data-action="logout">${esc(t('profile.logout'))}</button>
    </main>
    ${C.BottomNav({ active: 'profile' })}`);
}
