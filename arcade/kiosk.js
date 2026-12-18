// Gallery navigation + play. Always on: browse and play with a mouse, a
// keyboard, a Makey Makey wired as arcade controls, or a USB/BT gamepad. A
// selected game opens as a full-screen overlay (site header on top, game
// below). Full controls docs: KIOSK.md.
//
// How input reaches us:
//   - Keyboard events only arrive while THIS page has focus. Once a game
//     iframe grabs focus (to play), the parent stops seeing keys — the one
//     exception is Esc, which the browser handles at the document level.
//   - The Gamepad API is *polled*, so it works even while the game has focus.
//     That's why a gamepad can always exit a game; a keyboard-only setup exits
//     via Esc (map one Makey Makey input to Esc). See KIOSK.md.

// Return to gallery after this many ms with no controller activity (safety net
// for abandoned sessions). 0 disables it. Keyboard-only play can't be detected
// mid-game, so keep this generous or off.
const KIOSK_IDLE_MS = 0

// On the cabinet drawing's screen (cabinet.html embeds arcade?cabinet), games
// play in MakeCode's bare `---run` player instead of the share page: that
// player posts every key up to us as a messagepacket ("keydown-ArrowLeft"), so
// the drawing can move its joystick, and Esc can still leave a game without
// fullscreen (which a drawn screen can't have). The normal arcade is unchanged.
const CABINET = new URLSearchParams(location.search).has('cabinet')
document.documentElement.classList.toggle('cabinet', CABINET)

// Unified semantic input: up / down / left / right / select / back.
function kioskInput(handle) {
  const KEY = {
    ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
    ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
    Space: 'select', Enter: 'select',
    Escape: 'back', Backspace: 'back',
  }
  addEventListener('keydown', e => {
    const a = KEY[e.code]
    if (!a) return
    if (a !== 'back') e.preventDefault() // let Esc do its native fullscreen-exit
    handle(a)
  })

  // Gamepad: edge-detect buttons, auto-repeat held directions.
  const down = {}
  const lastRepeat = {}
  const REPEAT_MS = 180
  function poll(t) {
    const gp = (navigator.getGamepads?.() || [])[0]
    if (gp) {
      const dir = {
        up: gp.buttons[12]?.pressed || gp.axes[1] < -0.5,
        down: gp.buttons[13]?.pressed || gp.axes[1] > 0.5,
        left: gp.buttons[14]?.pressed || gp.axes[0] < -0.5,
        right: gp.buttons[15]?.pressed || gp.axes[0] > 0.5,
      }
      for (const [d, on] of Object.entries(dir)) {
        if (on && (!down[d] || t - lastRepeat[d] > REPEAT_MS)) { handle(d); lastRepeat[d] = t }
        down[d] = on
      }
      const edge = (i, a) => {
        const p = !!gp.buttons[i]?.pressed
        if (p && !down['b' + i]) handle(a)
        down['b' + i] = p
      }
      edge(0, 'select')            // A / bottom face button
      // NOT B (button 1) — that's a live in-game arcade button. MakeCode's own
      // kiosk exits via Reset, never B. We mirror that: Start/Select = back.
      edge(8, 'back')              // Select
      edge(9, 'back')              // Start
    }
    requestAnimationFrame(poll)
  }
  requestAnimationFrame(poll)
}

// Grid columns = how many cards share the top row's offsetTop.
function gridColumns(cards) {
  if (!cards.length) return 1
  const top = cards[0].offsetTop
  let n = 0
  for (const c of cards) { if (c.offsetTop !== top) break; n++ }
  return n || 1
}

// games[] is aligned with the rendered cards (same order).
function startKiosk(games) {
  const cards = [...document.querySelectorAll('.card')]
  if (!cards.length) return

  const grid = cards[0].closest('.grid')
  let sel = 0
  const highlight = () => {
    cards.forEach((c, i) => c.classList.toggle('sel', i === sel))
    // Scroll the grid so the selected card is FULLY visible (block:'nearest'
    // leaves a partly-clipped card clipped). Nudge just past whichever edge it
    // overhangs, plus a little padding.
    const pad = 14
    const g = grid.getBoundingClientRect(), e = cards[sel].getBoundingClientRect()
    if (e.top < g.top + pad) grid.scrollTop -= g.top + pad - e.top
    else if (e.bottom > g.bottom - pad) grid.scrollTop += e.bottom - (g.bottom - pad)
  }
  highlight()

  cards.forEach((card, i) => {
    // Clicking plays the game in the overlay instead of navigating away. Hover
    // intentionally does NOT move the selection — the yellow cursor is for
    // arrow-key/controller nav only; the mouse shows no highlight.
    card.addEventListener('click', e => { e.preventDefault(); sel = i; highlight(); open(games[i]) })
  })

  let overlay = null
  let idleTimer = null
  let stopFocus = null
  const resetIdle = () => {
    if (!KIOSK_IDLE_MS) return
    clearTimeout(idleTimer)
    idleTimer = setTimeout(close, KIOSK_IDLE_MS)
  }

  function open(game) {
    if (overlay) return
    const url = CABINET
      ? new URL(`https://arcade.makecode.com/---run?id=${extractShareId(game.d13_url)}&hideSimButtons=1`) // just the game: no console frame
      : new URL(game.d13_url)
    if (!CABINET) url.searchParams.set('nofooter', '1') // hide MakeCode footer chrome
    overlay = document.createElement('div')
    overlay.className = 'kiosk-overlay'
    // Header + game in one container, then fullscreen the container — keeps the
    // site header on top while the game fills the rest, and Esc still fires
    // fullscreenchange on the container to exit.
    const codeUrl = game.student_url || game.d13_url
    // Help panel lives INSIDE the overlay: in fullscreen only the fullscreened
    // element's subtree renders, so a body-level popover wouldn't show.
    overlay.innerHTML = `
      <header class="top">
        <button class="chip" data-back><span class="ico">←</span> <span class="lbl">Gallery</span></button>
        <div class="play-meta">
          <span class="g-title">${game.game_title}</span>
          <span class="g-by">${game.student_name} · ${gradeLabel(game.grade)}</span>
        </div>
        <span class="sound-hint"><span class="ico">🔇</span> Press <b>A</b> to turn on sound</span>
        <button class="chip" data-help>Help</button>
      </header>
      <div class="kiosk-stage">
        <iframe src="${url}" title="${game.game_title}" allow="autoplay; fullscreen" allowfullscreen></iframe>
      </div>
      <div class="popover game-help" hidden>
        <button class="pop-close" aria-label="Close">✕</button>
        <div class="pop-inner">
          <h1 class="pop-title">Playing ${game.game_title}</h1>
          <h2 class="pop-h">Controls</h2>
          ${controlsVis()}
          <ul>
            <li>The game also shows its controls on screen.</li>
          </ul>
          <h2 class="pop-h">See &amp; learn from the code</h2>
          <ul>
            <li>Open this game in MakeCode to view and remix it:</li>
            <li><a class="chip" href="${codeUrl}" target="_blank" rel="noreferrer">Open in MakeCode <span class="ico">↗</span></a></li>
            <li>Switch <b>Blocks</b> / <b>JavaScript</b> / <b>Python</b> to see how it works, then <b>Edit</b> to make your own copy.</li>
          </ul>
        </div>
      </div>`
    document.body.appendChild(overlay)
    overlay.querySelector('[data-back]').addEventListener('click', close)
    const help = overlay.querySelector('.game-help')
    overlay.querySelector('[data-help]').addEventListener('click', () => { help.hidden = false })
    help.querySelector('.pop-close').addEventListener('click', () => { help.hidden = true })
    help.addEventListener('click', e => { if (e.target === help) help.hidden = true })
    // Real fullscreen (works when launched by a keyboard/mouse gesture; a
    // gamepad press isn't a user gesture, so this may no-op — the overlay covers
    // the screen either way). It matters beyond looks: the Esc exit works by
    // *leaving* fullscreen, so with no fullscreen there is no Esc exit. Say so
    // loudly rather than silently losing the only keyboard way out.
    if (!CABINET) overlay.requestFullscreen?.().catch(() => {})
    if (!CABINET) setTimeout(() => {
      if (overlay && !document.fullscreenElement)
        console.warn('kiosk: fullscreen refused — Esc/chord exit will not work; exit via gamepad Start/Select or the Gallery button')
    }, 500)
    // Route play input to the game — no click needed. Paused while our own help
    // panel is open so it isn't fighting the player for focus.
    stopFocus = keepSimFocused(overlay.querySelector('iframe'), () => !help.hidden)

    // Games start silent. A browser only lets a frame make noise once that frame
    // has had a real key or click of its own, and we cannot hand it one: a
    // scripted event is untrusted, and a cross-origin frame is unreachable
    // anyway. So the player has to press something — say which button, once.
    //
    // ponytail: dismiss on a timer. We never see the keypress that actually
    // unmutes it (keys go straight to the focused game frame, and the sim gives
    // us no "audio resumed" signal), so a timer is the only honest cue. Ceiling:
    // the hint can linger a few seconds past the first sound, or vanish before a
    // dawdling player presses anything. Gone for good once dropped — a second
    // gesture changes nothing, so re-showing it would only nag.
    const hint = overlay.querySelector('.sound-hint')
    const dropHint = () => hint.remove()
    setTimeout(() => { if (overlay?.contains(hint)) dropHint() }, 8000)
    // A click we can see means they're already pressing things — drop it early.
    // (Keys can't help here: once the game has focus they never reach us.)
    overlay.addEventListener('click', dropHint, { once: true })

    resetIdle()
  }

  function close() {
    if (!overlay) return
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {})
    stopFocus?.()   // stop clawing focus back once the game is gone
    stopFocus = null
    overlay.remove()
    overlay = null
    clearTimeout(idleTimer)
    document.body.focus()
    highlight()
  }

  // Esc exits fullscreen even while the game iframe is focused — treat that as "back".
  addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) close() })
  if (CABINET) addEventListener('message', e => {
    if (e.data?.type === 'messagepacket' && e.data.channel === 'keydown-Escape') close()
  })

  kioskInput(action => {
    resetIdle()
    if (overlay) {
      // Gamepad presses are polled, so they reach us even mid-game — proof the
      // player is pressing buttons, which is all the sound hint was waiting for.
      overlay.querySelector('.sound-hint')?.remove()
      if (action === 'back') close()
      return
    }
    if (action === 'back') return
    if (action === 'select') { open(games[sel]); return }
    const cols = gridColumns(cards)
    const delta = { left: -1, right: 1, up: -cols, down: cols }[action]
    sel = Math.max(0, Math.min(cards.length - 1, sel + delta))
    highlight()
  })
}
