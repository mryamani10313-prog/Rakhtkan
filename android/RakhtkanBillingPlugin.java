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
//     (restore and purchase never overlap inside the SDK), and setup and
//     purchase have timeouts.
//   - 0.2.8: the SDK web fallback is never entered at all. Bytecode of
//     billing 2.3 (read from our own 0.2.5 APK) shows startSetup picks
//     the web scenario whenever the Myket app is missing, and also when
//     the IPC service and the broadcast channel both fail; that scenario
//     ends in CustomTabLauncherActivity.onCreate calling
//     startActivityForResult on a hardcoded com.android.chrome custom
//     tab with NO try/catch — an unresolvable Chrome is an instant
//     force-close outside this plugin's call stack, and the 0.2.5 guard
//     (package enabled?) did not cover it. So setup only starts when
//     the Myket app is usable AND its billing service or broadcast
//     receiver actually resolves; otherwise purchase answers
//     'unavailable' (JS shows the Persian install message) and restore
//     answers empty, without touching the SDK. If Myket is present but
//     both in-app tiers fail at runtime, the SDK still falls to web —
//     but its init queries the same hardcoded-Chrome custom-tab intent
//     and reports setup failure gracefully when Chrome does not
//     resolve, so that path errors instead of crashing; only Chrome
//     vanishing between init and launch remains a (main-thread) crash
//     window. Removing CustomTabLauncherActivity from the manifest
//     would NOT close it: MyketWebPayment.startWebPayment$lambda$21
//     startActivity()s that explicit component on the main thread
//     (RequestExecutor postToMain) with no try/catch, so a removed
//     activity is itself an ActivityNotFoundException force-close.
//     A narrow uncaught-
//     exception guard also keeps SDK background threads (inventory /
//     consume, which catch only IabException inside the SDK) from
//     killing the process; main-thread exceptions are never swallowed.
//   - Every queued operation carries a generation id, and the slot is
//     freed only by the operation that actually holds it, exactly
//     once. A purchase merely queued behind the startup restore is
//     therefore never answered 'error' by that restore's SDK crash
//     while its own payment sheet opens: only a purchase already
//     running when the SDK died is answered, and a queued one keeps
//     its own answer from its own start.
//
// The RSA public key below is a PUBLIC key: it ships in the app on purpose
// (Myket verifies purchase signatures against it) and is not a secret.

package __PACKAGE__;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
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
import java.util.Iterator;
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
    // The SDK's tier-1 (IPC service) and tier-2 (broadcast) endpoints in
    // the Myket app, from the official docs / SDK 2.3 defaults. Setup is
    // only allowed when at least one of them resolves (see header note).
    private static final String MYKET_BIND_ACTION =
            "ir.mservices.market.InAppBillingService.BIND";
    private static final String MYKET_RECEIVER_CLASS =
            "ir.mservices.market.receivers.InAppBillingReceiver";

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
    // Every operation carries a generation id from enqueue to release,
    // and the slot is freed only by the operation that actually holds
    // it, exactly once: a queued operation can never be finished in
    // place of the one running ahead of it, and no finish path can
    // free the slot (or start the next operation) twice.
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

    // One purchase at a time: the store sheet already blocks double taps,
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
    // an SDK background crash frees the slot at once instead of leaving
    // it stuck until the restore timeout. No-op once restore answered.
    private Runnable pendingRestoreAbort;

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
    /// { status: 'ok' | 'cancel' | 'error' | 'unavailable' |
    /// 'unavailable-service' } ('unavailable' = Myket not installed or
    /// disabled, 'unavailable-service' = installed but its billing
    /// service/receiver does not resolve, so JS can say which). The
    /// call is kept alive until Myket answers, which can take a while
    /// (the user is in the sheet). It never throws and never crashes
    /// the game.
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
            // Myket app missing/disabled, or neither its billing service
            // nor its broadcast receiver resolves: the SDK would fall
            // back to web payment and can force-close opening its
            // hardcoded-Chrome custom tab (see header note). Never enter
            // the SDK in that state; JS shows a Persian install message.
            if (!isMyketBillingReachable()) {
                finishPendingPurchase(unavailableStatus(), 0);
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
    /// still holds the operation slot. A setup callback can arrive
    /// after its purchase was already answered (SDK crash, timeout)
    /// and a newer purchase is pending/running; such a stale callback
    /// must be a no-op, never arm a timeout or open the answered
    /// purchase's sheet.
    private boolean isPurchaseRunning(long operationId) {
        synchronized (lock) {
            return pendingPurchaseCall != null
                    && pendingPurchaseOperationId == operationId
                    && runningOperationId == operationId;
        }
    }

    private void startPurchase(String sku, long operationId) {
        ensureSetup(ok -> {
            try {
                if (!isPurchaseRunning(operationId)) return;
                Activity activity = getActivity();
                IabHelper currentHelper;
                synchronized (lock) {
                    currentHelper = helper;
                }
                if (!ok || currentHelper == null || activity == null
                        || activity.isFinishing() || activity.isDestroyed()) {
                    finishPendingPurchase("error", operationId);
                    return;
                }
                armPurchaseTimeout(operationId);
                runOnUi(() -> {
                    try {
                        if (!isPurchaseRunning(operationId)) return;
                        currentHelper.launchPurchaseFlow(activity, sku,
                                (result, purchase) ->
                                        onPurchaseFinished(result, purchase, operationId),
                                DEVELOPER_PAYLOAD);
                    } catch (Throwable t) {
                        Log.e(TAG, "launchPurchaseFlow failed", t);
                        finishPendingPurchase("error", operationId);
                    }
                });
            } catch (Throwable t) {
                Log.e(TAG, "startPurchase failed", t);
                finishPendingPurchase("error", operationId);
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
            installSdkThreadGuard();
            // Same gate as purchase: with no reachable Myket billing the
            // SDK must not even start setup (it would pick the web
            // scenario). Nothing can be owned without the Myket app, so
            // an empty restore is the honest answer.
            if (!isMyketBillingReachable()) {
                JSObject result = new JSObject();
                result.put("owned", new JSArray());
                result.put("recovered", new JSArray());
                call.resolve(result);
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

    private void startRestore(PluginCall call, long operationId) {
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
            finishOperation(operationId);
        };
        mainHandler.postDelayed(timeout, RESTORE_TIMEOUT_MS);
        synchronized (lock) {
            pendingRestoreAbort = () -> {
                synchronized (lock) {
                    if (answered[0]) return;
                    answered[0] = true;
                }
                mainHandler.removeCallbacks(timeout);
                safeReject(call, "inventory query failed");
                finishOperation(operationId);
            };
        }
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
                    finishOperation(operationId);
                    return;
                }
                currentHelper.queryInventoryAsync(true, SKUS, (result, inventory) -> {
                    try {
                        onRestoreFinished(call, result, inventory, answered, timeout, operationId);
                    } catch (Throwable t) {
                        Log.e(TAG, "onRestoreFinished failed", t);
                        synchronized (lock) {
                            if (answered[0]) return;
                            answered[0] = true;
                        }
                        mainHandler.removeCallbacks(timeout);
                        safeReject(call, "inventory query failed");
                        finishOperation(operationId);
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
                finishOperation(operationId);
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

    /// True only when the SDK can stay on its in-app tiers: the Myket
    /// app is installed/enabled AND its billing service or broadcast
    /// receiver actually resolves. Anything else means startSetup would
    /// fall through to the crash-prone web scenario (see header note),
    /// so callers must not touch the SDK. Package visibility for these
    /// queries comes from the <queries> block patch-billing.py injects.
    private boolean isMyketBillingReachable() {
        try {
            if (!isPackageUsable(MYKET_PACKAGE)) return false;
            Context context = getContext();
            if (context == null) return false;
            PackageManager pm = context.getPackageManager();
            Intent bind = new Intent(MYKET_BIND_ACTION);
            bind.setPackage(MYKET_PACKAGE);
            List<ResolveInfo> services = pm.queryIntentServices(bind, 0);
            if (services != null && !services.isEmpty()) return true;
            try {
                pm.getReceiverInfo(
                        new ComponentName(MYKET_PACKAGE, MYKET_RECEIVER_CLASS), 0);
                return true;
            } catch (Throwable ignored) {
                return false;
            }
        } catch (Throwable t) {
            Log.e(TAG, "Myket reachability check failed", t);
            return false;
        }
    }

    /// Which 'unavailable' this is, for an honest player message:
    /// Myket absent/disabled is 'unavailable' (install it); Myket
    /// present but neither billing endpoint resolving is
    /// 'unavailable-service' (open/update Myket, check connection).
    private String unavailableStatus() {
        return isPackageUsable(MYKET_PACKAGE) ? "unavailable-service" : "unavailable";
    }

    // ------------------------------------------------- SDK thread guard
    //
    // The SDK runs inventory/consume on its own threads and catches only
    // IabException there; any other throw (NPE, ClassCastException from
    // an unexpected RESPONSE_CODE type, ...) is uncaught and kills the
    // whole process — a force-close no try/catch here can reach. This
    // guard swallows ONLY background-thread exceptions whose stack runs
    // through the Myket SDK, answers any pending purchase 'error' and
    // resets setup so the next attempt starts clean. Everything else,
    // including every main-thread exception, goes to the previous
    // handler unchanged.
    private static volatile boolean sdkGuardInstalled = false;
    private static volatile RakhtkanBillingPlugin sdkGuardOwner;

    private void installSdkThreadGuard() {
        sdkGuardOwner = this;
        if (sdkGuardInstalled) return;
        synchronized (RakhtkanBillingPlugin.class) {
            if (sdkGuardInstalled) return;
            Thread.UncaughtExceptionHandler previous =
                    Thread.getDefaultUncaughtExceptionHandler();
            Thread.setDefaultUncaughtExceptionHandler((thread, error) -> {
                if (thread != Looper.getMainLooper().getThread()
                        && isSdkCrash(error)) {
                    Log.e(TAG, "swallowed Myket SDK background crash", error);
                    RakhtkanBillingPlugin owner = sdkGuardOwner;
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
                if (frame.getClassName().startsWith("ir.myket.billingclient")) {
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
        // already running when the SDK died is answered here; a queued
        // purchase keeps its own answer from its own start.
        long crashedPurchaseId;
        synchronized (lock) {
            crashedPurchaseId = pendingPurchaseCall != null
                    && pendingPurchaseOperationId != 0
                    && pendingPurchaseOperationId == runningOperationId
                    ? pendingPurchaseOperationId : 0;
        }
        IabHelper deadHelper;
        List<SetupCallback> waiting;
        synchronized (lock) {
            deadHelper = helper;
            helper = null;
            setupDone = false;
            setupStarted = false;
            setupGeneration++;
            waiting = new ArrayList<>(waitingForSetup);
            waitingForSetup.clear();
        }
        for (SetupCallback callback : waiting) {
            runOnUi(() -> {
                try {
                    callback.onSetup(false);
                } catch (Throwable t) {
                    Log.e(TAG, "setup waiter failed after SDK crash", t);
                }
            });
        }
        if (deadHelper != null) {
            try {
                deadHelper.dispose();
            } catch (Throwable ignored) {
                // Disposing after a crash must not crash us again.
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

    /// Runs `callback` once the billing service is connected, with
    /// ok=false when setup failed or timed out — jobs never run against a
    /// null/dead helper. A failed setup is fully reset, so the next
    /// purchase retries from scratch instead of reusing a broken helper.
    private void ensureSetup(SetupCallback callback) {
        // A setup that succeeded earlier proves nothing now: Myket may
        // have been removed/disabled mid-session, and a queued purchase
        // must not slip past the reachability gate on a stale ok.
        boolean staleSetup;
        synchronized (lock) {
            staleSetup = setupDone && helper != null;
        }
        if (staleSetup && !isMyketBillingReachable()) {
            IabHelper deadHelper;
            synchronized (lock) {
                deadHelper = helper;
                helper = null;
                setupDone = false;
                setupGeneration++;
            }
            if (deadHelper != null) {
                try {
                    deadHelper.dispose();
                } catch (Throwable ignored) {
                    // Disposing a stale helper must not crash us.
                }
            }
            runOnUi(() -> callback.onSetup(false));
            return;
        }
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
            // Re-check at setup time (Myket may have been removed since
            // the purchase/restore gate): never let startSetup pick the
            // web scenario.
            if (!isMyketBillingReachable()) {
                mainHandler.removeCallbacks(timeout);
                completeSetup(generation, false, "Myket billing not reachable");
                return;
            }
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

    private void onPurchaseFinished(IabResult result, Purchase purchase, long operationId) {
        try {
            String sku;
            synchronized (lock) {
                // A late result for an already-answered purchase must
                // never answer (or consume for) a newer pending one.
                if (pendingPurchaseOperationId != operationId) return;
                sku = pendingPurchaseSku;
            }
            if (sku == null) return; // already answered (e.g. timed out)
            if (result == null || result.isFailure() || purchase == null) {
                int response = result == null ? -1 : result.getResponse();
                String status = (response == RESPONSE_USER_CANCELED
                        || response == RESPONSE_USER_CANCELED_SDK) ? "cancel" : "error";
                if (result != null) Log.i(TAG, "purchase ended: " + result.getMessage());
                finishPendingPurchase(status, operationId);
                return;
            }
            if (!sku.equals(purchase.getSku())) {
                Log.e(TAG, "purchase sku mismatch: " + purchase.getSku());
                finishPendingPurchase("error", operationId);
                return;
            }
            if (!DEVELOPER_PAYLOAD.equals(purchase.getDeveloperPayload())) {
                Log.e(TAG, "developer payload mismatch, ignoring purchase");
                finishPendingPurchase("error", operationId);
                return;
            }
            if (purchase.getPurchaseState() != PURCHASE_STATE_PURCHASED) {
                Log.e(TAG, "purchase not in purchased state: " + purchase.getPurchaseState());
                finishPendingPurchase("error", operationId);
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
                    finishPendingPurchase("error", operationId);
                    return;
                }
                currentHelper.consumeAsync(purchase, (consumed, consumeResult) -> {
                    try {
                        if (consumeResult != null && consumeResult.isSuccess()) {
                            finishPendingPurchase("ok", operationId);
                        } else {
                            Log.e(TAG, "consume failed: "
                                    + (consumeResult == null ? "null" : consumeResult.getMessage()));
                            finishPendingPurchase("error", operationId);
                        }
                    } catch (Throwable t) {
                        Log.e(TAG, "consume callback failed", t);
                        finishPendingPurchase("error", operationId);
                    }
                });
            } else {
                // Pro and packs stay owned in Myket; never consume them.
                finishPendingPurchase("ok", operationId);
            }
        } catch (Throwable t) {
            Log.e(TAG, "onPurchaseFinished failed", t);
            finishPendingPurchase("error", operationId);
        }
    }

    private void onRestoreFinished(PluginCall call, IabResult result, Inventory inventory,
                                   boolean[] answered, Runnable timeout, long operationId) {
        // A late query result for a restore that already answered
        // (SDK-crash abort / timeout rejected it and freed the slot)
        // must consume NOTHING: the JS side will never hear
        // `recovered`, so the coins would be eaten unreported. Left
        // unconsumed, the next restore sees them and reports them.
        synchronized (lock) {
            if (answered[0]) return;
        }
        if (result == null || result.isFailure() || inventory == null) {
            synchronized (lock) {
                if (answered[0]) return;
                answered[0] = true;
            }
            mainHandler.removeCallbacks(timeout);
            safeReject(call, "inventory query failed: "
                    + (result == null ? "?" : result.getMessage()));
            finishOperation(operationId);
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
            resolveRestore(call, owned, new ArrayList<>(), answered, timeout, operationId);
            return;
        }
        // Consume the stranded coin purchases one by one, then report only
        // the ones Myket confirmed as consumed.
        List<String> recovered = new ArrayList<>();
        consumeNext(call, owned, toConsume, recovered, 0, answered, timeout, operationId);
    }

    private void consumeNext(PluginCall call, List<String> owned,
                             List<Purchase> toConsume, List<String> recovered, int index,
                             boolean[] answered, Runnable timeout, long operationId) {
        // Answered mid-chain (abort/timeout): stop consuming. The slot
        // was already freed by whoever answered; the rest stays
        // unconsumed for the next restore to report.
        synchronized (lock) {
            if (answered[0]) return;
        }
        if (index >= toConsume.size()) {
            resolveRestore(call, owned, recovered, answered, timeout, operationId);
            return;
        }
        Purchase purchase = toConsume.get(index);
        IabHelper currentHelper;
        synchronized (lock) {
            currentHelper = helper;
        }
        if (currentHelper == null) {
            resolveRestore(call, owned, recovered, answered, timeout, operationId);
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
                consumeNext(call, owned, toConsume, recovered, index + 1, answered, timeout, operationId);
            });
        } catch (Throwable t) {
            Log.e(TAG, "restore consumeAsync failed", t);
            consumeNext(call, owned, toConsume, recovered, index + 1, answered, timeout, operationId);
        }
    }

    private void resolveRestore(PluginCall call, List<String> owned, List<String> recovered,
                                boolean[] answered, Runnable timeout, long operationId) {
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
        finishOperation(operationId);
    }

    private static JSArray toJsArray(List<String> values) {
        JSArray array = new JSArray();
        for (String value : values) array.put(value);
        return array;
    }

    /// Answers the pending purchase only if it is the operation the
    /// caller means (expectedOperationId; 0 = not enqueued yet). A
    /// stale callback for an already-answered purchase is a no-op and
    /// can neither answer a newer purchase nor free its slot. The
    /// slot is released only when this purchase's operation is the
    /// one actually running; a purchase answered before its operation
    /// started is dropped from the queue instead, so its sheet never
    /// opens after the answer and the running operation keeps its
    /// slot. Must be the only place a purchase call is resolved.
    private void finishPendingPurchase(String status, long expectedOperationId) {
        PluginCall call;
        long releaseOperationId = 0;
        synchronized (lock) {
            if (pendingPurchaseCall == null) return;
            if (pendingPurchaseOperationId != expectedOperationId) return;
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
        JSObject result = new JSObject();
        result.put("status", status);
        runOnUi(() -> {
            try {
                call.resolve(result);
            } catch (Throwable t) {
                Log.e(TAG, "purchase resolve failed", t);
            }
        });
        if (releaseOperationId != 0) finishOperation(releaseOperationId);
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
