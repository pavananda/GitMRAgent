# Auto-Rebase Agent — Setup Guide

## What Is This?

An MCP server that automatically rebases your GitLab Merge Requests. It connects to your self-hosted GitLab instance, finds open MRs that aren't conflicted, and rebases them — either on a schedule or when you ask via Kiro chat.

## Prerequisites

- **Node.js 20+** installed on your machine
- A **GitLab Personal Access Token** with `api` scope

That's it. No `npm install` needed — the server is a single pre-built file.

---

## Setup Steps

### Step 1: Get the `dist/index.js` file

Copy the `dist/index.js` file to any location on your machine. For example:

```
C:\Tools\auto-rebase-agent\index.js
```

> This is a self-contained bundle (~30KB). No `node_modules` or `npm install` required.

### Step 2: Create a GitLab Access Token

1. Go to GitLab → Settings → Access Tokens
2. Create a token with `api` scope
3. Copy the token value

### Step 3: Add to Kiro MCP Config

Open (or create) your MCP config file at:

```
~/.kiro/settings/mcp.json
```

> On Windows: `C:\Users\<YourUsername>\.kiro\settings\mcp.json`

Add this content:

```json
{
  "mcpServers": {
    "auto-rebase-agent": {
      "command": "node",
      "args": ["C:/Tools/auto-rebase-agent/index.js"],
      "env": {
        "GITLAB_URL": "https://git.entaingroup.com",
        "GITLAB_TOKEN": "<your-token-here>",
        "GITLAB_PROJECT_PATH": "entain/trading/tradingtools/apps/USSportsTC",
        "POLL_INTERVAL_SECONDS": "300",
        "AUTO_SCHEDULE": "false"
      },
      "disabled": false,
      "autoApprove": [
        "list_merge_requests",
        "check_conflicts",
        "get_status",
        "trigger_rebase_cycle",
        "rebase_single_mr"
      ]
    }
  }
}
```

**Replace:**
| Placeholder | With |
|---|---|
| `C:/Tools/auto-rebase-agent/index.js` | Actual path to `index.js` on your machine |
| `<your-token-here>` | Your GitLab PAT |
| `GITLAB_PROJECT_PATH` | Your project path (change if different project) |

### Step 4: Restart Kiro

Kiro auto-detects config changes. If it doesn't pick up the server:
- Command Palette → search "MCP" → "Reconnect MCP Servers"

### Step 5: Verify It Works

Type in Kiro chat:

> "List all open merge requests"

You should see your project's open MRs with their status.

---

## Choose Your Mode

| `AUTO_SCHEDULE` value | Mode | Behavior |
|---|---|---|
| `"false"` | **Manual** | Agent only acts when you ask via chat |
| `"true"` | **Automatic** | Agent auto-rebases eligible MRs every 5 minutes |

**Recommendation:** Start with `"false"`, test a few MRs manually, then switch to `"true"`.

---

## What You Can Ask

Once the server is running, just type naturally in Kiro chat:

| What you say | What happens |
|---|---|
| "Show me all open MRs" | Lists MRs with draft/conflict status |
| "Check for conflicts between MRs" | Runs pairwise file-overlap analysis |
| "Rebase MR 1097" | Rebases that specific MR |
| "Run a full rebase cycle" | Triggers the complete workflow |
| "What's the agent status?" | Shows last run, next run, current state |

---

## How It Works

```
You ask in Kiro chat
    ↓
Kiro calls the MCP tool
    ↓
Auto-Rebase Agent
    ├── 1. Fetches all open MRs from GitLab
    ├── 2. Skips draft MRs (Draft:/WIP: prefix or API flag)
    ├── 3. Skips MRs with merge conflicts
    ├── 4. Detects pairwise conflicts (two MRs touching same files)
    └── 5. Rebases eligible MRs one at a time
    ↓
Result shown in chat
```

---

## Configuration Reference

| Variable | Required | Description | Default |
|---|---|---|---|
| `GITLAB_URL` | Yes | GitLab instance URL | — |
| `GITLAB_TOKEN` | Yes | PAT with `api` scope | — |
| `GITLAB_PROJECT_PATH` | Yes | Full project path | — |
| `POLL_INTERVAL_SECONDS` | No | Seconds between auto cycles | `300` |
| `AUTO_SCHEDULE` | No | `"true"` = auto, `"false"` = manual | `false` |

---

## Troubleshooting

| Problem | Solution |
|---|---|
| Server not showing up | Check path to `index.js` is correct and Node 20+ is installed |
| Auth error (401/403) | Verify token has `api` scope and isn't expired |
| Project not found (404) | Check `GITLAB_PROJECT_PATH` matches exactly |
| MR not rebasing | It's either a draft or has conflicts — those are skipped by design |
| "Command not found: node" | Add Node.js to your system PATH |

---

## Security

- Store your token in the **user-level** config (`~/.kiro/settings/mcp.json`) — not in a workspace file that could be committed
- Tokens are never logged or exposed in tool responses
- All communication with GitLab uses HTTPS
