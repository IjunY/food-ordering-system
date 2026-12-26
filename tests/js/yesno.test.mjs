// 語音模式裡「好」和「不要」的判斷（frontend/js/yesno.js）。跑法：node --test tests/js/*.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { meansAll, payWay, saysOrder, saysTo, yesOrNo, wantsToStop, wantsAgain, wantsReading } from '../../frontend/js/yesno.js';

const all = (list, want, ...more) => list.forEach((s) => assert.equal(yesOrNo(s, ...more), want, s));

test('清楚的同意才算好', () => all([
  '好', '好的', '好啊好啊', '好了', '嗯好', '嗯，對', '好，送出', '好送出', '送出', '送出去', '那就送出吧', '我要送出', '麻煩幫我送出，謝謝', '可以', '可以送出',
  '對', '對對對', '對，就這樣', '沒錯', '沒問題', '沒問題，送出', '是', '是的', '要', '要送出', '就這樣', '這樣就好', '那就這樣', '確定', '我確定', '好，結單', '下單吧',
  'OK', 'Yes please', 'send it', 'OK, go ahead', "That's right", 'Sure, thanks', 'no problem',
], 'yes'));

test('不要、等一下', () => all([
  '不要', '先不要', '先不要，謝謝', '搞錯了', '不用了', '不用，謝謝', '不要送出', '先不要送', '別送', '不行', '還沒', '等一下', '好，等一下', '算了', '取消', '我不要了', 'no', 'No thanks', 'wait', 'not yet', "don't send it",
], 'no'));

test('聽起來像同意，其實不是', () => all([
  '你好', '好貴', '好熱', '好麻煩', '好像不錯', '好吃嗎', '好不好吃', '對了', '對喔', '對吧', '是喔', '是嗎', '就是', '那是', '要是', '可是', '我是', '我要', '那我要', '可以要', '這樣', '嗯', '謝謝', '可以嗎', '確定嗎', '送出了嗎',
  '好，再加一杯紅茶', '飯少一點', '我要雞腿', '改成十二點', '要多久', '送到哪裡', '取餐時付款', '不要餐具', '可以少飯嗎', '我想一下', '是不是賣完了', '', 'what is in it', 'is that right', 'ok but change it',
], null));

test('辨識器的其他候選', () => {
  assert.equal(yesOrNo('好像出', ['好送出', '好像出去']), 'yes');
  assert.equal(yesOrNo('號送出', ['好送出', '浩送出']), 'yes');
  assert.equal(yesOrNo('沒問題', ['沒問題了']), 'yes');
  assert.equal(yesOrNo('好像出'), null);
  assert.equal(yesOrNo('好貴', ['好龜', '好', '好啊']), null); // 候選只有一個「好」不夠清楚
  assert.equal(yesOrNo('要', ['不要']), null);
  assert.equal(yesOrNo('對', ['不對']), null);
  assert.equal(yesOrNo('送出', ['好送出', '不送出']), null);
  assert.equal(yesOrNo('不要', ['要']), 'no');
});

test('問的是要不要取消：說取消就是好', () => {
  all(['取消', '確定取消', '好，取消', '對，取消', '我要取消', '幫我取消訂單', '取消掉', '要', '好', 'cancel it', 'yes, cancel it'], 'yes', [], 'cancel');
  all(['不要取消', '先不要', '不用', '等一下', '算了', "no, don't", '留著', '先留著', 'keep it'], 'no', [], 'cancel');
  all(['取消紅茶', '取消另一張', '送出', '為什麼要取消'], null, [], 'cancel');
});

test('問的是要不要打開付款頁', () => {
  all(['打開', '好，打開', '付款', '好'], 'yes', [], 'open');
  all(['先不要', '不要打開'], 'no', [], 'open');
});

test('問的是要不要加入別人的團、退出', () => {
  all(['加入', '好，加入', '我要加入', '對，加入這團', '好', 'join', 'yes, join them', '佳入'], 'yes', [], 'join');
  all(['不是', '不是這團', '不要加入', '不要加入他的團', '先不要', '取消', 'no', 'wrong one'], 'no', [], 'join');
  all(['加入紅茶', '加入哪一團', '這是誰的團', '叫我小美', '加一杯紅茶'], null, [], 'join');
  all(['退出', '好，退出', '我要退出', 'leave'], 'yes', [], 'leave');
  all(['不要退出', '先不要', '留著', 'no, stay'], 'no', [], 'leave');
  all(['移掉', '好，移出', '把他移掉'], null, [], 'leave');
  all(['結單', '好，送出', '送出去', '送出整團', '送出團購'], 'yes', [], 'send');
});

test('有口音，或辨識器選了同音字', () => {
  all(['號', '好送初', '好鬆出', '可已', '隊', '隊啊', '送初'], 'yes');
  all(['布要', '仙不要', '布用'], 'no');
  all(['取笑', '取小', '好，娶消'], 'yes', [], 'cancel');
  all(['好像', '好宋', '兌換', '步道'], null);
});

test('問要不要送出的時候，直接說怎麼付', () => {
  const pays = (list, how, ...more) => list.forEach((s) => assert.equal(payWay(s, ...more), how, s));
  pays(['線上付款', '我要線上付', '好，線上付', '手機付款', 'pay online', "I'll pay online", 'pay now', '現上付款'], 'online');
  // 指名哪一種
  pays(['刷卡', '用信用卡', '用信用卡付款', '好，線上刷卡', 'by card', 'pay with my credit card'], null); // 沒有這一種了
  pays(['LINE Pay', '用 LINE Pay 付款', '我要用line pay', 'with LINE Pay please'], 'line_pay');
  pays(['Apple Pay', '用 apple pay', '蘋果支付', '用蘋果付款'], 'apple_pay');
  pays(['付現', '現金', '取餐時付款', '取餐再付', '取餐付現', '到店付款', '櫃台付', '取餐式付款', '聚餐時付款', 'cash', "I'll pay cash", 'pay at pickup', 'pay at the counter'], null); // 沒有這種付法：讓 AI 去說明
  pays(['不要線上付款', '可以刷卡嗎', '改成線上付款', '不能付現嗎', '線上付款跟付現哪個好', '刷卡還是 LINE Pay 好', '不要刷卡', '現在幾點', '我要紅茶', '好', 'not online', "I can't pay online but cash"], null);
  // 只說「付款」：打字的是現在就要付；用說的可能是前面沒收到
  pays(['付款', '我要付款', '好，付款', 'pay'], 'online');
  pays(['付款', '付錢'], null, [], { spoken: true });
  assert.equal(payWay('付款', ['取餐時付款'], { spoken: true }), null);
  assert.equal(payWay('線上付款', ['現場付款'], { spoken: true }), 'online');
});

test('好幾家一起回答', () => {
  all(['都送出', '好，都送', '兩家都送出', '全部送出', '都要', 'send both', 'both please'], 'yes');
  all(['都不要', '都先不要'], 'no');
  all(['都好貴', '全部多少錢', '兩個便當'], null);
  ['都送出', '好，都送出', '兩張都要', 'send both', 'both'].forEach((s) => assert.ok(meansAll(s), s));
  ['送出', '好', '兩份', '我都可以吃', 'allergy'].forEach((s) => assert.ok(!meansAll(s), s));
});

test('要不要全部唸出來', () => {
  ['唸出來', '全部唸出來', '念給我聽', '幫我唸出來', 'read it aloud', 'read everything out loud'].forEach((s) => assert.equal(wantsReading(s), true, s));
  ['不用唸了', '不要唸出來', '別再唸了', "don't read it out", 'stop reading'].forEach((s) => assert.equal(wantsReading(s), false, s));
  ['不要', '好', '唸書吃什麼', '不要辣', '再說一次', '紀念品'].forEach((s) => assert.equal(wantsReading(s), null, s));
});

test('結束語音、再說一次', () => {
  ['結束', '結束語音', '關掉語音模式', '掰掰', 'bye', 'stop'].forEach((s) => assert.ok(wantsToStop(s), s));
  ['再說一次', '蛤', '你說什麼', 'say it again please'].forEach((s) => assert.ok(wantsAgain(s), s));
  ['停止接單了嗎', '再來一份', '什麼好吃', '結束營業了嗎'].forEach((s) => assert.ok(!wantsToStop(s) && !wantsAgain(s), s));
});

// 助理說「他答應了」不算數，所以這幾種語言也要自己聽懂
test('其他語言的好', () => {
  all(['はい', 'はい、お願いします', 'はい、注文してください', '네', '네, 주문해 주세요', '좋아요', 'Vâng', 'Vâng ạ', 'Đồng ý', 'Có, gửi đi', 'Ya', 'Ya, kirim', 'Oke, pesan saja', 'ใช่', 'ได้ครับ', 'ตกลงค่ะ'], 'yes');
  all(['はい、でも紅茶も', '大丈夫です', 'いいです', '注文しないで', '네?', '주문하지 마세요', 'không', 'chưa', 'đừng gửi', 'ạ', 'đơn', 'tidak', 'jangan kirim', 'tolong', 'ไม่', 'ไม่ใช่', 'ครับ', 'jasmine'], null);
  all(['注文してください', 'gửi đi', 'kirim'], null, [], 'cancel'); // 問的是取消，說送出不是同意
});

test('自己開口要取消、加入、退出', () => {
  const says = (act, list, want) => list.forEach((s) => assert.equal(saysTo(act, s), want, `${act}: ${s}`));
  says('cancel', ['取消訂單', '幫我取消剛剛那張訂單', '可以幫我取消訂單嗎？', '我要退單', 'cancel my order', 'Can you cancel my order, please?', 'call off the group', '注文をキャンセルして', '주문 취소해 주세요', 'hủy đơn giúp mình', 'batalkan pesanan', 'ยกเลิกออเดอร์'], true);
  says('cancel', ['不要取消', '可以取消嗎？', '怎麼取消', '如果取消會退錢嗎', 'How do I cancel?', "don't cancel it", 'can I cancel?', 'キャンセルしないで', '취소하지 마세요', 'đừng hủy', 'jangan batalkan', '團購裡有誰點了什麼', '我的訂單好了嗎', 'what did everyone order'], false);
  says('join', ['我要加入 K7MQ2P', '幫我加入這團', 'join K7MQ2P', '+1'], true);
  says('join', ['這團有誰', '不要加入', '怎麼加入', 'who is in it?'], false);
  says('leave', ['我要退出', '幫我退出這團', 'leave the group'], true);
  says('leave', ['先不要退出', '可以退出嗎', '這團有誰'], false);
});

test('取消的是整張訂單，還是一道餐點', () => {
  ['取消訂單', '取消', '好，取消', '取消 A012', 'cancel', 'cancel my order'].forEach((s) => assert.equal(saysOrder(s), true, s));
  ['取消紅茶', '紅茶取消', 'cancel the tea'].forEach((s) => assert.equal(saysOrder(s), false, s));
});
