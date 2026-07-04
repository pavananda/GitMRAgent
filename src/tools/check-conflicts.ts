import { GitLabClient } from "../gitlab/client.js";
import { Logger } from "../logger/logger.js";
import { ConflictAnalysis } from "../types/index.js";
import { discoverEligibleMRs } from "../workflow/discovery.js";
import { analyzeConflicts } from "../workflow/conflict-detector.js";

export interface CheckConflictsOutput {
  analysis: ConflictAnalysis;
}

/**
 * Tool: check_conflicts
 * Evaluates pairwise conflicts for all open MRs and returns the analysis.
 */
export async function checkConflicts(
  client: GitLabClient,
  logger: Logger
): Promise<CheckConflictsOutput> {
  logger.info("Tool invoked: check_conflicts");

  // Get non-draft MRs
  const { eligible: nonDraftMRs } = await discoverEligibleMRs(client, logger);

  // Run full conflict analysis
  const analysis = await analyzeConflicts(nonDraftMRs, client, logger);

  logger.info("check_conflicts complete", {
    targetBranchConflicts: analysis.targetBranchConflicts.length,
    pairwiseWarnings: analysis.pairwiseWarnings.length,
    eligible: analysis.eligible.length,
  });

  return { analysis };
}
