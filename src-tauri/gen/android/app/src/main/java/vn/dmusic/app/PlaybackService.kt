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
import androidx.media3.datasource.HttpDataSource
import androidx.media3.exoplayer.ExoPlayer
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
    private val sleep = Runnable { session?.player?.pause(); sleepUntil = 0 }
    private val widgetTicker = object : Runnable {
        override fun run() {
            val p = session?.player ?: return
            DMusicWidget.updateAll(this@PlaybackService, p)
            if (p.isPlaying) handler.postDelayed(this, 5000L)
        }
    }
    private var gains = doubleArrayOf(0.0, 0.0, 0.0)
    companion object {
        var instance: PlaybackService? = null
        var sleepUntil: Long = 0
        var lastError: String = ""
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
        val player = ExoPlayer.Builder(this).build().apply {
            setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), true)
            setHandleAudioBecomingNoisy(true)
            setWakeMode(C.WAKE_MODE_LOCAL)
            addListener(object : Player.Listener {
                override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
                    syncWidgetPicks(this@apply)
                    DMusicWidget.updateAll(this@PlaybackService, this@apply)
                }
                override fun onEvents(player: Player, events: Player.Events) {
                    DMusicWidget.updateAll(this@PlaybackService, player)
                    handler.removeCallbacks(widgetTicker)
                    if (player.isPlaying) handler.postDelayed(widgetTicker, 5000L)
                }
                override fun onPlayerError(error: PlaybackException) {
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
                    if (player.hasNextMediaItem()) {
                        player.seekToNextMediaItem()
                        if (player.playbackState == Player.STATE_IDLE) player.prepare()
                        player.play()
                    }
                }
                "previous" -> {
                    player.seekToPrevious()
                    if (player.playbackState == Player.STATE_IDLE) player.prepare()
                    player.play()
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
