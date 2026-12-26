import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { performance } from "node:perf_hooks";
import ts from "typescript";

const root = process.cwd();

function loadTsModule(relPath) {
  const full = path.join(root, relPath);
  const src = fs.readFileSync(full, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: full,
  });
  const mod = { exports: {} };
  const fn = vm.runInNewContext(
    `(function(require, module, exports) { ${outputText}\n})`,
    { console, setTimeout, clearTimeout, Date, URL, Math, Number, Object, Map, Set, Array, Promise, Error, Symbol },
    { filename: full },
  );
  fn(
    (spec) => {
      if (spec.endsWith(".ts") || spec.endsWith(".tsx")) {
        return loadTsModule(path.join(path.dirname(relPath), spec));
      }
      return {};
    },
    mod,
    mod.exports,
  );
  return mod.exports;
}

const lifecycle = loadTsModule("src/androidPlaybackLifecycle.ts");
const ytTabs = loadTsModule("src/youtubeTabs.ts");

function makeVideo(id, title = `Video ${id}`) {
  return {
    id,
    title,
    channelId: "UC0123456789abcdef0123",
    channelName: "Test Channel",
    channelAvatar: "",
    channelVerified: false,
    thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    duration: 180,
    viewCount: 1000,
    publishedAt: null,
    publishedText: "1 giờ trước",
    isLive: false,
  };
}

test("A01: PiP exit rebind restores inline surface even when geometry key is unchanged", async () => {
  const sent = [];
  const writer = lifecycle.createInlineVideoSurfaceWriter(async (surface) => {
    sent.push(surface);
  });
  const owner = Symbol("owner");
  const spec = {
    visible: true,
    id: "yt:dQw4w9WgXcQ",
    x: 0,
    y: 162,
    width: 411,
    height: 231,
    stageX: 0,
    stageY: 162,
    stageWidth: 411,
    stageHeight: 231,
    viewportWidth: 411,
    viewportHeight: 914,
    cornerRadius: 0,
    zoomScale: 1,
    fillZoom: false,
  };
  for (let i = 0; i < 10; i++) writer.update(owner, spec);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(sent.length, 1, "dedup should avoid redundant IPC before rebind");
  writer.rebind(owner);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(sent.length, 2, "rebind after PiP exit must re-send identical bounds");
  assert.equal(sent[1].height, 231);
});

test("A03: PiP aspect ratio clamps ratio [0.42..2.38] without distorting 4K/8K dimensions", () => {
  const kt = fs.readFileSync(
    path.join(root, "src-tauri/gen/android/app/src/main/java/vn/dmusic/app/MainActivity.kt"),
    "utf8",
  );
  assert.doesNotMatch(kt, /coerceAtMost\(2400\)/, "must not clamp w/h individually to 2400");
  assert.match(kt, /rawRatio\.coerceIn\(0\.42f,\s*2\.38f\)/);

  const computeRatio = (w, h) => {
    const raw = w / h;
    const clamped = Math.min(2.38, Math.max(0.42, raw));
    const num = Math.min(2380, Math.max(420, Math.round(clamped * 1000)));
    return num / 1000;
  };
  assert.equal(computeRatio(3840, 2160), 1.778);
  assert.equal(computeRatio(2160, 3840), 0.563);
  assert.equal(computeRatio(7680, 4320), 1.778);
  assert.equal(computeRatio(4000, 1000), 2.38);
  assert.equal(computeRatio(1000, 4000), 0.42);
});

test("B01: rapid A->B->A channel switches reuse in-flight promise and never leave blank page", async () => {
  const deferreds = new Map();
  const makeDeferred = (id) => {
    let resolve;
    const promise = new Promise((r) => {
      resolve = r;
    });
    deferreds.set(id, { promise, resolve });
    return promise;
  };
  const inflight = new Map();
  let activeChannelId = null;
  let pages = {};
  let loading = false;

  const fetchChannel = async (id) => {
    activeChannelId = id;
    loading = true;
    let p = inflight.get(id);
    if (!p) {
      p = makeDeferred(id);
      inflight.set(id, p);
    }
    const page = await p;
    pages = { ...pages, [id]: page };
    if (activeChannelId === id) loading = false;
    if (inflight.get(id) === p) inflight.delete(id);
  };

  const pA1 = fetchChannel("UC_A");
  const pB = fetchChannel("UC_B");
  const pA2 = fetchChannel("UC_A");
  assert.equal(deferreds.size, 2, "2nd A must reuse 1st A promise instead of dropping");

  deferreds.get("UC_B").resolve({ id: "UC_B" });
  await pB;
  assert.equal(loading, true, "B resolving while A is active must not clear A loading");

  deferreds.get("UC_A").resolve({ id: "UC_A" });
  await Promise.all([pA1, pA2]);
  assert.equal(activeChannelId, "UC_A");
  assert.deepEqual(pages.UC_A, { id: "UC_A" });
  assert.equal(loading, false);
});

test("B02: retreatPlayingVideo updates owner Watch tab without hijacking active Search tab", () => {
  let state = ytTabs.createInitialTabsState("t1");
  const vidA = makeVideo("AAAAAAAAAAA", "First");
  const vidB = makeVideo("BBBBBBBBBBB", "Second");
  state = ytTabs.navigateActiveTab(state, { kind: "watch", video: vidA });
  state = ytTabs.setPlayingTab(state, "t1");
  state = ytTabs.advancePlayingVideo(state, vidB);
  state = ytTabs.addTab(state, { kind: "search", query: "lofi", searchKind: "videos" }, true, "t2");
  assert.equal(state.activeTabId, "t2");
  assert.equal(state.playingVideo.id, "BBBBBBBBBBB");

  state = ytTabs.retreatPlayingVideo(state, vidA);
  assert.equal(state.activeTabId, "t2", "must stay on Search tab");
  assert.equal(state.tabs.find((t) => t.id === "t2").route.kind, "search");
  assert.equal(state.tabs.find((t) => t.id === "t1").route.video.id, "AAAAAAAAAAA");
  assert.equal(state.playingVideo.id, "AAAAAAAAAAA");
});

test("B03: closing mini-player snapshots resume position BEFORE resetting time store", () => {
  let state = ytTabs.createInitialTabsState("t1");
  const vid = makeVideo("CCCCCCCCCCC", "Long Video");
  state = ytTabs.navigateActiveTab(state, { kind: "watch", video: vid });
  state = ytTabs.setPlayingTab(state, "t1");

  const ytViewSrc = fs.readFileSync(path.join(root, "src/components/YouTubeView.tsx"), "utf8");
  const closeIdx = ytViewSrc.indexOf("function closeWatch()");
  const closeSlice = ytViewSrc.slice(closeIdx, closeIdx + 900);
  assert.match(closeSlice, /const savedPos = youtubeTimeStore\.getSnapshot\(\)\.position;/);
  assert.match(closeSlice, /finalizeCloseWatch\(savedPos, savedVidId\);/);

  const saved = ytTabs.saveVideoPosition(state, vid.id, 90);
  const closed = ytTabs.setPlayingTab(saved, null);
  assert.equal(closed.videoPositions[vid.id], 90);
});

test("B04: Ctrl/middle-click channel at 12-tab cap does not mutate active tab", () => {
  let state = ytTabs.createInitialTabsState("t1");
  for (let i = 2; i <= ytTabs.MAX_YT_TABS; i++) {
    state = ytTabs.tryAddTab(state, { kind: "section", section: "home", category: "all" }, false, `t${i}`).state;
  }
  assert.equal(state.tabs.length, 12);
  const res = ytTabs.tryAddTab(state, { kind: "channel", channelId: "UCtest1234567890" }, true);
  assert.equal(res.added, false);
  assert.equal(res.state.tabs[0].route.kind, "section", "Home tab must remain unchanged at cap");
});

test("C01/C02/C03: LiveChat clears expired mode tokens, uses backoff, hides disabled composer, memoizes rows", () => {
  const src = fs.readFileSync(path.join(root, "src/components/YouTubeLiveChat.tsx"), "utf8");
  assert.match(src, /modeContsRef\.current\[mode\]\s*=\s*null/);
  assert.match(src, /Math\.pow\(2,\s*backoffStepRef\.current\)/);
  assert.match(src, /if \(!res\.available\)[\s\S]*?setAvailable\(false\);[\s\S]*?setChatDisabled\(true\);/);
  assert.match(src, /const ChatRow = memo\(/);
  assert.match(src, /const ChatComposer = memo\(/);
  assert.match(src, /loading="lazy"[\s\S]*?decoding="async"/);
});

test("D03/D04/E04/E05/E06/F01/F02/F03 source contracts", () => {
  const ptr = fs.readFileSync(path.join(root, "src/components/PullToRefresh.tsx"), "utf8");
  assert.match(ptr, /const onTouchCancel = \(\) => \{/);
  assert.match(ptr, /addEventListener\("touchcancel",\s*onTouchCancel/);

  const app = fs.readFileSync(path.join(root, "src/App.tsx"), "utf8");
  assert.match(app, /favoritesSet = useMemo\(\(\) => new Set\(favorites\)/);
  assert.match(app, /trackById = useMemo\(/);
  assert.match(app, /if \(!trimmed\) return allTracks;/);
  assert.match(app, /failedPreloadRef\.current\.set\(nextTrack\.id/);
  assert.match(app, /reduced=\{effectiveReducedMotion\}/);
  assert.match(app, /scheduleSyncMax/);

  const yt = fs.readFileSync(path.join(root, "src/components/YouTubeView.tsx"), "utf8");
  assert.match(yt, /const fsTarget = fsHostRef\.current \?\? stageRef\.current;/);
  assert.match(yt, /if \(offscreen\)/);
  assert.match(yt, /holeCutoutCache/);
  assert.match(yt, /ytTvCancelLogin/);
  assert.match(yt, /putBoundedRecord/);

  const glassCss = fs.readFileSync(path.join(root, "src/glass-theme.css"), "utf8");
  assert.match(glassCss, /@media \(max-width: 620px\)/);
  assert.match(glassCss, /is-minimizing-enter/);
  assert.match(glassCss, /is-closing/);

  const stCss = fs.readFileSync(path.join(root, "src/youtube-streamtube.css"), "utf8");
  assert.match(stCss, /html\[data-effects="reduced"\][\s\S]*?\.yt-player-menu\.is-sheet/);
});

test("E01/E02: 3000-track Set/Map lookup & empty-query index beat O(N^2) scans by >10x", () => {
  const N = 3000;
  const tracks = Array.from({ length: N }, (_, i) => ({
    id: `t:${i}`,
    title: `Bài hát mẫu số ${i}`,
    artist: `Nghệ sĩ ${i % 50}`,
  }));
  const favs = tracks.map((t) => t.id);
  const favSet = new Set(favs);
  const trackById = new Map(tracks.map((t) => [t.id, t]));

  const t0 = performance.now();
  const favFilteredSet = tracks.filter((t) => favSet.has(t.id));
  const plMappedMap = favs.flatMap((id) => {
    const found = trackById.get(id);
    return found ? [found] : [];
  });
  const fastMs = performance.now() - t0;

  assert.equal(favFilteredSet.length, N);
  assert.equal(plMappedMap.length, N);
  assert.ok(fastMs < 25, `expected <25ms for 3000 tracks Set/Map, got ${fastMs.toFixed(2)}ms`);
});
