// Self-check for modules/anchor-delete.js — run: node --no-warnings laser-maker/tools/anchor-delete-check.mjs
import assert from 'node:assert/strict';
import { deleteAnchors } from '../modules/anchor-delete.js';

// Same output shape as select.js _parseAllPathSegs, for absolute input.
const parse = d => [...d.matchAll(/([MLCSQTAZ])([^MLCSQTAZ]*)/g)].map(([, cmd, args]) => {
  if (cmd === 'Z') return { isZ: true, rawSegment: 'Z' };
  const nums = args.trim().split(/[\s,]+/).map(Number);
  return { cmd, nums, x: nums.at(-2), y: nums.at(-1), rawSegment: `${cmd} ${nums.join(' ')}` };
});
const del = (d, anchors, { corners, edges } = {}) => deleteAnchors(parse(d), corners, anchors, edges);

const OUTER = 'M 0 0 L 100 0 L 100 100 L 0 100 Z';
const HOLE = 'M 60 60 L 60 80 L 80 80 L 80 60 Z';

// The reported bug: all of the hole's anchors → only the hole goes, outline untouched.
assert.equal(del(`${OUTER} ${HOLE}`, [4, 5, 6, 7]).d, OUTER);
assert.equal(del(`${HOLE} ${OUTER}`, [0, 1, 2, 3]).d, OUTER, 'hole listed first');
assert.equal(del(OUTER, [0, 1, 2, 3]).d, '', 'everything picked');

// Some anchors → they go with the lines touching them, and the line opens.
assert.equal(del(OUTER, [1]).d, 'M 100 100 L 0 100 L 0 0');
assert.equal(del(OUTER, [0]).d, 'M 100 0 L 100 100 L 0 100');
assert.equal(del(OUTER, [0, 2]).d, '', 'only lone points left');
assert.equal(del('M 0 0 L 10 0 L 20 0 L 30 0 L 40 0', [2]).d, 'M 0 0 L 10 0 M 30 0 L 40 0', 'open line splits');
assert.equal(del('M 0 0 L 10 0 L 20 0', [0]).d, 'M 10 0 L 20 0', 'open line end');
assert.equal(del(`${OUTER} ${HOLE}`, [4]).d, `${OUTER} M 60 80 L 80 80 L 80 60`);

// One segment → both of its anchors stay.
assert.equal(del(OUTER, [], { edges: [{ idx1: 0, idx2: 1 }] }).d, 'M 100 0 L 100 100 L 0 100 L 0 0');
assert.equal(del(OUTER, [], { edges: [{ idx1: 3, idx2: 0 }] }).d, 'M 0 0 L 100 0 L 100 100 L 0 100', 'closing line');
assert.equal(del(OUTER, [], { edges: [{ idx1: 0, idx2: 1 }, { idx1: 2, idx2: 3 }] }).d, 'M 100 0 L 100 100 M 0 100 L 0 0', 'two lines');
assert.equal(del('M 0 0 L 10 0', [], { edges: [{ idx1: 0, idx2: 1 }] }).d, '');

// A curved closing segment (folded into M) survives, or goes when its anchor does.
const DROP = 'M 0 0 L 10 0 L 10 10 C 8 12 2 12 0 0 Z';
assert.equal(del(DROP, [1]).d, 'M 10 10 C 8 12 2 12 0 0');
assert.equal(del(DROP, [2]).d, 'M 0 0 L 10 0');

// S / T keep their shape when the segment before them is deleted.
assert.equal(del('M 0 0 C 1 1 9 1 10 0 S 19 1 20 0 L 30 0', [0]).d, 'M 10 0 C 11 -1 19 1 20 0 L 30 0');

// Corner radii follow their anchors; ends of an open line lose theirs.
assert.deepEqual(del(`${HOLE} ${OUTER}`, [0, 1, 2, 3], { corners: { 1: 2, 4: 5, 6: 7 } }).corners, { 0: 5, 2: 7 });
assert.deepEqual(del(OUTER, [1], { corners: { 0: 5, 1: 5, 2: 5, 3: 5 } }).corners, { 1: 5 });
console.log('anchor-delete: ok');
