import { type ParseError, parse as parseJsonc } from "jsonc-parser";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import {
  allFixtureNames,
  type FixtureName,
  fixtureBytes,
  fixtureFilename,
  fixtureText,
} from "./fixtures.js";

describe("fixtures", () => {
  it("every registered fixture exists and is readable", () => {
    for (const name of allFixtureNames()) {
      expect(() => fixtureBytes(name)).not.toThrow();
    }
  });

  it("only the deliberately empty fixture is empty", () => {
    for (const name of allFixtureNames()) {
      const size = fixtureBytes(name).byteLength;
      if (name === "empty") {
        expect(size).toBe(0);
      } else {
        expect(size).toBeGreaterThan(0);
      }
    }
  });

  // Malformed fixtures are malformed on purpose; everything else must be
  // syntactically valid, or a parser test would be failing on the fixture
  // rather than on the parser.
  const wellFormedJson: FixtureName[] = [
    "npmV3",
    "npmV1",
    "cycle",
    "nonRegistrySources",
    "misleadingName",
  ];

  it.each(wellFormedJson)("%s is valid JSON", (name) => {
    expect(() => JSON.parse(fixtureText(name))).not.toThrow();
  });

  it("bun.lock is JSONC with trailing commas, not strict JSON", () => {
    // This is the whole reason the Bun adapter needs a tolerant parser.
    expect(() => JSON.parse(fixtureText("bunText"))).toThrow();

    const errors: ParseError[] = [];
    const value = parseJsonc(fixtureText("bunText"), errors, {
      allowTrailingComma: true,
    });
    expect(errors).toEqual([]);
    expect(value).toHaveProperty("lockfileVersion", 1);
  });

  const wellFormedYaml: FixtureName[] = [
    "pnpmV9",
    "pnpmV9PeerContexts",
    "pnpmV6",
  ];

  it.each(wellFormedYaml)("%s is valid YAML", (name) => {
    expect(() => parseYaml(fixtureText(name))).not.toThrow();
  });

  it("the truncated fixture really is truncated", () => {
    expect(() => JSON.parse(fixtureText("truncated"))).toThrow();
  });

  it("bun.lockb carries the binary magic header", () => {
    const bytes = fixtureBytes("bunBinary");
    const header = new TextDecoder().decode(bytes.subarray(0, 42));
    expect(header).toBe("#!/usr/bin/env bun\nbun-lockfile-format-v0\n");
  });

  it("bun.lockb contains bytes no text format would produce", () => {
    const bytes = fixtureBytes("bunBinary");
    expect(bytes.subarray(42).some((byte) => byte === 0x00)).toBe(true);
  });

  it("exposes the basename adapters receive as a hint", () => {
    expect(fixtureFilename("pnpmV9")).toBe("pnpm-lock.yaml");
    expect(fixtureFilename("bunBinary")).toBe("bun.lockb");
  });

  it("the misleading fixture is a manifest wearing a lockfile name", () => {
    // Detection must never trust the filename alone: this one is called
    // package-lock.json but has no lockfileVersion and no packages map.
    const parsed = JSON.parse(fixtureText("misleadingName"));
    expect(fixtureFilename("misleadingName")).toBe("package-lock.json");
    expect(parsed).not.toHaveProperty("lockfileVersion");
    expect(parsed).not.toHaveProperty("packages");
  });
});
