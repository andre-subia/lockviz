// biome-ignore-all lint/a11y/noNoninteractiveElementToInteractiveRole: an SVG container holding a collapsible hierarchy is exactly what role="tree" describes, and no HTML element can hold SVG children. The accessibility tests run axe over this component.

import { type HierarchyPointNode, hierarchy, tree } from "d3-hierarchy";
import { select as d3Select } from "d3-selection";
import { linkRadial } from "d3-shape";
import { type ZoomTransform, zoom, zoomIdentity } from "d3-zoom";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Selection } from "../state/selection.js";
import { type FocusRole, nodeShape } from "./encoding.js";
import { buildExpansionTree, type TreeNodeData } from "./expansion-tree.js";
import type { RadialView } from "./radial-view.js";

/** Radians of arc the whole tree occupies. A full turn. */
const SWEEP = 2 * Math.PI;
/** Pixels between depth rings. */
const RING = 150;
/**
 * Pointer travel, in pixels, before a press counts as a drag.
 *
 * Without it every click would move the node a pixel or two, and a click on a
 * node means "open this branch" — a threshold is what keeps the two gestures
 * from destroying each other.
 */
const DRAG_THRESHOLD = 4;
/** Must match `.radial__label` in the stylesheet, which is what actually draws. */
const LABEL_SIZE = 11.5;
/** Height of a label's hit area. Taller than the text, so it is easy to hit. */
const LABEL_HIT = 17;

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
export function RadialGraph({
  selection,
  view,
}: {
  selection: Selection;
  view: RadialView;
}) {
  const { graph, selectedId, select, roleOf } = selection;
  const {
    expanded,
    setExpanded,
    displaced,
    setDisplaced,
    transform,
    setTransform,
    fittedFor,
    setFittedFor,
  } = view;

  const svgRef = useRef<SVGSVGElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [hovered, setHovered] = useState<Placed | null>(null);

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

  // ---- layout ----------------------------------------------------------

  /** The tree layout itself, which only changes when a branch opens or folds. */
  const laid = useMemo(() => {
    const hierarchyRoot = hierarchy<TreeNodeData>(
      root,
      (node) => node.children,
    );
    const layout = tree<TreeNodeData>()
      .size([SWEEP, 1])
      // Siblings sit closer than cousins, which is what stops a wide branch
      // from crushing its neighbours into an unreadable wedge.
      .separation((a, b) => (a.parent === b.parent ? 1 : 2) / (a.depth || 1));
    return layout(hierarchyRoot);
  }, [root]);

  /**
   * Every key below a given key, itself included.
   *
   * This is what makes dragging mean something: pulling a package brings what it
   * depends on with it, because those nodes are only on screen *because of* it.
   * A leaf has nothing below it and so travels alone.
   */
  const subtree = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const node of laid.descendants()) {
      map.set(
        node.data.key,
        node.descendants().map((child) => child.data.key),
      );
    }
    return map;
  }, [laid]);

  /**
   * Layout positions with any dragging applied, back in polar form.
   *
   * Converting the displaced point back to an angle and a radius is what lets a
   * dragged node keep the view's visual language: `linkRadial` still draws the
   * same curve into it, so the picture stays a radial tree rather than turning
   * into straight lines the moment anything is moved.
   */
  const placed = useMemo<Placed[]>(() => {
    const toPlaced = (node: HierarchyPointNode<TreeNodeData>): Placed => {
      const layoutRadius = node.depth * RING;
      // d3 measures from twelve o'clock; subtract a quarter turn so the same
      // angle maps onto standard screen coordinates.
      const theta = node.x - Math.PI / 2;
      const shift = displaced.get(node.data.key);
      const x = Math.cos(theta) * layoutRadius + (shift?.dx ?? 0);
      const y = Math.sin(theta) * layoutRadius + (shift?.dy ?? 0);
      // Normalized to [0, 2π) so label flipping behaves the same either side of
      // twelve o'clock, where `atan2` changes sign.
      const measured = Math.atan2(y, x) + Math.PI / 2;
      return {
        data: node.data,
        angle: measured < 0 ? measured + SWEEP : measured,
        radius: Math.hypot(x, y),
        x,
        y,
        depth: node.depth,
      };
    };
    return laid.descendants().map(toPlaced);
  }, [laid, displaced]);

  const polar = useMemo(() => {
    const map = new Map<string, { angle: number; radius: number }>();
    for (const node of placed) {
      map.set(node.data.key, { angle: node.angle, radius: node.radius });
    }
    return map;
  }, [placed]);

  const maxRadius = useMemo(
    () => Math.max(0, ...placed.map((node) => node.radius)),
    [placed],
  );

  const ringRadii = useMemo(() => {
    const depth = Math.max(0, ...placed.map((node) => node.depth));
    return Array.from({ length: depth + 1 }, (_, step) => step * RING);
  }, [placed]);

  // ---- zoom ------------------------------------------------------------

  const applyTransform = useCallback(
    (next: ZoomTransform) => {
      const svg = svgRef.current;
      if (svg) {
        (svg as SVGSVGElement & { __zoom?: ZoomTransform }).__zoom = next;
      }
      setTransform(next);
    },
    [setTransform],
  );

  const transformRef = useRef(transform);
  transformRef.current = transform;

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;

    // The view survives a trip to another tab, so on remount d3 has to be told
    // where the viewport already is. Otherwise its internal transform is
    // identity and the first pan snaps the graph back to the centre.
    (svg as SVGSVGElement & { __zoom?: ZoomTransform }).__zoom =
      transformRef.current;

    const behaviour = zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.08, 3])
      // Empty canvas pans the view; a press that lands on a node belongs to
      // that node. Without this the two gestures fight and everything moves at
      // once. React's own `stopPropagation` cannot do it — d3 listens on the
      // svg, which the event reaches before React's root handler runs.
      .filter((event: Event & { button?: number; ctrlKey?: boolean }) => {
        const target = event.target as Element | null;
        if (target?.closest?.(".radial__node, .radial__group")) return false;
        if (event.button) return false;
        return event.type === "wheel" || !event.ctrlKey;
      })
      .on("zoom", (event) => setTransform(event.transform));
    d3Select(svg).call(behaviour);
    return () => {
      d3Select(svg).on(".zoom", null);
    };
  }, [setTransform]);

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

  // Fit once per lockfile. Re-fitting on every mount would undo the reader's
  // panning each time they came back from another tab.
  useEffect(() => {
    if (fittedFor === graph) return;
    if (stageSize.width === 0 || stageSize.height === 0) return;
    fitRef.current();
    setFittedFor(graph);
  }, [graph, stageSize, fittedFor, setFittedFor]);

  // ---- dragging --------------------------------------------------------

  const scaleRef = useRef(transform.k);
  scaleRef.current = transform.k;

  const dragRef = useRef<{
    keys: readonly string[];
    x: number;
    y: number;
    moved: boolean;
  } | null>(null);
  /** Set when a press turned out to be a drag, so it does not also open a branch. */
  const draggedRef = useRef(false);

  const onNodePointerDown = useCallback(
    (key: string, event: React.PointerEvent<SVGGElement>) => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      dragRef.current = {
        keys: subtree.get(key) ?? [key],
        x: event.clientX,
        y: event.clientY,
        moved: false,
      };
      draggedRef.current = false;
    },
    [subtree],
  );

  const onNodePointerMove = useCallback(
    (event: React.PointerEvent<SVGGElement>) => {
      const drag = dragRef.current;
      if (drag === null) return;
      if (
        !drag.moved &&
        Math.hypot(event.clientX - drag.x, event.clientY - drag.y) <
          DRAG_THRESHOLD
      ) {
        return;
      }

      // Screen pixels are not graph units once the view is zoomed; without
      // dividing by the scale the node runs away from the pointer.
      const dx = (event.clientX - drag.x) / scaleRef.current;
      const dy = (event.clientY - drag.y) / scaleRef.current;
      drag.moved = true;
      drag.x = event.clientX;
      drag.y = event.clientY;
      draggedRef.current = true;

      setDisplaced((current) => {
        const next = new Map(current);
        for (const key of drag.keys) {
          const previous = next.get(key);
          next.set(key, {
            dx: (previous?.dx ?? 0) + dx,
            dy: (previous?.dy ?? 0) + dy,
          });
        }
        return next;
      });
    },
    [setDisplaced],
  );

  const onNodePointerUp = useCallback(
    (event: React.PointerEvent<SVGGElement>) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      dragRef.current = null;
    },
    [],
  );

  /** True when the press that just ended was a drag. Clears as it reports. */
  const consumeDrag = useCallback(() => {
    const dragged = draggedRef.current;
    draggedRef.current = false;
    return dragged;
  }, []);

  const toggle = useCallback(
    (id: string) => {
      setExpanded((current) => {
        const next = new Set(current);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    },
    [setExpanded],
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
        data-arranged={displaced.size > 0}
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

          {laid.links().map((link) => {
            const targetData = link.target.data;
            const role = targetData.instance
              ? roleOf(targetData.instance.id)
              : "neutral";
            const source = polar.get(link.source.data.key);
            const target = polar.get(targetData.key);
            if (!source || !target) return null;
            return (
              <path
                className="radial__link"
                d={
                  linkGenerator({
                    source: { x: source.angle, y: source.radius },
                    target: { x: target.angle, y: target.radius },
                  }) ?? undefined
                }
                data-role={role}
                key={`${link.source.data.key}->${targetData.key}`}
              />
            );
          })}

          {placed.map((node) => (
            <RadialNode
              consumeDrag={consumeDrag}
              key={node.data.key}
              node={node}
              onHover={setHovered}
              onPointerDown={onNodePointerDown}
              onPointerMove={onNodePointerMove}
              onPointerUp={onNodePointerUp}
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
          onClick={() => {
            setExpanded(new Set(graph.roots));
            setDisplaced(new Map());
          }}
          title="Fold everything back to the roots and undo any dragging"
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

interface DragHandlers {
  consumeDrag: () => boolean;
  onPointerDown: (key: string, event: React.PointerEvent<SVGGElement>) => void;
  onPointerMove: (event: React.PointerEvent<SVGGElement>) => void;
  onPointerUp: (event: React.PointerEvent<SVGGElement>) => void;
}

function RadialNode({
  consumeDrag,
  node,
  onHover,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onSelect,
  onToggle,
  role,
  selected,
}: DragHandlers & {
  node: Placed;
  onHover: (node: Placed | null) => void;
  onSelect: (id: string) => void;
  onToggle: (id: string) => void;
  role: FocusRole;
  selected: boolean;
}) {
  const { data } = node;

  const drag = {
    onPointerDown: (event: React.PointerEvent<SVGGElement>) =>
      onPointerDown(data.key, event),
    onPointerMove,
    onPointerUp,
    onPointerCancel: onPointerUp,
  };

  if (data.kind === "group") {
    // A monorepo with several entry points gets a synthetic root holding them
    // all. It stands for the project, not for a folded branch: there is nothing
    // above it to open, so promising that it can be opened is a dead control
    // with a false label in the middle of the view.
    const parentId = data.parentId;

    return (
      <g
        aria-expanded={parentId === undefined ? true : false}
        aria-label={
          parentId === undefined
            ? `This project: ${data.collapsedCount} packages in total.`
            : `${data.collapsedCount} packages folded. Activate to open.`
        }
        aria-level={node.depth + 1}
        className="radial__group"
        data-root={parentId === undefined}
        onClick={() => {
          if (consumeDrag()) return;
          if (parentId) onToggle(parentId);
        }}
        onKeyDown={(event) => {
          if ((event.key === "Enter" || event.key === " ") && parentId) {
            event.preventDefault();
            onToggle(parentId);
          }
        }}
        role="treeitem"
        tabIndex={0}
        transform={`translate(${node.x}, ${node.y})`}
        {...drag}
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
  const label = truncate(instance.name, 18);
  const width = labelWidth(label);
  const gap = radius + 7;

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
        // A drag that ends on the node it started on still fires a click.
        // Treating that as "open this branch" would make it impossible to move
        // a node without also restructuring the tree under the pointer.
        if (consumeDrag()) return;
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
      {...drag}
    >
      {selected && <circle className="radial__halo" r={radius + 8} />}
      <circle className="radial__dot" r={radius} />
      <g transform={`rotate(${flipped ? degrees + 180 : degrees})`}>
        <rect
          className="radial__label-hit"
          height={LABEL_HIT}
          width={width + 8}
          x={flipped ? -(gap + width + 4) : gap - 4}
          y={4 - LABEL_HIT + 4}
        />
        <text
          className="radial__label"
          textAnchor={flipped ? "end" : "start"}
          x={flipped ? -gap : gap}
          y={4}
        >
          {label}
        </text>
      </g>
    </g>
  );
}

function truncate(value: string, limit: number): string {
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}

/**
 * How wide a label will be drawn, measured once per distinct name.
 *
 * The name is what a reader aims at — the dot is six pixels across — so it
 * needs to be a target, and that means a rectangle behind it. SVG text only
 * hit-tests where the glyphs put ink, which leaves a hole between every pair of
 * letters and misses anyone aiming at the middle of a word.
 *
 * Canvas measurement rather than the DOM: it is exact, and it costs one call
 * per distinct string instead of a forced layout on every re-render.
 */
const labelWidths = new Map<string, number>();

let measurer: CanvasRenderingContext2D | null | undefined;

function labelWidth(text: string): number {
  const cached = labelWidths.get(text);
  if (cached !== undefined) return cached;

  if (measurer === undefined) {
    measurer = document.createElement("canvas").getContext("2d");
    if (measurer) {
      const family = getComputedStyle(document.documentElement)
        .getPropertyValue("--font-sans")
        .trim();
      measurer.font = `${LABEL_SIZE}px ${family || "sans-serif"}`;
    }
  }

  // jsdom has no canvas. An approximation is the right answer for a hit area —
  // being a couple of pixels out is invisible, and crashing the tests is not.
  const width = measurer
    ? measurer.measureText(text).width
    : text.length * LABEL_SIZE * 0.55;

  labelWidths.set(text, width);
  return width;
}
