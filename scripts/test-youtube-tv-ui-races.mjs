// Run from the repository root: node --test scripts/test-youtube-tv-ui-races.mjs
// Execute the actual UI handlers with a deferred, in-memory bridge (no provider calls).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

function source(file) {
  return ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ESNext, true, ts.ScriptKind.TSX);
}

const view = source("src/components/YouTubeView.tsx");
const chat = source("src/components/YouTubeLiveChat.tsx");

function find(node, predicate) {
  if (predicate(node)) return node;
  return ts.forEachChild(node, (child) => find(child, predicate));
}

function callable(node, scope) {
  assert.ok(node, "test must exercise an existing hook or handler");
  const { outputText } = ts.transpileModule(`globalThis.handler = (${node.getText()});`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  });
  runInNewContext(outputText, scope);
  return scope.handler;
}

function callback(name, scope) {
  const node = find(view, (n) => ts.isVariableDeclaration(n) && n.name.getText() === name);
  return callable(node?.initializer?.arguments?.[0], scope);
}

function attr(node, name) {
  return node.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === name);
}

const noop = () => {};
const ref = (current) => ({ current });
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const page = (id, continuation = null) => ({ comments: [{ id }], continuation });
const feed = (id, continuation = null) => ({ videos: [{ id }], source: "live", continuation });

function commentHarness() {
  const request = ref(0);
  let result = null;
  let loading = false;
  const calls = [];
  const notices = [];
  const load = callback("loadComments", {
    native: true,
    commentsReqRef: request,
    backendMessage: (e) => e.message,
    onNotify: (s) => notices.push(s),
    backend: {
      ytComments(id, continuation, sort) {
        const reply = deferred();
        calls.push({ id, continuation, sort, ...reply });
        return reply.promise;
      },
    },
    setCommentsLoading: (flag) => { loading = flag; },
    setCommentsPage: (next) => { result = typeof next === "function" ? next(result) : next; },
  });
  return { load, request, calls, notices, result: () => result, loading: () => loading };
}

test("slow comments from the previous video do not replace the current video", async () => {
  const h = commentHarness();
  const first = h.load("A", "top");
  const second = h.load("B", "top");
  h.calls[1].resolve(page("only-B"));
  await second;
  h.calls[0].resolve(page("old-A"));
  await first;
  assert.equal(h.result().comments[0].id, "only-B");
  assert.equal(h.loading(), false);
});

test("changing comment sort drops old continuation and keeps the latest loading state", async () => {
  const h = commentHarness();
  let loading = h.load("A", "top");
  h.calls[0].resolve(page("top-A", "TOP-2"));
  await loading;
  const oldNext = h.load("A", "top", "TOP-2");
  const newSort = h.load("A", "newest");
  assert.equal(h.result(), null, "old sort's cursor is no longer visible");
  h.calls[1].reject(new Error("stale error"));
  await oldNext;
  assert.equal(h.loading(), true);
  assert.deepEqual(h.notices, []);
  h.calls[2].resolve(page("newest-A"));
  await newSort;
  assert.equal(h.result().comments[0].id, "newest-A");
  assert.equal(h.loading(), false);
});

test("comment continuation deduplicates repeated IDs and stops a repeated cursor", async () => {
  const h = commentHarness();
  const initial = h.load("A", "top");
  h.calls[0].resolve(page("first", "P2"));
  await initial;
  const second = h.load("A", "top", "P2");
  h.calls[1].resolve({ comments: ["first", "second", "second"].map((id) => ({ id })), continuation: "P2" });
  await second;
  assert.deepEqual(Array.from(h.result().comments, (item) => item.id), ["first", "second"]);
  assert.equal(h.result().continuation, null);
});

test("old feed continuation cannot splice into refreshed Home or clear the newer spinner", async () => {
  const calls = [];
  let current = feed("old1", "OLD2");
  let loading = false;
  const scope = {
    native: true, tab: "home", homeCategory: "all", searchQuery: "", loading: false, loadingMore: false,
    activeFeed: current, feedReqRef: ref(1), feedPageRequestRef: ref(null),
    backend: { ytFeedContinue(_kind, cursor) { const r = deferred(); calls.push({ cursor, ...r }); return r.promise; } },
    onNotify: (s) => assert.fail(s), backendMessage: (e) => e.message,
    setLoadingMore: (flag) => { loading = flag; },
    setHomeFeeds: (update) => { const res = update({ all: current }); current = res.all; },
  };
  const load = callback("loadMoreFeed", scope);
  const old = load();
  callback("beginFeedLoad", scope)();
  current = feed("new1", "NEW2");
  scope.activeFeed = current;
  const fresh = load();
  assert.deepEqual(calls.map((call) => call.cursor), ["OLD2", "NEW2"]);
  calls[0].resolve(feed("old2", "OLD3"));
  await old;
  assert.equal(current.continuation, "NEW2");
  assert.equal(current.videos.length, 1);
  assert.equal(loading, true);
  calls[1].resolve({ videos: ["new1", "new2", "new2"].map((id) => ({ id })), continuation: "NEW3" });
  await fresh;
  assert.deepEqual(Array.from(current.videos, (item) => item.id), ["new1", "new2"]);
  assert.equal(current.continuation, "NEW3");
  assert.equal(loading, false);
});

test("Retry from the History tab does not load subscriptions", () => {
  const box = find(view, (n) => ts.isJsxElement(n) &&
    attr(n.openingElement, "className")?.initializer?.getText() === '"yt-st-error-box"');
  assert.ok(box || find(view, (n) => ts.isJsxSelfClosingElement(n) && n.tagName.getText() === "YouTubeHistoryView"));
  const histEl = find(view, (n) => ts.isJsxSelfClosingElement(n) && n.tagName.getText() === "YouTubeHistoryView");
  const invoked = [];
  callable(attr(histEl, "onRetry").initializer.expression, {
    loadHistoryFeed: (refresh) => invoked.push(["history", refresh]),
    loadSubsFeed: () => invoked.push(["subs"]),
    loadTrending: () => invoked.push(["home"]),
  })();
  assert.deepEqual(invoked, [["history", true]]);
});

function chatHarness() {
  const form = find(chat, (n) => ts.isJsxOpeningElement(n) && n.tagName.getText() === "form");
  const pending = deferred();
  const calls = [];
  const notices = [];
  const scope = {
    native: true, channelId: "channel-A", videoId: "A", draft: "Tin đầu",
    externalSending: false, onSendMessage: undefined,
    sendSessionRef: ref(0), draftVersionRef: ref(0), sendingRef: ref(false),
    backend: { ytTvSendLiveChat: (...args) => { calls.push(args); return pending.promise; } },
    setDraft: (s) => { scope.draft = s; }, setSending: noop, onNotify: (s) => notices.push(s),
    backendMessage: (e) => e.message,
  };
  const submit = callable(attr(form, "onSubmit").initializer.expression, scope);
  return { submit: () => submit({ preventDefault: noop }), pending, calls, notices, scope };
}

test("live chat ignores double submit and the prior success preserves an edited draft", async () => {
  const h = chatHarness();
  h.submit();
  h.submit();
  assert.deepEqual(h.calls, [["channel-A", "A", "Tin đầu"]]);
  h.scope.draft = "Tin kế tiếp";
  h.scope.draftVersionRef.current++;
  h.pending.resolve();
  await new Promise(setImmediate);
  assert.equal(h.scope.draft, "Tin kế tiếp");
  assert.equal(h.scope.sendingRef.current, false);
});

test("switching streams remounts the composer and ignores old send completion", async () => {
  const watchView = source("src/components/youtube/YouTubeWatchView.tsx");
  const render = find(watchView, (n) => ts.isJsxSelfClosingElement(n) && n.tagName.getText() === "YouTubeLiveChat");
  assert.equal(attr(render, "key").initializer.expression.getText(), "watching.id");
  const h = chatHarness();
  h.submit();
  const effect = find(chat, (n) => ts.isCallExpression(n) && n.expression.getText() === "useLayoutEffect");
  const cleanup = callable(effect.arguments[0], h.scope)();
  cleanup();
  h.pending.resolve();
  await new Promise(setImmediate);
  assert.deepEqual(h.notices, []);
  assert.equal(h.scope.draft, "Tin đầu");
});

test("an old video's failed vote cannot roll back the next video's vote", async () => {
  const first = deferred();
  const second = deferred();
  const scope = {
    watching: { id: "A" }, tvStatus: { connected: true }, likeState: "none",
    votePendingRef: ref(false), voteReqRef: ref(0),
    setLikeState(s) { scope.likeState = s; },
    setVotePending: noop, onNotify: (s) => assert.fail(s),
    backendMessage: (e) => e.message,
    backend: { ytTvLikeVideo: (id) => (id === "A" ? first : second).promise },
  };
  const vote = callback("handleTvVote", scope);
  const old = vote("like");
  scope.watching = { id: "B" };
  scope.likeState = "none";
  scope.votePendingRef.current = false;
  scope.voteReqRef.current++;
  const current = vote("dislike");
  first.reject(new Error("stale error"));
  await old;
  assert.equal(scope.likeState, "dislike");
  assert.equal(scope.votePendingRef.current, true);
  second.resolve();
  await current;
  assert.equal(scope.votePendingRef.current, false);
});
