// ─────────────────────────────────────────────────────────────
//  Customizable home page. Layout + style live in settings.home
//  (on this computer only). Press "Customize" to edit.
// ─────────────────────────────────────────────────────────────
const uid = () => Math.random().toString(36).slice(2, 9)

const DEFAULT_STYLE = {
  bg: '', fg: '', accent: '', card: '', image: false, imageDim: 25, imageBlur: 0,
  font: 'theme', align: 'center', width: 'normal', radius: -1, border: -1,
  shadow: true, scale: 100, gap: 36, motion: true, layout: 'stack',
}
const DEFAULT_HOME = () => ({
  widgets: [
    { id: uid(), type: 'element', title: true, tagline: true, size: 'm', align: 'left' },
    { id: uid(), type: 'search', size: 'l' },
    { id: uid(), type: 'stats', blocked: true, data: true, telemetry: true, size: 'm' },
    { id: uid(), type: 'topsites', count: 8, view: 'tiles', size: 'm' },
  ],
  style: { ...DEFAULT_STYLE },
})

// every element type, its name and its options
const TYPES = {
  element: { name: 'Element tile', opts: [['title', 'bool', 'Show name'], ['tagline', 'bool', 'Show tagline'], ['size', 'size', 'Size'], ['align', 'align', 'Align']], def: { title: true, tagline: true, size: 'm', align: 'left' } },
  search: { name: 'Search box', opts: [['placeholder', 'text', 'Placeholder'], ['button', 'text', 'Button text'], ['size', 'size', 'Size']], def: { size: 'l' } },
  clock: { name: 'Clock', opts: [['h24', 'bool', '24-hour'], ['seconds', 'bool', 'Seconds'], ['date', 'bool', 'Show date'], ['size', 'size', 'Size'], ['align', 'align', 'Align']], def: { h24: true, seconds: false, date: true, size: 'l', align: 'center' } },
  greeting: { name: 'Greeting', opts: [['timeBased', 'bool', '“Good morning…”'], ['text', 'text', 'Text / your name'], ['size', 'size', 'Size'], ['align', 'align', 'Align']], def: { timeBased: true, text: '', size: 'm', align: 'center' } },
  stats: { name: 'Privacy stats', opts: [['blocked', 'bool', 'Ads blocked'], ['data', 'bool', 'Data collected'], ['telemetry', 'bool', 'Telemetry'], ['size', 'size', 'Size']], def: { blocked: true, data: true, telemetry: true, size: 'm' } },
  topsites: { name: 'Most visited', opts: [['label', 'text', 'Heading'], ['count', 'num', 'How many', 2, 24], ['view', 'view', 'Look'], ['size', 'size', 'Size']], def: { count: 8, view: 'tiles', size: 'm', label: '' } },
  bookmarks: { name: 'Bookmarks', opts: [['label', 'text', 'Heading'], ['count', 'num', 'How many', 2, 48], ['view', 'view', 'Look'], ['size', 'size', 'Size']], def: { count: 12, view: 'icons', size: 'm', label: 'Bookmarks' } },
  links: { name: 'My links', opts: [['label', 'text', 'Heading'], ['items', 'links', 'Links'], ['view', 'view', 'Look'], ['size', 'size', 'Size']], def: { items: [], view: 'tiles', size: 'm', label: '' } },
  note: { name: 'Note', opts: [['label', 'text', 'Heading'], ['size', 'size', 'Size']], def: { text: '', size: 'm', label: '' } },
  divider: { name: 'Divider line', opts: [], def: {} },
}

const PRESETS = [
  { name: 'Theme', style: {} },
  { name: 'Midnight', style: { bg: '#0d0d14', fg: '#ecebff', accent: '#8f5cff', card: '#16161f', font: 'mono', radius: 0, border: 2, shadow: true } },
  { name: 'Paper', style: { bg: '#f6f1e7', fg: '#2b2620', accent: '#b5542c', card: '#fffaf0', font: 'serif', radius: 10, border: 1, shadow: false } },
  { name: 'Signal', style: { bg: '#ff4f00', fg: '#0a0a0a', accent: '#0a0a0a', card: '#ff6a26', font: 'condensed', radius: 0, border: 3, shadow: true } },
  { name: 'Mint', style: { bg: '#e8f3ee', fg: '#12352a', accent: '#1f8a62', card: '#ffffff', font: 'rounded', radius: 18, border: 0, shadow: false } },
  { name: 'Mono', style: { bg: '#ffffff', fg: '#000000', accent: '#000000', card: '#ffffff', font: 'mono', radius: 0, border: 1, shadow: false } },
  { name: 'Ocean', style: { bg: '#0b2236', fg: '#e3f1ff', accent: '#46b3ff', card: '#123049', font: 'sans', radius: 14, border: 1, shadow: false } },
]
// all of these ship with macOS (fallbacks for other systems)
const FONTS = {
  theme: ['Theme', null],
  sans: ['System', '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'],
  helvetica: ['Helvetica', '"Helvetica Neue", Helvetica, Arial, sans-serif'],
  mono: ['Mono', 'ui-monospace, "SF Mono", Menlo, Consolas, monospace'],
  rounded: ['Rounded', 'ui-rounded, "SF Pro Rounded", system-ui, sans-serif'],
  serif: ['New York', '"New York", ui-serif, "Iowan Old Style", Georgia, serif'],
  condensed: ['Condensed', '"Helvetica Neue Condensed Bold", "Avenir Next Condensed", "Arial Narrow", sans-serif'],
  futura: ['Futura', 'Futura, "Century Gothic", "Trebuchet MS", sans-serif'],
  avenir: ['Avenir', '"Avenir Next", Avenir, "Segoe UI", sans-serif'],
  gill: ['Gill Sans', '"Gill Sans", "Gill Sans MT", Calibri, sans-serif'],
  optima: ['Optima', 'Optima, Candara, sans-serif'],
  didot: ['Didot', 'Didot, "Bodoni 72", "Bodoni MT", serif'],
  baskerville: ['Baskerville', 'Baskerville, "Baskerville Old Face", Georgia, serif'],
  georgia: ['Georgia', 'Georgia, "Times New Roman", serif'],
  typewriter: ['Typewriter', '"American Typewriter", "Courier New", monospace'],
  courier: ['Courier', '"Courier New", Courier, monospace'],
  copperplate: ['Copperplate', 'Copperplate, "Copperplate Gothic Light", serif'],
  chalkboard: ['Chalkboard', '"Chalkboard SE", "Comic Sans MS", cursive'],
  marker: ['Marker', '"Marker Felt", "Comic Sans MS", cursive'],
  impact: ['Impact', 'Impact, "Haettenschweiler", "Arial Narrow Bold", sans-serif'],
}
const fontStack = (st) => st.font === 'custom' && st.customFont ? `"${st.customFont}", ${FONTS.sans[1]}` : FONTS[st.font]?.[1]
const WIDTHS = { narrow: '560px', normal: '760px', wide: '1040px', full: '94vw' }

let cfg, info, settings, stats, topSites = [], bookmarksFlat = [], icons = {}
let editing = false, openWidget = null

// ── persistence ────────────────────────────────
let saveTimer
function save() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(async () => {
    // keep editing the same object – the panel's controls hold references to it
    try { await call('home.save', cfg) } catch (e) { console.error(e) }
  }, 250)
}
const update = (fn) => { fn(); render(); if (editing) renderPanel(); save() }

// ── style ──────────────────────────────────────
function luminance(hex) {
  let x = hex.replace('#', '')
  if (x.length <= 4) x = x.split('').map((c) => c + c).join('')
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function applyStyle() {
  const st = { ...DEFAULT_STYLE, ...cfg.style }
  const r = document.documentElement.style
  const setVar = (k, v) => (v ? r.setProperty(k, v) : r.removeProperty(k))
  setVar('--bg', st.bg); setVar('--toolbar-bg', st.bg)
  setVar('--fg', st.fg); setVar('--line', st.fg)
  setVar('--muted', st.fg && `color-mix(in srgb, ${st.fg} 58%, ${st.bg || 'transparent'})`)
  setVar('--line-soft', st.fg && `color-mix(in srgb, ${st.fg} 22%, transparent)`)
  setVar('--hover', st.fg && `color-mix(in srgb, ${st.fg} 8%, transparent)`)
  setVar('--accent', st.accent)
  setVar('--accent-fg', st.accent && (luminance(st.accent) > 0.45 ? '#000000' : '#ffffff'))
  setVar('--card', st.card)
  setVar('--omni-bg', st.card)
  setVar('--radius', st.radius >= 0 ? st.radius + 'px' : '')
  setVar('--border', st.border >= 0 ? st.border + 'px' : '')
  setVar('--home-font', fontStack(st))
  document.body.classList.toggle('custom-font', !!fontStack(st))
  setVar('--home-w', WIDTHS[st.width])
  setVar('--home-gap', st.gap + 'px')
  document.body.classList.toggle('top', st.align === 'top')
  document.body.classList.toggle('noshadow', !st.shadow)
  document.body.classList.toggle('nomotion', !st.motion)
  const free = st.layout === 'free'
  document.body.classList.toggle('free-layout', free)
  $('#home').classList.toggle('free', free)
  $('#home').style.zoom = free ? '' : st.scale / 100
  r.setProperty('--wz', free ? st.scale / 100 : 1)
  const bg = $('#bgimg')
  if (st.image) {
    bg.style.backgroundImage = `url("/user-bg?v=${cfg._bgv || 0}")`
    bg.style.filter = st.imageBlur ? `blur(${st.imageBlur}px)` : ''
    bg.style.setProperty('--dim', st.imageDim / 100)
    bg.classList.add('on')
  } else bg.classList.remove('on')
}

// ── widgets ────────────────────────────────────
function siteTile(title, url, icon, i) {
  let host = ''
  try { host = new URL(url).hostname.replace(/^www\./, '') } catch {}
  const ico = icon ? h('img', { class: 'site-ico', src: icon, alt: '' }) : h('b', { class: 'mono-ico', text: (title || host || '•')[0].toUpperCase() })
  return h('a', { class: 'site', href: url, title: `${title || host}\n${url}`, style: `--i:${i}` }, ico, h('span', { text: title || host }))
}
function sitesGrid(list, view) {
  return h('div', { class: `sites ${view || 'tiles'}` }, list.map((s, i) => siteTile(s.title, s.url, s.icon, i)))
}
const label = (w) => (w.label ? h('div', { class: 'tag w-label', text: w.label }) : null)

const RENDER = {
  element(w) {
    const b = info.brand
    const tile = h('div', { class: 'element' },
      h('span', { class: 'num', text: b.number }), h('span', { class: 'mass', text: b.mass }),
      h('span', { class: 'sym', text: b.symbol }), h('span', { class: 'name', text: b.name }))
    const text = (w.title || w.tagline) ? h('div', {},
      w.tagline ? h('div', { class: 'tag' }, h('b', { text: b.symbol }), ` · ${b.tagline}`) : null,
      w.title ? h('h1', { class: 'el-title', text: b.name + '.' }) : null) : null
    return h('div', { class: 'el-head' }, tile, text)
  },
  search(w) {
    const engine = info.search.find((s) => s.id === settings.searchEngine)?.name || 'the web'
    const input = h('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: w.placeholder || `Search ${engine} or type an address` })
    const form = h('form', { class: 'search' }, input, h('button', { class: 'primary' }, w.button || 'Go'))
    form.onsubmit = (e) => { e.preventDefault(); if (input.value.trim()) call('navigate', input.value) }
    return form
  },
  clock(w) {
    const el = h('div', { class: 'clock', 'data-h24': w.h24 ? '1' : null, 'data-sec': w.seconds ? '1' : null, 'data-date': w.date ? '1' : null })
    tickClock(el)
    return el
  },
  greeting(w) {
    const hr = new Date().getHours()
    const g = hr < 5 ? 'Good night' : hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening'
    const text = w.timeBased ? `${g}${w.text ? ', ' + w.text : ''}.` : (w.text || 'Hello.')
    return h('div', { class: 'greeting', text })
  },
  stats(w) {
    const cells = []
    if (w.blocked) cells.push(h('div', { class: 'stat' }, h('div', { class: 'tag', text: 'Ads & trackers blocked' }), h('div', { class: 'v accent count', 'data-to': stats.blockedTotal || 0, text: '0' })))
    if (w.data) cells.push(h('div', { class: 'stat' }, h('div', { class: 'tag', text: 'Data collected about you' }), h('div', { class: 'v', text: '0 bytes' })))
    if (w.telemetry) cells.push(h('div', { class: 'stat' }, h('div', { class: 'tag', text: 'Telemetry endpoints' }), h('div', { class: 'v', text: 'none' })))
    return cells.length ? h('div', { class: 'stats', style: `--cols:${cells.length}` }, cells) : h('div')
  },
  topsites(w) {
    if (!topSites.length) {
      return h('div', { class: 'empty' },
        h('div', {}, h('div', { class: 'label', text: 'Coming from another browser?' }), h('div', { class: 'muted', text: 'Bring over your bookmarks and extensions in one click.' })),
        h('a', { class: 'btn primary', href: `${location.protocol}//settings/#import` }, 'Import'))
    }
    const list = topSites.slice(0, w.count || 8).map((s) => ({ ...s, title: s.host.replace(/^www\./, '') }))
    return h('div', {}, label(w), sitesGrid(list, w.view))
  },
  bookmarks(w) {
    const list = bookmarksFlat.slice(0, w.count || 12)
    if (!list.length) return h('div', { class: 'empty' }, h('div', { class: 'muted', text: 'No bookmarks yet.' }))
    return h('div', {}, label(w), sitesGrid(list, w.view))
  },
  links(w) {
    const items = (w.items || []).map((i) => ({ ...i, icon: iconFor(i.url) }))
    if (!items.length) return h('div', { class: 'empty' }, h('div', { class: 'muted', text: 'Add your own links in Customize → My links.' }))
    return h('div', {}, label(w), sitesGrid(items, w.view))
  },
  note(w) {
    const ta = h('textarea', { placeholder: 'Write something…' })
    ta.value = w.text || ''
    ta.oninput = () => { w.text = ta.value; save() }
    return h('div', { class: 'note' }, label(w), ta)
  },
  divider() { return h('hr', { class: 'divider' }) },
}

function iconFor(url) {
  try { return icons[new URL(url).hostname] || null } catch { return null }
}

function tickClock(el) {
  const d = new Date()
  const h24 = !!el.dataset.h24
  let hh = d.getHours()
  const ampm = h24 ? '' : hh >= 12 ? ' PM' : ' AM'
  if (!h24) hh = hh % 12 || 12
  const mm = String(d.getMinutes()).padStart(2, '0')
  const t = el.querySelector('.time') || el.appendChild(h('div', { class: 'time' }))
  t.replaceChildren(`${h24 ? String(hh).padStart(2, '0') : hh}:${mm}`,
    el.dataset.sec ? h('span', { class: 'sec', text: ':' + String(d.getSeconds()).padStart(2, '0') }) : '',
    ampm ? h('span', { class: 'sec', text: ampm }) : '')
  let dt = el.querySelector('.date')
  if (el.dataset.date) {
    if (!dt) dt = el.appendChild(h('div', { class: 'tag date' }))
    dt.textContent = d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
  } else if (dt) dt.remove()
}
setInterval(() => $$('.clock').forEach(tickClock), 1000)

function countUp() {
  for (const el of $$('.count')) {
    const target = +el.dataset.to
    if (!cfg.style.motion || matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = fmt(target); continue }
    const t0 = performance.now(), dur = Math.min(900, 300 + target / 5)
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / dur)
      el.textContent = fmt(Math.round(target * (1 - Math.pow(1 - p, 3))))
      if (p < 1) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }
}

// ── render page ────────────────────────────────
let dragId = null, firstRender = true
function render() {
  applyStyle()
  const main = $('#home')
  main.replaceChildren(...cfg.widgets.map((w, i) => {
    const t = TYPES[w.type]
    const body = h('div', { class: 'w-body' }, RENDER[w.type](w))
    const wrap = h('div', {
      class: `w ${w.size || 'm'} ${w.align || ''} ${w.hidden ? 'hidden' : ''} ${openWidget === w.id ? 'selected' : ''}`,
      style: firstRender ? `--i:${i}` : 'animation:none', 'data-id': w.id,
    }, h('span', { class: 'w-tag', text: t.name + (w.hidden ? ' (hidden)' : '') }), body)
    if (cfg.style.layout === 'free') {
      // horizontal position = the element's CENTRE as % of the window width,
      // so centred things stay centred whatever the window size
      wrap.style.left = centreOf(w) + '%'
      wrap.style.translate = '-50% 0'
      wrap.style.top = (w.y ?? 10) + '%'
      wrap.style.width = `min(${w.w || 480}px, calc(100vw - 24px))`
      wrap.style.zIndex = String(i + 1)
    }
    if (editing) {
      wrap.append(h('div', { class: 'w-resize', title: 'Drag to resize', onpointerdown: (e) => startResize(e, w) }))
      wrap.onpointerdown = (e) => { if (!e.target.closest('.w-tools, .w-resize')) startDrag(e, w) }
      wrap.append(h('div', { class: 'w-tools' },
        h('button', { title: 'Move up', onclick: () => move(w.id, -1) }, '↑'),
        h('button', { title: 'Move down', onclick: () => move(w.id, 1) }, '↓'),
        h('button', { title: 'Options', onclick: () => selectWidget(w.id) }, '⚙'),
        h('button', { title: w.hidden ? 'Show' : 'Hide', onclick: () => update(() => { w.hidden = !w.hidden }) }, w.hidden ? '◐' : '●'),
        h('button', { title: 'Remove', onclick: () => removeWidget(w.id) }, '✕')))
    }
    return wrap
  }))
  if (firstRender && !editing) countUp()
  else $$('.count').forEach((el) => (el.textContent = fmt(+el.dataset.to)))
  firstRender = false
}

// ── free layout: drag anywhere, resize, snap ───
const GRID = 8, SNAP = 10
const pct = (v) => +v.toFixed(2)
// older layouts stored the LEFT edge (%); convert using the screen width they were made on
function centreOf(w) {
  if (typeof w.cx === 'number') return w.cx
  const ref = screen.width || innerWidth
  w.cx = pct((w.x ?? 10) + ((w.w || 480) / 2) / ref * 100)
  return w.cx
}
function toFreeLayout() {
  // Freeze every element where it sits on the *normal* page – measured with
  // the editor closed (the open panel squeezes the column to the left) and
  // including scroll – then switch layouts.
  const vw = innerWidth, vh = innerHeight
  const body = document.body
  const wasEditing = body.classList.contains('editing')
  const sy = scrollY
  body.classList.remove('editing')
  for (const w of cfg.widgets) {
    const el = $(`.w[data-id="${w.id}"]`)
    if (!el) continue
    const r = el.getBoundingClientRect()
    if (!r.width) continue // hidden element: keep its old spot
    w.cx = pct((r.left + r.width / 2) / vw * 100)
    w.y = pct(Math.max(0, r.top + scrollY) / vh * 100)
    w.w = Math.round(r.width)
  }
  if (wasEditing) body.classList.add('editing')
  scrollTo(0, sy)
  cfg.style.layout = 'free'
}
function guides(v, hz) {
  $('#guide-v').classList.toggle('on', v)
  $('#guide-h').classList.toggle('on', hz)
}
function startDrag(e, w) {
  if (e.button !== 0) return
  e.preventDefault()
  let el = $(`.w[data-id="${w.id}"]`)
  const vw = innerWidth, vh = innerHeight
  let r0 = el.getBoundingClientRect()
  const sx = e.clientX, sy = e.clientY
  let moved = false
  const onMove = (ev) => {
    const dx = ev.clientX - sx, dy = ev.clientY - sy
    if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return
    if (!moved) {
      // first real movement: switch to free placement (everything stays put)
      if (cfg.style.layout !== 'free') { toFreeLayout(); openWidget = w.id; render(); renderPanel(); el = $(`.w[data-id="${w.id}"]`) }
      $$('.w.selected').forEach((x) => x.classList.remove('selected'))
      el.classList.add('selected', 'dragging')
      r0 = el.getBoundingClientRect()
    }
    moved = true
    let left = Math.round((r0.left + dx) / GRID) * GRID
    let top = Math.round((r0.top + dy) / GRID) * GRID
    // snap to the page's centre lines
    const cx = left + r0.width / 2, cy = top + r0.height / 2
    const snapX = Math.abs(cx - vw / 2) < SNAP, snapY = Math.abs(cy - vh / 2) < SNAP
    if (snapX) left = vw / 2 - r0.width / 2
    if (snapY) top = vh / 2 - r0.height / 2
    left = Math.max(-r0.width + 40, Math.min(vw - 40, left))
    top = Math.max(0, Math.min(vh - 30, top))
    guides(snapX, snapY)
    w.cx = snapX ? 50 : pct((left + r0.width / 2) / vw * 100)
    w.y = pct(top / vh * 100)
    el.style.left = w.cx + '%'
    el.style.top = w.y + '%'
  }
  const onUp = () => {
    removeEventListener('pointermove', onMove)
    removeEventListener('pointerup', onUp)
    el.classList.remove('dragging')
    guides(false, false)
    if (moved) { openWidget = w.id; save(); renderPanel() }
    else selectWidget(w.id)
  }
  addEventListener('pointermove', onMove)
  addEventListener('pointerup', onUp)
}
function startResize(e, w) {
  e.preventDefault(); e.stopPropagation()
  if (cfg.style.layout !== 'free') { toFreeLayout(); render() }
  const el = $(`.w[data-id="${w.id}"]`)
  const r0 = el.getBoundingClientRect()
  const sx = e.clientX, w0 = r0.width
  el.classList.add('dragging')
  const onMove = (ev) => {
    w.w = Math.max(120, Math.round((w0 + ev.clientX - sx) / GRID) * GRID)
    w.cx = pct((r0.left + w.w / 2) / innerWidth * 100)
    el.style.width = `min(${w.w}px, calc(100vw - 24px))`
    el.style.left = w.cx + '%'
  }
  const onUp = () => {
    removeEventListener('pointermove', onMove); removeEventListener('pointerup', onUp)
    el.classList.remove('dragging'); save(); renderPanel()
  }
  addEventListener('pointermove', onMove)
  addEventListener('pointerup', onUp)
}
// arrow keys nudge the selected element (Shift = 10×)
addEventListener('keydown', (e) => {
  if (!editing || cfg.style.layout !== 'free' || !openWidget || e.target.closest?.('input, textarea, select')) return
  const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
  if (!k) return
  e.preventDefault()
  const w = cfg.widgets.find((x) => x.id === openWidget)
  const step = e.shiftKey ? 10 : 1
  w.cx = pct(centreOf(w) + k[0] * step / innerWidth * 100)
  w.y = pct((w.y ?? 0) + k[1] * step / innerHeight * 100)
  const el = $(`.w[data-id="${w.id}"]`)
  el.style.left = w.cx + '%'; el.style.top = w.y + '%'
  save()
})

function selectWidget(id) {
  openWidget = id
  render(); renderPanel()
  $(`.wl[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
}
function move(id, d) {
  const i = cfg.widgets.findIndex((w) => w.id === id)
  const j = i + d
  if (i < 0 || j < 0 || j >= cfg.widgets.length) return
  update(() => { const [m] = cfg.widgets.splice(i, 1); cfg.widgets.splice(j, 0, m) })
}
function removeWidget(id) {
  const el = $(`.w[data-id="${id}"]`)
  const go = () => update(() => { cfg.widgets = cfg.widgets.filter((w) => w.id !== id) })
  if (el && cfg.style.motion) { el.style.transition = 'opacity 160ms, transform 160ms'; el.style.opacity = '0'; el.style.transform = 'scale(.96)'; setTimeout(go, 160) } else go()
}
function addWidget(type) {
  const w = { id: uid(), type, ...structuredClone(TYPES[type].def) }
  if (cfg.style.layout === 'free') {
    w.w = 480
    w.cx = 50
    w.y = 40
  }
  openWidget = w.id
  update(() => cfg.widgets.push(w))
  const el = $(`.w[data-id="${w.id}"]`)
  if (el) { el.style.animation = ''; el.style.setProperty('--i', 0); el.scrollIntoView({ behavior: 'smooth', block: 'center' }) }
}

// ── editor panel ───────────────────────────────
function row(labelText, ...controls) { return h('div', { class: 'prow' }, h('label', { text: labelText }), ...controls) }
function seg(options, value, onPick) {
  return h('div', { class: 'seg' }, options.map(([v, text]) => h('button', { class: v === value ? 'on' : '', onclick: () => onPick(v) }, text)))
}
function range(min, max, value, onInput, unit = '') {
  const out = h('span', { class: 'val', text: value + unit })
  const r = h('input', { type: 'range', min, max, value })
  r.oninput = () => { out.textContent = r.value + unit; onInput(+r.value) }
  r.onchange = () => save()
  return [r, out]
}
function colorPick(key) {
  const st = cfg.style
  const cssVar = key === 'card' ? '--omni-bg' : '--' + key
  const current = st[key] || getComputedStyle(document.documentElement).getPropertyValue(cssVar).trim()
  const c = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(current) ? current : '#888888' })
  c.oninput = () => { st[key] = c.value; applyStyle() }
  c.onchange = () => { save(); renderPanel() }
  const reset = h('button', { class: 'mini', title: 'Use theme colour', onclick: () => update(() => { st[key] = '' }) }, '↺')
  return [c, reset]
}

function widgetOptions(w) {
  const t = TYPES[w.type]
  const box = h('div', { class: 'wl-opts' })
  for (const [key, kind, text, a, b] of t.opts) {
    if (kind === 'bool') {
      const cb = h('input', { type: 'checkbox' }); cb.checked = !!w[key]
      cb.onchange = () => update(() => { w[key] = cb.checked })
      box.append(row(text, h('label', { class: 'toggle' }, cb, h('span'))))
    } else if (kind === 'text') {
      const inp = h('input', { type: 'text', value: w[key] || '' })
      inp.oninput = () => { w[key] = inp.value; render(); save() }
      box.append(h('div', { style: 'margin-bottom:8px' }, h('label', { class: 'tag', text }), inp))
    } else if (kind === 'num') {
      box.append(row(text, ...range(a, b, w[key] || a, (v) => { w[key] = v; render() })))
    } else if (kind === 'size') {
      box.append(row(text, seg([['s', 'S'], ['m', 'M'], ['l', 'L'], ['xl', 'XL']], w.size || 'm', (v) => update(() => { w.size = v }))))
    } else if (kind === 'align') {
      box.append(row(text, seg([['left', 'Left'], ['center', 'Center'], ['right', 'Right']], w.align || 'left', (v) => update(() => { w.align = v }))))
    } else if (kind === 'view') {
      box.append(row(text, seg([['tiles', 'Tiles'], ['icons', 'Icons'], ['list', 'List']], w.view || 'tiles', (v) => update(() => { w.view = v }))))
    } else if (kind === 'links') {
      const list = h('div')
      list.append(...(w.items || []).map((it, i) => {
        const tt = h('input', { type: 'text', value: it.title, placeholder: 'Name' })
        const uu = h('input', { type: 'url', value: it.url, placeholder: 'https://…' })
        tt.oninput = () => { it.title = tt.value; render(); save() }
        uu.onchange = () => { let v = uu.value.trim(); if (v && !/^https?:\/\//i.test(v)) v = 'https://' + v; it.url = v; uu.value = v; render(); save() }
        return h('div', { class: 'link-item' }, tt, uu, h('button', { class: 'mini', onclick: () => update(() => { w.items.splice(i, 1) }) }, '✕'))
      }))
      const nt = h('input', { type: 'text', placeholder: 'Name' })
      const nu = h('input', { type: 'url', placeholder: 'example.com' })
      const add = h('button', { class: 'mini primary' }, '+ Add')
      add.onclick = () => {
        let v = nu.value.trim()
        if (!v) return nu.focus()
        if (!/^https?:\/\//i.test(v)) v = 'https://' + v
        update(() => { (w.items ||= []).push({ title: nt.value.trim(), url: v }) })
      }
      box.append(h('label', { class: 'tag', text }), list, h('div', { class: 'link-item', style: 'margin-top:6px' }, nt, nu, add))
    }
  }
  if (!t.opts.length) box.append(h('p', { class: 'muted', style: 'font-size:12px;margin:6px 0', text: 'No options.' }))
  return box
}

// The browser theme's own values, ignoring the home page's colour overrides.
// (Overrides live as inline vars on <html>; drop them for a moment to read the theme.)
const PANEL_VARS = ['--bg', '--toolbar-bg', '--fg', '--line', '--muted', '--line-soft', '--hover', '--accent', '--accent-fg', '--omni-bg', '--radius', '--border']
function themeVars() {
  const r = document.documentElement.style
  const saved = r.cssText
  r.cssText = ''
  const cs = getComputedStyle(document.documentElement)
  const out = Object.fromEntries(PANEL_VARS.map((k) => [k, cs.getPropertyValue(k).trim()]))
  r.cssText = saved
  return out
}

function renderPanel() {
  const st = cfg.style
  const panel = $('#panel')
  const scroll = panel.scrollTop
  // the editor always keeps the browser's look, whatever colours the page gets
  const tv = themeVars()
  panel.style.cssText = PANEL_VARS.map((k) => `${k}:${tv[k]}`).join(';') + ';--card:' + tv['--omni-bg']
  const head = h('div', { class: 'p-head' }, h('h2', { text: 'Customize' }),
    h('div', { class: 'row', style: 'gap:6px' },
      h('button', { title: 'Hide this panel to reach elements behind it', onclick: () => document.body.classList.add('panel-min') }, '→'),
      h('button', { class: 'primary', onclick: () => setEditing(false) }, 'Done')))
  const layout = h('section', {}, h('h3', { text: 'Layout' }),
    row('Arrange', seg([['stack', 'Stacked'], ['free', 'Free']], st.layout, (v) => update(() => {
      if (v === 'free' && st.layout !== 'free') toFreeLayout()
      else st.layout = v
    }))),
    h('p', { class: 'muted', style: 'font-size:12px;margin:4px 0 10px', text: st.layout === 'free'
      ? 'Drag elements anywhere, resize from the violet corner, nudge with arrow keys. Elements snap to the centre lines.'
      : 'Elements sit in a neat column. Drag any element to switch to free placement.' }),
    st.layout === 'free' ? h('div', { class: 'row', style: 'gap:6px;margin-bottom:12px' },
      h('button', { class: 'mini', title: 'Centre every element horizontally', onclick: () => update(() => {
        for (const w of cfg.widgets) w.cx = 50
      }) }, 'Center all'),
      h('button', { class: 'mini', title: 'Put everything back in a tidy column', onclick: () => update(() => { st.layout = 'stack' }) }, 'Tidy column')) : null)

  const presets = h('section', {}, h('h3', { text: 'Presets' }), h('div', { class: 'presets' }, PRESETS.map((p) =>
    // a preset only changes the *look*; layout, positions, size, spacing and background image stay
    h('button', { class: 'preset', onclick: () => update(() => {
      cfg.style = { ...cfg.style, bg: '', fg: '', accent: '', card: '', font: 'theme', customFont: '', radius: -1, border: -1, shadow: true, ...p.style }
    }) },
      h('span', { class: 'swatch', style: `background:${p.style.bg || tv['--bg']};border-color:${p.style.fg || tv['--fg']};box-shadow:inset -6px 0 0 ${p.style.accent || tv['--accent']}` }), p.name))))

  const elements = h('section', {}, h('h3', { text: 'Elements' }), cfg.widgets.map((w, i) => {
    const t = TYPES[w.type]
    return h('div', { class: `wl ${openWidget === w.id ? 'open' : ''} ${w.hidden ? 'dim' : ''}`, 'data-id': w.id },
      h('div', { class: 'wl-row' },
        h('span', { class: 'wl-name', text: t.name, onclick: () => { openWidget = openWidget === w.id ? null : w.id; render(); renderPanel() } }),
        h('button', { title: 'Move up', disabled: i === 0, onclick: () => move(w.id, -1) }, '↑'),
        h('button', { title: 'Move down', disabled: i === cfg.widgets.length - 1, onclick: () => move(w.id, 1) }, '↓'),
        h('button', { title: w.hidden ? 'Show' : 'Hide', onclick: () => update(() => { w.hidden = !w.hidden }) }, w.hidden ? 'Show' : 'Hide'),
        h('button', { class: 'danger', title: 'Remove', onclick: () => removeWidget(w.id) }, '✕')),
      widgetOptions(w))
  }), h('h3', { text: 'Add', style: 'margin-top:16px' }), h('div', { class: 'add-grid' },
    Object.entries(TYPES).map(([type, t]) => h('button', { onclick: () => addWidget(type) }, '+ ' + t.name))))

  const colours = h('section', {}, h('h3', { text: 'Colours' }),
    row('Background', ...colorPick('bg')), row('Text & lines', ...colorPick('fg')),
    row('Accent', ...colorPick('accent')), row('Cards & search box', ...colorPick('card')))

  const image = h('section', {}, h('h3', { text: 'Background image' }),
    h('div', { class: 'row', style: 'margin-bottom:10px' },
      h('button', { onclick: async () => {
        try { if (await call('home.pickBackground')) update(() => { st.image = true; cfg._bgv = Date.now() }) } catch (e) { alert(String(e.message || e).replace(/^.*Error: /, '')) }
      } }, st.image ? 'Change image…' : 'Choose image…'),
      st.image ? h('button', { class: 'danger', onclick: async () => { await call('home.clearBackground'); update(() => { st.image = false }) } }, 'Remove') : null),
    st.image ? row('Dim', ...range(0, 90, st.imageDim, (v) => { st.imageDim = v; applyStyle() }, '%')) : null,
    st.image ? row('Blur', ...range(0, 40, st.imageBlur, (v) => { st.imageBlur = v; applyStyle() }, 'px')) : null)

  // font picker: every option previews itself
  const fontGrid = h('div', { class: 'font-grid' }, Object.entries(FONTS).map(([k, [n, stack]]) =>
    h('button', { class: 'font-opt' + (st.font === k ? ' on' : ''), style: stack ? `font-family:${stack}` : '', title: n,
      onclick: () => update(() => { st.font = k }) }, h('b', { text: 'Aa' }), h('span', { text: n }))))
  const custom = h('input', { type: 'text', placeholder: 'Any font on your Mac, e.g. Menlo', value: st.customFont || '' })
  custom.onchange = () => update(() => {
    const v = custom.value.replace(/[^\w \-.]/g, '').trim().slice(0, 60)
    st.customFont = v
    st.font = v ? 'custom' : 'theme'
  })
  const shadow = h('input', { type: 'checkbox' }); shadow.checked = st.shadow
  shadow.onchange = () => update(() => { st.shadow = shadow.checked })
  const motion = h('input', { type: 'checkbox' }); motion.checked = st.motion
  motion.onchange = () => update(() => { st.motion = motion.checked })
  const style = h('section', {}, h('h3', { text: 'Style' }),
    h('label', { class: 'tag', text: 'Font' }), fontGrid,
    h('div', { style: 'margin:8px 0 14px' }, h('label', { class: 'tag', text: 'Or type a font name' }), custom),
    row('Corners', ...range(0, 40, st.radius < 0 ? 0 : st.radius, (v) => { st.radius = v; applyStyle() }, 'px'), h('button', { class: 'mini', title: 'Use theme', onclick: () => update(() => { st.radius = -1 }) }, '↺')),
    row('Lines', ...range(0, 8, st.border < 0 ? 2 : st.border, (v) => { st.border = v; applyStyle() }, 'px'), h('button', { class: 'mini', title: 'Use theme', onclick: () => update(() => { st.border = -1 }) }, '↺')),
    row('Text size', ...range(70, 150, st.scale, (v) => { st.scale = v; applyStyle() }, '%')),
    row('Spacing', ...range(0, 120, st.gap, (v) => { st.gap = v; applyStyle() }, 'px')),
    row('Position', seg([['center', 'Middle'], ['top', 'Top']], st.align, (v) => update(() => { st.align = v }))),
    row('Width', seg([['narrow', 'S'], ['normal', 'M'], ['wide', 'L'], ['full', 'Full']], st.width, (v) => update(() => { st.width = v }))),
    row('Shadows', h('label', { class: 'toggle' }, shadow, h('span'))),
    row('Animations', h('label', { class: 'toggle' }, motion, h('span'))))

  const reset = h('section', { style: 'border:0' }, h('button', { class: 'danger', onclick: async () => {
    if (!confirm('Reset the home page to the default layout and style?')) return
    await call('home.clearBackground'); await call('home.reset')
    cfg = DEFAULT_HOME(); openWidget = null; render(); renderPanel(); save()
  } }, 'Reset home page'))

  panel.replaceChildren(head, layout, presets, elements, colours, image, style, reset)
  panel.scrollTop = scroll
}

function setEditing(on) {
  editing = on
  document.body.classList.toggle('editing', on)
  document.body.classList.remove('panel-min')
  if (!on) { openWidget = null; if (location.hash === '#customize') history.replaceState(null, '', location.pathname) }
  render()
  if (on) renderPanel()
}
$('#customize').onclick = () => (editing ? document.body.classList.remove('panel-min') : setEditing(true))
addEventListener('keydown', (e) => { if (e.key === 'Escape' && editing) setEditing(false) })
addEventListener('hashchange', () => { if (location.hash === '#customize' && cfg && !editing) setEditing(true) })

// ── boot ───────────────────────────────────────
ready.then(async (r) => {
  info = r.info
  settings = r.settings
  const [home, st, sites, bms, ic] = await Promise.all([call('home.get'), call('stats'), call('topSites'), call('bookmarks.get'), call('favicons.map')])
  stats = st
  icons = ic || {}
  topSites = sites
  const flat = []
  const walk = (n) => { if (n.type === 'url') flat.push({ title: n.title, url: n.url, icon: iconFor(n.url) }); else (n.children || []).forEach(walk) }
  walk(bms.bar); walk(bms.other)
  bookmarksFlat = flat
  cfg = home && Array.isArray(home.widgets) ? home : DEFAULT_HOME()
  cfg.style = { ...DEFAULT_STYLE, ...(cfg.style || {}) }
  cfg._bgv = Date.now()
  if (cfg.style.layout === 'free' && cfg.widgets.some((w) => typeof w.cx !== 'number')) { cfg.widgets.forEach(centreOf); save() }
  document.title = 'New tab'
  render()
  if (location.hash === '#customize') setEditing(true)
})
