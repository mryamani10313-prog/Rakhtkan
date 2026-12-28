// Buying: the payment seam, and what each purchase gives.
//
// No store is connected in this build, so nothing here ever charges anyone and
// nothing is granted for free in its place. The Android app can put a real
// store on the page as `window.RakhtkanBilling`, which this file already speaks
// to:
//
//   RakhtkanBilling.purchase(productId)       // starts the store's payment
//   window.rakhtkanBillingResult(productId, status, entryId)
//                                             // the app calls back with
//                                             // 'ok', 'cancel' or 'error';
//                                             // a coin 'ok' also carries
//                                             // the id of the consumed-
//                                             // purchase entry native
//                                             // persisted before answering
//   RakhtkanBilling.ackRecovered(ids)         // drains granted entries
//
// Nothing is granted unless the result is 'ok'. A granted entry id is
// recorded in the same save as the grant and then acked; native drains
// the entry only on that ack, so dying between the native answer and
// the grant redelivers it next launch, and dying between grant+save
// and ack redelivers it as a deduped no-op. Neither window loses or
// doubles the paid coins.

import { state, save } from './state.js';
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

/// Asks the payment service to charge for a product. Resolves
/// { status, entryId }: status is 'ok', 'cancel', 'unavailable' (store
/// app missing), 'unavailable-service' (store installed, billing
/// service broken) or 'error'; entryId is the id of the consumed-coin
/// entry native persisted before answering a coin 'ok' (null
/// otherwise). Never rejects. On 'ok' the caller grants with
/// grantProduct(id, entryId) and then acks via ackRecoveredEntries —
/// until that ack native keeps the entry and redelivers it on the
/// next restore, so a death anywhere in between loses nothing.
export function purchase(id) {
  if (!PRODUCTS[id]) return Promise.resolve({ status: 'error', entryId: null });
  const native = bridge();
  if (!native) return Promise.resolve({ status: 'unavailable', entryId: null });

  return new Promise((resolve) => {
    let done = false;
    const finish = (status, entryId) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      delete window.rakhtkanBillingResult;
      const ok = status === 'ok' || status === 'cancel' || status === 'unavailable'
        || status === 'unavailable-service';
      resolve({
        status: ok ? status : 'error',
        // An entry id only ever rides a coin 'ok'; anything else
        // leaves the entry un-acked for the next restore.
        entryId: status === 'ok' && typeof entryId === 'string' && entryId ? entryId : null,
      });
    };
    // The native side answers with its own timeout too; this is the last
    // line of defence so the store can never hang on a dead bridge. A
    // native answer arriving after this timeout finds no callback and
    // its entry stays un-acked, so the next restore still delivers it.
    const timer = setTimeout(() => finish('error'), 320000);
    if (typeof timer.unref === 'function') timer.unref();
    window.rakhtkanBillingResult = (productId, status, entryId) => {
      if (productId === id) finish(status, entryId);
    };
    try {
      native.purchase(id);
    } catch (error) {
      finish('error');
    }
  });
}

/// True when this consumed-purchase entry's grant is already recorded
/// in the persisted save: redelivering it must grant nothing, only
/// ack again. The persisted save is checked, not just memory, so an
/// ack is never sent for a grant whose save write failed (full or
/// blocked storage): the entry then stays un-acked native-side and
/// is redelivered instead of being drained unrecorded.
export function hasGrantedEntry(entryId) {
  if (typeof entryId !== 'string' || entryId === ''
    || !state.grantedEntryIds.includes(entryId)) return false;
  try {
    const saved = JSON.parse(localStorage.getItem('rakhtkan-save-v2') || 'null');
    return !!saved && Array.isArray(saved.grantedEntryIds)
      && saved.grantedEntryIds.includes(entryId);
  } catch (error) {
    return false;
  }
}

/// Tells native these entries are granted and recorded, so it drains
/// them and never redelivers. Fire-and-forget: if the ack is lost
/// (process death, bridge gone) native redelivers and hasGrantedEntry
/// makes that a no-op that acks again. A bridge without ack support
/// (the Myket plugin, whose recovered entries carry no ids) is a
/// no-op here.
export function ackRecoveredEntries(ids) {
  const list = (Array.isArray(ids) ? ids : []).filter(
    (id) => typeof id === 'string' && id !== '');
  if (!list.length) return;
  const native = typeof window !== 'undefined' ? window.RakhtkanBilling : null;
  if (!native || typeof native.ackRecovered !== 'function') return;
  try {
    const answer = native.ackRecovered(list);
    if (answer && typeof answer.catch === 'function') answer.catch(() => {});
  } catch (error) {
    // Lost ack: redelivery + dedup covers it (see above).
  }
}

/// Gives a paid product to the player. Returns false for an unknown
/// product, a one-time product already owned, or an entry already
/// granted (deduped redelivery). When entryId is given it is recorded
/// in the SAME save as the grant itself — one write carrying both the
/// coins/product and the id — so there is no death window where the
/// grant is saved but the id is not (which would double-grant on
/// redelivery) or the id is saved but the grant is not (which would
/// lose the coins). The caller acks the id after this returns; until
/// then native keeps the entry for redelivery.
export function grantProduct(id, entryId = null) {
  const product = PRODUCTS[id];
  if (!product) return false;
  // Dedup on memory (this session may hold a grant whose save write
  // failed; granting again would double it). Acking, by contrast,
  // waits for the persisted save — see hasGrantedEntry.
  if (typeof entryId === 'string' && entryId !== ''
    && state.grantedEntryIds.includes(entryId)) return false;
  const recordEntry = typeof entryId === 'string' && entryId !== '';
  if (isOneTime(id) && hasProduct(id)) {
    // Already in the save, so the entry is fulfilled: record its id
    // (same save) so the caller's ack can drain it instead of native
    // redelivering it forever.
    if (recordEntry) {
      state.grantedEntryIds.push(entryId);
      save();
    }
    return false;
  }

  if (product.kind === 'coins') {
    state.coins = Math.max(0, state.coins + product.coins);
  } else if (product.kind === 'pro') {
    state.pro = true;
    if (!state.purchases.includes(id)) state.purchases.push(id);
  } else {
    for (const itemId of product.items) {
      if (!state.owned.includes(itemId)) state.owned.push(itemId);
    }
    if (!state.purchases.includes(id)) state.purchases.push(id);
  }
  if (recordEntry) state.grantedEntryIds.push(entryId);
  save();
  // After the save, so the parent report never claims a purchase the
  // save does not hold; dying in between only misses a report line,
  // and the dedup above stops a duplicate line on redelivery.
  recordPurchase(id);
  return true;
}
