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
import { parseDepPath, peerContextOf } from "./dep-path.js";

export const PNPM_ADAPTER_ID = "pnpm";
export const PNPM_ADAPTER_VERSION = "1.0.0";

/** Sections that hold resolved dependencies, and the edge kind each produces. */
const SNAPSHOT_SECTIONS: readonly [string, DependencyKind][] = [
  ["dependencies", "dependency"],
  ["optionalDependencies", "optionalDependency"],
  ["transitivePeerDependencies", "peerDependency"],
];

const IMPORTER_SECTIONS: readonly [string, DependencyKind][] = [
  ["dependencies", "dependency"],
  ["devDependencies", "devDependency"],
  ["optionalDependencies", "optionalDependency"],
];

interface PnpmResolution {
  integrity?: string;
  tarball?: string;
  type?: string;
  repo?: string;
  commit?: string;
  directory?: string;
}

interface PnpmPackageMeta {
  resolution?: PnpmResolution;
  engines?: unknown;
  os?: string[];
  cpu?: string[];
  libc?: string[];
  hasBin?: boolean;
  deprecated?: string;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  bundledDependencies?: unknown;
  /** v6 and earlier keep the resolved dependencies inline. */
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  dev?: boolean;
  optional?: boolean;
  requiresBuild?: boolean;
  patched?: boolean;
}

interface Snapshot {
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  transitivePeerDependencies?: string[];
  optional?: boolean;
}

interface ImporterSpec {
  specifier?: string;
  version?: string;
}

interface ParsedNode {
  depPath: string;
  instance: PackageInstance;
}

/**
 * Parses `pnpm-lock.yaml`, lockfile versions 5, 6 and 9.
 *
 * pnpm is the highest-fidelity format lockviz reads. Alone among the four, it
 * states the peer set every package was resolved against, directly in the key —
 * so peer contexts are `explicit` here rather than reconstructed, and two builds
 * of one package stay two nodes.
 *
 * What it deliberately does not have is a physical topology: packages live in a
 * content-addressed virtual store and are symlinked into place. That is reported
 * as `not-applicable`, not as a gap.
 */
export async function parsePnpmLockfile(
  input: Uint8Array,
  context?: ParseContext,
): Promise<NormalizedDependencyGraph> {
  const filename = context?.filename ?? "pnpm-lock.yaml";
  const source = SourceFile.fromBytes(input, filename);
  const document = new YamlDocument(source);

  if (document.failed) {
    throw new Error(
      `${filename} could not be parsed as YAML. ${document.errors().join(" ")}`,
    );
  }

  const warnings: ParseWarning[] = [];
  const unrecognized: UnrecognizedSection[] = [];

  const root = (document.value() ?? {}) as Record<string, unknown>;
  const formatVersion = String(root["lockfileVersion"] ?? "");
  const majorVersion = Number.parseInt(formatVersion, 10) || 0;

  // v9 split resolved dependencies out of `packages` into `snapshots`. Earlier
  // versions keep them inline, so the two shapes need different sources of
  // truth for edges even though the instances look alike.
  const hasSnapshots = root["snapshots"] !== undefined;

  const nodesByDepPath = new Map<string, ParsedNode>();
  const nodes: PackageInstance[] = [];
  const edges: DependencyEdge[] = [];

  const packageKeys = document.keysAt(["packages"]);
  const snapshotKeys = hasSnapshots
    ? document.keysAt(["snapshots"])
    : packageKeys;

  const metaByNameVersion = new Map<string, PnpmPackageMeta>();
  for (const key of packageKeys) {
    const meta = document.valueAt(["packages", key]) as
      | PnpmPackageMeta
      | undefined;
    if (meta) metaByNameVersion.set(stripSlash(key), meta);
  }

  // ---- instances -------------------------------------------------------

  for (const key of snapshotKeys) {
    const parsed = parseDepPath(key);
    if (parsed.name === "") {
      warnings.push({
        code: "pnpm-unparsable-key",
        message: `The key \`${key}\` is not a dependency path this parser recognizes, so it was skipped.`,
      });
      continue;
    }

    const meta =
      metaByNameVersion.get(`${parsed.name}@${parsed.version ?? ""}`) ??
      metaByNameVersion.get(stripSlash(key));

    const location =
      document.locate([hasSnapshots ? "snapshots" : "packages", key]) ??
      document.locate(["packages", `${parsed.name}@${parsed.version ?? ""}`]);

    const instance = toInstance(key, parsed, meta, location);
    nodes.push(instance);
    nodesByDepPath.set(key, { depPath: key, instance });
    // Snapshots key on the full dep path; importers sometimes reference the
    // bare `name@version`. Index both so lookups cannot miss.
    if (!nodesByDepPath.has(stripSlash(key))) {
      nodesByDepPath.set(stripSlash(key), { depPath: key, instance });
    }
  }

  // ---- importers (the project roots) -----------------------------------

  const importerKeys = document.keysAt(["importers"]);
  const roots: string[] = [];
  const workspaces: string[] = [];

  const importerPaths =
    importerKeys.length > 0 ? importerKeys : rootAsImporter(root);

  for (const importerPath of importerPaths) {
    const basePath = importerKeys.length > 0 ? ["importers", importerPath] : [];
    const isProjectRoot = importerPath === ".";

    const location = document.locate(
      importerKeys.length > 0 ? ["importers", importerPath] : [],
    );

    const rootInstance = toRootInstance(importerPath, isProjectRoot, location);
    nodes.push(rootInstance);
    roots.push(rootInstance.id);
    if (!isProjectRoot) workspaces.push(importerPath);

    for (const [section, kind] of IMPORTER_SECTIONS) {
      const sectionPath = [...basePath, section];
      for (const depName of document.keysAt(sectionPath)) {
        const spec = document.valueAt([...sectionPath, depName]) as
          | ImporterSpec
          | string
          | undefined;
        const { specifier, version } = normalizeImporterSpec(spec);
        if (version === undefined) continue;

        const target = lookup(nodesByDepPath, depName, version);
        if (!target) {
          warnings.push({
            code: "pnpm-unresolved-importer-dependency",
            message: `\`${importerPath}\` depends on \`${depName}@${version}\`, but no package entry matches it.`,
          });
          continue;
        }

        const edge: DependencyEdge = {
          id: edgeId(rootInstance.id, target.instance.id, kind, specifier),
          from: rootInstance.id,
          to: target.instance.id,
          kind,
          // pnpm records the resolved dep path directly; nothing is inferred.
          evidence: "explicit",
          nativeMetadata: {
            importer: importerPath,
            resolvedDepPath: target.depPath,
          },
        };
        if (specifier !== undefined) edge.requestedRange = specifier;
        if (kind === "optionalDependency") edge.optional = true;
        const edgeLocation = document.locate([...sectionPath, depName]);
        if (edgeLocation) edge.sourceLocation = edgeLocation;

        edges.push(edge);
      }
    }
  }

  // ---- edges between packages ------------------------------------------

  for (const [key, node] of nodesByDepPath) {
    // The alias entries share an instance; only walk the canonical key.
    if (node.depPath !== key) continue;

    const snapshot = (
      hasSnapshots
        ? document.valueAt(["snapshots", key])
        : document.valueAt(["packages", key])
    ) as Snapshot | undefined;
    if (!snapshot) continue;

    for (const [section, kind] of SNAPSHOT_SECTIONS) {
      if (section === "transitivePeerDependencies") continue;

      const requests = snapshot[section as "dependencies"] as
        | Record<string, string>
        | undefined;
      if (!requests) continue;

      for (const [depName, resolvedVersion] of Object.entries(requests).sort(
        ([a], [b]) => a.localeCompare(b),
      )) {
        const target = lookup(nodesByDepPath, depName, resolvedVersion);
        if (!target) {
          warnings.push({
            code: "pnpm-unresolved-dependency",
            message: `\`${key}\` depends on \`${depName}@${resolvedVersion}\`, but no package entry matches it.`,
          });
          continue;
        }

        const edge: DependencyEdge = {
          id: edgeId(node.instance.id, target.instance.id, kind),
          from: node.instance.id,
          to: target.instance.id,
          kind,
          evidence: "explicit",
          nativeMetadata: { resolvedDepPath: target.depPath },
        };
        if (kind === "optionalDependency") edge.optional = true;
        const location = document.locate([
          hasSnapshots ? "snapshots" : "packages",
          key,
          section,
          depName,
        ]);
        if (location) edge.sourceLocation = location;

        edges.push(edge);
      }
    }
  }

  reportUnrecognizedTopLevel(document, root, unrecognized);

  return {
    provenance: {
      filename,
      sourceHash: await sha256Hex(input),
      sourceBytes: input.byteLength,
      format: "pnpm",
      formatVersion,
      manager: "pnpm",
      adapterId: PNPM_ADAPTER_ID,
      adapterVersion: PNPM_ADAPTER_VERSION,
    },
    capabilities: pnpmCapabilities(
      majorVersion,
      nodes,
      importerKeys.length > 0,
    ),
    nodes: nodes.sort((a, b) => a.id.localeCompare(b.id)),
    edges: dedupeEdges(edges).sort((a, b) => a.id.localeCompare(b.id)),
    roots: roots.sort(),
    workspaces: workspaces.sort(),
    unrecognized,
    warnings,
  };
}

/** Older single-project lockfiles have no `importers`; the root is implicit. */
function rootAsImporter(root: Record<string, unknown>): string[] {
  const hasDirectDeps =
    root["dependencies"] !== undefined ||
    root["devDependencies"] !== undefined ||
    root["optionalDependencies"] !== undefined;
  return hasDirectDeps ? ["."] : [];
}

function normalizeImporterSpec(spec: ImporterSpec | string | undefined): {
  specifier: string | undefined;
  version: string | undefined;
} {
  if (typeof spec === "string") return { specifier: undefined, version: spec };
  return { specifier: spec?.specifier, version: spec?.version };
}

/**
 * Finds the instance a dependency resolves to.
 *
 * The recorded value may be a bare version (`4.17.21`) or a version carrying its
 * own peer suffix (`18.3.1(react@18.3.1)`); both combine with the name to form
 * the dep path.
 */
function lookup(
  nodes: Map<string, ParsedNode>,
  name: string,
  version: string,
): ParsedNode | undefined {
  return (
    nodes.get(`${name}@${version}`) ??
    nodes.get(`/${name}@${version}`) ??
    // v5 wrote `/name/version`.
    nodes.get(`${name}/${version}`)
  );
}

function stripSlash(key: string): string {
  return key.startsWith("/") ? key.slice(1) : key;
}

function toInstance(
  depPath: string,
  parsed: ReturnType<typeof parseDepPath>,
  meta: PnpmPackageMeta | undefined,
  location: SourceLocation | undefined,
): PackageInstance {
  const resolution = meta?.resolution;
  const source = classifyPnpmSource(resolution);
  const peerContext = peerContextOf(parsed.peers);
  const conditions = describeConditions(meta);

  const instance: PackageInstance = {
    id: instanceId({
      manager: "pnpm",
      name: parsed.name,
      version: parsed.version,
      source,
      resolved: resolution?.tarball,
      integrity: resolution?.integrity,
      peerContext,
      workspace: undefined,
      // pnpm installs into a content-addressed virtual store and symlinks from
      // there. There is no single physical path to state.
      installPath: undefined,
      patch: meta?.patched === true ? "patched" : undefined,
      conditions,
    }),
    name: parsed.name,
    version: parsed.version,
    source,
    isRoot: false,
    nativeKey: depPath,
    manager: "pnpm",
    nativeMetadata: pickNativeMetadata(depPath, parsed, meta),
    evidence: {
      name: "explicit",
      version: parsed.version === null ? "unknown" : "explicit",
      source: resolution === undefined ? "unknown" : "derived",
      integrity: resolution?.integrity !== undefined ? "explicit" : "unknown",
      // pnpm always writes the suffix when a peer context exists, so its
      // absence is itself explicit information — not a gap in what we could
      // recover.
      peerContext: "explicit",
      // A store package belongs to no single workspace — it is shared by every
      // importer that resolved to it. Asking which one owns it is the wrong
      // question, and `unknown` is the closest honest answer the model has.
      workspace: "unknown",
      installPath: "unknown",
    },
  };

  if (resolution?.tarball !== undefined) instance.resolved = resolution.tarball;
  if (resolution?.integrity !== undefined) {
    instance.integrity = resolution.integrity;
  }
  if (peerContext !== undefined) instance.peerContext = peerContext;
  if (location !== undefined) instance.sourceLocation = location;

  return instance;
}

function toRootInstance(
  importerPath: string,
  isProjectRoot: boolean,
  location: SourceLocation | undefined,
): PackageInstance {
  const name = isProjectRoot ? "." : importerPath;
  const instance: PackageInstance = {
    id: instanceId({
      manager: "pnpm",
      name,
      version: null,
      source: "workspace",
      workspace: isProjectRoot ? undefined : importerPath,
      installPath: importerPath,
    }),
    name,
    version: null,
    source: "workspace",
    isRoot: true,
    installPath: importerPath,
    nativeKey: `importers.${importerPath}`,
    manager: "pnpm",
    nativeMetadata: { importer: importerPath },
    evidence: {
      name: "explicit",
      // An importer is a directory; the lockfile never records its version.
      version: "unknown",
      source: "explicit",
      integrity: "unknown",
      peerContext: "explicit",
      workspace: "explicit",
      installPath: "explicit",
    },
  };
  if (!isProjectRoot) instance.workspace = importerPath;
  if (location !== undefined) instance.sourceLocation = location;
  return instance;
}

function classifyPnpmSource(
  resolution: PnpmResolution | undefined,
): PackageSource {
  if (!resolution) return "unknown";
  if (resolution.type === "git" || resolution.repo !== undefined) return "git";
  if (resolution.type === "directory" || resolution.directory !== undefined) {
    return "workspace";
  }
  if (resolution.tarball !== undefined) {
    return /\/-\/[^/]+\.tgz([?#]|$)/i.test(resolution.tarball)
      ? "registry"
      : "url";
  }
  // pnpm omits the tarball URL for ordinary registry packages: the integrity
  // plus the dep path is enough to locate them.
  if (resolution.integrity !== undefined) return "registry";
  return "unknown";
}

function describeConditions(
  meta: PnpmPackageMeta | undefined,
): string | undefined {
  const parts: string[] = [];
  if (meta?.os?.length) parts.push(`os=${[...meta.os].sort().join(",")}`);
  if (meta?.cpu?.length) parts.push(`cpu=${[...meta.cpu].sort().join(",")}`);
  if (meta?.libc?.length) parts.push(`libc=${[...meta.libc].sort().join(",")}`);
  return parts.length > 0 ? parts.join(";") : undefined;
}

function pickNativeMetadata(
  depPath: string,
  parsed: ReturnType<typeof parseDepPath>,
  meta: PnpmPackageMeta | undefined,
): Record<string, unknown> {
  const metadata: Record<string, unknown> = { depPath };
  if (parsed.rawPeerSuffix !== "") {
    metadata["peerSuffix"] = parsed.rawPeerSuffix;
    metadata["peers"] = parsed.peers;
  }
  const keys = [
    "engines",
    "os",
    "cpu",
    "libc",
    "hasBin",
    "deprecated",
    "peerDependencies",
    "peerDependenciesMeta",
    "dev",
    "optional",
    "requiresBuild",
    "patched",
  ] as const;
  for (const key of keys) {
    const value = meta?.[key];
    if (value !== undefined) metadata[key] = value;
  }
  return metadata;
}

/** The same pair can be reached from two sections; keep one edge per id. */
function dedupeEdges(edges: readonly DependencyEdge[]): DependencyEdge[] {
  const byId = new Map<string, DependencyEdge>();
  for (const edge of edges) {
    if (!byId.has(edge.id)) byId.set(edge.id, edge);
  }
  return [...byId.values()];
}

function reportUnrecognizedTopLevel(
  document: YamlDocument,
  root: Record<string, unknown>,
  unrecognized: UnrecognizedSection[],
): void {
  const known = new Set([
    "lockfileVersion",
    "settings",
    "importers",
    "packages",
    "snapshots",
    "dependencies",
    "devDependencies",
    "optionalDependencies",
    "overrides",
    "patchedDependencies",
    "catalogs",
    "packageExtensionsChecksum",
    "pnpmfileChecksum",
    "neverBuiltDependencies",
    "onlyBuiltDependencies",
    "ignoredOptionalDependencies",
    "time",
  ]);
  for (const key of Object.keys(root)) {
    if (known.has(key)) continue;
    const location = document.locate([key]);
    unrecognized.push({
      path: `/${key}`,
      reason: `\`${key}\` is not a section this parser understands, so nothing was read from it.`,
      ...(location ? { sourceLocation: location } : {}),
    });
  }
}

function pnpmCapabilities(
  majorVersion: number,
  nodes: readonly PackageInstance[],
  hasImporters: boolean,
): AdapterCapabilities {
  const packages = nodes.filter((node) => !node.isRoot);
  const withIntegrity = packages.filter((node) => node.integrity !== undefined);

  return {
    roots: hasImporters ? "complete" : "partial",
    workspaces: hasImporters ? "complete" : "not-applicable",
    // Importers separate dev from prod; store packages inherit it by
    // reachability rather than stating it, except in v6 which has a `dev` flag.
    dependencyKinds: "complete",
    // Importers record the specifier; snapshots record only what a dependency
    // resolved to, not the range that was asked for.
    requestedRanges: "partial",
    resolvedVersions: "complete",
    // The whole point of pnpm's dep paths.
    peerContexts: "complete",
    optionalDependencies: "complete",
    integrity:
      packages.length === 0
        ? "unknown"
        : withIntegrity.length === packages.length
          ? "complete"
          : withIntegrity.length === 0
            ? "unknown"
            : "partial",
    // Content-addressed store plus symlinks: there is no hoisted tree to report.
    installedTopology: "not-applicable",
    // pnpm does record these, but only as applied results in v9+.
    overrides: majorVersion >= 9 ? "partial" : "unknown",
    patches: majorVersion >= 6 ? "partial" : "unknown",
    directDependencies: hasImporters ? "complete" : "partial",
    productionClassification: "complete",
  };
}
