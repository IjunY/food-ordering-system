// 飲食標示：素食、辣、過敏原。標示由店家在後台勾選（後端 app/menu/schemas.py 的 DIETARY_TAGS），
// 沒標示不代表不含，所以畫面上一律說「依店家標示」。
import { t } from './i18n.js';

export const DIET = ['vegan', 'vegetarian', 'spicy'];
export const ALLERGENS = ['peanut', 'tree_nut', 'milk', 'egg', 'gluten', 'soy', 'fish', 'shellfish', 'sesame'];
const ORDER = [...DIET, ...ALLERGENS];
const NOT_VEGAN = ['milk', 'egg', 'fish', 'shellfish'];
const NOT_VEGETARIAN = ['fish', 'shellfish'];

export const tagsOf = (item) => ORDER.filter((x) => (item?.dietary_tags ?? []).includes(x));
export const tagText = (tag) => t('diet.tag.' + tag);
export const tagsText = (tags) => tags.map(tagText).join(t('fmt.list_sep'));

// 跟後端一樣的檢查：全素不能含奶蛋魚甲殼類，蛋奶素不能含魚和甲殼類。回傳要顯示的錯誤，沒問題回 ''
export function conflict(tags) {
  const bad = (list) => list.filter((x) => tags.includes(x)).map((x) => t('diet.name.' + x)).join(t('fmt.list_sep'));
  if (tags.includes('vegan') && bad(NOT_VEGAN)) return t('diet.err.vegan', { x: bad(NOT_VEGAN) });
  if (tags.includes('vegetarian') && bad(NOT_VEGETARIAN)) return t('diet.err.vegetarian', { x: bad(NOT_VEGETARIAN) });
  return '';
}

// ---- 顧客的篩選（存在這台裝置上，每家攤位共用：飲食需求是跟著人的）----
const KEY = 'diet_filter';
const EMPTY = { veg: '', no_spicy: false, avoid: [] };
export function getFilter() {
  try {
    const f = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!f) return { ...EMPTY };
    return {
      veg: ['vegetarian', 'vegan'].includes(f.veg) ? f.veg : '',
      no_spicy: !!f.no_spicy,
      avoid: ALLERGENS.filter((x) => (f.avoid ?? []).includes(x)),
    };
  } catch { return { ...EMPTY }; }
}
export function setFilter(f) {
  try {
    if (filterOn(f)) localStorage.setItem(KEY, JSON.stringify(f));
    else localStorage.removeItem(KEY);
  } catch { /* 只在這次開啟有效 */ }
}
export const filterOn = (f) => !!(f.veg || f.no_spicy || f.avoid.length);

export function matches(item, f) {
  const tags = item.dietary_tags ?? [];
  if (f.veg === 'vegan' && !tags.includes('vegan')) return false;
  if (f.veg === 'vegetarian' && !tags.includes('vegetarian') && !tags.includes('vegan')) return false;
  if (f.no_spicy && tags.includes('spicy')) return false;
  return !f.avoid.some((x) => tags.includes(x));
}

// 「蛋奶素以上、不要辣、不含花生」
export function filterText(f) {
  return [
    f.veg && t('diet.f.sum_' + f.veg),
    f.no_spicy && t('diet.f.no_spicy'),
    f.avoid.length && t('diet.f.sum_avoid', { x: f.avoid.map((x) => t('diet.name.' + x)).join(t('fmt.list_sep')) }),
  ].filter(Boolean).join(t('fmt.list_sep'));
}
