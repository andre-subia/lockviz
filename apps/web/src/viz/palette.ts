import { useEffect, useState } from "react";

/**
 * Resolves the CSS custom properties to concrete colours.
 *
 * Canvas cannot read `var(--selected)`; it needs `#2563EB`. Rather than
 * duplicating the palette in JavaScript — which would drift from `tokens.css`
 * the first time either changed — the values are read back out of the computed
 * style. `tokens.css` stays the single source of truth, and the colour-blind
 * and large-text modes keep working because they simply change what is
 * computed.
 */
const TOKENS = [
  "--background",
  "--surface",
  "--surface-elevated",
  "--border",
  "--grid",
  "--text-primary",
  "--text-secondary",
  "--text-muted",
  "--selected",
  "--selected-ring",
  "--dependency",
  "--dependent",
  "--peer-dependency",
  "--optional-dependency",
  "--workspace",
  "--added",
  "--removed",
  "--changed",
  "--critical",
  "--high-risk",
  "--warning",
  "--safe",
  "--unknown",
  "--inferred",
  "--unrelated",
  "--group-blue",
  "--group-orange",
  "--group-green",
  "--group-pink",
  "--group-sky",
  "--group-red-orange",
  "--group-yellow",
  "--group-purple",
] as const;

export type Palette = Record<(typeof TOKENS)[number], string>;

function read(): Palette {
  const style = getComputedStyle(document.documentElement);
  const palette = {} as Palette;
  for (const token of TOKENS) {
    palette[token] = style.getPropertyValue(token).trim() || "#888888";
  }
  return palette;
}

/**
 * The current palette, re-read when the accessibility modes change.
 *
 * Switching to the colour-blind-safe palette has to repaint the canvas, or the
 * setting would appear to do nothing for the one view that most needs it.
 */
export function usePalette(): Palette {
  const [palette, setPalette] = useState<Palette>(() =>
    typeof document === "undefined" ? ({} as Palette) : read(),
  );

  useEffect(() => {
    const update = () => setPalette(read());
    update();

    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-palette", "data-theme", "data-scale"],
    });
    return () => observer.disconnect();
  }, []);

  return palette;
}

/** Applies an alpha channel to a hex colour, for focus-and-context dimming. */
export function withAlpha(hex: string, alpha: number): string {
  const value = hex.replace("#", "");
  if (value.length !== 6) return hex;
  const r = Number.parseInt(value.slice(0, 2), 16);
  const g = Number.parseInt(value.slice(2, 4), 16);
  const b = Number.parseInt(value.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
