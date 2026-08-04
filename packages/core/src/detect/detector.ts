import type { DetectionResult } from "../model/adapter.js";
import type { LockfileFormat } from "../model/graph.js";
import {
  FILENAME_HINTS,
  type Signal,
  scoreSignals,
  WEIGHT,
} from "./signals.js";

/** The exact bytes every `bun.lockb` starts with. */
const BUN_BINARY_MAGIC = "#!/usr/bin/env bun\nbun-lockfile-format-v0\n";

/** How much of the file to inspect. Enough to see the header and structure of
 * even a heavily indented lockfile, without decoding 40 MB to answer "what is
 * this?". */
const SNIFF_BYTES = 64 * 1024;

/**
 * A candidate format with its own score, kept even when it loses.
 *
 * Surfacing the runner-up is what lets the UI say "this is probably Yarn Berry,
 * but it could be Yarn Classic" instead of quietly picking one and being wrong.
 */
export interface DetectionCandidate {
  format: LockfileFormat;
  confidence: number;
  reasons: string[];
  detectedVersion?: string;
}

export interface FullDetectionResult extends DetectionResult {
  /** All candidates, best first. Length > 1 means the input was ambiguous. */
  candidates: DetectionCandidate[];
  /** True when the runner-up is close enough that the user should choose. */
  ambiguous: boolean;
}

/** Two candidates within this margin are treated as genuinely ambiguous. */
const AMBIGUITY_MARGIN = 0.15;

/**
 * Identifies a lockfile from its contents.
 *
 * Never throws. A file that cannot be parsed at all is a legitimate answer
 * (`unknown` with reasons), not an exception — the caller is a drop zone
 * handling whatever a user drags in.
 */
export function detectFormat(
  input: Uint8Array,
  filename?: string,
): FullDetectionResult {
  const signals: Signal[] = [];

  if (input.byteLength === 0) {
    return {
      format: "unknown",
      confidence: 0,
      reasons: ["The file is empty."],
      candidates: [],
      ambiguous: false,
    };
  }

  const head = input.subarray(0, SNIFF_BYTES);
  const text = new TextDecoder("utf-8", { fatal: false }).decode(head);

  collectBinarySignals(text, signals);
  collectHeaderSignals(text, signals);
  collectJsonSignals(text, signals);
  collectYamlSignals(text, signals);
  collectFilenameSignals(filename, signals);

  return rank(signals, filename);
}

/** Binary formats are decided by magic bytes and nothing else. */
function collectBinarySignals(text: string, signals: Signal[]): void {
  if (text.startsWith(BUN_BINARY_MAGIC)) {
    signals.push({
      format: "bun-binary",
      weight: WEIGHT.MAGIC_BYTES,
      reason: "Starts with the bun.lockb magic header.",
    });
  }
}

function collectHeaderSignals(text: string, signals: Signal[]): void {
  if (/^#\s*yarn\s+lockfile\s+v1\b/m.test(text)) {
    signals.push({
      format: "yarn-classic",
      weight: WEIGHT.FORMAT_HEADER,
      reason: "Contains the `# yarn lockfile v1` header comment.",
      detectedVersion: "1",
    });
  }

  // Berry writes `__metadata: version: N` at the top of every lockfile. This is
  // the only reliable way to tell Berry from Classic — both are called
  // `yarn.lock` and both look vaguely like indented text.
  const berryVersion =
    /^__metadata:\s*$[\s\S]{0,200}?^\s+version:\s*(\d+)/m.exec(text)?.[1];
  if (berryVersion !== undefined) {
    signals.push({
      format: "yarn-modern",
      weight: WEIGHT.STRUCTURAL_MARKER,
      reason: `Contains a \`__metadata\` block with version ${berryVersion}, which only Yarn Berry writes.`,
      detectedVersion: berryVersion,
    });
  }
}

function collectJsonSignals(text: string, signals: Signal[]): void {
  // Being a JSON object is not evidence for any particular format — every
  // manifest, tsconfig and settings file in a project is one too. Syntax only
  // gates the format-specific checks below.
  if (!/^\s*\{/.test(text)) return;

  const lockfileVersion = /"lockfileVersion"\s*:\s*(\d+)/.exec(text)?.[1];

  // Both npm and Bun use `lockfileVersion`, so it alone decides nothing. The
  // discriminator is what sits next to it.
  const hasNpmPackagesMap = /"packages"\s*:\s*\{/.test(text);
  const hasNpmDependencies = /"dependencies"\s*:\s*\{/.test(text);
  const hasBunWorkspaces = /"workspaces"\s*:\s*\{/.test(text);
  const hasNodeModulesKeys = /"node_modules\//.test(text);

  if (
    lockfileVersion !== undefined &&
    (hasNpmPackagesMap || hasNpmDependencies)
  ) {
    if (hasBunWorkspaces && !hasNodeModulesKeys) {
      signals.push({
        format: "bun-text",
        weight: WEIGHT.STRUCTURAL_MARKER,
        reason: `Has \`lockfileVersion: ${lockfileVersion}\` beside a \`workspaces\` object, which is Bun's text lockfile shape.`,
        detectedVersion: lockfileVersion,
      });
    } else {
      signals.push({
        format: "npm",
        weight: WEIGHT.DISTINCTIVE_FIELD,
        reason: `Has \`lockfileVersion: ${lockfileVersion}\` with a ${hasNpmPackagesMap ? "`packages`" : "`dependencies`"} map.`,
        detectedVersion: lockfileVersion,
      });
    }
  }

  // `requires` is npm's own field and appears in no other lockfile format. It
  // is what makes a v1 nested tree — which has no `node_modules/` keys — still
  // confidently identifiable.
  if (/"requires"\s*:\s*(true|\{)/.test(text)) {
    signals.push({
      format: "npm",
      weight: WEIGHT.STRUCTURAL_MARKER,
      reason: "Contains a `requires` field, which only npm writes.",
    });
  }

  if (hasNodeModulesKeys) {
    signals.push({
      format: "npm",
      weight: WEIGHT.STRUCTURAL_MARKER,
      reason: "Keys are `node_modules/` install paths, which only npm records.",
    });
  }

  // Bun stores each package as a tuple: ["name@version", registry, meta, hash].
  if (/"[^"]+"\s*:\s*\[\s*"[^"@]+@[^"]+"\s*,/.test(text)) {
    signals.push({
      format: "bun-text",
      weight: WEIGHT.STRUCTURAL_MARKER,
      reason:
        "Packages are `[name@version, ...]` tuples, which is Bun's shape.",
    });
  }

  // Trailing commas are legal in bun.lock and illegal in package-lock.json.
  if (/,\s*[}\]]/.test(text)) {
    signals.push({
      format: "bun-text",
      weight: WEIGHT.DISTINCTIVE_FIELD,
      reason:
        "Contains trailing commas, so it is JSONC rather than strict JSON.",
    });
  }
}

function collectYamlSignals(text: string, signals: Signal[]): void {
  const lockfileVersion = /^lockfileVersion:\s*'?([\d.]+)'?/m.exec(text)?.[1];
  if (lockfileVersion !== undefined) {
    signals.push({
      format: "pnpm",
      weight: WEIGHT.DISTINCTIVE_FIELD,
      reason: `Has a top-level \`lockfileVersion: ${lockfileVersion}\` in YAML.`,
      detectedVersion: lockfileVersion,
    });
  }

  if (/^importers:\s*$/m.test(text)) {
    signals.push({
      format: "pnpm",
      weight: WEIGHT.STRUCTURAL_MARKER,
      reason: "Has an `importers` section, which is unique to pnpm.",
    });
  }

  if (/^snapshots:\s*$/m.test(text)) {
    signals.push({
      format: "pnpm",
      weight: WEIGHT.STRUCTURAL_MARKER,
      reason: "Has a `snapshots` section, introduced in pnpm lockfile v9.",
    });
  }

  if (/^\s+resolution:\s*\{integrity:/m.test(text)) {
    signals.push({
      format: "pnpm",
      weight: WEIGHT.STRUCTURAL_MARKER,
      reason: "Uses pnpm's `resolution: {integrity: ...}` inline form.",
    });
  }

  // Classic has no YAML-ish structure markers of its own, so it is identified
  // by its entry shape: a descriptor line followed by an indented `version "x"`.
  if (/^\s{2}version\s+"[^"]+"\s*$/m.test(text)) {
    signals.push({
      format: "yarn-classic",
      weight: WEIGHT.STRUCTURAL_MARKER,
      reason: 'Entries use Yarn Classic\'s indented `version "x.y.z"` form.',
    });
  }

  if (/^\s{2}resolution:\s*"[^"]+@(npm|workspace|patch|virtual):/m.test(text)) {
    signals.push({
      format: "yarn-modern",
      weight: WEIGHT.STRUCTURAL_MARKER,
      reason: "Entries carry Yarn Berry `resolution:` locators with protocols.",
    });
  }
}

function collectFilenameSignals(
  filename: string | undefined,
  signals: Signal[],
): void {
  if (filename === undefined) return;
  const base = filename.slice(filename.lastIndexOf("/") + 1);
  const formats = FILENAME_HINTS[base];
  if (!formats) return;

  for (const format of formats) {
    signals.push({
      format,
      weight: WEIGHT.FILENAME,
      reason: `The file is named \`${base}\`.`,
    });
  }
}

function rank(
  signals: readonly Signal[],
  filename: string | undefined,
): FullDetectionResult {
  const scored = scoreSignals(signals);

  // A format is only nameable if something genuinely distinctive pointed at it.
  // Syntax and filename are context, never conclusions: a `package.json` renamed
  // to `package-lock.json` is JSON and has the right name, and is still not a
  // lockfile.
  const nameable = [...scored.entries()].filter(
    ([, entry]) => entry.strongestSignal >= WEIGHT.DISTINCTIVE_FIELD,
  );

  const candidates: DetectionCandidate[] = nameable
    .map(([format, entry]) => {
      const candidate: DetectionCandidate = {
        format,
        confidence: Number(entry.score.toFixed(4)),
        reasons: entry.reasons,
      };
      if (entry.version !== undefined) {
        candidate.detectedVersion = entry.version;
      }
      return candidate;
    })
    // Sort by score, then by format name so equal scores order deterministically
    // rather than by Map insertion order.
    .sort(
      (a, b) => b.confidence - a.confidence || a.format.localeCompare(b.format),
    );

  const best = candidates[0];
  if (!best) {
    return {
      format: "unknown",
      confidence: 0,
      reasons: [
        filename === undefined
          ? "Nothing in the contents matches a known lockfile format."
          : `Nothing in the contents of \`${filename}\` matches a known lockfile format. The name suggests one, but a lockfile needs more than the right name.`,
      ],
      candidates,
      ambiguous: false,
    };
  }

  const runnerUp = candidates[1];
  const ambiguous =
    runnerUp !== undefined &&
    best.confidence - runnerUp.confidence < AMBIGUITY_MARGIN;

  const result: FullDetectionResult = {
    format: best.format,
    confidence: best.confidence,
    reasons: best.reasons,
    candidates,
    ambiguous,
  };
  if (best.detectedVersion !== undefined) {
    result.detectedVersion = best.detectedVersion;
  }
  return result;
}
