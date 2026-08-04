import type { DependencyGraph } from "@lockviz/core";
import { type ZoomTransform, zoomIdentity } from "d3-zoom";
import { type Dispatch, type SetStateAction, useEffect, useState } from "react";

/** How far a node has been dragged from where the layout put it. */
export interface Displacement {
  dx: number;
  dy: number;
}

export interface RadialView {
  expanded: ReadonlySet<string>;
  setExpanded: Dispatch<SetStateAction<ReadonlySet<string>>>;
  displaced: ReadonlyMap<string, Displacement>;
  setDisplaced: Dispatch<SetStateAction<ReadonlyMap<string, Displacement>>>;
  transform: ZoomTransform;
  setTransform: Dispatch<SetStateAction<ZoomTransform>>;
  /** The graph the view has already been fitted for, or null. */
  fittedFor: DependencyGraph | null;
  setFittedFor: Dispatch<SetStateAction<DependencyGraph | null>>;
}

/**
 * Everything the radial view remembers, held above the component that draws it.
 *
 * Which branches are open, where nodes have been dragged, and where the viewport
 * sits are the reader's work, not the renderer's. Only one question is on screen
 * at a time, so the graph unmounts whenever another tab is chosen — and state
 * living inside it would be thrown away on every trip to a table and back, which
 * means re-opening the same six branches to get back to where you were. Holding
 * it here makes leaving and returning free.
 *
 * A new lockfile *is* a reset: the ids are different, so nothing carried over
 * would refer to anything.
 */
export function useRadialView(graph: DependencyGraph): RadialView {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(graph.roots),
  );
  const [displaced, setDisplaced] = useState<ReadonlyMap<string, Displacement>>(
    () => new Map(),
  );
  const [transform, setTransform] = useState<ZoomTransform>(() => zoomIdentity);
  const [fittedFor, setFittedFor] = useState<DependencyGraph | null>(null);

  useEffect(() => {
    setExpanded(new Set(graph.roots));
    setDisplaced(new Map());
    setFittedFor(null);
  }, [graph]);

  return {
    expanded,
    setExpanded,
    displaced,
    setDisplaced,
    transform,
    setTransform,
    fittedFor,
    setFittedFor,
  };
}
