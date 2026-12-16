// import.js — bring SVG files onto the bed via file-picker + drag-drop.
// Each file → parse → clean junk → crop to content → rasterize → push a Piece.

import { state, render, pxToIn, getPiece } from './state.js';
import { svgToDataURL } from './raster.js';
import { arrange } from './arrange.js';

const NS = 'http://www.w3.org/2000/svg';
let _seq = 0;
const uid = () => `p${++_seq}`;

// Parse an SVG length ("12.0000in", "96px", "3.5", "72pt"...) to px @96/in.
function parseSVGDim(v) {
  if (!v) return null;
  const m = String(v).trim().match(/^([-\d.]+)\s*([a-z%]*)$/i);
  if (!m) return null;
  const n = parseFloat(m[1]);
  if (!isFinite(n)) return null;
  switch (m[2].toLowerCase()) {
    case 'in': return n * 96;
    case 'pt': return n * 96 / 72;
    case 'pc': return n * 16;
    case 'cm': return n * 96 / 2.54;
    case 'mm': return n * 96 / 25.4;
    case '':
    case 'px': return n;
    default:   return null;
  }
}

// ---- content cleaning (A1) ----
// Students who tap the text tool without typing leave empty <text> anchors at
// stray coordinates; getBBox counts those points and balloons the crop box.
// Strip anything that paints nothing so it inflates neither the size nor the cut.

const GRAPHIC = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polygon', 'polyline']);

function styleVal(el, prop) {
  const inline = el.style && el.style[prop];
  return (inline || el.getAttribute(prop) || '').trim().toLowerCase();
}
function isHidden(el) {
  return styleVal(el, 'display') === 'none' || styleVal(el, 'visibility') === 'hidden';
}
function isEmptyText(el) {
  return el.tagName.toLowerCase() === 'text' && !el.textContent.trim();
}
// aggressive-only: a graphic with fill:none AND no stroke paints nothing.
function isNoPaint(el) {
  if (!GRAPHIC.has(el.tagName.toLowerCase())) return false;
  const fill = styleVal(el, 'fill');
  const stroke = styleVal(el, 'stroke');
  const fillNone = fill === 'none' || fill === 'transparent';
  const strokeNone = stroke === '' || stroke === 'none' || stroke === 'transparent';
  return fillNone && strokeNone;
}

function cleanTree(el, aggressive) {
  for (const child of [...el.children]) {
    if (isHidden(child) || isEmptyText(child) || (aggressive && isNoPaint(child))) {
      child.remove();
      continue;
    }
    cleanTree(child, aggressive);
    // a group emptied by cleaning contributes nothing
    if (child.tagName.toLowerCase() === 'g' && child.children.length === 0) child.remove();
  }
}

// Clean a set of nodes off-screen, then measure the tight content bbox. Measured
// once on the wrapping <g> so descendant transforms are honored — a per-element
// union would use each element's LOCAL box and ignore its own transform, shifting
// transformed groups out of the crop and clipping them. Empty/invisible strays
// (A1/A2) are handled by cleanTree above, not by skipping boxes here.
// Returns { bbox, innerSVG } — innerSVG is the cleaned markup for display + export.
function fitContent(childNodes, aggressive) {
  const svg = document.createElementNS(NS, 'svg');
  svg.style.cssText = 'position:absolute;left:-99999px;top:-99999px;visibility:hidden';
  const g = document.createElementNS(NS, 'g');
  for (const node of childNodes) g.appendChild(document.importNode(node, true));
  svg.appendChild(g);
  document.body.appendChild(svg);

  cleanTree(g, aggressive);

  let bb = null;
  try {
    const b = g.getBBox();
    if (b && isFinite(b.width) && isFinite(b.height) && b.width > 0 && b.height > 0) {
      const pad = 1; // ~half of a 1pt stroke, which getBBox excludes
      bb = { x: b.x - pad, y: b.y - pad, w: b.width + 2 * pad, h: b.height + 2 * pad };
    }
  } catch { /* no renderable content — caller falls back to declared size */ }

  const innerSVG = g.innerHTML;
  svg.remove();
  return { bbox: bb, innerSVG };
}

function canonicalSVG(viewBox, natWIn, natHIn, innerSVG) {
  return `<svg xmlns="${NS}" xmlns:xlink="http://www.w3.org/1999/xlink"` +
    ` viewBox="${viewBox}" width="${natWIn.toFixed(4)}in" height="${natHIn.toFixed(4)}in">${innerSVG}</svg>`;
}

function parseInner(innerSVG) {
  const doc = new DOMParser().parseFromString(`<svg xmlns="${NS}" xmlns:xlink="http://www.w3.org/1999/xlink">${innerSVG}</svg>`, 'image/svg+xml');
  return doc.documentElement.childNodes;
}

function applyFit(p, fit) {
  const bb = fit.bbox;
  p.innerSVG = fit.innerSVG;
  if (bb) {
    // bb is in viewBox units, which aren't always px: Illustrator writes points (72/in).
    // The piece's current size ÷ viewBox gives px per unit.
    const [, , vw, vh] = p.viewBox.split(/[\s,]+/).map(Number);
    const k = Math.min(p.natWpx / vw, p.natHpx / vh) || 1;
    p.viewBox = `${bb.x} ${bb.y} ${bb.w} ${bb.h}`;
    p.natWpx = bb.w * k; p.natHpx = bb.h * k;
  }
  p.natWIn = pxToIn(p.natWpx);
  p.natHIn = pxToIn(p.natHpx);
  p.svgText = canonicalSVG(p.viewBox, p.natWIn, p.natHIn, p.innerSVG);
}

function makePiece(svgText, filename) {
  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  if (doc.querySelector('parsererror')) return null;
  const root = doc.documentElement;
  if (root.tagName.toLowerCase() !== 'svg') return null;

  // Declared size + viewBox as the fallback if content can't be measured.
  const vb = (root.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  const declW = parseSVGDim(root.getAttribute('width'))  || (vb[2] ? vb[2] * (96 / 72) : 0) || 96;
  const declH = parseSVGDim(root.getAttribute('height')) || (vb[3] ? vb[3] * (96 / 72) : 0) || 96;
  const declVB = (vb.length === 4 && vb.every(isFinite)) ? vb.join(' ') : `0 0 ${declW} ${declH}`;

  const p = {
    id: uid(),
    name: filename ? filename.replace(/\.svg$/i, '') : 'part',
    innerSVG: root.innerHTML,
    viewBox: declVB,
    natWpx: declW, natHpx: declH, natWIn: pxToIn(declW), natHIn: pxToIn(declH),
    svgText, scale: 1, xIn: 0, yIn: 0, flipY: false, rot: 0, href: null,
  };
  applyFit(p, fitContent(root.childNodes, false)); // A1+A2 conservative clean
  return p;
}

async function raster(p) { p.href = await svgToDataURL(p.svgText, p.natWIn, p.natHIn); }

async function addFiles(fileList) {
  const files = [...fileList].filter(f => /\.svg$/i.test(f.name) || f.type === 'image/svg+xml');
  if (!files.length) return;
  const added = [];
  for (const file of files) {
    const piece = makePiece(await file.text(), file.name);
    if (!piece) continue;
    await raster(piece);
    added.push(piece);
  }
  if (!added.length) return;
  state.pieces.push(...added);   // all at once, so one import = one undo step
  arrange();
}

// M1 — teacher-triggered aggressive re-trim of one piece (also drops no-paint
// graphics, not just empties). Escape hatch for strays the safe pass leaves.
export async function retrimPiece(id) {
  const p = getPiece(id);
  if (!p) return;
  const fit = fitContent(parseInner(p.innerSVG), true);
  if (!fit.bbox) return;
  if (p.clip) {   // hand-cropped: trimming must not bring cropped-off art back
    const [vx, vy, vw, vh] = p.viewBox.split(/[\s,]+/).map(Number), b = fit.bbox;
    const x = Math.max(b.x, vx), y = Math.max(b.y, vy);
    const w = Math.min(b.x + b.w, vx + vw) - x, h = Math.min(b.y + b.h, vy + vh) - y;
    if (w <= 0 || h <= 0) return;
    fit.bbox = { x, y, w, h };
  }
  // Work on a copy: the board must not be half-trimmed while raster() is pending,
  // and an undo meanwhile replaces the piece object.
  const trimmed = { ...p };
  applyFit(trimmed, fit);
  await raster(trimmed);
  const live = getPiece(id);
  if (!live) return;
  const { innerSVG, viewBox, natWpx, natHpx, natWIn, natHIn, svgText, href } = trimmed;
  Object.assign(live, { innerSVG, viewBox, natWpx, natHpx, natWIn, natHIn, svgText, href });
  render();
}

// ---- manual crop (handles live in crop.js) ----

// Delete artwork lying wholly outside box (viewBox units) so the laser never sees
// it. clip = something still crosses the edge and has to be masked on export.
const NOT_DRAWN = 'defs, clipPath, mask, symbol, marker, pattern';
function dropOutside(innerSVG, box) {
  const svg = document.createElementNS(NS, 'svg');
  svg.style.cssText = 'position:absolute;left:-99999px;top:-99999px;visibility:hidden';
  const g = document.createElementNS(NS, 'g');
  for (const node of parseInner(innerSVG)) g.appendChild(document.importNode(node, true));
  svg.appendChild(g);
  document.body.appendChild(svg);

  const toRoot = g.getScreenCTM().inverse();
  const eps = 0.01;
  let clip = false;
  for (const el of [...g.querySelectorAll([...GRAPHIC, 'text', 'image', 'use'].join(','))]) {
    if (el.closest(NOT_DRAWN)) continue;
    const b = el.getBBox(), m = toRoot.multiply(el.getScreenCTM());
    const pts = [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]]
      .map(([x, y]) => new DOMPoint(x, y).matrixTransform(m));
    const xs = pts.map(q => q.x), ys = pts.map(q => q.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    if (x1 < box.x || x0 > box.x + box.w || y1 < box.y || y0 > box.y + box.h) el.remove();
    else if (x0 < box.x - eps || y0 < box.y - eps || x1 > box.x + box.w + eps || y1 > box.y + box.h + eps) clip = true;
  }
  const out = g.innerHTML;
  svg.remove();
  return { innerSVG: out, clip };
}

// Crop to r = {x0,y0,x1,y1}, fractions of the piece's own box. Scale is kept and
// the remaining art stays exactly where it was on the bed.
export async function cropPiece(id, r) {
  const p = getPiece(id);
  if (!p) return;
  const before = p.svgText;
  const [vx, vy, vw, vh] = p.viewBox.split(/[\s,]+/).map(Number);
  const fw = r.x1 - r.x0, fh = r.y1 - r.y0;
  const box = { x: vx + r.x0 * vw, y: vy + r.y0 * vh, w: fw * vw, h: fh * vh };
  const { innerSVG, clip } = dropOutside(p.innerSVG, box);

  const natWpx = p.natWpx * fw, natHpx = p.natHpx * fh;
  const natWIn = pxToIn(natWpx), natHIn = pxToIn(natHpx);
  const viewBox = `${box.x} ${box.y} ${box.w} ${box.h}`;
  const next = { innerSVG, clip, viewBox, natWpx, natHpx, natWIn, natHIn,
    svgText: canonicalSVG(viewBox, natWIn, natHIn, innerSVG) };
  next.href = await svgToDataURL(next.svgText, natWIn, natHIn);

  const live = getPiece(id);
  if (!live || live.svgText !== before) return;   // changed meanwhile
  // Rotation pivots on the box center, so move the center by the rotated offset.
  const w = live.natWIn * live.scale, h = live.natHIn * live.scale;
  const ox = ((r.x0 + r.x1) / 2 - 0.5) * w, oy = ((r.y0 + r.y1) / 2 - 0.5) * h * (live.flipY ? -1 : 1);
  const a = (live.rot || 0) * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
  const cx = live.xIn + w / 2 + ox * cos - oy * sin, cy = live.yIn + h / 2 + ox * sin + oy * cos;
  Object.assign(live, next, { xIn: cx - w * fw / 2, yIn: cy - h * fh / 2 });
  render();
}

export function initImport() {
  const input = document.getElementById('file-input');
  input.addEventListener('change', () => { addFiles(input.files); input.value = ''; });

  const stop = e => { e.preventDefault(); e.stopPropagation(); };
  const stage = document.getElementById('workspace');
  ['dragenter', 'dragover'].forEach(ev => stage.addEventListener(ev, e => {
    stop(e); stage.classList.add('drag-over');
  }));
  ['dragleave', 'drop'].forEach(ev => stage.addEventListener(ev, e => {
    stop(e); if (ev === 'dragleave' && e.target !== stage) return;
    stage.classList.remove('drag-over');
  }));
  stage.addEventListener('drop', e => { stop(e); addFiles(e.dataTransfer.files); });

  // Empty board: click anywhere on the canvas to open the file picker.
  document.getElementById('canvas-area').addEventListener('click', () => {
    if (!state.pieces.length) input.click();
  });
}
