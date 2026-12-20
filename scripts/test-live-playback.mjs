// Uses generated test media and a rolling HLS playlist; no account or network provider needed.
import { chromium, expect } from "@playwright/test";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { resolve, extname } from "node:path";

const fixture = resolve("test-results/live-hls-fixture");
await mkdir(fixture, { recursive: true });
const generated = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y",
  "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=15", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
  "-t", "180", "-c:v", "libx264", "-preset", "ultrafast", "-g", "30", "-sc_threshold", "0", "-pix_fmt", "yuv420p",
  "-c:a", "aac", "-b:a", "64k", "-f", "hls", "-hls_time", "2", "-hls_list_size", "0",
  "-hls_segment_filename", resolve(fixture, "seg%d.ts"), resolve(fixture, "generated.m3u8")], { encoding: "utf8" });
if (generated.status !== 0) throw new Error(generated.stderr || "ffmpeg failed");
let started = Date.now();
let outage = false;
let playlistRequests = 0;
const mime = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".png": "image/png", ".ts": "video/mp2t" };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const path = url.pathname;
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  if (req.method === "OPTIONS") { res.writeHead(204).end(); return; }
  if (path === "/control/outage") {
    if (url.searchParams.get("reset") === "1") started = Date.now();
    outage = url.searchParams.get("enabled") === "1";
    res.end(JSON.stringify({ outage })); return;
  }
  if (path.startsWith("/fixture/")) {
    if (outage) { res.writeHead(503).end(); return; }
    if (path.endsWith(".m3u8")) {
      playlistRequests++;
      const live = !path.includes("vod");
      const edge = live ? 24 + Math.floor((Date.now() - started) / 2000) : 16;
      const first = live ? edge - 12 : 0;
      const body = ["#EXTM3U", "#EXT-X-VERSION:3", "#EXT-X-TARGETDURATION:2", `#EXT-X-MEDIA-SEQUENCE:${first}`];
      body.push(`#EXT-X-DISCONTINUITY-SEQUENCE:${Math.floor(first / 90)}`);
      for (let i = first; i < edge; i++) {
        if (i > first && i % 90 === 0) body.push("#EXT-X-DISCONTINUITY");
        body.push("#EXTINF:2.000,", `seg${i % 90}.ts`);
      }
      if (!live) body.push("#EXT-X-ENDLIST");
      res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
      res.end(body.join("\n") + "\n"); return;
    }
    try { res.setHeader("Content-Type", "video/mp2t"); res.end(await readFile(resolve(fixture, path.split("/").pop()))); }
    catch { res.writeHead(404).end(); }
    return;
  }
  try {
    const asset = path === "/" ? "index.html" : path.slice(1);
    if (asset.includes("..")) { res.writeHead(400).end(); return; }
    res.setHeader("Content-Type", mime[extname(asset)] || "application/octet-stream");
    res.end(await readFile(resolve("dist", asset)));
  } catch { res.writeHead(404).end(); }
});
await new Promise(done => server.listen(Number(process.env.DMUSIC_LIVE_FIXTURE_PORT || 0), "127.0.0.1", done));
const base = `http://127.0.0.1:${server.address().port}`;
if (process.env.DMUSIC_LIVE_FIXTURE_ONLY === "1") {
  console.log("LIVE_FIXTURE_READY", base, "PID", process.pid);
  await new Promise(done => {
    const stop = () => { server.closeAllConnections(); server.close(done); };
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
  });
  process.exit(0);
}
const browser = await chromium.launch({ channel: "chrome", headless: true });
const errors = [];
async function openPlayer(live) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
  page.on("pageerror", e => errors.push(e.message));
  await page.addInitScript(({ base, live }) => {
    window.isTauri = true;
    window.playbackRequests = [];
    const video = { id: "livetest001", title: "HLS fixture", channelId: "fixture", channelName: "Fixture", channelAvatar: "", channelVerified: false,
      thumbnail: "", duration: live ? 0 : 32, viewCount: 1, publishedAt: null, publishedText: "", isLive: live };
    const feed = { videos: [video], channels: [], source: "live" };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
      transformCallback: () => 1, unregisterCallback: () => {}, convertFileSrc: p => p,
      invoke: async (cmd, args = {}) => {
        if (cmd === "request_video_playback") {
          window.playbackRequests.push(args);
          return { kind: "hls", url: `${base}/fixture/${live ? "live" : "vod"}.m3u8`, subtitles: [] };
        }
        if (cmd === "get_library") return { favorites: [], playlists: [], tracks: [] };
        if (cmd === "get_home_recommendations") return { greeting: "Chào buổi tối", subtitle: "", shortcuts: [], discover: [], newReleases: [], source: "live" };
        if (cmd.startsWith("youtube_") && cmd !== "youtube_watch") return cmd === "youtube_sponsor_segments" ? [] : feed;
        if (cmd === "youtube_watch") return { ...video, description: "", chapters: [], recommended: [], source: "live" };
        if (["list_subscriptions", "get_history", "list_local_tracks"].includes(cmd)) return [];
        if (cmd === "google_oauth_status") return { configured: false, connected: false, platform: "desktop", lastSyncedAt: null };
        if (cmd === "get_provider_enabled") return false;
        if (cmd === "get_app_version") return "0.4.6";
        return null;
      },
    };
  }, { base, live });
  await page.goto(base);
  await page.locator(".main-nav").getByRole("button", { name: "YouTube", exact: true }).click();
  await page.locator(".yt-thumb-btn").first().click();
  const video = page.locator("video.yt-video-el");
  await expect.poll(() => video.evaluate(el => el.currentTime), { timeout: 25000 }).toBeGreaterThan(1);
  return { page, video };
}

try {
  const { page, video } = await openPlayer(true);
  console.log("LIVE_STARTED");
  await expect(page.getByRole("button", { name: "Về thời điểm trực tiếp" })).toHaveCount(1);
  const before = await video.evaluate(el => el.currentTime);
  await expect.poll(() => video.evaluate(el => el.currentTime), { timeout: 12000 }).toBeGreaterThan(before + 3);
  await page.keyboard.press("k");
  await expect.poll(() => video.evaluate(el => el.paused)).toBe(true);
  await page.waitForTimeout(3500);
  expect(await video.evaluate(el => el.paused)).toBe(true);
  await page.keyboard.press("k");
  outage = true;
  console.log("LIVE_OUTAGE_STARTED");
  await page.waitForTimeout(30000);
  outage = false;
  console.log("LIVE_NETWORK_RESTORED");
  const stalledAt = await video.evaluate(el => el.currentTime);
  await expect.poll(() => video.evaluate(el => el.currentTime), { timeout: 45000 }).toBeGreaterThan(stalledAt + 2);
  await expect(page.locator(".yt-player-error")).toHaveCount(0);
  expect(await page.evaluate(() => window.playbackRequests.some(r => r.live && r.refresh))).toBe(true);
  await page.getByRole("slider", { name: "Tiến độ video" }).focus();
  for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowLeft");
  expect(await video.evaluate(el => el.currentTime >= el.seekable.start(el.seekable.length - 1) - 0.2)).toBe(true);
  await page.getByRole("button", { name: "Về thời điểm trực tiếp" }).click({ force: true });
  await expect.poll(() => video.evaluate(el => el.readyState), { timeout: 15000 }).toBeGreaterThanOrEqual(3);
  await page.screenshot({ path: "test-results/live-playback-recovered.png" });
  console.log("PASS live playlist updates, pause/resume, 30s outage recovery, DVR bounds and return to live", { playlistRequests });
  await page.close();

  const vod = await openPlayer(false);
  await expect(vod.page.getByRole("button", { name: "Về thời điểm trực tiếp" })).toHaveCount(0);
  await vod.video.evaluate(el => { el.currentTime = 15; });
  await expect.poll(() => vod.video.evaluate(el => el.currentTime), { timeout: 10000 }).toBeGreaterThan(16);
  expect(await vod.page.evaluate(() => window.playbackRequests.every(r => r.live === false && !r.refresh))).toBe(true);
  await expect(vod.page.locator(".yt-player-error")).toHaveCount(0);
  await vod.page.close();
  if (errors.length) throw new Error(errors.join("\n"));
  console.log("PASS normal video playback and seeking retain the existing behavior");
} finally {
  await browser.close();
  server.closeAllConnections();
  await new Promise(done => server.close(done));
}
