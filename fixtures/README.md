# Fixtures

Small lockfiles used by the test suite. Every integrity hash is a real SHA-512
of the string `name@version`, so they are well-formed and deterministic without
pretending to describe real published tarballs.

## `demo-app` — the shared reference project

The same project is expressed in every format. That is what makes cross-manager
comparison testable: any difference between two parses is a real difference in
what the format records, never a difference in the project.

```
demo-app@1.0.0
├── dependencies
│   ├── legacy-dashboard@2.4.0
│   │   └── old-utils@1.8.2
│   │       └── lodash@3.10.1        ← duplicate, older major
│   ├── lodash@4.17.21               ← duplicate, current major
│   └── vite@6.0.0
│       ├── esbuild@0.24.0
│       └── rollup@4.30.0
│           └── fsevents@2.3.3       ← optional, darwin only
└── devDependencies
    └── typescript@5.9.3             ← also vite's optional peer
```

It is deliberately small but covers the cases that break naive parsers:

| Case | Where |
|---|---|
| Duplicate versions of one package | `lodash` 3.10.1 and 4.17.21 |
| A nested, non-hoisted install | `old-utils/node_modules/lodash` |
| An optional dependency | `rollup` → `fsevents` |
| Platform conditions | `fsevents` is darwin-only |
| A peer dependency | `vite` → `typescript` |
| A dev dependency | `typescript` |
| A multi-hop "why is this installed" chain | `legacy-dashboard` → `old-utils` → `lodash@3.10.1` |

## Layout

| Path | Format |
|---|---|
| `npm/v3-demo-app/` | `package-lock.json` v3 (npm 7+) |
| `npm/v1-nested/` | `package-lock.json` v1, nested tree |
| `pnpm/v9-demo-app/` | `pnpm-lock.yaml` v9 |
| `pnpm/v9-peer-contexts/` | one package built against two different peer sets |
| `pnpm/v6-demo-app/` | `pnpm-lock.yaml` v6, older shape |
| `yarn/classic-demo-app/` | `yarn.lock` v1 |
| `yarn/berry-demo-app/` | `yarn.lock` v8, with virtual resolutions |
| `bun/text-demo-app/` | `bun.lock` v1 |
| `bun/binary/` | `bun.lockb` header only — detection, never parsing |
| `edge-cases/` | cycles, git and URL sources, missing integrity, workspaces |

## Rules

- Fixtures are inputs, never expectations. Expected output lives in the tests.
- No private registry URLs, no internal package names, no credentials.
- Keep them small enough to read. A parser bug should be diagnosable by eye.
