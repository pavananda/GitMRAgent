# Implementation Plan:

## Overview

Tasks for implementing the Auto-Rebase Agent — a TypeScript MCP server that automatically discovers and rebases eligible GitLab Merge Requests.

## Tasks

- [x] 1. Initialize Node.js project with `package.json`, TypeScript config (`tsconfig.json`), `tsup` build config, and install dependencies (`@modelcontextprotocol/sdk`, `typescript`, `tsup`, `vitest`, `fast-check`, `@types/node`)
- [x] 2. Create project directory structure (`src/config/`, `src/gitlab/`, `src/workflow/`, `src/scheduler/`, `src/tools/`, `src/logger/`, `src/types/`)
- [x] 3. Implement `src/types/index.ts` with shared domain types (`MergeRequest`, `MergeRequestChanges`, `RebaseResult`, `CycleResult`, `ConflictAnalysis`, `AgentStatus`, `LogEntry`)
- [x] 4. Implement `src/config/schema.ts` with configuration type definitions and required field constants
- [x] 5. Implement `src/config/config.ts` — load config from environment variables and optional config file, with env var precedence and validation of required fields (`GITLAB_URL`, `GITLAB_TOKEN`, `GITLAB_PROJECT_PATH`)
- [x] 6. [PBT] Write property test: for any config key present in both env vars and config file, resolved value equals env var value (Property 5: Configuration Precedence)
- [x] 7. [PBT] Write property test: for any subset of required config keys missing at least one, config loader returns error listing all missing keys (Property 6: Configuration Validation Completeness)
- [x] 8. Implement `src/logger/logger.ts` — structured JSON logger with correlation ID support, severity levels (INFO, WARN, ERROR), and stdout output
- [x] 9. [PBT] Write property test: every log entry is valid JSON containing required fields — timestamp, level, message, correlationId (Property 8: Structured Log Validity)
- [x] 10. Implement `src/gitlab/types.ts` with GitLab API response types (`GitLabMergeRequest`, `GitLabMergeRequestChanges`, `GitLabRebaseResponse`)
- [x] 11. Implement `src/gitlab/rate-limiter.ts` — token bucket rate limiter allowing max 10 requests per second, with proactive slowdown when `RateLimit-Remaining` < 100
- [x] 12. [PBT] Write property test: in any 1-second window, rate limiter permits at most 10 requests (Property 7: Rate Limiter Throughput Bound)
- [x] 13. Implement `src/gitlab/paginator.ts` — generic pagination helper that follows GitLab `x-next-page` headers to retrieve all pages
- [x] 14. Implement `src/gitlab/client.ts` — GitLab API client with authentication (`PRIVATE-TOKEN` header), retry logic (3 retries, exponential backoff), HTTP 429 handling (respect `Retry-After`), and pagination support
- [x] 15. Implement `src/workflow/discovery.ts` — retrieve all open MRs and filter out drafts. Draft detection: `draft === true` OR `work_in_progress === true` OR title starts with "Draft:" or "WIP:" (case-insensitive)
- [x] 16. [PBT] Write property test: after draft filtering, output contains no MR where draft is true, work_in_progress is true, or title starts with "Draft:"/"WIP:" (Property 1: Draft Filtering Completeness)
- [x] 17. Implement `src/workflow/conflict-detector.ts` — Phase 1: exclude MRs with `has_conflicts === true` or `merge_status === "cannot_be_merged"`. Phase 2: pairwise conflict detection via file-path overlap for MRs targeting the same branch
- [x] 18. [PBT] Write property test: after conflict filtering, output contains no MR with `has_conflicts === true` or `merge_status === "cannot_be_merged"` (Property 2: Conflict Exclusion Completeness)
- [x] 19. [PBT] Write property test: pairwise conflict detection is symmetric — if A conflicts with B, then B conflicts with A (Property 3: Pairwise Conflict Symmetry)
- [x] 20. [PBT] Write property test: for any two MRs targeting the same branch sharing at least one modified file, both are excluded from rebase queue (Property 4: Pairwise Conflict Detection Correctness)
- [x] 21. Implement `src/workflow/rebase-executor.ts` — trigger rebase via `PUT /projects/:id/merge_requests/:iid/rebase`, poll status until complete or 120s timeout, process MRs sequentially, log success/failure
- [x] 22. [PBT] Write property test: rebase executor processes MRs sequentially — no two rebase operations overlap in time (Property 10: Sequential Rebase Processing)
- [x] 23. Implement `src/workflow/engine.ts` — orchestrate full cycle: discover MRs → filter drafts → detect conflicts (single + pairwise) → rebase eligible MRs → produce cycle summary
- [x] 24. [PBT] Write property test: cycle summary counts are accurate — total = skipped_draft + skipped_conflict + skipped_pairwise + rebased + failed (Property 9: Cycle Summary Accuracy)
- [x] 25. Implement `src/scheduler/scheduler.ts` — interval-based scheduling with configurable period (default 300s), concurrency guard (skip if cycle in progress), manual trigger support, and start/stop lifecycle
- [x] 26. Implement `src/tools/list-merge-requests.ts` — returns all open MRs with their conflict status
- [x] 27. Implement `src/tools/check-conflicts.ts` — evaluates pairwise conflicts and returns analysis
- [x] 28. Implement `src/tools/trigger-rebase-cycle.ts` — manually initiates a full check-and-rebase cycle
- [x] 29. Implement `src/tools/rebase-single-mr.ts` — accepts MR IID and rebases if non-conflicting
- [x] 30. Implement `src/tools/get-status.ts` — returns current agent state (last cycle time, next scheduled cycle, active operations)
- [x] 31. [PBT] Write property test: for any invalid tool input (wrong types, missing fields, out-of-range values), tools return descriptive error without throwing unhandled exceptions (Property 11: Input Validation Robustness)
- [x] 32. Implement `src/index.ts` — initialize MCP server with stdio transport, register all tools, load config, validate GitLab connectivity, start scheduler
- [x] 33. Add npm scripts (`build`, `start`, `dev`, `test`) and verify build succeeds
- [x] 34. Create README.md with setup instructions, configuration reference, and usage examples

## Task Dependency Graph

```json
{
  "waves": [
    [1, 2],
    [3, 4],
    [5, 8, 10],
    [6, 7, 9, 11, 13],
    [12, 14],
    [15, 17, 21],
    [16, 18, 19, 20, 22],
    [23],
    [24, 25, 26, 27, 28, 29, 30],
    [31, 32],
    [33],
    [34]
  ]
}
```

## Notes

- All PBT tasks use `fast-check` with Vitest
- Run tests with `npx vitest --run` (no watch mode)
- The GitLab API client uses Node.js 20+ built-in `fetch` — no external HTTP library needed
- Token bucket rate limiter uses a simple sliding window approach for the 10 req/s limit
