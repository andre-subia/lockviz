import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Loads files from `fixtures/`. Test-only — this module is the one place in
 * core that touches `node:fs`, and nothing shipped to the browser imports it.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES_ROOT = join(HERE, "..", "..", "..", "..", "fixtures");

/** Every fixture, by a short stable name the tests refer to. */
export const FIXTURES = {
  npmV3: "npm/v3-demo-app/package-lock.json",
  npmV1: "npm/v1-nested/package-lock.json",
  pnpmV9: "pnpm/v9-demo-app/pnpm-lock.yaml",
  pnpmV9PeerContexts: "pnpm/v9-peer-contexts/pnpm-lock.yaml",
  pnpmV6: "pnpm/v6-demo-app/pnpm-lock.yaml",
  yarnClassic: "yarn/classic-demo-app/yarn.lock",
  yarnBerry: "yarn/berry-demo-app/yarn.lock",
  bunText: "bun/text-demo-app/bun.lock",
  bunBinary: "bun/binary/bun.lockb",
  cycle: "edge-cases/cycle/package-lock.json",
  nonRegistrySources: "edge-cases/non-registry-sources/package-lock.json",
  misleadingName: "edge-cases/misleading-names/package-lock.json",
  empty: "edge-cases/empty/pnpm-lock.yaml",
  truncated: "edge-cases/truncated/package-lock.json",
} as const satisfies Record<string, string>;

export type FixtureName = keyof typeof FIXTURES;

/** Raw bytes, which is what adapters actually receive. */
export function fixtureBytes(name: FixtureName): Uint8Array {
  return new Uint8Array(readFileSync(join(FIXTURES_ROOT, FIXTURES[name])));
}

export function fixtureText(name: FixtureName): string {
  return readFileSync(join(FIXTURES_ROOT, FIXTURES[name]), "utf8");
}

/** The file's basename, for adapters that take the name as a weak hint. */
export function fixtureFilename(name: FixtureName): string {
  const path = FIXTURES[name];
  return path.slice(path.lastIndexOf("/") + 1);
}

/** Every fixture name, for tests that must cover all of them. */
export function allFixtureNames(): FixtureName[] {
  return Object.keys(FIXTURES) as FixtureName[];
}
