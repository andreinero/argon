// ─────────────────────────────────────────────────────────────
//  Argon – main process
// ─────────────────────────────────────────────────────────────
const {
  app, BrowserWindow, WebContentsView, session, ipcMain, Menu, dialog, shell,
  protocol, clipboard, nativeTheme, net, nativeImage, screen,
} = require('electron')
const path = require('path')
const fs = require('fs')
const { pathToFileURL } = require('url')
const brand = require('./brand')

app.setName(brand.name)
app.setPath('userData', process.env.ARGON_TEST
  ? path.join(process.env.ARGON_TEST, 'profile') // throwaway profile for automated tests
  : path.join(app.getPath('appData'), brand.name))

const privacy = require('./privacy')
privacy.applySwitches(app)
if (process.env.ARGON_TEST) {
  // automated tests run behind other windows – keep painting anyway
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
}

const { ElectronChromeExtensions } = require('electron-chrome-extensions')
const cws = require('electron-chrome-web-store')

// must run after electron-chrome-extensions (it registers crx: too)
protocol.registerSchemesAsPrivileged([
  { scheme: brand.scheme, privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
  { scheme: 'crx', privileges: { bypassCSP: true } },
])

const store = require('./store')
const { settings, bookmarks, history, tabSession, windowPlace, homeStore } = store
const { cleanEntries, readPlace, readSession } = require('./tabsession')
const defaultBrowser = require('./defaultbrowser')
const translation = require('./translate')
if (process.env.ARGON_TEST) { // tests never change the real default browser: a stand-in records what would happen
  const f = defaultBrowser.sys
  Object.assign(f, { calls: [], state: {}, isPackaged: () => true, macIs: (s) => !!f.state[s], winChoice: async (s) => f.state['win-' + s],
    macSet: (s) => { f.calls.push('macSet ' + s); return true }, reg: async (a) => { f.calls.push('reg ' + a.join(' ')); return '' }, open: async (u) => { f.calls.push('open ' + u) } })
}
// Third-party cookies: blocked natively by Chromium (zero per-request cost,
// also covers cookies set from JavaScript). Changing it needs a restart.
if (settings.data.blockThirdPartyCookies) app.commandLine.appendSwitch('test-third-party-cookie-phaseout')
const { Shield, hostOf, GOOGLE_SIGNIN, FIREFOX_UA } = require('./shield')
const { Guard } = require('./guard')
const { Updater } = require('./updater')
const guard = new Guard(settings)
const updater = new Updater(settings)
const { Favicons } = require('./favicons')
const favicons = new Favicons(store.JsonStore, settings, privacy.cleanUA)
const importer = require('./importer')

const ROOT = path.join(__dirname, '..')
const UI_HTML = path.join(ROOT, 'ui', 'index.html')
const OVERLAY_HTML = path.join(ROOT, 'ui', 'overlay.html')
const POPOVER_HTML = path.join(ROOT, 'ui', 'popover.html')
const PAGES = path.join(ROOT, 'pages')
const THEMES = path.join(ROOT, 'themes')
const PRELOAD_UI = path.join(__dirname, 'preload-ui.js')
const PRELOAD_TAB = path.join(__dirname, 'preload-tab.js')
const S = brand.scheme
const NEWTAB = `${S}://newtab/`
const EXT_DIR = () => path.join(app.getPath('userData'), 'Extensions')
const LOCAL_EXT_DIR = () => path.join(app.getPath('userData'), 'LocalExtensions')
// Your own add-ons in ./personal (in .gitignore, so never in the public code or a release)
const PERSONAL = path.join(ROOT, 'personal')
let personal = null
try { if (fs.existsSync(path.join(PERSONAL, 'main.js'))) personal = require(path.join(PERSONAL, 'main.js')) } catch (e) { console.error('personal add-ons:', e) }
const isMac = process.platform === 'darwin'

const SEARCH = {
  // suggest: the engine's own type-ahead service (OpenSearch JSON: [query, [suggestions…]])
  google: { name: 'Google', url: 'https://www.google.com/search?q=%s', suggest: 'https://suggestqueries.google.com/complete/search?client=firefox&ie=utf-8&oe=utf-8&q=%s' },
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s', suggest: 'https://duckduckgo.com/ac/?type=list&q=%s' },
  brave: { name: 'Brave Search', url: 'https://search.brave.com/search?q=%s', suggest: 'https://search.brave.com/api/suggest?q=%s' },
  startpage: { name: 'Startpage', url: 'https://www.startpage.com/sp/search?query=%s', suggest: 'https://www.startpage.com/osuggestions?q=%s' },
  mojeek: { name: 'Mojeek', url: 'https://www.mojeek.com/search?q=%s' },
  ecosia: { name: 'Ecosia', url: 'https://www.ecosia.org/search?q=%s', suggest: 'https://ac.ecosia.org/autocomplete?type=list&q=%s' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search?q=%s', suggest: 'https://api.bing.com/osjson.aspx?query=%s' },
}
const engine = () => SEARCH[settings.data.searchEngine] || SEARCH.google
const searchUrl = (q) => engine().url.replace('%s', encodeURIComponent(q))

function resolveInput(text) {
  text = (text || '').trim()
  if (!text) return null
  if (/^[a-z][\w+.-]*:\/\//i.test(text)) return text
  if (/^(about|data|chrome-extension|mailto|file):/i.test(text)) return text
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:]+\])(:\d+)?(\/.*)?$/i.test(text)) return 'http://' + text
  if (!/\s/.test(text) && /^[^\s/?#]+\.[a-z]{2,}\.?(:\d+)?([/?#].*)?$/i.test(text)) return 'https://' + text
  return searchUrl(text)
}

// ─────────────────────────────────────────────────────────────
//  state
// ─────────────────────────────────────────────────────────────
const windows = new Map() // BrowserWindow.id → W
const tabs = new Map() // webContents.id → Tab
const closedTabs = [] // for "reopen closed tab"
const downloads = []
let browserSession, extensions, shield
let privateCount = 0

const winOf = (wc) => {
  for (const w of windows.values()) if (w.win.webContents === wc || w.overlay?.webContents === wc || w.popover?.webContents === wc || w.mini?.webContents === wc) return w
  return null
}
const focusedW = () => {
  const bw = BrowserWindow.getFocusedWindow()
  return (bw && windows.get(bw.id)) || realWindows().pop()
}
const realWindows = () => [...windows.values()].filter((w) => !w.spare) // without the one kept ready for a torn-off tab
const byFocus = () => realWindows().sort((a, b) => (b.focusAt || 0) - (a.focusAt || 0)) // last used first

// ─────────────────────────────────────────────────────────────
//  sessions
// ─────────────────────────────────────────────────────────────
// ── home page customisation ────────────────────────────────
function homeBgFile(key) {
  const f = homes.pictureFile(key)
  if (!fs.existsSync(f)) return null
  const head = fs.readFileSync(f).subarray(0, 16)
  const mime = head[0] === 0x89 ? 'image/png' : head[0] === 0xff ? 'image/jpeg'
    : head.toString('latin1', 0, 4) === 'RIFF' ? 'image/webp' : head.toString('latin1', 0, 3) === 'GIF' ? 'image/gif'
    : head.toString('latin1', 4, 12).includes('ftyp') ? 'image/avif' : 'image/png'
  return { path: f, mime }
}
const WIDGET_TYPES = new Set(['element', 'search', 'clock', 'greeting', 'stats', 'topsites', 'bookmarks', 'links', 'note', 'divider', 'weather', 'calendar', 'news', 'todo', 'timer'])
function sanitizeHome(cfg) {
  if (!cfg || typeof cfg !== 'object') throw new Error('bad config')
  const json = JSON.stringify(cfg)
  if (json.length > 200_000) throw new Error('config too large')
  const color = (c) => (typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c) ? c : '')
  const st = cfg.style || {}
  const art = typeof st.art === 'string' && /^[a-z]+$/.test(st.art) && fs.existsSync(path.join(ROOT, 'assets', 'home', st.art + '.jpg')) ? st.art : ''
  const bgFile = typeof st.bgFile === 'string' && /^[a-z0-9]{1,12}$/.test(st.bgFile) ? st.bgFile : ''
  const num = (v, lo, hi, d) => (typeof v === 'number' && v >= lo && v <= hi ? v : d)
  const pick = (v, opts, d) => (opts.includes(v) ? v : d)
  const style = {
    bg: color(st.bg), fg: color(st.fg), accent: color(st.accent), card: color(st.card),
    art, bgFile, // a wallpaper that comes with Argon, or your own picture
    image: !!st.image && (!!art || !!homeBgFile(bgFile)), imageDim: num(st.imageDim, 0, 90, 25), imageBlur: num(st.imageBlur, 0, 40, 0),
    font: pick(st.font, ['theme', 'sans', 'helvetica', 'mono', 'rounded', 'serif', 'condensed', 'futura', 'avenir', 'gill', 'optima',
      'didot', 'baskerville', 'georgia', 'typewriter', 'courier', 'copperplate', 'chalkboard', 'marker', 'impact', 'custom'], 'theme'),
    customFont: typeof st.customFont === 'string' ? st.customFont.replace(/[^\w \-.]/g, '').slice(0, 60) : '',
    align: pick(st.align, ['center', 'top'], 'center'),
    width: pick(st.width, ['narrow', 'normal', 'wide', 'full'], 'normal'),
    radius: num(st.radius, -1, 40, -1), border: num(st.border, -1, 8, -1),
    shadow: st.shadow !== false, scale: num(st.scale, 70, 150, 100), gap: num(st.gap, 0, 120, 36),
    motion: st.motion !== false,
    layout: pick(st.layout, ['stack', 'free'], 'stack'),
    refW: num(st.refW, 300, 10000, 0), refH: num(st.refH, 200, 8000, 0), // the page size a free layout was arranged on
  }
  const widgets = (Array.isArray(cfg.widgets) ? cfg.widgets : []).slice(0, 40)
    .filter((w) => w && WIDGET_TYPES.has(w.type))
    .map((w) => {
      const out = {}
      for (const [k, v] of Object.entries(w)) {
        if (k === 'items' && Array.isArray(v)) {
          out.items = v.slice(0, 40).filter((i) => i && typeof i.url === 'string' && /^https?:\/\//i.test(i.url))
            .map((i) => ({ title: String(i.title || '').slice(0, 80), url: i.url.slice(0, 2000) }))
        } else if (['string', 'number', 'boolean'].includes(typeof v)) out[k] = typeof v === 'string' ? v.slice(0, 5000) : v
      }
      out.id = String(w.id || Math.random().toString(36).slice(2)).slice(0, 40)
      return out
    })
  // which ready-made design this page started from (marks it in Customize)
  return { widgets, style, ...(typeof cfg.design === 'string' && /^[a-z]{1,20}$/.test(cfg.design) ? { design: cfg.design } : {}) }
}
const homes = require('./homepages')({ store: homeStore, settings, sanitize: sanitizeHome, dir: app.getPath('userData') })

function serveInternal(ses) {
  ses.protocol.handle(S, async (req) => {
    const u = new URL(req.url)
    let file
    if (u.pathname === '/user-bg') {
      const bg = homeBgFile(u.searchParams.get('f'))
      if (!bg) return new Response('', { status: 404 })
      return new Response(fs.readFileSync(bg.path), { headers: { 'Content-Type': bg.mime, 'Cache-Control': 'no-store' } })
    }
    if (u.hostname === 'themes' || u.pathname.startsWith('/themes/')) file = path.join(THEMES, path.basename(u.pathname))
    else if (u.pathname.startsWith('/assets/icons/')) file = path.join(ROOT, 'assets', 'icons', path.basename(u.pathname))
    else if (u.pathname.startsWith('/assets/home/')) file = path.join(ROOT, 'assets', 'home', path.basename(u.pathname))
    else if (u.hostname === 'assets' || u.pathname.startsWith('/assets/')) file = path.join(ROOT, 'assets', path.basename(u.pathname))
    else if (u.pathname.startsWith('/personal/')) file = path.join(PERSONAL, path.basename(u.pathname))
    else {
      const page = u.hostname || 'newtab'
      const rel = u.pathname === '/' ? `${page}.html` : path.basename(u.pathname)
      file = path.join(PAGES, rel)
    }
    if (!file.startsWith(ROOT) || !fs.existsSync(file)) return new Response('Not found', { status: 404 })
    const res = await net.fetch(pathToFileURL(file).toString())
    const headers = new Headers(res.headers)
    headers.set('Content-Security-Policy', "frame-ancestors 'none'")
    headers.set('Cache-Control', 'no-store') // always serve the current version of internal pages
    return new Response(res.body, { status: 200, headers })
  })
}

function setupSession(ses, { isPrivate }) {
  privacy.hardenSession(ses, settings, { isPrivate })
  shield.attach(ses)
  serveInternal(ses)
  ses.on('will-download', onDownload)
}

// ─────────────────────────────────────────────────────────────
//  windows
// ─────────────────────────────────────────────────────────────
// adopt/from: take over a live tab from another window · restore: a saved window from last time
function createWindow({ isPrivate = false, url, bounds, adopt, from, restore, spare = false, onReady } = {}) {
  if (from) isPrivate = from.isPrivate
  // with no other window open, the new one opens where the last one was
  let place = restore
  if (!restore && !from && !bounds && !realWindows().some((x) => isPrivate || !x.isPrivate)) {
    place = readPlace(windowPlace.data)
    bounds = visibleBounds(place.bounds)
  }
  const dark = nativeTheme.shouldUseDarkColors
  const win = new BrowserWindow({
    width: bounds?.width || 1320, height: bounds?.height || 860,
    x: bounds?.x, y: bounds?.y,
    minWidth: 420, minHeight: 300,
    show: false,
    title: brand.name,
    backgroundColor: isPrivate ? '#111111' : dark ? '#0c0c0c' : '#f2f1ec',
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    trafficLightPosition: { x: 14, y: 12 },
    titleBarOverlay: isMac ? undefined : { color: '#00000000', symbolColor: '#888888', height: 36 },
    webPreferences: { preload: PRELOAD_UI, sandbox: false, contextIsolation: true, spellcheck: false },
    ...(windowIcon() ? { icon: windowIcon() } : {}),
  })
  let ses = browserSession
  if (from) ses = from.ses // a tab can't change its session, so a torn-off private tab shares its window's
  else if (isPrivate) {
    ses = session.fromPartition(`${S}-private-${++privateCount}`) // in-memory only
    setupSession(ses, { isPrivate: true })
  }
  const w = { win, ses, isPrivate, tabs: [], active: null, chromeH: 84, chromeL: 0, overlay: null, overlayRect: null, fullscreenTab: null, ready: false, settled: false, restore, spare, focusAt: 0, maximized: !!place?.maximized, normal: place?.bounds && bounds }
  windows.set(win.id, w)

  win.loadFile(UI_HTML, { query: { private: isPrivate ? '1' : '0', theme: settings.data.theme } })
  win.webContents.once('did-finish-load', () => {
    w.ready = true
    if (spare) { pushState(w, 0); w.onLoaded?.(); return }
    if (adopt) return adoptTab(w, adopt, from, onReady)
    if (restore) { restoreTabs(w, restore); w.restore = null } else createTab(w, url || homeUrl())
    if (place?.maximized) win.maximize()
    // pages are shown once the toolbar has reported its final height (see 'chrome-height'),
    // so the first page doesn't visibly shrink and shift a moment after opening
    setTimeout(() => settle(w), 700)
    if (process.env.ARGON_TEST) win.showInactive() // tests never steal focus
    else win.show()
    if (place?.fullscreen) goFullscreen(win)
    onReady?.(w)
  })
  win.on('resize', () => { layout(w); hidePopover(w); saveSession(); savePlace(w) })
  win.on('move', () => { saveSession(); savePlace(w) })
  // three-finger swipe (when macOS is set to "swipe with three fingers")
  win.on('swipe', (e, dir) => {
    const nh = w.active?.wc.navigationHistory
    if (dir === 'right' && nh?.canGoBack()) nh.goBack()
    if (dir === 'left' && nh?.canGoForward()) nh.goForward()
  })
  // re-fit the page once the fullscreen animation has finished
  win.on('enter-full-screen', () => { layout(w); pushState(w); savePlace(w); setTimeout(() => layout(w), 300) })
  win.on('leave-full-screen', () => {
    // the window left fullscreen some other way (F11, Windows key shortcuts…) while a video was
    // fullscreen: take the video out too, or the toolbar would stay hidden
    if (w.fullscreenTab) {
      const ft = w.fullscreenTab
      w.fullscreenTab = null; w.htmlFs = false
      if (!ft.wc.isDestroyed()) ft.wc.executeJavaScript('document.fullscreenElement && document.exitFullscreen()').catch(() => {})
    }
    layout(w); pushState(w); savePlace(w); setTimeout(() => layout(w), 300)
  })
  win.on('focus', () => { w.focusAt = Date.now(); if (w.active) w.active.wc.focus?.() })
  win.on('close', () => {
    if (isPrivate) return
    const last = !realWindows().some((x) => x !== w && !x.isPrivate)
    if (!last) return
    writePlace(w)
    // closing the last window keeps its tabs for next time; closing the last tab leaves nothing to keep
    if (w.tabs.length || w.restore) writeSession()
    else if (!sessionHeld()) { tabSession.last = ''; tabSession.reset() }
  })
  win.on('closed', () => {
    for (const t of [...w.tabs]) destroyTab(t, { remember: false })
    windows.delete(win.id)
    if (!isPrivate) saveSession()
    if (spareW === w) spareW = null
    else if (spareW && (!realWindows().length || spareW.isPrivate)) spareW.win.destroy()
    if (isPrivate && ![...windows.values()].some((x) => x.ses === ses)) { ses.clearStorageData().catch(() => {}); ses.clearCache().catch(() => {}) }
  })
  return w
}

const homeUrl = () => settings.data.homeUrl || NEWTAB

// ── app icon (Settings › Appearance) ─────────────────────────
// The Dock icon is swapped straight away; the icon Finder/Launchpad/the Dock show while
// Argon is closed is set on the app itself (a standard macOS custom icon, like pasting one
// in Get Info). An update replaces the app, so the choice is re-applied on the next start.
const APP_ICONS = [['classic', 'Classic'], ['plain', 'Plain'], ['midnight', 'Midnight'], ['paper', 'Paper'], ['signal', 'Signal'], ['mono', 'Mono'], ['ocean', 'Ocean'], ['neon', 'Neon']]
const CUSTOM_ICON = () => path.join(app.getPath('userData'), 'custom-icon.png')
const iconFile = (id) => id === 'custom' ? CUSTOM_ICON() : path.join(ROOT, 'assets', 'icons', `${APP_ICONS.some(([k]) => k === id) ? id : 'classic'}.png`)
const appBundle = () => (app.isPackaged && isMac ? path.resolve(process.execPath, '..', '..', '..') : null)
function setBundleIcon(file) {
  const bundle = appBundle()
  if (!bundle) return
  // macOS's own API (NSWorkspace setIcon) via JavaScript for Automation; nil removes the custom icon
  const js = `ObjC.import('AppKit'); $.NSWorkspace.sharedWorkspace.setIconForFileOptions(${file ? `$.NSImage.alloc.initWithContentsOfFile(${JSON.stringify(file)})` : '$()'}, ${JSON.stringify(bundle)}, 0)`
  require('child_process').execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', js], () => {})
}
function applyAppIcon({ startup = false } = {}) {
  if (process.platform === 'win32') return applyWinIcon()
  if (!isMac) return
  let id = settings.data.appIcon || 'classic'
  if (id === 'custom' && !fs.existsSync(CUSTOM_ICON())) id = 'classic'
  const img = nativeImage.createFromPath(iconFile(id))
  if (!img.isEmpty()) app.dock?.setIcon(img)
  const bundle = appBundle()
  if (!bundle) return
  const hasCustom = fs.existsSync(path.join(bundle, 'Icon\r'))
  if (id === 'classic') { if (hasCustom || !startup) setBundleIcon(null) }
  else if (!startup || !hasCustom) setBundleIcon(iconFile(id))
}

// Windows has no Dock: the chosen icon goes on Argon's windows (taskbar, Alt+Tab) and on its
// shortcuts (Desktop, Start menu, pinned to the taskbar), which point at an .ico Argon writes.
// The installer's shortcuts are recreated by an update, so this runs again on every start.
function chosenIcon() {
  let id = settings.data.appIcon || 'classic'
  if (id === 'custom' && !fs.existsSync(CUSTOM_ICON())) id = 'classic'
  return id
}
function windowIcon() {
  if (process.platform !== 'win32' || chosenIcon() === 'classic') return null
  const img = nativeImage.createFromPath(iconFile(chosenIcon()))
  return img.isEmpty() ? null : img
}
function writeIco(img, file) {
  const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]
  const pngs = sizes.map((n) => img.resize({ width: n, height: n, quality: 'best' }).toPNG())
  const head = Buffer.alloc(6 + 16 * sizes.length)
  head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4)
  let off = head.length
  sizes.forEach((n, i) => {
    const e = 6 + i * 16
    head.writeUInt8(n % 256, e); head.writeUInt8(n % 256, e + 1) // 0 means 256
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6)
    head.writeUInt32LE(pngs[i].length, e + 8); head.writeUInt32LE(off, e + 12)
    off += pngs[i].length
  })
  fs.writeFileSync(file, Buffer.concat([head, ...pngs]))
}
function argonShortcuts() {
  const appData = process.env.APPDATA || app.getPath('appData')
  const dirs = [app.getPath('desktop'), path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(appData, 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar')]
  const exe = process.execPath.toLowerCase(), out = []
  for (const dir of dirs) {
    let names = []
    try { names = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.lnk')) } catch { continue }
    for (const f of names) {
      try { const s = shell.readShortcutLink(path.join(dir, f)); if ((s.target || '').toLowerCase() === exe) out.push({ file: path.join(dir, f), icon: s.icon || '' }) } catch {}
    }
  }
  return out
}
function applyWinIcon() {
  const img = windowIcon()
  for (const w of windows.values()) if (!w.win.isDestroyed()) w.win.setIcon(img || nativeImage.createFromPath(iconFile('classic')))
  if (!app.isPackaged) return
  try {
    const id = chosenIcon()
    let want = process.execPath
    if (img) {
      const dir = path.join(app.getPath('userData'), 'AppIcons')
      // a new file name for every icon, because Windows caches icons by file name
      const stamp = id === 'custom' ? '-' + Math.round(fs.statSync(CUSTOM_ICON()).mtimeMs) : ''
      want = path.join(dir, `argon-${id}${stamp}.ico`)
      if (!fs.existsSync(want)) {
        fs.mkdirSync(dir, { recursive: true })
        for (const f of fs.readdirSync(dir)) if (f.endsWith('.ico')) fs.rmSync(path.join(dir, f), { force: true })
        writeIco(img, want)
      }
    }
    let changed = false
    for (const s of argonShortcuts()) {
      const now = (s.icon || process.execPath).toLowerCase()
      if (now === want.toLowerCase()) continue
      if (shell.writeShortcutLink(s.file, 'update', { icon: want, iconIndex: 0 })) changed = true
    }
    // ask Explorer to redraw icons it has cached
    if (changed) require('child_process').execFile(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'ie4uinit.exe'), ['-show'], () => {})
  } catch (e) { console.error('app icon:', e) }
}

function layout(w) {
  layoutViews(w)
  placeMini(w)
}
function layoutViews(w) {
  if (w.win.isDestroyed()) return
  const [W, H] = w.win.getContentSize()
  const area = { x: w.chromeL, y: w.chromeH, width: Math.max(0, W - w.chromeL), height: Math.max(0, H - w.chromeH) }
  const s = splitOf(w.active)
  const prev = JSON.stringify(w.splitRects || null)
  w.splitRects = null
  if (w.fullscreenTab) {
    for (const x of w.attached || []) if (x !== w.fullscreenTab) x.view.setBounds({ x: 0, y: 0, width: 0, height: 0 })
    w.fullscreenTab.view.setBounds({ x: 0, y: 0, width: W, height: H })
  } else if (s) {
    // two panes with a draggable gap between them; the active pane gets a frame
    const G = 8, B = 2
    let ra, rb, div
    if (!s.vertical) {
      const aw = Math.round((area.width - G) * s.ratio)
      ra = { x: area.x, y: area.y, width: aw, height: area.height }
      div = { x: area.x + aw, y: area.y, width: G, height: area.height }
      rb = { x: area.x + aw + G, y: area.y, width: area.width - aw - G, height: area.height }
    } else {
      const ah = Math.round((area.height - G) * s.ratio)
      ra = { x: area.x, y: area.y, width: area.width, height: ah }
      div = { x: area.x, y: area.y + ah, width: area.width, height: G }
      rb = { x: area.x, y: area.y + ah + G, width: area.width, height: area.height - ah - G }
    }
    const inset = (r) => ({ x: r.x + B, y: r.y + B, width: Math.max(0, r.width - 2 * B), height: Math.max(0, r.height - 2 * B) })
    s.a.view.setBounds(inset(ra))
    s.b.view.setBounds(inset(rb))
    w.splitRects = { a: ra, b: rb, divider: div, area, vertical: !!s.vertical, active: w.active === s.a ? 'a' : 'b' }
  } else if (w.active) {
    w.active.view.setBounds(area)
  }
  if (w.overlay && w.overlayRect) w.overlay.setBounds(w.overlayRect)
  if (JSON.stringify(w.splitRects) !== prev) pushState(w)
}

// ── split view ─────────────────────────────────────
const splitOf = (t) => (t && t.w.splits ? t.w.splits.find((s) => s.a === t || s.b === t) : null)
function visibleTabs(w) {
  const s = splitOf(w.active)
  return s ? [s.a, s.b] : w.active ? [w.active] : []
}
// attach exactly the views that should be on screen (1 tab, or both halves of a split)
function settle(w) {
  if (w.settled || w.win.isDestroyed()) return
  w.settled = true
  showViews(w)
}
function showViews(w) {
  if (w.win.isDestroyed()) return
  const want = new Set(w.settled ? visibleTabs(w) : [])
  for (const x of w.attached || []) {
    if (!want.has(x) && !x.wc.isDestroyed()) { try { w.win.contentView.removeChildView(x.view) } catch {} }
  }
  for (const x of want) { wakeTab(x); w.win.contentView.addChildView(x.view) }
  w.attached = want
  if (w.overlay) w.win.contentView.addChildView(w.overlay) // keep floating panels on top
  if (w.popover && w.popoverOpen) w.win.contentView.addChildView(w.popover)
  if (w.mini && w.miniShown) w.win.contentView.addChildView(w.mini)
  layout(w)
  if (tabs.size && [...tabs.values()].some((x) => x.media)) miniWake() // switched tabs: maybe show/hide the mini player
}
function splitWith(w, first, second) {
  if (!first || !second || first === second) return
  w.splits = (w.splits || []).filter((s) => ![s.a, s.b].some((x) => x === first || x === second))
  // keep the pair side by side in the tab strip
  w.tabs.splice(w.tabs.indexOf(second), 1)
  w.tabs.splice(w.tabs.indexOf(first) + 1, 0, second)
  w.splits.push({ a: first, b: second, ratio: 0.5, vertical: false })
  selectTab(second)
}
function splitNew(w, url) {
  const cur = w.active
  if (!cur) return
  if (splitOf(cur)) return unsplit(cur)
  const t = createTab(w, url || homeUrl(), { active: false })
  splitWith(w, cur, t)
}
function unsplit(t) {
  const w = t.w
  w.splits = (w.splits || []).filter((s) => s.a !== t && s.b !== t)
  showViews(w)
  pushState(w)
}
function splitMenu(w) {
  const s = splitOf(w.active)
  if (!s) return splitNew(w)
  Menu.buildFromTemplate([
    { label: 'Swap sides', click: () => { [s.a, s.b] = [s.b, s.a]; const i = w.tabs.indexOf(s.b); w.tabs.splice(i, 1); w.tabs.splice(w.tabs.indexOf(s.a) + 1, 0, s.b); layout(w); pushState(w) } },
    { label: 'Side by side', type: 'radio', checked: !s.vertical, click: () => { s.vertical = false; layout(w) } },
    { label: 'Top and bottom', type: 'radio', checked: !!s.vertical, click: () => { s.vertical = true; layout(w) } },
    { label: 'Equal sizes', click: () => { s.ratio = 0.5; layout(w) } },
    { type: 'separator' },
    { label: 'Exit split view', click: () => unsplit(w.active) },
  ]).popup({ window: w.win })
}

// ─────────────────────────────────────────────────────────────
//  tabs
// ─────────────────────────────────────────────────────────────
let addingTab = false
function createTab(w, url, { active = true, index, webContents, webPreferences, opener, sleep } = {}) {
  const view = new WebContentsView({
    ...(webContents ? { webContents } : {}),
    webPreferences: {
      ...(webPreferences || {}),
      session: w.ses,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: PRELOAD_TAB,
      spellcheck: true,
      scrollBounce: true,
    },
  })
  view.setBackgroundColor('#ffffffff')
  const wc = view.webContents
  const t = { id: wc.id, view, wc, w, title: 'New tab', url: url || '', favicon: null, loading: !!url, audible: false, muted: false }
  if (sleep) { // brought back from last time: looks normal in the tab strip, loads when you open it
    const e = sleep.entries[sleep.index]
    Object.assign(t, { sleep, url: e.url, title: e.url.startsWith(NEWTAB) ? 'New tab' : e.title || e.url })
    if (sleep.muted) wc.setAudioMuted(true)
  }
  tabs.set(t.id, t)

  let at = index
  if (at == null) {
    const ref = opener || w.active
    at = ref ? w.tabs.indexOf(ref) + 1 : w.tabs.length
    if (opener) while (at < w.tabs.length && w.tabs[at].openerId === opener.id) at++
  }
  t.openerId = opener?.id
  w.tabs.splice(Math.min(at, w.tabs.length), 0, t)

  wireTab(t)
  if (process.env.ARGON_TEST) wc.setAudioMuted(true) // automated tests stay silent
  if (!w.isPrivate) {
    // the extensions library treats every new tab as the active one; a tab opened in the background isn't
    addingTab = true
    try { extensions.addTab(wc, w.win) } finally { addingTab = false }
    if (!active && w.active) extensions.selectTab(w.active.wc)
  }
  if (url) loadIn(t, url)
  if (active || !w.active) selectTab(t)
  else pushState(w)
  return t
}

// put a live tab into a window that was just made for it
function adoptTab(w, t, from, onReady) {
  if (!tabs.has(t.id)) { w.win.destroy(); onReady?.(null); return } // the page closed itself meanwhile
  // Same toolbar as the window it came from, so the page can go straight to its place. The new
  // toolbar's own reports only count once it has settled (the bookmarks bar appears a bit later).
  w.chromeH = from.chromeH; w.chromeL = from.chromeL; w.settled = true
  w.holdInsets = true
  setTimeout(() => {
    w.holdInsets = false
    if (w.lateInsets && !w.win.isDestroyed()) { [w.chromeH, w.chromeL] = w.lateInsets; layout(w) }
  }, 500)
  moveTab(t, w, 0, { focus: false })
  w.win.showInactive() // keeps the mouse drag going; the window is focused when the tab is dropped
  w.win.moveTop()
  w.focusAt = Date.now()
  onReady?.(w)
}

// ── moving a live tab to another window ────────────────────────
// The page itself moves (nothing reloads: videos keep playing, forms stay filled in).
function moveTab(t, to, index = to.tabs.length, { focus = true } = {}) {
  const from = t.w
  if (from === to || from.ses !== to.ses || t.wc.isDestroyed() || from.fullscreenTab === t) return false
  hideOverlay(from); hidePopover(from)
  if (from.findOpen && from.active === t) { from.findOpen = false; t.wc.stopFindInPage('clearSelection'); from.win.webContents.send('find-close') }
  const i = from.tabs.indexOf(t), split = splitOf(t)
  const partner = split ? (split.a === t ? split.b : split.a) : null
  if (split) from.splits = from.splits.filter((s) => s !== split)
  from.attached?.delete(t)
  from.tabs.splice(i, 1)
  try { from.win.contentView.removeChildView(t.view) } catch {}

  t.w = to
  t.openerId = undefined
  to.tabs.splice(Math.max(0, Math.min(index, to.tabs.length)), 0, t)
  if (!to.isPrivate) extMoveTab(t, from, to, i)

  if (from.active === t) {
    from.active = null
    const next = partner || from.tabs[Math.min(i, from.tabs.length - 1)]
    if (next) selectTab(next, { focus: false })
  } else if (split) showViews(from)
  selectTab(t, { focus })
  if (from.tabs.length) pushState(from)
  else from.win.close() // its only tab left
  return true
}
// tell extensions too (the library has no "move" of its own; it would see a closed tab otherwise)
function extMoveTab(t, from, to, oldPosition) {
  const { store: st, router } = extensions.ctx || {}
  if (!st?.tabToWindow) return
  try {
    if (st.windowToActiveTab.get(from.win) === t.wc) st.windowToActiveTab.delete(from.win)
    st.tabToWindow.set(t.wc, to.win)
    st.addWindow(to.win)
    if (!from.tabs.length) st.windows.delete(from.win)
    st.tabDetailsCache.delete(t.id)
    st.windowDetailsCache.delete(from.win.id); st.windowDetailsCache.delete(to.win.id)
    router.broadcastEvent('tabs.onDetached', t.id, { oldWindowId: from.win.id, oldPosition })
    router.broadcastEvent('tabs.onAttached', t.id, { newWindowId: to.win.id, newPosition: to.tabs.indexOf(t) })
  } catch (e) { console.error('extension tab move:', e) }
}

// ── dragging a tab out of the strip ────────────────────────────
// The strip it came from keeps getting the mouse events and reports them here ('tab-drag').
// `float` is the window hanging on the cursor; dropping it on another window's tab strip
// moves the tab in there.
let tabDrag = null
let testCursor = null // automated tests never touch the real mouse
const cursorPos = () => testCursor || screen.getCursorScreenPoint()
// ── where the window was ───────────────────────────────────────
// Kept apart from the tabs, so a window opens where the last one was also when Argon starts with
// the home page. Private windows are never recorded.
function placeOf(w) {
  const { win } = w
  // a window that is only fullscreen because of a video isn't a fullscreen window
  const fullscreen = win.isFullScreen() && !w.htmlFs
  if (!win.isFullScreen() && !win.isMinimized()) { // else: as it was before
    w.maximized = win.isMaximized()
    if (!w.maximized) w.normal = win.getBounds()
  }
  let bounds = w.normal || normalBounds(w)
  if (win.isFullScreen() || win.isMaximized()) {
    // it may have moved to another monitor since it was last small: come back on the one it fills
    const here = screen.getDisplayMatching(win.getBounds())
    if (bounds.width < 420 || bounds.height < 300) bounds = centered(1320, 860, here.workArea)
    else if (screen.getDisplayMatching(bounds).id !== here.id) bounds = centered(bounds.width, bounds.height, here.workArea)
  }
  return { bounds, maximized: !!w.maximized, fullscreen }
}
function centered(w, h, a) {
  const width = Math.max(420, Math.min(w, a.width)), height = Math.max(300, Math.min(h, a.height))
  return { x: a.x + Math.round((a.width - width) / 2), y: a.y + Math.round((a.height - height) / 2), width, height }
}
function savePlace(w) {
  if (w.isPrivate || w.spare) return
  clearTimeout(w.placeTimer)
  w.placeTimer = setTimeout(() => writePlace(w), 500) // once the window has come to rest
}
function writePlace(w = byFocus().find((x) => !x.isPrivate)) {
  if (!w || w.win.isDestroyed() || !w.win.isVisible() || sessionHeld()) return
  const place = placeOf(w)
  if (JSON.stringify(place) === JSON.stringify(windowPlace.data)) return
  windowPlace.data = place
  try { windowPlace.flush() } catch (e) { console.error('saving the window position:', e.message) }
}
// one at a time: macOS ignores a second window that asks while the first is still moving
let fullscreenTurn = Promise.resolve()
function goFullscreen(win) {
  fullscreenTurn = fullscreenTurn.then(() => new Promise((done) => {
    if (win.isDestroyed() || win.isFullScreen()) return done()
    win.once('enter-full-screen', done)
    setTimeout(done, 3000)
    win.setFullScreen(true)
  }))
}

const normalBounds = (w) => (w.win.isMaximized() || w.win.isFullScreen() || w.win.isMinimized() ? w.win.getNormalBounds() : w.win.getBounds())

function tabDragStart(w, t, g) {
  if (tabDrag) tabDragEnd()
  if (!t || t.w !== w || !g || ![g.x, g.y, g.stripW, g.stripH].every(Number.isFinite)) return
  const d = (tabDrag = { t, src: w, off: { x: Math.round(g.x), y: Math.round(g.y) }, strip: { w: g.stripW, h: g.stripH }, float: null, over: null, ended: false, heard: Date.now() })
  // Follow the mouse from here, so a busy tab strip can't make the window lag behind. Only while
  // the strip still reports movement: if its release event ever got lost, the window just stays put.
  let at = ''
  d.timer = setInterval(() => {
    const c = cursorPos(), now = `${c.x},${c.y}`
    if (tabDrag !== d || d.src.win.isDestroyed()) return clearInterval(d.timer)
    if (now !== at && Date.now() - d.heard < 1000) tabDragMove()
    at = now
  }, 8)
  // the old window may end up fully covered by the new one; it must keep reporting the mouse
  w.win.webContents.setBackgroundThrottling(false)
  if (w.win.isFullScreen()) { d.wait = true; return } // a new window can't float over a fullscreen space: open it on drop
  if (w.tabs.length === 1) {
    if (w.win.isMaximized()) w.win.unmaximize()
    hidePopover(w); hideOverlay(w)
    d.float = w
    return tabDragMove()
  }
  openFloat(d)
}
// opening a window takes a moment, so one is prepared as soon as a tab starts being dragged
let spareW = null, spareTimer = null
function prepareWindow(from) {
  clearTimeout(spareTimer)
  if (spareW && spareW.ses !== from.ses) spareW.win.destroy()
  if (!spareW && from.tabs.length > 1 && !from.win.isFullScreen()) {
    const { width, height } = normalBounds(from)
    spareW = createWindow({ from, spare: true, bounds: { width, height } })
  }
  spareTimer = setTimeout(() => spareW?.win.destroy(), 20000)
}
function openWindowFor(t, bounds, onReady) {
  const w = spareW, from = t.w
  if (!w || w.win.isDestroyed() || w.ses !== from.ses) return createWindow({ adopt: t, from, bounds, onReady })
  spareW = null
  w.spare = false
  w.win.setBounds(bounds)
  if (w.ready) adoptTab(w, t, from, onReady)
  else w.onLoaded = () => adoptTab(w, t, from, onReady)
}
function openFloat(d) {
  const c = cursorPos(), { width, height } = normalBounds(d.src)
  openWindowFor(d.t, { x: c.x - d.off.x, y: c.y - d.off.y, width, height }, (w) => {
    d.float = w
    if (!w) { if (tabDrag === d) tabDrag = null; return }
    if (tabDrag === d) tabDragMove() // the mouse went on while the window was opening
    if (d.ended) tabDragDrop(d)
  })
}
function tabDragMove() {
  const d = tabDrag
  if (!d?.float || d.float.win.isDestroyed()) return
  const c = cursorPos()
  d.float.win.setPosition(c.x - d.off.x, c.y - d.off.y)
  const over = dropWindow(d, c)
  if (d.over && d.over !== over && !d.over.win.isDestroyed()) d.over.win.webContents.send('tab-drop', null)
  if (over !== d.over) d.float.win.setOpacity(over ? 0.55 : 1) // see-through, so the strip below stays visible
  if (over) {
    if (d.over !== over) over.dropIndex = undefined // its tab strip answers with 'drop-index'
    const b = over.win.getContentBounds()
    over.win.webContents.send('tab-drop', { x: c.x - b.x, y: c.y - b.y })
  }
  d.over = over
}
// the window whose tab strip is under the cursor, unless another window lies on top of it there
function dropWindow(d, c) {
  const hit = byFocus().find((x) => {
    if (x === d.float || x.win.isDestroyed() || !x.win.isVisible() || x.win.isMinimized() || x.win.isFullScreen()) return false
    const b = x.win.getBounds()
    return c.x >= b.x && c.x < b.x + b.width && c.y >= b.y && c.y < b.y + b.height
  })
  if (!hit || hit.ses !== d.t.w.ses) return null
  const b = hit.win.getContentBounds()
  const inStrip = settings.data.tabLayout === 'side' ? c.x < b.x + d.strip.w : c.y < b.y + d.strip.h
  return inStrip ? hit : null
}
function tabDragEnd() {
  const d = tabDrag
  if (!d) return
  d.ended = true
  clearInterval(d.timer)
  tabDragMove()
  if (!d.src.win.isDestroyed()) d.src.win.webContents.setBackgroundThrottling(true)
  if (d.wait) { d.wait = false; openFloat(d); return }
  if (d.float) tabDragDrop(d) // otherwise its window is still opening and finishes this itself
}
function tabDragDrop(d) {
  if (tabDrag === d) tabDrag = null
  const { float, over, t } = d
  if (!float || float.win.isDestroyed()) return
  if (over && !over.win.isDestroyed()) {
    over.win.webContents.send('tab-drop', null)
    if (tabs.has(t.id) && moveTab(t, over, over.dropIndex)) return over.win.focus()
  }
  float.win.setOpacity(1)
  if (process.env.ARGON_TEST) return
  float.win.focus()
  float.active?.wc.focus()
}
/** "Move to new window" in the tab menu */
function tabToNewWindow(t) {
  const { x, y, width, height } = normalBounds(t.w)
  openWindowFor(t, { x: x + 28, y: y + 28, width, height }, (w) => w && !process.env.ARGON_TEST && w.win.focus())
}

// ── tabs from last time ────────────────────────────────────────
const sessionOn = () => settings.data.startup === 'restore' && !settings.data.clearOnExit
let sessionTimer = null, quitAt = 0
// once Argon is quitting, the windows close one by one: don't record that as "tabs closed".
// (If a page talks you into staying, saving starts again a few seconds later.)
const sessionHeld = () => quitAt && Date.now() - quitAt < 5000
function saveSession() {
  if (!sessionOn() || sessionTimer) return
  sessionTimer = setTimeout(() => { sessionTimer = null; writeSession() }, 1000)
}
function writeSession() {
  if (!sessionOn() || sessionHeld()) return
  const list = byFocus().reverse().filter((w) => !w.isPrivate && !w.win.isDestroyed()).map(savedWindow).filter(Boolean)
  if (!list.length) return // no window open: keep what the last one had
  const json = JSON.stringify(list)
  if (json === tabSession.last) return
  tabSession.last = json
  tabSession.data = { windows: list }
  try { tabSession.flush() } catch (e) { console.error('saving tabs:', e.message) }
}
function savedWindow(w) {
  if (w.restore) return w.restore // still opening
  const at = new Map(), list = []
  for (const t of w.tabs) {
    const s = savedTab(t)
    if (s) { at.set(t, list.length); list.push(s) }
  }
  if (!list.length) return null
  return {
    tabs: list, active: at.get(w.active) ?? 0, ...placeOf(w),
    splits: (w.splits || []).filter((s) => at.has(s.a) && at.has(s.b)).map((s) => ({ a: at.get(s.a), b: at.get(s.b), ratio: s.ratio, vertical: !!s.vertical })),
  }
}
function savedTab(t) {
  if (t.sleep) return { ...t.sleep, muted: t.wc.isAudioMuted() }
  if (t.wc.isDestroyed()) return null
  const nh = t.wc.navigationHistory
  let entries = nh.getAllEntries().map(({ url, title }) => ({ url, title })), index = nh.getActiveIndex()
  if (!entries.length && t.url) { entries = [{ url: t.url, title: t.title }]; index = 0 } // hasn't loaded yet
  if (!settings.data.rememberHistory) { entries = entries.slice(Math.max(0, index), index + 1); index = 0 }
  const r = cleanEntries(entries, index, S)
  return r.entries.length ? { ...r, muted: !process.env.ARGON_TEST && t.wc.isAudioMuted() } : null
}
function restoreTabs(w, saved) {
  // the active tab first: the others are then added around it without ever being shown (or loaded)
  createTab(w, null, { sleep: saved.tabs[saved.active] })
  saved.tabs.forEach((sleep, i) => { if (i !== saved.active) createTab(w, null, { sleep, active: false, index: i }) })
  w.splits = saved.splits.map((s) => ({ ...s, a: w.tabs[s.a], b: w.tabs[s.b] }))
}
function wakeTab(t) {
  const s = t.sleep
  if (!s || t.wc.isDestroyed()) return
  t.sleep = null
  if (s.entries.length < 2) return loadIn(t, t.url)
  t.loading = true
  setGoogleMode(t.wc, isGoogleSignin(t.url))
  // rejects like loadURL when the page can't load; the error page is already handled in wireTab
  try { t.wc.navigationHistory.restore({ entries: s.entries, index: s.index }).catch(() => {}) } catch { loadIn(t, t.url) }
}
// a window saved on a monitor that's gone would open out of sight
function visibleBounds(b) {
  if (!b) return undefined
  const a = screen.getDisplayMatching(b).workArea
  const width = Math.max(420, Math.min(b.width, a.width)), height = Math.max(300, Math.min(b.height, a.height))
  const seen = b.x < a.x + a.width - 80 && b.x + width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 60
  return seen ? { x: b.x, y: b.y, width, height } : centered(width, height, a)
}
/** reopen last time's windows; false if there's nothing to bring back */
function restoreSession(urls = []) {
  if (!sessionOn()) { if (tabSession.data.windows?.length) tabSession.reset(); return false }
  const saved = readSession(tabSession.data, S)
  if (!saved.length) return false
  let left = saved.length
  const opened = saved.map((restore) => createWindow({
    restore, bounds: visibleBounds(restore.bounds),
    onReady: () => {
      if (--left) return
      const last = opened[opened.length - 1] // the one used last
      if (last.win.isDestroyed()) return
      urls.forEach((u) => createTab(last, u))
      if (!process.env.ARGON_TEST) last.win.focus()
    },
  }))
  return true
}

// ── Google sign-in compatibility ───────────────────────────────
// Google blocks sign-in from Electron-based browsers. On its sign-in pages only, the
// tab presents itself as Firefox (the network layer in shield.js also removes the
// Chromium-only "Sec-CH-UA" headers there, so nothing contradicts that).
// Method A ('chrome'): every page gets a real-Chrome-like window.chrome (preload-tab.js),
//   nothing else changes. Method B ('electron'): on Google's sign-in pages only, the
//   tab identifies itself honestly as an Electron-based browser.
const isGoogleSignin = (url) => settings.data.googleSigninFix && settings.data.googleSigninMethod === 'electron' && GOOGLE_SIGNIN.test(hostOf(url))
function setGoogleMode(wc, on) {
  if (!wc || wc.isDestroyed() || !!wc._googleMode === on) return
  wc._googleMode = on
  wc.setUserAgent(on ? (privacy.originalUA() || wc.session.getUserAgent()) : wc.session.getUserAgent())
}
function wireGoogleUA(wc) {
  const sync = (url) => setGoogleMode(wc, isGoogleSignin(url))
  wc.on('will-navigate', (e, url) => sync(url))
  wc.on('will-redirect', (e, url) => sync(url))
  wc.on('did-start-navigation', (e) => { if (e.isMainFrame) sync(e.url) })
  // "Sign in with Google" pop-ups opened by other sites
  wc.on('did-create-window', (win, { url }) => {
    wireGoogleUA(win.webContents)
    if (isGoogleSignin(url)) { setGoogleMode(win.webContents, true); win.webContents.loadURL(url).catch(() => {}) }
  })
}

function loadIn(t, url) {
  if (/^mailto:/i.test(url)) return shell.openExternal(url)
  t.url = url
  setGoogleMode(t.wc, isGoogleSignin(url))
  t.wc.loadURL(url).catch(() => {})
}

function wireTab(t) {
  const { wc } = t
  const push = () => pushState(t.w)

  wireGoogleUA(wc)
  wc.setWindowOpenHandler(({ url, disposition, features }) => {
    if (disposition === 'new-window' && features) {
      // real popup (OAuth / payment windows) – keep it as a small window
      return {
        action: 'allow',
        outlivesOpener: false,
        overrideBrowserWindowOptions: {
          webPreferences: { session: t.w.ses, sandbox: true, contextIsolation: true, preload: PRELOAD_TAB },
          autoHideMenuBar: true,
        },
      }
    }
    return {
      action: 'allow',
      outlivesOpener: true,
      createWindow: (options) => createTab(t.w, null, {
        webContents: options.webContents,
        webPreferences: options.webPreferences,
        active: disposition !== 'background-tab',
        opener: t,
      }).wc,
    }
  })

  wc.on('page-title-updated', (e, title) => {
    t.title = title
    store.updateHistoryTitle(wc.getURL(), title)
    if (t.w.active === t) t.w.win.setTitle(title)
    push()
  })
  wc.on('page-favicon-updated', (e, favs) => {
    t.favicon = favs[0] || null
    if (t.favicon && !t.w.isPrivate) favicons.learn(wc.getURL(), t.favicon)
    push()
  })
  // pinch-to-zoom + smart zoom (off by default in Electron)
  wc.setVisualZoomLevelLimits(1, 5).catch(() => {})
  wc.on('did-start-loading', () => { t.loading = true; push() })
  wc.on('did-stop-loading', () => { t.loading = false; push() })
  wc.on('did-navigate', (e, url) => {
    t.hasVideo = false
    trNavigated(t)
    if (/^https?:/.test(url)) shield.resetTab(wc.id) // a new page starts counting from zero
    if (hostOf(url) !== hostOf(t.url)) t.favicon = null // keep icon on reloads
    t.url = url
    if (!t.w.isPrivate) store.addHistory(url, t.title)
    push()
  })
  wc.on('did-navigate-in-page', (e, url, isMain) => {
    if (!isMain) return
    // app-like sites change pages without loading: look at the language again
    if (trOf(t).state === 'off') { clearTimeout(t.trDetectT); t.trDetectT = setTimeout(() => !wc.isDestroyed() && wc.send('argon-translate', 'detect'), 1200) }
    t.url = url
    if (!t.w.isPrivate) store.addHistory(url, wc.getTitle())
    push()
  })
  wc.on('did-fail-load', (e, code, desc, url, isMain) => {
    if (!isMain || code === -3) return // -3 = aborted
    const danger = guard.pending.get(wc.id)
    if (danger && danger.url === url) {
      guard.pending.delete(wc.id)
      return wc.loadURL(`${S}://danger/?${new URLSearchParams({ u: url, k: danger.kind })}`)
    }
    if (shield.onLoadFailed(wc, url, code)) return
    const q = new URLSearchParams({ u: url, c: String(code), d: desc })
    wc.loadURL(`${S}://error/?${q}`)
  })
  wc.on('render-process-gone', (e, d) => {
    if (d.reason === 'clean-exit') return
    t.crashed = true
    const q = new URLSearchParams({ u: t.url, c: 'crash', d: d.reason })
    setTimeout(() => !wc.isDestroyed() && wc.loadURL(`${S}://error/?${q}`), 50)
  })
  wc.on('audio-state-changed', (e) => {
    t.audible = e.audible; push()
    if (e.audible) { t.media = true; t.mediaPlaying = true; t.mediaAt = Date.now(); miniWake() } // sound = something is playing
    else if (t.media) miniWake()
  })
  wc.on('media-paused', () => { t.mediaPlaying = false; if (t.media) miniWake() })
  // picture-in-picture button appears once a video plays
  wc.on('media-started-playing', () => {
    t.media = true; t.mediaPlaying = true; t.mediaAt = Date.now() // mini player
    miniWake()
    if (t.hasVideo) return
    detectVideo(t).then((v) => { if (v) { t.hasVideo = true; push() } })
  })
  // Boosts: re-apply this site's restyle on every page load
  wc.on('did-navigate', () => { t.boostKey = null; t.scrollKey = null; applyBoost(t) })
  // switch dark mode on as the page starts loading, not after, so it never flashes white
  wc.on('did-start-navigation', (e, url, inPlace, isMain) => {
    const d = e && typeof e.url === 'string' ? e : { url, isSameDocument: inPlace, isMainFrame: isMain }
    if (d.isMainFrame && !d.isSameDocument) prepareDark(t, d.url)
  })
  wc.on('dom-ready', () => { applyBoost(t, { checkDark: true }); if (t.w.tokens) wc.send('argon-gesture-style', t.w.tokens) })
  // Electron puts the window in and out of fullscreen for the video itself. Asking it a second time
  // left its "entering video fullscreen" flag set, so on the way out the page was told it was still
  // fullscreen, and YouTube's button stopped working. htmlFs: the window is only fullscreen for the video
  wc.on('enter-html-full-screen', () => {
    t.w.fullscreenTab = t
    t.w.htmlFs = !t.w.win.isFullScreen()
    layout(t.w); push()
  })
  wc.on('leave-html-full-screen', () => {
    t.w.fullscreenTab = null
    t.w.htmlFs = false
    layout(t.w); push()
  })
  wc.on('found-in-page', (e, r) => {
    t.w.win.webContents.send('find-result', { active: r.activeMatchOrdinal, total: r.matches })
  })
  wc.on('context-menu', (e, p) => contextMenu(t, p))
  wc.on('zoom-changed', (e, dir) => zoom(t, dir === 'in' ? 0.5 : -0.5))
  wc.on('focus', () => {
    if (t.w.overlay) hideOverlay(t.w)
    hidePopover(t.w)
    if (t.w.active !== t && splitOf(t) && splitOf(t) === splitOf(t.w.active)) {
      t.w.active = t
      layout(t.w)
      t.w.win.setTitle(t.title || brand.name)
      if (!t.w.isPrivate) extensions.selectTab(wc)
      pushState(t.w)
    }
  })
  wc.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape' && t.w.findOpen) {
      t.w.win.webContents.send('find-close')
    }
  })
  wc.on('destroyed', () => { if (tabs.has(t.id)) destroyTab(t, { remember: false, destroyed: true }) })
}

function selectTab(t, { focus = true } = {}) {
  const w = t.w
  wakeTab(t)
  // leaving a tab that's playing music/video → show the mini player (checked directly: sites like
  // YouTube don't reliably trigger Chromium's "media started" event)
  const prev = w.active
  if (prev && prev !== t && !prev.wc.isDestroyed() && /^https?:/.test(prev.url || '')) {
    Promise.race([prev.wc.executeJavaScript(`[...document.querySelectorAll('video,audio')].some((m) => !m.paused && !m.ended) || (navigator.mediaSession && navigator.mediaSession.playbackState === 'playing')`), new Promise((r) => setTimeout(() => r(false), 800))])
      .then((playing) => { if (playing || prev.audible) { prev.media = true; prev.mediaPlaying = true; prev.mediaAt = Date.now(); miniWake() } }).catch(() => {})
  }
  if (w.active && w.active !== t && !w.active.wc.isDestroyed() && w.findOpen) w.active.wc.stopFindInPage('clearSelection')
  w.active = t
  showViews(w)
  w.win.setTitle(t.title || brand.name)
  if (!w.isPrivate) extensions.selectTab(t.wc)
  if (!focus) ;
  else if (!t.url || t.url.startsWith(NEWTAB)) w.win.webContents.send('focus-omnibox', { blank: true }) // empty bar, ready to type
  else t.wc.focus()
  pushState(w)
}

function closeTab(t) {
  const w = t.w
  if (w.tabs.length === 1) {
    // closing the last tab closes the window (Chrome behaviour)
    destroyTab(t)
    return w.win.close()
  }
  destroyTab(t)
}

function destroyTab(t, { remember = true, destroyed = false } = {}) {
  const w = t.w
  const i = w.tabs.indexOf(t)
  if (i < 0) return
  if (remember && !w.isPrivate && t.url && !t.url.startsWith(`${S}://`)) {
    closedTabs.push({ url: t.url, winId: w.win.id, index: i })
    if (closedTabs.length > 25) closedTabs.shift()
  }
  const split = splitOf(t)
  const partner = split ? (split.a === t ? split.b : split.a) : null
  if (split) w.splits = w.splits.filter((s) => s !== split)
  w.attached?.delete(t)
  w.tabs.splice(i, 1)
  tabs.delete(t.id)
  if (!w.win.isDestroyed()) {
    try { w.win.contentView.removeChildView(t.view) } catch {}
  }
  if (!destroyed && !t.wc.isDestroyed()) {
    if (!w.isPrivate) try { extensions.removeTab(t.wc) } catch {}
    t.wc.close()
  }
  if (w.active === t) {
    w.active = null
    const next = partner || w.tabs.find((x) => x.id === t.openerId) || w.tabs[Math.min(i, w.tabs.length - 1)]
    if (next && !w.win.isDestroyed()) selectTab(next)
  } else if (split && !w.win.isDestroyed()) showViews(w)
  if (!w.win.isDestroyed()) pushState(w)
}

function zoom(t, delta) {
  if (!t) return
  const z = delta === 0 ? 0 : Math.max(-5, Math.min(5, t.wc.getZoomLevel() + delta))
  t.wc.setZoomLevel(z)
  pushState(t.w)
}

// ─────────────────────────────────────────────────────────────
//  state → UI
// ─────────────────────────────────────────────────────────────
function displayUrl(url) {
  if (!url || url.startsWith(NEWTAB)) return ''
  if (url.startsWith(`${S}://error/`)) {
    try { return new URL(url).searchParams.get('u') || url } catch {}
  }
  return url
}
function realUrl(t) {
  const u = t.wc.isDestroyed() ? t.url : (t.wc.getURL() || t.url)
  return displayUrl(u) || u
}

function snapshot(w) {
  const a = w.active
  const aUrl = a ? displayUrl(a.wc.getURL() || a.url) : ''
  const host = hostOf(aUrl)
  const nh = a?.wc.navigationHistory
  return {
    brand,
    isPrivate: w.isPrivate,
    fullscreen: w.win.isFullScreen(),
    htmlFullscreen: !!w.fullscreenTab,
    tabs: w.tabs.map((t) => ({
      id: t.id,
      title: t.title || displayUrl(t.url) || 'New tab',
      url: displayUrl(t.url),
      favicon: (!t.w.isPrivate && favicons.get(t.url)) || t.favicon,
      loading: t.loading,
      audible: t.audible,
      muted: t.wc.isDestroyed() ? false : t.wc.isAudioMuted(),
      internal: !t.url || t.url.startsWith(`${S}://`),
      split: splitOf(t) ? (splitOf(t).a === t ? 'a' : 'b') : null,
    })),
    splitRects: w.splitRects || null,
    active: a?.id ?? null,
    url: aUrl,
    secure: aUrl.startsWith('https://') || aUrl.startsWith(`${S}://`),
    canGoBack: !!nh?.canGoBack(),
    canGoForward: !!nh?.canGoForward(),
    loading: !!a?.loading,
    hasVideo: !!a?.hasVideo,
    media: settings.data.miniPlayer && miniHasMedia ? { open: !!w.miniShown } : null,
    tabLayout: settings.data.tabLayout,
    vtabWidth: settings.data.vtabWidth,
    vtabCollapsed: settings.data.vtabCollapsed,
    boost: { available: /^https?:/.test(aUrl), on: !!settings.data.boosts[host]?.on },
    translate: a ? trButton(a) : null,
    zoom: a && !a.wc.isDestroyed() ? Math.round(Math.pow(1.2, a.wc.getZoomLevel()) * 100) : 100,
    bookmarked: aUrl ? store.isBookmarked(aUrl) : false,
    shield: {
      enabled: settings.data.adblock,
      paused: shield.isAllowlisted(host),
      blocked: a ? shield.blockedFor(a.id) : 0,
      host,
    },
    update: updater.badge(),
    downloads: downloads.slice(0, 8).map((d) => ({ id: d.id, name: d.name, state: d.state, pct: d.total ? Math.round((d.received / d.total) * 100) : null })),
    searchName: engine().name,
    hiddenExt: w.isPrivate ? [] : settings.data.hiddenExtensions,
    extCount: w.isPrivate ? 0 : browserSession.extensions.getAllExtensions().length,
  }
}

function pushState(w, delay = 16) {
  if (!w || !w.ready || w.win.isDestroyed()) return
  if (!w.isPrivate) saveSession()
  pushBookmarks(w)
  if (w._pending) return
  w._pending = setTimeout(() => {
    w._pending = null
    if (!w.win.isDestroyed()) w.win.webContents.send('state', snapshot(w))
  }, delay)
}
const pushAll = () => windows.forEach((w) => pushState(w))

// bookmarks bar (with icons) is only sent when something actually changed
function pushBookmarks(w) {
  const key = `${bookmarks.version || 0}:${favicons.version}:${settings.data.showBookmarksBar}:${settings.data.bookmarkIcons}`
  if (w.bmKey === key) return
  w.bmKey = key
  const icons = settings.data.bookmarkIcons
  w.win.webContents.send('bookmarks', {
    show: settings.data.showBookmarksBar,
    items: bookmarks.data.bar.children.map((n) => ({
      id: n.id, type: n.type, title: n.title, url: n.url,
      icon: icons && n.type === 'url' ? favicons.get(n.url) : null,
    })),
    other: bookmarks.data.other.children.length,
  })
}
function ensureBookmarkIcons() {
  if (!settings.data.bookmarkIcons) return
  let n = 0
  const walk = (node) => {
    if (n > 600) return
    if (node.type === 'url') { n++; favicons.ensure(node.url) } else (node.children || []).forEach(walk)
  }
  walk(bookmarks.data.bar); walk(bookmarks.data.other)
}

// ─────────────────────────────────────────────────────────────
//  omnibox suggestions overlay (renders above the page)
// ─────────────────────────────────────────────────────────────
function suggest(text) {
  const q = (text || '').trim().toLowerCase()
  if (!q) return []
  const seen = new Set()
  const out = []
  const add = (type, title, url) => {
    if (!url || seen.has(url)) return
    seen.add(url)
    out.push({ type, title, url })
  }
  const direct = resolveInput(text)
  const isSearch = direct === searchUrl(text.trim())
  if (!isSearch) add('go', direct, direct)
  // bookmarks first, then history (by frecency-ish order)
  const bms = []
  const walk = (n) => { if (n.type === 'url') bms.push(n); else (n.children || []).forEach(walk) }
  walk(bookmarks.data.bar); walk(bookmarks.data.other)
  const match = (title, url) => (title || '').toLowerCase().includes(q) || url.toLowerCase().replace(/^https?:\/\/(www\.)?/, '').includes(q)
  for (const b of bms) { if (out.length >= 4) break; if (match(b.title, b.url)) add('bookmark', b.title, b.url) }
  const hist = history.data.filter((h) => match(h.title, h.url)).sort((a, b) => {
    const pa = a.url.replace(/^https?:\/\/(www\.)?/, '').startsWith(q) ? 1 : 0
    const pb = b.url.replace(/^https?:\/\/(www\.)?/, '').startsWith(q) ? 1 : 0
    return pb - pa || b.visits - a.visits || b.t - a.t
  })
  for (const h of hist) { if (out.length >= 7) break; add('history', h.title, h.url) }
  add('search', `${text.trim()} — ${engine().name}`, searchUrl(text.trim()))
  if (isSearch) out.unshift(out.pop())
  return out.slice(0, 8)
}

// ─────────────────────────────────────────────────────────────
//  Home page widgets that use the internet: weather and news
//  Fetched by Argon itself, without cookies, only when you add the widget.
// ─────────────────────────────────────────────────────────────
const widgetCache = new Map()
const wfetch = (url, accept) => browserSession.fetch(url, {
  credentials: 'omit', headers: { Accept: accept }, signal: AbortSignal.timeout(12000), bypassCustomProtocolHandlers: true,
})
async function cached(key, ttl, fn) {
  const hit = widgetCache.get(key)
  if (hit && Date.now() - hit.t < ttl) return hit.v
  const v = await fn()
  widgetCache.set(key, { t: Date.now(), v })
  if (widgetCache.size > 100) widgetCache.delete(widgetCache.keys().next().value)
  return v
}

// Weather: Open-Meteo (free, no account, no key). Only the city name you typed is sent,
// never your location.
async function weatherFor(place, units) {
  const name = String(place || '').split(',')[0].trim().slice(0, 80)
  if (!name) throw new Error('Set your city in Customize.')
  const f = units === 'f'
  return cached(`weather|${name.toLowerCase()}|${f}`, 20 * 60e3, async () => {
    const g = await (await wfetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=1&language=en&format=json`, 'application/json')).json()
    const loc = g.results && g.results[0]
    if (!loc) throw new Error(`Couldn’t find “${name}”.`)
    const q = `latitude=${loc.latitude}&longitude=${loc.longitude}&timezone=auto&forecast_days=6` +
      '&current=temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min' + (f ? '&temperature_unit=fahrenheit&wind_speed_unit=mph' : '')
    const d = await (await wfetch(`https://api.open-meteo.com/v1/forecast?${q}`, 'application/json')).json()
    if (!d.current) throw new Error('No weather data right now.')
    return {
      place: loc.name, country: loc.country_code || '', units: f ? 'f' : 'c',
      current: { temp: d.current.temperature_2m, feels: d.current.apparent_temperature, code: d.current.weather_code, day: !!d.current.is_day, wind: d.current.wind_speed_10m },
      daily: (d.daily?.time || []).map((date, i) => ({ date, code: d.daily.weather_code[i], max: d.daily.temperature_2m_max[i], min: d.daily.temperature_2m_min[i] })),
    }
  })
}

// News: plain RSS/Atom feeds, straight from the news site.
const FEEDS = {
  tagesschau: ['Tagesschau', 'https://www.tagesschau.de/index~rss2.xml'],
  spiegel: ['Spiegel', 'https://www.spiegel.de/schlagzeilen/index.rss'],
  heise: ['heise online', 'https://www.heise.de/rss/heise-atom.xml'],
  bbc: ['BBC News', 'https://feeds.bbci.co.uk/news/rss.xml'],
  verge: ['The Verge', 'https://www.theverge.com/rss/index.xml'],
  ars: ['Ars Technica', 'https://feeds.arstechnica.com/arstechnica/index'],
  hn: ['Hacker News', 'https://hnrss.org/frontpage'],
}
const decodeXml = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '')
  .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(+n))
  .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim()
async function newsFor(feed, custom) {
  let name, url
  if (feed === 'custom') {
    url = String(custom || '').trim()
    if (!/^https?:\/\//i.test(url)) url = url ? 'https://' + url : ''
    if (!url) throw new Error('Paste the address of an RSS feed in Customize.')
  } else [name, url] = FEEDS[feed] || FEEDS.tagesschau
  return cached(`news|${url}`, 15 * 60e3, async () => {
    const res = await wfetch(url, 'application/rss+xml, application/atom+xml, application/xml, text/xml')
    if (!res.ok) throw new Error(`The feed answered ${res.status}.`)
    const xml = (await res.text()).slice(0, 3_000_000)
    const tag = (block, names) => { for (const n of names) { const m = block.match(new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, 'i')); if (m) return decodeXml(m[1]) } return '' }
    const items = []
    for (const m of xml.matchAll(/<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)) {
      const b = m[2]
      let link = tag(b, ['link'])
      if (!link) { const l = b.match(/<link[^>]*href="([^"]+)"[^>]*\/?>/i); link = l ? decodeXml(l[1]) : '' }
      const title = tag(b, ['title'])
      if (!title || !/^https?:\/\//i.test(link)) continue
      const when = Date.parse(tag(b, ['pubDate', 'published', 'updated', 'dc:date'])) || null
      items.push({ title: title.slice(0, 300), url: link.slice(0, 2000), time: when })
      if (items.length >= 30) break
    }
    if (!items.length) throw new Error('That address isn’t a news feed Argon can read.')
    return { source: name || decodeXml((xml.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]).slice(0, 60) || new URL(url).hostname, items }
  })
}

// What's playing in your tabs (YouTube, SoundCloud, Spotify web…) and simple controls for it.
const MEDIA_JS = {
  info: `(() => { const m = [...document.querySelectorAll('video,audio')]; const md = navigator.mediaSession && navigator.mediaSession.metadata;
    return { playing: m.some((x) => !x.paused && !x.ended), has: m.length > 0, title: md ? md.title : '', artist: md ? md.artist : '' } })()`,
  toggle: `(() => { const m = [...document.querySelectorAll('video,audio')]; const on = m.filter((x) => !x.paused);
    if (on.length) on.forEach((x) => x.pause()); else (m.find((x) => x.currentTime > 0) || m[0])?.play(); return true })()`,
  next: `(() => { const b = document.querySelector('.ytp-next-button, ytmusic-player-bar .next-button, [data-testid="control-button-skip-forward"], .skipControl__next, button[aria-label="Next"], button[title="Next"]');
    if (b) { b.click(); return true } const v = document.querySelector('video,audio'); if (v && isFinite(v.duration)) v.currentTime = Math.min(v.duration, v.currentTime + 10); return !!v })()`,
  prev: `(() => { const b = document.querySelector('ytmusic-player-bar .previous-button, [data-testid="control-button-skip-back"], .skipControl__previous, button[aria-label="Previous"], button[title="Previous"]');
    if (b) { b.click(); return true } const v = document.querySelector('video,audio'); if (v) v.currentTime = Math.max(0, v.currentTime - 10); return !!v })()`,
}

// ─────────────────────────────────────────────────────────────
//  Mini player: pops up bottom-left when music/video plays in a tab you're not looking at
// ─────────────────────────────────────────────────────────────
const MINI_HTML = path.join(ROOT, 'ui', 'mini.html')
const MINI_W = 372, MINI_H = 118 // includes room for the card's shadow
const MINI_INFO = `(() => {
  const A = window[Symbol.for('argon.media')]
  const m = [...new Set([...document.querySelectorAll('video,audio'), ...(A && A.els ? A.els() : [])])]
  const p = m.find((x) => !x.paused && !x.ended) || m.find((x) => x.currentTime > 0) || m[0]
  const md = navigator.mediaSession && navigator.mediaSession.metadata
  const state = navigator.mediaSession ? navigator.mediaSession.playbackState : 'none'
  const yt = document.getElementById('movie_player')
  const vol = yt && yt.getVolume ? (yt.isMuted && yt.isMuted() ? 0 : yt.getVolume() / 100) : p ? (p.muted ? 0 : p.volume) : 1
  const ps = A && A.pos()
  let art = ''
  if (md && md.artwork && md.artwork.length) {
    const best = [...md.artwork].sort((a, b) => (parseInt(b.sizes) || 0) - (parseInt(a.sizes) || 0))[0]
    try { art = new URL(best.src, location.href).href } catch {}
  }
  // YouTube doesn't always give a cover (e.g. live streams): use the video's thumbnail
  if (!art && /(^|\.)youtube\.com$/.test(location.hostname)) { const v = new URLSearchParams(location.search).get('v'); if (v) art = 'https://i.ytimg.com/vi/' + v + '/hqdefault.jpg' }
  const el = p && isFinite(p.duration) && p.duration > 0
  return { has: m.length > 0 || !!md || state === 'playing', playing: (!!p && !p.paused && !p.ended) || state === 'playing', paused: state === 'paused',
    title: md ? md.title : '', artist: md ? md.artist : '', art,
    t: el ? p.currentTime : ps ? ps.t : 0, d: el ? p.duration : ps ? ps.d : 0, vol, canVol: m.length > 0 || !!(yt && yt.setVolume) }
})()`
const artCache = new Map()
async function artData(url) {
  if (!url || !/^https?:/.test(url)) return ''
  const hit = artCache.get(url)
  if (hit && (hit.v || Date.now() - hit.t < 60e3)) return hit.v // failures are retried after a minute
  let out = ''
  try { // fetched by Argon without cookies, then shown as a picture – the player itself never goes online
    const r = await browserSession.fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(6000), bypassCustomProtocolHandlers: true })
    const type = (r.headers.get('content-type') || '').split(';')[0]
    const buf = Buffer.from(await r.arrayBuffer())
    if (r.ok && /^image\//.test(type) && buf.length > 200 && buf.length < 3e6) out = `data:${type};base64,${buf.toString('base64')}`
  } catch {}
  // YouTube: live streams keep their thumbnail under another name, and some sizes may not exist
  const yt = !out && url.match(/^https:\/\/i\.ytimg\.com\/vi\/([\w-]{6,20})\//)
  if (yt && !/_live\.jpg|mqdefault\.jpg/.test(url)) {
    for (const alt of [`https://i.ytimg.com/vi/${yt[1]}/hqdefault_live.jpg`, `https://i.ytimg.com/vi/${yt[1]}/mqdefault.jpg`]) {
      out = await artData(alt)
      if (out) break
    }
  }
  artCache.set(url, { v: out, t: Date.now() })
  if (artCache.size > 30) artCache.delete(artCache.keys().next().value)
  return out
}
let miniTimer = null, miniBusy = false
function miniWake() { if (!settings.data.miniPlayer) return; if (!miniTimer) miniTimer = setInterval(miniTick, 700); setTimeout(miniTick, 60) }
async function miniTick() {
  if (miniBusy) return
  miniBusy = true
  try {
    const cands = settings.data.miniPlayer ? [...tabs.values()].filter((t) => t.media && !t.wc.isDestroyed()) : [] // switched off: nothing to show
    if (!cands.length) { clearInterval(miniTimer); miniTimer = null; for (const w of windows.values()) { w.miniManual = false; miniHide(w) } miniMediaFlag(false); return }
    // the tab that's playing (most recently started), else the most recently paused one
    cands.sort((a, b) => (b.mediaPlaying - a.mediaPlaying) || (b.mediaAt || 0) - (a.mediaAt || 0))
    const t = cands[0]
    let info = null
    try { info = await Promise.race([t.wc.executeJavaScript(MINI_INFO), new Promise((r) => setTimeout(() => r(null), 600))]) } catch {}
    if (info && !info.paused && t.audible) info.playing = true // sound is coming out → playing (Web Audio players)
    if (info && t.audible) info.has = true
    if (!info || !info.has) { t.media = false; for (const w of windows.values()) miniHide(w); miniMediaFlag(false); return }
    miniMediaFlag(true)
    if (info.playing) t.mediaIdleSince = 0
    else if (!t.mediaIdleSince) t.mediaIdleSince = Date.now()
    const stale = !info.playing && Date.now() - t.mediaIdleSince > 10 * 60e3 // paused for 10 minutes: go away
    const title = info.title || (t.title || '').replace(/ [-–|] YouTube( Music)?$/, '') || displayUrl(t.url)
    const data = {
      tab: t.id, title, artist: info.artist || hostOf(t.url).replace(/^www\./, ''), playing: info.playing,
      t: info.t, d: info.d, art: await artData(info.art), site: hostOf(t.url).replace(/^www\./, ''),
      vol: info.vol, canVol: info.canVol,
    }
    data.collapsed = !!settings.data.miniCollapsed
    const mp = settings.data.miniPos || { fx: 0, fy: 1 }
    data.fx = mp.fx; data.fy = mp.fy // lets the player animate between card and bubble without a jump
    const key = t.id + '|' + title
    for (const w of realWindows()) {
      const onScreen = w === t.w && visibleTabs(w).includes(t)
      const allowed = !t.w.isPrivate || t.w === w // private music stays in its own window
      const auto = settings.data.miniAuto !== false && !onScreen && w.miniDismissed !== key
      const manual = w.miniManual // opened with the ♪ button: stays until you close it
      if (stale || !allowed || w.fullscreenTab || !w.settled || !(auto || manual)) miniHide(w)
      else miniShow(w, data)
    }
  } finally { miniBusy = false }
}
function miniShow(w, data) {
  if (w.win.isDestroyed()) return
  if (!w.mini) {
    w.mini = new WebContentsView({ webPreferences: { preload: PRELOAD_UI, sandbox: false, contextIsolation: true } })
    w.mini.setBackgroundColor('#00000000')
    w.mini.webContents.loadFile(MINI_HTML, { query: { theme: settings.data.theme } })
    w.miniReady = new Promise((r) => w.mini.webContents.once('did-finish-load', r))
  }
  if (!w.miniShown) { w.miniShown = true; w.win.contentView.addChildView(w.mini); placeMini(w); pushState(w) }
  w.miniKey = data.tab + '|' + data.title
  w.miniReady.then(() => w.mini && !w.mini.webContents.isDestroyed() && w.mini.webContents.send('mini', data))
}
// is anything playing (for the ♪ toolbar button)?
let miniHasMedia = false
function miniMediaFlag(on) { if (miniHasMedia !== on) { miniHasMedia = on; pushAll() } }
// ♪ toolbar button: open / close the player by hand
function miniToggle(w) {
  if (w.miniShown) { w.miniManual = false; w.miniDismissed = w.miniKey; miniHide(w) }
  else { w.miniManual = true; w.miniDismissed = null; miniWake() }
}
function miniHide(w) {
  if (!w.mini || !w.miniShown || w.win.isDestroyed()) return
  w.miniShown = false
  pushState(w)
  w.mini.webContents.send('mini', null) // let it slide away, then detach
  setTimeout(() => { if (!w.miniShown && !w.win.isDestroyed() && w.mini) try { w.win.contentView.removeChildView(w.mini) } catch {} }, 260)
}
const MINI_SMALL = 80 // the minimised bubble (with room for its shadow)
const miniSize = () => (settings.data.miniCollapsed ? { w: MINI_SMALL, h: MINI_SMALL } : { w: MINI_W, h: MINI_H })
function miniArea(w) {
  const [W, H] = w.win.getContentSize(), z = miniSize()
  return { x: w.chromeL, y: w.chromeH, fw: Math.max(0, W - w.chromeL - z.w), fh: Math.max(0, H - w.chromeH - z.h), z }
}
function placeMini(w) {
  if (!w.mini || !w.miniShown || w.win.isDestroyed()) return
  const a = miniArea(w), p = settings.data.miniPos || { fx: 0, fy: 1 } // where it sits in the free space (0..1), default bottom-left
  w.miniBox = { x: Math.round(a.x + a.fw * p.fx), y: Math.round(a.y + a.fh * p.fy), width: a.z.w, height: a.z.h }
  w.mini.setBounds(w.miniBox)
}
function moveMini(w, dx, dy) {
  if (!w.miniBox) return
  const a = miniArea(w)
  const x = Math.max(a.x, Math.min(a.x + a.fw, w.miniBox.x + dx)), y = Math.max(a.y, Math.min(a.y + a.fh, w.miniBox.y + dy))
  w.miniBox = { ...w.miniBox, x, y }
  w.mini.setBounds(w.miniBox)
}
function dropMini(w) {
  if (!w.miniBox) return
  const a = miniArea(w), SNAP = 28
  let fx = a.fw ? (w.miniBox.x - a.x) / a.fw : 0, fy = a.fh ? (w.miniBox.y - a.y) / a.fh : 1
  if (fx * a.fw < SNAP) fx = 0; if ((1 - fx) * a.fw < SNAP) fx = 1 // snap to the edges
  if (fy * a.fh < SNAP) fy = 0; if ((1 - fy) * a.fh < SNAP) fy = 1
  settings.data.miniPos = { fx: +fx.toFixed(4), fy: +fy.toFixed(4) }
  settings.save()
  for (const x of windows.values()) placeMini(x)
  miniTick()
}
const MS = `window[Symbol.for('argon.media')]`
const MINI_JS = {
  toggle: `(() => { const A = ${MS}; const s = navigator.mediaSession && navigator.mediaSession.playbackState
    const m = [...new Set([...document.querySelectorAll('video,audio'), ...(A && A.els ? A.els() : [])])], on = m.filter((x) => !x.paused && !x.ended)
    const playing = on.length > 0 || s === 'playing'
    if (A && A.act(playing ? 'pause' : 'play')) return true
    if (on.length) { on.forEach((x) => x.pause()); return true }
    const p = m.find((x) => x.currentTime > 0) || m[0]; if (p) { p.play(); return true }
    return false })()`,
  next: `(() => { const A = ${MS}; if (A && A.act('nexttrack')) return true; return ${MEDIA_JS.next} })()`,
  prev: `(() => { const A = ${MS}; if (A && A.act('previoustrack')) return true
    const b = document.querySelector('ytmusic-player-bar .previous-button, [data-testid="control-button-skip-back"], .skipControl__previous, button[aria-label="Previous"], button[title="Previous"]');
    if (b) { b.click(); return true } const v = document.querySelector('video,audio'); if (v) v.currentTime = 0; return !!v })()`,
  volume: (v) => `(() => { const A = ${MS}; const k = ${Math.max(0, Math.min(1, +v || 0))}
    const m = [...new Set([...document.querySelectorAll('video,audio'), ...(A && A.els ? A.els() : [])])]
    const yt = document.getElementById('movie_player')
    if (yt && yt.setVolume) { yt.setVolume(Math.round(k * 100)); if (k > 0 && yt.unMute) yt.unMute(); if (k === 0 && yt.mute) yt.mute() } // keeps YouTube's own slider in sync
    else m.forEach((e) => { e.volume = k; e.muted = k === 0 })
    return m.length > 0 })()`,
  seek: (f) => `(() => { const A = ${MS}; const k = ${Math.max(0, Math.min(1, +f || 0))}
    const m = [...new Set([...document.querySelectorAll('video,audio'), ...(A && A.els ? A.els() : [])])]; const p = m.find((x) => !x.paused) || m.find((x) => x.currentTime > 0) || m[0]
    if (p && isFinite(p.duration) && p.duration > 0) { p.currentTime = k * p.duration; return true }
    const ps = A && A.pos(); if (ps && A.act('seekto', { seekTime: k * ps.d, fastSeek: false })) return true
    return false })()`,
}
function miniCommand(w, action, tabId, arg) {
  const t = tabs.get(+tabId)
  if (action === 'close') { w.miniDismissed = w.miniKey; w.miniManual = false; miniHide(w); return }
  if (action === 'move') { moveMini(w, +arg?.[0] || 0, +arg?.[1] || 0); return }
  if (action === 'drop') { dropMini(w); return }
  if (action === 'collapse' || action === 'expand') {
    settings.data.miniCollapsed = action === 'collapse'; settings.save()
    for (const x of windows.values()) placeMini(x)
    miniTick()
    return
  }
  if (!t || t.wc.isDestroyed()) return
  if (action === 'show') { if (t.w !== w) t.w.win.focus(); selectTab(t); miniWake(); return }
  const js = action === 'seek' ? MINI_JS.seek(arg) : action === 'volume' ? MINI_JS.volume(arg) : MINI_JS[action]
  if (!js) return
  // refresh right after the click (and once more when sites update a moment later), so the player feels instant
  t.wc.executeJavaScript(js, true).catch(() => {}).finally(() => { if (action !== 'volume') { setTimeout(miniTick, 60); setTimeout(miniTick, 450) } })
}

// Search suggestions from the search engine, like Chrome. Only what you type into the
// address bar is sent, without cookies (so it can't be tied to your account), never from
// private windows, and never for things that look like web addresses.
const suggestCache = new Map()
async function remoteSuggest(text, w) {
  const q = (text || '').trim()
  const e = engine()
  if (!settings.data.searchSuggestions || !e.suggest || w?.isPrivate) return []
  if (!q || q.length > 120 || resolveInput(text) !== searchUrl(q)) return []
  const key = settings.data.searchEngine + '\n' + q.toLowerCase()
  if (suggestCache.has(key)) return suggestCache.get(key)
  let list = []
  try {
    const res = await browserSession.fetch(e.suggest.replace('%s', encodeURIComponent(q)), {
      credentials: 'omit', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(2500), bypassCustomProtocolHandlers: true,
    })
    const data = res.ok ? await res.json() : null
    if (Array.isArray(data) && Array.isArray(data[1])) list = data[1]
    else if (Array.isArray(data)) list = data.map((d) => d && d.phrase) // DuckDuckGo's other format
  } catch {}
  const lower = q.toLowerCase()
  const out = [...new Set(list.filter((s) => typeof s === 'string' && s.trim() && s.trim().toLowerCase() !== lower).map((s) => s.trim()))]
    .slice(0, 6).map((s) => ({ type: 'suggest', title: s, url: searchUrl(s) }))
  suggestCache.set(key, out)
  if (suggestCache.size > 200) suggestCache.delete(suggestCache.keys().next().value)
  return out
}

function showOverlay(w, payload) {
  if (!payload || !payload.items?.length) return hideOverlay(w)
  if (!w.overlay) {
    w.overlay = new WebContentsView({ webPreferences: { preload: PRELOAD_UI, sandbox: false, contextIsolation: true } })
    w.overlay.setBackgroundColor('#00000000')
    w.overlay.webContents.loadFile(OVERLAY_HTML, { query: { theme: settings.data.theme } })
    w.overlayReady = new Promise((r) => w.overlay.webContents.once('did-finish-load', r))
  }
  const r = payload.rect
  w.overlayRect = { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }
  const fresh = !w.overlayShown
  w.overlayShown = true
  w.win.contentView.addChildView(w.overlay)
  w.overlay.setBounds(w.overlayRect)
  w.overlayReady.then(() => w.overlay?.webContents.send('overlay', { ...payload, fresh }))
}
function hideOverlay(w) {
  if (!w.overlay) return
  w.overlayShown = false
  w.win.contentView.removeChildView(w.overlay)
}

// ─────────────────────────────────────────────────────────────
//  menus
// ─────────────────────────────────────────────────────────────
function contextMenu(t, p) {
  const { wc, w } = t
  const items = []
  const sep = { type: 'separator' }
  if (p.linkURL) {
    items.push(
      { label: 'Open link in new tab', click: () => createTab(w, p.linkURL, { active: false, opener: t }) },
      { label: 'Open link in split view', click: () => { const nt = createTab(w, p.linkURL, { active: false, opener: t }); splitWith(w, t, nt) } },
      { label: 'Open link in new window', click: () => createWindow({ url: p.linkURL }) },
      { label: 'Open link in private window', click: () => createWindow({ isPrivate: true, url: p.linkURL }) },
      sep,
      { label: 'Copy link address', click: () => clipboard.writeText(p.linkURL) },
      sep,
    )
  }
  if (p.mediaType === 'video') {
    items.push({ label: 'Picture in picture', click: () => pipToggle(t, p.frame) }, sep)
  }
  if (p.mediaType === 'image' && p.srcURL) {
    items.push(
      { label: 'Open image in new tab', click: () => createTab(w, p.srcURL, { active: false, opener: t }) },
      { label: 'Save image', click: () => wc.downloadURL(p.srcURL) },
      { label: 'Copy image', click: () => wc.copyImageAt(p.x, p.y) },
      { label: 'Copy image address', click: () => clipboard.writeText(p.srcURL) },
      sep,
    )
  }
  if (p.isEditable) {
    for (const s of p.dictionarySuggestions || []) items.push({ label: s, click: () => wc.replaceMisspelling(s) })
    if (p.misspelledWord) items.push({ label: 'Add to dictionary', click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) }, sep)
    items.push(
      { label: 'Undo', enabled: p.editFlags.canUndo, click: () => wc.undo() },
      { label: 'Redo', enabled: p.editFlags.canRedo, click: () => wc.redo() },
      sep,
      { label: 'Cut', enabled: p.editFlags.canCut, click: () => wc.cut() },
      { label: 'Copy', enabled: p.editFlags.canCopy, click: () => wc.copy() },
      { label: 'Paste', enabled: p.editFlags.canPaste, click: () => wc.paste() },
      { label: 'Paste and match style', enabled: p.editFlags.canPaste, click: () => wc.pasteAndMatchStyle() },
      { label: 'Select all', click: () => wc.selectAll() },
      sep,
    )
  } else if (p.selectionText) {
    const s = p.selectionText.trim().replace(/\s+/g, ' ')
    items.push(
      { label: 'Copy', click: () => wc.copy() },
      { label: `Search ${engine().name} for “${s.length > 28 ? s.slice(0, 28) + '…' : s}”`, click: () => createTab(w, searchUrl(s), { opener: t }) },
      sep,
    )
  }
  if (!p.linkURL && !p.isEditable && !p.selectionText && p.mediaType !== 'image') {
    const nh = wc.navigationHistory
    items.push(
      { label: 'Back', enabled: nh.canGoBack(), click: () => nh.goBack() },
      { label: 'Forward', enabled: nh.canGoForward(), click: () => nh.goForward() },
      { label: 'Reload', click: () => wc.reload() },
      sep,
      { label: 'Bookmark this page', click: () => toggleBookmark(w) },
      { label: 'Copy page address', click: () => clipboard.writeText(realUrl(t)) },
      sep,
    )
    const tr = /^https?:/.test(realUrl(t)) ? trOf(t) : null
    if (tr && tr.state !== 'off' && tr.state !== 'error') items.push({ label: 'Show original', click: () => showOriginal(t) }, sep)
    else if (tr) {
      const to = targetLang()
      items.push(translation.canTranslate(tr.lang, to)
        ? { label: `Translate to ${translation.LANGS[to]}`, click: () => translatePage(t, tr.lang, to) }
        : { label: 'Translate page…', click: () => openTranslatePanel(t) }, sep)
    }
  }
  if (!w.isPrivate) {
    const ext = extensions.getContextMenuItems(wc, p)
    if (ext.length) items.push(...ext, sep)
  }
  items.push({ label: 'Inspect', click: () => { wc.inspectElement(p.x, p.y); if (wc.isDevToolsOpened()) wc.devToolsWebContents?.focus() } })
  Menu.buildFromTemplate(items).popup({ window: w.win })
}

function tabMenu(w, t) {
  const i = w.tabs.indexOf(t)
  Menu.buildFromTemplate([
    { label: 'New tab to the right', click: () => createTab(w, NEWTAB, { index: i + 1 }) },
    { type: 'separator' },
    { label: 'Reload', click: () => reload(t) },
    { label: 'Duplicate', click: () => createTab(w, realUrl(t), { index: i + 1 }) },
    { label: t.wc.isAudioMuted() ? 'Unmute site' : 'Mute site', click: () => { t.wc.setAudioMuted(!t.wc.isAudioMuted()); pushState(w) } },
    ...(splitOf(t) ? [{ label: 'Exit split view', click: () => unsplit(t) }]
      : t !== w.active && !splitOf(w.active) ? [{ label: 'Split with current tab', click: () => splitWith(w, w.active, t) }]
      : [{ label: 'Open new tab in split view', click: () => { selectTab(t); splitNew(w) } }]),
    { label: settings.data.tabLayout === 'side' ? 'Show tabs on top' : 'Show tabs on the side', click: () => setTabLayout(settings.data.tabLayout === 'side' ? 'top' : 'side') },
    { label: 'Move to new window', enabled: w.tabs.length > 1, click: () => tabToNewWindow(t) },
    { type: 'separator' },
    { label: 'Close tab', click: () => closeTab(t) },
    { label: 'Close other tabs', enabled: w.tabs.length > 1, click: () => w.tabs.filter((x) => x !== t).forEach((x) => destroyTab(x)) },
    { label: 'Close tabs to the right', enabled: i < w.tabs.length - 1, click: () => w.tabs.slice(i + 1).forEach((x) => destroyTab(x)) },
  ]).popup({ window: w.win })
}

function menuIcon(url) {
  const d = settings.data.bookmarkIcons && favicons.get(url)
  if (!d) return undefined
  const img = nativeImage.createFromDataURL(d)
  return img.isEmpty() ? undefined : img.resize({ width: 16, height: 16, quality: 'best' })
}

function bookmarkFolderMenu(w, folder, pos) {
  const build = (nodes) => nodes.length ? nodes.map((n) => n.type === 'folder'
    ? { label: n.title || 'Folder', submenu: build(n.children || []) }
    : { label: (n.title || n.url).slice(0, 70), icon: menuIcon(n.url), click: () => openUrl(w, n.url) })
    : [{ label: '(empty)', enabled: false }]
  const items = build(folder.children || [])
  if ((folder.children || []).some((n) => n.type === 'url')) {
    items.push({ type: 'separator' }, { label: 'Open all in new tabs', click: () => folder.children.filter((n) => n.type === 'url').forEach((n) => createTab(w, n.url, { active: false })) })
  }
  Menu.buildFromTemplate(items).popup({ window: w.win, x: Math.round(pos.x), y: Math.round(pos.y) })
}

function bookmarkItemMenu(w, node) {
  Menu.buildFromTemplate([
    ...(node.type === 'url' ? [
      { label: 'Open in new tab', click: () => createTab(w, node.url, { active: false }) },
      { label: 'Open in private window', click: () => createWindow({ isPrivate: true, url: node.url }) },
      { type: 'separator' },
    ] : []),
    { label: 'Manage bookmarks…', click: () => openUrl(w, `${S}://settings/#bookmarks`, true) },
    { label: 'Delete', click: () => { store.removeBookmark(node.id); pushAll() } },
  ]).popup({ window: w.win })
}

function downloadsMenu(w) {
  const items = downloads.slice(0, 12).map((d) => ({
    label: `${d.state === 'progressing' ? `↓ ${d.total ? Math.round((d.received / d.total) * 100) + '%' : '…'}` : d.state === 'completed' ? '✓' : '✕'}  ${d.name}`,
    click: () => d.state === 'completed' ? shell.showItemInFolder(d.path) : d.state === 'progressing' ? null : null,
  }))
  if (!items.length) items.push({ label: 'No downloads yet', enabled: false })
  items.push({ type: 'separator' }, { label: 'Open Downloads folder', click: () => shell.openPath(app.getPath('downloads')) })
  if (downloads.some((d) => d.state !== 'progressing')) items.push({ label: 'Clear list', click: () => { for (let i = downloads.length - 1; i >= 0; i--) if (downloads[i].state !== 'progressing') downloads.splice(i, 1); pushAll() } })
  Menu.buildFromTemplate(items).popup({ window: w.win })
}

// Shield button: pause the shield, or just fingerprint protection, for this site
function shieldMenu(w) {
  const host = hostOf(displayUrl(w.active?.wc.getURL() || ''))
  if (!host || !w.active) return
  const bare = host.replace(/^www\./, '')
  const paused = shield.isAllowlisted(host)
  const fpOff = shield.fingerprintPaused(host)
  const reload = () => { settings.save(); w.active?.wc.reload(); pushAll() }
  const n = shield.blockedFor(w.active.id), tries = shield.attemptsFor(w.active.id)
  Menu.buildFromTemplate([
    { label: settings.data.adblock ? `${n} tracker${n === 1 ? '' : 's'} & ads blocked on this page${tries > n ? `, ${tries} attempts` : ''}` : 'Ad blocking is off', enabled: false },
    { type: 'separator' },
    { label: `Shield on ${bare}`, type: 'checkbox', checked: !paused, click: () => {
      const list = settings.data.allowlist
      if (paused) settings.data.allowlist = list.filter((h) => !(bare === h || bare.endsWith('.' + h)))
      else list.push(bare)
      reload()
    } },
    { label: 'Fingerprint protection on this site', type: 'checkbox', enabled: settings.data.fingerprintShield && !paused,
      checked: settings.data.fingerprintShield && !paused && !fpOff, click: () => {
        const list = settings.data.fpExceptions
        if (fpOff) settings.data.fpExceptions = list.filter((h) => !(bare === h || bare.endsWith('.' + h)))
        else list.push(bare)
        reload()
      } },
    { type: 'separator' },
    { label: 'Shield & privacy settings…', click: () => openUrl(w, `${S}://settings/#shield`, true) },
  ]).popup({ window: w.win })
}

function mainMenu(w) {
  Menu.buildFromTemplate([
    { label: 'New tab', accelerator: 'CmdOrCtrl+T', click: () => createTab(w, homeUrl()) },
    { label: 'New window', accelerator: 'CmdOrCtrl+N', click: () => createWindow() },
    { label: 'New private window', accelerator: 'CmdOrCtrl+Shift+N', click: () => createWindow({ isPrivate: true }) },
    { type: 'separator' },
    { label: 'History', accelerator: 'CmdOrCtrl+Y', click: () => openUrl(w, `${S}://history/`, true) },
    { label: 'Bookmarks', click: () => openUrl(w, `${S}://settings/#bookmarks`, true) },
    { label: 'Downloads', click: () => downloadsMenu(w) },
    { label: 'Extensions', click: () => openUrl(w, `${S}://settings/#extensions`, true) },
    { label: 'Import from another browser…', click: () => openUrl(w, `${S}://settings/#import`, true) },
    { type: 'separator' },
    { label: `Zoom  ${w.active ? Math.round(Math.pow(1.2, w.active.wc.getZoomLevel()) * 100) : 100}%`, submenu: [
      { label: 'Zoom in', click: () => zoom(w.active, 0.5) },
      { label: 'Zoom out', click: () => zoom(w.active, -0.5) },
      { label: 'Reset', click: () => zoom(w.active, 0) },
    ] },
    { label: 'Appearance', submenu: [
      { label: 'Auto (follow Mac)', type: 'radio', checked: settings.data.colorScheme === 'system', click: () => setColorScheme('system') },
      { label: 'Light', type: 'radio', checked: settings.data.colorScheme === 'light', click: () => setColorScheme('light') },
      { label: 'Dark', type: 'radio', checked: settings.data.colorScheme === 'dark', click: () => setColorScheme('dark') },
      { type: 'separator' },
      { label: 'Force dark on all websites', type: 'checkbox', checked: settings.data.forceDark, click: (mi) => setForceDark(mi.checked) },
    ] },
    { label: 'Find in page…', accelerator: 'CmdOrCtrl+F', click: () => w.win.webContents.send('find-open') },
    { type: 'separator' },
    { label: 'Settings', accelerator: 'CmdOrCtrl+,', click: () => openUrl(w, `${S}://settings/`, true) },
  ]).popup({ window: w.win })
}

function openUrl(w, url, reuse = false) {
  w = w || focusedW()
  if (!w) return createWindow({ url })
  if (reuse) {
    // switch to an already-open internal page instead of opening a duplicate
    const base = url.split('#')[0]
    const existing = w.tabs.find((t) => t.url.split('#')[0] === base)
    if (existing) { loadIn(existing, url); return selectTab(existing) }
  }
  const a = w.active
  if (a && (!a.url || a.url.startsWith(NEWTAB))) { loadIn(a, url); return }
  createTab(w, url)
}

function toggleBookmark(w) {
  const t = w.active
  if (!t) return
  const url = realUrl(t)
  if (!url || url.startsWith(`${S}://`)) return
  if (store.isBookmarked(url)) store.removeBookmarkByUrl(url)
  else { store.addBookmark(t.title, url, 'bar'); favicons.ensure(url) }
  pushAll()
}

function cycleTab(w, dir) {
  if (!w?.active || w.tabs.length < 2) return
  const i = w.tabs.indexOf(w.active)
  selectTab(w.tabs[(i + dir + w.tabs.length) % w.tabs.length])
}

function appMenu() {
  const W = () => focusedW()
  const A = () => W()?.active
  const hidden = (accelerator, click) => ({ label: accelerator, accelerator, click, visible: false, acceleratorWorksWhenHidden: true })
  const template = [
    ...(isMac ? [{
      label: brand.name,
      submenu: [
        { label: `About ${brand.name}`, click: () => openUrl(W(), `${S}://settings/#about`, true) },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'Cmd+,', click: () => openUrl(W(), `${S}://settings/`, true) },
        { type: 'separator' },
        { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Tab', accelerator: 'CmdOrCtrl+T', click: () => W() ? createTab(W(), homeUrl()) : createWindow() },
        { label: 'New Window', accelerator: 'CmdOrCtrl+N', click: () => createWindow() },
        { label: 'New Private Window', accelerator: 'CmdOrCtrl+Shift+N', click: () => createWindow({ isPrivate: true }) },
        { label: 'Reopen Closed Tab', accelerator: 'CmdOrCtrl+Shift+T', click: reopenClosed },
        { label: 'Open Location…', accelerator: 'CmdOrCtrl+L', click: () => { const w = W(); if (w) { w.win.webContents.focus(); w.win.webContents.send('focus-omnibox') } } },
        hidden('Alt+D', () => { const w = W(); if (w) { w.win.webContents.focus(); w.win.webContents.send('focus-omnibox') } }),
        { type: 'separator' },
        { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: () => { const w = W(); if (w?.active) closeTab(w.active); else BrowserWindow.getFocusedWindow()?.close() } },
        { label: 'Close Window', accelerator: 'CmdOrCtrl+Shift+W', click: () => BrowserWindow.getFocusedWindow()?.close() },
        { type: 'separator' },
        { label: 'Import Bookmarks & Extensions…', click: () => openUrl(W(), `${S}://settings/#import`, true) },
        { label: 'Print…', accelerator: 'CmdOrCtrl+P', click: () => A()?.wc.print() },
        ...(isMac ? [] : [{ type: 'separator' }, { role: 'quit' }]),
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'pasteAndMatchStyle' }, { role: 'selectAll' },
        { type: 'separator' },
        { label: 'Find…', accelerator: 'CmdOrCtrl+F', click: () => W()?.win.webContents.send('find-open') },
        { label: 'Find Next', accelerator: 'CmdOrCtrl+G', click: () => W()?.win.webContents.send('find-step', 1) },
        { label: 'Find Previous', accelerator: 'CmdOrCtrl+Shift+G', click: () => W()?.win.webContents.send('find-step', -1) },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => reload(A()) },
        hidden('F5', () => reload(A())),
        { label: 'Hard Reload', accelerator: 'CmdOrCtrl+Shift+R', click: () => A()?.wc.reloadIgnoringCache() },
        { type: 'separator' },
        { label: 'Bookmarks Bar', type: 'checkbox', checked: settings.data.showBookmarksBar, accelerator: 'CmdOrCtrl+Shift+B', click: (mi) => { settings.data.showBookmarksBar = mi.checked; settings.save(); pushAll() } },
        { type: 'separator' },
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: () => zoom(A(), 0.5) },
        hidden('CmdOrCtrl+Plus', () => zoom(A(), 0.5)),
        { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: () => zoom(A(), -0.5) },
        { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: () => zoom(A(), 0) },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { label: 'Appearance', submenu: [
          { label: 'Auto (follow Mac)', type: 'radio', checked: settings.data.colorScheme === 'system', click: () => setColorScheme('system') },
          { label: 'Light', type: 'radio', checked: settings.data.colorScheme === 'light', click: () => setColorScheme('light') },
          { label: 'Dark', type: 'radio', checked: settings.data.colorScheme === 'dark', click: () => setColorScheme('dark') },
          { type: 'separator' },
          { label: 'Force Dark on All Websites', type: 'checkbox', checked: settings.data.forceDark, click: (mi) => setForceDark(mi.checked) },
        ] },
        { label: 'Split View', accelerator: 'CmdOrCtrl+Alt+S', click: () => { const w = W(); if (w) splitNew(w) } },
        { label: 'Vertical Tabs', type: 'checkbox', checked: settings.data.tabLayout === 'side', click: (mi) => setTabLayout(mi.checked ? 'side' : 'top') },
        { label: 'Picture in Picture', accelerator: 'CmdOrCtrl+Alt+P', click: () => pipToggle(A()) },
        { label: 'Boost This Site…', click: () => { const w = W(); if (w) w.win.webContents.send('open-boost') } },
        { type: 'separator' },
        { label: 'Developer Tools', accelerator: isMac ? 'Cmd+Alt+I' : 'Ctrl+Shift+I', click: () => A()?.wc.toggleDevTools() },
        hidden('F12', () => A()?.wc.toggleDevTools()),
        { label: 'Inspect Browser UI', click: () => W()?.win.webContents.openDevTools({ mode: 'detach' }) },
      ],
    },
    {
      label: 'History',
      submenu: [
        { label: 'Back', accelerator: 'CmdOrCtrl+[', click: () => A()?.wc.navigationHistory.goBack() },
        hidden(isMac ? 'Cmd+Left' : 'Alt+Left', () => A()?.wc.navigationHistory.goBack()),
        { label: 'Forward', accelerator: 'CmdOrCtrl+]', click: () => A()?.wc.navigationHistory.goForward() },
        hidden(isMac ? 'Cmd+Right' : 'Alt+Right', () => A()?.wc.navigationHistory.goForward()),
        { label: 'Home', accelerator: 'CmdOrCtrl+Shift+H', click: () => A() && loadIn(A(), homeUrl()) },
        { type: 'separator' },
        { label: 'Show All History', accelerator: 'CmdOrCtrl+Y', click: () => openUrl(W(), `${S}://history/`, true) },
      ],
    },
    {
      label: 'Bookmarks',
      submenu: [
        { label: 'Bookmark This Page', accelerator: 'CmdOrCtrl+D', click: () => W() && toggleBookmark(W()) },
        { label: 'Bookmark Manager', accelerator: 'CmdOrCtrl+Alt+B', click: () => openUrl(W(), `${S}://settings/#bookmarks`, true) },
      ],
    },
    {
      label: 'Tab',
      submenu: [
        { label: 'Next Tab', accelerator: 'Ctrl+Tab', click: () => cycleTab(W(), 1) },
        hidden('CmdOrCtrl+Alt+Right', () => cycleTab(W(), 1)),
        hidden('CmdOrCtrl+Shift+]', () => cycleTab(W(), 1)),
        { label: 'Previous Tab', accelerator: 'Ctrl+Shift+Tab', click: () => cycleTab(W(), -1) },
        hidden('CmdOrCtrl+Alt+Left', () => cycleTab(W(), -1)),
        hidden('CmdOrCtrl+Shift+[', () => cycleTab(W(), -1)),
        { type: 'separator' },
        ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => hidden(`CmdOrCtrl+${n}`, () => { const w = W(); if (w?.tabs[n - 1]) selectTab(w.tabs[n - 1]) })),
        hidden('CmdOrCtrl+9', () => { const w = W(); if (w?.tabs.length) selectTab(w.tabs[w.tabs.length - 1]) }),
        { label: 'Duplicate Tab', click: () => { const t = A(); if (t) createTab(t.w, realUrl(t)) } },
        { label: 'Mute / Unmute Tab', accelerator: 'CmdOrCtrl+Shift+M', click: () => { const t = A(); if (t) { t.wc.setAudioMuted(!t.wc.isAudioMuted()); pushState(t.w) } } },
      ],
    },
    { role: 'windowMenu' },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function reload(t) {
  if (!t) return
  if (t.sleep) return wakeTab(t)
  const u = t.wc.getURL()
  if (u.startsWith(`${S}://error/`)) return loadIn(t, displayUrl(u))
  t.wc.reload()
}

function reopenClosed() {
  const c = closedTabs.pop()
  if (!c) return
  const w = windows.get(c.winId) || focusedW()
  if (!w) return createWindow({ url: c.url })
  createTab(w, c.url, { index: c.index })
}

// ─────────────────────────────────────────────────────────────
//  downloads (saved straight to ~/Downloads, never uploaded anywhere)
// ─────────────────────────────────────────────────────────────
let dlId = 0
function onDownload(e, item) {
  const dir = app.getPath('downloads')
  const name = item.getFilename() || 'download'
  const ext = path.extname(name)
  const stem = name.slice(0, name.length - ext.length)
  let file = path.join(dir, name), n = 1
  while (fs.existsSync(file)) file = path.join(dir, `${stem} (${n++})${ext}`)
  item.setSavePath(file)
  const d = { id: ++dlId, name: path.basename(file), path: file, received: 0, total: item.getTotalBytes(), state: 'progressing', item }
  downloads.unshift(d)
  pushAll()
  item.on('updated', (ev, state) => {
    d.received = item.getReceivedBytes()
    d.total = item.getTotalBytes()
    if (state === 'interrupted') d.state = 'interrupted'
    pushAll()
  })
  item.once('done', (ev, state) => {
    d.state = state
    d.item = null
    if (state === 'completed' && isMac) app.dock?.downloadFinished(file)
    pushAll()
  })
}

// ─────────────────────────────────────────────────────────────
//  extensions
// ─────────────────────────────────────────────────────────────
async function setupExtensions() {
  extensions = new ElectronChromeExtensions({
    session: browserSession,
    createTab: async (details) => {
      const w = (details.windowId && windows.get(details.windowId)) || focusedW() || createWindow()
      const t = createTab(w, details.url || NEWTAB, { active: details.active !== false })
      return [t.wc, w.win]
    },
    selectTab: (wc) => { const t = tabs.get(wc.id); if (t && !addingTab && t.w.active !== t) selectTab(t) },
    removeTab: (wc) => { const t = tabs.get(wc.id); if (t) closeTab(t) },
    createWindow: async (details) => {
      const url = Array.isArray(details.url) ? details.url[0] : details.url
      return createWindow({ url, isPrivate: details.incognito }).win
    },
    removeWindow: (win) => win.close(),
    requestPermissions: async (ext, perms) => {
      const what = [...(perms.permissions || []), ...(perms.origins || [])].join(', ')
      const { response } = await dialog.showMessageBox({ type: 'question', buttons: ['Deny', 'Allow'], defaultId: 0, message: `“${ext.name}” wants additional access`, detail: what })
      return response === 1
    },
  })
  ElectronChromeExtensions.handleCRXProtocol(session.defaultSession)

  // refresh the toolbar's extension buttons when extensions come and go
  const extChanged = () => windows.forEach((w) => !w.isPrivate && w.win.webContents.send('extensions-changed'))
  browserSession.extensions.on('extension-loaded', extChanged)
  browserSession.extensions.on('extension-unloaded', extChanged)

  // Chrome Web Store: lets the "Add to Chrome" button work on chromewebstore.google.com
  await cws.installChromeWebStore({
    session: browserSession,
    extensionsPath: EXT_DIR(),
    autoUpdate: !!settings.data.extensionAutoUpdate,
    loadExtensions: true,
    allowUnpackedExtensions: false,
    beforeInstall: async (d) => {
      const { response } = await dialog.showMessageBox(d.browserWindow, {
        type: 'question', buttons: ['Cancel', 'Add extension'], defaultId: 1, cancelId: 0,
        message: `Add “${d.localizedName}” to ${brand.name}?`,
        detail: permissionSummary(d.manifest),
      })
      setTimeout(pushAll, 1500)
      return { action: response === 1 ? 'allow' : 'deny' }
    },
  }).catch((e) => console.error('web store', e))

  // extensions copied from another browser's profile
  try {
    for (const id of fs.readdirSync(LOCAL_EXT_DIR())) {
      const p = path.join(LOCAL_EXT_DIR(), id)
      if (fs.existsSync(path.join(p, 'manifest.json'))) await loadLocalExtension(p).catch((e) => console.error('ext', id, e.message))
    }
  } catch {}
}

function permissionSummary(m) {
  const p = [...(m.permissions || []), ...(m.host_permissions || [])]
  if (!p.length) return 'It needs no special permissions.'
  return 'It can access: ' + p.slice(0, 12).join(', ') + (p.length > 12 ? ` (+${p.length - 12} more)` : '')
}

async function loadLocalExtension(dir) {
  const ext = await browserSession.extensions.loadExtension(dir)
  if (ext.manifest.manifest_version === 3 && ext.manifest.background?.service_worker) {
    await browserSession.serviceWorkers.startWorkerForScope(`chrome-extension://${ext.id}`).catch(() => {})
  }
  return ext
}

// ── toolbar visibility (Chrome-style pin / unpin) ──
function setExtHidden(id, hidden) {
  const set = new Set(settings.data.hiddenExtensions)
  hidden ? set.add(id) : set.delete(id)
  settings.data.hiddenExtensions = [...set]
  settings.save()
  pushAll()
}
const hasAction = (e) => !!(e.manifest.action || e.manifest.browser_action)

// the extension's own icon, crisp on retina (16pt drawn from a 32px/64px image)
const extIconCache = new Map()
function extIcon(e, pt = 16) {
  const key = `${e.id}:${e.version}:${pt}`
  if (extIconCache.has(key)) return extIconCache.get(key)
  const m = e.manifest
  const pick = (obj) => {
    if (!obj) return null
    if (typeof obj === 'string') return obj
    const sizes = Object.keys(obj).map(Number).sort((a, b) => a - b)
    return obj[sizes.find((s) => s >= pt * 2) ?? sizes[sizes.length - 1]]
  }
  let img
  for (const rel of [pick(m.icons), pick(m.action?.default_icon), pick(m.browser_action?.default_icon)]) {
    if (!rel) continue
    const file = path.join(e.path, String(rel).replace(/^\//, ''))
    if (!file.startsWith(e.path)) continue
    const raw = nativeImage.createFromPath(file)
    if (raw.isEmpty()) continue
    const png = raw.resize({ width: pt * 2, height: pt * 2, quality: 'best' }).toPNG()
    img = nativeImage.createFromBuffer(png, { scaleFactor: 2 })
    break
  }
  extIconCache.set(key, img)
  return img
}

// ── extensions panel (styled popover above the page) ──
function extItems() {
  const hidden = new Set(settings.data.hiddenExtensions)
  return browserSession.extensions.getAllExtensions()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((e) => {
      const icon = extIcon(e, 22)
      const opt = e.manifest.options_ui?.page || e.manifest.options_page
      return {
        id: e.id, name: e.name, hidden: hidden.has(e.id), hasAction: hasAction(e),
        icon: icon ? icon.toDataURL({ scaleFactor: 2 }) : null,
        options: !!opt,
      }
    })
}

function ensurePopover(w) {
  if (w.popover) return
  w.popover = new WebContentsView({ webPreferences: { preload: PRELOAD_UI, sandbox: false, contextIsolation: true } })
  w.popover.setBackgroundColor('#00000000')
  w.popover.webContents.loadFile(POPOVER_HTML, { query: { theme: settings.data.theme } })
  w.popoverReady = new Promise((r) => w.popover.webContents.once('did-finish-load', r))
  // clicking anywhere else closes it
  w.popover.webContents.on('blur', () => { if (Date.now() - (w.popoverOpenedAt || 0) > 400) hidePopover(w) })
}
function popoverPayload(w, fresh) {
  if (w.popoverKind === 'boost') return { kind: 'boost', fresh, ...boostPanelData(w) }
  if (w.popoverKind === 'translate') return { kind: 'translate', fresh, ...translatePanelData(w) }
  return { kind: 'extensions', fresh, items: extItems(), focusId: w.popoverFocus }
}
function showPopover(w, kind, anchor, focusId) {
  if (!anchor) return
  ensurePopover(w)
  const width = kind === 'boost' ? 360 : kind === 'translate' ? 330 : 340
  const [W] = w.win.getContentSize()
  w.popoverKind = kind
  w.popoverRect = {
    x: Math.max(8, Math.min(W - width - 8, Math.round(anchor.x + anchor.width - width + 10))),
    y: Math.round(anchor.y + anchor.height + 6),
    width, height: w.popoverH || 240,
  }
  w.popoverOpen = true
  w.popoverOpenedAt = Date.now()
  w.popoverFocus = focusId || null
  w.win.contentView.addChildView(w.popover)
  w.popover.setBounds(w.popoverRect)
  w.popoverReady.then(() => {
    if (!w.popoverOpen) return
    w.popover.webContents.send('popover', popoverPayload(w, true))
    w.popover.webContents.focus()
  })
}
const showExtPopover = (w, anchor, focusId) => showPopover(w, 'extensions', anchor, focusId)
function togglePopover(w, kind, anchor) {
  // a click on the button blurs the open panel first – don't instantly reopen it
  const recentlyClosed = Date.now() - (w.popoverClosedAt || 0) < 250 && w.popoverLastKind === kind
  if ((w.popoverOpen && w.popoverKind === kind) || recentlyClosed) return hidePopover(w)
  showPopover(w, kind, anchor)
}
const toggleExtPopover = (w, anchor) => togglePopover(w, 'extensions', anchor)
const toggleBoostPopover = (w, anchor) => togglePopover(w, 'boost', anchor)
function refreshPopover(w) {
  if (w.popoverOpen) w.popover.webContents.send('popover', popoverPayload(w, false))
}
function hidePopover(w) {
  if (!w?.popover || !w.popoverOpen) return
  w.popoverOpen = false
  w.popoverClosedAt = Date.now()
  w.popoverLastKind = w.popoverKind
  if (!w.win.isDestroyed()) w.win.contentView.removeChildView(w.popover)
}
function popoverCommand(w, sub, id, arg) {
  const ext = typeof id === 'string' && /^[a-p]{32}$/.test(id) ? browserSession.extensions.getExtension(id) : null
  switch (sub) {
    case 'size':
      w.popoverH = Math.min(680, Math.max(80, Math.round(id)))
      if (w.popoverOpen) { w.popoverRect.height = w.popoverH; w.popover.setBounds(w.popoverRect) }
      break
    case 'open': hidePopover(w); w.win.webContents.send('ext-activate', id); break
    case 'pin': setExtHidden(id, !!arg); refreshPopover(w); break
    case 'options': {
      hidePopover(w)
      const opt = ext && (ext.manifest.options_ui?.page || ext.manifest.options_page)
      if (opt) createTab(w, `chrome-extension://${id}/${opt}`)
      break
    }
    case 'uninstall': if (ext) { hidePopover(w); confirmRemoveExtension(w, ext) } break
    case 'manage': hidePopover(w); openUrl(w, `${S}://settings/#extensions`, true); break
    case 'store': hidePopover(w); openUrl(w, 'https://chromewebstore.google.com/'); break
    case 'close': hidePopover(w); break
    // boosts
    case 'boost-set': boostSet(w, id, arg); break
    case 'boost-zap': boostZap(w); break
    case 'boost-unzap': boostUnzap(w, id); break
    case 'boost-reset': boostReset(w); break
    // translation
    default: if (sub.startsWith('tr-')) translateCommand(w, sub, id)
  }
}

// ─────────────────────────────────────────────────────────────
//  Page translation – on this computer (src/translate.js), the page side is
//  in preload-tab.js. Only language files come from the internet (Mozilla).
// ─────────────────────────────────────────────────────────────
let translator = null
function getTranslator() {
  if (translator) return translator
  const pkg = path.join(path.dirname(require.resolve('@browsermt/bergamot-translator/package.json')), 'worker')
  translator = new translation.Translator({
    dir: path.join(app.getPath('userData'), 'Translation'),
    // Node's own fetch: plain requests without cookies (Mozilla's file server turns Chromium's requests away with 406)
    fetch: (url) => fetch(url),
    engineFiles: () => ({
      workerSrc: fs.readFileSync(path.join(pkg, 'translator-worker.js'), 'utf8'),
      glue: fs.readFileSync(path.join(pkg, 'bergamot-translator-worker.js'), 'utf8'),
      wasm: fs.readFileSync(path.join(pkg, 'bergamot-translator-worker.wasm')),
    }),
  })
  return translator
}
// languages you read (from the system's language list) – pages in these aren't offered
const systemLangs = () => [...new Set((app.getPreferredSystemLanguages?.() || []).concat(app.getLocale()).map(translation.normLang).filter(Boolean))]
const targetLang = () => (translation.isLang(settings.data.translateTo) ? settings.data.translateTo : systemLangs()[0] || 'en')
const trOf = (t) => t.tr || (t.tr = { lang: null, sure: false, pick: null, manual: false, state: 'off', gen: 0, from: null, to: null, got: 0, size: 0, done: 0, total: 0, error: '', keep: null })
const bareHost = (url) => hostOf(url).replace(/^www\./, '')
const neverSite = (url) => { const h = bareHost(url); return !!h && settings.data.translateNeverSites.some((x) => h === x || h.endsWith('.' + x)) }
const pageUrl = (t) => displayUrl(t.wc.isDestroyed() ? t.url : t.wc.getURL() || t.url)
function trButton(t) {
  const tr = trOf(t), url = pageUrl(t)
  if (!/^https?:/.test(url)) return null
  let show = tr.state !== 'off' || tr.manual
  if (!show && settings.data.translateOffer && tr.lang && !neverSite(url) && !settings.data.translateNever.includes(tr.lang)) {
    const to = targetLang()
    show = translation.canTranslate(tr.lang, to) && !systemLangs().includes(tr.lang)
  }
  if (!show) return null
  return { on: tr.state === 'on' || tr.state === 'busy', busy: tr.state === 'loading' || tr.state === 'busy', error: tr.state === 'error',
    title: tr.state === 'off' || tr.state === 'error' ? (tr.lang ? `Translate this ${translation.LANGS[tr.lang]} page` : 'Translate this page') : `Translated from ${translation.LANGS[tr.from]} – click for the original` }
}
function trPush(t, slow) {
  if (slow) { const now = Date.now(); if (now - (t.trPushedAt || 0) < 250) { clearTimeout(t.trPushT); t.trPushT = setTimeout(() => trPush(t), 260); return } t.trPushedAt = now }
  pushState(t.w)
  if (t.w.popoverOpen && t.w.popoverKind === 'translate' && t.w.active === t) refreshPopover(t.w)
}
function trNavigated(t) {
  const tr = trOf(t)
  tr.gen++
  Object.assign(tr, { lang: null, sure: false, pick: null, manual: false, state: 'off', error: '', done: 0, total: 0 }) // tr.keep stays: you're still reading in that language
}
async function translatePage(t, from, to) {
  const tr = trOf(t)
  if (!translation.canTranslate(from, to) || t.wc.isDestroyed()) return
  if (tr.state === 'busy' || tr.state === 'on') t.wc.send('argon-translate', 'restore')
  const gen = ++tr.gen
  Object.assign(tr, { state: 'loading', from, to, got: 0, size: 0, done: 0, total: 0, error: '', keep: { from, to } })
  trPush(t)
  try {
    await getTranslator().prepare(from, to, (got, size) => { if (tr.gen === gen) { tr.got = got; tr.size = size; trPush(t, true) } })
  } catch (e) {
    if (tr.gen !== gen) return
    console.error('[argon] translation:', e)
    Object.assign(tr, { state: 'error', error: e.message || String(e) })
    return trPush(t)
  }
  if (tr.gen !== gen || t.wc.isDestroyed()) return
  tr.state = 'busy'
  trPush(t)
  t.wc.send('argon-translate', 'start', { from, to, gen })
}
function showOriginal(t) {
  const tr = trOf(t)
  tr.gen++
  Object.assign(tr, { state: 'off', keep: null, error: '', done: 0, total: 0 })
  if (!t.wc.isDestroyed()) t.wc.send('argon-translate', 'restore')
  trPush(t)
}
function onPageLang(t, info) {
  const tr = trOf(t)
  if (tr.state !== 'off') return
  tr.lang = translation.isLang(info?.lang) ? info.lang : null
  tr.sure = !!info?.sure
  const url = pageUrl(t), lang = tr.lang
  if (lang && /^https?:/.test(url) && !neverSite(url)) {
    // after you translate once, following links in this tab keeps translating
    if (tr.keep && tr.keep.from === lang && translation.canTranslate(lang, tr.keep.to)) return translatePage(t, lang, tr.keep.to)
    const to = targetLang()
    if (settings.data.translateAlways.includes(lang) && translation.canTranslate(lang, to)) return translatePage(t, lang, to)
  }
  trPush(t)
}
function openTranslatePanel(t) {
  trOf(t).manual = true
  pushState(t.w, 0)
  setTimeout(() => !t.w.win.isDestroyed() && t.w.win.webContents.send('open-translate'), 60)
}
function translatePanelData(w) {
  const t = w.active
  if (!t) return { state: 'off', langs: [] }
  const tr = trOf(t), url = pageUrl(t)
  const active = tr.state !== 'off'
  const from = active && tr.from ? tr.from : tr.pick || tr.lang
  return {
    host: bareHost(url), state: tr.state, from, to: active && tr.to ? tr.to : targetLang(), detected: tr.lang, sure: tr.sure,
    got: tr.got, size: tr.size, done: tr.done, total: tr.total, error: tr.error,
    langs: Object.entries(translation.LANGS).sort((a, b) => a[1].localeCompare(b[1])),
    always: !!from && settings.data.translateAlways.includes(from), never: !!from && settings.data.translateNever.includes(from), neverSite: neverSite(url),
  }
}
function translateCommand(w, sub, arg) {
  const t = w.active
  if (!t) return
  const tr = trOf(t)
  const listToggle = (key, value, on) => {
    const list = settings.data[key].filter((x) => x !== value)
    if (on) list.push(value)
    settings.data[key] = list
  }
  switch (sub) {
    case 'tr-go': {
      const from = tr.pick || tr.lang, to = targetLang()
      if (translation.canTranslate(from, to)) translatePage(t, from, to)
      break
    }
    case 'tr-original': showOriginal(t); break
    case 'tr-retry': if (tr.from && tr.to) translatePage(t, tr.from, tr.to); break
    case 'tr-from':
      if (!translation.isLang(arg)) break
      tr.pick = arg
      if (tr.state !== 'off' && tr.to) { if (arg === tr.to) showOriginal(t); else translatePage(t, arg, tr.to) }
      break
    case 'tr-to':
      if (!translation.isLang(arg)) break
      settings.data.translateTo = arg
      settings.save()
      if (tr.state !== 'off' && tr.from) { if (arg === tr.from) showOriginal(t); else translatePage(t, tr.from, arg) }
      break
    case 'tr-always': {
      const from = tr.state !== 'off' ? tr.from : tr.pick || tr.lang
      if (!translation.isLang(from)) break
      listToggle('translateAlways', from, !!arg)
      if (arg) listToggle('translateNever', from, false)
      settings.save()
      if (arg && tr.state === 'off' && translation.canTranslate(from, targetLang())) translatePage(t, from, targetLang())
      break
    }
    case 'tr-never': {
      const from = tr.state !== 'off' ? tr.from : tr.pick || tr.lang
      if (!translation.isLang(from)) break
      listToggle('translateNever', from, !!arg)
      if (arg) listToggle('translateAlways', from, false)
      settings.save()
      break
    }
    case 'tr-site': {
      const h = bareHost(pageUrl(t))
      if (!h) break
      listToggle('translateNeverSites', h, !!arg)
      settings.save()
      break
    }
    case 'tr-settings': hidePopover(w); openUrl(w, `${S}://settings/#languages`, true); return
  }
  trPush(t)
}
function setupTranslateIpc() {
  // from the page script in a tab (preload-tab.js)
  ipcMain.on('argon-translate-page', (e, cmd, a, b, c) => {
    const t = tabs.get(e.sender.id)
    if (!t || !e.senderFrame || e.senderFrame.parent) return
    const tr = trOf(t)
    if (cmd === 'lang') return onPageLang(t, a)
    if (a !== tr.gen || !['busy', 'on'].includes(tr.state)) return
    if (cmd === 'progress') { tr.done = +b || 0; tr.total = +c || 0; trPush(t, true) }
    else if (cmd === 'done') { Object.assign(tr, { state: 'on', done: +b || 0, total: +c || 0 }); trPush(t) }
    else if (cmd === 'error') { Object.assign(tr, { state: 'error', error: String(b || 'Translation failed.').slice(0, 300) }); trPush(t) }
  })
  ipcMain.handle('argon-translate-run', async (e, gen, texts) => {
    const t = tabs.get(e.sender.id)
    const tr = t?.tr
    if (!tr || !e.senderFrame || e.senderFrame.parent || tr.gen !== gen || !['busy', 'on'].includes(tr.state)) throw new Error('stale')
    if (!Array.isArray(texts) || texts.length > 100) throw new Error('bad request')
    const out = await getTranslator().translate(tr.from, tr.to, texts.map((x) => String(x).slice(0, 50000)))
    if (process.env.ARGON_TEST) (global.trLog ||= []).push({ texts, out }) // automated tests look at what went in and out
    return out
  })
}

// ─────────────────────────────────────────────────────────────
//  Picture-in-picture
// ─────────────────────────────────────────────────────────────
const PIP_SCRIPT = `(async () => {
  if (document.pictureInPictureElement) { await document.exitPictureInPicture(); return 'exited' }
  const vids = [...document.querySelectorAll('video')].filter((v) => v.readyState > 0)
  if (!vids.length) return 'none'
  const v = vids.find((v) => !v.paused) || vids.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]
  v.disablePictureInPicture = false
  v.removeAttribute('disablepictureinpicture')
  await v.requestPictureInPicture()
  return 'entered'
})()`
async function detectVideo(t) {
  if (!t || t.wc.isDestroyed()) return false
  for (const f of t.wc.mainFrame.framesInSubtree) {
    try { if (await f.executeJavaScript('!!document.querySelector("video")')) return true } catch {}
  }
  return false
}
async function pipToggle(t, preferFrame) {
  if (!t || t.wc.isDestroyed()) return
  const frames = preferFrame ? [preferFrame, ...t.wc.mainFrame.framesInSubtree.filter((f) => f !== preferFrame)] : t.wc.mainFrame.framesInSubtree
  for (const f of frames) {
    try {
      const r = await f.executeJavaScript(PIP_SCRIPT, true) // true = counts as a user click
      if (r === 'entered' || r === 'exited') return r
    } catch (e) { /* frame without video or blocked – try the next one */ }
  }
}

// ─────────────────────────────────────────────────────────────
//  Boosts – restyle any site (stored per hostname, locally)
// ─────────────────────────────────────────────────────────────
const BOOST_FONTS = {
  sans: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  helvetica: '"Helvetica Neue", Helvetica, Arial, sans-serif',
  mono: 'ui-monospace, "SF Mono", Menlo, monospace',
  rounded: 'ui-rounded, "SF Pro Rounded", system-ui, sans-serif',
  serif: '"New York", ui-serif, Georgia, serif',
  futura: 'Futura, "Century Gothic", sans-serif',
  avenir: '"Avenir Next", Avenir, sans-serif',
  georgia: 'Georgia, "Times New Roman", serif',
  typewriter: '"American Typewriter", "Courier New", monospace',
  chalkboard: '"Chalkboard SE", "Comic Sans MS", cursive',
}
const cssSafe = (s) => String(s || '').replace(/[<>{}]/g, '')
function boostCss(b) {
  if (!b || !b.on) return ''
  let css = ''
  const f = []
  if (b.hue) f.push(`hue-rotate(${b.hue}deg)`)
  if (b.sat != null && b.sat !== 100) f.push(`saturate(${b.sat}%)`)
  if (b.bright != null && b.bright !== 100) f.push(`brightness(${b.bright}%)`)
  if (f.length) css += `html { filter: ${f.join(' ')} !important; }\n`
  const fam = b.font === 'custom' ? (b.customFont ? `"${cssSafe(b.customFont)}", sans-serif` : '') : BOOST_FONTS[b.font]
  if (fam) {
    css += `body, body *:not(code):not(pre):not(pre *):not(code *):not(kbd):not(samp):not(i):not(.fa):not([class*="icon" i]):not([class*="material" i]):not([class*="symbol" i]):not([class^="fa-"]):not([class*=" fa-"]) { font-family: ${fam} !important; }\n`
  }
  for (const z of b.zaps || []) css += `${z} { display: none !important; }\n`
  if (b.css) css += b.css + '\n'
  return css
}
// Dark pages (Boost → Dark mode, and "Force dark" for light pages) use Chromium's own auto-dark,
// the one behind Chrome's "Auto Dark Mode for Web Contents" flag. It darkens backgrounds and text but
// keeps colours, photos, videos and emoji right, which an invert filter can't. Switched per tab.
// what a page should look like before it has loaded: dark if its Boost says so, or if "Force dark"
// is on (the check at dom-ready switches it off again for pages that are dark already)
function prepareDark(t, url) {
  if (t.wc.isDestroyed()) return
  const b = t.w.isPrivate ? null : settings.data.boosts[hostOf(url)]
  const boostDark = !!(b && b.on && b.dark)
  const force = !boostDark && settings.data.forceDark && nativeTheme.shouldUseDarkColors && /^https?:/.test(url)
  t.forcedDark = force
  t.darkTries = 0
  setAutoDark(t, boostDark || force)
}
// Chromium's auto-dark darkens the page but not the browser's scrollbar; a dark one to match.
// User-level CSS, so sites that style their own scrollbar keep theirs.
const DARK_SCROLLBAR_CSS = 'html { scrollbar-color: #6b6b6b #1c1c1c; }'
function setAutoDark(t, on) {
  t.wantDark = on
  if (t.wc.isDestroyed() || !!t.autoDark === on) return
  const dbg = t.wc.debugger
  // a page that opens in a new renderer process drops the connection: connect again
  const retry = () => {
    t.autoDark = false
    if (!t.wantDark || t.darkRetry || t.wc.isDestroyed() || (t.darkTries = (t.darkTries || 0) + 1) > 5) return
    t.darkRetry = true
    setTimeout(() => { t.darkRetry = false; if (t.wantDark) setAutoDark(t, true) }, 30)
  }
  try {
    if (on) {
      if (!dbg.isAttached()) dbg.attach('1.3')
      if (!t.dbgHooked) { t.dbgHooked = true; dbg.on('detach', () => { if (t.ourDetach) t.ourDetach = false; else retry() }) }
      t.autoDark = true
      dbg.sendCommand('Emulation.setAutoDarkModeOverride', { enabled: true }).catch(retry)
    } else {
      t.autoDark = false
      if (dbg.isAttached()) { t.ourDetach = true; dbg.detach() } // detaching drops the override
    }
    syncDarkScrollbar(t)
  } catch (e) { console.error('auto-dark:', e.message); retry() }
}
const PAGE_IS_LIGHT = `(() => {
  const lum = (c) => { const m = (c || '').match(/[\\d.]+/g); if (!m) return null; const [r, g, b, a = 1] = m.map(Number); if (a === 0) return null; return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 }
  const b = document.body ? lum(getComputedStyle(document.body).backgroundColor) : null
  const h = lum(getComputedStyle(document.documentElement).backgroundColor)
  return (b ?? h ?? 1) > 0.5
})()`
async function syncDarkScrollbar(t) {
  if (t.wc.isDestroyed()) return
  if (t.autoDark && !t.scrollKey) t.scrollKey = await t.wc.insertCSS(DARK_SCROLLBAR_CSS, { cssOrigin: 'user' }).catch(() => null)
  else if (!t.autoDark && t.scrollKey) { const k = t.scrollKey; t.scrollKey = null; await t.wc.removeInsertedCSS(k).catch(() => {}) }
}
async function applyBoost(t, { checkDark = false } = {}) {
  if (!t || t.wc.isDestroyed()) return
  const url = t.wc.getURL()
  const host = hostOf(url)
  const b = t.w.isPrivate ? null : settings.data.boosts[host]
  const css = boostCss(b)
  let dark = !!(b && b.on && b.dark)
  if (!dark && settings.data.forceDark && nativeTheme.shouldUseDarkColors && /^https?:/.test(url)) {
    // decided once the page has loaded (auto-dark doesn't change computed colours, so the check
    // stays right); until then the last page's choice is kept, so a light page doesn't flash white
    if (checkDark) t.forcedDark = await t.wc.executeJavaScript(PAGE_IS_LIGHT).catch(() => false)
    dark = !!t.forcedDark
  } else t.forcedDark = false
  if (t.wc.isDestroyed()) return
  setAutoDark(t, dark)
  syncDarkScrollbar(t)
  if (t.boostKey) { try { await t.wc.removeInsertedCSS(t.boostKey) } catch {} t.boostKey = null }
  if (css) { try { t.boostKey = await t.wc.insertCSS(css, { cssOrigin: 'user' }) } catch {} }
}
function reapplyAllPages() {
  for (const t of tabs.values()) { t.forcedDark = false; applyBoost(t, { checkDark: true }) }
}
function setColorScheme(v) {
  settings.data.colorScheme = ['light', 'dark'].includes(v) ? v : 'system'
  nativeTheme.themeSource = settings.data.colorScheme
  settings.save()
  appMenu()
  pushAll()
}
function setForceDark(on) {
  settings.data.forceDark = !!on
  settings.save()
  appMenu()
  reapplyAllPages()
}
function applyBoostToHost(host) {
  for (const t of tabs.values()) if (hostOf(t.wc.getURL()) === host) applyBoost(t)
}
function boostHost(w) { return hostOf(displayUrl(w.active?.wc.getURL() || '')) }
function boostPanelData(w) {
  const host = boostHost(w)
  return {
    host, boost: settings.data.boosts[host] || { on: false, dark: false, hue: 0, sat: 100, bright: 100, font: '', customFont: '', zaps: [], css: '' },
    fonts: Object.keys(BOOST_FONTS),
  }
}
const BOOST_KEYS = { on: 'boolean', dark: 'boolean', hue: 'number', sat: 'number', bright: 'number', font: 'string', customFont: 'string', css: 'string' }
function boostSet(w, key, value) {
  const host = boostHost(w)
  if (!host || !(key in BOOST_KEYS) || typeof value !== BOOST_KEYS[key]) return
  const b = settings.data.boosts[host] ||= { on: true, dark: false, hue: 0, sat: 100, bright: 100, font: '', customFont: '', zaps: [], css: '' }
  if (key === 'css') value = value.slice(0, 20000)
  if (key === 'customFont') value = value.replace(/[^\w \-.]/g, '').slice(0, 60)
  b[key] = value
  if (key !== 'on') b.on = true // touching any control switches the boost on
  settings.save()
  applyBoostToHost(host)
  pushAll()
  if (['on', 'dark', 'font', 'customFont'].includes(key)) refreshPopover(w)
}
function boostReset(w) {
  const host = boostHost(w)
  delete settings.data.boosts[host]
  settings.save()
  applyBoostToHost(host)
  refreshPopover(w)
  pushAll()
}
function boostUnzap(w, sel) {
  const b = settings.data.boosts[boostHost(w)]
  if (!b) return
  b.zaps = (b.zaps || []).filter((z) => z !== sel)
  settings.save(); applyBoostToHost(boostHost(w)); refreshPopover(w)
}
const ZAP_SCRIPT = `new Promise((resolve) => {
  const box = document.createElement('div')
  const tip = document.createElement('div')
  box.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;outline:3px solid #6b2bff;background:rgba(107,43,255,.18);transition:all 60ms ease;left:0;top:0;width:0;height:0'
  tip.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;left:50%;top:14px;transform:translateX(-50%);background:#0a0a0a;color:#f2f1ec;font:600 12px/1 ui-monospace,Menlo,monospace;padding:9px 12px;letter-spacing:.04em;text-transform:uppercase;border:2px solid #f2f1ec'
  tip.textContent = 'Click an element to zap it · Esc to cancel'
  document.documentElement.append(box, tip)
  let cur = null
  const selector = (el) => {
    const parts = []
    for (let n = el; n && n.nodeType === 1 && n !== document.body && n !== document.documentElement && parts.length < 5; n = n.parentElement) {
      if (n.id && /^[A-Za-z][\\w-]*$/.test(n.id)) { parts.unshift('#' + n.id); break }
      let p = n.tagName.toLowerCase()
      const cls = [...n.classList].filter((c) => /^[A-Za-z_-][\\w-]*$/.test(c) && c.length < 40).slice(0, 2)
      if (cls.length) p += '.' + cls.join('.')
      const par = n.parentElement
      if (par) { const same = [...par.children].filter((c) => c.tagName === n.tagName); if (same.length > 1) p += ':nth-of-type(' + (same.indexOf(n) + 1) + ')' }
      parts.unshift(p)
    }
    return parts.join(' > ')
  }
  const move = (e) => {
    const el = document.elementFromPoint(e.clientX, e.clientY)
    if (!el || el === box || el === tip) return
    cur = el
    const r = el.getBoundingClientRect()
    Object.assign(box.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' })
  }
  const block = (e) => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation() }
  const click = (e) => { block(e); done(cur ? selector(cur) : null) }
  const key = (e) => { if (e.key === 'Escape') { block(e); done(null) } }
  const evs = [['mousemove', move], ['click', click], ['mousedown', block], ['mouseup', block], ['pointerdown', block], ['pointerup', block], ['keydown', key]]
  evs.forEach(([n, f]) => addEventListener(n, f, true))
  function done(v) { evs.forEach(([n, f]) => removeEventListener(n, f, true)); box.remove(); tip.remove(); resolve(v) }
})`
async function boostZap(w) {
  const t = w.active
  const host = boostHost(w)
  if (!t || !host) return
  const anchor = w.boostAnchor
  hidePopover(w)
  t.wc.focus()
  let sel = null
  try { sel = await t.wc.executeJavaScriptInIsolatedWorld(1999, [{ code: ZAP_SCRIPT }], true) } catch {}
  if (sel && typeof sel === 'string' && sel.length < 500) {
    const b = settings.data.boosts[host] ||= { on: true, dark: false, hue: 0, sat: 100, bright: 100, font: '', customFont: '', zaps: [], css: '' }
    b.on = true
    b.zaps = [...new Set([...(b.zaps || []), sel])]
    settings.save()
    applyBoostToHost(host)
    pushAll()
  }
  if (anchor) showPopover(w, 'boost', anchor)
}

// ─────────────────────────────────────────────────────────────
//  Vertical tabs
// ─────────────────────────────────────────────────────────────
function setTabLayout(v) {
  settings.data.tabLayout = v === 'side' ? 'side' : 'top'
  settings.save()
  appMenu()
  pushAll()
}

async function confirmRemoveExtension(w, e) {
  const { response } = await dialog.showMessageBox(w.win, { type: 'question', buttons: ['Cancel', 'Remove'], defaultId: 1, cancelId: 0, message: `Remove “${e.name}”?` })
  if (response !== 1) return
  await removeExtension(e.id).catch(() => {})
  pushAll()
}

function listExtensions() {
  return browserSession.extensions.getAllExtensions().map((e) => {
    const m = e.manifest
    const opt = m.options_ui?.page || m.options_page
    const icons = m.icons || {}
    const iconKey = Object.keys(icons).sort((a, b) => b - a).find((k) => k <= 128) || Object.keys(icons)[0]
    return {
      id: e.id, name: e.name, version: e.version,
      description: (m.description || '').startsWith('__MSG_') ? '' : (m.description || ''),
      options: opt ? `chrome-extension://${e.id}/${opt}` : null,
      icon: iconKey ? `crx://extension-icon/${e.id}/32/2?partition=persist:${S}` : null,
      local: e.path.startsWith(LOCAL_EXT_DIR()),
      hasAction: hasAction(e),
      hidden: settings.data.hiddenExtensions.includes(e.id),
      mv: m.manifest_version,
    }
  })
}

async function removeExtension(id) {
  const ext = browserSession.extensions.getExtension(id)
  if (ext && ext.path.startsWith(LOCAL_EXT_DIR())) {
    browserSession.extensions.removeExtension(id)
    fs.rmSync(ext.path, { recursive: true, force: true })
  } else {
    await cws.uninstallExtension(id, { session: browserSession, extensionsPath: EXT_DIR() })
  }
}

async function installFromStore(input) {
  const id = (String(input).match(/[a-p]{32}/) || [])[0]
  if (!id) throw new Error('That is not a Chrome Web Store link or extension ID.')
  const ext = await cws.installExtension(id, { session: browserSession, extensionsPath: EXT_DIR() })
  return { id: ext.id, name: ext.name }
}

// ─────────────────────────────────────────────────────────────
//  importing
// ─────────────────────────────────────────────────────────────
let lastScan = []

// Returns { count, folder }: folder is set when the import went into its own folder
function mergeBookmarks(title, { bar, other }) {
  const bm = bookmarks.data
  const conv = (arr) => arr.filter(Boolean).map(store.reId)
  const n = importer.count(bar) + importer.count(other)
  if (!n) return { count: 0, folder: null }
  let folder = null
  if (!bm.bar.children.length && !bm.other.children.length) {
    bm.bar.children.push(...conv(bar))
    bm.other.children.push(...conv(other))
  } else {
    // you already have bookmarks: keep the imported ones together in a folder at the START of
    // the bar, so it's never hidden in the "»" overflow of a full bar
    const kids = conv(bar)
    if (other.length) kids.push(store.reId({ type: 'folder', title: 'Other bookmarks', children: other }))
    folder = title
    bm.bar.children.unshift({ id: store.newId(), type: 'folder', title, children: kids })
  }
  bookmarks.save()
  pushAll()
  ensureBookmarkIcons()
  return { count: n, folder }
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true })
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (e.name === '_metadata') continue // Chrome's signature data – not needed here
    const s = path.join(src, e.name), d = path.join(dst, e.name)
    if (e.isDirectory()) copyDir(s, d)
    else if (e.isFile()) fs.copyFileSync(s, d)
  }
}

async function importExtension(ext) {
  if (ext.webStore && ext.id) {
    try {
      const r = await cws.installExtension(ext.id, { session: browserSession, extensionsPath: EXT_DIR() })
      return { name: ext.name, ok: true, how: 'installed fresh from Chrome Web Store', id: r.id }
    } catch (e) {
      if (!ext.path) return { name: ext.name, ok: false, how: 'not found in Chrome Web Store' }
    }
  }
  if (ext.path) {
    try {
      const dst = path.join(LOCAL_EXT_DIR(), ext.id)
      fs.rmSync(dst, { recursive: true, force: true })
      copyDir(ext.path, dst)
      const r = await loadLocalExtension(dst)
      return { name: ext.name, ok: true, how: 'copied from your profile', id: r.id }
    } catch (e) {
      return { name: ext.name, ok: false, how: e.message.slice(0, 160) }
    }
  }
  return { name: ext.name, ok: false, how: 'this add-on only exists for Firefox – look for a Chrome version in the Web Store' }
}

async function runImport(key, opts) {
  const src = lastScan.find((s) => s.key === key)
  if (!src) throw new Error('Rescan first.')
  const label = src.browser + (src.profile && !/^Default/.test(src.profile) ? ` (${src.profile})` : '')
  const report = { bookmarks: 0, extensions: [] }
  if (opts.bookmarks) { const m = mergeBookmarks(`Imported from ${label}`, importer.loadBookmarks(src._src)); report.bookmarks = m.count; report.folder = m.folder }
  for (const id of opts.extensions || []) {
    const ext = src.extensions.find((e) => (e.id || e.firefoxId) === id)
    if (ext) report.extensions.push(await importExtension(ext))
  }
  pushAll()
  return report
}

// ─────────────────────────────────────────────────────────────
//  themes
// ─────────────────────────────────────────────────────────────
function listThemes() {
  return fs.readdirSync(THEMES).filter((f) => f.endsWith('.css')).map((f) => {
    const css = fs.readFileSync(path.join(THEMES, f), 'utf8')
    const meta = (k) => (css.match(new RegExp(`@${k}\\s+(.+)`)) || [])[1]?.trim()
    return { id: f.replace(/\.css$/, ''), name: meta('name') || f, description: meta('description') || '' }
  })
}
function broadcastTheme() {
  const theme = settings.data.theme
  for (const w of windows.values()) {
    w.win.webContents.send('theme', theme)
    w.overlay?.webContents.send('theme', theme)
    w.popover?.webContents.send('theme', theme)
    w.mini?.webContents.send('theme', theme)
    for (const t of w.tabs) if (t.url.startsWith(`${S}://`)) t.wc.send('theme', theme)
  }
}

// ─────────────────────────────────────────────────────────────
//  IPC: browser UI (trusted local file)
// ─────────────────────────────────────────────────────────────
function setupUiIpc() {
  ipcMain.on('ui', (e, cmd, a, b, c) => {
    const w = winOf(e.sender)
    if (!w) return
    const t = a != null ? tabs.get(a) : null
    switch (cmd) {
      case 'mini': miniCommand(w, a, b, c); break
      case 'mini-toggle': miniToggle(w); break
      case 'chrome-height':
        // the toolbar is hidden during video fullscreen; keep its real height for when it comes back
        if (w.fullscreenTab && !a) break
        if (w.holdInsets) { w.lateInsets = [Math.round(a), Math.round(b || 0)]; break }
        w.chromeH = Math.round(a); w.chromeL = Math.round(b || 0); layout(w)
        // first reports arrive while the bookmarks bar etc. are still appearing: wait until it's stable
        if (!w.settled) { clearTimeout(w.settleT); w.settleT = setTimeout(() => settle(w), 150) }
        break
      case 'vtab-width': settings.data.vtabWidth = Math.max(150, Math.min(480, Math.round(a))); settings.save(); break
      case 'vtab-collapse': settings.data.vtabCollapsed = !settings.data.vtabCollapsed; settings.save(); pushAll(); break
      case 'tab-layout': setTabLayout(a); break
      case 'split': splitMenu(w); break
      case 'split-ratio': { const sp = splitOf(w.active); if (sp && typeof a === 'number') { sp.ratio = Math.max(0.15, Math.min(0.85, a)); layout(w) } break }
      case 'theme-tokens':
        if (a && typeof a === 'object') {
          w.tokens = a
          for (const tab of w.tabs) if (!tab.wc.isDestroyed()) tab.wc.send('argon-gesture-style', a)
        }
        break
      case 'pip': pipToggle(w.active); break
      case 'boost-menu': w.boostAnchor = a; toggleBoostPopover(w, a); break
      case 'translate-menu': togglePopover(w, 'translate', a); break
      case 'new-tab': createTab(w, homeUrl()); break
      case 'select-tab': t && selectTab(t); break
      case 'close-tab': t && closeTab(t); break
      case 'tab-menu': t && tabMenu(w, t); break
      case 'move-tab': {
        if (!t) break
        const from = w.tabs.indexOf(t)
        w.tabs.splice(from, 1)
        w.tabs.splice(Math.max(0, Math.min(b, w.tabs.length)), 0, t)
        pushState(w)
        break
      }
      case 'tab-drag':
        if (a === 'start') prepareWindow(w)
        else if (a === 'move') { if (tabDrag) { tabDrag.heard = Date.now(); tabDragMove() } }
        else if (a === 'end') tabDragEnd()
        else if (a === 'out') tabDragStart(w, tabs.get(b), c)
        break
      case 'drop-index': if (Number.isInteger(a)) w.dropIndex = a; break
      case 'mute-tab': if (t) { t.wc.setAudioMuted(!t.wc.isAudioMuted()); pushState(w) } break
      case 'navigate': {
        hideOverlay(w)
        const url = resolveInput(a)
        if (!url) break
        if (w.active) { loadIn(w.active, url); w.active.wc.focus() } else createTab(w, url)
        break
      }
      case 'back': w.active?.wc.navigationHistory.goBack(); break
      case 'forward': w.active?.wc.navigationHistory.goForward(); break
      case 'reload': reload(w.active); break
      case 'stop': w.active?.wc.stop(); break
      case 'home': w.active && loadIn(w.active, homeUrl()); break
      case 'bookmark': toggleBookmark(w); break
      case 'menu': mainMenu(w); break
      case 'downloads': downloadsMenu(w); break
      case 'ext-menu': toggleExtPopover(w, a); break
      case 'ext-item-menu': showExtPopover(w, b, a); break
      case 'pop': popoverCommand(w, a, b, c); break
      case 'shield': shieldMenu(w); break
      case 'update': {
        if (updater.state.phase === 'ready') updater.apply()
        else openUrl(w, `${S}://settings/#updates`, true)
        break
      }
      case 'open-bookmark': {
        const hit = store.findBookmark((n) => n.id === a)
        if (!hit) break
        if (hit.node.type === 'folder') bookmarkFolderMenu(w, hit.node, b)
        else if (b?.newTab) createTab(w, hit.node.url, { active: false })
        else openUrl(w, hit.node.url)
        break
      }
      case 'bookmark-menu': { const hit = store.findBookmark((n) => n.id === a); if (hit) bookmarkItemMenu(w, hit.node); break }
      case 'bookmark-overflow': {
        // the bookmarks that didn't fit on the bar, as a menu
        const ids = new Set(Array.isArray(a) ? a.map(String) : [])
        const nodes = bookmarks.data.bar.children.filter((n) => ids.has(n.id))
        if (nodes.length) bookmarkFolderMenu(w, { children: nodes }, b || { x: 0, y: 0 })
        break
      }
      case 'overlay': showOverlay(w, a); break
      case 'overlay-hide': hideOverlay(w); break
      case 'overlay-pick': w.win.webContents.send('overlay-pick', a); break
      case 'find': if (w.active && a) { w.findOpen = true; w.active.wc.findInPage(a, b || {}) } break
      case 'find-stop': w.findOpen = false; w.active?.wc.stopFindInPage('clearSelection'); w.active?.wc.focus(); break
      case 'focus-page': w.active?.wc.focus(); break
      case 'window': {
        if (a === 'close') w.win.close()
        else if (a === 'min') w.win.minimize()
        else if (a === 'max') w.win.isMaximized() ? w.win.unmaximize() : w.win.maximize()
        break
      }
    }
  })
  ipcMain.handle('ui-suggest', (e, text) => suggest(text))
  ipcMain.handle('ui-suggest-remote', (e, text) => remoteSuggest(text, winOf(e.sender)))
  // trackpad swipe from a tab's preload
  ipcMain.on('tab-gesture', (e, dir) => {
    const t = tabs.get(e.sender.id)
    if (!t) return
    const nh = t.wc.navigationHistory
    if (dir === 'back' && nh.canGoBack()) nh.goBack()
    if (dir === 'forward' && nh.canGoForward()) nh.goForward()
  })
}

// ─────────────────────────────────────────────────────────────
//  IPC: internal pages (argon://…) – only accepted from those pages
// ─────────────────────────────────────────────────────────────
function setupPageIpc() {
  const SETTABLE = new Set(Object.keys(settings.defaults).filter((k) => !['allowlist', 'migrations', 'boosts', 'hiddenExtensions', 'fpExceptions', 'updateCheckedAt', 'translateAlways', 'translateNever', 'translateNeverSites'].includes(k)))
  const handlers = {
    info: () => ({
      brand, version: app.getVersion(), chrome: process.versions.chrome, electron: process.versions.electron, platform: process.platform,
      dataDir: app.getPath('userData'), search: Object.entries(SEARCH).map(([id, s]) => ({ id, name: s.name })), personal: !!personal,
    }),
    'settings.get': () => settings.data,
    'google.reset': async () => {
      // forget Google's sign-in state (and any "blocked" memory) – you're signed out of Google afterwards
      for (const ses of [browserSession]) {
        await ses.clearStorageData({ origins: ['https://accounts.google.com', 'https://accounts.youtube.com', 'https://myaccount.google.com'] }).catch(() => {})
        for (const c of await ses.cookies.get({})) {
          if (/(^|\.)google\.[a-z.]+$|(^|\.)youtube\.com$/.test(c.domain.replace(/^\./, ''))) {
            const url = `http${c.secure ? 's' : ''}://${c.domain.replace(/^\./, '')}${c.path}`
            await ses.cookies.remove(url, c.name).catch(() => {})
          }
        }
      }
      return true
    },
    // home page profiles (src/homepages.js)
    'home.get': () => homes.state(),
    'home.save': (cfg, id) => homes.save(cfg, id),
    'home.apply': (cfg, id) => homes.apply(cfg, id),
    'home.undo': (id) => homes.undo(id),
    'home.use': (id) => homes.use(id),
    'home.add': (name, copyOf) => homes.add(name, copyOf),
    'home.rename': (id, name) => homes.rename(id, name),
    'home.remove': (id) => homes.remove(id),
    'home.pickBackground': async () => {
      const { filePaths } = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'heic'] }] })
      if (!filePaths?.[0]) return false
      let buf = fs.readFileSync(filePaths[0])
      if (/\.heic$/i.test(filePaths[0])) buf = nativeImage.createFromBuffer(buf).toJPEG(90)
      if (buf.length > 25 * 1024 * 1024) throw new Error('Image is larger than 25 MB.')
      return homes.addPicture(buf) // its key, for style.bgFile
    },
    'settings.set': async (key, value) => {
      if (!SETTABLE.has(key)) throw new Error('unknown setting')
      if (typeof value !== typeof settings.defaults[key]) throw new Error('bad value')
      if (key === 'translateTo' && value && !translation.isLang(value)) throw new Error('bad value')
      settings.data[key] = value
      settings.flush()
      if (key === 'theme') broadcastTheme()
      if (key === 'adblockLevel' || (key === 'adblock' && value && !shield.engine)) await shield.loadEngine()
      if (key === 'safeBrowsing' && value && !guard.count()) await guard.load().catch(() => {})
      if (key === 'showBookmarksBar' || key === 'tabLayout') appMenu()
      if (key === 'colorScheme') setColorScheme(value)
      if (key === 'startup' || key === 'clearOnExit') { if (sessionOn()) { tabSession.last = ''; writeSession() } else tabSession.reset() }
      if (key === 'forceDark') setForceDark(value)
      if (key === 'miniPlayer' || key === 'miniAuto') value ? miniWake() : miniTick()
      if (key === 'bookmarkIcons' && value) ensureBookmarkIcons()
      pushAll()
      return settings.data
    },
    'translate.info': async () => {
      const files = translator ? await translator.downloaded() : await getTranslator().downloaded()
      return {
        langs: Object.entries(translation.LANGS).sort((a, b) => a[1].localeCompare(b[1])),
        target: targetLang(), auto: systemLangs()[0] || 'en', read: systemLangs(),
        always: settings.data.translateAlways, never: settings.data.translateNever, sites: settings.data.translateNeverSites,
        files: files.map((f) => ({ ...f, name: `${translation.LANGS[f.from] || f.from} → ${translation.LANGS[f.to] || f.to}` })),
      }
    },
    'translate.remove': (list, value) => {
      const key = { always: 'translateAlways', never: 'translateNever', sites: 'translateNeverSites' }[list]
      if (!key) throw new Error('unknown list')
      settings.data[key] = settings.data[key].filter((x) => x !== value)
      settings.save(); pushAll()
    },
    'translate.clear': async () => { await getTranslator().clear(); return true },
    'fp.remove': (host) => { settings.data.fpExceptions = settings.data.fpExceptions.filter((h) => h !== host); settings.save(); pushAll() },
    'guard.info': () => ({ rules: guard.count(), updated: guard.updated }),
    'guard.refresh': async () => { await guard.load({ force: true }); return { rules: guard.count(), updated: guard.updated } },
    // "visit anyway" on the warning page – allowed until Argon restarts
    'guard.proceed': (url) => { if (typeof url === 'string' && /^https?:\/\//.test(url)) guard.allow(url); return true },
    'update.info': () => updater.info(),
    'update.check': () => updater.check(),
    'update.install': () => updater.install(),
    'update.apply': () => updater.apply(),
    'allowlist.remove': (host) => { settings.data.allowlist = settings.data.allowlist.filter((h) => h !== host); settings.save(); pushAll() },
    'siteperms.clear': () => { settings.data.sitePerms = {}; settings.save() },
    themes: () => listThemes(),
    'appicon.list': () => {
      const list = APP_ICONS.map(([id, name]) => ({ id, name }))
      if (fs.existsSync(CUSTOM_ICON())) list.push({ id: 'custom', name: 'Your own' })
      return list.map((x) => ({ ...x, src: nativeImage.createFromPath(iconFile(x.id)).resize({ width: 128, height: 128, quality: 'best' }).toDataURL(), on: (settings.data.appIcon || 'classic') === x.id }))
    },
    'appicon.set': (id) => {
      if (id !== 'custom' && !APP_ICONS.some(([k]) => k === id)) throw new Error('unknown icon')
      settings.data.appIcon = id; settings.save(); applyAppIcon()
      return true
    },
    'appicon.custom': async () => {
      const { filePaths } = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'heic', 'icns', 'ico', 'bmp', 'webp', 'tiff'] }] })
      if (!filePaths?.[0]) return false
      let img = nativeImage.createFromPath(filePaths[0])
      if (img.isEmpty()) throw new Error('That file isn’t an image Argon can read.')
      const { width, height } = img.getSize()
      const side = Math.min(width, height) // centre square
      img = img.crop({ x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side }).resize({ width: 1024, height: 1024, quality: 'best' })
      fs.writeFileSync(CUSTOM_ICON(), img.toPNG())
      settings.data.appIcon = 'custom'; settings.save(); applyAppIcon()
      return true
    },
    stats: () => ({ blockedTotal: settings.data.blockedTotal || 0, rules: shield.ruleCount(), guard: guard.count(), guardUpdated: guard.updated }),
    'adblock.refresh': async () => { await shield.loadEngine({ forceRefresh: true }); return shield.ruleCount() },

    'bookmarks.get': () => bookmarks.data,
    'bookmarks.remove': (id) => { store.removeBookmark(id); pushAll() },
    'bookmarks.update': (id, patch) => { store.updateBookmark(id, patch); pushAll() },
    'bookmarks.addFolder': (title, parent) => { store.addFolder(title, parent); pushAll() },
    'bookmarks.add': (title, url, parent) => { store.addBookmark(title, url, parent); favicons.ensure(url); pushAll() },
    'favicons.map': () => {
      if (!settings.data.bookmarkIcons) return {}
      const out = {}
      for (const [host, v] of Object.entries(favicons.store.data)) if (v.d) out[host] = v.d
      return out
    },
    'bookmarks.move': (id, parentId, index) => {
      const hit = store.findBookmark((n) => n.id === id)
      const to = store.findBookmark((n) => n.id === parentId)?.node
      if (!hit?.parent || !to || to.type !== 'folder') return
      let bad = false
      const check = (n) => { if (n === to) bad = true; (n.children || []).forEach(check) }
      check(hit.node)
      if (bad) return
      hit.parent.children = hit.parent.children.filter((c) => c !== hit.node)
      to.children.splice(index == null ? to.children.length : index, 0, hit.node)
      bookmarks.save(); pushAll()
    },
    'bookmarks.export': async () => {
      const { filePath } = await dialog.showSaveDialog({ defaultPath: path.join(app.getPath('downloads'), `${brand.name.toLowerCase()}-bookmarks.html`) })
      if (!filePath) return false
      fs.writeFileSync(filePath, importer.bookmarksToHtml(bookmarks.data))
      shell.showItemInFolder(filePath)
      return true
    },
    'bookmarks.importHtml': async () => {
      const { filePaths } = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'Bookmarks HTML', extensions: ['html', 'htm'] }] })
      if (!filePaths?.[0]) return null
      const parsed = importer.parseBookmarksHtml(fs.readFileSync(filePaths[0], 'utf8'))
      const r = mergeBookmarks('Imported bookmarks', parsed)
      if (!r.count) throw new Error('No bookmarks found in that file. In Chrome or Edge open the bookmark manager, click ⋮ › Export bookmarks, and pick the file it saves.')
      return r
    },
    'import.scan': () => {
      lastScan = importer.scan()
      return lastScan.map(({ _src, ...r }) => r)
    },
    'import.run': (key, opts) => runImport(key, opts),
    'import.openPrivacySettings': () => shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles'),

    'extensions.list': () => listExtensions(),
    'extensions.remove': async (id) => { await removeExtension(id); pushAll() },
    'extensions.setHidden': (id, hidden) => { setExtHidden(String(id), !!hidden); return true },
    'extensions.install': (input) => installFromStore(input),
    'extensions.update': async () => { await cws.updateExtensions(browserSession); return listExtensions() },
    'extensions.openStore': (e) => openUrl(null, 'https://chromewebstore.google.com/'),

    'history.list': (q) => {
      q = (q || '').toLowerCase()
      return history.data.filter((h) => !q || h.url.toLowerCase().includes(q) || (h.title || '').toLowerCase().includes(q)).slice(0, 500)
    },
    'history.remove': (url) => { history.data = history.data.filter((h) => h.url !== url); history.save() },
    'history.clear': () => { history.reset() },
    'data.clear': async (what = {}) => {
      if (what.history) { history.reset(); favicons.clear() }
      if (what.cookies) await browserSession.clearStorageData()
      if (what.cache) await browserSession.clearCache()
      if (what.permissions) { settings.data.sitePerms = {}; settings.save() }
      return true
    },
    topSites: () => {
      const seen = new Set(), out = []
      for (const h of [...history.data].sort((a, b) => b.visits - a.visits)) {
        let host
        try { host = new URL(h.url).hostname } catch { continue }
        if (seen.has(host)) continue
        seen.add(host)
        out.push({ title: h.title, url: `https://${host}/`, host, icon: favicons.get(host) })
        if (out.length >= 8) break
      }
      return out
    },
    navigate: (text) => { const w = focusedW(); w?.active && loadIn(w.active, resolveInput(text)) },
    // the home page's search box uses the same suggestions as the address bar
    'defaultBrowser.status': () => defaultBrowser.status(),
    'defaultBrowser.make': () => defaultBrowser.makeDefault(settings),
    'onboarding.done': () => { settings.data.onboarded = true; settings.save(); return true },
    'suggest.local': (text) => suggest(String(text || '')),
    'weather.get': (place, units) => weatherFor(place, units),
    'news.get': (feed, custom) => newsFor(String(feed || ''), custom),
    'news.feeds': () => Object.entries(FEEDS).map(([id, [name]]) => ({ id, name })),
    'suggest.remote': function (text) { return remoteSuggest(String(text || ''), tabs.get(this.sender.id)?.w) },
  }

  if (personal) { Object.assign(handlers, personal.handlers({ wfetch, cached })); for (const t of personal.widgets || []) WIDGET_TYPES.add(t) }

  ipcMain.handle('page', async (e, cmd, ...args) => {
    const f = e.senderFrame
    if (!f || f.parent || !f.url.startsWith(`${S}://`)) throw new Error('denied')
    const h = handlers[cmd]
    if (!h) throw new Error('unknown command ' + cmd)
    return h.apply(e, args)
  })
}

// ─────────────────────────────────────────────────────────────
//  boot
// ─────────────────────────────────────────────────────────────
if (!app.requestSingleInstanceLock()) app.quit()

// A bug must never freeze the browser behind Electron's default error alert.
process.on('uncaughtException', (err) => console.error('[argon] uncaught:', err))
process.on('unhandledRejection', (err) => console.error('[argon] unhandled rejection:', err))

const pendingUrls = []
// Windows starts Argon with the link as an argument when it's the default browser (macOS uses 'open-url')
if (!isMac) pendingUrls.push(...process.argv.slice(1).filter((a) => /^https?:\/\//i.test(a)))
app.on('open-url', (e, url) => { e.preventDefault(); app.isReady() && browserSession ? openUrl(null, url) : pendingUrls.push(url) })
app.on('second-instance', (e, argv) => {
  const url = argv.find((a) => /^https?:\/\//.test(a))
  if (url) openUrl(null, url)
  else focusedW()?.win.focus() || createWindow()
})

app.whenReady().then(async () => {
  browserSession = session.fromPartition(`persist:${S}`)
  shield = new Shield(settings)
  shield.guard = guard
  // lists are only downloaded while their protection is switched on
  const guardReady = settings.data.safeBrowsing ? guard.load().catch((e) => console.error('guard lists:', e.message)) : Promise.resolve()
  updater.on('change', () => pushAll())
  if (!process.env.ARGON_TEST) updater.auto()
  shield.on('blocked', (wcId) => { const t = tabs.get(wcId); if (t && t.w.active === t) pushState(t.w, 250) })
  favicons.on('updated', () => pushAll())
  setupSession(browserSession, { isPrivate: false })
  privacy.hardenSession(session.defaultSession, settings)
  setupUiIpc()
  setupPageIpc()
  setupTranslateIpc()
  appMenu()
  nativeTheme.themeSource = settings.data.colorScheme || 'system'
  if (!process.env.ARGON_TEST) applyAppIcon({ startup: true })
  if (!process.env.ARGON_TEST) defaultBrowser.refresh(settings)
  nativeTheme.on('updated', () => { broadcastTheme(); reapplyAllPages() })

  const engineReady = settings.data.adblock ? shield.loadEngine().catch((e) => console.error('adblock lists:', e.message)) : Promise.resolve()
  await setupExtensions()
  // don't open pages before the blocker is armed (max 4s on the very first run)
  await Promise.race([Promise.all([engineReady, guardReady]), new Promise((r) => setTimeout(r, 4000))])

  // the very first start opens the welcome tour (unless Argon was opened to show a link)
  const firstRun = !settings.data.onboarded && !pendingUrls.length && !process.env.ARGON_TEST
  if (firstRun || !restoreSession([...pendingUrls])) {
    createWindow({ url: firstRun ? `${S}://welcome/` : pendingUrls.shift() })
    pendingUrls.forEach((u) => openUrl(null, u))
  }
  setTimeout(ensureBookmarkIcons, 3000)
  pendingUrls.length = 0

  if (process.env.ARGON_SELFTEST && process.env.ARGON_TEST) selfTest()
  if (process.env.ARGON_TEST) {
    app.dock?.hide()
    require('./devtest')({
      windows, tabs, settings, bookmarks, history, shield, store, importer, downloads,
      setCursor: (p) => { testCursor = p }, tabDrag: () => tabDrag, moveTab, writeSession, tabSession, windowPlace, placeOf, defaultBrowser, extensions,
      createWindow, createTab, selectTab, closeTab, openUrl, loadIn, snapshot, suggest, runImport, listExtensions,
      session: () => browserSession, scan: () => (lastScan = importer.scan()), favicons, pushAll, ensureBookmarkIcons, extIcon,
      trOf, translatePage, showOriginal, targetLang, translatePanelData, popoverCommand, getTranslator, setTranslator: (x) => { translator = x },
    })
  }
})

// Run by scripts/update.sh on a freshly built Argon (throwaway profile): checks that
// windows, tabs, the page bridge, fingerprint protection and the blockers all work.
async function selfTest() {
  const out = path.join(process.env.ARGON_TEST, 'selftest.json')
  const checks = {}
  let error = ''
  try {
    const http = require('http')
    const srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<!doctype html><title>argon-selftest</title><canvas id=c width=40 height=40></canvas>') })
    await new Promise((r) => srv.listen(0, '127.0.0.1', r))
    let w = null
    for (let i = 0; i < 100 && !(w && w.ready && w.active); i++) { w = [...windows.values()][0]; await new Promise((r) => setTimeout(r, 100)) }
    const t = w.active
    const loaded = new Promise((r) => t.wc.once('did-finish-load', r))
    loadIn(t, `http://127.0.0.1:${srv.address().port}/`)
    await Promise.race([loaded, new Promise((r) => setTimeout(r, 20000))])
    const r = await t.wc.executeJavaScript(`({
      title: document.title, chrome: typeof (window.chrome && window.chrome.csi),
      cores: navigator.hardwareConcurrency,
      canvas: (() => { const c = document.getElementById('c'); const x = c.getContext('2d'); x.fillStyle = '#c00'; x.fillRect(0, 0, 40, 40); return c.toDataURL().startsWith('data:image/png') })(),
    })`)
    srv.close()
    checks.page = r.title === 'argon-selftest'
    checks.chromeCompat = r.chrome === 'function'
    checks.fingerprint = r.cores <= 8
    checks.canvas = r.canvas
    checks.toolbar = await w.win.webContents.executeJavaScript('!!document.getElementById("toolbar")')
    checks.extensions = !!browserSession.extensions
    for (let i = 0; i < 120 && (shield.ruleCount() < 1000 || guard.count() < 1000); i++) await new Promise((r) => setTimeout(r, 500))
    // the translation engine starts (no language files needed for this)
    checks.translationEngine = await Promise.race([getTranslator().engine.start().then(() => true, (e) => { error = 'translation: ' + e.message; return false }), new Promise((r) => setTimeout(() => r(false), 20000))])
    getTranslator().stop()
    checks.adblock = shield.ruleCount() > 1000
    checks.phishingLists = guard.count() > 1000
  } catch (e) { error = String(e.stack || e) }
  const ok = !error && Object.values(checks).length > 0 && Object.values(checks).every(Boolean)
  fs.writeFileSync(out, JSON.stringify({ ok, checks, error, electron: process.versions.electron }))
  app.exit(ok ? 0 : 1)
}

app.on('activate', () => { if (!windows.size && browserSession) createWindow() })
app.on('window-all-closed', () => { if (!isMac) app.quit() })

let cleared = false
app.on('before-quit', async (e) => {
  if (!sessionHeld()) { writePlace(); writeSession(); quitAt = Date.now() }
  translator?.stop()
  for (const s of [settings, bookmarks, history]) try { s.flush() } catch {}
  if (settings.data.clearOnExit && !cleared) {
    e.preventDefault()
    cleared = true
    history.reset()
    await browserSession.clearStorageData().catch(() => {})
    await browserSession.clearCache().catch(() => {})
    app.quit()
  }
})
