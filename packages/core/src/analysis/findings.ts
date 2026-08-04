import type { DependencyGraph } from "../graph/dependency-graph.js";
import type { AnalysisEvidence, EvidenceLevel } from "../model/evidence.js";

/**
 * A distinct category of finding.
 *
 * Deliberately separate kinds rather than one "risk" bucket. A missing integrity
 * hash, a git dependency and a peer conflict are three unrelated situations with
 * three different remedies; merging them into a single red badge is how a reader
 * learns to ignore the badge.
 */
export type FindingKind =
  | "peer-conflict"
  | "missing-integrity"
  | "non-registry-source"
  | "patched-package"
  | "unknown-dependency-kind"
  | "inferred-relationship";

export interface Finding {
  kind: FindingKind;
  /** One sentence a reader can act on. */
  summary: string;
  nodeIds: string[];
  edgeIds: string[];
  /** How well this finding itself is supported. */
  evidence: EvidenceLevel;
}

export interface FindingsResult {
  findings: Finding[];
  byKind: Record<FindingKind, number>;
  evidence: AnalysisEvidence;
}

/**
 * Structural findings worth a reader's attention.
 *
 * None of these is called a vulnerability, because none of them is one. This
 * function reports what the lockfile structurally shows; CVE data is an optional
 * enrichment layer that arrives later and stays clearly separate.
 */
export function collectFindings(graph: DependencyGraph): FindingsResult {
  const findings: Finding[] = [
    ...peerConflicts(graph),
    ...missingIntegrity(graph),
    ...nonRegistrySources(graph),
    ...patchedPackages(graph),
    ...unknownDependencyKinds(graph),
    ...inferredRelationships(graph),
  ];

  const byKind = {
    "peer-conflict": 0,
    "missing-integrity": 0,
    "non-registry-source": 0,
    "patched-package": 0,
    "unknown-dependency-kind": 0,
    "inferred-relationship": 0,
  } satisfies Record<FindingKind, number>;

  for (const finding of findings) byKind[finding.kind]++;

  return {
    findings,
    byKind,
    evidence: {
      claimId: "findings",
      level: "derived",
      nodes: [...new Set(findings.flatMap((f) => f.nodeIds))].sort(),
      edges: [...new Set(findings.flatMap((f) => f.edgeIds))].sort(),
      sourceLocations: [],
      algorithm: "structural inspection of the canonical graph",
      limitations: [
        "None of these is a vulnerability. They are structural facts about the lockfile; security data comes from a separate, optional enrichment layer.",
        "A finding's absence is not a clean bill of health — it may mean the format does not record what would have produced it.",
      ],
    },
  };
}

/**
 * A peer requirement whose resolved version is not what the dependent asked for.
 *
 * Only detectable where the format records both the peer range and the resolved
 * peer. Elsewhere this returns nothing, which is a limitation and not a pass.
 */
function peerConflicts(graph: DependencyGraph): Finding[] {
  const findings: Finding[] = [];

  for (const node of graph.nodes) {
    const declared = node.nativeMetadata["peerDependencies"];
    if (typeof declared !== "object" || declared === null) continue;

    const peerEdges = graph
      .dependencies(node.id)
      .filter((edge) => edge.kind === "peerDependency");

    for (const [peerName, range] of Object.entries(
      declared as Record<string, string>,
    )) {
      const resolved = peerEdges
        .map((edge) => graph.node(edge.to))
        .find((target) => target?.name === peerName);

      if (resolved === undefined) continue;

      // Compare majors only. A full semver satisfier would need the whole range
      // grammar, and a major mismatch is the case that actually breaks builds.
      const wantedMajor = /(\d+)/.exec(range)?.[1];
      const gotMajor = /^v?(\d+)/.exec(resolved.version ?? "")?.[1];
      if (
        wantedMajor === undefined ||
        gotMajor === undefined ||
        wantedMajor === gotMajor
      ) {
        continue;
      }

      findings.push({
        kind: "peer-conflict",
        summary: `\`${node.name}\` asks for \`${peerName}@${range}\` but resolved to ${resolved.version}.`,
        nodeIds: [node.id, resolved.id].sort(),
        edgeIds: peerEdges.map((edge) => edge.id).sort(),
        // Major-only comparison is a heuristic, not a semver decision.
        evidence: "inferred",
      });
    }
  }

  return findings;
}

function missingIntegrity(graph: DependencyGraph): Finding[] {
  const affected = graph.nodes.filter(
    (node) =>
      !node.isRoot &&
      node.source !== "workspace" &&
      node.source !== "file" &&
      node.integrity === undefined,
  );

  if (affected.length === 0) return [];

  return [
    {
      kind: "missing-integrity",
      summary: `${affected.length} package${affected.length === 1 ? " has" : "s have"} no integrity hash, so the downloaded artifact cannot be verified.`,
      nodeIds: affected.map((node) => node.id).sort(),
      edgeIds: [],
      evidence: "explicit",
    },
  ];
}

function nonRegistrySources(graph: DependencyGraph): Finding[] {
  const findings: Finding[] = [];

  for (const source of ["git", "url", "file", "unknown"] as const) {
    const affected = graph.nodes.filter(
      (node) => !node.isRoot && node.source === source,
    );
    if (affected.length === 0) continue;

    const description =
      source === "git"
        ? "come from a git repository, so their contents can change without a version bump"
        : source === "url"
          ? "come from a plain URL rather than a registry"
          : source === "file"
            ? "come from a local path and are not reproducible on another machine"
            : "have a resolution this parser could not classify";

    findings.push({
      kind: "non-registry-source",
      summary: `${affected.length} package${affected.length === 1 ? "" : "s"} ${description}.`,
      nodeIds: affected.map((node) => node.id).sort(),
      edgeIds: [],
      evidence: source === "unknown" ? "unknown" : "explicit",
    });
  }

  return findings;
}

function patchedPackages(graph: DependencyGraph): Finding[] {
  const affected = graph.nodes.filter(
    (node) =>
      node.source === "patch" || node.nativeMetadata["patched"] === true,
  );
  if (affected.length === 0) return [];

  return [
    {
      kind: "patched-package",
      summary: `${affected.length} package${affected.length === 1 ? " is" : "s are"} patched, so the installed code differs from what the registry publishes.`,
      nodeIds: affected.map((node) => node.id).sort(),
      edgeIds: [],
      evidence: "explicit",
    },
  ];
}

/**
 * Relationships whose kind the format simply does not record.
 *
 * Surfaced as a finding rather than hidden, because it changes what every other
 * answer means: without it, a reader assumes the dev/production split shown is
 * real.
 */
function unknownDependencyKinds(graph: DependencyGraph): Finding[] {
  const affected = graph.edges.filter((edge) => edge.kind === "unknown");
  if (affected.length === 0) return [];

  return [
    {
      kind: "unknown-dependency-kind",
      summary: `${affected.length} relationship${affected.length === 1 ? "" : "s"} could not be classified as production or development, because this lockfile format does not record it. Supply a package.json to resolve them.`,
      nodeIds: [],
      edgeIds: affected.map((edge) => edge.id).sort(),
      evidence: "unknown",
    },
  ];
}

function inferredRelationships(graph: DependencyGraph): Finding[] {
  const affected = graph.edges.filter((edge) => edge.evidence === "inferred");
  if (affected.length === 0) return [];

  return [
    {
      kind: "inferred-relationship",
      summary: `${affected.length} relationship${affected.length === 1 ? " was" : "s were"} inferred by a heuristic rather than read from the file, and may be wrong.`,
      nodeIds: [],
      edgeIds: affected.map((edge) => edge.id).sort(),
      evidence: "inferred",
    },
  ];
}
