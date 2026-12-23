import assert from "node:assert/strict";
import { test } from "node:test";
import { createYouTubeWatchRequests } from "../src/youtubeWatchRequests.ts";

const detail = (id, source = "live") => ({ id, source });

test("a failed refresh preserves permission for the first successful response", () => {
  const requests = createYouTubeWatchRequests();
  const first = requests.open("a");
  const refresh = requests.refresh("a");
  assert.equal(requests.shouldReportError(refresh), true);
  assert.equal(requests.accept(first, detail("a")), true);
});

test("an older success cannot clobber a successful refresh", () => {
  const requests = createYouTubeWatchRequests();
  const first = requests.open("a");
  const refresh = requests.refresh("a");
  assert.equal(requests.accept(refresh, detail("a")), true);
  assert.equal(requests.accept(first, detail("a")), false);
});

test("a stale fallback cannot prevent or replace live detail", () => {
  const requests = createYouTubeWatchRequests();
  const first = requests.open("a");
  const refresh = requests.refresh("a");
  assert.equal(requests.accept(refresh, detail("a", "stale_cache")), true);
  assert.equal(requests.accept(first, detail("a")), true);
  assert.equal(requests.accept(requests.refresh("a"), detail("a", "stale_cache")), false);
});

test("close and re-open invalidate requests even for the same video ID", () => {
  const requests = createYouTubeWatchRequests();
  const first = requests.open("a");
  const oldRefresh = requests.refresh("a");
  requests.close();
  assert.equal(requests.refresh("a"), null);

  const second = requests.open("a");
  assert.equal(requests.shouldReportError(oldRefresh), false);
  assert.equal(requests.accept(first, detail("a")), false);
  assert.equal(requests.accept(second, detail("a")), true);
});

test("navigation rejects old requests and a mismatched detail", () => {
  const requests = createYouTubeWatchRequests();
  const old = requests.open("a");
  const current = requests.open("b");
  assert.equal(requests.refresh("a"), null);
  assert.equal(requests.accept(old, detail("a")), false);
  assert.equal(requests.accept(current, detail("a")), false);
  assert.equal(requests.accept(current, detail("b")), true);
});

test("reopening the same open video prevents stale_cache from overwriting live detail", () => {
  const requests = createYouTubeWatchRequests();
  const first = requests.open("a");
  assert.equal(requests.accept(first, detail("a", "live")), true);
  const reopened = requests.open("a");
  assert.equal(requests.accept(first, detail("a", "live")), false);
  assert.equal(requests.accept(reopened, detail("a", "stale_cache")), false);
  assert.equal(requests.accept(reopened, detail("a", "live")), true);
});
