# Auto-Rebase Agent — Time Savings Metrics

## Per-Tool Savings

| Tool | Manual Effort | With MCP Agent | Time Saved per Use |
|------|--------------|----------------|-------------------|
| `list_merge_requests` | Open GitLab → navigate to MR list → scan statuses → note conflicts | Single command, instant structured output | ~1–2 min |
| `check_conflicts` | Open each MR → check conflict status → cross-reference file overlaps between MRs pairwise | Automated pairwise analysis in one call | ~5–15 min (scales with MR count) |
| `trigger_rebase_cycle` | For each eligible MR: open it → click rebase → wait → check result → repeat | One command rebases all eligible MRs sequentially | ~3–5 min per MR × N MRs |
| `rebase_single_mr` | Open MR → verify no conflicts → click rebase → wait → confirm | Single command with polling | ~2–3 min |
| `get_mr_diff` | Open MR → Changes tab → scroll through all files | Instant full diff in context | ~1–2 min |
| `get_mr_diff_summary` | Open MR → Changes tab → mentally tally file counts and line changes | Structured summary with line counts | ~2–3 min |
| `post_mr_inline_comment` | Navigate to file → find line → click → type → submit | Single command | ~1–2 min |
| `post_mr_comment` | Open MR → scroll to comment box → type → submit | Single command | ~30 sec–1 min |
| `get_mr_discussions` | Open MR → scroll through all discussion threads | Structured data, all threads at once | ~1–2 min |
| `reply_to_mr_discussion` | Find thread → click reply → type → submit | Single command | ~1 min |
| `resolve_mr_discussion` | Find thread → click resolve | Single command | ~30 sec |

## Aggregate Estimates (Typical Team Workflow)

| Scenario | Manual Time | With Agent | Savings |
|----------|------------|------------|---------|
| Daily triage (10 open MRs, check conflicts, rebase 3) | ~30–45 min | ~2 min (3 commands) | **~85–95%** |
| Code review cycle (read diff, post 5 inline comments, 1 general comment) | ~15–20 min | ~5 min (conversational) | **~65–75%** |
| Weekly rebase maintenance (20 MRs, 8 need rebase) | ~40–60 min | ~3 min (one trigger cycle) | **~90–95%** |

## Key Insights

- **Pairwise conflict detection** is the highest-value tool. Manually comparing N MRs for file overlaps is O(N²) — with 10 MRs that's 45 pairs to reason about. The agent does it in seconds.
- **Rebase automation** eliminates repetitive wait-and-check cycles that interrupt developer flow.
- **Structured output** means no context-switching to the GitLab UI for routine checks.

## Weekly Savings Summary

For a team with 10–20 active MRs:

- **Rebase/conflict management:** ~1–2 hours saved per week
- **Code review workflow:** ~30–60 min saved per week
- **Total estimated savings:** ~1.5–3 hours per developer per week
