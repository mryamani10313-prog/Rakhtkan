// Myket Billing bridge for رختکن فوتبالیستا.
//
// A Capacitor plugin wrapping the official Myket Billing Client SDK
// (ir.myket:billing:2.3). It is the only native code in the game: the web
// game never talks to Myket directly, it talks to this plugin through the
// small JS bridge in src/billingBridge.js, which in turn speaks the seam in
// src/payments.js (window.RakhtkanBilling + window.rakhtkanBillingResult).
//
// Rules this plugin never breaks:
//   - Nothing is reported 'ok' unless Myket itself reports a successful
//     purchase (result.isSuccess() and purchase state 0 = purchased).
//   - A cancelled purchase reports 'cancel' and grants nothing.
//   - A failed purchase reports 'error' and grants nothing.
//   - Coins (consumables) are consumed with consumeAsync BEFORE 'ok' is
//     reported, so the web game only grants coins Myket has already
//     consumed — a coin purchase can therefore be bought again, and a
//     crash between payment and grant is recovered by restore().
//   - Pro and the packs (non-consumables) are never consumed: consuming
//     one would delete the player's ownership in Myket.
//   - The developer payload is a fixed string, checked on every result,
//     so a purchase recorded for another purpose cannot slip through.
//   - NOTHING in here may crash the game (0.2.5, after the Myket review
//     force-close on tapping «خرید سکه»). The SDK throws from places a
//     plain try/catch around launchPurchaseFlow cannot reach: setup and
//     purchase callbacks run later on other threads, launchBuyIntent can
//     throw RemoteException, the web-payment fallback throws
//     IllegalStateException when its init has not finished and opens a
//     Chrome custom tab that crashes when Chrome is absent/disabled.
//     So every entry point and every callback here catches Throwable and
//     answers 'error'/'unavailable' instead, operations are serialized
//     (restore and purchase never overlap inside the SDK), setup and
//     purchase have timeouts, and a purchase is refused up front with
//     'unavailable' when neither Myket nor Chrome is usable.
//
// The RSA public key below is a PUBLIC key: it ships in the app on purpose
// (Myket verifies purchase signatures against it) and is not a secret.

package __PACKAGE__;

import android.app.Activity;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import ir.myket.billingclient.IabHelper;
import ir.myket.billingclient.util.IabResult;
import ir.myket.billingclient.util.Inventory;
import ir.myket.billingclient.util.Purchase;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Queue;

@CapacitorPlugin(name = "RakhtkanBilling")
public class RakhtkanBillingPlugin extends Plugin {

    private static final String TAG = "RakhtkanBilling";

    // Public key from the Myket developer panel (مدیریت برنامه → محصولات
    // درون‌برنامه‌ای → کلید عمومی). Public by design; see the header note.
    private static final String PUBLIC_KEY =
            "MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDJRsYLCcHpRI4UybVb706ABHPsXIXArtZrF24cY2FhyKTivink2IXj5pZh58VQKDUpliLxQvdIBRcCVE/w6R/zmfv+UWe/F/dkHQkR/VjrE4jOGtiaG9E6W2fxshnltk3s1WAfELmC3Xg0dfCRzzvm8ioZFmufllicn5hbDSCYUHwIDAQAB";

    private static final String DEVELOPER_PAYLOAD = "rakhtkan-v1";
    private static final String MYKET_PACKAGE = "ir.mservices.market";
    private static final String CHROME_PACKAGE = "com.android.chrome";

    // Must match the SKUs created in the Myket panel, exactly (case-sensitive).
    private static final List<String> SKUS = Arrays.asList(
            "pro", "coins-500", "coins-1500", "coins-4000", "pack-striker", "pack-party");
    private static final List<String> CONSUMABLES = Arrays.asList(
            "coins-500", "coins-1500", "coins-4000");

    // Myket billing response codes for a user-cancelled payment sheet:
    // 1 is the classic IAB code, -1005 is what billing 2.3 actually sends
    // ("User canceled." in IAB.onReceiveResult).
    private static final int RESPONSE_USER_CANCELED = 1;
    private static final int RESPONSE_USER_CANCELED_SDK = -1005;
    // Purchase state reported by Myket for a completed purchase.
    private static final int PURCHASE_STATE_PURCHASED = 0;

    private static final long SETUP_TIMEOUT_MS = 20_000;
    private static final long PURCHASE_TIMEOUT_MS = 300_000;
    private static final long RESTORE_TIMEOUT_MS = 60_000;

    private final Object lock = new Object();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private IabHelper helper;
    private boolean setupDone = false;
    private boolean setupStarted = false;
    private int setupGeneration = 0;
    private final List<SetupCallback> waitingForSetup = new ArrayList<>();

    // One SDK operation at a time (restore query/consume chain or one
    // purchase). Extra work waits in this queue instead of colliding
    // inside the SDK, whose async-operation flag errors or throws.
    private boolean operationBusy = false;
    private final Queue<Runnable> operationQueue = new ArrayDeque<>();

    // One purchase at a time: the store sheet already blocks double taps,
    // and the JS seam holds a single callback per purchase.
    private PluginCall pendingPurchaseCall;
    private String pendingPurchaseSku;
    private Runnable purchaseTimeout;
    private boolean purchaseHoldsOperation = false;

    private interface SetupCallback {
        void onSetup(boolean ok);
    }

    /// The JS bridge pings this on load to learn whether the native plugin
    /// is present; it never touches billing, so it is safe to call any time.
    @PluginMethod
    public void ping(PluginCall call) {
        try {
            JSObject result = new JSObject();
            result.put("ok", true);
            result.put("store", "myket");
            call.resolve(result);
        } catch (Throwable t) {
            Log.e(TAG, "ping failed", t);
            safeReject(call, "ping failed");
        }
    }

    /// Starts the Myket payment sheet for one product. Resolves with
    /// { status: 'ok' | 'cancel' | 'error' | 'unavailable' }. The call is
    /// kept alive until Myket answers, which can take a while (the user
    /// is in the sheet). It never throws and never crashes the game.
    @PluginMethod
    public void purchase(PluginCall call) {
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
            }
            call.setKeepAlive(true);
            // Neither Myket nor Chrome usable: the SDK would fall back to
            // web payment and crash opening its hardcoded-Chrome custom
            // tab. Refuse politely instead; JS shows a Persian message.
            if (!isPackageUsable(MYKET_PACKAGE) && !isPackageUsable(CHROME_PACKAGE)) {
                finishPendingPurchase("unavailable");
                return;
            }
            synchronized (lock) {
                purchaseHoldsOperation = true;
            }
            enqueueOperation(() -> startPurchase(sku));
        } catch (Throwable t) {
            Log.e(TAG, "purchase failed", t);
            finishPendingPurchase("error");
        }
    }

    private void startPurchase(String sku) {
        ensureSetup(ok -> {
            try {
                Activity activity = getActivity();
                IabHelper currentHelper;
                synchronized (lock) {
                    currentHelper = helper;
                }
                if (!ok || currentHelper == null || activity == null
                        || activity.isFinishing() || activity.isDestroyed()) {
                    finishPendingPurchase("error");
                    return;
                }
                armPurchaseTimeout();
                runOnUi(() -> {
                    try {
                        currentHelper.launchPurchaseFlow(activity, sku,
                                (result, purchase) -> onPurchaseFinished(result, purchase),
                                DEVELOPER_PAYLOAD);
                    } catch (Throwable t) {
                        Log.e(TAG, "launchPurchaseFlow failed", t);
                        finishPendingPurchase("error");
                    }
                });
            } catch (Throwable t) {
                Log.e(TAG, "startPurchase failed", t);
                finishPendingPurchase("error");
            }
        });
    }

    /// Reports what Myket already knows: non-consumables the player owns
    /// (pro, packs) and consumable purchases that were paid for but never
    /// consumed — for example the app closed during a coin purchase. The
    /// consumables are consumed here and returned as `recovered`, so the
    /// web game can grant them exactly once. Resolves with
    /// { owned: [...], recovered: [...] }. Never throws.
    @PluginMethod
    public void restore(PluginCall call) {
        try {
            call.setKeepAlive(true);
            enqueueOperation(() -> startRestore(call));
        } catch (Throwable t) {
            Log.e(TAG, "restore failed", t);
            safeReject(call, "restore failed");
        }
    }

    private void startRestore(PluginCall call) {
        // Answer exactly once, whatever the SDK does, and always free the
        // operation slot so a later purchase is never stuck behind us.
        final boolean[] answered = {false};
        Runnable timeout = () -> {
            synchronized (lock) {
                if (answered[0]) return;
                answered[0] = true;
            }
            Log.e(TAG, "restore timed out");
            safeReject(call, "inventory query timed out");
            finishOperation();
        };
        mainHandler.postDelayed(timeout, RESTORE_TIMEOUT_MS);
        ensureSetup(ok -> {
            try {
                IabHelper currentHelper;
                synchronized (lock) {
                    currentHelper = helper;
                }
                if (!ok || currentHelper == null) {
                    synchronized (lock) {
                        if (answered[0]) return;
                        answered[0] = true;
                    }
                    mainHandler.removeCallbacks(timeout);
                    safeReject(call, "billing setup failed");
                    finishOperation();
                    return;
                }
                currentHelper.queryInventoryAsync(true, SKUS, (result, inventory) -> {
                    try {
                        onRestoreFinished(call, result, inventory, answered, timeout);
                    } catch (Throwable t) {
                        Log.e(TAG, "onRestoreFinished failed", t);
                        synchronized (lock) {
                            if (answered[0]) return;
                            answered[0] = true;
                        }
                        mainHandler.removeCallbacks(timeout);
                        safeReject(call, "inventory query failed");
                        finishOperation();
                    }
                });
            } catch (Throwable t) {
                Log.e(TAG, "queryInventoryAsync failed", t);
                synchronized (lock) {
                    if (answered[0]) return;
                    answered[0] = true;
                }
                mainHandler.removeCallbacks(timeout);
                safeReject(call, "inventory query failed");
                finishOperation();
            }
        });
    }

    // ------------------------------------------------------------ internals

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

    /// Runs operations one at a time, in arrival order.
    private void enqueueOperation(Runnable operation) {
        synchronized (lock) {
            if (operationBusy) {
                operationQueue.add(operation);
                return;
            }
            operationBusy = true;
        }
        runOperation(operation);
    }

    private void runOperation(Runnable operation) {
        try {
            operation.run();
        } catch (Throwable t) {
            Log.e(TAG, "operation failed", t);
            finishOperation();
        }
    }

    private void finishOperation() {
        Runnable next;
        synchronized (lock) {
            next = operationQueue.poll();
            if (next == null) operationBusy = false;
        }
        if (next != null) runOperation(next);
    }

    /// Runs `callback` once the billing service is connected, with
    /// ok=false when setup failed or timed out — jobs never run against a
    /// null/dead helper. A failed setup is fully reset, so the next
    /// purchase retries from scratch instead of reusing a broken helper.
    private void ensureSetup(SetupCallback callback) {
        final int generation;
        synchronized (lock) {
            if (setupDone && helper != null) {
                runOnUi(() -> callback.onSetup(true));
                return;
            }
            waitingForSetup.add(callback);
            if (setupStarted) return;
            setupStarted = true;
            generation = ++setupGeneration;
        }
        Runnable timeout = () -> completeSetup(generation, false, "setup timed out");
        mainHandler.postDelayed(timeout, SETUP_TIMEOUT_MS);
        try {
            Context context = getContext();
            if (context == null) {
                mainHandler.removeCallbacks(timeout);
                completeSetup(generation, false, "no context");
                return;
            }
            IabHelper newHelper = new IabHelper(context, PUBLIC_KEY);
            newHelper.enableDebugLogging(false, TAG);
            synchronized (lock) {
                helper = newHelper;
            }
            newHelper.startSetup(result -> {
                mainHandler.removeCallbacks(timeout);
                try {
                    boolean ok = result != null && result.isSuccess();
                    completeSetup(generation, ok,
                            result == null ? "null setup result" : result.getMessage());
                } catch (Throwable t) {
                    Log.e(TAG, "setup callback failed", t);
                    completeSetup(generation, false, "setup callback threw");
                }
            });
        } catch (Throwable t) {
            Log.e(TAG, "billing setup threw", t);
            mainHandler.removeCallbacks(timeout);
            completeSetup(generation, false, "setup threw");
        }
    }

    private void completeSetup(int generation, boolean ok, String message) {
        List<SetupCallback> waiting;
        IabHelper deadHelper = null;
        synchronized (lock) {
            if (generation != setupGeneration || !setupStarted) return; // stale
            setupStarted = false;
            setupDone = ok;
            if (!ok) {
                deadHelper = helper;
                helper = null;
            }
            waiting = new ArrayList<>(waitingForSetup);
            waitingForSetup.clear();
        }
        if (!ok) {
            Log.e(TAG, "billing setup failed: " + message);
            if (deadHelper != null) {
                try {
                    deadHelper.dispose();
                } catch (Throwable ignored) {
                    // Disposing a half-connected helper must not crash us.
                }
            }
        }
        for (SetupCallback callback : waiting) {
            runOnUi(() -> {
                try {
                    callback.onSetup(ok);
                } catch (Throwable t) {
                    Log.e(TAG, "setup waiter failed", t);
                }
            });
        }
    }

    private void armPurchaseTimeout() {
        disarmPurchaseTimeout();
        Runnable timeout = () -> {
            Log.e(TAG, "purchase timed out");
            // A payment completed after this is recovered by restore()
            // on the next launch; freeing the slot beats hanging forever.
            finishPendingPurchase("error");
        };
        synchronized (lock) {
            purchaseTimeout = timeout;
        }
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

    private void onPurchaseFinished(IabResult result, Purchase purchase) {
        try {
            String sku;
            synchronized (lock) {
                sku = pendingPurchaseSku;
            }
            if (sku == null) return; // already answered (e.g. timed out)
            if (result == null || result.isFailure() || purchase == null) {
                int response = result == null ? -1 : result.getResponse();
                String status = (response == RESPONSE_USER_CANCELED
                        || response == RESPONSE_USER_CANCELED_SDK) ? "cancel" : "error";
                if (result != null) Log.i(TAG, "purchase ended: " + result.getMessage());
                finishPendingPurchase(status);
                return;
            }
            if (!sku.equals(purchase.getSku())) {
                Log.e(TAG, "purchase sku mismatch: " + purchase.getSku());
                finishPendingPurchase("error");
                return;
            }
            if (!DEVELOPER_PAYLOAD.equals(purchase.getDeveloperPayload())) {
                Log.e(TAG, "developer payload mismatch, ignoring purchase");
                finishPendingPurchase("error");
                return;
            }
            if (purchase.getPurchaseState() != PURCHASE_STATE_PURCHASED) {
                Log.e(TAG, "purchase not in purchased state: " + purchase.getPurchaseState());
                finishPendingPurchase("error");
                return;
            }
            if (CONSUMABLES.contains(purchase.getSku())) {
                // Coins first: only after Myket confirms the consume does
                // the game grant them (see the header note).
                IabHelper currentHelper;
                synchronized (lock) {
                    currentHelper = helper;
                }
                if (currentHelper == null) {
                    finishPendingPurchase("error");
                    return;
                }
                currentHelper.consumeAsync(purchase, (consumed, consumeResult) -> {
                    try {
                        if (consumeResult != null && consumeResult.isSuccess()) {
                            finishPendingPurchase("ok");
                        } else {
                            Log.e(TAG, "consume failed: "
                                    + (consumeResult == null ? "null" : consumeResult.getMessage()));
                            finishPendingPurchase("error");
                        }
                    } catch (Throwable t) {
                        Log.e(TAG, "consume callback failed", t);
                        finishPendingPurchase("error");
                    }
                });
            } else {
                // Pro and packs stay owned in Myket; never consume them.
                finishPendingPurchase("ok");
            }
        } catch (Throwable t) {
            Log.e(TAG, "onPurchaseFinished failed", t);
            finishPendingPurchase("error");
        }
    }

    private void onRestoreFinished(PluginCall call, IabResult result, Inventory inventory,
                                   boolean[] answered, Runnable timeout) {
        if (result == null || result.isFailure() || inventory == null) {
            synchronized (lock) {
                if (answered[0]) return;
                answered[0] = true;
            }
            mainHandler.removeCallbacks(timeout);
            safeReject(call, "inventory query failed: "
                    + (result == null ? "?" : result.getMessage()));
            finishOperation();
            return;
        }
        List<String> owned = new ArrayList<>();
        List<Purchase> toConsume = new ArrayList<>();
        for (String sku : SKUS) {
            Purchase purchase = inventory.getPurchase(sku);
            if (purchase == null) continue;
            if (!DEVELOPER_PAYLOAD.equals(purchase.getDeveloperPayload())) continue;
            if (purchase.getPurchaseState() != PURCHASE_STATE_PURCHASED) continue;
            if (CONSUMABLES.contains(sku)) {
                toConsume.add(purchase);
            } else {
                owned.add(sku);
            }
        }
        if (toConsume.isEmpty()) {
            resolveRestore(call, owned, new ArrayList<>(), answered, timeout);
            return;
        }
        // Consume the stranded coin purchases one by one, then report only
        // the ones Myket confirmed as consumed.
        List<String> recovered = new ArrayList<>();
        consumeNext(call, owned, toConsume, recovered, 0, answered, timeout);
    }

    private void consumeNext(PluginCall call, List<String> owned,
                             List<Purchase> toConsume, List<String> recovered, int index,
                             boolean[] answered, Runnable timeout) {
        if (index >= toConsume.size()) {
            resolveRestore(call, owned, recovered, answered, timeout);
            return;
        }
        Purchase purchase = toConsume.get(index);
        IabHelper currentHelper;
        synchronized (lock) {
            currentHelper = helper;
        }
        if (currentHelper == null) {
            resolveRestore(call, owned, recovered, answered, timeout);
            return;
        }
        try {
            currentHelper.consumeAsync(purchase, (consumed, consumeResult) -> {
                try {
                    if (consumeResult != null && consumeResult.isSuccess()) {
                        recovered.add(purchase.getSku());
                    }
                } catch (Throwable t) {
                    Log.e(TAG, "restore consume callback failed", t);
                }
                consumeNext(call, owned, toConsume, recovered, index + 1, answered, timeout);
            });
        } catch (Throwable t) {
            Log.e(TAG, "restore consumeAsync failed", t);
            consumeNext(call, owned, toConsume, recovered, index + 1, answered, timeout);
        }
    }

    private void resolveRestore(PluginCall call, List<String> owned, List<String> recovered,
                                boolean[] answered, Runnable timeout) {
        synchronized (lock) {
            if (answered[0]) return;
            answered[0] = true;
        }
        mainHandler.removeCallbacks(timeout);
        try {
            JSObject result = new JSObject();
            result.put("owned", toJsArray(owned));
            result.put("recovered", toJsArray(recovered));
            call.resolve(result);
        } catch (Throwable t) {
            Log.e(TAG, "resolveRestore failed", t);
            safeReject(call, "restore failed");
        }
        finishOperation();
    }

    private static JSArray toJsArray(List<String> values) {
        JSArray array = new JSArray();
        for (String value : values) array.put(value);
        return array;
    }

    /// Answers the one pending purchase (if any) exactly once, frees the
    /// slot and lets the next queued operation run. Must be the only
    /// place a purchase call is resolved.
    private void finishPendingPurchase(String status) {
        PluginCall call;
        boolean releaseOperation;
        synchronized (lock) {
            call = pendingPurchaseCall;
            pendingPurchaseCall = null;
            pendingPurchaseSku = null;
            releaseOperation = purchaseHoldsOperation;
            purchaseHoldsOperation = false;
        }
        disarmPurchaseTimeout();
        if (call != null) {
            JSObject result = new JSObject();
            result.put("status", status);
            runOnUi(() -> {
                try {
                    call.resolve(result);
                } catch (Throwable t) {
                    Log.e(TAG, "purchase resolve failed", t);
                }
            });
            if (releaseOperation) finishOperation();
        }
    }

    private void safeReject(PluginCall call, String message) {
        try {
            call.reject(message);
        } catch (Throwable t) {
            Log.e(TAG, "reject failed", t);
        }
    }

    private void runOnUi(Runnable job) {
        try {
            Activity activity = getActivity();
            if (activity != null && !activity.isFinishing() && !activity.isDestroyed()) {
                activity.runOnUiThread(() -> {
                    try {
                        job.run();
                    } catch (Throwable t) {
                        Log.e(TAG, "ui job failed", t);
                    }
                });
            } else {
                mainHandler.post(() -> {
                    try {
                        job.run();
                    } catch (Throwable t) {
                        Log.e(TAG, "ui job failed", t);
                    }
                });
            }
        } catch (Throwable t) {
            Log.e(TAG, "runOnUi failed", t);
        }
    }
}
