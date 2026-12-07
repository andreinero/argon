// Omnibox suggestion list. Rendered in its own transparent view that floats
// above the web page; the omnibox in the main UI drives it.
const A = window.argon
const list = document.getElementById('list')
const setTheme = (t) => { document.getElementById('theme').href = `../themes/${t}.css` }
setTheme(new URLSearchParams(location.search).get('theme') || 'brutal')
A.on('theme', setTheme)

const LABEL = { go: 'Go', bookmark: 'Saved', history: 'Visited', search: 'Search' }
A.on('overlay', ({ items, selected, fresh }) => {
  if (fresh) { list.classList.remove('in'); void list.offsetWidth; list.classList.add('in') }
  list.replaceChildren(...items.map((it, i) => {
    const li = document.createElement('li')
    li.className = i === selected ? 'sel' : ''
    const k = Object.assign(document.createElement('span'), { className: 'k', textContent: LABEL[it.type] || '' })
    const t = Object.assign(document.createElement('span'), { className: 't', textContent: it.title })
    li.append(k, t)
    if (it.type === 'bookmark' || it.type === 'history') {
      li.append(Object.assign(document.createElement('span'), { className: 'u', textContent: it.url.replace(/^https?:\/\/(www\.)?/, '') }))
    }
    li.onmousedown = (e) => { e.preventDefault(); A.send('overlay-pick', i) }
    return li
  }))
})
