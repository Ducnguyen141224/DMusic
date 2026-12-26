package vn.dmusic.app

import android.app.PendingIntent
import android.content.Intent
import android.media.audiofx.Equalizer
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.PlaybackException
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.HttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import org.json.JSONArray
import org.json.JSONObject

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
class PlaybackService : MediaSessionService() {
    private var session: MediaSession? = null
    private var equalizer: Equalizer? = null
    private val handler = Handler(Looper.getMainLooper())
    private var pendingWidgetPick: Runnable? = null
    private val sleep = Runnable {
        sleepEpoch++
        sleepUntil = 0
        session?.player?.pause()
    }
    private val widgetTicker = object : Runnable {
        override fun run() {
            val p = session?.player ?: return
            DMusicWidget.updateAll(this@PlaybackService, p)
            if (p.isPlaying) handler.postDelayed(this, 5000L)
        }
    }
    private var gains = doubleArrayOf(0.0, 0.0, 0.0)
    var repeatModeName: String = "off"
        private set
    var autoRadioEnabled: Boolean = true
    var cycleEnded: Boolean = false
    private val playedHistory = ArrayDeque<String>()
    private var lastActiveMediaId: String? = null
    private var isSteppingBack: Boolean = false
    private var behindLiveRetries: Int = 0
    companion object {
        var instance: PlaybackService? = null
        // Main looper only. Arming/canceling the timer is not an expiration.
        var sleepEpoch: Long = 0
            private set
        fun allowsVideoIntent(observedEpoch: Long): Boolean = observedEpoch == sleepEpoch
        fun allowsPlaybackIntent(observedEpoch: Long): Boolean = observedEpoch < 0L || observedEpoch == sleepEpoch
        var sleepUntil: Long = 0
        var lastError: String = ""
        @Volatile var selectedVideoQualityHeight: Int = 0
    }
    override fun onCreate() {
        super.onCreate()
        instance = this
        val savedEq = getSharedPreferences("widget", MODE_PRIVATE).getString("eqPreset", "original")
        gains = when (savedEq) {
            "bass" -> doubleArrayOf(7.0, -1.0, 2.0)
            "vocal" -> doubleArrayOf(-2.0, 5.0, 3.0)
            "night" -> doubleArrayOf(4.0, -2.0, -3.0)
            else -> doubleArrayOf(0.0, 0.0, 0.0)
        }
        val httpFactory = DefaultHttpDataSource.Factory()
            .setConnectTimeoutMs(12_000)
            .setReadTimeoutMs(20_000)
            .setAllowCrossProtocolRedirects(true)
        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(15_000, 45_000, 1_500, 3_000)
            .build()
        val player = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(this).setDataSourceFactory(httpFactory))
            .setLoadControl(loadControl)
            .build().apply {
            setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), true)
            setHandleAudioBecomingNoisy(true)
            setWakeMode(C.WAKE_MODE_LOCAL)
            shuffleModeEnabled = false
            addListener(object : Player.Listener {
                override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
                    val newId = mediaItem?.mediaId
                    val prevId = lastActiveMediaId
                    if (!prevId.isNullOrEmpty() && !newId.isNullOrEmpty() && prevId != newId) {
                        if (!isSteppingBack) {
                            playedHistory.addLast(prevId)
                            while (playedHistory.size > 100) playedHistory.removeFirst()
                        }
                    }
                    isSteppingBack = false
                    lastActiveMediaId = newId
                    cycleEnded = false
                    behindLiveRetries = 0
                    syncWidgetPicks(this@apply)
                    DMusicWidget.updateAll(this@PlaybackService, this@apply)
                }
                override fun onPlaybackStateChanged(playbackState: Int) {
                    if (playbackState == Player.STATE_READY) {
                        behindLiveRetries = 0
                    }
                    if (playbackState == Player.STATE_ENDED && repeatModeName == "off") {
                        cycleEnded = true
                    }
                    MainActivity.instance?.let { main ->
                        main.syncKeepScreenOn()
                        if (mediaMetadata.extras?.getBoolean("youtubeVideo") == true || main.inPipMode || main.pipVideoActive) {
                            main.refreshPipParams()
                        }
                    }
                    DMusicWidget.updateAll(this@PlaybackService, this@apply)
                }
                override fun onIsPlayingChanged(isPlaying: Boolean) {
                    MainActivity.instance?.let { main ->
                        main.syncKeepScreenOn()
                        if (mediaMetadata.extras?.getBoolean("youtubeVideo") == true || main.inPipMode || main.pipVideoActive) {
                            main.refreshPipParams()
                        }
                    }
                }
                override fun onEvents(player: Player, events: Player.Events) {
                    DMusicWidget.updateAll(this@PlaybackService, player)
                    handler.removeCallbacks(widgetTicker)
                    if (player.isPlaying) handler.postDelayed(widgetTicker, 5000L)
                }
                override fun onPlayerError(error: PlaybackException) {
                    val p = session?.player
                    if (p != null
                        && error.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW
                        && p.isCurrentMediaItemLive
                        && behindLiveRetries < 4
                    ) {
                        behindLiveRetries++
                        lastError = ""
                        p.seekToDefaultPosition()
                        p.prepare()
                        p.play()
                        return
                    }
                    val response = generateSequence(error.cause) { it.cause }
                        .filterIsInstance<HttpDataSource.InvalidResponseCodeException>().firstOrNull()
                    lastError = error.errorCodeName + (response?.let { " (HTTP ${it.responseCode})" } ?: "")
                }
                override fun onAudioSessionIdChanged(audioSessionId: Int) { applyEqualizer(audioSessionId) }
            })
        }
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        session = MediaSession.Builder(this, player).setSessionActivity(open).build()
    }
    fun currentPlayer(): Player? = session?.player

    fun clearHistoryAndResetCycle(currentId: String) {
        playedHistory.clear()
        lastActiveMediaId = currentId.ifEmpty { null }
        cycleEnded = false
        isSteppingBack = false
    }

    fun applyRepeatMode(mode: String) {
        val player = session?.player ?: return
        repeatModeName = when (mode) {
            "one", "all", "off" -> mode
            else -> "off"
        }
        player.repeatMode = when (repeatModeName) {
            "one" -> Player.REPEAT_MODE_ONE
            "all" -> Player.REPEAT_MODE_ALL
            else -> Player.REPEAT_MODE_OFF
        }
        player.shuffleModeEnabled = false
    }

    fun skipNextManual() {
        val player = session?.player ?: return
        val count = player.mediaItemCount
        if (count <= 0) return
        val cur = player.currentMediaItemIndex.coerceIn(0, count - 1)
        if (cur + 1 < count) {
            cycleEnded = false
            player.seekTo(cur + 1, 0L)
            if (player.playbackState == Player.STATE_IDLE || player.playbackState == Player.STATE_ENDED) {
                player.prepare()
            }
            player.play()
        } else if (repeatModeName == "all") {
            cycleEnded = false
            player.seekTo(0, 0L)
            if (player.playbackState == Player.STATE_IDLE || player.playbackState == Player.STATE_ENDED) {
                player.prepare()
            }
            player.play()
        } else if (repeatModeName == "off") {
            cycleEnded = true
            player.pause()
        }
    }

    fun skipPreviousSmart() {
        val player = session?.player ?: return
        val count = player.mediaItemCount
        if (count <= 0) return
        if (player.currentPosition > 3500L) {
            player.seekTo(0L)
            return
        }
        while (playedHistory.isNotEmpty()) {
            val prevId = playedHistory.removeLast()
            val matchIdx = (0 until count).firstOrNull { player.getMediaItemAt(it).mediaId == prevId }
            if (matchIdx != null) {
                isSteppingBack = true
                cycleEnded = false
                player.seekTo(matchIdx, 0L)
                if (player.playbackState == Player.STATE_IDLE || player.playbackState == Player.STATE_ENDED) {
                    player.prepare()
                }
                player.play()
                return
            }
        }
        val cur = player.currentMediaItemIndex.coerceIn(0, count - 1)
        if (cur > 0) {
            isSteppingBack = true
            player.seekTo(cur - 1, 0L)
        } else if (repeatModeName == "all" && count > 1) {
            isSteppingBack = true
            player.seekTo(count - 1, 0L)
        } else {
            player.seekTo(0L)
        }
        if (player.playbackState == Player.STATE_IDLE || player.playbackState == Player.STATE_ENDED) {
            player.prepare()
        }
        player.play()
    }

    fun syncWidgetPicks(player: Player) {
        val count = player.mediaItemCount
        if (count <= 0) return
        val curIdx = player.currentMediaItemIndex.coerceIn(0, count - 1)
        val picks = JSONArray()
        val maxPicks = minOf(5, if (count == 1) 1 else count - 1)
        for (offset in 1..maxPicks) {
            val idx = if (count == 1) 0 else (curIdx + offset) % count
            val item = player.getMediaItemAt(idx)
            val meta = item.mediaMetadata
            picks.put(
                JSONObject()
                    .put("id", item.mediaId)
                    .put("title", meta.title?.toString().orEmpty())
                    .put("artist", meta.artist?.toString().orEmpty())
                    .put("image", meta.artworkUri?.toString().orEmpty())
            )
        }
        val edit = getSharedPreferences("widget", MODE_PRIVATE).edit()
            .putString("picks", picks.toString())
        val curImage = player.mediaMetadata.artworkUri?.toString().orEmpty()
        if (curImage.startsWith("https://")) {
            edit.putString("image", curImage)
        }
        edit.apply()
    }

    fun handleWidgetCommand(command: String, pickIndex: Int, trackId: String) {
        handler.post {
            if (command == "play_pick") {
                pendingWidgetPick?.let { handler.removeCallbacks(it) }
                val pick = Runnable {
                    pendingWidgetPick = null
                    applyWidgetCommand(command, pickIndex, trackId)
                }
                pendingWidgetPick = pick
                handler.postDelayed(pick, 80L)
            } else {
                pendingWidgetPick?.let { handler.removeCallbacks(it); pendingWidgetPick = null; it.run() }
                applyWidgetCommand(command, pickIndex, trackId)
            }
        }
    }

    private fun applyWidgetCommand(command: String, pickIndex: Int, trackId: String) {
            val player = session?.player ?: return
            when (command) {
                "toggle" -> {
                    if (player.playWhenReady && player.playbackState in intArrayOf(Player.STATE_BUFFERING, Player.STATE_READY)) {
                        player.pause()
                    } else {
                        if (player.playbackState == Player.STATE_IDLE) player.prepare()
                        if (player.playbackState == Player.STATE_ENDED) player.seekTo(0)
                        player.play()
                    }
                }
                "next" -> {
                    skipNextManual()
                }
                "previous" -> {
                    skipPreviousSmart()
                }
                "play_pick" -> {
                    val count = player.mediaItemCount
                    if (count <= 0) return
                    val targetId = trackId.ifEmpty {
                        DMusicWidget.loadPicksPublic(this).getOrNull(pickIndex)?.id.orEmpty()
                    }
                    var match = -1
                    if (targetId.isNotEmpty()) {
                        for (i in 0 until count) {
                            if (player.getMediaItemAt(i).mediaId == targetId) {
                                match = i
                                break
                            }
                        }
                    }
                    if (match < 0 && targetId.isEmpty() && pickIndex >= 0 && count > 1) {
                        match = (player.currentMediaItemIndex.coerceAtLeast(0) + 1 + pickIndex) % count
                    }
                    if (match >= 0) {
                        player.seekToDefaultPosition(match)
                        if (player.playbackState == Player.STATE_IDLE || player.playbackState == Player.STATE_ENDED) {
                            player.prepare()
                        }
                        player.playWhenReady = true
                        player.play()
                        syncWidgetPicks(player)
                    }
                }
            }
            DMusicWidget.updateAll(this, player)
    }

    fun setSleep(seconds: Long) {
        handler.removeCallbacks(sleep)
        sleepUntil = if (seconds > 0) SystemClock.elapsedRealtime() + seconds * 1000 else 0
        if (seconds > 0) handler.postDelayed(sleep, seconds * 1000)
        if (seconds <= 0) {
            getSharedPreferences("widget", MODE_PRIVATE).edit().putInt("sleepMinutes", 0).apply()
        }
        DMusicWidget.updateAll(this, session?.player)
    }
    fun setEqualizer(bass: Double, mid: Double, treble: Double) {
        gains = doubleArrayOf(bass, mid, treble)
        (session?.player as? ExoPlayer)?.let { applyEqualizer(it.audioSessionId) }
    }
    private fun applyEqualizer(audioSessionId: Int) {
        if (audioSessionId == C.AUDIO_SESSION_ID_UNSET) return
        if (gains.all { kotlin.math.abs(it) < 0.05 }) {
            runCatching {
                equalizer?.enabled = false
                equalizer?.release()
            }
            equalizer = null
            return
        }
        runCatching {
            equalizer?.release()
            equalizer = Equalizer(0, audioSessionId).apply {
                val range = bandLevelRange
                for (b in 0 until numberOfBands.toInt()) {
                    val hz = getCenterFreq(b.toShort()) / 1000
                    val db = gains[if (hz < 250) 0 else if (hz > 4000) 2 else 1]
                    setBandLevel(b.toShort(), (db * 100).toInt().coerceIn(range[0].toInt(), range[1].toInt()).toShort())
                }
                enabled = true
            }
        }
    }
    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = session
    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        equalizer?.release()
        session?.run { player.release(); release() }
        session = null
        instance = null
        sleepUntil = 0
        DMusicWidget.updateAll(this, null)
        super.onDestroy()
    }
}
