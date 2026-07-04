import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { runCycle } from "../src/workflow/engine.js";
import { MergeRequest } from "../src/types/index.js";
import { createLogger } from "../src/logger/logger.js";
import { GitLabClient } from "../src/gitlab/client.js";

/**
 * **Validates: Requirements 9.2**
 *
 * Property 9: Cycle Summary Accuracy
 * The cycle summary counts sum correctly:
 * total = skipped_draft + skipped_conflict + skipped_pairwise + rebased + failed
 */
describe("Property 9: Cycle Summary Accuracy", () => {
  it("cycle summary counts are accurate — total = skippedDraft + skippedConflict + skippedPairwise + rebased + failed", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            draft: fc.boolean(),
            work_in_progress: fc.boolean(),
            has_conflicts: fc.boolean(),
            merge_status: fc.constantFrom("can_be_merged", "cannot_be_merged", "unchecked"),
            titlePrefix: fc.constantFrom("", "Draft: ", "WIP: ", "Feature: "),
          }),
          { minLength: 1, maxLength: 15 }
        ),
        async (mrSpecs) => {
          // Build MRs with unique IIDs
          const mrs: MergeRequest[] = mrSpecs.map((spec, idx) => ({
            iid: idx + 1,
            title: `${spec.titlePrefix}MR ${idx + 1}`,
            state: "opened",
            draft: spec.draft,
            work_in_progress: spec.work_in_progress,
            has_conflicts: spec.has_conflicts,
            merge_status: spec.merge_status,
            target_branch: "main",
            source_branch: `feature/${idx + 1}`,
            web_url: `https://example.com/mr/${idx + 1}`,
          }));

          // Mock client: each MR modifies a unique file (no pairwise conflicts)
          const mockClient: GitLabClient = {
            async listMergeRequests() { return mrs; },
            async getMergeRequestChanges(mrIid: number) {
              return {
                iid: mrIid,
                changes: [{ old_path: `file-${mrIid}.ts`, new_path: `file-${mrIid}.ts` }],
              };
            },
            async rebaseMergeRequest(mrIid: number) {
              return { mrIid, success: true, duration_ms: 1 };
            },
            async getMergeRequest(mrIid: number) {
              return mrs.find((mr) => mr.iid === mrIid) ?? mrs[0];
            },
            async validateConnection() { return true; },
          };

          const logger = createLogger("test-correlation-id");
          const result = await runCycle(mockClient, logger);

          // The key property: counts must sum to total
          const sum =
            result.skippedDraft +
            result.skippedConflict +
            result.skippedPairwise +
            result.rebased +
            result.failed;

          expect(sum).toBe(result.totalMRs);

          // Additional sanity checks
          expect(result.totalMRs).toBe(mrs.length);
          expect(result.rebased).toBeGreaterThanOrEqual(0);
          expect(result.failed).toBeGreaterThanOrEqual(0);
        }
      ),
      { numRuns: 100 }
    );
  });
});
