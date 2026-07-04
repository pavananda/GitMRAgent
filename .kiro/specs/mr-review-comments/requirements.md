# Requirements Document

## Introduction

This document defines the requirements for extending the existing Auto-Rebase Agent MCP server with Merge Request review and commenting capabilities. The feature adds new MCP tools that allow fetching MR diffs for code review and posting comments (both inline on specific lines and general discussion notes) on Merge Requests in the target GitLab project (`entain/trading/tradingtools/apps/USSportsTC` hosted at `https://git.entaingroup.com`).

These capabilities enable AI-assisted code review workflows where the MCP client can analyze code changes and provide feedback directly on the Merge Request within GitLab.

## Glossary

- **MCP_Server**: The existing Model Context Protocol server (Auto-Rebase Agent) that exposes tools for interacting with the GitLab API
- **GitLab_API_Client**: The existing component responsible for authenticated HTTP communication with the self-hosted GitLab REST API at `git.entaingroup.com`
- **Merge_Request**: A GitLab Merge Request (MR) representing a proposed code change from a source branch into a target branch
- **MR_Diff**: The set of file-level changes (additions, deletions, modifications) contained in a Merge Request, including line-by-line diff content
- **Inline_Comment**: A discussion note attached to a specific file and line number within a Merge Request diff
- **Discussion_Note**: A general comment posted on a Merge Request that is not attached to a specific line of code
- **Diff_Ref**: A reference object containing the base, head, and start SHA commits that define the diff context for positioning inline comments
- **Target_Project**: The GitLab project identified by path `entain/trading/tradingtools/apps/USSportsTC`

## Requirements

### Requirement 1: Fetch MR Diff Content

**User Story:** As a code reviewer, I want to fetch the full diff content of a Merge Request, so that I can analyze the code changes for review.

#### Acceptance Criteria

1. THE MCP_Server SHALL expose a `get_mr_diff` tool that accepts a Merge_Request IID and returns the full diff content for that Merge_Request
2. WHEN the `get_mr_diff` tool is invoked, THE GitLab_API_Client SHALL retrieve the diff content from the GitLab API endpoint `GET /projects/:id/merge_requests/:merge_request_iid/changes`
3. THE `get_mr_diff` tool SHALL return for each changed file: the old file path, the new file path, the diff content (unified diff format), whether the file is new, renamed, or deleted
4. IF the specified Merge_Request IID does not exist, THEN THE MCP_Server SHALL return a descriptive error indicating the Merge_Request was not found
5. IF the Merge_Request diff is too large (exceeds 1 MB of total diff content), THEN THE MCP_Server SHALL truncate the response and include a warning indicating the diff was truncated

### Requirement 2: Fetch MR Diff Summary

**User Story:** As a code reviewer, I want a concise summary of which files changed in a Merge Request, so that I can quickly understand the scope of changes before diving into details.

#### Acceptance Criteria

1. THE MCP_Server SHALL expose a `get_mr_diff_summary` tool that accepts a Merge_Request IID and returns a summary of changed files
2. WHEN the `get_mr_diff_summary` tool is invoked, THE GitLab_API_Client SHALL retrieve the changes metadata from the GitLab API
3. THE `get_mr_diff_summary` tool SHALL return for each changed file: the file path, the change type (added, modified, deleted, renamed), and the number of lines added and removed
4. THE `get_mr_diff_summary` tool SHALL also return aggregate statistics: total files changed, total lines added, total lines removed

### Requirement 3: Post Inline Comment on MR

**User Story:** As a code reviewer, I want to post comments on specific lines of code in a Merge Request, so that I can provide targeted feedback on particular changes.

#### Acceptance Criteria

1. THE MCP_Server SHALL expose a `post_mr_inline_comment` tool that accepts a Merge_Request IID, file path, line number, and comment body
2. WHEN the `post_mr_inline_comment` tool is invoked, THE GitLab_API_Client SHALL create a new discussion on the Merge_Request using the GitLab API endpoint `POST /projects/:id/merge_requests/:merge_request_iid/discussions`
3. THE GitLab_API_Client SHALL position the Inline_Comment on the specified file and line number using the `position` parameter with type `text`
4. THE `post_mr_inline_comment` tool SHALL support commenting on both new lines (additions) and old lines (deletions) by accepting a `line_type` parameter with values "new" or "old"
5. IF the specified file path or line number is invalid for the given Merge_Request diff, THEN THE MCP_Server SHALL return a descriptive error indicating the position is invalid
6. WHEN the Inline_Comment is created successfully, THE MCP_Server SHALL return the created discussion ID and note ID

### Requirement 4: Post General Discussion Note on MR

**User Story:** As a code reviewer, I want to post general comments on a Merge Request, so that I can provide overall feedback that is not tied to a specific line of code.

#### Acceptance Criteria

1. THE MCP_Server SHALL expose a `post_mr_comment` tool that accepts a Merge_Request IID and comment body
2. WHEN the `post_mr_comment` tool is invoked, THE GitLab_API_Client SHALL create a new note on the Merge_Request using the GitLab API endpoint `POST /projects/:id/merge_requests/:merge_request_iid/notes`
3. THE `post_mr_comment` tool SHALL support Markdown formatting in the comment body
4. WHEN the Discussion_Note is created successfully, THE MCP_Server SHALL return the created note ID and a confirmation message
5. IF the comment body is empty or exceeds 1,000,000 characters, THEN THE MCP_Server SHALL return a descriptive error indicating the invalid comment body

### Requirement 5: Fetch Existing MR Discussions

**User Story:** As a code reviewer, I want to see existing discussions on a Merge Request, so that I can understand prior feedback before adding my own comments.

#### Acceptance Criteria

1. THE MCP_Server SHALL expose a `get_mr_discussions` tool that accepts a Merge_Request IID and returns all discussions on that Merge_Request
2. WHEN the `get_mr_discussions` tool is invoked, THE GitLab_API_Client SHALL retrieve discussions from the GitLab API endpoint `GET /projects/:id/merge_requests/:merge_request_iid/discussions`
3. THE `get_mr_discussions` tool SHALL return for each discussion: the discussion ID, author name, creation timestamp, body content, whether it is resolved, and the file position (if it is an inline comment)
4. WHEN paginated results are returned by the GitLab API, THE GitLab_API_Client SHALL retrieve all pages to produce a complete list of discussions

### Requirement 6: Reply to Existing Discussion

**User Story:** As a code reviewer, I want to reply to an existing discussion thread on a Merge Request, so that I can continue a conversation rather than starting a new one.

#### Acceptance Criteria

1. THE MCP_Server SHALL expose a `reply_to_mr_discussion` tool that accepts a Merge_Request IID, discussion ID, and reply body
2. WHEN the `reply_to_mr_discussion` tool is invoked, THE GitLab_API_Client SHALL create a new note in the existing discussion using the GitLab API endpoint `POST /projects/:id/merge_requests/:merge_request_iid/discussions/:discussion_id/notes`
3. THE `reply_to_mr_discussion` tool SHALL support Markdown formatting in the reply body
4. IF the specified discussion ID does not exist for the given Merge_Request, THEN THE MCP_Server SHALL return a descriptive error indicating the discussion was not found
5. WHEN the reply is created successfully, THE MCP_Server SHALL return the created note ID

### Requirement 7: Resolve and Unresolve Discussions

**User Story:** As a code reviewer, I want to resolve or unresolve discussion threads, so that I can track which feedback items have been addressed.

#### Acceptance Criteria

1. THE MCP_Server SHALL expose a `resolve_mr_discussion` tool that accepts a Merge_Request IID, discussion ID, and a resolved flag (true or false)
2. WHEN the `resolve_mr_discussion` tool is invoked with resolved set to true, THE GitLab_API_Client SHALL mark the discussion as resolved using the GitLab API endpoint `PUT /projects/:id/merge_requests/:merge_request_iid/discussions/:discussion_id`
3. WHEN the `resolve_mr_discussion` tool is invoked with resolved set to false, THE GitLab_API_Client SHALL mark the discussion as unresolved
4. IF the specified discussion ID does not exist, THEN THE MCP_Server SHALL return a descriptive error indicating the discussion was not found
5. WHEN the resolution status is updated successfully, THE MCP_Server SHALL return the updated discussion state

### Requirement 8: Input Validation and Error Handling

**User Story:** As a developer, I want all review tools to validate inputs and handle errors gracefully, so that I receive clear feedback when something goes wrong.

#### Acceptance Criteria

1. WHEN any review or comment tool is invoked, THE MCP_Server SHALL validate that the Merge_Request IID is a positive integer
2. WHEN any comment tool is invoked, THE MCP_Server SHALL validate that the comment body is a non-empty string
3. IF the GitLab API returns an HTTP 403 (Forbidden) response, THEN THE MCP_Server SHALL return an error indicating insufficient permissions to perform the action
4. IF the GitLab API returns an HTTP 404 (Not Found) response, THEN THE MCP_Server SHALL return an error indicating the specified resource does not exist
5. IF the GitLab API returns an HTTP 5xx response, THEN THE GitLab_API_Client SHALL retry the request up to 3 times with exponential backoff before returning an error
6. WHEN a tool invocation fails, THE MCP_Server SHALL log the error with the tool name, input parameters, and error details

### Requirement 9: Rate Limiting Compliance for Review Operations

**User Story:** As a developer, I want review operations to respect GitLab API rate limits, so that heavy review activity does not cause throttling.

#### Acceptance Criteria

1. THE GitLab_API_Client SHALL apply the same rate limiting strategy to review and comment operations as used for existing rebase operations
2. WHEN multiple inline comments are posted in rapid succession, THE GitLab_API_Client SHALL space requests to remain within the configured rate limit (maximum 10 requests per second)
3. WHEN the GitLab API returns HTTP status 429 during a review operation, THE GitLab_API_Client SHALL pause and wait for the duration specified in the `Retry-After` header before resuming
4. THE GitLab_API_Client SHALL log a warning when rate limiting is triggered during review operations

