# Cremona CAD

Angular app for drafting violin-family instruments from parameters (bout widths, corner
placements, cutoff angles) rather than traced coordinates. Parameters carry through to purfling,
fluting, arching and the mould; designs export as SVG/PDF/DXF for templates, and on localhost as
CalculiX meshes for FEM and G-code for CNC.

This is the only CLAUDE.md. A source file may open with a short comment stating its own boundary:
read it before adding to a file.

## Commands

```bash
ng serve        # dev server, localhost:4200
ng test         # vitest, everything but the slow specs (~90s). Run once before considering work done.
ng build
npm run check:comments   # fails on a new over-long comment. Run before considering work done.
```

The `cremona` command line (`cli/`) has its own suite, which `ng test` doesn't run: `npm run test:cli`
(typecheck, then specs, ~30s). Run it after changing `cli/`, a panel's `solve*` or `seed`, or the params.

`npm run test:slow` (~55s) runs what neither suite above does: the `*.slow.spec.ts` files, which hold the
fine meshes, the toolpaths planned as finely as for the file, and the CalculiX solves of the garland,
neck and instrument. Run it before a merge to master, and after changing the meshes, `femExporter.ts`,
the dev export toolpaths or `cli/modes.ts`. A check goes in one only when a coarse case can't stand in for it.

`npm run compare -- <stage>` solves the same few thousand random designs with the solver in git and the
one in the working tree, and counts every way they disagree (`tools/compare-solver.mjs`; stages as in
`STAGES`, `cli/inspect.ts`). Run it whenever a solver is rewritten, and explain each difference.

While iterating, run only the area you touched (see `package.json` for the globs):
`test:outline` (2D panels, neck and scroll, templates), `test:arching` (fluting, long and cross
arching), `test:export` (export, 3D export and dev export), `test:violin-family` (the whole recipe),
`test:draft-canvas`, `test:helpers`, `test:shell`, `test:fast` (~35s, all but the export, 3D export, dev
export and dev graduation specs). The 3D export specs are a file per part: run one alone with
`ng test --watch=false --include "**/export-3d-neck.spec.ts"`. A new spec file outside these globs only runs under the full `ng test`.

Development happens on an 8 GB machine with several agents running suites at once, so
`vitest-base.config.ts` caps each run at 2 workers; don't raise it. A timeout here points to load or
a sleeping machine, not the test: don't rerun in a loop or raise the test's limit.

## Layout

| Path | What lives there |
|---|---|
| `src/app/recipes/violin-family/` | The one instrument model. `violin-family-recipe.ts` is a shell owning panel order, seeding, the commit and the view toggles. |
| `…/violin-family-types.ts` | The saved shapes: `params` (the file), `ratios` (stamped on the file, never read), view flags, panel ids. Read its header. |
| `…/violin-family-solves.ts` | Every `*Solve`, its `*Key` and `*Failure`: derived, never saved. |
| `…/violin-family-solved.ts` | `updateSolved(p)`: clears every solve held on `p.solved` whose params have moved, and the stages that read it (`children`). Each held stage has a `solved<Stage>(p)` beside its solver that calls it and then solves the stage if it stands cleared. Held: plate contour, fluting, cross arching, graduation's boundary, land, thickness field and bands (a plate each where there are two), the bass bar's contact with the top, the FEM meshes, the parts' wood volumes. |
| `…/violin-family-sides.ts` | The left side apart from the right: `p.left` holds the left's own values, `p.left.mirror` splitting or mirroring every sided stage at once, `leftSide(p)` is what a solver is handed for the left, and `ptOnSide`/`arcOnSide`/`circleOnSide` place what it returns. A panel that takes sides extends `SidedPanelBase`. |
| `…/panels/<stage>-panel/` | One folder per drafting stage. The `.ts` holds, top to bottom, its constants and types, the component, its `solve*`, its `render*` layers all together, its ratios, and its failure helpers last; a later stage reads an earlier one with `solved<Stage>(p)` where the stage is held (`solvedPlateContour(p)`, `solvedFluting(p)`, `solvedCrossArching(p)`, `solvedGraduation(p)`, `solvedThicknessField(p, plate)`), and by calling its solver otherwise. Body side profile lives in `long-arching-panel`, the scroll views in `scroll-widths-panel`. |
| `…/templates/corpus/` | Served instruments, one JSON each, with `source` and image `credit`. `violin-family-templates.spec.ts` is the only spec that reads them. |
| `cli/` | The `cremona` command: workspaces, `set`, `move`, `graduate`, `inspect`, `section`, `mesh`, `modes` (a part solved by CalculiX, a plate's shapes and the instrument's drawn by `shapes.ts`), `export` over the app's own solvers, for people and agents. `main.ts` runs a command, `messages.ts` holds its words. A new panel's seed goes in `BENCH_SEEDS` (`design.ts`), its solver and every params group it reads in `STAGES` (`inspect.ts`); a param that picks from a list of words, in `listChoices` (`change.ts`); an export sheet, in `SHEETS` (`export.ts`); a param's one-line meaning and unit, in `LINES` (`params.ts`), which the compiler asks for. |
| `src/app/recipes/hello-world/` | A four-circle toy recipe, about 150 lines: the starting point for trying out a new recipe. Recipes are picked in `app.ts`; each extends `recipe-base/`. |
| `src/app/draft-canvas/` | SVG canvas, camera, snapping, pointer routing. `tools/` holds the toolbox. |
| `src/app/helpers/` | Instrument-agnostic math, rendering, exporters, `validators.ts` (`DraftError`, `readFailure`, `needFields`), `workingStorage.ts`. |
| `src/app/models/types.ts` | `Pt`/`Circle`/`Arc`/`Rectangle`. Read its header. |
| `src/app/recipe-base/` | Panel flow, undo/redo, file load/save, toolbox sync. |
| `src/app/icons/` | Every button glyph, one entry each in `icons.ts`. A template draws one with `<svg icon="name" width height>`; a doc page with `:name:`. No inline `<svg>` on a button. |
| `src/app/theme/` | All colour and stroke. `palettes.ts` holds every constant; `theme.service.ts` the code. No file outside this folder holds a hex. |
| `src/app/docs/` | Every word the app says to the user: `field-help.ts` (ⓘ), `tooltips.ts` (`docTip="id"`), `messages.ts` (every failure and popup, with the rules for how one reads), and the info booth (`info-booth/`). Every booth page, release notes included, is one Markdown file in `pages/` (listed in `pages/index.ts`, where the wiki's categories and their order live), rendered by `reader/`. There is no `CHANGELOG.md`; a release is `pages/history/vX.md`. |
| `src/app/settings/` | The user's preferences: `SettingsService` (one typed object, signals, `localStorage`) and the top bar's settings menu. A new setting is a key on `AppSettings`, a line in `readSettings`, a row in the menu. |

## Where logic belongs

Sort by what the code knows, not what feature it serves:

- **A panel file**: math that knows it's a violin, for that stage. `solve<Stage>(p)` reads params
  and returns a `<Stage>Solve` (arcs, points, `failures`), never writing to params. It calculates
  at every call and keeps nothing itself; a held stage's `solved<Stage>(p)` is what code calls, the
  solver only by that and by specs. In a loop, read once into a variable. `render*` sits
  beside it; `static seed(p)` writes the stage's first params. View-only geometry still goes here
  if it's violin geometry.
- **`helpers/math/`**: math that doesn't. The test is whether the name and signature would make
  sense to someone drafting a guitar. Files are ordered by distance from compass-and-straightedge,
  and each imports only from those before it: `simpleGeometry` (closed-form) → `draftMath`
  (casework solvers, fillets, arc fits, runs) → `vibeMath` (splines, spatial index, polyline
  crossings, projection) → `archMath` (the gouge's channel section, arch curves, an arch landing
  tangent on the channel, the crown profile) → `pathMath` (one SVG `d` string at a time) →
  `pathVibes` (booleans, offsets, joining, height-field sampling).
- **`helpers/renderFuncs.ts`**: instrument-agnostic SVG emission. A panel's own renders live in its panel file.
- **The component**: thin. `panels/panel-component-base.ts` holds what every panel does alike:
  `recordEditAndRedraw()` emits `edit` and calls `drawCanvas()`; `drawCanvas()` emits what the
  panel's `buildCanvasLayers()` returns; `highlightPart()` and `clearHighlight()` follow a field's
  focus. The panel writes `buildCanvasLayers()`, which solves and composes layers, and
  `reportSolveFailures()`, which raises the failures once the edit settles. Only highlight keys
  and view state (drag handlers, cursor) stay on the component.

**Params hold what the user sets, and only that.** One optional sub-object per stage, absent until
its panel seeds it. The one exception is `p.solved`, which rides on the params without being one:
it is not enumerable, so no file, undo entry or copy of the params carries it. Solvers return `SolveFailure[]` on the solve and never write
back. Don't add derived points or readouts to a params interface: derive them with an exported
function beside the solver and call it from the solve, the render and the highlight. A radius or
angle the user authors is a number on params; the arc built from it is on the solve.

**When a part can't be drawn**, the math throws `new DraftError(message, field)`, `field` being the
param to blame (`fHoleContours.U3R`). The panel's top solver has one `try`/`catch` line per part a
maker would name, and pushes `readFailure(e, 'Upper arm')` onto `failures`, so the other parts still
draw. `needFields` catches a cleared box. Each input binds `[attr.aria-invalid]="isFailed('<field>')"`
to go red. Something that draws but is worth saying isn't a failure: the solver returns it as a plain
fact and the panel calls `warn` in `reportSolveFailures()`. `main-bouts-panel` is the simplest
model, `fhole-contours-panel` the one with sides. Most other panels still use `solveSection`, `buildMiss` and `buildBlankMiss`; don't add new uses. Other
stages read some of their `unsolved` keys (`'fingerboard'`, `'mesh'`), so find the readers before
renaming one.

**Solvers read like geometry on a whiteboard.** `main-bouts-panel` is the style: each step in
order, upper and lower written out rather than folded into one function, a tall solver left whole
where each step feeds the next. Don't loop over cases to see which one fits: work out which it is, then
write each one out.

## Naming

A panel's top-level function starts with a verb that says what comes back. Name a mixed result by
its main part.

| Verb | Returns | For example |
|---|---|---|
| `solve` | a `*Solve`, or an arc or arc system | `solveCorners`, `solveSpiral`, `solveHeel` |
| `define` | one or more path strings | `definePurflingPath`, `defineFholePath` |
| `calc` | a number, point, list of points or small record | `calcViolNeckCap`, `calcMainBoutsRatios` |
| `is` | a boolean | `isLongArc`, `isJoinCrossing` |
| `build` | a larger structure: template data, a view's strokes, a failure | `buildScrollBackStrip`, `buildStemMiss` |
| `render` | a layer, `(g, ui) => void` | `renderCorners`, `renderMirroredArc` |

- A value read at a position takes no verb: `<thing>At`, as in `neckHalfWidthAt`, `stemEdgeAt`.
- A function that acts on what it's given takes a plain verb: `meetCornerArcs`, `pushViewFace`.
- The export panels' toolpath functions don't have a settled verb yet.

Local helper lambdas don't belong in a panel; callbacks passed inline to `map` and the like are fine.
Before writing a function, check `helpers/`: if it would only wrap one, call the helper directly, and
if one nearly fits, give it an option. A failure's wording comes from
`docs/messages.ts`; a panel writes no message text of its own.

In a `render*`, write the calls out as plain if/else, not an array of parts in a loop. A render that
only picks a colour or trace-or-fancy isn't a function: name the ink, resolve
`let xTrace = currentModule ? x : pal.neutral`, and keep `if (fancy)` as its own block calling
`renderMirroredArc` and `renderMirroredArcFancy`.

## Traps

- **Arc sweep conventions differ.** `models/types.ts` `Arc` always renders the minor arc;
  `ArcShape` (toolbox) sweeps counterclockwise from `startAngle` to `endAngle`. Scroll arcs are
  plain `Arc`s but read counterclockwise and can pass a half turn (pass `longArc`). Never write a
  blind converter.
- **Recipe geometry loses its prototypes on load.** `JSON.parse` returns plain objects, hidden by
  the solvers building fresh arcs every draw. Don't add getters/methods to the
  `models/types.ts` classes. `DraftShape` is a method-free plain-object union for the same reason;
  don't reuse `models/types.ts` classes in the toolbox. Either break only shows after save-and-reopen.
- **Every field on `ReferenceImage` must also exist on `ImageShape`.** The canvas rewrites
  `referenceImages` on every change, so a missing field is silently erased.
  `reference-image-schema.ts` is the only translator between the two.
- **Section colour must be bound on every `<input>`**, not the `<section>`: `.ui-group` has
  `border: none`, so tinting it shows nothing.

## Adding a panel

Six edits. Missing one usually fails quietly (a panel that never unlocks):

1. `violin-family-types.ts` → `VIOLIN_FAMILY_PANEL_IDS` and the stage's `<Stage>Params` on
   `ViolinFamilyParams`; `violin-family-solves.ts` → its `<Stage>Solve`. Ids are file-format vocabulary (images scope to them).
2. `panels/<name>-panel/`: `.ts` + `.html` only, shared stylesheets. `extends PanelComponentBase<HighlightKey, Ratios>`,
   declare `pal`, `static readonly renderToggles` and `static seed(p)`, write `buildCanvasLayers()` and `reportSolveFailures()`. Copy
   `corners-panel/`.
3. `violin-family-recipe.ts` → `panelOrder` (bench order, `toggles`, `seed`).
4. `violin-family-recipe.ts` → `canOpenPanel()` case reading the solver the stage depends on.
5. `violin-family-recipe.ts` → component `imports`.
6. `violin-family.html` → `@if (openPanel === '<id>')` block with `#panelRef`, `[params]`, `[flags]`, `(drawn)` and `(edit)`.

Every field `(input)="recordEditAndRedraw()"`; failures go out through `reportSolveFailures()` when
the edit settles, not on every keystroke. `export-panel` never emits `edit`; don't copy it.

## Adding a tool

Write `createXTool(...)` returning a `DraftTool` and add it to `toolRows` or `modifyRows` in
`tools/tool-registry.ts`, and its glyph under the tool's id in `icons/icons.ts`. Nothing else. Reuse `TwoPointTool`/`ThreePointTool`/`ChainTool`.
Layer/image visibility is one `scope` field (`panel-scope.ts`), with no separate hidden flag.
`getEditableShapes()` is the single editability gate. A group is just a shared `groupId`. Missing
`layerId` means `DEFAULT_LAYER_ID`.

## Settled decisions: don't re-litigate

- **Never fabricate arching values for a named instrument.** A corpus template carries `arching`
  only alongside a reference image scoped to `longArching` it was read from;
  `violin-family-templates.spec.ts` enforces it.
- **One arching model.** `gouged` as a model qualifier is a leftover; *gouge* as the tool name is fine.
  Panel order follows the bench: channel → long arch → crown.
- **The rib taper is placement, not carving.** Plates are carved against their own gluing plane;
  only the section views apply the tilt, as a rigid rotation.
- **`innerFlutingDepth` stays.** Removing it reshapes every arch.
- **The heel is a cove** (a convex arc can't reach the button tip). The foot leaves the button tip at
  `heelAngle` (degrees off level); the neck's angle cuts it square to the neck.
- **The neck tapers**: `upperThickness` at the nut, `lowerThickness` at the heel, square to the
  fingerboard plane through the button tip.
- **The scroll continues the neck's plane from `nut`**, not `nutString`; the nut stands proud.
- **The neck's `length` places the nut**; `stringLength` is read off, never entered.
- **Fingerboard, nut, bridge are reference geometry** on `p.stringSetup`, seeded only by the
  string setup panel; they never shape the neck. `nutHeight`/`nutWidth` shape the scroll and live on `p.neck`.
- **ⓘ help icons are added by hand.** Don't add an `ⓘ` button or `FIELD_HELP` entry with a new field.
- **Back and front views of the scroll are drawn as a draughtsman would**, not projected or masked.

## Scroll vocabulary

Defined nowhere else yet. **Hang**: how far the duck tail drops below the nut's lower edge; B4's
end angle is solved from it. **Duck tail**: the round where the pegbox's flat back dives into the
neck (`widths.duckTail` is its diameter). **Nape**: B6, the arc joining the duck tail's line (B5) to the
neck's back. **Hips**: the pegbox's widest point beside the nut (`hipHeight`, up from the nut's top; 0 =
none). **Throat**: the front's width at the foot of its straight. **Poll**: the back of the head,
its furthest reach. **Foot**: the back's width at the round's top. The front goes by height (sawn
straight); the back goes by distance along the path (carved off the volute). Parts are numbered in the order they're
solved, straights included: V0… the spiral's arcs from the eye out (held outermost first on the
solve); B0–B2 the arcs over the head, B3 the back's straight, B4 the arc down to the duck tail, B5
its line, B6 the nape; F0 the flat, F1 the front's arc, F2 its straight, F3 the arc up into the
spiral. A straight's param is its `Length` (`B5Angle` for B5), and the straights aren't on the
solve: `calcScrollLines()` reads them off.

## Code taste

- **Locality beats abstraction**, except for what every panel does alike (`PanelComponentBase`). Don't extract a helper because a block got long or split a
  file because it got big. Split only on boundaries a reader already thinks in (a panel, a
  pipeline stage). Prefer a local edit to a new layer of indirection; raise sweeping structural
  changes before making them.
- **Comments default to zero.** Only a WHY the code can't carry: a hidden constraint, a workaround.
  Lowercase, brief, inline. **2 lines at most**, 4 where one cites a source; file headers too. A
  longer block already in a file is not a style to copy. Banned: history (how it used to work),
  design arguments, banner/divider comments, JSDoc by default, restating the next
  line, duplicated explanations, commented-out code, stale comments.

## Conventions

- Millimetres in world space. Radians in geometry, degrees in UI fields.
- **Colour**: a panel names a palette (`ThemeService.getPalette('orchid')`) and reads by position,
  `pal.ink(i)`, never by part name. Parts the panel edits take their own ink; everything else is
  `pal.neutral`. A distinct part gets a distinct ink; `faint(n)` only separates siblings of one
  part. No desaturated "off" twins. Only R/length fields take the arc colour, not angle fields.
  Never write tests asserting colours.
- **No migration per change.** When a field's shape changes, rewrite the templates and move on;
  files saved mid-branch fall away. Migrations are weighed once, before a merge to master: if the
  branch changed the file since the last release, that release's files get one step in
  `normalizer/violin-family-normalizer.ts`, with a fixture and spec beside it. Don't add or extend
  a step while working on a feature; flag the format change instead.
- Working state goes through `helpers/workingStorage.ts` (sessionStorage, a tab is a workspace),
  never `localStorage` directly. Exception: `SettingsService`, whose preferences outlive a tab.
- UI help prose: what the concept is in luthier terms, then what the field controls. Terse.

## Tests

- **No spec reads a served template** (`templates/corpus/`). A panel spec builds its params from
  `DEFAULT_VIOLIN_FAMILY_PARAMS` and the panels' `seed()`s, in bench order. Only
  `violin-family-templates.spec.ts` validates the served set.
- Assert invariants (closure, symmetry, tangency), not counts or coordinates. No tests that only
  check a DOM node appeared or pin a number from `DEFAULT_VIOLIN_FAMILY_PARAMS` or `SEED_RATIOS`.
- A spec touching no DOM API opens with `// @vitest-environment node`.
- The 20s timeout on the dense sweep in `cross-arching-panel.spec.ts` stays. A coarser sweep
  misses what it exists to catch.
