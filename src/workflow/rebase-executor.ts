import { GitLabClient } from "../gitlab/client.js";
import { Logger } from "../logger/logger.js";
import { MergeRequest, RebaseResult } from "../types/index.js";

export interface RebaseReport {
  results: RebaseResult[];
  rebased: number;
  failed: number;
}

export async function rebaseAll(
  mrs: MergeRequest[],
  client: GitLabClient,
  logger: Logger
): Promise<RebaseReport> {
  const results: RebaseResult[] = [];
  let rebased = 0;
  let failed = 0;

  logger.info("Starting sequential rebase processing", { totalMRs: mrs.length });

  for (const mr of mrs) {
    // Check if MR is behind target branch — skip if already up-to-date
    const freshMr = await client.getMergeRequest(mr.iid);
    if (freshMr.diverged_commits_count !== undefined && freshMr.diverged_commits_count === 0) {
      logger.info("Skipping rebase — MR is already up-to-date with target branch", {
        mrIid: mr.iid,
        diverged_commits_count: 0,
      });
      results.push({
        mrIid: mr.iid,
        success: true,
        duration_ms: 0,
        error: "Skipped: already up-to-date",
      });
      continue;
    }

    const result = await rebaseSingle(mr.iid, client, logger);
    results.push(result);

    if (result.success) {
      rebased++;
    } else {
      failed++;
    }
  }

  logger.info("Rebase processing complete", { rebased, failed, total: mrs.length });

  return { results, rebased, failed };
}

export async function rebaseSingle(
  mrIid: number,
  client: GitLabClient,
  logger: Logger
): Promise<RebaseResult> {
  logger.info("Rebasing MR", { mrIid, startedAt: new Date().toISOString() });

  const result = await client.rebaseMergeRequest(mrIid);

  if (result.success) {
    logger.info("Rebase succeeded", {
      mrIid,
      duration_ms: result.duration_ms,
      completedAt: new Date().toISOString(),
    });

    // Post a comment on the MR confirming the rebase
    try {
      await client.createMrNote(
        mrIid,
        `✅ **Rebased by Auto-Rebase Agent** in ${(result.duration_ms / 1000).toFixed(1)}s`
      );
    } catch (commentError) {
      // Don't fail the rebase if commenting fails
      const msg = commentError instanceof Error ? commentError.message : String(commentError);
      logger.warn("Failed to post rebase comment on MR", { mrIid, error: msg });
    }
  } else {
    logger.error("Rebase failed", {
      mrIid,
      error: result.error,
      duration_ms: result.duration_ms,
    });
  }

  return result;
}
