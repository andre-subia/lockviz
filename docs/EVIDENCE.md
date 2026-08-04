# Evidence

The rule the whole tool rests on:

> **Absent data never becomes `false`.**

If a lockfile cannot say whether a package is a dev dependency, the answer is
`unknown` — not `dependency`. A tool that guesses is worse than no tool, because
the reader has no way to tell a guess from a fact.

## The four levels

| Level | Means | Example |
|---|---|---|
| `explicit` | Stated literally in the file. Read, not computed. | pnpm writes `vite@6.0.0(typescript@5.9.3)` — the peer context is right there |
| `derived` | Computed by a documented, deterministic rule from explicit data. | npm lists no edges; they follow from replaying `node_modules` resolution |
| `inferred` | Produced by a heuristic that can be wrong. | Yarn Classic's direct dependencies, guessed from what nothing else depends on |
| `unknown` | Not recoverable from the inputs provided. | Yarn Classic's dev/prod split, without a `package.json` |

`unknown` and `not-applicable` are different answers, and the difference matters:

- **`unknown`** — the data could exist but this file does not carry it. Supplying
  a `package.json` may make it recoverable.
- **`not-applicable`** — the concept does not exist for this manager. pnpm has no
  hoisted topology to report; asking for one is a category error.

Collapsing those two into "no" is how a tool ends up implying a project has no
peer conflicts when it simply cannot see them.

## Evidence is per field, not per package

`PackageInstance.evidence` carries a level for `name`, `version`, `source`,
`integrity`, `peerContext`, `workspace` and `installPath` separately. A package
can have an explicit version and an unknown integrity at the same time, and
flattening that to a single score would lose the distinction that matters.

The UI shows the **weakest** of a node's fields, because a node is only as
trustworthy as its least certain part.

## Paths are only as strong as their weakest link

`weakestEvidence(...)` computes a path's level from its edges. A four-hop route
through three explicit edges and one derived edge is `derived`. This is why
`whyInstalled` on an npm lockfile reports `derived` and never `explicit` — npm
does not record which package satisfies which dependency, so every npm edge is a
reconstruction.

## Derivation rules

Anything marked `derived` names the rule that produced it, so a reader can look
up exactly what was assumed.

| Rule | What it does |
|---|---|
| `rule:npm-nm-resolution` | Replays Node's `node_modules` lookup to find which install path satisfies a dependency |
| `rule:npm-v1-tree-nesting` | Treats v1's nested `dependencies` as the parent-child relation |
| `rule:pnpm-peer-suffix` | Decodes `(react@18.3.1)` suffixes into peer contexts |
| `rule:yarn-descriptor-match` | Resolves a `name@range` descriptor to the entry that declares it |
| `rule:yarn-virtual-peer-context` | Treats a `virtual:<hash>` locator as a peer context |
| `rule:bun-nested-resolution` | Walks up Bun's `parent/child` keys |
| `rule:graph-reachability` | Traversal over the built graph |

## Every analysis result carries its evidence

`AnalysisEvidence` accompanies each claim:

```ts
{
  claimId: "why-installed:lodash@3.10.1#…",
  level: "derived",
  nodes: [...],           // what the answer used
  edges: [...],
  sourceLocations: [...], // where those came from in the file
  algorithm: "bounded reverse depth-first search from the target to the roots",
  rules: ["rule:graph-reachability"],
  limitations: [          // required, never empty by default
    "A lockfile records what was installed, not what runs. …",
  ],
}
```

`limitations` is mandatory on purpose. There is always something a lockfile
cannot tell you, and hiding that is how tools mislead. The UI shows limitations
inline rather than behind a disclosure — a limitation that needs a click to find
is a limitation nobody reads.

## Things the tool deliberately refuses to say

- It never calls a structural finding a **vulnerability**. A git dependency, a
  missing integrity hash and a duplicate version are three unrelated facts with
  three different remedies. CVE data is a separate, optional enrichment layer.
- It never calls reachability **risk**. Two hundred dependents that all use one
  stable function is safer than one dependent reaching into internals, and a
  lockfile cannot tell them apart.
- It never presents a **truncated** result as complete. A bounded path search
  says it stopped early and why.
- It never treats several peer-context builds of one version as **duplicates**.
  pnpm and Yarn create those on purpose; reporting them as waste would push
  someone to "fix" correct behaviour.
