import { GitLabClient } from "../gitlab/client.js";
import { Logger } from "../logger/logger.js";
import { Discussion } from "../types/index.js";

export interface ResolveMrDiscussionInput {
  mrIid: number;
  discussionId: string;
  resolved: boolean;
}

export interface ResolveMrDiscussionOutput { discussion: Discussion; }

export async function resolveMrDiscussion(
  input: ResolveMrDiscussionInput,
  client: GitLabClient,
  logger: Logger
): Promise<ResolveMrDiscussionOutput> {
  logger.info("Tool invoked: resolve_mr_discussion", { mrIid: input.mrIid, discussionId: input.discussionId, resolved: input.resolved });

  if (!Number.isInteger(input.mrIid) || input.mrIid <= 0) {
    throw new Error("Invalid input: mrIid must be a positive integer");
  }
  if (!input.discussionId || input.discussionId.trim().length === 0) {
    throw new Error("Invalid input: discussionId must be a non-empty string");
  }
  if (typeof input.resolved !== "boolean") {
    throw new Error("Invalid input: resolved must be a boolean");
  }

  const discussion = await client.updateDiscussionResolved(input.mrIid, input.discussionId, input.resolved);

  return { discussion };
}
