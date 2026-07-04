# Implementation Plan

## Overview

Fix the pairwise conflict false-positive bug by changing file-path overlap from a blocking exclusion to an informational warning. MRs that share file paths will remain eligible for rebasing, and the overlap is surfaced as `pairwiseWarnings` instead of `pairwiseConflicts`.

## Tasks

- [x] 1. Write bug condition exploration test
  - **Property 1: Bug Condition** - File-Path Overlap Incorrectly Excludes MRs
  - **CRITICAL**: This test MUST FAIL on unfixed code - failure confirms the bug exists
  - **DO NOT attempt to fix the test or the code when it fails**
  - **NOTE**: This test encodes the expected behavior - it will validate the fix when it passes after implementation
  - **GOAL**: Surface counterexamples that demonstrate file-path overlap causes incorrect exclusion from `eligible`
  - **Scoped PBT Approach**: Generate pairs of MRs targeting the same branch with at least one shared file path (isBugCondition holds), then assert both MRs remain in `eligible` and overlap is reported in `pairwiseWarnings`
  - Test file: `tests/pairwise-conflict-false-positives-bug.test.ts`
  - Bug Condition from design: `isBugCondition(input)` — two or more MRs target the same branch AND their changed file lists share at least one common path
  - Property under test: For all inputs satisfying the bug condition, `detectPairwiseConflicts` SHALL keep all overlapping MRs in the `eligible` array AND report the overlap in `pairwiseWarnings`
  - Use fast-check to generate arbitrary MR pairs with shared file paths (varying IIDs, branch names, and file path sets with guaranteed intersection)
  - Assert: every MR IID from the input appears in `result.eligible`
  - Assert: `result.pairwiseWarnings` contains entries with the overlapping file paths
  - Run test on UNFIXED code
  - **EXPECTED OUTCOME**: Test FAILS (this is correct - it proves the bug exists because MRs are currently excluded from eligible)
  - Document counterexamples found (e.g., "MRs !10 and !11 both touch helpers.ts, eligible is empty instead of containing both")
  - Mark task complete when test is written, run, and failure is documented
  - _Requirements: 1.1, 1.2, 2.1, 2.2_

- [x] 2. Write preservation property tests (BEFORE implementing fix)
  - **Property 2: Preservation** - Phase 1 Filtering and Non-Overlap Behavior Unchanged
  - **IMPORTANT**: Follow observation-first methodology
  - Test file: `tests/pairwise-conflict-false-positives-preservation.test.ts`
  - Observe behavior on UNFIXED code for non-buggy inputs (cases where isBugCondition returns false):
    - Observe: MRs with `has_conflicts: true` are excluded from eligible in Phase 1
    - Observe: MRs with `merge_status: "cannot_be_merged"` are excluded from eligible in Phase 1
    - Observe: MRs targeting the same branch with disjoint file sets remain eligible with zero pairwise entries
    - Observe: Single-MR branches skip pairwise analysis, MR remains eligible
    - Observe: Failed API calls for MR changes are skipped gracefully (no crash, MR excluded from pairwise check)
  - Write property-based tests using fast-check capturing observed behavior patterns:
    - Property: For all MR sets where no pair shares a file path (¬C), all non-Phase-1-conflicted MRs appear in `eligible` and pairwise results are empty
    - Property: For all MR sets with `has_conflicts: true` or `merge_status: "cannot_be_merged"`, those MRs never appear in eligible regardless of file paths
    - Property: For all branch groups with exactly one MR, that MR appears in eligible with no pairwise entries
  - Run tests on UNFIXED code
  - **EXPECTED OUTCOME**: Tests PASS (this confirms baseline behavior to preserve)
  - Mark task complete when tests are written, run, and passing on unfixed code
  - _Requirements: 3.1, 3.2, 3.3, 3.4_

- [x] 3. Update types in `src/types/index.ts`
  - Rename `pairwiseConflicts` field to `pairwiseWarnings` in the `ConflictAnalysis` interface
  - Keep the same array element shape: `{ mrIids: [number, number]; overlappingFiles: string[] }`
  - _Bug_Condition: isBugCondition(input) where two MRs target same branch AND share file paths_
  - _Expected_Behavior: Overlap reported as non-blocking warning, MRs remain eligible_
  - _Preservation: ConflictAnalysis still contains targetBranchConflicts and eligible fields unchanged_
  - _Requirements: 2.2_

- [x] 4. Update `PairwiseResult` interface and `detectPairwiseConflicts` function in `src/workflow/conflict-detector.ts`
  - Rename `pairwiseConflicts` to `pairwiseWarnings` in the `PairwiseResult` interface
  - Remove the `conflictedIids` Set — no longer needed
  - Rename internal `pairwiseConflicts` array to `pairwiseWarnings`
  - Remove lines that add MR IIDs to `conflictedIids` on overlap detection
  - Remove the filter that excludes conflicted IIDs from `eligible`
  - Set `eligible` to the full input `mrs` array (all remain eligible)
  - Update log message from "Pairwise conflict detected" to "Pairwise overlap warning"
  - Update `analyzeConflicts` to use `pairwiseWarnings` field name in the returned `ConflictAnalysis` object
  - _Bug_Condition: isBugCondition(input) where overlap.size > 0 between same-branch MRs_
  - _Expected_Behavior: All MRs stay in eligible; overlap entries go to pairwiseWarnings_
  - _Preservation: Phase 1 filterTargetBranchConflicts unchanged; API error handling unchanged; single-MR branch skipping unchanged_
  - _Requirements: 1.1, 1.2, 2.1, 2.2, 3.1, 3.2, 3.3, 3.4_

- [x] 5. Update `src/tools/check-conflicts.ts`
  - Change `pairwiseConflicts` reference in logging/output to `pairwiseWarnings`
  - Ensure the tool output shape reflects the renamed field
  - _Bug_Condition: Downstream consumer reads pairwiseConflicts as blocking_
  - _Expected_Behavior: Field renamed to pairwiseWarnings to signal non-blocking semantics_
  - _Preservation: Tool still logs conflict analysis results; Phase 1 output unchanged_
  - _Requirements: 2.2_

- [x] 6. Update existing test assertions in `tests/pairwise-conflict-correctness.test.ts`
  - Reverse assertions: overlapping MRs ARE in `eligible` (not excluded)
  - Rename `result.pairwiseConflicts` references to `result.pairwiseWarnings`
  - Update test descriptions to reflect warning semantics instead of conflict semantics
  - _Requirements: 2.1, 2.2_

- [x] 7. Verify bug condition exploration test now passes
  - **Property 1: Expected Behavior** - File-Path Overlap No Longer Excludes MRs
  - **IMPORTANT**: Re-run the SAME test from task 1 - do NOT write a new test
  - The test from task 1 encodes the expected behavior (MRs remain eligible, warnings produced)
  - When this test passes, it confirms the expected behavior is satisfied
  - Run bug condition exploration test from step 1: `npx vitest --run tests/pairwise-conflict-false-positives-bug.test.ts`
  - **EXPECTED OUTCOME**: Test PASSES (confirms bug is fixed)
  - _Requirements: 2.1, 2.2_

- [x] 8. Verify preservation tests still pass
  - **Property 2: Preservation** - Phase 1 Filtering and Non-Overlap Behavior Unchanged
  - **IMPORTANT**: Re-run the SAME tests from task 2 - do NOT write new tests
  - Run preservation property tests from step 2: `npx vitest --run tests/pairwise-conflict-false-positives-preservation.test.ts`
  - **EXPECTED OUTCOME**: Tests PASS (confirms no regressions)
  - Confirm all preservation properties still hold after fix (Phase 1 filtering, disjoint file behavior, single-MR branches, API error handling)
  - _Requirements: 3.1, 3.2, 3.3, 3.4_

- [x] 9. Checkpoint - Ensure all tests pass
  - Run full test suite: `npx vitest --run`
  - Ensure all existing tests pass (including `pairwise-conflict-correctness.test.ts`, `pairwise-conflict-symmetry.test.ts`, `conflict-exclusion.test.ts`)
  - Ensure new property-based tests pass (bug condition test, preservation tests)
  - Verify TypeScript compilation succeeds: `npx tsc --noEmit`
  - Ask the user if questions arise

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1", "2"] },
    { "id": 1, "tasks": ["3", "4", "5", "6"] },
    { "id": 2, "tasks": ["7", "8"] },
    { "id": 3, "tasks": ["9"] }
  ]
}
```

## Notes

- Property-based tests use `fast-check` for generating arbitrary MR configurations
- The exploration test (task 1) is expected to FAIL on unfixed code — this confirms the bug exists
- The preservation test (task 2) is expected to PASS on unfixed code — this captures baseline behavior
- After the fix (tasks 3-6), both test suites should pass
- The existing `tests/pairwise-conflict-correctness.test.ts` file will need assertion updates (task 6)
