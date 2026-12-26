// 12×12 的格子圖：介面圖示、招牌上的餐點、熊貓吃的東西都從這裡來。
// 每個字母是一個顏色（PAL），「.」是透明。新增圖示就照樣畫 12 行、每行 12 格。
export const INK = '#17242E';
export const PAL = { k: INK, w: '#FFFFFF', c: '#FFF3D6', r: '#D9402F', d: '#A32A25', y: '#FFC93C', o: '#EE8A2B', b: '#9A5A2E', n: '#5C3320', g: '#4FA657', l: '#BFE3EE', p: '#F48FA0', e: '#9FB0B4', t: '#C98A4B', s: '#5C7185' };
export const G = {
  onigiri: ['............', '.....kk.....', '....kwwk....', '...kwwwwk...', '...kwwwwk...', '..kwwwwwwk..', '..kwwwwwwk..', '.kwwkkkkwwk.', '.kwwkkkkwwk.', '.kwwkkkkwwk.', '..kkkkkkkk..', '............'],
  noodles: ['.......k..k.', '......k..k..', '..kkkkkkkk..', '.kyyoyyoyyk.', 'kyoyyoyyoyyk', 'kkkkkkkkkkkk', 'krrrrrrrrrrk', 'krwrwrwrwrrk', '.krrrrrrrrk.', '..krrrrrrk..', '...kkkkkk...', '............'],
  ramen: ['.......k..k.', '......k..k..', '..kkkkkkkk..', '.kyypwyggyk.', 'kyoywpyyoyyk', 'kkkkkkkkkkkk', 'krrrrrrrrrrk', 'krwrwrwrwrrk', '.krrrrrrrrk.', '..krrrrrrk..', '...kkkkkk...', '............'],
  cup: ['.......rr...', '......rr....', '..kkkkkkkk..', '.kwwwwwwwwk.', '.kkkkkkkkkk.', '..ktttttck..', '..ktttttck..', '..ktttttck..', '..kntntntk..', '...kntntk...', '...kkkkkk...', '............'],
  bowl: ['............', '...kkkkkk...', '..kbbnbbbk..', '.kbnbbybnbk.', 'kbbbyybbbbbk', 'kkkkkkkkkkkk', 'kdrrrrrrrrdk', 'krryyrryyrrk', '.krrrrrrrrk.', '..krrrrrrk..', '...kkkkkk...', '............'],
  leg: ['............', '.....kkkkk..', '...kkoobbbk.', '..koooobbbk.', '..kooobbbbk.', '..kobbbbbnk.', '..kbbbbbnk..', '...kbbnkk...', '..kwkkk.....', '.kwwk.......', '.kwk........', '..k.........'],
  wok: ['....y.......', '.g....o..g..', '...w.y..w...', '..y.w.g.y...', 'kkkkkkkkkk..', 'kywgywowykkk', 'kwywowywwkbb', 'kssssssssk..', '.kssssssk...', '..kkkkkk....', '............', '............'],
  heart: ['............', '..kk...kk...', '.krrk.krrk..', 'krwrrkrrrrk.', 'krrrrrrrrrk.', '.krrrrrrrk..', '..krrrrrk...', '...krrrk....', '....krk.....', '.....k......', '............', '............'],
  love: ['.kk.kk.', 'krrkrrk', 'krwrrrk', '.krrrk.', '..krk..', '...k...'], // 小愛心：只畫在場景裡，不是介面圖示
  stall: ['............', '.kkkkkkkkkk.', '.kk..kk..kk.', '.kk..kk..kk.', '.kk..kk..kk.', '..kkk..kkk..', '.k........k.', '.k.kkkkkk.k.', '.k.k....k.k.', '.k.kkkkkk.k.', '.k........k.', '.kkkkkkkkkk.'],
  cart: ['............', 'kkk.........', '..k.........', '..kkkkkkkkkk', '..k........k', '..kk......kk', '...k......k.', '...kkkkkkkk.', '............', '...kk...kk..', '...kk...kk..', '............'],
  receipt: ['.kkkkkkkkkk.', '.k........k.', '.k.kkkkkk.k.', '.k........k.', '.k.kkkk...k.', '.k........k.', '.k.kkkkkk.k.', '.k........k.', '.k........k.', '.k.kk..kk.k.', '.kk..kk..kk.', '............'],
  paw: ['............', '...kk..kk...', '...kk..kk...', '.kk.kkkk.kk.', '.kk.k..k.kk.', '....kkkk....', '...kkkkkk...', '..kkkkkkkk..', '..kkkkkkkk..', '..kkkkkkkk..', '...kk..kk...', '............'],
  me: ['............', '....kkkk....', '...k....k...', '...k....k...', '...k....k...', '....kkkk....', '............', '..kkkkkkkk..', '.k........k.', '.k........k.', '.kkkkkkkkkk.', '............'],
  find: ['............', '...kkkk.....', '..k....k....', '.k......k...', '.k......k...', '.k......k...', '.k......k...', '..k....k....', '...kkkkk....', '.......kk...', '........kk..', '.........kk.'],
  back: ['............', '.....kk.....', '....kk......', '...kk.......', '..kk........', '.kkkkkkkkkk.', '.kkkkkkkkkk.', '..kk........', '...kk.......', '....kk......', '.....kk.....', '............'],
  chat: ['............', '.kkkkkkkkkk.', 'k..........k', 'k..........k', 'k.kk.kk.kk.k', 'k.kk.kk.kk.k', 'k..........k', 'k..........k', '.kkk.kkkkkk.', '..k.k.......', '..kk........', '............'],
  plus: ['............', '.....kk.....', '.....kk.....', '.....kk.....', '.....kk.....', '.kkkkkkkkkk.', '.kkkkkkkkkk.', '.....kk.....', '.....kk.....', '.....kk.....', '.....kk.....', '............'],
  minus: ['............', '............', '............', '............', '............', '.kkkkkkkkkk.', '.kkkkkkkkkk.', '............', '............', '............', '............', '............'],
  group: ['............', '..kkk..kkk..', '..k.k..k.k..', '..kkk..kkk..', '............', '.kkkkkkkkkk.', 'k....kk....k', 'k....kk....k', 'k....kk....k', 'kkkkkkkkkkkk', '............', '............'],
  filter: ['............', 'kkkkkkkkkkkk', '.kk......kk.', '..kk....kk..', '...kk..kk...', '....kkkk....', '....kkkk....', '....kkkk....', '....kkkk....', '......kk....', '............', '............'],
  copy: ['............', '...kkkkkkkk.', '...k......k.', '.kkk......k.', '.k.k......k.', '.k.k......k.', '.k.k......k.', '.k.kkkkkkkk.', '.k......k...', '.kkkkkkkk...', '............', '............'],
  mic: ['............', '....kkkk....', '....kkkk....', '....kkkk....', '.k..kkkk..k.', '.k..kkkk..k.', '.k...kk...k.', '..k......k..', '...kkkkkk...', '.....kk.....', '...kkkkkk...', '............'],
  next: ['............', '.....kk.....', '......kk....', '.......kk...', '........kk..', '.kkkkkkkkkk.', '.kkkkkkkkkk.', '........kk..', '.......kk...', '......kk....', '.....kk.....', '............'],
  chev: ['............', '....kk......', '.....kk.....', '......kk....', '.......kk...', '........kk..', '........kk..', '.......kk...', '......kk....', '.....kk.....', '....kk......', '............'],
  down: ['............', '............', '............', 'kk........kk', '.kk......kk.', '..kk....kk..', '...kk..kk...', '....kkkk....', '.....kk.....', '............', '............', '............'],
  photo: ['kkkkkkkkkkkk', 'k..........k', 'k.kk.......k', 'k.kk....k..k', 'k......kkk.k', 'k..k..kkkkkk', 'k.kkkkkkkkkk', 'kkkkkkkkkkkk', 'kkkkkkkkkkkk', '............', '............', '............'],
  check: ['............', '............', '..........kk', '.........kk.', '........kk..', 'kk.....kk...', '.kk...kk....', '..kk.kk.....', '...kkk......', '....k.......', '............', '............'],
  close: ['............', '.kk......kk.', '..kk....kk..', '...kk..kk...', '....kkkk....', '.....kk.....', '.....kk.....', '....kkkk....', '...kk..kk...', '..kk....kk..', '.kk......kk.', '............'],
};
// 格子圖 → SVG（介面圖示）。k＝跟著文字顏色，其他字母用 PAL 的顏色
export const icon = (name, size = 24) => {
  const by = {};
  G[name].forEach((row, y) => [...row].forEach((ch, x) => { if (ch !== '.') (by[ch] ??= []).push(`M${x} ${y}h1v1h-1z`); }));
  return `<svg class="pixi" width="${size}" height="${size}" viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true">${Object.entries(by).map(([c, d]) => `<path fill="${c === 'k' ? 'currentColor' : PAL[c]}" d="${d.join('')}"/>`).join('')}</svg>`;
};
