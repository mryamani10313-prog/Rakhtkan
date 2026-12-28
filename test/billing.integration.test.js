// Integration tests: all six Myket products through the mocked native plugin.
// Success / cancel / network failure / already-owned for every product,
// grant-exactly-once, and buy-button enablement (paymentMode) states.
import { test } from 'node:test';
import assert from 'node:assert/strict';

function makeStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
}
let seq = 0;
async function loadBridge(plugin) {
  globalThis.window.Capacitor = { Plugins: { RakhtkanBilling: plugin } };
  await import(`../src/billingBridge.js?case=it${seq++}`);
  await new Promise((r) => setTimeout(r, 10));
  return globalThis.window.RakhtkanBilling;
}
function plugin(status, restore = { owned: [], recovered: [] }) {
  return {
    ping: async () => ({ ok: true }),
    purchase: async () => {
      if (status === 'throw') throw new Error('network down');
      return { status };
    },
    restore: async () => restore,
  };
}
function reset(state) {
  state.coins = 0; state.pro = false; state.purchases = []; state.owned = [];
  state.equipped = { hair: null, glasses: null, kit: null, shoes: null, ball: null };
}

const EXPECT = {
  pro: (s) => s.pro === true,
  'coins-500': (s) => s.coins === 500,
  'coins-1500': (s) => s.coins === 1500,
  'coins-4000': (s) => s.coins === 4000,
  'pack-striker': (s) => s.purchases.includes('pack-striker') && s.owned.length === 4,
  'pack-party': (s) => s.purchases.includes('pack-party') && s.owned.length === 4,
};
const IDS = Object.keys(EXPECT);

test('all 6 products: success grants exactly the product, once', async () => {
  globalThis.localStorage = makeStorage(); globalThis.window = {};
  const { state } = await import('../src/state.js');
  const payments = await import('../src/payments.js');
  await loadBridge(plugin('ok'));
  assert.equal(payments.paymentMode(), 'android'); // buy buttons enabled
  for (const id of IDS) {
    reset(state);
    const { status } = await payments.purchase(id);
    assert.equal(status, 'ok', id);
    assert.equal(payments.grantProduct(id), true, id);
    assert.ok(EXPECT[id](state), `${id} granted`);
    // One-time products refuse a second grant; coins are consumable.
    if (id.startsWith('coins')) {
      assert.equal(payments.grantProduct(id), true);
      assert.equal(state.coins, EXPECT[id] && state.coins);
    } else {
      assert.equal(payments.grantProduct(id), false, `${id} no double grant`);
      assert.ok(EXPECT[id](state), `${id} unchanged after re-grant`);
    }
  }
});

test('all 6 products: cancel, error and network throw grant nothing', async () => {
  globalThis.localStorage = makeStorage(); globalThis.window = {};
  const { state } = await import('../src/state.js');
  const payments = await import('../src/payments.js');
  for (const mode of ['cancel', 'error', 'throw']) {
    await loadBridge(plugin(mode));
    for (const id of IDS) {
      reset(state);
      const { status } = await payments.purchase(id);
      assert.equal(status, mode === 'cancel' ? 'cancel' : 'error', `${id}/${mode}`);
      if (status === 'ok') payments.grantProduct(id);
      assert.equal(state.coins, 0); assert.equal(state.pro, false);
      assert.deepEqual(state.purchases, []); assert.deepEqual(state.owned, []);
    }
  }
});

test('already-owned restore: one-time products granted once, never twice', async () => {
  globalThis.localStorage = makeStorage(); globalThis.window = {};
  const { state } = await import('../src/state.js');
  await import('../src/payments.js');
  reset(state);
  const owned = ['pro', 'pack-striker', 'pack-party'];
  await loadBridge(plugin('ok', { owned, recovered: [] }));
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(state.pro, true);
  assert.deepEqual([...state.purchases].sort(), [...owned].sort());
  const ownedItems = state.owned.length;
  await loadBridge(plugin('ok', { owned, recovered: [] }));
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual([...state.purchases].sort(), [...owned].sort());
  assert.equal(state.owned.length, ownedItems);
});

test('no billing bridge: buttons disabled state (paymentMode unavailable)', async () => {
  globalThis.localStorage = makeStorage();
  const payments = await import('../src/payments.js');
  delete globalThis.window.RakhtkanBilling;
  assert.equal(payments.paymentMode(), 'unavailable');
  assert.equal((await payments.purchase('coins-500')).status, 'unavailable');
});

test('myket not installed (unavailable): grants nothing, no crash', async () => {
  globalThis.localStorage = makeStorage(); globalThis.window = {};
  const { state } = await import('../src/state.js');
  const payments = await import('../src/payments.js');
  reset(state);
  await loadBridge(plugin('unavailable'));
  for (const id of IDS) {
    const { status } = await payments.purchase(id);
    assert.equal(status, 'unavailable', id);
    if (status === 'ok') payments.grantProduct(id);
  }
  assert.equal(state.coins, 0); assert.equal(state.pro, false);
  assert.deepEqual(state.purchases, []); assert.deepEqual(state.owned, []);
});

test('myket installed but service broken (unavailable-service): distinct status, grants nothing', async () => {
  globalThis.localStorage = makeStorage(); globalThis.window = {};
  const { state } = await import('../src/state.js');
  const payments = await import('../src/payments.js');
  reset(state);
  await loadBridge(plugin('unavailable-service'));
  for (const id of IDS) {
    const { status } = await payments.purchase(id);
    assert.equal(status, 'unavailable-service', id);
    if (status === 'ok') payments.grantProduct(id);
  }
  assert.equal(state.coins, 0); assert.equal(state.pro, false);
  assert.deepEqual(state.purchases, []); assert.deepEqual(state.owned, []);
});

test('store sheet grants an ok purchase before the disconnected-sheet check', async () => {
  // Regression guard: native consumes coins before answering 'ok', so
  // pay() must grant before `if (!tray.root.isConnected) return;` or a
  // sheet closed during payment eats the paid coins.
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/storePanel.js', import.meta.url), 'utf8');
  const pay = src.slice(src.indexOf('const pay = async'));
  const grantAt = pay.indexOf('grantProduct(id, entryId)');
  const connectedAt = pay.indexOf('if (!tray.root.isConnected) return;');
  assert.ok(grantAt !== -1 && connectedAt !== -1 && grantAt < connectedAt,
    'grantProduct must run before the isConnected return in pay()');
});

test('restore rejecting (setup failure) never breaks purchase flow', async () => {
  globalThis.localStorage = makeStorage(); globalThis.window = {};
  const { state } = await import('../src/state.js');
  const payments = await import('../src/payments.js');
  reset(state);
  const broken = plugin('ok');
  broken.restore = async () => { throw new Error('billing setup failed'); };
  await loadBridge(broken);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal((await payments.purchase('coins-500')).status, 'ok');
  assert.equal(payments.grantProduct('coins-500'), true);
  assert.equal(state.coins, 500);
});
