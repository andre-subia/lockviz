import type { NormalizedDependencyGraph } from "../model/graph.js";

/** Bumped whenever the exported shape changes in a way a reader must notice. */
export const CANONICAL_EXPORT_VERSION = "1";

export interface CanonicalExport {
  /** Identifies this as a lockviz export and pins the shape. */
  $schema: "https://andre-subia.github.io/lockviz/schema/canonical-v1.json";
  exportVersion: string;
  graph: NormalizedDependencyGraph;
}

/**
 * The canonical model as JSON, byte-stable for a given input.
 *
 * Everything that makes the export auditable travels with it: instance ids,
 * per-field evidence, source locations, the SHA-256 of the original file and the
 * version of the parser that read it. A report pasted into a pull request can
 * therefore be checked against the lockfile it claims to describe.
 *
 * Object keys are emitted in a fixed order so that two exports of one lockfile
 * are identical byte for byte. Without that, `diff` on two exports would show
 * noise and the reproducibility claim would be untestable.
 */
export function toCanonicalJson(
  graph: NormalizedDependencyGraph,
  options?: { pretty?: boolean },
): string {
  const payload: CanonicalExport = {
    $schema: "https://andre-subia.github.io/lockviz/schema/canonical-v1.json",
    exportVersion: CANONICAL_EXPORT_VERSION,
    graph,
  };

  return JSON.stringify(
    payload,
    orderedReplacer,
    options?.pretty === false ? undefined : 2,
  );
}

/**
 * Sorts object keys on the way out.
 *
 * `JSON.stringify` emits keys in insertion order, which depends on the order a
 * parser happened to build its objects. Sorting makes the output depend only on
 * the content.
 */
function orderedReplacer(_key: string, value: unknown): unknown {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return value;
  }

  const source = value as Record<string, unknown>;
  const ordered: Record<string, unknown> = {};
  for (const key of Object.keys(source).sort()) {
    ordered[key] = source[key];
  }
  return ordered;
}

/**
 * Reads an export back into a graph.
 *
 * Refuses an export from a future version rather than reading it optimistically:
 * a field this build does not understand would be silently dropped, and the
 * result would look complete.
 */
export function fromCanonicalJson(json: string): NormalizedDependencyGraph {
  const parsed = JSON.parse(json) as Partial<CanonicalExport>;

  if (parsed.exportVersion === undefined || parsed.graph === undefined) {
    throw new Error("This file is not a lockviz canonical export.");
  }
  if (parsed.exportVersion !== CANONICAL_EXPORT_VERSION) {
    throw new Error(
      `This export was written by a different version of lockviz (export version ${parsed.exportVersion}, this build reads ${CANONICAL_EXPORT_VERSION}).`,
    );
  }

  return parsed.graph;
}
