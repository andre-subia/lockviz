/**
 * The wordmark and the two icons the header needs.
 *
 * Inline SVG rather than an icon font or a sprite: three glyphs is not worth a
 * dependency, and inline paths inherit `currentColor` so they follow the theme
 * without any extra plumbing.
 */

/** A padlock shackle over a node-link graph — the lockfile and the graph. */
export function LogoMark() {
  return (
    <svg
      aria-hidden="true"
      className="brand__mark"
      fill="none"
      viewBox="0 0 24 24"
    >
      <rect
        height="22"
        rx="6"
        stroke="currentColor"
        strokeOpacity="0.25"
        width="22"
        x="1"
        y="1"
      />
      <path
        d="M8.5 10V8a3.5 3.5 0 0 1 7 0v2"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.6"
      />
      <circle cx="7" cy="16" fill="currentColor" r="2" />
      <circle cx="17" cy="16" fill="currentColor" r="2" />
      <circle cx="12" cy="12.5" fill="currentColor" r="2" />
      <path
        d="M12 14.5 8.6 15.4M12 14.5l3.4.9"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.3"
      />
    </svg>
  );
}

export function GitHubIcon() {
  return (
    <svg
      aria-hidden="true"
      className="icon"
      fill="currentColor"
      viewBox="0 0 16 16"
    >
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  );
}
