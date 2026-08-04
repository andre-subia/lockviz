import { describe, expect, it } from "vitest";
import {
  type FixtureName,
  fixtureBytes,
  fixtureFilename,
} from "../testing/fixtures.js";
import { detectFormat } from "./detector.js";

const encode = (text: string) => new TextEncoder().encode(text);

describe("detectFormat", () => {
  const expected: [FixtureName, string][] = [
    ["npmV3", "npm"],
    ["npmV1", "npm"],
    ["pnpmV9", "pnpm"],
    ["pnpmV9PeerContexts", "pnpm"],
    ["pnpmV6", "pnpm"],
    ["yarnClassic", "yarn-classic"],
    ["yarnBerry", "yarn-modern"],
    ["bunText", "bun-text"],
    ["bunBinary", "bun-binary"],
  ];

  it.each(expected)("identifies %s as %s", (fixture, format) => {
    const result = detectFormat(
      fixtureBytes(fixture),
      fixtureFilename(fixture),
    );
    expect(result.format).toBe(format);
    expect(result.confidence).toBeGreaterThan(0.5);
  });

  it.each(expected)(
    "identifies %s without any filename hint",
    (fixture, format) => {
      // Contents beat names. If any of these need the filename to be right, the
      // signal set is too weak.
      expect(detectFormat(fixtureBytes(fixture)).format).toBe(format);
    },
  );

  it("reports the format version where the file states one", () => {
    expect(detectFormat(fixtureBytes("npmV3")).detectedVersion).toBe("3");
    expect(detectFormat(fixtureBytes("npmV1")).detectedVersion).toBe("1");
    expect(detectFormat(fixtureBytes("pnpmV9")).detectedVersion).toBe("9.0");
    expect(detectFormat(fixtureBytes("pnpmV6")).detectedVersion).toBe("6.0");
    expect(detectFormat(fixtureBytes("yarnBerry")).detectedVersion).toBe("8");
    expect(detectFormat(fixtureBytes("bunText")).detectedVersion).toBe("1");
  });

  it("tells Yarn Classic and Berry apart despite the identical filename", () => {
    const classic = detectFormat(fixtureBytes("yarnClassic"), "yarn.lock");
    const berry = detectFormat(fixtureBytes("yarnBerry"), "yarn.lock");
    expect(classic.format).toBe("yarn-classic");
    expect(berry.format).toBe("yarn-modern");
    expect(classic.ambiguous).toBe(false);
    expect(berry.ambiguous).toBe(false);
  });

  it("tells npm and Bun apart despite both using lockfileVersion", () => {
    expect(detectFormat(fixtureBytes("npmV3")).format).toBe("npm");
    expect(detectFormat(fixtureBytes("bunText")).format).toBe("bun-text");
  });

  it("ignores a filename that contradicts the contents", () => {
    // Someone renames a file, or the browser saves package-lock(1).json.
    const result = detectFormat(fixtureBytes("pnpmV9"), "package-lock.json");
    expect(result.format).toBe("pnpm");
  });

  it("rejects a manifest wearing a lockfile's name", () => {
    const result = detectFormat(
      fixtureBytes("misleadingName"),
      "package-lock.json",
    );
    // It parses as JSON and is called package-lock.json, but it has neither a
    // lockfileVersion nor install paths, so it is not a lockfile.
    expect(result.format).toBe("unknown");
    expect(result.reasons.join(" ")).toMatch(/does not match|no.*match/i);
  });

  it("returns unknown for an empty file rather than throwing", () => {
    const result = detectFormat(new Uint8Array(0), "pnpm-lock.yaml");
    expect(result.format).toBe("unknown");
    expect(result.confidence).toBe(0);
    expect(result.reasons).toContain("The file is empty.");
  });

  it("does not throw on arbitrary binary input", () => {
    const noise = new Uint8Array(512);
    for (let i = 0; i < noise.length; i++) noise[i] = (i * 31 + 7) & 0xff;
    expect(() => detectFormat(noise, "mystery.bin")).not.toThrow();
    expect(detectFormat(noise).format).toBe("unknown");
  });

  it("does not throw on invalid UTF-8", () => {
    const invalid = new Uint8Array([0xff, 0xfe, 0xfd, 0xfc]);
    expect(() => detectFormat(invalid)).not.toThrow();
  });

  it("still identifies a truncated lockfile", () => {
    // A half-downloaded file should be recognized so the parser can report a
    // useful error, rather than being dismissed as unknown.
    const result = detectFormat(fixtureBytes("truncated"), "package-lock.json");
    expect(result.format).toBe("npm");
  });

  it("gives human-readable reasons, not rule codes", () => {
    const result = detectFormat(fixtureBytes("pnpmV9"));
    expect(result.reasons.length).toBeGreaterThan(1);
    for (const reason of result.reasons) {
      expect(reason).toMatch(/^[A-Z].*\.$/);
    }
  });

  it("does not invent a rival candidate from the filename alone", () => {
    // `yarn.lock` hints at both Yarn formats, but this file carries only Berry
    // markers. A filename hint must not become a candidate on its own.
    const result = detectFormat(fixtureBytes("yarnBerry"), "yarn.lock");
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]?.format).toBe("yarn-modern");
    expect(result.ambiguous).toBe(false);
  });

  it("flags a genuinely ambiguous file instead of picking silently", () => {
    // Yarn Classic's `version "x"` line with a Berry-style resolution locator:
    // contrived, but this is what a hand-edited or half-migrated file looks like.
    const hybrid = encode(
      [
        '"lodash@npm:^4.17.21":',
        '  version "4.17.21"',
        '  resolution: "lodash@npm:4.17.21"',
        "",
      ].join("\n"),
    );
    const result = detectFormat(hybrid, "yarn.lock");
    expect(result.ambiguous).toBe(true);
    expect(result.candidates.map((c) => c.format)).toEqual(
      expect.arrayContaining(["yarn-classic", "yarn-modern"]),
    );
  });

  it("is deterministic", () => {
    for (const [fixture] of expected) {
      const bytes = fixtureBytes(fixture);
      expect(JSON.stringify(detectFormat(bytes))).toBe(
        JSON.stringify(detectFormat(bytes)),
      );
    }
  });

  it("orders equally scored candidates deterministically", () => {
    const bytes = encode('{"lockfileVersion": 1, "dependencies": {}}');
    const first = detectFormat(bytes).candidates.map((c) => c.format);
    const second = detectFormat(bytes).candidates.map((c) => c.format);
    expect(first).toEqual(second);
  });

  it("never returns a confidence outside 0..1", () => {
    for (const [fixture] of expected) {
      const result = detectFormat(fixtureBytes(fixture));
      expect(result.confidence).toBeGreaterThanOrEqual(0);
      expect(result.confidence).toBeLessThanOrEqual(1);
      for (const candidate of result.candidates) {
        expect(candidate.confidence).toBeGreaterThanOrEqual(0);
        expect(candidate.confidence).toBeLessThanOrEqual(1);
      }
    }
  });

  it("does not decode the whole file to answer the question", () => {
    // A 40 MB monorepo lockfile must not cost a full decode just to be named.
    const big = new Uint8Array(40 * 1024 * 1024);
    big.set(encode('{\n  "lockfileVersion": 3,\n  "packages": {\n'), 0);
    const started = Date.now();
    expect(detectFormat(big, "package-lock.json").format).toBe("npm");
    expect(Date.now() - started).toBeLessThan(500);
  });
});
