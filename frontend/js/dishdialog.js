// 選規格、備註、份數的面板：AI 點餐的訂單卡用這個
import { t } from './i18n.js';
import { actions, forms, inputs, openModal, closeModal, toast } from './router.js';
import { esc, unit } from './components.js';
import * as U from './parts.js';
import { chosenOf } from './stalls.js';

export const MAX_QTY = 20;
let open = null; // 正在選的這一道：openDish 收到的東西

// item：菜單上的品項；picked：先選好的規格代號（'rice:less'）
// save({ chosen, note, qty })：存好才關掉，丟例外就留著讓人改；qty 是 0 表示拿掉
// then()：關掉之後（重畫頁面）
export function openDish({ item, picked, note, qty, save, then }) {
  open = { item, save, then };
  const group = (g) => `<fieldset class="group"><legend><b>${esc(g.name)}</b><span>${esc(g.required ? t('item.required') : t('item.up_to', { n: g.max_select }))}</span></legend>
    <div class="opts">${g.choices.map((c) => U.option({ type: g.required ? 'radio' : 'checkbox', id: `dish-${g.id}-${c.id}`, name: g.id, value: c.id, on: picked.includes(`${g.id}:${c.id}`), text: `${esc(c.label)}${c.price_delta ? `<small class="num">+${unit(c.price_delta)}</small>` : ''}` })).join('')}</div></fieldset>`;
  openModal(`<form class="sheet" data-form="dish" data-input="dish-total" role="dialog" aria-modal="true" aria-labelledby="dish-title" novalidate>
    <header><h2 class="pix" id="dish-title">${esc(item.name)}</h2><button type="button" class="back" data-action="modal-close" aria-label="${esc(t('common.close'))}">${U.icon('close')}</button></header>
    ${item.option_groups.map(group).join('')}
    <div class="group"><label for="dish-note"><b>${esc(t('item.note'))}</b><span>${esc(t('item.note_optional'))}</span></label>
      <div class="in"><input id="dish-note" name="__note" maxlength="60" autocomplete="off" value="${esc(note)}" placeholder="${esc(t('item.note_ph'))}"></div></div>
    <div class="finish">${U.stepper({ qty, name: item.name, action: 'dish-qty', min: 1, max: MAX_QTY })}<button type="submit" class="btn">${esc(t('dish.done'))} <span class="num" id="dish-total"></span></button></div>
    <button type="button" class="link" data-action="dish-remove">${esc(t('dish.remove'))}</button>
  </form>`);
  showTotal();
}

const form = () => document.querySelector('form[data-form=dish]');
const quantity = () => Number(form().querySelector('.finish output').textContent);
const chosen = (fd) => chosenOf(open.item, open.item.option_groups.flatMap((g) => fd.getAll(g.id).map((id) => `${g.id}:${id}`)));
function showTotal() {
  const each = open.item.price + chosen(new FormData(form())).reduce((sum, c) => sum + c.price_delta, 0);
  document.getElementById('dish-total').outerHTML = U.price(each * quantity()).replace('<span', '<span id="dish-total"');
}
inputs['dish-total'] = showTotal;
actions['dish-qty'] = (d, el) => {
  const n = Math.max(1, Math.min(MAX_QTY, quantity() + Number(d.delta)));
  const step = el.closest('.step');
  step.querySelector('output').textContent = n;
  step.querySelector('[data-delta="-1"]').toggleAttribute('aria-disabled', n <= 1);
  step.querySelector('[data-delta="1"]').toggleAttribute('aria-disabled', n >= MAX_QTY);
  showTotal();
};

async function finish(result) {
  const { save, then } = open;
  await save(result);
  closeModal();
  await then();
}
forms.dish = async (fd) => {
  const over = open.item.option_groups.find((g) => !g.required && fd.getAll(g.id).length > g.max_select);
  if (over) { toast(t('item.max_reached', { n: over.max_select })); return; }
  await finish({ chosen: chosen(fd), note: String(fd.get('__note') || '').trim(), qty: quantity() });
};
actions['dish-remove'] = () => finish({ chosen: [], note: '', qty: 0 });
