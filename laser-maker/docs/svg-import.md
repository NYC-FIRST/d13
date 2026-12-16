# SVG Import (Editable Groups)

The topbar button is **Import Vector**: it and drag-drop take `.svg` and `.dxf`. DXF is converted to SVG first — see [DXF import](#dxf-import).

SVGs import as editable groups of `path`/`text` shapes (`processType: 'free'`, original colors preserved). Students can ungroup and modify immediately. Falls back to `rawsvg` on parse failure or user request.

## Pipeline (`import-svg.js`)

0. `unpackProject()` — an unchanged Laser Maker export reopens as native shapes and stops here. See "Reopening a project" in `../CLAUDE.md`.

1. `DOMParser` → `parseSVGDim()` reads `width`/`height` attrs; unit conversions in `DIM_TO_PX` (`px`=1, `pt`=96/72, `mm`=96/25.4, `cm`=96/2.54, `in`=96); falls back to `viewBox` `vw×vh`, then `96×96`
2. `initMat = [1, 0, 0, 1, tx, ty]` — identity scale, preserves SVG coords. `tx/ty` are non-zero only for drag-drop on a non-matching SVG (top-left at cursor). Artboard-matching SVGs and button imports always use `[1,0,0,1,0,0]`. See [`docs/import-placement.md`](import-placement.md) for full rules.
3. `parseSVGToShapes(root, initMat)` → `{ shapes, hadUnsupported }`
4. Single shape → commit with `name = filename`; multiple shapes → wrap in `group` with `name = 'Group IMPORT filename.svg'`
5. `hadUnsupported` → `showToast('SVG imported. Some elements skipped.', { action: { label: 'Import raw', onClick } })`
6. "Import raw" callback: `store.undo()` removes the group, then commits a `rawsvg` blob; `showToast('Imported as raw SVG')`

## `parseSVGToShapes(rootSvgEl, initMat)` in `expand-svg.js`

Shared with "Expand to Paths" (`expandSVG()`). Applies root SVG `viewBox` transform on top of `initMat` (was silently dropped before — latent bug fixed).

Returns `{ shapes: Array<shapeSpec>, hadUnsupported: boolean }`. `hadUnsupported` is true when `walk()` hit elements in `SKIP_TAGS` (filters, masks…) with content, a `<defs>` holding gradients/patterns/clip paths, or a `<use>` whose target is missing.

## CSS class resolution (`parseStyleSheet` + `getAttr` in `expand-svg.js`)

Illustrator SVGs use `<style>` blocks with class-based rules (`.st0 { fill: #231f20 }`). `getAttr(el, prop)` resolves in priority order: inline `style=` attribute → CSS class rule → presentation attribute. Selector lists (`.st1, .st2 { … }`) are split. A module-level `_sheet` variable holds the parsed class map (set at parse start, cleared after) — no threading through all function signatures.

## Path number tokenizer (`parseNums` in `expand-svg.js`)

SVG path data uses implicit separators that `split(/[\s,]+/)` breaks:
- `8.2.4` = two numbers (`8.2` and `0.4`) — second decimal starts a new number
- `-6.5-2.2` = two numbers — sign starts a new number

`parseNums` uses regex `/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g` to tokenize correctly. `parseTfm` (transform attrs) keeps the old split — transform syntax never uses implicit separators.

## Known limitation — sub-pixel rendering seams

Adjacent path elements in an imported group show hairline anti-aliasing gaps at shared edges. This is a browser rendering artifact: each `<path>` is composited independently, so shared edges are anti-aliased twice. It does **not** affect laser cut output (the SVG coordinates are mathematically correct). Options to suppress (stroke overlay, `shape-rendering: crispEdges`, single SVG context) would affect rendering for all shapes — not worth it.

## DXF import

`.dxf` files (CAD sketches/faces, e.g. FTC parts from Onshape or Fusion) go through `dxfToSVG()` in `modules/dxf.js`, then the normal `importSVG()` pipeline above. `readVectorFile()` in `import-svg.js` picks the path by extension, for both the button and drag-drop.

| DXF | Becomes |
|-----|---------|
| `$INSUNITS` 1/2/4/5/6 | SVG `width`/`height` in mm (in/ft/mm/cm/m); unitless → mm (`DEFAULT_MM`) |
| LINE | `M L` |
| LWPOLYLINE, POLYLINE+VERTEX | `M L…`, bulge edges → `A`, closed flag → `Z` |
| CIRCLE / ARC / ELLIPSE | `A` pieces ≤90° each (circle = 4, closed) |
| SPLINE | de Boor sampled polyline (8 samples per control point, min 16); fit points only → polyline |
| TEXT, MTEXT, INSERT, HATCH, DIMENSION, … | skipped, listed in the toast `DXF imported. Skipped …` |

- Y is flipped into SVG space; a CCW DXF arc becomes sweep-flag 0.
- `230 = -1` (mirrored OCS) on ARC/CIRCLE/LWPOLYLINE/POLYLINE is undone (x negated, arc angles `θ → 180°−θ`, bulge sign flipped).
- Every entity is one `<path fill="none" stroke="#000000" stroke-width="1" vector-effect="non-scaling-stroke">` → Free process. No layer/color mapping.
- Not joined: a rectangle drawn as 4 LINEs is 4 open paths. Not expanded: INSERT blocks.
- Nothing drawable → toast `No shapes found in DXF`, nothing committed.

Self-check: `node --no-warnings laser-maker/tools/dxf-check.mjs` (units, Y flip, arc sweep, mirrored OCS, bulge bounds, POLYLINE/SEQEND, Bézier-equivalent spline).
