// =============================================================================
// image-etch-panel.js — Raster Etch inspector controls + bake pipeline.
//
// Owns the #appearance-image-etch panel: syncs controls from the selected
// image's attrs.etch, commits edits, and bakes the processed pixels into
// attrs.etchHref. (properties.js owns only the panel's show/hide.)
//
// Interaction model (confirmed with user):
//   slider `input`  (dragging) → fast low-res live preview on the canvas DOM
//   slider `change` (release)  → commit params; full-res bake → attrs.etchHref
// A signature watcher also re-bakes after undo/redo/load.
// =============================================================================
import { store } from './state.js';
import { toast } from './toast.js';
import { artboard } from './artboard.js';
import { uid } from './utils.js';
import { mulMat, applyMatrixToD } from './expand-svg.js';
import { DEFAULT_ETCH, processEtchImage, processEtchPreview, loadImage, loadGray } from './image-filters.js';
import { mountEtchControls } from './etch-controls.js';
import { autoParams, scanEraser } from './scan-process.js';

const $ = id => document.getElementById(id);
const sig = p => JSON.stringify(p);

// Controls are generated from the shared list in etch-controls.js.
const controls = mountEtchControls($('appearance-image-etch'), {
  onInput: p => { _interacting = true; const sh = selectedEtchImage(); if (sh) livePreview(sh, p); },
  onChange: p => { _interacting = false; commitParams(p); },
  onAuto: autoTune,
});

// -------- Selected image helpers --------
function selectedEtchImage() {
  const s = store.get();
  if (s.selection.length !== 1) return null;
  const sh = store.findShape(s.selection[0]);
  return (sh && sh.type === 'image' && sh.processType === 'etch' && sh.attrs.etch) ? sh : null;
}

// -------- Baking --------
let _previewTimer = null;
let _bakeTimer = null;
let _previewToken = 0;

// Fast low-res preview straight to the live <image> DOM node — no state change.
function livePreview(sh, params) {
  clearTimeout(_previewTimer);
  const token = ++_previewToken;
  _previewTimer = setTimeout(() => {
    processEtchPreview(sh.attrs.href, params, 320, scanEraser(sh.attrs.scan)).then(url => {
      if (token !== _previewToken) return;            // a newer drag superseded this
      const node = artboard.getShapeNode(sh.id);
      const im = node?.querySelector('image');
      if (im) { im.setAttribute('href', url); im.setAttributeNS('http://www.w3.org/1999/xlink', 'href', url); }
    }).catch(() => {});
  }, 30);
}

// Full-res bake → attrs.etchHref (+ cached signature). Patched without history.
function bakeFull(id) {
  const sh = store.findShape(id);
  if (!sh || sh.type !== 'image' || !sh.attrs.etch) return;
  const params = { ...sh.attrs.etch };
  const s = sig(params);
  processEtchImage(sh.attrs.href, params, scanEraser(sh.attrs.scan)).then(url => {
    store.patch(() => {
      const live = store.findShape(id);
      if (live && live.type === 'image') { live.attrs.etchHref = url; live.attrs._etchSig = s; }
    }, 'image-etch-bake');
  }).catch(() => {});
}

// -------- Wiring --------
let _interacting = false;   // true while a slider is being dragged → suppress sync

// Commit params to the selected image's attrs.etch (undoable).
function commitParams(params, label = 'image-etch-params') {
  const sh = selectedEtchImage();
  if (!sh) return;
  store.commit(() => {
    const live = store.findShape(sh.id);
    if (live && live.type === 'image') live.attrs.etch = params;
  }, label);
}

// Auto: tune params for crisp ink-on-paper 1-bit from the source pixels.
// Params only (incl. even lighting) — the source pixels are never rewritten.
function autoTune() {
  const sh = selectedEtchImage();
  if (!sh) return;
  loadGray(sh.attrs.href).then(({ gray, w, h, longest }) => {
    const p = { ...DEFAULT_ETCH, ...sh.attrs.etch, ...autoParams(gray, w, h, longest) };
    controls.set(p);
    commitParams(p, 'etch-auto');
  }).catch(() => toast('Auto failed'));
}

// -------- Trace to vector --------
// Convert the processed (baked) etch pixels into filled vector paths and replace
// the source image in place. Output paths are Etch (black fill) — the student
// can switch them to any process afterward via the Process panel.
// Paths slider (0–100) → longest traced side. Small images are upscaled
// smoothly (up to TRACE_UPSCALE×) so curves come out smooth, not stair-stepped.
// 3000 px traces in ~0.5 s. Calibration knobs.
const TRACE_MIN_PX = 500, TRACE_MAX_PX = 3000, TRACE_UPSCALE = 4;


// Convert to Vector, IMAGE engine — approximate pixel trace (imagetracerjs).
// Works on any image (any process): the two-color trace binarizes regardless,
// and it reads etchHref if present else the raw href. Returns the shape that
// replaces `sh` (a bare path, or a group of region paths), or null when nothing
// dark was found. Throws if the tracer is missing or the image won't load.
// Dispatched by convert-to-vector.js; see there for the text engine.
export async function traceImage(sh, { ignoreWhite = true, paths = 75 } = {}) {
  if (typeof ImageTracer === 'undefined') throw new Error('Tracer not loaded');
  const src = sh.attrs.etchHref || sh.attrs.href;
  if (!src) return null;
  const img = await loadImage(src);
  // Draw the processed image to a resized canvas → ImageData.
  const t = Math.max(0, Math.min(1, paths / 100));
  const nw = img.naturalWidth || 1, nh = img.naturalHeight || 1;
  const k = Math.min((TRACE_MIN_PX + t * (TRACE_MAX_PX - TRACE_MIN_PX)) / Math.max(nw, nh), TRACE_UPSCALE);
  const tw = Math.max(1, Math.round(nw * k)), th = Math.max(1, Math.round(nh * k));
  const cv = document.createElement('canvas');
  cv.width = tw; cv.height = th;
  const ctx = cv.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  // Flatten transparency onto white — else transparent pixels read as
  // RGB(0,0,0) and the tracer paints the whole background solid black.
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, tw, th);
  // Upscaling leaves bumps along the edges (bilinear); a blur of about half the
  // scale factor rounds them off so the fit lands on smooth curves.
  if (k > 1) ctx.filter = `blur(${(k / 2).toFixed(2)}px)`;
  ctx.drawImage(img, 0, 0, tw, th);
  ctx.filter = 'none';
  const imgData = ctx.getImageData(0, 0, tw, th);

  // Trace runs on the baked etch image, which is opaque (and may be
  // inverted, turning the transparent region dark). Re-derive the alpha
  // mask from the ORIGINAL png and force originally-transparent pixels to
  // white so they trace as droppable background, never as a black object.
  const origSrc = sh.attrs.href;
  if (origSrc) {
    const oimg = await loadImage(origSrc).catch(() => null);
    if (oimg) {
      const oc = document.createElement('canvas');
      oc.width = tw; oc.height = th;
      const octx = oc.getContext('2d');
      octx.drawImage(oimg, 0, 0, tw, th);
      const alpha = octx.getImageData(0, 0, tw, th).data;
      const d = imgData.data;
      for (let i = 3; i < alpha.length; i += 4) {
        if (alpha[i] < 128) { d[i - 3] = d[i - 2] = d[i - 1] = 255; }
      }
    }
  }

  // Two-color (black/white) trace — matches the binarized etch look.
  const opts = {
    pal: [{ r: 0, g: 0, b: 0, a: 255 }, { r: 255, g: 255, b: 255, a: 255 }],
    // Fit error (traced px): 2 at Low → 1 at High. Noise cut scales with size,
    // so specks drop at the same real size at any setting.
    ltres: 2 - t, qtres: 2 - t, pathomit: Math.round(8 * Math.max(tw, th) / 1000),
    rightangleenhance: true,
    strokewidth: 0, linefilter: false, scale: 1, roundcoords: 2,
    viewbox: false, desc: false, blurradius: 0,
  };
  const svgStr = ImageTracer.imagedataToSVG(imgData, opts);

  // Map traced (canvas px) → artboard coords: scale to the image's displayed
  // w/h, offset by its position, and carry any image rotation.
  const sx = sh.attrs.w / tw, sy = sh.attrs.h / th;
  let m = [sx, 0, 0, sy, sh.attrs.x, sh.attrs.y];
  const cx = sh.attrs.x + sh.attrs.w / 2, cy = sh.attrs.y + sh.attrs.h / 2;
  if (sh.attrs.flipX) m = mulMat([-1, 0, 0, 1, 2 * cx, 0], m);
  if (sh.rotation) {
    const a = sh.rotation * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
    m = mulMat([cos, sin, -sin, cos, cx - cx*cos + cy*sin, cy - cx*sin - cy*cos], m);
  }

  // ImageTracer emits one <path> per shape, with that shape's own holes
  // appended (it finds each hole's parent by point-in-polygon). So each <path>
  // is already one selectable region: holes stay see-through under even-odd,
  // and a shape sitting inside another's hole (dot in a ring, art inside a
  // frame) is its own path. Don't flatten and re-nest these: a bbox re-nest
  // merged everything inside a frame into one unselectable path.
  // Dark paths → Etch. Light paths are dropped (Ignore White, our default)
  // or kept as white Free shapes (Illustrator's default), listed first so
  // they sit under the black and the black edges win where they meet.
  const doc = new DOMParser().parseFromString(svgStr, 'image/svg+xml');
  const regions = [...doc.querySelectorAll('path')].map(p => {
    const rgb = (p.getAttribute('fill') || '').match(/\d+/g);
    const dark = !rgb || (+rgb[0]) * 0.299 + (+rgb[1]) * 0.587 + (+rgb[2]) * 0.114 < 128;
    return { dark, d: applyMatrixToD(p.getAttribute('d'), m) };
  }).filter(r => r.d && (r.dark || !ignoreWhite))
    .sort((a, b) => a.dark - b.dark);

  if (!regions.length) return null;

  const base = { stroke: 'none', strokeWidth: 1, visible: true, locked: false, rotation: 0 };
  let n = 0;
  const children = regions.map(({ dark, d }) => ({
    id: uid('tp'), type: 'path', name: `Path ${++n}`,
    attrs: { d, fillRule: 'evenodd' }, ...base,
    fill: dark ? '#000000' : '#FFFFFF', processType: dark ? 'etch' : 'free',
  }));
  return children.length === 1
    ? { ...children[0], name: sh.name }
    : { id: uid('tg'), type: 'group', name: sh.name || 'Traced Image',
        children, visible: true, locked: false, rotation: 0 };
}

// -------- Sync + bake watcher --------
let _shownSig = null;
store.subscribe(() => {
  const sh = selectedEtchImage();
  if (!sh) { _shownSig = null; return; }
  const s = sig(sh.attrs.etch);
  // Refresh controls when the params changed underneath us (selection/undo/redo)
  // — but never while the user is actively dragging a slider.
  if (!_interacting && s !== _shownSig) {
    controls.set(sh.attrs.etch);
    _shownSig = s;
  }
  // Re-bake if the cached pixels are stale relative to the params.
  if (sh.attrs._etchSig !== s) {
    clearTimeout(_bakeTimer);
    const id = sh.id;
    _bakeTimer = setTimeout(() => bakeFull(id), 90);
  }
});
