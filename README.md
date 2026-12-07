# Argon

Argon is the browser I wanted and couldn't find: Chrome's engine, an ad blocker that's just there, and nothing phoning home. It's named after element 18, the noble gas that doesn't react with anything. That felt right for a browser that's supposed to leave you alone.

It runs on Chromium (through Electron), so websites work like they do in Chrome. The design is minimal and a little brutalist, with thick borders, hard shadows and monospace labels. If that's not your thing, there's a softer theme too, and themes are just CSS files.

It's free and it will stay free.

## What's in it

**Blocking.** The uBlock Origin, EasyList and EasyPrivacy lists are built in, and they handle YouTube ads too. Strict mode also gets rid of cookie banners. Click the counter in the toolbar if you want to pause it for one site.

**Privacy.** No telemetry, no accounts, no sync, no crash reports. Third-party cookies are blocked, http links get upgraded to https, sites get a Global Privacy Control signal, and WebRTC can't leak your local IP. Address bar suggestions only come from your own history and bookmarks. [PRIVACY.md](PRIVACY.md) lists every connection Argon makes on its own. It's a short list.

**Fingerprint protection.** Sites can recognise you without cookies by measuring how your computer draws a hidden image or plays a hidden sound. Argon gives every site slightly different answers, and new ones every time you restart. Your exact chip, core count and memory get rounded to common values. You won't notice it, but a tracker can't match you across sites anymore.

**Phishing and malware warnings.** Argon checks addresses against lists of known phishing and malware sites before opening them. The lists are downloaded once a day and the check happens on your computer, so unlike Chrome's Safe Browsing, the sites you visit don't get sent to anyone.

**Chrome extensions.** "Add to Chrome" in the Chrome Web Store just works. You can hide or pin extensions in the toolbar.

**Import.** Bookmarks and extensions from Chrome, Edge, Brave, Opera, Vivaldi, Arc, Firefox and Safari, or from any exported bookmarks file.

**Other things I added because I wanted them:**
- A home page you can rearrange freely, with your own colours, fonts and background
- Vertical tabs
- Split view, two sites side by side
- Picture-in-picture
- Boosts, which let you restyle any site or zap elements you don't want to see
- Light and dark mode, plus forced dark mode for sites that don't have one
- Trackpad swipe to go back and forward, pinch to zoom

## Running it

You need Node.js and a Mac with Apple Silicon.

```sh
npm install
npm start          # run it from source
npm run dist       # build dist/mac-arm64/Argon.app
codesign --force --deep -s - dist/mac-arm64/Argon.app
```

The app is signed for your own Mac only. On someone else's Mac, macOS will complain the first time. They can right-click it and choose Open, or allow it in System Settings → Privacy & Security.

## Updates

Chromium gets security fixes every week or two, and Argon gets them by moving to a newer Electron. Argon checks once a week (it just asks npm what the newest version is). If there's a newer one, an Update button shows up in the toolbar.

Pressing it runs `scripts/update.sh`, which grabs the new engine, rebuilds Argon, and starts the new build in a throwaway profile to make sure it works. If anything fails, nothing changes. If it passes, you get a "Restart to update" button, and `scripts/swap.sh` puts it in place and keeps the old version in `backups/`.

For now this only works on a Mac that has the source folder, because it builds locally. Publishing ready-made builds for other people is on the list.

## Shortcuts

| | |
|---|---|
| ⌘T, ⌘W, ⌘⇧T | new tab, close tab, reopen closed tab |
| ⌘N, ⌘⇧N | new window, new private window |
| ⌘L | address bar |
| ⌘D | bookmark the page |
| ⌘⇧B | bookmarks bar |
| ⌘F, ⌘G | find in page |
| ⌘1…9, ⌃Tab | switch tabs |
| ⌘[, ⌘] | back, forward |
| ⌘+, ⌘−, ⌘0 | zoom |
| ⌘⌥S | split view |
| ⌘⌥P | picture-in-picture |
| ⌘Y | history |
| ⌘, | settings |

## Where things are

```
src/       the main process: windows and tabs (main.js), the blocker (shield.js),
           fingerprint protection, phishing lists (guard.js), privacy settings,
           importer, updater
ui/        the browser itself: tabs, toolbar, address bar, panels
pages/     internal pages like the new tab page, settings and history
themes/    the designs, plain CSS
scripts/   update and install scripts
```

## Things it doesn't do (yet)

- It's Electron, not a real Chromium fork. Building Chromium yourself takes about 100 GB and a day of compiling. Electron gives you the same engine for free, but it lags Chrome's security fixes by a few days.
- Some extension APIs don't exist in Electron. Most popular extensions work fine. Ones that need sign-in through `chrome.identity` or side panels might not.
- There's no password manager. Use Bitwarden, 1Password or Proton Pass as an extension.
- Fingerprint protection covers the big things (canvas, WebGL, audio, hardware), but your screen size, installed fonts and system voices are still visible. Brave handles those inside Chromium itself, which Electron can't do.
- Google blocks sign-in from Electron browsers. Argon works around that by looking like Chrome on Google's pages. It works, but Google could change that any time.
- Nothing here makes you anonymous. Sites still see your IP address. Use a VPN or Tor for that.

## License

MIT, see [LICENSE](LICENSE). Chromium, Electron and the filter lists have their own open source licenses. Chromium's notices ship inside the app.
