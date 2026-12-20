import { chromium, expect } from "@playwright/test";

const endpoint = process.env.DMUSIC_CDP_URL;
if (!endpoint) throw new Error("Cần DMUSIC_CDP_URL của DMusic đang chạy.");

const browser = await chromium.connectOverCDP(endpoint);
try {
  const page = browser
    .contexts()[0]
    ?.pages()
    .find((tab) => tab.url().includes(":1420"));
  if (!page) throw new Error("Không tìm thấy WebView DMusic.");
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

  const home = page.getByRole("region", {
    name: "Nghe trực tiếp",
    exact: true,
  });
  await expect(home.locator(".track-row").first()).toBeVisible({
    timeout: 16_000,
  });
  console.log("AUDIUS_HOME", await home.locator(".track-row").count());
  await page
    .getByRole("textbox", { name: "Tìm bài hát, nghệ sĩ" })
    .fill("lofi");
  await expect(
    page.getByRole("radio", { name: "Nghe trong DMusic" }),
  ).toBeChecked();
  const row = page
    .getByRole("region", { name: "Audius", exact: true })
    .locator(".track-row")
    .filter({ hasText: "sorrydeath" })
    .first();
  await expect(row).toBeVisible({ timeout: 16_000 });
  await row.getByRole("button", { name: "Phát Lofi", exact: true }).click();

  const audio = page.locator("audio");
  const read = () =>
    audio.evaluate((element) => ({
      time: element.currentTime,
      duration: element.duration,
      paused: element.paused,
      source: element.currentSrc,
      error: element.error?.message,
    }));
  await expect
    .poll(async () => (await read()).time, { timeout: 24_000 })
    .toBeGreaterThan(1);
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
    .toBeGreaterThan(0.008);
  const playing = await read();
  expect(playing).toMatchObject({
    source: "https://api.audius.co/v1/tracks/YZv07/stream",
    paused: false,
    error: undefined,
  });
  expect(playing.duration).toBeGreaterThan(40);
  expect(playing.duration).toBeLessThan(50);
  console.log("AUDIUS_DECODED", playing);
  await expect
    .poll(
      () =>
        page.evaluate(() => window.__TAURI_INTERNALS__.invoke("get_history")),
      { timeout: 18_000 },
    )
    .toContain("audius:YZv07");

  const transport = page.locator(".transport");
  await transport
    .getByRole("button", { name: "Tạm dừng", exact: true })
    .click();
  await expect.poll(async () => (await read()).paused).toBe(true);
  const seek = page.getByRole("slider", { name: "Vị trí phát" });
  await seek.fill("26");
  await expect.poll(async () => (await read()).time).toBeGreaterThan(24);
  await transport
    .getByRole("button", { name: "Phát nhạc", exact: true })
    .click();
  await expect
    .poll(async () => (await read()).time, { timeout: 16_000 })
    .toBeGreaterThan(27);
  await page.screenshot({ path: "test-results/native-audius-playing.png" });
  await transport
    .getByRole("button", { name: "Tạm dừng", exact: true })
    .click();
  console.log("AUDIUS_SEEK_RESUME", await read());

  const save = row.getByRole("button", { name: "Yêu thích Lofi", exact: true });
  if (await save.isVisible()) await save.click();
  await expect(
    row.getByRole("button", { name: "Bỏ yêu thích Lofi", exact: true }),
  ).toBeVisible();
  const backup = await page.evaluate(() =>
    window.__TAURI_INTERNALS__.invoke("export_library"),
  );
  expect(backup.favorites).toContain("audius:YZv07");
  expect(backup.tracks).toContainEqual(
    expect.objectContaining({ id: "audius:YZv07", title: "Lofi" }),
  );
  if (errors.length) throw new Error(errors.join("\n"));
} finally {
  await browser.close();
}
