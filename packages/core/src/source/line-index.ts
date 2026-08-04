/**
 * Turns byte offsets into line and column numbers.
 *
 * Parsers report positions as offsets because that is what `jsonc-parser` and
 * `yaml` give us, but a person reading the Native Lockfile View needs "line
 * 4211". Building the newline table once and binary-searching it keeps that
 * conversion off the hot path — a 40 MB lockfile has millions of offsets to
 * translate and scanning from the start each time would be quadratic.
 */
export class LineIndex {
  /** Offset of the first character of each line. `lineStarts[0]` is always 0. */
  private readonly lineStarts: number[];

  constructor(text: string) {
    const starts = [0];
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10 /* \n */) {
        starts.push(i + 1);
      }
    }
    this.lineStarts = starts;
  }

  get lineCount(): number {
    return this.lineStarts.length;
  }

  /**
   * 1-based line and column for a character offset.
   *
   * Offsets past the end clamp to the last line rather than throwing: a
   * truncated or malformed lockfile should still be viewable, and a slightly
   * wrong highlight beats a crash.
   */
  positionAt(offset: number): { line: number; column: number } {
    const clamped = Math.max(0, offset);

    let low = 0;
    let high = this.lineStarts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      // biome-ignore lint/style/noNonNullAssertion: mid is within array bounds
      if (this.lineStarts[mid]! <= clamped) {
        low = mid;
      } else {
        high = mid - 1;
      }
    }

    // biome-ignore lint/style/noNonNullAssertion: low is within array bounds
    const lineStart = this.lineStarts[low]!;
    return { line: low + 1, column: clamped - lineStart + 1 };
  }

  /** 1-based first and last line covered by a range. */
  rangeLines(
    offset: number,
    length: number,
  ): {
    startLine: number;
    endLine: number;
  } {
    const start = this.positionAt(offset);
    // A zero-length range sits entirely on its start line; subtracting one from
    // the end offset would otherwise walk it back onto the previous line.
    const endOffset = length > 0 ? offset + length - 1 : offset;
    const end = this.positionAt(endOffset);
    return { startLine: start.line, endLine: end.line };
  }

  /** Character offset where a 1-based line begins, for scrolling to a line. */
  offsetOfLine(line: number): number {
    const index = Math.min(Math.max(line - 1, 0), this.lineStarts.length - 1);
    // biome-ignore lint/style/noNonNullAssertion: index is clamped in bounds
    return this.lineStarts[index]!;
  }
}
