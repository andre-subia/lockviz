/**
 * How a piece of information was obtained.
 *
 * This is the backbone of the whole tool. Every field of the canonical model
 * and every analysis result carries one of these, so the UI can always answer
 * "how do you know that?".
 *
 * The rule that matters most: **absent data never becomes `false`**. If a
 * lockfile cannot tell us whether a package is a dev dependency, the answer is
 * `unknown`, not `dependency`.
 */
export type EvidenceLevel =
  /** Stated literally in the source file. Read, not computed. */
  | "explicit"
  /** Computed by a documented, deterministic rule from explicit data. */
  | "derived"
  /** Produced by a heuristic that can be wrong. */
  | "inferred"
  /** Not recoverable from the inputs provided. */
  | "unknown";

/** Ordered weakest to strongest, for comparisons and for sorting the UI. */
export const EVIDENCE_ORDER: readonly EvidenceLevel[] = [
  "unknown",
  "inferred",
  "derived",
  "explicit",
];

/** Returns the weakest of the given levels — evidence never gets stronger than
 * its weakest link. A path is only as explicit as its least explicit edge. */
export function weakestEvidence(
  ...levels: readonly EvidenceLevel[]
): EvidenceLevel {
  let weakest: EvidenceLevel = "explicit";
  for (const level of levels) {
    if (EVIDENCE_ORDER.indexOf(level) < EVIDENCE_ORDER.indexOf(weakest)) {
      weakest = level;
    }
  }
  return weakest;
}

/**
 * A byte range in an input file, so any node or edge can be opened at the exact
 * place it came from.
 *
 * `offset`/`length` are the ground truth; `startLine`/`endLine` are computed
 * from them by `LineIndex`. `jsonPointer` and `yamlPath` are the native address
 * inside the document, which is what the Native Lockfile View highlights.
 */
export interface SourceLocation {
  /** Name of the file this came from, e.g. `pnpm-lock.yaml`. */
  file: string;
  offset: number;
  length: number;
  startLine?: number;
  endLine?: number;
  jsonPointer?: string;
  yamlPath?: string;
}

/**
 * Identifies a documented derivation rule.
 *
 * Anything marked `derived` must name the rule that produced it, so a reader can
 * look up exactly what was assumed. Rules are documented in docs/EVIDENCE.md.
 */
export type DerivationRuleId =
  /** npm lists no edges; they follow from walking up the node_modules path. */
  | "rule:npm-nm-resolution"
  /** npm v1 nests packages, so the parent-child relation is the tree itself. */
  | "rule:npm-v1-tree-nesting"
  /** A package's role follows from which manifest section the root declared it in. */
  | "rule:npm-root-dependency-kind"
  /** pnpm encodes peer context as a suffix on the dep path. */
  | "rule:pnpm-peer-suffix"
  /** pnpm importers name the workspace each root belongs to. */
  | "rule:pnpm-importer-workspace"
  /** Yarn Classic keys are descriptors; edges resolve by matching them. */
  | "rule:yarn-descriptor-match"
  /** Yarn Berry `virtual:` locators are peer contexts. */
  | "rule:yarn-virtual-peer-context"
  /** Bun nests resolutions under `parent/child` keys. */
  | "rule:bun-nested-resolution"
  /** Reachability from a declared root, computed on the graph. */
  | "rule:graph-reachability";

/**
 * The full justification for a single analysis claim.
 *
 * Every result the UI displays — a path, a duplicate group, a peer conflict —
 * comes with one of these. `limitations` is required on purpose: there is always
 * something a lockfile cannot tell you, and hiding that is how tools mislead.
 */
export interface AnalysisEvidence {
  /** Stable identifier for the claim, so the UI can link to it. */
  claimId: string;
  level: EvidenceLevel;
  nodes: string[];
  edges: string[];
  sourceLocations: SourceLocation[];
  /** Name of the algorithm or derivation rule that produced the claim. */
  algorithm?: string;
  rules?: DerivationRuleId[];
  externalSources?: string[];
  /** What this claim cannot tell you. Never leave this empty by default. */
  limitations: string[];
}
