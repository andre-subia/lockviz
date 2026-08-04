/**
 * Yarn Berry descriptors and locators.
 *
 * Berry addresses everything with `name@protocol:selector`:
 *
 * ```
 * lodash@npm:^4.17.21                      a descriptor (what was asked for)
 * lodash@npm:4.17.21                       a locator (what resolved)
 * demo-app@workspace:.                     a workspace
 * vite@virtual:0f1a2b#npm:6.0.0            a virtual instance
 * lodash@patch:lodash@npm%3A4.17.21#./p.js a patched package
 * ```
 *
 * The `virtual:` protocol is the part that matters most. Berry creates one
 * virtual instance per distinct peer resolution, so a virtual locator *is* a
 * peer context — the same role pnpm's parenthesised suffix plays. Treating
 * virtuals as duplicates of their base package collapses exactly the
 * distinction a peer investigation needs.
 */

export interface ParsedLocator {
  name: string;
  protocol: string;
  selector: string;
  /** For `virtual:<hash>#<protocol>:<version>`, the hash identifying the peer
   * resolution. Berry does not record which peers produced it. */
  virtualHash?: string;
  /** The underlying locator a virtual or patch wraps. */
  base?: string;
  /** For `patch:`, the patch file reference. */
  patch?: string;
}

/** Splits `name@rest` where the name may be scoped. */
export function splitAtName(text: string): { name: string; rest: string } {
  const at = text.indexOf("@", text.startsWith("@") ? 1 : 0);
  if (at === -1) return { name: text, rest: "" };
  return { name: text.slice(0, at), rest: text.slice(at + 1) };
}

/**
 * Parses a Berry descriptor or locator.
 *
 * Never throws: an unrecognized protocol still yields a name and a selector, so
 * the entry can be shown with `unknown` provenance rather than dropped.
 */
export function parseLocator(text: string): ParsedLocator {
  const { name, rest } = splitAtName(text.trim());

  const colon = rest.indexOf(":");
  if (colon === -1) {
    // A bare range with no protocol, which Berry writes for some aliases.
    return { name, protocol: "", selector: rest };
  }

  const protocol = rest.slice(0, colon);
  const selector = rest.slice(colon + 1);

  if (protocol === "virtual") {
    // `virtual:<hash>#npm:6.0.0`
    const hash = selector.slice(0, selector.indexOf("#"));
    const base = selector.slice(selector.indexOf("#") + 1);
    const parsed: ParsedLocator = { name, protocol, selector };
    if (hash !== "") parsed.virtualHash = hash;
    if (base !== "" && base !== selector) parsed.base = base;
    return parsed;
  }

  if (protocol === "patch") {
    // `patch:lodash@npm%3A4.17.21#./patches/lodash.patch`
    const hashAt = selector.lastIndexOf("#");
    const parsed: ParsedLocator = { name, protocol, selector };
    if (hashAt !== -1) {
      parsed.base = decodeURIComponent(selector.slice(0, hashAt));
      parsed.patch = selector.slice(hashAt + 1);
    }
    return parsed;
  }

  return { name, protocol, selector };
}

/**
 * The version a locator resolves to, when the protocol encodes one.
 *
 * `npm:4.17.21` gives `4.17.21`; `workspace:.` gives nothing, because a
 * workspace's version lives in its `package.json`, not in the lockfile.
 */
export function versionFromLocator(locator: ParsedLocator): string | null {
  if (locator.protocol === "npm") {
    // An aliased dependency looks like `npm:other-name@1.2.3`.
    const at = locator.selector.lastIndexOf("@");
    if (at > 0) return locator.selector.slice(at + 1);
    return locator.selector === "" ? null : locator.selector;
  }
  if (locator.protocol === "virtual" && locator.base !== undefined) {
    return versionFromLocator(parseLocator(`x@${locator.base}`));
  }
  return null;
}

/**
 * The peer context for a virtual locator.
 *
 * Berry stores an opaque hash rather than the peer set itself, so unlike pnpm
 * the context cannot be rendered as `react@18.3.1`. The hash is still a faithful
 * discriminator — two different hashes mean two different peer resolutions —
 * so it does the job the model needs while staying honest about what it is.
 */
export function peerContextFromLocator(
  locator: ParsedLocator,
): string | undefined {
  return locator.virtualHash === undefined
    ? undefined
    : `virtual:${locator.virtualHash}`;
}
