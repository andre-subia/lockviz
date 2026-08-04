import { detectFormat, type FullDetectionResult } from "../detect/detector.js";
import type { ParseContext } from "../model/adapter.js";
import type {
  LockfileFormat,
  NormalizedDependencyGraph,
} from "../model/graph.js";
import {
  BunBinaryLockfileError,
  isBunBinaryLockfile,
  parseBunLockfile,
} from "./bun/bun-adapter.js";
import { parseNpmLockfile } from "./npm/npm-adapter.js";
import { parsePnpmLockfile } from "./pnpm/pnpm-adapter.js";
import { parseYarnBerryLockfile } from "./yarn/yarn-berry-adapter.js";
import { parseYarnClassicLockfile } from "./yarn/yarn-classic-adapter.js";

export { parseDepPath, peerContextOf } from "./pnpm/dep-path.js";
export { classifySource } from "./shared/source-kind.js";
export { parseLocator } from "./yarn/berry-locator.js";
export {
  BunBinaryLockfileError,
  isBunBinaryLockfile,
  parseBunLockfile,
  parseNpmLockfile,
  parsePnpmLockfile,
  parseYarnBerryLockfile,
  parseYarnClassicLockfile,
};

/** Raised when a file is recognized but no adapter can read it. */
export class UnsupportedFormatError extends Error {
  readonly detection: FullDetectionResult;

  constructor(detection: FullDetectionResult) {
    super(
      detection.format === "unknown"
        ? `This file does not look like a lockfile lockviz can read. ${detection.reasons.join(" ")}`
        : `No parser is available for ${detection.format}.`,
    );
    this.name = "UnsupportedFormatError";
    this.detection = detection;
  }
}

/**
 * Raised when detection is too close to call.
 *
 * Silently picking the higher-scoring candidate is exactly the behaviour this
 * tool exists to avoid — the user is shown both and chooses, which is why
 * `parseLockfile` accepts a `format` override.
 */
export class AmbiguousFormatError extends Error {
  readonly detection: FullDetectionResult;

  constructor(detection: FullDetectionResult) {
    const options = detection.candidates
      .map((candidate) => `${candidate.format} (${candidate.confidence})`)
      .join(" or ");
    super(
      `This file could be ${options}. lockviz will not choose for you — pick a format to continue.`,
    );
    this.name = "AmbiguousFormatError";
    this.detection = detection;
  }
}

export interface ParseResult {
  graph: NormalizedDependencyGraph;
  detection: FullDetectionResult;
}

/**
 * Detects a lockfile's format and parses it.
 *
 * The single entry point the app and any future CLI use. Pass `format` to
 * override detection — needed when the file is genuinely ambiguous, and useful
 * when a user knows better than the heuristics do.
 */
export async function parseLockfile(
  input: Uint8Array,
  context?: ParseContext & { format?: LockfileFormat },
): Promise<ParseResult> {
  const detection = detectFormat(input, context?.filename);
  const format = context?.format ?? detection.format;

  if (context?.format === undefined && detection.ambiguous) {
    throw new AmbiguousFormatError(detection);
  }

  const graph = await parseWithFormat(format, input, context, detection);
  return { graph, detection };
}

async function parseWithFormat(
  format: LockfileFormat,
  input: Uint8Array,
  context: ParseContext | undefined,
  detection: FullDetectionResult,
): Promise<NormalizedDependencyGraph> {
  switch (format) {
    case "npm":
      return parseNpmLockfile(input, context);
    case "pnpm":
      return parsePnpmLockfile(input, context);
    case "yarn-classic":
      return parseYarnClassicLockfile(input, context);
    case "yarn-modern":
      return parseYarnBerryLockfile(input, context);
    case "bun-text":
      return parseBunLockfile(input, context);
    case "bun-binary":
      throw new BunBinaryLockfileError();
    default:
      throw new UnsupportedFormatError(detection);
  }
}
