import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

const base = process.env.DMUSIC_BASE_URL || "http://127.0.0.1:1420";
const browser = await chromium.launch({
  ...(process.env.DMUSIC_BROWSER_EXECUTABLE
    ? { executablePath: process.env.DMUSIC_BROWSER_EXECUTABLE }
    : { channel: process.env.DMUSIC_BROWSER || "chrome" }),
  headless: true,
  args: ["--autoplay-policy=no-user-gesture-required"],
});

try {
  // 1 & 2. Android YouTube race A -> B while A is still loading, AND reopen mini-player A after B takes over
  {
    const page = await browser.newPage({
      viewport: { width: 393, height: 852 },
      isMobile: true,
      hasTouch: true,
      userAgent: "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/133.0.0.0 Mobile Safari/537.36",
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      window.isTauri = true;
      localStorage.setItem("dmusic-reduced-effects", "true");
      const videoA = {
        id: "aqz-KE-bpKQ",
        title: "Video A Đang Tải",
        channelId: "UC0000000000000000000000",
        channelName: "Kênh A",
        channelAvatar: "/dmusic-icon.png",
        channelVerified: false,
        thumbnail: "/dmusic-icon.png",
        duration: 120,
        viewCount: 100,
        publishedAt: 1,
        publishedText: "Vừa xong",
        isLive: false,
      };
      const musicB = {
        id: "audius:musicB01",
        title: "Nhạc B Chiếm Quyền",
        artist: "Nghệ sĩ B",
        image: "/dmusic-icon.png",
        duration: 180,
        album: "Test",
      };
      const musicC = { ...musicB, id: "audius:musicC01", title: "Nhạc C Chọn Sau" };
      const state = window.__ytRace = {
        calls: [],
        delayVideoMs: 650,
        holdNextStart: false,
        releaseVideoStart: null,
        inlineAttached: false,
        nativeState: {
          id: "",
          title: "",
          artist: "",
          image: "",
          source: "music",
          playing: false,
          position: 0,
          duration: 0,
          sleepRemaining: 0,
          error: "",
        },
      };
      let cb = 0;
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
        transformCallback: () => ++cb,
        async invoke(cmd, args = {}) {
          state.calls.push({ cmd, args });
          if (cmd === "plugin:event|listen") return ++cb;
          if (cmd === "get_library") return { tracks: [musicB, musicC], favorites: [], playlists: [] };
          if (cmd === "get_app_version") return "0.6.0";
          if (cmd === "get_preferences") return { reduced: true, volume: 1 };
          if (cmd === "get_pinned_widgets") return { pinned: [], locked: {}, desktopMode: {} };
          if (cmd === "get_provider_enabled") return true;
          if (cmd === "check_app_update") return { available: false };
          if (cmd === "get_home_recommendations") return { greeting: "Test", subtitle: "", shortcuts: [musicB, musicC], discover: [musicB, musicC], newReleases: [], source: "live" };
          if (["get_history", "list_subscriptions", "catalog_radio", "youtube_sponsor_segments"].includes(cmd)) return [];
          if (["youtube_home", "youtube_trending", "youtube_search", "youtube_subscriptions_feed"].includes(cmd)) return { videos: [videoA], channels: [], source: "live" };
          if (cmd === "youtube_watch") return { ...videoA, description: "Test", chapters: [], recommended: [], source: "live" };
          if (cmd === "request_video_playback") {
            if (state.delayVideoMs > 0) {
              await new Promise((r) => setTimeout(r, state.delayVideoMs));
            }
            return { kind: "direct", url: "http://127.0.0.1:51234/video-direct/aqz-KE-bpKQ", subtitles: [] };
          }
          if (cmd === "set_video_surface") {
            state.inlineAttached = args.surface.visible &&
              state.nativeState.source === "youtube-video" && state.nativeState.id === args.surface.id;
            return null;
          }
          if (cmd === "start_native_video") {
            if (state.holdNextStart) {
              state.holdNextStart = false;
              await new Promise(resolve => { state.releaseVideoStart = resolve; });
              state.releaseVideoStart = null;
            }
            state.nativeState = {
              ...state.nativeState,
              id: args.track.id,
              title: args.track.title,
              artist: args.track.artist,
              source: "youtube-video",
              playing: true,
              duration: args.track.duration || 120,
            };
            return { started: true, sleepEpoch: 0 };
          }
          if (cmd === "start_native_playback") {
            state.inlineAttached = false;
            const first = args.tracks.find((t) => t.id === args.id) || args.tracks[0];
            state.nativeState = {
              ...state.nativeState,
              id: first.id,
              title: first.title,
              artist: first.artist,
              source: "music",
              playing: true,
              duration: first.duration || 180,
            };
            return null;
          }
          if (cmd === "native_player") {
            const payload = args.payload || {};
            if (args.action === "pause") state.nativeState.playing = false;
            if (args.action === "play") state.nativeState.playing = true;
            if (args.action === "video_control" && payload.id === state.nativeState.id && state.nativeState.source === "youtube-video") {
              if (payload.command === "play") state.nativeState.playing = true;
              if (payload.command === "pause") state.nativeState.playing = false;
            }
            return { ...state.nativeState };
          }
          if (cmd === "get_lyrics") return { syncedLyrics: "", plainLyrics: "", source: null };
          if (cmd === "google_oauth_status") return { configured: false, connected: false, platform: "android", lastSyncedAt: null };
          if (cmd === "system_insets") return { top: 0, bottom: 0 };
          return null;
        },
      };
    });

    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.locator(".mobile-nav").getByRole("button", { name: "YouTube", exact: true }).click();
    await page.getByRole("button", { name: "Xem Video A Đang Tải", exact: true }).first().click();
    await expect(page.locator(".yt-player-portal-host")).toBeVisible();

    // Immediately switch to Home and play music B while video A's request_video_playback is still pending (650ms)
    await page.locator(".yt-player-portal-host button[aria-label='Quay lại']").click();
    await page.locator(".mobile-nav").getByRole("button", { name: "Trang chủ", exact: true }).click();
    await page.locator("main").getByText("Nhạc B Chiếm Quyền", { exact: true }).first().click();
    await expect(page.locator("footer.player")).toHaveAttribute("data-playback-source", "music");
    await expect(page.locator("footer.player .player-track-info strong")).toHaveText("Nhạc B Chiếm Quyền");

    // Wait past video A's delayed resolution and assert A NEVER hijacked ExoPlayer
    await page.waitForTimeout(950);
    const startVideoCountBefore = await page.evaluate(
      () => window.__ytRace.calls.filter((c) => c.cmd === "start_native_video").length,
    );
    assert.equal(startVideoCountBefore, 0, "Delayed video A MUST NOT call start_native_video after switching to music B");
    assert.equal(await page.evaluate(() => window.__ytRace.nativeState.id), "audius:musicB01");
    assert.equal(await page.evaluate(() => window.__ytRace.nativeState.playing), true);

    // Mini-player A dispatches start, but its native side effect is deliberately delayed.
    await page.evaluate(() => {
      window.__ytRace.delayVideoMs = 0;
      window.__ytRace.holdNextStart = true;
    });
    const miniPlay = page.locator(".yt-player-portal-host.is-minimized button[aria-label='Phát video thu nhỏ']");
    await miniPlay.click();
    await expect.poll(() => page.evaluate(() => Boolean(window.__ytRace.releaseVideoStart))).toBe(true);
    const countMusicStarts = () => page.evaluate(
      () => window.__ytRace.calls.filter((call) => call.cmd === "start_native_playback").length,
    );
    assert.equal(await countMusicStarts(), 1);
    await page.locator("main").getByText("Nhạc C Chọn Sau", { exact: true }).first().click();
    await expect(page.locator("footer.player .player-track-info strong")).toHaveText("Nhạc C Chọn Sau");
    // C is selected in the UI but must wait for A's already-sent native mutation.
    assert.equal(await countMusicStarts(), 1);
    await page.evaluate(() => window.__ytRace.releaseVideoStart());
    await expect.poll(() => page.evaluate(() => window.__ytRace.nativeState.id)).toBe("audius:musicC01");
    assert.equal(await page.evaluate(() => window.__ytRace.nativeState.playing), true);

    // Replay A intentionally, with the same mini-player bounds. Music detached the native view.
    assert.equal(await page.evaluate(() => window.__ytRace.inlineAttached), false);
    await miniPlay.click();
    await expect.poll(() => page.evaluate(() => window.__ytRace.nativeState.id)).toBe("yt:aqz-KE-bpKQ");
    await expect.poll(() => page.evaluate(() => window.__ytRace.inlineAttached)).toBe(true);
    const lastStartVideo = await page.evaluate(
      () => window.__ytRace.calls.filter((c) => c.cmd === "start_native_video").at(-1),
    );
    assert.equal(lastStartVideo.args.show, false);
    assert.equal(await page.evaluate(() => window.__ytRace.nativeState.playing), true);
    // P1 #1: verify set_video_surface was re-sent for mini-player A after restart
    await expect.poll(() =>
      page.evaluate(() => {
        const calls = window.__ytRace.calls.filter((c) => c.cmd === "set_video_surface" && c.args.surface?.visible === true && c.args.surface?.id === "yt:aqz-KE-bpKQ");
        return calls.length;
      }),
    ).toBeGreaterThanOrEqual(2);
    // P1 #4: close Watch cleanly and confirm last surface call is visible: false
    await page.locator(".yt-player-portal-host.is-minimized button[aria-label='Đóng trình phát thu nhỏ']").click();
    await expect.poll(() =>
      page.evaluate(() => {
        const calls = window.__ytRace.calls.filter((c) => c.cmd === "set_video_surface");
        return calls.at(-1)?.args?.surface?.visible ?? null;
      }),
    ).toBe(false);
    assert.deepEqual(errors, []);
    console.log("PASS Android inline: cancel delayed lookup, order in-flight IPC, replay and rebind mini-player, & clean close");
    await page.close();
  }

  // 2b. P1 #2: pauseSignal arriving while start_native_video IPC is in flight MUST pause Video A after IPC returns
  {
    const page = await browser.newPage({
      viewport: { width: 393, height: 852 },
      isMobile: true,
      hasTouch: true,
      userAgent: "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/133.0.0.0 Mobile Safari/537.36",
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      window.isTauri = true;
      localStorage.setItem("dmusic-reduced-effects", "true");
      const videoA = {
        id: "aqz-KE-bpKQ", title: "Video A In-Flight", channelId: "UC0000000000000000000000",
        channelName: "Kênh A", channelAvatar: "/dmusic-icon.png", channelVerified: false,
        thumbnail: "/dmusic-icon.png", duration: 120, viewCount: 100, publishedAt: 1, publishedText: "Vừa xong", isLive: false,
      };
      const musicB = {
        id: "audius:musicB02", title: "Nhạc B Pause", artist: "Nghệ sĩ B", image: "/dmusic-icon.png", duration: 180, album: "Test",
      };
      const state = window.__inFlight = { calls: [], releaseStart: null, started: false };
      let cb = 0;
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
        transformCallback: () => ++cb,
        async invoke(cmd, args = {}) {
          state.calls.push({ cmd, args });
          if (cmd === "plugin:event|listen") return ++cb;
          if (cmd === "get_library") return { tracks: [musicB], favorites: [], playlists: [] };
          if (cmd === "get_app_version") return "0.6.0";
          if (cmd === "get_preferences") return { reduced: true, volume: 1 };
          if (cmd === "get_pinned_widgets") return { pinned: [], locked: {}, desktopMode: {} };
          if (cmd === "get_provider_enabled") return true;
          if (cmd === "check_app_update") return { available: false };
          if (cmd === "get_home_recommendations") return { greeting: "Test", subtitle: "", shortcuts: [musicB], discover: [musicB], newReleases: [], source: "live" };
          if (["get_history", "list_subscriptions", "catalog_radio", "youtube_sponsor_segments"].includes(cmd)) return [];
          if (["youtube_home", "youtube_trending", "youtube_search", "youtube_subscriptions_feed"].includes(cmd)) return { videos: [videoA], channels: [], source: "live" };
          if (cmd === "youtube_watch") return { ...videoA, description: "Test", chapters: [], recommended: [], source: "live" };
          if (cmd === "request_video_playback") return { kind: "direct", url: "http://127.0.0.1:51234/video-direct/aqz-KE-bpKQ", subtitles: [] };
          if (cmd === "start_native_video") {
            state.started = true;
            await new Promise((r) => { state.releaseStart = r; });
            return { started: true, sleepEpoch: 0 };
          }
          if (cmd === "start_native_playback") return null;
          if (cmd === "native_player") return { id: "audius:musicB02", source: "music", playing: true, position: 0, duration: 180, sleepRemaining: 0, error: "" };
          if (cmd === "get_lyrics") return { syncedLyrics: "", plainLyrics: "", source: null };
          if (cmd === "google_oauth_status") return { configured: false, connected: false, platform: "android", lastSyncedAt: null };
          if (cmd === "system_insets") return { top: 0, bottom: 0 };
          return null;
        },
      };
    });
    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.locator(".mobile-nav").getByRole("button", { name: "YouTube", exact: true }).click();
    await page.getByRole("button", { name: "Xem Video A In-Flight", exact: true }).first().click();
    await expect.poll(() => page.evaluate(() => window.__inFlight.started)).toBe(true);
    // Minimize, switch to Home, start Music B while start_native_video IPC is paused in flight
    await page.locator(".yt-player-portal-host button[aria-label='Quay lại']").click();
    await page.locator(".mobile-nav").getByRole("button", { name: "Trang chủ", exact: true }).click();
    await page.locator("main").getByText("Nhạc B Pause", { exact: true }).first().click();
    await expect(page.locator("footer.player")).toHaveAttribute("data-playback-source", "music");
    const pausesBefore = await page.evaluate(
      () => window.__inFlight.calls.filter((c) => c.cmd === "native_player" && c.args.action === "video_control" && c.args.payload?.command === "pause" && c.args.payload?.id === "yt:aqz-KE-bpKQ").length,
    );
    // Now let the in-flight start_native_video resolve -> MUST emit a post-start pause!
    await page.evaluate(() => window.__inFlight.releaseStart?.());
    await expect.poll(() =>
      page.evaluate(() => window.__inFlight.calls.filter((c) => c.cmd === "native_player" && c.args.action === "video_control" && c.args.payload?.command === "pause" && c.args.payload?.id === "yt:aqz-KE-bpKQ").length),
    ).toBeGreaterThan(pausesBefore);
    assert.deepEqual(errors, []);
    console.log("PASS P1 #2: post-start video_control pause sent when pauseSignal fires during start_native_video IPC");
    await page.close();
  }

  // 3. Discover: single-track album with Auto Radio OFF must NOT auto-start Radio; clearHistory must clear stale Mix recs
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("dialog", (d) => d.accept());
    await page.addInitScript(() => {
      window.isTauri = true;
      localStorage.setItem("dmusic-reduced-effects", "true");
      localStorage.setItem("dmusic-auto-radio", "false");
      const oldTrack = {
        id: "ytm:oldTrack001",
        title: "Bài Lịch Sử Cũ",
        artist: "Vũ.",
        image: "/dmusic-icon.png",
        duration: 210,
        album: "Album Đơn",
      };
      const freshTrack = {
        id: "ytm:freshTrk002",
        title: "Bài Mới Tinh",
        artist: "Mây",
        image: "/dmusic-icon.png",
        duration: 190,
        album: "Single",
      };
      const singleAlbum = {
        id: "MPREb_single1",
        title: "Album Một Bài",
        subtitle: "Vũ.",
        image: "/dmusic-icon.png",
      };
      const state = window.__discReg = {
        calls: [],
        historyCleared: false,
      };
      let cb = 0;
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
        transformCallback: () => ++cb,
        async invoke(cmd, args = {}) {
          state.calls.push({ cmd, args });
          if (cmd === "plugin:event|listen") return ++cb;
          if (cmd === "get_library") return { tracks: [oldTrack, freshTrack], favorites: [], playlists: [] };
          if (cmd === "get_history") return state.historyCleared ? [] : [oldTrack.id];
          if (cmd === "clear_history") { state.historyCleared = true; return null; }
          if (cmd === "get_app_version") return "0.6.0";
          if (cmd === "get_preferences") return { reduced: true, volume: 1 };
          if (cmd === "get_pinned_widgets") return { pinned: [], locked: {}, desktopMode: {} };
          if (cmd === "get_provider_enabled") return true;
          if (cmd === "check_app_update") return { available: false };
          if (cmd === "get_home_recommendations") {
            return state.historyCleared
              ? { greeting: "Mới", subtitle: "", shortcuts: [], discover: [freshTrack], newReleases: [freshTrack], source: "live" }
              : { greeting: "Cũ", subtitle: "", shortcuts: [oldTrack], discover: [oldTrack], newReleases: [], source: "cache" };
          }
          if (cmd === "search_catalog") {
            return { tracks: [], entries: args.kind === "albums" ? [singleAlbum] : [], nextCursor: null, source: "live" };
          }
          if (cmd === "catalog_charts") {
            return { tracks: [freshTrack], entries: [], nextCursor: null, source: "live" };
          }
          if (cmd === "catalog_detail") {
            return { entry: singleAlbum, tracks: [oldTrack], source: "live" };
          }
          if (cmd === "catalog_radio") return [freshTrack];
          if (cmd === "request_playback") return { kind: "stream", url: "http://127.0.0.1:65431/stream/oldTrack001" };
          if (cmd === "get_lyrics") return { syncedLyrics: "", plainLyrics: "", source: null };
          return null;
        },
      };
    });

    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.locator(".main-nav").getByRole("button", { name: "Khám phá", exact: true }).click();
    await expect(page.getByRole("button", { name: /Mở mix Mix · Cũ/ })).toBeVisible();

    // Open single-track album and click "Phát album" with Auto Radio OFF -> catalog_radio must NOT be called
    await page.getByRole("button", { name: /Mở album Album Một Bài/ }).click();
    await expect(page.getByRole("button", { name: /Phát album/ })).toBeVisible();
    await page.getByRole("button", { name: /Phát album/ }).click();
    await page.waitForTimeout(300);
    const radioCalls = await page.evaluate(
      () => window.__discReg.calls.filter((c) => c.cmd === "catalog_radio").length,
    );
    assert.equal(radioCalls, 0, "Single-track album must NOT auto-enable Radio when Auto Radio is OFF");

    // Clear history via Library -> "Lịch sử nghe" -> "Xóa lịch sử", then verify Discover mixes refresh cleanly!
    await page.getByRole("button", { name: "Xem tất cả playlist", exact: true }).click();
    await page.getByRole("button", { name: "Lịch sử nghe", exact: true }).click();
    await expect(page.getByRole("button", { name: "Xóa lịch sử", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Xóa lịch sử", exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.__discReg.historyCleared)).toBe(true);
    await page.locator(".main-nav").getByRole("button", { name: "Khám phá", exact: true }).click();
    await expect(page.getByRole("button", { name: /Mở mix Mix · Mới/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Mở mix Mix · Cũ/ })).toHaveCount(0);
    assert.deepEqual(errors, []);
    console.log("PASS Discover single-track album respects Auto Radio OFF & clearHistory refreshes mixes");
    await page.close();
  }
} finally {
  await browser.close();
}
