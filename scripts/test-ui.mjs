import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";

await mkdir(".impeccable/review", { recursive: true });

const browser = await chromium.launch({ channel: process.env.DMUSIC_BROWSER || "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const base = process.env.DMUSIC_BASE_URL || "http://127.0.0.1:1420";

try {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".glass-panel")).toHaveCount(4);
  await expect(page.locator(".glass-panel[data-glass-ready]")).toHaveCount(4);
  await expect(page.getByRole("slider", { name: "Âm lượng" })).toHaveValue("1");
  await expect(
    page.getByRole("heading", { name: /Chào buổi (sáng|chiều|tối)/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Điều khiển nhanh" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Chạm lại giai điệu quen" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Thịnh hành YouTube Music" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Giai điệu Việt" }),
  ).toHaveCount(0);

  // EQ preset readout + persistence & sleep timer active pill / countdown
  const deckSection = page.locator(".widget-deck-section");
  await deckSection.getByRole("button", { name: "Bass sâu", exact: true }).click();
  await expect(deckSection.getByRole("button", { name: "Bass sâu", exact: true })).toHaveClass(/is-active/);
  await expect(deckSection.locator(".deck-eq-readout")).toHaveText("B +7 · M -1 · T +2 dB");
  await deckSection.getByRole("button", { name: "30p", exact: true }).click();
  await expect(deckSection.getByRole("button", { name: "30p", exact: true })).toHaveClass(/is-active/);
  await expect(deckSection.locator(".sleep-pill")).toBeVisible();
  await expect(deckSection.locator(".sleep-pill")).toContainText(/(29|30):/);
  await deckSection.getByRole("button", { name: "Tắt", exact: true }).click();
  await expect(deckSection.locator(".sleep-pill")).toHaveCount(0);

  // Switch aura theme + expanded 12-color Aura Palette Popover (bottom 3 rows removed)
  await page.getByRole("button", { name: "Chủ đề Prism Aurora" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.dataset.aura),
    )
    .toBe("prism");
  await page.getByRole("button", { name: "Bảng màu giao diện" }).click();
  const palettePop = page.locator(".aura-palette-popover");
  await expect(palettePop).toBeVisible();
  await expect(palettePop.locator(".aura-color-tile")).toHaveCount(12);
  await expect(palettePop.getByText("Ghim widget ra Desktop")).toHaveCount(0);
  await expect(palettePop.getByText("Mở Studio Widget")).toHaveCount(0);
  await expect(palettePop.getByText("Cài đặt hệ thống")).toHaveCount(0);
  await palettePop.getByRole("button", { name: "Chọn màu Emerald Mist" }).click();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.dataset.aura))
    .toBe("emerald");
  await palettePop.getByLabel("Chọn màu tự do").fill("#00e5ff");
  await expect
    .poll(() => page.evaluate(() => document.documentElement.dataset.aura))
    .toBe("custom");
  await page.screenshot({ path: ".impeccable/review/palette-popover.png", animations: "disabled" });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Chủ đề Crimson Obsidian" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.dataset.aura),
    )
    .toBe("crimson");

  // Search shortcut + empty state
  await page.keyboard.press("Control+k");
  await expect(
    page.getByRole("textbox", { name: "Tìm bài hát, nghệ sĩ" }),
  ).toBeFocused();
  await page
    .getByRole("textbox", { name: "Tìm bài hát, nghệ sĩ" })
    .fill("nang tho");
  await expect(page.locator("main .track-title")).toHaveCount(1);
  await expect(page.locator("main .track-title")).toContainText("Nàng Thơ");
  await page
    .getByRole("textbox", { name: "Tìm bài hát, nghệ sĩ" })
    .fill("khong-co-bai-hat-nay");
  await expect(
    page.getByRole("heading", { name: "Chưa tìm thấy bài hát" }),
  ).toBeVisible();

  // Widget Studio & Desktop Pin (no in-app floating widget or extra button)
  await page.getByRole("button", { name: "DMusic — Trang chủ" }).click();
  await expect(page.locator(".brand-logo-img")).toBeVisible();
  await page
    .locator(".main-nav")
    .getByRole("button", { name: /Widget/ })
    .click();
  await expect(
    page.getByRole("heading", { name: "Widget Liquid Glass" }),
  ).toBeVisible();
  await expect(page.locator(".studio-gallery-slot")).toHaveCount(7);
  await expect(
    page.getByRole("region", { name: "Chọn nhanh bài hát" }).or(
      page.getByRole("group", { name: "Chọn nhanh bài hát" }),
    ),
  ).toBeVisible();
  await page.getByRole("radio", { name: "Bìa nhạc" }).click();
  await page.getByRole("button", { name: "Ghim ra Desktop", exact: true }).first().click();
  await expect(
    page.getByRole("region", { name: "Widget phát nhạc nổi" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Tinh chỉnh Widget & Quang học" }),
  ).toBeVisible();

  // YouTube tab Google icon button, Pull-to-Refresh (no reload icon), scroll-to-top on clip click & clean Subscriptions bar
  await page
    .locator(".main-nav")
    .getByRole("button", { name: /YouTube/ })
    .click();
  await expect(page.getByRole("button", { name: "Đăng nhập Google", exact: true })).toBeVisible();
  await expect(page.locator(".yt-refresh-icon")).toHaveCount(0);
  await expect(page.locator(".yt-google-actions")).toHaveCount(0);

  // Pull-to-refresh via wheel overscroll at scrollTop === 0 triggers RefreshControl and returns cleanly to idle
  await page.evaluate(() => {
    const main = document.querySelector(".main-content");
    main.scrollTop = 0;
    for (let i = 0; i < 6; i++) {
      main.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true, cancelable: true }));
    }
  });
  await expect(page.locator(".ptr-indicator")).toHaveAttribute("data-ptr-state", /ready|refreshing/);
  await expect(page.locator(".ptr-indicator")).toHaveAttribute("data-ptr-state", "idle", { timeout: 4000 });

  // Scroll down on YouTube feed, click a clip, and assert .main-content jumps to top (scrollTop === 0)
  await page.evaluate(() => {
    const main = document.querySelector(".main-content");
    main.scrollTop = 280;
  });
  await page.locator(".yt-thumb-btn").first().click();
  await expect(page.locator(".yt-watch-page")).toBeVisible();
  await page.getByRole("button", { name: "Cài đặt trình phát" }).first().click();
  await expect(page.locator(".yt-player-menu")).toBeVisible();
  await expect(page.locator(".yt-player-menu").getByLabel("Âm lượng ổn định")).not.toBeChecked();
  await page.locator(".yt-player-menu").getByRole("button", { name: "Đóng" }).click();
  await expect
    .poll(() => page.locator(".main-content").evaluate((el) => Math.round(el.scrollTop)))
    .toBe(0);
  if ((await page.locator(".yt-next-item").count()) > 0) {
    await page.evaluate(() => {
      const main = document.querySelector(".main-content");
      main.scrollTop = 220;
    });
    await page.locator(".yt-next-item").first().click();
    await expect
      .poll(() => page.locator(".main-content").evaluate((el) => Math.round(el.scrollTop)))
      .toBe(0);
  }
  await page.locator(".yt-watch-topbar").getByRole("button", { name: /Quay lại/ }).click();

  // Open Live stream video -> Live Chat appears -> Minimize via button & shortcut "i" -> persists across tabs -> Expand -> Close
  await page.locator(".yt-thumb-btn").nth(2).click();
  await expect(page.locator(".yt-watch-page")).toBeVisible();
  await expect(page.locator(".yt-live-chat")).toBeVisible();
  await expect(page.locator(".yt-chat-row, .yt-chat-card").first()).toBeVisible();
  await page.locator(".yt-chat-mode-switch").getByRole("button", { name: "Tất cả", exact: true }).click();
  const minimizeWatch = page.locator(".yt-watch-topbar").getByRole("button", { name: "Quay lại", exact: true });
  await expect(minimizeWatch).toHaveAttribute("title", /tiếp tục phát video thu nhỏ/);
  await minimizeWatch.click();
  await expect(page.locator(".yt-watch-page")).toHaveCount(0);
  await expect(page.locator(".yt-player-portal-host.is-minimized")).toBeVisible();
  await expect(page.locator(".yt-shell")).toBeVisible();
  // Miniplayer persists when switching to Home tab
  await page.getByRole("button", { name: "DMusic — Trang chủ" }).click();
  await expect(page.locator(".yt-player-portal-host.is-minimized")).toBeVisible();
  // Clicking miniplayer body expands back to Watch view & restores YouTube tab
  await page.locator(".yt-player-portal-host.is-minimized").click();
  await expect(page.locator(".yt-watch-page")).toBeVisible();
  await page.keyboard.press("i");
  await expect(page.locator(".yt-player-portal-host.is-minimized")).toBeVisible();
  await page.getByRole("button", { name: "Đóng trình phát thu nhỏ", exact: true }).click();
  await expect(page.locator(".yt-player-portal-host")).toHaveCount(0);

  await page.getByRole("radio", { name: /Kênh đăng ký/ }).click();
  await expect(page.locator(".yt-subs-actions")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Nhập CSV" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Thêm kênh" })).toHaveCount(0);

  // SoundCloud nav sits right below YouTube, dedicated page renders, and global search resolves pasted SoundCloud URLs
  const navLabels = await page.locator(".main-nav button").allInnerTexts();
  const ytIdx = navLabels.findIndex((t) => t.includes("YouTube"));
  const scIdx = navLabels.findIndex((t) => t.includes("SoundCloud"));
  assert.ok(ytIdx >= 0 && scIdx === ytIdx + 1, `Expected SoundCloud right below YouTube, got: ${JSON.stringify(navLabels)}`);
  await page.locator(".main-nav").getByRole("button", { name: /SoundCloud/ }).click();
  await expect(page.locator(".sc-page")).toBeVisible();
  await expect(page.locator(".sc-hero")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Tìm nhạc hoặc dán link SoundCloud" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Remix Việt", exact: true })).toBeVisible();
  await page.getByRole("textbox", { name: "Tìm bài hát, nghệ sĩ" }).fill("https://soundcloud.com/sontungmtp/lac-troi-remix");
  await expect(page.getByRole("heading", { name: "Mở liên kết SoundCloud", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Phát ngay/ })).toBeVisible();
  await page.getByRole("textbox", { name: "Tìm bài hát, nghệ sĩ" }).fill("");

  // Favorites persistence
  await page.getByRole("button", { name: "DMusic — Trang chủ" }).click();
  await page
    .locator("main")
    .getByRole("button", {
      name: "Yêu thích Chúng Ta Của Tương Lai",
      exact: true,
    })
    .click();
  await page.reload({ waitUntil: "networkidle" });
  await expect(
    page.locator(".widget-deck-section .deck-eq-readout"),
  ).toHaveText("B +7 · M -1 · T +2 dB");
  await expect(
    page
      .locator("main")
      .getByRole("button", {
        name: "Bỏ yêu thích Chúng Ta Của Tương Lai",
        exact: true,
      }),
  ).toBeAttached();

  // Create playlist & add track via GlassPopover
  await page
    .locator(".sidebar-header")
    .getByRole("button", { name: "Tạo playlist", exact: true })
    .click();
  await page.getByRole("textbox", { name: "Tên playlist" }).fill("Đêm của tôi");
  await page.getByRole("button", { name: "Lưu playlist", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Đêm của tôi", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "DMusic — Trang chủ" }).click();
  await page
    .locator("main")
    .getByRole("button", { name: "Tùy chọn Có Em", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Thêm vào Đêm của tôi", exact: true })
    .click();
  await page
    .locator(".sidebar-playlists")
    .getByRole("button", { name: /Đêm của tôi/ })
    .click();
  await expect(page.locator("main .track-title")).toHaveCount(1);
  await expect(page.locator("main .track-title")).toContainText("Có Em");
  await page.reload({ waitUntil: "networkidle" });
  assert.equal(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem("dmusic-playlists"))[0].ids[0],
    ),
    "demo-3",
  );

  // EQ popover open & close
  await page.getByRole("button", { name: "Mở bộ EQ và hẹn giờ" }).click();
  await expect(page.getByText("Equalizer & Hẹn giờ")).toBeVisible();
  await page.getByRole("button", { name: "Xong" }).click();

  // Queue + Discovery Mode ("Khám phá" -> "Gợi ý") + 3-state Repeat + Shuffle/Prev history
  await page
    .getByRole("button", { name: "Hiện hàng đợi", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: /Hàng đợi của bạn/ }),
  ).toBeVisible();
  await page
    .locator(".queue-item")
    .first()
    .getByRole("button", { name: /Xóa .*khỏi hàng đợi/ })
    .click();
  await expect(page.locator(".queue-item")).toHaveCount(5);

  const discoveryPill = page.locator(".queue-mode-bar").getByRole("button", { name: "Khám phá" });
  await discoveryPill.click();
  await expect(discoveryPill).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".queue-discovery-badge").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Lưu bài gợi ý / }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Bỏ qua bài gợi ý / }).first()).toBeVisible();
  await page.screenshot({ path: ".impeccable/review/queue-discovery.png", animations: "disabled" });
  await discoveryPill.click();
  await expect(discoveryPill).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".queue-discovery-badge")).toHaveCount(0);

  // Select a track currently present in queue, then verify Repeat cycles off -> all -> one -> off and Repeat One never blocks manual Next
  await page.locator(".queue-item .next-track").first().click();
  const repeatBtn = page.locator(".transport-buttons").getByRole("button", { name: /Lặp lại:/ });
  await expect(repeatBtn).toHaveAttribute("aria-label", "Lặp lại: Tắt");
  await repeatBtn.click();
  await expect(repeatBtn).toHaveAttribute("aria-label", "Lặp lại: Toàn bộ danh sách");
  await repeatBtn.click();
  await expect(repeatBtn).toHaveAttribute("aria-label", "Lặp lại: Một bài");
  const titleBeforeSkip = await page.locator(".player-track-info strong").textContent();
  await page.locator(".transport-buttons").getByRole("button", { name: "Bài tiếp theo" }).click();
  const titleAfterNext = await page.locator(".player-track-info strong").textContent();
  assert.notEqual(titleAfterNext, titleBeforeSkip, "Repeat One must NOT trap manual Next");
  await page.locator(".transport-buttons").getByRole("button", { name: "Bài trước" }).click();
  await expect(page.locator(".player-track-info strong")).toHaveText(titleBeforeSkip);
  await repeatBtn.click();
  await expect(repeatBtn).toHaveAttribute("aria-label", "Lặp lại: Tắt");

  // Silent WAV playback test
  const rate = 8000,
    seconds = 8,
    dataBytes = rate * seconds * 2;
  const wav = Buffer.alloc(44 + dataBytes);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + dataBytes, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(dataBytes, 40);
  await page.locator("input[type=file]").setInputFiles({
    name: "Kiểm tra phát.wav",
    mimeType: "audio/wav",
    buffer: wav,
  });
  await expect(
    page.getByRole("heading", { name: "Nhạc trên thiết bị", exact: true }),
  ).toBeVisible();
  await expect
    .poll(() =>
      page.locator("audio").evaluate((a) => !a.paused && a.currentTime > 0),
    )
    .toBe(true);
  await expect
    .poll(() => page.locator("audio").evaluate((a) => a.duration))
    .toBe(8);
  await page
    .locator(".transport")
    .getByRole("button", { name: "Tạm dừng", exact: true })
    .click();
  await expect
    .poll(() => page.locator("audio").evaluate((a) => a.paused))
    .toBe(true);

  const seek = page.getByRole("slider", { name: "Vị trí phát" });
  await seek.focus();
  await seek.press("End");
  await expect
    .poll(() => page.locator("audio").evaluate((a) => a.currentTime))
    .toBe(8);

  await page.getByRole("slider", { name: "Âm lượng" }).fill("0.3");
  await expect
    .poll(() =>
      page.locator("audio").evaluate((a) => Math.round(a.volume * 10)),
    )
    .toBe(3);

  // Full player focus trap, Escape, Liquid Glass UI & Spotify-style synced lyrics
  const dialog = page.getByRole("dialog");
  await page
    .getByRole("button", { name: "Mở màn hình bài hát", exact: true })
    .first()
    .click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Shift+Tab");
  assert.equal(
    await page.evaluate(() =>
      document.querySelector("[role=dialog]").contains(document.activeElement),
    ),
    true,
  );
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // Switch back to demo track with synced lyrics and verify Spotify highlight + tap-to-seek
  await page.getByRole("button", { name: "DMusic — Trang chủ" }).click();
  await page.locator(".hero-pick-tile").first().click();
  await page
    .getByRole("button", { name: "Mở màn hình bài hát", exact: true })
    .first()
    .click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("radio", { name: "Lời bài hát" }).click();
  await expect(dialog.locator(".lyrics-lines.is-spotify")).toBeVisible();
  await expect(
    dialog.locator(".lyrics-lines.is-spotify .lyric-line-btn").nth(0),
  ).toHaveAttribute("aria-current", "true");
  await dialog.locator(".lyrics-lines.is-spotify .lyric-line-btn").nth(2).click();
  await expect(
    dialog.locator(".lyrics-lines.is-spotify .lyric-line-btn").nth(2),
  ).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // Standalone multi-widget routes (?widget=*)
  for (const [kind, vw, vh] of [
    ["player", 436, 242],
    ["compact", 412, 92],
    ["vinyl", 224, 256],
    ["queue", 336, 326],
    ["sound", 352, 206],
    ["lyrics", 436, 148],
    ["mix", 326, 224],
  ]) {
    const wp = await browser.newPage({ viewport: { width: vw, height: vh } });
    wp.on("pageerror", (e) => errors.push(`widget-${kind}: ${e.message}`));
    await wp.goto(`${base}/?widget=${kind}`, { waitUntil: "domcontentloaded" });
    await expect(wp.locator(`.dw-surface-${kind}`)).toBeVisible();
    await wp.close();
  }

  // Reduced effects persistence & Crossfade default OFF
  await page.getByRole("button", { name: "Mở cài đặt", exact: true }).click();
  const cfSwitch = page.getByRole("switch", { name: "Chồng tiếng nhẹ (3 giây)" });
  await cfSwitch.scrollIntoViewIfNeeded();
  await expect(cfSwitch).toHaveAttribute("aria-checked", "false");
  await page.screenshot({ path: ".impeccable/review/settings-v053.png", animations: "disabled" });
  await page.getByRole("switch", { name: "Giảm hiệu ứng" }).click();
  await page.getByRole("button", { name: "DMusic — Trang chủ" }).click();
  await expect(
    page.locator(".hero-actions .css-glass-button").first(),
  ).toBeVisible();
  await page.reload({ waitUntil: "networkidle" });
  await expect(
    page.locator(".hero-actions .css-glass-button").first(),
  ).toBeVisible();

  // Responsive overflow checks across 320-2560
  for (const [width, height] of [
    [2560, 1271],
    [1707, 1019],
    [1440, 900],
    [1024, 768],
    [768, 1024],
    [390, 844],
    [360, 800],
    [320, 740],
  ]) {
    await page.setViewportSize({ width, height });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
      `Page overflow at ${width}`,
    );
    assert.equal(
      await page
        .locator("main")
        .evaluate((el) => el.scrollWidth > el.clientWidth + 1),
      false,
      `Main overflow at ${width}`,
    );
  }

  // Mobile navigation: Widget + Library + Create playlist + Queue
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .locator(".mobile-nav")
    .getByRole("button", { name: "Widget", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Widget Liquid Glass", exact: true }),
  ).toBeVisible();
  await page
    .locator(".mobile-nav")
    .getByRole("button", { name: "Thư viện", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Thư viện của bạn", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Tạo playlist", exact: true }).click();
  assert.equal(
    await page.getByRole("textbox", { name: "Tên playlist" }).isVisible(),
    true,
    "Mobile create playlist must be visible",
  );
  await page
    .getByRole("textbox", { name: "Tên playlist" })
    .fill("Playlist điện thoại");
  await page.getByRole("button", { name: "Lưu playlist", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Playlist điện thoại", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Mở hàng đợi trên điện thoại", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: /Hàng đợi của bạn/ }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Đóng bảng đang phát", exact: true })
    .click();

  // WebGL2 fallback + system reduced motion
  const fallback = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  await fallback.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type === "webgl2") return null;
      return original.call(this, type, ...args);
    };
  });
  await fallback.goto(base, { waitUntil: "networkidle" });
  await expect(
    fallback.getByRole("heading", { name: /Chào buổi (sáng|chiều|tối)/ }),
  ).toBeVisible();
  await fallback
    .getByRole("button", { name: "Phát Mix của bạn", exact: true })
    .click();
  await fallback.emulateMedia({ reducedMotion: "reduce" });
  await expect(
    fallback.locator(".hero-actions .css-glass-button").first(),
  ).toBeVisible();
  await fallback.close();

  assert.deepEqual(errors, []);
  console.log(
    "PASS: liquid glass panels, aura theme switch, search, Widget Studio, floating widget pill/card, favorites persistence, playlist popover add/persistence, EQ popover, queue, WAV playback/pause/seek/volume, focus trap, reduced effects persistence, responsive widths 320-2560, mobile widget/library/create/queue, WebGL2 fallback, system reduced motion.",
  );
} finally {
  await browser.close();
}
