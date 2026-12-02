/* ============================================================
   Router bits - DATA ONLY. docs/ROUTER.md.

   Every bit the Router offers is one entry here. Adding a bit is adding an entry: nothing else
   in the Router names a bit. (A bit can also be added at run time with NSO_routerAddBit, which
   checks it the same way and keeps it in this browser.)

   A bit is a 2D HALF-PROFILE: the cutting radius at each height, measured up the bit's axis
   from its tip. A solid of revolution is all a router bit is, so this is the whole bit.

     id             unique, stable - stored in every operation that uses the bit
     name           what the card calls it
     kind           straight | chamfer | roundover | cove | ballnose   (a family, for the card)
     diameter       mm, the widest cutting diameter (2 x the largest profile radius)
     cutLength      mm of cutting edge, from the tip up
     bearingRadius  mm; a guide bearing under the cutter. Run along an edge, the bearing rides
                    the side of the piece, so the bit's axis is that far out from the edge.
                    0: no bearing - the axis runs on the path itself
     depth          the depth the card starts at, mm (the tip below the face)
     profile        [h, r] points from the tip (h = 0) upward, h strictly increasing, r >= 0.
                    An entry { to: [h, r], center: [h, r] } is an ARC from the point before it
                    to `to`, round `center`, the short way - so a roundover is one arc, not
                    sixteen numbers. Above the last point the cutter carries on at that radius.
     tip            one line for the card's tooltip

   Sizes are metric, chosen for printed parts.
   ============================================================ */
var NSO_ROUTER_BITS = [
  { id: 'straight-6', name: 'Straight', kind: 'straight', diameter: 6, cutLength: 20, bearingRadius: 0, depth: 2,
    profile: [[0, 3], [20, 3]],
    tip: 'Straight, Ø6 mm: square-sided. Along an edge it cuts a rabbet 3 mm wide, as deep as the depth.' },

  { id: 'chamfer-45', name: 'Chamfer', kind: 'chamfer', diameter: 22, cutLength: 8, bearingRadius: 3, depth: 2,
    profile: [[0, 3], [8, 11]],
    tip: 'Chamfer / V, 45°, with a bearing: along an edge the bevel is as wide as it is deep (up to 8 mm).' },

  { id: 'roundover-r4', name: 'Roundover', kind: 'roundover', diameter: 14, cutLength: 4, bearingRadius: 3, depth: 4,
    profile: [[0, 3], { to: [4, 7], center: [0, 7] }],
    tip: 'Roundover R4, with a bearing: at 4 mm deep a full quarter-round; shallower leaves a small step on the face.' },

  { id: 'cove-r4', name: 'Cove', kind: 'cove', diameter: 14, cutLength: 4, bearingRadius: 3, depth: 4,
    profile: [[0, 3], { to: [4, 7], center: [4, 3] }],
    tip: 'Cove R4, with a bearing: a concave quarter-round hollow along the edge.' },

  { id: 'ballnose-6', name: 'Ball nose', kind: 'ballnose', diameter: 6, cutLength: 15, bearingRadius: 0, depth: 3,
    profile: [[0, 0], { to: [3, 3], center: [3, 0] }, [15, 3]],
    tip: 'Ball nose, Ø6 mm: a round-bottomed cut. Along an edge, a quarter-round groove.' }
];

if (typeof module !== 'undefined' && module.exports) module.exports = { NSO_ROUTER_BITS: NSO_ROUTER_BITS };
