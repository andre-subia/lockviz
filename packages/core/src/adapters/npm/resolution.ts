/**
 * npm's `node_modules` resolution rules, applied to lockfile paths.
 *
 * A `package-lock.json` v2/v3 lists *where every package lives*, but never which
 * package satisfies which dependency. Those edges have to be reconstructed by
 * replaying the algorithm Node itself uses: look in the nearest `node_modules`,
 * then walk up the tree.
 *
 * This is why npm edges carry evidence `derived` rather than `explicit`. The
 * rule is deterministic and documented (`rule:npm-nm-resolution`), but it is
 * still a reconstruction, and the UI should say so.
 */

/**
 * Every path npm would search for `name`, requested from `fromPath`, nearest
 * first.
 *
 * ```
 * from "node_modules/a/node_modules/b" looking for "c":
 *   node_modules/a/node_modules/b/node_modules/c
 *   node_modules/a/node_modules/c
 *   node_modules/c
 * ```
 */
export function candidatePaths(fromPath: string, name: string): string[] {
  const candidates: string[] = [];
  const push = (path: string) => {
    if (!candidates.includes(path)) candidates.push(path);
  };

  let current = fromPath;
  for (;;) {
    push(
      current === ""
        ? `node_modules/${name}`
        : `${current}/node_modules/${name}`,
    );

    const boundary = current.lastIndexOf("/node_modules/");
    if (boundary === -1) {
      // Either the root, or a workspace directory like `packages/core`, which
      // still falls back to the hoisted root `node_modules`.
      if (current !== "") push(`node_modules/${name}`);
      break;
    }
    current = current.slice(0, boundary);
  }

  return candidates;
}

/**
 * The install path that satisfies `name` from `fromPath`, or `null`.
 *
 * `null` is a real outcome, not a bug: optional dependencies that were skipped
 * for the current platform are declared but genuinely absent from the tree.
 */
export function resolveInstallPath(
  fromPath: string,
  name: string,
  exists: (path: string) => boolean,
): string | null {
  for (const candidate of candidatePaths(fromPath, name)) {
    if (exists(candidate)) return candidate;
  }
  return null;
}

/** The package name encoded in an install path, scopes included. */
export function nameFromInstallPath(path: string): string | null {
  const marker = path.lastIndexOf("node_modules/");
  if (marker === -1) return null;
  const name = path.slice(marker + "node_modules/".length);
  return name.length > 0 ? name : null;
}

/** How deep a path is nested, i.e. how many times npm failed to hoist. */
export function nestingDepth(path: string): number {
  if (path === "") return 0;
  return path.split("/node_modules/").length - 1;
}
