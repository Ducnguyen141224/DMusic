import { chromium, expect } from "@playwright/test";

const endpoint = process.env.DMUSIC_CDP_URL;
if (!endpoint) throw new Error("Cần DMUSIC_CDP_URL của DMusic đang chạy.");

const browser = await chromium.connectOverCDP(endpoint);
const page = browser
  .contexts()[0]
  ?.pages()
  .find((tab) => tab.url().includes(":1420"));
const query = "Có Chắc Yêu Là Đây";
const playlist = "Kiểm thử nguồn trực tuyến";
const button = (name) => page.getByRole("button", { name, exact: true });
const radio = (name) => page.getByRole("radio", { name, exact: true });
const mainTitle = (name) =>
  page.locator("main").getByRole("heading", { name, exact: true });
const search = () =>
  page.getByRole("textbox", { name: "Tìm bài hát, nghệ sĩ" });
const section = () =>
  page.getByRole("region", { name: "Kết quả YouTube Music" });
const playlistButton = () =>
  page
    .locator(".sidebar-playlists")
    .getByRole("button", { name: new RegExp(playlist) });
const songRows = () => section().locator(".track-row");
const song = () =>
  page
    .locator(".track-row")
    .filter({
      has: page.locator("strong").getByText(query, { exact: true }),
    })
    .first();

try {
  if (!page) throw new Error("Không tìm thấy WebView DMusic.");
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.reload({ waitUntil: "domcontentloaded" });
  if (process.argv.includes("--offline")) {
    await playlistButton().click();
    await expect(
      song().getByRole("button", { name: `Bỏ yêu thích ${query}` }),
    ).toBeVisible();
    await search().fill(query);
    await radio("YouTube Music").click();
    await expect(songRows().first()).toBeVisible({ timeout: 16_000 });
    await expect(section().getByText("Đã lưu tạm")).toBeVisible();
    await button("Làm mới").click();
    await expect(section().getByText("Đang xem dữ liệu đã lưu")).toBeVisible({
      timeout: 16_000,
    });
    await expect(songRows().first()).toBeVisible();
    await page.screenshot({ path: "test-results/native-catalog-offline.png" });
    await radio("Album").click();
    await section().locator(".catalog-entry").first().click();
    await expect(
      page.locator(".collection-hero").getByText("Đã lưu tạm"),
    ).toBeVisible({ timeout: 16_000 });
    await button("Làm mới").click();
    await expect(
      page.locator(".collection-hero").getByText("Đang xem dữ liệu đã lưu"),
    ).toBeVisible({ timeout: 16_000 });
    await search().fill("DMusic kiểm tra truy vấn mới khi không có mạng 82613");
    const error = section().getByRole("alert");
    await expect(error).toContainText(/kiểm tra mạng|không trả lời kịp/, {
      timeout: 16_000,
    });
    await button("Thử lại").click();
    await expect(error).toBeVisible({ timeout: 16_000 });
    console.log(
      "CATALOG_OFFLINE_OK",
      "playlist and favorite survived restart; cached search and detail survive provider failure; uncached search and retry show an error",
    );
  } else {
    await search().fill(query);
    await radio("YouTube Music").click();
    await expect(songRows().first()).toBeVisible({ timeout: 16_000 });
    const firstPage = await songRows().count();
    await expect(
      song().getByText(/Sơn Tùng M-TP · YouTube Music/),
    ).toBeVisible();
    await expect(song().locator(".track-time")).not.toHaveText("—");
    const cover = song().locator("img");
    await expect
      .poll(() => cover.evaluate((img) => img.naturalWidth))
      .toBeGreaterThan(0);
    console.log("CATALOG_TRACK", {
      firstPage,
      artwork: await cover.getAttribute("src"),
    });
    await page.screenshot({ path: "test-results/native-catalog-tracks.png" });
    await button("Tải thêm").click();
    await expect
      .poll(() => songRows().count(), { timeout: 16_000 })
      .toBeGreaterThan(firstPage);
    console.log("CATALOG_PAGINATION", await songRows().count());
    for (const [label, name] of [
      ["Album", "album"],
      ["Nghệ sĩ", "artist"],
      ["Playlist", "playlist"],
    ]) {
      await radio(label).click();
      const entry = section().locator(".catalog-entry").first();
      await expect(entry).toBeVisible({ timeout: 16_000 });
      await entry.click();
      const hero = page.locator(".collection-hero");
      await expect(hero.locator("h1")).toBeVisible({ timeout: 16_000 });
      await expect(page.locator("main .track-row").first()).toBeVisible();
      console.log(
        "CATALOG_DETAIL",
        label,
        await hero.locator("h1").innerText(),
        await page.locator("main .track-row").count(),
      );
      await page.screenshot({
        path: `test-results/native-catalog-${name}.png`,
      });
      await button("Kết quả tìm kiếm").click();
      await entry.click();
      await expect(hero.getByText("Đã lưu tạm")).toBeVisible({
        timeout: 16_000,
      });
      await button("Kết quả tìm kiếm").click();
    }
    await button("Tạo playlist").click();
    await page.getByRole("textbox", { name: "Tên playlist" }).fill(playlist);
    await button("Lưu playlist").click();
    await expect(mainTitle(playlist)).toBeVisible();
    await search().fill(query);
    await expect(section().getByText("Đã lưu tạm")).toBeVisible({
      timeout: 16_000,
    });
    await song()
      .getByRole("button", { name: `Yêu thích ${query}`, exact: true })
      .click();
    await expect(
      song().getByRole("button", { name: `Bỏ yêu thích ${query}` }),
    ).toBeVisible();
    await song()
      .getByRole("button", { name: `Tùy chọn ${query}`, exact: true })
      .click();
    await button(`Thêm vào ${playlist}`).click();
    await playlistButton().click();
    await expect(song()).toBeVisible();
    await song().locator(".track-title").click();
    await expect(button("Mở YouTube Music")).toBeVisible();
    await page.screenshot({ path: "test-results/native-catalog-library.png" });
    console.log(
      "CATALOG_ONLINE_OK",
      "live metadata, four filters, pagination, cached detail, SQLite favorite and playlist, official provider action",
    );
  }
  if (errors.length) throw new Error(errors.join("\n"));
} finally {
  await browser.close();
}
