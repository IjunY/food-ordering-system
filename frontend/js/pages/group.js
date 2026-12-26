// 團購（多人分帳）：一個人在攤位開團、把代碼傳給朋友；大家各自點自己的，
// 開團的人一次結帳成一張訂單（每個品項標著是誰的），畫面算出每個人要給開團的人多少錢，
// 開團的人可以勾誰已經還錢了。錢怎麼還（現金、轉帳）在系統外面
import { api } from '../api.js';
import { t } from '../i18n.js';
import { groupMode, groupPickup } from '../store.js';
import { actions, forms, inputs, navigate, rerender, idleRefresh, poll, toast, announce, confirmDialog } from '../router.js';
import { esc, money } from '../components.js';
import * as U from '../parts.js';
import { warmPet } from '../pet.js';
import { stall } from '../stalls.js';

// 後端的錯誤訊息是英文：常見的幾種換成這邊的說法
const KNOWN = [
  [/group not found|no group with/i, 'group.err.not_found'],
  [/already checked out/i, 'group.err.submitted'],
  [/was cancelled/i, 'group.err.cancelled'],
  [/at most \d+ people/i, 'group.err.full'],
  [/nobody in the group/i, 'group.err.empty'],
  [/only the person who started/i, 'group.err.host_only'],
  [/not available right now|sold out/i, 'group.err.sold_out'],
  [/join the group first/i, 'group.err.join_first'],
  [/pickup/i, 'order.err.pickup'],
];
export function groupError(err) {
  const msg = String(err?.message || err);
  const hit = KNOWN.find(([re]) => re.test(err?.detail ?? msg));
  return hit ? t(hit[1]) : msg;
}
async function run(fn) {
  try { return await fn(); } catch (err) { toast(groupError(err)); return null; }
}

export const inviteLink = (code) => `${location.href.split('#')[0]}#group-${code}`;

// ---------- 開團（攤位頁的按鈕） ----------
actions['group-start'] = async (d, el) => {
  if (el?.getAttribute('aria-busy') === 'true') return;
  el?.setAttribute('aria-busy', 'true');
  const g = await run(() => api.groups.create(d.rid));
  el?.removeAttribute('aria-busy');
  if (!g) return;
  groupMode.set({ code: g.code, rid: g.restaurant_id });
  navigate(`group-${g.code}`);
  toast(t('group.started', { code: g.code }));
};

// ---------- 團購頁 ----------
export async function groupPage({ code }) {
  let g;
  try { [g] = await Promise.all([api.groups.get(code), warmPet()]); } catch (err) {
    return U.page(`${U.plain(t('group.title'), { back: 'orders' })}${U.empty('sit', groupError(err), `<a class="btn" href="#orders">${esc(t('nav.orders'))}</a>`)}`);
  }
  if (!g.joined) return joinView(g);
  // 跟訂單頁一樣放慢一點，尖峰時少打幾次 API
  if (g.status === 'open') poll(idleRefresh, 8000);
  else if (g.order_status && !['picked_up', 'cancelled'].includes(g.order_status)) poll(idleRefresh, 12000);
  const open = g.status === 'open';
  const s = open && g.is_host ? await stall(g.restaurant_id) : null; // 開團的人選取餐時間
  const broken = open && g.members.some((m) => m.lines.some((l) => !l.available));
  return U.page(`${picnic(g, g.restaurant_name)}
    ${codeBand(g)}
    <p class="lead num">${esc(groupSays(g))}</p>
    ${broken ? `<p class="lead err">${esc(t('group.unavailable_note'))}</p>` : ''}
    <ul class="who" aria-label="${esc(t('group.members'))}">${g.members.map((m, i) => memberRow(g, m, i)).join('')}</ul>
    ${s ? U.whenPick({ id: 'group-when', input: 'group-when', data: { code: g.code }, r: s.r, value: groupPickup.get(g.code) }) : ''}
    ${open ? `<div class="foot"><button type="button" class="link" data-action="${g.is_host ? 'group-cancel' : 'group-leave'}" data-code="${esc(g.code)}">${esc(t(g.is_host ? 'group.cancel' : 'group.leave'))}</button></div>` : ''}`, { bottom: dockOf(g, broken) });
}
const picnic = (g, title) => U.scene('picnic', { label: t('group.scene'), args: { n: g.members.length || 2 }, inner: U.head(title, { back: 'orders' }) });
const codeBand = (g) => `<div class="band share"><div><span>${esc(t('group.code'))}</span><b class="pix"><span class="visually-hidden">${esc([...g.code].join(' '))}</span><span aria-hidden="true">${esc(g.code)}</span></b></div>${g.status === 'open' && g.joined ? `<button type="button" class="btn alt" data-action="group-copy" data-code="${esc(g.code)}">${U.icon('copy')}${esc(t('group.copy_link'))}</button>` : ''}</div>`;

// 現在的情況：還在點、誰要給誰多少錢、餐做到哪裡
export function groupSays(g) {
  if (g.status === 'cancelled') return t('group.cancelled');
  if (g.status === 'open') return g.is_host ? t('group.share') : t('group.wait_host', { name: g.host_name });
  const mine = g.members.find((m) => m.is_me);
  const others = g.members.filter((m) => !m.is_host && m.subtotal);
  const owed = others.filter((m) => !m.paid_back).reduce((sum, m) => sum + m.subtotal, 0);
  const debt = g.order_status === 'cancelled' ? '' // 訂單取消了（付過的會退款）：沒有誰欠誰
    : g.is_host ? (owed ? t('group.owed', { amount: money(owed) }) : others.length ? t('group.all_paid') : '')
    : !mine.subtotal ? t('group.you_free')
    : t(mine.paid_back ? 'group.you_paid_back' : 'group.you_owe', { name: g.host_name, amount: money(mine.subtotal) });
  return [debt || t('group.submitted'), g.order_status && t('group.order_now', { status: t('group.order_st.' + g.order_status) })].filter(Boolean).join(t('fmt.sentence_sep'));
}

// plain：只看不改（AI 點餐的卡片，要改用說的）
export function memberRow(g, m, i, plain = false) {
  const editable = g.status === 'open' && m.is_me && !plain;
  const tags = [m.is_host && t('group.host'), m.is_me && t('group.you')].filter(Boolean);
  const owes = g.status === 'submitted' && g.order_status !== 'cancelled' && !m.is_host && m.lines.length > 0;
  const line = (l, k) => {
    const what = `${esc(l.name)}${l.qty > 1 && !(editable && l.available) ? ` × ${esc(l.qty)}` : ''}${l.options_label ? esc(t('fmt.paren', { x: l.options_label })) : ''}`;
    const notes = `${l.note ? `<span>${esc(t('cart.note_prefix') + l.note)}</span>` : ''}${l.available ? '' : `<span class="err">${esc(t('group.line_unavailable'))}</span>`}`;
    // 不能點了的只能整行拿掉：減一份還是送不出去
    const edit = () => (l.available ? U.stepper({ qty: l.qty, name: l.name, action: 'group-qty', data: { code: g.code, i: k } })
      : `<button type="button" class="link" data-action="group-remove" data-code="${esc(g.code)}">${esc(t('group.remove'))}<span class="visually-hidden"> ${esc(l.name)}</span></button>`);
    return editable ? `<li class="line"><div><span>${what}</span>${notes}</div>${edit()}</li>` : `<span>${what}</span>${notes}`;
  };
  const list = m.lines.map(line).join('');
  return `<li>${plain ? '' : U.art('friend', { pick: i % 5 })}<div><b>${esc(m.name)}${tags.map((x) => `<small>${esc(x)}</small>`).join('')}</b>
      ${!m.lines.length ? `<span>${esc(t(editable ? 'group.nothing_yet_me' : 'group.nothing_yet'))}</span>` : editable ? '' : list}</div>
    <div class="end">${m.lines.length ? U.price(m.subtotal) : ''}${!owes ? '' : g.is_host && !plain
      ? U.option({ type: 'checkbox', id: `paid-${m.user_id}`, name: 'paid', value: m.user_id, on: m.paid_back, text: esc(t('group.paid_yes')), input: 'group-paid', data: { code: g.code } })
      : `<span>${esc(t(m.paid_back ? 'group.paid_yes' : 'group.paid_no'))}</span>`}</div>${editable && list ? `<ul class="mine">${list}</ul>` : ''}</li>`;
}

function dockOf(g, broken) {
  if (g.status === 'open') {
    const mine = g.members.find((m) => m.is_me);
    return U.dock(`<button type="button" class="btn${g.is_host && g.total ? ' alt' : ''}" data-action="group-add" data-code="${esc(g.code)}" data-rid="${esc(g.restaurant_id)}">${esc(t(mine.lines.length ? 'group.change_mine' : 'group.add_food'))}</button>
      ${g.is_host ? `<button type="button" class="btn" data-action="group-checkout" data-code="${esc(g.code)}"${!g.total || broken ? ' disabled' : ''}>${esc(t('group.place'))}${g.total ? ` ${U.price(g.total)}` : ''}</button>` : ''}`);
  }
  return g.is_host && g.order_id ? U.dock(`<a class="btn" href="#order-${esc(g.order_id)}">${esc(t('group.view_order'))}</a>`) : '';
}

// 還沒加入：看得到是誰開的團、哪一家，輸入自己的名字加入
function joinView(g) {
  const open = g.status === 'open';
  return U.page(`${picnic(g, t('group.join'))}${codeBand(g)}
    <p class="lead">${esc(t('group.join_title', { name: g.host_name, place: g.restaurant_name }))}</p>
    ${open ? `<form class="paper" data-form="group-join" novalidate><input type="hidden" name="code" value="${esc(g.code)}">
      ${U.field({ name: 'name', label: t('group.your_name'), placeholder: t('group.your_name_ph'), attrs: 'maxlength="20" autocomplete="nickname"', hint: t('group.your_name_hint') })}
      <button type="submit" class="btn">${esc(t('group.join'))}</button></form>` : `<p class="lead err">${esc(t(g.status === 'cancelled' ? 'group.cancelled' : 'group.err.submitted'))}</p>`}`);
}
forms['group-join'] = async (fd) => {
  const code = String(fd.get('code'));
  const g = await run(() => api.groups.join(code, String(fd.get('name') || '').trim()));
  if (!g) return;
  groupMode.set({ code: g.code, rid: g.restaurant_id });
  await rerender();
  announce(t('group.joined', { name: g.host_name }));
};

// 訂單頁的輸入框：打代碼加入
forms['group-code'] = async (fd, form) => {
  const code = String(fd.get('code') || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!code) return U.fieldError(form, 'code', t('group.code_needed'));
  navigate(`group-${code}`);
};

actions['group-copy'] = async (d) => {
  try {
    await navigator.clipboard.writeText(inviteLink(d.code));
    toast(t('group.copied_link'));
  } catch {
    toast(t('group.copy_failed', { code: d.code }));
  }
};

// 後端一次收自己的整份，裡面有一行不能點（售完、下架、規格改了）就全部不收：送出前先去掉
const orderable = (lines) => lines.filter((l) => l.available);

// 自己那幾行的數量：減到 0 就拿掉
actions['group-qty'] = async (d) => {
  const g = await run(() => api.groups.get(d.code));
  const mine = g?.members.find((m) => m.is_me);
  if (!mine) return;
  const lines = mine.lines.map((l) => ({ ...l }));
  const line = lines[Number(d.i)];
  if (!line) { rerender(); return; }
  line.qty = Math.max(0, Math.min(20, line.qty + Number(d.delta)));
  const saved = await run(() => api.groups.setItems(d.code, orderable(lines).filter((l) => l.qty > 0)));
  if (!saved) return;
  await rerender();
  U.keepFocus();
  // 按的時候剛好賣完了：那一行也拿掉了
  announce(line.qty && line.available ? t('group.line_qty', { name: line.name, n: line.qty }) : t('group.line_removed', { name: line.name }));
};
// 拿掉不能點的。有好幾行就一起拿掉：留著任何一行，後端都不收。連按兩次也不會動到別的
actions['group-remove'] = async (d) => {
  const g = await run(() => api.groups.get(d.code));
  if (!g) return;
  const gone = myLines(g).filter((l) => !l.available);
  if (gone.length && !(await run(() => api.groups.setItems(d.code, orderable(myLines(g)))))) return;
  await rerender();
  U.keepFocus();
  if (gone.length) announce(t('group.line_removed', { name: gone.map((l) => l.name).join(t('fmt.list_sep')) }));
};

actions['group-add'] = (d) => {
  groupMode.set({ code: d.code, rid: d.rid });
  navigate(`r-${d.rid}`);
};

actions['group-checkout'] = async (d, el) => {
  if (el?.getAttribute('aria-busy') === 'true') return;
  if (!(await confirmDialog(t('group.checkout_confirm')))) return;
  el?.setAttribute('aria-busy', 'true');
  const g = await run(() => api.groups.checkout(d.code, groupPickup.get(d.code)));
  if (el?.isConnected) el.removeAttribute('aria-busy');
  if (!g) { rerender(); return; }
  groupMode.clear();
  groupPickup.set(d.code, null);
  navigate(`pay-${g.order_id}`);
  toast(t('group.checked_out'));
};

inputs['group-when'] = (el) => groupPickup.set(el.dataset.code, el.value);

actions['group-cancel'] = async (d) => {
  if (!(await confirmDialog(t('group.cancel_confirm'), { danger: true }))) return;
  if (!(await run(() => api.groups.cancel(d.code)))) return;
  if (groupMode.get()?.code === d.code) groupMode.clear();
  await rerender();
  announce(t('group.cancelled'));
};

actions['group-leave'] = async (d) => {
  if (!(await confirmDialog(t('group.leave_confirm')))) return;
  if (!(await run(() => api.groups.leave(d.code)))) return;
  if (groupMode.get()?.code === d.code) groupMode.clear();
  toast(t('group.left'));
  navigate('orders');
};

// 誰已經還錢了
inputs['group-paid'] = async (el) => {
  const g = await run(() => api.groups.setPaidBack(el.dataset.code, el.value, el.checked));
  if (!g) { el.checked = !el.checked; return; }
  await rerender();
  const m = g.members.find((x) => x.user_id === el.value);
  if (m) announce(t(m.paid_back ? 'group.paid_said' : 'group.unpaid_said', { name: m.name }));
};

// 自己在這個團點的
export const myLines = (g) => g?.members.find((m) => m.is_me)?.lines ?? [];

// 點餐時「加到團購」：品項頁（加 line.qty 份）和菜單架子上的加減（±1）都用這個。
// 同品項、同規格、同備註的併成一行；回傳那一行現在幾份，沒成功是 null（已經跳過提示）
export async function changeInGroup(gm, line) {
  const g = await run(() => api.groups.get(gm.code));
  if (!g) return null;
  if (g.status !== 'open') { groupMode.clear(); toast(t(g.status === 'cancelled' ? 'group.cancelled' : 'group.err.submitted')); return null; }
  if (!g.joined) { groupMode.clear(); toast(t('group.err.join_first')); return null; }
  const lines = orderable(myLines(g)).map((l) => ({ ...l }));
  const ids = (l) => [...l.option_ids].sort().join();
  let same = lines.find((l) => l.menu_item_id === line.menu_item_id && (l.note || '') === (line.note || '') && ids(l) === ids(line));
  if (!same) lines.push((same = { ...line, qty: 0 }));
  same.qty = Math.max(0, Math.min(20, same.qty + line.qty));
  return (await run(() => api.groups.setItems(gm.code, lines.filter((l) => l.qty > 0)))) ? same.qty : null;
}
export const addToGroup = async (gm, line) => (await changeInGroup(gm, line)) !== null;

actions['group-mode-off'] = async () => {
  groupMode.clear();
  await rerender();
  announce(t('group.mode_off_said'));
};

// 訂單頁：自己的團＋加入團購的輸入框
export async function groupsSection() {
  let groups = [];
  try { groups = await api.groups.mine(); } catch { /* 沒有團購功能的後端：只顯示輸入框 */ }
  const shown = groups.filter((g) => g.status === 'open' || (g.status === 'submitted' && g.order_status && g.order_status !== 'picked_up' && g.order_status !== 'cancelled') || (g.status === 'submitted' && g.order_status !== 'cancelled' && g.is_host && g.members.some((m) => !m.is_host && m.subtotal && !m.paid_back))).slice(0, 5);
  const row = (g) => `<li><a href="#group-${esc(g.code)}">${U.icon('group')}<span><b>${esc(g.restaurant_name)}</b><span class="num">${esc(g.status === 'open' ? t('group.still_open', { n: g.members.length }) : t('group.placed', { status: g.order_status ? t('group.order_st.' + g.order_status) : '' }))}</span></span>${U.icon('chev', 12)}</a></li>`;
  return `<section class="part"><h2 class="pix">${esc(t('orders.groups'))}</h2>${shown.length ? `<ul class="rows">${shown.map(row).join('')}</ul>` : ''}
    <form class="join" data-form="group-code" novalidate>${U.field({ name: 'code', label: t('group.have_code'), placeholder: t('group.code_eg'), attrs: 'maxlength="8" autocomplete="off" autocapitalize="characters" spellcheck="false"', after: `<button type="submit">${esc(t('group.join_short'))}</button>` })}</form></section>`;
}
