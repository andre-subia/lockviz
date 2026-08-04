/**
 * The wordmark and the two icons the header needs.
 *
 * Inline SVG rather than an icon font or a sprite: three glyphs is not worth a
 * dependency, and inline paths inherit `currentColor` so they follow the theme
 * without any extra plumbing.
 */

/**
 * A padlock whose body holds a dependency graph.
 *
 * The name is `lock` + `viz`, and the mark says both: the shackle and body read
 * as a padlock at 16px, and the three linked nodes inside are the graph the
 * lockfile contains. The graph sits *within* the lock rather than beside it,
 * because the whole premise is that the answer was already in the file.
 */
export function LogoMark() {
  return (
    <svg
      aria-hidden="true"
      className="brand__mark"
      fill="none"
      viewBox="0 0 24 24"
    >
      {/* Shackle */}
      <path
        d="M7.75 10.5V7.25a4.25 4.25 0 0 1 8.5 0v3.25"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.9"
      />

      {/* Body */}
      <rect
        height="11.5"
        rx="2.6"
        stroke="currentColor"
        strokeWidth="1.7"
        width="17"
        x="3.5"
        y="10.5"
      />

      {/* The graph inside: a root branching to two dependencies. */}
      <path
        d="M8.4 13.9 12 16.2M15.6 13.9 12 16.2"
        stroke="currentColor"
        strokeLinecap="round"
        strokeOpacity="0.75"
        strokeWidth="1.2"
      />
      <circle cx="8.4" cy="13.9" fill="currentColor" r="1.35" />
      <circle cx="15.6" cy="13.9" fill="currentColor" r="1.35" />
      <circle cx="12" cy="18.5" fill="currentColor" r="1.6" />
      <path
        d="M12 16.9v-.7"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.2"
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
