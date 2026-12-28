// Buying: the payment seam, and what each purchase gives.
//
// No store is connected in this build, so nothing here ever charges anyone and
// nothing is granted for free in its place. The Android app can put a real
// store on the page as `window.RakhtkanBilling`, which this file already speaks
// to:
//
//   RakhtkanBilling.purchase(productId)       // starts the store's payment
//   window.rakhtkanBillingResult(productId, status)
//                                             // the app calls back with
//                                             // 'ok', 'cancel' or 'error'
//
// Nothing is granted unless the result is 'ok'.

import { state, save, addCoins } from './state.js';
import { PRODUCTS, isOneTime } from './products.js';
import { recordPurchase } from './parentReport.js';

/// Pro removes every interstitial and rewarded ad from the game.
export function adsEnabled() {
  return !state.pro;
}

/// A real ad provider, when the Android app has put one on the page. The game's
/// own promo reels belong to the offline build and are not a rewarded ad.
function adBridge() {
  const native = typeof window !== 'undefined' ? window.RakhtkanAds : null;
  return native && typeof native.showRewardedAd === 'function' ? native : null;
}

export function rewardedAdAvailable() {
  return adsEnabled() && !!adBridge();
}

export async function showRewardedAd() {
  if (!adsEnabled()) return 'unavailable';
  const native = adBridge();
  if (!native) return 'unavailable';
  try {
    const result = await native.showRewardedAd();
    if (result === 'rewarded' || result?.rewarded === true || result?.status === 'rewarded') return 'rewarded';
    if (result === 'closed' || result?.status === 'closed') return 'closed';
    return 'error';
  } catch (error) {
    return 'error';
  }
}

function bridge() {
  const native = typeof window !== 'undefined' ? window.RakhtkanBilling : null;
  return native && typeof native.purchase === 'function' ? native : null;
}

/// Which store this build sells through, for player-facing messages:
/// the Bazaar plugin's ping answers store:'bazaar', Myket's 'myket'.
/// Unknown/web builds keep the Myket wording only as a last resort and
/// their buy buttons stay disabled anyway.
export function storeName() {
  const native = typeof window !== 'undefined' ? window.RakhtkanBilling : null;
  return native && native.store === 'bazaar' ? 'کافه‌بازار' : 'مایکت';
}

/// The game never reports a simulated purchase as a real payment.
export function paymentMode() {
  return bridge() ? 'android' : 'unavailable';
}

export function priceText(product) {
  return `${product.price.toLocaleString('fa-IR')} تومان`;
}

export function hasProduct(id) {
  if (id === 'pro') return state.pro;
  return state.purchases.includes(id);
}

/// Asks the payment service to charge for a product. Resolves 'ok',
/// 'cancel', 'unavailable' (store app missing), 'unavailable-service'
/// (store installed, billing service broken) or 'error'; never rejects.
export function purchase(id) {
  if (!PRODUCTS[id]) return Promise.resolve('error');
  const native = bridge();
  if (!native) return Promise.resolve('unavailable');

  return new Promise((resolve) => {
    let done = false;
    const finish = (status) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      delete window.rakhtkanBillingResult;
      resolve(status === 'ok' || status === 'cancel' || status === 'unavailable'
        || status === 'unavailable-service' ? status : 'error');
    };
    // The native side answers with its own timeout too; this is the last
    // line of defence so the store can never hang on a dead bridge.
    const timer = setTimeout(() => finish('error'), 320000);
    if (typeof timer.unref === 'function') timer.unref();
    window.rakhtkanBillingResult = (productId, status) => {
      if (productId === id) finish(status);
    };
    try {
      native.purchase(id);
    } catch (error) {
      finish('error');
    }
  });
}

/// Gives a paid product to the player. Returns false for an unknown product or
/// a one-time product already owned; nothing changes then.
export function grantProduct(id) {
  const product = PRODUCTS[id];
  if (!product) return false;
  if (isOneTime(id) && hasProduct(id)) return false;

  recordPurchase(id);
  if (product.kind === 'coins') {
    addCoins(product.coins);
    return true;
  }
  if (product.kind === 'pro') {
    state.pro = true;
  } else {
    for (const itemId of product.items) {
      if (!state.owned.includes(itemId)) state.owned.push(itemId);
    }
  }
  if (!state.purchases.includes(id)) state.purchases.push(id);
  save();
  return true;
}
