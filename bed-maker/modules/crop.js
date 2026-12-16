// crop.js — manual crop of the selected part: drag edge/corner handles, then
// Apply (Enter) or Cancel (Esc). The geometry change itself is import.js cropPiece().
// The overlay takes the piece's own CSS box + transform, so the crop rect lives in
// the part's unrotated space; only pointer deltas need un-rotating.

import { state, subscribe, getPiece, inToPx } from './state.js';
import { cropPiece } from './import.js';

const MIN_IN = 0.1;   // smallest crop, placed size
const HANDLES = [[-1,-1],[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0]];
const $ = id => document.getElementById(id);

let active = null;    // { id, r: {x0,y0,x1,y1} as 0..1 of the box, overlay, rects }
export const isCropping = () => !!active;

function showPanel(on) {
  $('crop-start').hidden = on;
  $('crop-actions').hidden = !on;
}

// Piece-local vector <-> bed vector, for rotate(rot) scaleY(±1).
function toBed(p, x, y) {
  const a = (p.rot || 0) * Math.PI / 180, yy = p.flipY ? -y : y;
  return [x * Math.cos(a) - yy * Math.sin(a), x * Math.sin(a) + yy * Math.cos(a)];
}
function toLocal(p, x, y) {
  const a = (p.rot || 0) * Math.PI / 180;
  const ly = -x * Math.sin(a) + y * Math.cos(a);
  return [x * Math.cos(a) + y * Math.sin(a), p.flipY ? -ly : ly];
}

function draw() {
  const { r, rects } = active;
  for (const el of rects) {
    el.style.left = r.x0 * 100 + '%';
    el.style.top = r.y0 * 100 + '%';
    el.style.width = (r.x1 - r.x0) * 100 + '%';
    el.style.height = (r.y1 - r.y0) * 100 + '%';
  }
}

function makeHandle(p, hx, hy, w, h) {
  const el = document.createElement('div');
  el.className = 'crop-handle';
  el.style.left = (hx + 1) * 50 + '%';
  el.style.top = (hy + 1) * 50 + '%';
  const [bx, by] = toBed(p, hx, hy).map(Math.round);   // cursor as seen on screen
  el.style.cursor = !by ? 'ew-resize' : !bx ? 'ns-resize' : bx * by > 0 ? 'nwse-resize' : 'nesw-resize';

  let from = null;
  el.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.stopPropagation();   // not a canvas pan
    el.setPointerCapture(e.pointerId);
    from = { x: e.clientX, y: e.clientY, r: { ...active.r } };
  });
  el.addEventListener('pointermove', e => {
    if (!from || !active) return;
    const z = state.viewport.zoom;
    const [lx, ly] = toLocal(p, (e.clientX - from.x) / z, (e.clientY - from.y) / z);
    const r = active.r, minX = Math.min(1, inToPx(MIN_IN) / w), minY = Math.min(1, inToPx(MIN_IN) / h);
    if (hx < 0) r.x0 = Math.max(0, Math.min(r.x1 - minX, from.r.x0 + lx / w));
    if (hx > 0) r.x1 = Math.min(1, Math.max(r.x0 + minX, from.r.x1 + lx / w));
    if (hy < 0) r.y0 = Math.max(0, Math.min(r.y1 - minY, from.r.y0 + ly / h));
    if (hy > 0) r.y1 = Math.min(1, Math.max(r.y0 + minY, from.r.y1 + ly / h));
    draw();
  });
  const end = () => { from = null; };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  return el;
}

function start() {
  const p = getPiece(state.selection);
  if (!p || active) return;
  const w = inToPx(p.natWIn * p.scale), h = inToPx(p.natHIn * p.scale);
  const div = cls => Object.assign(document.createElement('div'), { className: cls });

  const overlay = div('crop-overlay'), shade = div('crop-shade'), hole = div('crop-hole'), rect = div('crop-rect');
  Object.assign(overlay.style, {
    left: inToPx(p.xIn) + 'px', top: inToPx(p.yIn) + 'px', width: w + 'px', height: h + 'px',
    transform: `rotate(${p.rot || 0}deg) scaleY(${p.flipY ? -1 : 1})`,
  });
  shade.append(hole);
  rect.append(...HANDLES.map(([hx, hy]) => makeHandle(p, hx, hy, w, h)));
  overlay.append(shade, rect);
  $('bed').append(overlay);

  active = { id: p.id, r: { x0: 0, y0: 0, x1: 1, y1: 1 }, overlay, rects: [hole, rect] };
  draw();
  showPanel(true);
}

function stop() {
  if (!active) return;
  active.overlay.remove();
  active = null;
  showPanel(false);
}

function apply() {
  if (!active) return;
  const { id, r } = active;
  stop();
  if (r.x0 > 0 || r.y0 > 0 || r.x1 < 1 || r.y1 < 1) cropPiece(id, r);
}

export function initCrop() {
  $('sel-crop').addEventListener('click', start);
  $('crop-cancel').addEventListener('click', stop);
  $('crop-apply').addEventListener('click', apply);
  // Capture: Enter/Esc belong to the crop while it is open.
  window.addEventListener('keydown', e => {
    if (!active || (e.key !== 'Enter' && e.key !== 'Escape')) return;
    e.preventDefault(); e.stopPropagation();
    if (e.key === 'Enter') apply(); else stop();
  }, true);
  // Panning and zooming don't render(), so any render means the board changed
  // (undo, delete, rotate, arrange…) and the overlay may be stale: close it.
  subscribe(stop);
}
