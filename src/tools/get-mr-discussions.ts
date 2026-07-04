import { GitLabClient } from "../gitlab/client.js";
import { Logger } from "../logger/logger.js";
import { Discussion } from "../types/index.js";

export interface GetMrDiscussionsInput { mrIid: number; }
export interface GetMrDiscussionsOutput { discussions: Discussion[]; }

export async function getMrDiscussions(
  input: GetMrDiscussionsInput,
  client: GitLabClient,
  logger: Logger
): Promise<GetMrDiscussionsOutput> {
  logger.info("Tool invoked: get_mr_discussions", { mrIid: input.mrIid });

  if (!Number.isInteger(input.mrIid) || input.mrIid <= 0) {
    throw new Error("Invalid input: mrIid must be a positive integer");
  }

  const discussions = await client.listMrDiscussions(input.mrIid);

  return { discussions };
}
