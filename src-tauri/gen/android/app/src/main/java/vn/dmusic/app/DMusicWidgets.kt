package vn.dmusic.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.view.View
import android.widget.RemoteViews
import androidx.media3.common.C
import androidx.media3.common.Player
import org.json.JSONArray

open class BaseExtraWidget : AppWidgetProvider() {
    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        val action = intent.action ?: return
        if (action.startsWith("vn.dmusic.widget.")) {
            DMusicWidget().onReceive(context, intent)
        }
    }

    override fun onAppWidgetOptionsChanged(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: Bundle
    ) {
        super.onAppWidgetOptionsChanged(context, appWidgetManager, appWidgetId, newOptions)
        DMusicWidget.updateAll(context, PlaybackService.instance?.currentPlayer())
    }
}

class DMusicCompactWidget : BaseExtraWidget() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        DMusicWidgets.updateCompact(context, manager, ids, PlaybackService.instance?.currentPlayer())
    }
}

class DMusicVinylWidget : BaseExtraWidget() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        DMusicWidgets.updateVinyl(context, manager, ids, PlaybackService.instance?.currentPlayer())
    }
}

class DMusicQueueWidget : BaseExtraWidget() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        DMusicWidgets.updateQueue(context, manager, ids, PlaybackService.instance?.currentPlayer())
    }
}

class DMusicSoundWidget : BaseExtraWidget() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        DMusicWidgets.updateSound(context, manager, ids, PlaybackService.instance?.currentPlayer())
    }
}

class DMusicMixWidget : BaseExtraWidget() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        DMusicWidgets.updateMix(context, manager, ids, PlaybackService.instance?.currentPlayer())
    }
}

object DMusicWidgets {
    private val QUEUE_ROW_IDS = intArrayOf(
        R.id.widget_q_row_0,
        R.id.widget_q_row_1,
        R.id.widget_q_row_2,
        R.id.widget_q_row_3,
        R.id.widget_q_row_4
    )
    private val QUEUE_ART_IDS = intArrayOf(
        R.id.widget_q_art_0,
        R.id.widget_q_art_1,
        R.id.widget_q_art_2,
        R.id.widget_q_art_3,
        R.id.widget_q_art_4
    )
    private val QUEUE_TITLE_IDS = intArrayOf(
        R.id.widget_q_title_0,
        R.id.widget_q_title_1,
        R.id.widget_q_title_2,
        R.id.widget_q_title_3,
        R.id.widget_q_title_4
    )
    private val QUEUE_ARTIST_IDS = intArrayOf(
        R.id.widget_q_artist_0,
        R.id.widget_q_artist_1,
        R.id.widget_q_artist_2,
        R.id.widget_q_artist_3,
        R.id.widget_q_artist_4
    )

    private fun openPending(context: Context, requestCode: Int = 80): PendingIntent =
        PendingIntent.getActivity(
            context,
            requestCode,
            Intent(context, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

    private fun glassAppearance(context: Context): Triple<Float, Float, String> {
        val prefs = context.getSharedPreferences("widget", Context.MODE_PRIVATE)
        val opacity = prefs.getFloat("appearance_opacity", 0.80f).coerceIn(0.45f, 0.95f)
        val opacityScale = (opacity / 0.80f).coerceIn(0.55f, 1.18f)
        val cornerBase = prefs.getFloat("appearance_corner", 24f).coerceIn(14f, 34f)
        val image = prefs.getString("image", "").orEmpty()
        return Triple(opacityScale, cornerBase, image)
    }

    private fun currentArtAndBg(
        context: Context,
        player: Player?,
        wPx: Int,
        hPx: Int,
        cornerPx: Float
    ): Pair<Bitmap?, Bitmap> {
        val (opacityScale, _, fallbackUrl) = glassAppearance(context)
        val metaUrl = player?.mediaMetadata?.artworkUri?.toString().orEmpty()
        val imageUrl = if (metaUrl.startsWith("https://")) metaUrl else fallbackUrl
        val art = DMusicWidget.loadCachedBitmap(context, imageUrl, 144)
        if (imageUrl.startsWith("https://") && art == null) {
            DMusicWidget.scheduleFetch(context, listOf(imageUrl))
        }
        val tint = DMusicWidget.extractDominantTint(art)
        val opKey = (opacityScale * 100).toInt()
        val bg = DMusicWidget.cachedBitmap("xbg:$wPx:$hPx:${cornerPx.toInt()}:$opKey:$tint:${art?.generationId ?: 0}") {
            DMusicWidget.renderLiquidGlassBackground(wPx, hPx, tint, art, cornerPx, opacityScale, withShelfBand = false)
        }
        return art to bg
    }

    private fun isPlayingNow(context: Context, player: Player?): Boolean {
        val prefs = context.getSharedPreferences("widget", Context.MODE_PRIVATE)
        return player?.let {
            it.playWhenReady && it.playbackState in intArrayOf(Player.STATE_BUFFERING, Player.STATE_READY)
        } ?: (PlaybackService.instance != null && prefs.getBoolean("playing", false))
    }

    private fun transportPending(
        context: Context,
        player: Player?,
        open: PendingIntent,
        viewId: Int,
        action: String
    ): PendingIntent {
        if (player == null && PlaybackService.instance == null) return open
        val intent = Intent(context, DMusicWidget::class.java).setAction("vn.dmusic.widget.$action")
        return PendingIntent.getBroadcast(
            context,
            viewId,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun renderVinylDiscBitmap(context: Context, art: Bitmap?, playing: Boolean): Bitmap {
        val size = 148
        val out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(out)
        val cx = size / 2f
        val cy = size / 2f
        val r = size / 2f - 4f

        val vinylPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(18, 18, 28) }
        canvas.drawCircle(cx, cy, r, vinylPaint)

        val groovePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 1.4f
            color = Color.argb(48, 255, 255, 255)
        }
        canvas.drawCircle(cx, cy, r * 0.88f, groovePaint)
        canvas.drawCircle(cx, cy, r * 0.76f, groovePaint)

        val source = art ?: runCatching {
            BitmapFactory.decodeResource(context.resources, R.drawable.ic_dmusic_logo)
        }.getOrNull()
        if (source != null) {
            val coverR = r * 0.68f
            val path = Path().apply { addCircle(cx, cy, coverR, Path.Direction.CW) }
            canvas.save()
            canvas.clipPath(path)
            val side = minOf(source.width, source.height)
            val sx = (source.width - side) / 2
            val sy = (source.height - side) / 2
            canvas.drawBitmap(
                source,
                Rect(sx, sy, sx + side, sy + side),
                RectF(cx - coverR, cy - coverR, cx + coverR, cy + coverR),
                Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
            )
            canvas.restore()
            if (art == null && source !== art) source.recycle()
        }

        val rimPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = if (playing) 4f else 2.2f
            color = if (playing) Color.argb(235, 255, 110, 145) else Color.argb(150, 255, 255, 255)
        }
        canvas.drawCircle(cx, cy, r, rimPaint)
        return out
    }

    fun updateAllWidgets(context: Context, manager: AppWidgetManager, player: Player?) {
        val compactIds = manager.getAppWidgetIds(ComponentName(context, DMusicCompactWidget::class.java))
        if (compactIds.isNotEmpty()) updateCompact(context, manager, compactIds, player)

        val vinylIds = manager.getAppWidgetIds(ComponentName(context, DMusicVinylWidget::class.java))
        if (vinylIds.isNotEmpty()) updateVinyl(context, manager, vinylIds, player)

        val queueIds = manager.getAppWidgetIds(ComponentName(context, DMusicQueueWidget::class.java))
        if (queueIds.isNotEmpty()) updateQueue(context, manager, queueIds, player)

        val soundIds = manager.getAppWidgetIds(ComponentName(context, DMusicSoundWidget::class.java))
        if (soundIds.isNotEmpty()) updateSound(context, manager, soundIds, player)

        val mixIds = manager.getAppWidgetIds(ComponentName(context, DMusicMixWidget::class.java))
        if (mixIds.isNotEmpty()) updateMix(context, manager, mixIds, player)
    }

    fun updateCompact(context: Context, manager: AppWidgetManager, ids: IntArray, player: Player?) {
        val prefs = context.getSharedPreferences("widget", Context.MODE_PRIVATE)
        val open = openPending(context, 410)
        val playing = isPlayingNow(context, player)
        val durMs = if (player != null && player.duration != C.TIME_UNSET && player.duration > 0) player.duration else prefs.getLong("durMs", 0L)
        val posMs = if (player != null) player.currentPosition.coerceAtLeast(0L) else prefs.getLong("posMs", 0L)
        val pct = if (durMs > 0) ((posMs * 100L) / durMs).toInt().coerceIn(0, 100) else 0
        val (_, cornerBase, _) = glassAppearance(context)
        val (art, bg) = currentArtAndBg(context, player, 360, 96, cornerBase * 1.1f)

        for (widgetId in ids) {
            val views = RemoteViews(context.packageName, R.layout.music_widget_compact)
            views.setImageViewBitmap(R.id.widget_glass_bg, bg)
            if (art != null) {
                views.setImageViewBitmap(
                    R.id.widget_art,
                    DMusicWidget.cachedBitmap("c-art:${art.generationId}") { DMusicWidget.renderRoundedCover(art, 96, 18f, true) }
                )
            } else {
                views.setImageViewResource(R.id.widget_art, R.drawable.ic_dmusic_logo)
            }
            views.setTextViewText(R.id.widget_title, prefs.getString("title", "Chọn bài hát"))
            views.setTextViewText(R.id.widget_artist, prefs.getString("artist", "DMusic"))
            views.setImageViewResource(
                R.id.widget_toggle,
                if (playing) R.drawable.ic_widget_pause else R.drawable.ic_widget_play
            )
            views.setProgressBar(R.id.widget_progress, 100, pct, false)

            views.setOnClickPendingIntent(R.id.widget_root, open)
            views.setOnClickPendingIntent(R.id.widget_art, open)
            views.setOnClickPendingIntent(R.id.widget_meta, open)
            views.setOnClickPendingIntent(R.id.widget_previous, transportPending(context, player, open, 411, "previous"))
            views.setOnClickPendingIntent(R.id.widget_toggle, transportPending(context, player, open, 412, "toggle"))
            views.setOnClickPendingIntent(R.id.widget_next, transportPending(context, player, open, 413, "next"))
            manager.updateAppWidget(widgetId, views)
        }
    }

    fun updateVinyl(context: Context, manager: AppWidgetManager, ids: IntArray, player: Player?) {
        val prefs = context.getSharedPreferences("widget", Context.MODE_PRIVATE)
        val open = openPending(context, 420)
        val playing = isPlayingNow(context, player)
        val (_, cornerBase, _) = glassAppearance(context)
        val (art, bg) = currentArtAndBg(context, player, 220, 220, cornerBase * 1.15f)
        val discBmp = DMusicWidget.cachedBitmap("vinyl:${art?.generationId ?: 0}:$playing") {
            renderVinylDiscBitmap(context, art, playing)
        }

        for (widgetId in ids) {
            val views = RemoteViews(context.packageName, R.layout.music_widget_vinyl)
            views.setImageViewBitmap(R.id.widget_glass_bg, bg)
            views.setImageViewBitmap(R.id.widget_vinyl_disc, discBmp)
            views.setImageViewResource(
                R.id.widget_toggle,
                if (playing) R.drawable.ic_widget_pause else R.drawable.ic_widget_play
            )
            views.setTextViewText(R.id.widget_title, prefs.getString("title", "Chọn bài hát"))
            views.setTextViewText(R.id.widget_artist, prefs.getString("artist", "DMusic"))
            views.setOnClickPendingIntent(R.id.widget_root, open)
            views.setOnClickPendingIntent(R.id.widget_toggle, transportPending(context, player, open, 421, "toggle"))
            manager.updateAppWidget(widgetId, views)
        }
    }

    fun updateQueue(context: Context, manager: AppWidgetManager, ids: IntArray, player: Player?) {
        val open = openPending(context, 430)
        val playing = isPlayingNow(context, player)
        val picks = DMusicWidget.loadPicks(context)
        val (_, cornerBase, _) = glassAppearance(context)
        val (_, bg) = currentArtAndBg(context, player, 340, 310, cornerBase * 1.05f)
        val missingUrls = mutableListOf<String>()

        for (widgetId in ids) {
            val views = RemoteViews(context.packageName, R.layout.music_widget_queue)
            views.setImageViewBitmap(R.id.widget_glass_bg, bg)
            views.setImageViewResource(
                R.id.widget_toggle,
                if (playing) R.drawable.ic_widget_pause else R.drawable.ic_widget_play
            )
            views.setOnClickPendingIntent(R.id.widget_root, open)
            views.setOnClickPendingIntent(R.id.widget_toggle, transportPending(context, player, open, 431, "toggle"))

            if (picks.isEmpty()) {
                views.setViewVisibility(R.id.widget_queue_empty, View.VISIBLE)
                for (rowId in QUEUE_ROW_IDS) views.setViewVisibility(rowId, View.GONE)
            } else {
                views.setViewVisibility(R.id.widget_queue_empty, View.GONE)
                for (i in QUEUE_ROW_IDS.indices) {
                    val item = picks.getOrNull(i)
                    if (item == null) {
                        views.setViewVisibility(QUEUE_ROW_IDS[i], View.GONE)
                        continue
                    }
                    views.setViewVisibility(QUEUE_ROW_IDS[i], View.VISIBLE)
                    views.setTextViewText(QUEUE_TITLE_IDS[i], item.title)
                    views.setTextViewText(QUEUE_ARTIST_IDS[i], item.artist.ifBlank { "DMusic" })

                    val bmp = DMusicWidget.loadCachedBitmap(context, item.image, 72)
                    if (bmp != null) {
                        views.setImageViewBitmap(
                            QUEUE_ART_IDS[i],
                            DMusicWidget.cachedBitmap("q:${bmp.generationId}") { DMusicWidget.renderRoundedCover(bmp, 68, 14f, true) }
                        )
                    } else {
                        views.setImageViewResource(QUEUE_ART_IDS[i], R.drawable.ic_dmusic_logo)
                        if (item.image.startsWith("https://")) missingUrls.add(item.image)
                    }

                    val activePlayer = player ?: PlaybackService.instance?.currentPlayer()
                    val inQueue = activePlayer != null && (0 until activePlayer.mediaItemCount).any {
                        activePlayer.getMediaItemAt(it).mediaId == item.id
                    }
                    val pending = if (inQueue) {
                        PendingIntent.getBroadcast(
                            context,
                            450 + i,
                            Intent(context, DMusicWidget::class.java)
                                .setAction("vn.dmusic.widget.play_pick.$i")
                                .setData(Uri.parse("dmusic://widget/queue/$i/${Uri.encode(item.id)}"))
                                .putExtra("index", i)
                                .putExtra("trackId", item.id),
                            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                        )
                    } else {
                        PendingIntent.getActivity(
                            context,
                            470 + i,
                            Intent(context, MainActivity::class.java)
                                .setAction("vn.dmusic.widget.open_pick.$i")
                                .setData(Uri.parse("dmusic://widget/open_queue/$i"))
                                .putExtra("widget_play_track_id", item.id)
                                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
                            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                        )
                    }
                    views.setOnClickPendingIntent(QUEUE_ROW_IDS[i], pending)
                }
            }
            manager.updateAppWidget(widgetId, views)
        }
        if (missingUrls.isNotEmpty()) DMusicWidget.scheduleFetch(context, missingUrls)
    }

    fun updateSound(context: Context, manager: AppWidgetManager, ids: IntArray, player: Player?) {
        val prefs = context.getSharedPreferences("widget", Context.MODE_PRIVATE)
        val open = openPending(context, 440)
        val (_, cornerBase, _) = glassAppearance(context)
        val (_, bg) = currentArtAndBg(context, player, 360, 190, cornerBase * 1.05f)
        val eqPreset = prefs.getString("eqPreset", "original") ?: "original"
        val sleepRem = ((PlaybackService.sleepUntil - SystemClock.elapsedRealtime()).coerceAtLeast(0L) / 1000L).toInt()
        val sleepMinutes = prefs.getInt("sleepMinutes", 0)
        val sleepBadgeText = if (sleepRem > 0) {
            val m = (sleepRem + 59) / 60
            "Tắt sau ${m}p"
        } else if (sleepMinutes > 0 && PlaybackService.sleepUntil > 0) {
            "Tắt sau ${sleepMinutes}p"
        } else {
            "Hẹn giờ: Tắt"
        }

        val eqViews = listOf(
            R.id.widget_eq_original to "original",
            R.id.widget_eq_bass to "bass",
            R.id.widget_eq_vocal to "vocal",
            R.id.widget_eq_night to "night"
        )
        val sleepViews = listOf(
            R.id.widget_sleep_0 to 0,
            R.id.widget_sleep_15 to 15,
            R.id.widget_sleep_30 to 30,
            R.id.widget_sleep_60 to 60
        )

        for (widgetId in ids) {
            val views = RemoteViews(context.packageName, R.layout.music_widget_sound)
            views.setImageViewBitmap(R.id.widget_glass_bg, bg)
            views.setOnClickPendingIntent(R.id.widget_root, open)
            views.setTextViewText(R.id.widget_sleep_badge, sleepBadgeText)

            for ((id, preset) in eqViews) {
                val active = preset == eqPreset
                views.setInt(id, "setBackgroundResource", if (active) R.drawable.widget_chip_active_bg else R.drawable.widget_chip_bg)
                views.setTextColor(id, if (active) Color.rgb(22, 16, 32) else Color.WHITE)
                views.setOnClickPendingIntent(
                    id,
                    PendingIntent.getBroadcast(
                        context,
                        id,
                        Intent(context, DMusicWidget::class.java).setAction("vn.dmusic.widget.eq.$preset"),
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                    )
                )
            }

            val activeMin = if (sleepRem > 0) sleepMinutes else 0
            for ((id, mins) in sleepViews) {
                val active = mins == activeMin
                views.setInt(id, "setBackgroundResource", if (active) R.drawable.widget_chip_active_bg else R.drawable.widget_chip_bg)
                views.setTextColor(id, if (active) Color.rgb(22, 16, 32) else Color.WHITE)
                views.setOnClickPendingIntent(
                    id,
                    PendingIntent.getBroadcast(
                        context,
                        id,
                        Intent(context, DMusicWidget::class.java).setAction("vn.dmusic.widget.sleep.$mins"),
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                    )
                )
            }
            manager.updateAppWidget(widgetId, views)
        }
    }

    fun updateMix(context: Context, manager: AppWidgetManager, ids: IntArray, player: Player?) {
        val prefs = context.getSharedPreferences("widget", Context.MODE_PRIVATE)
        val open = openPending(context, 480)
        val (_, cornerBase, _) = glassAppearance(context)
        val (_, bg) = currentArtAndBg(context, player, 360, 190, cornerBase * 1.05f)
        val favCount = prefs.getInt("favoritesCount", 0)
        val playlistsRaw = prefs.getString("playlists", "[]") ?: "[]"
        val playlists = runCatching { JSONArray(playlistsRaw) }.getOrNull() ?: JSONArray()

        val mixIntent = PendingIntent.getActivity(
            context,
            481,
            Intent(context, MainActivity::class.java)
                .setAction("vn.dmusic.widget.mix")
                .putExtra("widget_play_mix", "mix")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val favIntent = PendingIntent.getActivity(
            context,
            482,
            Intent(context, MainActivity::class.java)
                .setAction("vn.dmusic.widget.favorites")
                .putExtra("widget_play_mix", "favorites")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        for (widgetId in ids) {
            val views = RemoteViews(context.packageName, R.layout.music_widget_mix)
            views.setImageViewBitmap(R.id.widget_glass_bg, bg)
            views.setOnClickPendingIntent(R.id.widget_root, open)
            views.setOnClickPendingIntent(R.id.widget_mix_cta, mixIntent)
            views.setTextViewText(R.id.widget_mix_fav, "♥  Yêu thích ($favCount bài)")
            views.setOnClickPendingIntent(R.id.widget_mix_fav, favIntent)

            val slotIds = intArrayOf(R.id.widget_mix_pl_0, R.id.widget_mix_pl_1)
            for (i in slotIds.indices) {
                val obj = playlists.optJSONObject(i)
                val plId = obj?.optString("id", "").orEmpty()
                val plName = obj?.optString("name", "").orEmpty()
                if (plId.isNotBlank() && plName.isNotBlank()) {
                    views.setTextViewText(slotIds[i], plName)
                    val plIntent = PendingIntent.getActivity(
                        context,
                        485 + i,
                        Intent(context, MainActivity::class.java)
                            .setAction("vn.dmusic.widget.playlist.$i")
                            .setData(Uri.parse("dmusic://widget/playlist/$i/${Uri.encode(plId)}"))
                            .putExtra("widget_play_playlist_id", plId)
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                    )
                    views.setOnClickPendingIntent(slotIds[i], plIntent)
                } else {
                    views.setTextViewText(slotIds[i], if (i == 0) "Khám phá" else "Mở DMusic")
                    views.setOnClickPendingIntent(slotIds[i], open)
                }
            }
            manager.updateAppWidget(widgetId, views)
        }
    }
}
