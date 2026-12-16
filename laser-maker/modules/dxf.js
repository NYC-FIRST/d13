// =============================================================================
// dxf.js — DXF → SVG text, so DXF rides the normal SVG import pipeline.
// Pure (no DOM). Self-check: node --no-warnings laser-maker/tools/dxf-check.mjs
// =============================================================================
// Reads ENTITIES only: LINE, LWPOLYLINE, POLYLINE/VERTEX (with bulges), CIRCLE,
// ARC, ELLIPSE, SPLINE (incl. NURBS weights). Everything else is skipped and
// reported. Each entity becomes one black hairline <path> (→ Free process).
// ponytail: no INSERT/block expansion, no TEXT, segments not joined into closed
// outlines. Add when a real FTC export needs it.

// $INSUNITS → mm per drawing unit. 0/missing (unitless) → DEFAULT_MM.
const UNIT_MM = { 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000 };
const DEFAULT_MM = 1; // calibration knob: unitless files are assumed mm
const QUARTER = Math.PI / 2;

function pairs(text) {
  const ln = text.split(/\r?\n/);
  const out = [];
  for (let i = 0; i + 1 < ln.length; i += 2) out.push([+ln[i].trim(), ln[i + 1].trim()]);
  return out;
}

// Split the ENTITIES section into [{ type, g: [[code, value]...] }].
function entities(ps) {
  let i = ps.findIndex(([c, v], k) => c === 0 && v === 'SECTION' && ps[k + 1]?.[1] === 'ENTITIES');
  if (i < 0) return [];
  const out = [];
  for (i += 2; i < ps.length; i++) {
    const [c, v] = ps[i];
    if (c !== 0) { out.at(-1)?.g.push(ps[i]); continue; }
    if (v === 'ENDSEC') break;
    out.push({ type: v, g: [] });
  }
  return out;
}

function header(ps, name) {
  const i = ps.findIndex(([c, v]) => c === 9 && v === name);
  return i < 0 ? null : ps[i + 1]?.[1];
}

const get = (g, code, def = 0) => { const p = g.find(([c]) => c === code); return p ? +p[1] : def; };
const all = (g, code) => g.filter(([c]) => c === code).map(([, v]) => +v);

// A path is a list of ops in DXF (Y-up) space:
//   { M:[x,y] } | { L:[x,y] } | { A:[x,y], rx, ry, rot, ccw } | { Z:true }
// rot is radians CCW. Arcs are pre-split into ≤90° pieces, so large-arc is always 0.
function arcOps(cx, cy, rx, ry, rot, t0, span, first) {
  const cr = Math.cos(rot), sr = Math.sin(rot);
  const pt = t => {
    const ex = rx * Math.cos(t), ey = ry * Math.sin(t);
    return [cx + ex * cr - ey * sr, cy + ex * sr + ey * cr];
  };
  const n = Math.max(1, Math.ceil(Math.abs(span) / QUARTER - 1e-9));
  const ops = first ? [{ M: pt(t0) }] : [];
  for (let k = 1; k <= n; k++) ops.push({ A: pt(t0 + span * k / n), rx, ry, rot, ccw: span > 0, _mid: pt(t0 + span * (k - 0.5) / n) });
  return ops;
}

// Bulge arc from p to q (bulge = tan(θ/4), + = CCW).
function bulgeOps(p, q, b) {
  if (!b) return [{ L: q }];
  const th = 4 * Math.atan(b);
  const dx = q[0] - p[0], dy = q[1] - p[1], d = Math.hypot(dx, dy);
  if (!d) return [];
  const h = (d / 2) / Math.tan(th / 2); // signed distance mid → center, to the left
  const cx = (p[0] + q[0]) / 2 - dy / d * h, cy = (p[1] + q[1]) / 2 + dx / d * h;
  const r = Math.hypot(p[0] - cx, p[1] - cy);
  return arcOps(cx, cy, r, r, 0, Math.atan2(p[1] - cy, p[0] - cx), th, false);
}

function polyOps(verts, closed) {
  if (verts.length < 2) return null;
  const ops = [{ M: verts[0].p }];
  const n = closed ? verts.length : verts.length - 1;
  for (let i = 0; i < n; i++) ops.push(...bulgeOps(verts[i].p, verts[(i + 1) % verts.length].p, verts[i].b));
  if (closed) ops.push({ Z: true });
  return ops;
}

// LWPOLYLINE vertex list: each 10/20 pair, then its optional 42 bulge.
function lwVerts(g) {
  const v = [];
  for (const [c, val] of g) {
    if (c === 10) v.push({ p: [+val, 0], b: 0 });
    else if (c === 20 && v.length) v.at(-1).p[1] = +val;
    else if (c === 42 && v.length) v.at(-1).b = +val;
  }
  return v;
}

// Rational B-spline sampled with de Boor.
function splineOps(g) {
  const deg = get(g, 71, 3), U = all(g, 40), W = all(g, 41);
  const P = all(g, 10).map((x, i) => [x, all(g, 20)[i]]);
  if (P.length <= deg || U.length !== P.length + deg + 1) {
    const fit = all(g, 11).map((x, i) => [x, all(g, 21)[i]]); // fit points only
    const pts = fit.length >= 2 ? fit : P;
    return pts.length >= 2 ? [{ M: pts[0] }, ...pts.slice(1).map(p => ({ L: p }))] : null;
  }
  const w = i => W[i] ?? 1;
  const n = P.length, t0 = U[deg], t1 = U[n];
  const at = t => {
    let k = deg;
    while (k < n - 1 && t >= U[k + 1]) k++;
    const d = [];
    for (let j = 0; j <= deg; j++) { const i = j + k - deg; d.push([P[i][0] * w(i), P[i][1] * w(i), w(i)]); }
    for (let r = 1; r <= deg; r++)
      for (let j = deg; j >= r; j--) {
        const i = j + k - deg, den = U[i + deg - r + 1] - U[i];
        const a = den ? (t - U[i]) / den : 0;
        d[j] = d[j].map((v, m) => (1 - a) * d[j - 1][m] + a * v);
      }
    return [d[deg][0] / d[deg][2], d[deg][1] / d[deg][2]];
  };
  const N = Math.max(16, n * 8); // ponytail: fixed sampling, adaptive if curves look faceted
  const ops = [{ M: at(t0) }];
  for (let s = 1; s <= N; s++) ops.push({ L: at(t0 + (t1 - t0) * s / N) });
  if (get(g, 70) & 1) ops.push({ Z: true });
  return ops;
}

function entityOps(e, rest) {
  const g = e.g;
  const mir = get(g, 230, 1) < 0; // OCS extrusion (0,0,-1): mirrored in X
  const X = x => (mir ? -x : x);
  switch (e.type) {
    case 'LINE':
      return [{ M: [get(g, 10), get(g, 20)] }, { L: [get(g, 11), get(g, 21)] }];
    case 'LWPOLYLINE': {
      const v = lwVerts(g).map(({ p, b }) => ({ p: [X(p[0]), p[1]], b: mir ? -b : b }));
      return polyOps(v, get(g, 70) & 1);
    }
    case 'POLYLINE': {
      const v = [];
      while (rest.length && rest[0].type === 'VERTEX') {
        const vg = rest.shift().g;
        v.push({ p: [X(get(vg, 10)), get(vg, 20)], b: (mir ? -1 : 1) * get(vg, 42) });
      }
      if (rest[0]?.type === 'SEQEND') rest.shift();
      return polyOps(v, get(g, 70) & 1);
    }
    case 'CIRCLE': {
      const r = get(g, 40);
      return [...arcOps(X(get(g, 10)), get(g, 20), r, r, 0, 0, 2 * Math.PI, true), { Z: true }];
    }
    case 'ARC': {
      const r = get(g, 40), rad = Math.PI / 180;
      let a0 = get(g, 50) * rad, a1 = get(g, 51) * rad;
      if (mir) [a0, a1] = [Math.PI - a1, Math.PI - a0];
      let span = a1 - a0;
      while (span <= 0) span += 2 * Math.PI;
      return arcOps(X(get(g, 10)), get(g, 20), r, r, 0, a0, span, true);
    }
    case 'ELLIPSE': { // WCS coords; params are radians CCW
      const mx = get(g, 11), my = get(g, 21), rx = Math.hypot(mx, my);
      const t0 = get(g, 41), t1 = get(g, 42, 2 * Math.PI);
      let span = t1 - t0;
      while (span <= 1e-9) span += 2 * Math.PI;
      const ops = arcOps(get(g, 10), get(g, 20), rx, rx * get(g, 40, 1), Math.atan2(my, mx), t0, span, true);
      if (Math.abs(span - 2 * Math.PI) < 1e-6) ops.push({ Z: true });
      return ops;
    }
    case 'SPLINE':
      return splineOps(g);
  }
  return undefined; // unsupported
}

const fmt = n => +n.toFixed(4);

// → { svg, count, skipped: ['TEXT', ...] }. svg is null when nothing drawable.
export function dxfToSVG(text) {
  const ps = pairs(text);
  const mm = UNIT_MM[+header(ps, '$INSUNITS')] || DEFAULT_MM;
  const rest = entities(ps);
  const paths = [], skipped = new Set();
  while (rest.length) {
    const e = rest.shift();
    const ops = entityOps(e, rest);
    if (ops === undefined) skipped.add(e.type);
    else if (ops && ops.length > 1) paths.push(ops);
  }
  if (!paths.length) return { svg: null, count: 0, skipped: [...skipped] };

  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const ops of paths) for (const o of ops)
    for (const p of [o.M || o.L || o.A, o._mid]) if (p) {
      x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]);
      y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]);
    }
  const w = Math.max(x1 - x0, 1e-3), h = Math.max(y1 - y0, 1e-3);

  // Flip Y (DXF is Y-up). A CCW arc in Y-up is sweep-flag 0 in SVG's Y-down.
  const P = ([x, y]) => `${fmt(x - x0)},${fmt(y1 - y)}`;
  const d = ops => ops.map(o =>
    o.M ? `M${P(o.M)}` :
    o.L ? `L${P(o.L)}` :
    o.A ? `A${fmt(o.rx)},${fmt(o.ry)},${fmt(-o.rot * 180 / Math.PI)},0,${o.ccw ? 0 : 1},${P(o.A)}` : 'Z'
  ).join(' ');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(w * mm)}mm" height="${fmt(h * mm)}mm" viewBox="0 0 ${fmt(w)} ${fmt(h)}">`
    + paths.map(ops => `<path d="${d(ops)}" fill="none" stroke="#000000" stroke-width="1" vector-effect="non-scaling-stroke"/>`).join('')
    + '</svg>';
  return { svg, count: paths.length, skipped: [...skipped] };
}
