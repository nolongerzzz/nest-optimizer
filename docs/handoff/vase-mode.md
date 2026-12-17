## Vase mode - Studio's spiral vase on the Print card (2026-12-16)

The owner asked for a way to print cylinders with no vertical seam. **Strength → Vase mode (spiral, no seam)** on the
Print card writes `spiral_mode 1` (with the one wall, no infill and no top Studio forces). Above the bottom shells
each single-outline layer is one outer-wall loop that climbs a layer's height as it goes round; spiral layers run on
from the one below with no wipe, retraction, z hop or timelapse photo.

- Engine: `nso_slicer.js` (`spiralMode`, the spiral pass before the result, `ringFrom`); `nso-print-planner.js`
  (`engineOptions.spiralMode`, the spiral `dz` / `ef` in `layerItems`, `vaseOn` in `plan`, `stats.vase`).
- Card: `app-print.js` (`vase` in the settings, the overlay, the readout), `index.html` (the row),
  `app-supports-card.js` (saved settings keep it).
- Docs: docs/PRINT-CARD.md "Vase mode", docs/SLICER.md "Spiral vase". Checks: `npm run print:slice` section 5h.
- Holes are ignored (2026-12-17, the owner: "so open ended cylinders spiral too"): only the section's outside outline
  counts, so a tube or a modelled cup spirals; held by print:slice 5h's tube.
- Not done: Studio's "smooth spiral" (XY smoothing between layers); a layer with two separate islands is not spiralled.
