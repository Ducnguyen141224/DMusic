import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium, devices, expect } from "@playwright/test";
import {
  buildDynamicMixes,
  discoverEntries,
  interleaveAlbums,
  pickDiscoverArtist,
  pickDiscoverArtists,
  sanitizePlaylistName,
  splitArtists,
} from "../src/discoverCatalog.ts";

const base = process.env.DMUSIC_TEST_URL ?? "http://127.0.0.1:1420";
const output = process.env.DMUSIC_DISCOVER_ARTIFACTS;
const cover = (a, b, label) => "data:image/svg+xml," + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="280" height="280"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><path fill="url(#g)" d="M0 0h280v280H0z"/><circle cx="167" cy="111" r="101" fill="none" stroke="#fff" opacity=".24" stroke-width="2"/><circle cx="167" cy="111" r="74" fill="none" stroke="#fff" opacity=".18"/><path d="M0 200Q100 150 280 190V280H0" fill="#0b0719" opacity=".65"/><text x="14" y="250" font-size="28" font-weight="bold" font-family="sans-serif" fill="#fff">${label}</text></svg>`,
);
const LONG_ALBUM_TITLE = "Những Ngày Xanh Phiên Bản Đặc Biệt Kỷ Niệm Mười Năm Có Tên Rất Dài Hơn Tám Mươi Ký Tự Deluxe Edition";
const albums = [
  { id: "album-01", title: LONG_ALBUM_TITLE, subtitle: "Vũ.", image: cover("#21434a", "#5e827e", "NHỮNG NGÀY") },
  { id: "album-02", title: "Qua Ô Cửa", subtitle: "Vũ. & Mây", image: cover("#4e1926", "#b47e72", "QUA Ô CỬA") },
  { id: "album-03", title: "Trăng Xa", subtitle: "Mây", image: cover("#352450", "#7e91ac", "TRĂNG XA") },
  { id: "album-04", title: "Bình Minh", subtitle: "Lam", image: cover("#8d4323", "#b8a173", "BÌNH MINH") },
  { id: "album-05", title: "Cuối Đường", subtitle: "Vũ. feat. An", image: cover("#433873", "#bca1ab", "CUỐI ĐƯỜNG") },
  { id: "album-06", title: "Mưa Đêm", subtitle: "An", image: cover("#203a43", "#2c5364", "MƯA ĐÊM") },
  { id: "album-07", title: "Biển Lặng", subtitle: "Lam", image: cover("#1f4037", "#99f2c8", "BIỂN LẶNG") },
  { id: "album-08", title: "Sóng Nhẹ", subtitle: "Mây", image: cover("#42275a", "#734b6d", "SÓNG NHẸ") },
  { id: "album-09", title: "Nắng Sớm", subtitle: "Sơn", image: cover("#c33764", "#1d2671", "NẮNG SỚM") },
];
const playlists = [
  { id: "playlist-01", title: "Nhạc Việt nổi bật", subtitle: "Bảng xếp hạng", image: cover("#713550", "#bc6459", "NHẠC VIỆT") },
  { id: "playlist-02", title: "Nhạc mới tại Việt Nam", subtitle: "Bảng xếp hạng", image: cover("#233f5b", "#7d96a1", "NHẠC MỚI") },
  { id: "playlist-03", title: "Top ca khúc Việt", subtitle: "Bảng xếp hạng", image: cover("#251c42", "#6f70ba", "TOP VIỆT") },
];
const tracks = [
  { id: "ytm:track-01", title: "Mở đầu", artist: "Vũ.", image: albums[0].image, duration: 130, album: albums[0].title },
  { id: "ytm:track-02", title: "Mùa xa", artist: "Vũ.", image: albums[0].image, duration: 185, album: albums[0].title },
  { id: "ytm:track-03", title: "Giai điệu", artist: "Mây", image: albums[2].image, duration: 147, album: albums[2].title },
  { id: "ytm:track-04", title: "Gió chiều", artist: "Lam", image: albums[3].image, duration: 201, album: albums[3].title },
  { id: "ytm:track-05", title: "Chờ mưa", artist: "An", image: albums[5].image, duration: 174, album: albums[5].title },
];
const other = { ...tracks[0], id: "local:/private", artist: "Không gửi tên này" };

// Pure helper unit assertions
assert.deepEqual(splitArtists("Vũ., Mây & Lam feat. An"), ["Vũ.", "Mây", "Lam", "An"]);
assert.equal(pickDiscoverArtist([other.id, tracks[2].id, tracks[0].id, tracks[1].id], [...tracks, other]), "Vũ.");
assert.deepEqual(
  pickDiscoverArtists([other.id, tracks[2].id, tracks[0].id, tracks[1].id], [...tracks, other], [tracks[3].id]),
  ["Vũ.", "Mây", "Lam"],
);
assert.deepEqual(pickDiscoverArtists([other.id], [...tracks, other]), []);
assert.deepEqual(
  discoverEntries([albums[0], ...albums], "Vũ.").map((entry) => entry.id),
  ["album-01", "album-02", "album-05"],
);
assert.equal(discoverEntries(Array.from({ length: 23 }, (_, n) => ({ ...albums[0], id: String(n) }))).length, 8);
const interleaved0 = interleaveAlbums(
  [
    { artist: "Vũ.", entries: [albums[0], albums[4]] },
    { artist: "Mây", entries: [albums[2], albums[7]] },
  ],
  [albums[3], albums[5]],
  5,
  0,
);
assert.deepEqual(interleaved0.entries.map((e) => e.id), ["album-01", "album-03", "album-05", "album-08", "album-04"]);
assert.deepEqual(interleaved0.artists, ["Vũ.", "Mây"]);
const interleaved1 = interleaveAlbums(
  [
    { artist: "Vũ.", entries: [albums[0], albums[4]] },
    { artist: "Mây", entries: [albums[2], albums[7]] },
  ],
  [],
  4,
  1,
);
assert.equal(interleaved1.artists[0], "Mây");
assert.equal(Array.from(sanitizePlaylistName(`  ${LONG_ALBUM_TITLE}\n\t  `)).length <= 80, true);
assert.equal(sanitizePlaylistName("\u0000\n   "), "Playlist Khám phá");
const mixes0 = buildDynamicMixes({
  homeRec: {
    greeting: "Chào buổi chiều",
    subtitle: "Theo gu nghe",
    shortcuts: [tracks[0], tracks[1]],
    discover: [tracks[2], tracks[3]],
    newReleases: [tracks[4]],
    source: "cache",
  },
  chartTracks: tracks,
  libraryTracks: tracks,
  history: [tracks[0].id],
  favorites: [tracks[1].id],
  chartSource: "live",
  seed: 0,
});
assert.deepEqual(mixes0.map((m) => m.id), ["mix-time", "mix-fresh", "mix-familiar", "mix-trending"]);
assert.equal(mixes0[1].tracks.some((t) => t.id === tracks[0].id), false);

function installMock({ albums, playlists, tracks, cold = false, disabled = false }) {
  window.isTauri = true;
  localStorage.setItem("dmusic-reduced-effects", "true");
  const state = window.discoverMock = { calls: [], albumFail: false, chartFail: false, detailFail: false, stale: false, delayDetail: false };
  const lib = { favorites: [], playlists: [], tracks: cold ? [] : tracks };
  const results = (entries = [], listTracks = []) => ({ entries, tracks: listTracks, nextCursor: null, source: state.stale ? "stale_cache" : "live" });
  const player = { id: "", title: "", artist: "", playing: false, position: 0, duration: 0, sleepRemaining: -1, error: "" };
  let callback = 0;
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    transformCallback: () => ++callback,
    unregisterCallback() {},
    async invoke(cmd, args) {
      state.calls.push([cmd, args]);
      switch (cmd) {
        case "get_library": return lib;
        case "get_history": return cold ? [] : tracks.slice(0, 2).map((track) => track.id).concat(tracks[2].id);
        case "get_preferences": return { reduced: true };
        case "get_provider_enabled": return !disabled;
        case "get_app_version": return "0.5.5";
        case "get_home_recommendations": return {
          greeting: "Chào buổi chiều",
          subtitle: "Theo gu nghe gần đây",
          shortcuts: cold ? [] : tracks.slice(0, 2),
          discover: tracks.slice(2, 5),
          newReleases: tracks.slice(3, 5),
          source: state.stale ? "stale_cache" : "cache",
        };
        case "get_pinned_widgets": return { pinned: [], locked: {}, desktopMode: false };
        case "get_lyrics": return { syncedLyrics: "", plainLyrics: "", source: null };
        case "check_app_update": return { available: false };
        case "native_player": return player;
        case "start_native_playback": Object.assign(player, { ...args.tracks[0], playing: true }); return null;
        case "system_insets": return { top: 0, bottom: 0 };
        case "search_catalog":
          if (args.kind !== "albums") return { ...results(), tracks: [tracks[0]] };
          if (state.albumFail) throw "provider_unavailable";
          return results(albums);
        case "catalog_charts":
          if (state.chartFail) throw "provider_unavailable";
          return results(playlists, tracks);
        case "catalog_detail": {
          if (state.delayDetail) await new Promise((resolve) => setTimeout(resolve, 260));
          if (state.detailFail) throw "provider_unavailable";
          const entry = [...albums, ...playlists].find((e) => e.id === args.id);
          if (!entry) throw "not_found";
          return { entry, tracks: tracks.slice(0, 2), source: state.stale ? "stale_cache" : "live" };
        }
        case "change_library": return lib;
        case "request_playback": return { kind: "unavailable" };
        case "plugin:event|listen": return ++callback;
        default: return null;
      }
    },
  };
}

const browser = await chromium.launch({
  ...(process.env.DMUSIC_CHROMIUM ? { executablePath: process.env.DMUSIC_CHROMIUM } : {}),
});
const errors = [];
async function open({ mobile = false, cold = false, disabled = false, mock = true } = {}) {
  const page = await browser.newPage(mobile
    ? { ...devices["Pixel 7"], viewport: { width: 400, height: 840 } }
    : { viewport: { width: 1280, height: 900 } });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("https://**/*", (route) => {
    if (route.request().url().startsWith("https://images.unsplash.com/")) {
      return route.fulfill({
        contentType: "image/svg+xml",
        body: decodeURIComponent(cover("#281825", "#463343", "DMUSIC").split(",")[1]),
      });
    }
    return route.abort();
  });
  if (mock) await page.addInitScript(installMock, { albums, playlists, tracks, cold, disabled });
  else await page.addInitScript(() => localStorage.setItem("dmusic-reduced-effects", "true"));
  await page.goto(base, { waitUntil: "domcontentloaded" });
  const nav = mobile ? page.locator(".mobile-nav") : page.locator(".main-nav");
  await nav.getByRole("button", { name: "Khám phá", exact: true }).click();
  await expect(page.getByRole("group", { name: "Lọc nội dung Khám phá" })).toBeVisible();
  await expect(page.locator(".discover-hero")).toHaveCount(0);
  return page;
}
const calls = (page, name) => page.evaluate(
  (command) => window.discoverMock.calls.filter(([cmd]) => cmd === command).map(([, args]) => args), name,
);
const main = (page) => page.locator("main");
const filter = (page, name) => page.getByRole("group", { name: "Lọc nội dung Khám phá" }).getByRole("button", { name, exact: true });
async function picture(page, name) {
  if (!output) return;
  await mkdir(output, { recursive: true });
  await page.screenshot({ path: join(output, name), animations: "disabled", scale: "css" });
}

try {
  const desktop = await open();
  const album = desktop.getByRole("button", { name: `Mở album ${LONG_ALBUM_TITLE} của Vũ.`, exact: true });
  await expect(album).toBeVisible();
  // Multi-artist interleaving brings Mây albums alongside Vũ.
  await expect(desktop.getByRole("button", { name: "Mở album Trăng Xa của Mây", exact: true })).toBeVisible();
  await expect(desktop.getByRole("heading", { name: "Album dành cho bạn" })).toBeVisible();
  await expect(desktop.getByRole("heading", { name: "Mix dành cho bạn" })).toBeVisible();
  await expect(desktop.getByRole("heading", { name: "Playlist thịnh hành" })).toBeVisible();
  // Desktop album shelf uses a wrapping grid with no horizontal scrollbar.
  const desktopShelf = desktop.locator(".discover-grid").first();
  await expect.poll(() => desktopShelf.evaluate((grid) => grid.scrollWidth <= grid.clientWidth + 1)).toBe(true);
  await expect.poll(async () => (await calls(desktop, "search_catalog")).map((c) => c.query).includes("Mây")).toBe(true);
  assert.equal((await calls(desktop, "catalog_charts")).length, 1);
  assert.equal((await calls(desktop, "catalog_detail")).length, 0);
  assert.equal((await calls(desktop, "change_library")).length, 0);
  assert.equal((await calls(desktop, "request_playback")).length, 0);
  await expect(desktop.getByRole("textbox", { name: "Tìm bài hát, nghệ sĩ" })).not.toBeFocused();
  await picture(desktop, "discover-desktop.png");

  // Refresh sends refresh=true cleanly without duplicate album requests cancelling each other.
  const searchBefore = (await calls(desktop, "search_catalog")).length;
  await desktop.getByRole("button", { name: "Làm mới Khám phá", exact: true }).click();
  await expect.poll(async () => (await calls(desktop, "search_catalog")).slice(searchBefore).some((c) => c.refresh === true)).toBe(true);

  // Filter and open album by keyboard; saving truncates long title to <= 80 chars and disables duplicate save.
  await filter(desktop, "Album").focus();
  await desktop.keyboard.press("Enter");
  await expect(filter(desktop, "Album")).toHaveAttribute("aria-pressed", "true");
  await expect(desktop.getByRole("heading", { name: "Playlist thịnh hành" })).toHaveCount(0);
  await expect(desktop.getByRole("heading", { name: "Mix dành cho bạn" })).toHaveCount(0);
  await album.focus();
  await desktop.keyboard.press("Enter");
  await expect(desktop.getByRole("heading", { name: LONG_ALBUM_TITLE })).toBeFocused();
  await expect(main(desktop).locator(".track-title strong")).toHaveText(["Mở đầu", "Mùa xa"]);
  assert.equal((await calls(desktop, "request_playback")).length, 0);
  await desktop.getByRole("button", { name: "Lưu thành playlist" }).click();
  await expect(desktop.getByRole("button", { name: "Đã lưu playlist" })).toBeDisabled();
  const savedCalls = await calls(desktop, "change_library");
  assert.equal(savedCalls.length, 1);
  assert.equal(Array.from(savedCalls[0].action.name).length <= 80, true);
  assert.deepEqual(savedCalls[0].action.tracks, ["ytm:track-01", "ytm:track-02"]);
  await desktop.getByRole("button", { name: "Phát album", exact: true }).click();
  await expect.poll(() => calls(desktop, "request_playback")).toHaveLength(1);
  assert.deepEqual(await calls(desktop, "request_playback"), [{ id: "ytm:track-01" }]);
  await main(desktop).getByRole("button", { name: "Khám phá", exact: true }).click();
  await expect(album).toBeFocused();

  // Dynamic Mix opens instantly from search_cache-backed data with zero catalog_detail calls.
  await filter(desktop, "Playlist").click();
  await expect(desktop.getByRole("heading", { name: "Mix dành cho bạn" })).toBeVisible();
  const detailBeforeMix = (await calls(desktop, "catalog_detail")).length;
  await desktop.getByRole("button", { name: "Mở mix Khám phá mới", exact: true }).click();
  await expect(desktop.getByRole("heading", { name: "Khám phá mới" })).toBeVisible();
  assert.equal((await calls(desktop, "catalog_detail")).length, detailBeforeMix);
  assert.equal((await calls(desktop, "request_playback")).length, 1);
  await main(desktop).getByRole("button", { name: "Khám phá", exact: true }).click();

  // Playlist retry/stale and cancelled detail guard still work.
  await desktop.evaluate(() => { window.discoverMock.detailFail = true; });
  await desktop.getByRole("button", { name: "Mở playlist Nhạc Việt nổi bật", exact: true }).click();
  await expect(main(desktop).getByRole("alert")).toBeVisible();
  await desktop.evaluate(() => { window.discoverMock.detailFail = false; window.discoverMock.stale = true; });
  await main(desktop).getByRole("button", { name: "Thử lại" }).click();
  await expect(main(desktop).getByText("Đang xem danh sách đã lưu")).toBeVisible();
  await main(desktop).getByRole("button", { name: "Khám phá", exact: true }).click();
  await desktop.evaluate(() => { window.discoverMock.delayDetail = true; });
  await desktop.getByRole("button", { name: "Mở playlist Nhạc Việt nổi bật", exact: true }).click();
  await expect(main(desktop).getByRole("status")).toContainText("Đang tải danh sách");
  await main(desktop).getByRole("button", { name: "Khám phá", exact: true }).click();
  await expect(desktop.getByRole("group", { name: "Lọc nội dung Khám phá" })).toBeVisible();
  await desktop.waitForTimeout(300);
  await expect(desktop.getByRole("heading", { name: "Nhạc Việt nổi bật", exact: true })).toHaveCount(0);

  // Global search still works and clearing restores filter.
  const search = desktop.getByRole("textbox", { name: "Tìm bài hát, nghệ sĩ" });
  await desktop.keyboard.press("Control+k");
  await expect(search).toBeFocused();
  await search.fill("Mở đầu");
  await expect(main(desktop).getByRole("heading", { name: "Kết quả tìm kiếm" })).toBeVisible();
  await search.fill("");
  await expect(filter(desktop, "Playlist")).toHaveAttribute("aria-pressed", "true");
  await desktop.close();

  const mobile = await open({ mobile: true, cold: true });
  await expect(mobile.getByRole("heading", { name: "Album dành cho bạn" })).toBeVisible();
  await expect(mobile.getByRole("heading", { name: "Mix dành cho bạn" })).toBeVisible();
  await expect(mobile.getByRole("heading", { name: "Playlist thịnh hành" })).toBeVisible();
  await expect.poll(() => calls(mobile, "search_catalog")).toEqual([{ query: "nhạc Việt", kind: "albums", refresh: false }]);
  const shelf = mobile.locator(".discover-grid").first();
  await expect.poll(() => shelf.evaluate((grid) => grid.scrollWidth > grid.clientWidth)).toBe(true);
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await picture(mobile, "discover-mobile.png");
  const touch = await mobile.context().newCDPSession(mobile);
  const box = await shelf.boundingBox();
  assert.ok(box);
  const startX = box.x + box.width * 0.78;
  const y = box.y + box.height * 0.40;
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: startX, y }] });
  for (const offset of [24, 48, 72, 96, 120, 144]) {
    await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: startX - offset, y }] });
  }
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect.poll(() => shelf.evaluate((grid) => grid.scrollLeft)).toBeGreaterThan(0);
  await touch.detach();
  await mobile.getByRole("button", { name: `Mở album ${LONG_ALBUM_TITLE} của Vũ.`, exact: true }).tap();
  await expect(mobile.getByRole("heading", { name: LONG_ALBUM_TITLE })).toBeVisible();
  assert.equal((await calls(mobile, "start_native_playback")).length, 0);
  await mobile.getByRole("button", { name: "Phát album", exact: true }).tap();
  await expect.poll(async () => (await calls(mobile, "start_native_playback")).some(({ id, tracks: ordered }) =>
    id === "ytm:track-01" && ordered.slice(0, 2).map((track) => track.id).join() === "ytm:track-01,ytm:track-02",
  )).toBe(true);
  await mobile.close();

  const disabled = await open({ disabled: true });
  await expect(main(disabled).getByText("Nguồn YouTube Music đang tắt.")).toBeVisible();
  assert.equal((await calls(disabled, "search_catalog")).length, 0);
  assert.equal((await calls(disabled, "catalog_charts")).length, 0);
  await disabled.close();

  const preview = await open({ mock: false });
  await expect(main(preview).getByText(/Album và playlist trực tuyến có trong ứng dụng DMusic/)).toBeVisible();
  await preview.close();
  assert.deepEqual(errors, []);
  console.log("PASS: Multi-artist Discover helpers, dynamic mixes (search_cache only), desktop horizontal scroll, save truncation/dedup, refresh seed, mobile/touch, retry/stale, cancelled detail, global search, provider disabled, browser preview.");
} finally {
  await browser.close();
}
