# Argon privacy policy

**Short version: Argon collects nothing. There is no server to collect it.**

## What Argon never does
- No analytics, telemetry, usage statistics or "anonymous" metrics
- No crash reports sent anywhere
- No accounts, no sync, no cloud
- No ads, no affiliate links, no sponsored search
- No unique ID for your install

## What stays on your computer
Bookmarks, history, cookies, site permissions, settings and extensions are stored in
`~/Library/Application Support/Argon` on a Mac and `%APPDATA%\Argon` on Windows.
Delete that folder and every trace is gone.
Argon also remembers which tabs are open (address, title and back/forward list, nothing you typed)
so it can reopen them next time. You can turn that off in Settings → History & data.
Private windows keep everything in memory only and wipe it when you close them.

## Network connections Argon makes on its own
| What | When | What's sent |
|---|---|---|
| Ad-block filter lists (ublockorigin.github.io, easylist.to, pgl.yoyo.org, and secure.fanboy.co.nz in strict mode) | first launch, then at most weekly | Nothing about you. It's a plain file download, so those sites see an IP address like any website would. |
| Phishing & malware lists (malware-filter.gitlab.io, fallback malware-filter.pages.dev) | first launch, then daily | Nothing about you. Same kind of plain file download. The addresses you visit are checked against the list **on your computer** and never sent anywhere. Can be turned off in Settings. |
| Update check (registry.npmjs.org) | at most once a week | One request asking which Electron version is newest. Nothing about you. Can be turned off in Settings → Security updates. |
| Chrome Web Store (clients2.google.com) | **only** when *you* install an extension, or press "Check for updates" | The extension ID and Chromium version, which the store needs to send the file. Automatic extension updates are **off** by default. |
| Website icons for your bookmarks | once per bookmarked site (retried after 3 days if it fails) | A normal, cookie-less request **directly to that site** for its icon, never through Google or any icon service. Can be turned off in Settings → Appearance. |
| Search suggestions (your search engine, e.g. suggestqueries.google.com) | while you type in the address bar, if **Search suggestions** is on (default) | What you've typed so far, so the engine can suggest searches. Sent **without cookies**, never from private windows, and never for things that look like web addresses. Turn it off in Settings → Search and suggestions come only from your own history and bookmarks. |
| Weather widget (geocoding-api.open-meteo.com, api.open-meteo.com) | only if it's on your home page (you add it, or pick the Aurora or Trail map home screen), then at most every 20 minutes | The **city name you typed** (or the one guessed from your computer's time zone). Never your actual location. No account, no cookies. |
| News widget (the news site you picked, e.g. tagesschau.de) | only if you add it, at most every 15 minutes | That someone downloaded its public RSS feed. No cookies. |
| Translation language files (Mozilla: firefox.settings.services.mozilla.com for the list, firefox-settings-attachments.cdn.mozilla.net for the files) | **only** when *you* translate a page: the list at most every 3 days, each language's file once | Nothing about you or the page. It's a plain file download, the same one Firefox makes. The page's text is translated **on your computer** and never sent anywhere. |

That's the complete list. Everything else Argon loads is a page you opened or an extension you installed.

## What websites see
- A plain Chrome user agent. Argon doesn't announce itself, so you blend in. The one exception is Google's sign-in page, where Argon presents itself as Firefox, because Google refuses sign-in from Electron browsers (can be turned off).
- `Sec-GPC: 1`, the Global Privacy Control "do not sell or share my data" signal (can be turned off).
- Third-party cookies are blocked natively by Chromium. Ad/tracker requests are blocked before they leave your machine.
- WebRTC can't leak your local IP address.
- Google's "Privacy Sandbox" ad APIs (Topics, FLEDGE / Protected Audience, Attribution Reporting) are disabled.

## Extensions
Extensions are third-party code that runs with the permissions you grant them.
Their own privacy policies apply. Argon shows you their permissions before installing.

## Fingerprinting
Canvas, WebGL and audio readings are changed slightly for every site and again after each restart, and your exact chip, CPU core count and memory are rounded to common values. This makes it hard for sites to recognise you without cookies. It can be turned off per site from the shield button.

## Not included (by design)
Argon doesn't use Google Safe Browsing, because that means asking Google about the sites you visit. It uses downloaded phishing and malware lists instead (see above), plus uBlock Origin's "badware" list.
