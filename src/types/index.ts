// Shared domain types

export interface MergeRequest {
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

export interface MergeRequestChanges {
  iid: number;
  changes: Array<{ old_path: string; new_path: string }>;
}

export interface RebaseResult {
  mrIid: number;
  success: boolean;
  error?: string;
  duration_ms: number;
}

export interface CycleResult {
  correlationId: string;
  timestamp: string;
  totalMRs: number;
  skippedDraft: number;
  skippedConflict: number;
  skippedPairwise: number;
  rebased: number;
  failed: number;
}

export interface ConflictAnalysis {
  targetBranchConflicts: Array<{ mrIid: number; reason: string }>;
  pairwiseWarnings: Array<{ mrIids: [number, number]; overlappingFiles: string[] }>;
  eligible: MergeRequest[];
}

export interface AgentStatus {
  lastCycleTime: string | null;
  nextScheduledCycle: string | null;
  isRunning: boolean;
  cycleInProgress: boolean;
}

export interface LogEntry {
  timestamp: string;
  level: "INFO" | "WARN" | "ERROR";
  message: string;
  correlationId: string;
  context?: Record<string, unknown>;
}

// ============================================================
// MR Review & Comments types
// ============================================================

/** A single file change within an MR diff (includes diff content) */
export interface DiffFile {
  old_path: string;
  new_path: string;
  diff: string;
  new_file: boolean;
  renamed_file: boolean;
  deleted_file: boolean;
}

/** SHA references for positioning inline comments */
export interface DiffRefs {
  base_sha: string;
  head_sha: string;
  start_sha: string;
}

/** Full MR diff response including file-level diffs */
export interface MergeRequestDiff {
  iid: number;
  diff_refs: DiffRefs;
  changes: DiffFile[];
  truncated: boolean;
}

/** Summary of a single file change (no diff content) */
export interface DiffFileSummary {
  file_path: string;
  change_type: "added" | "modified" | "deleted" | "renamed";
  lines_added: number;
  lines_removed: number;
}

/** Aggregate diff summary */
export interface DiffSummary {
  iid: number;
  files: DiffFileSummary[];
  total_files_changed: number;
  total_lines_added: number;
  total_lines_removed: number;
}

/** Parameters for creating an inline discussion */
export interface CreateDiscussionParams {
  body: string;
  position: {
    position_type: "text";
    base_sha: string;
    head_sha: string;
    start_sha: string;
    new_path: string;
    old_path: string;
    new_line?: number | null;
    old_line?: number | null;
  };
}

/** Result of creating a discussion */
export interface CreatedDiscussion {
  id: string;
  notes: Array<{ id: number; body: string; author: string }>;
}

/** Result of creating a note */
export interface CreatedNote {
  id: number;
  body: string;
  author: string;
}

/** A single note within a discussion */
export interface DiscussionNote {
  id: number;
  author: string;
  body: string;
  created_at: string;
  resolved: boolean;
  position?: {
    file_path: string;
    new_line: number | null;
    old_line: number | null;
  } | null;
}

/** A discussion thread on an MR */
export interface Discussion {
  id: string;
  notes: DiscussionNote[];
}
