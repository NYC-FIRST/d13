// =============================================================================
// shapebuilder.js — Shape Builder: hover/drag regions to merge shapes
// =============================================================================
import { store } from './state.js';
import { tools } from './tools.js';
import { artboard } from './artboard.js';
import { svgNS, setAttrs, uid } from './utils.js';
import { shapeToPaper } from './pathops.js';

let _ready = false;
let _sbOverlay = null;
let _dragging = false;
let _touched = new Set(); // shape IDs accumulated during drag

// ---- Paper.js helpers ----

function ensurePaper() {
  if (_ready) return true;
  if (typeof paper === 'undefined') return false;
  if (!paper.project) paper.setup(new paper.Size(1, 1));
  _ready = true;
  return true;
}


// Every buildable shape in paint order, groups flattened (any depth). Each leaf
// keeps its ancestors' rotations so its geometry lands where it's drawn.
function leaves() {
  const out = [];
  const walk = (arr, rots) => {
    for (const sh of arr) {
      if (sh.visible === false || sh.locked) continue;
      if (sh.type === 'group') {
        const r = sh.rotation ? (() => { const b = artboard.getShapeBBox(sh); return [{ deg: sh.rotation, cx: b.x + b.w / 2, cy: b.y + b.h / 2 }]; })() : [];
        walk(sh.children || [], [...r, ...rots]); // inner group rotates first
      } else if (sh.type !== 'line' && sh.type !== 'text' && sh.type !== 'image') {
        out.push({ sh, rots });
      }
    }
  };
  walk(store.get().shapes, []);
  return out;
}

function toPaper(leaf) {
  const p = shapeToPaper(leaf.sh); // own rotation applied
  if (p) for (const r of leaf.rots) p.rotate(r.deg, new paper.Point(r.cx, r.cy));
  return p;
}

function isOpenPaper(pp) {
  if (pp instanceof paper.CompoundPath) return pp.children.some(c => !c.closed);
  return !pp.closed;
}

// Returns a clone with all subpaths closed (endpoints connected by straight line)
function closedClone(pp) {
  const clone = pp.clone();
  if (clone instanceof paper.CompoundPath) {
    clone.children.forEach(c => { c.closed = true; });
  } else {
    clone.closed = true;
  }
  return clone;
}

// All paper objects are created & removed inside this function.
// Returns { shapeIds, pathData, isIntersection, hasOpenPath } | null
function regionAt(x, y) {
  if (!ensurePaper()) return null;
  const { viewport } = store.get();
  const pt = new paper.Point(x, y);
  // ~8 screen pixels in SVG space
  const hitRadius = 8 / (viewport.zoom || 1);
  const hits = [];

  for (const leaf of leaves()) {
    const pp = toPaper(leaf);
    if (!pp) continue;
    let hit;
    if (isOpenPaper(pp)) {
      const nearest = pp.getNearestPoint(pt);
      hit = nearest && pt.getDistance(nearest) <= hitRadius;
    } else {
      hit = pp.contains(pt);
    }
    pp.remove();
    if (hit) hits.push(leaf);
  }

  if (!hits.length) return null;

  const anyOpen = hits.some(leaf => {
    const pp = toPaper(leaf);
    const open = isOpenPaper(pp);
    pp.remove();
    return open;
  });

  if (hits.length === 1) {
    const pp = toPaper(hits[0]);
    // For open paths, preview the closed implicit region
    const preview = anyOpen ? closedClone(pp) : pp;
    const pathData = preview?.pathData ?? null;
    if (anyOpen) { preview?.remove(); pp?.remove(); } else { pp?.remove(); }
    return { shapeIds: [hits[0].sh.id], pathData, isIntersection: false, hasOpenPath: anyOpen };
  }

  // Multiple shapes — for preview, close any open paths before intersecting
  const pps = hits.map(leaf => {
    const pp = toPaper(leaf);
    if (!pp) return null;
    if (isOpenPaper(pp)) { const c = closedClone(pp); pp.remove(); return c; }
    return pp;
  }).filter(Boolean);

  let acc = pps[0];
  for (let i = 1; i < pps.length; i++) {
    const next = acc.intersect(pps[i]);
    acc.remove(); pps[i].remove();
    acc = next;
  }
  const pathData = acc?.pathData || null;
  acc?.remove();

  if (!pathData) {
    const top = hits[hits.length - 1];
    const pp = toPaper(top);
    const preview = isOpenPaper(pp) ? closedClone(pp) : pp;
    const pd = preview?.pathData ?? null;
    if (isOpenPaper(pp)) { preview?.remove(); pp?.remove(); } else { pp?.remove(); }
    return { shapeIds: [top.sh.id], pathData: pd, isIntersection: false, hasOpenPath: anyOpen };
  }

  return { shapeIds: hits.map(l => l.sh.id), pathData, isIntersection: true, hasOpenPath: anyOpen };
}

// ---- SVG overlay ----

function sbOverlay() {
  if (_sbOverlay) return _sbOverlay;
  _sbOverlay = svgNS('g');
  _sbOverlay.id = 'sb-overlay';
  document.getElementById('artboard').appendChild(_sbOverlay);
  return _sbOverlay;
}

function clearOverlay() {
  const o = sbOverlay();
  while (o.firstChild) o.removeChild(o.firstChild);
}

function showRegion(region, variant) {
  if (!region?.pathData) return;
  const isDrag = variant === 'drag';
  const attrs = {
    d: region.pathData,
    fill:   isDrag ? 'rgba(37,99,235,0.18)'  : 'rgba(140,140,140,0.26)',
    stroke: isDrag ? 'rgba(37,99,235,0.80)'  : (region.isIntersection ? 'rgba(37,99,235,0.48)' : 'rgba(80,80,80,0.38)'),
    'stroke-width': isDrag ? 1.5 : 1,
    'vector-effect': 'non-scaling-stroke',
    'pointer-events': 'none',
  };
  // Dashed implied edge for regions that include open paths
  if (region.hasOpenPath && !isDrag) attrs['stroke-dasharray'] = '4 3';
  const el = svgNS('path');
  setAttrs(el, attrs);
  sbOverlay().appendChild(el);
}

// During drag, show all accumulated shapes with blue tint
function renderDragState() {
  clearOverlay();
  for (const id of _touched) {
    const node = artboard.getShapeNode(id);
    const el = node?.children[1]; // actual shape element (children[0]=catcher, [1]=shape, [2]=hover-hl)
    if (!el) continue;
    const clone = el.cloneNode(true);
    // Rotation lives on the parent node's transform, not the shape element
    const rot = node.getAttribute('transform');
    if (rot) clone.setAttribute('transform', rot);
    setAttrs(clone, {
      fill:   'rgba(37,99,235,0.18)',
      stroke: 'rgba(37,99,235,0.78)',
      'stroke-width': 1.5,
      'vector-effect': 'non-scaling-stroke',
      'pointer-events': 'none',
    });
    sbOverlay().appendChild(clone);
  }
}

// ---- Merge ----


function mergeShapes(ids) {
  if (!ensurePaper()) return;
  const all = leaves();
  const sel = all.filter(l => ids.has(l.sh.id)); // paint order, last = topmost
  if (!sel.length) return;

  if (sel.length === 1) {
    store.commit(st => { st.selection = [sel[0].sh.id]; }, 'sb-select');
    return;
  }

  const pps = sel.map(leaf => {
    const pp = toPaper(leaf);
    if (!pp) return null;
    if (isOpenPaper(pp)) { const c = closedClone(pp); pp.remove(); return c; }
    return pp;
  }).filter(Boolean);
  if (pps.length < 2) { pps.forEach(p => p.remove()); return; }

  let result;
  try {
    result = pps.reduce((acc, p) => acc.unite(p));
  } catch (e) {
    pps.forEach(p => p.remove());
    console.error('Shape builder merge failed', e);
    return;
  }

  const d = result?.pathData;
  pps.forEach(p => p.remove());
  result?.remove();
  if (!d) return;

  // Inherit appearance from topmost (highest z-order) shape
  const topmost = sel[sel.length - 1].sh;

  const newId = uid('sb');
  store.commit(st => {
    // Sources can sit inside groups: drop them there, and drop groups left empty.
    // ponytail: the merged path always goes to the top level (world coords), even
    // when every source shared one group; insert into that group if kids ask.
    const prune = arr => arr.filter(sh => !ids.has(sh.id)).filter(sh => {
      if (sh.type !== 'group') return true;
      sh.children = prune(sh.children || []);
      return sh.children.length > 0;
    });
    st.shapes = prune(st.shapes);
    st.shapes.push({
      id: newId, type: 'path',
      name: `Shape ${st.shapes.length + 1}`,
      attrs: { d },
      fill: topmost.fill, stroke: topmost.stroke, strokeWidth: topmost.strokeWidth,
      visible: true, locked: false, rotation: 0,
    });
    st.selection = [newId];
  }, 'shapebuilder');
}

// ---- Tool registration ----

tools.register('shapebuilder', {
  onActivate()   { _dragging = false; _touched = new Set(); clearOverlay(); },
  onDeactivate() { _dragging = false; _touched = new Set(); clearOverlay(); },

  onHover({ raw }) {
    const r = regionAt(raw.x, raw.y);
    clearOverlay();
    if (r) showRegion(r, 'hover');
  },

  onDown({ raw }) {
    _dragging = true;
    _touched = new Set();
    const r = regionAt(raw.x, raw.y);
    if (r) r.shapeIds.forEach(id => _touched.add(id));
    renderDragState();
  },

  onMove({ raw }) {
    if (!_dragging) return;
    const r = regionAt(raw.x, raw.y);
    if (r) {
      let changed = false;
      r.shapeIds.forEach(id => { if (!_touched.has(id)) { _touched.add(id); changed = true; } });
      if (changed) renderDragState();
    }
  },

  onUp({ raw }) {
    _dragging = false;
    clearOverlay();
    if (_touched.size) mergeShapes(_touched);
    _touched = new Set();
    // Restore hover highlight after merge re-renders shapes
    requestAnimationFrame(() => {
      const r = regionAt(raw.x, raw.y);
      if (r) showRegion(r, 'hover');
    });
  },
});
