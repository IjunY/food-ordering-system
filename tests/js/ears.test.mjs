// 兩個辨識器一起聽：用真的錄音辨識出來的結果（heard.json，合成語音，含台灣口音的英文和捲舌不分的中文）。
// 跑法：node --test tests/js/*.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { likelier } from '../../frontend/js/ears.js';
import { answerIn } from '../../frontend/js/yesno.js';

const recordings = JSON.parse(readFileSync(new URL('./heard.json', import.meta.url), 'utf-8'));
const isChinese = (s) => /[\u3400-\u9fff]/.test(s);
const ears = (r, main) => {
  const both = [{ lang: 'zh-TW', ...r.zh }, { lang: 'en-US', ...r.en }];
  return main === 'zh' ? both : both.reverse();
};

test('先猜的那個大多是對的', () => {
  for (const [main, atLeast] of [['zh', 0.9], ['en', 0.9]]) {
    const heard = recordings.filter((r) => r.zh.text || r.en.text);
    const right = heard.filter((r) => likelier(ears(r, main))[0].lang.startsWith(isChinese(r.said) ? 'zh' : 'en'));
    const wrong = heard.filter((r) => !right.includes(r)).map((r) => r.said);
    assert.ok(right.length / heard.length >= atLeast, `${main}: ${right.length}/${heard.length}，猜錯：${wrong.join('、')}`);
  }
});

// 問「要送出嗎？」時說了這些 → 應該怎麼判斷。沒寫的都要是 null：不可以把別的話當成好
const MEANS = {
  好: 'yes', 好啊: 'yes', 可以: 'yes', 對: 'yes', 對啊: 'yes', 送出: 'yes', 好送出: 'yes', 沒問題: 'yes', 好松粗: 'yes',
  不要: 'no', 先不要: 'no', 不用了: 'no', 取消: 'no', 等一下: 'no', 布要: 'no',
  線上付款: 'online', 我要線上付款: 'online', 付現: 'counter', 取餐再付: 'counter', 取餐時付款: 'counter',
  yes: 'yes', yep: 'yes', okay: 'yes', sure: 'yes', 'send it': 'yes', 'Yes, send it': 'yes',
  no: 'no', nope: 'no', 'not yet': 'no', 'no thanks': 'no', 'hold on': 'no', 'cancel it': 'no',
  'pay online': 'online', "I'll pay cash": 'counter',
};
const NOTHING_HEARD = ['是', 'yeah']; // 兩個都沒聽到，或只有沒聽完的雜音
for (const main of ['zh', 'en']) {
  test(`錄音裡的好和不要（對話是${main === 'zh' ? '中文' : '英文'}）`, () => {
    for (const r of recordings) {
      const said = likelier(ears(r, main));
      const means = said.length ? answerIn(said, 'send', { pay: true, spoken: true })?.means ?? null : null;
      assert.equal(means, NOTHING_HEARD.includes(r.said) ? null : MEANS[r.said] ?? null, `${r.said} → ${said.map((s) => s.text).join(' / ')}`);
    }
  });
}

test('兩邊聽到的相反就再問一次', () => {
  const means = (...said) => answerIn(said.map((text) => ({ text })), 'send')?.means ?? null;
  assert.equal(means('好', 'no'), 'again');
  assert.equal(means('不要', 'yeah'), 'again');
  assert.equal(means('不要', 'oh yeah'), 'no');
  assert.equal(means('也是', 'yes'), null); // 一句中文，只是英文那個聽成 yes
  assert.equal(means('那我要改成兩份', 'no'), null);
  assert.equal(means('那天', 'not yet'), 'no');
});
