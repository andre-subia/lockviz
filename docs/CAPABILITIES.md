# What each format can tell you

Every adapter declares, per category, whether it can recover the data
`complete`, `partial`, `unknown` or `not-applicable`. The app shows this before
a reader draws any conclusion, because **every answer is limited by what the
format records**, and those limits differ enormously between managers.

## The matrix

| | npm v2/v3 | npm v1 | pnpm v6/v9 | Yarn Classic | Yarn Berry | `bun.lock` |
|---|---|---|---|---|---|---|
| Roots | complete | complete | complete¹ | **partial**² | complete | complete |
| Workspaces | complete | n/a | complete¹ | **n/a** | complete | complete |
| Dependency kinds | complete | partial | complete | **unknown**³ | partial | complete |
| Requested ranges | complete | partial | **partial**⁴ | complete | complete | complete |
| Resolved versions | complete | complete | complete | complete | complete | complete |
| Peer contexts | **n/a**⁵ | n/a | **complete**⁶ | n/a | **partial**⁷ | n/a |
| Optional dependencies | complete | partial | complete | complete | complete | complete |
| Integrity | measured | measured | measured | measured | measured | measured |
| Physical topology | **complete**⁸ | partial | **n/a**⁹ | unknown | unknown | partial |
| Overrides | unknown | unknown | partial | unknown | unknown | unknown |
| Patches | n/a | n/a | partial | n/a | **complete**¹⁰ | partial |
| Direct dependencies | complete | partial | complete¹ | **partial**² | complete | complete |
| Production / development | complete | **unknown** | complete | **unknown**³ | partial | complete |

"measured" means the adapter counts how many packages actually carry a hash and
reports `complete`, `partial` or `unknown` accordingly, rather than assuming.

## The footnotes are the interesting part

**¹ pnpm importers.** Only when the file has an `importers` section. A
single-project v6 lockfile has none, so roots drop to `partial`.

**² Yarn Classic has no root entry.** The format genuinely does not record what
the project itself depends on. lockviz *infers* direct dependencies from what
nothing else depends on — correct in practice, and marked `inferred` rather than
presented as fact. A `package.json` resolves it.

**³ Yarn Classic has no dev/prod distinction at all.** Not a parser gap: the
information is not in the file. Every plain dependency edge is `unknown`, never
`dependency`. Defaulting to `dependency` would tell a reader their dev tooling
ships to production.

**⁴ pnpm records specifiers only on importers.** Snapshots record what a
dependency *resolved to*, not the range that was asked for, so ranges are
complete for direct dependencies and absent for transitive ones.

**⁵ npm has no peer contexts.** It installs one copy per path, never one per
peer set. `not-applicable`, not `unknown` — the concept does not exist here.

**⁶ pnpm is the high-water mark.** The peer set is encoded directly in the key:
`vite@6.0.0(typescript@5.9.3)`. Suffixes nest, and lockviz keeps the nesting, so
`react-dom@18.3.1(react@18.3.1)` stays distinct from
`react-dom@18.3.1(react@19.0.0)`.

**⁷ Yarn Berry knows, but will not say.** A `virtual:<hash>` locator proves a
distinct peer resolution exists, but Berry records only the hash — the peer set
itself is unavailable. Instances stay correctly separated; the *contents* of each
context cannot be shown. Hence `partial`.

**⁸ npm's real advantage.** The `packages` map is keyed by install path, so it
*is* the physical tree. npm is the only format that can answer "what actually
lands in which `node_modules`".

**⁹ pnpm has no hoisted tree to report.** Content-addressed store plus symlinks.
`not-applicable`.

**¹⁰ Berry's `patch:` protocol is visible in the locator**, so patched packages
are identifiable without extra files.

## `bun.lockb`

Detected with high confidence from its magic header, and deliberately **not
parsed**. The binary layout is a Bun implementation detail that has changed
between releases without notice; a parser guessing at it would produce a
confidently wrong graph, which is the worst possible outcome for a tool whose
premise is trustworthiness.

The app shows the command that produces a readable file:

```bash
bun install --save-text-lockfile
```

## What supplying a `package.json` would change

Not yet implemented (see [ROADMAP.md](ROADMAP.md)), but the model is built for
it. A root manifest would raise:

- Yarn Classic: `roots` and `directDependencies` from `partial` to `complete`,
  and `dependencyKinds` / `productionClassification` from `unknown` to
  `complete`.
- npm v1: `productionClassification` from `unknown` to `partial`.
- Every format: `overrides` from `unknown`, since overrides live in the manifest
  and a lockfile records only their result.
