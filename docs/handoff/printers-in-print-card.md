## Printers moves into the Print card (printers-in-print-card)

The owner: the Printers button belongs in the Print card, not floating over the plate.

- `#btn-slice-printers` (**Printers...**) beside **Send to printer** on the Print card, and `#slice-printer-line` under them with each
  saved printer's state ("testmini: printing, 42 %, 18 min left"). Both desktop app only, hidden on the web.
- The floating strip the desktop preload added now holds only **Update ready**, and only when there is an update.
- `desktop/main.js` `printerLine()` writes the line (names and states, no address or serial) and sends it when it changes.
- Checks: `print:slice` 257, `page:manifest`; desktop `npm test` 118, `npm run smoke` 32.
- Linux: `bash desktop/install.sh` is unchanged; first install on the owner's Linux machine still to be reported.
