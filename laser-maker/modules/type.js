// =============================================================================
// type.js — text tool, text edit mode
// =============================================================================
import { store, removeIdsFromGroups } from './state.js';
import { tools } from './tools.js';
import { uid, svgNS, setAttrs } from './utils.js';
import { artboard } from './artboard.js';
import { addShape, nextName, SHAPE_DEFAULTS } from './shapes.js';
import { isEmptyText } from './project-file.js';

// -------- Text edit mode --------
let _textEditId    = null;
let _textEditEl    = null;
let _textEditUnsub = null;
let _newTextUndo   = null;   // new box only: the undo stack right after it was created

export function enterTextEdit(shapeId, isNew = false) {
  if (_textEditId === shapeId) { _textEditEl?.focus(); return; }
  exitTextEdit();
  const sh = store.findShape(shapeId);
  if (!sh || sh.type !== 'text') return;

  _textEditId = shapeId;
  _newTextUndo = isNew ? [...store.undoStack] : null;
  store.patch(s => { s.textEditId = shapeId; }, 'text-edit-enter');
  store.beginTransaction();

  const canvasArea = document.getElementById('canvas-area');
  const ta = document.createElement('textarea');
  ta.className = 'text-edit-overlay';
  ta.value = sh.attrs.content || '';
  ta._initialValue = ta.value;   // baseline for the undo-leak guard (see keydown)
  ta.spellcheck = false;
  _positionTextarea(ta, sh);

  ta.addEventListener('input', () => {
    store.patch(s => {
      const live = s.shapes.find(x => x.id === _textEditId);
      if (live) live.attrs.content = ta.value;
    }, 'text-edit');
  });

  ta.addEventListener('keydown', e => {
    // Cmd/Ctrl+Z with nothing left to undo in this box would leak to Chrome's
    // cross-element undo fallback (the header name/project inputs) and wipe them.
    // Block it when the textarea is back at its value-on-focus; otherwise let
    // native char-by-char undo run. Canvas undo stays store-only (keys.js).
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey && ta.value === ta._initialValue) {
      e.preventDefault(); e.stopPropagation(); return;
    }
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
      e.stopPropagation();
      exitTextEdit();
      tools.setActive('select');   // as in Illustrator: Esc finishes the text and picks V
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const s = ta.selectionStart, end = ta.selectionEnd;
      ta.value = ta.value.slice(0, s) + '\t' + ta.value.slice(end);
      ta.selectionStart = ta.selectionEnd = s + 1;
      ta.dispatchEvent(new Event('input'));
    }
  });

  canvasArea.appendChild(ta);
  _textEditEl = ta;
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
  // Opened from a pointerdown (clicking existing text), the mousedown that follows
  // moves focus to the page, and typing would fire tool shortcuts. Take it back.
  setTimeout(() => { if (ta.isConnected) ta.focus(); });

  _textEditUnsub = store.subscribe((_, reason) => {
    if (!_textEditId || !_textEditEl) return;
    const live = store.findShape(_textEditId);
    if (!live) {
      // Shape removed (e.g. undo) — cancel transaction so it doesn't pollute undo stack
      const undo = _newTextUndo, empty = !_textEditEl.value.trim();
      _cleanupEdit();
      store.cancelTransaction();
      if (undo && reason !== 'undo') _settleNewText(undo);
      else if (undo && empty) store.redoStack.pop();   // redo must not bring back an empty box
      store.patch(s => { delete s.textEditId; }, 'text-edit-exit');
      return;
    }
    _positionTextarea(_textEditEl, live);
    // Keep textarea content in sync with store (handles undo during edit)
    if (_textEditEl.value !== (live.attrs.content || '')) {
      _textEditEl.value = live.attrs.content || '';
    }
  });
}

function _positionTextarea(ta, sh) {
  const z = store.get().viewport.zoom;
  const { x: sx, y: sy } = artboard.artboardToScreen(sh.attrs.x, sh.attrs.y);
  ta.style.left       = `${sx}px`;
  ta.style.top        = `${sy}px`;
  ta.style.width      = `${(sh.attrs.width  ?? 300) * z}px`;
  ta.style.height     = `${(sh.attrs.height ?? 100) * z}px`;
  ta.style.fontSize   = `${(sh.attrs.size   ?? 16)  * z}px`;
  ta.style.fontFamily = sh.attrs.family || 'Geist, sans-serif';
  ta.style.fontWeight = String(sh.attrs.weight || 500);
  ta.style.textAlign  = sh.attrs.align || 'left';
  ta.style.lineHeight = String(sh.attrs.lineHeight || 1.2);
}

function _cleanupEdit() {
  if (_textEditEl) { _textEditEl.remove(); _textEditEl = null; }
  if (_textEditUnsub) { _textEditUnsub(); _textEditUnsub = null; }
  _textEditId = null;
  _newTextUndo = null;
}

// Creating a box and typing in it is ONE undo step, so undo never lands on an
// empty box. If nothing changed in the end (box left empty), it is no step at all.
function _settleNewText(undoStack) {
  const flat = o => JSON.stringify([o.artboard, o.shapes], (k, v) => k[0] === '_' ? undefined : v);
  if (flat(undoStack.at(-1)) === flat(store.get())) undoStack.pop();
  store.undoStack = undoStack;
}

export function exitTextEdit() {
  if (!_textEditId) return;
  const id = _textEditId, undo = _newTextUndo;
  _cleanupEdit();
  const empty = isEmptyText(store.findShape(id));
  store.patch(s => {
    delete s.textEditId;
    if (!empty) return;
    s.shapes = s.shapes.filter(x => x.id !== id);
    removeIdsFromGroups(s.shapes, new Set([id]));
    s.selection = s.selection.filter(x => x !== id);
  }, 'text-edit-exit');
  if (!undo) { store.endTransaction('text-edit'); return; }
  store.cancelTransaction();
  _settleNewText(undo);
}

// The text shape under a canvas element, if any
function _textAt(el) {
  for (; el && el !== document.body; el = el.parentNode) {
    if (!el.dataset?.id) continue;
    const sh = store.findShape(el.dataset.id);
    return sh?.type === 'text' ? sh : null;
  }
  return null;
}

// Exit on click outside the textarea. With the Text tool that click ONLY finishes
// the edit; it must not start another box (kids click around and leave a trail of
// them). Deliberately unlike Illustrator. Clicking other text still edits it.
document.getElementById('canvas-area').addEventListener('pointerdown', e => {
  if (!_textEditId || !_textEditEl || _textEditEl.contains(e.target)) return;
  const other = _textAt(e.target);
  exitTextEdit();
  if (e.button === 0 && store.get().activeTool === 'text' && !other) e.stopImmediatePropagation();
}, { capture: true });

// -------- Text tool --------
tools.register('text', {
  onDown({ snap, event }) {
    // Click on existing text → enter edit
    const sh = _textAt(event.target);
    if (sh) {
      store.patch(st => st.selection = [sh.id], 'selection');
      enterTextEdit(sh.id);
      return;
    }
    // Begin drag-create
    this._start = snap;
    this._preview = null;
    this._dragEnd = null;
  },
  onMove({ snap }) {
    if (!this._start) return;
    const a = this._start, b = snap;
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    const w = Math.abs(a.x - b.x), h = Math.abs(a.y - b.y);
    if (!this._preview) {
      this._preview = svgNS('rect');
      setAttrs(this._preview, { class: 'text-frame-preview', x, y, width: w, height: h });
      document.getElementById('overlay').appendChild(this._preview);
    } else {
      setAttrs(this._preview, { x, y, width: w, height: h });
    }
    this._dragEnd = snap;
  },
  onUp({ snap }) {
    if (this._preview) { this._preview.remove(); this._preview = null; }
    if (!this._start) return;
    const a = this._start, b = this._dragEnd || snap;
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    const w = Math.abs(a.x - b.x), h = Math.abs(a.y - b.y);
    this._start = null; this._dragEnd = null;
    let tx = x, ty = y, tw = w, th = h;
    if (w < 5 || h < 5) {
      // Click without drag → default-sized text box at click point
      tw = 288; th = 200;
      tx = a.x; ty = a.y;
    }
    const id = uid('t');
    addShape({
      id, type: 'text', name: nextName('text'),
      attrs: { x: tx, y: ty, width: tw, height: th, content: '', size: 60,
               family: 'Geist, sans-serif', weight: 600, align: 'left', lineHeight: 1.2 },
      ...SHAPE_DEFAULTS(),
      fill: store.get().defaults.fill || '#0F1419',
      stroke: 'none',
    });
    enterTextEdit(id, true);
  },
  onHover({ event }) {
    document.getElementById('canvas-area').style.cursor = _textAt(event.target) ? 'text' : '';
  },
  onDeactivate() {
    exitTextEdit();
    if (this._preview) { this._preview.remove(); this._preview = null; }
    this._start = null;
    document.getElementById('canvas-area').style.cursor = '';
  },
});
