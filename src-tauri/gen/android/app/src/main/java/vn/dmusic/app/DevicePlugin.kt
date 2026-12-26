package vn.dmusic.app

import android.accounts.Account
import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import androidx.activity.result.ActivityResult
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.io.File
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.common.MimeTypes
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.auth.api.identity.RevokeAccessRequest
import com.google.android.gms.common.api.Scope

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
@TauriPlugin
class DevicePlugin(private val activity: Activity) : Plugin(activity) {
    private val executor = ContextCompat.getMainExecutor(activity)
    private var controllerFuture: com.google.common.util.concurrent.ListenableFuture<MediaController>? = null
    private var lastTracksRef: androidx.media3.common.Tracks? = null
    private var lastTracksIsVideo: Boolean = false
    private var lastQualitiesArr: org.json.JSONArray = org.json.JSONArray()

    private fun releaseFailedController(target: com.google.common.util.concurrent.ListenableFuture<MediaController>?) {
        if (target == null) return
        if (controllerFuture === target) controllerFuture = null
        runCatching { MediaController.releaseFuture(target) }
    }

    private fun withPlayer(invoke: Invoke, action: (MediaController) -> Unit) {
        var existing = controllerFuture
        if (existing != null && existing.isCancelled) {
            releaseFailedController(existing)
            existing = null
        } else if (existing != null && existing.isDone) {
            val ctrl = runCatching { existing.get() }.getOrNull()
            if (ctrl == null || !ctrl.isConnected) {
                releaseFailedController(existing)
                existing = null
            }
        }
        val future = existing ?: MediaController.Builder(activity, SessionToken(activity, ComponentName(activity, PlaybackService::class.java))).buildAsync().also { controllerFuture = it }
        future.addListener({
            try {
                action(future.get())
            } catch (_: Exception) {
                releaseFailedController(future)
                invoke.reject("media_unavailable")
            }
        }, executor)
    }
    @Command
    fun systemInsets(invoke: Invoke) {
        var top = MainActivity.insetTopDp
        var bottom = MainActivity.insetBottomDp
        if (top <= 0f && bottom <= 0f) {
            val density = activity.resources.displayMetrics.density.coerceAtLeast(1f)
            ViewCompat.getRootWindowInsets(activity.window.decorView)?.let { insets ->
                val topBars = insets.getInsets(
                    WindowInsetsCompat.Type.statusBars() or WindowInsetsCompat.Type.displayCutout()
                )
                val bottomBars = insets.getInsets(WindowInsetsCompat.Type.navigationBars())
                top = (topBars.top / density).coerceAtLeast(0f)
                bottom = (bottomBars.bottom / density).coerceAtLeast(0f)
                MainActivity.insetTopDp = top
                MainActivity.insetBottomDp = bottom
            }
        }
        invoke.resolve(JSObject().put("top", top.toDouble()).put("bottom", bottom.toDouble()))
    }
    @Command
    fun setVideoFullscreen(invoke: Invoke) {
        val args = invoke.getArgs()
        val enabled = args.optBoolean("enabled", false)
        val manual = args.optBoolean("manual", true)
        val main = MainActivity.instance ?: (activity as? MainActivity)
        main?.setVideoFullscreen(enabled, manual)
        invoke.resolve()
    }
    @Command
    fun setKeepScreenOn(invoke: Invoke) {
        val enabled = invoke.getArgs().optBoolean("enabled", false)
        val main = MainActivity.instance ?: (activity as? MainActivity)
        main?.setInlineKeepScreenOn(enabled)
        invoke.resolve()
    }
    @Command
    fun setPipState(invoke: Invoke) {
        val args = invoke.getArgs()
        val main = MainActivity.instance ?: (activity as? MainActivity)
        main?.setPipState(
            active = args.optBoolean("active", false),
            playing = args.optBoolean("playing", false),
            aspectWidth = args.optInt("aspectWidth", 16),
            aspectHeight = args.optInt("aspectHeight", 9),
            videoId = args.optString("videoId", "")
        )
        invoke.resolve()
    }
    @Command
    fun enterPip(invoke: Invoke) {
        val main = MainActivity.instance ?: (activity as? MainActivity)
        if (main == null) {
            invoke.resolve(JSObject().put("entered", false))
            return
        }
        main.runOnUiThread {
            val entered = main.enterPipIfEligible()
            invoke.resolve(JSObject().put("entered", entered))
        }
    }
    @Command
    fun setVideoSurface(invoke: Invoke) {
        val args = invoke.getArgs()
        val main = MainActivity.instance ?: (activity as? MainActivity)
        if (main == null) {
            invoke.resolve()
            return
        }
        fun optFiniteFloat(name: String, fallback: Float = 0f): Float {
            val v = args.optDouble(name, fallback.toDouble())
            return if (v.isFinite()) v.toFloat() else fallback
        }
        val spec = MainActivity.InlineSurfaceSpec(
            visible = args.optBoolean("visible", false),
            id = args.optString("id", ""),
            x = optFiniteFloat("x"),
            y = optFiniteFloat("y"),
            width = optFiniteFloat("width"),
            height = optFiniteFloat("height"),
            stageX = optFiniteFloat("stageX"),
            stageY = optFiniteFloat("stageY"),
            stageWidth = optFiniteFloat("stageWidth"),
            stageHeight = optFiniteFloat("stageHeight"),
            viewportWidth = optFiniteFloat("viewportWidth"),
            viewportHeight = optFiniteFloat("viewportHeight"),
            cornerRadius = optFiniteFloat("cornerRadius"),
            zoomScale = optFiniteFloat("zoomScale", 1f).coerceIn(0.5f, 4f),
            fillZoom = args.optBoolean("fillZoom", false),
            miniMode = args.optBoolean("miniMode", false),
            miniCorner = args.optString("miniCorner", "br").ifBlank { "br" },
            safeTopDp = optFiniteFloat("safeTopDp", 0f).coerceAtLeast(0f),
            safeBottomDp = optFiniteFloat("safeBottomDp", 0f).coerceAtLeast(0f)
        )
        main.runOnUiThread {
            main.setInlineVideoSurface(spec)
            invoke.resolve()
        }
    }
    @Command
    fun getMiniMetrics(invoke: Invoke) {
        val main = MainActivity.instance ?: (activity as? MainActivity)
        if (main == null) {
            invoke.resolve(JSObject())
            return
        }
        invoke.resolve(main.getMiniMetricsJson())
    }
    @Command
    fun pinWidget(invoke: Invoke) {
        val kind = invoke.getArgs().optString("kind", "player")
        val targetClass: Class<*> = when (kind) {
            "compact" -> DMusicCompactWidget::class.java
            "vinyl" -> DMusicVinylWidget::class.java
            "queue" -> DMusicQueueWidget::class.java
            "sound" -> DMusicSoundWidget::class.java
            "mix" -> DMusicMixWidget::class.java
            else -> DMusicWidget::class.java
        }
        val manager = AppWidgetManager.getInstance(activity)
        val supported = Build.VERSION.SDK_INT >= 26 && manager.isRequestPinAppWidgetSupported
        var pinned = false
        if (supported) {
            DMusicWidget.updateAll(activity, PlaybackService.instance?.currentPlayer())
            pinned = manager.requestPinAppWidget(ComponentName(activity, targetClass), null, null)
        }
        invoke.resolve(JSObject().put("supported", supported && pinned))
    }
    @Command
    fun syncWidgetConfig(invoke: Invoke) {
        val args = invoke.getArgs()
        val edit = activity.getSharedPreferences("widget", android.content.Context.MODE_PRIVATE).edit()
        args.optJSONObject("appearance")?.let { app ->
            if (app.has("opacity")) edit.putFloat("appearance_opacity", app.optDouble("opacity", 0.80).toFloat().coerceIn(0.45f, 0.95f))
            if (app.has("cornerRadius")) edit.putFloat("appearance_corner", app.optDouble("cornerRadius", 24.0).toFloat().coerceIn(14f, 34f))
            if (app.has("showQuickPicks")) edit.putBoolean("appearance_show_picks", app.optBoolean("showQuickPicks", true))
        }
        if (args.has("eqPreset")) edit.putString("eqPreset", args.optString("eqPreset", "original"))
        if (args.has("sleepMinutes")) edit.putInt("sleepMinutes", args.optInt("sleepMinutes", 0))
        if (args.has("favoritesCount")) edit.putInt("favoritesCount", args.optInt("favoritesCount", 0))
        args.optJSONArray("playlists")?.let { edit.putString("playlists", it.toString()) }
        edit.apply()
        DMusicWidget.updateAll(activity, PlaybackService.instance?.currentPlayer())
        invoke.resolve()
    }
    @Command
    fun installApk(invoke: Invoke) {
        try {
            val rawPath = invoke.getArgs().optString("path", "")
            if (rawPath.isBlank()) { invoke.reject("invalid_input"); return }
            val allowedDir = File(activity.cacheDir, "updates").canonicalFile
            val file = File(rawPath).canonicalFile
            if (!file.exists() || !file.path.startsWith(allowedDir.path + File.separator) || !file.name.endsWith(".apk")) {
                invoke.reject("invalid_input")
                return
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !activity.packageManager.canRequestPackageInstalls()) {
                val permIntent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}"))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                activity.startActivity(permIntent)
                invoke.resolve(JSObject().put("needsPermission", true))
                return
            }
            val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file)
            val intent = Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            activity.startActivity(intent)
            invoke.resolve(JSObject().put("started", true))
        } catch (_: Exception) {
            invoke.reject("media_unavailable")
        }
    }
    @Command
    fun authorizeGoogle(invoke: Invoke) {
        val intent = Intent(activity, GoogleAuthorizationActivity::class.java)
            .putExtra("switchAccount", invoke.getArgs().optBoolean("switchAccount", false))
        startActivityForResult(invoke, intent, "googleResult")
    }
    @ActivityCallback
    fun googleResult(invoke: Invoke, result: ActivityResult) {
        val token = result.data?.getStringExtra("accessToken")
        val email = result.data?.getStringExtra("email") ?: ""
        if (result.resultCode != Activity.RESULT_OK || token.isNullOrEmpty()) invoke.reject("auth_denied")
        else invoke.resolve(JSObject().put("accessToken", token).put("email", email))
    }
    @Command
    fun disconnectGoogle(invoke: Invoke) {
        val request = RevokeAccessRequest.builder().setScopes(listOf(Scope("https://www.googleapis.com/auth/youtube.readonly")))
        activity.getSharedPreferences("google_account", Activity.MODE_PRIVATE).getString("name", null)?.let { request.setAccount(Account(it, "com.google")) }
        Identity.getAuthorizationClient(activity).revokeAccess(request.build())
            .addOnSuccessListener { activity.getSharedPreferences("google_account", Activity.MODE_PRIVATE).edit().clear().apply(); invoke.resolve() }
            .addOnFailureListener { invoke.reject("auth_required") }
    }
    @Command
    fun openYouTube(invoke: Invoke) {
        val args = invoke.getArgs()
        val id = args.optString("id")
        if (!id.matches(Regex("[A-Za-z0-9_-]{11}"))) { invoke.reject("invalid_input"); return }
        withPlayer(invoke) { player ->
            (MainActivity.instance ?: (activity as? MainActivity))?.clearInlineVideoSurface()
            player.pause()
            player.clearMediaItems()
            PlaybackService.lastError = ""
            activity.startActivity(Intent(activity, YouTubePlayerActivity::class.java)
                .putExtra("videoId", id).putExtra("title", args.optString("title"))
                .putExtra("artist", args.optString("artist")))
            invoke.resolve()
        }
    }
    @Command
    fun startVideo(invoke: Invoke) {
        val args = invoke.getArgs()
        val id = args.optString("id")
        val uri = Uri.parse(args.optString("url"))
        if (!id.matches(Regex("ytm?:[A-Za-z0-9_-]{11}")) || uri.scheme != "http" || uri.host != "127.0.0.1") {
            invoke.reject("invalid_input"); return
        }
        val mime = when (args.optString("kind")) {
            "dash" -> MimeTypes.APPLICATION_MPD
            "hls" -> MimeTypes.APPLICATION_M3U8
            "direct" -> MimeTypes.VIDEO_MP4
            else -> { invoke.reject("invalid_input"); return }
        }
        val metadata = MediaMetadata.Builder().setTitle(args.optString("title"))
            .setArtist(args.optString("artist"))
            .setExtras(Bundle().apply {
                putBoolean("youtubeVideo", true)
                putBoolean("live", args.optBoolean("live"))
            })
        args.optString("image").takeIf { it.startsWith("https://") }?.let { metadata.setArtworkUri(Uri.parse(it)) }
        val item = MediaItem.Builder().setMediaId(id).setUri(uri).setMimeType(mime)
            .setMediaMetadata(metadata.build()).build()
        withPlayer(invoke) { controller ->
            // Same main looper as the timer. A queued start cannot undo a pause
            // that fired while metadata was loading or this command was in transit.
            if (!PlaybackService.allowsVideoIntent(args.optLong("sleepEpoch", -1L))) {
                invoke.resolve(JSObject().put("started", false).put("sleepEpoch", PlaybackService.sleepEpoch))
                return@withPlayer
            }
            val targetPlayer: Player = PlaybackService.instance?.currentPlayer() ?: controller
            PlaybackService.lastError = ""
            PlaybackService.instance?.clearHistoryAndResetCycle(id)
            PlaybackService.instance?.applyRepeatMode("off")
            val main = MainActivity.instance ?: (activity as? MainActivity)
            PlaybackService.selectedVideoQualityHeight = 0
            targetPlayer.trackSelectionParameters = targetPlayer.trackSelectionParameters.buildUpon()
                .clearOverridesOfType(C.TRACK_TYPE_VIDEO)
                .clearVideoSizeConstraints()
                .setTrackTypeDisabled(C.TRACK_TYPE_VIDEO, main?.inlineVideoForeground != true)
                .build()
            targetPlayer.setPlaybackSpeed(1.0f)
            targetPlayer.volume = 1.0f
            val isLive = args.optBoolean("live")
            val startPosMs = if (!isLive) (args.optDouble("startPositionSec", 0.0) * 1000.0).toLong() else 0L
            if (startPosMs > 2000L) {
                targetPlayer.setMediaItem(item, startPosMs)
            } else {
                targetPlayer.setMediaItem(item)
            }
            targetPlayer.shuffleModeEnabled = false
            targetPlayer.prepare()
            targetPlayer.play()
            DMusicWidget.updateAll(activity, targetPlayer)
            main?.onInlineVideoStarted(id)
            invoke.resolve(JSObject().put("started", true).put("sleepEpoch", PlaybackService.sleepEpoch))
        }
    }
    @Command
    fun startPlayback(invoke: Invoke) {
        val args = invoke.getArgs()
        val array = args.getJSONArray("items")
        val id = args.getString("id")
        val items = (0 until array.length()).map { i ->
            val t = array.getJSONObject(i)
            val meta = MediaMetadata.Builder()
                .setTitle(t.getString("title"))
                .setArtist(t.getString("artist"))
            val image = t.optString("image", "")
            if (image.startsWith("https://")) {
                meta.setArtworkUri(Uri.parse(image))
            }
            MediaItem.Builder().setMediaId(t.getString("id")).setUri(t.getString("url"))
                .setMediaMetadata(meta.build()).build()
        }
        withPlayer(invoke) { controller ->
            val player: Player = PlaybackService.instance?.currentPlayer() ?: controller
            PlaybackService.lastError = ""
            val update = args.optBoolean("update", false)
            if (!update && !PlaybackService.allowsPlaybackIntent(args.optLong("sleepEpoch", -1L))) {
                invoke.resolve(JSObject().put("started", false).put("sleepEpoch", PlaybackService.sleepEpoch))
                return@withPlayer
            }
            val target = if (update) player.currentMediaItem?.mediaId ?: id else id
            // A radio response can arrive after a widget has selected another
            // track. Never replace that newer selection with the old seed.
            if (update && items.none { it.mediaId == target }) {
                invoke.resolve()
                return@withPlayer
            }
            (MainActivity.instance ?: (activity as? MainActivity))?.clearInlineVideoSurface()
            val position = if (update) player.currentPosition else 0L
            val playing = !update || player.playWhenReady
            val startIndex = items.indexOfFirst { it.mediaId == target }.coerceAtLeast(0)
            // Persist current artwork + up to 5 quick-pick items for the home screen widget
            val picks = org.json.JSONArray()
            val curObj = array.optJSONObject(startIndex)
            val curImage = curObj?.optString("image", "") ?: ""
            val pickOrder = mutableListOf<Int>()
            for (offset in 1 until array.length()) {
                pickOrder.add((startIndex + offset) % array.length())
                if (pickOrder.size >= 5) break
            }
            if (pickOrder.isEmpty() && array.length() > 0) pickOrder.add(0)
            for (idx in pickOrder) {
                val obj = array.optJSONObject(idx) ?: continue
                picks.put(
                    org.json.JSONObject()
                        .put("id", obj.optString("id", ""))
                        .put("title", obj.optString("title", ""))
                        .put("artist", obj.optString("artist", ""))
                        .put("image", obj.optString("image", ""))
                )
            }
            activity.getSharedPreferences("widget", android.content.Context.MODE_PRIVATE).edit()
                .putString("image", curImage)
                .putString("picks", picks.toString())
                .apply()
            player.shuffleModeEnabled = false
            if (!update) {
                PlaybackService.selectedVideoQualityHeight = 0
                player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
                    .clearOverridesOfType(C.TRACK_TYPE_VIDEO)
                    .clearVideoSizeConstraints()
                    .build()
                PlaybackService.instance?.clearHistoryAndResetCycle(target)
            } else {
                PlaybackService.instance?.cycleEnded = false
            }
            val prevVolume = player.volume
            player.setMediaItems(items, startIndex, position)
            player.setPlaybackSpeed(1.0f)
            if (!update && args.has("volume")) {
                val reqVol = args.optDouble("volume", prevVolume.toDouble())
                if (reqVol.isFinite()) {
                    player.volume = reqVol.toFloat().coerceIn(0f, 1f)
                }
            } else {
                player.volume = prevVolume
            }
            player.prepare()
            player.playWhenReady = playing
            DMusicWidget.updateAll(activity, player)
            invoke.resolve(JSObject().put("started", true).put("sleepEpoch", PlaybackService.sleepEpoch))
        }
    }
    @Command
    fun player(invoke: Invoke) {
        val args = invoke.getArgs()
        val action = args.getString("action")
        val payload = args.optJSONObject("payload") ?: org.json.JSONObject()
        withPlayer(invoke) { player ->
            when (action) {
                "video_control" -> {
                    val targetPlayer: Player = PlaybackService.instance?.currentPlayer() ?: player
                    // A delayed web callback must never pause a newer music selection.
                    if (targetPlayer.currentMediaItem?.mediaId == payload.optString("id") &&
                        targetPlayer.mediaMetadata.extras?.getBoolean("youtubeVideo") == true) {
                        when (payload.optString("command")) {
                            "play" -> if (PlaybackService.allowsVideoIntent(payload.optLong("sleepEpoch", -1L))) { if (targetPlayer.playbackState == Player.STATE_ENDED) targetPlayer.seekToDefaultPosition(); targetPlayer.play() }
                            "pause" -> targetPlayer.pause()
                            "seek" -> {
                                val pos = payload.optDouble("position", Double.NaN)
                                if (pos.isFinite()) targetPlayer.seekTo((pos.coerceAtLeast(0.0) * 1000).toLong())
                            }
                            "live_edge" -> if (PlaybackService.allowsVideoIntent(payload.optLong("sleepEpoch", -1L))) { targetPlayer.seekToDefaultPosition(); targetPlayer.play() }
                            "volume" -> {
                                val vol = payload.optDouble("volume", Double.NaN)
                                if (vol.isFinite()) targetPlayer.volume = vol.toFloat().coerceIn(0f, 1f)
                            }
                            "speed" -> {
                                val spd = payload.optDouble("speed", Double.NaN)
                                if (spd.isFinite()) targetPlayer.setPlaybackSpeed(spd.toFloat().coerceIn(0.25f, 4.0f))
                            }
                            "quality" -> {
                                val reqH = payload.optInt("height", 0).coerceAtLeast(0)
                                val builder = targetPlayer.trackSelectionParameters.buildUpon()
                                    .clearOverridesOfType(C.TRACK_TYPE_VIDEO)
                                if (reqH == 0) {
                                    builder.clearVideoSizeConstraints()
                                    PlaybackService.selectedVideoQualityHeight = 0
                                } else {
                                    var bestGroup: androidx.media3.common.Tracks.Group? = null
                                    var bestTrackIdx = -1
                                    var bestBitrate = -1
                                    for (g in targetPlayer.currentTracks.groups) {
                                        if (g.type != C.TRACK_TYPE_VIDEO) continue
                                        for (i in 0 until g.length) {
                                            if (!g.isTrackSupported(i)) continue
                                            val fmt = g.getTrackFormat(i)
                                            val h = if (fmt.width > 0 && fmt.height > 0) minOf(fmt.width, fmt.height) else fmt.height
                                            if (h == reqH && fmt.bitrate >= bestBitrate) {
                                                bestBitrate = fmt.bitrate
                                                bestGroup = g
                                                bestTrackIdx = i
                                            }
                                        }
                                    }
                                    if (bestGroup != null && bestTrackIdx >= 0) {
                                        builder.clearVideoSizeConstraints()
                                        builder.addOverride(TrackSelectionOverride(bestGroup.mediaTrackGroup, listOf(bestTrackIdx)))
                                    } else {
                                        builder.setMaxVideoSize(Int.MAX_VALUE, reqH)
                                    }
                                    PlaybackService.selectedVideoQualityHeight = reqH
                                }
                                targetPlayer.trackSelectionParameters = builder.build()
                            }
                            "show" -> {
                                val showId = payload.optString("id")
                                val main = MainActivity.instance ?: (activity as? MainActivity)
                                if (main != null) {
                                    main.dispatchShowNativeVideoToWebView(showId)
                                    if (main !== activity) {
                                        activity.startActivity(Intent(activity, MainActivity::class.java)
                                            .addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or Intent.FLAG_ACTIVITY_SINGLE_TOP))
                                    }
                                } else {
                                    activity.startActivity(Intent(activity, MainActivity::class.java)
                                        .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
                                }
                            }
                        }
                    }
                }
                "play" -> { PlaybackService.instance?.cycleEnded = false; if (player.playbackState == Player.STATE_IDLE) player.prepare(); if (player.playbackState == Player.STATE_ENDED) player.seekTo(0); player.play() }
                "pause" -> player.pause()
                "seek" -> {
                    val pos = payload.optDouble("position", Double.NaN)
                    if (pos.isFinite()) player.seekTo((pos.coerceAtLeast(0.0) * 1000).toLong())
                }
                "next" -> PlaybackService.instance?.skipNextManual() ?: run { if (player.hasNextMediaItem()) player.seekToNextMediaItem() }
                "previous" -> PlaybackService.instance?.skipPreviousSmart() ?: player.seekToPrevious()
                "volume" -> {
                    val vol = payload.optDouble("volume", Double.NaN)
                    if (vol.isFinite()) player.volume = vol.toFloat().coerceIn(0f, 1f)
                }
                "options" -> {
                    val mode = payload.optString("repeatMode", "").ifEmpty {
                        if (payload.optBoolean("repeat")) "one" else "off"
                    }
                    PlaybackService.instance?.let { svc ->
                        svc.autoRadioEnabled = payload.optBoolean("autoRadio", true)
                        svc.applyRepeatMode(mode)
                    } ?: run {
                        player.shuffleModeEnabled = false
                        player.repeatMode = when (mode) {
                            "one" -> Player.REPEAT_MODE_ONE
                            "all" -> Player.REPEAT_MODE_ALL
                            else -> Player.REPEAT_MODE_OFF
                        }
                    }
                }
                "sleep" -> PlaybackService.instance?.setSleep(payload.optLong("seconds", 0).coerceIn(0, 86400))
                "equalizer" -> PlaybackService.instance?.setEqualizer(payload.optDouble("bass"), payload.optDouble("mid"), payload.optDouble("treble"))
            }
            val statePlayer: Player = PlaybackService.instance?.currentPlayer() ?: player
            val cmd = if (action == "video_control") payload.optString("command") else ""
            val skipWidget = action == "state" || (action == "video_control" && (cmd == "volume" || cmd == "seek" || cmd == "speed" || cmd == "quality")) || action == "volume" || action == "seek"
            if (!skipWidget) DMusicWidget.updateAll(activity, statePlayer)
            val eqPreset = activity.getSharedPreferences("widget", android.content.Context.MODE_PRIVATE)
                .getString("eqPreset", "original") ?: "original"
            val isYtVideo = statePlayer.mediaMetadata.extras?.getBoolean("youtubeVideo") == true
            val curTracks = statePlayer.currentTracks
            if (curTracks !== lastTracksRef || isYtVideo != lastTracksIsVideo) {
                lastTracksRef = curTracks
                lastTracksIsVideo = isYtVideo
                val qualityMap = LinkedHashMap<Int, Int>()
                if (isYtVideo) {
                    for (g in curTracks.groups) {
                        if (g.type != C.TRACK_TYPE_VIDEO) continue
                        for (i in 0 until g.length) {
                            if (!g.isTrackSupported(i)) continue
                            val fmt = g.getTrackFormat(i)
                            val h = if (fmt.width > 0 && fmt.height > 0) minOf(fmt.width, fmt.height) else fmt.height
                            if (h > 0) {
                                val br = fmt.bitrate.coerceAtLeast(0)
                                val prev = qualityMap[h] ?: -1
                                if (br > prev) qualityMap[h] = br
                            }
                        }
                    }
                }
                val rebuilt = org.json.JSONArray()
                qualityMap.entries.sortedByDescending { it.key }.forEach { (h, br) ->
                    rebuilt.put(org.json.JSONObject().put("height", h).put("bitrate", br))
                }
                lastQualitiesArr = rebuilt
            }
            val qualitiesArr = lastQualitiesArr
            invoke.resolve(JSObject().put("id", statePlayer.currentMediaItem?.mediaId ?: "")
                .put("title", statePlayer.mediaMetadata.title?.toString() ?: "")
                .put("artist", statePlayer.mediaMetadata.artist?.toString() ?: "")
                .put("image", statePlayer.mediaMetadata.artworkUri?.toString().orEmpty())
                .put("source", if (statePlayer.mediaMetadata.extras?.getBoolean("youtubeVideo") == true) "youtube-video" else "music")
                .put("live", (statePlayer.mediaMetadata.extras?.getBoolean("live") == true) || statePlayer.isCurrentMediaItemLive)
                .put("volume", statePlayer.volume.toDouble())
                .put("playing", statePlayer.playWhenReady && statePlayer.playbackState in intArrayOf(Player.STATE_BUFFERING, Player.STATE_READY))
                .put("position", statePlayer.currentPosition.coerceAtLeast(0) / 1000.0)
                .put("duration", if (statePlayer.duration == C.TIME_UNSET) 0 else statePlayer.duration.coerceAtLeast(0) / 1000.0)
                .put("buffered", statePlayer.bufferedPosition.coerceAtLeast(0) / 1000.0)
                .put("buffering", statePlayer.playbackState == Player.STATE_BUFFERING)
                .put("ended", statePlayer.playbackState == Player.STATE_ENDED)
                .put("speed", statePlayer.playbackParameters.speed.toDouble())
                .put("videoWidth", statePlayer.videoSize.width)
                .put("videoHeight", statePlayer.videoSize.height)
                .put("qualities", qualitiesArr)
                .put("selectedQuality", PlaybackService.selectedVideoQualityHeight)
                .put("sleepEpoch", PlaybackService.sleepEpoch)
                .put("sleepRemaining", ((PlaybackService.sleepUntil - SystemClock.elapsedRealtime()).coerceAtLeast(0) + 999) / 1000)
                .put("eqPreset", eqPreset)
                .put("cycleEnded", PlaybackService.instance?.cycleEnded ?: false)
                .put("repeatMode", PlaybackService.instance?.repeatModeName ?: "off")
                .put("error", PlaybackService.lastError))
        }
    }
}
