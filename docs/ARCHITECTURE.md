# Architecture

## The pipeline

Every lockfile takes the same path. Each stage has one job and hands a typed
value to the next.

```
File bytes
  ↓  detect/        which format is this, and how sure are we?
Detection result
  ↓  adapters/      format-specific deterministic parser
Canonical model    (PackageInstance[] + DependencyEdge[] + capabilities)
  ↓  validate/      referential integrity, unrecognized sections
Validated model
  ↓  graph/         graphology instance + indices
Graph
  ↓  analysis/      paths, duplicates, cycles, peers, metrics
Analysis results   (each one carries AnalysisEvidence)
  ↓  views/         coordinated task-oriented visualizations
UI
  ↓  (future) ai/   explains results — never produces them
```

The important property: **stages before `analysis/` are pure and deterministic**.
The same bytes always produce the same graph, byte for byte. There is a test for
this on every fixture.

## Where the value actually is

The visualization is the experience. The defensible part is everything under
`packages/core`:

1. **Parser quality** — recovering what each manager really encoded.
2. **Canonical model fidelity** — a shared shape that does not erase differences.
3. **Traceability** — every node and edge points back to a byte range.
4. **Semantic comparison** — diffing graphs, not lines.
5. **Lossless normalization** — `nativeMetadata` keeps what the common model has
   no field for.
6. **Uncertainty handling** — `unknown` is a first-class answer.
7. **Reproducibility** — deterministic ids and stable output ordering.

## Package boundaries

`packages/core` has no DOM dependency and no network access. That is a hard
constraint, not a preference: it is what lets the same code run in the browser,
in a Web Worker, in a future CLI and in a future GitHub Action.

`apps/web` consumes `@lockviz/core`. It owns rendering, interaction, keyboard
navigation and URL state. It never re-implements analysis.

## The adapter contract

Each format gets an explicit adapter. No shared "smart" parser that tries to
handle everything.

```ts
interface LockfileAdapter {
  id: string;
  detect(input: Uint8Array, filename?: string): DetectionResult;
  parse(input: Uint8Array, context?: ParseContext): Promise<NormalizedDependencyGraph>;
  capabilities(): AdapterCapabilities;
  traceSource(nativeKey: string): SourceLocation | null;
}
```

`capabilities()` is what makes the tool honest. Every adapter declares, per
category, whether it can recover the data `complete`, `partial`, `unknown` or
`not-applicable`. The UI shows this before the user draws any conclusions.

## Parsers that keep byte offsets

Source traceability is a design constraint that rules out `JSON.parse`. Each
format uses a parser that preserves positions:

| Format | Parser | Why |
|---|---|---|
| `package-lock.json`, `bun.lock` | `jsonc-parser` `parseTree()` | gives offset + length per node, and tolerates the trailing commas in `bun.lock` |
| `pnpm-lock.yaml`, Berry `yarn.lock` | `yaml` `parseDocument()` | exposes `range` on every node |
| Classic `yarn.lock` | hand-written line parser | the format is pure indentation, so lines come for free |

A precomputed `LineIndex` turns an offset into `{ line, column }` with a binary
search.

## Threading

Parsing and analysis run in a Web Worker. The main thread stays responsive on
monorepos with tens of thousands of nodes. Jobs are cancellable — dropping a new
file aborts the previous run instead of racing it.

## What the AI layer may and may not do

Not built yet, and deliberately so: it only becomes useful once the deterministic
graph is trustworthy. When it lands, the constraint is absolute — it reads the
canonical model and the analysis results, and it may not create packages,
versions, edges, peer contexts, integrities, ranges, workspaces or dependency
kinds. Every answer must cite the nodes, edges, paths and evidence it used, and
must state its limitations. An answer that cannot be linked back to the graph is
not allowed to be shown.
