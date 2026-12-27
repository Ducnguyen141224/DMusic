import { useSyncExternalStore } from "react";
import { isPageVisible, onPageVisibilityChange } from "./pageVisibility";

export interface PlaybackTimeSnapshot {
  position: number;
  duration: number;
}

export function createPlaybackTimeStore() {
  let snapshot: PlaybackTimeSnapshot = { position: 0, duration: 0 };
  let displayed = snapshot;
  const listeners = new Set<() => void>();

  function emit() {
    for (const listener of listeners) listener();
  }

  return {
    getSnapshot(): PlaybackTimeSnapshot {
      return snapshot;
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getVisualSnapshot(): PlaybackTimeSnapshot {
      if (isPageVisible()) displayed = snapshot;
      return displayed;
    },
    subscribeVisual(listener: () => void) {
      const update = () => { if (isPageVisible()) listener(); };
      listeners.add(update);
      const stopVisibility = onPageVisibilityChange(update);
      return () => {
        listeners.delete(update);
        stopVisibility();
      };
    },
    setPosition(nextPos: number) {
      const safePos = Number.isFinite(nextPos) && nextPos >= 0 ? nextPos : 0;
      if (Math.abs(safePos - snapshot.position) < 0.05) return;
      snapshot = { position: safePos, duration: snapshot.duration };
      emit();
    },
    setTime(nextPos: number, nextDur: number) {
      const safePos = Number.isFinite(nextPos) && nextPos >= 0 ? nextPos : 0;
      const safeDur = Number.isFinite(nextDur) && nextDur >= 0 ? nextDur : 0;
      if (
        Math.abs(safePos - snapshot.position) < 0.05 &&
        Math.abs(safeDur - snapshot.duration) < 0.05
      ) {
        return;
      }
      snapshot = { position: safePos, duration: safeDur };
      emit();
    },
  };
}

export const playbackTimeStore = createPlaybackTimeStore();
export const youtubeTimeStore = createPlaybackTimeStore();

export function usePlaybackTime(store = playbackTimeStore): PlaybackTimeSnapshot {
  return useSyncExternalStore(store.subscribeVisual, store.getVisualSnapshot, store.getSnapshot);
}
