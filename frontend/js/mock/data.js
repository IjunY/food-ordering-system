// 前端的餐廳與菜單資料，內容在 data.json；這裡只有要用到現在時間的示範訂單。{ zh, en } 欄位會依目前語言換成字串（等同真後端依 Accept-Language 回傳）。
//
// 餐廳、品項、價格是清大校本部的真實學餐櫃位（風雲樓、水木、小吃部），2026-11-18 從 Google 地圖
// 公開資料整理：珈名鮮茶用 2026-03 的價目表照片，其他店家用評論裡寫到的品項與價格，所以只列了部分品項。
// 價格會變動，以現場為準。店家簡介是我們寫的；圖片是 img/ 底下的插圖，不是實際餐點照片。
// 加點選項（冰塊、甜度、飯量、餐具…）、等候時間、今日訂單數、可預約時段（pickup_hours）是 Demo 用的設定，
// 不是店家公告的營業時間。
//
// 和 scripts/nthu_menu.json（灌進資料庫的同一份資料）要列一樣的店名與品項名稱，改一邊要記得改另一邊。

const res = await fetch(new URL('./data.json', import.meta.url));
if (!res.ok) throw new Error(`data.json: ${res.status}`);
export const {
  restaurants: SEED_RESTAURANTS, menus: SEED_MENUS, payment_methods: PAYMENT_METHODS, users: USERS, reports: REPORTS,
} = await res.json();

// 開機時的示範訂單：接單看板上已經有幾張單，顧客也有幾筆歷史訂單
export function seedOrders() {
  const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
  const line = (menu_item_id, name, qty, unit_price, options_label = null, option_ids = []) => ({ menu_item_id, name, qty, unit_price, subtotal: qty * unit_price, options_label, option_ids });
  const hist = (...pairs) => pairs.map(([status, min]) => ({ status, at: ago(min) }));
  const base = { pickup_type: 'asap', pickup_time: null, auto: false, payment_confirmed: true };
  const beef = { zh: '炙燒骰子牛牛丼套餐', en: 'Seared Diced Beef Bowl Set' };
  const cutlet = { zh: '日式炸豬排飯套餐', en: 'Japanese Pork Cutlet Rice Set' };
  const karaage = { zh: '唐揚炸雞丼套餐', en: 'Karaage Chicken Bowl Set' };
  const chicken = { zh: '舒肥雞胸肉飯套餐', en: 'Sous-vide Chicken Breast Rice Set' };
  return [
    { ...base, id: 'o28', pickup_number: 'A028', restaurant_id: 'r1', user_id: 'u9', status: 'ready', payment_method: 'line_pay', payment_status: 'paid', created_at: ago(12), estimated_ready_at: ago(2),
      items: [line('b2', cutlet, 2, 90)], total: 180, note: { zh: '分開裝', en: 'Pack separately' }, status_history: hist(['paid', 12], ['accepted', 11], ['preparing', 10], ['ready', 2]) },
    { ...base, id: 'o30', pickup_number: 'A030', restaurant_id: 'r1', user_id: 'u8', status: 'preparing', payment_method: 'line_pay', payment_status: 'paid', created_at: ago(7), estimated_ready_at: ago(-3),
      items: [line('b3', karaage, 1, 95, { zh: '少飯', en: 'Less rice' }), line('b4', chicken, 1, 100, { zh: '正常', en: 'Regular' })], total: 195, note: null, status_history: hist(['paid', 7], ['accepted', 6], ['preparing', 5]) },
    { ...base, id: 'o32', pickup_number: 'A032', restaurant_id: 'r1', user_id: 'u7', status: 'preparing', payment_method: 'credit_card', payment_status: 'paid', created_at: ago(5), estimated_ready_at: ago(-4),
      items: [line('b1', beef, 1, 160)], total: 160, note: { zh: '洋蔥少一點', en: 'Less onion' }, status_history: hist(['paid', 5], ['accepted', 4], ['preparing', 3]) },
    { ...base, id: 'o33', pickup_number: 'A033', restaurant_id: 'r1', user_id: 'u6', status: 'paid', payment_method: 'apple_pay', payment_status: 'paid', created_at: ago(2), estimated_ready_at: ago(-8),
      items: [line('b3', karaage, 2, 95)], total: 190, note: { zh: '不要餐具', en: 'No cutlery' }, status_history: hist(['paid', 2]) },
    { ...base, id: 'o34', pickup_number: 'A034', restaurant_id: 'r1', user_id: 'u5', status: 'pending_payment', payment_method: 'cash_on_pickup', payment_status: 'unpaid', created_at: ago(1), estimated_ready_at: ago(-10),
      items: [line('b2', cutlet, 1, 90), line('b4', chicken, 1, 100)], total: 190, note: { zh: '飯少一點', en: 'Less rice' }, status_history: [] },
    { ...base, id: 'h1', pickup_number: 'B112', restaurant_id: 'r6', user_id: 'u1', status: 'picked_up', payment_method: 'line_pay', payment_status: 'paid', created_at: ago(60 * 19), estimated_ready_at: ago(60 * 19 - 12),
      items: [line('s1', { zh: '牛肉乾拌麵', en: 'Dry Beef Noodles' }, 1, 85, null, ['cutlery:yes']), line('s2', { zh: '燙青菜', en: 'Blanched Greens' }, 1, 40, null, ['cutlery:yes'])], total: 125, note: null, status_history: hist(['paid', 1140], ['ready', 1128], ['picked_up', 1120]) },
    { ...base, id: 'h2', pickup_number: 'C087', restaurant_id: 'r5', user_id: 'u1', status: 'picked_up', payment_method: 'apple_pay', payment_status: 'paid', created_at: ago(60 * 52), estimated_ready_at: ago(60 * 52 - 8),
      items: [line('d7', { zh: '鮮百香綠茶', en: 'Passion Fruit Green Tea' }, 1, 45, { zh: '少冰、半糖', en: 'Less ice, Half sugar' }, ['ice:less', 'sugar:half']), line('d15', { zh: '香蕉牛奶', en: 'Banana Milk' }, 1, 55, null, ['ice:regular'])], total: 100, note: null, status_history: hist(['paid', 3120], ['picked_up', 3110]) },
    { ...base, id: 'h3', pickup_number: 'D020', restaurant_id: 'r4', user_id: 'u1', status: 'cancelled', payment_method: 'credit_card', payment_status: 'paid', created_at: ago(60 * 96), estimated_ready_at: ago(60 * 96 - 10),
      items: [line('j4', { zh: '招牌叉燒拉麵', en: 'Signature Chashu Ramen' }, 1, 90, { zh: '豚骨', en: 'Tonkotsu (pork bone)' }, ['soup:tonkotsu', 'cutlery:yes'])], total: 90, note: null, status_history: hist(['paid', 5760], ['cancelled', 5755]) },
  ];
}
