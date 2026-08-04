import { beforeAll, describe, expect, it } from "vitest";
import type { NormalizedDependencyGraph } from "../../model/graph.js";
import { fixtureBytes } from "../../testing/fixtures.js";
import {
  parseLocator,
  peerContextFromLocator,
  versionFromLocator,
} from "./berry-locator.js";
import { parseYarnBerryLockfile } from "./yarn-berry-adapter.js";

describe("parseLocator", () => {
  it("parses an npm descriptor", () => {
    expect(parseLocator("lodash@npm:^4.17.21")).toMatchObject({
      name: "lodash",
      protocol: "npm",
      selector: "^4.17.21",
    });
  });

  it("parses a scoped name", () => {
    expect(parseLocator("@types/node@npm:22.10.0")).toMatchObject({
      name: "@types/node",
      protocol: "npm",
      selector: "22.10.0",
    });
  });

  it("parses a workspace locator", () => {
    expect(parseLocator("demo-app@workspace:.")).toMatchObject({
      name: "demo-app",
      protocol: "workspace",
      selector: ".",
    });
  });

  it("splits a virtual locator into its hash and base", () => {
    // The virtual hash is what keeps two peer resolutions apart.
    const locator = parseLocator("vite@virtual:0f1a2b#npm:6.0.0");
    expect(locator.protocol).toBe("virtual");
    expect(locator.virtualHash).toBe("0f1a2b");
    expect(locator.base).toBe("npm:6.0.0");
  });

  it("parses a patch locator and decodes its base", () => {
    const locator = parseLocator(
      "lodash@patch:lodash@npm%3A4.17.21#./patches/lodash.patch",
    );
    expect(locator.protocol).toBe("patch");
    expect(locator.base).toBe("lodash@npm:4.17.21");
    expect(locator.patch).toBe("./patches/lodash.patch");
  });

  it("never throws on an unrecognized protocol", () => {
    for (const text of ["", "@", "a@", "a@weird:", "a@b@c"]) {
      expect(() => parseLocator(text)).not.toThrow();
    }
  });
});

describe("versionFromLocator", () => {
  it("reads the version out of an npm locator", () => {
    expect(versionFromLocator(parseLocator("lodash@npm:4.17.21"))).toBe(
      "4.17.21",
    );
  });

  it("reads through a virtual to its base", () => {
    expect(
      versionFromLocator(parseLocator("vite@virtual:0f1a2b#npm:6.0.0")),
    ).toBe("6.0.0");
  });

  it("returns null for a workspace, whose version lives in package.json", () => {
    expect(versionFromLocator(parseLocator("app@workspace:."))).toBeNull();
  });
});

describe("peerContextFromLocator", () => {
  it("is undefined for a non-virtual locator", () => {
    expect(
      peerContextFromLocator(parseLocator("lodash@npm:4.17.21")),
    ).toBeUndefined();
  });

  it("distinguishes two virtuals of the same package", () => {
    const a = peerContextFromLocator(parseLocator("v@virtual:aaa#npm:1.0.0"));
    const b = peerContextFromLocator(parseLocator("v@virtual:bbb#npm:1.0.0"));
    expect(a).not.toBe(b);
  });
});

describe("parseYarnBerryLockfile", () => {
  let graph: NormalizedDependencyGraph;

  beforeAll(async () => {
    graph = await parseYarnBerryLockfile(fixtureBytes("yarnBerry"), {
      filename: "yarn.lock",
    });
  });

  it("records provenance including the metadata version", () => {
    expect(graph.provenance).toMatchObject({
      format: "yarn-modern",
      formatVersion: "8",
      manager: "yarn",
    });
  });

  it("finds the workspace as the project root", () => {
    expect(graph.roots).toHaveLength(1);
    const root = graph.nodes.find((node) => node.id === graph.roots[0]);
    expect(root?.name).toBe("demo-app");
    expect(root?.source).toBe("workspace");
  });

  it("keeps both lodash versions", () => {
    expect(
      graph.nodes
        .filter((node) => node.name === "lodash")
        .map((node) => node.version)
        .sort(),
    ).toEqual(["3.10.1", "4.17.21"]);
  });

  it("does not merge a virtual instance with its base package", () => {
    // Berry creates one virtual per distinct peer resolution. Collapsing them
    // into the base package loses the peer distinction entirely.
    const vites = graph.nodes.filter((node) => node.name === "vite");
    expect(vites).toHaveLength(2);
    expect(new Set(vites.map((node) => node.id)).size).toBe(2);
    expect(vites.every((node) => node.version === "6.0.0")).toBe(true);
  });

  it("marks the virtual instance with a peer context", () => {
    const virtual = graph.nodes.find(
      (node) => node.name === "vite" && node.peerContext !== undefined,
    );
    expect(virtual?.peerContext).toBe(
      "virtual:0f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c",
    );
  });

  it("admits the peer set behind the hash is not recoverable", () => {
    // Unlike pnpm, Berry records only an opaque hash. Reporting `complete` here
    // would imply we know which peers produced it, which we do not.
    expect(graph.capabilities.peerContexts).toBe("partial");
    const virtual = graph.nodes.find(
      (node) => node.name === "vite" && node.peerContext !== undefined,
    );
    expect(virtual?.evidence.peerContext).toBe("derived");
  });

  it("records the virtual hash and base locator natively", () => {
    const virtual = graph.nodes.find(
      (node) => node.name === "vite" && node.peerContext !== undefined,
    );
    expect(virtual?.nativeMetadata["virtualHash"]).toBeDefined();
    expect(virtual?.nativeMetadata["baseLocator"]).toBe("npm:6.0.0");
  });

  it("resolves the root's dependencies by descriptor", () => {
    const rootId = graph.roots[0];
    const targets = graph.edges
      .filter((edge) => edge.from === rootId)
      .map((edge) => graph.nodes.find((node) => node.id === edge.to)?.name)
      .sort();
    expect(targets).toEqual([
      "legacy-dashboard",
      "lodash",
      "typescript",
      "vite",
    ]);
  });

  it("distinguishes the workspace's dev dependency", () => {
    const rootId = graph.roots[0];
    const edge = graph.edges.find((item) => {
      const to = graph.nodes.find((node) => node.id === item.to);
      return item.from === rootId && to?.name === "typescript";
    });
    expect(edge?.kind).toBe("devDependency");
  });

  it("marks an optional dependency from dependenciesMeta", () => {
    const rollup = graph.nodes.find((node) => node.name === "rollup");
    const edge = graph.edges.find((item) => {
      const to = graph.nodes.find((node) => node.id === item.to);
      return item.from === rollup?.id && to?.name === "fsevents";
    });
    expect(edge?.optional).toBe(true);
  });

  it("keeps platform conditions in the discriminator", () => {
    const fsevents = graph.nodes.find((node) => node.name === "fsevents");
    expect(fsevents?.nativeMetadata["conditions"]).toBe("os=darwin");
  });

  it("uses the checksum as integrity", () => {
    const vite = graph.nodes.find((node) => node.name === "vite");
    expect(vite?.integrity).toMatch(/^10c0\//);
    expect(vite?.evidence.integrity).toBe("explicit");
  });

  it("reports patch support as complete, since locators show it", () => {
    expect(graph.capabilities.patches).toBe("complete");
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

  it("is deterministic", async () => {
    const again = await parseYarnBerryLockfile(fixtureBytes("yarnBerry"), {
      filename: "yarn.lock",
    });
    expect(JSON.stringify(again)).toBe(JSON.stringify(graph));
  });
});
