import type { AdapterCapabilities } from "./capabilities.js";
import type { DependencyEdge } from "./dependency-edge.js";
import type { SourceLocation } from "./evidence.js";
import type { Manager, PackageInstance } from "./package-instance.js";

/** Every lockfile shape lockviz can recognize. */
export type LockfileFormat =
  | "npm"
  | "pnpm"
  | "yarn-classic"
  | "yarn-modern"
  | "bun-text"
  | "bun-binary"
  | "unknown";

/** A section of the input the parser saw but did not understand. Reported
 * rather than dropped, so a new lockfile version cannot silently lose data. */
export interface UnrecognizedSection {
  path: string;
  reason: string;
  sourceLocation?: SourceLocation;
}

/** A non-fatal problem found while parsing. Fatal ones throw. */
export interface ParseWarning {
  code: string;
  message: string;
  sourceLocation?: SourceLocation;
}

/** Everything needed to reproduce and audit a parse. Travels with every export
 * so a shared report can be checked against the original file. */
export interface GraphProvenance {
  filename: string;
  /** SHA-256 of the exact input bytes. */
  sourceHash: string;
  sourceBytes: number;
  format: LockfileFormat;
  formatVersion?: string;
  manager: Manager;
  adapterId: string;
  /** Version of the parser that produced this graph. Output can change between
   * versions; a report without this is not reproducible. */
  adapterVersion: string;
}

/**
 * The canonical model: the single shape every adapter produces and every
 * consumer reads.
 *
 * Node and edge arrays are sorted by id so that serializing the same input twice
 * yields byte-identical output. That determinism is a tested guarantee, not a
 * side effect.
 */
export interface NormalizedDependencyGraph {
  provenance: GraphProvenance;
  capabilities: AdapterCapabilities;

  /** Sorted by `id`. */
  nodes: PackageInstance[];
  /** Sorted by `id`. Every `from` and `to` references a node in `nodes`. */
  edges: DependencyEdge[];

  /** Ids of the instances that are entry points: the root manifest and each
   * workspace. Sorted. */
  roots: string[];
  /** Workspace names found in the file. Sorted. Empty is meaningful: it means
   * the project is not a monorepo, or the format cannot say. */
  workspaces: string[];

  unrecognized: UnrecognizedSection[];
  warnings: ParseWarning[];
  /** Set when a safety limit was hit and the graph is incomplete. The UI must
   * show this — a truncated graph that looks complete is worse than no graph. */
  truncated?: { reason: string; limit: number; observed: number };
}
