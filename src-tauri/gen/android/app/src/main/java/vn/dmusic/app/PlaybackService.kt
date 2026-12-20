package vn.dmusic.app

import android.app.PendingIntent
import android.content.Intent
import android.media.audiofx.Equalizer
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.common.PlaybackException
import androidx.media3.datasource.HttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
class PlaybackService : MediaSessionService() {
    private var session: MediaSession? = null
    private var equalizer: Equalizer? = null
    private val handler = Handler(Looper.getMainLooper())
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
        val player = ExoPlayer.Builder(this).build().apply {
            setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), true)
            setHandleAudioBecomingNoisy(true)
            setWakeMode(C.WAKE_MODE_LOCAL)
            addListener(object : Player.Listener {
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
    fun setSleep(seconds: Long) {
        handler.removeCallbacks(sleep)
        sleepUntil = if (seconds > 0) SystemClock.elapsedRealtime() + seconds * 1000 else 0
        if (seconds > 0) handler.postDelayed(sleep, seconds * 1000)
    }
    fun setEqualizer(bass: Double, mid: Double, treble: Double) {
        gains = doubleArrayOf(bass, mid, treble)
        (session?.player as? ExoPlayer)?.let { applyEqualizer(it.audioSessionId) }
    }
    private fun applyEqualizer(audioSessionId: Int) {
        if (audioSessionId == C.AUDIO_SESSION_ID_UNSET) return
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
