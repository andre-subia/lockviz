import {
  DependencyGraph,
  type ImpactResult,
  impactOf,
  type NormalizedDependencyGraph,
  type PackageInstance,
  type WhyInstalledResult,
  whyInstalled,
} from "@lockviz/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FocusRole } from "../viz/encoding.js";

/**
 * Everything derived from "which package is selected".
 *
 * Computed once here and shared by every view, which is what keeps the table,
 * the paths and the graph in agreement. A view that computed its own roles
 * would eventually disagree with its neighbour, and the disagreement would be
 * invisible until someone noticed the colours were wrong.
 */
export interface Selection {
  graph: DependencyGraph;
  selectedId: string | null;
  select: (id: string | null) => void;
  /** Roles for every node, relative to the selection. */
  roleOf: (id: string) => FocusRole;
  why: WhyInstalledResult | null;
  impact: ImpactResult | null;
  /** Navigation history, so "go back to where I was" works. */
  canGoBack: boolean;
  goBack: () => void;
}

export function useSelection(source: NormalizedDependencyGraph): Selection {
  const graph = useMemo(() => new DependencyGraph(source), [source]);
  const [history, setHistory] = useState<string[]>([]);

  // A new file must not keep the previous file's selection: the ids would not
  // resolve and every view would render an empty state with no explanation.
  useEffect(() => {
    setHistory([]);
  }, []);

  const selectedId = history[history.length - 1] ?? null;

  const select = useCallback((id: string | null) => {
    setHistory((current) => {
      if (id === null) return [];
      if (current[current.length - 1] === id) return current;
      // Bounded so a long exploration session cannot grow without limit.
      return [...current, id].slice(-50);
    });
  }, []);

  const goBack = useCallback(() => {
    setHistory((current) => current.slice(0, -1));
  }, []);

  const why = useMemo(
    () => (selectedId === null ? null : whyInstalled(graph, selectedId)),
    [graph, selectedId],
  );

  const impact = useMemo(
    () => (selectedId === null ? null : impactOf(graph, selectedId)),
    [graph, selectedId],
  );

  const roles = useMemo(() => {
    const map = new Map<string, FocusRole>();
    if (selectedId === null || why === null || impact === null) return map;

    map.set(selectedId, "selected");

    // Anything the selection pulls in, at any depth.
    for (const { id } of graph.walk([selectedId], "dependencies")) {
      if (id !== selectedId) map.set(id, "dependency");
    }
    // Anything that reaches the selection. Set second so a node that is both —
    // which happens inside a cycle — reads as a dependent, the more surprising
    // and more important of the two.
    for (const id of impact.transitiveDependents) {
      map.set(id, "dependent");
    }

    return map;
  }, [graph, selectedId, why, impact]);

  const roleOf = useCallback(
    (id: string): FocusRole => {
      if (selectedId === null) return "neutral";
      return roles.get(id) ?? "context";
    },
    [roles, selectedId],
  );

  return {
    graph,
    selectedId,
    select,
    roleOf,
    why,
    impact,
    canGoBack: history.length > 1,
    goBack,
  };
}

/**
 * Ranks packages against a query.
 *
 * A plain substring match puts `@types/lodash` above `lodash` for the query
 * "lodash", which is never what someone wants. Exact and prefix matches are
 * promoted so the obvious answer comes first.
 */
export function searchPackages(
  graph: DependencyGraph,
  query: string,
  limit = 100,
): PackageInstance[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return [];

  const scored: { node: PackageInstance; score: number }[] = [];

  for (const node of graph.nodes) {
    const name = node.name.toLowerCase();
    let score = 0;

    if (name === needle) score = 100;
    else if (name.startsWith(needle)) score = 80;
    else if (name.includes(`/${needle}`)) score = 70;
    else if (name.includes(needle)) score = 50;
    else if ((node.version ?? "").includes(needle)) score = 20;
    else continue;

    // Direct dependencies are what people usually mean.
    if (node.isRoot) score += 5;

    scored.push({ node, score });
  }

  return scored
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.node.name.localeCompare(b.node.name) ||
        (a.node.version ?? "").localeCompare(b.node.version ?? ""),
    )
    .slice(0, limit)
    .map((entry) => entry.node);
}
