// Omnibox suggestion list. Rendered in its own transparent view that floats
// above the web page; the omnibox in the main UI drives it.
const A = window.argon
const list = document.getElementById('list')
const setTheme = (t) => { document.getElementById('theme').href = `../themes/${t}.css` }
setTheme(new URLSearchParams(location.search).get('theme') || 'brutal')
A.on('theme', setTheme)

const LABEL = { go: 'Go', bookmark: 'Saved', history: 'Visited', search: 'Search', suggest: '' }
let typed = ''
A.on('overlay', ({ items, selected, fresh, query }) => {
  typed = (query || '').trim()
  if (fresh) { list.classList.remove('in'); void list.offsetWidth; list.classList.add('in') }
  list.replaceChildren(...items.map((it, i) => {
    const li = document.createElement('li')
    li.className = i === selected ? 'sel' : ''
    const k = Object.assign(document.createElement('span'), { className: it.type === 'suggest' ? 'k s' : 'k', textContent: LABEL[it.type] || '' })
    if (it.type === 'suggest') k.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/></svg>'
    const t = Object.assign(document.createElement('span'), { className: 't', textContent: it.title })
    if (it.type === 'suggest' && typed && it.title.toLowerCase().startsWith(typed.toLowerCase())) {
      // like Chrome: what you typed stays normal, the completion is bold
      t.replaceChildren(it.title.slice(0, typed.length), Object.assign(document.createElement('b'), { textContent: it.title.slice(typed.length) }))
    }
    li.append(k, t)
    if (it.type === 'bookmark' || it.type === 'history') {
      li.append(Object.assign(document.createElement('span'), { className: 'u', textContent: it.url.replace(/^https?:\/\/(www\.)?/, '') }))
    }
    li.onmousedown = (e) => { e.preventDefault(); A.send('overlay-pick', i) }
    return li
  }))
})
