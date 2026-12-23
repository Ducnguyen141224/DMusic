import { chromium, expect } from "@playwright/test";

const base = process.env.DMUSIC_BASE_URL || "http://127.0.0.1:1420";
const browser = await chromium.launch({
  ...(process.env.DMUSIC_CHROMIUM_PATH
    ? { executablePath: process.env.DMUSIC_CHROMIUM_PATH }
    : { channel: process.env.DMUSIC_BROWSER || "chrome" }),
  headless: true,
});
try {
  for (const refreshSucceeds of [false, true]) {
    const page = await browser.newPage();
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === new URL(base).origin
        ? route.continue()
        : route.abort()
    );
    await page.addInitScript(() => {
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
    });

    await page.goto(base);
    await page.locator(".main-nav").getByRole("button", { name: "YouTube", exact: true }).click();
    await page.getByRole("button", { name: "Xem Tiêu đề từ danh sách", exact: true }).first().click();
    const title = page.locator(".yt-watch-title");
    await expect(title).toHaveText("Tiêu đề từ danh sách");
    await expect.poll(() => page.evaluate(() => window.watchRequestsTest.flags())).toEqual([false]);

    // Pull-to-refresh is available while the Watch view is minimized.
    await page.locator(".yt-watch-topbar").getByRole("button", { name: "Quay lại", exact: true }).click();
    const mini = page.locator(".yt-player-portal-host.is-minimized");
    await expect(mini).toBeVisible();
    await expect.poll(() => page.evaluate(() => {
      const indicator = document.querySelector(".ptr-indicator");
      if (indicator.dataset.ptrState !== "idle") return true;
      const main = document.querySelector("#main-content");
      main.scrollTop = 0;
      for (let i = 0; i < 6; ++i) {
        main.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true, cancelable: true }));
      }
      return false;
    })).toBe(true);
    await expect.poll(() => page.evaluate(() => window.watchRequestsTest.flags())).toEqual([false, true]);

    await page.evaluate((ok) => window.watchRequestsTest.complete(true, ok ? "Kết quả làm mới" : null), refreshSucceeds);
    await expect(page.locator(".ptr-indicator")).toHaveAttribute("data-ptr-state", "idle");
    await mini.evaluate((el) => el.click());
    await expect(title).toHaveText(refreshSucceeds ? "Kết quả làm mới" : "Tiêu đề từ danh sách");
    await page.evaluate(() => window.watchRequestsTest.complete(false, "Chi tiết từ lần đầu"));
    await expect(title).toHaveText(refreshSucceeds ? "Kết quả làm mới" : "Chi tiết từ lần đầu");
    await page.close();
  }
  console.log("PASS Watch initial response survives failed refresh and cannot override successful refresh");
} finally {
  await browser.close();
}
