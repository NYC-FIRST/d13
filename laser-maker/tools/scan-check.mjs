// Self-check for modules/scan-process.js — run: node laser-maker/tools/scan-check.mjs
import assert from 'node:assert/strict';
import { toGray, flatten, otsu, detectLogo, despeckle, autoParams, frameDiff, iou, sharpness, boxBlur } from '../modules/scan-process.js';

// Synthetic held-up shot: paper lit from the right (gradient 120 → 230), an
// ink square outline, a dark room band on the left edge, one 1px dust speck.
const W = 200, H = 150;
const img = new Float32Array(W * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  let v = 120 + (110 * x) / W;
  if (x < 10) v = 30;                                                    // room
  const inSq = x >= 60 && x < 120 && y >= 40 && y < 100;
  const inHole = x >= 64 && x < 116 && y >= 44 && y < 96;
  if (inSq && !inHole) v = 20;                                           // ink
  img[y * W + x] = v;
}
img[20 * W + 170] = 20;                                                  // dust

// Flatten evens out the lighting gradient on bare paper.
const f = flatten(img, W, H);
assert.ok(img[130 * W + 190] - img[130 * W + 30] > 80, 'raw has a gradient');
assert.ok(Math.abs(f[130 * W + 190] - f[130 * W + 30]) < 15, 'flatten removes it');

// Detect: box hugs the square, ignores the room band and the dust.
const { box, level } = detectLogo(img, W, H);
assert.ok(box, 'found the logo');
assert.ok(box.x > 40 && box.x <= 60, `left edge ${box.x}`);
assert.ok(box.x + box.w >= 120 && box.x + box.w < 140, `right edge ${box.x + box.w}`);
assert.ok(box.y > 25 && box.y <= 40 && box.y + box.h >= 100 && box.y + box.h < 115, 'vertical');
assert.ok(level > 10 && level < 90, `level ${level}`);

// Paper fully inside the frame on a dark room: flattening leaves a dark ring
// around the paper edge that must not swallow the crop.
const room = new Float32Array(W * H);
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const onPaper = x >= 30 && x < 170 && y >= 20 && y < 130;
  room[y * W + x] = onPaper ? 220 : 40 + rnd() * 24;              // noisy webcam room
  if (x >= 80 && x < 110 && y >= 60 && y < 90) room[y * W + x] = 20;   // solid ink blob
}
const r = detectLogo(room, W, H).box;
assert.ok(r && r.x >= 70 && r.x + r.w <= 120 && r.y >= 50 && r.y + r.h <= 100, `ring case ${JSON.stringify(r)}`);

// Face beside the paper: eyes on skin flatten into dark blobs off the frame
// edge. They must stay out of the box.
for (const [paper, skin] of [
  [[222, 220, 216], [205, 150, 120]],    // neutral light, medium skin
  [[222, 220, 216], [235, 205, 190]],    // pale skin
  [[222, 220, 216], [110, 75, 55]],      // dark skin
  [[230, 212, 185], [225, 175, 140]],    // warm lamp: paper itself tinted
  [[175, 173, 170], [250, 222, 208]],    // shadowed paper, face lit brighter
]) {
  const rgba = new Uint8ClampedArray(W * H * 4);
  const set = (x, y, r, g, b) => { const i = 4 * (y * W + x); rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let c = [50, 50, 50];                                                       // room
    if (x >= 15 && x < 110 && y >= 15 && y < 135) c = paper;                   // paper
    const sq = x >= 40 && x < 85 && y >= 50 && y < 95, hole = x >= 44 && x < 81 && y >= 54 && y < 91;
    if (sq && !hole) c = [25, 25, 30];                                          // ink
    if (x >= 118 && x < 192 && y >= 25 && y < 125) c = skin;                    // skin
    if (y >= 60 && y < 67 && ((x >= 135 && x < 147) || (x >= 162 && x < 174))) c = [40, 28, 25];   // eyes
    set(x, y, ...c);
  }
  const g = toGray(rgba, W, H);
  const fb = detectLogo(g, W, H, { rgba }).box;
  assert.ok(fb && fb.x >= 30 && fb.x <= 40 && fb.x + fb.w <= 95 && fb.y >= 40 && fb.y + fb.h <= 105, `face case ${skin}: ${JSON.stringify(fb)}`);
}

// The screenshot case: sheet held beside a face, over a black/white checked
// sweater (neutral, so no tint check helps), faint pencil + one bold dot.
// The box must stay on the sheet.
{
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let c = [40, 40, 42];                                                        // room
    if (x >= 40 && x < 95 && y >= 12 && y < 20) c = [35, 30, 28];               // hair
    if (x >= 40 && x < 95 && y >= 20 && y < 90) c = [205, 150, 120];            // face
    if (y >= 45 && y < 50 && ((x >= 52 && x < 60) || (x >= 75 && x < 83))) c = [40, 28, 25];   // eyes
    if (y >= 95 && x < 100) c = x % 16 < 10 && (y - 95) % 16 >= 3 && (y - 95) % 16 < 13 ? [30, 30, 30] : [200, 200, 200];   // sweater: black blocks in white yarn
    if (x >= 100 && x < 175 && y >= 10 && y < 140) {                             // sheet
      c = [225, 224, 221];
      const out = x >= 115 && x < 160 && y >= 30 && y < 120, inn = x >= 117 && x < 158 && y >= 32 && y < 118;
      if (out && !inn) c = [160, 160, 162];                                      // faint pencil
      if (x >= 130 && x < 134 && y >= 50 && y < 54) c = [50, 50, 52];            // bold dot
    }
    const i = 4 * (y * W + x); rgba[i] = c[0]; rgba[i + 1] = c[1]; rgba[i + 2] = c[2]; rgba[i + 3] = 255;
  }
  const sb = detectLogo(toGray(rgba, W, H), W, H, { rgba }).box;
  assert.ok(sb && sb.x >= 100 && sb.x + sb.w <= 175 && sb.y >= 10 && sb.y + sb.h <= 140, `sheet case ${JSON.stringify(sb)}`);
  assert.ok(sb.x <= 115 && sb.x + sb.w >= 160, `faint pencil kept ${JSON.stringify(sb)}`);
}

// Blank page → no box.
assert.equal(detectLogo(new Float32Array(W * H).fill(200), W, H).box, null, 'blank page');

// autoParams: even lighting + 1-bit, with the cut between ink and flattened
// paper on BOTH the shadowed and the lit side.
const p = autoParams(img, W, H, 1000);
assert.equal(p.threshold, true);
assert.equal(p.flatten, true);
const cut = p.level * 2.55;
assert.ok(f[75 * W + 62] < cut && f[130 * W + 30] > cut && f[130 * W + 190] > cut, `auto level ${p.level}`);
assert.equal(p.despeckle, 4);
assert.ok(otsu(img).t > 20);

// Despeckle: 2x2 dot gone, 10x10 block kept.
const b = new Float32Array(50 * 50).fill(255);
for (const [x, y] of [[5, 5], [6, 5], [5, 6], [6, 6]]) b[y * 50 + x] = 0;
for (let y = 20; y < 30; y++) for (let x = 20; x < 30; x++) b[y * 50 + x] = 0;
despeckle(b, 50, 50, 9);
assert.equal(b[5 * 50 + 5], 255, 'speck removed');
assert.equal(b[25 * 50 + 25], 0, 'block kept');

// Steadiness helpers.
const shifted = new Float32Array(W * H);
for (let i = 0; i < img.length; i++) shifted[i] = img[(i + 7) % img.length];
assert.equal(frameDiff(img, img), 0);
assert.ok(frameDiff(img, shifted) > 0.02, 'motion detected');
assert.equal(iou({ x: 0, y: 0, w: 10, h: 10 }, { x: 0, y: 0, w: 10, h: 10 }), 1);
assert.equal(iou({ x: 0, y: 0, w: 10, h: 10 }, null), 0);

// Sharpness: an out-of-focus copy scores lower.
assert.ok(sharpness(img, W, H) > 2 * sharpness(boxBlur(img, W, H, 3), W, H), 'blur scores lower');

console.log('scan-process: all checks pass');
