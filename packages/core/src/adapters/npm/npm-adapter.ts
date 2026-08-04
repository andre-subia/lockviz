import type { ParseContext } from "../../model/adapter.js";
import type {
  AdapterCapabilities,
  CapabilityCoverage,
} from "../../model/capabilities.js";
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
import { JsonDocument } from "../../source/json-document.js";
import { SourceFile } from "../../source/source-file.js";
import { classifySource } from "../shared/source-kind.js";
import { nameFromInstallPath, resolveInstallPath } from "./resolution.js";

export const NPM_ADAPTER_ID = "npm";
export const NPM_ADAPTER_VERSION = "1.0.0";

/** The manifest sections npm records per package, and the edge kind each one
 * produces. Order is fixed so output stays deterministic. */
const DEPENDENCY_SECTIONS: readonly [string, DependencyKind][] = [
  ["dependencies", "dependency"],
  ["devDependencies", "devDependency"],
  ["optionalDependencies", "optionalDependency"],
  ["peerDependencies", "peerDependency"],
];

/** Keys under `packages` that npm treats as metadata rather than a package. */
interface NpmPackageEntry {
  name?: string;
  version?: string;
  resolved?: string;
  integrity?: string;
  link?: boolean;
  dev?: boolean;
  optional?: boolean;
  devOptional?: boolean;
  peer?: boolean;
  extraneous?: boolean;
  inBundle?: boolean;
  hasInstallScript?: boolean;
  license?: string;
  engines?: unknown;
  os?: string[];
  cpu?: string[];
  bin?: unknown;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  workspaces?: string[];
}

interface ParsedEntry {
  path: string;
  entry: NpmPackageEntry;
  instance: PackageInstance;
}

/**
 * Parses `package-lock.json` and `npm-shrinkwrap.json`, v1 through v3.
 *
 * The v2/v3 `packages` map is the physical install tree, which makes npm the
 * only format that can answer "what actually lands in which `node_modules`".
 * What it does *not* record is which package satisfies which dependency, so
 * edges are reconstructed by replaying npm's resolution algorithm — see
 * `resolution.ts`.
 */
export async function parseNpmLockfile(
  input: Uint8Array,
  context?: ParseContext,
): Promise<NormalizedDependencyGraph> {
  const filename = context?.filename ?? "package-lock.json";
  const source = SourceFile.fromBytes(input, filename);
  const document = new JsonDocument(source);

  const warnings: ParseWarning[] = [];
  const unrecognized: UnrecognizedSection[] = [];

  // Any syntax error is fatal, not a warning. `jsonc-parser` recovers from a
  // truncated file and hands back a partial tree — which would produce a small,
  // plausible-looking graph that silently omits most of the project. An error
  // the user can see beats a graph they cannot trust.
  if (document.failed || document.errors.length > 0) {
    throw new Error(
      `${filename} could not be parsed as JSON. ${document.describeErrors().join(" ")}`,
    );
  }

  const root = document.value() as Record<string, unknown> | undefined;
  const lockfileVersion = Number(root?.["lockfileVersion"] ?? 0);

  const parsed =
    lockfileVersion >= 2 || root?.["packages"] !== undefined
      ? parsePackagesMap(document, warnings)
      : parseV1Tree(document, warnings);

  const edges = buildEdges(parsed, warnings);

  const nodes = parsed.map((item) => item.instance);
  const roots = parsed
    .filter((item) => item.instance.isRoot)
    .map((item) => item.instance.id)
    .sort();

  const workspaces = [
    ...new Set(
      parsed
        .map((item) => item.instance.workspace)
        .filter((name): name is string => name !== undefined),
    ),
  ].sort();

  reportUnrecognizedTopLevel(document, root, unrecognized);

  return {
    provenance: {
      filename,
      sourceHash: await sha256Hex(input),
      sourceBytes: input.byteLength,
      format: "npm",
      formatVersion: String(lockfileVersion),
      manager: "npm",
      adapterId: NPM_ADAPTER_ID,
      adapterVersion: NPM_ADAPTER_VERSION,
    },
    capabilities: npmCapabilities(lockfileVersion, parsed),
    nodes: nodes.sort((a, b) => a.id.localeCompare(b.id)),
    edges: edges.sort((a, b) => a.id.localeCompare(b.id)),
    roots,
    workspaces,
    unrecognized,
    warnings,
  };
}

/** v2 and v3: `packages` is keyed by install path, which *is* the topology. */
function parsePackagesMap(
  document: JsonDocument,
  warnings: ParseWarning[],
): ParsedEntry[] {
  const parsed: ParsedEntry[] = [];

  for (const path of document.keysAt(["packages"])) {
    const entry = document.valueAt(["packages", path]) as NpmPackageEntry;
    if (entry === undefined || entry === null) continue;

    const location = document.locate(["packages", path]);
    const isNodeModules =
      path.startsWith("node_modules/") || path.includes("/node_modules/");

    // A non-`node_modules` key is a workspace directory. The root is `""`.
    const isRoot = path === "" || !isNodeModules;
    const name = entry.name ?? nameFromInstallPath(path);

    if (name === null || name === undefined) {
      warnings.push({
        code: "npm-unnamed-entry",
        message: `The entry at \`${path}\` has no name and no resolvable install path, so it was skipped.`,
        ...(location ? { sourceLocation: location } : {}),
      });
      continue;
    }

    parsed.push({
      path,
      entry,
      instance: toInstance(path, name, entry, isRoot, location),
    });
  }

  return parsed;
}

/** v1: a nested `dependencies` tree, where nesting *is* the parent relation. */
function parseV1Tree(
  document: JsonDocument,
  warnings: ParseWarning[],
): ParsedEntry[] {
  const parsed: ParsedEntry[] = [];
  const rootValue = document.value() as Record<string, unknown>;

  const rootName =
    typeof rootValue["name"] === "string" ? rootValue["name"] : "";
  const rootVersion =
    typeof rootValue["version"] === "string" ? rootValue["version"] : null;

  const rootEntry: NpmPackageEntry = {};
  if (rootVersion !== null) rootEntry.version = rootVersion;

  parsed.push({
    path: "",
    entry: rootEntry,
    instance: toInstance("", rootName, rootEntry, true, document.locate([])),
  });

  const walk = (jsonPath: (string | number)[], installPrefix: string): void => {
    for (const name of document.keysAt(jsonPath)) {
      const entryPath = [...jsonPath, name];
      const entry = document.valueAt(entryPath) as NpmPackageEntry & {
        requires?: Record<string, string>;
      };
      if (!entry) continue;

      const installPath =
        installPrefix === ""
          ? `node_modules/${name}`
          : `${installPrefix}/node_modules/${name}`;

      // v1 stores the requested ranges under `requires`, not `dependencies` —
      // `dependencies` is the nested tree of children.
      const normalized: NpmPackageEntry = {
        ...entry,
        dependencies: entry.requires ?? {},
      };

      parsed.push({
        path: installPath,
        entry: normalized,
        instance: toInstance(
          installPath,
          name,
          entry,
          false,
          document.locate(entryPath),
        ),
      });

      if (entry.dependencies !== undefined) {
        walk([...entryPath, "dependencies"], installPath);
      }
    }
  };

  if (rootValue["dependencies"] !== undefined) {
    walk(["dependencies"], "");
  } else {
    warnings.push({
      code: "npm-v1-empty",
      message:
        "The lockfile has no `dependencies` tree, so no packages were found.",
    });
  }

  // The root's own ranges live in each child's `requires`, which v1 does not
  // record for the root itself. Reconstruct them from the top-level children.
  rootEntry.dependencies = Object.fromEntries(
    parsed
      .filter(
        (item) =>
          item.path.split("/node_modules/").length === 1 && item.path !== "",
      )
      .map((item) => [
        item.instance.name,
        item.instance.version === null ? "*" : `^${item.instance.version}`,
      ]),
  );

  return parsed;
}

function toInstance(
  path: string,
  name: string,
  entry: NpmPackageEntry,
  isRoot: boolean,
  location: SourceLocation | undefined,
): PackageInstance {
  const source: PackageSource = entry.link
    ? "workspace"
    : isRoot && path !== ""
      ? "workspace"
      : classifySource(entry.resolved);

  const version = entry.version ?? null;
  const conditions = describeConditions(entry);

  const discriminator = {
    manager: "npm" as const,
    name,
    version,
    source,
    resolved: entry.resolved,
    integrity: entry.integrity,
    // npm builds one copy per install path, not one per peer set. Peer contexts
    // are not a concept this format expresses at all.
    peerContext: undefined,
    workspace: isRoot && path !== "" ? path : undefined,
    installPath: path,
    patch: undefined,
    conditions,
  };

  const instance: PackageInstance = {
    id: instanceId(discriminator),
    name,
    version,
    source,
    isRoot,
    installPath: path,
    nativeKey: path,
    manager: "npm",
    nativeMetadata: pickNativeMetadata(entry),
    evidence: {
      name: entry.name !== undefined ? "explicit" : "derived",
      version: version === null ? "unknown" : "explicit",
      source:
        entry.resolved !== undefined || entry.link === true
          ? "explicit"
          : "derived",
      integrity: entry.integrity !== undefined ? "explicit" : "unknown",
      // Not "unknown": the format definitively has no peer contexts, which is a
      // different statement from "we could not find them".
      peerContext: "unknown",
      workspace: isRoot && path !== "" ? "explicit" : "unknown",
      installPath: "explicit",
    },
  };

  if (entry.resolved !== undefined) instance.resolved = entry.resolved;
  if (entry.integrity !== undefined) instance.integrity = entry.integrity;
  if (isRoot && path !== "") instance.workspace = path;
  if (location !== undefined) instance.sourceLocation = location;

  return instance;
}

/** Platform constraints, normalized so they can take part in instance identity. */
function describeConditions(entry: NpmPackageEntry): string | undefined {
  const parts: string[] = [];
  if (entry.os?.length) parts.push(`os=${[...entry.os].sort().join(",")}`);
  if (entry.cpu?.length) parts.push(`cpu=${[...entry.cpu].sort().join(",")}`);
  return parts.length > 0 ? parts.join(";") : undefined;
}

/** npm-specific detail the common model has no field for. Never dropped. */
function pickNativeMetadata(entry: NpmPackageEntry): Record<string, unknown> {
  const metadata: Record<string, unknown> = {};
  const keys = [
    "dev",
    "optional",
    "devOptional",
    "peer",
    "extraneous",
    "inBundle",
    "hasInstallScript",
    "link",
    "license",
    "engines",
    "os",
    "cpu",
    "bin",
    "workspaces",
    "peerDependenciesMeta",
  ] as const;
  for (const key of keys) {
    const value = entry[key];
    if (value !== undefined) metadata[key] = value;
  }
  return metadata;
}

function buildEdges(
  parsed: readonly ParsedEntry[],
  warnings: ParseWarning[],
): DependencyEdge[] {
  const byPath = new Map(parsed.map((item) => [item.path, item]));

  // `link: true` entries are symlinks into a workspace directory. Requests that
  // land on one must continue to the real package, or every workspace edge
  // would dead-end at the symlink.
  const linkTargets = new Map<string, string>();
  for (const item of parsed) {
    if (item.entry.link === true && typeof item.entry.resolved === "string") {
      linkTargets.set(item.path, item.entry.resolved);
    }
  }

  const exists = (path: string) => byPath.has(path);
  const edges: DependencyEdge[] = [];

  for (const item of parsed) {
    for (const [section, kind] of DEPENDENCY_SECTIONS) {
      const requests = item.entry[section as keyof NpmPackageEntry] as
        | Record<string, string>
        | undefined;
      if (!requests) continue;

      for (const [name, range] of Object.entries(requests).sort(([a], [b]) =>
        a.localeCompare(b),
      )) {
        const resolvedPath = resolveInstallPath(item.path, name, exists);

        if (resolvedPath === null) {
          // Optional dependencies skipped for this platform are expected to be
          // missing; anything else is worth telling the user about.
          if (kind !== "optionalDependency" && kind !== "peerDependency") {
            warnings.push({
              code: "npm-unresolved-dependency",
              message: `\`${item.path || "the project root"}\` requires \`${name}@${range}\`, but no matching package is present in the tree.`,
              ...(item.instance.sourceLocation
                ? { sourceLocation: item.instance.sourceLocation }
                : {}),
            });
          }
          continue;
        }

        const finalPath = linkTargets.get(resolvedPath) ?? resolvedPath;
        const target = byPath.get(finalPath);
        if (!target) continue;

        const optional =
          kind === "optionalDependency" ||
          item.entry.peerDependenciesMeta?.[name]?.optional === true;

        const edge: DependencyEdge = {
          id: edgeId(item.instance.id, target.instance.id, kind, range),
          from: item.instance.id,
          to: target.instance.id,
          kind,
          requestedRange: range,
          // The relationship and its range are stated in the file; which
          // instance satisfies it is reconstructed by npm's lookup rules.
          evidence: "derived",
          nativeMetadata: {
            resolvedVia: "rule:npm-nm-resolution",
            resolvedInstallPath: finalPath,
            ...(resolvedPath !== finalPath
              ? { throughLink: resolvedPath }
              : {}),
          },
        };
        if (optional) edge.optional = true;
        if (item.instance.sourceLocation) {
          edge.sourceLocation = item.instance.sourceLocation;
        }

        edges.push(edge);
      }
    }
  }

  return edges;
}

function reportUnrecognizedTopLevel(
  document: JsonDocument,
  root: Record<string, unknown> | undefined,
  unrecognized: UnrecognizedSection[],
): void {
  if (!root) return;
  const known = new Set([
    "name",
    "version",
    "lockfileVersion",
    "requires",
    "packages",
    "dependencies",
  ]);
  for (const key of Object.keys(root)) {
    if (known.has(key) || key.startsWith("_")) continue;
    const location = document.locate([key]);
    unrecognized.push({
      path: `/${key}`,
      reason: `\`${key}\` is not a section this parser understands, so nothing was read from it.`,
      ...(location ? { sourceLocation: location } : {}),
    });
  }
}

function npmCapabilities(
  lockfileVersion: number,
  parsed: readonly ParsedEntry[],
): AdapterCapabilities {
  const installable = parsed.filter(
    (item) => !item.instance.isRoot && item.entry.link !== true,
  );
  const withIntegrity = installable.filter(
    (item) => item.instance.integrity !== undefined,
  );

  const integrity: CapabilityCoverage =
    installable.length === 0
      ? "unknown"
      : withIntegrity.length === installable.length
        ? "complete"
        : withIntegrity.length === 0
          ? "unknown"
          : "partial";

  const hasWorkspaces = parsed.some(
    (item) => item.instance.workspace !== undefined,
  );

  return {
    roots: "complete",
    workspaces: hasWorkspaces
      ? "complete"
      : lockfileVersion >= 2
        ? "complete"
        : "not-applicable",
    // v1 records only `requires`, which does not distinguish dev from prod for
    // transitive packages.
    dependencyKinds: lockfileVersion >= 2 ? "complete" : "partial",
    requestedRanges: "complete",
    resolvedVersions: "complete",
    // npm installs one copy per path, never one per peer set. This is not a gap
    // in the parser; the concept does not exist for npm.
    peerContexts: "not-applicable",
    optionalDependencies: lockfileVersion >= 2 ? "complete" : "partial",
    integrity,
    // The `packages` map *is* the physical tree — npm's real advantage.
    installedTopology: lockfileVersion >= 2 ? "complete" : "partial",
    // A lockfile records the result of applying overrides, never the overrides
    // themselves. Reading package.json would be required.
    overrides: "unknown",
    patches: "not-applicable",
    directDependencies: lockfileVersion >= 2 ? "complete" : "partial",
    productionClassification: lockfileVersion >= 2 ? "complete" : "unknown",
  };
}
