import { scaleLinear } from "d3-scale";
// Aliased: the component also destructures a `select` from the selection
// state, and the two shadowing each other is a genuinely confusing bug.
import { select as d3Select } from "d3-selection";
import { type ZoomTransform, zoom, zoomIdentity } from "d3-zoom";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Selection } from "../state/selection.js";
import {
  type FocusRole,
  groupStyle,
  type NodeShape,
  nodeShape,
} from "./encoding.js";
import { DEFAULT_LAYOUT, type LaneMark, layoutLanes } from "./lanes-layout.js";
import { type Palette, usePalette, withAlpha } from "./palette.js";

const MARGIN = { top: 34, right: 24, bottom: 12, left: 210 };
const MARK_RADIUS = 5;

/**
 * The main visualization: one lane per package, position by depth.
 *
 * Canvas rather than SVG because a real monorepo produces tens of thousands of
 * marks, and SVG's per-node cost collapses well before that. The axis, the lane
 * labels and the keyboard focus proxy stay in the DOM, so the view is still
 * navigable and announceable — the accessible table remains the full textual
 * equivalent.
 *
 * D3 supplies the scales and the zoom behaviour and nothing else. It never
 * touches the DOM here; React owns every element and the canvas is drawn by
 * hand.
 */
export function DependencyLanes({ selection }: { selection: Selection }) {
  const { graph, selectedId, select, roleOf } = selection;
  const palette = usePalette();

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  const [transform, setTransform] = useState<ZoomTransform>(() => zoomIdentity);
  const [size, setSize] = useState({ width: 900, height: 520 });
  const [hovered, setHovered] = useState<LaneMark | null>(null);

  const layout = useMemo(() => layoutLanes(graph), [graph]);

  const contentHeight = layout.lanes.length * DEFAULT_LAYOUT.laneHeight;
  const contentWidth = (layout.maxDepth + 2) * DEFAULT_LAYOUT.depthWidth;

  // ---- responsive sizing ------------------------------------------------

  useEffect(() => {
    const element = wrapRef.current;
    if (!element) return;

    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      setSize({
        width: Math.max(entry.contentRect.width, 320),
        height: Math.min(Math.max(contentHeight + MARGIN.top + 40, 320), 640),
      });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [contentHeight]);

  // ---- zoom and pan -----------------------------------------------------

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const behaviour = zoom<HTMLCanvasElement, unknown>()
      .scaleExtent([0.15, 6])
      .on("zoom", (event) => setTransform(event.transform));

    d3Select(canvas).call(behaviour);
    return () => {
      d3Select(canvas).on(".zoom", null);
    };
  }, []);

  // ---- drawing ----------------------------------------------------------

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;

    const ratio = window.devicePixelRatio || 1;
    canvas.width = size.width * ratio;
    canvas.height = size.height * ratio;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, size.width, size.height);

    const x = scaleLinear()
      .domain([0, contentWidth])
      .range([MARGIN.left, MARGIN.left + contentWidth]);
    const y = scaleLinear()
      .domain([0, contentHeight])
      .range([MARGIN.top, MARGIN.top + contentHeight]);

    context.save();
    context.translate(transform.x, transform.y);
    context.scale(transform.k, transform.k);

    drawDepthGrid(context, palette, layout.maxDepth, contentHeight, x, y);
    drawLinks(
      context,
      palette,
      layout.links,
      roleOf,
      selectedId !== null,
      x,
      y,
    );
    drawMarks(context, palette, layout, roleOf, selectedId, x, y);
    drawLaneLabels(context, palette, layout, roleOf, transform.k, x, y);

    context.restore();
  }, [
    contentHeight,
    contentWidth,
    layout,
    palette,
    roleOf,
    selectedId,
    size,
    transform,
  ]);

  useEffect(() => {
    draw();
  }, [draw]);

  // ---- hit testing ------------------------------------------------------

  const markAt = useCallback(
    (clientX: number, clientY: number): LaneMark | null => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const bounds = canvas.getBoundingClientRect();

      const px = (clientX - bounds.left - transform.x) / transform.k;
      const py = (clientY - bounds.top - transform.y) / transform.k;

      let closest: LaneMark | null = null;
      let bestDistance = MARK_RADIUS * 3;

      for (const mark of layout.marks.values()) {
        // The scales are identity-plus-margin, so this matches where drawMarks
        // put the mark. Keeping the two in one place would be better still.
        const dx = px - (MARGIN.left + mark.x);
        const dy = py - (MARGIN.top + mark.y);
        const distance = Math.hypot(dx, dy);
        if (distance < bestDistance) {
          bestDistance = distance;
          closest = mark;
        }
      }
      return closest;
    },
    [layout, transform],
  );

  return (
    <section className="lanes" ref={wrapRef}>
      <header className="lanes__header">
        <h3 className="panel__heading">Dependency lanes</h3>
        <p className="lanes__axis-note">
          Horizontal axis: <strong>depth from the nearest root</strong>, not
          time. A lockfile records no dates. Each row is one package, so two
          marks on a row means two versions are installed.
        </p>
      </header>

      <div className="lanes__stage">
        <canvas
          aria-label={`Dependency lanes: ${layout.lanes.length} packages across ${layout.maxDepth + 1} depth levels. The table below lists the same data.`}
          className="lanes__canvas"
          height={size.height}
          onClick={(event) => {
            const mark = markAt(event.clientX, event.clientY);
            if (mark) select(mark.id);
          }}
          onMouseLeave={() => setHovered(null)}
          onMouseMove={(event) =>
            setHovered(markAt(event.clientX, event.clientY))
          }
          ref={canvasRef}
          role="img"
          style={{ width: size.width, height: size.height }}
          width={size.width}
        />
        {hovered && (
          <div
            className="lanes__tooltip"
            style={{
              left: MARGIN.left + hovered.x * transform.k + transform.x + 12,
              top: MARGIN.top + hovered.y * transform.k + transform.y - 8,
            }}
          >
            <strong>{hovered.node.name}</strong>
            <span>{hovered.node.version ?? "no version"}</span>
            <span className="lanes__tooltip-meta">
              depth {hovered.depth === -1 ? "unreachable" : hovered.depth} ·{" "}
              {hovered.node.source}
            </span>
            {hovered.node.peerContext && (
              <span className="lanes__tooltip-meta">
                peers: {hovered.node.peerContext}
              </span>
            )}
          </div>
        )}
      </div>

      <Legend hasSelection={selectedId !== null} />

      {layout.truncated && (
        <p className="lanes__truncated">
          Showing {layout.truncated.shown} of {layout.truncated.total} packages.
          The rest are in the table below — a chart with{" "}
          {layout.truncated.total} rows would be unreadable, so it is capped
          rather than silently crowded.
        </p>
      )}

      <div className="lanes__controls">
        <button
          className="question"
          onClick={() => setTransform(zoomIdentity)}
          type="button"
        >
          Reset zoom
        </button>
        <span className="lanes__hint">
          Scroll to zoom, drag to pan, click a mark to select it.
        </span>
      </div>
    </section>
  );
}

/** The key, always visible. A legend behind a click is a legend nobody reads. */
function Legend({ hasSelection }: { hasSelection: boolean }) {
  return (
    <ul className="legend">
      {hasSelection ? (
        <>
          <LegendItem colorVar="--selected" label="Selected" shape="circle" />
          <LegendItem
            colorVar="--dependency"
            label="It depends on"
            shape="circle"
          />
          <LegendItem
            colorVar="--dependent"
            label="Depends on it"
            shape="circle"
          />
          <LegendItem colorVar="--unrelated" label="Unrelated" shape="circle" />
        </>
      ) : (
        <>
          <LegendItem
            colorVar="--workspace"
            label="Workspace or root"
            shape="rounded-rect"
          />
          <LegendItem
            colorVar="--text-secondary"
            label="Registry package"
            shape="circle"
          />
          <LegendItem colorVar="--warning" label="Git or URL" shape="square" />
          <LegendItem
            colorVar="--unknown"
            label="Unknown source"
            shape="question"
          />
        </>
      )}
    </ul>
  );
}

function LegendItem({
  colorVar,
  label,
  shape,
}: {
  colorVar: string;
  label: string;
  shape: NodeShape;
}) {
  return (
    <li className="legend__item">
      <span
        className="legend__swatch"
        data-shape={shape}
        style={{ background: `var(${colorVar})` }}
      />
      {label}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Canvas drawing
// ---------------------------------------------------------------------------

type Scale = (value: number) => number;

/** Depth columns, so the axis is readable without an SVG axis component. */
function drawDepthGrid(
  context: CanvasRenderingContext2D,
  palette: Palette,
  maxDepth: number,
  contentHeight: number,
  x: Scale,
  y: Scale,
): void {
  context.save();
  context.strokeStyle = palette["--grid"];
  context.fillStyle = palette["--text-muted"];
  context.font = "11px ui-sans-serif, system-ui, sans-serif";
  context.lineWidth = 1;

  for (let depth = 0; depth <= maxDepth + 1; depth++) {
    const px = x(depth * DEFAULT_LAYOUT.depthWidth);
    context.beginPath();
    context.moveTo(px, y(0) - 18);
    context.lineTo(px, y(contentHeight));
    context.stroke();

    const label =
      depth > maxDepth
        ? "unreachable"
        : depth === 0
          ? "roots"
          : `depth ${depth}`;
    context.fillText(label, px + 6, y(0) - 22);
  }

  context.restore();
}

function drawLinks(
  context: CanvasRenderingContext2D,
  palette: Palette,
  links: { from: LaneMark; to: LaneMark }[],
  roleOf: (id: string) => FocusRole,
  hasSelection: boolean,
  x: Scale,
  y: Scale,
): void {
  context.save();
  context.lineWidth = 1;

  for (const link of links) {
    const fromRole = roleOf(link.from.id);
    const toRole = roleOf(link.to.id);

    // With a selection active, only the paths through it stay visible. This is
    // what turns a wall of lines into an answer.
    const onPath =
      !hasSelection || (fromRole !== "context" && toRole !== "context");

    if (hasSelection && !onPath) continue;

    const color = hasSelection
      ? palette[roleColorToken(toRole === "selected" ? fromRole : toRole)]
      : palette["--border"];

    context.strokeStyle = withAlpha(color, hasSelection ? 0.55 : 0.18);

    const x1 = x(link.from.x);
    const y1 = y(link.from.y);
    const x2 = x(link.to.x);
    const y2 = y(link.to.y);

    // A gentle curve rather than a straight line: parallel straight lines
    // between adjacent columns overlap into an unreadable band.
    context.beginPath();
    context.moveTo(x1, y1);
    context.bezierCurveTo((x1 + x2) / 2, y1, (x1 + x2) / 2, y2, x2, y2);
    context.stroke();
  }

  context.restore();
}

function drawMarks(
  context: CanvasRenderingContext2D,
  palette: Palette,
  layout: ReturnType<typeof layoutLanes>,
  roleOf: (id: string) => FocusRole,
  selectedId: string | null,
  x: Scale,
  y: Scale,
): void {
  for (const lane of layout.lanes) {
    // A connector along the lane makes several versions of one package read as
    // one package spread out, rather than as unrelated dots.
    if (lane.instances.length > 1) {
      const xs = lane.instances.map((mark) => x(mark.x));
      context.save();
      context.strokeStyle = withAlpha(palette["--warning"], 0.45);
      context.lineWidth = 1;
      context.setLineDash([2, 3]);
      context.beginPath();
      context.moveTo(Math.min(...xs), y(lane.y));
      context.lineTo(Math.max(...xs), y(lane.y));
      context.stroke();
      context.restore();
    }

    for (const mark of lane.instances) {
      const role = roleOf(mark.id);
      const selected = mark.id === selectedId;

      const color =
        role === "neutral"
          ? neutralColor(palette, mark, lane.groupIndex)
          : palette[roleColorToken(role)];

      const alpha = role === "context" ? 0.25 : selected ? 1 : 0.9;

      context.save();
      context.fillStyle = withAlpha(color, alpha);
      context.strokeStyle = selected
        ? palette["--selected-ring"]
        : withAlpha(palette["--background"], 0.9);
      context.lineWidth = selected ? 2 : 1;

      drawShape(
        context,
        nodeShape(mark.node),
        x(mark.x),
        y(mark.y),
        selected ? MARK_RADIUS + 2 : MARK_RADIUS,
      );

      context.fill();
      context.stroke();
      context.restore();
    }
  }
}

/** Without a selection, colour carries source and workspace group. */
function neutralColor(
  palette: Palette,
  mark: LaneMark,
  groupIndex: number,
): string {
  if (mark.node.isRoot || mark.node.source === "workspace") {
    return (
      palette[groupStyle(groupIndex).colorVar as keyof Palette] ??
      palette["--workspace"]
    );
  }
  if (mark.node.source === "git" || mark.node.source === "url") {
    return palette["--warning"];
  }
  if (mark.node.source === "unknown") return palette["--unknown"];
  return palette["--text-secondary"];
}

function drawLaneLabels(
  context: CanvasRenderingContext2D,
  palette: Palette,
  layout: ReturnType<typeof layoutLanes>,
  roleOf: (id: string) => FocusRole,
  zoomLevel: number,
  _x: Scale,
  y: Scale,
): void {
  // Semantic zoom: at a distance the labels would overlap into noise, so they
  // are dropped rather than drawn illegibly.
  if (zoomLevel < 0.55) return;

  context.save();
  context.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace";
  context.textAlign = "right";

  for (const lane of layout.lanes) {
    const role = lane.instances.some(
      (mark) => roleOf(mark.id) !== "context" && roleOf(mark.id) !== "neutral",
    )
      ? "active"
      : "idle";

    context.fillStyle =
      role === "active" ? palette["--text-primary"] : palette["--text-muted"];

    const label =
      lane.name.length > 26 ? `${lane.name.slice(0, 24)}…` : lane.name;
    context.fillText(label, MARGIN.left - 12, y(lane.y) + 4);
  }

  context.restore();
}

function drawShape(
  context: CanvasRenderingContext2D,
  shape: NodeShape,
  cx: number,
  cy: number,
  r: number,
): void {
  context.beginPath();

  switch (shape) {
    case "rounded-rect":
      context.roundRect(cx - r * 1.4, cy - r, r * 2.8, r * 2, 3);
      break;
    case "square":
      context.rect(cx - r, cy - r, r * 2, r * 2);
      break;
    case "diamond":
      context.moveTo(cx, cy - r * 1.2);
      context.lineTo(cx + r * 1.2, cy);
      context.lineTo(cx, cy + r * 1.2);
      context.lineTo(cx - r * 1.2, cy);
      context.closePath();
      break;
    case "hexagon":
      for (let i = 0; i < 6; i++) {
        const angle = (Math.PI / 3) * i - Math.PI / 6;
        const px = cx + r * 1.15 * Math.cos(angle);
        const py = cy + r * 1.15 * Math.sin(angle);
        if (i === 0) context.moveTo(px, py);
        else context.lineTo(px, py);
      }
      context.closePath();
      break;
    case "folder":
      context.rect(cx - r * 1.3, cy - r * 0.9, r * 2.6, r * 1.8);
      break;
    case "question":
    case "dashed-circle":
      context.arc(cx, cy, r, 0, Math.PI * 2);
      break;
    default:
      context.arc(cx, cy, r, 0, Math.PI * 2);
  }
}

function roleColorToken(role: FocusRole): keyof Palette {
  switch (role) {
    case "selected":
      return "--selected";
    case "dependency":
      return "--dependency";
    case "dependent":
      return "--dependent";
    case "context":
      return "--unrelated";
    default:
      return "--text-secondary";
  }
}
