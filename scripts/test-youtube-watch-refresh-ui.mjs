import { chromium, expect } from "@playwright/test";

const base = process.env.DMUSIC_BASE_URL || "http://127.0.0.1:1420";
const browser = await chromium.launch({
  ...(process.env.DMUSIC_CHROMIUM_PATH
    ? { executablePath: process.env.DMUSIC_CHROMIUM_PATH }
    : { channel: process.env.DMUSIC_BROWSER || "chrome" }),
  headless: true,
});
async function openWatch(android = false) {
    const page = await browser.newPage(android ? {
      userAgent: "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36",
      viewport: { width: 360, height: 804 }, isMobile: true, hasTouch: true,
    } : {});
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === new URL(base).origin
        ? route.continue()
        : route.abort()
    );
    await page.addInitScript((isAndroid) => {
      window.isTauri = true;
      const video = {
        id: "abcWatch001", title: "Tiêu đề từ danh sách",
        channelId: "UC0000000000000000000000", channelName: "Kênh kiểm thử",
        channelAvatar: "/dmusic-icon.png", thumbnail: "/dmusic-icon.png", duration: 120,
        channelVerified: false, viewCount: 3, publishedAt: 1, publishedText: "Vừa xong", isLive: false,
      };
      const pending = [];
      window.watchRequestsTest = {
        flags: () => pending.map((item) => item.refresh),
        complete(refresh, title) {
          const item = pending.find((item) => item.refresh === refresh);
          if (title === null) item.reject("provider_unavailable");
          else item.resolve({ ...video, title, description: "", chapters: [], recommended: [], source: "live" });
        },
      };
      localStorage.setItem("dmusic-reduced-effects", "true");
      let cb = 0;
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
        transformCallback: () => ++cb,
        async invoke(command, args = {}) {
          if (isAndroid) {
            if (command === "set_video_surface") {
              window.lastSurface = args.surface;
              return;
            }
            if (command === "native_player") return {
              id: "yt:" + video.id, source: "youtube-video", playing: true,
              duration: 120, position: 3, volume: 1,
            };
            if (command === "request_video_playback") return new Promise(() => {});
            if (command === "youtube_search_suggestions") {
              return Array.from({ length: 14 }, (_, i) => "clearance " + i);
            }
          }
          if (command === "youtube_watch") {
            return new Promise((resolve, reject) => pending.push({ refresh: args.refresh, resolve, reject }));
          }
          if (command === "plugin:event|listen") return ++cb;
          if (command === "get_library") return { tracks: [], favorites: [], playlists: [] };
          if (command === "get_app_version") return "0.6.0";
          if (command === "get_preferences") return { reduced: true, volume: 1 };
          if (command === "get_home_recommendations") return { greeting: "Kiểm thử", subtitle: "", shortcuts: [], discover: [], newReleases: [] };
          if (command === "get_pinned_widgets") return { pinned: [], locked: {}, desktopMode: {} };
          if (command === "get_provider_enabled") return true;
          if (command === "check_app_update") return { available: false };
          if (command === "google_oauth_status") return { configured: false, connected: false, platform: "desktop" };
          if (command === "request_video_playback") throw "media_unavailable";
          if (command === "get_history" || command === "list_subscriptions") return [];
          if (command === "youtube_sponsor_segments") return [];
          if (command === "youtube_dearrow_batch") return {};
          if (command === "youtube_ryd_votes") return null;
          if (command === "youtube_comments") return { comments: [], continuation: null };
          if (command === "youtube_search_suggestions") return [];
          if (command.startsWith("youtube_")) return { videos: [video], channels: [], source: "live" };
          return null;
        },
      };
    }, android);

    await page.goto(base);
    await page.locator(android ? ".mobile-nav" : ".main-nav").getByRole("button", { name: "YouTube", exact: true }).click();
    await page.getByRole("button", { name: "Xem Tiêu đề từ danh sách", exact: true }).first().click();
    return page;
}

try {
  for (const refreshSucceeds of [false, true]) {
    const page = await openWatch();
    const title = page.locator(".yt-watch-title");
    await expect(title).toHaveText("Tiêu đề từ danh sách");
    await expect.poll(() => page.evaluate(() => window.watchRequestsTest.flags())).toEqual([false]);

    // Desktop must NOT render PullToRefresh; reload uses the header button.
    await expect(page.locator(".ptr-indicator")).toHaveCount(0);
    await page.getByRole("button", { name: "Tải lại", exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.watchRequestsTest.flags())).toEqual([false, true]);

    await page.evaluate((ok) => window.watchRequestsTest.complete(true, ok ? "Kết quả làm mới" : null), refreshSucceeds);
    await expect(title).toHaveText(refreshSucceeds ? "Kết quả làm mới" : "Tiêu đề từ danh sách");
    await page.evaluate(() => window.watchRequestsTest.complete(false, "Chi tiết từ lần đầu"));
    await expect(title).toHaveText(refreshSucceeds ? "Kết quả làm mới" : "Chi tiết từ lần đầu");
    await page.close();
  }
  console.log("PASS Watch initial response survives failed refresh and cannot override successful refresh");

  // Simulate the Android WebView and its IPC. Actual IME stacking requires an emulator.
  const page = await openWatch(true);
  const input = page.locator(".yt-st-search-box input");
  const menu = page.getByRole("listbox", { name: "Gợi ý tìm kiếm" });
  const surface = () => page.evaluate(() => window.lastSurface);
  await expect(page.locator("html")).toHaveClass(/yt-native-hole/);
  await input.fill("Cleara");
  await expect(menu).toBeVisible();
  await page.setViewportSize({ width: 360, height: 490 });
  await expect.poll(() => menu.evaluate(el =>
    el.scrollHeight > el.clientHeight && el.getBoundingClientRect().bottom <= visualViewport.height
  )).toBe(true);
  await expect.poll(surface).toMatchObject({ visible: true, id: "yt:abcWatch001" });
  await menu.getByRole("option").first().tap({ trial: true });
  await input.blur();
  await expect(menu).toBeHidden();
  await page.setViewportSize({ width: 360, height: 804 });
  await page.locator('.yt-player-stage button[aria-label="Quay lại"]').first().evaluate(b => b.click());
  await expect.poll(surface).toMatchObject({ visible: true, miniMode: true });
  await input.fill("Clear");
  await expect(menu).toBeVisible();
  await expect.poll(surface).toMatchObject({ visible: false });
  await menu.getByRole("option").last().tap();
  await expect(input).toHaveValue("clearance 13");
  await expect(menu).toBeHidden();
  await expect.poll(surface).toMatchObject({ visible: true, miniMode: true });
  await page.close();
  console.log("PASS Android suggestions stay tappable over video and restore the mini player after selection");
} finally {
  await browser.close();
}
