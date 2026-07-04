# Design Document: MR Review Comments

## Overview

This feature extends the existing Auto-Rebase Agent MCP server with Merge Request code review and commenting capabilities. It adds 7 new MCP tools that enable AI-assisted code review workflows by allowing the MCP client to:

1. Fetch MR diff content and summaries for code analysis
2. Post inline comments on specific lines of code
3. Post general discussion notes on MRs
4. Fetch existing discussions for context
5. Reply to existing discussion threads
6. Resolve/unresolve discussion threads

The implementation follows the existing architecture: new GitLab API methods are added to the client interface, new domain types are defined in `src/types/index.ts`, and new tool modules are created in `src/tools/`. All new operations reuse the existing rate limiter, retry logic, and paginator infrastructure.

## Architecture

```mermaid
graph TD
    subgraph MCP Server (src/index.ts)
        T1[get_mr_diff]
        T2[get_mr_diff_summary]
        T3[post_mr_inline_comment]
        T4[post_mr_comment]
        T5[get_mr_discussions]
        T6[reply_to_mr_discussion]
        T7[resolve_mr_discussion]
    end

    subgraph GitLab Client (src/gitlab/client.ts)
        C1[getMergeRequestDiff]
        C2[createMrDiscussion]
        C3[createMrNote]
        C4[listMrDiscussions]
        C5[createDiscussionNote]
        C6[updateDiscussionResolved]
    end

    subgraph Existing Infrastructure
        RL[RateLimiter]
        PG[Paginator]
        RT[fetchWithRetry]
    end

    T1 --> C1
    T2 --> C1
    T3 --> C2
    T4 --> C3
    T5 --> C4
    T6 --> C5
    T7 --> C6

    C1 --> RT
    C2 --> RT
    C3 --> RT
    C4 --> PG
    C5 --> RT
    C6 --> RT

    RT --> RL
    PG --> RL
```

**Design Decisions:**

1. **Reuse existing `fetchWithRetry`** — All new client methods use the same retry/backoff/rate-limit logic already proven for rebase operations. No new HTTP infrastructure needed.
2. **Reuse existing `Paginator`** — The `listMrDiscussions` method uses the paginator for complete discussion retrieval, same as `listMergeRequests`.
3. **Diff truncation at tool level** — The 1 MB truncation limit is enforced in the tool layer (not the client), keeping the client a thin API wrapper.
4. **Separate `get_mr_diff` and `get_mr_diff_summary`** — The summary tool derives from the same API response but strips diff content, providing a lightweight overview for large MRs.
5. **Input validation in tool layer** — Each tool validates its inputs before calling the client, consistent with the existing `rebase_single_mr` pattern.

## Components and Interfaces

### New GitLab Client Methods

The `GitLabClient` interface in `src/gitlab/client.ts` is extended with:

```typescript
export interface GitLabClient {
  // ... existing methods ...

  /** GET /projects/:id/merge_requests/:iid/changes — returns full diff with file content */
  getMergeRequestDiff(mrIid: number): Promise<MergeRequestDiff>;

  /** POST /projects/:id/merge_requests/:iid/discussions — creates inline discussion */
  createMrDiscussion(mrIid: number, params: CreateDiscussionParams): Promise<CreatedDiscussion>;

  /** POST /projects/:id/merge_requests/:iid/notes — creates general note */
  createMrNote(mrIid: number, body: string): Promise<CreatedNote>;

  /** GET /projects/:id/merge_requests/:iid/discussions — lists all discussions (paginated) */
  listMrDiscussions(mrIid: number): Promise<Discussion[]>;

  /** POST /projects/:id/merge_requests/:iid/discussions/:discussion_id/notes — reply to discussion */
  createDiscussionNote(mrIid: number, discussionId: string, body: string): Promise<CreatedNote>;

  /** PUT /projects/:id/merge_requests/:iid/discussions/:discussion_id — resolve/unresolve */
  updateDiscussionResolved(mrIid: number, discussionId: string, resolved: boolean): Promise<Discussion>;
}
```

### New Tool Modules

Each tool follows the existing pattern: a module in `src/tools/` exporting an async function with typed input/output interfaces.

| Tool File | MCP Tool Name | Description |
|-----------|---------------|-------------|
| `get-mr-diff.ts` | `get_mr_diff` | Returns full diff content for an MR |
| `get-mr-diff-summary.ts` | `get_mr_diff_summary` | Returns file change summary with stats |
| `post-mr-inline-comment.ts` | `post_mr_inline_comment` | Posts inline comment on specific line |
| `post-mr-comment.ts` | `post_mr_comment` | Posts general discussion note |
| `get-mr-discussions.ts` | `get_mr_discussions` | Fetches all existing discussions |
| `reply-to-mr-discussion.ts` | `reply_to_mr_discussion` | Replies to existing discussion thread |
| `resolve-mr-discussion.ts` | `resolve_mr_discussion` | Resolves or unresolves a discussion |

### Registration in `src/index.ts`

New tools are registered using the same `server.tool()` pattern with Zod schemas for input validation:

```typescript
import { getMrDiff } from "./tools/get-mr-diff.js";
import { getMrDiffSummary } from "./tools/get-mr-diff-summary.js";
import { postMrInlineComment } from "./tools/post-mr-inline-comment.js";
import { postMrComment } from "./tools/post-mr-comment.js";
import { getMrDiscussions } from "./tools/get-mr-discussions.js";
import { replyToMrDiscussion } from "./tools/reply-to-mr-discussion.js";
import { resolveMrDiscussion } from "./tools/resolve-mr-discussion.js";
```

## Data Models

### New Domain Types (`src/types/index.ts`)

```typescript
/** A single file change within an MR diff */
export interface DiffFile {
  old_path: string;
  new_path: string;
  diff: string;
  new_file: boolean;
  renamed_file: boolean;
  deleted_file: boolean;
}

/** Full MR diff response including file-level diffs */
export interface MergeRequestDiff {
  iid: number;
  diff_refs: DiffRefs;
  changes: DiffFile[];
  truncated: boolean;
}

/** SHA references for positioning inline comments */
export interface DiffRefs {
  base_sha: string;
  head_sha: string;
  start_sha: string;
}

/** Summary of a single file change (no diff content) */
export interface DiffFileSummary {
  file_path: string;
  change_type: "added" | "modified" | "deleted" | "renamed";
  lines_added: number;
  lines_removed: number;
}

/** Aggregate diff summary */
export interface DiffSummary {
  iid: number;
  files: DiffFileSummary[];
  total_files_changed: number;
  total_lines_added: number;
  total_lines_removed: number;
}

/** Parameters for creating an inline discussion */
export interface CreateDiscussionParams {
  body: string;
  position: {
    position_type: "text";
    base_sha: string;
    head_sha: string;
    start_sha: string;
    new_path: string;
    old_path: string;
    new_line?: number | null;
    old_line?: number | null;
  };
}

/** Result of creating a discussion */
export interface CreatedDiscussion {
  id: string;
  notes: Array<{ id: number; body: string; author: string }>;
}

/** Result of creating a note */
export interface CreatedNote {
  id: number;
  body: string;
  author: string;
}

/** A single note within a discussion */
export interface DiscussionNote {
  id: number;
  author: string;
  body: string;
  created_at: string;
  resolved: boolean;
  position?: {
    file_path: string;
    new_line: number | null;
    old_line: number | null;
  } | null;
}

/** A discussion thread on an MR */
export interface Discussion {
  id: string;
  notes: DiscussionNote[];
}
```

### New GitLab API Types (`src/gitlab/types.ts`)

```typescript
/** Raw GitLab API response for MR changes with full diff */
export interface GitLabMergeRequestDiff {
  iid: number;
  diff_refs: {
    base_sha: string;
    head_sha: string;
    start_sha: string;
  };
  changes: Array<{
    old_path: string;
    new_path: string;
    diff: string;
    new_file: boolean;
    renamed_file: boolean;
    deleted_file: boolean;
  }>;
}

/** Raw GitLab API response for a discussion */
export interface GitLabDiscussion {
  id: string;
  notes: Array<{
    id: number;
    body: string;
    author: { name: string };
    created_at: string;
    resolvable: boolean;
    resolved: boolean;
    position?: {
      new_path: string;
      old_path: string;
      new_line: number | null;
      old_line: number | null;
    } | null;
  }>;
}

/** Raw GitLab API response for a created note */
export interface GitLabNote {
  id: number;
  body: string;
  author: { name: string };
  created_at: string;
}
```

### Tool Input/Output Types

```typescript
// get-mr-diff.ts
export interface GetMrDiffInput { mrIid: number; }
export interface GetMrDiffOutput { diff: MergeRequestDiff; warning?: string; }

// get-mr-diff-summary.ts
export interface GetMrDiffSummaryInput { mrIid: number; }
export interface GetMrDiffSummaryOutput { summary: DiffSummary; }

// post-mr-inline-comment.ts
export interface PostMrInlineCommentInput {
  mrIid: number;
  filePath: string;
  line: number;
  lineType: "new" | "old";
  body: string;
}
export interface PostMrInlineCommentOutput {
  discussionId: string;
  noteId: number;
}

// post-mr-comment.ts
export interface PostMrCommentInput { mrIid: number; body: string; }
export interface PostMrCommentOutput { noteId: number; message: string; }

// get-mr-discussions.ts
export interface GetMrDiscussionsInput { mrIid: number; }
export interface GetMrDiscussionsOutput { discussions: Discussion[]; }

// reply-to-mr-discussion.ts
export interface ReplyToMrDiscussionInput {
  mrIid: number;
  discussionId: string;
  body: string;
}
export interface ReplyToMrDiscussionOutput { noteId: number; }

// resolve-mr-discussion.ts
export interface ResolveMrDiscussionInput {
  mrIid: number;
  discussionId: string;
  resolved: boolean;
}
export interface ResolveMrDiscussionOutput { discussion: Discussion; }
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Diff mapping preserves all file fields

*For any* valid GitLab MR changes API response containing an array of file changes, the mapping function SHALL produce a `DiffFile[]` where each element preserves the `old_path`, `new_path`, `diff`, `new_file`, `renamed_file`, and `deleted_file` fields exactly as they appeared in the source response.

**Validates: Requirements 1.3**

### Property 2: Diff truncation at size boundary

*For any* MR diff response where the total diff content (sum of all `diff` strings) exceeds 1 MB, the tool output SHALL have `truncated` set to `true` and include a warning string. *For any* MR diff response where the total diff content is at or below 1 MB, the output SHALL have `truncated` set to `false` and no warning.

**Validates: Requirements 1.5**

### Property 3: Summary line count accuracy

*For any* unified diff string, the computed `lines_added` SHALL equal the number of lines starting with `+` (excluding the `+++` header), and `lines_removed` SHALL equal the number of lines starting with `-` (excluding the `---` header). The `change_type` SHALL be `"added"` when `new_file` is true, `"deleted"` when `deleted_file` is true, `"renamed"` when `renamed_file` is true, and `"modified"` otherwise.

**Validates: Requirements 2.3**

### Property 4: Aggregate statistics invariant

*For any* set of `DiffFileSummary` items, the `total_files_changed` SHALL equal the length of the array, `total_lines_added` SHALL equal the sum of all individual `lines_added` values, and `total_lines_removed` SHALL equal the sum of all individual `lines_removed` values.

**Validates: Requirements 2.4**

### Property 5: Inline comment position construction

*For any* valid file path, line number, line type ("new" or "old"), and diff refs (base_sha, head_sha, start_sha), the constructed position object SHALL have `position_type` equal to `"text"`, the SHA fields matching the diff refs, `old_path` and `new_path` matching the file path, and exactly one of `new_line`/`old_line` set to the line number (determined by `line_type`) while the other is `null`.

**Validates: Requirements 3.3, 3.4**

### Property 6: Comment body passthrough

*For any* non-empty string (including strings with Markdown formatting characters), when passed as the `body` parameter to any comment or reply tool, the string SHALL appear unmodified in the API request payload.

**Validates: Requirements 4.3, 6.3**

### Property 7: Comment body validation

*For any* empty string or string consisting only of whitespace, the comment/reply tools SHALL reject the input with a validation error. *For any* string exceeding 1,000,000 characters, the tools SHALL reject the input with a validation error. *For any* non-empty string of length between 1 and 1,000,000 characters (inclusive), the tools SHALL accept the input.

**Validates: Requirements 4.5, 8.2**

### Property 8: Discussion mapping preserves all fields

*For any* valid GitLab discussions API response, the mapping function SHALL produce a `Discussion[]` where each discussion preserves the `id`, and each note within preserves the `id`, `author` (from `author.name`), `body`, `created_at`, `resolved` flag, and `position` (file path and line numbers when present, null otherwise).

**Validates: Requirements 5.3**

### Property 9: MR IID input validation

*For any* value that is not a positive integer (including zero, negative numbers, non-integer numbers, NaN, and Infinity), all review tools SHALL reject the input with a validation error. *For any* positive integer, the validation SHALL pass.

**Validates: Requirements 8.1**

## Error Handling

### HTTP Error Mapping

All new client methods use the existing `fetchWithRetry` which handles:
- **HTTP 429**: Pauses via `handleRateLimitResponse`, respects `Retry-After` header
- **HTTP 5xx**: Retries up to 3 times with exponential backoff (1s, 2s, 4s)
- **Network errors**: Retries up to 3 times with exponential backoff

The tool layer adds semantic error mapping:

| HTTP Status | Error Message Pattern |
|-------------|----------------------|
| 403 | `"Insufficient permissions to {action} on MR !{iid}"` |
| 404 | `"Resource not found: {resource_type} {identifier} does not exist"` |
| 422 | `"Invalid position: file path or line number is not valid for this diff"` |

### Input Validation Errors

Each tool validates inputs before calling the client:

```typescript
// Common validation (all tools)
if (!Number.isInteger(mrIid) || mrIid <= 0) {
  throw new Error("Invalid input: mrIid must be a positive integer");
}

// Comment body validation (post_mr_comment, post_mr_inline_comment, reply_to_mr_discussion)
if (!body || body.trim().length === 0) {
  throw new Error("Invalid input: comment body must be a non-empty string");
}
if (body.length > 1_000_000) {
  throw new Error("Invalid input: comment body exceeds maximum length of 1,000,000 characters");
}
```

### Error Logging

All tool errors are logged with structured context following the existing pattern:

```typescript
logger.error("Tool failed: post_mr_inline_comment", {
  mrIid: input.mrIid,
  filePath: input.filePath,
  line: input.line,
  error: error.message,
});
```

## Testing Strategy

### Property-Based Tests (fast-check)

Property-based tests use `fast-check` (already a dev dependency) with minimum 100 iterations per property. Each test references its design property.

| Test File | Properties Covered |
|-----------|-------------------|
| `tests/diff-mapping.test.ts` | Property 1, Property 2 |
| `tests/diff-summary-accuracy.test.ts` | Property 3, Property 4 |
| `tests/inline-comment-position.test.ts` | Property 5 |
| `tests/comment-body-handling.test.ts` | Property 6, Property 7 |
| `tests/discussion-mapping.test.ts` | Property 8 |
| `tests/review-input-validation.test.ts` | Property 9 |

**Configuration:**
- Library: `fast-check` ^4.8.0
- Minimum iterations: 100 per property
- Tag format: `// Feature: mr-review-comments, Property {N}: {title}`

### Unit Tests (vitest)

Example-based tests for specific scenarios:

| Test File | Scenarios |
|-----------|-----------|
| `tests/get-mr-diff.test.ts` | 404 error handling, successful response mapping |
| `tests/post-mr-inline-comment.test.ts` | 422 invalid position, successful creation returns IDs |
| `tests/post-mr-comment.test.ts` | 403 permission error, successful creation |
| `tests/get-mr-discussions.test.ts` | Paginated response assembly |
| `tests/reply-to-mr-discussion.test.ts` | 404 discussion not found |
| `tests/resolve-mr-discussion.test.ts` | 404 discussion not found, successful resolve/unresolve |
| `tests/review-error-logging.test.ts` | Error logs contain tool name, inputs, error details |

### Integration Considerations

- All tests mock the GitLab API (no real HTTP calls)
- Tests verify the correct URL paths and HTTP methods are used
- Tests verify request payloads match GitLab API expectations
- Rate limiter behavior is already tested by existing `rate-limiter-throughput.test.ts`

