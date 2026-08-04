import type { DependencyGraph } from "../graph/dependency-graph.js";
import type { AnalysisEvidence } from "../model/evidence.js";

export interface CyclesResult {
  /** Strongly connected components with more than one node, plus self-loops. */
  components: string[][];
  /** A concrete cycle through each component, for display. */
  exampleCycles: string[][];
  evidence: AnalysisEvidence;
}

/**
 * Finds dependency cycles, using Tarjan's algorithm.
 *
 * Written iteratively rather than recursively on purpose: a lockfile can produce
 * chains thousands deep, and a recursive implementation blows the stack on real
 * monorepos. That is a crash, in a worker, with no useful message.
 *
 * Cycles are reported as structure, not as a problem. They are completely normal
 * in npm packages and mostly harmless; calling them "errors" would be the kind
 * of unearned judgement this tool avoids.
 */
export function findCycles(graph: DependencyGraph): CyclesResult {
  const index = new Map<string, number>();
  const lowLink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];
  let counter = 0;

  for (const start of graph.nodes) {
    if (index.has(start.id)) continue;

    // Explicit work stack: each frame remembers which successor to try next.
    const work: { id: string; edgeIndex: number }[] = [
      { id: start.id, edgeIndex: 0 },
    ];
    index.set(start.id, counter);
    lowLink.set(start.id, counter);
    counter++;
    stack.push(start.id);
    onStack.add(start.id);

    while (work.length > 0) {
      // biome-ignore lint/style/noNonNullAssertion: the loop guards on length
      const frame = work[work.length - 1]!;
      const successors = graph.dependencies(frame.id);

      if (frame.edgeIndex < successors.length) {
        // biome-ignore lint/style/noNonNullAssertion: index checked above
        const next = successors[frame.edgeIndex]!.to;
        frame.edgeIndex++;

        if (!index.has(next)) {
          index.set(next, counter);
          lowLink.set(next, counter);
          counter++;
          stack.push(next);
          onStack.add(next);
          work.push({ id: next, edgeIndex: 0 });
        } else if (onStack.has(next)) {
          lowLink.set(
            frame.id,
            Math.min(lowLink.get(frame.id) ?? 0, index.get(next) ?? 0),
          );
        }
        continue;
      }

      work.pop();

      const parent = work[work.length - 1];
      if (parent) {
        lowLink.set(
          parent.id,
          Math.min(lowLink.get(parent.id) ?? 0, lowLink.get(frame.id) ?? 0),
        );
      }

      if (lowLink.get(frame.id) === index.get(frame.id)) {
        const component: string[] = [];
        for (;;) {
          // biome-ignore lint/style/noNonNullAssertion: stack holds the component
          const member = stack.pop()!;
          onStack.delete(member);
          component.push(member);
          if (member === frame.id) break;
        }

        // A single node is only a cycle if it depends on itself.
        const isCycle =
          component.length > 1 ||
          graph.dependencies(frame.id).some((edge) => edge.to === frame.id);
        if (isCycle) components.push(component.sort());
      }
    }
  }

  components.sort((a, b) => (a[0] ?? "").localeCompare(b[0] ?? ""));

  return {
    components,
    exampleCycles: components.map((component) =>
      exampleCycle(graph, component),
    ),
    evidence: {
      claimId: "cycles",
      level: "derived",
      nodes: components.flat().sort(),
      edges: [],
      sourceLocations: components
        .flat()
        .map((id) => graph.node(id)?.sourceLocation)
        .filter((location) => location !== undefined),
      algorithm: "Tarjan's strongly connected components, iterative",
      limitations: [
        "Cycles between packages are normal in the npm ecosystem and usually harmless. This reports structure, not a defect.",
        "A cycle in the lockfile does not imply a cycle in the code: the relationship may be between a package and its own dev tooling.",
      ],
    },
  };
}

/** One concrete loop through a component, for display. */
function exampleCycle(
  graph: DependencyGraph,
  component: readonly string[],
): string[] {
  const members = new Set(component);
  const start = component[0];
  if (start === undefined) return [];

  const cameFrom = new Map<string, string>();
  const queue = [start];
  const seen = new Set<string>([start]);

  while (queue.length > 0) {
    // biome-ignore lint/style/noNonNullAssertion: the loop guards on length
    const current = queue.shift()!;
    for (const edge of graph.dependencies(current)) {
      if (!members.has(edge.to)) continue;

      if (edge.to === start) {
        // Walk `cameFrom` back from `current` to `start`, then close the loop
        // by repeating `start`. Seeding the chain with `start` and unshifting
        // onto it produces the path in reverse, which reads as a different
        // cycle entirely.
        const chain = [current];
        let step = current;
        while (step !== start) {
          step = cameFrom.get(step) ?? start;
          chain.unshift(step);
        }
        return [...chain, start];
      }

      if (seen.has(edge.to)) continue;
      seen.add(edge.to);
      cameFrom.set(edge.to, current);
      queue.push(edge.to);
    }
  }

  return [...component];
}

/**
 * A topological ordering, with nodes inside cycles placed after their component.
 *
 * Used as a stable ordering for the matrix and the lanes view. Returns `null`
 * only when the graph is empty; cycles are handled rather than refused, because
 * refusing to order a real lockfile would make the view useless.
 */
export function topologicalOrder(graph: DependencyGraph): string[] {
  const inDegree = new Map<string, number>();
  for (const node of graph.nodes) inDegree.set(node.id, 0);
  for (const edge of graph.edges) {
    if (!inDegree.has(edge.to)) continue;
    inDegree.set(edge.to, (inDegree.get(edge.to) ?? 0) + 1);
  }

  // Sorted seeds and sorted insertion keep the output deterministic, which
  // matters because this ordering drives on-screen positions.
  const ready = [...inDegree.entries()]
    .filter(([, degree]) => degree === 0)
    .map(([id]) => id)
    .sort();

  const order: string[] = [];
  while (ready.length > 0) {
    // biome-ignore lint/style/noNonNullAssertion: the loop guards on length
    const current = ready.shift()!;
    order.push(current);
    for (const edge of graph.dependencies(current)) {
      const remaining = (inDegree.get(edge.to) ?? 0) - 1;
      inDegree.set(edge.to, remaining);
      if (remaining === 0) {
        ready.push(edge.to);
        ready.sort();
      }
    }
  }

  // Anything still unplaced is inside a cycle. Append it in id order rather
  // than dropping it — an incomplete ordering would silently lose packages.
  const placed = new Set(order);
  const remaining = graph.nodes
    .map((node) => node.id)
    .filter((id) => !placed.has(id))
    .sort();

  return [...order, ...remaining];
}
