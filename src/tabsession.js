// Remembers which windows and tabs were open, so Argon can bring them back the next
// time it starts (Settings › History & data › "When Argon starts").
// Saved as session.json in the profile folder, like everything else on this computer only.
// What's kept per tab: its address, title and back/forward list. Never: private windows,
// or anything typed into a page.
const OK_URL = /^(https?|file|view-source|argon):/i
const MAX_BACK = 20, MAX_FORWARD = 5

/** the address to come back to: error and warning pages stand for the page they were about */
function cleanUrl(u, S) {
  if (typeof u !== 'string') return null
  if (u.startsWith(`${S}://error/`) || u.startsWith(`${S}://danger/`)) {
    try { u = new URL(u).searchParams.get('u') || '' } catch { return null }
  }
  if (u.startsWith(`${S}://welcome/`) || !OK_URL.test(u) || u.length > 8000) return null
  return u
}

/** tidy a back/forward list: drop what can't be reopened, keep `index` on the same page */
function cleanEntries(entries, index, S) {
  const out = []
  let at = -1
  entries.forEach((e, i) => {
    const url = cleanUrl(e?.url, S)
    if (url) {
      if (out.length && out[out.length - 1].url === url) out[out.length - 1].title ||= String(e.title || '').slice(0, 300)
      else out.push({ url, title: String(e.title || '').slice(0, 300) })
    }
    if (i <= index) at = out.length - 1
  })
  at = Math.max(0, at)
  const from = Math.max(0, at - MAX_BACK)
  return { entries: out.slice(from, at + 1 + MAX_FORWARD), index: at - from }
}

const num = (v) => typeof v === 'number' && Number.isFinite(v)
/** where a window was: its normal size and position, and whether it filled the screen */
function readPlace(p) {
  const b = p?.bounds
  return {
    bounds: b && [b.x, b.y, b.width, b.height].every(num) ? { x: b.x, y: b.y, width: b.width, height: b.height } : null,
    maximized: !!p?.maximized,
    fullscreen: !!p?.fullscreen,
  }
}

/** check a saved file before using it – it may be old, half-written or edited by hand */
function readSession(data, S) {
  return (Array.isArray(data?.windows) ? data.windows : []).slice(0, 20).map((w) => {
    const tabs = [], map = new Map()
    ;(Array.isArray(w?.tabs) ? w.tabs : []).slice(0, 500).forEach((t, i) => {
      const { entries, index } = cleanEntries(Array.isArray(t?.entries) ? t.entries : [], num(t?.index) ? t.index : 0, S)
      if (!entries.length) return
      map.set(i, tabs.length)
      tabs.push({ entries, index, muted: !!t.muted })
    })
    return {
      tabs,
      active: map.get(w?.active) ?? 0,
      ...readPlace(w),
      splits: (Array.isArray(w?.splits) ? w.splits : [])
        .filter((s) => map.has(s?.a) && map.has(s?.b) && s.a !== s.b)
        .map((s) => ({ a: map.get(s.a), b: map.get(s.b), ratio: num(s.ratio) ? Math.max(0.15, Math.min(0.85, s.ratio)) : 0.5, vertical: !!s.vertical })),
    }
  }).filter((w) => w.tabs.length)
}

module.exports = { cleanUrl, cleanEntries, readPlace, readSession }
