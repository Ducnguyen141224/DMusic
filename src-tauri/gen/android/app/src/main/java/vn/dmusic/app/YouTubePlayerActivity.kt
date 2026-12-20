package vn.dmusic.app

import android.annotation.SuppressLint
import android.content.pm.ActivityInfo
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

/** The visible official player owns YouTube playback, independently of Media3. */
class YouTubePlayerActivity : ComponentActivity() {
    private lateinit var web: WebView
    private lateinit var content: LinearLayout
    private var fullscreenView: View? = null
    private var fullscreenCallback: WebChromeClient.CustomViewCallback? = null
    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val id = intent.getStringExtra("videoId") ?: ""
        if (!id.matches(Regex("[A-Za-z0-9_-]{11}"))) { finish(); return }
        content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.rgb(17, 15, 21))
        }
        ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }
        val header = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = android.view.Gravity.CENTER_VERTICAL; setPadding(dp(8), dp(8), dp(12), dp(8)) }
        header.addView(Button(this).apply { text = "‹"; contentDescription = "Quay lại DMusic"; setOnClickListener { finish() } }, LinearLayout.LayoutParams(dp(48), dp(48)))
        header.addView(TextView(this).apply {
            text = intent.getStringExtra("title")?.takeIf { it.isNotBlank() } ?: "YouTube"
            setTextColor(Color.WHITE); textSize = 16f; maxLines = 2
            ellipsize = android.text.TextUtils.TruncateAt.END
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        header.addView(Button(this).apply { text = "↻"; contentDescription = "Tải lại trình phát YouTube"; setOnClickListener { web.reload() } }, LinearLayout.LayoutParams(dp(48), dp(48)))
        content.addView(header)
        web = WebView(this).apply {
            setBackgroundColor(Color.BLACK)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    if (!request.isForMainFrame) return false
                    val uri = request.url
                    return uri.scheme != "https" || !(uri.host == "www.youtube.com" || uri.host == "www.youtube-nocookie.com" || uri.host == "vn.dmusic.app")
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onShowCustomView(view: View, callback: CustomViewCallback) {
                    if (fullscreenView != null) { callback.onCustomViewHidden(); return }
                    fullscreenView = view; fullscreenCallback = callback
                    content.visibility = View.GONE
                    (window.decorView as ViewGroup).addView(view, ViewGroup.LayoutParams(-1, -1))
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        window.attributes = window.attributes.apply {
                            layoutInDisplayCutoutMode =
                                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R)
                                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                                else
                                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                        }
                    }
                    val controller = WindowInsetsControllerCompat(window, window.decorView)
                    controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    controller.hide(WindowInsetsCompat.Type.systemBars())
                    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                }
                override fun onHideCustomView() { exitFullscreen() }
            }
        }
        content.addView(web, LinearLayout.LayoutParams(-1, 0, 1f))
        content.addView(TextView(this).apply {
            text = "Trình phát YouTube • Dừng khi rời màn hình này"
            setTextColor(Color.rgb(191, 183, 201)); textSize = 12f; setPadding(dp(20), dp(16), dp(20), dp(16))
        })
        setContentView(content)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { if (fullscreenView != null) exitFullscreen() else finish() }
        })
        // Google's documented WebView integration: use the installed app ID as
        // the HTTPS base URL so the official iframe receives our app identity.
        web.loadDataWithBaseURL("https://$packageName/", """
            <!doctype html><html lang="vi"><head><meta name="viewport" content="width=device-width,initial-scale=1">
            <meta name="referrer" content="strict-origin-when-cross-origin">
            <style>html,body{margin:0;height:100%;background:#000;color:#eee;font:14px sans-serif}body{display:flex;flex-direction:column;justify-content:center}#player{width:100%;height:auto;aspect-ratio:16/9;min-height:200px;border:0}#status{padding:12px 18px;text-align:center}a{color:#ff829f}</style></head>
            <body><div id="player"></div><div id="status" role="status">Đang kết nối YouTube…</div>
            <script>
            window.__dmusicYT={ready:false,state:-1,error:0,time:0};
            var player;
            function onYouTubeIframeAPIReady(){player=new YT.Player('player',{videoId:'$id',playerVars:{playsinline:1,origin:'https://$packageName',autoplay:1},events:{
              onReady:function(){window.__dmusicYT.ready=true;document.getElementById('status').textContent='';},
              onStateChange:function(e){window.__dmusicYT.state=e.data;},
              onError:function(e){window.__dmusicYT.error=e.data;document.getElementById('status').textContent='YouTube chưa phát được video này (mã '+e.data+'). Hãy thử video khác.';},
              onAutoplayBlocked:function(){document.getElementById('status').textContent='Chạm nút Phát trên video để bắt đầu.';}
            }});}
            setInterval(function(){if(player&&player.getCurrentTime)window.__dmusicYT.time=player.getCurrentTime();},250);
            setTimeout(function(){if(!window.__dmusicYT.ready)document.getElementById('status').textContent='Chưa kết nối được YouTube. Kiểm tra mạng rồi chạm Tải lại.';},15000);
            </script><script src="https://www.youtube.com/iframe_api"></script></body></html>
        """.trimIndent(), "text/html", "UTF-8", null)
    }

    private fun exitFullscreen() {
        fullscreenView?.let { (it.parent as? ViewGroup)?.removeView(it) }
        fullscreenView = null
        fullscreenCallback?.onCustomViewHidden(); fullscreenCallback = null
        WindowInsetsControllerCompat(window, window.decorView).show(WindowInsetsCompat.Type.systemBars())
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        if (::content.isInitialized) content.visibility = View.VISIBLE
    }

    override fun onPause() {
        if (::web.isInitialized) web.evaluateJavascript("if(window.player&&player.pauseVideo)player.pauseVideo()", null)
        super.onPause()
    }

    override fun onDestroy() {
        exitFullscreen()
        if (::web.isInitialized) {
            (web.parent as? ViewGroup)?.removeView(web)
            web.loadUrl("about:blank"); web.destroy()
        }
        super.onDestroy()
    }
}
