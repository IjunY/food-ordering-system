// 每家攤位的樣子：招牌上的餐點（icon，見 grids.js）、遮雨棚的兩個顏色、牆、屋頂、額外的裝飾。
// 資料庫沒有存這些：認得的店照店名對應，其他的（後來新開的店）用編號固定配一種顏色，招牌照店名猜。
const KNOWN = [
  { names: ['珈名鮮茶', 'Jia Ming Fresh Tea'], icon: 'cup', awn: ['#3AA66B', '#F4F7EA'], wall: '#F3E3B8', roof: '#26714A' },
  { names: ['利竫和食', 'Lijing Japanese Kitchen'], icon: 'ramen', awn: ['#2F5C9E', '#F4F7EA'], wall: '#E9D6B4', roof: '#22406E', extra: 'noren' },
  { names: ['米麵研究所', 'Rice & Noodle Lab'], icon: 'wok', awn: ['#F08A24', '#FFF2D1'], wall: '#F5DFC0', roof: '#A8501B' },
  { names: ['炭烤小姐', 'Miss Charcoal Grill'], icon: 'leg', awn: ['#E2574C', '#FFE9DD'], wall: '#D9C3AE', roof: '#7A2F2B' },
  { names: ['牛肉先生', 'Mr. Beef'], icon: 'bowl', awn: ['#B8322F', '#FFD36B'], wall: '#EAD0A5', roof: '#5E1F20', extra: 'lantern' },
  { names: ['蘇記牛肉麵', "Su's Beef Noodles"], icon: 'ramen', awn: ['#7B4FA0', '#FFF1D2'], wall: '#E8D8C2', roof: '#4B2C66' },
];
// 新開的店輪流用的顏色
const COLOURS = [
  { awn: ['#2E8C97', '#F4F7EA'], wall: '#EBDDBE', roof: '#1D5C64' },
  { awn: ['#D98E1F', '#FFF6DC'], wall: '#EAD9BD', roof: '#7D4E12' },
  { awn: ['#C0567E', '#FFECEF'], wall: '#EFDCCB', roof: '#6E2A45' },
  { awn: ['#5C7A2E', '#F6F3D8'], wall: '#E6DAB6', roof: '#37491B' },
  { awn: ['#3F6FB5', '#FFE9A8'], wall: '#E9DCC4', roof: '#233F6B' },
];
const SIGNS = [
  [/茶|飲|咖啡|果汁|tea|coffee|juice|drink/i, 'cup'],
  [/麵|粉|noodle|ramen|pasta/i, 'ramen'],
  [/烤|炸|雞|grill|fried|chicken|bbq/i, 'leg'],
  [/炒|鍋|wok|pot/i, 'wok'],
];

// { id, name } → 畫攤位要的全部資料（places.js 的 drawStall、awning）。ahead、shut 等其他欄位照樣帶著
const looks = new Map();
export function stallLook({ id, name, ...rest }) {
  const key = `${id}|${name}`;
  if (!looks.has(key)) {
    const known = KNOWN.find((k) => k.names.includes(name));
    const n = [...String(id)].reduce((a, ch) => a + ch.charCodeAt(0), 0);
    looks.set(key, known || { ...COLOURS[n % COLOURS.length], icon: SIGNS.find(([re]) => re.test(name))?.[1] ?? 'bowl' });
  }
  return { ahead: 0, shut: false, ...rest, id, ...looks.get(key) };
}
