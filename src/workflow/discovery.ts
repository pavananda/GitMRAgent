import { GitLabClient } from "../gitlab/client.js";
import { Logger } from "../logger/logger.js";
import { MergeRequest } from "../types/index.js";

export interface DiscoveryResult {
  eligible: MergeRequest[];
  drafts: MergeRequest[];
}

/**
 * Determines if a merge request is a draft.
 * A MR is considered a draft if:
 * - mr.draft === true
 * - mr.work_in_progress === true
 * - mr.title starts with "Draft:" (case-insensitive)
 * - mr.title starts with "WIP:" (case-insensitive)
 */
export function isDraft(mr: MergeRequest): boolean {
  if (mr.draft === true) {
    return true;
  }

  if (mr.work_in_progress === true) {
    return true;
  }

  const titleLower = mr.title.toLowerCase();

  if (titleLower.startsWith("draft:")) {
    return true;
  }

  if (titleLower.startsWith("wip:")) {
    return true;
  }

  return false;
}

/**
 * Discovers eligible MRs by fetching all open MRs and filtering out drafts.
 * Logs each excluded draft with its IID and the reason for exclusion.
 */
export async function discoverEligibleMRs(
  client: GitLabClient,
  logger: Logger
): Promise<DiscoveryResult> {
  const allMRs = await client.listMergeRequests("opened");

  const eligible: MergeRequest[] = [];
  const drafts: MergeRequest[] = [];

  for (const mr of allMRs) {
    if (isDraft(mr)) {
      const reason = getDraftReason(mr);
      logger.info("Excluding draft MR", { mrIid: mr.iid, reason });
      drafts.push(mr);
    } else {
      eligible.push(mr);
    }
  }

  logger.info("Discovery complete", {
    total: allMRs.length,
    eligible: eligible.length,
    drafts: drafts.length,
  });

  return { eligible, drafts };
}

function getDraftReason(mr: MergeRequest): string {
  if (mr.draft === true) {
    return "draft field is true";
  }

  if (mr.work_in_progress === true) {
    return "work_in_progress field is true";
  }

  const titleLower = mr.title.toLowerCase();

  if (titleLower.startsWith("draft:")) {
    return 'title starts with "Draft:"';
  }

  if (titleLower.startsWith("wip:")) {
    return 'title starts with "WIP:"';
  }

  return "unknown";
}
