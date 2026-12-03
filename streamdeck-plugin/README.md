# Needit Audio Cue — Stream Deck plugin

Keys for the Elgato Stream Deck that show and run the pads and the cue list of the [Needit Audio Cue](../README.md) desktop app.
For installing and using it, see [the main README](../README.md#stream-deck). This file is for working on it.

**Status:** new, and not yet tried on real Stream Deck hardware by its author. Everything below is tested against a
stand-in for the Stream Deck app; how the keys *look* on a device (title size, SVG rendering) has only been previewed.

## What it is

| | |
|---|---|
| Needs | Stream Deck app **7.1+** (Windows / macOS), Needit Audio Cue **1.3+** on the same computer with *Enable remote control* ticked |
| Built with | Elgato's official SDK, [`@elgato/streamdeck`](https://www.npmjs.com/package/@elgato/streamdeck) 3 — plain JavaScript, bundled into one file |
| Actions | Pad · Next Cue · Play / Stop Cue · Stop All · Master Volume (key and dial) |
| Talks to | The app's remote-control server on `127.0.0.1` ([docs/REMOTE.md](../docs/REMOTE.md)), and Stream Deck. Nothing else |
| Can do | Start and stop sounds, run the cue list, set the master volume. It cannot edit, load, save or delete anything |

## How it works

```
Needit Audio Cue (desktop app)                         Stream Deck app
  remote.json  ── port + token ──▶ ┌────────────────┐ ◀── key appeared / pressed / dial turned
  GET  /events ── show state ────▶ │  the plugin    │ ──▶ set title, set image, set dial feedback
  POST /command ◀── one command ── └────────────────┘
```

- **`src/app-link.js`** — finds the app's `remote.json` (`%APPDATA%\Needit Audio Cue`, `~/Library/Application Support/Needit Audio Cue`),
  follows the state stream and posts commands. It is never configured and never gives up: *no app*, *remote control off*,
  *app closed*, *token replaced* are states the keys show, and each heals by itself. The app's state is filtered before use
  (`normalizeState`): text capped, colours must be `#rrggbb`, wrong types become defaults.
- **`src/render.js`** — pure functions from (link, state, key settings) to `{ title, image }`. Text goes in the key's
  **title** (drawn by Stream Deck, restylable by the user); the **image** is a generated SVG with colour and shape only, so
  nothing from a show file can reach an image.
- **`src/actions/`** — one class per action on top of `LinkedAction`, which redraws a key only when what it shows changed and
  shows Stream Deck's alert when a press could not be delivered.
- **`com.needitcreative.audiocue.sdPlugin/`** — what gets installed: `manifest.json`, icons, the settings pages (`ui/`, plain
  HTML with no library and nothing from the network) and the built `bin/plugin.js`.

The access token stays inside `AppLink`: it is sent to the app as a `Bearer` header and to nothing else — not to Stream
Deck, not to the log. A test fails if it shows up in either.

## Build, test, pack

```bash
npm ci
npm run build       # bundles src/ + the SDK into com.needitcreative.audiocue.sdPlugin/bin/plugin.js
npm test            # builds, then runs test/*.test.js   (xvfb-run -a npm test on a headless Linux box)
npm run validate    # Elgato's CLI checks the manifest and the files
npm run pack        # validates and writes dist/com.needitcreative.audiocue.streamDeckPlugin
```

| Test file | What it covers |
|---|---|
| `test/plugin.test.js` | The **built plugin run the way Stream Deck runs it** (`test/fake-streamdeck.js` starts it with the same arguments and speaks the same WebSocket protocol), against the app's **real remote-control server** (`../remote.js`): what every key shows in every state, what every press sends, the dial, the settings-page status, hostile show content, a replaced token, the app closing and reopening, and that the token never leaves the plugin |
| `test/real-app.test.js` | End to end with the **real Electron app**: a key press makes the real audio element play; NEXT CUE, the dial and STOP ALL act on the real app. Needs the root dev dependencies and a display; otherwise it says SKIP |
| `test/settings-page.test.js` | The settings pages in a real Chromium: registration, the pad picker, what is saved, names shown as text and never as markup, no network |
| `test/units.test.js` | Text fitting, colours and contrast, the state filter, finding and reading `remote.json`, the event-stream parser, and servers that refuse, go silent or hang |
| `test/package.test.js` | Manifest ↔ code ↔ files ↔ README ↔ workflows agree |

`NEEDIT_PLUGIN_DIR=/path/to/unpacked.sdPlugin node test/plugin.test.js` runs the main test against another copy of the plugin
folder — CI does this with the contents of the packed installer. `NEEDIT_AUDIO_CUE_REMOTE_JSON=/path/remote.json` makes the
plugin use that settings file instead of searching for the app's.

## Trying it on a device

Install `dist/com.needitcreative.audiocue.streamDeckPlugin` by double-clicking it (or `streamdeck link` the `.sdPlugin` folder
with [Elgato's CLI](https://docs.elgato.com/streamdeck/cli/intro) while developing). The plugin logs every change of its link
to the app (`link: off → online` …) in the `logs` folder inside its installed copy, usually:

- Windows: `%APPDATA%\Elgato\StreamDeck\Plugins\com.needitcreative.audiocue.sdPlugin\logs`
- macOS: `~/Library/Application Support/com.elgato.StreamDeck/Plugins/com.needitcreative.audiocue.sdPlugin/logs`

## Changing it

- Never change a UUID in `manifest.json`: keys people have placed are tied to them.
- A new command has to exist in the app's remote server first (`validateCommand` in `../remote.js`); the plugin can only send
  what the app accepts.
- Show content is untrusted. Keep it out of SVG and out of `innerHTML`; `test/plugin.test.js` and
  `test/settings-page.test.js` check both.
