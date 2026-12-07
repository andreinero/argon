// ─────────────────────────────────────────────────────────────
//  Privacy hardening.
//  Electron is Chromium without Google's services: no Google account,
//  sync, Safe Browsing pings, UMA metrics or crash upload. On top of that
//  we switch off the remaining background-network features and the
//  "Privacy Sandbox" ad APIs (Topics, FLEDGE, Attribution Reporting).
// ─────────────────────────────────────────────────────────────
const { dialog, BrowserWindow } = require('electron')

function applySwitches(app) {
  const cl = app.commandLine
  cl.appendSwitch('disable-features', [
    // Privacy Sandbox advertising APIs
    'BrowsingTopics', 'BrowsingTopicsXHR', 'InterestGroupStorage', 'Fledge', 'FledgeInterestGroups',
    'AdInterestGroupAPI', 'PrivacySandboxAdsAPIsOverride', 'AttributionReportingCrossAppWeb',
    'ConversionMeasurement', 'SharedStorageAPI', 'PrivateAggregationApi',
    // phoning home / background chatter
    'MediaRouter', 'DialMediaRouteProvider', 'OptimizationHints', 'OptimizationHintsFetching',
    'AutofillServerCommunication', 'NetworkTimeServiceQuerying', 'Translate',
    'SpeculationRulesPrefetchProxy', 'InterestFeedContentSuggestions', 'HappinessTrackingSurveysForDesktop',
    // UA client hints: extra identity headers only Chromium sends – less fingerprinting, and they
    // would contradict the Firefox identity used on Google's sign-in page
    'UserAgentClientHint',
  ].join(','))
  cl.appendSwitch('no-pings') // <a ping> hyperlink auditing
  cl.appendSwitch('disable-background-networking')
  cl.appendSwitch('disable-domain-reliability')
  cl.appendSwitch('disable-component-update')
  cl.appendSwitch('disable-breakpad')
  cl.appendSwitch('no-default-browser-check')
  cl.appendSwitch('no-first-run')
  // WebRTC must not reveal your local / real IP behind a VPN or proxy
  cl.appendSwitch('force-webrtc-ip-handling-policy', 'disable_non_proxied_udp')

  // A plain Chrome user agent: hides "Electron/xx" and the app name,
  // so you blend in with the crowd instead of being fingerprintable.
  ORIGINAL_UA = app.userAgentFallback // Electron's own, honest UA (used only for Google sign-in method B)
  app.userAgentFallback = cleanUA(app.userAgentFallback)
}

function cleanUA(ua) {
  return ua.replace(/\s(Electron|argon|Argon)\/\S+/g, '')
}

// Per-origin permission memory (kept locally in settings.sitePerms)
const PROMPT = new Set(['media', 'geolocation', 'notifications', 'midi', 'midiSysex', 'display-capture', 'clipboard-read', 'idle-detection', 'window-management', 'storage-access', 'top-level-storage-access'])
const ALWAYS = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock', 'keyboardLock'])
const LABEL = {
  media: 'use your camera / microphone', geolocation: 'know your location', notifications: 'show notifications',
  'display-capture': 'record your screen', 'clipboard-read': 'read your clipboard', midi: 'use MIDI devices',
  midiSysex: 'use MIDI devices', 'idle-detection': 'know when you are idle', 'window-management': 'manage windows on your screens',
  'storage-access': 'use its cookies inside other sites', 'top-level-storage-access': 'use its cookies inside other sites',
}

function hardenSession(ses, settings, { isPrivate = false } = {}) {
  ses.setUserAgent(cleanUA(ses.getUserAgent()))
  // spell-check dictionaries are normally fetched from Google's CDN (Win/Linux)
  if (process.platform !== 'darwin') {
    try { ses.setSpellCheckerDictionaryDownloadURL('https://localhost.invalid/') } catch {}
  }
  ses.setDevicePermissionHandler(() => false) // WebUSB/WebHID/Serial: off
  const perms = () => (settings.data.sitePerms ||= {})

  ses.setPermissionCheckHandler((wc, permission, origin) => {
    if (ALWAYS.has(permission)) return true
    if (!PROMPT.has(permission)) return false
    return perms()[origin]?.[permission] === true
  })

  ses.setPermissionRequestHandler(async (wc, permission, callback, details) => {
    if (ALWAYS.has(permission)) return callback(true)
    if (!PROMPT.has(permission)) return callback(false)
    let origin = ''
    try { origin = new URL(details.requestingUrl || wc.getURL()).origin } catch {}
    const remembered = perms()[origin]?.[permission]
    if (typeof remembered === 'boolean') return callback(remembered)
    const win = BrowserWindow.fromWebContents(wc) || BrowserWindow.getFocusedWindow()
    const host = origin.replace(/^https?:\/\//, '')
    const { response, checkboxChecked } = await dialog.showMessageBox(win, {
      type: 'question',
      buttons: ['Block', 'Allow'],
      defaultId: 0,
      cancelId: 0,
      message: `${host} wants to ${LABEL[permission] || permission}`,
      checkboxLabel: isPrivate ? undefined : 'Remember for this site',
      checkboxChecked: !isPrivate,
    })
    const allow = response === 1
    if (checkboxChecked && !isPrivate) {
      perms()[origin] = { ...perms()[origin], [permission]: allow }
      settings.save()
    }
    callback(allow)
  })
}

let ORIGINAL_UA = ''
module.exports = { applySwitches, hardenSession, cleanUA, originalUA: () => ORIGINAL_UA }
