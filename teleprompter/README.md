# RTB Teleprompter

Internal teleprompter for Right To Bear shoots. Live at `/teleprompter/` on this site.

- **Operator screen** (`index.html`): script library, editor, style settings and playback controls.
- **Display window** (`display.html`): the clean prompt for the external monitor. It follows the operator screen.

Everything runs in the browser. Scripts are saved in the browser on each device (IndexedDB); nothing is uploaded.

## How the two windows stay in sync

Both windows render the script at the display window's pixel size and share the device clock. The operator screen sends the play state (start position, start time, speed) over a `BroadcastChannel`, and each window works out the scroll position itself every frame. Both windows must be open in the same browser: on iPad that means Safari, not the Home Screen app.

## Files

| Path | What |
| --- | --- |
| `js/prompter.js` | Shared reading surface and scroll math |
| `js/app.js` | Operator screen |
| `js/display.js` | Display window |
| `js/store.js` | Script storage (has `folderId` and `tags` fields ready for folders later) |
| `js/import.js` | TXT and DOCX import (DOCX via `vendor/mammoth.browser.min.js`, mammoth 1.13.1) |
| `js/voice.js` | Voice-follow (beta), using the browser's speech recognition |
| `js/lock.js` | Soft password lock |
| `sw.js` | Offline cache. Bump `CACHE` when you change files. |
| `fonts/` | Oswald and Roboto (latin subset, from Fontsource) |
| `img/` | RTB logo and bear shield from the RTB Design System, app icons |

## Changing the password

The lock compares a SHA-256 hash. To set a new password, run this with your new password in place of `NEW-PASSWORD`:

```bash
printf '%s' 'rtb-teleprompter:NEW-PASSWORD' | shasum -a 256
```

Paste the hash into `LOCK_HASH` in `js/lock.js` and commit. Every device has to enter the new password once.

This is a soft lock. GitHub Pages has no server, so someone technical can get past it. For a real sign-in, put the site behind Cloudflare Access.
