import type { CatalogEntry, CatalogSource, HomeRecommendations } from "./backend";
import type { Track } from "./data";
import { dedupeSongTracks, diversifyArtists, isPersonalMixTrack } from "./playbackQueue.ts";

export type DiscoverKind = "albums" | "playlists";
export type DiscoverFilter = "all" | DiscoverKind;
export const DISCOVER_SHELF_LIMIT = 8;
export const DISCOVER_ARTIST_LIMIT = 4;
export const DISCOVER_FALLBACK_QUERY = "nhạc Việt";
const PLAYLIST_NAME_MAX_CHARS = 80;
const ARTIST_SPLIT_RE = /\s*(?:,|&|;|×|\b(?:feat|ft|with)\.?(?=\s))\s*/iu;

export type DiscoverMix = {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  image: string;
  tracks: Track[];
  source: CatalogSource;
};

function artistKey(name: string): string {
  return name.normalize("NFC").toLocaleLowerCase("vi").replace(/[.\s]+$/u, "").trim();
}

export function splitArtists(raw: string): string[] {
  return raw
    .split(ARTIST_SPLIT_RE)
    .map((part) => part.trim())
    .filter(Boolean);
}

function isIgnoredArtistKey(key: string): boolean {
  return !key || key === "youtube" || key === "youtube music" || key === "không rõ";
}

export function pickDiscoverArtists(
  history: readonly string[],
  library: readonly { id: string; artist: string }[],
  favorites: readonly string[] = [],
  limit = DISCOVER_ARTIST_LIMIT,
): string[] {
  const byId = new Map(library.map((track) => [track.id, track.artist]));
  const scores = new Map<string, { name: string; count: number }>();

  const recordIds = (ids: readonly string[], weight: number) => {
    for (const id of new Set(ids)) {
      if (!id.startsWith("ytm:")) continue;
      const rawArtist = byId.get(id);
      if (!rawArtist) continue;
      const name = splitArtists(rawArtist)[0];
      if (!name || name.length > 80) continue;
      const key = artistKey(name);
      if (isIgnoredArtistKey(key)) continue;
      const existing = scores.get(key);
      if (existing) existing.count += weight;
      else scores.set(key, { name, count: weight });
    }
  };

  recordIds(history.slice(0, 48), 2);
  recordIds(favorites.slice(0, 32), 1);

  return [...scores.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, Math.max(0, limit))
    .map((entry) => entry.name);
}

export function pickDiscoverArtist(
  history: readonly string[],
  library: readonly { id: string; artist: string }[],
  favorites: readonly string[] = [],
): string | undefined {
  return pickDiscoverArtists(history, library, favorites, 1)[0];
}

export function matchesDiscoverArtist(subtitle: string, artists: readonly string[]): boolean {
  if (!artists.length) return true;
  const targets = new Set(artists.map(artistKey).filter(Boolean));
  if (!targets.size) return true;
  return splitArtists(subtitle).some((name) => targets.has(artistKey(name)));
}

export function discoverEntries(
  entries: readonly CatalogEntry[],
  artist?: string | readonly string[],
  limit = DISCOVER_SHELF_LIMIT,
): CatalogEntry[] {
  const result: CatalogEntry[] = [];
  const seen = new Set<string>();
  const artists = !artist ? [] : typeof artist === "string" ? [artist] : artist;
  for (const item of entries) {
    if (!item.id.trim() || !item.title.trim() || seen.has(item.id)) continue;
    if (artists.length && !matchesDiscoverArtist(item.subtitle, artists)) continue;
    seen.add(item.id);
    result.push(item);
    if (result.length === limit) break;
  }
  return result;
}

export function seededShuffle<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  if (out.length <= 1 || seed === 0) return out;
  let state = (seed >>> 0) || 1;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function interleaveAlbums(
  groups: readonly { artist: string; entries: readonly CatalogEntry[] }[],
  fallback: readonly CatalogEntry[] = [],
  limit = DISCOVER_SHELF_LIMIT,
  seed = 0,
): { entries: CatalogEntry[]; artists: string[] } {
  const nonEmpty = groups.filter((group) => group.entries.length > 0);
  const rotated = nonEmpty.length > 1 && seed > 0
    ? nonEmpty.map((_, idx) => nonEmpty[(idx + seed) % nonEmpty.length])
    : nonEmpty;
  const queues = rotated.map((group) =>
    seed > 0 ? seededShuffle(group.entries, seed + group.artist.length) : [...group.entries],
  );
  const result: CatalogEntry[] = [];
  const seen = new Set<string>();
  const usedArtists: string[] = [];
  const maxLen = Math.max(0, ...queues.map((q) => q.length));

  for (let round = 0; round < maxLen && result.length < limit; round++) {
    for (let g = 0; g < queues.length && result.length < limit; g++) {
      const candidate = queues[g][round];
      if (!candidate || !candidate.id.trim() || !candidate.title.trim() || seen.has(candidate.id)) {
        continue;
      }
      seen.add(candidate.id);
      result.push(candidate);
      const artistName = rotated[g].artist;
      if (!usedArtists.includes(artistName)) usedArtists.push(artistName);
    }
  }

  const orderedFallback = seed > 0 ? seededShuffle(fallback, seed + 17) : fallback;
  for (const candidate of orderedFallback) {
    if (result.length >= limit) break;
    if (!candidate.id.trim() || !candidate.title.trim() || seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    result.push(candidate);
  }

  return { entries: result, artists: usedArtists };
}

export function sanitizePlaylistName(raw: string): string {
  const cleaned = [...raw]
    .filter((ch) => {
      const code = ch.codePointAt(0) ?? 0;
      return code >= 0x20 && code !== 0x7f;
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "Playlist Khám phá";
  const chars = Array.from(cleaned);
  return chars.length > PLAYLIST_NAME_MAX_CHARS
    ? chars.slice(0, PLAYLIST_NAME_MAX_CHARS).join("").trim()
    : cleaned;
}

function uniqueTracks(lists: readonly (readonly Track[])[], limit = 25): Track[] {
  const flat: Track[] = [];
  for (const list of lists) {
    for (const track of list) {
      if (track?.id && isPersonalMixTrack(track)) flat.push(track);
    }
  }
  return diversifyArtists(dedupeSongTracks(flat), limit);
}

function coverFromTracks(tracks: readonly Track[]): string {
  return tracks.find((track) => track.image)?.image ?? "";
}

export function buildDynamicMixes({
  homeRec,
  chartTracks,
  libraryTracks,
  history,
  favorites,
  chartSource = "live",
  seed = 0,
}: {
  homeRec?: HomeRecommendations | null;
  chartTracks: readonly Track[];
  libraryTracks: readonly Track[];
  history: readonly string[];
  favorites: readonly string[];
  chartSource?: CatalogSource;
  seed?: number;
}): DiscoverMix[] {
  const recSource: CatalogSource = homeRec?.source ?? chartSource;
  const historySet = new Set(history);
  const byId = new Map(libraryTracks.map((track) => [track.id, track]));
  const isRemoteMusic = (t: Track | undefined): t is Track =>
    Boolean(
      t &&
        (t.id.startsWith("ytm:") ||
          t.id.startsWith("sc:") ||
          t.id.startsWith("audius:")),
    );
  const familiarLibrary = uniqueTracks([
    favorites.map((id) => byId.get(id)).filter(isRemoteMusic),
    history.map((id) => byId.get(id)).filter(isRemoteMusic),
  ], 30);

  const mixes: DiscoverMix[] = [];

  const timePool = uniqueTracks([
    seededShuffle(homeRec?.discover ?? [], seed + 11),
    seededShuffle(homeRec?.shortcuts ?? [], seed + 23),
    seededShuffle(homeRec?.newReleases ?? [], seed + 37),
  ], 24);
  if (timePool.length) {
    mixes.push({
      id: "mix-time",
      title: homeRec?.greeting ? `Mix · ${homeRec.greeting}` : "Mix theo giờ",
      subtitle: homeRec?.subtitle || "Hợp gu nghe hiện tại",
      description: "Trộn động từ gu nghe gần đây, bài yêu thích và gợi ý mới — không tự lưu vào thư viện.",
      image: coverFromTracks(timePool),
      tracks: timePool,
      source: recSource,
    });
  }

  const discoveryCandidates = uniqueTracks([
    homeRec?.discover ?? [],
    homeRec?.newReleases ?? [],
    chartTracks,
  ], 40);
  const unheard = discoveryCandidates.filter((track) => !historySet.has(track.id));
  const freshPool = seededShuffle(unheard.length >= 4 ? unheard : discoveryCandidates, seed + 53).slice(0, 24);
  if (freshPool.length) {
    mixes.push({
      id: "mix-fresh",
      title: "Khám phá mới",
      subtitle: "Giai điệu chưa nghe gần đây",
      description: "Ưu tiên bài mới và gợi ý chưa có trong lịch sử gần đây — xáo lại mỗi lần làm mới.",
      image: coverFromTracks(freshPool),
      tracks: freshPool,
      source: homeRec ? recSource : chartSource,
    });
  }

  const familiarPool = uniqueTracks([
    seededShuffle(homeRec?.shortcuts ?? [], seed + 71),
    seededShuffle(familiarLibrary, seed + 89),
  ], 24);
  if (familiarPool.length) {
    mixes.push({
      id: "mix-familiar",
      title: "Nghe lại quen thuộc",
      subtitle: "Từ yêu thích & lịch sử",
      description: "Tổng hợp động những bài bạn hay nghe lại để bật nhanh mà không cần tạo playlist tĩnh.",
      image: coverFromTracks(familiarPool),
      tracks: familiarPool,
      source: homeRec ? recSource : "cache",
    });
  }

  const trendingPool = seededShuffle(uniqueTracks([chartTracks], 25), seed + 101);
  if (trendingPool.length) {
    mixes.push({
      id: "mix-trending",
      title: "Thịnh hành xáo trộn",
      subtitle: "Bảng xếp hạng Việt Nam",
      description: "Xáo trộn trực tiếp từ cache thịnh hành Việt Nam, chỉ lưu thành playlist khi bạn bấm Lưu.",
      image: coverFromTracks(trendingPool),
      tracks: trendingPool,
      source: chartSource,
    });
  }

  return mixes;
}
