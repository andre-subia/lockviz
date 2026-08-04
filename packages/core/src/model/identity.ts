import type { DependencyKind } from "./dependency-edge.js";
import type { Manager, PackageSource } from "./package-instance.js";

/**
 * Everything that makes two package instances genuinely different.
 *
 * This tuple is the single most important decision in the model. Two entries
 * with the same `name` and `version` are still two separate instances if any of
 * these differ — most importantly `peerContext`, which is exactly the case
 * someone debugging a peer conflict came here to see.
 *
 * Adding a field here is a breaking change: it splits nodes that used to merge.
 * Removing one is worse: it merges nodes that must stay apart.
 */
export interface InstanceDiscriminator {
  manager: Manager;
  name: string;
  version: string | null;
  source: PackageSource;
  resolved?: string | undefined;
  integrity?: string | undefined;
  peerContext?: string | undefined;
  workspace?: string | undefined;
  installPath?: string | undefined;
  /** Patch reference, when the installed code differs from the published code. */
  patch?: string | undefined;
  /** Platform / architecture conditions, e.g. `os=darwin,cpu=arm64`. */
  conditions?: string | undefined;
}

/** Field order is fixed and must never be reordered — it is part of the hash. */
const DISCRIMINATOR_FIELDS = [
  "manager",
  "name",
  "version",
  "source",
  "resolved",
  "integrity",
  "peerContext",
  "workspace",
  "installPath",
  "patch",
  "conditions",
] as const satisfies readonly (keyof InstanceDiscriminator)[];

/**
 * Field separator, U+001F (unit separator).
 *
 * Without a separator, `{name: "ab", version: "c"}` and `{name: "a", version:
 * "bc"}` would serialize identically and collapse into a single node. U+001F
 * cannot occur in a package name, version, URL or file path, so no value can
 * ever be mistaken for structure.
 *
 * Built with `fromCharCode` rather than embedded literally so the source file
 * stays plain ASCII and survives editors, diffs, `grep` and copy-paste.
 */
const SEPARATOR = String.fromCharCode(0x1f);

/**
 * Marker for an absent field, U+0000.
 *
 * A missing field and an empty field must not hash the same. `peerContext:
 * undefined` means "this format does not express peer contexts at all";
 * `peerContext: ""` means "built against an empty peer set". Those are different
 * facts about the project, so they get different encodings.
 */
const ABSENT = String.fromCharCode(0x00);

/**
 * Renders a discriminator as a stable string.
 *
 * Exported because it is worth being able to read in a test failure: when two
 * instances unexpectedly merge, diffing their canonical forms shows exactly
 * which field the parser failed to capture.
 */
export function canonicalDiscriminator(d: InstanceDiscriminator): string {
  const parts: string[] = [];
  for (const field of DISCRIMINATOR_FIELDS) {
    const value = d[field];
    parts.push(value === undefined || value === null ? ABSENT : String(value));
  }
  return parts.join(SEPARATOR);
}

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/**
 * A second, independent offset basis.
 *
 * Running two FNV-1a passes from different starting points and concatenating
 * them yields 64 bits of hash from 32-bit arithmetic. The value is arbitrary;
 * it only has to differ from `FNV_OFFSET_BASIS`.
 */
const FNV_OFFSET_BASIS_ALT = 0x7fb9d8c1;

/**
 * Feeds the UTF-8 bytes of `input` through `visit`.
 *
 * UTF-8 is encoded by hand rather than with `TextEncoder` for two reasons: core
 * carries no DOM lib, and this avoids allocating a byte array per id on a path
 * that runs once per package instance.
 */
function forEachUtf8Byte(input: string, visit: (byte: number) => void): void {
  for (let i = 0; i < input.length; i++) {
    let code = input.charCodeAt(i);

    // Combine a surrogate pair into the code point it represents, so that
    // astral characters hash as their real UTF-8 bytes.
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
      const low = input.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
        i++;
      }
    }

    if (code < 0x80) {
      visit(code);
    } else if (code < 0x800) {
      visit(0xc0 | (code >> 6));
      visit(0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      visit(0xe0 | (code >> 12));
      visit(0x80 | ((code >> 6) & 0x3f));
      visit(0x80 | (code & 0x3f));
    } else {
      visit(0xf0 | (code >> 18));
      visit(0x80 | ((code >> 12) & 0x3f));
      visit(0x80 | ((code >> 6) & 0x3f));
      visit(0x80 | (code & 0x3f));
    }
  }
}

/**
 * 32-bit FNV-1a over the UTF-8 bytes of `input`, as an unsigned integer.
 *
 * Exported so it can be checked against the published FNV test vectors — a hash
 * that silently drifts would silently change every id in every export.
 */
export function fnv1a32(input: string, seed = FNV_OFFSET_BASIS): number {
  let hash = seed;
  forEachUtf8Byte(input, (byte) => {
    hash ^= byte;
    hash = Math.imul(hash, FNV_PRIME);
  });
  return hash >>> 0;
}

/**
 * 64 bits of hash as 16 lowercase hex chars, from two independent FNV-1a passes.
 *
 * Not a cryptographic hash and never used as one — ids must be computed
 * synchronously, hundreds of thousands of times, inside a worker, and 32-bit
 * integer arithmetic is an order of magnitude faster than BigInt there. Where a
 * real digest is required, `provenance.sourceHash` uses SHA-256.
 */
export function stableHash64(input: string): string {
  const high = fnv1a32(input, FNV_OFFSET_BASIS);
  const low = fnv1a32(input, FNV_OFFSET_BASIS_ALT);
  return high.toString(16).padStart(8, "0") + low.toString(16).padStart(8, "0");
}

/**
 * The id for a package instance.
 *
 * Deliberately readable — `lodash@3.10.1#a1b2...` beats an opaque hash when you
 * are reading an exported JSON or a URL by hand. The hash suffix carries the
 * uniqueness; the prefix carries the meaning.
 */
export function instanceId(d: InstanceDiscriminator): string {
  const hash = stableHash64(canonicalDiscriminator(d));
  return `${d.name}@${d.version ?? "unknown"}#${hash}`;
}

/**
 * The id for an edge.
 *
 * Includes `kind` and `requestedRange` because the same pair of instances can
 * legitimately be connected twice — a package that is both a peer and a direct
 * dependency is a real and interesting situation, not a duplicate.
 */
export function edgeId(
  from: string,
  to: string,
  kind: DependencyKind,
  requestedRange?: string,
): string {
  const canonical = [from, to, kind, requestedRange ?? ABSENT].join(SEPARATOR);
  return `e#${stableHash64(canonical)}`;
}

/**
 * Normalizes a peer context into a canonical, order-independent string.
 *
 * pnpm writes `(react@18.3.1)(react-dom@18.3.1)` and Yarn writes an opaque
 * virtual hash. Sorting the entries means the same peer set always produces the
 * same context string, so instances do not split apart merely because a manager
 * listed the peers in a different order.
 */
export function canonicalPeerContext(
  peers: readonly { name: string; version: string }[],
): string {
  return peers
    .map((peer) => `${peer.name}@${peer.version}`)
    .sort()
    .join("+");
}
