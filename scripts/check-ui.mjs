import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";

await mkdir(".impeccable/review", { recursive: true });
const browser = await chromium.launch({ headless: true, channel: process.env.DMUSIC_BROWSER || "chrome" });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto("http://127.0.0.1:1420", { waitUntil: "networkidle" });
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(700);

console.log(
  JSON.stringify({
    errors,
    images: await page.locator("img").evaluateAll((imgs) => ({
      total: imgs.length,
      loaded: imgs.filter((i) => i.complete && i.naturalWidth > 0).length,
    })),
    overflow: await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
  }),
);

// Home screenshots across desktop & mobile
for (const [width, height, name] of [
  [1440, 900, "desktop1440"],
  [1707, 1019, "desktop"],
  [2560, 1271, "user-2560"],
  [390, 844, "mobile"],
  [360, 800, "mobile360"],
]) {
  await page.setViewportSize({ width, height });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(350);
  await page.screenshot({
    path: `.impeccable/review/${name}.png`,
    animations: "disabled",
  });
  console.log(
    name,
    JSON.stringify(
      await page.evaluate(() => ({
        pageOverflow: document.documentElement.scrollWidth > innerWidth,
        mainOverflow:
          document.querySelector("main").scrollWidth >
          document.querySelector("main").clientWidth + 1,
      })),
    ),
  );
}

// Desktop Floating Widget shot
await page.setViewportSize({ width: 1440, height: 900 });
await page.getByRole("button", { name: "Bật tắt Widget nổi" }).click();
await page.waitForTimeout(450);
await page.screenshot({
  path: ".impeccable/review/desktop-floating.png",
  animations: "disabled",
});
await page.getByRole("button", { name: "Đóng widget nổi" }).click();

// Desktop Widget Studio shot
await page
  .locator(".main-nav")
  .getByRole("button", { name: /Widget/ })
  .click();
await page.waitForTimeout(500);
await page.screenshot({
  path: ".impeccable/review/desktop-widgets.png",
  animations: "disabled",
});

// Mobile Widget Studio shot
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(450);
await page.screenshot({
  path: ".impeccable/review/mobile-widgets.png",
  animations: "disabled",
});

await browser.close();
