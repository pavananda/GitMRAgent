# Auto-Rebase Agent Power

Automatically rebases eligible GitLab Merge Requests that aren't conflicted with each other.

## Overview

This power connects to your self-hosted GitLab instance and keeps MRs up-to-date by rebasing them against their target branch. It skips drafts, detects conflicts (both against the target branch and between MRs), and processes rebases sequentially to avoid race conditions.

## Tools

| Tool | Description |
|------|-------------|
| `list_merge_requests` | Returns all open MRs with their draft/conflict status |
| `check_conflicts` | Evaluates pairwise conflicts between MRs (file-path overlap) |
| `trigger_rebase_cycle` | Manually runs the full discover → filter → rebase workflow |
| `rebase_single_mr` | Rebases a specific MR by its IID |
| `get_status` | Shows agent state: last cycle time, next scheduled run, active status |

## Modes

- **Manual** (`AUTO_SCHEDULE=false`): Only responds when you invoke tools via chat
- **Automatic** (`AUTO_SCHEDULE=true`): Runs the rebase cycle every N seconds (default 300)

## Usage Examples

Ask in chat:

- "Show me all open merge requests"
- "Are there any conflicts between MRs?"
- "Rebase MR 1097"
- "Run a full rebase cycle"
- "What's the rebase agent status?"

## Workflow

1. Fetches all open MRs from the configured GitLab project
2. Filters out draft MRs (Draft:/WIP: prefix or API draft flag)
3. Excludes MRs with merge conflicts against target branch
4. Detects pairwise conflicts (two MRs modifying the same files)
5. Rebases eligible MRs one at a time, polling until complete

## Configuration

| Key | Required | Description |
|-----|----------|-------------|
| `GITLAB_URL` | Yes | Your GitLab instance URL |
| `GITLAB_TOKEN` | Yes | PAT with `api` scope |
| `GITLAB_PROJECT_PATH` | Yes | Full project path |
| `POLL_INTERVAL_SECONDS` | No | Auto-cycle interval (default: 300) |
| `AUTO_SCHEDULE` | No | `true` for auto, `false` for manual (default: false) |

## Rate Limiting

The agent respects GitLab API limits:
- Max 10 requests/second
- Honors `Retry-After` on HTTP 429
- Proactive slowdown when remaining quota is low
