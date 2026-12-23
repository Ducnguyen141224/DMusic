import assert from "node:assert/strict";
import { test } from "node:test";
import { createNativePlaybackQueue, createInlineVideoSurfaceWriter, createSleepIntentFence } from "../src/androidPlaybackLifecycle.ts";

const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test("a dispatched video write settles before music takes ownership", async () => {
  const enqueue = createNativePlaybackQueue();
  const finishVideo = deferred();
  let selection = "video";
  const events = [];
  const a = enqueue(async () => {
    events.push("dispatch video");
    await finishVideo.promise;
    events.push("apply video");
    if (selection !== "video") events.push("pause stale video");
  });
  await tick();
  selection = "music";
  const b = enqueue(() => { events.push("apply music"); });
  await tick();
  assert.deepEqual(events, ["dispatch video"]);
  finishVideo.resolve();
  await Promise.all([a, b]);
  assert.deepEqual(events, ["dispatch video", "apply video", "pause stale video", "apply music"]);
});

test("a rejected write does not block newer playback work", async () => {
  const enqueue = createNativePlaybackQueue();
  const a = enqueue(() => { throw new Error("not connected"); });
  const b = enqueue(() => "music");
  await assert.rejects(a, /not connected/);
  assert.equal(await b, "music");
});

test("closing drops pending old bounds and sends hide after the in-flight write", async () => {
  const firstWrite = deferred();
  const commands = [];
  const surface = createInlineVideoSurfaceWriter(async spec => {
    commands.push(spec);
    if (commands.length === 1) await firstWrite.promise;
  });
  const owner = Symbol();
  surface.update(owner, { visible: true, x: 1 });
  surface.update(owner, { visible: true, x: 2 });
  surface.release(owner);
  surface.rebind(owner);
  firstWrite.resolve();
  await tick();
  assert.deepEqual(commands, [{ visible: true, x: 1 }, { visible: false }]);
});

test("an old player's release cannot hide the new owner's surface", async () => {
  const commands = [];
  const surface = createInlineVideoSurfaceWriter(async spec => { commands.push(spec); });
  const oldOwner = Symbol();
  const newOwner = Symbol();
  surface.update(oldOwner, { visible: true, id: "yt:A" });
  surface.update(newOwner, { visible: true, id: "yt:B" });
  surface.release(oldOwner);
  await tick();
  assert.deepEqual(commands, [{ visible: true, id: "yt:A" }, { visible: true, id: "yt:B" }]);
});

test("replaying after Media3 detached re-sends unchanged mini-player bounds", async () => {
  const commands = [];
  const surface = createInlineVideoSurfaceWriter(async spec => { commands.push(spec); });
  const owner = Symbol();
  const mini = { visible: true, id: "yt:A", x: 28, y: 300, width: 180, height: 100 };
  surface.update(owner, mini);
  surface.update(owner, { ...mini });
  await tick();
  assert.equal(commands.length, 1);
  surface.rebind(owner);
  await tick();
  assert.deepEqual(commands, [mini, mini]);
});

test("a geometry update can retry the current bounds if the bridge rejected them", async () => {
  let attempts = 0;
  const surface = createInlineVideoSurfaceWriter(async () => {
    if (++attempts === 1) throw new Error("bridge unavailable");
  });
  const owner = Symbol();
  const mini = { visible: true, id: "yt:A", x: 28 };
  surface.update(owner, mini);
  await tick();
  surface.update(owner, mini);
  await tick();
  assert.equal(attempts, 2);
});

test("a late state reply cannot bless an older playback gesture; delayed old replies do not break replay", () => {
  const fence = createSleepIntentFence();
  fence.observe(10);
  const click = fence.capture();
  fence.observe(11);
  assert.notEqual(click, fence.capture());
  fence.observe(10);
  assert.equal(fence.capture(), 11);
  for (const bad of [undefined, -1, 0.5, Infinity, NaN]) fence.observe(bad);
  assert.equal(fence.capture(), 11);
});

test("if expiry has not yet reached the webview, fail closed once and allow explicit retry from the reply", () => {
  const fence = createSleepIntentFence();
  const beforeFirstObservation = fence.capture();
  assert.notEqual(beforeFirstObservation, 5);
  fence.observe(5);
  assert.equal(fence.capture(), 5);
});
