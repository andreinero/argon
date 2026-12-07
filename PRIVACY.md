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
`~/Library/Application Support/Argon`. Delete that folder and every trace is gone.
Private windows keep everything in memory only and wipe it when you close them.

## Network connections Argon makes on its own
| What | When | What's sent |
|---|---|---|
| Ad-block filter lists (ublockorigin.github.io, easylist.to, pgl.yoyo.org) | first launch, then at most weekly | Nothing about you. It's a plain file download, so those sites see an IP address like any website would. |
| Phishing & malware lists (malware-filter.gitlab.io, fallback malware-filter.pages.dev) | first launch, then daily | Nothing about you. Same kind of plain file download. The addresses you visit are checked against the list **on your computer** and never sent anywhere. Can be turned off in Settings. |
| Update check (registry.npmjs.org) | at most once a week | One request asking which Electron version is newest. Nothing about you. Can be turned off in Settings → Security updates. |
| Chrome Web Store (clients2.google.com) | **only** when *you* install an extension, or press "Check for updates" | The extension ID and Chromium version, which the store needs to send the file. Automatic extension updates are **off** by default. |
| Website icons for your bookmarks | once per bookmarked site (retried after 3 days if it fails) | A normal, cookie-less request **directly to that site** for its icon, never through Google or any icon service. Can be turned off in Settings → Appearance. |

That's the complete list. Search suggestions are local (your history and bookmarks only).
Nothing is sent while you type in the address bar.

## What websites see
- A plain Chrome user agent. Argon doesn't announce itself, so you blend in.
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
