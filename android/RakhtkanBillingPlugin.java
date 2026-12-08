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
//
// The RSA public key below is a PUBLIC key: it ships in the app on purpose
// (Myket verifies purchase signatures against it) and is not a secret.

package __PACKAGE__;

import android.app.Activity;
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

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

@CapacitorPlugin(name = "RakhtkanBilling")
public class RakhtkanBillingPlugin extends Plugin {

    private static final String TAG = "RakhtkanBilling";

    // Public key from the Myket developer panel (مدیریت برنامه → محصولات
    // درون‌برنامه‌ای → کلید عمومی). Public by design; see the header note.
    private static final String PUBLIC_KEY =
            "MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDJRsYLCcHpRI4UybVb706ABHPsXIXArtZrF24cY2FhyKTivink2IXj5pZh58VQKDUpliLxQvdIBRcCVE/w6R/zmfv+UWe/F/dkHQkR/VjrE4jOGtiaG9E6W2fxshnltk3s1WAfELmC3Xg0dfCRzzvm8ioZFmufllicn5hbDSCYUHwIDAQAB";

    private static final String DEVELOPER_PAYLOAD = "rakhtkan-v1";

    // Must match the SKUs created in the Myket panel, exactly (case-sensitive).
    private static final List<String> SKUS = Arrays.asList(
            "pro", "coins-500", "coins-1500", "coins-4000", "pack-striker", "pack-party");
    private static final List<String> CONSUMABLES = Arrays.asList(
            "coins-500", "coins-1500", "coins-4000");

    // Myket billing response code: the user cancelled the payment sheet.
    private static final int RESPONSE_USER_CANCELED = 1;
    // Purchase state reported by Myket for a completed purchase.
    private static final int PURCHASE_STATE_PURCHASED = 0;

    private IabHelper helper;
    private boolean setupDone = false;
    private boolean setupStarted = false;
    private final List<Runnable> waitingForSetup = new ArrayList<>();

    // One purchase at a time: the store sheet already blocks double taps,
    // and the JS seam holds a single callback per purchase.
    private PluginCall pendingPurchaseCall;
    private String pendingPurchaseSku;

    /// The JS bridge pings this on load to learn whether the native plugin
    /// is present; it never touches billing, so it is safe to call any time.
    @PluginMethod
    public void ping(PluginCall call) {
        JSObject result = new JSObject();
        result.put("ok", true);
        call.resolve(result);
    }

    /// Starts the Myket payment sheet for one product. Resolves with
    /// { status: 'ok' | 'cancel' | 'error' }. The call is kept alive until
    /// Myket answers, which can take a while (the user is in the sheet).
    @PluginMethod
    public void purchase(PluginCall call) {
        String sku = call.getString("productId");
        if (sku == null || !SKUS.contains(sku)) {
            call.reject("unknown product: " + sku);
            return;
        }
        if (pendingPurchaseCall != null) {
            call.reject("another purchase is already in progress");
            return;
        }
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("no activity");
            return;
        }
        pendingPurchaseCall = call;
        pendingPurchaseSku = sku;
        call.setKeepAlive(true);
        ensureSetup(() -> {
            Activity current = getActivity();
            if (current == null) {
                finishPendingPurchase("error");
                return;
            }
            try {
                helper.launchPurchaseFlow(current, sku,
                        new IabHelper.OnIabPurchaseFinishedListener() {
                            @Override
                            public void onIabPurchaseFinished(IabResult result, Purchase purchase) {
                                onPurchaseFinished(result, purchase);
                            }
                        }, DEVELOPER_PAYLOAD);
            } catch (Exception e) {
                Log.e(TAG, "launchPurchaseFlow failed", e);
                finishPendingPurchase("error");
            }
        });
    }

    /// Reports what Myket already knows: non-consumables the player owns
    /// (pro, packs) and consumable purchases that were paid for but never
    /// consumed — for example the app closed during a coin purchase. The
    /// consumables are consumed here and returned as `recovered`, so the
    /// web game can grant them exactly once. Resolves with
    /// { owned: [...], recovered: [...] }.
    @PluginMethod
    public void restore(PluginCall call) {
        ensureSetup(() -> {
            try {
                helper.queryInventoryAsync(true, SKUS,
                        new IabHelper.QueryInventoryFinishedListener() {
                            @Override
                            public void onQueryInventoryFinished(IabResult result, Inventory inventory) {
                                onRestoreFinished(call, result, inventory);
                            }
                        });
            } catch (Exception e) {
                Log.e(TAG, "queryInventoryAsync failed", e);
                call.reject("inventory query failed");
            }
        });
    }

    // ------------------------------------------------------------ internals

    /// Runs `whenReady` once the billing service is connected. If setup
    /// already succeeded it runs at once; if it is running, the work waits
    /// in line; if it has not started, this starts it.
    private void ensureSetup(Runnable whenReady) {
        if (setupDone) {
            runOnUi(whenReady);
            return;
        }
        waitingForSetup.add(whenReady);
        if (setupStarted) return;
        setupStarted = true;
        try {
            helper = new IabHelper(getContext(), PUBLIC_KEY);
            helper.enableDebugLogging(false, TAG);
            helper.startSetup(new IabHelper.OnIabSetupFinishedListener() {
                @Override
                public void onIabSetupFinished(IabResult result) {
                    if (result.isSuccess()) {
                        setupDone = true;
                        List<Runnable> waiting = new ArrayList<>(waitingForSetup);
                        waitingForSetup.clear();
                        for (Runnable job : waiting) runOnUi(job);
                    } else {
                        Log.e(TAG, "billing setup failed: " + result.getMessage());
                        setupStarted = false;
                        helper = null;
                        List<Runnable> waiting = new ArrayList<>(waitingForSetup);
                        waitingForSetup.clear();
                        for (Runnable job : waiting) runOnUi(job);
                    }
                }
            });
        } catch (Exception e) {
            Log.e(TAG, "billing setup threw", e);
            setupStarted = false;
            helper = null;
            List<Runnable> waiting = new ArrayList<>(waitingForSetup);
            waitingForSetup.clear();
            for (Runnable job : waiting) runOnUi(job);
        }
    }

    /// A setup failure leaves `helper` null, so a purchase or restore that
    /// was waiting must fail instead of hanging. The jobs below all guard
    /// for a null helper (purchase catches the throw, restore catches it
    /// too), so they report 'error' and free the pending call.
    private void onPurchaseFinished(IabResult result, Purchase purchase) {
        if (pendingPurchaseSku == null) return; // already answered
        if (result == null || result.isFailure() || purchase == null) {
            // Myket reports a user cancel as a failure with response code 1.
            String status = (result != null && result.getResponse() == RESPONSE_USER_CANCELED)
                    ? "cancel" : "error";
            if (result != null) Log.i(TAG, "purchase ended: " + result.getMessage());
            finishPendingPurchase(status);
            return;
        }
        if (!pendingPurchaseSku.equals(purchase.getSku())) {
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
            // Coins first: only after Myket confirms the consume does the
            // game grant them (see the header note).
            helper.consumeAsync(purchase, new IabHelper.OnConsumeFinishedListener() {
                @Override
                public void onConsumeFinished(Purchase consumed, IabResult consumeResult) {
                    if (consumeResult.isSuccess()) {
                        finishPendingPurchase("ok");
                    } else {
                        Log.e(TAG, "consume failed: " + consumeResult.getMessage());
                        finishPendingPurchase("error");
                    }
                }
            });
        } else {
            // Pro and packs stay owned in Myket; never consume them.
            finishPendingPurchase("ok");
        }
    }

    private void onRestoreFinished(PluginCall call, IabResult result, Inventory inventory) {
        if (result == null || result.isFailure() || inventory == null) {
            call.reject("inventory query failed: " + (result == null ? "?" : result.getMessage()));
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
            resolveRestore(call, owned, new ArrayList<String>());
            return;
        }
        // Consume the stranded coin purchases one by one, then report only
        // the ones Myket confirmed as consumed.
        List<String> recovered = new ArrayList<>();
        consumeNext(call, owned, toConsume, recovered, 0);
    }

    private void consumeNext(PluginCall call, List<String> owned,
                             List<Purchase> toConsume, List<String> recovered, int index) {
        if (index >= toConsume.size()) {
            resolveRestore(call, owned, recovered);
            return;
        }
        Purchase purchase = toConsume.get(index);
        helper.consumeAsync(purchase, new IabHelper.OnConsumeFinishedListener() {
            @Override
            public void onConsumeFinished(Purchase consumed, IabResult consumeResult) {
                if (consumeResult.isSuccess()) recovered.add(purchase.getSku());
                consumeNext(call, owned, toConsume, recovered, index + 1);
            }
        });
    }

    private void resolveRestore(PluginCall call, List<String> owned, List<String> recovered) {
        JSObject result = new JSObject();
        result.put("owned", toJsArray(owned));
        result.put("recovered", toJsArray(recovered));
        call.resolve(result);
    }

    private static JSArray toJsArray(List<String> values) {
        JSArray array = new JSArray();
        for (String value : values) array.put(value);
        return array;
    }

    /// Answers the one pending purchase (if any) and frees the slot.
    /// Must be the only place a purchase call is resolved.
    private void finishPendingPurchase(String status) {
        PluginCall call = pendingPurchaseCall;
        pendingPurchaseCall = null;
        pendingPurchaseSku = null;
        if (call == null) return;
        JSObject result = new JSObject();
        result.put("status", status);
        runOnUi(() -> call.resolve(result));
    }

    private void runOnUi(Runnable job) {
        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(job);
        } else {
            job.run();
        }
    }
}
