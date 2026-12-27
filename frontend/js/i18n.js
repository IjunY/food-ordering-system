// 中 / 英文字串在 frontend/i18n/zh.json 和 en.json。加新字串時兩個檔都要補（tests/test_frontend_texts.py 會檢查）；
// 缺英文會退回中文，缺中文會直接顯示 key。{x} 是要填進去的值，「\n」是對話框裡換行的地方。
const load = async (name) => {
  const res = await fetch(new URL(`../i18n/${name}.json`, import.meta.url));
  if (!res.ok) throw new Error(`${name}.json: ${res.status}`);
  return res.json();
};
const [zh, en] = await Promise.all([load('zh'), load('en')]);
const DICT = { zh, en };

const STORAGE_KEY = 'lang';
let lang = (() => {
  try { return localStorage.getItem(STORAGE_KEY) === 'en' ? 'en' : 'zh'; } catch { return 'zh'; }
})();

let borrowed = null; // 這一小段先用別的語言（inLang）
export const getLang = () => borrowed ?? lang;

// fn 裡面的字用 l 這個語言。跟 AI 說英文時，畫面還是中文，對話是英文的。
// fn 不能是 async 的：等待的時候，別的畫面也會跟著變
export function inLang(l, fn) {
  const before = borrowed;
  borrowed = l;
  try { return fn(); } finally { borrowed = before; }
}
// 後端給的文字中英文都有：兩種語言各做一份，拿到的是現在這種，localized 可以換成另一種
const BOTH = Symbol('zh、en');
export const localized = (x) => x?.[BOTH]?.[getLang() === 'zh' ? 'zh' : 'en'] ?? x;
export function both(make) {
  const made = { zh: inLang('zh', make), en: inLang('en', make) };
  Object.values(made).forEach((x) => Object.defineProperty(x, BOTH, { value: made }));
  return localized(made.zh);
}

// 畫面只有中英文；跟 AI 可以說別的語言，對話裡 App 自己的字（要送出嗎、取餐號…）就換成那種語言：
// js/phrases/ja.json…，說到才載入。那裡沒有的字、沒有的語言，用英文
const MORE = ['ja', 'ko', 'vi', 'id', 'th'];
export const speaks = (l) => !!DICT[l];
export async function loadPhrases(l) {
  if (!MORE.includes(l) || speaks(l)) return;
  try {
    const res = await fetch(new URL(`./phrases/${l}.json`, import.meta.url));
    if (res.ok) DICT[l] = await res.json();
  } catch (err) { console.error(err); }
}

// 要給人看的錯誤。記著是哪一句，對話才能用自己的語言說（chat.js 的 errorText）
export const problem = (key, vars) => Object.assign(new Error(t(key, vars)), { key, vars });

export function setLang(next) {
  lang = next === 'en' ? 'en' : 'zh';
  try { localStorage.setItem(STORAGE_KEY, lang); } catch { /* 只在這次開啟有效 */ }
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-Hant-TW';
  document.title = DICT[lang]['app.name'];
}

export function t(key, vars = {}) {
  const l = getLang();
  const s = DICT[l]?.[key] ?? (l === 'zh' ? null : DICT.en[key]) ?? DICT.zh[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
}
