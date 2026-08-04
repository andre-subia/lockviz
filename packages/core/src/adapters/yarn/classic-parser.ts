/**
 * A line parser for Yarn Classic's `yarn.lock`.
 *
 * The format is not YAML despite looking like it: keys are unquoted-or-quoted
 * comma-separated descriptors, values are bare or quoted, and there is no
 * document structure beyond two levels of indentation. Handing it to a YAML
 * parser works by accident on simple files and breaks on real ones.
 *
 * Parsing by line has a second benefit that matters here: line numbers come for
 * free, so every entry can point back at exactly where it was written.
 */

export interface ClassicEntry {
  /** Every `name@range` descriptor that resolves to this entry. */
  descriptors: string[];
  version: string | null;
  resolved?: string;
  integrity?: string;
  dependencies: Record<string, string>;
  optionalDependencies: Record<string, string>;
  peerDependencies: Record<string, string>;
  /** Anything else, kept rather than dropped. */
  extra: Record<string, string>;
  startLine: number;
  endLine: number;
  startOffset: number;
  endOffset: number;
}

/** A `name@range` descriptor split into its parts, scopes handled. */
export function splitDescriptor(descriptor: string): {
  name: string;
  range: string;
} {
  const at = descriptor.lastIndexOf("@");
  if (at <= 0) return { name: descriptor, range: "" };
  return { name: descriptor.slice(0, at), range: descriptor.slice(at + 1) };
}

function unquote(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' || first === "'") && first === last) {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

/** Splits a header line into descriptors, respecting quoted commas. */
function splitDescriptors(header: string): string[] {
  const withoutColon = header.replace(/:\s*$/, "");
  const parts: string[] = [];
  let current = "";
  let quote: string | null = null;

  for (const char of withoutColon) {
    if (quote !== null) {
      if (char === quote) quote = null;
      else current += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === ",") {
      if (current.trim() !== "") parts.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim() !== "") parts.push(current.trim());

  return parts;
}

const INDENT_TWO = /^ {2}\S/;
const INDENT_FOUR = /^ {4}\S/;

/** The indented blocks that hold `name "range"` pairs. */
type SectionName = "dependencies" | "optionalDependencies" | "peerDependencies";

/** Resolves a section name to the bucket it fills on an entry. Written as a
 * switch rather than an index so the write is type-checked per branch. */
function bucketFor(entry: ClassicEntry, section: SectionName) {
  switch (section) {
    case "dependencies":
      return entry.dependencies;
    case "optionalDependencies":
      return entry.optionalDependencies;
    case "peerDependencies":
      return entry.peerDependencies;
  }
}

/**
 * Parses a Yarn Classic lockfile into its entries.
 *
 * Never throws. A malformed block is skipped with the rest of the file still
 * parsed, because a lockfile someone hand-edited is a common reason to open a
 * debugger in the first place.
 */
export function parseClassicLockfile(text: string): ClassicEntry[] {
  const lines = text.split("\n");
  const entries: ClassicEntry[] = [];

  // Offset of the first character of each line, so entries can report ranges.
  const lineOffsets: number[] = [];
  let offset = 0;
  for (const line of lines) {
    lineOffsets.push(offset);
    offset += line.length + 1;
  }

  let current: ClassicEntry | null = null;
  let section: SectionName | null = null;

  const finish = (endLineIndex: number) => {
    if (current === null) return;
    current.endLine = endLineIndex + 1;
    current.endOffset =
      (lineOffsets[endLineIndex] ?? 0) + (lines[endLineIndex]?.length ?? 0);
    entries.push(current);
    current = null;
    section = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (trimmed === "" || trimmed.startsWith("#")) continue;

    // A non-indented line starts a new entry.
    if (!line.startsWith(" ")) {
      finish(i - 1);
      const descriptors = splitDescriptors(line).map(unquote);
      if (descriptors.length === 0) continue;

      current = {
        descriptors,
        version: null,
        dependencies: {},
        optionalDependencies: {},
        peerDependencies: {},
        extra: {},
        startLine: i + 1,
        endLine: i + 1,
        startOffset: lineOffsets[i] ?? 0,
        endOffset: (lineOffsets[i] ?? 0) + line.length,
      };
      continue;
    }

    if (current === null) continue;

    if (INDENT_FOUR.test(line) && section !== null) {
      // `    name "range"` inside a dependencies block.
      const match = /^\s+(.+?)\s+(.+)$/.exec(line);
      if (match?.[1] !== undefined && match[2] !== undefined) {
        bucketFor(current, section)[unquote(match[1])] = unquote(match[2]);
      }
      continue;
    }

    if (INDENT_TWO.test(line)) {
      const blockMatch =
        /^\s{2}(dependencies|optionalDependencies|peerDependencies):\s*$/.exec(
          line,
        );
      if (blockMatch?.[1] !== undefined) {
        section = blockMatch[1] as SectionName;
        continue;
      }

      section = null;
      const match = /^\s{2}(\S+)\s+(.+)$/.exec(line);
      if (match?.[1] === undefined || match[2] === undefined) continue;

      const key = unquote(match[1]);
      const value = unquote(match[2]);

      if (key === "version") current.version = value;
      else if (key === "resolved") current.resolved = value;
      else if (key === "integrity") current.integrity = value;
      else current.extra[key] = value;
    }
  }

  finish(lines.length - 1);

  return entries;
}
