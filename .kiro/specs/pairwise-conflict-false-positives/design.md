# Pairwise Conflict False Positives Bugfix Design

## Overview

The `detectPairwiseConflicts` function in `conflict-detector.ts` currently treats file-path overlap between two MRs targeting the same branch as a blocking conflict — it removes both MRs from the `eligible` array and reports them only in `pairwiseConflicts`. In practice, two MRs can touch the same file but modify entirely different sections, meaning git would merge them cleanly. This causes false-positive exclusions that block legitimate rebases.

The fix changes file-path overlap from a blocking exclusion to an informational warning. MRs remain eligible for rebasing, and the overlap is surfaced in a new `pairwiseWarnings` field so downstream consumers are still informed of potential risk.

## Glossary

- **Bug_Condition (C)**: Two MRs target the same branch AND share at least one file path — currently triggers exclusion from `eligible`
- **Property (P)**: Both MRs remain in `eligible`; overlap is reported as a non-blocking warning
- **Preservation**: Phase 1 target-branch conflict filtering (`has_conflicts`, `merge_status`) continues to exclude MRs; error handling continues to skip gracefully; single-MR branches skip pairwise analysis
- **detectPairwiseConflicts**: The function in `src/workflow/conflict-detector.ts` that groups MRs by target branch, fetches file changes, and detects overlaps
- **analyzeConflicts**: The orchestrator function combining Phase 1 (target-branch filter) and Phase 2 (pairwise detection)
- **PairwiseResult**: Interface returned by `detectPairwiseConflicts` — currently contains `eligible` and `pairwiseConflicts`
- **ConflictAnalysis**: Interface returned by `analyzeConflicts` — currently contains `targetBranchConflicts`, `pairwiseConflicts`, and `eligible`
- **conflictedIids**: The `Set<number>` used internally to track which MR IIDs are excluded from `eligible`

## Bug Details

### Bug Condition

The bug manifests when two or more MRs target the same branch and their changed file lists share at least one common path. The `detectPairwiseConflicts` function adds both MRs to `conflictedIids` and removes them from the `eligible` array, even though file-path overlap alone does not guarantee a merge conflict.

**Formal Specification:**
```
FUNCTION isBugCondition(input)
  INPUT: input of type { mrs: MergeRequest[], changesMap: Map<number, Set<string>> }
  OUTPUT: boolean
  
  LET groups = groupByTargetBranch(input.mrs)
  FOR EACH group WHERE group.length >= 2 DO
    FOR EACH pair (mrA, mrB) in group DO
      LET filesA = input.changesMap.get(mrA.iid) ?? {}
      LET filesB = input.changesMap.get(mrB.iid) ?? {}
      LET overlap = filesA INTERSECT filesB
      IF overlap.size > 0 THEN
        RETURN true   // Bug condition: overlap causes exclusion
      END IF
    END FOR
  END FOR
  RETURN false
END FUNCTION
```

### Examples

- **MR !10 and MR !11** both target `main`, both touch `src/utils/helpers.ts` but modify different functions → Currently excluded from eligible; should remain eligible with a warning
- **MR !20 and MR !21** both target `develop`, MR !20 renames `src/old.ts` to `src/new.ts`, MR !21 modifies `src/old.ts` → `old_path` overlap detected, both excluded; should remain eligible with a warning
- **MR !30 and MR !31** both target `main`, MR !30 touches `README.md`, MR !31 touches `package.json` → No overlap, both remain eligible, no warnings (unchanged behavior)
- **MR !40** has `has_conflicts: true` → Excluded in Phase 1, never reaches pairwise check (unchanged behavior)

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- MRs with `has_conflicts === true` or `merge_status === "cannot_be_merged"` are excluded in Phase 1 (`filterTargetBranchConflicts`)
- MRs targeting the same branch with NO shared file paths remain eligible with no warnings
- When the GitLab API fails to fetch MR changes, the MR is skipped gracefully with a log warning
- When only one MR targets a branch, pairwise analysis is skipped and the MR remains eligible
- The `filterTargetBranchConflicts` function behavior is completely unchanged

**Scope:**
All inputs where file-path overlap does NOT exist between same-branch MRs are completely unaffected by this fix. Phase 1 target-branch filtering is not touched at all. The only behavioral change is that file-path overlap no longer removes MRs from `eligible`.

## Hypothesized Root Cause

Based on the code analysis, the root cause is clear and confirmed:

1. **Intentional-but-overly-conservative design**: In `detectPairwiseConflicts`, lines 89-90 add both MR IIDs to `conflictedIids` when overlap is detected:
   ```typescript
   conflictedIids.add(mrA.iid);
   conflictedIids.add(mrB.iid);
   ```
   Then line 100 filters them out of `eligible`:
   ```typescript
   const eligible = mrs.filter((mr) => !conflictedIids.has(mr.iid));
   ```

2. **Missing distinction between warning and conflict**: The `PairwiseResult` interface only has `pairwiseConflicts` (blocking) with no way to surface non-blocking warnings. The `ConflictAnalysis` type propagates this same limitation.

3. **Field naming reinforces the bug**: The field is named `pairwiseConflicts` which implies blocking conflicts, making it natural for callers to treat overlap as a hard stop rather than informational.

## Correctness Properties

Property 1: Bug Condition - File-Path Overlap No Longer Excludes MRs

_For any_ set of MRs where two or more target the same branch and share at least one file path (isBugCondition returns true), the fixed `detectPairwiseConflicts` function SHALL keep all such MRs in the `eligible` array AND report the overlap in a `pairwiseWarnings` field.

**Validates: Requirements 2.1, 2.2**

Property 2: Preservation - Phase 1 Filtering and Non-Overlap Behavior

_For any_ input where file-path overlap does NOT exist between same-branch MRs (isBugCondition returns false), the fixed code SHALL produce the same `eligible` results as the original code, preserving Phase 1 conflict exclusion, graceful API error handling, and single-MR branch skipping.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4**

## Fix Implementation

### Changes Required

**File**: `src/types/index.ts`

**Type Changes**:
1. **Rename field in `ConflictAnalysis`**: Change `pairwiseConflicts` to `pairwiseWarnings` to reflect non-blocking semantics
   - Old: `pairwiseConflicts: Array<{ mrIids: [number, number]; overlappingFiles: string[] }>`
   - New: `pairwiseWarnings: Array<{ mrIids: [number, number]; overlappingFiles: string[] }>`

**File**: `src/workflow/conflict-detector.ts`

**Interface Changes**:
1. **Rename in `PairwiseResult`**: Change `pairwiseConflicts` field to `pairwiseWarnings`
   - Old: `pairwiseConflicts: Array<{ mrIids: [number, number]; overlappingFiles: string[] }>`
   - New: `pairwiseWarnings: Array<{ mrIids: [number, number]; overlappingFiles: string[] }>`

**Function Changes — `detectPairwiseConflicts`**:
2. **Remove `conflictedIids` set**: No longer needed since overlapping MRs are not excluded
3. **Rename internal array**: `pairwiseConflicts` → `pairwiseWarnings`
4. **Remove exclusion logic**: Delete the lines that add MR IIDs to `conflictedIids` and the filter that removes them from `eligible`
5. **Return all input MRs as eligible**: `eligible` simply equals the input `mrs` array (all remain eligible)
6. **Update log level**: Change `logger.info("Pairwise conflict detected"...)` to `logger.info("Pairwise overlap warning"...)` to reflect non-blocking nature

**Function Changes — `analyzeConflicts`**:
7. **Update field name**: Change `pairwiseConflicts` to `pairwiseWarnings` in the returned `ConflictAnalysis` object

**File**: `src/tools/check-conflicts.ts`

8. **Update log field**: Change `pairwiseConflicts` reference in the logging to `pairwiseWarnings`

**File**: `tests/pairwise-conflict-correctness.test.ts`

9. **Update assertions**: Tests currently assert that overlapping MRs are NOT in `eligible` — reverse these to assert they ARE in `eligible`
10. **Rename field references**: Update `result.pairwiseConflicts` → `result.pairwiseWarnings`
11. **Update property description**: Reflect that overlap produces warnings, not exclusion

## Testing Strategy

### Validation Approach

The testing strategy follows a two-phase approach: first, surface counterexamples that demonstrate the bug on unfixed code (overlapping MRs incorrectly excluded), then verify the fix works correctly and preserves existing behavior.

### Exploratory Bug Condition Checking

**Goal**: Surface counterexamples that demonstrate the bug BEFORE implementing the fix. Confirm that file-path overlap currently causes exclusion from `eligible`.

**Test Plan**: Write tests that create two MRs targeting the same branch with shared file paths, run `detectPairwiseConflicts`, and assert that both MRs remain in `eligible`. Run on UNFIXED code to observe failures.

**Test Cases**:
1. **Basic Overlap Test**: Two MRs sharing one file — assert both remain eligible (will fail on unfixed code)
2. **Multiple Shared Files Test**: Two MRs sharing multiple files — assert both remain eligible (will fail on unfixed code)
3. **Renamed File Overlap Test**: Overlap via `old_path`/`new_path` — assert both remain eligible (will fail on unfixed code)
4. **Three MRs Chain Overlap Test**: MR A overlaps with B, B overlaps with C but not A — assert all remain eligible (will fail on unfixed code)

**Expected Counterexamples**:
- `eligible` array is empty when two MRs share a file path
- MR IIDs appear in `conflictedIids` set solely due to file-path intersection

### Fix Checking

**Goal**: Verify that for all inputs where the bug condition holds, the fixed function produces the expected behavior.

**Pseudocode:**
```
FOR ALL input WHERE isBugCondition(input) DO
  result := detectPairwiseConflicts_fixed(input.mrs, mockClient, logger)
  ASSERT input.mrs SUBSET OF result.eligible
  ASSERT result.pairwiseWarnings contains overlap entries for the shared files
END FOR
```

### Preservation Checking

**Goal**: Verify that for all inputs where the bug condition does NOT hold, the fixed function produces the same result as the original function.

**Pseudocode:**
```
FOR ALL input WHERE NOT isBugCondition(input) DO
  ASSERT detectPairwiseConflicts_original(input) = detectPairwiseConflicts_fixed(input)
END FOR
```

**Testing Approach**: Property-based testing is recommended for preservation checking because:
- It generates many random MR configurations (varying branches, file paths, conflict flags)
- It catches edge cases like empty MR lists, single-MR branches, and API failures
- It provides strong guarantees that Phase 1 filtering and non-overlap behavior are unchanged

**Test Plan**: Observe behavior on UNFIXED code first for non-overlapping MRs and Phase 1 filtering, then write property-based tests capturing that behavior.

**Test Cases**:
1. **Phase 1 Preservation**: Verify that MRs with `has_conflicts: true` or `merge_status: "cannot_be_merged"` continue to be excluded (run on both original and fixed code)
2. **No-Overlap Preservation**: Verify that MRs with disjoint file sets remain eligible with no warnings (run on both original and fixed code)
3. **Single-MR Branch Preservation**: Verify that branches with a single MR skip pairwise analysis (run on both original and fixed code)
4. **API Error Preservation**: Verify that failed `getMergeRequestChanges` calls are handled gracefully (run on both original and fixed code)

### Unit Tests

- Test `detectPairwiseConflicts` with overlapping files → MRs remain eligible, warnings produced
- Test `detectPairwiseConflicts` with disjoint files → MRs eligible, no warnings
- Test `detectPairwiseConflicts` with API failure → skipped MR, no crash
- Test `filterTargetBranchConflicts` unchanged behavior (existing tests still pass)
- Test `analyzeConflicts` returns `pairwiseWarnings` field correctly

### Property-Based Tests

- Generate random MR pairs with shared files, assert all remain in `eligible` and warnings contain the shared paths
- Generate random MR pairs with guaranteed-disjoint files, assert all eligible and zero warnings
- Generate random MR lists with mixed `has_conflicts`/`merge_status` values, assert Phase 1 partitioning is unchanged
- Generate random branch groupings (1 MR, 2 MRs, 5 MRs), verify single-MR branches produce no warnings

### Integration Tests

- Full `analyzeConflicts` flow with overlapping MRs: verify `eligible` includes them and `pairwiseWarnings` reports overlap
- Full `checkConflicts` tool invocation: verify the tool output shape includes `pairwiseWarnings` instead of `pairwiseConflicts`
- Verify `CycleResult.skippedPairwise` counter no longer increments for file-path-only overlaps (or is removed/renamed)
