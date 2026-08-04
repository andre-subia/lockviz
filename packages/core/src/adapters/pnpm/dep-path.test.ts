import { describe, expect, it } from "vitest";
import {
  parseDepPath,
  peerContextOf,
  splitNameVersion,
  splitPeerGroups,
} from "./dep-path.js";

describe("splitNameVersion", () => {
  it.each([
    ["lodash@4.17.21", "lodash", "4.17.21"],
    ["@types/node@22.10.0", "@types/node", "22.10.0"],
    ["@scope/deep-name@1.0.0-beta.1", "@scope/deep-name", "1.0.0-beta.1"],
  ])("splits %o into %o and %o", (input, name, version) => {
    expect(splitNameVersion(input)).toEqual({ name, version });
  });

  it("does not treat a scope's leading @ as the separator", () => {
    expect(splitNameVersion("@types/node").name).toBe("@types/node");
    expect(splitNameVersion("@types/node").version).toBeNull();
  });
});

describe("splitPeerGroups", () => {
  it("returns one group for a single peer", () => {
    expect(splitPeerGroups("(typescript@5.9.3)")).toEqual(["typescript@5.9.3"]);
  });

  it("keeps nested suffixes inside their parent group", () => {
    // Splitting on `)(` would wrongly produce three groups here.
    expect(
      splitPeerGroups("(react-dom@18.3.1(react@18.3.1))(react@18.3.1)"),
    ).toEqual(["react-dom@18.3.1(react@18.3.1)", "react@18.3.1"]);
  });

  it("handles two levels of nesting", () => {
    expect(splitPeerGroups("(a@1(b@2(c@3)))")).toEqual(["a@1(b@2(c@3))"]);
  });

  it("returns nothing for an empty suffix", () => {
    expect(splitPeerGroups("")).toEqual([]);
  });

  it("degrades gracefully on unbalanced parentheses", () => {
    expect(() => splitPeerGroups("(a@1))(b@2)")).not.toThrow();
  });
});

describe("parseDepPath", () => {
  it("parses a v9 path with no peers", () => {
    expect(parseDepPath("lodash@4.17.21")).toMatchObject({
      name: "lodash",
      version: "4.17.21",
      peers: [],
      hasPeerContext: false,
    });
  });

  it("parses a v9 path with one peer", () => {
    const parsed = parseDepPath("vite@6.0.0(typescript@5.9.3)");
    expect(parsed.name).toBe("vite");
    expect(parsed.version).toBe("6.0.0");
    expect(parsed.peers).toEqual([{ name: "typescript", version: "5.9.3" }]);
    expect(parsed.rawPeerSuffix).toBe("(typescript@5.9.3)");
  });

  it("parses nested peer suffixes without losing the nesting", () => {
    const parsed = parseDepPath(
      "react-modal@3.16.1(react-dom@18.3.1(react@18.3.1))(react@18.3.1)",
    );
    expect(parsed.name).toBe("react-modal");
    expect(parsed.version).toBe("3.16.1");
    expect(parsed.peers).toEqual([
      { name: "react-dom", version: "18.3.1(react@18.3.1)" },
      { name: "react", version: "18.3.1" },
    ]);
  });

  it("parses a scoped name with peers", () => {
    const parsed = parseDepPath("@vitejs/plugin-react@5.1.0(vite@6.0.0)");
    expect(parsed.name).toBe("@vitejs/plugin-react");
    expect(parsed.version).toBe("5.1.0");
    expect(parsed.peers).toEqual([{ name: "vite", version: "6.0.0" }]);
  });

  it("strips the leading slash used by v6", () => {
    expect(parseDepPath("/vite@6.0.0(typescript@5.9.3)")).toMatchObject({
      name: "vite",
      version: "6.0.0",
    });
  });

  it("parses the v5 slash-and-underscore form", () => {
    const parsed = parseDepPath("/vite/6.0.0_typescript@5.9.3");
    expect(parsed.name).toBe("vite");
    expect(parsed.version).toBe("6.0.0");
    expect(parsed.peers).toEqual([{ name: "typescript", version: "5.9.3" }]);
  });

  it("parses a scoped v5 path", () => {
    expect(parseDepPath("/@types/node/22.10.0")).toMatchObject({
      name: "@types/node",
      version: "22.10.0",
    });
  });

  it("never throws on a malformed key", () => {
    for (const key of ["", "(", ")", "@", "a@", "@@", "///", "a@1("]) {
      expect(() => parseDepPath(key)).not.toThrow();
    }
  });
});

describe("peerContextOf", () => {
  it("is undefined when there are no peers", () => {
    // Different from an empty string, which would mean "built against an empty
    // peer set" rather than "this path has no peer context".
    expect(peerContextOf([])).toBeUndefined();
  });

  it("distinguishes the same package built against different peers", () => {
    const react18 = peerContextOf(parseDepPath("m@1(react@18.3.1)").peers);
    const react19 = peerContextOf(parseDepPath("m@1(react@19.0.0)").peers);
    expect(react18).not.toBe(react19);
  });

  it("is independent of the order the peers were written in", () => {
    const forward = peerContextOf(parseDepPath("m@1(a@1)(b@2)").peers);
    const reversed = peerContextOf(parseDepPath("m@1(b@2)(a@1)").peers);
    expect(forward).toBe(reversed);
  });

  it("distinguishes peers that differ only in their own nesting", () => {
    const a = peerContextOf(
      parseDepPath("m@1(react-dom@18.3.1(react@18.3.1))").peers,
    );
    const b = peerContextOf(
      parseDepPath("m@1(react-dom@18.3.1(react@19.0.0))").peers,
    );
    expect(a).not.toBe(b);
  });
});
