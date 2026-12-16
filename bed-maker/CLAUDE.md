# CLAUDE.md

Guidance for Claude Code working in `bed-maker/`.

## Purpose

Bed Maker is a teacher/admin tool that merges a whole day's exported **Laser Maker**
SVGs onto one **36 × 24 in** laser bed (the **Epilog Fusion Edge 36**), so many students'
parts cut in a single job. It imports SVGs, auto-arranges them, lets the user drag pieces
to fine-tune, and exports one clean 36×24 SVG that drops into the existing Illustrator →
Epilog pipeline.

Sibling of `laser-maker/`. Same stack: **no build step, vanilla ES modules served over
HTTP**. No runtime dependencies.

Served by Webflow Cloud at `/d13-app/bed-maker`. The page is `bed-maker.html`, here
alongside its modules and styles. Use `npm run serve` from the repo root — it models
Webflow's redirects and `_redirects` rules, which `npx live-server` does not.

## Architecture

| File | Role |
|------|------|
| `bed-maker.html` | Layout + all inspector markup. Loads `../laser-maker/styles.css` (shared design system) then `./styles.css`. Both resolve through the page's `<base href="/d13-app/bed-maker/">`, not through the file's own location. |
| `styles.css` | Page-specific only: `.bed`, `.bed-stage`, `.piece`, drop-hint. |
| `app.js` | Entry: wires inspector controls, inits modules, status bar. |
| `modules/state.js` | Plain store (`state`, `subscribe`, `render`) + `PX_PER_INCH`/`inToPx`/`pxToIn`. |
| `modules/history.js` | Undo/redo (⌘Z / ⇧⌘Z / ⌘Y). Diffs the board on every `render()`, so new edits are undoable automatically: mutate synchronously, then `render()` once. Async work must finish before mutating. |
| `modules/import.js` | File-picker + drag-drop → parse SVG → make Piece → `arrange()`. |
| `modules/crop.js` | Manual crop UI: overlay + handles on the selected piece, Enter/Esc. `cropPiece()` in `import.js` does the geometry: deletes art wholly outside, sets `p.clip` (nested `<svg overflow="hidden">` on export) only when something crosses the edge. |
| `modules/raster.js` | SVG string → PNG data-URL snapshot for display. |
| `modules/arrange.js` | grid / brick / compact-shelf layout + size cap + gap + row-flip. |
| `modules/bed.js` | Render pieces as `<img>`, zoom/pan, select, drag, keyboard ops. |
| `modules/export.js` | Merge pieces into one 36×24 SVG via nested `<svg>` per piece. |

### Key decisions

- **Display raster, export vector.** Pieces render on-screen as PNG snapshots
  (`raster.js`) for cheap dragging. Export re-embeds each piece's **original vector
  markup** as a nested `<svg>` (`export.js`), so process colors (blue cut / red score /
  green final / black etch) and paths survive untouched. `buildMergedSVG()` namespaces
  each piece's internal ids and CSS classes (`p{i}_`): Illustrator reuses `.st0`, `#image`…
  in every file, so without it merged parts swap colors (cut ↔ score) and images.
- **Nested `<svg>` embed** (not path re-serialization): the nested `viewBox` auto-scales
  content into the placed box — zero geometry math, exact fidelity.
- **96 px = 1 in** everywhere, same as laser-maker. Bed = 3456 × 2304 px.
  A piece's `viewBox` units are not always px (Illustrator writes points), so `applyFit()`
  scales the measured box by current size ÷ viewBox. Never use a viewBox number as px.
- **DOM, not canvas**, for the bed: `<img>` per piece + one CSS transform for zoom/pan.
- **ponytail ceilings**: `compact` is shelf/next-fit packing by bbox, not true irregular
  nesting (upgrade to a polygon nester only if scrap matters); `raster.js` can't load
  external resources (fine — laser-maker exports are self-contained); this dir's CSS is
  coupled to `../laser-maker/styles.css`.

### Deferred (Phase 2)

Google Drive integration — auto-load a day's SVGs by date + upload the merged bed back —
is planned separately. Reuses `laser-maker/modules/drive-upload.js` and the Apps Script in
`laser-maker/docs/apps-script-uploader.js` (needs a `doGet` list/fetch endpoint added).

## Git & Commits

Repo root is the parent `/Users/avigoldman/dev/d13`. **Always commit
from the parent**, scope to `bed-maker/` only:

```bash
git -C /Users/avigoldman/dev/d13 add bed-maker/
git -C /Users/avigoldman/dev/d13 commit -m "feat(bed-maker): ..."
```

Do not ask permission to commit from the parent — this is always correct.
