async function draw() {
  const items = await call('history.list', $('#q').value)
  const list = $('#list')
  if (!items.length) return list.replaceChildren(h('p', { class: 'muted', text: 'Nothing here.' }))
  const out = []
  let day = ''
  for (const it of items) {
    const d = new Date(it.t)
    const label = d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    if (label !== day) { day = label; out.push(h('div', { class: 'day', text: label })) }
    let host = ''
    try { host = new URL(it.url).hostname.replace(/^www\./, '') } catch {}
    out.push(h('div', { class: 'item' },
      h('time', { text: d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) }),
      h('a', { href: it.url, text: it.title || it.url, title: it.url }),
      h('span', { class: 'host', text: host }),
      h('button', { onclick: async () => { await call('history.remove', it.url); draw() } }, '✕')))
  }
  list.replaceChildren(...out)
}
ready.then(() => {
  draw()
  let t
  $('#q').oninput = () => { clearTimeout(t); t = setTimeout(draw, 120) }
  $('#clear').onclick = async () => { await call('history.clear'); draw() }
})
