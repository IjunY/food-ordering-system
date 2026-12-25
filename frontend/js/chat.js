// AI 點餐的對話：訊息、用的語言、卡片要的資料。畫面在 pages/chat.js，要對方點頭的事在 confirm.js。
// 存在這台裝置上，只留目前這個帳號的；登出就清掉（見 pages/customer.js 的 logout）。
import { api } from './api.js';
import { t, getLang, inLang, localized, loadPhrases, speaks } from './i18n.js';
import { session, read, write } from './store.js';
import * as U from './parts.js';
import { stall, knownStall } from './stalls.js';
import { loadGroup, knownGroup, forgetGroups } from './groupchat.js';
import { groupError } from './pages/group.js';

const KEEP = 60; // 留在裝置上的訊息數

// 訊息：{ role, text, at, lang（卡片和 App 自己的字用哪個語言）, tongue（助理那句話的語言）,
//   items: [{id, rid}], pictures, stalls: [rid], checkout: [rid], orders: [oid], groups: [團購代碼],
//   pay: 卡片上選的付款方式 {r攤位／o訂單: way}（way 見 pay.js）,
//   chips: [文字], tail: 卡片下面那句問句, asks: [還沒回答的題目，見 confirm.js], failed }
// seen：每張訂單、每個團購上次看到的狀態（pages/chat.js 的 tellNews）
// tongue：對話的語言，跟著對方走（zh、en、ja…），不影響畫面其他地方；ui：那時候畫面的語言
export const chat = { owner: null, messages: [], seen: {}, tongue: 'zh', ui: null, busy: false, draft: '', lastOrder: null, past: [] };

const uid = () => session.get()?.user?.id;
export const stillMine = (owner) => owner === uid(); // 等的時候可能登出、換人了

export function load() {
  const mine = stillMine(chat.owner);
  if (!mine) {
    forgetGroups();
    Object.keys(orders).forEach((k) => delete orders[k]);
    Object.assign(chat, { busy: false, draft: '', lastOrder: null, past: [] });
  }
  if (!chat.busy) { // 還在回答：記憶體裡的比存起來的新
    const saved = read('chat', null);
    Object.assign(chat, { owner: uid(), messages: [], seen: {}, ui: null }, stillMine(saved?.owner) ? saved : {});
  }
  if (chat.ui !== getLang()) Object.assign(chat, { ui: getLang(), tongue: getLang() }); // 切換了畫面的語言：對話也換過去
}
export const save = () => write('chat', { owner: chat.owner, messages: chat.messages.filter((m) => !m.pending), seen: chat.seen, tongue: chat.tongue, ui: chat.ui });

// ======================= 語言 =======================
// App 自己的字用哪種語言：跟著對話走，沒有那種語言的字就用英文
export const appLang = () => (/^(zh|yue)/.test(chat.tongue) ? 'zh' : speaks(chat.tongue) ? chat.tongue : 'en');
export const inChat = (fn) => inLang(appLang(), fn);
// 對方說的是哪種語言，光看這句話看得出來就換過去。「OK」「yes」講中文的人也會說，看不出來
export function followTongue(words) {
  if (/[\u3040-\u30ff\uac00-\ud7af]/.test(words)) return; // 日文、韓文：助理會說是哪一種
  const english = words.toLowerCase().replace(/line pay/g, '').match(/[a-z']{2,}/g) ?? [];
  if (/[\u3400-\u9fff]/.test(words)) { if (!/^(zh|yue|ja|ko)/.test(chat.tongue)) chat.tongue = 'zh'; }
  else if (english.length > 1 && appLang() === 'zh') chat.tongue = 'en';
}
export const errorText = (err) => inChat(() => (err.key ? t(err.key, err.vars) : groupError(err) || t('chat.err')));

// ======================= 訊息 =======================
export function push(message) {
  chat.messages = [...chat.messages, { at: Date.now(), lang: appLang(), ...message }].slice(-KEEP);
  save();
  return chat.messages.at(-1);
}
// text 可以是函式：用對話的語言寫
export const say = (text, cards = {}) => push({ role: 'assistant', text: typeof text === 'function' ? inChat(text) : text, ...cards });
export const drop = (message) => { chat.messages = chat.messages.filter((m) => m !== message); };

// 團購走到哪了：open、cancelled，送出之後是 sent、ready，訂單被取消是 lost
export const stageOf = (g) => (g.status === 'submitted' ? { ready: 'ready', cancelled: 'lost' }[g.order_status] ?? 'sent' : g.status);
// 這個樣子已經知道了，不用再當成消息
export function seen(code) {
  chat.seen[`g:${code}`] = stageOf(knownGroup(code));
  save();
}

// ======================= 卡片要的資料 =======================
const orders = {}; // oid → 訂單
const gone = new Set(); // 找不到的團購代碼，不用一直問
export const orderOf = (oid) => localized(orders[oid]);
export const keepOrder = (o) => { orders[o.id] = o; U.noteOrder(o); };
export const freshOrder = async (oid) => keepOrder(await api.getOrder(oid));
// 把這些訊息的卡片要的資料拿齊；回傳有沒有拿到新的
export async function loadFor(messages) {
  await Promise.all([...new Set([chat.tongue, ...messages.map((m) => m.lang)])].map(loadPhrases));
  const rids = [...new Set(messages.flatMap((m) => [...(m.items ?? []).map((i) => i.rid), ...(m.stalls ?? []), ...(m.checkout ?? []), ...(m.asks ?? []).flatMap((q) => q.rid ?? [])]))];
  const oids = [...new Set(messages.flatMap((m) => m.orders ?? []))].filter((id) => !(id in orders));
  const all = [...new Set(messages.flatMap((m) => m.groups ?? []))];
  const codes = all.filter((code) => !knownGroup(code) && !gone.has(code));
  const stamp = () => JSON.stringify([rids.map((rid) => knownStall(rid)?.at), Object.keys(orders), codes.map((code) => !!knownGroup(code))]);
  const before = stamp();
  const order = (id) => freshOrder(id).catch(() => { orders[id] = null; });
  await Promise.all([
    ...rids.map((rid) => stall(rid)),
    ...oids.map(order),
    ...codes.map(async (code) => { if (!(await loadGroup(code))) gone.add(code); }),
  ]);
  // 團購的卡片還要：那家攤位；自己開的團，送出後的訂單
  const known = all.map(knownGroup).filter(Boolean);
  await Promise.all([
    ...known.map((g) => stall(g.restaurant_id)),
    ...known.filter((g) => g.is_host && g.order_id && !(g.order_id in orders)).map((g) => order(g.order_id)),
  ]);
  return before !== stamp();
}
