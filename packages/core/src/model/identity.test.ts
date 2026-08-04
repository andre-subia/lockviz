import { describe, expect, it } from "vitest";
import {
  canonicalDiscriminator,
  canonicalPeerContext,
  edgeId,
  fnv1a32,
  type InstanceDiscriminator,
  instanceId,
  stableHash64,
} from "./identity.js";

const base: InstanceDiscriminator = {
  manager: "pnpm",
  name: "vite",
  version: "6.0.0",
  source: "registry",
};

describe("instanceId", () => {
  it("is stable across calls", () => {
    expect(instanceId(base)).toBe(instanceId({ ...base }));
  });

  it("keeps the name and version readable", () => {
    expect(instanceId(base)).toMatch(/^vite@6\.0\.0#[0-9a-f]{16}$/);
  });

  it("does not merge instances built against different peers", () => {
    const withReact18 = instanceId({ ...base, peerContext: "react@18.3.1" });
    const withReact19 = instanceId({ ...base, peerContext: "react@19.0.0" });
    expect(withReact18).not.toBe(withReact19);
  });

  it("separates an absent peer context from an empty one", () => {
    // "this format has no peer contexts" is a different fact from "this was
    // built against an empty peer set", so the ids must differ.
    expect(instanceId(base)).not.toBe(instanceId({ ...base, peerContext: "" }));
  });

  it("separates instances that differ only by install path", () => {
    const hoisted = instanceId({ ...base, installPath: "node_modules/vite" });
    const nested = instanceId({
      ...base,
      installPath: "node_modules/a/node_modules/vite",
    });
    expect(hoisted).not.toBe(nested);
  });

  it("separates instances that differ only by source", () => {
    expect(instanceId(base)).not.toBe(instanceId({ ...base, source: "git" }));
  });

  it("separates instances that differ only by integrity", () => {
    const a = instanceId({ ...base, integrity: "sha512-aaa" });
    const b = instanceId({ ...base, integrity: "sha512-bbb" });
    expect(a).not.toBe(b);
  });

  it("separates the same package resolved by different managers", () => {
    expect(instanceId(base)).not.toBe(instanceId({ ...base, manager: "npm" }));
  });

  it("handles a null version without colliding with a literal 'unknown'", () => {
    const missing = instanceId({ ...base, version: null });
    const literal = instanceId({ ...base, version: "unknown" });
    expect(missing).not.toBe(literal);
  });

  it("does not let adjacent fields bleed into each other", () => {
    // Without a separator, {name: "ab", version: "c"} and {name: "a",
    // version: "bc"} would produce the same canonical string.
    const left = canonicalDiscriminator({ ...base, name: "ab", version: "c" });
    const right = canonicalDiscriminator({ ...base, name: "a", version: "bc" });
    expect(left).not.toBe(right);
  });
});

describe("edgeId", () => {
  it("distinguishes edges that differ only by kind", () => {
    const dep = edgeId("a", "b", "dependency", "^1.0.0");
    const peer = edgeId("a", "b", "peerDependency", "^1.0.0");
    expect(dep).not.toBe(peer);
  });

  it("distinguishes edges that differ only by requested range", () => {
    expect(edgeId("a", "b", "dependency", "^1.0.0")).not.toBe(
      edgeId("a", "b", "dependency", "^2.0.0"),
    );
  });

  it("is direction sensitive", () => {
    expect(edgeId("a", "b", "dependency")).not.toBe(
      edgeId("b", "a", "dependency"),
    );
  });
});

describe("canonicalPeerContext", () => {
  it("is independent of the order the manager listed the peers in", () => {
    const forward = canonicalPeerContext([
      { name: "react", version: "18.3.1" },
      { name: "react-dom", version: "18.3.1" },
    ]);
    const reversed = canonicalPeerContext([
      { name: "react-dom", version: "18.3.1" },
      { name: "react", version: "18.3.1" },
    ]);
    expect(forward).toBe(reversed);
  });

  it("returns an empty string for an empty peer set", () => {
    expect(canonicalPeerContext([])).toBe("");
  });
});

describe("fnv1a32", () => {
  // Guarding against silent drift: changing the hash would change every id in
  // every export ever produced, so these vectors are a compatibility contract.
  it.each([
    ["", 0x811c9dc5],
    ["a", 0xe40c292c],
    ["foobar", 0xbf9cf968],
  ])("matches the published FNV-1a 32 vector for %o", (input, expected) => {
    expect(fnv1a32(input)).toBe(expected);
  });

  // Independent reference: FNV-1a over an explicit byte sequence. If the
  // hand-rolled UTF-8 encoder drifts, these disagree.
  const fnvOverBytes = (bytes: readonly number[]): number => {
    let hash = 0x811c9dc5;
    for (const byte of bytes) {
      hash ^= byte;
      hash = Math.imul(hash, 0x01000193);
    }
    return hash >>> 0;
  };

  it.each([
    ["é", [0xc3, 0xa9], "two-byte"],
    ["€", [0xe2, 0x82, 0xac], "three-byte"],
    ["🔍", [0xf0, 0x9f, 0x94, 0x8d], "four-byte, via a surrogate pair"],
  ])("encodes %o as its real UTF-8 bytes (%s)", (input, bytes) => {
    expect(fnv1a32(input)).toBe(fnvOverBytes(bytes));
  });

  it("handles a lone surrogate without hanging", () => {
    expect(() => fnv1a32(String.fromCharCode(0xd800))).not.toThrow();
  });
});

describe("stableHash64", () => {
  it("produces 16 hex characters", () => {
    expect(stableHash64("lockviz")).toMatch(/^[0-9a-f]{16}$/);
  });

  it("pads short hash halves so the width is always 16", () => {
    // A hash half with leading zero bytes must not shorten the string, or ids
    // would become ambiguous.
    for (const input of ["", "a", "lockviz", "a".repeat(500)]) {
      expect(stableHash64(input)).toHaveLength(16);
    }
  });

  it("uses two independent halves", () => {
    const hash = stableHash64("lockviz");
    expect(hash.slice(0, 8)).not.toBe(hash.slice(8));
  });
});
