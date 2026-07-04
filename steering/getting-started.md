# Getting Started with Auto-Rebase Agent

## Quick Start

1. Activate the power to see available tools
2. Use `list_merge_requests` to see what's open
3. Use `check_conflicts` to analyze pairwise conflicts
4. Use `rebase_single_mr` with a specific MR IID to rebase it
5. Use `trigger_rebase_cycle` to run the full automated workflow

## Recommended Workflow

### First time setup
1. Start in manual mode (`AUTO_SCHEDULE=false`)
2. List MRs to verify connectivity
3. Try rebasing one MR to confirm it works
4. Switch to automatic mode when confident

### Daily usage (manual mode)
1. Ask "Show me open MRs" to see the current state
2. Ask "Check for conflicts" to see which MRs overlap
3. Ask "Rebase MR <IID>" for specific MRs you want updated

### Hands-off usage (automatic mode)
1. Set `AUTO_SCHEDULE=true`
2. The agent handles everything in the background
3. Check status periodically with "What's the agent status?"

## Tips

- Draft MRs are always skipped — mark MRs as draft if you don't want them rebased
- If two MRs touch the same files, neither will be auto-rebased (safety measure)
- The agent processes MRs sequentially to avoid race conditions
- Failed rebases are logged but don't stop the cycle — other MRs still get processed
