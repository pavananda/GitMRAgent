# Implementation Plan: MR Review Comments

## Overview

Extend the Auto-Rebase Agent MCP server with 7 new tools for Merge Request code review and commenting. Implementation follows the existing architecture: new domain types in `src/types/index.ts`, new GitLab API types in `src/gitlab/types.ts`, new client methods in `src/gitlab/client.ts`, new tool modules in `src/tools/`, and tool registration in `src/index.ts`. All new operations reuse the existing rate limiter, retry logic, and paginator infrastructure.

## Tasks

- [x] 1. Add domain types and GitLab API types
  - [x] 1.1 Add new domain types to `src/types/index.ts`
    - Add `DiffFile`, `MergeRequestDiff`, `DiffRefs`, `DiffFileSummary`, `DiffSummary`, `CreateDiscussionParams`, `CreatedDiscussion`, `CreatedNote`, `DiscussionNote`, and `Discussion` interfaces
    - Add tool input/output types: `GetMrDiffInput`, `GetMrDiffOutput`, `GetMrDiffSummaryInput`, `GetMrDiffSummaryOutput`, `PostMrInlineCommentInput`, `PostMrInlineCommentOutput`, `PostMrCommentInput`, `PostMrCommentOutput`, `GetMrDiscussionsInput`, `GetMrDiscussionsOutput`, `ReplyToMrDiscussionInput`, `ReplyToMrDiscussionOutput`, `ResolveMrDiscussionInput`, `ResolveMrDiscussionOutput`
    - _Requirements: 1.3, 2.3, 3.3, 3.4, 4.1, 5.3, 6.1, 7.1_

  - [x] 1.2 Add new GitLab API types to `src/gitlab/types.ts`
    - Add `GitLabMergeRequestDiff`, `GitLabDiscussion`, and `GitLabNote` interfaces matching the raw GitLab API response shapes
    - _Requirements: 1.2, 5.2, 6.2_

- [x] 2. Extend GitLab client with new methods
  - [x] 2.1 Add new methods to the `GitLabClient` interface and implementation in `src/gitlab/client.ts`
    - Add `getMergeRequestDiff(mrIid: number): Promise<MergeRequestDiff>` — calls `GET /projects/:id/merge_requests/:iid/changes` with full diff content
    - Add `createMrDiscussion(mrIid: number, params: CreateDiscussionParams): Promise<CreatedDiscussion>` — calls `POST /projects/:id/merge_requests/:iid/discussions`
    - Add `createMrNote(mrIid: number, body: string): Promise<CreatedNote>` — calls `POST /projects/:id/merge_requests/:iid/notes`
    - Add `listMrDiscussions(mrIid: number): Promise<Discussion[]>` — calls `GET /projects/:id/merge_requests/:iid/discussions` using the paginator
    - Add `createDiscussionNote(mrIid: number, discussionId: string, body: string): Promise<CreatedNote>` — calls `POST /projects/:id/merge_requests/:iid/discussions/:discussion_id/notes`
    - Add `updateDiscussionResolved(mrIid: number, discussionId: string, resolved: boolean): Promise<Discussion>` — calls `PUT /projects/:id/merge_requests/:iid/discussions/:discussion_id`
    - All methods use existing `fetchWithRetry` for retry/backoff/rate-limit logic; `listMrDiscussions` uses existing `paginator.fetchAll`
    - Map GitLab API types to domain types (e.g., `author.name` → `author` string)
    - Handle HTTP 403 → permission error, HTTP 404 → not found error, HTTP 422 → invalid position error
    - _Requirements: 1.2, 3.2, 3.3, 4.2, 5.2, 5.4, 6.2, 7.2, 7.3, 8.3, 8.4, 8.5, 9.1_

- [x] 3. Implement diff retrieval tools
  - [x] 3.1 Create `src/tools/get-mr-diff.ts`
    - Export `getMrDiff(input: GetMrDiffInput, client: GitLabClient, logger: Logger): Promise<GetMrDiffOutput>`
    - Validate `mrIid` is a positive integer
    - Call `client.getMergeRequestDiff(mrIid)`
    - Enforce 1 MB truncation: if total diff content exceeds 1 MB, truncate and set `truncated: true` with a warning message
    - Return full diff content with file metadata (old_path, new_path, diff, new_file, renamed_file, deleted_file)
    - Log errors with tool name, input parameters, and error details
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 8.1, 8.6_

  - [x] 3.2 Create `src/tools/get-mr-diff-summary.ts`
    - Export `getMrDiffSummary(input: GetMrDiffSummaryInput, client: GitLabClient, logger: Logger): Promise<GetMrDiffSummaryOutput>`
    - Validate `mrIid` is a positive integer
    - Call `client.getMergeRequestDiff(mrIid)` and derive summary from the response
    - Compute `change_type` per file: "added" if `new_file`, "deleted" if `deleted_file`, "renamed" if `renamed_file`, "modified" otherwise
    - Parse unified diff to count `lines_added` (lines starting with `+` excluding `+++` header) and `lines_removed` (lines starting with `-` excluding `---` header)
    - Compute aggregate stats: `total_files_changed`, `total_lines_added`, `total_lines_removed`
    - Log errors with tool name, input parameters, and error details
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 8.1, 8.6_

  - [ ]* 3.3 Write property tests for diff mapping and truncation (`tests/diff-mapping.test.ts`)
    - **Property 1: Diff mapping preserves all file fields**
    - **Property 2: Diff truncation at size boundary**
    - **Validates: Requirements 1.3, 1.5**

  - [ ]* 3.4 Write property tests for diff summary accuracy (`tests/diff-summary-accuracy.test.ts`)
    - **Property 3: Summary line count accuracy**
    - **Property 4: Aggregate statistics invariant**
    - **Validates: Requirements 2.3, 2.4**

- [x] 4. Implement comment posting tools
  - [x] 4.1 Create `src/tools/post-mr-inline-comment.ts`
    - Export `postMrInlineComment(input: PostMrInlineCommentInput, client: GitLabClient, logger: Logger): Promise<PostMrInlineCommentOutput>`
    - Validate `mrIid` is a positive integer, `body` is non-empty and ≤ 1,000,000 chars, `filePath` is non-empty, `line` is a positive integer, `lineType` is "new" or "old"
    - Fetch diff refs via `client.getMergeRequestDiff(mrIid)` to get base_sha, head_sha, start_sha
    - Construct `CreateDiscussionParams` with position: set `new_line` to line number when `lineType` is "new" (old_line null), set `old_line` when `lineType` is "old" (new_line null)
    - Call `client.createMrDiscussion(mrIid, params)`
    - Return `{ discussionId, noteId }`
    - Log errors with tool name, input parameters, and error details
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 8.1, 8.2, 8.6_

  - [x] 4.2 Create `src/tools/post-mr-comment.ts`
    - Export `postMrComment(input: PostMrCommentInput, client: GitLabClient, logger: Logger): Promise<PostMrCommentOutput>`
    - Validate `mrIid` is a positive integer, `body` is non-empty and ≤ 1,000,000 chars
    - Call `client.createMrNote(mrIid, body)`
    - Return `{ noteId, message: "Comment posted successfully" }`
    - Log errors with tool name, input parameters, and error details
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 8.1, 8.2, 8.6_

  - [ ]* 4.3 Write property tests for inline comment position and comment body (`tests/inline-comment-position.test.ts`, `tests/comment-body-handling.test.ts`)
    - **Property 5: Inline comment position construction**
    - **Property 6: Comment body passthrough**
    - **Property 7: Comment body validation**
    - **Validates: Requirements 3.3, 3.4, 4.3, 4.5, 6.3, 8.2**

- [x] 5. Implement discussion retrieval and interaction tools
  - [x] 5.1 Create `src/tools/get-mr-discussions.ts`
    - Export `getMrDiscussions(input: GetMrDiscussionsInput, client: GitLabClient, logger: Logger): Promise<GetMrDiscussionsOutput>`
    - Validate `mrIid` is a positive integer
    - Call `client.listMrDiscussions(mrIid)`
    - Return `{ discussions }` with full discussion data (id, notes with author, body, created_at, resolved, position)
    - Log errors with tool name, input parameters, and error details
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 8.1, 8.6_

  - [x] 5.2 Create `src/tools/reply-to-mr-discussion.ts`
    - Export `replyToMrDiscussion(input: ReplyToMrDiscussionInput, client: GitLabClient, logger: Logger): Promise<ReplyToMrDiscussionOutput>`
    - Validate `mrIid` is a positive integer, `discussionId` is non-empty, `body` is non-empty and ≤ 1,000,000 chars
    - Call `client.createDiscussionNote(mrIid, discussionId, body)`
    - Return `{ noteId }`
    - Log errors with tool name, input parameters, and error details
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 8.1, 8.2, 8.6_

  - [x] 5.3 Create `src/tools/resolve-mr-discussion.ts`
    - Export `resolveMrDiscussion(input: ResolveMrDiscussionInput, client: GitLabClient, logger: Logger): Promise<ResolveMrDiscussionOutput>`
    - Validate `mrIid` is a positive integer, `discussionId` is non-empty, `resolved` is a boolean
    - Call `client.updateDiscussionResolved(mrIid, discussionId, resolved)`
    - Return `{ discussion }` with updated discussion state
    - Log errors with tool name, input parameters, and error details
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 8.1, 8.6_

  - [ ]* 5.4 Write property tests for discussion mapping (`tests/discussion-mapping.test.ts`)
    - **Property 8: Discussion mapping preserves all fields**
    - **Validates: Requirements 5.3**

- [x] 6. Checkpoint - Ensure all tool implementations compile
  - Ensure all tests pass, ask the user if questions arise.

- [x] 7. Register tools and write input validation tests
  - [x] 7.1 Register all 7 new tools in `src/index.ts`
    - Import all new tool functions from `src/tools/`
    - Register `get_mr_diff` with Zod schema: `{ mrIid: z.number().int().positive() }`
    - Register `get_mr_diff_summary` with Zod schema: `{ mrIid: z.number().int().positive() }`
    - Register `post_mr_inline_comment` with Zod schema: `{ mrIid: z.number().int().positive(), filePath: z.string().min(1), line: z.number().int().positive(), lineType: z.enum(["new", "old"]), body: z.string().min(1).max(1_000_000) }`
    - Register `post_mr_comment` with Zod schema: `{ mrIid: z.number().int().positive(), body: z.string().min(1).max(1_000_000) }`
    - Register `get_mr_discussions` with Zod schema: `{ mrIid: z.number().int().positive() }`
    - Register `reply_to_mr_discussion` with Zod schema: `{ mrIid: z.number().int().positive(), discussionId: z.string().min(1), body: z.string().min(1).max(1_000_000) }`
    - Register `resolve_mr_discussion` with Zod schema: `{ mrIid: z.number().int().positive(), discussionId: z.string().min(1), resolved: z.boolean() }`
    - Follow existing `server.tool()` pattern with try/catch error handling
    - _Requirements: 1.1, 2.1, 3.1, 4.1, 5.1, 6.1, 7.1, 8.1, 8.2, 8.6_

  - [x] 7.2 Update `src/tools/index.ts` barrel file
    - Export all new tool functions and their input/output types
    - _Requirements: 1.1, 2.1, 3.1, 4.1, 5.1, 6.1, 7.1_

  - [ ]* 7.3 Write property tests for MR IID input validation (`tests/review-input-validation.test.ts`)
    - **Property 9: MR IID input validation**
    - **Validates: Requirements 8.1**

- [x] 8. Final checkpoint - Build and verify
  - Run `npx tsup` to verify the project compiles without errors
  - Run `npx vitest --run` to verify all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for faster MVP
- Each task references specific requirements for traceability
- Checkpoints ensure incremental validation
- Property tests validate universal correctness properties from the design document
- Unit tests validate specific examples and edge cases
- All new client methods reuse existing `fetchWithRetry` and `paginator` infrastructure — no new HTTP plumbing needed
- The 1 MB diff truncation is enforced at the tool layer, not the client layer

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["3.1", "3.2", "4.1", "4.2", "5.1", "5.2", "5.3"] },
    { "id": 3, "tasks": ["3.3", "3.4", "4.3", "5.4", "7.1", "7.2"] },
    { "id": 4, "tasks": ["7.3"] }
  ]
}
```
