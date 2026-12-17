// Self-check for modules/curve-bend.js — run: node --no-warnings laser-maker/tools/curve-bend-check.mjs
import assert from 'node:assert/strict';
import { moveHandles, bendCurve, grabT } from '../modules/curve-bend.js';

const parse = d => [...d.matchAll(/([MLCZ])([^MLCZ]*)/g)].map(([, cmd, args]) => {
  if (cmd === 'Z') return { isZ: true };
  const nums = args.trim().split(/[\s,]+/).map(Number);
  return { cmd, nums, x: nums.at(-2), y: nums.at(-1) };
});
const WAVE = parse('M 0 0 C 0 -10 10 -20 20 -20 C 40 -20 40 0 60 0'); // smooth at 20,-20

assert.equal(moveHandles(WAVE, [{ si: 1, role: 'cp2', dx: 10, dy: -10 }]), 'M 0 0 C 0 -10 20 -30 20 -20 C 20 0 40 0 60 0', 'partner turns, keeps its length');
assert.equal(moveHandles(WAVE, [{ si: 2, role: 'cp1', dx: -20, dy: 20 }]), 'M 0 0 C 0 -10 20 -30 20 -20 C 20 0 40 0 60 0', 'and the other way');
assert.equal(moveHandles(WAVE, [{ si: 1, role: 'cp2', dx: 10, dy: -10 }], true), 'M 0 0 C 0 -10 20 -30 20 -20 C 40 -20 40 0 60 0', 'Alt splits them');
const CORNER = parse('M 0 0 C 0 -10 10 -20 20 -20 C 20 0 40 0 60 0');
assert.equal(moveHandles(CORNER, [{ si: 1, role: 'cp2', dx: 5, dy: 0 }]), 'M 0 0 C 0 -10 15 -20 20 -20 C 20 0 40 0 60 0', 'corner point: partner stays');

// Closed loop: smooth point at M pairs the first and the last curve.
const EYE = parse('M 0 0 C 0 -10 20 -10 20 0 C 20 10 0 10 0 0 Z');
assert.equal(moveHandles(EYE, [{ si: 1, role: 'cp1', dx: 10, dy: 10 }]), 'M 0 0 C 10 0 20 -10 20 0 C 20 10 -10 0 0 0 Z');
assert.equal(moveHandles(EYE, [{ si: 2, role: 'cp2', dx: -10, dy: -10 }]), 'M 0 0 C 10 0 20 -10 20 0 C 20 10 -10 0 0 0 Z');

// Bending: the grabbed spot follows the pointer exactly, ends stay.
const ONE = parse('M 0 0 C 0 -20 40 -20 40 0');
const at = (n, t) => [0, 1].map(k => 3 * (1 - t) ** 2 * t * n[k] + 3 * (1 - t) * t * t * n[2 + k] + t ** 3 * n[4 + k]);
for (const t of [0.2, 0.5, 0.8]) {
  const [a, b] = [at(ONE[1].nums, t), at(parse(bendCurve(ONE, 1, t, 3, -7))[1].nums, t)];
  assert.ok(Math.hypot(b[0] - a[0] - 3, b[1] - a[1] + 7) < 0.01);
}
assert.ok(Math.abs(grabT(ONE, 1, { x: 20, y: -15 }) - 0.5) < 0.02);
console.log('curve-bend: ok');
