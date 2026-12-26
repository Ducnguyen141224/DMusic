// node --test scripts/test-desktop-crossfade-ownership.mjs
// Exercise the real TSX media handlers. No requests, account or audio device needed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const source = ts.createSourceFile("src/App.tsx", readFileSync("src/App.tsx", "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const names = new Set(["startSoftCrossfade", "cancelCrossfade", "updatePlaybackTime", "flushPlayEvent", "handleTrackEnded", "swapToPreloadedDeck", "skip", "playCurrent", "activateYouTube", "pauseAudio"]);
const handlers = [];
function visit(node) {
  if (ts.isFunctionDeclaration(node) && names.has(node.name?.text)) handlers.push(node.getText(source));
  if (ts.isVariableDeclaration(node) && names.has(node.name?.text)) handlers.push(`var ${node.name.text} = ${node.initializer.getText(source)};`);
  ts.forEachChild(node, visit);
}
visit(source);
assert.equal(handlers.length, names.size);
const code = ts.transpile(handlers.join("\n"), {target: ts.ScriptTarget.ES2022});

function fixture() {
  let resolve, reject;
  const started = new Promise((ok, no) => { resolve = ok; reject = no; });
  const ref = (current) => ({ current });
  const noop = () => {};
  const a = {id:"a", duration:120, url:"a.wav"};
  const b = {id:"b", duration:150};
  const log = {events:[], queue:[], timers:[], chosen:[], played:0};
  const A = {currentTime:117.5, duration:120, paused:false, pause() { this.paused = true; }};
  const B = {src:"b.wav", currentTime:0, duration:150, readyState:3, paused:true, pause() { this.paused = true; }, play() { log.played++; this.paused = false; return started; }};
  const gain = () => ({value:1, ramps:[], cancelScheduledValues(){}, setValueAtTime(v){ this.value=v; }, linearRampToValueAtTime(v){this.ramps.push(v);}});
  const gains = {A:gain(), B:gain()};
  const pre = {trackId:b.id, url:B.src, deck:"B", ready:true};
  const s = {
    desktopPlayIntent:ref(0), playbackSourceRef:ref("music"), nativeStarting:ref(false),
    audio:ref(A), standbyAudio:ref(B), setPlaybackSource:noop, setFullPlayer:noop, useCallback:fn=>fn,
    current:a, ytActive:false, duration:120, queueStateRef:ref({next:b,playQueue:[a,b]}), activeDeckRef:ref("A"),
    preloadedNextRef:ref(pre), preloadingForIdRef:ref(null), failedPreloadRef:ref(new Map()), crossfadingRef:ref(false), crossfadeEpoch:ref(0),
    crossfadeCleanupRef:ref(null), recordedTrack:ref(a.id), recorded30sTrack:ref(a.id),
    heard:ref({last:117, total:116}), pendingPlayback:ref(1), crossfadeEnabled:true, CROSSFADE_DURATION_SEC:3,
    android:false, native:true, volume:0.7, ensureWebAudio:noop, audioCtxRef:ref({currentTime:5,state:"running",resume:async()=>{}}),
    deckNodesRef:ref({A:{gain:{gain:gains.A}},B:{gain:{gain:gains.B}}}), hlsDecksRef:ref({}),
    getDeckEl:d=>d==="A"?A:B, getActiveAudio:()=>s.getDeckEl(s.activeDeckRef.current),
    getStandbyDeck:()=>s.activeDeckRef.current==="A"?"B":"A",
    peekNextTrack:q=>q.next, advanceNext:q=>({action:"play",track:q.next,state:{...q, selected:q.next.id}}),
    prepareStandbyDeck:noop, resolvedTrack:()=>false,
    backend:{recordPlayEvent:async e=>{ log.events.push(e); }},
    setCurrent:t=>{s.current=t}, setDuration:d=>{s.duration=d}, setPlaying:noop, showNotice:noop,
    playbackTimeStore:{setPosition:noop,setTime:noop}, choose:(t,list,options)=>log.chosen.push({t,options}),
    commitQueueState:q=>{log.queue.push(q);s.queueStateRef.current=q},
    setTimeout:fn=>{log.timers.push(fn);return log.timers.length}, clearTimeout:noop,
  };
  runInNewContext(code,s);
  return {s, A, B, b, pre, log, gains, resolve, reject};
}

test("a rejected standby leaves A audible, counters and cursor intact; no repeated automatic play attempts", async () => {
  const h=fixture();
  h.s.updatePlaybackTime("A");
  assert.equal(h.log.played,1);
  assert.equal(h.log.queue.length,0);
  h.reject(new Error("cannot play B"));
  await new Promise(setImmediate);
  assert.equal(h.s.current.id,"a");
  assert.equal(h.A.paused,false);
  assert.equal(h.s.heard.current.total,116.5);
  assert.equal(h.gains.A.value,1);
  assert.deepEqual(h.gains.A.ramps,[]);
  assert.equal(h.log.events.length,0);
  assert.equal(h.log.timers.length,0);
  h.s.updatePlaybackTime("A");
  assert.equal(h.log.played,1);
  h.s.handleTrackEnded("A");
  assert.equal(h.log.chosen[0].t.id,"b","natural end falls back to normal selection");
  assert.equal(h.log.chosen[0].options.previousAlreadyRecorded,true);
  assert.equal(h.log.events.length,1);
});

test("success records A's actual counter exactly once and only commits/starts fading after B plays", async () => {
  const h=fixture();
  h.s.updatePlaybackTime("A");
  assert.equal(h.s.activeDeckRef.current,"A");
  assert.equal(h.log.events.length,0);
  assert.deepEqual(h.gains.A.ramps,[]);
  h.resolve(); await new Promise(setImmediate);
  assert.equal(h.s.current.id,"b");
  assert.equal(h.s.activeDeckRef.current,"B");
  assert.deepEqual(h.log.events.map(e=>[e.id,e.listenedSec,e.completed]),[["a",117,true]]);
  assert.equal(h.log.queue[0].selected,"b");
  assert.equal(h.s.heard.current.total,0);
  assert.deepEqual(h.gains.A.ramps,[0]); assert.deepEqual(h.gains.B.ramps,[1]);
  assert.equal(h.A.paused,false); assert.equal(h.B.paused,false);
  h.log.timers[0]();
  assert.equal(h.A.paused,true); assert.equal(h.B.paused,false);
});

test("late success after cancellation never advances or pauses a deck reused by a manual choice", async () => {
  const h=fixture();
  h.s.updatePlaybackTime("A");
  h.s.cancelCrossfade();
  h.s.current={id:"c"}; h.s.activeDeckRef.current="B"; h.B.paused=false;
  h.resolve(); await new Promise(setImmediate);
  assert.equal(h.s.current.id,"c"); assert.equal(h.B.paused,false);
  assert.equal(h.log.queue.length,0); assert.equal(h.log.events.length,0);
});

test("reordered queue while B.play awaits aborts B and keeps A playing", async () => {
  const h=fixture();
  h.s.updatePlaybackTime("A");
  h.s.queueStateRef.current={next:{id:"c"}};
  h.resolve(); await new Promise(setImmediate);
  assert.equal(h.log.queue.length,0); assert.equal(h.s.current.id,"a");
  assert.equal(h.B.paused,true); assert.equal(h.A.paused,false);
  assert.equal(h.gains.A.value,1);
});

test("cancelled cleanup from completed handoff cannot pause a subsequently reused deck", async () => {
  const h=fixture(); h.s.updatePlaybackTime("A"); h.resolve(); await new Promise(setImmediate);
  h.s.cancelCrossfade();
  h.A.paused=false; h.A.currentTime=15; // a newly selected track
  h.log.timers[0]();
  assert.equal(h.A.paused,false); assert.equal(h.A.currentTime,15);
});

test("missing Web Audio graph leaves ordinary playback alone", () => {
  const h=fixture(); h.s.audioCtxRef.current=null; h.s.updatePlaybackTime("A");
  assert.equal(h.log.played,0); assert.equal(h.log.queue.length,0); assert.equal(h.A.paused,false);
});

for (const action of ["manual", "ended"]) {
  for (const preload of [true, false]) {
    test(`${action} Next with${preload ? "" : "out"} preload records A exactly once`, () => {
      const h=fixture(); h.s.heard.current={last:8,total:8};
      if (!preload) h.s.preloadedNextRef.current=null;
      if (action === "manual") h.s.skip(1); else h.s.handleTrackEnded("A");
      assert.deepEqual(h.log.events.map(e=>[e.id,e.listenedSec,e.completed,e.earlySkip]),
        [["a",8,action === "ended",action === "manual"]]);
      if (preload) {
        assert.equal(h.s.current.id,"b");
        assert.equal(h.s.heard.current.total,0);
      } else {
        assert.equal(h.log.chosen[0].t.id,"b");
        assert.equal(h.log.chosen[0].options.previousAlreadyRecorded,true);
      }
      h.resolve();
    });
  }
}

for (const action of ["keep ownership", "pause", "youtube", "new selection"]) {
  test(`a suspended AudioContext cannot play the wrong desktop deck: ${action}`, async () => {
    const h=fixture(); let resume; let plays=0;
    h.s.audioCtxRef.current={state:"suspended",currentTime:0,resume:()=>new Promise(ok=>{resume=ok;})};
    h.A.play=async()=>{plays++};
    const playing=h.s.playCurrent();
    assert.equal(typeof resume,"function");
    if (action === "pause") h.s.pauseAudio();
    if (action === "youtube") h.s.activateYouTube();
    if (action === "new selection") { h.s.pendingPlayback.current++; h.s.activeDeckRef.current="B"; }
    resume();
    await playing;
    assert.equal(plays,action === "keep ownership" ? 1 : 0);
  });
}

test("late rejection from a superseded desktop play must not change the new owner's status or notice", async () => {
  const h=fixture(); let rejectPlay; const states=[], notices=[];
  h.A.play=()=>new Promise((ok,no)=>{rejectPlay=no;});
  h.s.setPlaying=flag=>states.push(flag); h.s.showNotice=note=>notices.push(note);
  const old=h.s.playCurrent(); h.s.pauseAudio();
  rejectPlay(new Error("the old track was interrupted"));
  await old;
  assert.deepEqual(states,[]); assert.deepEqual(notices,[]);
});
