// The store Billing bridge: the web game's side of the native plugin.
//
// The Android app injects the Capacitor plugin `RakhtkanBilling` (see
// android/RakhtkanBillingPlugin.java for Myket and
// android/RakhtkanBazaarBillingPlugin.java for Cafe Bazaar; both
// register under that one name). When it answers, this file puts the
// object the payment seam expects on the page — `window.RakhtkanBilling`
// with `purchase(productId)` — and restores purchases the store already
// knows about. On the plain web build there is no Capacitor object, so
// nothing is installed and paymentMode() stays 'unavailable'.
//
// Flow:
//   - purchase(id): the native plugin opens the store payment sheet and
//     resolves { status: 'ok' | 'cancel' | 'error' | 'unavailable' |
//     'unavailable-service', entryId? } ('unavailable' = store app
//     missing, 'unavailable-service' = installed but its billing
//     service is broken; the store sheet words each one honestly).
//     Only 'ok' means the store took the money (and, for coins,
//     already consumed the purchase), so only 'ok' is handed to
//     window.rakhtkanBillingResult as 'ok'. Anything else — a cancel,
//     a failure, a rejected call — becomes 'cancel' or 'error', and
//     the game grants nothing. A coin 'ok' also carries the entryId
//     of the consumed-purchase entry native persisted BEFORE
//     resolving; the store sheet grants with that id (recorded in the
//     same save) and acks it, and only that ack drains the entry.
//   - restore(): once at startup, asks the store what is already
//     owned. Non-consumables (pro, packs) are granted if not already
//     owned. Recovered coin entries ({ id, productId } from Bazaar)
//     are granted with their id recorded in the same save, then acked
//     so native drains them; an entry whose ack was lost to a process
//     death is redelivered here and deduped on the recorded id, then
//     acked again. Myket's recovered entries are bare SKU strings
//     with no id and no ack: granted as before. grantProduct() itself
//     refuses a one-time product that is already owned, so a second
//     restore can never double-grant those either.

import { grantProduct, hasGrantedEntry } from './payments.js';
import { PRODUCTS } from './products.js';

// How long to wait for the native bridge to appear after the page loads.
// The Capacitor runtime injects window.Capacitor as the page finishes
// loading, which can be after this module first runs.
const POLL_MS = 300;
const POLL_TRIES = 40;

function nativePlugin() {
  try {
    const cap = typeof window !== 'undefined' ? window.Capacitor : null;
    const plugins = cap && cap.Plugins;
    return plugins && plugins.RakhtkanBilling ? plugins.RakhtkanBilling : null;
  } catch (error) {
    return null;
  }
}

async function waitForPlugin() {
  for (let i = 0; i < POLL_TRIES; i++) {
    const plugin = nativePlugin();
    if (plugin) {
      try {
        const answer = await plugin.ping();
        if (answer && answer.ok) return { plugin, store: answer.store };
      } catch (error) {
        // The bridge exists in the page but the native side is not ready
        // yet (or this is not a Capacitor build): keep waiting a little.
      }
    }
    // unref() is Node-only; in a browser the timer is a plain number and
    // this is skipped. It keeps the polling loop from holding a test
    // process open after the tests finish.
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, POLL_MS);
      if (typeof timer.unref === 'function') timer.unref();
    });
  }
  return null;
}

function installBridge(plugin, store) {
  window.RakhtkanBilling = {
    store: store === 'bazaar' ? 'bazaar' : 'myket',
    purchase(productId) {
      Promise.resolve()
        .then(() => plugin.purchase({ productId }))
        .then((answer) => {
          const status = answer && (answer.status === 'ok' || answer.status === 'cancel'
            || answer.status === 'unavailable' || answer.status === 'unavailable-service')
            ? answer.status
            : 'error';
          // The entry id only ever rides a coin 'ok'; on any other
          // status it is dropped here so the entry stays un-acked
          // and the next restore delivers it.
          const entryId = status === 'ok' && answer
            && typeof answer.entryId === 'string' && answer.entryId
            ? answer.entryId
            : null;
          if (typeof window.rakhtkanBillingResult === 'function') {
            window.rakhtkanBillingResult(productId, status, entryId);
          }
        })
        .catch(() => {
          if (typeof window.rakhtkanBillingResult === 'function') {
            window.rakhtkanBillingResult(productId, 'error', null);
          }
        });
    },
    // Drains granted recovered entries native-side. Optional in the
    // plugin (Myket has no entry ids); a missing or failing ack just
    // means redelivery + JS dedup next launch.
    ackRecovered(ids) {
      if (typeof plugin.ackRecovered !== 'function') return Promise.resolve();
      return Promise.resolve()
        .then(() => plugin.ackRecovered({ ids }))
        .catch(() => {});
    },
  };
  try { window.dispatchEvent(new CustomEvent('rakhtkan-billing-ready')); } catch (e) { /* Node tests */ }
  restoreOwned(plugin);
}

async function restoreOwned(plugin) {
  let answer;
  try {
    answer = await plugin.restore();
  } catch (error) {
    return;
  }
  if (!answer) return;
  for (const sku of answer.owned || []) {
    if (PRODUCTS[sku]) grantProduct(sku);
  }
  const ackIds = [];
  for (const entry of answer.recovered || []) {
    // Bazaar entries carry their unique id; Myket's are bare SKUs.
    const sku = typeof entry === 'string' ? entry : entry && entry.productId;
    const entryId = entry && typeof entry === 'object'
      && typeof entry.id === 'string' && entry.id ? entry.id : null;
    if (!PRODUCTS[sku]) continue;
    // Grant first (the id lands in the same save), ack after: dying
    // before the grant redelivers the entry next launch, dying after
    // the grant+save but before the ack redelivers it as a deduped
    // no-op. Either way it is acked only once its grant is recorded.
    grantProduct(sku, entryId);
    if (entryId && hasGrantedEntry(entryId)) ackIds.push(entryId);
  }
  if (ackIds.length && typeof plugin.ackRecovered === 'function') {
    try {
      await plugin.ackRecovered({ ids: ackIds });
    } catch (error) {
      // Lost ack: the entries stay persisted native-side and are
      // redelivered (deduped) next launch.
    }
  }
}

waitForPlugin()
  .then((found) => {
    if (found) installBridge(found.plugin, found.store);
  })
  .catch(() => {});
