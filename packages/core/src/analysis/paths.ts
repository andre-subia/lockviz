import type { DependencyGraph } from "../graph/dependency-graph.js";
import type { AnalysisEvidence, EvidenceLevel } from "../model/evidence.js";
import { weakestEvidence } from "../model/evidence.js";

/** One route from a root to a target, as alternating node and edge ids. */
export interface DependencyPath {
  /** Node ids, root first, target last. */
  nodes: string[];
  /** Edge ids, one fewer than `nodes`. */
  edges: string[];
  /** The number of hops. A direct dependency has length 1. */
  length: number;
  /** The weakest evidence on any edge — a path is only as certain as its least
   * certain link. */
  evidence: EvidenceLevel;
}

export interface WhyInstalledResult {
  targetId: string;
  /** Sorted shortest-first, then lexicographically, so output is stable. */
  paths: DependencyPath[];
  /** True when the search hit a limit and more paths exist. */
  truncated: boolean;
  evidence: AnalysisEvidence;
}

export interface PathSearchLimits {
  /** Stop after this many complete paths. */
  maxPaths: number;
  /** Do not follow a path longer than this. */
  maxDepth: number;
}

const DEFAULT_LIMITS: PathSearchLimits = { maxPaths: 50, maxDepth: 24 };

/**
 * Every route from a project root to a package: the "why is this installed?"
 * answer.
 *
 * Enumerating *all* paths is exponential in a dense graph, so the search is
 * bounded and says so. A truncated answer that admits it is truncated is useful;
 * a hung tab is not, and an answer that silently shows three of four hundred
 * routes is worse than either.
 *
 * Paths are searched backwards from the target. Dependency graphs fan out
 * enormously going forward and converge going backward, so this explores far
 * fewer dead ends than starting from the roots.
 */
export function whyInstalled(
  graph: DependencyGraph,
  targetId: string,
  limits: Partial<PathSearchLimits> = {},
): WhyInstalledResult {
  const { maxPaths, maxDepth } = { ...DEFAULT_LIMITS, ...limits };
  const roots = new Set(graph.roots);
  const paths: DependencyPath[] = [];
  let truncated = false;

  if (!graph.has(targetId)) {
    return {
      targetId,
      paths: [],
      truncated: false,
      evidence: {
        claimId: `why-installed:${targetId}`,
        level: "unknown",
        nodes: [],
        edges: [],
        sourceLocations: [],
        algorithm: "reverse depth-first search",
        limitations: ["No package with that id is present in this lockfile."],
      },
    };
  }

  // Depth-first from the target, following dependents. `onPath` is what keeps a
  // cycle from producing an infinite family of paths.
  const nodeStack: string[] = [targetId];
  const edgeStack: string[] = [];
  const onPath = new Set<string>([targetId]);

  const visit = (id: string): void => {
    if (paths.length >= maxPaths) {
      truncated = true;
      return;
    }

    if (roots.has(id)) {
      paths.push(buildPath(graph, nodeStack, edgeStack));
      return;
    }

    if (nodeStack.length > maxDepth) {
      truncated = true;
      return;
    }

    for (const edge of graph.dependents(id)) {
      if (onPath.has(edge.from)) continue;

      onPath.add(edge.from);
      nodeStack.push(edge.from);
      edgeStack.push(edge.id);

      visit(edge.from);

      edgeStack.pop();
      nodeStack.pop();
      onPath.delete(edge.from);

      if (paths.length >= maxPaths) {
        truncated = true;
        return;
      }
    }
  };

  visit(targetId);

  paths.sort(
    (a, b) =>
      a.length - b.length || a.nodes.join().localeCompare(b.nodes.join()),
  );

  return {
    targetId,
    paths,
    truncated,
    evidence: buildEvidence(graph, targetId, paths, truncated, maxPaths),
  };
}

/** The shortest route from a root, or `null` when nothing reaches the target. */
export function shortestPathFromRoot(
  graph: DependencyGraph,
  targetId: string,
): DependencyPath | null {
  if (!graph.has(targetId)) return null;

  // Breadth-first backwards, so the first root reached is the nearest one.
  const cameFrom = new Map<string, { from: string; edgeId: string }>();
  const seen = new Set<string>([targetId]);
  const queue = [targetId];
  const roots = new Set(graph.roots);

  if (roots.has(targetId)) {
    return { nodes: [targetId], edges: [], length: 0, evidence: "explicit" };
  }

  while (queue.length > 0) {
    // biome-ignore lint/style/noNonNullAssertion: the loop guards on length
    const current = queue.shift()!;

    for (const edge of graph.dependents(current)) {
      if (seen.has(edge.from)) continue;
      seen.add(edge.from);
      cameFrom.set(edge.from, { from: current, edgeId: edge.id });

      if (roots.has(edge.from)) {
        return reconstruct(graph, edge.from, targetId, cameFrom);
      }
      queue.push(edge.from);
    }
  }

  return null;
}

function reconstruct(
  graph: DependencyGraph,
  rootId: string,
  targetId: string,
  cameFrom: Map<string, { from: string; edgeId: string }>,
): DependencyPath {
  const nodes = [rootId];
  const edges: string[] = [];

  let current = rootId;
  while (current !== targetId) {
    const step = cameFrom.get(current);
    if (!step) break;
    edges.push(step.edgeId);
    nodes.push(step.from);
    current = step.from;
  }

  return {
    nodes,
    edges,
    length: edges.length,
    evidence: pathEvidence(graph, edges),
  };
}

/** The stacks are built target-first; a reader wants root-first. */
function buildPath(
  graph: DependencyGraph,
  nodeStack: readonly string[],
  edgeStack: readonly string[],
): DependencyPath {
  const nodes = [...nodeStack].reverse();
  const edges = [...edgeStack].reverse();
  return {
    nodes,
    edges,
    length: edges.length,
    evidence: pathEvidence(graph, edges),
  };
}

function pathEvidence(
  graph: DependencyGraph,
  edgeIds: readonly string[],
): EvidenceLevel {
  const levels = edgeIds.map((id) => graph.edge(id)?.evidence ?? "unknown");
  return levels.length === 0 ? "explicit" : weakestEvidence(...levels);
}

function buildEvidence(
  graph: DependencyGraph,
  targetId: string,
  paths: readonly DependencyPath[],
  truncated: boolean,
  maxPaths: number,
): AnalysisEvidence {
  const nodes = new Set<string>();
  const edges = new Set<string>();
  for (const path of paths) {
    for (const id of path.nodes) nodes.add(id);
    for (const id of path.edges) edges.add(id);
  }

  const limitations: string[] = [
    "A lockfile records what was installed, not what runs. This package may never be imported at runtime.",
  ];

  if (truncated) {
    limitations.push(
      `The search stopped at ${maxPaths} routes; more exist. The shortest routes are shown first, so the ones here are the most direct.`,
    );
  }
  if (paths.length === 0) {
    limitations.push(
      graph.roots.length === 0
        ? "This lockfile format does not record the project's own dependencies, so there is no root to trace a route from."
        : "No route from a declared root reaches this package. It may be an orphan left by a partial install.",
    );
  }

  const levels = paths.map((path) => path.evidence);
  const derivedCount = levels.filter((level) => level !== "explicit").length;
  if (derivedCount > 0) {
    limitations.push(
      `${derivedCount} of ${paths.length} routes rely on at least one relationship this parser reconstructed rather than read directly.`,
    );
  }

  const sourceLocations = [...nodes]
    .map((id) => graph.node(id)?.sourceLocation)
    .filter((location) => location !== undefined);

  return {
    claimId: `why-installed:${targetId}`,
    level: levels.length === 0 ? "unknown" : weakestEvidence(...levels),
    nodes: [...nodes].sort(),
    edges: [...edges].sort(),
    sourceLocations,
    algorithm:
      "bounded reverse depth-first search from the target to the roots",
    rules: ["rule:graph-reachability"],
    limitations,
  };
}
