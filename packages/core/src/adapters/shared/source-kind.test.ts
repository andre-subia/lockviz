import { describe, expect, it } from "vitest";
import { classifySource } from "./source-kind.js";

describe("classifySource", () => {
  it.each([
    ["https://registry.npmjs.org/lodash/-/lodash-4.17.21.tgz", "registry"],
    ["https://registry.yarnpkg.com/vite/-/vite-6.0.0.tgz#abc123", "registry"],
    ["https://example.com/tarball-dep-0.0.0.tgz", "url"],
    ["git+ssh://git@github.com/example/dep.git#9f8e7d6", "git"],
    ["git+https://github.com/example/dep.git", "git"],
    ["github:example/dep#v1.0.0", "git"],
    ["file:../local-package", "file"],
    ["link:./packages/core", "file"],
    ["workspace:*", "workspace"],
    ["patch:lodash@4.17.21#./patches/lodash.patch", "patch"],
    ["packages/core", "workspace"],
  ])("classifies %o as %s", (resolved, expected) => {
    expect(classifySource(resolved)).toBe(expected);
  });

  it("returns unknown for an absent resolution rather than assuming registry", () => {
    // Defaulting to "registry" would make an unverifiable dependency look
    // ordinary, which is the most misleading default available.
    expect(classifySource(undefined)).toBe("unknown");
    expect(classifySource("")).toBe("unknown");
  });

  it("does not mistake a plain https URL for a registry tarball", () => {
    expect(classifySource("https://example.com/downloads/pkg.zip")).toBe("url");
  });
});
