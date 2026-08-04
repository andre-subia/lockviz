import { beforeAll, describe, expect, it } from "vitest";
import { parseLockfile } from "../adapters/index.js";
import type { NormalizedDependencyGraph } from "../model/graph.js";
import type { PackageInstance } from "../model/package-instance.js";
import { fixtureBytes, fixtureFilename } from "../testing/fixtures.js";
import { DependencyGraph } from "./dependency-graph.js";
import { validateGraph } from "./validate.js";

/** Fails loudly with the fixture name when a lookup misses, instead of
 * surfacing later as a cryptic `undefined`. */
function mustExist<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`The fixture has no ${what}`);
  return value;
}

const mustFind = (node: PackageInstance | undefined, what: string) =>
  mustExist(node, what);

const load = async (fixture: Parameters<typeof fixtureBytes>[0]) =>
  (
    await parseLockfile(fixtureBytes(fixture), {
      filename: fixtureFilename(fixture),
    })
  ).graph;

describe("DependencyGraph", () => {
  let graph: DependencyGraph;

  beforeAll(async () => {
    graph = new DependencyGraph(await load("npmV3"));
  });

  it("indexes every node and edge", () => {
    expect(graph.nodeCount).toBe(graph.source.nodes.length);
    expect(graph.edgeCount).toBe(graph.source.edges.length);
  });

  it("finds every instance of a name", () => {
    expect(
      graph
        .instancesOf("lodash")
        .map((node) => node.version)
        .sort(),
    ).toEqual(["3.10.1", "4.17.21"]);
  });

  it("answers what a package depends on", () => {
    const vite = graph.instancesOf("vite")[0];
    const names = graph
      .dependencies(mustFind(vite, "vite").id)
      .map((edge) => graph.node(edge.to)?.name)
      .sort();
    expect(names).toEqual(["esbuild", "rollup", "typescript"]);
  });

  it("answers what depends on a package", () => {
    const nested = graph
      .instancesOf("lodash")
      .find((node) => node.version === "3.10.1");
    const names = graph
      .dependents(mustFind(nested, "lodash 3.10.1").id)
      .map((edge) => graph.node(edge.from)?.name);
    expect(names).toEqual(["old-utils"]);
  });

  it("counts fan-in and fan-out", () => {
    const nested = graph
      .instancesOf("lodash")
      .find((node) => node.version === "3.10.1");
    expect(graph.fanIn(mustFind(nested, "lodash 3.10.1").id)).toBe(1);
    expect(graph.fanOut(mustFind(nested, "lodash 3.10.1").id)).toBe(0);
  });

  it("measures depth from the declared roots", () => {
    const depths = graph.depthFromRoots();
    const root = graph.source.roots[0];
    expect(depths.get(mustExist(root, "the project root"))).toBe(0);

    const vite = graph.instancesOf("vite")[0];
    expect(depths.get(mustFind(vite, "vite").id)).toBe(1);

    const nested = graph
      .instancesOf("lodash")
      .find((node) => node.version === "3.10.1");
    // legacy-dashboard → old-utils → lodash@3.10.1
    expect(depths.get(mustFind(nested, "lodash 3.10.1").id)).toBe(3);
  });

  it("visits each node once when walking", () => {
    const visited = [...graph.walk(graph.source.roots, "dependencies")];
    expect(new Set(visited.map((item) => item.id)).size).toBe(visited.length);
  });

  it("respects a depth limit", () => {
    const visited = [
      ...graph.walk(graph.source.roots, "dependencies", { maxDepth: 1 }),
    ];
    expect(Math.max(...visited.map((item) => item.depth))).toBe(1);
  });

  it("lists package names in sorted order", () => {
    const names = graph.packageNames();
    expect(names).toEqual([...names].sort());
  });

  it("returns nothing for an unknown id rather than throwing", () => {
    expect(graph.node("nope")).toBeUndefined();
    expect(graph.dependencies("nope")).toEqual([]);
    expect(graph.dependents("nope")).toEqual([]);
  });
});

describe("DependencyGraph — cycles", () => {
  it("terminates when walking a cycle", async () => {
    const graph = new DependencyGraph(await load("cycle"));
    const visited = [...graph.walk(graph.source.roots, "dependencies")];
    expect(visited.map((item) => item.id)).toHaveLength(
      new Set(visited.map((item) => item.id)).size,
    );
    expect(graph.instancesOf("ansi-a")).toHaveLength(1);
  });

  it("terminates when walking a cycle backwards", async () => {
    const graph = new DependencyGraph(await load("cycle"));
    const start = graph.instancesOf("ansi-a")[0];
    const visited = [
      ...graph.walk([mustFind(start, "ansi-a").id], "dependents"),
    ];
    expect(visited.length).toBeGreaterThan(0);
    expect(visited.length).toBeLessThanOrEqual(graph.nodeCount);
  });

  it("assigns a finite depth to every node in a cycle", async () => {
    const graph = new DependencyGraph(await load("cycle"));
    for (const depth of graph.depthFromRoots().values()) {
      expect(Number.isFinite(depth)).toBe(true);
    }
  });
});

describe("validateGraph", () => {
  const fixtures = [
    "npmV3",
    "npmV1",
    "pnpmV9",
    "pnpmV6",
    "yarnClassic",
    "yarnBerry",
    "bunText",
  ] as const;

  it.each(fixtures)("reports %s as valid", async (fixture) => {
    const report = validateGraph(await load(fixture));
    expect(report.issues.filter((issue) => issue.severity === "error")).toEqual(
      [],
    );
    expect(report.valid).toBe(true);
  });

  it("counts duplicate package names", async () => {
    const report = validateGraph(await load("npmV3"));
    expect(report.stats.duplicateNames).toBe(1);
  });

  it("detects a dangling edge", () => {
    const broken: NormalizedDependencyGraph = {
      provenance: {
        filename: "x",
        sourceHash: "0".repeat(64),
        sourceBytes: 0,
        format: "npm",
        manager: "npm",
        adapterId: "npm",
        adapterVersion: "1.0.0",
      },
      capabilities: {} as NormalizedDependencyGraph["capabilities"],
      nodes: [],
      edges: [
        {
          id: "e1",
          from: "missing-a",
          to: "missing-b",
          kind: "dependency",
          evidence: "explicit",
          nativeMetadata: {},
        },
      ],
      roots: [],
      workspaces: [],
      unrecognized: [],
      warnings: [],
    };
    const report = validateGraph(broken);
    expect(report.valid).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toContain("dangling-edge");
  });

  it("warns when no root could be identified", async () => {
    const graph = await load("yarnClassic");
    const rootless = { ...graph, roots: [] };
    const report = validateGraph(rootless);
    expect(report.issues.map((issue) => issue.code)).toContain("no-roots");
    // Still usable, just limited.
    expect(report.valid).toBe(true);
  });

  it("reports unrecognized sections in the stats", async () => {
    const bytes = new TextEncoder().encode(
      JSON.stringify({
        lockfileVersion: 3,
        packages: { "": { name: "x", version: "1.0.0" } },
        futureSection: {},
      }),
    );
    const { graph } = await parseLockfile(bytes, {
      filename: "package-lock.json",
    });
    const report = validateGraph(graph);
    expect(report.stats.unrecognizedSections).toBe(1);
    expect(report.issues.map((issue) => issue.code)).toContain(
      "unrecognized-section",
    );
  });

  it("drops dangling edges from the index rather than corrupting traversal", () => {
    const graph = new DependencyGraph({
      provenance: {
        filename: "x",
        sourceHash: "0".repeat(64),
        sourceBytes: 0,
        format: "npm",
        manager: "npm",
        adapterId: "npm",
        adapterVersion: "1.0.0",
      },
      capabilities: {} as NormalizedDependencyGraph["capabilities"],
      nodes: [],
      edges: [
        {
          id: "e1",
          from: "missing-a",
          to: "missing-b",
          kind: "dependency",
          evidence: "explicit",
          nativeMetadata: {},
        },
      ],
      roots: [],
      workspaces: [],
      unrecognized: [],
      warnings: [],
    });
    expect(graph.edgeCount).toBe(0);
  });
});
