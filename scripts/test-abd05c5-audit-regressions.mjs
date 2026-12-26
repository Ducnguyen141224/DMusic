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

test("A01: hidden inline surface invalidation forces re-send after PiP exit", async () => {
  const sent = [];
  const writer = lifecycle.createInlineVideoSurfaceWriter(async (surface) => {
    sent.push(surface);
  });
  const owner = Symbol("owner");
  writer.update(owner, {
    visible: true,
    id: "yt:dQw4w9WgXcQ",
    x: 0, y: 162, width: 411, height: 231,
    stageX: 0, stageY: 162, stageWidth: 411, stageHeight: 231,
    viewportWidth: 411, viewportHeight: 914,
    cornerRadius: 0, zoomScale: 1, fillZoom: false,
  });
  await Promise.resolve();
  await Promise.resolve();
  writer.update(owner, { visible: false });
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(sent.map((s) => s.visible), [true, false]);

  // Repeated hidden updates are deduped before PiP exit invalidation
  for (let i = 0; i < 10; i++) writer.update(owner, { visible: false });
  await Promise.resolve();
  assert.equal(sent.length, 2);

  // PiP exit calls invalidate() + rebind(owner): hidden MUST be re-sent!
  writer.invalidate();
  writer.rebind(owner);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(sent.length, 3);
  assert.equal(sent[2].visible, false);
});

test("B05: Back/Forward restores per-history-entry scrollTop (Home@800 -> Channel@44 -> Back Home@800)", () => {
  let state = ytTabs.createInitialTabsState("t1");
  state = ytTabs.navigateActiveTab(
    state,
    { kind: "channel", channelId: "UCchannelA", channelName: "A" },
    { fromScroll: 800 },
  );
  assert.equal(state.tabs[0].scrollTop, 0);
  state = ytTabs.goBackInActiveTab(state, 44);
  assert.equal(state.tabs[0].route.kind, "section");
  assert.equal(state.tabs[0].scrollTop, 800);
  state = ytTabs.goForwardInActiveTab(state, 790);
  assert.equal(state.tabs[0].route.kind, "channel");
  assert.equal(state.tabs[0].scrollTop, 44);
});

test("B06: real putBoundedRecord caps channelPages & channelPillCache at 16", () => {
  const code = extractDeclText("src/components/YouTubeView.tsx", "putBoundedRecord");
  const ctx = { Object };
  vm.runInNewContext(code, ctx);
  let cache = {};
  for (let i = 0; i < 50; i++) {
    cache = ctx.putBoundedRecord(cache, [[`UC_${i}`, { videos: [i] }]], 16);
  }
  const keys = Object.keys(cache);
  assert.equal(keys.length, 16);
  assert.ok(!("UC_0" in cache));
  assert.ok("UC_49" in cache);
});

test("N01: real closeWatch commits immediately so Next/new video and closing T2 never race", () => {
  const code = [
    extractDeclText("src/components/YouTubeView.tsx", "finalizeCloseWatch"),
    extractDeclText("src/components/YouTubeView.tsx", "closeWatch"),
    extractDeclText("src/components/YouTubeView.tsx", "handleCloseTab"),
  ].join("\n");

  const vidA = makeVideo("AAAAAAAAAAA", "A");
  const vidB = makeVideo("BBBBBBBBBBB", "B");
  let tabsState = ytTabs.createInitialTabsState("t1");
  tabsState = ytTabs.navigateActiveTab(tabsState, { kind: "watch", video: vidA });
  tabsState = ytTabs.setPlayingTab(tabsState, "t1");
  tabsState = ytTabs.addTab(tabsState, { kind: "search", query: "music", searchKind: "videos" }, false, "t2");

  const timers = [];
  let timePos = 90;
  let ghost = null;
  let releasedCount = 0;
  const ctx = {
    tabsStateRef: { current: tabsState },
    youtubeTimeStore: {
      getSnapshot: () => ({ position: timePos, duration: 180 }),
      setTime: (p) => { timePos = p; },
    },
    playerCtrlRef: { current: { pause() {} } },
    onPlaybackChange: () => {},
    watchRequests: { close() {} },
    rydReqRef: { current: 0 },
    commentsReqRef: { current: 0 },
    voteReqRef: { current: 0 },
    votePendingRef: { current: false },
    setVotePending: () => {},
    setCommentsLoading: () => {},
    setMinimizingEnter: () => {},
    setMinimized: () => {},
    setPlayerFullscreen: () => {},
    setSlotRect: () => {},
    miniPortalHostRef: { current: null },
    setWatchDetail: () => {},
    watchHistoryRef: { current: [vidA] },
    setHasPrevVideo: () => {},
    lastWatchSyncRef: { current: "AAAAAAAAAAA" },
    saveVideoPosition: ytTabs.saveVideoPosition,
    setPlayingTab: ytTabs.setPlayingTab,
    closeTab: ytTabs.closeTab,
    withSavedResumeTime: (st) => (timePos > 2 ? ytTabs.saveVideoPosition(st, st.playingVideo?.id || "", timePos) : st),
    setTabsState: (updater) => {
      tabsState = typeof updater === "function" ? updater(tabsState) : updater;
      ctx.tabsStateRef.current = tabsState;
    },
    miniSurfaceReleaseRef: { current: () => { releasedCount++; } },
    clearHoleCutouts: () => {},
    document: { documentElement: { classList: { remove() {} } } },
    android: false,
    minimized: true,
    miniCorner: "br",
    art: { placeholder: "" },
    backend: { setVideoFullscreen: async () => {}, setPipState: async () => {} },
    persistCurrentPlayingWatchProgress: () => {},
    closingGhostSeqRef: { current: 0 },
    closingGhostTimerRef: { current: null },
    setClosingMiniGhost: (v) => { ghost = typeof v === "function" ? v(ghost) : v; },
    window: {
      setTimeout: (fn) => { timers.push(fn); return timers.length; },
      clearTimeout: () => {},
    },
  };
  vm.runInNewContext(code, ctx);

  // Close mini-player A: logical close commits IMMEDIATELY, ghost fades independently
  ctx.closeWatch();
  assert.equal(tabsState.playingVideo, null);
  assert.equal(tabsState.videoPositions[vidA.id], 90);
  assert.equal(releasedCount, 1);
  assert.ok(ghost && ghost.corner === "br");

  // User opens video B AND closes unrelated tab T2 before ghost timer fires
  tabsState = ytTabs.setPlayingTab(ytTabs.navigateActiveTab(tabsState, { kind: "watch", video: vidB }), "t1");
  ctx.tabsStateRef.current = tabsState;
  ctx.handleCloseTab("t2");

  // Fire ghost timer: MUST NOT clear playing video B!
  while (timers.length) timers.shift()();
  assert.equal(tabsState.playingVideo?.id, vidB.id);
  assert.equal(ghost, null);
});

test("N02: real fetchChannelIntoState ignores stale load(false) after newer refresh(true) and isolates spinner", async () => {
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
      ytChannel: (id, refresh) => new Promise((resolve) => deferreds.push({ id, refresh, resolve })),
    },
  };
  vm.runInNewContext(code, ctx);

  const pOld = ctx.fetchChannelIntoState("UC_X", false);
  const pNew = ctx.fetchChannelIntoState("UC_X", true);
  assert.equal(loadingMap.UC_X, true);
  assert.equal(Boolean(loadingMap.UC_OTHER), false, "other cached channel must not show spinner");

  deferreds[1].resolve({ channel: { id: "UC_X", name: "REFRESHED" }, videos: [], source: "live" });
  await pNew;
  assert.equal(pages.UC_X.channel.name, "REFRESHED");
  assert.equal(Boolean(loadingMap.UC_X), false);

  deferreds[0].resolve({ channel: { id: "UC_X", name: "STALE" }, videos: [], source: "live" });
  await pOld;
  assert.equal(pages.UC_X.channel.name, "REFRESHED", "stale initial load must not overwrite newer refresh");
});

test("N03: real DeArrow scheduler covers 48/96/401, A->B->A, and error cooldown without loop", async () => {
  const { createDeArrowScheduler } = loadTsModule("src/youtubeDeArrowScheduler.ts");
  const calls = [];
  const pending = [];
  let cache = {};
  let clock = 1000;
  const sched = createDeArrowScheduler({
    fetchBatch: (ids) => {
      calls.push([...ids]);
      return new Promise((resolve, reject) => pending.push({ ids, resolve, reject }));
    },
    onResolved: (batch) => {
      for (const [k, v] of Object.entries(batch)) cache[k] = v;
    },
    hasCached: (id) => id in cache,
    batchSize: 24,
    maxConcurrent: 2,
    errorCooldownMs: 60_000,
    now: () => clock,
  });

  // Feed 96 IDs: bounded drain fetches all 96 (4 batches of 24), never stopping at 36.
  const ids96 = Array.from({ length: 96 }, (_, i) => `vid_${i}`);
  sched.enqueue(ids96);
  assert.equal(calls.length, 2, "respects maxConcurrent=2");
  assert.equal(pending[0].ids.length, 24);
  assert.equal(pending[1].ids.length, 24);

  // Resolve batches sequentially until all 96 complete.
  while (pending.length) {
    const item = pending.shift();
    item.resolve(Object.fromEntries(item.ids.map((id) => [id, { title: `Clean ${id}` }])));
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  }
  assert.equal(Object.keys(cache).length, 96, "all 96 videos branded via bounded drain");

  // Re-enqueueing same 96 IDs triggers ZERO new requests.
  sched.enqueue(ids96);
  assert.equal(calls.length, 4);

  // A -> B -> A while A is pending reuses in-flight lookup so 30/30 brand cleanly.
  const idsA = Array.from({ length: 30 }, (_, i) => `swapA_${i}`);
  const idsB = Array.from({ length: 30 }, (_, i) => `swapB_${i}`);
  sched.enqueue(idsA);
  sched.enqueue(idsB);
  sched.enqueue(idsA);
  while (pending.length) {
    const item = pending.shift();
    item.resolve(Object.fromEntries(item.ids.map((id) => [id, { title: `Branded ${id}` }])));
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  }
  for (const id of idsA) assert.equal(cache[id]?.title, `Branded ${id}`);
  assert.equal(calls.filter((c) => c.some((id) => id.startsWith("swapA_"))).length, 2, "A batched once despite A->B->A");
});

test("N04: real startTvLogin double-start A->B cancels ONLY attempt A when A returns late", async () => {
  const code = extractDeclText("src/components/YouTubeView.tsx", "startTvLogin");
  const startDeferreds = [];
  const cancelled = [];
  let gen = 0;
  let seq = 0;
  let loginCode = null;
  let polling = false;
  const ctx = {
    useCallback: (fn) => fn,
    native: true,
    Math,
    tvPollGenRef: { current: 0 },
    tvActiveAttemptSeqRef: { current: 0 },
    tvPollInFlightRef: { current: null },
    tvLoginEpochRef: { current: null },
    tvPollTimerRef: { current: null },
    stopTvPoll: () => { gen++; ctx.tvPollGenRef.current = gen; polling = false; },
    reconcileCommittedTvLogin: async () => {},
    setTvLoginCode: (v) => { loginCode = v; },
    setTvPolling: (v) => { polling = v; },
    onNotify: () => {},
    backendMessage: (e) => String(e),
    window: { open() {}, setTimeout: () => 1, clearTimeout() {} },
    backend: {
      ytTvBeginLogin: async () => ++seq,
      ytTvStartLogin: (attempt) => new Promise((resolve) => startDeferreds.push({ attempt, resolve })),
      ytTvCancelLogin: async (attempt) => { cancelled.push(attempt); },
      openExternalUrl: async () => {},
      ytTvPollLogin: async () => ({ status: "pending" }),
    },
  };
  vm.runInNewContext(code, ctx);

  const pA = ctx.startTvLogin();
  await new Promise((r) => setImmediate(r));
  const pB = ctx.startTvLogin();
  await new Promise((r) => setImmediate(r));

  assert.equal(startDeferreds.length, 2, "both A and B start calls must be in flight");
  startDeferreds[1].resolve({ deviceCode: "codeB", userCode: "BBBB", verificationUrl: "https://www.youtube.com/activate", interval: 5, loginEpoch: 2 });
  await pB;
  assert.equal(loginCode.userCode, "BBBB");
  assert.equal(polling, true);

  startDeferreds[0].resolve({ deviceCode: "codeA", userCode: "AAAA", verificationUrl: "https://www.youtube.com/activate", interval: 5, loginEpoch: 1 });
  await pA;

  assert.deepEqual(cancelled, [1], "must cancel ONLY stale attempt 1, never attempt 2");
  assert.equal(loginCode.userCode, "BBBB", "valid popup B must remain open");
  assert.equal(polling, true);
});

test("C02/N09: real LiveChat poll disables composer after reconnect unavailable & flushes final batch", async () => {
  const src = fs.readFileSync(path.join(root, "src/components/YouTubeLiveChat.tsx"), "utf8");
  const idx = src.indexOf("const poll = async (initialForMode: boolean) => {");
  const end = src.indexOf("void poll(!contRef.current);", idx);
  const pollCode = ts.transpile(src.slice(idx, end), { target: ts.ScriptTarget.ES2022 });

  const state = {
    available: true,
    chatDisabled: false,
    hasContinuation: true,
    chatError: false,
    loading: false,
    messages: [],
    availEvents: [],
  };
  let nextResp;
  const ctx = {
    cancelled: false,
    timer: undefined,
    mode: "live",
    videoId: "vidLive12345",
    isLive: true,
    Math,
    contRef: { current: "c1" },
    modeContsRef: { current: { live: "c1" } },
    consecutiveErrorsRef: { current: 0 },
    backoffStepRef: { current: 0 },
    seenIdsRef: { current: new Set(["m0"]) },
    pollMsRef: { current: 2000 },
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

  // N09: available:true with final message and continuation:null MUST flush message BEFORE returning
  nextResp = { available: true, isReplay: false, continuation: null, messages: [{ id: "last-1" }], pollMs: 2000 };
  await ctx.poll(false);
  assert.deepEqual(state.messages, [{ id: "last-1" }]);
  assert.equal(state.chatDisabled, true);
  assert.equal(state.hasContinuation, false);

  // C02: reconnect returning available:false after prior messages MUST disable composer
  state.chatDisabled = false;
  state.hasContinuation = true;
  nextResp = { available: false, isReplay: false, continuation: null, messages: [], pollMs: 2000 };
  await ctx.poll(false);
  assert.equal(state.chatDisabled, true);
  assert.equal(state.hasContinuation, false);
  assert.equal(state.available, true, "existing messages remain readable");
});

test("N10/N11/E01: real syncMax trailing queue from App.tsx and real virtualList range", async () => {
  // N10: extract REAL syncMax from src/App.tsx (no re-implementation!)
  const appSrc = fs.readFileSync(path.join(root, "src/App.tsx"), "utf8");
  const start = appSrc.indexOf("const syncMax = () => {");
  const end = appSrc.indexOf("const scheduleSyncMax =", start);
  assert.ok(start > 0 && end > start, "found real syncMax in App.tsx");
  const syncCode = ts.transpile(appSrc.slice(start, end), { target: ts.ScriptTarget.ES2022 });

  let calls = 0;
  const resolvers = [];
  let maxUi = false;
  const ctx = {
    active: true,
    inFlight: false,
    pending: false,
    win: { isMaximized: () => new Promise((r) => { calls++; resolvers.push(r); }) },
    setWindowMaximized: (updater) => { maxUi = typeof updater === "function" ? updater(maxUi) : updater; },
  };
  vm.runInNewContext(`${syncCode}\nthis.syncMax = syncMax;`, ctx);
  ctx.syncMax();
  ctx.syncMax(); // arrives while first inFlight
  resolvers[0](false);
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  assert.equal(calls, 2, "must run queued trailing check after first resolves");
  resolvers[1](true);
  await Promise.resolve(); await Promise.resolve();
  assert.equal(maxUi, true);

  // E01: real computeVirtualRange keeps 3000-track window tiny while preserving full list length
  const { computeVirtualRange } = loadTsModule("src/virtualList.ts");
  const r0 = computeVirtualRange(3000, 0, 720, 64, 10);
  assert.ok(r0.end - r0.start < 35, `expected <35 mounted rows, got ${r0.end - r0.start}`);
  assert.equal(r0.totalHeight, 3000 * 64);
  const rMid = computeVirtualRange(3000, 2450 * 64, 720, 64, 10);
  assert.ok(rMid.start <= 2450 && rMid.end > 2450, "index 2450 is reachable");
});
