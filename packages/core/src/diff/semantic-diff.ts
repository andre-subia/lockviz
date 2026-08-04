import { findDuplicates } from "../analysis/duplicates.js";
import { DependencyGraph } from "../graph/dependency-graph.js";
import type { AnalysisEvidence } from "../model/evidence.js";
import type { NormalizedDependencyGraph } from "../model/graph.js";
import type { PackageInstance } from "../model/package-instance.js";

/**
 * What kind of change happened to one package.
 *
 * Every kind here is a *semantic* change — something that alters what gets
 * installed or how it was resolved. A reordered key or a reformatted file
 * produces none of these, which is the entire reason this is not a text diff.
 */
export type ChangeKind =
  | "added"
  | "removed"
  | "upgraded"
  | "downgraded"
  | "version-changed"
  | "source-changed"
  | "integrity-changed"
  | "peer-context-changed"
  | "workspace-changed"
  | "install-path-changed"
  | "patch-changed";

export interface PackageChange {
  kind: ChangeKind;
  name: string;
  beforeId?: string;
  afterId?: string;
  beforeVersion?: string | null;
  afterVersion?: string | null;
  /** One sentence a reader can act on. */
  summary: string;
  /** How many packages this change can reach. Drives the ranking. */
  impactRadius: number;
  /** Roots that can reach the changed package, in whichever graph has it. */
  affectedRoots: string[];
}

export interface DiffSummary {
  instancesAdded: number;
  instancesRemoved: number;
  versionsChanged: number;
  upgrades: number;
  downgrades: number;
  sourcesChanged: number;
  peerContextsChanged: number;
  duplicatesCreated: number;
  duplicatesRemoved: number;
  workspacesAffected: number;
  gitDependenciesIntroduced: number;
}

export interface SemanticDiff {
  before: { filename: string; format: string; sourceHash: string };
  after: { filename: string; format: string; sourceHash: string };
  /** Ranked by impact, most consequential first. */
  changes: PackageChange[];
  summary: DiffSummary;
  /** True when the two files came from different package managers. */
  crossManager: boolean;
  evidence: AnalysisEvidence;
}

/**
 * Compares two lockfiles by meaning rather than by text.
 *
 * Both sides are normalized to the canonical model first, so a reordered key, a
 * reformatted file or a switch between managers produces no noise. What survives
 * is the set of changes that alter what actually gets installed.
 *
 * Packages are matched by **name plus peer context**, not by instance id. Ids
 * include the integrity hash and the resolution URL, so matching on them would
 * report every upgrade as one removal plus one addition — technically true and
 * completely useless.
 */
export function diffGraphs(
  beforeGraph: NormalizedDependencyGraph,
  afterGraph: NormalizedDependencyGraph,
): SemanticDiff {
  const before = new DependencyGraph(beforeGraph);
  const after = new DependencyGraph(afterGraph);

  // Peer context can only take part in matching when *both* files record it.
  // npm never does, so comparing an npm lockfile against a pnpm one on peer
  // context would report every peer-resolved package as removed-and-added —
  // a difference between the two formats, not a change to the project.
  const usePeerContext =
    expressesPeerContexts(beforeGraph) && expressesPeerContexts(afterGraph);

  const beforeByKey = groupByMatchKey(beforeGraph.nodes, usePeerContext);
  const afterByKey = groupByMatchKey(afterGraph.nodes, usePeerContext);
  const allKeys = [
    ...new Set([...beforeByKey.keys(), ...afterByKey.keys()]),
  ].sort();

  const changes: PackageChange[] = [];

  for (const key of allKeys) {
    const beforeInstances = beforeByKey.get(key) ?? [];
    const afterInstances = afterByKey.get(key) ?? [];

    if (beforeInstances.length === 0) {
      for (const instance of afterInstances) {
        changes.push(additionOf(after, instance));
      }
      continue;
    }
    if (afterInstances.length === 0) {
      for (const instance of beforeInstances) {
        changes.push(removalOf(before, instance));
      }
      continue;
    }

    changes.push(
      ...comparePresent(before, after, beforeInstances, afterInstances),
    );
  }

  const summary = summarize(beforeGraph, afterGraph, changes);

  // Impact first, then name, so equal-impact changes order deterministically.
  changes.sort(
    (a, b) => b.impactRadius - a.impactRadius || a.name.localeCompare(b.name),
  );

  return {
    before: {
      filename: beforeGraph.provenance.filename,
      format: beforeGraph.provenance.format,
      sourceHash: beforeGraph.provenance.sourceHash,
    },
    after: {
      filename: afterGraph.provenance.filename,
      format: afterGraph.provenance.format,
      sourceHash: afterGraph.provenance.sourceHash,
    },
    changes,
    summary,
    crossManager:
      beforeGraph.provenance.manager !== afterGraph.provenance.manager,
    evidence: buildEvidence(beforeGraph, afterGraph, changes),
  };
}

/**
 * The key two instances must share to be considered "the same package".
 *
 * Name plus peer context: an instance built against React 18 and one built
 * against React 19 are genuinely different things and must not be reported as
 * one having been upgraded into the other.
 *
 * `usePeerContext` is false when either file comes from a format that cannot
 * express peer contexts. Matching on a field one side never records would turn
 * a format difference into a fabricated project change.
 */
function matchKey(instance: PackageInstance, usePeerContext: boolean): string {
  const context = usePeerContext ? (instance.peerContext ?? "") : "";
  return JSON.stringify([instance.name, context]);
}

/** True when this format records peer contexts at all. */
function expressesPeerContexts(graph: NormalizedDependencyGraph): boolean {
  return (
    graph.capabilities.peerContexts === "complete" ||
    graph.capabilities.peerContexts === "partial"
  );
}

function groupByMatchKey(
  nodes: readonly PackageInstance[],
  usePeerContext: boolean,
): Map<string, PackageInstance[]> {
  const grouped = new Map<string, PackageInstance[]>();
  for (const node of nodes) {
    if (node.isRoot) continue;
    const key = matchKey(node, usePeerContext);
    const existing = grouped.get(key);
    if (existing) existing.push(node);
    else grouped.set(key, [node]);
  }
  return grouped;
}

function comparePresent(
  before: DependencyGraph,
  after: DependencyGraph,
  beforeInstances: readonly PackageInstance[],
  afterInstances: readonly PackageInstance[],
): PackageChange[] {
  const changes: PackageChange[] = [];

  const beforeByVersion = new Map(
    beforeInstances.map((instance) => [instance.version ?? "", instance]),
  );
  const afterByVersion = new Map(
    afterInstances.map((instance) => [instance.version ?? "", instance]),
  );

  // Same version on both sides: look for changes that are not the version.
  for (const [version, beforeInstance] of beforeByVersion) {
    const afterInstance = afterByVersion.get(version);
    if (!afterInstance) continue;
    changes.push(...compareSameVersion(after, beforeInstance, afterInstance));
  }

  const onlyBefore = [...beforeByVersion.entries()].filter(
    ([version]) => !afterByVersion.has(version),
  );
  const onlyAfter = [...afterByVersion.entries()].filter(
    ([version]) => !beforeByVersion.has(version),
  );

  // One version replaced by one version is a version change; anything else is
  // genuinely a set of additions and removals rather than a rename.
  if (onlyBefore.length === 1 && onlyAfter.length === 1) {
    const [beforeVersion, beforeInstance] = onlyBefore[0] as [
      string,
      PackageInstance,
    ];
    const [afterVersion, afterInstance] = onlyAfter[0] as [
      string,
      PackageInstance,
    ];
    const direction = compareVersions(beforeVersion, afterVersion);

    changes.push({
      kind:
        direction > 0
          ? "upgraded"
          : direction < 0
            ? "downgraded"
            : "version-changed",
      name: beforeInstance.name,
      beforeId: beforeInstance.id,
      afterId: afterInstance.id,
      beforeVersion,
      afterVersion,
      summary: `\`${beforeInstance.name}\` ${direction > 0 ? "upgraded" : direction < 0 ? "downgraded" : "changed"} from ${beforeVersion} to ${afterVersion}.`,
      impactRadius: reachCount(after, afterInstance.id),
      affectedRoots: rootsReaching(after, afterInstance.id),
    });
    return changes;
  }

  for (const [, instance] of onlyBefore)
    changes.push(removalOf(before, instance));
  for (const [, instance] of onlyAfter)
    changes.push(additionOf(after, instance));

  return changes;
}

function compareSameVersion(
  after: DependencyGraph,
  beforeInstance: PackageInstance,
  afterInstance: PackageInstance,
): PackageChange[] {
  const changes: PackageChange[] = [];
  const base = {
    name: beforeInstance.name,
    beforeId: beforeInstance.id,
    afterId: afterInstance.id,
    beforeVersion: beforeInstance.version,
    afterVersion: afterInstance.version,
    impactRadius: reachCount(after, afterInstance.id),
    affectedRoots: rootsReaching(after, afterInstance.id),
  };

  if (beforeInstance.source !== afterInstance.source) {
    changes.push({
      ...base,
      kind: "source-changed",
      summary: `\`${beforeInstance.name}\` now comes from a ${afterInstance.source} source instead of ${beforeInstance.source}.`,
    });
  }

  // Only meaningful when both sides recorded one; a format that does not record
  // integrity must not be reported as having removed it.
  if (
    beforeInstance.integrity !== undefined &&
    afterInstance.integrity !== undefined &&
    beforeInstance.integrity !== afterInstance.integrity
  ) {
    changes.push({
      ...base,
      kind: "integrity-changed",
      summary: `\`${beforeInstance.name}@${afterInstance.version}\` has a different integrity hash — the same version resolved to different bytes.`,
    });
  }

  if (
    beforeInstance.workspace !== afterInstance.workspace &&
    (beforeInstance.workspace !== undefined ||
      afterInstance.workspace !== undefined)
  ) {
    changes.push({
      ...base,
      kind: "workspace-changed",
      summary: `\`${beforeInstance.name}\` moved from workspace ${beforeInstance.workspace ?? "none"} to ${afterInstance.workspace ?? "none"}.`,
    });
  }

  if (
    beforeInstance.installPath !== afterInstance.installPath &&
    (beforeInstance.installPath !== undefined ||
      afterInstance.installPath !== undefined)
  ) {
    changes.push({
      ...base,
      kind: "install-path-changed",
      summary: `\`${beforeInstance.name}\` is installed at a different path: ${afterInstance.installPath ?? "unrecorded"}.`,
    });
  }

  return changes;
}

function additionOf(
  after: DependencyGraph,
  instance: PackageInstance,
): PackageChange {
  const peerNote =
    instance.peerContext === undefined
      ? ""
      : ` built against ${instance.peerContext}`;
  return {
    kind: "added",
    name: instance.name,
    afterId: instance.id,
    afterVersion: instance.version,
    summary: `\`${instance.name}@${instance.version ?? "unknown"}\`${peerNote} was added.`,
    impactRadius: reachCount(after, instance.id),
    affectedRoots: rootsReaching(after, instance.id),
  };
}

function removalOf(
  before: DependencyGraph,
  instance: PackageInstance,
): PackageChange {
  const peerNote =
    instance.peerContext === undefined
      ? ""
      : ` built against ${instance.peerContext}`;
  return {
    kind: "removed",
    name: instance.name,
    beforeId: instance.id,
    beforeVersion: instance.version,
    summary: `\`${instance.name}@${instance.version ?? "unknown"}\`${peerNote} was removed.`,
    impactRadius: reachCount(before, instance.id),
    affectedRoots: rootsReaching(before, instance.id),
  };
}

/** How many packages can reach this one — the size of what a change touches. */
function reachCount(graph: DependencyGraph, id: string): number {
  if (!graph.has(id)) return 0;
  let count = 0;
  for (const item of graph.walk([id], "dependents")) {
    if (item.id !== id) count++;
  }
  return count;
}

function rootsReaching(graph: DependencyGraph, id: string): string[] {
  if (!graph.has(id)) return [];
  const roots = new Set(graph.roots);
  const reached: string[] = [];
  for (const item of graph.walk([id], "dependents")) {
    if (item.id !== id && roots.has(item.id)) reached.push(item.id);
  }
  return reached.sort();
}

/**
 * Compares two versions numerically where possible.
 *
 * Not a full semver implementation: it distinguishes an upgrade from a
 * downgrade, which is what the diff needs, and returns 0 when it cannot tell
 * rather than guessing.
 */
export function compareVersions(a: string, b: string): number {
  const parse = (version: string) =>
    version
      .replace(/^v/, "")
      .split(/[.\-+]/)
      .map((part) => (/^\d+$/.test(part) ? Number(part) : Number.NaN));

  const left = parse(a);
  const right = parse(b);

  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const x = left[i] ?? 0;
    const y = right[i] ?? 0;
    if (Number.isNaN(x) || Number.isNaN(y)) return 0;
    if (x !== y) return y > x ? 1 : -1;
  }
  return 0;
}

function summarize(
  beforeGraph: NormalizedDependencyGraph,
  afterGraph: NormalizedDependencyGraph,
  changes: readonly PackageChange[],
): DiffSummary {
  const count = (kind: ChangeKind) =>
    changes.filter((change) => change.kind === kind).length;

  const beforeDuplicates = findDuplicates(new DependencyGraph(beforeGraph));
  const afterDuplicates = findDuplicates(new DependencyGraph(afterGraph));

  const beforeGit = beforeGraph.nodes.filter(
    (node) => node.source === "git",
  ).length;
  const afterGit = afterGraph.nodes.filter(
    (node) => node.source === "git",
  ).length;

  const affectedWorkspaces = new Set(
    changes.flatMap((change) =>
      change.affectedRoots
        .map(
          (id) =>
            afterGraph.nodes.find((node) => node.id === id)?.workspace ??
            beforeGraph.nodes.find((node) => node.id === id)?.workspace,
        )
        .filter((name): name is string => name !== undefined),
    ),
  );

  return {
    instancesAdded: count("added"),
    instancesRemoved: count("removed"),
    versionsChanged:
      count("upgraded") + count("downgraded") + count("version-changed"),
    upgrades: count("upgraded"),
    downgrades: count("downgraded"),
    sourcesChanged: count("source-changed"),
    peerContextsChanged: count("peer-context-changed"),
    duplicatesCreated: Math.max(
      0,
      afterDuplicates.duplicatedNames - beforeDuplicates.duplicatedNames,
    ),
    duplicatesRemoved: Math.max(
      0,
      beforeDuplicates.duplicatedNames - afterDuplicates.duplicatedNames,
    ),
    workspacesAffected: affectedWorkspaces.size,
    gitDependenciesIntroduced: Math.max(0, afterGit - beforeGit),
  };
}

function buildEvidence(
  beforeGraph: NormalizedDependencyGraph,
  afterGraph: NormalizedDependencyGraph,
  changes: readonly PackageChange[],
): AnalysisEvidence {
  const limitations: string[] = [
    "Packages are matched by name and peer context. A package that was renamed appears as one removal and one addition, because a lockfile records no rename.",
    "Upgrade and downgrade are decided by numeric comparison. Versions this parser cannot order numerically are reported as changed, without a direction.",
  ];

  if (beforeGraph.provenance.manager !== afterGraph.provenance.manager) {
    limitations.push(
      `These files come from different package managers (${beforeGraph.provenance.manager} and ${afterGraph.provenance.manager}). Some differences reflect what each format records rather than a change to the project.`,
    );
  }

  if (
    !(expressesPeerContexts(beforeGraph) && expressesPeerContexts(afterGraph))
  ) {
    limitations.push(
      "At least one of these formats does not record peer contexts, so packages were matched by name alone. Two builds of one version against different peers cannot be told apart here.",
    );
  }

  const weakerSide =
    beforeGraph.capabilities.dependencyKinds === "unknown" ||
    afterGraph.capabilities.dependencyKinds === "unknown";
  if (weakerSide) {
    limitations.push(
      "One of these formats does not record production versus development, so this diff cannot say whether a change reaches production.",
    );
  }

  return {
    claimId: `diff:${beforeGraph.provenance.sourceHash.slice(0, 12)}-${afterGraph.provenance.sourceHash.slice(0, 12)}`,
    level: "derived",
    nodes: [
      ...new Set(
        changes.flatMap((change) =>
          [change.beforeId, change.afterId].filter(
            (id): id is string => id !== undefined,
          ),
        ),
      ),
    ].sort(),
    edges: [],
    sourceLocations: [],
    algorithm:
      "canonical-model comparison keyed on package name and peer context",
    limitations,
  };
}
