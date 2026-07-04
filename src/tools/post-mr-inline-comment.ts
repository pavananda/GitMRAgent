import { GitLabClient } from "../gitlab/client.js";
import { Logger } from "../logger/logger.js";
import { CreateDiscussionParams } from "../types/index.js";

export interface PostMrInlineCommentInput {
  mrIid: number;
  filePath: string;
  line: number;
  lineType: "new" | "old";
  body: string;
}

export interface PostMrInlineCommentOutput {
  discussionId: string;
  noteId: number;
}

export async function postMrInlineComment(
  input: PostMrInlineCommentInput,
  client: GitLabClient,
  logger: Logger
): Promise<PostMrInlineCommentOutput> {
  logger.info("Tool invoked: post_mr_inline_comment", { mrIid: input.mrIid, filePath: input.filePath, line: input.line });

  if (!Number.isInteger(input.mrIid) || input.mrIid <= 0) {
    throw new Error("Invalid input: mrIid must be a positive integer");
  }
  if (!input.filePath || input.filePath.trim().length === 0) {
    throw new Error("Invalid input: filePath must be a non-empty string");
  }
  if (!Number.isInteger(input.line) || input.line <= 0) {
    throw new Error("Invalid input: line must be a positive integer");
  }
  if (input.lineType !== "new" && input.lineType !== "old") {
    throw new Error('Invalid input: lineType must be "new" or "old"');
  }
  if (!input.body || input.body.trim().length === 0) {
    throw new Error("Invalid input: comment body must be a non-empty string");
  }
  if (input.body.length > 1_000_000) {
    throw new Error("Invalid input: comment body exceeds maximum length of 1,000,000 characters");
  }

  // Fetch diff refs for positioning
  const diff = await client.getMergeRequestDiff(input.mrIid);

  const params: CreateDiscussionParams = {
    body: input.body,
    position: {
      position_type: "text",
      base_sha: diff.diff_refs.base_sha,
      head_sha: diff.diff_refs.head_sha,
      start_sha: diff.diff_refs.start_sha,
      new_path: input.filePath,
      old_path: input.filePath,
      new_line: input.lineType === "new" ? input.line : null,
      old_line: input.lineType === "old" ? input.line : null,
    },
  };

  const result = await client.createMrDiscussion(input.mrIid, params);

  return {
    discussionId: result.id,
    noteId: result.notes[0]?.id ?? 0,
  };
}
