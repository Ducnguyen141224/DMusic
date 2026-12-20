import { chromium, expect } from "@playwright/test";

const endpoint = process.env.DMUSIC_CDP_URL || "http://127.0.0.1:9228";
const browser = await chromium.connectOverCDP(endpoint);

try {
  const page = browser
    .contexts()[0]
    ?.pages()
    .find((tab) => tab.url().includes(":1420"));
  if (!page) throw new Error("Không tìm thấy WebView DMusic trên cổng 1420.");

  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.reload({ waitUntil: "domcontentloaded" });

  // 1. Navigate to YouTube tab
  await page
    .locator(".main-nav")
    .getByRole("button", { name: /YouTube/ })
    .click();

  await expect(
    page.getByRole("radio", { name: "Trang chủ", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("radio", { name: /Kênh đăng ký/ }),
  ).toBeVisible();

  // 2. Verify Trending Home loads real YouTube videos
  await expect(page.locator(".yt-card").first()).toBeVisible({
    timeout: 25_000,
  });
  const trendingCount = await page.locator(".yt-card").count();
  console.log("YT_TRENDING_COUNT", trendingCount);

  // 3. Test CSV Takeout import & Subscriptions feed
  await page.getByRole("radio", { name: /Kênh đăng ký/ }).click();
  const csv = [
    "Channel Id,Channel Url,Channel Title",
    "UC_x5XG1OV2P6uZZ5FSM9Ttw,http://www.youtube.com/channel/UC_x5XG1OV2P6uZZ5FSM9Ttw,Google for Developers",
    "UCsBjURrPoezykLs9EqgamOA,http://www.youtube.com/channel/UCsBjURrPoezykLs9EqgamOA,Fireship",
  ].join("\n");
  await page
    .locator('input[type="file"][accept*=".csv"]')
    .setInputFiles({
      name: "subscriptions.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(csv, "utf8"),
    });

  await expect(page.locator(".yt-subs-strip .yt-sub-pill")).toHaveCount(3, {
    timeout: 15_000,
  });
  await expect(page.locator(".yt-card").first()).toBeVisible({
    timeout: 25_000,
  });
  const subsFeedCount = await page.locator(".yt-card").count();
  console.log("YT_SUBS_FEED_COUNT", subsFeedCount);

  // Filter by a single channel pill
  await page
    .locator(".yt-subs-strip")
    .getByRole("button", { name: "Fireship" })
    .click();
  await expect(page.locator(".yt-card").first()).toBeVisible();
  console.log(
    "YT_SUBS_FILTERED_COUNT",
    await page.locator(".yt-card").count(),
  );

  // 4. Open a video and verify real ad-free playback via Shaka Player & Rust proxy
  await page.locator(".yt-card .yt-thumb-btn").first().click();
  const videoEl = page.locator("video.yt-video-el");
  await expect(videoEl).toBeVisible({ timeout: 15_000 });

  // Verify clean YouTube-like watch UI (player settings inside gear popover, no cluttered pills below video)
  await expect(page.getByText("Không quảng cáo")).toHaveCount(0);
  const gear = page.getByRole("button", { name: "Cài đặt trình phát", exact: true });
  await expect(gear).toBeVisible();
  await gear.click();
  await expect(page.getByLabel("Chất lượng video")).toBeVisible();
  await expect(page.getByLabel("Tốc độ phát")).toBeVisible();
  await gear.click();

  const readVideo = () =>
    videoEl.evaluate((el) => ({
      time: el.currentTime,
      duration: el.duration,
      paused: el.paused,
      readyState: el.readyState,
      width: el.videoWidth,
      height: el.videoHeight,
      src: el.currentSrc,
      error: el.error?.message ?? null,
    }));

  await expect
    .poll(async () => (await readVideo()).time, { timeout: 30_000 })
    .toBeGreaterThan(1.2);

  const state = await readVideo();
  console.log("YT_VIDEO_PLAYING", state);
  if (state.width <= 0 || state.height <= 0) {
    throw new Error(`Expected decoded video dimensions > 0, got ${state.width}x${state.height}`);
  }

  // Check channel avatar loaded cleanly without CORS rejection
  const avatarImg = page.locator(".yt-watch-channel-info img");
  if ((await avatarImg.count()) > 0) {
    await expect
      .poll(() => avatarImg.evaluate((img) => img.naturalWidth), {
        timeout: 10_000,
      })
      .toBeGreaterThan(0);
    console.log("YT_AVATAR_SRC", await avatarImg.getAttribute("src"));
  }

  // Pause cleanly
  await videoEl.evaluate((el) => el.pause());
  await page.screenshot({ path: "test-results/native-youtube-video.png" });

  // 5. Navigate back & verify SQLite subscription persistence across reload
  await page.getByRole("button", { name: /Quay lại/ }).click();
  await expect(page.locator(".yt-card").first()).toBeVisible();

  await page.reload({ waitUntil: "domcontentloaded" });
  await page
    .locator(".main-nav")
    .getByRole("button", { name: /YouTube/ })
    .click();
  await expect(
    page.getByRole("radio", { name: "Kênh đăng ký (2)" }),
  ).toBeVisible({ timeout: 15_000 });

  // Verify Google OAuth config round-trip in SQLite & OAuth panel UI
  await page.getByRole("radio", { name: "Kênh đăng ký (2)" }).click();
  await page.getByRole("button", { name: "Đồng bộ Google", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Google OAuth Client ID" }),
  ).toBeVisible();
  await page.evaluate(() =>
    window.__TAURI_INTERNALS__.invoke("set_google_oauth_config", {
      config: { clientId: "test-client-id.apps.googleusercontent.com", clientSecret: "" },
    }),
  );
  const savedOAuth = await page.evaluate(() =>
    window.__TAURI_INTERNALS__.invoke("get_google_oauth_config"),
  );
  if (savedOAuth?.clientId !== "test-client-id.apps.googleusercontent.com") {
    throw new Error(`Expected saved OAuth clientId, got: ${JSON.stringify(savedOAuth)}`);
  }
  console.log("YT_OAUTH_CONFIG_SAVED_OK", savedOAuth.clientId);

  // Check zero overflow on desktop & mobile on YouTube tab
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth > innerWidth ||
        document.querySelector("main").scrollWidth >
          document.querySelector("main").clientWidth + 1,
    );
    if (overflow) throw new Error(`YouTube tab overflow at ${width}x${height}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  if (errors.length) throw new Error(errors.join("\n"));
  console.log("ALL_YOUTUBE_VIDEO_TESTS_PASSED");
} finally {
  await browser.close();
}
