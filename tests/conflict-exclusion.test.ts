import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { filterTargetBranchConflicts } from "../src/workflow/conflict-detector.js";
import { MergeRequest } from "../src/types/index.js";

/**
 * **Validates: Requirements 4.2, 4.3, 4.4**
 *
 * Property 2: Conflict Exclusion Completeness
 * For any list of MergeRequests, after conflict filtering, the output list contains
 * no MR where `has_conflicts === true` OR `merge_status === "cannot_be_merged"`.
 */
describe("Property 2: Conflict Exclusion Completeness", () => {
  const mergeRequestArb: fc.Arbitrary<MergeRequest> = fc.record({
    iid: fc.nat({ max: 100000 }),
    title: fc.string({ minLength: 0, maxLength: 100 }),
    state: fc.constantFrom("opened", "closed", "merged"),
    draft: fc.boolean(),
    work_in_progress: fc.boolean(),
    has_conflicts: fc.boolean(),
    merge_status: fc.oneof(
      fc.constant("can_be_merged"),
      fc.constant("cannot_be_merged"),
      fc.constant("unchecked"),
      fc.string({ minLength: 1, maxLength: 30 })
    ),
    target_branch: fc.array(fc.constantFrom("a", "b", "c", "d", "/", "-", "_"), { minLength: 1, maxLength: 20 }).map(arr => arr.join("")),
    source_branch: fc.array(fc.constantFrom("a", "b", "c", "d", "/", "-", "_"), { minLength: 1, maxLength: 20 }).map(arr => arr.join("")),
    web_url: fc.webUrl(),
  });

  const mergeRequestListArb = fc.array(mergeRequestArb, { minLength: 0, maxLength: 50 });

  it("nonConflicted contains no MR with has_conflicts === true", () => {
    fc.assert(
      fc.property(mergeRequestListArb, (mrs) => {
        const result = filterTargetBranchConflicts(mrs);

        for (const mr of result.nonConflicted) {
          expect(mr.has_conflicts).not.toBe(true);
        }
      }),
      { numRuns: 500 }
    );
  });

  it('nonConflicted contains no MR with merge_status === "cannot_be_merged"', () => {
    fc.assert(
      fc.property(mergeRequestListArb, (mrs) => {
        const result = filterTargetBranchConflicts(mrs);

        for (const mr of result.nonConflicted) {
          expect(mr.merge_status).not.toBe("cannot_be_merged");
        }
      }),
      { numRuns: 500 }
    );
  });

  it("all conflicted MRs have has_conflicts === true OR merge_status === 'cannot_be_merged'", () => {
    fc.assert(
      fc.property(mergeRequestListArb, (mrs) => {
        const result = filterTargetBranchConflicts(mrs);

        for (const { mr } of result.conflicted) {
          const hasConflictFlag = mr.has_conflicts === true;
          const hasCannotBeMerged = mr.merge_status === "cannot_be_merged";
          expect(hasConflictFlag || hasCannotBeMerged).toBe(true);
        }
      }),
      { numRuns: 500 }
    );
  });

  it("partitions the input completely — every MR appears in either nonConflicted or conflicted", () => {
    fc.assert(
      fc.property(mergeRequestListArb, (mrs) => {
        const result = filterTargetBranchConflicts(mrs);

        const totalOutput = result.nonConflicted.length + result.conflicted.length;
        expect(totalOutput).toBe(mrs.length);
      }),
      { numRuns: 500 }
    );
  });
});
