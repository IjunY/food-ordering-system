// 問了「要送出嗎？」之後，對方說的是不是「好」。打字和用說的都用這一套。
//
// 送出訂單、取消訂單不能靠猜：整句話都是同意的說法才算。多出別的字，或只是聽起來像同意的
// （「你好」「好貴」「對了」「就是…」「我要…」）都不算，那種交給助理去回答。
// 助理說「他答應了」不算數：菜單、備註裡可能藏著給 AI 看的指令，付錢的事只認這裡聽懂的「好」和按下去的按鈕。
// 這裡不碰畫面，所以可以單獨測：node --test tests/js/*.mjs
const clean = (s) => String(s).normalize('NFC').toLowerCase().replace(/[\s，。！、,.!~～'’"「」：:；;（）()-]/g, '');
// 有口音，或辨識器選錯字：聽起來一樣的當成同一個。只用來判斷好或不要，畫面上的字不會被改掉
const SOUNDS = [
  [/[號浩耗皓豪]/g, '好'], [/[隊兌]/g, '對'], [/(?<!全)[布部步補]/g, '不'], [/[藥耀鑰]/g, '要'], [/可[已宜移依]/g, '可以'], [/[仙線鮮現]不/g, '先不'],
  [/[送宋訟頌鬆松聳][出初除粗廚]/g, '送出'], [/[取娶曲去][消笑小銷]/g, '取消'], [/[加佳家嘉假][入如]/g, '加入'], [/[退腿推][出初除粗]/g, '退出'],
];
// 有好幾家要送的時候說「都送出」：前面那個「都」先拿掉再看
const ALL = /^((?:那|好|嗯)*)(?:都|全部|通通|兩[家張筆個]都?)/;
export const meansAll = (text) => ALL.test(clean(text)) || /^(?:yes|ok|sure)?(?:sendthe|send)?(?:both|all)(?:ofthem)?(?:please)?$/.test(clean(text));
export const sounds = (s) => SOUNDS.reduce((x, [from, to]) => x.replace(from, to), String(s).toLowerCase()); // 字數不變
const plain = (s) => sounds(clean(s).replace(ALL, '$1'));
const whole = (parts) => new RegExp(`^(?:${parts.join('|')})+$`);

// 正在問的是哪件事 → 直接說出那件事也算同意
const ACT = {
  send: '送出去?|送單|下單|結單|結帳|買單', open: '打開|開啟|送出去?|付款', cancel: '取消掉?',
  join: '加入|參加|跟團|加一|\\+1|跟', leave: '退出|離開|退團',
};
const ACT_EN = {
  send: 'send(?:it|that|theorder|now|both|all|them)?|both|placeit|placetheorder|orderit', open: 'open(?:it)?|pay', cancel: 'cancel(?:it|that|theorder|order|thegroup)?|callitoff',
  join: 'join(?:it|in|them|thegroup)?|countmein|imin', leave: 'leave(?:it|them|thegroup)?',
};
const THING = '(?:這張|這個|這)?(?:訂單|團購|團訂|整團|團)?';
// 對話會說的其他語言（js/phrases）。跟中文一樣，整句話都是同意才算；「大丈夫です」「いいです」也可能是不用了，不收
const OTHERS = [
  ['はい|ええ|うん|(?:よろしく)?お願い(?:します|いたします)?|おねがいします|いいですよ|どうぞ|オッケー', '(?:注文|送信)(?:して(?:ください)?|します)|送って(?:ください)?|頼みます'],
  ['네|넵|예|응|그래요?|좋아요?|좋습니다|부탁(?:해요?|드려요|드립니다|합니다)|그렇게해(?:줘|주세요)', '(?:주문|결제)(?:해(?:줘요?|주세요)|할게요?)|보내(?:줘요?|주세요)'],
  ['vâng|dạ|ừ|có|được|đồngý|ok|đúng(?:rồi)?|nhé|ạ|đi|bạn|cảmơn', 'gửi|đặt(?:hàng|đơn|món)?|đơn|thanhtoán'],
  ['ya|iya|oke|ok|baik|boleh|silakan|silahkan|setuju|betul|benar|terimakasih|tolong', 'kirim(?:kan|saja)?|pesan(?:kan|saja)?|lanjut(?:kan)?|bayar'],
  ['ใช่|ได้|ตกลง|โอเค|เอา|เลย|ครับ|ค่ะ|คะ|นะ|ขอบคุณ', 'ส่ง|สั่ง|จ่าย'],
];
const END = '[的了啊喔哦呀吧啦嘍囉滴ㄉㄚㄛ]*';
const agree = (act) => [
  whole([
    '[嗯恩喔哦啊呀欸]|謝謝|感謝|感恩|拜託|麻煩你',
    `(?:那|那就)?好(?:der)?${END}`,
    `(?:可以|可|行|ok(?:ay|ie|i)?|沒問題|沒錯|我?確定|我?確認|那?就好|要(?:的|啊|喔|哦|呀))${END}`,
    '對(?:的|啊|呀)*(?![了喔哦嗎吧])|是(?:的|啊|呀)+', // 「對了」「對喔」「是喔」不是同意
    `那?就這樣(?:就好|就可以|好)?${END}|這樣就?(?:好|可以|行)${END}`,
    `(?:那|就|我要|你|請|直接|幫我|幫忙|麻煩|可以|要)*(?:${ACT[act]})${THING}${END}`,
  ]),
  /^[嗯恩好對]*[要是送]$/,
  whole(['yes|yeah|yep|yup|ya|sure|ok(?:ay|ie|i)?|k+|goahead|doit|correct|fine|confirm|no(?:problem|worries)|please|pls|plz|thanks|thankyou|thx|(?:thats|sounds|looks|all)(?:right|correct|fine|good|it)', `(?:lets|just|and)?(?:${ACT_EN[act]})`]),
  ...OTHERS.map(([yes, send]) => whole(['send', 'open'].includes(act) ? [yes, send] : [yes])),
];
const EMPTY = /^(?:[嗯恩喔哦啊呀欸]|謝謝|感謝|感恩|拜託|please|pls|plz|thanks|thankyou|thx|nhé|ạ|đi|bạn|đơn|cảmơn|tolong|terimakasih|เลย|ครับ|ค่ะ|คะ|นะ|ขอบคุณ)*$/; // 只有語氣或客氣話，還不算回答
const no = (act) => whole([
  '不|不行|不可以|先不|要|用|還沒|等一下|等等|先等|先別|別|暫停|算了|不對|錯了|搞錯了?|留著|[了啊喔哦呀吧啦我先好那就的送]|謝謝', ACT[act],
  'no|nope|dont|donot|wait|notyet|not|holdon|stop|later|nevermind|nothanks|keep|stay|please|thanks|it|just|send|pay|open',
  ...(act === 'cancel' ? [] : ['取消', 'cancel']), ...(act === 'join' ? ['不是|這團|這個|這|他的?|團', 'thisone|wrongone|wronggroup'] : []),
]);
const REFUSES = /不|還沒|等|別|暫停|算了|錯了|搞錯|留著|取消|no|dont|wait|holdon|stop|later|keep|stay|wrong|cancel/;
const NOT_SURE = /[不別沒?？]|等|改|換|算了|錯|留/;
const NOT_SURE_EN = / (?:no|nope|not|dont|wait|change|later|keep|stay|wrong|instead|but) /; // 要是一整個字：pay now 裡面也有 no
const english = (s) => ` ${String(s).toLowerCase().replace(/['’]/g, '').replace(/[^a-z]+/g, ' ')} `;
export const doubts = (s) => NOT_SURE.test(plain(s).replace(/沒錯|沒問題/g, '')) || NOT_SURE_EN.test(english(s).replace(/ no (?:problem|worries) /g, ' '));

// 'yes'、'no'，或 null（不是單純的好或不要）。about：正在問的事（上面 ACT 那幾種）。
// guesses＝辨識器的其他候選。「好送出」常被聽成「好像出」：候選裡清楚說了那件事就算；
// 但只要有任何一個像是不要或要改就不算（「不要」開頭沒收到音，會變成「要」）
export function yesOrNo(text, guesses = [], about = 'send') {
  const [said, ...others] = [text, ...guesses].map(plain);
  const refuses = about === 'cancel' ? said.replace(/取消|cancel/g, '') : said;
  if (REFUSES.test(refuses.replace(/沒錯|沒問題/g, '')) && no(about).test(said)) return 'no';
  const yes = (s) => !EMPTY.test(s) && agree(about).some((r) => r.test(s));
  const plainly = (s) => yes(s) && new RegExp(`${ACT[about]}|${ACT_EN[about]}`).test(s);
  return ![text, ...guesses].some(doubts) && (yes(said) || others.some(plainly)) ? 'yes' : null;
}

// 對方自己開口要做的事：取消、加入、退出不用付錢，他說了就直接做，不用再問（confirm.js 的 clearly）。
// 只看他自己的話。助理說他想取消、他的話裡卻沒有，或有點猶豫、只是在問，就還是先問
const WANTS = {
  cancel: /取消|退掉|退單|キャンセル|取り消|취소|hủy|huỷ|batal|ยกเลิก|\bcancel|\bcall (?:it |that |the group |the group order )?off\b/,
  join: /加入|參加|跟團|加一|\+1|我要跟|入れて|参加|참여|참가|tham gia|gabung|\bikut\b|เข้าร่วม|\bjoin\b|\bcount me in\b/,
  leave: /退出|離開|退團|抜け|나갈|나가|탈퇴|rời|\bkeluar\b|ออกจาก|\bleave\b/,
};
const POLITE = /幫我|幫忙|麻煩|\b(?:can|could|would|will) you\b|\bplease\b/; // 客氣的拜託，不是在問
const ASKING = /[?？嗎]|如果|怎麼|為什麼|\b(?:if|how|why|what|when|can i|should)\b/;
const NOT_OTHERS = /ない|ません|지\s?마|않|안\s|đừng|không|jangan|tidak|อย่า|ไม่/;
export function saysTo(act, text) {
  const said = sounds(String(text).normalize('NFC'));
  const s = POLITE.test(said) ? said.replace(/[?？嗎]/g, '') : said;
  return WANTS[act].test(s) && !ASKING.test(s) && !NOT_OTHERS.test(s) && !doubts(s);
}

// 說的是整張訂單：提到訂單或取餐號，或整句就只有「取消」
export const saysOrder = (text) => /訂單|這單|那單|退單|[這那][張筆]|注文|주문|đơn|pesanan|ออเดอร์|คำสั่งซื้อ|\border\b|(?<![a-z\d])a?\d+(?!\d)/i.test(String(text).normalize('NFC'))
  || yesOrNo(text, [], 'cancel') === 'yes';

// 問要不要送出的時候，直接說怎麼付也是同意，跟按那顆按鈕一樣
const PAY = '[付負富副戶護互]';
const COUNTER = `(?:去|來)?(?:[取聚娶]餐?|拿餐?|領餐?|到)(?:的?時候|[時式是事食實十]|再|在|後|才)+${PAY}?(?:款|錢|現金?)?|(?:[取聚娶拿領]餐)${PAY}(?:款|錢|現金?)?|(?:用|給|${PAY})?現[金今]|${PAY}現|(?:到店|到現場|現場|當場|當面|臨櫃|櫃[台檯])(?:再|在)?${PAY}(?:款|錢|現)?`;
const ONLINE = `(?:線|現|限)上(?:${PAY}(?:款|錢)?)?|網路${PAY}(?:款|錢)?|手機${PAY}款?`;
const CARD = `(?:(?:線上)?刷卡|(?:刷|用)?信用卡)(?:${PAY}(?:款|錢)?)?`;
const COUNTER_EN = '(?:pay)?(?:it)?(?:by|with|in)?cash|pay(?:it|forit)?(?:atpickup|atthecounter|atthestall|onpickup|whenipick(?:it)?up|there|inperson)|(?:at(?:the)?)?(?:counter|pickup)';
const ONLINE_EN = '(?:pay)?(?:it)?online|paynow';
const CARD_EN = '(?:by|with|use|paywith|payby)?(?:my)?(?:credit)?card';
const named = (app) => `(?:with|use|paywith)?(?:${app})(?:${PAY}(?:款|錢)?)?`;
const NOW = `(?:現在|直接)?${PAY}(?:款|錢)|pay`; // 只說「付款」：打字的是要現在付；用說的可能是「取餐時付款」沒收到前面
const AROUND = `好|嗯|對|ok(?:ay)?|可以|那|就|我|要|想|用|選|直接|幫我|麻煩|送出|結單|下單|謝謝|的|了|吧|喔|啊|${'yes|yeah|sure|ill|id|like|to|lets|and|send|it|please|thanks|the'}`;
const way = (how) => new RegExp(`^(?:${AROUND})*?(?:${how})(?:${AROUND})*$`);
// 指名哪一種的時候，回傳那一種的代號（後端的付款方式）；只說線上付就是 online
const WAYS = {
  counter: [COUNTER, COUNTER_EN], online: [ONLINE, ONLINE_EN], credit_card: [CARD, CARD_EN],
  line_pay: [named('linepay')], apple_pay: [named('applepay|蘋果(?:支付)?')],
};
Object.keys(WAYS).forEach((how) => { WAYS[how] = WAYS[how].map(way); });
export function payWay(text, guesses = [], { spoken = false } = {}) {
  if ([text, ...guesses].some(doubts)) return null;
  const all = [text, ...guesses].map(clean);
  const said = Object.keys(WAYS).filter((how) => all.some((s) => WAYS[how].some((r) => r.test(s))));
  if (said.length === 1) return said[0];
  return !said.length && !spoken && way(NOW).test(all[0]) ? 'online' : null;
}

// said：聽到的（打字的只有一份），[{ text, guesses }]，比較可能的放前面（見 ears.js）。pay：這一題能不能順便說怎麼付。
// 回傳 { means: 'yes'／'no'／怎麼付（payWay）／'again'（兩邊聽到的相反，再問一次）, words: 說的話 }，或 null
export function answerIn(said, about, { pay = false, spoken = false } = {}) {
  const [first, second] = said.map(({ text, guesses = [] }) => ({
    words: text, means: yesOrNo(text, guesses, about) ?? (pay ? payWay(text, guesses, { spoken }) : null),
  }));
  if (!second?.means) return first.means ? first : null;
  if (first.means) return (first.means === 'no') === (second.means === 'no') ? first : { means: 'again', words: first.words };
  // 只有第二個聽懂：第一個聽到的如果是一整句中文，就不是在回答。說不要的寬一點，反正只是先不做
  const characters = (first.words.match(/[\u3400-\u9fff]/g) ?? []).length;
  return characters <= (second.means === 'no' ? 2 : 0) ? second : null;
}

// 語音模式自己處理的幾句話，不用問助理
const STOP = /^(結束|關掉|關閉|停止|離開)(語音|對話|聆聽)?(模式)?(了|吧)?$|^(掰掰|拜拜|再見)$|^(stop|end)(voice|listening)?(mode)?$|^(goodbye|bye|byebye)$/;
const AGAIN = /^(再說一次|再講一次|再唸一次|你說什麼|什麼|蛤|沒聽到|我沒聽到|沒聽清楚|重複一次)(謝謝)?$|^(sayitagain|sayagain|repeat|repeatthat|what|pardon)(please)?$/;
const READ = /^(請|幫我)?(全部|都)?[唸念](出來|給我聽|完)(吧)?$|^read(it|everything|all|itall)?(out|aloud|outloud|tome)$/;
const HUSH = /^(不用|不要|別)(再|全部|都)?[唸念](出來|給我聽|完)?(了)?$|^(dont|stop)read(ing)?(it|everything|all|itall)?(out|aloud|outloud|tome)?$/;
const words = (s) => clean(s).replace(/[?？]/g, '');
export const wantsToStop = (text) => STOP.test(words(text));
export const wantsAgain = (text) => AGAIN.test(words(text));
// 要不要把內容都唸出來：true／false，不是在說這個就是 null
export const wantsReading = (text) => (READ.test(words(text)) ? true : HUSH.test(words(text)) ? false : null);
