import { GitLabClient } from "../gitlab/client.js";
import { Logger } from "../logger/logger.js";

export interface ReplyToMrDiscussionInput {
  mrIid: number;
  discussionId: string;
  body: string;
}

export interface ReplyToMrDiscussionOutput { noteId: number; }

export async function replyToMrDiscussion(
  input: ReplyToMrDiscussionInput,
  client: GitLabClient,
  logger: Logger
): Promise<ReplyToMrDiscussionOutput> {
  logger.info("Tool invoked: reply_to_mr_discussion", { mrIid: input.mrIid, discussionId: input.discussionId });

  if (!Number.isInteger(input.mrIid) || input.mrIid <= 0) {
    throw new Error("Invalid input: mrIid must be a positive integer");
  }
  if (!input.discussionId || input.discussionId.trim().length === 0) {
    throw new Error("Invalid input: discussionId must be a non-empty string");
  }
  if (!input.body || input.body.trim().length === 0) {
    throw new Error("Invalid input: comment body must be a non-empty string");
  }
  if (input.body.length > 1_000_000) {
    throw new Error("Invalid input: comment body exceeds maximum length of 1,000,000 characters");
  }

  const result = await client.createDiscussionNote(input.mrIid, input.discussionId, input.body);

  return { noteId: result.id };
}
