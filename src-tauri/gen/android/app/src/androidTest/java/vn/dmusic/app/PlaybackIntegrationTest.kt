package vn.dmusic.app

import android.app.Activity
import android.app.Instrumentation
import android.appwidget.AppWidgetHost
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.content.IntentFilter
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.lifecycle.Lifecycle
import androidx.core.content.FileProvider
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
class PlaybackIntegrationTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private lateinit var scenario: ActivityScenario<Activity>
    private lateinit var webView: WebView
    private fun findWeb(view: View): WebView? {
        if (view is WebView) return view
        if (view is ViewGroup) for (i in 0 until view.childCount) findWeb(view.getChildAt(i))?.let { return it }
        return null
    }
    private fun js(script: String): String {
        val done = CountDownLatch(1)
        var value = "null"
        instrumentation.runOnMainSync { webView.evaluateJavascript(script) { value = it; done.countDown() } }
        check(done.await(10, TimeUnit.SECONDS)) { "WebView did not respond" }
        return value
    }
    private fun until(message: String, condition: () -> Boolean) {
        val deadline = System.currentTimeMillis() + 30000
        while (System.currentTimeMillis() < deadline) { if (condition()) return; Thread.sleep(200) }
        error(message)
    }
    private fun call(command: String, args: JSONObject = JSONObject()): JSONObject {
        js("window.__nativeTestResult=null; window.__TAURI_INTERNALS__.invoke(${JSONObject.quote(command)},$args).then(value=>window.__nativeTestResult=JSON.stringify({ok:true,value})).catch(error=>window.__nativeTestResult=JSON.stringify({ok:false,error}));")
        var result = "null"
        until("Native call timed out: $command") { result = js("window.__nativeTestResult"); result != "null" }
        val raw = JSONArray("[$result]").getString(0)
        val parsed = JSONObject(raw)
        check(parsed.getBoolean("ok")) { "Native command $command failed: $parsed" }
        return parsed.optJSONObject("value") ?: JSONObject().put("value", parsed.opt("value"))
    }
    private fun state() = call("native_player", JSONObject().put("action", "state"))
    private fun action(name: String, payload: JSONObject = JSONObject()) = call("native_player", JSONObject().put("action", name).put("payload", payload))
    private fun liveScreenshot(name: String) {
        android.os.ParcelFileDescriptor.AutoCloseInputStream(
            instrumentation.uiAutomation.executeShellCommand("screencap -p /sdcard/Download/DMusic-$name")
        ).use { it.readBytes() }
    }

    // Host fixture: DMUSIC_LIVE_FIXTURE_ONLY=1, DMUSIC_LIVE_FIXTURE_PORT=17643,
    // node scripts/test-live-playback.mjs; adb reverse tcp:17643 tcp:17643.
    @Test fun livestreamRecoversAfterNetworkInterruption() {
        val fixture = "http://127.0.0.1:17643"
        fun outage(enabled: Boolean, reset: Boolean = false) {
            val connection = java.net.URL("$fixture/control/outage?enabled=${if (enabled) 1 else 0}&reset=${if (reset) 1 else 0}").openConnection()
            connection.connectTimeout = 5000
            connection.readTimeout = 5000
            connection.getInputStream().use { it.readBytes() }
        }
        scenario = ActivityScenario.launch(Intent().setComponent(ComponentName(context.packageName, "vn.dmusic.app.MainActivity")))
        try {
            outage(false, true)
            until("Tauri WebView did not load") {
                scenario.onActivity { activity -> findWeb(activity.window.decorView)?.let { webView = it } }
                ::webView.isInitialized && js("typeof window.__TAURI_INTERNALS__") == "\"object\""
            }
            instrumentation.runOnMainSync { webView.settings.mediaPlaybackRequiresUserGesture = false }
            until("Player navigation did not load") { js("!!document.querySelector('.main-nav')") == "true" }
            js("""
                (() => {
                    const original = window.ipc;
                    window.__liveFixtureOriginal = original;
                    window.__liveFixtureRefreshes = 0;
                    window.__liveFixtureRequests = 0;
                    const video = {id:'livetest001',title:'Livestream fixture',channelId:'fixture',channelName:'Fixture',
                        channelAvatar:'',channelVerified:false,thumbnail:'',duration:0,viewCount:1,
                        publishedAt:null,publishedText:'',isLive:true};
                    window.ipc = { postMessage(raw) {
                        const message = typeof raw === 'string' ? JSON.parse(raw) : raw;
                        const command = message.cmd;
                        const args = message.payload || {};
                        let value;
                        if (command === 'request_video_playback') {
                            window.__liveFixtureRequests++;
                            if (args.live && args.refresh) window.__liveFixtureRefreshes++;
                            value = {kind:'hls',url:'$fixture/fixture/live.m3u8',subtitles:[]};
                        } else if (command === 'youtube_home') {
                            value = {videos:[video],channels:[],source:'live'};
                        } else if (command === 'youtube_watch') {
                            value = {...video,description:'',chapters:[],recommended:[],source:'live'};
                        } else {
                            return original.postMessage(raw);
                        }
                        queueMicrotask(() => window.__TAURI_INTERNALS__.runCallback(message.callback,value));
                    }};
                    window.__liveFixtureIpcPatched = window.ipc !== original;
                    [...document.querySelectorAll('.main-nav button')].find(b=>b.textContent.trim()==='YouTube').click();
                })()
            """.trimIndent())
            assertEquals("Fixture transport could not be configured", "true", js("window.__liveFixtureIpcPatched"))
            until("Fixture video did not appear") { js("!!document.querySelector('.yt-thumb-btn')") == "true" }
            js("document.querySelector('.yt-thumb-btn').click()")
            until("Live HLS did not play on Android WebView") {
                js("!!document.querySelector('video.yt-video-el') && document.querySelector('video.yt-video-el').readyState>=3 && !document.querySelector('video.yt-video-el').paused && document.querySelector('video.yt-video-el').videoWidth>0") == "true"
            }
            assertTrue("Fixture playback was not requested", js("window.__liveFixtureRequests").toInt() > 0)
            assertEquals("true", js("!!document.querySelector('[aria-label=\"Về thời điểm trực tiếp\"]')"))
            js("[...document.querySelectorAll('.yt-ov-center button')].find(b=>b.getAttribute('aria-label')==='Tạm dừng').click()")
            until("Live pause did not apply") { js("document.querySelector('video').paused") == "true" }
            Thread.sleep(3500)
            assertEquals("true", js("document.querySelector('video').paused"))
            js("[...document.querySelectorAll('.yt-ov-center button')].find(b=>b.getAttribute('aria-label')==='Phát').click()")
            outage(true)
            Thread.sleep(30000)
            val stoppedAt = js("document.querySelector('video').currentTime").toDouble()
            outage(false)
            until("Live HLS did not recover after a 30-second outage") {
                js("document.querySelector('video').currentTime").toDouble() > stoppedAt + 2
            }
            assertTrue("Live recovery did not request a fresh source", js("window.__liveFixtureRefreshes").toInt() > 0)
            assertEquals("false", js("!!document.querySelector('.yt-player-error')"))
        } finally {
            runCatching { outage(false) }
            if (::webView.isInitialized) runCatching {
                js("document.querySelector('video')?.pause();document.querySelector('.yt-player-stage [aria-label=\"Quay lại\"]')?.click()")
                until("Live player did not unmount") { js("!document.querySelector('video.yt-video-el')") == "true" }
                instrumentation.waitForIdleSync()
                Thread.sleep(1000)
                js("if(window.__liveFixtureOriginal)window.ipc=window.__liveFixtureOriginal")
            }
            scenario.close()
        }
    }

    // Inspect the captured frames as well as media time. The API 37 emulator
    // used here needs -gpu swiftshader -feature -HardwareDecoder: its host
    // decoder corrupts 854x480 frames even while playback time advances.
    @Test fun realLivestreamPlayback() {
        scenario = ActivityScenario.launch(Intent().setComponent(ComponentName(context.packageName, "vn.dmusic.app.MainActivity")))
        try {
            until("Tauri WebView did not load") {
                scenario.onActivity { activity -> findWeb(activity.window.decorView)?.let { webView = it } }
                ::webView.isInitialized && js("!!document.querySelector('.main-nav')") == "true"
            }
            instrumentation.runOnMainSync { android.util.Log.i("DMusicLiveTest", "GESTURE_REQUIRED=" + webView.settings.mediaPlaybackRequiresUserGesture) }
            // Only seed navigation. Playback resolution, proxy and media decoding remain real.
            js("""
                (() => {
                    const original = window.ipc;
                    window.__realLiveOriginal = original;
                    const video = {id:'ST_LSeXgCmg',title:'Live regression',channelId:'live',channelName:'Live',
                        channelAvatar:'',channelVerified:false,thumbnail:'',duration:0,viewCount:1,
                        publishedAt:null,publishedText:'',isLive:true};
                    window.ipc = { postMessage(raw) {
                        const m = typeof raw === 'string' ? JSON.parse(raw) : raw;
                        let value;
                        if(m.cmd==='youtube_home') value={videos:[video],channels:[],source:'live'};
                        else return original.postMessage(raw);
                        queueMicrotask(()=>window.__TAURI_INTERNALS__.runCallback(m.callback,value));
                    }};
                    [...document.querySelectorAll('.main-nav button')].find(b=>b.textContent.trim()==='YouTube').click();
                })()
            """.trimIndent())
            until("Live video did not appear") { js("!!document.querySelector('.yt-thumb-btn')") == "true" }
            js("document.querySelector('.yt-thumb-btn').click()")
            val deadline = System.currentTimeMillis() + 90000
            var started = false
            while (System.currentTimeMillis() < deadline) {
                started = js("!!document.querySelector('video.yt-video-el') && document.querySelector('video.yt-video-el').readyState>=3 && !document.querySelector('video.yt-video-el').paused && document.querySelector('video.yt-video-el').videoWidth>0") == "true"
                if (started) break
                Thread.sleep(500)
            }
            assertTrue("Real live failed: " + js("JSON.stringify({error:document.querySelector('.yt-player-error')?.textContent,video:[...document.querySelectorAll('video')].map(v=>({ready:v.readyState,time:v.currentTime,error:v.error?.message,src:v.currentSrc}))})"), started)
            js("document.querySelector('[aria-label=\"Cài đặt trình phát\"]').click()")
            until("Quality selector did not open") { js("!!document.querySelector('[aria-label=\"Chất lượng video\"]')") == "true" }
            assertEquals("Live 480p rendition is missing", "true", js("(()=>{const s=document.querySelector('[aria-label=\"Chất lượng video\"]'),o=[...s.options].find(o=>o.textContent==='480p');if(!o)return false;s.value=o.value;s.dispatchEvent(new Event('change',{bubbles:true}));return true})()"))
            js("document.querySelector('[aria-label=\"Cài đặt trình phát\"]').click()")
            until("Selected 480p rendition did not decode") { js("document.querySelector('video').videoWidth===854 && document.querySelector('video').videoHeight===480 && !document.querySelector('video').paused") == "true" }
            Thread.sleep(2000)
            liveScreenshot("live-start.png")
            android.util.Log.i("DMusicLiveTest", "VIDEO=" + js("(()=>{const v=document.querySelector('video'),q=v.getVideoPlaybackQuality();return JSON.stringify({width:v.videoWidth,height:v.videoHeight,frames:q.totalVideoFrames,dropped:q.droppedVideoFrames})})()"))
            val before = js("document.querySelector('video').currentTime").toDouble()
            Thread.sleep(60000)
            assertTrue("Real live stalled", js("document.querySelector('video').currentTime").toDouble() > before + 50)
            js("[...document.querySelectorAll('.yt-ov-center button')].find(b=>b.getAttribute('aria-label')==='Tạm dừng').click()")
            until("Real live did not pause") { js("document.querySelector('video').paused") == "true" }
            Thread.sleep(1000)
            js("[...document.querySelectorAll('.yt-ov-center button')].find(b=>b.getAttribute('aria-label')==='Phát').click()")
            until("Real live did not resume") { js("!document.querySelector('video').paused && document.querySelector('video').readyState>=3") == "true" }
            js("document.querySelector('[aria-label=\"Về thời điểm trực tiếp\"]').click()")
            until("Real live did not return to live edge") {
                js("(()=>{const v=document.querySelector('video');return v.seekable.length>0&&!v.seeking&&v.seekable.end(v.seekable.length-1)-v.currentTime<30})()") == "true"
            }
            Thread.sleep(5000)
            assertEquals("Live quality changed unexpectedly", "true", js("document.querySelector('video').videoWidth===854 && document.querySelector('video').videoHeight===480"))
            liveScreenshot("phone-real-livestream.png")
            android.util.Log.i("DMusicLiveTest", "REAL_LIVESTREAM_ANDROID_OK")
        } finally {
            if (::webView.isInitialized) runCatching {
                js("document.querySelector('video')?.pause();document.querySelector('.yt-player-stage [aria-label=\"Quay lại\"]')?.click()")
                until("Live player did not unmount") { js("!document.querySelector('video.yt-video-el')") == "true" }
                Thread.sleep(1500)
            }
            scenario.moveToState(Lifecycle.State.CREATED)
        }
    }

    @Test fun youtubeOnlinePlayback() {
        scenario = ActivityScenario.launch(Intent().setComponent(ComponentName(context.packageName, "vn.dmusic.app.MainActivity")))
        var youtube: Activity? = null
        try {
            until("Tauri WebView did not load") {
                scenario.onActivity { activity -> findWeb(activity.window.decorView)?.let { webView = it } }
                ::webView.isInitialized && js("typeof window.__TAURI_INTERNALS__") == "\"object\""
            }
            js("localStorage.setItem('dmusic-reduced-effects','true')")
            instrumentation.runOnMainSync { webView.reload() }
            until("Player UI did not load") { js("!!document.querySelector('audio')") == "true" }
            assertTrue("Loopback HTTP is blocked by Android network configuration", android.security.NetworkSecurityPolicy.getInstance().isCleartextTrafficPermitted("127.0.0.1"))
            val results = call("search_catalog", JSONObject().put("query", "Big Buck Bunny Blender").put("kind", "videos").put("refresh", true))
            assertTrue("YouTube search returned no tracks", results.getJSONArray("tracks").length() > 0)
            action("volume", JSONObject().put("volume", 0))
            val monitor = instrumentation.addMonitor(YouTubePlayerActivity::class.java.name, null, false)
            try {
                call("open_youtube_player", JSONObject().put("id", "aqz-KE-bpKQ").put("title", "Big Buck Bunny").put("artist", "Blender"))
                youtube = instrumentation.waitForMonitorWithTimeout(monitor, 15000)
                assertNotNull("Official YouTube screen did not open", youtube)
            } finally { instrumentation.removeMonitor(monitor) }
            instrumentation.runOnMainSync { webView = findWeb(youtube!!.window.decorView)!! }
            assertEquals("\"https://vn.dmusic.app\"", js("location.origin"))
            until("Official YouTube API did not become ready") {
                val error = js("window.__dmusicYT&&window.__dmusicYT.error")
                check(error == "0" || error == "null") { "Official YouTube player error: $error" }
                js("!!window.__dmusicYT&&window.__dmusicYT.ready") == "true"
            }
            js("player.mute();player.playVideo()")
            until("Official YouTube video did not play") {
                val error = js("window.__dmusicYT.error")
                check(error == "0") { "Official YouTube player error: $error" }
                js("window.__dmusicYT.state===1 && window.__dmusicYT.time>1") == "true"
            }
            val before = js("window.__dmusicYT.time").toDouble()
            instrumentation.runOnMainSync { youtube!!.moveTaskToBack(true) }
            Thread.sleep(1800)
            assertEquals("YouTube must pause when leaving its visible screen", "2", js("window.__dmusicYT.state"))
            assertTrue(js("window.__dmusicYT.time").toDouble() < before + 1.0)
        } finally { instrumentation.runOnMainSync { youtube?.finish() }; scenario.close() }
    }

    @Test fun nativePlaybackSurvivesBackgroundAndWidgetControlsIt() {
        scenario = ActivityScenario.launch(Intent().setComponent(ComponentName(context.packageName, "vn.dmusic.app.MainActivity")))
        var controller: MediaController? = null
        var host: AppWidgetHost? = null
        var widgetId = -1
        try {
            until("Tauri WebView did not load") {
                scenario.onActivity { activity -> findWeb(activity.window.decorView)?.let { webView = it } }
                ::webView.isInitialized && js("typeof window.__TAURI_INTERNALS__") == "\"object\""
            }
            // Software rendering on the headless emulator must not block media assertions.
            js("localStorage.setItem('dmusic-reduced-effects','true')")
            instrumentation.runOnMainSync { webView.reload() }
            until("Player UI did not load") { js("!!document.querySelector('audio')") == "true" }
            val wav = ByteBuffer.allocate(44 + 16000 * 20 * 2).order(ByteOrder.LITTLE_ENDIAN).apply {
                put("RIFF".toByteArray()); putInt(capacity() - 8); put("WAVEfmt ".toByteArray()); putInt(16)
                putShort(1); putShort(1); putInt(16000); putInt(32000); putShort(2); putShort(16)
                put("data".toByteArray()); putInt(capacity() - 44)
            }.array()
            val tracks = JSONArray()
            for (i in 1..2) {
                val file = File(context.cacheDir, "integration-$i.wav").apply { writeBytes(wav) }
                val uri = FileProvider.getUriForFile(context, context.packageName + ".fileprovider", file)
                val response = Instrumentation.ActivityResult(Activity.RESULT_OK, Intent().setData(uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
                val filter = IntentFilter(Intent.ACTION_GET_CONTENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    addDataType("*/*")
                }
                val monitor = instrumentation.addMonitor(filter, response, true)
                try { tracks.put(call("pick_local_files").getJSONArray("value").getJSONObject(0)) }
                finally { instrumentation.removeMonitor(monitor) }
            }
            val firstId = tracks.getJSONObject(0).getString("id")
            val secondId = tracks.getJSONObject(1).getString("id")
            action("volume", JSONObject().put("volume", 0))
            call("start_native_playback", JSONObject().put("tracks",tracks).put("id",firstId))
            until("Native player did not start") { val s=state(); s.optBoolean("playing") && s.optDouble("position") > 0.2 }
            assertEquals(20.0, state().getDouble("duration"), 0.1)
            action("seek", JSONObject().put("position", 5))
            until("Seek did not apply") { state().getDouble("position") >= 5 }
            action("next")
            until("Next track did not apply") { state().getString("id") == secondId }
            val future = MediaController.Builder(context, SessionToken(context, ComponentName(context.packageName,"vn.dmusic.app.PlaybackService"))).buildAsync()
            controller = future.get(15, TimeUnit.SECONDS)
            var before = 0L
            instrumentation.runOnMainSync { before = controller!!.currentPosition }
            scenario.moveToState(Lifecycle.State.CREATED)
            Thread.sleep(2500)
            instrumentation.runOnMainSync { assertTrue("Playback stopped in background", controller!!.isPlaying); assertTrue(controller!!.currentPosition > before + 1000) }
            val manager = AppWidgetManager.getInstance(context)
            val component = ComponentName(context.packageName,"vn.dmusic.app.DMusicWidget")
            assertTrue("Widget provider is missing", manager.installedProviders.any { it.provider == component })
            host = AppWidgetHost(context, 8842)
            widgetId = host!!.allocateAppWidgetId()
            instrumentation.uiAutomation.adoptShellPermissionIdentity("android.permission.BIND_APPWIDGET")
            val bound = try { manager.bindAppWidgetIdIfAllowed(widgetId, component) } finally { instrumentation.uiAutomation.dropShellPermissionIdentity() }
            assertTrue("Widget could not be bound", bound)
            context.sendBroadcast(Intent().setComponent(component).setAction("vn.dmusic.widget.toggle"))
            Thread.sleep(800)
            instrumentation.runOnMainSync { assertFalse("Widget pause failed", controller!!.isPlaying) }
            context.sendBroadcast(Intent().setComponent(component).setAction("vn.dmusic.widget.toggle"))
            Thread.sleep(800)
            instrumentation.runOnMainSync { assertTrue("Widget play failed", controller!!.isPlaying) }
            scenario.moveToState(Lifecycle.State.RESUMED)
            action("sleep", JSONObject().put("seconds", 1))
            scenario.moveToState(Lifecycle.State.CREATED)
            Thread.sleep(1800)
            instrumentation.runOnMainSync { assertFalse("Native sleep timer failed", controller!!.isPlaying) }
        } finally {
            instrumentation.runOnMainSync { controller?.pause(); controller?.release() }
            if (widgetId >= 0) host?.deleteAppWidgetId(widgetId)
            scenario.close()
        }
    }
}
