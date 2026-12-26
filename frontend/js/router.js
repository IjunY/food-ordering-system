// 簡單的 hash 路由，加上全站共用的事件分派、輪詢、提示訊息與對話框。
// 網址用 #home、#r-r1、#item-r1-m1 這種純名稱（不用 #/path），上架到 claude.ai 時連結才帶得過去。
import { t } from './i18n.js';
import { applyLook, loadLook } from './look.js';

export const actions = {}; // data-action="名稱" 被點擊時呼叫 actions[名稱](dataset, element, event)
export const forms = {};   // <form data-form="名稱"> 送出時呼叫 forms[名稱](FormData, form)
export const inputs = {};  // data-input="名稱" 輸入時呼叫 inputs[名稱](element)

const routes = [];
let timers = [];
let lastPath = null;

// 每次畫面畫好之後要做的事（使用教學靠這個重新對準要指的元素）
const renderHooks = [];
export const onRender = (fn) => renderHooks.push(fn);
const runRenderHooks = () => renderHooks.forEach((fn) => { try { fn(); } catch (err) { console.error(err); } });

export function addRoute(pattern, page, opts = {}) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([A-Za-z0-9]+)'; }) + '$');
  routes.push({ re, keys, page, opts });
}

// 正在畫的這一頁是從哪一頁來的（同一頁重畫時就是它自己）
export const cameFrom = () => lastPath;

export function currentPath() {
  return location.hash.slice(1) || 'login';
}

export function navigate(path) {
  if (location.hash.slice(1) === path) render();
  else location.hash = path;
}

// 這一頁只是轉站（例如付款完回來的 #paid-…）：換掉瀏覽紀錄裡的這一筆，按「上一頁」才不會又被轉回來
export const redirect = (path) => location.replace(`#${path}`);

// 頁面要定時更新時呼叫；換頁或重畫時自動停止
export function poll(fn, ms) {
  timers.push(setInterval(fn, ms));
}

let guard = () => null;
export function setGuard(fn) { guard = fn; }

const RETRY_MS = 10000;
let renderSeq = 0;
let lastHtml = '';
// 只有 data-tick 的文字（例如「更新於 12:00:03」）不同時，算同一個畫面
const tickless = (html) => html.replace(/(<[^>]*\bdata-tick\b[^>]*>)[^<]*/g, '$1');
// 定時更新時畫面其實沒變：不要整頁重畫。整頁換掉會讓螢幕報讀（VoiceOver、TalkBack）跳回頁首
function sameAsShown(html) {
  if (html === lastHtml) return true;
  if (tickless(html) !== tickless(lastHtml)) return false;
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const next = tpl.content.querySelectorAll('[data-tick]');
  const shown = document.querySelectorAll('#app [data-tick]');
  if (next.length !== shown.length) return false;
  shown.forEach((el, i) => { el.textContent = next[i].textContent; });
  lastHtml = html;
  return true;
}
export async function render({ quiet = false } = {}) {
  const seq = ++renderSeq;
  timers.forEach(clearInterval);
  timers = [];
  const path = currentPath();
  const match = routes.map((r) => ({ r, m: r.re.exec(path) })).find((x) => x.m);
  if (!match) { navigate('login'); return; }
  const redirect = guard(match.r.opts);
  if (redirect) { navigate(redirect); return; }
  const params = Object.fromEntries(match.r.keys.map((k, i) => [k, decodeURIComponent(match.m[i + 1])]));
  const samePage = path === lastPath;
  const look = match.r.opts.staff || match.r.opts.admin ? 'staff' : 'student'; // 後台用另一張樣式表
  if (!samePage) closeModal();
  const y = window.scrollY;
  const focused = samePage ? focusKey() : null;
  // 換頁時資料超過 200 毫秒還沒回來，先放骨架（同一頁重畫不閃）
  const app = document.getElementById('app');
  const loadingTimer = samePage ? null : setTimeout(() => {
    if (currentPath() === path) app.innerHTML = `<div class="skel-rows" aria-busy="true" aria-label="${escText(t('common.loading'))}"><span class="skel"></span><span class="skel"></span><span class="skel"></span><span class="skel"></span></div>`;
  }, 200);
  try {
    const [html] = await Promise.all([match.r.page(params), loadLook(look)]);
    // 等資料時使用者已經換頁，或同一頁又重畫了一次（定時更新、切換練習模式）：舊的結果不要蓋掉新的
    if (currentPath() !== path || seq !== renderSeq) return;
    if (quiet && samePage && sameAsShown(html)) return;
    applyLook(look);
    swap(app, html);
    lastHtml = html;
    window.scrollTo(0, samePage ? y : 0);
    lastPath = path;
    if (samePage) restoreFocus(focused);
    else focusHeading();
  } catch (err) {
    console.error(err);
    if (seq !== renderSeq) return; // 已經有更新的一次重畫，這次的錯誤不用管
    if (samePage) {
      toast(err.message || String(err));
      // 這一頁的定時更新在上面停掉了：伺服器太忙或連不上（沒有 status）就過一下再試，
      // 不然它恢復後，看板和訂單畫面會一直停在舊的
      if (!err.status || err.status >= 500) timers.push(setTimeout(() => render({ quiet: true }), RETRY_MS));
      return;
    }
    applyLook(look);
    app.innerHTML = `<div class="phone"><div class="main"><div class="state" role="alert">
      <p class="state__title">${escText(t('common.error'))}</p><p>${escText(err.message || String(err))}</p>
      <button type="button" class="btn btn--primary" data-action="retry">${escText(t('common.retry'))}</button></div></div></div>`;
    lastHtml = '';
    lastPath = path;
  } finally {
    clearTimeout(loadingTimer);
    if (currentPath() === path && seq === renderSeq) runRenderHooks();
  }
}
actions.retry = () => render();

// 把 box 裡面換成 html，但正在用的下拉選單留著原本那一個，只換它旁邊的。
// 換成新的再把焦點放回去的話，iPhone 會以為又點了一次，剛選完選單又打開
export function swap(box, html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const kept = document.activeElement;
  const next = kept?.matches('select[id]') && box.contains(kept) ? tpl.content.querySelector(`#${CSS.escape(kept.id)}`) : null;
  const pairs = [];
  let [a, b] = [kept, next];
  while (b && a !== box && b !== tpl.content) {
    pairs.push([a, b]);
    [a, b] = [a.parentNode, b.parentNode];
  }
  // 沒有在用選單、新的畫面沒有它了，或外面包的層數不一樣：整塊換掉
  if (!next || a !== box || b !== tpl.content) { box.innerHTML = html; return; }
  if (kept.value !== next.value) kept.innerHTML = next.innerHTML;
  for (const [old, now] of pairs) {
    if (old !== kept) {
      for (const { name } of [...old.attributes]) if (!now.hasAttribute(name)) old.removeAttribute(name);
      for (const { name, value } of now.attributes) old.setAttribute(name, value);
    }
    const around = [...now.parentNode.childNodes];
    const at = around.indexOf(now);
    for (const node of [...old.parentNode.childNodes]) if (node !== old) node.remove();
    old.before(...around.slice(0, at));
    old.after(...around.slice(at + 1));
  }
}

// 重畫同一頁時把焦點放回原本的控制項（定時更新、選選項、改數量都會重畫整頁）
export function focusKey() {
  const el = document.activeElement;
  if (!el || !document.getElementById('app').contains(el)) return null;
  if (el.id) return { id: el.id, start: el.selectionStart ?? null, end: el.selectionEnd ?? null };
  if (el.dataset.action) return { selector: `[data-action="${el.dataset.action}"]`, data: JSON.stringify(el.dataset) };
  if (el.tagName === 'A') return { selector: `a[href="${el.getAttribute('href')}"]`, data: null };
  return null;
}
export function restoreFocus(key) {
  if (!key) return;
  const el = key.id
    ? document.getElementById(key.id)
    : [...document.querySelectorAll(`#app ${key.selector}`)].find((x) => !key.data || JSON.stringify(x.dataset) === key.data);
  if (!el) return;
  el.focus({ preventScroll: true });
  if (key.start != null) { try { el.setSelectionRange(key.start, key.end); } catch { /* 這種欄位不能設游標位置 */ } }
}
// 換頁後焦點移到新畫面的標題，螢幕報讀會從標題開始唸
function focusHeading() {
  const h = document.querySelector('#app h1');
  if (!h) return;
  h.tabIndex = -1;
  h.focus({ preventScroll: true });
}

export const rerender = () => render();
// 定時更新用：資料沒變就不動畫面（使用者按了東西之後的重畫一律用 rerender）
export const refresh = () => render({ quiet: true });
// 同上，但使用者正在打字或開著下拉選單時跳過（重畫會打斷中文輸入法選字）
export const idleRefresh = () => {
  if (!document.activeElement?.matches('input:not([type=radio], [type=checkbox]), textarea, select')) refresh();
};

let toastTimer;
let toastTextTimer;
export function toast(msg) {
  const el = document.getElementById('toast');
  // 先清空再放：同一句話連續出現兩次，螢幕報讀也會再唸一次
  el.textContent = '';
  clearTimeout(toastTextTimer);
  toastTextTimer = setTimeout(() => { el.textContent = msg; }, 30);
  el.classList.add('is-shown');
  clearTimeout(toastTimer);
  // 長的訊息（例如再點一次的結果）多留一下，讀得完
  toastTimer = setTimeout(() => el.classList.remove('is-shown'), Math.min(6000, Math.max(2400, String(msg).length * 120)));
}

// 只給螢幕報讀唸的訊息（畫面上看不到），例如「已加入，購物車共 2 份」。
// 放在一直存在的 #sr-live 裡：整頁重畫時新長出來的 aria-live 不會被唸
let announceTimer;
export function announce(msg) {
  const el = document.getElementById('sr-live');
  if (!el || !msg) return;
  clearTimeout(announceTimer);
  el.textContent = '';
  announceTimer = setTimeout(() => { el.textContent = msg; }, 60);
}

// 對話框：打開時焦點移進去、Tab 不會跑到後面的頁面、Esc 關閉，關掉後焦點回到原本按的按鈕
let modalOpener = null;
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
// 在 #modal-root 裡面找（FOCUSABLE 是用逗號分開的好幾個選擇器，不能直接在前面接 "#modal-root "）
const modalFocusables = () => [...document.getElementById('modal-root').querySelectorAll(FOCUSABLE)].filter((el) => !el.closest('[hidden]'));
function modalKeys(ev) {
  if (!document.getElementById('modal-root').firstElementChild) return;
  if (ev.key === 'Escape') { ev.preventDefault(); closeModal(); return; }
  if (ev.key !== 'Tab') return;
  const list = modalFocusables();
  if (!list.length) return;
  const first = list[0];
  const last = list[list.length - 1];
  const inside = document.getElementById('modal-root').contains(document.activeElement);
  if (ev.shiftKey && (document.activeElement === first || !inside)) { ev.preventDefault(); last.focus(); }
  else if (!ev.shiftKey && (document.activeElement === last || !inside)) { ev.preventDefault(); first.focus(); }
}
document.addEventListener('keydown', modalKeys);

export function openModal(html) {
  settleConfirm(false);
  const root = document.getElementById('modal-root');
  if (!root.firstElementChild) modalOpener = document.activeElement;
  root.innerHTML = `<div class="modal-backdrop" data-action="modal-backdrop">${html}</div>`;
  // 後面的頁面暫時不能操作，螢幕報讀也不會滑到後面去
  document.getElementById('app').inert = true;
  const dialog = root.querySelector('[role=dialog], [role=alertdialog]');
  const target = modalFocusables()[0] || dialog;
  if (target === dialog && dialog) dialog.tabIndex = -1;
  target?.focus({ preventScroll: true });
}
export function closeModal() {
  settleConfirm(false);
  const root = document.getElementById('modal-root');
  const wasOpen = !!root.firstElementChild;
  root.innerHTML = '';
  document.getElementById('app').inert = false;
  const opener = modalOpener;
  modalOpener = null;
  if (wasOpen && opener?.isConnected) opener.focus({ preventScroll: true });
}

// 網頁內的確認框（取代瀏覽器的 confirm()，上架環境會擋掉那個）。回傳 Promise<boolean>
let pendingConfirm = null;
function settleConfirm(value) {
  const resolve = pendingConfirm;
  pendingConfirm = null;
  if (resolve) resolve(value);
}
const escText = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// yes、no：按鈕上的字（預設「確定」「取消」）
export function confirmDialog(message, { danger = false, yes = t('common.confirm'), no = t('common.cancel') } = {}) {
  openModal(`<div class="dialog dialog--sm" role="alertdialog" aria-modal="true" aria-label="${escText(message)}">
    <p>${escText(message)}</p>
    <div class="dialog__foot"><span class="grow"></span>
      <button type="button" class="btn btn--sm" data-action="confirm-no">${escText(no)}</button>
      <button type="button" class="btn btn--sm ${danger ? 'btn--danger-fill' : 'btn--primary'}" data-action="confirm-yes">${escText(yes)}</button>
    </div>
  </div>`);
  document.querySelector('[data-action=confirm-yes]')?.focus();
  return new Promise((resolve) => { pendingConfirm = resolve; });
}
actions['confirm-yes'] = () => { const r = pendingConfirm; pendingConfirm = null; closeModal(); r?.(true); };
actions['confirm-no'] = () => closeModal();
actions['modal-backdrop'] = (_, el, ev) => { if (ev.target === el) closeModal(); };
actions['modal-close'] = () => closeModal();

export function startEvents() {
  document.addEventListener('click', async (ev) => {
    const el = ev.target.closest('[data-action]');
    if (!el || el.disabled) return;
    // 對話框裡沒有 data-action 的按鈕（例如表單送出）會一路冒泡到遮罩，不能攔下來
    if (el.dataset.action === 'modal-backdrop' && ev.target !== el) return;
    const fn = actions[el.dataset.action];
    if (!fn) return;
    ev.preventDefault();
    try { await fn(el.dataset, el, ev); } catch (err) { console.error(err); toast(err.message || String(err)); }
  });
  document.addEventListener('submit', async (ev) => {
    const form = ev.target.closest('form[data-form]');
    if (!form) return;
    ev.preventDefault();
    const fn = forms[form.dataset.form];
    if (!fn) return;
    const btn = form.querySelector('[type=submit]');
    if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }
    try { await fn(new FormData(form), form); } catch (err) { console.error(err); toast(err.message || String(err)); }
    finally { if (btn && btn.isConnected) { btn.disabled = false; btn.removeAttribute('aria-busy'); } }
  });
  document.addEventListener('input', (ev) => {
    const el = ev.target.closest('[data-input]');
    if (el && inputs[el.dataset.input]) inputs[el.dataset.input](el);
  });
  window.addEventListener('hashchange', () => render());
  // 從付款頁按「上一頁」回來時，瀏覽器會把離開前的畫面原封不動放回來：重畫，不然按鈕會一直停在處理中
  window.addEventListener('pageshow', (ev) => { if (ev.persisted) render(); });
}
