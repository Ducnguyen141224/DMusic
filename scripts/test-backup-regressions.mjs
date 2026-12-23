// Production React entry points with mocked Tauri filesystem + IPC. No provider/network traffic.
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { readFileSync } from "node:fs";

const { maxBytes } = JSON.parse(readFileSync(new URL("../src/backup-limits.json", import.meta.url), "utf8"));
const base = process.env.DMUSIC_BASE_URL || "http://127.0.0.1:1420";
const browser = await chromium.launch({
  ...(process.env.DMUSIC_CHROMIUM_PATH ? { executablePath: process.env.DMUSIC_CHROMIUM_PATH } : { channel: process.env.DMUSIC_BROWSER || "chrome" }),
  headless: true,
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  await page.route("**/*", route => new URL(route.request().url()).origin === new URL(base).origin ? route.continue() : route.abort());
  await page.addInitScript(() => {
    window.isTauri = true;
    const library = { favorites: [], playlists: [], tracks: [] };
    const state = window.backupTest = { saves: 0, imports: [], settle: null };
    let cb = 0;
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
      transformCallback: () => ++cb,
      async invoke(cmd, args = {}) {
        if (cmd === "save_library_backup") {
          state.saves++;
          return new Promise((resolve, reject) => {
            state.settle = result => result === "error" ? reject("storage") : resolve(result === "saved");
          });
        }
        if (cmd === "import_library") {
          state.imports.push({ bytes: new Blob([args.document]).size, favorites: JSON.parse(args.document).favorites.length });
          return library;
        }
        if (cmd === "get_library") return library;
        if (cmd === "plugin:event|listen") return ++cb;
        if (cmd === "get_app_version") return "0.6.0";
        if (cmd === "get_preferences") return { reduced: true };
        if (cmd === "get_home_recommendations") return { greeting: "test", subtitle: "", shortcuts: [], discover: [], newReleases: [] };
        if (cmd === "get_pinned_widgets") return { pinned: [], locked: {}, desktopMode: {} };
        if (cmd === "get_provider_enabled") return false;
        if (cmd === "get_history" || cmd === "list_subscriptions") return [];
        if (cmd === "check_app_update") return { available: false };
        if (cmd === "google_oauth_status") return { connected: false, platform: "desktop" };
        return null;
      },
    };
  });
  await page.goto(base);
  await page.getByRole("button", { name: "Mở cài đặt", exact: true }).click();
  const exportBtn = page.getByRole("button", { name: "Xuất thư viện", exact: true });
  for (const [n, outcome] of ["cancel", "error", "saved"].entries()) {
    await exportBtn.click();
    await expect(page.getByRole("button", { name: "Đang xuất file", exact: true })).toBeDisabled();
    await expect.poll(() => page.evaluate(() => window.backupTest.saves)).toBe(n + 1);
    await page.evaluate(v => window.backupTest.settle(v), outcome);
    await expect(exportBtn).toBeEnabled();
    if (outcome === "error") await expect(page.getByText("Không đọc hoặc lưu được dữ liệu DMusic.", { exact: true })).toBeVisible();
    if (outcome === "saved") await expect(page.getByText("Đã lưu bản sao lưu thư viện.", { exact: true })).toBeVisible();
    else await expect(page.getByText("Đã lưu bản sao lưu thư viện.", { exact: true })).toHaveCount(0);
  }
  const tracks = Array.from({ length: 6500 }, (_, i) => ({
    id: "ytm:" + String(i).padStart(11, "0"), title: "Nhạc lưu trữ số " + i + " — " + "ấ".repeat(32),
    artist: "Nghệ sĩ".repeat(7), album: "Bộ sưu tập".repeat(4), image: "https://i.ytimg.com/vi/example/hqdefault.jpg", duration: 180,
  }));
  const raw = Buffer.from(JSON.stringify({ version: 1, favorites: tracks.map(t => t.id), playlists: [], tracks }, null, 2));
  assert.ok(raw.length > 2_100_000 && raw.length < maxBytes);
  const input = page.getByLabel("File dự phòng JSON", { exact: true });
  await input.setInputFiles({ name: "valid.json", mimeType: "application/json", buffer: raw });
  await expect.poll(() => page.evaluate(() => window.backupTest.imports)).toEqual([{ bytes: raw.length, favorites: 6500 }]);
  await expect(page.getByText("Đã gộp dữ liệu vào thư viện.", { exact: true })).toBeVisible();
  await input.setInputFiles({ name: "large.json", mimeType: "application/json", buffer: Buffer.alloc(maxBytes + 1, 32) });
  await expect(page.getByText("Bản sao lưu vượt giới hạn 16 MiB.", { exact: true })).toBeVisible();
  assert.equal(await page.evaluate(() => window.backupTest.imports.length), 1);
  assert.deepEqual(errors, []);
  console.log(`PASS backup React/IPC: cancel, write error, success, ${raw.length}-byte import, oversize blocked before IPC`);
} finally {
  await browser.close();
}
