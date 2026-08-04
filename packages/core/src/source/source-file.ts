import type { SourceLocation } from "../model/evidence.js";
import { LineIndex } from "./line-index.js";

/**
 * An input file plus everything needed to point back into it.
 *
 * Adapters hold one of these while parsing and use `locate()` to attach a
 * `SourceLocation` to every node and edge they emit. That is what makes
 * "show me where this came from" answerable for any element in the graph.
 */
export class SourceFile {
  readonly filename: string;
  readonly text: string;
  readonly byteLength: number;
  private readonly lines: LineIndex;

  constructor(filename: string, text: string, byteLength: number) {
    this.filename = filename;
    this.text = text;
    this.byteLength = byteLength;
    this.lines = new LineIndex(text);
  }

  static fromBytes(bytes: Uint8Array, filename: string): SourceFile {
    return new SourceFile(filename, decodeUtf8(bytes), bytes.byteLength);
  }

  get lineCount(): number {
    return this.lines.lineCount;
  }

  /** Builds a `SourceLocation` for a range, filling in the line numbers. */
  locate(
    offset: number,
    length: number,
    extra?: { jsonPointer?: string; yamlPath?: string },
  ): SourceLocation {
    const { startLine, endLine } = this.lines.rangeLines(offset, length);
    const location: SourceLocation = {
      file: this.filename,
      offset,
      length,
      startLine,
      endLine,
    };
    if (extra?.jsonPointer !== undefined) {
      location.jsonPointer = extra.jsonPointer;
    }
    if (extra?.yamlPath !== undefined) {
      location.yamlPath = extra.yamlPath;
    }
    return location;
  }

  /** The raw text a location covers, for the Native Lockfile View. */
  excerpt(location: SourceLocation): string {
    return this.text.slice(location.offset, location.offset + location.length);
  }

  /**
   * The full lines a location touches, plus `context` lines either side.
   *
   * Highlighting an exact range is precise but disorienting — showing the
   * surrounding lines is what lets someone recognize where in the file they are.
   */
  excerptLines(
    location: SourceLocation,
    context = 2,
  ): { text: string; firstLine: number } {
    const startLine = Math.max((location.startLine ?? 1) - context, 1);
    const endLine = Math.min(
      (location.endLine ?? startLine) + context,
      this.lineCount,
    );
    const from = this.lines.offsetOfLine(startLine);
    const to =
      endLine >= this.lineCount
        ? this.text.length
        : this.lines.offsetOfLine(endLine + 1);
    return { text: this.text.slice(from, to), firstLine: startLine };
  }
}

/**
 * Decodes UTF-8, tolerating a byte order mark.
 *
 * A BOM is common in lockfiles committed from Windows editors and would
 * otherwise become an invisible leading character that breaks the very first
 * key lookup. `TextDecoder` strips it for us, and is available in every
 * environment core targets.
 */
function decodeUtf8(bytes: Uint8Array): string {
  const decoder = new TextDecoder("utf-8", { fatal: false, ignoreBOM: false });
  return decoder.decode(bytes);
}
