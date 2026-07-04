import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { detectPairwiseConflicts } from "../src/workflow/conflict-detector.js";
import { MergeRequest, MergeRequestChanges } from "../src/types/index.js";
import { createLogger } from "../src/logger/logger.js";
import { GitLabClient } from "../src/gitlab/client.js";

/**
 * **Validates: Requirements 1.1, 1.2, 2.1, 2.2**
 *
 * Property 1: Bug Condition — File-Path Overlap Incorrectly Excludes MRs
 *
 * For all inputs satisfying the bug condition (two MRs target the same branch
 * AND share at least one file path), detectPairwiseConflicts SHALL keep all
 * overlapping MRs in the `eligible` array AND report the overlap in `pairwiseWarnings`.
 *
 * EXPECTED: This test FAILS on unfixed code, confirming the bug exists.
 * MRs are currently excluded from eligible when they share file paths.
 */
describe("Property 1: Bug Condition — File-Path Overlap Incorrectly Excludes MRs", () => {
  // Arbitrary for realistic file path segments
  const fileSegmentArb = fc
    .array(
      fc.constantFrom(
        "a", "b", "c", "d", "e", "f", "src", "lib", "utils", "index", "helpers"
      ),
      { minLength: 1, maxLength: 3 }
    )
    .map((parts) => parts.join(""));

  const filePathArb = fc
    .tuple(
      fc.array(fileSegmentArb, { minLength: 1, maxLength: 3 }),
      fc.constantFrom(".ts", ".js", ".json", ".md", ".css")
    )
    .map(([segments, ext]) => segments.join("/") + ext);

  const branchNameArb = fc.constantFrom(
    "main", "develop", "release", "feature/test", "hotfix/patch"
  );

  // Generate two unique IIDs
  const iidPairArb = fc
    .tuple(fc.integer({ min: 1, max: 10000 }), fc.integer({ min: 1, max: 10000 }))
    .filter(([a, b]) => a !== b);

  it("overlapping MRs remain in eligible and overlap is reported in pairwiseWarnings", async () => {
    await fc.assert(
      fc.asyncProperty(
        iidPairArb,
        branchNameArb,
        filePathArb, // guaranteed shared file
        fc.array(filePathArb, { minLength: 0, maxLength: 3 }), // extra files for MR A
        fc.array(filePathArb, { minLength: 0, maxLength: 3 }), // extra files for MR B
        async ([iidA, iidB], targetBranch, sharedFile, extraFilesA, extraFilesB) => {
          const mrA: MergeRequest = {
            iid: iidA,
            title: `MR ${iidA}`,
            state: "opened",
            draft: false,
            work_in_progress: false,
            has_conflicts: false,
            merge_status: "can_be_merged",
            target_branch: targetBranch,
            source_branch: `feature/${iidA}`,
            web_url: `https://example.com/mr/${iidA}`,
          };

          const mrB: MergeRequest = {
            iid: iidB,
            title: `MR ${iidB}`,
            state: "opened",
            draft: false,
            work_in_progress: false,
            has_conflicts: false,
            merge_status: "can_be_merged",
            target_branch: targetBranch,
            source_branch: `feature/${iidB}`,
            web_url: `https://example.com/mr/${iidB}`,
          };

          const changesA: MergeRequestChanges = {
            iid: iidA,
            changes: [
              { old_path: sharedFile, new_path: sharedFile },
              ...extraFilesA.map((f) => ({ old_path: f, new_path: f })),
            ],
          };

          const changesB: MergeRequestChanges = {
            iid: iidB,
            changes: [
              { old_path: sharedFile, new_path: sharedFile },
              ...extraFilesB.map((f) => ({ old_path: f, new_path: f })),
            ],
          };

          const mockClient = {
            async listMergeRequests() { return []; },
            async getMergeRequestChanges(mrIid: number) {
              if (mrIid === iidA) return changesA;
              if (mrIid === iidB) return changesB;
              return { iid: mrIid, changes: [] };
            },
            async rebaseMergeRequest() { return { mrIid: 0, success: true, duration_ms: 0 }; },
            async getMergeRequest() { return mrA; },
            async validateConnection() { return true; },
            async getMergeRequestDiff() { return { iid: 0, diff_refs: { base_sha: "", head_sha: "", start_sha: "" }, changes: [], truncated: false }; },
            async createMrDiscussion() { return { id: "", notes: [] }; },
            async createMrNote() { return { id: 0, body: "", author: "" }; },
            async listMrDiscussions() { return []; },
            async createDiscussionNote() { return { id: 0, body: "", author: "" }; },
            async updateDiscussionResolved() { return { id: "", notes: [] }; },
          } as unknown as GitLabClient;

          const logger = createLogger("test-bug-condition");
          const result = await detectPairwiseConflicts([mrA, mrB], mockClient, logger);

          // EXPECTED BEHAVIOR (will fail on unfixed code):
          // Both MRs should remain in eligible
          const eligibleIids = result.eligible.map((mr) => mr.iid);
          expect(eligibleIids).toContain(iidA);
          expect(eligibleIids).toContain(iidB);

          // Overlap should be reported in pairwiseWarnings
          const warnings = (result as Record<string, unknown>).pairwiseWarnings as
            Array<{ mrIids: [number, number]; overlappingFiles: string[] }> | undefined;
          expect(warnings).toBeDefined();
          expect(Array.isArray(warnings)).toBe(true);
          expect(warnings!.length).toBeGreaterThanOrEqual(1);

          // The shared file should appear in a warning entry for this pair
          const hasWarningEntry = warnings!.some(
            (w) =>
              w.mrIids.includes(iidA) &&
              w.mrIids.includes(iidB) &&
              w.overlappingFiles.includes(sharedFile)
          );
          expect(hasWarningEntry).toBe(true);
        }
      ),
      { numRuns: 100 }
    );
  });
});
