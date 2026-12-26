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

const lifecycle = loadTsModule("src/androidPlaybackLifecycle.ts");
const geo = loadTsModule("src/miniPlayerGeometry.ts");

test("Delayed-IPC writer fixture: coalesces x=0..x=100 into latest x=100 without dropping final frame", async () => {
  const sent = [];
  const resolvers = [];
  const writer = lifecycle.createInlineVideoSurfaceWriter((s) => {
    sent.push(s);
    return new Promise((r) => resolvers.push(r));
  });
  const owner = Symbol("mini");
  const base = {
    visible: true,
    id: "yt:AAAAAAAAAAA",
    y: 500,
    width: 214,
    height: 120,
    stageY: 500,
    stageWidth: 214,
    stageHeight: 120,
    viewportWidth: 411,
    viewportHeight: 914,
    cornerRadius: 13,
    zoomScale: 1,
    fillZoom: false,
  };

  // Frame 0 starts IPC at x=0 (pending).
  writer.update(owner, { ...base, x: 0, stageX: 0 });
  // Rapid drag frames arrive while x=0 is still pending.
  writer.update(owner, { ...base, x: 25, stageX: 25 });
  writer.update(owner, { ...base, x: 60, stageX: 60 });
  writer.update(owner, { ...base, x: 100, stageX: 100 });
  assert.deepEqual(sent.map((s) => s.x), [0], "only x=0 in flight while pending");

  // Ack x=0 -> writer MUST immediately coalesce and send latest x=100 (skipping stale 25/60).
  resolvers.shift()();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(sent.map((s) => s.x), [0, 100], "coalesces intermediate frames and delivers latest x=100");

  resolvers.shift()();
  await new Promise((r) => setImmediate(r));
  assert.equal(sent.length, 2);
});

test("Native miniMode sends single descriptor & surfaceKey detects miniMode/corner changes", async () => {
  const sent = [];
  const writer = lifecycle.createInlineVideoSurfaceWriter(async (s) => {
    sent.push(s);
  });
  const owner = Symbol("mini");
  writer.update(owner, {
    visible: true,
    miniMode: true,
    miniCorner: "br",
    safeTopDp: 24,
    safeBottomDp: 24,
    id: "yt:AAAAAAAAAAA",
    viewportWidth: 411,
    viewportHeight: 914,
  });
  await new Promise((r) => setImmediate(r));
  // Duplicate miniMode descriptor is deduped (0 redundant IPC).
  writer.update(owner, {
    visible: true,
    miniMode: true,
    miniCorner: "br",
    safeTopDp: 24,
    safeBottomDp: 24,
    id: "yt:AAAAAAAAAAA",
    viewportWidth: 411,
    viewportHeight: 914,
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(sent.length, 1);

  // Corner update triggers one descriptor update.
  writer.update(owner, {
    visible: true,
    miniMode: true,
    miniCorner: "tl",
    safeTopDp: 24,
    safeBottomDp: 24,
    id: "yt:AAAAAAAAAAA",
    viewportWidth: 411,
    viewportHeight: 914,
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(sent.length, 2);
  assert.equal(sent[1].miniCorner, "tl");

  // Leaving miniMode (back to inline watch) is detected immediately.
  writer.update(owner, {
    visible: true,
    miniMode: false,
    id: "yt:AAAAAAAAAAA",
    x: 0, y: 162, width: 411, height: 231,
    stageX: 0, stageY: 162, stageWidth: 411, stageHeight: 231,
    viewportWidth: 411, viewportHeight: 914,
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(sent.length, 3);
  assert.equal(sent[2].miniMode, false);
});

test("Mini-player geometry clamps bounds, picks all 4 corners, and preserves orientation rotation", () => {
  const portrait = { viewportWidth: 411, viewportHeight: 914, width: 214, height: 120, safeTop: 24, safeBottom: 24, isNarrow: true };
  // Clamping out-of-bounds drags
  const c1 = geo.clampMiniPosition(-500, -500, portrait);
  assert.equal(c1.x, 10);
  assert.equal(c1.y, 82);
  const c2 = geo.clampMiniPosition(9999, 9999, portrait);
  assert.equal(c2.x, 187);
  assert.equal(c2.y, 626);

  // All 4 corners
  assert.equal(geo.pickNearestMiniCorner(20, 90, portrait), "tl");
  assert.equal(geo.pickNearestMiniCorner(180, 90, portrait), "tr");
  assert.equal(geo.pickNearestMiniCorner(20, 620, portrait), "bl");
  assert.equal(geo.pickNearestMiniCorner(180, 620, portrait), "br");

  // Landscape rotation keeps corner inside bounds
  const landscape = { viewportWidth: 914, viewportHeight: 411, width: 214, height: 120, safeTop: 0, safeBottom: 0, isNarrow: true };
  const brLand = geo.miniCornerPosition("br", landscape);
  assert.ok(brLand.x >= 10 && brLand.x + 214 <= 904);
  assert.ok(brLand.y >= 58 && brLand.y + 120 <= 411);
});

test("Source invariants: Android mini uses native PopupWindow + Choreographer + position-only fast path", () => {
  const kt = fs.readFileSync(
    path.join(root, "src-tauri/gen/android/app/src/main/java/vn/dmusic/app/MainActivity.kt"),
    "utf8",
  );
  // Zero SurfaceView -> TextureView switch!
  const layoutXml = fs.readFileSync(
    path.join(root, "src-tauri/gen/android/app/src/main/res/layout/inline_video_surface.xml"),
    "utf8",
  );
  assert.match(layoutXml, /app:surface_type="surface_view"/);
  assert.doesNotMatch(layoutXml, /texture_view/);
  // PopupWindow + Choreographer vsync + cancel-safe re-drag + no per-frame outline/track rebuild
  assert.match(kt, /Choreographer\.getInstance\(\)\.postFrameCallback/);
  assert.match(kt, /miniSnapAnimator\?\.cancel\(\)/);
  assert.match(kt, /private fun enableVideoTrackIfNeeded/);
  assert.match(kt, /if \(radiusChanged \|\| \(sizeChanged && nextRadius > 0\.5f\)\)/);
  assert.match(kt, /MotionEvent\.ACTION_CANCEL/);

  const view = fs.readFileSync(path.join(root, "src/components/YouTubeView.tsx"), "utf8");
  assert.match(view, /is-native-mini/);
  assert.match(view, /dmusic-mini-corner/);
  assert.match(view, /dmusic-mini-action/);
  assert.match(view, /miniMode: true/);
});
