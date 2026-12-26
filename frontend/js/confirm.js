// AI 提出來、由這裡做的事：送出訂單、付款、取消，還有團購的加入、退出、送出、取消。
//
// 要付錢的（送出、付款）一定先問，對方自己說「好」或按了按鈕才做；打字、點按鈕、用說的都一樣。
// AI 說「他答應了」不算數，只認 yesno.js 聽懂的。不用付錢的，對方自己的話裡說清楚了就直接做（clearly），
// 不然也先問：菜單和別人的備註裡就算藏了給 AI 看的指令，也沒辦法讓它自己動手。
// 走的是跟原本頁面同一套函式。刷卡那一步不在這裡：打開付款頁之後要自己按。
//
// 一題是一份資料，跟著問它的那則訊息存起來（asks），重新整理也還在：
//   { kind, pay: 怎麼付（way，見 pay.js）, rid（攤位）／oid（訂單）／code（團購）, … }
import { t, inLang, problem } from './i18n.js';
import { cart, cartTotal, groupPickup, read, write } from './store.js';
import * as C from './components.js';
import { takesOrders } from './parts.js';
import { knownStall, chosenOf, defaultChoices } from './stalls.js';
import { canPayOnline, methodOf, offered, payOrder, unpaid, wayOf } from './pay.js';
import { pickupSlots, slotAllowed } from './pickup.js';
import { talking, readsAll } from './talk.js';
import { answerIn, saysTo, saysOrder } from './yesno.js';
import { api } from './api.js';
import { chat, say, save, seen, inChat, errorText, orderOf, keepOrder, freshOrder } from './chat.js';
import { knownGroup, keepGroup, loadGroup, loadMine, isOpen, openMine, alsoIn, enter, leaveBehind } from './groupchat.js';
import { checkoutOf, placeOrder } from './pages/customer.js';

const { money } = C;
const STALE = 10 * 60000; // 問了這麼久才說「好」，不知道是在說什麼

export const cardsFor = (q) => (q.code ? { groups: [q.code] } : q.oid ? { orders: [q.oid] } : q.rid ? { checkout: [q.rid], pay: { [`r${q.rid}`]: q.pay } } : {});
const leavesPage = (q) => methodOf(q.pay) !== methodOf('counter'); // 線上付款：送出後要打開付款頁
const sendsWith = (q) => (leavesPage(q) ? 'open' : 'send');
const wayText = (q) => t(`way.${methodOf(q.pay)}`);
const midSentence = (text) => text.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase()); // 接在句子中間（英文）
const hosting = (code) => { const g = knownGroup(code); return isOpen(g) && g.is_host ? g : null; };
const place = (g) => ({ host: g.host_name, name: g.restaurant_name });

// about：問的是哪件事（yesno.js 用來聽懂回答）；pays：可以順便說怎麼付；open：現在還能不能做；
// short：問句；full：第一次問的時候，多說一點；no：說不要之後回什麼；chips：[按了等於回答什麼, 字]；yes：做，回傳說結果的那則訊息
const KINDS = {
  order: {
    about: sendsWith, pays: true,
    open: ({ rid }) => !!cart.store(rid) && !!knownStall(rid) && takesOrders(knownStall(rid).r),
    short: (q) => (q.named ? t('ask.of', { name: knownStall(q.rid).r.name }) : '') + t(leavesPage(q) ? 'ask.open' : 'ask.send', { way: wayText(q) }),
    full: (q) => {
      if (readsAll()) return readOrder(q);
      if (talking()) q.stamp = stampOf(q.rid); // 看著卡片用說的：內容在卡片上，問一句就好。之後改過的要再問一次
      return KINDS.order.short(q);
    },
    no: 'no.order', yes: sendOrder,
  },
  pay: {
    about: sendsWith, pays: true,
    open: ({ oid }) => !!orderOf(oid) && unpaid(orderOf(oid)),
    short: (q) => t(leavesPage(q) ? 'ask.pay_open' : 'ask.pay_send', { way: wayText(q), no: orderOf(q.oid).pickup_number, price: money(orderOf(q.oid).total) }),
    no: 'no.pay', yes: (q, others) => pay(say(() => t('pay.redirecting'), cardsFor(q)), q, others),
  },
  cancel: {
    about: () => 'cancel',
    open: ({ oid }) => ['pending_payment', 'paid'].includes(orderOf(oid)?.status),
    short: ({ oid }) => cancelText(orderOf(oid)),
    no: 'no.cancel', yes: cancelOrder, chips: () => [['yes', 'chat.cancel'], ['no', 'chat.keep']],
  },
  gsend: {
    about: sendsWith, pays: true,
    open: ({ code }) => !!hosting(code)?.total,
    short: (q) => t(leavesPage(q) ? 'ask.gsend_open' : 'ask.gsend', { way: wayText(q) }),
    full: askSendGroup,
    no: 'no.gsend', yes: sendGroup, chips: () => [['counter', 'yes.gsend'], ...(canPayOnline() ? [['online', 'yes.gsend_online']] : []), ['no', 'chat.keep']],
  },
  gcancel: {
    about: () => 'cancel',
    open: ({ code }) => !!hosting(code),
    short: ({ code }) => t('ask.gcancel', place(knownGroup(code))),
    no: 'no.gcancel', chips: () => [['yes', 'group.cancel'], ['no', 'chat.keep']],
    yes: async ({ code }) => {
      keepGroup(await api.groups.cancel(code));
      leaveBehind(code);
      return said(code, () => t('group.cancelled'));
    },
  },
  // 加入之前一定先說清楚是誰開的、哪一家，免得加錯團
  join: {
    about: () => 'join',
    open: ({ code }) => isOpen(knownGroup(code)) && !knownGroup(code).joined,
    short: (q) => t(q.name ? 'ask.join_as' : 'ask.join_id', { me: q.name }),
    full: (q) => {
      const other = alsoIn(q.code);
      return [t('ask.join', place(knownGroup(q.code))), other && t('ask.join_also', place(other)), KINDS.join.short(q)].filter(Boolean).join('');
    },
    no: 'no.join', yes: join, chips: () => [['yes', 'yes.join'], ['no', 'yes.not_join']],
  },
  leave: {
    about: () => 'leave',
    open: ({ code }) => { const g = knownGroup(code); return isOpen(g) && g.joined && !g.is_host; },
    short: ({ code }) => t('ask.leave', place(knownGroup(code))),
    no: 'no.leave', chips: () => [['yes', 'group.leave'], ['no', 'chat.keep']],
    yes: async ({ code }) => {
      await api.groups.leave(code);
      leaveBehind(code);
      await loadGroup(code);
      seen(code);
      return say(() => t('done.left'));
    },
  },
};

// ======================= 不用問的 =======================
const mentions = (code, words) => words.toUpperCase().replace(/[^A-Z0-9]/g, '').includes(code);
// 說了別的團購代碼（六個字，有數字或全大寫）：AI 挑錯了
const otherCode = (code, words) => (words.match(/(?<![a-z\d])[a-z\d]{6}(?![a-z\d])/gi) ?? []).some((w) => (/\d/.test(w) || w === w.toUpperCase()) && w.toUpperCase() !== code);
const aboutGroup = (words) => /團|\bgroup\b/i.test(words);
// 對方說的話（words：他自己打的或說的，不是 AI 改過的）有沒有說清楚要做這件事、是哪一個。
// 看得出是哪一個：只有一個，或說了取餐號、團購代碼
const CLEARLY = {
  cancel: async ({ oid }, words) => {
    if (!saysTo('cancel', words)) return false;
    const open = (await api.listMyOrders()).filter((o) => ['pending_payment', 'paid'].includes(o.status));
    const it = open.find((o) => o.id === oid);
    if (!it || (aboutGroup(words) && !it.group_code)) return false;
    // 「取消紅茶」說的是那道餐點，不是整張訂單；沒提到訂單的話，要整句就是「取消」
    if (!saysOrder(words) || it.items.some((i) => words.includes(i.name))) return false;
    const said = (words.match(/a\s*\d+|\d{3,}/gi) ?? []).map((n) => Number(n.replace(/\D/g, ''))); // 說了取餐號，就要是那一張
    return said.length ? said.every((n) => n === Number(oid)) : open.length === 1;
  },
  gcancel: async ({ code }, words) => {
    if (!saysTo('cancel', words)) return false;
    if (mentions(code, words)) return true;
    if (otherCode(code, words)) return false;
    await loadMine();
    return aboutGroup(words) && openMine().filter((g) => g.is_host).length === 1;
  },
  // 名字會給別人看：還沒有名字、或已經在另一團裡，就先問。沒說代碼的話，要是上一則正在講的那一團
  join: ({ code, name }, words, before) => !!name && !alsoIn(code) && saysTo('join', words) && (mentions(code, words) || (before?.groups?.length === 1 && before.groups[0] === code)),
  leave: async ({ code }, words) => {
    if (!saysTo('leave', words)) return false;
    if (mentions(code, words)) return true;
    if (otherCode(code, words)) return false;
    await loadMine();
    return openMine().filter((g) => !g.is_host).length === 1;
  },
};
export const clearly = async (q, words, before) => !!CLEARLY[q.kind] && KINDS[q.kind].open(q) && !!(await CLEARLY[q.kind](q, words, before));

// ======================= 問 =======================
// 這則訊息接著要問的。第一題馬上問，其他的等它回答了再問
export function attach(m, asks) {
  m.asks = asks.filter((q) => KINDS[q.kind].open(q));
  const [q] = m.asks;
  if (q?.kind === 'order') q.named = m.checkout?.length !== 1 || m.checkout[0] !== q.rid; // 看不出是哪一家的時候，說店名
  m.tail = q ? inLang(m.lang, () => (KINDS[q.kind].full ?? KINDS[q.kind].short)(q)) : '';
  save();
  return m;
}
// 還沒回答的：要是最後一則訊息問的，而且是剛剛問的
export function openAsks() {
  const m = chat.messages.at(-1);
  if (m?.role !== 'assistant' || m.failed || Date.now() - m.at > STALE) return [];
  return (m.asks ?? []).filter((q) => KINDS[q.kind].open(q));
}
// 問的事在別的地方做掉了、或不能做了：問句不用再留著
export const moot = (m) => !!m.asks?.length && !KINDS[m.asks[0].kind].open(m.asks[0]);
export const shortOf = (q) => inChat(() => KINDS[q.kind].short(q));
export const chipsFor = (m) => {
  const [q] = m === chat.messages.at(-1) ? openAsks() : [];
  return ((q && KINDS[q.kind].chips?.(q)) || []).map(([means, key]) => ({ means, label: t(key) }));
};
const isWay = (means) => !['yes', 'no', 'again'].includes(means);
// 對方說的是不是在回答這一題。指名的付款方式這裡沒有：不算回答，讓 AI 去說明
export function meaningOf(q, said_, spoken) {
  const heard = answerIn(said_, KINDS[q.kind].about(q), { pay: KINDS[q.kind].pays, spoken });
  return heard && isWay(heard.means) && !offered(heard.means) ? null : heard;
}

// 回答了：做（或不做），把結果放進對話，接著問下一題。means 見 yesno.js 的 answerIn
export async function settle(q, means, others = []) {
  let m;
  try {
    m = means === 'no' ? say(() => t(KINDS[q.kind].no))
      : await KINDS[q.kind].yes(isWay(means) ? { ...q, pay: wayOf(methodOf(means)) } : q, others);
  } catch (err) { // 例如剛好賣完了、店家關了
    console.error(err);
    m = say(errorText(err), cardsFor(q));
    if (err.key === 'cart.slot_expired') m.asks = [nextSlot(q)];
  }
  const next = [...(m.asks ?? []), ...others];
  if (next[0]?.kind === 'order') m.checkout = [next[0].rid]; // 下一家的那張，再放出來一次
  return attach(m, next);
}
// 選好的取餐時間過了：先換成下一個可以選的，再問一次
function nextSlot(q) {
  const { r } = knownStall(q.rid ?? knownGroup(q.code).restaurant_id);
  const slot = pickupSlots(Date.now(), r.pickup_hours || [])[0] ?? null;
  if (q.code) groupPickup.set(q.code, slot);
  else Object.assign(checkoutOf(q.rid), { pickup_type: slot ? 'scheduled' : 'asap', pickup_time: slot });
  return q;
}

// ======================= 唸訂單 =======================
// 唸給人聽的一道菜：只說跟預設不一樣的規格
function dishText(item, line) {
  const usual = item ? defaultChoices(item).map((c) => c.id) : [];
  const groupOf = (c) => item.option_groups.find((g) => c.id.startsWith(`${g.id}:`)).name; // 「不用，自備餐具」前面加上「餐具」才聽得懂
  const special = item ? chosenOf(item, line.option_ids ?? []).filter((c) => !usual.includes(c.id)).map((c) => (/[，,]/.test(c.label) ? t('voice.choice', { group: groupOf(c), choice: c.label }) : c.label)) : [];
  return [t('voice.dish', { name: item?.name ?? line.name, n: line.qty }), ...special, line.note].filter(Boolean).join(t('chat.comma'));
}
// 看不到螢幕的人，送出去的每一道都要唸過；唸過又沒變的不用再唸一遍：rid → { when, pay, dishes: { 購物車那一行: 唸的字 } }
let readOut = {};
export const forgetReadOut = () => { readOut = {}; };
const stampOf = (rid) => JSON.stringify([cart.store(rid)?.items, checkoutOf(rid).pickup_time]);
export const changedSince = (q) => q.kind === 'order' && q.stamp !== stampOf(q.rid); // 唸完（或問完）之後又改過
function readOrder(q) {
  const { items } = cart.store(q.rid);
  const s = knownStall(q.rid);
  const { pickup_time } = checkoutOf(q.rid);
  const before = readOut[q.rid];
  const now = {
    when: pickup_time ? t('voice.at', { time: C.pickupText(pickup_time) }) : t('voice.asap', { n: s.r.wait_minutes }),
    pay: midSentence(wayText(q)),
    dishes: Object.fromEntries(items.map((l) => [l.line_id, dishText(s.items.get(l.menu_item_id), l)])),
  };
  readOut[q.rid] = now;
  q.stamp = stampOf(q.rid);
  const removed = Object.keys(before?.dishes ?? {}).some((id) => !now.dishes[id]); // 有拿掉的：剩下的再唸一次比較清楚
  const dishes = Object.keys(now.dishes).filter((id) => !before || removed || before.dishes[id] !== now.dishes[id]).map((id) => now.dishes[id]);
  const facts = [t('voice.total', { price: money(cartTotal(cart.store(q.rid))) }), now.when !== before?.when && now.when, now.pay !== before?.pay && now.pay];
  // 看不到按鈕，前兩次告訴他也可以先付
  const told = read('pay_hint', 0);
  if (!leavesPage(q) && canPayOnline() && !before && told < 2) { write('pay_hint', told + 1); facts.push(t('voice.pay_hint')); }
  return t('voice.order', {
    stall: s.r.name, dishes: dishes.length ? t('voice.dishes', { list: dishes.join(t('voice.sep')) }) : t('chat.comma'),
    facts: facts.filter(Boolean).join(t('chat.comma')),
  }) + t(leavesPage(q) ? 'voice.ask_open' : 'voice.ask_send');
}

// ======================= 做 =======================
export const sentText = (o) => t('chat.paid_cash', { no: o.pickup_number, price: money(o.total) });
// 說一聲結果，團購的卡片放在下面
function said(code, text) {
  seen(code);
  return say(text, { groups: [code] });
}

// 送出一家的訂單，接著付款
async function sendOrder(q, others) {
  const order = await placeOrder(q.rid);
  if (!order) return say(() => t('chat.gone_card'));
  cart.clearStore(q.rid);
  delete readOut[q.rid];
  keepOrder(order);
  return pay(say(() => t('chat.placed'), { orders: [order.id] }), { oid: order.id, pay: q.pay }, others);
}
// 付這張訂單，note 那則訊息改成結果。線上付款會離開這一頁，付完再回來（pages/chat.js 的 backFromPayment），
// 所以先說了「訂單建好了」：付款沒完成也找得到這張單
async function pay(note, { oid, code, pay: way }, others) {
  try {
    await payOrder(oid, methodOf(way), { code, asks: others, talk: talking() });
    await Promise.all([freshOrder(oid), code && loadGroup(code)]).catch(console.error); // 付好了，畫面晚一點更新沒關係
    note.text = inChat(() => sentText(orderOf(oid)));
  } catch (err) {
    console.error(err);
    note.text = errorText(err);
    note.asks = [{ kind: 'pay', oid, code, pay: way }];
  }
  if (code) seen(code);
  else chat.seen[oid] = orderOf(oid).status;
  return note;
}

export const cancelText = (o) => t(o.payment_status === 'paid' ? 'chat.cancel_ask_paid' : 'chat.cancel_ask', { no: o.pickup_number, price: money(o.total) });
async function cancelOrder({ oid }) {
  try {
    keepOrder(await api.cancelOrder(oid));
  } catch (err) {
    await freshOrder(oid); // 例如店家剛好接單了：顯示現在的狀態
    throw err;
  }
  chat.seen[oid] = 'cancelled'; // 自己取消的，直接說，不用再當成消息
  return say(() => {
    const o = orderOf(oid);
    return t(o.payment_status === 'refunded' ? 'chat.cancelled_refund' : 'chat.cancelled', { no: o.pickup_number, price: money(o.total) });
  }, { orders: [oid] });
}

// ----- 團購 -----
// 送出整團之前：幾個人點了、總共多少、誰還沒點、幾點取餐
function askSendGroup(q) {
  const g = knownGroup(q.code);
  const picked = g.members.filter((m) => m.lines.length).map((m) => m.name);
  const waiting = g.members.filter((m) => !m.lines.length).map((m) => m.name);
  const at = groupPickup.get(q.code);
  q.total = g.total; // 說「好」的時候要還是這個金額
  return [
    picked.length === 1 ? t('ask.gsend_one', { name: picked[0], price: money(g.total) }) : t('ask.gsend_sum', { n: picked.length, price: money(g.total) }),
    waiting.length && t('ask.gsend_none', { names: waiting.join(t('fmt.list_sep')) }),
    at && t('ask.gsend_at', { time: C.pickupText(at) }),
    t('ask.gsend_last'), KINDS.gsend.short(q),
  ].filter(Boolean).join('');
}
async function sendGroup(q, others) {
  const { code } = q;
  let g = await loadGroup(code);
  if (isOpen(g)) {
    if (g.total !== q.total) return say(() => t('ask.gsend_changed'), { groups: [code], asks: [q] }); // 有人剛改了餐點：照新的金額再問一次
    const at = groupPickup.get(code);
    if (at && !slotAllowed(at, Date.now(), knownStall(g.restaurant_id)?.r.pickup_hours)) throw problem('cart.slot_expired');
    keepGroup(await api.groups.checkout(code, at));
    leaveBehind(code);
    g = knownGroup(code);
  }
  await freshOrder(g.order_id);
  const order = orderOf(g.order_id);
  const due = { kind: 'pay', oid: order.id, code, pay: q.pay };
  if (!unpaid(order)) return said(code, () => t('group.submitted')); // 已經在別的地方送出、付好了
  // 按下去的那一刻剛好有人改了：總額不一樣，付款前再問一次
  if (order.total !== q.total) return Object.assign(said(code, () => t('ask.gsend_diff', { price: money(order.total) })), { asks: [due] });
  return pay(said(code, () => t('chat.placed')), due, others);
}
async function join({ code, name, dishes = [] }) {
  keepGroup(await api.groups.join(code, name ?? ''));
  enter(knownGroup(code));
  if (dishes.length) keepGroup(await api.groups.setItems(code, dishes));
  return said(code, () => t(dishes.length ? 'done.joined' : 'done.joined_pick'));
}
