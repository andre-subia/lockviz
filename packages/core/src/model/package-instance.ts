import type { EvidenceLevel, SourceLocation } from "./evidence.js";

/** Which package manager produced the lockfile an instance came from. */
export type Manager = "npm" | "pnpm" | "yarn" | "bun";

/**
 * Where the package's bytes come from. This matters more than it looks: a `git`
 * or `url` dependency reaching production is a supply-chain fact worth
 * surfacing, and `patch` means the installed code is not what the registry
 * publishes.
 */
export type PackageSource =
  | "registry"
  | "workspace"
  | "git"
  | "file"
  | "url"
  | "patch"
  | "unknown";

/** Per-field evidence for a `PackageInstance`. Every field is required, so a
 * new field cannot be added without deciding how well it is known. */
export interface PackageInstanceEvidence {
  name: EvidenceLevel;
  version: EvidenceLevel;
  source: EvidenceLevel;
  integrity: EvidenceLevel;
  peerContext: EvidenceLevel;
  workspace: EvidenceLevel;
  installPath: EvidenceLevel;
}

/**
 * One resolved package **instance** — not a package, and not a `name@version`.
 *
 * The distinction is the point of the whole model. `vite@6.0.0` resolved against
 * `@types/node@20` and `vite@6.0.0` resolved against `@types/node@22` are two
 * instances with two ids. Collapsing them loses the exact information someone
 * debugging a peer conflict came here to find.
 *
 * See `identity.ts` for the discriminator tuple that decides when two instances
 * are the same.
 */
export interface PackageInstance {
  /** Deterministic hash of the discriminator tuple. Stable across runs. */
  id: string;

  name: string;
  /** `null` when the lockfile genuinely does not state one (some link and
   * workspace entries). Never a placeholder string. */
  version: string | null;

  source: PackageSource;
  /** Resolution target: a tarball URL, a git ref, a file path. */
  resolved?: string;
  integrity?: string;

  /**
   * The peer dependency set this instance was built against, normalized to a
   * canonical string. Present for pnpm peer suffixes and Yarn virtual locators.
   * `undefined` means the format does not express peer contexts at all — which
   * is different from "this instance has no peers".
   */
  peerContext?: string;
  /** Workspace / importer this instance belongs to, when the format says so. */
  workspace?: string;
  /** Physical path on disk, e.g. `node_modules/a/node_modules/b`. Only npm and
   * partly Bun can provide this; pnpm and Yarn PnP have no such topology. */
  installPath?: string;

  /** True when this instance is a declared entry point of the project (the root
   * manifest or a workspace), as opposed to something pulled in transitively. */
  isRoot: boolean;

  /** The exact key this came from in the native file, used by `traceSource`. */
  nativeKey: string;
  manager: Manager;

  /** Everything the common model has no field for. Never dropped, never
   * flattened — this is what makes normalization lossless. */
  nativeMetadata: Record<string, unknown>;

  evidence: PackageInstanceEvidence;
  sourceLocation?: SourceLocation;
}
