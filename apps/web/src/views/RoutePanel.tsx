import type { PackageInstance } from "@lockviz/core";
import type { Selection } from "../state/selection.js";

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
 * The left rail: places worth starting from, each opening its own route.
 *
 * The steps expand **underneath the row that was selected**, indented, rather
 * than in a separate section further down. With a long list the reader would
 * otherwise click near the top and have the answer appear off-screen at the
 * bottom, with no visible connection between the two.
 *
 * On the left rather than the right because the graph reads left-to-right from
 * the root: the explanation sits where the route begins.
 */
export function RoutePanel({ selection }: { selection: Selection }) {
  const { graph, why, impact, selectedId, select } = selection;

  const roots: Entry[] = graph.roots
    .map((id) => graph.node(id))
    .filter((node) => node !== undefined)
    .map((node) => ({
      id: node.id,
      title: node.name,
      note: `project root · ${graph.fanOut(node.id)} direct dependencies`,
    }));

  const duplicates: Entry[] = graph
    .packageNames()
    .map((name) => graph.instancesOf(name))
    .filter((instances) => instances.length > 1)
    .slice(0, 8)
    .flatMap((instances) => {
      const first = instances[0];
      return first
        ? [{ id: first.id, title: first.name, note: describeSpread(instances) }]
        : [];
    });

  // The selection may be neither a root nor a duplicate — it was clicked in the
  // graph. It still needs a row of its own to hang its steps from, or the
  // answer would have nowhere to appear.
  const selected = selectedId === null ? null : graph.node(selectedId);
  const listed = new Set([...roots, ...duplicates].map((entry) => entry.id));
  const picked: Entry[] =
    selected && !listed.has(selected.id)
      ? [
          {
            id: selected.id,
            title: selected.name,
            note: `${selected.version ?? "no version"} · selected in the graph`,
          },
        ]
      : [];

  const sections = [
    { heading: "Selected", entries: picked },
    { heading: "Start here", entries: roots },
    { heading: "Installed more than once", entries: duplicates },
  ].filter((section) => section.entries.length > 0);

  return (
    <aside aria-label="Packages and routes" className="rail glass">
      {sections.map((section) => (
        <section className="rail__section" key={section.heading}>
          <h2 className="rail__heading">{section.heading}</h2>

          {section.entries.map((entry) => {
            const active = entry.id === selectedId;
            return (
              <div className="rail__entry" key={entry.id}>
                <button
                  aria-expanded={active}
                  className="rail__item"
                  data-active={active}
                  onClick={() => select(active ? null : entry.id)}
                  type="button"
                >
                  <span className="rail__item-title">{entry.title}</span>
                  <span className="rail__item-note">{entry.note}</span>
                </button>

                {active && <RouteSteps selection={selection} />}
              </div>
            );
          })}
        </section>
      ))}

      {selected && why && why.paths.length === 0 && (
        <p className="rail__empty">
          No route from a declared root reaches this package.
        </p>
      )}

      {!selected && (
        <p className="rail__empty">
          Pick a package to trace its route from the project root.
        </p>
      )}

      {selected && impact && (
        <div className="rail__facts">
          <p>
            <strong>{impact.transitiveDependents.length}</strong> packages
            depend on this · <strong>{graph.fanOut(selected.id)}</strong> it
            depends on
          </p>
        </div>
      )}
    </aside>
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
