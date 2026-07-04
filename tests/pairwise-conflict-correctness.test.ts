import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { detectPairwiseConflicts } from "../src/workflow/conflict-detector.js";
import { MergeRequest, MergeRequestChanges } from "../src/types/index.js";
import { createLogger } from "../src/logger/logger.js";
import { GitLabClient } from "../src/gitlab/client.js";

/**
 * **Validates: Requirements 2.1, 2.2**
 *
 * Property 4: Pairwise Warning Detection Correctness
 * For any two MRs targeting the same branch, if they share at least one
 * modified file path, both remain eligible and a warning is produced.
 */
describe("Property 4: Pairwise Warning Detection Correctness", () => {
  const filePathArb = fc.array(
    fc.constantFrom("src", "lib", "test", "/", ".", "ts", "js", "index", "utils"),
    { minLength: 1, maxLength: 8 }
  ).map((arr) => arr.join(""));

  it("two MRs targeting the same branch sharing at least one file both remain eligible with a warning", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom("main", "develop", "release"),
        filePathArb, // shared file
        fc.array(filePathArb, { minLength: 0, maxLength: 3 }), // extra files for MR A
        fc.array(filePathArb, { minLength: 0, maxLength: 3 }), // extra files for MR B
        async (targetBranch, sharedFile, extraA, extraB) => {
          const iidA = 1;
          const iidB = 2;

          const mrA: MergeRequest = {
            iid: iidA,
            title: `MR A`,
            state: "opened",
            draft: false,
            work_in_progress: false,
            has_conflicts: false,
            merge_status: "can_be_merged",
            target_branch: targetBranch,
            source_branch: `feature/a`,
            web_url: `https://example.com/mr/${iidA}`,
          };

          const mrB: MergeRequest = {
            iid: iidB,
            title: `MR B`,
            state: "opened",
            draft: false,
            work_in_progress: false,
            has_conflicts: false,
            merge_status: "can_be_merged",
            target_branch: targetBranch,
            source_branch: `feature/b`,
            web_url: `https://example.com/mr/${iidB}`,
          };

          const changesA: MergeRequestChanges = {
            iid: iidA,
            changes: [
              { old_path: sharedFile, new_path: sharedFile },
              ...extraA.map((f) => ({ old_path: f, new_path: f })),
            ],
          };

          const changesB: MergeRequestChanges = {
            iid: iidB,
            changes: [
              { old_path: sharedFile, new_path: sharedFile },
              ...extraB.map((f) => ({ old_path: f, new_path: f })),
            ],
          };

          const mockClient: GitLabClient = {
            async listMergeRequests() { return []; },
            async getMergeRequestChanges(mrIid: number) {
              if (mrIid === iidA) return changesA;
              if (mrIid === iidB) return changesB;
              return { iid: mrIid, changes: [] };
            },
            async rebaseMergeRequest() { return { mrIid: 0, success: true, duration_ms: 0 }; },
            async getMergeRequest() { return mrA; },
            async validateConnection() { return true; },
          };

          const logger = createLogger("test-correlation-id");
          const result = await detectPairwiseConflicts([mrA, mrB], mockClient, logger);

          // Both MRs should remain eligible (overlap is non-blocking)
          const eligibleIids = result.eligible.map((mr) => mr.iid);
          expect(eligibleIids).toContain(iidA);
          expect(eligibleIids).toContain(iidB);

          // There should be at least one pairwise warning entry
          expect(result.pairwiseWarnings.length).toBeGreaterThanOrEqual(1);

          // The shared file should appear in overlapping files
          const hasWarningEntry = result.pairwiseWarnings.some(
            (c) =>
              c.mrIids.includes(iidA) &&
              c.mrIids.includes(iidB) &&
              c.overlappingFiles.includes(sharedFile)
          );
          expect(hasWarningEntry).toBe(true);
        }
      ),
      { numRuns: 100 }
    );
  });

  it("two MRs targeting the same branch with NO shared files are both eligible with no warnings", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom("main", "develop"),
        async (targetBranch) => {
          const iidA = 1;
          const iidB = 2;

          const mrA: MergeRequest = {
            iid: iidA,
            title: `MR A`,
            state: "opened",
            draft: false,
            work_in_progress: false,
            has_conflicts: false,
            merge_status: "can_be_merged",
            target_branch: targetBranch,
            source_branch: `feature/a`,
            web_url: `https://example.com/mr/${iidA}`,
          };

          const mrB: MergeRequest = {
            iid: iidB,
            title: `MR B`,
            state: "opened",
            draft: false,
            work_in_progress: false,
            has_conflicts: false,
            merge_status: "can_be_merged",
            target_branch: targetBranch,
            source_branch: `feature/b`,
            web_url: `https://example.com/mr/${iidB}`,
          };

          // Completely disjoint file sets
          const changesA: MergeRequestChanges = {
            iid: iidA,
            changes: [{ old_path: "unique-file-a.ts", new_path: "unique-file-a.ts" }],
          };

          const changesB: MergeRequestChanges = {
            iid: iidB,
            changes: [{ old_path: "unique-file-b.ts", new_path: "unique-file-b.ts" }],
          };

          const mockClient: GitLabClient = {
            async listMergeRequests() { return []; },
            async getMergeRequestChanges(mrIid: number) {
              if (mrIid === iidA) return changesA;
              if (mrIid === iidB) return changesB;
              return { iid: mrIid, changes: [] };
            },
            async rebaseMergeRequest() { return { mrIid: 0, success: true, duration_ms: 0 }; },
            async getMergeRequest() { return mrA; },
            async validateConnection() { return true; },
          };

          const logger = createLogger("test-correlation-id");
          const result = await detectPairwiseConflicts([mrA, mrB], mockClient, logger);

          // Both should be eligible
          const eligibleIids = result.eligible.map((mr) => mr.iid);
          expect(eligibleIids).toContain(iidA);
          expect(eligibleIids).toContain(iidB);

          // No pairwise warnings
          expect(result.pairwiseWarnings.length).toBe(0);
        }
      ),
      { numRuns: 100 }
    );
  });
});
