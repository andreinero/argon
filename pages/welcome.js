// Argon's first-run tour: seven animated slides; the "look", "import" and "default" slides change things for real.
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
const slides = [...document.querySelectorAll('.slide')]
let at = 0, S = {}, platform = 'darwin'

// ── navigation ───────────────────────────────────────
$('#dots').append(...slides.map((s, i) => h('button', { 'aria-label': `Step ${i + 1}`, onclick: () => go(i) })))
function go(i) {
  if (i < 0 || i >= slides.length || i === at && slides[i].classList.contains('on')) return
  const back = i < at
  const old = slides[at]
  if (old.classList.contains('on')) {
    old.classList.remove('on'); old.classList.toggle('back', back); old.classList.add('leaving')
    setTimeout(() => old.classList.remove('leaving', 'back'), 330)
  }
  at = i
  const s = slides[i]
  s.classList.toggle('back', back)
  void s.offsetWidth
  s.classList.add('on')
  $$('#dots button').forEach((d, k) => d.classList.toggle('on', k === i))
  $('#back').disabled = i === 0
  $('#next').textContent = i === slides.length - 1 ? 'Start browsing' : i === 0 ? 'Let’s go →' : 'Next →'
  SCENES[s.dataset.name]?.()
}
$('#next').onclick = () => (at === slides.length - 1 ? finish() : go(at + 1))
$('#back').onclick = () => go(at - 1)
$('#skip').onclick = () => finish()
$('#finish').onclick = () => finish()
addEventListener('keydown', (e) => {
  if (e.target.closest?.('input, select, textarea')) return
  if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); $('#next').click() }
  else if (e.key === 'ArrowLeft') go(at - 1)
  else if (e.key === 'Escape') finish()
})
async function finish() {
  burst()
  await call('onboarding.done')
  setTimeout(() => { location.href = `${location.protocol}//newtab/` }, calm ? 0 : 520)
}

// ── background effects (one canvas for the whole tour) ─────────────
const cv = $('#fx'), cx = cv.getContext('2d')
let W = 0, H = 0, parts = [], dots = [], loopOn = false
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim()
const size = () => { const d = Math.min(2, devicePixelRatio || 1); W = innerWidth; H = innerHeight; cv.width = W * d; cv.height = H * d; cx.setTransform(d, 0, 0, d, 0, 0) }
size(); addEventListener('resize', size)
function frame() {
  cx.clearRect(0, 0, W, H)
  const warn = css('--warn'), accent = css('--accent')
  // trackers flying at the tile on the first slide
  const tile = slides[at].dataset.name === 'welcome' && slides[at].querySelector('.tile')
  if (tile) {
    const r = tile.getBoundingClientRect()
    while (dots.length < 12) { const left = Math.random() < 0.6; dots.push({ x: left ? -10 : Math.random() * W, y: left ? Math.random() * H : (Math.random() < 0.5 ? -10 : H + 10), v: 1 + Math.random() * 1.4, s: 4 + Math.random() * 4, w: Math.random() * 6 }) }
    for (const d of dots) {
      const tx = r.left + r.width / 2, ty = r.top + r.height / 2, dx = tx - d.x, dy = ty - d.y, dist = Math.hypot(dx, dy) || 1
      d.w += 0.08; d.x += dx / dist * d.v + Math.cos(d.w) * 0.4; d.y += dy / dist * d.v + Math.sin(d.w) * 0.4
      if (d.x > r.left - 6 && d.x < r.right + 6 && d.y > r.top - 6 && d.y < r.bottom + 6) {
        d.dead = true
        for (let k = 0; k < 7; k++) parts.push({ x: d.x, y: d.y, vx: (Math.random() - 0.5) * 5, vy: (Math.random() - 0.5) * 5, life: 1, c: accent, sz: 3 })
        tile.classList.remove('hit'); void tile.offsetWidth; tile.classList.add('hit')
      }
      cx.fillStyle = warn; cx.fillRect(d.x - d.s / 2, d.y - d.s / 2, d.s, d.s)
    }
    dots = dots.filter((d) => !d.dead)
  } else dots = []
  for (const p of parts) { p.x += p.vx; p.y += p.vy; p.vy += p.g || 0; p.life -= p.fade || 0.035; cx.globalAlpha = Math.max(0, p.life); cx.fillStyle = p.c; cx.fillRect(p.x, p.y, p.sz, p.sz) }
  cx.globalAlpha = 1
  parts = parts.filter((p) => p.life > 0)
  if (loopOn) requestAnimationFrame(frame)
}
if (!calm) { loopOn = true; requestAnimationFrame(frame) }
// a burst of "argon discharge" particles from the middle of the screen
function burst() {
  if (calm) return
  const accent = css('--accent'), fg = css('--fg')
  for (let k = 0; k < 90; k++) {
    const a = Math.random() * Math.PI * 2, sp = 2 + Math.random() * 7
    parts.push({ x: W / 2, y: H / 2, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 2, g: 0.12, life: 1, fade: 0.012 + Math.random() * 0.01, c: k % 4 ? accent : fg, sz: 3 + Math.random() * 4 })
  }
}

// ── what each slide does when it appears ───────────────────
let shieldTimer = null, idsTimer = null
const SCENES = {
  shield() {
    clearTimeout(shieldTimer)
    const ads = $$('[data-ad]'), count = $('#count')
    let n = 0
    ads.forEach((a) => a.classList.remove('gone')); count.textContent = '■ 0'
    const step = (k) => {
      if (slides[at].dataset.name !== 'shield') return
      if (k < ads.length) {
        ads[k].classList.add('gone'); n += 3 + Math.floor(Math.random() * 7)
        count.textContent = '■ ' + n; count.classList.remove('bump'); void count.offsetWidth; count.classList.add('bump')
        shieldTimer = setTimeout(() => step(k + 1), 850)
      } else shieldTimer = setTimeout(() => SCENES.shield(), 2600) // and again
    }
    shieldTimer = setTimeout(() => step(0), calm ? 0 : 900)
  },
  protect() {
    clearTimeout(idsTimer)
    const ids = $('#ids'), codes = $$('#ids code'), same = '4F2A-91C3'
    ids.classList.remove('diff'); codes.forEach((c) => { c.textContent = same })
    const hex = () => Math.random().toString(16).slice(2, 6).toUpperCase().padEnd(4, '0')
    idsTimer = setTimeout(() => {
      if (slides[at].dataset.name !== 'protect') return
      codes.forEach((c, i) => scramble(c, `${hex()}-${hex()}`, i * 140))
      setTimeout(() => ids.classList.add('diff'), 700)
      idsTimer = setTimeout(() => SCENES.protect(), 3600)
    }, calm ? 0 : 1500)
  },
  import() { if (!scanned) scan() },
  default() { checkDefault() },
  done() { if (!calm) setTimeout(burst, 350) },
}
function scramble(el, final, delay) {
  if (calm) { el.textContent = final; return }
  const chars = '0123456789ABCDEF', t0 = performance.now() + delay
  const step = (now) => {
    const t = (now - t0) / 520
    if (t >= 1) { el.textContent = final; return }
    if (t > 0) el.textContent = final.split('').map((c, i) => (c === '-' || t > i / final.length ? c : chars[Math.floor(Math.random() * 16)])).join('')
    requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}

// ── slide 4: choices that apply immediately ─────────────────
const set = async (k, v) => { S = await call('settings.set', k, v); drawChoices() }
function seg(box, items, key) {
  box.replaceChildren(...items.map(([v, label]) => h('button', { class: S[key] === v ? 'on' : '', onclick: () => set(key, v) }, label)))
}
let themes = [], engines = []
function drawChoices() {
  seg($('#c-theme'), themes.map((t) => [t.id, t.name]), 'theme')
  seg($('#c-scheme'), [['system', 'Auto'], ['light', 'Light'], ['dark', 'Dark']], 'colorScheme')
  seg($('#c-tabs'), [['top', 'On top'], ['side', 'On the side']], 'tabLayout')
  seg($('#c-search'), engines.map((e) => [e.id, e.name]), 'searchEngine')
}

// ── slide 5: import from other browsers ─────────────────────
let scanned = false
async function scan() {
  scanned = true
  const box = $('#sources')
  let list = []
  try { list = await call('import.scan') } catch {}
  const movable = (e) => !e.builtIn && (e.webStore || e.store === 'edge' || e.store === 'local')
  const usable = list.filter((s) => !s.error && (s.bookmarks > 0 || s.extensions.some(movable)))
  // browsers whose files macOS is protecting: say so, instead of hiding them
  const blocked = [...new Set(list.filter((s) => s.error === 'blocked').map((s) => s.browser))]
  const blockedRows = blocked.map((name) => h('div', { class: 'src blocked' },
    h('div', {}, h('b', { text: name }), h('span', { text: 'Your Mac is protecting its files. Allow Argon in the privacy settings, then scan again.' })),
    h('div', { class: 'src-btns' },
      h('button', { onclick: () => call('import.openPrivacySettings') }, 'Allow…'),
      h('button', { onclick: () => scan() }, 'Scan again'))))
  if (!usable.length && blockedRows.length) { box.replaceChildren(...blockedRows); return }
  if (!usable.length) {
    box.replaceChildren(h('p', { class: 'muted', text: list.some((s) => s.error === 'blocked')
      ? 'Your Mac is protecting the other browsers’ files. You can import later in Settings › Import, which walks you through it.'
      : 'No other browsers found. You can always import a bookmarks file later in Settings › Import.' }))
    return
  }
  box.replaceChildren(...usable.map((src, i) => {
    const exts = src.extensions.filter((e) => !e.builtIn && (e.webStore || e.store === 'edge' || e.store === 'local'))
    const what = [src.bookmarks ? `${src.bookmarks} bookmark${src.bookmarks === 1 ? '' : 's'}` : '', exts.length ? `${exts.length} extension${exts.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ')
    const btn = h('button', { class: 'primary' }, 'Import')
    const row = h('div', { class: 'src', style: `animation-delay:${i * 80}ms` }, h('div', {}, h('b', { text: src.browser + (src.profile && src.profile !== 'Default' ? ' · ' + src.profile : '') }), h('span', { text: what || 'Nothing to import' })), btn)
    btn.onclick = async () => {
      btn.disabled = true; btn.textContent = 'Importing…'
      try {
        const r = await call('import.run', src.key, { bookmarks: true, extensions: exts.map((e) => e.id || e.firefoxId) })
        btn.textContent = '✓ Done'
        row.classList.add('done')
        row.querySelector('span').textContent = `${r.bookmarks} bookmarks${r.extensions.length ? ` · ${r.extensions.filter((x) => x.ok).length} extensions` : ''} imported` + (r.folder ? ` – in the “${r.folder}” folder on your bookmarks bar` : '')
      } catch { btn.disabled = false; btn.textContent = 'Try again' }
    }
    return row
  }), ...blockedRows)
}

// ── slide 6: default browser ───────────────────────────────
// macOS asks with its own dialog, Windows sends you to Settings: keep checking until it's done
let defPoll = null, defNote = ''
async function checkDefault() {
  let st = 'unsupported'
  try { st = await call('defaultBrowser.status') } catch {}
  const yes = st === 'yes'
  $('#def-btns').hidden = yes || st === 'unsupported'
  const msg = yes ? '✓ Argon is your default browser.' : st === 'unsupported' ? 'You can make Argon your default browser in your computer’s settings.' : defNote
  $('#def-status').textContent = msg
  $('#def-status').hidden = !msg
  $('#def-status').classList.toggle('ok', yes)
  $('#handoff').classList.toggle('ok', yes)
  return st
}
$('#def-no').onclick = () => go(at + 1)
$('#def-yes').onclick = async () => {
  $('#def-yes').disabled = true
  let how = 'failed'
  try { how = await call('defaultBrowser.make') } catch {}
  $('#def-yes').disabled = false
  defNote = how === 'asked' ? 'Your Mac is asking you to confirm: choose “Use Argon”.'
    : how === 'settings' ? 'Windows Settings opened on Argon’s page. Click “Set default”, then come back here.'
    : 'That didn’t work. You can still pick Argon in your computer’s settings.'
  await checkDefault()
  clearInterval(defPoll)
  let n = 0
  defPoll = setInterval(async () => {
    if (slides[at].dataset.name !== 'default' || ++n > 120) return clearInterval(defPoll)
    if (await checkDefault() === 'yes') clearInterval(defPoll)
  }, 1000)
}

// ── slide 7: shortcuts for this computer ────────────────────
function drawKeys() {
  const m = platform === 'darwin' ? '⌘' : 'Ctrl+'
  const keys = [[`${m}T`, 'New tab'], [`${m}L`, 'Address bar'], [`${m}D`, 'Bookmark page'], [platform === 'darwin' ? '⌘⌥S' : 'Ctrl+Alt+S', 'Split view'], [platform === 'darwin' ? '⌘⇧N' : 'Ctrl+Shift+N', 'Private window'], [platform === 'darwin' ? '⌘,' : 'Ctrl+,', 'Settings']]
  $('#keys').replaceChildren(...keys.map(([k, t], i) => h('div', { style: `animation-delay:${300 + i * 60}ms` }, h('kbd', { text: k }), t)))
}

ready.then(async ({ settings, info }) => {
  S = settings
  platform = info.platform || 'darwin'
  engines = info.search || []
  try { themes = await call('themes') } catch { themes = [{ id: 'brutal', name: 'Brutal' }, { id: 'paper', name: 'Paper' }] }
  drawChoices(); drawKeys()
  $('#def-text').textContent += platform === 'win32' ? ' You can change it back any time in Settings › Apps › Default apps.' : ' You can change it back any time in System Settings › Desktop & Dock.'
  go(0)
})
