import type { Selection } from "../state/selection.js";
import { DetailTable } from "./DetailTable.js";
import { EvidenceBlock } from "./WhyInstalled.js";

/**
 * What an upgrade to the selected package would touch.
 *
 * The mirror of Why Installed, and the question that actually decides whether a
 * change is safe. Presented as counts plus the affected packages rather than as
 * a graph, because "how many, and which" is the shape of the answer.
 *
 * Careful with the framing: this is reachability. The view never says "risky",
 * because a hundred dependents that all use one stable function is safer than
 * one dependent that reaches into internals — and a lockfile cannot tell them
 * apart.
 */
export function ImpactView({ selection }: { selection: Selection }) {
  const { graph, impact, selectedId } = selection;

  if (impact === null || selectedId === null) {
    return (
      <p className="panel__empty">
        Select a package to see what depends on it.
      </p>
    );
  }

  const target = graph.node(selectedId);

  return (
    <section className="panel">
      <h3 className="panel__heading">
        What depends on <code>{target?.name}</code>?
      </h3>

      <dl className="report__stats">
        <div className="stat">
          <dt className="stat__label">Direct dependents</dt>
          <dd className="stat__value">{impact.directDependents.length}</dd>
        </div>
        <div className="stat">
          <dt className="stat__label">Total reachable</dt>
          <dd className="stat__value">{impact.transitiveDependents.length}</dd>
        </div>
        <div className="stat">
          <dt className="stat__label">Roots affected</dt>
          <dd className="stat__value">{impact.affectedRoots.length}</dd>
        </div>
        <div className="stat">
          <dt className="stat__label">Workspaces affected</dt>
          <dd className="stat__value">{impact.affectedWorkspaces.length}</dd>
        </div>
        <div className="stat">
          <dt className="stat__label">Furthest hop</dt>
          <dd className="stat__value">{impact.maxDistance}</dd>
        </div>
      </dl>

      {impact.affectedWorkspaces.length > 0 && (
        <>
          <h4 className="panel__subheading">Workspaces</h4>
          <ul className="chip-list">
            {impact.affectedWorkspaces.map((workspace) => (
              <li className="chip" key={workspace}>
                {workspace}
              </li>
            ))}
          </ul>
        </>
      )}

      {impact.transitiveDependents.length === 0 ? (
        <p className="panel__empty">
          Nothing depends on this package. Removing it would strand nothing.
        </p>
      ) : (
        <DetailTable
          caption={`Packages that reach ${target?.name ?? "the selection"}`}
          filterIds={impact.transitiveDependents}
          selection={selection}
        />
      )}

      <EvidenceBlock evidence={impact.evidence} />
    </section>
  );
}
