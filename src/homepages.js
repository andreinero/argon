// Home page profiles: several home pages side by side, each with its own elements, look and
// background picture. Kept in home.json and on this computer only.
//
//   { active: 'main', list: [{ id, name, home, undo: [home, …], fresh }] }
//
// `home` is null while a profile still shows Argon's default page. `undo` holds the pages a
// ready-made design replaced, so trying one out never costs you a page you built yourself.
// `fresh` means the design on it hasn't been touched yet, so it isn't worth keeping for undo.
const fs = require('fs')
const path = require('path')

const MAX_PROFILES = 20, MAX_UNDO = 10
const newId = () => Math.random().toString(36).slice(2, 10)
const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 40)

module.exports = function homePages({ store, settings, sanitize, dir }) {
  const d = store.data
  if (!Array.isArray(d.list) || !d.list.length) {
    // first run with profiles: the page you already had becomes the first one
    d.list = [{ id: 'main', name: 'My page', home: settings.data.home || null, undo: [] }]
    d.active = 'main'
    store.save()
  }
  const find = (id) => d.list.find((p) => p.id === id)
  const active = () => find(d.active) || d.list[0]
  const of = (id) => (id ? find(id) : active()) // an old tab may still show a profile that was deleted
  const state = () => {
    const p = active()
    // `own` = the page to take your tasks, links and city from when the next design is put on:
    // not an untouched design, or its example tasks would travel along
    return { id: p.id, name: p.name, home: p.home, own: p.fresh ? p.undo[p.undo.length - 1] || null : undefined, canUndo: p.undo.length > 0, profiles: d.list.map(({ id, name }) => ({ id, name })) }
  }

  // ── background pictures: one file per picture, shared by every page that uses it ──
  const PRE = 'home-background' // the picture from before profiles has no suffix
  const file = (key) => path.join(dir, key ? `${PRE}-${key}` : PRE)
  const picture = (home) => (home?.style?.image && !home.style.art ? home.style.bgFile || '' : null)
  function tidy() { // delete pictures no page uses any more
    const used = new Set(d.list.flatMap((p) => [p.home, ...p.undo]).map(picture).filter((k) => k !== null).map((k) => path.basename(file(k))))
    for (const f of fs.readdirSync(dir)) {
      if (!/^home-background(-[a-z0-9]+)?$/.test(f) || used.has(f)) continue
      const full = path.join(dir, f)
      try { if (Date.now() - fs.statSync(full).mtimeMs > 60e3) fs.unlinkSync(full) } catch {} // just picked: its page isn't saved yet
    }
  }

  return {
    state,
    pictureFile: (key) => file(/^[a-z0-9]+$/.test(key || '') ? key : ''),
    addPicture(buf) { const key = newId(); fs.writeFileSync(file(key), buf); return key },
    save(home, id) {
      const p = of(id)
      if (!p) return null
      const before = picture(p.home), was = JSON.stringify(p.home)
      p.home = sanitize(home)
      if (was !== JSON.stringify(p.home)) p.fresh = false
      store.save()
      if (before !== picture(p.home)) tidy()
      return p.home
    },
    // put a ready-made design on this profile; the page it replaces goes on the undo pile
    apply(home, id) {
      const p = of(id)
      if (!p) return state()
      if (!p.fresh) p.undo.push(p.home)
      while (p.undo.length > MAX_UNDO) { // make room: old tries of a design go before pages you built
        const i = p.undo.findIndex((x) => x?.design)
        p.undo.splice(Math.max(0, i), 1)
      }
      p.home = home ? sanitize(home) : null
      p.fresh = true
      store.save()
      return state()
    },
    undo(id) {
      const p = of(id)
      if (p?.undo.length) { p.home = p.undo.pop(); p.fresh = false; store.save() }
      return state()
    },
    use(id) { if (find(id)) { d.active = id; store.save() } return state() },
    add(name, copyOf) {
      if (d.list.length >= MAX_PROFILES) throw new Error(`That’s the limit: ${MAX_PROFILES} profiles.`)
      const src = copyOf && find(copyOf)
      const p = { id: newId(), name: cleanName(name) || `Page ${d.list.length + 1}`, home: src ? structuredClone(src.home) : null, undo: [] }
      d.list.push(p); d.active = p.id
      store.save()
      return state()
    },
    rename(id, name) { const p = find(id); if (p && cleanName(name)) { p.name = cleanName(name); store.save() } return state() },
    remove(id) {
      if (d.list.length < 2) throw new Error('This is your only profile.')
      const i = d.list.findIndex((p) => p.id === id)
      if (i >= 0) {
        d.list.splice(i, 1)
        if (d.active === id) d.active = d.list[Math.max(0, i - 1)].id
        store.save(); tidy()
      }
      return state()
    },
  }
}
