// =============================================================================
// canvas-cache.js — localStorage auto-save + reset
// =============================================================================
import { store } from './state.js';
import { deepClone } from './utils.js';
import { showToast } from './toast.js';
import { dropEmptyText } from './project-file.js';

const KEY = 'laser-maker-canvas';

// ---- Restore on load ----
(function restore() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    store.patch(s => {
      if (saved.shapes)   s.shapes   = dropEmptyText(saved.shapes);
      if (saved.artboard) s.artboard = saved.artboard;
    }, 'cache-restore');
    if (saved.name)    document.getElementById('header-name').value    = saved.name;
    if (saved.project) document.getElementById('header-project').value = saved.project;
    // re-fit the pi inputs width
    ['header-name', 'header-project'].forEach(id => {
      const el = document.getElementById(id);
      const chars = Math.max(el.value.length, el.placeholder.length, 16);
      el.style.width = chars + 'ch';
    });
  } catch (_) { /* corrupt cache — ignore */ }
})();

// ---- Auto-save on state change (debounced) ----
let _timer, _warned = false;
store.subscribe((s) => {
  clearTimeout(_timer);
  _timer = setTimeout(() => {
    try {
      const data = {
        shapes:   deepClone(s.shapes),
        artboard: deepClone(s.artboard),
        name:     document.getElementById('header-name').value,
        project:  document.getElementById('header-project').value,
      };
      localStorage.setItem(KEY, JSON.stringify(data));
    } catch (_) {
      // Quota exceeded (large base64 images, e.g. scans). Warn once — silent
      // failure meant work quietly stopped being saved.
      if (!_warned) { _warned = true; showToast('Too big to auto-save — export your SVG to keep your work'); }
    }
  }, 800);
});

// Also save when the name/project inputs change
['header-name', 'header-project'].forEach(id => {
  document.getElementById(id).addEventListener('input', () => {
    clearTimeout(_timer);
    _timer = setTimeout(() => {
      try {
        const s = store.get();
        const data = {
          shapes:   deepClone(s.shapes),
          artboard: deepClone(s.artboard),
          name:     document.getElementById('header-name').value,
          project:  document.getElementById('header-project').value,
        };
        localStorage.setItem(KEY, JSON.stringify(data));
      } catch (_) {}
    }, 800);
  });
});

// ---- Reset dialog ----
const _backdrop   = document.getElementById('reset-backdrop');
const _cancelBtn  = document.getElementById('reset-cancel-btn');
const _confirmBtn = document.getElementById('reset-confirm-btn');

document.getElementById('reset-btn').addEventListener('click', () => {
  _backdrop.hidden = false;
});
_cancelBtn.addEventListener('click', () => { _backdrop.hidden = true; });
_backdrop.addEventListener('click', e => { if (e.target === _backdrop) _backdrop.hidden = true; });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !_backdrop.hidden) _backdrop.hidden = true; });
_confirmBtn.addEventListener('click', () => {
  localStorage.removeItem(KEY);
  location.reload();
});
