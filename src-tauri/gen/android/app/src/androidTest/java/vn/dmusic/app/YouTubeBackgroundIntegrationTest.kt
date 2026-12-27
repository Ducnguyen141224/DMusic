package vn.dmusic.app

import android.app.Activity
import android.app.ActivityManager
import android.appwidget.AppWidgetHost
import android.appwidget.AppWidgetHostView
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.os.Bundle
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.view.MotionEvent
import android.view.InputDevice
import android.webkit.WebView
import android.widget.TextView
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Real IPC, network media, Media3, RemoteViews and Android lifecycle. No mocked player. */
@RunWith(AndroidJUnit4::class)
class YouTubeBackgroundIntegrationTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private fun until(message: String, timeout: Long = 60000, condition: () -> Boolean) {
        val end = SystemClock.elapsedRealtime() + timeout
        while (SystemClock.elapsedRealtime() < end) { if (condition()) return; Thread.sleep(100) }
        error(message)
    }
    private fun findWeb(view: View): WebView? {
        if (view is WebView) return view
        if (view is ViewGroup) for (i in 0 until view.childCount) findWeb(view.getChildAt(i))?.let { return it }
        return null
    }
    private fun js(web: WebView, script: String): String {
        val done = CountDownLatch(1); var value = "null"
        instrumentation.runOnMainSync { web.evaluateJavascript(script) { value = it; done.countDown() } }
        check(done.await(10, TimeUnit.SECONDS)) { "WebView did not respond" }
        return value
    }
    private fun call(web: WebView, command: String, args: JSONObject): JSONObject {
        js(web, "window.__backgroundResult=null;window.__TAURI_INTERNALS__.invoke(${JSONObject.quote(command)},$args).then(value=>window.__backgroundResult=JSON.stringify({ok:true,value})).catch(error=>window.__backgroundResult=JSON.stringify({ok:false,error}))")
        var raw = "null"
        until("IPC timed out: $command", 90000) { raw = js(web, "window.__backgroundResult"); raw != "null" }
        val result = JSONObject(JSONArray("[$raw]").getString(0))
        check(result.getBoolean("ok")) { "$command failed: ${result.optString("error")}" }
        return result.optJSONObject("value") ?: JSONObject()
    }
    private fun shell(command: String) {
        android.os.ParcelFileDescriptor.AutoCloseInputStream(instrumentation.uiAutomation.executeShellCommand(command)).use { it.readBytes() }
    }

    @Test fun nativeMiniPlayerDragsVideoAndChromeTogether() {
        val fixture = InstrumentationRegistry.getArguments().getString("miniFixture")
        org.junit.Assume.assumeTrue("Pass a loopback MP4 test fixture", fixture?.startsWith("http://127.0.0.1:") == true)
        val id = "yt:fixture0001"
        val scenario = ActivityScenario.launch<Activity>(Intent().setComponent(ComponentName(context, MainActivity::class.java)))
        val controller = MediaController.Builder(context, SessionToken(context, ComponentName(context, PlaybackService::class.java)))
            .buildAsync().get(20, TimeUnit.SECONDS)
        try {
            var web: WebView? = null
            until("WebView did not start") {
                scenario.onActivity { web = findWeb(it.window.decorView) }
                web != null && js(web!!, "!!window.__TAURI_INTERNALS__") == "true"
            }
            val activeWeb = checkNotNull(web)
            js(activeWeb, "window.miniReady=null;window.addEventListener('dmusic-mini-native-ready', e=>window.miniReady=e.detail)")
            instrumentation.runOnMainSync {
                val player = checkNotNull(PlaybackService.instance?.currentPlayer())
                player.setMediaItem(MediaItem.Builder().setMediaId(id).setUri(fixture!!)
                    .setMediaMetadata(MediaMetadata.Builder().setTitle("DMusic mini drag fixture")
                        .setExtras(Bundle().apply { putBoolean("youtubeVideo", true) }).build())
                    .build())
                player.prepare()
                player.play()
            }
            call(activeWeb, "set_video_surface", JSONObject().put("surface", JSONObject()
                .put("id", id).put("visible", true).put("miniMode", true).put("miniCorner", "br")
                .put("viewportWidth", 393).put("viewportHeight", 852)))
            fun metrics(): JSONObject {
                var snapshot: String? = null
                scenario.onActivity { snapshot = (it as MainActivity).getMiniMetricsJson().toString() }
                return JSONObject(checkNotNull(snapshot))
            }
            until("Mini popup did not bind the local video") {
                var playing = false
                instrumentation.runOnMainSync {
                    val player = PlaybackService.instance?.currentPlayer()
                    playing = player?.isPlaying == true && player.videoSize.width > 0
                }
                playing && metrics().optBoolean("popupShowing") &&
                    js(activeWeb, "window.miniReady?.visible===true&&window.miniReady?.id==='$id'") == "true"
            }
            val before = metrics()
            val x = before.getInt("x") + before.getInt("width") / 2f
            val y = before.getInt("y") + before.getInt("height") / 2f
            val distance = (before.getInt("width") * 0.65f).coerceAtLeast(80f)
            val down = SystemClock.uptimeMillis()
            fun touch(action: Int, targetX: Float, targetY: Float) {
                val event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, targetX, targetY, 0)
                event.source = InputDevice.SOURCE_TOUCHSCREEN
                try {
                    assertTrue(instrumentation.uiAutomation.injectInputEvent(event, true))
                } finally {
                    event.recycle()
                }
            }
            touch(MotionEvent.ACTION_DOWN, x, y)
            for (step in 1..18) {
                SystemClock.sleep(16)
                touch(MotionEvent.ACTION_MOVE, x - distance * step / 18, y - distance * 1.3f * step / 18)
            }
            val during = metrics()
            assertTrue("Popup did not follow the finger", during.getInt("x") < before.getInt("x") - 25)
            assertTrue("Video separated from the popup", during.getInt("surfaceRelativeOffsetPx") <= 2)
            touch(MotionEvent.ACTION_UP, x - distance, y - distance * 1.3f)
            until("Popup did not settle into another corner") {
                val after = metrics()
                after.getString("corner") != "br" && after.getInt("dragFrames") > 0 &&
                    after.getInt("surfaceRelativeOffsetPx") <= 2
            }
            android.util.Log.i("DMusicMiniTest", "Drag native: before=$before during=$during after=${metrics()}")
        } finally {
            instrumentation.runOnMainSync {
                PlaybackService.instance?.currentPlayer()?.pause()
                controller.release()
            }
            scenario.close()
        }
    }

    @Test fun youtubeTabAndFooterUseTheNativeSession() {
        val scenario = ActivityScenario.launch<Activity>(Intent().setComponent(ComponentName(context, MainActivity::class.java)))
        var web: WebView? = null
        try {
            until("YouTube navigation did not load") {
                scenario.onActivity { web = findWeb(it.window.decorView) }
                web != null && js(web!!, "!!document.querySelector('.main-nav')") == "true"
            }
            js(web!!, "[...document.querySelectorAll('.main-nav button')].find(b=>b.textContent.trim()==='YouTube').click()")
            until("YouTube search did not render") { js(web!!, "!!document.querySelector('.yt-search-form input')") == "true" }
            val query = InstrumentationRegistry.getArguments().getString("videoId") ?: "aqz-KE-bpKQ"
            val expectedTitle = call(web!!, "youtube_watch", JSONObject().put("id", query)).getString("title")
            js(web!!, "(()=>{const input=document.querySelector('.yt-search-form input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSONObject.quote(query)});input.dispatchEvent(new Event('input',{bubbles:true}));})()")
            js(web!!, "document.querySelector('.yt-search-form').requestSubmit()")
            val matchingButton = "[...document.querySelectorAll('.yt-thumb-btn')].find(b=>(b.getAttribute('aria-label')||'').includes(${JSONObject.quote(expectedTitle)}))"
            until("Real YouTube search returned no matching video") { js(web!!, "!!$matchingButton") == "true" }
            js(web!!, "$matchingButton.click()")
            until("YouTube watch page did not render inline stage") {
                js(web!!, "!!document.querySelector('.yt-watch-page .yt-player-slot') && !!document.querySelector('.yt-player-portal-host .yt-player-stage')") == "true"
            }
            until("YouTube inline surface did not activate on MainActivity", 60000) {
                var active = false
                instrumentation.runOnMainSync {
                    active = MainActivity.instance?.inlineSurfaceActive == true &&
                        MainActivity.instance?.inlinePlayerView?.player != null
                }
                active && js(web!!, "document.documentElement.classList.contains('yt-native-hole')") == "true"
            }
            until("YouTube tab did not start service playback", 90000) {
                check(PlaybackService.lastError.isEmpty()) { "Native YouTube error: ${PlaybackService.lastError}" }
                var playing = false
                instrumentation.runOnMainSync { playing = PlaybackService.instance?.currentPlayer()?.isPlaying == true }
                playing
            }
            until("Inline YouTube Watch overlay and footer controls did not sync") {
                js(web!!, "document.querySelector('footer.player')?.dataset.playbackSource==='youtube' && !!document.querySelector('.yt-player-stage button[aria-label=\"Tạm dừng\"]')") == "true"
            }
            assertEquals("Android created an extra WebView media player", "0", js(web!!, "document.querySelectorAll('video.yt-video-el').length"))
            js(web!!, "document.querySelector('.yt-player-stage button[aria-label=\"Tạm dừng\"]').click()")
            until("Inline YouTube overlay did not pause the service") {
                var paused = false; instrumentation.runOnMainSync { paused = PlaybackService.instance?.currentPlayer()?.playWhenReady == false }; paused
            }
            until("Inline YouTube overlay did not display the paused native state") {
                js(web!!, "!!document.querySelector('.yt-player-stage button[aria-label=\"Phát\"]')") == "true"
            }
            js(web!!, "document.querySelector('.yt-player-stage button[aria-label=\"Phát\"]').click()")
            until("Inline YouTube overlay did not resume the service") {
                var playing = false; instrumentation.runOnMainSync { playing = PlaybackService.instance?.currentPlayer()?.isPlaying == true }; playing
            }
            js(web!!, "document.querySelector('.yt-player-stage button[aria-label=\"Quay lại\"]').click();[...document.querySelectorAll('.main-nav button')].find(b=>b.textContent.trim()==='Trang chủ').click()")
            until("Minimized inline miniplayer did not appear") {
                js(web!!, "!!document.querySelector('.yt-player-portal-host.is-minimized .yt-mini-overlay')") == "true"
            }
            until("In-app widget differs from the YouTube footer") {
                js(web!!, "(()=>{const title=document.querySelector('footer.player .player-track-info strong')?.textContent;return !!title&&document.querySelector('.widget-deck-section')?.textContent.includes(title)})()") == "true"
            }
            android.util.Log.i("DMusicBackgroundTest", "REAL_YOUTUBE_INLINE_SURFACE_FOOTER_AND_WIDGET_OK")
        } finally {
            instrumentation.runOnMainSync { PlaybackService.instance?.currentPlayer()?.pause() }
        }
    }

    @Test fun realYouTubeUpdatesWidgetAndSurvivesScreenOffAndTaskRemoval() {
        val scenario = ActivityScenario.launch<Activity>(Intent().setComponent(ComponentName(context, MainActivity::class.java)))
        var web: WebView? = null
        var controller: MediaController? = null
        var host: AppWidgetHost? = null
        var widgetId = 0
        try {
            until("Tauri did not load") {
                scenario.onActivity { web = findWeb(it.window.decorView) }
                web != null && js(web!!, "!!window.__TAURI_INTERNALS__ && !!document.querySelector('.main-nav')") == "true"
            }
            val videoId = InstrumentationRegistry.getArguments().getString("videoId") ?: "aqz-KE-bpKQ"
            val sleepEpoch = call(web!!, "native_player", JSONObject().put("action", "state")).getLong("sleepEpoch")
            val playback = call(web!!, "request_video_playback", JSONObject().put("id", videoId).put("live", false))
            android.util.Log.i("DMusicBackgroundTest", "REAL_YOUTUBE_RESOLVED id=$videoId kind=${playback.getString("kind")}")
            val track = JSONObject().put("id", "yt:$videoId").put("title", "YouTube · Android background test")
                .put("artist", "DMusic test").put("image", "https://i.ytimg.com/vi/$videoId/hqdefault.jpg")
                .put("duration", 596).put("album", "YouTube")
            val surface = JSONObject()
                .put("visible", true)
                .put("id", "yt:$videoId")
                .put("x", 0.0).put("y", 40.0).put("width", 360.0).put("height", 202.0)
                .put("stageX", 0.0).put("stageY", 40.0).put("stageWidth", 360.0).put("stageHeight", 202.0)
                .put("viewportWidth", 393.0).put("viewportHeight", 852.0)
                .put("cornerRadius", 0.0).put("zoomScale", 1.0).put("fillZoom", false)
            call(web!!, "set_video_surface", JSONObject().put("surface", surface))
            call(web!!, "start_native_video", JSONObject().put("track", track).put("url", playback.getString("url"))
                .put("kind", playback.getString("kind")).put("live", false).put("sleepEpoch", sleepEpoch))
            until("MainActivity inline PlayerView did not bind", 15000) {
                var ready = false
                instrumentation.runOnMainSync {
                    ready = MainActivity.instance?.inlineSurfaceActive == true &&
                        MainActivity.instance?.inlinePlayerView?.player != null
                }
                ready
            }
            val future = MediaController.Builder(context, SessionToken(context, ComponentName(context, PlaybackService::class.java))).buildAsync()
            controller = future.get(15, TimeUnit.SECONDS)
            fun playing() : Boolean {
                check(PlaybackService.lastError.isEmpty()) { "Native YouTube error: ${PlaybackService.lastError}" }
                var result = false
                instrumentation.runOnMainSync { result = controller!!.isPlaying && controller!!.currentPosition > 1000 }
                return result
            }
            fun position(): Long { var p = 0L; instrumentation.runOnMainSync { p = controller!!.currentPosition }; return p }
            until("Real YouTube media failed to play; error=${PlaybackService.lastError}", 90000) { playing() }
            android.util.Log.i("DMusicBackgroundTest", "REAL_YOUTUBE_PLAYING")

            // Bind a real Android home-screen widget host, then tap its RemoteViews control.
            val manager = AppWidgetManager.getInstance(context)
            instrumentation.runOnMainSync { host = AppWidgetHost(context, 8861) }
            widgetId = host!!.allocateAppWidgetId()
            instrumentation.uiAutomation.adoptShellPermissionIdentity("android.permission.BIND_APPWIDGET")
            val bound = try { manager.bindAppWidgetIdIfAllowed(widgetId, ComponentName(context, DMusicWidget::class.java)) }
                finally { instrumentation.uiAutomation.dropShellPermissionIdentity() }
            assertTrue("Widget binding failed", bound)
            var hostView: AppWidgetHostView? = null
            instrumentation.runOnMainSync {
                hostView = host!!.createView(context, widgetId, manager.getAppWidgetInfo(widgetId))
                MainActivity.instance!!.addContentView(hostView, ViewGroup.LayoutParams(-1, 560))
                host!!.startListening()
                manager.updateAppWidgetOptions(widgetId, Bundle().apply {
                    putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 340)
                    putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 220)
                })
                DMusicWidget.updateAll(context, PlaybackService.instance?.currentPlayer())
            }
            until("Widget title does not match YouTube") {
                var matches = false
                instrumentation.runOnMainSync { matches = hostView!!.findViewById<TextView>(R.id.widget_title)?.text == track.getString("title") }
                matches
            }
            instrumentation.runOnMainSync { hostView!!.findViewById<View>(R.id.widget_toggle).performClick() }
            until("Widget did not pause YouTube") {
                var paused = false; instrumentation.runOnMainSync { paused = !controller!!.playWhenReady }; paused
            }
            instrumentation.runOnMainSync { hostView!!.findViewById<View>(R.id.widget_toggle).performClick() }
            until("Widget did not resume YouTube") { playing() }
            android.util.Log.i("DMusicBackgroundTest", "YOUTUBE_WIDGET_METADATA_AND_CONTROLS_OK")
            shell("screencap -p /sdcard/Download/DMusic-youtube-widget.png")

            shell("input keyevent KEYCODE_HOME")
            val homeAt = position(); Thread.sleep(4000)
            assertTrue("Home stopped playback", playing() && position() > homeAt + 2000)
            android.util.Log.i("DMusicBackgroundTest", "HOME_BACKGROUND_OK")
            shell("input keyevent KEYCODE_SLEEP")
            val lockedAt = position(); Thread.sleep(5000)
            assertTrue("Screen lock stopped playback", playing() && position() > lockedAt + 3000)
            android.util.Log.i("DMusicBackgroundTest", "SCREEN_OFF_PLAYBACK_OK")
            shell("input keyevent KEYCODE_WAKEUP"); shell("wm dismiss-keyguard")

            // This is the Android task removal operation used by the recents swipe.
            val removedAt = position()
            instrumentation.runOnMainSync { context.getSystemService(ActivityManager::class.java).appTasks.forEach { it.finishAndRemoveTask() } }
            Thread.sleep(6000)
            assertTrue("Removing the app task stopped playback", playing() && position() > removedAt + 4000)
            android.util.Log.i("DMusicBackgroundTest", "TASK_REMOVAL_PLAYBACK_OK")

            shell("am start -n ${context.packageName}/vn.dmusic.app.MainActivity")
            var reopenedWeb: WebView? = null
            until("Main activity did not reopen after task removal") {
                instrumentation.runOnMainSync { MainActivity.instance?.let { reopenedWeb = findWeb(it.window.decorView) } }
                reopenedWeb != null && js(reopenedWeb!!, "!!document.querySelector('footer.player')") == "true"
            }
            until("Reopened footer lost the native YouTube session") {
                js(reopenedWeb!!, "document.querySelector('footer.player .player-track-info strong')?.textContent") == JSONObject.quote(track.getString("title"))
            }
            assertTrue("Reopening the app paused the service", playing())
            Thread.sleep(1500) // Wait for the restored WebView's first composed frames.
            assertEquals(JSONObject.quote(track.getString("title")), js(reopenedWeb!!, "document.querySelector('footer.player .player-track-info strong')?.textContent"))
            android.util.Log.i("DMusicBackgroundTest", "REOPENED_FOOTER_RESTORED_OK")
            shell("screencap -p /sdcard/Download/DMusic-youtube-reopened.png")
        } finally {
            shell("input keyevent KEYCODE_WAKEUP"); shell("wm dismiss-keyguard")
            instrumentation.runOnMainSync { controller?.pause(); controller?.release(); host?.stopListening(); if (widgetId != 0) host?.deleteAppWidgetId(widgetId) }
        }
    }
}
