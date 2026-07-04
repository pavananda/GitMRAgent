# Implementation Plan

## Overview

This design describes a TypeScript-based GitLab MCP Server and Auto-Rebase Agent that automatically discovers, filters, and rebases eligible Merge Requests on a self-hosted GitLab instance. The system is composed of two main components: an MCP server exposing tools via the Model Context Protocol, and a scheduling engine that periodically runs the rebase workflow.

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│                     MCP Server                          │
│  ┌───────────────┐  ┌──────────────┐  ┌────────────┐  │
│  │  Tool Router  │  │  Scheduler   │  │   Config   │  │
│  └───────┬───────┘  └──────┬───────┘  └─────┬──────┘  │
│          │                  │                 │         │
│  ┌───────▼──────────────────▼─────────────────▼──────┐ │
│  │              Rebase Workflow Engine                │ │
│  │  ┌──────────┐ ┌──────────────┐ ┌───────────────┐ │ │
│  │  │ MR       │ │  Conflict    │ │   Rebase      │ │ │
│  │  │ Discovery│ │  Detector    │ │   Executor    │ │ │
│  │  └────┬─────┘ └──────┬───────┘ └───────┬───────┘ │ │
│  └───────┼───────────────┼─────────────────┼────────┘ │
│          │               │                 │           │
│  ┌───────▼───────────────▼─────────────────▼────────┐ │
│  │            GitLab API Client                      │ │
│  │  ┌────────────┐  ┌─────────────┐  ┌───────────┐ │ │
│  │  │ Rate       │  │  Retry      │  │  Paginator│ │ │
│  │  │ Limiter    │  │  Handler    │  │           │ │ │
│  │  └────────────┘  └─────────────┘  └───────────┘ │ │
│  └──────────────────────┬───────────────────────────┘ │
└─────────────────────────┼─────────────────────────────┘
                          │ HTTPS
                          ▼
              ┌───────────────────────┐
              │  GitLab REST API      │
              │  git.entaingroup.com  │
              └───────────────────────┘
```

## Technology Stack

- **Runtime**: Node.js 20+
- **Language**: TypeScript 5.x
- **MCP SDK**: `@modelcontextprotocol/sdk` for MCP server implementation
- **HTTP Client**: Built-in `fetch` (Node 20+) for GitLab API calls
- **Testing**: Vitest with `fast-check` for property-based testing
- **Logging**: Custom structured JSON logger (no external dependency needed)
- **Build**: `tsup` for bundling

## Components and Interfaces

### Configuration Module (`src/config/`)

```typescript
interface AppConfig {
  gitlabUrl: string;          // e.g. "https://git.entaingroup.com"
  gitlabToken: string;        // Personal or Project Access Token
  gitlabProjectPath: string;  // e.g. "entain/trading/tradingtools/apps/USSportsTC"
  pollIntervalSeconds: number; // default: 300
}

interface ConfigLoader {
  load(): AppConfig;  // Throws ConfigError if required fields missing
}
```

### GitLab API Client (`src/gitlab/`)

```typescript
interface GitLabClient {
  listMergeRequests(state: "opened"): Promise<MergeRequest[]>;
  getMergeRequestChanges(mrIid: number): Promise<MergeRequestChanges>;
  rebaseMergeRequest(mrIid: number): Promise<RebaseResult>;
  getMergeRequest(mrIid: number): Promise<MergeRequest>;
}

interface RateLimiter {
  acquire(): Promise<void>;  // Blocks until a token is available
  updateFromHeaders(headers: Headers): void;
}

interface Paginator {
  fetchAll<T>(url: string, options: RequestInit): Promise<T[]>;
}
```

### Workflow Components (`src/workflow/`)

```typescript
interface MRDiscovery {
  discoverEligibleMRs(): Promise<{ eligible: MergeRequest[]; drafts: MergeRequest[] }>;
}

interface ConflictDetector {
  detectTargetBranchConflicts(mrs: MergeRequest[]): ConflictResult;
  detectPairwiseConflicts(mrs: MergeRequest[], client: GitLabClient): Promise<PairwiseResult>;
}

interface RebaseExecutor {
  rebaseAll(mrs: MergeRequest[]): Promise<RebaseReport>;
  rebaseSingle(mrIid: number): Promise<RebaseResult>;
}

interface WorkflowEngine {
  runCycle(): Promise<CycleResult>;
}
```

### Scheduler (`src/scheduler/`)

```typescript
interface Scheduler {
  start(): void;
  stop(): void;
  triggerNow(): Promise<CycleResult>;
  isRunning(): boolean;
}
```

### MCP Tools (`src/tools/`)

```typescript
// Tool: list_merge_requests
interface ListMergeRequestsInput {}
interface ListMergeRequestsOutput { mergeRequests: MergeRequestWithStatus[] }

// Tool: check_conflicts
interface CheckConflictsInput {}
interface CheckConflictsOutput { analysis: ConflictAnalysis }

// Tool: trigger_rebase_cycle
interface TriggerRebaseCycleInput {}
interface TriggerRebaseCycleOutput { result: CycleResult }

// Tool: rebase_single_mr
interface RebaseSingleMrInput { mrIid: number }
interface RebaseSingleMrOutput { result: RebaseResult }

// Tool: get_status
interface GetStatusInput {}
interface GetStatusOutput { status: AgentStatus }
```

### Logger (`src/logger/`)

```typescript
interface Logger {
  info(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
  error(message: string, context?: Record<string, unknown>): void;
  withCorrelationId(id: string): Logger;
}
```

## Data Models

```typescript
interface MergeRequest {
  iid: number;
  title: string;
  state: string;
  draft: boolean;
  work_in_progress: boolean;
  has_conflicts: boolean;
  merge_status: string;
  target_branch: string;
  source_branch: string;
  web_url: string;
}

interface MergeRequestChanges {
  iid: number;
  changes: Array<{ old_path: string; new_path: string }>;
}

interface RebaseResult {
  mrIid: number;
  success: boolean;
  error?: string;
  duration_ms: number;
}

interface CycleResult {
  correlationId: string;
  timestamp: string;
  totalMRs: number;
  skippedDraft: number;
  skippedConflict: number;
  skippedPairwise: number;
  rebased: number;
  failed: number;
}

interface ConflictAnalysis {
  targetBranchConflicts: Array<{ mrIid: number; reason: string }>;
  pairwiseConflicts: Array<{ mrIids: [number, number]; overlappingFiles: string[] }>;
  eligible: MergeRequest[];
}

interface AgentStatus {
  lastCycleTime: string | null;
  nextScheduledCycle: string | null;
  isRunning: boolean;
  cycleInProgress: boolean;
}

interface LogEntry {
  timestamp: string;
  level: "INFO" | "WARN" | "ERROR";
  message: string;
  correlationId: string;
  context?: Record<string, unknown>;
}
```

## Error Handling

| Error Type | Handling |
|---|---|
| Network timeout | Retry up to 3 times with exponential backoff (1s, 2s, 4s) |
| HTTP 401/403 | Log authentication error, halt cycle |
| HTTP 404 | Log "project not found", halt cycle |
| HTTP 429 | Pause for `Retry-After` duration, then resume |
| HTTP 5xx | Retry up to 3 times with exponential backoff |
| Rebase conflict (post-trigger) | Log failure, skip MR, continue with next |
| Rebase timeout (120s) | Log timeout, skip MR, continue with next |
| Missing config | Fail startup with descriptive error listing missing fields |
| Invalid token | Fail connectivity check with auth error message |

## Testing Strategy

- **Unit tests**: Each module tested in isolation with mocked dependencies
- **Property-based tests**: 11 correctness properties validated using `fast-check`
- **Integration tests**: End-to-end workflow with mocked GitLab API responses
- **Test runner**: Vitest with `--run` flag for CI (no watch mode)

## Correctness Properties

### Property 1: Draft Filtering Completeness
**Validates: Requirements 3.1, 3.2, 3.4**
**Property**: For any list of MergeRequests, after draft filtering, the output list contains no MR where `draft === true` OR `work_in_progress === true` OR title starts with "Draft:" or "WIP:" (case-insensitive).
**Type**: Invariant
**Test approach**: Property-based test generating random MR lists with varying draft/non-draft combinations.

### Property 2: Conflict Exclusion Completeness
**Validates: Requirements 4.2, 4.3, 4.4**
**Property**: For any list of MergeRequests, after conflict filtering, the output list contains no MR where `has_conflicts === true` OR `merge_status === "cannot_be_merged"`.
**Type**: Invariant
**Test approach**: Property-based test generating MR lists with varying conflict states.

### Property 3: Pairwise Conflict Symmetry
**Validates: Requirements 5.1, 5.2, 5.3**
**Property**: If MR A is flagged as conflicting with MR B due to file overlap, then MR B is also flagged as conflicting with MR A.
**Type**: Confluence (order independence)
**Test approach**: Property-based test generating pairs of MRs with overlapping and non-overlapping file paths.

### Property 4: Pairwise Conflict Detection Correctness
**Validates: Requirements 5.2, 5.3**
**Property**: For any two MRs targeting the same branch, if they share at least one modified file path, both are excluded from the rebase queue.
**Type**: Invariant
**Test approach**: Property-based test with generated MR file change sets.

### Property 5: Configuration Precedence
**Validates: Requirements 8.3**
**Property**: For any configuration key present in both environment variables and config file, the resolved value equals the environment variable value.
**Type**: Invariant
**Test approach**: Property-based test generating random config values in both sources.

### Property 6: Configuration Validation Completeness
**Validates: Requirements 8.4**
**Property**: For any subset of required configuration keys that is missing at least one key, the configuration loader returns an error listing all missing keys.
**Type**: Error condition
**Test approach**: Property-based test with power set of required keys.

### Property 7: Rate Limiter Throughput Bound
**Validates: Requirements 10.2**
**Property**: In any 1-second sliding window, the rate limiter permits at most 10 requests.
**Type**: Invariant
**Test approach**: Property-based test simulating bursts of requests at varying rates.

### Property 8: Structured Log Validity
**Validates: Requirements 9.1**
**Property**: Every log entry emitted by the logger is valid JSON and contains required fields (timestamp, level, message, correlationId).
**Type**: Invariant
**Test approach**: Property-based test generating various log events and validating output format.

### Property 9: Cycle Summary Accuracy
**Validates: Requirements 9.2**
**Property**: The cycle summary counts (total, skipped, rebased, failed) sum correctly: total = skipped_draft + skipped_conflict + skipped_pairwise + rebased + failed.
**Type**: Invariant
**Test approach**: Property-based test with generated workflow results.

### Property 10: Sequential Rebase Processing
**Validates: Requirements 6.4**
**Property**: Given a list of N eligible MRs, the rebase executor processes them one at a time — no two rebase operations overlap in time.
**Type**: Invariant
**Test approach**: Property-based test verifying that rebase calls are sequential (each starts after previous completes).

### Property 11: Input Validation Robustness
**Validates: Requirements 11.6**
**Property**: For any invalid tool input (wrong types, missing required fields, out-of-range values), the tool returns a descriptive error rather than throwing an unhandled exception.
**Type**: Error condition
**Test approach**: Property-based test generating invalid inputs for each tool schema.

## Security Considerations

- Access tokens are read from environment variables only (never logged or exposed in tool responses)
- All API communication uses HTTPS
- Token is passed via `PRIVATE-TOKEN` header (GitLab standard)
- No secrets are included in log output — token values are masked
