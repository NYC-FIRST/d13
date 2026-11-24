// =============================================================================
// scan-process.js — pure pixel helpers for Sketch to Etch. No DOM.
//
// Everything works on a grayscale buffer: one value 0..255 per pixel, row-major,
// w × h (Float32Array or Uint8Array). Callers turn canvas RGBA into gray with
// toGray(). Self-check: `node laser-maker/tools/scan-check.mjs`.
// =============================================================================

// RGBA (ImageData.data) → luma buffer. Same weights as image-filters.js.
export function toGray(rgba, w, h) {
  const g = new Float32Array(w * h);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) {
    g[j] = rgba[i] * 0.299 + rgba[i + 1] * 0.587 + rgba[i + 2] * 0.114;
  }
  return g;
}

// One separable box-blur pass (running sum, edges clamped). O(n) for any r.
function _boxPass(src, dst, w, h, r) {
  const win = 2 * r + 1;
  for (let y = 0; y < h; y++) {                       // horizontal
    const row = y * w;
    let s = 0;
    for (let k = -r; k <= r; k++) s += src[row + Math.min(w - 1, Math.max(0, k))];
    for (let x = 0; x < w; x++) {
      dst[row + x] = s / win;
      s += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  const tmp = Float32Array.from(dst);
  for (let x = 0; x < w; x++) {                       // vertical
    let s = 0;
    for (let k = -r; k <= r; k++) s += tmp[Math.min(h - 1, Math.max(0, k)) * w + x];
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = s / win;
      s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
}

// Three box passes ≈ Gaussian.
export function boxBlur(gray, w, h, r) {
  r = Math.max(1, Math.round(r));
  let a = Float32Array.from(gray), b = new Float32Array(gray.length);
  for (let i = 0; i < 3; i++) { _boxPass(a, b, w, h, r); [a, b] = [b, a]; }
  return a;
}

// Shadow flattening: divide by a heavy blur of itself so the paper reads as
// flat white no matter how the light falls (head/hand shadows, lamp gradient).
// Ink is far thinner than the blur radius, so it stays dark.
export function flatten(gray, w, h, r = Math.max(w, h) / 16) {
  const bg = boxBlur(gray, w, h, r);
  const out = new Float32Array(gray.length);
  for (let i = 0; i < out.length; i++) out[i] = Math.min(255, (gray[i] / Math.max(1, bg[i])) * 255);
  return out;
}

// ---- Eraser ops (Sketch to Etch) ----
// op: { t: 'erase', r, pts: [[x,y]…] } (round brush) | { t: 'lasso', pts } (filled
// polygon), in scan-source px. Paints opaque white; `from` repaints only the
// tail of a stroke while it is being drawn.
export function paintOp(ctx, op, from = 0) {
  ctx.fillStyle = ctx.strokeStyle = '#fff';
  if (op.t === 'lasso') {
    ctx.beginPath();
    op.pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
    ctx.closePath(); ctx.fill();
    return;
  }
  ctx.lineWidth = op.r * 2; ctx.lineCap = ctx.lineJoin = 'round';
  const pts = op.pts.slice(Math.max(0, from - 1));
  ctx.beginPath(); ctx.arc(pts[0][0], pts[0][1], op.r, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath();
  pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
  ctx.stroke();
}

// Erase mask painter for the etch pipeline: maps a scan's ops (source px) onto
// an output of w × h covering scan.crop. Null when there is nothing to erase.
export function scanEraser(scan) {
  if (!scan?.ops?.length) return null;
  const { crop, ops } = scan;
  return (ctx, w, h) => {
    const sx = w / crop.w, sy = h / crop.h;
    ctx.setTransform(sx, 0, 0, sy, -crop.x * sx, -crop.y * sy);
    for (const op of ops) paintOp(ctx, op);
  };
}

// Otsu's threshold. Returns the cut t (dark = v < t) plus the two class means,
// so callers can tell a real ink/paper split (means far apart) from noise.
export function otsu(gray) {
  const hist = new Float64Array(256);
  for (let i = 0; i < gray.length; i++) hist[Math.max(0, Math.min(255, gray[i] | 0))]++;
  const n = gray.length;
  let sumAll = 0;
  for (let v = 0; v < 256; v++) sumAll += v * hist[v];
  let w0 = 0, sum0 = 0, best = -1, t = 128, m0 = 0, m1 = 255;
  for (let v = 0; v < 256; v++) {
    w0 += hist[v];
    if (!w0) continue;
    const w1 = n - w0;
    if (!w1) break;
    sum0 += v * hist[v];
    const a = sum0 / w0, b = (sumAll - sum0) / w1;
    const between = w0 * w1 * (a - b) * (a - b);
    if (between > best) { best = between; t = v + 1; m0 = a; m1 = b; }
  }
  return { t, m0, m1 };
}

// 8-connected components of dark pixels (gray < cut).
// Returns per-pixel labels (-1 = light) and a summary per component.
export function components(gray, w, h, cut = 128) {
  const labels = new Int32Array(w * h).fill(-1);
  const stack = new Int32Array(w * h);
  const comps = [];
  for (let start = 0; start < labels.length; start++) {
    if (labels[start] !== -1 || gray[start] >= cut) continue;
    const id = comps.length;
    const c = { area: 0, x0: w, y0: h, x1: -1, y1: -1, border: false, i: start };   // i: one of its pixels
    let sp = 0;
    stack[sp++] = start;
    labels[start] = id;
    while (sp) {
      const i = stack[--sp];
      const x = i % w, y = (i / w) | 0;
      c.area++;
      if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x;
      if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) c.border = true;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          const j = ny * w + nx;
          if (labels[j] === -1 && gray[j] < cut) { labels[j] = id; stack[sp++] = j; }
        }
      }
    }
    comps.push(c);
  }
  return { labels, comps };
}

// Wipe dark islands smaller than minArea px² to white. In place; expects a
// binarized buffer (0 / 255). Used by the etch pipeline's Despeckle param.
export function despeckle(gray, w, h, minArea) {
  if (minArea <= 1) return gray;
  const { labels, comps } = components(gray, w, h);
  for (let i = 0; i < labels.length; i++) {
    const l = labels[i];
    if (l >= 0 && comps[l].area < minArea) gray[i] = 255;
  }
  return gray;
}

// Despeckle size (speck diameter, source px) suited to an image this big.
// ponytail: size-relative guess, not measured from stroke width — upgrade to a
// median-stroke estimate if real scans keep too much grain or eat fine lines.
export const autoDespeckle = longest => Math.max(1, Math.min(12, Math.round(longest / 250)));

// Etch params that turn ink-on-paper pixels into clean 1-bit. Even lighting on,
// tonal settings neutral, so the Otsu cut lands on the exact values the etch
// pipeline thresholds.
// ponytail: Otsu assumes two tones (ink + paper); on a photo it gives a hard
// 1-bit cut. Fine for an etch Auto — the student can switch Threshold off.
export function autoParams(gray, w, h, longest = Math.max(w, h), { flat = true } = {}) {
  const { t } = otsu(flat ? flatten(gray, w, h) : gray);
  return {
    flatten: flat, brightness: 0, contrast: 0, gamma: 1, invert: false, depth: 100, whiteClip: 100,
    posterize: 0, threshold: true, level: Math.round((t / 255) * 100), dither: 'none',
    halftone: false, despeckle: autoDespeckle(longest),
  };
}

// Skin vs paper, by tint: chroma = channel spread / brightest channel. A lamp
// tints everything in view alike; skin adds its own tint on top. So the
// paper's tint is the least-tinted light pixels (10th percentile), however
// bright a face is. A pixel more than SKIN_DELTA tintier than that is skin.
export const SKIN_DELTA = 0.08;
const chroma = (rgba, i) => {
  const r = rgba[4 * i], g = rgba[4 * i + 1], b = rgba[4 * i + 2], mx = Math.max(r, g, b);
  return mx < 40 ? 0 : (mx - Math.min(r, g, b)) / mx;    // too dark to judge tint
};
// Raw brightness (not flattened: that lifts the dark room to white too).
function paperTint(gray, rgba) {
  const { t } = otsu(gray);
  const hist = new Uint32Array(101);
  let n = 0;
  for (let i = 0; i < gray.length; i++) if (gray[i] >= t) { hist[Math.round(chroma(rgba, i) * 100)]++; n++; }
  let c = 0;
  for (let k = 0; c < n * 0.1 && k <= 100; k++) { c += hist[k]; if (c >= n * 0.1) return k / 100; }
  return 0;
}
// Is ink piece c sitting on skin? Votes the light pixels on a ring just outside its box.
function onSkin(c, work, t, rgba, tint, w, h) {
  const g = 3;
  const x0 = Math.max(0, c.x0 - g), x1 = Math.min(w - 1, c.x1 + g), y0 = Math.max(0, c.y0 - g), y1 = Math.min(h - 1, c.y1 + g);
  let n = 0, skin = 0;
  const at = (x, y) => { const i = y * w + x; if (work[i] < t) return; n++; if (chroma(rgba, i) > tint + SKIN_DELTA) skin++; };
  for (let x = x0; x <= x1; x++) { at(x, y0); at(x, y1); }
  for (let y = y0 + 1; y < y1; y++) { at(x0, y); at(x1, y); }
  return skin > n / 2;
}

// ---- Paper ----
// The sheet: the biggest bright, smooth, untinted region, with its holes (the
// ink) filled. Smooth = low local contrast; that also cuts the sheet free where
// it meets something bright (white yarn, a wall): the step at its edge breaks
// the region. Returns a 0/1 mask, or null when nothing is paper-like.
// ponytail: a line drawn edge to edge splits the sheet and only the bigger
// half is kept; upgrade: merge regions along the sheet's straight edges.
export const PAPER_STD = 8;      // max local std-dev (gray levels) on paper
const PAPER_MIN = 0.03;          // smallest sheet, fraction of the frame
export function findPaper(gray, w, h, rgba = null) {
  const { t } = otsu(gray);
  const g2 = new Float32Array(gray.length);                  // plain loops: typed-array .from(fn)/.filter are ~10× slower
  for (let i = 0; i < g2.length; i++) g2[i] = gray[i] * gray[i];
  const m = new Float32Array(gray.length), sq = new Float32Array(gray.length);
  _boxPass(gray, m, w, h, 1); _boxPass(g2, sq, w, h, 1);     // 3×3 mean, one pass is plenty
  const tint = rgba && paperTint(gray, rgba);
  const p = new Uint8Array(w * h).fill(255);                 // components() selects dark: 0 = paper-like
  for (let i = 0; i < p.length; i++) {
    if (gray[i] < t || sq[i] - m[i] * m[i] > PAPER_STD ** 2) continue;
    if (rgba && chroma(rgba, i) > tint + SKIN_DELTA) continue;
    p[i] = 0;
  }
  const { labels, comps } = components(p, w, h);
  const big = comps.map((c, id) => ({ ...c, id })).filter(c => c.area >= PAPER_MIN * w * h).sort((a, b) => b.area - a.area);
  if (!big.length) return null;
  // The biggest region touching the frame edge may be a wall. A held-up sheet
  // off the edge wins over it, unless the sheet sits inside it — then it's
  // the inside of a drawn shape on a close-up sheet, not a sheet.
  let mask = filled(labels, big[0].id, w, h);
  if (big[0].border) {
    const sheet = big.find(c => !c.border && !mask[c.i]);
    if (sheet) mask = filled(labels, sheet.id, w, h);
  }
  return mask;
}
// Region `id` with its holes filled: everything not reachable from the frame
// edge without crossing it (4-connected, so a diagonal edge still seals).
function filled(labels, id, w, h) {
  const mask = new Uint8Array(w * h).fill(1), stack = new Int32Array(w * h);
  let sp = 0;
  const out = i => { if (mask[i] && labels[i] !== id) { mask[i] = 0; stack[sp++] = i; } };
  for (let x = 0; x < w; x++) { out(x); out((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { out(y * w); out(y * w + w - 1); }
  while (sp) {
    const i = stack[--sp], x = i % w;
    if (x > 0) out(i - 1); if (x < w - 1) out(i + 1); if (i >= w) out(i - w); if (i < w * (h - 1)) out(i + w);
  }
  return mask;
}

// Find the drawing on the page. Returns { box: {x,y,w,h} | null, level, work }
// in the given buffer's pixel space; `work` is the (flattened) gray it used.
//
// Paper first: findPaper() locates the sheet; only ink on it counts, cut at a
// level taken from the sheet's own pixels. Pass `rgba` (same pixels,
// ImageData.data) so a face can't pass for paper. Then ink = dark components
// that do NOT touch the frame edge, minus dust and camera noise (tiny, or < 2%
// of the biggest piece), big sparse rings (the dark halo flattening leaves
// around a held-up paper) and pieces sitting on skin. With no sheet found, the
// same rules run on the whole frame.
// ponytail: a logo touching the frame edge gets dropped. The live viewfinder's
// detect box shows students to back off.
export function detectLogo(gray, w, h, { flat = true, rgba = null } = {}) {
  let work = flat ? flatten(gray, w, h) : gray;
  // Paper first: look for ink only on the sheet, with the cut taken from the
  // sheet's own pixels (a black sweater or dark room no longer drags it down
  // and hides faint pencil). No sheet found → the edge rules below on the frame.
  const paper = findPaper(gray, w, h, rgba);
  let sheet = work;
  if (paper) {
    const masked = new Float32Array(work.length), on = new Float32Array(work.length);
    let n = 0;
    for (let i = 0; i < work.length; i++) masked[i] = paper[i] ? (on[n++] = work[i]) : 255;
    work = masked; sheet = on.subarray(0, n);
  }
  const { t, m0, m1 } = otsu(sheet);
  const level = Math.round((t / 255) * 100);
  if (m1 - m0 < 40) return { box: null, level, work };   // blank page / no contrast

  const { comps } = components(work, w, h, t);
  const tint = rgba && paperTint(gray, rgba);
  const ink = comps.filter(c => {
    if (c.border) return false;
    const bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1;
    if (bw * bh > 0.5 * w * h && c.area / (bw * bh) < 0.08) return false;   // paper-edge ring
    return !(rgba && onSkin(c, work, t, rgba, tint, w, h));
  });
  // Dust / camera noise (flattening turns a dark room into speckle): drop
  // pieces under an absolute floor or 2% of the biggest ink piece.
  const biggest = ink.reduce((m, c) => Math.max(m, c.area), 0);
  const minArea = Math.max(4, (Math.max(w, h) / 250) ** 2, 0.02 * biggest);
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (const c of ink) {
    if (c.area < minArea) continue;
    x0 = Math.min(x0, c.x0); y0 = Math.min(y0, c.y0);
    x1 = Math.max(x1, c.x1); y1 = Math.max(y1, c.y1);
  }
  if (x1 < 0) return { box: null, level, work };
  const pad = Math.round(0.06 * Math.max(x1 - x0, y1 - y0));
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
  x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
  return { box: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }, level, work };
}

// ---- Steadiness (Hold still capture) ----

// Mean absolute difference between two same-size frames, 0..1. Samples every
// 4th pixel — plenty for a motion check.
export function frameDiff(a, b) {
  let s = 0, n = 0;
  for (let i = 0; i < a.length; i += 4) { s += Math.abs(a[i] - b[i]); n++; }
  return n ? s / n / 255 : 1;
}

// Focus score: mean squared gradient. Higher = sharper.
// ponytail: noise and exposure also move it; fine for comparing frames ~30 ms apart.
export function sharpness(gray, w, h) {
  let s = 0;
  for (let y = 1; y < h; y++) for (let x = 1; x < w; x++) {
    const i = y * w + x, gx = gray[i] - gray[i - 1], gy = gray[i] - gray[i - w];
    s += gx * gx + gy * gy;
  }
  return s / Math.max(1, (w - 1) * (h - 1));
}

// Intersection-over-union of two boxes (0 when either is missing).
export function iou(a, b) {
  if (!a || !b) return 0;
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const inter = ix * iy;
  return inter / (a.w * a.h + b.w * b.h - inter);
}
