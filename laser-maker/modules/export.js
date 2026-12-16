// =============================================================================
// export.js — clean SVG export sized in inches
// =============================================================================
import { uploadToDrive } from './drive-upload.js';
import { showToast, toast } from './toast.js';
import { store } from './state.js';
import { artboard } from './artboard.js';
import { inToPx, pxToIn, applyPathCorners, wordWrapLines, roundedPolygonPath, polygonPoints, starPoints, shapeTransform } from './utils.js';
import { outlineText } from './text-panel.js';
import { resolveAppearance } from './process-registry.js';
import { packProject } from './project-file.js';

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
}

function shapeToSVG(sh, defs = []) {
  if (sh.visible === false) return '';

  if (sh.type === 'rawsvg') {
    const tx = sh.attrs.x || 0;
    const ty = sh.attrs.y || 0;
    const tr = (tx !== 0 || ty !== 0) ? ` transform="translate(${tx.toFixed(3)},${ty.toFixed(3)})"` : '';
    const xf = shapeTransform(sh, artboard.getShapeBBox(sh));
    const inner = `<g${tr}>\n  ${sh.attrs.markup}\n</g>`;
    return xf ? `<g transform="${xf}">${inner}</g>` : inner;
  }

  if (sh.type === 'group') {
    const children = (sh.children || []).map(c => shapeToSVG(c, defs)).filter(Boolean).join('\n    ');
    if (!children) return '';
    let transform = '';
    if (sh.rotation) {
      const b = artboard.getShapeBBox(sh);
      transform = ` transform="rotate(${sh.rotation} ${(b.x+b.w/2).toFixed(3)} ${(b.y+b.h/2).toFixed(3)})"`;
    }
    let clipAttr = '';
    if (sh.clipRect) {
      const clipId = `clip-${sh.id}`;
      const r = sh.clipRect;
      defs.push(`<clipPath id="${clipId}"><rect x="${r.x.toFixed(3)}" y="${r.y.toFixed(3)}" width="${r.w.toFixed(3)}" height="${r.h.toFixed(3)}"/></clipPath>`);
      clipAttr = ` clip-path="url(#${clipId})"`;
    }
    return `<g${transform}${clipAttr}>\n    ${children}\n  </g>`;
  }

  const a = sh.attrs;
  let style = '';
  const resolved = resolveAppearance(sh);
  const fill    = resolved.fill;
  const stroke  = resolved.stroke;
  const sw      = resolved.strokeWidth;
  const linecap = resolved.strokeLinecap ?? 'round';
  // Primary process channel: an explicit attr the importer reads back verbatim.
  // Illustrator may strip it on re-export, so import also color-detects as fallback.
  const dp = sh.processType ? ` data-lm-process="${sh.processType}"` : '';
  style = ` fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round" stroke-linecap="${linecap}"${dp}`;
  if (resolved.strokeDasharray) {
    style += ` stroke-dasharray="${resolved.strokeDasharray}"`;
    if (resolved.strokeDashoffset) style += ` stroke-dashoffset="${resolved.strokeDashoffset}"`;
  }

  const xf = shapeTransform(sh, artboard.getShapeBBox(sh));
  const transform = xf ? ` transform="${xf}"` : '';

  switch (sh.type) {
    case 'rect': {
      const hasPC = a.r_nw || a.r_ne || a.r_se || a.r_sw;
      if (hasPC) {
        const half = Math.min(a.w, a.h) / 2;
        const r = {
          nw: Math.min(Math.max(0, a.r_nw ?? a.rx ?? 0), half),
          ne: Math.min(Math.max(0, a.r_ne ?? a.rx ?? 0), half),
          se: Math.min(Math.max(0, a.r_se ?? a.rx ?? 0), half),
          sw: Math.min(Math.max(0, a.r_sw ?? a.rx ?? 0), half),
        };
        const { x, y, w, h } = a;
        let d = `M ${x + r.nw} ${y}`;
        d += ` L ${x + w - r.ne} ${y}`;
        if (r.ne > 0) d += ` A ${r.ne} ${r.ne} 0 0 1 ${x + w} ${y + r.ne}`;
        d += ` L ${x + w} ${y + h - r.se}`;
        if (r.se > 0) d += ` A ${r.se} ${r.se} 0 0 1 ${x + w - r.se} ${y + h}`;
        d += ` L ${x + r.sw} ${y + h}`;
        if (r.sw > 0) d += ` A ${r.sw} ${r.sw} 0 0 1 ${x} ${y + h - r.sw}`;
        d += ` L ${x} ${y + r.nw}`;
        if (r.nw > 0) d += ` A ${r.nw} ${r.nw} 0 0 1 ${x + r.nw} ${y}`;
        d += ' Z';
        return `<path d="${d}"${style}${transform}/>`;
      }
      return `<rect x="${a.x.toFixed(3)}" y="${a.y.toFixed(3)}" width="${a.w.toFixed(3)}" height="${a.h.toFixed(3)}"${a.rx ? ` rx="${a.rx}"` : ''}${style}${transform}/>`;
    }
    case 'ellipse':
      return `<ellipse cx="${a.cx.toFixed(3)}" cy="${a.cy.toFixed(3)}" rx="${a.rx.toFixed(3)}" ry="${a.ry.toFixed(3)}"${style}${transform}/>`;
    case 'line':
      return `<line x1="${a.x1.toFixed(3)}" y1="${a.y1.toFixed(3)}" x2="${a.x2.toFixed(3)}" y2="${a.y2.toFixed(3)}"${style}${transform}/>`;
    case 'polygon': {
      const pts = polygonPoints(a);
      const radii = pts.map((_, i) => a.cornerRadii?.[i] ?? a.cornerRadius ?? 0);
      if (radii.some(r => r > 0)) {
        return `<path d="${roundedPolygonPath(pts, radii)}"${style}${transform}/>`;
      }
      return `<polygon points="${pts.map(p => `${p.x.toFixed(3)},${p.y.toFixed(3)}`).join(' ')}"${style}${transform}/>`;
    }
    case 'star': {
      const pts = starPoints(a);
      const outerR = a.outerCornerR ?? 0;
      const innerR = a.innerCornerR ?? 0;
      const radii = pts.map((_, i) => a.cornerRadii?.[i] ?? (i % 2 === 0 ? outerR : innerR));
      if (radii.some(r => r > 0)) {
        return `<path d="${roundedPolygonPath(pts, radii)}"${style}${transform}/>`;
      }
      return `<polygon points="${pts.map(p => `${p.x.toFixed(3)},${p.y.toFixed(3)}`).join(' ')}"${style}${transform}/>`;
    }
    case 'path': {
      const pd = a.corners ? applyPathCorners(a.d, a.corners) : a.d;
      const fr = a.fillRule ? ` fill-rule="${a.fillRule}"` : '';
      return `<path d="${pd}"${fr}${style}${transform}/>`;
    }
    case 'image': {
      // Embed raster as base64 data URL — survives the round-trip into Illustrator.
      // Etch exports the baked grayscale version.
      const href = (sh.processType === 'etch' && a.etchHref) ? a.etchHref : a.href;
      return `<image x="${a.x.toFixed(3)}" y="${a.y.toFixed(3)}" width="${a.w.toFixed(3)}" height="${a.h.toFixed(3)}" preserveAspectRatio="none" xlink:href="${href}" href="${href}"${dp}${transform}/>`;
    }
    case 'text': {
      // Fallback only — _makeSVG outlines every text first; this runs if the font failed to load.
      const anchorMap = { left: 'start', center: 'middle', right: 'end' };
      const al     = a.align || 'left';
      const anchor = anchorMap[al] || 'start';
      const ff     = esc(a.family || 'sans-serif');
      const fw     = a.weight || 400;
      const sz     = a.size || 16;
      const lh     = a.lineHeight || 1.2;
      const fillStr = (!fill || fill === 'none') ? '#0F1419' : fill;
      const baseStyle = ` font-family="${ff}" font-size="${sz}" font-weight="${fw}" ` +
        `text-anchor="${anchor}" dominant-baseline="text-before-edge" ` +
        `fill="${fillStr}" stroke="${stroke === 'none' ? 'none' : stroke}" stroke-width="${sw}"${dp}${transform}`;

      if (a.width != null) {
        let textX = a.x;
        if (al === 'center') textX = a.x + a.width / 2;
        else if (al === 'right') textX = a.x + a.width;
        const lines = wordWrapLines(a.content || '', a.width, a.family || 'sans-serif', sz, fw);
        const tspans = lines.map((line, i) => {
          const pos = i === 0
            ? `x="${textX.toFixed(3)}" y="${a.y.toFixed(3)}"`
            : `x="${textX.toFixed(3)}" dy="${lh}em"`;
          return `<tspan ${pos}>${esc(line)}</tspan>`;
        }).join('');
        return `<text${baseStyle}>${tspans}</text>`;
      }
      return `<text x="${a.x.toFixed(3)}" y="${a.y.toFixed(3)}"${baseStyle}>${esc(a.content || '')}</text>`;
    }
  }
  return '';
}

function buildSVG(shapes, tight = false) {
  const s = store.get();
  const defs = [];
  const body = shapes.map(sh => shapeToSVG(sh, defs)).filter(Boolean).join('\n  ');
  const defsBlock = defs.length ? `<defs>\n  ${defs.join('\n  ')}\n</defs>\n  ` : '';

  let vx = 0, vy = 0, wPx, hPx;
  if (tight) {
    const bbox = _contentBBox();
    if (bbox) {
      vx = bbox.x; vy = bbox.y; wPx = bbox.w; hPx = bbox.h;
    } else {
      wPx = inToPx(s.artboard.w); hPx = inToPx(s.artboard.h);
    }
  } else {
    wPx = inToPx(s.artboard.w); hPx = inToPx(s.artboard.h);
  }
  const wIn = pxToIn(wPx), hIn = pxToIn(hPx);

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1"
     width="${wIn.toFixed(4)}in" height="${hIn.toFixed(4)}in"
     viewBox="${vx.toFixed(3)} ${vy.toFixed(3)} ${wPx.toFixed(3)} ${hPx.toFixed(3)}">
  <title>Laser Maker Export</title>
  <desc>${wIn.toFixed(3)} × ${hIn.toFixed(3)} inches</desc>
  ${defsBlock}<g>
  ${body}
  </g>
</svg>
`;
}

function _contentBBox() {
  const s = store.get();
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

  function rotateCorner(px, py, cx, cy, deg) {
    const r = deg * Math.PI / 180;
    const cos = Math.cos(r), sin = Math.sin(r);
    const dx = px - cx, dy = py - cy;
    return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
  }

  function expandPoint(x, y) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  // ponytail: clip clamp treats clipRect as axis-aligned in artboard space,
  // matching this function's existing blind spot to group rotation.
  function clampToClip(b, clip) {
    if (!clip) return b;
    const x1 = Math.max(b.x, clip.x), y1 = Math.max(b.y, clip.y);
    const x2 = Math.min(b.x + b.w, clip.x + clip.w);
    const y2 = Math.min(b.y + b.h, clip.y + clip.h);
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  }

  function processShape(sh, clip) {
    if (sh.visible === false) return;
    if (sh.type === 'group') {
      const childClip = sh.clipRect ? clampToClip(sh.clipRect, clip) : clip;
      (sh.children || []).forEach(c => processShape(c, childClip));
      return;
    }
    let b = artboard.getShapeBBox(sh);
    if (!b || (b.w === 0 && b.h === 0)) return;
    if (clip) { b = clampToClip(b, clip); if (b.w <= 0 || b.h <= 0) return; }
    const resolved = resolveAppearance(sh);
    const half = (resolved.strokeWidth ?? 0) / 2;
    const x1 = b.x - half, y1 = b.y - half;
    const x2 = b.x + b.w + half, y2 = b.y + b.h + half;
    const corners = [
      { x: x1, y: y1 }, { x: x2, y: y1 },
      { x: x2, y: y2 }, { x: x1, y: y2 },
    ];
    if (sh.rotation) {
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      corners.forEach(p => {
        const rot = rotateCorner(p.x, p.y, cx, cy, sh.rotation);
        expandPoint(rot.x, rot.y);
      });
    } else {
      corners.forEach(p => expandPoint(p.x, p.y));
    }
  }

  s.shapes.forEach(sh => processShape(sh, null));
  if (minX === Infinity) return null;
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

// Text → outlines with the same engine as Convert to Vector (exact glyphs,
// overlaps merged so a stroke has no lines inside letters). The export gets
// only vector paths, so Illustrator never needs the font.
async function _outlineAll(sh) {
  if (sh.type === 'group') return { ...sh, children: await Promise.all(sh.children.map(_outlineAll)) };
  if (sh.type !== 'text' || sh.visible === false) return sh;
  try {
    const rep = await outlineText(sh);
    if (!rep) return sh;
    // Rotate about the text box's center, as on canvas — the fresh outline has no cached bbox.
    return sh.rotation
      ? { type: 'group', children: [{ ...rep, rotation: 0 }], rotation: sh.rotation, _bbox: artboard.getShapeBBox(sh) }
      : rep;
  }
  catch (err) { console.warn('text-to-path failed for', sh.id, err); return sh; }
}

// The flattened drawing for the laser + the native shapes, so Import Vector can
// reopen the same file fully editable (see project-file.js).
async function _makeSVG(tight = false) {
  const { shapes, artboard: board } = store.get();
  const native = JSON.parse(JSON.stringify(shapes)); // before the await: matches what gets drawn
  const outlined = await Promise.all(shapes.map(_outlineAll));
  return packProject(buildSVG(outlined, tight), {
    artboard: board, shapes: native,
    name: _nameInput.value || _headerName.value, project: _projectInput.value || _headerProject.value,
  });
}

function _saveLocally(svg, filename) {
  const blob = new Blob([svg], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename ?? 'laser.svg';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 100);
  toast('SVG exported');
}

async function download(filename, tight = false) {
  const svg = await _makeSVG(tight);
  _saveLocally(svg, filename);
  return svg;
}


// ---- Export dialog ----
const _backdrop     = document.getElementById('export-backdrop');
const _nameInput    = document.getElementById('export-name');
const _projectInput = document.getElementById('export-project');
const _headerName   = document.getElementById('header-name');
const _headerProject = document.getElementById('header-project');
const _preview     = document.getElementById('export-filename-preview');
const _errorMsg    = document.getElementById('export-error-msg');
const _confirmBtn      = document.getElementById('export-confirm-btn');
const _cancelBtn       = document.getElementById('export-cancel-btn');
const _downloadBtn     = document.getElementById('export-download-btn');
const _driveError      = document.getElementById('export-drive-error');
const _driveDownloadBtn = document.getElementById('export-drive-download-btn');
const _driveErrorClose = document.getElementById('export-drive-error-close');
const _tightCb    = document.getElementById('export-tight-cb');
const _tightLabel = document.getElementById('export-tight-label');

_tightCb.addEventListener('change', () => {
  _tightLabel.textContent = _tightCb.checked ? 'Fit to content' : 'Fit to artboard';
});

function _fitPiInput(input) {
  const chars = Math.max(input.value.length, input.placeholder.length, 16);
  input.style.width = chars + 'ch';
}
_headerName.addEventListener('input', () => _fitPiInput(_headerName));
_headerProject.addEventListener('input', () => _fitPiInput(_headerProject));
_fitPiInput(_headerName);
_fitPiInput(_headerProject);

function _slugify(str) {
  return str.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '') || null;
}

function _updatePreview() {
  const name    = _slugify(_nameInput.value);
  const project = _slugify(_projectInput.value);
  if (name && project) {
    _preview.textContent = `${name}-${project}_laser.svg`;
  } else if (name) {
    _preview.textContent = `${name}_laser.svg`;
  } else if (project) {
    _preview.textContent = `${project}_laser.svg`;
  } else {
    _preview.textContent = 'laser.svg';
  }
}

function _openDialog() {
  // Pre-fill from header inputs if dialog fields are empty
  if (!_nameInput.value && _headerName.value) _nameInput.value = _headerName.value;
  if (!_projectInput.value && _headerProject.value) _projectInput.value = _headerProject.value;
  _backdrop.hidden = false;
  _updatePreview();
  _nameInput.focus();
}

function _closeDialog() {
  _backdrop.hidden = true;
  _nameInput.classList.remove('export-field-input--error');
  _projectInput.classList.remove('export-field-input--error');
  _errorMsg.hidden = true;
}

function _clearError(input) {
  input.classList.remove('export-field-input--error');
  _errorMsg.hidden = true;
}

_nameInput.addEventListener('input', () => { _updatePreview(); _clearError(_nameInput); });
_projectInput.addEventListener('input', () => { _updatePreview(); _clearError(_projectInput); });

_cancelBtn.addEventListener('click', _closeDialog);
_backdrop.addEventListener('click', e => { if (e.target === _backdrop) _closeDialog(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !_backdrop.hidden) _closeDialog(); });

function _validateFields() {
  const name    = _slugify(_nameInput.value);
  const project = _slugify(_projectInput.value);
  if (!name || !project) {
    const missing = [];
    if (!name)    { _nameInput.classList.remove('export-field-input--error'); void _nameInput.offsetWidth; _nameInput.classList.add('export-field-input--error'); missing.push('name'); }
    if (!project) { _projectInput.classList.remove('export-field-input--error'); void _projectInput.offsetWidth; _projectInput.classList.add('export-field-input--error'); missing.push('project'); }
    _errorMsg.textContent = missing.length === 2 ? 'Name and project are required.' : `${missing[0] === 'name' ? 'Your name' : 'Project'} is required.`;
    _errorMsg.hidden = false;
    (name ? _projectInput : _nameInput).focus();
    return null;
  }
  return `${name}-${project}_laser.svg`;
}

function _syncHeader() {
  _headerName.value    = _nameInput.value;
  _headerProject.value = _projectInput.value;
}

// Download button — local only
_downloadBtn.addEventListener('click', async () => {
  const filename = _validateFields();
  if (!filename) return;
  _syncHeader();
  _closeDialog();
  await download(filename, _tightCb.checked);
});

// Save to D13 Cloud button
_confirmBtn.addEventListener('click', async () => {
  const filename = _validateFields();
  if (!filename) return;
  _syncHeader();
  const tight = _tightCb.checked;

  _driveError.hidden = true;
  _confirmBtn.disabled = true;
  _confirmBtn.textContent = 'Saving…';
  _backdrop.hidden = true; // hide export dialog so PIN dialog appears alone

  const svg = await _makeSVG(tight);
  const result = await uploadToDrive(svg, filename);

  _confirmBtn.disabled = false;
  _confirmBtn.textContent = 'Save to Cloud';

  if (result === true) {
    showToast(`Saved to Drive · ${filename}`, { success: true });
  } else {
    _backdrop.hidden = false; // restore export dialog
    if (result === false) {
      _driveError.hidden = false;
      const _doDownload = () => { _saveLocally(svg, filename); _closeDialog(); };
      _driveDownloadBtn.onclick = _doDownload;
      _driveErrorClose.onclick  = _doDownload;
    }
    // result === null means user skipped PIN — dialog reopens, no error
  }
});

_projectInput.addEventListener('keydown', e => { if (e.key === 'Enter') _confirmBtn.click(); });
_nameInput.addEventListener('keydown', e => { if (e.key === 'Enter') _projectInput.focus(); });

document.getElementById('export-btn').addEventListener('click', _openDialog);
