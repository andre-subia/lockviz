import type { PackageInstance } from "@lockviz/core";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { NativeSource } from "./NativeSource.js";

const FILE = [
  "{",
  '  "name": "demo-app",',
  '  "lockfileVersion": 3,',
  '  "packages": {',
  '    "node_modules/lodash": {',
  '      "version": "4.17.21"',
  "    }",
  "  }",
  "}",
].join("\n");

const node = (overrides: Partial<PackageInstance> = {}): PackageInstance => ({
  id: "lodash@4.17.21#abc",
  name: "lodash",
  version: "4.17.21",
  source: "registry",
  isRoot: false,
  nativeKey: "node_modules/lodash",
  manager: "npm",
  nativeMetadata: {},
  evidence: {
    name: "explicit",
    version: "explicit",
    source: "explicit",
    integrity: "explicit",
    peerContext: "unknown",
    workspace: "unknown",
    installPath: "explicit",
  },
  sourceLocation: {
    file: "package-lock.json",
    offset: 0,
    length: 10,
    startLine: 5,
    endLine: 7,
  },
  ...overrides,
});

describe("NativeSource", () => {
  it("shows the file and line range in the heading", () => {
    render(<NativeSource node={node()} text={FILE} />);
    expect(screen.getByText(/package-lock\.json · line 5–7/)).toBeTruthy();
  });

  it("highlights exactly the lines the entry occupies", () => {
    const { container } = render(<NativeSource node={node()} text={FILE} />);
    const highlighted = [
      ...container.querySelectorAll(
        '[data-highlighted="true"] .native__gutter',
      ),
    ].map((element) => element.textContent);
    expect(highlighted).toEqual(["5", "6", "7"]);
  });

  it("shows surrounding lines so the excerpt is recognizable", () => {
    // Highlighting the exact range alone is precise and disorienting in a
    // ten-thousand-line file.
    const { container } = render(<NativeSource node={node()} text={FILE} />);
    const numbers = [...container.querySelectorAll(".native__gutter")].map(
      (element) => element.textContent,
    );
    expect(numbers[0]).toBe("1");
    expect(numbers).toContain("9");
  });

  it("shows the exact original text, not a re-serialization", () => {
    // A pretty-printed reconstruction would show line numbers that do not
    // match the file the reader has open in their editor.
    const { container } = render(<NativeSource node={node()} text={FILE} />);
    const line5 = [...container.querySelectorAll(".native__line")].find(
      (element) =>
        element.querySelector(".native__gutter")?.textContent === "5",
    );
    expect(line5?.querySelector(".native__text")?.textContent).toBe(
      '    "node_modules/lodash": {',
    );
  });

  it("shows the native key so the entry can be found by search", () => {
    render(<NativeSource node={node()} text={FILE} />);
    expect(screen.getByText("node_modules/lodash")).toBeTruthy();
  });

  it("says plainly when a node has no recorded location", () => {
    const { sourceLocation: _omitted, ...withoutLocation } = node();
    render(<NativeSource node={withoutLocation} text={FILE} />);
    expect(screen.getByText(/did not record a location/i)).toBeTruthy();
  });

  it("clamps the excerpt at the start of the file", () => {
    const atTop = node({
      sourceLocation: {
        file: "package-lock.json",
        offset: 0,
        length: 1,
        startLine: 1,
        endLine: 1,
      },
    });
    const { container } = render(<NativeSource node={atTop} text={FILE} />);
    expect(container.querySelector(".native__gutter")?.textContent).toBe("1");
  });

  it("clamps the excerpt at the end of the file", () => {
    const atEnd = node({
      sourceLocation: {
        file: "package-lock.json",
        offset: 0,
        length: 1,
        startLine: 9,
        endLine: 9,
      },
    });
    const { container } = render(<NativeSource node={atEnd} text={FILE} />);
    const numbers = [...container.querySelectorAll(".native__gutter")].map(
      (element) => element.textContent,
    );
    expect(numbers[numbers.length - 1]).toBe("9");
  });

  it("announces the highlighted lines to a screen reader", () => {
    // The left rule and background are invisible to assistive technology, so
    // the fact that a line is part of the entry has to be said in words.
    const { container } = render(<NativeSource node={node()} text={FILE} />);
    expect(container.querySelectorAll(".sr-only").length).toBe(3);
  });
});
