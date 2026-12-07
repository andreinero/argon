// Shared helpers for internal pages.
const call = (cmd, ...args) => window.argon.call(cmd, ...args)
const $ = (s, el = document) => el.querySelector(s)
const $$ = (s, el = document) => [...el.querySelectorAll(s)]
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) el[k] = v
    else if (k === 'class') el.className = v
    else if (k === 'text') el.textContent = v
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v)
  }
  for (const c of kids.flat()) if (c != null) el.append(c)
  return el
}
const fmt = (n) => Number(n || 0).toLocaleString()

function setTheme(t) {
  let l = document.getElementById('theme')
  if (!l) { l = h('link', { id: 'theme', rel: 'stylesheet' }); document.head.append(l) }
  l.href = `/themes/${t}.css`
}
window.argon.onTheme(setTheme)
const ready = (async () => {
  const [settings, info] = await Promise.all([call('settings.get'), call('info')])
  setTheme(settings.theme)
  document.documentElement.style.visibility = ''
  return { settings, info }
})()
