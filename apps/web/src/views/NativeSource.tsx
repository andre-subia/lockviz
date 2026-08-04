import type { PackageInstance, SourceLocation } from "@lockviz/core";
import { useMemo } from "react";

interface NativeSourceProps {
  /** The original file text, kept in memory so nothing is re-read or re-fetched. */
  text: string;
  node: PackageInstance;
}

/** Lines of context shown either side of the highlighted range. */
const CONTEXT_LINES = 4;

/**
 * The exact lines a package came from.
 *
 * This is the view that makes every other answer checkable. A reader who does
 * not believe a claim can open the file at the line that produced it and see
 * for themselves — which is the difference between a tool that asserts and a
 * tool that shows its work.
 *
 * The text is the *original bytes as decoded*, never a re-serialization. A
 * pretty-printed reconstruction would show line numbers that do not exist in
 * the file the reader has open in their editor.
 */
export function NativeSource({ text, node }: NativeSourceProps) {
  const location = node.sourceLocation;

  const excerpt = useMemo(
    () => (location ? extractLines(text, location) : null),
    [text, location],
  );

  if (!location || !excerpt) {
    return (
      <section className="native">
        <h4 className="panel__subheading">Where this came from</h4>
        <p className="panel__empty">
          This parser did not record a location for <code>{node.name}</code>. It
          was derived rather than read from a specific place in the file.
        </p>
      </section>
    );
  }

  return (
    <section className="native">
      <h4 className="panel__subheading">
        Where this came from
        <span className="native__path">
          {location.file} · line {location.startLine}
          {location.endLine && location.endLine !== location.startLine
            ? `–${location.endLine}`
            : ""}
        </span>
      </h4>

      {node.nativeKey && (
        <p className="native__key">
          Native key: <code>{node.nativeKey}</code>
        </p>
      )}

      <pre className="native__code">
        <code>
          {excerpt.lines.map((line) => (
            <span
              className="native__line"
              data-highlighted={line.highlighted}
              key={line.number}
            >
              <span aria-hidden="true" className="native__gutter">
                {line.number}
              </span>
              {line.highlighted && (
                <span className="sr-only">
                  Line {line.number}, part of this entry:
                </span>
              )}
              <span className="native__text">{line.text || " "}</span>
            </span>
          ))}
        </code>
      </pre>
    </section>
  );
}

interface ExcerptLine {
  number: number;
  text: string;
  highlighted: boolean;
}

/**
 * Pulls the lines around a location out of the file.
 *
 * Highlighting only the exact byte range is precise and disorienting — a reader
 * needs the surrounding lines to recognize where in a ten-thousand-line file
 * they are.
 */
function extractLines(
  text: string,
  location: SourceLocation,
): { lines: ExcerptLine[] } | null {
  const startLine = location.startLine;
  if (startLine === undefined) return null;

  const endLine = location.endLine ?? startLine;
  const all = text.split("\n");

  const from = Math.max(startLine - CONTEXT_LINES, 1);
  const to = Math.min(endLine + CONTEXT_LINES, all.length);

  const lines: ExcerptLine[] = [];
  for (let number = from; number <= to; number++) {
    lines.push({
      number,
      text: all[number - 1] ?? "",
      highlighted: number >= startLine && number <= endLine,
    });
  }

  return { lines };
}
