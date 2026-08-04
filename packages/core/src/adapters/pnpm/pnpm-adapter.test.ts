import { beforeAll, describe, expect, it } from "vitest";
import type { NormalizedDependencyGraph } from "../../model/graph.js";
import { fixtureBytes } from "../../testing/fixtures.js";
import { parsePnpmLockfile } from "./pnpm-adapter.js";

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

describe("parsePnpmLockfile — v9", () => {
  let graph: NormalizedDependencyGraph;

  beforeAll(async () => {
    graph = await parsePnpmLockfile(fixtureBytes("pnpmV9"), {
      filename: "pnpm-lock.yaml",
    });
  });

  it("records provenance", () => {
    expect(graph.provenance).toMatchObject({
      format: "pnpm",
      formatVersion: "9.0",
      manager: "pnpm",
    });
  });

  it("finds the importer as the project root", () => {
    expect(graph.roots).toHaveLength(1);
    const root = graph.nodes.find((node) => node.id === graph.roots[0]);
    expect(root?.isRoot).toBe(true);
    expect(root?.name).toBe(".");
  });

  it("keeps both lodash versions", () => {
    expect(
      nodeNamed(graph, "lodash")
        .map((node) => node.version)
        .sort(),
    ).toEqual(["3.10.1", "4.17.21"]);
  });

  it("resolves the nested lodash from old-utils", () => {
    const edges = edgeBetween(graph, "old-utils", "lodash");
    expect(edges).toHaveLength(1);
    const target = graph.nodes.find((node) => node.id === edges[0]?.to);
    expect(target?.version).toBe("3.10.1");
  });

  it("marks edges explicit, because pnpm states them", () => {
    // Unlike npm, nothing here is reconstructed: the dep path is written down.
    expect(graph.edges.every((edge) => edge.evidence === "explicit")).toBe(
      true,
    );
  });

  it("captures the peer context on vite", () => {
    const vite = nodeNamed(graph, "vite")[0];
    expect(vite?.peerContext).toBe("typescript@5.9.3");
    expect(vite?.evidence.peerContext).toBe("explicit");
  });

  it("treats an absent peer suffix as explicit information", () => {
    // pnpm always writes the suffix when a peer context exists, so its absence
    // is a fact about the package, not a gap in what we could recover.
    const lodash = nodeNamed(graph, "lodash")[0];
    expect(lodash?.peerContext).toBeUndefined();
    expect(lodash?.evidence.peerContext).toBe("explicit");
  });

  it("keeps the raw peer suffix in native metadata", () => {
    const vite = nodeNamed(graph, "vite")[0];
    expect(vite?.nativeMetadata["peerSuffix"]).toBe("(typescript@5.9.3)");
    expect(vite?.nativeMetadata["depPath"]).toBe(
      "vite@6.0.0(typescript@5.9.3)",
    );
  });

  it("carries the specifier from the importer", () => {
    expect(edgeBetween(graph, ".", "vite")[0]?.requestedRange).toBe("^6.0.0");
  });

  it("distinguishes a dev dependency at the importer", () => {
    expect(edgeBetween(graph, ".", "typescript")[0]?.kind).toBe(
      "devDependency",
    );
  });

  it("marks rollup's fsevents as optional", () => {
    const edge = edgeBetween(graph, "rollup", "fsevents")[0];
    expect(edge?.kind).toBe("optionalDependency");
    expect(edge?.optional).toBe(true);
  });

  it("classifies registry packages from their integrity alone", () => {
    // pnpm omits the tarball URL for ordinary registry packages.
    const vite = nodeNamed(graph, "vite")[0];
    expect(vite?.source).toBe("registry");
    expect(vite?.integrity).toMatch(/^sha512-/);
  });

  it("reports physical topology as not-applicable, not as missing", () => {
    // pnpm symlinks from a content-addressed store; there is no hoisted tree.
    expect(graph.capabilities.installedTopology).toBe("not-applicable");
  });

  it("reports peer contexts as complete", () => {
    expect(graph.capabilities.peerContexts).toBe("complete");
  });

  it("admits that requested ranges are only partial", () => {
    // Importers record specifiers; snapshots record only what was resolved.
    expect(graph.capabilities.requestedRanges).toBe("partial");
  });

  it("points every package back at a line in the file", () => {
    for (const node of graph.nodes) {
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

  it("resolves every dependency it found", () => {
    expect(graph.warnings).toEqual([]);
  });

  it("is deterministic", async () => {
    const again = await parsePnpmLockfile(fixtureBytes("pnpmV9"), {
      filename: "pnpm-lock.yaml",
    });
    expect(JSON.stringify(again)).toBe(JSON.stringify(graph));
  });
});

describe("parsePnpmLockfile — peer contexts", () => {
  let graph: NormalizedDependencyGraph;

  beforeAll(async () => {
    graph = await parsePnpmLockfile(fixtureBytes("pnpmV9PeerContexts"), {
      filename: "pnpm-lock.yaml",
    });
  });

  it("does NOT merge one package built against two peer sets", () => {
    // The single most important guarantee in the model. Collapsing these two
    // into one node destroys exactly the fact a peer investigation needs.
    const modals = nodeNamed(graph, "react-modal");
    expect(modals).toHaveLength(2);
    expect(new Set(modals.map((node) => node.id)).size).toBe(2);
    expect(modals.every((node) => node.version === "3.16.1")).toBe(true);
  });

  it("gives the two instances different peer contexts", () => {
    const contexts = nodeNamed(graph, "react-modal")
      .map((node) => node.peerContext)
      .sort();
    expect(contexts).toHaveLength(2);
    expect(contexts[0]).not.toBe(contexts[1]);
    expect(contexts.join(" ")).toContain("react@18.3.1");
    expect(contexts.join(" ")).toContain("react@19.0.0");
  });

  it("keeps nested peer suffixes intact in both contexts", () => {
    // The nesting is what distinguishes a react-dom built against React 18 from
    // one built against React 19. Flattening it would silently merge them.
    const contexts = nodeNamed(graph, "react-modal")
      .map((node) => node.peerContext)
      .sort();
    expect(contexts).toEqual([
      "react-dom@18.3.1(react@18.3.1)+react@18.3.1",
      "react-dom@19.0.0(react@19.0.0)+react@19.0.0",
    ]);
  });

  it("routes each workspace to its own react-modal instance", () => {
    const legacy = graph.nodes.find((node) => node.workspace === "apps/legacy");
    const next = graph.nodes.find((node) => node.workspace === "apps/next");
    expect(legacy).toBeDefined();
    expect(next).toBeDefined();

    const targetOf = (fromId: string) =>
      graph.edges
        .filter((edge) => edge.from === fromId)
        .map((edge) => graph.nodes.find((node) => node.id === edge.to))
        .find((node) => node?.name === "react-modal");

    // biome-ignore lint/style/noNonNullAssertion: both workspaces asserted above
    expect(targetOf(legacy!.id)?.id).not.toBe(targetOf(next!.id)?.id);
  });

  it("finds both workspaces plus the root", () => {
    expect(graph.workspaces).toEqual(["apps/legacy", "apps/next"]);
    expect(graph.roots).toHaveLength(3);
  });

  it("keeps two react versions apart", () => {
    expect(
      nodeNamed(graph, "react")
        .map((node) => node.version)
        .sort(),
    ).toEqual(["18.3.1", "19.0.0"]);
  });

  it("resolves everything without warnings", () => {
    expect(graph.warnings).toEqual([]);
  });
});

describe("parsePnpmLockfile — v6", () => {
  let graph: NormalizedDependencyGraph;

  beforeAll(async () => {
    graph = await parsePnpmLockfile(fixtureBytes("pnpmV6"), {
      filename: "pnpm-lock.yaml",
    });
  });

  it("reads the older inline shape", () => {
    expect(graph.provenance.formatVersion).toBe("6.0");
    expect(nodeNamed(graph, "vite")).toHaveLength(1);
  });

  it("strips the leading slash from v6 keys", () => {
    expect(
      nodeNamed(graph, "lodash")
        .map((n) => n.version)
        .sort(),
    ).toEqual(["3.10.1", "4.17.21"]);
  });

  it("still reads the peer context out of the key", () => {
    expect(nodeNamed(graph, "vite")[0]?.peerContext).toBe("typescript@5.9.3");
  });

  it("builds edges from the inline dependencies", () => {
    const edges = edgeBetween(graph, "old-utils", "lodash");
    const target = graph.nodes.find((node) => node.id === edges[0]?.to);
    expect(target?.version).toBe("3.10.1");
  });

  it("treats a lockfile without importers as a single implicit root", () => {
    expect(graph.roots).toHaveLength(1);
    expect(graph.workspaces).toEqual([]);
  });

  it("reports patches support as partial for v6", () => {
    expect(graph.capabilities.patches).toBe("partial");
    expect(graph.capabilities.overrides).toBe("unknown");
  });
});

describe("parsePnpmLockfile — malformed input", () => {
  it("throws a readable error for an empty file", async () => {
    await expect(
      parsePnpmLockfile(fixtureBytes("empty"), { filename: "pnpm-lock.yaml" }),
    ).rejects.toThrow();
  });

  it("reports unrecognized top-level sections instead of dropping them", async () => {
    const bytes = new TextEncoder().encode(
      ["lockfileVersion: '9.0'", "somethingNew:", "  future: true", ""].join(
        "\n",
      ),
    );
    const graph = await parsePnpmLockfile(bytes);
    expect(graph.unrecognized.map((item) => item.path)).toContain(
      "/somethingNew",
    );
  });
});
