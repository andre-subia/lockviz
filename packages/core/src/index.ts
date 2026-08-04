/**
 * @lockviz/core — the deterministic half of lockviz.
 *
 * Everything exported here runs without a DOM, so the same code powers the web
 * app, a future CLI and a future GitHub Action.
 */

export * from "./adapters/index.js";
export * from "./analysis/index.js";
export * from "./detect/index.js";
export * from "./diff/index.js";
export * from "./export/index.js";
export * from "./graph/index.js";
export * from "./model/index.js";
export * from "./source/index.js";

export const CORE_VERSION = "0.0.0";
