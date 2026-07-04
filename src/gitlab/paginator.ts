import { RateLimiter } from "./rate-limiter.js";

/**
 * Generic pagination helper that follows GitLab `x-next-page` headers
 * to retrieve all pages of a paginated API response.
 */
export interface Paginator {
  fetchAll<T>(url: string, options: RequestInit): Promise<T[]>;
}

/**
 * Creates a paginator that automatically follows GitLab pagination headers.
 *
 * GitLab pagination uses:
 * - `x-next-page` header: the next page number (empty string if no more pages)
 * - `per_page` query param (default 20, max 100)
 *
 * The paginator sets `per_page=100` to minimize the number of requests,
 * respects the rate limiter before each fetch, and updates the rate limiter
 * with response headers after each response.
 */
export function createPaginator(rateLimiter: RateLimiter): Paginator {
  return {
    async fetchAll<T>(url: string, options: RequestInit): Promise<T[]> {
      const results: T[] = [];
      let nextPageUrl: string | null = buildFirstPageUrl(url);

      while (nextPageUrl !== null) {
        await rateLimiter.acquire();

        const response = await fetch(nextPageUrl, options);

        if (!response.ok) {
          throw new Error(
            `GitLab API request failed: ${response.status} ${response.statusText}`
          );
        }

        rateLimiter.updateFromHeaders(response.headers);

        const pageData: T[] = await response.json() as T[];
        results.push(...pageData);

        const nextPage = response.headers.get("x-next-page");
        if (nextPage && nextPage.trim() !== "") {
          nextPageUrl = buildPageUrl(url, nextPage);
        } else {
          nextPageUrl = null;
        }
      }

      return results;
    },
  };
}

/**
 * Builds the initial URL with `per_page=100` to minimize requests.
 */
function buildFirstPageUrl(url: string): string {
  return appendOrReplaceParam(url, "per_page", "100");
}

/**
 * Builds a URL for a specific page number, preserving existing query params.
 */
function buildPageUrl(url: string, page: string): string {
  const withPerPage = appendOrReplaceParam(url, "per_page", "100");
  return appendOrReplaceParam(withPerPage, "page", page);
}

/**
 * Appends or replaces a query parameter in a URL.
 */
function appendOrReplaceParam(url: string, key: string, value: string): string {
  const urlObj = new URL(url);
  urlObj.searchParams.set(key, value);
  return urlObj.toString();
}
