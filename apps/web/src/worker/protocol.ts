import type {
  DuplicatesResult,
  FindingsResult,
  FragmentationResult,
  FullDetectionResult,
  LockfileFormat,
  NormalizedDependencyGraph,
  SemanticDiff,
  ValidationReport,
} from "@lockviz/core";

/**
 * The worker protocol.
 *
 * Written by hand rather than with a wrapper like Comlink for one reason:
 * cancellation. Dropping a second file while the first is still parsing must
 * abandon the first job, and that needs an explicit job id in every message
 * rather than a hidden promise the main thread cannot reach.
 */

export interface ParseRequest {
  type: "parse";
  jobId: number;
  bytes: ArrayBuffer;
  filename: string;
  /** Set when the user resolved an ambiguous detection themselves. */
  format?: LockfileFormat;
}

export interface DiffRequest {
  type: "diff";
  jobId: number;
  before: NormalizedDependencyGraph;
  after: NormalizedDependencyGraph;
}

export interface CancelRequest {
  type: "cancel";
  jobId: number;
}

export type WorkerRequest = ParseRequest | DiffRequest | CancelRequest;

/** Everything the report card needs, computed once in the worker. */
export interface AnalysisBundle {
  graph: NormalizedDependencyGraph;
  detection: FullDetectionResult;
  validation: ValidationReport;
  duplicates: DuplicatesResult;
  fragmentation: FragmentationResult;
  findings: FindingsResult;
  /** Milliseconds spent parsing and analysing, for the performance budget. */
  elapsedMs: number;
}

export interface ParseSuccess {
  type: "parsed";
  jobId: number;
  bundle: AnalysisBundle;
}

export interface DiffSuccess {
  type: "diffed";
  jobId: number;
  diff: SemanticDiff;
}

/**
 * A failure the user can act on.
 *
 * `kind` matters: an ambiguous file needs a format picker, a `bun.lockb` needs a
 * conversion command, and a corrupt file needs neither. Collapsing them into one
 * "something went wrong" would strip the only useful part of the message.
 */
export interface WorkerFailure {
  type: "failed";
  jobId: number;
  kind: "ambiguous" | "unsupported" | "binary-lockfile" | "parse-error";
  message: string;
  /** Present for `ambiguous`, so the UI can offer the candidates. */
  detection?: FullDetectionResult;
  /** Present for `binary-lockfile`. */
  conversionCommand?: string;
}

export type WorkerResponse = ParseSuccess | DiffSuccess | WorkerFailure;
