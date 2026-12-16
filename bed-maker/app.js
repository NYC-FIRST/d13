// app.js — entry point. Wire inspector controls, init modules, status bar.

import { state, subscribe, render, getPiece, pxToIn } from './modules/state.js';
import './modules/cache.js';  // restores saved board at import time; wires Clear button
import { undo, redo } from './modules/history.js';  // after cache.js: baseline = restored board
import { initImport, retrimPiece } from './modules/import.js';
import { arrange } from './modules/arrange.js';
import { initBed, deleteSelected, rotateSelected, flipSelected } from './modules/bed.js';
import { initCrop } from './modules/crop.js';
import { initExport } from './modules/export.js';
import { initRulers } from './modules/rulers.js';

const $ = id => document.getElementById(id);

function initInspector() {
  // Layout config — numeric fields re-arrange on change.
  const num = (id, key, min) => {
    const el = $(id);
    el.value = state.cfg[key];
    el.addEventListener('change', () => {
      const v = parseFloat(el.value);
      if (isFinite(v) && v >= min) { state.cfg[key] = v; arrange(); }
      else el.value = state.cfg[key];
    });
  };
  num('cfg-maxw', 'maxWIn', 0.25);   // dimensions must be positive
  num('cfg-maxh', 'maxHIn', 0.25);
  const setActual = on => {
    if (state.cfg.actualSize === on) return;   // re-click must not undo hand placement
    state.cfg.actualSize = on; syncSizeMode(); arrange();
  };
  $('size-limit').addEventListener('click', () => setActual(false));
  $('size-actual').addEventListener('click', () => setActual(true));
  syncSizeMode();
  num('cfg-gap', 'gapIn', 0);        // gap may be zero (parts touching)

  $('cfg-tiling').value = state.cfg.tiling;
  $('cfg-tiling').addEventListener('change', e => { state.cfg.tiling = e.target.value; arrange(); });

  $('cfg-rowflip').checked = state.cfg.rowFlip;
  $('cfg-rowflip').addEventListener('change', e => { state.cfg.rowFlip = e.target.checked; arrange(); });

  $('cfg-snap').checked = state.cfg.snap;
  $('cfg-snap').addEventListener('change', e => { state.cfg.snap = e.target.checked; });

  $('arrange-btn').addEventListener('click', () => arrange());

  $('sel-rotate').addEventListener('click', rotateSelected);
  $('sel-flip').addEventListener('click', flipSelected);
  $('sel-delete').addEventListener('click', deleteSelected);
  $('sel-trim').addEventListener('click', () => { if (state.selection) retrimPiece(state.selection); });
}

// The max W/H fields only apply in limit mode.
function syncSizeMode() {
  const on = state.cfg.actualSize;
  for (const [id, active] of [['size-limit', !on], ['size-actual', on]]) {
    $(id).classList.toggle('active', active);
    $(id).setAttribute('aria-pressed', active);
  }
  $('size-limit-fields').hidden = on;
}

// Layout inputs are the source of cfg except after undo/redo, which changes cfg
// underneath them. Not done on every render: that would wipe a half-typed value.
function syncCfgInputs() {
  const { maxWIn, maxHIn, gapIn, tiling, rowFlip } = state.cfg;
  $('cfg-maxw').value = maxWIn;
  $('cfg-maxh').value = maxHIn;
  $('cfg-gap').value = gapIn;
  $('cfg-tiling').value = tiling;
  $('cfg-rowflip').checked = rowFlip;
  syncSizeMode();
}

function initHistory() {
  const doUndo = () => { undo(); syncCfgInputs(); };
  const doRedo = () => { redo(); syncCfgInputs(); };
  $('undo-btn').addEventListener('click', doUndo);
  $('redo-btn').addEventListener('click', doRedo);
  window.addEventListener('keydown', e => {
    if (!(e.metaKey || e.ctrlKey)) return;
    // typing fields keep the browser's own text undo
    if (e.target.matches?.('input:not([type=checkbox]):not([type=file]), textarea')) return;
    const key = e.key.toLowerCase();
    if (key === 'z' && !e.shiftKey) { e.preventDefault(); doUndo(); }
    else if (key === 'y' || key === 'z') { e.preventDefault(); doRedo(); }
  });
}

function syncStatus() {
  $('status-count').textContent = `${state.pieces.length} part${state.pieces.length === 1 ? '' : 's'}`;
  const of = $('status-overflow');
  of.hidden = state.overflow === 0;
  of.textContent = `${state.overflow} off-bed`;

  // Selected-piece panel
  const p = getPiece(state.selection);
  const panel = $('panel-selected');
  if (p) {
    panel.hidden = false;
    $('sel-name').textContent = p.name;
    const w = (p.natWIn * p.scale), h = (p.natHIn * p.scale);
    $('sel-size').textContent = `${w.toFixed(2)} × ${h.toFixed(2)} in` +
      (p.rot ? ` · ${p.rot}°` : '') + (p.flipY ? ' · flipped' : '');
  } else {
    panel.hidden = true;
  }
}

function initCursorReadout() {
  const area = $('canvas-area');
  const out = $('status-cursor');
  area.addEventListener('pointermove', e => {
    const rect = area.getBoundingClientRect();
    const { zoom, panX, panY } = state.viewport;
    const x = pxToIn((e.clientX - rect.left - panX) / zoom);
    const y = pxToIn((e.clientY - rect.top - panY) / zoom);
    out.textContent = `${x.toFixed(2)}, ${y.toFixed(2)} in`;
  });
}

initInspector();
initHistory();
initImport();
initBed();
initCrop();
initRulers();
initExport();
initCursorReadout();
subscribe(syncStatus);
render();
