import type { DependencyGraph, PackageInstance } from "@lockviz/core";

export interface Lane {
  /** One lane per package *name*, so several versions share a row and their
   * spread along the depth axis is immediately visible. */
  name: string;
  y: number;
  instances: LaneMark[];
  /** Index into the group palette, assigned per workspace. */
  groupIndex: number;
}

export interface LaneMark {
  id: string;
  node: PackageInstance;
  /** Depth from the nearest root. The X axis. */
  depth: number;
  x: number;
  y: number;
}

export interface LanesLayout {
  lanes: Lane[];
  marks: Map<string, LaneMark>;
  maxDepth: number;
  /** Edges worth drawing, already resolved to mark positions. */
  links: { from: LaneMark; to: LaneMark; edgeId: string }[];
  /** Set when the graph was too large to draw in full. */
  truncated?: { shown: number; total: number };
}

export interface LayoutOptions {
  laneHeight: number;
  depthWidth: number;
  /** Above this, lanes are dropped rather than rendering an unreadable smear. */
  maxLanes: number;
}

export const DEFAULT_LAYOUT: LayoutOptions = {
  laneHeight: 22,
  depthWidth: 190,
  maxLanes: 400,
};

/**
 * Positions every package on a lane.
 *
 * X is **depth from the nearest root**, not time. The axis is labelled as such,
 * because an unlabelled horizontal axis on a dependency graph reads as time and
 * would be a lie — a lockfile has no temporal information at all.
 *
 * Y is one lane per package name. Grouping the versions of a package onto one
 * row is what makes duplication visible at a glance: two marks on one lane at
 * different depths is exactly the "why do I have two lodashes" question.
 *
 * Lanes are ordered by depth of first appearance, so the layout reads
 * top-left to bottom-right and the roots are where a reader looks first.
 */
export function layoutLanes(
  graph: DependencyGraph,
  options: Partial<LayoutOptions> = {},
): LanesLayout {
  const { laneHeight, depthWidth, maxLanes } = {
    ...DEFAULT_LAYOUT,
    ...options,
  };

  const depths = graph.depthFromRoots();
  const byName = new Map<string, PackageInstance[]>();

  for (const node of graph.nodes) {
    const existing = byName.get(node.name);
    if (existing) existing.push(node);
    else byName.set(node.name, [node]);
  }

  // Workspaces get a group colour; everything else shares the last slot. Eight
  // colours is the cap, so a project with more workspaces reuses them with a
  // different shape rather than inventing hues nobody can name.
  const workspaceIndex = new Map<string, number>();
  for (const workspace of graph.source.workspaces) {
    workspaceIndex.set(workspace, workspaceIndex.size);
  }

  const ordered = [...byName.entries()]
    .map(([name, instances]) => ({
      name,
      instances,
      firstDepth: Math.min(
        ...instances.map(
          (node) => depths.get(node.id) ?? Number.MAX_SAFE_INTEGER,
        ),
      ),
    }))
    .sort(
      (a, b) => a.firstDepth - b.firstDepth || a.name.localeCompare(b.name),
    );

  const shown = ordered.slice(0, maxLanes);

  const lanes: Lane[] = [];
  const marks = new Map<string, LaneMark>();
  let maxDepth = 0;

  shown.forEach((entry, laneNumber) => {
    const y = laneNumber * laneHeight + laneHeight / 2;

    const laneMarks: LaneMark[] = entry.instances.map((node) => {
      // Unreachable packages have no depth. Parking them in the last column is
      // honest — the validator already reports them, and hiding them would make
      // the lane look empty for no visible reason.
      const depth = depths.get(node.id) ?? -1;
      maxDepth = Math.max(maxDepth, depth);

      const mark: LaneMark = {
        id: node.id,
        node,
        depth,
        x: depth * depthWidth,
        y,
      };
      marks.set(node.id, mark);
      return mark;
    });

    const workspace = entry.instances.find(
      (node) => node.workspace !== undefined,
    )?.workspace;

    lanes.push({
      name: entry.name,
      y,
      instances: laneMarks,
      groupIndex:
        workspace === undefined ? 0 : (workspaceIndex.get(workspace) ?? 0),
    });
  });

  // Reposition anything unreachable now that the real maximum is known.
  for (const mark of marks.values()) {
    if (mark.depth === -1) mark.x = (maxDepth + 1) * depthWidth;
  }

  const links: LanesLayout["links"] = [];
  for (const edge of graph.edges) {
    const from = marks.get(edge.from);
    const to = marks.get(edge.to);
    if (from && to) links.push({ from, to, edgeId: edge.id });
  }

  const layout: LanesLayout = { lanes, marks, maxDepth, links };
  if (shown.length < ordered.length) {
    layout.truncated = { shown: shown.length, total: ordered.length };
  }
  return layout;
}
