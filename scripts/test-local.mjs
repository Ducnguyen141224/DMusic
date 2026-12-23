import { chromium, expect } from "@playwright/test";
import { localAudioFixture } from "./audio-fixture.mjs";
const base = process.env.DMUSIC_BASE_URL || "http://127.0.0.1:1420";

const cdp = process.env.DMUSIC_CDP_URL;
const browser = cdp
  ? await chromium.connectOverCDP(cdp)
  : await chromium.launch({ channel: process.env.DMUSIC_BROWSER || "chrome" });
const page = cdp
  ? browser
      .contexts()[0]
      .pages()
      .find((p) => {
        try { return new URL(p.url()).host === new URL(base).host; } catch { return false; }
      })
  : await browser.newPage();
if (!page) throw new Error("Không tìm thấy WebView DMusic.");
const track = "DMusic local test";
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const button = (name) => page.getByRole("button", { name, exact: true });
const audio = page.locator("audio");
const state = () =>
  audio.evaluate((element) => ({
    currentTime: element.currentTime,
    duration: element.duration,
    paused: element.paused,
    volume: element.volume,
    source: element.currentSrc,
    error: element.error?.message,
  }));

try {
  if (!cdp) {
    // This pass exercises local features even when all external assets are offline.
    await page.route("**/*", (route) =>
      route.request().url().startsWith(base + "/")
        ? route.continue()
        : route.abort(),
    );
    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page
      .locator('input[type=file][accept^="audio/"]')
      .setInputFiles(localAudioFixture());
  } else {
    await page
      .locator(".main-nav")
      .getByRole("button", { name: "Nhạc trên thiết bị", exact: true })
      .click();
  }
  await expect(
    page.getByRole("heading", { name: "Nhạc trên thiết bị", exact: true }),
  ).toBeVisible({ timeout: 15_000 });
  const row = page.locator("main .track-row").filter({ hasText: track });
  await expect(row).toHaveCount(1);
  await row.locator(".track-title").click();
  await expect.poll(async () => (await state()).duration).toBe(24);
  await expect
    .poll(async () => {
      const result = await state();
      return !result.paused && result.currentTime > 0;
    })
    .toBe(true);
  console.log("LOCAL_PLAYBACK", JSON.stringify(await state()));
  await expect
    .poll(async () => (await state()).currentTime, { timeout: 12_000 })
    .toBeGreaterThan(5.6);
  await page
    .locator(".transport")
    .getByRole("button", { name: "Tạm dừng", exact: true })
    .click();
  await expect.poll(async () => (await state()).paused).toBe(true);
  const seek = page.getByRole("slider", { name: "Vị trí phát" });
  await seek.press("Home");
  await expect.poll(async () => (await state()).currentTime).toBe(0);
  await seek.press("End");
  await expect.poll(async () => (await state()).currentTime).toBe(24);
  await page.getByRole("slider", { name: "Âm lượng" }).fill("0.32");
  await expect.poll(async () => (await state()).volume).toBe(0.32);
  console.log("LOCAL_PAUSE_SEEK_VOLUME", JSON.stringify(await state()));

  if (cdp) {
    await row
      .getByRole("button", { name: `Yêu thích ${track}`, exact: true })
      .click();
    await expect(
      row.getByRole("button", { name: `Bỏ yêu thích ${track}`, exact: true }),
    ).toBeVisible();
    await page
      .locator(".sidebar-header")
      .getByRole("button", { name: "Tạo playlist", exact: true })
      .click();
    await page
      .getByRole("textbox", { name: "Tên playlist" })
      .fill("Kiểm thử local");
    await button("Lưu playlist").click();
    await expect(
      page.getByRole("heading", { name: "Kiểm thử local", exact: true }),
    ).toBeVisible();
    await page
      .locator(".main-nav")
      .getByRole("button", { name: "Nhạc trên thiết bị", exact: true })
      .click();
    await row
      .getByRole("button", { name: `Tùy chọn ${track}`, exact: true })
      .click();
    await button("Thêm vào Kiểm thử local").click();
    await page
      .locator(".sidebar-playlists")
      .getByRole("button", { name: /Kiểm thử local/ })
      .click();
    await expect(row).toHaveCount(1);
    await button("Đổi tên").click();
    await page
      .getByRole("textbox", { name: "Tên playlist mới" })
      .fill("DMusic local đã kiểm thử");
    await button("Lưu tên").click();
    await expect(
      page.getByRole("heading", {
        name: "DMusic local đã kiểm thử",
        exact: true,
      }),
    ).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await page
      .locator(".sidebar-playlists")
      .getByRole("button", { name: /DMusic local đã kiểm thử/ })
      .click();
    await expect(row).toHaveCount(1);
    await expect(
      row.getByRole("button", { name: `Bỏ yêu thích ${track}`, exact: true }),
    ).toBeVisible();
    await row.locator(".track-title").click();
    await expect
      .poll(async () => {
        const result = await state();
        return !result.paused && result.currentTime > 0;
      })
      .toBe(true);
    await page
      .locator(".transport")
      .getByRole("button", { name: "Tạm dừng", exact: true })
      .click();
    await page.screenshot({ path: "test-results/native-local-playlist.png" });
    console.log(
      "LOCAL_SQLITE_UI",
      "favorite, playlist creation, add, rename, reload and reopened local WAV verified",
    );
  }
  if (errors.length) throw new Error(errors.join("\n"));
} finally {
  await browser.close();
}
