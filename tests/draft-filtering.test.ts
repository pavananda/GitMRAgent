import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { isDraft } from "../src/workflow/discovery.js";
import { MergeRequest } from "../src/types/index.js";

/**
 * **Validates: Requirements 3.1, 3.2, 3.4**
 *
 * Property 1: Draft Filtering Completeness
 * For any list of MergeRequests, after draft filtering, the output list contains
 * no MR where `draft === true` OR `work_in_progress === true` OR title starts
 * with "Draft:" or "WIP:" (case-insensitive).
 */
describe("Property 1: Draft Filtering Completeness", () => {
  const mergeRequestArb: fc.Arbitrary<MergeRequest> = fc.record({
    iid: fc.integer({ min: 1 }),
    title: fc.oneof(
      fc.string(),
      fc.constant("Draft: something"),
      fc.constant("WIP: something"),
      fc.string().map((s) => "Draft:" + s),
      fc.string().map((s) => "wip:" + s)
    ),
    state: fc.constant("opened"),
    draft: fc.boolean(),
    work_in_progress: fc.boolean(),
    has_conflicts: fc.boolean(),
    merge_status: fc.string(),
    target_branch: fc.string(),
    source_branch: fc.string(),
    web_url: fc.string(),
  });

  it("after draft filtering, no remaining MR has draft indicators", () => {
    fc.assert(
      fc.property(fc.array(mergeRequestArb), (mrs: MergeRequest[]) => {
        // Filter out drafts using isDraft
        const nonDrafts = mrs.filter((mr) => !isDraft(mr));

        // Assert: every remaining MR must NOT be a draft by any criterion
        for (const mr of nonDrafts) {
          expect(mr.draft).toBe(false);
          expect(mr.work_in_progress).toBe(false);

          const titleLower = mr.title.toLowerCase();
          expect(titleLower.startsWith("draft:")).toBe(false);
          expect(titleLower.startsWith("wip:")).toBe(false);
        }
      }),
      { numRuns: 200 }
    );
  });
});
