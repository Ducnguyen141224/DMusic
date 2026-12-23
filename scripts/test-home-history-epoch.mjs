// Run against a local Vite or production preview; uses mock IPC and never contacts a provider.
import { chromium, expect } from "@playwright/test";

const base = process.env.DMUSIC_BASE_URL || "http://127.0.0.1:1420";
const browser = await chromium.launch({
  ...(process.env.DMUSIC_CHROMIUM_PATH
    ? { executablePath: process.env.DMUSIC_CHROMIUM_PATH }
    : { channel: process.env.DMUSIC_BROWSER || "chrome" }),
  headless: true,
});
try {
  for (const pendingKind of ["startup", "refresh"]) {
    const page = await browser.newPage();
    try {
      await page.route("**/*", route =>
        new URL(route.request().url()).origin === new URL(base).origin ? route.continue() : route.abort());
      page.on("dialog", dialog => dialog.accept());
      await page.addInitScript(mode => {
        window.isTauri = true;
        localStorage.setItem("dmusic-reduced-effects", "true");
        const track = {
          id: "ytm:oldTrack001", title: "Trước lúc xóa", artist: "Test",
          album: "", image: "/dmusic-icon.png", duration: 125,
        };
        const rec = { greeting: "Bộ cũ", subtitle: "", shortcuts: [track], discover: [], newReleases: [], source: "cache" };
        const fresh = { ...rec, greeting: "Bộ mới", shortcuts: [] };
        const bridge = window.historyRace = { cleared: false, pending: [], fresh: 0, finish() {
          this.pending.splice(0).forEach(resolve => resolve(rec));
        } };
        let cb = 0;
        window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
        window.__TAURI_INTERNALS__ = {
          metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
          transformCallback: () => ++cb,
          async invoke(cmd, args = {}) {
            if (cmd === "plugin:event|listen") return ++cb;
            if (cmd === "get_library") return { tracks: [track], playlists: [], favorites: [] };
            if (cmd === "get_history") return bridge.cleared ? [] : [track.id];
            if (cmd === "clear_history") { bridge.cleared = true; return; }
            if (cmd === "get_home_recommendations") {
              if (bridge.cleared) { bridge.fresh++; return fresh; }
              if (mode === "startup" || args.refresh) return new Promise(resolve => bridge.pending.push(resolve));
              return rec;
            }
            if (cmd === "get_provider_enabled") return true;
            if (cmd === "get_preferences") return { reduced: true };
            if (cmd === "get_pinned_widgets") return { pinned: [], locked: {} };
            if (cmd === "check_app_update") return { available: false };
            if (cmd === "get_app_version") return "0.6.0";
            return null;
          },
        };
      }, pendingKind);
      await page.goto(base);
      if (pendingKind === "refresh") {
        await page.locator(".hero-actions").getByRole("button", { name: "Làm mới đề xuất", exact: true }).click();
      }
      await page.waitForFunction(() => window.historyRace.pending.length > 0, null, { polling: 100, timeout: 20000 });
      await page.getByRole("button", { name: "Xem tất cả playlist", exact: true }).click();
      await page.getByRole("button", { name: "Lịch sử nghe", exact: true }).click();
      const clear = page.getByRole("button", { name: "Xóa lịch sử", exact: true });
      await clear.click();
      await expect(clear).toHaveCount(0);
      await page.evaluate(() => window.historyRace.finish());
      await page.locator(".main-nav").getByRole("button", { name: "Trang chủ", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Bộ cũ" })).toHaveCount(0);
      await expect(page.locator(".recent-section .recent-item")).toHaveCount(0);
      const refresh = page.locator(".hero-actions button").filter({ hasText: /Làm mới/ });
      // A stale request must not leave the valid next refresh permanently disabled.
      await refresh.click();
      await expect(page.getByRole("heading", { name: "Bộ mới" })).toBeVisible();
      console.log("PASS clear during " + pendingKind + " drops stale results; next refresh works");
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
