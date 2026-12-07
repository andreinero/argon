// ─────────────────────────────────────────────────────────────
//  Security updates
//
//  Argon's web engine is Chromium, shipped inside Electron. Chromium fixes
//  security holes every week or two; Electron re-releases with those fixes.
//  This module:
//    • checks (weekly, or when you press the button) which Electron version is
//      newest – a single request to the npm registry, nothing about you is sent;
//    • on "Update", runs scripts/update.sh: downloads the new engine, rebuilds
//      Argon from its source folder, and self-tests the new build;
//    • on "Restart", swaps the tested build into /Applications (keeping the
//      previous version as a backup) and reopens Argon.
// ─────────────────────────────────────────────────────────────
const { app } = require('electron')
const { spawn } = require('child_process')
const { EventEmitter } = require('events')
const fs = require('fs')
const os = require('os')
const path = require('path')

const WEEK = 7 * 24 * 3600 * 1000
const newer = (a, b) => {
  const pa = String(a).split(/[.-]/).map((x) => parseInt(x, 10) || 0)
  const pb = String(b).split(/[.-]/).map((x) => parseInt(x, 10) || 0)
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] > pb[i]
  return false
}

class Updater extends EventEmitter {
  constructor(settings) {
    super()
    this.settings = settings
    this.state = {
      phase: 'idle', // idle | checking | working | ready | failed
      current: process.versions.electron, chromium: process.versions.chrome,
      latest: null, available: false, step: '', error: '', checkedAt: settings.data.updateCheckedAt || 0,
    }
    this.builtApp = null
  }

  /** Argon's source folder (needed to build an update), or null */
  get source() {
    for (const dir of [process.env.ARGON_SRC, path.join(os.homedir(), 'Argon')]) {
      if (!dir) continue
      try {
        if (JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name === 'argon' &&
            fs.existsSync(path.join(dir, 'scripts', 'update.sh'))) return dir
      } catch {}
    }
    return null
  }

  info() { return { ...this.state, canBuild: !!this.source, packaged: app.isPackaged } }
  badge() { return this.state.phase === 'ready' ? 'ready' : this.state.available ? 'available' : null }
  _set(patch) { Object.assign(this.state, patch); this.emit('change', this.info()) }

  async check() {
    if (this.state.phase === 'working') return this.info()
    this._set({ phase: 'checking', error: '' })
    try {
      const r = await fetch('https://registry.npmjs.org/electron/latest', { signal: AbortSignal.timeout(15000), headers: { Accept: 'application/json' } })
      if (!r.ok) throw new Error('HTTP ' + r.status)
      const { version } = await r.json()
      this.settings.data.updateCheckedAt = Date.now()
      this.settings.save()
      this._set({ phase: this.builtApp ? 'ready' : 'idle', latest: version, available: newer(version, this.state.current), checkedAt: Date.now() })
    } catch (e) {
      this._set({ phase: this.builtApp ? 'ready' : 'idle', error: 'Couldn’t check for updates (' + (e.message || e) + ')' })
    }
    return this.info()
  }

  /** weekly background check (only if enabled in settings) */
  auto() {
    const tick = () => {
      if (this.settings.data.updateCheck && Date.now() - (this.settings.data.updateCheckedAt || 0) > WEEK) this.check()
    }
    setTimeout(tick, 15000)
    setInterval(tick, 6 * 3600 * 1000)
  }

  install() {
    const src = this.source
    if (!src) throw new Error('Argon’s source folder (~/Argon) wasn’t found, so the update can’t be built.')
    if (this.state.phase === 'working') return this.info()
    this._set({ phase: 'working', step: 'Starting…', error: '' })
    const log = fs.createWriteStream(path.join(app.getPath('userData'), 'update.log'))
    const p = spawn('/bin/bash', [path.join(src, 'scripts', 'update.sh')], { cwd: src, env: { ...process.env, ARGON_SRC: src } })
    let buf = '', ready = null, fail = ''
    const onData = (d) => {
      log.write(d)
      buf += d
      let i
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim()
        buf = buf.slice(i + 1)
        if (line.startsWith('STEP ')) this._set({ step: line.slice(5) })
        else if (line.startsWith('READY ')) ready = line.slice(6).trim()
        else if (line.startsWith('FAIL ')) fail = line.slice(5)
      }
    }
    p.stdout.on('data', onData)
    p.stderr.on('data', (d) => log.write(d))
    p.on('close', (code) => {
      log.end()
      const appPath = path.join(src, 'dist', 'mac-arm64', 'Argon.app')
      if (code === 0 && ready && fs.existsSync(appPath)) {
        this.builtApp = appPath
        this._set({ phase: 'ready', step: '', available: false, latest: ready.split(' ')[0] || this.state.latest, built: ready })
      } else {
        this._set({ phase: 'failed', step: '', error: fail || 'The update couldn’t be built. Nothing was changed – Argon keeps running the current version.' })
      }
    })
    return this.info()
  }

  /** swap in the tested build and restart */
  apply() {
    if (this.state.phase !== 'ready' || !this.builtApp) throw new Error('No update is ready yet.')
    if (!app.isPackaged) throw new Error('Only the installed Argon can update itself.')
    const bundle = path.resolve(process.execPath, '..', '..', '..') // …/Argon.app
    const swap = path.join(this.source, 'scripts', 'swap.sh')
    spawn('/bin/bash', [swap, String(process.pid), this.builtApp, bundle], { detached: true, stdio: 'ignore' }).unref()
    setTimeout(() => app.quit(), 100)
  }
}

module.exports = { Updater }
