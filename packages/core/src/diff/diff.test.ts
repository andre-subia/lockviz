import { describe, expect, it } from "vitest";
import { parseLockfile } from "../adapters/index.js";
import type { NormalizedDependencyGraph } from "../model/graph.js";
import {
  type FixtureName,
  fixtureBytes,
  fixtureFilename,
} from "../testing/fixtures.js";
import { compareVersions, diffGraphs } from "./semantic-diff.js";

async function load(fixture: FixtureName): Promise<NormalizedDependencyGraph> {
  const { graph } = await parseLockfile(fixtureBytes(fixture), {
    filename: fixtureFilename(fixture),
  });
  return graph;
}

/** Same project, one dependency upgraded across a major. */
async function upgraded(): Promise<NormalizedDependencyGraph> {
  const text = new TextDecoder().decode(fixtureBytes("npmV3"));
  const bumped = text
    .replace(/"vite": "\^6\.0\.0"/, '"vite": "^7.0.0"')
    .replace(/"version": "6\.0\.0"/, '"version": "7.0.0"')
    .replace(/vite-6\.0\.0\.tgz/g, "vite-7.0.0.tgz");
  const { graph } = await parseLockfile(new TextEncoder().encode(bumped), {
    filename: "package-lock.json",
  });
  return graph;
}

describe("compareVersions", () => {
  it.each([
    ["1.0.0", "2.0.0", 1],
    ["2.0.0", "1.0.0", -1],
    ["1.0.0", "1.0.0", 0],
    ["1.2.3", "1.10.0", 1],
    ["v1.0.0", "1.0.1", 1],
  ])("orders %o against %o as %i", (a, b, expected) => {
    expect(compareVersions(a, b)).toBe(expected);
  });

  it("returns 0 rather than guessing at versions it cannot order", () => {
    // A wrong direction on a prerelease tag would be worse than no direction.
    expect(compareVersions("1.0.0-alpha", "1.0.0-beta")).toBe(0);
  });
});

describe("diffGraphs — identical files", () => {
  it("reports no changes at all", async () => {
    const graph = await load("npmV3");
    const diff = diffGraphs(graph, graph);
    expect(diff.changes).toEqual([]);
    expect(diff.summary.instancesAdded).toBe(0);
    expect(diff.summary.instancesRemoved).toBe(0);
  });

  it("ignores reformatting, because it compares meaning and not text", async () => {
    const original = fixtureBytes("npmV3");
    const reformatted = new TextEncoder().encode(
      JSON.stringify(JSON.parse(new TextDecoder().decode(original))),
    );

    const before = await load("npmV3");
    const { graph: after } = await parseLockfile(reformatted, {
      filename: "package-lock.json",
    });

    // Every byte moved; nothing about the project changed.
    expect(before.provenance.sourceHash).not.toBe(after.provenance.sourceHash);
    expect(diffGraphs(before, after).changes).toEqual([]);
  });
});

describe("diffGraphs — an upgrade", () => {
  it("reports one upgrade rather than an add plus a remove", async () => {
    const diff = diffGraphs(await load("npmV3"), await upgraded());
    const vite = diff.changes.filter((change) => change.name === "vite");
    expect(vite).toHaveLength(1);
    expect(vite[0]?.kind).toBe("upgraded");
    expect(vite[0]?.beforeVersion).toBe("6.0.0");
    expect(vite[0]?.afterVersion).toBe("7.0.0");
  });

  it("counts it as a version change, not as churn", async () => {
    const diff = diffGraphs(await load("npmV3"), await upgraded());
    expect(diff.summary.versionsChanged).toBe(1);
    expect(diff.summary.upgrades).toBe(1);
    expect(diff.summary.instancesAdded).toBe(0);
    expect(diff.summary.instancesRemoved).toBe(0);
  });

  it("reports a downgrade in the other direction", async () => {
    const diff = diffGraphs(await upgraded(), await load("npmV3"));
    const vite = diff.changes.find((change) => change.name === "vite");
    expect(vite?.kind).toBe("downgraded");
    expect(diff.summary.downgrades).toBe(1);
  });

  it("names the roots the change reaches", async () => {
    const diff = diffGraphs(await load("npmV3"), await upgraded());
    const vite = diff.changes.find((change) => change.name === "vite");
    expect(vite?.affectedRoots.length).toBe(1);
  });

  it("writes a summary a reader can act on", async () => {
    const diff = diffGraphs(await load("npmV3"), await upgraded());
    expect(diff.changes[0]?.summary).toMatch(
      /`vite` upgraded from 6\.0\.0 to 7\.0\.0\./,
    );
  });
});

describe("diffGraphs — ranking", () => {
  it("puts the widest-reaching change first", async () => {
    const before = await load("npmV3");
    const after = await load("cycle");
    const diff = diffGraphs(before, after);
    const radii = diff.changes.map((change) => change.impactRadius);
    expect(radii).toEqual([...radii].sort((a, b) => b - a));
  });

  it("is deterministic", async () => {
    const before = await load("npmV3");
    const after = await upgraded();
    expect(JSON.stringify(diffGraphs(before, after))).toBe(
      JSON.stringify(diffGraphs(before, after)),
    );
  });
});

describe("diffGraphs — additions and removals", () => {
  it("reports packages present on only one side", async () => {
    const diff = diffGraphs(await load("npmV3"), await load("cycle"));
    expect(diff.summary.instancesAdded).toBeGreaterThan(0);
    expect(diff.summary.instancesRemoved).toBeGreaterThan(0);

    const added = diff.changes.filter((change) => change.kind === "added");
    expect(added.map((change) => change.name).sort()).toEqual([
      "ansi-a",
      "ansi-b",
    ]);
  });

  it("notices a git dependency appearing", async () => {
    const diff = diffGraphs(
      await load("npmV3"),
      await load("nonRegistrySources"),
    );
    expect(diff.summary.gitDependenciesIntroduced).toBe(1);
  });

  it("notices duplicates disappearing", async () => {
    // npmV3 has two lodash versions; the cycle fixture has none.
    const diff = diffGraphs(await load("npmV3"), await load("cycle"));
    expect(diff.summary.duplicatesRemoved).toBe(1);
    expect(diff.summary.duplicatesCreated).toBe(0);
  });
});

describe("diffGraphs — across package managers", () => {
  it("compares npm against pnpm for the same project", async () => {
    const diff = diffGraphs(await load("npmV3"), await load("pnpmV9"));
    expect(diff.crossManager).toBe(true);
    // Same project, so the package set matches even though the formats differ.
    expect(diff.summary.instancesAdded).toBe(0);
    expect(diff.summary.instancesRemoved).toBe(0);
    expect(diff.summary.versionsChanged).toBe(0);
  });

  it("warns that some differences are format artefacts, not project changes", async () => {
    const diff = diffGraphs(await load("npmV3"), await load("pnpmV9"));
    expect(diff.evidence.limitations.join(" ")).toMatch(
      /different package managers/i,
    );
  });

  it("does not report a peer-context instance as an upgrade of the base", async () => {
    // Yarn Berry has both vite@npm:6.0.0 and its virtual. Matching on name
    // alone would pair them up and invent a change.
    const diff = diffGraphs(await load("yarnBerry"), await load("yarnBerry"));
    expect(diff.changes).toEqual([]);
  });

  it("keeps two peer contexts of one version apart", async () => {
    const graph = await load("pnpmV9PeerContexts");
    expect(diffGraphs(graph, graph).changes).toEqual([]);
  });
});

describe("diffGraphs — honesty", () => {
  it("says a rename cannot be detected", async () => {
    const diff = diffGraphs(await load("npmV3"), await upgraded());
    expect(diff.evidence.limitations.join(" ")).toMatch(/renamed/i);
  });

  it("says when neither side can tell production from development", async () => {
    const diff = diffGraphs(
      await load("yarnClassic"),
      await load("yarnClassic"),
    );
    expect(diff.evidence.limitations.join(" ")).toMatch(
      /production versus development/i,
    );
  });

  it("records both source hashes so a report can be checked", async () => {
    const diff = diffGraphs(await load("npmV3"), await upgraded());
    expect(diff.before.sourceHash).toMatch(/^[0-9a-f]{64}$/);
    expect(diff.after.sourceHash).toMatch(/^[0-9a-f]{64}$/);
    expect(diff.before.sourceHash).not.toBe(diff.after.sourceHash);
  });
});
