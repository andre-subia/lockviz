import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  DependencyKind,
  EvidenceLevel,
  PackageInstance,
  PackageSource,
} from "@lockviz/core";
import { describe, expect, it } from "vitest";
import {
  BADGES,
  DIFF_MARKS,
  edgeStyle,
  type FocusRole,
  groupStyle,
  MAX_DISTINGUISHABLE_GROUPS,
  nodeRadius,
  nodeShape,
  nodeStyle,
} from "./encoding.js";

const TOKENS_CSS = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "styles", "tokens.css"),
  "utf8",
);

/**
 * Resolves a `--token` to a concrete colour.
 *
 * Surfaces are translucent, so an `rgba()` value has to be composited over the
 * backdrop before its contrast means anything. Checking the raw alpha colour
 * would pass tokens that are unreadable in practice.
 */
function token(name: string, backdrop = "#000000"): string {
  const declaration = new RegExp(
    `${name}:\\s*(#[0-9a-fA-F]{3,8}|rgba?\\([^)]+\\))`,
  ).exec(TOKENS_CSS);
  if (!declaration?.[1]) {
    throw new Error(`${name} is not declared in tokens.css`);
  }

  const value = declaration[1];
  return value.startsWith("#") ? value : composite(value, backdrop);
}

/** Flattens an `rgba()` colour onto an opaque backdrop. */
function composite(rgba: string, backdrop: string): string {
  const parts = rgba
    .slice(rgba.indexOf("(") + 1, rgba.lastIndexOf(")"))
    .split(",")
    .map((part) => Number.parseFloat(part.trim()));

  const [r = 0, g = 0, b = 0, alpha = 1] = parts;
  const base = backdrop.replace("#", "");
  const channels = [0, 2, 4].map((offset) =>
    Number.parseInt(base.slice(offset, offset + 2), 16),
  );

  const blend = (top: number, bottom: number) =>
    Math.round(top * alpha + bottom * (1 - alpha));

  return `#${[
    blend(r, channels[0] ?? 0),
    blend(g, channels[1] ?? 0),
    blend(b, channels[2] ?? 0),
  ]
    .map((channel) => channel.toString(16).padStart(2, "0"))
    .join("")}`;
}

/** Relative luminance, per WCAG 2.2. */
function luminance(hex: string): number {
  const value = hex.replace("#", "");
  const channels = [0, 2, 4].map((offset) => {
    const part = Number.parseInt(value.slice(offset, offset + 2), 16) / 255;
    return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  // biome-ignore lint/style/noNonNullAssertion: three channels always parsed
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  // biome-ignore lint/style/noNonNullAssertion: two values always present
  return (light! + 0.05) / (dark! + 0.05);
}

const instance = (
  overrides: Partial<PackageInstance> = {},
): PackageInstance => ({
  id: "x",
  name: "x",
  version: "1.0.0",
  source: "registry",
  isRoot: false,
  nativeKey: "x",
  manager: "npm",
  nativeMetadata: {},
  evidence: {
    name: "explicit",
    version: "explicit",
    source: "explicit",
    integrity: "explicit",
    peerContext: "explicit",
    workspace: "explicit",
    installPath: "explicit",
  },
  ...overrides,
});

describe("nodeShape", () => {
  it.each<[PackageSource, string]>([
    ["registry", "circle"],
    ["git", "square"],
    ["file", "folder"],
    ["workspace", "rounded-rect"],
    ["unknown", "question"],
  ])("draws a %s package as a %s", (source, shape) => {
    expect(nodeShape(instance({ source }))).toBe(shape);
  });

  it("draws a package with no known version as a question mark", () => {
    // Uncertainty outranks kind: "we are not sure this is real" matters more
    // than what kind of thing it is.
    expect(nodeShape(instance({ source: "git", version: null }))).toBe(
      "question",
    );
  });

  it("draws a root as a workspace rectangle", () => {
    expect(nodeShape(instance({ isRoot: true }))).toBe("rounded-rect");
  });
});

describe("nodeStyle", () => {
  const roles: FocusRole[] = [
    "selected",
    "dependency",
    "dependent",
    "context",
    "neutral",
  ];

  it("gives every focus role its own colour", () => {
    const colors = roles.map((role) => nodeStyle(instance(), role).colorVar);
    expect(new Set(colors).size).toBe(roles.length);
  });

  it("separates what the selection depends on from what depends on it", () => {
    // The encoding a reader learns first. If these ever collide, direction
    // becomes unreadable and the view stops answering its main question.
    expect(nodeStyle(instance(), "dependency").colorVar).toBe("--dependency");
    expect(nodeStyle(instance(), "dependent").colorVar).toBe("--dependent");
  });

  it("gives the selection full opacity and a heavier stroke", () => {
    const selected = nodeStyle(instance(), "selected");
    expect(selected.opacity).toBe(1);
    expect(selected.strokeWidth).toBe(2);
  });

  it("dims context without hiding it", () => {
    const context = nodeStyle(instance(), "context");
    expect(context.opacity).toBeGreaterThan(0);
    expect(context.opacity).toBeLessThan(0.5);
  });

  it("always carries a label, so the state is never colour-only", () => {
    for (const role of roles) {
      expect(nodeStyle(instance(), role).label.length).toBeGreaterThan(0);
    }
  });
});

describe("edgeStyle", () => {
  const kinds: DependencyKind[] = [
    "dependency",
    "devDependency",
    "peerDependency",
    "optionalDependency",
    "workspace",
    "unknown",
  ];

  it("distinguishes every dependency kind without relying on colour", () => {
    // The core accessibility guarantee: strip the colour and the kinds are
    // still distinguishable by width, dash pattern or doubling.
    const signatures = kinds.map((kind) => {
      const style = edgeStyle(kind, "explicit", "neutral");
      return `${style.width}|${style.dash ?? "solid"}|${style.doubled ?? false}`;
    });
    expect(new Set(signatures).size).toBe(kinds.length);
  });

  it("draws peer dependencies dashed and optional ones dotted", () => {
    expect(edgeStyle("peerDependency", "explicit", "neutral").dash).toContain(
      "peer",
    );
    expect(
      edgeStyle("optionalDependency", "explicit", "neutral").dash,
    ).toContain("optional");
  });

  it("draws workspace links doubled", () => {
    expect(edgeStyle("workspace", "explicit", "neutral").doubled).toBe(true);
  });

  it("marks an inferred edge differently regardless of its kind", () => {
    // The evidence promise made visible: inferred never looks like stated.
    for (const kind of kinds) {
      const inferred = edgeStyle(kind, "inferred", "neutral");
      expect(inferred.colorVar).toBe("--inferred");
      expect(inferred.dash).toBeDefined();
      expect(inferred.label).toContain("inferred");
    }
  });

  it("keeps an inferred edge from looking as solid as a stated one", () => {
    const stated = edgeStyle("dependency", "explicit", "dependency");
    const inferred = edgeStyle("dependency", "inferred", "dependency");
    expect(inferred.opacity).toBeLessThan(stated.opacity);
  });

  it("always points arrows dependent to dependency", () => {
    for (const kind of kinds) {
      expect(edgeStyle(kind, "explicit", "neutral").marker).toBe("arrow");
    }
  });

  it("labels every kind in words", () => {
    for (const kind of kinds) {
      const evidences: EvidenceLevel[] = ["explicit", "derived", "unknown"];
      for (const evidence of evidences) {
        expect(
          edgeStyle(kind, evidence, "neutral").label.length,
        ).toBeGreaterThan(0);
      }
    }
  });
});

describe("badges", () => {
  it("gives each risk its own icon, not just its own colour", () => {
    // A red node could be a CVE, a duplicate, a peer conflict or a missing
    // hash. One colour for four problems teaches readers to ignore the colour.
    const icons = Object.values(BADGES).map((badge) => badge.icon);
    expect(new Set(icons).size).toBeGreaterThanOrEqual(6);
  });

  it("describes every badge in words", () => {
    for (const badge of Object.values(BADGES)) {
      expect(badge.label.length).toBeGreaterThan(8);
    }
  });
});

describe("diff marks", () => {
  it("gives every state a symbol as well as a colour", () => {
    const symbols = Object.values(DIFF_MARKS).map((mark) => mark.symbol);
    expect(new Set(symbols).size).toBe(symbols.length);
  });
});

describe("groupStyle", () => {
  it("uses at most eight colours", () => {
    const colors = new Set(
      Array.from({ length: 40 }, (_, i) => groupStyle(i).colorVar),
    );
    expect(colors.size).toBe(8);
  });

  it("keeps the first eight groups distinct by colour alone", () => {
    const first = Array.from({ length: 8 }, (_, i) => groupStyle(i));
    expect(new Set(first.map((style) => style.colorVar)).size).toBe(8);
  });

  it("reuses a colour with a new shape rather than inventing a ninth hue", () => {
    // Past eight, people stop naming colours reliably. Blue circle vs blue
    // square beats a colour nobody can distinguish from the one before it.
    expect(groupStyle(8).colorVar).toBe(groupStyle(0).colorVar);
    expect(groupStyle(8).shape).not.toBe(groupStyle(0).shape);
  });

  it("keeps every combination unique up to the stated maximum", () => {
    const seen = new Set(
      Array.from(
        { length: MAX_DISTINGUISHABLE_GROUPS },
        (_, i) => `${groupStyle(i).colorVar}|${groupStyle(i).shape}`,
      ),
    );
    expect(seen.size).toBe(MAX_DISTINGUISHABLE_GROUPS);
  });
});

describe("nodeRadius", () => {
  it("is monotonic in its single metric", () => {
    const radii = [0, 5, 10, 20].map((v) => nodeRadius(v, [0, 20]));
    for (let i = 1; i < radii.length; i++) {
      // biome-ignore lint/style/noNonNullAssertion: index stays in range
      expect(radii[i]!).toBeGreaterThan(radii[i - 1]!);
    }
  });

  it("scales by area, because readers compare ink and not radius", () => {
    const min = nodeRadius(0, [0, 100]);
    const mid = nodeRadius(50, [0, 100]);
    const max = nodeRadius(100, [0, 100]);
    const midArea = mid * mid - min * min;
    const maxArea = max * max - min * min;
    expect(midArea / maxArea).toBeCloseTo(0.5, 5);
  });

  it("does not collapse when every value is identical", () => {
    expect(nodeRadius(7, [7, 7])).toBeGreaterThan(0);
  });
});

describe("palette contrast", () => {
  const background = token("--background");
  // Panels are glass: their contrast has to be measured after compositing.
  const surface = token("--surface", background);

  it.each(["--text-primary", "--text-secondary", "--text-muted"])(
    "%s meets WCAG AA against the background",
    (name) => {
      expect(contrast(token(name), background)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it.each(["--text-primary", "--text-secondary", "--text-muted"])(
    "%s meets WCAG AA against panels",
    (name) => {
      expect(contrast(token(name), surface)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it.each([
    "--selected",
    "--dependency",
    "--dependent",
    "--peer-dependency",
    "--workspace",
    "--added",
    "--removed",
    "--changed",
    "--inferred",
  ])("%s meets the 3:1 minimum for a graphical object", (name) => {
    // WCAG 2.2 non-text contrast: a mark a reader must identify needs 3:1.
    expect(contrast(token(name), background)).toBeGreaterThanOrEqual(3);
  });

  it("keeps the eight group colours distinguishable from the background", () => {
    for (const name of [
      "--group-blue",
      "--group-orange",
      "--group-green",
      "--group-pink",
      "--group-sky",
      "--group-red-orange",
      "--group-yellow",
      "--group-purple",
    ]) {
      expect(contrast(token(name), background), name).toBeGreaterThanOrEqual(3);
    }
  });

  it("keeps dimmed context readable rather than invisible", () => {
    // 0.25 opacity over the background still has to be perceivable, or the
    // reader loses their bearings instead of gaining focus.
    expect(contrast(token("--unrelated"), background)).toBeGreaterThan(1.5);
  });
});
