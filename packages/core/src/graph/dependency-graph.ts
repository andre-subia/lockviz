import type { DependencyEdge } from "../model/dependency-edge.js";
import type { NormalizedDependencyGraph } from "../model/graph.js";
import type { PackageInstance } from "../model/package-instance.js";

/**
 * An indexed view over a parsed graph.
 *
 * Built once and queried many times. A monorepo lockfile can hold tens of
 * thousands of nodes, and every view in the app asks "what depends on this?" —
 * scanning the edge array per question would make the UI unusable, so the
 * reverse index is built up front.
 *
 * The underlying `NormalizedDependencyGraph` is never mutated. Analysis produces
 * new values; it does not annotate the parse.
 */
export class DependencyGraph {
  readonly source: NormalizedDependencyGraph;

  private readonly nodesById = new Map<string, PackageInstance>();
  private readonly edgesById = new Map<string, DependencyEdge>();
  private readonly outgoing = new Map<string, DependencyEdge[]>();
  private readonly incoming = new Map<string, DependencyEdge[]>();
  private readonly byName = new Map<string, PackageInstance[]>();

  constructor(source: NormalizedDependencyGraph) {
    this.source = source;

    for (const node of source.nodes) {
      this.nodesById.set(node.id, node);
      const sameName = this.byName.get(node.name);
      if (sameName) sameName.push(node);
      else this.byName.set(node.name, [node]);
    }

    for (const edge of source.edges) {
      // An edge to a node that does not exist would corrupt every traversal.
      // The validator reports these; the index simply refuses to hold them.
      if (!this.nodesById.has(edge.from) || !this.nodesById.has(edge.to)) {
        continue;
      }
      this.edgesById.set(edge.id, edge);
      push(this.outgoing, edge.from, edge);
      push(this.incoming, edge.to, edge);
    }
  }

  get nodeCount(): number {
    return this.nodesById.size;
  }

  get edgeCount(): number {
    return this.edgesById.size;
  }

  get nodes(): readonly PackageInstance[] {
    return this.source.nodes;
  }

  get edges(): readonly DependencyEdge[] {
    return this.source.edges;
  }

  /** Ids of the project's entry points. */
  get roots(): readonly string[] {
    return this.source.roots;
  }

  node(id: string): PackageInstance | undefined {
    return this.nodesById.get(id);
  }

  edge(id: string): DependencyEdge | undefined {
    return this.edgesById.get(id);
  }

  has(id: string): boolean {
    return this.nodesById.has(id);
  }

  /** Every instance carrying a given package name, in id order. */
  instancesOf(name: string): readonly PackageInstance[] {
    return this.byName.get(name) ?? [];
  }

  /** Every distinct package name in the graph, sorted. */
  packageNames(): string[] {
    return [...this.byName.keys()].sort();
  }

  /** Edges leaving a node: what it depends on. */
  dependencies(id: string): readonly DependencyEdge[] {
    return this.outgoing.get(id) ?? [];
  }

  /** Edges arriving at a node: what depends on it. */
  dependents(id: string): readonly DependencyEdge[] {
    return this.incoming.get(id) ?? [];
  }

  /** How many packages depend on this one. The reverse of `fanOut`. */
  fanIn(id: string): number {
    return this.dependents(id).length;
  }

  /** How many packages this one depends on. */
  fanOut(id: string): number {
    return this.dependencies(id).length;
  }

  /**
   * Walks outward from a set of nodes, visiting each once.
   *
   * `direction` picks dependencies or dependents, which is the only difference
   * between "what does this pull in" and "what breaks if this changes".
   */
  *walk(
    from: readonly string[],
    direction: "dependencies" | "dependents",
    options?: { maxDepth?: number },
  ): Generator<{ id: string; depth: number }> {
    const maxDepth = options?.maxDepth ?? Number.POSITIVE_INFINITY;
    const seen = new Set<string>(from);
    let frontier = from.filter((id) => this.nodesById.has(id));
    let depth = 0;

    while (frontier.length > 0 && depth <= maxDepth) {
      for (const id of frontier) {
        yield { id, depth };
      }
      if (depth === maxDepth) break;

      const next: string[] = [];
      for (const id of frontier) {
        const edges =
          direction === "dependencies"
            ? this.dependencies(id)
            : this.dependents(id);
        for (const edge of edges) {
          const neighbour = direction === "dependencies" ? edge.to : edge.from;
          // A cycle would otherwise loop forever; `seen` is what makes every
          // traversal in this file safe on real lockfiles, which do have them.
          if (seen.has(neighbour)) continue;
          seen.add(neighbour);
          next.push(neighbour);
        }
      }
      frontier = next;
      depth++;
    }
  }

  /**
   * Shortest distance from any root to each node.
   *
   * "Depth" only means anything relative to a stated origin, which is why this
   * takes the roots explicitly rather than assuming a single tree. Nodes not
   * reachable from a root are absent from the result rather than given a
   * fabricated depth.
   */
  depthFromRoots(): Map<string, number> {
    const depths = new Map<string, number>();
    for (const { id, depth } of this.walk(this.source.roots, "dependencies")) {
      if (!depths.has(id)) depths.set(id, depth);
    }
    return depths;
  }
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const existing = map.get(key);
  if (existing) existing.push(value);
  else map.set(key, [value]);
}
