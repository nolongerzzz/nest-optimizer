## Send to printer on the Print card, and two settings from the audit (print-send-and-settings)

- **Send to printer** (`#btn-slice-send`, under Save as): the desktop app only; hidden on the web, so the web version is unchanged.
  `app-print.js` `sendToPrinter()` hands the fresh slice's name and bytes to `window.nsoDesktop.sendToPrinter` and shows the answer in
  the readout. `desktop/main.js` `sendFromSite()` does the rest: picks the printer, connects, refuses a busy or locked printer or one
  with no SD card, asks before anything starts (Cancel the default, one tick for the AMS), uploads, starts. docs/DESKTOP.md.
- **PLA cooling per printer** (`app-print.js` `profileCooling`): the profile's own filament takes the 14 cooling keys from its printer's
  template instead of NSO's one default. A1 mini: slow under 8 s (was 6). P1S: fan 100 % all print, slow under 4 s (was 60-80 %, 6 s).
  Picked filaments (TPU, PETG) are unchanged.
- **A1 mini first-layer fill 0.50** (`nso-print-planner.js` `engineOptions`): a profile without `initial_layer_infill_line_width` uses
  `initial_layer_line_width`; it was 0.42 where Studio's slice lays 0.50.
- **Printers > Copy the raw report**: the printer's own report on the clipboard, to find the nozzle-target field the tile misses.
- **Checks:** `print:slice` 257 (three checks moved to the new cooling, three added), `print:planner` 127, `print:card` 11,
  `support:advanced` 28, `support:settings` 24, `page:manifest`; `desktop`: `npm test` 118, `npm run smoke` 30 (a send from the page to
  the mock printer). `support:settings-drive` fails 4 of 30 in this session's container **on unmodified main as well** (the same four).
- **Not verified on a printer:** Send to printer from the card, and prints with the new cooling. Not done: the A1 mini's first-layer
  speeds (needs a project saved by the owner's current Studio).
