package vn.dmusic.app

import android.content.Intent
import android.content.pm.ActivityInfo
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONObject
import org.json.JSONArray

class MainActivity : TauriActivity() {
  private val widgetIntentHandler = Handler(Looper.getMainLooper())
  private var widgetIntentGeneration = 0L
  companion object {
    @Volatile var instance: MainActivity? = null
    @Volatile var insetTopDp: Float = 0f
    @Volatile var insetBottomDp: Float = 0f
    @Volatile var videoFullscreen: Boolean = false
  }

  // Android dispatches Back from either screen edge through this callback.
  // Keep it enabled so the single WebView activity is not finished by default.
  private val appBackCallback = object : OnBackPressedCallback(true) {
    override fun handleOnBackPressed() {
      window.decorView.post {
        if (isFinishing || isDestroyed) return@post
        findWebView(window.decorView)?.evaluateJavascript(
          "window.dispatchEvent(new CustomEvent('dmusic-back', { cancelable: true }))"
        ) { handled ->
          if (handled != "false" && videoFullscreen) {
            setVideoFullscreen(false)
            dispatchFullscreenExitToWebView()
          }
        }
      }
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    instance = this
    enableEdgeToEdge(
      statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
      navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT)
    )
    super.onCreate(savedInstanceState)
    applyCutoutMode()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      window.isNavigationBarContrastEnforced = false
      window.isStatusBarContrastEnforced = false
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      runCatching {
        val currentDisplay = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) display else @Suppress("DEPRECATION") windowManager.defaultDisplay
        currentDisplay?.let { disp ->
          val active = disp.mode
          val best = disp.supportedModes
            .filter { it.physicalWidth == active.physicalWidth && it.physicalHeight == active.physicalHeight }
            .maxByOrNull { it.refreshRate }
          if (best != null && best.modeId != active.modeId) {
            window.attributes = window.attributes.apply {
              preferredDisplayModeId = best.modeId
            }
          }
        }
      }
    }
    onBackPressedDispatcher.addCallback(this, appBackCallback)
    val density = resources.displayMetrics.density.coerceAtLeast(1f)
    ViewCompat.setOnApplyWindowInsetsListener(window.decorView) { _, insets ->
      val topBars = insets.getInsets(
        WindowInsetsCompat.Type.statusBars() or WindowInsetsCompat.Type.displayCutout()
      )
      val bottomBars = insets.getInsets(WindowInsetsCompat.Type.navigationBars())
      insetTopDp = (topBars.top / density).coerceAtLeast(0f)
      insetBottomDp = (bottomBars.bottom / density).coerceAtLeast(0f)
      insets
    }
    ViewCompat.requestApplyInsets(window.decorView)
    handleWidgetTrackIntent(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    handleWidgetTrackIntent(intent)
  }

  private fun handleWidgetTrackIntent(intent: Intent?) {
    val trackId = intent?.getStringExtra("widget_play_track_id")
    val mixMode = intent?.getStringExtra("widget_play_mix")
    val playlistId = intent?.getStringExtra("widget_play_playlist_id")
    val validTrack = trackId?.takeIf { it.matches(Regex("^[A-Za-z0-9:_-]{1,128}$")) }
    val validMix = mixMode?.takeIf { it == "mix" || it == "favorites" }
    val validPlaylist = playlistId?.takeIf { it.matches(Regex("^[A-Za-z0-9:_-]{1,128}$")) }
    if (validTrack == null && validMix == null && validPlaylist == null) return

    intent?.removeExtra("widget_play_track_id")
    intent?.removeExtra("widget_play_mix")
    intent?.removeExtra("widget_play_playlist_id")

    val generation = ++widgetIntentGeneration
    widgetIntentHandler.removeCallbacksAndMessages(null)
    val picks = DMusicWidget.loadPicksPublic(this)
    fun metadataFor(it: DMusicWidget.Companion.PickItem) =
      JSONObject().put("id", it.id).put("title", it.title).put("artist", it.artist)
        .put("image", it.image).put("duration", 0).put("album", "")
    val metadata = validTrack?.let { id -> picks.firstOrNull { it.id == id }?.let { metadataFor(it).toString() } } ?: "null"
    val queue = JSONArray().apply { picks.forEach { put(metadataFor(it)) } }
    val trackAssign = if (validTrack != null) """
        window.__dmusicPendingWidgetTrackId = '$validTrack';
        window.__dmusicPendingWidgetTrack = $metadata;
        window.__dmusicPendingWidgetTracks = $queue;
    """.trimIndent() else ""
    val mixAssign = if (validMix != null) "window.__dmusicPendingWidgetMix = '$validMix';" else ""
    val plAssign = if (validPlaylist != null) "window.__dmusicPendingWidgetPlaylistId = '$validPlaylist';" else ""
    val dispatchTrack = if (validTrack != null) "window.dispatchEvent(new CustomEvent('dmusic-widget-play-track', { detail: '$validTrack' }));" else ""
    val dispatchMix = if (validMix != null) "window.dispatchEvent(new CustomEvent('dmusic-widget-play-mix', { detail: '$validMix' }));" else ""
    val dispatchPl = if (validPlaylist != null) "window.dispatchEvent(new CustomEvent('dmusic-widget-play-playlist', { detail: '$validPlaylist' }));" else ""
    val js = """
      (() => {
        $trackAssign
        $mixAssign
        $plAssign
        if (!window.__dmusicWidgetPlayReady) return false;
        $dispatchTrack
        $dispatchMix
        $dispatchPl
        return true;
      })()
    """.trimIndent()
    fun deliver(attempt: Int) {
      if (generation != widgetIntentGeneration || isFinishing || isDestroyed) return
      val web = findWebView(window.decorView)
      if (web == null) {
        if (attempt < 100) widgetIntentHandler.postDelayed({ deliver(attempt + 1) }, 100L)
        return
      }
      web.evaluateJavascript(js) { delivered ->
        if (generation == widgetIntentGeneration && delivered != "true" && attempt < 100) {
          widgetIntentHandler.postDelayed({ deliver(attempt + 1) }, 100L)
        }
      }
    }
    widgetIntentHandler.post { deliver(0) }
  }

  private fun applyCutoutMode() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      window.attributes = window.attributes.apply {
        layoutInDisplayCutoutMode =
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R)
            WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
          else
            WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
      }
    }
  }

  fun setVideoFullscreen(enabled: Boolean) {
    runOnUiThread {
      videoFullscreen = enabled
      applyCutoutMode()
      val controller = WindowInsetsControllerCompat(window, window.decorView)
      if (enabled) {
        controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller.hide(WindowInsetsCompat.Type.systemBars())
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
      } else {
        controller.show(WindowInsetsCompat.Type.systemBars())
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
      }
    }
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus && videoFullscreen) {
      val controller = WindowInsetsControllerCompat(window, window.decorView)
      controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
      controller.hide(WindowInsetsCompat.Type.systemBars())
    }
  }

  private fun findWebView(view: View): WebView? {
    if (view is WebView) return view
    if (view is ViewGroup) {
      for (i in 0 until view.childCount) {
        findWebView(view.getChildAt(i))?.let { return it }
      }
    }
    return null
  }

  private fun dispatchFullscreenExitToWebView() {
    window.decorView.post {
      findWebView(window.decorView)?.evaluateJavascript(
        "window.dispatchEvent(new CustomEvent('dmusic-exit-video-fullscreen'))",
        null
      )
    }
  }

  override fun onDestroy() {
    widgetIntentHandler.removeCallbacksAndMessages(null)
    if (instance === this) instance = null
    videoFullscreen = false
    super.onDestroy()
  }
}
