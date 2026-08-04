import type { PackageInstance } from "@lockviz/core";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Selection } from "../state/selection.js";

/**
 * How many packages a column shows before offering to reveal the rest.
 *
 * Not a hard limit — the "+N more" control expands the column in place and the
 * column scrolls. The cap exists so a project with four hundred packages at one
 * depth opens as something readable rather than as one endless strip, not to
 * withhold anything.
 */
const COLUMN_CAP = 14;

interface Column {
  depth: number;
  label: string;
  nodes: PackageInstance[];
  hidden: number;
  total: number;
}

interface Segment {
  from: string;
  to: string;
  /** 1-based position along the highlighted route, when it is on one. */
  step?: number;
  path: string;
}

/**
 * The graph as layered columns, with the selected route lit up through it.
 *
 * The layout answers the product's central question directly: columns are
 * **depth from the project root**, so a package's column *is* how far it sits
 * from something you actually asked for. Selecting a package draws its route
 * from the root as a numbered path and dims everything else — the whole graph
 * stays as context without competing for attention.
 *
 * Boxes are real DOM elements rather than SVG text: they stay selectable,
 * searchable with the browser's find, and readable by a screen reader. Only the
 * connecting curves are SVG, measured from the laid-out boxes so the two can
 * never drift apart.
 */
export function LayeredGraph({ selection }: { selection: Selection }) {
  const { graph, selectedId, select, roleOf, why } = selection;

  const stageRef = useRef<HTMLDivElement>(null);
  const nodeRefs = useRef(new Map<string, HTMLElement>());
  /** Where each box sat on the previous render, in the stage's own scrolling
   * coordinate space. Viewport coordinates would fold the reader's scrolling
   * into the animation delta. */
  const previousBoxes = useRef(new Map<string, { x: number; y: number }>());
  const [segments, setSegments] = useState<Segment[]>([]);
  /** Depths the reader has asked to see in full. */
  const [expandedColumns, setExpandedColumns] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });

  const columns = useMemo<Column[]>(() => {
    const depths = graph.depthFromRoots();
    const byDepth = new Map<number, PackageInstance[]>();

    for (const node of graph.nodes) {
      // Unreachable packages have no depth; they get their own trailing column
      // rather than being hidden, because "present but unreachable" is a real
      // and interesting state.
      const depth = depths.get(node.id) ?? -1;
      const bucket = byDepth.get(depth);
      if (bucket) bucket.push(node);
      else byDepth.set(depth, [node]);
    }

    const maxDepth = Math.max(...[...byDepth.keys()].filter((d) => d >= 0), 0);

    const build = (depth: number): Column | null => {
      const all = byDepth.get(depth);
      if (!all || all.length === 0) return null;

      // The selected route must always be visible, however long the column is.
      const onRoute = new Set(why?.paths[0]?.nodes ?? []);
      const sorted = [...all].sort((a, b) => {
        const routeDiff = Number(onRoute.has(b.id)) - Number(onRoute.has(a.id));
        return routeDiff || a.name.localeCompare(b.name);
      });

      const showAll = expandedColumns.has(depth);

      return {
        depth,
        label:
          depth === -1
            ? "Unreachable"
            : depth === 0
              ? "Project root"
              : `Depth ${depth}`,
        nodes: showAll ? sorted : sorted.slice(0, COLUMN_CAP),
        hidden: showAll ? 0 : Math.max(0, sorted.length - COLUMN_CAP),
        total: sorted.length,
      };
    };

    const ordered: Column[] = [];
    for (let depth = 0; depth <= maxDepth; depth++) {
      const column = build(depth);
      if (column) ordered.push(column);
    }
    const unreachable = build(-1);
    if (unreachable) ordered.push(unreachable);

    return ordered;
  }, [graph, why, expandedColumns]);

  const visibleIds = useMemo(
    () => new Set(columns.flatMap((column) => column.nodes.map((n) => n.id))),
    [columns],
  );

  /**
   * Measures the laid-out boxes and turns each edge into a curve.
   *
   * `useLayoutEffect` rather than `useEffect`: the curves have to be computed
   * from the final positions before the browser paints, or every re-layout
   * shows one frame of edges attached to the wrong places.
   */
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const bounds = stage.getBoundingClientRect();
    setCanvasSize({ width: stage.scrollWidth, height: stage.scrollHeight });

    flipMovedNodes(nodeRefs.current, previousBoxes.current, stage);

    const centreOf = (id: string) => {
      const element = nodeRefs.current.get(id);
      if (!element) return null;
      const box = element.getBoundingClientRect();
      return {
        left: box.left - bounds.left + stage.scrollLeft,
        right: box.right - bounds.left + stage.scrollLeft,
        y: box.top - bounds.top + stage.scrollTop + box.height / 2,
      };
    };

    const routeSteps = new Map<string, number>();
    const route = why?.paths[0];
    if (route) {
      route.edges.forEach((edgeId, index) => {
        routeSteps.set(edgeId, index + 1);
      });
    }

    // Which links are worth drawing at all.
    //
    // Every edge at once is not a graph, it is a texture: fifty near-parallel
    // curves through one column gap carry no information a reader can recover.
    // So the view draws the links that answer the current question — the route
    // and whatever touches the selection — and, with nothing selected, only
    // what the project depends on directly.
    const routeNodes = new Set(why?.paths[0]?.nodes ?? []);
    const rootIds = new Set(graph.roots);
    const relevant = (from: string, to: string): boolean => {
      if (selectedId === null) return rootIds.has(from);
      if (routeNodes.has(from) && routeNodes.has(to)) return true;
      return from === selectedId || to === selectedId;
    };

    const next: Segment[] = [];
    for (const edge of graph.edges) {
      if (!visibleIds.has(edge.from) || !visibleIds.has(edge.to)) continue;
      if (!relevant(edge.from, edge.to)) continue;

      const from = centreOf(edge.from);
      const to = centreOf(edge.to);
      if (!from || !to) continue;

      const x1 = from.right;
      const x2 = to.left;
      const dy = Math.abs(to.y - from.y);

      // Control points are pulled toward each endpoint in proportion to the
      // vertical distance. A fixed midpoint makes a near-horizontal link bulge
      // and a steep one swing out in a wide loop that crosses half the column —
      // which is what makes a dense graph look like a plate of spaghetti.
      const span = x2 - x1;
      const lean = Math.min(span * 0.5, 40 + dy * 0.28);

      const segment: Segment = {
        from: edge.from,
        to: edge.to,
        path: `M ${x1} ${from.y} C ${x1 + lean} ${from.y}, ${x2 - lean} ${to.y}, ${x2} ${to.y}`,
      };
      const step = routeSteps.get(edge.id);
      if (step !== undefined) segment.step = step;

      next.push(segment);
    }

    setSegments(next);
  }, [graph, visibleIds, why, selectedId]);

  return (
    <div className="layered" ref={stageRef}>
      <svg
        aria-hidden="true"
        className="layered__wires"
        height={canvasSize.height}
        width={canvasSize.width}
      >
        {/* Off-route wires first, so the highlighted route is never drawn
            underneath a link that has nothing to do with it. */}
        {[...segments]
          .sort(
            (a, b) =>
              Number(a.step !== undefined) - Number(b.step !== undefined),
          )
          .map((segment) => (
            <path
              className="layered__wire"
              d={segment.path}
              data-on-route={segment.step !== undefined}
              data-role={roleOf(segment.to)}
              key={`${segment.from}->${segment.to}`}
            />
          ))}
      </svg>

      <p className="layered__note glass">
        {selectedId === null
          ? "Showing the project's direct dependencies. Select a package to trace its route."
          : `Showing the route and everything touching the selection · ${segments.length} of ${graph.edges.length} links`}
      </p>

      <div className="layered__columns">
        {columns.map((column) => (
          <section
            className="layer"
            data-expanded={expandedColumns.has(column.depth)}
            key={column.depth}
          >
            <h3 className="layer__label">
              {column.label}
              <span className="layer__count">{column.total}</span>
            </h3>
            <ul className="layer__nodes">
              {column.nodes.map((node) => {
                const step = why?.paths[0]?.nodes.indexOf(node.id);
                return (
                  <li key={node.id}>
                    <button
                      aria-pressed={node.id === selectedId}
                      className="chip-node"
                      data-role={roleOf(node.id)}
                      data-selected={node.id === selectedId}
                      onClick={() => select(node.id)}
                      ref={(element) => {
                        if (element) nodeRefs.current.set(node.id, element);
                        else nodeRefs.current.delete(node.id);
                      }}
                      type="button"
                    >
                      {step !== undefined && step >= 0 && (
                        <span className="chip-node__step">{step + 1}</span>
                      )}
                      <span className="chip-node__name">{node.name}</span>
                      <span className="chip-node__version">
                        {node.version ?? "no version"}
                        {/* Source is only worth the space when it is a fact
                            about provenance. A root has no meaningful source,
                            and "registry" is the unremarkable default. */}
                        {!node.isRoot &&
                        node.source !== "registry" &&
                        node.source !== "unknown"
                          ? ` · ${node.source}`
                          : ""}
                      </span>
                    </button>
                  </li>
                );
              })}
              {column.hidden > 0 && (
                <li>
                  <button
                    className="layer__more"
                    onClick={() =>
                      setExpandedColumns((current) =>
                        new Set(current).add(column.depth),
                      )
                    }
                    type="button"
                  >
                    Show {column.hidden} more
                  </button>
                </li>
              )}
              {expandedColumns.has(column.depth) &&
                column.total > COLUMN_CAP && (
                  <li>
                    <button
                      className="layer__more"
                      onClick={() =>
                        setExpandedColumns((current) => {
                          const next = new Set(current);
                          next.delete(column.depth);
                          return next;
                        })
                      }
                      type="button"
                    >
                      Show fewer
                    </button>
                  </li>
                )}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

/**
 * Animates boxes that changed position, using FLIP.
 *
 * Selecting a package re-sorts each column so the route floats to the top, and
 * without this the boxes teleport — the reader loses track of which box is
 * which and has to re-read the whole column. FLIP works by measuring where each
 * box *was*, letting the browser lay out where it *is*, then transforming it
 * back and releasing it: the layout is already correct at every frame, so
 * nothing can drift out of sync.
 *
 * Honours `prefers-reduced-motion` by skipping the animation entirely rather
 * than shortening it — a motion-sensitive reader wants no movement, not fast
 * movement.
 */
function flipMovedNodes(
  nodes: Map<string, HTMLElement>,
  previous: Map<string, { x: number; y: number }>,
  stage: HTMLElement,
): void {
  // The Web Animations API is the capability that actually matters here; a
  // browser without it simply gets the instant reflow it had before.
  const canAnimate =
    typeof Element !== "undefined" && "animate" in Element.prototype;
  const wantsMotion =
    canAnimate &&
    !globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const current = new Map<string, { x: number; y: number }>();
  const stageBox = stage.getBoundingClientRect();

  for (const [id, element] of nodes) {
    // A rect measured mid-flight includes the animation's transform, not the
    // real layout position. Selecting twice quickly would then compound the
    // offset and boxes would drift further with every click.
    if (canAnimate) {
      for (const animation of element.getAnimations()) {
        if (animation.constructor.name === "Animation") animation.cancel();
      }
    }

    // Positions are recorded relative to the scrolled content, not the
    // viewport. Otherwise scrolling between two clicks looks to FLIP like the
    // boxes moved, and it animates them by the scroll distance — which is the
    // "lines go crooked when I scroll and click" bug.
    const box = element.getBoundingClientRect();
    const point = {
      x: box.left - stageBox.left + stage.scrollLeft,
      y: box.top - stageBox.top + stage.scrollTop,
    };
    current.set(id, point);

    const before = previous.get(id);
    if (!before || !wantsMotion) continue;

    const dx = before.x - point.x;
    const dy = before.y - point.y;
    // Sub-pixel shifts are not worth an animation frame.
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;

    element.animate(
      [
        { transform: `translate(${dx}px, ${dy}px)` },
        { transform: "translate(0, 0)" },
      ],
      {
        duration: 320,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        composite: "add",
      },
    );
  }

  previous.clear();
  for (const [id, point] of current) previous.set(id, point);
}
