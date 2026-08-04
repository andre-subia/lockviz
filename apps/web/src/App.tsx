import { useCallback, useEffect, useRef, useState } from "react";
import { GitHubIcon, LogoMark } from "./components/Brand";
import { type DroppedFile, DropZone } from "./components/DropZone";
import { ExportMenu } from "./components/ExportMenu";
import { StatStrip } from "./components/StatStrip";
import { DiffView } from "./views/DiffView";
import { Explorer } from "./views/Explorer";
import { type QuestionId, ReportCard } from "./views/ReportCard";
import { AnalysisClient, type WorkerError } from "./worker/client";
import type { AnalysisBundle } from "./worker/protocol";

type Status =
  | { phase: "idle" }
  | { phase: "analysing"; filename: string }
  | { phase: "ready"; bundle: AnalysisBundle; sourceText: string }
  | { phase: "failed"; error: WorkerError; file: DroppedFile };

export function App() {
  const [status, setStatus] = useState<Status>({ phase: "idle" });
  const clientRef = useRef<AnalysisClient | null>(null);

  if (clientRef.current === null) clientRef.current = new AnalysisClient();

  useEffect(() => {
    const client = clientRef.current;
    return () => client?.dispose();
  }, []);

  const analyse = useCallback(
    async (
      file: DroppedFile,
      format?: Parameters<AnalysisClient["parse"]>[2],
    ) => {
      setStatus({ phase: "analysing", filename: file.name });
      try {
        const bundle = await clientRef.current?.parse(
          file.bytes,
          file.name,
          format,
        );
        if (bundle) {
          setStatus({
            phase: "ready",
            bundle,
            // Kept so the Native view can show the exact lines a node came
            // from. Decoded once here rather than per lookup.
            sourceText: new TextDecoder().decode(file.bytes),
          });
        }
      } catch (error) {
        setStatus({ phase: "failed", error: error as WorkerError, file });
      }
    },
    [],
  );

  // The graph is the landing screen — a reader who dropped a lockfile wants to
  // see their dependency graph, not a page of counts. The report is one click
  // away and stays available the whole time.
  const [question, setQuestion] = useState<QuestionId | null>(null);
  const [showReport, setShowReport] = useState(false);

  const askQuestion = useCallback((asked: QuestionId) => {
    setQuestion(asked);
  }, []);

  return (
    <div className="app">
      <header className="app__header">
        <div className="brand">
          <LogoMark />
          <h1 className="app__wordmark">Lockviz</h1>
        </div>
        <p className="app__tagline">dependency graph explorer</p>

        {status.phase === "ready" && <StatStrip bundle={status.bundle} />}
        <div className="app__header-spacer" />
        {status.phase === "ready" && (
          <button
            aria-expanded={showReport}
            className="app__reset"
            onClick={() => setShowReport((open) => !open)}
            type="button"
          >
            {showReport ? "Hide report" : "Report"}
          </button>
        )}
        {status.phase === "ready" && (
          <button
            className="app__reset"
            onClick={() => {
              setQuestion(null);
              setStatus({ phase: "idle" });
            }}
            type="button"
          >
            Load another file
          </button>
        )}
        <a
          className="app__repo-link"
          href="https://github.com/andre-subia/lockviz"
          rel="noreferrer"
          target="_blank"
        >
          <GitHubIcon />
          GitHub
        </a>
      </header>

      <main className="app__main" data-phase={status.phase}>
        {/* Every phase change is announced, so a screen reader user is not
            left waiting on a silent spinner. */}
        <div aria-live="polite" className="sr-only">
          {status.phase === "analysing"
            ? `Analysing ${status.filename}`
            : status.phase === "ready"
              ? `Analysis complete: ${status.bundle.graph.nodes.length} package instances found`
              : status.phase === "failed"
                ? `Could not read the file: ${status.error.message}`
                : ""}
        </div>

        {status.phase === "idle" && <Intake onFile={analyse} />}

        {status.phase === "analysing" && (
          <p className="app__status">Analysing {status.filename}…</p>
        )}

        {status.phase === "failed" && (
          <Failure
            error={status.error}
            file={status.file}
            onRetryAs={(format) => void analyse(status.file, format)}
            onStartOver={() => setStatus({ phase: "idle" })}
          />
        )}

        {status.phase === "ready" && (
          <>
            {question !== null && (
              <button
                className="question explorer__back"
                onClick={() => setQuestion(null)}
                type="button"
              >
                ← Back to the graph
              </button>
            )}

            {question === "export" ? (
              <ExportMenu graph={status.bundle.graph} />
            ) : question === "compare" ? (
              <DiffView
                baseline={status.bundle.graph}
                // biome-ignore lint/style/noNonNullAssertion: the client is created before first render
                client={clientRef.current!}
              />
            ) : (
              <Explorer
                graph={status.bundle.graph}
                sourceText={status.sourceText}
                initialQuestion={
                  question === "who-depends"
                    ? "impact"
                    : question === "why-installed"
                      ? "why"
                      : question === "duplicates" || question === "non-registry"
                        ? "all"
                        : // No specific question: land on the graph. Someone
                          // who just dropped a lockfile wants to see it.
                          "graph"
                }
              />
            )}

            {showReport && (
              <aside className="drawer glass">
                <div className="drawer__header">
                  <h2 className="drawer__title">Report</h2>
                  <button
                    className="icon-button"
                    onClick={() => setShowReport(false)}
                    title="Close the report"
                    type="button"
                  >
                    ✕
                  </button>
                </div>
                <ReportCard
                  bundle={status.bundle}
                  onAskQuestion={(asked) => {
                    askQuestion(asked);
                    setShowReport(false);
                  }}
                />
              </aside>
            )}
          </>
        )}
      </main>

      <footer className="app__footer">
        MIT licensed · runs entirely on your machine · no telemetry
      </footer>
    </div>
  );
}

/** Bundled so a first-time visitor can see the tool work without finding a
 * lockfile of their own. Fetched from the app's own origin, never uploaded. */
const SAMPLES: { label: string; path: string; filename: string }[] = [
  {
    label: "npm — duplicate lodash versions",
    path: "samples/demo-app.package-lock.json",
    filename: "package-lock.json",
  },
  {
    label: "pnpm — one package, two peer contexts",
    path: "samples/peer-contexts.pnpm-lock.yaml",
    filename: "pnpm-lock.yaml",
  },
];

function Intake({ onFile }: { onFile: (file: DroppedFile) => void }) {
  const loadSample = async (sample: (typeof SAMPLES)[number]) => {
    const response = await fetch(`${import.meta.env.BASE_URL}${sample.path}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    onFile({ name: sample.filename, size: bytes.byteLength, bytes });
  };

  return (
    <section className="intake">
      <div className="intake__lede">
        <h2 className="intake__title">
          Understand a dependency graph before you change it
        </h2>
        <p className="intake__subtitle">
          Why a package is installed, what depends on it, what an upgrade would
          actually change — answered from your lockfile, with the evidence
          attached.
        </p>
      </div>

      <DropZone onFile={onFile} />

      <p className="intake__privacy">
        <span aria-hidden="true">🔒</span>
        Everything runs in your browser. Your lockfile is never uploaded.
      </p>

      <div className="intake__samples">
        <p className="intake__samples-label">Or try a sample:</p>
        <div className="report__questions">
          {SAMPLES.map((sample) => (
            <button
              className="question"
              key={sample.path}
              onClick={() => void loadSample(sample)}
              type="button"
            >
              {sample.label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

/**
 * A failure the reader can do something about.
 *
 * Each kind gets its own remedy: an ambiguous file offers the candidate formats
 * as buttons, a `bun.lockb` shows the exact command that produces a readable
 * file. A generic "failed to parse" would waste the one thing the error knows.
 */
function Failure({
  error,
  onRetryAs,
  onStartOver,
}: {
  error: WorkerError;
  file: DroppedFile;
  onRetryAs: (format: Parameters<AnalysisClient["parse"]>[2]) => void;
  onStartOver: () => void;
}) {
  return (
    <section className="failure" role="alert">
      <h2 className="failure__title">
        {error.kind === "ambiguous"
          ? "This file could be more than one format"
          : error.kind === "binary-lockfile"
            ? "This is a binary lockfile"
            : "lockviz could not read this file"}
      </h2>
      <p className="failure__message">{error.message}</p>

      {error.kind === "ambiguous" && error.detection && (
        <div className="failure__choices">
          {error.detection.candidates.map((candidate) => (
            <button
              className="question"
              key={candidate.format}
              onClick={() => onRetryAs(candidate.format)}
              type="button"
            >
              Read it as {candidate.format} (
              {Math.round(candidate.confidence * 100)}% match)
            </button>
          ))}
        </div>
      )}

      {error.conversionCommand && (
        <pre className="failure__command">
          <code>{error.conversionCommand}</code>
        </pre>
      )}

      <button className="question" onClick={onStartOver} type="button">
        Try a different file
      </button>
    </section>
  );
}
