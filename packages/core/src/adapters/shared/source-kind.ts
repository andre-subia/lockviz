import type { PackageSource } from "../../model/package-instance.js";

/**
 * Classifies where a package's bytes come from, by inspecting its resolution.
 *
 * This matters beyond bookkeeping: a `git` or `url` dependency reaching
 * production is a supply-chain fact worth surfacing, and `file` means the
 * artifact is not reproducible from a registry at all.
 *
 * An absent resolution returns `unknown` rather than defaulting to `registry`.
 * Guessing "registry" would be the single most misleading default in the whole
 * model — it makes an unverifiable dependency look ordinary.
 */
export function classifySource(resolved: string | undefined): PackageSource {
  if (resolved === undefined || resolved === "") return "unknown";

  if (
    /^git(\+|:)|^[^:]+:\/\/.*\.git(#|$)|^github:|^gitlab:|^bitbucket:/i.test(
      resolved,
    )
  ) {
    return "git";
  }
  if (/^file:|^link:|^portal:/i.test(resolved)) return "file";
  if (/^workspace:/i.test(resolved)) return "workspace";
  if (/^patch:/i.test(resolved)) return "patch";

  if (/^https?:\/\//i.test(resolved)) {
    // A registry is just an HTTP host serving tarballs, so the URL shape is the
    // only signal: registries publish at `/<name>/-/<name>-<version>.tgz`.
    // Yarn appends `#<sha1>` and some registries append a query string, so the
    // extension is not always the last thing in the URL.
    return /\/-\/[^/]+\.tgz([?#]|$)/i.test(resolved) ? "registry" : "url";
  }

  // A bare path, which npm writes for workspace links.
  if (!resolved.includes(":")) return "workspace";

  return "unknown";
}
