import { beforeAll, describe, expect, it } from "vitest";
import { parseLockfile } from "../adapters/index.js";
import { DependencyGraph } from "../graph/dependency-graph.js";
import type { PackageInstance } from "../model/package-instance.js";
import {
  type FixtureName,
  fixtureBytes,
  fixtureFilename,
} from "../testing/fixtures.js";
import { findCycles, topologicalOrder } from "./cycles.js";
import { findDuplicates, measureFragmentation } from "./duplicates.js";
import { collectFindings } from "./findings.js";
import { impactOf, removalImpact } from "./impact.js";
import { shortestPathFromRoot, whyInstalled } from "./paths.js";

async function loadGraph(fixture: FixtureName): Promise<DependencyGraph> {
  const { graph } = await parseLockfile(fixtureBytes(fixture), {
    filename: fixtureFilename(fixture),
  });
  return new DependencyGraph(graph);
}

function find(
  graph: DependencyGraph,
  name: string,
  version?: string,
): PackageInstance {
  const node = graph
    .instancesOf(name)
    .find((item) => version === undefined || item.version === version);
  if (!node) throw new Error(`The fixture has no ${name}@${version ?? "*"}`);
  return node;
}

const names = (graph: DependencyGraph, ids: readonly string[]) =>
  ids.map((id) => graph.node(id)?.name).sort();

describe("whyInstalled", () => {
  let graph: DependencyGraph;

  beforeAll(async () => {
    graph = await loadGraph("npmV3");
  });

  it("traces the chain the brief asks about", () => {
    // demo-app → legacy-dashboard → old-utils → lodash@3.10.1
    const result = whyInstalled(graph, find(graph, "lodash", "3.10.1").id);
    expect(result.paths).toHaveLength(1);
    expect(result.paths[0]?.nodes.map((id) => graph.node(id)?.name)).toEqual([
      "demo-app",
      "legacy-dashboard",
      "old-utils",
      "lodash",
    ]);
    expect(result.paths[0]?.length).toBe(3);
  });

  it("finds a direct dependency as a one-hop path", () => {
    const result = whyInstalled(graph, find(graph, "vite").id);
    expect(result.paths[0]?.length).toBe(1);
  });

  it("finds every route when a package is reachable more than one way", () => {
    // esbuild and rollup both come only via vite, but typescript is both a dev
    // dependency of the root and an optional peer of vite.
    const result = whyInstalled(graph, find(graph, "typescript").id);
    expect(result.paths.length).toBeGreaterThanOrEqual(2);
  });

  it("orders paths shortest first", () => {
    const result = whyInstalled(graph, find(graph, "typescript").id);
    const lengths = result.paths.map((path) => path.length);
    expect(lengths).toEqual([...lengths].sort((a, b) => a - b));
  });

  it("carries the weakest evidence on the path, not the strongest", () => {
    // npm reconstructs every edge, so no npm path can claim to be explicit.
    const result = whyInstalled(graph, find(graph, "lodash", "3.10.1").id);
    expect(result.paths[0]?.evidence).toBe("derived");
  });

  it("always states that installation does not imply use", () => {
    const result = whyInstalled(graph, find(graph, "vite").id);
    expect(result.evidence.limitations.join(" ")).toMatch(/not what runs/i);
  });

  it("cites the nodes and edges it used", () => {
    const result = whyInstalled(graph, find(graph, "lodash", "3.10.1").id);
    expect(result.evidence.nodes.length).toBe(4);
    expect(result.evidence.edges.length).toBe(3);
    expect(result.evidence.sourceLocations.length).toBeGreaterThan(0);
  });

  it("returns unknown rather than throwing for a missing package", () => {
    const result = whyInstalled(graph, "not-a-real-id");
    expect(result.paths).toEqual([]);
    expect(result.evidence.level).toBe("unknown");
  });

  it("says so when it stops early instead of pretending to be complete", () => {
    const result = whyInstalled(graph, find(graph, "typescript").id, {
      maxPaths: 1,
    });
    expect(result.truncated).toBe(true);
    expect(result.evidence.limitations.join(" ")).toMatch(
      /stopped at 1 routes/,
    );
  });

  it("terminates on a cyclic graph", async () => {
    const cyclic = await loadGraph("cycle");
    const result = whyInstalled(cyclic, find(cyclic, "ansi-b").id);
    expect(result.paths.length).toBeGreaterThan(0);
    for (const path of result.paths) {
      expect(new Set(path.nodes).size).toBe(path.nodes.length);
    }
  });

  it("explains why there is no answer when the format has no roots", async () => {
    const berry = await loadGraph("yarnBerry");
    const rootless = new DependencyGraph({ ...berry.source, roots: [] });
    const result = whyInstalled(
      rootless,
      find(rootless, "lodash", "4.17.21").id,
    );
    expect(result.paths).toEqual([]);
    expect(result.evidence.limitations.join(" ")).toMatch(
      /does not record the project's own dependencies/,
    );
  });
});

describe("shortestPathFromRoot", () => {
  it("finds the nearest route", async () => {
    const graph = await loadGraph("npmV3");
    const path = shortestPathFromRoot(graph, find(graph, "typescript").id);
    expect(path?.length).toBe(1);
  });

  it("returns an empty path for a root itself", async () => {
    const graph = await loadGraph("npmV3");
    const rootId = graph.roots[0];
    if (rootId === undefined) throw new Error("fixture has no root");
    expect(shortestPathFromRoot(graph, rootId)?.length).toBe(0);
  });

  it("returns null when nothing reaches the target", async () => {
    const graph = await loadGraph("npmV3");
    expect(shortestPathFromRoot(graph, "missing")).toBeNull();
  });
});

describe("impactOf", () => {
  let graph: DependencyGraph;

  beforeAll(async () => {
    graph = await loadGraph("npmV3");
  });

  it("reports direct dependents", () => {
    const result = impactOf(graph, find(graph, "rollup").id);
    expect(names(graph, result.directDependents)).toEqual(["vite"]);
  });

  it("reports transitive dependents", () => {
    const result = impactOf(graph, find(graph, "esbuild").id);
    expect(names(graph, result.transitiveDependents)).toEqual([
      "demo-app",
      "vite",
    ]);
  });

  it("reports which roots an upgrade would touch", () => {
    const result = impactOf(graph, find(graph, "rollup").id);
    expect(names(graph, result.affectedRoots)).toEqual(["demo-app"]);
  });

  it("measures how far the blast radius reaches", () => {
    expect(impactOf(graph, find(graph, "esbuild").id).maxDistance).toBe(2);
  });

  it("reports reachability without calling it risk", () => {
    const result = impactOf(graph, find(graph, "rollup").id);
    expect(result.evidence.limitations.join(" ")).toMatch(
      /structural reachability, not risk/i,
    );
  });

  it("terminates on a cycle", async () => {
    const cyclic = await loadGraph("cycle");
    const result = impactOf(cyclic, find(cyclic, "ansi-a").id);
    expect(result.transitiveDependents.length).toBeLessThanOrEqual(
      cyclic.nodeCount,
    );
  });

  it("returns unknown for a missing package", () => {
    expect(impactOf(graph, "missing").evidence.level).toBe("unknown");
  });
});

describe("removalImpact", () => {
  it("reports what would be stranded", async () => {
    const graph = await loadGraph("npmV3");
    const result = removalImpact(graph, find(graph, "legacy-dashboard").id);
    // Removing legacy-dashboard strands old-utils and its private lodash.
    expect(names(graph, result.orphaned)).toEqual(["lodash", "old-utils"]);
  });

  it("strands nothing when the tree still reaches everything", async () => {
    const graph = await loadGraph("npmV3");
    // Nothing depends on the hoisted lodash except the root, and it pulls in
    // nothing itself.
    const result = removalImpact(graph, find(graph, "lodash", "4.17.21").id);
    expect(result.orphaned).toEqual([]);
  });

  it("names the roots that would break", async () => {
    const graph = await loadGraph("npmV3");
    const result = removalImpact(graph, find(graph, "vite").id);
    expect(names(graph, result.brokenRoots)).toEqual(["demo-app"]);
  });
});

describe("findDuplicates", () => {
  it("finds the two lodash versions", async () => {
    const graph = await loadGraph("npmV3");
    const result = findDuplicates(graph);
    expect(result.duplicatedNames).toBe(1);
    expect(result.groups[0]?.name).toBe("lodash");
    expect(result.groups[0]?.versions).toEqual(["3.10.1", "4.17.21"]);
  });

  it("flags a major conflict, which cannot be deduplicated", async () => {
    const graph = await loadGraph("npmV3");
    const result = findDuplicates(graph);
    expect(result.groups[0]?.majors).toEqual(["3", "4"]);
    expect(result.majorConflicts).toBe(1);
  });

  it("counts the redundant instances", async () => {
    const graph = await loadGraph("npmV3");
    expect(findDuplicates(graph).redundantInstances).toBe(1);
  });

  it("does NOT call two peer contexts of one version a duplicate", async () => {
    // pnpm builds one instance per peer set on purpose. Reporting that as waste
    // would push someone to "fix" correct behaviour.
    const graph = await loadGraph("pnpmV9PeerContexts");
    const result = findDuplicates(graph);
    const modal = result.groups.find((group) => group.name === "react-modal");
    expect(modal?.peerContextOnly).toBe(true);
    expect(modal?.versions).toEqual(["3.16.1"]);

    // react and react-dom really are installed at two versions each, so the
    // count is 2 — react-modal is deliberately not among them.
    expect(result.duplicatedNames).toBe(2);
    expect(
      result.groups
        .filter((group) => !group.peerContextOnly)
        .map((group) => group.name),
    ).toEqual(["react", "react-dom"]);
  });

  it("still counts genuinely different versions in the same file", async () => {
    const graph = await loadGraph("pnpmV9PeerContexts");
    const result = findDuplicates(graph);
    const react = result.groups.find((group) => group.name === "react");
    expect(react?.peerContextOnly).toBe(false);
    expect(react?.versions).toEqual(["18.3.1", "19.0.0"]);
  });

  it("says consolidation depends on ranges it cannot see", async () => {
    const graph = await loadGraph("npmV3");
    expect(findDuplicates(graph).evidence.limitations.join(" ")).toMatch(
      /depends on the ranges/i,
    );
  });
});

describe("measureFragmentation", () => {
  it("reports a plain ratio", async () => {
    const graph = await loadGraph("npmV3");
    const result = measureFragmentation(graph);
    expect(result.uniquePackages).toBe(8);
    expect(result.totalInstances).toBe(9);
    expect(result.instancesPerPackage).toBeCloseTo(9 / 8, 5);
  });

  it("ranks the worst offenders", async () => {
    const graph = await loadGraph("npmV3");
    expect(measureFragmentation(graph).worstOffenders[0]).toEqual({
      name: "lodash",
      versions: 2,
    });
  });

  it("attaches no verdict to the number", async () => {
    const graph = await loadGraph("npmV3");
    expect(measureFragmentation(graph).evidence.limitations.join(" ")).toMatch(
      /not a verdict/i,
    );
  });
});

describe("findCycles", () => {
  it("finds a two-package cycle", async () => {
    const graph = await loadGraph("cycle");
    const result = findCycles(graph);
    expect(result.components).toHaveLength(1);
    expect(names(graph, result.components[0] ?? [])).toEqual([
      "ansi-a",
      "ansi-b",
    ]);
  });

  it("gives a concrete loop to display", async () => {
    const graph = await loadGraph("cycle");
    const loop = findCycles(graph).exampleCycles[0] ?? [];
    expect(loop.length).toBeGreaterThanOrEqual(3);
    expect(loop[0]).toBe(loop[loop.length - 1]);
  });

  it("finds none in an acyclic lockfile", async () => {
    const graph = await loadGraph("npmV3");
    expect(findCycles(graph).components).toEqual([]);
  });

  it("reports cycles as structure, not as a defect", async () => {
    const graph = await loadGraph("cycle");
    expect(findCycles(graph).evidence.limitations.join(" ")).toMatch(
      /normal in the npm ecosystem/i,
    );
  });

  it("does not blow the stack on a deep chain", () => {
    // A recursive Tarjan crashes here, in a worker, with no useful message.
    const depth = 5000;
    const nodes = Array.from({ length: depth }, (_, i) => ({
      id: `n${i}`,
      name: `p${i}`,
      version: "1.0.0",
      source: "registry" as const,
      isRoot: i === 0,
      nativeKey: `n${i}`,
      manager: "npm" as const,
      nativeMetadata: {},
      evidence: {
        name: "explicit" as const,
        version: "explicit" as const,
        source: "explicit" as const,
        integrity: "explicit" as const,
        peerContext: "explicit" as const,
        workspace: "explicit" as const,
        installPath: "explicit" as const,
      },
    }));
    const edges = Array.from({ length: depth - 1 }, (_, i) => ({
      id: `e${i}`,
      from: `n${i}`,
      to: `n${i + 1}`,
      kind: "dependency" as const,
      evidence: "explicit" as const,
      nativeMetadata: {},
    }));

    const graph = new DependencyGraph({
      provenance: {
        filename: "deep",
        sourceHash: "0".repeat(64),
        sourceBytes: 0,
        format: "npm",
        manager: "npm",
        adapterId: "npm",
        adapterVersion: "1.0.0",
      },
      capabilities: {} as never,
      nodes,
      edges,
      roots: ["n0"],
      workspaces: [],
      unrecognized: [],
      warnings: [],
    });

    expect(() => findCycles(graph)).not.toThrow();
    expect(findCycles(graph).components).toEqual([]);
  });
});

describe("topologicalOrder", () => {
  it("places a dependent before its dependency", async () => {
    const graph = await loadGraph("npmV3");
    const order = topologicalOrder(graph);
    const position = new Map(order.map((id, index) => [id, index]));
    for (const edge of graph.edges) {
      expect(position.get(edge.from)).toBeLessThan(
        position.get(edge.to) ?? Number.POSITIVE_INFINITY,
      );
    }
  });

  it("includes every node even when there is a cycle", async () => {
    const graph = await loadGraph("cycle");
    expect(topologicalOrder(graph)).toHaveLength(graph.nodeCount);
  });

  it("is deterministic", async () => {
    const graph = await loadGraph("npmV3");
    expect(topologicalOrder(graph)).toEqual(topologicalOrder(graph));
  });
});

describe("collectFindings", () => {
  it("separates missing integrity from git sources", async () => {
    const graph = await loadGraph("nonRegistrySources");
    const result = collectFindings(graph);
    expect(result.byKind["missing-integrity"]).toBeGreaterThan(0);
    expect(result.byKind["non-registry-source"]).toBeGreaterThan(0);

    const kinds = result.findings.map((finding) => finding.kind);
    expect(new Set(kinds).size).toBeGreaterThan(1);
  });

  it("describes a git dependency in terms of what it means", async () => {
    const graph = await loadGraph("nonRegistrySources");
    const git = collectFindings(graph).findings.find((finding) =>
      finding.summary.includes("git repository"),
    );
    expect(git?.summary).toMatch(/change without a version bump/);
  });

  it("surfaces unclassifiable relationships in Yarn Classic", async () => {
    // Without a package.json, Classic cannot say what is dev and what is prod.
    // Hiding that would make every other answer misleading.
    const graph = await loadGraph("yarnClassic");
    const result = collectFindings(graph);
    expect(result.byKind["unknown-dependency-kind"]).toBe(1);
    const finding = result.findings.find(
      (item) => item.kind === "unknown-dependency-kind",
    );
    expect(finding?.evidence).toBe("unknown");
    expect(finding?.summary).toMatch(/package\.json/);
  });

  it("finds nothing to report in a clean lockfile", async () => {
    const graph = await loadGraph("pnpmV9");
    expect(collectFindings(graph).findings).toEqual([]);
  });

  it("never calls a structural finding a vulnerability", async () => {
    const graph = await loadGraph("nonRegistrySources");
    const result = collectFindings(graph);
    expect(result.evidence.limitations.join(" ")).toMatch(
      /None of these is a vulnerability/i,
    );
    for (const finding of result.findings) {
      expect(finding.summary.toLowerCase()).not.toContain("vulnerab");
    }
  });

  it("warns that an absent finding is not a clean bill of health", async () => {
    const graph = await loadGraph("yarnClassic");
    expect(collectFindings(graph).evidence.limitations.join(" ")).toMatch(
      /not a clean bill of health/i,
    );
  });
});
