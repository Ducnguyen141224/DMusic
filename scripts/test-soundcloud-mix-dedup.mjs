import test from "node:test";
import assert from "node:assert/strict";
import {
  appendRadioTracks,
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

test("buildPersonalMixQueue interleaves discover/shortcuts, dedupes remixes, diversifies artists, and rotates", () => {
  const discover = [
    mk("ytm:d1", "Bài Mới A", "Ca sĩ A", "YTM"),
    mk("ytm:d2", "Bài Mới A (Remix)", "DJ X", "YTM"),
    mk("ytm:d3", "Bài Mới B", "Ca sĩ A", "YTM"),
    mk("sc:d4", "Bài Mới C", "Ca sĩ B", "SoundCloud"),
    mk("ytm:d5", "Bài Mới D", "Ca sĩ C", "YTM"),
  ];
  const shortcuts = [
    mk("sc:s1", "Quen Thuộc 1", "Ca sĩ A", "SoundCloud"),
    mk("ytm:s2", "Quen Thuộc 2", "Ca sĩ D", "YTM"),
  ];
  const favorites = [mk("sc:f1", "Yêu Thích SC", "Ca sĩ E", "SoundCloud")];

  const mix0 = buildPersonalMixQueue({ discover, shortcuts, favorites, rotation: 0, limit: 12 });
  assert.equal(mix0.length, 7, "remix duplicate d2 must be removed (4 discover + 2 shortcuts + 1 favorite)");
  assert.equal(mix0.some((t) => t.id === "ytm:d2"), false);
  // No consecutive tracks by the same artist while other artists are available.
  for (let i = 1; i < mix0.length; i++) {
    assert.notEqual(mix0[i].artist, mix0[i - 1].artist);
  }

  const mix1 = buildPersonalMixQueue({ discover, shortcuts, favorites, rotation: 1, limit: 12 });
  assert.equal(mix1.length, mix0.length);
  assert.equal(mix1[0].id, mix0[1].id, "rotation shifts starting track");

  // Fallback when homeRec is empty still builds mix from favorites/history.
  const fallback = buildPersonalMixQueue({ discover: [], shortcuts: [], favorites, history: [mk("audius:h1", "Audius Chill", "Indie", "Audius")] });
  assert.deepEqual(fallback.map((t) => t.id), ["sc:f1", "audius:h1"]);
});

test("Personal Mix excludes YouTube videos in every candidate list before deduplication", () => {
  const video = mk("yt:clip1234567", "Bài Quen", "Ca sĩ A", "YouTube");
  const audio = mk("ytm:song1234567", "Bài Quen", "Ca sĩ A", "YouTube Music");
  const sc = mk("sc:100000001", "Bài Trên SoundCloud", "Ca sĩ B", "SoundCloud");
  const mix = buildPersonalMixQueue({
    discover: [video, sc],
    shortcuts: [video],
    newReleases: [video],
    favorites: [video, audio],
    history: [video],
  });
  assert.deepEqual(mix.map((t) => t.id), [sc.id, audio.id]);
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
