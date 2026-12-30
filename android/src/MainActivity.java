package ir.zadrooz.app;

import android.app.Activity;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.webkit.*;
import android.widget.*;
import android.window.OnBackInvokedDispatcher;

public final class MainActivity extends Activity {
    private final NetworkPolicy policy = new NetworkPolicy(BuildConfig.START);
    private WebView web;
    private Button retry;
    private ProgressBar progress;
    private boolean failed;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(255,244,230));
        root.setFitsSystemWindows(true);
        web = new WebView(this);
        web.setBackgroundColor(Color.TRANSPARENT);
        root.addView(web);
        progress = new ProgressBar(this);
        retry = new Button(this);
        retry.setText("اتصال به زادروز برقرار نشد\nتلاش دوباره");
        retry.setTextColor(Color.WHITE);
        retry.setBackgroundTintList(android.content.res.ColorStateList.valueOf(Color.rgb(0,108,104)));
        retry.setOnClickListener(v -> load());
        root.addView(progress, new FrameLayout.LayoutParams(-2,-2,Gravity.CENTER));
        root.addView(retry, new FrameLayout.LayoutParams(-2,-2,Gravity.CENTER));
        setContentView(root);

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        // WebView console messages can contain page text and URLs. Log fixed categories only.
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(ConsoleMessage message) {
                if (message.messageLevel() == ConsoleMessage.MessageLevel.ERROR ||
                        message.messageLevel() == ConsoleMessage.MessageLevel.WARNING) {
                    android.util.Log.w("Zadrooz", "WEB_ERROR");
                }
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest req) {
                return !req.isForMainFrame() || !allowed(req);
            }
            private boolean allowed(WebResourceRequest req) {
                return !req.isRedirect() && policy.allows(req.getUrl().toString(),
                    req.getMethod(), req.isForMainFrame());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView w, WebResourceRequest req) {
                if (allowed(req)) return null;
                return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden",
                    java.util.Collections.emptyMap(), new java.io.ByteArrayInputStream(new byte[0]));
            }
            @Override public void onReceivedError(WebView w, WebResourceRequest req, WebResourceError error) {
                if (req.isForMainFrame()) fail();
            }
            @Override public void onReceivedHttpError(WebView w, WebResourceRequest req, WebResourceResponse error) {
                if (req.isForMainFrame()) fail();
            }
            @Override public void onPageFinished(WebView w, String url) {
                if (failed || !BuildConfig.START.equals(url)) return;
                w.evaluateJavascript("!!(window.ZADROOZ_CONFIG && window.zadroozBack)", result -> {
                    if (failed || !"true".equals(result)) { fail(); return; }
                    progress.setVisibility(View.GONE);
                    web.setVisibility(View.VISIBLE);
                });
            }
        });
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }
        load();
    }

    private void load() {
        failed = false;
        retry.setVisibility(View.GONE);
        progress.setVisibility(View.VISIBLE);
        web.setVisibility(View.INVISIBLE);
        web.loadUrl(BuildConfig.START);
    }

    private void fail() {
        if (!failed) android.util.Log.w("Zadrooz", "PAGE_LOAD_FAILED");
        failed = true;
        web.setVisibility(View.INVISIBLE);
        progress.setVisibility(View.GONE);
        retry.setVisibility(View.VISIBLE);
    }

    private void back() {
        if (web.getVisibility() != View.VISIBLE) { finish(); return; }
        web.evaluateJavascript("window.zadroozBack()", result -> {
            if (!"true".equals(result)) moveTaskToBack(true);
        });
    }

    @Override public void onBackPressed() { back(); }

    @Override protected void onPause() {
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override protected void onDestroy() {
        ((FrameLayout) web.getParent()).removeView(web);
        web.destroy();
        super.onDestroy();
    }
}
