import { describe, expect, it } from "vitest";
import {
  type FixtureName,
  fixtureBytes,
  fixtureFilename,
} from "../testing/fixtures.js";
import {
  AmbiguousFormatError,
  BunBinaryLockfileError,
  parseLockfile,
  UnsupportedFormatError,
} from "./index.js";

const REAL_LOCKFILES: [FixtureName, string, string][] = [
  ["npmV3", "npm", "npm"],
  ["npmV1", "npm", "npm"],
  ["pnpmV9", "pnpm", "pnpm"],
  ["pnpmV6", "pnpm", "pnpm"],
  ["yarnClassic", "yarn-classic", "yarn"],
  ["yarnBerry", "yarn-modern", "yarn"],
  ["bunText", "bun-text", "bun"],
];

describe("parseLockfile", () => {
  it.each(REAL_LOCKFILES)(
    "detects and parses %s as %s",
    async (fixture, format, manager) => {
      const { graph, detection } = await parseLockfile(fixtureBytes(fixture), {
        filename: fixtureFilename(fixture),
      });
      expect(detection.format).toBe(format);
      expect(graph.provenance.format).toBe(format);
      expect(graph.provenance.manager).toBe(manager);
      expect(graph.nodes.length).toBeGreaterThan(0);
    },
  );

  it.each(REAL_LOCKFILES)(
    "produces a referentially intact graph for %s",
    async (fixture) => {
      const { graph } = await parseLockfile(fixtureBytes(fixture), {
        filename: fixtureFilename(fixture),
      });
      const ids = new Set(graph.nodes.map((node) => node.id));
      expect(ids.size).toBe(graph.nodes.length);
      for (const edge of graph.edges) {
        expect(ids.has(edge.from)).toBe(true);
        expect(ids.has(edge.to)).toBe(true);
      }
      for (const rootId of graph.roots) {
        expect(ids.has(rootId)).toBe(true);
      }
    },
  );

  it.each(REAL_LOCKFILES)(
    "traces every node in %s to its file",
    async (fixture) => {
      const { graph } = await parseLockfile(fixtureBytes(fixture), {
        filename: fixtureFilename(fixture),
      });
      for (const node of graph.nodes) {
        expect(node.sourceLocation).toBeDefined();
        expect(node.sourceLocation?.startLine).toBeGreaterThan(0);
        expect(node.sourceLocation?.file).toBe(fixtureFilename(fixture));
      }
    },
  );

  it.each(REAL_LOCKFILES)("is deterministic for %s", async (fixture) => {
    const bytes = fixtureBytes(fixture);
    const first = await parseLockfile(bytes, {
      filename: fixtureFilename(fixture),
    });
    const second = await parseLockfile(bytes, {
      filename: fixtureFilename(fixture),
    });
    expect(JSON.stringify(second.graph)).toBe(JSON.stringify(first.graph));
  });

  it.each(REAL_LOCKFILES)(
    "records a source hash and parser version for %s",
    async (fixture) => {
      const { graph } = await parseLockfile(fixtureBytes(fixture), {
        filename: fixtureFilename(fixture),
      });
      expect(graph.provenance.sourceHash).toMatch(/^[0-9a-f]{64}$/);
      expect(graph.provenance.adapterVersion).toMatch(/^\d+\.\d+\.\d+$/);
    },
  );

  it("finds the same two lodash versions in every format", async () => {
    // The shared demo-app fixture is the same project everywhere, so any
    // difference between parses is a real difference in what the format records.
    for (const [fixture] of REAL_LOCKFILES.filter(
      ([name]) => name !== "npmV1",
    )) {
      const { graph } = await parseLockfile(fixtureBytes(fixture), {
        filename: fixtureFilename(fixture),
      });
      const versions = graph.nodes
        .filter((node) => node.name === "lodash")
        .map((node) => node.version)
        .sort();
      expect(versions, `in ${fixture}`).toEqual(["3.10.1", "4.17.21"]);
    }
  });

  it("routes bun.lockb to a helpful refusal", async () => {
    await expect(
      parseLockfile(fixtureBytes("bunBinary"), { filename: "bun.lockb" }),
    ).rejects.toBeInstanceOf(BunBinaryLockfileError);
  });

  it("rejects a file that is not a lockfile", async () => {
    await expect(
      parseLockfile(fixtureBytes("misleadingName"), {
        filename: "package-lock.json",
      }),
    ).rejects.toBeInstanceOf(UnsupportedFormatError);
  });

  it("refuses to choose when the format is genuinely ambiguous", async () => {
    const hybrid = new TextEncoder().encode(
      [
        '"lodash@npm:^4.17.21":',
        '  version "4.17.21"',
        '  resolution: "lodash@npm:4.17.21"',
        "",
      ].join("\n"),
    );
    await expect(
      parseLockfile(hybrid, { filename: "yarn.lock" }),
    ).rejects.toBeInstanceOf(AmbiguousFormatError);
  });

  it("accepts an explicit format override for an ambiguous file", async () => {
    const hybrid = new TextEncoder().encode(
      [
        '"lodash@npm:^4.17.21":',
        '  version "4.17.21"',
        '  resolution: "lodash@npm:4.17.21"',
        "",
      ].join("\n"),
    );
    const { graph } = await parseLockfile(hybrid, {
      filename: "yarn.lock",
      format: "yarn-classic",
    });
    expect(graph.provenance.format).toBe("yarn-classic");
  });

  it("lists both candidates on the ambiguity error", async () => {
    const hybrid = new TextEncoder().encode(
      [
        '"a@npm:^1":',
        '  version "1.0.0"',
        '  resolution: "a@npm:1.0.0"',
        "",
      ].join("\n"),
    );
    const error = await parseLockfile(hybrid, { filename: "yarn.lock" }).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(AmbiguousFormatError);
    expect((error as AmbiguousFormatError).detection.candidates.length).toBe(2);
  });
});
