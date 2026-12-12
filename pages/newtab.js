// ─────────────────────────────────────────────────────────────
//  Customizable home page. Layout + style live in settings.home
//  (on this computer only). Press "Customize" to edit.
// ─────────────────────────────────────────────────────────────
const uid = () => Math.random().toString(36).slice(2, 9)

const DEFAULT_STYLE = {
  bg: '', fg: '', accent: '', card: '', image: false, art: '', bgFile: '', imageDim: 25, imageBlur: 0,
  font: 'theme', align: 'center', width: 'normal', radius: -1, border: -1,
  shadow: true, scale: 100, gap: 36, motion: true, layout: 'stack',
}
// ── search suggestions for the home page search box (same list as the address bar) ──
const ICONS = {
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/></svg>',
  history: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  bookmark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="M6.5 3.5h11v17l-5.5-4-5.5 4z"/></svg>',
  go: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h13M13 6l6 6-6 6"/></svg>',
}
function attachSuggestions(form, input) {
  const list = h('ul', { class: 'sugg', hidden: true, role: 'listbox' })
  form.append(list)
  let local = [], remote = [], items = [], sel = -1, typed = '', timer = null, seq = 0
  const merge = () => {
    const [first, ...rest] = local
    if (!first) return []
    const seen = new Set([first.url])
    const pick = (arr, n) => arr.filter((x) => !seen.has(x.url) && seen.add(x.url)).slice(0, n)
    const sugg = pick(remote, 6)
    return [first, ...sugg, ...pick(rest.filter((x) => x.type !== 'search'), sugg.length ? 3 : 7)].slice(0, 9)
  }
  const close = () => { list.hidden = true; items = []; sel = -1; form.closest('.w')?.classList.remove('sugg-open') }
  const draw = () => {
    if (!items.length || document.body.classList.contains('editing')) return close()
    list.replaceChildren(...items.map((it, i) => {
      const t = h('span', { class: 't' })
      const q = typed.trim()
      if ((it.type === 'suggest') && q && it.title.toLowerCase().startsWith(q.toLowerCase())) t.append(it.title.slice(0, q.length), h('b', { text: it.title.slice(q.length) }))
      else t.textContent = it.type === 'search' ? q : it.title
      const k = h('span', { class: 'k' }); k.innerHTML = ICONS[it.type === 'suggest' ? 'search' : it.type] || ICONS.search
      const li = h('li', { class: i === sel ? 'sel' : '', role: 'option' }, k, t)
      if (it.type === 'bookmark' || it.type === 'history') li.append(h('span', { class: 'u', text: it.url.replace(/^https?:\/\/(www\.)?/, '') }))
      li.onmousedown = (e) => { e.preventDefault(); go(it) }
      li.onmousemove = () => { if (sel !== i) { sel = i; list.querySelectorAll('li').forEach((x, j) => x.classList.toggle('sel', j === i)) } }
      return li
    }))
    list.hidden = false
    form.closest('.w')?.classList.add('sugg-open')
  }
  const go = (it) => { close(); call('navigate', it.url) }
  input.addEventListener('input', async () => {
    typed = input.value
    const t = typed, my = ++seq
    if (!t.trim()) { local = []; remote = []; return close() }
    remote = remote.filter((r) => r.title.toLowerCase().startsWith(t.trim().toLowerCase()))
    local = await call('suggest.local', t)
    if (my !== seq) return
    items = merge(); sel = 0; draw()
    clearTimeout(timer)
    timer = setTimeout(async () => {
      const got = await call('suggest.remote', t).catch(() => [])
      if (my !== seq || input.value !== t) return
      remote = got
      const before = items[sel]?.url
      items = merge(); sel = Math.max(0, items.findIndex((x) => x.url === before)); draw()
    }, 60)
  })
  input.addEventListener('keydown', (e) => {
    if (list.hidden || !items.length) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
      const it = items[sel]
      input.value = it.type === 'search' ? typed : it.type === 'suggest' ? it.title : it.url
      draw()
    } else if (e.key === 'Enter') {
      e.preventDefault(); go(items[sel] || items[0])
    } else if (e.key === 'Escape') {
      input.value = typed; close()
    }
  })
  input.addEventListener('blur', () => setTimeout(close, 120))
  input.addEventListener('focus', () => { if (input.value.trim() && local.length) { items = merge(); sel = 0; draw() } })
}

// ── greeting: depends on the time of day, the day of the week and the date ──
// Each message is [words, punctuation, noName?] so a name can go in between: "Still up, Sam?"
const GREETINGS = {
  late: [['Still up', '?'], ['Burning the midnight oil', '.'], ['The night owl shift', '.'], ['Quiet hours', '.'], ['Can’t sleep', '?']],
  morning: [['Good morning', '.'], ['Morning', '!'], ['Rise and shine', '.'], ['Coffee first, then the web', '.', true], ['Fresh start', '.']],
  afternoon: [['Good afternoon', '.'], ['Hope the day’s going well', '.'], ['Afternoon', '!'], ['Keep going', '.'], ['Halfway there', '.']],
  evening: [['Good evening', '.'], ['Evening', '!'], ['Time to unwind', '.'], ['Wrapping up the day', '?'], ['Nice to see you', '.']],
  night: [['Good night', '.'], ['Almost bedtime', '.'], ['One last tab', '?'], ['Winding down', '?']],
}
const periodOf = (hr) => hr < 5 ? 'late' : hr < 12 ? 'morning' : hr < 17 ? 'afternoon' : hr < 22 ? 'evening' : 'night'
function greetingExtras(d) {
  const day = d.getDay(), m = d.getMonth() + 1, date = d.getDate(), period = periodOf(d.getHours())
  if (m === 1 && date === 1) return [['Happy New Year', '!']]
  if (m === 12 && date === 31) return [['Last day of the year', '.'], ['See you in the new year', '!']]
  if (m === 12 && (date === 24 || date === 25 || date === 26)) return [['Merry Christmas', '!'], ['Happy holidays', '!']]
  if (m === 2 && date === 14) return [['Happy Valentine’s Day', '.']]
  if (m === 10 && date === 31) return [['Happy Halloween', '!']]
  const out = []
  if (m === 12 && date < 24) out.push(['Cozy December', '.'], [`${24 - date} day${24 - date === 1 ? '' : 's'} to Christmas Eve`, '.', true])
  if (day === 1 && period === 'morning') out.push(['New week, clean slate', '.'], ['Happy Monday', '.'])
  if (day === 5 && period !== 'morning') out.push(['Happy Friday', '!'], ['Weekend’s almost here', '.'])
  if (day === 6 || day === 0) out.push([`Happy ${day === 6 ? 'Saturday' : 'Sunday'}`, '!'], ['Enjoy your weekend', '.'])
  return out
}
let greetingPick = {}
const greetingKey = () => { const d = new Date(); return d.toDateString() + '|' + periodOf(d.getHours()) }
function greetingText(w) {
  if (!w.timeBased) return w.text || 'Hello.'
  const d = new Date(), name = (w.text || '').trim()
  const period = periodOf(d.getHours())
  let msg = GREETINGS[period][0]
  const key = greetingKey()
  if (w.varied !== false && greetingPick.key === key && greetingPick.named === !!name) msg = greetingPick.msg // same wording until the period changes
  else if (w.varied !== false) {
    // usually a time-of-day greeting; about one in three uses the day or date instead
    const extras = greetingExtras(d)
    let pool = extras.length && (Math.random() < 0.4 || extras.length === 1 && /New Year|Christmas|Halloween|Valentine/.test(extras[0][0])) ? extras : GREETINGS[period]
    // never the same wording twice in a row (remembered across new tabs, on this computer only)
    let last = ''
    try { last = localStorage.getItem('argon-last-greeting') || '' } catch {}
    // with a name set, only wordings that can greet you by name ("16 days to Christmas Eve" can't)
    const named = name ? pool.filter((m) => !m[2]) : pool
    if (named.length) pool = named
    const fresh = pool.filter((m) => m[0] !== last)
    msg = (fresh.length ? fresh : pool)[Math.floor(Math.random() * (fresh.length || pool.length))]
    try { localStorage.setItem('argon-last-greeting', msg[0]) } catch {}
    greetingPick = { key, msg, named: !!name }
  }
  return `${msg[0]}${name && !msg[2] ? ', ' + name : ''}${msg[1]}`
}

// ── the greeting types itself, now and then with a typo it corrects ──
let greetTyped = ''
const canAnimate = () => !editing && cfg?.style?.motion !== false && !matchMedia('(prefers-reduced-motion: reduce)').matches
const NEAR = { q: 'wa', w: 'qeas', e: 'wrds', r: 'etdf', t: 'ryfg', y: 'tugh', u: 'yihj', i: 'uojk', o: 'ipkl', p: 'ol', a: 'qsz', s: 'adwxz', d: 'sfecx', f: 'dgrvc', g: 'fhtbv', h: 'gjybn', j: 'hkunm', k: 'jlim', l: 'ko', z: 'asx', x: 'zsdc', c: 'xdfv', v: 'cfgb', b: 'vghn', n: 'bhjm', m: 'njk' }
const rnd = (a, b) => a + Math.random() * (b - a)
function showGreeting(el, text) {
  el.setAttribute('aria-label', text)
  el.replaceChildren(h('span', { class: 'g-box' }, h('span', { class: 'g-size', text }), h('span', { class: 'g-type', 'aria-hidden': 'true', text })))
}
// a typing plan: ['t', char] types, ['b'] deletes one, ['p', ms] pauses
function typingPlan(text) {
  const ch = [...text], ops = []
  const letterIdx = ch.map((c, i) => (i > 1 && NEAR[c.toLowerCase()] ? i : -1)).filter((i) => i > 0)
  const typos = new Set()
  if (letterIdx.length && Math.random() < 0.42) typos.add(letterIdx[Math.floor(Math.random() * letterIdx.length)])
  for (let i = 0; i < ch.length; i++) {
    if (typos.has(i)) {
      const c = ch[i], near = NEAR[c.toLowerCase()]
      const swap = Math.random() < 0.3 && /[a-z]/i.test(ch[i + 1] || '')
      if (swap) { // two letters the wrong way round
        ops.push(['t', ch[i + 1]], ['t', c], ['p', rnd(110, 220)], ['b'], ['b'])
      } else { // a neighbouring key, noticed after 0–2 more letters
        let wrong = near[Math.floor(Math.random() * near.length)]
        if (c !== c.toLowerCase()) wrong = wrong.toUpperCase()
        const extra = Math.min(Math.floor(rnd(0, 3)), ch.length - i - 1)
        ops.push(['t', wrong]); for (let k = 1; k <= extra; k++) ops.push(['t', ch[i + k]])
        ops.push(['p', rnd(110, 220)]); for (let k = 0; k <= extra; k++) ops.push(['b'])
      }
      ops.push(['p', rnd(25, 60)])
    }
    ops.push(['t', ch[i]])
    if (/[.,!?]/.test(ch[i]) && i < ch.length - 1) ops.push(['p', rnd(120, 260)])
  }
  return ops
}
async function typeGreeting(el, text, { eraseFirst = false } = {}) {
  const run = (el._run = (el._run || 0) + 1)
  const alive = () => el.isConnected && el._run === run
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  el.setAttribute('aria-label', text)
  const caret = h('span', { class: 'g-caret typing', 'aria-hidden': 'true' })
  const typed = document.createTextNode('')
  if (eraseFirst && el.querySelector('.g-type')) {
    const old = el.querySelector('.g-type')
    const keep = document.createTextNode(old.textContent)
    old.replaceChildren(keep, caret)
    while (keep.data.length && alive()) { keep.data = keep.data.slice(0, -1); await wait(rnd(22, 40)) }
    if (!alive()) return
    await wait(220)
  }
  const sizer = h('span', { class: 'g-size', text })
  const line = h('span', { class: 'g-type', 'aria-hidden': 'true' }, typed, caret)
  el.replaceChildren(h('span', { class: 'g-box' }, sizer, line))
  // start once the tab is actually on screen (new tabs can open in the background)
  if (document.visibilityState !== 'visible') await new Promise((r) => document.addEventListener('visibilitychange', function f() { if (document.visibilityState === 'visible') { document.removeEventListener('visibilitychange', f); r() } }))
  try { await document.fonts.ready } catch {}
  await wait(eraseFirst ? 0 : 280)
  for (const [op, arg] of typingPlan(text)) {
    if (!alive()) return
    if (op === 't') { typed.data += arg; await wait(arg === ' ' ? rnd(30, 70) : rnd(45, 115)) }
    else if (op === 'b') { typed.data = typed.data.slice(0, -1); await wait(rnd(28, 45)) }
    else await wait(arg)
  }
  if (!alive()) return
  typed.data = text // whatever happened, end on the exact text
  caret.classList.remove('typing') // blink a few times, then fade away
  await wait(2600)
  if (alive()) caret.classList.add('gone')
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
  greeting: { name: 'Greeting', opts: [['timeBased', 'bool', '“Good morning…”'], ['varied', 'bool', 'Vary the wording'], ['text', 'text', 'Text / your name'], ['size', 'size', 'Size'], ['align', 'align', 'Align']], def: { timeBased: true, varied: true, text: '', size: 'm', align: 'center' } },
  stats: { name: 'Privacy stats', opts: [['blocked', 'bool', 'Ads blocked'], ['data', 'bool', 'Data collected'], ['telemetry', 'bool', 'Telemetry'], ['size', 'size', 'Size']], def: { blocked: true, data: true, telemetry: true, size: 'm' } },
  topsites: { name: 'Most visited', opts: [['label', 'text', 'Heading'], ['count', 'num', 'How many', 2, 24], ['view', 'view', 'Look'], ['size', 'size', 'Size']], def: { count: 8, view: 'tiles', size: 'm', label: '' } },
  bookmarks: { name: 'Bookmarks', opts: [['label', 'text', 'Heading'], ['count', 'num', 'How many', 2, 48], ['view', 'view', 'Look'], ['size', 'size', 'Size']], def: { count: 12, view: 'icons', size: 'm', label: 'Bookmarks' } },
  links: { name: 'My links', opts: [['label', 'text', 'Heading'], ['items', 'links', 'Links'], ['view', 'view', 'Look'], ['size', 'size', 'Size']], def: { items: [], view: 'tiles', size: 'm', label: '' } },
  note: { name: 'Note', opts: [['label', 'text', 'Heading'], ['size', 'size', 'Size']], def: { text: '', size: 'm', label: '' } },
  divider: { name: 'Divider line', opts: [], def: {} },
  weather: { name: 'Weather', opts: [['place', 'text', 'City'], ['units', 'choice', 'Units', [['c', '°C'], ['f', '°F']]], ['days', 'bool', 'Next days'], ['size', 'size', 'Size']], def: { place: '', units: 'c', days: true, size: 'm' } },
  calendar: { name: 'Calendar', opts: [['weekStart', 'choice', 'Week starts', [['mon', 'Monday'], ['sun', 'Sunday']]], ['size', 'size', 'Size']], def: { weekStart: 'mon', size: 'm' } },
  news: { name: 'News', opts: [['feed', 'choice', 'Source', [['tagesschau', 'Tagesschau'], ['spiegel', 'Spiegel'], ['heise', 'heise online'], ['bbc', 'BBC News'], ['verge', 'The Verge'], ['ars', 'Ars Technica'], ['hn', 'Hacker News'], ['custom', 'Your own feed…']]], ['customFeed', 'text', 'Own feed (RSS address)'], ['count', 'num', 'Headlines', 3, 12], ['size', 'size', 'Size']], def: { feed: 'tagesschau', customFeed: '', count: 5, size: 'm' } },
  todo: { name: 'To-do list', opts: [['label', 'text', 'Heading'], ['size', 'size', 'Size']], def: { label: 'To do', list: '', size: 'm' } },
  timer: { name: 'Timer', opts: [['minutes', 'num', 'Default minutes', 1, 90], ['size', 'size', 'Size']], def: { minutes: 25, size: 'm' } },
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
let saveTimer = 0, page = { id: '', name: '', canUndo: false, profiles: [] } // the profile this tab shows
const saveNow = async () => {
  if (!saveTimer) return
  clearTimeout(saveTimer); saveTimer = 0
  // keep editing the same object – the panel's controls hold references to it
  try { await call('home.save', cfg, page.id) } catch (e) { console.error(e) }
}
function save() {
  page.own = undefined // changed by hand: from now on this page counts as yours
  clearTimeout(saveTimer)
  saveTimer = setTimeout(saveNow, 250)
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
  setVar('--muted', st.fg && `color-mix(in srgb, ${st.fg} ${st.image && st.art ? 80 : 58}%, ${st.bg || 'transparent'})`)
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
  fitStage()
  $('#home').style.zoom = free ? '' : st.scale / 100
  r.setProperty('--wz', free ? st.scale / 100 : 1)
  const bg = $('#bgimg')
  if (st.image) {
    bg.style.backgroundImage = st.art ? `url("/assets/home/${st.art}.jpg")` : `url("/user-bg?f=${st.bgFile || ''}&v=${cfg._bgv || 0}")`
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

// ── helpers for the widgets ──
const cleanErr = (e) => String(e?.message || e).replace(/^Error invoking remote method 'page': (Error: )?/, '')
const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'now' : m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) }
// a city guessed from your Mac's time zone (Europe/Berlin → Berlin), so weather works before you set one
const tzCity = () => { try { const z = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; return z.includes('/') ? z.split('/').pop().replace(/_/g, ' ') : '' } catch { return '' } }
// WMO weather codes → icon + words
function wmo(code, day) {
  if (code === 0) return [day ? 'sun' : 'moon', 'Clear']
  if (code <= 2) return [day ? 'partly' : 'moon', code === 1 ? 'Mostly clear' : 'Partly cloudy']
  if (code === 3) return ['cloud', 'Overcast']
  if (code === 45 || code === 48) return ['fog', 'Fog']
  if (code >= 51 && code <= 57) return ['rain', 'Drizzle']
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return ['rain', code >= 80 ? 'Showers' : 'Rain']
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return ['snow', 'Snow']
  if (code >= 95) return ['storm', 'Thunderstorm']
  return ['cloud', 'Cloudy']
}
const SV = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`
const WX_ICONS = {
  sun: SV('<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/>'),
  moon: SV('<path d="M19.5 14.6A8 8 0 1 1 9.4 4.5a6.4 6.4 0 0 0 10.1 10.1z"/>'),
  partly: SV('<path d="M8.5 5.2V3.6M3.6 8.5H2M4.9 4.9l1.1 1.1M12.1 4.9 11 6"/><path d="M5.6 10.6a3.5 3.5 0 0 1 6.3-2.2"/><path d="M7.5 19.5h9.8a3.6 3.6 0 0 0 .3-7.2 5 5 0 0 0-9.6 1.4 2.9 2.9 0 0 0-.5 5.8z"/>'),
  cloud: SV('<path d="M7 19h10.4a4 4 0 0 0 .4-8 5.6 5.6 0 0 0-10.8 1.6A3.3 3.3 0 0 0 7 19z"/>'),
  fog: SV('<path d="M4 9.5h16M2.5 13h19M4 16.5h16M7 20h10"/>'),
  rain: SV('<path d="M7 15.5h10.4a4 4 0 0 0 .4-8 5.6 5.6 0 0 0-10.8 1.6A3.3 3.3 0 0 0 7 15.5z"/><path d="M8.5 18.5l-1 2M12.5 18.5l-1 2M16.5 18.5l-1 2"/>'),
  snow: SV('<path d="M7 14.5h10.4a4 4 0 0 0 .4-8 5.6 5.6 0 0 0-10.8 1.6A3.3 3.3 0 0 0 7 14.5z"/><path d="M8.5 18v.01M12 19.5v.01M15.5 18v.01M10 21.5v.01M14 21.5v.01"/>'),
  storm: SV('<path d="M7 14.5h10.4a4 4 0 0 0 .4-8 5.6 5.6 0 0 0-10.8 1.6A3.3 3.3 0 0 0 7 14.5z"/><path d="M12.5 14.5l-2 3.5h3l-2 3.5"/>'),
}
// a short soft chime when the timer ends (made on the spot, no sound files)
function chime() {
  try {
    const ac = new AudioContext()
    for (const [i, f] of [[0, 880], [0.18, 1175], [0.36, 1568]]) {
      const o = ac.createOscillator(), g = ac.createGain()
      o.type = 'sine'; o.frequency.value = f
      g.gain.setValueAtTime(0, ac.currentTime + i); g.gain.linearRampToValueAtTime(0.18, ac.currentTime + i + 0.02); g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + i + 0.6)
      o.connect(g); g.connect(ac.destination); o.start(ac.currentTime + i); o.stop(ac.currentTime + i + 0.65)
    }
  } catch {}
}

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
    attachSuggestions(form, input)
    return form
  },
  clock(w) {
    const el = h('div', { class: 'clock', 'data-h24': w.h24 ? '1' : null, 'data-sec': w.seconds ? '1' : null, 'data-date': w.date ? '1' : null })
    tickClock(el)
    return el
  },
  greeting(w) {
    const el = h('div', { class: 'greeting' })
    const key = greetingKey()
    el._key = key
    const text = greetingText(w)
    // typed out the first time it appears in this tab; shown instantly while editing or redrawn
    if (greetTyped !== key && canAnimate()) { greetTyped = key; typeGreeting(el, text) }
    else showGreeting(el, text)
    // keeps up while the tab stays open: morning turns into afternoon, Friday into the weekend…
    const timer = setInterval(() => {
      if (!el.isConnected) return clearInterval(timer)
      const k = greetingKey()
      if (k === el._key) return
      el._key = k; greetTyped = k
      const next = greetingText(w)
      if (canAnimate()) typeGreeting(el, next, { eraseFirst: true }); else showGreeting(el, next)
    }, 30 * 1000)
    return el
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

  weather(w) {
    const box = h('div', { class: 'card-w weather' }, h('p', { class: 'muted', text: 'Loading weather…' }))
    const place = (w.place || '').trim() || tzCity()
    if (!place) { box.replaceChildren(h('p', { class: 'muted', text: 'Set your city in Customize → Weather.' })); return box }
    call('weather.get', place, w.units).then((d) => {
      const deg = (v) => `${Math.round(v)}°`
      const [ico, text] = wmo(d.current.code, d.current.day)
      const head = h('div', { class: 'wx-now' },
        h('span', { class: 'wx-ico big' }), h('div', {}, h('div', { class: 'wx-temp', text: deg(d.current.temp) }), h('div', { class: 'wx-cond', text })),
        h('div', { class: 'wx-meta' }, h('b', { text: d.place }), h('span', { text: `Feels ${deg(d.current.feels)} · wind ${Math.round(d.current.wind)} ${d.units === 'f' ? 'mph' : 'km/h'}` })))
      head.querySelector('.wx-ico').innerHTML = WX_ICONS[ico]
      const days = w.days === false ? null : h('div', { class: 'wx-days' }, d.daily.slice(1, 6).map((x) => {
        const [i2] = wmo(x.code, true)
        const cell = h('div', { class: 'wx-day' }, h('span', { class: 'tag', text: new Date(x.date + 'T12:00').toLocaleDateString(undefined, { weekday: 'short' }) }), h('span', { class: 'wx-ico' }), h('span', { class: 'wx-mm' }, h('b', { text: deg(x.max) }), ' ', h('span', { class: 'muted', text: deg(x.min) })))
        cell.querySelector('.wx-ico').innerHTML = WX_ICONS[i2]
        return cell
      }))
      box.replaceChildren(head, days || '')
    }).catch((e) => box.replaceChildren(h('p', { class: 'muted', text: cleanErr(e) })))
    return box
  },

  calendar(w) {
    const box = h('div', { class: 'card-w calendar' })
    let shown = new Date(); shown.setDate(1)
    const draw = () => {
      const today = new Date(), y = shown.getFullYear(), m = shown.getMonth()
      const monStart = w.weekStart !== 'sun'
      const names = [...Array(7)].map((_, i) => new Date(2024, 0, (monStart ? 1 : 7) + i).toLocaleDateString(undefined, { weekday: 'narrow' }))
      const first = (new Date(y, m, 1).getDay() + (monStart ? 6 : 0)) % 7
      const cells = []
      for (let i = 0; i < 42; i++) {
        const d = new Date(y, m, i - first + 1)
        const cls = ['cal-d', d.getMonth() !== m ? 'out' : '', d.toDateString() === today.toDateString() ? 'today' : '', [0, 6].includes(d.getDay()) ? 'we' : ''].join(' ')
        cells.push(h('span', { class: cls, text: d.getDate() }))
        if (i >= 34 && d.getMonth() !== m && d.getDay() === (monStart ? 0 : 6)) break
      }
      box.replaceChildren(
        h('div', { class: 'cal-head' },
          h('button', { class: 'mini ghost', title: 'Previous month', onclick: () => { shown.setMonth(m - 1); draw() } }, '‹'),
          h('button', { class: 'cal-title', title: 'Back to today', onclick: () => { shown = new Date(); shown.setDate(1); draw() } }, shown.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })),
          h('button', { class: 'mini ghost', title: 'Next month', onclick: () => { shown.setMonth(m + 1); draw() } }, '›')),
        h('div', { class: 'cal-grid' }, names.map((n) => h('span', { class: 'cal-n tag', text: n })), cells))
    }
    draw()
    return box
  },

  news(w) {
    const box = h('div', { class: 'card-w news' }, h('p', { class: 'muted', text: 'Loading headlines…' }))
    call('news.get', w.feed || 'tagesschau', w.customFeed).then((d) => {
      box.replaceChildren(h('div', { class: 'tag w-label', text: d.source }),
        h('ol', { class: 'news-list' }, d.items.slice(0, w.count || 5).map((it) =>
          h('li', {}, h('a', { href: it.url, text: it.title }), it.time ? h('span', { class: 'muted news-t', text: ago(it.time) }) : ''))))
    }).catch((e) => box.replaceChildren(h('p', { class: 'muted', text: cleanErr(e) })))
    return box
  },

  todo(w) {
    const box = h('div', { class: 'card-w todo' })
    const items = () => (w.list || '').split('\n').filter(Boolean).map((l) => ({ done: l[0] === '1', text: l.slice(2) }))
    const store = (list) => { w.list = list.map((x) => (x.done ? '1|' : '0|') + x.text.replace(/\n/g, ' ')).join('\n').slice(0, 5000); save() }
    const draw = () => {
      const list = items()
      const input = h('input', { type: 'text', placeholder: 'Add a task and press Enter', class: 'todo-in' })
      input.onkeydown = (e) => { if (e.key === 'Enter' && input.value.trim()) { list.push({ done: false, text: input.value.trim() }); store(list); draw(); box.querySelector('.todo-in').focus() } }
      const done = list.filter((x) => x.done).length
      box.replaceChildren(label(w) || '',
        h('ul', { class: 'todo-list' }, list.map((x, i) => {
          const cb = h('input', { type: 'checkbox' }); cb.checked = x.done
          cb.onchange = () => { list[i].done = cb.checked; store(list); draw() }
          return h('li', { class: x.done ? 'done' : '' }, h('label', {}, cb, h('span', { text: x.text })),
            h('button', { class: 'todo-x', title: 'Remove', onclick: () => { list.splice(i, 1); store(list); draw() } }, '×'))
        })),
        input,
        done ? h('button', { class: 'mini ghost todo-clear', onclick: () => { store(list.filter((x) => !x.done)); draw() } }, `Clear ${done} done`) : '')
    }
    draw()
    return box
  },

  timer(w) {
    const box = h('div', { class: 'card-w timer' })
    const KEY = 'argon-timer-' + w.id
    const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null } catch { return null } }
    const keep = (s) => { try { s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY) } catch {} }
    let st = load() || { total: (w.minutes || 25) * 60e3, left: (w.minutes || 25) * 60e3, endAt: 0 }
    const R = 54, C = 2 * Math.PI * R
    const ring = h('div', { class: 'tm-ring' })
    ring.innerHTML = `<svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="${R}" class="tm-bg"/><circle cx="60" cy="60" r="${R}" class="tm-fg" stroke-dasharray="${C}" stroke-dashoffset="0"/></svg>`
    const time = h('div', { class: 'tm-time' })
    const btn = h('button', { class: 'primary tm-go' })
    const reset = h('button', { class: 'ghost' }, 'Reset')
    const presets = h('div', { class: 'tm-presets' }, [5, 15, 25, 50].map((m) => h('button', { class: 'mini ghost', onclick: () => { st = { total: m * 60e3, left: m * 60e3, endAt: 0 }; keep(st); tick() } }, `${m} min`)))
    const left = () => (st.endAt ? Math.max(0, st.endAt - Date.now()) : st.left)
    const tick = () => {
      if (!box.isConnected && box._started) return clearInterval(box._t)
      box._started = true
      const ms = left()
      if (st.endAt && ms <= 0) { st = { ...st, left: 0, endAt: 0, done: true }; keep(st); chime() }
      const s = Math.ceil(ms / 1000)
      time.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
      ring.querySelector('.tm-fg').setAttribute('stroke-dashoffset', String(C * (1 - ms / st.total)))
      btn.textContent = st.endAt ? 'Pause' : st.done ? 'Again' : ms < st.total ? 'Resume' : 'Start'
      box.classList.toggle('running', !!st.endAt)
      box.classList.toggle('finished', !!st.done && !st.endAt)
    }
    btn.onclick = () => {
      if (st.endAt) st = { ...st, left: left(), endAt: 0 }
      else if (st.done || left() <= 0) st = { total: st.total, left: st.total, endAt: Date.now() + st.total }
      else st = { ...st, endAt: Date.now() + left(), done: false }
      keep(st); tick()
    }
    reset.onclick = () => { st = { total: st.total, left: st.total, endAt: 0 }; keep(st); tick() }
    ring.append(time)
    box.append(ring, h('div', { class: 'tm-ctl' }, btn, reset), presets)
    tick()
    box._t = setInterval(tick, 250)
    return box
  },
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
  const sec = el.dataset.sec ? h('span', { class: 'sec', text: String(d.getSeconds()).padStart(2, '0') }) : null
  const ap = ampm ? h('span', { class: 'sec ampm', text: ampm.trim() }) : null
  // seconds raised like a watch face; with AM/PM they share one small column (seconds on top)
  t.replaceChildren(`${h24 ? String(hh).padStart(2, '0') : hh}:${mm}`, sec && ap ? h('span', { class: 'side' }, sec, ap) : (sec || ap || ''))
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
      wrap.style.width = `min(${w.w || 480}px, calc(100% - 24px))`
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

// ── free layout as a "slide" ──
// Positions are stored relative to the page size the layout was arranged on (refW × refH).
// Any other window shows the same composition scaled up or down as one piece, so nothing
// slides into anything else when you go from full screen to a smaller window.
function stageRef() {
  const st = cfg.style
  if (!st.refW || !st.refH) {
    // layouts made before this existed: assume they were arranged full screen
    // (full screen page = whole screen minus Argon's toolbar: 84 px, +26 with the bookmarks bar; side tabs: 46 + 26)
    const side = settings?.tabLayout === 'side', bm = settings?.showBookmarksBar !== false
    st.refW = Math.round((screen.width || innerWidth) - (side ? (settings.vtabWidth || 240) : 0))
    st.refH = Math.round((screen.height || innerHeight) - (side ? 46 : 84) - (bm ? 26 : 0))
    save()
  }
  return { w: st.refW, h: st.refH }
}
function fitStage() {
  const main = $('#home')
  if (!cfg || cfg.style.layout !== 'free') { main.style.removeProperty('width'); main.style.removeProperty('height'); main.style.removeProperty('transform'); main.style.removeProperty('left'); main.style.removeProperty('top'); return }
  const ref = stageRef()
  const s = Math.min(innerWidth / ref.w, innerHeight / ref.h)
  main.style.width = ref.w + 'px'
  main.style.height = ref.h + 'px'
  main.style.left = Math.round((innerWidth - ref.w * s) / 2) + 'px'
  main.style.top = Math.round((innerHeight - ref.h * s) / 2) + 'px'
  main.style.transform = `scale(${s})`
}
addEventListener('resize', () => fitStage())
// screen ↔ slide coordinates (the slide may be scaled)
function stageBox() {
  const ref = stageRef(), r = $('#home').getBoundingClientRect()
  return { ...ref, left: r.left, top: r.top, s: r.width / ref.w || 1 }
}
const toStage = (r, S) => ({ left: (r.left - S.left) / S.s, top: (r.top - S.top) / S.s, width: r.width / S.s, height: r.height / S.s })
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
  cfg.style.refW = Math.round(vw); cfg.style.refH = Math.round(vh)
}
function guides(v, hz) {
  $('#guide-v').classList.toggle('on', v)
  $('#guide-h').classList.toggle('on', hz)
}
function startDrag(e, w) {
  if (e.button !== 0) return
  e.preventDefault()
  let el = $(`.w[data-id="${w.id}"]`)
  let S = stageBox(), vw = S.w, vh = S.h
  let r0 = toStage(el.getBoundingClientRect(), S)
  const sx = e.clientX, sy = e.clientY
  let moved = false
  const onMove = (ev) => {
    if (!moved && Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 4) return
    if (!moved) {
      // first real movement: switch to free placement (everything stays put)
      if (cfg.style.layout !== 'free') { toFreeLayout(); openWidget = w.id; render(); renderPanel(); el = $(`.w[data-id="${w.id}"]`) }
      $$('.w.selected').forEach((x) => x.classList.remove('selected'))
      el.classList.add('selected', 'dragging')
      S = stageBox(); vw = S.w; vh = S.h
      r0 = toStage(el.getBoundingClientRect(), S)
    }
    moved = true
    const dx = (ev.clientX - sx) / S.s, dy = (ev.clientY - sy) / S.s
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
  const S = stageBox()
  const r0 = toStage(el.getBoundingClientRect(), S)
  const sx = e.clientX, w0 = r0.width
  el.classList.add('dragging')
  const onMove = (ev) => {
    w.w = Math.max(120, Math.round((w0 + (ev.clientX - sx) / S.s) / GRID) * GRID)
    w.cx = pct((r0.left + w.w / 2) / S.w * 100)
    el.style.width = `min(${w.w}px, calc(100% - 24px))`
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
  const ref = stageRef()
  w.cx = pct(centreOf(w) + k[0] * step / ref.w * 100)
  w.y = pct((w.y ?? 0) + k[1] * step / ref.h * 100)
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
    } else if (kind === 'choice') {
      const choices = a
      if (choices.length <= 3) box.append(row(text, seg(choices, w[key] ?? choices[0][0], (v) => update(() => { w[key] = v }))))
      else {
        const sel = h('select', {}, choices.map(([v, t2]) => h('option', { value: v, text: t2, selected: (w[key] ?? choices[0][0]) === v })))
        sel.onchange = () => update(() => { w[key] = sel.value })
        box.append(row(text, sel))
      }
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

// ── profiles: several home pages, switch between them any time ──
// shows whatever profile the main process says is the active one
function showPage(s) {
  const other = s.id !== page.id
  page = s
  cfg = s.home && Array.isArray(s.home.widgets) ? s.home : DEFAULT_HOME()
  cfg.widgets = cfg.widgets.filter((w) => TYPES[w.type]) // elements that no longer exist (e.g. the old radio)
  cfg.style = { ...DEFAULT_STYLE, ...(cfg.style || {}) }
  cfg._bgv = Date.now()
  if (cfg.style.layout === 'free' && cfg.widgets.some((w) => typeof w.cx !== 'number')) { cfg.widgets.forEach(centreOf); save() }
  openWidget = null
  if (other) greetTyped = ''
  firstRender = true // let the new page's elements come in like on a fresh tab
  render(); renderSwitcher()
  if (editing) renderPanel()
}
const switchTo = async (id) => { if (id === page.id) return; await saveNow(); showPage(await call('home.use', id)) }
const addProfile = async (copy) => { await saveNow(); try { showPage(await call('home.add', copy ? `${page.name} copy` : '', copy ? page.id : '')) } catch (e) { alert(cleanErr(e)) } }

// the small button next to Customize (only with two or more profiles)
function renderSwitcher() {
  const box = $('#profiles')
  box.hidden = page.profiles.length < 2
  if (box.hidden) return box.replaceChildren()
  const menu = h('div', { class: 'pf-menu', role: 'menu', hidden: true }, page.profiles.map((p) =>
    h('button', { class: 'pf-item' + (p.id === page.id ? ' on' : ''), role: 'menuitemradio', 'aria-checked': String(p.id === page.id), onclick: () => { menu.hidden = true; switchTo(p.id) } }, p.name)))
  box.replaceChildren(menu, h('button', { class: 'pf-btn', title: 'Switch home page', 'aria-haspopup': 'menu', onclick: () => { menu.hidden = !menu.hidden } }, h('span', { text: page.name }), h('i', { text: '▴' })))
}
addEventListener('pointerdown', (e) => { const m = $('#profiles .pf-menu'); if (m && !e.target.closest('#profiles')) m.hidden = true })
addEventListener('keydown', (e) => { const m = $('#profiles .pf-menu'); if (e.key === 'Escape' && m) m.hidden = true })

function profilesSection() {
  const name = h('input', { type: 'text', value: page.name, maxlength: 40, 'aria-label': 'Profile name' })
  name.onchange = async () => { const s = await call('home.rename', page.id, name.value); page = { ...page, name: s.profiles.find((p) => p.id === page.id)?.name || page.name, profiles: s.profiles }; renderSwitcher(); renderPanel() }
  name.onkeydown = (e) => { if (e.key === 'Enter') name.blur() }
  return h('section', {}, h('h3', { text: 'Profiles' }),
    h('div', { class: 'pf-list' },
      page.profiles.map((p) => h('button', { class: 'pf-chip' + (p.id === page.id ? ' on' : ''), title: p.name, onclick: () => switchTo(p.id) }, p.name)),
      h('button', { class: 'pf-chip add', title: 'New profile with Argon’s default page', onclick: () => addProfile(false) }, '+ New')),
    h('div', { class: 'pf-edit' }, name,
      h('button', { class: 'mini', title: 'New profile that starts as a copy of this one', onclick: () => addProfile(true) }, 'Duplicate'),
      page.profiles.length > 1 ? h('button', { class: 'mini danger', title: 'Delete this profile', onclick: async () => {
        if (!confirm(`Delete the profile “${page.name}”? Its elements, notes and background go with it.`)) return
        clearTimeout(saveTimer); saveTimer = 0
        try { showPage(await call('home.remove', page.id)) } catch (e) { alert(cleanErr(e)) }
      } }, 'Delete') : null),
    h('p', { class: 'muted', style: 'font-size:12px;margin:8px 0 10px', text: 'Every profile is its own home page, with its own elements, look and background.' }))
}

// ── ready-made home screens (homedesigns.js) ──
function designsSection() {
  return h('section', {}, h('h3', { text: 'Home screens' }),
    h('div', { class: 'hd-grid' }, HOME_DESIGNS.map((d, i) => h('button', {
      class: 'hd' + (cfg.design === d.id ? ' on' : ''), title: `Use ${d.name} on “${page.name}”`,
      onclick: async () => { await saveNow(); showPage(await call('home.apply', buildDesign(d, page.own === undefined ? cfg : page.own), page.id)) },
    }, h('img', { src: `/assets/home/thumb-${d.id}.jpg`, alt: '' }), h('span', { text: `${i + 1} ${d.name}` })))),
    page.canUndo ? h('button', { class: 'hd-undo', onclick: async () => { await saveNow(); showPage(await call('home.undo', page.id)) } }, '↺ Undo, bring my page back') : null,
    h('p', { class: 'muted', style: 'font-size:12px;margin:8px 0 10px', text: `Replaces the page in “${page.name}”. You can undo it, or make a new profile first and keep both.` }))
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
      h('button', { title: 'Move the panel to the other side (or drag this header)', onclick: () => setPanelSide(panelSide() === 'left' ? 'right' : 'left') }, '⇄'),
      h('button', { title: 'Hide this panel to reach elements behind it', onclick: () => document.body.classList.add('panel-min') }, panelSide() === 'left' ? '←' : '→'),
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

  // the browser's design (same as Settings › Appearance) – changes Argon everywhere
  const design = h('section', {}, h('h3', { text: 'Browser design' }),
    h('div', { class: 'designs' }, (themeList || []).map((th) => h('button', {
      class: 'design' + (th.id === settings.theme ? ' on' : ''), title: th.description,
      onclick: () => switchTheme(th.id),
    }, h('b', { text: th.name }), h('span', { text: th.description })))),
    h('p', { class: 'muted', style: 'font-size:12px;margin:8px 0 10px', text: 'Changes the whole browser, not just this page.' }))
  const presets = h('section', {}, h('h3', { text: 'Colour presets' }), h('div', { class: 'presets' }, PRESETS.map((p) =>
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
        try { const key = await call('home.pickBackground'); if (key) update(() => { st.image = true; st.art = ''; st.bgFile = key; cfg._bgv = Date.now() }) } catch (e) { alert(String(e.message || e).replace(/^.*Error: /, '')) }
      } }, st.image ? 'Change image…' : 'Choose image…'),
      st.image ? h('button', { class: 'danger', onclick: () => update(() => { st.image = false; st.art = ''; st.bgFile = '' }) }, 'Remove') : null),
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
    if (!confirm(`Put “${page.name}” back to Argon’s default page? You can undo it.`)) return
    await saveNow(); showPage(await call('home.apply', null, page.id))
  } }, 'Reset this page'))

  panel.replaceChildren(head, profilesSection(), designsSection(), layout, presets, elements, colours, image, style, design, reset)
  panel.scrollTop = scroll
}

// ── the Customize panel can sit on the left or the right ──
const panelSide = () => { try { return localStorage.getItem('argon-panel-side') === 'left' ? 'left' : 'right' } catch { return 'right' } }
document.body.classList.toggle('panel-left', panelSide() === 'left')
function setPanelSide(side, fromX) {
  const panel = $('#panel')
  const before = fromX ?? panel.getBoundingClientRect().left
  try { localStorage.setItem('argon-panel-side', side) } catch {}
  panel.style.transition = 'none'
  panel.style.transform = ''
  document.body.classList.toggle('panel-left', side === 'left')
  // slide from where it was to its new side (FLIP)
  const after = panel.getBoundingClientRect().left
  panel.style.transform = `translateX(${before - after}px)`
  void panel.offsetWidth
  panel.style.transition = ''
  panel.style.transform = ''
  if (editing) renderPanel()
}
// drag the panel by its header; let go and it docks on the nearer side
$('#panel').addEventListener('pointerdown', (e) => {
  const head = e.target.closest('.p-head')
  if (!head || e.target.closest('button, input, select') || e.button !== 0) return
  const panel = $('#panel'), x0 = e.clientX, left0 = panel.getBoundingClientRect().left
  let moved = false
  panel.setPointerCapture(e.pointerId)
  const move = (ev) => {
    const dx = ev.clientX - x0
    if (!moved && Math.abs(dx) < 4) return
    moved = true
    panel.style.transition = 'none'
    panel.style.transform = `translateX(${dx}px)`
    document.body.classList.add('panel-dragging')
  }
  const up = (ev) => {
    panel.removeEventListener('pointermove', move); panel.removeEventListener('pointerup', up)
    document.body.classList.remove('panel-dragging')
    if (!moved) return
    const nowLeft = left0 + (ev.clientX - x0)
    const centre = nowLeft + panel.offsetWidth / 2
    setPanelSide(centre < innerWidth / 2 ? 'left' : 'right', nowLeft)
  }
  panel.addEventListener('pointermove', move)
  panel.addEventListener('pointerup', up)
})

// switch the browser's design from the Customize panel; redraw once the new theme has loaded
let themeList = null
async function switchTheme(id) {
  if (id === settings.theme) return
  const link = $('#theme')
  const loaded = new Promise((r) => { link.addEventListener('load', r, { once: true }); setTimeout(r, 1500) })
  settings = await call('settings.set', 'theme', id)
  await loaded
  render()
  if (editing) renderPanel()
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
  const [home, st, sites, bms, ic, th] = await Promise.all([call('home.get'), call('stats'), call('topSites'), call('bookmarks.get'), call('favicons.map'), call('themes')])
  themeList = th
  stats = st
  icons = ic || {}
  topSites = sites
  const flat = []
  const walk = (n) => { if (n.type === 'url') flat.push({ title: n.title, url: n.url, icon: iconFor(n.url) }); else (n.children || []).forEach(walk) }
  walk(bms.bar); walk(bms.other)
  bookmarksFlat = flat
  if (info.personal) await new Promise((ok) => document.head.append(h('script', { src: '/personal/newtab.js', onload: ok, onerror: ok })))
  document.title = 'New tab'
  showPage(home)
  if (location.hash === '#customize') setEditing(true)
})
