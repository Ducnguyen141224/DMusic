import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";

// 1. Verify Bug 4: Tauri CSP allows SoundCloud artwork CDN (sndcdn.com)
const tauriConf = JSON.parse(await readFile("src-tauri/tauri.conf.json", "utf8"));
const csp = tauriConf.app?.security?.csp ?? "";
assert.match(csp, /img-src[^;]*https:\/\/\*\.sndcdn\.com/, "CSP img-src must allow https://*.sndcdn.com");
console.log("PASS Bug 4: tauri.conf.json CSP img-src allows https://*.sndcdn.com");

function makeSilentWav(seconds = 3, sampleRate = 8000) {
  const numSamples = seconds * sampleRate;
  const dataBytes = numSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);
  return buf;
}

const base = process.env.DMUSIC_BASE_URL || "http://127.0.0.1:1420";
const browser = await chromium.launch({
  ...(process.env.DMUSIC_BROWSER_PATH
    ? { executablePath: process.env.DMUSIC_BROWSER_PATH }
    : { channel: process.env.DMUSIC_BROWSER || "chrome" }),
  headless: true,
  args: ["--autoplay-policy=no-user-gesture-required"],
});

async function newMockPage(options) {
  const page = await browser.newPage(options);
  const origin = new URL(base).origin;
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  );
  return page;
}

try {
  // 2. Verify Bug 1: Opening a SoundCloud playlist from global search must NOT be cancelled by loadHome
  {
    const page = await newMockPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      window.isTauri = true;
      window.__scCalls = [];
      let cb = 0;
      const scTrack = {
        id: "sc:341606513",
        title: "Lạc Trôi (Triple D Remix)",
        artist: "Triple D",
        image: "/dmusic-icon.png",
        duration: 261,
        album: "SoundCloud",
      };
      const scPlaylist = {
        id: "scpl:999001",
        title: "Tuyển Tập Remix Đêm",
        subtitle: "DJ Test · 1 bài",
        image: "/dmusic-icon.png",
        trackCount: 1,
        permalinkUrl: "https://soundcloud.com/test/sets/remix-dem",
      };
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
        transformCallback() { return ++cb; },
        async invoke(cmd, args = {}) {
          window.__scCalls.push({ cmd, args });
          if (cmd === "plugin:event|listen") return ++cb;
          if (cmd === "get_library") return { tracks: [], favorites: [], playlists: [] };
          if (cmd === "get_app_version") return "0.5.5";
          if (cmd === "get_preferences") return { reduced: true, volume: 1 };
          if (cmd === "get_pinned_widgets") return { pinned: [], locked: {}, desktopMode: {} };
          if (cmd === "get_provider_enabled") return true;
          if (cmd === "check_app_update") return { available: false };
          if (cmd === "get_home_recommendations") return { greeting: "Test", subtitle: "", shortcuts: [], discover: [], newReleases: [], source: "live" };
          if (["get_history", "list_subscriptions", "catalog_radio"].includes(cmd)) return [];
          if (cmd === "search_catalog") return { tracks: [], entries: [], nextCursor: null, source: "live" };
          if (cmd === "soundcloud_search") return { tracks: [scTrack], playlists: [scPlaylist], source: "live" };
          if (cmd === "soundcloud_playlist") {
            await new Promise((r) => setTimeout(r, 450));
            return { playlist: scPlaylist, tracks: [scTrack], source: "live" };
          }
          if (cmd === "soundcloud_home") {
            await new Promise((r) => setTimeout(r, 60));
            return { sections: [{ id: "home", title: "Trang chủ SC", playlists: [], tracks: [] }], tracks: [], source: "live" };
          }
          return null;
        },
      };
    });

    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.getByRole("textbox", { name: "Tìm bài hát, nghệ sĩ" }).fill("remix");
    await page.getByRole("tab", { name: "SoundCloud" }).or(page.getByRole("radio", { name: "SoundCloud" })).click();
    await expect(page.getByRole("button", { name: /Tuyển Tập Remix Đêm/ })).toBeVisible();
    await page.getByRole("button", { name: /Tuyển Tập Remix Đêm/ }).click();
    await expect(page.getByRole("heading", { name: "Tuyển Tập Remix Đêm", exact: true })).toBeVisible({ timeout: 5000 });
    await expect(page.getByText("Lạc Trôi (Triple D Remix)").first()).toBeVisible();
    const homeCallsBeforeBack = await page.evaluate(
      () => window.__scCalls.filter((c) => c.cmd === "soundcloud_home").length,
    );
    assert.equal(homeCallsBeforeBack, 0, "soundcloud_home must NOT race and cancel initial playlist open");
    // Going back should cleanly load SoundCloud home
    await page.getByRole("button", { name: /Quay lại SoundCloud/ }).click();
    await expect(page.getByRole("heading", { name: "Trang chủ SC", exact: true })).toBeVisible({ timeout: 5000 });
    assert.deepEqual(errors, []);
    console.log("PASS Bug 1: opening playlist from search renders cleanly without loadHome race");
    await page.close();
  }

  // 3. Verify Bug 2: Slow hls.js dynamic import must NOT overwrite a newer track after rapid switch
  {
    const wav = makeSilentWav(3);
    const page = await newMockPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/__slow_track_b.wav", (route) =>
      route.fulfill({ status: 200, headers: { "content-type": "audio/wav", "access-control-allow-origin": "*" }, body: wav }),
    );
    await page.route("**/hls.js*", async (route) => {
      await new Promise((r) => setTimeout(r, 700));
      await route.continue();
    });
    await page.addInitScript(() => {
      window.isTauri = true;
      let cb = 0;
      const scTrack = {
        id: "sc:111222333",
        title: "Track SC Chậm",
        artist: "SC Artist",
        image: "/dmusic-icon.png",
        duration: 180,
        album: "SoundCloud",
      };
      const audiTrack = {
        id: "audius:fasttrack1",
        title: "Track Audius Mới",
        artist: "Audius Artist",
        image: "/dmusic-icon.png",
        duration: 3,
        album: "Audius",
      };
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
        transformCallback() { return ++cb; },
        async invoke(cmd, args = {}) {
          if (cmd === "plugin:event|listen") return ++cb;
          if (cmd === "get_library") return { tracks: [scTrack, audiTrack], favorites: [], playlists: [] };
          if (cmd === "get_app_version") return "0.5.5";
          if (cmd === "get_preferences") return { reduced: true, volume: 1 };
          if (cmd === "get_pinned_widgets") return { pinned: [], locked: {}, desktopMode: {} };
          if (cmd === "get_provider_enabled") return true;
          if (cmd === "check_app_update") return { available: false };
          if (cmd === "get_home_recommendations") return { greeting: "Test", subtitle: "", shortcuts: [scTrack, audiTrack], discover: [scTrack, audiTrack], newReleases: [], source: "live" };
          if (["get_history", "list_subscriptions", "catalog_radio"].includes(cmd)) return [];
          if (cmd === "get_lyrics") return { syncedLyrics: "", plainLyrics: "", source: null };
          if (cmd === "request_playback") {
            if (args.id === "sc:111222333") {
              return { kind: "stream", url: "http://127.0.0.1:65432/sc-hls/111222333/master.m3u8" };
            }
            return { kind: "stream", url: location.origin + "/__slow_track_b.wav" };
          }
          return null;
        },
      };
    });

    await page.goto(base, { waitUntil: "domcontentloaded" });
    // Click SoundCloud track A (triggers slow dynamic import of hls.js)
    await page.locator("main").getByText("Track SC Chậm", { exact: true }).first().click();
    await page.waitForTimeout(80);
    // Quickly switch to Audius track B before hls.js resolves
    await page.locator("main").getByText("Track Audius Mới", { exact: true }).first().click();
    await expect(page.locator("footer.player .player-track-info strong")).toHaveText("Track Audius Mới");
    // Wait past the 700ms delayed hls.js resolution to confirm stale SC attach does NOT overwrite track B
    await page.waitForTimeout(1000);
    const activeSrc = await page.locator("audio").first().evaluate((el) => el.getAttribute("src") || el.src || "");
    assert.match(activeSrc, /__slow_track_b\.wav/, `Expected Track B src to remain intact, got: ${activeSrc}`);
    assert.ok(!activeSrc.includes("sc-hls"), "Stale SoundCloud HLS attach must NOT overwrite newer track");
    assert.deepEqual(errors, []);
    console.log("PASS Bug 2: slow hls.js import cannot overwrite newly selected track");
    await page.close();
  }

  // 4. Exercise real page actions with controllable, offline backend responses.
  {
    const page = await newMockPage({ viewport: { width: 1280, height: 820 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/__local_b.wav", (route) =>
      route.fulfill({ status: 200, contentType: "audio/wav", body: makeSilentWav(5) }),
    );
    await page.addInitScript(() => {
      window.isTauri = true;
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      window.__scRace = { failSearch: false, calls: [] };
      let cb = 0;
      const track = { id: "sc:123", title: "Kết quả cũ A", artist: "Artist", image: "/dmusic-icon.png", duration: 180, album: "SoundCloud" };
      const local = { ...track, id: "local:456", title: "Nhạc thiết bị B", album: "Thiết bị" };
      const pl = {
        id: "999", title: "Playlist Kiểm Tra Back", subtitle: "Artist · 1 bài",
        image: "/dmusic-icon.png", trackCount: 1, permalinkUrl: "https://soundcloud.com/test/sets/fixture",
      };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
        transformCallback: () => ++cb,
        async invoke(cmd, args = {}) {
          window.__scRace.calls.push({ cmd, args });
          if (cmd === "plugin:event|listen") return ++cb;
          if (cmd === "get_library") return { favorites: [], playlists: [], tracks: [local] };
          if (cmd === "get_history" || cmd === "list_subscriptions") return [];
          if (cmd === "get_preferences") return { reduced: true, volume: 1 };
          if (cmd === "get_provider_enabled") return true;
          if (cmd === "get_app_version") return "0.6.0";
          if (cmd === "get_pinned_widgets") return { pinned: [], locked: {}, desktopMode: {} };
          if (cmd === "check_app_update") return { available: false };
          if (cmd === "system_insets") return { top: 0, bottom: 0 };
          if (cmd === "soundcloud_home") {
            return { sections: [{ id: "s1", title: "Gợi ý", playlists: [pl], tracks: [] }], tracks: [], source: "live" };
          }
          if (cmd === "soundcloud_playlist") {
            const detail = { playlist: pl, tracks: [track], source: "live" };
            if (!args.refresh) return detail;
            return new Promise((resolve) => {
              window.__scRace.releaseRefresh = () => resolve(detail);
            });
          }
          if (cmd === "soundcloud_search") {
            if (window.__scRace.failSearch) throw "network";
            return { tracks: [track], playlists: [], source: "live" };
          }
          if (cmd === "soundcloud_resolve_url") {
            if (window.__scRace.failLinkOnce) {
              window.__scRace.failLinkOnce = false;
              throw "link-timeout";
            }
            return new Promise((resolve) => {
              window.__scRace.releaseLink = () => resolve({ kind: "track", track });
            });
          }
          if (cmd === "request_playback") return { kind: "stream", url: location.origin + "/__local_b.wav" };
          if (cmd === "get_home_recommendations") return { greeting: "Hi", subtitle: "", shortcuts: [], discover: [], newReleases: [], source: "live" };
          return null;
        },
      };
    });

    await page.goto(base, { waitUntil: "domcontentloaded" });
    const nav = page.locator(".main-nav");
    await nav.getByRole("button", { name: "SoundCloud", exact: true }).click();
    await page.getByText("Playlist Kiểm Tra Back", { exact: true }).click();
    const hero = page.locator(".sc-page .collection-hero");
    await expect(hero).toBeVisible();

    // Desktop must NOT render PullToRefresh.
    await expect(page.locator(".ptr-indicator")).toHaveCount(0);
    await page.getByRole("button", { name: "Quay lại SoundCloud" }).click();
    await expect(hero).toHaveCount(0);
    console.log("PASS: Desktop omits PullToRefresh on SoundCloud playlist detail");

    const input = page.getByRole("textbox", { name: "Tìm nhạc hoặc dán link SoundCloud" });
    await input.fill("Từ khóa A");
    await input.press("Enter");
    await expect(page.getByRole("heading", { name: "Kết quả cho “Từ khóa A”" })).toBeVisible();
    await expect(page.getByText("Kết quả cũ A", { exact: true })).toBeVisible();
    await page.evaluate(() => { window.__scRace.failSearch = true; });
    await input.fill("Từ khóa B");
    await input.press("Enter");
    await expect(page.locator(".sc-page").getByRole("alert")).toBeVisible();
    await expect(page.getByText("Kết quả cũ A", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Kết quả cho “Từ khóa B”" })).toHaveCount(0);
    console.log("PASS: a failed new search does not show another query’s tracks");

    await page.evaluate(() => { window.__scRace.failLinkOnce = true; });
    const fixtureUrl = "https://soundcloud.com/test/fixture";
    const homeCalls = () => page.evaluate(() => window.__scRace.calls.filter(
      ({ cmd }) => cmd === "soundcloud_home",
    ).length);
    const homeBefore = await homeCalls();
    await input.fill(fixtureUrl);
    await input.press("Enter");
    await page.waitForFunction(() => window.__scRace.failLinkOnce === false);
    await expect(page.locator(".sc-page").getByRole("alert")).toBeVisible();
    await input.fill("unsent new text");
    await page.locator(".sc-page").getByRole("button", { name: "Thử lại" }).click();
    await page.waitForFunction(() => typeof window.__scRace.releaseLink === "function");
    assert.deepEqual(await page.evaluate(() => window.__scRace.calls.filter(
      ({ cmd }) => cmd === "soundcloud_resolve_url",
    ).map(({ args }) => args.url)), [fixtureUrl, fixtureUrl]);
    assert.equal(await homeCalls(), homeBefore, "retry must not navigate Home");
    console.log("PASS: Retry repeats the failed link, not Home or unsubmitted input");
    await nav.getByRole("button", { name: "Nhạc trên thiết bị", exact: true }).click();
    await expect(page.locator(".sc-page")).toHaveCount(0);
    await page.locator("#main-content").getByText("Nhạc thiết bị B", { exact: true }).click();
    const playerTrack = page.locator("footer.player .player-track-info strong");
    await expect(playerTrack).toHaveText("Nhạc thiết bị B");
    await page.evaluate(async () => {
      window.__scRace.releaseLink();
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    });
    await expect(playerTrack).toHaveText("Nhạc thiết bị B");
    assert.equal(await page.evaluate(() => window.__scRace.calls.some(
      ({ cmd, args }) => cmd === "request_playback" && args.id === "sc:123",
    )), false);
    assert.deepEqual(errors, []);
    console.log("PASS: a resolved link cannot replace playback after leaving SoundCloud");
    await page.close();
  }

  // 4b. Mobile touch PullToRefresh while playlist detail is open, then Back ignores late refresh
  {
    const page = await newMockPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      window.isTauri = true;
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      window.__scRaceMobile = {};
      let cb = 0;
      const track = { id: "sc:123", title: "Track Mobile Back", artist: "Artist", image: "/dmusic-icon.png", duration: 180, album: "SoundCloud" };
      const pl = {
        id: "999", title: "Playlist Kiểm Tra Back", subtitle: "Artist · 1 bài",
        image: "/dmusic-icon.png", trackCount: 1, permalinkUrl: "https://soundcloud.com/test/sets/fixture",
      };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
        transformCallback: () => ++cb,
        async invoke(cmd, args = {}) {
          if (cmd === "plugin:event|listen") return ++cb;
          if (cmd === "get_library") return { favorites: [], playlists: [], tracks: [] };
          if (cmd === "get_history" || cmd === "list_subscriptions") return [];
          if (cmd === "get_preferences") return { reduced: true, volume: 1 };
          if (cmd === "get_provider_enabled") return true;
          if (cmd === "get_app_version") return "0.6.0";
          if (cmd === "get_pinned_widgets") return { pinned: [], locked: {}, desktopMode: {} };
          if (cmd === "check_app_update") return { available: false };
          if (cmd === "system_insets") return { top: 0, bottom: 0 };
          if (cmd === "soundcloud_home") {
            return { sections: [{ id: "s1", title: "Gợi ý", playlists: [pl], tracks: [] }], tracks: [], source: "live" };
          }
          if (cmd === "soundcloud_search") {
            return { tracks: [track], playlists: [pl], source: "live" };
          }
          if (cmd === "search_catalog") {
            return { tracks: [], entries: [], nextCursor: null, source: "live" };
          }
          if (cmd === "soundcloud_playlist") {
            const detail = { playlist: pl, tracks: [track], source: "live" };
            if (!args.refresh) return detail;
            return new Promise((resolve) => {
              window.__scRaceMobile.releaseRefresh = () => resolve(detail);
            });
          }
          if (cmd === "get_home_recommendations") return { greeting: "Hi", subtitle: "", shortcuts: [], discover: [], newReleases: [], source: "live" };
          return null;
        },
      };
    });

    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.getByRole("textbox", { name: "Tìm bài hát, nghệ sĩ" }).fill("remix");
    await page.getByRole("radio", { name: "SoundCloud", exact: true }).click();
    await page.getByText("Playlist Kiểm Tra Back", { exact: true }).click();
    const hero = page.locator(".sc-page .collection-hero");
    await expect(hero).toBeVisible();
    await page.locator("#main-content").evaluate((main) => {
      main.scrollTop = 0;
      const touch = (y) => new Touch({ identifier: 1, target: main, clientX: 120, clientY: y });
      main.dispatchEvent(new TouchEvent("touchstart", { touches: [touch(20)], bubbles: true }));
      main.dispatchEvent(new TouchEvent("touchmove", { touches: [touch(180)], bubbles: true, cancelable: true }));
      main.dispatchEvent(new TouchEvent("touchend", { touches: [], bubbles: true }));
    });
    await page.waitForFunction(() => typeof window.__scRaceMobile.releaseRefresh === "function");
    await page.getByRole("button", { name: "Quay lại SoundCloud" }).click();
    await expect(hero).toHaveCount(0);
    await page.evaluate(() => window.__scRaceMobile.releaseRefresh());
    await expect(page.locator(".ptr-indicator")).toHaveAttribute("data-ptr-state", "idle");
    await expect(hero).toHaveCount(0);
    assert.deepEqual(errors, []);
    console.log("PASS: Back ignores an in-flight SoundCloud playlist refresh (mobile touch)");
    await page.close();
  }

  // 5. Verify Mobile Search Source Tabs (360x800, reduced true & false), clean SoundCloud heading, and PullToRefresh
  for (const reduced of [true, false]) {
    const page = await newMockPage({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript((red) => {
      window.isTauri = true;
      window.__scCalls = [];
      localStorage.setItem("dmusic-reduced-effects", JSON.stringify(red));
      let cb = 0;
      const scTrack = {
        id: "sc:555111",
        title: "Nhac Remix TikTok",
        artist: "Hoang V Bao Viet",
        image: "/dmusic-icon.png",
        duration: 210,
        album: "SoundCloud",
      };
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
        transformCallback() { return ++cb; },
        async invoke(cmd, args = {}) {
          window.__scCalls.push({ cmd, args });
          if (cmd === "plugin:event|listen") return ++cb;
          if (cmd === "get_library") return { tracks: [], favorites: [], playlists: [] };
          if (cmd === "get_app_version") return "0.6.0";
          if (cmd === "get_preferences") return { reduced: red, volume: 1 };
          if (cmd === "get_pinned_widgets") return { pinned: [], locked: {}, desktopMode: {} };
          if (cmd === "get_provider_enabled") return true;
          if (cmd === "check_app_update") return { available: false };
          if (cmd === "get_home_recommendations") return { greeting: "Test", subtitle: "", shortcuts: [], discover: [], newReleases: [], source: "live" };
          if (["get_history", "list_subscriptions", "catalog_radio"].includes(cmd)) return [];
          if (cmd === "search_catalog") return { tracks: [], entries: [], nextCursor: null, source: "cache" };
          if (cmd === "soundcloud_search") return { tracks: [scTrack], playlists: [], source: "cache" };
          if (cmd === "soundcloud_home") {
            return {
              sections: [{ id: "home", title: "Bảng xếp hạng SC", playlists: [], tracks: [scTrack] }],
              tracks: [scTrack],
              source: "cache",
            };
          }
          if (cmd === "list_audius") return { tracks: [], source: "live" };
          return null;
        },
      };
    }, reduced);

    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.getByRole("textbox", { name: "Tìm bài hát, nghệ sĩ" }).fill("Remix");
    const scTab = page.getByRole("radio", { name: "SoundCloud", exact: true });
    await scTab.click();
    await expect(page.locator("section[aria-label='Kết quả SoundCloud'] .track-title strong")).toHaveText("Nhac Remix TikTok");

    const scSection = page.locator("section[aria-label='Kết quả SoundCloud']");
    await expect(scSection).not.toContainText("Đã lưu tạm");
    await expect(scSection).not.toContainText("Remix, Lofi");
    await expect(scSection.getByRole("button", { name: "Làm mới" })).toHaveCount(0);

    const metrics = await page.evaluate(() => {
      const main = document.querySelector("main").getBoundingClientRect();
      const wrap = document.querySelector(".search-tabs-wrap");
      const wrapRect = wrap.getBoundingClientRect();
      const rg = wrap.querySelector("[role='radiogroup']");
      const rgRect = rg.getBoundingClientRect();
      const h1Rect = document.querySelector("main h1").getBoundingClientRect();
      const radios = [...rg.querySelectorAll("[role='radio']")].map((el) => {
        const r = el.getBoundingClientRect();
        return {
          text: el.textContent?.trim(),
          height: r.height,
          whiteSpace: getComputedStyle(el).whiteSpace,
        };
      });
      return {
        mainWidth: main.width,
        wrapWidth: wrapRect.width,
        wrapRight: wrapRect.right,
        mainRight: main.right,
        rgBottom: rgRect.bottom,
        h1Top: h1Rect.top,
        docOverflow: document.documentElement.scrollWidth > window.innerWidth,
        radios,
      };
    });

    assert.equal(metrics.docOverflow, false, `Document overflow must be false (reduced=${reduced})`);
    assert.ok(metrics.wrapRight <= metrics.mainRight + 1, `Tabs wrapper must fit inside main (reduced=${reduced}): ${JSON.stringify(metrics)}`);
    assert.ok(metrics.rgBottom <= metrics.h1Top, `Tabs must never overlap Kết quả tìm kiếm heading (reduced=${reduced}): ${JSON.stringify(metrics)}`);
    for (const r of metrics.radios) {
      assert.equal(r.whiteSpace, "nowrap", `Tab "${r.text}" must not wrap (reduced=${reduced})`);
      assert.ok(r.height <= 42, `Tab "${r.text}" stayed single-line height (${r.height}px, reduced=${reduced})`);
    }

    // Trigger PullToRefresh on SoundCloud search results via touch swipe-down at top
    const pullDown = async () => {
      await page.evaluate(() => {
        const main = document.querySelector("#main-content");
        main.scrollTop = 0;
        const touch = (y) => new Touch({ identifier: 1, target: main, clientX: 120, clientY: y });
        main.dispatchEvent(new TouchEvent("touchstart", { touches: [touch(20)], bubbles: true }));
        main.dispatchEvent(new TouchEvent("touchmove", { touches: [touch(180)], bubbles: true, cancelable: true }));
        main.dispatchEvent(new TouchEvent("touchend", { touches: [], bubbles: true }));
      });
    };
    await pullDown();
    await expect(page.locator(".ptr-indicator")).toHaveAttribute("data-ptr-state", /ready|refreshing/);
    await expect(page.locator(".ptr-indicator")).toHaveAttribute("data-ptr-state", "idle", { timeout: 4000 });
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.__scCalls.some((c) => c.cmd === "soundcloud_search" && c.args.refresh === true),
        ),
      )
      .toBe(true);

    // Clicking rightmost Audius tab scrolls smoothly within .search-tabs-wrap without page overflow
    await page.getByRole("radio", { name: "Audius", exact: true }).click();
    await expect(page.locator("#nghe-truc-tiep")).toBeVisible();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);

    // Clear search and test PullToRefresh on dedicated SoundCloud page (touch device)
    await page.getByRole("textbox", { name: "Tìm bài hát, nghệ sĩ" }).fill("");
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator(".main-nav").getByRole("button", { name: /SoundCloud/ }).click();
    await expect(page.locator(".sc-page")).toBeVisible();
    await expect(page.locator(".sc-hero")).toHaveCount(0);
    await expect(page.locator(".sc-refresh-btn")).toHaveCount(0);
    await pullDown();
    await expect(page.locator(".ptr-indicator")).toHaveAttribute("data-ptr-state", /ready|refreshing/);
    await expect(page.locator(".ptr-indicator")).toHaveAttribute("data-ptr-state", "idle", { timeout: 4000 });
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.__scCalls.some((c) => c.cmd === "soundcloud_home" && c.args.refresh === true),
        ),
      )
      .toBe(true);
    await page.setViewportSize({ width: 360, height: 800 });

    if (reduced) {
      // Freeze the debounce clock to start a real refresh while the queued search is pending.
      await page.clock.install();
      await page.clock.pauseAt(Date.now() + 1000);
      const pendingQuery = "Kiểm tra debounce";
      await page.getByRole("textbox", { name: "Tìm bài hát, nghệ sĩ" }).fill(pendingQuery);
      await page.getByRole("radio", { name: "SoundCloud", exact: true }).evaluate((el) => el.click());
      await expect(page.locator("section[aria-label='Kết quả SoundCloud']")).toBeVisible();
      await page.locator("#main-content").evaluate((main) => {
        main.scrollTop = 0;
        const touch = (y) => new Touch({ identifier: 1, target: main, clientX: 100, clientY: y });
        main.dispatchEvent(new TouchEvent("touchstart", { touches: [touch(10)], bubbles: true }));
        main.dispatchEvent(new TouchEvent("touchmove", { touches: [touch(170)], bubbles: true, cancelable: true }));
        main.dispatchEvent(new TouchEvent("touchend", { touches: [], bubbles: true }));
      });
      await page.clock.runFor(500);
      const matchingCalls = await page.evaluate((query) => window.__scCalls
        .filter(({ cmd, args }) => cmd === "soundcloud_search" && args.query === query)
        .map(({ args }) => args.refresh), pendingQuery);
      assert.deepEqual(matchingCalls, [true]);
      console.log("PASS: a global search refresh cancels its queued debounced request");
    }

    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log("PASS Bug 5 & 6: mobile search tabs single-line/scrollable, clean SoundCloud UI, PullToRefresh refreshes SoundCloud search & home");
} finally {
  await browser.close();
}
