# Select Tools and Corner Rounding

## Select Tool (V) vs Direct Select Tool (A)

These two tools mirror Adobe Illustrator's `V` and `A` tools with the same conceptual model:

**Select tool (V) — object-level operations**
- Click: select whole objects; click again on already-selected = no change; click empty = deselect
- Shift+click: add/remove from selection
- Drag: move selected objects; Alt+drag = duplicate
- Drag handle: resize (8 handles) or rotate (circle above bbox)
- Corner widgets are always visible on a selected roundable shape (hover-gating hid them on stroke-only shapes); dragging ANY widget applies to ALL corners uniformly (like Illustrator's "Live Corners" in the Select tool — all corners move together)
- Multi-select: compound bbox, uniform scale across all selected shapes
- Double-click group = enter isolation mode; double-click text = enter text edit

**Direct Select tool (A) — sub-object/anchor-level operations**
- Click empty area: deselect all
- Drag from empty area: anchor marquee. No click on the shape first: it picks the anchors of **every** unlocked, visible shape in the box, whatever was selected before (Illustrator). Shift adds. A box that only crosses lines selects those shapes so their points show. To leave artwork out of the box, lock it
- First click on a shape, selected or not, picks what's under the cursor: a **line** (blue, its points stay hollow), or **every point** when it lands on the fill. Text and images have no points, so they are just selected
- Press and drag in one go moves what was picked. All of a shape's points = a plain move (a rect stays a rect); some of them reshape it (rect, ellipse, polygon, star become a path). A click without a 3 px drag changes nothing and leaves no undo step
- Dragging one **curved** line bends it: its ends stay and the spot you grabbed follows the pointer. A straight line moves with its ends
- Pressing something already picked keeps the rest, so it all drags together; releasing without a drag leaves only that one
- Shift+click adds a line, point or shape, or drops it if already picked
- Groups don't stop A: a click selects the innermost shape under the cursor, even deep inside a group (`hitLeaf()`). Empty space inside a group's bbox is empty space
- Alt+click = Group Selection: first click selects the shape, each repeat click climbs one group level (stops at the isolated group). A selected group shows the anchors of every shape inside it
- Double-click a grouped shape: isolates its parent group with that shape selected. Not grouped, or already isolated → falls through to the segment double-click below
- Click anchor square: select that anchor (highlights it); Shift+click = add to anchor selection
- Drag selected anchor(s): move those anchors only (rect → free-form path conversion; line endpoints; path anchors)
- Delete / Backspace, as in Illustrator (`_deletePickedAnchors()` in `select.js`, geometry in `anchor-delete.js`):
  - Anchors picked: they go with the lines touching them, and the line opens (never auto-closed). Picking every anchor of one loop removes just that loop, e.g. a hole in a united cut
  - Lines picked: only those lines go, their points stay
  - Nothing picked, or every anchor: the whole shape goes
  - Rect/ellipse/polygon/star become a path first. The shape stays selected, so a second Delete removes the rest
- Double-click segment (path only): toggle straight ↔ bezier curve
- Drag bezier handle (circle): move a control point for that curve. On a smooth point the opposite handle turns with it and keeps its length (bending does the same); Alt splits them. Geometry: `curve-bend.js`. Handles show for one picked point or picked lines, not for several points
- Corner widgets appear only on the selected/hovered anchor of the shape — dragging ONE widget affects ONLY that vertex's corner radius
- Per-vertex corner rounding stored in `cornerRadii` map (see below); select tool's uniform drag clears `cornerRadii`

**Add / Delete Anchor Point (`+` or `=` / `-`) — hidden, key-only, as in Illustrator**
- Separate tools (`add-anchor`, `delete-anchor` in `select.js`) that light up the Direct Select button. They stay on until another tool key; the cursor is a pen nib with + or −
- `+`: click a line to put a point there. The outline never changes (curves are split, not redrawn) and the new point is picked. If a live corner would change, all rounding on that shape becomes real curves first
- `-`: click a point to remove it. Its neighbours join and keep their own handles, so a closed line stays closed. Not the same as the Delete key, which opens the line
- Alt swaps the two, Cmd/Ctrl borrows Direct Select. Both work on unselected shapes; a miss selects the shape under the cursor (so its points show) and explains in a toast
- Geometry: `addAnchor()` / `removeAnchor()` in `pathops.js` (Paper.js). Rect, ellipse, line, polygon and star become a path

**Key behavioral difference (matches Illustrator):**
- V tool corner drag: all corners move uniformly
- A tool corner drag: only the vertex whose widget you dragged changes

## Corner Rounding — Rule for All Shape Types

**Every closed shape type must expose corner rounding via drag widgets on the canvas.** Never add inspector numeric inputs for corner radius — the widget interaction is the exclusive UI. This matches how rect and path already work.

| Shape | Corner radius fields | Select tool widget | Direct-select widget |
|-------|---------------------|--------------------|---------------------|
| `rect` | `rx` (uniform), `r_nw/ne/se/sw` (per-corner) | All 4 corners move uniformly (writes to `rx`, clears per-corner) | Only selected/hovered anchor; writes per-corner `r_*` field |
| `polygon` | `cornerRadius` (uniform), `cornerRadii` (per-vertex map) | All vertices uniformly (writes `cornerRadius`, deletes `cornerRadii`) | Only selected/hovered vertex; writes `cornerRadii[idx]` |
| `star` | `outerCornerR`, `innerCornerR` (uniform by parity), `cornerRadii` (per-vertex map) | Even-idx tips → `outerCornerR`; odd-idx valleys → `innerCornerR`; deletes `cornerRadii` | Only selected/hovered vertex; writes `cornerRadii[idx]` |
| `path` | `corners` (per-vertex map only) | Not shown in select tool | Per-vertex widget for straight-line vertices only |

**`cornerRadii` map (polygon/star):** `{ [vtxIdx]: radius }`. Per-vertex override that takes precedence over the uniform fields. When present, rendering and export iterate vertices and resolve `cornerRadii[i] ?? cornerRadius` (polygon) or `cornerRadii[i] ?? (i%2===0 ? outerCornerR : innerCornerR)` (star). Select tool (uniform drag) deletes `cornerRadii` entirely — direct-select is the only writer.

**Rendering:** `roundedPolygonPath(pts, radii)` in `utils.js` handles polygon and star. Always pass a per-vertex array (resolved from `cornerRadii` + fallback). When any radius > 0, shape renders/exports as `<path>` with arc segments instead of `<polygon>`.

**Corner info computation:** `getPolyCornerInfos(pts)` in `utils.js` computes bisector direction, max radius, and sinHalf for each vertex of a closed polygon — same schema as `getPathCornerInfos`. Used in `select.js` for widget positioning and drag math.

**Star corners rationale:** Outer tips and inner valleys have very different interior angles and natural radius ranges. `outerCornerR`/`innerCornerR` give students the expected "puffy star" vs "spiky star with rounded valleys" controls when using the Select tool. Direct-select gives per-vertex independence when needed.

**Direct-select anchor squares for polygon/star:** `anchorPoints()` in `select.js` returns `artboard._polyPoints` / `artboard._starPoints` so vertex anchor squares render in direct-select mode. Clicking a vertex square sets `selectedAnchors`, making that vertex's corner widget visible. Vertex dragging (moving anchors) is not supported for polygon/star — these shapes store geometry as `{cx, cy, r, sides}` / `{points, innerRatio}`, not as free-form paths. `applyAnchorsDelta` has no polygon/star case by design; only the corner-widget drag (via `[data-corner-widget]` elements) modifies these shapes.
