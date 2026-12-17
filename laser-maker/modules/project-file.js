// =============================================================================
// project-file.js — editable project data carried inside the exported SVG
// =============================================================================
// Pure (no DOM). Self-check: node --no-warnings laser-maker/tools/project-check.mjs
//
// The drawing in an export is flattened for the laser: text is outlines, stars are
// paths, etched images are baked. The native shapes ride along as a comment AFTER
// </svg>, so Illustrator, browsers and Bed Maker never see them.
// The comment carries a hash of the drawing. If another program edits the file and
// keeps the comment, the hash no longer matches and the visible drawing wins.

const RE = /\s*<!--laser-maker-project ([0-9a-z]+) ([\s\S]*?)-->\s*$/;
const IMAGE_KEYS = new Set(['href', 'etchHref']);

const norm = s => s.replace(/\r\n?/g, '\n').trimEnd();

function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36) + str.length.toString(36);
}

// Pixels already in the drawing are stored in the project as "@<n>", not twice.
const drawnImages = svg => [...svg.matchAll(/ href="(data:[^"]+)"/g)].map(m => m[1]);

export const isEmptyText = sh => sh?.type === 'text' && !(sh.attrs.content || '').trim();

// Saved work from before empty text boxes deleted themselves can be full of them.
// Run on every load. A group holding nothing else goes too.
export function dropEmptyText(shapes) {
  return shapes.filter(sh => {
    if (isEmptyText(sh)) return false;
    if (!sh.children?.length) return true;
    sh.children = dropEmptyText(sh.children);
    return sh.children.length > 0;
  });
}

export function packProject(svg, project) {
  const drawing = norm(svg);
  const index = new Map(drawnImages(drawing).map((url, i) => [url, i]));
  const json = JSON.stringify({ v: 1, ...project },
    (k, v) => IMAGE_KEYS.has(k) && index.has(v) ? `@${index.get(v)}` : v)
    .replace(/-(?=-)/g, '\\u002d'); // "--" is illegal inside an XML comment
  return `${drawing}\n<!--laser-maker-project ${hash(drawing)} ${json}-->\n`;
}

// → { v, shapes, artboard, name, project } or null (no project, edited elsewhere, damaged).
export function unpackProject(text) {
  const m = RE.exec(text);
  if (!m) return null;
  const drawing = norm(text.slice(0, m.index));
  if (hash(drawing) !== m[1]) return null;
  try {
    const images = drawnImages(drawing);
    const p = JSON.parse(m[2], (k, v) =>
      IMAGE_KEYS.has(k) && /^@\d+$/.test(v) ? images[+v.slice(1)] : v);
    if (p.v !== 1 || !Array.isArray(p.shapes) || !p.shapes.length) return null;
    p.shapes = dropEmptyText(p.shapes);
    return p;
  } catch { return null; }
}
