/**
 * pnpm dependency paths.
 *
 * A dep path is the key pnpm uses for a resolved package, and it encodes more
 * than `name@version`: the parenthesised suffix is the **peer context** — the
 * exact peer set the package was resolved against.
 *
 * ```
 * vite@6.0.0(typescript@5.9.3)
 * react-modal@3.16.1(react-dom@18.3.1(react@18.3.1))(react@18.3.1)
 * /vite@6.0.0(typescript@5.9.3)          v6, leading slash
 * /vite/6.0.0_typescript@5.9.3           v5, slash and underscore
 * ```
 *
 * Suffixes nest, so stripping from the first `(` or splitting on `)(` both
 * produce wrong answers on the second example. The parser below scans with a
 * depth counter instead.
 *
 * Getting this right is what keeps two builds of one package apart. Merging them
 * loses the precise fact a peer-conflict investigation is looking for.
 */

export interface ParsedDepPath {
  name: string;
  version: string | null;
  /** Top-level peers, in the order written. Nested suffixes stay intact. */
  peers: ParsedPeer[];
  /** The raw suffix as written, e.g. `(react@18.3.1)`. Empty when absent. */
  rawPeerSuffix: string;
  /** True when the format expresses peer contexts and this path carries one. */
  hasPeerContext: boolean;
}

export interface ParsedPeer {
  name: string;
  /** Version including any nested peer suffix, e.g. `18.3.1(react@18.3.1)`. */
  version: string;
}

/**
 * Splits `name@version` where the name may be scoped.
 *
 * The separator is the last `@` that is not at position 0 — `@scope/pkg@1.0.0`
 * has two, and only the second one separates.
 */
export function splitNameVersion(text: string): {
  name: string;
  version: string | null;
} {
  const at = text.lastIndexOf("@");
  if (at <= 0) return { name: text, version: null };
  return { name: text.slice(0, at), version: text.slice(at + 1) };
}

/**
 * Splits a suffix into its top-level `(...)` groups.
 *
 * Depth-aware, so `(react-dom@18.3.1(react@18.3.1))(react@18.3.1)` yields two
 * groups rather than three or one.
 */
export function splitPeerGroups(suffix: string): string[] {
  const groups: string[] = [];
  let depth = 0;
  let start = -1;

  for (let i = 0; i < suffix.length; i++) {
    const char = suffix[i];
    if (char === "(") {
      if (depth === 0) start = i + 1;
      depth++;
    } else if (char === ")") {
      depth--;
      if (depth === 0 && start !== -1) {
        groups.push(suffix.slice(start, i));
        start = -1;
      }
      // A stray `)` would drive depth negative; clamp so a malformed key
      // degrades into a readable result instead of throwing.
      if (depth < 0) depth = 0;
    }
  }

  return groups;
}

/** Index of the first `(` at nesting depth zero, or -1. */
function firstTopLevelParen(text: string): number {
  return text.indexOf("(");
}

/**
 * Parses a dep path from any pnpm lockfile version.
 *
 * Never throws: an unrecognized key still yields a usable name so the entry can
 * be surfaced with a warning rather than silently dropped.
 */
export function parseDepPath(depPath: string): ParsedDepPath {
  let text = depPath;

  // v6 and v5 prefix keys with a slash. v9 does not.
  if (text.startsWith("/")) text = text.slice(1);

  const parenAt = firstTopLevelParen(text);
  let head = parenAt === -1 ? text : text.slice(0, parenAt);
  const rawPeerSuffix = parenAt === -1 ? "" : text.slice(parenAt);

  // v5 wrote peers after an underscore instead of in parentheses.
  let underscorePeers: string[] = [];
  const underscore = head.indexOf("_");
  if (parenAt === -1 && underscore !== -1) {
    underscorePeers = head
      .slice(underscore + 1)
      .split("+")
      .filter((part) => part.length > 0);
    head = head.slice(0, underscore);
  }

  const { name, version } = splitNameVersion(normalizeV5Head(head));

  const peers: ParsedPeer[] = [];
  for (const group of splitPeerGroups(rawPeerSuffix)) {
    const parsed = splitNameVersion(stripToNameVersion(group));
    peers.push({
      name: parsed.name,
      version: peerVersionOf(group, parsed.name),
    });
  }
  for (const peer of underscorePeers) {
    const parsed = splitNameVersion(peer);
    peers.push({ name: parsed.name, version: parsed.version ?? "" });
  }

  return {
    name,
    version,
    peers,
    rawPeerSuffix,
    hasPeerContext: peers.length > 0,
  };
}

/**
 * v5 wrote `name/version` instead of `name@version`.
 *
 * Detected by the absence of an `@` after the name, which is unambiguous
 * because a v5 key always ends with a version segment.
 */
function normalizeV5Head(head: string): string {
  if (head.includes("@") && head.lastIndexOf("@") > 0) return head;
  const slash = head.lastIndexOf("/");
  if (slash <= 0) return head;
  return `${head.slice(0, slash)}@${head.slice(slash + 1)}`;
}

/** The `name@version` part of a peer group, dropping any nested suffix. */
function stripToNameVersion(group: string): string {
  const parenAt = group.indexOf("(");
  return parenAt === -1 ? group : group.slice(0, parenAt);
}

/** The peer's version *including* its own nested suffix, so two peers that
 * differ only in nesting stay distinguishable. */
function peerVersionOf(group: string, name: string): string {
  return group.slice(name.length + 1);
}

/**
 * A canonical, order-independent peer context string.
 *
 * pnpm writes the peers in a stable order already, but sorting means a lockfile
 * regenerated by a different pnpm version cannot split instances apart purely
 * because it listed the same peers differently.
 */
export function peerContextOf(
  peers: readonly ParsedPeer[],
): string | undefined {
  if (peers.length === 0) return undefined;
  return peers
    .map((peer) => `${peer.name}@${peer.version}`)
    .sort()
    .join("+");
}
