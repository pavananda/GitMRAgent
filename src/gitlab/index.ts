// GitLab API client module - barrel file
export type {
  GitLabMergeRequest,
  GitLabMergeRequestChanges,
  GitLabRebaseResponse,
} from "./types.js";

export { createRateLimiter } from "./rate-limiter.js";
export type { RateLimiter } from "./rate-limiter.js";

export { createPaginator } from "./paginator.js";
export type { Paginator } from "./paginator.js";

export { createGitLabClient } from "./client.js";
export type { GitLabClient } from "./client.js";
