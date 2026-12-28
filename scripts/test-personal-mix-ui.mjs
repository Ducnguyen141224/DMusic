// Run against a local preview. The audio is silent PCM generated in memory.
import { chromium, expect } from "@playwright/test";

const base = process.env.DMUSIC_BASE_URL || "http://127.0.0.1:1420";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const wav = Buffer.alloc(44 + 8000 * 2 * 30);
wav.write("RIFF"); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28);
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
wav.write("data", 36); wav.writeUInt32LE(wav.length - 44, 40);

try {
  for (const mode of ["auto", "off", "android"]) {
    const autoRadio = mode !== "off";
    const page = await browser.newPage(mode === "android" ? { userAgent: "Mozilla/5.0 (Linux; Android 14)" } : {});
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== new URL(base).origin) return route.abort();
      if (url.pathname.endsWith(".wav")) return route.fulfill({ body: wav, contentType: "audio/wav" });
      return route.continue();
    });
    await page.addInitScript(autoRadio => {
      window.isTauri = true;
      window.calls = [];
      window.writes = [];
      if (/Android/.test(navigator.userAgent)) window.__dmusicPendingWidgetMix = "mix";
      // The standby deck is a detached Audio element.
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        if (this instanceof HTMLAudioElement) window.deck = this;
        return play.call(this);
      };
      const make = (n, title, genre = "Ballad") => ({
        id: "ytm:mixfixture" + n, title, genre, artist: "Artist " + n, album: "YouTube Music",
        image: "/dmusic-icon.png", duration: 30,
      });
      const a = make(1, "Mây hồng"), b = make(2, "Đêm xa"), c = make(3, "Hạ cuối");
      const other = make(4, "Bến vắng", "Bolero"), discovery = make(5, "Lạ thay");
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
        transformCallback: () => 1, unregisterCallback() {},
        async invoke(cmd, args = {}) {
          if (cmd === "plugin:event|listen") return 1;
          if (cmd === "get_library") return { tracks: [a, b, other], playlists: [], favorites: [other.id, b.id] };
          if (cmd === "get_history") {
            if (/Android/.test(navigator.userAgent)) await new Promise(resolve => setTimeout(resolve, 150));
            return [a.id];
          }
          if (cmd === "start_native_playback") {
            window.writes.push([args.id, args.update, args.tracks.map(t => t.id)]);
            window.state = { id: args.id, source: "music", playing: true, position: 1, duration: 30 };
          }
          if (cmd === "native_player") return window.state || { playing: false };
          if (cmd === "get_home_recommendations") return {
            greeting: "Test mix", subtitle: "", shortcuts: [other], discover: [discovery],
            newReleases: [], affinityIds: [a.id], skippedIds: [], source: "cache",
          };
          if (cmd === "request_playback") return { kind: "stream", url: URL.createObjectURL(await (await fetch("/silent.wav")).blob()) };
          if (cmd === "catalog_radio") {
            window.calls.push(args.id);
            return [other, c, { ...discovery, id: "yt:video123456" }];
          }
          if (cmd === "get_provider_enabled") return true;
          if (cmd === "get_preferences") return { reduced: true, autoRadio };
          if (cmd === "get_pinned_widgets") return { pinned: [], locked: {} };
          if (cmd === "check_app_update") return { available: false };
          if (cmd === "get_app_version") return "0.7.3";
          return null;
        },
      };
    }, autoRadio);
    await page.goto(base);
    await expect(page.getByRole("heading", { name: "Test mix" })).toBeVisible({ timeout: 20000 });
    if (mode === "android") {
      await expect.poll(() => page.evaluate(() => window.writes)).toEqual([
        ["ytm:mixfixture1", false, ["ytm:mixfixture1", "ytm:mixfixture2"]],
        ["ytm:mixfixture1", true, ["ytm:mixfixture1", "ytm:mixfixture2", "ytm:mixfixture3"]],
      ]);
      expect(await page.evaluate(() => window.__dmusicPendingWidgetMix)).toBeUndefined();
      expect(errors).toEqual([]);
      console.log("PASS Android widget cold launch and native queue update (mock IPC)");
      await page.close();
      continue;
    }
    const mix = page.locator(".hero-actions").getByRole("button", { name: "Phát Mix của bạn" });
    const now = page.locator(".player-track-info");
    await mix.click();
    await expect(now).toContainText("Mây hồng");
    const playingTime = () => page.evaluate(() => window.deck && !window.deck.paused ? window.deck.currentTime : 0);
    await expect.poll(playingTime).toBeGreaterThan(0.6);
    await mix.click();
    expect(await playingTime()).toBeGreaterThan(0.5);
    await page.locator("footer.player").getByRole("button", { name: "Bài tiếp theo" }).click();
    await expect(now).toContainText("Đêm xa");
    await expect.poll(playingTime).toBeGreaterThan(0.2);
    await page.evaluate(() => {
      const el = window.deck;
      el.currentTime = el.duration - 0.15;
    });
    if (autoRadio) {
      await expect(now).toContainText("Hạ cuối");
      await expect.poll(playingTime).toBeGreaterThan(0.2);
    } else {
      await expect.poll(playingTime).toBe(0);
      await expect(now).toContainText("Đêm xa");
      expect(await page.evaluate(() => window.calls)).toEqual([]);
    }
    expect(errors).toEqual([]);
    console.log("PASS Mix, resume, next, ended, autoRadio=" + autoRadio);
    await page.close();
  }
} finally {
  await browser.close();
}
