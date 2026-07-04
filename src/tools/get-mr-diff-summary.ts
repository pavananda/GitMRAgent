import { GitLabClient } from "../gitlab/client.js";
import { Logger } from "../logger/logger.js";
import { DiffFileSummary, DiffSummary } from "../types/index.js";

export interface GetMrDiffSummaryInput { mrIid: number; }
export interface GetMrDiffSummaryOutput { summary: DiffSummary; }

/**
 * Parses a unified diff string to count added and removed lines.
 * Lines starting with '+' (excluding '+++' header) are additions.
 * Lines starting with '-' (excluding '---' header) are removals.
 */
export function countDiffLines(diff: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;

  const lines = diff.split("\n");
  for (const line of lines) {
    if (line.startsWith("+++")) continue;
    if (line.startsWith("---")) continue;
    if (line.startsWith("+")) added++;
    else if (line.startsWith("-")) removed++;
  }

  return { added, removed };
}

export async function getMrDiffSummary(
  input: GetMrDiffSummaryInput,
  client: GitLabClient,
  logger: Logger
): Promise<GetMrDiffSummaryOutput> {
  logger.info("Tool invoked: get_mr_diff_summary", { mrIid: input.mrIid });

  if (!Number.isInteger(input.mrIid) || input.mrIid <= 0) {
    throw new Error("Invalid input: mrIid must be a positive integer");
  }

  const diff = await client.getMergeRequestDiff(input.mrIid);

  const files: DiffFileSummary[] = diff.changes.map((f) => {
    let change_type: DiffFileSummary["change_type"];
    if (f.new_file) change_type = "added";
    else if (f.deleted_file) change_type = "deleted";
    else if (f.renamed_file) change_type = "renamed";
    else change_type = "modified";

    const { added, removed } = countDiffLines(f.diff || "");

    return {
      file_path: f.new_path || f.old_path,
      change_type,
      lines_added: added,
      lines_removed: removed,
    };
  });

  const summary: DiffSummary = {
    iid: input.mrIid,
    files,
    total_files_changed: files.length,
    total_lines_added: files.reduce((sum, f) => sum + f.lines_added, 0),
    total_lines_removed: files.reduce((sum, f) => sum + f.lines_removed, 0),
  };

  return { summary };
}
