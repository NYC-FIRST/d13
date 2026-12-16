// history.js — undo/redo. Every edit ends in render(), so one subscriber diffs
// the board against the last settled snapshot and records a step when it changed.
// A drag renders only on release, so it lands as a single step. Viewport and the
// snap toggle are not history, same as laser-maker.
import { state, subscribe, render } from './state.js';

const HISTORY_LIMIT = 80;   // same as laser-maker
const undoStack = [], redoStack = [];

// Piece fields are all primitives, so a shallow copy is a full copy and the big
// SVG / raster strings are shared between snapshots rather than duplicated.
const copyPieces = pieces => pieces.map(p => ({ ...p }));

function snapshot() {
  const { snap, ...cfg } = state.cfg;
  return { pieces: copyPieces(state.pieces), cfg, selection: state.selection, overflow: state.overflow };
}

const same = (a, b) => Object.keys(b).every(k => a[k] === b[k]);
const sameBoard = (a, b) => same(a.cfg, b.cfg) &&
  a.pieces.length === b.pieces.length && b.pieces.every((p, i) => same(a.pieces[i], p));

let last = snapshot();   // cache.js has already restored the saved board

subscribe(() => {
  const now = snapshot();
  if (!sameBoard(last, now)) {
    undoStack.push(last);
    if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
    redoStack.length = 0;
  }
  last = now;   // also when only the selection moved, so undo restores it
});

function step(from, to) {
  if (!from.length) return;
  to.push(last);
  last = from.pop();
  state.pieces = copyPieces(last.pieces);
  Object.assign(state.cfg, last.cfg);
  state.selection = last.selection;
  state.overflow = last.overflow;
  render();   // board now equals `last`, so this records nothing
}
export const undo = () => step(undoStack, redoStack);
export const redo = () => step(redoStack, undoStack);

// Runnable self-check (replaces the board, so run it in node, from bed-maker/):
//   node --input-type=module -e "(await import('./modules/history.js')).demo()"
export function demo() {
  const ok = (c, msg) => { if (!c) throw new Error('history.demo: ' + msg); };
  const x = () => state.pieces[0]?.xIn;
  state.pieces = [{ id: 'a', xIn: 0 }]; state.selection = 'a'; render();
  state.pieces[0].xIn = 5; render();
  render();                                   // no change → no step
  undo(); ok(x() === 0, 'undo move');
  redo(); ok(x() === 5, 'redo move');
  state.pieces = []; state.selection = null; render();
  undo(); ok(x() === 5 && state.selection === 'a', 'undo delete restores part + selection');
  state.cfg.gapIn = 1; state.cfg.snap = false; render();
  undo(); ok(state.cfg.gapIn === 0.25 && state.cfg.snap === false, 'cfg undone, snap untouched');
  state.pieces[0].xIn = 9; render();
  redo(); ok(x() === 9, 'new edit clears redo');
  for (let i = 0; i < 100; i++) { state.pieces[0].xIn = 100 + i; render(); }
  for (let i = 0; i < 200; i++) undo();
  ok(x() === 119, 'history capped at 80');
  console.log('history.demo: ok');
}
