import type { SemanticDiff } from "../diff/semantic-diff.js";
import type { NormalizedDependencyGraph } from "../model/graph.js";

/** One row per package instance, with everything the detail table shows. */
const CSV_COLUMNS = [
  "id",
  "name",
  "version",
  "source",
  "peerContext",
  "workspace",
  "installPath",
  "integrity",
  "isRoot",
  "manager",
  "evidenceVersion",
  "evidenceSource",
  "evidenceIntegrity",
  "evidencePeerContext",
  "sourceFile",
  "sourceLine",
] as const;

/**
 * The node table as CSV.
 *
 * Deliberately includes the evidence columns. A spreadsheet of packages that
 * omits how well each field is known would be exactly the kind of
 * false-confidence artefact this tool exists to avoid.
 */
export function toCsv(graph: NormalizedDependencyGraph): string {
  const rows = [CSV_COLUMNS.join(",")];

  for (const node of graph.nodes) {
    rows.push(
      [
        node.id,
        node.name,
        node.version ?? "",
        node.source,
        node.peerContext ?? "",
        node.workspace ?? "",
        node.installPath ?? "",
        node.integrity ?? "",
        String(node.isRoot),
        node.manager,
        node.evidence.version,
        node.evidence.source,
        node.evidence.integrity,
        node.evidence.peerContext,
        node.sourceLocation?.file ?? "",
        node.sourceLocation?.startLine === undefined
          ? ""
          : String(node.sourceLocation.startLine),
      ]
        .map(escapeCsv)
        .join(","),
    );
  }

  return `${rows.join("\n")}\n`;
}

/** RFC 4180 quoting: only when needed, and doubling any inner quote. */
function escapeCsv(value: string): string {
  if (!/[",\n\r]/.test(value)) return value;
  return `"${value.replace(/"/g, '""')}"`;
}

/**
 * GraphML, for Gephi, yEd and Cytoscape.
 *
 * Only the fields those tools can act on are emitted; the canonical JSON export
 * remains the lossless one.
 */
export function toGraphMl(graph: NormalizedDependencyGraph): string {
  const keys = [
    '<key id="name" for="node" attr.name="name" attr.type="string"/>',
    '<key id="version" for="node" attr.name="version" attr.type="string"/>',
    '<key id="source" for="node" attr.name="source" attr.type="string"/>',
    '<key id="peerContext" for="node" attr.name="peerContext" attr.type="string"/>',
    '<key id="isRoot" for="node" attr.name="isRoot" attr.type="boolean"/>',
    '<key id="kind" for="edge" attr.name="kind" attr.type="string"/>',
    '<key id="evidence" for="edge" attr.name="evidence" attr.type="string"/>',
    '<key id="range" for="edge" attr.name="requestedRange" attr.type="string"/>',
  ];

  const nodes = graph.nodes.map(
    (node) => `    <node id="${xml(node.id)}">
      <data key="name">${xml(node.name)}</data>
      <data key="version">${xml(node.version ?? "")}</data>
      <data key="source">${xml(node.source)}</data>
      <data key="peerContext">${xml(node.peerContext ?? "")}</data>
      <data key="isRoot">${node.isRoot}</data>
    </node>`,
  );

  const edges = graph.edges.map(
    (
      edge,
    ) => `    <edge id="${xml(edge.id)}" source="${xml(edge.from)}" target="${xml(edge.to)}">
      <data key="kind">${xml(edge.kind)}</data>
      <data key="evidence">${xml(edge.evidence)}</data>
      <data key="range">${xml(edge.requestedRange ?? "")}</data>
    </edge>`,
  );

  return `<?xml version="1.0" encoding="UTF-8"?>
<graphml xmlns="http://graphml.graphdrawing.org/xmlns">
  <!-- Exported by lockviz from ${xml(graph.provenance.filename)} (sha256:${graph.provenance.sourceHash}). -->
  <!-- GraphML cannot carry evidence levels or source locations; use the canonical JSON export for those. -->
${keys.map((key) => `  ${key}`).join("\n")}
  <graph id="dependencies" edgedefault="directed">
${nodes.join("\n")}
${edges.join("\n")}
  </graph>
</graphml>
`;
}

function xml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * A diff as Markdown, for pasting into a pull request.
 *
 * This is the artefact that turns "this lockfile changed too much and I do not
 * understand why" into a reviewable summary. The limitations are part of the
 * output, not a footnote — a reviewer needs to know what the diff could not see.
 */
export function diffToMarkdown(diff: SemanticDiff): string {
  const { summary } = diff;
  const lines: string[] = [];

  lines.push(`## Dependency changes`);
  lines.push("");
  lines.push(
    `\`${diff.before.filename}\` → \`${diff.after.filename}\`${diff.crossManager ? ` (${diff.before.format} → ${diff.after.format})` : ""}`,
  );
  lines.push("");

  const counts: [string, number][] = [
    ["instances added", summary.instancesAdded],
    ["instances removed", summary.instancesRemoved],
    ["versions changed", summary.versionsChanged],
    ["upgrades", summary.upgrades],
    ["downgrades", summary.downgrades],
    ["sources changed", summary.sourcesChanged],
    ["peer contexts changed", summary.peerContextsChanged],
    ["duplicates created", summary.duplicatesCreated],
    ["duplicates removed", summary.duplicatesRemoved],
    ["workspaces affected", summary.workspacesAffected],
    ["git dependencies introduced", summary.gitDependenciesIntroduced],
  ];

  const notable = counts.filter(([, count]) => count > 0);
  if (notable.length === 0) {
    lines.push("**No semantic changes.** The files differ only in formatting.");
  } else {
    for (const [label, count] of notable) {
      lines.push(`- **${count}** ${label}`);
    }
  }

  if (diff.changes.length > 0) {
    lines.push("");
    lines.push("### Changes, widest reach first");
    lines.push("");
    lines.push("| Change | Package | Reach | Roots affected |");
    lines.push("| --- | --- | ---: | ---: |");
    for (const change of diff.changes.slice(0, 50)) {
      lines.push(
        `| ${change.kind} | ${change.summary.replace(/\|/g, "\\|")} | ${change.impactRadius} | ${change.affectedRoots.length} |`,
      );
    }
    if (diff.changes.length > 50) {
      lines.push("");
      lines.push(`_${diff.changes.length - 50} further changes not shown._`);
    }
  }

  lines.push("");
  lines.push("### What this diff cannot tell you");
  lines.push("");
  for (const limitation of diff.evidence.limitations) {
    lines.push(`- ${limitation}`);
  }

  lines.push("");
  lines.push(
    `<sub>Generated by lockviz from \`sha256:${diff.before.sourceHash.slice(0, 12)}\` and \`sha256:${diff.after.sourceHash.slice(0, 12)}\`.</sub>`,
  );

  return `${lines.join("\n")}\n`;
}
