// 學生端畫面：登入、註冊、攤位、菜單、購物車、付款、訂單、帳號（像素校園版）。
// 樣子在 css/student.css，共用的小件在 parts.js。夥伴頁在 pages/pet.js、團購在 pages/group.js
import { byTaste, KINDS } from '../taste.js';
import { api, USE_MOCK } from '../api.js';
import { t, setLang, problem } from '../i18n.js';
import { session, cart, cartCount, cartTotal, homeOf, groupMode, remove } from '../store.js';
import { actions, forms, inputs, navigate, redirect, cameFrom, onRender, rerender, idleRefresh, poll, toast, announce, openModal, closeModal } from '../router.js';
import { icon as lineIcon } from '../icons.js';
import * as C from '../components.js';
import * as U from '../parts.js';
import { maybeStartTour } from '../tour.js';
import { pickupSlots, slotAllowed, hoursText } from '../pickup.js';
import * as D from '../diet.js';
import { petHome, petName, stage, warmPet } from '../pet.js';
import { defaultChoices } from '../stalls.js';
import { paint } from '../pixel/paint.js';
import { addToGroup, changeInGroup, groupsSection, myLines } from './group.js';

const { esc, money, unit, hhmm } = C;

// 訂單狀態變了：可以取餐時跳提示，其他的讓螢幕報讀唸出來（看不到畫面的人才知道）
const lastStatus = {};
function tellChange(o) {
  const was = lastStatus[o.id];
  lastStatus[o.id] = o.status;
  if (!was || was === o.status) return;
  if (o.status === 'ready') toast(t('order.ready_toast'));
  else announce(t('a11y.order_now', { no: o.pickup_number, name: o.restaurant_name, status: t('pass.st.' + o.status) }));
}

// 共用動作
actions.back = (d) => navigate(d.to || 'home');
actions.go = (d) => navigate(d.to);
actions['set-lang'] = (d) => { setLang(d.lang); rerender(); };
actions.logout = () => { session.clear(); cart.clear(); remove('chat'); remove('pay_back'); forgetDrafts(); U.noteOrders([]); navigate('login'); };
// 後台表單的眼睛圖示（學生端的「顯示」按鈕在 parts.js）
actions['toggle-password'] = (d, el) => {
  const input = document.getElementById(d.for);
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  el.setAttribute('aria-pressed', String(show));
  el.setAttribute('aria-label', t(show ? 'auth.pw_hide' : 'auth.pw_show'));
  el.innerHTML = lineIcon(show ? 'eyeOff' : 'eye');
};

// ======================= 登入 =======================
export async function loginPage() {
  forgotSent = false;
  return U.page(`${U.scene('gate', { label: t('login.scene'), inner: `<header class="hd end">${U.langSwitch()}</header>` })}
    <form class="paper over" data-form="login" novalidate>
      <h1 class="pix">${esc(t('app.name'))}</h1><p>${esc(t('login.lead'))}</p>
      ${U.field({ name: 'student_id', label: t('login.account'), attrs: 'autocomplete="username" autocapitalize="off" spellcheck="false"' })}
      ${U.field({ name: 'password', label: t('login.password'), type: 'password', attrs: 'autocomplete="current-password"' })}
      <button type="submit" class="btn">${esc(t('login.submit'))}</button>
      <div class="pair"><a class="link" href="#forgot">${esc(t('login.forgot'))}</a><a class="link" href="#register">${esc(t('login.to_register'))}</a></div>
    </form>`);
}
forms.login = async (fd, form) => {
  const id = String(fd.get('student_id') || '').trim();
  if (!id) return U.fieldError(form, 'student_id', t('login.need_id'));
  // 示範資料模式沒有密碼
  if (!USE_MOCK && !fd.get('password')) return U.fieldError(form, 'password', t('login.need_password'));
  let res;
  try { res = await api.login(id, fd.get('password')); } catch (err) {
    return U.fieldError(form, 'password', err.status === 401 ? t('login.wrong') : err.message || String(err));
  }
  session.set({ access_token: res.access_token, user: res.user });
  // 管理員建立的帳號：先選自己的帳號、換密碼（設定完才開始使用教學）
  if (res.user.must_change_password || res.user.must_choose_username) { navigate('password'); return; }
  await maybeStartTour(res.user); // 這個帳號第一次登入：開始使用教學
  navigate(homeOf(res.user.role));
};

// ======================= 註冊 =======================
export async function registerPage() {
  return U.page(`${U.plain(t('register.title'), { back: 'login', lang: true })}
    <form class="paper" data-form="register" novalidate>
      ${U.field({ name: 'student_id', label: t('login.student_id'), attrs: 'autocomplete="username" autocapitalize="off" spellcheck="false" maxlength="20"' })}
      ${U.field({ name: 'email', label: t('register.email'), type: 'email', attrs: 'autocomplete="email"', after: codeButton() })}
      ${U.field({ name: 'email_code', label: t('register.code'), attrs: 'inputmode="numeric" autocomplete="one-time-code" maxlength="6"', hint: t(codeState.sentTo ? 'register.code_sent' : 'register.code_hint', { email: codeState.sentTo }) })}
      ${U.field({ name: 'phone_number', label: t('register.phone'), type: 'tel', attrs: 'autocomplete="tel" inputmode="tel"' })}
      ${U.field({ name: 'password', label: t('login.password'), type: 'password', attrs: 'autocomplete="new-password" minlength="8"', hint: t('register.pw_rule') })}
      <button type="submit" class="btn">${esc(t('register.submit'))}</button>
      <div class="pair one"><a class="link" href="#login">${esc(t('register.have_account') + t('fmt.sentence_sep') + t('register.to_login'))}</a></div>
    </form>`);
}
// Email 驗證碼：按「寄驗證碼」後 60 秒內不能再按（後端也是一分鐘一封）
const CODE_COOLDOWN = 60;
const codeState = { sentTo: '', until: 0, timer: null };
const codeWait = () => Math.max(0, Math.ceil((codeState.until - Date.now()) / 1000));
function codeButton() {
  const wait = codeWait();
  const label = wait ? t('register.code_wait', { n: wait }) : t(codeState.sentTo ? 'register.code_resend' : 'register.code_send');
  return `<button type="button" id="code-btn" data-action="send-code"${wait ? ' disabled' : ''}>${esc(label)}</button>`;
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
// 後端的錯誤訊息（英文）→ 翻譯好的說明、要改的欄位
const SIGNUP_ERRORS = [
  [/email is already registered/i, 'register.err.email_taken', 'email'],
  [/student ID is already registered|student ID or email/i, 'register.err.id_taken', 'student_id'],
  [/code was just sent/i, 'register.err.wait', 'email'],
  [/code is incorrect/i, 'register.err.code_wrong', 'email_code'],
  [/code has expired|was not sent/i, 'register.err.code_expired', 'email_code'],
  // 格式不對（422）：訊息用欄位名稱開頭
  [/\bstudent_id String/, 'register.err.id_format', 'student_id'],
  [/\bemail value/, 'register.err.email_format', 'email'],
  [/\bphone_number String/, 'register.err.phone_format', 'phone_number'],
];
function signupError(form, err) {
  const hit = SIGNUP_ERRORS.find(([re]) => re.test(err.detail ?? err.message ?? ''));
  if (hit) U.fieldError(form, hit[2], t(hit[1]));
  else toast(err.message || String(err));
}
actions['send-code'] = async (_, el) => {
  const { form } = el;
  const email = form.elements.email.value.trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { U.fieldError(form, 'email', t('register.need_email')); return; }
  el.disabled = true;
  try {
    const res = await api.sendSignupCode(email);
    codeState.sentTo = email;
    codeState.until = Date.now() + CODE_COOLDOWN * 1000;
    const hint = document.getElementById('f-email_code-hint');
    if (hint) hint.textContent = t('register.code_sent', { email });
    // 假資料模式不會寄信：直接把驗證碼告訴使用者
    toast(res?.demo_code ? t('register.code_demo', { code: res.demo_code }) : t('register.code_toast', { email }));
    form.elements.email_code.focus();
  } catch (err) {
    if (err.status === 429 && !err.retryAfter) codeState.until = Date.now() + CODE_COOLDOWN * 1000;
    signupError(form, err);
  } finally {
    const btn = document.getElementById('code-btn');
    if (btn) btn.outerHTML = codeButton();
    if (codeWait()) tickCodeButton();
  }
};

forms.register = async (fd, form) => {
  const data = Object.fromEntries(['student_id', 'email', 'email_code', 'phone_number'].map((k) => [k, String(fd.get(k) || '').trim()]));
  data.password = String(fd.get('password') || '');
  data.phone_number = data.phone_number.replace(/[\s()-]/g, ''); // 0912-345-678 也可以
  const empty = Object.keys(data).find((k) => !data[k]);
  if (empty === 'email_code') return U.fieldError(form, empty, t(codeState.sentTo ? 'register.need_code' : 'register.send_first'));
  if (empty) return U.fieldError(form, empty, t('register.need_all'));
  if (!/^[0-9]{6}$/.test(data.email_code)) return U.fieldError(form, 'email_code', t('register.code_format'));
  if (data.password.length < 8) return U.fieldError(form, 'password', t('register.short_password'));
  let res;
  try { res = await api.register(data); } catch (err) { signupError(form, err); return; }
  Object.assign(codeState, { sentTo: '', until: 0 });
  session.set({ access_token: res.access_token, user: res.user });
  await maybeStartTour(res.user);
  navigate(homeOf(res.user.role));
};

// ======================= 設定新密碼 =======================
// 管理員建立的店家帳號第一次登入時一定會到這裡（main.js 的 guard）：選自己的登入帳號（之後不能改）和密碼。
// 其他時候是一般的「修改密碼」（個人頁、店家後台上方的連結）。換完密碼，舊的登入就失效
const newPasswordFields = () => `${U.field({ name: 'new_password', label: t('password.new'), type: 'password', attrs: 'autocomplete="new-password" minlength="8"', hint: t('register.pw_rule') })}
      ${U.field({ name: 'confirm_password', label: t('password.confirm'), type: 'password', attrs: 'autocomplete="new-password" minlength="8"' })}`;
const napping = () => U.art('mascot', { pick: 'nap', cls: 'rest' });
export async function passwordPage() {
  const u = session.get()?.user;
  const pickId = !!u?.must_choose_username;
  const forced = pickId || !!u?.must_change_password;
  const back = forced ? '' : u?.role === 'customer' ? 'profile' : homeOf(u?.role);
  return U.page(`${U.plain(t(pickId ? 'setup.title' : forced ? 'password.title' : 'password.change'), { back, lang: true })}
    <form class="paper" data-form="password" novalidate>
      <p>${esc(t(pickId ? 'setup.lead' : forced ? 'password.lead_forced' : 'password.change_sub'))}</p>
      ${pickId ? U.field({ name: 'new_student_id', label: t('setup.username'), attrs: 'autocomplete="username" autocapitalize="off" spellcheck="false" maxlength="20"', hint: t('setup.username_rule') }) : ''}
      ${U.field({ name: 'current_password', label: t(pickId ? 'setup.current' : 'password.current'), type: 'password', attrs: 'autocomplete="current-password"' })}
      ${newPasswordFields()}
      ${USE_MOCK ? `<p class="hint">${esc(t('password.mock'))}</p>` : ''}
      <button type="submit" class="btn">${esc(t(forced ? 'password.submit' : 'common.save'))}</button>
      ${forced ? `<div class="pair one"><button type="button" class="link" data-action="logout">${esc(t('profile.logout'))}</button></div>` : ''}
    </form>${napping()}`);
}
// 新密碼的兩欄：長度、兩次一樣。不對就顯示錯誤並回傳 null
function readNewPassword(fd, form) {
  const next = String(fd.get('new_password') || '');
  if (next.length < 8) { U.fieldError(form, 'new_password', t('register.short_password')); return null; }
  if (next !== fd.get('confirm_password')) { U.fieldError(form, 'confirm_password', t('password.mismatch')); return null; }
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
  if (newId !== null && !/^[A-Za-z0-9]{4,20}$/.test(newId)) return U.fieldError(form, 'new_student_id', t('setup.need_username'));
  const current = String(fd.get('current_password') || '');
  if (!current) return U.fieldError(form, 'current_password', t('password.need_current'));
  const next = readNewPassword(fd, form);
  if (next === null) return;
  if (next === current) return U.fieldError(form, 'new_password', t('password.same'));
  let res;
  try {
    res = await api.changePassword(current, next, newId);
  } catch (err) {
    const [key, field] = PASSWORD_ERRORS[err.code] ?? [];
    return U.fieldError(form, field ?? 'current_password', key ? t(key) : err.message || String(err));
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
  const again = `<div class="pair one"><button type="button" class="link" data-action="forgot-again">${esc(t('forgot.no_email'))}${esc(t('forgot.again'))}</button></div>`;
  // 假資料模式沒有寄信的後端
  const body = !api.forgotPassword ? `<div class="paper"><p>${esc(t('forgot.mock'))}</p><a class="btn" href="#login">${esc(t('forgot.back'))}</a></div>`
    : forgotSent ? `<div class="paper"><h2 class="pix">${esc(t('forgot.sent_lead'))}</h2><p>${esc(t('forgot.sent_note'))}</p><a class="btn" href="#login">${esc(t('forgot.back'))}</a>${again}</div>`
    : `<form class="paper" data-form="forgot" novalidate><p>${esc(t('forgot.lead'))}</p>
        ${U.field({ name: 'account', label: t('forgot.account'), attrs: 'autocomplete="username" autocapitalize="off" spellcheck="false" maxlength="255"' })}
        <button type="submit" class="btn">${esc(t('forgot.submit'))}</button></form>`;
  return U.page(`${U.plain(t('forgot.title'), { back: 'login', lang: true })}${body}${napping()}`);
}
forms.forgot = async (fd, form) => {
  const account = String(fd.get('account') || '').trim();
  if (!account) return U.fieldError(form, 'account', t('forgot.need'));
  await api.forgotPassword(account);
  forgotSent = true;
  rerender();
};
actions['forgot-again'] = () => { forgotSent = false; rerender(); };

// ======================= 從信裡的連結設定新密碼 =======================
// #reset-<token>：連結只能用一次、30 分鐘內有效；設定好就直接登入
export async function resetPage({ token }) {
  return U.page(`${U.plain(t('reset.title'), { back: 'login', lang: true })}
    <form class="paper" data-form="reset" novalidate>
      <p>${esc(t('reset.lead'))}</p>
      <input type="hidden" name="token" value="${esc(token)}">
      ${newPasswordFields()}
      <button type="submit" class="btn">${esc(t('reset.submit'))}</button>
      <div class="pair one"><a class="link" href="#forgot">${esc(t('reset.new_link'))}</a></div>
    </form>${napping()}`);
}
forms.reset = async (fd, form) => {
  const next = readNewPassword(fd, form);
  if (next === null) return;
  let res;
  try {
    res = await api.resetPassword(String(fd.get('token')), next);
  } catch (err) {
    // 用過、過期或打錯的連結
    return U.fieldError(form, 'new_password', err.code === 'link_invalid' ? t('reset.invalid') : err.message || String(err));
  }
  // 這台裝置上原本登入的若是別人，購物車是他的
  if (session.get()?.user?.id !== res.user.id) cart.clear();
  session.set({ access_token: res.access_token, user: res.user });
  toast(t('password.done'));
  if (res.user.must_change_password || res.user.must_choose_username) { navigate('password'); return; }
  await maybeStartTour(res.user);
  navigate(homeOf(res.user.role));
};

// ======================= 首頁：成功湖邊的攤位 =======================
const home = { location: 'all', kind: 'all', sort: 'taste', q: '', list: [], eaten: new Map(), whole: false };
const FEW = 6; // 先列這麼多家，按「看全部」再列其他的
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

function shopTile(r, hits, n) {
  return `<li><a class="shop${U.takesOrders(r) ? '' : ' shut'}" href="#r-${esc(r.id)}">${U.stallArt(r)}
      <span class="plate"><b>${esc(r.name)}</b><span class="num" aria-hidden="true">${esc(U.waitText(r))}</span><span class="visually-hidden">${esc(U.waitLong(r))}</span></span>${n ? `<span class="tag num">${esc(t('home.tag', { n }))}</span>` : ''}</a>
    ${hits.length ? `<ul class="hits num" aria-label="${esc(t('home.hits', { name: r.name }))}">${hits.slice(0, 3).map((d) => `<li><a href="#item-${esc(r.id)}-${esc(d.id)}"><span>${esc(d.name)}</span><span>${unit(d.price)}</span></a></li>`).join('')}${hits.length > 3 ? `<li class="more">${esc(t('home.hits_more', { n: hits.length - 3 }))}</li>` : ''}</ul>` : ''}</li>`;
}
// 符合現在選的區域、種類和關鍵字的店
function street() {
  const q = norm(home.q.trim());
  return home.list
    .filter((r) => (home.location === 'all' || r.area === home.location) && (home.kind === 'all' || r.kinds.includes(home.kind)))
    .map((r) => [r, matchStall(r, q)])
    .filter(([, hits]) => hits);
}
function streetHtml() {
  const c = cart.get();
  const all = street();
  const rows = home.whole || home.q.trim() || all.length <= FEW + 1 ? all : all.slice(0, FEW);
  const yours = home.sort === 'taste' && rows.some(([r]) => home.eaten.has(r.id) && U.takesOrders(r));
  if (!rows.length) return `<li class="none">${esc(t('home.no_match'))}</li>`;
  return (yours ? `<li class="none yours">${esc(t('home.yours'))}</li>` : '')
    + rows.map(([r, hits]) => shopTile(r, hits, cartCount(c.stores.find((x) => x.restaurant_id === r.id)))).join('')
    + (rows.length % 2 ? `<li class="decor" aria-hidden="true">${U.art('tree', { pick: 1 })}</li>` : '')
    + (rows.length < all.length ? `<li class="none"><button type="button" class="btn alt" data-action="home-whole">${esc(t('home.whole', { n: all.length }))}</button></li>` : '');
}

export async function homePage() {
  const [list, orders] = await Promise.all([api.listRestaurants({ location: 'all', sort: home.sort === 'name' ? 'name' : 'wait' }), api.listMyOrders().catch(() => []), warmPet()]);
  const taste = byTaste(list, orders);
  home.eaten = taste.eaten;
  home.list = home.sort === 'taste' ? taste.list : list;
  const active = orders.filter(U.isActive).sort(U.byStep);
  active.forEach(tellChange);
  U.noteOrders(active);
  poll(idleRefresh, active.length ? 10000 : 30000);
  const adopt = petHome() && !petHome().pet; // 還沒養：請使用者領養
  const more = active.length - 1;
  return U.page(`${U.scene('home', { label: t('home.scene', { name: petName() }), inner: `${U.head(t('nav.home'))}
      <a class="say pix" href="#pet" style="right:min(${stage() < 2 ? 96 : 142}px,calc(100% - 215px));top:76px">${U.lines(t(adopt ? 'home.say_new' : 'home.say'))}</a>` })}
    ${active[0] ? U.passCard(active[0]) : ''}
    ${more > 0 ? `<a class="link wide" href="#orders">${esc(t('home.more_passes', { n: more }))}</a>` : ''}
    <div class="seek">
      <label class="find">${U.icon('find')}<span class="visually-hidden">${esc(t('home.search_ph'))}</span>
        <input id="home-q" type="search" data-input="home-search" value="${esc(home.q)}" placeholder="${esc(t('home.search_ph'))}" autocomplete="off"></label>
      ${U.select({ id: 'home-sort', label: t('home.sort'), input: 'home-sort', options: [['taste', 'home.by_taste'], ['wait', 'home.fastest'], ['name', 'home.by_name']].map(([v, key]) => `<option value="${v}"${v === home.sort ? ' selected' : ''}>${esc(t(key))}</option>`).join('') })}
    </div>
    <div class="tabs" role="group" aria-label="${esc(t('home.area'))}">${LOCATIONS.map(([k, key]) => `<button type="button" data-action="home-location" data-loc="${k}" aria-pressed="${home.location === k}">${esc(t(key))}</button>`).join('')}</div>
    <div class="tabs kinds" role="group" aria-label="${esc(t('home.kind'))}">${['all', ...KINDS].map((k) => `<button type="button" data-action="home-kind" data-kind="${k}" aria-pressed="${home.kind === k}">${esc(t(`home.kind_${k}`))}</button>`).join('')}</div>
    <ul class="street" id="street">${streetHtml()}</ul>
    <p class="fine">${esc(t('prices.note'))}</p>`, { bottom: U.cartBar() + U.tabs('home') });
}
actions['home-location'] = (d) => { home.location = d.loc; home.whole = false; rerender(); };
actions['home-kind'] = (d) => { home.kind = d.kind; home.whole = false; rerender(); };
actions['home-whole'] = () => { home.whole = true; rerender(); };
// 對話裡的「看全部」
actions['all-stalls'] = () => { Object.assign(home, { location: 'all', kind: 'all', q: '', whole: true }); navigate('home'); };
inputs['home-sort'] = (el) => { home.sort = el.value; rerender(); };
let searchTimer;
inputs['home-search'] = (el) => {
  home.q = el.value;
  document.getElementById('street').innerHTML = streetHtml();
  paint(); // 新的攤位要補圖
  // 打完字停一下再唸結果，不要每個字都唸
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    const n = document.querySelectorAll('#street .shop').length;
    announce(n ? t('a11y.search_found', { n }) : t('home.no_match'));
  }, 700);
};

// ======================= 攤位：菜單 =======================
// 整份菜單在同一頁，遮雨棚下面的分類列跟著捲動換（看到哪一類就標哪一類）
const spy = {}; // rid → 現在看到的分類
let aboutOpen = ''; // 哪一家的介紹是打開的
document.addEventListener('toggle', (ev) => { if (ev.target.matches?.('.about')) aboutOpen = ev.target.open ? ev.target.dataset.rid : ''; }, true);

// 攤位頁的返回：從對話點進來的回到對話，其他的回攤位列表。
// 中間去看了餐點、購物車或團購再回來，還是照原本進來的地方
let stallBack = 'home';
export async function restaurantPage({ rid }) {
  if (!/^(r-|item-|cart$|group-)/.test(cameFrom() ?? '')) stallBack = cameFrom() === 'chat' ? 'chat' : 'home';
  let gm = groupMode.at(rid);
  const [r, menu, wait, group] = await Promise.all([
    api.getRestaurant(rid), api.getMenu(rid), api.getWaitEstimate(rid), gm ? api.groups.get(gm.code).catch(() => null) : null, warmPet(),
  ]);
  if (gm && group && group.status !== 'open') { groupMode.clear(); gm = null; } // 團購已經送出或取消了
  const canOrder = U.takesOrders(r);
  const all = menu.categories.flatMap((c) => c.items);
  // 飲食篩選：這家有任何品項標了飲食標示才出現；篩選條件存在這台裝置上
  const tagged = all.some((i) => D.tagsOf(i).length);
  const f = D.getFilter();
  const filters = tagged ? Number(!!f.veg) + Number(f.no_spicy) + f.avoid.length : 0;
  // 已經點的：購物車裡這家的（別家的不影響這頁）；正在幫團購點的話是自己在團購裡的
  const mine = gm ? myLines(group) : cart.store(rid)?.items ?? [];
  menuCache[rid] = { r, items: all };
  if (canOrder) {
    poll(async () => {
      const el = document.getElementById('wait-slot');
      if (el) el.textContent = U.waitText(r, await api.getWaitEstimate(rid));
    }, 30000);
  }
  const cat = menu.categories.some((c) => c.id === spy[rid]) ? spy[rid] : menu.categories[0]?.id;
  const sections = menu.categories.map((c) => {
    const items = filters ? c.items.filter((i) => D.matches(i, f)) : c.items;
    return `<section class="sec" data-sec="${esc(c.id)}"><h2 class="pix">${esc(c.name)}</h2>${items.length
      ? `<ul class="shelf">${items.map((i) => dishTile(r, i, mine)).join('')}${items.length % 2 ? `<li class="spare" aria-hidden="true">${U.art('pot')}</li>` : ''}</ul>`
      : `<p class="none">${esc(t(c.items.length ? 'diet.f.none' : 'menu.empty'))}</p>`}</section>`;
  }).join('');
  const buttons = [
    canOrder && !gm && session.get()?.user?.role === 'customer' && `<button type="button" class="btn alt" data-action="group-start" data-rid="${esc(rid)}">${U.icon('group')}${esc(t('stall.group'))}</button>`,
    tagged && `<button type="button" class="btn alt${filters ? ' on' : ''}" data-action="diet-open" aria-haspopup="dialog">${U.icon('filter')}${esc(filters ? t('diet.f.on', { n: filters }) : t('diet.f.button'))}</button>`,
  ].filter(Boolean);
  const n = cartCount({ items: mine });
  const photo = [r.cover_image_url, r.image_url].find(U.hasPhoto);
  return U.page(`${U.scene('stall', { label: t('stall.scene', { name: petName(), stall: r.name, wait: U.waitLong(r, wait) }), args: { id: r.id, name: r.name, ahead: wait.queue_count, shut: !canOrder }, inner: U.head(r.name, { back: stallBack }) })}
    <div class="info"><b class="num" id="wait-slot">${esc(canOrder ? U.waitText(r, wait) : t(r.is_open ? 'stall.paused' : 'stall.closed'))}</b><span>${esc(r.location_detail || r.location)}</span></div>
    ${gm ? `<div class="mode"><p>${esc(t('group.short_for', { code: gm.code }))}</p><button type="button" class="link" data-action="group-mode-off">${esc(t('group.mode_off'))}</button></div>` : ''}
    ${buttons.length ? `<div class="two">${buttons.join('')}</div>` : ''}${filters && f.avoid.length ? `<p class="hint">${esc(t('diet.f.unmarked'))}</p>` : ''}
    <details class="about" data-rid="${esc(rid)}"${aboutOpen === String(rid) || !all.length ? ' open' : ''}><summary>${esc(t('stall.about'))}${U.icon('down', 12)}</summary>
      ${photo ? `<img src="${esc(photo)}" alt="${esc(r.name)}" loading="lazy">` : ''}
      ${r.description ? `<p>${esc(r.description)}</p>` : ''}<p>${esc(r.opening_hours_label)}</p></details>
    <div class="stick">${U.eave(r.id, r.name)}${menu.categories.length > 1 ? `<nav class="cats" aria-label="${esc(t('a11y.menu_categories'))}">${menu.categories.map((c) => `<button type="button" data-action="menu-category" data-cat="${esc(c.id)}"${c.id === cat ? ' aria-current="true"' : ''}>${esc(c.name)}</button>`).join('')}</nav>` : ''}</div>
    ${sections || `<p class="none">${esc(t('menu.empty'))}</p>`}
    <p class="fine">${esc(t('prices.note'))}</p>`, {
    look: 'inside',
    bottom: gm ? `<a class="cartbar" href="#group-${esc(gm.code)}">${U.icon('group')}<b class="num">${esc(t('group.bar', { n }))}</b>${U.price(cartTotal({ items: mine }))}</a>` : U.cartBar(),
  });
}
// 架子上的一樣餐點。＋ 加的是預設規格，要選口味就點照片進去。
// 飲食標示（辣、含花生……）一定要在這裡看得到：按＋的人不會經過餐點頁
function dishTile(r, i, mine) {
  const gone = i.is_sold_out || i.is_available === false;
  const qty = mine.find(isDefaultLine(i))?.qty ?? 0;
  const all = mine.filter((l) => l.menu_item_id === i.id).reduce((sum, l) => sum + l.qty, 0);
  const data = { rid: r.id, iid: i.id };
  const tags = D.tagsOf(i);
  const buy = gone ? `<span class="gone">${esc(t('menu.sold_out'))}</span>`
    : !U.takesOrders(r) ? ''
    : qty ? U.stepper({ qty, name: i.name, action: 'quick-add', data })
    : `<button type="button" class="add" data-action="quick-add" data-rid="${esc(r.id)}" data-iid="${esc(i.id)}" data-delta="1" aria-label="${esc(t('menu.quick_add', { name: i.name }))}">${U.icon('plus')}</button>`;
  return `<li class="dish${gone ? ' out' : ''}"><a href="#item-${esc(r.id)}-${esc(i.id)}">${U.shot(i.image_url)}<b>${esc(i.name)}</b>${tags.length ? `<span class="marks"><span class="visually-hidden">${esc(t('diet.label'))}</span>${esc(D.tagsText(tags))}</span>` : ''}${all > qty ? `<span class="marks num">${esc(t('menu.in_cart', { n: all }))}</span>` : ''}</a>
    <div class="buy"><span class="pix num">${unit(i.price)}</span>${buy}</div></li>`;
}

const stickBottom = () => document.querySelector('.stick')?.getBoundingClientRect().height ?? 0;
// 標出現在的分類；分類列太長時把它捲到看得見的地方
function markCategory(id) {
  const nav = document.querySelector('.cats');
  if (!nav) return;
  for (const b of nav.children) {
    if (b.dataset.cat !== id) { b.removeAttribute('aria-current'); continue; }
    b.setAttribute('aria-current', 'true');
    nav.scrollLeft = b.offsetLeft - nav.offsetLeft - 60;
  }
}
onRender(() => { const on = document.querySelector('.cats [aria-current]'); if (on) markCategory(on.dataset.cat); });
let chosen = 0; // 按了分類之後，捲到定位以前不要跟著換
addEventListener('scroll', () => {
  const secs = [...document.querySelectorAll('[data-sec]')];
  if (!secs.length || Date.now() < chosen) return;
  const line = stickBottom() + 24;
  const end = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4;
  const now = end ? secs.at(-1) : secs.findLast((x) => x.getBoundingClientRect().top <= line) ?? secs[0];
  const rid = document.querySelector('.about')?.dataset.rid;
  if (spy[rid] === now.dataset.sec) return;
  spy[rid] = now.dataset.sec;
  markCategory(now.dataset.sec);
}, { passive: true });
actions['menu-category'] = (d, el) => {
  const sec = [...document.querySelectorAll('[data-sec]')].find((x) => x.dataset.sec === d.cat);
  spy[document.querySelector('.about').dataset.rid] = d.cat;
  markCategory(d.cat);
  chosen = Date.now() + 700;
  window.scrollTo({ top: window.scrollY + sec.getBoundingClientRect().top - stickBottom() + 6, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  announce(t('a11y.category_items', { name: el.textContent.trim(), n: sec.querySelectorAll('.dish').length }));
};

// 飲食篩選：從下面滑出來的面板
actions['diet-open'] = () => {
  const f = D.getFilter();
  const veg = (value, key) => U.option({ id: `diet-veg-${value || 'any'}`, name: 'veg', value, on: f.veg === value, text: esc(t(key)) });
  const check = (name, value, on, key) => U.option({ type: 'checkbox', id: `diet-${name}-${value}`, name, value, on, text: esc(t(key)) });
  openModal(`<form class="sheet" data-form="diet-filter" role="dialog" aria-modal="true" aria-labelledby="diet-title">
    <header><h2 class="pix" id="diet-title">${esc(t('diet.f.title'))}</h2><button type="button" class="back" data-action="modal-close" aria-label="${esc(t('common.close'))}">${U.icon('close')}</button></header>
    <fieldset class="group"><legend><b>${esc(t('diet.f.veg'))}</b></legend><div class="opts">${veg('', 'diet.f.veg_any')}${veg('vegetarian', 'diet.f.veg_vegetarian')}${veg('vegan', 'diet.f.veg_vegan')}</div></fieldset>
    <fieldset class="group"><legend><b>${esc(t('diet.f.spicy'))}</b></legend><div class="opts">${check('no_spicy', '1', f.no_spicy, 'diet.f.no_spicy')}</div></fieldset>
    <fieldset class="group"><legend><b>${esc(t('diet.f.avoid'))}</b></legend><div class="opts">${D.ALLERGENS.map((x) => check('avoid', x, f.avoid.includes(x), `diet.name.${x}`)).join('')}</div></fieldset>
    <p class="hint">${esc(t('diet.f.disclaimer'))}</p>
    <div class="two"><button type="button" class="btn alt" data-action="diet-clear"${D.filterOn(f) ? '' : ' disabled'}>${esc(t('diet.f.clear'))}</button><button type="submit" class="btn">${esc(t('diet.f.apply'))}</button></div>
  </form>`);
};
forms['diet-filter'] = async (fd) => {
  D.setFilter({ veg: String(fd.get('veg') || ''), no_spicy: fd.get('no_spicy') === '1', avoid: D.ALLERGENS.filter((x) => fd.getAll('avoid').includes(x)) });
  closeModal();
  await afterDietChange();
};
actions['diet-clear'] = async () => {
  D.setFilter({ veg: '', no_spicy: false, avoid: [] });
  closeModal();
  await afterDietChange();
};
// 重畫後唸出結果：「已套用篩選，有 3 項符合」
async function afterDietChange() {
  await rerender();
  if (!document.getElementById('app').contains(document.activeElement)) document.querySelector('[data-action="diet-open"]')?.focus({ preventScroll: true });
  const n = document.querySelectorAll('.dish').length;
  announce(t(D.filterOn(D.getFilter()) ? 'diet.f.shown' : 'diet.f.all_shown', { n }));
}
// 菜單卡片上直接加減：用預設規格（每個必選群組的第一個選項，跟品項頁一打開的預設一樣；選填的都不選），
// 加減的是購物車裡「預設規格、沒備註」的那一行。要換規格或寫備註就點卡片進品項頁，那會是另外一行
const menuCache = {}; // rid → { r, items }：攤位頁載入時記下，加減時不用再打 API
export const sameIds = (a, b) => [...a].sort().join() === [...b].sort().join();
const isDefaultLine = (item) => (l) => l.menu_item_id === item.id && !l.note && sameIds(l.option_ids || [], defaultChoices(item).map((x) => x.id));
export const newLineId = () => Math.random().toString(36).slice(2, 10);
function defaultLine(item) {
  const chosen = defaultChoices(item);
  return {
    line_id: newLineId(), menu_item_id: item.id, name: item.name,
    option_ids: chosen.map((x) => x.id), options_label: C.optionsText(chosen.map((x) => x.label)),
    unit_price: item.price + chosen.reduce((s, x) => s + x.price_delta, 0), qty: 0, note: '',
  };
}
actions['quick-add'] = async (d) => {
  const cached = menuCache[d.rid];
  const { r, item } = cached ? { r: cached.r, item: cached.items.find((i) => i.id === d.iid) } : await loadItem(d.rid, d.iid);
  if (!item) return;
  const delta = Number(d.delta);
  const gm = groupMode.at(r.id);
  if (gm) {
    // 正在幫團購點：改的是自己在團購裡的那一行
    const qty = await changeInGroup(gm, { ...defaultLine(item), qty: delta });
    if (qty === null) return;
    await rerender();
    keepOnDish(d.iid);
    announce(qty ? t('group.line_qty', { name: item.name, n: qty }) : t('group.line_removed', { name: item.name }));
    return;
  }
  const items = [...(cart.store(r.id)?.items ?? [])];
  let line = items.find(isDefaultLine(item));
  if (!line) {
    if (delta < 0) return;
    if (!(r.is_open && r.is_accepting_orders) || item.is_sold_out || item.is_available === false) return;
    line = defaultLine(item);
    items.push(line);
  }
  line.qty = Math.max(0, Math.min(20, line.qty + delta));
  cart.setStore(r.id, r.name, items.filter((i) => i.qty > 0), { front: delta > 0 });
  await rerender();
  keepOnDish(d.iid);
  announce(cartSaid(item.name, line.qty));
};
// 加減鈕換成別的按鈕（0 份時是「＋」）：焦點留在這個品項上
function keepOnDish(iid) {
  if (document.getElementById('app').contains(document.activeElement)) return;
  document.querySelector(`[data-action="quick-add"][data-iid="${CSS.escape(iid)}"][data-delta="1"]`)?.focus({ preventScroll: true });
}
// 「炭烤雞腿飯 2 份，購物車共 3 份」／「已移除炭烤雞腿飯，購物車共 1 份」
const cartSaid = (name, qty) => {
  const total = cartCount(cart.get());
  return qty > 0 ? t('a11y.cart_line', { name, qty, n: total }) : t('a11y.cart_removed', { name, n: total });
};

// ======================= 一個品項：選口味、加入購物車 =======================
const itemDraft = {}; // `${rid}/${iid}` → { sel: { groupId: [choiceId] }, qty, note }
const forgetDrafts = () => Object.keys(itemDraft).forEach((key) => delete itemDraft[key]);
const NOTE_MAX = 60;

async function loadItem(rid, iid) {
  const [r, menu] = await Promise.all([api.getRestaurant(rid), api.getMenu(rid)]);
  const item = menu.categories.flatMap((c) => c.items).find((i) => i.id === iid);
  return { r, item };
}
// 店家可能剛改過規格，所以每次都照現在的菜單對一次：不在的拿掉，必選卻沒選到的補第一個
function draftFor(key, item) {
  const d = (itemDraft[key] ??= { sel: {}, qty: 1, note: '' });
  d.sel = Object.fromEntries(item.option_groups.map((g) => {
    const kept = (d.sel[g.id] ?? []).filter((id) => g.choices.some((c) => c.id === id)).slice(0, g.max_select);
    return [g.id, kept.length || !g.required ? kept : [g.choices[0].id]];
  }));
  return d;
}
function unitPrice(item, d) {
  return item.price + item.option_groups.flatMap((g) => g.choices.filter((c) => d.sel[g.id].includes(c.id))).reduce((s, c) => s + c.price_delta, 0);
}

export async function itemPage({ rid, iid }) {
  const [{ r, item }] = await Promise.all([loadItem(rid, iid), warmPet()]);
  if (!item) return U.page(`${U.plain(t('item.title'), { back: `r-${rid}` })}${U.empty('sit', t('common.not_found'), `<a class="btn" href="#r-${esc(rid)}">${esc(t('pass.back_to_stall'))}</a>`)}`);
  const key = `${rid}/${iid}`;
  const d = draftFor(key, item);
  const sold = item.is_sold_out || !item.is_available;
  const canOrder = U.takesOrders(r) && !sold;
  const gm = groupMode.at(rid);
  const tags = D.tagsOf(item);
  const price = unitPrice(item, d);
  const groups = item.option_groups.map((g) => `<fieldset class="group ogroup"${canOrder ? '' : ' disabled'}>
      <legend><b>${esc(g.name)}</b><span>${esc(g.required ? t('item.required') : t('item.up_to', { n: g.max_select }))}</span></legend>
      <div class="opts">${g.choices.map((c) => U.option({
        type: g.required ? 'radio' : 'checkbox', id: `opt-${g.id}-${c.id}`, name: `opt-${g.id}`, value: c.id, on: d.sel[g.id].includes(c.id), input: 'pick-option',
        data: { key, group: g.id, max: g.max_select, required: g.required ? 1 : 0 }, text: `${esc(c.label)}${c.price_delta ? `<small class="num">+${unit(c.price_delta)}</small>` : ''}`,
      })).join('')}</div></fieldset>`).join('');
  return U.page(`${U.scene('item', { args: { id: r.id, name: r.name }, inner: `<header class="hd"><a class="back" href="#r-${esc(rid)}" aria-label="${esc(t('a11y.back'))}">${U.icon('back')}</a></header>
      ${U.shot(item.image_url, { cls: 'large', text: t('item.photo') })}${U.art('paws', { cls: 'paws' })}` })}
    <div class="sheetish"><h1 class="big pix">${esc(item.name)}</h1>${item.description ? `<p>${esc(item.description)}</p>` : ''}
      <div class="facts"><span class="num">${esc(t('item.prep', { n: item.prep_minutes }))}</span>${tags.map((x) => `<span class="mark">${esc(D.tagText(x))}</span>`).join('')}</div>
      ${tags.length ? `<p class="hint">${esc(t('diet.disclaimer'))}</p>` : ''}
      ${groups}
      <div class="group"><label for="f-note"><b>${esc(t('item.note'))}</b><span>${esc(t('item.note_optional'))}</span></label>
        <div class="in"><input id="f-note" name="note" maxlength="${NOTE_MAX}" autocomplete="off" placeholder="${esc(t('item.note_ph'))}" data-input="item-note" data-key="${esc(key)}" value="${esc(d.note)}"${canOrder ? '' : ' disabled'}></div></div>
      ${canOrder ? U.gift([{ food: item.food, unit_price: price, qty: d.qty }]) : ''}</div>`, {
    look: 'inside',
    bottom: U.dock(canOrder
      ? `${U.stepper({ qty: d.qty, name: item.name, action: 'item-qty', data: { key }, min: 1 })}<button type="button" class="btn" data-action="add-to-cart" data-rid="${esc(rid)}" data-iid="${esc(iid)}">${esc(t(gm ? 'group.add_to_group' : 'item.add'))} ${U.price(price * d.qty)}</button>`
      : `<p>${esc(t(sold ? 'item.sold_out_hint' : r.is_open ? 'item.closed_hint' : 'wait.closed'))}</p>`),
  });
}
inputs['pick-option'] = (el) => {
  const { key, group, max, required } = el.dataset;
  const { sel } = itemDraft[key];
  const cur = sel[group];
  if (required === '1' || (el.checked && max === '1')) sel[group] = el.checked ? [el.value] : cur; // 只能選一個：換成新的
  else if (!el.checked) sel[group] = cur.filter((x) => x !== el.value);
  else if (cur.length < Number(max)) sel[group] = [...cur, el.value];
  else { el.checked = false; toast(t('item.max_reached', { n: max })); return; }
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
};
// 加的時候按鈕先停用：連按兩下（就算途中重畫了頁面）不能加兩次
let adding = false;
actions['add-to-cart'] = async (d, el) => {
  if (adding) return;
  adding = true;
  el.disabled = true;
  el.setAttribute('aria-busy', 'true');
  try { await addDraft(d); } finally { adding = false; if (el.isConnected) { el.disabled = false; el.removeAttribute('aria-busy'); } }
};
async function addDraft(d) {
  const { r, item } = await loadItem(d.rid, d.iid);
  if (!item) { rerender(); return; } // 剛剛下架了
  const key = `${d.rid}/${d.iid}`;
  if (!itemDraft[key]) return; // 已經加好了，正在換頁
  const draft = draftFor(key, item);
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
}

// ======================= 購物車：依店家分組，每家各自結帳 =======================
// 購物車可以同時放好幾家；一張訂單仍然只限一家，所以每家有自己的取餐時間和「結帳這家」，
// 結完一家（付款後）只清掉那一家，其他家留在購物車
const checkouts = {}; // rid → { pickup_type, pickup_time, hours }
export const checkoutOf = (rid) => (checkouts[rid] ??= { pickup_type: 'asap', pickup_time: null, hours: [] });

// 預約時段的下拉選單：依日期分組（今天／明天），每 15 分鐘一個
function slotSelect(rid, slots, selected, hours) {
  if (!slots.length) return `<p class="hint">${esc(t('cart.no_slots', { hours: hoursText(hours) }))}</p>`;
  const days = [];
  for (const s of slots) {
    const day = new Date(s).toDateString();
    if (days.at(-1)?.day !== day) days.push({ day, label: C.dayLabel(s), slots: [] });
    days.at(-1).slots.push(s);
  }
  const options = days.map((g) => `<optgroup label="${esc(g.label)}">${g.slots.map((s) => `<option value="${esc(s)}"${s === selected ? ' selected' : ''}>${esc(C.pickupText(s))}</option>`).join('')}</optgroup>`).join('');
  return `${U.select({ id: `pickup-slot-${rid}`, label: t('cart.slot'), input: 'pickup-slot', data: { rid }, options, cls: 'slot-pick' })}
    <p class="hint">${esc(hours.length ? t('cart.slot_rule_hours', { hours: hoursText(hours) }) : t('cart.slot_rule'))}</p>`;
}

// 一家店一張帳單：品項、取餐時間、結帳這家
function bill(g, r, wait) {
  const rid = g.restaurant_id;
  const co = checkoutOf(rid);
  const name = r?.name || g.restaurant_name;
  const line = (l) => `<li><div><b>${esc(l.name)}</b>${[l.options_label, l.note && t('cart.note_prefix') + l.note].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('')}<span class="num">${unit(l.unit_price)}</span></div>
    ${U.stepper({ qty: l.qty, name: l.name, action: 'cart-qty', data: { rid, line: l.line_id } })}</li>`;
  const top = `${U.eave(rid, name)}<h2><a href="#r-${esc(rid)}">${esc(name)}</a></h2><ul class="linelist">${g.items.map(line).join('')}</ul>`;
  if (!r) return `<section class="bill">${top}<p class="err">${esc(t('cart.store_missing'))}</p></section>`;
  const open = U.takesOrders(r);
  // 店家的可預約時段（沒設＝全天）；結帳時也要用，所以記在這家的 checkout
  co.hours = r.pickup_hours || [];
  const slots = pickupSlots(Date.now(), co.hours);
  if (!r.allow_scheduled_pickup && co.pickup_type === 'scheduled') Object.assign(co, { pickup_type: 'asap', pickup_time: null });
  const scheduled = co.pickup_type === 'scheduled';
  if (scheduled && !slots.includes(co.pickup_time)) co.pickup_time = slots[0] ?? null;
  const way = (type, on, text) => U.option({ id: `pickup-${type}-${rid}`, name: `pickup-${rid}`, value: type, on, text: `<span class="num">${esc(text)}</span>`, input: 'pickup-type', data: { rid } });
  const pickup = open ? `<fieldset class="group ogroup"><legend><b>${esc(t('cart.pickup_time'))}</b></legend>
      <div class="opts">${way('asap', !scheduled, wait ? t('cart.soonest', { time: hhmm(wait.estimated_ready_at) }) : t('cart.soonest_plain'))}${r.allow_scheduled_pickup ? way('scheduled', scheduled, t('cart.book')) : ''}</div>
      ${scheduled ? slotSelect(rid, slots, co.pickup_time, co.hours) : ''}${r.allow_scheduled_pickup ? '' : `<p class="hint">${esc(t('cart.no_booking'))}</p>`}
    </fieldset>` : `<p class="err">${esc(t('cart.store_closed'))}</p>`;
  return `<section class="bill">${top}${pickup}
    <button type="button" class="btn" data-action="checkout" data-rid="${esc(rid)}"${open ? '' : ' disabled'}>${esc(t('cart.checkout_store'))} ${U.price(cartTotal(g))}</button></section>`;
}

export async function cartPage() {
  const c = cart.get();
  const back = c.stores[0] ? `r-${c.stores[0].restaurant_id}` : 'home';
  if (!c.stores.length) {
    await warmPet();
    return U.page(`${U.plain(t('cart.title'), { back })}${U.empty('sit', t('cart.empty_say'), `<a class="btn" href="#home">${esc(t('cart.browse'))}</a>`)}`);
  }
  // 每家的店家資料和等候時間一起抓；某一家抓不到（被刪掉了）不影響其他家
  const info = await Promise.all(c.stores.map((g) => Promise.all([
    api.getRestaurant(g.restaurant_id).catch(() => null),
    api.getWaitEstimate(g.restaurant_id).catch(() => null),
  ])));
  return U.page(`${U.plain(t('cart.title'), { back })}
    ${c.stores.length > 1 ? `<p class="lead">${esc(t('cart.lead'))}</p>` : ''}
    ${c.stores.map((g, i) => bill(g, ...info[i])).join('')}`);
}
actions['cart-qty'] = async (d) => {
  const g = cart.store(d.rid);
  const line = g?.items.find((i) => i.line_id === d.line);
  if (!line) { rerender(); return; }
  line.qty = Math.max(0, Math.min(20, line.qty + Number(d.delta)));
  cart.setStore(g.restaurant_id, g.restaurant_name, g.items.filter((i) => i.qty > 0));
  await rerender();
  // 這一行被刪掉了：焦點放回頁面標題，不要掉到頁面外面
  U.keepFocus();
  announce(cartSaid(line.name, line.qty));
};
inputs['pickup-type'] = (el) => {
  const co = checkoutOf(el.dataset.rid);
  co.pickup_type = el.value;
  if (el.value === 'asap') co.pickup_time = null;
  rerender();
};
inputs['pickup-slot'] = (el) => { checkoutOf(el.dataset.rid).pickup_time = el.value; };
// 送出這一家的訂單（一張訂單一家店），還沒付款。購物車裡沒有這家了就回傳 null。AI 點餐（js/confirm.js）也用這個
export async function placeOrder(rid) {
  const co = checkoutOf(rid);
  // 在這頁停太久，選的時段可能已經不到 30 分鐘後了：請顧客重選
  if (co.pickup_type === 'scheduled' && !slotAllowed(co.pickup_time, Date.now(), co.hours)) {
    // 沒有時段可選（店家今天、明天的可預約時段都過了）時另外說
    throw problem(co.pickup_time ? 'cart.slot_expired' : 'cart.no_slot_toast');
  }
  const g = cart.store(rid);
  if (!g) return null;
  const pickup_time = co.pickup_type === 'scheduled' ? co.pickup_time : null;
  const order = await api.createOrder({
    key: cart.orderKey(g.restaurant_id, pickup_time),
    restaurant_id: g.restaurant_id,
    items: g.items.map((i) => ({ menu_item_id: i.menu_item_id, qty: i.qty, option_ids: i.option_ids, note: i.note })),
    pickup_type: co.pickup_type,
    pickup_time,
  });
  delete checkouts[rid];
  if (order.total !== cartTotal(g)) {
    repriced[order.id] = cartTotal(g);
    order.repriced = true;
  }
  return order;
}
actions.checkout = async (d, el) => {
  el.disabled = true;
  el.setAttribute('aria-busy', 'true');
  try {
    const order = await placeOrder(d.rid);
    if (order) navigate(`pay-${order.id}`);
    else rerender();
  } catch (err) {
    if (!err.key?.startsWith('cart.')) throw err;
    toast(err.message);
    rerender();
  } finally { if (el.isConnected) { el.disabled = false; el.removeAttribute('aria-busy'); } }
};

// ======================= 付款 =======================
const payState = { method: 'line_pay' };
const repriced = {}; // 訂單 → 購物車寫的金額。放進購物車之後店家改了價格，付款頁要說
export async function payPage({ oid }) {
  const [o, methods] = await Promise.all([api.getOrder(oid), api.listPaymentMethods()]);
  if (o.status !== 'pending_payment') { redirect(`order-${oid}`); return ''; }
  if (!methods.some((m) => m.method === payState.method)) payState.method = methods[0].method;
  const way = methods.find((m) => m.method === payState.method);
  return U.page(`${U.plain(t('pay.title'), { back: `order-${o.id}` })}
    <section class="tick"><div class="top"><div><span>${esc(t('pay.amount_due'))}</span><b class="huge pix num">${money(o.total)}</b></div></div><div class="perf"></div>
      <dl class="num">${orderLines(o)}<div><dt>${esc(o.restaurant_name)}</dt><dd class="wrap">${esc(readyAt(o))}</dd></div></dl></section>
    ${repriced[oid] && repriced[oid] !== o.total ? `<p class="lead err" role="alert">${esc(t('pay.repriced', { before: money(repriced[oid]), now: money(o.total) }))}</p>` : ''}
    ${['failed', 'expired'].includes(o.payment_attempt) ? `<p class="lead err" role="alert">${esc(t('pay.retry_note'))}</p>` : ''}
    <fieldset class="ways"><legend class="pix">${esc(t('pay.choose'))}</legend>${methods.map((m) => U.option({ id: `pay-${m.method}`, name: 'method', value: m.method, on: m === way, text: esc(m.label), input: 'pick-method' })).join('')}</fieldset>
    <p class="hint">${esc(t('pay.unpaid_note'))}</p>`, {
    bottom: U.dock(`<button type="button" class="btn" data-action="pay" data-oid="${esc(oid)}" data-rid="${esc(o.restaurant_id)}"><span>${esc(t('pay.now'))}</span> ${U.price(o.total)}</button>${way.hint ? `<p>${esc(way.hint)}</p>` : ''}`, 'tall'),
  });
}
inputs['pick-method'] = (el) => { payState.method = el.value; rerender(); };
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
    // 線上付款：到付款頁（LINE Pay、站內的 Apple Pay 頁或後端的模擬付款頁），付完會被導回這張單的取餐券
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

// ======================= 付款完成 =======================
// 付款完回到 #paid-…（後端 app/payments/router.py 也是導到這裡）：直接看訂單狀態，用提示說付款成功
export async function paidPage({ oid }) {
  redirect(`order-${oid}`);
  toast(t('paid.title'));
  return '';
}

// ======================= 訂單狀態 =======================
const readyAt = (o) => (o.pickup_type === 'scheduled' && o.pickup_time ? t('order.booked_for', { time: C.pickupText(o.pickup_time) }) : t('order.at', { time: hhmm(o.estimated_ready_at) }));
const orderLines = (o) => o.items.map((i) => `<div><dt>${esc(i.name)} × ${esc(i.qty)}${[i.for_name, i.options_label, i.note].filter(Boolean).map((x) => `<small>${esc(x)}</small>`).join('')}</dt><dd>${unit(i.subtotal ?? i.unit_price * i.qty)}</dd></div>`).join('');

// 一步一句：要不要出發、去哪裡拿、錢怎麼了
function orderSays(o, st) {
  const both = (...lines) => lines.filter(Boolean).join(t('fmt.sentence_sep'));
  if (st === 0 || st === 1) return both(t(st ? 'order.line.cooking' : 'order.line.waiting', { at: readyAt(o) }), o.queue_ahead && t('order.line.ahead', { n: o.queue_ahead }));
  if (st === 2) return both(t('order.line.ready', { place: o.restaurant_location }), t('order.line.hold'));
  if (st === 4) return o.payment_status === 'refunded' ? t('order.line.refunded', { amount: money(o.total) }) : t(o.payment_status === 'paid' ? 'pass.cancel_msg' : 'order.line.not_charged');
  return t(st < 0 ? 'order.line.unpaid' : 'order.line.done');
}
// 對話框跟著熊貓：牠的大小（四個階段）和走到哪裡都不一樣
function orderBubble(st) {
  const size = stage();
  const top = st === 1 ? [136, 128, 118, 82][size] : Math.max(58, [120, 118, 104, 60][size] - (st === 4 ? 16 : 0));
  const tail = { '-1': 100, 0: 100, 1: 130, 2: 118, 3: 96, 4: 86 }[st];
  const key = { '-1': 'unpaid', 0: 'waiting', 1: 'cooking', 2: 'ready', 3: 'done', 4: 'cancelled' }[st];
  return `<p class="say pix at" style="--tail:${tail}px;left:${st === 3 ? 40 : 16}px;top:${top}px">${esc(t(`order.say.${key}`))}</p>`;
}
// 團購的單：每個人的飼料歸自己，所以只算自己點的（單上寫的是名字，要問團購「我」叫什麼）
const groupName = {};
async function ownItems(o) {
  if (!o.group_code) return o.items;
  groupName[o.group_code] ??= (await api.groups.get(o.group_code).catch(() => null))?.members.find((m) => m.is_me)?.name;
  return o.items.filter((i) => !i.for_name || i.for_name === groupName[o.group_code]);
}

export async function orderStatusPage({ oid }) {
  const [o] = await Promise.all([api.getOrder(oid), warmPet()]);
  tellChange(o);
  U.noteOrder(o);
  const st = U.stepOf(o);
  const live = st < 3;
  if (live) poll(idleRefresh, 6000);
  const own = st >= 0 && st < 4 ? await ownItems(o) : [];
  const when = { 0: o.created_at, ...Object.fromEntries(o.status_history.map((h) => [U.stepOf({ ...o, ...h }), h.at]).reverse()) }; // 每一步第一次到的時間
  const steps = st >= 0 && st < 4 ? `<ol class="steps">${[0, 1, 2, 3].map((i) => `<li class="${i < st ? 'past' : i === st ? 'now' : ''}"${i === st ? ' aria-current="step"' : ''}>${esc(U.stepName(i))}${i <= st && when[i] ? `<time class="num">${hhmm(when[i])}</time>` : ''}</li>`).join('')}</ol>` : '';
  const foot = st < 0 ? `<a class="btn" href="#pay-${esc(o.id)}">${esc(t('orders.pay_now'))} ${U.price(o.total)}</a>`
    : st === 4 && o.restaurant_id ? `<a class="btn alt" href="#r-${esc(o.restaurant_id)}">${esc(t('pass.back_to_stall'))}</a>` : '';
  return U.page(`${U.scene('order', { label: t('order.scene', { name: petName(), stall: o.restaurant_name, status: U.stepName(st) }), args: { oid: o.id, st, id: o.restaurant_id, name: o.restaurant_name }, inner: U.head(o.restaurant_name, { back: 'orders' }) + orderBubble(st) })}
    <div class="band s${st}"><h2 class="pix">${esc(U.stepName(st))}</h2><p class="num">${esc(orderSays(o, st))}</p></div>
    ${steps}
    <section class="tick${st === 4 ? ' void' : ''}"><div class="top"><span class="code pix">${esc(o.pickup_number)}</span><div><b>${esc(t('order.pickup_number'))}</b><span>${esc(t(st < 0 ? 'order.valid_later' : st === 4 ? 'order.void' : 'order.show'))}</span></div></div>
      <div class="perf"></div>
      <dl class="num">${orderLines(o)}<div class="sum"><dt>${esc(t('cart.total'))}</dt><dd>${money(o.total)}</dd></div>
        <div><dt>${esc(t('order.payment'))}</dt><dd class="wrap">${esc(st < 0 ? t('pay.method.null') : C.paymentText(o))}</dd></div>
        <div><dt>${esc(t('order.place'))}</dt><dd class="wrap">${esc(o.restaurant_location)}</dd></div></dl></section>
    ${foot ? `<div class="foot">${foot}</div>` : U.gift(own, st === 3)}
    ${live ? `<p class="fine num" data-tick>${esc(t('pass.updated', { time: C.hhmmss() }))}</p>` : ''}`, { bottom: U.tabs('orders') });
}

// ======================= 訂單 =======================
export async function ordersPage() {
  const [orders, groups] = await Promise.all([api.listMyOrders(), groupsSection()]);
  const active = orders.filter(U.isActive).sort(U.byStep);
  const past = orders.filter((o) => !U.isActive(o));
  active.forEach(tellChange);
  U.noteOrders(active);
  if (active.length) poll(idleRefresh, 5000);
  const old = (o) => `<li><a href="#order-${esc(o.id)}"><b>${esc(o.restaurant_name)}</b><span>${esc(o.items.map((i) => (i.qty > 1 ? `${i.name} × ${i.qty}` : i.name)).join(t('fmt.list_sep')))}</span><span class="num">${esc(C.mmdd(o.created_at))}${o.status === 'cancelled' ? esc(t('orders.cancelled')) : ''}</span></a>
    <div>${U.price(o.total)}<button type="button" class="btn alt" data-action="reorder" data-id="${esc(o.id)}" aria-label="${esc(t('reorder.label', { name: o.restaurant_name, no: o.pickup_number }))}">${esc(t('orders.reorder'))}</button></div></li>`;
  return U.page(`${U.plain(t('nav.orders_tab'))}
    <section class="part" id="active-orders"><h2 class="pix">${esc(t('orders.active'))}</h2>${active.length ? active.map(U.passCard).join('') : `<p>${esc(t('orders.none_active_say'))}</p>`}</section>
    ${groups}
    <section class="part"><h2 class="pix">${esc(t('orders.past'))}</h2>${past.length ? `<ul class="history">${past.map(old).join('')}</ul>` : `<p>${esc(t('orders.none_past_say'))}</p>`}</section>`, { bottom: U.cartBar() + U.tabs('orders') });
}
actions.reorder = async (d, el) => {
  // 連點兩下不會加兩次
  if (el?.getAttribute('aria-busy') === 'true') return;
  el?.setAttribute('aria-busy', 'true');
  try {
    const { added, message } = await addOrderToCart(d.id);
    if (added) navigate('cart');
    toast(message);
  } finally {
    if (el?.isConnected) el.removeAttribute('aria-busy');
  }
};
// 把點過的那張訂單再放進購物車（AI 點餐也用這個）。added：加了幾份；message：結果，例如哪些沒加到
export async function addOrderToCart(id) {
  const o = await api.getOrder(id);
  const rid = o.restaurant_id;
  // 用現在的菜單重算：價格、規格可能改過，品項可能售完或下架了
  const [r, menu] = await Promise.all([api.getRestaurant(rid), api.getMenu(rid)]);
  const now = new Map(menu.categories.flatMap((c) => c.items).map((i) => [i.id, i]));
  const items = [...(cart.store(rid)?.items ?? [])];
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
  if (!added) return { added, rid, message: t(gone.length ? 'reorder.none' : 'reorder.empty', { names }) };
  cart.setStore(rid, r?.name || o.restaurant_name, items, { front: true });
  const message = [t('reorder.added', { n: added }), gone.length && t('reorder.skipped', { names }), repriced && t('reorder.repriced'), adjusted && t('reorder.adjusted')]
    .filter(Boolean).join(t('reorder.sep'));
  return { added, rid, message };
}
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

// ======================= 帳號 =======================
export async function profilePage() {
  const [me] = await Promise.all([api.me(), warmPet()]);
  const fields = [
    me.email && [t('profile.email'), me.email],
    me.phone_number && [t('profile.phone'), me.phone_number],
    me.department && [t('profile.dept'), me.department],
  ].filter(Boolean);
  const row = (tag, text, sub = '') => `<li>${tag.startsWith('#') ? `<a href="${tag}">` : `<button type="button" data-action="${tag}">`}<span><b>${esc(text)}</b>${sub ? `<span class="sub">${esc(sub)}</span>` : ''}</span>${tag === 'logout' ? '' : U.icon('chev', 12)}${tag.startsWith('#') ? '</a>' : '</button>'}</li>`;
  return U.page(`${U.scene('room', { label: t('profile.scene', { name: petName() }), inner: U.head(t('nav.profile')) })}
    <section class="card">${U.art('photo')}<div><b class="num">${esc(me.student_id)}</b><span>${esc(t('profile.role.' + me.role))}</span></div>
      ${fields.length ? `<dl>${fields.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd class="num">${esc(v)}</dd></div>`).join('')}</dl>` : ''}</section>
    <ul class="rows">${me.role === 'customer' ? '' : row(`#${homeOf(me.role)}`, t('profile.dashboard'))}
      ${row('#password', t('password.change'), t('password.change_sub'))}
      ${me.role === 'admin' ? '' : row('tour-replay', t('tour.replay'), t('tour.replay_sub'))}
      ${row('logout', t('profile.logout'))}</ul>`, { look: 'floor', bottom: U.tabs('profile') });
}
