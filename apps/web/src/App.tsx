import { useState } from "react";
import { type DroppedFile, DropZone } from "./components/DropZone";

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} kB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

export function App() {
  const [file, setFile] = useState<DroppedFile | null>(null);

  return (
    <div className="app">
      <header className="app__header">
        <h1 className="app__wordmark">lockviz</h1>
        <p className="app__tagline">dependency graph debugger</p>
        <div className="app__header-spacer" />
        <a
          className="app__repo-link"
          href="https://github.com/andre-subia/lockviz"
        >
          GitHub
        </a>
      </header>

      <main className="app__main">
        <section className="intake">
          <div className="intake__lede">
            <h2 className="intake__title">
              Understand a dependency graph before you change it
            </h2>
            <p className="intake__subtitle">
              Why a package is installed, who depends on it, what an upgrade
              would actually change — answered from your lockfile, with the
              evidence attached.
            </p>
          </div>

          <DropZone onFile={setFile} />

          <p className="intake__privacy">
            <span aria-hidden="true">🔒</span>
            Everything runs in your browser. Your lockfile is never uploaded.
          </p>

          {file && (
            <div className="intake__accepted" aria-live="polite">
              <dl>
                <dt>File</dt>
                <dd>{file.name}</dd>
                <dt>Size</dt>
                <dd>{formatBytes(file.size)}</dd>
              </dl>
            </div>
          )}
        </section>
      </main>

      <footer className="app__footer">
        MIT licensed · runs entirely on your machine · no telemetry
      </footer>
    </div>
  );
}
