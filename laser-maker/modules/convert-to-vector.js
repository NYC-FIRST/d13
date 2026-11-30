// =============================================================================
// convert-to-vector.js — one "Convert to Vector" command, two engines.
//
// Students see a single name everywhere (right-click menu, ⌘⇧O, inspector
// buttons). Which engine runs depends on what is selected:
//
//   TEXT  → outlineTextToVector()  (text-panel.js)
//           Exact: reads the glyph outlines straight from the font file.
//           Same as Illustrator "Create Outlines".
//
//   IMAGE → traceImageToVector()   (image-etch-panel.js)
//           Approximate: traces the pixels (imagetracerjs) into Etch paths.
//           Same as Illustrator "Image Trace".
//
// Text wins when a selection holds both; the image trace only runs on a
// single selected image.
// =============================================================================
import { store } from './state.js';
import { outlineTextToVector } from './text-panel.js';
import { traceImageToVector } from './image-etch-panel.js';

const isText  = sh => sh?.type === 'text' || (sh?.type === 'group' && sh.children.some(isText));
const isImage = sh => sh?.type === 'image';

// 'text' | 'image' | null — which engine Convert to Vector would use now.
export function vectorKind() {
  const shapes = store.selectedShapes();
  if (shapes.some(isText)) return 'text';
  if (shapes.length === 1 && isImage(shapes[0])) return 'image';
  return null;
}

export function convertToVector() {
  const kind = vectorKind();
  if (kind === 'text')  outlineTextToVector();
  if (kind === 'image') traceImageToVector();
}
