import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, expect } from "vitest";
import * as axeMatchers from "vitest-axe/matchers";

// `toHaveNoViolations`, so an accessibility failure reads as a normal
// assertion rather than as a wall of axe JSON.
expect.extend(axeMatchers);

// Without this, a component from one test is still mounted during the next and
// `getByText` starts matching the wrong element.
afterEach(cleanup);

/**
 * jsdom has no `ResizeObserver` and no canvas 2D context.
 *
 * Stubbed rather than mocked away: the lanes view guards on a null context and
 * degrades to drawing nothing, which is exactly what should happen in an
 * environment without canvas. The accessible table remains the textual
 * equivalent, and that is what the tests assert on.
 */
class StubResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

if (!("ResizeObserver" in globalThis)) {
  Object.defineProperty(globalThis, "ResizeObserver", {
    value: StubResizeObserver,
    writable: true,
  });
}
