# Bugfix Requirements Document

## Introduction

The GitLab MR Agent's pairwise conflict detection produces false-positive conflicts when two MRs targeting the same branch touch the same file but modify completely different sections. This causes MRs to be incorrectly excluded from the rebase queue even though git would merge them cleanly. The fix changes file-path overlap from a blocking exclusion to an informational warning, so MRs remain eligible for rebasing while the overlap is still surfaced in the analysis output.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN two MRs target the same branch AND touch at least one common file path (even if they modify entirely different sections) THEN the system excludes both MRs from the eligible rebase queue by adding them to `conflictedIids`

1.2 WHEN pairwise file-path overlap is detected THEN the system returns the overlapping MRs only in `pairwiseConflicts` and removes them from the `eligible` array, providing no way for downstream consumers to distinguish a hard conflict from an informational overlap warning

### Expected Behavior (Correct)

2.1 WHEN two MRs target the same branch AND touch at least one common file path THEN the system SHALL keep both MRs in the `eligible` array (they remain candidates for rebasing)

2.2 WHEN pairwise file-path overlap is detected THEN the system SHALL surface the overlap as a warning entry (e.g., in a `pairwiseWarnings` field or equivalent) in the analysis output so that callers are informed of the potential risk without blocking the MRs

### Unchanged Behavior (Regression Prevention)

3.1 WHEN an MR has `has_conflicts === true` OR `merge_status === "cannot_be_merged"` THEN the system SHALL CONTINUE TO exclude it from the eligible list via Phase 1 target-branch conflict filtering

3.2 WHEN two MRs target the same branch but share NO common file paths THEN the system SHALL CONTINUE TO mark both as eligible with no warnings

3.3 WHEN the GitLab API call to fetch MR changes fails for a given MR THEN the system SHALL CONTINUE TO skip that MR's pairwise check gracefully (log a warning, do not crash)

3.4 WHEN only one MR targets a given branch THEN the system SHALL CONTINUE TO skip pairwise analysis for that branch group and mark the MR as eligible
