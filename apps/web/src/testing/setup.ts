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

/**
 * jsdom implements neither `matchMedia` nor the Web Animations API.
 *
 * Stubbed rather than mocked away: `matchMedia` answers "no motion preference",
 * which is the common case, and `animate` returns a no-op handle. The component
 * under test then takes exactly the path a browser would, minus the frames.
 */
if (!("matchMedia" in globalThis)) {
  Object.defineProperty(globalThis, "matchMedia", {
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
    writable: true,
  });
}
