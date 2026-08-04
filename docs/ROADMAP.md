# Roadmap

Ordered by dependency, not by ambition. Each stage assumes the previous one is
trustworthy.

## v0.1 — the MVP

The deterministic foundation plus enough UI to be useful.

- [x] pnpm workspace, CI, GitHub Pages deploy
- [ ] Canonical model with evidence levels and deterministic instance ids
- [ ] Content-based format detection with a confidence score
- [ ] Adapters: npm (v1/v2/v3), pnpm (v5/v6/v9), Yarn Classic, Yarn Berry, `bun.lock`
- [ ] `bun.lockb` detected and explained, never guessed at
- [ ] Consistency validator, including a report of unrecognized sections
- [ ] Graph engine and structural analysis
- [ ] Why Installed, Impact View, Dependency Lanes, Detail Table
- [ ] Native lockfile view with the exact source range
- [ ] Semantic diff between two lockfiles
- [ ] Canonical JSON export with provenance and source hashes
- [ ] Full keyboard navigation and a textual equivalent for every view

## v0.2 — interoperability

- CycloneDX and SPDX export and import
- GraphML and CSV export
- Markdown and HTML reports
- Optional `package.json` intake, which upgrades several `unknown` capabilities
  to `complete` (notably dev/prod classification for Yarn Classic)

## v0.3 — Compare Managers Mode

Compare how npm, pnpm, Yarn and Bun resolve the same project: instance counts,
resolved versions, fragmentation, depth, peer contexts, hoisting-reachable
packages, possible phantom dependencies, workspace differences.

It reports structural differences and their consequences. It does not declare a
winner.

## v0.4 — History Mode

The X axis becomes real time — but only when there is verifiable temporal data:
several lockfiles, Git history, commit dates, publication dates. Time is never
inferred from the textual order of entries in a file.

## v0.5 — enrichment layers

Optional overlays from OSV, Trivy, Snyk, Dependency-Track and deps.dev. These are
strictly layers on top: the graph is always built from the lockfile alone, and
the tool stays fully functional offline.

## v0.6 — beyond the browser

- `@lockviz/cli` for CI pipelines
- A GitHub Action that comments the semantic diff on a pull request
- Dependency Matrix view for dense monorepos

## v0.7 — the AI layer

Natural language to queries, grounded explanations, diff summaries, prioritized
findings.

Gated on everything above being reliable. Every answer must cite the nodes,
edges, paths and evidence it used, name its assumptions and limitations, and
link to the view that shows it. It reads deterministic results; it never
produces them.

## Explicitly not goals

lockviz is not becoming another CVE scanner, another update bot, another
enterprise dashboard, another force-directed graph, another SBOM viewer, or
another chatbot that answers without evidence.
