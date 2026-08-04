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
