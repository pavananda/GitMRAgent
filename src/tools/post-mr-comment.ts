import { GitLabClient } from "../gitlab/client.js";
import { Logger } from "../logger/logger.js";

export interface PostMrCommentInput { mrIid: number; body: string; }
export interface PostMrCommentOutput { noteId: number; message: string; }

export async function postMrComment(
  input: PostMrCommentInput,
  client: GitLabClient,
  logger: Logger
): Promise<PostMrCommentOutput> {
  logger.info("Tool invoked: post_mr_comment", { mrIid: input.mrIid });

  if (!Number.isInteger(input.mrIid) || input.mrIid <= 0) {
    throw new Error("Invalid input: mrIid must be a positive integer");
  }
  if (!input.body || input.body.trim().length === 0) {
    throw new Error("Invalid input: comment body must be a non-empty string");
  }
  if (input.body.length > 1_000_000) {
    throw new Error("Invalid input: comment body exceeds maximum length of 1,000,000 characters");
  }

  const result = await client.createMrNote(input.mrIid, input.body);

  return {
    noteId: result.id,
    message: "Comment posted successfully",
  };
}
