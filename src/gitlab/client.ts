import { AppConfig } from "../config/schema.js";
import { Logger } from "../logger/logger.js";
import { MergeRequest, MergeRequestChanges, RebaseResult, MergeRequestDiff, DiffFile, DiffRefs, CreateDiscussionParams, CreatedDiscussion, CreatedNote, Discussion, DiscussionNote } from "../types/index.js";
import { RateLimiter, createRateLimiter } from "./rate-limiter.js";
import { Paginator, createPaginator } from "./paginator.js";
import {
  GitLabMergeRequest,
  GitLabMergeRequestChanges,
  GitLabRebaseResponse,
  GitLabMergeRequestDiff,
  GitLabDiscussion,
  GitLabNote,
} from "./types.js";

export interface GitLabClient {
  listMergeRequests(state: "opened"): Promise<MergeRequest[]>;
  getMergeRequestChanges(mrIid: number): Promise<MergeRequestChanges>;
  rebaseMergeRequest(mrIid: number): Promise<RebaseResult>;
  getMergeRequest(mrIid: number): Promise<MergeRequest>;
  validateConnection(): Promise<boolean>;
  // MR Review & Comments methods
  getMergeRequestDiff(mrIid: number): Promise<MergeRequestDiff>;
  createMrDiscussion(mrIid: number, params: CreateDiscussionParams): Promise<CreatedDiscussion>;
  createMrNote(mrIid: number, body: string): Promise<CreatedNote>;
  listMrDiscussions(mrIid: number): Promise<Discussion[]>;
  createDiscussionNote(mrIid: number, discussionId: string, body: string): Promise<CreatedNote>;
  updateDiscussionResolved(mrIid: number, discussionId: string, resolved: boolean): Promise<Discussion>;
}

const MAX_RETRIES = 3;
const INITIAL_BACKOFF_MS = 1000;
const REBASE_POLL_INTERVAL_MS = 2000;
const REBASE_TIMEOUT_MS = 120_000;

export function createGitLabClient(config: AppConfig, logger: Logger): GitLabClient {
  const baseUrl = `${config.gitlabUrl}/api/v4/projects/${encodeURIComponent(config.gitlabProjectPath)}`;
  const headers: Record<string, string> = {
    "PRIVATE-TOKEN": config.gitlabToken,
    "Content-Type": "application/json",
  };

  const rateLimiter: RateLimiter = createRateLimiter(logger);
  const paginator: Paginator = createPaginator(rateLimiter);

  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function fetchWithRetry(url: string, options: RequestInit): Promise<Response> {
    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      await rateLimiter.acquire();

      try {
        const response = await fetch(url, options);

        rateLimiter.updateFromHeaders(response.headers);

        // Handle HTTP 429 — respect Retry-After header
        if (response.status === 429) {
          const retryAfter = response.headers.get("Retry-After");
          const retrySeconds = retryAfter ? parseInt(retryAfter, 10) : 60;
          const effectiveRetry = isNaN(retrySeconds) ? 60 : retrySeconds;

          logger.warn("Rate limited by GitLab API (HTTP 429)", {
            attempt,
            retryAfterSeconds: effectiveRetry,
            url,
          });

          await rateLimiter.handleRateLimitResponse(effectiveRetry);

          // Retry after waiting
          continue;
        }

        // Retry on 5xx server errors
        if (response.status >= 500 && attempt < MAX_RETRIES) {
          const backoffMs = INITIAL_BACKOFF_MS * Math.pow(2, attempt);
          logger.warn("GitLab API server error, retrying", {
            status: response.status,
            attempt: attempt + 1,
            maxRetries: MAX_RETRIES,
            backoffMs,
            url,
          });
          await sleep(backoffMs);
          continue;
        }

        return response;
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));

        if (attempt < MAX_RETRIES) {
          const backoffMs = INITIAL_BACKOFF_MS * Math.pow(2, attempt);
          logger.warn("GitLab API request failed, retrying", {
            error: lastError.message,
            attempt: attempt + 1,
            maxRetries: MAX_RETRIES,
            backoffMs,
            url,
          });
          await sleep(backoffMs);
        }
      }
    }

    throw lastError ?? new Error("Request failed after retries");
  }

  function mapGitLabMrToDomain(glMr: GitLabMergeRequest): MergeRequest {
    return {
      iid: glMr.iid,
      title: glMr.title,
      state: glMr.state,
      draft: glMr.draft,
      work_in_progress: glMr.work_in_progress,
      has_conflicts: glMr.has_conflicts,
      merge_status: glMr.merge_status,
      target_branch: glMr.target_branch,
      source_branch: glMr.source_branch,
      web_url: glMr.web_url,
      diverged_commits_count: glMr.diverged_commits_count,
    };
  }

  const client: GitLabClient = {
    async listMergeRequests(state: "opened"): Promise<MergeRequest[]> {
      const url = `${baseUrl}/merge_requests?state=${state}`;

      logger.info("Fetching merge requests", { state, url });

      const glMergeRequests = await paginator.fetchAll<GitLabMergeRequest>(url, {
        headers,
      });

      const mergeRequests = glMergeRequests.map(mapGitLabMrToDomain);

      logger.info("Fetched merge requests", { count: mergeRequests.length });

      return mergeRequests;
    },

    async getMergeRequestChanges(mrIid: number): Promise<MergeRequestChanges> {
      const url = `${baseUrl}/merge_requests/${mrIid}/changes`;

      logger.info("Fetching MR changes", { mrIid });

      const response = await fetchWithRetry(url, { headers });

      if (!response.ok) {
        throw new Error(
          `Failed to get MR changes: ${response.status} ${response.statusText}`
        );
      }

      const glChanges: GitLabMergeRequestChanges = await response.json() as GitLabMergeRequestChanges;

      return {
        iid: glChanges.iid,
        changes: glChanges.changes.map((c) => ({
          old_path: c.old_path,
          new_path: c.new_path,
        })),
      };
    },

    async rebaseMergeRequest(mrIid: number): Promise<RebaseResult> {
      const url = `${baseUrl}/merge_requests/${mrIid}/rebase`;
      const startTime = Date.now();

      logger.info("Triggering rebase", { mrIid });

      const response = await fetchWithRetry(url, {
        method: "PUT",
        headers,
      });

      if (!response.ok) {
        const duration_ms = Date.now() - startTime;
        const errorText = await response.text();
        logger.error("Rebase trigger failed", {
          mrIid,
          status: response.status,
          error: errorText,
        });
        return {
          mrIid,
          success: false,
          error: `Rebase trigger failed: ${response.status} ${response.statusText}`,
          duration_ms,
        };
      }

      // Poll until rebase completes or timeout
      const pollUrl = `${baseUrl}/merge_requests/${mrIid}`;
      const deadline = Date.now() + REBASE_TIMEOUT_MS;

      while (Date.now() < deadline) {
        await sleep(REBASE_POLL_INTERVAL_MS);

        const pollResponse = await fetchWithRetry(pollUrl, { headers });

        if (!pollResponse.ok) {
          const duration_ms = Date.now() - startTime;
          logger.error("Rebase poll failed", {
            mrIid,
            status: pollResponse.status,
          });
          return {
            mrIid,
            success: false,
            error: `Rebase poll failed: ${pollResponse.status} ${pollResponse.statusText}`,
            duration_ms,
          };
        }

        const mrData: GitLabMergeRequest & GitLabRebaseResponse =
          await pollResponse.json() as GitLabMergeRequest & GitLabRebaseResponse;

        if (!mrData.rebase_in_progress) {
          const duration_ms = Date.now() - startTime;

          if (mrData.merge_error) {
            logger.warn("Rebase completed with error", {
              mrIid,
              mergeError: mrData.merge_error,
              duration_ms,
            });
            return {
              mrIid,
              success: false,
              error: mrData.merge_error,
              duration_ms,
            };
          }

          logger.info("Rebase completed successfully", { mrIid, duration_ms });
          return {
            mrIid,
            success: true,
            duration_ms,
          };
        }
      }

      // Timeout
      const duration_ms = Date.now() - startTime;
      logger.warn("Rebase timed out", { mrIid, timeoutMs: REBASE_TIMEOUT_MS, duration_ms });
      return {
        mrIid,
        success: false,
        error: `Rebase timed out after ${REBASE_TIMEOUT_MS}ms`,
        duration_ms,
      };
    },

    async getMergeRequest(mrIid: number): Promise<MergeRequest> {
      const url = `${baseUrl}/merge_requests/${mrIid}`;

      logger.info("Fetching merge request", { mrIid });

      const response = await fetchWithRetry(url, { headers });

      if (!response.ok) {
        throw new Error(
          `Failed to get MR: ${response.status} ${response.statusText}`
        );
      }

      const glMr: GitLabMergeRequest = await response.json() as GitLabMergeRequest;
      return mapGitLabMrToDomain(glMr);
    },

    async validateConnection(): Promise<boolean> {
      const url = `${config.gitlabUrl}/api/v4/projects/${encodeURIComponent(config.gitlabProjectPath)}`;

      logger.info("Validating GitLab connection", { url });

      try {
        const response = await fetchWithRetry(url, { headers });

        if (response.ok) {
          logger.info("GitLab connection validated successfully");
          return true;
        }

        logger.error("GitLab connection validation failed", {
          status: response.status,
          statusText: response.statusText,
        });
        return false;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.error("GitLab connection validation error", { error: message });
        return false;
      }
    },

    // ============================================================
    // MR Review & Comments methods
    // ============================================================

    async getMergeRequestDiff(mrIid: number): Promise<MergeRequestDiff> {
      const url = `${baseUrl}/merge_requests/${mrIid}/changes`;

      logger.info("Fetching MR diff", { mrIid });

      const response = await fetchWithRetry(url, { headers });

      if (!response.ok) {
        throw new Error(`Failed to get MR diff: ${response.status} ${response.statusText}`);
      }

      const glDiff: GitLabMergeRequestDiff = await response.json() as GitLabMergeRequestDiff;

      const changes: DiffFile[] = glDiff.changes.map((c) => ({
        old_path: c.old_path,
        new_path: c.new_path,
        diff: c.diff,
        new_file: c.new_file,
        renamed_file: c.renamed_file,
        deleted_file: c.deleted_file,
      }));

      const diff_refs: DiffRefs = {
        base_sha: glDiff.diff_refs.base_sha,
        head_sha: glDiff.diff_refs.head_sha,
        start_sha: glDiff.diff_refs.start_sha,
      };

      return { iid: glDiff.iid, diff_refs, changes, truncated: false };
    },

    async createMrDiscussion(mrIid: number, params: CreateDiscussionParams): Promise<CreatedDiscussion> {
      const url = `${baseUrl}/merge_requests/${mrIid}/discussions`;

      logger.info("Creating MR discussion", { mrIid });

      const response = await fetchWithRetry(url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          body: params.body,
          position: params.position,
        }),
      });

      if (response.status === 403) {
        throw new Error(`Insufficient permissions to create discussion on MR !${mrIid}`);
      }
      if (response.status === 404) {
        throw new Error(`Resource not found: MR !${mrIid} does not exist`);
      }
      if (response.status === 422) {
        throw new Error(`Invalid position: file path or line number is not valid for this diff`);
      }
      if (!response.ok) {
        throw new Error(`Failed to create discussion: ${response.status} ${response.statusText}`);
      }

      const data = await response.json() as GitLabDiscussion;
      return {
        id: data.id,
        notes: data.notes.map((n) => ({ id: n.id, body: n.body, author: n.author.name })),
      };
    },

    async createMrNote(mrIid: number, body: string): Promise<CreatedNote> {
      const url = `${baseUrl}/merge_requests/${mrIid}/notes`;

      logger.info("Creating MR note", { mrIid });

      const response = await fetchWithRetry(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ body }),
      });

      if (response.status === 403) {
        throw new Error(`Insufficient permissions to comment on MR !${mrIid}`);
      }
      if (response.status === 404) {
        throw new Error(`Resource not found: MR !${mrIid} does not exist`);
      }
      if (!response.ok) {
        throw new Error(`Failed to create note: ${response.status} ${response.statusText}`);
      }

      const data = await response.json() as GitLabNote;
      return { id: data.id, body: data.body, author: data.author.name };
    },

    async listMrDiscussions(mrIid: number): Promise<Discussion[]> {
      const url = `${baseUrl}/merge_requests/${mrIid}/discussions`;

      logger.info("Fetching MR discussions", { mrIid });

      const glDiscussions = await paginator.fetchAll<GitLabDiscussion>(url, { headers });

      return glDiscussions.map((d) => ({
        id: d.id,
        notes: d.notes.map((n) => ({
          id: n.id,
          author: n.author.name,
          body: n.body,
          created_at: n.created_at,
          resolved: n.resolved,
          position: n.position
            ? { file_path: n.position.new_path || n.position.old_path, new_line: n.position.new_line, old_line: n.position.old_line }
            : null,
        })),
      }));
    },

    async createDiscussionNote(mrIid: number, discussionId: string, body: string): Promise<CreatedNote> {
      const url = `${baseUrl}/merge_requests/${mrIid}/discussions/${discussionId}/notes`;

      logger.info("Replying to discussion", { mrIid, discussionId });

      const response = await fetchWithRetry(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ body }),
      });

      if (response.status === 404) {
        throw new Error(`Resource not found: discussion ${discussionId} does not exist on MR !${mrIid}`);
      }
      if (!response.ok) {
        throw new Error(`Failed to reply to discussion: ${response.status} ${response.statusText}`);
      }

      const data = await response.json() as GitLabNote;
      return { id: data.id, body: data.body, author: data.author.name };
    },

    async updateDiscussionResolved(mrIid: number, discussionId: string, resolved: boolean): Promise<Discussion> {
      const url = `${baseUrl}/merge_requests/${mrIid}/discussions/${discussionId}`;

      logger.info("Updating discussion resolved status", { mrIid, discussionId, resolved });

      const response = await fetchWithRetry(url, {
        method: "PUT",
        headers,
        body: JSON.stringify({ resolved }),
      });

      if (response.status === 404) {
        throw new Error(`Resource not found: discussion ${discussionId} does not exist on MR !${mrIid}`);
      }
      if (!response.ok) {
        throw new Error(`Failed to update discussion: ${response.status} ${response.statusText}`);
      }

      const data = await response.json() as GitLabDiscussion;
      return {
        id: data.id,
        notes: data.notes.map((n) => ({
          id: n.id,
          author: n.author.name,
          body: n.body,
          created_at: n.created_at,
          resolved: n.resolved,
          position: n.position
            ? { file_path: n.position.new_path || n.position.old_path, new_line: n.position.new_line, old_line: n.position.old_line }
            : null,
        })),
      };
    },
  };

  return client;
}
