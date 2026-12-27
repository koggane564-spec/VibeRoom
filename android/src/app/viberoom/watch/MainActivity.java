package app.viberoom.watch;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.PermissionRequest;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient.FileChooserParams;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.widget.Toast;

import android.net.http.SslError;

/**
 * VibeRoom for Android — a lightweight WebView shell around the VibeRoom web app.
 *
 * The server address is configurable on first launch and from the connection
 * error screen, so the same APK works with the bundled demo server or any
 * self-hosted deployment.
 */
public class MainActivity extends Activity {
    private static final String TAG = "VibeRoom";
    private static final String PREFS = "viberoom";
    private static final String KEY_SERVER = "server_url";

    private WebView webView;
    private View loadingOverlay;
    private View welcomeOverlay;
    private View errorOverlay;
    private FrameLayout fullscreenContainer;
    private EditText serverInput;
    private EditText errorServerInput;
    private TextView errorText;
    private TextView loadingTitle;
    private TextView loadingHint;

    private SharedPreferences prefs;
    private String serverUrl = "";
    private String serverHost = "";
    private boolean mainFrameError = false;

    private static final int FILE_CHOOSER_REQUEST = 1001;
    private ValueCallback<Uri[]> filePathCallback;

    private View customView;
    private WebChromeClient.CustomViewCallback customViewCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        configureWindow();
        setContentView(R.layout.activity_main);

        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);

        webView = findViewById(R.id.webview);
        loadingOverlay = findViewById(R.id.loading_overlay);
        welcomeOverlay = findViewById(R.id.welcome_overlay);
        errorOverlay = findViewById(R.id.error_overlay);
        fullscreenContainer = findViewById(R.id.fullscreen_container);
        serverInput = findViewById(R.id.server_input);
        errorServerInput = findViewById(R.id.error_server_input);
        errorText = findViewById(R.id.error_text);
        loadingTitle = findViewById(R.id.loading_title);
        loadingHint = findViewById(R.id.loading_hint);

        configureWebView();

        String defaultUrl = normalizeServerUrl(ServerConfig.DEFAULT_SERVER_URL);
        if (defaultUrl == null) defaultUrl = "http://10.0.2.2:3000";

        String saved = prefs.getString(KEY_SERVER, null);
        serverInput.setText(saved != null ? normalizeServerUrl(saved) : defaultUrl);
        errorServerInput.setText(saved != null ? normalizeServerUrl(saved) : defaultUrl);

        findViewById(R.id.start_button).setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                String normalized = normalizeServerUrl(serverInput.getText().toString());
                if (normalized == null) {
                    Toast.makeText(MainActivity.this, "Введите адрес сервера, например https://vibe.example", Toast.LENGTH_LONG).show();
                    return;
                }
                saveAndLoad(normalized);
            }
        });

        findViewById(R.id.error_connect_button).setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                String normalized = normalizeServerUrl(errorServerInput.getText().toString());
                if (normalized == null) {
                    Toast.makeText(MainActivity.this, "Введите адрес сервера, например https://vibe.example", Toast.LENGTH_LONG).show();
                    return;
                }
                saveAndLoad(normalized);
            }
        });

        if (saved == null) {
            // First launch: connect to the bundled server address automatically.
            if (defaultUrl != null) {
                saveAndLoad(defaultUrl);
            } else {
                showWelcome();
            }
        } else {
            String normalized = normalizeServerUrl(saved);
            if (normalized == null) showWelcome();
            else saveAndLoad(normalized);
        }
    }

    private void configureWindow() {
        Window window = getWindow();
        window.setStatusBarColor(Color.parseColor("#07070C"));
        window.setNavigationBarColor(Color.parseColor("#07070C"));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setNavigationBarContrastEnforced(false);
        }
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        }
        settings.setUserAgentString(settings.getUserAgentString() + " VibeRoomAndroid/1.0");

        webView.setBackgroundColor(Color.parseColor("#07070C"));
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setVerticalScrollBarEnabled(false);
        webView.setHorizontalScrollBarEnabled(false);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                // Let embedded players (YouTube, Vimeo, Twitch, VK, Rutube) load inside iframes.
                if (!request.isForMainFrame()) return false;
                return handleMainFrameUrl(request.getUrl().toString());
            }

            @SuppressWarnings("deprecation")
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleMainFrameUrl(url);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (!mainFrameError) {
                    hideLoading();
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    mainFrameError = true;
                    String description = error != null && error.getDescription() != null
                            ? error.getDescription().toString() : "сеть недоступна";
                    showError("Не удалось открыть сервер VibeRoom. Проверьте адрес и подключение к интернету.\n\n" + description);
                }
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, android.webkit.WebResourceResponse errorResponse) {
                if (request.isForMainFrame() && errorResponse != null && errorResponse.getStatusCode() >= 400) {
                    mainFrameError = true;
                    showError("Сервер ответил ошибкой " + errorResponse.getStatusCode() + ". Проверьте адрес сервера или попробуйте позже.");
                }
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
                mainFrameError = true;
                showError("Не удалось установить защищённое соединение с сервером. Проверьте адрес и SSL-сертификат.");
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (newProgress < 100 && loadingOverlay.getVisibility() == View.VISIBLE) {
                    loadingHint.setText(newProgress > 15 ? "Загружаем интерфейс… " + newProgress + "%" : "Подключаемся к серверу…");
                }
            }

            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customView != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                customView = view;
                customViewCallback = callback;
                fullscreenContainer.removeAllViews();
                if (view.getParent() instanceof ViewGroup) {
                    ((ViewGroup) view.getParent()).removeView(view);
                }
                fullscreenContainer.addView(view, new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                fullscreenContainer.setVisibility(View.VISIBLE);
                applyImmersiveMode(true);
            }

            @Override
            public void onHideCustomView() {
                exitFullscreen();
            }

            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> filePathCallback, FileChooserParams fileChooserParams) {
                if (MainActivity.this.filePathCallback != null) {
                    MainActivity.this.filePathCallback.onReceiveValue(null);
                }
                MainActivity.this.filePathCallback = filePathCallback;
                Intent intent = null;
                try {
                    intent = fileChooserParams.createIntent();
                } catch (Exception ignored) {
                    intent = null;
                }
                if (intent == null) {
                    intent = new Intent(Intent.ACTION_GET_CONTENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    String[] accept = fileChooserParams.getAcceptTypes();
                    String mime = "*/*";
                    if (accept != null && accept.length > 0 && accept[0] != null && !accept[0].isEmpty()) {
                        mime = accept[0];
                    }
                    intent.setType(mime);
                }
                try {
                    startActivityForResult(intent, FILE_CHOOSER_REQUEST);
                } catch (Exception e) {
                    MainActivity.this.filePathCallback = null;
                    return false;
                }
                return true;
            }

            @Override
            public void onPermissionRequest(PermissionRequest request) {
                // Allow Widevine / protected media playback (needed by some YouTube videos).
                if (request != null && request.getResources() != null) {
                    for (String resource : request.getResources()) {
                        if (PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID.equals(resource)) {
                            request.grant(new String[]{PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID});
                            return;
                        }
                    }
                    request.deny();
                }
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage consoleMessage) {
                Log.d(TAG, consoleMessage.message() + " @ " + consoleMessage.sourceId() + ":" + consoleMessage.lineNumber());
                return true;
            }
        });
    }

    private boolean handleMainFrameUrl(String url) {
        if (url == null) return false;
        if (url.startsWith("http://") || url.startsWith("https://")) {
            Uri uri = Uri.parse(url);
            String host = uri.getHost();
            // Keep the app's own origin (including /room/... routes) inside the WebView.
            if (host != null && (host.equalsIgnoreCase(serverHost) || host.equalsIgnoreCase("localhost"))) {
                return false;
            }
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (Exception ignored) {
                Toast.makeText(this, "Не удалось открыть ссылку", Toast.LENGTH_SHORT).show();
            }
            return true;
        }
        if (url.startsWith("intent:")) {
            try {
                Intent intent = Intent.parseUri(url, Intent.URI_INTENT_SCHEME);
                intent.addCategory(Intent.CATEGORY_BROWSABLE);
                startActivity(intent);
            } catch (Exception ignored) {
                // ignore broken intent links
            }
            return true;
        }
        if (url.startsWith("about:") || url.startsWith("blob:") || url.startsWith("data:") || url.startsWith("javascript:")) {
            return false;
        }
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        } catch (Exception ignored) {
            // ignore
        }
        return true;
    }

    private String normalizeServerUrl(String raw) {
        if (raw == null) return null;
        String value = raw.trim();
        if (value.isEmpty()) return null;
        if (!value.startsWith("http://") && !value.startsWith("https://")) {
            value = "https://" + value;
        }
        try {
            Uri uri = Uri.parse(value);
            String scheme = uri.getScheme();
            String host = uri.getHost();
            if (scheme == null || host == null || host.isEmpty()) return null;
            if (!scheme.equalsIgnoreCase("http") && !scheme.equalsIgnoreCase("https")) return null;
            while (value.endsWith("/")) value = value.substring(0, value.length() - 1);
            return value;
        } catch (Exception e) {
            return null;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_CHOOSER_REQUEST && filePathCallback != null) {
            Uri[] results = null;
            if (resultCode == Activity.RESULT_OK && data != null) {
                if (data.getData() != null) {
                    results = new Uri[] { data.getData() };
                } else if (data.getClipData() != null) {
                    int count = data.getClipData().getItemCount();
                    results = new Uri[count];
                    for (int i = 0; i < count; i++) {
                        results[i] = data.getClipData().getItemAt(i).getUri();
                    }
                }
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    private void showWelcome() {
        mainFrameError = false;
        loadingOverlay.setVisibility(View.GONE);
        errorOverlay.setVisibility(View.GONE);
        welcomeOverlay.setVisibility(View.VISIBLE);
    }

    private void hideWelcome() {
        welcomeOverlay.setVisibility(View.GONE);
    }

    private void showLoading() {
        loadingTitle.setText("Загружаем VibeRoom");
        loadingHint.setText("Подключаемся к серверу…");
        loadingOverlay.setVisibility(View.VISIBLE);
        webView.setVisibility(View.VISIBLE);
    }

    private void hideLoading() {
        loadingOverlay.setVisibility(View.GONE);
        webView.setVisibility(View.VISIBLE);
    }

    private void showError(String message) {
        loadingOverlay.setVisibility(View.GONE);
        welcomeOverlay.setVisibility(View.GONE);
        exitFullscreen();
        errorText.setText(message);
        if (serverUrl != null && !serverUrl.isEmpty()) {
            errorServerInput.setText(serverUrl);
            errorServerInput.setSelection(errorServerInput.getText().length());
        }
        errorOverlay.setVisibility(View.VISIBLE);
        webView.setVisibility(View.INVISIBLE);
    }

    private void saveAndLoad(String normalizedUrl) {
        Uri uri = Uri.parse(normalizedUrl);
        serverUrl = normalizedUrl;
        serverHost = uri.getHost() == null ? "" : uri.getHost();
        prefs.edit().putString(KEY_SERVER, normalizedUrl).apply();
        hideWelcome();
        errorOverlay.setVisibility(View.GONE);
        mainFrameError = false;
        showLoading();
        webView.loadUrl(normalizedUrl);
    }

    private void applyImmersiveMode(boolean immersive) {
        Window window = getWindow();
        View decor = window.getDecorView();
        if (immersive) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            decor.setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
            window.setStatusBarColor(Color.BLACK);
            window.setNavigationBarColor(Color.BLACK);
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
            window.setStatusBarColor(Color.parseColor("#07070C"));
            window.setNavigationBarColor(Color.parseColor("#07070C"));
        }
    }

    private void exitFullscreen() {
        if (customView == null) return;
        fullscreenContainer.removeAllViews();
        fullscreenContainer.setVisibility(View.GONE);
        View view = customView;
        customView = null;
        if (customViewCallback != null) {
            try {
                customViewCallback.onCustomViewHidden();
            } catch (Exception ignored) {
                // ignore
            }
            customViewCallback = null;
        }
        applyImmersiveMode(false);
        if (errorOverlay.getVisibility() != View.VISIBLE) {
            webView.setVisibility(View.VISIBLE);
        }
        if (view != null && view.getParent() instanceof ViewGroup) {
            ((ViewGroup) view.getParent()).removeView(view);
        }
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        if (customView != null) {
            exitFullscreen();
            return;
        }
        if (errorOverlay.getVisibility() == View.VISIBLE) {
            errorOverlay.setVisibility(View.GONE);
            if (welcomeOverlay.getVisibility() != View.VISIBLE) {
                // There is nothing to return to in the WebView; close the app.
                super.onBackPressed();
            }
            return;
        }
        if (webView.getVisibility() == View.VISIBLE && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
    }

    @Override
    protected void onDestroy() {
        if (fullscreenContainer != null) fullscreenContainer.removeAllViews();
        if (webView != null) {
            try {
                webView.loadUrl("about:blank");
                webView.stopLoading();
                webView.setWebChromeClient(null);
                webView.setWebViewClient(new WebViewClient());
                webView.destroy();
            } catch (Exception ignored) {
                // ignore
            }
            webView = null;
        }
        super.onDestroy();
    }
}
