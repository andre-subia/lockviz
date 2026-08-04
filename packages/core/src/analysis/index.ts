export type { CyclesResult } from "./cycles.js";
export { findCycles, topologicalOrder } from "./cycles.js";
export type {
  DuplicateGroup,
  DuplicatesResult,
  FragmentationResult,
} from "./duplicates.js";
export { findDuplicates, measureFragmentation } from "./duplicates.js";
export type { Finding, FindingKind, FindingsResult } from "./findings.js";
export { collectFindings } from "./findings.js";
export type { ImpactResult, RemovalImpact } from "./impact.js";
export { impactOf, removalImpact } from "./impact.js";
export type {
  DependencyPath,
  PathSearchLimits,
  WhyInstalledResult,
} from "./paths.js";
export { shortestPathFromRoot, whyInstalled } from "./paths.js";
