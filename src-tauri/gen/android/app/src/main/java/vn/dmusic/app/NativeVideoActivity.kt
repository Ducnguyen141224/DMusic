package vn.dmusic.app

import android.graphics.Color
import android.os.Bundle
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.media3.common.C
import androidx.media3.ui.PlayerView

/** A video surface for the same service player used by widgets and the lock screen. */
@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
class NativeVideoActivity : ComponentActivity() {
    private lateinit var playerView: PlayerView
    private lateinit var titleView: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.BLACK)
        }
        ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }
        content.addView(Button(this).apply {
            text = "‹  Thu nhỏ và quay lại DMusic"
            setOnClickListener { finish() }
        })
        titleView = TextView(this).apply { setTextColor(Color.WHITE); textSize = 16f; setPadding(24, 12, 24, 12) }
        content.addView(titleView)
        playerView = PlayerView(this).apply {
            setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING)
            setErrorMessageProvider { error -> android.util.Pair(error.errorCode, "Không phát được video. Quay lại DMusic để thử lại.") }
        }
        content.addView(playerView, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(content)
    }

    override fun onStart() {
        super.onStart()
        val player = PlaybackService.instance?.currentPlayer()
        if (player == null || player.mediaMetadata.extras?.getBoolean("youtubeVideo") != true) {
            finish(); return
        }
        titleView.text = player.mediaMetadata.title
        player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
            .setTrackTypeDisabled(C.TRACK_TYPE_VIDEO, false).build()
        playerView.player = player
    }

    override fun onStop() {
        // Release only the surface. The service continues audio after Back,
        // screen lock or removal of the activity's task.
        playerView.player?.let { player ->
            player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
                .setTrackTypeDisabled(C.TRACK_TYPE_VIDEO, true).build()
        }
        playerView.player = null
        super.onStop()
    }
}
