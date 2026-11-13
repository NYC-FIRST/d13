# Sketch to Etch — Plan (v1, interview in progress)

Branch: `sketch-to-etch` (off `upstream/main`). Status: **P0–P4 built** — shared controls, `scan-process.js`, inspector Auto, and the kiosk (camera, Hold still, edit tools, Done, reopen). Remaining: tuning with real webcams, plus the pending UX decisions below.

## Goal

A student draws a logo in ink on paper, holds it up to the laptop webcam, and snaps a photo
in a Photo Booth–style kiosk. The kiosk finds the logo, crops to it, turns it black and white,
and tunes it for etching. The student fixes small marks, then hits **Done**. The result lands on
the canvas as an **Etch** image. Its etch settings stay editable in the inspector, and the
student can reopen the scan to re-crop or re-erase it.

## Decisions so far

| # | Topic | Decision |
|---|-------|----------|
| D1 | Camera | Built-in laptop webcam; the student holds the paper up to the screen. **The preview is not mirrored**, so the drawing reads correctly while framing it. The capture is un-mirrored too: what you see is what you get. |
| D2 | Entry | **Sketch to Etch** button in the topbar (next to Import Image). It opens a floating kiosk modal. |
| D3 | Capture | Click or Space starts a 3-2-1 countdown with sound effects, then a shutter sound, a white flash and a freeze frame. |
| D4 | Crop | An auto-detected crop box with handles to resize it. Dragging the image pans it under the box; scroll or pinch zooms. |
| D5 | Reopen | **Re-openable.** The shape stores the un-cropped source, the crop rect and the erase ops. The kiosk opens again from the inspector or by double-clicking the image. |
| D5b | Bake crop | **Changed after testing:** Done bakes the crop. Only the cropped result is stored, never the full photo, so autosave holds just the result (about 300 KB per scan). Reopen still allows re-erasing, retuning and shrinking the crop, but not recovering cut-off parts of the photo. Capture is full native resolution. |
| D6 | Extras | **Live B&W viewfinder** and **Shadow flattening**, both shown as visible toggles in the kiosk **header** (moved there so the camera view fills the full width; the right panel only appears in the edit stage), **default ON**. ⚠️ The user will decide the final UX later — raise this with them. |
| D7 | Size | Fixed default of **3 in wide** (aspect kept). The student resizes on the canvas with the normal tools. |
| D8 | Toolkit | Crop/Pan, Eraser (with brush size), **Lasso erase**, **Kiosk undo/redo**, **Despeckle** slider. |
| D9 | Any image | The kiosk's edit stage also works on ordinary images: an **Upload photo** button in the kiosk (a fallback when there is no camera or permission is denied, and handy as dev fixtures) and **Edit scan** on any raster image. |
| D10 | Etch controls | The kiosk shows the **same controls as the Raster Etch panel**, for now. ⚠️ They may later shrink to a basic set plus an **Advanced** caret, so both UIs must render from one shared control list (see P0). |
| D11 | Keystone | **Deferred.** Documented below and not built. |
| D12 | Straighten | **None.** No rotate slider; a tilted shot gets retaken. Keystone covers this later. |
| D13 | Multiple drawings | Auto-crop wraps **all ink on the page** (everything not touching the border). |
| D14 | Despeckle | It is an etch param, so it shows in the **inspector's Raster Etch panel too**, for any etch image. |
| D15 | Capture mode | A dev toggle switches between **Hold still** (auto-capture once the paper is steady) and **Shoot** (click or Space only). It is visible in the kiosk and defaults to **Hold still**. Click or Space works in both modes as a manual override. ⚠️ The user will decide the final UX later, together with D6. |
| D16 | Inspector Auto | An **Auto** button in the canvas inspector's Raster Etch panel tunes the etch params for any etch image, using the same `autoParams()` as the kiosk's Auto-tune. It is one shared control, so both UIs get it from P0's schema. |
| D17 | Even light = etch param | **Changed during build.** Shadow flattening is the etch param `flatten` ("Even light" toggle), not a step baked into `href`. Testing showed that without it the inspector's Auto turned a shadowed photo half black. So Auto turns it on, and the kiosk's Shadow-flattening toggle just flips `etch.flatten`. `scan.flatten` is gone. |

## Architecture

Fits the existing raster-etch model. `attrs.href` holds the source pixels, `attrs.etch` holds the
params, and the existing watcher in `image-etch-panel.js` bakes `attrs.etchHref`. Done only has
to produce an `image` shape. Nothing new is needed on the canvas side.

### Shape data

```js
{ type: 'image', processType: 'etch',
  attrs: {
    x, y, w, h, naturalW, naturalH,
    href,            // cropped source, UN-erased (JPEG data URL); ops apply as an output mask
    etch: { ...DEFAULT_ETCH, flatten: true, threshold: true, level: <auto>, despeckle: <n> },
    scan: {          // present ⇒ re-openable; ignored by render + export
      v: 1,
      src,           // un-mirrored capture, longest side ≤ 1600 px, JPEG q≈0.85
      crop: { x, y, w, h },                       // src px
      ops:  [{ t: 'erase'|'lasso', pts: [[x,y]…], r }],  // src px; forced white in the etch OUTPUT
    },
  } }
```

- Erasing is an **output mask** (`scanEraser`): etch is computed from the un-erased pixels, then erased pixels are forced white, so erasures survive later slider tweaks. *(Changed after user testing: painting white into the source before etch made Even light turn the pixels beside the stroke black.)*
- Ops are vectors in source pixels: small, independent of resolution, and undo is `ops.pop()`.
- `scan` is **not exported**, because export writes only `etchHref`. Re-importing the SVG keeps the pixels but loses reopen. That is accepted.

### Pipeline

```
capture (un-mirrored) ─► src
src ─► crop ─► href                                                         (kiosk)
href ─► etch pipeline: [even light] → tones → threshold → erase mask → despeckle ─► etchHref
```

### Files

| File | Change |
|------|--------|
| `modules/scan-process.js` | **New.** ✅ Pure pixel functions: `flatten`, `otsu`, `components`, `despeckle`, `autoParams`, `detectLogo`, `frameDiff`, `iou`. (Crop/erase rendering needs canvas, so it lives in the kiosk.) They take and return plain typed arrays, so they can be tested without a DOM. |
| `modules/sketch-kiosk.js` | **New.** The modal: a state machine (`camera → countdown → edit`), the camera, the tools, kiosk history, and Done/replace. |
| `modules/etch-controls.js` | **New.** `ETCH_CONTROLS` schema plus `renderEtchControls(container, {onInput, onChange})`, shared by the inspector and the kiosk (D10). Each entry carries an `advanced` flag, so a later cut is a one-flag edit. |
| `modules/image-filters.js` | Add a `despeckle` param (0 = off) after the binarizer. |
| `modules/image-etch-panel.js` | Render from the shared schema. Add an **Edit scan** button that opens the kiosk for the selected image. |
| `modules/canvas-cache.js` | Show a one-time toast when autosave hits the quota. Today it fails silently (`:43`), and scans make that limit easier to hit. |
| `laser-maker.html` / `styles.css` | Topbar button, kiosk markup and kiosk styles. |

## Algorithms (`scan-process.js`)

**Shadow flattening.** `bg = boxBlur³(gray, r ≈ width/16)`, then `out = clamp(gray / bg × 255)`.
Three box-blur passes approximate a Gaussian in O(n). This removes head and hand shadows and
uneven lamp light, which global contrast and gamma cannot fix.

**Auto-detect (`detectLogo`).** Runs on a copy downscaled to about 400 px:
1. Flatten (if on), then pick the Otsu threshold and binarize.
2. Find connected components of dark pixels.
3. **Drop components that touch the image border.** In a held-up shot those are the room behind the paper, the paper edges and fingers.
4. The crop is the union bbox of all remaining components (D13) plus 6% padding. Before taking the union, drop components smaller than the despeckle size so dust cannot stretch the box.
5. Suggested params: `threshold: true`, `level = otsu%` (the Otsu cut is computed on the flattened gray the etch pipeline thresholds, so it carries over exactly), contrast and gamma neutral, and `despeckle` sized to the image (`autoDespeckle`, ~longest/250).
- `ponytail:` ceiling. If the logo touches the frame edge, step 3 drops it. The live viewfinder's detect box and a framing guide reduce this. Upgrade path: detect the paper region (largest bright quad) and drop only components outside it.

**Despeckle.** After binarizing, run a connected-components pass and flip dark islands smaller than N px² to white.

**`autoParams(gray)`** (shared by the kiosk's Auto-tune and the inspector's Auto, D16). It returns
`{ flatten: true, neutral tones, threshold: true, level: otsu% of flattened gray, despeckle }`; detection
step 5 is this function. In the inspector it reads `attrs.href` and commits the params as one
undo step labelled `'etch-auto'`. It only sets params (Even light on); source pixels never change (D17).
- `ponytail:` ceiling. Otsu assumes ink on paper (two tones). On a photo it gives a hard 1-bit cut. That is acceptable for an etch Auto, and the student can switch Threshold off afterwards.

**Steadiness (`isSteady`, Hold still mode, D15).** This runs inside the same ~320 px live loop as
the viewfinder, so it runs even when Live B&W is off.
- **Still:** the mean absolute difference between consecutive gray frames is under ~2% **and** the detect box is present with IoU > 0.9 against the previous one.
- **Trigger:** about 1 s of continuous stillness starts the 3-2-1 countdown. Motion during the countdown aborts it and returns to waiting. The UI shows a "Hold still…" ring that fills as stillness builds.
- **Re-arm:** after Retake, wait until there is motion or the detect box disappears before arming again. Otherwise a paper that is still being held still re-shoots instantly.
- Thresholds are named constants at the top of the module, as a calibration knob: webcam noise and auto-exposure drift vary by laptop.

## Kiosk UX

```
┌──────────────────────────── Sketch to Etch ───────────────────────── [✕] ┐
│ ┌──┐ ┌───────────────────────────────────────────┐ ┌──────────────────┐ │
│ │⬚ │ │                                           │ │ Auto-tune  ↻     │ │
│ │✎ │ │   camera: live view (B&W if on)           │ │ Despeckle  ──●── │ │
│ │◌ │ │   + dashed detect box                     │ │ Brightness ──●── │ │
│ │  │ │   + "Hold still…" ring (Hold still mode)  │ │ Contrast   ──●── │ │
│ │↶ │ │   edit:   photo + crop box, dimmed outside│ │ … (shared etch   │ │
│ │↷ │ │                                           │ │    controls)     │ │
│ └──┘ └───────────────────────────────────────────┘ │ ☑ Live B&W view  │ │
│        [Upload photo]   ( ◉ Snap / Space )         │ ☑ Shadow flatten │ │
│                                                    │ [Hold still|Shoot]│ │
│        [Retake]                       [Cancel] [Done] └──────────────────┘ │
└──────────────────────────────────────────────────────────────────────────┘
```

- **Camera stage.** `getUserMedia({video:{width:{ideal:1920}}})`. The video is **not mirrored** (D1). Live B&W (when on) draws the video at about 320 px each `requestAnimationFrame`, applies flatten and Otsu, and shows the detect box at about 5 fps. Clear messages for permission denied or no camera, each pointing to Upload photo.
- **Countdown.** Big numerals. WebAudio plays a beep on 3, 2 and 1 and a noise-burst shutter, so there are no audio assets. Then a white flash. Space during the countdown cancels it.
- **Edit stage.** Live etch preview at low resolution while dragging and full resolution on release (the same pattern as `image-etch-panel.js`). Tools use Illustrator keys where one exists: **V** crop/pan, **⇧E** eraser, **Q** lasso, **[ ]** brush size, **⌘Z / ⇧⌘Z** kiosk history. Kiosk history is separate from canvas undo, and the kiosk swallows keys so they do not reach the canvas tools.
- **Done.**
  - **New scan:** commit an `image` shape centered in the visible artboard area, 3 in wide (D7), process `etch`, then select it. Label: `'sketch-to-etch'`.
  - **Reopened scan:** replace `href`, `etch`, `scan` and `naturalW/H` in place. Keep the center and width; height follows the new aspect.
- Close the camera tracks whenever the kiosk closes.

## Phases

Each phase is shippable on its own and gets one commit.

- **P0 — Shared etch controls.** Add `etch-controls.js` and move the inspector onto it (no visual change). Add the `despeckle` param and slider. Verify that inspector behavior is unchanged.
- **P1 — `scan-process.js`** plus a runnable self-check (`node laser-maker/tools/scan-check.mjs`). The check uses a synthetic image (an ink square on a gradient with a dark border band) and asserts the bbox, that flatten evens out the gradient, that despeckle removes a 2 px dot, that `autoParams` lands its level between the ink and paper tones, and that `isSteady` returns false on a shifted frame.
- **P1b — Inspector Auto button (D16).** Wire `autoParams` into the Raster Etch panel. It is shippable before the kiosk exists and gives early value to every etch image.
- **P2 — Kiosk shell.** Topbar button, modal, camera, un-mirrored preview, countdown with sound and flash, capture, Upload photo, error states, the Live B&W toggle, and the Hold still / Shoot toggle with steadiness auto-capture.
- **P3 — Edit stage.** Crop box and pan/zoom, eraser, lasso, kiosk undo/redo, shared etch controls, Auto-tune, the flatten toggle.
- **P4 — Done and reopen.** Place or replace the shape, **Edit scan** button, double-click on an image, the autosave-quota toast.
- **P5 — Docs and test.** Update `CLAUDE.md` and `docs/raster-image.md`. Run an end-to-end Playwright pass with Chromium `--use-fake-device-for-media-stream --use-file-for-fake-video-capture=<sketch>.y4m` to drive a real capture.

## Testing

- Pure pixel logic: `node --no-warnings laser-maker/tools/scan-check.mjs`.
- **Fake webcam in Chrome.** Generate a Y4M clip (grayscale, 4:2:0 with U and V set to 128) and launch with `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream --use-file-for-fake-video-capture=<clip>.y4m`. With playwright-cli this goes through a config file (`launchOptions.channel: "chrome"`, plus those `args`). A clip of identical frames exercises Hold still. Verified this way: auto-capture, Space, the countdown, erase, lasso, undo/redo, crop and pan, Done, reopen by double-click, replace in place, canvas undo, Backspace isolation, Esc stopping the camera, Upload photo, and Retake not re-firing.
- **Built during testing:** detection also drops pieces under 2% of the biggest ink piece. Without it, the camera noise in a flattened dark room grew the box to the whole frame.

## Deferred / ideas backlog

- **Keystone fix (D11).** Detect the four paper corners (or let the student drag them) and unwarp with a 3×3 homography and inverse-mapped bilinear sampling, done in `scan-process.js` before crop. It would be stored as `scan.quad` and needs no library. Worth building if hand-held shots come out visibly tilted.
- **Auto cut outline.** On Done, optionally add a blue Main Cut outline offset around the logo (trace, then the existing Offset Path) to get an instant keychain, sticker or coaster. Not chosen for v1.
- **Etch controls cut** to a basic set plus an Advanced caret (D10). The P0 schema makes this a one-flag change.
- **Paper-region detection** to replace the "drop border-touching components" heuristic.

## Open questions (next interview round)

Round 3 answered: D1 (no mirror), D12 (no straighten), D13 (all ink), D14 (despeckle in inspector).

1. **Countdown.** Defaulting to 3 s, WebAudio beeps on 3-2-1, a noise-burst shutter and a white flash. Change only if the user wants something more playful.
2. ⚠️ **Dev toggles (D6, D15).** Live B&W, Shadow flattening, and Hold still vs. Shoot are all pending the user's decision on the final UX.
4. **Hold still + countdown.** Is a 3-2-1 countdown still wanted after the stillness trigger (about 4 s total)? Or should the filling ring be the countdown and snap when full? Default: keep the countdown. Revisit after testing.
3. ⚠️ **Etch controls cut (D10).** Pending the user's decision on the basic set vs. the Advanced caret.
