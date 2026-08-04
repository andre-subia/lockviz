import type { DependencyGraph } from "../graph/dependency-graph.js";
import type { AnalysisEvidence } from "../model/evidence.js";
import type { PackageInstance } from "../model/package-instance.js";

export interface DuplicateGroup {
  name: string;
  /** Instance ids, sorted. */
  instanceIds: string[];
  /** Distinct versions, sorted. */
  versions: string[];
  /** Distinct major versions. More than one is the expensive kind of duplicate:
   * two majors cannot be deduplicated without a code change. */
  majors: string[];
  /**
   * True when every instance is the same `name@version` and they differ only by
   * peer context. This is not a duplicate to be fixed — it is pnpm and Yarn
   * doing exactly the right thing, and reporting it as waste would be wrong.
   */
  peerContextOnly: boolean;
}

export interface DuplicatesResult {
  groups: DuplicateGroup[];
  /** Names installed at more than one version. */
  duplicatedNames: number;
  /** Extra instances beyond one per name. A rough measure of tree bloat. */
  redundantInstances: number;
  /** Names installed at more than one *major*, which need code changes to fix. */
  majorConflicts: number;
  evidence: AnalysisEvidence;
}

/**
 * Packages installed at more than one version.
 *
 * The distinction that matters, and that most tools miss: **several instances
 * of one `name@version` differing only by peer context are not duplicates.**
 * pnpm and Yarn create those on purpose so each dependent gets a build matching
 * its peers. Counting them as waste would push a user to "fix" correct
 * behaviour.
 */
export function findDuplicates(graph: DependencyGraph): DuplicatesResult {
  const groups: DuplicateGroup[] = [];

  for (const name of graph.packageNames()) {
    const instances = graph
      .instancesOf(name)
      .filter((node) => !node.isRoot && node.version !== null);
    if (instances.length < 2) continue;

    const versions = [
      ...new Set(instances.map((node) => node.version ?? "")),
    ].sort();

    // One version, several instances → peer contexts, not duplication.
    const peerContextOnly =
      versions.length === 1 &&
      new Set(instances.map((node) => node.peerContext)).size > 1;

    if (versions.length < 2 && !peerContextOnly) continue;

    groups.push({
      name,
      instanceIds: instances.map((node) => node.id).sort(),
      versions,
      majors: [...new Set(versions.map(majorOf))].sort(),
      peerContextOnly,
    });
  }

  const realDuplicates = groups.filter((group) => !group.peerContextOnly);

  return {
    groups: groups.sort((a, b) => a.name.localeCompare(b.name)),
    duplicatedNames: realDuplicates.length,
    redundantInstances: realDuplicates.reduce(
      (total, group) => total + group.instanceIds.length - 1,
      0,
    ),
    majorConflicts: realDuplicates.filter((group) => group.majors.length > 1)
      .length,
    evidence: {
      claimId: "duplicates",
      level: "derived",
      nodes: groups.flatMap((group) => group.instanceIds).sort(),
      edges: [],
      sourceLocations: groups
        .flatMap((group) => group.instanceIds)
        .map((id) => graph.node(id)?.sourceLocation)
        .filter((location) => location !== undefined),
      algorithm: "grouping instances by package name",
      limitations: [
        "Instances that share a version but differ in peer context are reported separately: they are intentional, not waste.",
        "Whether two versions can be consolidated depends on the ranges every dependent asked for, and on whether the newer version is actually compatible.",
      ],
    },
  };
}

/** The major component of a semver-ish version string. */
function majorOf(version: string): string {
  const match = /^v?(\d+)/.exec(version);
  return match?.[1] ?? version;
}

export interface FragmentationResult {
  /** Distinct package names. */
  uniquePackages: number;
  /** Total installed instances. */
  totalInstances: number;
  /**
   * Instances per unique package. 1.0 means perfectly deduplicated.
   *
   * Reported as a plain ratio with no judgement attached: a high value is normal
   * for a monorepo with deliberate version pinning, and terrible for a small
   * app. The tool does not know which this is.
   */
  instancesPerPackage: number;
  /** The names with the most versions, worst first. */
  worstOffenders: { name: string; versions: number }[];
  evidence: AnalysisEvidence;
}

export function measureFragmentation(
  graph: DependencyGraph,
): FragmentationResult {
  const installed = graph.nodes.filter(
    (node: PackageInstance) => !node.isRoot && node.version !== null,
  );

  const versionsByName = new Map<string, Set<string>>();
  for (const node of installed) {
    const versions = versionsByName.get(node.name);
    if (versions) versions.add(node.version ?? "");
    else versionsByName.set(node.name, new Set([node.version ?? ""]));
  }

  const worstOffenders = [...versionsByName.entries()]
    .map(([name, versions]) => ({ name, versions: versions.size }))
    .filter((entry) => entry.versions > 1)
    .sort((a, b) => b.versions - a.versions || a.name.localeCompare(b.name))
    .slice(0, 10);

  const uniquePackages = versionsByName.size;

  return {
    uniquePackages,
    totalInstances: installed.length,
    instancesPerPackage:
      uniquePackages === 0 ? 0 : installed.length / uniquePackages,
    worstOffenders,
    evidence: {
      claimId: "fragmentation",
      level: "derived",
      nodes: [],
      edges: [],
      sourceLocations: [],
      algorithm: "counting distinct versions per package name",
      limitations: [
        "This is a structural measurement, not a verdict. Deliberate version pinning in a monorepo produces the same number as accidental drift in a small app.",
      ],
    },
  };
}
