import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";

// Generate our own test pattern + tone when the ignored fixture is absent.
// Uses ffmpeg when installed, or falls back to headless Chromium MediaRecorder.
await mkdir("test-results/youtube-session", { recursive: true });
const fixturePath = "test-results/youtube-session-fixture.webm";
async function ensureFixture() {
  try {
    return await readFile(fixturePath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    try {
      execFileSync("ffmpeg", [
        "-hide_banner", "-loglevel", "error", "-y",
        "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=15",
        "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
        "-t", "90", "-c:v", "libvpx", "-b:v", "120k",
        "-c:a", "libopus", "-b:a", "24k", "-shortest", fixturePath,
      ]);
      return await readFile(fixturePath);
    } catch (ffErr) {
      if (ffErr.code !== "ENOENT") throw ffErr;
      const genBrowser = await chromium.launch({
        channel: process.env.DMUSIC_BROWSER || "chromium",
        headless: true,
        args: ["--autoplay-policy=no-user-gesture-required", "--use-fake-ui-for-media-stream"],
      });
      try {
        const genPage = await genBrowser.newPage();
        const base64 = await genPage.evaluate(async () => {
          const canvas = document.createElement("canvas");
          canvas.width = 320;
          canvas.height = 180;
          const ctx = canvas.getContext("2d");
          let frame = 0;
          const draw = () => {
            ctx.fillStyle = frame % 2 === 0 ? "#181a24" : "#25293a";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.fillStyle = "#ff4769";
            ctx.fillRect((frame * 8) % 280, 60, 40, 40);
            frame++;
          };
          draw();
          const timer = setInterval(draw, 100);
          const videoStream = canvas.captureStream(15);
          const audioCtx = new AudioContext();
          const osc = audioCtx.createOscillator();
          const gain = audioCtx.createGain();
          gain.gain.value = 0.08;
          const dest = audioCtx.createMediaStreamDestination();
          osc.frequency.value = 440;
          osc.connect(gain);
          gain.connect(dest);
          osc.start();
          const combined = new MediaStream([
            ...videoStream.getVideoTracks(),
            ...dest.stream.getAudioTracks(),
          ]);
          const chunks = [];
          const rec = new MediaRecorder(combined, { mimeType: "video/webm" });
          rec.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) chunks.push(ev.data);
          };
          const stopped = new Promise((resolve) => {
            rec.onstop = resolve;
          });
          rec.start(250);
          await new Promise((r) => setTimeout(r, 3200));
          rec.stop();
          await stopped;
          clearInterval(timer);
          osc.stop();
          await audioCtx.close();
          const blob = new Blob(chunks, { type: "video/webm" });
          const bytes = new Uint8Array(await blob.arrayBuffer());
          let bin = "";
          for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
          return btoa(bin);
        });
        const buf = Buffer.from(base64, "base64");
        await writeFile(fixturePath, buf);
        return buf;
      } finally {
        await genBrowser.close();
      }
    }
  }
}

const fixture = await ensureFixture();
const base = process.env.DMUSIC_BASE_URL || "http://127.0.0.1:1420";
const browser = await chromium.launch({ channel: process.env.DMUSIC_BROWSER || "chromium", headless: true, args: ["--autoplay-policy=no-user-gesture-required"] });
try {
  for (const { mobile, live } of [{ mobile: false, live: false }, { mobile: true, live: false }, { mobile: false, live: true }]) {
    const page = await browser.newPage({ viewport: mobile ? { width: 393, height: 852 } : { width: 1440, height: 960 }, isMobile: mobile, hasTouch: mobile,
      ...(mobile ? { userAgent: "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/133.0.0.0 Mobile Safari/537.36" } : {}) });
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", message => { if (message.type() === "error") console.log("BROWSER", message.text()); });
    await page.route("**/__session_fixture.webm", route => route.fulfill({ status: 200, headers: { "content-type": "video/webm", "access-control-allow-origin": "*" }, body: fixture }));
    await page.addInitScript(() => {
      window.isTauri = true;
      localStorage.setItem("dmusic-reduced-effects", "true");
      const videos = ["aqz-KE-bpKQ", "M7lc1UVf-VE"].map((id, i) => ({ id, title: `Video kiểm tra ${i + 1}`, channelId: "UC0000000000000000000000", channelName: "DMusic Test", channelAvatar: "/dmusic-icon.png", channelVerified: false, thumbnail: "/dmusic-icon.png", duration: 90, viewCount: 1, publishedAt: 1, publishedText: "Kiểm tra", isLive: new URL(location.href).searchParams.has("session-live") && i === 0 }));
      const track = { id: "audius:session-test", title: "Nhạc kiểm tra riêng", artist: "DMusic Test", image: "/dmusic-icon.png", album: "Test", duration: 90 };
      let callbackId = 0;
      const callbacks = new Map();
      window.sessionCommands = [];
      window.surfaceUpdates = [];
      window.fullscreenCalls = [];
      let nativeState = { id: "", title: "", artist: "", image: "", source: "music", live: false, volume: 1, playing: false, position: 0, duration: 90, buffered: 25, buffering: false, ended: false, speed: 1, videoWidth: 1280, videoHeight: 720, sleepRemaining: 0, error: "" };
      let nativeClock = Date.now();
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
        transformCallback(callback) { const id = ++callbackId; callbacks.set(id, callback); return id; },
        async invoke(command, args = {}) {
          window.sessionCommands.push(command);
          if (command === "plugin:event|listen") return ++callbackId;
          if (command === "get_library") return { tracks: [track], favorites: [], playlists: [] };
          if (command === "get_app_version") return "0.6.0";
          if (command === "get_preferences") return { reduced: true, volume: 1 };
          if (command === "get_pinned_widgets") return { pinned: [], locked: {}, desktopMode: {} };
          if (command === "get_provider_enabled") return true;
          if (command === "check_app_update") return { available: false };
          if (command === "get_home_recommendations") return { greeting: "Test", subtitle: "", shortcuts: [track], discover: [track], newReleases: [track], source: "live" };
          if (["get_history", "list_subscriptions", "catalog_radio", "youtube_sponsor_segments"].includes(command)) return [];
          if (["youtube_home", "youtube_trending", "youtube_search", "youtube_subscriptions_feed"].includes(command)) return { videos, channels: [], source: "live" };
          if (command === "youtube_search_suggestions") return ["lofi đề xuất"];
          if (command === "youtube_watch") return { ...videos.find(v => v.id === args.id), description: "Video kiểm thử luồng phát", chapters: [], recommended: videos.filter(v => v.id !== args.id), source: "live" };
          if (command === "request_video_playback") return { kind: "direct", url: location.origin + "/__session_fixture.webm", subtitles: [] };
          if (command === "request_playback") return { kind: "stream", url: location.origin + "/__session_fixture.webm" };
          if (["list_audius", "catalog_charts", "search_catalog"].includes(command)) return { tracks: [track], entries: [], nextCursor: null, source: "live" };
          if (command === "get_lyrics") return { syncedLyrics: "", plainLyrics: "", source: null };
          if (command === "google_oauth_status") return { configured: false, connected: false, platform: "desktop", lastSyncedAt: null };
          if (command === "system_insets") return { top: 0, bottom: 0 };
          if (command === "set_video_fullscreen") { window.fullscreenCalls.push(Boolean(args.enabled)); return null; }
          if (command === "set_video_surface") { window.surfaceUpdates.push(args.surface); return null; }
          if (command === "start_native_playback") { nativeState = { ...nativeState, id: args.id || track.id, title: track.title, artist: track.artist, source: "music", playing: !args.update, position: args.update ? nativeState.position : 0, duration: 90 }; nativeClock = Date.now(); return null; }
          if (command === "start_native_video") { nativeState = { ...nativeState, ...args.track, source: "youtube-video", live: Boolean(args.live), playing: true, position: 0, duration: 90, buffering: false, ended: false, videoWidth: 1280, videoHeight: 720 }; nativeClock = Date.now(); return { started: true, sleepEpoch: 0 }; }
          if (command === "native_player") {
            const now = Date.now();
            if (nativeState.playing) nativeState.position += (now - nativeClock) / 1000;
            nativeClock = now;
            const payload = args.payload || {};
            if (args.action === "pause") nativeState.playing = false;
            if (args.action === "play") nativeState.playing = true;
            if (args.action === "video_control" && payload.id === nativeState.id) {
              if (payload.command === "play") nativeState.playing = true;
              if (payload.command === "pause") nativeState.playing = false;
              if (payload.command === "seek") nativeState.position = payload.position;
              if (payload.command === "volume") nativeState.volume = payload.volume;
              if (payload.command === "speed") nativeState.speed = payload.speed;
              if (payload.command === "live_edge") { nativeState.playing = true; nativeState.position = nativeState.duration; }
            }
            return { ...nativeState };
          }
          return null;
        },
      };
    });
    await page.goto(`${base}/${live ? "?session-live=1" : ""}`);
    const nav = page.locator(mobile ? ".mobile-nav" : ".main-nav");
    if (!mobile) {
      await page.locator("main").getByText("Nhạc kiểm tra riêng", { exact: true }).first().click();
      await expect.poll(() => page.locator("audio").evaluateAll(elements => elements.some(el => !el.paused))).toBe(true);
    }
    await nav.getByRole("button", { name: "YouTube", exact: true }).click();
    if (!mobile && !live) {
      const ytSearch = page.locator('input[aria-label="Tìm video hoặc kênh YouTube"]');
      await expect(ytSearch).toBeVisible();
      await nav.getByRole("button", { name: "Trang chủ", exact: true }).click();
      await expect(ytSearch).toHaveCount(0);
      await nav.getByRole("button", { name: "YouTube", exact: true }).click();
    }
    try { await page.getByRole("button", { name: "Xem Video kiểm tra 1", exact: true }).first().click(); }
    catch (e) { console.log("STARTUP", await page.locator("main").innerText(), await page.evaluate(() => window.sessionCommands), errors); throw e; }
    const video = page.locator("video.yt-video-el");
    const footer = page.locator("footer.player");
    if (mobile) {
      // Contract test for unified Android inline Media3 Watch UI & surface hole-punch sync.
      await expect(page.locator(".yt-st-watch-layout .yt-player-slot")).toBeVisible();
      await expect(page.locator(".yt-player-portal-host .yt-player-stage .yt-native-surface")).toBeVisible();
      await expect(page.locator("video.yt-video-el")).toHaveCount(0);
      await expect(page.locator("html")).toHaveClass(/yt-native-hole/);
      await expect.poll(() => page.evaluate(() => {
        const last = window.surfaceUpdates[window.surfaceUpdates.length - 1];
        return Boolean(last && last.visible && last.width > 120 && last.height > 80);
      })).toBe(true);
      await expect(footer).toHaveAttribute("data-playback-source", "youtube");
      await expect(footer.locator(".player-track-info strong")).toHaveText("Video kiểm tra 1");
      await expect.poll(() => page.locator(".yt-player-stage button[aria-label='Tạm dừng']").count()).toBe(1);
      await page.locator(".yt-player-stage button[aria-label='Tạm dừng']").click({ force: true });
      await expect(page.locator(".yt-player-stage button[aria-label='Phát']")).toBeVisible();
      await page.locator(".yt-player-stage button[aria-label='Phát']").click({ force: true });
      await expect(page.locator(".yt-player-stage button[aria-label='Tạm dừng']")).toBeVisible();
      await page.locator(".yt-player-stage button[aria-label='Toàn màn hình']").click({ force: true });
      await expect(page.locator("html")).toHaveClass(/yt-is-fullscreen/);
      await page.locator(".yt-player-stage button[aria-label='Thoát toàn màn hình']").click({ force: true });
      await expect(page.locator("html")).not.toHaveClass(/yt-is-fullscreen/);
      await page.locator(".yt-player-stage button[aria-label='Quay lại']").click({ force: true });
      await expect(page.locator(".yt-player-portal-host")).toHaveClass(/is-minimized/);
      await expect.poll(() => page.evaluate(() => {
        const last = window.surfaceUpdates[window.surfaceUpdates.length - 1];
        return last?.visible && last?.miniMode;
      })).toBe(true);
      await expect(page.locator("html")).not.toHaveClass(/yt-native-hole/);
      const miniBox = await page.locator(".yt-player-portal-host").boundingBox();
      const stageBox = await page.locator(".yt-player-stage").boundingBox();
      assert(stageBox.height <= miniBox.height + 1, "Inline Watch stage overflowed its minimized container");
      const mini = page.locator(".yt-player-portal-host.is-minimized");
      const ready = (id) => page.evaluate((mediaId) => {
        window.dispatchEvent(new CustomEvent("dmusic-mini-native-ready", {
          detail: { visible: true, id: mediaId },
        }));
      }, id);
      await ready("yt:staleVideo1");
      await expect(mini).not.toHaveClass(/is-native-mini/);
      await ready("yt:aqz-KE-bpKQ");
      await expect(mini).toHaveClass(/is-native-mini/);
      await expect(mini).toHaveAttribute("inert", "");
      await expect(mini).toBeHidden();
      await nav.getByRole("button", { name: "Trang chủ", exact: true }).click();
      await expect(page.locator(".widget-deck-section")).toContainText("Video kiểm tra 1");
      await expect(footer.locator(".player-track-info strong")).toHaveText("Video kiểm tra 1");
      await footer.locator(".player-art").click();
      await expect(page.locator(".yt-st-watch-layout")).toBeVisible();
      assert.equal(await page.evaluate(() => window.sessionCommands.filter(c => c === "start_native_video").length), 1);
      await page.locator(".yt-player-stage button[aria-label='Quay lại']").click({ force: true });
      await page.evaluate(() => {
        window.dispatchEvent(new CustomEvent("dmusic-mini-action", {
          detail: { action: "close", id: "yt:aqz-KE-bpKQ", seq: 1 },
        }));
      });
      await expect.poll(() => page.evaluate(() => window.surfaceUpdates[window.surfaceUpdates.length - 1]?.visible)).toBe(false);
      await expect(page.locator("html")).not.toHaveClass(/yt-native-hole/);
      assert.deepEqual(errors, []);
      console.log("PASS Android inline Watch contract: single Media3 surface hole-punch, shared Watch overlay/fullscreen/miniplayer, footer & home widget synced, clean surface teardown");
      await page.close();
      continue;
    }
    await expect.poll(() => video.evaluate(v => !v.paused && v.currentTime > 0.4)).toBe(true);
    await expect.poll(() => page.locator("audio").evaluateAll(elements => elements.every(el => el.paused))).toBe(true);
    await expect(footer).toHaveAttribute("data-playback-source", "youtube");
    await expect(footer.locator(".player-track-info strong")).toHaveText("Video kiểm tra 1");
    if (live) await expect(footer.locator(".progress-row")).toContainText("TRỰC TIẾP");
    if (!live) {
      const progress = footer.locator('[aria-label="Vị trí phát"]');
      await page.evaluate(() => {
        Object.defineProperty(document, "hidden", { configurable: true, value: true });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await expect(page.locator("html")).toHaveAttribute("data-ui-hidden", "");
      const frozen = await progress.inputValue();
      const hiddenAt = await video.evaluate((el) => el.currentTime);
      await expect.poll(() => video.evaluate((el) => el.currentTime)).toBeGreaterThan(hiddenAt + 1);
      await expect(progress).toHaveValue(frozen);
      await page.evaluate(() => {
        Reflect.deleteProperty(document, "hidden");
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await expect(page.locator("html")).not.toHaveAttribute("data-ui-hidden", "");
      await expect(progress).not.toHaveValue(frozen);
    }
    await video.evaluate(v => { window.sessionVideo = v; });
    const requests = await page.evaluate(() => window.sessionCommands.filter(c => c === "request_video_playback").length);
    const before = await video.evaluate(v => v.currentTime);
    await (mobile ? page.locator(".yt-player-stage").getByRole("button", { name: "Quay lại", exact: true }) : page.getByRole("button", { name: "Thu nhỏ trình phát", exact: true })).click({ force: true });
    await expect(page.locator(".yt-player-portal-host")).toHaveClass(/is-minimized/);
    for (const tab of ["Trang chủ", "Widget", "YouTube", "Trang chủ"]) {
      await nav.getByRole("button", { name: mobile && tab === "Trang chủ" ? "Trang chủ" : new RegExp(`^${tab}`) }).click();
      assert(await video.evaluate(v => v === window.sessionVideo), "Navigation replaced the video element");
    }
    await expect.poll(() => video.evaluate(v => v.currentTime)).toBeGreaterThan(before + 0.5);
    assert(await video.evaluate(v => !v.paused && !v.muted && v.volume > 0 && (v.webkitAudioDecodedByteCount ?? 1) > 0), "Video audio did not remain active");
    if (!mobile) {
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press("Space");
      await expect.poll(() => video.evaluate(v => v.paused)).toBe(true);
      await page.keyboard.press("Space");
      await expect.poll(() => video.evaluate(v => !v.paused)).toBe(true);
    }
    await footer.locator(".player-art").click();
    await expect(page.locator(".yt-st-watch-layout")).toBeVisible();
    assert(await video.evaluate(v => v === window.sessionVideo));
    if (!mobile) {
      const watchSearch = page.locator(".yt-st-header .yt-st-search-form");
      await expect(watchSearch).toBeVisible();
      const ytWatchSearch = watchSearch.locator("input");
      await ytWatchSearch.fill("lofi");
      if (live) {
        const option = watchSearch.getByRole("option", { name: "lofi đề xuất" });
        await expect(option).toBeVisible();
        await ytWatchSearch.press("Tab");
        await page.keyboard.press("Tab");
        await page.keyboard.press("Tab");
        await expect(option).toBeFocused();
        await option.press("Enter");
      } else {
        await ytWatchSearch.press("Enter");
      }
      await expect(page.locator(".yt-player-portal-host")).toHaveClass(/is-minimized/);
      await expect(page.locator(".yt-st-watch-layout")).toHaveCount(0);
      assert(await video.evaluate(v => v === window.sessionVideo && !v.paused));
      await footer.locator(".player-art").click();
      await expect(page.locator(".yt-st-watch-layout")).toBeVisible();
      await page.getByRole("textbox", { name: "Tìm bài hát, nghệ sĩ", exact: true }).fill("kiểm tra");
      await expect(page.locator(".yt-player-portal-host")).toHaveClass(/is-minimized/);
      assert(await video.evaluate(v => v === window.sessionVideo && !v.paused));
      await footer.locator(".player-art").click();
      await expect(page.getByRole("textbox", { name: "Tìm bài hát, nghệ sĩ", exact: true })).toHaveValue("");
      await expect(page.locator(".yt-st-watch-layout")).toBeVisible();
    } else {
      await expect(page.locator(".yt-st-header .yt-st-search-form")).toBeVisible();
    }
    assert.equal(await page.evaluate(() => window.sessionCommands.filter(c => c === "request_video_playback").length), requests, "Restoring video fetched a new stream");
    await footer.locator(".transport-play").click();
    await expect.poll(() => video.evaluate(v => v.paused)).toBe(true);
    await footer.locator(".transport-play").click();
    await expect.poll(() => video.evaluate(v => !v.paused)).toBe(true);
    if (!mobile) {
      await footer.getByRole("slider", { name: "Vị trí phát", exact: true }).press("Home");
      await expect.poll(() => video.evaluate(v => v.currentTime)).toBeLessThan(2);
      const volumeSlider = footer.getByRole("slider", { name: "Âm lượng", exact: true });
      await volumeSlider.press("Home");
      await expect.poll(() => volumeSlider.evaluate(el => Number(el.getAttribute("aria-valuenow") ?? el.value))).toBe(0);
      await expect.poll(() => video.evaluate(v => v.muted || v.volume === 0)).toBe(true);
      await volumeSlider.press("ArrowRight");
      await expect.poll(() => video.evaluate(v => v.muted ? 0 : v.volume)).toBeCloseTo(0.01, 2);
      await footer.getByRole("button", { name: "Tắt tiếng", exact: true }).click();
      await expect.poll(() => video.evaluate(v => v.muted)).toBe(true);
      await footer.getByRole("button", { name: "Bật tiếng", exact: true }).click();
      await expect.poll(() => video.evaluate(v => v.muted ? 0 : v.volume)).toBeCloseTo(0.01, 2);
    }
    await (mobile ? page.getByRole("button", { name: "Video tiếp theo", exact: true }) : footer.getByRole("button", { name: "Bài tiếp theo", exact: true })).click({ force: true });
    await expect(footer.locator(".player-track-info strong")).toHaveText("Video kiểm tra 2");
    await (mobile ? page.getByRole("button", { name: "Video trước", exact: true }) : footer.getByRole("button", { name: "Bài trước", exact: true })).click({ force: true });
    await expect(footer.locator(".player-track-info strong")).toHaveText("Video kiểm tra 1");
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("dmusic-back", { cancelable: true })));
    await expect(page.locator(".yt-player-portal-host")).toHaveClass(/is-minimized/);
    await page.screenshot({ path: `test-results/youtube-session/${mobile ? "mobile" : "desktop"}${live ? "-live" : ""}-minimized.png` });
    await nav.getByRole("button", { name: "Trang chủ", exact: true }).click();
    await page.locator("main").getByText("Nhạc kiểm tra riêng", { exact: true }).first().click();
    await expect(footer).toHaveAttribute("data-playback-source", "music");
    await expect.poll(() => video.evaluate(v => v.paused)).toBe(true);
    await page.getByRole("button", { name: "Đóng trình phát thu nhỏ", exact: true }).click();
    await expect(video).toHaveCount(0);
    assert.deepEqual(errors, []);
    console.log(`PASS ${mobile ? "Android viewport" : "Desktop"}${live ? " live" : ""}: same video/audio across Back and tabs, shared footer, restore without reload, transport and single audio owner`);
    await page.close();
  }
} finally { await browser.close(); }
