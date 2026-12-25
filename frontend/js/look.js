// 兩種樣子，各一張樣式表：
//   student  學生端和登入前的頁面：css/student.css（像素風的校園）
//   staff    店家和平台後台：css/app.css（同一組顏色，不畫場景）
// index.html 先載入學生端的；第一次進後台時才載入另一張。同一時間只有一張生效，兩邊的樣式不會互相影響。
const LOOKS = {
  student: { href: 'css/student.css', theme: '#9ADCEC', icon: 'img/icon-student.svg' },
  staff: { href: 'css/app.css', theme: '#9ADCEC', icon: 'img/icon-staff.svg' },
};
const links = { student: document.querySelector('link[data-look="student"]') };
const loading = {};

// 先載入（router.js 一邊等頁面的資料一邊等這個）
export function loadLook(name) {
  if (links[name]) return Promise.resolve();
  return (loading[name] ??= new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = LOOKS[name].href;
    link.onload = () => {
      link.sheet.disabled = true; // 等 applyLook 才生效
      links[name] = link;
      resolve();
    };
    link.onerror = () => { link.remove(); delete loading[name]; reject(new Error(`Could not load ${LOOKS[name].href}`)); };
    document.head.append(link);
  }));
}
// 寫進新頁面的那一刻才換，舊的畫面不會先變樣子
export function applyLook(name) {
  if (document.documentElement.dataset.look === name || !links[name]?.sheet) return;
  for (const [key, link] of Object.entries(links)) link.sheet.disabled = key !== name;
  document.documentElement.dataset.look = name;
  document.querySelector('meta[name="theme-color"]').content = LOOKS[name].theme;
  document.querySelector('link[rel="icon"]').href = LOOKS[name].icon;
}
