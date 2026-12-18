// =============================================================================
// convert-to-vector.js — one "Convert to Vector" command, two engines.
//
// Students see a single name everywhere (right-click menu, ⌘⇧O, the Text
// panel button, the Process panel button). Every entry point calls
// convertToVector(), which converts EVERYTHING convertible in the selection —
// including shapes nested inside selected groups — each with its own engine:
//
//   TEXT  → outlineText(shape)   (text-panel.js)
//           Exact: reads the glyph outlines straight from the font file.
//           Same as Illustrator "Create Outlines".
//
//   IMAGE → traceImage(shape)    (image-etch-panel.js)
//           Approximate: traces the pixels (imagetracerjs) into Etch paths.
//           Same as Illustrator "Image Trace".
//
// Both engines only BUILD a replacement shape; this module swaps them all
// into the document in a single commit, so one ⌘Z undoes the whole convert.
// =============================================================================
import { store } from './state.js';
import { toast } from './toast.js';
import { outlineText } from './text-panel.js';
import { traceImage } from './image-etch-panel.js';

const hasText = sh => sh?.type === 'text' || (sh?.type === 'group' && sh.children.some(hasText));

// Every image in a shape: itself, or any depth inside a group.
const imagesIn = sh => sh?.type === 'image' ? [sh]
                     : sh?.type === 'group' ? sh.children.flatMap(imagesIn) : [];

// Replace a shape by id anywhere in the tree (top-level or nested in a group).
function replaceById(shapes, id, rep) {
  const i = shapes.findIndex(x => x.id === id);
  if (i >= 0) { shapes.splice(i, 1, rep); return true; }
  return shapes.some(sh => sh.type === 'group' && replaceById(sh.children, id, rep));
}

export function canConvertToVector() {
  const shapes = store.selectedShapes();
  return shapes.some(hasText) || shapes.some(sh => imagesIn(sh).length > 0);
}

let busy = false;

export async function convertToVector() {
  if (busy) return;
  const sel    = store.get().selection.slice();
  const roots  = store.selectedShapes();
  const images = roots.flatMap(imagesIn);
  if (!roots.some(hasText) && !images.length) return;

  busy = true;
  try {
    // 1. Build every replacement first (slow: font loads, pixel traces).
    const swaps = [];                                   // { oldId, rep }
    let texts = 0, traced = 0, failed = 0;

    if (roots.some(hasText)) toast('Converting text…');
    for (const root of roots) {
      // A group's replacement keeps its id and still holds its original image
      // objects, so the image swaps below find them by id afterwards.
      const rep = await outlineText(root);
      if (rep) { swaps.push({ oldId: root.id, rep }); texts++; }
    }

    for (const [i, img] of images.entries()) {
      toast(images.length > 1 ? `Tracing image ${i + 1} of ${images.length}…` : 'Tracing…');
      try {
        const rep = await traceImage(img, { ignoreWhite, paths: tracePaths });
        if (rep) { swaps.push({ oldId: img.id, rep }); traced++; }
      } catch (err) {
        console.error('Convert to vector (image) failed:', err);
        failed++;
      }
    }

    if (!swaps.length) { toast(failed ? 'Trace failed' : 'Nothing to convert'); return; }

    // 2. Apply them all in one commit (text swaps first — see note above).
    const newId = new Map(swaps.map(s => [s.oldId, s.rep.id]));
    store.commit(st => {
      for (const { oldId, rep } of swaps) replaceById(st.shapes, oldId, rep);
      st.selection = sel.map(id => newId.get(id) ?? id);
    }, 'convert-to-vector');

    const done = [texts && `${texts} text`, traced && `${traced} image${traced > 1 ? 's' : ''}`].filter(Boolean);
    toast(`Converted ${done.join(' + ')} to vector` + (failed ? ` — ${failed} image${failed > 1 ? 's' : ''} failed` : ''));
  } catch (err) {
    console.error('Convert to vector failed:', err);
    toast('Conversion failed — ' + err.message);
  } finally {
    busy = false;
  }
}

// Inspector buttons — same command as the right-click menu and ⌘⇧O.
document.getElementById('convert-to-path-btn').addEventListener('click', convertToVector);  // Text panel
document.getElementById('ie-trace').addEventListener('click', convertToVector);             // Process panel

// Ignore White (Process panel, under the button) — Illustrator's Image Trace
// option, used by every entry point. On by default (Illustrator's is off):
// white shapes are clutter in a laser file. Remembered across reloads.
const IGNORE_WHITE_KEY = 'lm-trace-ignore-white';
let ignoreWhite = localStorage.getItem(IGNORE_WHITE_KEY) !== 'off';
const ignoreBtn = document.getElementById('ie-ignore-white');
const showIgnore = () => { ignoreBtn.classList.toggle('active', ignoreWhite); ignoreBtn.textContent = ignoreWhite ? 'On' : 'Off'; };
showIgnore();
ignoreBtn.addEventListener('click', () => {
  ignoreWhite = !ignoreWhite;
  localStorage.setItem(IGNORE_WHITE_KEY, ignoreWhite ? 'on' : 'off');
  showIgnore();
});

// Paths (Process panel) — Illustrator's Image Trace fidelity slider, 0–100.
// Default 75 (medium-high). Remembered across reloads like Ignore White.
const PATHS_KEY = 'lm-trace-paths';
const pathsInput = document.getElementById('ie-trace-paths');
let tracePaths = +(localStorage.getItem(PATHS_KEY) ?? 75);
pathsInput.value = tracePaths;
const showPaths = () => { pathsInput.nextElementSibling.textContent = `${pathsInput.value} %`; };
showPaths();
pathsInput.addEventListener('input', showPaths);
pathsInput.addEventListener('change', () => {
  tracePaths = +pathsInput.value;
  localStorage.setItem(PATHS_KEY, tracePaths);
});
