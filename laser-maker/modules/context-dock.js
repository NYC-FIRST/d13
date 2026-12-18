// =============================================================================
// context-dock.js — second panel column, left of the inspector.
// Lifts the panel(s) most relevant to the current tool + selection out of the
// inspector into a floating column (Illustrator's Properties-panel idea, laid
// out as a second dock column). Panels are moved, not cloned, so every listener
// keeps working; each returns to its own inspector slot when it stops applying.
// =============================================================================
import { store } from './state.js';

// Priority order, top to bottom in the dock. A panel docks when its own sync
// code is showing it (display !== 'none') and `when` (if any) also holds.
// `title` = a sub-section of another panel; the dock wraps it in its own panel.
const RULES = [
  { id: 'text-panel' },                                     // Type tool, or one text
  { id: 'appearance-image-etch', title: 'Raster Etch' },    // one image set to Etch
  { id: 'star-panel' },                                     // one star
  { id: 'polygon-panel' },                                  // one polygon
  { id: 'corner-panel', when: n => n === 1 },               // one rect/polygon/star/path
  { id: 'expand-svg-panel' },                               // one raw SVG
  { id: 'pathfinder-panel' },                               // 2+ selected
  { id: 'align-panel', when: n => n >= 2 },                 // 2+ selected
  { id: 'path-panel' },                                     // anything selected
];

const dock = document.getElementById('context-dock');
const homes = new Map();   // el → comment node marking its inspector slot
const wraps = new Map();   // el → dock-made panel for `title` rules

function _wrap(rule, el) {
  if (!wraps.has(el)) {
    const p = document.createElement('div');
    p.className = 'panel';
    p.innerHTML = `<header class="panel-h" style="cursor:default"><span>${rule.title}</span></header>`;
    wraps.set(el, p);
  }
  return wraps.get(el);
}

function sync() {
  queued = false;
  const n = store.get().selection.length;
  const want = [];
  for (const r of RULES) {
    const el = document.getElementById(r.id);
    if (el && el.style.display !== 'none' && (!r.when || r.when(n))) want.push([r, el]);
  }
  // Send back what no longer applies.
  for (const [el, home] of homes) {
    if (want.some(([, w]) => w === el)) continue;
    home.replaceWith(el);
    homes.delete(el);
    wraps.get(el)?.remove();
  }
  // Dock what applies, in rule order.
  want.forEach(([r, el], i) => {
    if (!homes.has(el)) {
      const home = document.createComment(`dock-home:${r.id}`);
      el.replaceWith(home);
      homes.set(el, home);
    }
    el.classList.remove('collapsed');
    const node = r.title ? _wrap(r, el) : el;
    if (r.title && el.parentNode !== node) node.appendChild(el);
    // Move only when out of place: moving a focused field blurs it, which kills
    // a held spinner and drops an edit in progress.
    if (dock.children[i] !== node) dock.insertBefore(node, dock.children[i] ?? null);
  });
  dock.hidden = want.length === 0;
}

// Run after every other subscriber has set its panels' display for this change.
let queued = false;
const schedule = () => { if (!queued) { queued = true; queueMicrotask(sync); } };
store.subscribe(schedule);
window.addEventListener('lm-overlay-change', schedule);
schedule();
