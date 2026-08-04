import type { ParseContext } from "../../model/adapter.js";
import type { AdapterCapabilities } from "../../model/capabilities.js";
import type {
  DependencyEdge,
  DependencyKind,
} from "../../model/dependency-edge.js";
import type {
  NormalizedDependencyGraph,
  ParseWarning,
} from "../../model/graph.js";
import { edgeId, instanceId } from "../../model/identity.js";
import type { PackageInstance } from "../../model/package-instance.js";
import { sha256Hex } from "../../source/hash.js";
import { SourceFile } from "../../source/source-file.js";
import { classifySource } from "../shared/source-kind.js";
import {
  type ClassicEntry,
  parseClassicLockfile,
  splitDescriptor,
} from "./classic-parser.js";

export const YARN_CLASSIC_ADAPTER_ID = "yarn-classic";
export const YARN_CLASSIC_ADAPTER_VERSION = "1.0.0";

const SECTIONS: readonly [keyof ClassicEntry, DependencyKind][] = [
  ["dependencies", "dependency"],
  ["optionalDependencies", "optionalDependency"],
  ["peerDependencies", "peerDependency"],
];

/**
 * Parses Yarn Classic's `yarn.lock`.
 *
 * This adapter is where lockviz's honesty rules earn their keep. A Classic
 * lockfile records what resolved to what, and **nothing else**:
 *
 * - There is no root entry, so the project's own direct dependencies are not
 *   stated. They are *inferred* from which entries nothing else depends on —
 *   marked `inferred`, never presented as fact.
 * - There is no dev/prod distinction at all. Every edge kind that is not
 *   explicitly optional or peer is `unknown`, not `dependency`. Defaulting to
 *   `dependency` would tell a user their dev tooling ships to production.
 *
 * Both gaps close if the user supplies a `package.json`.
 */
export async function parseYarnClassicLockfile(
  input: Uint8Array,
  context?: ParseContext,
): Promise<NormalizedDependencyGraph> {
  const filename = context?.filename ?? "yarn.lock";
  const source = SourceFile.fromBytes(input, filename);
  const entries = parseClassicLockfile(source.text);

  const warnings: ParseWarning[] = [];
  const nodes: PackageInstance[] = [];
  const byDescriptor = new Map<string, PackageInstance>();

  for (const entry of entries) {
    const first = entry.descriptors[0];
    if (first === undefined) continue;

    const { name } = splitDescriptor(first);
    if (name === "") continue;

    if (entry.version === null) {
      warnings.push({
        code: "yarn-classic-missing-version",
        message: `The entry for \`${first}\` has no \`version\` field, so it was skipped.`,
        sourceLocation: source.locate(
          entry.startOffset,
          entry.endOffset - entry.startOffset,
        ),
      });
      continue;
    }

    const instance = toInstance(name, entry, source);
    nodes.push(instance);
    for (const descriptor of entry.descriptors) {
      byDescriptor.set(descriptor, instance);
    }
  }

  const edges = buildEdges(entries, byDescriptor, source, warnings);

  // No root entry exists, so direct dependencies have to be inferred from
  // reachability: an entry nothing depends on was almost certainly requested by
  // the project itself. "Almost certainly" is why this is `inferred`.
  const hasIncoming = new Set(edges.map((edge) => edge.to));
  const inferredRoots = nodes.filter((node) => !hasIncoming.has(node.id));
  for (const node of inferredRoots) {
    node.isRoot = true;
  }
  if (inferredRoots.length > 0) {
    warnings.push({
      code: "yarn-classic-inferred-roots",
      message: `Yarn Classic does not record the project's own dependencies. ${inferredRoots.length} package${inferredRoots.length === 1 ? " was" : "s were"} inferred to be direct because nothing else depends on ${inferredRoots.length === 1 ? "it" : "them"}. Supply a package.json to confirm.`,
    });
  }

  return {
    provenance: {
      filename,
      sourceHash: await sha256Hex(input),
      sourceBytes: input.byteLength,
      format: "yarn-classic",
      formatVersion: "1",
      manager: "yarn",
      adapterId: YARN_CLASSIC_ADAPTER_ID,
      adapterVersion: YARN_CLASSIC_ADAPTER_VERSION,
    },
    capabilities: classicCapabilities(nodes),
    nodes: nodes.sort((a, b) => a.id.localeCompare(b.id)),
    edges: edges.sort((a, b) => a.id.localeCompare(b.id)),
    roots: inferredRoots.map((node) => node.id).sort(),
    // A Classic lockfile has no notion of workspaces at all.
    workspaces: [],
    unrecognized: [],
    warnings,
  };
}

function toInstance(
  name: string,
  entry: ClassicEntry,
  source: SourceFile,
): PackageInstance {
  const packageSource = classifySource(entry.resolved);

  const instance: PackageInstance = {
    id: instanceId({
      manager: "yarn",
      name,
      version: entry.version,
      source: packageSource,
      resolved: entry.resolved,
      integrity: entry.integrity,
      // Classic resolves one copy per descriptor set, never one per peer set.
      peerContext: undefined,
      workspace: undefined,
      installPath: undefined,
    }),
    name,
    version: entry.version,
    source: packageSource,
    isRoot: false,
    nativeKey: entry.descriptors.join(", "),
    manager: "yarn",
    nativeMetadata: {
      descriptors: entry.descriptors,
      ...entry.extra,
    },
    evidence: {
      name: "explicit",
      version: entry.version === null ? "unknown" : "explicit",
      source: entry.resolved !== undefined ? "explicit" : "unknown",
      integrity: entry.integrity !== undefined ? "explicit" : "unknown",
      // The format has no way to express a peer context, so we cannot know.
      peerContext: "unknown",
      workspace: "unknown",
      // Classic installs a hoisted tree, but the lockfile does not describe it.
      installPath: "unknown",
    },
    sourceLocation: source.locate(
      entry.startOffset,
      entry.endOffset - entry.startOffset,
    ),
  };

  if (entry.resolved !== undefined) instance.resolved = entry.resolved;
  if (entry.integrity !== undefined) instance.integrity = entry.integrity;

  return instance;
}

function buildEdges(
  entries: readonly ClassicEntry[],
  byDescriptor: Map<string, PackageInstance>,
  source: SourceFile,
  warnings: ParseWarning[],
): DependencyEdge[] {
  const edges: DependencyEdge[] = [];

  for (const entry of entries) {
    const first = entry.descriptors[0];
    if (first === undefined) continue;
    const from = byDescriptor.get(first);
    if (!from) continue;

    for (const [section, declaredKind] of SECTIONS) {
      const requests = entry[section] as Record<string, string>;
      for (const [name, range] of Object.entries(requests).sort(([a], [b]) =>
        a.localeCompare(b),
      )) {
        const target = byDescriptor.get(`${name}@${range}`);
        if (!target) {
          if (declaredKind !== "peerDependency") {
            warnings.push({
              code: "yarn-classic-unresolved-descriptor",
              message: `\`${first}\` requires \`${name}@${range}\`, but no entry declares that descriptor.`,
            });
          }
          continue;
        }

        // A plain `dependencies` entry in Classic could be a runtime dependency
        // or a build-time one — the format simply does not say. Claiming
        // `dependency` here would be the kind of quiet lie this tool exists to
        // avoid.
        const kind: DependencyKind =
          declaredKind === "dependency" ? "unknown" : declaredKind;

        const edge: DependencyEdge = {
          id: edgeId(from.id, target.id, kind, range),
          from: from.id,
          to: target.id,
          kind,
          requestedRange: range,
          // The descriptor is written down; matching it to an entry is a
          // documented lookup rather than a guess.
          evidence: "derived",
          nativeMetadata: {
            resolvedVia: "rule:yarn-descriptor-match",
            descriptor: `${name}@${range}`,
            declaredSection: section,
          },
          sourceLocation: source.locate(
            entry.startOffset,
            entry.endOffset - entry.startOffset,
          ),
        };
        if (declaredKind === "optionalDependency") edge.optional = true;

        edges.push(edge);
      }
    }
  }

  return edges;
}

function classicCapabilities(
  nodes: readonly PackageInstance[],
): AdapterCapabilities {
  const withIntegrity = nodes.filter((node) => node.integrity !== undefined);

  return {
    // Inferred from reachability, never stated by the file.
    roots: "partial",
    workspaces: "not-applicable",
    // The single biggest gap in the format: no dev/prod distinction anywhere.
    dependencyKinds: "unknown",
    requestedRanges: "complete",
    resolvedVersions: "complete",
    peerContexts: "not-applicable",
    optionalDependencies: "complete",
    integrity:
      nodes.length === 0
        ? "unknown"
        : withIntegrity.length === nodes.length
          ? "complete"
          : withIntegrity.length === 0
            ? "unknown"
            : "partial",
    // Classic does hoist, but the lockfile does not record where anything lands.
    installedTopology: "unknown",
    // `resolutions` live in package.json, not here.
    overrides: "unknown",
    patches: "not-applicable",
    directDependencies: "partial",
    productionClassification: "unknown",
  };
}
