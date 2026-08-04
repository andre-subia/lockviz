import { beforeAll, describe, expect, it } from "vitest";
import type { NormalizedDependencyGraph } from "../../model/graph.js";
import { fixtureBytes, fixtureText } from "../../testing/fixtures.js";
import { parseClassicLockfile, splitDescriptor } from "./classic-parser.js";
import { parseYarnClassicLockfile } from "./yarn-classic-adapter.js";

describe("parseClassicLockfile", () => {
  const entries = parseClassicLockfile(fixtureText("yarnClassic"));

  it("finds every entry and skips the header comments", () => {
    expect(entries).toHaveLength(9);
  });

  it("reads version, resolved and integrity", () => {
    const vite = entries.find((entry) =>
      entry.descriptors.includes("vite@^6.0.0"),
    );
    expect(vite?.version).toBe("6.0.0");
    expect(vite?.resolved).toContain("vite-6.0.0.tgz");
    expect(vite?.integrity).toMatch(/^sha512-/);
  });

  it("reads a dependencies block", () => {
    const vite = entries.find((entry) =>
      entry.descriptors.includes("vite@^6.0.0"),
    );
    expect(vite?.dependencies).toEqual({
      esbuild: "^0.24.0",
      rollup: "^4.23.0",
    });
  });

  it("keeps optionalDependencies separate from dependencies", () => {
    const rollup = entries.find((entry) =>
      entry.descriptors.includes("rollup@^4.23.0"),
    );
    expect(rollup?.optionalDependencies).toEqual({ fsevents: "~2.3.2" });
    expect(rollup?.dependencies).toEqual({});
  });

  it("records the line each entry starts on", () => {
    for (const entry of entries) {
      expect(entry.startLine).toBeGreaterThan(0);
      expect(entry.endLine).toBeGreaterThanOrEqual(entry.startLine);
    }
  });

  it("splits multiple descriptors sharing one entry", () => {
    const text = [
      '"@babel/code-frame@^7.0.0", "@babel/code-frame@^7.12.13":',
      '  version "7.29.7"',
      "",
    ].join("\n");
    expect(parseClassicLockfile(text)[0]?.descriptors).toEqual([
      "@babel/code-frame@^7.0.0",
      "@babel/code-frame@^7.12.13",
    ]);
  });

  it("does not split on a comma inside a quoted descriptor", () => {
    const text = ['"pkg@>=1.0.0, <2.0.0":', '  version "1.5.0"', ""].join("\n");
    expect(parseClassicLockfile(text)[0]?.descriptors).toEqual([
      "pkg@>=1.0.0, <2.0.0",
    ]);
  });

  it("never throws on a hand-edited file", () => {
    for (const text of ["", "garbage", '  version "1"', "a:\n  b\n", "::::"]) {
      expect(() => parseClassicLockfile(text)).not.toThrow();
    }
  });
});

describe("splitDescriptor", () => {
  it.each([
    ["lodash@^4.17.21", "lodash", "^4.17.21"],
    ["@types/node@^22.0.0", "@types/node", "^22.0.0"],
  ])("splits %o", (input, name, range) => {
    expect(splitDescriptor(input)).toEqual({ name, range });
  });
});

describe("parseYarnClassicLockfile", () => {
  let graph: NormalizedDependencyGraph;

  beforeAll(async () => {
    graph = await parseYarnClassicLockfile(fixtureBytes("yarnClassic"), {
      filename: "yarn.lock",
    });
  });

  it("records provenance", () => {
    expect(graph.provenance).toMatchObject({
      format: "yarn-classic",
      formatVersion: "1",
      manager: "yarn",
    });
  });

  it("keeps both lodash versions", () => {
    expect(
      graph.nodes
        .filter((node) => node.name === "lodash")
        .map((node) => node.version)
        .sort(),
    ).toEqual(["3.10.1", "4.17.21"]);
  });

  it("resolves a dependency by matching its descriptor", () => {
    const oldUtils = graph.nodes.find((node) => node.name === "old-utils");
    const edge = graph.edges.find((item) => item.from === oldUtils?.id);
    const target = graph.nodes.find((node) => node.id === edge?.to);
    expect(target?.name).toBe("lodash");
    expect(target?.version).toBe("3.10.1");
  });

  it("refuses to guess dev versus production", () => {
    // The heart of the honesty rule. Classic records no dev/prod distinction,
    // so a plain dependency edge is `unknown` — calling it `dependency` would
    // imply dev tooling ships to production.
    const plain = graph.edges.filter(
      (edge) => edge.nativeMetadata["declaredSection"] === "dependencies",
    );
    expect(plain.length).toBeGreaterThan(0);
    expect(plain.every((edge) => edge.kind === "unknown")).toBe(true);
  });

  it("reports dependency kinds as unknown, not as complete", () => {
    expect(graph.capabilities.dependencyKinds).toBe("unknown");
    expect(graph.capabilities.productionClassification).toBe("unknown");
  });

  it("still marks an explicitly optional dependency as optional", () => {
    const rollup = graph.nodes.find((node) => node.name === "rollup");
    const edge = graph.edges.find((item) => item.from === rollup?.id);
    expect(edge?.kind).toBe("optionalDependency");
    expect(edge?.optional).toBe(true);
  });

  it("infers direct dependencies rather than claiming them", () => {
    // There is no root entry in the file at all.
    expect(graph.roots.length).toBeGreaterThan(0);
    expect(graph.capabilities.roots).toBe("partial");
    expect(graph.warnings.map((warning) => warning.code)).toContain(
      "yarn-classic-inferred-roots",
    );
  });

  it("infers the packages nothing else depends on", () => {
    const rootNames = graph.roots
      .map((id) => graph.nodes.find((node) => node.id === id)?.name)
      .sort();
    expect(rootNames).toEqual([
      "legacy-dashboard",
      "lodash",
      "typescript",
      "vite",
    ]);
  });

  it("reports peer contexts as a concept the format lacks", () => {
    expect(graph.capabilities.peerContexts).toBe("not-applicable");
  });

  it("reports workspaces as not applicable", () => {
    expect(graph.capabilities.workspaces).toBe("not-applicable");
    expect(graph.workspaces).toEqual([]);
  });

  it("points every node back at a line in the file", () => {
    for (const node of graph.nodes) {
      expect(node.sourceLocation?.startLine).toBeGreaterThan(0);
      expect(node.sourceLocation?.file).toBe("yarn.lock");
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
    const again = await parseYarnClassicLockfile(fixtureBytes("yarnClassic"), {
      filename: "yarn.lock",
    });
    expect(JSON.stringify(again)).toBe(JSON.stringify(graph));
  });
});
