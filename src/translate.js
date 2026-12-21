// Page translation that runs on this computer.
//
// The engine is Bergamot (the one inside Firefox, MPL-2.0, from the
// @browsermt/bergamot-translator package) and the language models are Mozilla's,
// the same ones Firefox uses. Page text never leaves the computer: the only
// network traffic is the list of models and, the first time a language is used,
// that language's model files (20–45 MB) from Mozilla's download server.
//
// The engine runs in a worker thread so it never blocks the browser. It is
// started on the first translation and stopped again after a few idle minutes.
const { Worker } = require('node:worker_threads')
const fs = require('fs')
const fsp = fs.promises
const path = require('path')
const crypto = require('crypto')

const RECORDS_URL = 'https://firefox.settings.services.mozilla.com/v1/buckets/main/collections/translations-models/records'
const FILES_URL = 'https://firefox-settings-attachments.cdn.mozilla.net/'
const MAX_MAJOR = 2 // model generations this engine can run
const RECORDS_TTL = 3 * 24 * 3600e3
const IDLE_STOP = 5 * 60e3
const KEEP_LOADED = 3 // models kept in the engine's memory at once (loading one from disk takes well under a second)

// Languages Mozilla has models for (to and from English). A newer model list
// from Mozilla decides in the end; this is what the toolbar offers before that.
const LANGS = {
  af: 'Afrikaans', ar: 'Arabic', az: 'Azerbaijani', be: 'Belarusian', bg: 'Bulgarian', bn: 'Bengali', bs: 'Bosnian',
  ca: 'Catalan', cs: 'Czech', da: 'Danish', de: 'German', el: 'Greek', en: 'English', es: 'Spanish', et: 'Estonian',
  eu: 'Basque', fa: 'Persian', fi: 'Finnish', fr: 'French', gl: 'Galician', gu: 'Gujarati', he: 'Hebrew', hi: 'Hindi',
  hr: 'Croatian', hu: 'Hungarian', id: 'Indonesian', is: 'Icelandic', it: 'Italian', ja: 'Japanese', kn: 'Kannada',
  ko: 'Korean', lt: 'Lithuanian', lv: 'Latvian', ml: 'Malayalam', mr: 'Marathi', ms: 'Malay', nb: 'Norwegian',
  nl: 'Dutch', pl: 'Polish', pt: 'Portuguese', ro: 'Romanian', ru: 'Russian', sk: 'Slovak', sl: 'Slovenian',
  sq: 'Albanian', sr: 'Serbian', sv: 'Swedish', ta: 'Tamil', te: 'Telugu', th: 'Thai', tl: 'Tagalog', tr: 'Turkish',
  ug: 'Uyghur', uk: 'Ukrainian', ur: 'Urdu', vi: 'Vietnamese', 'zh-Hans': 'Chinese (Simplified)', 'zh-Hant': 'Chinese (Traditional)',
}
const isLang = (c) => typeof c === 'string' && Object.prototype.hasOwnProperty.call(LANGS, c)
const canTranslate = (from, to) => isLang(from) && isLang(to) && from !== to
// steps needed: one model, or two through English
const steps = (from, to) => (from === 'en' || to === 'en' ? [[from, to]] : [[from, 'en'], ['en', to]])

// "de-AT" → "de", "zh-TW" → "zh-Hant", "no" → "nb"
function normLang(tag) {
  if (typeof tag !== 'string' || !tag.trim()) return null
  const parts = tag.trim().replace(/_/g, '-').split('-')
  const p = parts[0].toLowerCase()
  if (p === 'zh') {
    const rest = parts.slice(1).map((s) => s.toLowerCase())
    return rest.some((s) => ['hant', 'tw', 'hk', 'mo'].includes(s)) ? 'zh-Hant' : 'zh-Hans'
  }
  const alias = { no: 'nb', nn: 'nb', iw: 'he', in: 'id', fil: 'tl', sh: 'hr', ji: 'yi' }
  const c = alias[p] || p
  return isLang(c) ? c : null
}

// "2.1" > "2.0" > "1.1"; pre-releases ("2.0a1") are for Firefox Nightly only
const parseVersion = (v) => (/^\d+\.\d+$/.test(v) ? v.split('.').map(Number) : null)
const newer = (a, b) => a[0] - b[0] || a[1] - b[1]
// records Firefox's own desktop release would use (some are Nightly- or Android-only)
const DESKTOP_FILTERS = new Set(['', "env.appinfo.OS != 'Android' || env.channel != 'release'"])
const NEEDED = (types) => types.has('model') && types.has('lex') && (types.has('vocab') || (types.has('srcvocab') && types.has('trgvocab')))

class Engine {
  constructor(load) {
    this.loadFiles = load // () => { workerSrc, glue, wasm }
    this.worker = null
    this.pending = new Map()
    this.n = 0
    this.models = new Map() // "de-en" → { from, to, at } (loaded in the engine)
    this.idle = null
  }
  start() {
    if (this.worker) return this.ready
    const { workerSrc, glue, wasm } = this.loadFiles()
    // the package's worker expects to run in a browser Web Worker: give it what it needs
    const boot = `
      const { parentPort, workerData } = require('node:worker_threads')
      const vm = require('node:vm')
      const { workerSrc, glue, wasm } = workerData
      const self = globalThis.self = globalThis
      self.addEventListener = (type, fn) => { if (type === 'message') parentPort.on('message', (data) => fn({ data })) }
      self.postMessage = (m) => parentPort.postMessage(m)
      self.importScripts = () => vm.runInThisContext(glue, { filename: 'bergamot-translator-worker.js' })
      self.fetch = async () => new Response(wasm, { headers: { 'Content-Type': 'application/wasm' } })
      Object.defineProperty(self, 'location', { value: new URL('file:///bergamot/translator-worker.js') })
      vm.runInThisContext(workerSrc, { filename: 'translator-worker.js' })`
    const w = this.worker = new Worker(boot, { eval: true, workerData: { workerSrc, glue, wasm } })
    w.unref()
    w.on('message', ({ id, result, error }) => {
      const p = this.pending.get(id)
      if (!p) return
      this.pending.delete(id)
      if (error) p.reject(Object.assign(new Error(error.message || 'translation failed'), { name: error.name }))
      else p.resolve(result)
    })
    const fail = (err) => { if (this.worker === w) this.reset(err || new Error('the translation engine stopped')) }
    w.on('error', fail)
    w.on('exit', () => fail())
    this.ready = this.call('initialize', [{ cacheSize: 1 << 13 }])
    this.ready.catch(() => {})
    return this.ready
  }
  call(name, args, transfer = []) {
    return new Promise((resolve, reject) => {
      const id = ++this.n
      this.pending.set(id, { resolve, reject })
      this.worker.postMessage({ id, name, args }, transfer)
    })
  }
  reset(err) {
    const w = this.worker
    this.worker = null
    this.ready = null
    this.models.clear()
    for (const p of this.pending.values()) p.reject(err)
    this.pending.clear()
    clearTimeout(this.idle)
    if (w) w.terminate().catch(() => {})
  }
  touch() {
    clearTimeout(this.idle)
    this.idle = setTimeout(() => this.reset(new Error('stopped while idle')), IDLE_STOP)
    this.idle.unref?.()
  }
  has(from, to) { return this.models.has(`${from}-${to}`) }
  async load(from, to, files) {
    await this.start()
    const key = `${from}-${to}`
    if (this.models.size >= KEEP_LOADED) {
      const [oldKey, old] = [...this.models.entries()].sort((a, b) => a[1].at - b[1].at)[0]
      this.models.delete(oldKey)
      await this.call('freeTranslationModel', [{ from: old.from, to: old.to }]).catch(() => {})
    }
    const vocabs = files.vocab ? [files.vocab] : [files.srcvocab, files.trgvocab]
    const config = {}
    if (files.name?.endsWith('intgemm8.bin')) config['gemm-precision'] = 'int8shiftAll'
    const buffers = { model: files.model, shortlist: files.lex, vocabs, config }
    await this.call('loadTranslationModel', [{ from, to }, buffers], [...new Set([files.model, files.lex, ...vocabs])])
    this.models.set(key, { from, to, at: Date.now() })
  }
  async translate(pairs, texts) {
    await this.start()
    for (const [f, t] of pairs) { const m = this.models.get(`${f}-${t}`); if (m) m.at = Date.now() }
    this.touch()
    const out = await this.call('translate', [{ models: pairs.map(([from, to]) => ({ from, to })), texts: texts.map((text) => ({ text, html: true, qualityScores: false })) }])
    this.touch()
    return out.map((r) => r.target.text)
  }
}

class Translator {
  constructor({ dir, fetch, engineFiles }) {
    this.dir = dir // userData/Translation
    this.fetch = fetch
    this.engine = new Engine(engineFiles)
    this.recordsP = null
    this.downloads = new Map() // "de-en" → promise
    this.queue = Promise.resolve()
  }

  // ── Mozilla's model list ─────────────────────────────
  async records({ fresh = false } = {}) {
    const file = path.join(this.dir, 'models.json')
    let cache = this.recCache
    if (!cache) try { cache = this.recCache = JSON.parse(await fsp.readFile(file, 'utf8')) } catch {}
    if (cache && !fresh && Date.now() - cache.at < RECORDS_TTL) return cache.data
    try {
      const res = await this.fetch(RECORDS_URL)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = (await res.json()).data
      if (!Array.isArray(data) || !data.length) throw new Error('empty model list')
      await fsp.mkdir(this.dir, { recursive: true })
      this.recCache = { at: Date.now(), data }
      await fsp.writeFile(file, JSON.stringify(this.recCache))
      return data
    } catch (e) {
      if (cache) return cache.data // offline: the list we had is fine
      throw new Error("Couldn't reach Mozilla to get the language files. Check your connection and try again.")
    }
  }
  // newest model Firefox's desktop release would pick for one direction
  async best(from, to) {
    const recs = (await this.records()).filter((r) => r.fromLang === from && r.toLang === to && DESKTOP_FILTERS.has(r.filter_expression || '') && r.attachment)
    const byVersion = new Map()
    for (const r of recs) {
      const v = parseVersion(r.version)
      if (!v || v[0] > MAX_MAJOR) continue
      if (!byVersion.has(r.version)) byVersion.set(r.version, { v, files: new Map() })
      byVersion.get(r.version).files.set(r.fileType, r)
    }
    const ok = [...byVersion.entries()].filter(([, x]) => NEEDED(new Set(x.files.keys()))).sort((a, b) => newer(b[1].v, a[1].v))
    if (!ok.length) return null
    const [version, { files }] = ok[0]
    return { version, files: Object.fromEntries([...files.entries()].map(([type, r]) => [type, { name: r.name, hash: r.attachment.hash, size: r.attachment.size, location: r.attachment.location }])) }
  }

  // ── model files on disk ──────────────────────────────
  pairDir(from, to) { return path.join(this.dir, `${from}-${to}`) }
  async onDisk(from, to) {
    try { return JSON.parse(await fsp.readFile(path.join(this.pairDir(from, to), 'ready.json'), 'utf8')) } catch { return null }
  }
  // the model for one direction, downloading it first if needed
  async ensure(from, to, onBytes) {
    const key = `${from}-${to}`
    if (this.downloads.has(key)) return this.downloads.get(key)
    const p = (async () => {
      const have = await this.onDisk(from, to)
      let want = null
      try { want = await this.best(from, to) } catch (e) { if (have) return have; throw e }
      if (!want) { if (have) return have; throw new Error(`Mozilla has no ${LANGS[from] || from} → ${LANGS[to] || to} model.`) }
      if (have && have.version === want.version) return have
      const dir = this.pairDir(from, to)
      await fsp.mkdir(dir, { recursive: true })
      try {
        for (const [type, f] of Object.entries(want.files)) {
          const file = path.join(dir, `${want.version}-${type}`)
          if (await sha256(file).catch(() => '') === f.hash) { onBytes?.(f.size); continue }
          await download(this.fetch, FILES_URL + f.location, file, f.hash, onBytes)
        }
      } catch (e) {
        if (have) return have // a newer model didn't arrive: keep using the one we have
        throw e
      }
      const ready = { version: want.version, files: Object.fromEntries(Object.entries(want.files).map(([type, f]) => [type, { name: f.name, size: f.size }])) }
      await fsp.writeFile(path.join(dir, 'ready.json'), JSON.stringify(ready))
      // drop older versions of this pair
      for (const f of await fsp.readdir(dir)) if (/^\d+\.\d+-/.test(f) && !f.startsWith(want.version + '-')) await fsp.rm(path.join(dir, f), { force: true })
      return ready
    })()
    this.downloads.set(key, p)
    try { return await p } finally { this.downloads.delete(key) }
  }
  // total download size still needed for a pair of languages (0 = ready)
  async missingBytes(from, to) {
    let n = 0
    for (const [f, t] of steps(from, to)) {
      const have = await this.onDisk(f, t)
      const want = await this.best(f, t).catch(() => null)
      if (!want) { if (!have) throw new Error(`Mozilla has no ${LANGS[f] || f} → ${LANGS[t] || t} model.`); continue }
      if (!have || have.version !== want.version) for (const x of Object.values(want.files)) n += x.size
    }
    return n
  }

  // Get everything ready for from → to. onProgress(received, total) while downloading.
  async prepare(from, to, onProgress) {
    if (!canTranslate(from, to)) throw new Error('Argon can’t translate between these languages.')
    const pairs = steps(from, to)
    let total = 0, got = 0
    try { total = await this.missingBytes(from, to) } catch {} // ensure() below says what's wrong
    const bump = (n) => { got += n; if (total) onProgress?.(Math.min(got, total), total) }
    for (const [f, t] of pairs) { const m = this.engine.models.get(`${f}-${t}`); if (m) m.at = Date.now() } // in use: don't unload these for the other step
    for (const [f, t] of pairs) {
      if (this.engine.has(f, t)) continue
      const ready = await this.ensure(f, t, bump)
      const dir = this.pairDir(f, t)
      const files = { name: ready.files.model?.name }
      for (const type of Object.keys(ready.files)) {
        const b = await fsp.readFile(path.join(dir, `${ready.version}-${type}`))
        files[type] = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
      }
      try {
        await this.serial(() => this.engine.load(f, t, { ...files }))
      } catch (e) {
        // out of memory or a stuck engine: start a fresh one (it frees everything) and try once more
        console.error('[argon] translation engine:', e.message)
        this.engine.reset(e)
        for (const type of Object.keys(ready.files)) {
          const b = await fsp.readFile(path.join(dir, `${ready.version}-${type}`))
          files[type] = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
        }
        await this.serial(() => this.engine.load(f, t, files))
        for (const [f2, t2] of pairs) if (!this.engine.has(f2, t2)) return this.prepare(from, to, onProgress) // the other step went with the old engine
      }
    }
  }
  serial(fn) {
    const p = this.queue.then(fn, fn)
    this.queue = p.catch(() => {})
    return p
  }
  // texts: small HTML snippets. Returns the translated snippets in the same order.
  async translate(from, to, texts) {
    const pairs = steps(from, to)
    for (const [f, t] of pairs) if (!this.engine.has(f, t)) await this.prepare(from, to)
    try {
      return await this.serial(() => this.engine.translate(pairs, texts))
    } catch (e) {
      // the engine can get stuck after a bad input: start it again and try once more
      this.engine.reset(e)
      await this.prepare(from, to)
      return this.serial(() => this.engine.translate(pairs, texts))
    }
  }

  // ── for Settings ─────────────────────────────────────
  async downloaded() {
    const out = []
    let names = []
    try { names = await fsp.readdir(this.dir) } catch { return out }
    for (const n of names) {
      const m = /^(.+?)-(en|zh-Hans|zh-Hant|[a-z]{2})$/.exec(n)
      if (!m || !(await this.onDisk(m[1], m[2]))) continue
      let bytes = 0
      for (const f of await fsp.readdir(path.join(this.dir, n))) bytes += (await fsp.stat(path.join(this.dir, n, f))).size
      out.push({ from: m[1], to: m[2], bytes })
    }
    return out
  }
  async clear() {
    this.engine.reset(new Error('language files deleted'))
    this.recCache = null
    await fsp.rm(this.dir, { recursive: true, force: true })
  }
  stop() { this.engine.reset(new Error('Argon is closing')) }
}

function sha256(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256')
    fs.createReadStream(file).on('error', reject).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex')))
  })
}
async function download(fetch, url, file, hash, onBytes) {
  const res = await fetch(url)
  if (!res.ok || !res.body) throw new Error(`Couldn't download a language file (HTTP ${res.status}).`)
  const part = file + '.part'
  const out = fs.createWriteStream(part)
  const h = crypto.createHash('sha256')
  try {
    const reader = res.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      h.update(value)
      if (!out.write(value)) await new Promise((r) => out.once('drain', r))
      onBytes?.(value.byteLength)
    }
    await new Promise((resolve, reject) => out.end((e) => (e ? reject(e) : resolve())))
    if (h.digest('hex') !== hash) throw new Error('A language file arrived damaged. Try again.')
    await fsp.rename(part, file)
  } catch (e) {
    out.destroy()
    await fsp.rm(part, { force: true })
    throw e
  }
}

module.exports = { Translator, LANGS, isLang, canTranslate, normLang, steps }
