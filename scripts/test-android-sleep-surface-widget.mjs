// Run against the Vite production preview with a local, mock-only Android bridge.
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

const base = process.env.DMUSIC_BASE_URL || "http://127.0.0.1:1420";
const browser = await chromium.launch(process.env.DMUSIC_CHROMIUM_PATH
  ? { executablePath: process.env.DMUSIC_CHROMIUM_PATH }
  : { channel: process.env.DMUSIC_BROWSER || "chrome" });
let failures = 0;
try {
  for (const scenario of ["queue", "state-read-race", "clock-rollback", "expiry", "cancel", "widget"]) {
    const page = await browser.newPage({ viewport: { width: 412, height: 855 }, isMobile: true,
      hasTouch: true, userAgent: "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/133.0 Mobile Safari/537.36" });
    await page.route("**/*", route => new URL(route.request().url()).origin === new URL(base).origin ? route.continue() : route.abort());
    await page.addInitScript((test) => {
      window.isTauri = true;
      localStorage.setItem("dmusic-reduced-effects", "true");
      const clip = { id: "testVideo01", title: "Clip kiểm thử", channelId: "UC0000000000000000000000",
        channelName: "Kênh thử", thumbnail: "/dmusic-icon.png", duration: 120, viewCount: 1, isLive: false };
      const fixture = window.testBridge = { state: { id: "", title: "", artist: "", source: "music", playing: false,
        position: 0, duration: 0, sleepEpoch: 10, sleepRemaining: 3, error: "" }, starts: [], surfaces: [], release: null,
        holdStateRead: false, stateWaiters: [], observed: false };
      if (test === "clock-rollback") Date.now = () => fixture.wall ?? 10000;
      let cb = 0;
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
        transformCallback: () => ++cb,
        async invoke(cmd, args = {}) {
          if (cmd === "plugin:event|listen") return ++cb;
          if (cmd === "get_library") return { tracks: [], favorites: [], playlists: [] };
          if (cmd === "get_app_version") return "0.6.0";
          if (cmd === "get_provider_enabled") return true;
          if (cmd === "get_preferences") return { reduced: true };
          if (cmd === "get_pinned_widgets") return { pinned: [], locked: {}, desktopMode: {} };
          if (cmd === "get_home_recommendations") return { shortcuts: [], discover: [], newReleases: [], greeting: "" };
          if (["get_history","list_subscriptions","youtube_sponsor_segments"].includes(cmd)) return [];
          if (cmd === "google_oauth_status" || cmd === "yt_tv_status") return { connected: false };
          if (cmd === "youtube_home") return { videos: [clip], channels: [], source: "live" };
          if (cmd === "youtube_watch") return { ...clip, chapters: [], recommended: [], source: "live" };
          if (cmd === "native_player") {
            if (args.action === "state" && fixture.holdStateRead) {
              await new Promise(resolve => fixture.stateWaiters.push(resolve));
            }
            fixture.observed = true;
            return { ...fixture.state };
          }
          if (cmd === "request_video_playback") {
            if (["expiry","cancel"].includes(test) && fixture.release == null) {
              await new Promise(resolve => { fixture.release = resolve; });
            }
            return { kind: "direct", url: "http://127.0.0.1:51234/local-fixture", subtitles: [] };
          }
          if (cmd === "start_native_video") {
            // Earlier clients sent no epoch. New clients carry the epoch sampled before lookup.
            const accepted = args.sleepEpoch === fixture.state.sleepEpoch;
            fixture.starts.push({ epoch: args.sleepEpoch, accepted });
            if (accepted) Object.assign(fixture.state, { ...args.track, source: "youtube-video", playing: true });
            return { started: accepted, sleepEpoch: fixture.state.sleepEpoch };
          }
          if (cmd === "set_video_surface") { fixture.surfaces.push(args.surface); return null; }
          if (cmd === "system_insets") return { top: 0, bottom: 0 };
          return null;
        },
      };
    }, scenario);
    try {
      await page.goto(base);
      if (scenario === "queue") {
        await page.getByRole("button", { name: "Mở hàng đợi trên điện thoại" }).click();
        await expect(page.locator(".queue-drawer")).toBeVisible();
        await page.getByRole("button", { name: "Đóng bảng đang phát" }).click();
        await expect(page.locator(".queue-drawer")).toHaveCount(0);
      }
      const nav = page.locator(".mobile-nav");
      await nav.getByRole("button", { name: "YouTube", exact: true }).click();
      await expect.poll(() => page.evaluate(() => window.testBridge.observed)).toBe(true);
      const heldRead = scenario === "state-read-race" || scenario === "clock-rollback";
      if (heldRead) await page.evaluate(() => { window.testBridge.holdStateRead = true; });
      await page.getByRole("button", { name: "Xem Clip kiểm thử", exact: true }).first().click();
      if (heldRead || scenario === "expiry" || scenario === "cancel") {
        if (heldRead) {
          await expect.poll(() => page.evaluate(() => window.testBridge.stateWaiters.length)).toBeGreaterThan(0);
        } else {
          await expect.poll(() => page.evaluate(() => typeof window.testBridge.release)).toBe("function");
        }
        await page.evaluate((test) => {
          const f = window.testBridge;
          f.state.sleepRemaining = 0;
          if (test === "clock-rollback") f.wall = 9820;
          if (test !== "cancel") f.state.sleepEpoch++;
          if (test === "clock-rollback") f.wall = 10150;
          f.holdStateRead = false;
          for (const resume of f.stateWaiters) resume();
          f.release?.();
        }, scenario);
        await expect.poll(() => page.evaluate(() => window.testBridge.starts.length)).toBe(1);
        const first = await page.evaluate(() => window.testBridge.starts[0]);
        assert.equal(first.accepted, scenario === "cancel", "only a real expiration cancels an old launch");
        if (heldRead) assert.equal(first.epoch, 10, "a late reply cannot upgrade the captured click");
        if (scenario !== "cancel") {
          assert.equal(await page.evaluate(() => window.testBridge.state.playing), false);
          await page.locator(".yt-player-portal-host button[aria-label='Quay lại']").click();
          await page.getByRole("button", { name: "Phát video thu nhỏ" }).click();
          await expect.poll(() => page.evaluate(() => window.testBridge.state.playing)).toBe(true);
          assert.equal(await page.evaluate(() => window.testBridge.starts.at(-1).epoch), 11);
        }
      } else {
        await expect.poll(() => page.evaluate(() => window.testBridge.state.playing)).toBe(true);
        if (scenario === "queue") {
          await expect.poll(() => page.evaluate(() => window.testBridge.surfaces.at(-1)?.visible)).toBe(true);
        } else {
          await page.locator(".yt-player-portal-host button[aria-label='Quay lại']").click();
          await nav.getByRole("button", { name: "Widget", exact: true }).click();
          await expect(page.getByRole("button", { name: "Không có lời cho video YouTube" })).toBeDisabled();
          await expect(page.getByRole("button", { name: "Mở Lời bài hát", exact: true })).toHaveCount(0);
        }
      }
      console.log("PASS", scenario);
    } catch (err) { failures++; console.error("FAIL", scenario, err.message); }
    finally { await page.close(); }
  }
} finally { await browser.close(); }
assert.equal(failures, 0);
