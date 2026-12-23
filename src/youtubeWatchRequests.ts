type WatchRequest = {
  videoId: string;
  epoch: number;
  sequence: number;
};

export function createYouTubeWatchRequests() {
  let videoId: string | null = null;
  let epoch = 0;
  let sequence = 0;
  let shown: { sequence: number; stale: boolean } | null = null;

  const isCurrent = (request: WatchRequest) =>
    request.videoId === videoId && request.epoch === epoch;

  function reset(id: string | null) {
    videoId = id;
    epoch += 1;
    sequence = 0;
    shown = null;
  }

  function start(id: string): WatchRequest {
    return { videoId: id, epoch, sequence: ++sequence };
  }

  return {
    open(id: string) {
      const priorShown = videoId === id ? shown : null;
      reset(id);
      if (priorShown) {
        shown = { sequence: 0, stale: priorShown.stale };
      }
      return start(id);
    },
    refresh(id: string) {
      return videoId === id ? start(id) : null;
    },
    close() {
      reset(null);
    },
    shouldReportError(request: WatchRequest) {
      return isCurrent(request) && request.sequence === sequence;
    },
    accept(request: WatchRequest, detail: { id: string; source?: string }) {
      if (!isCurrent(request) || detail.id !== request.videoId) return false;
      const stale = detail.source === "stale_cache";
      // Track successful responses, not just the last request to start. A failed
      // refresh must not suppress the first successful detail (or replace it with
      // an older fallback when the backend serves stale data after an error).
      if (shown && (shown.stale === stale ? shown.sequence > request.sequence : stale)) {
        return false;
      }
      shown = { sequence: request.sequence, stale };
      return true;
    },
  };
}
