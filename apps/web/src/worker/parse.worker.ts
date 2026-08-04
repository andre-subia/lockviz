/// <reference lib="webworker" />

import {
  AmbiguousFormatError,
  BunBinaryLockfileError,
  collectFindings,
  DependencyGraph,
  detectFormat,
  diffGraphs,
  findDuplicates,
  measureFragmentation,
  parseLockfile,
  UnsupportedFormatError,
  validateGraph,
} from "@lockviz/core";
import type {
  AnalysisBundle,
  WorkerRequest,
  WorkerResponse,
} from "./protocol.js";

/**
 * Parsing and analysis, off the main thread.
 *
 * A monorepo lockfile takes long enough that doing this inline would freeze the
 * tab. Everything here is pure computation over bytes the main thread handed
 * over — the worker opens no network connection and touches no storage, which
 * is what makes "your lockfile never leaves the browser" a structural fact
 * rather than a promise.
 */

const scope = self as unknown as DedicatedWorkerGlobalScope;

/** Jobs the main thread has abandoned. Checked before every reply. */
const cancelled = new Set<number>();

scope.addEventListener("message", (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;

  if (request.type === "cancel") {
    cancelled.add(request.jobId);
    return;
  }

  void handle(request);
});

async function handle(request: WorkerRequest): Promise<void> {
  if (request.type === "cancel") return;

  try {
    const response =
      request.type === "parse" ? await runParse(request) : runDiff(request);

    // The user has moved on; sending this now would overwrite whatever they
    // are looking at with a stale result.
    if (cancelled.has(request.jobId)) {
      cancelled.delete(request.jobId);
      return;
    }
    scope.postMessage(response);
  } catch (error) {
    if (cancelled.has(request.jobId)) {
      cancelled.delete(request.jobId);
      return;
    }
    scope.postMessage(toFailure(request.jobId, error));
  }
}

async function runParse(
  request: Extract<WorkerRequest, { type: "parse" }>,
): Promise<WorkerResponse> {
  const started = performance.now();
  const bytes = new Uint8Array(request.bytes);

  const { graph, detection } = await parseLockfile(bytes, {
    filename: request.filename,
    ...(request.format ? { format: request.format } : {}),
  });

  const indexed = new DependencyGraph(graph);

  const bundle: AnalysisBundle = {
    graph,
    detection,
    validation: validateGraph(graph),
    duplicates: findDuplicates(indexed),
    fragmentation: measureFragmentation(indexed),
    findings: collectFindings(indexed),
    elapsedMs: Math.round(performance.now() - started),
  };

  return { type: "parsed", jobId: request.jobId, bundle };
}

function runDiff(
  request: Extract<WorkerRequest, { type: "diff" }>,
): WorkerResponse {
  return {
    type: "diffed",
    jobId: request.jobId,
    diff: diffGraphs(request.before, request.after),
  };
}

/** Turns an error into something the UI can act on, not just display. */
function toFailure(jobId: number, error: unknown): WorkerResponse {
  if (error instanceof AmbiguousFormatError) {
    return {
      type: "failed",
      jobId,
      kind: "ambiguous",
      message: error.message,
      detection: error.detection,
    };
  }

  if (error instanceof BunBinaryLockfileError) {
    return {
      type: "failed",
      jobId,
      kind: "binary-lockfile",
      message: error.message,
      conversionCommand: error.conversionCommand,
    };
  }

  if (error instanceof UnsupportedFormatError) {
    return {
      type: "failed",
      jobId,
      kind: "unsupported",
      message: error.message,
      detection: error.detection,
    };
  }

  return {
    type: "failed",
    jobId,
    kind: "parse-error",
    message: error instanceof Error ? error.message : String(error),
  };
}

// Re-exported so the client can reuse detection without spinning up a parse.
export { detectFormat };
