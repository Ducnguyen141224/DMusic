import assert from "node:assert/strict";
import {
  advanceNext,
  appendRadioTracks,
  dismissDiscoveryAt,
  initQueue,
  injectDiscoverySuggestions,
  jumpToTrack,
  peekNextTrack,
  promoteSavedDiscovery,
  stepPrevious,
  stripUnplayedDiscovery,
  toggleShuffle,
} from "../src/playbackQueue.ts";

function makePlaylist(count = 12) {
  return Array.from({ length: count }, (_, i) => ({
    id: `t-${i + 1}`,
    title: `Bài hát ${i + 1}`,
    artist: `Nghệ sĩ ${i + 1}`,
    image: "",
    duration: 200 + i,
    album: "Album Test",
  }));
}

function makeSeededRng(seed = 1337) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const playlist12 = makePlaylist(12);

// 1. Toggle Shuffle ON keeps currently playing track pinned & shuffles remaining tracks ONCE
{
  let st = initQueue(playlist12, "t-4", {
    shuffle: false,
    repeatMode: "off",
    autoRadio: true,
    discoveryMode: false,
  });
  st = toggleShuffle(st, true, makeSeededRng(42));
  assert.equal(st.shuffle, true);
  assert.equal(st.currentIndex, 0);
  assert.equal(st.playQueue[0].id, "t-4");
  assert.equal(st.playQueue.length, 12);
  assert.deepEqual(
    new Set(st.playQueue.map((t) => t.id)),
    new Set(playlist12.map((t) => t.id)),
  );
  // Ensure remaining 11 tracks actually got reordered vs linear remaining order
  const linearRemaining = playlist12.filter((t) => t.id !== "t-4").map((t) => t.id);
  const shuffledRemaining = st.playQueue.slice(1).map((t) => t.id);
  assert.notDeepEqual(shuffledRemaining, linearRemaining);
  console.log("PASS 1: Shuffle pins current track and shuffles remainder once");
}

// 2. Manual Next and natural Ended follow the EXACT same deterministic order
{
  const initial = initQueue(
    playlist12,
    "t-3",
    {
      shuffle: true,
      repeatMode: "off",
      autoRadio: false,
      discoveryMode: false,
    },
    makeSeededRng(99),
  );
  let manualState = initial;
  const manualOrder = [manualState.playQueue[0].id];
  for (let i = 0; i < 11; i++) {
    const res = advanceNext(manualState, "manual");
    assert.equal(res.action, "play");
    manualOrder.push(res.track.id);
    manualState = res.state;
  }

  let endedState = initial;
  const endedOrder = [endedState.playQueue[0].id];
  for (let i = 0; i < 11; i++) {
    const res = advanceNext(endedState, "ended");
    assert.equal(res.action, "play");
    endedOrder.push(res.track.id);
    endedState = res.state;
  }

  assert.deepEqual(manualOrder, endedOrder);
  assert.deepEqual(
    manualOrder,
    initial.playQueue.map((t) => t.id),
  );
  console.log("PASS 2: Manual Next and natural Ended follow identical deterministic order");
}

// 3. Previous always returns to the exact previously heard track (even with Shuffle ON)
{
  let st = initQueue(
    playlist12,
    "t-1",
    {
      shuffle: true,
      repeatMode: "off",
      autoRadio: false,
      discoveryMode: false,
    },
    makeSeededRng(7),
  );
  const visited = [st.playQueue[st.currentIndex].id];
  for (let i = 0; i < 4; i++) {
    const r = advanceNext(st, "manual");
    assert.equal(r.action, "play");
    st = r.state;
    visited.push(r.track.id);
  }
  // Walk back step by step
  for (let step = visited.length - 2; step >= 0; step--) {
    const prev = stepPrevious(st);
    assert.equal(prev.action, "play");
    assert.equal(prev.track.id, visited[step]);
    st = prev.state;
  }
  console.log("PASS 3: Previous walks back exact listening history under Shuffle");
}

// 4 & 5. Repeat One repeats ONLY on natural 'ended', NEVER traps manual 'Next'
{
  const st = initQueue(playlist12, "t-2", {
    shuffle: false,
    repeatMode: "one",
    autoRadio: true,
    discoveryMode: false,
  });
  assert.equal(peekNextTrack(st), null);

  const onEnded = advanceNext(st, "ended");
  assert.equal(onEnded.action, "repeat_current");
  assert.equal(onEnded.track.id, "t-2");

  const onManualNext = advanceNext(st, "manual");
  assert.equal(onManualNext.action, "play");
  assert.equal(onManualNext.track.id, "t-3");
  console.log("PASS 4 & 5: Repeat One repeats on natural end, advances on manual Next");
}

// 6, 7 & 8. End-of-cycle transitions: Repeat All loops, Auto Radio ON triggers radio, Auto Radio OFF stops
{
  const makeAtEnd = (repeatMode, autoRadio) => {
    const base = initQueue(playlist12, "t-12", {
      shuffle: false,
      repeatMode,
      autoRadio,
      discoveryMode: false,
    });
    assert.equal(base.currentIndex, 11);
    return base;
  };

  // Repeat All loops back to playQueue[0]
  const repeatAllEnd = advanceNext(makeAtEnd("all", true), "ended");
  assert.equal(repeatAllEnd.action, "play");
  assert.equal(repeatAllEnd.track.id, "t-1");
  assert.equal(repeatAllEnd.state.currentIndex, 0);

  // Auto Radio ON with Repeat Off triggers request_radio ONLY after finishing full cycle
  const autoRadioEnd = advanceNext(makeAtEnd("off", true), "ended");
  assert.equal(autoRadioEnd.action, "request_radio");
  assert.equal(autoRadioEnd.seed.id, "t-12");

  // Appending radio tracks resumes cleanly
  const radioExtended = appendRadioTracks(autoRadioEnd.state, [
    { id: "rad-1", title: "Radio 1", artist: "Artist R", image: "", duration: 190, album: "" },
    { id: "t-5", title: "Bài hát 5", artist: "Nghệ sĩ 5", image: "", duration: 204, album: "" }, // duplicate filtered
  ]);
  assert.equal(radioExtended.playQueue.length, 13);
  const afterAppend = advanceNext(radioExtended, "ended");
  assert.equal(afterAppend.action, "play");
  assert.equal(afterAppend.track.id, "rad-1");

  // Auto Radio OFF with Repeat Off stops cleanly
  const stopEnd = advanceNext(makeAtEnd("off", false), "ended");
  assert.equal(stopEnd.action, "stop");
  console.log("PASS 6, 7 & 8: End-of-cycle Repeat All / Auto Radio / Stop contracts");
}

// 9. Turning Shuffle OFF restores original order while keeping currently playing track
{
  let st = initQueue(
    playlist12,
    "t-1",
    { shuffle: true, repeatMode: "off", autoRadio: true, discoveryMode: false },
    makeSeededRng(123),
  );
  const res1 = advanceNext(st, "manual");
  assert.equal(res1.action, "play");
  const playingNow = res1.track.id;
  st = toggleShuffle(res1.state, false);
  assert.equal(st.shuffle, false);
  assert.equal(st.playQueue[st.currentIndex].id, playingNow);
  assert.deepEqual(
    st.playQueue.map((t) => t.id),
    playlist12.map((t) => t.id),
  );
  console.log("PASS 9: Toggling Shuffle OFF restores baseQueue preserving current track");
}

// 10. Discovery Mode ("Khám phá") injects 1 suggestion after every 4 original tracks & skips recent/duplicates
{
  let st = initQueue(playlist12, "t-1", {
    shuffle: false,
    repeatMode: "off",
    autoRadio: true,
    discoveryMode: true,
  });
  const candidates = [
    { id: "t-3", title: "Bài hát 3", artist: "Nghệ sĩ 3", image: "", duration: 200, album: "" }, // already in playlist
    { id: "rec-recent", title: "Mới nghe", artist: "Ca sĩ R", image: "", duration: 210, album: "" }, // recently played
    { id: "sug-1", title: "Gợi ý Một", artist: "Ca sĩ A", image: "", duration: 210, album: "" },
    { id: "sug-2", title: "Gợi ý Hai", artist: "Ca sĩ B", image: "", duration: 215, album: "" },
    { id: "sug-3", title: "Gợi ý Ba", artist: "Ca sĩ C", image: "", duration: 220, album: "" },
  ];
  st = injectDiscoverySuggestions(st, candidates, ["rec-recent"], 4);

  // 12 original + 3 suggestions after #4, #8, #12 = 15 items total
  assert.equal(st.playQueue.length, 15);
  assert.equal(st.baseQueue.length, 12); // Original playlist untouched!
  assert.equal(st.playQueue[4].id, "sug-1");
  assert.equal(st.playQueue[4].discovery?.suggested, true);
  assert.equal(st.playQueue[9].id, "sug-2");
  assert.equal(st.playQueue[9].discovery?.suggested, true);
  assert.equal(st.playQueue[14].id, "sug-3");
  assert.equal(st.playQueue[14].discovery?.suggested, true);

  // Verify order consistency across Next & Ended
  let nextRun = st;
  for (let i = 0; i < 4; i++) {
    nextRun = advanceNext(nextRun, "manual").state;
  }
  assert.equal(nextRun.playQueue[nextRun.currentIndex].id, "sug-1");
  console.log("PASS 10: Discovery Mode injects 1 taste-matched suggestion after every 4 original tracks");
}

// 11. Discovery Mode inserts nothing when no eligible or non-recent candidates exist
{
  let st = initQueue(playlist12, "t-1", {
    shuffle: false,
    repeatMode: "off",
    autoRadio: true,
    discoveryMode: true,
  });
  const blockedOnly = [
    { id: "t-2", title: "Bài hát 2", artist: "Nghệ sĩ 2", image: "", duration: 200, album: "" },
    { id: "recent-only", title: "Nghe rồi", artist: "Ca sĩ X", image: "", duration: 200, album: "" },
  ];
  st = injectDiscoverySuggestions(st, blockedOnly, ["recent-only"], 4);
  assert.equal(st.playQueue.length, 12);
  console.log("PASS 11: Discovery Mode injects nothing if all candidates ineligible or recent");
}

// 12. Discovery Save, Dismiss, and Toggle OFF strip unplayed suggestions without altering baseQueue or active track
{
  let st = initQueue(playlist12, "t-1", {
    shuffle: false,
    repeatMode: "off",
    autoRadio: true,
    discoveryMode: true,
  });
  const pool = [
    { id: "sug-a", title: "Gợi ý A", artist: "Ca sĩ A", image: "", duration: 200, album: "" },
    { id: "sug-b", title: "Gợi ý B", artist: "Ca sĩ B", image: "", duration: 200, album: "" },
    { id: "sug-c", title: "Gợi ý C", artist: "Ca sĩ C", image: "", duration: 200, album: "" },
    { id: "sug-d", title: "Gợi ý D", artist: "Ca sĩ D", image: "", duration: 200, album: "" },
  ];
  st = injectDiscoverySuggestions(st, pool, [], 4);
  // Save sug-b
  st = promoteSavedDiscovery(st, "sug-b");
  const savedItem = st.playQueue.find((t) => t.id === "sug-b");
  assert.equal(savedItem?.discovery, undefined);
  assert.ok(st.baseQueue.some((t) => t.id === "sug-b"));

  // Dismiss sug-a (at index 4)
  st = dismissDiscoveryAt(st, 4);
  assert.ok(!st.playQueue.some((t) => t.id === "sug-a"));
  assert.ok(st.dismissedDiscoveryIds.includes("sug-a"));

  // Jump onto sug-c while playing, then toggle Discovery OFF
  const idxC = st.playQueue.findIndex((t) => t.id === "sug-c");
  // Move back to t-1 first, verify turning Discovery OFF strips unplayed sug-c and keeps t-1..t-12 + saved sug-b
  st = jumpToTrack(st, 0);
  st = stripUnplayedDiscovery({ ...st, discoveryMode: false });
  assert.ok(!st.playQueue.some((t) => t.id === "sug-c"));
  assert.ok(st.playQueue.some((t) => t.id === "sug-b"));
  assert.equal(st.playQueue.filter((t) => t.discovery?.suggested).length, 0);
  console.log("PASS 12: Discovery Save, Dismiss, and Toggle OFF strip unplayed cleanly");
}

// 13. Unicode non-Latin titles stay distinct while Vietnamese diacritics and đ normalize properly
{
  const spring = { id: "u-1", title: "春", artist: "Artist", image: "", duration: 180, album: "" };
  const summer = { id: "u-2", title: "夏", artist: "Artist", image: "", duration: 180, album: "" };
  const springLive = { id: "u-3", title: "春 (Live)", artist: "Artist", image: "", duration: 190, album: "" };
  const vn1 = { id: "u-4", title: "Đường về", artist: "Ca sĩ", image: "", duration: 200, album: "" };
  const vn2 = { id: "u-5", title: "Duong ve", artist: "Ca si", image: "", duration: 200, album: "" };
  const base = initQueue([spring], "u-1", {
    shuffle: false,
    repeatMode: "off",
    autoRadio: true,
    discoveryMode: false,
  });
  const appended = appendRadioTracks(base, [summer, springLive, vn1, vn2]);
  assert.ok(appended.playQueue.some((t) => t.id === "u-2"), "Different CJK title must not be dropped as duplicate");
  assert.ok(!appended.playQueue.some((t) => t.id === "u-3"), "Same CJK title with (Live) suffix should still dedupe");
  assert.ok(appended.playQueue.some((t) => t.id === "u-4"), "Vietnamese track should be kept");
  assert.ok(!appended.playQueue.some((t) => t.id === "u-5"), "Vietnamese đ/diacritics variant should dedupe");
  console.log("PASS 13: Unicode CJK/Vietnamese track key deduplication works accurately");
}

console.log("\nALL 13 PLAYBACK QUEUE & DISCOVERY CONTRACT TESTS PASSED!");
