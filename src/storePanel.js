// The Pro and store sheet: Pro, coin bundles and cosmetic packs. Every purchase
// goes through a parent gate first, then the payment, then the grant.

import { state, fa, addCoins } from './state.js';
import { sheet, el, icon, PALETTE, toast } from './ui.js';
import { itemById } from './items.js';
import {
  PRODUCTS, COIN_PRODUCTS, PACK_PRODUCTS
} from './products.js';
import {
  purchase, grantProduct, hasProduct, hasGrantedEntry, ackRecoveredEntries,
  paymentMode, priceText, storeName,
  adsEnabled, rewardedAdAvailable, showRewardedAd
} from './payments.js';
import { sfx } from './audio.js';
import { haptic } from './haptics.js';

const toLatin = (text) => String(text)
  .replace(/[۰-۹]/g, (d) => d.charCodeAt(0) - 1776)
  .replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 1632)
  .replace(/[^0-9]/g, '');

/// A sum a young child cannot do by guessing: (a × b) + c.
function makeQuestion() {
  const a = 6 + Math.floor(Math.random() * 4);
  const b = 6 + Math.floor(Math.random() * 4);
  const c = 11 + Math.floor(Math.random() * 9);
  return { text: `${fa(a)} × ${fa(b)} + ${fa(c)} = ؟`, answer: a * b + c };
}

/// `onClose` runs when the sheet closes, so the room can show new coins.
export function openStore({ onClose } = {}) {
  const tray = sheet({ title: 'نسخه پرو و فروشگاه', onClose });
  tray.body.classList.add('rk-club-body');
  let busy = false;

  const render = () => {
    tray.body.replaceChildren(
      proCard(),
      section('بستهٔ سکه', COIN_PRODUCTS),
      ...(adsEnabled() ? [rewardedAdCard()] : []),
      section('بستهٔ ظاهری', PACK_PRODUCTS),
      el('p', 'rk-friend-hint rk-store-mode', paymentMode() === 'android'
        ? 'پرداخت از فروشگاه برنامه انجام می‌شود.'
        : 'خرید واقعی پس از اتصال درگاه پرداخت فعال می‌شود.')
    );
  };

  const proCard = () => {
    const product = PRODUCTS.pro;
    const card = el('div', 'rk-friend-card column rk-pro-card');
    const head = el('div', 'rk-club-top');
    const crown = el('span', 'rk-pro-crown');
    crown.appendChild(icon('crown', '#ffffff', 30));
    const text = el('div', 'rk-friend-info');
    text.append(el('b', 'rk-friend-name', product.name), el('span', 'rk-friend-hint', product.note));
    head.append(crown, text);
    card.appendChild(head);
    card.appendChild(hasProduct('pro')
      ? el('span', 'rk-friend-badge', 'فعال است')
      : buyButton('pro'));
    return card;
  };

  const section = (title, ids) => {
    const box = el('div', 'rk-friend-list');
    box.appendChild(el('b', 'rk-friend-name', title));
    for (const id of ids) box.appendChild(productRow(id));
    return box;
  };

  const rewardedAdCard = () => {
    const card = el('div', 'rk-friend-card column rk-rewarded-ad-card');
    card.append(
      el('b', 'rk-friend-name', 'جایزهٔ تماشای تبلیغ'),
      el('span', 'rk-friend-hint', rewardedAdAvailable()
        ? 'تبلیغ ۱۰ ثانیه‌ای را کامل ببین و ۵ سکه بگیر.'
        : 'هنوز شبکهٔ تبلیغاتی به بازی وصل نشده است؛ وقتی وصل شود، تبلیغ جایزه‌دار همین‌جا می‌آید.')
    );
    const button = el('button', 'rk-secondary rk-rewarded-ad-button', rewardedAdAvailable()
      ? 'تماشای تبلیغ و دریافت ۵ سکه'
      : 'تبلیغ جایزه‌دار فعلاً فعال نیست');
    button.type = 'button';
    button.disabled = !rewardedAdAvailable();
    button.addEventListener('click', async () => {
      if (busy || !rewardedAdAvailable()) return;
      busy = true;
      tray.root.classList.add('paying');
      const status = await showRewardedAd();
      busy = false;
      tray.root.classList.remove('paying');
      if (!tray.root.isConnected) return;
      if (status === 'rewarded') {
        addCoins(5);
        sfx('coin');
        haptic('impact');
        toast('۵ سکه گرفتی!');
      } else if (status === 'closed') {
        toast('برای گرفتن جایزه باید تبلیغ تا آخر دیده شود');
      } else {
        toast('تبلیغ فعلا در دسترس نیست');
      }
      render();
    });
    card.appendChild(button);
    return card;
  };

  const productRow = (id) => {
    const product = PRODUCTS[id];
    const row = el('div', 'rk-friend-row');
    const info = el('div', 'rk-friend-info');
    info.appendChild(el('b', 'rk-friend-name', product.name));
    if (product.kind === 'pack') {
      info.appendChild(el('span', 'rk-friend-hint',
        product.items.map((itemId) => itemById(itemId).name).join('، ')));
    } else {
      info.appendChild(el('span', 'rk-friend-hint', product.note));
    }
    row.appendChild(info);
    row.appendChild(product.kind !== 'coins' && hasProduct(id)
      ? el('span', 'rk-friend-badge', 'مال توئه')
      : buyButton(id));
    return row;
  };

  const buyButton = (id) => {
    const button = el('button', 'rk-primary rk-buy-product', priceText(PRODUCTS[id]));
    button.type = 'button';
    button.disabled = paymentMode() !== 'android';
    button.title = button.disabled ? 'درگاه پرداخت هنوز وصل نشده است' : '';
    button.addEventListener('click', () => askParent(id));
    return button;
  };

  // ------------------------------------------------------------ parent gate
  const askParent = (id) => {
    if (busy) return;
    let question = makeQuestion();

    const overlay = el('div', 'rk-gate');
    const card = el('div', 'rk-celebrate-card rk-gate-card');
    const title = el('h2', 'rk-celebrate-title', 'فقط برای پدر و مادر');
    const hint = el('p', 'rk-friend-hint', `برای خرید «${PRODUCTS[id].name}» این مسئله را حل کنید:`);
    const ask = el('b', 'rk-gate-question', question.text);
    const input = el('input', 'rk-friend-input');
    input.type = 'text';
    input.inputMode = 'numeric';
    input.autocomplete = 'off';
    input.placeholder = 'پاسخ';
    input.setAttribute('aria-label', 'پاسخ مسئله');
    const actions = el('div', 'rk-team-actions');
    const ok = el('button', 'rk-primary', 'تأیید');
    ok.type = 'button';
    const cancel = el('button', 'rk-secondary', 'انصراف');
    cancel.type = 'button';
    actions.append(ok, cancel);
    card.append(title, hint, ask, input, actions);
    overlay.appendChild(card);
    tray.root.appendChild(overlay);
    input.focus();

    const check = () => {
      if (Number(toLatin(input.value)) === question.answer && toLatin(input.value) !== '') {
        overlay.remove();
        pay(id);
      } else {
        toast('پاسخ درست نبود؛ دوباره امتحان کنید');
        question = makeQuestion();
        ask.textContent = question.text;
        input.value = '';
        input.focus();
      }
    };
    ok.addEventListener('click', check);
    input.addEventListener('keydown', (event) => {
      if (event.code === 'Enter') check();
    });
    cancel.addEventListener('click', () => overlay.remove());
  };

  // ---------------------------------------------------------------- payment
  const pay = async (id) => {
    busy = true;
    tray.root.classList.add('paying');
    let status;
    let entryId = null;
    try {
      ({ status, entryId } = await purchase(id));
    } catch (error) {
      status = 'error';
    } finally {
      busy = false;
      tray.root.classList.remove('paying');
    }
    // Grant (and ack) BEFORE the connected check: the native side
    // already consumed a coin purchase and persisted its entry
    // before answering 'ok', so if this sheet closed while the
    // payment sheet was up, returning first would leave the paid
    // coins ungranted until the next launch's restore. Granting
    // records the entry id in the same save; the ack then drains
    // the entry native-side. If the process dies anywhere before
    // the ack, the entry is redelivered next launch — granted then,
    // or deduped on the recorded id if this grant already saved.
    const granted = status === 'ok' ? grantProduct(id, entryId) : false;
    if (status === 'ok' && entryId && hasGrantedEntry(entryId)) {
      ackRecoveredEntries([entryId]);
    }
    if (!tray.root.isConnected) return;
    if (status === 'ok') {
      if (granted) {
        sfx('win');
        haptic('impact');
        toast(PRODUCTS[id].kind === 'coins' ? `${fa(PRODUCTS[id].coins)} سکه گرفتی!` : `${PRODUCTS[id].name} مال توئه!`);
      }
    } else if (status === 'cancel') {
      toast('خرید لغو شد');
    } else if (status === 'unavailable') {
      toast(`${storeName()} روی گوشی نصب نیست؛ اول ${storeName()} رو نصب کن، بعد دوباره امتحان کن`);
    } else if (status === 'unavailable-service') {
      toast(`${storeName()} نصب است ولی سرویس پرداختش جواب نمی‌دهد؛ ${storeName()} رو باز و به‌روز کن، اینترنت رو چک کن و دوباره امتحان کن`);
    } else {
      toast(`پرداخت انجام نشد؛ اینترنت و برنامهٔ ${storeName()} رو چک کن و دوباره امتحان کن`);
    }
    render();
  };

  const onBillingReady = () => { if (tray.root.isConnected) render(); };
  window.addEventListener('rakhtkan-billing-ready', onBillingReady);
  render();
}
