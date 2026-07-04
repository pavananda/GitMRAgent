import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { detectPairwiseConflicts, filterTargetBranchConflicts, analyzeConflicts } from "../src/workflow/conflict-detector.js";
import { MergeRequest, MergeRequestChanges } from "../src/types/index.js";
import { createLogger } from "../src/logger/logger.js";
import { GitLabClient } from "../src/gitlab/client.js";

/**
 * **Validates: Requirements 3.1, 3.2, 3.3, 3.4**
 *
 * Property 2: Preservation - Phase 1 Filtering and Non-Overlap Behavior Unchanged
 *
 * These tests observe and capture the CURRENT (unfixed) behavior for non-buggy inputs
 * (cases where isBugCondition returns false). They verify:
 * - MRs with has_conflicts or cannot_be_merged are excluded in Phase 1
 * - MRs with disjoint file sets remain eligible with zero pairwise entries
 * - Single-MR branches skip pairwise analysis
 * - Failed API calls are handled gracefully
 */
describe("Property 2: Preservation - Phase 1 Filtering and Non-Overlap Behavior", () => {
  // --- Arbitraries ---

  // Generate a unique file path that won't collide across MRs
  const filePathArb = (prefix: string) =>
    fc.array(
      fc.constantFrom("src", "lib", "test", "utils", "core", "api"),
      { minLength: 1, maxLength: 3 }
    ).map((segments) => `${prefix}/${segments.join("/")}.ts`);

  // Generate a valid non-conflicted MR (Phase 1 passes)
  const nonConflictedMrArb = (iid: number, targetBranch: string): fc.Arbitrary<MergeRequest> =>
    fc.record({
      iid: fc.constant(iid),
      title: fc.constant(`MR ${iid}`),
      state: fc.constant("opened"),
      draft: fc.constant(false),
      work_in_progress: fc.constant(false),
      has_conflicts: fc.constant(false),
      merge_status: fc.constant("can_be_merged"),
      target_branch: fc.constant(targetBranch),
      source_branch: fc.constant(`feature/branch-${iid}`),
      web_url: fc.constant(`https://example.com/mr/${iid}`),
    });

  // Generate a Phase-1-conflicted MR
  const conflictedMrArb = (iid: number, targetBranch: string): fc.Arbitrary<MergeRequest> =>
    fc.oneof(
      // has_conflicts: true
      fc.record({
        iid: fc.constant(iid),
        title: fc.constant(`MR ${iid}`),
        state: fc.constant("opened"),
        draft: fc.constant(false),
        work_in_progress: fc.constant(false),
        has_conflicts: fc.constant(true),
        merge_status: fc.constant("can_be_merged"),
        target_branch: fc.constant(targetBranch),
        source_branch: fc.constant(`feature/branch-${iid}`),
        web_url: fc.constant(`https://example.com/mr/${iid}`),
      }),
      // merge_status: "cannot_be_merged"
      fc.record({
        iid: fc.constant(iid),
        title: fc.constant(`MR ${iid}`),
        state: fc.constant("opened"),
        draft: fc.constant(false),
        work_in_progress: fc.constant(false),
        has_conflicts: fc.constant(false),
        merge_status: fc.constant("cannot_be_merged"),
        target_branch: fc.constant(targetBranch),
        source_branch: fc.constant(`feature/branch-${iid}`),
        web_url: fc.constant(`https://example.com/mr/${iid}`),
      })
    );

  /**
   * Helper: create a mock GitLab client that returns disjoint file sets per MR.
   * Each MR gets files prefixed with its IID to guarantee no overlap.
   */
  function createDisjointMockClient(
    changesMap: Map<number, MergeRequestChanges>
  ): GitLabClient {
    return {
      async listMergeRequests() { return []; },
      async getMergeRequestChanges(mrIid: number) {
        const changes = changesMap.get(mrIid);
        if (!changes) {
          return { iid: mrIid, changes: [] };
        }
        return changes;
      },
      async rebaseMergeRequest() { return { mrIid: 0, success: true, duration_ms: 0 }; },
      async getMergeRequest() { return {} as MergeRequest; },
      async validateConnection() { return true; },
      async getMergeRequestDiff() { return { iid: 0, diff_refs: { base_sha: "", head_sha: "", start_sha: "" }, changes: [], truncated: false }; },
      async createMrDiscussion() { return { id: "", notes: [] }; },
      async createMrNote() { return { id: 0, body: "", author: "" }; },
      async listMrDiscussions() { return []; },
      async createDiscussionNote() { return { id: 0, body: "", author: "" }; },
      async updateDiscussionResolved() { return { id: "", notes: [] }; },
    } as unknown as GitLabClient;
  }

  /**
   * Helper: create a mock client that throws for specific MR IIDs (simulates API failure).
   */
  function createFailingMockClient(
    failIids: Set<number>,
    changesMap: Map<number, MergeRequestChanges>
  ): GitLabClient {
    return {
      async listMergeRequests() { return []; },
      async getMergeRequestChanges(mrIid: number) {
        if (failIids.has(mrIid)) {
          throw new Error(`API error for MR ${mrIid}`);
        }
        const changes = changesMap.get(mrIid);
        if (!changes) {
          return { iid: mrIid, changes: [] };
        }
        return changes;
      },
      async rebaseMergeRequest() { return { mrIid: 0, success: true, duration_ms: 0 }; },
      async getMergeRequest() { return {} as MergeRequest; },
      async validateConnection() { return true; },
      async getMergeRequestDiff() { return { iid: 0, diff_refs: { base_sha: "", head_sha: "", start_sha: "" }, changes: [], truncated: false }; },
      async createMrDiscussion() { return { id: "", notes: [] }; },
      async createMrNote() { return { id: 0, body: "", author: "" }; },
      async listMrDiscussions() { return []; },
      async createDiscussionNote() { return { id: 0, body: "", author: "" }; },
      async updateDiscussionResolved() { return { id: "", notes: [] }; },
    } as unknown as GitLabClient;
  }

  const logger = createLogger("preservation-test");

  // =========================================================================
  // Property: For all MR sets where no pair shares a file path (¬C),
  // all non-Phase-1-conflicted MRs appear in `eligible` and pairwise results are empty
  // =========================================================================
  describe("Disjoint file sets - all non-conflicted MRs remain eligible with empty pairwise", () => {
    it("two MRs on same branch with guaranteed-disjoint files are both eligible with no pairwise entries", async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom("main", "develop", "release/v1"),
          fc.integer({ min: 1, max: 500 }),
          fc.integer({ min: 501, max: 1000 }),
          fc.array(filePathArb("mr-a"), { minLength: 1, maxLength: 5 }),
          fc.array(filePathArb("mr-b"), { minLength: 1, maxLength: 5 }),
          async (targetBranch, iidA, iidB, filesA, filesB) => {
            const mrA: MergeRequest = {
              iid: iidA,
              title: `MR ${iidA}`,
              state: "opened",
              draft: false,
              work_in_progress: false,
              has_conflicts: false,
              merge_status: "can_be_merged",
              target_branch: targetBranch,
              source_branch: `feature/a-${iidA}`,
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
              source_branch: `feature/b-${iidB}`,
              web_url: `https://example.com/mr/${iidB}`,
            };

            const changesMap = new Map<number, MergeRequestChanges>();
            changesMap.set(iidA, {
              iid: iidA,
              changes: filesA.map((f) => ({ old_path: f, new_path: f })),
            });
            changesMap.set(iidB, {
              iid: iidB,
              changes: filesB.map((f) => ({ old_path: f, new_path: f })),
            });

            const mockClient = createDisjointMockClient(changesMap);
            const result = await detectPairwiseConflicts([mrA, mrB], mockClient, logger);

            const eligibleIids = result.eligible.map((mr) => mr.iid);
            expect(eligibleIids).toContain(iidA);
            expect(eligibleIids).toContain(iidB);
            expect(result.pairwiseWarnings).toHaveLength(0);
          }
        ),
        { numRuns: 100 }
      );
    });

    it("multiple MRs across different branches with disjoint files all remain eligible", async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.integer({ min: 2, max: 5 }),
          async (numMrs) => {
            const mrs: MergeRequest[] = [];
            const changesMap = new Map<number, MergeRequestChanges>();

            // Spread MRs across different branches to ensure no pairwise overlap
            const branches = ["main", "develop", "staging"];

            for (let i = 0; i < numMrs; i++) {
              const iid = i + 1;
              const branch = branches[i % branches.length];
              mrs.push({
                iid,
                title: `MR ${iid}`,
                state: "opened",
                draft: false,
                work_in_progress: false,
                has_conflicts: false,
                merge_status: "can_be_merged",
                target_branch: branch,
                source_branch: `feature/branch-${iid}`,
                web_url: `https://example.com/mr/${iid}`,
              });
              changesMap.set(iid, {
                iid,
                changes: [{ old_path: `unique-${iid}/file.ts`, new_path: `unique-${iid}/file.ts` }],
              });
            }

            const mockClient = createDisjointMockClient(changesMap);
            const result = await detectPairwiseConflicts(mrs, mockClient, logger);

            // All MRs should be eligible
            const eligibleIids = result.eligible.map((mr) => mr.iid);
            for (const mr of mrs) {
              expect(eligibleIids).toContain(mr.iid);
            }
            expect(result.pairwiseWarnings).toHaveLength(0);
          }
        ),
        { numRuns: 100 }
      );
    });
  });

  // =========================================================================
  // Property: For all MR sets with has_conflicts: true or merge_status: "cannot_be_merged",
  // those MRs never appear in eligible regardless of file paths
  // =========================================================================
  describe("Phase 1 conflicted MRs are excluded from eligible via analyzeConflicts", () => {
    it("MRs with has_conflicts or cannot_be_merged are excluded before pairwise analysis", async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom("main", "develop"),
          fc.integer({ min: 1, max: 500 }),
          fc.integer({ min: 501, max: 1000 }),
          fc.integer({ min: 1001, max: 1500 }),
          async (targetBranch, goodIid, conflictIid1, conflictIid2) => {
            // One healthy MR and two Phase-1-conflicted MRs
            const goodMr: MergeRequest = {
              iid: goodIid,
              title: `Good MR ${goodIid}`,
              state: "opened",
              draft: false,
              work_in_progress: false,
              has_conflicts: false,
              merge_status: "can_be_merged",
              target_branch: targetBranch,
              source_branch: `feature/good-${goodIid}`,
              web_url: `https://example.com/mr/${goodIid}`,
            };

            const conflictedMr1: MergeRequest = {
              iid: conflictIid1,
              title: `Conflicted MR ${conflictIid1}`,
              state: "opened",
              draft: false,
              work_in_progress: false,
              has_conflicts: true,
              merge_status: "can_be_merged",
              target_branch: targetBranch,
              source_branch: `feature/conflict-${conflictIid1}`,
              web_url: `https://example.com/mr/${conflictIid1}`,
            };

            const conflictedMr2: MergeRequest = {
              iid: conflictIid2,
              title: `Cannot Merge MR ${conflictIid2}`,
              state: "opened",
              draft: false,
              work_in_progress: false,
              has_conflicts: false,
              merge_status: "cannot_be_merged",
              target_branch: targetBranch,
              source_branch: `feature/cannot-${conflictIid2}`,
              web_url: `https://example.com/mr/${conflictIid2}`,
            };

            const changesMap = new Map<number, MergeRequestChanges>();
            changesMap.set(goodIid, {
              iid: goodIid,
              changes: [{ old_path: `unique-${goodIid}/file.ts`, new_path: `unique-${goodIid}/file.ts` }],
            });

            const mockClient = createDisjointMockClient(changesMap);
            const result = await analyzeConflicts(
              [goodMr, conflictedMr1, conflictedMr2],
              mockClient,
              logger
            );

            // Phase 1 conflicted MRs never appear in eligible
            const eligibleIids = result.eligible.map((mr) => mr.iid);
            expect(eligibleIids).not.toContain(conflictIid1);
            expect(eligibleIids).not.toContain(conflictIid2);

            // The good MR remains eligible
            expect(eligibleIids).toContain(goodIid);

            // Phase 1 conflicts are reported
            const conflictReasons = result.targetBranchConflicts.map((c) => c.mrIid);
            expect(conflictReasons).toContain(conflictIid1);
            expect(conflictReasons).toContain(conflictIid2);
          }
        ),
        { numRuns: 100 }
      );
    });

    it("Phase 1 conflicted MRs are excluded even when they share files with other MRs", async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom("main", "develop", "release"),
          fc.integer({ min: 1, max: 500 }),
          fc.integer({ min: 501, max: 1000 }),
          async (targetBranch, goodIid, conflictIid) => {
            // Both touch the same file, but conflicted MR is excluded in Phase 1
            const sharedFile = "src/shared/common.ts";

            const goodMr: MergeRequest = {
              iid: goodIid,
              title: `Good MR ${goodIid}`,
              state: "opened",
              draft: false,
              work_in_progress: false,
              has_conflicts: false,
              merge_status: "can_be_merged",
              target_branch: targetBranch,
              source_branch: `feature/good-${goodIid}`,
              web_url: `https://example.com/mr/${goodIid}`,
            };

            const conflictedMr: MergeRequest = {
              iid: conflictIid,
              title: `Conflicted MR ${conflictIid}`,
              state: "opened",
              draft: false,
              work_in_progress: false,
              has_conflicts: true,
              merge_status: "can_be_merged",
              target_branch: targetBranch,
              source_branch: `feature/conflict-${conflictIid}`,
              web_url: `https://example.com/mr/${conflictIid}`,
            };

            const changesMap = new Map<number, MergeRequestChanges>();
            changesMap.set(goodIid, {
              iid: goodIid,
              changes: [{ old_path: sharedFile, new_path: sharedFile }],
            });
            // Conflicted MR never reaches pairwise, so its files don't matter

            const mockClient = createDisjointMockClient(changesMap);
            const result = await analyzeConflicts(
              [goodMr, conflictedMr],
              mockClient,
              logger
            );

            // Conflicted MR excluded in Phase 1
            const eligibleIids = result.eligible.map((mr) => mr.iid);
            expect(eligibleIids).not.toContain(conflictIid);

            // Good MR remains eligible (it's the only one in its pairwise group after Phase 1)
            expect(eligibleIids).toContain(goodIid);
          }
        ),
        { numRuns: 100 }
      );
    });
  });

  // =========================================================================
  // Property: For all branch groups with exactly one MR, that MR appears in
  // eligible with no pairwise entries
  // =========================================================================
  describe("Single-MR branches skip pairwise analysis", () => {
    it("MRs on unique branches are all eligible with no pairwise entries", async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.integer({ min: 1, max: 10 }),
          async (numMrs) => {
            const mrs: MergeRequest[] = [];
            const changesMap = new Map<number, MergeRequestChanges>();

            // Each MR targets a unique branch — single-MR groups
            for (let i = 0; i < numMrs; i++) {
              const iid = i + 1;
              mrs.push({
                iid,
                title: `MR ${iid}`,
                state: "opened",
                draft: false,
                work_in_progress: false,
                has_conflicts: false,
                merge_status: "can_be_merged",
                target_branch: `unique-branch-${iid}`,
                source_branch: `feature/branch-${iid}`,
                web_url: `https://example.com/mr/${iid}`,
              });
              // Even if they share the same file, since they're on different branches,
              // pairwise analysis is skipped for single-MR groups
              changesMap.set(iid, {
                iid,
                changes: [{ old_path: "src/shared.ts", new_path: "src/shared.ts" }],
              });
            }

            const mockClient = createDisjointMockClient(changesMap);
            const result = await detectPairwiseConflicts(mrs, mockClient, logger);

            // All MRs eligible
            const eligibleIids = result.eligible.map((mr) => mr.iid);
            for (const mr of mrs) {
              expect(eligibleIids).toContain(mr.iid);
            }
            // No pairwise entries since all branches have exactly one MR
            expect(result.pairwiseWarnings).toHaveLength(0);
          }
        ),
        { numRuns: 100 }
      );
    });

    it("a single MR on a branch is eligible even with many files", async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.integer({ min: 1, max: 999 }),
          fc.array(filePathArb("solo"), { minLength: 1, maxLength: 10 }),
          async (iid, files) => {
            const mr: MergeRequest = {
              iid,
              title: `Solo MR ${iid}`,
              state: "opened",
              draft: false,
              work_in_progress: false,
              has_conflicts: false,
              merge_status: "can_be_merged",
              target_branch: "main",
              source_branch: `feature/solo-${iid}`,
              web_url: `https://example.com/mr/${iid}`,
            };

            const changesMap = new Map<number, MergeRequestChanges>();
            changesMap.set(iid, {
              iid,
              changes: files.map((f) => ({ old_path: f, new_path: f })),
            });

            const mockClient = createDisjointMockClient(changesMap);
            const result = await detectPairwiseConflicts([mr], mockClient, logger);

            expect(result.eligible).toHaveLength(1);
            expect(result.eligible[0].iid).toBe(iid);
            expect(result.pairwiseWarnings).toHaveLength(0);
          }
        ),
        { numRuns: 100 }
      );
    });
  });

  // =========================================================================
  // Preservation: Failed API calls are handled gracefully
  // =========================================================================
  describe("API failure handling - MR skipped gracefully without crash", () => {
    it("when getMergeRequestChanges throws for an MR, no crash and the failed MR is excluded from pairwise check", async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom("main", "develop"),
          fc.integer({ min: 1, max: 500 }),
          fc.integer({ min: 501, max: 1000 }),
          async (targetBranch, goodIid, failIid) => {
            const goodMr: MergeRequest = {
              iid: goodIid,
              title: `Good MR ${goodIid}`,
              state: "opened",
              draft: false,
              work_in_progress: false,
              has_conflicts: false,
              merge_status: "can_be_merged",
              target_branch: targetBranch,
              source_branch: `feature/good-${goodIid}`,
              web_url: `https://example.com/mr/${goodIid}`,
            };

            const failMr: MergeRequest = {
              iid: failIid,
              title: `Fail MR ${failIid}`,
              state: "opened",
              draft: false,
              work_in_progress: false,
              has_conflicts: false,
              merge_status: "can_be_merged",
              target_branch: targetBranch,
              source_branch: `feature/fail-${failIid}`,
              web_url: `https://example.com/mr/${failIid}`,
            };

            const changesMap = new Map<number, MergeRequestChanges>();
            changesMap.set(goodIid, {
              iid: goodIid,
              changes: [{ old_path: `src/good-${goodIid}.ts`, new_path: `src/good-${goodIid}.ts` }],
            });

            const failSet = new Set([failIid]);
            const mockClient = createFailingMockClient(failSet, changesMap);

            // Should NOT throw
            const result = await detectPairwiseConflicts([goodMr, failMr], mockClient, logger);

            // Good MR is still eligible (no overlap possible since fail MR was skipped)
            const eligibleIids = result.eligible.map((mr) => mr.iid);
            expect(eligibleIids).toContain(goodIid);

            // No pairwise conflicts since the failed MR was skipped
            expect(result.pairwiseWarnings).toHaveLength(0);
          }
        ),
        { numRuns: 100 }
      );
    });

    it("when all MRs in a branch group fail API calls, no crash and all remain eligible", async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.integer({ min: 1, max: 500 }),
          fc.integer({ min: 501, max: 1000 }),
          async (iidA, iidB) => {
            const mrA: MergeRequest = {
              iid: iidA,
              title: `MR A ${iidA}`,
              state: "opened",
              draft: false,
              work_in_progress: false,
              has_conflicts: false,
              merge_status: "can_be_merged",
              target_branch: "main",
              source_branch: `feature/a-${iidA}`,
              web_url: `https://example.com/mr/${iidA}`,
            };

            const mrB: MergeRequest = {
              iid: iidB,
              title: `MR B ${iidB}`,
              state: "opened",
              draft: false,
              work_in_progress: false,
              has_conflicts: false,
              merge_status: "can_be_merged",
              target_branch: "main",
              source_branch: `feature/b-${iidB}`,
              web_url: `https://example.com/mr/${iidB}`,
            };

            // Both MRs fail API calls
            const failSet = new Set([iidA, iidB]);
            const changesMap = new Map<number, MergeRequestChanges>();
            const mockClient = createFailingMockClient(failSet, changesMap);

            // Should NOT throw
            const result = await detectPairwiseConflicts([mrA, mrB], mockClient, logger);

            // Both remain eligible since their changes couldn't be fetched (no overlap detectable)
            const eligibleIids = result.eligible.map((mr) => mr.iid);
            expect(eligibleIids).toContain(iidA);
            expect(eligibleIids).toContain(iidB);

            // No pairwise conflicts since no changes were fetched
            expect(result.pairwiseWarnings).toHaveLength(0);
          }
        ),
        { numRuns: 100 }
      );
    });
  });
});
