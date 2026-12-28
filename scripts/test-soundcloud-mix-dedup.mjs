import test from "node:test";
import assert from "node:assert/strict";
import {
  appendRadioTracks,
  advanceNext,
  rankMusicContinuation,
  radioBasis,
  buildPersonalMixQueue,
  canonicalSongKey,
  initQueue,
  isSameSong,
  normalizeTrackKey,
} from "../src/playbackQueue.ts";
import { buildDynamicMixes } from "../src/discoverCatalog.ts";

const mk = (id, title, artist, album = "SoundCloud", duration = 210) => ({
  id,
  title,
  artist,
  album,
  image: "",
  duration,
});

test("canonicalSongKey & isSameSong block SoundCloud cross-uploader and remix/speedup duplicates", () => {
  const original = mk("sc:1", "Cắt Đôi Nỗi Sầu", "Tăng Duy Tân");
  const variants = [
    mk("sc:2", "Cắt Đôi Nỗi Sầu", "Nhạc Trẻ 24h"),
    mk("sc:3", "Tăng Duy Tân - Cắt Đôi Nỗi Sầu (DJ Hoàng Remix 2026)", "DJ Hoàng"),
    mk("sc:4", "Cắt Đôi Nỗi Sầu (Speed Up)", "SpeedUp Zone"),
    mk("sc:5", "Cat Doi Noi Sau x Masew Remix", "Masew Fans"),
    mk("sc:6", "Cắt Đôi Nỗi Sầu [Slowed + Reverb]", "Lofi Viet"),
    mk("sc:7", "Cắt Đôi Nỗi Sầu - Lofi Chill Ver. 2", "Chill Lab"),
    mk("sc:8", "Cắt Đôi Nỗi Sầu - Vinahouse Full Bass", "Nonstop 2025"),
  ];

  assert.equal(normalizeTrackKey(original), "cat doi noi sau");
  for (const v of variants) {
    assert.equal(
      isSameSong(original, v),
      true,
      `Expected variant "${v.title}" (${v.artist}) to match "${original.title}"`,
    );
  }

  // Distinct songs must remain separate.
  assert.equal(
    isSameSong(mk("sc:10", "Bài hát 1", "Ca sĩ A"), mk("sc:11", "Bài hát 2", "Ca sĩ A")),
    false,
  );
  assert.equal(
    isSameSong(mk("sc:12", "Mưa", "Ca sĩ A"), mk("sc:13", "Mưa Đêm", "Ca sĩ A")),
    false,
  );
  assert.equal(
    isSameSong(mk("sc:14", "春", "Artist"), mk("sc:15", "夏", "Artist")),
    false,
  );
  assert.equal(canonicalSongKey("Waiting For You", "MONO"), "waiting for you");
});

test("appendRadioTracks drops SoundCloud duplicate titles across different uploaders and remix tags", () => {
  const seed = mk("sc:100", "Nơi Này Có Anh", "Sơn Tùng M-TP");
  let state = initQueue([seed], seed.id, {
    shuffle: false,
    repeatMode: "off",
    autoRadio: true,
    discoveryMode: false,
  });

  state = appendRadioTracks(state, [
    mk("sc:101", "Nơi Này Có Anh", "Random Reup"),
    mk("sc:102", "Sơn Tùng M-TP - Nơi Này Có Anh (Remix)", "DJ Mix"),
    mk("sc:103", "Noi Nay Co Anh Speed Up", "TikTok Trend"),
    mk("sc:104", "Nàng Thơ", "Hoàng Dũng"),
    mk("sc:105", "Nàng Thơ (Lofi Cover)", "Cover Girl"),
    mk("sc:106", "Chạy Ngay Đi", "Sơn Tùng M-TP"),
  ]);

  assert.deepEqual(
    state.playQueue.map((t) => t.id),
    ["sc:100", "sc:104", "sc:106"],
  );
});

const ballad = (id, title, artist = "Ca sĩ A") => ({ ...mk(id, title, artist), genre: "Pop Ballad" });
const seed = ballad("ytm:seed", "Mưa đêm");
const bolero = mk("sc:11", "Chiều bên sông", "Như Quỳnh");
const sameStyle = ballad("sc:12", "Cơn gió xa", "Ca sĩ B");
const remix = ballad("sc:13", "Cơn gió xa (Remix)", "DJ C");
const video = ballad("yt:clip1234567", "Bài quen", "Ca sĩ D");

test("Personal Mix only uses familiar music, ranks affinity, filters styles before dedup and rotates", () => {
  const skipped = ballad("sc:14", "Phố vắng");
  const favorite = ballad("sc:15", "Lời chưa nói");
  const input = {
    discover: [ballad("sc:16", "Khám phá")], shortcuts: [ballad("sc:17", "Phát nhanh")],
    newReleases: [ballad("sc:18", "Mới ra mắt")],
    history: [video, bolero, skipped, seed, remix, sameStyle],
    favorites: [favorite, video], affinityIds: [skipped.id, seed.id], skippedIds: [skipped.id],
  };
  const mix = buildPersonalMixQueue(input);
  assert.deepEqual(mix.map(t => t.id), [seed.id, sameStyle.id, favorite.id]);
  assert.equal(buildPersonalMixQueue({ ...input, rotation: 1 })[0].id, sameStyle.id);
  assert.deepEqual(buildPersonalMixQueue({ ...input, current: bolero }), [bolero]);
  assert.deepEqual(buildPersonalMixQueue({ discover: [seed], history: [video] }), []);
  assert.deepEqual(buildPersonalMixQueue({ favorites: [video, seed], limit: 1 }), [seed]);
});

test("Radio keeps the original style through a missing genre and rejects different versions or extreme tempo", () => {
  const root = { ...seed, bpm: 72 };
  const bridge = mk("sc:20", "Một ngày", root.artist);
  const input = [
    bolero, remix, video, { ...sameStyle, id: "sc:21", bpm: 144 },
    mk("sc:22", "Nhạc Vàng", root.artist), mk("sc:23", "Bô Lê Rô", "Mới"),
    mk("sc:24", "Bản lạ", "Không có thể loại"), sameStyle,
    mk("sc:25", "Lá thu", "Phan Mạnh Quỳnh"),
  ];
  assert.equal(radioBasis(root, bridge), root);
  assert.equal(radioBasis(root, sameStyle), sameStyle);
  assert.equal(radioBasis(root, bolero), root);
  const ranked = rankMusicContinuation(root, bridge, input, { related: true, limit: 8 });
  assert.deepEqual(ranked.map(t => t.id), [sameStyle.id, "sc:25"]);
  assert.deepEqual(rankMusicContinuation(root, root, [bridge], { related: true, limit: 1 }), [bridge]);
  assert.deepEqual(rankMusicContinuation(bolero, bolero, [seed, sameStyle], { related: true, limit: 8 }), []);
});

test("Manual Next and ended use the same ranked queue, explicit playlists keep their own order", () => {
  const options = { shuffle: false, repeatMode: "off", autoRadio: true, discoveryMode: false };
  const state = initQueue([seed], seed.id, options);
  const next = appendRadioTracks(state, rankMusicContinuation(seed, seed, [bolero, sameStyle], { related: true, limit: 8 }));
  const explicit = initQueue([seed, bolero], seed.id, options);
  for (const reason of ["manual", "ended"]) {
    assert.equal(advanceNext(next, reason).track.id, sameStyle.id);
    assert.equal(advanceNext(explicit, reason).track.id, bolero.id);
    assert.equal(advanceNext({ ...state, autoRadio: false }, reason).action, "stop");
  }
});

test("buildDynamicMixes includes SoundCloud/Audius familiar tracks and dedupes remixes", () => {
  const scFav = mk("sc:500", "Lạc Trôi", "Sơn Tùng M-TP", "SoundCloud");
  const scRemix = mk("sc:501", "Lạc Trôi (Triple D Remix)", "Triple D", "SoundCloud");
  const audHist = mk("audius:600", "Sunset Drive", "Wave", "Audius");
  const mixes = buildDynamicMixes({
    homeRec: null,
    chartTracks: [scFav, scRemix],
    libraryTracks: [scFav, scRemix, audHist],
    history: [audHist.id],
    favorites: [scFav.id],
    chartSource: "live",
    seed: 0,
  });
  const familiar = mixes.find((m) => m.id === "mix-familiar");
  assert.ok(familiar, "familiar mix must be generated from SoundCloud + Audius library");
  assert.deepEqual([...familiar.tracks.map((t) => t.id)], ["sc:500", "audius:600"]);

  const trending = mixes.find((m) => m.id === "mix-trending");
  assert.ok(trending);
  assert.deepEqual([...trending.tracks.map((t) => t.id)], ["sc:500"], "remix duplicate removed from trending mix");
});
