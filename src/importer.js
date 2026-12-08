// ─────────────────────────────────────────────────────────────
//  Import bookmarks + extensions from other browsers on this computer.
//  Everything is read locally from disk – nothing leaves the machine
//  (except that Chrome Web Store extensions are re-downloaded from the
//  store by their ID, exactly like Chrome would).
// ─────────────────────────────────────────────────────────────
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')

const HOME = os.homedir()
const P = process.platform

// [label, user-data dir] per platform for Chromium-family browsers
function chromiumRoots() {
  if (P === 'darwin') {
    const as = path.join(HOME, 'Library/Application Support')
    return [
      ['Google Chrome', 'Google/Chrome'], ['Chrome Beta', 'Google/Chrome Beta'], ['Chrome Canary', 'Google/Chrome Canary'],
      ['Chromium', 'Chromium'], ['Brave', 'BraveSoftware/Brave-Browser'], ['Microsoft Edge', 'Microsoft Edge'],
      ['Vivaldi', 'Vivaldi'], ['Opera', 'com.operasoftware.Opera'], ['Opera GX', 'com.operasoftware.OperaGX'],
      ['Arc', 'Arc/User Data'], ['Thorium', 'Thorium'], ['Yandex', 'Yandex/YandexBrowser'], ['Helium', 'net.imput.helium'],
    ].map(([n, d]) => [n, path.join(as, d)])
  }
  if (P === 'win32') {
    const l = process.env.LOCALAPPDATA || path.join(HOME, 'AppData/Local')
    const r = process.env.APPDATA || path.join(HOME, 'AppData/Roaming')
    return [
      ['Google Chrome', path.join(l, 'Google/Chrome/User Data')], ['Chromium', path.join(l, 'Chromium/User Data')],
      ['Brave', path.join(l, 'BraveSoftware/Brave-Browser/User Data')], ['Microsoft Edge', path.join(l, 'Microsoft/Edge/User Data')],
      ['Vivaldi', path.join(l, 'Vivaldi/User Data')], ['Opera', path.join(r, 'Opera Software/Opera Stable')],
      ['Opera GX', path.join(r, 'Opera Software/Opera GX Stable')], ['Arc', path.join(l, 'Packages/TheBrowserCompany.Arc_ttt1ap7aakyb4/LocalCache/Local/Arc/User Data')],
    ]
  }
  const c = path.join(HOME, '.config')
  return [
    ['Google Chrome', path.join(c, 'google-chrome')], ['Chromium', path.join(c, 'chromium')],
    ['Brave', path.join(c, 'BraveSoftware/Brave-Browser')], ['Microsoft Edge', path.join(c, 'microsoft-edge')],
    ['Vivaldi', path.join(c, 'vivaldi')], ['Opera', path.join(c, 'opera')],
  ]
}

const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'))
const exists = (f) => { try { fs.accessSync(f); return true } catch { return false } }
const blockedMsg = (e) => (e && (e.code === 'EPERM' || e.code === 'EACCES')) ? 'blocked' : null

// ── Chromium family ───────────────────────────────────────
function chromiumProfiles(browser, root) {
  const out = []
  let names = {}
  try { names = readJson(path.join(root, 'Local State')).profile?.info_cache || {} } catch {}
  let entries
  try { entries = fs.readdirSync(root) } catch (e) {
    if (blockedMsg(e)) out.push({ browser, profile: '', error: 'blocked', root })
    return out
  }
  const dirs = entries.filter((d) => d === 'Default' || /^Profile \d+$/.test(d)).map((d) => path.join(root, d))
  // old Opera keeps its profile files directly in the root
  if (!dirs.length && exists(path.join(root, 'Bookmarks'))) dirs.push(root)
  for (const dir of dirs) {
    const base = path.basename(dir)
    const hasData = exists(path.join(dir, 'Bookmarks')) || exists(path.join(dir, 'AccountBookmarks')) || exists(path.join(dir, 'Extensions'))
    if (!hasData) continue
    out.push({
      kind: 'chromium', browser, dir,
      profile: names[base]?.name || (base === 'Default' ? 'Default profile' : base),
    })
  }
  return out
}

function convChromium(n) {
  if (n.type === 'url') return { type: 'url', title: n.name, url: n.url }
  return { type: 'folder', title: n.name, children: (n.children || []).map(convChromium).filter(Boolean) }
}

function chromiumBookmarks(dir) {
  // Chrome keeps two files: "Bookmarks" (on this computer) and, since 2024, "AccountBookmarks"
  // (the bookmarks of the Google account you're signed into). Read both and merge them.
  const files = ['AccountBookmarks', 'Bookmarks'].map((f) => { try { return readJson(path.join(dir, f)) } catch { return null } }).filter(Boolean)
  const bar = [], other = []
  for (const b of files) {
    const r = b.roots || {}
    bar.push(...(r.bookmark_bar?.children || []).map(convChromium))
    other.push(...(r.other?.children || []).map(convChromium))
    if (r.synced?.children?.length) other.push({ type: 'folder', title: 'Mobile bookmarks', children: r.synced.children.map(convChromium) })
    // Opera's extra roots
    const cr = r.custom_root
    if (cr && typeof cr === 'object') {
      if (cr.userRoot?.children?.length) other.push(...cr.userRoot.children.map(convChromium))
      if (cr.speedDial?.children?.length) other.push({ type: 'folder', title: 'Speed Dial', children: cr.speedDial.children.map(convChromium) })
      if (cr.unsorted?.children?.length) other.push({ type: 'folder', title: 'Unsorted', children: cr.unsorted.children.map(convChromium) })
    }
  }
  // the same bookmark can be in both files (e.g. after Chrome moved them to the account): keep it once
  const seen = new Set()
  const dedupe = (list) => list.filter(Boolean).map((n) => {
    if (n.type === 'folder') { const children = dedupe(n.children || []); return children.length ? { ...n, children } : null }
    if (!n.url || seen.has(n.url)) return null
    seen.add(n.url); return n
  }).filter(Boolean)
  const outBar = dedupe(bar), outOther = dedupe(other)
  // two "Mobile bookmarks" folders (one per file) become one
  const mobile = outOther.filter((n) => n.type === 'folder' && n.title === 'Mobile bookmarks')
  if (mobile.length > 1) { mobile[0].children = mobile.flatMap((m) => m.children); for (const m of mobile.slice(1)) outOther.splice(outOther.indexOf(m), 1) }
  return { bar: outBar, other: outOther }
}

function localizedName(extDir, manifest, key) {
  const v = manifest[key]
  if (typeof v !== 'string' || !v.startsWith('__MSG_')) return v
  const msgKey = v.slice(6, -2).toLowerCase()
  for (const loc of [manifest.default_locale, 'en', 'en_US', 'en_GB'].filter(Boolean)) {
    try {
      const msgs = readJson(path.join(extDir, '_locales', loc, 'messages.json'))
      const hit = Object.entries(msgs).find(([k]) => k.toLowerCase() === msgKey)
      if (hit) return hit[1].message
    } catch {}
  }
  return v
}

function chromiumExtensions(dir) {
  const extRoot = path.join(dir, 'Extensions')
  let prefs = {}
  for (const f of ['Secure Preferences', 'Preferences']) {
    try { Object.assign(prefs, readJson(path.join(dir, f)).extensions?.settings || {}) } catch {}
  }
  let ids = []
  try { ids = fs.readdirSync(extRoot).filter((d) => /^[a-p]{32}$/.test(d)) } catch { return [] }
  const out = []
  for (const id of ids) {
    try {
      const versions = fs.readdirSync(path.join(extRoot, id)).filter((v) => exists(path.join(extRoot, id, v, 'manifest.json')))
      if (!versions.length) continue
      versions.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      const version = versions[versions.length - 1]
      const extDir = path.join(extRoot, id, version)
      const manifest = readJson(path.join(extDir, 'manifest.json'))
      if (manifest.theme) continue // browser themes don't apply
      const p = prefs[id] || {}
      const loc = p.location
      const updateUrl = manifest.update_url || ''
      const webStore = /google\.com|googleapis\.com/.test(updateUrl) || p.from_webstore === true
      // location 5/10 = component / built-in extensions of that browser
      const builtIn = loc === 5 || loc === 10 || (!webStore && /opera|operacdn|edge\.microsoft|brave/.test(updateUrl) && loc !== 1)
      out.push({
        id, version, path: extDir,
        name: localizedName(extDir, manifest, 'name') || id,
        description: (localizedName(extDir, manifest, 'description') || '').slice(0, 140),
        mv: manifest.manifest_version,
        webStore, builtIn,
        store: webStore ? 'chrome' : /edge/.test(updateUrl) ? 'edge' : /opera/.test(updateUrl) ? 'opera' : 'local',
        disabled: p.state === 0 || (p.disable_reasons && p.disable_reasons !== 0 && !Array.isArray(p.disable_reasons)),
      })
    } catch {}
  }
  return out
}

// ── Firefox ───────────────────────────────────────────────
function firefoxRoots() {
  if (P === 'darwin') return [['Firefox', path.join(HOME, 'Library/Application Support/Firefox')], ['Zen', path.join(HOME, 'Library/Application Support/zen')], ['LibreWolf', path.join(HOME, 'Library/Application Support/librewolf')]]
  if (P === 'win32') { const r = process.env.APPDATA || path.join(HOME, 'AppData/Roaming'); return [['Firefox', path.join(r, 'Mozilla/Firefox')], ['Zen', path.join(r, 'zen')]] }
  return [['Firefox', path.join(HOME, '.mozilla/firefox')], ['LibreWolf', path.join(HOME, '.librewolf')]]
}

function firefoxProfiles(browser, root) {
  let ini
  try { ini = fs.readFileSync(path.join(root, 'profiles.ini'), 'utf8') } catch (e) {
    return blockedMsg(e) ? [{ browser, profile: '', error: 'blocked', root }] : []
  }
  const out = []
  for (const block of ini.split(/\n(?=\[)/)) {
    if (!/^\[Profile/.test(block)) continue
    const get = (k) => (block.match(new RegExp('^' + k + '=(.*)$', 'm')) || [])[1]?.trim()
    const p = get('Path')
    if (!p) continue
    const dir = get('IsRelative') === '1' ? path.join(root, p) : p
    if (!exists(path.join(dir, 'places.sqlite'))) continue
    out.push({ kind: 'firefox', browser, dir, profile: get('Name') || p })
  }
  return out
}

function querySqlite(dbFile, sql) {
  // copy first – the live DB is locked while Firefox is running
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ar-import-'))
  try {
    const copy = path.join(tmp, 'db.sqlite')
    fs.copyFileSync(dbFile, copy)
    for (const ext of ['-wal', '-shm']) if (exists(dbFile + ext)) fs.copyFileSync(dbFile + ext, copy + ext)
    try {
      const { DatabaseSync } = require('node:sqlite')
      const db = new DatabaseSync(copy, { readOnly: true })
      const rows = db.prepare(sql).all()
      db.close()
      return rows
    } catch {
      const out = execFileSync('sqlite3', ['-json', '-readonly', copy, sql], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
      return out.trim() ? JSON.parse(out) : []
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

function firefoxBookmarks(dir) {
  const rows = querySqlite(path.join(dir, 'places.sqlite'),
    `SELECT b.id, b.parent, b.type, b.title, b.guid, p.url FROM moz_bookmarks b LEFT JOIN moz_places p ON b.fk = p.id ORDER BY b.parent, b.position`)
  const kids = new Map()
  for (const r of rows) {
    if (!kids.has(r.parent)) kids.set(r.parent, [])
    kids.get(r.parent).push(r)
  }
  const build = (r) => {
    if (r.type === 1) return r.url && !r.url.startsWith('place:') ? { type: 'url', title: r.title || r.url, url: r.url } : null
    if (r.type === 2) return { type: 'folder', title: r.title || 'Folder', children: (kids.get(r.id) || []).map(build).filter(Boolean) }
    return null
  }
  const byGuid = (g) => rows.find((r) => r.guid === g)
  const childrenOf = (g) => { const r = byGuid(g); return r ? (kids.get(r.id) || []).map(build).filter(Boolean) : [] }
  const other = [...childrenOf('menu________'), ...childrenOf('unfiled_____')]
  const mobile = childrenOf('mobile______')
  if (mobile.length) other.push({ type: 'folder', title: 'Mobile bookmarks', children: mobile })
  return { bar: childrenOf('toolbar_____'), other }
}

// Firefox add-ons can't run in Chromium, but most popular ones have a
// Chrome Web Store twin. We match by name and install that instead.
const FIREFOX_TO_CWS = {
  'ublock origin': 'ddkjiahejlhfcafbddmgiahcphecmpfh', // → uBlock Origin Lite
  'bitwarden': 'nngceckbapebfimnlniiiahkandclblb',
  '1password': 'aeblfdkhhhdcdjpifhhbdiojplfjncoa',
  'dark reader': 'eimadpbcbfnmbkopoojfekhnkhdbieeh',
  'privacy badger': 'pkehgijcmpdhfbdbbnkijodmdjhbjlgp',
  'sponsorblock': 'mnjggcdmjocbbbhaepdhchncahnbgone',
  'return youtube dislike': 'gebbhagfogifgggkldgodflihgfeippi',
  'tampermonkey': 'dhdgffkkebhmkfjojejmpbldmpobfkfo',
  'violentmonkey': 'jinjaccalgkegednnccohejagnlnfdag',
  'grammarly': 'kbfnbcaeplbcioakkpcpgfkobkghlhen',
  'proton pass': 'ghmbeldphafepmbegfdlkpapadhbakde',
  'duckduckgo privacy essentials': 'bkdgflcldnnnapblkhphbgpggdiikppg',
  'clearurls': 'lckanjgmijmafbedllaakclkaicjfmnk',
  'consent-o-matic': 'mdjildafknihdffpkfmmpnpoiajfjnjd',
  'ghostery': 'mlomiejdfkolichcflejclcbmpeaniij',
  'lastpass': 'hdokiejnpimakedhajhdlcegeplioahd',
}

function firefoxExtensions(dir) {
  let j
  try { j = readJson(path.join(dir, 'extensions.json')) } catch { return [] }
  return (j.addons || [])
    .filter((a) => a.type === 'extension' && a.location === 'app-profile')
    .map((a) => {
      const name = a.defaultLocale?.name || a.id
      const key = Object.keys(FIREFOX_TO_CWS).find((k) => name.toLowerCase().includes(k))
      return {
        id: key ? FIREFOX_TO_CWS[key] : null, firefoxId: a.id, name,
        description: (a.defaultLocale?.description || '').slice(0, 140),
        webStore: !!key, builtIn: false, store: key ? 'chrome' : 'firefox-only', mv: null,
      }
    })
}

// ── Safari ────────────────────────────────────────────────
function parsePlistXml(xml) {
  let i = 0
  const tok = /<(\/?)(dict|array|key|string|integer|real|true|false|data|date)\s*(\/?)>/g
  function readText(tag) {
    const end = xml.indexOf(`</${tag}>`, i)
    const raw = xml.slice(i, end)
    i = end + tag.length + 3
    return raw.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
  }
  function value() {
    tok.lastIndex = i
    const m = tok.exec(xml)
    if (!m) return undefined
    i = tok.lastIndex
    const [, close, tag, self] = m
    if (close) return Symbol.for('end')
    if (tag === 'true') return true
    if (tag === 'false') return false
    if (self) return tag === 'dict' ? {} : tag === 'array' ? [] : ''
    if (tag === 'dict') {
      const o = {}
      for (;;) {
        tok.lastIndex = i
        const k = tok.exec(xml)
        if (!k || k[1]) { i = tok.lastIndex; return o }
        i = tok.lastIndex
        const key = readText('key')
        o[key] = value()
      }
    }
    if (tag === 'array') {
      const a = []
      for (;;) { const v = value(); if (v === Symbol.for('end') || v === undefined) return a; a.push(v) }
    }
    const t = readText(tag)
    return tag === 'integer' || tag === 'real' ? Number(t) : t
  }
  return value()
}

function safariBookmarks() {
  const file = path.join(HOME, 'Library/Safari/Bookmarks.plist')
  const xml = execFileSync('plutil', ['-convert', 'xml1', '-o', '-', file], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  const root = parsePlistXml(xml)
  const conv = (n) => {
    if (n.WebBookmarkType === 'WebBookmarkTypeLeaf') return { type: 'url', title: n.URIDictionary?.title || n.URLString, url: n.URLString }
    if (n.WebBookmarkType === 'WebBookmarkTypeList') return { type: 'folder', title: n.Title, children: (n.Children || []).map(conv).filter(Boolean) }
    return null
  }
  let bar = [], other = []
  for (const c of root.Children || []) {
    if (c.Title === 'com.apple.ReadingList') continue
    if (c.Title === 'BookmarksBar') bar = (c.Children || []).map(conv).filter(Boolean)
    else if (c.Title === 'BookmarksMenu') other.push(...(c.Children || []).map(conv).filter(Boolean))
    else { const x = conv(c); if (x) other.push(x) }
  }
  return { bar, other }
}

// ── HTML bookmark files (every browser can export these) ──
function parseBookmarksHtml(html) {
  const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').trim()
  const root = { type: 'folder', title: '', children: [] }
  const stack = [root]
  let pending = null, bar = null
  const re = /<(\/?)(dl|h3|a)\b([^>]*)>([^<]*)/gi
  let m
  while ((m = re.exec(html))) {
    const [, close, tagRaw, attrs, text] = m
    const tag = tagRaw.toLowerCase()
    const top = stack[stack.length - 1]
    if (tag === 'h3' && !close) {
      pending = { type: 'folder', title: decode(text), children: [] }
      if (/PERSONAL_TOOLBAR_FOLDER\s*=\s*"true"/i.test(attrs)) bar = pending
      top.children.push(pending)
    } else if (tag === 'dl' && !close) {
      if (pending) { stack.push(pending); pending = null }
    } else if (tag === 'dl' && close) {
      if (stack.length > 1) stack.pop()
    } else if (tag === 'a' && !close) {
      const href = (attrs.match(/href\s*=\s*"([^"]*)"/i) || [])[1]
      if (href && !/^(place:|javascript:)/i.test(href)) top.children.push({ type: 'url', title: decode(text) || href, url: decode(href) })
    }
  }
  if (bar) {
    const other = root.children.filter((c) => c !== bar)
    return { bar: bar.children, other }
  }
  // single wrapping folder (some exporters) → unwrap
  let kids = root.children
  if (kids.length === 1 && kids[0].type === 'folder') kids = kids[0].children
  return { bar: [], other: kids }
}

function bookmarksToHtml(roots) {
  const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const now = Math.floor(Date.now() / 1000)
  const render = (nodes, ind) => nodes.map((n) => n.type === 'url'
    ? `${ind}<DT><A HREF="${esc(n.url)}" ADD_DATE="${now}">${esc(n.title)}</A>`
    : `${ind}<DT><H3 ADD_DATE="${now}">${esc(n.title)}</H3>\n${ind}<DL><p>\n${render(n.children || [], ind + '    ')}\n${ind}</DL><p>`).join('\n')
  return `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="${now}" PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
    <DL><p>
${render(roots.bar.children, '        ')}
    </DL><p>
${render(roots.other.children, '    ')}
</DL><p>
`
}

// ── public API ────────────────────────────────────────────
const count = (nodes) => nodes.reduce((a, n) => a + (n.type === 'url' ? 1 : count(n.children || [])), 0)

function scan() {
  const sources = []
  for (const [browser, root] of chromiumRoots()) {
    if (!exists(root)) continue
    for (const p of chromiumProfiles(browser, root)) sources.push(p)
  }
  for (const [browser, root] of firefoxRoots()) {
    if (!exists(root)) continue
    for (const p of firefoxProfiles(browser, root)) sources.push(p)
  }
  if (P === 'darwin' && exists(path.join(HOME, 'Library/Safari'))) sources.push({ kind: 'safari', browser: 'Safari', profile: '', dir: path.join(HOME, 'Library/Safari') })

  return sources.map((s, i) => {
    const r = { key: String(i), kind: s.kind, browser: s.browser, profile: s.profile, bookmarks: 0, extensions: [], error: s.error || null }
    if (s.error) return r
    try {
      const b = loadBookmarks(s)
      r.bookmarks = count(b.bar) + count(b.other)
    } catch (e) {
      r.error = blockedMsg(e) || (/not permitted|permission denied|couldn.t be opened/i.test(String(e.stderr || e.message)) ? 'blocked' : 'unreadable')
    }
    try {
      r.extensions = s.kind === 'chromium' ? chromiumExtensions(s.dir) : s.kind === 'firefox' ? firefoxExtensions(s.dir) : []
    } catch {}
    r._src = s
    return r
  })
}

function loadBookmarks(src) {
  if (src.kind === 'chromium') return chromiumBookmarks(src.dir)
  if (src.kind === 'firefox') return firefoxBookmarks(src.dir)
  if (src.kind === 'safari') return safariBookmarks()
  return { bar: [], other: [] }
}

module.exports = { scan, loadBookmarks, parseBookmarksHtml, bookmarksToHtml, count }
