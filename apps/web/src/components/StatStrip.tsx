import type { AnalysisBundle } from "../worker/protocol.js";

/**
 * The headline numbers, always on screen.
 *
 * A dashboard's top strip: the handful of figures a reader wants without asking
 * for them. These are the ones that change how the rest of the screen should be
 * read — how big the graph is, how deep it goes, and whether anything about it
 * is unusual.
 *
 * Deliberately not a scoreboard. Nothing here is coloured "good" or "bad": a
 * high duplicate count is normal in a monorepo and alarming in a small app, and
 * a lockfile cannot tell which this is.
 */
export function StatStrip({ bundle }: { bundle: AnalysisBundle }) {
  const { graph, detection, duplicates, fragmentation } = bundle;

  const installable = graph.nodes.filter((node) => !node.isRoot);
  const withIntegrity = installable.filter(
    (node) => node.integrity !== undefined,
  );
  const nonRegistry = installable.filter(
    (node) => node.source !== "registry",
  ).length;

  return (
    <div className="stat-strip">
      <div className="stat-strip__file">
        <span className="stat-strip__format">
          {formatName(detection.format)}
        </span>
        <span className="stat-strip__filename">
          {graph.provenance.filename}
        </span>
      </div>

      <Cell label="Instances" value={graph.nodes.length} />
      <Cell label="Unique packages" value={fragmentation.uniquePackages} />
      <Cell label="Relationships" value={graph.edges.length} />
      <Cell label="Workspaces" value={graph.workspaces.length} />
      <Cell
        label="Duplicated"
        value={duplicates.duplicatedNames}
        tone={duplicates.duplicatedNames > 0 ? "notable" : "plain"}
      />
      <Cell
        label="Non-registry"
        value={nonRegistry}
        tone={nonRegistry > 0 ? "notable" : "plain"}
      />
      <Cell
        label="Integrity"
        value={
          installable.length === 0
            ? "—"
            : `${Math.round((withIntegrity.length / installable.length) * 100)}%`
        }
      />
      <Cell label="Analysed in" value={`${bundle.elapsedMs} ms`} />
    </div>
  );
}

function Cell({
  label,
  value,
  tone = "plain",
}: {
  label: string;
  value: number | string;
  tone?: "plain" | "notable";
}) {
  return (
    <div className="stat-strip__cell" data-tone={tone}>
      <span className="stat-strip__label">{label}</span>
      <span className="stat-strip__value">{value}</span>
    </div>
  );
}

function formatName(format: string): string {
  switch (format) {
    case "npm":
      return "npm";
    case "pnpm":
      return "pnpm";
    case "yarn-classic":
      return "Yarn Classic";
    case "yarn-modern":
      return "Yarn Berry";
    case "bun-text":
      return "Bun";
    default:
      return "unknown";
  }
}
