// Runs at document start in every frame (sandboxed). Fetches the
// anti-ad "scriptlets" for this page synchronously and runs them before
// any of the page's own scripts – this is what defeats YouTube-style ads,
// which must be neutralised before the site's player code reads its config.
// The same round-trip also brings fingerprint protection (see fingerprint.js).
const { ipcRenderer, webFrame } = require('electron')

if (/^https?:/.test(location.href)) {
  let r = null
  try { r = ipcRenderer.sendSync('argon-scriptlets', location.href) } catch {}
  if (r && r.fp) webFrame.executeJavaScript(`try{${r.fp.src}(${JSON.stringify(r.fp.cfg)})}catch(e){}`).catch(() => {})
  const scripts = r && r.scripts
  if (scripts && scripts.length) {
    for (const code of scripts) {
      webFrame.executeJavaScript(`try{${code}\n}catch(e){}`).catch(() => {})
    }
  }
}
