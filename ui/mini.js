// Mini player: shows what's playing in another tab, with simple controls.
// Drag it anywhere; "–" shrinks it to a bubble, click the bubble to expand.
const A = window.argon
const $ = (id) => document.getElementById(id)
const setTheme = (t) => { $('theme').href = `../themes/${t}.css` }
setTheme(new URLSearchParams(location.search).get('theme') || 'brutal')
A.on('theme', setTheme)
const ICON = {
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6.5" y="5.5" width="4" height="13" rx=".6"/><rect x="13.5" y="5.5" width="4" height="13" rx=".6"/></svg>',
  next: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M5.5 6v12l8.5-6zM15.5 6h3v12h-3z"/></svg>',
  prev: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M18.5 6v12L10 12zM5.5 6h3v12h-3z"/></svg>',
}
$('prev').innerHTML = ICON.prev
$('next').innerHTML = ICON.next
const VOL_ICON = (v) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor" stroke="none"/>${v <= 0 ? '<path d="M16 9.5l5 5M21 9.5l-5 5"/>' : (v < 0.5 ? '<path d="M15.5 9.5a3.5 3.5 0 0 1 0 5"/>' : '<path d="M15.5 9.5a3.5 3.5 0 0 1 0 5M18 7a7 7 0 0 1 0 10"/>')}</svg>`
let vol = 1, lastVol = 1, volBusy = false, scrubbing = false
let cur = null, base = 0, baseAt = 0, shownArt = null
const fmt = (s) => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0') }
const send = (action, arg) => A.send('mini', action, cur ? cur.tab : 0, arg)

A.on('mini', (d) => {
  if (!d) { $('card').classList.remove('in'); $('bubble').classList.remove('in'); cur = null; mode = null; return }
  const fresh = !cur || cur.title !== d.title
  cur = d; base = d.t; baseAt = performance.now()
  $('title').textContent = d.title
  $('artist').textContent = d.artist === d.site ? d.site : `${d.artist} · ${d.site}`
  $('play').innerHTML = d.playing ? ICON.pause : ICON.play
  if (fresh || d.art !== shownArt) { // covers often arrive a moment after the title
    shownArt = d.art
    for (const el of [$('art'), $('bubble')]) el.style.backgroundImage = d.art ? `url("${d.art}")` : ''
    $('art').textContent = d.art ? '' : '♪'
    $('bubble').querySelector('.note').hidden = !!d.art
  }
  $('bar').style.visibility = d.d ? 'visible' : 'hidden'
  $('vol').hidden = !d.canVol
  if (!volBusy && typeof d.vol === 'number') setVolUI(d.vol)
  $('bubble').classList.toggle('playing', d.playing)
  $('bubble').title = `${d.title} – click to expand, drag to move`
  document.documentElement.style.setProperty('--fx', d.fx ?? 0)
  document.documentElement.style.setProperty('--fy', d.fy ?? 1)
  if (morphing) return // an animation is running; it decides what's shown
  const want = d.collapsed ? 'bubble' : 'card'
  if (mode === 'bubble' && want === 'card' && !calm()) return morphToCard() // just expanded
  if (mode !== want) {
    $('card').hidden = want !== 'card'
    $('bubble').hidden = want !== 'bubble'
    mode = want
  }
  requestAnimationFrame(() => { $('card').classList.toggle('in', want === 'card'); $('bubble').classList.toggle('in', want === 'bubble') })
})

// ── the minimise / expand morph ───────────────────────────────
let mode = null, morphing = false
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height } }
const px = (b) => ({ left: b.left + 'px', top: b.top + 'px', width: b.width + 'px', height: b.height + 'px' })
const noTransition = (el, fn) => { el.style.transition = 'none'; fn(); void el.offsetWidth; el.style.transition = '' }
const EASE = 'cubic-bezier(.65, 0, .35, 1)', DUR = 480
function buildMorph(at) {
  const m = document.createElement('div'); m.id = 'morph'
  Object.assign(m.style, px(at))
  const art = document.createElement('div'); art.className = 'm-art'
  art.style.backgroundImage = shownArt ? `url("${shownArt}")` : ''
  art.textContent = shownArt ? '' : '♪'
  const ghost = document.createElement('div'); ghost.className = 'm-ghost'
  ghost.append(Object.assign(document.createElement('b'), { textContent: $('title').textContent }), Object.assign(document.createElement('span'), { textContent: $('artist').textContent }))
  m.append(ghost, art)
  document.body.append(m)
  return { m, art, ghost, border: parseFloat(getComputedStyle(m).borderLeftWidth) || 0 }
}
async function morphToBubble() {
  morphing = true
  const card = $('card'), bub = $('bubble')
  const from = box(card), artFrom = box($('art'))
  bub.hidden = false; bub.style.visibility = 'hidden'; bub.classList.remove('in')
  noTransition(bub, () => bub.classList.add('in'))
  const to = box(bub)
  const { m, art, ghost, border } = buildMorph(from)
  const inner = (b) => ({ left: b.left - from.left - border, top: b.top - from.top - border, width: b.width, height: b.height })
  card.hidden = true; card.classList.remove('in')
  const full = to.width - border * 2
  const anims = [
    m.animate([px(from), { ...px(to), transform: 'rotate(-2deg)', offset: 0.7 }, { ...px(to), transform: 'none' }], { duration: DUR, easing: EASE, fill: 'forwards' }),
    art.animate([px(inner(artFrom)), px({ left: 0, top: 0, width: full, height: full })], { duration: DUR, easing: EASE, fill: 'forwards' }),
    ghost.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(-28px) scale(.8)' }], { duration: DUR * 0.45, easing: 'ease-in', fill: 'forwards' }),
  ]
  await Promise.all(anims.map((a) => a.finished)).catch(() => {})
  bub.style.visibility = ''
  bub.classList.add('pop')
  m.remove()
  setTimeout(() => bub.classList.remove('pop'), 520)
  mode = 'bubble'; morphing = false
  send('collapse') // only now does Argon shrink the player window – the bubble stays on the same pixel
}
async function morphToCard() {
  morphing = true
  const card = $('card'), bub = $('bubble')
  const from = box(bub)
  card.hidden = false; card.style.opacity = '0'
  noTransition(card, () => card.classList.add('in'))
  const to = box(card), artTo = box($('art'))
  const { m, art, ghost, border } = buildMorph(from)
  const full = from.width - border * 2
  Object.assign(art.style, px({ left: 0, top: 0, width: full, height: full }))
  ghost.style.opacity = '0'
  bub.hidden = true; bub.classList.remove('in')
  const inner = { left: artTo.left - to.left - border, top: artTo.top - to.top - border, width: artTo.width, height: artTo.height }
  const anims = [
    m.animate([px(from), { ...px(to), transform: 'rotate(1deg)', offset: 0.7 }, { ...px(to), transform: 'none' }], { duration: DUR, easing: EASE, fill: 'forwards' }),
    art.animate([px({ left: 0, top: 0, width: full, height: full }), px(inner)], { duration: DUR, easing: EASE, fill: 'forwards' }),
    ghost.animate([{ opacity: 0, transform: 'translateX(-20px)' }, { opacity: 1, transform: 'none' }], { duration: DUR * 0.5, delay: DUR * 0.5, easing: 'ease-out', fill: 'forwards' }),
  ]
  await Promise.all(anims.map((a) => a.finished)).catch(() => {})
  noTransition(card, () => { card.style.opacity = '' }) // hand over from the morph without a fade
  card.classList.add('reveal')
  m.remove()
  setTimeout(() => card.classList.remove('reveal'), 420)
  mode = 'card'; morphing = false
}

// smooth progress between the once-a-second updates
const frame = () => {
  if (scrubbing) return requestAnimationFrame(frame)
  if (cur && cur.d) {
    const now = Math.min(cur.d, base + (cur.playing ? (performance.now() - baseAt) / 1000 : 0))
    $('fill').style.width = $('knob').style.left = (now / cur.d * 100) + '%'
    $('time').textContent = fmt(now)
  } else $('time').textContent = ''
  requestAnimationFrame(frame)
}
frame()

$('play').onclick = () => { if (cur) { base = base + (cur.playing ? (performance.now() - baseAt) / 1000 : 0); baseAt = performance.now(); cur.playing = !cur.playing; $('play').innerHTML = cur.playing ? ICON.pause : ICON.play } send('toggle') }
$('next').onclick = () => send('next')
$('prev').onclick = () => send('prev')
$('title').onclick = $('art').onclick = () => send('show')
$('close').onclick = () => send('close')
$('min').onclick = () => { if (morphing) return; if (calm()) send('collapse'); else morphToBubble() }
// a slider you can click or drag; onMove gets 0..1 while dragging, onDone at the end
function slider(el, onMove, onDone) {
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    e.stopPropagation()
    el.setPointerCapture(e.pointerId); el.classList.add('drag')
    const at = (ev) => { const r = el.getBoundingClientRect(); return Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) }
    onMove(at(e))
    const move = (ev) => onMove(at(ev))
    const up = (ev) => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.classList.remove('drag'); onDone(at(ev)) }
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up)
  })
}
// progress: the time follows your finger, the song jumps when you let go
slider($('bar'), (f) => {
  if (!cur || !cur.d) return
  scrubbing = true
  $('fill').style.width = $('knob').style.left = (f * 100) + '%'
  $('time').textContent = fmt(f * cur.d)
}, (f) => {
  if (cur && cur.d) { base = f * cur.d; baseAt = performance.now() }
  scrubbing = false
  send('seek', f)
})
// volume: hover the speaker to show the slider, click it to mute / unmute
function setVolUI(v) {
  vol = v; if (v > 0) lastVol = v
  $('vfill').style.width = $('vknob').style.left = (v * 100) + '%'
  $('vpct').textContent = Math.round(v * 100) + '%'
  $('vol').innerHTML = VOL_ICON(v)
}
let volQueued = null
const sendVol = (v) => { const first = volQueued === null; volQueued = v; if (first) requestAnimationFrame(() => { send('volume', volQueued); volQueued = null }) }
slider($('vbar'), (v) => { volBusy = true; setVolUI(v); sendVol(v) }, (v) => { setVolUI(v); send('volume', v); setTimeout(() => { volBusy = false }, 900) })
let volClose = null
$('vol').onmouseenter = () => { clearTimeout(volClose); $('row').classList.add('vol-open') }
$('row').onmouseleave = () => { volClose = setTimeout(() => { if (!$('vbar').classList.contains('drag')) $('row').classList.remove('vol-open') }, 700) }
$('row').onmouseenter = () => clearTimeout(volClose)
$('vol').onclick = () => { const v = vol > 0 ? 0 : (lastVol || 1); volBusy = true; setVolUI(v); send('volume', v); setTimeout(() => { volBusy = false }, 900) }
setVolUI(1)

// dragging: the whole player window moves with the pointer (screen coordinates, so the
// moving window doesn't throw the maths off); a click without movement on the bubble expands it
for (const el of [$('card'), $('bubble')]) {
  let drag = null
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button, #bar, #vbar, #title, #art')) return
    drag = { x: e.screenX, y: e.screenY, moved: false }
    el.setPointerCapture(e.pointerId)
  })
  el.addEventListener('pointermove', (e) => {
    if (!drag) return
    const dx = e.screenX - drag.x, dy = e.screenY - drag.y
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return
    if (!drag.moved) { drag.moved = true; document.body.classList.add('dragging') }
    drag.x = e.screenX; drag.y = e.screenY
    drag.dx = (drag.dx || 0) + dx; drag.dy = (drag.dy || 0) + dy
    if (!drag.queued) {
      drag.queued = true
      requestAnimationFrame(() => { if (!drag) return; drag.queued = false; send('move', [drag.dx, drag.dy]); drag.dx = drag.dy = 0 })
    }
  })
  el.addEventListener('pointerup', () => {
    if (!drag) return
    const moved = drag.moved
    if (drag.dx || drag.dy) send('move', [drag.dx, drag.dy])
    drag = null
    document.body.classList.remove('dragging')
    if (moved) send('drop')
    else if (el.id === 'bubble') send('expand')
  })
}
