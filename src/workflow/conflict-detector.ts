import { GitLabClient } from "../gitlab/client.js";
import { Logger } from "../logger/logger.js";
import { MergeRequest, MergeRequestChanges, ConflictAnalysis } from "../types/index.js";

export interface ConflictResult {
  nonConflicted: MergeRequest[];
  conflicted: Array<{ mr: MergeRequest; reason: string }>;
}

export interface PairwiseResult {
  eligible: MergeRequest[];
  pairwiseWarnings: Array<{ mrIids: [number, number]; overlappingFiles: string[] }>;
}

/**
 * Phase 1: Filter out MRs that have conflicts with their target branch.
 * Excludes MRs where has_conflicts === true OR merge_status === "cannot_be_merged".
 */
export function filterTargetBranchConflicts(mrs: MergeRequest[]): ConflictResult {
  const nonConflicted: MergeRequest[] = [];
  const conflicted: Array<{ mr: MergeRequest; reason: string }> = [];

  for (const mr of mrs) {
    if (mr.has_conflicts === true) {
      conflicted.push({ mr, reason: "has_conflicts" });
    } else if (mr.merge_status === "cannot_be_merged") {
      conflicted.push({ mr, reason: "merge_status_cannot_be_merged" });
    } else {
      nonConflicted.push(mr);
    }
  }

  return { nonConflicted, conflicted };
}

/**
 * Phase 2: Detect pairwise conflicts via file-path overlap for MRs targeting the same branch.
 * Groups MRs by target_branch, fetches file changes, and checks for shared file paths.
 */
export async function detectPairwiseConflicts(
  mrs: MergeRequest[],
  client: GitLabClient,
  logger: Logger
): Promise<PairwiseResult> {
  const pairwiseWarnings: Array<{ mrIids: [number, number]; overlappingFiles: string[] }> = [];

  // Group MRs by target_branch
  const branchGroups = new Map<string, MergeRequest[]>();
  for (const mr of mrs) {
    const group = branchGroups.get(mr.target_branch) ?? [];
    group.push(mr);
    branchGroups.set(mr.target_branch, group);
  }

  // For each group with more than one MR, fetch changes and check for overlaps
  for (const [branch, group] of branchGroups) {
    if (group.length < 2) {
      continue;
    }

    // Fetch file changes for each MR in the group
    const changesMap = new Map<number, Set<string>>();
    for (const mr of group) {
      try {
        const changes: MergeRequestChanges = await client.getMergeRequestChanges(mr.iid);
        const filePaths = new Set<string>();
        for (const change of changes.changes) {
          filePaths.add(change.old_path);
          filePaths.add(change.new_path);
        }
        changesMap.set(mr.iid, filePaths);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.warn("Failed to fetch changes for MR, skipping pairwise check", {
          mrIid: mr.iid,
          error: message,
        });
      }
    }

    // Check each pair for file-path overlap
    const groupMrs = group.filter((mr) => changesMap.has(mr.iid));
    for (let i = 0; i < groupMrs.length; i++) {
      for (let j = i + 1; j < groupMrs.length; j++) {
        const mrA = groupMrs[i];
        const mrB = groupMrs[j];
        const filesA = changesMap.get(mrA.iid)!;
        const filesB = changesMap.get(mrB.iid)!;

        const overlapping: string[] = [];
        for (const file of filesA) {
          if (filesB.has(file)) {
            overlapping.push(file);
          }
        }

        if (overlapping.length > 0) {
          pairwiseWarnings.push({
            mrIids: [mrA.iid, mrB.iid],
            overlappingFiles: overlapping.sort(),
          });

          logger.info("Pairwise overlap warning", {
            mrIids: [mrA.iid, mrB.iid],
            targetBranch: branch,
            overlappingFiles: overlapping.sort(),
          });
        }
      }
    }
  }

  const eligible = mrs;

  return { eligible, pairwiseWarnings };
}

/**
 * Full conflict analysis combining both phases.
 * Phase 1: Filter target branch conflicts.
 * Phase 2: Detect pairwise conflicts on non-conflicted MRs.
 */
export async function analyzeConflicts(
  mrs: MergeRequest[],
  client: GitLabClient,
  logger: Logger
): Promise<ConflictAnalysis> {
  // Phase 1: Filter out MRs with target branch conflicts
  const { nonConflicted, conflicted } = filterTargetBranchConflicts(mrs);

  const targetBranchConflicts = conflicted.map((c) => ({
    mrIid: c.mr.iid,
    reason: c.reason,
  }));

  // Phase 2: Detect pairwise file-path overlaps among non-conflicted MRs
  const { eligible, pairwiseWarnings } = await detectPairwiseConflicts(
    nonConflicted,
    client,
    logger
  );

  return {
    targetBranchConflicts,
    pairwiseWarnings,
    eligible,
  };
}
