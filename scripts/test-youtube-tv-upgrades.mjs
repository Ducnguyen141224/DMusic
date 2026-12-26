import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";

const PORT = 4199;
const URL = `http://127.0.0.1:${PORT}/`;

function startPreview() {
  return spawn(
    process.execPath,
    [path.join(process.cwd(), "node_modules", "vite", "bin", "vite.js"), "preview", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"],
    { stdio: "ignore" },
  );
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Preview server did not start at ${url}`);
}

const server = startPreview();
let browser;

try {
  await waitForServer(URL);
  browser = await chromium.launch({ channel: process.env.DMUSIC_BROWSER || "chromium", headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 820 } });
  const page = await context.newPage();

  // Inject Tauri IPC mock before app mounts
  await page.addInitScript(() => {
    window.isTauri = true;
    localStorage.setItem("dmusic-reduced-effects", "true");
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    const calls = [];
    let tvConnected = false;
    let pollCount = 0;

    const sampleVideo = (id, title, channelName, opts = {}) => ({
      id,
      title,
      channelId: opts.channelId || "UC_x5XG1OV2P6uZZ5FSM9Ttw",
      channelName,
      channelAvatar: "",
      channelVerified: Boolean(opts.verified),
      thumbnail: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='320' height='180'%3E%3Crect width='320' height='180' fill='%23222'/%3E%3C/svg%3E",
      duration: opts.duration ?? 240,
      viewCount: 150000,
      publishedAt: 1765000000,
      publishedText: "1 ngày trước",
      isLive: Boolean(opts.isLive),
    });

    window.__DMUSIC_TEST_CALLS = calls;
    window.__TAURI_INTERNALS__ = {
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { windowLabel: "main", label: "main" },
      },
      convertFileSrc: (p) => p,
      transformCallback: () => 1,
      invoke: async (cmd, args = {}) => {
        calls.push({ cmd, args });
        if (cmd === "plugin:event|listen") return 1;
        switch (cmd) {
          case "get_library":
            return { favorites: [], playlists: [], tracks: [] };
          case "get_history":
            return [];
          case "get_provider_enabled":
            return true;
          case "get_preferences":
            return null;
          case "set_preferences":
          case "record_play":
          case "record_play_event":
          case "youtube_prefetch_stream":
          case "youtube_sponsor_viewed":
          case "sync_android_widget_config":
          case "publish_widget_state":
            return null;
          case "get_app_version":
            return "0.6.0";
          case "get_pinned_widgets":
            return { pinned: [], locked: {}, desktopMode: {} };
          case "widget_pinned":
            return false;
          case "system_insets":
            return { top: 0, bottom: 0 };
          case "catalog_charts":
            return { tracks: [], entries: [], nextCursor: null, source: "live" };
          case "get_home_recommendations":
            return { greeting: "Chào bạn", subtitle: "", shortcuts: [], discover: [], newReleases: [], source: "live" };
          case "list_subscriptions":
            return [
              { channelId: "UC_x5XG1OV2P6uZZ5FSM9Ttw", name: "Kênh Mẫu", avatar: "", handle: "@kenhmau", subscribedAt: 1765000000 },
            ];
          case "google_oauth_status":
            return { configured: true, connected: false, platform: "desktop", lastSyncedAt: null, profile: null };
          case "yt_tv_status":
            return {
              connected: tvConnected,
              account: tvConnected ? { name: "TV Test User", handle: "@tvtest", avatar: "" } : null,
              lastSyncedAt: tvConnected ? 1765000100 : null,
            };
          case "yt_tv_start_login":
            return {
              deviceCode: "DEV123",
              userCode: "ABCD-EFGH",
              verificationUrl: "https://www.youtube.com/activate?user_code=ABCD-EFGH",
              interval: 3,
              expiresIn: 1800,
            };
          case "yt_tv_poll_login":
            pollCount += 1;
            tvConnected = true;
            return {
              status: "approved",
              account: { name: "TV Test User", handle: "@tvtest", avatar: "" },
            };
          case "yt_tv_sync_channels":
            return [
              { channelId: "UC_x5XG1OV2P6uZZ5FSM9Ttw", name: "Kênh Mẫu TV", avatar: "", handle: "@kenhmau", subscribedAt: 1765000000 },
            ];
          case "yt_tv_disconnect":
            tvConnected = false;
            return null;
          case "youtube_home":
            return {
              videos: [
                sampleVideo("dQw4w9WgXcQ", "CLICKBAIT TITLE?!", "Kênh A", { verified: true }),
                sampleVideo("7u4g483WTzw", "Video Thu Hai", "Kênh B"),
              ],
              channels: [],
              source: "live",
              continuation: tvConnected ? "CONT_HOME_2" : null,
              feedOrigin: tvConnected ? "tv" : "fallback",
            };
          case "youtube_feed_continue":
            return {
              videos: [sampleVideo("zoEtcR5EW08", "Video Trang Hai", "Kênh C")],
              channels: [],
              source: "live",
              continuation: null,
              feedOrigin: "tv",
            };
          case "youtube_history":
            return { videos: [], channels: [], source: "live", continuation: null, feedOrigin: "local" };
          case "youtube_category_feed":
            return {
              videos: [sampleVideo("jNQXAC9IVRw", "Mix Nhac TV", "Music Channel")],
              channels: [],
              source: "live",
              continuation: null,
              feedOrigin: "tv_topic",
            };
          case "yt_local_watch_history":
          case "yt_search_history":
            return [];
          case "yt_history_paused":
            return false;
          case "yt_record_watch_history":
          case "yt_record_search_history":
            return null;
          case "youtube_subscriptions_feed":
            return {
              videos: [sampleVideo("dQw4w9WgXcQ", "Sub Video", "Kênh Mẫu TV")],
              channels: [],
              source: "live",
              continuation: null,
              feedOrigin: tvConnected ? "tv" : "fallback",
            };
          case "youtube_watch":
            return {
              id: args.id,
              title: "CLICKBAIT TITLE?!",
              description: "Mô tả kiểm thử",
              channelId: "UC_x5XG1OV2P6uZZ5FSM9Ttw",
              channelName: "Kênh A",
              channelAvatar: "",
              channelSubscribers: 120000,
              channelVerified: true,
              viewCount: 500000,
              likeCount: 12500,
              publishedText: "2 ngày trước",
              isLive: false,
              chapters: [],
              recommended: [],
              source: "live",
            };
          case "youtube_ryd_votes":
            return { likes: 12500, dislikes: 342, views: 500000, rating: 4.8 };
          case "youtube_dearrow_batch":
            return {
              dQw4w9WgXcQ: { title: "Clean DeArrow Title" },
            };
          case "youtube_sponsor_segments":
            return [
              { start: 20, end: 50, category: "sponsor", action: "skip", uuid: "seg-uuid-1" },
              { start: 100, end: 115, category: "selfpromo", action: "skip", uuid: "seg-uuid-2" },
            ];
          case "request_video_playback":
            return {
              kind: "direct",
              url: "http://127.0.0.1:1/video.mp4",
              subtitles: [],
              storyboard: {
                urlTemplate: "https://i.ytimg.com/sb/dQw4w9WgXcQ/storyboard3_L1/M$M.jpg?sigh=abc",
                width: 160,
                height: 90,
                count: 25,
                cols: 5,
                rows: 5,
                intervalMs: 10000,
              },
            };
          case "youtube_search_suggestions":
            return ["nhạc lofi chill", "tui tên bô live"];
          case "youtube_comments":
            return {
              comments: [
                {
                  id: "c1",
                  author: "@listener",
                  authorAvatar: "",
                  text: "Bình luận thử từ InnerTube WEB",
                  publishedText: "1 giờ trước",
                  likeText: "15",
                  replyCount: 2,
                  isOwner: false,
                },
              ],
              continuation: args.continuation ? null : "CMORE",
              totalText: "120 bình luận",
              topToken: "TOP",
              newestToken: "NEW",
            };
          case "yt_tv_like_video":
          case "yt_tv_subscribe_channel":
          case "yt_tv_send_live_chat":
            return null;
          case "youtube_stream_backend_mode":
            return "innertube_first";
          case "youtube_set_stream_backend_mode":
            return args.mode;
          default:
            return null;
        }
      },
    };
  });

  // Override window.open so TV login doesn't pop a real browser tab
  await page.addInitScript(() => {
    window.open = () => null;
    localStorage.setItem("dmusic-yt-dearrow", "0");
    localStorage.setItem("dmusic-yt-sb-modes", JSON.stringify({ sponsor: "skip", selfpromo: "ask" }));
  });

  await page.goto(URL, { waitUntil: "domcontentloaded" });

  // Switch to YouTube tab in app navigation
  await page.locator(".main-nav").getByRole("button", { name: "YouTube", exact: true }).click();

  await page.getByText("CLICKBAIT TITLE?!").waitFor({ timeout: 10000 });

  // 1. Test hover prefetch debounce (~400ms)
  const card = page.locator(".yt-card").first();
  await card.hover();
  await page.waitForTimeout(550);
  const prefetchCalled = await page.evaluate(() =>
    window.__DMUSIC_TEST_CALLS.some(
      (c) => c.cmd === "youtube_prefetch_stream" && c.args.id === "dQw4w9WgXcQ",
    ),
  );
  assert.equal(prefetchCalled, true, "Hovering card > 400ms must trigger youtube_prefetch_stream");

  // 2. Test YouTube TV activation code flow via Sign in -> Load more -> Âm nhạc chip -> Lịch sử
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByText("ABCD-EFGH").waitFor({ timeout: 5000 });
  // Wait for poll interval (~3s) to auto-approve
  try {
    await page.getByRole("button", { name: /Tải thêm video/i }).waitFor({ timeout: 8000 });
  } catch (err) {
    console.log("TV_DEBUG_CALLS:", await page.evaluate(() => window.__DMUSIC_TEST_CALLS.map((c) => c.cmd)));
    throw err;
  }
  await page.getByRole("button", { name: /Tải thêm video/i }).click();
  await page.getByText("Video Trang Hai").waitFor({ timeout: 5000 });

  // Category chip Âm nhạc replaces the old Nhạc sidebar tab
  await page.locator(".yt-st-chips-row").getByRole("tab", { name: "Âm nhạc", exact: true }).click();
  await page.getByText("Mix Nhac TV").waitFor({ timeout: 5000 });

  // Lịch sử section is accessible as one of the 3 YouTube sections
  await page.locator(".yt-st-sidebar").getByRole("button", { name: "Lịch sử", exact: true }).click();
  await page.getByRole("heading", { name: "Lịch sử", exact: true }).waitFor({ timeout: 5000 });

  // Go back to Trang chủ and test search suggestions dropdown
  await page.locator(".yt-st-sidebar").getByRole("button", { name: "Trang chủ", exact: true }).click();
  await page.locator(".yt-st-chips-row").getByRole("tab", { name: "Tất cả", exact: true }).click();
  const searchInput = page.getByRole("searchbox", { name: "Tìm video hoặc kênh YouTube" });
  await searchInput.focus();
  await page.getByRole("option", { name: "nhạc lofi chill" }).waitFor({ timeout: 5000 });
  await searchInput.blur();

  // Open watch page
  await page.getByText("CLICKBAIT TITLE?!").click();

  // 3. Verify RYD dislike count rendered beside like count + interactive Like TV sync
  await page.getByText("342").waitFor({ timeout: 5000 });
  await page.getByRole("button", { name: "Thích video", exact: true }).click();
  const likeCalled = await page.evaluate(() =>
    window.__DMUSIC_TEST_CALLS.some(
      (c) => c.cmd === "yt_tv_like_video" && c.args.id === "dQw4w9WgXcQ" && c.args.kind === "like",
    ),
  );
  assert.equal(likeCalled, true, "Clicking Like must call yt_tv_like_video when TV is connected");

  // 4. Verify SponsorBlock color markers + 11 categories in settings + DeArrow toggle + stream mode selector
  await page.getByRole("button", { name: /Cài đặt phát/i }).or(page.locator("button[aria-label*='Cài đặt']")).first().click();
  await page.getByText("Tùy chỉnh SponsorBlock (11)").waitFor({ timeout: 5000 });
  await page.getByText("Tùy chỉnh SponsorBlock (11)").click();
  await page.getByText("Đoạn không phải nhạc").waitFor({ timeout: 5000 });
  assert.equal(
    await page.getByLabel("Ưu tiên nguồn phát").inputValue(),
    "innertube_first",
    "Stream backend must default to innertube_first",
  );
  await page.getByLabel("Ưu tiên nguồn phát").selectOption("ytdlp_first");
  const modeCalled = await page.evaluate(() =>
    window.__DMUSIC_TEST_CALLS.some(
      (c) => c.cmd === "youtube_set_stream_backend_mode" && c.args.mode === "ytdlp_first",
    ),
  );
  assert.equal(modeCalled, true, "Changing stream mode must call youtube_set_stream_backend_mode");
  await page.getByLabel("Ưu tiên nguồn phát").selectOption("innertube_first");

  // Check marker elements on seek bar
  const sbMarkerCount = await page.locator(".yt-scrubber-sb").count();
  assert.equal(sbMarkerCount, 2, `Expected 2 SponsorBlock markers on seek bar, got ${sbMarkerCount}`);

  // Enable DeArrow toggle and verify watch title updates to clean title
  const deArrowCheckbox = page.locator("label", { hasText: "DeArrow (tiêu đề sạch)" }).locator("input[type='checkbox']");
  await deArrowCheckbox.check();
  await page.getByText("Clean DeArrow Title").waitFor({ timeout: 5000 });

  // 5. Verify Comments panel (InnerTube WEB) loads cleanly
  await page.getByRole("button", { name: /Bình luận/i }).click();
  await page.getByText("Bình luận thử từ InnerTube WEB").waitFor({ timeout: 5000 });

  console.log("PASS: test-youtube-tv-upgrades.mjs (hover prefetch, TV OAuth + load more + Music tab, RYD, SponsorBlock 11 categories + markers, DeArrow)");
} finally {
  if (browser) await browser.close();
  server.kill();
}
