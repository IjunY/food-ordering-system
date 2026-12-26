// AI 點餐：一段對話，從想吃什麼、放進購物車、送出、取餐時付或線上付，到團購，都可以用說的。
//
// AI（後端 app/assistant）要做什麼，後端檢查過，由這裡照著做：改購物車、列餐點、秀訂單、改自己在團購點的，
// 還有對方說清楚了的取消、加入、退出。送出訂單和付款一定要對方自己點頭（confirm.js）；打字、點按鈕、用說的（talk.js）走同一條路，就是這裡的 respond。
// 購物車跟其他頁是同一台，在哪一頁改都一樣。對話存在哪裡、用什麼語言見 chat.js，卡片的樣子見 chatcards.js。
import { api } from '../api.js';
import { t, getLang, inLang, loadPhrases } from '../i18n.js';
import { cart, groupPickup, inPractice, read, remove, session } from '../store.js';
import { actions, forms, inputs, redirect, poll, toast, announce, confirmDialog, focusKey, restoreFocus } from '../router.js';
import * as C from '../components.js';
import * as U from '../parts.js';
import { petName, warmPet } from '../pet.js';
import { stall, knownStall, chosenOf, withDefaults } from '../stalls.js';
import { loadPayMethods, lastPay, methodOf, wayOf, unpaid } from '../pay.js';
import { openDish, MAX_QTY } from '../dishdialog.js';
import { canTalk, talking, readsAll, startTalking, doInstead, talkBar, tell } from '../talk.js';
import { doubts, meansAll } from '../yesno.js';
import { chat, load, save, push, say, drop, seen, stageOf, stillMine, appLang, inChat, followTongue, errorText, orderOf, keepOrder, freshOrder, loadFor } from '../chat.js';
import { logHtml } from '../chatcards.js';
import { attach, cardsFor, clearly, openAsks, shortOf, meaningOf, settle, changedSince, forgetReadOut, cancelText } from '../confirm.js';
import { knownGroup, keepGroup, loadGroup, loadMine, myself, moving, enter, pickupNo } from '../groupchat.js';
import { sameIds, newLineId, checkoutOf, addOrderToCart } from './customer.js';
import { inviteLink } from './group.js';

const { esc, money } = C;
const SENT = 20; // 每次給 AI 看的訊息數
const LIVE = ['pending_payment', 'paid', 'accepted', 'preparing', 'ready'];

// 後端有開 AI 才能聊。使用教學用的是假資料，進行中先不能用
let enabled = false;
const canChat = async () => !inPractice() && session.get()?.user?.role === 'customer' && (enabled ||= await api.assistantEnabled());

// ======================= 畫面 =======================
// 購物車列：剛剛那張訂單卡上沒有的才需要（卡片本身就是購物車）
const under = () => (cart.get().stores.every((g) => chat.messages.at(-1)?.checkout?.includes(g.restaurant_id)) ? '' : U.cartBar()) + U.tabs('chat');
const sky = () => U.scene('chat', { label: t('chat.scene', { name: petName() }), inner: U.head(t('nav.chat')) });
// 只換對話那一塊和下面的分頁列：輸入框不能重畫，不然會打斷注音選字
function draw(bottom) {
  const el = document.getElementById('chat-log');
  if (!el) return;
  const inside = el.contains(document.activeElement);
  const focused = inside ? focusKey() : null;
  el.innerHTML = logHtml();
  restoreFocus(focused);
  // 剛按的按鈕不在了：焦點留在對話裡，用鍵盤或螢幕報讀的人不會被丟回頁首
  if (inside && !el.contains(document.activeElement)) el.focus({ preventScroll: true });
  document.getElementById('chat-under').innerHTML = under();
  if (bottom) toBottom();
}
// 先用手上的資料畫，缺的（或太舊的）拿到之後再畫一次
let paintSeq = 0;
async function paint({ bottom = false } = {}) {
  const seq = ++paintSeq;
  draw(bottom);
  if (await loadFor(chat.messages) && seq === paintSeq) draw(bottom);
}
const toBottom = () => window.scrollTo(0, document.documentElement.scrollHeight);
const atBottom = () => window.scrollY + window.innerHeight > document.documentElement.scrollHeight - 60;

// 顧客一打開 App 的地方（store.js 的 homeOf）。沒有開 AI、或正在看使用教學，就到攤位頁
export async function startPage() {
  redirect((await canChat()) ? 'chat' : 'home');
  return '';
}

let goOnTalking = false; // 用說的付款去了，回來接著說
export async function chatPage() {
  const [ready] = await Promise.all([canChat(), warmPet()]);
  if (!ready) return closedPage();
  load();
  remove('pay_back'); // 已經回到對話了（見 backFromPayment）
  const [orders] = await Promise.all([api.listMyOrders().catch(() => []), loadPayMethods(), loadFor(chat.messages).catch(console.error)]);
  U.noteOrders([]);
  orders.forEach(keepOrder);
  chat.past = orders;
  tellNews();
  chat.lastOrder = orders.find((o) => o.status !== 'cancelled' && !unpaid(o) && !o.group_code) ?? null;
  poll(watch, 6000);
  // 畫面放上去之後捲到最新的一句
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (chat.messages.length) toBottom();
    if (goOnTalking) startTalking(voice, unanswered, { back: true });
    goOnTalking = false;
  }));
  return U.page(`${sky()}<div id="chat-log" role="region" aria-label="${esc(t('chat.log'))}" tabindex="-1">${logHtml()}</div>`, {
    look: 'talk',
    bottom: `${talkBar()}<div class="ask" id="chat-composer"${talking() ? ' hidden' : ''}><form class="in" data-form="chat">
        <textarea id="chat-input" name="text" rows="1" maxlength="2000" enterkeyhint="send" autocomplete="off" data-input="chat-draft" aria-label="${esc(t('chat.input'))}" placeholder="${esc(t('chat.input_ph'))}">${esc(chat.draft)}</textarea>
        ${canTalk ? `<button type="button" id="chat-mic" data-action="chat-mic" aria-label="${esc(t('chat.mic'))}">${U.icon('mic')}</button>` : ''}
        <button type="submit" aria-label="${esc(t('chat.send'))}">${U.icon('next')}</button>
      </form></div><div id="chat-under">${under()}</div>`,
  });
}
// 不能聊的時候：老實說為什麼，指一條路
const closedPage = () => U.page(`${sky()}<div class="msgs">${(inPractice() ? ['chat.after_tour'] : ['chat.soon', 'chat.not_yet']).map((key) => `<div class="msg"><p>${esc(t(key))}</p></div>`).join('')}
    <a class="btn" href="#home">${esc(t('cart.browse'))}</a></div>`, { look: 'talk', bottom: under() });

// ======================= 一來一往 =======================
// 回答會改到同一份對話和購物車，答完再讓人按
function waiting() {
  if (chat.busy) toast(t('chat.wait_answer'));
  return chat.busy;
}
// 一則訊息要唸出來的：AI 的話，和 App 接著問的那句（兩個的語言可能不一樣，見 chat.js 的 appLang）
// 全部唸出來的時候，看著畫面回答的那種（brief）還要加上卡片裡列的
const partsOf = (m) => [
  { text: m.text, lang: m.tongue ?? m.lang },
  { text: readsAll() && m.brief ? inLang(m.lang, () => listed(m)) : '', lang: m.lang },
  { text: m.tail, lang: m.lang },
].filter((p) => p.text);
function listed(m) {
  const dish = ({ id, rid }) => { const s = knownStall(rid); const x = s?.items.get(id); return x && [x.name, s.r.name, money(x.price)]; };
  const place = (rid) => { const s = knownStall(rid); return s && [s.r.name, U.waitText(s.r)]; };
  return [...(m.items ?? []).map(dish), ...(m.stalls ?? []).slice(0, 6).map(place)].filter(Boolean).map((x) => x.join(t('chat.comma'))).join('\n');
}

// 對方說了一句話。said：聽到的，比較可能的在前（ears.js）；打字的就一份。
// spoken：是聽來的，可能聽錯；early：一開始聽就有字，開頭可能沒收到；onText：回答寫到哪了。回傳要唸出來的
// asked、whole：插話的人有沒有聽到這一題、有沒有聽完（voice.js）
async function respond(said, { spoken = false, early = false, asked = true, whole = true, onText = null } = {}) {
  if (chat.busy) return [];
  const asks = openAsks();
  const [q] = asks;
  const heard = q && meaningOf(q, said, spoken);
  if (!heard) {
    push({ role: 'user', text: said[0].text });
    return ask({ said, spoken, asks, onText });
  }
  let { means } = heard;
  if (!asked && means !== 'no') return unanswered(); // 還沒聽到問什麼就說好：先問
  if (means === 'again' && q.again) means = 'no'; // 兩個辨識器又聽成相反的：先當作不要
  if (means === 'again' || (early && means !== 'no' && !q.again)) {
    q.again = true;
    return [{ text: inChat(() => t('voice.again', { ask: shortOf(q) })), lang: appLang() }];
  }
  if (spoken && means !== 'no' && changedSince(q)) return unanswered(); // 唸完之後又改過：重唸一次，送出去的一定是唸過的
  return answer(q, means, { words: heard.words, others: asks.slice(1) });
}

// 回答了一題，或按了卡片上同一件事的按鈕（那就沒有 words：對方說的話）
async function answer(q, means, { words = '', others = openAsks().filter((x) => !['kind', 'rid', 'oid', 'code'].every((k) => x[k] === q[k])) } = {}) {
  chat.busy = true;
  const parts = [];
  try {
    if (words) {
      followTongue(words);
      push({ role: 'user', text: words });
      await paint({ bottom: true });
    }
    let m = await settle(q, means, others);
    // 「都送出」：好幾家的一起，中間不用再問。取餐時間過了要重選的那種（問的還是同一家）就停下來問
    while (meansAll(words) && q.kind === 'order' && m.asks[0]?.kind === 'order' && others.includes(m.asks[0])) {
      Object.assign(m, { tail: '', checkout: [] });
      parts.push(...partsOf(m));
      m = await settle(m.asks[0], means, m.asks.slice(1));
    }
    parts.push(...partsOf(m));
  } finally {
    chat.busy = false;
    await paint({ bottom: true });
  }
  return parts;
}

let asking = null; // 正在問 AI：可以停掉的那個開關
// 問 AI，最後一則是對方說的話。asks：還沒回答的題目
async function ask({ said = [], spoken = false, asks = [], onText = null } = {}) {
  chat.busy = true;
  const { owner } = chat;
  const brief = talking() && !readsAll();
  const [q] = asks;
  const [first, ...rest] = said;
  const history = chat.messages.filter((m) => !m.failed).slice(-SENT)
    .map((m) => ({ role: m.role, text: [m.text, m.tail].filter(Boolean).join('\n').slice(0, 2000), items: (m.items ?? []).map((i) => Number(i.id)), groups: m.groups ?? [] }));
  const lines = cart.get().stores.flatMap((g) => g.items);
  const question = chat.messages.at(-1);
  const words = question.text; // 對方自己的話。下面可能換成 AI 改過的字，那個不能拿來決定要做什麼
  const before = chat.messages.at(-2);
  const reply_ = push({ role: 'assistant', text: '', pending: true, brief });
  const stop = new AbortController();
  asking = stop;
  let parts = [];
  try {
    paint({ bottom: true }).catch(console.error); // 不等卡片的資料，馬上去問
    const reply = await api.assistantChat({
      messages: history,
      cart: lines.filter((l) => Number.isInteger(Number(l.menu_item_id)))
        .map((l) => ({ line_id: l.line_id, item_id: Number(l.menu_item_id), quantity: l.qty, option_ids: l.option_ids ?? [], note: l.note ?? '' })),
      lang: chat.tongue, asked: q ? shortOf(q) : null, voice: talking(), read_out: !brief,
      guesses: spoken ? first.guesses : [], also: spoken ? rest.flatMap((s) => [s.text, ...s.guesses]).slice(0, 6) : [],
    }, (text, lang) => {
      reply_.text = text;
      onText?.(text, lang ?? chat.tongue);
      const el = document.getElementById('chat-pending');
      if (!el) return;
      const follow = atBottom(); // 往上滑在看別的，就不要拉回來
      el.className = '';
      el.removeAttribute('aria-label');
      el.textContent = text;
      if (follow) toBottom();
    }, stop.signal);
    asking = null; // 回答到了就會照著做，不能再停
    if (!stillMine(owner)) return [];
    if (reply.heard) question.text = reply.heard; // 聽錯的字，AI 看前後文改回來了
    chat.tongue = reply.lang ?? chat.tongue;
    await loadPhrases(chat.tongue);
    parts = await take(reply, reply_, { q, asks, words, before, unsure: spoken && said.some((s) => doubts(s.text)) });
  } catch (err) {
    if (stop.signal.aborted) { // 對方又說了別的：這句留著沒回，跟下一句一起回答
      drop(reply_);
      return [];
    }
    console.error(err);
    if (!stillMine(owner)) return [];
    Object.assign(reply_, { text: errorText(err), failed: true });
    parts = partsOf(reply_);
  } finally {
    if (asking === stop) asking = null;
    delete reply_.pending;
    if (stillMine(owner)) {
      chat.busy = false;
      save();
      await paint({ bottom: true });
    }
  }
  return parts;
}

// AI 回答了：照著做，把卡片和接著要問的放進 m 這則訊息
async function take(reply, m, { q, asks, words, before, unsure }) {
  Object.assign(m, { text: reply.say, lang: appLang(), tongue: chat.tongue });
  // 換個說法的「不要」：AI 聽懂了就好，反正只是先不做
  if (reply.answer === 'no' && q) {
    delete m.pending;
    if (!reply.say) drop(m);
    return [...partsOf(m), ...partsOf(await settle(q, 'no', asks.slice(1)))];
  }
  // AI 覺得他答應了，但我們自己聽不出來：不算數，請他按按鈕或說「好」
  if (reply.answer && q) {
    Object.assign(m, { text: inChat(() => t('ask.plainly')), tongue: appLang(), ...cardsFor(q) });
    await loadFor([m, { asks }]).catch(console.error);
    return partsOf(attach(m, asks));
  }
  await applyCart(reply);
  const { code, error, note } = await applyGroup(reply.group);
  const ids = (list) => [...new Set(list.filter(Boolean).map(String))];
  const { then, name = null, lines, pay } = reply.group ?? {};
  const next = error ? [] : [
    ...reply.checkout.filter((c) => c.ask).map((c) => ({ kind: 'order', rid: String(c.vendor_id), pay: wayFor(c.pay) })),
    reply.pay && { kind: 'pay', oid: String(reply.pay.order_id), pay: wayFor(reply.pay.how) },
    reply.cancel_order_id && { kind: 'cancel', oid: String(reply.cancel_order_id) },
    then === 'join' && { kind: 'join', code, name, dishes: ownDishes(lines ?? []) },
    then === 'leave' && { kind: 'leave', code },
    then === 'send' && { kind: 'gsend', code, pay: wayFor(pay) },
    then === 'cancel' && { kind: 'gcancel', code },
  ].filter(Boolean);
  Object.assign(m, {
    text: error ?? [reply.say, note].filter(Boolean).join('\n'),
    // 要不要加入還沒回答：先不列餐點
    items: then === 'join' ? [] : reply.items.map((i) => ({ id: String(i.id), rid: String(i.vendor_id) })),
    pictures: reply.pictures,
    stalls: then === 'join' ? [] : reply.vendor_ids.map(String),
    checkout: reply.checkout.map((c) => String(c.vendor_id)),
    pay: Object.fromEntries([
      ...reply.checkout.map((c) => [`r${c.vendor_id}`, wayFor(c.pay)]),
      ...(reply.pay ? [[`o${reply.pay.order_id}`, wayFor(reply.pay.how)]] : []),
    ]),
    orders: ids([...reply.order_ids, reply.cancel_order_id, reply.pay?.order_id]),
    groups: code ? [code] : [],
    chips: reply.quick_replies,
  });
  // 卡片的資料拿齊再一起放上去（不要字先出來、卡片慢一拍才跳出來）；提到的訂單要是最新狀態
  await Promise.all([loadFor([m, { asks }]).catch(console.error), ...m.orders.map((id) => freshOrder(id).catch(console.error))]);
  // 剛剛說了是誰的團、問要不要加入，他回了一個名字：就是用這個名字加入。用說的可能聽錯字，還是問一次
  const [now] = next;
  if (now?.kind === 'join' && now.name && words.includes(now.name) && q?.kind === 'join' && !q.name && q.code === now.code && !talking()) {
    drop(m);
    return partsOf(await settle({ ...now, dishes: now.dishes.length ? now.dishes : q.dishes }, 'yes'));
  }
  // 不用付錢、他自己也說清楚了：直接做，下面那則說結果
  if (next.length === 1 && !unsure && await clearly(now, words, before)) {
    Object.assign(m, { orders: [], groups: [] });
    delete m.pending;
    if (!m.text) drop(m);
    return [...partsOf(m), ...partsOf(await settle(now, 'yes'))];
  }
  // 沒回答剛剛那一題：只是問了別的，就再問一次；AI 接著問別的、列了東西讓人挑，或改了什麼，就不算數了
  const moved = error || next.length || reply.cart.length || reply.checkout.length || reply.group || /[?？]/.test(reply.say) || m.items.length || m.stalls.length || m.chips.length;
  const others = next.some((x) => x.kind === 'order') ? asks.filter((x) => x.kind === 'order' && !next.some((y) => y.rid === x.rid)) : [];
  return partsOf(attach(m, moved ? [...next, ...others] : asks));
}
// 沒說怎麼付：用說的就先算取餐時付（不用碰螢幕），打字的照上次的
const wayFor = (said) => wayOf(methodOf(said ?? (talking() ? 'counter' : lastPay())));

// 對方打的字、點的建議
async function userSays(text) {
  text = text.trim();
  if (!text || waiting()) return;
  await run(() => respond([{ text }]));
}
// 做完把結果唸出來：語音模式用說的，不然交給螢幕報讀
async function run(work) {
  if (talking()) await doInstead(work);
  else announce((await work()).map((p) => p.text).join(' '));
}

// AI 改的購物車（後端檢查過）放進這台裝置的購物車
async function applyCart(reply) {
  for (const c of reply.cart) {
    const rid = String(c.vendor_id);
    const s = await stall(rid);
    const item = s?.items.get(String(c.item_id));
    const items = (cart.store(rid)?.items ?? []).filter((l) => c.quantity || l.line_id !== c.line_id);
    if (c.quantity && item) put(items, item, chosenOf(item, c.option_ids), c.quantity, c.note, c.line_id);
    cart.setStore(rid, s?.r.name, items, { front: c.quantity > 0 });
  }
  for (const c of reply.checkout) {
    if (c.pickup === 'keep') continue;
    Object.assign(checkoutOf(String(c.vendor_id)), { pickup_type: c.pickup, pickup_time: c.pickup_time });
  }
}
const ownDishes = (lines) => lines.map((l) => ({ menu_item_id: String(l.item_id), qty: l.quantity, option_ids: l.option_ids, note: l.note }));
// AI 要改的團購：開團 → 自己點的 → 取餐時間 → 誰還錢了，照順序做。出錯就停下來，把原因說出來。
// 要加入別人的團時什麼都先不做：問過才加入（confirm.js）
async function applyGroup(want) {
  if (!want) return {};
  let { code } = want;
  try {
    if (want.then === 'join') {
      await Promise.all([loadGroup(code), loadMine()]); // 現在在別的團裡的話，問的時候要說
      return { code };
    }
    if (want.open) {
      const g = await api.groups.create(String(want.open.vendor_id), want.open.name);
      keepGroup(g);
      enter(g);
      code = g.code;
    }
    if (want.lines) keepGroup(await api.groups.setItems(code, ownDishes(want.lines)));
    if (want.pickup !== 'keep') groupPickup.set(code, want.pickup_time);
    for (const [uid, paid] of Object.entries(want.paid)) keepGroup(await api.groups.setPaidBack(code, uid, paid));
    if (!knownGroup(code) || want.then) await loadGroup(code); // 要問的是現在的金額和人數
    seen(code);
    return { code, note: want.share ? await invite(code) : '' };
  } catch (err) {
    if (code) await loadGroup(code).catch(console.error);
    return { code, error: errorText(err) };
  }
}
async function invite(code) {
  const copied = await navigator.clipboard?.writeText(inviteLink(code)).then(() => true, () => false);
  return inChat(() => t(copied ? 'group.copied_link' : 'group.copy_failed', { code }));
}
// 放進（或改掉 lineId 那一行）；跟別行同品項、同規格、同備註就併起來
function put(items, item, chosen, qty, note = '', lineId = null) {
  const line = {
    line_id: lineId ?? newLineId(), menu_item_id: item.id, name: item.name,
    option_ids: chosen.map((x) => x.id), options_label: C.optionsText(chosen.map((x) => x.label)),
    unit_price: item.price + chosen.reduce((sum, x) => sum + x.price_delta, 0), qty, note,
  };
  const at = items.findIndex((l) => l.line_id === lineId);
  const same = items.find((l, i) => i !== at && l.menu_item_id === item.id && (l.note || '') === note && sameIds(l.option_ids || [], line.option_ids));
  if (same) {
    same.qty = Math.min(MAX_QTY, same.qty + qty);
    if (at >= 0) items.splice(at, 1);
  } else if (at >= 0) items[at] = line;
  else items.push(line);
}

// ======================= 打字 =======================
function setDraft(text) {
  chat.draft = text;
  const el = document.getElementById('chat-input');
  if (!el) return;
  if (el.value !== text) el.value = text;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}
inputs['chat-draft'] = (el) => setDraft(el.value);
forms.chat = async (fd) => {
  const text = String(fd.get('text') || '');
  if (!text.trim() || waiting()) return;
  setDraft('');
  userSays(text).catch((err) => { console.error(err); toast(err.message); }); // 不等它答完：送出鈕不用一直轉
};
// Enter 送出、Shift+Enter 換行；注音還在選字時的 Enter 是確認選字，不能送出
document.addEventListener('keydown', (ev) => {
  if (ev.target.id !== 'chat-input' || ev.key !== 'Enter' || ev.shiftKey || ev.isComposing || ev.keyCode === 229) return;
  ev.preventDefault();
  ev.target.form.requestSubmit();
});
actions['chat-say'] = (d) => userSays(d.text);
actions['chat-answer'] = async (d) => {
  if (waiting()) return;
  const [q] = openAsks();
  if (q) await run(() => answer(q, d.means, { words: d.text }));
  else await paint(); // 放太久，或別的地方已經處理掉了
};
actions['chat-retry'] = async () => {
  if (waiting()) return;
  if (chat.messages.at(-1)?.failed) drop(chat.messages.at(-1)); // 失敗的那一則，換成新的回答
  await run(ask);
};
actions['chat-clear'] = async () => {
  if (waiting() || !(await confirmDialog(t('chat.clear_ask'), { danger: true, yes: t('chat.clear') }))) return;
  Object.assign(chat, { messages: [], seen: {}, tongue: getLang() });
  save();
  await paint();
  window.scrollTo(0, 0);
};

// ======================= 用說的 =======================
const voice = {
  // 插話：還在想的就不等了；已經在做的（送出訂單、改購物車）先做完，再處理這一句
  async respond(said, more) {
    asking?.abort();
    while (chat.busy) await new Promise((r) => setTimeout(r, 50));
    if (!more.whole) forgetReadOut(); // 沒聽完：下次整張再唸
    return respond(said, { ...more, spoken: true });
  },
  cut: () => { api.assistantEnabled(); }, // 有人插話：後端先準備好下一個，等等回答才快
  // 打開「全部唸出來」：最新的回答從頭唸，還沒送出的訂單每一道都唸
  async readAll() {
    while (chat.busy) await new Promise((r) => setTimeout(r, 50)); // 還在回答：等它答完
    forgetReadOut();
    unanswered();
    const m = chat.messages.at(-1);
    return m?.role === 'assistant' ? partsOf(m) : [];
  },
  // 對話現在的語言先聽；中文、英文都聽（voice.js 決定能不能一起）
  langs: () => [chat.tongue, 'zh', 'en'],
  // 沒回答：再問一次，只問這一次
  remind() {
    const [q] = openAsks();
    if (!q || q.reminded) return [];
    q.reminded = true;
    return [{ text: shortOf(q), lang: appLang() }];
  },
};
// 還沒回答的那一題，換成唸得清楚的版本（看不到卡片的人要知道送出去的是什麼）
function unanswered() {
  const m = chat.messages.at(-1);
  const asks = openAsks();
  if (!asks.length) return goOnTalking ? partsOf(m) : [];
  attach(m, asks);
  paint().catch(console.error);
  return goOnTalking ? partsOf(m) : [{ text: m.tail, lang: m.lang }];
}
actions['chat-mic'] = () => {
  if (waiting()) return;
  forgetReadOut();
  startTalking(voice, unanswered);
};

// ======================= 卡片上的按鈕 =======================
actions['chat-again'] = async (d) => {
  if (waiting()) return;
  const { added, rid, message } = await addOrderToCart(d.oid);
  push({ role: 'user', text: t('chat.again') });
  await loadFor([{ checkout: [rid] }]);
  const m = attach(say(message, added ? { checkout: [rid] } : {}), added ? [{ kind: 'order', rid, pay: wayFor() }] : []);
  await paint({ bottom: true });
  if (talking()) tell(partsOf(m));
};
actions['chat-qty'] = async (d) => {
  const g = cart.store(d.rid);
  const line = g?.items.find((l) => l.line_id === d.line);
  if (line) {
    line.qty = Math.max(0, Math.min(MAX_QTY, line.qty + Number(d.delta)));
    cart.setStore(d.rid, g.restaurant_name, g.items.filter((l) => l.qty > 0));
  }
  await paint();
};
actions['chat-options'] = async (d) => {
  const s = await stall(d.rid);
  const line = cart.store(d.rid)?.items.find((l) => l.line_id === d.line);
  const item = s?.items.get(line?.menu_item_id);
  if (!item) return;
  openDish({
    item, picked: withDefaults(item, line.option_ids ?? []), note: line.note ?? '', qty: line.qty,
    save: ({ chosen, note, qty }) => {
      const items = (cart.store(d.rid)?.items ?? []).filter((l) => qty || l.line_id !== d.line);
      if (qty) put(items, item, chosen, qty, note, d.line);
      cart.setStore(d.rid, s.r.name, items);
    },
    then: () => paint(),
  });
};
// 正在問的那一題跟著卡片上選的變：時間、怎麼付
async function askAgain() {
  const asks = openAsks();
  if (asks.length) attach(chat.messages.at(-1), asks);
  else save();
  await paint();
}
inputs['chat-when'] = async (el) => {
  const { rid, code } = el.dataset;
  if (code) groupPickup.set(code, el.value);
  else Object.assign(checkoutOf(rid), el.value ? { pickup_type: 'scheduled', pickup_time: el.value } : { pickup_type: 'asap', pickup_time: null });
  await askAgain();
};
inputs['chat-way'] = async (el) => {
  const { key } = el.dataset;
  const id = key.slice(1);
  const onIt = (m) => (key[0] === 'r' ? m.checkout?.includes(id) : m.orders?.includes(id) || m.groups?.some((code) => knownGroup(code)?.order_id === id));
  const m = chat.messages.findLast(onIt);
  if (m) m.pay = { ...m.pay, [key]: el.value };
  const q = openAsks().find((x) => (key[0] === 'r' ? x.rid : x.oid) === id);
  if (q) q.pay = el.value;
  await askAgain();
};
// 付款的按鈕：跟說「好」是同一件事
async function press(el, q) {
  if (waiting()) return;
  el.disabled = true;
  el.setAttribute('aria-busy', 'true');
  try { await run(() => answer(q, 'yes')); } finally { if (el.isConnected) { el.disabled = false; el.removeAttribute('aria-busy'); } }
}
actions['chat-order'] = (d, el) => press(el, { kind: 'order', rid: d.rid, pay: d.pay });
actions['chat-pay'] = (d, el) => press(el, { kind: 'pay', oid: d.oid, code: orderOf(d.oid)?.group_code ?? undefined, pay: d.pay });
actions['chat-cancel'] = async ({ oid }) => {
  if (waiting() || !(await confirmDialog(cancelText(orderOf(oid)), { danger: true, yes: t('chat.cancel'), no: t('chat.keep') }))) return;
  if (!waiting()) await run(() => answer({ kind: 'cancel', oid }, 'yes'));
};
// 送出整團：先說清楚幾個人、多少錢，再問一次
actions['chat-gsend'] = async ({ code }) => {
  if (waiting()) return;
  await run(async () => {
    await loadGroup(code);
    const m = attach(say('', { groups: [code] }), [{ kind: 'gsend', code, pay: wayFor() }]);
    await paint({ bottom: true });
    return partsOf(m);
  });
};

// 付款頁（#pay-）和付款完成頁（#paid-）：從對話去付款的，回來時接著對話
export const backFromPayment = (page, paid) => async (params) => {
  const { oid } = params;
  const back = read('pay_back', null);
  if (back?.oid !== oid || !(await canChat())) return page(params);
  remove('pay_back');
  load();
  const later = back.asks ?? [];
  await Promise.all([freshOrder(oid), back.code && loadGroup(back.code), loadPayMethods(), loadFor([{ asks: later }])]);
  // 去付款的時候訂單被取消了（放太久、店家拒單）：說取消了，不再問要不要付
  const lost = orderOf(oid)?.status === 'cancelled';
  // 有哪些付款方式要先拿到才能算 wayFor，不然會變成取餐時付
  const asks = [...(paid || lost ? [] : [{ kind: 'pay', oid, code: back.code, pay: wayFor('online') }]), ...later];
  let m = chat.messages.at(-1);
  const text = inChat(() => (lost ? orderNews(orderOf(oid)) : t(paid ? 'chat.paid' : 'chat.pay_failed')));
  // 已經說了，tellNews 不用再說一次
  if (lost) {
    chat.seen[oid] = 'cancelled';
    if (knownGroup(back.code)) seen(back.code);
  }
  // 「訂單建好了」那句：換成結果就好
  if (m?.role === 'assistant' && (back.code ? m.groups : m.orders)?.includes(back.code ?? oid)) Object.assign(m, { text, tongue: undefined, at: Date.now() });
  else m = say(text, back.code ? { groups: [back.code] } : { orders: [oid] });
  const order = asks.find((q) => q.kind === 'order');
  if (order && asks[0] === order) m.checkout = [order.rid];
  attach(m, asks);
  goOnTalking = !!back.talk;
  redirect('chat');
  return '';
};

// ======================= 進度 =======================
const mentioned = (kind) => [...new Set(chat.messages.flatMap((m) => m[kind] ?? []))];
function orderNews(o) {
  if (!['ready', 'cancelled'].includes(o.status)) return null;
  const text = o.status === 'ready' ? 'chat.ready' : o.payment_status === 'refunded' ? 'chat.lost_refund' : 'chat.lost';
  return t(text, { no: o.pickup_number, place: o.restaurant_location, name: o.restaurant_name, price: money(o.total) });
}
// 開團的人自己送出、自己取消的，不用再告訴他
function groupNews(g, stage) {
  const me = myself(g);
  const facts = { name: g.restaurant_name, host: g.host_name, no: pickupNo(g.order_id) };
  if (stage === 'ready') return t('chat.g_ready', facts);
  if (stage === 'lost') return t('chat.g_lost', facts);
  if (g.is_host) return null;
  if (stage === 'cancelled') return t('chat.g_cancelled', facts);
  // 要給開團的人多少，卡片上有；用聽的才說
  const owes = readsAll() && me?.subtotal && !me.paid_back;
  return stage === 'sent' && me ? t('chat.g_sent', facts) + (owes ? t('chat.g_owe', { host: g.host_name, price: money(me.subtotal) }) : '') : null;
}
// 做好了、被取消了、團購送出了：在對話裡說一聲。看過的狀態跟對話一起存，
// 所以離開這頁或重新整理再回來，不會漏掉，也不會說第二次。AI 正在回答時先不說，等下一次
function tellNews() {
  if (chat.busy) return false;
  const now = [
    ...mentioned('orders').filter(orderOf).map((id) => ({ key: id, stage: orderOf(id).status, text: () => orderNews(orderOf(id)), card: { orders: [id] } })),
    ...mentioned('groups').filter((code) => knownGroup(code)?.joined).map((code) => ({ key: `g:${code}`, stage: stageOf(knownGroup(code)), text: () => groupNews(knownGroup(code), stageOf(knownGroup(code))), card: { groups: [code] } })),
  ];
  let told = false;
  for (const { key, stage, text, card } of now) {
    const was = chat.seen[key];
    if (was === stage) continue;
    chat.seen[key] = stage;
    save();
    const news = was && inChat(text);
    if (!news) continue;
    const asks = openAsks(); // 還沒回答的，接在消息後面再問一次
    const m = attach(say(news, card), asks);
    if (talking()) tell(partsOf(m));
    else announce(partsOf(m).map((p) => p.text).join(' '));
    told = true;
  }
  return told;
}
async function watch() {
  if (chat.busy) return;
  const ids = mentioned('orders').filter((id) => LIVE.includes(orderOf(id)?.status));
  const codes = mentioned('groups').filter((code) => knownGroup(code)?.joined && moving(knownGroup(code)));
  // 自己開的團：送出後的訂單也要看
  const all = () => [...new Set([...ids, ...codes.map(knownGroup).filter((g) => g.is_host && g.order_id).map((g) => g.order_id)])];
  const now = () => JSON.stringify([all().map((id) => orderOf(id)?.status), codes.map(knownGroup)]);
  const before = now();
  await Promise.all(codes.map((code) => loadGroup(code).catch(console.error)));
  await Promise.all(all().map((id) => freshOrder(id).catch(console.error)));
  if (chat.busy) return; // 等的時候又問了一句：答完會重畫
  const told = tellNews();
  if (told || now() !== before) await paint({ bottom: told });
}
