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

export const getLang = () => lang;

export function setLang(next) {
  lang = next === 'en' ? 'en' : 'zh';
  try { localStorage.setItem(STORAGE_KEY, lang); } catch { /* 只在這次開啟有效 */ }
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-Hant-TW';
  document.title = DICT[lang]['app.name'];
}

export function t(key, vars = {}) {
  const s = DICT[lang][key] ?? DICT.zh[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
}
