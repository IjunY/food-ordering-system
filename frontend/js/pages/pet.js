// 夥伴頁：領養熊貓、餵牠、跟牠玩、看牠長大；長大後送去花園，再養一隻。
// 資料和餵食的規則在 js/pet.js，拖曳和撫摸的手勢在 js/petplay.js，畫圖在 js/pixel/
import { api } from '../api.js';
import { t } from '../i18n.js';
import { actions, forms, announce, closeModal, focusKey, openModal, rerender, restoreFocus, toast } from '../router.js';
import { esc, mmdd } from '../components.js';
import * as U from '../parts.js';
import { read, write } from '../store.js';
import { paint, still } from '../pixel/paint.js';
import { BODY, GROUND, SCENES, react, settle } from '../pixel/scenes.js';
import { EAT, FOODS, STEPS, favourite, feed, fx, isGrown, keep, loadPet, percent, percentText, petHome, petName, stage } from '../pet.js';
import { busy, inBag, spotAt, startPlay, toss } from '../petplay.js';
import { tooMuch, zoneOf } from '../toss.js';

const KINDS = Object.keys(FOODS);
const formName = (form) => t(`pet.form.${form}`);
const kindName = () => { const { form } = petHome().pet; return form ? formName(form) : t(`pet.stage.${stage()}`); };
const isFull = () => { const { pet } = petHome(); return !isGrown() && pet.grown >= pet.allowed; };
const bagEmpty = () => KINDS.every((k) => !petHome().bag[k]);

export async function petPage() {
  await loadPet();
  return petHome().pet ? petView() : adoptView();
}

// ---------- 還沒養 ----------
const adoptView = () => U.page(`${U.scene('pet', { label: t('pet.stage.0'), inner: `${U.head(t('nav.pet'))}<p class="say pix" style="right:calc(50% - 36px);top:82px">${esc(t('pet.say.new'))}</p>` })}
  <form class="paper" data-form="pet-adopt" novalidate><h2 class="pix">${esc(t('pet.adopt_title'))}</h2><p>${esc(t('pet.adopt_lead'))}</p>
    ${nameField(t('pet.name'), t('pet.name_1'))}<button type="submit" class="btn">${esc(t('pet.adopt'))}</button></form>`, { bottom: U.tabs('pet') });
const nameField = (label, value) => U.field({ name: 'name', label, value, attrs: 'maxlength="12" autocomplete="off"' });

// ---------- 養著的 ----------
function petLine() {
  if (fx.say) return t(`pet.say.${fx.say}`);
  return t(isGrown() ? 'pet.say.grown' : bagEmpty() ? 'pet.say.none' : read(TOUCHED, false) ? `pet.say.${stage()}` : 'pet.say.touch');
}
const TOUCHED = 'pet_touched'; // 這台瀏覽器摸過牠了：不用再提示可以摸
// 疊在熊貓身上的按鈕：場景是一張畫布，沒有這個就點不到，也不能用鍵盤
function patButton(name) {
  const { h, scale } = SCENES.pet, [bw, bh] = BODY[stage()];
  return `<button type="button" class="pat" data-action="pet-touch" aria-label="${esc(t('pet.touch', { name }))}" style="width:${bw * scale}px;height:${bh * scale}px;bottom:${(h - GROUND) * scale}px"></button>`;
}
function petView() {
  const { pet, bag, goal } = petHome();
  const kind = kindName();
  const small = stage() < 2;
  return U.page(`${U.scene('pet', { label: `${pet.name}${t('fmt.paren', { x: kind })}`, inner: `${U.head(pet.name, { sub: kind })}<p class="say pix" id="pet-say" style="right:calc(50% ${small ? '- 36px' : '+ 34px'});top:${[82, 78, 66, 66][stage()]}px">${U.lines(petLine())}</p>${patButton(pet.name)}` })}
    ${growthBar(pet, goal, kind)}
    ${isGrown() ? `<form class="paper done" data-form="pet-adopt" novalidate><h2 class="pix">${esc(t('pet.grown_title', { name: pet.name }))}</h2><p>${esc(t('pet.grown_lead'))}</p>
      ${nameField(t('pet.new_name'), t(petHome().garden.length % 2 ? 'pet.name_1' : 'pet.name_2'))}<button type="submit" class="btn">${esc(t('pet.move'))}</button></form>` : ''}
    <section class="box"><h2 class="pix">${esc(t('pet.bag'))}<small>${esc(t(isGrown() ? 'pet.bag_kept' : isFull() ? 'pet.full' : bagEmpty() ? 'pet.bag_empty' : 'pet.tap'))}</small></h2>
      <div class="bag">${KINDS.map((k) => `<button type="button" class="food num" data-action="pet-feed" data-food="${k}"${!bag[k] || isGrown() ? ' disabled' : isFull() ? ' aria-disabled="true"' : ''} aria-label="${esc(t('pet.feed', { food: t(`pet.food.${k}`), n: bag[k] }))}">${U.icon(FOODS[k], 48)}<span>${esc(t(`pet.food.${k}`))} × ${bag[k]}</span></button>`).join('')}</div>
      <p class="why">${esc(pet.form ? t('pet.why_form', { food: t(`pet.food.${pet.form}`).toLowerCase() }) : t('pet.why'))}</p></section>
    <ul class="forms num">${KINDS.map((k) => `<li${k === (pet.form ?? favourite()) ? ' class="top"' : ''}>${U.art('form', { pick: k })}<span>${esc(formName(k))}</span><span>${esc(t('pet.eaten', { n: pet.ate[k] }))}</span></li>`).join('')}</ul>
    ${garden()}
    ${isGrown() ? '' : `<div class="foot"><button type="button" class="link" data-action="pet-rename">${esc(t('pet.rename'))}</button></div>`}`, { bottom: U.tabs('pet') });
}
// 一學期的進度：黃色＝長到哪裡，淺黃＝這週還能吃到哪裡（第幾週的旗子插在那裡）
function growthBar(pet, goal, kind) {
  const now = percent();
  const allowed = Math.min(100, (pet.allowed / goal) * 100);
  const spots = [0, ...STEPS, 100];
  const early = now < 22; // 太短，數字放在外面
  return `<section class="life-bar" aria-label="${esc(t('pet.growth'))}">
    <ol class="life" aria-hidden="true">${[0, 1, 2, 3].map((i) => `<li style="left:${(spots[i] + spots[i + 1]) / 2}%">${U.art('life', { pick: i })}</li>`).join('')}</ol>
    <div class="bar" role="progressbar" aria-label="${esc(t('pet.growth'))}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${now.toFixed(1)}" aria-valuetext="${esc(percentText(now) + t('fmt.paren', { x: kind }))}">
      <i class="room" style="width:${allowed}%"></i><i class="fill" style="width:${now}%"></i>${STEPS.map((x) => `<i class="cut" style="left:calc(${x}% - 1px)"></i>`).join('')}
      <b class="pix num${early ? ' out' : ''}" style="left:${early ? Math.max(now, allowed) : now}%">${percentText(now)}</b>${fx.plus ? `<i class="plus pix" style="left:clamp(38px,${now}%,calc(100% - 38px))">+${((1 / goal) * 100).toFixed(1)}%</i>` : ''}</div>
    <span class="pin" style="left:${allowed}%"></span><span class="week num" style="left:clamp(28px,${allowed}%,calc(100% - 30px))">${esc(t('pet.week', { n: pet.week }))}</span></section>`;
}
function garden() {
  const { garden: list } = petHome();
  return `<section class="box"><h2 class="pix">${esc(t('pet.garden'))}</h2>${U.scene('garden', { label: t('pet.garden_scene', { n: list.length }), args: { forms: list.map((x) => x.form) } })}
    <ul class="plots">${list.length ? list.map((x) => `<li><b>${esc(x.name)}</b><span>${esc(formName(x.form))}</span><span class="num">${esc(mmdd(x.finished_at))}</span></li>`).join('') : `<li>${esc(t('pet.garden_empty'))}</li>`}</ul></section>`;
}

// ---------- 動作 ----------
// 餵食後只重畫這一頁，不用再問後端（js/pet.js 會照順序告訴它）
// 手上還拿著飼料時先不要重畫：按著的按鈕會被換掉，放開再補
let stale = false;
function redraw() {
  if (location.hash !== '#pet' || !petHome()?.pet) return;
  if (busy()) { stale = true; return; }
  stale = false;
  const focused = focusKey();
  document.getElementById('app').innerHTML = petView();
  restoreFocus(focused);
  paint();
}
// 只換對話框裡的字
function speak() {
  const el = document.getElementById('pet-say');
  if (el && petHome()?.pet) el.innerHTML = U.lines(petLine());
}
let later;
function sayFor(word, ms) {
  fx.say = word;
  clearTimeout(later);
  later = setTimeout(() => {
    const fed = fx.plus;
    fx.say = null;
    fx.plus = false;
    if (fed) redraw(); else speak();
  }, ms);
}
// 餵一份。回傳牠吃了沒
function give(food) {
  const before = stage();
  const result = feed(food, (err) => { toast(err.message || String(err)); redraw(); });
  if (result === 'empty' || result === 'grown') return false;
  if (result === 'full') {
    fx.no = 8;
    sayFor('full', 2600);
    announce(t('pet.fed_full', { name: petName() }));
  } else {
    fx.plus = true;
    sayFor('yum', EAT * 110 + (stage() > before ? 2200 : 700));
    announce(t('pet.fed', { food: t(`pet.food.${food}`), percent: percentText(percent()) }));
  }
  redraw();
  return result === 'ok';
}
// 點一下（或按鍵盤）：飼料自己飛過去
actions['pet-feed'] = (d) => {
  const from = inBag(d.food);
  if (give(d.food) && from) toss(d.food, from);
};

// ---------- 摸牠 ----------
// 摸到哪裡 → 反應（pixel/scenes.js 的 ACTS）；每一種有兩句話輪流說
const REACT = { head: 'pat', belly: 'laugh', feet: 'hop', baby: 'stir' };
const said = {};
// spot：愛心從場景的哪一格冒出來
function answer(where, word, { spot = null, ms = 1900 } = {}) {
  const again = fx.say === word; // 還在摸：同一句話不用再唸一次
  react(where);
  if (spot) fx.hearts.push({ ...spot, t: 0 });
  if (still.matches) settle(); // 關掉動畫：只說話
  sayFor(word, ms);
  if (again) return;
  speak();
  announce(t(`pet.say.${word}`).replace('\n', ' '));
  if (!read(TOUCHED, false)) write(TOUCHED, true);
}
let pokes = [];
actions['pet-touch'] = (_, el, ev) => {
  if (fx.eat || fx.grow || fx.act?.name === 'sulk') return; // 正在吃、正在長大、正在生氣
  const box = el.getBoundingClientRect();
  const keyboard = !ev.detail; // 用鍵盤按的沒有位置：摸頭
  const x = keyboard ? box.left + box.width * 0.75 : ev.clientX;
  const y = keyboard ? box.top + box.height * 0.3 : ev.clientY;
  pokes = [...pokes, ev.timeStamp].slice(-10);
  if (stage() && tooMuch(pokes)) { pokes = []; answer('sulk', 'sulk', { ms: 3500 }); return; }
  const zone = stage() ? zoneOf((y - box.top) / box.height) : 'baby';
  said[zone] = (said[zone] ?? 0) % 2 + 1;
  answer(REACT[zone], `${zone}${said[zone]}`, { spot: spotAt(x, y) });
};
startPlay({
  give,
  // 飼料靠近嘴邊、又拿走
  aim(near) {
    if (fx.eat) return;
    fx.act = null;
    fx.plus = false;
    fx.say = near && !isFull() ? 'aim' : null;
    clearTimeout(later);
    speak();
  },
  // 來回摸：一直舒服，愛心跟著手
  stroke(spot) {
    if (!fx.eat && !fx.grow) answer(stage() ? 'pat' : 'stir', 'stroke', { spot, ms: 1600 });
  },
  end() { if (stale) redraw(); else if (fx.say === 'aim') { fx.say = null; speak(); } },
});
const readName = (fd, form) => {
  const name = String(fd.get('name') || '').trim();
  if (!name) U.fieldError(form, 'name', t('pet.need_name'));
  return name;
};
// 領養第一隻，或長大的送去花園、再養一隻
forms['pet-adopt'] = async (fd, form) => {
  const name = readName(fd, form);
  if (!name) return;
  const old = petHome().pet?.name;
  keep(await api.pet.adopt(name));
  fx.hi = 24;
  await rerender();
  window.scrollTo(0, 0);
  toast(t(old ? 'pet.moved' : 'pet.adopted', { old, name }));
};
actions['pet-rename'] = () => {
  openModal(`<form class="dialog" data-form="pet-rename" role="dialog" aria-modal="true" aria-label="${esc(t('pet.rename'))}" novalidate>${nameField(t('pet.rename'), petName())}
    <div class="dialog__foot"><button type="button" class="btn" data-action="modal-close">${esc(t('common.cancel'))}</button><button type="submit" class="btn btn--primary">${esc(t('common.save'))}</button></div></form>`);
};
forms['pet-rename'] = async (fd, form) => {
  const name = readName(fd, form);
  if (!name) return;
  keep(await api.pet.rename(name));
  closeModal();
  await rerender();
  toast(t('pet.renamed'));
};
