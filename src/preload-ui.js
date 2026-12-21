// Preload for the browser's own UI (tab strip / toolbar / omnibox overlay).
// Local trusted files only – never used for web pages.
const { contextBridge, ipcRenderer } = require('electron')

const params = new URLSearchParams(location.search)
const isChrome = location.pathname.endsWith('/index.html')
if (isChrome && params.get('private') !== '1') {
  // <browser-action-list> = extension buttons + popups
  try { require('electron-chrome-extensions/browser-action').injectBrowserAction() } catch (e) { console.error(e) }
}

const CHANNELS = ['state', 'focus-omnibox', 'find-result', 'find-open', 'find-step', 'find-close', 'theme', 'overlay', 'overlay-pick', 'extensions-changed', 'bookmarks', 'ext-activate', 'popover', 'open-boost', 'open-translate', 'mini', 'tab-drop']

contextBridge.exposeInMainWorld('argon', {
  send: (cmd, ...args) => ipcRenderer.send('ui', cmd, ...args),
  suggest: (text) => ipcRenderer.invoke('ui-suggest', text),
  suggestRemote: (text) => ipcRenderer.invoke('ui-suggest-remote', text),
  on: (ch, fn) => { if (CHANNELS.includes(ch)) ipcRenderer.on(ch, (e, ...args) => fn(...args)) },
  platform: process.platform,
})
