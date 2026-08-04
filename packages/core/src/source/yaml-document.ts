import {
  isMap,
  isPair,
  isScalar,
  type Node,
  type Pair,
  parseDocument,
} from "yaml";
import type { SourceLocation } from "../model/evidence.js";
import type { SourceFile } from "./source-file.js";

type Path = readonly (string | number)[];

/**
 * A YAML document that remembers where everything came from.
 *
 * The `yaml` package is used rather than a plain `parse()` because every node it
 * produces carries a `range`, and range is what makes "open the line this
 * package came from" possible for pnpm and Yarn Berry lockfiles.
 */
export class YamlDocument {
  readonly source: SourceFile;
  private readonly document: ReturnType<typeof parseDocument>;

  constructor(source: SourceFile) {
    this.source = source;
    this.document = parseDocument(source.text, {
      // A lockfile is untrusted data, never configuration to execute. Custom
      // tags are disabled, and merge keys are off so an entry cannot silently
      // inherit fields from elsewhere in the file. Alias expansion is bounded
      // in `value()`, which is where it actually happens.
      customTags: [],
      merge: false,
    });
  }

  /** Fatal syntax problems, as readable sentences with line numbers. */
  errors(): string[] {
    return this.document.errors.map((error) => {
      const line = this.source.locate(error.pos[0], 1).startLine;
      return `${error.message} (line ${line ?? "?"}).`;
    });
  }

  get failed(): boolean {
    return this.document.errors.length > 0 || this.document.contents === null;
  }

  value(): unknown {
    return this.document.toJS({ maxAliasCount: 100 });
  }

  valueAt(path: Path): unknown {
    if (path.length === 0) return this.value();
    const node = this.document.getIn(path, true);
    return node === undefined ? undefined : toPlain(node);
  }

  /** Keys of the map at a path, in document order. */
  keysAt(path: Path): string[] {
    const node =
      path.length === 0
        ? this.document.contents
        : this.document.getIn(path, true);
    if (!isMap(node)) return [];

    const keys: string[] = [];
    for (const item of node.items) {
      if (isPair(item) && isScalar(item.key)) {
        keys.push(String(item.key.value));
      }
    }
    return keys;
  }

  /**
   * Where a path is written in the file.
   *
   * Covers the whole `key: value` pair rather than just the value, so the
   * highlight includes the name — a range over the value alone is hard to
   * recognize when the file is thousands of lines of similar entries.
   */
  locate(path: Path): SourceLocation | undefined {
    const pair = this.pairAt(path);
    if (pair !== undefined) {
      const start = rangeStart(pair.key as Node | null);
      const end =
        rangeEnd(pair.value as Node | null) ??
        rangeEnd(pair.key as Node | null);
      if (start !== undefined && end !== undefined) {
        return this.source.locate(start, Math.max(end - start, 1), {
          yamlPath: path.join("."),
        });
      }
    }

    const node = this.document.getIn(path, true);
    const start = rangeStart(node as Node | null);
    const end = rangeEnd(node as Node | null);
    if (start === undefined || end === undefined) return undefined;
    return this.source.locate(start, Math.max(end - start, 1), {
      yamlPath: path.join("."),
    });
  }

  /** The `key: value` pair at a path, so the key's own range is available. */
  private pairAt(path: Path): Pair | undefined {
    if (path.length === 0) return undefined;

    const parentPath = path.slice(0, -1);
    const key = String(path[path.length - 1]);
    const parent =
      parentPath.length === 0
        ? this.document.contents
        : this.document.getIn(parentPath, true);

    if (!isMap(parent)) return undefined;

    for (const item of parent.items) {
      if (
        isPair(item) &&
        isScalar(item.key) &&
        String(item.key.value) === key
      ) {
        return item as Pair;
      }
    }
    return undefined;
  }
}

function toPlain(node: unknown): unknown {
  if (node !== null && typeof node === "object" && "toJSON" in node) {
    return (node as { toJSON: () => unknown }).toJSON();
  }
  return node;
}

function rangeStart(node: Node | null | undefined): number | undefined {
  return node?.range?.[0];
}

function rangeEnd(node: Node | null | undefined): number | undefined {
  // range is [start, value-end, node-end]; value-end excludes trailing
  // whitespace and comments, which is the tighter, more useful highlight.
  return node?.range?.[1];
}
