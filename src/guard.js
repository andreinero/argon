// ─────────────────────────────────────────────────────────────
//  Phishing & malware protection
//
//  Before a page opens, its address is checked against two community lists of
//  known phishing and malware sites (malware-filter by curbengh, built from
//  PhishTank, OpenPhish, PhishStats and abuse.ch URLhaus). The check happens on
//  this computer – the lists are downloaded as plain files once a day, and the
//  addresses you visit are never sent anywhere (unlike Google Safe Browsing).
// ─────────────────────────────────────────────────────────────
const { app } = require('electron')
const fs = require('fs')
const path = require('path')

const MIRRORS = ['https://malware-filter.gitlab.io/malware-filter/', 'https://malware-filter.pages.dev/']
const LISTS = [
  { kind: 'phishing', file: 'phishing-filter.txt' }, // domains + exact phishing URLs on shared hosts
  { kind: 'malware', file: 'urlhaus-filter-domains-online.txt' }, // domains/IPs currently spreading malware
]
const DAY = 24 * 3600 * 1000
const SEP = /[^\w.%-]/ // what "^" means in filter syntax

class Guard {
  constructor(settings) {
    this.s = settings.data
    this.domains = new Map() // host → kind
    this.urls = new Map() // host → [[pathPrefix, kind]]
    this.bypass = new Set() // hosts you chose to visit anyway (until restart)
    this.pending = new Map() // tab id → { url, kind } blocked just now
    this.updated = 0
  }

  dir() { return path.join(app.getPath('userData'), 'guard') }
  count() { return this.domains.size + [...this.urls.values()].reduce((n, a) => n + a.length, 0) }

  async load({ force = false } = {}) {
    let have = false, oldest = Infinity
    for (const l of LISTS) {
      try {
        const f = path.join(this.dir(), l.file)
        oldest = Math.min(oldest, fs.statSync(f).mtimeMs)
        have = true
      } catch { oldest = 0 }
    }
    if (have) this._parseAll()
    if (force || !have || Date.now() - oldest > DAY) {
      const p = this._download().then(() => this._parseAll())
      if (!have || force) await p.catch(() => {})
      else p.catch(() => {})
    }
    clearInterval(this._timer)
    this._timer = setInterval(() => this._download().then(() => this._parseAll()).catch(() => {}), DAY)
    return this.count()
  }

  async _download() {
    fs.mkdirSync(this.dir(), { recursive: true })
    await Promise.all(LISTS.map(async (l) => {
      for (const base of MIRRORS) {
        try {
          const r = await fetch(base + l.file, { signal: AbortSignal.timeout(30000) })
          const txt = r.ok ? await r.text() : ''
          if (txt.length < 1000) continue // a broken/empty download never replaces a good list
          fs.writeFileSync(path.join(this.dir(), l.file + '.tmp'), txt)
          fs.renameSync(path.join(this.dir(), l.file + '.tmp'), path.join(this.dir(), l.file))
          return
        } catch {}
      }
    }))
  }

  _parseAll() {
    const domains = new Map(), urls = new Map()
    let newest = 0
    for (const l of LISTS) {
      let txt
      try {
        const f = path.join(this.dir(), l.file)
        txt = fs.readFileSync(f, 'utf8')
        newest = Math.max(newest, fs.statSync(f).mtimeMs)
      } catch { continue }
      for (let line of txt.split('\n')) {
        line = line.trim()
        if (!line || line[0] === '!' || line[0] === '#' || line[0] === '[' || line.startsWith('@@') || line.includes('*')) continue
        line = line.replace(/^\|\|/, '').replace(/\$.*$/, '').replace(/\^$/, '').replace(/&amp;/g, '&')
        const slash = line.indexOf('/')
        if (slash < 0) { if (!domains.has(line)) domains.set(line.toLowerCase(), l.kind); continue }
        const host = line.slice(0, slash).toLowerCase(), rest = line.slice(slash)
        if (!host || rest.length < 2) continue
        if (!urls.has(host)) urls.set(host, [])
        urls.get(host).push([rest, l.kind])
      }
    }
    if (domains.size + urls.size === 0) return
    this.domains = domains
    this.urls = urls
    this.updated = newest
  }

  /** 'phishing' | 'malware' | null */
  check(url) {
    if (!this.s.safeBrowsing) return null
    let u
    try { u = new URL(url) } catch { return null }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '')
    if (this.bypass.has(host)) return null
    // the site itself or any parent domain (sub.evil.com is caught by evil.com)
    for (let h = host; h.includes('.'); h = h.slice(h.indexOf('.') + 1)) {
      const k = this.domains.get(h)
      if (k) return k
    }
    const rules = this.urls.get(host) || (host.startsWith('www.') && this.urls.get(host.slice(4)))
    if (rules) {
      const rest = u.pathname + u.search
      for (const [prefix, kind] of rules) {
        if (rest.startsWith(prefix) && (rest.length === prefix.length || SEP.test(rest[prefix.length]) || SEP.test(prefix[prefix.length - 1]))) return kind
      }
    }
    return null
  }

  allow(url) { try { this.bypass.add(new URL(url).hostname.toLowerCase()) } catch {} }
}

module.exports = { Guard }
