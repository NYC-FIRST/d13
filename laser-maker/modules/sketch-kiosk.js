// =============================================================================
// sketch-kiosk.js — Sketch to Etch: a Photo Booth-style webcam "scanner".
//
// Flow: camera → (3-2-1 countdown) → edit → Done → an Etch `image` on canvas.
//   camera  live webcam (not mirrored), optional Live B&W view + logo box.
//           Hold still mode auto-starts the countdown once the paper is steady;
//           click / Space always works.
//           drag a box on the live video = snap now, cropped to that box.
//   edit    auto crop box (drag to draw a new one, handles resize, Space+drag moves the photo under it),
//           eraser, lasso erase, kiosk undo/redo, shared etch controls.
//   Done    image shape: href = the CROPPED photo only (crop baked in; the
//           full photo is never stored), attrs.etch = params, attrs.scan =
//           { crop, ops } in href px so it can be reopened to re-erase/retune
//           (double-click an image, or "Edit in Sketch to Etch").
//
// Erase ops are an OUTPUT mask in the etch pipeline (scanEraser): erased pixels
// come out white and nothing else changes, so erasing never grows black and
// survives later slider changes. href stays the un-erased crop.
// Ops are vectors in source px: small, and undo is a pop.
//
// Must be imported FIRST in app.js: its capture-phase key listener has to run
// before every other window key listener so the canvas never sees kiosk keys.
// See docs/sketch-to-etch-plan.md.
// =============================================================================
import { store } from './state.js';
import { artboard } from './artboard.js';
import { tools } from './tools.js';
import { uid, PX_PER_INCH } from './utils.js';
import { toast } from './toast.js';
import { DEFAULT_ETCH, processToCanvas, loadImage } from './image-filters.js';
import { mountEtchControls } from './etch-controls.js';
import { toGray, detectLogo, autoParams, frameDiff, iou, paintOp, scanEraser, boxBlur, sharpness } from './scan-process.js';

// ---- Calibration knobs (webcam noise / auto-exposure vary by laptop) ----
const LIVE_W = 480;        // live analysis width
const STILL_DIFF = 0.02;   // mean frame difference under this = not moving
const STILL_IOU = 0.9;     // logo box overlap frame to frame
const STILL_MS = 1000;     // stillness needed before the auto countdown
const MOVE_DIFF = 0.04;    // motion that cancels a Hold-still countdown / re-arms
const PREVIEW_CAP = 2000;  // edit preview: crop's on-screen device px, capped
const OUT_MIN = 1200;      // output longest side: small crops are upscaled (≤4×)
                           // BEFORE the 1-bit cut → smooth edges, ~400 DPI at 3 in
const PLACE_W_IN = 3;      // new scans land this wide on the canvas
const COUNT_FROM = 3;
const BURST_MS = 600;      // snap keeps the sharpest frame in this window (autofocus hunting)
const FOCUS_WIN = 400;     // native px square, centered on the logo, scored for focus

const $ = id => document.getElementById(id);
const K = {
  backdrop: $('kiosk-backdrop'), kiosk: $('kiosk'), hint: $('kiosk-hint'),
  stage: $('kiosk-stage'), canvas: $('kiosk-canvas'), video: $('kiosk-video'),
  msg: $('kiosk-msg'), count: $('kiosk-count'), flash: $('kiosk-flash'),
  undo: $('kiosk-undo'), redo: $('kiosk-redo'), brush: $('kiosk-brush'),
  shutter: $('kiosk-shutter'), upload: $('kiosk-upload-input'), retake: $('kiosk-retake'),
  cancel: $('kiosk-cancel'), close: $('kiosk-close'), done: $('kiosk-done'),
  liveBW: $('kiosk-dev-livebw'), flatten: $('kiosk-dev-flatten'), res: $('kiosk-dev-res'),
  cam: $('kiosk-cam'),
};
const ctx = K.canvas.getContext('2d');

// ---- Dev toggles (pending UX decision — see plan D6/D15). Persisted. ----
const DEV_KEY = 'lm-kiosk-dev2';   // v2: new defaults reset any saved v1 prefs
const dev = { liveBW: false, flatten: true, mode: 'shoot' };
try { Object.assign(dev, JSON.parse(localStorage.getItem(DEV_KEY))); } catch (_) { /* defaults */ }
const saveDev = () => { try { localStorage.setItem(DEV_KEY, JSON.stringify(dev)); } catch (_) { /* ignore */ } };

// ---- State ----
let stage = 'closed';      // closed | camera | edit
let editId = null;         // image being reopened (Done replaces it), else null
let stream = null, raf = 0;
let src = null;                  // un-erased photo canvas, camera/upload native resolution
let work = null;                 // display only: src with erase ops painted white
let cur = null;                  // undoable: { crop, ops, etch }
let hist = [], fut = [];
let view = { s: 1, ox: 0, oy: 0 };   // src px → stage css px
let preview = null;                  // processed crop canvas
let tool = 'crop';
let brush = 28;                      // eraser diameter, screen px
let drag = null, hover = null;
let W = 0, H = 0, dpr = 1;

// Slider drags snapshot once, on their first `input` (before the value moves).
let _sliding = false;
const controls = mountEtchControls($('kiosk-etch'), {
  onInput: p => { if (!_sliding) { snapshot(); _sliding = true; } cur.etch = p; schedulePreview(true); },
  onChange: p => { if (!_sliding) snapshot(); _sliding = false; cur.etch = p; schedulePreview(); },
  onAuto: () => { snapshot(); cur.etch = autoFor(cur.crop); controls.set(cur.etch); schedulePreview(); },
});

// ---- Canvas helpers ----
function newCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  return c;
}
// Any image/video/canvas → canvas on white, longest side ≤ max.
function toCanvas(img, max) {
  const iw = img.videoWidth || img.naturalWidth || img.width, ih = img.videoHeight || img.naturalHeight || img.height;
  const k = Math.min(1, max / Math.max(iw, ih));
  const c = newCanvas(iw * k, ih * k);
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.drawImage(img, 0, 0, c.width, c.height);
  return c;
}
// The crop region of the un-erased photo (white beyond it), longest side = max
// (0 = source res). Upscaling is smooth, so a later 1-bit cut gets clean curves.
function regionCanvas(crop, max = 0) {
  const k = max ? Math.min(4, max / Math.max(crop.w, crop.h)) : 1;
  const c = newCanvas(crop.w * k, crop.h * k);
  const x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.setTransform(k, 0, 0, k, -crop.x * k, -crop.y * k);
  x.drawImage(src, 0, 0);
  return c;
}
function grayOf(c) {
  return toGray(c.getContext('2d').getImageData(0, 0, c.width, c.height).data, c.width, c.height);
}

// ---- Erase ops (display copy; the real erase is the pipeline mask) ----
function rebuildWork() {
  work = newCanvas(src.width, src.height);
  const x = work.getContext('2d');
  x.drawImage(src, 0, 0);
  for (const op of cur.ops) paintOp(x, op);
}

// ---- Kiosk history (separate from canvas undo) ----
function snapshot() {
  hist.push(structuredClone(cur));
  if (hist.length > 60) hist.shift();
  fut = [];
  syncUI();
}
function stepHistory(from, to) {
  if (!from.length) return;
  to.push(structuredClone(cur));
  cur = from.pop();
  rebuildWork();
  controls.set(cur.etch);
  schedulePreview();
  syncUI();
}

// ---- Auto ----
function detectCrop(c) {
  const small = toCanvas(c, LIVE_W);
  const rgba = small.getContext('2d').getImageData(0, 0, small.width, small.height).data;
  const { box } = detectLogo(toGray(rgba, small.width, small.height), small.width, small.height, { flat: dev.flatten, rgba });
  if (!box) return { x: 0, y: 0, w: c.width, h: c.height };
  const k = c.width / small.width;
  return { x: Math.round(box.x * k), y: Math.round(box.y * k), w: Math.round(box.w * k), h: Math.round(box.h * k) };
}
// Output (href) longest side for a crop. A reopened scan is already baked at
// output resolution — never upscale it again (each reopen would resample).
let baked = false;
const outLongest = crop => (baked ? 1 : Math.min(4, Math.max(1, OUT_MIN / Math.max(crop.w, crop.h)))) * Math.max(crop.w, crop.h);
function autoFor(crop) {
  const r = regionCanvas(crop, 600);
  return { ...DEFAULT_ETCH, ...autoParams(grayOf(r), r.width, r.height, outLongest(crop), { flat: dev.flatten }) };
}

// ---- Open / close ----
let audio = null;
export function openKiosk(shapeId = null) {
  editId = shapeId;
  K.backdrop.hidden = false;
  try { audio ??= new AudioContext(); audio.resume(); } catch (_) { audio = null; }
  resize();
  const sh = shapeId && store.findShape(shapeId);
  if (sh?.type === 'image') loadShape(sh);
  else startCamera();
}

function closeKiosk() {
  stopCamera();
  K.backdrop.hidden = true;
  stage = 'closed';
  editId = null; src = work = preview = cur = null; drag = null;
}

function loadShape(sh) {
  const scan = sh.attrs.scan;
  setStage('edit');
  showMsg('Loading…');
  loadImage(scan?.src || sh.attrs.href).then(img => {
    if (stage !== 'edit') return;
    showMsg('');
    const etch = sh.attrs.etch ? { ...DEFAULT_ETCH, ...sh.attrs.etch } : null;
    const c = toCanvas(img, Infinity);
    baked = !!scan && !scan.src;   // v2 scan: href IS the baked crop
    enterEdit(c, scan ? { crop: scan.crop, ops: scan.ops, etch } : { crop: { x: 0, y: 0, w: c.width, h: c.height }, etch });
  }).catch(() => showMsg('Could not load that image.'));
}

function enterEdit(c, init = {}) {
  stopCamera();
  showMsg('');
  src = c; preview = null;
  cur = { crop: { ...(init.crop || detectCrop(c)) }, ops: structuredClone(init.ops || []), etch: null };
  rebuildWork();
  cur.etch = init.etch || autoFor(cur.crop);
  hist = []; fut = [];
  controls.set(cur.etch);
  setStage('edit');
  setTool('crop');
  fit();
  schedulePreview();
}

// ---- Camera stage ----
// Photo Booth behavior: the built-in FaceTime camera, full native frame.
// - Prefer the built-in camera: Chrome on macOS often defaults to an iPhone
//   (Continuity Camera), which streams VERTICAL when the phone is upright.
// - resizeMode 'none': a real sensor mode, never cropped/scaled by Chrome.
// - Widest mode, 16:9 like Photo Booth. MacBook FaceTime cameras also offer
//   1760×1328 and a 1552×1552 square (Center Stage) mode — asking for max
//   width AND max height separately landed on the square one.
// A picked camera (footer select) is remembered in localStorage.
const CAM_KEY = 'lm-kiosk-camera';
const BUILT_IN = /facetime|built-?in|integrated/i;
const camConstraints = id => ({
  audio: false,
  video: { ...(id && { deviceId: { exact: id } }), resizeMode: { ideal: 'none' }, width: { ideal: 4096 }, aspectRatio: { ideal: 16 / 9 } },
});

async function openStream() {
  const md = navigator.mediaDevices;
  let saved = null;
  try { saved = localStorage.getItem(CAM_KEY); } catch (_) { /* ignore */ }
  let s;
  try { s = await md.getUserMedia(camConstraints(saved)); }
  catch (e) { if (!saved || e.name === 'NotAllowedError') throw e; s = await md.getUserMedia(camConstraints(null)); }   // saved cam gone
  // Labels exist only after permission: now steer to the built-in camera.
  const cams = (await md.enumerateDevices()).filter(d => d.kind === 'videoinput');
  const curId = s.getVideoTracks()[0].getSettings().deviceId;
  if (!saved) {
    const builtIn = cams.find(d => BUILT_IN.test(d.label));
    if (builtIn && builtIn.deviceId !== curId) {
      s.getTracks().forEach(t => t.stop());
      s = await md.getUserMedia(camConstraints(builtIn.deviceId));
    }
  }
  const track = s.getVideoTracks()[0];
  // Camera picker (only worth showing with 2+ cameras).
  const id = track.getSettings().deviceId;
  K.cam.replaceChildren(...cams.map(d => Object.assign(document.createElement('option'), {
    value: d.deviceId, textContent: d.label || 'Camera', selected: d.deviceId === id,
  })));
  K.cam.hidden = cams.length < 2;
  return s;
}

async function startCamera() {
  setStage('camera');
  showMsg('Starting camera…');
  if (!navigator.mediaDevices?.getUserMedia) { showMsg('No camera access here. Use Upload photo.'); return; }
  let s;
  try {
    s = await openStream();
  } catch (e) {
    showMsg(e.name === 'NotAllowedError' ? 'The camera is blocked. Allow it in the address bar, or use Upload photo.'
      : e.name === 'NotFoundError' ? 'No camera found. Use Upload photo.'
      : 'The camera could not start. Use Upload photo.');
    return;
  }
  if (stage !== 'camera') { s.getTracks().forEach(t => t.stop()); return; }   // closed while asking
  stream = s;
  K.video.srcObject = s;
  try { await K.video.play(); } catch (_) { /* autoplay muted — fine */ }
  const label = s.getVideoTracks()[0].label;
  K.res.textContent = `${label ? label.replace(/\s*\(.*\)$/, '') + ' · ' : ''}${K.video.videoWidth}×${K.video.videoHeight}`;
  showMsg('');
  armed = true; stillMs = 0; prevGray = null;
  raf = requestAnimationFrame(liveLoop);
}

function stopCamera() {
  cancelAnimationFrame(raf); raf = 0;
  camDrag = null;
  cancelCountdown();
  stream?.getTracks().forEach(t => t.stop());
  stream = null;
  K.video.srcObject = null;
}

const live = newCanvas(LIVE_W, 270);
const liveCtx = live.getContext('2d', { willReadFrequently: true });
let prevGray = null, prevBox = null, stillMs = 0, lastT = 0, armed = true;
// Drag a box on the live video = snap now, cropped to it. camView maps stage px → video px.
let camDrag = null, camView = null;
const CAM_DRAG_MIN = 8;   // px: shorter = a click (countdown)

function liveLoop(t) {
  raf = requestAnimationFrame(liveLoop);
  const v = K.video;
  if (!v.videoWidth) return;
  const dt = lastT ? Math.min(100, t - lastT) : 0;
  lastT = t;
  const lw = LIVE_W, lh = Math.round(LIVE_W * v.videoHeight / v.videoWidth);
  if (live.height !== lh) { live.width = lw; live.height = lh; }
  liveCtx.drawImage(v, 0, 0, lw, lh);
  const id = liveCtx.getImageData(0, 0, lw, lh);
  const gray = toGray(id.data, lw, lh);
  const det = detectLogo(gray, lw, lh, { flat: dev.flatten, rgba: id.data });

  if (dev.mode === 'hold' && prevGray && !camDrag) {
    const diff = frameDiff(gray, prevGray);
    const still = diff < STILL_DIFF && det.box && iou(det.box, prevBox) > STILL_IOU;
    if (!armed) { if (diff > MOVE_DIFF || !det.box) armed = true; }        // re-arm after Retake
    else if (counting) { if (diff > MOVE_DIFF || !det.box) cancelCountdown(); }
    else {
      stillMs = still ? stillMs + dt : 0;
      if (stillMs >= STILL_MS) { stillMs = 0; startCountdown(); }
    }
  } else stillMs = 0;
  prevGray = gray; prevBox = det.box;

  // Draw: B&W (what the etch will see) or the plain video, plus the logo box.
  clearStage();
  const k = Math.min(W / lw, H / lh), dw = lw * k, dh = lh * k, dx = (W - dw) / 2, dy = (H - dh) / 2;
  camView = { dx, dy, s: dw / v.videoWidth };
  if (dev.liveBW) {
    renderLiveBW(v, gray, lw, lh, det.level * 2.55, dw);
    ctx.drawImage(hi, dx, dy, dw, dh);
  } else {
    ctx.drawImage(v, dx, dy, dw, dh);
  }
  if (camDrag?.moved) {
    const [a, b] = [camDrag.a, camDrag.b];
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), w = Math.abs(a.x - b.x), h = Math.abs(a.y - b.y);
    ctx.fillStyle = 'rgba(10,12,16,.55)';
    ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.rect(x, y, w, h); ctx.fill('evenodd');
    ctx.lineWidth = 2; ctx.strokeStyle = '#2563EB'; ctx.strokeRect(x, y, w, h);
  } else if (det.box) {
    const b = det.box, bx = dx + b.x * k, by = dy + b.y * k, bw = b.w * k, bh = b.h * k;
    ctx.save();
    ctx.setLineDash([8, 6]); ctx.lineWidth = 2; ctx.strokeStyle = '#22c55e';
    ctx.strokeRect(bx, by, bw, bh);
    ctx.restore();
    if (dev.mode === 'hold' && stillMs > 0 && !counting) {              // "Hold still…" ring
      const cx = bx + bw / 2, cy = by + bh / 2, r = 34;
      ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(255,255,255,.35)';
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#22c55e';
      ctx.beginPath(); ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + (stillMs / STILL_MS) * Math.PI * 2); ctx.stroke();
      ctx.font = '600 14px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
      ctx.fillText('Hold still…', cx, cy + r + 22);
    }
  }
}

// Live B&W at display resolution. Detection stays at LIVE_W (cheap); here the
// cut runs on the full camera frame, with the even-light background blurred at
// low res and upsampled by the GPU (drawImage) — drawing the 480 px B&W
// stretched across the stage looked pixelated.
const hi = newCanvas(1, 1), hiCtx = hi.getContext('2d', { willReadFrequently: true });
const bgLo = newCanvas(1, 1), bgLoCtx = bgLo.getContext('2d');
const bgHi = newCanvas(1, 1), bgHiCtx = bgHi.getContext('2d', { willReadFrequently: true });
function renderLiveBW(v, gray, lw, lh, cut, dw) {
  // Full quality for the screen: the camera frame at the displayed device px.
  const hw = Math.round(Math.min(v.videoWidth, dw * dpr)), hh = Math.round(hw * v.videoHeight / v.videoWidth);
  if (hi.width !== hw || hi.height !== hh) { hi.width = bgHi.width = hw; hi.height = bgHi.height = hh; }
  hiCtx.drawImage(v, 0, 0, hw, hh);
  const img = hiCtx.getImageData(0, 0, hw, hh), px = img.data;
  let bg = null;
  if (dev.flatten) {
    const b = boxBlur(gray, lw, lh, Math.max(lw, lh) / 16);
    if (bgLo.width !== lw || bgLo.height !== lh) { bgLo.width = lw; bgLo.height = lh; }
    const bd = bgLoCtx.createImageData(lw, lh);
    for (let i = 0, j = 0; j < b.length; i += 4, j++) { bd.data[i] = b[j]; bd.data[i + 3] = 255; }
    bgLoCtx.putImageData(bd, 0, 0);
    bgHiCtx.drawImage(bgLo, 0, 0, hw, hh);
    bg = bgHiCtx.getImageData(0, 0, hw, hh).data;
  }
  for (let i = 0; i < px.length; i += 4) {
    let g = px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114;
    if (bg) g = (g / Math.max(1, bg[i])) * 255;
    px[i] = px[i + 1] = px[i + 2] = g < cut ? 0 : 255;
  }
  hiCtx.putImageData(img, 0, 0);
}

// ---- Countdown, sound, capture ----
let counting = false, countTimer = 0;
function startCountdown() {
  if (counting || snapping || stage !== 'camera' || !stream) return;
  counting = true;
  let n = COUNT_FROM;
  const tick = () => {
    if (n === 0) { counting = false; K.count.textContent = ''; snap(); return; }
    K.count.textContent = n;
    K.count.classList.remove('pop'); void K.count.offsetWidth; K.count.classList.add('pop');
    tone(n === 1 ? 1175 : 880, 0.14);
    n--;
    countTimer = setTimeout(tick, 1000);
  };
  tick();
}
function cancelCountdown() {
  clearTimeout(countTimer);
  counting = false;
  K.count.textContent = '';
}

function tone(freq, dur, vol = 0.22) {
  if (!audio) return;
  const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
  o.frequency.value = freq;
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(audio.destination);
  o.start(t); o.stop(t + dur);
}
// Real shutter: freesound #249750 "Camera shutter in Sony A55" by matthiastidlund (CC0).
const shutterAudio = new Audio(new URL('../assets/sounds/shutter.ogg', import.meta.url).href);
function shutterSound() {
  shutterAudio.currentTime = 0;
  shutterAudio.play().catch(() => {});
}

// Autofocus can hunt (a face behind the paper, a hand leaving): grab every
// camera frame for BURST_MS and keep the sharpest one, scored on the logo.
let snapping = false;
async function snap(crop = null) {
  const v = K.video;
  if (!v.videoWidth || snapping) return;
  snapping = true;
  shutterSound();
  K.flash.classList.remove('go'); void K.flash.offsetWidth; K.flash.classList.add('go');
  const k = v.videoWidth / LIVE_W;
  const area = crop || (prevBox && { x: prevBox.x * k, y: prevBox.y * k, w: prevBox.w * k, h: prevBox.h * k })
    || { x: 0, y: 0, w: v.videoWidth, h: v.videoHeight };
  const fw = Math.round(Math.min(FOCUS_WIN, area.w)), fh = Math.round(Math.min(FOCUS_WIN, area.h));
  const fx = Math.round(area.x + (area.w - fw) / 2), fy = Math.round(area.y + (area.h - fh) / 2);
  let best = null, bestScore = -1;
  const end = performance.now() + BURST_MS;
  do {
    const c = toCanvas(v, Infinity);   // full native frame
    const score = sharpness(toGray(c.getContext('2d').getImageData(fx, fy, fw, fh).data, fw, fh), fw, fh);
    if (score > bestScore) { bestScore = score; best = c; }
    await new Promise(r => v.requestVideoFrameCallback(() => r()));
  } while (performance.now() < end && stage === 'camera');
  snapping = false;
  if (stage !== 'camera') return;
  baked = false;
  enterEdit(best, crop ? { crop } : {});
}

// Stage drag rect → video px, clamped to the frame. Null if it misses the frame.
function camCrop(a, b) {
  const v = K.video, { dx, dy, s } = camView;
  const cl = (n, m) => Math.max(0, Math.min(m, Math.round(n)));
  const x0 = cl((Math.min(a.x, b.x) - dx) / s, v.videoWidth), x1 = cl((Math.max(a.x, b.x) - dx) / s, v.videoWidth);
  const y0 = cl((Math.min(a.y, b.y) - dy) / s, v.videoHeight), y1 = cl((Math.max(a.y, b.y) - dy) / s, v.videoHeight);
  return x1 - x0 < 12 || y1 - y0 < 12 ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
function camUp() {
  const d = camDrag;
  camDrag = null;
  if (!d || stage !== 'camera') return;
  if (!d.moved) { startCountdown(); return; }       // click → countdown (no-op if already counting)
  const crop = camView && camCrop(d.a, d.b);
  if (crop) snap(crop);
}

// ---- Edit stage: view, render, preview ----
function fit() {
  if (!src) return;
  const s = Math.min((W - 48) / src.width, (H - 48) / src.height);
  view = { s, ox: (W - src.width * s) / 2, oy: (H - src.height * s) / 2 };
  renderEdit();
}
const toSrc = p => [Math.round((p.x - view.ox) / view.s), Math.round((p.y - view.oy) / view.s)];
function cropScreen(c = cur.crop) {
  return { x: c.x * view.s + view.ox, y: c.y * view.s + view.oy, w: c.w * view.s, h: c.h * view.s };
}

let _pvRaf = 0, _pvFast = false;
function schedulePreview(fast = false) {
  _pvFast = _pvFast || fast;
  if (_pvRaf) return;
  _pvRaf = requestAnimationFrame(() => {
    _pvRaf = 0;
    if (stage !== 'edit' || !cur) return;
    // Process at the crop's on-screen device px so the 1-bit preview is crisp.
    // Despeckle is in output px → rescale it to this preview's size.
    const r = cropScreen();
    const size = Math.min(PREVIEW_CAP, Math.max(r.w, r.h) * dpr) * (_pvFast ? 0.5 : 1);
    const region = regionCanvas(cur.crop, size);
    const etch = { ...cur.etch, despeckle: cur.etch.despeckle * (Math.max(region.width, region.height) / outLongest(cur.crop)) };
    preview = processToCanvas(region, etch, 0, scanEraser(cur));
    _pvFast = false;
    renderEdit();
  });
}

function clearStage() {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#16181d';
  ctx.fillRect(0, 0, W, H);
}

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
function handlePos(r, h) {
  return {
    x: r.x + (h.includes('w') ? 0 : h.includes('e') ? r.w : r.w / 2),
    y: r.y + (h.includes('n') ? 0 : h.includes('s') ? r.h : r.h / 2),
  };
}

function renderEdit() {
  if (stage !== 'edit' || !work) return;
  clearStage();
  ctx.save();
  ctx.translate(view.ox, view.oy); ctx.scale(view.s, view.s);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(work, 0, 0);
  ctx.restore();

  const r = cropScreen();
  ctx.fillStyle = 'rgba(10,12,16,.62)';                     // dim outside the crop
  ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.rect(r.x, r.y, r.w, r.h); ctx.fill('evenodd');

  // Inside the crop: etch preview — except while moving/resizing the box,
  // where the raw photo shows (the preview would lag behind the box).
  const moving = drag && (drag.kind === 'pan' || drag.kind === 'draw' || HANDLES.includes(drag.kind));
  if (preview && !moving) {
    ctx.fillStyle = '#fff'; ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.drawImage(preview, r.x, r.y, r.w, r.h);
  }
  ctx.lineWidth = 1.5; ctx.strokeStyle = '#2563EB';
  ctx.strokeRect(r.x, r.y, r.w, r.h);

  if (tool === 'crop') {
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#2563EB'; ctx.lineWidth = 1.5;
    for (const h of HANDLES) {
      const p = handlePos(r, h);
      ctx.beginPath(); ctx.rect(p.x - 5, p.y - 5, 10, 10); ctx.fill(); ctx.stroke();
    }
  }
  if (drag?.kind === 'lasso' && drag.pts.length > 1) {
    ctx.save();
    ctx.setLineDash([6, 4]); ctx.strokeStyle = '#E0241B'; ctx.lineWidth = 2;
    ctx.fillStyle = 'rgba(224,36,27,.12)';
    ctx.beginPath();
    drag.pts.forEach(([x, y], i) => { const sx = x * view.s + view.ox, sy = y * view.s + view.oy; i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); });
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
  }
  if (tool === 'erase' && hover) {
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#000'; ctx.beginPath(); ctx.arc(hover.x, hover.y, brush / 2, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.beginPath(); ctx.arc(hover.x, hover.y, brush / 2 - 1.5, 0, Math.PI * 2); ctx.stroke();
  }
}

// ---- Edit stage: pointer ----
const pt = e => { const b = K.canvas.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
function hitHandle(p) {
  const r = cropScreen();
  return HANDLES.find(h => { const q = handlePos(r, h); return Math.abs(q.x - p.x) <= 9 && Math.abs(q.y - p.y) <= 9; }) || null;
}
let spaceDown = false;   // Space+drag = move the photo under the box (Illustrator hand)
const CURSORS = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' };

K.canvas.addEventListener('pointerdown', e => {
  if (stage !== 'camera' && stage !== 'edit') return;
  if (e.button !== 0) return;
  const p = pt(e);
  if (stage === 'camera') {                      // click = countdown, drag = snap cropped (camUp)
    if (!stream) return;
    K.canvas.setPointerCapture(e.pointerId);
    camDrag = { a: p, b: p, moved: false };
    return;
  }
  if (!cur) return;
  K.canvas.setPointerCapture(e.pointerId);
  if (tool === 'crop') {
    snapshot();
    // Handle = resize, Space+drag = move the photo under the box, else draw a new box
    // (anywhere, even inside the old one: a bad auto box usually covers the drawing).
    drag = { kind: hitHandle(p) || (spaceDown ? 'pan' : 'draw'), start: p, crop0: { ...cur.crop }, view0: { ...view } };
  } else if (tool === 'erase') {
    snapshot();
    const op = { t: 'erase', r: Math.max(1, Math.round(brush / 2 / view.s)), pts: [toSrc(p)] };
    cur.ops.push(op);
    paintOp(work.getContext('2d'), op);
    drag = { kind: 'erase', op };
    schedulePreview(true);
  } else if (tool === 'lasso') {
    drag = { kind: 'lasso', pts: [toSrc(p)] };
  }
  renderEdit();
});

K.canvas.addEventListener('pointermove', e => {
  if (stage === 'camera') {
    K.canvas.style.cursor = 'crosshair';
    if (!camDrag) return;
    camDrag.b = pt(e);
    if (!camDrag.moved && Math.hypot(camDrag.b.x - camDrag.a.x, camDrag.b.y - camDrag.a.y) > CAM_DRAG_MIN) {
      camDrag.moved = true;
      cancelCountdown();                         // dragging wins over a running countdown
    }
    return;
  }
  if (stage !== 'edit' || !cur) return;
  const p = pt(e);
  hover = p;
  if (!drag) {
    K.canvas.style.cursor = tool === 'erase' ? 'none' : tool === 'lasso' ? 'crosshair' : (CURSORS[hitHandle(p)] || (spaceDown ? 'grab' : 'crosshair'));
    if (tool === 'erase') renderEdit();
    return;
  }
  if (drag.kind === 'pan') {
    // Move the photo under a box that stays put on screen.
    const dx = p.x - drag.start.x, dy = p.y - drag.start.y;
    view.ox = drag.view0.ox + dx; view.oy = drag.view0.oy + dy;
    cur.crop.x = Math.round(drag.crop0.x - dx / view.s);
    cur.crop.y = Math.round(drag.crop0.y - dy / view.s);
    K.canvas.style.cursor = 'grabbing';
  } else if (drag.kind === 'draw') {
    // Drag a fresh box over the drawing, clamped to the photo. Too small = keep the old box.
    const [ax, ay] = toSrc(drag.start), [bx, by] = toSrc(p);
    const cl = (v, m) => Math.max(0, Math.min(m, v));
    const x0 = cl(Math.min(ax, bx), src.width), x1 = cl(Math.max(ax, bx), src.width);
    const y0 = cl(Math.min(ay, by), src.height), y1 = cl(Math.max(ay, by), src.height);
    cur.crop = (x1 - x0 < 12 || y1 - y0 < 12) ? { ...drag.crop0 } : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  } else if (HANDLES.includes(drag.kind)) {
    const h = drag.kind, c0 = drag.crop0, MIN = 12;
    const dx = (p.x - drag.start.x) / view.s, dy = (p.y - drag.start.y) / view.s;
    let x0 = c0.x, y0 = c0.y, x1 = c0.x + c0.w, y1 = c0.y + c0.h;
    if (h.includes('w')) x0 = Math.min(x1 - MIN, x0 + dx);
    if (h.includes('e')) x1 = Math.max(x0 + MIN, x1 + dx);
    if (h.includes('n')) y0 = Math.min(y1 - MIN, y0 + dy);
    if (h.includes('s')) y1 = Math.max(y0 + MIN, y1 + dy);
    cur.crop = { x: Math.round(x0), y: Math.round(y0), w: Math.round(x1 - x0), h: Math.round(y1 - y0) };
  } else if (drag.kind === 'erase') {
    const op = drag.op, q = toSrc(p), last = op.pts[op.pts.length - 1];
    if (q[0] === last[0] && q[1] === last[1]) return;
    op.pts.push(q);
    paintOp(work.getContext('2d'), op, op.pts.length - 1);
    schedulePreview(true);
  } else if (drag.kind === 'lasso') {
    drag.pts.push(toSrc(p));
  }
  renderEdit();
});

function endDrag() {
  if (camDrag) { camUp(); return; }
  if (!drag) return;
  const d = drag;
  drag = null;
  if (d.kind === 'lasso') {
    if (d.pts.length >= 3) {
      snapshot();
      const op = { t: 'lasso', pts: d.pts };
      cur.ops.push(op);
      paintOp(work.getContext('2d'), op);
    }
  } else if (d.crop0 && JSON.stringify(d.crop0) === JSON.stringify(cur.crop)) {
    hist.pop(); syncUI();                        // a click, not a change
  }
  schedulePreview();
  renderEdit();
}
K.canvas.addEventListener('pointerup', endDrag);
K.canvas.addEventListener('pointercancel', () => { camDrag = null; endDrag(); });
K.canvas.addEventListener('pointerleave', () => { hover = null; if (stage === 'edit') renderEdit(); });

K.canvas.addEventListener('wheel', e => {
  if (stage !== 'edit' || !src) return;
  e.preventDefault();
  const p = pt(e), base = Math.min(W / src.width, H / src.height);
  const s = Math.max(base * 0.4, Math.min(base * 10, view.s * Math.exp(-e.deltaY * 0.0015)));
  view.ox = p.x - (p.x - view.ox) * (s / view.s);
  view.oy = p.y - (p.y - view.oy) * (s / view.s);
  view.s = s;
  renderEdit();
  clearTimeout(_zoomTimer);
  _zoomTimer = setTimeout(() => schedulePreview(), 150);   // re-render crisp at the new zoom
}, { passive: false });
let _zoomTimer = 0;

// ---- Done ----
function done() {
  if (!cur) return;
  // Bake the crop: only the cropped result is stored (never the full photo),
  // at native resolution, upscaled to OUT_MIN if smaller. Grayscale first —
  // etch only reads luma, and flat chroma lets a near-lossless JPEG stay small.
  const k = outLongest(cur.crop) / Math.max(cur.crop.w, cur.crop.h);
  const full = regionCanvas(cur.crop, outLongest(cur.crop));
  const fx = full.getContext('2d'), id = fx.getImageData(0, 0, full.width, full.height), d = id.data;
  for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
  fx.putImageData(id, 0, 0);
  // Erase ops move into the baked image's px, so reopening edits that image.
  const ops = cur.ops.map(op => ({
    ...op,
    ...(op.r && { r: op.r * k }),
    pts: op.pts.map(([x, y]) => [Math.round((x - cur.crop.x) * k), Math.round((y - cur.crop.y) * k)]),
  }));
  const scan = { v: 2, crop: { x: 0, y: 0, w: full.width, h: full.height }, ops };
  const etch = { ...cur.etch };
  const attrs = {
    href: full.toDataURL('image/jpeg', 0.95),  // un-erased; ops apply as a mask
    naturalW: full.width, naturalH: full.height,
    etch,
    etchHref: processToCanvas(full, etch, 0, scanEraser(scan)).toDataURL('image/png'),
    _etchSig: JSON.stringify(etch),          // matches image-etch-panel's signature → no re-bake
    scan,
  };
  const old = editId && store.findShape(editId);
  if (old) {
    // Reopened: keep center + width; height follows the new crop's aspect.
    const w = old.attrs.w, h = w * full.height / full.width;
    const cx = old.attrs.x + old.attrs.w / 2, cy = old.attrs.y + old.attrs.h / 2;
    store.commit(st => {
      const sh = store.findShape(old.id);
      if (!sh) return;
      sh.processType = 'etch';
      Object.assign(sh.attrs, attrs, { x: cx - w / 2, y: cy - h / 2, w, h });
      st.selection = [sh.id];
    }, 'sketch-to-etch');
  } else {
    const w = PLACE_W_IN * PX_PER_INCH, h = w * full.height / full.width;
    const b = artboard.canvasArea.getBoundingClientRect();
    const c = artboard.screenToArtboard(b.left + b.width / 2, b.top + b.height / 2);
    const id = uid('img');
    store.commit(st => {
      st.shapes.push({
        id, type: 'image', name: 'Sketch', processType: 'etch',
        attrs: { x: c.x - w / 2, y: c.y - h / 2, w, h, ...attrs },
        rotation: 0, visible: true, locked: false, fill: 'none', stroke: 'none', strokeWidth: 1,
      });
      st.selection = [id];
    }, 'sketch-to-etch');
  }
  tools.setActive('select');
  closeKiosk();
  toast('Sketch placed — set to Etch');
}

// ---- Tools / UI ----
function setStage(s) { stage = s; syncUI(); }
function setTool(t) {
  tool = t;
  K.kiosk.querySelectorAll('[data-ktool]').forEach(b => b.classList.toggle('active', b.dataset.ktool === t));
  K.canvas.style.cursor = t === 'erase' ? 'none' : t === 'lasso' ? 'crosshair' : 'grab';
  renderEdit();
}
function setBrush(b) { brush = Math.max(6, Math.min(160, Math.round(b))); K.brush.textContent = `${brush} px`; renderEdit(); }

const HINTS = {
  hold: 'Hold your drawing up to the camera and keep it still. Or click / press Space. Drag a box around it to snap just that.',
  shoot: 'Hold your drawing up to the camera, then click or press Space. Drag a box around it to snap just that.',
  edit: 'Drag around your drawing to crop. Drag the box edges to adjust. Space+drag to move. ⇧E eraser · Q lasso · [ ] brush size',
};
function syncUI() {
  K.kiosk.dataset.stage = stage;
  K.hint.textContent = stage === 'edit' ? HINTS.edit : HINTS[dev.mode];
  K.undo.disabled = !hist.length;
  K.redo.disabled = !fut.length;
  K.liveBW.checked = dev.liveBW;
  K.flatten.checked = dev.flatten;
  K.kiosk.querySelectorAll('[data-kmode]').forEach(b => b.classList.toggle('active', b.dataset.kmode === dev.mode));
}
function showMsg(m) { K.msg.textContent = m; K.msg.hidden = !m; }

function resize() {
  dpr = window.devicePixelRatio || 1;
  W = K.stage.clientWidth; H = K.stage.clientHeight;
  K.canvas.width = Math.round(W * dpr); K.canvas.height = Math.round(H * dpr);
  if (stage === 'edit') { fit(); schedulePreview(); }
}
new ResizeObserver(() => { if (!K.backdrop.hidden) resize(); }).observe(K.stage);

// ---- Wiring ----
$('sketch-btn').addEventListener('click', () => openKiosk());
$('ie-scan').addEventListener('click', () => {
  const s = store.get();
  if (s.selection.length === 1) openKiosk(s.selection[0]);
});
window.addEventListener('lm-edit-scan', e => openKiosk(e.detail));   // double-click an image (select.js)

K.kiosk.querySelectorAll('[data-ktool]').forEach(b => b.addEventListener('click', () => setTool(b.dataset.ktool)));
K.kiosk.querySelectorAll('[data-kmode]').forEach(b => b.addEventListener('click', () => {
  dev.mode = b.dataset.kmode; saveDev(); stillMs = 0; armed = true; cancelCountdown(); syncUI();
}));
K.liveBW.addEventListener('change', () => { dev.liveBW = K.liveBW.checked; saveDev(); });
K.flatten.addEventListener('change', () => {
  dev.flatten = K.flatten.checked; saveDev();
  if (stage === 'edit' && cur) { snapshot(); cur.etch = { ...cur.etch, flatten: dev.flatten }; controls.set(cur.etch); schedulePreview(); }
});
K.undo.addEventListener('click', () => stepHistory(hist, fut));
K.redo.addEventListener('click', () => stepHistory(fut, hist));
$('kiosk-brush-down').addEventListener('click', () => setBrush(brush / 1.25));
$('kiosk-brush-up').addEventListener('click', () => setBrush(brush * 1.25));
K.shutter.addEventListener('click', () => (counting ? cancelCountdown() : startCountdown()));
K.retake.addEventListener('click', () => { src = work = preview = cur = null; startCamera().then(() => { armed = false; }); });
K.cam.addEventListener('change', () => {
  try { localStorage.setItem(CAM_KEY, K.cam.value); } catch (_) { /* ignore */ }
  stopCamera();
  startCamera();
});
K.cancel.addEventListener('click', closeKiosk);
K.close.addEventListener('click', closeKiosk);
K.done.addEventListener('click', done);
K.upload.addEventListener('change', e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  const url = URL.createObjectURL(f);
  loadImage(url).then(img => { baked = false; enterEdit(toCanvas(img, Infinity)); })
    .catch(() => showMsg('Could not read that image.'))
    .finally(() => URL.revokeObjectURL(url));
});

// Capture phase + registered first (app.js) → the canvas never sees kiosk keys.
window.addEventListener('keydown', e => {
  if (K.backdrop.hidden) return;
  e.stopImmediatePropagation();
  const inField = /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'checkbox';
  const key = e.key.toLowerCase(), mod = e.metaKey || e.ctrlKey;
  if (e.key === 'Escape') { e.preventDefault(); closeKiosk(); return; }
  if (stage === 'camera' && e.code === 'Space') { e.preventDefault(); counting ? cancelCountdown() : startCountdown(); return; }
  if (stage !== 'edit' || inField) return;
  if (e.code === 'Space') { e.preventDefault(); if (!spaceDown) { spaceDown = true; K.canvas.style.cursor = 'grab'; } return; }
  if (mod && key === 'z') { e.preventDefault(); e.shiftKey ? stepHistory(fut, hist) : stepHistory(hist, fut); return; }
  if (mod && key === 'y') { e.preventDefault(); stepHistory(fut, hist); return; }
  if (mod) return;
  if (key === 'v') setTool('crop');
  else if (key === 'e' && e.shiftKey) setTool('erase');
  else if (key === 'q') setTool('lasso');
  else if (e.key === '[') setBrush(brush / 1.25);
  else if (e.key === ']') setBrush(brush * 1.25);
  else if (e.key === 'Enter') done();
  else return;
  e.preventDefault();
}, { capture: true });
window.addEventListener('keyup', e => {
  if (e.code === 'Space') spaceDown = false;
  if (!K.backdrop.hidden) e.stopImmediatePropagation();
}, { capture: true });

setBrush(brush);
syncUI();
