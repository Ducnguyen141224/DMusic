// Run against Vite preview: DMUSIC_BASE_URL=http://127.0.0.1:4173 node scripts/test-mobile-player-sheet-and-quality.mjs
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

const base = process.env.DMUSIC_BASE_URL || "http://127.0.0.1:4173";
const browser = await chromium.launch(
  process.env.DMUSIC_CHROMIUM_PATH
    ? { executablePath: process.env.DMUSIC_CHROMIUM_PATH }
    : { channel: process.env.DMUSIC_BROWSER || "chrome" },
);

try {
  const page = await browser.newPage({
    viewport: { width: 393, height: 852 },
    isMobile: true,
    hasTouch: true,
    userAgent:
      "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/133.0 Mobile Safari/537.36",
  });
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === new URL(base).origin
      ? route.continue()
      : route.fulfill({ status: 204, body: "" }),
  );

  await page.addInitScript(() => {
    window.isTauri = true;
    localStorage.setItem("dmusic-reduced-effects", "true");
    const clip = {
      id: "57sUPKFm6YU",
      title: "NAY IRL LÀM ÔNG GIÀ NÔEN CÙNG ABEN",
      channelId: "UCW286kAYFB3vJU_zdjGUKMw",
      channelName: "Dev Nguyen",
      channelAvatar: "/dmusic-icon.png",
      channelVerified: true,
      thumbnail: "/dmusic-icon.png",
      duration: 0,
      viewCount: 30600,
      isLive: true,
    };
    const fixture = (window.__dmusicMobileTest = {
      keepScreenOnCalls: [],
      qualityCalls: [],
      surfaces: [],
      state: {
        id: "",
        title: "",
        artist: "",
        source: "music",
        live: false,
        playing: false,
        position: 0,
        duration: 0,
        buffered: 0,
        buffering: false,
        ended: false,
        speed: 1,
        videoWidth: 0,
        videoHeight: 0,
        qualities: [],
        selectedQuality: 0,
        sleepEpoch: 1,
        sleepRemaining: 0,
        error: "",
      },
    });
    let cb = 0;
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    window.__TAURI_INTERNALS__ = {
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { label: "main" },
      },
      transformCallback: () => ++cb,
      async invoke(cmd, args = {}) {
        if (cmd === "plugin:event|listen") return ++cb;
        if (cmd === "get_library") return { tracks: [], favorites: [], playlists: [] };
        if (cmd === "get_app_version") return "0.6.3";
        if (cmd === "get_provider_enabled") return true;
        if (cmd === "get_preferences") return { reduced: true };
        if (cmd === "get_pinned_widgets")
          return { pinned: [], locked: {}, desktopMode: {} };
        if (cmd === "get_home_recommendations")
          return { shortcuts: [], discover: [], newReleases: [], greeting: "" };
        if (
          ["get_history", "youtube_sponsor_segments"].includes(cmd)
        )
          return [];
        if (cmd === "list_subscriptions")
          return [
            {
              channelId: clip.channelId,
              name: clip.channelName,
              avatar: "/dmusic-icon.png",
              handle: "@dev",
              subscribedAt: 1,
            },
          ];
        if (cmd === "google_oauth_status") return { connected: false };
        if (cmd === "yt_tv_status")
          return {
            connected: true,
            account: { name: "Test", handle: "@test", avatar: "/dmusic-icon.png" },
            lastSyncedAt: 1,
          };
        if (cmd === "youtube_home")
          return { videos: [clip], channels: [], source: "live", feedOrigin: "tv" };
        if (cmd === "youtube_watch")
          return {
            ...clip,
            channelSubscribers: 818000,
            likes: 3400,
            description: "Lịch live hàng ngày.",
            chapters: [],
            recommended: [],
            source: "live",
          };
        if (cmd === "request_video_playback")
          return {
            kind: "hls",
            url: "http://127.0.0.1:51234/master.m3u8",
            subtitles: [],
          };
        if (cmd === "start_native_video") {
          Object.assign(fixture.state, {
            id: args.track.id,
            title: args.track.title,
            artist: args.track.artist,
            source: "youtube-video",
            live: Boolean(args.live),
            playing: true,
            position: 10,
            buffered: 15,
            videoWidth: 1920,
            videoHeight: 1080,
            qualities: [
              { height: 1080, bitrate: 5000000 },
              { height: 720, bitrate: 2500000 },
              { height: 480, bitrate: 1200000 },
              { height: 360, bitrate: 700000 },
            ],
            selectedQuality: 0,
          });
          return { started: true, sleepEpoch: fixture.state.sleepEpoch };
        }
        if (cmd === "set_keep_screen_on") {
          fixture.keepScreenOnCalls.push(Boolean(args.enabled));
          return null;
        }
        if (cmd === "set_video_surface") {
          fixture.surfaces.push(args.surface);
          return null;
        }
        if (cmd === "system_insets") return { top: 0, bottom: 0 };
        if (cmd === "native_player") {
          if (args.action === "video_control") {
            const p = args.payload || {};
            if (p.command === "pause") fixture.state.playing = false;
            if (p.command === "play") fixture.state.playing = true;
            if (p.command === "quality") {
              fixture.qualityCalls.push(p.height);
              fixture.state.selectedQuality = p.height;
            }
          }
          return { ...fixture.state };
        }
        return null;
      },
    };
  });

  await page.goto(base);
  await page.locator(".mobile-nav").getByRole("button", { name: "YouTube", exact: true }).click();

  // 1. Verify YouTube TV Home renders real avatar img instead of letter circle
  const avatarImg = page.locator(".yt-card .yt-avatar-btn img").first();
  await expect(avatarImg).toBeVisible();
  console.log("PASS avatar-img");

  // Open live watch view
  await page.getByRole("button", { name: /Xem NAY IRL LÀM ÔNG GIÀ NÔEN/i }).first().click();
  try {
    await expect.poll(() =>
      page.evaluate(() => window.__dmusicMobileTest.keepScreenOnCalls.at(-1)),
      { timeout: 3000 },
    ).toBe(true);
  } catch (e) {
    console.log("DIAG:", await page.evaluate(() => ({
      calls: window.__dmusicMobileTest.keepScreenOnCalls,
      state: window.__dmusicMobileTest.state,
      err: document.querySelector(".yt-player-error")?.textContent,
      stage: Boolean(document.querySelector(".yt-player-stage")),
      url: location.href,
    })));
    throw e;
  }
  console.log("PASS keep-screen-on-playing");

  // 2. Verify subscriber text stays on one single line beside "Đã đăng ký"
  const subTextBox = await page.locator(".yt-watch-channel-info small").boundingBox();
  assert.ok(subTextBox && subTextBox.height <= 24, `subscriber text wrapped: height=${subTextBox?.height}`);
  console.log("PASS subscriber-single-line", subTextBox.height.toFixed(1));

  // 3. Open "Cài đặt phát" -> must render as bottom-sheet portal outside .yt-player-stage and NOT overlap stage
  await page.locator("button[aria-label='Cài đặt trình phát']").click();
  const sheet = page.locator(".yt-player-menu.is-sheet");
  await expect(sheet).toBeVisible();
  assert.equal(await page.locator(".yt-player-stage .yt-player-menu").count(), 0);
  const stageBox = await page.locator(".yt-player-stage").boundingBox();
  const sheetBox = await sheet.boundingBox();
  assert.ok(stageBox && sheetBox && sheetBox.y >= stageBox.y + stageBox.height - 1,
    `sheet overlaps player stage: stageBottom=${stageBox?.y + stageBox?.height}, sheetTop=${sheetBox?.y}`);
  console.log("PASS settings-bottom-sheet-no-overlap");

  // 4. Verify Android resolution/quality picker works and dispatches native quality command
  const qualitySelect = sheet.locator("select[aria-label='Chất lượng video']");
  await expect(qualitySelect).toBeVisible();
  const opts = await qualitySelect.locator("option").allTextContents();
  assert.deepEqual(opts, ["Tự động", "1080p", "720p", "480p", "360p"]);
  await qualitySelect.selectOption("720");
  await expect.poll(() =>
    page.evaluate(() => window.__dmusicMobileTest.qualityCalls.at(-1)),
  ).toBe(720);
  await qualitySelect.selectOption("auto");
  await expect.poll(() =>
    page.evaluate(() => window.__dmusicMobileTest.qualityCalls.at(-1)),
  ).toBe(0);
  console.log("PASS android-quality-selector");

  // Close sheet via backdrop click
  await page.locator(".yt-player-menu-backdrop").click({ position: { x: 10, y: 10 } });
  await expect(sheet).toHaveCount(0);

  // 5. Pause clears keep-screen-on
  await page.locator(".yt-center-btn[aria-label='Tạm dừng']").click();
  await expect.poll(() =>
    page.evaluate(() => window.__dmusicMobileTest.keepScreenOnCalls.at(-1)),
  ).toBe(false);
  console.log("PASS keep-screen-on-paused");

  // Resume sets keep-screen-on true again
  await page.locator(".yt-center-btn[aria-label='Phát']").click();
  await expect.poll(() =>
    page.evaluate(() => window.__dmusicMobileTest.keepScreenOnCalls.at(-1)),
  ).toBe(true);

  // 6. Swipe-down short drag cancels cleanly; full drag minimizes + clears keep-screen-on
  const stage = page.locator(".yt-player-stage");
  const sb = await stage.boundingBox();
  assert.ok(sb);
  const cx = Math.round(sb.x + sb.width * 0.5);
  const cy = Math.round(sb.y + sb.height * 0.45);
  const fireTouch = async (type, y) => {
    await page.evaluate(
      ({ type, x, y }) => {
        const el = document.querySelector(".yt-player-stage");
        const t = new Touch({ identifier: 1, target: el, clientX: x, clientY: y, pageX: x, pageY: y });
        const ev = new TouchEvent(type, {
          cancelable: true,
          bubbles: true,
          touches: type === "touchend" ? [] : [t],
          targetTouches: type === "touchend" ? [] : [t],
          changedTouches: [t],
        });
        el.dispatchEvent(ev);
      },
      { type, x: cx, y },
    );
  };
  // Short drag (30px, waited > 160ms so stale vel) -> cancels and clears transform
  await fireTouch("touchstart", cy);
  await fireTouch("touchmove", cy + 30);
  await page.waitForTimeout(180);
  await fireTouch("touchend", cy + 30);
  await expect(page.locator(".yt-player-portal-host.is-full")).toBeVisible();
  const resetTransform = await stage.evaluate((el) => el.style.transform);
  assert.equal(resetTransform, "");
  console.log("PASS swipe-cancel-reset");

  // Long drag (120px) -> minimizes and clears keep-screen-on
  await fireTouch("touchstart", cy);
  await fireTouch("touchmove", cy + 40);
  await fireTouch("touchmove", cy + 120);
  await fireTouch("touchend", cy + 120);
  await expect(page.locator(".yt-player-portal-host.is-minimized")).toBeVisible();
  await expect.poll(() =>
    page.evaluate(() => window.__dmusicMobileTest.keepScreenOnCalls.at(-1)),
  ).toBe(false);
  console.log("PASS swipe-minimize-and-keep-screen-off");
} finally {
  await browser.close();
}
