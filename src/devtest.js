// Development-only automation hook. Loaded ONLY when the ARGON_TEST env var
// points to a folder; never active in normal use or in packaged builds.
// Drop a cmd.js file in that folder → it is evaluated in the main process with
// access to `ctx`, and the result is written to out.txt.
const fs = require('fs')
const path = require('path')
const { execFile } = require('child_process')

module.exports = function devtest(ctx) {
  const dir = process.env.ARGON_TEST
  if (!dir || require('electron').app.isPackaged) return
  ctx.shot = (name = 'shot') => new Promise((resolve) => {
    const w = [...ctx.windows.values()].pop()
    const id = w.win.getMediaSourceId().split(':')[1]
    const file = path.join(dir, name + '.png')
    execFile('screencapture', ['-x', '-o', '-l' + id, file], async (err) => {
      if (!err) return resolve(file)
      // fallback: grab chrome + page straight from Chromium
      const ui = await w.win.webContents.capturePage({ x: 0, y: 0, width: w.win.getContentSize()[0], height: w.chromeH })
      fs.writeFileSync(path.join(dir, name + '-chrome.png'), ui.toPNG())
      if (w.active) fs.writeFileSync(path.join(dir, name + '-page.png'), (await w.active.wc.capturePage()).toPNG())
      resolve(name + '-chrome.png / -page.png')
    })
  })
  ctx.sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  // tests must never block on a modal dialog: log it and answer "cancel"
  const { dialog } = require('electron')
  ctx.dialogs = []
  dialog.showMessageBox = async (...a) => {
    const o = a.find((x) => x && x.message) || {}
    ctx.dialogs.push(o.message + ' | ' + (o.detail || ''))
    console.log('[test] dialog:', o.message, new Error().stack.split('\n').slice(2, 5).join(' / '))
    return { response: o.cancelId ?? 0, checkboxChecked: false }
  }
  setInterval(async () => {
    const f = path.join(dir, 'cmd.js')
    if (!fs.existsSync(f)) return
    const code = fs.readFileSync(f, 'utf8')
    fs.unlinkSync(f)
    let out
    try {
      const fn = new Function('ctx', 'require', `return (async () => { ${code} })()`)
      out = await fn(ctx, require)
    } catch (e) { out = 'ERROR ' + (e.stack || e) }
    fs.writeFileSync(path.join(dir, 'out.txt'), typeof out === 'string' ? out : JSON.stringify(out, null, 1))
  }, 250)
}
