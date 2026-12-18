# arcade/CLAUDE.md

NYC FIRST District 13 arcade — 8-bit virtual arcade for student MakeCode Arcade games.

**Design spec:** `../docs/superpowers/specs/2026-06-24-game-gallery-design.md` (reference only; the Next.js stack it describes was replaced — see below).

## Stack

Plain static HTML/CSS/JS. **No build step, no framework, no node_modules.** Files are served as-is by Webflow Cloud at `/d13-app/arcade`. Edit and commit directly.

The grid page is `arcade.html`, here in this directory alongside its assets. It serves at the short URL `/d13-app/arcade` (a `_redirects` 200 proxy, no redirect) and also at `/d13-app/arcade/arcade`. See the root `CLAUDE.md` for why it is not named `index.html`.

| File | Role |
|------|------|
| `arcade.html` | Grid page — fetches CSV, renders cards, loading/error/empty states, XP footer |
| `games.html` | Detail page — reads `?id=`, iframes the game, shows provenance |
| `app.js` | Shared data layer — CSV fetch/parse, sort-newest, `findGame`, thumbnail URLs |
| `style.css` | 8-bit arcade theme, minimal black & white (Press Start 2P + VT323, Google Fonts) |
| `kiosk.js` | Always-on arcade navigation + full-screen play (mouse/keyboard/Makey Makey/gamepad). See `KIOSK.md` |
| `help.js` | Help button + popover (controls, navigation, view-code, learn), injected into the header on both pages |
| `dev-games.csv` | Committed fixture of real public MakeCode games (made-up student names) |
| `cabinet.html`, `cabinet-paper.html` | Cabinet page (`/d13-app/arcade/cabinet`, `/cabinet-paper`) — exploded isometric drawing of the real laser-cut cabinet, with the live arcade playing on its laptop screen. Two looks of one page while undecided: arcade (black) and paper. **Generated** — don't edit; see below |
| `cabinet-src/` | Cabinet generator: `build.mjs` (geometry), `live.js` (explode/assemble, joystick), `cabinet.css`, `kit/` (MIT drawing kit), `cuts/` (the final laser-cut SVGs it reads), `nycfirst-logo.svg` (vector paths from the brand `.ai`, for the die-cut sticker on the right panel) |

## Cabinet page

`cabinet.html` / `cabinet-paper.html` are one page in two looks (`data-look="arcade|paper"` on `<body>`, styled in `cabinet.css`). The cabinet as big as the window allows on the left; on the right an outlined info box whose top and bottom line up with the cabinet's right edge (`live.js` `align()` sets `--box-top`/`--box-bottom` from `D.edge`), buttons above it (eye = zoom, Explode, Info, Play Arcade; Info swaps the box to "how it's built", typed out terminal-style by `live.js` `typeOut()`), key hint below. It opens in pieces, assembles, and puts the arcade (`arcade?cabinet`) on the laptop's lid as an SVG `foreignObject`. The view is a parallel projection, so the screen is an exact affine `matrix()` — no perspective. **Explode / Assemble** toggles it; the game keeps playing throughout.

- **Keys move the drawn joystick and buttons even mid-game.** A MakeCode game is cross-origin and hides its key events, but MakeCode's bare `---run` player posts every key to its parent as `{type: "messagepacket", channel: "keydown-ArrowLeft"}`. So `?cabinet` makes `kiosk.js` open games in `---run` (the share page doesn't relay), and `live.js` listens on the arcade frame's window. Esc arrives the same way and closes the game, since a drawn screen can't go fullscreen. `&hideSimButtons=1` puts the player in MakeCode's just-screen mode (no teal console frame), and `style.css` frames it at exactly 4:3 on black (`.cabinet .kiosk-stage`), so nothing is cropped.
- **As built:** the back is the lower half only (the upper half was never fitted); the laptop slides in from behind, down the 45° shelf. In the animation it leaves first and goes in last, held back by `late` in `build.mjs` so the slide reads on its own.
- **WebKit (Safari, every iOS browser) floats the screen.** It paints `foreignObject` HTML ignoring SVG transforms, so the iframe came out full size over the drawing. There `live.js` moves the iframe into an HTML layer over the svg and sets its CSS `matrix()` from the foreignObject's `getScreenCTM()` every frame (`floatScreen`). Floated, no part can cover it: at rest `maskScreen` masks it with a cut-out of every part drawn after the laptop (in the screen's own units, so zoom keeps it valid), and while parts move it hides (`.hold`) so the drawn LCD under it shows.
- **Parts are re-sorted with `moveBefore`** (Chrome 133+). `appendChild` would detach the screen's iframe and reload it, killing the game.
- Clicks on the page hand focus back to the screen, and the page's buttons never take it.
- **Zoom:** click the eye or the cabinet and the figure goes full-window (`.zoomed`); the view box flies from "where the page had it" to 3× in, log-scaled so it eases like a trackpad pinch, and then trails the mouse to look around. The ← corner button, or a click off the cabinet, flies out and assembles. While zoomed the screen ignores the mouse (keys still play).
- **Arrival:** the info box frame is an SVG `rect` that draws itself (`pathLength="1"` + dashoffset), buttons blink twice on, headings type, rows rise in (`sibling-index()` stagger). All in `cabinet.css`, off under reduced motion.
- **Mouse controls:** drag the drawn joystick (screen directions, 8-way) and click the drawn buttons. On the grid they send key events to the arcade page; in a game they post MakeCode's `{button, pressed}` message to its simulator (`0` A … `6` menu); Exit posts the same `keydown-Escape` message kiosk.js closes on.

Rebuild after changing anything in `cabinet-src/`:

```bash
node arcade/cabinet-src/build.mjs     # writes arcade/cabinet.html + cabinet-paper.html (~1 s; --audit checks the drawing)
tools/set-base.sh /d13-app            # re-stamps its <base>; only stamps files git tracks
```

> History: previously a Next.js static-export app in `game-gallery-src/`. Dropped — a static CSV-driven gallery didn't need React or a build pipeline. Source is still in git history (commit `12e9ea8`) if ever needed.

## Styling

**Prioritize high visual clarity for children (elementary–middle school).** This
is an arcade used by kids, often from a distance at a shared station. When adding
or changing UI:

- **Big, legible text and icons.** Bump size before adding cleverness. Interactive
  glyphs (arrows, ↗, ⛶) use `.ico` so they render oversized next to their label.
- **Icon + label centered on one line** (`display: inline-flex; align-items:
  center; gap`) — never a tiny icon crammed against text.
- **Generous tap targets** — buttons/chips are `min-height: 44px+` with roomy
  padding.
- **High contrast, minimal clutter** — the black & white arcade theme; red
  (`--accent`) only for emphasis. Few words, plain language.
- Shared button styles: `.btn` (bordered, on the game page) and `.chip` (solid,
  in headers/overlays). Reuse them instead of one-off styles.

## Data Source

`CSV_URL` at the top of `app.js` picks the data source. Defaults to the local `dev-games.csv` fixture. To go live, set it to the published "Approved" Google Sheet CSV:

```
https://docs.google.com/spreadsheets/d/<id>/pub?gid=<n>&single=true&output=csv
```

Sheet columns (Approved tab): `id`, `game_title`, `student_name`, `grade`, `student_url`, `d13_url`, `submitted_at`, `session`

- `d13_url` — D13 Cloud MakeCode share URL, used for the iframe
- `student_url` — original student submission URL, shown on the game page as provenance

New approved rows go live on refresh — no rebuild, no redeploy.

## Routes

- `/d13-app/arcade` → `arcade.html` — game grid
- `/d13-app/arcade/cabinet` → `cabinet.html` — the cabinet drawing, arcade on its screen (`/cabinet-paper`: same page, paper look)
- `/d13-app/arcade/games?id=<slug>` → `games.html` — single game; reads `?id=`, iframes `d13_url`. A link written as `games.html?id=…` works but eats a 307 that strips the `.html`.

## Testing

`app.js` has a built-in parser self-check (quoted-comma fields, newest-first sort, case-insensitive lookup). Run it by loading any page with `?selftest=1` and watching the console, or in node.

## Git & Commits

Repo root is the parent directory — `arcade/` is a plain subdir, not a separate repo. Always commit from the parent. Scope each commit to one app + one logical change; stage `arcade/` paths only, never bare `git add .`:

```bash
git -C /Users/avigoldman/dev/d13 add arcade/<path>
git -C /Users/avigoldman/dev/d13 commit -m "feat(arcade): ..."
```

Conventional prefix scoped to the area. Run `git status` to verify staging before committing. Don't ask permission to commit from the parent.
