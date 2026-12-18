// =============================================================================
// pathops.js — boolean operations via paper.js (unite / subtract / intersect)
//              + offset path
// =============================================================================
import { store } from './state.js';
import { toast } from './toast.js';
import { uid, PX_PER_INCH, rectToPathData, applyPathCorners, polygonPoints, starPoints, roundedPolygonPath } from './utils.js';
import { artboard } from './artboard.js';
import { progress, raf } from './progress.js';
import { outlineText } from './text-panel.js';

let paperReady = false;
function ensurePaper() {
  if (paperReady) return true;
  if (typeof paper === 'undefined') return false;
  paper.setup(new paper.Size(1, 1));
  paperReady = true;
  return true;
}

function shapeToPaper(sh) {
  let p;
  const a = sh.attrs;
  switch (sh.type) {
    case 'rect':    p = new paper.Path(rectToPathData(a)); break;
    case 'ellipse': p = new paper.Path.Ellipse({ center: [a.cx, a.cy], radius: [a.rx, a.ry] }); break;
    case 'polygon':
    case 'star': {
      // Same corner rounding as render/export, else a rounded shape cuts with sharp corners.
      const pts = sh.type === 'star' ? starPoints(a) : polygonPoints(a);
      const radii = pts.map((_, i) => a.cornerRadii?.[i] ?? (sh.type === 'star'
        ? (i % 2 === 0 ? a.outerCornerR : a.innerCornerR) : a.cornerRadius) ?? 0);
      p = radii.some(r => r > 0)
        ? new paper.Path(roundedPolygonPath(pts, radii))
        : new paper.Path({ segments: pts.map(pt => [pt.x, pt.y]), closed: true });
      break;
    }
    case 'line':    p = new paper.Path({ segments: [[a.x1, a.y1], [a.x2, a.y2]], closed: false }); break;
    case 'path':    p = new paper.CompoundPath(a.corners ? applyPathCorners(a.d, a.corners) : a.d); break;
    default: return null;
  }
  if (sh.rotation) {
    const b = artboard.getShapeBBox(sh);
    p.rotate(sh.rotation, new paper.Point(b.x + b.w/2, b.y + b.h/2));
  }
  return p;
}

// Real outline of one shape (rotation and rounding baked in) as a paper item, or null
// (text, image, paper not loaded). Caller removes it.
export function outlineItem(sh) { return ensurePaper() ? shapeToPaper(sh) : null; }

// =============================================================================
// Add / Delete Anchor Point (+ and - tools in select.js). Geometry only: `d` and
// `corners` in, { d, corners, … } out, or null when the point isn't close enough.
// =============================================================================

// Subpaths as paper Paths. A last point within 0.01 of the first is the closing
// segment, not an extra anchor — same rule as anchorMap(), so indices agree.
function _loops(d) {
  const item = new paper.CompoundPath(d);
  for (const p of item.children) {
    const a = p.firstSegment, z = p.lastSegment;
    if (p.closed && p.segments.length > 2 && z.point.isClose(a.point, 0.01)) { a.handleIn = z.handleIn; z.remove(); }
  }
  return item;
}

function _nearest(item, pt) {
  let best = null;
  for (const p of item.children) {
    const loc = p.segments.length > 1 && p.getNearestLocation(pt);
    if (loc && (!best || loc.distance < best.distance)) best = loc;
  }
  return best;
}

// Index of a path's first anchor, counted across all loops.
const _anchorBase = path => {
  let n = 0;
  for (const p of path.parent.children) { if (p === path) return n; n += p.segments.length; }
  return n;
};

// Corner radii after anchor `at` was inserted (by = 1) or removed (by = -1).
function _shiftCorners(corners, at, by) {
  const out = {};
  for (const [k, r] of Object.entries(corners || {})) {
    const i = +k;
    if (by < 0 && i === at) continue;
    out[i >= at ? i + by : i] = r;
  }
  return Object.keys(out).length ? out : null;
}

// Put an anchor on the line at `pt` without changing the drawn shape. `gap` = too close
// to an existing anchor to count as a click on the line.
export function addAnchor(d, corners, pt, maxDist, gap) {
  if (!ensurePaper()) return null;
  const at = new paper.Point(pt.x, pt.y);
  let item = _loops(d), loc = _nearest(item, at);
  if (loc && corners && Object.keys(corners).length) {
    // Live corners are measured from their neighbours, so a point too close to one (or
    // on the round part itself) would change it. Turn the rounding into real curves then.
    const drawn = _loops(applyPathCorners(d, corners)), drawnLoc = _nearest(drawn, at);
    const base = _anchorBase(loc.path);
    const squeezed = [loc.curve.segment1, loc.curve.segment2].some(sg => {
      const r = Math.min(corners[base + sg.index] ?? 0, (sg.curve?.length ?? 0) / 2, (sg.previous?.curve?.length ?? 0) / 2);
      return r > 0 && sg.point.getDistance(loc.point) / 2 < r;
    });
    if (squeezed || !drawnLoc.point.isClose(loc.point, 0.05)) { item.remove(); item = drawn; loc = drawnLoc; corners = null; }
    else drawn.remove();
  }
  let out = null;
  if (loc && loc.distance <= maxDist
      && loc.point.getDistance(loc.curve.point1) > gap && loc.point.getDistance(loc.curve.point2) > gap) {
    const idx = _anchorBase(loc.path) + loc.curve.index + 1;
    loc.curve.divideAtTime(loc.time);
    out = { d: item.pathData, corners: _shiftCorners(corners, idx, 1), idx };
  }
  item.remove();
  return out;
}

// Remove the anchor at `pt` and join its neighbours, which keep their own handles.
// A loop left with a single point is dropped. d is '' when nothing is left.
export function removeAnchor(d, corners, pt, maxDist) {
  if (!ensurePaper()) return null;
  const at = new paper.Point(pt.x, pt.y), item = _loops(d);
  let hit = null, min = maxDist;
  for (const p of item.children) for (const sg of p.segments) {
    const dist = sg.point.getDistance(at);
    if (dist <= min && !(hit && dist === min)) { hit = sg; min = dist; }
  }
  let out = null;
  if (hit) {
    const path = hit.path, base = _anchorBase(path);
    const gone = path.segments.length <= 2 ? path.segments.map(sg => base + sg.index) : [base + hit.index];
    if (gone.length > 1 || path.segments.length === 1) path.remove(); else hit.remove();
    for (const i of gone.reverse()) corners = _shiftCorners(corners, i, -1);
    out = { d: item.children.length ? item.pathData : '', corners };
  }
  item.remove();
  return out;
}

// Boolean-op input: one paper PathItem per selected shape. Groups (and nested
// groups, e.g. expanded/ungrouped text) collapse to their combined geometry via
// collectPaperPaths, so unite/subtract/intersect work on them like any path.
function shapeToPaperItem(sh) {
  const parts = [];
  collectPaperPaths(sh, parts);
  if (!parts.length) return null;
  let acc = parts[0];
  for (let i = 1; i < parts.length; i++) {
    const next = acc.unite(parts[i]);
    acc.remove(); parts[i].remove();
    acc = next;
  }
  return acc;
}


// True overlap test: bbox reject, then boundary crossing, then containment. With no
// crossing, each loop lies fully inside or outside the other shape, so one point per
// loop decides. (Not the bbox center: that can fall in a hole, e.g. a square laid
// over a hole to fill it.)
function pairOverlaps(a, b) {
  if (!a.bounds.intersects(b.bounds)) return false;
  if (a.intersects(b)) return true; // boundaries cross
  return loopInside(a, b) || loopInside(b, a);
}
function loopInside(a, b) {
  return (a.children || [a]).some(loop => loop.firstSegment && b.contains(loop.firstSegment.point));
}
function anyPairOverlaps(paths) {
  for (let i = 0; i < paths.length; i++)
    for (let j = i + 1; j < paths.length; j++)
      if (pairOverlaps(paths[i], paths[j])) return true;
  return false;
}

function runOp(op) {
  if (!ensurePaper()) { toast('Path engine still loading…'); return; }
  const s = store.get();
  // Stacking order (back → front), not click order — like Illustrator.
  // allShapes() walks every depth, so shapes selected inside a group count too.
  const sel = store.allShapes().filter(sh => s.selection.includes(sh.id));
  if (sel.length < 2) { toast('Select 2+ shapes'); return; }

  const items = sel.map(shapeToPaperItem);
  const used = sel.filter((_, i) => items[i]);   // shapes that made a path, still back → front
  const paths = items.filter(Boolean);
  if (paths.length < 2) { toast('Shapes not compatible'); cleanup(paths); return; }

  // Require overlap: at least one pair must intersect or contain the other.
  if (!anyPairOverlaps(paths)) {
    toast('Shapes must overlap');
    cleanup(paths);
    return;
  }

  let result;
  try {
    if (op === 'unite') {
      result = paths.reduce((acc, p) => acc.unite(p));
    } else if (op === 'subtract') {
      result = paths[0];
      for (let i = 1; i < paths.length; i++) result = result.subtract(paths[i]);
    } else if (op === 'intersect') {
      result = paths.reduce((acc, p) => acc.intersect(p));
    }
  } catch (e) {
    console.error(e);
    toast('Operation failed');
    cleanup(paths);
    return;
  }

  const d = result?.pathData;
  cleanup(paths);
  if (result) result.remove();

  if (!d) { toast('No result'); return; }

  // Illustrator: Minus Front keeps the back shape's look and stack slot;
  // Unite / Intersect keep the front shape's.
  const keep = op === 'subtract' ? used[0] : used[used.length - 1];
  // Groups (outlined text, traced images) carry no look of their own — use the first leaf's.
  let look = keep;
  while (look.type === 'group' && look.children?.length) look = look.children[0];
  const selIds = new Set(s.selection);
  const id = uid('po');
  store.commit(st => {
    const out = {
      id, type: 'path',
      name: `${op[0].toUpperCase()+op.slice(1)} ${st.shapes.length - selIds.size + 1}`,
      attrs: { d, fillRule: 'evenodd' },
      fill: look.fill, stroke: look.stroke, strokeWidth: look.strokeWidth,
      processType: look.processType ?? 'free',
      visible: true, locked: false, rotation: 0,
    };
    // result takes keep's place in the stack (inside its group, if any); other originals removed
    const swap = arr => arr
      .map(sh => sh.id === keep.id ? out
        : sh.type === 'group' && sh.children ? { ...sh, children: swap(sh.children) } : sh)
      .filter(sh => sh.id === id || !selIds.has(sh.id));
    st.shapes = swap(st.shapes);
    st.selection = [id];
  }, 'pathop');
}

// =============================================================================
// Offset Path
// =============================================================================

// Count leaf (non-group) shapes — a proxy for offset cost (each leaf becomes one
// clipper polygon). Used to decide whether the job is heavy enough for a bar.
function countLeaves(sh) {
  if (sh.type === 'group') return (sh.children || []).reduce((n, c) => n + countLeaves(c), 0);
  return 1;
}

// Show the progress bar only above this many leaf paths — below it the op is
// instant and a bar would just flicker.
const OFFSET_PROGRESS_MIN = 40;

async function runOffset(amountIn) {
  if (!ensurePaper()) { toast('Path engine still loading…'); return; }
  const s = store.get();
  const sel = s.selection.map(id => s.shapes.find(x => x.id === id)).filter(Boolean);
  if (sel.length === 0) { toast('Select a shape first'); return; }

  const amount = amountIn * PX_PER_INCH;
  const targets = sel.filter(sh => sh.type !== 'text' && sh.type !== 'line' && sh.type !== 'image');

  const totalLeaves = targets.reduce((n, sh) => n + countLeaves(sh), 0);
  const heavy = totalLeaves >= OFFSET_PROGRESS_MIN;
  const pairs = [];

  if (heavy) {
    progress.show('Offset Path', { determinate: true, detail: 'Preparing geometry…' });
    await raf();
    let done = 0;
    // Flattening fills 0–88%. The blocking Clipper Execute() and the final
    // re-render are uncounted tail work — reserve the top 12% for them so the
    // bar doesn't sit at 100% while those run.
    const FLATTEN_MAX = 0.88;
    const report = (inc) => { done += inc; progress.update((done / totalLeaves) * FLATTEN_MAX, `Flattening paths · ${done} / ${totalLeaves}`); };
    // Right before the blocking Execute(): start a compositor crawl (93→99%)
    // that keeps moving while the thread is frozen, then paint a frame so it's
    // live before the lock-up. Long duration ≈ expect a slow op.
    const onFinishing = async () => { progress.crawl(0.93, 0.99, 'Computing offset outline…', 9000); await raf(); };
    for (const sh of targets) {
      const result = await _offsetShapeAsync(sh, amount, report, onFinishing);
      if (result) pairs.push({ source: sh, offset: result });
    }
  } else {
    for (const sh of targets) {
      const result = _offsetShape(sh, amount);
      if (result) pairs.push({ source: sh, offset: result });
    }
  }

  if (pairs.length === 0) {
    if (heavy) progress.hide();
    toast('Offset failed — check amount');
    return;
  }

  // Keep the same crawl running into the render — just swap the detail text
  // (update() would kill the crawl; setDetail() leaves it animating).
  if (heavy) { progress.setDetail('Drawing result…'); await raf(); }

  store.commit(st => {
    const newSel = [];
    // Offset is its own top-level layer, directly behind its source (Illustrator
    // order) — never grouped with it, so the outline can be picked on its own.
    for (const { source, offset } of pairs) {
      const idx = st.shapes.findIndex(sh => sh.id === source.id);
      st.shapes.splice(idx >= 0 ? idx : st.shapes.length, 0, offset);
      newSel.push(offset.id);
    }
    st.selection = newSel;
  }, 'offset-path');

  if (heavy) progress.done('Done');
}

function _offsetShape(sh, amount) {
  const a = sh.attrs;
  const id = uid('op');
  const base = {
    id, fill: 'none', stroke: '#000000', strokeWidth: 1,
    visible: true, locked: false, rotation: sh.rotation || 0,
  };

  // Analytical offset for rect and ellipse — preserves shape type and rotation
  if (sh.type === 'rect') {
    const x = a.x - amount, y = a.y - amount;
    const w = a.w + amount * 2, h = a.h + amount * 2;
    if (w <= 0 || h <= 0) return null;
    return { ...base, type: 'rect', name: 'Offset Rect', attrs: { x, y, w, h, rx: Math.max(0, (a.rx || 0) + amount) } };
  }

  if (sh.type === 'ellipse') {
    const rx = a.rx + amount, ry = a.ry + amount;
    if (rx <= 0 || ry <= 0) return null;
    return { ...base, type: 'ellipse', name: 'Offset Ellipse', attrs: { cx: a.cx, cy: a.cy, rx, ry } };
  }

  // group / polygon / path / star — use Clipper for robust offset with round joins.
  // Groups offset as one combined outline around all descendant geometry.
  const paperPaths = [];
  collectPaperPaths(sh, paperPaths);
  if (!paperPaths.length) { for (const p of paperPaths) p.remove(); return null; }
  const d = _clipperOffsetFromPaths(paperPaths, amount);
  if (!d) return null;
  return _offsetResult(base, d);
}

// Clipper returns an all-absolute-M compound d. For a cut each contour is an
// independent line the student must select on its own, so a multi-contour
// result becomes a group of single-contour paths (mirrors the etch-fill→cut
// contour-group scheme in properties.js). Single contour stays a bare path.
function _offsetResult(base, d) {
  const subs = d.split(/(?=M)/).map(s => s.trim()).filter(Boolean);
  if (subs.length <= 1) {
    return { ...base, type: 'path', name: 'Offset Path', rotation: 0, attrs: { d, fillRule: 'evenodd' } };
  }
  let n = 0;
  const children = subs.map(sd => ({
    id: uid('op'), type: 'path', name: `Offset Path ${++n}`,
    fill: base.fill, stroke: base.stroke, strokeWidth: base.strokeWidth,
    visible: true, locked: false, rotation: 0, attrs: { d: sd },
  }));
  return { id: uid('g'), type: 'group', name: 'Offset Path', children,
           visible: true, locked: false, rotation: 0 };
}

// Async twin of _offsetShape: same logic, but routes clipper work through the
// chunked/yielding path so the progress bar can repaint. `report(n)` is called
// with the number of leaf paths consumed.
async function _offsetShapeAsync(sh, amount, report, onFinishing) {
  const a = sh.attrs;
  const id = uid('op');
  const base = {
    id, fill: 'none', stroke: '#000000', strokeWidth: 1,
    visible: true, locked: false, rotation: sh.rotation || 0,
  };

  // Analytical shapes are instant — count them and return synchronously.
  if (sh.type === 'rect' || sh.type === 'ellipse') {
    report(1);
    return _offsetShape(sh, amount);
  }

  const paperPaths = [];
  collectPaperPaths(sh, paperPaths);
  if (!paperPaths.length) { for (const p of paperPaths) p.remove(); report(countLeaves(sh)); return null; }
  const d = await _clipperOffsetFromPathsAsync(paperPaths, amount, report, onFinishing);
  if (!d) return null;
  return _offsetResult(base, d);
}

// Recursively gather paper paths in world coords. Group children store absolute
// coords; group rotation is applied on top, around the group's bbox center.
function collectPaperPaths(sh, out) {
  if (sh.type === 'group') {
    const tmp = [];
    for (const child of sh.children || []) collectPaperPaths(child, tmp);
    if (sh.rotation) {
      const b = artboard.getShapeBBox(sh);
      const center = new paper.Point(b.x + b.w / 2, b.y + b.h / 2);
      for (const p of tmp) p.rotate(sh.rotation, center);
    }
    out.push(...tmp);
    return;
  }
  const p = shapeToPaper(sh); // applies sh.rotation around its own bbox center
  if (p) out.push(p);
}

const CLIPPER_SCALE = 1000;

// Flatten one paper path into a Clipper polygon (skips anything under 3 points).
function _addClipperPath(p, out) {
  p.flatten(0.25);
  const pts = p.segments.map(s => ({
    X: Math.round(s.point.x * CLIPPER_SCALE),
    Y: Math.round(s.point.y * CLIPPER_SCALE),
  }));
  if (pts.length >= 3) out.push(pts);
}

function _clipperToD(polys) {
  return polys.map(poly =>
    poly.map((p, i) => `${i === 0 ? 'M' : 'L'}${(p.X / CLIPPER_SCALE).toFixed(2)} ${(p.Y / CLIPPER_SCALE).toFixed(2)}`).join(' ') + ' Z'
  ).join(' ');
}

function _clipperOffsetFromPaths(paperPaths, amount) {
  if (!window.ClipperLib) { toast('Clipper not loaded yet — try again'); for (const p of paperPaths) p.remove(); return null; }

  const clipperPaths = [];
  const addPath = p => _addClipperPath(p, clipperPaths);

  for (const pp of paperPaths) {
    if (pp.children) {
      for (const child of pp.children) addPath(child);
    } else {
      addPath(pp);
    }
    pp.remove();
  }

  if (!clipperPaths.length) return null;

  const co = new ClipperLib.ClipperOffset(2, 0.5 * CLIPPER_SCALE);
  co.AddPaths(clipperPaths, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);

  const solution = new ClipperLib.Paths();
  co.Execute(solution, amount * CLIPPER_SCALE);

  if (!solution || !solution.length) return null;

  return _clipperToD(solution);
}

// Chunked twin of _clipperOffsetFromPaths. The flatten/convert loop is the heavy
// part for image-traced groups (hundreds of paths) — process it in batches,
// yielding to the event loop so the progress bar repaints. The final Execute()
// is one blocking call we can't subdivide; report it as the tail.
const OFFSET_CHUNK = 12;  // paths per yield

async function _clipperOffsetFromPathsAsync(paperPaths, amount, report, onFinishing) {
  if (!window.ClipperLib) { toast('Clipper not loaded yet — try again'); for (const p of paperPaths) p.remove(); return null; }

  const clipperPaths = [];
  const addPath = p => _addClipperPath(p, clipperPaths);

  let processed = 0;
  for (const pp of paperPaths) {
    if (pp.children) { for (const child of pp.children) addPath(child); }
    else addPath(pp);
    pp.remove();
    if (report) report(1);
    if (++processed % OFFSET_CHUNK === 0) await raf();
  }

  if (!clipperPaths.length) return null;

  if (onFinishing) await onFinishing();   // paint a frame before the blocking Execute

  const co = new ClipperLib.ClipperOffset(2, 0.5 * CLIPPER_SCALE);
  co.AddPaths(clipperPaths, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);

  const solution = new ClipperLib.Paths();
  co.Execute(solution, amount * CLIPPER_SCALE);

  if (!solution || !solution.length) return null;

  return _clipperToD(solution);
}

// =============================================================================
// Create Cutout — one Main Cut line around the outside of the whole selection
// =============================================================================

// Offset Path traces every edge, so a drawing gets blue lines inside it too.
// Cutout keeps only the silhouette: every contour is filled solid (holes too),
// unioned, and only the outermost edges are kept, offset by the Offset amount.
// Text counts as its glyph outlines; an image counts as its rectangle.
// ponytail: no progress bar; add the Offset Path one if big traces feel stuck.
async function runCutout(amountIn) {
  if (!ensurePaper()) { toast('Path engine still loading…'); return; }
  if (!window.ClipperLib) { toast('Clipper not loaded yet — try again'); return; }
  const sel = store.selectedShapes();
  if (!sel.length) { toast('Select a shape first'); return; }

  const paperPaths = [];
  for (const sh of sel) collectPaperPaths(_imagesToRects(await outlineText(sh) || sh), paperPaths);
  const polys = [];
  for (const pp of paperPaths) {
    for (const p of pp.children || [pp]) _addClipperPath(p, polys);
    pp.remove();
  }
  // Every contour clockwise, so NonZero fills holes instead of cutting them.
  for (const poly of polys) if (!ClipperLib.Clipper.Orientation(poly)) poly.reverse();

  const c = new ClipperLib.Clipper();
  c.AddPaths(polys, ClipperLib.PolyType.ptSubject, true);
  const tree = new ClipperLib.PolyTree();
  c.Execute(ClipperLib.ClipType.ctUnion, tree, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  // Top-level contours only: gaps enclosed between separate shapes are dropped.
  const outers = tree.Childs().map(n => n.Contour());

  const co = new ClipperLib.ClipperOffset(2, 0.5 * CLIPPER_SCALE);
  co.AddPaths(outers, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
  const out = new ClipperLib.PolyTree();
  co.Execute(out, amountIn * PX_PER_INCH * CLIPPER_SCALE);
  const contours = out.Childs().map(n => n.Contour());
  if (!contours.length) { toast('Cutout failed — check amount'); return; }

  const look = { fill: 'none', stroke: '#0000FF', strokeWidth: 1, processType: 'mainCut',
                 visible: true, locked: false, rotation: 0 };
  const paths = contours.map((poly, i) => ({ ...look, id: uid('op'), type: 'path',
    name: contours.length > 1 ? `Cutout ${i + 1}` : 'Cutout', attrs: { d: _clipperToD([poly]) } }));
  const result = paths.length === 1 ? paths[0]
    : { ...look, id: uid('g'), type: 'group', name: 'Cutout', children: paths };

  store.commit(st => {
    // Behind the bottom-most selected shape, like an offset.
    const idx = Math.min(...sel.map(sh => st.shapes.findIndex(x => x.id === sh.id)).filter(i => i >= 0));
    st.shapes.splice(Number.isFinite(idx) ? idx : 0, 0, result);
    st.selection = [result.id];
  }, 'create-cutout');
}

// Throwaway copy for Cutout only: each image becomes a rect of its frame (rotation kept).
function _imagesToRects(sh) {
  if (sh.type === 'image') { const { x, y, w, h } = sh.attrs; return { ...sh, type: 'rect', attrs: { x, y, w, h } }; }
  if (sh.type === 'group') return { ...sh, children: sh.children.map(_imagesToRects) };
  return sh;
}

function cleanup(paths) { for (const p of paths) p.remove(); }


// Wire pathfinder buttons
document.querySelectorAll('.pf').forEach(b => {
  b.onclick = () => runOp(b.dataset.op);
});

// Show Pathfinder only with 2+ selected (same protocol as Align panel)
const pfPanel = document.getElementById('pathfinder-panel');
function _syncPathfinder() {
  const n = store.selectedShapes().length;
  pfPanel.style.display = n >= 2 ? '' : 'none';
  if (n >= 2) pfPanel.classList.remove('collapsed');
}
store.subscribe(_syncPathfinder);
_syncPathfinder();

// Path (Offset / Cutout) shows with any selection; the context dock lifts it out.
const pathPanel = document.getElementById('path-panel');
const _syncPath = () => { pathPanel.style.display = store.get().selection.length ? '' : 'none'; };
store.subscribe(_syncPath);
_syncPath();

// Wire offset apply button
document.getElementById('offset-apply').addEventListener('click', () => {
  const amountIn = parseFloat(document.getElementById('offset-amount').value) || 0;
  runOffset(amountIn);
});
document.getElementById('cutout-apply').addEventListener('click', () => {
  runCutout(parseFloat(document.getElementById('offset-amount').value) || 0);
});

export const pathops = { runOp, runOffset, runCutout };
export { shapeToPaper };
