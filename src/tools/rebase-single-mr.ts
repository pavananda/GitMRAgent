import { GitLabClient } from "../gitlab/client.js";
import { Logger } from "../logger/logger.js";
import { RebaseResult } from "../types/index.js";
import { rebaseSingle } from "../workflow/rebase-executor.js";
import { isDraft } from "../workflow/discovery.js";

export interface RebaseSingleMrInput {
  mrIid: number;
}

export interface RebaseSingleMrOutput {
  result: RebaseResult;
}

/**
 * Tool: rebase_single_mr
 * Accepts a MR IID and rebases it if non-conflicting.
 */
export async function rebaseSingleMr(
  input: RebaseSingleMrInput,
  client: GitLabClient,
  logger: Logger
): Promise<RebaseSingleMrOutput> {
  logger.info("Tool invoked: rebase_single_mr", { mrIid: input.mrIid });

  if (
    input.mrIid === null ||
    input.mrIid === undefined ||
    typeof input.mrIid !== "number" ||
    !Number.isInteger(input.mrIid) ||
    input.mrIid <= 0
  ) {
    throw new Error("Invalid input: mrIid must be a positive integer");
  }

  // Fetch the MR to check its status
  const mr = await client.getMergeRequest(input.mrIid);

  // Check if it's a draft
  if (isDraft(mr)) {
    return {
      result: {
        mrIid: input.mrIid,
        success: false,
        error: "Cannot rebase: MR is a draft",
        duration_ms: 0,
      },
    };
  }

  // Check for conflicts
  if (mr.has_conflicts) {
    return {
      result: {
        mrIid: input.mrIid,
        success: false,
        error: "Cannot rebase: MR has conflicts with target branch",
        duration_ms: 0,
      },
    };
  }

  if (mr.merge_status === "cannot_be_merged") {
    return {
      result: {
        mrIid: input.mrIid,
        success: false,
        error: "Cannot rebase: MR merge status is 'cannot_be_merged'",
        duration_ms: 0,
      },
    };
  }

  // Perform the rebase
  const result = await rebaseSingle(input.mrIid, client, logger);

  return { result };
}
