// =============================================================================
// curve-bend.js — moving curve handles the way Illustrator does. Pure (no DOM).
// Self-check: node --no-warnings laser-maker/tools/curve-bend-check.mjs
//
// `segs` as in anchor-delete.js: absolute segments from select.js `_parseAllPathSegs`.
// =============================================================================

const same = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < 0.01;

// The handle on the other side of the anchor that (si, role) belongs to, or null.
function partner(segs, si, role) {
  let m = si; // this loop's M
  while (segs[m].cmd !== 'M') m--;
  let o;
  if (role === 'cp2') {
    o = si + 1;
    if (segs[o]?.isZ) o = same(segs[si], segs[m]) ? m + 1 : -1; // around the closing point
  } else {
    o = si - 1;
    if (o === m) {
      let z = si;
      while (segs[z] && !segs[z].isZ && segs[z].cmd !== 'M') z++;
      o = segs[z]?.isZ && same(segs[z - 1], segs[m]) ? z - 1 : -1;
    }
  }
  return segs[o]?.cmd === 'C' ? { si: o, role: role === 'cp2' ? 'cp1' : 'cp2' } : null;
}

// Move handles: moves = [{ si, role: 'cp1' | 'cp2', dx, dy }]. On a smooth anchor the
// opposite handle turns along and keeps its length; `split` (Alt) leaves it alone.
export function moveHandles(segs, moves, split = false) {
  const nums = segs.map(s => s.nums && [...s.nums]);
  const at = role => role === 'cp1' ? 0 : 2;
  const anchor = (si, role) => role === 'cp1' ? segs[si - 1] : segs[si];
  for (const { si, role, dx, dy } of moves) {
    const k = at(role), s = segs[si];
    nums[si][k] += dx; nums[si][k + 1] += dy;
    const p = !split && s.cmd === 'C' && partner(segs, si, role);
    if (!p || moves.some(q => q.si === p.si && q.role === p.role)) continue;
    const a = anchor(si, role), j = at(p.role);
    const was = [s.nums[k] - a.x, s.nums[k + 1] - a.y], opp = [segs[p.si].nums[j] - a.x, segs[p.si].nums[j + 1] - a.y];
    const now = [nums[si][k] - a.x, nums[si][k + 1] - a.y];
    const lw = Math.hypot(...was), lo = Math.hypot(...opp), ln = Math.hypot(...now);
    if (lw < 0.01 || lo < 0.01 || ln < 0.01) continue;
    const smooth = was[0] * opp[0] + was[1] * opp[1] < 0 && Math.abs(was[0] * opp[1] - was[1] * opp[0]) < 0.02 * lw * lo;
    if (smooth) { nums[p.si][j] = a.x - now[0] / ln * lo; nums[p.si][j + 1] = a.y - now[1] / ln * lo; }
  }
  return segs.map((s, i) => s.isZ ? 'Z' : `${s.cmd} ${nums[i].map(n => +n.toFixed(3)).join(' ')}`).join(' ');
}

const pointAt = (p0, n, t) => {
  const u = 1 - t, f = (a, b, c, d) => u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
  return { x: f(p0.x, n[0], n[2], n[4]), y: f(p0.y, n[1], n[3], n[5]) };
};

// Where on curve `si` the pointer grabbed it. Kept off the very ends, where a small
// pull would need a huge handle move.
export function grabT(segs, si, pt) {
  let best = 0.5, min = Infinity;
  for (let t = 0.15; t <= 0.851; t += 0.02) {
    const p = pointAt(segs[si - 1], segs[si].nums, t), d = Math.hypot(p.x - pt.x, p.y - pt.y);
    if (d < min) { min = d; best = t; }
  }
  return best;
}

// Drag the curve itself: both handles move so the grabbed spot follows the pointer, ends stay.
export function bendCurve(segs, si, t, dx, dy, split) {
  const w1 = 3 * (1 - t) ** 2 * t, w2 = 3 * (1 - t) * t * t, k = w1 * w1 + w2 * w2;
  return moveHandles(segs, [
    { si, role: 'cp1', dx: dx * w1 / k, dy: dy * w1 / k },
    { si, role: 'cp2', dx: dx * w2 / k, dy: dy * w2 / k },
  ], split);
}
