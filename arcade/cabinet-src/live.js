const D = __DATA__;
const root = document.querySelector(".ab");
const stage = root.querySelector(".ab-stage");
const layer = stage.querySelector(".ab-parts");
const readout = root.querySelector("[data-readout]");
const hint = root.querySelector("[data-hint]");
const buttons = [...root.querySelectorAll(".ab-part")];
const explodeBtn = document.querySelector("[data-explode]");
const lcd = layer.querySelector(".screen iframe");
const still = matchMedia("(prefers-reduced-motion: reduce)");
// WebKit (Safari, and every browser on iOS) paints a foreignObject's HTML ignoring the SVG transforms above it:
// the iframe comes out full size over the whole drawing. There it rides in an HTML layer over the svg instead,
// given the foreignObject's own screen matrix each frame (floatScreen). Moving it reloads it once, at start.
const fo = lcd.parentElement;
const float = /Apple/.test(navigator.vendor) && document.createElement("div");
if (float) {
  float.className = "screen float";
  Object.assign(float.style, { width: `${fo.width.baseVal.value}px`, height: `${fo.height.baseVal.value}px` });
  float.append(lcd);
  stage.append(float);
}

const nodes = [...layer.querySelectorAll(".it")].map((el) => ({
  el,
  piece: el.dataset.piece,
  g: el.dataset.g,
  key: Number(el.dataset.k),
  m: el.dataset.m.split(",").map(Number),
  shown: "",
}));
for (const node of nodes) node.lift = node.m[0] * D.V[0] + node.m[1] * D.V[1] + node.m[2] * D.V[2];
let order = nodes.map((_, i) => i);

const IDS = Object.keys(D.pieces);
const SPRING = D.spring;
const piece = Object.fromEntries(IDS.map((id) => [id, { x: 1, v: 0, target: 1, pending: null }]));
const groupById = Object.fromEntries(D.groups.map((g) => [g.id, g]));

let clock = 0, apart = true, selected = null, visible = false, frame = 0, last = 0;

function say(text) {
  if (readout.textContent !== text) readout.textContent = text;
}
function setApart(on) {
  if (apart === on) return;
  apart = on;
  const goal = on ? 1 : 0;
  let index = 0;
  for (const id of on ? D.stagger : [...D.stagger].reverse()) {
    if (piece[id].target === goal) piece[id].pending = null;
    else piece[id].pending = { value: goal, at: clock + (still.matches ? 0 : index++ * SPRING.stagger + (on ? 0 : D.late[id] ?? 0)) };
  }
  explodeBtn.textContent = on ? "Assemble" : "Explode";
  run();
}

function select(id) {
  if (selected === id) return;
  selected = id;
  for (const node of nodes) node.el.toggleAttribute("data-on", id !== null && node.g === id);
  stage.toggleAttribute("data-focus", id !== null);
  buttons.forEach((b) => b.toggleAttribute("data-on", b.dataset.g === id));
}

function steer(state, dt, calm) {
  if (state.pending && clock >= state.pending.at) {
    state.target = state.pending.value;
    state.pending = null;
  }
  if (calm) {
    state.x = state.target;
    state.v = 0;
    return false;
  }
  for (let i = 0; i < SPRING.substeps; i++) {
    const h = dt / SPRING.substeps;
    state.v += ((state.target - state.x) * SPRING.stiffness - state.v * SPRING.damping) * h;
    state.x += state.v * h;
  }
  if (Math.abs(state.target - state.x) < 2e-4 && Math.abs(state.v) < 2e-4) {
    state.x = state.target;
    state.v = 0;
    return state.pending !== null;
  }
  return true;
}

const svgEl = stage.querySelector("svg");
let boxShown = "";
function place() {
  // camera eases out as the parts leave: view box follows the mean share
  const mean = IDS.reduce((sum, id) => sum + piece[id].x, 0) / IDS.length;
  const t = Math.min(1, Math.max(0, mean * 1.6));
  const e = t * t * (3 - 2 * t);
  const base = D.box[0].map((v, i) => v + (D.box[1][i] - v) * e);
  const box = (zoom.on ? zoomView(base) : base).map((v) => v.toFixed(2)).join(" ");
  if (box !== boxShown) svgEl.setAttribute("viewBox", (boxShown = box));
  for (const node of nodes) {
    const share = piece[node.piece].x;
    const tx = (D.EX[0] * node.m[0] + D.EY[0] * node.m[1] + D.EZ[0] * node.m[2]) * share;
    const ty = (D.EX[1] * node.m[0] + D.EY[1] * node.m[1] + D.EZ[1] * node.m[2]) * share;
    const text = share === 0 ? "" : `translate(${tx.toFixed(2)} ${ty.toFixed(2)})`;
    if (text !== node.shown) {
      node.shown = text;
      if (text) node.el.setAttribute("transform", text);
      else node.el.removeAttribute("transform");
    }
  }
  const keyOf = (i) => nodes[i].key + nodes[i].lift * piece[nodes[i].piece].x;
  const next = nodes.map((_, i) => i).sort((a, b) => keyOf(a) - keyOf(b));
  if (next.some((i, at) => i !== order[at])) {
    for (const i of next) layer.moveBefore ? layer.moveBefore(nodes[i].el, null) : layer.appendChild(nodes[i].el);
    order = next;
  }
  floatScreen();
}

function floatScreen() {
  if (!float) return;
  const m = fo.getScreenCTM(), r = stage.getBoundingClientRect();
  if (m) float.style.transform = `matrix(${m.a},${m.b},${m.c},${m.d},${m.e - r.left},${m.f - r.top})`;
  // floated, no part can pass in front of it: while parts move it steps aside for the drawn LCD, which layers right,
  // and at rest it is masked by the parts drawn after the laptop (maskScreen)
  const moving = IDS.some((id) => piece[id].x !== piece[id].target || piece[id].pending);
  float.classList.toggle("hold", moving);
  const pose = `${apart}${order}`;
  if (m && !moving && pose !== maskedPose) {
    maskedPose = pose;
    maskScreen(m);
  }
}
let maskedPose = "";
// a mask in the screen's own units: white screen, black wherever a later part paints. Zoom leaves it valid
function maskScreen(m) {
  const inv = m.inverse(), box = float.getBoundingClientRect();
  const w = fo.width.baseVal.value, h = fo.height.baseVal.value, line = 1 / Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)); // ~1 page px, the drawn outline
  let ink = "";
  for (let el = fo.closest(".it").nextElementSibling; el; el = el.nextElementSibling) {
    const r = el.getBoundingClientRect();
    if (r.right < box.left || r.left > box.right || r.bottom < box.top || r.top > box.bottom) continue;
    const t = inv.multiply(el.getScreenCTM());
    ink += `<g transform="matrix(${t.a} ${t.b} ${t.c} ${t.d} ${t.e} ${t.f})">${el.innerHTML}</g>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><style>g *{fill:#000!important;stroke:#000!important;stroke-width:${line.toFixed(2)}px!important;vector-effect:none!important}.iso-line{fill:none!important}</style><mask id="m"><rect width="${w}" height="${h}" fill="#fff"/><g>${ink}</g></mask><rect width="${w}" height="${h}" fill="#fff" mask="url(#m)"/></svg>`;
  float.style.webkitMaskImage = float.style.maskImage = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

function idleText() {
  if (selected) return groupById[selected].say;
  const moving = IDS.some((id) => Math.abs(piece[id].x - piece[id].target) > 0.002 || piece[id].pending);
  if (moving) return apart ? "taking apart" : "closing up";
  return apart ? "apart · 12 wood parts · 2 printed" : "assembled · 12 wood parts";
}

function tick(now) {
  const dt = last ? Math.min((now - last) / 1000, 1 / 30) : 1 / 60;
  last = now;
  clock += dt;
  const calm = still.matches;
  let moving = false;
  for (const id of IDS) if (steer(piece[id], dt, calm)) moving = true;
  if (zoom.on && stepZoom(dt, calm)) moving = true;
  place();
  say(idleText());
  frame = visible && moving ? requestAnimationFrame(tick) : 0;
}
function run() {
  if (!frame && visible) {
    last = 0;
    frame = requestAnimationFrame(tick);
  }
}
new IntersectionObserver((entries) => {
  visible = entries[entries.length - 1].isIntersecting;
  if (visible) run();
}, { rootMargin: "120px 0px" }).observe(stage);

explodeBtn.addEventListener("click", () => {
  setApart(!apart);
  if (!still.matches) explodeBtn.animate([{ opacity: 0 }, { opacity: 1 }, { opacity: 0 }, { opacity: 1 }], { duration: 280, easing: "steps(4, jump-none)" }); // the new label blinks on
});
buttons.forEach((button) => {
  const show = () => select(button.dataset.g);
  const hide = () => select(null);
  button.addEventListener("pointerenter", show);
  button.addEventListener("focus", show);
  button.addEventListener("pointerleave", hide);
  button.addEventListener("blur", hide);
});
// The keys belong to the game on the screen. Clicking our buttons must not pull focus out of it,
// and any other click on the page hands focus straight back.
for (const b of [explodeBtn, ...buttons]) b.addEventListener("mousedown", (event) => event.preventDefault());
function playScreen() {
  const win = lcd.contentWindow;
  if (!win) return;
  win.focus();
  // a game is open: focus its simulator frame directly, as the arcade's keepSimFocused does
  const game = win.document.querySelector(".kiosk-overlay iframe");
  try {
    game?.focus();
    game?.contentWindow.frames[0]?.focus();
  } catch {} // sim frame not there yet: the arcade's own keepSimFocused catches up within a second
}
addEventListener("pointerup", (event) => !event.target.closest("a") && playScreen());

// MakeCode Arcade player-1 keys work the joystick and buttons
const KEYMAP = { ArrowUp: "up", KeyW: "up", ArrowDown: "down", KeyS: "down", ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right", Space: "a", KeyZ: "a", Enter: "b", KeyX: "b", KeyM: "menu", Escape: "exit" };
const SAY = { up: "↑", down: "↓", left: "←", right: "→", a: "A", b: "B", menu: "menu", exit: "exit" };
const held = new Set();
const caps = new Set(); // KeyboardEvent.codes held, to light their own caps in the box
const capEls = document.querySelectorAll(".cab-caps kbd");
const ctl = (id) => layer.querySelectorAll(`[data-ctl="${id}"]`);
const stickEls = ctl("stick"), ballEls = ctl("ball");
const aim = [0, 0], cur = [0, 0];
let stickFrame = 0, stickLast = 0;
// one smoothed tilt drives shaft and ball together each frame (CSS transitions interpolated the shear and the translate differently, so they wobbled apart)
function stickStep(t) {
  const dt = stickLast ? Math.min(0.05, (t - stickLast) / 1000) : 0.016;
  stickLast = t;
  const f = still.matches ? 1 : 1 - Math.exp(-dt * 28); // ~35 ms to settle, no overshoot
  cur[0] += (aim[0] - cur[0]) * f;
  cur[1] += (aim[1] - cur[1]) * f;
  if (Math.hypot(aim[0] - cur[0], aim[1] - cur[1]) < 0.02) cur.splice(0, 2, ...aim);
  const [dx, dy] = cur, C = D.ctl;
  // shear about the pivot: a point moves by d·(axis·(p − pivot))/|axis|², so the shaft top moves by d and the stub below swings back
  const [ax, ay] = C.axis, aa = ax * ax + ay * ay, [px, py] = C.pivot;
  const a = 1 + (dx * ax) / aa, b = (dy * ax) / aa, c = (dx * ay) / aa, d = 1 + (dy * ay) / aa;
  const tilt = dx || dy ? `matrix(${a},${b},${c},${d},${px - a * px - c * py},${py - b * px - d * py})` : "";
  stickEls.forEach((el) => (el.style.transform = tilt));
  ballEls.forEach((el) => (el.style.transform = dx || dy ? `matrix(1,0,0,1,${dx},${dy})` : ""));
  stickFrame = cur[0] === aim[0] && cur[1] === aim[1] ? 0 : requestAnimationFrame(stickStep);
  if (!stickFrame) stickLast = 0;
}
function drive() {
  const C = D.ctl, x = held.has("right") - held.has("left"), y = held.has("down") - held.has("up");
  const n = Math.hypot(x, y) || 1;
  aim[0] = (x * C.u[0] + y * C.v[0]) / n;
  aim[1] = (x * C.u[1] + y * C.v[1]) / n;
  if (!stickFrame) stickFrame = requestAnimationFrame(stickStep);
  for (const id of ["a", "b", "menu", "exit"]) ctl(id).forEach((el) => (el.style.transform = held.has(id) ? `matrix(1,0,0,1,${C.press[0]},${C.press[1]})` : ""));
  capEls.forEach((el) => el.toggleAttribute("data-on", caps.has(el.dataset.code)));
  if (held.size) hint.textContent = [...held].map((k) => SAY[k]).join(" ");
  else wording();
}
// Keys reach us three ways, and all of them only move the drawing; the game gets its keys natively.
//   1. this page has focus (rare: any click hands focus back to the screen)
//   2. the arcade grid on the screen has focus: same origin, so we listen on its window
//   3. a game has focus: its MakeCode frame is cross-origin and hides key events, but the `---run`
//      player posts every key up to its parent as a messagepacket ("keydown-ArrowLeft"), which is
//      the arcade's window, so we hear it there. `?cabinet` on the screen URL picks that player.
// code: a KeyboardEvent.code, so its own cap lights (the mouse passes the control's main key).
// A control stays held while any of its keys is: let go of ↑ with W still down and the stick stays up.
function press(code, down) {
  if (!KEYMAP[code]) return;
  if (down) caps.add(code);
  else caps.delete(code);
  held.clear();
  caps.forEach((c) => held.add(KEYMAP[c]));
  drive();
}
const fromKey = (event, down) => {
  if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
  press(event.code, down);
};
addEventListener("keydown", (event) => {
  if (!KEYMAP[event.code]) return;
  fromKey(event, true);
  playScreen(); // the next key goes to the game
});
addEventListener("keyup", (event) => fromKey(event, false));
const letGo = () => {
  held.clear();
  caps.clear();
  drive();
};
addEventListener("blur", letGo);
function hook() {
  const win = lcd.contentWindow;
  win.addEventListener("keydown", (event) => fromKey(event, true));
  win.addEventListener("keyup", (event) => fromKey(event, false));
  win.addEventListener("message", (event) => {
    const m = /^key(down|up)-(.+)$/.exec(event.data?.type === "messagepacket" ? event.data.channel : "");
    // the packet names the key ("ArrowLeft", "w", " "), not its code
    const code = !m ? "" : m[2] === " " ? "Space" : m[2].length === 1 ? "Key" + m[2].toUpperCase() : m[2];
    if (m) press(code, m[1] === "down");
  });
  playScreen();
}
lcd.addEventListener("load", hook); // every page the screen navigates to
if (lcd.contentDocument?.readyState === "complete" && lcd.contentWindow.location.href !== "about:blank") hook();

const wording = () => (hint.textContent = ""); // the box lists the keys; the hint only echoes the ones held
// ---- zoom: click the cabinet to fly in, the mouse looks around, Back flies out ----
// The figure goes full-window (CSS .zoomed) and the view box does the rest: it starts as the box that shows
// the cabinet exactly where the page had it, so the switch is invisible, then flies to ZOOM x.
const ZOOM = 3; // a third of the cabinet's height fills the window
const zoom = { on: false, t: 0, goal: 0, rest: null, aim: [0.5, 0.5], at: [0.5, 0.5] };
const clamp01 = (x) => Math.min(1, Math.max(0, x));
function fitBox(B, R) {
  const k = Math.min(R.width / B[2], R.height / B[3]); // px per unit, as preserveAspectRatio "meet" drew it
  const left = R.left + (R.width - B[2] * k) / 2, top = R.top + (R.height - B[3] * k) / 2;
  return [B[0] - left / k, B[1] - top / k, innerWidth / k, innerHeight / k];
}
function closeBox(B) {
  const h = B[3] / ZOOM, w = (h * innerWidth) / innerHeight;
  const centre = (lo, size, view, f) => (size > view ? lo + view / 2 + f * (size - view) : lo + size / 2);
  return [centre(B[0], B[2], w, zoom.at[0]) - w / 2, centre(B[1], B[3], h, zoom.at[1]) - h / 2, w, h];
}
function zoomView(B) {
  const a = fitBox(B, zoom.rest), b = closeBox(B);
  // scale in log space, so it zooms at a steady rate like a trackpad pinch; the centre moves with the zoom's progress
  const w = Math.exp(Math.log(a[2]) + (Math.log(b[2]) - Math.log(a[2])) * zoom.t), h = (w * innerHeight) / innerWidth;
  const u = (a[2] - w) / (a[2] - b[2] || 1);
  const cx = a[0] + a[2] / 2 + (b[0] + b[2] / 2 - a[0] - a[2] / 2) * u, cy = a[1] + a[3] / 2 + (b[1] + b[3] / 2 - a[1] - a[3] / 2) * u;
  return [cx - w / 2, cy - h / 2, w, h];
}
function stepZoom(dt, calm) {
  const ease = (rate) => (calm ? 1 : 1 - Math.exp(-dt * rate)); // eased, no overshoot
  zoom.t += (zoom.goal - zoom.t) * ease(5);
  if (Math.abs(zoom.goal - zoom.t) < 1e-3) zoom.t = zoom.goal;
  zoom.at = zoom.at.map((v, i) => v + (zoom.aim[i] - v) * ease(3.5)); // the look trails the mouse a little
  if (zoom.goal === 0 && zoom.t === 0) {
    zoom.on = false;
    document.body.classList.remove("zoomed", "unzooming");
    return false;
  }
  return zoom.t !== zoom.goal || Math.hypot(zoom.at[0] - zoom.aim[0], zoom.at[1] - zoom.aim[1]) > 1e-3;
}
// the window's middle 80% sweeps the whole cabinet, so its edges are reachable before the mouse leaves
const aimAt = (event) => (zoom.aim = [clamp01((event.clientX / innerWidth - 0.1) / 0.8), clamp01((event.clientY / innerHeight - 0.1) / 0.8)]);
function zoomIn(event) {
  if (zoom.on) return;
  zoom.rest = stage.getBoundingClientRect(); // ponytail: taken once; a window resize while zoomed flies back to the old spot
  zoom.on = true;
  zoom.goal = 1;
  zoom.at = event ? aimAt(event) : (zoom.aim = [0.5, 0.5]); // the eye button looks at the middle
  document.body.classList.add("zoomed");
  run();
}
function zoomOut() {
  zoom.goal = 0;
  setApart(false); // back to the info view as it started: assembled
  document.body.classList.add("unzooming"); // the page shows through while the cabinet shrinks back...
  arrive(); // ...and the panel arrives under it as it did on load
  run();
}
addEventListener("pointermove", (event) => {
  if (zoom.on && zoom.goal) {
    aimAt(event);
    run();
  }
});
const unzoomBtn = document.querySelector("[data-unzoom]");
unzoomBtn.addEventListener("mousedown", (event) => event.preventDefault());
unzoomBtn.addEventListener("click", zoomOut);
const eyeBtn = document.querySelector("[data-zoom]");
eyeBtn.addEventListener("mousedown", (event) => event.preventDefault());
eyeBtn.addEventListener("click", () => zoomIn(null));
// zoomed, a click anywhere off the cabinet flies back out
stage.closest("figure").addEventListener("click", (event) => zoom.on && zoom.goal && !event.target.closest(".it") && zoomOut());

// the info box spans the cabinet's right edge, top to bottom, as the cabinet stands assembled
const side = document.querySelector(".cab-side");
function align() {
  if (zoom.on) return;
  const r = svgEl.getBoundingClientRect(), B = D.box[0], top = side.getBoundingClientRect().top;
  const k = Math.min(r.width / B[2], r.height / B[3]), y0 = r.top + (r.height - B[3] * k) / 2; // preserveAspectRatio "meet"
  D.edge.forEach((p, i) => side.style.setProperty(i ? "--box-bottom" : "--box-top", `${(y0 + (p[1] - B[1]) * k - top).toFixed(1)}px`));
}
new ResizeObserver(align).observe(stage);
if (float) new ResizeObserver(floatScreen).observe(stage);
// back from the zoom, the panel arrives as it did on load: frame draws, buttons blink, rows rise
function arrive() {
  side.classList.remove("ready"); // first-load timing, not Info's quick one
  for (const anim of side.getAnimations({ subtree: true })) {
    anim.currentTime = 0;
    anim.play();
  }
  if (box.hasAttribute("data-info")) typeOut();
}

// ---- the mouse works the controls: drag the joystick, press the buttons ----
const BTN = { a: 0, b: 1, up: 2, down: 3, left: 4, right: 5, menu: 6 }; // MakeCode sim's {button} numbers (its sim.js)
const CODE = { up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", a: "Space", b: "Enter", menu: "KeyM", exit: "Escape" };
function toGame(k, down) {
  const win = lcd.contentWindow;
  if (!win) return;
  const game = win.document.querySelector(".kiosk-overlay iframe");
  // the grid is our own page: a key event reaches its kiosk.js directly
  if (!game) return down && win.dispatchEvent(new win.KeyboardEvent("keydown", { code: CODE[k] }));
  // a game: Exit is the arcade's (kiosk.js closes on this message); the rest go to MakeCode's simulator, which takes {button, pressed}
  if (k === "exit") return down && win.postMessage({ type: "messagepacket", channel: "keydown-Escape" }, "*");
  try {
    game.contentWindow.frames[0].postMessage({ button: BTN[k], pressed: down }, "*");
  } catch {} // simulator not loaded yet
}
function mouse(k, down) {
  if (held.has(k) === down) return;
  press(CODE[k], down);
  toGame(k, down);
}
let drag = null, usedCtl = false;
stage.addEventListener("pointerdown", (event) => {
  const el = event.target.closest?.("[data-ctl]");
  usedCtl = !!el;
  if (!el || event.button !== 0) return;
  event.preventDefault(); // keep focus in the game
  stage.setPointerCapture(event.pointerId);
  const k = el.dataset.ctl;
  if (k === "stick" || k === "ball") {
    drag = { x: event.clientX, y: event.clientY, dirs: new Set() };
    stage.classList.add("dragging");
  } else {
    drag = { button: k };
    mouse(k, true);
  }
});
stage.addEventListener("pointermove", (event) => {
  if (!drag || drag.button) return;
  // screen directions, not the drawing's tilted axes: a kid drags up to go up. 8-way like the real gate (22.5° sectors)
  const dx = event.clientX - drag.x, dy = event.clientY - drag.y, n = Math.hypot(dx, dy) || 1;
  const far = n > 10; // px of dead zone
  const want = new Set(far ? [dx / n > 0.38 && "right", dx / n < -0.38 && "left", dy / n > 0.38 && "down", dy / n < -0.38 && "up"].filter(Boolean) : []);
  for (const k of drag.dirs) if (!want.has(k)) mouse(k, false);
  for (const k of want) if (!drag.dirs.has(k)) mouse(k, true);
  drag.dirs = want;
});
function release() {
  if (!drag) return;
  if (drag.button) mouse(drag.button, false);
  else for (const k of drag.dirs) mouse(k, false);
  drag = null;
  stage.classList.remove("dragging");
}
stage.addEventListener("pointerup", release);
stage.addEventListener("pointercancel", release);
stage.addEventListener("click", (event) => {
  if (!usedCtl && !zoom.on && event.target.closest(".it")) zoomIn(event);
});

wording();
place();
say(idleText());
// opens in pieces, then flies together once
setTimeout(() => setApart(false), still.matches ? 0 : 500);
// ---- Info: "how it's built" types itself onto the box, terminal style ----
const infoBtn = document.querySelector("[data-info]"), box = document.querySelector(".cab-box"), infoScroll = box.querySelector(".cab-info");
const lines = [...box.querySelectorAll(".cab-how .cab-h, .cab-how .cab-about")].map((el) => [el, el.textContent]);
const NOISE = "#%&*+=<>/\\|01";
let typing = 0;
function typeOut() {
  cancelAnimationFrame(typing);
  const start = performance.now();
  const step = (now) => {
    let left = still.matches ? Infinity : (now - start) * 0.32; // characters so far, ~320 a second
    let cursorAt = lines.at(-1)[0];
    for (const [el, text] of lines) {
      const n = Math.max(0, Math.min(text.length, Math.floor(left)));
      // the typing head scrambles a few characters before they settle
      const noise = left > 0 && n < text.length ? Array.from({ length: Math.min(3, text.length - n) }, () => NOISE[(Math.random() * NOISE.length) | 0]).join("") : "";
      if (left >= 0 && left < text.length) cursorAt = el;
      el.textContent = text.slice(0, n) + noise;
      el.style.visibility = left > 0 ? "" : "hidden"; // lines not reached yet keep their space empty
      left -= text.length;
    }
    lines.forEach(([el]) => el.toggleAttribute("data-cursor", el === cursorAt));
    typing = left < 0 ? requestAnimationFrame(step) : 0;
  };
  step(start);
}
infoBtn.addEventListener("mousedown", (event) => event.preventDefault());
infoBtn.addEventListener("click", () => {
  const on = box.toggleAttribute("data-info");
  infoBtn.setAttribute("aria-pressed", on);
  side.classList.add("ready");
  infoScroll.scrollTop = 0;
  if (on) typeOut();
  else cancelAnimationFrame(typing);
});

// test hooks for headless captures
window.__arcade = { zoom, zoomOut, press: (keys) => { held.clear(); caps.clear(); keys.forEach((k) => (held.add(k), caps.add(CODE[k]))); drive(); }, setApart, select, still: () => IDS.every((id) => piece[id].x === piece[id].target && !piece[id].pending) };
