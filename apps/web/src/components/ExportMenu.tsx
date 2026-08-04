import type { NormalizedDependencyGraph } from "@lockviz/core";
import { toCanonicalJson, toCsv, toCycloneDx, toGraphMl } from "@lockviz/core";
import { useCallback } from "react";

/**
 * Exports, as a download.
 *
 * The file is built in memory and handed to the browser as a blob — nothing is
 * uploaded, which keeps the local-first promise true even on the way out.
 *
 * The canonical JSON is listed first and described as lossless on purpose:
 * every other format drops evidence levels, peer contexts and source
 * locations, and a reader choosing an export should know which one keeps the
 * things this tool exists to preserve.
 */
export function ExportMenu({ graph }: { graph: NormalizedDependencyGraph }) {
  const download = useCallback(
    (contents: string, filename: string, type: string) => {
      const url = URL.createObjectURL(new Blob([contents], { type }));
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      URL.revokeObjectURL(url);
    },
    [],
  );

  const base = graph.provenance.filename.replace(
    /\.(json|yaml|lock|lockb)$/,
    "",
  );

  return (
    <section className="panel">
      <h3 className="panel__heading">Export</h3>
      <p className="panel__lede">
        Every export carries the source file's SHA-256 and the parser version,
        so a report can be checked against the lockfile it describes.
      </p>
      <div className="report__questions">
        <button
          className="question"
          onClick={() =>
            download(
              toCanonicalJson(graph),
              `${base}.lockviz.json`,
              "application/json",
            )
          }
          type="button"
        >
          Canonical JSON — lossless
        </button>
        <button
          className="question"
          onClick={() =>
            download(toCycloneDx(graph), `${base}.cdx.json`, "application/json")
          }
          type="button"
        >
          CycloneDX 1.5
        </button>
        <button
          className="question"
          onClick={() => download(toCsv(graph), `${base}.csv`, "text/csv")}
          type="button"
        >
          CSV
        </button>
        <button
          className="question"
          onClick={() =>
            download(toGraphMl(graph), `${base}.graphml`, "application/xml")
          }
          type="button"
        >
          GraphML
        </button>
      </div>
      <p className="panel__lede">
        CycloneDX, CSV and GraphML cannot express peer contexts, evidence levels
        or source locations. Each states so in its own metadata.
      </p>
    </section>
  );
}
