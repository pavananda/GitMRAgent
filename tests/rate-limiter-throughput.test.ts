import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fc from "fast-check";
import { createRateLimiter } from "../src/gitlab/rate-limiter.js";

/**
 * **Validates: Requirements 10.2**
 *
 * Property 7: Rate Limiter Throughput Bound
 * In any 1-second sliding window, the rate limiter permits at most 10 requests.
 */
describe("Property 7: Rate Limiter Throughput Bound", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 0 });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /**
   * Helper: checks that in any 1-second sliding window of the given timestamps,
   * at most `maxPerWindow` timestamps exist.
   */
  function checkSlidingWindow(
    timestamps: number[],
    windowMs: number,
    maxPerWindow: number
  ): boolean {
    if (timestamps.length === 0) return true;

    const sorted = [...timestamps].sort((a, b) => a - b);

    for (let i = 0; i < sorted.length; i++) {
      const windowStart = sorted[i];
      const windowEnd = windowStart + windowMs;
      // Count how many timestamps fall within [windowStart, windowStart + windowMs)
      let count = 0;
      for (let j = i; j < sorted.length; j++) {
        if (sorted[j] < windowEnd) {
          count++;
        } else {
          break;
        }
      }
      if (count > maxPerWindow) {
        return false;
      }
    }
    return true;
  }

  /**
   * Helper: acquires a token from the rate limiter, advancing fake timers
   * as needed until the acquire resolves. Returns the timestamp at resolution.
   */
  async function acquireWithTimeAdvance(
    limiter: ReturnType<typeof createRateLimiter>
  ): Promise<number> {
    let resolved = false;
    let resolveTime = -1;

    const promise = limiter.acquire().then(() => {
      resolved = true;
      resolveTime = Date.now();
    });

    // Flush microtasks first to see if it resolves immediately
    await Promise.resolve();
    await Promise.resolve();

    if (resolved) {
      return resolveTime;
    }

    // If not resolved, advance time until it does
    let attempts = 0;
    while (!resolved && attempts < 300) {
      await vi.advanceTimersByTimeAsync(50);
      attempts++;
    }

    await promise;
    return resolveTime;
  }

  it("permits at most 10 requests in any 1-second sliding window", { timeout: 30000 }, async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 30 }),
        async (numRequests) => {
          // Reset time to a known starting point for each run
          vi.setSystemTime(0);

          const limiter = createRateLimiter();
          const timestamps: number[] = [];

          for (let i = 0; i < numRequests; i++) {
            const ts = await acquireWithTimeAdvance(limiter);
            timestamps.push(ts);
          }

          // Verify the sliding window property
          const valid = checkSlidingWindow(timestamps, 1000, 10);
          expect(valid).toBe(true);
        }
      ),
      { numRuns: 50 }
    );
  });

  it("first 10 acquires resolve immediately, 11th waits for next second", { timeout: 30000 }, async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 11, max: 20 }),
        async (numRequests) => {
          vi.setSystemTime(0);

          const limiter = createRateLimiter();
          const timestamps: number[] = [];

          for (let i = 0; i < numRequests; i++) {
            const ts = await acquireWithTimeAdvance(limiter);
            timestamps.push(ts);
          }

          // First 10 should all resolve at time 0 (immediately)
          for (let i = 0; i < 10; i++) {
            expect(timestamps[i]).toBe(0);
          }

          // 11th and beyond should be at time >= 1000 (next refill window)
          for (let i = 10; i < timestamps.length; i++) {
            expect(timestamps[i]).toBeGreaterThanOrEqual(1000);
          }

          // Verify sliding window property holds
          const valid = checkSlidingWindow(timestamps, 1000, 10);
          expect(valid).toBe(true);
        }
      ),
      { numRuns: 50 }
    );
  });
});
