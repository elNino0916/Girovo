package de.elnino0916.android.girovo;

import android.os.Build;
import android.os.Bundle;

import androidx.activity.EdgeToEdge;

import com.getcapacitor.BridgeActivity;

/**
 * The app: one WebView showing Girovo's page (exported for the phone) with the
 * phone runtime in it (mobile/runtime.ts), and the native pieces that runtime
 * calls on.
 */
public class MainActivity extends BridgeActivity {
    /** Whether the app is in front: BackgroundJob leaves the banks to the page then. */
    static volatile boolean inFront;

    @Override
    public void onResume() {
        super.onResume();
        inFront = true;
    }

    @Override
    public void onPause() {
        inFront = false;
        super.onPause();
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(HttpPlugin.class);
        registerPlugin(DevicePlugin.class);
        registerPlugin(BiometricPlugin.class);
        registerPlugin(NanoPlugin.class);
        registerPlugin(GemmaPlugin.class);
        registerPlugin(LaunchPlugin.class);
        registerPlugin(ScannerPlugin.class);
        registerPlugin(DocScannerPlugin.class);
        registerPlugin(TextPlugin.class);
        registerPlugin(WidgetPlugin.class);
        registerPlugin(BackgroundPlugin.class);
        registerPlugin(SyncPlugin.class);
        registerPlugin(ClockPlugin.class);
        // One per distribution: src/github (APKs from GitHub) or src/play (Google Play).
        registerPlugin(UpdaterPlugin.class);
        // Girovo Plus: Play Billing in src/play, "everything free" in src/github.
        registerPlugin(PlusPlugin.class);
        // Google Play's rating card: In-App Review in src/play, unavailable in src/github.
        registerPlugin(ReviewPlugin.class);
        super.onCreate(savedInstanceState);
        // Edge to edge on every Android, as Android 15 and later draw it
        // anyway: the page runs under the bars and keeps clear of them by
        // their insets (env(safe-area-inset-*), passed on by Capacitor's
        // SystemBars — or, under an older WebView, by padding the window).
        // After super.onCreate: before it, the window would be built in the
        // splash theme, whose title bar then stays over the page.
        EdgeToEdge.enable(this);
        // The recent-apps overview shows a blank card instead of balances and
        // Umsätze. Screenshots stay possible — sharing a GiroCode is one — and
        // "Beträge ausblenden" is there for showing the screen to someone.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) setRecentsScreenshotEnabled(false);
    }
}
