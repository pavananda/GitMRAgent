// src/index.ts
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

// src/config/config.ts
import { readFileSync } from "fs";

// src/config/schema.ts
var REQUIRED_CONFIG_KEYS = ["GITLAB_URL", "GITLAB_TOKEN", "GITLAB_PROJECT_PATH"];
var DEFAULT_POLL_INTERVAL_SECONDS = 300;
var ConfigError = class extends Error {
  constructor(missingKeys) {
    super(`Missing required configuration: ${missingKeys.join(", ")}`);
    this.missingKeys = missingKeys;
    this.name = "ConfigError";
  }
  missingKeys;
};

// src/config/config.ts
function loadConfig() {
  let fileConfig = {};
  const configFilePath = process.env.CONFIG_FILE_PATH;
  if (configFilePath) {
    try {
      const raw = readFileSync(configFilePath, "utf-8");
      fileConfig = JSON.parse(raw);
    } catch (err) {
      throw new Error(
        `Failed to read config file at "${configFilePath}": ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }
  const resolve = (key) => process.env[key] ?? fileConfig[key] ?? void 0;
  const gitlabUrl = resolve("GITLAB_URL");
  const gitlabToken = resolve("GITLAB_TOKEN");
  const gitlabProjectPath = resolve("GITLAB_PROJECT_PATH");
  const pollIntervalRaw = resolve("POLL_INTERVAL_SECONDS");
  const autoScheduleRaw = resolve("AUTO_SCHEDULE");
  const missingKeys = [];
  for (const key of REQUIRED_CONFIG_KEYS) {
    if (!resolve(key)) {
      missingKeys.push(key);
    }
  }
  if (missingKeys.length > 0) {
    throw new ConfigError(missingKeys);
  }
  const pollIntervalSeconds = pollIntervalRaw ? parseInt(pollIntervalRaw, 10) : DEFAULT_POLL_INTERVAL_SECONDS;
  return {
    gitlabUrl,
    gitlabToken,
    gitlabProjectPath,
    pollIntervalSeconds: Number.isNaN(pollIntervalSeconds) ? DEFAULT_POLL_INTERVAL_SECONDS : pollIntervalSeconds,
    autoSchedule: autoScheduleRaw?.toLowerCase() === "true"
  };
}

// src/logger/logger.ts
function writeLog(level, message, correlationId, context) {
  const entry = {
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    level,
    message,
    correlationId
  };
  if (context !== void 0) {
    entry.context = context;
  }
  process.stderr.write(JSON.stringify(entry) + "\n");
}
function createLogger(defaultCorrelationId) {
  const correlationId = defaultCorrelationId ?? "default";
  const logger = {
    info(message, context) {
      writeLog("INFO", message, correlationId, context);
    },
    warn(message, context) {
      writeLog("WARN", message, correlationId, context);
    },
    error(message, context) {
      writeLog("ERROR", message, correlationId, context);
    },
    withCorrelationId(id) {
      return createLogger(id);
    }
  };
  return logger;
}

// src/gitlab/rate-limiter.ts
var MAX_TOKENS = 10;
var REFILL_INTERVAL_MS = 1e3;
var PROACTIVE_SLOWDOWN_THRESHOLD = 100;
var PROACTIVE_DELAY_MS = 200;
function createRateLimiter(logger) {
  const log = logger ?? createLogger("rate-limiter");
  let tokens = MAX_TOKENS;
  let lastRefillTime = Date.now();
  let rateLimitRemaining = null;
  let pausedUntil = null;
  function refillTokens() {
    const now = Date.now();
    const elapsed = now - lastRefillTime;
    const tokensToAdd = Math.floor(elapsed / REFILL_INTERVAL_MS) * MAX_TOKENS;
    if (tokensToAdd > 0) {
      tokens = Math.min(MAX_TOKENS, tokens + tokensToAdd);
      lastRefillTime = now - elapsed % REFILL_INTERVAL_MS;
    }
  }
  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  const rateLimiter = {
    async acquire() {
      if (pausedUntil !== null) {
        const waitTime = pausedUntil - Date.now();
        if (waitTime > 0) {
          log.warn("Rate limiter paused, waiting before request", {
            waitMs: waitTime
          });
          await sleep(waitTime);
        }
        pausedUntil = null;
      }
      if (rateLimitRemaining !== null && rateLimitRemaining < PROACTIVE_SLOWDOWN_THRESHOLD) {
        log.warn("Rate limit remaining low, adding proactive delay", {
          remaining: rateLimitRemaining,
          delayMs: PROACTIVE_DELAY_MS
        });
        await sleep(PROACTIVE_DELAY_MS);
      }
      refillTokens();
      while (tokens < 1) {
        const waitTime = REFILL_INTERVAL_MS - (Date.now() - lastRefillTime);
        await sleep(Math.max(1, waitTime));
        refillTokens();
      }
      tokens -= 1;
    },
    updateFromHeaders(headers) {
      const remaining = headers.get("RateLimit-Remaining");
      if (remaining !== null) {
        const parsed = parseInt(remaining, 10);
        if (!isNaN(parsed)) {
          rateLimitRemaining = parsed;
        }
      }
    },
    async handleRateLimitResponse(retryAfterSeconds) {
      const waitMs = retryAfterSeconds * 1e3;
      pausedUntil = Date.now() + waitMs;
      log.warn("HTTP 429 received, pausing all requests", {
        retryAfterSeconds,
        waitMs,
        resumeAt: new Date(pausedUntil).toISOString()
      });
      await sleep(waitMs);
      pausedUntil = null;
    }
  };
  return rateLimiter;
}

// src/gitlab/paginator.ts
function createPaginator(rateLimiter) {
  return {
    async fetchAll(url, options) {
      const results = [];
      let nextPageUrl = buildFirstPageUrl(url);
      while (nextPageUrl !== null) {
        await rateLimiter.acquire();
        const response = await fetch(nextPageUrl, options);
        if (!response.ok) {
          throw new Error(
            `GitLab API request failed: ${response.status} ${response.statusText}`
          );
        }
        rateLimiter.updateFromHeaders(response.headers);
        const pageData = await response.json();
        results.push(...pageData);
        const nextPage = response.headers.get("x-next-page");
        if (nextPage && nextPage.trim() !== "") {
          nextPageUrl = buildPageUrl(url, nextPage);
        } else {
          nextPageUrl = null;
        }
      }
      return results;
    }
  };
}
function buildFirstPageUrl(url) {
  return appendOrReplaceParam(url, "per_page", "100");
}
function buildPageUrl(url, page) {
  const withPerPage = appendOrReplaceParam(url, "per_page", "100");
  return appendOrReplaceParam(withPerPage, "page", page);
}
function appendOrReplaceParam(url, key, value) {
  const urlObj = new URL(url);
  urlObj.searchParams.set(key, value);
  return urlObj.toString();
}

// src/gitlab/client.ts
var MAX_RETRIES = 3;
var INITIAL_BACKOFF_MS = 1e3;
var REBASE_POLL_INTERVAL_MS = 2e3;
var REBASE_TIMEOUT_MS = 12e4;
function createGitLabClient(config, logger) {
  const baseUrl = `${config.gitlabUrl}/api/v4/projects/${encodeURIComponent(config.gitlabProjectPath)}`;
  const headers = {
    "PRIVATE-TOKEN": config.gitlabToken,
    "Content-Type": "application/json"
  };
  const rateLimiter = createRateLimiter(logger);
  const paginator = createPaginator(rateLimiter);
  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  async function fetchWithRetry(url, options) {
    let lastError = null;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      await rateLimiter.acquire();
      try {
        const response = await fetch(url, options);
        rateLimiter.updateFromHeaders(response.headers);
        if (response.status === 429) {
          const retryAfter = response.headers.get("Retry-After");
          const retrySeconds = retryAfter ? parseInt(retryAfter, 10) : 60;
          const effectiveRetry = isNaN(retrySeconds) ? 60 : retrySeconds;
          logger.warn("Rate limited by GitLab API (HTTP 429)", {
            attempt,
            retryAfterSeconds: effectiveRetry,
            url
          });
          await rateLimiter.handleRateLimitResponse(effectiveRetry);
          continue;
        }
        if (response.status >= 500 && attempt < MAX_RETRIES) {
          const backoffMs = INITIAL_BACKOFF_MS * Math.pow(2, attempt);
          logger.warn("GitLab API server error, retrying", {
            status: response.status,
            attempt: attempt + 1,
            maxRetries: MAX_RETRIES,
            backoffMs,
            url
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
            url
          });
          await sleep(backoffMs);
        }
      }
    }
    throw lastError ?? new Error("Request failed after retries");
  }
  function mapGitLabMrToDomain(glMr) {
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
      diverged_commits_count: glMr.diverged_commits_count
    };
  }
  const client = {
    async listMergeRequests(state) {
      const url = `${baseUrl}/merge_requests?state=${state}`;
      logger.info("Fetching merge requests", { state, url });
      const glMergeRequests = await paginator.fetchAll(url, {
        headers
      });
      const mergeRequests = glMergeRequests.map(mapGitLabMrToDomain);
      logger.info("Fetched merge requests", { count: mergeRequests.length });
      return mergeRequests;
    },
    async getMergeRequestChanges(mrIid) {
      const url = `${baseUrl}/merge_requests/${mrIid}/changes`;
      logger.info("Fetching MR changes", { mrIid });
      const response = await fetchWithRetry(url, { headers });
      if (!response.ok) {
        throw new Error(
          `Failed to get MR changes: ${response.status} ${response.statusText}`
        );
      }
      const glChanges = await response.json();
      return {
        iid: glChanges.iid,
        changes: glChanges.changes.map((c) => ({
          old_path: c.old_path,
          new_path: c.new_path
        }))
      };
    },
    async rebaseMergeRequest(mrIid) {
      const url = `${baseUrl}/merge_requests/${mrIid}/rebase`;
      const startTime = Date.now();
      logger.info("Triggering rebase", { mrIid });
      const response = await fetchWithRetry(url, {
        method: "PUT",
        headers
      });
      if (!response.ok) {
        const duration_ms2 = Date.now() - startTime;
        const errorText = await response.text();
        logger.error("Rebase trigger failed", {
          mrIid,
          status: response.status,
          error: errorText
        });
        return {
          mrIid,
          success: false,
          error: `Rebase trigger failed: ${response.status} ${response.statusText}`,
          duration_ms: duration_ms2
        };
      }
      const pollUrl = `${baseUrl}/merge_requests/${mrIid}`;
      const deadline = Date.now() + REBASE_TIMEOUT_MS;
      while (Date.now() < deadline) {
        await sleep(REBASE_POLL_INTERVAL_MS);
        const pollResponse = await fetchWithRetry(pollUrl, { headers });
        if (!pollResponse.ok) {
          const duration_ms2 = Date.now() - startTime;
          logger.error("Rebase poll failed", {
            mrIid,
            status: pollResponse.status
          });
          return {
            mrIid,
            success: false,
            error: `Rebase poll failed: ${pollResponse.status} ${pollResponse.statusText}`,
            duration_ms: duration_ms2
          };
        }
        const mrData = await pollResponse.json();
        if (!mrData.rebase_in_progress) {
          const duration_ms2 = Date.now() - startTime;
          if (mrData.merge_error) {
            logger.warn("Rebase completed with error", {
              mrIid,
              mergeError: mrData.merge_error,
              duration_ms: duration_ms2
            });
            return {
              mrIid,
              success: false,
              error: mrData.merge_error,
              duration_ms: duration_ms2
            };
          }
          logger.info("Rebase completed successfully", { mrIid, duration_ms: duration_ms2 });
          return {
            mrIid,
            success: true,
            duration_ms: duration_ms2
          };
        }
      }
      const duration_ms = Date.now() - startTime;
      logger.warn("Rebase timed out", { mrIid, timeoutMs: REBASE_TIMEOUT_MS, duration_ms });
      return {
        mrIid,
        success: false,
        error: `Rebase timed out after ${REBASE_TIMEOUT_MS}ms`,
        duration_ms
      };
    },
    async getMergeRequest(mrIid) {
      const url = `${baseUrl}/merge_requests/${mrIid}`;
      logger.info("Fetching merge request", { mrIid });
      const response = await fetchWithRetry(url, { headers });
      if (!response.ok) {
        throw new Error(
          `Failed to get MR: ${response.status} ${response.statusText}`
        );
      }
      const glMr = await response.json();
      return mapGitLabMrToDomain(glMr);
    },
    async validateConnection() {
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
          statusText: response.statusText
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
    async getMergeRequestDiff(mrIid) {
      const url = `${baseUrl}/merge_requests/${mrIid}/changes`;
      logger.info("Fetching MR diff", { mrIid });
      const response = await fetchWithRetry(url, { headers });
      if (!response.ok) {
        throw new Error(`Failed to get MR diff: ${response.status} ${response.statusText}`);
      }
      const glDiff = await response.json();
      const changes = glDiff.changes.map((c) => ({
        old_path: c.old_path,
        new_path: c.new_path,
        diff: c.diff,
        new_file: c.new_file,
        renamed_file: c.renamed_file,
        deleted_file: c.deleted_file
      }));
      const diff_refs = {
        base_sha: glDiff.diff_refs.base_sha,
        head_sha: glDiff.diff_refs.head_sha,
        start_sha: glDiff.diff_refs.start_sha
      };
      return { iid: glDiff.iid, diff_refs, changes, truncated: false };
    },
    async createMrDiscussion(mrIid, params) {
      const url = `${baseUrl}/merge_requests/${mrIid}/discussions`;
      logger.info("Creating MR discussion", { mrIid });
      const response = await fetchWithRetry(url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          body: params.body,
          position: params.position
        })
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
      const data = await response.json();
      return {
        id: data.id,
        notes: data.notes.map((n) => ({ id: n.id, body: n.body, author: n.author.name }))
      };
    },
    async createMrNote(mrIid, body) {
      const url = `${baseUrl}/merge_requests/${mrIid}/notes`;
      logger.info("Creating MR note", { mrIid });
      const response = await fetchWithRetry(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ body })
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
      const data = await response.json();
      return { id: data.id, body: data.body, author: data.author.name };
    },
    async listMrDiscussions(mrIid) {
      const url = `${baseUrl}/merge_requests/${mrIid}/discussions`;
      logger.info("Fetching MR discussions", { mrIid });
      const glDiscussions = await paginator.fetchAll(url, { headers });
      return glDiscussions.map((d) => ({
        id: d.id,
        notes: d.notes.map((n) => ({
          id: n.id,
          author: n.author.name,
          body: n.body,
          created_at: n.created_at,
          resolved: n.resolved,
          position: n.position ? { file_path: n.position.new_path || n.position.old_path, new_line: n.position.new_line, old_line: n.position.old_line } : null
        }))
      }));
    },
    async createDiscussionNote(mrIid, discussionId, body) {
      const url = `${baseUrl}/merge_requests/${mrIid}/discussions/${discussionId}/notes`;
      logger.info("Replying to discussion", { mrIid, discussionId });
      const response = await fetchWithRetry(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ body })
      });
      if (response.status === 404) {
        throw new Error(`Resource not found: discussion ${discussionId} does not exist on MR !${mrIid}`);
      }
      if (!response.ok) {
        throw new Error(`Failed to reply to discussion: ${response.status} ${response.statusText}`);
      }
      const data = await response.json();
      return { id: data.id, body: data.body, author: data.author.name };
    },
    async updateDiscussionResolved(mrIid, discussionId, resolved) {
      const url = `${baseUrl}/merge_requests/${mrIid}/discussions/${discussionId}`;
      logger.info("Updating discussion resolved status", { mrIid, discussionId, resolved });
      const response = await fetchWithRetry(url, {
        method: "PUT",
        headers,
        body: JSON.stringify({ resolved })
      });
      if (response.status === 404) {
        throw new Error(`Resource not found: discussion ${discussionId} does not exist on MR !${mrIid}`);
      }
      if (!response.ok) {
        throw new Error(`Failed to update discussion: ${response.status} ${response.statusText}`);
      }
      const data = await response.json();
      return {
        id: data.id,
        notes: data.notes.map((n) => ({
          id: n.id,
          author: n.author.name,
          body: n.body,
          created_at: n.created_at,
          resolved: n.resolved,
          position: n.position ? { file_path: n.position.new_path || n.position.old_path, new_line: n.position.new_line, old_line: n.position.old_line } : null
        }))
      };
    }
  };
  return client;
}

// src/workflow/discovery.ts
function isDraft(mr) {
  if (mr.draft === true) {
    return true;
  }
  if (mr.work_in_progress === true) {
    return true;
  }
  const titleLower = mr.title.toLowerCase();
  if (titleLower.startsWith("draft:")) {
    return true;
  }
  if (titleLower.startsWith("wip:")) {
    return true;
  }
  return false;
}
async function discoverEligibleMRs(client, logger) {
  const allMRs = await client.listMergeRequests("opened");
  const eligible = [];
  const drafts = [];
  for (const mr of allMRs) {
    if (isDraft(mr)) {
      const reason = getDraftReason(mr);
      logger.info("Excluding draft MR", { mrIid: mr.iid, reason });
      drafts.push(mr);
    } else {
      eligible.push(mr);
    }
  }
  logger.info("Discovery complete", {
    total: allMRs.length,
    eligible: eligible.length,
    drafts: drafts.length
  });
  return { eligible, drafts };
}
function getDraftReason(mr) {
  if (mr.draft === true) {
    return "draft field is true";
  }
  if (mr.work_in_progress === true) {
    return "work_in_progress field is true";
  }
  const titleLower = mr.title.toLowerCase();
  if (titleLower.startsWith("draft:")) {
    return 'title starts with "Draft:"';
  }
  if (titleLower.startsWith("wip:")) {
    return 'title starts with "WIP:"';
  }
  return "unknown";
}

// src/workflow/conflict-detector.ts
function filterTargetBranchConflicts(mrs) {
  const nonConflicted = [];
  const conflicted = [];
  for (const mr of mrs) {
    if (mr.has_conflicts === true) {
      conflicted.push({ mr, reason: "has_conflicts" });
    } else if (mr.merge_status === "cannot_be_merged") {
      conflicted.push({ mr, reason: "merge_status_cannot_be_merged" });
    } else {
      nonConflicted.push(mr);
    }
  }
  return { nonConflicted, conflicted };
}
async function detectPairwiseConflicts(mrs, client, logger) {
  const pairwiseWarnings = [];
  const branchGroups = /* @__PURE__ */ new Map();
  for (const mr of mrs) {
    const group = branchGroups.get(mr.target_branch) ?? [];
    group.push(mr);
    branchGroups.set(mr.target_branch, group);
  }
  for (const [branch, group] of branchGroups) {
    if (group.length < 2) {
      continue;
    }
    const changesMap = /* @__PURE__ */ new Map();
    for (const mr of group) {
      try {
        const changes = await client.getMergeRequestChanges(mr.iid);
        const filePaths = /* @__PURE__ */ new Set();
        for (const change of changes.changes) {
          filePaths.add(change.old_path);
          filePaths.add(change.new_path);
        }
        changesMap.set(mr.iid, filePaths);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.warn("Failed to fetch changes for MR, skipping pairwise check", {
          mrIid: mr.iid,
          error: message
        });
      }
    }
    const groupMrs = group.filter((mr) => changesMap.has(mr.iid));
    for (let i = 0; i < groupMrs.length; i++) {
      for (let j = i + 1; j < groupMrs.length; j++) {
        const mrA = groupMrs[i];
        const mrB = groupMrs[j];
        const filesA = changesMap.get(mrA.iid);
        const filesB = changesMap.get(mrB.iid);
        const overlapping = [];
        for (const file of filesA) {
          if (filesB.has(file)) {
            overlapping.push(file);
          }
        }
        if (overlapping.length > 0) {
          pairwiseWarnings.push({
            mrIids: [mrA.iid, mrB.iid],
            overlappingFiles: overlapping.sort()
          });
          logger.info("Pairwise overlap warning", {
            mrIids: [mrA.iid, mrB.iid],
            targetBranch: branch,
            overlappingFiles: overlapping.sort()
          });
        }
      }
    }
  }
  const eligible = mrs;
  return { eligible, pairwiseWarnings };
}
async function analyzeConflicts(mrs, client, logger) {
  const { nonConflicted, conflicted } = filterTargetBranchConflicts(mrs);
  const targetBranchConflicts = conflicted.map((c) => ({
    mrIid: c.mr.iid,
    reason: c.reason
  }));
  const { eligible, pairwiseWarnings } = await detectPairwiseConflicts(
    nonConflicted,
    client,
    logger
  );
  return {
    targetBranchConflicts,
    pairwiseWarnings,
    eligible
  };
}

// src/workflow/rebase-executor.ts
async function rebaseAll(mrs, client, logger) {
  const results = [];
  let rebased = 0;
  let failed = 0;
  logger.info("Starting sequential rebase processing", { totalMRs: mrs.length });
  for (const mr of mrs) {
    const freshMr = await client.getMergeRequest(mr.iid);
    if (freshMr.diverged_commits_count !== void 0 && freshMr.diverged_commits_count === 0) {
      logger.info("Skipping rebase \u2014 MR is already up-to-date with target branch", {
        mrIid: mr.iid,
        diverged_commits_count: 0
      });
      results.push({
        mrIid: mr.iid,
        success: true,
        duration_ms: 0,
        error: "Skipped: already up-to-date"
      });
      continue;
    }
    const result = await rebaseSingle(mr.iid, client, logger);
    results.push(result);
    if (result.success) {
      rebased++;
    } else {
      failed++;
    }
  }
  logger.info("Rebase processing complete", { rebased, failed, total: mrs.length });
  return { results, rebased, failed };
}
async function rebaseSingle(mrIid, client, logger) {
  logger.info("Rebasing MR", { mrIid, startedAt: (/* @__PURE__ */ new Date()).toISOString() });
  const result = await client.rebaseMergeRequest(mrIid);
  if (result.success) {
    logger.info("Rebase succeeded", {
      mrIid,
      duration_ms: result.duration_ms,
      completedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    try {
      await client.createMrNote(
        mrIid,
        `\u2705 **Rebased by Auto-Rebase Agent** in ${(result.duration_ms / 1e3).toFixed(1)}s`
      );
    } catch (commentError) {
      const msg = commentError instanceof Error ? commentError.message : String(commentError);
      logger.warn("Failed to post rebase comment on MR", { mrIid, error: msg });
    }
  } else {
    logger.error("Rebase failed", {
      mrIid,
      error: result.error,
      duration_ms: result.duration_ms
    });
  }
  return result;
}

// src/workflow/engine.ts
import { randomUUID } from "crypto";
async function runCycle(client, logger) {
  const correlationId = randomUUID();
  const cycleLogger = logger.withCorrelationId(correlationId);
  const timestamp = (/* @__PURE__ */ new Date()).toISOString();
  cycleLogger.info("Rebase cycle started", { correlationId });
  const { eligible: nonDraftMRs, drafts } = await discoverEligibleMRs(client, cycleLogger);
  const totalMRs = nonDraftMRs.length + drafts.length;
  const skippedDraft = drafts.length;
  const { nonConflicted, conflicted } = filterTargetBranchConflicts(nonDraftMRs);
  const skippedConflict = conflicted.length;
  for (const { mr, reason } of conflicted) {
    cycleLogger.info("Skipping conflicted MR", { mrIid: mr.iid, reason });
  }
  const { eligible, pairwiseWarnings } = await detectPairwiseConflicts(
    nonConflicted,
    client,
    cycleLogger
  );
  const skippedPairwise = nonConflicted.length - eligible.length;
  const report = await rebaseAll(eligible, client, cycleLogger);
  const result = {
    correlationId,
    timestamp,
    totalMRs,
    skippedDraft,
    skippedConflict,
    skippedPairwise,
    rebased: report.rebased,
    failed: report.failed
  };
  cycleLogger.info("Rebase cycle completed", {
    totalMRs: result.totalMRs,
    skippedDraft: result.skippedDraft,
    skippedConflict: result.skippedConflict,
    skippedPairwise: result.skippedPairwise,
    rebased: result.rebased,
    failed: result.failed
  });
  return result;
}

// src/scheduler/scheduler.ts
function createScheduler(client, logger, pollIntervalSeconds) {
  let intervalHandle = null;
  let running = false;
  let cycleInProgress = false;
  let lastCycleTime = null;
  let nextScheduledCycle = null;
  function computeNextCycleTime() {
    return new Date(Date.now() + pollIntervalSeconds * 1e3).toISOString();
  }
  async function executeCycle() {
    if (cycleInProgress) {
      logger.warn("Skipping scheduled cycle \u2014 previous cycle still in progress");
      return null;
    }
    cycleInProgress = true;
    try {
      const result = await runCycle(client, logger);
      lastCycleTime = (/* @__PURE__ */ new Date()).toISOString();
      nextScheduledCycle = running ? computeNextCycleTime() : null;
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error("Cycle execution failed", { error: message });
      lastCycleTime = (/* @__PURE__ */ new Date()).toISOString();
      nextScheduledCycle = running ? computeNextCycleTime() : null;
      return null;
    } finally {
      cycleInProgress = false;
    }
  }
  const scheduler = {
    start() {
      if (running) {
        logger.warn("Scheduler already running");
        return;
      }
      running = true;
      nextScheduledCycle = computeNextCycleTime();
      logger.info("Scheduler started", { pollIntervalSeconds });
      intervalHandle = setInterval(() => {
        executeCycle().catch((err) => {
          const message = err instanceof Error ? err.message : String(err);
          logger.error("Unhandled error in scheduled cycle", { error: message });
        });
      }, pollIntervalSeconds * 1e3);
    },
    stop() {
      if (!running) {
        logger.warn("Scheduler not running");
        return;
      }
      running = false;
      nextScheduledCycle = null;
      if (intervalHandle !== null) {
        clearInterval(intervalHandle);
        intervalHandle = null;
      }
      logger.info("Scheduler stopped");
    },
    async triggerNow() {
      logger.info("Manual cycle trigger requested");
      if (cycleInProgress) {
        throw new Error("A cycle is already in progress. Please wait for it to complete.");
      }
      const result = await executeCycle();
      if (!result) {
        throw new Error("Cycle execution failed");
      }
      return result;
    },
    isRunning() {
      return running;
    },
    getStatus() {
      return {
        lastCycleTime,
        nextScheduledCycle,
        isRunning: running,
        cycleInProgress
      };
    }
  };
  return scheduler;
}

// src/tools/list-merge-requests.ts
async function listMergeRequests(client, logger) {
  logger.info("Tool invoked: list_merge_requests");
  const allMRs = await client.listMergeRequests("opened");
  const mergeRequests = allMRs.map((mr) => {
    let conflictStatus;
    if (mr.has_conflicts) {
      conflictStatus = "conflicted";
    } else if (mr.merge_status === "cannot_be_merged") {
      conflictStatus = "cannot_be_merged";
    } else {
      conflictStatus = "non-conflicted";
    }
    return {
      ...mr,
      isDraft: isDraft(mr),
      conflictStatus
    };
  });
  logger.info("list_merge_requests complete", { count: mergeRequests.length });
  return { mergeRequests };
}

// src/tools/check-conflicts.ts
async function checkConflicts(client, logger) {
  logger.info("Tool invoked: check_conflicts");
  const { eligible: nonDraftMRs } = await discoverEligibleMRs(client, logger);
  const analysis = await analyzeConflicts(nonDraftMRs, client, logger);
  logger.info("check_conflicts complete", {
    targetBranchConflicts: analysis.targetBranchConflicts.length,
    pairwiseWarnings: analysis.pairwiseWarnings.length,
    eligible: analysis.eligible.length
  });
  return { analysis };
}

// src/tools/trigger-rebase-cycle.ts
async function triggerRebaseCycle(scheduler, logger) {
  logger.info("Tool invoked: trigger_rebase_cycle");
  const result = await scheduler.triggerNow();
  logger.info("trigger_rebase_cycle complete", {
    correlationId: result.correlationId,
    rebased: result.rebased,
    failed: result.failed
  });
  return { result };
}

// src/tools/rebase-single-mr.ts
async function rebaseSingleMr(input, client, logger) {
  logger.info("Tool invoked: rebase_single_mr", { mrIid: input.mrIid });
  if (input.mrIid === null || input.mrIid === void 0 || typeof input.mrIid !== "number" || !Number.isInteger(input.mrIid) || input.mrIid <= 0) {
    throw new Error("Invalid input: mrIid must be a positive integer");
  }
  const mr = await client.getMergeRequest(input.mrIid);
  if (isDraft(mr)) {
    return {
      result: {
        mrIid: input.mrIid,
        success: false,
        error: "Cannot rebase: MR is a draft",
        duration_ms: 0
      }
    };
  }
  if (mr.has_conflicts) {
    return {
      result: {
        mrIid: input.mrIid,
        success: false,
        error: "Cannot rebase: MR has conflicts with target branch",
        duration_ms: 0
      }
    };
  }
  if (mr.merge_status === "cannot_be_merged") {
    return {
      result: {
        mrIid: input.mrIid,
        success: false,
        error: "Cannot rebase: MR merge status is 'cannot_be_merged'",
        duration_ms: 0
      }
    };
  }
  const result = await rebaseSingle(input.mrIid, client, logger);
  return { result };
}

// src/tools/get-status.ts
function getStatus(scheduler, logger) {
  logger.info("Tool invoked: get_status");
  const status = scheduler.getStatus();
  return { status };
}

// src/tools/get-mr-diff.ts
var MAX_DIFF_SIZE_BYTES = 1e6;
async function getMrDiff(input, client, logger) {
  logger.info("Tool invoked: get_mr_diff", { mrIid: input.mrIid });
  if (!Number.isInteger(input.mrIid) || input.mrIid <= 0) {
    throw new Error("Invalid input: mrIid must be a positive integer");
  }
  const diff = await client.getMergeRequestDiff(input.mrIid);
  const totalSize = diff.changes.reduce((sum, f) => sum + (f.diff?.length ?? 0), 0);
  if (totalSize > MAX_DIFF_SIZE_BYTES) {
    let remaining = MAX_DIFF_SIZE_BYTES;
    const truncatedChanges = diff.changes.map((f) => {
      if (remaining <= 0) {
        return { ...f, diff: "[truncated]" };
      }
      if (f.diff.length <= remaining) {
        remaining -= f.diff.length;
        return f;
      }
      const truncated = f.diff.substring(0, remaining) + "\n[truncated]";
      remaining = 0;
      return { ...f, diff: truncated };
    });
    return {
      diff: { ...diff, changes: truncatedChanges, truncated: true },
      warning: `Diff content exceeded 1 MB (${totalSize} bytes). Output has been truncated.`
    };
  }
  return { diff };
}

// src/tools/get-mr-diff-summary.ts
function countDiffLines(diff) {
  let added = 0;
  let removed = 0;
  const lines = diff.split("\n");
  for (const line of lines) {
    if (line.startsWith("+++")) continue;
    if (line.startsWith("---")) continue;
    if (line.startsWith("+")) added++;
    else if (line.startsWith("-")) removed++;
  }
  return { added, removed };
}
async function getMrDiffSummary(input, client, logger) {
  logger.info("Tool invoked: get_mr_diff_summary", { mrIid: input.mrIid });
  if (!Number.isInteger(input.mrIid) || input.mrIid <= 0) {
    throw new Error("Invalid input: mrIid must be a positive integer");
  }
  const diff = await client.getMergeRequestDiff(input.mrIid);
  const files = diff.changes.map((f) => {
    let change_type;
    if (f.new_file) change_type = "added";
    else if (f.deleted_file) change_type = "deleted";
    else if (f.renamed_file) change_type = "renamed";
    else change_type = "modified";
    const { added, removed } = countDiffLines(f.diff || "");
    return {
      file_path: f.new_path || f.old_path,
      change_type,
      lines_added: added,
      lines_removed: removed
    };
  });
  const summary = {
    iid: input.mrIid,
    files,
    total_files_changed: files.length,
    total_lines_added: files.reduce((sum, f) => sum + f.lines_added, 0),
    total_lines_removed: files.reduce((sum, f) => sum + f.lines_removed, 0)
  };
  return { summary };
}

// src/tools/post-mr-inline-comment.ts
async function postMrInlineComment(input, client, logger) {
  logger.info("Tool invoked: post_mr_inline_comment", { mrIid: input.mrIid, filePath: input.filePath, line: input.line });
  if (!Number.isInteger(input.mrIid) || input.mrIid <= 0) {
    throw new Error("Invalid input: mrIid must be a positive integer");
  }
  if (!input.filePath || input.filePath.trim().length === 0) {
    throw new Error("Invalid input: filePath must be a non-empty string");
  }
  if (!Number.isInteger(input.line) || input.line <= 0) {
    throw new Error("Invalid input: line must be a positive integer");
  }
  if (input.lineType !== "new" && input.lineType !== "old") {
    throw new Error('Invalid input: lineType must be "new" or "old"');
  }
  if (!input.body || input.body.trim().length === 0) {
    throw new Error("Invalid input: comment body must be a non-empty string");
  }
  if (input.body.length > 1e6) {
    throw new Error("Invalid input: comment body exceeds maximum length of 1,000,000 characters");
  }
  const diff = await client.getMergeRequestDiff(input.mrIid);
  const params = {
    body: input.body,
    position: {
      position_type: "text",
      base_sha: diff.diff_refs.base_sha,
      head_sha: diff.diff_refs.head_sha,
      start_sha: diff.diff_refs.start_sha,
      new_path: input.filePath,
      old_path: input.filePath,
      new_line: input.lineType === "new" ? input.line : null,
      old_line: input.lineType === "old" ? input.line : null
    }
  };
  const result = await client.createMrDiscussion(input.mrIid, params);
  return {
    discussionId: result.id,
    noteId: result.notes[0]?.id ?? 0
  };
}

// src/tools/post-mr-comment.ts
async function postMrComment(input, client, logger) {
  logger.info("Tool invoked: post_mr_comment", { mrIid: input.mrIid });
  if (!Number.isInteger(input.mrIid) || input.mrIid <= 0) {
    throw new Error("Invalid input: mrIid must be a positive integer");
  }
  if (!input.body || input.body.trim().length === 0) {
    throw new Error("Invalid input: comment body must be a non-empty string");
  }
  if (input.body.length > 1e6) {
    throw new Error("Invalid input: comment body exceeds maximum length of 1,000,000 characters");
  }
  const result = await client.createMrNote(input.mrIid, input.body);
  return {
    noteId: result.id,
    message: "Comment posted successfully"
  };
}

// src/tools/get-mr-discussions.ts
async function getMrDiscussions(input, client, logger) {
  logger.info("Tool invoked: get_mr_discussions", { mrIid: input.mrIid });
  if (!Number.isInteger(input.mrIid) || input.mrIid <= 0) {
    throw new Error("Invalid input: mrIid must be a positive integer");
  }
  const discussions = await client.listMrDiscussions(input.mrIid);
  return { discussions };
}

// src/tools/reply-to-mr-discussion.ts
async function replyToMrDiscussion(input, client, logger) {
  logger.info("Tool invoked: reply_to_mr_discussion", { mrIid: input.mrIid, discussionId: input.discussionId });
  if (!Number.isInteger(input.mrIid) || input.mrIid <= 0) {
    throw new Error("Invalid input: mrIid must be a positive integer");
  }
  if (!input.discussionId || input.discussionId.trim().length === 0) {
    throw new Error("Invalid input: discussionId must be a non-empty string");
  }
  if (!input.body || input.body.trim().length === 0) {
    throw new Error("Invalid input: comment body must be a non-empty string");
  }
  if (input.body.length > 1e6) {
    throw new Error("Invalid input: comment body exceeds maximum length of 1,000,000 characters");
  }
  const result = await client.createDiscussionNote(input.mrIid, input.discussionId, input.body);
  return { noteId: result.id };
}

// src/tools/resolve-mr-discussion.ts
async function resolveMrDiscussion(input, client, logger) {
  logger.info("Tool invoked: resolve_mr_discussion", { mrIid: input.mrIid, discussionId: input.discussionId, resolved: input.resolved });
  if (!Number.isInteger(input.mrIid) || input.mrIid <= 0) {
    throw new Error("Invalid input: mrIid must be a positive integer");
  }
  if (!input.discussionId || input.discussionId.trim().length === 0) {
    throw new Error("Invalid input: discussionId must be a non-empty string");
  }
  if (typeof input.resolved !== "boolean") {
    throw new Error("Invalid input: resolved must be a boolean");
  }
  const discussion = await client.updateDiscussionResolved(input.mrIid, input.discussionId, input.resolved);
  return { discussion };
}

// src/index.ts
async function main() {
  const logger = createLogger("startup");
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error("Failed to load configuration", { error: message });
    process.exit(1);
  }
  const client = createGitLabClient(config, logger);
  logger.info("Validating GitLab connection...");
  const connected = await client.validateConnection();
  if (!connected) {
    logger.error("Failed to connect to GitLab. Check GITLAB_URL and GITLAB_TOKEN.");
    process.exit(1);
  }
  logger.info("GitLab connection validated successfully");
  const scheduler = createScheduler(client, logger, config.pollIntervalSeconds);
  const server = new McpServer({
    name: "auto-rebase-agent",
    version: "1.0.0"
  });
  server.tool(
    "list_merge_requests",
    "Returns all open Merge Requests with their conflict status",
    {},
    async () => {
      try {
        const output = await listMergeRequests(client, logger);
        return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
      }
    }
  );
  server.tool(
    "check_conflicts",
    "Evaluates pairwise conflicts for all open Merge Requests and returns the analysis",
    {},
    async () => {
      try {
        const output = await checkConflicts(client, logger);
        return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
      }
    }
  );
  server.tool(
    "trigger_rebase_cycle",
    "Manually initiates a full check-and-rebase cycle",
    {},
    async () => {
      try {
        const output = await triggerRebaseCycle(scheduler, logger);
        return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
      }
    }
  );
  server.tool(
    "rebase_single_mr",
    "Accepts a Merge Request IID and rebases it if non-conflicting",
    { mrIid: z.number().int().positive().describe("The IID of the Merge Request to rebase") },
    async ({ mrIid }) => {
      try {
        const output = await rebaseSingleMr({ mrIid }, client, logger);
        return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
      }
    }
  );
  server.tool(
    "get_status",
    "Returns the current agent state (last cycle time, next scheduled cycle, active operations)",
    {},
    async () => {
      try {
        const output = getStatus(scheduler, logger);
        return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
      }
    }
  );
  server.tool(
    "get_mr_diff",
    "Returns the full diff content for a Merge Request",
    { mrIid: z.number().int().positive().describe("The IID of the Merge Request") },
    async ({ mrIid }) => {
      try {
        const output = await getMrDiff({ mrIid }, client, logger);
        return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
      }
    }
  );
  server.tool(
    "get_mr_diff_summary",
    "Returns a summary of changed files in a Merge Request with line counts",
    { mrIid: z.number().int().positive().describe("The IID of the Merge Request") },
    async ({ mrIid }) => {
      try {
        const output = await getMrDiffSummary({ mrIid }, client, logger);
        return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
      }
    }
  );
  server.tool(
    "post_mr_inline_comment",
    "Posts an inline comment on a specific file and line in a Merge Request diff",
    {
      mrIid: z.number().int().positive().describe("The IID of the Merge Request"),
      filePath: z.string().min(1).describe("The file path to comment on"),
      line: z.number().int().positive().describe("The line number to comment on"),
      lineType: z.enum(["new", "old"]).describe("Whether the line is in the new or old version"),
      body: z.string().min(1).max(1e6).describe("The comment body (supports Markdown)")
    },
    async ({ mrIid, filePath, line, lineType, body }) => {
      try {
        const output = await postMrInlineComment({ mrIid, filePath, line, lineType, body }, client, logger);
        return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
      }
    }
  );
  server.tool(
    "post_mr_comment",
    "Posts a general discussion comment on a Merge Request",
    {
      mrIid: z.number().int().positive().describe("The IID of the Merge Request"),
      body: z.string().min(1).max(1e6).describe("The comment body (supports Markdown)")
    },
    async ({ mrIid, body }) => {
      try {
        const output = await postMrComment({ mrIid, body }, client, logger);
        return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
      }
    }
  );
  server.tool(
    "get_mr_discussions",
    "Fetches all existing discussions on a Merge Request",
    { mrIid: z.number().int().positive().describe("The IID of the Merge Request") },
    async ({ mrIid }) => {
      try {
        const output = await getMrDiscussions({ mrIid }, client, logger);
        return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
      }
    }
  );
  server.tool(
    "reply_to_mr_discussion",
    "Replies to an existing discussion thread on a Merge Request",
    {
      mrIid: z.number().int().positive().describe("The IID of the Merge Request"),
      discussionId: z.string().min(1).describe("The ID of the discussion to reply to"),
      body: z.string().min(1).max(1e6).describe("The reply body (supports Markdown)")
    },
    async ({ mrIid, discussionId, body }) => {
      try {
        const output = await replyToMrDiscussion({ mrIid, discussionId, body }, client, logger);
        return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
      }
    }
  );
  server.tool(
    "resolve_mr_discussion",
    "Resolves or unresolves a discussion thread on a Merge Request",
    {
      mrIid: z.number().int().positive().describe("The IID of the Merge Request"),
      discussionId: z.string().min(1).describe("The ID of the discussion"),
      resolved: z.boolean().describe("true to resolve, false to unresolve")
    },
    async ({ mrIid, discussionId, resolved }) => {
      try {
        const output = await resolveMrDiscussion({ mrIid, discussionId, resolved }, client, logger);
        return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
      }
    }
  );
  const transport = new StdioServerTransport();
  await server.connect(transport);
  logger.info("MCP server started (manual mode)", {
    gitlabUrl: config.gitlabUrl,
    projectPath: config.gitlabProjectPath
  });
}
main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
//# sourceMappingURL=index.js.map