// ─────────────────────────────────────────────────────────────
//  Shield = ad/tracker blocker + network privacy rules.
//
//  Electron allows only ONE listener per webRequest event per session, so
//  this module owns the whole pipeline and calls the Ghostery engine
//  (open source, MPL-2.0) from inside it.
// ─────────────────────────────────────────────────────────────
const fs = require('fs')
const path = require('path')
const { app, ipcMain } = require('electron')
const { EventEmitter } = require('events')
const { ElectronBlocker } = require('@ghostery/adblocker-electron')

// Filter lists straight from their maintainers (freshest YouTube fixes).
const UBO = 'https://ublockorigin.github.io/uAssets/filters/'
const STANDARD_LISTS = [
  ...['filters', 'filters-2020', 'filters-2021', 'filters-2022', 'filters-2023', 'filters-2024', 'filters-2025', 'filters-2026',
    'badware', 'privacy', 'quick-fixes', 'unbreak', 'resource-abuse'].map((f) => `${UBO}${f}.txt`),
  'https://easylist.to/easylist/easylist.txt',
  'https://easylist.to/easylist/easyprivacy.txt',
  'https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=1&mimetype=plaintext',
]
const STRICT_LISTS = [
  ...STANDARD_LISTS,
  `${UBO}annoyances-cookies.txt`,
  `${UBO}annoyances-others.txt`,
  'https://secure.fanboy.co.nz/fanboy-cookiemonster.txt',
]
const PRELOAD_PATH = require.resolve('@ghostery/adblocker-electron-preload')
const SCRIPTLET_PRELOAD = path.join(__dirname, 'preload-scriptlets.js')
// Google refuses sign-in from Electron-based browsers. On its sign-in pages only,
// Argon introduces itself as Firefox (which Google accepts). Can be switched off.
const GOOGLE_SIGNIN = /^(accounts\.google\.com|accounts\.youtube\.com)$/i
const FIREFOX_UA = process.platform === 'darwin'
  ? 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:159.0) Gecko/20100101 Firefox/159.0'
  : process.platform === 'win32'
    ? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:159.0) Gecko/20100101 Firefox/159.0'
    : 'Mozilla/5.0 (X11; Linux x86_64; rv:159.0) Gecko/20100101 Firefox/159.0'
const { parse: parseDomain } = require('tldts-experimental')
const fingerprint = require('./fingerprint')

const WEEK = 7 * 24 * 3600 * 1000
const LOCAL_HOST = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[^.]+|.*\.(local|lan|home|internal|test))$/i

// pages send a last round of reports while the next page is already opening; those are
// blocked as well, but they don't belong in the new page's count
function fromPreviousPage(details) {
  try {
    const page = details.frame?.top?.url
    return !!page && !!details.webContents && hostOf(page) !== hostOf(details.webContents.getURL())
  } catch { return false } // the frame is already gone
}
const hostOf = (url) => { try { return new URL(url).hostname } catch { return '' } }

class Shield extends EventEmitter {
  constructor(settings) {
    super()
    this.settings = settings
    this.engine = null
    this.blockedByTab = new Map() // webContentsId → { hosts: Set, attempts }
    this.httpOnlyHosts = new Set() // hosts where the https upgrade failed
    this.upgraded = new Map() // webContentsId → host we upgraded
    this.sessions = new Set()
    this._ipcReady = false
    this.guard = null // phishing & malware lists (guard.js), set by main
  }

  get s() { return this.settings.data }

  /** Fingerprint protection for a page whose top-level address is topUrl (null = off there). */
  fingerprintFor(ses, topUrl) {
    if (!this.s.fingerprintShield) return null
    const host = hostOf(topUrl)
    if (!host || !/^https?:/.test(topUrl) || this.isAllowlisted(host) || this.fingerprintPaused(host)) return null
    const site = parseDomain(topUrl).domain || host
    return { src: fingerprint.SOURCE, cfg: { seed: fingerprint.seedFor(ses, site) } }
  }
  fingerprintPaused(host) {
    const h = (host || '').replace(/^www\./, '')
    return (this.s.fpExceptions || []).some((a) => h === a || h.endsWith('.' + a))
  }

  isAllowlisted(host) {
    if (!host) return false
    const h = host.replace(/^www\./, '')
    return this.s.allowlist.some((a) => h === a || h.endsWith('.' + a))
  }

  // ── engine ──────────────────────────────────────────────
  cachePath(level) { return path.join(app.getPath('userData'), `adblock2-${level}.bin`) }

  async loadEngine({ forceRefresh = false } = {}) {
    const level = this.s.adblockLevel === 'strict' ? 'strict' : 'standard'
    const file = this.cachePath(level)
    let engine = null, stale = true
    if (!forceRefresh) {
      try {
        const st = fs.statSync(file)
        engine = ElectronBlocker.deserialize(new Uint8Array(fs.readFileSync(file)))
        stale = Date.now() - st.mtimeMs > WEEK
      } catch {}
    }
    if (engine) this.engine = engine
    if (!engine || stale) {
      // Filter lists are plain text files downloaded from uBlock Origin / EasyList /
      // Peter Lowe's list. No user data is sent — it is a static download.
      const fresh = this._download(level, file)
      if (!engine) this.engine = await fresh
      else fresh.then((e) => { if (e) this.engine = e }).catch(() => {})
    }
    this.emit('engine', { rules: this.ruleCount() })
    return this.engine
  }

  async _download(level, file) {
    const lists = level === 'strict' ? STRICT_LISTS : STANDARD_LISTS
    // a list that fails to download is skipped instead of breaking everything
    const safeFetch = (url, opts) => fetch(url, opts).then((r) => r.ok ? r : new Response('')).catch(() => new Response(''))
    const engine = await ElectronBlocker.fromLists(safeFetch, lists, {
      enableCompression: true,
      loadCosmeticFilters: true,
      loadNetworkFilters: true,
    })
    fs.writeFileSync(file, engine.serialize())
    return engine
  }

  ruleCount() {
    if (!this.engine) return 0
    try { return this.engine.getFilters().networkFilters.length + this.engine.getFilters().cosmeticFilters.length } catch { return 0 }
  }

  // ── stats ───────────────────────────────────────────────
  // The toolbar shows how many different trackers (servers) a page tried to reach. Pages often retry
  // the same one over and over, so counting every attempt would make the number climb forever.
  countBlocked(wcId, url) {
    if (wcId == null) return
    let b = this.blockedByTab.get(wcId)
    if (!b) this.blockedByTab.set(wcId, (b = { hosts: new Set(), attempts: 0 }))
    b.hosts.add(hostOf(url).replace(/^www\./, ''))
    b.attempts++
    this.s.blockedTotal = (this.s.blockedTotal || 0) + 1
    this.settings.save()
    this.emit('blocked', wcId)
  }
  scriptletsFor(topUrl, url) {
    if (!this.engine || !this.s.adblock || this.isAllowlisted(hostOf(topUrl || url))) return []
    try {
      const p = parseDomain(url)
      const { active, scripts } = this.engine.getCosmeticsFilters({
        url, hostname: p.hostname || '', domain: p.domain || '',
        getBaseRules: false, getInjectionRules: true, getExtendedRules: false,
        getRulesFromHostname: true, getRulesFromDOM: false,
      })
      return active === false ? [] : scripts
    } catch { return [] }
  }

  resetTab(wcId) { this.blockedByTab.delete(wcId) }
  /** different trackers blocked on the page in this tab */
  blockedFor(wcId) { return this.blockedByTab.get(wcId)?.hosts.size || 0 }
  /** every blocked request, retries included */
  attemptsFor(wcId) { return this.blockedByTab.get(wcId)?.attempts || 0 }

  // ── attach to a session ─────────────────────────────────
  attach(ses) {
    if (this.sessions.has(ses)) return
    this.sessions.add(ses)

    // Scriptlets at document start (our own preload – see preload-scriptlets.js)
    ses.registerPreloadScript({ type: 'frame', id: 'shield-scriptlets', filePath: SCRIPTLET_PRELOAD })
    // Cosmetic filtering (hides ad containers, cookie banners in strict mode)
    ses.registerPreloadScript({ type: 'frame', id: 'shield-cosmetic', filePath: PRELOAD_PATH })
    if (!this._ipcReady) {
      this._ipcReady = true
      ipcMain.on('argon-scriptlets', (event, url) => {
        const top = event.sender.getURL()
        let fp = null
        try { fp = this.fingerprintFor(event.sender.session, top || url) } catch {}
        event.returnValue = { scripts: this.scriptletsFor(top, url), fp }
      })
      // CSS hiding only – scripts were already injected at document start
      ipcMain.handle('@ghostery/adblocker/inject-cosmetic-filters', (event, url, msg) => {
        if (!this.engine || !this.s.adblock) return
        if (this.isAllowlisted(hostOf(event.sender.getURL()))) return
        const p = parseDomain(url)
        const first = msg === undefined
        const { active, styles } = this.engine.getCosmeticsFilters({
          url, hostname: p.hostname || '', domain: p.domain || '',
          classes: msg?.classes, hrefs: msg?.hrefs, ids: msg?.ids,
          getBaseRules: first, getInjectionRules: false, getExtendedRules: false,
          getRulesFromHostname: first, getRulesFromDOM: !first,
          callerContext: { frameId: event.frameId, processId: event.processId, lifecycle: msg?.lifecycle },
        })
        if (active !== false && styles.length) event.sender.insertCSS(styles, { cssOrigin: 'user' })
      })
      ipcMain.handle('@ghostery/adblocker/is-mutation-observer-enabled', () =>
        this.engine ? this.engine.config.enableMutationObserver : false)
    }

    const filter = { urls: ['<all_urls>'] }

    // 1) requests: https upgrade + block ads/trackers
    ses.webRequest.onBeforeRequest(filter, (details, callback) => {
      const isMain = details.resourceType === 'mainFrame'
      // known phishing / malware address → stop before anything loads
      if ((isMain || details.resourceType === 'subFrame') && this.guard) {
        const kind = this.guard.check(details.url)
        if (kind) {
          if (isMain && details.webContentsId != null) this.guard.pending.set(details.webContentsId, { url: details.url, kind })
          this.countBlocked(details.webContentsId, details.url)
          return callback({ cancel: true })
        }
      }
      if (isMain) {
        if (this.s.httpsUpgrade && details.url.startsWith('http://') && details.method === 'GET') {
          const host = hostOf(details.url)
          if (host && !LOCAL_HOST.test(host) && !this.httpOnlyHosts.has(host)) {
            if (details.webContentsId != null) this.upgraded.set(details.webContentsId, host)
            return callback({ redirectURL: 'https://' + details.url.slice(7) })
          }
        }
        if (details.webContentsId != null) this.resetTab(details.webContentsId)
        return callback({})
      }
      if (!this.engine || !this.s.adblock) return callback({})
      const top = details.webContents ? details.webContents.getURL() : details.referrer
      if (this.isAllowlisted(hostOf(top))) return callback({})
      this.engine.onBeforeRequest(details, (res) => {
        if ((res.cancel || res.redirectURL) && !fromPreviousPage(details)) this.countBlocked(details.webContentsId, details.url)
        callback(res)
      })
    })

    // 2) + 3) Only documents (pages / iframes) go through the header hooks.
    // Every hook costs a round-trip to the main process, so subresources
    // (images, scripts, …) only pay for the blocker check above.
    // Third-party cookies are blocked natively by Chromium (see main.js).
    const docs = { urls: ['<all_urls>'], types: ['mainFrame', 'subFrame'] }
    // pages + background requests (xhr/fetch). Google's sign-in checks both, so its
    // Firefox identity must hold there too. Images/scripts/fonts stay hook-free (fast).
    ses.webRequest.onBeforeSendHeaders({ urls: ['<all_urls>'], types: ['mainFrame', 'subFrame', 'xhr'] }, (details, callback) => {
      const h = details.requestHeaders
      let changed = false
      if (this.s.sendGPC && details.resourceType !== 'xhr') { h['Sec-GPC'] = '1'; changed = true }
      if (this.s.googleSigninFix && this.s.googleSigninMethod === 'electron' && GOOGLE_SIGNIN.test(hostOf(details.url))) {
        h['User-Agent'] = require('./privacy').originalUA() || h['User-Agent']
        changed = true
      }
      callback(changed ? { requestHeaders: h } : {})
    })
    ses.webRequest.onHeadersReceived(docs, (details, callback) => {
      const top = details.webContents ? details.webContents.getURL() : ''
      if (this.engine && this.s.adblock && !this.isAllowlisted(hostOf(top))) {
        this.engine.onHeadersReceived(details, (res) => callback(res || {}))
      } else callback({})
    })
  }

  // called by main when a navigation fails – fall back to http if we upgraded it
  onLoadFailed(wc, url, code) {
    const host = this.upgraded.get(wc.id)
    if (!host || hostOf(url) !== host) return false
    this.upgraded.delete(wc.id)
    // -3 = aborted (user/redirect) – not an https failure
    if (code === -3) return false
    this.httpOnlyHosts.add(host)
    wc.loadURL('http://' + url.replace(/^https:\/\//, ''))
    return true
  }
}

module.exports = { Shield, hostOf, GOOGLE_SIGNIN, FIREFOX_UA }
