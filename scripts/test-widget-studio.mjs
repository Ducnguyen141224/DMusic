import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import {mkdir} from "node:fs/promises";

// Exercise real local playback and Web Audio through the dev UI; no release build.
const browser = await chromium.launch({ headless: true, ...(process.env.DMUSIC_CHROMIUM_PATH
  ? { executablePath: process.env.DMUSIC_CHROMIUM_PATH } : { channel: process.env.DMUSIC_BROWSER || "chrome" }) });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem("dmusic-reduced-effects", "true");
    window.__widgetEqNodes = [];
    const original = AudioContext.prototype.createBiquadFilter;
    AudioContext.prototype.createBiquadFilter = function () {
      const node = original.call(this);
      window.__widgetEqNodes.push(node);
      return node;
    };
  });
  await page.goto(process.env.DMUSIC_BASE_URL || "http://127.0.0.1:1420");
  const settings = page.getByRole("button", { name: "Mở cài đặt", exact: true });
  await expect(settings.locator("svg.lucide-settings")).toHaveCount(1);
  await expect(settings).toHaveText("");
  await settings.click();
  await expect(page.getByRole("heading", { name: "Cài đặt", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "DMusic — Trang chủ" }).click();
  await expect(page.locator(".hero-stat-pill").last().locator("svg.lucide-layout-grid")).toHaveCount(1);
  await expect(page.locator(".widget-deck-section .section-link-btn svg.lucide-layout-grid")).toHaveCount(1);

  const samples = 8000 * 60;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write("RIFF"); wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write("data", 36); wav.writeUInt32LE(samples * 2, 40);
  await page.locator('input[type=file][accept^="audio/"]').setInputFiles(
    ["Studio A", "Studio B", "Studio C", "Studio D"].map(name => ({ name: `${name}.wav`, mimeType: "audio/wav", buffer: wav })),
  );
  await expect.poll(() => page.locator("audio").evaluate(a => !a.paused && a.currentTime > 0)).toBe(true);
  await page.locator(".main-nav").getByRole("button", { name: /Widget/ }).click();
  const studio = page.locator(".widget-studio");
  await expect(studio.locator(".dw-queue-row")).toHaveCount(3);
  await expect(studio).not.toContainText("minh họa");
  await expect(studio).not.toContainText("Hi-Res");
  await expect(studio.getByRole("region", { name: "Tinh chỉnh Widget và Quang học" })).toBeVisible();

  // Play an upcoming track and retain the entire existing queue.
  await studio.locator(".dw-queue-pick").filter({ hasText: "Studio B" }).click();
  await expect(studio.locator(".dw-surface-player .dw-title-line strong")).toHaveText("Studio B");
  await page.getByRole("radio", { name: "Hàng đợi", exact: true }).click();
  await expect(page.locator(".queue-item")).toHaveCount(4);
  await expect.poll(() => page.locator("audio").evaluate(a => !a.paused && a.currentTime > 0)).toBe(true);

  // Both removals happen before React can render between clicks.
  await studio.locator('.dw-queue-row button[aria-label^="Xóa"]').evaluateAll(buttons => buttons.forEach(b => b.click()));
  await expect(studio.locator(".dw-queue-row")).toHaveCount(0);
  await expect(page.locator(".queue-item")).toHaveCount(2);
  await expect(studio.locator(".dw-queue-list .dw-empty-note")).toBeVisible();
  await expect(studio.locator(".dw-surface-player .dw-title-line strong")).toHaveText("Studio B");
  await expect.poll(() => page.locator("audio").evaluate(a => !a.paused)).toBe(true);

  const sound = studio.locator(".dw-sound-shell");
  await sound.getByRole("button", { name: "Bass sâu", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__widgetEqNodes.map(n => n.gain.value))).toEqual([7, -1, 2]);
  await page.clock.install();
  await sound.getByRole("button", { name: "15p", exact: true }).click();
  await expect(sound.locator(".dw-sleep-pill")).toBeVisible();
  await sound.getByRole("button", { name: "Tắt", exact: true }).click();
  await expect(sound.locator(".dw-sleep-pill")).toHaveCount(0);
  await sound.getByRole("button", { name: "15p", exact: true }).click();
  await page.clock.fastForward(3 * 60 * 1000);
  await sound.getByRole("button", { name: "15p", exact: true }).click();
  await expect(sound.locator(".dw-sleep-pill")).toContainText("15:00");
  await page.clock.fastForward(14 * 60 * 1000 + 59000);
  await expect.poll(() => page.locator("audio").evaluate(a => !a.paused)).toBe(true);
  await page.clock.fastForward(2000);
  await expect.poll(() => page.locator("audio").evaluate(a => a.paused)).toBe(true);
  await expect(sound.locator(".dw-sleep-pill")).toHaveCount(0);

  await page.getByRole("button", { name: "Đóng bảng đang phát", exact: true }).click();
  const dismiss = page.getByRole("button", { name: "Đóng thông báo", exact: true });
  if (await dismiss.isVisible()) await dismiss.click();
  await mkdir("test-results", { recursive: true });
  for (const width of [1440, 393, 320]) {
    await page.setViewportSize({ width, height: 960 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `Overflow at ${width}`);
    await studio.locator(".dw-sound-shell").scrollIntoViewIfNeeded();
    await expect(sound).toBeInViewport();
    await sound.getByRole("button", { name: "Vocal rõ", exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.__widgetEqNodes.map(n => n.gain.value))).toEqual([-2, 5, 3]);
    await page.screenshot({ path: `test-results/widget-studio-functional-${width}.png` });
  }
  assert.deepEqual(errors, []);
  console.log("PASS settings/icons, real queue selection/removal, Web Audio EQ, sleep expiry/cancel and responsive Studio");
} finally { await browser.close(); }
