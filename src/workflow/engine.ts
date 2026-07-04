import { GitLabClient } from "../gitlab/client.js";
import { Logger } from "../logger/logger.js";
import { CycleResult } from "../types/index.js";
import { discoverEligibleMRs } from "./discovery.js";
import { filterTargetBranchConflicts, detectPairwiseConflicts } from "./conflict-detector.js";
import { rebaseAll } from "./rebase-executor.js";
import { randomUUID } from "node:crypto";

/**
 * Orchestrates a full rebase cycle:
 * 1. Discover open MRs and filter out drafts
 * 2. Detect target branch conflicts
 * 3. Detect pairwise conflicts among non-conflicted MRs
 * 4. Rebase eligible MRs sequentially
 * 5. Produce a cycle summary
 */
export async function runCycle(
  client: GitLabClient,
  logger: Logger
): Promise<CycleResult> {
  const correlationId = randomUUID();
  const cycleLogger = logger.withCorrelationId(correlationId);
  const timestamp = new Date().toISOString();

  cycleLogger.info("Rebase cycle started", { correlationId });

  // Step 1: Discover MRs and filter drafts
  const { eligible: nonDraftMRs, drafts } = await discoverEligibleMRs(client, cycleLogger);
  const totalMRs = nonDraftMRs.length + drafts.length;
  const skippedDraft = drafts.length;

  // Step 2: Filter target branch conflicts
  const { nonConflicted, conflicted } = filterTargetBranchConflicts(nonDraftMRs);
  const skippedConflict = conflicted.length;

  for (const { mr, reason } of conflicted) {
    cycleLogger.info("Skipping conflicted MR", { mrIid: mr.iid, reason });
  }

  // Step 3: Detect pairwise file-path overlaps
  const { eligible, pairwiseWarnings } = await detectPairwiseConflicts(
    nonConflicted,
    client,
    cycleLogger
  );
  const skippedPairwise = nonConflicted.length - eligible.length;

  // Step 4: Rebase eligible MRs
  const report = await rebaseAll(eligible, client, cycleLogger);

  // Step 5: Produce summary
  const result: CycleResult = {
    correlationId,
    timestamp,
    totalMRs,
    skippedDraft,
    skippedConflict,
    skippedPairwise,
    rebased: report.rebased,
    failed: report.failed,
  };

  cycleLogger.info("Rebase cycle completed", {
    totalMRs: result.totalMRs,
    skippedDraft: result.skippedDraft,
    skippedConflict: result.skippedConflict,
    skippedPairwise: result.skippedPairwise,
    rebased: result.rebased,
    failed: result.failed,
  });

  return result;
}
