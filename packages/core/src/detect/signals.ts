import type { LockfileFormat } from "../model/graph.js";

/**
 * One piece of evidence about what a file is.
 *
 * Detection is deliberately not a chain of `if (filename === ...)`. Each signal
 * contributes an independent, documented weight, and the reasons are shown to
 * the user — so when the answer is wrong, it is visibly wrong rather than
 * mysteriously wrong.
 */
export interface Signal {
  format: LockfileFormat;
  weight: number;
  reason: string;
  detectedVersion?: string;
}

/**
 * Weights, highest first.
 *
 * The ordering encodes the core principle: **contents beat names**. A structural
 * marker unique to one format is worth far more than a filename, because
 * filenames are routinely wrong — renamed in bug reports, downloaded as
 * `package-lock(1).json`, or attached to a manifest by mistake.
 */
export const WEIGHT = {
  /** A byte sequence only one format ever produces. */
  MAGIC_BYTES: 0.9,
  /** A structural marker unique to one format, e.g. `snapshots:` in pnpm v9. */
  STRUCTURAL_MARKER: 0.55,
  /** A header comment the tool writes, e.g. `# yarn lockfile v1`. */
  FORMAT_HEADER: 0.5,
  /** A field this format has and others do not, e.g. `lockfileVersion`. */
  DISTINCTIVE_FIELD: 0.35,
  /** The document parsed as the syntax this format uses. */
  SYNTAX_MATCH: 0.15,
  /** The filename matches convention. A hint, never a conclusion. */
  FILENAME: 0.1,
} as const;

/** Conventional filenames, used only as a weak tiebreaker. */
export const FILENAME_HINTS: Record<string, LockfileFormat[]> = {
  "package-lock.json": ["npm"],
  "npm-shrinkwrap.json": ["npm"],
  "pnpm-lock.yaml": ["pnpm"],
  // A bare `yarn.lock` is genuinely ambiguous between two incompatible
  // formats, which is exactly why the name cannot decide anything.
  "yarn.lock": ["yarn-classic", "yarn-modern"],
  "bun.lock": ["bun-text"],
  "bun.lockb": ["bun-binary"],
};

export interface FormatScore {
  score: number;
  reasons: string[];
  version?: string;
  /** Weight of the strongest single signal. A format needs one genuinely
   * distinctive signal to be nameable — a pile of weak hints must not add up to
   * a confident wrong answer. */
  strongestSignal: number;
}

/** Combines signal weights into a 0..1 confidence, per format. */
export function scoreSignals(
  signals: readonly Signal[],
): Map<LockfileFormat, FormatScore> {
  const byFormat = new Map<LockfileFormat, FormatScore>();

  for (const signal of signals) {
    const entry = byFormat.get(signal.format) ?? {
      score: 0,
      reasons: [],
      strongestSignal: 0,
    };
    entry.strongestSignal = Math.max(entry.strongestSignal, signal.weight);

    // Diminishing returns rather than a plain sum: five weak hints should never
    // outrank one decisive structural marker, and the score has to stay in 0..1.
    entry.score = entry.score + signal.weight * (1 - entry.score);
    entry.reasons.push(signal.reason);
    if (signal.detectedVersion !== undefined) {
      entry.version = signal.detectedVersion;
    }

    byFormat.set(signal.format, entry);
  }

  return byFormat;
}
