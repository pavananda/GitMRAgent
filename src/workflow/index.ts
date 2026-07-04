// Workflow engine module - barrel file
export {
  filterTargetBranchConflicts,
  detectPairwiseConflicts,
  analyzeConflicts,
} from "./conflict-detector.js";
export type { ConflictResult, PairwiseResult } from "./conflict-detector.js";
export { rebaseAll, rebaseSingle } from "./rebase-executor.js";
export type { RebaseReport } from "./rebase-executor.js";
export { discoverEligibleMRs, isDraft } from "./discovery.js";
export type { DiscoveryResult } from "./discovery.js";
export { runCycle } from "./engine.js";
