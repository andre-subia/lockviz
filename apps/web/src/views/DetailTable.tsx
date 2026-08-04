import type { EvidenceLevel, PackageInstance } from "@lockviz/core";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Selection } from "../state/selection.js";

type SortKey = "name" | "version" | "source" | "dependents" | "dependencies";

interface DetailTableProps {
  selection: Selection;
  /** When set, only these ids are listed. Used by the question views. */
  filterIds?: readonly string[];
  caption: string;
}

const ROW_HEIGHT = 40;

/**
 * Column widths, in the order the header declares them.
 *
 * Fixed rather than content-sized because a virtualized row is absolutely
 * positioned and cannot participate in the table's own column sizing — the
 * header and the body would each pick their own widths and the columns would
 * not line up. Declaring them once here keeps both honest.
 *
 * The name gets by far the most room: `@rolldown/pluginutils` is a normal npm
 * package name, and truncating it to fit a tidy grid defeats the point of a
 * table someone is scanning for a specific package.
 */
const COLUMNS = [
  { key: "name", label: "Package", width: "24rem", align: "start" },
  { key: "version", label: "Version", width: "8rem", align: "start" },
  { key: "source", label: "Source", width: "7rem", align: "start" },
  { key: "peer", label: "Peer context", width: "16rem", align: "start" },
  { key: "dependents", label: "Depended on by", width: "9rem", align: "end" },
  { key: "dependencies", label: "Depends on", width: "8rem", align: "end" },
  { key: "evidence", label: "Evidence", width: "8rem", align: "start" },
  { key: "line", label: "Line", width: "5rem", align: "end" },
] as const satisfies readonly {
  key: string;
  label: string;
  width: string;
  /* Declared beside the width so a column cannot end up with its header on one
     side and its values on the other. The table draws no vertical rules, so
     that misalignment is the only thing tying a cell to its heading. */
  align: "start" | "end";
}[];
/**
 * Widen the name column so the table fills its panel.
 *
 * The width has to be one number both layout models are handed verbatim. The
 * header sizes itself from the colgroup and a virtualized row from flexbox, and
 * anything either is left to work out for itself — an `auto` column, spare space
 * to distribute — they work out differently, which puts every heading over the
 * wrong column. So: measure once, give the same pixels to both.
 */
function useNameWidth(scrollRef: React.RefObject<HTMLDivElement | null>) {
  const [width, setWidth] = useState<number | null>(null);

  useEffect(() => {
    const element = scrollRef.current;
    if (element === null || typeof ResizeObserver === "undefined") return;

    const measure = () => {
      const rem = Number.parseFloat(
        getComputedStyle(document.documentElement).fontSize,
      );
      const declared = COLUMNS.map((column) => Number.parseFloat(column.width));
      const others = declared.slice(1).reduce((sum, value) => sum + value, 0);
      const own = declared[0] ?? 0;
      // `clientWidth` excludes the scrollbar; the bounding box would not, and
      // the table would sit a scrollbar's width too wide and never settle.
      setWidth(Math.max(own * rem, element.clientWidth - others * rem));
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [scrollRef]);

  return width;
}

/** Below this, virtualization costs more than it saves and breaks find-in-page. */
const VIRTUALIZE_ABOVE = 200;

/**
 * The accessible equivalent of every visualization.
 *
 * This is not a fallback. It is a hard requirement of the design: a canvas graph
 * cannot be read by a screen reader, cannot be searched with the browser's find,
 * and cannot be copied. The table can do all three, and it stays synchronized
 * with the selection so the two are always describing the same thing.
 *
 * Virtualized only above a threshold, because virtualization removes rows from
 * the DOM and with them find-in-page — a real loss that is only worth paying
 * when the alternative is tens of thousands of nodes.
 */
export function DetailTable({
  selection,
  filterIds,
  caption,
}: DetailTableProps) {
  const { graph, selectedId, select, roleOf } = selection;
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [ascending, setAscending] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);

  const rows = useMemo(() => {
    const pool =
      filterIds === undefined
        ? graph.nodes
        : filterIds
            .map((id) => graph.node(id))
            .filter((node): node is PackageInstance => node !== undefined);

    const direction = ascending ? 1 : -1;
    return [...pool].sort((a, b) => {
      switch (sortKey) {
        case "version":
          return direction * (a.version ?? "").localeCompare(b.version ?? "");
        case "source":
          return direction * a.source.localeCompare(b.source);
        case "dependents":
          return direction * (graph.fanIn(a.id) - graph.fanIn(b.id));
        case "dependencies":
          return direction * (graph.fanOut(a.id) - graph.fanOut(b.id));
        default:
          return (
            direction *
            (a.name.localeCompare(b.name) ||
              (a.version ?? "").localeCompare(b.version ?? ""))
          );
      }
    });
  }, [graph, filterIds, sortKey, ascending]);

  const nameWidth = useNameWidth(scrollRef);
  const nameStyle =
    nameWidth === null ? undefined : { width: `${nameWidth}px` };

  const virtualize = rows.length > VIRTUALIZE_ABOVE;

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
    enabled: virtualize,
  });

  const visible = virtualize
    ? virtualizer.getVirtualItems().map((item) => ({
        index: item.index,
        // biome-ignore lint/style/noNonNullAssertion: index comes from the row count
        node: rows[item.index]!,
        start: item.start,
      }))
    : rows.map((node, index) => ({ index, node, start: index * ROW_HEIGHT }));

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) setAscending((value) => !value);
    else {
      setSortKey(key);
      setAscending(true);
    }
  };

  return (
    <div className="table-wrap">
      <div className="table-scroll" ref={scrollRef}>
        <table className="detail-table">
          <colgroup>
            {COLUMNS.map((column) => (
              <col
                key={column.key}
                style={
                  column.key === "name" ? nameStyle : { width: column.width }
                }
              />
            ))}
          </colgroup>
          <caption>
            {caption} · {rows.length} instance{rows.length === 1 ? "" : "s"}
            {virtualize
              ? " · long lists are windowed, so browser find only sees visible rows"
              : ""}
          </caption>
          <thead>
            <tr>
              {COLUMNS.map((column) => {
                const sortable = SORTABLE[column.key];
                return sortable ? (
                  <SortHeader
                    align={column.align}
                    ascending={ascending}
                    current={sortKey}
                    key={column.key}
                    label={column.label}
                    onSort={toggleSort}
                    sortKey={sortable}
                  />
                ) : (
                  <th data-align={column.align} key={column.key} scope="col">
                    {column.label}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody
            style={
              virtualize
                ? {
                    display: "block",
                    height: virtualizer.getTotalSize(),
                    position: "relative",
                  }
                : undefined
            }
          >
            {visible.map(({ node, start }) => (
              <tr
                aria-selected={node.id === selectedId}
                className="detail-row"
                data-role={roleOf(node.id)}
                key={node.id}
                onClick={() => select(node.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    select(node.id);
                  }
                }}
                style={
                  virtualize
                    ? {
                        display: "flex",
                        position: "absolute",
                        top: 0,
                        left: 0,
                        height: ROW_HEIGHT,
                        transform: `translateY(${start}px)`,
                      }
                    : undefined
                }
                tabIndex={0}
              >
                <th className="detail-row__name" scope="row" style={nameStyle}>
                  {node.name}
                  {node.isRoot && (
                    <span className="detail-row__badge" title="Project root">
                      root
                    </span>
                  )}
                </th>
                <td className="detail-row__mono">{node.version ?? "—"}</td>
                <td>{node.source}</td>
                <td className="detail-row__mono detail-row__peer">
                  {node.peerContext ?? (
                    <span className="detail-row__absent">
                      {node.evidence.peerContext === "explicit"
                        ? "none"
                        : "not recorded"}
                    </span>
                  )}
                </td>
                <td className="detail-row__number">{graph.fanIn(node.id)}</td>
                <td className="detail-row__number">{graph.fanOut(node.id)}</td>
                <td>
                  <EvidenceChip level={weakestOf(node)} />
                </td>
                <td className="detail-row__number">
                  {node.sourceLocation?.startLine ?? "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Which columns can be sorted, and by what. */
const SORTABLE: Partial<Record<(typeof COLUMNS)[number]["key"], SortKey>> = {
  name: "name",
  version: "version",
  source: "source",
  dependents: "dependents",
  dependencies: "dependencies",
};

function SortHeader({
  align,
  ascending,
  current,
  label,
  onSort,
  sortKey,
}: {
  align: "start" | "end";
  ascending: boolean;
  current: SortKey;
  label: string;
  onSort: (key: SortKey) => void;
  sortKey: SortKey;
}) {
  const active = current === sortKey;
  return (
    <th
      aria-sort={active ? (ascending ? "ascending" : "descending") : "none"}
      data-align={align}
      scope="col"
    >
      <button
        className="detail-table__sort"
        onClick={() => onSort(sortKey)}
        type="button"
      >
        {label}
        <span aria-hidden="true">
          {active ? (ascending ? " ↑" : " ↓") : ""}
        </span>
      </button>
    </th>
  );
}

/** Evidence as a word plus a shape, never a colour on its own. */
function EvidenceChip({ level }: { level: EvidenceLevel }) {
  const glyph =
    level === "explicit"
      ? "="
      : level === "derived"
        ? "→"
        : level === "inferred"
          ? "≈"
          : "?";
  return (
    <span className="evidence-chip" data-level={level}>
      <span aria-hidden="true">{glyph}</span> {level}
    </span>
  );
}

/**
 * The weakest evidence across a node's fields.
 *
 * A node is only as trustworthy as its least certain field, and showing the
 * strongest would flatter the data.
 */
function weakestOf(node: PackageInstance): EvidenceLevel {
  const order: EvidenceLevel[] = ["unknown", "inferred", "derived", "explicit"];
  let weakest: EvidenceLevel = "explicit";
  for (const level of [
    node.evidence.name,
    node.evidence.version,
    node.evidence.source,
  ]) {
    if (order.indexOf(level) < order.indexOf(weakest)) weakest = level;
  }
  return weakest;
}
