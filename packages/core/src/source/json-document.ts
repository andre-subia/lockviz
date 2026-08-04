import {
  findNodeAtLocation,
  getNodeValue,
  type JSONPath,
  type Node,
  type ParseError,
  parseTree,
  printParseErrorCode,
} from "jsonc-parser";
import type { SourceLocation } from "../model/evidence.js";
import type { SourceFile } from "./source-file.js";

/**
 * A JSON or JSONC document that remembers where everything came from.
 *
 * `JSON.parse` is deliberately not used anywhere in the parsing path: it throws
 * away positions, and position is what makes "open the line this node came
 * from" possible. `jsonc-parser` keeps offsets and also tolerates the trailing
 * commas that `bun.lock` legally contains.
 */
export class JsonDocument {
  readonly source: SourceFile;
  readonly errors: ParseError[] = [];
  private readonly root: Node | undefined;

  constructor(source: SourceFile, options?: { allowTrailingComma?: boolean }) {
    this.source = source;
    this.root = parseTree(source.text, this.errors, {
      allowTrailingComma: options?.allowTrailingComma ?? false,
      disallowComments: false,
    });
  }

  /** True when the document could not be parsed into a usable tree at all. */
  get failed(): boolean {
    return this.root === undefined;
  }

  /** Syntax problems, as readable sentences with line numbers. */
  describeErrors(): string[] {
    return this.errors.map((error) => {
      const line = this.source.locate(error.offset, error.length).startLine;
      return `${printParseErrorCode(error.error)} at line ${line ?? "?"}.`;
    });
  }

  /** The whole document as a plain value. */
  value(): unknown {
    return this.root === undefined ? undefined : getNodeValue(this.root);
  }

  /** The value at a path, or `undefined` if the path does not exist. */
  valueAt(path: JSONPath): unknown {
    const node = this.nodeAt(path);
    return node === undefined ? undefined : getNodeValue(node);
  }

  /** Keys of the object at a path, in document order. */
  keysAt(path: JSONPath): string[] {
    const node = this.nodeAt(path);
    if (node?.type !== "object") return [];
    const keys: string[] = [];
    for (const property of node.children ?? []) {
      const key = property.children?.[0];
      if (key?.type === "string" && typeof key.value === "string") {
        keys.push(key.value);
      }
    }
    return keys;
  }

  /** Where a path is written in the file, including its key. */
  locate(path: JSONPath): SourceLocation | undefined {
    const node = this.nodeAt(path);
    if (node === undefined) return undefined;

    // Prefer the whole `"key": value` property so the highlight includes the
    // name — a range covering only the value is hard to recognize in context.
    const target = node.parent?.type === "property" ? node.parent : node;
    return this.source.locate(target.offset, target.length, {
      jsonPointer: toJsonPointer(path),
    });
  }

  private nodeAt(path: JSONPath): Node | undefined {
    return this.root === undefined
      ? undefined
      : findNodeAtLocation(this.root, path);
  }
}

/** RFC 6901 pointer, which is how the Native Lockfile View addresses a node. */
export function toJsonPointer(path: JSONPath): string {
  if (path.length === 0) return "";
  return path
    .map((segment) =>
      typeof segment === "number"
        ? `/${segment}`
        : `/${segment.replace(/~/g, "~0").replace(/\//g, "~1")}`,
    )
    .join("");
}
