import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { rebaseSingleMr } from "../src/tools/rebase-single-mr.js";
import { createLogger } from "../src/logger/logger.js";
import { GitLabClient } from "../src/gitlab/client.js";
import { MergeRequest } from "../src/types/index.js";

/**
 * **Validates: Requirements 11.6**
 *
 * Property 11: Input Validation Robustness
 * For any invalid tool input (wrong types, missing required fields, out-of-range values),
 * the tool returns a descriptive error rather than throwing an unhandled exception.
 */
describe("Property 11: Input Validation Robustness", () => {
  const dummyMr: MergeRequest = {
    iid: 1,
    title: "Test MR",
    state: "opened",
    draft: false,
    work_in_progress: false,
    has_conflicts: false,
    merge_status: "can_be_merged",
    target_branch: "main",
    source_branch: "feature/test",
    web_url: "https://example.com/mr/1",
  };

  const mockClient: GitLabClient = {
    async listMergeRequests() { return [dummyMr]; },
    async getMergeRequestChanges(mrIid: number) {
      return { iid: mrIid, changes: [] };
    },
    async rebaseMergeRequest(mrIid: number) {
      return { mrIid, success: true, duration_ms: 1 };
    },
    async getMergeRequest() { return dummyMr; },
    async validateConnection() { return true; },
  };

  const logger = createLogger("test-validation");

  it("rebase_single_mr rejects invalid mrIid values with descriptive error", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          fc.constant(0),
          fc.constant(-1),
          fc.integer({ min: -100000, max: -1 }),
          fc.double({ min: 0.1, max: 99.9, noNaN: true }).filter((n) => !Number.isInteger(n))
        ),
        async (invalidIid) => {
          await expect(
            rebaseSingleMr({ mrIid: invalidIid }, mockClient, logger)
          ).rejects.toThrow("Invalid input");
        }
      ),
      { numRuns: 50 }
    );
  });

  it("rebase_single_mr handles non-number mrIid gracefully", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          fc.string(),
          fc.constant(null),
          fc.constant(undefined),
          fc.boolean(),
          fc.array(fc.integer())
        ),
        async (invalidInput) => {
          await expect(
            rebaseSingleMr(
              { mrIid: invalidInput as unknown as number },
              mockClient,
              logger
            )
          ).rejects.toThrow("Invalid input");
        }
      ),
      { numRuns: 50 }
    );
  });
});
