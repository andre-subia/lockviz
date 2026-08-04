import { beforeAll, describe, expect, it } from "vitest";
import type { NormalizedDependencyGraph } from "../../model/graph.js";
import { fixtureBytes } from "../../testing/fixtures.js";
import {
  BunBinaryLockfileError,
  isBunBinaryLockfile,
  parseBunLockfile,
} from "./bun-adapter.js";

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

describe("isBunBinaryLockfile", () => {
  it("recognizes the magic header", () => {
    expect(isBunBinaryLockfile(fixtureBytes("bunBinary"))).toBe(true);
  });

  it("does not mistake the text lockfile for the binary one", () => {
    expect(isBunBinaryLockfile(fixtureBytes("bunText"))).toBe(false);
  });

  it("handles input shorter than the header", () => {
    expect(isBunBinaryLockfile(new Uint8Array([0x23]))).toBe(false);
  });
});

describe("parseBunLockfile — bun.lockb", () => {
  it("refuses to guess at the binary format", async () => {
    // Its layout is a Bun implementation detail that has changed without
    // notice. A confidently wrong graph is the worst possible outcome here.
    await expect(
      parseBunLockfile(fixtureBytes("bunBinary"), { filename: "bun.lockb" }),
    ).rejects.toBeInstanceOf(BunBinaryLockfileError);
  });

  it("tells the user exactly how to get a readable file", async () => {
    await expect(parseBunLockfile(fixtureBytes("bunBinary"))).rejects.toThrow(
      /bun install --save-text-lockfile/,
    );
  });
});

describe("parseBunLockfile — bun.lock", () => {
  let graph: NormalizedDependencyGraph;

  beforeAll(async () => {
    graph = await parseBunLockfile(fixtureBytes("bunText"), {
      filename: "bun.lock",
    });
  });

  it("parses JSONC with trailing commas", () => {
    // Strict JSON.parse throws on this file; that is why the adapter uses a
    // tolerant parser.
    expect(graph.provenance.formatVersion).toBe("1");
    expect(graph.nodes.length).toBeGreaterThan(0);
  });

  it("records provenance", () => {
    expect(graph.provenance).toMatchObject({
      format: "bun-text",
      manager: "bun",
      adapterId: "bun-text",
    });
  });

  it("finds the workspace root", () => {
    expect(graph.roots).toHaveLength(1);
    const root = graph.nodes.find((node) => node.id === graph.roots[0]);
    expect(root?.name).toBe("demo-app");
    expect(root?.isRoot).toBe(true);
  });

  it("keeps both lodash versions", () => {
    expect(
      nodeNamed(graph, "lodash")
        .map((node) => node.version)
        .sort(),
    ).toEqual(["3.10.1", "4.17.21"]);
  });

  it("resolves a nested key to the nested copy", () => {
    // `old-utils/lodash` is Bun's way of recording a package it could not hoist.
    const edges = edgeBetween(graph, "old-utils", "lodash");
    expect(edges).toHaveLength(1);
    const target = graph.nodes.find((node) => node.id === edges[0]?.to);
    expect(target?.version).toBe("3.10.1");
    expect(target?.nativeKey).toBe("old-utils/lodash");
  });

  it("resolves the root's lodash to the hoisted copy", () => {
    const edges = edgeBetween(graph, "demo-app", "lodash");
    const target = graph.nodes.find((node) => node.id === edges[0]?.to);
    expect(target?.version).toBe("4.17.21");
  });

  it("distinguishes dependency kinds at the workspace", () => {
    expect(edgeBetween(graph, "demo-app", "typescript")[0]?.kind).toBe(
      "devDependency",
    );
  });

  it("marks rollup's fsevents as optional", () => {
    const edge = edgeBetween(graph, "rollup", "fsevents")[0];
    expect(edge?.kind).toBe("optionalDependency");
    expect(edge?.optional).toBe(true);
  });

  it("marks an optional peer from optionalPeers", () => {
    const edge = edgeBetween(graph, "vite", "typescript")[0];
    expect(edge?.kind).toBe("peerDependency");
    expect(edge?.optional).toBe(true);
  });

  it("treats an empty registry string as the default npm registry", () => {
    const vite = nodeNamed(graph, "vite")[0];
    expect(vite?.source).toBe("registry");
    expect(vite?.resolved).toBeUndefined();
  });

  it("keeps platform conditions", () => {
    expect(nodeNamed(graph, "fsevents")[0]?.nativeMetadata["os"]).toBe(
      "darwin",
    );
  });

  it("reports topology as partial, since keys are not directories", () => {
    expect(graph.capabilities.installedTopology).toBe("partial");
  });

  it("reports peer contexts as a concept the format lacks", () => {
    expect(graph.capabilities.peerContexts).toBe("not-applicable");
  });

  it("points every node back at a line in the file", () => {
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

  it("resolves everything it found", () => {
    expect(graph.warnings).toEqual([]);
  });

  it("is deterministic", async () => {
    const again = await parseBunLockfile(fixtureBytes("bunText"), {
      filename: "bun.lock",
    });
    expect(JSON.stringify(again)).toBe(JSON.stringify(graph));
  });
});
