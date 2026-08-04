import type {
  DependencyKind,
  EvidenceLevel,
  PackageInstance,
  PackageSource,
} from "@lockviz/core";

/**
 * The visual grammar, as code.
 *
 * Every mark in every view goes through this module. Views never pick their own
 * colours or shapes — that is what keeps twelve views consistent, and what stops
 * the graph from drifting back into a rainbow of per-package hues.
 *
 * The rule each function below enforces: **no state is signalled by colour
 * alone**. Shape, icon, line style and label always carry the same information
 * in parallel.
 */

/** Where a node sits relative to the current selection. Drives colour. */
export type FocusRole =
  | "selected"
  /** On a path from the selection outward: what it depends on. */
  | "dependency"
  /** On a path into the selection: what depends on it. */
  | "dependent"
  /** Visible for context but not on any path through the selection. */
  | "context"
  /** No selection is active. */
  | "neutral";

/** The shape a node is drawn as. Shape carries package *kind*, so kind survives
 * greyscale, colour blindness and a projector with terrible contrast. */
export type NodeShape =
  | "circle" // an ordinary registry dependency
  | "rounded-rect" // a workspace
  | "hexagon" // a peer dependency
  | "diamond" // an optional dependency
  | "square" // a git package
  | "folder" // a local file or link package
  | "dashed-circle" // an inferred relationship
  | "question"; // information the format cannot provide

export interface NodeStyle {
  shape: NodeShape;
  /** CSS custom property name, never a literal hex — the palette stays in one
   * place and the colour-blind-safe mode can override it. */
  colorVar: string;
  opacity: number;
  strokeWidth: number;
  /** A short glyph drawn on or beside the node. Never decorative. */
  icon?: string;
  /** Read by screen readers and shown in the equivalent table. */
  label: string;
}

export interface EdgeStyle {
  colorVar: string;
  width: string;
  /** SVG `stroke-dasharray`, or `undefined` for a solid line. */
  dash?: string;
  /** Drawn as two parallel strokes — used for workspace links. */
  doubled?: boolean;
  opacity: number;
  marker: "arrow";
  label: string;
}

const OPACITY = {
  selected: 1,
  default: 0.85,
  secondary: 0.6,
  context: 0.25,
  disabled: 0.12,
} as const;

/**
 * The shape for a node.
 *
 * Order matters: evidence beats everything, because "we are not sure this is
 * real" is more important than what kind of thing it is. A node whose existence
 * is inferred must never look like one the lockfile stated.
 */
export function nodeShape(node: PackageInstance): NodeShape {
  if (node.version === null) return "question";
  if (node.isRoot || node.source === "workspace") return "rounded-rect";

  switch (node.source) {
    case "git":
      return "square";
    case "file":
      return "folder";
    case "unknown":
      return "question";
    default:
      return "circle";
  }
}

/**
 * The colour for a node, by its role relative to the selection.
 *
 * This is the single most important encoding in the app: it turns "here is a
 * graph" into "here is what this package pulls in, and here is what breaks if
 * you touch it".
 */
export function nodeStyle(
  node: PackageInstance,
  role: FocusRole,
  options?: { hasSelection?: boolean },
): NodeStyle {
  const shape = nodeShape(node);
  const hasSelection = options?.hasSelection ?? role !== "neutral";

  const base: Omit<NodeStyle, "colorVar" | "opacity" | "label"> = {
    shape,
    strokeWidth: role === "selected" ? 2 : 1,
  };

  switch (role) {
    case "selected":
      return {
        ...base,
        colorVar: "--selected",
        opacity: OPACITY.selected,
        strokeWidth: 2,
        label: "selected",
      };
    case "dependency":
      return {
        ...base,
        colorVar: "--dependency",
        opacity: OPACITY.default,
        label: "required by the selection",
      };
    case "dependent":
      return {
        ...base,
        colorVar: "--dependent",
        opacity: OPACITY.default,
        label: "depends on the selection",
      };
    case "context":
      return {
        ...base,
        colorVar: "--unrelated",
        opacity: OPACITY.context,
        label: "not on a path through the selection",
      };
    default:
      return {
        ...base,
        colorVar: sourceColorVar(node.source),
        opacity: hasSelection ? OPACITY.secondary : OPACITY.default,
        label: node.source,
      };
  }
}

function sourceColorVar(source: PackageSource): string {
  switch (source) {
    case "workspace":
      return "--workspace";
    case "git":
    case "url":
      return "--warning";
    case "unknown":
      return "--unknown";
    default:
      return "--text-secondary";
  }
}

/**
 * A badge for a package's state.
 *
 * Separate from the node's colour on purpose. A red node could mean a
 * vulnerability, a duplicate, a peer conflict or a missing integrity hash —
 * collapsing four different problems into one colour is how a reader learns to
 * ignore the colour. Each gets its own icon and its own words.
 */
export type NodeBadge =
  | "vulnerable-critical"
  | "vulnerable-high"
  | "duplicate-version"
  | "peer-conflict"
  | "missing-integrity"
  | "git-source"
  | "inferred"
  | "unknown";

export const BADGES: Record<
  NodeBadge,
  { icon: string; colorVar: string; strokeWidth: number; label: string }
> = {
  "vulnerable-critical": {
    icon: "!",
    colorVar: "--critical",
    strokeWidth: 3,
    label: "Critical vulnerability",
  },
  "vulnerable-high": {
    icon: "!",
    colorVar: "--high-risk",
    strokeWidth: 2,
    label: "High severity vulnerability",
  },
  "duplicate-version": {
    icon: "⧉",
    colorVar: "--warning",
    strokeWidth: 2,
    label: "Another version of this package is also installed",
  },
  "peer-conflict": {
    icon: "⛓",
    colorVar: "--peer-dependency",
    strokeWidth: 2,
    label: "Peer dependency conflict",
  },
  "missing-integrity": {
    icon: "⚿",
    colorVar: "--warning",
    strokeWidth: 2,
    label: "No integrity hash recorded",
  },
  "git-source": {
    icon: "⑂",
    colorVar: "--warning",
    strokeWidth: 1,
    label: "Installed from a git repository",
  },
  inferred: {
    icon: "≈",
    colorVar: "--inferred",
    strokeWidth: 1,
    label: "Inferred, not stated by the lockfile",
  },
  unknown: {
    icon: "?",
    colorVar: "--unknown",
    strokeWidth: 1,
    label: "The lockfile does not record this",
  },
};

/**
 * The style for an edge.
 *
 * Line style is the primary channel and colour is secondary, which is the
 * reverse of the usual instinct. Dashed, dotted and doubled survive greyscale;
 * teal versus violet does not.
 */
export function edgeStyle(
  kind: DependencyKind,
  evidence: EvidenceLevel,
  role: FocusRole,
): EdgeStyle {
  const opacity =
    role === "selected"
      ? OPACITY.selected
      : role === "context"
        ? OPACITY.context
        : role === "neutral"
          ? OPACITY.secondary
          : OPACITY.default;

  const emphasised = role === "dependency" || role === "dependent";

  const byKind: Record<
    DependencyKind,
    Omit<EdgeStyle, "opacity" | "marker">
  > = {
    dependency: {
      colorVar: "--dependency",
      width: emphasised ? "var(--edge-width-emphasis)" : "var(--edge-width)",
      label: "dependency",
    },
    devDependency: {
      colorVar: "--dependency",
      width: "var(--edge-width-thin)",
      label: "dev dependency",
    },
    peerDependency: {
      colorVar: "--peer-dependency",
      width: "var(--edge-width)",
      dash: "var(--edge-dash-peer)",
      label: "peer dependency",
    },
    optionalDependency: {
      colorVar: "--optional-dependency",
      width: "var(--edge-width)",
      dash: "var(--edge-dash-optional)",
      label: "optional dependency",
    },
    workspace: {
      colorVar: "--workspace",
      width: "var(--edge-width)",
      doubled: true,
      label: "workspace link",
    },
    unknown: {
      colorVar: "--unknown",
      width: "var(--edge-width)",
      dash: "var(--edge-dash-inferred)",
      label: "kind not recorded by this lockfile",
    },
  };

  const style = byKind[kind];

  // An inferred edge is drawn differently from a stated one regardless of its
  // kind. This is the promise of the evidence system made visible.
  if (evidence === "inferred") {
    return {
      ...style,
      colorVar: "--inferred",
      dash: "var(--edge-dash-inferred)",
      opacity: Math.min(opacity, OPACITY.secondary),
      marker: "arrow",
      label: `${style.label} (inferred)`,
    };
  }

  return { ...style, opacity, marker: "arrow" };
}

/** Diff state, always accompanied by its symbol. */
export type DiffState = "added" | "removed" | "changed" | "unchanged";

export const DIFF_MARKS: Record<
  DiffState,
  { symbol: string; colorVar: string; label: string }
> = {
  added: { symbol: "+", colorVar: "--added", label: "Added" },
  removed: { symbol: "−", colorVar: "--removed", label: "Removed" },
  changed: { symbol: "→", colorVar: "--changed", label: "Changed" },
  unchanged: { symbol: "·", colorVar: "--unchanged", label: "Unchanged" },
};

/**
 * The eight group colours, cycled with a shape for groups beyond eight.
 *
 * Past eight hues, people stop being able to name a colour reliably, so a ninth
 * group reuses the first colour with a different shape — `blue circle` versus
 * `blue square` — rather than introducing a colour nobody can distinguish from
 * the one before it.
 */
const GROUP_COLORS = [
  "--group-blue",
  "--group-orange",
  "--group-green",
  "--group-pink",
  "--group-sky",
  "--group-red-orange",
  "--group-yellow",
  "--group-purple",
] as const;

const GROUP_SHAPES: NodeShape[] = ["circle", "square", "diamond", "hexagon"];

export function groupStyle(index: number): {
  colorVar: string;
  shape: NodeShape;
} {
  const safeIndex = Math.max(0, Math.trunc(index));
  const colorVar = GROUP_COLORS[safeIndex % GROUP_COLORS.length];
  const shape =
    GROUP_SHAPES[
      Math.floor(safeIndex / GROUP_COLORS.length) % GROUP_SHAPES.length
    ];

  // The modulo keeps both lookups in range. The fallbacks are there so a caller
  // passing something unexpected gets a usable style rather than `undefined`
  // quietly rendering an invisible mark.
  return { colorVar: colorVar ?? "--group-blue", shape: shape ?? "circle" };
}

/** How many distinct groups can be encoded before shapes start repeating too. */
export const MAX_DISTINGUISHABLE_GROUPS =
  GROUP_COLORS.length * GROUP_SHAPES.length;

/**
 * The node's size, from exactly one metric.
 *
 * Deliberately takes a single number and a single label. Encoding risk *and*
 * importance *and* dependency count in one radius produces a value nobody can
 * decode, and the caller is forced to say which metric is on screen so the
 * legend can state it.
 */
export function nodeRadius(
  value: number,
  domain: readonly [number, number],
  range: readonly [number, number] = [4, 14],
): number {
  const [minValue, maxValue] = domain;
  const [minRadius, maxRadius] = range;
  if (maxValue <= minValue) return minRadius;

  // Area-proportional, because a reader compares the ink, not the radius.
  const t = (value - minValue) / (maxValue - minValue);
  return Math.sqrt(
    minRadius * minRadius + t * (maxRadius * maxRadius - minRadius * minRadius),
  );
}
