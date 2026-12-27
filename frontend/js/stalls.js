// 店家和菜單，30 秒內重複用：AI 點餐的卡片、團購的取餐時間和選規格的面板都要用到同一份
import { api } from './api.js';
import { both, localized } from './i18n.js';
import { takesOrders } from './parts.js';

const FRESH_MS = 30000;
const cache = {}; // rid → { at, r, items: Map(品項 id → 品項), categories }，中英文各一份（i18n.js 的 both）

export const knownStall = (rid) => localized(cache[rid]);

// 沒有這家店就回傳 null
export async function stall(rid) {
  const hit = cache[rid];
  if (hit && Date.now() - hit.at < FRESH_MS) return localized(hit);
  try {
    const [r, menu] = await Promise.all([api.getRestaurant(rid), api.getMenu(rid)]);
    const at = Date.now();
    return (cache[rid] = both(() => {
      const { categories } = localized(menu);
      return { at, r: localized(r), categories, items: new Map(categories.flatMap((c) => c.items).map((i) => [i.id, i])) };
    }));
  } catch (err) {
    if (hit) return localized(hit); // 舊的先用著
    if (err.status === 404) return null;
    throw err;
  }
}

export const canPick = (s, item) => takesOrders(s.r) && !item.is_sold_out && item.is_available !== false;
// 規格代號（'rice:less'）→ 菜單上的選項，照菜單的順序
export const chosenOf = (item, ids) => item.option_groups.flatMap((g) => g.choices.map((c) => ({ ...c, id: `${g.id}:${c.id}` })).filter((c) => ids.includes(c.id)));
// 還沒選規格時先用的：必選的每一組選第一個
export const defaultChoices = (item) => item.option_groups.filter((g) => g.required && g.choices.length)
  .map((g) => ({ id: `${g.id}:${g.choices[0].id}`, label: g.choices[0].label, price_delta: g.choices[0].price_delta }));
// 選過的規格代號對到現在的菜單：還在的留著，必選卻沒選到的補第一個
export const withDefaults = (item, ids) => item.option_groups.flatMap((g) => {
  const hits = g.choices.map((c) => `${g.id}:${c.id}`).filter((id) => ids.includes(id));
  return hits.length || !g.required ? hits : [`${g.id}:${g.choices[0].id}`];
});
