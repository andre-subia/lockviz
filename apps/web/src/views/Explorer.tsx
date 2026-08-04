import type { NormalizedDependencyGraph } from "@lockviz/core";
import { useState } from "react";
import { useSelection } from "../state/selection.js";
import { LayeredGraph } from "../viz/LayeredGraph.js";
import { RadialGraph } from "../viz/RadialGraph.js";
import { useRadialView } from "../viz/radial-view.js";
import { DetailTable } from "./DetailTable.js";
import { ImpactView } from "./ImpactView.js";
import { NativeSource } from "./NativeSource.js";
import { RoutePanel } from "./RoutePanel.js";
import { WhyInstalled } from "./WhyInstalled.js";

type Tab = "graph" | "radial" | "why" | "impact" | "source" | "all";

/**
 * The working surface: search, a selection, and the views that answer questions
 * about it.
 *
 * Only one question is on screen at a time. Showing every view at once is the
 * failure mode that makes dependency tools unreadable — the point of the
 * task-oriented design is that a reader is answering *one* question.
 */
export function Explorer({
  graph: source,
  sourceText,
  initialQuestion,
}: {
  graph: NormalizedDependencyGraph;
  /** The original file, kept so any node can be traced back to its lines. */
  sourceText: string;
  initialQuestion?: Tab;
}) {
  const selection = useSelection(source);
  const [tab, setTab] = useState<Tab>(initialQuestion ?? "graph");
  // Held here, above the tab switch, so opening a branch and then going to look
  // at a table does not throw the expanded tree away.
  const radialView = useRadialView(selection.graph);

  const selectedNode =
    selection.selectedId === null
      ? undefined
      : selection.graph.node(selection.selectedId);

  return (
    <section className="explorer">
      {selection.canGoBack && (
        <div className="explorer__toolbar">
          <button className="question" onClick={selection.goBack} type="button">
            ← Back to previous package
          </button>
        </div>
      )}

      <div className="tabs-row">
        <div className="tabs" role="tablist">
          <TabButton current={tab} id="graph" label="Graph" onSelect={setTab} />
          <TabButton
            current={tab}
            id="radial"
            label="Radial"
            onSelect={setTab}
          />
          <TabButton
            current={tab}
            disabled={selection.selectedId === null}
            id="why"
            label="Why installed"
            onSelect={setTab}
          />
          <TabButton
            current={tab}
            disabled={selection.selectedId === null}
            id="impact"
            label="What depends on it"
            onSelect={setTab}
          />
          <TabButton
            current={tab}
            id="all"
            label="All packages"
            onSelect={setTab}
          />
        </div>

        <div className="tabs__spacer" />
        {/* Outside the tablist: `role="tablist"` may only contain tabs, and an
            extra child there is an actual ARIA violation, not a nitpick. */}
        {(tab === "graph" || tab === "radial" || tab === "why") && <Legend />}
      </div>

      <div className="explorer__stage">
        {(tab === "graph" || tab === "radial") && (
          <RoutePanel selection={selection} />
        )}
        <div className="explorer__panel" id={`panel-${tab}`} role="tabpanel">
          {tab === "graph" && <LayeredGraph selection={selection} />}
          {tab === "radial" && (
            <RadialGraph selection={selection} view={radialView} />
          )}
          {tab === "why" && <WhyInstalled selection={selection} />}
          {tab === "impact" && <ImpactView selection={selection} />}
          {tab === "source" && selectedNode !== undefined && (
            <section className="panel">
              <NativeSource node={selectedNode} text={sourceText} />
            </section>
          )}
          {tab === "all" && (
            <DetailTable
              caption="Every package instance in this lockfile"
              selection={selection}
            />
          )}
        </div>
      </div>
    </section>
  );
}

function TabButton({
  current,
  disabled = false,
  id,
  label,
  onSelect,
}: {
  current: Tab;
  disabled?: boolean;
  id: Tab;
  label: string;
  onSelect: (tab: Tab) => void;
}) {
  const selected = current === id;
  return (
    <button
      aria-controls={`panel-${id}`}
      aria-selected={selected}
      className="tab"
      disabled={disabled}
      onClick={() => onSelect(id)}
      role="tab"
      tabIndex={selected ? 0 : -1}
      type="button"
    >
      {label}
    </button>
  );
}

/**
 * What the colours and line styles mean.
 *
 * Inline on the tab row rather than tucked in a panel: a legend behind a click
 * is a legend nobody reads, and every one of these encodings is meaningless
 * until someone has been told what it is. Each entry names its meaning in
 * words, so the swatch is reinforcement rather than the only signal.
 */
function Legend() {
  return (
    <ul className="legend-bar">
      <li className="legend-bar__item">
        <span className="legend-bar__swatch" data-kind="selected" />
        Selected
      </li>
      <li className="legend-bar__item">
        <span className="legend-bar__swatch" data-kind="dependency" />
        It depends on
      </li>
      <li className="legend-bar__item">
        <span className="legend-bar__swatch" data-kind="dependent" />
        Depends on it
      </li>
      <li className="legend-bar__item">
        <span className="legend-bar__line" data-kind="route" />
        Route
      </li>
      <li className="legend-bar__item">
        <span className="legend-bar__line" data-kind="peer" />
        Peer
      </li>
      <li className="legend-bar__item">
        <span className="legend-bar__line" data-kind="optional" />
        Optional
      </li>
    </ul>
  );
}
