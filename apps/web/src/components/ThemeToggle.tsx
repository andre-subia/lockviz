import { useCallback, useEffect, useState } from "react";

type Theme = "system" | "light" | "dark";

const STORAGE_KEY = "lockviz:theme";

/**
 * Light / dark / follow-the-system.
 *
 * Three states rather than two: a binary toggle forces a choice the reader may
 * not want to make, and silently ignores the system preference they already
 * set. `system` is the default and stays the default until they say otherwise.
 *
 * The choice is written to `data-theme` on the root element, which is what the
 * token overrides in `tokens.css` key off — and, because the canvas palette is
 * read back out of computed styles, switching repaints the graph too.
 */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(() => readStored());

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);

    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // Private browsing blocks storage. The toggle still works for this
      // session, which is better than crashing over a preference.
    }
  }, [theme]);

  const cycle = useCallback(() => {
    setTheme((current) =>
      current === "system" ? "light" : current === "light" ? "dark" : "system",
    );
  }, []);

  const label =
    theme === "system"
      ? "Theme: follows your system"
      : theme === "light"
        ? "Theme: light"
        : "Theme: dark";

  return (
    <button
      aria-label={`${label}. Activate to change.`}
      className="icon-button"
      onClick={cycle}
      title={label}
      type="button"
    >
      <span aria-hidden="true">
        {theme === "system" ? "◐" : theme === "light" ? "☀" : "☾"}
      </span>
    </button>
  );
}

function readStored(): Theme {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === "light" || stored === "dark" || stored === "system") {
      return stored;
    }
  } catch {
    // Unavailable storage is not an error worth surfacing.
  }
  return "system";
}
