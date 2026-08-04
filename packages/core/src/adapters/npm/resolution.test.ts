import { describe, expect, it } from "vitest";
import {
  candidatePaths,
  nameFromInstallPath,
  nestingDepth,
  resolveInstallPath,
} from "./resolution.js";

describe("candidatePaths", () => {
  it("searches the root node_modules from the project root", () => {
    expect(candidatePaths("", "lodash")).toEqual(["node_modules/lodash"]);
  });

  it("walks up from a nested package, nearest first", () => {
    expect(candidatePaths("node_modules/a/node_modules/b", "c")).toEqual([
      "node_modules/a/node_modules/b/node_modules/c",
      "node_modules/a/node_modules/c",
      "node_modules/c",
    ]);
  });

  it("falls back to the hoisted root from a workspace directory", () => {
    expect(candidatePaths("packages/core", "lodash")).toEqual([
      "packages/core/node_modules/lodash",
      "node_modules/lodash",
    ]);
  });

  it("handles scoped names", () => {
    expect(candidatePaths("node_modules/vite", "@types/node")).toEqual([
      "node_modules/vite/node_modules/@types/node",
      "node_modules/@types/node",
    ]);
  });

  it("does not repeat a candidate", () => {
    const candidates = candidatePaths("node_modules/a", "a");
    expect(new Set(candidates).size).toBe(candidates.length);
  });
});

describe("resolveInstallPath", () => {
  const tree = new Set([
    "node_modules/lodash",
    "node_modules/old-utils",
    "node_modules/old-utils/node_modules/lodash",
  ]);
  const exists = (path: string) => tree.has(path);

  it("prefers the nested copy over the hoisted one", () => {
    // This is the whole reason npm can install two versions of one package.
    expect(resolveInstallPath("node_modules/old-utils", "lodash", exists)).toBe(
      "node_modules/old-utils/node_modules/lodash",
    );
  });

  it("uses the hoisted copy from the root", () => {
    expect(resolveInstallPath("", "lodash", exists)).toBe(
      "node_modules/lodash",
    );
  });

  it("returns null when nothing satisfies the request", () => {
    // A skipped optional dependency is declared but genuinely absent.
    expect(resolveInstallPath("", "fsevents", exists)).toBeNull();
  });
});

describe("nameFromInstallPath", () => {
  it.each([
    ["node_modules/lodash", "lodash"],
    ["node_modules/@types/node", "@types/node"],
    ["node_modules/a/node_modules/b", "b"],
    ["packages/core", null],
    ["", null],
  ])("maps %o to %o", (path, expected) => {
    expect(nameFromInstallPath(path)).toBe(expected);
  });
});

describe("nestingDepth", () => {
  it.each([
    ["", 0],
    ["node_modules/lodash", 0],
    ["node_modules/a/node_modules/b", 1],
    ["node_modules/a/node_modules/b/node_modules/c", 2],
  ])("reports %o as depth %i", (path, depth) => {
    expect(nestingDepth(path)).toBe(depth);
  });
});
