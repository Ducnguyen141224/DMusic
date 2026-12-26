// Run against a local DMusic preview; only bundled assets and mock IPC are used.
import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";

const base = process.env.DMUSIC_BASE_URL || "http://127.0.0.1:1420";
const browser = await chromium.launch({
  ...(process.env.DMUSIC_CHROMIUM_PATH
    ? { executablePath: process.env.DMUSIC_CHROMIUM_PATH }
    : { channel: process.env.DMUSIC_BROWSER || "chrome" }),
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  await page.route("**/*", route => new URL(route.request().url()).origin === new URL(base).origin
    ? route.continue() : route.abort());
  await page.addInitScript(() => {
    let connected = true;
    const saved = [{ channelId: "UC-local", name: "Local" }];
    const channel = { id: "UC-search", name: "Kênh thử", avatar: "", handle: "@t", description: "Kênh thử" };
    const video = title => ({
      id: title, title, channelId: "UC-example", channelName: "Local demo", thumbnail: "/dmusic-icon.png",
      duration: 120, viewCount: 10, isLive: false,
    });
    const feed = (title, continuation = null) => ({
      videos: [video(title)], channels: [channel], source: "live", continuation,
    });
    window.calls = [];
    window.isTauri = true;
    localStorage.setItem("dmusic-reduced-effects", "true");
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
      convertFileSrc: p => p,
      transformCallback: () => 1,
      async invoke(cmd, args = {}) {
        window.calls.push([cmd, args]);
        switch (cmd) {
          case "plugin:event|listen": return 1;
          case "get_library": return { tracks: [], favorites: [], playlists: [] };
          case "get_history": return [];
          case "get_app_version": return "0.6.0";
          case "get_preferences": return { reduced: true };
          case "get_home_recommendations": return { greeting: "Fixture", shortcuts: [], discover: [], newReleases: [] };
          case "get_pinned_widgets": return { pinned: [], locked: {}, desktopMode: {} };
          case "get_provider_enabled": return true;
          case "check_app_update": return { available: false };
          case "google_oauth_status": return { configured: true, connected: false };
          case "yt_tv_status": return { connected, account: connected ? {name: "Test TV"} : null };
          case "yt_tv_disconnect": connected = false; return;
          case "list_subscriptions": return [...saved];
          case "yt_tv_sync_channels":
            if (window.deferSync) {
              await new Promise(resolve => { window.finishSync = resolve; });
              window.deferSync = false;
            }
            return [...saved];
          case "subscribe_channel": saved.push(args.subscription); return [...saved];
          case "unsubscribe_channel": {
            const index = saved.findIndex(ch => ch.channelId === args.channelId);
            if (index >= 0) saved.splice(index, 1);
            return [...saved];
          }
          case "yt_tv_subscribe_channel":
            if (window.deferToggleFailure) return new Promise((_resolve, reject) => {
              window.failOldToggle = () => reject(new Error("late failure for previous account"));
            });
            throw new Error("offline");
          case "youtube_home": return feed(connected ? "tv-home" : "fallback-home");
          case "youtube_subscriptions_feed": return feed(connected ? "tv-private-feed" : "fallback-subs", connected ? "NEXT" : null);
          case "youtube_feed_continue": return new Promise(resolve => {
            window.completeOldFeed = () => resolve(feed("STALE-private"));
          });
          case "youtube_search_suggestions": return args.query ? ["Gợi ý kiểm thử"] : [];
          case "youtube_search":
            if (args.query === "failed-B") throw new Error("offline");
            if (args.query === "slow-A") return new Promise(resolve => {
              window.completeOldSearch = () => resolve(feed("STALE-search"));
            });
            return feed("result:" + args.query);
          case "youtube_dearrow_batch": return {};
          default: return null;
        }
      },
    };
  });
  await page.goto(base);
  await page.locator(".main-nav").getByRole("button", {name:"YouTube", exact:true}).click();
  const tvButton = page.getByRole("button", { name: "Tài khoản YouTube", exact: true });
  await tvButton.click();
  await expect(page.getByText("Đăng xuất", { exact: true })).toBeVisible();
  await page.getByText("Đồng bộ kênh đăng ký", { exact: true }).click();
  await expect(page.locator(".toast")).toContainText("Hiện có 1 kênh trên máy");
  console.log("PASS TV-only avatar menu and truthful sync count with no imported channels");
  const tab = name => page.locator(".yt-st-sidebar").getByRole("button", { name });
  await tab(/Kênh đăng ký/).click();
  await expect(page.getByText("tv-private-feed", { exact: true })).toBeVisible();
  const freshSubsLoads = () => page.evaluate(() => window.calls.filter(([cmd,a]) => cmd === "youtube_subscriptions_feed" && a.refresh).length);
  const beforeSync = await freshSubsLoads();
  await tvButton.click();
  await page.getByText("Đồng bộ kênh đăng ký", { exact: true }).click();
  await expect.poll(freshSubsLoads).toBe(beforeSync + 1);
  console.log("PASS manual sync refreshes visible Subscriptions even with unchanged IDs");

  await page.evaluate(() => { window.deferSync = true; });
  await tvButton.click();
  await page.getByText("Đồng bộ kênh đăng ký", { exact: true }).click();
  await expect.poll(() => page.evaluate(() => Boolean(window.finishSync))).toBe(true);
  await tab(/Trang chủ/).click();
  await expect(page.getByText("tv-home", { exact: true })).toBeVisible();
  const beforeLeaving = await freshSubsLoads();
  await page.evaluate(async () => {
    window.finishSync(); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  assert.equal(await freshSubsLoads(), beforeLeaving);
  await expect(page.getByText("tv-home", { exact: true })).toBeVisible();
  console.log("PASS late sync does not reload Subscriptions over another active tab");

  // Multi-tab creation & switching
  await page.getByRole("button", { name: "Mở tab YouTube mới", exact: true }).click();
  await expect(page.locator(".yt-st-tab")).toHaveCount(2);
  await tab(/Lịch sử/).click();
  await expect(page.getByRole("heading", { name: "Lịch sử", exact: true })).toBeVisible();
  await page.locator(".yt-st-tab").first().locator(".yt-st-tab-close").click();
  await expect(page.locator(".yt-st-tab")).toHaveCount(1);
  await tab(/Trang chủ/).click();
  console.log("PASS multi-tab create, History section, and close tab");


  const input = page.getByRole("searchbox", {name:"Tìm video hoặc kênh YouTube"});
  const option = page.getByRole("option", {name:"Gợi ý kiểm thử"});
  const search = async q => { await input.fill(q); await input.press("Enter"); };
  await input.fill("abc");
  await expect(option).toBeVisible();
  // Focus moves through Clear -> Search button -> first suggestion option without closing menu.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(option).toBeFocused();
  // The menu must remain open even if a keyboard user pauses before activating a choice.
  await page.waitForTimeout(250);
  await option.press("Enter");
  await expect(input).toHaveValue("Gợi ý kiểm thử");
  await expect(page.getByText("result:Gợi ý kiểm thử", {exact:true})).toBeVisible();
  await input.fill("pointer");
  await option.click();
  await expect(input).toHaveValue("Gợi ý kiểm thử");
  console.log("PASS keyboard and pointer suggestion selection");

  await search("failed-B");
  await expect(page.locator(".catalog-error")).toBeVisible();
  await expect(page.getByText("result:Gợi ý kiểm thử", {exact:true})).toHaveCount(0);
  await search("slow-A");
  await expect.poll(() => page.evaluate(() => Boolean(window.completeOldSearch))).toBe(true);
  await search("failed-B");
  await expect(page.locator(".catalog-error")).toBeVisible();
  await page.evaluate(() => window.completeOldSearch());
  await expect(page.getByText("STALE-search", {exact:true})).toHaveCount(0);
  console.log("PASS failed search removes prior results and ignores late prior response");

  await search("channel");
  await page.locator(".yt-st-search-header").getByRole("tab", { name: "Kênh", exact: true }).click();
  const result = page.locator(".yt-st-channel-result-row");
  await result.getByRole("button", { name: "Đăng ký", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("trên máy; chưa đồng bộ lên YouTube TV");
  await expect(result.getByRole("button", { name: "Đã đăng ký", exact: true })).toBeVisible();
  await result.getByRole("button", { name: "Đã đăng ký", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("hủy đăng ký Kênh thử trên máy; chưa đồng bộ");
  assert.deepEqual(await page.evaluate(() => window.calls.filter(([cmd]) => cmd === "yt_tv_subscribe_channel").map(([,args]) => args.on)), [true,false]);
  console.log("PASS subscribe/unsubscribe local success distinguished from remote error");

  await page.evaluate(() => { window.deferToggleFailure = true; });
  await result.getByRole("button", { name: "Đăng ký", exact: true }).click();
  await expect.poll(() => page.evaluate(() => Boolean(window.failOldToggle))).toBe(true);
  await tab(/Kênh đăng ký/).click();
  await expect(page.getByText("tv-private-feed", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /Tải thêm video/ }).click();
  await expect.poll(() => page.evaluate(() => Boolean(window.completeOldFeed))).toBe(true);
  await tvButton.click();
  await page.getByText("Đăng xuất", { exact: true }).click();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await expect(page.getByText("fallback-subs", { exact: true })).toBeVisible();
  await page.evaluate(() => window.completeOldFeed());
  await expect(page.getByText("tv-private-feed", { exact: true })).toHaveCount(0);
  await expect(page.getByText("STALE-private", { exact: true })).toHaveCount(0);
  await expect(page.locator(".toast")).toContainText("Đã đăng xuất YouTube TV");
  await page.evaluate(async () => {
    window.failOldToggle();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await expect(page.locator(".toast")).toContainText("Đã đăng xuất YouTube TV");
  console.log("PASS a delayed failure from the previous account does not overwrite the disconnect notice");
  const afterDisconnect = await page.evaluate(() => window.calls.slice(window.calls.findIndex(([c])=>c==="yt_tv_disconnect")));
  assert.ok(afterDisconnect.some(([c,a])=>c==="youtube_subscriptions_feed" && a.refresh));
  assert.ok(!afterDisconnect.some(([c])=>c==="youtube_home"));
  console.log("PASS TV-only disconnect clears account feed, refreshes visible tab, rejects late continuation");
} finally {
  await browser.close();
}
