# Sequence Diagrams

## 1. Auto-Rebase Flow

```mermaid
sequenceDiagram
    participant User as User (Kiro Chat)
    participant Kiro as Kiro IDE
    participant MCP as MCP Server
    participant GL as GitLab API

    User->>Kiro: "Rebase MR 1097"
    Kiro->>MCP: rebase_single_mr(mrIid: 1097)
    
    MCP->>GL: GET /merge_requests/1097
    GL-->>MCP: MR details (state, conflicts, draft, diverged_commits_count)
    
    alt MR is draft
        MCP-->>Kiro: Error: "MR is a draft"
    else MR has conflicts
        MCP-->>Kiro: Error: "MR has conflicts"
    else diverged_commits_count = 0
        MCP-->>Kiro: Skipped: "Already up-to-date"
    else Eligible for rebase
        MCP->>GL: PUT /merge_requests/1097/rebase
        GL-->>MCP: { rebase_in_progress: true }
        
        loop Poll until complete (max 120s)
            MCP->>GL: GET /merge_requests/1097
            GL-->>MCP: { rebase_in_progress: false }
        end
        
        MCP->>GL: POST /merge_requests/1097/notes (✅ Rebased comment)
        GL-->>MCP: { noteId: 123 }
        
        MCP-->>Kiro: { success: true, duration_ms: 3240 }
    end
    
    Kiro-->>User: "✅ MR !1097 rebased successfully"
```

## 2. Full Rebase Cycle Flow

```mermaid
sequenceDiagram
    participant User as User (Kiro Chat)
    participant Kiro as Kiro IDE
    participant MCP as MCP Server
    participant GL as GitLab API

    User->>Kiro: "Run full rebase cycle"
    Kiro->>MCP: trigger_rebase_cycle()
    
    Note over MCP: Step 1: Discover MRs
    MCP->>GL: GET /merge_requests?state=opened (paginated)
    GL-->>MCP: [MR1, MR2, MR3, MR4, MR5]
    
    Note over MCP: Step 2: Filter Drafts
    MCP->>MCP: Remove drafts (draft=true, WIP:, Draft:)
    Note right of MCP: MR2, MR4 excluded (drafts)
    
    Note over MCP: Step 3: Filter Conflicts
    MCP->>MCP: Remove has_conflicts=true, cannot_be_merged
    Note right of MCP: MR5 excluded (conflicted)
    
    Note over MCP: Step 4: Pairwise Conflict Check
    MCP->>GL: GET /merge_requests/1/changes
    GL-->>MCP: { changes: [file-a.ts] }
    MCP->>GL: GET /merge_requests/3/changes
    GL-->>MCP: { changes: [file-b.ts] }
    MCP->>MCP: Check file overlap between MR1 & MR3
    Note right of MCP: No overlap → both eligible
    
    Note over MCP: Step 5: Rebase Eligible MRs (sequential)
    MCP->>GL: GET /merge_requests/1 (check diverged_commits_count)
    GL-->>MCP: { diverged_commits_count: 3 }
    MCP->>GL: PUT /merge_requests/1/rebase
    GL-->>MCP: { rebase_in_progress: true }
    MCP->>GL: GET /merge_requests/1 (poll)
    GL-->>MCP: { rebase_in_progress: false }
    MCP->>GL: POST /merge_requests/1/notes (✅ comment)
    
    MCP->>GL: GET /merge_requests/3 (check diverged_commits_count)
    GL-->>MCP: { diverged_commits_count: 0 }
    Note right of MCP: MR3 skipped (already up-to-date)
    
    MCP-->>Kiro: { total: 5, skippedDraft: 2, skippedConflict: 1, rebased: 1, failed: 0 }
    Kiro-->>User: "Cycle complete: 1 rebased, 2 drafts skipped, 1 conflict skipped"
```

## 3. MR Review & Comment Flow

```mermaid
sequenceDiagram
    participant User as User (Kiro Chat)
    participant Kiro as Kiro IDE
    participant MCP as MCP Server
    participant GL as GitLab API

    User->>Kiro: "Review MR 1096"
    
    Note over Kiro: Step 1: Fetch diff
    Kiro->>MCP: get_mr_diff(mrIid: 1096)
    MCP->>GL: GET /merge_requests/1096/changes
    GL-->>MCP: { diff_refs, changes: [{file, diff}, ...] }
    MCP-->>Kiro: Full diff content (files + line changes)
    
    Note over Kiro: Step 2: AI analyzes the code
    Kiro->>Kiro: Analyze diff for issues, suggestions
    
    Note over Kiro: Step 3: Post inline comments
    Kiro->>MCP: post_mr_inline_comment(mrIid: 1096, file: "service.ts", line: 42, body: "suggestion...")
    MCP->>GL: GET /merge_requests/1096/changes (get diff_refs)
    GL-->>MCP: { diff_refs: { base_sha, head_sha, start_sha } }
    MCP->>GL: POST /merge_requests/1096/discussions (with position)
    GL-->>MCP: { id: "abc123", notes: [{id: 456}] }
    MCP-->>Kiro: { discussionId: "abc123", noteId: 456 }
    
    Note over Kiro: Step 4: Post general comment
    Kiro->>MCP: post_mr_comment(mrIid: 1096, body: "Overall review summary...")
    MCP->>GL: POST /merge_requests/1096/notes
    GL-->>MCP: { id: 789 }
    MCP-->>Kiro: { noteId: 789 }
    
    Kiro-->>User: "Review posted: 3 inline comments + 1 summary"
```

## 4. Fetch & Reply to Discussions Flow

```mermaid
sequenceDiagram
    participant User as User (Kiro Chat)
    participant Kiro as Kiro IDE
    participant MCP as MCP Server
    participant GL as GitLab API

    User->>Kiro: "Show discussions on MR 1096"
    Kiro->>MCP: get_mr_discussions(mrIid: 1096)
    MCP->>GL: GET /merge_requests/1096/discussions (paginated)
    GL-->>MCP: [Discussion1, Discussion2, ...]
    MCP-->>Kiro: { discussions: [...] }
    Kiro-->>User: Shows discussions with authors, content, resolved status

    User->>Kiro: "Reply to discussion abc123: Fixed in latest commit"
    Kiro->>MCP: reply_to_mr_discussion(mrIid: 1096, discussionId: "abc123", body: "Fixed...")
    MCP->>GL: POST /merge_requests/1096/discussions/abc123/notes
    GL-->>MCP: { id: 999 }
    MCP-->>Kiro: { noteId: 999 }
    Kiro-->>User: "Reply posted"

    User->>Kiro: "Resolve discussion abc123"
    Kiro->>MCP: resolve_mr_discussion(mrIid: 1096, discussionId: "abc123", resolved: true)
    MCP->>GL: PUT /merge_requests/1096/discussions/abc123
    GL-->>MCP: { id: "abc123", notes: [...] }
    MCP-->>Kiro: { discussion: { resolved: true } }
    Kiro-->>User: "Discussion resolved ✅"
```
