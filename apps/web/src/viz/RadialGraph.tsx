// biome-ignore-all lint/a11y/noNoninteractiveElementToInteractiveRole: an SVG container holding a collapsible hierarchy is exactly what role="tree" describes, and no HTML element can hold SVG children. The accessibility tests run axe over this component.

import { hierarchy, tree } from "d3-hierarchy";
import { select as d3Select } from "d3-selection";
import { linkRadial } from "d3-shape";
import { type ZoomTransform, zoom, zoomIdentity } from "d3-zoom";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Selection } from "../state/selection.js";
import { type FocusRole, nodeShape } from "./encoding.js";
import { buildExpansionTree, type TreeNodeData } from "./expansion-tree.js";

/** Radians of arc the whole tree occupies. A full turn. */
const SWEEP = 2 * Math.PI;
/** Pixels between depth rings. */
const RING = 150;

interface Placed {
  data: TreeNodeData;
  /** Angle in radians, 0 at twelve o'clock. */
  angle: number;
  radius: number;
  x: number;
  y: number;
  depth: number;
}

/**
 * The dependency graph as a radial tree.
 *
 * Radial rather than left-to-right for a concrete reason: a dependency tree is
 * far wider than it is deep, and a horizontal layout wastes most of the screen
 * on empty space to the right while the rows run off the bottom. Wrapping the
 * breadth around a circle spends the viewport evenly, and depth reads as
 * distance from the centre — which is exactly what depth *means* here.
 *
 * `d3-hierarchy` does the layout and `d3-shape`'s `linkRadial` draws the
 * curves. React owns every element; there is no `enter/update/exit`, so React
 * and D3 never fight over the DOM.
 *
 * Expanding animates: new nodes grow out of where their parent sits, which is
 * what makes the change legible instead of a jump cut. It respects
 * `prefers-reduced-motion`.
 */
export function RadialGraph({ selection }: { selection: Selection }) {
  const { graph, selectedId, select, roleOf } = selection;

  const svgRef = useRef<SVGSVGElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  const [transform, setTransform] = useState<ZoomTransform>(() => zoomIdentity);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(graph.roots),
  );
  const [hovered, setHovered] = useState<Placed | null>(null);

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

  const { placed, links, maxRadius } = useMemo(() => {
    const hierarchyRoot = hierarchy<TreeNodeData>(
      root,
      (node) => node.children,
    );
    const layout = tree<TreeNodeData>()
      .size([SWEEP, 1])
      // Siblings sit closer than cousins, which is what stops a wide branch
      // from crushing its neighbours into an unreadable wedge.
      .separation((a, b) => (a.parent === b.parent ? 1 : 2) / (a.depth || 1));

    const laid = layout(hierarchyRoot);

    const toPlaced = (
      node: typeof laid.descendants extends () => (infer T)[] ? T : never,
    ): Placed => {
      const radius = node.depth * RING;
      // d3 measures from twelve o'clock; subtract a quarter turn so the same
      // angle maps onto standard screen coordinates.
      const theta = node.x - Math.PI / 2;
      return {
        data: node.data,
        angle: node.x,
        radius,
        x: Math.cos(theta) * radius,
        y: Math.sin(theta) * radius,
        depth: node.depth,
      };
    };

    return {
      placed: laid.descendants().map(toPlaced),
      links: laid.links(),
      maxRadius: Math.max(...laid.descendants().map((n) => n.depth)) * RING,
    };
  }, [root]);

  // ---- zoom ------------------------------------------------------------

  const behaviourRef = useRef<ReturnType<
    typeof zoom<SVGSVGElement, unknown>
  > | null>(null);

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
      .scaleExtent([0.08, 3])
      .on("zoom", (event) => setTransform(event.transform));
    behaviourRef.current = behaviour;
    d3Select(svg).call(behaviour);
    return () => {
      d3Select(svg).on(".zoom", null);
    };
  }, []);

  /** Centres the ring and scales it so the outermost nodes are on screen. */
  const fitToView = useCallback(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const viewport = svg.getBoundingClientRect();
    if (viewport.width === 0 || viewport.height === 0) return;

    // The label of an outer node extends past its centre, so the radius the
    // view has to hold is larger than the layout radius.
    const needed = (maxRadius + 130) * 2;
    const scale = Math.min(
      viewport.width / needed,
      viewport.height / needed,
      1.4,
    );

    applyTransform(
      zoomIdentity
        .translate(viewport.width / 2, viewport.height / 2)
        .scale(scale),
    );
  }, [applyTransform, maxRadius]);

  const fitRef = useRef(fitToView);
  fitRef.current = fitToView;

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

  const ringRadii = useMemo(
    () =>
      Array.from({ length: maxRadius / RING + 1 }, (_, step) => step * RING),
    [maxRadius],
  );

  const linkGenerator = useMemo(
    () =>
      linkRadial<
        { source: { x: number; y: number }; target: { x: number; y: number } },
        { x: number; y: number }
      >()
        .angle((node) => node.x)
        .radius((node) => node.y),
    [],
  );

  return (
    <div className="radial" ref={stageRef}>
      <svg
        aria-label={`Dependency graph: ${visibleCount} of ${graph.nodeCount} packages shown, arranged by depth from the project root. Folded branches show how many packages are inside.`}
        className="radial__svg"
        ref={svgRef}
        role="tree"
      >
        <title>Dependency graph</title>
        <g
          transform={`translate(${transform.x}, ${transform.y}) scale(${transform.k})`}
        >
          {/* Depth rings, so distance from the centre is readable as a value
              rather than as decoration. Keyed by radius, which is the ring's
              actual identity — a ring is the same ring however many exist. */}
          {ringRadii.map((radius) => (
            <circle
              className="radial__ring"
              cx={0}
              cy={0}
              key={radius}
              r={radius}
            />
          ))}

          {links.map((link) => {
            const targetData = link.target.data;
            const role = targetData.instance
              ? roleOf(targetData.instance.id)
              : "neutral";
            return (
              <path
                className="radial__link"
                d={
                  linkGenerator({
                    source: { x: link.source.x, y: link.source.depth * RING },
                    target: { x: link.target.x, y: link.target.depth * RING },
                  }) ?? undefined
                }
                data-role={role}
                key={`${link.source.data.key}->${link.target.data.key}`}
              />
            );
          })}

          {placed.map((node) => (
            <RadialNode
              key={node.data.key}
              node={node}
              onHover={setHovered}
              onSelect={select}
              onToggle={toggle}
              role={
                node.data.instance
                  ? roleOf(node.data.instance.id)
                  : ("neutral" as FocusRole)
              }
              selected={node.data.instance?.id === selectedId}
            />
          ))}
        </g>
      </svg>

      <div className="radial__toolbar glass">
        <button
          className="icon-button"
          onClick={fitToView}
          title="Fit the whole graph on screen"
          type="button"
        >
          ⤢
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
          title="Open everything"
          type="button"
        >
          ⊞
        </button>
      </div>

      <p className="radial__status glass">
        <strong>{visibleCount}</strong> of {graph.nodeCount} shown
        {truncated ? " · capped" : ""}
      </p>

      {hovered?.data.instance && (
        <div className="radial__tooltip glass">
          <strong>{hovered.data.instance.name}</strong>
          <span className="radial__tooltip-meta">
            {hovered.data.instance.version ?? "no version"} · depth{" "}
            {hovered.depth}
          </span>
          {hovered.data.instance.peerContext && (
            <span className="radial__tooltip-meta">
              peers: {hovered.data.instance.peerContext}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function RadialNode({
  node,
  onHover,
  onSelect,
  onToggle,
  role,
  selected,
}: {
  node: Placed;
  onHover: (node: Placed | null) => void;
  onSelect: (id: string) => void;
  onToggle: (id: string) => void;
  role: FocusRole;
  selected: boolean;
}) {
  const { data } = node;

  if (data.kind === "group") {
    return (
      <g
        aria-expanded={false}
        aria-label={`${data.collapsedCount} packages folded. Activate to open.`}
        aria-level={node.depth + 1}
        className="radial__group"
        onClick={() => data.parentId && onToggle(data.parentId)}
        onKeyDown={(event) => {
          if ((event.key === "Enter" || event.key === " ") && data.parentId) {
            event.preventDefault();
            onToggle(data.parentId);
          }
        }}
        role="treeitem"
        tabIndex={0}
        transform={`translate(${node.x}, ${node.y})`}
      >
        <circle className="radial__group-bubble" r={15} />
        <text className="radial__group-count" y={4}>
          {data.collapsedCount}
        </text>
      </g>
    );
  }

  const instance = data.instance;
  if (!instance) return null;

  // Labels on the left half are flipped so no text is ever upside down.
  const degrees = (node.angle * 180) / Math.PI - 90;
  const flipped = degrees > 90 || degrees < -90;
  const radius = selected ? 9 : 6;
  const shape = nodeShape(instance);

  return (
    <g
      aria-expanded={
        data.hasHiddenChildren ? false : data.expanded ? true : undefined
      }
      aria-label={`${instance.name} ${instance.version ?? ""}. ${
        data.hasHiddenChildren
          ? "Folded. Activate to open."
          : data.expanded
            ? "Open. Activate to fold."
            : "No dependencies."
      }`}
      aria-level={node.depth + 1}
      aria-selected={selected}
      className="radial__node"
      data-role={role}
      data-shape={shape}
      data-selected={selected}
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
      onMouseEnter={() => onHover(node)}
      onMouseLeave={() => onHover(null)}
      role="treeitem"
      tabIndex={0}
      transform={`translate(${node.x}, ${node.y})`}
    >
      {selected && <circle className="radial__halo" r={radius + 8} />}
      <circle className="radial__dot" r={radius} />
      <g transform={`rotate(${flipped ? degrees + 180 : degrees})`}>
        <text
          className="radial__label"
          textAnchor={flipped ? "end" : "start"}
          x={flipped ? -(radius + 7) : radius + 7}
          y={4}
        >
          {truncate(instance.name, 18)}
        </text>
      </g>
    </g>
  );
}

function truncate(value: string, limit: number): string {
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}
