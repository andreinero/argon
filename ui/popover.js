// Extensions panel, drawn in the browser's own style.
// Lives in its own transparent view on top of the page; main.js positions it.
const A = window.argon
const $ = (id) => document.getElementById(id)
const setTheme = (t) => { $('theme').href = `../themes/${t}.css` }
setTheme(new URLSearchParams(location.search).get('theme') || 'brutal')
A.on('theme', setTheme)

const PIN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="square"><path d="M9 3h6l-1 6 4 3v2H6v-2l4-3z"/><path d="M12 14v7"/></svg>'
const PIN_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="square"><path d="M9 3h6l-1 6 4 3v2H6v-2l4-3z"/><path d="M12 14v7M3 3l18 18"/></svg>'
const DOTS = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="10.5" width="3.5" height="3.5"/><rect x="10.25" y="10.5" width="3.5" height="3.5"/><rect x="16.5" y="10.5" width="3.5" height="3.5"/></svg>'

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e }

function render(p) {
  if (p.fresh) { $('box').classList.remove('in'); void $('box').offsetWidth; $('box').classList.add('in') }
  if (p.kind === 'boost') return renderBoost(p)
  if (p.kind === 'translate') return renderTranslate(p)
  picking = null
  renderExtensions(p)
}

function renderExtensions({ items, focusId }) {
  $('title').textContent = 'Extensions'
  $('list').className = ''
  $('foot').replaceChildren(btn('Manage', () => A.send('pop', 'manage')), btn('Get more', () => A.send('pop', 'store')))
  $('count').textContent = items.length ? `${items.length} installed` : ''
  const list = $('list')
  if (!items.length) {
    list.replaceChildren(el('div', 'empty', 'No extensions yet. Get some from the Chrome Web Store.'))
    return
  }
  list.replaceChildren(...items.flatMap((it) => {
    const row = el('div', 'row' + (it.hidden ? ' dim' : '') + (it.id === focusId ? ' focus' : ''))
    const ico = el('span', 'ico')
    if (it.icon) { const img = new Image(); img.src = it.icon; img.alt = ''; ico.append(img) }
    else ico.append(el('b', '', (it.name[0] || '?').toUpperCase()))
    const name = el('span', 'name')
    name.append(el('span', '', it.name))
    if (it.hidden) name.append(el('small', '', 'hidden from toolbar'))
    else if (!it.hasAction) name.append(el('small', '', 'runs on pages · no button'))
    name.title = it.hasAction ? `Open ${it.name}` : it.name
    name.onclick = () => it.hasAction && A.send('pop', 'open', it.id)

    const pin = el('button', 'btn' + (it.hasAction && !it.hidden ? ' on' : ''))
    pin.innerHTML = it.hidden ? PIN_OFF : PIN
    pin.title = !it.hasAction ? 'This extension has no toolbar button' : it.hidden ? 'Show in toolbar' : 'Hide from toolbar'
    pin.disabled = !it.hasAction
    if (!it.hasAction) pin.style.opacity = '.25'
    pin.onclick = () => A.send('pop', 'pin', it.id, !it.hidden)

    const dots = el('button', 'btn')
    dots.innerHTML = DOTS
    dots.title = 'More'
    const more = el('div', 'more' + (it.id === focusId ? ' open' : ''))
    if (it.options) { const o = el('button', 'chipbtn', 'Options'); o.onclick = () => A.send('pop', 'options', it.id); more.append(o) }
    const rm = el('button', 'chipbtn danger', 'Remove'); rm.onclick = () => A.send('pop', 'uninstall', it.id); more.append(rm)
    dots.onclick = () => more.classList.toggle('open')

    row.append(ico, name, pin, dots)
    return [row, more]
  }))
}

A.on('popover', render)

function btn(text, onclick, cls = '') { const b = el('button', cls, text); b.onclick = onclick; return b }

// ─── Boost panel ────────────────────────────────
const FONT_STACKS = {
  sans: '-apple-system, sans-serif', helvetica: '"Helvetica Neue", Helvetica, sans-serif', mono: 'ui-monospace, Menlo, monospace',
  rounded: 'ui-rounded, system-ui, sans-serif', serif: '"New York", ui-serif, Georgia, serif', futura: 'Futura, sans-serif',
  avenir: '"Avenir Next", Avenir, sans-serif', georgia: 'Georgia, serif', typewriter: '"American Typewriter", monospace',
  chalkboard: '"Chalkboard SE", cursive',
}
const FONT_NAMES = { sans: 'System', helvetica: 'Helvetica', mono: 'Mono', rounded: 'Rounded', serif: 'New York', futura: 'Futura', avenir: 'Avenir', georgia: 'Georgia', typewriter: 'Typewriter', chalkboard: 'Chalk' }

let liveTimer = null
const set = (key, value, delay = 0) => {
  clearTimeout(liveTimer)
  if (!delay) return A.send('pop', 'boost-set', key, value)
  liveTimer = setTimeout(() => A.send('pop', 'boost-set', key, value), delay)
}
function toggleRow(label, checked, onchange) {
  const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = !!checked
  cb.onchange = () => onchange(cb.checked)
  const sw = el('span', 'sw'); sw.append(cb, el('span'))
  const row = el('div', 'brow'); row.append(el('label', '', label), sw)
  return row
}
function sliderRow(label, id, min, max, value, unit, key) {
  const r = document.createElement('input'); r.type = 'range'; r.min = min; r.max = max; r.value = value; if (id) r.id = id
  const v = el('span', 'val', value + unit)
  r.oninput = () => { v.textContent = r.value + unit; set(key, +r.value, 50) }
  const row = el('div', 'brow'); row.append(el('label', '', label), r, v)
  return row
}
function section(title, ...kids) { const s = el('div', 'bsec'); s.append(el('h2', '', title), ...kids.filter(Boolean)); return s }

function renderBoost({ host, boost: b, fonts }) {
  $('title').textContent = 'Boost'
  $('count').textContent = host.replace(/^www\./, '')
  const list = $('list')
  list.className = 'boost'
  const keep = list.scrollTop

  const master = el('div', 'bmaster')
  const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = !!b.on
  cb.onchange = () => set('on', cb.checked)
  const sw = el('span', 'sw'); sw.append(cb, el('span'))
  master.append(el('b', '', b.on ? 'Boost is on for this site' : 'Restyle this site'), sw)

  const colour = section('Colour',
    toggleRow('Dark mode', b.dark, (v) => set('dark', v)),
    sliderRow('Tint', 'hue', 0, 360, b.hue || 0, '°', 'hue'),
    sliderRow('Saturation', null, 0, 200, b.sat ?? 100, '%', 'sat'),
    sliderRow('Brightness', null, 50, 150, b.bright ?? 100, '%', 'bright'))

  const grid = el('div', 'fonts')
  const opts = [['', 'Site'], ...fonts.map((f) => [f, FONT_NAMES[f] || f])]
  for (const [k, name] of opts) {
    const bt = el('button', (b.font || '') === k ? 'on' : '')
    bt.style.fontFamily = FONT_STACKS[k] || ''
    bt.append('Aa', el('small', '', name))
    bt.onclick = () => set('font', k)
    grid.append(bt)
  }
  const custom = document.createElement('input')
  custom.type = 'text'; custom.placeholder = 'Or type any font name…'; custom.value = b.customFont || ''
  custom.style.cssText = 'width:100%;margin-top:6px;padding:6px 8px;font:12px var(--font);color:var(--fg);background:var(--omni-bg);border:var(--border) solid var(--line);border-radius:var(--radius);box-sizing:border-box'
  custom.onchange = () => { A.send('pop', 'boost-set', 'customFont', custom.value); A.send('pop', 'boost-set', 'font', custom.value.trim() ? 'custom' : '') }
  const font = section('Font', grid, custom)

  const zapBtn = btn('⚡ Zap an element', () => A.send('pop', 'boost-zap'), 'chipbtn')
  const zaps = el('div', 'zaps')
  for (const z of b.zaps || []) {
    const row = el('div', 'zap'); const x = btn('✕', () => A.send('pop', 'boost-unzap', z)); x.title = 'Bring it back'
    row.append(el('span', '', z), x); row.title = z
    zaps.append(row)
  }
  const zap = section('Zap', el('div', 'muted', 'Click any part of the page to hide it for good.'), el('div', 'brow'), zapBtn, (b.zaps || []).length ? zaps : null)
  zap.querySelector('.muted').style.cssText = 'font-size:12px;margin-bottom:8px'

  const ta = document.createElement('textarea')
  ta.placeholder = '/* your own CSS for this site */'
  ta.value = b.css || ''
  ta.oninput = () => set('css', ta.value, 400)
  const css = section('Custom CSS', ta)

  list.replaceChildren(master, colour, font, zap, css)
  list.scrollTop = keep
  $('foot').replaceChildren(btn('Reset site', () => A.send('pop', 'boost-reset')), btn('Done', () => A.send('pop', 'close')))
}
// ─── Translate panel ────────────────────────────
let picking = null, pickFilter = '' // the language list that's open ('from' | 'to'), kept open through progress updates
function renderTranslate(p) {
  if (p.fresh) { picking = null; pickFilter = '' }
  $('title').textContent = 'Translate'
  $('count').textContent = p.host || ''
  const list = $('list')
  list.className = 'boost'
  const name = (c) => (p.langs.find(([k]) => k === c) || [c, c])[1]
  const mb = (n) => `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`
  const bar = (f) => { const b = el('div', 'tbar'), i = el('i'); i.style.width = `${Math.max(2, Math.min(100, Math.round(f * 100)))}%`; b.append(i); return b }

  const status = el('div', 'tstatus')
  if (p.state === 'loading') {
    status.append(el('b', '', p.size ? `Downloading ${name(p.from)} → ${name(p.to)}` : 'Getting ready…'))
    if (p.size) status.append(el('span', '', `${mb(p.got)} of ${mb(p.size)} · only the first time`), bar(p.got / p.size))
  } else if (p.state === 'busy') {
    status.append(el('b', '', `Translating to ${name(p.to)}…`))
    if (p.total) status.append(bar(p.done / p.total))
  } else if (p.state === 'on') status.append(el('b', '', `Translated from ${name(p.from)}`))
  else if (p.state === 'error') status.append(el('b', 'warn', 'Couldn’t translate this page'), el('span', '', p.error || ''))
  else status.append(el('b', '', p.from ? `This page is in ${name(p.from)}` : 'Which language is this page in?'))

  const chip = (which, value, placeholder) => {
    const b = el('button', 'tchip' + (picking === which ? ' open' : ''), value ? name(value) : placeholder)
    b.title = which === 'from' ? 'The page’s language' : 'Translate into'
    b.onclick = () => { picking = picking === which ? null : which; pickFilter = ''; renderTranslate({ ...p, fresh: false }) }
    return b
  }
  const pair = el('div', 'tpair')
  pair.append(chip('from', p.from, 'Pick…'), el('span', 'tarrow', '→'), chip('to', p.to, 'Pick…'))

  let picker = null
  if (picking) {
    picker = el('div', 'tpicker')
    const q = document.createElement('input')
    q.type = 'text'; q.placeholder = 'Find a language'; q.value = pickFilter
    const items = el('div', 'titems')
    const cur = picking === 'from' ? p.from : p.to
    const draw = () => {
      const f = pickFilter.trim().toLowerCase()
      items.replaceChildren(...p.langs.filter(([k, n]) => !f || n.toLowerCase().includes(f) || k.toLowerCase() === f).map(([k, n]) => {
        const b = el('button', k === cur ? 'on' : '', n)
        b.onclick = () => { const w = picking; picking = null; A.send('pop', w === 'from' ? 'tr-from' : 'tr-to', k) }
        return b
      }))
    }
    q.oninput = () => { pickFilter = q.value; draw() }
    q.onkeydown = (e) => { if (e.key === 'Enter') items.querySelector('button')?.click(); if (e.key === 'Escape') { e.stopPropagation(); picking = null; renderTranslate({ ...p, fresh: false }) } }
    draw()
    picker.append(q, items)
    requestAnimationFrame(() => q.focus())
  }

  let go
  if (p.state === 'off') { go = btn(`Translate to ${name(p.to)}`, () => A.send('pop', 'tr-go'), 'tgo'); go.disabled = !p.from || p.from === p.to }
  else if (p.state === 'error') go = btn('Try again', () => A.send('pop', 'tr-retry'), 'tgo')
  else go = btn(p.state === 'loading' ? 'Cancel' : 'Show original', () => A.send('pop', 'tr-original'), 'tgo')

  const main = el('div', 'bsec')
  main.append(status, pair)
  if (picker) main.append(picker)
  main.append(go)
  const opts = section('Next time',
    p.from ? toggleRow(`Always translate ${name(p.from)}`, p.always, (v) => A.send('pop', 'tr-always', v)) : null,
    p.from ? toggleRow(`Never offer for ${name(p.from)}`, p.never, (v) => A.send('pop', 'tr-never', v)) : null,
    p.host ? toggleRow(`Never offer on ${p.host}`, p.neverSite, (v) => A.send('pop', 'tr-site', v)) : null)
  const note = el('div', 'tnote', 'Translated on this computer. The page’s text never leaves it.')
  list.replaceChildren(main, opts, note)
  $('foot').replaceChildren(btn('Language settings', () => A.send('pop', 'tr-settings')), btn('Done', () => A.send('pop', 'close')))
}
addEventListener('keydown', (e) => { if (e.key === 'Escape') A.send('pop', 'close') })
// tell main how tall we are so the view fits exactly
// (+10px for the offset shadow; body itself is always full-height, so measure the box)
new ResizeObserver(() => A.send('pop', 'size', Math.ceil($('box').getBoundingClientRect().height) + 10)).observe($('box'))
