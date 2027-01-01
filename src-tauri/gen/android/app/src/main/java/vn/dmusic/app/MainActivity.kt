package vn.dmusic.app

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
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
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Outline
import android.graphics.Paint
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.Icon
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.util.Rational
import android.view.Choreographer
import android.view.Gravity
import android.view.LayoutInflater
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.view.WindowManager
import android.view.animation.PathInterpolator
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.PopupWindow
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
import app.tauri.plugin.JSObject
import org.json.JSONObject
import org.json.JSONArray
import kotlin.math.abs
import kotlin.math.hypot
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
    val fillZoom: Boolean,
    val miniMode: Boolean = false,
    val miniCorner: String = "br",
    val safeTopDp: Float = 0f,
    val safeBottomDp: Float = 0f
  )

  private val widgetIntentHandler = Handler(Looper.getMainLooper())
  private var widgetIntentGeneration = 0L
  private var inlineVideoSlot: FrameLayout? = null
  @Volatile var inlinePlayerView: PlayerView? = null
    private set
  @Volatile var inlineSurfaceActive: Boolean = false
    private set
  private var inlineCornerRadiusPx: Float = 0f
  private var inlineSlotW: Int = -1
  private var inlineSlotH: Int = -1
  private var inlinePvW: Int = -1
  private var inlinePvH: Int = -1
  private var inlineZoomScale: Float = -1f
  private var inlineFillZoom: Boolean? = null
  private var inlineBaseOffsetX: Int = 0
  private var inlineBaseOffsetY: Int = 0
  private var inlineLastWebW: Int = -1
  private var inlineLastWebH: Int = -1
  private var inlineActiveId: String = ""

  // Native single-window PopupWindow mini-player (keeps SurfaceView + border + controls locked at 0px drift!).
  private var miniPopup: PopupWindow? = null
  private var miniContainer: FrameLayout? = null
  private var miniPlayerView: PlayerView? = null
  private var miniPlayBtnIcon: MiniGlyphView? = null
  private var miniProgressFill: View? = null
  private var miniActive: Boolean = false
  private var miniWidthPx: Int = 0
  private var miniHeightPx: Int = 0
  private var miniCornerRadiusPx: Float = 0f
  private var miniCorner: String = "br"
  private var miniSafeTopDp: Float = 0f
  private var miniSafeBottomDp: Float = 0f
  private var miniX: Int = 0
  private var miniY: Int = 0
  private var pendingMiniX: Int = 0
  private var pendingMiniY: Int = 0
  private var miniChoreographerScheduled: Boolean = false
  private var miniDragging: Boolean = false
  private var miniDownRawX: Float = 0f
  private var miniDownRawY: Float = 0f
  private var miniOriginX: Int = 0
  private var miniOriginY: Int = 0
  private var miniSnapAnimator: ValueAnimator? = null
  private var miniEnterDoneForId: String = ""
  private var miniClosing: Boolean = false
  private var miniDragFrames: Int = 0
  private var miniSnapFrames: Int = 0
  private var miniDroppedFrames: Int = 0
  private var miniEventSeq: Long = 0L
  private var pipRestoreGen: Long = 0L
  private var miniLastFrameNs: Long = 0L
  private val miniFrameDeltasMs = ArrayList<Float>(512)
  private val miniProgressHandler = Handler(Looper.getMainLooper())
  private val miniProgressRunnable = object : Runnable {
    override fun run() {
      if (!miniActive || miniPopup?.isShowing != true) return
      val player = PlaybackService.instance?.currentPlayer()
      val isPlaying = player != null &&
        player.mediaMetadata.extras?.getBoolean("youtubeVideo") == true &&
        player.playWhenReady &&
        player.playbackState in intArrayOf(Player.STATE_BUFFERING, Player.STATE_READY)
      miniPlayBtnIcon?.setPlaying(isPlaying)
      val dur = player?.duration ?: 0L
      val pos = player?.currentPosition ?: 0L
      val ratio = if (dur > 0L && dur != C.TIME_UNSET) (pos.toFloat() / dur.toFloat()).coerceIn(0f, 1f) else 0f
      miniProgressFill?.scaleX = ratio
      miniProgressHandler.postDelayed(this, 250L)
    }
  }
  private val miniFrameCallback = Choreographer.FrameCallback { frameTimeNanos ->
    miniChoreographerScheduled = false
    if (!miniActive || miniPopup?.isShowing != true) return@FrameCallback
    if (miniLastFrameNs > 0L) {
      val dtMs = (frameTimeNanos - miniLastFrameNs) / 1_000_000f
      if (dtMs > 33.4f) miniDroppedFrames++
      if (dtMs >= 0.5f) {
        if (miniFrameDeltasMs.size >= 512) miniFrameDeltasMs.removeAt(0)
        miniFrameDeltasMs.add(dtMs)
      }
    }
    miniLastFrameNs = frameTimeNanos
    applyMiniPopupPosition(pendingMiniX, pendingMiniY)
    if (miniDragging) miniDragFrames++
  }

  private class MiniGlyphView(context: Context, private val kind: String) : View(context) {
    private var playing: Boolean = true
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = Color.WHITE
      style = Paint.Style.FILL
      strokeCap = Paint.Cap.ROUND
    }
    fun setPlaying(next: Boolean) {
      if (playing != next) {
        playing = next
        invalidate()
      }
    }
    override fun onDraw(canvas: Canvas) {
      val w = width.toFloat()
      val h = height.toFloat()
      val cx = w / 2f
      val cy = h / 2f
      if (kind == "close") {
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = (w * 0.068f).coerceAtLeast(2.2f)
        val r = w * 0.165f
        canvas.drawLine(cx - r, cy - r, cx + r, cy + r, paint)
        canvas.drawLine(cx + r, cy - r, cx - r, cy + r, paint)
      } else if (playing) {
        paint.style = Paint.Style.FILL
        val barW = w * 0.095f
        val barH = h * 0.34f
        val gap = w * 0.11f
        canvas.drawRoundRect(cx - gap / 2f - barW, cy - barH / 2f, cx - gap / 2f, cy + barH / 2f, barW / 3f, barW / 3f, paint)
        canvas.drawRoundRect(cx + gap / 2f, cy - barH / 2f, cx + gap / 2f + barW, cy + barH / 2f, barW / 3f, barW / 3f, paint)
      } else {
        paint.style = Paint.Style.FILL
        val path = android.graphics.Path().apply {
          val ox = cx - w * 0.13f
          val oy = cy - h * 0.2f
          moveTo(ox, oy)
          lineTo(ox + w * 0.34f, cy)
          lineTo(ox, cy + h * 0.2f)
          close()
        }
        canvas.drawPath(path, paint)
      }
    }
  }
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
      dismissMiniPopupImmediate()
      val host = ensureInlineVideoHost()
      val player = PlaybackService.instance?.currentPlayer()
      val ready = isPipMediaReady(player)
      if (host != null && ready && player != null) {
        web?.evaluateJavascript("document.documentElement.classList.add('yt-in-pip')", null)
        web?.visibility = View.INVISIBLE
        val (slot, pv) = host
        enableVideoTrackIfNeeded(player)
        inlineCornerRadiusPx = 0f
        inlineSlotW = -1
        inlineSlotH = -1
        inlinePvW = -1
        inlinePvH = -1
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
        inlineZoomScale = -1f
        inlineFillZoom = null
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
      // Single restore owner after PiP: wait for WebView/decor layout to exit PINNED bounds (with generation guard).
      val gen = ++pipRestoreGen
      val spec = lastInlineSpec
      val notifyExit = Runnable {
        pipExitNotifyRunnable = null
        if (!isFinishing && !isDestroyed && !inPipMode && gen == pipRestoreGen) {
          findWebView(window.decorView)?.evaluateJavascript(
            "document.documentElement.classList.remove('yt-in-pip');window.dispatchEvent(new CustomEvent('dmusic-pip-changed', { detail: { inPip: false } }))",
            null
          )
        }
      }
      if (spec != null && spec.visible) {
        if (spec.miniMode) {
          val decor = window.decorView
          var restored = false
          val doRestore = {
            if (!restored && !isFinishing && !isDestroyed && !inPipMode && gen == pipRestoreGen) {
              restored = true
              val latest = lastInlineSpec
              if (latest != null && latest.visible && latest.miniMode) {
                setInlineVideoSurface(latest)
              }
              notifyExit.run()
            }
          }
          val layoutListener = object : View.OnLayoutChangeListener {
            override fun onLayoutChange(v: View?, l: Int, t: Int, r: Int, b: Int, ol: Int, ot: Int, or: Int, ob: Int) {
              val w = (r - l)
              val h = (b - t)
              if (w > 650 || h > 650) {
                decor.removeOnLayoutChangeListener(this)
                doRestore()
              }
            }
          }
          decor.addOnLayoutChangeListener(layoutListener)
          pipExitNotifyRunnable = Runnable {
            decor.removeOnLayoutChangeListener(layoutListener)
            doRestore()
          }
          decor.postDelayed(pipExitNotifyRunnable!!, 260L)
        } else {
          setInlineVideoSurface(spec)
          pipExitNotifyRunnable = notifyExit
          window.decorView.post(notifyExit)
        }
      } else {
        inlineSurfaceActive = false
        inlineActiveId = ""
        dismissMiniPopupImmediate()
        inlineVideoSlot?.visibility = View.GONE
        inlinePlayerView?.player = null
        pipExitNotifyRunnable = notifyExit
        window.decorView.post(notifyExit)
      }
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
      if (miniActive && miniPopup?.isShowing == true && !inPipMode) {
        // Rebase/cancel any active drag across rotation so origin never goes stale (M09).
        if (miniChoreographerScheduled) {
          Choreographer.getInstance().removeFrameCallback(miniFrameCallback)
          miniChoreographerScheduled = false
        }
        miniDragging = false
        miniSnapAnimator?.cancel()
        miniSnapAnimator = null
        val spec = lastInlineSpec
        if (spec != null && spec.miniMode) {
          showOrUpdateMiniPopup(spec)
        } else {
          val (nx, ny) = computeMiniCornerOrigin(miniCorner)
          applyMiniPopupPosition(nx, ny)
        }
      }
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
        enableVideoTrackIfNeeded(player)
        val spec = lastInlineSpec
        if (spec != null && spec.miniMode) {
          showOrUpdateMiniPopup(spec)
        } else {
          inlinePlayerView?.let { pv -> if (pv.player !== player) pv.player = player }
          inlineVideoSlot?.visibility = View.VISIBLE
        }
      } else {
        inlineSurfaceActive = false
        inlineActiveId = ""
        dismissMiniPopupImmediate()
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
    dismissMiniPopupImmediate()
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

  private fun enableVideoTrackIfNeeded(player: Player) {
    if (player.trackSelectionParameters.disabledTrackTypes.contains(C.TRACK_TYPE_VIDEO)) {
      player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
        .setTrackTypeDisabled(C.TRACK_TYPE_VIDEO, false)
        .build()
    }
  }

  private fun dispatchMiniEvent(name: String, detailJson: String) {
    window.decorView.post {
      if (isFinishing || isDestroyed) return@post
      findWebView(window.decorView)?.evaluateJavascript(
        "window.dispatchEvent(new CustomEvent('$name', { detail: $detailJson }))",
        null
      )
    }
  }

  private fun measureMiniSurfaceRelativeOffsetPx(): Int {
    val c = miniContainer ?: return 0
    val pv = miniPlayerView ?: return 0
    val cLoc = IntArray(2)
    val pLoc = IntArray(2)
    c.getLocationInWindow(cLoc)
    pv.getLocationInWindow(pLoc)
    return maxOf(abs(pLoc[0] - cLoc[0]), abs(pLoc[1] - cLoc[1]))
  }

  private fun computeResponsiveMiniSize(vw: Int, vh: Int, density: Float): Pair<Int, Int> {
    val marginX = (10f * density).roundToInt()
    val maxW = (vw - marginX * 2).coerceAtLeast(1)
    val capW = if (vw < (340f * density).roundToInt()) (vw * 0.72f).roundToInt().coerceAtMost(maxW) else maxW
    var w = (214f * density).roundToInt().coerceAtMost(capW).coerceAtLeast(minOf((112f * density).roundToInt(), maxW))
    var h = (w * 9f / 16f).roundToInt().coerceAtLeast(1)
    val maxH = (vh * 0.45f).roundToInt().coerceAtLeast(1)
    if (h > maxH) {
      h = maxH
      w = (h * 16f / 9f).roundToInt().coerceAtMost(maxW).coerceAtLeast(1)
    }
    return w to h
  }

  private fun miniSafeBounds(): IntArray {
    val web = findWebView(window.decorView)
    val vw = (web?.width ?: window.decorView.width).coerceAtLeast(120)
    val vh = (web?.height ?: window.decorView.height).coerceAtLeast(120)
    val density = resources.displayMetrics.density.coerceAtLeast(1f)
    val isLandscape = vw > vh
    val marginX = (10f * density).roundToInt().coerceAtMost((vw / 10).coerceAtLeast(0))
    val minX = marginX
    val maxX = (vw - miniWidthPx - marginX).coerceAtLeast(minX)
    val minY = if (isLandscape) (12f * density).roundToInt() else ((miniSafeTopDp + 58f) * density).roundToInt()
    val bottomClearDp = if (isLandscape) (miniSafeBottomDp + 76f) else (miniSafeBottomDp + 144f)
    val maxY = (vh - miniHeightPx - (bottomClearDp * density).roundToInt()).coerceAtLeast(minY)
    return intArrayOf(minX, maxX, minY, maxY, vw, vh)
  }

  private fun computeMiniCornerOrigin(corner: String): Pair<Int, Int> {
    val b = miniSafeBounds()
    val x = if (corner.endsWith("l")) b[0] else b[1]
    val y = if (corner.startsWith("t")) b[2] else b[3]
    return x to y
  }

  private fun clampMiniOrigin(x: Int, y: Int): Pair<Int, Int> {
    val b = miniSafeBounds()
    return x.coerceIn(b[0], b[1]) to y.coerceIn(b[2], b[3])
  }

  private fun pickNearestMiniCorner(x: Int, y: Int): String {
    val corners = arrayOf("tl", "tr", "bl", "br")
    var best = "br"
    var bestDist = Double.POSITIVE_INFINITY
    for (c in corners) {
      val (cx, cy) = computeMiniCornerOrigin(c)
      val d = hypot((x - cx).toDouble(), (y - cy).toDouble())
      if (d < bestDist) {
        bestDist = d
        best = c
      }
    }
    return best
  }

  private fun applyMiniPopupPosition(x: Int, y: Int, sizeChanged: Boolean = false) {
    val popup = miniPopup ?: return
    val clamped = clampMiniOrigin(x, y)
    if (!sizeChanged && miniX == clamped.first && miniY == clamped.second) return
    miniX = clamped.first
    miniY = clamped.second
    if (popup.isShowing) {
      if (sizeChanged) {
        popup.update(miniX, miniY, miniWidthPx, miniHeightPx)
      } else {
        popup.update(miniX, miniY, -1, -1)
      }
    }
  }

  private fun snapMiniToNearestCorner() {
    val targetCorner = pickNearestMiniCorner(miniX, miniY)
    val (destX, destY) = computeMiniCornerOrigin(targetCorner)
    val startX = miniX
    val startY = miniY
    miniSnapAnimator?.cancel()
    miniSnapFrames = 0
    if (startX == destX && startY == destY) {
      miniCorner = targetCorner
      val seq = ++miniEventSeq
      dispatchMiniEvent("dmusic-mini-corner", "{\"corner\":\"$targetCorner\",\"id\":${JSONObject.quote(inlineActiveId)},\"seq\":$seq}")
      return
    }
    miniSnapAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
      duration = 210L
      interpolator = PathInterpolator(0.22f, 1f, 0.36f, 1f)
      addUpdateListener { anim ->
        val f = anim.animatedValue as Float
        val nx = (startX + (destX - startX) * f).roundToInt()
        val ny = (startY + (destY - startY) * f).roundToInt()
        miniSnapFrames++
        applyMiniPopupPosition(nx, ny)
      }
      addListener(object : AnimatorListenerAdapter() {
        private var cancelled = false
        override fun onAnimationCancel(animation: Animator) { cancelled = true }
        override fun onAnimationEnd(animation: Animator) {
          miniSnapAnimator = null
          if (!cancelled) {
            miniCorner = targetCorner
            val relOff = measureMiniSurfaceRelativeOffsetPx()
            val seq = ++miniEventSeq
            Log.i("DMusicMini", "snap corner=$targetCorner x=$miniX y=$miniY dragFrames=$miniDragFrames snapFrames=$miniSnapFrames relOffsetPx=$relOff")
            dispatchMiniEvent("dmusic-mini-corner", "{\"corner\":\"$targetCorner\",\"id\":${JSONObject.quote(inlineActiveId)},\"seq\":$seq}")
          }
        }
      })
      start()
    }
  }

  private fun ensureMiniPopup(): PopupWindow {
    miniPopup?.let { return it }
    val density = resources.displayMetrics.density.coerceAtLeast(1f)
    val radiusPx = 13f * density
    miniCornerRadiusPx = radiusPx

    val roundOutline = object : ViewOutlineProvider() {
      override fun getOutline(view: View, outline: Outline) {
        outline.setRoundRect(0, 0, view.width, view.height, miniCornerRadiusPx)
      }
    }

    val container = FrameLayout(this).apply {
      setBackgroundColor(Color.BLACK)
      clipChildren = true
      clipToPadding = true
      outlineProvider = roundOutline
      clipToOutline = true
    }

    val pv = (LayoutInflater.from(this).inflate(R.layout.inline_video_surface, container, false) as PlayerView).apply {
      useController = false
      setShowBuffering(PlayerView.SHOW_BUFFERING_NEVER)
      setShutterBackgroundColor(Color.TRANSPARENT)
      resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
      outlineProvider = roundOutline
      clipToOutline = true
    }
    pv.videoSurfaceView?.let { sv ->
      sv.outlineProvider = roundOutline
      sv.clipToOutline = true
    }
    container.addView(pv, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))

    val overlay = FrameLayout(this)
    // Subtle top gradient scrim for Pause/Close legibility
    overlay.addView(View(this).apply {
      background = GradientDrawable(
        GradientDrawable.Orientation.TOP_BOTTOM,
        intArrayOf(0x8F000000.toInt(), Color.TRANSPARENT)
      )
    }, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, (54f * density).roundToInt(), Gravity.TOP))

    val btnSize = (30f * density).roundToInt()
    val btnPad = (7f * density).roundToInt()
    fun makeCircleBtn(kind: String, contentDesc: String, gravity: Int, onClick: () -> Unit): FrameLayout {
      val glyph = MiniGlyphView(this, kind)
      if (kind == "playpause") miniPlayBtnIcon = glyph
      return FrameLayout(this).apply {
        contentDescription = contentDesc
        background = GradientDrawable().apply {
          shape = GradientDrawable.OVAL
          setColor(0xC20C0D12.toInt())
          setStroke((1f * density).roundToInt().coerceAtLeast(1), 0x42FFFFFF)
        }
        addView(glyph, FrameLayout.LayoutParams(btnSize, btnSize, Gravity.CENTER))
        layoutParams = FrameLayout.LayoutParams(btnSize, btnSize, gravity).apply {
          setMargins(btnPad, btnPad, btnPad, btnPad)
        }
        setOnClickListener { onClick() }
      }
    }

    overlay.addView(makeCircleBtn("playpause", "Phát hoặc tạm dừng", Gravity.TOP or Gravity.START) {
      val player = PlaybackService.instance?.currentPlayer()
      val targetId = inlineActiveId
      if (player != null && player.mediaMetadata.extras?.getBoolean("youtubeVideo") == true &&
        (targetId.isEmpty() || player.currentMediaItem?.mediaId == targetId)
      ) {
        val willPlay = !(player.playWhenReady && player.playbackState in intArrayOf(Player.STATE_BUFFERING, Player.STATE_READY))
        if (!willPlay) {
          player.pause()
        } else {
          if (player.playbackState == Player.STATE_IDLE) player.prepare()
          if (player.playbackState == Player.STATE_ENDED) player.seekToDefaultPosition()
          player.play()
        }
        miniPlayBtnIcon?.setPlaying(willPlay)
        val seq = ++miniEventSeq
        // Report explicit resulting state (M01) with active media ID + seq (M02) so JS never double-toggles!
        dispatchMiniEvent("dmusic-mini-action", "{\"action\":\"state\",\"playing\":$willPlay,\"id\":${JSONObject.quote(targetId)},\"seq\":$seq}")
      }
    })

    overlay.addView(makeCircleBtn("close", "Đóng video thu nhỏ", Gravity.TOP or Gravity.END) {
      if (miniClosing) return@makeCircleBtn
      miniClosing = true
      val targetId = inlineActiveId
      val seq = ++miniEventSeq
      dispatchMiniEvent("dmusic-mini-action", "{\"action\":\"close\",\"id\":${JSONObject.quote(targetId)},\"seq\":$seq}")
      dismissMiniPopupAnimated()
    })

    // Bottom 3dp progress bar
    val trackH = (3f * density).roundToInt().coerceAtLeast(2)
    val track = FrameLayout(this).apply {
      setBackgroundColor(0x40FFFFFF)
    }
    val fill = View(this).apply {
      setBackgroundColor(0xFFFF4769.toInt())
      pivotX = 0f
      scaleX = 0f
    }
    miniProgressFill = fill
    track.addView(fill, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
    overlay.addView(track, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, trackH, Gravity.BOTTOM))

    // Crisp 1dp rounded outer border drawn natively ABOVE video inside the exact same Window!
    overlay.addView(View(this).apply {
      background = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = radiusPx
        setColor(Color.TRANSPARENT)
        setStroke((1f * density).roundToInt().coerceAtLeast(1), 0x40FFFFFF)
      }
    }, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))

    val touchSlop = 6f * density
    overlay.setOnTouchListener { _, ev ->
      when (ev.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          miniSnapAnimator?.cancel()
          miniSnapAnimator = null
          miniDragging = false
          miniDownRawX = ev.rawX
          miniDownRawY = ev.rawY
          miniOriginX = miniX
          miniOriginY = miniY
          miniLastFrameNs = 0L
          miniDragFrames = 0
          miniFrameDeltasMs.clear()
          true
        }
        MotionEvent.ACTION_MOVE -> {
          val dx = ev.rawX - miniDownRawX
          val dy = ev.rawY - miniDownRawY
          if (!miniDragging && hypot(dx.toDouble(), dy.toDouble()) > touchSlop) {
            miniDragging = true
          }
          if (miniDragging) {
            val clamped = clampMiniOrigin((miniOriginX + dx).roundToInt(), (miniOriginY + dy).roundToInt())
            pendingMiniX = clamped.first
            pendingMiniY = clamped.second
            if (!miniChoreographerScheduled) {
              miniChoreographerScheduled = true
              Choreographer.getInstance().postFrameCallback(miniFrameCallback)
            }
          }
          true
        }
        MotionEvent.ACTION_UP -> {
          if (miniChoreographerScheduled) {
            Choreographer.getInstance().removeFrameCallback(miniFrameCallback)
            miniChoreographerScheduled = false
          }
          if (!miniDragging) {
            val seq = ++miniEventSeq
            dispatchMiniEvent("dmusic-mini-action", "{\"action\":\"expand\",\"id\":${JSONObject.quote(inlineActiveId)},\"seq\":$seq}")
          } else {
            applyMiniPopupPosition(
              (miniOriginX + ev.rawX - miniDownRawX).roundToInt(),
              (miniOriginY + ev.rawY - miniDownRawY).roundToInt(),
            )
            miniDragging = false
            snapMiniToNearestCorner()
          }
          true
        }
        MotionEvent.ACTION_CANCEL -> {
          if (miniChoreographerScheduled) {
            Choreographer.getInstance().removeFrameCallback(miniFrameCallback)
            miniChoreographerScheduled = false
            if (miniDragging) applyMiniPopupPosition(pendingMiniX, pendingMiniY)
          }
          if (miniDragging) {
            miniDragging = false
            snapMiniToNearestCorner()
          }
          true
        }
        else -> false
      }
    }

    container.addView(overlay, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))

    val popup = PopupWindow(container, miniWidthPx.coerceAtLeast(2), miniHeightPx.coerceAtLeast(2), false).apply {
      isFocusable = false
      // Keep this non-focusable window behind the IME while the WebView is editing.
      inputMethodMode = PopupWindow.INPUT_METHOD_NEEDED
      isOutsideTouchable = false
      isClippingEnabled = false
      animationStyle = 0
      setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
        elevation = 14f * density
      }
    }
    miniContainer = container
    miniPlayerView = pv
    miniPopup = popup
    return popup
  }

  private fun showOrUpdateMiniPopup(spec: InlineSurfaceSpec) {
    val content = findViewById<ViewGroup>(android.R.id.content) ?: return
    val web = findWebView(content) ?: return
    val density = resources.displayMetrics.density.coerceAtLeast(1f)
    miniSafeTopDp = spec.safeTopDp
    miniSafeBottomDp = spec.safeBottomDp
    val vw = (web.width).takeIf { it > 0 } ?: window.decorView.width.coerceAtLeast(120)
    val vh = (web.height).takeIf { it > 0 } ?: window.decorView.height.coerceAtLeast(120)
    val (nextW, nextH) = computeResponsiveMiniSize(vw, vh, density)
    val sizeChanged = nextW != miniWidthPx || nextH != miniHeightPx
    miniWidthPx = nextW
    miniHeightPx = nextH
    if (!miniActive && spec.miniCorner.isNotBlank() && !miniDragging && miniSnapAnimator == null) {
      miniCorner = spec.miniCorner
    }

    inlineSurfaceActive = true
    inlineActiveId = spec.id
    inlinePlayerView?.player = null
    inlineVideoSlot?.visibility = View.GONE

    if (!inlineVideoForeground || inPipMode) return
    val player = PlaybackService.instance?.currentPlayer()
    val matchesVideo = player != null &&
      player.mediaMetadata.extras?.getBoolean("youtubeVideo") == true &&
      (spec.id.isEmpty() || player.currentMediaItem?.mediaId == spec.id)
    if (!matchesVideo || player == null) {
      dismissMiniPopupImmediate()
      return
    }
    enableVideoTrackIfNeeded(player)

    val popup = ensureMiniPopup()
    miniContainer?.animate()?.cancel()
    miniContainer?.apply {
      alpha = 1f
      scaleX = 1f
      scaleY = 1f
      translationY = 0f
    }
    miniClosing = false
    miniActive = true
    if (miniPlayerView?.player !== player) miniPlayerView?.player = player
    if (sizeChanged) {
      miniContainer?.invalidateOutline()
      miniPlayerView?.invalidateOutline()
      miniPlayerView?.videoSurfaceView?.invalidateOutline()
    }

    val (cx, cy) = computeMiniCornerOrigin(miniCorner)
    if (!popup.isShowing) {
      if (web.windowToken == null) {
        web.post { if (miniActive && lastInlineSpec?.miniMode == true) showOrUpdateMiniPopup(spec) }
        return
      }
      miniX = cx
      miniY = cy
      popup.width = miniWidthPx
      popup.height = miniHeightPx
      miniContainer?.apply {
        alpha = 0.78f
        scaleX = 1.06f
        scaleY = 1.06f
        translationY = -12f * density
      }
      popup.showAtLocation(web, Gravity.NO_GRAVITY, miniX, miniY)
      Log.i("DMusicMini", "show corner=$miniCorner x=$miniX y=$miniY w=$miniWidthPx h=$miniHeightPx")
      if (miniEnterDoneForId != spec.id) {
        miniEnterDoneForId = spec.id
        miniContainer?.animate()
          ?.setListener(null)
          ?.alpha(1f)
          ?.scaleX(1f)
          ?.scaleY(1f)
          ?.translationY(0f)
          ?.setDuration(155L)
          ?.setInterpolator(PathInterpolator(0.22f, 1f, 0.36f, 1f))
          ?.start()
      } else {
        miniContainer?.apply {
          alpha = 1f; scaleX = 1f; scaleY = 1f; translationY = 0f
        }
      }
    } else if (!miniDragging && miniSnapAnimator == null && (miniX != cx || miniY != cy || sizeChanged)) {
      applyMiniPopupPosition(cx, cy, sizeChanged)
    }
    // Always restart progress ticker on show/reopen even if popup was mid-close animation (M07).
    miniProgressHandler.removeCallbacks(miniProgressRunnable)
    miniProgressHandler.post(miniProgressRunnable)
    dispatchMiniEvent("dmusic-mini-native-ready", "{\"visible\":true,\"id\":${JSONObject.quote(spec.id)}}")
  }

  private fun dismissMiniPopupAnimated() {
    val popup = miniPopup ?: return
    val container = miniContainer
    miniProgressHandler.removeCallbacks(miniProgressRunnable)
    miniSnapAnimator?.cancel()
    miniSnapAnimator = null
    if (miniChoreographerScheduled) {
      Choreographer.getInstance().removeFrameCallback(miniFrameCallback)
      miniChoreographerScheduled = false
    }
    miniActive = false
    miniDragging = false
    miniEnterDoneForId = ""
    if (!popup.isShowing || container == null) {
      miniPlayerView?.player = null
      miniClosing = false
      return
    }
    val density = resources.displayMetrics.density.coerceAtLeast(1f)
    var closeCancelled = false
    container.animate()?.cancel()
    container.animate()
      ?.alpha(0f)
      ?.scaleX(0.86f)
      ?.scaleY(0.86f)
      ?.translationY(10f * density)
      ?.setDuration(120L)
      ?.setInterpolator(PathInterpolator(0.4f, 0f, 1f, 1f))
      ?.setListener(object : AnimatorListenerAdapter() {
        override fun onAnimationCancel(animation: Animator) { closeCancelled = true }
        override fun onAnimationEnd(animation: Animator) {
          if (closeCancelled || miniActive) return
          miniPlayerView?.player = null
          runCatching { if (popup.isShowing) popup.dismiss() }
          container.alpha = 1f; container.scaleX = 1f; container.scaleY = 1f; container.translationY = 0f
          miniClosing = false
        }
      })
      ?.start()
  }

  private fun dismissMiniPopupImmediate() {
    miniProgressHandler.removeCallbacks(miniProgressRunnable)
    miniSnapAnimator?.cancel()
    miniSnapAnimator = null
    if (miniChoreographerScheduled) {
      Choreographer.getInstance().removeFrameCallback(miniFrameCallback)
      miniChoreographerScheduled = false
    }
    miniActive = false
    miniDragging = false
    miniClosing = false
    miniContainer?.animate()?.cancel()
    miniPlayerView?.player = null
    miniPopup?.let { p -> runCatching { if (p.isShowing) p.dismiss() } }
    dispatchMiniEvent("dmusic-mini-native-ready", "{\"visible\":false,\"id\":\"\"}")
  }

  fun getMiniMetricsJson(): JSObject {
    val sorted = miniFrameDeltasMs.sorted()
    val p50 = if (sorted.isNotEmpty()) sorted[sorted.size / 2] else 0f
    val p95 = if (sorted.isNotEmpty()) sorted[((sorted.size - 1) * 0.95f).roundToInt()] else 0f
    val maxMs = sorted.lastOrNull() ?: 0f
    val relOff = measureMiniSurfaceRelativeOffsetPx()
    return JSObject()
      .put("miniActive", miniActive)
      .put("popupShowing", miniPopup?.isShowing == true)
      .put("corner", miniCorner)
      .put("x", miniX)
      .put("y", miniY)
      .put("width", miniWidthPx)
      .put("height", miniHeightPx)
      .put("surfaceRelativeOffsetPx", relOff)
      .put("dragFrames", miniDragFrames)
      .put("snapFrames", miniSnapFrames)
      .put("droppedFrames", miniDroppedFrames)
      .put("sampleCount", sorted.size)
      .put("p50Ms", p50.toDouble())
      .put("p95Ms", p95.toDouble())
      .put("maxMs", maxMs.toDouble())
  }

  fun setInlineVideoSurface(spec: InlineSurfaceSpec) {
    runOnUiThread {
      if (isFinishing || isDestroyed) return@runOnUiThread
      lastInlineSpec = if (spec.visible) spec else null
      if (inPipMode) return@runOnUiThread
      if (!spec.visible) {
        inlineSurfaceActive = false
        inlineActiveId = ""
        dismissMiniPopupAnimated()
        inlineVideoSlot?.visibility = View.GONE
        inlinePlayerView?.player = null
        return@runOnUiThread
      }
      if (spec.miniMode) {
        showOrUpdateMiniPopup(spec)
        return@runOnUiThread
      }
      // Returning from mini mode to inline watch / fullscreen: close native popup synchronously.
      if (miniPopup?.isShowing == true || miniActive) {
        dismissMiniPopupImmediate()
      }
      miniEnterDoneForId = ""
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

      if (web.width != inlineLastWebW || web.height != inlineLastWebH) {
        val webLoc = IntArray(2)
        val contentLoc = IntArray(2)
        web.getLocationInWindow(webLoc)
        content.getLocationInWindow(contentLoc)
        inlineBaseOffsetX = webLoc[0] - contentLoc[0]
        inlineBaseOffsetY = webLoc[1] - contentLoc[1]
        inlineLastWebW = web.width
        inlineLastWebH = web.height
      }

      val visLeftPx = inlineBaseOffsetX + (spec.x * scaleX).roundToInt()
      val visTopPx = inlineBaseOffsetY + (spec.y * scaleY).roundToInt()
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

      // Position-only fast path: skip layoutParams, outline invalidation, zoom, and track selection rebuilds when unchanged!
      val sizeChanged = visWPx != inlineSlotW || visHPx != inlineSlotH
      if (sizeChanged) {
        inlineSlotW = visWPx
        inlineSlotH = visHPx
        val slotParams = (slot.layoutParams as? FrameLayout.LayoutParams)
          ?: FrameLayout.LayoutParams(visWPx, visHPx, Gravity.TOP or Gravity.START)
        slotParams.width = visWPx
        slotParams.height = visHPx
        slotParams.leftMargin = 0
        slotParams.topMargin = 0
        slotParams.gravity = Gravity.TOP or Gravity.START
        slot.layoutParams = slotParams
      }
      slot.translationX = visLeftPx.toFloat()
      slot.translationY = visTopPx.toFloat()

      val nextRadius = (spec.cornerRadius.coerceAtLeast(0f) * scaleX)
      val radiusChanged = abs(nextRadius - inlineCornerRadiusPx) > 0.5f
      if (radiusChanged || (sizeChanged && nextRadius > 0.5f)) {
        inlineCornerRadiusPx = nextRadius
        slot.clipToOutline = nextRadius > 0.5f
        slot.invalidateOutline()
      }

      val stageWPx = (spec.stageWidth * scaleX).roundToInt().coerceAtLeast(visWPx)
      val stageHPx = (spec.stageHeight * scaleY).roundToInt().coerceAtLeast(visHPx)
      if (stageWPx != inlinePvW || stageHPx != inlinePvH) {
        inlinePvW = stageWPx
        inlinePvH = stageHPx
        val pvParams = (pv.layoutParams as? FrameLayout.LayoutParams)
          ?: FrameLayout.LayoutParams(stageWPx, stageHPx, Gravity.TOP or Gravity.START)
        pvParams.width = stageWPx
        pvParams.height = stageHPx
        pvParams.gravity = Gravity.TOP or Gravity.START
        pv.layoutParams = pvParams
      }
      pv.translationX = (spec.stageX - spec.x) * scaleX
      pv.translationY = (spec.stageY - spec.y) * scaleY
      val clampedZoom = spec.zoomScale.coerceIn(0.95f, 3.0f)
      if (spec.fillZoom != inlineFillZoom || abs(clampedZoom - inlineZoomScale) > 0.005f) {
        inlineFillZoom = spec.fillZoom
        inlineZoomScale = clampedZoom
        if (spec.fillZoom) {
          pv.resizeMode = AspectRatioFrameLayout.RESIZE_MODE_ZOOM
          pv.scaleX = 1f
          pv.scaleY = 1f
        } else {
          pv.resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
          pv.scaleX = clampedZoom
          pv.scaleY = clampedZoom
        }
      }

      if (!inlineVideoForeground) return@runOnUiThread

      val player = PlaybackService.instance?.currentPlayer()
      val matchesVideo = player != null &&
        player.mediaMetadata.extras?.getBoolean("youtubeVideo") == true &&
        (spec.id.isEmpty() || player.currentMediaItem?.mediaId == spec.id)
      if (matchesVideo && player != null) {
        enableVideoTrackIfNeeded(player)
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
      val spec = lastInlineSpec
      if (spec != null && spec.miniMode) {
        showOrUpdateMiniPopup(spec)
        syncKeepScreenOn()
        return@runOnUiThread
      }
      val (slot, pv) = ensureInlineVideoHost() ?: return@runOnUiThread
      enableVideoTrackIfNeeded(player)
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
      dismissMiniPopupImmediate()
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
    dismissMiniPopupImmediate()
    miniPopup = null
    miniContainer = null
    miniPlayerView = null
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
