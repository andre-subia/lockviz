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
import type { PackageInstance } from "../../model/package-instance.js";
import { sha256Hex } from "../../source/hash.js";
import { JsonDocument } from "../../source/json-document.js";
import { SourceFile } from "../../source/source-file.js";
import { classifySource } from "../shared/source-kind.js";

export const BUN_ADAPTER_ID = "bun-text";
export const BUN_ADAPTER_VERSION = "1.0.0";

/** The exact bytes every `bun.lockb` starts with. */
export const BUN_BINARY_MAGIC = "#!/usr/bin/env bun\nbun-lockfile-format-v0\n";

const WORKSPACE_SECTIONS: readonly [string, DependencyKind][] = [
  ["dependencies", "dependency"],
  ["devDependencies", "devDependency"],
  ["optionalDependencies", "optionalDependency"],
  ["peerDependencies", "peerDependency"],
];

/**
 * Bun stores each package as a tuple rather than an object:
 * `[ "name@version", registryUrl, metadata, integrity ]`.
 */
type BunPackageTuple = [string, string, BunPackageMeta, string?];

interface BunPackageMeta {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalPeers?: string[];
  bin?: unknown;
  os?: string | string[];
  cpu?: string | string[];
}

interface BunWorkspace {
  name?: string;
  version?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

/**
 * Raised when the input is a `bun.lockb`.
 *
 * The binary format is deliberately not parsed. Its layout is an internal
 * implementation detail that has changed between Bun releases without notice,
 * and a parser that guesses at it would produce a confidently wrong graph — the
 * worst possible outcome for a tool whose entire premise is trustworthiness.
 *
 * The message tells the user exactly how to get a file lockviz can read.
 */
export class BunBinaryLockfileError extends Error {
  readonly conversionCommand = "bun install --save-text-lockfile";

  constructor() {
    super(
      "This is a binary bun.lockb. Its layout is a Bun implementation detail, so lockviz does not guess at it. Run `bun install --save-text-lockfile` to generate a bun.lock, which lockviz reads fully.",
    );
    this.name = "BunBinaryLockfileError";
  }
}

/** True when the bytes carry the `bun.lockb` magic header. */
export function isBunBinaryLockfile(input: Uint8Array): boolean {
  if (input.byteLength < BUN_BINARY_MAGIC.length) return false;
  const header = new TextDecoder("utf-8", { fatal: false }).decode(
    input.subarray(0, BUN_BINARY_MAGIC.length),
  );
  return header === BUN_BINARY_MAGIC;
}

/**
 * Parses Bun's text lockfile, `bun.lock`.
 *
 * The file is JSONC, not JSON — Bun writes trailing commas — so it needs a
 * tolerant parser. Nested resolutions are expressed by a `parent/child` key,
 * which is how Bun records a package that could not be hoisted.
 */
export async function parseBunLockfile(
  input: Uint8Array,
  context?: ParseContext,
): Promise<NormalizedDependencyGraph> {
  if (isBunBinaryLockfile(input)) throw new BunBinaryLockfileError();

  const filename = context?.filename ?? "bun.lock";
  const source = SourceFile.fromBytes(input, filename);
  const document = new JsonDocument(source, { allowTrailingComma: true });

  if (document.failed || document.errors.length > 0) {
    throw new Error(
      `${filename} could not be parsed. ${document.describeErrors().join(" ")}`,
    );
  }

  const warnings: ParseWarning[] = [];
  const unrecognized: UnrecognizedSection[] = [];

  const root = (document.value() ?? {}) as Record<string, unknown>;
  const formatVersion = String(root["lockfileVersion"] ?? "");

  const nodes: PackageInstance[] = [];
  const edges: DependencyEdge[] = [];

  // ---- packages --------------------------------------------------------

  const byKey = new Map<string, PackageInstance>();
  const metaByKey = new Map<string, BunPackageMeta>();

  for (const key of document.keysAt(["packages"])) {
    const tuple = document.valueAt(["packages", key]) as
      | BunPackageTuple
      | undefined;
    if (!Array.isArray(tuple) || typeof tuple[0] !== "string") {
      warnings.push({
        code: "bun-unexpected-package-shape",
        message: `The entry for \`${key}\` is not a [name@version, registry, meta, integrity] tuple, so it was skipped.`,
      });
      continue;
    }

    const [descriptor, registry, meta, integrity] = tuple;
    const { name, version } = splitNameVersion(descriptor);
    if (name === "") continue;

    const instance = toInstance(
      key,
      name,
      version,
      registry,
      integrity,
      meta ?? {},
      document.locate(["packages", key]),
    );
    nodes.push(instance);
    byKey.set(key, instance);
    metaByKey.set(key, meta ?? {});
  }

  // ---- workspaces (the roots) -----------------------------------------

  const roots: string[] = [];
  const workspaces: string[] = [];

  for (const workspacePath of document.keysAt(["workspaces"])) {
    const workspace = document.valueAt(["workspaces", workspacePath]) as
      | BunWorkspace
      | undefined;
    if (!workspace) continue;

    const isProjectRoot = workspacePath === "";
    const rootInstance = toWorkspaceInstance(
      workspacePath,
      workspace,
      document.locate(["workspaces", workspacePath]),
    );
    nodes.push(rootInstance);
    roots.push(rootInstance.id);
    if (!isProjectRoot) workspaces.push(workspacePath);

    for (const [section, kind] of WORKSPACE_SECTIONS) {
      const requests = workspace[section as "dependencies"];
      if (!requests) continue;

      for (const [name, range] of Object.entries(requests).sort(([a], [b]) =>
        a.localeCompare(b),
      )) {
        const target = resolveFrom("", name, byKey);
        if (!target) {
          warnings.push({
            code: "bun-unresolved-dependency",
            message: `\`${workspacePath || "the project root"}\` depends on \`${name}@${range}\`, but no package entry matches it.`,
          });
          continue;
        }

        const edge: DependencyEdge = {
          id: edgeId(rootInstance.id, target.instance.id, kind, range),
          from: rootInstance.id,
          to: target.instance.id,
          kind,
          requestedRange: range,
          evidence: "derived",
          nativeMetadata: {
            resolvedVia: "rule:bun-nested-resolution",
            resolvedKey: target.key,
          },
        };
        if (kind === "optionalDependency") edge.optional = true;
        const location = document.locate([
          "workspaces",
          workspacePath,
          section,
          name,
        ]);
        if (location) edge.sourceLocation = location;

        edges.push(edge);
      }
    }
  }

  // ---- edges between packages -----------------------------------------

  for (const [key, instance] of byKey) {
    const meta = metaByKey.get(key) ?? {};
    for (const [section, kind] of WORKSPACE_SECTIONS) {
      const requests = meta[section as "dependencies"];
      if (!requests) continue;

      for (const [name, range] of Object.entries(requests).sort(([a], [b]) =>
        a.localeCompare(b),
      )) {
        const target = resolveFrom(key, name, byKey);
        if (!target) {
          if (kind !== "peerDependency" && kind !== "optionalDependency") {
            warnings.push({
              code: "bun-unresolved-dependency",
              message: `\`${key}\` depends on \`${name}@${range}\`, but no package entry matches it.`,
            });
          }
          continue;
        }

        const edge: DependencyEdge = {
          id: edgeId(instance.id, target.instance.id, kind, range),
          from: instance.id,
          to: target.instance.id,
          kind,
          requestedRange: range,
          evidence: "derived",
          nativeMetadata: {
            resolvedVia: "rule:bun-nested-resolution",
            resolvedKey: target.key,
          },
        };
        if (
          kind === "optionalDependency" ||
          meta.optionalPeers?.includes(name) === true
        ) {
          edge.optional = true;
        }
        const location = document.locate(["packages", key]);
        if (location) edge.sourceLocation = location;

        edges.push(edge);
      }
    }
  }

  for (const key of Object.keys(root)) {
    if (
      [
        "lockfileVersion",
        "workspaces",
        "packages",
        "patchedDependencies",
        "overrides",
        "trustedDependencies",
      ].includes(key)
    ) {
      continue;
    }
    const location = document.locate([key]);
    unrecognized.push({
      path: `/${key}`,
      reason: `\`${key}\` is not a section this parser understands, so nothing was read from it.`,
      ...(location ? { sourceLocation: location } : {}),
    });
  }

  return {
    provenance: {
      filename,
      sourceHash: await sha256Hex(input),
      sourceBytes: input.byteLength,
      format: "bun-text",
      formatVersion,
      manager: "bun",
      adapterId: BUN_ADAPTER_ID,
      adapterVersion: BUN_ADAPTER_VERSION,
    },
    capabilities: bunCapabilities(nodes, workspaces.length > 0),
    nodes: nodes.sort((a, b) => a.id.localeCompare(b.id)),
    edges: edges.sort((a, b) => a.id.localeCompare(b.id)),
    roots: roots.sort(),
    workspaces: workspaces.sort(),
    unrecognized,
    warnings,
  };
}

/**
 * Finds the entry that satisfies `name` from `fromKey`.
 *
 * Bun keys a non-hoisted package as `parent/child`, so resolution walks up the
 * key path the same way npm walks up `node_modules` — nearest first, falling
 * back to the hoisted top-level entry.
 */
function resolveFrom(
  fromKey: string,
  name: string,
  byKey: Map<string, PackageInstance>,
): { key: string; instance: PackageInstance } | undefined {
  let prefix = fromKey;
  for (;;) {
    const candidate = prefix === "" ? name : `${prefix}/${name}`;
    const instance = byKey.get(candidate);
    if (instance) return { key: candidate, instance };
    if (prefix === "") return undefined;
    const slash = prefix.lastIndexOf("/");
    prefix = slash === -1 ? "" : prefix.slice(0, slash);
  }
}

function splitNameVersion(descriptor: string): {
  name: string;
  version: string | null;
} {
  const at = descriptor.lastIndexOf("@");
  if (at <= 0) return { name: descriptor, version: null };
  return { name: descriptor.slice(0, at), version: descriptor.slice(at + 1) };
}

function toInstance(
  key: string,
  name: string,
  version: string | null,
  registry: string,
  integrity: string | undefined,
  meta: BunPackageMeta,
  location: SourceLocation | undefined,
): PackageInstance {
  // Bun writes an empty registry string for the default npm registry.
  const resolved = registry === "" ? undefined : registry;
  const source =
    resolved === undefined && integrity !== undefined
      ? "registry"
      : classifySource(resolved);

  const conditions = describeConditions(meta);
  const nested = key.includes("/") && !key.startsWith("@");

  const instance: PackageInstance = {
    id: instanceId({
      manager: "bun",
      name,
      version,
      source,
      resolved,
      integrity,
      // Bun installs one copy per key, not one per peer set.
      peerContext: undefined,
      workspace: undefined,
      // The key is the closest thing to a physical path Bun records, but it is
      // a resolution key rather than a directory.
      installPath: nested ? key : undefined,
      conditions,
    }),
    name,
    version,
    source,
    isRoot: false,
    nativeKey: key,
    manager: "bun",
    nativeMetadata: {
      key,
      ...(registry !== "" ? { registry } : {}),
      ...(meta.bin !== undefined ? { bin: meta.bin } : {}),
      ...(meta.os !== undefined ? { os: meta.os } : {}),
      ...(meta.cpu !== undefined ? { cpu: meta.cpu } : {}),
      ...(meta.optionalPeers !== undefined
        ? { optionalPeers: meta.optionalPeers }
        : {}),
      ...(meta.peerDependencies !== undefined
        ? { peerDependencies: meta.peerDependencies }
        : {}),
    },
    evidence: {
      name: "explicit",
      version: version === null ? "unknown" : "explicit",
      source: resolved !== undefined ? "explicit" : "derived",
      integrity: integrity !== undefined ? "explicit" : "unknown",
      // The format has no way to express a peer context.
      peerContext: "unknown",
      workspace: "unknown",
      installPath: nested ? "derived" : "unknown",
    },
  };

  if (resolved !== undefined) instance.resolved = resolved;
  if (integrity !== undefined) instance.integrity = integrity;
  if (nested) instance.installPath = key;
  if (location !== undefined) instance.sourceLocation = location;

  return instance;
}

function toWorkspaceInstance(
  path: string,
  workspace: BunWorkspace,
  location: SourceLocation | undefined,
): PackageInstance {
  const name = workspace.name ?? (path === "" ? "." : path);
  const version = workspace.version ?? null;

  const instance: PackageInstance = {
    id: instanceId({
      manager: "bun",
      name,
      version,
      source: "workspace",
      workspace: path === "" ? undefined : path,
      installPath: path === "" ? "." : path,
    }),
    name,
    version,
    source: "workspace",
    isRoot: true,
    installPath: path === "" ? "." : path,
    nativeKey: `workspaces.${path}`,
    manager: "bun",
    nativeMetadata: { workspacePath: path },
    evidence: {
      name: workspace.name !== undefined ? "explicit" : "derived",
      version: version === null ? "unknown" : "explicit",
      source: "explicit",
      integrity: "unknown",
      peerContext: "unknown",
      workspace: "explicit",
      installPath: "explicit",
    },
  };

  if (path !== "") instance.workspace = path;
  if (location !== undefined) instance.sourceLocation = location;

  return instance;
}

function describeConditions(meta: BunPackageMeta): string | undefined {
  const parts: string[] = [];
  const normalize = (value: string | string[] | undefined) =>
    value === undefined
      ? undefined
      : (Array.isArray(value) ? [...value] : [value]).sort().join(",");

  const os = normalize(meta.os);
  const cpu = normalize(meta.cpu);
  if (os !== undefined) parts.push(`os=${os}`);
  if (cpu !== undefined) parts.push(`cpu=${cpu}`);
  return parts.length > 0 ? parts.join(";") : undefined;
}

function bunCapabilities(
  nodes: readonly PackageInstance[],
  hasWorkspaces: boolean,
): AdapterCapabilities {
  const installable = nodes.filter((node) => !node.isRoot);
  const withIntegrity = installable.filter(
    (node) => node.integrity !== undefined,
  );

  return {
    roots: "complete",
    workspaces: hasWorkspaces ? "complete" : "not-applicable",
    dependencyKinds: "complete",
    requestedRanges: "complete",
    resolvedVersions: "complete",
    // Bun installs one copy per resolution key, never one per peer set.
    peerContexts: "not-applicable",
    optionalDependencies: "complete",
    integrity:
      installable.length === 0
        ? "unknown"
        : withIntegrity.length === installable.length
          ? "complete"
          : withIntegrity.length === 0
            ? "unknown"
            : "partial",
    // Nested keys reveal what could not be hoisted, but not the directory
    // layout, and not whether the install was hoisted or isolated.
    installedTopology: "partial",
    overrides: "unknown",
    patches: "partial",
    directDependencies: "complete",
    productionClassification: "complete",
  };
}
