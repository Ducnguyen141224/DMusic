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

  await page.addInitScript(() => {
    const createAnalyser = AudioContext.prototype.createAnalyser;
    AudioContext.prototype.createAnalyser = function () {
      const analyser = createAnalyser.call(this);
      window.dmusicTestAudio = { context: this, analyser };
      return analyser;
    };
  });

  await page.reload({ waitUntil: "domcontentloaded" });

  // 1. Verify Home loads both YouTube Music Charts and Audius Trending
  const ytmHome = page.getByRole("region", {
    name: "Thịnh hành YouTube Music",
    exact: true,
  });
  await expect(ytmHome.locator(".track-row").first()).toBeVisible({
    timeout: 20_000,
  });
  const ytmChartCount = await ytmHome.locator(".track-row").count();
  console.log("HOME_YTM_CHARTS_COUNT", ytmChartCount);

  const audiusHome = page.getByRole("region", {
    name: "Nghe trực tiếp",
    exact: true,
  });
  await expect(audiusHome.locator(".track-row").first()).toBeVisible({
    timeout: 20_000,
  });
  console.log("HOME_AUDIUS_COUNT", await audiusHome.locator(".track-row").count());

  // 2. Search YouTube Music
  await page
    .getByRole("textbox", { name: "Tìm bài hát, nghệ sĩ" })
    .fill("Đừng Làm Trái Tim Anh Đau");
  const ytmSection = page.getByRole("region", {
    name: "Kết quả YouTube Music",
  });
  await expect(ytmSection.locator(".track-row").first()).toBeVisible({
    timeout: 20_000,
  });
  const trackCount = await ytmSection.locator(".track-row").count();
  console.log("SEARCH_YTM_TRACKS", trackCount);

  // 3. Switch to YouTube (Video/Remix) filter
  await page.getByRole("radio", { name: "YouTube (Video/Remix)", exact: true }).click();
  await expect(ytmSection.locator(".track-row").first()).toBeVisible({
    timeout: 20_000,
  });
  console.log("SEARCH_YT_VIDEOS", await ytmSection.locator(".track-row").count());

  // Switch back to Bài hát and play first track inside DMusic
  await page.getByRole("radio", { name: "Bài hát", exact: true }).click();
  await expect(ytmSection.locator(".track-row").first()).toBeVisible({
    timeout: 20_000,
  });
  const firstRow = ytmSection.locator(".track-row").first();
  await firstRow.locator(".track-title").click();

  const audio = page.locator("audio");
  const readAudio = () =>
    audio.evaluate((el) => ({
      time: el.currentTime,
      duration: el.duration,
      paused: el.paused,
      source: el.currentSrc,
      error: el.error?.message,
    }));

  await expect
    .poll(async () => (await readAudio()).time, { timeout: 25_000 })
    .toBeGreaterThan(1.5);

  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const capture = window.dmusicTestAudio;
          if (!capture || capture.context.state !== "running") return 0;
          const samples = new Float32Array(capture.analyser.fftSize);
          capture.analyser.getFloatTimeDomainData(samples);
          return Math.max(...samples.map(Math.abs));
        }),
      { timeout: 12_000 },
    )
    .toBeGreaterThan(0.005);

  const playingState = await readAudio();
  console.log("YTM_PLAYBACK_OK", playingState);
  if (!playingState.source.startsWith("http://127.0.0.1:")) {
    throw new Error(`Expected localhost Rust proxy URL, got: ${playingState.source}`);
  }

  // 4. Verify Seek works on HTTP Range proxy
  const seek = page.getByRole("slider", { name: "Vị trí phát" });
  await seek.fill("40");
  await expect.poll(async () => (await readAudio()).time, { timeout: 10_000 }).toBeGreaterThan(38);
  console.log("YTM_SEEK_OK", await readAudio());

  // 5. Verify Synced Lyrics tab
  await page.getByRole("radio", { name: "Lời bài hát", exact: true }).click();
  await expect(page.locator(".lyric-line-btn").first()).toBeVisible({
    timeout: 15_000,
  });
  console.log("LYRICS_LINES_COUNT", await page.locator(".lyric-line-btn").count());

  // 6. Pause playback cleanly
  await page
    .locator(".transport")
    .getByRole("button", { name: "Tạm dừng", exact: true })
    .click();

  await page.screenshot({ path: "test-results/native-youtube-playing.png" });
  if (errors.length) throw new Error(errors.join("\n"));
  console.log("ALL_NATIVE_RUST_TESTS_PASSED");
} finally {
  await browser.close();
}
