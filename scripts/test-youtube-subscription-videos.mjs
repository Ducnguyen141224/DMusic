import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mergeSubscriptionChannelVideos,
  resolveWatchIsLive,
} from "../src/youtubeSubscriptionVideos.ts";

const video = { id: "stream00001", channelId: "UC1234567890123456789012", publishedAt: 1 };
const live = { ...video, isLive: true, duration: 0 };
const replay = { ...video, isLive: false, duration: 180 };
const rss = { ...video, isLive: false, duration: 0 };

test("fresh confirmed replay clears old LIVE in the channel filter", () => {
  const [merged] = mergeSubscriptionChannelVideos([live], [replay], 1, 2);
  assert.equal(merged.isLive, false);
  assert.equal(merged.duration, 180);
});

test("fresh channel replay clears cached feed LIVE", () => {
  const [merged] = mergeSubscriptionChannelVideos([replay], [live], 2, 0);
  assert.equal(merged.isLive, false);
});

test("a later confirmed LIVE wins over an older replay", () => {
  const [merged] = mergeSubscriptionChannelVideos([replay], [live], 1, 2);
  assert.equal(merged.isLive, true);
  assert.equal(merged.duration, 0);
});

test("fresh channel LIVE clears stale duration from an older cached replay", () => {
  const [merged] = mergeSubscriptionChannelVideos([live], [replay], 2, 1);
  assert.equal(merged.isLive, true);
  assert.equal(merged.duration, 0);
});

test("RSS alone cannot clear a live badge", () => {
  const [merged] = mergeSubscriptionChannelVideos([live], [rss], 1, 2);
  assert.equal(merged.isLive, true);
  assert.equal(merged.duration, 0);
});

test("watchDetail replay clears Live Chat when not stale_cache", () => {
  assert.equal(resolveWatchIsLive(live, { id: live.id, isLive: false, source: "live" }), false);
  assert.equal(resolveWatchIsLive(live, { id: live.id, isLive: false, source: "cache" }), false);
  assert.equal(resolveWatchIsLive(live, { id: live.id, isLive: false, source: "stale_cache" }), true);
  assert.equal(resolveWatchIsLive(replay, { id: replay.id, isLive: true, source: "live" }), true);
  assert.equal(resolveWatchIsLive(live, { id: "other000001", isLive: false, source: "live" }), true);
  assert.equal(resolveWatchIsLive(live, null), true);
});
