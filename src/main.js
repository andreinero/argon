// ─────────────────────────────────────────────────────────────
//  Argon – main process
// ─────────────────────────────────────────────────────────────
const {
  app, BrowserWindow, WebContentsView, session, ipcMain, Menu, dialog, shell,
  protocol, clipboard, nativeTheme, net, nativeImage,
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
const { settings, bookmarks, history } = store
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
const isMac = process.platform === 'darwin'

const SEARCH = {
  google: { name: 'Google', url: 'https://www.google.com/search?q=%s' },
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s' },
  brave: { name: 'Brave Search', url: 'https://search.brave.com/search?q=%s' },
  startpage: { name: 'Startpage', url: 'https://www.startpage.com/sp/search?query=%s' },
  mojeek: { name: 'Mojeek', url: 'https://www.mojeek.com/search?q=%s' },
  ecosia: { name: 'Ecosia', url: 'https://www.ecosia.org/search?q=%s' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search?q=%s' },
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
  for (const w of windows.values()) if (w.win.webContents === wc || w.overlay?.webContents === wc || w.popover?.webContents === wc) return w
  return null
}
const focusedW = () => {
  const bw = BrowserWindow.getFocusedWindow()
  return (bw && windows.get(bw.id)) || [...windows.values()].pop()
}

// ─────────────────────────────────────────────────────────────
//  sessions
// ─────────────────────────────────────────────────────────────
// ── home page customisation ────────────────────────────────
const HOME_BG = () => path.join(app.getPath('userData'), 'home-background')
function homeBgFile() {
  const f = HOME_BG()
  if (!fs.existsSync(f)) return null
  const head = fs.readFileSync(f).subarray(0, 16)
  const mime = head[0] === 0x89 ? 'image/png' : head[0] === 0xff ? 'image/jpeg'
    : head.toString('latin1', 0, 4) === 'RIFF' ? 'image/webp' : head.toString('latin1', 0, 3) === 'GIF' ? 'image/gif'
    : head.toString('latin1', 4, 12).includes('ftyp') ? 'image/avif' : 'image/png'
  return { path: f, mime }
}
const WIDGET_TYPES = new Set(['element', 'search', 'clock', 'greeting', 'stats', 'topsites', 'bookmarks', 'links', 'note', 'divider'])
function sanitizeHome(cfg) {
  if (!cfg || typeof cfg !== 'object') throw new Error('bad config')
  const json = JSON.stringify(cfg)
  if (json.length > 200_000) throw new Error('config too large')
  const color = (c) => (typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c) ? c : '')
  const st = cfg.style || {}
  const num = (v, lo, hi, d) => (typeof v === 'number' && v >= lo && v <= hi ? v : d)
  const pick = (v, opts, d) => (opts.includes(v) ? v : d)
  const style = {
    bg: color(st.bg), fg: color(st.fg), accent: color(st.accent), card: color(st.card),
    image: !!st.image && !!homeBgFile(), imageDim: num(st.imageDim, 0, 90, 25), imageBlur: num(st.imageBlur, 0, 40, 0),
    font: pick(st.font, ['theme', 'sans', 'helvetica', 'mono', 'rounded', 'serif', 'condensed', 'futura', 'avenir', 'gill', 'optima',
      'didot', 'baskerville', 'georgia', 'typewriter', 'courier', 'copperplate', 'chalkboard', 'marker', 'impact', 'custom'], 'theme'),
    customFont: typeof st.customFont === 'string' ? st.customFont.replace(/[^\w \-.]/g, '').slice(0, 60) : '',
    align: pick(st.align, ['center', 'top'], 'center'),
    width: pick(st.width, ['narrow', 'normal', 'wide', 'full'], 'normal'),
    radius: num(st.radius, -1, 40, -1), border: num(st.border, -1, 8, -1),
    shadow: st.shadow !== false, scale: num(st.scale, 70, 150, 100), gap: num(st.gap, 0, 120, 36),
    motion: st.motion !== false,
    layout: pick(st.layout, ['stack', 'free'], 'stack'),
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
  return { widgets, style }
}

function serveInternal(ses) {
  ses.protocol.handle(S, async (req) => {
    const u = new URL(req.url)
    let file
    if (u.pathname === '/user-bg') {
      const bg = homeBgFile()
      if (!bg) return new Response('', { status: 404 })
      return new Response(fs.readFileSync(bg.path), { headers: { 'Content-Type': bg.mime, 'Cache-Control': 'no-store' } })
    }
    if (u.hostname === 'themes' || u.pathname.startsWith('/themes/')) file = path.join(THEMES, path.basename(u.pathname))
    else if (u.hostname === 'assets' || u.pathname.startsWith('/assets/')) file = path.join(ROOT, 'assets', path.basename(u.pathname))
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
function createWindow({ isPrivate = false, url, bounds } = {}) {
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
  })
  let ses = browserSession
  if (isPrivate) {
    ses = session.fromPartition(`${S}-private-${++privateCount}`) // in-memory only
    setupSession(ses, { isPrivate: true })
  }
  const w = { win, ses, isPrivate, tabs: [], active: null, chromeH: 84, chromeL: 0, overlay: null, overlayRect: null, fullscreenTab: null, ready: false }
  windows.set(win.id, w)

  win.loadFile(UI_HTML, { query: { private: isPrivate ? '1' : '0', theme: settings.data.theme } })
  win.webContents.once('did-finish-load', () => {
    w.ready = true
    createTab(w, url || homeUrl())
    if (process.env.ARGON_TEST) win.showInactive() // tests never steal focus
    else win.show()
  })
  win.on('resize', () => { layout(w); hidePopover(w) })
  // three-finger swipe (when macOS is set to "swipe with three fingers")
  win.on('swipe', (e, dir) => {
    const nh = w.active?.wc.navigationHistory
    if (dir === 'right' && nh?.canGoBack()) nh.goBack()
    if (dir === 'left' && nh?.canGoForward()) nh.goForward()
  })
  // re-fit the page once the fullscreen animation has finished
  win.on('enter-full-screen', () => { layout(w); pushState(w); setTimeout(() => layout(w), 300) })
  win.on('leave-full-screen', () => { layout(w); pushState(w); setTimeout(() => layout(w), 300) })
  win.on('focus', () => { if (w.active) w.active.wc.focus?.() })
  win.on('closed', () => {
    for (const t of [...w.tabs]) destroyTab(t, { remember: false })
    windows.delete(win.id)
    if (isPrivate) { ses.clearStorageData().catch(() => {}); ses.clearCache().catch(() => {}) }
  })
  return w
}

const homeUrl = () => settings.data.homeUrl || NEWTAB

function layout(w) {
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
function showViews(w) {
  if (w.win.isDestroyed()) return
  const want = new Set(visibleTabs(w))
  for (const x of w.attached || []) {
    if (!want.has(x) && !x.wc.isDestroyed()) { try { w.win.contentView.removeChildView(x.view) } catch {} }
  }
  for (const x of want) w.win.contentView.addChildView(x.view)
  w.attached = want
  if (w.overlay) w.win.contentView.addChildView(w.overlay) // keep floating panels on top
  if (w.popover && w.popoverOpen) w.win.contentView.addChildView(w.popover)
  layout(w)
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
function createTab(w, url, { active = true, index, webContents, webPreferences, opener } = {}) {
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
  if (!w.isPrivate) extensions.addTab(wc, w.win)
  if (url) loadIn(t, url)
  if (active || !w.active) selectTab(t)
  else pushState(w)
  return t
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
    if (hostOf(url) !== hostOf(t.url)) t.favicon = null // keep icon on reloads
    t.url = url
    if (!t.w.isPrivate) store.addHistory(url, t.title)
    push()
  })
  wc.on('did-navigate-in-page', (e, url, isMain) => {
    if (!isMain) return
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
  wc.on('audio-state-changed', (e) => { t.audible = e.audible; push() })
  // picture-in-picture button appears once a video plays
  wc.on('media-started-playing', () => {
    if (t.hasVideo) return
    detectVideo(t).then((v) => { if (v) { t.hasVideo = true; push() } })
  })
  // Boosts: re-apply this site's restyle on every page load
  wc.on('did-navigate', () => { t.boostKey = null; applyBoost(t) })
  wc.on('did-navigate', () => { t.forcedDark = false })
  wc.on('dom-ready', () => { applyBoost(t, { checkDark: true }); if (t.w.tokens) wc.send('argon-gesture-style', t.w.tokens) })
  wc.on('enter-html-full-screen', () => {
    t.w.fullscreenTab = t
    if (!t.w.win.isFullScreen()) { t.w.htmlFs = true; t.w.win.setFullScreen(true) }
    layout(t.w); push()
  })
  wc.on('leave-html-full-screen', () => {
    t.w.fullscreenTab = null
    if (t.w.htmlFs) { t.w.htmlFs = false; t.w.win.setFullScreen(false) }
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

function selectTab(t) {
  const w = t.w
  if (w.active && w.active !== t && !w.active.wc.isDestroyed() && w.findOpen) w.active.wc.stopFindInPage('clearSelection')
  w.active = t
  showViews(w)
  w.win.setTitle(t.title || brand.name)
  if (!w.isPrivate) extensions.selectTab(t.wc)
  if (!t.url || t.url.startsWith(NEWTAB)) w.win.webContents.send('focus-omnibox')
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
    tabLayout: settings.data.tabLayout,
    vtabWidth: settings.data.vtabWidth,
    vtabCollapsed: settings.data.vtabCollapsed,
    boost: { available: /^https?:/.test(aUrl), on: !!settings.data.boosts[host]?.on },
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
    { label: 'Reload', click: () => t.wc.reload() },
    { label: 'Duplicate', click: () => createTab(w, realUrl(t), { index: i + 1 }) },
    { label: t.wc.isAudioMuted() ? 'Unmute site' : 'Mute site', click: () => { t.wc.setAudioMuted(!t.wc.isAudioMuted()); pushState(w) } },
    ...(splitOf(t) ? [{ label: 'Exit split view', click: () => unsplit(t) }]
      : t !== w.active && !splitOf(w.active) ? [{ label: 'Split with current tab', click: () => splitWith(w, w.active, t) }]
      : [{ label: 'Open new tab in split view', click: () => { selectTab(t); splitNew(w) } }]),
    { label: settings.data.tabLayout === 'side' ? 'Show tabs on top' : 'Show tabs on the side', click: () => setTabLayout(settings.data.tabLayout === 'side' ? 'top' : 'side') },
    { label: 'Move to new window', enabled: w.tabs.length > 1 && !w.isPrivate, click: () => { const url = realUrl(t); closeTab(t); createWindow({ url }) } },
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
  const n = shield.blockedFor(w.active.id)
  Menu.buildFromTemplate([
    { label: settings.data.adblock ? `${n} ad${n === 1 ? '' : 's'} & trackers blocked on this page` : 'Ad blocking is off', enabled: false },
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
    selectTab: (wc) => { const t = tabs.get(wc.id); if (t) selectTab(t) },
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
  return { kind: 'extensions', fresh, items: extItems(), focusId: w.popoverFocus }
}
function showPopover(w, kind, anchor, focusId) {
  if (!anchor) return
  ensurePopover(w)
  const width = kind === 'boost' ? 360 : 340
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
  }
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
  if (b.dark) f.push('invert(0.9) hue-rotate(180deg)')
  if (b.hue) f.push(`hue-rotate(${b.hue}deg)`)
  if (b.sat != null && b.sat !== 100) f.push(`saturate(${b.sat}%)`)
  if (b.bright != null && b.bright !== 100) f.push(`brightness(${b.bright}%)`)
  if (f.length) css += `html { filter: ${f.join(' ')} !important; ${b.dark ? 'background-color: #fff !important;' : ''} }\n`
  // keep photos and videos natural in dark mode
  if (b.dark) css += `img, video, picture, canvas, iframe, svg image, [style*="background-image"] { filter: invert(1) hue-rotate(180deg) !important; }\n`
  const fam = b.font === 'custom' ? (b.customFont ? `"${cssSafe(b.customFont)}", sans-serif` : '') : BOOST_FONTS[b.font]
  if (fam) {
    css += `body, body *:not(code):not(pre):not(pre *):not(code *):not(kbd):not(samp):not(i):not(.fa):not([class*="icon" i]):not([class*="material" i]):not([class*="symbol" i]):not([class^="fa-"]):not([class*=" fa-"]) { font-family: ${fam} !important; }\n`
  }
  for (const z of b.zaps || []) css += `${z} { display: none !important; }\n`
  if (b.css) css += b.css + '\n'
  return css
}
// "Force dark": same filter trick as Boost → Dark mode, applied to light pages only
const FORCE_DARK_CSS = `html { filter: invert(0.9) hue-rotate(180deg) !important; background-color: #fff !important; }
img, video, picture, canvas, iframe, svg image, [style*="background-image"] { filter: invert(1) hue-rotate(180deg) !important; }
`
const PAGE_IS_LIGHT = `(() => {
  const lum = (c) => { const m = (c || '').match(/[\\d.]+/g); if (!m) return null; const [r, g, b, a = 1] = m.map(Number); if (a === 0) return null; return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 }
  const b = document.body ? lum(getComputedStyle(document.body).backgroundColor) : null
  const h = lum(getComputedStyle(document.documentElement).backgroundColor)
  return (b ?? h ?? 1) > 0.5
})()`
async function applyBoost(t, { checkDark = false } = {}) {
  if (!t || t.wc.isDestroyed()) return
  const url = t.wc.getURL()
  const host = hostOf(url)
  let css = t.w.isPrivate ? '' : boostCss(settings.data.boosts[host])
  if (!css && checkDark && settings.data.forceDark && nativeTheme.shouldUseDarkColors && /^https?:/.test(url)) {
    if (t.forcedDark) css = FORCE_DARK_CSS // keep it while re-applying (the filter doesn't change computed colours)
    else if (await t.wc.executeJavaScript(PAGE_IS_LIGHT).catch(() => false)) css = FORCE_DARK_CSS
  }
  t.forcedDark = css === FORCE_DARK_CSS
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

function mergeBookmarks(label, { bar, other }) {
  const bm = bookmarks.data
  const conv = (arr) => arr.filter(Boolean).map(store.reId)
  const n = importer.count(bar) + importer.count(other)
  if (!n) return 0
  if (!bm.bar.children.length && !bm.other.children.length) {
    bm.bar.children.push(...conv(bar))
    bm.other.children.push(...conv(other))
  } else {
    const kids = conv(bar)
    if (other.length) kids.push(store.reId({ type: 'folder', title: 'Other bookmarks', children: other }))
    bm.bar.children.push({ id: store.newId(), type: 'folder', title: `Imported from ${label}`, children: kids })
  }
  bookmarks.save()
  pushAll()
  ensureBookmarkIcons()
  return n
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
  if (opts.bookmarks) report.bookmarks = mergeBookmarks(label, importer.loadBookmarks(src._src))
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
      case 'chrome-height': w.chromeH = Math.round(a); w.chromeL = Math.round(b || 0); layout(w); break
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
  const SETTABLE = new Set(Object.keys(settings.defaults).filter((k) => !['allowlist', 'migrations', 'boosts', 'hiddenExtensions', 'fpExceptions', 'updateCheckedAt'].includes(k)))
  const handlers = {
    info: () => ({
      brand, version: app.getVersion(), chrome: process.versions.chrome, electron: process.versions.electron,
      dataDir: app.getPath('userData'), search: Object.entries(SEARCH).map(([id, s]) => ({ id, name: s.name })),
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
    'home.get': () => settings.data.home || null,
    'home.save': (cfg) => { settings.data.home = sanitizeHome(cfg); settings.save(); return settings.data.home },
    'home.reset': () => { delete settings.data.home; settings.save(); return null },
    'home.pickBackground': async () => {
      const { filePaths } = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'heic'] }] })
      if (!filePaths?.[0]) return false
      let buf = fs.readFileSync(filePaths[0])
      if (/\.heic$/i.test(filePaths[0])) buf = nativeImage.createFromBuffer(buf).toJPEG(90)
      if (buf.length > 25 * 1024 * 1024) throw new Error('Image is larger than 25 MB.')
      fs.writeFileSync(HOME_BG(), buf)
      return true
    },
    'home.clearBackground': () => { try { fs.unlinkSync(HOME_BG()) } catch {} return true },
    'settings.set': async (key, value) => {
      if (!SETTABLE.has(key)) throw new Error('unknown setting')
      if (typeof value !== typeof settings.defaults[key]) throw new Error('bad value')
      settings.data[key] = value
      settings.flush()
      if (key === 'theme') broadcastTheme()
      if (key === 'adblockLevel') await shield.loadEngine()
      if (key === 'showBookmarksBar' || key === 'tabLayout') appMenu()
      if (key === 'colorScheme') setColorScheme(value)
      if (key === 'forceDark') setForceDark(value)
      if (key === 'bookmarkIcons' && value) ensureBookmarkIcons()
      pushAll()
      return settings.data
    },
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
      return mergeBookmarks(path.basename(filePaths[0]), parsed)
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
  }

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
  const guardReady = guard.load().catch((e) => console.error('guard lists:', e.message))
  updater.on('change', () => pushAll())
  if (!process.env.ARGON_TEST) updater.auto()
  shield.on('blocked', (wcId) => { const t = tabs.get(wcId); if (t && t.w.active === t) pushState(t.w, 250) })
  favicons.on('updated', () => pushAll())
  setupSession(browserSession, { isPrivate: false })
  privacy.hardenSession(session.defaultSession, settings)
  setupUiIpc()
  setupPageIpc()
  appMenu()
  nativeTheme.themeSource = settings.data.colorScheme || 'system'
  nativeTheme.on('updated', () => { broadcastTheme(); reapplyAllPages() })

  const engineReady = shield.loadEngine().catch((e) => console.error('adblock lists:', e.message))
  await setupExtensions()
  // don't open pages before the blocker is armed (max 4s on the very first run)
  await Promise.race([Promise.all([engineReady, guardReady]), new Promise((r) => setTimeout(r, 4000))])

  createWindow({ url: pendingUrls.shift() })
  setTimeout(ensureBookmarkIcons, 3000)
  pendingUrls.forEach((u) => openUrl(null, u))
  pendingUrls.length = 0

  if (process.env.ARGON_SELFTEST && process.env.ARGON_TEST) selfTest()
  if (process.env.ARGON_TEST) {
    app.dock?.hide()
    require('./devtest')({
      windows, tabs, settings, bookmarks, history, shield, store, importer, downloads,
      createWindow, createTab, selectTab, closeTab, openUrl, loadIn, snapshot, suggest, runImport, listExtensions,
      session: () => browserSession, scan: () => (lastScan = importer.scan()), favicons, pushAll, ensureBookmarkIcons, extIcon,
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
