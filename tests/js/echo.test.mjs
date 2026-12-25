import test from 'node:test';
import assert from 'node:assert/strict';
import { ownWords, cutsIn } from '../../frontend/js/echo.js';

const READ = '珈名鮮茶：紅茶 1 份，正常冰、半糖。總共 30 元，大約 25 分鐘好。取餐時付款，要送出嗎？';

test('its own voice is not the customer', () => {
  for (const heard of [
    '要送出嗎', '要送出', '送出', '要頌出嗎', '耀松出', '嘉明', '嘉明仙茶', '家名先查', '半堂', '總共三十元', '大約25分鐘好', '大約二十五分鐘好要送出嗎',
    '紅茶一份正常冰半糖', '加名鮮茶紅茶一份正常冰半糖', '取餐時付款', '珈名鮮茶紅茶1份正常冰半糖總共30元大約25分鐘好取餐時付款要送出嗎',
  ]) assert.equal(ownWords(heard, READ), '', heard);
  assert.equal(ownWords('shall I send it', 'Pay at pickup. Shall I send it?'), '');
  assert.equal(ownWords('send it', 'Pay at pickup. Shall I send it?'), '');
});

test('what the customer says is kept', () => {
  for (const heard of ['不要冰', '改成微糖', '不要半糖', '等一下', '再一杯奶茶', '好', '好送出', '紅茶改成微糖', '三份', 'change it to two', '有沒有別的'])
    assert.equal(ownWords(heard, READ), heard, heard);
  assert.equal(ownWords('送出', '紅茶 1 份，正常冰。'), '送出', 'before the question was read');
  assert.equal(ownWords('送出', ''), '送出');
});

test('its own voice first, then the customer', () => {
  assert.equal(ownWords('大約二十五分鐘好改成微糖', READ), '改成微糖');
  assert.equal(ownWords('嘉明鮮茶紅茶一份正常冰不要冰', READ), '不要冰');
  assert.equal(ownWords('大約25分鐘好取餐時付款要送出嗎好', READ), '好');
  assert.equal(ownWords('大約25分鐘好取餐時付款要送出馬', READ), '');
  assert.equal(ownWords('取餐時付款要送出嗎等一下我要加一杯奶茶', READ), '等一下我要加一杯奶茶');
});

test('what counts as cutting in', () => {
  const settled = true;
  for (const own of ['不要', '等一下', '不要冰', '送出', '取消', 'stop', 'wait', '幫我改成微糖', '還有一份雞排', '改成微糖'])
    assert.ok(cutsIn(own, READ), own);
  for (const own of ['微冰', 'make it two', '去冰', '改大杯']) assert.ok(cutsIn(own, READ, { settled }), `${own}, when it stays like that`);
  for (const own of ['', '嗯', '好', '好好', '對對對', '嗯嗯', '可以', '謝謝', 'ok', 'yeah', 'uh huh', '咖'])
    assert.ok(!cutsIn(own, READ, { settled }), own);
  for (const own of ['好', '可以', '對', 'yes', 'ok']) assert.ok(cutsIn(own, READ, { asking: true }), `${own}, to the question`);
  assert.ok(cutsIn('好', READ, { leaky: true, asking: true, settled }) && !cutsIn('好', READ, { leaky: true, asking: true }));
});

test('its own voice, written wrong at first', () => {
  // what Chrome's recognizer wrote for the sentence above, word by word
  for (const heard of ['嘉明', '嘉明鮮茶', '嘉明鮮茶紅茶', '嘉明仙', '嘉明仙茶紅茶一份', '嘉明鮮茶紅茶一份正常冰半糖總共30元大約25分鐘好取餐時付款要送出嗎'])
    assert.ok(!cutsIn(ownWords(heard, READ), READ, { settled: true }), heard);
  assert.ok(cutsIn(ownWords('嘉明鮮茶紅茶一份正常冰等一下', READ), READ));
});
