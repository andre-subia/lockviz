import type { NormalizedDependencyGraph } from "../model/graph.js";

/**
 * A consistency problem found in a parsed graph.
 *
 * `error` means the graph is structurally broken and traversals cannot be
 * trusted. `warning` means it is usable but something is odd enough to show the
 * user.
 */
export interface ValidationIssue {
  severity: "error" | "warning";
  code: string;
  message: string;
  nodeIds?: string[];
  edgeIds?: string[];
}

export interface ValidationReport {
  valid: boolean;
  issues: ValidationIssue[];
  /** Counts the report card shows before the user draws any conclusions. */
  stats: {
    nodes: number;
    edges: number;
    roots: number;
    workspaces: number;
    unreachable: number;
    duplicateNames: number;
    unrecognizedSections: number;
    warnings: number;
  };
}

/**
 * Checks that a parsed graph is internally consistent.
 *
 * Every adapter is expected to produce a graph that passes this. Running it
 * anyway is cheap insurance: a parser bug that silently drops a node would
 * otherwise surface as a confidently wrong answer three views later, which is
 * precisely the failure mode this tool exists to prevent.
 */
export function validateGraph(
  graph: NormalizedDependencyGraph,
): ValidationReport {
  const issues: ValidationIssue[] = [];
  const ids = new Set<string>();
  const duplicateIds: string[] = [];

  for (const node of graph.nodes) {
    if (ids.has(node.id)) duplicateIds.push(node.id);
    ids.add(node.id);
  }

  if (duplicateIds.length > 0) {
    issues.push({
      severity: "error",
      code: "duplicate-node-id",
      message: `${duplicateIds.length} node id${duplicateIds.length === 1 ? " is" : "s are"} used more than once. Instance ids must be unique, or lookups return the wrong package.`,
      nodeIds: [...new Set(duplicateIds)].sort(),
    });
  }

  const danglingEdges: string[] = [];
  for (const edge of graph.edges) {
    if (!ids.has(edge.from) || !ids.has(edge.to)) danglingEdges.push(edge.id);
  }

  if (danglingEdges.length > 0) {
    issues.push({
      severity: "error",
      code: "dangling-edge",
      message: `${danglingEdges.length} edge${danglingEdges.length === 1 ? "" : "s"} point${danglingEdges.length === 1 ? "s" : ""} at a package that is not in the graph. Those relationships were dropped.`,
      edgeIds: danglingEdges.sort(),
    });
  }

  const missingRoots = graph.roots.filter((id) => !ids.has(id));
  if (missingRoots.length > 0) {
    issues.push({
      severity: "error",
      code: "missing-root",
      message: `${missingRoots.length} declared root${missingRoots.length === 1 ? " is" : "s are"} not present in the graph.`,
      nodeIds: missingRoots.sort(),
    });
  }

  if (graph.roots.length === 0 && graph.nodes.length > 0) {
    issues.push({
      severity: "warning",
      code: "no-roots",
      message:
        "No entry point could be identified, so questions like “why is this installed” have nowhere to start. This is expected for formats that do not record the project's own dependencies.",
    });
  }

  const reachable = reachableFromRoots(graph);
  const unreachable = graph.nodes.filter((node) => !reachable.has(node.id));
  if (unreachable.length > 0) {
    issues.push({
      severity: "warning",
      code: "unreachable-package",
      message: `${unreachable.length} package${unreachable.length === 1 ? " is" : "s are"} present but not reachable from any root. They may be orphans left by a partial install, or the format may simply not record the path to them.`,
      nodeIds: unreachable.map((node) => node.id).sort(),
    });
  }

  for (const node of graph.nodes) {
    if (node.version === null && !node.isRoot) {
      issues.push({
        severity: "warning",
        code: "missing-version",
        message: `\`${node.name}\` has no recorded version, so it cannot be compared across lockfiles.`,
        nodeIds: [node.id],
      });
    }
  }

  if (graph.unrecognized.length > 0) {
    issues.push({
      severity: "warning",
      code: "unrecognized-section",
      message: `${graph.unrecognized.length} section${graph.unrecognized.length === 1 ? "" : "s"} of the file ${graph.unrecognized.length === 1 ? "was" : "were"} not understood by this parser and contributed nothing to the graph.`,
    });
  }

  const namesWithMultipleVersions = countDuplicateNames(graph);

  return {
    valid: issues.every((issue) => issue.severity !== "error"),
    issues,
    stats: {
      nodes: graph.nodes.length,
      edges: graph.edges.length,
      roots: graph.roots.length,
      workspaces: graph.workspaces.length,
      unreachable: unreachable.length,
      duplicateNames: namesWithMultipleVersions,
      unrecognizedSections: graph.unrecognized.length,
      warnings: graph.warnings.length,
    },
  };
}

function reachableFromRoots(graph: NormalizedDependencyGraph): Set<string> {
  const outgoing = new Map<string, string[]>();
  for (const edge of graph.edges) {
    const existing = outgoing.get(edge.from);
    if (existing) existing.push(edge.to);
    else outgoing.set(edge.from, [edge.to]);
  }

  const seen = new Set<string>(graph.roots);
  const queue = [...graph.roots];
  while (queue.length > 0) {
    // biome-ignore lint/style/noNonNullAssertion: queue is non-empty here
    const id = queue.pop()!;
    for (const next of outgoing.get(id) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return seen;
}

/** How many package names appear at more than one version. */
function countDuplicateNames(graph: NormalizedDependencyGraph): number {
  const versionsByName = new Map<string, Set<string>>();
  for (const node of graph.nodes) {
    if (node.isRoot || node.version === null) continue;
    const versions = versionsByName.get(node.name);
    if (versions) versions.add(node.version);
    else versionsByName.set(node.name, new Set([node.version]));
  }
  let count = 0;
  for (const versions of versionsByName.values()) {
    if (versions.size > 1) count++;
  }
  return count;
}
