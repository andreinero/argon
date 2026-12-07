// ─────────────────────────────────────────────────────────────
//  Website icons for bookmarks, tabs and the new-tab page.
//  Icons are fetched straight from each site (never via Google or any
//  other icon service) in a separate, cookie-less, in-memory session, and
//  cached locally as small data URLs.
// ─────────────────────────────────────────────────────────────
const { session, nativeImage } = require('electron')
const { EventEmitter } = require('events')

const DAY = 24 * 3600 * 1000
const MAX_BYTES = 300 * 1024

class Favicons extends EventEmitter {
  constructor(JsonStore, settings, cleanUA) {
    super()
    this.store = new JsonStore('favicons', {}) // host → { d: dataURL|null, t }
    this.settings = settings
    this.cleanUA = cleanUA
    this.version = 0
    this.inflight = new Map()
    this.queue = []
    this.active = 0
  }

  get ses() {
    if (!this._ses) {
      this._ses = session.fromPartition('argon-favicons') // not persisted, no cookies kept
      this._ses.setUserAgent(this.cleanUA(this._ses.getUserAgent()))
    }
    return this._ses
  }

  static host(url) { try { return new URL(url).hostname } catch { return '' } }

  get(urlOrHost) {
    const host = urlOrHost.includes('/') ? Favicons.host(urlOrHost) : urlOrHost
    return this.store.data[host]?.d || null
  }

  // a page told us its icon URL (we're already talking to that site)
  learn(pageUrl, iconUrl) {
    const host = Favicons.host(pageUrl)
    if (!host || !/^https?:/.test(pageUrl)) return
    const c = this.store.data[host]
    if (c?.d && c.src === iconUrl && Date.now() - c.t < 14 * DAY) return
    this._enqueue(host, () => this._fromIconUrl(iconUrl).then((d) => d && this._set(host, d, iconUrl)))
  }

  // make sure a bookmarked site has an icon (fetch once, retry failures after 3 days)
  ensure(url) {
    if (!this.settings.data.bookmarkIcons) return
    const host = Favicons.host(url)
    if (!host || !/^https?:/.test(url)) return
    const c = this.store.data[host]
    if (c && (c.d || Date.now() - c.t < 3 * DAY)) return
    this._enqueue(host, () => this._discover(url).then((d) => this._set(host, d)))
  }

  _enqueue(host, job) {
    if (this.inflight.has(host)) return
    this.inflight.set(host, true)
    this.queue.push([host, job])
    this._pump()
  }
  _pump() {
    while (this.active < 4 && this.queue.length) {
      const [host, job] = this.queue.shift()
      this.active++
      job().catch(() => {}).finally(() => { this.active--; this.inflight.delete(host); this._pump() })
    }
  }

  _set(host, d, src) {
    const prev = this.store.data[host]?.d
    this.store.data[host] = { d: d || prev || null, t: Date.now(), src }
    this.store.save()
    if (d && d !== prev) { this.version++; this.emit('updated', host) }
  }

  async _get(url, accept) {
    const res = await this.ses.fetch(url, {
      credentials: 'omit', redirect: 'follow', headers: { Accept: accept },
      signal: AbortSignal.timeout(8000), bypassCustomProtocolHandlers: true,
    })
    if (!res.ok) throw new Error(String(res.status))
    return res
  }

  async _fromIconUrl(iconUrl) {
    if (iconUrl.startsWith('data:image/')) return iconUrl.length < MAX_BYTES ? iconUrl : null
    const res = await this._get(iconUrl, 'image/avif,image/webp,image/png,image/svg+xml,image/*;q=0.8')
    const buf = Buffer.from(await res.arrayBuffer())
    if (!buf.length || buf.length > MAX_BYTES) return null
    let mime = (res.headers.get('content-type') || '').split(';')[0].trim()
    const head = buf.subarray(0, 64).toString('latin1')
    if (head.startsWith('\x89PNG')) mime = 'image/png'
    else if (head.startsWith('\x00\x00\x01\x00')) mime = 'image/x-icon'
    else if (/<svg|<\?xml/i.test(buf.subarray(0, 512).toString('utf8'))) mime = 'image/svg+xml'
    else if (head.startsWith('GIF8')) mime = 'image/gif'
    else if (head.startsWith('\xff\xd8')) mime = 'image/jpeg'
    if (!mime.startsWith('image/')) return null
    // shrink raster images to 32×32 PNG; keep tiny ICO/SVG as-is
    const img = nativeImage.createFromBuffer(buf)
    if (!img.isEmpty()) return img.resize({ width: 32, height: 32, quality: 'best' }).toDataURL()
    if (buf.length > 64 * 1024) return null
    return `data:${mime};base64,${buf.toString('base64')}`
  }

  // find a site's icon: <link rel=icon> on its page, else /favicon.ico
  async _discover(url) {
    const origin = new URL(url).origin
    try {
      const res = await this._get(origin + '/', 'text/html')
      const html = (await res.text()).slice(0, 400_000)
      const links = [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0])
        .filter((l) => /rel\s*=\s*["']?[^"'>]*\bicon\b/i.test(l))
        .map((l) => {
          const href = (l.match(/href\s*=\s*["']([^"']+)["']/i) || l.match(/href\s*=\s*([^\s>]+)/i) || [])[1]
          const size = parseInt((l.match(/sizes\s*=\s*["']?(\d+)/i) || [])[1] || (/apple-touch/i.test(l) ? 180 : 16), 10)
          return { href, size, svg: /\.svg|image\/svg/i.test(l) }
        })
        .filter((l) => l.href)
        // prefer something around 32–64px, then svg, then larger
        .sort((a, b) => Math.abs(a.size - 48) - Math.abs(b.size - 48))
      for (const l of links.slice(0, 3)) {
        try {
          const d = await this._fromIconUrl(new URL(l.href.replace(/&amp;/g, '&'), res.url || origin).toString())
          if (d) return d
        } catch {}
      }
    } catch {}
    try { return await this._fromIconUrl(origin + '/favicon.ico') } catch { return null }
  }

  clear() { this.store.reset(); this.version++ }
}

module.exports = { Favicons }
