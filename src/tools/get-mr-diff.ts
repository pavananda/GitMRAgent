import { GitLabClient } from "../gitlab/client.js";
import { Logger } from "../logger/logger.js";
import { MergeRequestDiff } from "../types/index.js";

const MAX_DIFF_SIZE_BYTES = 1_000_000; // 1 MB

export interface GetMrDiffInput { mrIid: number; }
export interface GetMrDiffOutput { diff: MergeRequestDiff; warning?: string; }

export async function getMrDiff(
  input: GetMrDiffInput,
  client: GitLabClient,
  logger: Logger
): Promise<GetMrDiffOutput> {
  logger.info("Tool invoked: get_mr_diff", { mrIid: input.mrIid });

  if (!Number.isInteger(input.mrIid) || input.mrIid <= 0) {
    throw new Error("Invalid input: mrIid must be a positive integer");
  }

  const diff = await client.getMergeRequestDiff(input.mrIid);

  // Check total diff size
  const totalSize = diff.changes.reduce((sum, f) => sum + (f.diff?.length ?? 0), 0);

  if (totalSize > MAX_DIFF_SIZE_BYTES) {
    // Truncate diffs to fit within limit
    let remaining = MAX_DIFF_SIZE_BYTES;
    const truncatedChanges = diff.changes.map((f) => {
      if (remaining <= 0) {
        return { ...f, diff: "[truncated]" };
      }
      if (f.diff.length <= remaining) {
        remaining -= f.diff.length;
        return f;
      }
      const truncated = f.diff.substring(0, remaining) + "\n[truncated]";
      remaining = 0;
      return { ...f, diff: truncated };
    });

    return {
      diff: { ...diff, changes: truncatedChanges, truncated: true },
      warning: `Diff content exceeded 1 MB (${totalSize} bytes). Output has been truncated.`,
    };
  }

  return { diff };
}
