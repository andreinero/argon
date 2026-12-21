# Argon

Argon is a free, open source web browser for macOS and Windows, focused on privacy and security.

- **Engine:** Chromium, through Electron. Websites and Chrome extensions work the same as in Chrome.
- **Built in:** an ad and tracker blocker, fingerprint protection, phishing and malware warnings that are checked on your computer, and a customizable home page.
- **Not included:** no account, no telemetry, no crash reports, no sync, and no Argon server.
- **License:** MIT, free of charge.
- **Version:** 0.2.1. Runs on macOS (Apple Silicon) and Windows 10/11 (x64). Windows support is newer and less tested.

## Download

- **Mac** (Apple Silicon): [Argon-Mac.zip](https://github.com/andreinero/argon/releases/latest/download/Argon-Mac.zip)
- **Windows** 10/11 (64-bit): [Argon-Windows-Setup.exe](https://github.com/andreinero/argon/releases/latest/download/Argon-Windows-Setup.exe)

Both are built by GitHub Actions straight from this repository. Neither is signed by Apple or Microsoft yet, so the first start needs one extra click, see [Install](#install). Older versions are on the [Releases page](https://github.com/andreinero/argon/releases).

## Contents

- [Download](#download)
- [What's in it](#whats-in-it)
- [What Argon connects to](#what-argon-connects-to)
- [Install](#install)
- [Updates](#updates)
- [Build it yourself](#build-it-yourself)
- [Shortcuts](#shortcuts)
- [Where your data lives](#where-your-data-lives)
- [How the code is laid out](#how-the-code-is-laid-out)
- [Limits, honestly](#limits-honestly)
- [Code signing policy](#code-signing-policy)
- [License](#license)

## What's in it

### Blocking

Ads and trackers are blocked before the request leaves your computer. Argon uses the same lists uBlock Origin does, downloaded straight from the people who maintain them:

- uBlock Origin's own filters (including the yearly sets, badware, privacy, quick fixes and resource abuse)
- EasyList and EasyPrivacy
- Peter Lowe's ad server list

That covers YouTube ads too, and the lists are refreshed once a week. The blocking itself is done by [Ghostery's adblocker engine](https://github.com/ghostery/adblocker), which supports the uBlock syntax, including cosmetic filters and scriptlets.

There are two levels. **Standard** is the default. **Strict** adds uBlock's cookie-notice and annoyance lists plus Fanboy's Cookie Monster list, so most cookie banners never show up.

The counter in the toolbar shows how many different trackers were blocked on the current page. If a page keeps retrying the same one, it still counts as one; the menu shows the number of attempts too. Click it to pause the blocker for one site, or to turn off fingerprint protection for one site if something breaks.

### Privacy

- No telemetry, analytics, crash reports, accounts or sync. There's no Argon server, so there's nowhere for your data to go.
- Third-party cookies are blocked by Chromium itself.
- Plain `http://` pages are upgraded to `https://`. If a site only works over http, Argon notices and remembers it.
- Every site gets the [Global Privacy Control](https://globalprivacycontrol.org) signal (`Sec-GPC: 1`). In some places, like California and the EU, sites are legally supposed to respect it.
- WebRTC can't leak your local IP address.
- Google's Privacy Sandbox ad APIs (Topics, Protected Audience, Attribution Reporting) are switched off.
- Argon sends a plain Chrome user agent, so you look like millions of other people.
- On Windows, Chromium would normally download spell-check dictionaries from Google. Argon turns that off.
- Private windows keep everything in memory and forget it when you close them.

### Fingerprint protection

Sites can recognise you without cookies by measuring tiny details of your computer, like how it draws a hidden image or renders a hidden sound. Argon adds a little noise to those readings (canvas, WebGL, audio):

- **A different version for every site.** Two sites can't compare notes and work out that you're the same person.
- **A new version every time you restart Argon.** A site can't recognise you across sessions either.

It also rounds your hardware details (CPU cores, memory, graphics chip) to common values, and covers iframes so a page can't get around it with a fresh frame.

You won't see any of this. Pages look exactly the same.

### Phishing and malware warnings

Before a page opens, Argon checks the address against the [malware-filter](https://gitlab.com/malware-filter) phishing list and the URLhaus malware list. On a match you get a warning page instead of the site, and you can still go on if you're sure.

The lists are downloaded once a day and the check runs on your computer. That's the big difference from Google Safe Browsing, which works by asking Google about the sites you visit.

### Chrome extensions

Open the Chrome Web Store, press "Add to Chrome", and it installs. You can pin extensions to the toolbar or hide them, and Argon shows an extension's permissions before you install it.

Extension updates are manual by default, because checking for updates tells Google which extensions you have. Press "Check for updates" in Settings › Extensions whenever you like, or turn automatic updates on.

### Import

Argon can bring over bookmarks and extensions from Chrome, Edge, Brave, Opera, Vivaldi, Arc, Firefox and Safari, from every profile it finds. That includes the bookmarks Chrome keeps for a signed-in Google account, which it stores in a separate file.

You can also import any bookmarks HTML file, the kind every browser exports.

On a Mac, the system protects other browsers' folders. If it blocks Argon, the import screen says so and opens the right privacy setting for you.

Imported bookmarks go straight onto the bookmarks bar if yours is empty. If it isn't, they go into a clearly named folder at the start of the bar.

### The home page

The new tab page is made of pieces you can add, remove, resize and drag anywhere:

- clock, a greeting that types itself out, and a search box with suggestions
- most visited sites, bookmarks, your own links, a note
- weather, a calendar, news headlines, a to-do list and a timer
- privacy stats (blocked count, data collected about you: zero)

You choose the colours, fonts, corner rounding and background image. Or pick one of the twelve ready-made home screens in Customize, like Dunes, Terminal or Night city, and change whatever you want from there. The wallpapers come with Argon. If you don't like it, Undo brings your old page back.

**Profiles** let you keep several home pages, for example one for work and one for the evening. Each has its own elements, look, notes and background. Make them in Customize and switch with the little button next to it.

With free layout, the page scales like a slide, so it looks the same at any window size.

### Mini player

When music or a video plays in a tab you're not looking at, a small player appears. It has play/pause, skip, a seek bar and volume. You can drag it to any corner or shrink it to a bubble.

It works with YouTube and most music and video streaming sites, because it uses the same Media Session information your keyboard's media keys use. You can turn off the automatic pop-up, or the player completely, in Settings.

### Translation

When a page is in a language you don't read, a translate button shows up in the address bar. Click it and the page switches to your language. Click it again for the original. You can also right-click any page and pick "Translate to …".

It all happens on your computer. Argon uses Bergamot, the translation engine inside Firefox, with Mozilla's language models, so the text of the page is never sent anywhere. The first time you translate a language, Argon downloads its model from Mozilla (20–45 MB). After that it works offline.

About 57 languages work, to and from English. Between two other languages it goes through English. Once you translate a page, links you open in that tab get translated too, and you can set a language to always be translated. Settings › Languages has the rest.

### Looks and the rest

- **Two designs**, Brutal (thick borders, hard shadows, monospace labels) and Paper (softer). Each comes in light and dark. Designs are plain CSS files, see [themes/README.md](themes/README.md) to make your own.
- **App icon picker** with eight built-in icons, or your own image. On a Mac it changes the Dock and Finder icon. On Windows it changes the taskbar, Start menu and desktop shortcut.
- **Dark mode for every site.** Sites without their own dark mode can be darkened with Chromium's built-in auto-dark, the same one behind Chrome's experimental flag. Colours, photos and emoji stay as they are.
- **Boosts** let you restyle any site: dark mode, colours, fonts, your own CSS, or "zap" elements you never want to see again. They're remembered per site.
- **Tabs** on top or vertical on the side, split view with two sites next to each other, and picture-in-picture. Drag a tab out to give it its own window, or onto another window to move it there. The page keeps running while it moves.
- **Your tabs come back** when you reopen Argon, also after a crash. Private windows are never saved, and you can switch it off.
- **Search** with Google, DuckDuckGo, Brave Search, Startpage, Mojeek, Ecosia or Bing.
- **Trackpad gestures** on a Mac: swipe to go back and forward, pinch to zoom.
- **A short welcome tour** on first launch. It sets up the look and the search engine and offers to import from your old browser.

## What Argon connects to

This is everything Argon contacts by itself. Everything else is a page you opened or an extension you installed.

| What | When |
|---|---|
| Filter lists (ublockorigin.github.io, easylist.to, pgl.yoyo.org, plus secure.fanboy.co.nz in strict mode) | first launch, then weekly |
| Phishing and malware lists (malware-filter.gitlab.io) | first launch, then daily |
| Update check (registry.npmjs.org) | weekly |
| Search suggestions (your search engine) | while you type, never in private windows |
| Bookmark icons (each bookmarked site directly) | once per site |
| Weather (open-meteo.com) and news (the feed you picked) | only if you add those widgets |
| Chrome Web Store | only when you install or update an extension |
| Translation language files (Mozilla: firefox.settings.services.mozilla.com, firefox-settings-attachments.cdn.mozilla.net) | only when you translate a page, once per language |

None of these requests contain anything about you, and none send cookies. Every one of them can be turned off. [PRIVACY.md](PRIVACY.md) has the details, including exactly what each one sends.

## Install

**Mac:** [download Argon-Mac.zip](https://github.com/andreinero/argon/releases/latest/download/Argon-Mac.zip), open it, and drag Argon into Applications. The first time you open it, macOS says it can't check Argon for malicious software, because Argon isn't signed with an Apple developer account. Click Done, then go to System Settings › Privacy & Security, scroll down and click "Open Anyway". You only do this once.

**Windows:** [download Argon-Windows-Setup.exe](https://github.com/andreinero/argon/releases/latest/download/Argon-Windows-Setup.exe) and run it. Until it's code signed, Windows SmartScreen may warn about an unknown publisher. Click "More info", then "Run anyway".

To update, download the new version and install it over the old one. Your bookmarks, history and settings stay, because they're kept in your user folder, not inside the app. You can also build Argon yourself (see below, it takes a few minutes).

## Updates

Chromium gets security fixes every week or two. Argon gets them by moving to a newer Electron, which ships the newer Chromium. Once a week Argon asks npm what the newest Electron version is. That's the whole request.

**On a Mac with the source folder at `~/Argon`,** a newer version shows an Update button in the toolbar. Pressing it runs `scripts/update.sh`:
1. It downloads the new engine and rebuilds Argon.
2. It starts the new build in a throwaway profile and runs a self-test: the toolbar, loading a page, ad blocking, the phishing lists, fingerprint protection, extensions support and Chrome compatibility.

If any step fails, nothing changes. If it passes, you get "Restart to update". Then `scripts/swap.sh` swaps the new app in and keeps the previous one in `backups/`, in case you want to go back.

**On Windows, or on a Mac where you downloaded Argon,** it tells you a new engine is out, and you install the newer release. Automatic Windows updates aren't built yet.

## Build it yourself

You need [Node.js](https://nodejs.org) 20 or newer.

```sh
git clone https://github.com/andreinero/argon.git
cd argon
npm install
npm start                # run from source
```

**Mac app** (Apple Silicon):

```sh
npm run dist             # makes dist/mac-arm64/Argon.app
codesign --force --deep -s - dist/mac-arm64/Argon.app
```

Then drag `Argon.app` into Applications.

**Windows installer.** Run this on Windows, or let GitHub Actions do it with `.github/workflows/release-windows.yml`, which runs on every `v*` tag:

```sh
npm run dist:win         # makes dist/Argon-Setup-<version>.exe
```

Building the Windows installer on a Mac also works, but electron-builder's bundled NSIS is Intel-only. On Apple Silicon, point `ELECTRON_BUILDER_NSIS_DIR` at an arm64 build of NSIS.

## Shortcuts

On Windows, use Ctrl instead of ⌘ and Alt instead of ⌥.

| Keys | What it does |
|---|---|
| ⌘T, ⌘W, ⌘⇧T | new tab, close tab, reopen closed tab |
| ⌘N, ⌘⇧N | new window, new private window |
| ⌘L | address bar |
| ⌘D, ⌘⌥B | bookmark this page, bookmark manager |
| ⌘⇧B | show or hide the bookmarks bar |
| ⌘F, ⌘G, ⌘⇧G | find in page, next, previous |
| ⌘1…9, ⌃Tab, ⌃⇧Tab | switch tabs |
| ⌘[, ⌘] | back, forward |
| ⌘R, ⌘⇧R | reload, reload without cache |
| ⌘+, ⌘−, ⌘0 | zoom in, zoom out, actual size |
| ⌘⌥S | split view |
| ⌘⌥P | picture-in-picture |
| ⌘⇧M | mute or unmute the tab |
| ⌘⇧H | home page |
| ⌘Y | history |
| ⌘, | settings |

## Where your data lives

Bookmarks, history, cookies, settings and extensions stay on your computer:

- **Mac:** `~/Library/Application Support/Argon`
- **Windows:** `%APPDATA%\Argon`

Delete that folder and Argon starts from scratch. Settings › History & data can also clear things selectively.

## How the code is laid out

It's plain JavaScript with no framework and no build step for the UI. The interesting parts:

```
src/
  main.js         windows, tabs, menus, the home page widgets, the mini player, IPC
  shield.js       ad and tracker blocking (filter lists, scriptlets, https upgrade)
  fingerprint.js  canvas, WebGL, audio and hardware fingerprint protection
  guard.js        phishing and malware lists, the warning page logic
  privacy.js      session hardening: headers, permissions, WebRTC, Google sign-in
  importer.js     reads bookmarks and extensions from other browsers
  updater.js      the weekly engine check and the Mac update flow
  homepages.js    home page profiles and their background pictures
  tabsession.js   which windows and tabs to reopen on the next start
  translate.js    page translation: runs the engine, downloads Mozilla's language files
  store.js        settings, bookmarks and history on disk, with their defaults
  preload-*.js    small scripts that run inside web pages and the browser UI
ui/               the browser itself: tab strip, toolbar, address bar, panels, mini player
pages/            internal pages: new tab, settings, history, welcome tour, warning page
themes/           the designs, one CSS file each
scripts/          update.sh (rebuild + self-test) and swap.sh (install + keep a backup)
build/            installer text shown on Windows
website/          the project's web page
```

## Limits, honestly

- **It's Electron, not a Chromium fork.** Building Chromium yourself takes about 100 GB and a day of compiling. Electron gives you the same engine for free, but its security fixes usually land a few days after Chrome's.
- **Some extension APIs don't exist in Electron.** Most popular extensions work. Ones that sign in through `chrome.identity` or use side panels may not.
- **No password manager.** Use Bitwarden, 1Password or Proton Pass as an extension.
- **Fingerprint protection doesn't cover everything.** It handles the big signals (canvas, WebGL, audio, hardware), but your screen size, installed fonts and system voices are still visible. Brave changes those inside Chromium itself, which Electron can't do.
- **Google sign-in is a workaround.** Google blocks sign-in from Electron browsers. On Google's sign-in page only, Argon presents itself as Firefox, which Google accepts. There's a second method in Settings in case that stops working. It works today, but Google could change it.
- **Translation is rougher than Google Translate.** The models are small enough to run on a laptop, so some sentences come out clumsy. Text inside frames (like embedded posts) and text in pictures isn't translated.
- **Argon doesn't make you anonymous.** Sites still see your IP address. Use a VPN or Tor for that.
- **No Linux build yet**, and no Intel Mac build. Both should be possible but haven't been tested.

## Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org).

- **Builds:** every signed Windows installer is built by GitHub Actions on GitHub-hosted machines, straight from the source code in this repository. Nothing built on a personal computer gets signed.
- **Team roles:**
  - Committers and reviewers: [@andreinero](https://github.com/andreinero)
  - Approvers (each signing request is approved by hand): [@andreinero](https://github.com/andreinero)
- **Privacy:** Argon has no telemetry and no server of its own. Every connection it makes by itself is listed in the [privacy policy](PRIVACY.md), shown during installation, and can be switched off in Settings.

## License

MIT, see [LICENSE](LICENSE). Chromium, Electron, the Ghostery adblocker engine and the filter lists have their own open source licenses. The translation engine ([bergamot-translator](https://github.com/browsermt/bergamot-translator)) and Mozilla's language models are under the Mozilla Public License 2.0. Chromium's notices ship inside the app.
