// Tiny JSON-file store. Everything stays on this machine, in the app's
// userData folder. Nothing is ever synced or uploaded.
const fs = require('fs')
const path = require('path')
const { app } = require('electron')

class JsonStore {
  constructor(name, defaults) {
    this.file = path.join(app.getPath('userData'), name + '.json')
    this.defaults = defaults
    this.data = structuredClone(defaults)
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      this.data = Array.isArray(defaults) ? raw : { ...this.data, ...raw }
    } catch {}
    this._timer = null
  }
  save() {
    this.version = (this.version || 0) + 1
    clearTimeout(this._timer)
    this._timer = setTimeout(() => this.flush(), 300)
  }
  flush() {
    clearTimeout(this._timer)
    const tmp = this.file + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(this.data))
    fs.renameSync(tmp, this.file)
  }
  reset() {
    this.data = structuredClone(this.defaults)
    this.flush()
  }
}

let uid = Date.now()
const newId = () => (uid++).toString(36)

// ── settings ────────────────────────────────────────────────
const settings = new JsonStore('settings', {
  theme: 'brutal',
  searchEngine: 'google',
  searchSuggestions: true, // ask the search engine for suggestions while typing (no cookies, never in private windows)
  adblock: true,
  adblockLevel: 'standard', // 'standard' | 'strict' (strict = + cookie banners & annoyances)
  allowlist: [], // hostnames where blocking is paused
  blockThirdPartyCookies: true,
  httpsUpgrade: true,
  sendGPC: true,
  rememberHistory: true,
  clearOnExit: false,
  showBookmarksBar: true,
  hiddenExtensions: [], // extension ids not shown in the toolbar
  tabLayout: 'top', // 'top' | 'side' (vertical tabs)
  vtabWidth: 240,
  vtabCollapsed: false,
  boosts: {}, // hostname → { on, dark, hue, sat, bright, font, customFont, zaps: [], css }
  colorScheme: 'system', // 'system' | 'light' | 'dark' – browser UI + websites' prefers-color-scheme
  forceDark: false, // darken light websites that have no dark mode of their own
  googleSigninFix: true, // Google sign-in compatibility (Google blocks Electron-based browsers)
  googleSigninMethod: 'chrome', // 'chrome' = act like real Chrome (window.chrome), 'electron' = honest Electron UA on Google's sign-in
  bookmarkIcons: true,
  onboarded: false, // the welcome tour has been shown
  miniPlayer: true, // pop up a small player when music plays in another tab
  miniAuto: true, // false = only open it with the ♪ toolbar button
  miniPos: { fx: 0, fy: 1 }, // mini player spot within the page (0..1 each way), default bottom-left
  miniCollapsed: false,
  appIcon: 'classic', // app icon in the Dock & Finder: classic | plain | midnight | paper | signal | mono | ocean | neon | custom
  extensionAutoUpdate: false,
  fingerprintShield: true, // vary canvas/WebGL/audio readings per site, round hardware details
  fpExceptions: [], // sites where fingerprint protection is turned off
  safeBrowsing: true, // block known phishing & malware sites (lists checked on this computer)
  updateCheck: true, // look for a newer Chromium engine once a week (asks npm which version is newest)
  updateCheckedAt: 0,
  homeUrl: '',
  startup: 'restore', // when Argon starts: 'restore' = last time's windows and tabs | 'home' = home page
  translateTo: '', // language pages are translated into ('' = the system's own language)
  translateOffer: true, // show the translate button on pages in a language you don't read
  translateAlways: [], // languages translated as soon as a page opens
  translateNever: [], // languages never offered
  translateNeverSites: [], // sites never offered
  migrations: [],
})
// one-time: switch the old DuckDuckGo default to Google (user's choice)
if (!settings.data.migrations.includes('google-default')) {
  if (settings.data.searchEngine === 'duckduckgo') settings.data.searchEngine = 'google'
  settings.data.migrations.push('google-default')
  settings.save()
}

// ── bookmarks (tree) ────────────────────────────────────────
const bookmarks = new JsonStore('bookmarks', {
  bar: { id: 'bar', type: 'folder', title: 'Bookmarks bar', children: [] },
  other: { id: 'other', type: 'folder', title: 'Other bookmarks', children: [] },
})

function walk(node, fn, parent = null) {
  if (fn(node, parent) === false) return false
  for (const c of node.children || []) if (walk(c, fn, node) === false) return false
}
function findBookmark(pred) {
  let hit = null
  for (const root of [bookmarks.data.bar, bookmarks.data.other]) {
    walk(root, (n, p) => {
      if (pred(n)) { hit = { node: n, parent: p }; return false }
    })
    if (hit) break
  }
  return hit
}
function isBookmarked(url) {
  return !!findBookmark((n) => n.type === 'url' && n.url === url)
}
function addBookmark(title, url, parentId = 'bar') {
  const parent = findBookmark((n) => n.id === parentId)?.node || bookmarks.data.bar
  const node = { id: newId(), type: 'url', title: title || url, url }
  parent.children.push(node)
  bookmarks.save()
  return node
}
function removeBookmark(id) {
  const hit = findBookmark((n) => n.id === id)
  if (!hit || !hit.parent) return
  hit.parent.children = hit.parent.children.filter((c) => c.id !== id)
  bookmarks.save()
}
function removeBookmarkByUrl(url) {
  let hit
  while ((hit = findBookmark((n) => n.type === 'url' && n.url === url))) removeBookmark(hit.node.id)
}
function updateBookmark(id, patch) {
  const hit = findBookmark((n) => n.id === id)
  if (!hit) return
  if (typeof patch.title === 'string') hit.node.title = patch.title
  if (typeof patch.url === 'string' && hit.node.type === 'url') hit.node.url = patch.url
  bookmarks.save()
}
function addFolder(title, parentId = 'bar') {
  const parent = findBookmark((n) => n.id === parentId)?.node || bookmarks.data.bar
  const node = { id: newId(), type: 'folder', title, children: [] }
  parent.children.push(node)
  bookmarks.save()
  return node
}
// give fresh ids to an imported tree
function reId(node) {
  const out = { id: newId(), type: node.type, title: node.title || '' }
  if (node.type === 'url') out.url = node.url
  else out.children = (node.children || []).map(reId)
  return out
}
function countUrls(node) {
  if (node.type === 'url') return 1
  return (node.children || []).reduce((a, c) => a + countUrls(c), 0)
}

// ── history (local only, optional) ──────────────────────────
const history = new JsonStore('history', [])
function addHistory(url, title) {
  if (!settings.data.rememberHistory) return
  if (!/^https?:/.test(url)) return
  const list = history.data
  const i = list.findIndex((h) => h.url === url)
  if (i >= 0) {
    const h = list.splice(i, 1)[0]
    h.visits++
    h.t = Date.now()
    if (title) h.title = title
    list.unshift(h)
  } else list.unshift({ url, title: title || url, t: Date.now(), visits: 1 })
  if (list.length > 5000) list.length = 5000
  history.save()
}
function updateHistoryTitle(url, title) {
  const h = history.data.find((x) => x.url === url)
  if (h && title) { h.title = title; history.save() }
}

// ── open windows and tabs, for the next start (see tabsession.js) ──
const tabSession = new JsonStore('session', { windows: [] })
const windowPlace = new JsonStore('window', {}) // where the last used window was, see placeOf in main.js
const homeStore = new JsonStore('home', { active: 'main', list: [] }) // home page profiles, see homepages.js

module.exports = {
  tabSession, windowPlace, homeStore,
  JsonStore, settings, bookmarks, history,
  isBookmarked, addBookmark, removeBookmark, removeBookmarkByUrl, updateBookmark, addFolder,
  findBookmark, reId, countUrls, newId,
  addHistory, updateHistoryTitle,
}
