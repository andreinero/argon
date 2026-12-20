// Making Argon the default browser (the welcome tour asks).
// macOS shows its own "Change your default web browser?" question when an app asks for http/https.
// Windows doesn't let apps make themselves the default: Argon registers as a browser (the same
// registry entries other browsers write, for this user only) and opens Settings › Default apps on
// Argon's page, where you click "Set default".
const { app, shell } = require('electron')
const { execFile } = require('child_process')

const NAME = 'Argon', PROG = 'ArgonURL'
const KEY = `Software\\Clients\\StartMenuInternet\\${NAME}`
const reg = (args) => new Promise((resolve) => execFile('reg', args, { windowsHide: true }, (err, out) => resolve(err ? null : String(out))))

// everything that touches the real system, in one place: automated tests swap it for a stand-in
const sys = {
  platform: process.platform,
  isPackaged: () => app.isPackaged,
  macIs: (scheme) => app.isDefaultProtocolClient(scheme),
  macSet: (scheme) => app.setAsDefaultProtocolClient(scheme),
  winChoice: async (scheme) => /ProgId\s+REG_SZ\s+(\S+)/.exec(await reg(['query', `HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\${scheme}\\UserChoice`, '/v', 'ProgId']) || '')?.[1],
  reg,
  open: (url) => shell.openExternal(url),
}

/** 'yes' · 'no' · 'unsupported' (Linux, or Argon started from source) */
async function status() {
  if (!['darwin', 'win32'].includes(sys.platform) || !sys.isPackaged()) return 'unsupported'
  if (sys.platform === 'darwin') return sys.macIs('https') && sys.macIs('http') ? 'yes' : 'no'
  return (await sys.winChoice('https')) === PROG && (await sys.winChoice('http')) === PROG ? 'yes' : 'no'
}

/** Windows: tell it that Argon is a browser and how to open links with it */
async function registerWin() {
  const exe = process.execPath
  const add = (key, name, value) => sys.reg(['add', `HKCU\\${key}`, ...(name ? ['/v', name] : ['/ve']), '/t', 'REG_SZ', '/d', value, '/f'])
  const steps = [
    [`Software\\Classes\\${PROG}`, '', 'Argon Web Page'],
    [`Software\\Classes\\${PROG}\\DefaultIcon`, '', `${exe},0`],
    [`Software\\Classes\\${PROG}\\shell\\open\\command`, '', `"${exe}" "%1"`],
    [KEY, '', NAME],
    [`${KEY}\\DefaultIcon`, '', `${exe},0`],
    [`${KEY}\\shell\\open\\command`, '', `"${exe}"`],
    [`${KEY}\\Capabilities`, 'ApplicationName', NAME],
    [`${KEY}\\Capabilities`, 'ApplicationDescription', 'A private web browser'],
    [`${KEY}\\Capabilities`, 'ApplicationIcon', `${exe},0`],
    [`${KEY}\\Capabilities\\StartMenu`, 'StartMenuInternet', NAME],
    [`${KEY}\\Capabilities\\URLAssociations`, 'http', PROG],
    [`${KEY}\\Capabilities\\URLAssociations`, 'https', PROG],
    ['Software\\RegisteredApplications', NAME, `${KEY}\\Capabilities`],
  ]
  for (const [key, name, value] of steps) if ((await add(key, name, value)) === null) return false
  return true
}

/** ask to become the default. 'asked' (macOS shows its question) · 'settings' (Windows Settings opened) · 'unsupported' · 'failed' */
async function makeDefault(settings) {
  if (!['darwin', 'win32'].includes(sys.platform) || !sys.isPackaged()) return 'unsupported'
  if (sys.platform === 'darwin') return sys.macSet('http') && sys.macSet('https') ? 'asked' : 'failed'
  if (!(await registerWin())) return 'failed'
  settings.data.winBrowserRegistered = true; settings.save()
  await sys.open(`ms-settings:defaultapps?registeredAppUser=${NAME}`)
  return 'settings'
}

/** on start (Windows): keep the registration pointing at this copy of Argon, once it was made */
function refresh(settings) {
  if (sys.platform === 'win32' && sys.isPackaged() && settings.data.winBrowserRegistered) registerWin().catch(() => {})
}

module.exports = { status, makeDefault, refresh, sys, PROG }
