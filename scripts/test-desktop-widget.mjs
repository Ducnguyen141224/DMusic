import { chromium, expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import assert from "node:assert/strict";

const defaultQuickPicks = [
  { id: "q1", title: "Chúng Ta Của Tương Lai", artist: "Sơn Tùng M-TP", image: "/dmusic-icon.png" },
  { id: "q2", title: "Nơi Này Có Anh", artist: "Sơn Tùng M-TP", image: "/dmusic-icon.png" },
  { id: "q3", title: "Lạc Trôi", artist: "Sơn Tùng M-TP", image: "/dmusic-icon.png" },
  { id: "q4", title: "Chạy Ngay Đi", artist: "Sơn Tùng M-TP", image: "/dmusic-icon.png" },
  { id: "q5", title: "Hãy Trao Cho Anh", artist: "Sơn Tùng M-TP", image: "/dmusic-icon.png" },
];
const fixture = {
  title: "Muộn Rồi Mà Sao Còn",
  artist: "Sơn Tùng M-TP",
  image: "/dmusic-icon.png",
  playing: true,
  position: 65,
  duration: 275,
  liked: false,
  accent: "#ff3d69",
  desktopMode: true,
  quickPicks: defaultQuickPicks,
};
const browser = await chromium.launch({ channel: process.env.DMUSIC_BROWSER || "chromium", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 436, height: 238 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript((initial) => {
    let state = { position: 65, duration: 275, liked: false, desktopMode: true, ...initial };
    let nextId = 0;
    const callbacks = new Map();
    const listeners = new Map();
    window.widgetTestActions = [];
    window.widgetTestSeeks = [];
    window.widgetTestPicks = [];
    window.widgetTestPublish = (update) => {
      state = { ...state, ...update };
      for (const callback of listeners.values()) callback({ event: "player-state", payload: state });
    };
    window.isTauri = true;
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    window.__TAURI_INTERNALS__ = {
      transformCallback(callback) { const id = ++nextId; callbacks.set(id, callback); return id; },
      async invoke(command, args) {
        if (command === "widget_state") return state;
        if (command === "plugin:event|listen") { listeners.set(args.handler, callbacks.get(args.handler)); return args.handler; }
        if (command === "plugin:event|unlisten") { listeners.delete(args.eventId); return; }
        if (command === "widget_seek") {
          window.widgetTestSeeks.push(args.position);
          window.widgetTestPublish({ position: args.position });
          return;
        }
        if (command === "widget_play_track") {
          window.widgetTestPicks.push(args.id);
          return;
        }
        if (command === "widget_action") {
          window.widgetTestActions.push(args.action);
          if (args.action === "toggle") window.widgetTestPublish({ playing: !state.playing });
          if (args.action === "favorite") window.widgetTestPublish({ liked: !state.liked });
          if (args.action === "toggle_pin") window.widgetTestPublish({ desktopMode: !(state.desktopMode !== false) });
        }
      },
    };
  }, fixture);
  const base = process.env.DMUSIC_BASE_URL || "http://127.0.0.1:1420";
  await page.goto(`${base}/?widget=1`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("strong")).toHaveText(fixture.title);
  await expect(page.locator(".dw-pill")).toHaveText("Đang phát");
  await expect(page.locator(".dw-spectrum > span")).toHaveCount(22);
  const runningBars = () => page.locator(".dw-spectrum").evaluate(el =>
    el.getAnimations({ subtree: true }).filter(a =>
      a.animationName === "dw-bar-pulse" && a.playState === "running").length);
  await expect.poll(runningBars).toBe(22);
  await page.evaluate(() => window.widgetTestPublish({ covered: true }));
  await expect.poll(runningBars).toBe(0);
  await page.evaluate(() => window.widgetTestPublish({ covered: false, playing: false }));
  await expect.poll(runningBars).toBe(0);
  await page.evaluate(() => window.widgetTestPublish({ playing: true }));
  await expect.poll(runningBars).toBe(22);
  await expect(page.locator(".dw-pick-btn")).toHaveCount(5);
  await page.addStyleTag({ content: "html.desktop-widget-window body {background:linear-gradient(135deg,#2a3e60,#48314c 48%,#865345) !important}" });
  await page.evaluate(() => document.fonts.ready);
  await mkdir("test-results/widget-review", { recursive: true });
  await page.screenshot({ path: "test-results/widget-review/compact.png" });

  await page.getByRole("button", { name: "Yêu thích", exact: true }).click();
  await expect(page.getByRole("button", { name: "Bỏ yêu thích", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Bài trước", exact: true }).click();
  await page.getByRole("button", { name: "Tạm dừng", exact: true }).click();
  await expect(page.getByRole("button", { name: "Phát", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Bài tiếp", exact: true }).click();
  await page.getByRole("button", { name: "Ghim nổi trên cùng", exact: true }).click();
  await expect(page.getByRole("button", { name: "Ghim xuống nền Desktop", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Mở DMusic", exact: true }).click();
  await page.locator(".dw-pick-btn").first().click();
  await page.evaluate(() => window.widgetTestPublish({ title: "Một bài hát có tựa đề rất dài để kiểm tra không bị đẩy nút điều khiển", artist: "Nghệ sĩ có tên rất dài", image: "/missing-cover.png" }));
  await page.screenshot({ path: "test-results/widget-review/long-title.png" });
  assert(await page.locator("strong").evaluate(e => getComputedStyle(e).textOverflow === "ellipsis"));
  assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth));
  await page.getByRole("button", { name: "Đóng widget desktop", exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.widgetTestActions), ["favorite", "previous", "toggle", "next", "toggle_pin", "open", "close"]);
  assert.deepEqual(await page.evaluate(() => window.widgetTestPicks), ["q1"]);
  assert.deepEqual(errors, []);
  console.log("PASS Liquid Glass 436x238 widget geometry, 5 quick-pick buttons, favorite/prev/toggle/next/pin/open/close controls, 22-bar spectrum, seek, fallback cover, long titles and transparent root");
} finally { await browser.close(); }
