// 從麥克風的音量看有沒有人開口。比等辨識器寫出字快一秒左右，所以插話靠這個先停下來，寫出來的字再決定要做什麼。
//
// 唸的時候麥克風會漏進一點自己的聲音（瀏覽器消不乾淨的回音）。先量漏進來的有多大聲，比那個大聲很多的才是對方。
// 這裡不碰畫面和麥克風，所以可以單獨測：node --test tests/js/*.mjs
export const TICK = 40; // 多久量一次（毫秒）
const FLOOR = 0.004; // 再安靜的地方，這麼小聲也不算有人說話
const RECENT = 10; // 看最近這幾次（0.4 秒）……
const ENOUGH = 4; // ……有幾次夠大聲才算開口：「綠茶」這種短的也要算，碰到桌子不算
const KEEP = 100; // 自己的聲音記最近 4 秒
const LEARNED = 20; // 量過這麼多次（0.8 秒），才知道自己的聲音漏進來多少

export function loudness() {
  let noise = 0.003; // 沒人說話的時候多大聲
  let own = []; // 自己在唸的時候多大聲
  let recent = []; // [音量, 夠不夠大聲]
  let wary = 1; // 停錯了就更小心一點
  let last = -Infinity; // 上次夠大聲是什麼時候
  const leak = () => (own.length ? [...own].sort((a, b) => a - b)[Math.floor(own.length * 0.9)] : 0);
  const talking = () => recent.filter(([, loud]) => loud).length >= ENOUGH;
  return {
    // aloud：喇叭正在唸
    sample(level, { aloud = false, at = performance.now() } = {}) {
      const known = !aloud || own.length >= LEARNED;
      const bar = Math.max(FLOOR, noise * 4, aloud ? leak() * 2.5 : 0) * (aloud ? wary : 1);
      const loud = known && level > bar;
      if (loud) last = at;
      recent = [...recent, [level, loud]].slice(-RECENT);
      if (aloud && !loud) own = [...own, level].slice(-KEEP);
      // 變安靜馬上知道，變吵慢慢來：說話中間的停頓也很安靜，不會把說話當成吵
      if (!aloud) noise += (level - noise) * (level < noise ? 0.3 : 0.002);
    },
    talking,
    silent: (at = performance.now()) => at - last, // 多久沒聲音了
    knows: () => own.length >= LEARNED, // 知道自己的聲音漏進來多少了
    clean: () => own.length >= LEARNED && leak() < Math.max(FLOOR / 2, noise * 1.5), // 自己的聲音幾乎沒漏進來
    forget() { recent = []; }, // 重新開始聽
    // 停下來聽，結果沒有人說話：那是自己的聲音或別的聲音
    mistaken({ aloud = false } = {}) {
      const heard = recent.map(([level]) => level).sort((a, b) => a - b);
      if (aloud) own = [...own, ...heard].slice(-KEEP);
      else noise = Math.max(noise, heard[heard.length >> 1] ?? 0);
      wary = Math.min(3, wary * 1.4);
      recent = [];
    },
    right() { wary = 1; },
  };
}
