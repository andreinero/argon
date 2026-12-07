// ─────────────────────────────────────────────────────────────
//  Fingerprint protection (Brave-style "farbling")
//
//  Sites can recognise you without cookies by measuring tiny details of your
//  browser: how your graphics chip draws a hidden image (canvas / WebGL), how
//  it processes a hidden sound (audio), your exact chip, core count, memory…
//
//  Argon answers those questions slightly differently on every website, and
//  differently again after every restart – invisible to you, but a tracker
//  can no longer match you up across sites. Values that would single you out
//  (exact chip, cores, memory) are rounded to common ones instead.
//
//  The code below runs inside each page at document start, before the page's
//  own scripts (injected by preload-scriptlets.js).
// ─────────────────────────────────────────────────────────────
const crypto = require('crypto')

// one secret per browser session (and a different one for each private window session),
// so the noise changes after every restart and differs between normal & private windows
const sessionKeys = new WeakMap()
function keyFor(ses) {
  let k = sessionKeys.get(ses)
  if (!k) sessionKeys.set(ses, (k = crypto.randomBytes(32)))
  return k
}

/** The seed a page gets: same site + same session → same seed (sites stay working); other site → unrelated. */
function seedFor(ses, site) {
  return crypto.createHmac('sha256', keyFor(ses)).update(site || 'none').digest().readUInt32LE(0)
}

// ── page-side code (stringified – runs in the page's own world) ─────────────
function argonFingerprintShield(cfg) {
  'use strict'
  const seed = cfg.seed >>> 0
  const mix = (a) => {
    a = Math.imul(a ^ (a >>> 16), 0x7feb352d)
    a = Math.imul(a ^ (a >>> 15), 0x846ca68b)
    return (a ^ (a >>> 16)) >>> 0
  }
  const rng = (s) => { s >>>= 0; return () => (s = mix((s + 0x9e3779b9) >>> 0)) }

  const done = new WeakSet() // realms already protected by this script
  const shown = new WeakMap() // our replacement functions → what toString() must print

  // Canvas: set the lowest bit of one colour channel on roughly 1 in 50 opaque pixels.
  // Positions and bits depend only on (site, session, image size) – so repeated reads
  // give identical results – and setting (rather than flipping) a bit means applying
  // it twice changes nothing more. Invisible: a 1/255 colour step.
  const noisePixels = (data, w, h, salt) => {
    const r = rng(seed ^ mix(Math.imul(w, 73856093) ^ Math.imul(h, 19349663) ^ salt))
    const n = Math.min(w * h, data.length >> 2)
    for (let p = r() % 50; p < n; p += 1 + (r() % 100)) {
      const i = p << 2
      if (data[i + 3] !== 255) continue
      const c = i + (r() % 3)
      data[c] = (data[c] & 0xfe) | (r() & 1)
    }
  }
  const SMALL = 64 // reads of tiny areas (colour pickers, WebGL object picking) are left exact

  function protect(win) {
    if (!win || done.has(win)) return
    done.add(win)
    const F = win.Function.prototype
    const realToString = F.toString
    const text = (f) => { try { return realToString.call(f) } catch { return 'function () { [native code] }' } }

    const method = (proto, name, make) => {
      const d = proto && Object.getOwnPropertyDescriptor(proto, name)
      if (!d || typeof d.value !== 'function') return
      const orig = d.value
      const impl = make(orig)
      const fn = { [name](...a) { return impl.apply(this, a) } }[name]
      Object.defineProperty(fn, 'length', { value: orig.length })
      shown.set(fn, text(orig))
      Object.defineProperty(proto, name, { ...d, value: fn })
    }
    const getter = (proto, name, make) => {
      const d = proto && Object.getOwnPropertyDescriptor(proto, name)
      if (!d || typeof d.get !== 'function') return
      const orig = d.get
      const impl = make(orig)
      const get = Object.getOwnPropertyDescriptor({ get [name]() { return impl.call(this) } }, name).get
      shown.set(get, text(orig))
      Object.defineProperty(proto, name, { ...d, get })
    }

    // our replacements print like built-in functions, as the originals do
    method(F, 'toString', (orig) => function () { const t = shown.get(this); return t !== undefined ? t : orig.call(this) })

    // ── canvas 2D ────────────────────────────────────────────
    const C2D = win.CanvasRenderingContext2D?.prototype
    const OC2D = win.OffscreenCanvasRenderingContext2D?.prototype
    const raw = {
      createElement: win.Document.prototype.createElement,
      getContext: win.HTMLCanvasElement?.prototype.getContext,
      getImageData: C2D?.getImageData, putImageData: C2D?.putImageData, drawImage: C2D?.drawImage,
      ocGetContext: win.OffscreenCanvas?.prototype.getContext,
      ocGetImageData: OC2D?.getImageData, ocPutImageData: OC2D?.putImageData, ocDrawImage: OC2D?.drawImage,
    }
    // a noised copy of a canvas (2D or WebGL); null if it can't be read (tainted etc.)
    const noisyCopy = (src) => {
      const w = src.width, h = src.height
      if (!w || !h || w * h > 16e6) return null
      try {
        const c = raw.createElement.call(win.document, 'canvas')
        c.width = w; c.height = h
        const ctx = raw.getContext.call(c, '2d')
        raw.drawImage.call(ctx, src, 0, 0)
        const img = raw.getImageData.call(ctx, 0, 0, w, h)
        noisePixels(img.data, w, h, 1)
        raw.putImageData.call(ctx, img, 0, 0)
        return c
      } catch { return null }
    }
    if (raw.getContext && C2D) {
      const CE = win.HTMLCanvasElement.prototype
      method(CE, 'toDataURL', (orig) => function (...a) { return orig.apply(noisyCopy(this) || this, a) })
      method(CE, 'toBlob', (orig) => function (...a) { return orig.apply(noisyCopy(this) || this, a) })
    }
    const readNoise = (orig, salt) => function (...a) {
      const img = orig.apply(this, a)
      if (img && img.width * img.height >= SMALL) noisePixels(img.data, img.width, img.height, salt)
      return img
    }
    method(C2D, 'getImageData', (orig) => readNoise(orig, 2))
    method(OC2D, 'getImageData', (orig) => readNoise(orig, 2))
    if (win.OffscreenCanvas && raw.ocGetContext && raw.ocGetImageData) {
      method(win.OffscreenCanvas.prototype, 'convertToBlob', (orig) => function (...a) {
        let src = this
        try {
          const w = this.width, h = this.height
          if (w && h && w * h <= 16e6) {
            const c = new win.OffscreenCanvas(w, h)
            const ctx = raw.ocGetContext.call(c, '2d')
            raw.ocDrawImage.call(ctx, this, 0, 0)
            const img = raw.ocGetImageData.call(ctx, 0, 0, w, h)
            noisePixels(img.data, w, h, 1)
            raw.ocPutImageData.call(ctx, img, 0, 0)
            src = c
          }
        } catch { src = this }
        return orig.apply(src, a)
      })
    }

    // ── WebGL ────────────────────────────────────────────────
    for (const GL of [win.WebGLRenderingContext, win.WebGL2RenderingContext]) {
      if (!GL) continue
      method(GL.prototype, 'readPixels', (orig) => function (...a) {
        const r = orig.apply(this, a)
        const [, , w, h, format, type, px] = a
        if (px instanceof win.Uint8Array && format === 0x1908 && type === 0x1401 && w * h >= SMALL && px.length >= w * h * 4) {
          noisePixels(px, w, h, 3)
        }
        return r
      })
      // the exact graphics chip narrows you down a lot – report the most common Apple one
      method(GL.prototype, 'getParameter', (orig) => function (p) {
        const v = orig.call(this, p)
        if (p === 0x9246 && typeof v === 'string') return v.replace(/(Apple M\d+)( (Pro|Max|Ultra))?/, 'Apple M1')
        return v
      })
    }

    // ── audio ────────────────────────────────────────────────
    // every sample scaled by a tiny per-site factor (about −120 dB – far below hearing)
    const touched = new WeakMap()
    const noiseAudio = (buf, ch, data) => {
      let s = touched.get(buf)
      if (!s) touched.set(buf, (s = new Set()))
      if (s.has(ch)) return
      s.add(ch)
      const r = rng(seed ^ 0x5bd1e995 ^ ch)
      for (let i = 0; i < data.length; i++) {
        const v = data[i]
        if (v) data[i] = v * (1 + ((r() & 0xffff) / 65536 - 0.5) * 2e-6)
      }
    }
    const AB = win.AudioBuffer?.prototype
    if (AB) {
      const getChannelData = AB.getChannelData
      method(AB, 'getChannelData', (orig) => function (ch) {
        const d = orig.call(this, ch)
        noiseAudio(this, ch, d)
        return d
      })
      method(AB, 'copyFromChannel', (orig) => function (...a) {
        try { noiseAudio(this, a[1] | 0, getChannelData.call(this, a[1] | 0)) } catch {}
        return orig.apply(this, a)
      })
    }
    const AN = win.AnalyserNode?.prototype
    method(AN, 'getFloatFrequencyData', (orig) => function (arr) {
      const r0 = orig.call(this, arr)
      if (arr && arr.length) {
        const r = rng(seed ^ 0x27d4eb2f)
        for (let i = 0; i < arr.length; i++) if (isFinite(arr[i])) arr[i] += ((r() & 0xffff) / 65536 - 0.5) * 1e-4
      }
      return r0
    })

    // ── hardware: round to common values ─────────────────────
    const N = win.Navigator?.prototype
    getter(N, 'hardwareConcurrency', (orig) => function () { const v = orig.call(this); return v > 8 ? 8 : v })
    getter(N, 'deviceMemory', (orig) => function () { const v = orig.call(this); return v > 8 ? 8 : v })
    const BM = win.BatteryManager?.prototype
    getter(BM, 'level', () => function () { return 1 })
    getter(BM, 'charging', () => function () { return true })
    getter(BM, 'chargingTime', () => function () { return 0 })
    getter(BM, 'dischargingTime', () => function () { return Infinity })

    // ── browser identity: look like ordinary Google Chrome ──
    // (Argon's user agent already says Chrome; the JS brand list otherwise only says "Chromium")
    const UAD = win.NavigatorUAData?.prototype
    const addChrome = (list, full) => {
      if (!Array.isArray(list) || list.some((b) => b.brand === 'Google Chrome')) return list
      const cr = list.find((b) => b.brand === 'Chromium')
      if (!cr) return list
      const out = list.map((b) => ({ ...b }))
      out.splice(out.indexOf(out.find((b) => b.brand === 'Chromium')) + 1, 0, { brand: 'Google Chrome', version: cr.version })
      return full ? out : Object.freeze(out.map((b) => Object.freeze(b)))
    }
    getter(UAD, 'brands', (orig) => function () { return addChrome(orig.call(this)) })
    method(UAD, 'getHighEntropyValues', (orig) => function (...a) {
      return orig.apply(this, a).then((v) => {
        if (v && v.brands) v.brands = addChrome(v.brands, true)
        if (v && v.fullVersionList) v.fullVersionList = addChrome(v.fullVersionList, true)
        return v
      })
    })

    // ── iframes: a fresh iframe has untouched built-ins – protect it as soon as it's reached
    for (const P of [win.HTMLIFrameElement?.prototype, win.HTMLFrameElement?.prototype, win.HTMLObjectElement?.prototype]) {
      getter(P, 'contentWindow', (orig) => function () {
        const w = orig.call(this)
        try { if (w && w.Function) protect(w) } catch {}
        return w
      })
      getter(P, 'contentDocument', (orig) => function () {
        const d = orig.call(this)
        try { if (d && d.defaultView) protect(d.defaultView) } catch {}
        return d
      })
    }
  }

  protect(window)
}

const SOURCE = `(${argonFingerprintShield.toString()})`

module.exports = { seedFor, SOURCE }
