// Preload for every tab (sandboxed). It exposes NOTHING to normal websites.
// Only the browser's own internal pages (argon://settings etc.) get a small
// API, and the main process double-checks the sender's URL on every call.
// If you rename the browser, update SCHEME to match brand.scheme.
const { contextBridge, ipcRenderer, webFrame } = require('electron')

// Real Chrome fills window.chrome with app / csi / loadTimes; Electron leaves it
// empty. Google's sign-in treats that empty object as "embedded browser" and refuses
// to sign in, so – like Chrome – provide them on every website.
if (/^https?:$/.test(location.protocol)) {
  webFrame.executeJavaScript(`(() => {
    const c = window.chrome || (window.chrome = {})
    if (c.loadTimes && c.csi && c.app) return
    const natives = new Map()
    const nativeLike = (fn, name) => { natives.set(fn, 'function ' + name + '() { [native code] }'); return fn }
    const t0 = performance.timeOrigin
    const nav = () => performance.getEntriesByType('navigation')[0] || {}
    if (!c.app) c.app = {
      isInstalled: false,
      InstallState: { DISABLED: 'disabled', INSTALLED: 'installed', NOT_INSTALLED: 'not_installed' },
      RunningState: { CANNOT_RUN: 'cannot_run', READY_TO_RUN: 'ready_to_run', RUNNING: 'running' },
      getDetails: nativeLike(function getDetails() { return null }, 'getDetails'),
      getIsInstalled: nativeLike(function getIsInstalled() { return false }, 'getIsInstalled'),
      runningState: nativeLike(function runningState() { return 'cannot_run' }, 'runningState'),
    }
    if (!c.csi) c.csi = nativeLike(function csi() {
      return { startE: Math.round(t0), onloadT: Math.round(t0 + (nav().domContentLoadedEventEnd || performance.now())), pageT: performance.now(), tran: 15 }
    }, 'csi')
    if (!c.loadTimes) c.loadTimes = nativeLike(function loadTimes() {
      const n = nav(), fp = performance.getEntriesByName('first-paint')[0]
      return {
        requestTime: t0 / 1000, startLoadTime: t0 / 1000,
        commitLoadTime: (t0 + (n.responseStart || 0)) / 1000,
        finishDocumentLoadTime: (t0 + (n.domContentLoadedEventEnd || 0)) / 1000,
        finishLoadTime: (t0 + (n.loadEventEnd || 0)) / 1000,
        firstPaintTime: (t0 + (fp ? fp.startTime : 0)) / 1000, firstPaintAfterLoadTime: 0,
        navigationType: 'Other', wasFetchedViaSpdy: true, wasNpnNegotiated: true,
        npnNegotiatedProtocol: 'h2', wasAlternateProtocolAvailable: false, connectionInfo: 'h2',
      }
    }, 'loadTimes')
    // make them print like built-in functions, as they do in Chrome
    const ts = Function.prototype.toString
    const patched = function toString() { return natives.has(this) ? natives.get(this) : ts.call(this) }
    natives.set(patched, 'function toString() { [native code] }')
    Function.prototype.toString = patched
  })()`).catch(() => {})
  // Music sites tell the browser what's playing through the Media Session API (it's what makes
  // the Mac's media keys work). Remember their controls so Argon's mini player can use them too.
  webFrame.executeJavaScript(`(() => {
    if (!window.MediaSession || window[Symbol.for('argon.media')]) return
    const proto = MediaSession.prototype, ms = navigator.mediaSession
    const setAction = proto.setActionHandler, setPos = proto.setPositionState
    const handlers = new Map()
    let pos = null
    const shown = new Map(), ts = Function.prototype.toString
    const wrap = { setActionHandler(action, fn) { try { if (fn) handlers.set(action, fn); else handlers.delete(action) } catch {} return setAction.call(this, action, fn) },
      setPositionState(st) { try { pos = st && st.duration ? { d: st.duration, t: st.position || 0, r: st.playbackRate || 1, at: performance.now() } : null } catch {} return setPos.call(this, st) } }
    for (const k of ['setActionHandler', 'setPositionState']) { shown.set(wrap[k], ts.call(proto[k])); Object.defineProperty(proto, k, { ...Object.getOwnPropertyDescriptor(proto, k), value: wrap[k] }) }
    // players that never join the page (new Audio() on Spotify, SoundCloud…): remember them when they play
    const seen = new WeakSet(), refs = new Set(), play = HTMLMediaElement.prototype.play
    const playWrap = { play() { try { if (!seen.has(this)) { seen.add(this); refs.add(new WeakRef(this)) } } catch {} return play.apply(this, arguments) } }.play
    shown.set(playWrap, ts.call(play))
    Object.defineProperty(HTMLMediaElement.prototype, 'play', { ...Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'play'), value: playWrap })
    const els = () => { const out = []; for (const r of refs) { const e = r.deref(); if (e) out.push(e); else refs.delete(r) } return out }
    const toString = { toString() { return shown.has(this) ? shown.get(this) : ts.call(this) } }.toString
    shown.set(toString, ts.call(ts))
    Object.defineProperty(Function.prototype, 'toString', { ...Object.getOwnPropertyDescriptor(Function.prototype, 'toString'), value: toString })
    Object.defineProperty(window, Symbol.for('argon.media'), { value: Object.freeze({
      has: (a) => handlers.has(a),
      act: (a, extra) => { const f = handlers.get(a); if (!f) return false; try { f({ action: a, ...(extra || {}) }); return true } catch { return false } },
      pos: () => pos && { d: pos.d, t: Math.min(pos.d, pos.t + (ms.playbackState === 'playing' ? (performance.now() - pos.at) / 1000 * pos.r : 0)) },
      els,
    }) })
  })()`).catch(() => {})
}
const SCHEME = 'argon'

if (location.protocol === SCHEME + ':') {
  contextBridge.exposeInMainWorld('argon', {
    call: (cmd, ...args) => ipcRenderer.invoke('page', cmd, ...args),
    onTheme: (fn) => ipcRenderer.on('theme', (e, t) => fn(t)),
  })
}

// ─────────────────────────────────────────────────────────────
//  Two-finger trackpad swipe → back / forward (like Chrome).
//  Runs in the isolated preload world: the page can't see or touch it.
// ─────────────────────────────────────────────────────────────
const THRESHOLD = 150 // px of horizontal travel to trigger
let acc = 0, last = 0, fired = false, scrollerAhead = null
let ui = null, arrow = null

function canScrollX(el, dx) {
  for (; el && el.nodeType === 1; el = el.parentElement) {
    if (el.scrollWidth <= el.clientWidth + 1) continue
    const ox = getComputedStyle(el).overflowX
    if (!(ox === 'auto' || ox === 'scroll' || el === document.scrollingElement)) continue
    if (dx < 0 && el.scrollLeft > 0) return true
    if (dx > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1) return true
  }
  const se = document.scrollingElement
  if (se && se.scrollWidth > se.clientWidth + 1) {
    if (dx < 0 && se.scrollLeft > 0) return true
    if (dx > 0 && se.scrollLeft + se.clientWidth < se.scrollWidth - 1) return true
  }
  return false
}

// look of the arrow – sent by the browser so it matches the chosen theme
let look = { bg: '#f2f1ec', fg: '#0a0a0a', accent: '#6b2bff', accentFg: '#ffffff', radius: '0px', border: '2px', font: '-apple-system, sans-serif', shadow: 'none' }
ipcRenderer.on('argon-gesture-style', (e, s) => { if (s && typeof s === 'object') look = { ...look, ...s } })

function indicator(progress, dir, done) {
  if (!ui) {
    ui = document.createElement('div')
    const root = ui.attachShadow({ mode: 'closed' })
    arrow = document.createElement('div')
    arrow.style.cssText = 'position:fixed;top:50%;width:44px;height:44px;margin-top:-22px;z-index:2147483647;' +
      'display:grid;place-items:center;pointer-events:none;box-sizing:border-box;' +
      'transition:opacity .15s, background-color .15s, color .15s, transform .15s;'
    root.appendChild(arrow)
  }
  arrow.style.font = `700 22px/1 ${look.font}`
  arrow.style.borderRadius = look.radius
  arrow.style.border = `${look.border} solid ${look.bg}`
  arrow.style.boxShadow = look.shadow
  if (!ui.isConnected) document.documentElement.appendChild(ui)
  const p = Math.min(1, progress)
  arrow.textContent = dir === 'back' ? '←' : '→'
  arrow.style.left = dir === 'back' ? `${-44 + p * 64}px` : ''
  arrow.style.right = dir === 'forward' ? `${-44 + p * 64}px` : ''
  arrow.style.opacity = String(0.35 + p * 0.65)
  const hot = p >= 1 || done
  arrow.style.background = hot ? look.accent : look.fg
  arrow.style.color = hot ? look.accentFg : look.bg
  arrow.style.borderColor = hot ? look.accent : look.bg
  arrow.style.transform = hot ? 'scale(1.08)' : 'scale(1)'
}
function hideIndicator() { if (ui?.isConnected) ui.remove() }

window.addEventListener('wheel', (e) => {
  if (e.ctrlKey || e.defaultPrevented) return // pinch-zoom or the page handled it
  if (e.timeStamp - last > 250) { acc = 0; fired = false; scrollerAhead = null; hideIndicator() }
  last = e.timeStamp
  if (fired) return
  const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.5
  if (!horizontal) { if (Math.abs(acc) < 20) { acc = 0; hideIndicator() } return }
  if (scrollerAhead === null) scrollerAhead = canScrollX(e.target, e.deltaX)
  if (scrollerAhead) return // let carousels / wide tables scroll first
  acc += e.deltaX
  const dir = acc < 0 ? 'back' : 'forward'
  indicator(Math.abs(acc) / THRESHOLD, dir)
  if (Math.abs(acc) >= THRESHOLD) {
    fired = true
    indicator(1, dir, true)
    ipcRenderer.send('tab-gesture', dir)
    setTimeout(hideIndicator, 220)
  }
}, { passive: true })
