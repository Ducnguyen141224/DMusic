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
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.util.LruCache
import android.widget.RemoteViews
import androidx.core.content.ContextCompat
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import org.json.JSONArray
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.Collections
import java.util.concurrent.Executors

class DMusicWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        updateAll(context, PlaybackService.instance?.currentPlayer())
    }

    override fun onAppWidgetOptionsChanged(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: Bundle
    ) {
        super.onAppWidgetOptionsChanged(context, appWidgetManager, appWidgetId, newOptions)
        updateWidget(context, appWidgetManager, appWidgetId, PlaybackService.instance?.currentPlayer())
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        val action = intent.action ?: return
        if (!action.startsWith("vn.dmusic.widget.")) return
        val cmd = action.removePrefix("vn.dmusic.widget.")
        val appContext = context.applicationContext
        if (cmd.startsWith("eq.")) {
            val preset = cmd.removePrefix("eq.")
            val bands = when (preset) {
                "bass" -> Triple(7.0, -1.0, 2.0)
                "vocal" -> Triple(-2.0, 5.0, 3.0)
                "night" -> Triple(4.0, -2.0, -3.0)
                else -> Triple(0.0, 0.0, 0.0)
            }
            appContext.getSharedPreferences("widget", Context.MODE_PRIVATE).edit()
                .putString("eqPreset", preset)
                .apply()
            PlaybackService.instance?.setEqualizer(bands.first, bands.second, bands.third)
            updateAll(appContext, PlaybackService.instance?.currentPlayer())
            return
        }
        if (cmd.startsWith("sleep.")) {
            val minutes = cmd.removePrefix("sleep.").toIntOrNull()?.coerceIn(0, 180) ?: 0
            appContext.getSharedPreferences("widget", Context.MODE_PRIVATE).edit()
                .putInt("sleepMinutes", minutes)
                .apply()
            PlaybackService.instance?.setSleep(minutes * 60L)
            updateAll(appContext, PlaybackService.instance?.currentPlayer())
            return
        }
        val normalizedCmd = if (cmd.startsWith("play_pick") || cmd == "play_index") "play_pick" else cmd
        val pickIndex = intent.getIntExtra("index", cmd.substringAfter("play_pick.", "").toIntOrNull() ?: -1)
        val trackId = intent.getStringExtra("trackId").orEmpty()

        // Fast path: execute directly on the live PlaybackService player without dropping async IPC.
        val service = PlaybackService.instance
        if (normalizedCmd == "play_pick") {
            val targetId = trackId.ifEmpty { loadPicks(appContext).getOrNull(pickIndex)?.id.orEmpty() }
            if (targetId.isBlank()) return
            val player = service?.currentPlayer()
            val inQueue = player != null && (0 until player.mediaItemCount).any { player.getMediaItemAt(it).mediaId == targetId }
            if (!inQueue) {
                openApp(appContext, targetId)
                return
            }
        }
        if (service != null) {
            service.handleWidgetCommand(normalizedCmd, pickIndex, trackId)
            return
        }

        val pending = goAsync()
        val mainHandler = Handler(Looper.getMainLooper())
        val future = try {
            MediaController.Builder(
                appContext,
                SessionToken(appContext, ComponentName(appContext, PlaybackService::class.java))
            ).buildAsync()
        } catch (_: Exception) {
            pending.finish()
            updateAll(appContext, null)
            return
        }
        future.addListener({
            try {
                val player = future.get()
                when (normalizedCmd) {
                    "toggle" -> {
                        if (player.playWhenReady && player.playbackState in intArrayOf(Player.STATE_BUFFERING, Player.STATE_READY)) player.pause()
                        else {
                            if (player.playbackState == Player.STATE_IDLE) player.prepare()
                            if (player.playbackState == Player.STATE_ENDED) player.seekTo(0)
                            player.play()
                        }
                    }
                    "next" -> if (player.hasNextMediaItem()) {
                        player.seekToNextMediaItem()
                        if (player.playbackState == Player.STATE_IDLE) player.prepare()
                        player.play()
                    }
                    "previous" -> {
                        player.seekToPrevious()
                        if (player.playbackState == Player.STATE_IDLE) player.prepare()
                        player.play()
                    }
                    "play_pick" -> {
                        val picks = loadPicks(appContext)
                        val targetId = trackId.ifEmpty { picks.getOrNull(pickIndex)?.id.orEmpty() }
                        val count = player.mediaItemCount
                        if (count > 0) {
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
                            }
                        }
                    }
                }
                updateAll(appContext, player)
            } catch (_: Exception) {
                updateAll(appContext, null)
            } finally {
                // Delay releasing MediaController so ExoPlayer IPC commands flush completely.
                mainHandler.postDelayed({
                    MediaController.releaseFuture(future)
                    pending.finish()
                }, 800L)
            }
        }, ContextCompat.getMainExecutor(appContext))
    }

    companion object {
        internal data class PickItem(
            val id: String,
            val title: String,
            val artist: String,
            val image: String
        )

        internal fun loadPicksPublic(context: Context): List<PickItem> = loadPicks(context)

        private val artExecutor = Executors.newSingleThreadExecutor()
        private val inFlight = Collections.synchronizedSet(mutableSetOf<String>())
        private val failedUrls = Collections.synchronizedSet(mutableSetOf<String>())
        @Volatile private var cachedBrandBmp: Bitmap? = null
        private val PICK_IDS = intArrayOf(
            R.id.widget_pick_0,
            R.id.widget_pick_1,
            R.id.widget_pick_2,
            R.id.widget_pick_3,
            R.id.widget_pick_4
        )
        private const val MAX_CACHE_FILES = 30
        private const val MAX_CACHE_BYTES = 16L * 1024L * 1024L
        private val widgetHandler = Handler(Looper.getMainLooper())
        private var pendingWidgetPlayer: Player? = null
        private var widgetUpdatePosted = false
        private val bitmapCache = object : LruCache<String, Bitmap>(6 * 1024 * 1024) {
            override fun sizeOf(key: String, value: Bitmap) = value.byteCount
        }

        internal fun cachedBitmap(key: String, create: () -> Bitmap): Bitmap =
            bitmapCache.get(key) ?: create().also { bitmapCache.put(key, it) }

        internal fun openApp(context: Context, trackId: String? = null) {
            runCatching {
                context.startActivity(
                    Intent(context, MainActivity::class.java)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                        .apply { if (trackId != null) putExtra("widget_play_track_id", trackId) }
                )
            }
        }

        internal fun formatTime(ms: Long): String {
            val totalSec = (ms.coerceAtLeast(0L) / 1000L).toInt()
            val m = totalSec / 60
            val s = totalSec % 60
            return "$m:${s.toString().padStart(2, '0')}"
        }

        internal fun loadPicks(context: Context): List<PickItem> {
            val raw = context.getSharedPreferences("widget", Context.MODE_PRIVATE)
                .getString("picks", null) ?: return emptyList()
            return runCatching {
                val arr = JSONArray(raw)
                val out = mutableListOf<PickItem>()
                for (i in 0 until minOf(5, arr.length())) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val id = obj.optString("id", "")
                    if (id.isBlank()) continue
                    out.add(
                        PickItem(
                            id = id,
                            title = obj.optString("title", ""),
                            artist = obj.optString("artist", ""),
                            image = obj.optString("image", "")
                        )
                    )
                }
                out
            }.getOrDefault(emptyList())
        }

        private fun cacheFileName(url: String): String {
            val digest = MessageDigest.getInstance("SHA-256").digest(url.toByteArray())
            return digest.joinToString("") { "%02x".format(it) } + ".img"
        }

        private fun cacheFile(context: Context, url: String): File {
            val dir = File(context.cacheDir, "widget_art").apply { mkdirs() }
            return File(dir, cacheFileName(url))
        }

        private fun protectedCacheNames(context: Context, extraUrls: Collection<String>): Set<String> {
            val prefs = context.getSharedPreferences("widget", Context.MODE_PRIVATE)
            val urls = LinkedHashSet<String>()
            val current = prefs.getString("image", "").orEmpty()
            if (current.startsWith("https://")) urls.add(current)
            for (pick in loadPicks(context)) {
                if (pick.image.startsWith("https://")) urls.add(pick.image)
            }
            for (extra in extraUrls) {
                if (extra.startsWith("https://")) urls.add(extra)
            }
            return urls.mapTo(HashSet()) { cacheFileName(it) }
        }

        private fun decodeSampled(file: File, maxPx: Int): Bitmap? = runCatching {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.absolutePath, bounds)
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
            var sample = 1
            while (bounds.outWidth / sample > maxPx * 2 || bounds.outHeight / sample > maxPx * 2) {
                sample *= 2
            }
            val opts = BitmapFactory.Options().apply { inSampleSize = sample }
            BitmapFactory.decodeFile(file.absolutePath, opts)
        }.getOrNull()

        internal fun loadCachedBitmap(context: Context, url: String, maxPx: Int): Bitmap? {
            if (!url.startsWith("https://")) return null
            val f = cacheFile(context, url)
            if (!f.exists() || f.length() == 0L) return null
            val key = "decoded:$url:$maxPx:${f.lastModified()}"
            return bitmapCache.get(key) ?: decodeSampled(f, maxPx)?.also { bitmapCache.put(key, it) }
        }

        internal fun scheduleFetch(context: Context, urls: List<String>) {
            val appCtx = context.applicationContext
            val missing = urls
                .filter { it.startsWith("https://") && !failedUrls.contains(it) && !inFlight.contains(it) }
                .filter {
                    val f = cacheFile(appCtx, it)
                    !f.exists() || f.length() == 0L
                }
                .distinct()
            if (missing.isEmpty()) return
            missing.forEach { inFlight.add(it) }
            artExecutor.execute {
                var downloadedAny = false
                val protectedNames = protectedCacheNames(appCtx, urls)
                for (url in missing) {
                    var ok = false
                    var conn: HttpURLConnection? = null
                    try {
                        conn = (URL(url).openConnection() as HttpURLConnection).apply {
                            connectTimeout = 6000
                            readTimeout = 6000
                            instanceFollowRedirects = true
                            requestMethod = "GET"
                        }
                        if (conn.responseCode in 200..299) {
                            val bytes = conn.inputStream.use { it.readBytes() }
                            if (bytes.isNotEmpty() && bytes.size <= 3_500_000) {
                                val f = cacheFile(appCtx, url)
                                val tmp = File(f.parentFile, "${f.name}.tmp")
                                tmp.writeBytes(bytes)
                                if (tmp.renameTo(f)) {
                                    ok = true
                                    downloadedAny = true
                                    pruneCache(f.parentFile, protectedNames)
                                } else {
                                    tmp.delete()
                                }
                            }
                        }
                    } catch (_: Exception) {
                        ok = false
                    } finally {
                        conn?.disconnect()
                        inFlight.remove(url)
                        if (!ok) failedUrls.add(url)
                    }
                }
                if (downloadedAny) {
                    updateAll(appCtx, PlaybackService.instance?.currentPlayer())
                }
            }
        }

        private fun pruneCache(dir: File?, protectedNames: Set<String> = emptySet()) {
            if (dir == null) return
            val entries = dir.listFiles() ?: return
            val now = System.currentTimeMillis()
            entries
                .filter { it.name.endsWith(".tmp") && now - it.lastModified() > 5 * 60_000L }
                .forEach { runCatching { it.delete() } }
            val files = entries.filter { it.name.endsWith(".img") }
            var totalBytes = files.sumOf { it.length() }
            var remaining = files.size
            if (remaining <= MAX_CACHE_FILES && totalBytes <= MAX_CACHE_BYTES) return
            for (file in files.sortedBy { it.lastModified() }) {
                if (remaining <= MAX_CACHE_FILES && totalBytes <= MAX_CACHE_BYTES) break
                if (file.name in protectedNames) continue
                val size = file.length()
                if (runCatching { file.delete() }.getOrDefault(false)) {
                    remaining--
                    totalBytes -= size
                }
            }
        }

        internal fun extractDominantTint(bmp: Bitmap?): Int {
            if (bmp == null) return Color.rgb(66, 42, 92)
            return runCatching {
                val tiny = Bitmap.createScaledBitmap(bmp, 16, 16, true)
                var rSum = 0L
                var gSum = 0L
                var bSum = 0L
                var wSum = 0L
                val hsv = FloatArray(3)
                for (y in 0 until 16) {
                    for (x in 0 until 16) {
                        val c = tiny.getPixel(x, y)
                        Color.colorToHSV(c, hsv)
                        // Favor saturated mid-tone pixels for a rich liquid-glass tint
                        val weight = ((hsv[1] * 3f + 0.35f) * (1f - kotlin.math.abs(hsv[2] - 0.52f)) * 100f).toLong().coerceAtLeast(1L)
                        rSum += Color.red(c) * weight
                        gSum += Color.green(c) * weight
                        bSum += Color.blue(c) * weight
                        wSum += weight
                    }
                }
                if (tiny !== bmp) tiny.recycle()
                if (wSum == 0L) return Color.rgb(66, 42, 92)
                Color.colorToHSV(
                    Color.rgb((rSum / wSum).toInt(), (gSum / wSum).toInt(), (bSum / wSum).toInt()),
                    hsv
                )
                hsv[1] = hsv[1].coerceIn(0.28f, 0.72f)
                hsv[2] = hsv[2].coerceIn(0.32f, 0.62f)
                Color.HSVToColor(hsv)
            }.getOrDefault(Color.rgb(66, 42, 92))
        }

        private fun withAlpha(color: Int, alpha: Int): Int =
            Color.argb(alpha.coerceIn(0, 255), Color.red(color), Color.green(color), Color.blue(color))

        internal fun renderLiquidGlassBackground(
            widthPx: Int,
            heightPx: Int,
            tintColor: Int,
            art: Bitmap?,
            cornerRadiusPx: Float,
            opacityScale: Float = 1f,
            withShelfBand: Boolean = true
        ): Bitmap {
            val out = Bitmap.createBitmap(widthPx, heightPx, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(out)
            val rect = RectF(1f, 1f, widthPx - 1f, heightPx - 1f)
            val radius = cornerRadiusPx.coerceIn(12f, heightPx * 0.42f)
            val clipPath = Path().apply { addRoundRect(rect, radius, radius, Path.Direction.CW) }

            canvas.save()
            canvas.clipPath(clipPath)

            // 1. Soft blurred ambient album-art wash (scaled down to 18x12 then smoothly upscaled)
            if (art != null) {
                val blurLow = Bitmap.createScaledBitmap(art, 18, 12, true)
                val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
                    alpha = (185 * opacityScale).toInt().coerceIn(70, 235)
                }
                canvas.drawBitmap(blurLow, null, Rect(0, 0, widthPx, heightPx), paint)
                if (blurLow !== art) blurLow.recycle()
            }

            // 2. Translucent tinted glass veil so launcher wallpaper bleeds softly through
            val baseGrad = LinearGradient(
                0f, 0f, widthPx.toFloat(), heightPx.toFloat(),
                intArrayOf(
                    withAlpha(tintColor, (186 * opacityScale).toInt().coerceIn(85, 240)),
                    withAlpha(Color.rgb(22, 16, 36), (198 * opacityScale).toInt().coerceIn(95, 244))
                ),
                null,
                Shader.TileMode.CLAMP
            )
            canvas.drawRect(rect, Paint(Paint.ANTI_ALIAS_FLAG).apply { shader = baseGrad })

            // 3. Radial specular liquid-glass bloom top-left & subtle bottom-right counterweight
            val bloom1 = RadialGradient(
                widthPx * 0.16f, heightPx * 0.12f, widthPx * 0.62f,
                intArrayOf(withAlpha(Color.WHITE, 64), Color.TRANSPARENT),
                null, Shader.TileMode.CLAMP
            )
            canvas.drawRect(rect, Paint(Paint.ANTI_ALIAS_FLAG).apply { shader = bloom1 })

            val bloom2 = RadialGradient(
                widthPx * 0.88f, heightPx * 0.78f, widthPx * 0.55f,
                intArrayOf(withAlpha(tintColor, 92), Color.TRANSPARENT),
                null, Shader.TileMode.CLAMP
            )
            canvas.drawRect(rect, Paint(Paint.ANTI_ALIAS_FLAG).apply { shader = bloom2 })

            // 4. Lower frosted shelf split band aligned with XML 62/38 weight split
            if (withShelfBand) {
                val shelfTop = heightPx * 0.62f
                canvas.drawRect(
                    0f, shelfTop, widthPx.toFloat(), heightPx.toFloat(),
                    Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(66, 10, 8, 18) }
                )
                canvas.drawLine(
                    0f, shelfTop, widthPx.toFloat(), shelfTop,
                    Paint(Paint.ANTI_ALIAS_FLAG).apply {
                        color = Color.argb(62, 255, 255, 255)
                        strokeWidth = 1.4f
                    }
                )
            }

            // 5. Diagonal glass caustic sheen across upper edge
            val sheen = LinearGradient(
                0f, 0f, widthPx * 0.65f, heightPx * 0.55f,
                intArrayOf(Color.argb(58, 255, 255, 255), Color.argb(12, 255, 255, 255), Color.TRANSPARENT),
                floatArrayOf(0f, 0.35f, 1f),
                Shader.TileMode.CLAMP
            )
            canvas.drawRect(rect, Paint(Paint.ANTI_ALIAS_FLAG).apply { shader = sheen })

            canvas.restore()

            // 6. Luminous liquid-glass optical border rim
            val rimGrad = LinearGradient(
                0f, 0f, widthPx.toFloat(), heightPx.toFloat(),
                intArrayOf(
                    Color.argb(175, 255, 255, 255),
                    Color.argb(72, 255, 255, 255),
                    Color.argb(115, 235, 220, 255)
                ),
                null, Shader.TileMode.CLAMP
            )
            canvas.drawRoundRect(
                rect, radius, radius,
                Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    style = Paint.Style.STROKE
                    strokeWidth = 2.2f
                    shader = rimGrad
                }
            )
            return out
        }

        internal fun renderRoundedCover(src: Bitmap, sizePx: Int, radiusPx: Float, withBorder: Boolean): Bitmap {
            val out = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(out)
            val side = minOf(src.width, src.height)
            val sx = (src.width - side) / 2
            val sy = (src.height - side) / 2
            val dst = RectF(0f, 0f, sizePx.toFloat(), sizePx.toFloat())
            val path = Path().apply { addRoundRect(dst, radiusPx, radiusPx, Path.Direction.CW) }

            canvas.save()
            canvas.clipPath(path)
            canvas.drawBitmap(
                src,
                Rect(sx, sy, sx + side, sy + side),
                dst,
                Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
            )
            canvas.restore()

            if (withBorder) {
                val inset = 1.5f
                val borderRect = RectF(inset, inset, sizePx - inset, sizePx - inset)
                canvas.drawRoundRect(
                    borderRect,
                    (radiusPx - inset).coerceAtLeast(2f),
                    (radiusPx - inset).coerceAtLeast(2f),
                    Paint(Paint.ANTI_ALIAS_FLAG).apply {
                        style = Paint.Style.STROKE
                        strokeWidth = 2.6f
                        color = Color.argb(175, 255, 255, 255)
                    }
                )
            }
            return out
        }

        private fun getRoundedBrandLogo(context: Context): Bitmap? {
            cachedBrandBmp?.takeIf { !it.isRecycled }?.let { return it }
            return runCatching {
                val raw = BitmapFactory.decodeResource(context.resources, R.drawable.ic_dmusic_logo) ?: return null
                val out = renderRoundedCover(raw, 48, 12f, true)
                if (raw !== out) raw.recycle()
                cachedBrandBmp = out
                out
            }.getOrNull()
        }

        fun updateAll(context: Context, player: Player?) {
            val appContext = context.applicationContext
            if (Looper.myLooper() != Looper.getMainLooper()) {
                widgetHandler.post { updateAll(appContext, player) }
                return
            }
            pendingWidgetPlayer = player
            if (widgetUpdatePosted) return
            widgetUpdatePosted = true
            widgetHandler.postDelayed({
                widgetUpdatePosted = false
                val latest = pendingWidgetPlayer
                pendingWidgetPlayer = null
                updateAllNow(appContext, latest)
            }, 100L)
        }

        private fun updateAllNow(context: Context, player: Player?) {
            val prefs = context.getSharedPreferences("widget", Context.MODE_PRIVATE)
            val durMs = if (player != null && player.duration != C.TIME_UNSET && player.duration > 0) player.duration else prefs.getLong("durMs", 0L)
            val posMs = if (player != null) player.currentPosition.coerceAtLeast(0L) else prefs.getLong("posMs", 0L)
            val metaArtUrl = player?.mediaMetadata?.artworkUri?.toString().orEmpty()

            if (player != null) {
                val edit = prefs.edit()
                    .putString("title", player.mediaMetadata.title?.toString() ?: "DMusic")
                    .putString("artist", player.mediaMetadata.artist?.toString() ?: "Chọn nhạc trong DMusic")
                    .putLong("durMs", durMs)
                    .putLong("posMs", posMs)
                    .putBoolean("playing", player.playWhenReady && player.playbackState in intArrayOf(Player.STATE_BUFFERING, Player.STATE_READY))
                if (metaArtUrl.startsWith("https://")) edit.putString("image", metaArtUrl)
                edit.apply()
            }

            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(ComponentName(context, DMusicWidget::class.java))
            for (widgetId in ids) {
                updateWidget(context, manager, widgetId, player)
            }
            DMusicWidgets.updateAllWidgets(context, manager, player)
        }

        fun updateWidget(
            context: Context,
            manager: AppWidgetManager,
            widgetId: Int,
            player: Player?
        ) {
            val prefs = context.getSharedPreferences("widget", Context.MODE_PRIVATE)
            val durMs = if (player != null && player.duration != C.TIME_UNSET && player.duration > 0) player.duration else prefs.getLong("durMs", 0L)
            val posMs = if (player != null) player.currentPosition.coerceAtLeast(0L) else prefs.getLong("posMs", 0L)
            val metaArtUrl = player?.mediaMetadata?.artworkUri?.toString().orEmpty()
            val curImageUrl = if (metaArtUrl.startsWith("https://")) metaArtUrl else prefs.getString("image", "").orEmpty()

            val opts = manager.getAppWidgetOptions(widgetId)
            val minW = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 320).coerceAtLeast(220)
            val minH = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 156).coerceAtLeast(128)
            val showProgress = minH >= 175
            val showPicks = prefs.getBoolean("appearance_show_picks", true)
            val opacity = prefs.getFloat("appearance_opacity", 0.80f).coerceIn(0.45f, 0.95f)
            val cornerBase = prefs.getFloat("appearance_corner", 24f).coerceIn(14f, 34f)
            val opacityScale = (opacity / 0.80f).coerceIn(0.55f, 1.18f)

            val bgW = 360
            val bgH = (bgW.toFloat() * minH / minW).toInt().coerceIn(136, 360)
            val cornerPx = (cornerBase * bgW / minW).coerceIn(16f, 44f)

            val picks = loadPicks(context)
            val isPlaying = player?.let { it.playWhenReady && it.playbackState in intArrayOf(Player.STATE_BUFFERING, Player.STATE_READY) }
                ?: (PlaybackService.instance != null && prefs.getBoolean("playing", false))
            val views = RemoteViews(context.packageName, R.layout.music_widget)

            views.setTextViewText(R.id.widget_title, prefs.getString("title", "DMusic"))
            views.setTextViewText(R.id.widget_artist, prefs.getString("artist", "Chạm để mở thư viện"))
            views.setImageViewResource(
                R.id.widget_toggle,
                if (isPlaying) R.drawable.ic_widget_pause else R.drawable.ic_widget_play
            )
            views.setViewVisibility(R.id.widget_progress_row, if (showProgress) View.VISIBLE else View.GONE)
            views.setTextViewText(R.id.widget_pos, formatTime(posMs))
            views.setTextViewText(R.id.widget_dur, formatTime(durMs))
            val pct = if (durMs > 0) ((posMs * 100L) / durMs).toInt().coerceIn(0, 100) else 0
            views.setProgressBar(R.id.widget_progress, 100, pct, false)

            // Artwork + aspect-matched Liquid Glass backdrop (compact sizes safely under 1MB Binder IPC)
            val rawMainArt = loadCachedBitmap(context, curImageUrl, 144)
            val tintColor = extractDominantTint(rawMainArt)
            val opKey = (opacityScale * 100).toInt()
            val bgBmp = cachedBitmap("bg:$bgW:$bgH:${cornerPx.toInt()}:$opKey:$showPicks:$tintColor:${rawMainArt?.generationId ?: 0}") {
                renderLiquidGlassBackground(bgW, bgH, tintColor, rawMainArt, cornerPx, opacityScale, showPicks)
            }
            views.setImageViewBitmap(R.id.widget_glass_bg, bgBmp)

            val brandBmp = getRoundedBrandLogo(context)
            if (brandBmp != null) {
                views.setImageViewBitmap(R.id.widget_brand, brandBmp)
            } else {
                views.setImageViewResource(R.id.widget_brand, R.drawable.ic_dmusic_logo)
            }

            if (rawMainArt != null) {
                views.setImageViewBitmap(R.id.widget_art, cachedBitmap("main:${rawMainArt.generationId}") { renderRoundedCover(rawMainArt, 128, 24f, true) })
            } else {
                views.setImageViewResource(R.id.widget_art, R.drawable.ic_dmusic_logo)
            }

            val open = PendingIntent.getActivity(
                context, 80,
                Intent(context, MainActivity::class.java),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            for (viewId in intArrayOf(
                R.id.widget_root,
                R.id.widget_art,
                R.id.widget_brand,
                R.id.widget_meta,
                R.id.widget_title,
                R.id.widget_artist,
                R.id.widget_open
            )) {
                views.setOnClickPendingIntent(viewId, open)
            }

            for ((id, action) in listOf(
                R.id.widget_previous to "previous",
                R.id.widget_toggle to "toggle",
                R.id.widget_next to "next"
            )) {
                val intent = Intent(context, DMusicWidget::class.java).setAction("vn.dmusic.widget.$action")
                views.setOnClickPendingIntent(
                    id,
                    if (player == null && PlaybackService.instance == null) open
                    else PendingIntent.getBroadcast(
                        context, id, intent,
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                    )
                )
            }

            // Populate 5 rounded quick-pick album tiles
            val missingUrls = mutableListOf<String>()
            if (curImageUrl.startsWith("https://") && rawMainArt == null) missingUrls.add(curImageUrl)

            views.setViewVisibility(R.id.widget_picks_row, if (showPicks) View.VISIBLE else View.GONE)
            if (!showPicks) {
                if (curImageUrl.startsWith("https://") && rawMainArt == null) missingUrls.add(curImageUrl)
            } else if (picks.isEmpty()) {
                for (slot in PICK_IDS) {
                    views.setImageViewResource(slot, R.drawable.ic_dmusic_logo)
                    views.setOnClickPendingIntent(slot, open)
                }
            } else {
                for (i in PICK_IDS.indices) {
                    val slot = PICK_IDS[i]
                    val item = picks.getOrNull(i)
                    if (item == null) {
                        views.setViewVisibility(slot, View.INVISIBLE)
                        continue
                    }
                    views.setViewVisibility(slot, View.VISIBLE)
                    views.setContentDescription(slot, "Phát ${item.title}")
                    val pickBmp = loadCachedBitmap(context, item.image, 96)
                    if (pickBmp != null) {
                        views.setImageViewBitmap(slot, cachedBitmap("pick:${pickBmp.generationId}") { renderRoundedCover(pickBmp, 88, 18f, true) })
                    } else {
                        views.setImageViewResource(slot, R.drawable.ic_dmusic_logo)
                        if (item.image.startsWith("https://")) missingUrls.add(item.image)
                    }
                    val activePlayer = player ?: PlaybackService.instance?.currentPlayer()
                    val serviceAlive = activePlayer != null && (0 until activePlayer.mediaItemCount).any {
                        activePlayer.getMediaItemAt(it).mediaId == item.id
                    }
                    val pendingPick = if (serviceAlive) {
                        val pickIntent = Intent(context, DMusicWidget::class.java)
                            .setAction("vn.dmusic.widget.play_pick.$i")
                            .setData(Uri.parse("dmusic://widget/pick/$i/${Uri.encode(item.id)}"))
                            .putExtra("index", i)
                            .putExtra("trackId", item.id)
                        PendingIntent.getBroadcast(
                            context, 200 + i, pickIntent,
                            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                        )
                    } else {
                        val openPickIntent = Intent(context, MainActivity::class.java)
                            .setAction("vn.dmusic.widget.open_pick.$i")
                            .setData(Uri.parse("dmusic://widget/open_pick/$i"))
                            .putExtra("widget_play_track_id", item.id)
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                        PendingIntent.getActivity(
                            context, 300 + i, openPickIntent,
                            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                        )
                    }
                    views.setOnClickPendingIntent(slot, pendingPick)
                }
            }

            manager.updateAppWidget(widgetId, views)

            if (missingUrls.isNotEmpty()) {
                scheduleFetch(context, missingUrls)
            }
        }
    }
}
