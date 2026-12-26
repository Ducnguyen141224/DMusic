import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const src = readFileSync("src/youtubeTabs.ts", "utf8");
const { outputText } = ts.transpileModule(src, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
});

const mod = { exports: {} };
runInNewContext(outputText, {
  module: mod,
  exports: mod.exports,
  URL,
  Date,
});
const {
  MAX_YT_TABS,
  addTab,
  closeTab,
  createInitialTabsState,
  goBackInActiveTab,
  goForwardInActiveTab,
  navigateActiveTab,
  parseYouTubeUrlInput,
  selectTab,
  setPlayingTab,
  updateTabMeta,
} = mod.exports;

const sampleVideo = (id, title = "Video", isLive = false) => ({
  id,
  title,
  channelId: "UC_x5XG1OV2P6uZZ5FSM9Ttw",
  channelName: "Channel",
  channelAvatar: "",
  channelVerified: false,
  thumbnail: "",
  duration: isLive ? 0 : 120,
  viewCount: 100,
  publishedAt: null,
  publishedText: "",
  isLive,
});

test("multi-tab creation, selection, cap at MAX_YT_TABS, and closing last tab spawns Home", () => {
  let st = createInitialTabsState("home-1");
  assert.equal(st.tabs.length, 1);
  assert.equal(st.activeTabId, "home-1");

  st = addTab(st, { kind: "section", section: "subscriptions" }, true, "sub-1");
  assert.equal(st.tabs.length, 2);
  assert.equal(st.activeTabId, "sub-1");

  st = addTab(st, { kind: "section", section: "history" }, false, "hist-1");
  assert.equal(st.tabs.length, 3);
  assert.equal(st.activeTabId, "sub-1");

  for (let i = 0; i < MAX_YT_TABS + 4; i++) {
    st = addTab(st, { kind: "watch", video: sampleVideo(`vid000000${String(i).padStart(2, "0")}`) }, false);
  }
  assert.equal(st.tabs.length, MAX_YT_TABS);

  // Close all tabs one by one; final state must keep 1 fresh Home tab
  while (st.tabs.length > 1) {
    st = closeTab(st, st.tabs[0].id).state;
  }
  const lastRes = closeTab(st, st.tabs[0].id);
  assert.equal(lastRes.state.tabs.length, 1);
  assert.equal(lastRes.state.tabs[0].route.kind, "section");
  assert.equal(lastRes.state.tabs[0].route.section, "home");
});

test("closing playing tab reports closedPlayingTab and clears playingTabId", () => {
  let st = createInitialTabsState("home-1");
  st = addTab(st, { kind: "watch", video: sampleVideo("dQw4w9WgXcQ", "Song", true) }, true, "w-1");
  st = setPlayingTab(st, "w-1");
  assert.equal(st.tabs[1].isLive, true);

  st = selectTab(st, "home-1");
  assert.equal(st.playingTabId, "w-1");

  const closed = closeTab(st, "w-1");
  assert.equal(closed.closedPlayingTab, true);
  assert.equal(closed.state.playingTabId, null);
  assert.equal(closed.state.activeTabId, "home-1");
});

test("per-tab back/forward stacks and resumeTime preservation work independently", () => {
  let st = createInitialTabsState("t1");
  st = navigateActiveTab(st, { kind: "section", section: "subscriptions" });
  st = navigateActiveTab(st, { kind: "watch", video: sampleVideo("7u4g483WTzw", "Clip 1") });
  st = updateTabMeta(st, "t1", { resumeTime: 87 });
  assert.equal(st.tabs[0].resumeTime, 87);

  st = goBackInActiveTab(st);
  assert.equal(st.tabs[0].route.section, "subscriptions");
  assert.equal(st.tabs[0].forwardStack.length, 1);

  st = goForwardInActiveTab(st);
  assert.equal(st.tabs[0].route.kind, "watch");
  assert.equal(st.tabs[0].route.video.id, "7u4g483WTzw");

  // Navigating to a new route clears forward stack
  st = goBackInActiveTab(st);
  st = navigateActiveTab(st, { kind: "section", section: "history" });
  assert.equal(st.tabs[0].forwardStack.length, 0);
});

test("parseYouTubeUrlInput handles watch, youtu.be, live, shorts, channel, and @handle", () => {
  const eq = (actual, expected) => assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected);
  eq(parseYouTubeUrlInput("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), {
    kind: "video",
    videoId: "dQw4w9WgXcQ",
  });
  eq(parseYouTubeUrlInput("youtu.be/7u4g483WTzw?t=42"), {
    kind: "video",
    videoId: "7u4g483WTzw",
  });
  eq(parseYouTubeUrlInput("https://youtube.com/live/zoEtcR5EW08"), {
    kind: "video",
    videoId: "zoEtcR5EW08",
  });
  eq(parseYouTubeUrlInput("https://m.youtube.com/shorts/jNQXAC9IVRw"), {
    kind: "video",
    videoId: "jNQXAC9IVRw",
  });
  eq(
    parseYouTubeUrlInput("https://www.youtube.com/channel/UC_x5XG1OV2P6uZZ5FSM9Ttw"),
    { kind: "channel", idOrUrl: "UC_x5XG1OV2P6uZZ5FSM9Ttw" },
  );
  eq(parseYouTubeUrlInput("https://www.youtube.com/@SonTungMTP"), {
    kind: "channel",
    idOrUrl: "https://www.youtube.com/@SonTungMTP",
  });
  assert.equal(parseYouTubeUrlInput("nhạc lofi chill"), null);
  assert.equal(parseYouTubeUrlInput("https://example.com/watch?v=dQw4w9WgXcQ"), null);
});
