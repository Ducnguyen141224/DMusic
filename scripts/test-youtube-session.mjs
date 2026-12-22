import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { readFile, mkdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";

// Generate our own test pattern + tone when the ignored fixture is absent.
// Requires ffmpeg on PATH; no third-party media or YouTube account is used.
await mkdir("test-results/youtube-session", { recursive: true });
const fixturePath = "test-results/youtube-session-fixture.webm";
let fixture;
try { fixture = await readFile(fixturePath); }
catch (error) {
  if (error.code !== "ENOENT") throw error;
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=15", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000", "-t", "90", "-c:v", "libvpx", "-b:v", "120k", "-c:a", "libopus", "-b:a", "24k", "-shortest", fixturePath]);
  fixture = await readFile(fixturePath);
}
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
      let nativeState = { id: "", title: "", artist: "", image: "", source: "music", playing: false, position: 0, duration: 0, sleepRemaining: 0, error: "" };
      let nativeClock = Date.now();
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
        transformCallback(callback) { const id = ++callbackId; callbacks.set(id, callback); return id; },
        async invoke(command, args = {}) {
          window.sessionCommands.push(command);
          if (command === "plugin:event|listen") return ++callbackId;
          if (command === "get_library") return { tracks: [track], favorites: [], playlists: [] };
          if (command === "get_app_version") return "0.5.5";
          if (command === "get_preferences") return { reduced: true, volume: 1 };
          if (command === "get_pinned_widgets") return { pinned: [], locked: {}, desktopMode: {} };
          if (command === "get_provider_enabled") return true;
          if (command === "check_app_update") return { available: false };
          if (command === "get_home_recommendations") return { greeting: "Test", subtitle: "", shortcuts: [track], discover: [track], newReleases: [track], source: "live" };
          if (["get_history", "list_subscriptions", "catalog_radio", "youtube_sponsor_segments"].includes(command)) return [];
          if (["youtube_home", "youtube_trending", "youtube_search", "youtube_subscriptions_feed"].includes(command)) return { videos, channels: [], source: "live" };
          if (command === "youtube_watch") return { ...videos.find(v => v.id === args.id), description: "Video kiểm thử luồng phát", chapters: [], recommended: videos.filter(v => v.id !== args.id), source: "live" };
          if (command === "request_video_playback") return { kind: "direct", url: location.origin + "/__session_fixture.webm", subtitles: [] };
          if (command === "request_playback") return { kind: "stream", url: location.origin + "/__session_fixture.webm" };
          if (["list_audius", "catalog_charts", "search_catalog"].includes(command)) return { tracks: [track], entries: [], nextCursor: null, source: "live" };
          if (command === "get_lyrics") return { syncedLyrics: "", plainLyrics: "", source: null };
          if (command === "google_oauth_status") return { configured: false, connected: false, platform: "desktop", lastSyncedAt: null };
          if (command === "system_insets") return { top: 0, bottom: 0 };
          if (command === "start_native_video") { nativeState = { ...nativeState, ...args.track, source: "youtube-video", playing: true, position: 0 }; nativeClock = Date.now(); return null; }
          if (command === "native_player") {
            const now = Date.now();
            if (nativeState.playing) nativeState.position += (now - nativeClock) / 1000;
            nativeClock = now;
            const payload = args.payload || {};
            if (args.action === "video_control" && payload.id === nativeState.id) {
              if (payload.command === "play") nativeState.playing = true;
              if (payload.command === "pause") nativeState.playing = false;
              if (payload.command === "seek") nativeState.position = payload.position;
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
    try { await page.getByRole("button", { name: "Xem Video kiểm tra 1", exact: true }).first().click(); }
    catch (e) { console.log("STARTUP", await page.locator("main").innerText(), await page.evaluate(() => window.sessionCommands), errors); throw e; }
    const video = page.locator("video.yt-video-el");
    const footer = page.locator("footer.player");
    if (mobile) {
      // Contract test for the native controller UI only. Real media, widgets and
      // Android lifecycle are covered by YouTubeBackgroundIntegrationTest.
      await expect(page.locator(".yt-native-player")).toBeVisible();
      await expect(page.locator("video.yt-video-el")).toHaveCount(0);
      await expect(footer).toHaveAttribute("data-playback-source", "youtube");
      await expect(footer.locator(".player-track-info strong")).toHaveText("Video kiểm tra 1");
      await expect.poll(() => page.locator(".yt-native-player button[aria-label='Tạm dừng video']").count()).toBe(1);
      await page.locator(".yt-native-player button[aria-label='Tạm dừng video']").click();
      await expect(page.locator(".yt-native-player button[aria-label='Phát video']")).toBeVisible();
      await page.locator(".yt-native-player button[aria-label='Phát video']").click();
      await expect(page.locator(".yt-native-player button[aria-label='Tạm dừng video']")).toBeVisible();
      await page.locator(".yt-native-player button[aria-label='Thu nhỏ và quay lại']").click();
      const miniBox = await page.locator(".yt-player-portal-host").boundingBox();
      const nativeBox = await page.locator(".yt-native-player").boundingBox();
      assert(nativeBox.height <= miniBox.height + 1, "Native controller overflowed its minimized container");
      await nav.getByRole("button", { name: "Trang chủ", exact: true }).click();
      await expect(page.locator(".widget-deck-section")).toContainText("Video kiểm tra 1");
      await expect(footer.locator(".player-track-info strong")).toHaveText("Video kiểm tra 1");
      assert.equal(await page.evaluate(() => window.sessionCommands.filter(c => c === "start_native_video").length), 1);
      assert.deepEqual(errors, []);
      console.log("PASS Android controller contract: one native session, shared footer and home widget, play/pause without a second WebView video");
      await page.close();
      continue;
    }
    await expect.poll(() => video.evaluate(v => !v.paused && v.currentTime > 0.4)).toBe(true);
    await expect.poll(() => page.locator("audio").evaluateAll(elements => elements.every(el => el.paused))).toBe(true);
    await expect(footer).toHaveAttribute("data-playback-source", "youtube");
    await expect(footer.locator(".player-track-info strong")).toHaveText("Video kiểm tra 1");
    if (live) await expect(footer.locator(".progress-row")).toContainText("TRỰC TIẾP");
    await video.evaluate(v => { window.sessionVideo = v; });
    const requests = await page.evaluate(() => window.sessionCommands.filter(c => c === "request_video_playback").length);
    const before = await video.evaluate(v => v.currentTime);
    await (mobile ? page.locator(".yt-player-stage").getByRole("button", { name: "Quay lại", exact: true }) : page.locator(".yt-watch-topbar").getByRole("button", { name: "Quay lại / Thu nhỏ", exact: true })).click({ force: true });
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
    await expect(page.locator(".yt-watch-page")).toBeVisible();
    assert(await video.evaluate(v => v === window.sessionVideo));
    if (!mobile) {
      await expect(page.locator(".yt-watch-topbar button")).toHaveCount(1);
      await page.getByRole("textbox", { name: "Tìm bài hát, nghệ sĩ", exact: true }).fill("kiểm tra");
      await expect(page.locator(".yt-player-portal-host")).toHaveClass(/is-minimized/);
      assert(await video.evaluate(v => v === window.sessionVideo && !v.paused));
      await footer.locator(".player-art").click();
      await expect(page.getByRole("textbox", { name: "Tìm bài hát, nghệ sĩ", exact: true })).toHaveValue("");
      await expect(page.locator(".yt-watch-page")).toBeVisible();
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
