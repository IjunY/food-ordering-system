// AI 點餐裡的團購：看過的團記在這裡，卡片和要問的話都從這裡拿。團購自己的頁面在 pages/group.js
import { api } from './api.js';
import { localized } from './i18n.js';
import { groupMode, groupPickup } from './store.js';

const groups = {}; // 代碼 → 最後一次拿到的樣子（中英文各一份，見 i18n.js 的 both）
export const knownGroup = (code) => localized(groups[code]);
export const keepGroup = (g) => { groups[g.code] = g; };
export const forgetGroups = () => Object.keys(groups).forEach((code) => delete groups[code]);
// 沒有這個代碼就回傳 null
export async function loadGroup(code) {
  try {
    keepGroup(await api.groups.get(code));
    return knownGroup(code);
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
}
export const loadMine = async () => (await api.groups.mine()).forEach(keepGroup);

export const myself = (g) => g.members.find((m) => m.is_me);
export const isOpen = (g) => g?.status === 'open';
export const openMine = () => Object.values(groups).map(localized).filter((g) => isOpen(g) && g.joined);
// 除了這一團，現在還在哪一團裡
export const alsoIn = (code) => openMine().find((g) => g.code !== code);
// 還會變的：還在點，或送出了還沒拿到
export const moving = (g) => isOpen(g) || (g.status === 'submitted' && !!g.order_status && !['picked_up', 'cancelled'].includes(g.order_status));
export const pickupNo = (oid) => `A${String(oid).padStart(3, '0')}`; // 團員看不到團主的訂單，取餐號自己算（跟 real/api.js 的 toOrder 一樣）

// 開團或加入之後，在那家攤位按「加入」也是加到這一團；離開了就不是（store.js 的 groupMode）
export const enter = (g) => groupMode.set({ code: g.code, rid: g.restaurant_id });
export function leaveBehind(code) {
  if (groupMode.get()?.code === code) groupMode.clear();
  groupPickup.set(code, null);
}
