// AI 點餐：先把位子留好。聊天機器人的程式還沒進 repo，所以這一頁老實說「還沒接上」。
// 接上時：對話放在 .msgs 裡（自己說的加 .me），輸入框放在 page() 的 bottom、分頁列的上面
import { t } from '../i18n.js';
import { esc } from '../components.js';
import * as U from '../parts.js';
import { petName, warmPet } from '../pet.js';

export async function chatPage() {
  await warmPet();
  return U.page(`${U.scene('chat', { label: t('chat.scene', { name: petName() }), inner: U.head(t('nav.chat')) })}
    <div class="msgs"><div class="msg"><p>${esc(t('chat.soon'))}</p></div><div class="msg"><p>${esc(t('chat.not_yet'))}</p></div>
      <a class="btn" href="#home">${esc(t('cart.browse'))}</a></div>`, { look: 'talk', bottom: U.cartBar() + U.tabs('chat') });
}
