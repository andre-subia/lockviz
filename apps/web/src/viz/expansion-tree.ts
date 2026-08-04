import type { DependencyGraph, PackageInstance } from "@lockviz/core";

/**
 * A node in the tree the graph view actually draws.
 *
 * A dependency graph is a DAG, not a tree, and a DAG with nine thousand nodes
 * drawn all at once answers nothing. So the view draws a **tree of what is
 * currently expanded**: roots plus whatever the reader has opened, with
 * everything else folded into a single group node carrying a count.
 *
 * This is the mechanism behind "click to collapse". It is not a rendering
 * optimization — it is the interaction that makes the graph readable.
 */
export interface TreeNodeData {
  /** Unique within the tree. Package nodes reuse the instance id prefixed by
   * their path, because one package can appear under several parents. */
  key: string;
  kind: "package" | "group";
  /** Present on package nodes. */
  instance?: PackageInstance;
  /** Present on group nodes: how many packages are folded inside. */
  collapsedCount?: number;
  /** The package whose children this group stands in for. */
  parentId?: string;
  children?: TreeNodeData[];
  /** True when this package has dependencies that are currently hidden. */
  hasHiddenChildren?: boolean;
  /** True when this package is expanded and can be collapsed again. */
  expanded?: boolean;
  /** Set when the same package already appears higher on this branch. A DAG
   * reached through two routes would otherwise be drawn twice, or loop. */
  repeatOf?: string;
}

export interface BuildOptions {
  /** Instance ids the reader has opened. */
  expanded: ReadonlySet<string>;
  /** Never draw more than this many nodes, however much is expanded. */
  maxNodes: number;
  /** Never descend further than this, as a guard against a pathological DAG. */
  maxDepth: number;
}

export const DEFAULT_BUILD: Omit<BuildOptions, "expanded"> = {
  maxNodes: 600,
  maxDepth: 12,
};

export interface BuildResult {
  root: TreeNodeData;
  /**
   * How many *packages* ended up on screen.
   *
   * Distinct from `drawnCount` because a folded branch draws a bubble that is
   * not a package. Reporting the drawn total against the graph's package count
   * would compare two different things — "52 of 226" when 31 packages are
   * visible and the other 21 marks are the folds hiding the rest.
   */
  visibleCount: number;
  /** Every mark drawn, packages and fold bubbles alike. This is what the cap counts. */
  drawnCount: number;
  /** True when a cap stopped the walk before everything expanded was drawn. */
  truncated: boolean;
}

/**
 * Builds the visible tree from the graph and the current expansion state.
 *
 * The root is synthetic when a project has several entry points, so a monorepo
 * still draws as one tree rather than as several disconnected ones.
 */
export function buildExpansionTree(
  graph: DependencyGraph,
  options: Partial<BuildOptions> & { expanded: ReadonlySet<string> },
): BuildResult {
  const { expanded, maxNodes, maxDepth } = { ...DEFAULT_BUILD, ...options };

  let visibleCount = 0;
  let drawnCount = 0;
  let truncated = false;

  const subtreeSize = makeSubtreeSizer(graph);

  const build = (
    instance: PackageInstance,
    ancestors: ReadonlySet<string>,
    keyPrefix: string,
    depth: number,
  ): TreeNodeData => {
    const key = `${keyPrefix}/${instance.id}`;
    visibleCount++;
    drawnCount++;

    const node: TreeNodeData = { key, kind: "package", instance };

    // The same package reached again on one branch is a cycle. Draw it once,
    // marked, rather than looping or silently dropping the relationship.
    if (ancestors.has(instance.id)) {
      node.repeatOf = instance.id;
      return node;
    }

    const dependencies = dedupeTargets(graph, instance.id);
    if (dependencies.length === 0) return node;

    if (!expanded.has(instance.id) || depth >= maxDepth) {
      node.hasHiddenChildren = true;
      node.children = [
        {
          key: `${key}#group`,
          kind: "group",
          parentId: instance.id,
          collapsedCount: subtreeSize(instance.id),
        },
      ];
      drawnCount++;
      return node;
    }

    if (drawnCount + dependencies.length > maxNodes) {
      truncated = true;
      node.hasHiddenChildren = true;
      node.children = [
        {
          key: `${key}#group`,
          kind: "group",
          parentId: instance.id,
          collapsedCount: subtreeSize(instance.id),
        },
      ];
      drawnCount++;
      return node;
    }

    const nextAncestors = new Set(ancestors).add(instance.id);
    node.expanded = true;
    node.children = dependencies.map((child) =>
      build(child, nextAncestors, key, depth + 1),
    );
    return node;
  };

  const roots = graph.roots
    .map((id) => graph.node(id))
    .filter((node): node is PackageInstance => node !== undefined);

  // A single root is the tree; several roots get a synthetic parent so the
  // whole monorepo is one picture.
  if (roots.length === 1 && roots[0]) {
    return {
      root: build(roots[0], new Set(), "", 0),
      visibleCount,
      drawnCount,
      truncated,
    };
  }

  const root: TreeNodeData = {
    key: "#project",
    kind: "group",
    collapsedCount: graph.nodeCount,
    children: roots.map((instance) => build(instance, new Set(), "", 0)),
  };

  // No declared roots at all — Yarn Classic without a manifest. Show the
  // packages nothing depends on rather than an empty canvas.
  if (roots.length === 0) {
    const orphans = graph.nodes
      .filter((node) => graph.fanIn(node.id) === 0)
      .slice(0, 40);
    root.children = orphans.map((instance) =>
      build(instance, new Set(), "", 0),
    );
  }

  return { root, visibleCount, drawnCount, truncated };
}

/**
 * Distinct dependency targets of a package, in a stable order.
 *
 * Deduped because one package can be both a dependency and a peer of another,
 * which would otherwise draw the same child twice.
 */
function dedupeTargets(graph: DependencyGraph, id: string): PackageInstance[] {
  const seen = new Set<string>();
  const targets: PackageInstance[] = [];

  for (const edge of graph.dependencies(id)) {
    if (seen.has(edge.to)) continue;
    seen.add(edge.to);
    const node = graph.node(edge.to);
    if (node) targets.push(node);
  }

  return targets.sort(
    (a, b) =>
      a.name.localeCompare(b.name) ||
      (a.version ?? "").localeCompare(b.version ?? ""),
  );
}

/**
 * How many distinct packages sit below a node.
 *
 * Memoized: without it, a group label on a wide monorepo re-walks the same
 * subtrees thousands of times per render.
 */
function makeSubtreeSizer(graph: DependencyGraph): (id: string) => number {
  const cache = new Map<string, number>();

  return (id: string): number => {
    const cached = cache.get(id);
    if (cached !== undefined) return cached;

    let count = 0;
    for (const item of graph.walk([id], "dependencies")) {
      if (item.id !== id) count++;
    }
    cache.set(id, count);
    return count;
  };
}
