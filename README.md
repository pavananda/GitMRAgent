# Auto-Rebase Agent

An MCP (Model Context Protocol) server that automatically discovers and rebases eligible GitLab Merge Requests on a self-hosted GitLab instance.

## What it does

- Fetches all open Merge Requests from your GitLab project
- Skips draft MRs (detected via `draft` field, `work_in_progress` field, or `Draft:`/`WIP:` title prefix)
- Filters out MRs with merge conflicts against the target branch
- Detects pairwise conflicts between MRs (file-path overlap analysis)
- Automatically rebases eligible MRs sequentially
- Runs on a configurable schedule (default: every 5 minutes)
- Exposes MCP tools for manual interaction

## Prerequisites

- Node.js 20+
- A GitLab Personal Access Token or Project Access Token with `api` scope
- Access to your self-hosted GitLab instance

## Setup

1. Clone this repository
2. Install dependencies:

```bash
npm install
```

3. Build:

```bash
npm run build
```

## Configuration

Configure via environment variables:

| Variable | Required | Description | Default |
|----------|----------|-------------|---------|
| `GITLAB_URL` | Yes | GitLab instance URL (e.g., `https://git.entaingroup.com`) | — |
| `GITLAB_TOKEN` | Yes | Personal or Project Access Token | — |
| `GITLAB_PROJECT_PATH` | Yes | Project path (e.g., `entain/trading/tradingtools/apps/USSportsTC`) | — |
| `POLL_INTERVAL_SECONDS` | No | Interval between rebase cycles | `300` |
| `CONFIG_FILE_PATH` | No | Path to a JSON config file (env vars take precedence) | — |

### Config file format

```json
{
  "GITLAB_URL": "https://git.entaingroup.com",
  "GITLAB_TOKEN": "glpat-xxxxxxxxxxxx",
  "GITLAB_PROJECT_PATH": "entain/trading/tradingtools/apps/USSportsTC",
  "POLL_INTERVAL_SECONDS": "300"
}
```

## Usage

### Running the MCP server

```bash
GITLAB_URL=https://git.entaingroup.com \
GITLAB_TOKEN=glpat-xxxxxxxxxxxx \
GITLAB_PROJECT_PATH=entain/trading/tradingtools/apps/USSportsTC \
npm start
```

The server communicates via stdio (standard MCP transport).

### MCP Tools

| Tool | Description |
|------|-------------|
| `list_merge_requests` | Returns all open MRs with their conflict status |
| `check_conflicts` | Evaluates pairwise conflicts and returns analysis |
| `trigger_rebase_cycle` | Manually initiates a full check-and-rebase cycle |
| `rebase_single_mr` | Rebases a specific MR by IID (if non-conflicting) |
| `get_status` | Returns agent state (last cycle, next cycle, running status) |

### Adding to your MCP client

Add to your MCP configuration (e.g., Kiro, Claude Desktop):

```json
{
  "mcpServers": {
    "auto-rebase-agent": {
      "command": "node",
      "args": ["path/to/auto-rebase-agent/dist/index.js"],
      "env": {
        "GITLAB_URL": "https://git.entaingroup.com",
        "GITLAB_TOKEN": "glpat-xxxxxxxxxxxx",
        "GITLAB_PROJECT_PATH": "entain/trading/tradingtools/apps/USSportsTC"
      }
    }
  }
}
```

## Development

```bash
# Build
npm run build

# Watch mode
npm run dev

# Run tests
npm test
```

## Architecture

```
MCP Server (stdio transport)
├── Tools (list_merge_requests, check_conflicts, trigger_rebase_cycle, rebase_single_mr, get_status)
├── Scheduler (interval-based polling with concurrency guard)
├── Workflow Engine
│   ├── MR Discovery (fetch open MRs, filter drafts)
│   ├── Conflict Detector (target branch + pairwise file-path overlap)
│   └── Rebase Executor (sequential processing, polling, timeout)
└── GitLab API Client (rate limiter, retry logic, pagination)
```

## Rate Limiting

The agent respects GitLab API rate limits:
- Max 10 requests per second (token bucket)
- Honors `Retry-After` header on HTTP 429
- Proactive slowdown when `RateLimit-Remaining` < 100

## License

MIT
