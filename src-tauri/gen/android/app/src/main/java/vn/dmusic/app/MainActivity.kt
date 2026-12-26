package vn.dmusic.app

import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.app.RemoteAction
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Outline
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.Icon
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Rational
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.view.WindowManager
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import org.json.JSONObject
import org.json.JSONArray
import kotlin.math.roundToInt

@androidx.annotation.OptIn(UnstableApi::class)
class MainActivity : TauriActivity() {
  data class InlineSurfaceSpec(
    val visible: Boolean,
    val id: String,
    val x: Float,
    val y: Float,
    val width: Float,
    val height: Float,
    val stageX: Float,
    val stageY: Float,
    val stageWidth: Float,
    val stageHeight: Float,
    val viewportWidth: Float,
    val viewportHeight: Float,
    val cornerRadius: Float,
    val zoomScale: Float,
    val fillZoom: Boolean
  )

  private val widgetIntentHandler = Handler(Looper.getMainLooper())
  private var widgetIntentGeneration = 0L
  private var inlineVideoSlot: FrameLayout? = null
  @Volatile var inlinePlayerView: PlayerView? = null
    private set
  @Volatile var inlineSurfaceActive: Boolean = false
    private set
  private var inlineCornerRadiusPx: Float = 0f
  private var inlineActiveId: String = ""
  @Volatile var inlineVideoForeground: Boolean = false
    private set
  @Volatile var inlineVideoKeepScreenOn: Boolean = false
    private set
  @Volatile var pipVideoActive: Boolean = false
    private set
  @Volatile var pipVideoPlaying: Boolean = false
    private set
  @Volatile private var pipActiveId: String = ""
  @Volatile private var pipAspectWidth: Int = 16
  @Volatile private var pipAspectHeight: Int = 9
  @Volatile var inPipMode: Boolean = false
    private set
  private var lastPipSignature: String = ""
  private var lastInlineSpec: InlineSurfaceSpec? = null
  private var videoFullscreenManual: Boolean = false
  private var pipExitNotifyRunnable: Runnable? = null

  private val pipActionReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
      if (intent?.action != ACTION_PIP_TOGGLE) return
      val player = PlaybackService.instance?.currentPlayer() ?: return
      if (player.mediaMetadata.extras?.getBoolean("youtubeVideo") != true) return
      if (player.playWhenReady && player.playbackState in intArrayOf(Player.STATE_BUFFERING, Player.STATE_READY)) {
        player.pause()
        pipVideoPlaying = false
      } else {
        if (player.playbackState == Player.STATE_IDLE) player.prepare()
        if (player.playbackState == Player.STATE_ENDED) player.seekToDefaultPosition()
        player.play()
        pipVideoPlaying = true
      }
      DMusicWidget.updateAll(this@MainActivity, player)
      refreshPipParams()
    }
  }

  companion object {
    const val ACTION_PIP_TOGGLE = "vn.dmusic.app.PIP_TOGGLE_PLAY"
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
    runCatching {
      ContextCompat.registerReceiver(
        this,
        pipActionReceiver,
        IntentFilter(ACTION_PIP_TOGGLE),
        ContextCompat.RECEIVER_NOT_EXPORTED
      )
    }
    handleWidgetTrackIntent(intent)
  }

  private fun supportsPip(): Boolean {
    return Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
      packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)
  }

  private fun buildPipParams(isPlaying: Boolean, autoEnter: Boolean): PictureInPictureParams? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null
    val w = pipAspectWidth.coerceAtLeast(1)
    val h = pipAspectHeight.coerceAtLeast(1)
    val rawRatio = w.toFloat() / h.toFloat()
    val rational = if (!rawRatio.isFinite() || rawRatio <= 0f) {
      Rational(16, 9)
    } else {
      val clamped = rawRatio.coerceIn(0.42f, 2.38f)
      Rational((clamped * 1000f).roundToInt().coerceIn(420, 2380), 1000)
    }
    val toggleIntent = PendingIntent.getBroadcast(
      this,
      if (isPlaying) 1 else 2,
      Intent(ACTION_PIP_TOGGLE).setPackage(packageName),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val iconRes = if (isPlaying) R.drawable.ic_widget_pause else R.drawable.ic_widget_play
    val label = if (isPlaying) "Tạm dừng" else "Phát"
    val action = RemoteAction(
      Icon.createWithResource(this, iconRes),
      label,
      label,
      toggleIntent
    )
    val builder = PictureInPictureParams.Builder()
      .setAspectRatio(rational)
      .setActions(listOf(action))
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      builder.setAutoEnterEnabled(autoEnter)
      builder.setSeamlessResizeEnabled(true)
    }
    return builder.build()
  }

  private fun isPipMediaReady(player: Player?): Boolean {
    if (player == null) return false
    if (player.mediaMetadata.extras?.getBoolean("youtubeVideo") != true) return false
    if (pipActiveId.isNotEmpty() && player.currentMediaItem?.mediaId != pipActiveId) return false
    if (player.playbackState == Player.STATE_IDLE) return false
    return player.videoSize.width > 0 && player.videoSize.height > 0
  }

  fun refreshPipParams(force: Boolean = false) {
    if (!supportsPip()) return
    runOnUiThread {
      if (isFinishing || isDestroyed) return@runOnUiThread
      if (!pipVideoActive && !inPipMode) {
        if (force || lastPipSignature != "off") {
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val ok = runCatching {
              setPictureInPictureParams(
                PictureInPictureParams.Builder()
                  .setAutoEnterEnabled(false)
                  .setSeamlessResizeEnabled(true)
                  .build()
              )
            }.isSuccess
            if (ok) lastPipSignature = "off"
          } else {
            lastPipSignature = "off"
          }
        }
        return@runOnUiThread
      }
      val player = PlaybackService.instance?.currentPlayer()
      val matches = player != null &&
        player.mediaMetadata.extras?.getBoolean("youtubeVideo") == true &&
        (pipActiveId.isEmpty() || player.currentMediaItem?.mediaId == pipActiveId)
      if (matches && player != null) {
        pipVideoPlaying = player.playWhenReady && player.playbackState in intArrayOf(Player.STATE_BUFFERING, Player.STATE_READY)
        if (player.videoSize.width > 0 && player.videoSize.height > 0) {
          pipAspectWidth = player.videoSize.width
          pipAspectHeight = player.videoSize.height
        }
      }
      val ready = isPipMediaReady(player)
      val autoEnter = pipVideoActive && pipVideoPlaying && ready
      val ratioBucket = ((pipAspectWidth.toFloat() / pipAspectHeight.coerceAtLeast(1).toFloat()).coerceIn(0.42f, 2.38f) * 1000f).roundToInt()
      val sig = "$pipVideoActive|$pipVideoPlaying|$autoEnter|$ratioBucket|$pipActiveId"
      if (!force && sig == lastPipSignature) return@runOnUiThread
      val applied = runCatching {
        val params = buildPipParams(pipVideoPlaying, autoEnter) ?: return@runCatching false
        setPictureInPictureParams(params)
        true
      }.getOrDefault(false)
      if (applied) lastPipSignature = sig
    }
  }

  fun setPipState(active: Boolean, playing: Boolean, aspectWidth: Int, aspectHeight: Int, videoId: String = "") {
    val changed = pipVideoActive != active || pipActiveId != videoId
    pipVideoActive = active
    pipVideoPlaying = playing
    pipActiveId = videoId
    if (aspectWidth > 0 && aspectHeight > 0) {
      pipAspectWidth = aspectWidth
      pipAspectHeight = aspectHeight
    }
    refreshPipParams(force = changed)
  }

  fun enterPipIfEligible(): Boolean {
    if (!supportsPip() || isFinishing || isDestroyed) return false
    if (inPipMode) return true
    if (!pipVideoActive) return false
    val player = PlaybackService.instance?.currentPlayer()
    if (!isPipMediaReady(player) || player == null) return false
    pipAspectWidth = player.videoSize.width
    pipAspectHeight = player.videoSize.height
    val isPlaying = player.playWhenReady && player.playbackState in intArrayOf(Player.STATE_BUFFERING, Player.STATE_READY)
    return runCatching {
      val params = buildPipParams(isPlaying, true) ?: return@runCatching false
      enterPictureInPictureMode(params)
    }.getOrDefault(false)
  }

  override fun onUserLeaveHint() {
    super.onUserLeaveHint()
    if (pipVideoActive && pipVideoPlaying && !inPipMode && isPipMediaReady(PlaybackService.instance?.currentPlayer())) {
      enterPipIfEligible()
    }
  }

  override fun onPictureInPictureModeChanged(
    isInPictureInPictureMode: Boolean,
    newConfig: Configuration
  ) {
    super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
    inPipMode = isInPictureInPictureMode
    pipExitNotifyRunnable?.let { window.decorView.removeCallbacks(it) }
    pipExitNotifyRunnable = null
    val web = findWebView(window.decorView)
    if (isInPictureInPictureMode) {
      val host = ensureInlineVideoHost()
      val player = PlaybackService.instance?.currentPlayer()
      val ready = isPipMediaReady(player)
      if (host != null && ready && player != null) {
        web?.evaluateJavascript("document.documentElement.classList.add('yt-in-pip')", null)
        web?.visibility = View.INVISIBLE
        val (slot, pv) = host
        player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
          .setTrackTypeDisabled(C.TRACK_TYPE_VIDEO, false)
          .build()
        inlineCornerRadiusPx = 0f
        slot.clipToOutline = false
        slot.translationX = 0f
        slot.translationY = 0f
        val lp = (slot.layoutParams as? FrameLayout.LayoutParams)
          ?: FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT)
        lp.width = FrameLayout.LayoutParams.MATCH_PARENT
        lp.height = FrameLayout.LayoutParams.MATCH_PARENT
        lp.leftMargin = 0
        lp.topMargin = 0
        slot.layoutParams = lp
        pv.translationX = 0f
        pv.translationY = 0f
        pv.scaleX = 1f
        pv.scaleY = 1f
        pv.resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
        val pvp = (pv.layoutParams as? FrameLayout.LayoutParams)
          ?: FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT)
        pvp.width = FrameLayout.LayoutParams.MATCH_PARENT
        pvp.height = FrameLayout.LayoutParams.MATCH_PARENT
        pv.layoutParams = pvp
        if (pv.player !== player) pv.player = player
        slot.visibility = View.VISIBLE
      }
      refreshPipParams(force = true)
    } else {
      web?.visibility = View.VISIBLE
      if (videoFullscreen) {
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller.hide(WindowInsetsCompat.Type.systemBars())
      }
      // Restore cached non-PiP geometry right away; explicitly hide when surface must be hidden.
      val spec = lastInlineSpec
      if (spec != null && spec.visible) {
        setInlineVideoSurface(spec)
      } else {
        inlineSurfaceActive = false
        inlineActiveId = ""
        inlineVideoSlot?.visibility = View.GONE
        inlinePlayerView?.player = null
      }
      val notifyExit = Runnable {
        pipExitNotifyRunnable = null
        if (!isFinishing && !isDestroyed && !inPipMode) {
          findWebView(window.decorView)?.evaluateJavascript(
            "document.documentElement.classList.remove('yt-in-pip');window.dispatchEvent(new CustomEvent('dmusic-pip-changed', { detail: { inPip: false } }))",
            null
          )
        }
      }
      pipExitNotifyRunnable = notifyExit
      window.decorView.post(notifyExit)
    }
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    if (videoFullscreen && !inPipMode) {
      val controller = WindowInsetsControllerCompat(window, window.decorView)
      controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
      controller.hide(WindowInsetsCompat.Type.systemBars())
    }
    window.decorView.postDelayed({
      findWebView(window.decorView)?.evaluateJavascript(
        "window.dispatchEvent(new CustomEvent('dmusic-orientation-changed', { detail: { orientation: ${newConfig.orientation} } }))",
        null
      )
    }, 60L)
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

  fun syncKeepScreenOn() {
    runOnUiThread {
      if (isFinishing || isDestroyed) return@runOnUiThread
      val player = PlaybackService.instance?.currentPlayer()
      val videoActive = player != null &&
        player.mediaMetadata.extras?.getBoolean("youtubeVideo") == true &&
        player.playWhenReady &&
        player.playbackState in intArrayOf(Player.STATE_BUFFERING, Player.STATE_READY)
      val shouldKeep = inlineVideoForeground && (videoFullscreen || (inlineVideoKeepScreenOn && videoActive))
      if (shouldKeep) {
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      } else {
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      }
    }
  }

  fun setInlineKeepScreenOn(enabled: Boolean) {
    inlineVideoKeepScreenOn = enabled
    syncKeepScreenOn()
  }

  fun setVideoFullscreen(enabled: Boolean, manual: Boolean = true) {
    runOnUiThread {
      if (inPipMode) return@runOnUiThread
      videoFullscreen = enabled
      videoFullscreenManual = enabled && manual
      applyCutoutMode()
      val controller = WindowInsetsControllerCompat(window, window.decorView)
      if (enabled) {
        controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller.hide(WindowInsetsCompat.Type.systemBars())
        requestedOrientation = if (manual) {
          ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        } else {
          ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        }
      } else {
        controller.show(WindowInsetsCompat.Type.systemBars())
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
      }
      syncKeepScreenOn()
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

  override fun onStart() {
    super.onStart()
    inlineVideoForeground = true
    val player = PlaybackService.instance?.currentPlayer()
    if (inlineSurfaceActive) {
      val matches = player != null &&
        player.mediaMetadata.extras?.getBoolean("youtubeVideo") == true &&
        (inlineActiveId.isEmpty() || player.currentMediaItem?.mediaId == inlineActiveId)
      if (matches && player != null) {
        player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
          .setTrackTypeDisabled(C.TRACK_TYPE_VIDEO, false)
          .build()
        inlinePlayerView?.let { pv -> if (pv.player !== player) pv.player = player }
        inlineVideoSlot?.visibility = View.VISIBLE
      } else {
        inlineSurfaceActive = false
        inlineActiveId = ""
        inlinePlayerView?.player = null
        inlineVideoSlot?.visibility = View.GONE
      }
    }
    syncKeepScreenOn()
  }

  override fun onStop() {
    super.onStop()
    if (inPipMode) return
    inlineVideoForeground = false
    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    inlineVideoSlot?.visibility = View.GONE
    inlinePlayerView?.player = null
    val player = PlaybackService.instance?.currentPlayer()
    if (player != null && player.mediaMetadata.extras?.getBoolean("youtubeVideo") == true) {
      player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
        .setTrackTypeDisabled(C.TRACK_TYPE_VIDEO, true)
        .build()
    }
  }

  private fun ensureInlineVideoHost(): Pair<FrameLayout, PlayerView>? {
    val existingSlot = inlineVideoSlot
    val existingPv = inlinePlayerView
    if (existingSlot != null && existingPv != null) return existingSlot to existingPv

    val content = findViewById<ViewGroup>(android.R.id.content) ?: return null
    val web = findWebView(content) ?: return null

    content.setBackgroundColor(0xFF07070B.toInt())
    window.setBackgroundDrawable(ColorDrawable(0xFF07070B.toInt()))
    var p: View? = web
    while (p != null && p !== content) {
      p.setBackgroundColor(Color.TRANSPARENT)
      p = p.parent as? View
    }

    val slot = FrameLayout(this).apply {
      visibility = View.GONE
      clipChildren = true
      clipToPadding = true
      setBackgroundColor(Color.BLACK)
      outlineProvider = object : ViewOutlineProvider() {
        override fun getOutline(view: View, outline: Outline) {
          outline.setRoundRect(0, 0, view.width, view.height, inlineCornerRadiusPx)
        }
      }
      clipToOutline = false
    }
    val pv = (LayoutInflater.from(this).inflate(R.layout.inline_video_surface, slot, false) as PlayerView).apply {
      useController = false
      setShowBuffering(PlayerView.SHOW_BUFFERING_NEVER)
      setShutterBackgroundColor(Color.TRANSPARENT)
      resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
    }
    slot.addView(pv, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT, Gravity.TOP or Gravity.START))
    content.addView(slot, 0, FrameLayout.LayoutParams(0, 0, Gravity.TOP or Gravity.START))

    inlineVideoSlot = slot
    inlinePlayerView = pv
    return slot to pv
  }

  fun setInlineVideoSurface(spec: InlineSurfaceSpec) {
    runOnUiThread {
      if (isFinishing || isDestroyed) return@runOnUiThread
      lastInlineSpec = if (spec.visible) spec else null
      if (inPipMode) return@runOnUiThread
      if (!spec.visible) {
        inlineSurfaceActive = false
        inlineActiveId = ""
        inlineVideoSlot?.visibility = View.GONE
        inlinePlayerView?.player = null
        return@runOnUiThread
      }
      val host = ensureInlineVideoHost() ?: return@runOnUiThread
      val (slot, pv) = host
      val content = findViewById<ViewGroup>(android.R.id.content) ?: return@runOnUiThread
      val web = findWebView(content) ?: return@runOnUiThread

      val density = resources.displayMetrics.density.coerceAtLeast(1f)
      val scaleX = if (spec.viewportWidth.isFinite() && spec.viewportWidth > 1f && web.width > 0) web.width / spec.viewportWidth else density
      val scaleY = if (spec.viewportHeight.isFinite() && spec.viewportHeight > 1f && web.height > 0) web.height / spec.viewportHeight else density
      if (!scaleX.isFinite() || !scaleY.isFinite() || !spec.x.isFinite() || !spec.y.isFinite() || !spec.width.isFinite() || !spec.height.isFinite()) {
        inlineSurfaceActive = false
        inlineActiveId = ""
        slot.visibility = View.GONE
        pv.player = null
        return@runOnUiThread
      }

      val webLoc = IntArray(2)
      val contentLoc = IntArray(2)
      web.getLocationInWindow(webLoc)
      content.getLocationInWindow(contentLoc)
      val baseOffsetX = webLoc[0] - contentLoc[0]
      val baseOffsetY = webLoc[1] - contentLoc[1]

      val visLeftPx = baseOffsetX + (spec.x * scaleX).roundToInt()
      val visTopPx = baseOffsetY + (spec.y * scaleY).roundToInt()
      val visWPx = (spec.width * scaleX).roundToInt().coerceAtLeast(0)
      val visHPx = (spec.height * scaleY).roundToInt().coerceAtLeast(0)

      if (visWPx < 2 || visHPx < 2) {
        inlineSurfaceActive = false
        inlineActiveId = ""
        slot.visibility = View.GONE
        pv.player = null
        return@runOnUiThread
      }
      inlineSurfaceActive = true
      inlineActiveId = spec.id

      val slotParams = (slot.layoutParams as? FrameLayout.LayoutParams)
        ?: FrameLayout.LayoutParams(visWPx, visHPx, Gravity.TOP or Gravity.START)
      if (slotParams.width != visWPx || slotParams.height != visHPx ||
        slotParams.leftMargin != 0 || slotParams.topMargin != 0
      ) {
        slotParams.width = visWPx
        slotParams.height = visHPx
        slotParams.leftMargin = 0
        slotParams.topMargin = 0
        slotParams.gravity = Gravity.TOP or Gravity.START
        slot.layoutParams = slotParams
      }
      // Translate instead of mutating layout margins so dragging the mini-player
      // doesn't trigger a full-activity layout pass on every pointermove frame.
      slot.translationX = visLeftPx.toFloat()
      slot.translationY = visTopPx.toFloat()

      val nextRadius = (spec.cornerRadius.coerceAtLeast(0f) * scaleX)
      if (kotlin.math.abs(nextRadius - inlineCornerRadiusPx) > 0.5f) {
        inlineCornerRadiusPx = nextRadius
        slot.clipToOutline = nextRadius > 0.5f
        slot.invalidateOutline()
      } else if (slot.clipToOutline) {
        slot.invalidateOutline()
      }

      val stageWPx = (spec.stageWidth * scaleX).roundToInt().coerceAtLeast(visWPx)
      val stageHPx = (spec.stageHeight * scaleY).roundToInt().coerceAtLeast(visHPx)
      val pvParams = (pv.layoutParams as? FrameLayout.LayoutParams)
        ?: FrameLayout.LayoutParams(stageWPx, stageHPx, Gravity.TOP or Gravity.START)
      if (pvParams.width != stageWPx || pvParams.height != stageHPx) {
        pvParams.width = stageWPx
        pvParams.height = stageHPx
        pvParams.gravity = Gravity.TOP or Gravity.START
        pv.layoutParams = pvParams
      }
      pv.translationX = (spec.stageX - spec.x) * scaleX
      pv.translationY = (spec.stageY - spec.y) * scaleY
      if (spec.fillZoom) {
        pv.resizeMode = AspectRatioFrameLayout.RESIZE_MODE_ZOOM
        pv.scaleX = 1f
        pv.scaleY = 1f
      } else {
        val zoom = spec.zoomScale.coerceIn(0.95f, 3.0f)
        pv.resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
        pv.scaleX = zoom
        pv.scaleY = zoom
      }

      if (!inlineVideoForeground) return@runOnUiThread

      val player = PlaybackService.instance?.currentPlayer()
      val matchesVideo = player != null &&
        player.mediaMetadata.extras?.getBoolean("youtubeVideo") == true &&
        (spec.id.isEmpty() || player.currentMediaItem?.mediaId == spec.id)
      if (matchesVideo && player != null) {
        player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
          .setTrackTypeDisabled(C.TRACK_TYPE_VIDEO, false)
          .build()
        if (pv.player !== player) pv.player = player
        if (slot.visibility != View.VISIBLE) slot.visibility = View.VISIBLE
      } else {
        pv.player = null
        if (slot.visibility != View.GONE) slot.visibility = View.GONE
      }
    }
  }

  fun onInlineVideoStarted(mediaId: String) {
    runOnUiThread {
      if (isFinishing || isDestroyed) return@runOnUiThread
      val player = PlaybackService.instance?.currentPlayer() ?: return@runOnUiThread
      if (player.mediaMetadata.extras?.getBoolean("youtubeVideo") != true) return@runOnUiThread
      if (!inlineVideoForeground || !inlineSurfaceActive) return@runOnUiThread
      if (inlineActiveId.isNotEmpty() && mediaId != inlineActiveId) return@runOnUiThread
      val (slot, pv) = ensureInlineVideoHost() ?: return@runOnUiThread
      player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
        .setTrackTypeDisabled(C.TRACK_TYPE_VIDEO, false)
        .build()
      if (pv.player !== player) pv.player = player
      slot.visibility = View.VISIBLE
      syncKeepScreenOn()
    }
  }

  fun clearInlineVideoSurface() {
    runOnUiThread {
      lastInlineSpec = null
      inlineSurfaceActive = false
      inlineActiveId = ""
      inlineVideoKeepScreenOn = false
      inlinePlayerView?.player = null
      inlineVideoSlot?.visibility = View.GONE
      syncKeepScreenOn()
    }
  }

  fun dispatchShowNativeVideoToWebView(id: String) {
    window.decorView.post {
      findWebView(window.decorView)?.evaluateJavascript(
        "window.dispatchEvent(new CustomEvent('dmusic-show-native-video', { detail: ${JSONObject.quote(id)} }))",
        null
      )
    }
  }

  override fun onDestroy() {
    runCatching { unregisterReceiver(pipActionReceiver) }
    pipExitNotifyRunnable?.let { window.decorView.removeCallbacks(it) }
    pipExitNotifyRunnable = null
    widgetIntentHandler.removeCallbacksAndMessages(null)
    lastInlineSpec = null
    inlinePlayerView?.player = null
    inlinePlayerView = null
    inlineVideoSlot = null
    inlineSurfaceActive = false
    pipVideoActive = false
    pipVideoPlaying = false
    pipActiveId = ""
    lastPipSignature = ""
    inPipMode = false
    if (instance === this) instance = null
    inlineVideoKeepScreenOn = false
    videoFullscreen = false
    videoFullscreenManual = false
    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    super.onDestroy()
  }
}
