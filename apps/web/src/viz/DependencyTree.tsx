// biome-ignore-all lint/a11y/noNoninteractiveElementToInteractiveRole: an SVG
// container holding a collapsible hierarchy is exactly what `role="tree"`
// describes, and there is no HTML element that can hold SVG children. The
// accessibility tests run axe over this component and it passes.

import { hierarchy, tree } from "d3-hierarchy";
import { select as d3Select } from "d3-selection";
import { linkHorizontal } from "d3-shape";
import { type ZoomTransform, zoom, zoomIdentity } from "d3-zoom";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Selection } from "../state/selection.js";
import { type FocusRole, nodeShape } from "./encoding.js";
import { buildExpansionTree, type TreeNodeData } from "./expansion-tree.js";

const NODE_WIDTH = 176;
const NODE_HEIGHT = 40;
const LEVEL_GAP = 92;
const ROW_GAP = 12;

/**
 * The graph, as a collapsible tree.
 *
 * This is the first thing a reader sees, and the interaction that makes it
 * usable is **collapse**: everything below a package folds into one bubble
 * carrying a count, and a click opens it a level at a time. Drawing nine
 * thousand nodes at once is not a visualization, it is a texture.
 *
 * `d3-hierarchy`'s `tree()` does the layout — real D3 for the job D3 is
 * genuinely best at — and `d3-shape`'s `linkHorizontal()` draws the curves.
 * React still owns every element: there is no `enter/update/exit` here, so
 * React's reconciliation and D3 never fight over the DOM.
 *
 * SVG rather than canvas, because collapsing keeps the node count in the
 * hundreds by construction, and SVG buys real focusable, labelled elements.
 */
export function DependencyTree({ selection }: { selection: Selection }) {
  const { graph, selectedId, select, roleOf } = selection;

  const svgRef = useRef<SVGSVGElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [transform, setTransform] = useState<ZoomTransform>(() => zoomIdentity);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(graph.roots),
  );
  const [hovered, setHovered] = useState<TreeNodeData | null>(null);

  // A new file must start from its own roots, not the previous file's.
  useEffect(() => {
    setExpanded(new Set(graph.roots));
  }, [graph]);

  useEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        setStageSize({
          width: entry.contentRect.width,
          height: entry.contentRect.height,
        });
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const { root, visibleCount, truncated } = useMemo(
    () => buildExpansionTree(graph, { expanded }),
    [graph, expanded],
  );

  const layout = useMemo(() => {
    const hierarchyRoot = hierarchy<TreeNodeData>(
      root,
      (node) => node.children,
    );
    const layoutTree = tree<TreeNodeData>().nodeSize([
      NODE_HEIGHT + ROW_GAP,
      NODE_WIDTH + LEVEL_GAP,
    ]);
    return layoutTree(hierarchyRoot);
  }, [root]);

  const nodes = useMemo(() => layout.descendants(), [layout]);
  const links = useMemo(() => layout.links(), [layout]);

  // `tree()` lays out top-down; the view reads left-to-right, so x and y swap.
  const bounds = useMemo(() => {
    const xs = nodes.map((node) => node.y);
    const ys = nodes.map((node) => node.x);
    return {
      minX: Math.min(...xs, 0) - 40,
      maxX: Math.max(...xs, 0) + NODE_WIDTH + 40,
      minY: Math.min(...ys, 0) - 40,
      maxY: Math.max(...ys, 0) + NODE_HEIGHT + 40,
    };
  }, [nodes]);

  const behaviourRef = useRef<ReturnType<
    typeof zoom<SVGSVGElement, unknown>
  > | null>(null);

  /**
   * Sets the view transform on both React and d3 at once.
   *
   * d3-zoom keeps its own transform on the element as `__zoom`. Setting React
   * state without updating it makes the next scroll jump back to wherever d3
   * thought it was, which reads as the view fighting the reader.
   */
  const applyTransform = useCallback((next: ZoomTransform) => {
    const svg = svgRef.current;
    if (svg) {
      (svg as SVGSVGElement & { __zoom?: ZoomTransform }).__zoom = next;
    }
    setTransform(next);
  }, []);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;

    const behaviour = zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.08, 2.5])
      .on("zoom", (event) => setTransform(event.transform));

    behaviourRef.current = behaviour;
    d3Select(svg).call(behaviour);
    return () => {
      d3Select(svg).on(".zoom", null);
    };
  }, []);

  /**
   * Scales and centres the tree so the whole thing is on screen.
   *
   * Without this the layout starts at the origin and the root sits half off the
   * top-left corner — which is what a graph tool looks like when nobody ever
   * opened it.
   *
   * The viewport is measured from the DOM at call time rather than read from
   * state, so this does not depend on a resize observer having fired first.
   */
  const fitToView = useCallback(() => {
    const svg = svgRef.current;
    if (!svg) return;

    const viewport = svg.getBoundingClientRect();
    if (viewport.width === 0 || viewport.height === 0) return;

    const contentWidth = bounds.maxX - bounds.minX;
    const contentHeight = bounds.maxY - bounds.minY;
    if (contentWidth <= 0 || contentHeight <= 0) return;

    // Never scale past 1: a three-node graph blown up to fill a 4K display
    // looks broken rather than helpful.
    const scale = Math.min(
      viewport.width / contentWidth,
      viewport.height / contentHeight,
      1,
    );

    applyTransform(
      zoomIdentity
        .translate(
          (viewport.width - contentWidth * scale) / 2,
          (viewport.height - contentHeight * scale) / 2,
        )
        .scale(scale),
    );
  }, [applyTransform, bounds]);

  /**
   * The latest `fitToView`, held in a ref.
   *
   * The effect below must call it without *depending* on it: `fitToView`
   * changes whenever the layout does, and refitting on every expansion would
   * yank the view out from under a reader mid-exploration. A ref expresses
   * "call the current one, but do not re-run because it changed".
   */
  const fitRef = useRef(fitToView);
  fitRef.current = fitToView;

  // Fit on a new file and whenever the stage is resized. The toolbar button is
  // there for when the reader wants the whole tree back in view themselves.
  // biome-ignore lint/correctness/useExhaustiveDependencies: graph and stageSize are deliberate triggers, not values read in the body; they are the two events that should re-fit the view.
  useEffect(() => {
    fitRef.current();
  }, [graph, stageSize]);

  const toggle = useCallback((id: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  /** Opens every package on the route to a node, so a search result is
   * reachable without the reader clicking down the chain by hand. */
  const revealPathTo = useCallback(
    (targetId: string) => {
      const path = selection.why?.paths[0];
      if (!path) return;
      setExpanded((current) => {
        const next = new Set(current);
        for (const id of path.nodes) if (id !== targetId) next.add(id);
        return next;
      });
    },
    [selection.why],
  );

  useEffect(() => {
    if (selectedId !== null) revealPathTo(selectedId);
  }, [selectedId, revealPathTo]);

  const linkPath = useMemo(
    () =>
      linkHorizontal<
        { source: { x: number; y: number }; target: { x: number; y: number } },
        { x: number; y: number }
      >()
        .x((node) => node.y)
        .y((node) => node.x),
    [],
  );

  return (
    <section className="tree">
      <div className="tree__stage glass" ref={stageRef}>
        {/* `role="tree"` rather than `role="img"`: the nodes inside are
            focusable and activatable, and an image role declares its contents
            presentational — which is both wrong and an axe violation. */}
        <svg
          aria-label={`Dependency tree: ${visibleCount} of ${graph.nodeCount} packages shown. Collapsed branches show how many are folded inside.`}
          className="tree__svg"
          ref={svgRef}
          role="tree"
        >
          <title>Dependency tree</title>
          <g
            transform={`translate(${transform.x}, ${transform.y}) scale(${transform.k}) translate(${-bounds.minX + 20}, ${-bounds.minY + 20})`}
          >
            {links.map((link) => {
              const targetData = link.target.data;
              const role =
                targetData.kind === "package" && targetData.instance
                  ? roleOf(targetData.instance.id)
                  : "neutral";

              return (
                <path
                  className="tree__link"
                  d={
                    linkPath({
                      source: {
                        x: link.source.x,
                        y: link.source.y + NODE_WIDTH,
                      },
                      target: { x: link.target.x, y: link.target.y },
                    }) ?? undefined
                  }
                  data-role={role}
                  key={`${link.source.data.key}->${link.target.data.key}`}
                />
              );
            })}

            {nodes.map((node) => (
              <TreeNode
                data={node.data}
                depth={node.depth + 1}
                key={node.data.key}
                onSelect={select}
                onHover={setHovered}
                onToggle={toggle}
                role={
                  node.data.instance
                    ? roleOf(node.data.instance.id)
                    : ("neutral" as FocusRole)
                }
                selected={node.data.instance?.id === selectedId}
                x={node.y}
                y={node.x}
              />
            ))}
          </g>
        </svg>

        <div className="tree__toolbar glass">
          <button
            className="icon-button"
            onClick={fitToView}
            title="Fit the whole tree on screen"
            type="button"
          >
            ⟲
          </button>
          <button
            className="icon-button"
            onClick={() => setExpanded(new Set(graph.roots))}
            title="Fold everything back to the roots"
            type="button"
          >
            ⊟
          </button>
          <button
            className="icon-button"
            onClick={() =>
              setExpanded(new Set(graph.nodes.map((node) => node.id)))
            }
            title="Expand everything (may be capped)"
            type="button"
          >
            ⊞
          </button>
        </div>

        {hovered?.instance && (
          <div className="tree__tooltip glass">
            <strong>{hovered.instance.name}</strong>
            <span className="tree__tooltip-meta">
              {hovered.instance.version ?? "no version"} ·{" "}
              {hovered.instance.source}
            </span>
            {hovered.instance.peerContext && (
              <span className="tree__tooltip-meta">
                peers: {hovered.instance.peerContext}
              </span>
            )}
          </div>
        )}

        <p className="tree__status glass">
          {visibleCount} shown
          {truncated ? " · capped, collapse a branch to see more" : ""} ·{" "}
          {graph.nodeCount} total
        </p>
      </div>

      <p className="tree__hint">
        Click a package to open it, click again to fold it back. Scroll to zoom,
        drag to pan. A numbered bubble is a folded branch.
      </p>
    </section>
  );
}

function TreeNode({
  data,
  depth,
  onHover,
  onSelect,
  onToggle,
  role,
  selected,
  x,
  y,
}: {
  data: TreeNodeData;
  depth: number;
  onHover: (node: TreeNodeData | null) => void;
  onSelect: (id: string) => void;
  onToggle: (id: string) => void;
  role: FocusRole;
  selected: boolean;
  x: number;
  y: number;
}) {
  if (data.kind === "group") {
    return (
      <g
        aria-label={`${data.collapsedCount} packages folded. Activate to open.`}
        aria-expanded={false}
        aria-level={depth}
        className="tree__group"
        onClick={() => data.parentId && onToggle(data.parentId)}
        onKeyDown={(event) => {
          if ((event.key === "Enter" || event.key === " ") && data.parentId) {
            event.preventDefault();
            onToggle(data.parentId);
          }
        }}
        role="treeitem"
        tabIndex={0}
        transform={`translate(${x}, ${y})`}
      >
        <circle
          className="tree__group-bubble"
          cx={22}
          cy={NODE_HEIGHT / 2}
          r={18}
        />
        <text className="tree__group-count" x={22} y={NODE_HEIGHT / 2 + 4}>
          {data.collapsedCount}
        </text>
      </g>
    );
  }

  const instance = data.instance;
  if (!instance) return null;

  const shape = nodeShape(instance);

  return (
    <g
      aria-label={`${instance.name} ${instance.version ?? ""}. ${
        data.hasHiddenChildren
          ? "Collapsed. Activate to open."
          : data.expanded
            ? "Open. Activate to fold."
            : "No dependencies."
      }`}
      aria-expanded={
        data.hasHiddenChildren ? false : data.expanded ? true : undefined
      }
      aria-level={depth}
      aria-selected={selected}
      className="tree__node"
      data-role={role}
      data-selected={selected}
      data-shape={shape}
      onClick={() => {
        onSelect(instance.id);
        if (data.hasHiddenChildren || data.expanded) onToggle(instance.id);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          onSelect(instance.id);
        }
        if (event.key === " ") {
          event.preventDefault();
          onToggle(instance.id);
        }
      }}
      onMouseEnter={() => onHover(data)}
      onMouseLeave={() => onHover(null)}
      role="treeitem"
      tabIndex={0}
      transform={`translate(${x}, ${y})`}
    >
      <rect
        className="tree__box"
        height={NODE_HEIGHT}
        rx={shape === "circle" ? NODE_HEIGHT / 2 : 8}
        width={NODE_WIDTH}
      />
      <text className="tree__name" x={14} y={17}>
        {truncate(instance.name, 20)}
      </text>
      <text className="tree__version" x={14} y={31}>
        {instance.version ?? "no version"}
      </text>

      {(data.hasHiddenChildren || data.expanded) && (
        <text
          className="tree__toggle"
          x={NODE_WIDTH - 16}
          y={NODE_HEIGHT / 2 + 4}
        >
          {data.expanded ? "−" : "+"}
        </text>
      )}
      {data.repeatOf && (
        <text
          className="tree__repeat"
          x={NODE_WIDTH - 34}
          y={NODE_HEIGHT / 2 + 4}
        >
          ↺
        </text>
      )}
    </g>
  );
}

function truncate(value: string, limit: number): string {
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}
