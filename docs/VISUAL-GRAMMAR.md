# Visual grammar

The whole system rests on one rule:

> **Colour encodes meaning, never identity.**

A real lockfile has hundreds or thousands of packages. Giving each one a hue
produces colours too similar to tell apart, forces a legend nobody can hold in
their head, and turns the view into decoration. So colour is spent on the few
things that are genuinely categorical, and a package's identity is carried by
its **name, position, grouping, shape and label**.

The second rule follows from the first:

> **Nothing is signalled by colour alone.**

Every coloured state also carries a shape, an icon, a line style or a word. The
view has to survive colour blindness, greyscale, a projector and a bad monitor.

The grammar lives in code at `apps/web/src/viz/encoding.ts`. Views call it; they
never pick their own colours. That is what keeps a dozen views consistent.

---

## What colour is allowed to mean

| Meaning | Token | Paired with |
|---|---|---|
| The selected node | `--selected` `#2563EB` | 2px `#93C5FD` ring + focus halo |
| What the selection **depends on** | `--dependency` `#0D9488` | laid out right/below, arrow direction |
| What **depends on** the selection | `--dependent` `#7C3AED` | laid out left/above, arrow direction |
| Peer dependency | `--peer-dependency` `#D97706` | dashed line, hexagon node |
| Optional dependency | `--optional-dependency` `#64748B` | dotted line, diamond node |
| Workspace | `--workspace` `#0891B2` | doubled line, rounded rectangle |
| Added / removed / changed | `--added` `--removed` `--changed` | `+` `−` `→` symbols |
| Risk level | `--critical` `--high-risk` `--warning` `--safe` | icon + border weight |
| Unknown | `--unknown` `#6B7280` | `?` glyph |
| Inferred | `--inferred` `#8B5CF6` | `≈` glyph, semi-transparent line |
| Out of focus | `--unrelated` `#475569` at 0.25 | dimmed, still labelled |

Direction is the encoding readers learn first, because it turns "here is a
graph" into "here is what this pulls in, and here is what breaks if you touch
it". Teal flows away from the selection, violet flows into it.

## Shape carries package kind

Shape survives every failure mode colour does not.

```
ordinary dependency  →  ●  circle
workspace            →  ▢  rounded rectangle
peer dependency      →  ⬡  hexagon
optional dependency  →  ◆  diamond
git package          →  ■  square
local / file package →  ▤  folder
inferred             →  ◌  dashed circle
unknown              →  ?  question glyph
```

Evidence outranks kind: a node whose existence was inferred is drawn as inferred
even if it is also a git package. "We are not sure this is real" matters more
than what kind of thing it is.

## Line style carries relationship kind

Style is primary here and colour is secondary — the reverse of the usual
instinct, because dashed / dotted / doubled read in greyscale and teal-versus-
violet does not.

```
dependency          ────────   solid
devDependency       ────────   solid, thin
peerDependency      ── ── ──   dashed
optionalDependency  · · · · ·  dotted
workspace           ════════   doubled
inferred            ─ ─ ─ ─    semi-transparent + ≈
unknown             ────────   grey + ?
added / removed     ────────   green + / red −
changed             ────────   yellow →
```

Arrows always point **dependent → dependency**.

## Risk is not one colour

A red node could mean a vulnerability, a duplicate version, a peer conflict or a
missing integrity hash. Collapsing four different problems into one colour is how
a reader learns to ignore the colour. Each state gets its own icon and its own
words:

| State | Icon | Colour | Border |
|---|---|---|---|
| Critical vulnerability | `!` | `--critical` | 3px |
| High severity | `!` | `--high-risk` | 2px |
| Duplicate version | `⧉` | `--warning` | 2px |
| Peer conflict | `⛓` | `--peer-dependency` | 2px |
| Missing integrity | `⚿` | `--warning` | 2px |
| Git source | `⑂` | `--warning` | 1px |
| Inferred | `≈` | `--inferred` | 1px |
| Not recorded | `?` | `--unknown` | 1px |

## Groups get colour; packages do not

When packages need to be distinguished by workspace, domain or cluster, they use
the **Okabe–Ito** palette — eight colours chosen to stay distinguishable under
every common form of colour vision deficiency.

Eight is a hard cap. Past that, a ninth group reuses the first colour with a
different shape:

```
frontend core       blue   + circle
frontend legacy     blue   + square
backend core        orange + circle
backend jobs        orange + square
shared ui           green  + circle
shared utils        green  + diamond
```

`groupStyle(index)` implements exactly this, giving 32 distinguishable groups
from 8 colours and 4 shapes.

## The timely palette, and where it is allowed

`timely-dependency-graph`'s palette is the visual reference for the product's
energy, and it is deliberately **not** available to per-package encoding — that
is precisely the trap it invites.

```css
--timely-red: #EC1313;      --timely-turquoise: #13EC80;
--timely-orange: #ECC813;   --timely-cyan: #13A4EC;
--timely-lime: #5BEC13;     --timely-violet: #3713EC;
                            --timely-magenta: #EC13EC;
```

It is used for headline moments only: the report card, mode indicators, the diff
summary, and small legends of at most seven categories.

## Size encodes exactly one metric

`nodeRadius(value, domain)` takes a single number, and the legend must name it —
"size = number of dependents". Encoding risk *and* importance *and* dependency
count in one radius produces a value nobody can decode.

Radius is area-proportional, because a reader compares the ink, not the radius.

## Focus and context

One opacity scale, used everywhere, so "dimmed" always means the same thing.

```
selected   1.00
default    0.85
secondary  0.60
context    0.25
disabled   0.12
```

Text never drops below 0.60. Dimming guides attention; it does not hide
information. When a node is selected, only the paths through it stay at full
opacity — everything else recedes to context rather than disappearing, so the
reader keeps their bearings.

## Accessibility

- Colour is never the only channel — shape, icon, line style and label always
  carry the same information.
- `data-palette="colorblind-safe"` swaps the diff red/green for blue/orange.
  The `+`/`−`/`→` symbols are always present, so this is a comfort setting, not
  what makes the view legible.
- `data-scale="large"` grows text and stroke weights without zooming the graph —
  zooming changes *what is shown*, which is a different operation.
- `data-motion="off"` and `prefers-reduced-motion` both disable transitions.
- Every view has an equivalent accessible table, kept in sync with the selection.
- Full keyboard navigation with a visible focus ring at 3:1 against the surface.

---

# Rendering: the D3 evaluation

**Verdict: yes, but as a headless maths and behaviour library — never as a
renderer.**

## What D3 is genuinely the best tool for here

| Module | Used for | Why nothing else comes close |
|---|---|---|
| `d3-scale` | depth → x, time → x, metric → radius | Correct, well-tested scales including `scaleSqrt` for area-proportional marks and `scaleTime` for History Mode |
| `d3-zoom` | pan and zoom on lanes and matrix | Handles wheel/pinch/drag, momentum, and transform composition — a genuinely hard thing to reimplement |
| `d3-brush` | range selection along the depth axis | Same |
| `d3-axis` | labelled, tick-formatted axes | The axis must always state what X means; `d3-axis` gets tick density right |
| `d3-array` | binning, extents, quantiles | Small and correct |
| `d3-color` | contrast checks, opacity blending | Needed to verify the palette meets WCAG at build time |

All of these are pure functions and behaviours. None of them touch the DOM in a
way that conflicts with React.

## What D3 must not be used for

**`d3-selection`'s enter/update/exit.** It owns the DOM, React owns the DOM, and
letting both do so produces the classic bug where React re-renders and D3's
bound data goes stale. The rule for this codebase:

> React renders every element. D3 computes positions, scales and transforms.
> There is no `d3.select(...).append(...)` anywhere in `apps/web`.

**`d3-force`.** The brief rejects force-directed graphs as the default view, and
rightly: a hairball answers no question. Layout is either deterministic (lanes
positioned by depth) or layered (ELK for Why Installed). Force layouts are also
non-deterministic, which would break the promise that the same file always
produces the same picture.

## Rendering tiers

D3's scales feed three renderers, chosen by how many marks are on screen:

| Marks | Renderer | Why |
|---|---|---|
| < ~1,000 | **SVG** | Real DOM nodes are focusable, labellable and screen-reader visible. Why Installed and Impact are small by construction, so they get accessibility for free. |
| ~1,000 – 50,000 | **Canvas 2D** | SVG's per-node cost collapses well before 10k. Dependency Lanes and the matrix render to canvas, with an invisible focus proxy for keyboard navigation and the equivalent table for screen readers. |
| > 50,000 | **WebGL**, only if measured | Not built until a real lockfile proves canvas is insufficient. Adding a WebGL layer speculatively buys complexity, not speed. |

The accessibility cost of canvas is real and is paid deliberately: every canvas
view is backed by the synchronized accessible table, which is a hard requirement
rather than a fallback.

## Bundle cost

Importing submodules rather than the `d3` meta-package keeps this cheap:

```ts
import { scaleLinear, scaleSqrt } from "d3-scale";
import { zoom, zoomIdentity } from "d3-zoom";
import { brushX } from "d3-brush";
```

Roughly 30 kB minified for the modules above, against ~270 kB for the full `d3`
bundle. The meta-package is never imported.

## What D3 is not used for

- **Layered layout** → `elkjs`, in a worker. ELK Layered is what produces a
  readable Why Installed; `d3-hierarchy` only handles trees, and a dependency
  graph is not a tree.
- **Graph algorithms** → `@lockviz/core`. Paths, reverse dependents, cycles and
  metrics are deterministic core logic with evidence attached, not view code.
