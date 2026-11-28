/*
 * Plunging with a grooving or parting blade, for Grooving and Parting. No DOM access.
 *
 * Positions are radii (X) and Z; side 1 plunges in from the outside toward the centre, side -1
 * out from inside a bore. A blade of width bw covers Z from zl (its left edge, chuck side) to zl + bw;
 * zOf(zl) gives the Z to program for the corner the tool is set on.
 */

export function bladeRef(ref, bw) { return (zl) => (ref === 'right' ? zl + bw : zl); }

/**
 * One plunge from rFrom (clear) to rTo, in pecks of `peck` (0 = straight in) with a pull-back of
 * `back` after each, a dwell at the bottom, then straight out to rFrom. b.phase is set as it goes.
 * o: { side, peck, back, feed, dwellSec, slow?: { below: radius, feed } }
 */
export function plunge(b, rFrom, rTo, o) {
  const s = o.side, depth = s * (rFrom - rTo);
  const feedAt = (r) => (o.slow && s * r < s * o.slow.below + 1e-9 ? o.slow.feed : o.feed);
  const pecks = [];
  if (o.peck > 0) for (let d = o.peck; d < depth - 1e-9; d += o.peck) pecks.push(rFrom - s * d);
  pecks.push(rTo);
  let at = rFrom;
  pecks.forEach((r, k) => {
    if (k > 0) {
      b.phase = 'move';
      b.rapid({ X: at + s * o.back });               // pull back to break the chip
      b.line({ X: at }, o.feed);
    }
    b.phase = 'rough';
    // slow down for the last part of the cut when asked (parting near the centre)
    if (o.slow && s * at > s * o.slow.below + 1e-9 && s * r < s * o.slow.below - 1e-9) {
      b.line({ X: o.slow.below }, o.feed);
      at = o.slow.below;
    }
    b.line({ X: r }, feedAt(r));
    at = r;
  });
  if (o.dwellSec > 0) { b.pause(o.dwellSec, 'pause'); b.raw('G4 P' + o.dwellSec.toFixed(2)); }
  b.phase = 'move';
  b.rapid({ X: rFrom });
}
