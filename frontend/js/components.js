// 元件（紫色取餐券版，設計規則見根目錄 DESIGN-vendor.md）。參數名稱沿用 API 欄位（restaurant.name、order.status…）。
import { t, getLang } from './i18n.js';
import { icon } from './icons.js';
import { tagText } from './diet.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// 兩種價格寫法：合計、按鈕上的金額、訂單紀錄用「NT$」；單價用「$」
export const money = (n) => `NT$${Number(n).toLocaleString('en-US')}`;
export const unit = (n) => `$${Number(n).toLocaleString('en-US')}`;
const two = (n) => String(n).padStart(2, '0');
export const hhmm = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
};
export const hhmmss = (d = new Date()) => `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
export const mmdd = (iso) => {
  const d = new Date(iso);
  return `${two(d.getMonth() + 1)}/${two(d.getDate())}`;
};
// 預約取餐時間：今天的只寫時間，其他天前面加「明天」或日期
const dayDiff = (iso) => {
  const a = new Date(iso); a.setHours(0, 0, 0, 0);
  const b = new Date(); b.setHours(0, 0, 0, 0);
  return Math.round((a - b) / 86400000);
};
export const dayLabel = (iso) => {
  const n = dayDiff(iso);
  return n === 0 ? t('pickup.today', { date: mmdd(iso) }) : n === 1 ? t('pickup.tomorrow', { date: mmdd(iso) }) : mmdd(iso);
};
export const pickupText = (iso) => {
  const n = dayDiff(iso);
  return n === 0 ? hhmm(iso) : `${n === 1 ? t('pickup.tomorrow_short') : mmdd(iso)} ${hhmm(iso)}`;
};
const dataAttrs = (data = {}) => Object.entries(data).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('');
const actionAttr = (action) => (action ? ` data-action="${action}"` : '');

// Button：style＝primary / secondary（預設，紫框）/ text / danger / danger-fill；size＝lg / sm
export function Button({ label, style = 'secondary', size = 'lg', block = false, action, type = 'button', data, disabled = false }) {
  const cls = ['btn', style === 'secondary' ? '' : `btn--${style}`, size === 'sm' ? 'btn--sm' : '', block ? 'btn--block' : ''].filter(Boolean).join(' ');
  return `<button type="${type}" class="${cls}"${actionAttr(action)}${dataAttrs(data)}${disabled ? ' disabled' : ''}>${esc(label)}</button>`;
}

// 一次只顯示一種語言，用這顆切換
export function LangSwitch({ light = false } = {}) {
  const cur = getLang();
  return `<div class="tog${light ? ' tog--light' : ''}" role="group" aria-label="${esc(t('lang.switch'))}">
    <button type="button" data-action="set-lang" data-lang="zh" aria-pressed="${cur === 'zh'}" lang="zh-Hant">中</button>
    <button type="button" data-action="set-lang" data-lang="en" aria-pressed="${cur === 'en'}" lang="en">EN</button>
  </div>`;
}

export function Tabs(items, { sticky = false, label = '', area = false } = {}) {
  return `<div class="tabs${sticky ? ' tabs--sticky' : ''}${area ? ' tabs--area' : ''}" role="group"${label ? ` aria-label="${esc(label)}"` : ''}>${items.map(({ name, selected, action, data, count }) => `<button type="button" aria-pressed="${!!selected}"${actionAttr(action)}${dataAttrs(data)}>${esc(name)}${count == null ? '' : `<span class="cnt">${esc(count)}</span>`}</button>`).join('')}</div>`;
}

// 欄位：num＝用數字字型（學號）；reveal＝密碼欄的顯示／隱藏鈕；hint＝欄位下方的 HTML
export function TextField({ label, name, value = '', placeholder = '', type = 'text', required = false, input, data, textarea = false, extra = '', num = false, reveal = false, hint = '' }) {
  const id = 'f-' + name;
  const common = `id="${id}" name="${esc(name)}"${placeholder ? ` placeholder="${esc(placeholder)}"` : ''}${required ? ' required' : ''}${input ? ` data-input="${input}"` : ''}${dataAttrs(data)} ${extra}`;
  const control = textarea
    ? `<textarea ${common} rows="3">${esc(value)}</textarea>`
    : `<div class="input"><input type="${type}"${num ? ' class="num"' : ''} ${common} value="${esc(value)}">${reveal ? `<button type="button" class="eye" data-action="toggle-password" data-for="${id}" aria-pressed="false" aria-label="${esc(t('auth.pw_show'))}">${icon('eye')}</button>` : ''}</div>`;
  return `<div class="field"><label for="${id}">${esc(label)}</label>${control}${hint}</div>`;
}

// 開關（按了就存）
export function Toggle({ on, action, data, label = '' }) {
  return `<button type="button" class="switch" role="switch" aria-checked="${!!on}" aria-label="${esc(label)}"${actionAttr(action)}${dataAttrs(data)}><i></i></button>`;
}

// 照片框：有網址放照片，沒有就用攤位色調的空框。kind：card／hero（4:3）、cover（餐廳頁橫幅）、thumb、mini
export function Photo({ url, alt = '', kind = 'thumb', cls = '' }) {
  const caption = kind === 'thumb' || kind === 'mini' ? '' : `<span class="phl">${esc(t('photo.none'))}</span>`;
  const inner = url ? `<img src="${esc(url)}" alt="${esc(alt)}" loading="lazy" decoding="async">` : `${icon('photo')}${caption}`;
  // 沒有照片又只是裝飾（alt 空白）的框：螢幕報讀不要每張卡片都唸一次「照片」
  const hide = !url && !alt ? ' aria-hidden="true"' : '';
  return `<span class="photo photo--${kind}${url ? '' : ' is-empty'}${cls ? ' ' + cls : ''}" data-slot="${kind}" data-alt="${esc(alt)}"${hide}>${inner}</span>`;
}

// 後台上傳欄位：預覽＋上傳／更換＋移除；name＝送出時的欄位（image_url、cover_image_url）
export function PhotoField({ name, label, url, kind = 'hero' }) {
  const id = 'up-' + name;
  return `<div class="photo-field" data-photo-field="${esc(name)}">
    <span class="field__label" id="${id}-label">${esc(label)}</span>
    <div class="photo-field__body">
      <span class="photo-field__preview">${Photo({ url, kind })}</span>
      <div class="photo-field__actions">
        <label class="btn btn--sm photo-field__pick"><input type="file" accept="image/*" class="visually-hidden" data-input="photo-upload" data-name="${esc(name)}" data-kind="${esc(kind)}" aria-labelledby="${id}-label"><span>${esc(t(url ? 'photo.replace' : 'photo.upload'))}</span></label>
        <button type="button" class="btn btn--text btn--sm" data-action="photo-remove" data-name="${esc(name)}" data-kind="${esc(kind)}"${url ? '' : ' hidden'}>${esc(t('photo.remove'))}</button>
      </div>
    </div>
    <input type="hidden" name="${esc(name)}" value="${esc(url || '')}">
  </div>`;
}

// ======================= 取餐券 =======================

// 取餐號：字首的英文字母用黃色
export function codeHtml(no) {
  const m = /^([A-Za-z]+)-?(.+)$/.exec(String(no ?? ''));
  return m ? `<span class="pfx">${esc(m[1])}</span>${esc(m[2])}` : esc(no);
}

// 飲食標示小標籤（素、辣、含花生…）。沒有標示就什麼都不放，版面跟原本一樣
export function DietTags(tags, { small = false } = {}) {
  if (!tags.length) return '';
  return `<span class="chips dtags${small ? ' dtags--sm' : ''}">${tags.map((x) => `<span class="dt-${esc(x)}">${esc(tagText(x))}</span>`).join('')}</span>`;
}

export const optionsText = (labels) => labels.filter(Boolean).join(t('fmt.list_sep'));
export function paymentText(o) {
  const st = { paid: 'pay.paid', refunded: 'pay.refunded' }[o.payment_status] || 'pay.unpaid';
  return `${t('pay.method.' + o.payment_method)}${t('fmt.paren', { x: t(st) })}`;
}

// ======================= 店家端 =======================
// 看板的四欄（像 Notion 的看板）：
//   unpaid   未付款・到店付款（顧客選了到店付款，還沒接單）
//   paid     已付款・待接單
//   accepted 已接單・製作中
//   ready    可取餐
export const BOARD_COLUMNS = ['unpaid', 'paid', 'accepted', 'ready'];
export function boardColumn(status) {
  if (status === 'pending_payment') return 'unpaid';
  if (status === 'paid') return 'paid';
  if (status === 'accepted' || status === 'preparing') return 'accepted';
  if (status === 'ready') return 'ready';
  return null;
}
// 卡片可以拖到哪一欄，拖過去等於改成哪個狀態（取餐、拒單只能按按鈕）
export const BOARD_MOVES = { unpaid: { accepted: 'preparing' }, paid: { accepted: 'preparing' }, accepted: { ready: 'ready' } };

// 廚房票：一張訂單，和顧客手上的取餐券同一套（紫＝新單、黃標＝製作中、綠＝可取餐）
export function KitchenTicket(o, isNew = false) {
  const col = boardColumn(o.status);
  const acts = {
    unpaid: [['primary', 'admin.accept', 'preparing'], ['danger', 'admin.reject', 'cancelled']],
    paid: [['primary', 'admin.accept', 'preparing'], ['danger', 'admin.reject', 'cancelled']],
    accepted: [['primary', 'admin.mark_ready', 'ready']],
    ready: [['primary', 'admin.picked_up', 'picked_up'], ['secondary', 'admin.call_again', 'recall']],
  }[col];
  const tone = { unpaid: 's-confirming', paid: 's-confirming', accepted: 's-preparing', ready: 's-ready' }[col];
  const draggable = BOARD_MOVES[col] ? ` draggable="true" data-drag-id="${esc(o.id)}" data-col="${col}" data-no="${esc(o.pickup_number)}"` : '';
  const booked = o.pickup_type === 'scheduled' && o.pickup_time;
  const sched = booked
    ? `<p class="kt__sched"><b>${esc(t('admin.booked', { time: pickupText(o.pickup_time) }))}</b>${o.start_by && col !== 'ready' ? `<span>${esc(t('admin.start_by', { time: hhmm(o.start_by) }))}</span>` : ''}</p>`
    : '';
  return `<article class="pass kt ${tone}${booked ? ' kt--booked' : ''}${isNew ? ' snapping' : ''}"${draggable} aria-label="${esc(t('pass.pickup'))} ${esc(o.pickup_number)}${booked ? ', ' + esc(t('admin.booked', { time: pickupText(o.pickup_time) })) : ''}">
    <div class="top"><span class="lab">${esc(t('pass.pickup'))}</span><span class="lab">${esc(t('pass.placed'))} ${hhmm(o.created_at)}</span>
      <span class="code">${codeHtml(o.pickup_number)}</span><div class="stat"><b>${esc(t('admin.chip.' + col))}</b></div></div>
    <div class="perf"></div>
    ${sched}
    <ul class="kt__items">${o.items.map((i) => `<li><span class="q">${esc(i.qty)}</span><span>${i.for_name ? `<small class="lfor">${esc(i.for_name)}</small>` : ''}${esc(i.name)}${i.options_label ? `<small class="lopt">${esc(i.options_label)}</small>` : ''}</span></li>`).join('')}</ul>
    ${o.note ? `<p class="kt__note">${esc(t('admin.note', { note: o.note }))}</p>` : ''}
    <div class="kt__foot"><b>${money(o.total)}</b><span>${esc(paymentText(o))}</span></div>
    <div class="kt__actions">${acts.map(([st, key, to]) => Button({ label: t(key), style: st, block: true, action: 'order-status', data: { id: o.id, to, no: o.pickup_number, ...(to === 'cancelled' && o.payment_status === 'paid' ? { refund: o.total } : {}) } })).join('')}</div>
  </article>`;
}

// 平台的餐廳狀態 → [字串 key, 標籤樣式]
export function restaurantStatus(r) {
  if (r.status === 'pending') return ['admin.platform.pending', 'chip--info'];
  if (r.status === 'suspended') return ['admin.platform.suspended', 'chip--stop'];
  return r.is_open ? ['admin.platform.open', 'chip--on'] : ['admin.platform.closed', 'chip--off'];
}
