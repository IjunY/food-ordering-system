// 邊說邊聽：麥克風聽到的，是對方插話，還是喇叭裡自己的聲音。
//
// 瀏覽器會先消掉大部分的回音，這裡是第二道：聽到的字如果就是剛剛唸的，不算對方說的。
// 寧可漏掉也不要弄錯：自己唸的「要送出嗎」要是被當成對方說「送出」，訂單就真的送出去了。
// 這裡不碰畫面，所以可以單獨測：node --test tests/js/*.mjs
import { sounds } from './yesno.js';

const DIGITS = '零一二三四五六七八九';
// 30 → 三十：畫面上寫數字，辨識出來可能是國字
function numeral(n) {
  if (n.length > 3) return [...n].map((d) => DIGITS[d]);
  const [ones, tens = 0, hundreds = 0] = [...n].reverse().map(Number);
  return [
    hundreds && `${DIGITS[hundreds]}百`, tens && `${tens === 1 && !hundreds ? '' : DIGITS[tens]}十`,
    hundreds && !tens && ones && '零', (ones || !(tens || hundreds)) && DIGITS[ones],
  ].filter(Boolean).flatMap((x) => [...x]);
}
// 拆成一個一個字：英文這種是一個單字，中文、日文、韓文是一個字。at：在原句的哪裡
const tokens = (text) => [...sounds(text).matchAll(/\d+|[\p{Script=Latin}\p{M}'’]+|[\p{L}\p{M}]/gu)]
  .flatMap(({ 0: w, index: at }) => (/^\d/.test(w) ? numeral(w) : [w === '兩' ? '二' : w.replace(/['’]/g, '')]).map((x) => ({ w: x, at })));

// 辨識器常寫成同音的別的字（「珈名」→「嘉明」）。瀏覽器會照拼音排字，讀音一樣的排在一起：排得很近就當作同一個音
let order = null;
const spot = (w) => {
  if (!/^[\u4e00-\u9fff]$/.test(w)) return null;
  order ??= new Map(Array.from({ length: 0x9fff - 0x4e00 + 1 }, (_, i) => String.fromCharCode(0x4e00 + i))
    .sort(new Intl.Collator('zh-CN-u-co-pinyin').compare).map((c, i) => [c, i]));
  return order.get(w);
};
const NEAR = 120; // 兩萬個字裡相差這麼多個以內
const alike = (a, b) => a.w === b.w || (a.spot != null && b.spot != null && Math.abs(a.spot - b.spot) < NEAR);

// 聽到的每個字，是不是連著的兩個字剛剛也這樣唸過。paired：跟前一個字連著
function compare(text, spoken) {
  const [heard, said] = [text, spoken].map((x) => tokens(x).map((y) => ({ ...y, spot: spot(y.w) })));
  const paired = heard.map((x, i) => i > 0 && said.some((y, k) => k > 0 && alike(x, y) && alike(heard[i - 1], said[k - 1])));
  return { heard, said, paired, same: heard.map((_, i) => paired[i] || !!paired[i + 1]) };
}

// 對方自己說的部分；整句都是剛剛唸的就是空的。spoken：剛剛唸了什麼
export function ownWords(text, spoken) {
  const { heard, said, paired, same } = compare(text, spoken);
  if (!said.length || !heard.length) return text.trim();
  const share = (n) => same.slice(0, n).filter(Boolean).length / n;
  // 只有一個字的只跟最後唸的那句比：前面唸過「25 分鐘好」，不能害人家回答的「好」不算
  const last = tokens(spoken.split(/[。！？!?]/).filter((x) => x.trim()).at(-1) ?? '');
  const tail = heard.slice(same.lastIndexOf(true) + 1); // 最後面沒唸過的
  const more = tail.length > 1 || /^[好對行]$/.test(tail[0]?.w); // 剛好錯一個字的不算
  if (heard.length === 1 ? last.some((x) => x.w === heard[0].w) : share(heard.length) >= 0.75 && !(more && heard.length - tail.length >= 5)) return '';
  // 前面一長段是剛剛唸的、後面才是對方說的：只留後面
  for (let n = heard.length - 1; n >= 5; n--) if (paired[n - 1] && share(n) >= (n < 8 ? 0.75 : 0.65)) return text.slice(heard[n].at).trim();
  return text.trim();
}

const NODDING = /^(?:[嗯恩喔哦噢啊呀欸哈好對是的行]|可以|沒錯|了解|謝謝|ok|okay|yes|yeah|yep|yup|sure|right|good|great|cool|nice|thanks|mm|hmm|mhm|uh|huh|um|oh|ah|i|see)+$/;
const AT_ONCE = /^(?:不|別|等一?下|等等|停|先不|好?送出|結束|取消|no|stop|wait)/; // 聽到就停，不用等整句
export const onlyNods = (text) => NODDING.test(tokens(text).map((x) => x.w).join(''));
// 這樣算不算插話。own：對方自己說的；spoken：剛剛唸了什麼；asking：已經在唸問句了，「好」就是回答，不然只是在附和；
// settled：這幾個字不會再改了。還會改的時候要多幾個沒唸過的字才算：自己的聲音常常先寫成別的字（「珈名」→「嘉明」），後面才對得起來；
// leaky：聽得到自己的聲音，所以更小心
export function cutsIn(own, spoken = '', { asking = false, leaky = false, settled = false } = {}) {
  const { heard, same } = compare(own, spoken);
  const joined = heard.map((x) => x.w).join('');
  if (!joined) return false;
  if (NODDING.test(joined)) return asking && (settled || !leaky);
  if (AT_ONCE.test(joined)) return true;
  const enough = !settled ? 4 : leaky ? 3 : 2;
  const fresh = same.filter((x) => !x).length;
  const atEnd = same.length - 1 - same.lastIndexOf(true); // 最後連著幾個都沒唸過
  return atEnd >= enough || (fresh >= enough && fresh * 2 >= same.length) || (settled && /\p{Script=Latin}{4,}/u.test(joined));
}
