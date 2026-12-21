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

function normalizeKeyText(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/đ/g, "d");
}

export function normalizeTrackKey(track: Pick<Track, "title" | "artist">): string {
  const cleanTitle = normalizeKeyText(track.title)
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const safeTitle = cleanTitle || normalizeKeyText(track.title).replace(/\s+/g, " ").trim();
  const cleanArtist = normalizeKeyText(track.artist)
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const safeArtist = cleanArtist || normalizeKeyText(track.artist).replace(/\s+/g, " ").trim();
  return `${safeTitle}::${safeArtist}`;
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
  const seenKeys = new Set(state.playQueue.map((t) => normalizeTrackKey(t)));
  const fresh: QueueEntry[] = [];
  for (const t of candidates) {
    if (!t || !t.id || seenIds.has(t.id)) continue;
    const key = normalizeTrackKey(t);
    if (seenKeys.has(key)) continue;
    seenIds.add(t.id);
    seenKeys.add(key);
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
  const blockedKeys = new Set<string>([
    ...state.baseQueue.map((t) => normalizeTrackKey(t)),
    ...state.playQueue.map((t) => normalizeTrackKey(t)),
  ]);

  const pool = candidates.filter((c) => {
    if (!c || !c.id || blockedIds.has(c.id)) return false;
    const key = normalizeTrackKey(c);
    if (blockedKeys.has(key)) return false;
    blockedIds.add(c.id);
    blockedKeys.add(key);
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
