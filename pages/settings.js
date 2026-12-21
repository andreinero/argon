let S = {}
const toast = (msg) => {
  const t = h('div', { class: 'toast', text: msg })
  document.body.append(t)
  setTimeout(() => t.remove(), Math.max(2600, msg.length * 70)) // longer messages stay up longer
}
const set = async (k, v) => { S = await call('settings.set', k, v); return S }

function toggle(key, title, desc, { invert = false, onChange } = {}) {
  const input = h('input', { type: 'checkbox' })
  input.checked = invert ? !S[key] : !!S[key]
  input.onchange = async () => { await set(key, invert ? !input.checked : input.checked); onChange?.(input.checked) }
  return h('div', { class: 'opt' },
    h('div', { class: 'txt' }, h('b', { text: title }), h('span', { text: desc })),
    h('label', { class: 'toggle' }, input, h('span')))
}

ready.then(async ({ settings, info }) => {
  S = settings
  $('#sym').textContent = info.brand.symbol
  document.title = `Settings — ${info.brand.name}`

  // nav highlight
  const links = $$('nav a')
  const onScroll = () => {
    let cur = links[0]
    for (const a of links) if (document.querySelector(a.getAttribute('href')).getBoundingClientRect().top < 140) cur = a
    links.forEach((a) => a.classList.toggle('on', a === cur))
  }
  addEventListener('scroll', onScroll, { passive: true })
  onScroll()

  // ── appearance
  let drawn = false
  const drawThemes = async () => {
    const themes = await call('themes')
    $('#themes').replaceChildren(...themes.map((t, i) => h('button', {
      style: drawn ? 'animation:none' : `--i:${i}`,
      class: 'theme-card' + (t.id === S.theme ? ' on' : ''),
      onclick: async () => { await set('theme', t.id); drawThemes() },
    }, h('b', { text: t.name }), h('span', { text: t.description }))))
    drawn = true
  }
  drawThemes()
  const seg = (key, opts) => {
    const box = h('div', { class: 'row', style: 'gap:0' })
    const draw = () => box.replaceChildren(...opts.map(([v, label]) => h('button', {
      style: (S[key] === v ? 'background:var(--fg);color:var(--bg);' : '') + 'border-radius:0;margin-left:-2px',
      onclick: async () => { await set(key, v); draw() },
    }, label)))
    draw()
    return box
  }
  // app icon picker
  const iconRow = h('div', { class: 'opt', style: 'display:block' },
    h('div', { class: 'txt' }, h('b', { text: 'App icon' }), h('span', { text: info.platform === 'win32'
      ? 'The icon on the taskbar, in the Start menu and on your desktop shortcut. Changes right away; a taskbar pin may need a moment.'
      : 'The icon in the Dock, Launchpad and Finder. Changes right away; the Dock may take a moment to show it while Argon is closed.' })),
    h('div', { class: 'icon-grid', id: 'icon-grid' }))
  const drawIcons = async () => {
    const list = await call('appicon.list')
    $('#icon-grid').replaceChildren(...list.map((ic) => h('button', {
      class: 'icon-pick' + (ic.on ? ' on' : ''), title: ic.name,
      onclick: async () => { await call('appicon.set', ic.id); toast(`App icon: ${ic.name}`); drawIcons() },
    }, h('img', { src: ic.src, alt: '' }), h('span', { text: ic.name }))),
    h('button', { class: 'icon-pick add', onclick: async () => { try { if (await call('appicon.custom')) { toast('App icon: your own'); drawIcons() } } catch (e) { toast(cleanErr(e)) } } },
      h('i', { text: '+' }), h('span', { text: 'Your own…' })))
  }
  drawIcons()
  // "pop up automatically" only means something while the mini player is on
  let miniAutoRow = null
  const syncMiniAuto = () => {
    if (!miniAutoRow) return
    const off = !S.miniPlayer
    miniAutoRow.classList.toggle('disabled', off)
    miniAutoRow.querySelector('input').disabled = off
    miniAutoRow.title = off ? 'Turn on the mini player first' : ''
  }
  if (!['darwin', 'win32'].includes(info.platform)) iconRow.style.display = 'none' // Mac Dock and Windows shortcuts only
  $('#opt-appearance').append(iconRow,
    h('div', { class: 'opt' }, h('div', { class: 'txt' }, h('b', { text: 'Light or dark' }), h('span', { text: 'For the browser and for websites that have a dark mode. Auto follows your Mac.' })),
      seg('colorScheme', [['system', 'Auto'], ['light', 'Light'], ['dark', 'Dark']])),
    toggle('forceDark', 'Force dark on all websites', 'When dark is active, light websites without their own dark mode are darkened too. Photos and videos keep their colours.'),
    h('div', { class: 'opt' }, h('div', { class: 'txt' }, h('b', { text: 'Tabs' }), h('span', { text: 'Classic tabs on top, or vertical tabs in a sidebar on the left.' })),
      seg('tabLayout', [['top', 'On top'], ['side', 'On the side']])),
    h('div', { class: 'opt' }, h('div', { class: 'txt' }, h('b', { text: 'Home page' }), h('span', { text: 'Add, remove and rearrange elements; change colours, fonts, background image and more.' })), h('a', { class: 'btn primary', href: location.protocol + '//newtab/#customize' }, 'Customize')),
    toggle('showBookmarksBar', 'Show bookmarks bar', 'Toggle anytime with ⌘⇧B.'),
    toggle('miniPlayer', 'Mini player', 'When music or a video plays in a tab you’re not looking at, a small player pops up with play/pause, skip, a progress bar and volume. Drag it anywhere or shrink it to a bubble.', { onChange: () => syncMiniAuto() }),
    miniAutoRow = toggle('miniAuto', 'Pop up automatically', 'Off: the player only opens when you click the ♪ button in the toolbar (it appears while something is playing).'),
    toggle('bookmarkIcons', 'Website icons for bookmarks', 'Fetched once directly from each bookmarked site (no cookies, never through Google), then kept on this computer.', { onChange: () => setTimeout(drawTree, 4000) }),
  )

  syncMiniAuto()

  // ── search
  $('#engine').replaceChildren(...info.search.map((s) => h('option', { value: s.id, text: s.name, selected: s.id === S.searchEngine })))
  $('#engine').onchange = () => set('searchEngine', $('#engine').value)
  $('#home').value = S.homeUrl
  $('#home').onchange = () => set('homeUrl', $('#home').value.trim())
  $('#opt-search').append(toggle('searchSuggestions', 'Search suggestions while you type', 'Like Chrome: what you type in the address bar is sent to your search engine so it can suggest searches. Sent without cookies, never from private windows, and never for web addresses. Turn off to keep suggestions to your own bookmarks and history.'))

  // ── shield
  const drawRules = async () => {
    const st = await call('stats')
    $('#rules').textContent = `${fmt(st.rules)} rules loaded · ${fmt(st.blockedTotal)} blocked so far.`
    const g = $('#guard-count')
    if (g) g.textContent = st.guard ? ` ${fmt(st.guard)} dangerous sites known${st.guardUpdated ? ', lists from ' + new Date(st.guardUpdated).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : ''}.` : ' Lists not downloaded yet.'
  }
  drawRules()
  $('#opt-shield').append(
    toggle('adblock', 'Block ads & trackers', 'Network blocking plus hiding of leftover ad boxes.'),
    (() => {
      const input = h('input', { type: 'checkbox' })
      input.checked = S.adblockLevel === 'strict'
      input.onchange = async () => { toast('Rebuilding filters…'); await set('adblockLevel', input.checked ? 'strict' : 'standard'); drawRules(); toast('Filters updated') }
      return h('div', { class: 'opt' }, h('div', { class: 'txt' }, h('b', { text: 'Strict mode' }), h('span', { text: 'Also removes cookie banners, pop-ups and other annoyances. May occasionally break a site.' })), h('label', { class: 'toggle' }, input, h('span')))
    })(),
    (() => {
      const el = toggle('safeBrowsing', 'Phishing & malware protection', 'Warns you before opening known phishing (fake login / payment) and malware sites. Checked on this computer against lists refreshed daily – the sites you visit are never sent anywhere.')
      el.querySelector('.txt span').append(h('span', { id: 'guard-count', style: 'display:inline' }))
      return el
    })(),
    toggle('fingerprintShield', 'Fingerprint protection', 'Stops sites from recognising you by how your Mac draws images and plays sound: those readings vary slightly per site and per session, and your exact chip, core count and memory are rounded to common values. Invisible in normal use; if a site misbehaves, turn it off there from the shield button.', { onChange: () => toast('Applies to pages you open or reload') }),
    toggle('blockThirdPartyCookies', 'Block third-party cookies', 'Blocked natively by Chromium – sites can only use cookies when you visit them directly. Takes effect after restarting the browser.', { onChange: () => toast('Restart the browser to apply') }),
    toggle('httpsUpgrade', 'Always use HTTPS', 'Upgrades insecure links automatically, falls back only if a site has no HTTPS.'),
    toggle('googleSigninFix', 'Google sign-in compatibility', 'Google blocks sign-in from browsers built on Electron, like Argon. This works around it. If Google says “This browser or app may not be secure”, try the other method below and press Reset.'),
    (() => {
      const box = h('div', { class: 'row', style: 'gap:0' })
      const draw = () => box.replaceChildren(...[['chrome', 'Method A'], ['electron', 'Method B']].map(([v, label]) => h('button', {
        style: (S.googleSigninMethod === v ? 'background:var(--fg);color:var(--bg);' : '') + 'border-radius:0;margin-left:-2px',
        onclick: async () => { await set('googleSigninMethod', v); draw(); toast(label + ' selected – press Reset, then sign in again') },
      }, label)))
      draw()
      return h('div', { class: 'opt' }, h('div', { class: 'txt' }, h('b', { text: 'Google sign-in method' }),
        h('span', { text: 'A: behave exactly like Chrome (default). B: identify honestly as an Electron browser on Google’s sign-in page.' })), box)
    })(),
    h('div', { class: 'opt' }, h('div', { class: 'txt' }, h('b', { text: 'Reset Google sign-in' }),
      h('span', { text: 'Clears Google and YouTube cookies so a new sign-in attempt starts fresh. Signs you out of Google.' })),
      h('button', { onclick: async () => { await call('google.reset'); toast('Google sign-in reset – try again') } }, 'Reset')),
    toggle('sendGPC', 'Send Global Privacy Control', 'Tells sites you do not consent to your data being sold or shared (legally binding in some regions).'),
  )
  $('#refresh').onclick = async () => { $('#refresh').disabled = true; toast('Downloading lists…'); try { await call('adblock.refresh'); toast('Filter lists updated') } catch { toast('Could not download lists') } $('#refresh').disabled = false; drawRules() }
  const drawAllow = () => {
    $('#allowlist').replaceChildren(...S.allowlist.map((host) => h('button', { onclick: async () => { await call('allowlist.remove', host); S = await call('settings.get'); drawAllow() } }, `${host} ✕`)))
    $('#allow-empty').hidden = S.allowlist.length > 0
  }
  drawAllow()
  const drawFp = () => {
    $('#fplist').replaceChildren(...(S.fpExceptions || []).map((host) => h('button', { onclick: async () => { await call('fp.remove', host); S = await call('settings.get'); drawFp() } }, `${host} ✕`)))
    $('#fp-empty').hidden = (S.fpExceptions || []).length > 0
  }
  drawFp()
  $('#perms').onclick = async () => { await call('siteperms.clear'); toast('Permissions reset') }

  // ── languages (page translation)
  $('#opt-languages').append(toggle('translateOffer', 'Offer to translate', 'Shows the translate button in the address bar on pages in a language you don’t read. You can always translate from the right-click menu.'))
  const drawLang = async () => {
    const L = await call('translate.info')
    const name = (c) => (L.langs.find(([k]) => k === c) || [c, c])[1]
    const sel = $('#tr-to')
    sel.replaceChildren(h('option', { value: '', text: `Automatic (${name(L.auto)})` }), ...L.langs.map(([k, n]) => h('option', { value: k, text: n })))
    sel.value = S.translateTo || ''
    $('#tr-auto').textContent = `Automatic follows your computer’s language. ${L.read.length ? `Pages in ${L.read.map(name).join(', ')} aren’t offered – you read ${L.read.length > 1 ? 'those' : 'it'}.` : ''}`
    const chips = (box, empty, items) => { $(box).replaceChildren(...items); $(empty).hidden = items.length > 0 }
    const rm = (list, v) => async () => { await call('translate.remove', list, v); S = await call('settings.get'); drawLang() }
    chips('#tr-always', '#tr-always-empty', L.always.map((c) => h('button', { onclick: rm('always', c) }, `${name(c)} ✕`)))
    chips('#tr-never', '#tr-never-empty', [...L.never.map((c) => h('button', { onclick: rm('never', c) }, `${name(c)} ✕`)), ...L.sites.map((s) => h('button', { onclick: rm('sites', s) }, `${s} ✕`))])
    const bytes = L.files.reduce((n, f) => n + f.bytes, 0)
    $('#tr-files').textContent = L.files.length ? `${L.files.map((f) => f.name).join(', ')} · ${Math.round(bytes / 1048576)} MB. Deleted ones download again when you need them.` : 'None yet.'
    $('#tr-clear').disabled = !L.files.length
  }
  $('#tr-to').onchange = async () => { await set('translateTo', $('#tr-to').value); drawLang() }
  $('#tr-clear').onclick = async () => { await call('translate.clear'); toast('Language files deleted'); drawLang() }
  drawLang()

  // ── import
  $('#scan').onclick = scan
  $('#html').onclick = async () => {
    try {
      const r = await call('bookmarks.importHtml')
      if (!r) return // picker cancelled
      toast(r.folder ? `${r.count} bookmarks imported into “${r.folder}” at the start of the bookmarks bar` : `${r.count} bookmarks imported to your bookmarks bar`)
      drawTree()
    } catch (e) { toast(cleanErr(e)) }
  }
  if (location.hash === '#import') scan()

  // ── bookmarks
  drawTree()
  $('#newfolder').onclick = async () => { await call('bookmarks.addFolder', 'New folder', 'bar'); drawTree() }
  $('#export').onclick = () => call('bookmarks.export')

  // ── extensions
  drawExtensions()
  $('#install').onclick = async () => {
    const v = $('#cws').value.trim()
    if (!v) return
    $('#install').disabled = true
    try { const r = await call('extensions.install', v); toast(`Installed ${r.name}`); $('#cws').value = '' } catch (e) { toast(cleanErr(e)) }
    $('#install').disabled = false
    drawExtensions()
  }
  $('#store').onclick = () => call('extensions.openStore')
  $('#update').onclick = async () => { toast('Checking…'); await call('extensions.update'); toast('Extensions up to date'); drawExtensions() }
  $('#opt-ext').append(toggle('extensionAutoUpdate', 'Update extensions automatically', 'Off by default: checking for updates tells Google which extension IDs you have. Takes effect after restart.'))

  // ── data
  $('#opt-data').append(
    h('div', { class: 'opt' }, h('div', { class: 'txt' }, h('b', { text: 'When Argon starts' }), h('span', { text: 'Last time’s tabs: your windows and tabs come back, also after a crash. They’re saved on this computer only, and private windows never are. Doesn’t apply while “Clear everything when I quit” is on.' })),
      seg('startup', [['restore', 'Last time’s tabs'], ['home', 'Home page']])),
    toggle('rememberHistory', 'Remember browsing history', 'Used only for address-bar suggestions and the new-tab page.'),
    toggle('clearOnExit', 'Clear everything when I quit', 'History, cookies, logins and cache are wiped on every exit.'),
  )
  $$('[data-clear]').forEach((b) => b.onclick = async () => {
    await call('data.clear', { [b.dataset.clear]: true })
    toast('Cleared')
  })
  $('#histlink').href = `${location.protocol}//history/`

  // ── security updates
  let upTimer = null
  const drawUpd = (u) => {
    const when = u.checkedAt ? new Date(u.checkedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'never'
    let status, sub = `You have Chromium ${u.chromium} (Electron ${u.current}). Last checked: ${when}.`, btns = []
    const btn = (label, cls, fn) => h('button', { class: cls, onclick: async (e) => { e.target.disabled = true; try { drawUpd(await fn()) } catch (err) { toast(cleanErr(err)) } e.target.disabled = false } }, label)
    if (u.phase === 'checking') status = 'Checking…'
    else if (u.phase === 'working') status = u.step || 'Updating…'
    else if (u.phase === 'ready') {
      status = `Update ready: Electron ${u.latest} – built and tested.`
      btns.push(btn('Restart to install', 'primary', () => call('update.apply')))
      sub += ' Restarting closes your open tabs.'
    } else if (u.phase === 'failed') {
      status = u.error
      btns.push(btn('Try again', 'primary', () => call('update.install')))
    } else if (u.available) {
      status = `A newer engine is available: Electron ${u.latest}.`
      if (u.canBuild) btns.push(btn('Update now', 'primary', () => call('update.install')))
      else sub += ' The source folder ~/Argon is needed to build updates.'
    } else status = u.error || (u.latest ? 'Argon is up to date.' : 'Not checked yet.')
    if (u.phase !== 'working' && u.phase !== 'checking') btns.push(btn('Check now', '', () => call('update.check')))
    $('#upd').replaceChildren(h('b', { text: status, style: 'display:block' }), h('span', { class: 'muted', text: sub, style: 'display:block' }), btns.length ? h('div', { class: 'row' }, ...btns) : null)
    clearTimeout(upTimer)
    if (u.phase === 'working' || u.phase === 'checking') upTimer = setTimeout(async () => drawUpd(await call('update.info')), 1000)
  }
  drawUpd(await call('update.info'))
  $('#opt-upd').append(toggle('updateCheck', 'Check for updates weekly', 'Asks the npm registry which Electron version is newest. Nothing is installed without you pressing Update.'))

  // ── about
  $('#about-title').textContent = `${info.brand.name} — ${info.brand.symbol} ${info.brand.number}`
  $('#about-tag').textContent = info.brand.tagline
  $('#about-tag').after(h('div', { class: 'row', style: 'margin:14px 0 4px' }, h('a', { class: 'btn', href: `${location.protocol}//welcome/` }, 'Show welcome tour')))
  $('#kv').replaceChildren(...[
    ['Version', info.version], ['Chromium', info.chrome], ['Electron', info.electron], ['Your data folder', info.dataDir],
  ].flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })]))

  if (location.hash) document.querySelector(location.hash)?.scrollIntoView()
})
addEventListener('hashchange', () => { document.querySelector(location.hash)?.scrollIntoView(); if (location.hash === '#import') scan() })

const cleanErr = (e) => String(e.message || e).replace(/^Error invoking remote method 'page': (Error: )?/, '')

// ── import ─────────────────────────────────────
let scanning = false
async function scan() {
  if (scanning) return
  scanning = true
  const box = $('#sources')
  box.replaceChildren(h('p', { class: 'muted', text: 'Scanning…' }))
  const sources = await call('import.scan')
  scanning = false
  if (!sources.length) {
    box.replaceChildren(h('div', { class: 'card' }, h('b', { text: 'No other browsers found.' }), h('p', { class: 'muted', text: 'Export your bookmarks as an HTML file from your old browser and use “Import bookmarks file”.' })))
    return
  }
  box.replaceChildren(...sources.map((s, i) => { const el = renderSource(s); el.style.setProperty('--i', i); return el }))
}

function renderSource(src) {
  const title = h('h3', { text: src.browser }, src.profile ? h('span', { class: 'muted', text: ' · ' + src.profile }) : null)
  if (src.error === 'blocked') {
    return h('div', { class: 'card source' }, title,
      h('p', { class: 'muted', text: 'macOS is protecting this browser’s files. Click “Allow” if macOS asks, or give this app Full Disk Access, then scan again. You can also export bookmarks to an HTML file from that browser and import the file.' }),
      h('div', { class: 'row' }, h('button', { onclick: () => call('import.openPrivacySettings') }, 'Open privacy settings'), h('button', { onclick: scan }, 'Scan again')))
  }
  if (src.error) return h('div', { class: 'card source' }, title, h('p', { class: 'muted', text: 'Could not read this profile.' }))

  const bmBox = h('input', { type: 'checkbox', checked: src.bookmarks > 0, disabled: src.bookmarks === 0 })
  const extRows = src.extensions.map((e) => {
    const key = e.id || e.firefoxId
    const cb = h('input', { type: 'checkbox', 'data-key': key, checked: !e.builtIn && (e.webStore || e.store === 'edge' || e.store === 'local') })
    const tag = e.builtIn ? h('span', { class: 'pill warn', text: `${src.browser} built-in` })
      : e.store === 'firefox-only' ? h('span', { class: 'pill warn', text: 'Firefox only' })
      : e.webStore ? h('span', { class: 'pill', text: 'Web Store' })
      : h('span', { class: 'pill', text: 'copy' })
    return h('label', { class: 'ext' }, cb, h('div', {}, h('div', {}, e.name, tag), e.description ? h('div', { class: 'd', text: e.description }) : null))
  })
  const report = h('div')
  const btn = h('button', { class: 'primary' }, 'Import selected')
  btn.onclick = async () => {
    btn.disabled = true
    btn.textContent = 'Importing…'
    const extensions = extRows.map((r) => $('input', r)).filter((c) => c.checked).map((c) => c.dataset.key)
    try {
      const r = await call('import.run', src.key, { bookmarks: bmBox.checked, extensions })
      report.replaceChildren(h('div', { class: 'report' },
        h('b', { text: r.folder ? `${r.bookmarks} bookmarks imported into “${r.folder}” at the start of the bookmarks bar.` : `${r.bookmarks} bookmarks imported.` }),
        r.extensions.length ? h('ul', {}, r.extensions.map((x) => h('li', { text: `${x.ok ? '✓' : '✕'} ${x.name} — ${x.how}` }))) : null))
      drawTree(); drawExtensions()
    } catch (e) { report.replaceChildren(h('div', { class: 'report', text: cleanErr(e) })) }
    btn.disabled = false
    btn.textContent = 'Import selected'
  }
  return h('div', { class: 'card source' }, title,
    h('label', { class: 'ext' }, bmBox, h('div', {}, h('b', { text: `Bookmarks (${fmt(src.bookmarks)})` }))),
    src.extensions.length ? h('div', { class: 'ext-list' }, h('div', { class: 'label', text: `Extensions (${src.extensions.length})` }), extRows) : h('p', { class: 'muted', text: 'No extensions found.' }),
    h('div', { class: 'row', style: 'margin-top:14px' }, btn), report)
}

// ── bookmarks tree ─────────────────────────────
const collapsed = new Set()
let dragging = null
async function drawTree() {
  const [data, icons] = await Promise.all([call('bookmarks.get'), call('favicons.map')])
  const tree = $('#tree')
  const rows = []
  const add = (n, depth, isRoot) => {
    const row = h('div', { class: 'node ' + n.type, style: `padding-left:${10 + depth * 20}px`, draggable: isRoot ? null : 'true' })
    if (n.type === 'folder') {
      const open = !collapsed.has(n.id)
      row.append(h('span', { class: 'mono', text: open ? '▾' : '▸' }))
      const t = h('span', { class: 't', text: `${n.title} (${n.children.length})` })
      t.onclick = () => { open ? collapsed.add(n.id) : collapsed.delete(n.id); drawTree() }
      row.append(t)
    } else {
      let host = ''
      try { host = new URL(n.url).hostname } catch {}
      row.append(icons[host] ? h('img', { class: 'ico', src: icons[host], alt: '' }) : h('span', { class: 'ico' }),
        h('span', { class: 't', text: n.title || n.url }), h('span', { class: 'u', text: n.url }))
    }
    if (!isRoot) {
      const rename = () => {
        const inp = h('input', { type: 'text', value: n.title })
        const t = $('.t', row)
        t.replaceWith(inp); inp.focus(); inp.select()
        const done = async (save) => { if (save && inp.value.trim()) await call('bookmarks.update', n.id, { title: inp.value.trim() }); drawTree() }
        inp.onkeydown = (e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false) }
        inp.onblur = () => done(true)
      }
      $('.t', row).ondblclick = rename
      row.append(h('span', { class: 'acts' },
        h('button', { onclick: rename }, 'Rename'),
        h('button', { class: 'danger', onclick: async () => { row.classList.add('removing'); await call('bookmarks.remove', n.id); setTimeout(drawTree, 170) } }, 'Delete')))
      row.ondragstart = (e) => { dragging = n.id; e.dataTransfer.effectAllowed = 'move' }
    }
    // drop target: folders receive into them, items insert before
    row.ondragover = (e) => { if (dragging && dragging !== n.id) { e.preventDefault(); row.classList.add('drop') } }
    row.ondragleave = () => row.classList.remove('drop')
    row.ondrop = async (e) => {
      e.preventDefault(); row.classList.remove('drop')
      if (!dragging || dragging === n.id) return
      if (n.type === 'folder') await call('bookmarks.move', dragging, n.id, 0)
      else await call('bookmarks.move', dragging, row.dataset.parent, +row.dataset.index)
      dragging = null; drawTree()
    }
    rows.push(row)
    if (n.type === 'folder' && !collapsed.has(n.id)) n.children.forEach((c, i) => {
      const before = rows.length
      add(c, depth + 1, false)
      rows[before].dataset.parent = n.id
      rows[before].dataset.index = i
    })
  }
  add(data.bar, 0, true)
  add(data.other, 0, true)
  tree.replaceChildren(...rows)
}

// ── extensions ─────────────────────────────────
async function drawExtensions() {
  const list = await call('extensions.list')
  const box = $('#installed')
  if (!list.length) return box.replaceChildren(h('p', { class: 'muted', text: 'No extensions installed.' }))
  box.replaceChildren(...list.map((e, i) => {
    const img = e.icon ? h('img', { src: e.icon, alt: '' }) : h('span', { style: 'width:28px' })
    return h('div', { class: 'installed', style: `--i:${i}` }, img,
      h('div', { class: 'grow' }, h('b', { text: e.name }), h('span', { class: 'pill', text: 'v' + e.version }), e.local ? h('span', { class: 'pill', text: 'imported copy' }) : null,
        e.description ? h('div', { class: 'muted', style: 'font-size:12.5px', text: e.description }) : null),
      e.hasAction ? (() => {
        const cb = h('input', { type: 'checkbox', title: 'Show in toolbar' }); cb.checked = !e.hidden
        cb.onchange = () => call('extensions.setHidden', e.id, !cb.checked)
        return h('label', { class: 'row', style: 'gap:8px;font-size:12px', title: 'Show this extension’s button in the toolbar' }, h('span', { class: 'muted', text: 'Toolbar' }), h('span', { class: 'toggle' }, cb, h('span')))
      })() : null,
      e.options ? h('a', { class: 'btn', href: e.options, target: '_blank' }, 'Options') : null,
      h('button', { class: 'danger', onclick: async () => { await call('extensions.remove', e.id); drawExtensions() } }, 'Remove'))
  }))
}
