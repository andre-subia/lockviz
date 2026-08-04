import type { PackageInstance } from "@lockviz/core";
import type { Selection } from "../state/selection.js";

/**
 * Describes why one package name has several instances.
 *
 * The distinction matters more than anywhere else in the product: several
 * instances of one *version* are peer contexts, which pnpm and Yarn create
 * deliberately. Calling that "2 versions" would be flatly wrong and would send
 * someone off to deduplicate correct behaviour.
 */
function describeSpread(instances: readonly PackageInstance[]): string {
  const versions = [...new Set(instances.map((node) => node.version))];

  if (versions.length === 1) {
    return `${instances.length} builds of ${versions[0]} against different peers`;
  }
  return `installed at ${versions.length} versions — ${versions.join(", ")}`;
}

/**
 * The left rail: what to look at, and the steps of whatever is selected.
 *
 * Mirrors the flows-and-steps pattern the reference layout uses. The top half
 * is a short list of entry points — the packages worth starting from — and the
 * bottom half is the selected package's route, one numbered step per hop, each
 * naming the relationship that produced it.
 *
 * On the left rather than the right because the graph reads left-to-right from
 * the root: the explanation sits where the route begins.
 */
export function RoutePanel({ selection }: { selection: Selection }) {
  const { graph, why, impact, selectedId, select } = selection;

  const entryPoints = graph.roots
    .map((id) => graph.node(id))
    .filter((node) => node !== undefined);

  const duplicated = graph
    .packageNames()
    .map((name) => graph.instancesOf(name))
    .filter((instances) => instances.length > 1)
    .slice(0, 6);

  const route = why?.paths[0];
  const selected = selectedId === null ? null : graph.node(selectedId);

  return (
    <aside className="rail glass">
      <section className="rail__section">
        <h2 className="rail__heading">Start here</h2>

        {entryPoints.map((node) => (
          <button
            className="rail__item"
            data-active={node.id === selectedId}
            key={node.id}
            onClick={() => select(node.id)}
            type="button"
          >
            <span className="rail__item-title">{node.name}</span>
            <span className="rail__item-note">
              project root · {graph.fanOut(node.id)} direct dependencies
            </span>
          </button>
        ))}

        {duplicated.map((instances) => {
          const first = instances[0];
          if (!first) return null;
          return (
            <button
              className="rail__item"
              key={first.name}
              onClick={() => select(first.id)}
              type="button"
            >
              <span className="rail__item-title">{first.name}</span>
              <span className="rail__item-note">
                {describeSpread(instances)}
              </span>
            </button>
          );
        })}
      </section>

      <section className="rail__section rail__section--grow">
        <h2 className="rail__heading">
          {selected ? "Why it is installed" : "Steps"}
        </h2>

        {!selected && (
          <p className="rail__empty">
            Pick a package to trace its route from the project root.
          </p>
        )}

        {selected && route && (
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
                      <span className="step__version">
                        {node?.version ?? ""}
                      </span>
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
        )}

        {selected && route && (
          <div className="rail__facts">
            <p>
              <strong>{impact?.transitiveDependents.length ?? 0}</strong>{" "}
              packages depend on this ·{" "}
              <strong>{graph.fanOut(selected.id)}</strong> it depends on
            </p>
            <p className="rail__evidence">
              Confidence:{" "}
              <span className="evidence-chip" data-level={route.evidence}>
                {route.evidence}
              </span>
              {why?.paths.length && why.paths.length > 1
                ? ` · ${why.paths.length - 1} other route${why.paths.length > 2 ? "s" : ""} reach it`
                : ""}
            </p>
          </div>
        )}

        {selected && !route && (
          <p className="rail__empty">
            No route from a declared root reaches this package.
          </p>
        )}
      </section>
    </aside>
  );
}
