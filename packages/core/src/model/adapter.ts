import type { AdapterCapabilities } from "./capabilities.js";
import type { SourceLocation } from "./evidence.js";
import type { LockfileFormat, NormalizedDependencyGraph } from "./graph.js";

/** Result of content-based format detection. See docs/DETECTION.md. */
export interface DetectionResult {
  format: LockfileFormat;
  /** 0..1. Not a vibe: each signal contributes a documented weight. */
  confidence: number;
  /** Human-readable justifications, shown verbatim in the UI. */
  reasons: string[];
  detectedVersion?: string;
}

/** Optional extra files that let an adapter answer more questions. All of them
 * are opt-in: an adapter must work from the lockfile alone. */
export interface ParseContext {
  /** Root `package.json`. Upgrades dependency-kind and direct-dependency
   * capabilities for formats that do not record them. */
  rootManifest?: unknown;
  /** Workspace manifests, keyed by workspace path. */
  workspaceManifests?: Record<string, unknown>;
  filename?: string;
  /** Hard limits, enforced while parsing rather than after. */
  limits?: ParseLimits;
  /** Cooperative cancellation for the worker. */
  signal?: CancellationSignal;
}

/**
 * The part of `AbortSignal` that parsing actually uses.
 *
 * Declared structurally rather than importing the DOM lib: core stays free of
 * DOM types, and a real `AbortSignal` satisfies this without any adaptation.
 */
export interface CancellationSignal {
  readonly aborted: boolean;
}

export interface ParseLimits {
  maxBytes: number;
  maxNodes: number;
  maxEdges: number;
  maxDepth: number;
  maxMilliseconds: number;
}

/**
 * Every format gets its own explicit adapter. There is deliberately no shared
 * "smart" parser that tries to handle several formats — that is exactly how
 * subtle cross-format bugs get in.
 */
export interface LockfileAdapter {
  id: string;
  version: string;

  /** Decide whether this adapter can handle the input. Must never throw on
   * malformed input; return low confidence instead. */
  detect(input: Uint8Array, filename?: string): DetectionResult;

  parse(
    input: Uint8Array,
    context?: ParseContext,
  ): Promise<NormalizedDependencyGraph>;

  /** What this adapter can recover from a lockfile alone. A `context` with a
   * manifest can raise some of these; `parse` reports the effective values. */
  capabilities(): AdapterCapabilities;

  /** Map a native key back to its place in the file, for the Native Lockfile
   * View. Returns `null` when the key is not from the last parsed file. */
  traceSource(nativeKey: string): SourceLocation | null;
}
