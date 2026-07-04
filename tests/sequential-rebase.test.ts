import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { rebaseAll } from "../src/workflow/rebase-executor.js";
import { MergeRequest } from "../src/types/index.js";
import { createLogger } from "../src/logger/logger.js";
import { GitLabClient } from "../src/gitlab/client.js";

/**
 * **Validates: Requirements 6.4**
 *
 * Property 10: Sequential Rebase Processing
 * Given a list of N eligible MRs, the rebase executor processes them one at a time —
 * no two rebase operations overlap in time.
 */
describe("Property 10: Sequential Rebase Processing", () => {
  it("rebase executor processes MRs sequentially — no two rebase operations overlap", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.nat({ max: 10000 }), { minLength: 1, maxLength: 8 }),
        async (iids) => {
          // Ensure unique IIDs by using index-based values
          const uniqueIids = [...new Set(iids)];
          if (uniqueIids.length === 0) return;

          const mrs: MergeRequest[] = uniqueIids.map((iid) => ({
            iid,
            title: `MR ${iid}`,
            state: "opened",
            draft: false,
            work_in_progress: false,
            has_conflicts: false,
            merge_status: "can_be_merged",
            target_branch: "main",
            source_branch: `feature/${iid}`,
            web_url: `https://example.com/mr/${iid}`,
          }));

          // Track concurrent operations
          let activeCount = 0;
          let maxConcurrent = 0;
          const executionOrder: number[] = [];

          const mockClient: GitLabClient = {
            async listMergeRequests() { return []; },
            async getMergeRequestChanges(mrIid: number) {
              return { iid: mrIid, changes: [] };
            },
            async rebaseMergeRequest(mrIid: number) {
              activeCount++;
              maxConcurrent = Math.max(maxConcurrent, activeCount);
              executionOrder.push(mrIid);

              // Simulate some async work
              await new Promise((resolve) => setTimeout(resolve, 5));

              activeCount--;
              return { mrIid, success: true, duration_ms: 5 };
            },
            async getMergeRequest(mrIid: number) { return mrs[0]; },
            async validateConnection() { return true; },
          };

          const logger = createLogger("test-correlation-id");
          const report = await rebaseAll(mrs, mockClient, logger);

          // No two operations should have been active at the same time
          expect(maxConcurrent).toBe(1);

          // All MRs should have been processed
          expect(report.results.length).toBe(uniqueIids.length);

          // Execution order should match input order (sequential)
          expect(executionOrder).toEqual(uniqueIids);
        }
      ),
      { numRuns: 20 }
    );
  });
});
