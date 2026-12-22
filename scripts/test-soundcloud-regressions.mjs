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
  channel: process.env.DMUSIC_BROWSER || "chrome",
  headless: true,
  args: ["--autoplay-policy=no-user-gesture-required"],
});

try {
  // 2. Verify Bug 1: Opening a SoundCloud playlist from global search must NOT be cancelled by loadHome
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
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
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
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
} finally {
  await browser.close();
}
