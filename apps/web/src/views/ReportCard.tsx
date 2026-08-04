import {
  type AdapterCapabilities,
  CAPABILITY_LABELS,
  type CapabilityCoverage,
} from "@lockviz/core";
import { formatBytes } from "../worker/client.js";
import type { AnalysisBundle } from "../worker/protocol.js";

interface ReportCardProps {
  bundle: AnalysisBundle;
  onAskQuestion: (question: QuestionId) => void;
}

export type QuestionId =
  | "why-installed"
  | "who-depends"
  | "duplicates"
  | "non-registry"
  | "peers"
  | "compare"
  | "evidence"
  | "export";

/**
 * The first screen after a file is dropped.
 *
 * Deliberately a report and a set of questions, never a graph. A force-directed
 * hairball of nine thousand packages answers nothing and takes ten seconds to
 * render; a table of counts plus "what would you like to know?" gets someone to
 * their actual question in one click.
 */
export function ReportCard({ bundle, onAskQuestion }: ReportCardProps) {
  const { graph, detection, validation, duplicates, fragmentation, findings } =
    bundle;

  const confidencePercent = Math.round(detection.confidence * 100);
  const nonRegistry = graph.nodes.filter(
    (node) => !node.isRoot && node.source !== "registry",
  ).length;
  const withIntegrity = graph.nodes.filter(
    (node) => !node.isRoot && node.integrity !== undefined,
  ).length;
  const installable = graph.nodes.filter((node) => !node.isRoot).length;
  const peerContexts = graph.nodes.filter(
    (node) => node.peerContext !== undefined,
  ).length;

  return (
    <section className="report" aria-labelledby="report-heading">
      <header className="report__header">
        <h2 className="report__heading" id="report-heading">
          {graph.provenance.filename}
        </h2>
        <p className="report__subheading">
          Detected as <strong>{formatName(detection.format)}</strong>
          {graph.provenance.formatVersion
            ? ` version ${graph.provenance.formatVersion}`
            : ""}{" "}
          with {confidencePercent}% confidence ·{" "}
          {formatBytes(graph.provenance.sourceBytes)} · analysed in{" "}
          {bundle.elapsedMs} ms
        </p>
      </header>

      <details className="report__reasons">
        <summary>Why lockviz thinks so</summary>
        <ul>
          {detection.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      </details>

      <h3 className="report__section-heading">What is in the file</h3>
      <dl className="report__stats">
        <Stat label="Instances" value={graph.nodes.length} />
        <Stat label="Unique packages" value={fragmentation.uniquePackages} />
        <Stat label="Relationships" value={graph.edges.length} />
        <Stat label="Roots" value={graph.roots.length} />
        <Stat label="Workspaces" value={graph.workspaces.length} />
        <Stat
          label="Duplicated packages"
          value={duplicates.duplicatedNames}
          tone={duplicates.duplicatedNames > 0 ? "warning" : "neutral"}
        />
        <Stat
          label="Major conflicts"
          value={duplicates.majorConflicts}
          tone={duplicates.majorConflicts > 0 ? "warning" : "neutral"}
        />
        <Stat label="Non-registry sources" value={nonRegistry} />
        <Stat
          label="Integrity coverage"
          value={
            installable === 0
              ? "—"
              : `${Math.round((withIntegrity / installable) * 100)}%`
          }
        />
        <Stat label="Peer contexts" value={peerContexts} />
      </dl>

      <h3 className="report__section-heading">
        What this file can and cannot tell you
      </h3>
      <p className="report__note">
        Every answer below is limited by what {formatName(detection.format)}{" "}
        records. A category marked <em>unknown</em> is not a clean result — it
        means the question cannot be answered from this file alone.
      </p>
      <CapabilityTable capabilities={graph.capabilities} />

      {(validation.issues.length > 0 ||
        findings.findings.length > 0 ||
        graph.warnings.length > 0) && (
        <>
          <h3 className="report__section-heading">Worth knowing</h3>
          <ul className="report__findings">
            {validation.issues.map((issue) => (
              <li
                className="report__finding"
                data-severity={issue.severity}
                key={issue.code}
              >
                <span aria-hidden="true">
                  {issue.severity === "error" ? "!" : "⚠"}
                </span>
                <span className="sr-only">
                  {issue.severity === "error" ? "Error:" : "Warning:"}
                </span>
                {issue.message}
              </li>
            ))}
            {findings.findings.map((finding) => (
              <li
                className="report__finding"
                data-severity="info"
                key={`${finding.kind}-${finding.summary}`}
              >
                <span aria-hidden="true">·</span>
                {finding.summary}
              </li>
            ))}
            {graph.warnings.map((warning) => (
              <li
                className="report__finding"
                data-severity="info"
                key={warning.code + warning.message}
              >
                <span aria-hidden="true">·</span>
                {warning.message}
              </li>
            ))}
          </ul>
        </>
      )}

      <h3 className="report__section-heading">What would you like to know?</h3>
      <div className="report__questions">
        <QuestionButton
          id="why-installed"
          label="Why is a package installed?"
          onAsk={onAskQuestion}
        />
        <QuestionButton
          id="who-depends"
          label="What depends on a package?"
          onAsk={onAskQuestion}
        />
        <QuestionButton
          id="duplicates"
          label={`Where are the duplicate versions?${duplicates.duplicatedNames > 0 ? ` (${duplicates.duplicatedNames})` : ""}`}
          onAsk={onAskQuestion}
          disabled={duplicates.duplicatedNames === 0}
        />
        <QuestionButton
          id="non-registry"
          label={`Which packages do not come from a registry?${nonRegistry > 0 ? ` (${nonRegistry})` : ""}`}
          onAsk={onAskQuestion}
          disabled={nonRegistry === 0}
        />
        <QuestionButton
          id="evidence"
          label="What is confirmed, and what was inferred?"
          onAsk={onAskQuestion}
        />
        <QuestionButton
          id="compare"
          label="What changed against another lockfile?"
          onAsk={onAskQuestion}
        />
        <QuestionButton
          id="export"
          label="Export this graph"
          onAsk={onAskQuestion}
        />
      </div>
    </section>
  );
}

function Stat({
  label,
  value,
  tone = "neutral",
}: {
  label: string;
  value: number | string;
  tone?: "neutral" | "warning";
}) {
  return (
    <div className="stat" data-tone={tone}>
      <dt className="stat__label">{label}</dt>
      <dd className="stat__value">{value}</dd>
    </div>
  );
}

function QuestionButton({
  id,
  label,
  onAsk,
  disabled = false,
}: {
  id: QuestionId;
  label: string;
  onAsk: (id: QuestionId) => void;
  disabled?: boolean;
}) {
  return (
    <button
      className="question"
      disabled={disabled}
      onClick={() => onAsk(id)}
      type="button"
    >
      {label}
    </button>
  );
}

/**
 * The capability matrix.
 *
 * Coverage is shown as a word, not only as a colour — `unknown` and
 * `not-applicable` mean genuinely different things and a reader has to be able
 * to tell them apart without decoding a legend.
 */
function CapabilityTable({
  capabilities,
}: {
  capabilities: AdapterCapabilities;
}) {
  const entries = Object.entries(capabilities) as [
    keyof AdapterCapabilities,
    CapabilityCoverage,
  ][];

  return (
    <table className="capabilities">
      <caption className="sr-only">
        What this lockfile format records, by category
      </caption>
      <thead>
        <tr>
          <th scope="col">Category</th>
          <th scope="col">Coverage</th>
          <th scope="col">What it means</th>
        </tr>
      </thead>
      <tbody>
        {entries.map(([key, coverage]) => (
          <tr key={key}>
            <th scope="row">{CAPABILITY_LABELS[key].label}</th>
            <td>
              <span className="coverage" data-coverage={coverage}>
                {COVERAGE_LABELS[coverage]}
              </span>
            </td>
            <td className="capabilities__description">
              {CAPABILITY_LABELS[key].description}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const COVERAGE_LABELS: Record<CapabilityCoverage, string> = {
  complete: "Complete",
  partial: "Partial",
  unknown: "Not recorded",
  "not-applicable": "Not applicable",
};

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
    case "bun-binary":
      return "Bun (binary)";
    default:
      return "an unknown format";
  }
}
