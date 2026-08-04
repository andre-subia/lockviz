// biome-ignore-all lint/a11y/useSemanticElements: an HTML <button> cannot be
// nested inside SVG. `role="button"` plus `tabIndex` plus a keydown handler is
// the correct accessible pattern for an interactive SVG group, and axe agrees —
// see the accessibility tests.

import type { DependencyPath, PackageInstance } from "@lockviz/core";
import type { Selection } from "../state/selection.js";
import {
  edgeStyle,
  type FocusRole,
  type NodeShape,
  nodeShape,
} from "./encoding.js";

const NODE_WIDTH = 210;
const NODE_HEIGHT = 48;
/* Wide enough for the kind and the range to sit between two boxes without
   touching either. `devDependency` plus a semver range is the longest pair the
   view has to fit, and at 56px it overlapped both neighbours. */
const COLUMN_GAP = 150;
const ROW_GAP = 30;

/**
 * A route drawn as a layered graph.
 *
 * SVG, not canvas: a path is small by construction — a handful of hops — so
 * every node can be a real `<a>`-like element that is focusable, labelled and
 * announceable. Canvas would buy nothing here and cost the accessibility.
 *
 * Layout is left-to-right by hop, which matches the direction the arrows point
 * and the way the sentence reads: *the root* depends on *this*, which depends
 * on *that*.
 */
export function PathGraph({
  path,
  selection,
}: {
  path: DependencyPath;
  selection: Selection;
}) {
  const { graph, select, roleOf } = selection;

  const width = path.nodes.length * (NODE_WIDTH + COLUMN_GAP);
  const height = NODE_HEIGHT + ROW_GAP * 2;

  return (
    <svg
      className="path-graph"
      role="img"
      aria-label={`Route: ${path.nodes
        .map((id) => {
          const node = graph.node(id);
          return `${node?.name ?? id}${node?.version ? ` ${node.version}` : ""}`;
        })
        .join(", which depends on ")}`}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="xMinYMid meet"
      style={{ minWidth: Math.min(width, 1200) }}
    >
      <defs>
        {/* One marker per relationship colour, because SVG markers cannot
            inherit the stroke of the line they terminate. */}
        {[
          "--dependency",
          "--peer-dependency",
          "--optional-dependency",
          "--unknown",
        ].map((token) => (
          <marker
            id={`arrow${token}`}
            key={token}
            markerHeight="6"
            markerWidth="7"
            orient="auto"
            refX="6"
            refY="3"
          >
            <path d="M0,0 L7,3 L0,6 z" fill={`var(${token})`} />
          </marker>
        ))}
      </defs>

      {path.edges.map((edgeId, index) => {
        const edge = graph.edge(edgeId);
        if (!edge) return null;

        const style = edgeStyle(edge.kind, edge.evidence, "dependency");
        const x1 = index * (NODE_WIDTH + COLUMN_GAP) + NODE_WIDTH;
        const x2 = (index + 1) * (NODE_WIDTH + COLUMN_GAP);
        const y = ROW_GAP + NODE_HEIGHT / 2;

        return (
          <g key={edgeId}>
            <line
              markerEnd={`url(#arrow${markerToken(style.colorVar)})`}
              stroke={`var(${style.colorVar})`}
              strokeDasharray={style.dash ? dashFor(style.dash) : undefined}
              strokeWidth={2}
              x1={x1}
              x2={x2 - 8}
              y1={y}
              y2={y}
            />
            <text
              className="path-graph__edge-label"
              textAnchor="middle"
              x={(x1 + x2) / 2}
              y={y - 14}
            >
              {edge.kind === "unknown" ? "kind not recorded" : edge.kind}
            </text>
            {edge.requestedRange && (
              <text
                className="path-graph__edge-range"
                textAnchor="middle"
                x={(x1 + x2) / 2}
                y={y + 22}
              >
                {edge.requestedRange}
              </text>
            )}
          </g>
        );
      })}

      {path.nodes.map((id, index) => {
        const node = graph.node(id);
        if (!node) return null;
        return (
          <PathNode
            key={id}
            node={node}
            onSelect={select}
            role={roleOf(id)}
            x={index * (NODE_WIDTH + COLUMN_GAP)}
          />
        );
      })}
    </svg>
  );
}

/**
 * One node in a route.
 *
 * Extracted so the accessibility suppression below has a statement to attach
 * to, and because a focusable SVG group has enough going on to deserve a name.
 */
function PathNode({
  node,
  onSelect,
  role,
  x,
}: {
  node: PackageInstance;
  onSelect: (id: string) => void;
  role: FocusRole;
  x: number;
}) {
  const shape = nodeShape(node);

  return (
    <g
      aria-label={`${node.name} ${node.version ?? ""}, ${describeShape(shape)}. Select to explore.`}
      className="path-graph__node"
      data-role={role}
      key={node.id}
      onClick={() => onSelect(node.id)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(node.id);
        }
      }}
      role="button"
      tabIndex={0}
    >
      <rect
        className="path-graph__box"
        height={NODE_HEIGHT}
        rx={shape === "circle" ? NODE_HEIGHT / 2 : 6}
        width={NODE_WIDTH}
        x={x}
        y={ROW_GAP}
      />
      <text className="path-graph__name" x={x + 14} y={ROW_GAP + 18}>
        {truncate(node.name, 24)}
      </text>
      <text className="path-graph__version" x={x + 14} y={ROW_GAP + 33}>
        {node.version ?? "no version"}
        {node.isRoot ? " · root" : ""}
      </text>
    </g>
  );
}

/** Maps an edge colour token onto the marker that was defined for it. */
function markerToken(colorVar: string): string {
  return [
    "--dependency",
    "--peer-dependency",
    "--optional-dependency",
    "--unknown",
  ].includes(colorVar)
    ? colorVar
    : "--dependency";
}

/** The dash tokens are CSS values; SVG needs the numbers. */
function dashFor(dash: string): string {
  if (dash.includes("peer")) return "6 3";
  if (dash.includes("optional")) return "1 4";
  return "4 2";
}

function describeShape(shape: NodeShape): string {
  switch (shape) {
    case "rounded-rect":
      return "a workspace";
    case "square":
      return "a git package";
    case "folder":
      return "a local package";
    case "question":
      return "a package with information the lockfile does not record";
    default:
      return "a registry package";
  }
}

function truncate(value: string, limit: number): string {
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}
