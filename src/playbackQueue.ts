import type { Track } from "./data";

export type RepeatMode = "off" | "all" | "one";

export interface DiscoveryMeta {
  suggested: true;
  anchorId: string;
}

export type QueueEntry = Track & {
  discovery?: DiscoveryMeta;
};

export interface PlaybackQueueState {
  baseQueue: QueueEntry[];
  playQueue: QueueEntry[];
  currentIndex: number;
  shuffle: boolean;
  repeatMode: RepeatMode;
  autoRadio: boolean;
  discoveryMode: boolean;
  historyIds: string[];
  dismissedDiscoveryIds: string[];
}

export type AdvanceReason = "manual" | "ended";

export type AdvanceResult =
  | { action: "play"; track: QueueEntry; state: PlaybackQueueState }
  | { action: "repeat_current"; track: QueueEntry; state: PlaybackQueueState }
  | { action: "request_radio"; seed: QueueEntry; state: PlaybackQueueState }
  | { action: "stop"; state: PlaybackQueueState };

const MAX_HISTORY = 100;

const NOISE_PHRASES = [
  "speed up",
  "sped up",
  "lo fi",
  "bass boosted",
  "bass boost",
  "slowed reverb",
  "slowed and reverb",
  "nhac tre",
  "nhac viet",
  "tiktok trend",
  "tiktok hot",
  "full bass",
  "ban goc",
  "ban full",
  "live session",
] as const;

// Never include "mono" (artist MONO) or single digits "1"/"2" ("Bài hát 1" vs "Bài hát 2").
const NOISE_WORDS = new Set([
  "official",
  "music",
  "video",
  "mv",
  "lyrics",
  "lyric",
  "audio",
  "visualizer",
  "remix",
  "remixed",
  "rmx",
  "cover",
  "live",
  "acoustic",
  "ver",
  "version",
  "feat",
  "ft",
  "featuring",
  "hd",
  "4k",
  "hq",
  "karaoke",
  "instrumental",
  "inst",
  "beat",
  "lofi",
  "chill",
  "slowed",
  "reverb",
  "speedup",
  "nightcore",
  "vinahouse",
  "vietmix",
  "nonstop",
  "mashup",
  "mixset",
  "mix",
  "8d",
  "boosted",
  "full",
  "edit",
  "flip",
  "bootleg",
  "vip",
  "cut",
  "short",
  "extended",
  "radio",
  "prod",
  "dj",
  "ost",
  "bgm",
  "tiktok",
  "trend",
  "trending",
  "deep",
  "house",
  "edm",
  "piano",
  "guitar",
  "unplugged",
  "original",
  "remastered",
  "deluxe",
  "stereo",
  "download",
]);

const SEGMENT_DERIVATIVE_KEYWORDS = [
  "remix",
  "rmx",
  "cover",
  "lofi",
  "lo fi",
  "speed",
  "sped",
  "slowed",
  "reverb",
  "vinahouse",
  "vietmix",
  "nightcore",
  "acoustic",
  "live",
  "mashup",
  "edit",
  "ver",
  "version",
  "dj",
  "prod",
  "mix",
  "beat",
  "karaoke",
  "instrumental",
  "bootleg",
  "flip",
  "8d",
  "nonstop",
] as const;

const VN_ARTIST_HINTS = [
  "son tung",
  "m tp",
  "mono",
  "hieuthuhai",
  "tlinh",
  "wren evans",
  "soobin",
  "binz",
  "karik",
  "amee",
  "erik",
  "masew",
  "k icm",
  "b ray",
  "justatee",
  "rhymastic",
  "low g",
  "obito",
  "mck",
  "grey d",
  "chillies",
  "mr siro",
  "quan a p",
  "hoang dung",
  "duc phuc",
  "hoa minzy",
  "bich phuong",
  "my tam",
  "tang duy tan",
  "phuong ly",
  "truc nhan",
  "phan manh quynh",
  "bui anh tuan",
  "noo phuoc thinh",
  "khac viet",
  "le bao binh",
  "dat g",
  "hoang thuy linh",
  "thuy chi",
  "huong tram",
  "bao anh",
  "toc tien",
  "trung quan",
  "van mai huong",
  "anh tu",
  "jack j97",
];

function foldDiacritics(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/đ/g, "d");
}

function stripBracketGroups(raw: string): string {
  let out = "";
  let depth = 0;
  for (const ch of raw) {
    if (depth === 0 && (ch === "|" || ch === "•" || ch === "·" || ch === "~" || ch === "—" || ch === "–")) {
      break;
    }
    if (ch === "(" || ch === "[" || ch === "{" || ch === "【" || ch === "「" || ch === "『") {
      depth++;
      continue;
    }
    if (ch === ")" || ch === "]" || ch === "}" || ch === "】" || ch === "」" || ch === "』") {
      depth = Math.max(0, depth - 1);
      if (depth === 0) out += " ";
      continue;
    }
    if (depth === 0) out += ch;
  }
  return out;
}

function isYearOrVerNoise(tok: string): boolean {
  if (/^\d{4}$/.test(tok)) {
    const year = Number(tok);
    return year >= 2015 && year <= 2029;
  }
  return /^(?:ver|v)\d{1,2}$/.test(tok);
}

function normalizeSegmentTokens(segment: string): string[] {
  const folded = foldDiacritics(segment)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!folded) return [];
  let padded = ` ${folded} `;
  for (const phrase of NOISE_PHRASES) {
    const needle = ` ${phrase} `;
    while (padded.includes(needle)) {
      padded = padded.replace(needle, " ");
    }
  }
  let kept = padded
    .trim()
    .split(/\s+/)
    .filter((tok) => tok && !NOISE_WORDS.has(tok));
  if (kept.length > 1) {
    const withoutYears = kept.filter((tok) => !isYearOrVerNoise(tok));
    if (withoutYears.length) kept = withoutYears;
  }
  return kept;
}

function hasSegmentKeyword(segment: string, keywords: readonly string[]): boolean {
  const normalized = ` ${foldDiacritics(segment).replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\s+/g, " ").trim()} `;
  return keywords.some((kw) => normalized.includes(` ${kw} `));
}

function segmentMatchesArtist(segment: string, artistFolded: string): boolean {
  if (!artistFolded) return false;
  const segNorm = foldDiacritics(segment)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!segNorm) return false;
  const parts = artistFolded
    .split(/[,&×]/)
    .map((p) => p.replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\s+/g, " ").trim())
    .filter((p) => p.length >= 2);
  return parts.some(
    (a) => a === segNorm || (a.length >= 4 && (segNorm.includes(a) || a.includes(segNorm))),
  );
}

function isKnownVnArtistSegment(segment: string): boolean {
  const norm = foldDiacritics(segment)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!norm) return false;
  if (norm.startsWith("dj ")) return true;
  return VN_ARTIST_HINTS.some((tok) => norm === tok || (tok.length >= 5 && norm.includes(tok)));
}

function stripInlineCollabRemix(rawSegment: string): string {
  const folded = foldDiacritics(rawSegment);
  for (const sep of [" x ", " ft ", " ft. ", " feat ", " feat. ", " prod ", " prod. "]) {
    const pos = folded.indexOf(sep);
    if (pos >= 0) {
      const tail = folded.slice(pos + sep.length);
      if (
        hasSegmentKeyword(tail, SEGMENT_DERIVATIVE_KEYWORDS) ||
        sep.includes("feat") ||
        sep.includes("ft") ||
        sep.includes("prod")
      ) {
        const head = rawSegment.slice(0, pos).trim();
        if (head) return head;
      }
    }
  }
  return rawSegment;
}

export function canonicalSongKey(title: string, artist = ""): string {
  const noBrackets = stripBracketGroups(title);
  const firstPart = noBrackets.split("//")[0]?.trim() ?? noBrackets.trim();
  const artistFolded = foldDiacritics(artist);

  let chosen = firstPart;
  const dashIdx = firstPart.indexOf(" - ");
  if (dashIdx >= 0) {
    const left = firstPart.slice(0, dashIdx).trim();
    const right = firstPart.slice(dashIdx + 3).trim();
    const leftTokens = normalizeSegmentTokens(left);
    const rightTokens = normalizeSegmentTokens(right);
    const rightIsDerivative = hasSegmentKeyword(right, SEGMENT_DERIVATIVE_KEYWORDS);
    const leftIsArtist =
      segmentMatchesArtist(left, artistFolded) ||
      (!rightIsDerivative && !isKnownVnArtistSegment(right) && isKnownVnArtistSegment(left));
    const rightIsArtist = segmentMatchesArtist(right, artistFolded);
    if (!rightTokens.length || rightIsDerivative || rightIsArtist) {
      chosen = left;
    } else if (leftIsArtist || !leftTokens.length) {
      chosen = right;
    } else {
      chosen = left;
    }
  }

  const stripped = stripInlineCollabRemix(chosen);
  const tokens = normalizeSegmentTokens(stripped);
  if (tokens.length) return tokens.join(" ");
  const fallback = normalizeSegmentTokens(firstPart);
  if (fallback.length) return fallback.join(" ");
  return foldDiacritics(title).replace(/[^\p{L}\p{N}]+/gu, "");
}

export function isSameSongKey(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const ta = a.split(" ").filter(Boolean);
  const tb = b.split(" ").filter(Boolean);
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  const diff = long.length - short.length;
  if (short.length < 2 || diff <= 0 || diff > 3) return false;
  const shortChars = short.reduce((sum, t) => sum + t.length, 0);
  if (shortChars < 7) return false;
  const starts = short.every((tok, idx) => long[idx] === tok);
  if (starts) return true;
  const offset = long.length - short.length;
  return short.every((tok, idx) => long[offset + idx] === tok);
}

export function isSameSong(
  a: Pick<Track, "title" | "artist">,
  b: Pick<Track, "title" | "artist">,
): boolean {
  return isSameSongKey(
    canonicalSongKey(a.title, a.artist),
    canonicalSongKey(b.title, b.artist),
  );
}

export function normalizeTrackKey(track: Pick<Track, "title" | "artist">): string {
  return canonicalSongKey(track.title, track.artist);
}

function primaryArtistKey(artist: string): string {
  return foldDiacritics(artist.split(/[,&×]/)[0] ?? artist)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function dedupeSongTracks<T extends Track>(tracks: readonly T[]): T[] {
  const seenIds = new Set<string>();
  const seenKeys: string[] = [];
  const out: T[] = [];
  for (const t of tracks) {
    if (!t || !t.id || seenIds.has(t.id)) continue;
    const key = canonicalSongKey(t.title, t.artist);
    if (key && seenKeys.some((k) => isSameSongKey(k, key))) continue;
    seenIds.add(t.id);
    if (key) seenKeys.push(key);
    out.push(t);
  }
  return out;
}

export function diversifyArtists<T extends Track>(tracks: readonly T[], maxItems: number): T[] {
  const remaining = [...tracks];
  const out: T[] = [];
  const counts = new Map<string, number>();
  let lastArtist = "";
  while (out.length < maxItems && remaining.length > 0) {
    let pickIdx = remaining.findIndex((t) => {
      const a = primaryArtistKey(t.artist);
      return (counts.get(a) ?? 0) < 2 && (!a || a !== lastArtist);
    });
    if (pickIdx < 0) {
      pickIdx = remaining.findIndex((t) => {
        const a = primaryArtistKey(t.artist);
        return (counts.get(a) ?? 0) < 2;
      });
    }
    if (pickIdx < 0) pickIdx = 0;
    const [item] = remaining.splice(pickIdx, 1);
    const a = primaryArtistKey(item.artist);
    if (a) {
      counts.set(a, (counts.get(a) ?? 0) + 1);
      lastArtist = a;
    }
    out.push(item);
  }
  return out;
}

export function isPersonalMixTrack(track: Track): boolean {
  return /^(?:ytm:|sc:|audius:|aud:|local:|local-|demo-)/u.test(track.id);
}

function styleText(value = "") {
  return foldDiacritics(value).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

// Provider metadata is often missing on YouTube Music. Explicit version tags
// take precedence over artist hints, especially for covers and dance edits.
const styleTags: [string, RegExp][] = [
  ["dance", /\b(remix|rmx|vinahouse|vietmix|nonstop|edm|techno|house|trance|dubstep|nightcore|sped up|speed up|hardstyle|dance)\b/],
  ["bolero", /\b(bo le ro|bolero|nhac vang|nhac linh|tru tinh que huong|nhac sen|rumba|nhac tru tinh|tru tinh bolero|nhac que huong)\b/],
  ["rap", /\b(rap|hip hop|hiphop|drill|trap)\b/],
  ["rock", /\b(rock|metal|punk)\b/],
  ["country", /\bcountry\b/],
  ["reggae", /\b(reggae|dancehall)\b/],
  ["lofi", /\b(lo fi|lofi|slowed|chillhop)\b/],
  ["ballad", /\b(ballads?|balad|nhac tre buon|piano ballad)\b/],
  ["acoustic", /\b(acoustic|unplugged)\b/],
  ["folk", /\b(dan ca|cai luong|vong co|folk)\b/],
  ["jazz", /\bjazz\b/],
  ["classical", /\b(classical|giao huong|symphony)\b/],
  ["rnb", /\b(r b|rnb|soul)\b/],
  ["indie", /\bindie\b/],
  ["pop", /\b(vpop|v pop|pop|nhac tre)\b/],
];

function musicProfile(track: Track) {
  const artist = primaryArtistKey(track.artist);
  const album = styleText(track.album);
  const tags = styleText([track.genre, track.mood, track.title, track.album].join(" "));
  let style = styleTags.find(([, pattern]) => pattern.test(tags))?.[0];
  if (!style && track.genre) {
    const genre = styleText(track.genre);
    if (genre && !/^(music|all music|other|all|unknown|nhac|audio)$/.test(genre)) style = genre;
  }
  if (!style) {
    const credits = styleText(track.artist);
    if (artist === "manh quynh" || /\b(bolero|nhac vang|dan nguyen|tuan vu|nhu quynh|quang le|truong vu|che linh|giao linh|phi nhung|duong hong loan)\b/.test(credits)) style = "bolero";
    else if (/\b(mr siro|phan manh quynh|trung quan idol|trung quan|huong tram|bui anh tuan|duc phuc|le bao binh|quan a p|tang phuc|vuong anh tu|khac viet|hoai lam)\b/.test(credits)) style = "ballad";
    else if (/\b(hieuthuhai|low g|binz|karik|b ray|den vau|mck|obito)\b/.test(credits)) style = "rap";
  }
  return { track, style, artist, album, tempo: track.bpm || 0 };
}

type MusicProfile = ReturnType<typeof musicProfile>;

function similarity(anchor: MusicProfile, item: MusicProfile, related: boolean) {
  const sameArtist = anchor.artist && anchor.artist === item.artist &&
    !/^(unknown|various artists|nhac tren thiet bi|soundcloud)$/.test(anchor.artist);
  const sameAlbum = anchor.album && anchor.album === item.album &&
    !/^(soundcloud|audius|youtube music|ytm|unknown|single|local|tep cuc bo|nhac tren thiet bi)$/.test(anchor.album);
  const a = anchor.style;
  const b = item.style;
  if (a && b && a !== b) return -1;
  // Require positive evidence before moving into or out of a distinct style.
  if (a !== b && (b || (!sameArtist && !sameAlbum))) return -1;
  if (!related && !sameArtist && !sameAlbum && !(a && a === b)) return -1;
  let score = (a && a === b ? 50 : 0) + (sameArtist ? 18 : 0) + (sameAlbum ? 16 : 0);
  if (anchor.tempo && item.tempo) {
    const gap = Math.abs(anchor.tempo - item.tempo);
    if (gap > 35) return -1;
    score += Math.max(0, 16 - gap);
  }
  return score;
}

export function radioBasis(anchor: Track, seed: Track): Track {
  if (anchor.id === seed.id) return seed;
  const style = musicProfile(anchor).style;
  return style && style === musicProfile(seed).style ? seed : anchor;
}

export function rankMusicContinuation(
  anchor: Track,
  seed: Track,
  tracks: readonly Track[],
  options: { related: boolean; limit: number; familiarIds?: readonly string[] },
): Track[] {
  const root = musicProfile(anchor);
  const active = musicProfile(seed);
  const familiar = new Set(options.familiarIds);
  const scored = tracks.filter(isPersonalMixTrack).map(musicProfile).flatMap((item, index) => {
    if (item.track.id === seed.id || item.track.id === anchor.id) return [];
    const match = similarity(root, item, options.related);
    if (match < 0 || (active.style && item.style && active.style !== item.style)) return [];
    return [{ ...item, score: match + (familiar.has(item.track.id) ? 12 : 0) - Math.min(index, 60) * 0.5 }];
  });
  scored.sort((a, b) => b.score - a.score);
  const candidates = dedupeSongTracks([anchor, seed, ...scored.slice(0, Math.max(80, options.limit * 4)).map(item => item.track)])
    .filter(t => t.id !== anchor.id && t.id !== seed.id);
  const ordered: Track[] = [];
  let lastArtist = active.artist;
  while (ordered.length < options.limit && candidates.length) {
    const different = candidates.findIndex(t => primaryArtistKey(t.artist) !== lastArtist);
    const [next] = candidates.splice(Math.max(0, different), 1);
    ordered.push(next);
    lastArtist = primaryArtistKey(next.artist);
  }
  return ordered;
}

export function buildPersonalMixQueue({
  current, favorites = [], history = [], affinityIds = [], skippedIds = [], rotation = 0, limit = 24,
}: {
  current?: Track;
  favorites?: readonly Track[];
  history?: readonly Track[];
  affinityIds?: readonly string[];
  skippedIds?: readonly string[];
  rotation?: number;
  limit?: number;
}): Track[] {
  if (limit <= 0) return [];
  const skipped = new Set(skippedIds);
  const familiar = [...history, ...favorites].filter(t => isPersonalMixTrack(t) && !skipped.has(t.id));
  const byId = new Map(familiar.map(t => [t.id, t]));
  const ranked = affinityIds.flatMap(id => byId.get(id) ?? []);
  // Filter styles before collapsing titles, so an excluded remix cannot hide its original.
  const pool = dedupeTracks([...ranked, ...familiar]);
  const anchor = current && isPersonalMixTrack(current) ? current : pool[0];
  if (!anchor) return [];
  const matches = rankMusicContinuation(anchor, anchor, pool, {
    related: false, limit: limit - 1, familiarIds: favorites.map(t => t.id),
  });
  const mix = [anchor, ...matches];
  const shift = rotation % mix.length;
  return [...mix.slice(shift), ...mix.slice(0, shift)];
}

export function fisherYates<T>(
  items: readonly T[],
  rng: () => number = Math.random,
): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.max(0, Math.floor(rng() * (i + 1))));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

export function dedupeTracks<T extends Track>(tracks: readonly T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const t of tracks) {
    if (!t || !t.id || seen.has(t.id)) continue;
    seen.add(t.id);
    out.push(t);
  }
  return out;
}

export function initQueue(
  tracks: readonly Track[],
  startId: string,
  opts: {
    shuffle: boolean;
    repeatMode: RepeatMode;
    autoRadio: boolean;
    discoveryMode: boolean;
    dismissedDiscoveryIds?: string[];
  },
  rng: () => number = Math.random,
): PlaybackQueueState {
  const baseQueue: QueueEntry[] = dedupeTracks(tracks).map((t) => ({ ...t }));
  if (!baseQueue.length) {
    return {
      baseQueue: [],
      playQueue: [],
      currentIndex: -1,
      shuffle: opts.shuffle,
      repeatMode: opts.repeatMode,
      autoRadio: opts.autoRadio,
      discoveryMode: opts.discoveryMode,
      historyIds: [],
      dismissedDiscoveryIds: [...(opts.dismissedDiscoveryIds ?? [])],
    };
  }

  let startIdx = baseQueue.findIndex((t) => t.id === startId);
  if (startIdx < 0) startIdx = 0;

  let playQueue: QueueEntry[];
  let currentIndex: number;
  if (opts.shuffle && baseQueue.length > 1) {
    const pinned = baseQueue[startIdx];
    const remaining = baseQueue.filter((_, i) => i !== startIdx);
    playQueue = [pinned, ...fisherYates(remaining, rng)];
    currentIndex = 0;
  } else {
    playQueue = [...baseQueue];
    currentIndex = startIdx;
  }

  return {
    baseQueue,
    playQueue,
    currentIndex,
    shuffle: opts.shuffle,
    repeatMode: opts.repeatMode,
    autoRadio: opts.autoRadio,
    discoveryMode: opts.discoveryMode,
    historyIds: [],
    dismissedDiscoveryIds: [...(opts.dismissedDiscoveryIds ?? [])],
  };
}

export function toggleShuffle(
  state: PlaybackQueueState,
  enabled?: boolean,
  rng: () => number = Math.random,
): PlaybackQueueState {
  const nextShuffle = enabled ?? !state.shuffle;
  if (nextShuffle === state.shuffle) return state;

  if (!state.playQueue.length) {
    return { ...state, shuffle: nextShuffle };
  }

  const currentTrack =
    state.currentIndex >= 0 && state.currentIndex < state.playQueue.length
      ? state.playQueue[state.currentIndex]
      : state.playQueue[0];

  if (nextShuffle) {
    // Keep currently playing track pinned at 0 and shuffle remaining tracks ONCE.
    const rest = state.playQueue.filter((t) => t.id !== currentTrack.id);
    const playQueue = [currentTrack, ...fisherYates(rest, rng)];
    return {
      ...state,
      shuffle: true,
      playQueue,
      currentIndex: 0,
    };
  }

  // Restore deterministic original order (plus currently active discovery track if needed).
  const restored: QueueEntry[] = [...state.baseQueue];
  let nextIdx = restored.findIndex((t) => t.id === currentTrack.id);
  if (nextIdx < 0) {
    restored.unshift(currentTrack);
    nextIdx = 0;
  }
  return {
    ...state,
    shuffle: false,
    playQueue: restored,
    currentIndex: nextIdx,
  };
}

function pushHistory(historyIds: readonly string[], trackId: string): string[] {
  if (!trackId) return [...historyIds];
  const next = [...historyIds, trackId];
  return next.length > MAX_HISTORY ? next.slice(next.length - MAX_HISTORY) : next;
}

export function advanceNext(
  state: PlaybackQueueState,
  reason: AdvanceReason,
): AdvanceResult {
  if (!state.playQueue.length) {
    return { action: "stop", state };
  }
  if (state.currentIndex < 0 || state.currentIndex >= state.playQueue.length) {
    const nextTrack = state.playQueue[0];
    return {
      action: "play",
      track: nextTrack,
      state: {
        ...state,
        currentIndex: 0,
      },
    };
  }
  const idx = state.currentIndex;
  const current = state.playQueue[idx];

  // Repeat One only repeats when track finishes naturally; manual Next must advance normally.
  if (reason === "ended" && state.repeatMode === "one") {
    return {
      action: "repeat_current",
      track: current,
      state: { ...state, currentIndex: idx },
    };
  }

  if (idx + 1 < state.playQueue.length) {
    const nextIdx = idx + 1;
    const nextTrack = state.playQueue[nextIdx];
    return {
      action: "play",
      track: nextTrack,
      state: {
        ...state,
        currentIndex: nextIdx,
        historyIds: pushHistory(state.historyIds, current.id),
      },
    };
  }

  // End of queue cycle
  if (state.repeatMode === "all") {
    const nextTrack = state.playQueue[0];
    return {
      action: "play",
      track: nextTrack,
      state: {
        ...state,
        currentIndex: 0,
        historyIds: pushHistory(state.historyIds, current.id),
      },
    };
  }

  if (state.autoRadio) {
    return {
      action: "request_radio",
      seed: current,
      state: { ...state, currentIndex: idx },
    };
  }

  return {
    action: "stop",
    state: { ...state, currentIndex: idx },
  };
}

export function stepPrevious(state: PlaybackQueueState): AdvanceResult {
  if (!state.playQueue.length) {
    return { action: "stop", state };
  }
  const idx =
    state.currentIndex >= 0 && state.currentIndex < state.playQueue.length
      ? state.currentIndex
      : 0;

  // Pop backwards from play history to return to the exact previously heard track.
  const history = [...state.historyIds];
  while (history.length > 0) {
    const prevId = history.pop()!;
    const foundIdx = state.playQueue.findIndex((t) => t.id === prevId);
    if (foundIdx >= 0) {
      return {
        action: "play",
        track: state.playQueue[foundIdx],
        state: {
          ...state,
          currentIndex: foundIdx,
          historyIds: history,
        },
      };
    }
  }

  if (idx > 0) {
    const prevIdx = idx - 1;
    return {
      action: "play",
      track: state.playQueue[prevIdx],
      state: {
        ...state,
        currentIndex: prevIdx,
        historyIds: history,
      },
    };
  }

  if (state.repeatMode === "all" && state.playQueue.length > 1) {
    const lastIdx = state.playQueue.length - 1;
    return {
      action: "play",
      track: state.playQueue[lastIdx],
      state: {
        ...state,
        currentIndex: lastIdx,
        historyIds: history,
      },
    };
  }

  return {
    action: "repeat_current",
    track: state.playQueue[idx],
    state: { ...state, currentIndex: idx, historyIds: history },
  };
}

export function jumpToTrack(
  state: PlaybackQueueState,
  targetIndex: number,
): PlaybackQueueState {
  if (targetIndex < 0 || targetIndex >= state.playQueue.length) return state;
  const current =
    state.currentIndex >= 0 && state.currentIndex < state.playQueue.length
      ? state.playQueue[state.currentIndex]
      : null;
  const target = state.playQueue[targetIndex];
  if (current && current.id === target.id && state.currentIndex === targetIndex) {
    return state;
  }
  return {
    ...state,
    currentIndex: targetIndex,
    historyIds: current
      ? pushHistory(state.historyIds, current.id)
      : state.historyIds,
  };
}

export function peekNextTrack(state: PlaybackQueueState): QueueEntry | null {
  if (!state.playQueue.length) return null;
  if (state.repeatMode === "one") return null;
  if (state.currentIndex < 0 || state.currentIndex >= state.playQueue.length) {
    return state.playQueue[0];
  }
  const idx = state.currentIndex;
  if (idx + 1 < state.playQueue.length) {
    return state.playQueue[idx + 1];
  }
  if (state.repeatMode === "all" && state.playQueue.length > 1) {
    return state.playQueue[0];
  }
  return null;
}

export function appendRadioTracks(
  state: PlaybackQueueState,
  candidates: readonly Track[],
  rng: () => number = Math.random,
): PlaybackQueueState {
  if (!candidates.length) return state;
  const seenIds = new Set(state.playQueue.map((t) => t.id));
  const seenKeys: string[] = state.playQueue
    .map((t) => canonicalSongKey(t.title, t.artist))
    .filter(Boolean);
  for (const t of state.baseQueue) {
    seenIds.add(t.id);
    const k = canonicalSongKey(t.title, t.artist);
    if (k && !seenKeys.some((existing) => isSameSongKey(existing, k))) {
      seenKeys.push(k);
    }
  }
  const fresh: QueueEntry[] = [];
  for (const t of candidates) {
    if (!t || !t.id || seenIds.has(t.id)) continue;
    const key = canonicalSongKey(t.title, t.artist);
    if (key && seenKeys.some((existing) => isSameSongKey(existing, key))) continue;
    seenIds.add(t.id);
    if (key) seenKeys.push(key);
    fresh.push({ ...t });
  }
  if (!fresh.length) return state;
  const appendedPlay = state.shuffle ? fisherYates(fresh, rng) : fresh;
  return {
    ...state,
    baseQueue: [...state.baseQueue, ...fresh],
    playQueue: [...state.playQueue, ...appendedPlay],
  };
}

export function injectDiscoverySuggestions(
  state: PlaybackQueueState,
  candidates: readonly Track[],
  recentPlayedIds: readonly string[] = [],
  interval = 4,
): PlaybackQueueState {
  if (!state.discoveryMode || !state.playQueue.length || interval < 1) {
    return state;
  }

  const blockedIds = new Set<string>([
    ...state.baseQueue.map((t) => t.id),
    ...state.playQueue.map((t) => t.id),
    ...state.historyIds,
    ...recentPlayedIds,
    ...state.dismissedDiscoveryIds,
  ]);
  const blockedKeys: string[] = [
    ...state.baseQueue.map((t) => canonicalSongKey(t.title, t.artist)),
    ...state.playQueue.map((t) => canonicalSongKey(t.title, t.artist)),
  ].filter(Boolean);

  const pool = candidates.filter((c) => {
    if (!c || !c.id || blockedIds.has(c.id)) return false;
    const key = canonicalSongKey(c.title, c.artist);
    if (key && blockedKeys.some((existing) => isSameSongKey(existing, key))) return false;
    blockedIds.add(c.id);
    if (key) blockedKeys.push(key);
    return true;
  });

  if (!pool.length) return state;

  const startIdx = Math.max(0, state.currentIndex);
  const nextQueue: QueueEntry[] = [...state.playQueue.slice(0, startIdx)];
  let poolIdx = 0;
  let origSinceSuggestion = 0;
  let changed = false;

  const tail = state.playQueue.slice(startIdx);
  for (let i = 0; i < tail.length; i++) {
    const item = tail[i];
    nextQueue.push(item);

    if (item.discovery?.suggested) {
      origSinceSuggestion = 0;
      continue;
    }

    origSinceSuggestion += 1;
    if (origSinceSuggestion >= interval) {
      const alreadyFollowedBySuggested = tail[i + 1]?.discovery?.suggested === true;
      origSinceSuggestion = 0;
      if (!alreadyFollowedBySuggested && poolIdx < pool.length) {
        const candidate = pool[poolIdx++];
        nextQueue.push({
          ...candidate,
          discovery: { suggested: true, anchorId: item.id },
        });
        changed = true;
      }
    }
  }

  if (!changed) return state;
  return {
    ...state,
    playQueue: nextQueue,
  };
}

export function stripUnplayedDiscovery(
  state: PlaybackQueueState,
): PlaybackQueueState {
  if (!state.playQueue.length) return state;
  const idx =
    state.currentIndex >= 0 && state.currentIndex < state.playQueue.length
      ? state.currentIndex
      : -1;
  const nextPlayQueue = state.playQueue.filter(
    (item, i) => i <= idx || !item.discovery?.suggested,
  );
  if (nextPlayQueue.length === state.playQueue.length) return state;
  return {
    ...state,
    playQueue: nextPlayQueue,
  };
}

export function dismissDiscoveryAt(
  state: PlaybackQueueState,
  index: number,
): PlaybackQueueState {
  if (index < 0 || index >= state.playQueue.length) return state;
  const target = state.playQueue[index];
  const dismissedDiscoveryIds = state.dismissedDiscoveryIds.includes(target.id)
    ? state.dismissedDiscoveryIds
    : [...state.dismissedDiscoveryIds, target.id];
  const playQueue = state.playQueue.filter((_, i) => i !== index);
  let nextIndex = state.currentIndex;
  if (index < state.currentIndex) {
    nextIndex = Math.max(0, state.currentIndex - 1);
  } else if (index === state.currentIndex) {
    nextIndex = playQueue.length ? Math.min(index, playQueue.length - 1) : -1;
  }
  return {
    ...state,
    playQueue,
    currentIndex: nextIndex,
    dismissedDiscoveryIds,
  };
}

export function promoteSavedDiscovery(
  state: PlaybackQueueState,
  trackId: string,
): PlaybackQueueState {
  let promotedTrack: QueueEntry | null = null;
  const playQueue = state.playQueue.map((item) => {
    if (item.id === trackId && item.discovery?.suggested) {
      const { discovery: _removed, ...rest } = item;
      promotedTrack = { ...rest };
      return promotedTrack;
    }
    return item;
  });
  if (!promotedTrack) return state;
  const baseQueue = state.baseQueue.some((t) => t.id === trackId)
    ? state.baseQueue
    : [...state.baseQueue, promotedTrack];
  return {
    ...state,
    playQueue,
    baseQueue,
  };
}

export function removeAt(
  state: PlaybackQueueState,
  index: number,
): PlaybackQueueState {
  if (index < 0 || index >= state.playQueue.length) return state;
  const target = state.playQueue[index];
  const playQueue = state.playQueue.filter((_, i) => i !== index);
  const baseQueue = target.discovery?.suggested
    ? state.baseQueue
    : state.baseQueue.filter((t) => t.id !== target.id);
  let currentIndex = state.currentIndex;
  if (index < state.currentIndex) {
    currentIndex = Math.max(0, state.currentIndex - 1);
  } else if (index === state.currentIndex) {
    currentIndex = -1;
  }
  return {
    ...state,
    baseQueue,
    playQueue,
    currentIndex,
  };
}

export function appendManualTrack(
  state: PlaybackQueueState,
  track: Track,
): PlaybackQueueState {
  if (state.playQueue.some((t) => t.id === track.id)) return state;
  const entry: QueueEntry = { ...track };
  return {
    ...state,
    baseQueue: [...state.baseQueue, entry],
    playQueue: [...state.playQueue, entry],
    currentIndex: state.currentIndex < 0 ? 0 : state.currentIndex,
  };
}
