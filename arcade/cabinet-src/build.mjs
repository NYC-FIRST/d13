// D13 Arcade cabinet: exploded isometric figure.
// Geometry is read straight from the final laser-cut files in cuts/ (inches, 1/8" birch ply).
// World units: 10 per inch. x = width (left -, right +), y = depth (back 0 -> front +), z = up.
// Build: node build.mjs, then tools/set-base.sh /d13-app from the repo root (add --audit to run the anatomy audit)
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as k from "./kit/iso-kit.mjs";
import * as G from "./kit/lathe.mjs";
import * as A from "./kit/audit.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, "cuts"); // the final laser-cut files the cabinet is cut from
const U = 10; // world units per inch
const T = 0.125 * U; // ply thickness

// ---------- SVG path reading ----------
function parsePath(d) {
  const toks = d.match(/[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g);
  const subs = [];
  let pts = [];
  let x = 0, y = 0, sx = 0, sy = 0, cmd = "", i = 0;
  const num = () => Number(toks[i++]);
  const push = () => pts.push([x, y]);
  while (i < toks.length) {
    if (/[A-Za-z]/.test(toks[i])) cmd = toks[i++];
    switch (cmd) {
      case "M": x = num(); y = num(); if (pts.length) subs.push(pts); pts = [[x, y]]; sx = x; sy = y; cmd = "L"; break;
      case "m": x += num(); y += num(); if (pts.length) subs.push(pts); pts = [[x, y]]; sx = x; sy = y; cmd = "l"; break;
      case "L": x = num(); y = num(); push(); break;
      case "l": x += num(); y += num(); push(); break;
      case "H": x = num(); push(); break;
      case "h": x += num(); push(); break;
      case "V": y = num(); push(); break;
      case "v": y += num(); push(); break;
      case "C": case "c": {
        const rel = cmd === "c";
        const c = [num(), num(), num(), num(), num(), num()];
        const [x1, y1, x2, y2, x3, y3] = rel ? [x + c[0], y + c[1], x + c[2], y + c[3], x + c[4], y + c[5]] : c;
        const [x0, y0] = [x, y];
        for (let s = 1; s <= 6; s++) {
          const t = s / 6, m = 1 - t;
          pts.push([m * m * m * x0 + 3 * m * m * t * x1 + 3 * m * t * t * x2 + t * t * t * x3, m * m * m * y0 + 3 * m * m * t * y1 + 3 * m * t * t * y2 + t * t * t * y3]);
        }
        x = x3; y = y3;
        break;
      }
      case "Z": case "z": x = sx; y = sy; break;
      default: i++;
    }
  }
  if (pts.length) subs.push(pts);
  return subs.map(clean);
}
function clean(pts) {
  const out = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6) out.push(p);
  }
  if (out.length > 1 && Math.hypot(out[0][0] - out.at(-1)[0], out[0][1] - out.at(-1)[1]) < 1e-6) out.pop();
  if (out.length < 4) return out; // keep plain line segments
  // drop collinear points
  return out.filter((p, i) => {
    const a = out[(i + out.length - 1) % out.length], b = out[(i + 1) % out.length];
    return Math.abs((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])) > 1e-7;
  });
}
const pathsIn = (file) => [...readFileSync(join(SRC, file), "utf8").matchAll(/\sd="([^"]+)"/g)].map((m) => m[1]);
const outlineOf = (file) => parsePath(pathsIn(file)[0])[0];

// ---------- camera ----------
const W = 760;
const H = 1000;
const AZ = 50;
const EL = 26;
const MARQ_TOP = 277.5;
const fitPts = [];
for (const [x, y, z] of [[-77, 0, 0], [77, 0, 0], [-77, 121, 0], [77, 121, 0], [-77, 0, MARQ_TOP], [77, 68, MARQ_TOP]]) fitPts.push([x, y, z]);
// explode extents
const REST_PTS = fitPts.slice();
for (const x of [-196, 196]) fitPts.push([x, 0, 0], [x, 118, 0], [x, 0, 236], [x, 118, 236]);
for (const x of [-76, 76]) fitPts.push([x, -166, 0], [x, -166, 266], [x, 250, 0], [x, 250, 86], [x, 0, MARQ_TOP + 185], [x, 120, MARQ_TOP + 145]);
// ---------- explode model (camera-independent, so the exploded view can fit it) ----------
const { add3, mul3, dot3, unit3, cross3 } = G;
const N_SHELF = unit3([0, 1, 1]); // shelf top normal (ramp falls 45 deg toward the front)
const ALONG = unit3([0, 1, -1]); // down the ramp
const SLOPE_A = [519.22 / 72 * U, (23.625 - 970.85 / 72) * U]; // side-panel slope edge, back end (y, z)
const SLOPE_B = [850.5 / 72 * U, (23.625 - 1080 / 72) * U]; //  front end
const DB = unit3([0, SLOPE_B[0] - SLOPE_A[0], SLOPE_B[1] - SLOPE_A[1]]); // down the control board
const NB = [0, -DB[2], DB[1]]; // control board normal
const BOARD_LIFT = add3(mul3(NB, 132), [0, 185, -30]); // clears the lid top, and lands forward-left so the laptop screen stays in view

// the control board lands forward-left of the laptop: fit its exploded corners too
for (const x of [-75, 75]) for (const v of [0, 100]) fitPts.push(add3([x, SLOPE_B[0] - DB[1] * v, SLOPE_B[1] - DB[2] * v], BOARD_LIFT));
const P = k.fitProjection(fitPts, W, H, { pad: 26, azimuth: AZ, elevation: EL });
const V = G.viewOf(P);
const at = (p) => k.iso(p, P);
const Ln = (d, style) => k.lineSvg(d, style);
const Dots = (points, style) => k.dotsSvg(points, style);
const path3 = (points, closed = false) => k.pathOf(points.map(at), closed);

const PIECES = {
  sideL: { name: "Side panel, left", move: [-118, 0, 0], g: "side" },
  sideR: { name: "Side panel, right", move: [118, 0, 0], g: "side" },
  backBot: { name: "Back panel, lower half", move: [0, -165, 0], g: "back" },
  apron: { name: "Front apron", move: [0, 130, 0], g: "apron" },
  shelf: { name: "Laptop shelf", move: [0, 0, 0], g: "shelf" },
  // the back is open above the lower panel: the laptop slides in from behind, down the 45° shelf
  laptop: { name: "MacBook Pro 16", move: mul3(ALONG, -85), g: "laptop" }, // short of the lifted marquee, so the screen stays in view
  board: { name: "Control board", move: BOARD_LIFT, g: "board" },
  pcb: { name: "Pro Micro board", move: add3(BOARD_LIFT, [0, 62, -30]), g: "pcb" },
  bracketL: { name: "Velcro bracket, left", move: [-90, 0, 0], g: "bracket" },
  bracketR: { name: "Velcro bracket, right", move: [90, 0, 0], g: "bracket" },
  // the marquee lifts well clear: the laptop slides out up the ramp beneath it, screen still in view
  under: { name: "Marquee bottom", move: [0, 0, 107], g: "marquee" },
  mcapL: { name: "Marquee side, left", move: [-44, 0, 145], g: "marquee" },
  mcapR: { name: "Marquee side, right", move: [44, 0, 145], g: "marquee" },
  mback: { name: "Marquee back", move: [0, -44, 145], g: "marquee" },
  mfront: { name: "Marquee front", move: [0, 44, 145], g: "marquee" },
  roof: { name: "Marquee roof", move: [0, 0, 185], g: "marquee" },
  plaque: { name: "D13 Arcade sign", move: [0, 80, 145], g: "plaque" },
};
// the laptop leaves first and, reversed, goes in last: it slides into the finished cabinet, as it does for real
const STAGGER = ["laptop", "roof", "plaque", "mfront", "mback", "mcapR", "mcapL", "under", "apron", "board", "pcb", "sideR", "sideL", "bracketR", "bracketL", "backBot", "shelf"];
const SPRING = { stagger: 0.035, stiffness: 64, damping: 14.2, substeps: 4 };

const GROUPS = [
  { id: "side", name: "Side panels ×2", say: "side panels · 11.81 × 23.63 in · 1/8 in ply" },
  { id: "back", name: "Back panel", say: "back · 15 × 11.81 in · lower half only: the laptop slides in above it" },
  { id: "apron", name: "Front apron", say: "front apron · 15 × 8.63 in" },
  { id: "shelf", name: "Laptop shelf, 45°", say: "laptop shelf · 15 × 10 in · tabs in 45° slots" },
  { id: "laptop", name: "MacBook Pro 16″", say: "MacBook Pro 16 · lid at 135° stands upright" },
  { id: "board", name: "Control board", say: "control board · 15 × 10 in · joystick + 4 buttons" },
  { id: "pcb", name: "Pro Micro board", say: "Arduino Pro Micro on perfboard · 8 JST plugs" },
  { id: "bracket", name: "Velcro brackets ×2", say: "3D-printed brackets · glued inside the walls" },
  { id: "marquee", name: "Marquee box", say: "marquee · 15 × 6.81 × 4.25 in · 5 pieces" },
  { id: "plaque", name: "D13 Arcade sign", say: "D13 Arcade sign · 3D printed" },
];

const R = A.recorder(P, { order: STAGGER, spring: SPRING });
let serial = 0;
function put(piece, ref, svg, shapes = [], { bias = 0, cls = "", ctl = "" } = {}) {
  const name = `${piece}.${serial++}`;
  for (const s of shapes) if (!s.name) s.name = name;
  R.put({ piece, ride: piece, at: ref, bias, svg: cls || ctl ? `<g class="${cls}"${ctl ? ` data-ctl="${ctl}"` : ""}>${svg}</g>` : svg, move: PIECES[piece].move, shapes, name });
}

// ---------- prism along any axis (from the anatomy arcade example) ----------
const signed = (poly) => poly.reduce((s, [x, y], i) => {
  const [x2, y2] = poly[(i + 1) % poly.length];
  return s + x * y2 - x2 * y;
}, 0);
const screenOriented = (pts) => (signed(pts) < 0 ? [...pts].reverse() : pts);
function runsOf(flags, want) {
  const count = flags.length;
  const runs = [];
  const start = flags.findIndex((flag, index) => flag !== flags[(index + count - 1) % count]);
  if (start < 0) return flags[0] === want ? [Array.from({ length: count + 1 }, (_, index) => index % count)] : [];
  let run = null;
  for (let step = 0; step < count; step++) {
    const index = (start + step) % count;
    if (flags[index] === want) {
      if (!run) run = [index];
      run.push((index + 1) % count);
    } else if (run) {
      runs.push(run);
      run = null;
    }
  }
  if (run) runs.push(run);
  return runs;
}
const W3 = (F, s, [x, y]) => [F.o[0] + F.a[0] * s + F.u[0] * x + F.v[0] * y, F.o[1] + F.a[1] * s + F.u[1] * x + F.v[1] * y, F.o[2] + F.a[2] * s + F.u[2] * x + F.v[2] * y];
function prismPaths(F, poly, s0, s1) {
  const ring = signed(poly) > 0 ? poly : [...poly].reverse();
  const n = ring.length;
  const capNear = dot3(F.a, V) > 0;
  const [nearS, farS] = capNear ? [s1, s0] : [s0, s1];
  const near = ring.map((p) => at(W3(F, nearS, p)));
  const far = ring.map((p) => at(W3(F, farS, p)));
  const normals = ring.map(([x0, y0], i) => {
    const [x1, y1] = ring[(i + 1) % n];
    return unit3(add3(mul3(F.u, y1 - y0), mul3(F.v, -(x1 - x0))));
  });
  const facing = normals.map((m) => dot3(m, V) > 1e-9);
  const outline = [];
  const crease = [];
  for (const run of runsOf(facing, false)) outline.push(k.pathOf(run.map((i) => near[i])));
  for (const run of runsOf(facing, true)) {
    crease.push(k.pathOf(run.map((i) => near[i])));
    outline.push(k.pathOf(run.map((i) => far[i])));
  }
  for (let i = 0; i < n; i++) if (facing[(i + n - 1) % n] !== facing[i]) outline.push(k.pathOf([near[i], far[i]]));
  const parts = [k.pathOf(screenOriented(near), true), k.pathOf(screenOriented(far), true)];
  const buckets = [[], [], [], [], []];
  for (let i = 0; i < n; i++) {
    if (!facing[i]) continue;
    const quad = screenOriented([near[i], near[(i + 1) % n], far[(i + 1) % n], far[i]]);
    parts.push(k.pathOf(quad, true));
    buckets[G.toneOf(normals[i], P)].push(k.pathOf(quad, true));
  }
  const capTone = G.toneOf(capNear ? F.a : mul3(F.a, -1), P);
  const cap = k.pathOf(screenOriented(near), true);
  return { fill: parts.join(""), outline: outline.join(""), crease: crease.join(""), shades: buckets.map((b) => b.join("")), cap, capTone };
}
// A laser-cut sheet part: face in wood tone by facing, cut edges charred.
function sheetSvg(pp, { inner = "", tone = "mid" } = {}) {
  const parts = [`<path class="iso-fill" d="${pp.fill}"/>`];
  pp.shades.forEach((d, i) => d && parts.push(`<path class="iso-shade ply-edge" data-shade="${Math.min(i, 3)}" d="${d}"/>`));
  parts.push(`<path class="iso-top ply-face" data-c="${pp.capTone}" d="${pp.cap}"/>`);
  if (pp.crease) parts.push(`<path class="iso-line iso-crease" data-tone="faint" d="${pp.crease}"/>`);
  parts.push(inner);
  parts.push(`<path class="iso-line iso-edge" data-tone="${tone}" d="${pp.outline}"/>`);
  return `<g class="iso-solid">${parts.join("")}</g>`;
}
// A solid part with the kit's own shading.
function solidOfPrism(pp, style = {}) {
  const shades = [0, 1, 2, 3].map((i) => pp.shades[i]);
  const top = pp.shades[4];
  const capShade = pp.capTone;
  shades[Math.min(capShade, 3)] = capShade < 4 ? shades[capShade] + pp.cap : shades[Math.min(capShade, 3)];
  return k.solidSvg({ fill: pp.fill, outline: pp.outline, crease: pp.crease, top: capShade === 4 ? top + pp.cap : top, shades }, { tone: "mid", ...style });
}
const centroid = (F, poly, s0, s1) => W3(F, (s0 + s1) / 2, [poly.reduce((a, p) => a + p[0], 0) / poly.length, poly.reduce((a, p) => a + p[1], 0) / poly.length]);

function sheet(piece, F, poly, s0, s1, { inner, bias = 0, cls = "ply", ground = false, ref } = {}) {
  const pp = prismPaths(F, poly, s0, s1);
  const shape = A.prism(F, poly, s0, s1, { name: `${piece}.${serial}`, ground });
  put(piece, ref ?? centroid(F, poly, s0, s1), sheetSvg(pp, { inner: typeof inner === "function" ? inner(dot3(F.a, V) > 0 ? s1 : s0) : inner ?? "" }), [shape], { bias, cls });
  return shape;
}
function block(piece, F, poly, s0, s1, { style = {}, inner = "", bias = 0, cls = "", ref } = {}) {
  const pp = prismPaths(F, poly, s0, s1);
  const shape = A.prism(F, poly, s0, s1, { name: `${piece}.${serial}` });
  put(piece, ref ?? centroid(F, poly, s0, s1), solidOfPrism(pp, { ...style, inner }), [shape], { bias, cls });
  return shape;
}
function round(piece, F, s0, s1, r, { style = {}, inner = "", bias = 0, cls = "", ctl = "" } = {}) {
  const shape = A.disc(F, s0, s1, r, { name: `${piece}.${serial}` });
  put(piece, G.pointOf(F, (s0 + s1) / 2, 0, 0), k.solidSvg(G.disc(s0, s1, r, F, P), { tone: "mid", ...style, inner }), [shape], { bias, cls, ctl });
  return shape;
}
const rect = (u0, u1, v0, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
function rrect(u0, u1, v0, v1, r, steps = 4) {
  const out = [];
  const c = [[u1 - r, v0 + r, -90], [u1 - r, v1 - r, 0], [u0 + r, v1 - r, 90], [u0 + r, v0 + r, 180]];
  for (const [cx, cy, a0] of c) for (let i = 0; i <= steps; i++) {
    const a = ((a0 + (90 * i) / steps) * Math.PI) / 180;
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return out;
}
const frame = (o, a, u, v) => ({ o, a, u, v });
const lineOn = (F, s, pts, closed = false) => path3(pts.map((p) => W3(F, s, p)), closed);
const circlePts = (cx, cy, r, n = 40) => Array.from({ length: n }, (_, i) => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n)]);
function planeMatrix(o, ex, ey) {
  const p0 = at(o), px = at(add3(o, ex)), py = at(add3(o, ey));
  const f = (x) => x.toFixed(4);
  return `matrix(${f(px[0] - p0[0])} ${f(px[1] - p0[1])} ${f(py[0] - p0[0])} ${f(py[1] - p0[1])} ${p0[0].toFixed(2)} ${p0[1].toFixed(2)})`;
}

// ---------- side panels (Base/side_panel.svg, 72 pt per inch) ----------
const sideFile = readFileSync(join(SRC, "side_panel.svg"), "utf8");
const sideDs = [...sideFile.matchAll(/class="st1" d="([^"]+)"/g)].map((m) => m[1]);
const sideMain = sideDs.reduce((a, b) => (b.length > a.length ? b : a));
const toSide = ([px, py]) => [(px / 72) * U, (23.625 - py / 72) * U];
const SIDE = parsePath(sideMain)[0].map(toSide);
const SLOTS = sideDs.filter((d) => d !== sideMain).map((d) => parsePath(d)[0].map(toSide));
const STICKER_AT = [24, 36]; // y, z of its centre
const XF = (x0) => frame([x0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]);
const sideInner = (s) => Ln(SLOTS.map((slot) => lineOn(XF(0), s, slot, true)).join(""), { tone: "mid" });
sheet("sideL", XF(0), SIDE, -76.25, -75, { inner: sideInner, ground: true });
// NYC FIRST die-cut sticker on the right panel's outside face, below the shelf slots
const LOGO = readFileSync(join(HERE, "nycfirst-logo.svg"), "utf8").match(/<svg[^>]*>([\s\S]*)<\/svg>/)[1];
const STICKER = (() => {
  // 2.75 in wide (the logo art is 366 wide, centred on (249, 250)), slapped on a little crooked
  const sc = (2.75 * U) / 366, turn = (-7 * Math.PI) / 180, [c, n] = [Math.cos(turn) * sc, Math.sin(turn) * sc];
  const ex = [0, -c, -n], ey = [0, -n, -c]; // the logo's right and down, on the panel (y back-to-front is right-to-left here)
  const o = add3([76.3, ...STICKER_AT], add3(mul3(ex, -249), mul3(ey, -250)));
  const cut = LOGO.replace(/ fill="#[0-9a-f]+"/g, ""); // the logo's own outline, stroked fat, is the die line
  return `<g class="sticker" transform="${planeMatrix(o, ex, ey)}"><g class="sticker-edge">${cut}</g><g class="sticker-paper">${cut}</g>${LOGO}</g>`;
})();
sheet("sideR", XF(0), SIDE, 75, 76.25, { inner: (s) => sideInner(s) + (s === 76.25 ? STICKER : ""), ground: true });

// ---------- back halves and front apron ----------
const FY = (y0) => frame([0, y0, 0], [0, 1, 0], [1, 0, 0], [0, 0, 1]);
const flat = (file, x0, z0, hIn) => outlineOf(file).map(([x, y]) => [(x - x0) * U, z0 + (hIn - y) * U]);
sheet("backBot", FY(0), flat("back_bottom_half.svg", 7.5, 0, 11.8125), 0, T, { ground: true });
const FRONT_Y = 118.125;
sheet("apron", FY(0), flat("front_bottom_apron.svg", 7.625, 0, 8.625), FRONT_Y - T, FRONT_Y, { ground: true });

// ---------- laptop shelf, in the 45 deg slots ----------
const SHELF_O = [0, (130.5 / 72) * U, (23.625 - 864 / 72) * U]; // slot centreline start
const SF = frame(SHELF_O, N_SHELF, [1, 0, 0], ALONG);
const shelfPoly = outlineOf("laptop_shelf.svg").map(([x, y]) => [(x - 7.75) * U, y * U]);
const clampU = (poly, lim) => poly.map(([u, v]) => [Math.max(-lim, Math.min(lim, u)), v]);
sheet("shelf", SF, clampU(shelfPoly, 76.25), -T / 2, T / 2, { ground: true });
for (const [v0, v1] of [[6.25, 13.75], [46.25, 53.75], [86.25, 93.75]]) {
  sheet("shelf", SF, rect(76.25, 77.5, v0, v1), -T / 2, T / 2);
  sheet("shelf", SF, rect(-77.5, -76.25, v0, v1), -T / 2, T / 2);
}

// ---------- MacBook Pro 16 (14.01 x 9.77 in, base 0.43, lid 0.24) ----------
const LW = 140.1 / 2, LD = 97.7, LB = 4.3, LL = 2.4, LV0 = 1.2;
const LF = frame(add3(SHELF_O, mul3(N_SHELF, T / 2)), N_SHELF, [1, 0, 0], ALONG);
const keys = [];
{
  const kw = 7.3, pitch = 7.5, rows = [[14, 4], [14, 6.6], [14, 6.6], [13, 6.6], [12, 6.6], [10, 6.6]];
  let v = LV0 + 6;
  for (const [count, h] of rows) {
    const width = count * pitch;
    for (let i = 0; i < count; i++) keys.push(rrect(-width / 2 + i * pitch + 0.3, -width / 2 + i * pitch + kw, v, v + h - 0.6, 0.6, 2));
    v += h + 0.6;
  }
}
const deckInner = Ln(
  keys.map((key) => lineOn(LF, LB, key, true)).join("") +
    lineOn(LF, LB, rrect(-30.5, 30.5, LV0 + 54, LV0 + 93, 2), true),
  { tone: "lo" },
) + Dots([...Array(90).keys()].flatMap((i) => {
  const col = i % 3, row = Math.floor(i / 3);
  return [-1, 1].map((side) => at(W3(LF, LB, [side * (60 + col * 2.4), LV0 + 7 + row * 1.45])));
}), { size: 0.35, tone: "lo" });
block("laptop", LF, rrect(-LW, LW, LV0, LV0 + LD, 3), 0, LB, { style: { tone: "hi" }, inner: deckInner, cls: "alu" });
const HINGE = W3(LF, LB, [0, LV0]);
{
  const plan = { x: -LW, y: HINGE[1] - LL, w: 2 * LW, d: LL, r: 0.8 };
  const z0 = HINGE[2], z1 = z0 + LD;
  const face = HINGE[1];
  const scr = [[-67, z0 + 5], [67, z0 + 5], [67, z1 - 3], [-67, z1 - 3]];
  const screen = `<path class="lcd" d="${path3(scr.map(([x, z]) => [x, face, z]), true)}"/>`;
  // The live arcade site, laid out at a laptop-sized SCREEN_W and mapped onto the lid. The view is a
  // parallel projection, so a flat rectangle lands on screen as a plain affine matrix: no perspective needed.
  // `?cabinet` makes the arcade embed games so their key presses reach this page (see CABINET in ../kiosk.js).
  const SCREEN_W = 1280, sw = 134, sh = z1 - 3 - (z0 + 5), SCREEN_H = Math.round((SCREEN_W * sh) / sw);
  const ui = `<foreignObject class="screen" width="${SCREEN_W}" height="${SCREEN_H}" transform="${planeMatrix([-67, face, z1 - 3], [sw / SCREEN_W, 0, 0], [0, 0, -sh / SCREEN_H])}"><iframe xmlns="http://www.w3.org/1999/xhtml" src="../arcade?cabinet" title="D13 Arcade, on the cabinet's screen" allow="autoplay"></iframe></foreignObject>`;
  const shape = A.slab(plan, z0, LD, { name: `laptop.lid` });
  put("laptop", [0, face - LL / 2, (z0 + z1) / 2], k.solidSvg(k.slabOf(plan, z0, LD, P, 3), { tone: "hi", inner: screen + ui }), [shape], { cls: "alu" });
}

// ---------- control board (faceplate_v5.ai: 15 x 10 in, top edge = back) ----------
const BOARD_FRONT = [0, SLOPE_B[0] + DB[1] * 3, SLOPE_B[1] + DB[2] * 3];
const BO = [-75, BOARD_FRONT[1] - DB[1] * 100, BOARD_FRONT[2] - DB[2] * 100];
const BF = frame(BO, NB, [1, 0, 0], DB);
const BT = T; // top surface s
const fp = (x, y) => [x * U, y * U]; // faceplate inches -> board (u, v)
const STICK = fp(3.78, 6.44);
// ctl: which MakeCode input presses it. ponytail: A/B/menu by guess (greens = play buttons, B left of A as on MakeCode's pad); exit = Esc per KIOSK.md
const BUTTONS = [
  { at: fp(12.38, 4.0), c: "yel", ctl: "menu" },
  { at: fp(13.93, 4.0), c: "yel", ctl: "exit" },
  { at: fp(10.67, 5.83), c: "grn", ctl: "a" },
  { at: fp(9.68, 7.09), c: "grn", ctl: "b" },
];
const engrave = [];
const S2 = 1 / 44.44; // faceplate render px -> inch
const bracketCorner = (cx, cy, sx, sy) => {
  for (const off of [0, 10]) {
    const x = cx + sx * off, y = cy + sy * off;
    engrave.push([fp((x + sx * (71 - off)) * S2, y * S2), fp(x * S2, y * S2), fp(x * S2, (y + sy * (69 - off)) * S2)]);
  }
};
bracketCorner(22, 153, 1, 1);
bracketCorner(314, 153, -1, 1);
bracketCorner(22, 420, 1, -1);
bracketCorner(314, 420, -1, -1);
const tri = (cx, cy, dx, dy) => {
  const s = 12 * S2, w = 11 * S2;
  const tip = [cx + dx * s, cy + dy * s], b1 = [cx - dx * s + dy * w, cy - dy * s + dx * w], b2 = [cx - dx * s - dy * w, cy - dy * s - dx * w];
  return [tip, b1, b2].map(([x, y]) => fp(x, y));
};
const arrows = [tri(168 * S2, 174 * S2, 0, -1), tri(168 * S2, 402 * S2, 0, 1), tri(55 * S2, 286 * S2, -1, 0), tri(284 * S2, 286 * S2, 1, 0)];
const rings = [0.81, 0.7, 0.59, 0.48].map((r) => circlePts(STICK[0], STICK[1], r * U, 56));
const boardInner = (s) =>
  Ln(engrave.map((pl) => lineOn(BF, s, pl)).join("") + rings.map((ring) => lineOn(BF, s, ring, true)).join(""), { tone: "mid", free: true }) +
  `<path class="burn" d="${arrows.map((t) => lineOn(BF, s, t, true)).join("")}${lineOn(BF, s, circlePts(STICK[0], STICK[1], 3.4, 28), true)}"/>`;
sheet("board", BF, rect(0, 150, 0, 100), 0, BT, { inner: boardInner });
const boardPt = ([u, v], s) => W3(BF, s, [u, v]);
const along = (p) => frame(p, NB, [1, 0, 0], DB);
// joystick, above the board
const NUTS = [[-9.5, -8], [9.5, -8], [-9.5, 8], [9.5, 8]];
for (const [du, dv] of NUTS) round("board", along(boardPt([STICK[0] + du, STICK[1] + dv], BT)), 0, 1.6, 2.2, { style: { tone: "mid" }, cls: "chrome" });
round("board", along(boardPt(STICK, BT)), 0, 15.5, 1.6, { style: { tone: "hi" }, cls: "chrome", ctl: "stick" });
{
  const c = add3(boardPt(STICK, BT), mul3(NB, 15.5 + 6.2));
  put("board", c, k.solidSvg(G.sphereOf(c, 6.9, P, { steps: 40 }), { tone: "hi" }), [A.ball(c, 6.9, { name: "board.ball" })], { cls: "red", ctl: "ball" });
}
// buttons: bezel + plunger above, nut + housing + microswitch below
for (const b of BUTTONS) {
  const F = along(boardPt(b.at, BT));
  round("board", F, 0, 1.2, 6.4, { style: { tone: "mid" }, cls: "chrome" });
  round("board", F, 1.2, 3.4, 4.8, { style: { tone: "hi" }, cls: b.c, ctl: b.ctl });
  const Fb = along(boardPt(b.at, 0));
  round("board", Fb, -3.2, 0, 7.2, { style: { tone: "mid" }, cls: "blk" });
  round("board", Fb, -13, -3.2, 5.3, { style: { tone: "mid" }, cls: b.c });
  round("board", Fb, -14, -13, 4.9, { style: { tone: "mid" }, cls: "pcbg" });
}
// joystick body under the board: mount plate, gate housing, shaft stub
{
  block("board", BF, rect(STICK[0] - 17, STICK[0] + 17, STICK[1] - 19, STICK[1] + 19), -0.8, 0, { style: { tone: "mid" }, inner: "" });
  block("board", BF, rect(STICK[0] - 12, STICK[0] + 12, STICK[1] - 12, STICK[1] + 12), -11, -0.8, { style: { tone: "mid" }, cls: "gate" });
  round("board", along(boardPt(STICK, -11)), -6, 0, 1.6, { style: { tone: "hi" }, cls: "chrome", ctl: "stick" }); // below the pivot, so the shear swings it the other way
}
// velcro pads on the board's underside, over the brackets
const PAD_V = [58, 86];
for (const u0 of [2, 140]) block("board", BF, rect(u0, u0 + 8, PAD_V[0], PAD_V[1]), -0.8, 0, { style: { tone: "lo" }, cls: "velcro" });

// ---------- Pro Micro on perfboard, standoffs to the board ----------
{
  const c = [70, 50];
  const pb = rect(c[0] - 8, c[0] + 8, c[1] - 17, c[1] + 17);
  for (const [du, dv] of [[-6, -15], [6, -15], [-6, 15], [6, 15]]) round("pcb", along(boardPt([c[0] + du, c[1] + dv], -4.6)), 0.6, 4.6, 0.9, { style: { tone: "mid" } });
  const holes = [];
  for (let i = 0; i < 6; i++) for (let j = 0; j < 14; j++) holes.push(at(boardPt([c[0] - 6.25 + i * 2.5, c[1] - 16 + j * 2.4], -4)));
  block("pcb", BF, pb, -4.6, -4, { style: { tone: "mid" }, cls: "pcbb", inner: Dots(holes, { size: 0.3, tone: "lo" }) });
  block("pcb", BF, rect(c[0] - 3.6, c[0] + 3.6, c[1] - 16.5, c[1] - 3.4), -4, -3.4, { style: { tone: "mid" }, cls: "pcbb" });
  block("pcb", BF, rect(c[0] - 1.6, c[0] + 1.6, c[1] - 17.4, c[1] - 15.6), -3.4, -2.4, { style: { tone: "hi" }, cls: "chrome" });
  block("pcb", BF, rect(c[0] - 1.2, c[0] + 1.2, c[1] - 11.2, c[1] - 8.8), -3.4, -3.0, { style: { tone: "hi" }, cls: "blk" });
  for (let r = 0; r < 4; r++) for (const du of [-2.2, 2.2]) block("pcb", BF, rect(c[0] + du - 1.7, c[0] + du + 1.7, c[1] - 1 + r * 4.4, c[1] + 2.2 + r * 4.4), -4, -1.8, { style: { tone: "mid" } });
}

// ---------- 3D-printed velcro brackets, glued inside each wall ----------
{
  const zt = (v) => W3(BF, -1.6, [0, v]); // bracket top follows the board, below its pads
  const a = zt(PAD_V[0] - 6), b = zt(PAD_V[1] + 4);
  const zb = b[2] - 9;
  const poly = [[a[1], a[2]], [b[1], b[2]], [b[1], zb], [a[1], zb]];
  for (const [piece, x0, x1] of [["bracketL", -75, -66], ["bracketR", 66, 75]]) {
    block(piece, XF(0), poly, x0, x1, { style: { tone: "mid" }, cls: "blk" });
    const u0 = piece === "bracketL" ? 2 : 140; // velcro mate, under the board's pad
    block(piece, BF, rect(u0, u0 + 8, PAD_V[0], PAD_V[1]), -1.6, -0.8, { style: { tone: "lo" }, cls: "velcro" });
  }
}

// ---------- marquee box ----------
const MZ = 235; // bottom of the marquee's lowest teeth (they drop into the side panels' top notches)
const capPoly = outlineOf("right_side_top_cap.svg").map(([x, y]) => [x * U, MZ + (4.25 - y) * U]);
sheet("mcapL", XF(0), capPoly, -76.25, -75);
sheet("mcapR", XF(0), capPoly, 75, 76.25);
// engraved front (woodcuts 8_6/roof-frontsign_laser.svg, 96 px per inch)
{
  const signFile = pathsIn("roof-frontsign_laser.svg").flatMap(parsePath).map((pts) => pts.map(([x, y]) => [x / 96, y / 96]));
  const inSign = (pts) => pts.every(([, y]) => y > 7.1 && y < 11.5);
  const outline = signFile.filter((p) => p.length > 8 && inSign(p))[0];
  const lines = [...readFileSync(join(SRC, "roof-frontsign_laser.svg"), "utf8").matchAll(/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"/g)]
    .map((m) => [[+m[1] / 96, +m[2] / 96], [+m[3] / 96, +m[4] / 96]])
    .filter(inSign);
  const toW = ([x, y]) => [(x - 0.10 - 7.625) * U, MZ + (4.25 - (y - 7.21)) * U];
  const FRONT = 68.125;
  const inner = (s) => Ln(lines.map((l) => path3(l.map(toW).map(([x, z]) => [x, s, z]))).join(""), { tone: "mid", free: true });
  sheet("mfront", FY(0), outline.map(toW), FRONT - T, FRONT, { inner });
  // roof: same 8_6 sheet, stretched 1.7% so its edge notches meet the side caps
  const roof = signFile.filter((p) => p.length > 8 && p.every(([, y]) => y < 7.1))[0];
  const RZ = MZ + 42.5 - T;
  sheet("roof", frame([0, 0, RZ], [0, 0, 1], [1, 0, 0], [0, 1, 0]), roof.map(([x, y]) => [(x - 0.10 - 7.5) * U * (152.5 / 150), (y - 0.21) * U]), 0, T);
}
{
  const back = outlineOf("front_top_cap.svg").map(([x, y]) => [Math.max(-75, Math.min(75, (x - 7.625) * U)), MZ + (4.25 - y) * U]);
  sheet("mback", FY(0), clean(back), 0, T);
  const under = outlineOf("underhangRoof_15x5_1875.svg").map(([x, y]) => [(x - 7.5) * U, 68.125 - (5.1875 - y) * U]);
  sheet("under", frame([0, 0, MZ], [0, 0, 1], [1, 0, 0], [0, 1, 0]), under, 0, T);
}
// 3D-printed sign
{
  const plan = { x: -37, y: 68.125, w: 74, d: 2.5, r: 1.2 };
  const z0 = 250.5, h = 11;
  const face = plan.y + plan.d;
  const rim = path3([[-35.2, face, z0 + 1.6], [35.2, face, z0 + 1.6], [35.2, face, z0 + h - 1.6], [-35.2, face, z0 + h - 1.6]], true);
  const text = `<text class="plaque-text" transform="${planeMatrix([0, face, z0 + 2.9], [1, 0, 0], [0, 0, -1])}" font-size="7.4" text-anchor="middle">D13 Arcade</text>`;
  put("plaque", [0, plan.y + 1.25, z0 + h / 2], k.solidSvg(k.slabOf(plan, z0, h, P, 3), { tone: "mid", inner: Ln(rim, { tone: "mid" }) + text }), [A.slab(plan, z0, h, { name: "plaque" })], { cls: "red" });
}

// ---------- settle depth from geometry, emit ----------
// ponytail: coarse depth grid (step 1.5) and sparse states; large flat panels make the default 0.25 grid take minutes
const DEPTH_STATES = [0, 0.2, 0.4, 0.6, 0.8, 1, ...A.springStates(STAGGER, { ...SPRING, stride: 10 }), ...A.prefixStates(STAGGER, { shares: [0.5, 1] })];
const t0 = Date.now();
if (!process.argv.includes("--fast")) A.settle(R, P, { states: DEPTH_STATES, step: 1.5, least: 4 });
console.log(`settled ${R.items.length} items over ${DEPTH_STATES.length} states in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
R.items.sort((a, b) => a.key - b.key);
const groupsSvg = R.items.map((item, i) => {
  const [mx, my, mz] = item.move;
  return `<g class="it" data-piece="${item.piece}" data-g="${PIECES[item.piece].g}" data-k="${item.key.toFixed(3)}" data-m="${mx.toFixed(2)},${my.toFixed(2)},${mz.toFixed(2)}" data-i="${i}">${item.svg}</g>`;
});
// assembled view box: same camera, cropped to the cabinet at the card's aspect
const restBox = (() => {
  const pts = REST_PTS.map(at);
  const pad = 12; // tight: the page wants the cabinet as big as it can go
  let [x0, y0, x1, y1] = [Math.min(...pts.map((p) => p[0])) - pad, Math.min(...pts.map((p) => p[1])) - pad, Math.max(...pts.map((p) => p[0])) + pad, Math.max(...pts.map((p) => p[1])) + pad];
  const w = Math.max(x1 - x0, ((y1 - y0) * W) / H), h = (w * H) / W;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return [cx - w / 2, cy - h / 2, w, h].map((v) => +v.toFixed(2));
})();
// the cabinet's right edge, top and bottom: the page lines its info box up with it (live.js align)
const EDGE = (() => {
  const [x, y] = [[-77, 0], [77, 0], [-77, 121], [77, 121]].reduce((a, b) => (at([...b, 0])[0] > at([...a, 0])[0] ? b : a));
  return [at([x, y, MARQ_TOP]), at([x, y, 0])];
})();
const halo = `<path class="iso-halo" d="${k.haloOf({ x: -76, y: 0, w: 152, d: 118, r: 4 }, 0, 1, P)}"/>`;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" class="iso-svg ab-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Exploded isometric view of the D13 Arcade cabinet: two laser-cut side panels, a lower back panel, a front apron, a 45 degree laptop shelf holding a 16 inch MacBook Pro, a control board with a joystick, four buttons and an Arduino Pro Micro, two 3D-printed velcro brackets, and a five-piece marquee box with a red D13 Arcade sign.">${halo}<g class="ab-parts">${groupsSvg.join("")}</g></svg>`;

const unit = (v) => {
  const o = at([0, 0, 0]), p = at(v);
  return [p[0] - o[0], p[1] - o[1]];
};
const DATA = { box: [restBox, [0, 0, W, H]], edge: EDGE, V, EX: unit([1, 0, 0]), EY: unit([0, 1, 0]), EZ: unit([0, 0, 1]), stagger: STAGGER, spring: SPRING, late: { laptop: 0.55 }, // s: assembling, the laptop waits for the cabinet before it slides in
  groups: GROUPS,
  // joystick shear (pivot at the board top, axis to the ball centre, 5.6 units of throw ≈ 15°) and plunger travel, in SVG units
  ctl: { pivot: at(boardPt(STICK, BT)), axis: unit(mul3(NB, 15.5 + 6.2)), u: unit([5.6, 0, 0]), v: unit(mul3(DB, 5.6)), press: unit(mul3(NB, -2)) },
  pieces: Object.fromEntries(Object.entries(PIECES).map(([id, p]) => [id, { g: p.g }])) };

const pad2 = (i) => String(i + 1).padStart(2, "0");
const PARTS = GROUPS.map((g, i) => `<li><button type="button" class="ab-part" data-g="${g.id}"><span class="ab-num">${pad2(i)}</span><span class="ab-name">${g.name}</span><span class="ab-spec">${g.say.split(" · ").slice(1).join(" · ")}</span></button></li>`).join("");
// the cabinet's own controls, coloured as built; each cap lights up while its own key is held (live.js matches data-code to KeyboardEvent.code)
// one drawn pixel arrow for all four, so ← → match ↑ ↓ (the pixel font only draws ↑ ↓)
const arrow = (turn, name) => `<svg class="cab-arrow" viewBox="0 0 7 7" role="img" aria-label="${name}"><path transform="rotate(${turn} 3.5 3.5)" d="M3 0h1v1h1v1h1v1h1v1H5v3H2V4H0V3h1V2h1V1h1z"/></svg>`;
const CAPS = { ArrowLeft: arrow(270, "Left"), ArrowUp: arrow(0, "Up"), ArrowDown: arrow(180, "Down"), ArrowRight: arrow(90, "Right"), Escape: "Esc" };
const cap = (code) => `<kbd data-code="${code}">${CAPS[code] ?? code.replace(/^Key/, "")}</kbd>`;
const CONTROLS = [
  ["red", "Move", "joystick", [["ArrowLeft", "ArrowUp", "ArrowDown", "ArrowRight"], ["KeyW", "KeyA", "KeyS", "KeyD"]]],
  ["grn", "A", "button", [["Space"], ["KeyZ"]]],
  ["grn", "B", "button", [["Enter"], ["KeyX"]]],
  ["yel", "Menu", "button", [["KeyM"]]],
  ["yel", "Exit", "button", [["Escape"]]],
].map(([c, label, kind, sets]) => `<li class="cab-key"><span class="cab-dot ${c}" aria-hidden="true"></span><span class="cab-label">${label} <span class="cab-kind">${kind}</span></span><span class="cab-caps">${sets.map((keys, i) => `<span class="cab-set">${i ? `<span class="cab-or">/</span>` : ""}${keys.map(cap).join("")}</span>`).join("")}</span></li>`).join("");
const foot = `<div class="cab-foot" aria-hidden="true"><span data-hint></span><span data-readout></span></div>`;
const EYE = `<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M1.5 12S5.5 5 12 5s10.5 7 10.5 7-4 7-10.5 7S1.5 12 1.5 12z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3.4" fill="currentColor"/></svg>`;
const stage = `<div class="ab-stage" role="img" aria-label="D13 Arcade cabinet with the arcade playing on its laptop screen. MakeCode Arcade keys play the game and work the joystick and buttons: arrows or WASD, Space or Z for A, Enter or X for B, M for menu, Escape for exit.">${svg}</div>`;
const caption =
  "Laser-cut from 1/8 in plywood and held together by finger joints and tabs, no screws. The 16 in MacBook Pro sits on a shelf whose tabs lock into 45° slots in both side panels; opened to 135°, its lid stands upright inside the side panels' C-shaped cutout. The back is closed only below the shelf, so the laptop slides in from behind and down the shelf. The control board slides in over the keyboard and is held by velcro on two 3D-printed brackets glued inside the walls. Under it, an Arduino Pro Micro on a perfboard takes the joystick and the four buttons through 8 JST plugs. Overall 15.25 × 11.81 × 27.75 in.";
// no nav bar: the buttons sit on the info box. Zoomed, a back arrow takes the corner
const tools = `<div class="cab-tools"><button type="button" class="cab-btn cab-eye" data-zoom aria-label="Look closer" title="Look closer">${EYE}</button><button type="button" class="cab-btn" data-explode>Explode</button><button type="button" class="cab-btn" data-info aria-pressed="false">Info</button><a class="cab-btn cab-play" href="../arcade">Play Arcade</a></div>`;
const top = `<button type="button" class="cab-btn cab-unzoom" data-unzoom aria-label="Back" title="Back"><span class="ico">←</span></button>`;
const side = `<aside class="cab-side">${tools}<div class="cab-box"><svg class="cab-frame" aria-hidden="true"><rect pathLength="1"/></svg><div class="cab-info"><section class="cab-sec"><h2 class="cab-h">Controls</h2><ul class="cab-keys">${CONTROLS}</ul></section><section class="cab-sec"><h2 class="cab-h">Parts</h2><ol class="ab-parts-list">${PARTS}</ol></section><section class="cab-sec cab-how"><h2 class="cab-h">How it's built</h2>${caption.split(/(?<=\.) /).map((line) => `<p class="cab-about">${line}</p>`).join("")}</section></div></div>${foot}</aside>`;
const body = `${top}<div class="cab ab"><figure class="iso-figure"><div class="iso-plate">${stage}</div></figure>${side}</div>`;
const CSS = readFileSync(join(HERE, "cabinet.css"), "utf8");
const LIVE = readFileSync(join(HERE, "live.js"), "utf8").replace("__DATA__", JSON.stringify(DATA));
const page = k.pageHtml({ title: "D13 Arcade Cabinet", theme: "light", body: `<link rel="stylesheet" href="style.css"><style>${CSS}</style>${body}`, script: LIVE, width: 900 });
// set-base.sh stamps <base> after <head>, on its own line: keep the head tag alone on a line so the stamp is idempotent
// two looks of one page, until one wins: arcade (black, the site's own) and paper (the drawing's)
for (const [file, look] of [["cabinet.html", "arcade"], ["cabinet-paper.html", "paper"]])
  writeFileSync(join(HERE, "..", file), page.replace("<head>", "<head>\n<!-- Generated by cabinet-src/build.mjs. Do not edit: change the source and rebuild. -->").replace('<body class="iso"', `<body class="iso" data-look="${look}"`));
console.log("wrote ../cabinet.html + ../cabinet-paper.html", `${(page.length / 1024).toFixed(0)} KB`, `${R.items.length} items`);
if (!process.argv.includes("--fast")) A.auditOrExit(R, P);
