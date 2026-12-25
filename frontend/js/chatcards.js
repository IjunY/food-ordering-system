// AI 點餐對話裡的東西：說的話、讓人挑的餐點、還沒送出的訂單、取餐券、團購。
// 只管長什麼樣子；按了要做什麼在 pages/chat.js
import { t, getLang, inLang } from './i18n.js';
import { cart, cartTotal, groupPickup } from './store.js';
import * as C from './components.js';
import * as U from './parts.js';
import { knownStall, canPick, chosenOf } from './stalls.js';
import { byTaste } from './taste.js';
import { payPart, unpaid } from './pay.js';
import { MAX_QTY } from './dishdialog.js';
import { chat, orderOf } from './chat.js';
import { chipsFor, moot } from './confirm.js';
import { knownGroup, isOpen, pickupNo } from './groupchat.js';
import { checkoutOf } from './pages/customer.js';
import { groupSays, memberRow } from './pages/group.js';

const { esc, money, unit } = C;
const button = (cls, label, action, data = {}) => `<button type="button" class="${cls}" data-action="${action}"${Object.entries(data).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('')}>${label}</button>`;

// ---------- 讓人挑的 ----------
// 一行一道，點了就等於說「我要這個」。對方說要看照片才放照片框（pictures）
const waitOf = (s, item) => Math.max(3, item.prep_minutes + s.r.queue_count * 2); // 跟攤位的等候時間同一種估法（real/api.js 的 estimate）
function dishRow({ id, rid }, pictures) {
  const s = knownStall(rid);
  const item = s?.items.get(id);
  if (!item) return '';
  const ok = canPick(s, item);
  const state = ok ? t('chat.wait', { n: waitOf(s, item) }) : t(U.takesOrders(s.r) ? 'menu.sold_out' : 'restaurant.paused');
  return `<li><button type="button" data-action="chat-say" data-text="${esc(t('chat.picked', { name: item.name }))}"${ok ? '' : ' disabled'}>
    ${pictures ? U.shot(item.image_url, { text: t('photo.none') }) : ''}<span><b>${esc(item.name)}</b><span class="num">${esc(s.r.name + t('chat.comma') + state)}</span></span><b class="num">${unit(item.price)}</b></button></li>`;
}
function stallRow(rid) {
  const s = knownStall(rid);
  return s ? `<li><a href="#r-${esc(rid)}"><span><b>${esc(s.r.name)}</b><span class="num">${esc(U.waitText(s.r))}</span></span>${U.icon('chev', 12)}</a></li>` : '';
}

// 問「有哪些店」會有三十幾家：先列他最可能想吃的幾家，其他的到攤位頁看
const FEW = 6;
function stallList(rids) {
  const known = rids.filter(knownStall);
  const taste = () => byTaste(known.map((rid) => knownStall(rid).r), chat.past).list.map((r) => String(r.id));
  const few = known.length > FEW + 1 ? taste().slice(0, FEW) : known;
  const all = few.length < known.length ? `<li><button type="button" data-action="all-stalls"><span><b>${esc(t('chat.all_stalls', { n: known.length }))}</b></span>${U.icon('chev', 12)}</button></li>` : '';
  return `<ul class="rows">${few.map(stallRow).join('')}${all}</ul>`;
}

// ---------- 還沒送出的訂單 ----------
function orderCard(rid, m, isLast) {
  const g = cart.store(rid);
  const s = knownStall(rid);
  if (!g || !s) return isLast ? `<p class="note">${esc(t('chat.gone_card'))}</p>` : '';
  const co = checkoutOf(rid);
  co.hours = s.r.pickup_hours || []; // 送出時要用（pages/customer.js 的 placeOrder）
  const line = (l) => {
    // 名稱和規格照現在的語言（購物車裡存的是放進去那時候的）
    const item = s.items.get(l.menu_item_id);
    const name = item?.name ?? l.name;
    const options = item ? C.optionsText(chosenOf(item, l.option_ids ?? []).map((x) => x.label)) : l.options_label;
    const taste = [options, l.note].filter(Boolean).join(t('fmt.list_sep'));
    return `<li><div><b>${esc(name)}</b><button type="button" class="link" data-action="chat-options" data-rid="${esc(rid)}" data-line="${esc(l.line_id)}" aria-label="${esc(`${t('chat.edit')}: ${name}`)}">${esc(taste || t('chat.edit'))}</button><span class="num">${unit(l.unit_price)}</span></div>
      ${U.stepper({ qty: l.qty, name, action: 'chat-qty', data: { rid, line: l.line_id }, max: MAX_QTY })}</li>`;
  };
  return `<section class="bill" aria-label="${esc(s.r.name)}">${U.eave(rid, s.r.name)}<h2><a href="#r-${esc(rid)}">${esc(s.r.name)}</a></h2>
    <ul class="linelist">${g.items.map(line).join('')}</ul>
    ${U.takesOrders(s.r) ? `${U.whenPick({ id: `chat-when-${rid}`, input: 'chat-when', data: { rid }, r: s.r, value: co.pickup_type === 'scheduled' ? co.pickup_time : null })}
    ${payPart({ key: `r${rid}`, pay: m.pay?.[`r${rid}`], total: cartTotal(g), action: 'chat-order', data: { rid } })}` : `<p class="err">${esc(t('cart.store_closed'))}</p>`}</section>`;
}

// ---------- 送出的訂單 ----------
const payFor = (o, m) => payPart({ key: `o${o.id}`, pay: m.pay?.[`o${o.id}`], total: o.total, action: 'chat-pay', data: { oid: o.id } });
const cancelLink = (o) => (['pending_payment', 'paid'].includes(o.status) ? button('link', esc(t('chat.cancel')), 'chat-cancel', { oid: o.id }) : '');
function sentCard(oid, m) {
  const o = orderOf(oid);
  return o ? `${U.passCard(o)}${unpaid(o) ? `<div class="bill">${payFor(o, m)}</div>` : ''}${cancelLink(o)}` : '';
}

// ---------- 團購 ----------
// 誰點了什麼、誰要給多少。要改就用說的，或按店名到團購的頁面
function groupCard(code, m) {
  const g = knownGroup(code);
  const open = isOpen(g);
  const host = open && g.is_host;
  const s = knownStall(g.restaurant_id);
  const o = g.is_host && g.order_id ? orderOf(g.order_id) : null; // 送出後的訂單只有開團的人看得到
  const no = !g.is_host && g.order_id ? t('chat.g_no', { no: pickupNo(g.order_id) }) : '';
  const say = !g.joined ? (open ? '' : t(g.status === 'cancelled' ? 'group.cancelled' : 'group.err.submitted'))
    : host && g.members.length > 1 ? '' : no + groupSays(g);
  return `${o ? U.passCard(o) : ''}<section class="bill" aria-label="${esc(`${t('group.title')}: ${g.restaurant_name}`)}">${U.eave(g.restaurant_id, g.restaurant_name)}<h2><a href="#group-${esc(code)}">${esc(g.restaurant_name)}</a></h2>
    <p class="by">${esc(t('chat.g_host', { name: g.host_name }))}${open && g.joined ? `<b class="pix"><span class="visually-hidden">${esc([...code].join(' '))}</span><span aria-hidden="true">${esc(code)}</span></b>` : ''}</p>
    ${g.members.length ? `<ul class="who" aria-label="${esc(t('group.members'))}">${g.members.map((x) => memberRow(g, x, 0, true)).join('')}</ul>` : ''}
    ${say ? `<p class="num">${esc(say)}</p>` : ''}
    ${host && s ? U.whenPick({ id: `chat-when-${code}`, input: 'chat-when', data: { code }, r: s.r, value: groupPickup.get(code) }) : ''}
    ${o && unpaid(o) ? payFor(o, m) : ''}
    ${open && g.joined ? button('btn alt', `${U.icon('copy')}${esc(t('group.copy_link'))}`, 'group-copy', { code }) : ''}
    ${host && g.total ? button('btn', `<span>${esc(t('group.place'))}</span> ${U.price(g.total)}`, 'chat-gsend', { code }) : ''}</section>
    ${o ? cancelLink(o) : ''}`;
}

// ---------- 對話 ----------
const hint = (text, action = 'chat-say', data = {}) => button('', esc(text), action, { ...data, text });
const hints = (list) => (list ? `<div class="hints" role="group" aria-label="${esc(t('chat.hints'))}">${list}</div>` : '');
const bubble = (inner, { me = false, attrs = '' } = {}) => `<div class="msg${me ? ' me' : ''}"><p${attrs}>${me ? `<span class="visually-hidden">${esc(t('group.you'))}: </span>` : ''}${inner}</p></div>`;
const DOTS = '<i></i><i></i><i></i>';

function turn(m, i, all, ui) {
  const isLast = i === all.length - 1;
  // 等回答時離開或重新整理過：問題還在、沒有回答，留一個再問一次的按鈕
  const retry = isLast && (m.failed || m.role === 'user') ? button('btn alt', esc(t('chat.retry')), 'chat-retry') : '';
  if (m.role === 'user') return bubble(esc(m.text), { me: true }) + retry;
  const latest = (kind, id) => !all.slice(i + 1).some((x) => x[kind]?.includes(id)); // 同一張卡片後面還有：只留最新的
  const tongue = m.tongue && m.tongue !== m.lang ? ` lang="${esc(m.tongue)}"` : '';
  const said = m.pending && !m.text ? bubble(DOTS, { attrs: ` id="chat-pending" class="dots" aria-label="${esc(t('chat.thinking'))}"` })
    : m.text ? bubble(esc(m.text), { attrs: `${m.pending ? ' id="chat-pending"' : ''}${tongue}` }) : '';
  const cards = [
    m.items?.length && `<ul class="rows${m.pictures ? ' pics' : ''}">${m.items.map((d) => dishRow(d, m.pictures)).join('')}</ul>`,
    m.stalls?.length && stallList(m.stalls),
    ...(m.checkout ?? []).filter((rid) => latest('checkout', rid)).map((rid) => orderCard(rid, m, isLast)),
    ...(m.orders ?? []).filter((oid) => latest('orders', oid)).map((oid) => sentCard(oid, m)),
    ...(m.groups ?? []).filter((code) => knownGroup(code) && latest('groups', code)).map((code) => groupCard(code, m)),
  ].filter(Boolean).join('');
  // 正在問的那一題：按了跟說出來一樣
  const answers = isLast ? chipsFor(m).map(({ means, label }) => hint(label, 'chat-answer', { means })).join('') || (m.chips ?? []).map((x) => hint(x)).join('') : '';
  return `<div class="turn"${m.lang === ui ? '' : ` lang="${esc(m.lang)}"`}>${said}${cards}${m.tail && !(isLast && moot(m)) ? bubble(esc(m.tail)) : ''}${retry}${hints(answers)}</div>`;
}

function hello() {
  const again = chat.lastOrder;
  return `${bubble(esc(t('chat.hello')))}
    ${again ? `<ul class="rows"><li><button type="button" data-action="chat-again" data-oid="${esc(again.id)}"><span><b>${esc(t('chat.again'))}</b><span>${esc(again.items.map((x) => (x.qty > 1 ? `${x.name} × ${x.qty}` : x.name)).join(t('fmt.list_sep')))}</span><span class="num">${esc(again.restaurant_name)}</span></span><b class="num">${money(again.total)}</b></button></li></ul>` : ''}
    ${hints(['chat.try1', 'chat.try2', 'chat.try3', 'chat.try4'].map((k) => hint(t(k))).join(''))}`;
}

// 每一則用它自己的語言畫（說英文之後又切回中文，前面的還是英文）
export function logHtml() {
  const all = chat.messages;
  const ui = getLang();
  return `<div class="msgs">${all.length ? all.map((m, i) => inLang(m.lang ?? ui, () => turn(m, i, all, ui))).join('') : hello()}
    <p class="note">${esc(t('chat.note'))}${all.length ? button('link', esc(t('chat.clear')), 'chat-clear') : ''}</p></div>`;
}
