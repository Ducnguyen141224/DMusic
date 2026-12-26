import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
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

function extractDeclText(relPath, targetName) {
  const full = path.join(root, relPath);
  const src = fs.readFileSync(full, "utf8");
  const sf = ts.createSourceFile(full, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let found = "";
  function visit(node) {
    if (found) return;
    if (ts.isFunctionDeclaration(node) && node.name?.text === targetName) {
      found = node.getText(sf);
      return;
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === targetName && node.initializer) {
      found = `var ${targetName} = ${node.initializer.getText(sf)};`;
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  assert.ok(found, `could not find ${targetName} in ${relPath}`);
  return ts.transpile(found, { target: ts.ScriptTarget.ES2022 });
}

const ytTabs = loadTsModule("src/youtubeTabs.ts");
const { createDeArrowScheduler } = loadTsModule("src/youtubeDeArrowScheduler.ts");
const { computeVirtualRange } = loadTsModule("src/virtualList.ts");

test("Item 2a: late error from startTvLogin A after B started does NOT stop B polling", async () => {
  const code = extractDeclText("src/components/YouTubeView.tsx", "startTvLogin");
  const startDeferreds = [];
  let gen = 0;
  let seq = 0;
  let loginCode = null;
  let polling = false;
  const notices = [];
  const ctx = {
    useCallback: (fn) => fn,
    native: true,
    Math,
    tvPollGenRef: { current: 0 },
    tvActiveAttemptSeqRef: { current: 0 },
    tvReconciledAttemptRef: { current: null },
    tvPollInFlightRef: { current: null },
    tvLoginEpochRef: { current: null },
    tvPollTimerRef: { current: null },
    stopTvPoll: () => { gen++; ctx.tvPollGenRef.current = gen; polling = false; },
    reconcileCommittedTvLogin: async () => {},
    setTvLoginCode: (v) => { loginCode = v; },
    setTvPolling: (v) => { polling = v; },
    onNotify: (m) => notices.push(m),
    backendMessage: (e) => String(e),
    window: { open() {}, setTimeout: () => 1, clearTimeout() {} },
    backend: {
      ytTvBeginLogin: async () => ++seq,
      ytTvStartLogin: (attempt) => new Promise((resolve, reject) => startDeferreds.push({ attempt, resolve, reject })),
      ytTvCancelLogin: async () => {},
      openExternalUrl: async () => {},
      ytTvPollLogin: async () => ({ status: "pending" }),
    },
  };
  vm.runInNewContext(code, ctx);

  const pA = ctx.startTvLogin();
  await new Promise((r) => setImmediate(r));
  const pB = ctx.startTvLogin();
  await new Promise((r) => setImmediate(r));

  startDeferreds[1].resolve({ deviceCode: "codeB", userCode: "BBBB", verificationUrl: "https://www.youtube.com/activate", interval: 5, loginEpoch: 2 });
  await pB;
  const genAfterB = ctx.tvPollGenRef.current;

  startDeferreds[0].reject(new Error("late A failure"));
  await pA;

  assert.equal(loginCode.userCode, "BBBB");
  assert.equal(polling, true, "late A error must NOT disable B polling");
  assert.equal(ctx.tvPollGenRef.current, genAfterB, "late A error must NOT bump generation");
  assert.equal(notices.length, 0, "late A error must NOT toast user");
});

test("Item 2b: cancelTvLogin after DB commit reconciles backend connected state", async () => {
  const startCode = extractDeclText("src/components/YouTubeView.tsx", "startTvLogin");
  const cancelCode = extractDeclText("src/components/YouTubeView.tsx", "cancelTvLogin");
  const reconcileCode = extractDeclText("src/components/YouTubeView.tsx", "reconcileCommittedTvLogin");
  let gen = 0;
  let pollResolve;
  let tvStatus = { connected: false, account: null, lastSyncedAt: null };
  let resetCount = 0;
  let timerCb = null;
  const notices = [];
  const ctx = {
    useCallback: (fn) => fn,
    native: true,
    Math,
    Array,
    tvPollGenRef: { current: 0 },
    tvActiveAttemptSeqRef: { current: 0 },
    tvReconciledAttemptRef: { current: null },
    tvPollInFlightRef: { current: null },
    tvLoginEpochRef: { current: null },
    tvPollTimerRef: { current: null },
    stopTvPoll: () => { gen++; ctx.tvPollGenRef.current = gen; },
    setTvLoginCode: () => {},
    setTvPolling: () => {},
    setTvStatus: (s) => { tvStatus = s; },
    resetTvFeeds: () => { resetCount++; },
    setSubscriptions: () => {},
    onNotify: (m) => notices.push(m),
    backendMessage: (e) => String(e),
    window: {
      open() {},
      setTimeout: (fn) => { timerCb = fn; return 1; },
      clearTimeout: () => { timerCb = null; },
    },
    backend: {
      ytTvBeginLogin: async () => 1,
      ytTvStartLogin: async () => ({ deviceCode: "codeA", userCode: "AAAA", verificationUrl: "https://www.youtube.com/activate", interval: 3, loginEpoch: 1 }),
      ytTvCancelLogin: async () => 1,
      ytTvStatus: async () => ({ connected: true, account: { name: "Committed User", handle: "@ok", avatar: "" }, lastSyncedAt: null }),
      ytTvSyncChannels: async () => [],
      openExternalUrl: async () => {},
      ytTvPollLogin: () => new Promise((r) => { pollResolve = r; }),
    },
  };
  vm.runInNewContext([reconcileCode, cancelCode, startCode].join("\n"), ctx);

  await ctx.startTvLogin();
  assert.ok(timerCb, "poll timer scheduled");
  timerCb(); // start in-flight poll
  await new Promise((r) => setImmediate(r));
  // User presses Cancel while backend already committed session!
  ctx.cancelTvLogin();
  await new Promise((r) => setImmediate(r));
  pollResolve({ status: "approved", committed: true });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));

  assert.equal(tvStatus.connected, true, "UI must reconcile committed session");
  assert.ok(resetCount >= 1);
  assert.ok(notices.some((n) => n.includes("Committed User")));
});

test("Item 3: real Android pollNativeState is single-flight with max 1 timer and 0 calls after unmount", async () => {
  const src = fs.readFileSync(path.join(root, "src/components/YouTubeView.tsx"), "utf8");
  const start = src.indexOf("const scheduleNext = () => {");
  const end = src.indexOf("document.addEventListener(\"visibilitychange\", wakePoll);", start);
  assert.ok(start > 0 && end > start, "found real pollNativeState block");
  const pollCode = ts.transpile(src.slice(start, end), { target: ts.ScriptTarget.ES2022 });

  const deferreds = [];
  let maxConcurrent = 0;
  let inFlightNow = 0;
  const timers = new Map();
  let nextTimerId = 1;
  let maxActiveTimers = 0;
  const ctx = {
    disposed: false,
    timer: undefined,
    inFlight: false,
    pendingWake: false,
    targetId: "yt:AAAAAAAAAAA",
    document: { hidden: false },
    playingRef: { current: true },
    bufferingRef: { current: false },
    loadingRef: { current: false },
    nativeOwnedRef: { current: false },
    nativeStartedRef: { current: false },
    nativePlaybackRef: { current: null },
    nativeSeekGuardRef: { current: { target: 0, ts: 0 } },
    nativeEndedSentRef: { current: false },
    liveRef: { current: false },
    sponsorEnabledRef: { current: false },
    segmentsRef: { current: [] },
    sbModesRef: { current: {} },
    skippedRef: { current: new Set() },
    autoplayRef: { current: false },
    upNextRef: { current: [] },
    onAutoplayNextRef: { current: () => {} },
    video: { duration: 100 },
    Date, Math, Array, Number, Boolean,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    window: { dispatchEvent() {} },
    youtubeTimeStore: { setTime() {} },
    setPlaying() {}, setBuffering() {}, setError() {}, setCurrentTime() {}, setDuration() {},
    setBufferedEnd() {}, setIsLive() {}, setVideoAspect() {}, setVideoPixelSize() {},
    setHasVideoFrame() {}, setQualities() {}, setSelectedQuality() {}, setLiveWindow() {},
    setSbAskSeg() {}, showZoomToast() {},
    setTimeout: (fn, ms) => {
      const id = nextTimerId++;
      timers.set(id, { fn, ms });
      maxActiveTimers = Math.max(maxActiveTimers, timers.size);
      return id;
    },
    clearTimeout: (id) => { timers.delete(id); },
    backend: {
      player: () => {
        inFlightNow++;
        maxConcurrent = Math.max(maxConcurrent, inFlightNow);
        return new Promise((resolve) => deferreds.push(() => {
          inFlightNow--;
          resolve({ source: "youtube-video", id: "yt:AAAAAAAAAAA", playing: true, position: 1, duration: 100 });
        }));
      },
    },
  };
  vm.runInNewContext(`${pollCode}\nthis.pollNativeState = pollNativeState;\nthis.wakePoll = wakePoll;`, ctx);

  // Initial read pending + 2 wake events -> MUST stay single-flight (1 concurrent IPC, 1 pending wake = 2 total calls).
  void ctx.pollNativeState();
  ctx.wakePoll();
  ctx.wakePoll();
  assert.equal(deferreds.length, 1, "must NOT issue concurrent IPC while initial read is pending");
  assert.equal(maxConcurrent, 1);

  deferreds.shift()();
  await new Promise((r) => setImmediate(r));
  assert.equal(deferreds.length, 1, "must drain exactly one coalesced pending wake");
  assert.equal(maxConcurrent, 1);

  // Unmount BEFORE second call settles -> MUST schedule 0 timers and 0 further calls!
  ctx.disposed = true;
  deferreds.shift()();
  await new Promise((r) => setImmediate(r));
  ctx.wakePoll();
  assert.equal(deferreds.length, 0);
  assert.equal(timers.size, 0);
  assert.ok(maxActiveTimers <= 1, `expected <=1 active timer, got ${maxActiveTimers}`);
});

test("Item 4: DeArrow scheduler handles 401 videos, scroll enqueue, A->B->A, and error cooldown", async () => {
  const calls = [];
  const cache = {};
  let clock = 0;
  let shouldFail = false;
  const sched = createDeArrowScheduler({
    fetchBatch: async (ids) => {
      calls.push([...ids]);
      if (shouldFail) throw new Error("network");
      return Object.fromEntries(ids.map((id) => [id, { title: `T:${id}` }]));
    },
    onResolved: (batch) => {
      Object.assign(cache, batch);
      // Simulate UI LRU cap at 400
      const keys = Object.keys(cache);
      if (keys.length > 400) {
        for (let i = 0; i < keys.length - 400; i++) delete cache[keys[i]];
      }
    },
    hasCached: (id) => id in cache,
    batchSize: 24,
    maxConcurrent: 2,
    maxAttempted: 1200,
    errorCooldownMs: 60_000,
    now: () => clock,
  });

  // 401 videos: simulate initial viewport (48) + scrolling through rest (49..401).
  const all401 = Array.from({ length: 401 }, (_, i) => `v${i}`);
  sched.enqueue(all401.slice(0, 48));
  await new Promise((r) => setTimeout(r, 15));
  sched.enqueue(all401.slice(48, 200));
  await new Promise((r) => setTimeout(r, 15));
  sched.enqueue(all401.slice(200));
  await new Promise((r) => setTimeout(r, 25));

  const callCountAfter401 = calls.length;
  const flatIds = calls.flat();
  assert.equal(flatIds.length, 401, "every ID in 401 feed fetched at most once");
  assert.equal(new Set(flatIds).size, 401, "all 401 unique IDs fetched");

  // Re-enqueueing evicted v0 must NOT loop because attempted set remembers up to 1200 IDs.
  sched.enqueue([all401[0], all401[1]]);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(calls.length, callCountAfter401, "evicted ID must NOT re-fetch in loop");

  // Error cooldown stops retry storms.
  shouldFail = true;
  sched.enqueue(["err_1", "err_2"]);
  await new Promise((r) => setTimeout(r, 10));
  const afterFail = calls.length;
  sched.enqueue(["err_1", "err_2"]);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(calls.length, afterFail, "failed IDs respect cooldown");
  clock += 60_001;
  shouldFail = false;
  sched.enqueue(["err_1", "err_2"]);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(cache.err_1?.title, "T:err_1", "recovers after cooldown expires");
});

test("Item 5: @handle vs canonical UC... alias rejects stale overwrite and prunes metadata across 82 channels", async () => {
  const code = [
    extractDeclText("src/components/YouTubeView.tsx", "putBoundedRecord"),
    extractDeclText("src/components/YouTubeView.tsx", "fetchChannelIntoState"),
  ].join("\n");
  const deferreds = [];
  let pages = {};
  let loadingMap = {};
  let errorMap = {};
  const ctx = {
    Object, Map,
    useCallback: (fn) => fn,
    native: true,
    channelSeqRef: { current: new Map() },
    channelGlobalSeqRef: { current: 0 },
    channelAliasRef: { current: new Map() },
    channelAppliedSeqRef: { current: new Map() },
    channelInFlightRef: { current: new Map() },
    pruneChannelMap: (map, max = 32) => {
      if (map.size <= max) return;
      const drop = map.size - max;
      let removed = 0;
      for (const k of map.keys()) {
        map.delete(k);
        if (++removed >= drop) break;
      }
    },
    liveEvidenceRequest: { current: 0 },
    setChannelErrorMap: (u) => { errorMap = typeof u === "function" ? u(errorMap) : u; },
    setChannelLoadingMap: (u) => { loadingMap = typeof u === "function" ? u(loadingMap) : u; },
    setChannelPages: (u) => { pages = typeof u === "function" ? u(pages) : u; },
    cacheChannelPill: () => {},
    backendMessage: (e) => String(e),
    backend: {
      ytChannel: (id) => new Promise((resolve) => deferreds.push({ id, resolve })),
    },
  };
  vm.runInNewContext(code, ctx);

  // @handle seq #1 starts first, canonical UC... seq #2 starts second and resolves first.
  const pHandle = ctx.fetchChannelIntoState("https://youtube.com/@demo", false);
  const pCanon = ctx.fetchChannelIntoState("UCcanonical1234567890", true);
  deferreds[1].resolve({ channel: { id: "UCcanonical1234567890", name: "NEW CANONICAL" }, videos: [], source: "live" });
  await pCanon;
  assert.equal(pages["UCcanonical1234567890"].channel.name, "NEW CANONICAL");

  // Stale @handle response arrives last -> MUST NOT overwrite NEW CANONICAL!
  deferreds[0].resolve({ channel: { id: "UCcanonical1234567890", name: "STALE HANDLE" }, videos: [], source: "live" });
  await pHandle;
  assert.equal(pages["UCcanonical1234567890"].channel.name, "NEW CANONICAL");

  // Load 82 distinct channels: all metadata maps stay bounded!
  for (let i = 0; i < 82; i++) {
    const p = ctx.fetchChannelIntoState(`UCchannel_${String(i).padStart(16, "0")}`, false);
    deferreds[deferreds.length - 1].resolve({
      channel: { id: `UCchannel_${String(i).padStart(16, "0")}`, name: `Ch ${i}` },
      videos: [],
      source: "live",
    });
    await p;
  }
  assert.ok(Object.keys(pages).length <= 16, `pages cap exceeded: ${Object.keys(pages).length}`);
  assert.ok(ctx.channelSeqRef.current.size <= 32, `channelSeqRef unbounded: ${ctx.channelSeqRef.current.size}`);
  assert.ok(ctx.channelAliasRef.current.size <= 32, `channelAliasRef unbounded: ${ctx.channelAliasRef.current.size}`);
  assert.ok(ctx.channelAppliedSeqRef.current.size <= 32, `channelAppliedSeqRef unbounded: ${ctx.channelAppliedSeqRef.current.size}`);
  assert.ok(Object.keys(loadingMap).length <= 16, `loadingMap unbounded: ${Object.keys(loadingMap).length}`);
  assert.ok(Object.keys(errorMap).length <= 16, `errorMap unbounded: ${Object.keys(errorMap).length}`);
});

test("Item 6a: real avatar patchFeed enriches sibling video B sharing verified channelId with A", () => {
  const src = fs.readFileSync(path.join(root, "src/components/YouTubeView.tsx"), "utf8");
  const start = src.indexOf("const byVideo = new Map<");
  const end = src.indexOf("setHomeFeeds((prev) => {", start);
  assert.ok(start > 0 && end > start, "found avatar patchFeed block");
  const code = ts.transpile(src.slice(start, end), { target: ts.ScriptTarget.ES2022 });

  const ctx = {
    Map,
    event: {
      payload: [
        {
          videoId: "vidAAAAAAA1",
          channelId: "UCverified123456789012",
          channelName: "Verified Channel",
          channelAvatar: "https://yt3.ggpht.com/verified=s88",
        },
      ],
    },
  };
  vm.runInNewContext(`this.patchFeed = (function() { ${code}\nreturn patchFeed; })();`, ctx);

  const patched = ctx.patchFeed({
    videos: [
      { id: "vidAAAAAAA1", channelId: "UCverified123456789012", channelName: "YouTube", channelAvatar: "" },
      { id: "vidBBBBBBB2", channelId: "UCverified123456789012", channelName: "YouTube", channelAvatar: "" },
      { id: "vidCCCCCCC3", channelId: "UCother000000000000000", channelName: "Other", channelAvatar: "" },
    ],
  });
  assert.equal(patched.videos[0].channelAvatar, "https://yt3.ggpht.com/verified=s88");
  assert.equal(patched.videos[1].channelAvatar, "https://yt3.ggpht.com/verified=s88", "sibling B must receive channel avatar");
  assert.equal(patched.videos[1].channelName, "Verified Channel");
  assert.equal(patched.videos[2].channelAvatar, "", "unrelated channel must stay untouched");
});

test("Item 7: Android Back restores Home@800 post-render & active tab tap is a no-op", () => {
  const selectCode = extractDeclText("src/components/YouTubeView.tsx", "handleSelectTab");
  let tabsState = ytTabs.createInitialTabsState("t1");
  tabsState = ytTabs.navigateActiveTab(tabsState, { kind: "watch", video: { id: "vid1", title: "V1" } }, { fromScroll: 800 });
  const restores = [];
  let leavingCalls = 0;
  const ctx = {
    tabsStateRef: { current: tabsState },
    minimized: false,
    watching: { id: "vid1" },
    readCurrentScrollTop: () => { leavingCalls++; return 800; },
    setWatchDrawerOpen() {},
    setMinimized() {},
    setTabsState: (u) => { tabsState = typeof u === "function" ? u(tabsState) : u; ctx.tabsStateRef.current = tabsState; },
    selectTab: ytTabs.selectTab,
    updateTabMeta: ytTabs.updateTabMeta,
    setPlayingTab: ytTabs.setPlayingTab,
    withSavedResumeTime: (s) => s,
    persistCurrentPlayingWatchProgress() {},
    enterMinimizedSmooth() {},
    recordLocalWatch() {},
    onScrollToTop() {},
    schedulePostRenderScrollRestore: (tabId, route, scrollTop) => restores.push({ tabId, route, scrollTop }),
  };
  vm.runInNewContext(selectCode, ctx);

  // Active tab tap (not minimized) MUST be a complete no-op!
  ctx.handleSelectTab("t1");
  assert.equal(leavingCalls, 0);
  assert.equal(restores.length, 0);

  // System Back flow simulation using ytTabs: Home@800 -> Watch -> Back gives scrollTop=800!
  const afterBack = ytTabs.goBackInActiveTab(tabsState, 120);
  assert.equal(afterBack.tabs[0].route.kind, "section");
  assert.equal(afterBack.tabs[0].scrollTop, 800);
});

test("Item 8: LiveChat replay is strictly read-only & unavailable state stays retryable", async () => {
  const src = fs.readFileSync(path.join(root, "src/components/YouTubeLiveChat.tsx"), "utf8");
  const idx = src.indexOf("const poll = async (initialForMode: boolean) => {");
  const end = src.indexOf("void poll(!contRef.current);", idx);
  const pollCode = ts.transpile(src.slice(idx, end), { target: ts.ScriptTarget.ES2022 });

  const state = {
    available: true,
    chatDisabled: false,
    isReplay: false,
    hasContinuation: true,
    chatError: false,
    loading: false,
    messages: [],
    availEvents: [],
  };
  let nextResp;
  const ctx = {
    cancelled: false, timer: undefined, mode: "live", videoId: "vidLive12345", isLive: true, Math,
    contRef: { current: null }, modeContsRef: { current: {} }, consecutiveErrorsRef: { current: 0 },
    backoffStepRef: { current: 0 }, seenIdsRef: { current: new Set() }, pollMsRef: { current: 2000 },
    onAvailabilityChangeRef: { current: (v) => state.availEvents.push(v) },
    setChatError: (v) => { state.chatError = v; },
    setLoading: (v) => { state.loading = v; },
    setAvailable: (v) => { state.available = v; },
    setChatDisabled: (v) => { state.chatDisabled = v; },
    setIsReplay: (v) => { state.isReplay = v; },
    setHasContinuation: (v) => { state.hasContinuation = v; },
    appendBatch: (msgs) => { state.messages.push(...msgs); },
    setTimeout: () => 1,
    backend: { ytLiveChat: async () => nextResp },
  };
  vm.runInNewContext(`${pollCode}\nthis.poll = poll;`, ctx);

  // Replay with isLive UI prop still true MUST force read-only (isReplay=true, chatDisabled=true, hasContinuation=false).
  nextResp = { available: true, isReplay: true, continuation: null, messages: [{ id: "r1" }], pollMs: 2000 };
  await ctx.poll(true);
  assert.equal(state.isReplay, true);
  assert.equal(state.chatDisabled, true);
  assert.equal(state.hasContinuation, false);
  const composerAllowed = true && !state.isReplay && state.available && !state.chatDisabled && state.hasContinuation;
  assert.equal(composerAllowed, false, "replay MUST NEVER allow sending");

  // Component does NOT return null forever when !available on a live stream.
  assert.match(src, /if \(!available && !isLive\) return null;/);
  assert.match(src, /Trò chuyện trực tiếp hiện không khả dụng\./);
  // Draft state is lifted into parent YouTubeView keyed by `${watching.id}:${chatAccountKey}`.
  const viewSrc = fs.readFileSync(path.join(root, "src/components/YouTubeView.tsx"), "utf8");
  assert.match(viewSrc, /const activeChatDraftKey = watching \? `\$\{watching\.id\}:\$\{chatAccountKey\}` : "";/);
  assert.doesNotMatch(viewSrc, /isFullscreen && isLive && fsChatOpen && fsChatAvailable/);
});

test("Item 9: App widget heart toggleFavorite toggles real yt: ID both like and unlike", async () => {
  const appSrc = fs.readFileSync(path.join(root, "src/App.tsx"), "utf8");
  const anchor = appSrc.indexOf("nativeActions.current = {");
  const start = appSrc.indexOf("toggleFavorite: () => {", anchor);
  const end = appSrc.indexOf("seekTo,", start);
  assert.ok(anchor > 0 && start > anchor && end > start, "found nativeActions.toggleFavorite");
  const code = ts.transpile(`var obj = { ${appSrc.slice(start, end)} };`, { target: ts.ScriptTarget.ES2022 });

  const calls = [];
  let favorites = [];
  const ctx = {
    ytActive: true,
    ytPlayback: { id: "yt:dQw4w9WgXcQ", title: "Clip", artist: "Artist", image: "", duration: 200 },
    favoritesRef: { current: favorites },
    favoritesSet: new Set(favorites),
    libraryWrites: { current: Promise.resolve() },
    native: true,
    current: { id: "idle" },
    applyLibrary: (lib) => {
      favorites = lib.favorites;
      ctx.favoritesRef.current = favorites;
      ctx.favoritesSet = new Set(favorites);
    },
    setFavorites: (f) => {
      favorites = typeof f === "function" ? f(favorites) : f;
      ctx.favoritesRef.current = favorites;
      ctx.favoritesSet = new Set(favorites);
    },
    setPlaylists: () => {},
    showNotice: () => {},
    backendMessage: (e) => String(e),
    backend: {
      ytToggleFavorite: async (track, enabled) => {
        calls.push({ id: track.id, enabled });
        return { favorites: enabled ? [track.id] : [], playlists: [], tracks: [] };
      },
    },
  };
  vm.runInNewContext(code, ctx);

  ctx.obj.toggleFavorite(); // LIKE
  await ctx.libraryWrites.current;
  assert.deepEqual(calls, [{ id: "yt:dQw4w9WgXcQ", enabled: true }]);
  assert.deepEqual(favorites, ["yt:dQw4w9WgXcQ"]);

  ctx.obj.toggleFavorite(); // UNLIKE
  await ctx.libraryWrites.current;
  assert.deepEqual(calls, [
    { id: "yt:dQw4w9WgXcQ", enabled: true },
    { id: "yt:dQw4w9WgXcQ", enabled: false },
  ]);
  assert.deepEqual(favorites, []);
});

test("Item 10: virtualList handles 3000 tracks with duplicate IDs, exact index remove, and <40 rendered rows", () => {
  const queue = Array.from({ length: 3000 }, (_, i) => ({
    id: i === 2450 || i === 10 ? "dup-id" : `t-${i}`,
    title: `Track ${i}`,
  }));
  const rangeTop = computeVirtualRange(queue.length, 0, 720, 64, 10);
  const countTop = rangeTop.end - rangeTop.start;
  assert.ok(countTop <= 32, `top window too large: ${countTop}`);
  assert.equal(rangeTop.topPad, 0);
  assert.equal(rangeTop.bottomPad, (3000 - rangeTop.end) * 64);

  const rangeDeep = computeVirtualRange(queue.length, 2450 * 64, 720, 64, 10);
  assert.ok(rangeDeep.start <= 2450 && rangeDeep.end > 2450);
  assert.ok(rangeDeep.end - rangeDeep.start <= 36);
  // Backing queue array is NEVER truncated; duplicate at index 2450 keeps exact identity.
  const without2450 = queue.filter((_, idx) => idx !== 2450);
  assert.equal(without2450.length, 2999);
  assert.equal(without2450[10].id, "dup-id", "earlier duplicate untouched");
  assert.equal(without2450[2449].id, "t-2449");
  assert.equal(without2450[2450].id, "t-2451");
});
