import type { PackageInstance } from "@lockviz/core";
import { useId, useMemo, useState } from "react";
import type { Selection } from "../state/selection.js";
import { searchPackages } from "../state/selection.js";

interface Entry {
  id: string;
  title: string;
  note: string;
}

/**
 * Describes why one package name has several instances.
 *
 * The distinction matters more here than anywhere else in the product: several
 * instances of one *version* are peer contexts, which pnpm and Yarn create
 * deliberately. Calling that "2 versions" would be flatly wrong and would send
 * someone off to deduplicate correct behaviour.
 */
function describeSpread(instances: readonly PackageInstance[]): string {
  const versions = [...new Set(instances.map((node) => node.version))];
  if (versions.length === 1) {
    return `${instances.length} builds of ${versions[0]} against different peers`;
  }
  return `${versions.length} versions — ${versions.join(", ")}`;
}

/**
 * The left rail: every package, searchable, with each one's route inline.
 *
 * The list is the index of the whole lockfile rather than a handful of
 * shortcuts — a reader looking for a specific package should find it here
 * instead of hunting through the columns. Ordering puts the entry points first,
 * then whatever the most packages depend on, because "what does everything rely
 * on" is the next question after "where do I start".
 *
 * Steps expand **underneath the row that was selected**, indented. With a long
 * list the reader would otherwise click near the top and have the answer appear
 * off-screen at the bottom, with no visible connection between the two.
 */
export function RoutePanel({ selection }: { selection: Selection }) {
  const { graph, why, impact, selectedId } = selection;
  const [query, setQuery] = useState("");
  const searchId = useId();

  const selected = selectedId === null ? null : graph.node(selectedId);

  const groups = useMemo(() => {
    const trimmed = query.trim();

    if (trimmed !== "") {
      const matches = searchPackages(graph, trimmed, 200);
      return [
        {
          heading: `${matches.length} match${matches.length === 1 ? "" : "es"}`,
          entries: matches.map(toEntry(graph)),
        },
      ];
    }

    const rootIds = new Set(graph.roots);

    const roots = graph.roots
      .map((id) => graph.node(id))
      .filter((node) => node !== undefined)
      .map((node) => ({
        id: node.id,
        title: node.name,
        note: `project root · ${graph.fanOut(node.id)} direct dependencies`,
      }));

    const duplicates = graph
      .packageNames()
      .map((name) => graph.instancesOf(name))
      .filter((instances) => instances.length > 1)
      .flatMap((instances) => {
        const first = instances[0];
        return first
          ? [
              {
                id: first.id,
                title: first.name,
                note: describeSpread(instances),
              },
            ]
          : [];
      });

    const duplicateIds = new Set(duplicates.map((entry) => entry.id));

    // Everything else, most depended-on first: the packages the project leans
    // on hardest are the ones worth seeing without scrolling.
    const rest = graph.nodes
      .filter((node) => !rootIds.has(node.id) && !duplicateIds.has(node.id))
      .sort(
        (a, b) =>
          graph.fanIn(b.id) - graph.fanIn(a.id) || a.name.localeCompare(b.name),
      )
      .map(toEntry(graph));

    return [
      { heading: "Start here", entries: roots },
      { heading: "Installed more than once", entries: duplicates },
      { heading: "Every package", entries: rest },
    ].filter((group) => group.entries.length > 0);
  }, [graph, query]);

  const visible = new Set(
    groups.flatMap((group) => group.entries.map((entry) => entry.id)),
  );

  return (
    <aside aria-label="Packages and routes" className="rail glass">
      <div className="rail__search">
        <label className="sr-only" htmlFor={searchId}>
          Find a package
        </label>
        <input
          autoComplete="off"
          className="search__input"
          id={searchId}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={`Search ${graph.nodeCount} packages…`}
          type="search"
          value={query}
        />
        {/* Filtering is silent to a screen reader unless the result count is
            announced: the list simply changes underneath them. */}
        <p aria-live="polite" className="sr-only">
          {query.trim() === ""
            ? `${graph.nodeCount} packages`
            : `${groups[0]?.entries.length ?? 0} packages match ${query}`}
        </p>
      </div>

      <div className="rail__scroll">
        {/* A selection made in the graph may fall outside the current filter.
            Pinning it keeps its steps reachable instead of vanishing the moment
            the reader types. */}
        {selected && !visible.has(selected.id) && (
          <section className="rail__section">
            <h2 className="rail__heading">Selected</h2>
            <RailRow
              entry={{
                id: selected.id,
                title: selected.name,
                note: `${selected.version ?? "no version"} · selected in the graph`,
              }}
              selection={selection}
            />
          </section>
        )}

        {groups.map((group) => (
          <section className="rail__section" key={group.heading}>
            <h2 className="rail__heading">{group.heading}</h2>
            {group.entries.map((entry) => (
              <RailRow entry={entry} key={entry.id} selection={selection} />
            ))}
          </section>
        ))}

        {groups.length === 0 && (
          <p className="rail__empty">Nothing matches “{query}”.</p>
        )}
      </div>

      {selected && impact && (
        <div className="rail__facts">
          <p>
            <strong>{impact.transitiveDependents.length}</strong> packages
            depend on this · <strong>{graph.fanOut(selected.id)}</strong> it
            depends on
          </p>
        </div>
      )}

      {selected && why && why.paths.length === 0 && (
        <p className="rail__empty">
          No route from a declared root reaches this package.
        </p>
      )}
    </aside>
  );
}

function toEntry(graph: Selection["graph"]) {
  return (node: PackageInstance): Entry => {
    const dependents = graph.fanIn(node.id);
    return {
      id: node.id,
      title: node.name,
      note: `${node.version ?? "no version"} · ${dependents} dependent${dependents === 1 ? "" : "s"}`,
    };
  };
}

function RailRow({ entry, selection }: { entry: Entry; selection: Selection }) {
  const active = entry.id === selection.selectedId;

  return (
    <div className="rail__entry">
      <button
        aria-expanded={active}
        className="rail__item"
        data-active={active}
        onClick={() => selection.select(active ? null : entry.id)}
        type="button"
      >
        <span className="rail__item-title">{entry.title}</span>
        <span className="rail__item-note">{entry.note}</span>
      </button>

      {active && <RouteSteps selection={selection} />}
    </div>
  );
}

/** The numbered hops of the selected route, indented under its row. */
function RouteSteps({ selection }: { selection: Selection }) {
  const { graph, why, select } = selection;
  const route = why?.paths[0];

  if (!route) return null;

  return (
    <div className="rail__steps">
      <h3 className="rail__steps-heading">Why it is installed</h3>
      <ol className="steps">
        {route.nodes.map((id, index) => {
          const node = graph.node(id);
          const edge =
            index > 0 ? graph.edge(route.edges[index - 1] ?? "") : null;

          return (
            <li className="step" key={id}>
              <span className="step__number">{index + 1}</span>
              <div className="step__body">
                <button
                  className="step__title"
                  onClick={() => select(id)}
                  type="button"
                >
                  {node?.name}{" "}
                  <span className="step__version">{node?.version ?? ""}</span>
                </button>
                <p className="step__detail">
                  {edge
                    ? `Required by the step above as a ${
                        edge.kind === "unknown"
                          ? "dependency of a kind this lockfile does not record"
                          : edge.kind
                      }${edge.requestedRange ? `, matching ${edge.requestedRange}` : ""}.`
                    : "The project itself. Everything below is reached from here."}
                </p>
              </div>
            </li>
          );
        })}
      </ol>

      <p className="rail__evidence">
        Confidence:{" "}
        <span className="evidence-chip" data-level={route.evidence}>
          {route.evidence}
        </span>
        {why && why.paths.length > 1
          ? ` · ${why.paths.length - 1} other route${why.paths.length > 2 ? "s" : ""} reach it`
          : ""}
      </p>
    </div>
  );
}
