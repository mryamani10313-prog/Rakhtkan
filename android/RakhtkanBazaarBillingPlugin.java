// Cafe Bazaar (Poolakey) billing bridge for رختکن فوتبالیستا.
//
// A Capacitor plugin wrapping the official Cafe Bazaar in-app billing SDK
// (Poolakey 2.3.0, ir.cafebazaar.poolakey). It is used ONLY by the Bazaar
// build (.github/workflows/android-bazaar.yml); the Myket build keeps using
// android/RakhtkanBillingPlugin.java and is not touched by this file.
// Both plugins register under the same Capacitor name "RakhtkanBilling" and
// speak the same contract to src/billingBridge.js / src/payments.js:
//   ping()            -> { ok: true, store: 'bazaar', rsaConfigured: bool }
//   purchase(sku)     -> { status: 'ok' | 'cancel' | 'error' | 'unavailable',
//                          entryId?: string }  (entryId on a coin 'ok', below)
//   restore()         -> { owned: [...],
//                          recovered: [{ id, productId }, ...] }
//                        (rejects on failure)
//   ackRecovered(ids) -> { ok: true, remaining: n }
//
// Rules this plugin never breaks (same as the Myket plugin):
//   - Nothing is reported 'ok' unless Poolakey itself reports a successful,
//     signature-verified purchase of exactly the requested SKU, in
//     PURCHASED state, with our developer payload.
//   - A cancelled purchase reports 'cancel' and grants nothing.
//   - A failed purchase reports 'error' and grants nothing.
//   - Coins (consumables) are consumed BEFORE 'ok' is reported, so the game
//     only grants coins Bazaar has already consumed.
//   - Every consumed coin purchase — the normal purchase path included,
//     not only late ones — is first persisted in SharedPreferences as a
//     lateRecovered entry with a unique id, BEFORE anything reports it to
//     JS (the purchase 'ok' carries the id as entryId; restore reports it
//     in `recovered`). The entry is drained ONLY when JS acks its id via
//     ackRecovered, which JS sends after granting the coins and recording
//     the id in the same save. Resolving to JS never drains anything:
//     if the process dies between the native resolve and the JS grant,
//     the un-acked entry is simply delivered again by the next restore;
//     if it dies after the grant+save but before the ack, that redelivery
//     is a no-op because JS dedups on the recorded id (and acks then).
//     Closing the game at any point therefore neither loses the paid
//     coins nor grants them twice.
//   - Pro and the packs (non-consumables) are never consumed: consuming one
//     would delete the player's ownership in Bazaar.
//   - NOTHING in here may crash the game: every entry point and every SDK
//     callback catches Throwable and answers 'error'/'unavailable' instead,
//     operations are serialized (restore and purchase never overlap inside
//     the SDK), and connect/purchase/restore all have timeouts.
//   - 0.2.9 (same root-cause fix as the Myket plugin): Poolakey is only
//     touched when the Bazaar app is usable AND its billing service
//     actually resolves (isBazaarBillingReachable); otherwise purchase
//     answers 'unavailable' and restore answers empty, without entering
//     the SDK. A narrow uncaught-exception guard also keeps Poolakey
//     background threads from killing the process; main-thread
//     exceptions are never swallowed.
//
// RSA public key: Bazaar shows the app's RSA public key in the developer
// panel (pishkhan) only after the app exists there, so the first Bazaar
// build is made with the placeholder below left empty. That build is safe
// to upload to the panel to create the app/products and read the key, but
// it must NOT be published for selling: while the key is empty this plugin
// refuses every purchase with 'unavailable' BEFORE any payment sheet opens,
// so nobody can be charged for a product the game cannot verify/grant.
// The publishable build is the same workflow re-run with the panel's RSA
// public key passed as the `rsa_public_key` input (a public key, not a
// secret; it ships inside the APK on purpose for signature verification).
// Local security check is never disabled: there is no server-side purchase
// verification for this game, so SecurityCheck.Disable must not be used.

package __PACKAGE__;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ResolveInfo;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import androidx.activity.ComponentActivity;
import androidx.activity.result.ActivityResultRegistry;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import ir.cafebazaar.poolakey.Connection;
import ir.cafebazaar.poolakey.ConnectionState;
import ir.cafebazaar.poolakey.Payment;
import ir.cafebazaar.poolakey.config.PaymentConfiguration;
import ir.cafebazaar.poolakey.config.SecurityCheck;
import ir.cafebazaar.poolakey.entity.PurchaseInfo;
import ir.cafebazaar.poolakey.entity.PurchaseState;
import ir.cafebazaar.poolakey.request.PurchaseRequest;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Iterator;
import java.util.List;
import java.util.Queue;
import java.util.UUID;

import kotlin.Unit;

@CapacitorPlugin(name = "RakhtkanBilling")
public class RakhtkanBazaarBillingPlugin extends Plugin {

    private static final String TAG = "RakhtkanBazaarBilling";

    // Cafe Bazaar RSA public key for com.rakhtkan.game, injected at build
    // time by .github/scripts/patch-bazaar-billing.py from the workflow
    // input. Empty in the pre-panel build; see the header note.
    private static final String BAZAAR_RSA_PUBLIC_KEY = "__BAZAAR_RSA_PUBLIC_KEY__";

    private static final String DEVELOPER_PAYLOAD = "rakhtkan-v1";
    private static final String BAZAAR_PACKAGE = "com.farsitel.bazaar";
    // Poolakey binds to this service inside the Bazaar app. Connect and
    // purchase are only allowed when it actually resolves (see
    // isBazaarBillingReachable).
    private static final String BAZAAR_BIND_ACTION =
            "ir.cafebazaar.pardakht.InAppBillingService.BIND";

    // Must match the SKUs created in the Cafe Bazaar panel, exactly
    // (case-sensitive). Same six products, same prices as the Myket panel;
    // prices live in the panel and src/products.js, never here.
    private static final List<String> SKUS = Arrays.asList(
            "pro", "coins-500", "coins-1500", "coins-4000", "pack-striker", "pack-party");
    private static final List<String> CONSUMABLES = Arrays.asList(
            "coins-500", "coins-1500", "coins-4000");

    // Persisted lateRecovered (see the field below): coin purchases
    // Bazaar already consumed but JS has not acked yet. Stored as a
    // comma-joined list of "id:sku" entries; ids are UUIDs and SKUs
    // contain neither commas nor colons. Entries persisted by the
    // previous build are bare SKUs; loading gives each a fresh id and
    // rewrites the store in the new format.
    private static final String PREFS_NAME = "rakhtkan_bazaar_billing";
    private static final String PREF_LATE_RECOVERED = "late_recovered";

    private static final long CONNECT_TIMEOUT_MS = 20_000;
    private static final long PURCHASE_TIMEOUT_MS = 300_000;
    private static final long RESTORE_TIMEOUT_MS = 60_000;

    private final Object lock = new Object();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private Payment payment;
    private Connection connection;
    private boolean connected = false;
    private boolean connecting = false;
    private int connectGeneration = 0;
    private final List<ConnectCallback> waitingForConnect = new ArrayList<>();

    // One SDK operation at a time (restore query/consume chain or one
    // purchase). Extra work waits in this queue instead of colliding
    // inside the SDK. Every operation carries a generation id from
    // enqueue to release, and the slot is freed only by the operation
    // that actually holds it, exactly once: a queued operation can
    // never be finished in place of the one running ahead of it, and
    // no finish path can free the slot (or start the next operation)
    // twice.
    private boolean operationBusy = false;
    private long nextOperationId = 0;
    private long runningOperationId = 0;
    private final Queue<QueuedOperation> operationQueue = new ArrayDeque<>();

    private static final class QueuedOperation {
        final long id;
        final Runnable body;

        QueuedOperation(long id, Runnable body) {
            this.id = id;
            this.body = body;
        }
    }

    // One purchase at a time: the Bazaar sheet already blocks double taps,
    // and the JS seam holds a single callback per purchase.
    private PluginCall pendingPurchaseCall;
    private String pendingPurchaseSku;
    private Runnable purchaseTimeout;
    // Generation id of this purchase's operation, 0 until it is
    // enqueued. It says WHICH operation the purchase is, not that it
    // holds the slot: while queued behind a restore its id differs
    // from runningOperationId, and only equality means it has
    // actually started.
    private long pendingPurchaseOperationId = 0;

    // Abort hook for the restore currently holding the operation slot, so
    // a Poolakey background crash frees the slot at once instead of
    // leaving it stuck until the restore timeout. No-op once restore
    // answered or its consume chain claimed the answer.
    private Runnable pendingRestoreAbort;

    // One consumed coin purchase JS has not acked yet. The id is
    // unique per purchase: JS records it in the same save that grants
    // the coins, so a redelivery of this entry after a lost ack is
    // deduped JS-side instead of granting twice.
    private static final class RecoveredEntry {
        final String id;
        final String sku;

        RecoveredEntry(String id, String sku) {
            this.id = id;
            this.sku = sku;
        }
    }

    // Coin purchases Bazaar has confirmed consumed but JS has not
    // acked yet: EVERY consume success lands here (and is persisted)
    // before anything reports it — a normal purchase's consume before
    // its 'ok' resolve (the id rides along as entryId), a
    // restore-chain consume before that restore reports it, and a
    // purchase consume that succeeds only after that purchase was
    // already answered 'error' (5-minute timeout or the SDK crash
    // guard). An entry leaves this list ONLY through ackRecovered,
    // which JS calls after granting the coins and recording the id
    // in the same save; resolving to JS drains nothing. So if the
    // process dies between the native resolve and the JS grant, the
    // next restore delivers the entry again, and if it dies after
    // the grant+save but before the ack, JS dedups the redelivery on
    // the recorded id: closing the game at any point neither loses
    // the paid coins nor grants them twice. JS calls restore once at
    // startup, so an entry added after that restore answered waits
    // for the next launch. Mirrored to SharedPreferences on every
    // change (commit, not apply: the entry must survive the process
    // dying right after). Guarded by lock.
    private final List<RecoveredEntry> lateRecovered = new ArrayList<>();
    private boolean lateRecoveredLoaded = false;

    private interface ConnectCallback {
        void onConnect(boolean ok);
    }

    private static boolean rsaConfigured() {
        return BAZAAR_RSA_PUBLIC_KEY != null
                && !BAZAAR_RSA_PUBLIC_KEY.trim().isEmpty()
                && !BAZAAR_RSA_PUBLIC_KEY.startsWith("__");
    }

    /// The JS bridge pings this on load to learn whether the native plugin
    /// is present; it never touches billing, so it is safe to call any time.
    @PluginMethod
    public void ping(PluginCall call) {
        try {
            JSObject result = new JSObject();
            result.put("ok", true);
            result.put("store", "bazaar");
            result.put("rsaConfigured", rsaConfigured());
            call.resolve(result);
        } catch (Throwable t) {
            Log.e(TAG, "ping failed", t);
            safeReject(call, "ping failed");
        }
    }

    /// Starts the Cafe Bazaar payment sheet for one product. Resolves with
    /// { status: 'ok' | 'cancel' | 'error' | 'unavailable', entryId? } —
    /// a coin 'ok' carries the id of the entry persisted before the
    /// resolve, for JS to grant, record and ack (see the header). The
    /// call is kept alive until Bazaar answers. It never throws and
    /// never crashes the game.
    @PluginMethod
    public void purchase(PluginCall call) {
        boolean accepted = false;
        long operationId = 0;
        try {
            String sku = call.getString("productId");
            if (sku == null || !SKUS.contains(sku)) {
                safeReject(call, "unknown product: " + sku);
                return;
            }
            synchronized (lock) {
                if (pendingPurchaseCall != null) {
                    safeReject(call, "another purchase is already in progress");
                    return;
                }
                pendingPurchaseCall = call;
                pendingPurchaseSku = sku;
                pendingPurchaseOperationId = 0;
                accepted = true;
            }
            call.setKeepAlive(true);
            installSdkThreadGuard();
            // No RSA key yet (pre-panel build): refuse BEFORE any payment
            // sheet opens, so nobody is charged for an unverifiable purchase.
            if (!rsaConfigured()) {
                Log.e(TAG, "purchase refused: Bazaar RSA public key not configured");
                finishPendingPurchase("unavailable", 0);
                return;
            }
            // Bazaar app missing/disabled, or its billing service does not
            // resolve: never enter Poolakey in that state. Refuse
            // politely; JS shows a Persian message.
            if (!isBazaarBillingReachable()) {
                finishPendingPurchase("unavailable", 0);
                return;
            }
            synchronized (lock) {
                operationId = ++nextOperationId;
                pendingPurchaseOperationId = operationId;
            }
            final long purchaseOperationId = operationId;
            enqueueOperation(purchaseOperationId,
                    () -> startPurchase(sku, purchaseOperationId));
        } catch (Throwable t) {
            Log.e(TAG, "purchase failed", t);
            // Only ever answer THIS call's purchase, never another
            // purchase that happens to be pending.
            if (accepted) finishPendingPurchase("error", operationId);
        }
    }

    /// True only while this exact purchase is still the pending one AND
    /// still holds the operation slot. A connect callback can arrive
    /// after its purchase was already answered (SDK crash, timeout)
    /// and a newer purchase is pending/running with a fresh Payment;
    /// such a stale callback must be a no-op, never arm a timeout or
    /// open the answered purchase's sheet on the new connection.
    private boolean isPurchaseRunning(long operationId) {
        synchronized (lock) {
            return pendingPurchaseCall != null
                    && pendingPurchaseOperationId == operationId
                    && runningOperationId == operationId;
        }
    }

    private void startPurchase(String sku, long operationId) {
        ensureConnected(ok -> {
            // Pinned to this purchase's operation id: if it is no
            // longer pending and running, this callback is stale and
            // must not touch the timeout, the sheet, or a newer
            // purchase that replaced it.
            if (!isPurchaseRunning(operationId)) return;
            try {
                Activity activity = getActivity();
                Payment currentPayment;
                synchronized (lock) {
                    currentPayment = payment;
                }
                if (!ok || currentPayment == null || activity == null
                        || activity.isFinishing() || activity.isDestroyed()
                        || !(activity instanceof ComponentActivity)) {
                    finishPendingPurchase("error", operationId);
                    return;
                }
                ActivityResultRegistry registry =
                        ((ComponentActivity) activity).getActivityResultRegistry();
                armPurchaseTimeout(operationId);
                runOnUi(() -> {
                    try {
                        // Re-check at the last moment: this purchase may
                        // have been answered (crash/timeout) while this
                        // runnable waited for the UI thread, and a newer
                        // purchase may already be pending on a fresh
                        // Payment. A stale runnable opens no sheet.
                        if (!isPurchaseRunning(operationId)) return;
                        synchronized (lock) {
                            if (payment != currentPayment) return;
                        }
                        // Bazaar may have been removed/disabled while
                        // queued/connecting: never hand Poolakey a
                        // purchase it cannot serve.
                        if (!isBazaarBillingReachable()) {
                            finishPendingPurchase("unavailable", operationId);
                            return;
                        }
                        // Final check and sheet opening under the same
                        // lock that finishPendingPurchase (and the SDK
                        // crash guard answering through it) claims the
                        // pending purchase with: the reachability check
                        // above is slow, and a crash landing between
                        // the guard at the top and here must not leave
                        // this runnable opening the sheet of a purchase
                        // that was already answered. Either the crash
                        // claims the purchase first and this check
                        // fails, or the sheet opens first and the crash
                        // answers a purchase whose sheet is already up.
                        synchronized (lock) {
                            if (!isPurchaseRunning(operationId)) return;
                            if (payment != currentPayment) return;
                            currentPayment.purchaseProduct(
                                    registry,
                                    new PurchaseRequest(sku, DEVELOPER_PAYLOAD, null),
                                    callback -> {
                                        callback.purchaseSucceed(info -> {
                                            onPurchaseSucceeded(info, operationId);
                                            return Unit.INSTANCE;
                                        });
                                        callback.purchaseCanceled(() -> {
                                            finishPendingPurchase("cancel", operationId);
                                            return Unit.INSTANCE;
                                        });
                                        callback.purchaseFailed(throwable -> {
                                            Log.e(TAG, "purchaseFailed", throwable);
                                            finishPendingPurchase("error", operationId);
                                            return Unit.INSTANCE;
                                        });
                                        callback.failedToBeginFlow(throwable -> {
                                            Log.e(TAG, "failedToBeginFlow", throwable);
                                            finishPendingPurchase("error", operationId);
                                            return Unit.INSTANCE;
                                        });
                                        return Unit.INSTANCE;
                                    });
                        }
                    } catch (Throwable t) {
                        Log.e(TAG, "purchaseProduct failed", t);
                        finishPendingPurchase("error", operationId);
                    }
                });
            } catch (Throwable t) {
                Log.e(TAG, "startPurchase failed", t);
                finishPendingPurchase("error", operationId);
            }
        });
    }

    private void onPurchaseSucceeded(PurchaseInfo info, long operationId) {
        try {
            String sku;
            synchronized (lock) {
                // A success for an already-answered purchase (e.g. it
                // timed out and a new purchase is pending) must not
                // answer or consume for the new one.
                if (pendingPurchaseOperationId != operationId) return;
                sku = pendingPurchaseSku;
            }
            if (sku == null) return; // already answered (e.g. timed out)
            if (info == null || !sku.equals(info.getProductId())) {
                Log.e(TAG, "purchase sku mismatch");
                finishPendingPurchase("error", operationId);
                return;
            }
            if (!DEVELOPER_PAYLOAD.equals(info.getPayload())) {
                Log.e(TAG, "developer payload mismatch, ignoring purchase");
                finishPendingPurchase("error", operationId);
                return;
            }
            if (info.getPurchaseState() != PurchaseState.PURCHASED) {
                Log.e(TAG, "purchase not in purchased state: " + info.getPurchaseState());
                finishPendingPurchase("error", operationId);
                return;
            }
            if (CONSUMABLES.contains(sku)) {
                // Coins first: only after Bazaar confirms the consume does
                // the game grant them (see the header note).
                consume(info.getPurchaseToken(), consumed -> {
                    if (consumed) {
                        // Persist the entry (with its unique id)
                        // BEFORE the 'ok' resolve, on this normal
                        // path too: the resolve carries the id, JS
                        // grants the coins, records the id in the
                        // same save and acks, and only that ack
                        // drains the entry. If the process dies
                        // between this resolve and the JS grant — or
                        // this purchase was already answered 'error'
                        // while the consume was in flight (5-minute
                        // timeout, SDK crash guard), or the resolve
                        // itself fails — the un-acked entry is
                        // delivered by the next restore instead of
                        // the paid coins being lost when the game
                        // closes; if it dies after the grant+save
                        // but before the ack, JS dedups the
                        // redelivery on the recorded id.
                        String entryId = addLateRecovered(sku);
                        finishPendingPurchase("ok", operationId, entryId);
                    } else {
                        Log.e(TAG, "consume failed after purchase; restore will recover");
                        finishPendingPurchase("error", operationId);
                    }
                });
            } else {
                // Pro and packs stay owned in Bazaar; never consume them.
                finishPendingPurchase("ok", operationId);
            }
        } catch (Throwable t) {
            Log.e(TAG, "onPurchaseSucceeded failed", t);
            finishPendingPurchase("error", operationId);
        }
    }

    /// Reports what Bazaar already knows: non-consumables the player owns
    /// (pro, packs) and consumable purchases that were paid for but never
    /// consumed — for example the app closed during a coin purchase. The
    /// consumables are consumed here and returned as `recovered` entries
    /// ({ id, productId }), together with any persisted entry JS has not
    /// acked yet, so the web game can grant each exactly once and ack
    /// the ids it granted. Resolving drains nothing; only ackRecovered
    /// does. Resolves with { owned: [...], recovered: [...] }. Never
    /// throws.
    @PluginMethod
    public void restore(PluginCall call) {
        try {
            call.setKeepAlive(true);
            installSdkThreadGuard();
            if (!rsaConfigured()) {
                safeReject(call, "Bazaar RSA public key not configured");
                return;
            }
            // Same gate as purchase: with no reachable Bazaar billing
            // Poolakey must not even connect. Nothing can be owned
            // without the Bazaar app, but coins already consumed and
            // persisted as lateRecovered are still owed to the player,
            // so deliver those even here instead of stranding them
            // until Bazaar comes back. Delivery drains nothing: the
            // entries stay persisted until JS grants and acks them,
            // so dying between this resolve and the JS grant loses
            // nothing — the next restore delivers them again.
            if (!isBazaarBillingReachable()) {
                List<RecoveredEntry> pending;
                synchronized (lock) {
                    ensureLateRecoveredLoadedLocked();
                    pending = new ArrayList<>(lateRecovered);
                }
                try {
                    JSObject result = new JSObject();
                    result.put("owned", new JSArray());
                    result.put("recovered", toJsRecoveredArray(pending));
                    call.resolve(result);
                } catch (Throwable t) {
                    // Not delivered: the persisted entries stay for
                    // the next restore instead of being eaten
                    // unreported.
                    Log.e(TAG, "restore resolve failed", t);
                    safeReject(call, "restore failed");
                }
                return;
            }
            final long operationId;
            synchronized (lock) {
                operationId = ++nextOperationId;
            }
            enqueueOperation(operationId, () -> startRestore(call, operationId));
        } catch (Throwable t) {
            Log.e(TAG, "restore failed", t);
            safeReject(call, "restore failed");
        }
    }

    /// JS acks the recovered entries it has granted (and recorded in
    /// its save): exactly those entries are drained from the persisted
    /// list, so they are never delivered again. This is the ONLY way
    /// an entry leaves lateRecovered — a purchase/restore resolve
    /// drains nothing, so dying between resolve and grant just means
    /// the next restore redelivers, and JS dedups a redelivery whose
    /// ack was lost. Unknown or already-acked ids are a no-op, so a
    /// repeated ack is harmless. Never throws, never touches the SDK,
    /// and needs no operation slot: it only edits the persisted list.
    @PluginMethod
    public void ackRecovered(PluginCall call) {
        try {
            List<String> ids = new ArrayList<>();
            JSArray raw = call.getArray("ids");
            if (raw != null) {
                for (int i = 0; i < raw.length(); i++) {
                    try {
                        String id = raw.getString(i);
                        if (id != null && !id.isEmpty()) ids.add(id);
                    } catch (Throwable ignored) {
                        // A malformed element acks nothing; the rest
                        // of the list still counts.
                    }
                }
            }
            int remaining = removeAckedLateRecovered(ids);
            JSObject result = new JSObject();
            result.put("ok", true);
            result.put("remaining", remaining);
            call.resolve(result);
        } catch (Throwable t) {
            Log.e(TAG, "ackRecovered failed", t);
            safeReject(call, "ack failed");
        }
    }

    private void startRestore(PluginCall call, long operationId) {
        // Answer exactly once, whatever the SDK does, and always free the
        // operation slot so a later purchase is never stuck behind us.
        // `consuming` is claimed once the query succeeded and the
        // consumable chain starts: from then on neither this timeout
        // nor an abort may answer, because rejecting mid-chain would
        // lose coins already consumed but not yet reported as
        // recovered. The chain answers itself (with its own deadline
        // in onRestoreFinished, which resolves the recovered list up
        // to that moment instead of rejecting), so recovered always
        // reaches JS.
        final boolean[] answered = {false};
        final boolean[] consuming = {false};
        Runnable timeout = () -> {
            synchronized (lock) {
                if (answered[0] || consuming[0]) return;
                answered[0] = true;
            }
            Log.e(TAG, "restore timed out");
            safeReject(call, "purchase query timed out");
            finishOperation(operationId);
        };
        mainHandler.postDelayed(timeout, RESTORE_TIMEOUT_MS);
        synchronized (lock) {
            pendingRestoreAbort = () -> {
                synchronized (lock) {
                    if (answered[0] || consuming[0]) return;
                    answered[0] = true;
                }
                mainHandler.removeCallbacks(timeout);
                safeReject(call, "purchase query failed");
                finishOperation(operationId);
            };
        }
        ensureConnected(ok -> {
            // Stale callback: this restore already answered (timeout/
            // abort) and freed the slot, so querying now would overlap
            // whatever operation runs next inside the SDK.
            synchronized (lock) {
                if (answered[0]) return;
            }
            try {
                Payment currentPayment;
                synchronized (lock) {
                    currentPayment = payment;
                }
                if (!ok || currentPayment == null) {
                    synchronized (lock) {
                        if (answered[0]) return;
                        answered[0] = true;
                    }
                    mainHandler.removeCallbacks(timeout);
                    safeReject(call, "billing connect failed");
                    finishOperation(operationId);
                    return;
                }
                currentPayment.getPurchasedProducts(callback -> {
                    callback.querySucceed(purchases -> {
                        try {
                            onRestoreFinished(call, purchases, answered, consuming, timeout, operationId);
                        } catch (Throwable t) {
                            Log.e(TAG, "onRestoreFinished failed", t);
                            synchronized (lock) {
                                if (answered[0]) return Unit.INSTANCE;
                                answered[0] = true;
                            }
                            mainHandler.removeCallbacks(timeout);
                            safeReject(call, "purchase query failed");
                            finishOperation(operationId);
                        }
                        return Unit.INSTANCE;
                    });
                    callback.queryFailed(throwable -> {
                        Log.e(TAG, "queryFailed", throwable);
                        synchronized (lock) {
                            // Once consuming, the chain owns the answer;
                            // a stray failure must not reject mid-chain.
                            if (answered[0] || consuming[0]) return Unit.INSTANCE;
                            answered[0] = true;
                        }
                        mainHandler.removeCallbacks(timeout);
                        safeReject(call, "purchase query failed");
                        finishOperation(operationId);
                        return Unit.INSTANCE;
                    });
                    return Unit.INSTANCE;
                });
            } catch (Throwable t) {
                Log.e(TAG, "getPurchasedProducts failed", t);
                synchronized (lock) {
                    if (answered[0]) return;
                    answered[0] = true;
                }
                mainHandler.removeCallbacks(timeout);
                safeReject(call, "purchase query failed");
                finishOperation(operationId);
            }
        });
    }

    private void onRestoreFinished(PluginCall call, List<PurchaseInfo> purchases,
                                   boolean[] answered, boolean[] consuming,
                                   Runnable timeout, long operationId) {
        List<String> owned = new ArrayList<>();
        List<PurchaseInfo> toConsume = new ArrayList<>();
        if (purchases != null) {
            for (PurchaseInfo info : purchases) {
                if (info == null) continue;
                String sku = info.getProductId();
                if (!SKUS.contains(sku)) continue;
                if (!DEVELOPER_PAYLOAD.equals(info.getPayload())) continue;
                if (info.getPurchaseState() != PurchaseState.PURCHASED) continue;
                if (CONSUMABLES.contains(sku)) {
                    toConsume.add(info);
                } else if (!owned.contains(sku)) {
                    owned.add(sku);
                }
            }
        }
        // A late query result for a restore that already answered
        // (timeout/abort rejected it and freed the slot) must consume
        // NOTHING: the JS side will never hear `recovered`, so the
        // coins would be eaten unreported. Left unconsumed, the next
        // restore sees them and reports them. Claim `consuming`
        // atomically with that check, so the timeout/abort cannot
        // answer in between and strand a half-consumed chain either.
        // Chain state, all guarded by lock: each consume success is
        // persisted into lateRecovered before it is reported,
        // `inFlight` says a consume is inside the SDK right now, and
        // `deadlinePassed` stops the chain after that consume settles
        // (the rest stay owned in Bazaar for the next restore).
        boolean[] inFlight = {false};
        boolean[] deadlinePassed = {false};
        boolean[] slotReleased = {false};
        Runnable releaseSlotOnce = () -> {
            synchronized (lock) {
                if (slotReleased[0]) return;
                slotReleased[0] = true;
            }
            finishOperation(operationId);
        };
        Runnable[] consumeDeadlineRef = new Runnable[1];
        // Answer exactly once, always by resolving: coins already
        // consumed are persisted in lateRecovered (this chain's plus
        // any un-acked entry an earlier restore/purchase left
        // behind), and rejecting here would eat them unreported.
        // Resolving drains NOTHING: the snapshot entries stay
        // persisted until JS grants them and acks their ids, so if
        // the process dies between this resolve and the JS grant
        // the next restore delivers them again (and JS dedups a
        // redelivery whose ack was lost). Whoever answers, the slot
        // is released by the caller only when no consume is in
        // flight.
        Runnable answerWithRecovered = () -> {
            List<RecoveredEntry> recoveredSnapshot;
            synchronized (lock) {
                if (answered[0]) return;
                answered[0] = true;
                ensureLateRecoveredLoadedLocked();
                recoveredSnapshot = new ArrayList<>(lateRecovered);
            }
            mainHandler.removeCallbacks(timeout);
            if (consumeDeadlineRef[0] != null) {
                mainHandler.removeCallbacks(consumeDeadlineRef[0]);
            }
            try {
                JSObject result = new JSObject();
                result.put("owned", toJsArray(owned));
                result.put("recovered", toJsRecoveredArray(recoveredSnapshot));
                call.resolve(result);
            } catch (Throwable t) {
                // Not delivered: the entries stay persisted and
                // un-acked for the next restore.
                Log.e(TAG, "restore resolve failed", t);
                safeReject(call, "restore failed");
            }
        };
        Runnable consumeDeadline = () -> {
            boolean consumeInFlight;
            synchronized (lock) {
                if (answered[0]) return;
                deadlinePassed[0] = true;
                consumeInFlight = inFlight[0];
            }
            Log.e(TAG, "restore consume timed out; resolving recovered so far");
            // Resolve what was recovered up to this moment, never
            // reject it away. If a consume is still in flight inside
            // the SDK the slot is NOT freed yet: the chain releases
            // it when that consume settles, so no next operation
            // overlaps it, and a late success lands in lateRecovered
            // for the next restore instead of being lost.
            answerWithRecovered.run();
            if (!consumeInFlight) releaseSlotOnce.run();
        };
        consumeDeadlineRef[0] = consumeDeadline;
        synchronized (lock) {
            if (answered[0] || consuming[0]) return;
            if (!toConsume.isEmpty()) consuming[0] = true;
        }
        if (!toConsume.isEmpty()) {
            // The query timeout no longer applies; the chain gets its
            // own deadline so a slow consume still answers JS with
            // the recovered list up to that moment (see above).
            mainHandler.removeCallbacks(timeout);
            mainHandler.postDelayed(consumeDeadline, RESTORE_TIMEOUT_MS);
        }
        consumeSequentially(toConsume, 0, answered,
                deadlinePassed, inFlight, () -> {
                    // Chain finished, or stopped after the deadline's
                    // in-flight consume settled: answer if the deadline
                    // has not already, and only now free the slot.
                    answerWithRecovered.run();
                    releaseSlotOnce.run();
                });
    }

    // ------------------------------------------------------------ internals

    private interface ConsumeDone {
        void onDone(boolean consumed);
    }

    private void consume(String purchaseToken, ConsumeDone done) {
        Payment currentPayment;
        synchronized (lock) {
            currentPayment = payment;
        }
        if (currentPayment == null || purchaseToken == null) {
            done.onDone(false);
            return;
        }
        final boolean[] answered = {false};
        try {
            currentPayment.consumeProduct(purchaseToken, callback -> {
                callback.consumeSucceed(() -> {
                    synchronized (lock) {
                        if (answered[0]) return Unit.INSTANCE;
                        answered[0] = true;
                    }
                    done.onDone(true);
                    return Unit.INSTANCE;
                });
                callback.consumeFailed(throwable -> {
                    Log.e(TAG, "consumeFailed", throwable);
                    synchronized (lock) {
                        if (answered[0]) return Unit.INSTANCE;
                        answered[0] = true;
                    }
                    done.onDone(false);
                    return Unit.INSTANCE;
                });
                return Unit.INSTANCE;
            });
        } catch (Throwable t) {
            Log.e(TAG, "consumeProduct failed", t);
            synchronized (lock) {
                if (answered[0]) return;
                answered[0] = true;
            }
            done.onDone(false);
        }
    }

    private void consumeSequentially(List<PurchaseInfo> queue, int index,
                                     boolean[] answered,
                                     boolean[] deadlinePassed, boolean[] inFlight,
                                     Runnable done) {
        PurchaseInfo info;
        synchronized (lock) {
            // Stop when the queue is done, the deadline passed, or
            // this restore already answered: consuming more would eat
            // coins this restore will not report. The rest stay owned
            // in Bazaar for the next restore to recover. `done` still
            // runs so the caller can answer/release exactly once.
            if (answered[0] || deadlinePassed[0] || index >= queue.size()) {
                info = null;
            } else {
                info = queue.get(index);
                inFlight[0] = true;
            }
        }
        if (info == null) {
            done.run();
            return;
        }
        consume(info.getPurchaseToken(), consumed -> {
            synchronized (lock) {
                inFlight[0] = false;
            }
            // Only a coin purchase Bazaar confirmed consumed is
            // recovered; a failed consume stays owned in Bazaar and
            // a later restore retries it, so coins are never granted
            // twice or lost. The success is persisted into
            // lateRecovered before any restore reports it: if this
            // restore already answered at its deadline, or the game
            // closes before it answers (or after it answers but
            // before JS grants and acks), the next launch's restore
            // delivers it instead of the paid coins vanishing. The
            // slot (held until now) is freed by the chain stopping
            // below, never while this consume was in the SDK.
            if (consumed) addLateRecovered(info.getProductId());
            consumeSequentially(queue, index + 1, answered,
                    deadlinePassed, inFlight, done);
        });
    }

    // ------------------------------------------------- lateRecovered store
    //
    // The in-memory list mirrors SharedPreferences; every change is
    // committed synchronously so an entry survives the process dying
    // right after a consume succeeds, and an ack's drain survives it
    // dying right after JS acked. Nothing here may throw into a
    // billing callback: a persistence failure is logged and the
    // in-memory list still carries the entry for this session.

    /// A fresh entry id that collides with nothing already pending.
    /// Caller must hold lock.
    private String newEntryIdLocked() {
        String id;
        boolean taken;
        do {
            id = UUID.randomUUID().toString();
            taken = false;
            for (RecoveredEntry entry : lateRecovered) {
                if (entry.id.equals(id)) {
                    taken = true;
                    break;
                }
            }
        } while (taken);
        return id;
    }

    /// Loads the persisted entries once per process. Entries added
    /// before a Context was available were never persisted, so they
    /// are kept after the stored ones instead of being overwritten.
    /// A bare SKU is an entry persisted by the previous build (no id
    /// yet): it gets a fresh id here and the store is rewritten in
    /// the "id:sku" format, so the id JS later dedups and acks on is
    /// stable from this launch on. Caller must hold lock.
    private void ensureLateRecoveredLoadedLocked() {
        if (lateRecoveredLoaded) return;
        try {
            Context context = getContext();
            if (context == null) return;
            String stored = context
                    .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .getString(PREF_LATE_RECOVERED, "");
            List<RecoveredEntry> merged = new ArrayList<>();
            boolean migrated = false;
            if (stored != null && !stored.isEmpty()) {
                for (String token : stored.split(",")) {
                    int colon = token.indexOf(':');
                    if (colon > 0) {
                        String id = token.substring(0, colon);
                        String sku = token.substring(colon + 1);
                        boolean duplicate = false;
                        for (RecoveredEntry entry : merged) {
                            if (entry.id.equals(id)) duplicate = true;
                        }
                        if (CONSUMABLES.contains(sku) && !duplicate) {
                            merged.add(new RecoveredEntry(id, sku));
                        }
                    } else if (CONSUMABLES.contains(token)) {
                        merged.add(new RecoveredEntry(
                                UUID.randomUUID().toString(), token));
                        migrated = true;
                    }
                }
            }
            merged.addAll(lateRecovered);
            lateRecovered.clear();
            lateRecovered.addAll(merged);
            lateRecoveredLoaded = true;
            if (migrated) persistLateRecoveredLocked();
        } catch (Throwable t) {
            Log.e(TAG, "lateRecovered load failed", t);
        }
    }

    /// Writes the whole list through. Caller must hold lock. Before
    /// the first successful load nothing is written, so stored
    /// entries from a previous launch can never be clobbered by a
    /// list that has not seen them yet.
    private void persistLateRecoveredLocked() {
        if (!lateRecoveredLoaded) return;
        try {
            Context context = getContext();
            if (context == null) return;
            SharedPreferences.Editor editor = context
                    .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit();
            if (lateRecovered.isEmpty()) {
                editor.remove(PREF_LATE_RECOVERED);
            } else {
                StringBuilder joined = new StringBuilder();
                for (RecoveredEntry entry : lateRecovered) {
                    if (joined.length() > 0) joined.append(',');
                    joined.append(entry.id).append(':').append(entry.sku);
                }
                editor.putString(PREF_LATE_RECOVERED, joined.toString());
            }
            if (!editor.commit()) {
                Log.e(TAG, "lateRecovered persist failed");
            }
        } catch (Throwable t) {
            Log.e(TAG, "lateRecovered persist failed", t);
        }
    }

    /// Records coins Bazaar confirmed consumed but JS has not acked
    /// yet, durably, BEFORE anything reports them, and returns the
    /// entry's unique id (null for a non-consumable, which never
    /// gets an entry: pro/packs stay owned in Bazaar and restore
    /// re-reports them idempotently).
    private String addLateRecovered(String sku) {
        if (sku == null || !CONSUMABLES.contains(sku)) return null;
        synchronized (lock) {
            ensureLateRecoveredLoadedLocked();
            String id = newEntryIdLocked();
            lateRecovered.add(new RecoveredEntry(id, sku));
            persistLateRecoveredLocked();
            return id;
        }
    }

    /// Drains exactly the entries JS acked (it granted those coins
    /// and recorded the ids in its save), durably, and returns how
    /// many entries remain un-acked. Unknown ids match nothing, so
    /// acking twice — or acking an entry a previous ack already
    /// drained — is a harmless no-op. Entries JS has not acked are
    /// untouched and will be delivered again by the next restore.
    private int removeAckedLateRecovered(List<String> ids) {
        synchronized (lock) {
            ensureLateRecoveredLoadedLocked();
            if (ids != null && !ids.isEmpty()) {
                Iterator<RecoveredEntry> it = lateRecovered.iterator();
                while (it.hasNext()) {
                    if (ids.contains(it.next().id)) it.remove();
                }
                persistLateRecoveredLocked();
            }
            return lateRecovered.size();
        }
    }

    private boolean isPackageUsable(String packageName) {
        try {
            Context context = getContext();
            if (context == null) return false;
            return context.getPackageManager()
                    .getApplicationInfo(packageName, 0).enabled;
        } catch (Throwable t) {
            return false;
        }
    }

    /// True only when Poolakey can actually reach Bazaar billing: the
    /// Bazaar app is installed/enabled AND its billing service resolves.
    /// Anything else means connect/purchase would run against a missing
    /// or broken Bazaar, so callers must not touch the SDK. Package
    /// visibility for this query comes from the <queries> block in
    /// Poolakey's own manifest.
    private boolean isBazaarBillingReachable() {
        try {
            if (!isPackageUsable(BAZAAR_PACKAGE)) return false;
            Context context = getContext();
            if (context == null) return false;
            Intent bind = new Intent(BAZAAR_BIND_ACTION);
            bind.setPackage(BAZAAR_PACKAGE);
            List<ResolveInfo> services =
                    context.getPackageManager().queryIntentServices(bind, 0);
            return services != null && !services.isEmpty();
        } catch (Throwable t) {
            Log.e(TAG, "Bazaar reachability check failed", t);
            return false;
        }
    }

    // ------------------------------------------------- SDK thread guard
    //
    // Poolakey does its service work on its own threads; an uncaught
    // throw there kills the whole process — a force-close no try/catch
    // here can reach. This guard swallows ONLY background-thread
    // exceptions whose stack runs through Poolakey, answers the
    // purchase that was actually running 'error' (one merely queued
    // behind a restore is left to start normally) and resets the
    // connection so the next attempt starts clean. Everything else,
    // including every main-thread
    // exception, goes to the previous handler unchanged.
    private static volatile boolean sdkGuardInstalled = false;
    private static volatile RakhtkanBazaarBillingPlugin sdkGuardOwner;

    private void installSdkThreadGuard() {
        sdkGuardOwner = this;
        if (sdkGuardInstalled) return;
        synchronized (RakhtkanBazaarBillingPlugin.class) {
            if (sdkGuardInstalled) return;
            Thread.UncaughtExceptionHandler previous =
                    Thread.getDefaultUncaughtExceptionHandler();
            Thread.setDefaultUncaughtExceptionHandler((thread, error) -> {
                if (thread != Looper.getMainLooper().getThread()
                        && isSdkCrash(error)) {
                    Log.e(TAG, "swallowed Poolakey background crash", error);
                    RakhtkanBazaarBillingPlugin owner = sdkGuardOwner;
                    if (owner != null) owner.onSdkBackgroundCrash();
                    return;
                }
                if (previous != null) {
                    previous.uncaughtException(thread, error);
                }
            });
            sdkGuardInstalled = true;
        }
    }

    private static boolean isSdkCrash(Throwable error) {
        for (Throwable t = error; t != null; t = t.getCause()) {
            for (StackTraceElement frame : t.getStackTrace()) {
                if (frame.getClassName().startsWith("ir.cafebazaar.poolakey")) {
                    return true;
                }
            }
        }
        return false;
    }

    private void onSdkBackgroundCrash() {
        // Snapshot BEFORE anything frees the slot: aborting the restore
        // below starts the next queued operation at once, so afterwards
        // a purchase that was merely queued behind that restore would
        // look like the crashed one and get answered 'error' while its
        // payment sheet opens. Only a purchase whose operation was
        // already running when Poolakey died is answered here; a queued
        // purchase keeps its own answer from its own start.
        long crashedPurchaseId;
        synchronized (lock) {
            crashedPurchaseId = pendingPurchaseCall != null
                    && pendingPurchaseOperationId != 0
                    && pendingPurchaseOperationId == runningOperationId
                    ? pendingPurchaseOperationId : 0;
        }
        Connection deadConnection;
        List<ConnectCallback> waiting;
        synchronized (lock) {
            deadConnection = connection;
            connection = null;
            payment = null;
            connected = false;
            connecting = false;
            connectGeneration++;
            waiting = new ArrayList<>(waitingForConnect);
            waitingForConnect.clear();
        }
        for (ConnectCallback callback : waiting) {
            runOnUi(() -> {
                try {
                    callback.onConnect(false);
                } catch (Throwable t) {
                    Log.e(TAG, "connect waiter failed after SDK crash", t);
                }
            });
        }
        if (deadConnection != null) {
            try {
                deadConnection.disconnect();
            } catch (Throwable ignored) {
                // Disconnecting after a crash must not crash us again.
            }
        }
        // Free a restore stuck behind the crashed SDK thread now, not
        // at its 60s timeout. No-op if that restore already answered.
        Runnable abort;
        synchronized (lock) {
            abort = pendingRestoreAbort;
            pendingRestoreAbort = null;
        }
        if (abort != null) {
            try {
                abort.run();
            } catch (Throwable t) {
                Log.e(TAG, "restore abort after SDK crash failed", t);
            }
        }
        if (crashedPurchaseId != 0) {
            finishPendingPurchase("error", crashedPurchaseId);
        }
    }

    /// Runs operations one at a time, in arrival order. The caller
    /// reserves operationId (under lock, from nextOperationId) before
    /// enqueueing, so the operation's identity is known before it can
    /// possibly start.
    private void enqueueOperation(long operationId, Runnable operation) {
        QueuedOperation queued = new QueuedOperation(operationId, operation);
        synchronized (lock) {
            if (operationBusy) {
                operationQueue.add(queued);
                return;
            }
            operationBusy = true;
            runningOperationId = operationId;
        }
        runOperation(queued);
    }

    private void runOperation(QueuedOperation operation) {
        try {
            operation.body.run();
        } catch (Throwable t) {
            Log.e(TAG, "operation failed", t);
            // If this operation was the pending purchase, answer it
            // 'error' (which also releases the slot); for any other
            // operation the id check makes this a no-op and the slot
            // is freed directly. Either way exactly once.
            finishPendingPurchase("error", operation.id);
            finishOperation(operation.id);
        }
    }

    /// Frees the slot for exactly the operation that holds it, exactly
    /// once. A stale or repeated finish (its id no longer running) is
    /// a no-op: it must not start the next operation a second time or
    /// mark the slot free while another operation is running.
    private void finishOperation(long operationId) {
        QueuedOperation next;
        synchronized (lock) {
            if (operationId == 0 || runningOperationId != operationId) return;
            next = operationQueue.poll();
            if (next == null) {
                runningOperationId = 0;
                operationBusy = false;
                return;
            }
            runningOperationId = next.id;
        }
        runOperation(next);
    }

    /// Runs `callback` once connected to Bazaar's billing service, with
    /// ok=false when connecting failed or timed out. A failed connect is
    /// fully reset, so the next purchase retries from scratch instead of
    /// reusing a broken connection.
    private void ensureConnected(ConnectCallback callback) {
        // A connection that succeeded earlier proves nothing now: Bazaar
        // may have been removed/disabled mid-session, and a queued
        // purchase must not slip past the reachability gate on a stale ok.
        boolean staleConnection;
        synchronized (lock) {
            staleConnection = connected && payment != null && connection != null
                    && connection.getState() == ConnectionState.Connected.INSTANCE;
        }
        if (staleConnection && !isBazaarBillingReachable()) {
            Connection deadConnection;
            synchronized (lock) {
                deadConnection = connection;
                connection = null;
                payment = null;
                connected = false;
                connectGeneration++;
            }
            if (deadConnection != null) {
                try {
                    deadConnection.disconnect();
                } catch (Throwable ignored) {
                    // Disconnecting a stale connection must not crash us.
                }
            }
            runOnUi(() -> callback.onConnect(false));
            return;
        }
        final int generation;
        synchronized (lock) {
            if (connected && payment != null && connection != null
                    && connection.getState() == ConnectionState.Connected.INSTANCE) {
                runOnUi(() -> callback.onConnect(true));
                return;
            }
            waitingForConnect.add(callback);
            if (connecting) return;
            connecting = true;
            connected = false;
            generation = ++connectGeneration;
        }
        Runnable timeout = () -> completeConnect(generation, false, "connect timed out");
        mainHandler.postDelayed(timeout, CONNECT_TIMEOUT_MS);
        try {
            // Re-check at connect time (Bazaar may have been removed
            // since the purchase/restore gate): never let Poolakey
            // connect against a missing/broken Bazaar.
            if (!isBazaarBillingReachable()) {
                mainHandler.removeCallbacks(timeout);
                completeConnect(generation, false, "Bazaar billing not reachable");
                return;
            }
            Context context = getContext();
            if (context == null) {
                mainHandler.removeCallbacks(timeout);
                completeConnect(generation, false, "no context");
                return;
            }
            Payment newPayment = new Payment(
                    context,
                    new PaymentConfiguration(
                            new SecurityCheck.Enable(BAZAAR_RSA_PUBLIC_KEY.trim())));
            Connection newConnection = newPayment.connect(cb -> {
                cb.connectionSucceed(() -> {
                    mainHandler.removeCallbacks(timeout);
                    completeConnect(generation, true, "connected");
                    return Unit.INSTANCE;
                });
                cb.connectionFailed(throwable -> {
                    mainHandler.removeCallbacks(timeout);
                    completeConnect(generation, false,
                            throwable == null ? "connect failed" : String.valueOf(throwable));
                    return Unit.INSTANCE;
                });
                cb.disconnected(() -> {
                    synchronized (lock) {
                        connected = false;
                    }
                    return Unit.INSTANCE;
                });
                return Unit.INSTANCE;
            });
            synchronized (lock) {
                payment = newPayment;
                connection = newConnection;
            }
        } catch (Throwable t) {
            Log.e(TAG, "billing connect threw", t);
            mainHandler.removeCallbacks(timeout);
            completeConnect(generation, false, "connect threw");
        }
    }

    private void completeConnect(int generation, boolean ok, String message) {
        List<ConnectCallback> waiting;
        Connection deadConnection = null;
        synchronized (lock) {
            if (generation != connectGeneration || !connecting) return; // stale
            connecting = false;
            connected = ok;
            if (!ok) {
                deadConnection = connection;
                connection = null;
                payment = null;
            }
            waiting = new ArrayList<>(waitingForConnect);
            waitingForConnect.clear();
        }
        if (!ok) {
            Log.e(TAG, "billing connect failed: " + message);
            if (deadConnection != null) {
                try {
                    deadConnection.disconnect();
                } catch (Throwable ignored) {
                    // Disconnecting a half-open connection must not crash us.
                }
            }
        }
        for (ConnectCallback callback : waiting) {
            runOnUi(() -> {
                try {
                    callback.onConnect(ok);
                } catch (Throwable t) {
                    Log.e(TAG, "connect waiter failed", t);
                }
            });
        }
    }

    private void armPurchaseTimeout(long operationId) {
        Runnable timeout = () -> {
            Log.e(TAG, "purchase timed out");
            // A payment completed after this is recovered by restore()
            // on the next launch; freeing the slot beats hanging forever.
            finishPendingPurchase("error", operationId);
        };
        Runnable previous;
        synchronized (lock) {
            // Only the purchase still pending and running may arm (or
            // disarm) a timeout; a stale arming must not cancel a
            // newer purchase's timeout.
            if (pendingPurchaseCall == null
                    || pendingPurchaseOperationId != operationId
                    || runningOperationId != operationId) {
                return;
            }
            previous = purchaseTimeout;
            purchaseTimeout = timeout;
        }
        if (previous != null) mainHandler.removeCallbacks(previous);
        mainHandler.postDelayed(timeout, PURCHASE_TIMEOUT_MS);
    }

    private void disarmPurchaseTimeout() {
        Runnable timeout;
        synchronized (lock) {
            timeout = purchaseTimeout;
            purchaseTimeout = null;
        }
        if (timeout != null) mainHandler.removeCallbacks(timeout);
    }

    /// Answers the pending purchase only if it is the operation the
    /// caller means (expectedOperationId; 0 = not enqueued yet). A
    /// stale callback for an already-answered purchase is a no-op and
    /// can neither answer a newer purchase nor free its slot. The
    /// slot is released only when this purchase's operation is the
    /// one actually running; a purchase answered before its operation
    /// started is dropped from the queue instead, so its sheet never
    /// opens after the answer and the running operation keeps its
    /// slot. Returns true only when this call claimed the purchase
    /// AND the answer actually resolved to JS; false when the
    /// purchase was already answered by someone else (timeout, crash
    /// guard) or the resolve itself failed. A coin 'ok' also carries
    /// the entryId of the lateRecovered entry persisted before this
    /// resolve: JS grants, records the id in the same save and acks
    /// it, and until that ack the entry stays persisted — so a false
    /// return, or the process dying right after a true one, still
    /// leaves the coins deliverable by the next restore.
    private boolean finishPendingPurchase(String status, long expectedOperationId) {
        return finishPendingPurchase(status, expectedOperationId, null);
    }

    private boolean finishPendingPurchase(String status, long expectedOperationId,
                                          String entryId) {
        PluginCall call;
        long releaseOperationId = 0;
        synchronized (lock) {
            if (pendingPurchaseCall == null) return false;
            if (pendingPurchaseOperationId != expectedOperationId) return false;
            call = pendingPurchaseCall;
            long operationId = pendingPurchaseOperationId;
            pendingPurchaseCall = null;
            pendingPurchaseSku = null;
            pendingPurchaseOperationId = 0;
            if (operationId != 0) {
                if (operationId == runningOperationId) {
                    releaseOperationId = operationId;
                } else {
                    Iterator<QueuedOperation> queued = operationQueue.iterator();
                    while (queued.hasNext()) {
                        if (queued.next().id == operationId) queued.remove();
                    }
                }
            }
        }
        disarmPurchaseTimeout();
        boolean delivered = false;
        try {
            JSObject result = new JSObject();
            result.put("status", status);
            if (entryId != null) result.put("entryId", entryId);
            call.resolve(result);
            delivered = true;
        } catch (Throwable t) {
            Log.e(TAG, "purchase resolve failed", t);
            safeReject(call, "purchase failed");
        }
        if (releaseOperationId != 0) finishOperation(releaseOperationId);
        return delivered;
    }

    private static JSArray toJsArray(List<String> values) {
        JSArray array = new JSArray();
        for (String value : values) array.put(value);
        return array;
    }

    /// Recovered entries as JS sees them: [{ id, productId }, ...].
    /// The id is what JS records in its save for dedup and acks back
    /// through ackRecovered once the coins are granted.
    private static JSArray toJsRecoveredArray(List<RecoveredEntry> entries) {
        JSArray array = new JSArray();
        for (RecoveredEntry entry : entries) {
            JSObject item = new JSObject();
            item.put("id", entry.id);
            item.put("productId", entry.sku);
            array.put(item);
        }
        return array;
    }

    private void runOnUi(Runnable runnable) {
        try {
            Activity activity = getActivity();
            if (activity != null) {
                activity.runOnUiThread(runnable);
            } else {
                mainHandler.post(runnable);
            }
        } catch (Throwable t) {
            Log.e(TAG, "runOnUi failed", t);
            mainHandler.post(runnable);
        }
    }

    private void safeReject(PluginCall call, String message) {
        try {
            call.reject(message);
        } catch (Throwable t) {
            Log.e(TAG, "reject failed", t);
        }
    }
}
