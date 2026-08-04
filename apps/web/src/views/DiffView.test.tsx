import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  diffGraphs,
  type NormalizedDependencyGraph,
  parseLockfile,
} from "@lockviz/core";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import type { AnalysisClient } from "../worker/client.js";
import { DiffView } from "./DiffView.js";

const FIXTURES = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "..",
  "fixtures",
);

async function load(...segments: string[]): Promise<NormalizedDependencyGraph> {
  const path = join(FIXTURES, ...segments);
  const { graph } = await parseLockfile(new Uint8Array(readFileSync(path)), {
    filename: segments[segments.length - 1] ?? "lockfile",
  });
  return graph;
}

/**
 * A client that answers from fixtures instead of spinning up a worker.
 *
 * jsdom has no real Worker, and the point of this test is the view rather than
 * the transport — which the worker's own protocol types already constrain.
 */
function stubClient(other: NormalizedDependencyGraph): AnalysisClient {
  return {
    parse: vi.fn(async () => ({
      graph: other,
      detection: {
        format: "npm",
        confidence: 1,
        reasons: [],
        candidates: [],
        ambiguous: false,
      },
      validation: { valid: true, issues: [], stats: {} },
      duplicates: {},
      fragmentation: {},
      findings: {},
      elapsedMs: 1,
    })),
    diff: vi.fn(async (before, after) => diffGraphs(before, after)),
    cancel: vi.fn(),
    dispose: vi.fn(),
  } as unknown as AnalysisClient;
}

let npm: NormalizedDependencyGraph;
let cycle: NormalizedDependencyGraph;

beforeAll(async () => {
  npm = await load("npm", "v3-demo-app", "package-lock.json");
  cycle = await load("edge-cases", "cycle", "package-lock.json");
});

/** Drops a file on the zone the way the browser would. */
async function dropFile(container: HTMLElement, contents: string) {
  const zone = container.querySelector(".dropzone") as HTMLElement;
  const file = new File([contents], "package-lock.json", {
    type: "application/json",
  });
  const dataTransfer = { files: { item: () => file, length: 1 } };
  const event = new Event("drop", { bubbles: true });
  Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
  zone.dispatchEvent(event);
}

describe("DiffView", () => {
  it("asks for the second file before showing anything", () => {
    const { container } = render(
      <DiffView baseline={npm} client={stubClient(cycle)} />,
    );
    expect(container.querySelector(".dropzone")).toBeTruthy();
    expect(screen.getByText(/drop the other lockfile/i)).toBeTruthy();
  });

  it("explains that reformatting produces no noise", () => {
    // The single most important thing to tell someone who has only ever seen
    // `git diff` on a lockfile.
    render(<DiffView baseline={npm} client={stubClient(cycle)} />);
    expect(
      screen.getByText(/reformatting and a change of package manager/i),
    ).toBeTruthy();
  });

  it("has no axe violations before a comparison", async () => {
    const { container } = render(
      <DiffView baseline={npm} client={stubClient(cycle)} />,
    );
    expect(await axe(container)).toHaveNoViolations();
  });

  it("shows the ranked changes once a file arrives", async () => {
    const { container } = render(
      <DiffView baseline={npm} client={stubClient(cycle)} />,
    );
    await dropFile(container, "{}");

    await waitFor(() =>
      expect(container.querySelectorAll(".change").length).toBeGreaterThan(0),
    );
    expect(screen.getByText(/changes, widest reach first/i)).toBeTruthy();
  });

  it("orders changes by reach, widest first", async () => {
    const { container } = render(
      <DiffView baseline={npm} client={stubClient(cycle)} />,
    );
    await dropFile(container, "{}");

    await waitFor(() =>
      expect(container.querySelectorAll(".change").length).toBeGreaterThan(1),
    );
    const reaches = [...container.querySelectorAll(".change__reach")].map(
      (element) => Number(/reaches (\d+)/.exec(element.textContent ?? "")?.[1]),
    );
    expect(reaches).toEqual([...reaches].sort((a, b) => b - a));
  });

  it("marks every change with a symbol as well as a colour", async () => {
    const { container } = render(
      <DiffView baseline={npm} client={stubClient(cycle)} />,
    );
    await dropFile(container, "{}");

    await waitFor(() =>
      expect(container.querySelectorAll(".change").length).toBeGreaterThan(0),
    );
    for (const change of container.querySelectorAll(".change")) {
      const symbol = change.querySelector(".change__mark")?.textContent;
      expect(["+", "−", "→"]).toContain(symbol);
      // And the same fact in words, for a screen reader.
      expect(change.querySelector(".sr-only")?.textContent).toMatch(
        /Added|Removed|Changed/,
      );
    }
  });

  it("says plainly when nothing semantic changed", async () => {
    const { container } = render(
      <DiffView baseline={npm} client={stubClient(npm)} />,
    );
    await dropFile(container, "{}");

    await waitFor(() =>
      expect(screen.getByText(/no semantic changes/i)).toBeTruthy(),
    );
  });

  it("always shows what the diff could not see", async () => {
    const { container } = render(
      <DiffView baseline={npm} client={stubClient(cycle)} />,
    );
    await dropFile(container, "{}");

    await waitFor(() =>
      expect(screen.getByText(/what this cannot tell you/i)).toBeTruthy(),
    );
    expect(screen.getByText(/renamed/i)).toBeTruthy();
  });

  it("has no axe violations after a comparison", async () => {
    const { container } = render(
      <DiffView baseline={npm} client={stubClient(cycle)} />,
    );
    await dropFile(container, "{}");

    await waitFor(() =>
      expect(container.querySelectorAll(".change").length).toBeGreaterThan(0),
    );
    expect(await axe(container)).toHaveNoViolations();
  });

  it("surfaces a parse failure instead of showing an empty diff", async () => {
    const failing = {
      parse: vi.fn(async () => {
        throw new Error("package-lock.json could not be parsed as JSON.");
      }),
      diff: vi.fn(),
      cancel: vi.fn(),
      dispose: vi.fn(),
    } as unknown as AnalysisClient;

    const { container } = render(<DiffView baseline={npm} client={failing} />);
    await dropFile(container, "not json");

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(
        /could not be parsed/i,
      ),
    );
  });
});
