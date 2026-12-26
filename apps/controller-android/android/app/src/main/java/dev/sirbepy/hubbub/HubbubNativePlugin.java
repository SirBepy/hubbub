package dev.sirbepy.hubbub;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.net.Uri;
import android.view.WindowManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The few native calls the controller needs, written here instead of pulling in three community
 * plugins: keep the screen on while a game runs, pick the orientation, and hand join links
 * (https://hubbub.sirbepy.dev/?room=CODE) to the web code. The web side reaches it through
 * window.Capacitor.nativePromise("HubbubNative", ...) - see apps/controller/src/native.ts.
 */
@CapacitorPlugin(name = "HubbubNative")
public class HubbubNativePlugin extends Plugin {

    // The link the app was launched with. Handed out once: the web side reloads itself into the
    // room, and a second read after that reload would loop it forever.
    private String launchUrl;

    @Override
    public void load() {
        launchUrl = joinUrlFrom(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        String url = joinUrlFrom(intent);
        if (url == null) return;
        JSObject data = new JSObject();
        data.put("url", url);
        // Retained when no listener is attached yet (a page mid-reload), so the link is not lost.
        notifyListeners("joinUrl", data, true);
    }

    @PluginMethod
    public void takeLaunchUrl(PluginCall call) {
        JSObject result = new JSObject();
        result.put("url", launchUrl);
        launchUrl = null;
        call.resolve(result);
    }

    @PluginMethod
    public void setKeepAwake(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        Activity activity = getActivity();
        activity.runOnUiThread(() -> {
            if (on) activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
        call.resolve();
    }

    @PluginMethod
    public void setOrientation(PluginCall call) {
        String mode = call.getString("mode", "portrait");
        int requested;
        if ("landscape".equals(mode)) requested = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE;
        else if ("any".equals(mode)) requested = ActivityInfo.SCREEN_ORIENTATION_FULL_USER;
        else requested = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT;
        Activity activity = getActivity();
        activity.runOnUiThread(() -> activity.setRequestedOrientation(requested));
        call.resolve();
    }

    private static String joinUrlFrom(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) return null;
        // Reopening the app from recents after its process died redelivers the original link
        // intent, which would drop the player back into a room from an old game night.
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return null;
        Uri data = intent.getData();
        return data == null ? null : data.toString();
    }
}
