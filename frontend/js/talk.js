// 語音模式：按一次麥克風，之後都用說的。聽一句 → 交給對話去回答 → 再聽。
// 平常不出聲，回答看畫面；打開「全部唸出來」才會唸。
// 助理在想、在唸的時候也可以直接插話：停下來聽，然後接著新的那句做（電腦上的 Chrome；其他的點一下跳過）。
//
// 這裡只管輪流說話。怎麼回答、哪些事要先問過在 pages/chat.js 和 confirm.js，聽和唸在 voice.js。
// 要唸的東西都是 [{ text, lang }]：一段一種語言，助理說日文、App 自己的問句是英文也唸得對。
import { t } from './i18n.js';
import { actions, inputs, toast, announce } from './router.js';
import { esc } from './components.js';
import { icon, option } from './parts.js';
import { read, write } from './store.js';
import * as V from './voice.js';
import { wantsToStop, wantsAgain, wantsReading } from './yesno.js';

export const { canTalk } = V;
export const talking = () => V.voiceState() !== 'off';
// 平常看著畫面說話，不唸。打開「全部唸出來」才整份唸完（手和眼睛都沒空的時候），選了會記住
export const readsAll = () => talking() && read('read_aloud', false);

let chat = null; // pages/chat.js 給的：{ respond(聽到的, { early, asked, whole, onText }) → 要唸的, cut()（有人插話）, remind() → 還沒回答的問句, readAll() → 最新的回答從頭到尾, langs() → 要聽哪些語言 }
let last = []; // 最後唸的那段（「再說一次」）
let unsaid = null; // 還沒唸出來的：瀏覽器要先點一下才准出聲
let words = ''; // 聽到一半的字
let news = []; // 等這一輪講完再說的消息
let turn = 0;
const NO_ANSWER = 8000; // 問了這麼久沒聽到回答：只有一個字的「好」有時候辨識不出來，再問一次

// ======================= 開始、結束 =======================
// first()：開始之後先唸什麼，沒有就直接聽。back＝剛從付款頁回來，不是按麥克風開始的
export async function startTalking(handlers, first, { back = false } = {}) {
  chat = handlers;
  [last, unsaid, words, news] = [[], null, '', []];
  V.startVoice({
    state: showBar,
    langs: chat.langs,
    cut: chat.cut,
    words: (now) => { words = now; showBar(); },
    heard: (said, more) => { words = said[0].text; hear(said, more).catch(broken); },
    problem: (why) => toast(t(`voice.${why}`)),
  });
  const parts = first();
  if (back && !(await V.canSound())) {
    unsaid = parts;
    V.rest();
  } else await say(parts);
}
export function stopTalking() {
  turn += 1;
  V.stopVoice();
}
window.addEventListener('hashchange', stopTalking); // 離開這頁就不聽了

// ======================= 一來一往 =======================
async function hear(said, more) {
  const mine = ++turn;
  const over = () => mine !== turn; // 等的時候結束了，或點了畫面上的東西：這一輪不用再說話
  if (wantsToStop(said[0].text)) { stopTalking(); return; }
  const reading = wantsReading(said[0].text);
  if (reading !== null) {
    write('read_aloud', reading);
    const parts = reading ? await chat.readAll() : [];
    if (!over()) await say(parts);
    return;
  }
  if (wantsAgain(said[0].text) && last.length) { await say(last, { aloud: true }); return; } // 自己說要聽的
  // 第一句一寫好就先唸，不用等整個回答（後面是餐點、店家這些資料，要再一兩秒）。問句不先唸：有時候 App 會自己問
  let first = '';
  let spoken = null;
  const parts = await chat.respond(said, { ...more, onText: (soFar, lang) => {
    if (!readsAll() || first || over()) return;
    first = /^[^。！？!?\n]+?(?:[。！!]|\.(?=\s))/.exec(soFar)?.[0] ?? '';
    if (first) spoken = V.speak([{ text: first, lang }], { more: true });
  } });
  await spoken;
  if (!over()) await say(parts, { from: first && parts[0]?.text.startsWith(first) ? first.length : 0 });
}
// 語音模式裡用點的（建議的回答、餐點、付款的按鈕）：先不聽，做完再接著聽
export async function doInstead(work) {
  const mine = ++turn;
  V.hush();
  V.pause();
  const parts = await work();
  if (mine === turn) await say(parts);
}
async function broken(err) {
  console.error(err);
  if (!readsAll()) toast(err.message || String(err));
  await say([{ text: err.message || String(err), lang: chat.langs()[0] }]);
}
// 不唸的時候：畫面上已經有了，螢幕報讀的人還是要聽得到；V.speak([]) 只等對方把話說完
async function voiced(parts, aloud) {
  if (!aloud) announce(parts.map((p) => p.text).join(' '));
  await V.speak(aloud ? parts : []);
}
// from：第一段前面這麼多字已經先唸了
async function say(parts, { from = 0, aloud = readsAll() } = {}) {
  const mine = ++turn;
  if (parts.length) last = parts;
  await voiced(parts.map((p, i) => (i ? p : { ...p, text: p.text.slice(from).trim() })), aloud);
  while (news.length && mine === turn) await voiced(news.shift(), readsAll());
  if (mine !== turn || !talking()) return;
  words = '';
  V.listen();
  setTimeout(() => {
    if (mine !== turn || words || V.voiceState() !== 'listening' || !readsAll()) return; // 不唸的時候，問句就在畫面上
    const again = chat.remind();
    if (again.length) say(again);
  }, NO_ANSWER);
}
// 消息（做好了、被取消了）：沒人在說話就馬上說，不然等這一輪講完
export function tell(parts) {
  if (!talking()) return;
  news.push(parts);
  const quiet = V.voiceState() === 'resting' || (V.voiceState() === 'listening' && !words);
  if (quiet) say(news.shift());
}

// ======================= 下面那一條 =======================
const LABEL = { waiting: 'voice.waiting', listening: 'voice.listening', speaking: 'voice.speaking', resting: 'voice.resting' };
function barInner() {
  const state = V.voiceState();
  const hearing = words && ['listening', 'waiting'].includes(state);
  return `<button type="button" class="hear" data-action="voice-main"><span class="ear">${icon('mic')}</span>
      <span><b>${esc(hearing ? words : t(LABEL[state] ?? 'voice.waiting'))}</b><small>${esc(t(state === 'waiting' && hearing ? 'voice.waiting' : `voice.hint_${['speaking', 'waiting'].includes(state) && V.canCutIn() ? 'cut' : state === 'speaking' ? 'skip' : state === 'resting' ? 'wake' : words ? 'send' : 'stop'}`))}</small></span></button>
    <button type="button" class="btn alt" data-action="voice-stop">${esc(t('voice.stop'))}</button>`;
}
export const talkBar = () => `<div class="ask talkbar" id="voice-bar" data-state="${V.voiceState()}"${talking() ? '' : ' hidden'}><div class="turn">${talking() ? barInner() : ''}</div>
    ${option({ type: 'checkbox', id: 'read-aloud', name: 'read-aloud', value: '1', on: read('read_aloud', false), text: esc(t('voice.read_all')), input: 'read-aloud' })}</div>`;
function showBar() {
  const bar = document.getElementById('voice-bar');
  if (!bar) return;
  const on = talking();
  document.getElementById('chat-composer').hidden = on;
  bar.hidden = !on;
  bar.dataset.state = V.voiceState();
  const focused = bar.contains(document.activeElement) ? document.activeElement.dataset.action : null;
  bar.querySelector('.turn').innerHTML = on ? barInner() : '';
  document.getElementById('read-aloud').checked = read('read_aloud', false); // 也可以用說的開關
  if (focused) (bar.querySelector(`[data-action="${focused}"]`) ?? document.getElementById('chat-mic'))?.focus({ preventScroll: true });
}
actions['voice-stop'] = stopTalking;
// 打開：最新的回答馬上從頭唸。對方正在說、還在想的時候不打斷，下一個回答再開始。關掉：不唸了，換他說
inputs['read-aloud'] = (el) => {
  write('read_aloud', el.checked);
  const state = V.voiceState();
  if (!el.checked && state === 'speaking') V.hush();
  if (el.checked && (state === 'speaking' || (state === 'listening' && !words))) doInstead(chat.readAll).catch(broken);
};
// 手邊方便的時候也可以點：正在說就跳過，正在聽就不等了直接送出，休息了就再開始聽
actions['voice-main'] = () => {
  const state = V.voiceState();
  if (state === 'speaking') V.hush();
  else if (state === 'listening') V.sendNow();
  else if (state === 'resting') {
    V.wake();
    const parts = unsaid ?? [];
    unsaid = null;
    say(parts);
  }
};
