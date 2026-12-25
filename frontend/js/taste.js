// 攤位頁和 AI 點餐都要用的兩件事：一家店賣哪一類、這個人最可能想吃哪幾家。
// 都是算出來的，店家不用填，之後加的店和菜也算得到
export const KINDS = ['rice', 'noodle', 'light', 'hot', 'drink'];

// 從菜名看，看不出來才看分類。照順序比：「鍋燒麵」是麵，「牛奶鍋」是鍋
const WORDS = [
  ['noodle', /麵(?!包)|麺|粄條|河粉|米粉|冬粉|寬粉|米線|義大利|pasta|noodle|ramen|udon/i],
  ['rice', /飯|丼|便當|粥|燴|rice bowl|bento/i],
  ['light', /吐司|堡|蛋餅|貝果|三明治|厚片|饅頭|捲餅|比薩|蛋糕|沙拉|鬆餅|[肉菜素瓜沙芋蛋黃]包$|包子|toast|burger|sandwich|bagel/i],
  ['hot', /鍋|滷|餃|抄手|餛飩|hot ?pot|dumpling|wonton/i],
  ['drink', /茶(?!葉蛋|碗蒸)|咖啡|拿鐵|奶昔|豆漿|米漿|可可|多多|冰沙|冬瓜|飲|汁$|coffee|latte|juice|\btea\b/i],
];
const kindOf = (...texts) => texts.map((x) => WORDS.find(([, re]) => re.test(x.replace(/[（(].*?[）)]/g, '')))?.[0]).find(Boolean);

// 都用中文的。一家店可以算好幾類，但只有一兩道的不算；店名寫的（「墨尼捲餅」）一定算。
// 都看不出來的算飯，跟後端的 app/menu/food.py 一樣
export function kindsOf(stall, dishes) {
  const n = Object.fromEntries(KINDS.map((k) => [k, 0]));
  for (const d of dishes) { const k = kindOf(d.name, d.category); if (k) n[k] += 1; }
  const all = Object.values(n).reduce((a, b) => a + b, 0);
  const own = kindOf(stall);
  const kinds = KINDS.filter((k) => k === own || (n[k] && (n[k] / all >= 0.25 || n[k] >= 8)));
  return kinds.length ? kinds : ['rice'];
}

const takes = (r) => r.is_open && r.is_accepting_orders;
const HALF_LIFE = 30 * 864e5; // 一個月前點的只算一半：口味會變

// 愛吃的排前面。stalls：api 的餐廳；orders：這個人點過的（api 的 listMyOrders）。
// 點過的照次數，越近的越重；沒點過的看是不是他常吃的那一類；都一樣就看哪家快。暫停接單的排最後。
// 回傳 { list, eaten }，eaten＝點過哪幾家（店 id → 分數）
export function byTaste(stalls, orders, now = Date.now()) {
  const eaten = new Map();
  for (const o of orders) {
    if (o.status === 'cancelled') continue;
    const age = Math.max(0, now - Date.parse(o.created_at));
    eaten.set(o.restaurant_id, (eaten.get(o.restaurant_id) ?? 0) + 0.5 ** (age / HALF_LIFE));
  }
  const likes = Object.fromEntries(KINDS.map((k) => [k, 0]));
  for (const s of stalls) for (const k of s.kinds) likes[k] += (eaten.get(s.id) ?? 0) / s.kinds.length;
  const like = (s) => Math.max(0, ...s.kinds.map((k) => likes[k]));
  const list = [...stalls].sort((a, b) => Number(takes(b)) - Number(takes(a))
    || (eaten.get(b.id) ?? 0) - (eaten.get(a.id) ?? 0) || like(b) - like(a) || a.wait_minutes - b.wait_minutes);
  return { list, eaten };
}
