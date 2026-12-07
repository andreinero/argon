# Designs (themes)

Every `.css` file in this folder is a design. It shows up automatically in
**Settings → Appearance**, and applies to the browser UI, the address-bar
dropdown and all internal pages (new tab, settings, history).

## Make a new one
1. Copy `brutal.css` to e.g. `neon.css`.
2. Change the header:
   ```css
   /*
     @name Neon
     @description Short line shown on the settings card.
   */
   ```
3. Change the variables. Restart isn't needed: pick it in Settings.

## Variables every theme should define
| Variable | Used for |
|---|---|
| `--bg`, `--fg`, `--muted` | page background, text, secondary text |
| `--line`, `--line-soft` | hard structural lines, subtle dividers |
| `--surface` | tab-strip background |
| `--toolbar-bg`, `--omni-bg` | toolbar and address-bar backgrounds |
| `--hover` | hover tint |
| `--accent`, `--accent-fg` | the one loud colour + text on it |
| `--warn` | "not secure", destructive buttons |
| `--tab-active-bg`, `--tab-active-fg` | the selected tab |
| `--border`, `--radius` | line thickness, corner rounding |
| `--tabstrip-h`, `--toolbar-h`, `--bookmarks-h` | bar heights (the page moves automatically) |
| `--font`, `--font-mono`, `--ui-size` | typefaces |
| `--omni-font`, `--label-font` | address-bar text, small uppercase labels |
| `--focus-shadow`, `--hover-shadow`, `--drop-shadow` | effects |

Motion: `--dur`, `--dur-slow`, `--ease`, `--ease-spring` control every animation
(set `--dur: 0ms; --dur-slow: 0ms` for a motion-free design).

Add a `@media (prefers-color-scheme: dark)` block for dark mode, and a
`body.private { … }` block to style private windows.

Beyond variables, a theme can override **any** rule from `ui/ui.css` or
`pages/pages.css`. Useful selectors: `.tab`, `.tab.active`, `#omnibox`,
`#shield`, `.bm`, `#newtab`, `#private-badge`, `.element` (new-tab tile).
