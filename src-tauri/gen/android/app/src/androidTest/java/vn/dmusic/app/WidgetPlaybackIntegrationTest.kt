package vn.dmusic.app

import android.app.Activity
import android.appwidget.AppWidgetHost
import android.appwidget.AppWidgetHostView
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.content.IntentFilter
import android.os.Bundle
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.lifecycle.Lifecycle
import androidx.core.content.FileProvider
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class WidgetPlaybackIntegrationTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private var savedFixtureTrack: JSONObject? = null
    private fun until(message: String, timeout: Long = 30000, condition: () -> Boolean) {
        val deadline = SystemClock.elapsedRealtime() + timeout
        while (SystemClock.elapsedRealtime() < deadline) {
            if (condition()) return
            Thread.sleep(50)
        }
        error(message)
    }
    private fun findWeb(view: View): WebView? {
        if (view is WebView) return view
        if (view is ViewGroup) for (i in 0 until view.childCount) findWeb(view.getChildAt(i))?.let { return it }
        return null
    }
    private fun js(web: WebView, script: String): String {
        val done = CountDownLatch(1)
        var result = "null"
        instrumentation.runOnMainSync { web.evaluateJavascript(script) { result = it; done.countDown() } }
        check(done.await(10, TimeUnit.SECONDS)) { "WebView did not respond" }
        return result
    }
    private fun launch() = ActivityScenario.launch<Activity>(Intent().setComponent(ComponentName(context.packageName, MainActivity::class.java.name)))

    @Test fun phoneMusicAndWidgetStayResponsive() {
        // Keep one Tauri activity/runtime alive for the complete user journey.
        val scenario = launch()
        var web: WebView? = null
        try {
            until("Player UI did not load") {
                scenario.onActivity { web = findWeb(it.window.decorView) }
                web != null && js(web!!, "window.__dmusicWidgetPlayReady===true") == "true"
            }
            verifyHomeLayout(web!!)
            verifyLatestWidgetIntent(web!!)
            verifyIdleServicePick(web!!)
            verifyRapidWidgetControls(scenario, web!!)
        } finally {
            scenario.moveToState(Lifecycle.State.RESUMED)
            instrumentation.runOnMainSync { PlaybackService.instance?.currentPlayer()?.apply { pause(); stop(); clearMediaItems() } }
            scenario.onActivity { findWeb(it.window.decorView)?.apply { stopLoading(); loadUrl("about:blank") } }
            Thread.sleep(1500)
            // Closing the last Tauri activity exits its native runtime before the
            // instrumentation runner can report results. Let the runner stop it.
            scenario.moveToState(Lifecycle.State.CREATED)
        }
    }

    private fun screenshot(name: String) {
        android.os.ParcelFileDescriptor.AutoCloseInputStream(
            instrumentation.uiAutomation.executeShellCommand("screencap -p /sdcard/Download/DMusic-$name")
        ).use { it.readBytes() }
    }

    private fun verifyHomeLayout(web: WebView) {
        until("Home recommendations did not render") { js(web, "document.querySelectorAll('.home-hero-hub .hero-pick-tile').length>=2") == "true" }
        assertEquals("Home greeting is too tall", "true", js(web, "document.querySelector('.home-hero-hub').getBoundingClientRect().height < 430"))
        screenshot("phone-home.png")
        js(web, "document.querySelector('.widget-deck-section').scrollIntoView({block:'start'})")
        Thread.sleep(500)
        assertEquals("Quick controls are clipped", "true", js(web, "(()=>{const c=document.querySelector('.deck-widget').getBoundingClientRect(),g=document.querySelector('.widget-deck-grid').getBoundingClientRect();return c.left>=g.left && c.right<=g.right+1 && c.right<=innerWidth})()"))
        screenshot("phone-quick-controls.png")
        js(web, "document.querySelector('.home-hero-hub').scrollIntoView({block:'start'})")
        android.util.Log.i("DMusicWidgetTest", "MOBILE_HOME_LAYOUT_OK")
    }

    private fun call(web: WebView, command: String, args: JSONObject = JSONObject()): JSONObject {
        js(web, "window.__widgetCall=null;window.__TAURI_INTERNALS__.invoke(${JSONObject.quote(command)},$args).then(value=>window.__widgetCall=JSON.stringify({ok:true,value})).catch(error=>window.__widgetCall=JSON.stringify({ok:false,error}))")
        var raw = "null"
        until("Native widget test call timed out") { raw = js(web, "window.__widgetCall"); raw != "null" }
        val result = JSONObject(JSONArray("[$raw]").getString(0))
        check(result.getBoolean("ok")) { "Native call failed: $result" }
        return result
    }

    private fun verifyIdleServicePick(web: WebView) {
        try {
            val wav = ByteBuffer.allocate(44 + 8000 * 30 * 2).order(ByteOrder.LITTLE_ENDIAN).apply {
                put("RIFF".toByteArray()); putInt(capacity() - 8); put("WAVEfmt ".toByteArray()); putInt(16)
                putShort(1); putShort(1); putInt(8000); putInt(16000); putShort(2); putShort(16)
                put("data".toByteArray()); putInt(capacity() - 44)
            }.array()
            val file = File(context.cacheDir, "widget-idle-start.wav").apply { writeBytes(wav) }
            val uri = FileProvider.getUriForFile(context, context.packageName + ".fileprovider", file)
            val response = android.app.Instrumentation.ActivityResult(Activity.RESULT_OK, Intent().setData(uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
            val filter = IntentFilter(Intent.ACTION_GET_CONTENT).apply { addCategory(Intent.CATEGORY_OPENABLE); addDataType("*/*") }
            val monitor = instrumentation.addMonitor(filter, response, true)
            val track = try { call(web!!, "pick_local_files").getJSONArray("value").getJSONObject(0) } finally { instrumentation.removeMonitor(monitor) }
            val id = track.getString("id")
            savedFixtureTrack = track
            // This is the saved tile from a previous queue, absent from the mounted UI's track pool.
            context.getSharedPreferences("widget", android.content.Context.MODE_PRIVATE).edit()
                .putString("picks", JSONArray().put(track).toString()).commit()
            call(web!!, "native_player", JSONObject().put("action", "state"))
            instrumentation.runOnMainSync { PlaybackService.instance!!.currentPlayer()!!.clearMediaItems() }
            context.sendBroadcast(Intent(context, DMusicWidget::class.java).setAction("vn.dmusic.widget.play_pick.0").putExtra("index", 0).putExtra("trackId", id))
            until("A saved widget pick was ignored while the service queue was empty") {
                var playing = false
                instrumentation.runOnMainSync { val p = PlaybackService.instance?.currentPlayer(); playing = p?.currentMediaItem?.mediaId == id && p.isPlaying && p.currentPosition > 100 }
                playing
            }
            android.util.Log.i("DMusicWidgetTest", "IDLE_SERVICE_PICK_OK")
        } finally {
            instrumentation.runOnMainSync { PlaybackService.instance?.currentPlayer()?.apply { pause(); stop(); clearMediaItems() } }
        }
    }

    private fun verifyLatestWidgetIntent(web: WebView) {
        try {
            js(web, "window.__widgetIntentEvents=[];window.__widgetIntentListener=e=>window.__widgetIntentEvents.push(e.detail);window.addEventListener('dmusic-widget-play-track',window.__widgetIntentListener)")
            context.startActivity(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra("widget_play_track_id", "local:older"))
            Thread.sleep(100)
            context.startActivity(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra("widget_play_track_id", "local:latest"))
            Thread.sleep(2000)
            val events = JSONArray(JSONArray("[${js(web!!, "JSON.stringify(window.__widgetIntentEvents)")}]").getString(0))
            val values = (0 until events.length()).map { events.getString(it) }
            assertEquals("The latest widget selection must be delivered once: $events", 1, values.count { it == "local:latest" })
            assertEquals("An older delayed tap replaced the latest: $events", "local:latest", values.lastOrNull())
            assertFalse("An older delayed tap replayed after the latest: $events", values.drop(values.indexOf("local:latest") + 1).contains("local:older"))
            android.util.Log.i("DMusicWidgetTest", "LATEST_WIDGET_INTENT_ONCE_OK: $events")
        } finally {
            js(web, "window.removeEventListener('dmusic-widget-play-track',window.__widgetIntentListener)")
        }
    }

    private fun verifyRapidWidgetControls(scenario: ActivityScenario<Activity>, web: WebView) {
        var controller: MediaController? = null
        var host: AppWidgetHost? = null
        var hostView: AppWidgetHostView? = null
        var widgetId = -1
        try {
            // The plugin starts the same service used by the phone player.
            js(web!!, "window.__widgetServiceReady=false;window.__TAURI_INTERNALS__.invoke('native_player',{action:'state'}).then(()=>window.__widgetServiceReady=true)")
            until("Playback service did not start") { js(web!!, "window.__widgetServiceReady") == "true" }
            controller = MediaController.Builder(context, SessionToken(context, ComponentName(context, PlaybackService::class.java))).buildAsync().get(15, TimeUnit.SECONDS)
            val wav = ByteBuffer.allocate(44 + 8000 * 60 * 2).order(ByteOrder.LITTLE_ENDIAN).apply {
                put("RIFF".toByteArray()); putInt(capacity() - 8); put("WAVEfmt ".toByteArray()); putInt(16)
                putShort(1); putShort(1); putInt(8000); putInt(16000); putShort(2); putShort(16)
                put("data".toByteArray()); putInt(capacity() - 44)
            }.array()
            val items = (0..6).map { index ->
                val file = File(context.cacheDir, "widget-rapid-$index.wav").apply { writeBytes(wav) }
                MediaItem.Builder().setMediaId("local:widget-$index").setUri(file.toURI().toString())
                    .setMediaMetadata(MediaMetadata.Builder().setTitle("Widget track $index").setArtist("Fixture").build()).build()
            }
            instrumentation.runOnMainSync {
                controller!!.setMediaItems(items, 0, 0)
                controller!!.volume = 0f
                controller!!.prepare()
                controller!!.play()
            }
            until("Fixture music did not play") {
                var playing = false
                instrumentation.runOnMainSync { playing = controller!!.isPlaying && controller!!.currentPosition > 100 }
                playing
            }
            val manager = AppWidgetManager.getInstance(context)
            val component = ComponentName(context, DMusicWidget::class.java)
            scenario.onActivity { host = AppWidgetHost(context, 8853) }
            widgetId = host!!.allocateAppWidgetId()
            instrumentation.uiAutomation.adoptShellPermissionIdentity("android.permission.BIND_APPWIDGET")
            val bound = try { manager.bindAppWidgetIdIfAllowed(widgetId, component) } finally { instrumentation.uiAutomation.dropShellPermissionIdentity() }
            assertTrue("Widget host could not bind", bound)
            scenario.onActivity { activity ->
                hostView = host!!.createView(context, widgetId, manager.getAppWidgetInfo(widgetId))
                activity.addContentView(hostView, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, (240 * activity.resources.displayMetrics.density).toInt()))
                host!!.startListening()
                manager.updateAppWidgetOptions(widgetId, Bundle().apply {
                    putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 340)
                    putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 220)
                })
                DMusicWidget.updateAll(context, PlaybackService.instance?.currentPlayer())
            }
            until("Widget quick picks were not inflated") {
                var ready = false
                instrumentation.runOnMainSync { ready = hostView?.findViewById<View>(R.id.widget_pick_4)?.isShown == true }
                ready
            }
            repeat(3) {
                instrumentation.runOnMainSync { controller!!.seekToDefaultPosition(0); controller!!.play() }
                until("Widget did not show the reset queue") {
                    var ready = false
                    instrumentation.runOnMainSync { ready = hostView?.findViewById<View>(R.id.widget_pick_0)?.contentDescription == "Phát Widget track 1" }
                    ready
                }
                val picks = DMusicWidget.loadPicksPublic(context)
                assertEquals(5, picks.size)
                val started = SystemClock.elapsedRealtime()
                instrumentation.runOnMainSync {
                    for (viewId in intArrayOf(R.id.widget_pick_0,R.id.widget_pick_1,R.id.widget_pick_2,R.id.widget_pick_3,R.id.widget_pick_4)) {
                        assertTrue("Widget tile did not accept a tap", hostView!!.findViewById<View>(viewId).performClick())
                    }
                }
                until("Rapid widget picks did not select the final tapped track") {
                    var correct = false
                    instrumentation.runOnMainSync { correct = controller!!.currentMediaItem?.mediaId == picks.last().id && controller!!.isPlaying }
                    correct
                }
                val pickLatency = SystemClock.elapsedRealtime() - started
                android.util.Log.i("DMusicWidgetTest", "RAPID_PICK_SETTLE_MS=$pickLatency")
                assertTrue("Widget quick picks blocked the player for ${pickLatency}ms", pickLatency < 2500)
            }
            val latestId = "local:widget-5"
            val oldTrack = savedFixtureTrack!!
            call(web, "start_native_playback", JSONObject().put("tracks", JSONArray().put(oldTrack)).put("id", oldTrack.getString("id")).put("update", true))
            Thread.sleep(500)
            instrumentation.runOnMainSync { assertEquals("An old queue update replaced the widget selection", latestId, controller!!.currentMediaItem?.mediaId) }
            android.util.Log.i("DMusicWidgetTest", "STALE_QUEUE_UPDATE_IGNORED_OK")
            // Hold an HTTP response open so pause is tested while buffering,
            // when isPlaying is false but the user's play intention is true.
            val server = java.net.ServerSocket(0, 1, java.net.InetAddress.getByName("127.0.0.1"))
            val requested = CountDownLatch(1)
            val releaseBody = CountDownLatch(1)
            kotlin.concurrent.thread(isDaemon = true, name = "widget-slow-audio") {
                runCatching {
                    server.accept().use { socket ->
                        socket.soTimeout = 5000
                        val reader = socket.getInputStream().bufferedReader()
                        while (!reader.readLine().isNullOrEmpty()) { }
                        requested.countDown()
                        releaseBody.await(10, TimeUnit.SECONDS)
                        socket.getOutputStream().apply {
                            write("HTTP/1.1 200 OK\r\nContent-Type: audio/wav\r\nContent-Length: ${wav.size}\r\nConnection: close\r\n\r\n".toByteArray())
                            write(wav)
                            flush()
                        }
                    }
                }
            }
            try {
                instrumentation.runOnMainSync {
                    controller!!.setMediaItem(MediaItem.Builder().setMediaId("local:widget-buffering").setUri("http://127.0.0.1:${server.localPort}/slow.wav").build())
                    controller!!.prepare()
                    controller!!.play()
                }
                assertTrue("Slow audio request did not start", requested.await(10, TimeUnit.SECONDS))
                instrumentation.runOnMainSync { assertTrue(hostView!!.findViewById<View>(R.id.widget_toggle).performClick()) }
                until("Widget pause was ignored while audio was buffering", 5000) {
                    var paused = false
                    instrumentation.runOnMainSync { paused = !controller!!.playWhenReady }
                    paused
                }
                releaseBody.countDown()
                Thread.sleep(500)
                instrumentation.runOnMainSync { assertFalse("Buffer completion resumed a paused track", controller!!.playWhenReady) }
                android.util.Log.i("DMusicWidgetTest", "BUFFERING_PAUSE_OK")
            } finally { releaseBody.countDown(); server.close() }
            scenario.moveToState(Lifecycle.State.CREATED)
            instrumentation.runOnMainSync { controller!!.setMediaItems(items, 0, 0); controller!!.prepare(); controller!!.play() }
            until("Queue did not reset") {
                var ready = false
                instrumentation.runOnMainSync { ready = PlaybackService.instance?.currentPlayer()?.mediaItemCount == items.size }
                ready
            }
            for (i in 1..5) context.sendBroadcast(Intent(context, DMusicWidget::class.java).setAction("vn.dmusic.widget.next"))
            until("Fast next taps were lost in the background") {
                var correct = false
                instrumentation.runOnMainSync { correct = controller!!.currentMediaItemIndex == 5 && controller!!.isPlaying }
                correct
            }
            var before = 0L
            instrumentation.runOnMainSync { before = controller!!.currentPosition }
            Thread.sleep(20000)
            instrumentation.runOnMainSync {
                assertTrue("Playback stopped in the background", controller!!.isPlaying)
                assertTrue("Playback position stopped advancing", controller!!.currentPosition > before + 15000)
            }
            android.util.Log.i("DMusicWidgetTest", "BACKGROUND_WIDGET_TRANSPORT_OK")
        } finally {
            scenario.moveToState(Lifecycle.State.RESUMED)
            instrumentation.runOnMainSync { controller?.pause(); controller?.stop(); controller?.clearMediaItems(); host?.stopListening(); (hostView?.parent as? ViewGroup)?.removeView(hostView); controller?.release() }
            if (widgetId >= 0) host?.deleteAppWidgetId(widgetId)
        }
    }
}
