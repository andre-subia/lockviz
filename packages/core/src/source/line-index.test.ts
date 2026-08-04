import { describe, expect, it } from "vitest";
import { LineIndex } from "./line-index.js";
import { SourceFile } from "./source-file.js";

describe("LineIndex", () => {
  const text = "alpha\nbravo\ncharlie\n";
  const index = new LineIndex(text);

  it("counts a trailing newline as opening a final empty line", () => {
    expect(index.lineCount).toBe(4);
  });

  it.each([
    [0, 1, 1],
    [4, 1, 5],
    [5, 1, 6], // the newline itself belongs to the line it terminates
    [6, 2, 1],
    [12, 3, 1],
  ])("maps offset %i to line %i column %i", (offset, line, column) => {
    expect(index.positionAt(offset)).toEqual({ line, column });
  });

  it("clamps a negative offset to the start", () => {
    expect(index.positionAt(-10)).toEqual({ line: 1, column: 1 });
  });

  it("clamps an offset past the end instead of throwing", () => {
    // A truncated lockfile should still be viewable.
    expect(() => index.positionAt(9999)).not.toThrow();
    expect(index.positionAt(9999).line).toBe(index.lineCount);
  });

  it("keeps a range that ends on a newline on its own line", () => {
    // "bravo\n" is offset 6, length 6. Without the off-by-one guard this
    // reports endLine 3, highlighting a line the entry does not occupy.
    expect(index.rangeLines(6, 6)).toEqual({ startLine: 2, endLine: 2 });
  });

  it("keeps a zero-length range on its start line", () => {
    expect(index.rangeLines(6, 0)).toEqual({ startLine: 2, endLine: 2 });
  });

  it("spans multiple lines for a multi-line range", () => {
    expect(index.rangeLines(0, 19)).toEqual({ startLine: 1, endLine: 3 });
  });

  it("round-trips line starts", () => {
    for (let line = 1; line <= index.lineCount; line++) {
      expect(index.positionAt(index.offsetOfLine(line)).line).toBe(line);
    }
  });

  it("handles a file with no newline at all", () => {
    const single = new LineIndex("no trailing newline");
    expect(single.lineCount).toBe(1);
    expect(single.positionAt(5)).toEqual({ line: 1, column: 6 });
  });

  it("handles an empty file", () => {
    const empty = new LineIndex("");
    expect(empty.lineCount).toBe(1);
    expect(empty.positionAt(0)).toEqual({ line: 1, column: 1 });
  });

  it("treats CRLF as one line break", () => {
    // The \r stays part of the previous line, matching how editors number
    // lines in a CRLF file.
    const crlf = new LineIndex("alpha\r\nbravo\r\n");
    expect(crlf.lineCount).toBe(3);
    expect(crlf.positionAt(7)).toEqual({ line: 2, column: 1 });
  });
});

describe("SourceFile", () => {
  const bytes = new TextEncoder().encode('{\n  "a": 1,\n  "b": 2\n}\n');
  const file = SourceFile.fromBytes(bytes, "package-lock.json");

  it("attaches the filename and line numbers to a location", () => {
    const location = file.locate(4, 8, { jsonPointer: "/a" });
    expect(location).toMatchObject({
      file: "package-lock.json",
      offset: 4,
      length: 8,
      startLine: 2,
      jsonPointer: "/a",
    });
  });

  it("omits optional fields rather than setting them to undefined", () => {
    // exactOptionalPropertyTypes means an explicit undefined is a different
    // thing from an absent key, and it leaks into JSON exports.
    expect(Object.keys(file.locate(0, 1))).not.toContain("jsonPointer");
  });

  it("returns the exact text a location covers", () => {
    const location = file.locate(4, 8);
    expect(file.excerpt(location)).toBe('"a": 1,\n');
  });

  it("includes surrounding lines for context", () => {
    const location = file.locate(14, 6);
    const { text, firstLine } = file.excerptLines(location, 1);
    expect(firstLine).toBe(2);
    expect(text).toContain('"a": 1');
    expect(text).toContain('"b": 2');
  });

  it("strips a UTF-8 byte order mark", () => {
    // A BOM from a Windows editor would otherwise become an invisible leading
    // character that breaks the very first key lookup.
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, 0x7b, 0x7d]);
    expect(SourceFile.fromBytes(withBom, "x.json").text).toBe("{}");
  });

  it("reports the original byte length, not the decoded length", () => {
    const multibyte = new TextEncoder().encode("café");
    const source = SourceFile.fromBytes(multibyte, "x");
    expect(source.byteLength).toBe(5);
    expect(source.text).toHaveLength(4);
  });
});
