// Self-check for modules/dxf.js — run: node --no-warnings laser-maker/tools/dxf-check.mjs
import assert from 'node:assert/strict';
import { dxfToSVG } from '../modules/dxf.js';

const dxf = (ents, units = 1) => [
  '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', String(units), '0', 'ENDSEC',
  '0', 'SECTION', '2', 'ENTITIES', ...ents.flat().map(String), '0', 'ENDSEC', '0', 'EOF',
].join('\n');

const paths = svg => [...svg.matchAll(/ d="([^"]+)"/g)].map(m => m[1]);
const nums = s => s.match(/-?[\d.]+/g).map(Number);

// Line 0,0 → 4,2 in inches: bounds 4×2 in, Y flipped (start is bottom-left).
let r = dxfToSVG(dxf([['0', 'LINE', '8', '0', '10', 0, '20', 0, '11', 4, '21', 2]]));
assert.equal(r.count, 1);
assert.match(r.svg, /width="101.6mm" height="50.8mm" viewBox="0 0 4 2"/);
assert.equal(paths(r.svg)[0], 'M0,2 L4,0');

// Unitless → mm; unsupported entities reported, not fatal.
r = dxfToSVG(dxf([['0', 'TEXT', '10', 0, '20', 0, '1', 'hi'], ['0', 'LINE', '10', 0, '20', 0, '11', 10, '21', 0]], 0));
assert.deepEqual(r.skipped, ['TEXT']);
assert.match(r.svg, /width="10mm"/);

// Quarter arc r=1 at origin, 0°→90° CCW: (1,0) → (0,1). Y-up CCW = sweep 0.
r = dxfToSVG(dxf([['0', 'ARC', '10', 0, '20', 0, '40', 1, '50', 0, '51', 90]]));
assert.equal(paths(r.svg)[0], 'M1,1 A1,1,0,0,0,0,0');

// Mirrored OCS arc (230 = -1): lands between (0,1) and (-1,0), drawn CCW in WCS.
r = dxfToSVG(dxf([['0', 'ARC', '10', 0, '20', 0, '40', 1, '50', 0, '51', 90, '230', -1]]));
assert.equal(paths(r.svg)[0], 'M1,0 A1,1,0,0,0,0,1'); // bounds x -1..0 → 0..1, y 0..1 flipped

// Circle: 4 quarter arcs, closed, bounds = diameter.
r = dxfToSVG(dxf([['0', 'CIRCLE', '10', 5, '20', 5, '40', 2]]));
assert.match(r.svg, /viewBox="0 0 4 4"/);
assert.equal((paths(r.svg)[0].match(/A/g) || []).length, 4);
assert.ok(paths(r.svg)[0].endsWith('Z'));

// Closed LWPOLYLINE, bulge 1 on first edge = semicircle bulging right of (0,0)→(2,0), i.e. down to y=-1.
r = dxfToSVG(dxf([['0', 'LWPOLYLINE', '90', 3, '70', 1,
  '10', 0, '20', 0, '42', 1, '10', 2, '20', 0, '10', 2, '20', 2]]));
assert.match(r.svg, /viewBox="0 0 2 3"/); // y from -1 (arc bottom) to 2
assert.ok(paths(r.svg)[0].endsWith('Z'));

// POLYLINE + VERTEX + SEQEND is consumed as one path.
r = dxfToSVG(dxf([['0', 'POLYLINE', '70', 0], ['0', 'VERTEX', '10', 0, '20', 0], ['0', 'VERTEX', '10', 3, '20', 0],
  ['0', 'SEQEND'], ['0', 'LINE', '10', 0, '20', 0, '11', 0, '21', 1]]));
assert.equal(r.count, 2);
assert.deepEqual(r.skipped, []);

// Clamped cubic spline with 4 control points = Bézier: passes ends, midpoint = (P0+3P1+3P2+P3)/8.
r = dxfToSVG(dxf([['0', 'SPLINE', '70', 8, '71', 3, '72', 8, '73', 4,
  '40', 0, '40', 0, '40', 0, '40', 0, '40', 1, '40', 1, '40', 1, '40', 1,
  '10', 0, '20', 0, '10', 0, '20', 4, '10', 4, '20', 4, '10', 4, '20', 0]]));
const sp = nums(paths(r.svg)[0]);
assert.deepEqual(sp.slice(0, 2), [0, 3]);          // (0,0) flipped, height 3 (max y of curve)
assert.deepEqual(sp.slice(-2), [4, 3]);            // (4,0)
const mid = sp.slice(2 * 16, 2 * 16 + 2);           // sample 16 of 32 = t 0.5
assert.deepEqual(mid, [2, 0]);                      // (2,3) → y flipped to 0

// Nothing drawable → svg null.
assert.equal(dxfToSVG('garbage').svg, null);

console.log('dxf-check: ok');
