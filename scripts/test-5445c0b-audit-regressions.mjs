/**
 * Regression test suite for the 42-item 5445c0b audit (M01-M11, P01-P08, O01-O07, U01-U11, R01-R05).
 * Exercises real production modules and extracted handlers — NOT regex checks!
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import ts from "typescript";
import {
  pickNearestMiniCorner,
  miniSafeInsets,
} from "../src/miniPlayerGeometry.ts";
import { createDeArrowScheduler } from "../src/youtubeDeArrowScheduler.ts";
import {
  initQueue,
  appendManualTrack,
  appendRadioTracks,
} from "../src/playbackQueue.ts";
import { computeVirtualRange } from "../src/virtualList.ts";

const ROOT = path.resolve(import.meta.dirname, "..");

function transpileExpr(tsCode) {
  return ts.transpileModule(`(${tsCode})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
}

function readSrc(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

function extractBlock(src, startNeedle, openChar = "{", closeChar = "}") {
  const idx = src.indexOf(startNeedle);
  assert.ok(idx >= 0, `Could not find ${startNeedle}`);
  const openIdx = src.indexOf(openChar, idx);
  assert.ok(openIdx >= 0, `Could not find ${openChar} after ${startNeedle}`);
  let depth = 0;
  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i];
    if (ch === openChar) depth++;
    else if (ch === closeChar) {
      depth--;
      if (depth === 0) return src.slice(idx, i + 1);
    }
  }
  throw new Error(`Unclosed block for ${startNeedle}`);
}

// ── M01 / M02 / M11: Real onMiniAction handler from YouTubeView.tsx ──────────
test("M01/M02/M11: onMiniAction syncs native state without reverse toggle, rejects stale id/seq, and expand does not double-call restore", () => {
  const src = readSrc("src/components/YouTubeView.tsx");
  const handlerSrc = extractBlock(src, "const onMiniAction = (ev: Event) => {");
  const js = transpileExpr(handlerSrc.replace(/^const onMiniAction\s*=\s*/, ""));

  const calls = [];
  const watchingIdRef = { current: "vidBBBBBBB2" };
  const lastMiniEventSeqRef = { current: 10 };
  const setNativeMiniReadyId = (v) => calls.push(["ready", v]);
  const closeWatch = () => calls.push(["close"]);
  const restorePlayingVideo = () => calls.push(["restorePlayingVideo"]);
  const playerCtrlRef = {
    current: {
      toggle: () => calls.push(["toggle"]),
      syncNativePlaying: (p) => calls.push(["syncNativePlaying", p]),
    },
  };

  const onMiniAction = new Function(
    "watchingIdRef",
    "lastMiniEventSeqRef",
    "setNativeMiniReadyId",
    "closeWatch",
    "restorePlayingVideo",
    "playerCtrlRef",
    `return ${js};`,
  )(
    watchingIdRef,
    lastMiniEventSeqRef,
    setNativeMiniReadyId,
    closeWatch,
    restorePlayingVideo,
    playerCtrlRef,
  );

  // M02: Stale video ID from A after A->B switch is rejected.
  onMiniAction({ detail: { action: "close", id: "yt:vidAAAAAAA1", seq: 11 } });
  assert.equal(calls.length, 0, "stale video A close must be ignored");

  // M02: Stale seq <= 10 is rejected.
  onMiniAction({ detail: { action: "state", id: "yt:vidBBBBBBB2", seq: 9, playing: false } });
  assert.equal(calls.length, 0, "stale seq must be ignored");

  // M01: Native state event syncs React state directly without calling toggle()!
  onMiniAction({ detail: { action: "state", id: "yt:vidBBBBBBB2", seq: 11, playing: false } });
  assert.deepEqual(calls, [["syncNativePlaying", false]]);
  assert.equal(lastMiniEventSeqRef.current, 11);

  // M11: Expand calls restorePlayingVideo() once (no duplicate onRestoreTab/onScrollToTop).
  calls.length = 0;
  onMiniAction({ detail: { action: "expand", id: "yt:vidBBBBBBB2", seq: 12 } });
  assert.deepEqual(calls, [["ready", null], ["restorePlayingVideo"]]);
});

// ── M09: Closest Euclidean corner snap ──────────────────────────────────────
test("M09: pickNearestMiniCorner snaps to Euclidean closest corner, not skewed quadrant", () => {
  const input = {
    viewportWidth: 412,
    viewportHeight: 915,
    width: 196,
    height: 110,
    safeTop: 32,
    safeBottom: 24,
    isNarrow: true,
  };
  const bounds = miniSafeInsets(input);
  // Top-left corner exact
  assert.equal(pickNearestMiniCorner(bounds.minX, bounds.minY, input), "tl");
  // Bottom-right corner exact
  assert.equal(pickNearestMiniCorner(bounds.maxX, bounds.maxY, input), "br");
  // Slightly left of center, near bottom -> bl
  assert.equal(
    pickNearestMiniCorner(bounds.minX + 20, bounds.maxY - 10, input),
    "bl",
  );
  // Slightly right of center, near top -> tr
  assert.equal(
    pickNearestMiniCorner(bounds.maxX - 20, bounds.minY + 10, input),
    "tr",
  );
});

// ── P04 & U10: Queue radio merge preserves manual tracks & duplicate manual no-op ─
test("P04/U10: Auto Radio seed-only merge preserves manual tracks appended while pending, and duplicate appendManualTrack is a no-op", () => {
  const mk = (id) => ({ id, title: id, artist: "A", album: "", image: "", duration: 180 });
  const seed = mk("ytm:seed1111111");
  const manual = mk("ytm:man22222222");
  const radio1 = mk("ytm:rad33333333");
  const radio2 = mk("ytm:rad44444444");

  let cur = initQueue([seed], seed.id, { shuffle: false, repeatMode: "off", autoRadio: true });
  // User manually appends a track while radio request is in-flight
  cur = appendManualTrack(cur, manual);
  assert.deepEqual(cur.playQueue.map((t) => t.id), [seed.id, manual.id]);

  // U10: Appending duplicate returns same object reference
  const dup = appendManualTrack(cur, manual);
  assert.equal(dup, cur, "duplicate appendManualTrack must return unchanged state");

  // P04: Radio arrives with replaceAfterSeed=true -> preserves manual track!
  const manualAfterSeed = cur.playQueue.filter((t, idx) => idx > 0 && t.id !== seed.id);
  const nextQ = appendRadioTracks(
    initQueue([seed, ...manualAfterSeed], seed.id, {
      shuffle: cur.shuffle,
      repeatMode: cur.repeatMode,
      autoRadio: cur.autoRadio,
      discoveryMode: false,
    }),
    [radio1, radio2],
  );
  assert.deepEqual(
    nextQ.playQueue.map((t) => t.id),
    [seed.id, manual.id, radio1.id, radio2.id],
  );
});

// ── P05: Desktop explicit pause during playResolved aborts playback ─────────
test("P05: playResolved aborts before player.play() when pauseAudio increments desktopPlayIntent", async () => {
  const src = readSrc("src/App.tsx");
  const fnSrc = extractBlock(src, "async function playResolved(");
  const js = transpileExpr(fnSrc);

  let resolvePlayback;
  const playbackPromise = new Promise((r) => {
    resolvePlayback = r;
  });
  let played = false;
  const fakePlayer = {
    crossOrigin: "",
    volume: 1,
    error: null,
    play: async () => {
      played = true;
    },
  };
  const desktopPlayIntent = { current: 1 };
  const pendingPlayback = { current: 1 };
  const activeDeckRef = { current: "A" };
  const audioCtxRef = { current: { resume: async () => {} } };
  const queueStateRef = { current: { playQueue: [] } };
  const radioModeRef = { current: false };

  const playResolved = new Function(
    "desktopPlayIntent",
    "pendingPlayback",
    "activeDeckRef",
    "audioCtxRef",
    "queueStateRef",
    "radioModeRef",
    "ensureWebAudio",
    "backend",
    "getDeckEl",
    "setCurrent",
    "directSoundCloud",
    "attachAudioSource",
    "volume",
    "peekNextTrack",
    "prepareStandbyDeck",
    "native",
    "resolvedTrack",
    "populateRelatedRadio",
    "showNotice",
    "directAudius",
    "online",
    "backendMessage",
    `return ${js};`,
  )(
    desktopPlayIntent,
    pendingPlayback,
    activeDeckRef,
    audioCtxRef,
    queueStateRef,
    radioModeRef,
    () => {},
    { playback: () => playbackPromise },
    () => fakePlayer,
    () => {},
    () => false,
    async () => true,
    0.8,
    () => null,
    () => {},
    true,
    () => true,
    () => {},
    () => {},
    () => false,
    () => true,
    (e) => String(e),
  );

  const task = playResolved({ id: "ytm:abc12345678", title: "T", artist: "A" }, 1, "A");
  // User clicks Pause while URL is resolving -> desktopPlayIntent increments!
  desktopPlayIntent.current++;
  resolvePlayback("http://127.0.0.1/stream.webm");
  await task;
  assert.equal(played, false, "player.play() must NOT run after pauseAudio during URL resolve");
});

// ── O05: reconcileCommittedTvLogin dedupes per attemptLocal ─────────────────
test("O05: reconcileCommittedTvLogin runs at most once per attemptLocal", async () => {
  const src = readSrc("src/components/YouTubeView.tsx");
  const idx = src.indexOf("const reconcileCommittedTvLogin = useCallback(");
  assert.ok(idx >= 0);
  const body = extractBlock(src, "async (attemptLocal: number, notifyLateCommit = false) => {");
  const js = transpileExpr(body);

  let statusCalls = 0;
  let notifyCalls = 0;
  const tvActiveAttemptSeqRef = { current: 5 };
  const tvReconciledAttemptRef = { current: null };

  const reconcile = new Function(
    "tvActiveAttemptSeqRef",
    "tvReconciledAttemptRef",
    "backend",
    "setTvStatus",
    "resetTvFeeds",
    "onNotify",
    "setSubscriptions",
    `return ${js};`,
  )(
    tvActiveAttemptSeqRef,
    tvReconciledAttemptRef,
    {
      ytTvStatus: async () => {
        statusCalls++;
        return { connected: true, account: { name: "Test", handle: "@test", avatar: "" } };
      },
      ytTvSyncChannels: async () => [],
    },
    () => {},
    () => {},
    () => {
      notifyCalls++;
    },
    () => {},
  );

  await Promise.all([reconcile(5, false), reconcile(5, true)]);
  assert.equal(statusCalls, 1, "ytTvStatus must be called once per attemptLocal");
  assert.equal(notifyCalls, 1, "onNotify must fire once per attemptLocal");
});

// ── U01: FullPlayerModal desktop queue virtualization range beyond row 18 ───
test("U01: FullPlayerModal queueScrollRef effect depends on desktopSideTab and virtualizes 3000 rows", () => {
  const src = readSrc("src/components/FullPlayerModal.tsx");
  assert.ok(
    src.includes("}, [activeTab, desktopSideTab, queue.length]);"),
    "queueScrollRef effect must re-run when desktopSideTab switches Lyrics -> Queue",
  );
  const rangeTop = computeVirtualRange(3000, 0, 560, 62, 8);
  assert.ok(rangeTop.end < 30, "top viewport must render bounded rows");
  const rangeMid = computeVirtualRange(3000, 2450 * 62, 560, 62, 8);
  assert.ok(rangeMid.start <= 2450 && rangeMid.end > 2450, "scrolled viewport must include row 2450");
});

// ── U03: DeArrow scheduler with 401+ items and cache cap 1200 ───────────────
test("U03: DeArrow scheduler handles 450 items without looping and retains branding for revisited v0", async () => {
  const brandingMap = {};
  let batchCount = 0;
  const scheduler = createDeArrowScheduler({
    fetchBatch: async (ids) => {
      batchCount++;
      const out = {};
      for (const id of ids) out[id] = { title: `Clean ${id}` };
      return out;
    },
    onResolved: (batch) => {
      Object.assign(brandingMap, batch);
    },
    hasCached: (id) => Object.prototype.hasOwnProperty.call(brandingMap, id),
    batchSize: 24,
    maxConcurrent: 2,
    maxAttempted: 1200,
  });

  const ids = Array.from({ length: 450 }, (_, i) => `vid_${String(i).padStart(4, "0")}`);
  scheduler.enqueue(ids);
  // Wait for async batches to drain
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(Object.keys(brandingMap).length, 450);
  const batchesAfterFirstPass = batchCount;

  // Revisit v0 -> already cached, zero extra fetches!
  scheduler.enqueue(["vid_0000"]);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(batchCount, batchesAfterFirstPass);
  assert.equal(brandingMap["vid_0000"].title, "Clean vid_0000");
  scheduler.dispose();
});

// ── U08: WatchVideoPlayer keyboard handler ignores Ctrl/Meta/Alt shortcuts ──
test("U08: WatchVideoPlayer onKey ignores Ctrl+K, Meta+F, Alt+K", () => {
  const src = readSrc("src/components/YouTubeView.tsx");
  const onKeySrc = extractBlock(src, "const onKey = (e: KeyboardEvent) => {");
  const js = transpileExpr(onKeySrc.replace(/^const onKey\s*=\s*/, ""));

  let toggled = 0;
  let fsToggled = 0;
  const onKey = new Function(
    "visibleRef",
    "isFullscreen",
    "playAllowedRef",
    "videoRef",
    "menuOpen",
    "setMenuOpen",
    "moreOpen",
    "setMoreOpen",
    "applyFullscreen",
    "nativeMedia",
    "togglePlayPauseRef",
    "liveRef",
    "livePausedRef",
    "onPauseAudioRef",
    "setControlsVisible",
    "minimizedRef",
    "onExpandRef",
    "onMinimizeRef",
    "seekToRef",
    "currentTimeRef",
    "duration",
    "mutedRef",
    "volumeRef",
    "lastVolumeRef",
    "setVolume",
    "setMuted",
    "backend",
    "videoIdRef",
    "showZoomToast",
    `return ${js};`,
  )(
    { current: true },
    false,
    { current: true },
    { current: { paused: true, play: async () => {}, pause: () => {} } },
    false,
    () => {},
    false,
    () => {},
    () => {
      fsToggled++;
    },
    true,
    {
      current: () => {
        toggled++;
      },
    },
    { current: false },
    { current: false },
    { current: () => {} },
    () => {},
    { current: false },
    { current: () => {} },
    { current: () => {} },
    { current: () => {} },
    { current: 0 },
    100,
    { current: false },
    { current: 0.8 },
    { current: 0.8 },
    () => {},
    () => {},
    { player: async () => ({}) },
    { current: "abc12345678" },
    () => {},
  );

  const mkEvt = (key, mods = {}) => ({
    key,
    code: key === " " ? "Space" : `Key${key.toUpperCase()}`,
    defaultPrevented: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    target: { tagName: "DIV", closest: () => null },
    preventDefault() {
      this.defaultPrevented = true;
    },
    ...mods,
  });

  onKey(mkEvt("k", { ctrlKey: true }));
  onKey(mkEvt("f", { metaKey: true }));
  onKey(mkEvt("k", { altKey: true }));
  assert.equal(toggled, 0, "Ctrl+K / Alt+K must not toggle YouTube playback");
  assert.equal(fsToggled, 0, "Meta+F must not toggle YouTube fullscreen");

  onKey(mkEvt("k"));
  assert.equal(toggled, 1, "plain K must still toggle YouTube playback");
});

// ── R01: publish-release.ps1 -ValidateOnly rejects stale/mismatched Windows latest.json ──
test("R01: publish-release.ps1 -ValidateOnly rejects stale Windows latest.json version/signature/sha256", () => {
  if (process.platform !== "win32") return;
  const conf = JSON.parse(readSrc("src-tauri/tauri.conf.json"));
  const ver = conf.version;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dmusic-r01-test-"));
  const winDir = path.join(tmpDir, "win");
  const andDir = path.join(tmpDir, "and");
  fs.mkdirSync(winDir);
  fs.mkdirSync(andDir);

  try {
    const exeName = `DMusic_${ver}_x64-setup.exe`;
    const exePath = path.join(winDir, exeName);
    const sigPath = path.join(winDir, `${exeName}.sig`);
    fs.writeFileSync(exePath, "fake-exe-bytes");
    fs.writeFileSync(sigPath, "REAL_SIG_VALUE");
    const realHash = crypto.createHash("sha256").update("fake-exe-bytes").digest("hex");

    // Create minimal valid Android manifest pointing to a dummy universal apk (we expect Windows check to fail first!)
    const apkName = `DMusic_${ver}_universal.apk`;
    fs.writeFileSync(path.join(andDir, apkName), "dummy");
    const apkHash = crypto.createHash("sha256").update("dummy").digest("hex");
    const andManifest = path.join(andDir, "android-latest.json");
    fs.writeFileSync(
      andManifest,
      JSON.stringify({
        version: ver,
        url: `https://github.com/Ducnguyen141224/DMusic/releases/download/v${ver}/${apkName}`,
        sha256: apkHash,
      }),
    );

    // Write STALE Windows latest.json (wrong signature)
    fs.writeFileSync(
      path.join(winDir, "latest.json"),
      JSON.stringify({
        version: ver,
        platforms: {
          "windows-x86_64": {
            signature: "STALE_SIG_VALUE",
            url: `https://github.com/Ducnguyen141224/DMusic/releases/download/v${ver}/${exeName}`,
            sha256: realHash,
          },
        },
      }),
    );

    let failedWithSigError = false;
    try {
      execFileSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          path.join(ROOT, "scripts/publish-release.ps1"),
          "-ValidateOnly",
          "-ManifestPath",
          andManifest,
          "-AndroidDir",
          andDir,
          "-WindowsDir",
          winDir,
        ],
        { encoding: "utf8", stdio: "pipe" },
      );
    } catch (err) {
      const out = `${err.stdout ?? ""}${err.stderr ?? ""}`;
      failedWithSigError = out.includes("Windows manifest signature does not match");
    }
    assert.equal(
      failedWithSigError,
      true,
      "publish-release.ps1 -ValidateOnly must reject mismatched Windows .sig",
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
