// Raw GitLab API response for a Merge Request
export interface GitLabMergeRequest {
  id: number;
  iid: number;
  title: string;
  state: string;
  draft: boolean;
  work_in_progress: boolean;
  has_conflicts: boolean;
  merge_status: string;
  target_branch: string;
  source_branch: string;
  web_url: string;
  diverged_commits_count?: number;
}

// Raw GitLab API response for MR changes (file diffs)
export interface GitLabMergeRequestChanges {
  iid: number;
  changes: Array<{
    old_path: string;
    new_path: string;
    new_file: boolean;
    renamed_file: boolean;
    deleted_file: boolean;
  }>;
}

// Raw GitLab API response for rebase operation
export interface GitLabRebaseResponse {
  rebase_in_progress: boolean;
  merge_error?: string | null;
}

// ============================================================
// MR Review & Comments - GitLab API response types
// ============================================================

/** Raw GitLab API response for MR changes with full diff content */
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
