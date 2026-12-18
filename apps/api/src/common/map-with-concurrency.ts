/**
 * Hand-rolled bounded-parallel map — a fixed pool of `concurrency` workers
 * draining the item list in order. No dependencies, no framework coupling
 * (system analysis 2026-10-23, P1 #6: "bounded concurrency, e.g. 4 at a time").
 *
 * Guarantees:
 *  - results keep the INPUT order regardless of completion order;
 *  - at most `concurrency` workers are in flight at any moment, so at most
 *    that many pooled DB connections are held;
 *  - if a worker throws, the first error is rethrown AFTER every lane has
 *    settled — so nothing keeps running (or rejects unobserved) after this
 *    call resolves. Callers that need per-item tolerance catch INSIDE the
 *    worker (see NotificationsService.announceToAudienceNetworkWide); the
 *    fail-closed default matches the sequential loop this replaces.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;

  const lane = async (): Promise<void> => {
    for (;;) {
      // JS is single-threaded: claiming the next index cannot interleave
      // between lanes until an await below, which is exactly the point.
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  };

  // An empty list must resolve (not hang) and a small list must not spawn
  // idle lanes — hence max(1, …) over min(concurrency, items.length).
  const laneCount = Math.max(1, Math.min(concurrency, items.length));
  const lanes = Array.from({ length: laneCount }, () => lane());

  try {
    await Promise.all(lanes);
  } catch (error) {
    // The other lanes are still running: drain them before surfacing the
    // first error so callers never observe half-settled pools.
    await Promise.allSettled(lanes);
    throw error;
  }
  return results;
}
