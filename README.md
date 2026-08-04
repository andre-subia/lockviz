# lockviz

**Understand, compare and explain any JavaScript dependency graph before you upgrade, migrate or deploy.**

A manager-agnostic dependency graph debugger for `npm`, `pnpm`, Yarn and Bun lockfiles, with semantic diff, provenance-aware analysis, task-oriented visualization and explicit evidence levels.

Drag a lockfile in. Everything runs in your browser — no upload, no account, no package installs, no code execution.

→ **[andre-subia.github.io/lockviz](https://andre-subia.github.io/lockviz/)**

---

## The problem

A lockfile changes in a pull request and `git diff` shows four thousand lines. Nobody can answer the questions that actually matter:

- Why is this package installed at all?
- Who depends on it?
- What would actually change if I upgrade it?
- Where are the duplicate versions, and which package is blocking consolidation?
- Which peer dependency conflicts are real?
- Which of this is confirmed by the file, and which did the tool infer?

Existing tools answer *different* questions. Trivy and Snyk find vulnerabilities. Renovate and Dependabot propose upgrades. Dependency-Track manages SBOMs. GUAC builds supply chain knowledge graphs. GitHub's dependency graph builds an inventory.

lockviz is a **debugger**. It explains the exact structure you already have.

## What makes it different

- **Lockfiles are the input.** Not a manifest, not an API, not a registry crawl. The file that actually determines what gets installed.
- **Manager-agnostic without flattening.** A shared canonical model, but `nativeMetadata` preserves pnpm peer suffixes, Yarn virtual locators, npm install paths and Bun resolutions. Nothing is silently normalized away.
- **Instances, not `name@version`.** Two builds of `vite@6.0.0` resolved against different peers are two different nodes. Merging them is a bug, and there is a test that says so.
- **Evidence levels on every claim.** Each field is marked `explicit`, `derived`, `inferred` or `unknown`. Missing data never becomes `false`.
- **Traceable to the line.** Every node and edge points back to the byte range in the file it came from.
- **Semantic diff, not text diff.** Both graphs are normalized first, then compared structurally.
- **Task-oriented UI.** The first screen is a report and a set of questions — never a hairball force graph.
- **Local-first.** Your lockfile never leaves the browser.

## Supported formats

| File | Support |
|---|---|
| `package-lock.json` (v1, v2, v3) | full |
| `npm-shrinkwrap.json` | full |
| `pnpm-lock.yaml` (v5, v6, v9) | full, including peer contexts |
| `yarn.lock` (Classic / v1) | full |
| `yarn.lock` (Berry / v6+) | full, including virtual resolutions |
| `bun.lock` | full |
| `bun.lockb` | detected, not parsed — convert with `bun install --save-text-lockfile` |

Every parser declares what it can and cannot recover, and the app shows you that up front instead of guessing.

## Packages

| Package | What it is |
|---|---|
| `packages/core` | `@lockviz/core` — detection, parsing, canonical model, graph engine, analysis, semantic diff, export. No DOM. |
| `apps/web` | The browser app deployed to GitHub Pages. |

`core` is the product; the web app is one consumer of it. A CLI and a GitHub Action can be built on the same package without rewriting anything.

## Development

```bash
pnpm install
pnpm dev        # web app at localhost:5173
pnpm test       # unit + integration
pnpm typecheck
pnpm lint
pnpm build
```

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — pipeline and adapter contracts
- [`docs/DATA-MODEL.md`](docs/DATA-MODEL.md) — canonical model and instance identity
- [`docs/DETECTION.md`](docs/DETECTION.md) — format detection and confidence
- [`docs/EVIDENCE.md`](docs/EVIDENCE.md) — evidence levels and derivation rules
- [`docs/CAPABILITIES.md`](docs/CAPABILITIES.md) — what each parser can recover
- [`docs/VISUAL-GRAMMAR.md`](docs/VISUAL-GRAMMAR.md) — visual encoding rules
- [`docs/ACCESSIBILITY.md`](docs/ACCESSIBILITY.md) · [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md) · [`docs/SECURITY.md`](docs/SECURITY.md)
- [`docs/ROADMAP.md`](docs/ROADMAP.md) — what is deliberately not built yet

## License

MIT © André Subia
