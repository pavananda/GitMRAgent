import { GitLabClient } from "../gitlab/client.js";
import { Logger } from "../logger/logger.js";
import { MergeRequest } from "../types/index.js";
import { filterTargetBranchConflicts } from "../workflow/conflict-detector.js";
import { isDraft } from "../workflow/discovery.js";

export interface MergeRequestWithStatus extends MergeRequest {
  isDraft: boolean;
  conflictStatus: "non-conflicted" | "conflicted" | "cannot_be_merged";
}

export interface ListMergeRequestsOutput {
  mergeRequests: MergeRequestWithStatus[];
}

/**
 * Tool: list_merge_requests
 * Returns all open MRs with their conflict status.
 */
export async function listMergeRequests(
  client: GitLabClient,
  logger: Logger
): Promise<ListMergeRequestsOutput> {
  logger.info("Tool invoked: list_merge_requests");

  const allMRs = await client.listMergeRequests("opened");

  const mergeRequests: MergeRequestWithStatus[] = allMRs.map((mr) => {
    let conflictStatus: "non-conflicted" | "conflicted" | "cannot_be_merged";

    if (mr.has_conflicts) {
      conflictStatus = "conflicted";
    } else if (mr.merge_status === "cannot_be_merged") {
      conflictStatus = "cannot_be_merged";
    } else {
      conflictStatus = "non-conflicted";
    }

    return {
      ...mr,
      isDraft: isDraft(mr),
      conflictStatus,
    };
  });

  logger.info("list_merge_requests complete", { count: mergeRequests.length });

  return { mergeRequests };
}
