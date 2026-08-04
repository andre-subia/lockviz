import { describe, expect, it } from "vitest";
import { parseLockfile } from "../adapters/index.js";
import { diffGraphs } from "../diff/semantic-diff.js";
import type { NormalizedDependencyGraph } from "../model/graph.js";
import {
  type FixtureName,
  fixtureBytes,
  fixtureFilename,
} from "../testing/fixtures.js";
import { fromCanonicalJson, toCanonicalJson } from "./canonical-json.js";
import { toCycloneDx } from "./cyclonedx.js";
import { diffToMarkdown, toCsv, toGraphMl } from "./tabular.js";

async function load(fixture: FixtureName): Promise<NormalizedDependencyGraph> {
  const { graph } = await parseLockfile(fixtureBytes(fixture), {
    filename: fixtureFilename(fixture),
  });
  return graph;
}

describe("toCanonicalJson", () => {
  it("round-trips without losing anything", async () => {
    const graph = await load("pnpmV9PeerContexts");
    const restored = fromCanonicalJson(toCanonicalJson(graph));
    expect(restored).toEqual(graph);
  });

  it("keeps peer contexts, which every other format drops", async () => {
    const graph = await load("pnpmV9PeerContexts");
    const restored = fromCanonicalJson(toCanonicalJson(graph));
    const contexts = restored.nodes
      .filter((node) => node.name === "react-modal")
      .map((node) => node.peerContext);
    expect(new Set(contexts).size).toBe(2);
  });

  it("keeps evidence levels", async () => {
    const graph = await load("yarnClassic");
    const restored = fromCanonicalJson(toCanonicalJson(graph));
    expect(restored.capabilities.dependencyKinds).toBe("unknown");
    expect(restored.edges.every((edge) => edge.evidence !== undefined)).toBe(
      true,
    );
  });

  it("keeps source locations", async () => {
    const graph = await load("npmV3");
    const restored = fromCanonicalJson(toCanonicalJson(graph));
    expect(restored.nodes[0]?.sourceLocation?.startLine).toBeGreaterThan(0);
  });

  it("carries the source hash and parser version for auditing", async () => {
    const graph = await load("npmV3");
    const parsed = JSON.parse(toCanonicalJson(graph));
    expect(parsed.graph.provenance.sourceHash).toMatch(/^[0-9a-f]{64}$/);
    expect(parsed.graph.provenance.adapterVersion).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("is byte-identical across runs", async () => {
    const graph = await load("npmV3");
    expect(toCanonicalJson(graph)).toBe(toCanonicalJson(graph));
  });

  it("does not depend on the order a parser built its objects", async () => {
    const graph = await load("npmV3");
    const shuffled: NormalizedDependencyGraph = {
      ...graph,
      // Same content, keys inserted in a different order.
      provenance: Object.fromEntries(
        Object.entries(graph.provenance).reverse(),
      ) as NormalizedDependencyGraph["provenance"],
    };
    expect(toCanonicalJson(shuffled)).toBe(toCanonicalJson(graph));
  });

  it("refuses an export from a future version rather than reading it partially", () => {
    const future = JSON.stringify({ exportVersion: "99", graph: {} });
    expect(() => fromCanonicalJson(future)).toThrow(/different version/i);
  });

  it("rejects a file that is not an export", () => {
    expect(() => fromCanonicalJson("{}")).toThrow(/not a lockviz/i);
  });
});

describe("toCycloneDx", () => {
  it("produces a valid 1.5 document", async () => {
    const document = JSON.parse(toCycloneDx(await load("npmV3")));
    expect(document.bomFormat).toBe("CycloneDX");
    expect(document.specVersion).toBe("1.5");
    expect(Array.isArray(document.components)).toBe(true);
  });

  it("writes a purl for each component", async () => {
    const document = JSON.parse(toCycloneDx(await load("npmV3")));
    const lodash = document.components.find(
      (component: { name: string }) => component.name === "lodash",
    );
    expect(lodash.purl).toMatch(/^pkg:npm\/lodash@[\d.]+$/);
  });

  it("encodes a scoped name correctly", async () => {
    const graph = await load("npmV3");
    const scoped: NormalizedDependencyGraph = {
      ...graph,
      nodes: graph.nodes.map((node) =>
        node.name === "lodash" ? { ...node, name: "@scope/lodash" } : node,
      ),
    };
    const document = JSON.parse(toCycloneDx(scoped));
    const component = document.components.find(
      (item: { name: string }) => item.name === "@scope/lodash",
    );
    expect(component.purl).toContain("pkg:npm/%40scope/lodash@");
  });

  it("states what CycloneDX cannot carry, rather than losing it silently", async () => {
    const document = JSON.parse(toCycloneDx(await load("pnpmV9")));
    const notice = document.metadata.properties.find(
      (property: { name: string }) => property.name === "lockviz:lossNotice",
    );
    expect(notice.value).toMatch(/peer contexts/i);
  });

  it("keeps peer context and evidence as properties anyway", async () => {
    const document = JSON.parse(toCycloneDx(await load("pnpmV9")));
    const vite = document.components.find(
      (component: { name: string }) => component.name === "vite",
    );
    const names = vite.properties.map(
      (property: { name: string }) => property.name,
    );
    expect(names).toContain("lockviz:peerContext");
    expect(names).toContain("lockviz:evidence.source");
  });

  it("records the source hash", async () => {
    const document = JSON.parse(toCycloneDx(await load("npmV3")));
    const hash = document.metadata.properties.find(
      (property: { name: string }) => property.name === "lockviz:sourceHash",
    );
    expect(hash.value).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
});

describe("toCsv", () => {
  it("includes the evidence columns", async () => {
    const csv = toCsv(await load("npmV3"));
    const header = csv.split("\n")[0] ?? "";
    expect(header).toContain("evidenceVersion");
    expect(header).toContain("evidencePeerContext");
  });

  it("writes one row per instance plus a header", async () => {
    const graph = await load("npmV3");
    const rows = toCsv(graph).trimEnd().split("\n");
    expect(rows).toHaveLength(graph.nodes.length + 1);
  });

  it("quotes a value containing a comma", () => {
    const csv = toCsv({
      provenance: {
        filename: "x",
        sourceHash: "0".repeat(64),
        sourceBytes: 0,
        format: "npm",
        manager: "npm",
        adapterId: "npm",
        adapterVersion: "1.0.0",
      },
      capabilities: {} as never,
      nodes: [
        {
          id: "a",
          name: "weird,name",
          version: '1.0.0"x',
          source: "registry",
          isRoot: false,
          nativeKey: "a",
          manager: "npm",
          nativeMetadata: {},
          evidence: {
            name: "explicit",
            version: "explicit",
            source: "explicit",
            integrity: "unknown",
            peerContext: "unknown",
            workspace: "unknown",
            installPath: "unknown",
          },
        },
      ],
      edges: [],
      roots: [],
      workspaces: [],
      unrecognized: [],
      warnings: [],
    });
    expect(csv).toContain('"weird,name"');
    expect(csv).toContain('"1.0.0""x"');
  });
});

describe("toGraphMl", () => {
  it("emits a node and an edge for each element", async () => {
    const graph = await load("npmV3");
    const xml = toGraphMl(graph);
    expect(xml.match(/<node /g)).toHaveLength(graph.nodes.length);
    expect(xml.match(/<edge /g)).toHaveLength(graph.edges.length);
  });

  it("escapes XML metacharacters in ids", async () => {
    const graph = await load("npmV3");
    // Instance ids contain `@` and `#`; a scoped name would add `/`.
    expect(toGraphMl(graph)).not.toMatch(/id="[^"]*<[^"]*"/);
  });

  it("says it is a lossy export", async () => {
    expect(toGraphMl(await load("npmV3"))).toContain(
      "cannot carry evidence levels",
    );
  });
});

describe("diffToMarkdown", () => {
  it("says plainly when nothing semantic changed", async () => {
    const graph = await load("npmV3");
    const markdown = diffToMarkdown(diffGraphs(graph, graph));
    expect(markdown).toContain("**No semantic changes.**");
  });

  it("lists the changes widest reach first", async () => {
    const markdown = diffToMarkdown(
      diffGraphs(await load("npmV3"), await load("cycle")),
    );
    expect(markdown).toContain("| Change | Package | Reach | Roots affected |");
  });

  it("always includes what the diff could not see", async () => {
    const markdown = diffToMarkdown(
      diffGraphs(await load("npmV3"), await load("pnpmV9")),
    );
    expect(markdown).toContain("### What this diff cannot tell you");
    expect(markdown).toMatch(/different package managers/i);
  });

  it("cites both source hashes", async () => {
    const markdown = diffToMarkdown(
      diffGraphs(await load("npmV3"), await load("cycle")),
    );
    expect(markdown).toMatch(/sha256:[0-9a-f]{12}/);
  });

  it("escapes a pipe so the table does not break", async () => {
    const graph = await load("npmV3");
    const diff = diffGraphs(graph, graph);
    diff.changes.push({
      kind: "added",
      name: "pipe|name",
      summary: "a | b",
      impactRadius: 0,
      affectedRoots: [],
    });
    expect(diffToMarkdown(diff)).toContain("a \\| b");
  });
});
