// Browser chrome logic. Talks to the main process only via window.argon.
const $ = (id) => document.getElementById(id)
const I = window.ICONS
const A = window.argon
const params = new URLSearchParams(location.search)
const isPrivate = params.get('private') === '1'

document.body.classList.toggle('mac', A.platform === 'darwin')
document.body.classList.toggle('private', isPrivate)
const setTheme = (t) => { $('theme').href = `../themes/${t}.css` }
// tell the browser what the current theme looks like (used by e.g. the swipe arrows in pages)
function sendThemeTokens() {
  const cs = getComputedStyle(document.body)
  const v = (k) => cs.getPropertyValue(k).trim()
  A.send('theme-tokens', {
    bg: v('--toolbar-bg') || v('--bg'), fg: v('--fg'), accent: v('--accent'), accentFg: v('--accent-fg'),
    radius: v('--radius') || '0px', border: v('--border') || '2px',
    font: (v('--font-mono') || v('--font')), shadow: resolvedShadow(),
  })
}
// the theme's shadow uses var(...) references – resolve them to real colours first
function resolvedShadow() {
  const probe = document.createElement('div')
  probe.style.cssText = 'position:absolute;visibility:hidden;box-shadow:var(--hover-shadow)'
  document.body.appendChild(probe)
  const sh = getComputedStyle(probe).boxShadow
  probe.remove()
  return sh || 'none'
}
setTimeout(sendThemeTokens, 300)
$('theme').addEventListener('load', () => requestAnimationFrame(sendThemeTokens))
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => requestAnimationFrame(sendThemeTokens))
setTheme(params.get('theme') || 'brutal')
A.on('theme', setTheme)

// static icons
$('back').innerHTML = I.back
$('forward').innerHTML = I.forward
$('reload').innerHTML = I.reload
$('newtab').innerHTML = I.plus
$('menu').innerHTML = I.menu
$('downloads').innerHTML = I.down
$('extensions').innerHTML = I.puzzle
$('pip').innerHTML = I.pip
$('media-btn').innerHTML = I.note
$('split').innerHTML = I.split
$('boost').innerHTML = I.bolt
$('vcollapse').innerHTML = I.sideL
$('find-prev').innerHTML = I.up
$('find-next').innerHTML = I.dn
$('find-close').innerHTML = I.x

let actions = $('actions')
if (isPrivate) actions.remove()
else actions.setAttribute('partition', 'persist:argon')
A.on('extensions-changed', () => {
  // re-create the element so removed extensions disappear immediately
  if (!actions.isConnected) return
  const fresh = actions.cloneNode(false)
  actions.replaceWith(fresh)
  actions = fresh
  wireActions()
  applyHiddenExt()
})

let S = null // latest state

// tell main how tall the chrome is so the page sits right below it
function reportInsets() {
  const vertical = document.body.classList.contains('vertical')
  const top = $('chrome').getBoundingClientRect().height
  const left = vertical ? $('tabstrip').getBoundingClientRect().width : 0
  A.send('chrome-height', top, left)
}
const insetObserver = new ResizeObserver(reportInsets)
insetObserver.observe($('chrome'))
insetObserver.observe($('tabstrip'))

// ── buttons ───────────────────────────────────
// restart a CSS animation class on an element
// play a short animation once. The class has to go again: a button whose icon is redrawn while the
// class is still on starts the animation over (the reload icon kept spinning on busy pages)
const replay = (el, cls) => {
  el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls)
  clearTimeout(el.replayT); el.replayT = setTimeout(() => el.classList.remove(cls), 600)
}
$('back').onclick = () => { replay($('back'), 'nudge'); A.send('back') }
$('forward').onclick = () => { replay($('forward'), 'nudge'); A.send('forward') }
$('reload').onclick = () => { if (!S?.loading) replay($('reload'), 'spin'); A.send(S?.loading ? 'stop' : 'reload') }
$('newtab').onclick = () => A.send('new-tab')
$('star').onclick = () => A.send('bookmark')
$('shield').onclick = () => A.send('shield')
$('update-chip').onclick = () => A.send('update')
$('menu').onclick = () => A.send('menu')
$('downloads').onclick = () => A.send('downloads')
// any click elsewhere in the toolbar closes the extensions panel
addEventListener('mousedown', (e) => { if (!e.target.closest('#extensions, #boost, #translate')) A.send('pop', 'close') }, true)
const rectOf = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height } }
$('extensions').onclick = () => A.send('ext-menu', rectOf($('extensions')))
$('pip').onclick = () => { replay($('pip'), 'pop'); A.send('pip') }
$('media-btn').onclick = () => { replay($('media-btn'), 'pop'); A.send('mini-toggle') }
$('split').onclick = () => A.send('split')

// ── split view: frame around the active pane + draggable divider ──
function renderSplit(r) {
  const frame = $('split-focus'), div = $('split-divider')
  if (!r || S?.htmlFullscreen) { frame.hidden = true; div.hidden = true; return }
  const box = (el, rect) => Object.assign(el.style, { left: rect.x + 'px', top: rect.y + 'px', width: rect.width + 'px', height: rect.height + 'px' })
  box(frame, r[r.active]); frame.hidden = false
  box(div, r.divider); div.hidden = false
  div.classList.toggle('vertical', r.vertical)
  splitArea = r
}
let splitArea = null, splitRaf = 0
$('split-divider').onpointerdown = (e) => {
  e.preventDefault()
  $('split-divider').setPointerCapture(e.pointerId)
  document.body.classList.add('split-dragging')
  const move = (ev) => {
    const a = splitArea?.area
    if (!a) return
    const ratio = splitArea.vertical ? (ev.clientY - a.y - 4) / (a.height - 8) : (ev.clientX - a.x - 4) / (a.width - 8)
    cancelAnimationFrame(splitRaf)
    splitRaf = requestAnimationFrame(() => A.send('split-ratio', ratio))
  }
  const up = () => {
    $('split-divider').removeEventListener('pointermove', move)
    $('split-divider').removeEventListener('pointerup', up)
    document.body.classList.remove('split-dragging')
  }
  $('split-divider').addEventListener('pointermove', move)
  $('split-divider').addEventListener('pointerup', up)
}
$('split-divider').ondblclick = () => A.send('split-ratio', 0.5)
$('boost').onclick = () => A.send('boost-menu', rectOf($('boost')))
$('translate').innerHTML = I.translate
$('translate').onclick = () => A.send('translate-menu', rectOf($('translate')))
A.on('open-translate', () => { $('translate').hidden = false; $('translate').click() })
A.on('open-boost', () => { if (!$('boost').hidden) $('boost').click() })
$('vcollapse').onclick = () => A.send('vtab-collapse')

// drag the sidebar's right edge to resize vertical tabs
$('tabstrip').querySelector('.vtab-resize').onpointerdown = (e) => {
  e.preventDefault()
  const sx = e.clientX, w0 = $('tabstrip').getBoundingClientRect().width
  let wNow = w0
  const move = (ev) => { wNow = Math.max(150, Math.min(480, w0 + ev.clientX - sx)); document.body.style.setProperty('--vtab-w', wNow + 'px') }
  const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); A.send('vtab-width', wNow) }
  addEventListener('pointermove', move); addEventListener('pointerup', up)
}
// open an extension's popup anchored under the puzzle button (from the menu)
A.on('ext-activate', (id) => {
  const r = $('extensions').getBoundingClientRect()
  window.browserAction?.activate('persist:argon', {
    eventType: 'click', extensionId: id, tabId: S?.active ?? -1, alignment: 'bottom left',
    anchorRect: { x: r.left, y: r.top, width: r.width, height: r.height },
  })
})

// hide unpinned extensions inside <browser-action-list> (its shadow root is open)
let hiddenExt = []
function applyHiddenExt() {
  const root = actions?.shadowRoot
  if (!root) return
  let style = root.getElementById('argon-hidden')
  if (!style) { style = document.createElement('style'); style.id = 'argon-hidden'; root.appendChild(style) }
  style.textContent = hiddenExt.length ? hiddenExt.map((id) => `[id="${id}"]`).join(',') + '{display:none!important}' : ''
}
// right-click an extension button → our menu (hide / options / remove)
function wireActions() {
  actions?.addEventListener('contextmenu', (e) => {
    const btn = e.composedPath().find((n) => n.classList?.contains('action'))
    if (!btn) return
    e.preventDefault(); e.stopPropagation()
    A.send('ext-item-menu', btn.id, rectOf($('extensions').hidden ? btn : $('extensions')))
  }, true)
}
if (!isPrivate) wireActions()
$('tabstrip').ondblclick = (e) => { if (e.target.closest('.drag-fill, .lights') || e.target === $('tabstrip')) A.send('window', 'max') }

// ── tabs ──────────────────────────────────────
let press = null // the tab under the mouse button: { id, el, … } – becomes a drag once it moves
function renderTabs() {
  const box = $('tabs')
  const n = S.tabs.length
  const avail = box.parentElement.clientWidth - 78 - 40 - 60 - (document.body.classList.contains('mac') ? 0 : 140)
  const vertical = document.body.classList.contains('vertical')
  const w = vertical ? 210 : Math.max(36, Math.min(210, Math.floor(avail / Math.max(n, 1))))
  box.style.setProperty('--tab-w', w + 'px')
  // reuse nodes by id to keep hover / drag / animation state stable
  const old = new Map([...box.querySelectorAll('.tab:not(.leaving)')].map((el) => [+el.dataset.id, el]))
  const alive = new Set(S.tabs.map((t) => t.id))
  for (const [id, el] of old) {
    if (alive.has(id)) continue
    // closed tab: collapse it away instead of vanishing
    el.classList.remove('active', 'enter')
    el.classList.add('leaving')
    const kill = () => el.remove()
    el.addEventListener('animationend', kill, { once: true })
    setTimeout(kill, 400)
  }
  const want = []
  for (const t of S.tabs) {
    let el = old.get(t.id)
    if (!el) {
      el = document.createElement('div')
      el.className = 'tab' + (renderedOnce && old.size ? ' enter' : '')
      el.addEventListener('animationend', (e) => { if (e.animationName === 'tab-in') el.classList.remove('enter') })
      el.dataset.id = t.id
      el.innerHTML = `<span class="fav"></span><span class="title"></span><span class="splitmark" title="In split view">${I.splitMark}</span><span class="audio"></span><button class="x">${I.close}</button>`
      el.onmousedown = (e) => {
        if (e.button === 0 && !e.target.closest('.x, .audio')) A.send('select-tab', t.id)
        if (e.button === 1) e.preventDefault()
      }
      el.onauxclick = (e) => { if (e.button === 1) A.send('close-tab', t.id) }
      el.oncontextmenu = (e) => { e.preventDefault(); A.send('tab-menu', t.id) }
      el.querySelector('.x').onclick = (e) => { e.stopPropagation(); A.send('close-tab', t.id) }
      el.querySelector('.audio').onclick = (e) => { e.stopPropagation(); A.send('mute-tab', t.id) }
      el.onpointerdown = (e) => { if (e.button === 0 && !e.target.closest('.x, .audio')) pressTab(e, t.id, el) }
    }
    el.title = `${t.title}\n${t.url}`
    el.classList.toggle('active', t.id === S.active)
    el.classList.toggle('in-split', !!t.split)
    el.classList.toggle('split-b', t.split === 'b')
    el.classList.toggle('narrow', vertical ? document.body.classList.contains('vcollapsed') : w < 70)
    const fav = el.querySelector('.fav')
    const favKey = t.loading ? 'loading' : t.favicon || (t.internal ? 'internal' : 'globe')
    if (fav.dataset.k !== favKey) {
      fav.dataset.k = favKey
      if (t.loading) fav.innerHTML = '<span class="spinner"></span>'
      else if (t.favicon) {
        fav.innerHTML = ''
        const img = new Image()
        img.referrerPolicy = 'no-referrer'
        img.src = t.favicon
        img.onerror = () => { fav.innerHTML = I.globe }
        fav.appendChild(img)
      } else if (t.internal) fav.innerHTML = `<b class="mini-sym">${S.brand.symbol}</b>`
      else fav.innerHTML = I.globe
    }
    el.querySelector('.title').textContent = t.title
    const audio = t.muted ? 'm' : t.audible ? 'a' : ''
    const au = el.querySelector('.audio')
    if (au.dataset.k !== audio) { au.dataset.k = audio; au.innerHTML = t.muted ? I.muted : t.audible ? I.sound : '' }
    want.push(el)
  }
  // put tabs in order with as few DOM moves as possible (moves restart animations)
  let ref = box.firstChild
  for (const el of want) {
    while (ref && ref.classList.contains('leaving')) ref = ref.nextSibling
    if (ref === el) { ref = ref.nextSibling; continue }
    box.insertBefore(el, ref)
  }
  renderedOnce = true
}
let renderedOnce = false

// ── dragging tabs ─────────────────────────────
// Inside the strip the tab follows the mouse and the others make room. Pulled out of the
// strip it becomes a window of its own (main process, 'tab-drag'); this strip keeps getting
// the mouse events until the button is released, wherever the mouse is.
const isVertical = () => document.body.classList.contains('vertical')
const PULL = 22 // px outside the strip before the tab comes off

function pressTab(e, id, el) {
  endDrag()
  const r = el.getBoundingClientRect()
  press = { id, el, pid: e.pointerId, x: e.clientX, y: e.clientY, gx: e.clientX - r.left, gy: e.clientY - r.top, mode: 'press' }
  addEventListener('pointermove', dragMove)
  addEventListener('pointerup', dragUp)
  addEventListener('pointercancel', dragUp)
}
function dragMove(e) {
  const d = press
  if (!d) return
  if (!(e.buttons & 1)) return dragUp(e) // the release was missed
  if (d.mode === 'out') return A.send('tab-drag', 'move')
  if (d.mode === 'press') {
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return
    if (!S.tabs.some((t) => t.id === d.id)) return endDrag()
    try { $('tabs').setPointerCapture(d.pid) } catch {}
    startSort(d)
  }
  const v = isVertical(), strip = $('tabstrip').getBoundingClientRect()
  const off = v
    ? e.clientX < strip.left - PULL || e.clientX > strip.right + PULL || e.clientY < -PULL || e.clientY > innerHeight + PULL
    : e.clientY < strip.top - PULL || e.clientY > strip.bottom + PULL || e.clientX < -PULL || e.clientX > innerWidth + PULL
  // the only tab of a window: dragging it moves the window
  if (off || S.tabs.length === 1) return pullOut(d, strip)
  sortMove(d, v ? e.clientY - d.y : e.clientX - d.x)
}
function dragUp(e) {
  const d = press
  if (!d) return
  if (d.mode === 'out') A.send('tab-drag', 'end')
  else if (d.mode === 'sort') dropSorted(d, e.type === 'pointercancel')
  endDrag()
}
function endDrag() {
  if (!press) return
  removeEventListener('pointermove', dragMove)
  removeEventListener('pointerup', dragUp)
  removeEventListener('pointercancel', dragUp)
  clearSort()
  press = null
}

function startSort(d) {
  d.mode = 'sort'
  if (S.tabs.length > 1) A.send('tab-drag', 'start')
  document.body.classList.add('tab-sorting')
  const v = isVertical(), box = $('tabs').getBoundingClientRect()
  d.els = [...$('tabs').querySelectorAll('.tab:not(.leaving)')]
  d.pos = d.els.map((el) => { const r = el.getBoundingClientRect(); return v ? { at: r.top, size: r.height } : { at: r.left, size: r.width } })
  d.from = d.to = d.els.indexOf(d.el)
  d.el.classList.add('dragging')
  const me = d.pos[d.from], last = d.pos[d.pos.length - 1]
  d.step = d.pos.length > 1 ? d.pos[1].at - d.pos[0].at : me.size
  d.min = d.pos[0].at - me.at
  d.max = last.at + last.size - me.at - me.size
  if (!v) d.max = Math.min(d.max, box.right - me.at - me.size)
}
function sortMove(d, delta) {
  const v = isVertical(), axis = v ? 'Y' : 'X'
  d.delta = Math.max(d.min, Math.min(d.max, delta))
  d.el.style.transform = `translate${axis}(${d.delta}px)`
  d.to = Math.max(0, Math.min(d.els.length - 1, d.from + Math.round(d.delta / d.step)))
  d.els.forEach((el, i) => {
    if (i === d.from) return
    const shift = i > d.from && i <= d.to ? -d.step : i < d.from && i >= d.to ? d.step : 0
    el.style.transform = shift ? `translate${axis}(${shift}px)` : ''
  })
}
function clearSort() {
  document.body.classList.remove('tab-sorting')
  for (const el of press?.els || []) { el.style.transform = ''; el.classList.remove('dragging') }
}
function dropSorted(d, cancelled) {
  const i = S.tabs.findIndex((t) => t.id === d.id)
  const before = d.el.getBoundingClientRect()
  clearSort()
  if (i >= 0 && d.to !== d.from && !cancelled) {
    S.tabs.splice(d.to, 0, ...S.tabs.splice(i, 1)) // show the new order at once, main confirms it
    renderTabs()
    A.send('move-tab', d.id, d.to)
  }
  // glide the last bit into place
  const after = d.el.getBoundingClientRect()
  const dx = before.left - after.left, dy = before.top - after.top
  if (dx || dy) d.el.animate([{ transform: `translate(${dx}px, ${dy}px)`, zIndex: 2 }, { transform: 'none', zIndex: 2 }], { duration: 140, easing: 'cubic-bezier(.2,.8,.2,1)' })
}
function pullOut(d, strip) {
  const r = d.el.getBoundingClientRect(), first = $('tabs').querySelector('.tab:not(.leaving)')
  clearSort()
  const f = first.getBoundingClientRect()
  d.mode = 'out'
  // where the mouse ends up in the new window: on its first tab, at the same spot of the tab
  A.send('tab-drag', 'out', d.id, {
    x: f.left + Math.min(d.gx, (isVertical() ? r.width : 210) - 8),
    y: (isVertical() ? f.top + $('tabs').scrollTop : strip.bottom - r.height) + Math.min(d.gy, r.height - 2),
    stripW: strip.width, stripH: strip.height,
  })
}

// a tab from another window is held over this strip: mark the spot where it would land
function markDrop(i) {
  const els = [...$('tabs').querySelectorAll('.tab:not(.leaving)')]
  els.forEach((el, k) => {
    el.classList.toggle('drop-before', k === i)
    el.classList.toggle('drop-after', i === els.length && k === els.length - 1)
  })
}
A.on('tab-drop', (p) => {
  if (!p) return markDrop(-1)
  const els = [...$('tabs').querySelectorAll('.tab:not(.leaving)')]
  const i = els.findIndex((el) => {
    const r = el.getBoundingClientRect()
    return isVertical() ? p.y < r.top + r.height / 2 : p.x < r.left + r.width / 2
  })
  const at = i < 0 ? els.length : i
  markDrop(at)
  A.send('drop-index', at)
})
window.addEventListener('resize', () => S && renderTabs())

// ── omnibox ───────────────────────────────────
const url = $('url')
const omni = $('omnibox')
let editing = false, items = [], sel = -1, typed = ''

const pretty = (u) => u.replace(/^https:\/\//, '').replace(/^([^/]+)\/$/, '$1')

let focusVal = null // what the bar showed when it got focus – if you haven't typed since, state updates may replace it
url.onfocus = () => {
  editing = true
  omni.classList.add('focused')
  if (S) url.value = S.url
  focusVal = url.value
  setTimeout(() => url.select(), 0)
}
url.onblur = () => {
  omni.classList.remove('focused')
  setTimeout(() => {
    if (document.activeElement === url) return
    editing = false
    closeOverlay()
    if (S) url.value = pretty(S.url)
  }, 180)
}
// Chrome-style list: what you typed first, then the search engine's suggestions,
// then matching bookmarks & history. Local results show instantly; the engine's
// suggestions are merged in as soon as they arrive.
let local = [], remote = [], remoteFor = '', remoteTimer = null
const merge = () => {
  const [first, ...rest] = local
  if (!first) return []
  const seen = new Set([first.url])
  const pick = (arr, n) => arr.filter((x) => !seen.has(x.url) && seen.add(x.url)).slice(0, n)
  const sites = rest.filter((x) => x.type !== 'search')
  const tail = rest.filter((x) => x.type === 'search')
  const sugg = pick(remote, remote.length ? 6 : 0)
  return [first, ...sugg, ...pick(sites, sugg.length ? 3 : 7), ...pick(tail, 1)].slice(0, 10)
}
url.oninput = async () => {
  typed = url.value
  const t = typed
  if (t.trim() !== remoteFor) remote = remote.filter((r) => r.title.toLowerCase().startsWith(t.trim().toLowerCase()))
  const res = await A.suggest(t)
  if (t !== url.value) return
  local = res
  items = merge()
  sel = items.length ? 0 : -1
  drawOverlay()
  clearTimeout(remoteTimer)
  remoteTimer = setTimeout(async () => {
    const want = t.trim()
    const got = await A.suggestRemote(t)
    if (t !== url.value || !local.length) return // typed on, or the list was closed meanwhile
    remoteFor = want; remote = got
    const before = items[sel]?.url
    items = merge()
    sel = Math.max(0, items.findIndex((x) => x.url === before))
    drawOverlay()
  }, 60)
}
url.onkeydown = (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!items.length) return
    e.preventDefault()
    sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
    url.value = items[sel].type === 'search' ? typed : items[sel].type === 'suggest' ? items[sel].title : items[sel].url
    drawOverlay()
  } else if (e.key === 'Enter') {
    e.preventDefault()
    const pick = items[sel]
    go(pick ? pick.url : url.value, e)
  } else if (e.key === 'Escape') {
    if (items.length) { closeOverlay(); url.value = S?.url || '' }
    else { url.value = pretty(S?.url || ''); A.send('focus-page') }
  }
}
function go(target, e) {
  closeOverlay()
  if (!target?.trim()) return
  A.send('navigate', target)
  url.blur()
}
function drawOverlay() {
  if (!items.length) return closeOverlay()
  const r = omni.getBoundingClientRect()
  const rowH = 34
  A.send('overlay', {
    items, selected: sel, brand: S?.brand, query: typed,
    rect: { x: r.left, y: r.bottom + 4, width: r.width, height: items.length * rowH + 8 },
  })
}
function closeOverlay() {
  items = []; sel = -1; local = []; remote = []; remoteFor = ''; clearTimeout(remoteTimer)
  A.send('overlay-hide')
}
A.on('overlay-pick', (i) => { if (items[i]) go(items[i].url) })
A.on('focus-omnibox', (o) => { url.focus(); if (o && o.blank) { url.value = ''; focusVal = '' } url.select() })

// ── find in page ──────────────────────────────
const find = $('find')
let findOpts = {}
function openFind() {
  if ($('findbar').hidden) { $('findbar').hidden = false }
  find.focus(); find.select()
  if (find.value) A.send('find', find.value, { findNext: false })
}
function closeFind() {
  $('findbar').hidden = true
  $('find-count').textContent = ''
  A.send('find-stop')
}
function step(dir) {
  if (!find.value) return
  A.send('find', find.value, { forward: dir > 0, findNext: true })
}
find.oninput = () => find.value ? A.send('find', find.value, { findNext: false }) : $('find-count').textContent = ''
find.onkeydown = (e) => {
  if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1) }
  if (e.key === 'Escape') closeFind()
}
$('find-next').onclick = () => step(1)
$('find-prev').onclick = () => step(-1)
$('find-close').onclick = closeFind
A.on('find-open', openFind)
A.on('find-close', closeFind)
A.on('find-step', (d) => $('findbar').hidden ? openFind() : step(d))
A.on('find-result', (r) => { $('find-count').textContent = r.total ? `${r.active}/${r.total}` : 'no match' })

// ── bookmarks bar ─────────────────────────────
let BM = { show: false, items: [], other: 0 }
const seenBm = new Set()
A.on('bookmarks', (b) => { BM = b; renderBookmarks() })
function renderBookmarks() {
  const bar = $('bookmarks')
  if (!BM.show) { bar.classList.add('off'); bar.replaceChildren(); return }
  bar.classList.remove('off')
  const frag = document.createDocumentFragment()
  const make = (n) => {
    const b = document.createElement('button')
    b.className = 'bm'
    b.dataset.id = n.id
    b.title = n.type === 'url' ? `${n.title}\n${n.url}` : n.title
    if (n.type === 'folder') b.innerHTML = I.folder
    else if (n.icon) {
      b.appendChild(Object.assign(new Image(), { src: n.icon, className: 'bm-img', alt: '' }))
    } else {
      // no icon cached yet → letter tile until it arrives
      let host = ''
      try { host = new URL(n.url).hostname.replace(/^www\./, '') } catch {}
      b.appendChild(Object.assign(document.createElement('b'), { className: 'bm-ico', textContent: (host[0] || '•').toUpperCase() }))
    }
    const s = document.createElement('span')
    s.textContent = n.title || n.url
    b.appendChild(s)
    b.onclick = (e) => {
      const r = b.getBoundingClientRect()
      A.send('open-bookmark', n.id, { x: r.left, y: r.bottom + 2, newTab: e.metaKey || e.ctrlKey })
    }
    b.onauxclick = (e) => { if (e.button === 1 && n.type === 'url') A.send('open-bookmark', n.id, { newTab: true }) }
    b.oncontextmenu = (e) => { e.preventDefault(); A.send('bookmark-menu', n.id) }
    return b
  }
  if (!BM.items.length) {
    const hint = document.createElement('span')
    hint.className = 'bm-empty'
    hint.textContent = 'No bookmarks yet — press ⌘D, or import them from another browser via the menu.'
    frag.appendChild(hint)
  }
  let k = 0
  for (const n of BM.items) {
    const el = make(n)
    if (!seenBm.has(n.id)) { el.classList.add('enter'); el.style.setProperty('--i', k++) }
    seenBm.add(n.id)
    frag.appendChild(el)
  }
  const fill = document.createElement('div'); fill.className = 'bm-fill'; frag.appendChild(fill)
  // » appears only when some bookmarks don't fit, and lists exactly those
  const more = document.createElement('button')
  more.className = 'bm bm-more'
  more.title = 'More bookmarks'
  more.innerHTML = I.more
  more.hidden = true
  more.onclick = () => {
    const r = more.getBoundingClientRect()
    A.send('bookmark-overflow', JSON.parse(more.dataset.ids || '[]'), { x: r.left, y: r.bottom + 2 })
  }
  frag.appendChild(more)
  if (BM.other) {
    frag.appendChild(Object.assign(document.createElement('div'), { className: 'bm-sep' }))
    frag.appendChild(make({ id: 'other', type: 'folder', title: 'Other bookmarks' }))
  }
  bar.replaceChildren(frag)
  fitBookmarks()
}

// show as many bookmarks as the bar's width allows (re-run on every resize)
function fitBookmarks() {
  const bar = $('bookmarks')
  const more = bar.querySelector('.bm-more')
  if (!more) return
  const items = [...bar.querySelectorAll('.bm[data-id]')].filter((el) => el.dataset.id !== 'other')
  items.forEach((el) => { el.hidden = false })
  more.hidden = true
  more.dataset.ids = '[]'
  const tail = [...bar.children].filter((el) => el.classList.contains('bm-sep') || (el.dataset.id === 'other'))
  const reserved = tail.reduce((a, el) => a + el.offsetWidth, 0)
  const avail = bar.clientWidth - 12 - reserved
  // 1) measure every title at full length (up to MAX)
  const MAX = 360, MIN = 96
  bar.style.setProperty('--bm-max', MAX + 'px')
  const natural = items.map((el) => el.offsetWidth)
  const total = (cap) => natural.reduce((a, w) => a + Math.min(w, cap), 0)
  // 2) everything fits at full length → done
  if (total(MAX) <= avail) return
  // 3) shrink all titles evenly (largest cap that still fits, never below MIN)
  let lo = MIN, hi = MAX
  while (hi - lo > 2) { const mid = (lo + hi) >> 1; total(mid) <= avail - 34 ? (lo = mid) : (hi = mid) }
  bar.style.setProperty('--bm-max', lo + 'px')
  if (total(lo) <= avail) return
  // 4) still too many at the minimum width → the rest go into »
  let used = 0, hidden = []
  items.forEach((el, i) => {
    used += Math.min(natural[i], lo)
    if (used > avail - 34) hidden.push(el)
  })
  if (!hidden.length) return
  hidden.forEach((el) => { el.hidden = true })
  more.hidden = false
  more.dataset.ids = JSON.stringify(hidden.map((el) => el.dataset.id))
}
new ResizeObserver(() => fitBookmarks()).observe($('bookmarks'))

// ── page-load progress line ────────────────────
const prog = $('progress')
let progTab = null, progLoading = false, lastActive = null, lastBlocked = 0
function updateProgress(state) {
  const loading = state.loading
  if (state.active !== progTab) {
    progTab = state.active
    prog.className = ''
    prog.style.width = ''
    if (loading) { void prog.offsetWidth; prog.className = 'loading' }
  } else if (loading && !progLoading) {
    prog.className = ''; prog.style.width = ''; void prog.offsetWidth; prog.className = 'loading'
  } else if (!loading && progLoading) {
    // freeze where the animation is, then sweep to 100% and fade
    prog.style.width = getComputedStyle(prog).width
    prog.className = ''
    void prog.offsetWidth
    prog.className = 'done'
  }
  progLoading = loading
}

// ── state ─────────────────────────────────────
A.on('state', (state) => {
  S = state
  const wasVertical = document.body.classList.contains('vertical')
  document.body.classList.toggle('vertical', state.tabLayout === 'side')
  document.body.classList.toggle('vcollapsed', state.tabLayout === 'side' && state.vtabCollapsed)
  if (!document.body.style.getPropertyValue('--vtab-w') || wasVertical !== (state.tabLayout === 'side')) document.body.style.setProperty('--vtab-w', state.vtabWidth + 'px')
  $('vcollapse').innerHTML = state.vtabCollapsed ? I.sideR : I.sideL
  $('vcollapse').title = state.vtabCollapsed ? 'Expand sidebar' : 'Collapse sidebar'
  if (wasVertical !== (state.tabLayout === 'side')) requestAnimationFrame(reportInsets)
  document.body.classList.toggle('fullscreen', state.fullscreen)
  const wasHtmlFs = document.body.classList.contains('html-fs')
  document.body.classList.toggle('html-fs', state.htmlFullscreen)
  if (wasHtmlFs && !state.htmlFullscreen) { setTimeout(reportInsets, 50); setTimeout(reportInsets, 400) } // toolbar is back
  renderTabs()

  $('back').disabled = !state.canGoBack
  $('forward').disabled = !state.canGoForward
  if ($('reload').dataset.icon !== (state.loading ? 'stop' : 'reload')) { // only redraw when it changes
    $('reload').dataset.icon = state.loading ? 'stop' : 'reload'
    $('reload').innerHTML = state.loading ? I.stop : I.reload
  }
  $('reload').title = state.loading ? 'Stop' : 'Reload (⌘R)'
  // a different tab/pane became active → show its address (unless the user is typing right now)
  if (editing && state.active !== lastActive && !(document.hasFocus() && document.activeElement === url)) editing = false
  if (!editing) url.value = pretty(state.url)
  else if (url.value === focusVal && url.value !== state.url) { url.value = state.url; focusVal = url.value; url.select() } // nothing typed yet: follow the tab
  url.placeholder = `Search ${state.searchName} or enter address`
  const internal = state.url.startsWith(state.brand.scheme + '://')
  $('secure').textContent = !state.url ? '' : internal ? state.brand.symbol : state.url.startsWith('https://') ? '' : 'NOT SECURE'
  $('secure').classList.toggle('warn', !!state.url && !state.secure)
  $('zoom').textContent = state.zoom !== 100 ? state.zoom + '%' : ''
  if (state.bookmarked && !$('star').classList.contains('on') && state.active === lastActive) replay($('star'), 'pop')
  $('star').innerHTML = state.bookmarked ? I.starOn : I.star
  $('star').classList.toggle('on', state.bookmarked)
  $('star').hidden = !state.url || internal
  $('pip').hidden = !state.hasVideo
  $('media-btn').hidden = !state.media
  $('media-btn').classList.toggle('on', !!state.media?.open)
  $('media-btn').title = state.media?.open ? 'Hide the music player' : 'Show the music player'
  $('split').innerHTML = state.splitRects ? I.splitOn : I.split
  $('split').classList.toggle('on', !!state.splitRects)
  $('split').title = state.splitRects ? 'Split view options' : 'Split view (⌘⌥S)'
  renderSplit(state.splitRects)
  $('boost').hidden = !state.boost.available
  $('boost').innerHTML = state.boost.on ? I.boltOn : I.bolt
  $('boost').classList.toggle('on', state.boost.on)
  $('boost').title = state.boost.on ? 'Boost is on for this site' : 'Boost: restyle this site'
  const tr = state.translate, trb = $('translate')
  if (tr && trb.hidden) replay(trb, 'pop')
  trb.hidden = !tr
  if (tr) {
    trb.classList.toggle('on', tr.on)
    trb.classList.toggle('busy', tr.busy)
    trb.classList.toggle('err', tr.error)
    trb.title = tr.title
  }

  const sh = $('shield')
  sh.className = 'chip ' + (!state.shield.enabled ? 'off' : state.shield.paused ? 'paused' : 'on')
  sh.textContent = !state.shield.enabled ? 'Shield off' : state.shield.paused ? 'Paused' : `■ ${state.shield.blocked}`
  sh.hidden = !state.shield.host
  if (state.active === lastActive && state.shield.blocked > lastBlocked) replay(sh, 'bump')
  lastBlocked = state.shield.blocked
  const up = $('update-chip')
  const upWas = up.hidden
  up.hidden = !state.update
  up.textContent = state.update === 'ready' ? 'Restart to update' : 'Update'
  up.title = state.update === 'ready' ? 'A tested security update is ready – restart Argon to install it (open tabs will close)' : 'A newer Chromium engine with security fixes is available'
  if (upWas && !up.hidden) replay(up, 'bump')
  updateProgress(state)
  lastActive = state.active

  const active = state.downloads.find((d) => d.state === 'progressing')
  $('downloads').hidden = !state.downloads.length
  $('downloads').dataset.pct = active ? (active.pct ?? '…') : ''
  $('downloads').classList.toggle('busy', !!active)

  if (actions.isConnected && state.active != null) actions.setAttribute('tab', String(state.active))
  $('extensions').hidden = !state.extCount
  if (JSON.stringify(state.hiddenExt) !== JSON.stringify(hiddenExt)) { hiddenExt = state.hiddenExt; applyHiddenExt() }

})
