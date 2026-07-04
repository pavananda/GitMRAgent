# Requirements Document

## Introduction

This document defines the requirements for an Auto-Rebase Agent — an MCP (Model Context Protocol) server and accompanying automation that monitors GitLab Merge Requests (MRs) on a self-hosted GitLab instance and automatically rebases MRs that are not conflicting with each other. The target project is `entain/trading/tradingtools/apps/USSportsTC` hosted at `https://git.entaingroup.com`.

The agent reduces manual developer toil by keeping MRs up-to-date with their target branches, enabling faster CI feedback and reducing merge queue bottlenecks — all without human intervention for non-conflicting cases.

## Glossary

- **MCP_Server**: A Model Context Protocol server that exposes tools for interacting with the GitLab API and orchestrating the auto-rebase workflow
- **GitLab_API_Client**: The component responsible for authenticated HTTP communication with the self-hosted GitLab REST API at `git.entaingroup.com`
- **Merge_Request**: A GitLab Merge Request (MR) representing a proposed code change from a source branch into a target branch
- **Conflict_Detector**: The component that determines whether a Merge Request has merge conflicts with its target branch
- **Rebase_Executor**: The component that triggers a rebase operation on a Merge Request via the GitLab API
- **Agent_Scheduler**: The component responsible for periodically triggering the conflict-check and rebase workflow
- **Target_Project**: The GitLab project identified by path `entain/trading/tradingtools/apps/USSportsTC`
- **Access_Token**: A GitLab Personal Access Token or Project Access Token used for API authentication

## Requirements

### Requirement 1: MCP Server Initialization

**User Story:** As a developer, I want an MCP server that connects to my self-hosted GitLab instance, so that I can use it as a tool for automated MR management.

#### Acceptance Criteria

1. WHEN the MCP_Server starts, THE MCP_Server SHALL authenticate with the GitLab_API_Client using a configured Access_Token
2. WHEN the MCP_Server starts, THE MCP_Server SHALL validate connectivity to `https://git.entaingroup.com` within 10 seconds
3. IF the Access_Token is missing or invalid, THEN THE MCP_Server SHALL return a descriptive error message indicating the authentication failure reason
4. IF the GitLab instance is unreachable, THEN THE MCP_Server SHALL return an error message indicating the connection failure and retry after a configurable interval
5. THE MCP_Server SHALL expose its tools via the Model Context Protocol standard transport (stdio or HTTP/SSE)

### Requirement 2: Merge Request Discovery

**User Story:** As a developer, I want the agent to discover all open Merge Requests in my project, so that it can evaluate which ones need rebasing.

#### Acceptance Criteria

1. WHEN the Agent_Scheduler triggers a check cycle, THE GitLab_API_Client SHALL retrieve all open Merge_Requests for the Target_Project
2. THE GitLab_API_Client SHALL filter Merge_Requests to include only those with state "opened"
3. WHEN paginated results are returned by the GitLab API, THE GitLab_API_Client SHALL retrieve all pages to produce a complete list
4. IF the GitLab API returns an error during discovery, THEN THE GitLab_API_Client SHALL log the error and retry the request up to 3 times with exponential backoff

### Requirement 3: Draft MR Filtering

**User Story:** As a developer, I want the agent to skip draft MRs entirely, so that work-in-progress branches are not rebased automatically.

#### Acceptance Criteria

1. WHEN a list of open Merge_Requests is retrieved, THE GitLab_API_Client SHALL identify draft Merge_Requests using the `work_in_progress` or `draft` field from the GitLab API response
2. THE GitLab_API_Client SHALL exclude all draft Merge_Requests from further processing (conflict detection and rebase)
3. WHEN a draft Merge_Request is excluded, THE MCP_Server SHALL log the exclusion with the Merge_Request IID and reason "draft"
4. THE GitLab_API_Client SHALL treat Merge_Requests with titles prefixed by "Draft:" or "WIP:" as draft regardless of the API field value

### Requirement 4: Conflict Detection

**User Story:** As a developer, I want the agent to detect which MRs have merge conflicts, so that only non-conflicting MRs are rebased automatically.

#### Acceptance Criteria

1. WHEN a list of non-draft open Merge_Requests is retrieved, THE Conflict_Detector SHALL check each Merge_Request for the presence of merge conflicts using the GitLab API merge status field
2. THE Conflict_Detector SHALL classify each Merge_Request as either "conflicted" or "non-conflicted" based on the `has_conflicts` field from the GitLab API response
3. WHEN a Merge_Request is classified as "conflicted", THE Conflict_Detector SHALL exclude that Merge_Request from the rebase queue
4. THE Conflict_Detector SHALL also check the `merge_status` field and exclude Merge_Requests with status "cannot_be_merged"

### Requirement 5: Pairwise Conflict Analysis

**User Story:** As a developer, I want the agent to detect conflicts between MRs (not just with the target branch), so that rebasing one MR does not create conflicts for another.

#### Acceptance Criteria

1. WHEN multiple non-conflicted Merge_Requests target the same branch, THE Conflict_Detector SHALL evaluate whether rebasing one Merge_Request would introduce conflicts for other Merge_Requests targeting the same branch
2. THE Conflict_Detector SHALL use file-path overlap analysis to identify Merge_Requests that modify the same files
3. WHEN two or more Merge_Requests modify the same file, THE Conflict_Detector SHALL flag those Merge_Requests as "potentially conflicting" and exclude them from automatic rebase
4. THE Conflict_Detector SHALL log all pairwise conflict decisions with the involved Merge_Request IDs and overlapping file paths

### Requirement 6: Auto-Rebase Execution

**User Story:** As a developer, I want non-conflicting MRs to be automatically rebased, so that they stay up-to-date with the target branch without manual intervention.

#### Acceptance Criteria

1. WHEN a Merge_Request is classified as "non-conflicted" and has no pairwise conflicts, THE Rebase_Executor SHALL trigger a rebase via the GitLab API `PUT /projects/:id/merge_requests/:merge_request_iid/rebase` endpoint
2. WHEN the rebase API call succeeds, THE Rebase_Executor SHALL log the successful rebase with the Merge_Request IID and timestamp
3. IF the rebase API call fails, THEN THE Rebase_Executor SHALL log the failure reason and skip that Merge_Request for the current cycle
4. THE Rebase_Executor SHALL process Merge_Requests sequentially (one at a time) to avoid race conditions on the target branch
5. WHILE a rebase operation is in progress, THE Rebase_Executor SHALL poll the Merge_Request rebase status until it completes or times out after 120 seconds

### Requirement 7: Scheduling and Polling

**User Story:** As a developer, I want the agent to run on a configurable schedule, so that MRs are kept up-to-date without constant manual triggering.

#### Acceptance Criteria

1. THE Agent_Scheduler SHALL execute the check-and-rebase cycle at a configurable interval (default: every 5 minutes)
2. WHEN the Agent_Scheduler is configured with a custom interval, THE Agent_Scheduler SHALL use that interval for subsequent cycles
3. WHILE a check-and-rebase cycle is already in progress, THE Agent_Scheduler SHALL skip the next scheduled trigger and log that a cycle was skipped
4. THE Agent_Scheduler SHALL support manual triggering of a cycle via an MCP tool invocation

### Requirement 8: Configuration Management

**User Story:** As a developer, I want to configure the agent via environment variables or a config file, so that I can adapt it to different projects and environments.

#### Acceptance Criteria

1. THE MCP_Server SHALL read configuration from environment variables with the following keys: `GITLAB_URL`, `GITLAB_TOKEN`, `GITLAB_PROJECT_PATH`, `POLL_INTERVAL_SECONDS`
2. WHERE a configuration file is provided at a path specified by `CONFIG_FILE_PATH`, THE MCP_Server SHALL read configuration from that file
3. WHEN both environment variables and a configuration file provide the same setting, THE MCP_Server SHALL give precedence to environment variables
4. IF a required configuration value (`GITLAB_URL`, `GITLAB_TOKEN`, `GITLAB_PROJECT_PATH`) is missing, THEN THE MCP_Server SHALL fail to start and output a message listing all missing required values

### Requirement 9: Logging and Observability

**User Story:** As a developer, I want structured logs from the agent, so that I can monitor its behavior and troubleshoot issues.

#### Acceptance Criteria

1. THE MCP_Server SHALL output structured JSON logs to stdout for all significant operations (cycle start, MR discovery, conflict detection, rebase execution, errors)
2. WHEN a rebase cycle completes, THE MCP_Server SHALL log a summary including: total MRs found, MRs skipped due to conflicts, MRs rebased successfully, MRs that failed rebase
3. THE MCP_Server SHALL include a correlation ID in all log entries for a single cycle to enable tracing
4. WHEN an error occurs, THE MCP_Server SHALL log the error with severity level "ERROR" and include the full error context (HTTP status, response body, MR IID)

### Requirement 10: Rate Limiting and API Safety

**User Story:** As a developer, I want the agent to respect GitLab API rate limits, so that it does not get throttled or banned.

#### Acceptance Criteria

1. WHEN the GitLab API returns HTTP status 429 (Too Many Requests), THE GitLab_API_Client SHALL pause all requests and wait for the duration specified in the `Retry-After` header before resuming
2. THE GitLab_API_Client SHALL limit outgoing API requests to a maximum of 10 requests per second
3. WHEN rate limiting is triggered, THE GitLab_API_Client SHALL log a warning with the wait duration and the endpoint that triggered the limit
4. THE GitLab_API_Client SHALL track remaining rate limit quota using the `RateLimit-Remaining` response header and proactively slow down when fewer than 100 requests remain

### Requirement 11: MCP Tool Exposure

**User Story:** As a developer, I want the MCP server to expose specific tools I can invoke, so that I can interact with the rebase agent programmatically.

#### Acceptance Criteria

1. THE MCP_Server SHALL expose a `list_merge_requests` tool that returns all open Merge_Requests with their conflict status
2. THE MCP_Server SHALL expose a `check_conflicts` tool that evaluates pairwise conflicts for all open Merge_Requests and returns the analysis
3. THE MCP_Server SHALL expose a `trigger_rebase_cycle` tool that manually initiates a full check-and-rebase cycle
4. THE MCP_Server SHALL expose a `rebase_single_mr` tool that accepts a Merge_Request IID and rebases it if non-conflicting
5. THE MCP_Server SHALL expose a `get_status` tool that returns the current agent state (last cycle time, next scheduled cycle, active operations)
6. WHEN any tool is invoked, THE MCP_Server SHALL validate input parameters and return a descriptive error for invalid inputs
