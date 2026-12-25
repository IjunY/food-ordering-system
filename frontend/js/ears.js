// 同一句話由兩個辨識器各聽一遍，一個聽中文、一個聽英文（見 voice.js）：哪一個聽對了。
//
// 聽錯的那個也會寫出一句像樣的話（「我要紅茶」給英文的聽，會變成一句英文），所以這裡只是先猜，
// 兩份都會交給助理，由它看前後文決定。「好」和「不要」見 yesno.js 的 answerIn。
const count = (s, re) => (s.match(re) ?? []).length;
const characters = (s) => count(s, /[\u3400-\u9fff]/g);
const long = (s) => characters(s) + count(s, /[A-Za-z0-9']+/g); // 幾個字：中文一個字、英文一個單字

// ears：[{ lang, text, guesses, sure（多有把握，0 到 1；還沒聽完就沒有） }]，第一個是對話現在的語言。
// 回傳有聽到東西的那幾個，比較可能的放前面
export function likelier(ears) {
  const heard = ears.filter((e) => e.text);
  const [main, other] = heard;
  if (!other) return heard;
  const swap = [other, main, ...heard.slice(2)];
  if (main.lang.startsWith('zh')) {
    if (!other.sure) return heard;
    // 中文的那個聽到的全是英文字，或英文的那個很有把握又長得多：說的是英文
    return !characters(main.text) || (other.sure >= 0.9 && long(other.text) >= 1.5 * long(main.text)) ? swap : heard;
  }
  if (main.lang.startsWith('en') && characters(other.text)) {
    const sure = main.sure ?? 0;
    return long(other.text) >= (sure >= 0.9 ? 1.5 : 1) * long(main.text) ? swap : heard;
  }
  return heard;
}
