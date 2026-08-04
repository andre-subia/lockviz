/**
 * Matchers added by `setup.ts`.
 *
 * `vitest-axe` and `jest-dom` register these at runtime; TypeScript needs to be
 * told separately, or every accessibility assertion is a type error.
 */

import "vitest";
import type { AxeMatchers } from "vitest-axe/matchers";

declare module "vitest" {
  // biome-ignore lint/correctness/noUnusedVariables: the type parameter is required by the module's own signature
  interface Assertion<T = unknown> extends AxeMatchers {}
  interface AsymmetricMatchersContaining extends AxeMatchers {}
}
