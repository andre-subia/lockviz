import type { DependencyGraph } from "../graph/dependency-graph.js";
import type { AnalysisEvidence } from "../model/evidence.js";

export interface ImpactResult {
  targetId: string;
  /** Packages that depend on the target directly. */
  directDependents: string[];
  /** Everything that reaches the target, at any distance. Excludes the target. */
  transitiveDependents: string[];
  /** Roots that can reach the target — the entry points an upgrade touches. */
  affectedRoots: string[];
  /** Workspace names among the affected roots. */
  affectedWorkspaces: string[];
  /** How far the furthest dependent is from the target. */
  maxDistance: number;
  evidence: AnalysisEvidence;
}

/**
 * What would be affected if this package changed.
 *
 * The inverse of `whyInstalled`, and the question that actually decides whether
 * an upgrade is safe. Answered by walking dependents rather than dependencies,
 * which is why the graph maintains a reverse index.
 *
 * Deliberately reports *reachability*, not risk. Two hundred dependents is a
 * fact; whether that makes an upgrade dangerous depends on what the code does,
 * which a lockfile cannot say. See the limitations attached to the evidence.
 */
export function impactOf(
  graph: DependencyGraph,
  targetId: string,
): ImpactResult {
  if (!graph.has(targetId)) {
    return {
      targetId,
      directDependents: [],
      transitiveDependents: [],
      affectedRoots: [],
      affectedWorkspaces: [],
      maxDistance: 0,
      evidence: {
        claimId: `impact:${targetId}`,
        level: "unknown",
        nodes: [],
        edges: [],
        sourceLocations: [],
        limitations: ["No package with that id is present in this lockfile."],
      },
    };
  }

  const directDependents = [
    ...new Set(graph.dependents(targetId).map((edge) => edge.from)),
  ].sort();

  const transitive = new Set<string>();
  const edges = new Set<string>();
  let maxDistance = 0;

  for (const { id, depth } of graph.walk([targetId], "dependents")) {
    if (id === targetId) continue;
    transitive.add(id);
    maxDistance = Math.max(maxDistance, depth);
  }

  // Collect the edges that carried the walk, so the evidence can cite them.
  for (const id of [targetId, ...transitive]) {
    for (const edge of graph.dependents(id)) {
      if (transitive.has(edge.from)) edges.add(edge.id);
    }
  }

  const rootSet = new Set(graph.roots);
  const affectedRoots = [...transitive].filter((id) => rootSet.has(id)).sort();

  const affectedWorkspaces = [
    ...new Set(
      affectedRoots
        .map((id) => graph.node(id)?.workspace)
        .filter((name): name is string => name !== undefined),
    ),
  ].sort();

  return {
    targetId,
    directDependents,
    transitiveDependents: [...transitive].sort(),
    affectedRoots,
    affectedWorkspaces,
    maxDistance,
    evidence: {
      claimId: `impact:${targetId}`,
      level: "derived",
      nodes: [targetId, ...transitive].sort(),
      edges: [...edges].sort(),
      sourceLocations: [targetId, ...transitive]
        .map((id) => graph.node(id)?.sourceLocation)
        .filter((location) => location !== undefined),
      algorithm: "breadth-first traversal of reversed edges",
      rules: ["rule:graph-reachability"],
      limitations: [
        "This is structural reachability, not risk. Whether a change here actually breaks a dependent depends on which APIs it uses, which a lockfile does not record.",
        "Optional dependencies are included even though they may not be installed on every platform.",
      ],
    },
  };
}

export interface RemovalImpact {
  targetId: string;
  /** Packages that would become unreachable from any root. */
  orphaned: string[];
  /** Roots that depend on the target directly and would break. */
  brokenRoots: string[];
  evidence: AnalysisEvidence;
}

/**
 * What would be left stranded if this package were removed.
 *
 * Different from `impactOf`: a package with many dependents may orphan nothing
 * if everything it pulls in is also reachable another way. This is the question
 * behind "can I drop this dependency and shrink the tree?".
 */
export function removalImpact(
  graph: DependencyGraph,
  targetId: string,
): RemovalImpact {
  const reachableNow = new Set(
    [...graph.walk(graph.roots, "dependencies")].map((item) => item.id),
  );

  // Recompute reachability with the target excluded.
  const reachableAfter = new Set<string>();
  const queue = graph.roots.filter((id) => id !== targetId);
  for (const id of queue) reachableAfter.add(id);

  while (queue.length > 0) {
    // biome-ignore lint/style/noNonNullAssertion: the loop guards on length
    const current = queue.pop()!;
    for (const edge of graph.dependencies(current)) {
      if (edge.to === targetId || reachableAfter.has(edge.to)) continue;
      reachableAfter.add(edge.to);
      queue.push(edge.to);
    }
  }

  const orphaned = [...reachableNow]
    .filter((id) => id !== targetId && !reachableAfter.has(id))
    .sort();

  const rootSet = new Set(graph.roots);
  const brokenRoots = graph
    .dependents(targetId)
    .map((edge) => edge.from)
    .filter((id) => rootSet.has(id))
    .sort();

  return {
    targetId,
    orphaned,
    brokenRoots: [...new Set(brokenRoots)],
    evidence: {
      claimId: `removal-impact:${targetId}`,
      level: "derived",
      nodes: [targetId, ...orphaned].sort(),
      edges: [],
      sourceLocations: [],
      algorithm: "reachability recomputed with the target excluded",
      rules: ["rule:graph-reachability"],
      limitations: [
        "Removing a package is only safe if nothing imports it. Reachability in the lockfile does not prove anything about imports in the source.",
      ],
    },
  };
}
