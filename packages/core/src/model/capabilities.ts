/**
 * How well an adapter can recover one category of information from its format.
 *
 * `unknown` and `not-applicable` are deliberately different answers:
 *  - `unknown` — the data could exist but this file does not carry it. Supply a
 *    `package.json` and it may become recoverable.
 *  - `not-applicable` — the concept does not exist for this manager at all.
 *    pnpm has no hoisted topology to report; asking for one is a category error.
 *
 * Collapsing those two into "no" is how a tool ends up implying a project has no
 * peer conflicts when it simply cannot see them.
 */
export type CapabilityCoverage =
  | "complete"
  | "partial"
  | "unknown"
  | "not-applicable";

/**
 * What an adapter promises about its output. Shown to the user on the report
 * card before they draw any conclusions from the graph.
 */
export interface AdapterCapabilities {
  /** Entry points of the project can be identified. */
  roots: CapabilityCoverage;
  workspaces: CapabilityCoverage;
  /** dependency vs devDependency vs peer vs optional can be told apart. */
  dependencyKinds: CapabilityCoverage;
  /** The semver range the dependent asked for is recorded. */
  requestedRanges: CapabilityCoverage;
  resolvedVersions: CapabilityCoverage;
  peerContexts: CapabilityCoverage;
  optionalDependencies: CapabilityCoverage;
  integrity: CapabilityCoverage;
  /** Physical on-disk layout, i.e. what ends up in which `node_modules`. */
  installedTopology: CapabilityCoverage;
  overrides: CapabilityCoverage;
  patches: CapabilityCoverage;
  directDependencies: CapabilityCoverage;
  productionClassification: CapabilityCoverage;
}

export const CAPABILITY_LABELS: Record<
  keyof AdapterCapabilities,
  { label: string; description: string }
> = {
  roots: {
    label: "Roots",
    description: "Which packages are the project's entry points",
  },
  workspaces: {
    label: "Workspaces",
    description: "Which workspace each package belongs to",
  },
  dependencyKinds: {
    label: "Dependency kinds",
    description: "Telling dependency, dev, peer and optional apart",
  },
  requestedRanges: {
    label: "Requested ranges",
    description: "The version range each dependent asked for",
  },
  resolvedVersions: {
    label: "Resolved versions",
    description: "The exact version that was installed",
  },
  peerContexts: {
    label: "Peer contexts",
    description: "Which peer set each instance was built against",
  },
  optionalDependencies: {
    label: "Optional dependencies",
    description: "Which dependencies are allowed to fail to install",
  },
  integrity: {
    label: "Integrity",
    description: "Cryptographic hashes for the downloaded artifacts",
  },
  installedTopology: {
    label: "Physical topology",
    description: "Where each package physically lands on disk",
  },
  overrides: {
    label: "Overrides",
    description: "Resolutions forced by the project",
  },
  patches: {
    label: "Patches",
    description: "Packages whose code was modified after download",
  },
  directDependencies: {
    label: "Direct dependencies",
    description: "Which packages the project declares itself",
  },
  productionClassification: {
    label: "Production / development",
    description: "Whether a package reaches a production install",
  },
};

/** Every category `unknown`. A starting point adapters narrow down, so that a
 * new capability defaults to honest rather than to optimistic. */
export const UNKNOWN_CAPABILITIES: AdapterCapabilities = {
  roots: "unknown",
  workspaces: "unknown",
  dependencyKinds: "unknown",
  requestedRanges: "unknown",
  resolvedVersions: "unknown",
  peerContexts: "unknown",
  optionalDependencies: "unknown",
  integrity: "unknown",
  installedTopology: "unknown",
  overrides: "unknown",
  patches: "unknown",
  directDependencies: "unknown",
  productionClassification: "unknown",
};
