import { beforeAll, describe, expect, it } from "vitest";
import type { NormalizedDependencyGraph } from "../../model/graph.js";
import { fixtureBytes } from "../../testing/fixtures.js";
import { parseNpmLockfile } from "./npm-adapter.js";

const nodeNamed = (graph: NormalizedDependencyGraph, name: string) =>
  graph.nodes.filter((node) => node.name === name);

const edgeBetween = (
  graph: NormalizedDependencyGraph,
  fromName: string,
  toName: string,
) =>
  graph.edges.filter((edge) => {
    const from = graph.nodes.find((node) => node.id === edge.from);
    const to = graph.nodes.find((node) => node.id === edge.to);
    return from?.name === fromName && to?.name === toName;
  });

describe("parseNpmLockfile — v3 packages map", () => {
  let graph: NormalizedDependencyGraph;

  beforeAll(async () => {
    graph = await parseNpmLockfile(fixtureBytes("npmV3"), {
      filename: "package-lock.json",
    });
  });

  it("records provenance including the source hash", () => {
    expect(graph.provenance).toMatchObject({
      filename: "package-lock.json",
      format: "npm",
      formatVersion: "3",
      manager: "npm",
      adapterId: "npm",
    });
    expect(graph.provenance.sourceHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("finds every package plus the root", () => {
    expect(graph.nodes).toHaveLength(10);
    expect(graph.roots).toHaveLength(1);
  });

  it("keeps two lodash instances apart", () => {
    const lodash = nodeNamed(graph, "lodash");
    expect(lodash.map((node) => node.version).sort()).toEqual([
      "3.10.1",
      "4.17.21",
    ]);
  });

  it("records the install path that distinguishes them", () => {
    const nested = nodeNamed(graph, "lodash").find(
      (node) => node.version === "3.10.1",
    );
    expect(nested?.installPath).toBe(
      "node_modules/old-utils/node_modules/lodash",
    );
  });

  it("resolves a nested dependency to the nested copy, not the hoisted one", () => {
    const edges = edgeBetween(graph, "old-utils", "lodash");
    expect(edges).toHaveLength(1);
    const target = graph.nodes.find((node) => node.id === edges[0]?.to);
    expect(target?.version).toBe("3.10.1");
  });

  it("resolves the root's lodash to the hoisted copy", () => {
    const edges = edgeBetween(graph, "demo-app", "lodash");
    const target = graph.nodes.find((node) => node.id === edges[0]?.to);
    expect(target?.version).toBe("4.17.21");
  });

  it("marks reconstructed edges as derived, not explicit", () => {
    // npm never states which package satisfies which dependency; every edge is
    // a replay of its resolution rules.
    expect(graph.edges.every((edge) => edge.evidence === "derived")).toBe(true);
    expect(
      graph.edges.every(
        (edge) =>
          edge.nativeMetadata["resolvedVia"] === "rule:npm-nm-resolution",
      ),
    ).toBe(true);
  });

  it("distinguishes dependency kinds", () => {
    expect(edgeBetween(graph, "demo-app", "typescript")[0]?.kind).toBe(
      "devDependency",
    );
    expect(edgeBetween(graph, "rollup", "fsevents")[0]?.kind).toBe(
      "optionalDependency",
    );
    expect(edgeBetween(graph, "vite", "typescript")[0]?.kind).toBe(
      "peerDependency",
    );
  });

  it("carries the requested range on each edge", () => {
    expect(edgeBetween(graph, "vite", "rollup")[0]?.requestedRange).toBe(
      "^4.23.0",
    );
  });

  it("marks an optional peer as optional", () => {
    expect(edgeBetween(graph, "vite", "typescript")[0]?.optional).toBe(true);
  });

  it("preserves npm-only detail instead of flattening it", () => {
    const fsevents = nodeNamed(graph, "fsevents")[0];
    expect(fsevents?.nativeMetadata).toMatchObject({
      optional: true,
      os: ["darwin"],
      hasInstallScript: true,
    });
  });

  it("classifies registry tarballs as registry sources", () => {
    const vite = nodeNamed(graph, "vite")[0];
    expect(vite?.source).toBe("registry");
    expect(vite?.evidence.source).toBe("explicit");
  });

  it("reports peer contexts as a concept npm does not have", () => {
    // Not "partial" and not "complete": npm installs one copy per path, never
    // one per peer set.
    expect(graph.capabilities.peerContexts).toBe("not-applicable");
  });

  it("reports the physical topology as complete", () => {
    expect(graph.capabilities.installedTopology).toBe("complete");
  });

  it("reports overrides as unknown rather than as absent", () => {
    expect(graph.capabilities.overrides).toBe("unknown");
  });

  it("points every node back at a real range in the file", () => {
    for (const node of graph.nodes) {
      expect(node.sourceLocation?.file).toBe("package-lock.json");
      expect(node.sourceLocation?.startLine).toBeGreaterThan(0);
    }
  });

  it("keeps every edge pointing at a node that exists", () => {
    const ids = new Set(graph.nodes.map((node) => node.id));
    for (const edge of graph.edges) {
      expect(ids.has(edge.from)).toBe(true);
      expect(ids.has(edge.to)).toBe(true);
    }
  });

  it("is deterministic", async () => {
    const again = await parseNpmLockfile(fixtureBytes("npmV3"), {
      filename: "package-lock.json",
    });
    expect(JSON.stringify(again)).toBe(JSON.stringify(graph));
  });

  it("sorts nodes and edges so output is stable", () => {
    const ids = graph.nodes.map((node) => node.id);
    expect(ids).toEqual([...ids].sort());
  });
});

describe("parseNpmLockfile — v1 nested tree", () => {
  it("reconstructs the tree, nesting included", async () => {
    const graph = await parseNpmLockfile(fixtureBytes("npmV1"), {
      filename: "package-lock.json",
    });
    expect(graph.provenance.formatVersion).toBe("1");
    expect(
      nodeNamed(graph, "lodash")
        .map((n) => n.version)
        .sort(),
    ).toEqual(["3.10.1", "4.17.21"]);
    const nested = nodeNamed(graph, "lodash").find(
      (n) => n.version === "3.10.1",
    );
    expect(nested?.installPath).toBe(
      "node_modules/old-utils/node_modules/lodash",
    );
  });

  it("admits that v1 cannot fully classify production versus development", () => {
    // Being honest here is the point: v1 records `dev` only for top-level
    // entries, so a blanket "complete" would be a lie.
    return parseNpmLockfile(fixtureBytes("npmV1")).then((graph) => {
      expect(graph.capabilities.productionClassification).toBe("unknown");
      expect(graph.capabilities.installedTopology).toBe("partial");
    });
  });
});

describe("parseNpmLockfile — non-registry sources", () => {
  let graph: NormalizedDependencyGraph;

  beforeAll(async () => {
    graph = await parseNpmLockfile(fixtureBytes("nonRegistrySources"), {
      filename: "package-lock.json",
    });
  });

  it("identifies a git dependency", () => {
    expect(nodeNamed(graph, "git-dep")[0]?.source).toBe("git");
  });

  it("identifies a bare URL tarball as a url source, not a registry one", () => {
    expect(nodeNamed(graph, "tarball-dep")[0]?.source).toBe("url");
  });

  it("reports missing integrity as unknown, never as verified", () => {
    const node = nodeNamed(graph, "no-integrity-dep")[0];
    expect(node?.integrity).toBeUndefined();
    expect(node?.evidence.integrity).toBe("unknown");
  });

  it("downgrades the integrity capability to partial", () => {
    expect(graph.capabilities.integrity).toBe("partial");
  });

  it("follows a workspace symlink through to the real package", () => {
    // `node_modules/app-core` is a link; the edge must land on the workspace
    // itself rather than dead-ending at the symlink entry.
    const edges = graph.edges.filter((edge) => {
      const to = graph.nodes.find((node) => node.id === edge.to);
      return to?.name === "app-core";
    });
    expect(edges.length).toBeGreaterThan(0);
    const target = graph.nodes.find((node) => node.id === edges[0]?.to);
    expect(target?.installPath).toBe("packages/core");
  });
});

describe("parseNpmLockfile — cycles and malformed input", () => {
  it("does not hang on a dependency cycle", async () => {
    const graph = await parseNpmLockfile(fixtureBytes("cycle"));
    expect(edgeBetween(graph, "ansi-a", "ansi-b")).toHaveLength(1);
    expect(edgeBetween(graph, "ansi-b", "ansi-a")).toHaveLength(1);
  });

  it("throws a readable error for a truncated file", async () => {
    await expect(
      parseNpmLockfile(fixtureBytes("truncated"), {
        filename: "package-lock.json",
      }),
    ).rejects.toThrow(/could not be parsed as JSON/);
  });

  it("reports unrecognized top-level sections instead of dropping them", async () => {
    const bytes = new TextEncoder().encode(
      JSON.stringify({
        lockfileVersion: 3,
        packages: { "": { name: "x", version: "1.0.0" } },
        somethingNew: { future: true },
      }),
    );
    const graph = await parseNpmLockfile(bytes);
    expect(graph.unrecognized).toHaveLength(1);
    expect(graph.unrecognized[0]?.path).toBe("/somethingNew");
  });
});
