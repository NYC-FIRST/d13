# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Deployment

Served by Webflow Cloud at `/d13-app/laser-maker`. The page is `laser-maker.html`, here
alongside `app.js`, `styles.css`, `modules/`, `assets/` and `docs/`.
Every reference resolves through the page's `<base href="/d13-app/laser-maker/">`. See the root
`CLAUDE.md` for the layout rule and the `<base href>` contract.

## Purpose & Audience

Laser Maker is a browser-based vector design tool built for elementary and middle school students at an NYC FIRST STEM center. Students use it to design parts and projects for laser cutting — specifically the **Epilog Fusion Edge 36**.

The app intentionally mirrors Adobe Illustrator's interface but strips it down to the features that matter for this use case: drawing shapes, applying process types, and exporting clean SVGs. The goal is not to replace Illustrator but to give students a structured, approachable entry point before they move on to a full professional vector suite. Features that don't serve the laser-cutting learning objective are excluded by design.

## Laser Cutting Workflow

Designs created in Laser Maker travel through this pipeline before reaching the cutter:

```
Laser Maker (browser app)
        │
        │  Export SVG
        ▼
  SVG file (saved locally)
        │
        │  Import into
        ▼
  Adobe Illustrator
        │
        │  File → Print
        ▼
  Epilog Fusion Job Manager (print driver)
        │
        │  Send job
        ▼
  Epilog Fusion Edge 36 (laser cutter)
```

The SVG export is the handoff point — students save the file, and it gets opened in Illustrator later (typically by a teacher or more advanced student) before being sent to the cutter.

## Process Type Color System

The app uses a strict color-mapping system that maps directly to how the Epilog Fusion driver interprets vector files. Colors are locked per process type and cannot be changed by the student — this eliminates translation errors through the pipeline.

| Process | Code Key | Color | Hex | Stroke | Notes |
|---------|----------|-------|-----|--------|-------|
| Main Cut | `mainCut` | Blue | `#0000FF` | 1pt | Primary cut outline; locked |
| Fold / Score | `fold` | Red | `#FF0000` | 1pt | Score lines for folding; locked |
| Final Cut | `finalCut` | Green | `#00FF00` | 1pt | Final release cut; locked |
| Etch | `etch` | Black | `#000000` | user-set | Fill or stroke can be toggled; color locked to black |
| Free | `free` | any | — | user-set | No process constraints; student controls appearance |

Appearance is resolved at render and export time via `resolveAppearance()` in `process-registry.js`. That function is the single source of truth — never hardcode process colors elsewhere.

## Maintaining This File

Update CLAUDE.md when:
- A new feature or module is added that meaningfully changes the architecture
- An existing module's role, API, or data model changes significantly
- The user explicitly says "add this to CLAUDE.md", "write this down", "note this", or similar
- A key architectural decision is made that isn't obvious from the code

When updating, prefer expanding existing sections over creating new top-level sections. Keep descriptions precise and implementation-focused — the goal is to help a future Claude instance get productive fast, not to document every detail.

After updating CLAUDE.md, commit the change with a message like `docs: update CLAUDE.md — [what changed]`.

## Memory

Auto-memory lives at `/Users/avigoldman/.claude/projects/-Users-avigoldman-dev-d13/memory/`. When the user says "remember X" or "save this", write the appropriate memory file and update `MEMORY.md`. See the memory system instructions for file format details.
CLAUDE.md and memory serve different purposes:
- **Memory** — user preferences, feedback, project context, external references. Persists across all conversations.
- **CLAUDE.md** — codebase architecture, feature implementation notes, key design decisions. Scoped to this project's code.

When the user asks to "write down key takeaways" or "note important aspects" of a feature, add it to CLAUDE.md (not memory) under the relevant architecture section or a new feature-specific subsection.

## Git & Commits

The git repo root is `/Users/avigoldman/dev/d13` — the parent directory that is published by Webflow Cloud (see the root `CLAUDE.md`). `laser-maker/` is a subdirectory inside it, not a separate repo. **Always run git commands from the parent directory**, even when Claude Code is invoked from within `laser-maker/`:

```bash
git -C /Users/avigoldman/dev/d13 add laser-maker/modules/foo.js
git -C /Users/avigoldman/dev/d13 commit -m "..."
```

Scope each commit to one app + one logical change — stage `laser-maker/` paths only, never bare `git add .` that pulls in other apps. Use a conventional prefix (`feat(laser-maker): …`, `docs(laser-maker): …`) and `git status` to verify staging before committing.

Do not ask for permission to run commits from the parent directory — this is always the correct behavior.

## Running the App

No build step. Pure ES modules — must serve over HTTP (not `file://`) due to CORS:

```bash
npx live-server
```

## Architecture

Browser-based SVG vector editor for middle-school students designing laser-cut parts. Mimics Illustrator with a classroom-friendly interface.

**No frameworks. No build pipeline.** Vanilla JS ES modules only. Only runtime deps: `paper.js` (boolean path ops via CDN) and `clipper-lib` (path clipping via CDN).

### State Management

`state.js` is the single source of truth. All modules subscribe to state changes:
- `state.subscribe(callback)` — reactive updates
- `state.patch(delta)` — update without history
- `state.commit(delta)` — update + push to undo stack (80-level)
- `state.undo()` / `state.redo()`

**Undo history is canvas-only.** A snapshot (`_snapshot()`) holds exactly `artboard`, `shapes`, `selection`. UI/DOM state is deliberately excluded — most notably the header **name/project** inputs (`#header-name`/`#header-project`), which live in the DOM + localStorage (`canvas-cache.js`), never in the store. They must never be added to the snapshot.
- Caveat: Chrome's native cross-element undo can leak. A `Cmd+Z` fired while editing a canvas text box (the textarea has no native undo history) falls back to the last-edited text input — the header fields — and wipes them. The text-edit overlay guards against this in `type.js`: `Cmd/Ctrl+Z` is `preventDefault`ed only when `ta.value === ta._initialValue` (nothing of its own to undo), so native char-by-char undo inside the box still works while the leak is blocked.

### Tool System

`tools.js` is the tool registry. Each tool is an object with optional `pointerdown`, `pointermove`, `pointerup`, `keydown` handlers. Register with `registerTool(name, handler)`. Active tool routes all pointer events.

Keyboard shortcuts in `keys.js` match Adobe Illustrator exactly — intentional so students transferring to Illustrator already know the keys: V=select, A=direct-select, M=rect, L=ellipse, `\`=line, P=pen, T=text, H=hand, O=reflect, Shift+M=shape-builder, `+`/`=`=add anchor point, `-`=delete anchor point (both hidden: no button, Direct Select lights up). Polygon has no dedicated key (same as Illustrator where it's a sub-tool). Never change tool keys away from their Illustrator equivalents — the goal is to teach Illustrator muscle memory.

### Coordinate System

96 CSS pixels = 1 inch (real-world scale for laser cutting). `utils.js` has `pxToIn()` / `inToPx()`. Artboard coordinates ≠ screen coordinates — use `artboard.js` conversion helpers (`screenToArtboard`, `artboardToScreen`) when implementing pointer interactions.

**100% = real inches on screen, not `viewport.zoom === 1`.** Zoom 1 is 96 CSS px per inch, only ~0.76 in on a MacBook. `actualZoom()` (utils.js, copied in bed-maker's `bed.js`) is the zoom that shows true inches on the STEM Center's 16" MacBook Pro (254 ppi, default display scaling), ~1.32. The label, 1:1, ⌘0 and the opening view all go through it; never print `zoom * 100`.

**Zoom is the artboard-wrap's size, not CSS `scale()`.** `_applyViewport()` sets `#artboard-wrap` to `artboard × zoom` px and the SVG `viewBox` does the scaling; `#canvas-stage` only translates (pan). Chrome's `vector-effect: non-scaling-stroke` ignores CSS transforms on HTML ancestors, so a `scale()` there fattens every selection box, handle, guide and hairline. With this setup, screen-fixed strokes use a constant `stroke-width` + `non-scaling-stroke` — never also divide by zoom (that double-compensates to invisible).

### Shape Data Model

Shapes stored in `state.shapes` array. Each shape has:
- `id`, `type` (rect/ellipse/line/polygon/path/text/group/rawsvg/image)
- `x`, `y`, `width`, `height`, `rotation`
- `fill`, `stroke`, `strokeWidth`
- `process` — one of `mainCut`/`fold`/`finalCut`/`etch`/`free` (maps to visual style via `process-registry.js`)
- Type-specific fields (e.g. `points` for polygon, `d` for path, `content`/`font` for text)
- `attrs.flipX` (text/image/rawsvg only) — a true mirror set by Reflect. These types can't bake a mirror into their own geometry; everything else (paths, rects, polygons, stars…) reflects by rewriting coordinates and never gets the flag.

**Rotation + mirror transform.** Rotation pivots on the geometry bbox center. Build a shape's node transform with `shapeTransform(sh, bbox)` (utils.js) — rotate, then `flipX` about the same center — never a hand-written `rotate(...)`, or mirrored shapes render unmirrored. Canvas (`_applyNodeRotation`) and export use it. Code that turns these shapes into paths must bake the flip itself: `outlineText()` and `traceImage()` do; SVG import reads a mirrored `<image>` back from its negative determinant. Reflect math: mirror across α ∘ rotate θ = rotate(2α−θ+180) ∘ flipX, so Reflect sets that rotation, toggles `flipX` and moves only the center. Stars/odd polygons use the same +180 (they're symmetric about their vertical axis, so no flag), and since their bbox center ≠ `(cx,cy)`, resize/reflect go through `fitPolyToBBox()` and pivot compensation, never `cx,cy = bbox center`.

**Stretching (W/H fields and drag).** One engine in `select.js`: `_scaleShape(sh, snap, b, nb)`, always computed from a snapshot. The inspector calls `fieldBBox` / `setFieldBBox` / `rotateTogether`; drag calls the same code. Uneven W/H on a shape at an odd angle needs a slant, so (as in Illustrator) it is expanded to a `path` via `outlineItem()` (pathops.js); at 0/90/180/270° or with equal scale it keeps its type. An unevenly stretched rotated group hands its rotation to its children. Text, images and clipped groups can't slant, so at odd angles they only get close to the typed size. `_pageBBox` measures odd-angle shapes by their real outline; the cached group `_bbox` stays corner-based because it is the group's rotation pivot (tightening it would move saved designs). With 2+ shapes the R field shows 0 and turns everything by the typed amount around the shared center.

### Raster Image Import

Stored as `type: 'image'`, base64 `href`, drag-to-drop or Import Image button. Etch mode (`attrs.etch` params → `etchHref`), Trace to vector (imagetracerjs → path group). See [`docs/raster-image.md`](docs/raster-image.md) for full details.

#### Trace to Vector — decomposition & selectability

ImageTracer (1.2.6) emits **one `<path>` per dark shape, with that shape's own holes appended** to its `d` (it finds each hole's parent by point-in-polygon). `traceImage()` in `image-etch-panel.js` uses those `<path>`s as-is: one region path each, `attrs: { d, fillRule: 'evenodd' }`, `processType: 'etch'`, all in a flat `group`. A single-region trace collapses to a bare top-level path. A shape inside another's hole (a dot in a ring, art inside a frame) is its own path.

**Don't flatten and re-nest the contours.** An earlier version split every `<path>` into contours and re-nested them by bbox containment. That merged everything whose bbox sat inside another's (all art inside a frame or a background shape) into ONE unselectable path. It hit imported logos far more than Sketch to Etch scans, which are usually separate marks on paper. Fixed 2026-12.

**Selectability contract.** Every region path is a normal group child, so all standard group navigation works: expand in the layers panel, double-click on canvas to enter isolation, direct-select the child. When adding/changing trace decomposition, preserve this — the traced group must never be an un-decomposable blob; each region must be an individually selectable child shape.

**Deliberate tradeoff (chosen by user):** output favors correct **etch fill** over per-contour selection. A hole (e.g. the white shine inside a black eye) stays in its parent's even-odd compound `d`, so it is *not* separately selectable. This is required because etch locks fill to black — holes can only read as see-through via even-odd, not as separate stacked paths. Making every contour individually selectable would require Free-process parity fills (black/white stacking) and was explicitly declined. Don't "fix" merged holes back into separate paths without re-confirming this decision.

**One engine.** Every raster → vector entry point (right-click, ⌘⇧O, Process panel Trace button) goes through `convertToVector()` → `traceImage()`. Imported images (Free, traced from `href`) and Sketch to Etch images (Etch, traced from the baked `etchHref`) differ only in which pixels are traced, never in how they are grouped.

**Ignore White** (`#ie-ignore-white`, under the Process panel's Convert to Vector button, shown for any single image) is Illustrator's Image Trace option. **On is our default** (Illustrator's is off): white areas are dropped, as a laser file wants. Off: they become white-filled **Free** shapes (Etch locks fill to black), listed before the black so they sit under it, which is how the eye's shine becomes selectable. One remembered setting (localStorage `lm-trace-ignore-white`) used by every entry point, so right-click and ⌘⇧O follow it even when the toggle isn't on screen.

**Paths** (`#ie-trace-paths`, slider above Ignore White) is Illustrator's Image Trace fidelity slider, 0–100 %, default 75 (medium-high), remembered in localStorage `lm-trace-paths` and used by every entry point. It sets the traced resolution (longest side `TRACE_MIN_PX` 500 → `TRACE_MAX_PX` 3000, small images upscaled smoothly up to `TRACE_UPSCALE` 4×, with a blur of k/2 px so bilinear bumps don't become wobbly curves) and the fit error (`ltres`/`qtres` 2 → 1 traced px). `pathomit` scales with the traced size so specks drop at the same real size at every setting. Speed is fine at 3000 px (~0.5 s).

#### Compound path → contour group on process change

Even-odd is right for etch (holes read as see-through) but wrong for a **cut**: a cut has no fill, so a region's outer + inner edges are two independent cut lines the student needs to select separately. `setProcessType()` in `properties.js` handles this: switching a shape to a **stroke-only process** (`mainCut`/`fold`/`finalCut`/`free`, in `STROKE_ONLY_PROCESSES`) auto-explodes any compound (multi-contour) `path` into a `group` of single-contour paths via `_explodeCompounds()` → `_contourGroup()`. Each child inherits the already-normalized appearance + process; selection remaps old id → new group id. Skips rotated / corner-rounded paths (splitting would desync their geometry) and relative-`m` paths (`splitAbsSubpaths` only splits absolute `M`). Applies to selected paths and paths inside a selected group. Switching *back* to etch does not re-merge — that's a one-way convenience, not a round-trip.

### Key Module Roles

| Module | Role |
|--------|------|
| `app.js` | Entry point; initializes all modules |
| `artboard.js` | Viewport (zoom/pan/fit), grid, shape rendering, coordinate conversion |
| `select.js` | Selection, transform handles, marquee, direct anchor editing |
| `anchor-delete.js` | Pure (no-DOM) `deleteAnchors()`: Illustrator's Delete for anchors or a line picked with A (a loop that loses something opens; untouched loops are copied as is), plus `anchorMap()`, the anchor index ↔ segment index map `select.js` uses everywhere. Self-check: `node --no-warnings laser-maker/tools/anchor-delete-check.mjs` |
| `curve-bend.js` | Pure (no-DOM) curve editing for A: `bendCurve()` (drag a curved line) and `moveHandles()` (drag a handle; smooth points stay smooth). Self-check: `node --no-warnings laser-maker/tools/curve-bend-check.mjs` |
| `pen.js` | Bézier pen tool; click=corner, drag=curve |
| `shapes.js` | Drag-to-create tools: rect, ellipse, line, polygon |
| `properties.js` | Inspector panel: position/size/rotation, fill/stroke, process type |
| `layers.js` | Layers panel: reorder, lock/hide, group/ungroup |
| `pathops.js` | Boolean ops (unite/subtract/intersect) via Paper.js; `addAnchor`/`removeAnchor` for the + and - tools; Offset Path via Clipper. Rect/ellipse offset analytically; everything else via `collectPaperPaths` (recursive, world coords) → Clipper. Groups offset as one combined outline around all descendant geometry, so image-traced groups and nested groups work; group rotation applied around group bbox center. Per shape in multi-select. Skips text/line/image. Each result is its own top-level layer inserted directly behind its source (never grouped with it — kids need to pick the outline alone); offsets become the selection. **Create Cutout** (`runCutout`, button under Offset, same amount field): fills every contour solid, unions the whole selection, keeps only top-level outer contours, offsets them (text counted as its `outlineText()` glyphs, images as their rotated frame rect; originals untouched) → one blue Main Cut line around the outside (no lines inside the drawing). One path, or a group of one path per separate piece, placed behind the bottom-most selected shape. |
| `export.js` | Clean SVG export sized in inches. Toggle in export dialog switches between artboard bounds (default) and tight ink bounds (`_contentBBox`): geometry bbox + half stroke width, rotation-corrected, used for InDesign data merge / Illustrator tiling. Text always exports as outlines via `outlineText()` — the same engine as Convert to Vector (overlapping glyph contours merged, so a stroke has no lines inside letters); `<text>` is only a fallback if a font fails to load. |
| `project-file.js` | Pure pack/unpack of the editable project inside an exported SVG. See "Reopening a project" |
| `guides.js` | Smart snap guides: alignment detection with other shapes |
| `text-panel.js` | Text tool + font loading (Google Fonts, custom uploads) |
| `import-svg.js` | Vector import (SVG + DXF, topbar **Import Vector** button or drag-drop) → editable group of paths, and raster image import (→ `image`, base64). Falls back to `rawsvg` on SVG parse failure or user request. |
| `dxf.js` | Pure (no-DOM) `dxfToSVG(text)` → `{ svg, count, skipped }`. See "DXF Import" below. Self-check: `node --no-warnings laser-maker/tools/dxf-check.mjs` |
| `image-filters.js` | Raster pixel pipeline for Raster Etch (grayscale/contrast/threshold/dither/halftone…); bakes to data URL |
| `image-etch-panel.js` | Raster Etch inspector controls + live preview + bake-to-`etchHref` + Trace to vector (imagetracerjs → paths) |
| `etch-controls.js` | `ETCH_CONTROLS` list + `mountEtchControls()` — the single definition of the Raster Etch controls, shared by the inspector and the Sketch to Etch kiosk |
| `scan-process.js` | Pure (no-DOM) pixel helpers: `flatten` (even light), `otsu`, `components`, `despeckle`, `autoParams` (etch Auto), `detectLogo`, `frameDiff`/`iou` (steadiness). Self-check: `node --no-warnings laser-maker/tools/scan-check.mjs` |
| `sketch-kiosk.js` | Sketch to Etch webcam kiosk (topbar button / double-click an image). See "Sketch to Etch" below |
| `context-dock.js` | Floating second panel column left of the inspector (`#context-dock`). `RULES` lists which inspector panels move there (Text, Raster Etch, Star, Polygon, Corners, SVG, Pathfinder, Align, Path) when their own sync shows them; panels are moved, not cloned, and return to a comment marker in their inspector slot. Imported last in `app.js` and runs in a microtask so every other sync has set `display` first |
| `progress.js` | Reusable global progress bar (singleton). `show/update/done/hide` + `raf()` yield helper. See "Progress Bar" below |
| `convert-to-vector.js` | The single "Convert to Vector" command, called by right-click, ⌘⇧O and both inspector buttons. Converts everything in the selection, nested groups included: text → `outlineText()` (text-panel.js, exact font outlines), each image → `traceImage()` (image-etch-panel.js, approximate pixel trace). Engines only build replacement shapes; the module swaps them all in with one `store.commit`, so one ⌘Z undoes the lot |

### Sketch to Etch (webcam kiosk)

`sketch-kiosk.js`: a modal with `data-stage` = `camera` | `edit`. The camera stage shows a live webcam (not mirrored), an optional Live B&W view and the detected logo box. Hold still mode auto-starts a 3-2-1 countdown once the paper is steady; click or Space works in any mode. **Dragging a box on the live video snaps right away, cropped to that box** (no countdown; it cancels a running one and pauses Hold still while dragging). A drag under `CAM_DRAG_MIN` px counts as a click. The edit stage has an auto crop box: drag anywhere to draw a new one (even inside the old box — a bad auto box, e.g. one grown by a face at the frame edge, usually covers the drawing), handles resize, Space+drag moves the photo under it, Eraser (⇧E), Lasso (Q), `[ ]` brush size, kiosk-only ⌘Z history, and the shared `mountEtchControls`. **Done** commits an Etch `image`:
- **Crop is baked; the full photo is never stored** (user's call, to keep autosave small). `attrs.href` = the cropped, **un-erased** photo at camera-native resolution (upscaled to ≥ `OUT_MIN` if smaller), converted to grayscale and saved as JPEG q0.95. `attrs.etch` = kiosk params. `etchHref` and `_etchSig` are pre-baked so the panel watcher does not re-bake.
- `attrs.scan = { v: 2, crop: {0,0,naturalW,naturalH}, ops }` makes it re-openable for re-erasing and retuning. `ops` are erase/lasso vectors in **href px** (moved there on Done). Reopening edits the baked crop (the box can shrink but never recover cut-off parts), is never upscaled again (`baked` flag), and replaces the shape in place, keeping its center and width. Old v1 scans with `scan.src` still reopen. `scan` is never exported. One scan is about 300 KB; nothing reaches localStorage until Done.
- **Erasing is an output mask, not a source edit.** `scanEraser(scan)` (scan-process.js) is passed to the etch pipeline (`processToCanvas(…, erase)`, and by `image-etch-panel.js` on every bake). Everything is computed from the un-erased pixels, then erased pixels are forced white (no burn, even with Invert). Don't go back to painting white into the source: under Even light a white stroke skews the blur and the pixels beside it flip to black, so erasing grew black (a user-reported bug).
- **Key isolation:** `app.js` imports `sketch-kiosk.js` **first**, so its capture-phase `keydown` runs before every other window listener and `stopImmediatePropagation`s while the kiosk is open. Keep it first.
- **Camera = Photo Booth:** `openStream()` prefers the built-in camera (label `/facetime|built-in|integrated/`) because Chrome on macOS often defaults to an iPhone (Continuity Camera), which streams **vertical** when upright. It requests `resizeMode: 'none'` (a real sensor mode, never cropped or scaled by Chrome) with the **widest width at 16:9**, like Photo Booth. Don't ask for max width *and* max height: MacBook FaceTime cameras also have 1760×1328 and a 1552×1552 square (Center Stage) mode, and that ask landed on the square one. A footer `<select>` appears when there are 2+ cameras; the pick is remembered in localStorage `lm-kiosk-camera`. The DEV strip shows the camera name and resolution.
- **Resolution:** the camera is asked for up to 4096×2160, and capture and upload keep native resolution (no downscale). A webcam logo can still be only ~300–600 px across, and a 1-bit cut at that size gives staircase edges, so the crop is **upscaled smoothly to ≥ `OUT_MIN` (1200 px, max 4×)** before etch, giving clean curves and about 400 DPI at 3 in. The edit preview processes at the crop's on-screen device px. Despeckle is in output px, so the preview rescales it. The live B&W view detects at 480 px but renders the cut at the displayed device px from the full frame (the even-light background is upsampled with `drawImage`). The DEV strip shows the webcam's real resolution. Fake-camera test clips need soft, anti-aliased edges; hard-edged pixels upscale into stairs that real optics never produce.
- **Detection is paper-first** (`detectLogo` → `findPaper`, scan-process.js). The sheet = the biggest region that is bright (raw Otsu), smooth (3×3 local std-dev < `PAPER_STD`) and not skin-tinted, holes filled. A region off the frame edge beats a bigger edge-touching one (a wall) unless it is enclosed by it (then it is the inside of a drawn shape). Ink is looked for only on the sheet, with the Otsu cut taken from the sheet's pixels, so a black sweater or dark room can't drag the cut down and hide faint pencil. No sheet found → the old whole-frame rules (no edge-touching pieces, dust, halo rings, pieces on skin). Skin = tint (channel spread / max) more than `SKIN_DELTA` over the paper's tint, the 10th-percentile tint of raw-bright pixels (a lamp tints everything alike; skin adds its own). Both kiosk callers pass `rgba`. ~8 ms/frame at 480×270. Known ceiling: a line drawn edge to edge splits the sheet and only the bigger half counts. The self-check models the screenshot case (face + checked sweater + faint pencil) plus 5 skin/light combos.
- **Focus burst:** autofocus can hunt (face behind the paper, hand leaving the frame), so `snap()` grabs every camera frame for `BURST_MS` (600 ms) and keeps the sharpest, scored by `sharpness()` (mean squared gradient) on a `FOCUS_WIN` px window centered on the crop / logo box. Chrome on macOS exposes no focus controls (`focusMode`, `focusDistance`, `pointsOfInterest`) for the FaceTime HD camera — checked 2026-11 with `getCapabilities()` — so this is the only software fix.
- **Dev toggles** (Live B&W, Shadow flattening, Hold still/Shoot) are persisted in localStorage `lm-kiosk-dev2`. Defaults: Live B&W off, Shadow flattening on, Shoot mode (bumped from `lm-kiosk-dev` so old saved prefs reset). Their final UX is pending the user's decision.
- **Calibration knobs** (stillness thresholds, preview sizes, placement width) are constants at the top of the module.
- Plan, decisions and test recipe: [`docs/sketch-to-etch-plan.md`](docs/sketch-to-etch-plan.md).

### Frame Text Overset (Illustrator area type)

Frame text never clips glyphs. A line that does not fully fit the frame height is **overset**: the whole line is hidden and a red `+` badge shows. Script, italic and swash ink may extend past the frame edges, as in Illustrator. Canvas: the foreignObject and its div are `overflow: visible`, and `_fitTextLength()` (artboard.js) cuts the text after the last line that fits, measured in an off-screen copy so zoom and rotation don't matter. Outlines/export: `buildTextOutline()` drops lines where `(li+1)·lineHeight > height`, using the same rule, and sets no `clipRect`. Don't go back to `overflow:hidden` or a frame clipRect; that sliced the tall letters and the left edge of handwriting fonts in the laser file.

### Empty text boxes

Kids click around with T, so a text box left empty (or only spaces) deletes itself in `exitTextEdit()` (type.js), whatever ended the edit. Creating a box and typing in it is one undo step; a box left empty is none (`_settleNewText`), so undo never brings an empty one back.
- **Click away with T only finishes the edit**; the next click starts a new box. Deliberate departure from Illustrator (user's call). Clicking another text box goes straight into it.
- **Esc / ⌘Enter** finishes and switches to Select (V). Click-away stays in T.
- **Old files:** `dropEmptyText()` (project-file.js) runs on autosave restore and on reopening an exported project.

### Progress Bar (reusable)

Singleton bar (`progress.js`) anchored bottom-center. API: `show/update/crawl/setDetail/done/hide`. Crawl drives a compositor-thread CSS animation for blocking tail ops (e.g. Clipper `Execute()`). See [`docs/progress-bar.md`](docs/progress-bar.md) for full API, crawl mechanics, and wiring guide.

### Reopening a project (export → Import Vector)

Every export is both the laser drawing and the saved project. The drawing is flattened (text outlined, stars as paths, etch baked; images stay embedded `<image>`s, never auto-traced). `packProject()` (`project-file.js`, pure) appends the native shapes, artboard, name and project as a comment **after `</svg>`**, and `importSVG()` calls `unpackProject()` first. Self-check: `node --no-warnings laser-maker/tools/project-check.mjs`
- **Empty canvas** = reopen everything, including artboard size and header names. **Canvas with shapes** = add the project's shapes (new ids, original positions), keep the current artboard. One undo step.
- **Hash guard:** the comment stores a hash of the drawing. A file changed by another program fails it and the visible drawing is imported instead, so outside edits are never silently lost. Don't remove it.
- **After `</svg>`, not `<metadata>`:** Bed Maker copies every child of `<svg>` into its own export.
- Image data already in the drawing is stored as `"@n"` (nth ` href="data:…"`), not twice.
- **Illustrator re-save drops the comment.** The file still imports as shapes and images, but text is outlines. Keep the student's original SVG and save Illustrator work as `.ai`.
- Uploaded fonts are not in the file; the text comes back live but needs the font uploaded again.

### SVG Import (editable groups)

SVGs import as editable groups via `parseSVGToShapes()` in `expand-svg.js` (shared with Expand to Paths). Unsupported elements trigger "Import raw" toast action → fallback to `rawsvg`. See [`docs/svg-import.md`](docs/svg-import.md) for pipeline, CSS class resolver, path tokenizer, and rendering seam notes.

**`<use>` and shared artwork.** Illustrator stores repeated artwork once in `<defs>` and draws each copy with `<use>`. `walk()` follows `<use>` (image, shape, group, `<symbol>`), passing its transform, style and `data-lm-process` to the target. `<defs>` only counts as "skipped" when it holds something in `UNSUPPORTED_DEFS`. Stroke width scales with the file's units unless `vector-effect="non-scaling-stroke"` (which `dxf.js` sets).

**Raster `<image>` round-trip.** `walk()` handles `<image>` — recovers `type:'image'` shapes from base64 exports. Position/size/rotation come from decomposing the accumulated matrix: scale from column norms, rotation from `atan2`, x/y/w/h kept **unrotated** (export writes rotation as `rotate(θ,cx,cy)` about center, which render re-applies about center — exact for our exports, approximate for skewed foreign matrices). Etch caveat: the drawing holds only the baked `etchHref`, so when the project comment is gone (Illustrator re-save) an etch image comes back as baked pixels; with the comment it is fully re-tunable.

**Process-type detection.** Imported shapes get their `processType` restored, not forced to `free`:
- **Primary — `data-lm-process` attr.** `export.js` writes `data-lm-process="<processType>"` on every leaf element (via `dp` string). `walk()` reads it back verbatim. Illustrator may strip it on re-export, hence the fallback.
- **Fallback — `detectProcess()` in `process-registry.js`.** For Free exports / third-party SVGs with no attr, maps appearance → process: exact hairline (`≤1` stroke width) cut colors (`#0000FF`→mainCut, `#FF0000`→fold, `#00FF00`→finalCut), solid black **fill** → etch, else free. Deliberately strict (color + hairline) so decorative shapes aren't misclassified. Rasters skip color detection (fill/stroke are `none`) — attr-only.

Both `parseSVGToShapes` consumers (import-svg builder + `expandSVG`) apply `p._process || 'free'`.

### DXF Import (CAD files)

For older students who already draw FTC robot parts in CAD (Onshape, Fusion, SolidWorks): a sketch or face exported as `.dxf` comes in through **Import Vector** or drag-drop, same as an SVG. `dxf.js` turns the DXF into SVG text and `importDXF()` (import-svg.js) hands it to `importSVG()`, so placement, grouping and undo are the SVG pipeline's — there is no second import path. See [`docs/svg-import.md`](docs/svg-import.md#dxf-import).
- **Entities:** LINE, LWPOLYLINE / POLYLINE+VERTEX (bulge arcs), CIRCLE, ARC, ELLIPSE (incl. partial), SPLINE (de Boor, NURBS weights; fit-points-only → polyline). Anything else (TEXT, MTEXT, INSERT blocks, HATCH, DIMENSION, POINT) is skipped and named in the toast. Only the ENTITIES section is read.
- **Real size:** `$INSUNITS` sets the SVG `width`/`height` in mm (in, ft, mm, cm, m). Unitless files are assumed mm (`DEFAULT_MM`, a calibration knob). A 4 in CAD plate imports at 4 in.
- **Geometry:** Y is flipped (DXF is Y-up). Arcs stay true arcs (SVG `A`, split into ≤90° pieces, so large-arc is always 0); CCW in DXF = sweep-flag 0. OCS extrusion `230 = -1` (mirrored arcs/circles/polylines some CAD writes) is mirrored back.
- **Appearance:** one black 1 px hairline path per entity, Free process. The student picks Main Cut etc. (Layer colors are not mapped to processes.)
- **Known gaps (deliberate):** segments are not joined, so a part exported as separate LINE/ARC entities is a group of open paths — fine for cutting, not for fill/offset. No block (INSERT) expansion.

### Layout

Topbar (56px) | Tool sidebar (56px) | Canvas (flex-fill) | Inspector (280px) | Status bar (30px). CSS variables and design tokens in `styles.css`.

### Inspector Input Classes

Use the right class for each parameter type. Never mix them.

| Class | Element | When to use | Examples |
|-------|---------|-------------|---------|
| `.numeric` | `<div>` wrapping `<input type="number">` | Precise dimensional values with unit suffix. User types exact numbers. Spinner arrows hidden. | X, Y, W, H, R (rotation), stroke weight, font size, offset amount |
| `.stepper` | `<div>` wrapping `[−] <input type="number"> [+]` | Small-range discrete integers where ±1 steps are the natural interaction. No unit label needed. | Polygon sides, star point count |
| `.slider-ctrl` | `<div>` wrapping `[−] <input type="range"> <span class="slider-val"> [+]` | Continuous ratio/percentage values (0–1 or 0–100%) where feel matters more than exact entry. Always include a `.slider-val` span between the range input and the + button — it shows the live value + unit (uses `data-unit` on the `<input>`). Buttons for fine ±step nudging. Use `input` event for live patch, `change` event for undo-stack commit. | Star inner ratio |
| `.prop-select` | `<select>` | Enum/named choices, mutually exclusive. | Text weight |
| `.color-control` | `<div>` wrapping color picker + hex input + ∅ button | Fill or stroke color with none option. | Fill color, stroke color |
| `.icon-btn-group` / `.seg-group` | `<div>` of `.icon-btn` buttons | Mutually exclusive visual mode toggles. | Text align, fold line style |

**JS wiring rules:**
- `.numeric` — listen on `change` → `store.commit`. For live Illustrator-style ramping (stroke weight, corner radius) wire with `onStep(input, live => …)` in `properties.js`: holding the native spinner or arrow keys fires plain `input` Events per step (`change` only on release), so steps apply via `beginTransaction` + `patch` and the closing `change` calls `endTransaction` → one undo entry. Typing fires `InputEvent`s (have `inputType`) and still applies on Enter/blur.
- Context dock: never re-append a docked panel that is already in place — moving a focused input blurs it and kills a held spinner (`context-dock.js` moves only out-of-order nodes).
- `.stepper` — buttons dispatch `change` on the input → same `change` handler
- `.slider-ctrl` — listen on `input` → `store.patch` (live); `change` → `store.commit` (history). Buttons dispatch both `input` and `change`.

### Inspector Panel Order

Fixed order in `laser-maker.html`:
1. **Transform** — always visible
2. **Process** — always visible
3. **Shape/tool-specific panels** (conditional, `display:none` by default) — e.g. Text, Star, Expand SVG
4. **Pathfinder** — collapsed
5. **Path** (Offset Path / Create Cutout) — shown with any selection, always docked in the context dock
6. **Layers** — fixed to bottom

Rule: any new shape- or tool-specific inspector panel belongs in slot 3, after Process, never above Transform. Panels show/hide via `syncFromState()` in `properties.js`.

### Select Tool (V) vs Direct Select Tool (A)

V = object-level (move/resize/rotate, all corners uniform). A = anchor-level (move anchors, per-vertex corner radius). Both mirror Illustrator exactly. See [`docs/select-tools.md`](docs/select-tools.md) for full behavior spec and corner rounding rules for all shape types.

### Polygon Tool

`type: 'polygon'`, attrs: `{ cx, cy, r, sides, cornerRadius, cornerRadii?, ky? }`. `ky` = height stretch (vertical radius = `r * ky`, absent = regular). Inspector panel shows Sides (3–64). Default 6 sides, 0 corner radius.

### Star Tool

`type: 'star'`, attrs: `{ cx, cy, r, points, innerRatio, outerCornerR, innerCornerR, cornerRadii?, ky? }` (`ky` as for polygon). Outer radius `r`, inner radius `r * innerRatio`. Inspector panel shows Points (3–20) and Inner Ratio (0.05–0.95). Default 5 points, 0.4 inner ratio, 0 corner radii. Drag-from-center like polygon.

### Corner Rounding Panel

The `#corner-panel` (inspector slot 3, after Process) gives numeric corner-radius entry in inches, complementing the drag-to-round corner widgets. Shown for `rect`/`polygon`/`star`/`path`; hidden for everything else (ellipse, text, group, line, image). Visibility tracks *selection of a roundable shape*, never the radius value — 0 stays editable, no flicker.

**Scope.** Master (all corners) by default. The A (direct-select) tool with exactly one roundable anchor selected scopes the field to that single corner (title flips to "Corner"). Differing corners read as "mixed" → field blank with a `Mixed` placeholder.

**Source of truth.** `select.js` owns the geometry and exports two functions consumed by `properties.js`:
- `getCornerUIState()` → `{ visible, scope: 'all'|'one', valueIn, maxIn }`
- `setCornerRadiusIn(valIn)` → commits a clamped radius to the current scope

Internal helpers (`_cornerRadiusPx`, `_cornerMaxPx`, `_writeCornerRadius`, `_activeCornerKey`) reconcile the per-type data model: rect `rx`/`r_{nw,ne,se,sw}`, polygon `cornerRadius`/`cornerRadii`, star `outer/innerCornerR`/`cornerRadii`, path `corners[idx]`. Writing one rect corner materializes all four (deletes `rx`) so it becomes independent.

**Sync seam.** Anchor/corner selection lives in `select.js` module state, *not* the store, so `store.subscribe` can't see scope changes. `renderOverlay()` dispatches a `lm-overlay-change` window event that `properties.js` listens to alongside `store.subscribe(syncFromState)`.

**Hybrid drag readout.** While a corner widget is dragged, `_appendCornerReadout()` floats a live inch label (`.corner-readout`) at the active widget — wired into all four widget-render loops (V/A × rect/poly-star-path), gated on the active-drag corner. Cleared automatically when the drag ends and the overlay re-renders.
