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

// ─────────────────────────────────────────────────────────────
//  Page translation. The browser asks this script which language the page is
//  in; when you choose Translate, it collects the page's text in small pieces,
//  hands them to the browser (src/translate.js translates them on this
//  computer) and writes the translations back. Only the words inside the
//  page's text nodes change – no element is added, moved or removed – so the
//  site's own scripts keep working, and "Show original" puts every word back.
// ─────────────────────────────────────────────────────────────
if (/^https?:$/.test(location.protocol)) {
  const cnt = (s, re) => (s.match(re) || []).length

  // ── which language is this page in? (checked here, nothing is sent anywhere) ──
  // common little words per language (for languages written with Latin letters)
  const WORDS = {
    en: 'the and of to is in that it for with was on are you this be have not or by from at which but they has will can an we your more their about would there been were',
    de: 'der die und das ist nicht mit ein eine den von zu sich auf für im dem des auch es werden wird sie ich wir oder aber nach bei noch wie über sind kann einen einem durch',
    fr: 'le la les et des est une un du en que qui pour dans pas sur au avec ce il sont plus par nous vous mais ou cette ses aux été être elle leur comme fait',
    es: 'el la los las de que y en del se por un una para con no es al lo como más pero sus le ya este porque esta entre cuando muy sin sobre también hay fue ha',
    pt: 'o a os as de que e do da em um uma para com não é se na no por mais dos das ao como mas foi ele ela sua seu ou quando muito já também são você está pelo pela isso',
    it: 'il di che e la un una per non sono è del della con si le da in al gli lo ma come anche più questo alla dei delle nel nella ha essere perché molto ci',
    nl: 'de het een en van is dat op te in zijn voor niet met die ook er maar om aan als bij nog worden wordt door naar dit deze kan je wij zij hebben heeft uit over',
    pl: 'i w na nie się z do to że jest o jak ale po co tak za od przez jego dla czy już są był była ich tym oraz który która które może tylko także jednak',
    cs: 'a se na v je že to s z do o jako ale by pro jsou jeho které který která také jsem není tak už byl byla po při podle jen jak mezi nebo být bude aby',
    sk: 'a sa na v je že to s z do o ako ale by pre sú jeho ktoré ktorý ktorá tiež som nie tak už bol bola po pri podľa len alebo byť bude aby ich',
    sv: 'och i att det som en på är av för med till den har de inte om ett men var jag sig från vi så kan man när år eller också efter ska skulle hade vid',
    da: 'og i at det som en på er af for med til den har de ikke om et men var jeg sig fra vi så kan man når år eller også efter skal skulle havde ved hvad nogle mig',
    nb: 'og i at det som en på er av for med til den har de ikke om et men var jeg seg fra vi så kan man når år eller også etter skal skulle hadde ved hva noen meg',
    fi: 'ja on ei se että oli hän mutta kun niin myös ovat tai jos kuin ole sen voi mitä tämä joka jo sekä nyt vain kanssa ne siitä olla hänen olen mukaan vuonna',
    et: 'ja on ei see et oli ta aga kui nii ka või mis kes ole oma selle siis veel kõik seda nad mida üle pärast ning välja sest olid',
    hu: 'a az és hogy nem is egy van meg de csak már mint ez el ki volt még azt ha vagy ezt minden kell lesz után nagyon majd pedig sem lehet',
    ro: 'și de la în a cu că nu pe o un care este din sunt mai pentru se ca al ce dar sau fost lui acest această foarte după despre prin fi',
    tr: 've bir bu da de için ile çok olarak daha gibi ne ama en var olan sonra kadar her değil ben o mi şey ki veya ancak bunu oldu ise göre',
    az: 'və bir bu da də üçün ilə çox olaraq daha kimi nə amma ən var olan sonra qədər hər deyil mən o ki lakin bunu oldu isə görə edir olunur',
    id: 'yang dan di ini itu dengan untuk tidak dari dalam akan pada juga ke karena ada bisa oleh sudah saya kami mereka atau adalah setelah tersebut lebih dapat saat hanya',
    ms: 'yang dan di ini itu dengan untuk tidak dari dalam akan pada juga ke kerana ada boleh oleh sudah saya kami mereka atau adalah selepas tersebut lebih dapat ialah hanya sahaja telah bagi',
    tl: 'ang ng sa na mga at ay si ni ko mo ito hindi para kung may siya ako kami sila lang din rin pa po nang kanyang kanila dito',
    vi: 'và của là có không được cho các những này một với trong người đã để khi từ cũng như đến nhiều sẽ',
    ca: 'el la els les de que i a en del es per un una amb no és al com més però seu seva o aquest aquesta molt també quan ha han dels pel sobre',
    gl: 'o a os as de que e en do da un unha para con non é se na no por máis dos das ao como pero foi el ela súa seu ou cando moi xa tamén son polo pola isto',
    eu: 'eta da ez du bat ere dira zen dute baina edo hau hori beste egin behar izan dago gure bere oso baino ditu ziren nahi dela duen zuen',
    sq: 'dhe të në një për me që nga është i e se nuk do ka si më por ose edhe janë ishte kjo ky tij saj pas mund',
    is: 'og að í á sem er til það um við með ekki en var af fyrir hann hún eru þessi þetta eða frá hafa þegar eftir þá mjög verið',
    af: 'die en van is in het wat op te vir nie met om sy dat word ook hulle aan as ek was uit deur maar by kan sal hy ons jy daar hierdie',
    lv: 'un ir ar par no uz kas ka bet to tas arī vai kā šo pie lai nav bija viņš viņa tikai pēc jau ļoti tā tiek var kur',
    lt: 'ir kad į su kaip tai bet iš ar jo yra buvo nuo taip už apie prie tik dar jis ji savo nes kuris kurie jau labai po tačiau',
    sl: 'in je da se na v za so z ki pa ne s to tudi ali kot bi po pri iz še bo lahko bil bila ter samo vendar zelo kaj saj',
    hr: 'i je u na se da za su s od a koji kao iz ne to što ali ili bi će sam bio bila biti nije prema nakon može također samo već tisuća vrijeme',
    bs: 'i je u na se da za su s od a koji kao iz ne to šta ali ili bi će sam bio bila biti nije prema nakon može također samo već kako gdje vrijeme',
    sr: 'i je u na se da za su s od a koji kao iz ne to šta ali ili bi će sam bio bila biti nije prema posle može takođe samo već kako gde vreme',
  }
  const WORD_LANGS = new Map()
  for (const [l, list] of Object.entries(WORDS)) for (const w of new Set(list.split(' '))) WORD_LANGS.set(w, [...(WORD_LANGS.get(w) || []), l])
  const LETTERS = [ // letters only one language uses much
    ['vi', /[ạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹđ]/g], ['az', /ə/g], ['is', /[þð]/g], ['ro', /[șț]/g],
    ['pl', /[łśźż]/g], ['cs', /[řů]/g], ['sk', /[ľĺŕ]/g], ['hu', /[őű]/g], ['lv', /[ļķņ]/g], ['lt', /[ėįų]/g], ['tr', /ı/g],
  ]
  const SIMP = /[们这个来说时会国学对为开关东长门问间发经与从现实点电体还机动进种业当过后样头号车书见话让认语请钱买卖网页]/g
  const TRAD = /[們這個來說時會國學對為開關東長門問間發經與從現實點電體還機動進種業當過後樣頭號車書見話讓認語請錢買賣網頁]/g

  const htmlLang = () => {
    const tag = (document.documentElement.getAttribute('lang') || '').trim().replace(/_/g, '-').split('-')
    const p = tag[0].toLowerCase()
    if (p === 'zh') return tag.slice(1).some((s) => /^(hant|tw|hk|mo)$/i.test(s)) ? 'zh-Hant' : 'zh-Hans'
    return { no: 'nb', nn: 'nb', iw: 'he', in: 'id', fil: 'tl' }[p] || p || null
  }
  function scripts(s) {
    const c = { latn: 0, cyrl: 0, arab: 0, hebr: 0, grek: 0, thai: 0, deva: 0, beng: 0, gujr: 0, taml: 0, telu: 0, knda: 0, mlym: 0, hang: 0, kana: 0, hani: 0, other: 0 }
    let total = 0
    for (const ch of s) {
      const p = ch.codePointAt(0)
      if (p < 0x41) continue
      let k = null
      if ((p >= 0x41 && p <= 0x5a) || (p >= 0x61 && p <= 0x7a) || (p >= 0xc0 && p <= 0x24f && p !== 0xd7 && p !== 0xf7) || (p >= 0x1e00 && p <= 0x1eff)) k = 'latn'
      else if (p >= 0x400 && p <= 0x4ff) k = 'cyrl'
      else if (p >= 0x370 && p <= 0x3ff) k = 'grek'
      else if (p >= 0x590 && p <= 0x5ff) k = 'hebr'
      else if ((p >= 0x600 && p <= 0x6ff) || (p >= 0x750 && p <= 0x77f) || (p >= 0xfb50 && p <= 0xfefe)) k = 'arab'
      else if (p >= 0x900 && p <= 0x97f) k = 'deva'
      else if (p >= 0x980 && p <= 0x9ff) k = 'beng'
      else if (p >= 0xa80 && p <= 0xaff) k = 'gujr'
      else if (p >= 0xb80 && p <= 0xbff) k = 'taml'
      else if (p >= 0xc00 && p <= 0xc7f) k = 'telu'
      else if (p >= 0xc80 && p <= 0xcff) k = 'knda'
      else if (p >= 0xd00 && p <= 0xd7f) k = 'mlym'
      else if (p >= 0xe00 && p <= 0xe7f) k = 'thai'
      else if ((p >= 0xac00 && p <= 0xd7af) || (p >= 0x1100 && p <= 0x11ff) || (p >= 0x3130 && p <= 0x318f)) k = 'hang'
      else if (p >= 0x3040 && p <= 0x30ff) k = 'kana'
      else if ((p >= 0x4e00 && p <= 0x9fff) || (p >= 0x3400 && p <= 0x4dbf)) k = 'hani'
      else if (/\p{L}/u.test(ch)) k = 'other'
      if (k) { c[k]++; total++ }
    }
    return { c, total }
  }
  function latin(text, hint) {
    const words = (text.toLowerCase().match(/[\p{L}’'-]+/gu) || []).slice(0, 800)
    if (words.length < 8) return { lang: hint, sure: false }
    const score = {}
    for (const w of words) { const ls = WORD_LANGS.get(w); if (ls) for (const l of ls) score[l] = (score[l] || 0) + 1 / ls.length }
    for (const [l, re] of LETTERS) { const n = cnt(text, re); if (n) score[l] = (score[l] || 0) + Math.min(n, words.length) * 0.3 }
    const ranked = Object.entries(score).sort((a, b) => b[1] - a[1])
    if (!ranked.length) return { lang: hint, sure: false }
    const [best, s1] = ranked[0], s2 = ranked[1] ? ranked[1][1] : 0
    const rate = s1 / words.length
    if (rate < 0.04) return { lang: hint, sure: false } // no telling from the words: trust the page
    const sure = rate > 0.08 && s1 > s2 * 1.5
    // close calls (Danish/Norwegian, Croatian/Bosnian/Serbian…): the page's own lang= decides
    if (!sure && hint && ranked.some(([l, s]) => l === hint && s >= s1 * 0.6)) return { lang: hint, sure: false }
    return { lang: best, sure }
  }
  function detect(text, hint) {
    const { c, total } = scripts(text)
    if (total < 30) return { lang: hint, sure: false }
    const cjk = c.hani + c.kana + c.hang
    if (cjk > total * 0.3) {
      if (c.kana > (c.hani + c.kana) * 0.05 && c.kana >= c.hang) return { lang: 'ja', sure: true }
      if (c.hang > c.hani) return { lang: 'ko', sure: true }
      const t = cnt(text, TRAD), s = cnt(text, SIMP)
      return { lang: t > s ? 'zh-Hant' : s > t ? 'zh-Hans' : hint === 'zh-Hant' ? 'zh-Hant' : 'zh-Hans', sure: true }
    }
    const top = Object.entries(c).sort((a, b) => b[1] - a[1])[0][0]
    const one = (lang) => ({ lang, sure: true })
    switch (top) {
      case 'latn': return latin(text, hint)
      case 'cyrl': {
        const n = c.cyrl
        if (cnt(text, /[ђћџљњјЂЋЏЉЊЈ]/g) > n * 0.005) return one('sr')
        if (cnt(text, /[ўЎ]/g) > n * 0.003) return one('be')
        if (cnt(text, /[іїєґІЇЄҐ]/g) > n * 0.01) return one('uk')
        if (cnt(text, /[ыэЫЭ]/g) < n * 0.002 && cnt(text, /[ъЪ]/g) > n * 0.008) return one('bg')
        return one('ru')
      }
      case 'arab': {
        const n = c.arab
        if (cnt(text, /[ٹڈڑںے]/g) > n * 0.01) return one('ur')
        if (cnt(text, /[ېۆۇۈۋ]/g) > n * 0.01) return one('ug')
        if (cnt(text, /[پچژگیک]/g) > n * 0.02) return one('fa')
        return one('ar')
      }
      case 'deva': return one(cnt(text, /आहे|आणि|च्या|ळ/g) > cnt(text, /है|और|के /g) ? 'mr' : 'hi')
      case 'hebr': return one('he')
      case 'grek': return one('el')
      case 'thai': return one('th')
      case 'beng': return one('bn')
      case 'gujr': return one('gu')
      case 'taml': return one('ta')
      case 'telu': return one('te')
      case 'knda': return one('kn')
      case 'mlym': return one('ml')
      default: return { lang: null, sure: false } // a script none of the models reads
    }
  }
  const NO_SAMPLE = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'CODE', 'PRE', 'TEXTAREA'])
  // visible text in the page's own language: hidden menus (like Wikipedia's list of 300
  // language names) and parts marked lang="…" as another language would only confuse it
  function sample(max = 4000) {
    const page = (htmlLang() || '').slice(0, 2)
    const seen = new Map()
    const ok = (el) => {
      if (!el || NO_SAMPLE.has(el.tagName)) return false
      if (seen.has(el)) return seen.get(el)
      const l = el.closest('[lang]')
      let v = !(page && l && l !== document.documentElement && !l.getAttribute('lang').toLowerCase().startsWith(page))
      if (v && el.checkVisibility) v = el.checkVisibility()
      seen.set(el, v)
      return v
    }
    const fromParagraphs = (root) => {
      let s = ''
      for (const p of root.querySelectorAll('p')) { if (s.length >= max) break; if (ok(p)) s += p.textContent + ' ' }
      return s
    }
    const fromText = (root) => {
      let s = ''
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      while (s.length < max && w.nextNode()) { const d = w.currentNode.data; if (/\p{L}/u.test(d) && ok(w.currentNode.parentElement)) s += d + ' ' }
      return s
    }
    const main = document.querySelector('main, article, [role="main"]') || document.body
    if (!main) return document.title
    let s = fromParagraphs(main)
    if (s.length < 400) s += fromText(main)
    if (s.length < 400 && main !== document.body) s += fromText(document.body)
    return (document.title + '. ' + s).replace(/\s+/g, ' ').slice(0, max + 200)
  }
  let reported = ''
  function reportLang(force) {
    if (!document.body || on) return // a translated page would look like it's in your language
    const text = sample()
    const r = detect(text, htmlLang())
    const key = `${r.lang}|${r.sure}`
    if (key === reported && !force) return
    reported = key
    ipcRenderer.send('argon-translate-page', 'lang', { lang: r.lang, sure: r.sure, chars: text.length })
  }
  addEventListener('DOMContentLoaded', () => setTimeout(reportLang, 200))
  addEventListener('load', () => { setTimeout(reportLang, 1200); setTimeout(reportLang, 4000) }) // pages that fill in late

  // ── translating ──
  const HIDDEN = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'TITLE', 'META', 'LINK'])
  // kept exactly as they are; inside a sentence they're a placeholder
  const KEEP = new Set(['CODE', 'KBD', 'SAMP', 'VAR', 'PRE', 'SVG', 'MATH', 'IMG', 'PICTURE', 'VIDEO', 'AUDIO', 'CANVAS', 'IFRAME', 'OBJECT', 'EMBED',
    'INPUT', 'SELECT', 'TEXTAREA', 'BR', 'WBR', 'HR', 'RUBY', 'OPTION', 'DATALIST', 'METER', 'PROGRESS'])
  const KEEP_BLOCK = new Set(['PRE', 'HR', 'VIDEO', 'AUDIO', 'CANVAS', 'IFRAME', 'OBJECT', 'EMBED'])
  const INLINE = new Set(['A', 'ABBR', 'B', 'BDI', 'BDO', 'CITE', 'DATA', 'DFN', 'EM', 'FONT', 'I', 'LABEL', 'MARK', 'Q', 'S', 'SMALL', 'SPAN',
    'STRONG', 'SUB', 'SUP', 'TIME', 'U', 'BIG', 'TT', 'STRIKE', 'DEL', 'INS', 'NOBR', 'ACRONYM', 'OUTPUT'])
  const HTML_NS = 'http://www.w3.org/1999/xhtml'
  const hasWords = (s) => /\p{L}/u.test(s)
  const esc = (s) => s.replace(/[&<>]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'))
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
  const unesc = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1); try { return String.fromCodePoint(n) } catch { return m } }
    return ENT[e.toLowerCase()] ?? m
  })

  let on = false, gen = -1, from = ''
  let orig = new Map() // text node → the page's own words
  let mine = new WeakMap() // text node → the words we wrote there
  let attrs = [] // [element, attribute, original, ours]
  let attrMine = new WeakMap() // element → { attribute: our words }
  let queued = new WeakSet()
  let tries = new WeakMap()

  function kindOf(el, memo) {
    const tag = el.tagName
    if (HIDDEN.has(tag)) return 'hidden'
    if (el.namespaceURI !== HTML_NS || KEEP.has(tag) || el.getAttribute('translate') === 'no' || el.classList.contains('notranslate') || el.isContentEditable) {
      return KEEP_BLOCK.has(tag) || !(INLINE.has(tag) || KEEP.has(tag)) ? 'keep-block' : 'keep'
    }
    if (!INLINE.has(tag)) return 'block'
    let k = memo.get(el)
    if (k) return k
    k = 'inline'
    for (const c of el.children) { const ck = kindOf(c, memo); if (ck === 'block' || ck === 'keep-block') { k = 'block'; break } }
    // numbers, footnote marks, icons, and words marked as another language (lang="…") stay as they are
    if (k === 'inline') {
      const l = el.getAttribute('lang')
      if (!hasWords(el.textContent) || (l && from && !l.toLowerCase().startsWith(from.slice(0, 2).toLowerCase()))) k = 'keep'
    }
    memo.set(el, k)
    return k
  }
  const srcOf = (n) => (mine.get(n) === n.data && orig.has(n) ? orig.get(n) : n.data)

  // a run of text and inline elements → one HTML snippet for the translator, plus the
  // page's text spots in reading order (each owned by the element it sits in, -1 = the block)
  function makeUnit(parent, nodes, memo) {
    const els = [], texts = [], seq = []
    let open = false
    const walk = (list, owner) => {
      let s = ''
      for (const n of list) {
        if (n.nodeType === 3) {
          if (open && seq[seq.length - 1].owner === owner) seq[seq.length - 1].nodes.push(n)
          else { seq.push({ owner, nodes: [n] }); open = true }
          texts.push([n, n.data]); s += esc(srcOf(n))
        } else if (n.nodeType === 1) {
          const k = kindOf(n, memo)
          if (k === 'hidden') continue
          const id = els.push(n) - 1
          open = false
          s += k === 'inline' ? `<span data-k="${id}">${walk(n.childNodes, id)}</span>` : `<img data-k="${id}">`
          open = false
        }
      }
      return s
    }
    const html = walk(nodes, -1).replace(/[ \t\n\r\f]+/g, ' ').trim()
    return { seq, els, texts, html, anchor: parent.nodeType === 1 ? parent : parent.host }
  }
  function collect(root, units, memo) {
    let run = []
    const flush = () => {
      if (run.length && run.some((n) => hasWords(n.textContent))) { const u = makeUnit(root, run, memo); if (u.texts.some(([t]) => hasWords(t.data))) units.push(u) }
      run = []
    }
    for (const n of root.childNodes) {
      if (n.nodeType === 3) { run.push(n); continue }
      if (n.nodeType !== 1) continue
      const k = kindOf(n, memo)
      if (k === 'hidden') continue
      if (k === 'inline' || k === 'keep') { run.push(n); continue }
      flush()
      if (k === 'block') collect(n, units, memo)
      if (n.shadowRoot && k === 'block') { if (on) observer.observe(n.shadowRoot, WATCH); collect(n.shadowRoot, units, memo) }
    }
    flush()
  }
  function collectAttrs(root, units) {
    if (!root.querySelectorAll) return
    for (const el of root.querySelectorAll('[placeholder], [title], input[type=submit][value], input[type=button][value], input[type=reset][value]')) {
      if (el.closest('[translate=no], .notranslate, code, pre')) continue
      for (const a of ['placeholder', 'title', 'value']) {
        if (a === 'value' && el.tagName !== 'INPUT') continue
        const v = el.getAttribute(a)
        if (!v || v.length > 300 || !hasWords(v) || attrMine.get(el)?.[a] === v) continue
        units.push({ attr: [el, a, v], html: esc(v), anchor: el })
      }
    }
  }

  // the translator's answer: text, <span data-k=N>…</span> and <img data-k=N>
  function parse(html) {
    const top = { k: null, tag: '', parts: [] }
    const stack = [top]
    const re = /<(\/?)([a-zA-Z][\w-]*)([^>]*)>|([^<]+)/g
    let m
    while ((m = re.exec(html))) {
      const cur = stack[stack.length - 1]
      if (m[4] != null) { cur.parts.push(unesc(m[4])); continue }
      const tag = m[2].toLowerCase()
      if (m[1]) { const i = stack.map((x) => x.tag).lastIndexOf(tag); if (i > 0) stack.length = i; continue }
      const k = /data-k="?(\d+)/.exec(m[3])
      const node = { k: k ? +k[1] : null, tag, parts: [] }
      cur.parts.push(node)
      if (tag !== 'img' && tag !== 'br' && !m[3].endsWith('/')) stack.push(node)
    }
    return top
  }
  const textOf = (node) => node.parts.map((p) => (typeof p === 'string' ? p : textOf(p))).join('')

  function write(t, v, skip) {
    if (skip.has(t)) return // the page changed it while we were translating; it gets its own turn
    if (!(mine.get(t) === t.data && orig.has(t))) orig.set(t, t.data)
    mine.set(t, v)
    tries.set(t, (tries.get(t) || 0) + 1)
    if (t.data !== v) t.data = v
  }
  function setSlot(nodes, text, skip) {
    if (!nodes.length) return
    const was = nodes.map(srcOf).join('')
    const words = text.replace(/\s+/g, ' ').trim()
    let value
    // a space at either end if the page or the translation had one there (words must not run together)
    const lead = (/^\s/.test(was) || /^\s/.test(text)) && !/^[.,;:!?)\]}%»”’]/.test(words) ? ' ' : ''
    const trail = /\s$/.test(was) || /\s$/.test(text) ? ' ' : ''
    if (!was.trim()) { if (!words) return; value = lead + words + trail }
    else value = words ? lead + words + trail : (/\s/.test(was) ? ' ' : '')
    nodes.forEach((t, i) => write(t, i ? '' : value, skip))
  }
  // The translator moves and sometimes repeats the tags, but its words are in the right order.
  // Match its pieces to the page's text spots in order (longest common run of owners), so
  // the sentence reads right; pieces that don't match join the nearest fitting spot.
  function align(P, O) {
    const n = P.length, m = O.length
    if (n * m > 1500000) return null
    const W = P.map((p) => (hasWords(p.text) ? 2 : 1))
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
    for (let i = 1; i <= n; i++) {
      const row = dp[i], up = dp[i - 1], o = P[i - 1].owner
      for (let j = 1; j <= m; j++) {
        let v = up[j] > row[j - 1] ? up[j] : row[j - 1]
        if (o === O[j - 1].owner && up[j - 1] + W[i - 1] > v) v = up[j - 1] + W[i - 1]
        row[j] = v
      }
    }
    const match = new Array(n).fill(-1)
    for (let i = n, j = m; i > 0 && j > 0;) {
      if (P[i - 1].owner === O[j - 1].owner && dp[i][j] === dp[i - 1][j - 1] + W[i - 1]) { match[--i] = --j }
      else if (dp[i - 1][j] >= dp[i][j - 1]) i--
      else j--
    }
    return match
  }
  function apply(u, out) {
    if (u.attr) {
      const [el, a, v] = u.attr
      if (el.getAttribute(a) !== v) return
      const t = textOf(parse(out)).replace(/\s+/g, ' ').trim()
      if (!t) return
      attrs.push([el, a, v, t]); el.setAttribute(a, t)
      attrMine.set(el, { ...attrMine.get(el), [a]: t })
      return
    }
    // the translation as pieces of text, each with the element it's inside
    const P = []
    const own = (node, owner) => { for (const p of node.parts) { if (typeof p === 'string') { if (p) P.push({ owner, text: p }) } else own(p, p.k != null && p.tag === 'span' && p.k < u.els.length ? p.k : owner) } }
    own(parse(out), -1)
    const O = u.seq, m = O.length
    if (!m) return
    const fill = O.map(() => '')
    const match = align(P, O)
    if (!match) fill[Math.max(0, O.findIndex((o) => o.nodes.some((t) => hasWords(srcOf(t)))))] = P.map((p) => p.text).join('')
    else {
      const next = new Array(P.length)
      for (let i = P.length - 1, nx = m - 1; i >= 0; i--) { if (match[i] >= 0) nx = match[i]; next[i] = nx }
      let lo = 0
      P.forEach((p, i) => {
        let j = match[i]
        if (j < 0) { // same element first, then the block's own text, then wherever we are
          for (let q = lo; q <= next[i] && j < 0; q++) if (O[q].owner === p.owner) j = q
          for (let q = lo; q <= next[i] && j < 0; q++) if (O[q].owner === -1) j = q
          if (j < 0) j = lo
        }
        fill[j] += p.text
        lo = j
      })
    }
    const skip = new Set(u.texts.filter(([t, d]) => t.data !== d).map(([t]) => t))
    O.forEach((o, j) => setSlot(o.nodes, fill[j], skip))
  }

  const fresh = (u) => (u.attr ? true : u.texts.some(([t]) => hasWords(t.data) && mine.get(t) !== t.data && !queued.has(t) && (tries.get(t) || 0) < 4))
  let total = 0, done = 0, busy = 0
  const tell = (...a) => ipcRenderer.send('argon-translate-page', ...a)
  async function run(units, g) {
    for (const u of units) if (u.texts) for (const [t] of u.texts) queued.add(t)
    total += units.length
    busy++
    tell('progress', g, done, total)
    // what's on screen first; again whenever you scroll
    let sortedAt = null
    const queue = units.slice()
    try {
      while (queue.length && g === gen) {
        if (sortedAt !== scrollY) {
          sortedAt = scrollY
          // hidden things (closed menus, language lists…) have no size: they go last
          const vh = innerHeight, near = [], far = [], hidden = []
          for (const u of queue) {
            const r = u.anchor.isConnected ? u.anchor.getBoundingClientRect() : null
            if (!r || (!r.width && !r.height)) hidden.push(u)
            else if (r.bottom > -vh * 0.3 && r.top < vh * 1.3) near.push(u)
            else far.push(u)
          }
          queue.length = 0
          queue.push(...near, ...far, ...hidden)
        }
        const batch = []
        let size = 0
        while (queue.length && batch.length < 40 && (size < 3000 || !batch.length)) { const u = queue.shift(); batch.push(u); size += u.html.length }
        let out
        try { out = await ipcRenderer.invoke('argon-translate-run', g, batch.map((u) => u.html)) } catch (e) { if (g === gen) tell('error', g, String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); return }
        if (g !== gen) return
        batch.forEach((u, i) => { try { if (typeof out[i] === 'string') apply(u, out[i]) } catch (e) { console.debug('[argon translate]', e) } })
        for (const u of batch) if (u.texts) for (const [t] of u.texts) queued.delete(t)
        done += batch.length
        tell('progress', g, done, total)
      }
    } finally {
      if (g === gen && !--busy) tell('done', g, done, total)
    }
  }

  // pages that add or change text later (infinite scroll, new comments, app pages)
  const WATCH = { childList: true, subtree: true, characterData: true }
  const dirty = new Set()
  let rescanT = null
  // changes inside editors, code and the like are never translated: don't even look
  const QUIET = 'script, style, noscript, template, code, pre, textarea, svg, math, [translate="no"], .notranslate'
  const quiet = (n) => { const el = n.nodeType === 1 ? n : n.parentElement; return !el || el.isContentEditable || !!el.closest(QUIET) }
  const observer = new MutationObserver((recs) => {
    if (!on) return
    for (const r of recs) {
      if (quiet(r.target)) continue
      if (r.type === 'characterData') {
        const t = r.target
        if (mine.get(t) === t.data) continue // our own writing
        orig.delete(t) // the page wrote new words: those are its original now
        dirty.add(t.parentNode)
      } else for (const n of r.addedNodes) dirty.add(n.nodeType === 3 ? n.parentNode : n)
    }
    if (dirty.size && !rescanT) rescanT = setTimeout(rescan, 350)
  })
  function blocked(el, memo) {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) { const k = kindOf(e, memo); if (k === 'hidden' || k === 'keep' || k === 'keep-block') return true }
    return false
  }
  function rescan() {
    rescanT = null
    if (!on) return dirty.clear()
    const memo = new Map(), units = [], roots = new Set()
    for (const n of dirty) {
      let el = n
      if (!el || !el.isConnected) continue
      while (el && el.nodeType === 1 && kindOf(el, memo) !== 'block' && el.parentNode) el = el.parentNode // up to the nearest block
      if (el) roots.add(el)
    }
    dirty.clear()
    const list = [...roots]
    for (const el of list) {
      if (list.length < 300 && list.some((o) => o !== el && o.contains && o.contains(el))) continue
      if (el.nodeType === 1 && blocked(el, memo)) continue
      collect(el, units, memo)
      collectAttrs(el, units)
    }
    const todo = units.filter(fresh)
    if (todo.length) run(todo, gen)
  }

  function start(lang, to, g) {
    if (on) restore()
    on = true; gen = g; from = String(lang || ''); total = 0; done = 0; busy = 0
    const memo = new Map(), units = []
    if (!document.body) return tell('done', g, 0, 0)
    observer.observe(document.body, WATCH)
    collect(document.body, units, memo)
    collectAttrs(document.body, units)
    run(units, g)
  }
  function restore() {
    on = false; gen = -1
    observer.disconnect()
    clearTimeout(rescanT); rescanT = null; dirty.clear()
    for (const [t, d] of orig) if (mine.get(t) === t.data) t.data = d
    for (const [el, a, v, t] of attrs) if (el.getAttribute(a) === t) el.setAttribute(a, v)
    orig = new Map(); mine = new WeakMap(); attrs = []; attrMine = new WeakMap(); queued = new WeakSet(); tries = new WeakMap()
  }

  ipcRenderer.on('argon-translate', (e, cmd, a) => {
    if (cmd === 'detect') reportLang(true)
    else if (cmd === 'start' && a && typeof a.gen === 'number') start(a.from, a.to, a.gen)
    else if (cmd === 'restore') restore()
  })
}
