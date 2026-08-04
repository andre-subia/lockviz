import type { EvidenceLevel, SourceLocation } from "./evidence.js";

/**
 * The role a dependency plays.
 *
 * `unknown` is a real, common answer — a Yarn Classic lockfile on its own cannot
 * distinguish a dev dependency from a production one. Defaulting that to
 * `dependency` would be a lie the user has no way to detect.
 */
export type DependencyKind =
  | "dependency"
  | "devDependency"
  | "peerDependency"
  | "optionalDependency"
  | "workspace"
  | "unknown";

/**
 * A resolved edge between two package instances.
 *
 * Edges connect **instances**, not names, so a single package depended on from
 * two different peer contexts produces two distinct edges to two distinct nodes.
 */
export interface DependencyEdge {
  /** Deterministic id derived from `from`, `to`, `kind` and `requestedRange`. */
  id: string;

  /** Source instance id. Always references a node present in the graph — the
   * validator enforces this. */
  from: string;
  /** Target instance id. */
  to: string;

  kind: DependencyKind;
  /** The semver range or protocol string the dependent asked for, e.g. `^4.17.0`
   * or `workspace:*`. This is what an upgrade has to satisfy. */
  requestedRange?: string;

  optional?: boolean;
  /** The resolution was forced by an `overrides` / `resolutions` entry. */
  overridden?: boolean;
  /** The target was patched, so the installed code differs from the registry. */
  patched?: boolean;

  evidence: EvidenceLevel;
  nativeMetadata: Record<string, unknown>;
  sourceLocation?: SourceLocation;
}
