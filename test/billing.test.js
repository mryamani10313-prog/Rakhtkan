// Tests for the Myket Billing seam: src/payments.js + src/billingBridge.js
// driven by a mocked native plugin. No real money, no network, no Android.
//
// The fake plugin mimics the native contract in
// android/RakhtkanBillingPlugin.java:
//   ping() -> { ok: true }
//   purchase({ productId }) -> { status: 'ok' | 'cancel' | 'error' }
//   restore() -> { owned: [...], recovered: [...] }
//
// Run with: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';

function makeStorage() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
  };
}

function fakePlugin({ purchaseStatus = 'ok', restoreResult = { owned: [], recovered: [] } } = {}) {
  return {
    ping: async () => ({ ok: true }),
    purchase: async ({ productId }) => ({ status: purchaseStatus }),
    restore: async () => restoreResult,
    lastPurchased: null,
  };
}

// Installs the fake native plugin on window, imports a fresh copy of the
// bridge, and waits one tick for it to install window.RakhtkanBilling.
async function loadBridge(tag, plugin) {
  globalThis.window.Capacitor = { Plugins: { RakhtkanBilling: plugin } };
  await import(`../src/billingBridge.js?case=${tag}`);
  await new Promise((resolve) => setTimeout(resolve, 10));
  return globalThis.window.RakhtkanBilling;
}

function resetState(state) {
  state.coins = 0;
  state.pro = false;
  state.purchases = [];
  state.owned = [];
  state.equipped = { hair: null, glasses: null, kit: null, shoes: null, ball: null };
}

test('no native plugin: no bridge is installed and payment stays unavailable', async () => {
  globalThis.localStorage = makeStorage();
  globalThis.window = {};
  const payments = await import('../src/payments.js');
  assert.equal(payments.paymentMode(), 'unavailable');
  await import('../src/billingBridge.js?case=web');
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(globalThis.window.RakhtkanBilling, undefined);
  assert.equal(payments.paymentMode(), 'unavailable');
});

test('ok purchase grants coins; cancel and error grant nothing', async () => {
  globalThis.localStorage = makeStorage();
  globalThis.window = {};
  const { state } = await import('../src/state.js');
  const payments = await import('../src/payments.js');
  const { purchase, grantProduct } = payments;

  // --- ok: 500 coins land.
  resetState(state);
  await loadBridge('ok', fakePlugin({ purchaseStatus: 'ok' }));
  assert.equal(payments.paymentMode(), 'android');
  const buy = async (id) => {
    const { status } = await purchase(id);
    if (status === 'ok') grantProduct(id);
    return status;
  };
  assert.equal(await buy('coins-500'), 'ok');
  assert.equal(state.coins, 500);

  // --- cancel: the player changed their mind in the sheet.
  resetState(state);
  await loadBridge('cancel', fakePlugin({ purchaseStatus: 'cancel' }));
  assert.equal(await buy('coins-500'), 'cancel');
  assert.equal(state.coins, 0);
  assert.deepEqual(state.purchases, []);

  // --- error: the payment failed.
  resetState(state);
  await loadBridge('error', fakePlugin({ purchaseStatus: 'error' }));
  assert.equal(await buy('coins-1500'), 'error');
  assert.equal(state.coins, 0);
  assert.deepEqual(state.purchases, []);

  // --- the native call itself throws (bridge gone mid-purchase).
  resetState(state);
  const throwing = fakePlugin();
  throwing.purchase = async () => { throw new Error('bridge gone'); };
  await loadBridge('throw', throwing);
  assert.equal(await buy('coins-500'), 'error');
  assert.equal(state.coins, 0);
});

test('unknown product never reaches the native plugin', async () => {
  globalThis.localStorage = makeStorage();
  globalThis.window = {};
  const { state } = await import('../src/state.js');
  const payments = await import('../src/payments.js');
  resetState(state);
  const plugin = fakePlugin();
  let called = false;
  plugin.purchase = async () => { called = true; return { status: 'ok' }; };
  await loadBridge('unknown', plugin);
  assert.equal((await payments.purchase('not-a-product')).status, 'error');
  assert.equal(called, false);
  assert.equal(state.coins, 0);
});

test('restore grants owned pro once and recovers stranded coins', async () => {
  globalThis.localStorage = makeStorage();
  globalThis.window = {};
  const { state } = await import('../src/state.js');
  await import('../src/payments.js');
  resetState(state);

  // First launch after a real purchase: pro is owned, and a coin purchase
  // that was paid for but never consumed comes back as recovered.
  await loadBridge('restore1', fakePlugin({
    restoreResult: { owned: ['pro'], recovered: ['coins-1500'] },
  }));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(state.pro, true);
  assert.deepEqual(state.purchases, ['pro']);
  assert.equal(state.coins, 1500);

  // A second restore reporting the same ownership must not double-grant:
  // pro is already owned, and the recovered token is gone in real life
  // (consumed), so here it is reported as owned only.
  await loadBridge('restore2', fakePlugin({
    restoreResult: { owned: ['pro'], recovered: [] },
  }));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(state.pro, true);
  assert.deepEqual(state.purchases, ['pro']);
  assert.equal(state.coins, 1500);
});

test('restore ignores SKUs the game does not sell', async () => {
  globalThis.localStorage = makeStorage();
  globalThis.window = {};
  const { state } = await import('../src/state.js');
  await import('../src/payments.js');
  resetState(state);
  await loadBridge('restore-junk', fakePlugin({
    restoreResult: { owned: ['something-else', 'pack-party'], recovered: ['nope'] },
  }));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(state.pro, false);
  assert.deepEqual(state.purchases, ['pack-party']);
  assert.equal(state.coins, 0);
});

test('store name follows the build: bazaar ping names Cafe Bazaar, not Myket', async () => {
  globalThis.localStorage = makeStorage();
  globalThis.window = {};
  const payments = await import('../src/payments.js');
  const bazaar = fakePlugin();
  bazaar.ping = async () => ({ ok: true, store: 'bazaar' });
  const bridge = await loadBridge('bazaar-store', bazaar);
  assert.equal(bridge.store, 'bazaar');
  assert.equal(payments.storeName(), 'کافه‌بازار');

  const myket = fakePlugin();
  myket.ping = async () => ({ ok: true, store: 'myket' });
  await loadBridge('myket-store', myket);
  assert.equal(payments.storeName(), 'مایکت');
});
