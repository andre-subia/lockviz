import type { AnalysisEvidence, DependencyPath } from "@lockviz/core";
import type { Selection } from "../state/selection.js";

/**
 * The paths from a project root to the selected package.
 *
 * A layered chain rather than a graph, because the answer to "why is this
 * installed?" is a *route*, and a route is a list. Rendering it as a subgraph
 * would obscure the one thing being asked about.
 *
 * SVG, not canvas: these are small by construction — a handful of paths of a
 * handful of hops — so every node can be a real, focusable, labelled element.
 */
export function WhyInstalled({ selection }: { selection: Selection }) {
  const { graph, why, selectedId, select } = selection;

  if (why === null || selectedId === null) {
    return (
      <p className="panel__empty">
        Select a package to see why it is installed.
      </p>
    );
  }

  const target = graph.node(selectedId);

  if (why.paths.length === 0) {
    return (
      <section className="panel">
        <h3 className="panel__heading">
          Why is <code>{target?.name}</code> installed?
        </h3>
        <p className="panel__empty">
          No route from a declared root reaches this package.
        </p>
        <EvidenceBlock evidence={why.evidence} />
      </section>
    );
  }

  return (
    <section className="panel">
      <h3 className="panel__heading">
        Why is <code>{target?.name}</code> installed?
      </h3>
      <p className="panel__lede">
        {why.paths.length === 1
          ? "One route reaches it:"
          : `${why.paths.length} routes reach it, shortest first:`}
        {why.truncated ? " (the search stopped early — see below)" : ""}
      </p>

      <ol className="paths">
        {why.paths.map((path) => (
          <PathChain
            key={path.nodes.join(">")}
            onSelect={select}
            path={path}
            selection={selection}
          />
        ))}
      </ol>

      <EvidenceBlock evidence={why.evidence} />
    </section>
  );
}

function PathChain({
  path,
  selection,
  onSelect,
}: {
  path: DependencyPath;
  selection: Selection;
  onSelect: (id: string) => void;
}) {
  const { graph } = selection;

  return (
    <li className="path">
      <span className="path__meta">
        {path.length} hop{path.length === 1 ? "" : "s"} ·{" "}
        <span className="evidence-chip" data-level={path.evidence}>
          {path.evidence}
        </span>
      </span>
      <ol className="path__chain">
        {path.nodes.map((id, index) => {
          const node = graph.node(id);
          const edge =
            index > 0 ? graph.edge(path.edges[index - 1] ?? "") : null;

          return (
            <li className="path__step" key={id}>
              {edge && (
                <span className="path__edge" data-kind={edge.kind}>
                  <span aria-hidden="true">↓</span>
                  <span className="path__edge-label">
                    {edge.kind === "unknown" ? "kind not recorded" : edge.kind}
                    {edge.requestedRange ? ` ${edge.requestedRange}` : ""}
                  </span>
                </span>
              )}
              <button
                className="path__node"
                data-role={selection.roleOf(id)}
                onClick={() => onSelect(id)}
                type="button"
              >
                <span className="path__node-name">{node?.name}</span>
                {node?.version && (
                  <span className="path__node-version">{node.version}</span>
                )}
                {node?.isRoot && (
                  <span className="detail-row__badge">root</span>
                )}
              </button>
            </li>
          );
        })}
      </ol>
    </li>
  );
}

/**
 * What an answer is built on, and what it cannot tell you.
 *
 * Shown inline rather than behind a disclosure. Limitations that need a click
 * to find are limitations nobody reads, and the whole premise of the tool is
 * that a reader knows how far to trust what they are looking at.
 */
export function EvidenceBlock({ evidence }: { evidence: AnalysisEvidence }) {
  return (
    <aside className="evidence" aria-label="Evidence for this answer">
      <h4 className="evidence__heading">How this was worked out</h4>
      <dl className="evidence__facts">
        <dt>Confidence</dt>
        <dd>
          <span className="evidence-chip" data-level={evidence.level}>
            {evidence.level}
          </span>
        </dd>
        <dt>Used</dt>
        <dd>
          {evidence.nodes.length} package
          {evidence.nodes.length === 1 ? "" : "s"}, {evidence.edges.length}{" "}
          relationship{evidence.edges.length === 1 ? "" : "s"}
        </dd>
        {evidence.algorithm && (
          <>
            <dt>Method</dt>
            <dd>{evidence.algorithm}</dd>
          </>
        )}
        {evidence.sourceLocations.length > 0 && (
          <>
            <dt>Traced to</dt>
            <dd>
              {evidence.sourceLocations.length} location
              {evidence.sourceLocations.length === 1 ? "" : "s"} in the file
            </dd>
          </>
        )}
      </dl>

      <h4 className="evidence__heading">What this cannot tell you</h4>
      <ul className="evidence__limitations">
        {evidence.limitations.map((limitation) => (
          <li key={limitation}>{limitation}</li>
        ))}
      </ul>
    </aside>
  );
}
