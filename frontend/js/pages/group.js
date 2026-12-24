// 團購（多人分帳）：一個人在攤位開團、把代碼傳給朋友；大家各自點自己的，
// 開團的人一次結帳成一張訂單（每個品項標著是誰的），畫面算出每個人要給開團的人多少錢，
// 開團的人可以勾誰已經還錢了。錢怎麼還（現金、轉帳）在系統外面
import { api } from '../api.js';
import { t } from '../i18n.js';
import { groupMode } from '../store.js';
import { actions, forms, navigate, rerender, refresh, poll, toast, announce, confirmDialog } from '../router.js';
import * as C from '../components.js';

const { esc, money, unit } = C;
const phone = (inner) => `<div class="phone">${inner}</div>`;
const idleRefresh = () => {
  const a = document.activeElement;
  if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')) return;
  refresh();
};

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
];
export function groupError(err) {
  const msg = String(err?.message || err);
  const hit = KNOWN.find(([re]) => re.test(msg));
  return hit ? t(hit[1]) : msg;
}
async function run(fn) {
  try { return await fn(); } catch (err) { toast(groupError(err)); return null; }
}

const inviteLink = (code) => `${location.href.split('#')[0]}#group-${code}`;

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
  try { g = await api.groups.get(code); } catch (err) {
    return phone(`${C.TopBar({ title: t('group.title'), back: 'orders' })}<main class="main"><p class="empty">${esc(groupError(err))}</p></main>`);
  }
  if (!g.joined) return joinView(g);
  // 跟訂單頁一樣放慢一點，尖峰時少打幾次 API
  if (g.status === 'open') poll(idleRefresh, 8000);
  else if (g.order_status && !['picked_up', 'cancelled'].includes(g.order_status)) poll(idleRefresh, 12000);
  const mine = g.members.find((m) => m.is_me);
  return phone(`${C.TopBar({ title: t('group.title_at', { name: g.restaurant_name }), back: 'orders' })}
    <main class="main group" style="--sc:${C.tint(g.restaurant_id)}">
      ${codeCard(g)}
      ${statusNote(g, mine)}
      <div class="sec"><h2>${esc(t('group.members'))}</h2><span class="aside num">${esc(t('group.people', { n: g.members.length }))}</span></div>
      <div class="gmembers">${g.members.map((m) => memberBlock(g, m)).join('')}</div>
      <div class="sum"><span>${esc(t('group.total'))}</span><b>${money(g.total)}</b></div>
      ${g.status === 'open' ? openActions(g) : ''}
    </main>
    ${dock(g)}`);
}

function codeCard(g) {
  if (g.status !== 'open') return '';
  return `<section class="gcode" aria-label="${esc(t('group.code_label', { code: g.code.split('').join(' ') }))}">
    <span class="lab">${esc(t('group.code'))}</span>
    <span class="code num" aria-hidden="true">${esc(g.code)}</span>
    <p class="hint">${esc(t('group.invite_hint'))}</p>
    <div class="gcode__acts">
      ${C.Button({ label: t('group.copy_link'), size: 'sm', action: 'group-copy', data: { code: g.code } })}
      ${C.Button({ label: t('group.copy_code'), size: 'sm', style: 'text', action: 'group-copy', data: { code: g.code, only: 'code' } })}
    </div>
  </section>`;
}

function statusNote(g, mine) {
  if (g.status === 'cancelled') return C.Note({ text: t('group.cancelled'), kind: 'err' });
  if (g.status === 'open') return g.members.some((m) => m.lines.some((l) => !l.available)) ? C.Note({ text: t('group.unavailable_note'), kind: 'err' }) : '';
  const st = g.order_status ? t('group.order_st.' + g.order_status) : '';
  const owe = g.is_host ? t('group.host_collects', { amount: money(g.total - (mine?.subtotal ?? 0)) })
    : mine?.paid_back ? t('group.you_paid_back', { name: g.host_name })
    : t('group.you_owe', { name: g.host_name, amount: money(mine?.subtotal ?? 0) });
  return `<div class="gstatus">${C.Note({ text: `${t('group.submitted')}${st ? ' ' + t('group.order_now', { status: st }) : ''}`, kind: 'ok' })}<p class="gowe">${esc(owe)}</p></div>`;
}

function memberBlock(g, m) {
  const editable = g.status === 'open' && m.is_me;
  const tags = [m.is_host && t('group.host'), m.is_me && t('group.you')].filter(Boolean);
  const paid = g.status === 'submitted' && !m.is_host
    ? (g.is_host
      ? `<button type="button" class="gpaid${m.paid_back ? ' is-on' : ''}" data-action="group-paid" data-code="${esc(g.code)}" data-uid="${esc(m.user_id)}" data-paid="${m.paid_back ? '0' : '1'}" aria-pressed="${m.paid_back}">${esc(t(m.paid_back ? 'group.paid_yes' : 'group.paid_mark'))}</button>`
      : `<span class="gpaid${m.paid_back ? ' is-on' : ''}">${esc(t(m.paid_back ? 'group.paid_yes' : 'group.paid_no'))}</span>`)
    : '';
  const lines = m.lines.length
    ? `<ul class="linelist">${m.lines.map((l, i) => lineRow(g, m, l, i, editable)).join('')}</ul>`
    : `<p class="quiet gempty">${esc(t(m.is_me ? 'group.nothing_yet_me' : 'group.nothing_yet'))}</p>`;
  return `<section class="gmember" aria-label="${esc(m.name)}">
    <div class="gmember__head"><h3>${esc(m.name)}${tags.map((x) => `<span class="gtag">${esc(x)}</span>`).join('')}</h3>
      <span class="gsub num">${money(m.subtotal)}</span>${paid}</div>
    ${lines}
  </section>`;
}

function lineRow(g, m, l, i, editable) {
  const meta = [l.options_label, l.note ? t('cart.note_prefix') + l.note : '', l.available ? '' : t('group.line_unavailable')].filter(Boolean);
  return `<li class="line${l.available ? '' : ' line--off'}">
    <span class="nm">${esc(l.name)}${meta.map((x) => `<span class="lopt">${esc(x)}</span>`).join('')}</span>
    ${editable ? C.QtyStepper({ qty: l.qty, action: 'group-qty', data: { code: g.code, i }, max: 20, name: l.name }) : `<span class="gq num">× ${esc(l.qty)}</span>`}
    <span class="sub">${unit(l.subtotal)}</span>
  </li>`;
}

function openActions(g) {
  const acts = [
    C.Button({ label: t('group.add_food'), style: 'primary', block: true, action: 'group-add', data: { code: g.code, rid: g.restaurant_id } }),
    g.is_host
      ? C.Button({ label: t('group.cancel'), style: 'danger', size: 'sm', action: 'group-cancel', data: { code: g.code } })
      : C.Button({ label: t('group.leave'), style: 'text', size: 'sm', action: 'group-leave', data: { code: g.code } }),
  ];
  return `<div class="gacts">${acts.join('')}</div>`;
}

function dock(g) {
  let cta = '';
  if (g.status === 'open' && g.is_host) {
    const blocked = !g.total || g.members.some((m) => m.lines.some((l) => !l.available));
    cta = C.Cta({ label: t('group.checkout'), figure: money(g.total), action: 'group-checkout', data: { code: g.code }, disabled: blocked });
  } else if (g.status === 'open') {
    cta = `<p class="gwait">${esc(t('group.wait_host', { name: g.host_name }))}</p>`;
  } else if (g.status === 'submitted' && g.is_host && g.order_id) {
    cta = C.Cta({ label: t('group.view_order'), href: `order-${g.order_id}` });
  }
  return cta ? `<div class="dock" role="region" aria-label="${esc(t('a11y.page_actions'))}">${cta}</div>` : '';
}

// 還沒加入：看得到是誰開的團、哪一家，輸入自己的名字加入
function joinView(g) {
  const open = g.status === 'open';
  return phone(`${C.TopBar({ title: t('group.title'), back: 'orders' })}
    <main class="main">
      <section class="gjoin">
        <h2>${esc(t('group.join_title', { name: g.host_name, place: g.restaurant_name }))}</h2>
        ${open ? `<form data-form="group-join" class="gjoin__form" novalidate>
          <input type="hidden" name="code" value="${esc(g.code)}">
          ${C.TextField({ label: t('group.your_name'), name: 'name', placeholder: t('group.your_name_ph'), extra: 'maxlength="20" autocomplete="nickname"', hint: `<p class="hint">${esc(t('group.your_name_hint'))}</p>` })}
          ${C.Button({ label: t('group.join'), style: 'primary', block: true, type: 'submit' })}
        </form>` : C.Note({ text: t(g.status === 'cancelled' ? 'group.cancelled' : 'group.err.submitted'), kind: 'err' })}
      </section>
    </main>`);
}
forms['group-join'] = async (fd) => {
  const code = String(fd.get('code'));
  const g = await run(() => api.groups.join(code, String(fd.get('name') || '').trim()));
  if (!g) return;
  groupMode.set({ code: g.code, rid: g.restaurant_id });
  await rerender();
  announce(t('group.joined', { name: g.host_name }));
};

// 「我的訂單」頁的輸入框：打代碼加入
forms['group-code'] = async (fd) => {
  const code = String(fd.get('code') || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!code) { toast(t('group.code_needed')); return; }
  navigate(`group-${code}`);
};

actions['group-copy'] = async (d) => {
  const text = d.only === 'code' ? d.code : inviteLink(d.code);
  try {
    await navigator.clipboard.writeText(text);
    toast(t(d.only === 'code' ? 'group.copied_code' : 'group.copied_link'));
  } catch {
    toast(t('group.copy_failed', { code: d.code }));
  }
};

// 自己那幾行的數量：減到 0 就拿掉
actions['group-qty'] = async (d) => {
  const g = await run(() => api.groups.get(d.code));
  const mine = g?.members.find((m) => m.is_me);
  if (!mine) return;
  const lines = mine.lines.map((l) => ({ ...l }));
  const line = lines[Number(d.i)];
  if (!line) { rerender(); return; }
  line.qty = Math.max(0, Math.min(20, line.qty + Number(d.delta)));
  const saved = await run(() => api.groups.setItems(d.code, lines.filter((l) => l.qty > 0)));
  if (!saved) return;
  await rerender();
  if (!document.getElementById('app').contains(document.activeElement)) {
    const h = document.querySelector('#app h1');
    if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
  }
  announce(line.qty ? t('group.line_qty', { name: line.name, n: line.qty }) : t('group.line_removed', { name: line.name }));
};

actions['group-add'] = (d) => {
  groupMode.set({ code: d.code, rid: d.rid });
  navigate(`r-${d.rid}`);
};

actions['group-checkout'] = async (d, el) => {
  if (el?.getAttribute('aria-busy') === 'true') return;
  if (!(await confirmDialog(t('group.checkout_confirm')))) return;
  el?.setAttribute('aria-busy', 'true');
  const g = await run(() => api.groups.checkout(d.code));
  if (el?.isConnected) el.removeAttribute('aria-busy');
  if (!g) { rerender(); return; }
  groupMode.clear();
  navigate(`pay-${g.order_id}`);
  toast(t('group.checked_out'));
};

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

actions['group-paid'] = async (d) => {
  const g = await run(() => api.groups.setPaidBack(d.code, d.uid, d.paid === '1'));
  if (!g) return;
  await rerender();
  const m = g.members.find((x) => x.user_id === d.uid);
  if (m) announce(t(m.paid_back ? 'group.paid_said' : 'group.unpaid_said', { name: m.name }));
};

// 點餐時「加到團購」：從品項頁或菜單卡片呼叫。同品項、同規格、同備註的併成一行
export async function addToGroup(gm, line) {
  const g = await run(() => api.groups.get(gm.code));
  if (!g) return false;
  if (g.status !== 'open') { groupMode.clear(); toast(t(g.status === 'cancelled' ? 'group.cancelled' : 'group.err.submitted')); return false; }
  const mine = g.members.find((m) => m.is_me);
  if (!mine) { groupMode.clear(); toast(t('group.err.join_first')); return false; }
  const lines = mine.lines.map((l) => ({ ...l }));
  const same = lines.find((l) => l.menu_item_id === line.menu_item_id && (l.note || '') === (line.note || '') && [...l.option_ids].sort().join() === [...line.option_ids].sort().join());
  if (same) same.qty = Math.min(20, same.qty + line.qty);
  else lines.push(line);
  return !!(await run(() => api.groups.setItems(gm.code, lines)));
}

// 攤位頁、品項頁上方：正在幫團購點
export function groupBanner(gm) {
  return `<div class="gbanner" role="status"><span>${esc(t('group.ordering_for', { code: gm.code }))}</span>
    <a class="textlink" href="#group-${esc(gm.code)}">${esc(t('group.back_to_group'))}</a>
    <button type="button" class="lnk" data-action="group-mode-off">${esc(t('group.mode_off'))}</button></div>`;
}
actions['group-mode-off'] = async () => {
  groupMode.clear();
  await rerender();
  announce(t('group.mode_off_said'));
};

// 「我的訂單」頁：加入團購的輸入框＋自己的團
export async function groupsSection() {
  let groups = [];
  try { groups = await api.groups.mine(); } catch { /* 沒有團購功能的後端：只顯示輸入框 */ }
  const shown = groups.filter((g) => g.status === 'open' || (g.status === 'submitted' && g.order_status && g.order_status !== 'picked_up' && g.order_status !== 'cancelled') || (g.status === 'submitted' && g.is_host && g.members.some((m) => !m.is_host && !m.paid_back))).slice(0, 5);
  const row = (g) => `<li><a class="grow-link" href="#group-${esc(g.code)}"><span class="nm">${esc(g.restaurant_name)}</span>
    <span class="mt">${esc(g.status === 'open' ? t('group.row_open', { code: g.code, n: g.members.length }) : t('group.row_done', { status: g.order_status ? t('group.order_st.' + g.order_status) : '' }))}</span></a></li>`;
  return `<div class="sec"><h2>${esc(t('group.section'))}</h2></div>
    ${shown.length ? `<ul class="glist">${shown.map(row).join('')}</ul>` : ''}
    <form class="gcodeform" data-form="group-code" novalidate>
      <label for="f-gcode" class="visually-hidden">${esc(t('group.code'))}</label>
      <div class="input"><input id="f-gcode" name="code" class="num" placeholder="${esc(t('group.code_ph'))}" maxlength="8" autocomplete="off" autocapitalize="characters" spellcheck="false"></div>
      ${C.Button({ label: t('group.join_short'), size: 'sm', type: 'submit' })}
    </form>
    <p class="hint gtip">${esc(t('group.how'))}</p>`;
}
