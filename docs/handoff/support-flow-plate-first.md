## Support flow: May rest on the part - the plate first, the part only where the plate is out of reach (2026-12-17)
Branch `claude-wip`. Engine: `nso_support_flow.js` (`buildField`: two reach fields, `freePlate` and `free`; `plan`: `startOf`, the joins and the step
take the plate's field first). Gate: `npm run support:flow` (a new case, a side channel open over the plate). Doc: `docs/SUPPORT-FLOW.md` section 4b.

- **The owner's report:** with *May rest on the part* ticked the wall cradle's comb channel and its upper hooks stood short trees on the part, a step
  from the plate Bambu's trees go down to. The reach field counted a landing on the part as it counts the plate, so the nearest face won.
- **Now:** a tip starts where the plate is reachable if it can lean there; a branch bound for the plate keeps to the plate's field and joins only where
  both keep it; one bound for the part takes the plate's field the first level a step reaches it. Twigs start as before (leaned far they floated).
- **Measured on the owner's cradle (in the page, 30 deg, rest on):** before, the channel's support stood wholly on the part (lowest z 14.3) and five
  hooks rested on the hooks below; now every hook support and the channel's reach the plate, and only the comb's key pockets (no way out) rest on
  the pocket floor; held 10, unreachable 0. `support:gate-rest` 11 of 11, `support:flow` 103 of 103; rest off is unchanged (one field).
