import { createLogger, Logger } from "../logger/logger.js";

/**
 * Rate limiter interface for controlling GitLab API request throughput.
 * Implements token bucket algorithm with max 10 requests per second
 * and proactive slowdown when RateLimit-Remaining < 100.
 */
export interface RateLimiter {
  /** Blocks until a request token is available. */
  acquire(): Promise<void>;
  /** Updates internal state from GitLab rate limit response headers. */
  updateFromHeaders(headers: Headers): void;
  /** Pauses all requests for the specified duration (called on HTTP 429). */
  handleRateLimitResponse(retryAfterSeconds: number): Promise<void>;
}

const MAX_TOKENS = 10;
const REFILL_INTERVAL_MS = 1000;
const PROACTIVE_SLOWDOWN_THRESHOLD = 100;
const PROACTIVE_DELAY_MS = 200;

export function createRateLimiter(logger?: Logger): RateLimiter {
  const log = logger ?? createLogger("rate-limiter");

  // Token bucket state
  let tokens = MAX_TOKENS;
  let lastRefillTime = Date.now();
  let rateLimitRemaining: number | null = null;
  let pausedUntil: number | null = null;

  function refillTokens(): void {
    const now = Date.now();
    const elapsed = now - lastRefillTime;
    const tokensToAdd = Math.floor(elapsed / REFILL_INTERVAL_MS) * MAX_TOKENS;

    if (tokensToAdd > 0) {
      tokens = Math.min(MAX_TOKENS, tokens + tokensToAdd);
      lastRefillTime = now - (elapsed % REFILL_INTERVAL_MS);
    }
  }

  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  const rateLimiter: RateLimiter = {
    async acquire(): Promise<void> {
      // If we're paused due to a 429 response, wait until the pause expires
      if (pausedUntil !== null) {
        const waitTime = pausedUntil - Date.now();
        if (waitTime > 0) {
          log.warn("Rate limiter paused, waiting before request", {
            waitMs: waitTime,
          });
          await sleep(waitTime);
        }
        pausedUntil = null;
      }

      // Proactive slowdown when remaining quota is low
      if (
        rateLimitRemaining !== null &&
        rateLimitRemaining < PROACTIVE_SLOWDOWN_THRESHOLD
      ) {
        log.warn("Rate limit remaining low, adding proactive delay", {
          remaining: rateLimitRemaining,
          delayMs: PROACTIVE_DELAY_MS,
        });
        await sleep(PROACTIVE_DELAY_MS);
      }

      // Token bucket: wait until a token is available
      refillTokens();

      while (tokens < 1) {
        const waitTime = REFILL_INTERVAL_MS - (Date.now() - lastRefillTime);
        await sleep(Math.max(1, waitTime));
        refillTokens();
      }

      tokens -= 1;
    },

    updateFromHeaders(headers: Headers): void {
      const remaining = headers.get("RateLimit-Remaining");
      if (remaining !== null) {
        const parsed = parseInt(remaining, 10);
        if (!isNaN(parsed)) {
          rateLimitRemaining = parsed;
        }
      }
    },

    async handleRateLimitResponse(retryAfterSeconds: number): Promise<void> {
      const waitMs = retryAfterSeconds * 1000;
      pausedUntil = Date.now() + waitMs;

      log.warn("HTTP 429 received, pausing all requests", {
        retryAfterSeconds,
        waitMs,
        resumeAt: new Date(pausedUntil).toISOString(),
      });

      await sleep(waitMs);
      pausedUntil = null;
    },
  };

  return rateLimiter;
}
