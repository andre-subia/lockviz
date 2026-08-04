import type { NormalizedDependencyGraph } from "@lockviz/core";
import { useId, useMemo, useState } from "react";
import { searchPackages, useSelection } from "../state/selection.js";
import { LayeredGraph } from "../viz/LayeredGraph.js";
import { RadialGraph } from "../viz/RadialGraph.js";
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
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<Tab>(initialQuestion ?? "graph");
  const searchId = useId();

  const results = useMemo(
    () => searchPackages(selection.graph, query),
    [selection.graph, query],
  );

  const selectedNode =
    selection.selectedId === null
      ? undefined
      : selection.graph.node(selection.selectedId);

  return (
    <section className="explorer">
      <div className="explorer__toolbar">
        <div className="search">
          <label className="search__label" htmlFor={searchId}>
            Find a package
          </label>
          <input
            autoComplete="off"
            className="search__input"
            id={searchId}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="lodash, @types/node, 4.17…"
            type="search"
            value={query}
          />
          <p aria-live="polite" className="search__count">
            {query.trim() === ""
              ? `${selection.graph.nodeCount} instances`
              : `${results.length} match${results.length === 1 ? "" : "es"}`}
          </p>
        </div>

        {selection.canGoBack && (
          <button className="question" onClick={selection.goBack} type="button">
            ← Back to previous package
          </button>
        )}
      </div>

      {query.trim() !== "" && results.length > 0 && (
        <ul className="search__results glass">
          {results.slice(0, 12).map((node) => (
            <li key={node.id}>
              <button
                className="search__result"
                data-role={selection.roleOf(node.id)}
                onClick={() => {
                  selection.select(node.id);
                  setTab("why");
                }}
                type="button"
              >
                <span className="search__result-name">{node.name}</span>
                <span className="search__result-version">
                  {node.version ?? "no version"}
                </span>
                {node.peerContext && (
                  <span className="search__result-peer">
                    built against {node.peerContext}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="tabs" role="tablist">
        <TabButton current={tab} id="graph" label="Graph" onSelect={setTab} />
        <TabButton current={tab} id="radial" label="Radial" onSelect={setTab} />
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

      <div className="explorer__stage">
        {(tab === "graph" || tab === "radial") && (
          <RoutePanel selection={selection} />
        )}
        <div className="explorer__panel" id={`panel-${tab}`} role="tabpanel">
          {tab === "graph" && <LayeredGraph selection={selection} />}
          {tab === "radial" && <RadialGraph selection={selection} />}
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
