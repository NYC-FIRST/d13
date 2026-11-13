// =============================================================================
// etch-controls.js — the Raster Etch control set, rendered from one list.
//
// Shared by the inspector's Raster Etch panel (image-etch-panel.js) and the
// Sketch to Etch kiosk, so both always show the same controls. To trim the set
// (or later split basic vs. Advanced), edit ETCH_CONTROLS — nowhere else.
// =============================================================================
import { DEFAULT_ETCH } from './image-filters.js';

const pct = v => `${v} %`;
const offOr = unit => v => (v ? `${v}${unit}` : 'Off');

// type: slider | toggle | select. showIf: row visible only when true.
// excludes: turning this toggle on turns that one off.
export const ETCH_CONTROLS = [
  { key: 'flatten',    label: 'Even light', type: 'toggle', title: 'Remove shadows and uneven lighting (photos of paper)' },
  { key: 'brightness', label: 'Brightness', type: 'slider', min: -100, max: 100, step: 1 },
  { key: 'contrast',   label: 'Contrast',   type: 'slider', min: -100, max: 100, step: 1 },
  { key: 'gamma',      label: 'Gamma',      type: 'slider', min: 0.1,  max: 3,   step: 0.1, fmt: v => v.toFixed(2) },
  { key: 'depth',      label: 'Depth',      type: 'slider', min: 0,    max: 100, step: 1, fmt: pct },
  { key: 'whiteClip',  label: 'White clip', type: 'slider', min: 0,    max: 100, step: 1, fmt: pct },
  { key: 'posterize',  label: 'Posterize',  type: 'slider', min: 0,    max: 8,   step: 1, fmt: v => (v >= 2 ? `${v}` : 'Off') },
  { key: 'invert',     label: 'Invert',     type: 'toggle' },
  { key: 'threshold',  label: 'Threshold',  type: 'toggle', excludes: 'halftone' },
  { key: 'level',      label: 'Level',      type: 'slider', min: 0, max: 100, step: 1, fmt: pct, showIf: p => p.threshold },
  { key: 'dither',     label: 'Dithering',  type: 'select', showIf: p => p.threshold,
    options: [['none', 'None'], ['floyd', 'Floyd–Steinberg'], ['ordered', 'Ordered']] },
  { key: 'despeckle',  label: 'Despeckle',  type: 'slider', min: 0, max: 20, step: 1, fmt: offOr(' px'),
    showIf: p => p.threshold && p.dither === 'none',
    title: 'Wipe dark specks smaller than this (dust, paper grain)' },
  { key: 'halftone',   label: 'Halftone',   type: 'toggle', excludes: 'threshold' },
  { key: 'htSize',     label: 'Dot size',   type: 'slider', min: 2, max: 16, step: 1, fmt: v => `${v} px`, showIf: p => p.halftone },
  { key: 'htAngle',    label: 'Angle',      type: 'slider', min: 0, max: 90, step: 1, fmt: v => `${v} °`, showIf: p => p.halftone },
];

function el(tag, props = {}, ...kids) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
}

// Render the controls into `root`. Callbacks receive the full params object:
//   onInput  — slider dragging (live preview, no history)
//   onChange — committed edit (slider release, toggle, select, reset)
//   onAuto   — Auto button clicked (caller computes params, then calls set())
// Returns { get(), set(params) }.
export function mountEtchControls(root, { onInput, onChange, onAuto }) {
  const inputs = {}, rows = {};

  const autoBtn = el('button', { className: 'btn', textContent: '✨ Auto',
    title: 'Tune for crisp black-and-white ink' });
  autoBtn.style.flex = '1';
  autoBtn.addEventListener('click', () => onAuto?.());
  root.append(el('div', { className: 'prop-row' }, autoBtn));

  for (const c of ETCH_CONTROLS) {
    let ctrl;
    if (c.type === 'slider') {
      const input = el('input', { type: 'range', min: c.min, max: c.max, step: c.step });
      const val = el('span', { className: 'slider-val' });
      const step = d => {
        input.value = Math.max(c.min, Math.min(c.max, +input.value + d * c.step));
        input.dispatchEvent(new Event('input'));
        input.dispatchEvent(new Event('change'));
      };
      const minus = el('button', { className: 'stepper-btn', textContent: '−' });
      const plus  = el('button', { className: 'stepper-btn', textContent: '+' });
      minus.addEventListener('click', () => step(-1));
      plus.addEventListener('click', () => step(1));
      input.addEventListener('input', () => { showVal(c); onInput?.(get()); });
      input.addEventListener('change', () => { sync(); onChange?.(get()); });
      inputs[c.key] = { input, val };
      ctrl = el('div', { className: 'slider-ctrl' }, minus, input, val, plus);
    } else if (c.type === 'toggle') {
      const btn = el('button', { className: 'btn ghost' });
      btn.style.flex = '1';
      btn.addEventListener('click', () => {
        const on = !btn.classList.contains('active');
        setToggle(btn, on);
        if (on && c.excludes) setToggle(inputs[c.excludes].input, false);
        sync();
        onChange?.(get());
      });
      inputs[c.key] = { input: btn };
      ctrl = btn;
    } else {
      const sel = el('select', { className: 'prop-select' },
        ...c.options.map(([value, text]) => el('option', { value, textContent: text })));
      sel.addEventListener('change', () => { sync(); onChange?.(get()); });
      inputs[c.key] = { input: sel };
      ctrl = sel;
    }
    const row = el('div', { className: 'prop-row' }, el('label', { className: 'prop-label', textContent: c.label }), ctrl);
    if (c.title) row.title = c.title;
    rows[c.key] = row;
    root.append(row);
  }

  const resetBtn = el('button', { className: 'btn ghost', textContent: 'Reset adjustments' });
  resetBtn.style.flex = '1';
  resetBtn.addEventListener('click', () => { set({ ...DEFAULT_ETCH }); onChange?.(get()); });
  root.append(el('div', { className: 'prop-row' }, resetBtn));

  function setToggle(btn, on) { btn.classList.toggle('active', on); btn.textContent = on ? 'On' : 'Off'; }
  function showVal(c) {
    const { input, val } = inputs[c.key];
    const v = +input.value;
    val.textContent = c.fmt ? c.fmt(v) : `${v}`;
  }
  function sync() {
    const p = get();
    for (const c of ETCH_CONTROLS) if (c.showIf) rows[c.key].style.display = c.showIf(p) ? '' : 'none';
  }
  function get() {
    const p = {};
    for (const c of ETCH_CONTROLS) {
      const { input } = inputs[c.key];
      if (c.type === 'slider') p[c.key] = c.step < 1 ? +input.value : Math.round(+input.value);
      else if (c.type === 'toggle') p[c.key] = input.classList.contains('active');
      else p[c.key] = input.value;
    }
    return p;
  }
  function set(params) {
    const p = { ...DEFAULT_ETCH, ...params };
    for (const c of ETCH_CONTROLS) {
      const { input } = inputs[c.key];
      if (c.type === 'slider') { input.value = p[c.key]; showVal(c); }
      else if (c.type === 'toggle') setToggle(input, !!p[c.key]);
      else input.value = p[c.key];
    }
    sync();
  }

  set(DEFAULT_ETCH);
  return { get, set };
}
