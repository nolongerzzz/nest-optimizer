# The desktop app: the same site in its own window, with the printer link

`desktop/` (Electron). Mac first, then Linux. The web version is unchanged and stays the live preview.
Checks: `cd desktop && npm test` (115, no display needed) and `npm run smoke` (32, the real app against a mock printer).

## Why

A browser page cannot open the connections a Bambu printer uses (MQTT over TLS, FTPS), cannot keep a
secret in the keychain, and cannot write files without a download prompt. A desktop shell can. NSO is
static files, so the shell loads the same files: one codebase, two ways to run it.

## Install it, and the launcher

```
cd desktop
bash install.sh
```

`install.sh` is the Safex apps' installer, carried over: it checks Node.js (18 or newer) and git, runs
`npm install`, and adds a clickable launcher.

- **Mac:** `~/Applications/Nest Optimizer.app` (Launchpad, Spotlight; drag it to the Dock). It is a small
  launcher that starts the app from this folder, with the plate icon. The menu bar still says "Electron":
  the name comes from Electron's own bundle, which is left unmodified.
- **Linux:** a "Nest Optimizer" menu entry with its icon (`tools/install-menu-entry.sh`). It starts with
  `--no-sandbox`, as the Safex apps do: an npm-installed Electron's sandbox helper is not set up on current
  Ubuntu, and the window only loads this folder's own files.
- `npm start` in `desktop/` still works. Run `install.sh` again after moving the folder.

The app is not packaged: it runs from the checkout, which is what lets it update itself.
`npm run dist:mac` / `dist:linux` (electron-builder) are configured but unused and untested.

## Updates: merge, and the app offers it

**The app follows the git branch its folder is on.** A copy on `main` is offered whatever lands on `main`.

```
test on the web preview (claude-wip)  ->  merge to main  ->  the desktop app says "Update ready"
```

- It looks 8 seconds after it starts and every 6 hours, and from **Update > Check for Updates...**
- When there is something, an **Update ready (n)** button appears in the window (bottom right) and a dialog lists the changes. **Update and restart** applies them; **Later** leaves it,
  and the button stays.
- The window's title says what is running: `Nest Optimizer - main @ 1a2b3c4 (2026-11-28)`.
- **Update > Go Back to the Previous Version...** undoes the last update (once). The update is offered again.

What `updater.js` will and will not do (it is safexplug's updater's care, on git):

- It only **fast-forwards**. A copy with edited files, or with commits of its own, is left exactly as it
  is and told why. Nothing is merged, stashed or discarded.
- The changes are **listed before** anything is applied, and applying is a separate confirmed step.
- If `desktop/package.json` changed, `npm install` runs; if that fails, the code is **put back** as it was.
- It needs git to be able to reach the repository without asking (the repository is private): the same
  login a `git pull` in a terminal uses. It never prompts for a password; if it cannot reach GitHub it
  says so.
- The site's files and the app's own code update together: they are one checkout.

To put a copy on `main` once `desktop/` has been merged there: `git checkout main` in its folder, then
start the app.

## What is in it

| file | does |
|---|---|
| `main.js` | the Electron main process: the windows, the menu, the checks on who may call what |
| `static-server.js` | serves the repo's site files on `127.0.0.1` only (the page fetches its fixtures, so it needs http). Refuses `..`, dotfiles, `desktop/`, `node_modules/`, any other Host name, anything but GET |
| `preload-site.js` | all the NSO page is given: `window.nsoDesktop = { desktop, openPrinters(), checkForUpdates() }`, and the Printers / Update strip it adds to the window (the site's files are not changed for it) |
| `preload-ui.js`, `ui/` | the Printers window and its bridge. Only that window may reach printers |
| `store.js` | the printers kept between runs (below) |
| `printer-link/` | the link itself: pure Node, no Electron. `cli.js` runs it from a terminal |
| `updater.js` | the self-update on git (above) |
| `install.sh`, `tools/` | the installer, the launchers, the icon's drawing script |

The page has no Node, no `require`, no file access (`contextIsolation`, `sandbox`, no `nodeIntegration`).
It cannot navigate away or open windows.

## The printer link (`printer-link/`)

The printer must be in **LAN Only + Developer Mode**. Bambu Handy does not work for it meanwhile; the
owner's test (2026-10-23) showed both can be switched on and off during a paused print.

- **Status:** MQTT over TLS, port 8883. Reports are merged (the A1 and P1 send deltas) and summarised:
  state, percent, layer, time left, nozzle and bed, the print error as the screen shows it (`0300-8008`),
  HMS codes as the wiki names them.
- **Commands:** pause, resume, stop, clear the error, G-code lines, and `project_file` to start a file.
- **Files:** FTPS (implicit TLS, port 990) to the SD card. A name is made safe first.
- **Send to printer, on the Print card:** in the desktop app the card has a **Send to printer** button under Save as (it is hidden on
  the web). The page hands the app the fresh slice's name and bytes and nothing else. The app picks the printer (it asks when there
  are several), connects if it has to, refuses a busy or locked printer, and then asks *Start "<file>" on <printer>?* with **Cancel**
  as the default and one tick, *Feed from the AMS (slot 1)*. Bed levelling and vibration calibration are on, flow calibration and
  timelapse off; the Printers window has every option. The card's readout shows the upload and the printer's answer.
- **Printers, on the Print card too** (2026-11-30): the **Printers...** button sits beside Send to printer, and a line under them
  says what each saved printer is doing. Nothing floats over the plate any more; the menu (Printer > Printers..., Cmd/Ctrl+Shift+P)
  still opens the same window. The line is words only: the page is never given an address, a serial or a code.
- **Export from the site** of a `.gcode.3mf` still asks *Send to a printer / Save to disk* (the shell catches the download).

### The certificate pin

A Bambu printer's certificate is signed by Bambu's own CA, which no system trusts, so the usual check
cannot pass and the usual shortcut is to turn checking off. This does neither. **Check the printer**
reads the certificate once and shows it (its name is the printer's serial number); saving pins its
SHA-256 fingerprint. Every later connection finishes the TLS handshake, compares the fingerprint, and
only then sends the access code. Another certificate is refused with nothing sent (`link-test`: an
imposter never sees a login). The FTPS port is pinned separately.

### The access code

Kept in the operating system's keychain (Electron `safeStorage`: the macOS Keychain; libsecret or KWallet
on Linux). `printers.json` holds only the ciphertext. On a Linux session with no real keychain the code
is **not written at all**: it is kept until the app closes and asked for again. It is never in the
repository, a log, or the page.

### The guard (`guard.js`): why it exists

Each rule is a print the owner lost on 2026-11-18.

1. **No full home during a job.** The touchscreen's Home re-measured Z on top of the part and the print
   resumed in mid-air. While a job is running or paused, `G28` must name its axes and must not name Z.
   An unknown state counts as a job.
2. **The service lock.** With the X and Z locks fitted, Unload moved the head and stalled the motors
   against them. With the lock on in the app, everything that moves an axis is refused, and Resume and
   starting a print with it. Heating, cooling and extruding are still allowed. Taking the lock off asks
   "Are the locks off the printer?" first. The lock is written down, so a restart does not clear it.

**The guard cannot see the touchscreen.** A press there bypasses it.

## Verified on the owner's A1 mini (2026-11-28)

- **Check the printer:** the certificate's name is the serial number; an empty Serial row is filled from it.
- **Connect and status:** online; state, percent, layers, nozzle and bed match the touchscreen.
- **The keychain** holds the access code on macOS.
- **Upload** over FTPS, and **Send and print** with `project_file` and `url: file:///sdcard/<name>`: an
  NSO-sliced TPU file (`capsule 1-A106 - A1 mini.gcode.3mf`, 528 layers) started and printed. First print
  sent from NSO with no Bambu Studio in the path.

- **Send to printer from the Print card** (2026-11-30): Generate Stock, Slice, Send to printer, all inside the app. The
  print went through.

- **Linux install** (owner's machine, 2026-11-30): install Git, clone, `bash desktop/install.sh`, open from the
  applications menu. No problems. The printer was added there and the Print card send above was made from the Linux app.

Tests 1 to 3 below are therefore done for the A1 mini; 4 to 6 are open, and the P1S has not been tried.

Known gap: while heating, the Nozzle tile showed no target though the touchscreen did. The A1 mini reports it under a field this
window does not read yet. **Copy the raw report** (Printers, beside Refresh status) puts everything the printer has reported on the
clipboard, with the printer's own field names, so the right field can be read off instead of guessed.

## TO VERIFY on the owner's printers

Everything about the protocol is from community documentation (OpenBambuAPI) and has only been run
against the mock in `desktop/test/`. In this order, each on a scrap print:

1. **Check the printer** shows a certificate named with the printer's serial. Connect goes online and
   the tiles show the right temperatures.
2. **Upload only** puts a file on the SD card (the touchscreen lists it). Bambu's FTP server is known to
   be fussy; a hang here is the first thing to report.
3. **Send and print** with a file already printed once. If the printer refuses, the `url` form in
   `MODELS` (`file:///sdcard/<name>`) is the first suspect.
4. Pause, **Re-home X / Y** (`G28 X` on the A1 mini, Bambu's own "re-home XY" line), Resume: does the
   layer land clean, and does Y re-home too?
5. After a hotend swap in a pause: does **Clear the error** dismiss `0300-8008`?
6. The service sequence end to end: unload > park > lock > swap > unlock > clear error > heat and
   confirm > re-home X/Y > load > resume.

## Not built yet

- The printer's state (online, printing, percent) on the Print card itself.
- The phone dashboard (the shell serving a status page over Tailscale).
- Park at the service position and creep to the lock (needs test 4 first); the lock checklist screen.
- The Node slicing pool for multi-core slices; reading and writing presets as files.
- A packaged, signed Mac build (the app runs from its checkout instead).
- The Mac launcher and the update dialogs have not been run on a Mac yet; `updater.js` itself is checked
  on throwaway repositories (`test/updater-test.js`, 26).
- A check of `desktop/` in the repository's own `npm test` (it has its own `package.json` so Electron
  is not installed for the site's checks).
