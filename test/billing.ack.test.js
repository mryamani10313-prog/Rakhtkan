// Ack/dedup tests: the process-death window between the native
// resolve and the JS grant (and between grant+save and ack).
//
// The fake native mirrors android/RakhtkanBazaarBillingPlugin.java:
//   - a consumed coin purchase is persisted as a lateRecovered entry
//     { id, productId } BEFORE purchase resolves 'ok' with that id;
//   - restore delivers every un-acked entry and drains NOTHING;
//   - only ackRecovered(ids) drains, exactly the acked ids.
// "Process death" is simulated by discarding the in-memory JS state
// and rehydrating it from the persisted save (what load()/adopt does
// on relaunch), while the fake native's persisted entries survive —
// then a fresh bridge import runs restore like a new launch.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

function makeStorage() {
  const store = new Map();
  const snapshots = [];
  return {
    snapshots,
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); snapshots.push([k, String(v)]); },
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
}

let seq = 0;
async function launch(plugin) {
  globalThis.window.Capacitor = { Plugins: { RakhtkanBilling: plugin } };
  await import(`../src/billingBridge.js?case=ack${seq++}`);
  // Bridge install + its startup restore (grant + ack) settle.
  await new Promise((r) => setTimeout(r, 30));
  return globalThis.window.RakhtkanBilling;
}

function fakeBazaar() {
  let n = 0;
  const native = {
    entries: [], // persisted lateRecovered; survives "process death"
    ackLog: [],
    ackThrows: false,
    purchaseAnswer: null, // override: fn(productId) -> answer
    ping: async () => ({ ok: true, store: 'bazaar' }),
    purchase: async ({ productId }) => {
      if (native.purchaseAnswer) return native.purchaseAnswer(productId);
      if (productId.startsWith('coins')) {
        // Consumed and persisted BEFORE the 'ok' resolve, id included.
        const entry = { id: `entry-${++n}`, productId };
        native.entries.push(entry);
        return { status: 'ok', entryId: entry.id, entriesAtResolve: native.entries.length };
      }
      return { status: 'ok' };
    },
    restore: async () => ({
      owned: [],
      recovered: native.entries.map((e) => ({ id: e.id, productId: e.productId })),
    }),
    ackRecovered: async ({ ids }) => {
      if (native.ackThrows) throw new Error('ack lost');
      native.ackLog.push([...ids]);
      native.entries = native.entries.filter((e) => !ids.includes(e.id));
      return { ok: true, remaining: native.entries.length };
    },
    // A consume that landed after the purchase was already answered
    // 'error' (timeout / SDK crash guard): entry persisted, JS told
    // nothing grantable.
    strandEntry(productId) {
      const entry = { id: `entry-${++n}`, productId };
      native.entries.push(entry);
      return entry;
    },
  };
  return native;
}

async function setup() {
  globalThis.localStorage = makeStorage();
  globalThis.window = {};
  const { state, save } = await import('../src/state.js');
  const payments = await import('../src/payments.js');
  state.coins = 0; state.pro = false; state.purchases = []; state.owned = [];
  state.grantedEntryIds = [];
  state.equipped = { hair: null, glasses: null, kit: null, shoes: null, ball: null };
  save();
  // Process death + relaunch: in-memory state is rebuilt from the
  // persisted save only; anything not saved is gone.
  const dieAndRelaunch = () => {
    const saved = JSON.parse(globalThis.localStorage.getItem('rakhtkan-save-v2'));
    state.coins = saved.coins || 0;
    state.pro = saved.pro === true;
    state.purchases = saved.purchases || [];
    state.owned = saved.owned || [];
    state.grantedEntryIds = saved.grantedEntryIds || [];
  };
  return { state, payments, dieAndRelaunch };
}

// The store sheet's flow (src/storePanel.js pay()).
async function buyLikeStoreSheet(payments, id) {
  const { status, entryId } = await payments.purchase(id);
  const granted = status === 'ok' ? payments.grantProduct(id, entryId) : false;
  if (status === 'ok' && entryId && payments.hasGrantedEntry(entryId)) {
    payments.ackRecoveredEntries([entryId]);
  }
  await new Promise((r) => setTimeout(r, 10)); // ack settles
  return { status, entryId, granted };
}

test('normal purchase: entry persisted before resolve, grant+ack drains it', async () => {
  const { state, payments, dieAndRelaunch } = await setup();
  const native = fakeBazaar();
  await launch(native);
  const { status, entryId, granted } = await buyLikeStoreSheet(payments, 'coins-500');
  assert.equal(status, 'ok');
  assert.ok(entryId, 'coin ok carries the entry id');
  assert.equal(granted, true);
  assert.equal(state.coins, 500);
  assert.deepEqual(state.grantedEntryIds, [entryId]);
  assert.deepEqual(native.ackLog, [[entryId]]);
  assert.equal(native.entries.length, 0, 'ack drained the entry');
  dieAndRelaunch();
  await launch(native);
  assert.equal(state.coins, 500, 'relaunch grants nothing more');
});

test('death after native resolve, before JS grant: redelivered, granted once', async () => {
  const { state, payments, dieAndRelaunch } = await setup();
  const native = fakeBazaar();
  await launch(native);
  const { status, entryId } = await payments.purchase('coins-1500');
  assert.equal(status, 'ok');
  assert.ok(entryId);
  // Death here: no grant, no ack. The save holds neither coins nor id.
  dieAndRelaunch();
  assert.equal(state.coins, 0);
  assert.deepEqual(state.grantedEntryIds, []);
  await launch(native); // restore redelivers the un-acked entry
  assert.equal(state.coins, 1500, 'paid coins recovered on relaunch');
  assert.deepEqual(state.grantedEntryIds, [entryId]);
  assert.equal(native.entries.length, 0, 'acked and drained after grant');
  dieAndRelaunch();
  await launch(native);
  assert.equal(state.coins, 1500, 'and never granted twice');
});

test('death after grant+save, before ack: redelivery deduped, then acked', async () => {
  const { state, payments, dieAndRelaunch } = await setup();
  const native = fakeBazaar();
  await launch(native);
  const { entryId } = await payments.purchase('coins-500');
  assert.equal(payments.grantProduct('coins-500', entryId), true);
  // Death here: grant+id are saved, ack never sent, entry un-drained.
  assert.equal(native.entries.length, 1);
  dieAndRelaunch();
  assert.equal(state.coins, 500);
  assert.deepEqual(state.grantedEntryIds, [entryId]);
  await launch(native); // restore redelivers the same entry
  assert.equal(state.coins, 500, 'dedup: no second grant');
  assert.equal(native.entries.length, 0, 'redelivery acked and drained');
  dieAndRelaunch();
  await launch(native);
  assert.equal(state.coins, 500);
});

test('death after ack: entry gone, coins stay exactly once', async () => {
  const { state, payments, dieAndRelaunch } = await setup();
  const native = fakeBazaar();
  await launch(native);
  await buyLikeStoreSheet(payments, 'coins-4000');
  assert.equal(native.entries.length, 0);
  dieAndRelaunch();
  await launch(native);
  assert.equal(state.coins, 4000);
});

test('consume landing after purchase answered error: restore grants once', async () => {
  const { state, payments, dieAndRelaunch } = await setup();
  const native = fakeBazaar();
  native.purchaseAnswer = (productId) => {
    native.strandEntry(productId); // consumed + persisted native-side
    return { status: 'error' }; // but JS was already told 'error'
  };
  await launch(native);
  const { status, entryId, granted } = await buyLikeStoreSheet(payments, 'coins-500');
  assert.equal(status, 'error');
  assert.equal(entryId, null);
  assert.equal(granted, false);
  assert.equal(state.coins, 0);
  dieAndRelaunch();
  await launch(native);
  assert.equal(state.coins, 500, 'stranded entry delivered next launch');
  assert.equal(native.entries.length, 0);
  dieAndRelaunch();
  await launch(native);
  assert.equal(state.coins, 500);
});

test('entryId riding a non-ok status is dropped, entry stays for restore', async () => {
  const { state, payments, dieAndRelaunch } = await setup();
  const native = fakeBazaar();
  native.purchaseAnswer = (productId) => {
    const entry = native.strandEntry(productId);
    return { status: 'error', entryId: entry.id };
  };
  await launch(native);
  const { status, entryId } = await payments.purchase('coins-500');
  assert.equal(status, 'error');
  assert.equal(entryId, null, 'no grantable id on a non-ok answer');
  assert.equal(state.coins, 0);
  dieAndRelaunch();
  await launch(native);
  assert.equal(state.coins, 500);
  assert.equal(native.entries.length, 0);
});

test('lost ack (ack throws): redelivery deduped, next ack drains', async () => {
  const { state, payments, dieAndRelaunch } = await setup();
  const native = fakeBazaar();
  native.strandEntry('coins-1500');
  native.ackThrows = true;
  await launch(native); // restore grants, ack is lost
  assert.equal(state.coins, 1500);
  assert.equal(native.entries.length, 1, 'un-acked entry survives');
  native.ackThrows = false;
  dieAndRelaunch();
  await launch(native);
  assert.equal(state.coins, 1500, 'no double grant after lost ack');
  assert.equal(native.entries.length, 0, 'second ack drains');
});

test('two entries for the same SKU: both grant, redelivery dedups both', async () => {
  const { state, payments, dieAndRelaunch } = await setup();
  const native = fakeBazaar();
  const a = native.strandEntry('coins-500');
  const b = native.strandEntry('coins-500');
  assert.notEqual(a.id, b.id, 'each entry has a unique id');
  native.ackThrows = true; // force a redelivery of both
  await launch(native);
  assert.equal(state.coins, 1000, 'both packs granted');
  native.ackThrows = false;
  dieAndRelaunch();
  await launch(native);
  assert.equal(state.coins, 1000, 'neither granted twice');
  assert.equal(native.entries.length, 0);
});

test('grant and entry id land in the same save write, never split', async () => {
  const { state, payments } = await setup();
  const native = fakeBazaar();
  await launch(native);
  const { entryId } = await payments.purchase('coins-500');
  globalThis.localStorage.snapshots.length = 0;
  assert.equal(payments.grantProduct('coins-500', entryId), true);
  const saves = globalThis.localStorage.snapshots
    .filter(([k]) => k === 'rakhtkan-save-v2')
    .map(([, v]) => JSON.parse(v));
  assert.ok(saves.length >= 1);
  for (const saved of saves) {
    const hasCoins = saved.coins === 500;
    const hasId = (saved.grantedEntryIds || []).includes(entryId);
    assert.equal(hasCoins, hasId,
      'no save may hold the coins without the id, or the id without the coins');
  }
  const last = saves[saves.length - 1];
  assert.equal(last.coins, 500);
  assert.deepEqual(last.grantedEntryIds, [entryId]);
  assert.equal(state.coins, 500);
});

test('unknown-SKU entry is not acked; known entry beside it is', async () => {
  const { state, payments } = await setup();
  const native = fakeBazaar();
  native.entries.push({ id: 'entry-junk', productId: 'nope' });
  const good = native.strandEntry('coins-500');
  await launch(native);
  assert.equal(state.coins, 500);
  assert.deepEqual(native.ackLog, [[good.id]]);
  assert.deepEqual(native.entries.map((e) => e.id), ['entry-junk'],
    'unfulfilled entry stays persisted, never eaten ungranted');
});

test('Myket shape still works: bare-SKU recovered, no ack method, no entryId', async () => {
  const { state, payments, dieAndRelaunch } = await setup();
  const myket = {
    ping: async () => ({ ok: true, store: 'myket' }),
    purchase: async () => ({ status: 'ok' }),
    restore: async () => ({ owned: ['pro'], recovered: ['coins-1500'] }),
    // no ackRecovered: the Myket plugin has no entry ids
  };
  await launch(myket);
  assert.equal(state.pro, true);
  assert.equal(state.coins, 1500);
  const { status, entryId, granted } = await buyLikeStoreSheet(payments, 'coins-500');
  assert.equal(status, 'ok');
  assert.equal(entryId, null);
  assert.equal(granted, true);
  assert.equal(state.coins, 2000);
  dieAndRelaunch();
  assert.equal(state.coins, 2000);
});

test('save write fails: no ack sent, entry redelivered after storage recovers', async () => {
  const { state, payments, dieAndRelaunch } = await setup();
  const { save } = await import('../src/state.js');
  const native = fakeBazaar();
  native.strandEntry('coins-500');
  const realSet = globalThis.localStorage.setItem;
  globalThis.localStorage.setItem = (k, v) => {
    if (k === 'rakhtkan-save-v2') throw new Error('storage full');
    realSet(k, v);
  };
  await launch(native); // restore grants in memory, save fails, no ack
  assert.equal(state.coins, 500);
  assert.deepEqual(native.ackLog, [], 'ack must wait for a persisted grant');
  assert.equal(native.entries.length, 1, 'entry not drained unrecorded');
  globalThis.localStorage.setItem = realSet;
  save(); // storage recovered; the game saves constantly
  dieAndRelaunch();
  assert.equal(state.coins, 500);
  await launch(native);
  assert.equal(state.coins, 500, 'deduped on redelivery');
  assert.equal(native.entries.length, 0, 'acked once the grant is persisted');
});

test('native contract guards: entry before resolve, drain only on ack', () => {
  const java = readFileSync(
    new URL('../android/RakhtkanBazaarBillingPlugin.java', import.meta.url), 'utf8');
  // Normal purchase path persists the entry before the 'ok' resolve
  // and the resolve carries its id.
  const addAt = java.indexOf('String entryId = addLateRecovered(sku);');
  const resolveAt = java.indexOf('finishPendingPurchase("ok", operationId, entryId);');
  assert.ok(addAt !== -1 && resolveAt !== -1 && addAt < resolveAt,
    'entry must be persisted before the purchase ok resolve');
  assert.ok(java.includes('result.put("entryId", entryId)'));
  // Restore delivers entries with ids and drains nothing itself: the
  // only drain is removeAckedLateRecovered, called from ackRecovered.
  assert.ok(java.includes('item.put("id", entry.id)'));
  assert.ok(!java.includes('removeDeliveredLateRecovered'),
    'resolve-time draining must not come back');
  const drains = [...java.matchAll(/removeAckedLateRecovered\(/g)].length;
  assert.equal(drains, 2, 'definition + the single ackRecovered call site');
  assert.ok(java.includes('public void ackRecovered(PluginCall call)'));
});
