import type { ParseContext } from "../../model/adapter.js";
import type { AdapterCapabilities } from "../../model/capabilities.js";
import type {
  DependencyEdge,
  DependencyKind,
} from "../../model/dependency-edge.js";
import type { SourceLocation } from "../../model/evidence.js";
import type {
  NormalizedDependencyGraph,
  ParseWarning,
  UnrecognizedSection,
} from "../../model/graph.js";
import { edgeId, instanceId } from "../../model/identity.js";
import type {
  PackageInstance,
  PackageSource,
} from "../../model/package-instance.js";
import { sha256Hex } from "../../source/hash.js";
import { SourceFile } from "../../source/source-file.js";
import { YamlDocument } from "../../source/yaml-document.js";
import {
  parseLocator,
  peerContextFromLocator,
  versionFromLocator,
} from "./berry-locator.js";

export const YARN_BERRY_ADAPTER_ID = "yarn-berry";
export const YARN_BERRY_ADAPTER_VERSION = "1.0.0";

const SECTIONS: readonly [string, DependencyKind][] = [
  ["dependencies", "dependency"],
  ["devDependencies", "devDependency"],
  ["peerDependencies", "peerDependency"],
];

interface BerryEntry {
  version?: string;
  resolution?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  dependenciesMeta?: Record<string, { optional?: boolean }>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  checksum?: string;
  conditions?: string;
  languageName?: string;
  linkType?: string;
  bin?: unknown;
}

/**
 * Parses Yarn Berry's `yarn.lock` (`__metadata.version` 6 and up).
 *
 * Berry is the only format besides pnpm that records peer contexts, but it does
 * so indirectly: a `virtual:<hash>` locator marks one instance per distinct peer
 * resolution, without saying which peers produced the hash. So peer contexts are
 * `complete` in the sense that instances stay correctly separated, while the
 * *contents* of each context are genuinely unavailable — the adapter reports the
 * hash rather than inventing a peer list.
 */
export async function parseYarnBerryLockfile(
  input: Uint8Array,
  context?: ParseContext,
): Promise<NormalizedDependencyGraph> {
  const filename = context?.filename ?? "yarn.lock";
  const source = SourceFile.fromBytes(input, filename);
  const document = new YamlDocument(source);

  if (document.failed) {
    throw new Error(
      `${filename} could not be parsed as YAML. ${document.errors().join(" ")}`,
    );
  }

  const warnings: ParseWarning[] = [];
  const unrecognized: UnrecognizedSection[] = [];

  const metadata = document.valueAt(["__metadata"]) as
    | { version?: number | string; cacheKey?: string }
    | undefined;
  const formatVersion = String(metadata?.version ?? "");

  const nodes: PackageInstance[] = [];
  const byDescriptor = new Map<string, PackageInstance>();
  const entriesByInstance = new Map<string, BerryEntry>();
  const roots: string[] = [];
  const workspaces: string[] = [];

  for (const key of document.keysAt([])) {
    if (key === "__metadata") continue;

    const entry = document.valueAt([key]) as BerryEntry | undefined;
    if (!entry || typeof entry !== "object") {
      unrecognized.push({
        path: `/${key}`,
        reason: `\`${key}\` is not a package entry this parser understands.`,
      });
      continue;
    }

    // The key holds every descriptor that resolves here; `resolution` holds the
    // locator that was chosen.
    const descriptors = key.split(",").map((part) => part.trim());
    const locatorText = entry.resolution ?? descriptors[0] ?? key;
    const locator = parseLocator(locatorText);
    if (locator.name === "") continue;

    const location = document.locate([key]);
    const instance = toInstance(locatorText, entry, location);

    nodes.push(instance);
    entriesByInstance.set(instance.id, entry);
    for (const descriptor of descriptors) {
      byDescriptor.set(descriptor, instance);
    }

    if (locator.protocol === "workspace") {
      roots.push(instance.id);
      // `workspace:.` is the project root; anything else is a real workspace.
      if (locator.selector !== "." && locator.selector !== "") {
        workspaces.push(locator.selector);
      }
    }
  }

  const edges = buildEdges(
    nodes,
    entriesByInstance,
    byDescriptor,
    document,
    warnings,
  );

  return {
    provenance: {
      filename,
      sourceHash: await sha256Hex(input),
      sourceBytes: input.byteLength,
      format: "yarn-modern",
      formatVersion,
      manager: "yarn",
      adapterId: YARN_BERRY_ADAPTER_ID,
      adapterVersion: YARN_BERRY_ADAPTER_VERSION,
    },
    capabilities: berryCapabilities(nodes, roots.length > 0),
    nodes: nodes.sort((a, b) => a.id.localeCompare(b.id)),
    edges: edges.sort((a, b) => a.id.localeCompare(b.id)),
    roots: roots.sort(),
    workspaces: workspaces.sort(),
    unrecognized,
    warnings,
  };
}

function toInstance(
  locatorText: string,
  entry: BerryEntry,
  location: SourceLocation | undefined,
): PackageInstance {
  const locator = parseLocator(locatorText);
  const source = classifyBerrySource(locator.protocol);
  const peerContext = peerContextFromLocator(locator);
  const version = entry.version ?? versionFromLocator(locator);
  const isWorkspace = locator.protocol === "workspace";

  const instance: PackageInstance = {
    id: instanceId({
      manager: "yarn",
      name: locator.name,
      version,
      source,
      resolved: locatorText,
      integrity: entry.checksum,
      peerContext,
      workspace: isWorkspace ? locator.selector : undefined,
      installPath: undefined,
      patch: locator.patch,
      conditions: entry.conditions,
    }),
    name: locator.name,
    version,
    source,
    isRoot: isWorkspace,
    resolved: locatorText,
    nativeKey: locatorText,
    manager: "yarn",
    nativeMetadata: pickNativeMetadata(locator, entry),
    evidence: {
      name: "explicit",
      version: version === null ? "unknown" : "explicit",
      source: "derived",
      integrity: entry.checksum !== undefined ? "explicit" : "unknown",
      // A virtual locator proves a distinct peer resolution exists, but Berry
      // records only its hash — the peer set itself is genuinely unavailable.
      peerContext: peerContext === undefined ? "explicit" : "derived",
      workspace: isWorkspace ? "explicit" : "unknown",
      // Under PnP there is no node_modules tree; under the node-modules linker
      // there is one, but the lockfile does not describe it either way.
      installPath: "unknown",
    },
  };

  if (entry.checksum !== undefined) instance.integrity = entry.checksum;
  if (peerContext !== undefined) instance.peerContext = peerContext;
  if (isWorkspace && locator.selector !== ".") {
    instance.workspace = locator.selector;
  }
  if (location !== undefined) instance.sourceLocation = location;

  return instance;
}

function classifyBerrySource(protocol: string): PackageSource {
  switch (protocol) {
    case "npm":
      return "registry";
    case "workspace":
      return "workspace";
    case "patch":
      return "patch";
    case "file":
    case "link":
    case "portal":
      return "file";
    case "git":
    case "github":
    case "gitlab":
    case "bitbucket":
      return "git";
    case "http":
    case "https":
      return "url";
    case "virtual":
      // A virtual wraps a base locator; the base decides the real source, and
      // the caller resolves it through `base`.
      return "registry";
    default:
      return "unknown";
  }
}

function pickNativeMetadata(
  locator: ReturnType<typeof parseLocator>,
  entry: BerryEntry,
): Record<string, unknown> {
  const metadata: Record<string, unknown> = {
    locator: `${locator.name}@${locator.protocol}:${locator.selector}`,
    protocol: locator.protocol,
  };
  if (locator.virtualHash !== undefined) {
    metadata["virtualHash"] = locator.virtualHash;
  }
  if (locator.base !== undefined) metadata["baseLocator"] = locator.base;
  if (locator.patch !== undefined) metadata["patch"] = locator.patch;

  const keys = [
    "languageName",
    "linkType",
    "conditions",
    "bin",
    "dependenciesMeta",
    "peerDependenciesMeta",
    "checksum",
  ] as const;
  for (const key of keys) {
    const value = entry[key];
    if (value !== undefined) metadata[key] = value;
  }
  return metadata;
}

function buildEdges(
  nodes: readonly PackageInstance[],
  entriesByInstance: Map<string, BerryEntry>,
  byDescriptor: Map<string, PackageInstance>,
  document: YamlDocument,
  warnings: ParseWarning[],
): DependencyEdge[] {
  const edges: DependencyEdge[] = [];

  for (const node of nodes) {
    const entry = entriesByInstance.get(node.id);
    if (!entry) continue;

    for (const [section, kind] of SECTIONS) {
      const requests = entry[section as "dependencies"] as
        | Record<string, string>
        | undefined;
      if (!requests) continue;

      for (const [name, range] of Object.entries(requests).sort(([a], [b]) =>
        a.localeCompare(b),
      )) {
        const descriptor = `${name}@${range}`;
        const target = byDescriptor.get(descriptor);
        if (!target) {
          if (kind !== "peerDependency") {
            warnings.push({
              code: "yarn-berry-unresolved-descriptor",
              message: `\`${node.nativeKey}\` requires \`${descriptor}\`, but no entry declares that descriptor.`,
            });
          }
          continue;
        }

        const optional =
          entry.dependenciesMeta?.[name]?.optional === true ||
          entry.peerDependenciesMeta?.[name]?.optional === true;

        const edge: DependencyEdge = {
          id: edgeId(node.id, target.id, kind, range),
          from: node.id,
          to: target.id,
          kind,
          requestedRange: range,
          // The descriptor is written down; resolving it to an entry is a
          // documented lookup, the same shape as Yarn Classic.
          evidence: "derived",
          nativeMetadata: {
            resolvedVia: "rule:yarn-descriptor-match",
            descriptor,
            declaredSection: section,
          },
        };
        if (optional) edge.optional = true;
        const location = document.locate([node.nativeKey, section, name]);
        if (location) edge.sourceLocation = location;

        edges.push(edge);
      }
    }
  }

  return edges;
}

function berryCapabilities(
  nodes: readonly PackageInstance[],
  hasWorkspaces: boolean,
): AdapterCapabilities {
  const installable = nodes.filter((node) => !node.isRoot);
  const withChecksum = installable.filter(
    (node) => node.integrity !== undefined,
  );
  const hasVirtuals = nodes.some((node) => node.peerContext !== undefined);

  return {
    roots: hasWorkspaces ? "complete" : "unknown",
    workspaces: hasWorkspaces ? "complete" : "unknown",
    // Berry records devDependencies on the workspace entry, but transitive
    // packages carry no dev flag.
    dependencyKinds: "partial",
    requestedRanges: "complete",
    resolvedVersions: "complete",
    // Instances stay correctly separated by virtual locator, but the peer set
    // behind each hash is not recorded anywhere in the file.
    peerContexts: hasVirtuals ? "partial" : "not-applicable",
    optionalDependencies: "complete",
    integrity:
      installable.length === 0
        ? "unknown"
        : withChecksum.length === installable.length
          ? "complete"
          : withChecksum.length === 0
            ? "unknown"
            : "partial",
    // Under PnP there is no node_modules tree; under node-modules linker there
    // is one, but the lockfile does not describe it either way.
    installedTopology: "unknown",
    overrides: "unknown",
    // The `patch:` protocol is visible in locators.
    patches: "complete",
    directDependencies: hasWorkspaces ? "complete" : "unknown",
    productionClassification: "partial",
  };
}
