import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";

// Exercise the same cancelable event sent by Android's OnBackPressedCallback.
// This validates the frontend bridge without packaging or installing a new APK.
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem("dmusic-reduced-effects", "true");
    localStorage.setItem("dmusic-playlists", JSON.stringify([{ id: "back-test", name: "Back Test", ids: ["demo-1"] }]));
  });
  await page.goto(process.env.DMUSIC_BASE_URL || "http://127.0.0.1:1420");
  const nav = page.locator(".mobile-nav");
  const back = async () => {
    assert.equal(await page.evaluate(() => window.dispatchEvent(new CustomEvent("dmusic-back", { cancelable: true }))), false);
  };
  const home = () => expect(page.locator(".home-hero-hub")).toBeVisible();
  await home();
  await nav.getByRole("button", { name: "Widget", exact: true }).click();
  await expect(page.locator(".widget-studio")).toBeVisible();
  await page.getByRole("button", { name: "Mở cài đặt", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Cài đặt", exact: true })).toBeVisible();
  await back();
  await expect(page.locator(".widget-studio")).toBeVisible();
  await back();
  await home();
  console.log("PASS page history: Home → Widget → Settings → Widget → Home");

  await nav.getByRole("button", { name: "Thư viện", exact: true }).click();
  await page.locator(".main-content").getByRole("button", { name: "Tạo playlist", exact: true }).click();
  await expect(page.locator(".main-content").getByRole("textbox", { name: "Tên playlist", exact: true })).toBeVisible();
  await back();
  await expect(page.locator(".main-content").getByRole("textbox", { name: "Tên playlist", exact: true })).toHaveCount(0);
  await expect(page.locator(".library-grid")).toBeVisible();
  await page.locator(".library-grid").getByRole("button", { name: /Back Test/ }).click();
  await expect(page.getByRole("heading", { name: "Back Test", exact: true })).toBeVisible();
  await back();
  await expect(page.locator(".library-grid")).toBeVisible();
  await back();
  await home();
  console.log("PASS playlist form closes before library; playlist detail restores library");

  await page.getByRole("button", { name: "Mở màn hình bài hát", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Bài hát đang chọn" })).toBeVisible();
  await back();
  await expect(page.getByRole("dialog", { name: "Bài hát đang chọn" })).toHaveCount(0);
  await home();
  const search = page.getByRole("textbox", { name: "Tìm bài hát, nghệ sĩ" });
  await search.fill("Back");
  await expect(page.getByRole("heading", { name: "Kết quả tìm kiếm", exact: true })).toBeVisible();
  await search.fill("Back test query");
  await back();
  await home();
  await expect(search).toHaveValue("");
  console.log("PASS music overlay and search return in one Back, not one per character");

  // Restoring a collection must retain its detail view, not only its Home tab.
  await page.locator(".widget-deck-section").getByRole("button", { name: "Đêm phố", exact: true }).click();
  const collectionTitle = await page.locator(".collection-hero h1").textContent();
  await page.getByRole("button", { name: "Mở cài đặt", exact: true }).click();
  await back();
  await expect(page.locator(".collection-hero h1")).toHaveText(collectionTitle);
  // The visible Back button must pop history too, avoiding a reopen loop.
  await page.locator(".main-content > .back-link").click();
  await home();
  await nav.getByRole("button", { name: "Khám phá", exact: true }).click();
  await expect(page.locator(".discover-page")).toBeVisible();
  await back();
  await home();
  await page.getByRole("button", { name: "Mở hàng đợi trên điện thoại", exact: true }).click();
  await expect(page.locator(".queue-drawer")).toBeVisible();
  await back();
  await expect(page.locator(".queue-drawer")).toHaveCount(0);
  await home();
  console.log("PASS collection restored after Settings; mobile queue closes without leaving Home");

  await nav.getByRole("button", { name: "YouTube", exact: true }).click();
  await page.locator(".yt-thumb-btn").first().click();
  await expect(page.locator(".yt-st-watch-layout")).toBeVisible();
  const firstTitle = await page.locator(".yt-st-watch-layout h1").textContent();
  await page.locator(".yt-st-next-main").first().click();
  await expect(page.locator(".yt-st-watch-layout h1")).not.toHaveText(firstTitle);
  await back();
  await expect(page.locator(".yt-st-watch-layout")).toHaveCount(0);
  await expect(page.locator(".yt-player-portal-host")).toHaveClass(/is-minimized/);
  await page.locator("footer.player .player-art").click();
  await page.getByRole("button", { name: "Video trước", exact: true }).click({ force: true });
  await expect(page.locator(".yt-st-watch-layout h1")).toHaveText(firstTitle);
  await page.getByRole("button", { name: "Toàn màn hình", exact: true }).click({ force: true });
  await expect(page.locator("html")).toHaveClass(/yt-is-fullscreen/);
  await page.getByRole("button", { name: "Cài đặt trình phát", exact: true }).click({ force: true });
  await expect(page.getByRole("combobox", { name: "Tốc độ phát" })).toBeVisible();
  await back();
  await expect(page.getByRole("combobox", { name: "Tốc độ phát" })).toHaveCount(0);
  await expect(page.locator("html")).toHaveClass(/yt-is-fullscreen/);
  await back();
  await expect(page.locator("html")).not.toHaveClass(/yt-is-fullscreen/);
  await expect(page.locator(".yt-st-watch-layout")).toBeVisible();
  await back();
  await expect(page.locator(".yt-st-watch-layout")).toHaveCount(0);
  await page.getByRole("button", { name: /^Mở kênh / }).first().click();
  await expect(page.locator(".yt-st-channel-page")).toBeVisible();
  await back();
  await expect(page.locator(".yt-st-channel-page")).toHaveCount(0);
  await expect(page.locator(".yt-thumb-btn").first()).toBeVisible();
  await back();
  await home();
  console.log("PASS video history, settings, fullscreen, channel, feed and previous page");

  await back();
  await back();
  await home();
  assert.equal(new URL(page.url()).pathname, "/");
  assert.deepEqual(errors, []);
  await page.screenshot({ path: "test-results/back-navigation-mobile.png" });
  console.log("PASS repeated root Back is consumed; no page reload or uncaught errors");

  // Native Back must dismiss the UI SDK's top-layer menu before the page below.
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.locator(".topbar-menu-trigger").click();
  await expect(page.locator("[data-glass-popup][data-open]")).toBeVisible();
  await back();
  await expect(page.locator("[data-glass-popup][data-open]")).toHaveCount(0);
  await home();
  await page.getByRole("button", { name: "Mở bộ EQ và hẹn giờ", exact: true }).click();
  await expect(page.locator(".eq-popover-content[data-open]")).toBeVisible();
  await back();
  await expect(page.locator(".eq-popover-content[data-open]")).toHaveCount(0);
  await home();
  console.log("PASS UI SDK menu and EQ popover dismiss before page history");
} finally {
  await browser.close();
}
