// The Myket Billing bridge: the web game's side of the native plugin.
//
// The Android app injects the Capacitor plugin `RakhtkanBilling` (see
// android/RakhtkanBillingPlugin.java). When it answers, this file puts the
// object the payment seam expects on the page — `window.RakhtkanBilling`
// with `purchase(productId)` — and restores purchases Myket already knows
// about. On the plain web build there is no Capacitor object, so nothing
// is installed and paymentMode() stays 'unavailable'.
//
// Flow:
//   - purchase(id): the native plugin opens the Myket payment sheet and
//     resolves { status: 'ok' | 'cancel' | 'error' | 'unavailable' |
//     'unavailable-service' } ('unavailable' = store app missing,
//     'unavailable-service' = installed but its billing service is
//     broken; the store sheet words each one honestly).
//     Only 'ok' means
//     Myket took the money (and, for coins, already consumed the purchase),
//     so only 'ok' is handed to window.rakhtkanBillingResult as 'ok'.
//     Anything else — a cancel, a failure, a rejected call — becomes
//     'cancel' or 'error', and the game grants nothing.
//   - restore(): once at startup, asks Myket what is already owned.
//     Non-consumables (pro, packs) are granted if not already owned;
//     consumables found unpaid-for-but-unconsumed are granted once, after
//     the plugin consumed them. grantProduct() itself refuses a one-time
//     product that is already owned, so a second restore can never
//     double-grant.

import { grantProduct } from './payments.js';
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
          if (typeof window.rakhtkanBillingResult === 'function') {
            window.rakhtkanBillingResult(productId, status);
          }
        })
        .catch(() => {
          if (typeof window.rakhtkanBillingResult === 'function') {
            window.rakhtkanBillingResult(productId, 'error');
          }
        });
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
  const granted = [...(answer.owned || []), ...(answer.recovered || [])];
  for (const sku of granted) {
    if (PRODUCTS[sku]) grantProduct(sku);
  }
}

waitForPlugin()
  .then((found) => {
    if (found) installBridge(found.plugin, found.store);
  })
  .catch(() => {});
