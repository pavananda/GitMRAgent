import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { detectPairwiseConflicts } from "../src/workflow/conflict-detector.js";
import { MergeRequest, MergeRequestChanges } from "../src/types/index.js";
import { createLogger } from "../src/logger/logger.js";
import { GitLabClient } from "../src/gitlab/client.js";

/**
 * **Validates: Requirements 5.1, 5.2, 5.3**
 *
 * Property 3: Pairwise Overlap Warning Symmetry
 * If MR A is flagged with a pairwise overlap warning involving MR B,
 * then both MR A and MR B appear in the same warning entry (symmetry by construction).
 * Both MRs remain in the eligible list (overlap is non-blocking).
 */
describe("Property 3: Pairwise Overlap Warning Symmetry", () => {
  const filePathArb = fc.array(
    fc.constantFrom("a", "b", "c", "d", "e", "/", "-", "_"),
    { minLength: 1, maxLength: 10 }
  ).map((arr) => arr.join(""));

  const fileChangeArb = fc.record({
    old_path: filePathArb,
    new_path: filePathArb,
  });

  it("pairwise overlap warnings are symmetric — if A overlaps with B, both remain eligible and are reported together", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.tuple(
          fc.constantFrom("main", "develop", "release/1.0"),
          fc.array(
            fc.tuple(
              fc.nat({ max: 10000 }),
              fc.array(fileChangeArb, { minLength: 1, maxLength: 5 })
            ),
            { minLength: 2, maxLength: 5 }
          )
        ),
        async ([targetBranch, mrData]) => {
          // Deduplicate IIDs by assigning sequential values
          const uniqueMrData = mrData.map(([_, changes], idx) => [idx + 1, changes] as [number, typeof changes]);

          const mrs: MergeRequest[] = uniqueMrData.map(([iid]) => ({
            iid,
            title: `MR ${iid}`,
            state: "opened",
            draft: false,
            work_in_progress: false,
            has_conflicts: false,
            merge_status: "can_be_merged",
            target_branch: targetBranch,
            source_branch: `feature/${iid}`,
            web_url: `https://example.com/mr/${iid}`,
          }));

          const changesMap = new Map<number, MergeRequestChanges>();
          for (const [iid, changes] of uniqueMrData) {
            changesMap.set(iid, { iid, changes });
          }

          const mockClient: GitLabClient = {
            async listMergeRequests() { return []; },
            async getMergeRequestChanges(mrIid: number) {
              return changesMap.get(mrIid) ?? { iid: mrIid, changes: [] };
            },
            async rebaseMergeRequest() { return { mrIid: 0, success: true, duration_ms: 0 }; },
            async getMergeRequest() { return mrs[0]; },
            async validateConnection() { return true; },
          };

          const logger = createLogger("test-correlation-id");
          const result = await detectPairwiseConflicts(mrs, mockClient, logger);

          // All MRs remain eligible (overlap is non-blocking)
          const eligibleIids = new Set(result.eligible.map((mr) => mr.iid));
          for (const mr of mrs) {
            expect(eligibleIids.has(mr.iid)).toBe(true);
          }

          // Check symmetry: for every warning entry, both IIDs are reported together
          for (const warning of result.pairwiseWarnings) {
            const [iidA, iidB] = warning.mrIids;
            // Both MRs in the warning remain eligible
            expect(eligibleIids.has(iidA)).toBe(true);
            expect(eligibleIids.has(iidB)).toBe(true);
            // The warning includes overlapping files
            expect(warning.overlappingFiles.length).toBeGreaterThan(0);
          }

          // Verify symmetry: if A appears with B, it's in one entry (not duplicated)
          const warningPairs = new Set<string>();
          for (const warning of result.pairwiseWarnings) {
            const [a, b] = warning.mrIids;
            const key = `${Math.min(a, b)}-${Math.max(a, b)}`;
            expect(warningPairs.has(key)).toBe(false); // No duplicate pairs
            warningPairs.add(key);
          }
        }
      ),
      { numRuns: 100 }
    );
  });
});
