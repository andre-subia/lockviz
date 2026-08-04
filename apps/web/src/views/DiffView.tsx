import type { NormalizedDependencyGraph, SemanticDiff } from "@lockviz/core";
import { diffToMarkdown } from "@lockviz/core";
import { useCallback, useState } from "react";
import { type DroppedFile, DropZone } from "../components/DropZone.js";
import { DIFF_MARKS, type DiffState } from "../viz/encoding.js";
import type { AnalysisClient } from "../worker/client.js";
import { EvidenceBlock } from "./WhyInstalled.js";

/**
 * The semantic diff between two lockfiles.
 *
 * The view the whole product exists for: turning "this lockfile changed too
 * much and I do not understand why" into a ranked list of what actually
 * changed. Ordered by reach rather than alphabetically, because the reader's
 * question is "what should I look at first", not "what starts with A".
 */
export function DiffView({
  baseline,
  client,
}: {
  baseline: NormalizedDependencyGraph;
  client: AnalysisClient;
}) {
  const [diff, setDiff] = useState<SemanticDiff | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const compare = useCallback(
    async (file: DroppedFile) => {
      setBusy(true);
      setError(null);
      try {
        const other = await client.parse(file.bytes, file.name);
        setDiff(await client.diff(baseline, other.graph));
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : String(caught));
      } finally {
        setBusy(false);
      }
    },
    [baseline, client],
  );

  const copyMarkdown = useCallback(async () => {
    if (diff === null) return;
    await navigator.clipboard.writeText(diffToMarkdown(diff));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [diff]);

  if (diff === null) {
    return (
      <section className="panel">
        <h3 className="panel__heading">What changed?</h3>
        <p className="panel__lede">
          Drop the other lockfile — the one from <code>main</code>, or from
          before the upgrade. Both are compared as graphs, so reformatting and a
          change of package manager produce no noise.
        </p>
        <DropZone onFile={(file) => void compare(file)} />
        {busy && <p className="app__status">Comparing…</p>}
        {error && (
          <p className="failure__message" role="alert">
            {error}
          </p>
        )}
      </section>
    );
  }

  const { summary } = diff;
  const counts: [string, number][] = [
    ["added", summary.instancesAdded],
    ["removed", summary.instancesRemoved],
    ["upgraded", summary.upgrades],
    ["downgraded", summary.downgrades],
    ["sources changed", summary.sourcesChanged],
    ["duplicates created", summary.duplicatesCreated],
    ["duplicates removed", summary.duplicatesRemoved],
    ["workspaces affected", summary.workspacesAffected],
    ["git dependencies added", summary.gitDependenciesIntroduced],
  ];

  return (
    <section className="panel">
      <h3 className="panel__heading">What changed?</h3>
      <p className="panel__lede">
        <code>{diff.before.filename}</code> → <code>{diff.after.filename}</code>
        {diff.crossManager
          ? ` · comparing ${diff.before.format} against ${diff.after.format}`
          : ""}
      </p>

      {diff.changes.length === 0 ? (
        <p className="panel__empty">
          No semantic changes. The two files differ only in formatting.
        </p>
      ) : (
        <>
          <dl className="report__stats">
            {counts
              .filter(([, count]) => count > 0)
              .map(([label, count]) => (
                <div className="stat" key={label}>
                  <dt className="stat__label">{label}</dt>
                  <dd className="stat__value">{count}</dd>
                </div>
              ))}
          </dl>

          <h4 className="panel__subheading">Changes, widest reach first</h4>
          <ol className="changes">
            {diff.changes.slice(0, 100).map((change) => {
              const mark = DIFF_MARKS[toDiffState(change.kind)];
              return (
                <li
                  className="change"
                  data-state={toDiffState(change.kind)}
                  key={`${change.kind}-${change.name}-${change.beforeId ?? ""}-${change.afterId ?? ""}`}
                >
                  <span aria-hidden="true" className="change__mark">
                    {mark.symbol}
                  </span>
                  <span className="sr-only">{mark.label}:</span>
                  <span className="change__summary">{change.summary}</span>
                  <span className="change__reach">
                    reaches {change.impactRadius} package
                    {change.impactRadius === 1 ? "" : "s"}
                    {change.affectedRoots.length > 0
                      ? ` · ${change.affectedRoots.length} root${change.affectedRoots.length === 1 ? "" : "s"}`
                      : ""}
                  </span>
                </li>
              );
            })}
          </ol>

          {diff.changes.length > 100 && (
            <p className="panel__lede">
              {diff.changes.length - 100} further changes are not listed. Export
              the report to see all of them.
            </p>
          )}
        </>
      )}

      <div className="report__questions">
        <button className="question" onClick={copyMarkdown} type="button">
          {copied ? "Copied" : "Copy as Markdown for a pull request"}
        </button>
        <button
          className="question"
          onClick={() => setDiff(null)}
          type="button"
        >
          Compare a different file
        </button>
      </div>

      <EvidenceBlock evidence={diff.evidence} />
    </section>
  );
}

/** Collapses the change kinds onto the four states the visual grammar defines. */
function toDiffState(kind: SemanticDiff["changes"][number]["kind"]): DiffState {
  switch (kind) {
    case "added":
      return "added";
    case "removed":
      return "removed";
    default:
      return "changed";
  }
}
