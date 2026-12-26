import type { DeArrowBranding } from "./backend";

export interface DeArrowSchedulerOptions {
  fetchBatch: (ids: string[]) => Promise<Record<string, DeArrowBranding> | null | undefined>;
  onResolved: (batch: Record<string, DeArrowBranding>) => void;
  hasCached: (id: string) => boolean;
  batchSize?: number;
  maxConcurrent?: number;
  maxAttempted?: number;
  errorCooldownMs?: number;
  now?: () => number;
}

/**
 * Bounded, viewport-aware DeArrow batch scheduler.
 * - Never cancels in-flight per-ID lookups on feed switches (A -> B -> A safe!).
 * - Reuses in-flight IDs so replacing a list with identical IDs never drops branding.
 * - Remembers attempted IDs (bounded LRU) independently of UI state LRU so 401+ feeds never loop.
 * - Cools down failed IDs so transient/permanent backend errors never spin.
 */
export function createDeArrowScheduler(opts: DeArrowSchedulerOptions) {
  const batchSize = Math.max(1, opts.batchSize ?? 24);
  const maxConcurrent = Math.max(1, opts.maxConcurrent ?? 2);
  const maxAttempted = Math.max(200, opts.maxAttempted ?? 1200);
  const errorCooldownMs = Math.max(1000, opts.errorCooldownMs ?? 60_000);
  const now = opts.now ?? (() => Date.now());

  const attempted = new Set<string>();
  const inFlight = new Set<string>();
  const failedAt = new Map<string, number>();
  const queue: string[] = [];
  const queued = new Set<string>();
  let activeBatches = 0;
  let disposed = false;

  const touchAttempted = (id: string) => {
    if (attempted.has(id)) attempted.delete(id);
    attempted.add(id);
    if (attempted.size > maxAttempted) {
      const oldest = attempted.values().next().value;
      if (oldest !== undefined) attempted.delete(oldest);
    }
  };

  const canRequest = (id: string, ts: number): boolean => {
    if (!id || inFlight.has(id) || queued.has(id)) return false;
    if (opts.hasCached(id)) {
      touchAttempted(id);
      return false;
    }
    if (attempted.has(id)) return false;
    const lastFail = failedAt.get(id);
    if (lastFail !== undefined) {
      if (ts - lastFail < errorCooldownMs) return false;
      failedAt.delete(id);
    }
    return true;
  };

  const drain = () => {
    if (disposed) return;
    while (activeBatches < maxConcurrent && queue.length > 0) {
      const batch: string[] = [];
      while (batch.length < batchSize && queue.length > 0) {
        const id = queue.shift()!;
        queued.delete(id);
        if (inFlight.has(id) || opts.hasCached(id) || attempted.has(id)) continue;
        inFlight.add(id);
        touchAttempted(id);
        batch.push(id);
      }
      if (!batch.length) continue;
      activeBatches++;
      void opts
        .fetchBatch(batch)
        .then((res) => {
          for (const id of batch) {
            inFlight.delete(id);
            failedAt.delete(id);
          }
          if (!disposed && res && Object.keys(res).length > 0) {
            opts.onResolved(res);
          }
        })
        .catch(() => {
          const ts = now();
          for (const id of batch) {
            inFlight.delete(id);
            attempted.delete(id);
            failedAt.set(id, ts);
            if (failedAt.size > maxAttempted) {
              const firstKey = failedAt.keys().next().value;
              if (firstKey !== undefined) failedAt.delete(firstKey);
            }
          }
        })
        .finally(() => {
          activeBatches--;
          if (!disposed) drain();
        });
    }
  };

  const enqueue = (ids: Iterable<string>, priority = false) => {
    if (disposed) return;
    const ts = now();
    const fresh: string[] = [];
    for (const rawId of ids) {
      const id = rawId?.trim();
      if (!id || !canRequest(id, ts)) continue;
      queued.add(id);
      fresh.push(id);
    }
    if (!fresh.length) return;
    if (priority) {
      queue.unshift(...fresh);
    } else {
      queue.push(...fresh);
    }
    // Keep queue bounded without losing active/priority items.
    if (queue.length > 600) {
      const dropped = queue.splice(600);
      for (const id of dropped) queued.delete(id);
    }
    drain();
  };

  const dispose = () => {
    disposed = true;
    queue.length = 0;
    queued.clear();
  };

  const stats = () => ({
    attemptedSize: attempted.size,
    inFlightSize: inFlight.size,
    queuedSize: queue.length,
    activeBatches,
    failedSize: failedAt.size,
  });

  return { enqueue, drain, dispose, stats };
}
