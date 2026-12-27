// 語音模式的耳朵和嘴巴。一來一往怎麼輪流在 talk.js。
//
// 聽：瀏覽器內建的語音辨識（Chrome 會把聲音送到 Google）。唸：瀏覽器內建的語音合成。
// 電腦上的 Chrome 在唸和想的時候也聽著，對方插話就停下來聽他說。分兩步：麥克風的音量一聽到有人開口就先停
// （loud.js），等辨識器寫出字，再看是真的要說什麼，還是咳嗽、附和，那就接著唸（自己的聲音怎麼分出來見 echo.js）；
// 其他瀏覽器唸的時候不聽，不然會聽到自己的聲音。
//
// 一個辨識器只聽得懂一種語言，中文的聽到英文會寫出一句不相干的中文。電腦上的 Chrome 可以讓好幾個同時聽
// 同一個麥克風，所以中文、英文各聽一份，再看哪一份比較像（ears.js），兩份都交給助理看前後文決定。
import { yesOrNo } from './yesno.js';
import { likelier } from './ears.js';
import { ownWords, cutsIn, onlyNods } from './echo.js';
import { loudness, TICK } from './loud.js';

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
export const canTalk = !!Recognition && 'speechSynthesis' in window;

// 講完了沒由這裡判斷，不能只等辨識器：有些句子它一直不說「這句完了」
const AFTER_FINAL = 200; // 辨識器說這句完了之後，再等這麼久沒有新的字
const AFTER_WORDS = 1200; // 它沒說：最後一個字之後等這麼久。太早也沒關係，接著說的會當成插話
const HUSHED = 1000; // 麥克風也這麼久沒聲音了（聲音放著的時間和辨識的時間都過了）……
const AFTER_HUSH = 400; // ……最後一個字之後就只要等這麼久
const STILL_LOUD = 1500; // 還有聲音：再等他說，最多多等這麼久（旁邊可能一直很吵）
const ALARMS = 2; // 連著停錯這麼多次（旁邊有東西一直響），先不看音量，等有字再停
const NO_WORDS = 1300; // 停下來聽了，可是安靜了這麼久都沒有字：接著唸
const AFTER_AND = 2200; // 句尾還沒講完（「還有」「然後」）
const FOR_THE_OTHER = 500; // 一個說完了，比較像的是還沒寫完的另一個：再等它一下（中文的比英文的慢半秒）
const FOR_THE_FIRST = 900; // 只有第二個聽到東西：第一個可能只是比較慢
const UNFINISHED = /(還有|然後|跟|和|加|再|要|我要|那個|就是|嗯|and|with|also|um|uh)[\s，,]*$/i;
const SETTLED = 500; // 辨識器這麼久沒改這幾個字，就當作不會再改了
const QUIET = 60000; // 這麼久沒人說話就休息，不要一直把聲音傳出去
// 安卓一直聽的模式會把同一句重複給好幾次，而且每次開始聽手機自己會「嘟」一聲
const ANDROID = /Android/i.test(navigator.userAgent);
// 電腦上的 Chrome 可以把聲音先放 0.35 秒再交給辨識器。它要一點時間才開始聽，搶著講的話第一個字會被切掉，
// 「幫我」就變成「我」或「爸爸」；放著的這段補得回來（合成語音搶先 0.15 秒開口：不放 6 句錯 6 句，放了全對）
const HOLD = 0.35;
const LATE = 0.75; // 另外一條放久一點的：聽到有人開口才重新開始聽，也收得到他的第一個字
let canHold = !ANDROID && !/Edg\//.test(navigator.userAgent) && !!Recognition && 'processLocally' in Recognition.prototype; // Edge 不理會給它的聲音，還是自己開麥克風
const FATAL = { 'not-allowed': 'denied', 'service-not-allowed': 'denied', 'audio-capture': 'no_mic', network: 'offline', 'language-not-supported': 'offline' };

// 語言代號（zh、en、ja）→ 辨識和唸的時候用的
const SPEECH = { zh: 'zh-TW', yue: 'zh-HK', en: 'en-US', ja: 'ja-JP', ko: 'ko-KR', vi: 'vi-VN', id: 'id-ID', th: 'th-TH', ms: 'ms-MY', fil: 'fil-PH', tl: 'fil-PH', hi: 'hi-IN', es: 'es-ES', fr: 'fr-FR', de: 'de-DE', it: 'it-IT', pt: 'pt-BR', ru: 'ru-RU' };
export const speechCode = (lang) => SPEECH[lang] ?? lang;

let on = null; // { heard([{ lang, text, guesses }]，比較像的在前, { early, asked, whole }（見 finish）), cut()（有人插話）, langs(), state(名稱), words(聽到一半的字), problem(原因) }；null＝沒開
let state = 'off'; // off／waiting（準備中、助理在想）／listening／speaking／resting
let ears = []; // 正在聽的，第一個聽對話現在的語言：{ lang, rec, text, guesses, sure, final, over, skip }
// ears.under＝在唸或在想的時候順便聽的：{ spoken: 這段時間唸了什麼, asked, whole }；ears.cut＝對方插話了，正在聽他說；
// ears.held＝只聽到聲音就先停下來了，還不知道說什麼：{ aloud: 停的時候正在唸, asking: 而且是在唸問句 }；ears.loud＝聽到有人開口了
let saying = null; // 正在唸的：{ asked: 唸到回答了（不是先唸的第一句）, whole: 唸到最後一句（問句）了 }
let leaky = false; // 聽到過自己的聲音
let alarms = 0; // 連著幾次停下來都不是在說話
let canTell = true; // 有沒有人出聲，從音量看得出來。有字卻沒有音量，就是麥克風太小聲，不能靠它
let sendIt = null; // 不等了，現在就送出
let alone = false; // 第二個辨識器出過錯：之後只用一個
let sound = null;
let mic = null; // 放著聲音的那條線：{ stop, track, late: 放比較久的, ear: 有沒有人在說話 }；不能這樣做的瀏覽器是 null
let aloud = false; // 喇叭正在出聲
let quietAt = 0; // 喇叭的尾音到什麼時候
let lock = null;
let talk = 0; // 正在唸第幾段；換一段或跳過時舊的就停
let midWord = false; // 唸完的時候，對方正好在說話
let lastHeard = 0;

export const voiceState = () => state;
export const canCutIn = () => canHold; // 不用等唸完，直接說就好
function set(next) {
  state = next;
  on?.state(next);
}

// 要在按下去的當下呼叫：瀏覽器只准在那時候打開聲音
export function startVoice(handlers) {
  on = handlers;
  sound ??= new AudioContext();
  sound.resume();
  speechSynthesis.cancel();
  speechSynthesis.speak(new SpeechSynthesisUtterance(''));
  keepAwake();
  lastHeard = Date.now();
  set('waiting');
}
export function stopVoice() {
  if (!on) return;
  hush();
  drop();
  closeMic();
  lock?.release().catch(() => {});
  lock = null;
  set('off');
  on = null;
}
// 手不方便的時候螢幕不要自己關掉（關了就聽不到）
const keepAwake = () => navigator.wakeLock?.request('screen').then((l) => { if (on) lock = l; else l.release(); }).catch(() => {});
document.addEventListener('visibilitychange', () => { if (on && document.visibilityState === 'visible') keepAwake(); });

// 兩個短音：往上＝可以說了，往下＝收到了。不看螢幕也知道什麼時候開口，第一個字才不會漏掉
function beep(from, to) {
  if (!sound || ANDROID) return;
  const at = sound.currentTime;
  const tone = sound.createOscillator();
  const level = sound.createGain();
  tone.frequency.setValueAtTime(from, at);
  tone.frequency.linearRampToValueAtTime(to, at + 0.1);
  level.gain.setValueAtTime(0, at);
  level.gain.linearRampToValueAtTime(0.12, at + 0.015);
  level.gain.linearRampToValueAtTime(0, at + 0.13);
  tone.connect(level).connect(sound.destination);
  tone.start(at);
  tone.stop(at + 0.14);
}

// ======================= 聽 =======================
async function openMic() {
  if (!canHold || mic) return;
  // 降噪會讓辨識變差，所以關掉；消回音留著，嗶聲才不會被聽進去
  // all：連瀏覽器以外的聲音（裝置裡的語音）也消；不認得的瀏覽器當成 true
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: { ideal: 'all' }, noiseSuppression: false, autoGainControl: false } });
  const stop = () => stream.getTracks().forEach((x) => x.stop());
  if (!on || mic || sound.state !== 'running') { stop(); return; }
  const source = sound.createMediaStreamSource(stream);
  const held = (seconds) => {
    const line = sound.createDelay(1);
    line.delayTime.value = seconds;
    const out = sound.createMediaStreamDestination();
    source.connect(line).connect(out);
    return out.stream.getAudioTracks()[0];
  };
  const meter = sound.createAnalyser();
  source.connect(meter);
  const wave = new Float32Array(meter.fftSize);
  const level = () => { meter.getFloatTimeDomainData(wave); return Math.hypot(...wave) / Math.sqrt(wave.length); };
  const ear = loudness();
  const watch = setInterval(() => {
    ear.sample(level(), { aloud: aloud || performance.now() < quietAt });
    if (!ear.talking()) return;
    ears.loud = true;
    ears.hold?.();
  }, TICK);
  mic = { stop: () => { clearInterval(watch); stop(); }, track: held(HOLD), late: held(LATE), ear };
  stream.getAudioTracks()[0].onended = closeMic; // 麥克風被拔掉：下次重新打開
}
function closeMic() {
  mic?.stop();
  mic = null;
}
function drop() {
  const old = ears;
  ears = [];
  sendIt = null;
  old.forEach((e) => e.rec.abort());
}
// 幾段辨識結果接成一句（安卓的下一段會把前一段再講一次）
const joined = (parts) => parts.reduce((all, x) => (x.startsWith(all) ? x : all + x), '').trim();
// 整句的其他可能：一次換掉一段
function otherGuesses(results, best) {
  const parts = results.map((r) => r[0].transcript);
  const all = results.flatMap((r, i) => [...r].slice(1).map((alt) => joined(parts.with(i, alt.transcript))));
  return [...new Set(all)].filter((x) => x && x !== best).slice(0, 8);
}

function fail(why) {
  const { problem } = on;
  stopVoice();
  problem(why);
}
// under：在唸或在想的時候順便聽，等對方插話。again：已經聽到他開口了，換乾淨的重新聽（{ under, held }）
export async function listen({ quietly = false, under = false, again = null } = {}) {
  if (!on || (ears.cut && !again)) return; // 對方正在說：讓他說完
  if (!under && ears.under && midWord) { // 唸完的時候他已經開口了：接著聽，不要重來
    ears.cut = true;
    Object.assign(ears.under, saying);
    set('listening');
    ears.wait();
    return;
  }
  drop();
  const mine = (ears = []);
  if (under) mine.under = { spoken: state === 'speaking' ? saying.now : '', asked: false, whole: false };
  if (again) Object.assign(mine, again, { cut: true, loud: true });
  else mic?.ear.forget();
  const over = () => ears !== mine; // 換下一輪，或結束了
  try { await openMic(); } catch (err) {
    console.error(err);
    if (!over()) fail(err.name === 'NotAllowedError' ? 'denied' : 'no_mic');
    return;
  }
  if (over()) return;
  let opened = 0;
  let early = false;
  let timer;
  const heardAny = () => mine.some((e) => e.text);
  const finish = () => {
    if (over()) return;
    clearTimeout(timer);
    // 聽到自己的聲音的時候，聽另一種語言的那個寫的是亂猜的，不要拿來用
    const said = (mine.echo ? mine.slice(0, 1).filter((e) => e.text) : likelier(mine)).map(({ lang, text, guesses }) => ({ lang, text, guesses }));
    if (!said.length) { goOn(); return; } // 聽完整句才知道是自己的聲音
    // asked：他聽到了這次的回答才說的；whole：而且聽完了。不是插話的，兩個都算有
    const { asked, whole } = mine.under ?? { asked: true, whole: true };
    drop();
    hush();
    alarms = 0;
    beep(660, 440);
    set('waiting');
    if (mic) listen({ under: true });
    on.heard(said, { early: early && !mine.under, asked, whole });
  };
  // 到這裡為止的不算：之後只看新的
  const dismiss = () => {
    mine.loud = false;
    mine.forEach((e) => Object.assign(e, { skip: e.done, text: '', guesses: [], sure: 0, final: false }));
  };
  // 不是插話：接著唸（speak 在等）
  const goOn = () => {
    if (mine.held) {
      mic?.ear.mistaken(mine.held);
      alarms += 1;
    }
    Object.assign(mine, { cut: false, held: null });
    dismiss();
    on.words('');
    set('waiting');
  };
  // 聽到有人開口：先停下來。會聽到自己的聲音的話，剛剛寫的字裡混著自己唸的，所以重新聽
  // 不必重新聽的只有戴耳機這種：自己的聲音量不到，辨識器也什麼都沒寫
  if (under) mine.hold = () => {
    if (over() || mine.cut || alarms >= ALARMS || !['speaking', 'waiting'].includes(state)) return;
    const was = state === 'speaking' ? saying : null;
    Object.assign(mine.under, was ?? {});
    Object.assign(mine, { cut: true, held: { aloud: !!was, asking: !!was?.whole } });
    speechSynthesis.cancel();
    on.words('');
    set('listening');
    if (was && (mine.wrote || !mic.ear.clean())) {
      clearTimeout(timer);
      listen({ under, again: { under: mine.under, held: mine.held } });
    } else mine.wait();
  };
  mine.wait = () => {
    mine.changed = performance.now();
    clearTimeout(timer);
    timer = setTimeout(check, 100);
  };
  // 說完了沒
  const check = () => {
    if (over()) return;
    const still = performance.now() - mine.changed;
    const silent = mic?.ear.silent() ?? still;
    if (heardAny()) {
      const need = patience(silent);
      if (still >= need && (silent > 250 || still >= need + STILL_LOUD)) { finish(); return; }
    } else if (mine.held) {
      if (silent > NO_WORDS || still > 5000) { goOn(); return; }
    } else if (still >= 2500) { unheard(); return; }
    timer = setTimeout(check, 50);
  };
  // 以為他開口了，結果沒有字：照平常那樣重新聽
  const unheard = () => {
    if (over()) return;
    mine.cut = false;
    midWord = false;
    listen();
  };
  sendIt = () => { if (heardAny()) finish(); };
  // 現在聽到的這樣，還要等多久沒有新的字才算講完
  const patience = (silent) => {
    const afterWords = mic && silent > HUSHED ? AFTER_HUSH : AFTER_WORDS;
    const [main] = mine;
    const [best] = likelier(mine);
    if (UNFINISHED.test(best.text) && !yesOrNo(best.text)) return AFTER_AND;
    if (best === main) return main.final ? AFTER_FINAL : afterWords;
    if (!main.text) return best.final ? FOR_THE_FIRST : AFTER_WORDS;
    return best.final || main.final ? FOR_THE_OTHER : afterWords;
  };
  const listenIn = (lang) => {
    const r = new Recognition();
    const e = { lang, rec: r, text: '', guesses: [], sure: 0, final: false, over: false, skip: 0, done: 0 };
    const isMain = !mine.length;
    mine.push(e);
    r.lang = lang;
    r.continuous = !ANDROID;
    r.interimResults = true;
    r.maxAlternatives = 8;
    if (isMain && !under) r.onaudiostart = () => {
      if (over()) return;
      opened = performance.now();
      if (!quietly) beep(523, 784);
      set('listening');
    };
    let later; // 停了一下沒有新的字：再判斷一次算不算插話
    const result = (ev, settled) => {
      clearTimeout(later);
      if (over()) return;
      const results = [...ev.results].slice(e.skip);
      const open = results.findIndex((x) => !x.isFinal);
      e.done = e.skip + (open < 0 ? results.length : open);
      let now = joined(results.map((x) => x[0].transcript));
      if (!now) return;
      if (!mine.under && mic) canTell = mic.ear.silent() < 3000;
      if (mine.under && isMain) {
        // 麥克風聽到有人開口，寫出來的卻跟剛剛唸的一樣：是他照著說（「檸檬多多」）。
        // 只有「送出」這種不行：寧可再問一次，也不要把自己唸的當成他答應了
        const his = mine.loud && !yesOrNo(now);
        const own = his && (again || !mine.wrote) ? now : ownWords(now, mine.under.spoken) || (his ? now : '');
        if (!mine.cut) mine.wrote = true;
        if (own !== now) mine.echo = true;
        if (!own && !mine.loud) leaky = true;
        if (mine.held) {
          if (!own || (onlyNods(own) && !mine.held.asking)) { // 只是附和：等他安靜了就接著唸
            if (open < 0) dismiss();
            return;
          }
          mine.held = null;
          mic.ear.right();
          on.cut();
        } else if (!mine.cut) {
          const done = settled || open < 0;
          const nobody = canTell && mic.ear.knows() && mic.ear.silent() > 3000; // 剛剛根本沒有人出聲：是自己的聲音，只是寫成別的字
          if (nobody || !cutsIn(own, mine.under.spoken, { asking: state === 'speaking' && saying.whole, leaky, settled: done })) {
            if (open < 0) dismiss();
            else if (own && !done) later = setTimeout(() => result(ev, true), SETTLED);
            return;
          }
          mine.cut = true;
          Object.assign(mine.under, state === 'speaking' ? saying : {});
          speechSynthesis.cancel();
          set('listening');
          on.cut();
        } else if (!own) { // 剛剛聽錯了，其實是自己的聲音。字變少的是辨識器把對方說的改掉了：留著原來的
          if (now.length >= mine.heard) e.text = '';
          mine.wait();
          return;
        }
        mine.heard = Math.max(mine.heard ?? 0, now.length);
        now = own;
      }
      if (!heardAny()) early = performance.now() - opened < (mic ? 600 : 540); // 一開始聽就有字：開頭可能還是沒收到
      e.text = now;
      e.guesses = mine.echo ? [] : otherGuesses(results, now);
      e.final = results.every((x) => x.isFinal);
      e.sure = e.final ? Math.min(...results.map((x) => x[0].confidence)) : 0;
      if (mine.under && !mine.cut) return; // 是不是插話，看聽對話那種語言的
      lastHeard = Date.now();
      on.words(likelier(mine)[0].text);
      mine.wait();
    };
    r.onresult = (ev) => result(ev, false);
    r.onerror = (ev) => {
      if (over() || !FATAL[ev.error]) return; // 其他的（沒聽到聲音之類）：onend 會再開始
      if (isMain) fail(FATAL[ev.error]);
      else alone = true;
    };
    // 辨識器自己停了（一陣子沒聲音就會）：有聽到東西就當作講完，沒有就接著聽
    r.onend = () => {
      if (over()) return;
      e.over = true;
      if (under && !mine.cut) {
        if (!isMain) return;
        drop();
        setTimeout(() => { if (on && !ears.length && ['speaking', 'waiting'].includes(state)) listen({ under }); }, 200);
        return;
      }
      if (heardAny()) { if (mine.every((x) => x.over)) finish(); return; }
      if (!isMain) return;
      drop();
      if (Date.now() - lastHeard > QUIET) rest();
      else setTimeout(() => { if (on && !ears.length && state === 'listening') listen({ quietly: true }); }, 200);
    };
    r.start(...(mic ? [again ? mic.late : mic.track] : []));
  };
  const langs = on.langs().map(speechCode);
  try {
    listenIn(langs[0]);
  } catch (err) {
    console.error(err);
    if (mic) { // 不收這種聲音來源：以後讓它自己開麥克風
      canHold = false;
      closeMic();
      if (under) drop();
      else listen({ quietly });
    } else {
      drop();
      if (!under) set('resting');
    }
    return;
  }
  if (again) mine.wait();
  // 其他語言的一起聽。只有給得了聲音的時候可以：自己開麥克風的一次只能有一個
  for (const lang of mic && !alone ? new Set(langs.slice(1)) : []) {
    if (lang === langs[0]) continue;
    try { listenIn(lang); } catch (err) { console.error(err); mine.pop(); alone = true; }
  }
}
// 先不聽了（要做別的事）
export function pause() {
  drop();
  set('waiting');
}
// 不想等：現在就把聽到的送出去
export const sendNow = () => sendIt?.();
// 休息：不聽，麥克風也關掉，等人點一下（wake）
export function rest() {
  drop();
  closeMic();
  set('resting');
}
export function wake() {
  lastHeard = Date.now();
  sound?.resume();
  set('waiting');
}
// 剛從付款頁回來，沒有人按過這一頁：瀏覽器不一定准出聲
export async function canSound() {
  await Promise.race([sound.resume(), new Promise((r) => setTimeout(r, 500))]);
  return sound.state === 'running';
}

// ======================= 唸 =======================
// 畫面上的寫法 → 唸得順的寫法
function sayable(text, lang) {
  if (!/^(zh|en)/.test(lang)) return text;
  const zh = lang.startsWith('zh');
  return text
    .replace(/(?:NT)?\$\s?([\d,]+)/g, (_, n) => (zh ? `${n.replace(/,/g, '')} 元` : `${n.replace(/,/g, '')} dollars`))
    .replace(/\bA(\d{3,})\b/g, (_, n) => `A ${[...n].join(' ')}`) // 取餐號一個一個唸
    .replace(/\b(\d{1,2}):(\d{2})\b/g, (all, h, m) => (zh ? `${Number(h)} 點${m === '00' ? '' : ` ${Number(m)} 分`}` : all))
    .replace(/\s*×\s*(\d+)/g, (_, n) => (zh ? ` ${n} 份` : ` times ${n}`));
}
// 一句一句唸：太長的一段有些瀏覽器會唸到一半停掉
const sentences = (text) => (text.match(/[^。！？!?\n]+[。！？!?]*/g) ?? []).map((s) => s.trim()).filter(Boolean);

let broken = false; // 線上的聲音沒反應過：改用裝置裡的
function voiceFor(lang) {
  const all = speechSynthesis.getVoices().filter((v) => v.lang.replace('_', '-').toLowerCase().startsWith(lang.toLowerCase()));
  const local = all.find((v) => v.localService);
  if (broken) return local ?? null;
  return all.find((v) => /natural/i.test(v.name)) ?? all.find((v) => /google/i.test(v.name)) ?? local ?? all[0] ?? null;
}
function utter(text, lang) {
  return new Promise((done) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    u.voice = voiceFor(u.lang);
    u.rate = 1.1;
    let started = false;
    const end = (ok) => {
      clearTimeout(timer);
      if (started) quietAt = performance.now() + 250;
      aloud = false;
      done(ok);
    };
    // 有時候不會通知唸完了，或根本沒出聲：不能一直等
    let timer = setTimeout(() => { speechSynthesis.cancel(); end(false); }, 4000);
    u.onstart = () => {
      started = true;
      aloud = true;
      clearTimeout(timer);
      timer = setTimeout(() => end(true), 3000 + text.length * 450);
    };
    u.onend = () => end(true);
    u.onerror = (ev) => end(started || ['interrupted', 'canceled'].includes(ev.error));
    speechSynthesis.speak(u);
  });
}
// parts：[{ text, lang }]。唸完（或被跳過）才結束。more：後面還有要唸的，唸完先等著
export async function speak(parts, { more = false } = {}) {
  if (!on) return;
  hush();
  const mine = ++talk;
  midWord = false;
  if (!ears.cut && !ears.under) {
    drop();
    if (canHold) listen({ under: true });
  }
  // 對方正在說：等他說完。他說的是新的一句，這一段就不唸了（hush）；聽錯了就接著唸
  const floor = async () => { while (ears.cut && mine === talk) await new Promise((r) => setTimeout(r, 50)); return mine === talk; };
  const all = parts.map(({ text, lang }) => ({ text, lang: speechCode(lang) })).flatMap(({ text, lang }) => sentences(sayable(text, lang)).map((s) => [s, lang]));
  for (let i = 0; i < all.length; i++) {
    if (!(await floor())) return;
    const [s, lang] = all[i];
    saying = { asked: !more, whole: !more && i === all.length - 1, now: s };
    if (ears.under) ears.under.spoken += `${s} `;
    if (state !== 'speaking') set('speaking');
    if (!(await utter(s, lang)) && mine === talk && !broken) {
      broken = true;
      await utter(s, lang);
    }
    if (ears.cut) i -= 1; // 唸到一半被打斷：如果是聽錯了，這句再唸一次
  }
  if (!(await floor())) return;
  // 喇叭的尾音不要被自己聽到。放著聲音的話，剛唸完那 0.35 秒會補聽，所以等久一點也不會漏掉
  if (mine !== talk) return;
  if (more) set('waiting');
  else {
    for (let i = 0; i < (mic ? 6 : 3) && !ears.cut; i++) await new Promise((r) => setTimeout(r, 55));
    midWord = !!ears.under && !!mic?.ear.talking();
    await floor();
  }
}
// 不唸了
export function hush() {
  talk += 1;
  speechSynthesis.cancel();
}
