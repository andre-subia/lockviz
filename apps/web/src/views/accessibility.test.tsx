import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  collectFindings,
  DependencyGraph,
  findDuplicates,
  measureFragmentation,
  type NormalizedDependencyGraph,
  parseLockfile,
  validateGraph,
} from "@lockviz/core";
import { fireEvent, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it } from "vitest";
import { axe } from "vitest-axe";
import type { AnalysisBundle } from "../worker/protocol.js";
import { Explorer } from "./Explorer.js";
import { ReportCard } from "./ReportCard.js";

const FIXTURES = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "..",
  "fixtures",
);

let bundle: AnalysisBundle;
let graph: NormalizedDependencyGraph;
let sourceText: string;

beforeAll(async () => {
  const path = join(FIXTURES, "npm", "v3-demo-app", "package-lock.json");
  sourceText = readFileSync(path, "utf8");
  const bytes = new Uint8Array(readFileSync(path));

  const parsed = await parseLockfile(bytes, { filename: "package-lock.json" });
  graph = parsed.graph;
  const indexed = new DependencyGraph(graph);

  bundle = {
    graph,
    detection: parsed.detection,
    validation: validateGraph(graph),
    duplicates: findDuplicates(indexed),
    fragmentation: measureFragmentation(indexed),
    findings: collectFindings(indexed),
    elapsedMs: 1,
  };
});

describe("ReportCard accessibility", () => {
  it("has no axe violations", async () => {
    const { container } = render(
      <ReportCard bundle={bundle} onAskQuestion={() => {}} />,
    );
    expect(await axe(container)).toHaveNoViolations();
  });

  it("gives the capability table a caption and row headers", () => {
    // A table of coverage values with no row headers is unreadable in a screen
    // reader: every cell loses the category it belongs to.
    const { container } = render(
      <ReportCard bundle={bundle} onAskQuestion={() => {}} />,
    );
    expect(container.querySelector("table caption")).toBeTruthy();
    expect(
      container.querySelectorAll('tbody th[scope="row"]').length,
    ).toBeGreaterThan(5);
  });

  it("states coverage in words, never by colour alone", () => {
    const { container } = render(
      <ReportCard bundle={bundle} onAskQuestion={() => {}} />,
    );
    const coverages = [...container.querySelectorAll(".coverage")].map(
      (element) => element.textContent?.trim(),
    );
    expect(coverages.length).toBeGreaterThan(5);
    for (const label of coverages) {
      expect(label).toMatch(/Complete|Partial|Not recorded|Not applicable/);
    }
  });

  it("labels error and warning severity in text, not just with a glyph", () => {
    const { container } = render(
      <ReportCard bundle={bundle} onAskQuestion={() => {}} />,
    );
    for (const finding of container.querySelectorAll(
      '.report__finding[data-severity="warning"]',
    )) {
      expect(finding.querySelector(".sr-only")?.textContent).toMatch(
        /Warning|Error/,
      );
    }
  });

  it("reaches every question button by keyboard", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <ReportCard bundle={bundle} onAskQuestion={() => {}} />,
    );
    const enabled = [...container.querySelectorAll(".question")].filter(
      (button) => !(button as HTMLButtonElement).disabled,
    );
    expect(enabled.length).toBeGreaterThan(3);

    for (const button of enabled) {
      (button as HTMLButtonElement).focus();
      expect(document.activeElement).toBe(button);
    }
    await user.keyboard("{Tab}");
  });
});

/** Opens the tab a test is actually about. The explorer opens on the lanes
 * view, which is a canvas — the table is where the textual equivalent lives. */
function openTab(container: HTMLElement, label: string): void {
  const tab = [...container.querySelectorAll(".tab")].find((element) =>
    element.textContent?.includes(label),
  );
  // `fireEvent` rather than `.click()`: the state update has to run inside
  // React's act() or the re-render never happens and the assertion below is
  // testing the previous tab.
  if (tab) fireEvent.click(tab);
}

describe("Explorer accessibility", () => {
  it("has no axe violations", async () => {
    const { container } = render(
      <Explorer graph={graph} sourceText={sourceText} />,
    );
    expect(await axe(container)).toHaveNoViolations();
  });

  it("labels the search field", () => {
    const { getByLabelText } = render(
      <Explorer graph={graph} sourceText={sourceText} />,
    );
    expect(getByLabelText(/find a package/i)).toBeTruthy();
  });

  it("announces how many matches were found", () => {
    const { container } = render(
      <Explorer graph={graph} sourceText={sourceText} />,
    );
    expect(container.querySelector('[aria-live="polite"]')).toBeTruthy();
  });

  it("marks the detail table rows as selectable and focusable", () => {
    const { container } = render(
      <Explorer graph={graph} sourceText={sourceText} />,
    );
    openTab(container, "All packages");
    const rows = container.querySelectorAll(".detail-row");
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.getAttribute("tabindex")).toBe("0");
      expect(row.getAttribute("aria-selected")).toBeTruthy();
    }
  });

  it("gives every sortable column an aria-sort state", () => {
    const { container } = render(
      <Explorer graph={graph} sourceText={sourceText} />,
    );
    openTab(container, "All packages");
    const sorted = container.querySelectorAll("th[aria-sort]");
    expect(sorted.length).toBeGreaterThan(3);
    expect(container.querySelectorAll('th[aria-sort="ascending"]').length).toBe(
      1,
    );
  });

  it("selects a package with the keyboard alone", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <Explorer graph={graph} sourceText={sourceText} />,
    );
    openTab(container, "All packages");
    const row = container.querySelector(".detail-row") as HTMLElement;
    row.focus();
    await user.keyboard("{Enter}");
    expect(row.getAttribute("aria-selected")).toBe("true");
  });

  it("keeps the table and the selection in agreement", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <Explorer graph={graph} sourceText={sourceText} />,
    );
    openTab(container, "All packages");
    const row = container.querySelector(".detail-row") as HTMLElement;
    row.focus();
    await user.keyboard("{Enter}");

    // The row that is aria-selected must be the one styled as selected.
    expect(row.getAttribute("data-role")).toBe("selected");
    expect(
      container.querySelectorAll('.detail-row[aria-selected="true"]').length,
    ).toBe(1);
  });

  it("enables the question tabs once something is selected", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <Explorer graph={graph} sourceText={sourceText} />,
    );
    const tabs = [...container.querySelectorAll(".tab")] as HTMLButtonElement[];
    // Before a selection, the question views have nothing to answer about.
    expect(tabs.filter((tab) => tab.disabled).length).toBeGreaterThan(0);

    openTab(container, "All packages");
    const row = container.querySelector(".detail-row") as HTMLElement;
    row.focus();
    await user.keyboard("{Enter}");

    const after = [
      ...container.querySelectorAll(".tab"),
    ] as HTMLButtonElement[];
    expect(after.every((tab) => !tab.disabled)).toBe(true);
  });

  it("keeps exactly one tab in the tab order", () => {
    // A roving tabindex: Tab reaches the tablist once, then arrow keys move
    // within it. Every tab being tabbable would trap a keyboard user.
    const { container } = render(
      <Explorer graph={graph} sourceText={sourceText} />,
    );
    const tabbable = [...container.querySelectorAll('.tab[tabindex="0"]')];
    expect(tabbable).toHaveLength(1);
  });
});
