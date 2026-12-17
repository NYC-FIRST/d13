// =============================================================================
// anchor-delete.js — Illustrator's Delete for anchors picked with Direct Select (A).
// Pure (no DOM). Self-check: node --no-warnings laser-maker/tools/anchor-delete-check.mjs
//
// `segs` = absolute, uppercase segments from select.js `_parseAllPathSegs`:
// { x, y, cmd, nums, rawSegment } or { isZ: true, rawSegment }.
// =============================================================================

// Anchor index → segment index (toSeg). A segment that lands back on its subpath's
// M right before Z is that subpath's closing segment, not a new anchor — the pen
// tool and curve toggle write these. It's folded into the M anchor (closers: M's
// anchor idx → closing seg idx), matching utils' _parseMixedSubpaths so corner
// indices agree.
export function anchorMap(segs) {
  const toSeg = [], closers = new Map();
  let mSeg = -1, mAnchor = -1;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (s.isZ) continue;
    if (s.cmd.toUpperCase() === 'M') { mSeg = i; mAnchor = toSeg.length; }
    else if (segs[i + 1]?.isZ && mSeg >= 0 && toSeg.length - mAnchor >= 2
             && Math.hypot(s.x - segs[mSeg].x, s.y - segs[mSeg].y) < 0.01) {
      closers.set(mAnchor, i);
      continue;
    }
    toSeg.push(i);
  }
  return { toSeg, closers };
}

// Remove anchors together with the segments touching them, plus single segments
// (`edges` = [{ idx1, idx2 }], idx2 < idx1 for a closing segment; their anchors stay).
// A loop that loses something opens; untouched loops are copied as they are.
// Single leftover points are dropped — nothing for the laser to draw.
// Returns { d, corners } with corner radii moved to the new anchor indices;
// d is '' when nothing is left.
export function deleteAnchors(segs, corners, anchors, edges = []) {
  const gone = new Set(anchors);
  const { toSeg, closers } = anchorMap(segs);
  const raw = explicitCurves(segs);
  const out = [], kept = {};
  let n = 0; // anchors written so far
  const keep = (idx, isEnd) => {
    const r = corners?.[idx];
    if (r > 0 && !isEnd) kept[n] = r; // the end of an open line has no corner to round
    n++;
  };

  for (let a = 0; a < toSeg.length;) {
    let end = a + 1;
    while (end < toSeg.length && segs[toSeg[end]].cmd !== 'M') end++;
    const count = end - a;
    const closer = closers.get(a);
    const closed = !!segs[(closer ?? toSeg[end - 1]) + 1]?.isZ;
    const start = segs[toSeg[a]];

    // links[i] joins anchor i to the next one (null = removed)
    const links = [];
    for (let i = 0; i < (closed ? count : count - 1); i++) {
      const from = a + i, to = a + (i + 1) % count;
      const cut = gone.has(from) || gone.has(to) || edges.some(e => e.idx1 === from && e.idx2 === to);
      links.push(cut ? null : i < count - 1 ? raw[toSeg[to]] : closer != null ? raw[closer] : `L ${start.x} ${start.y}`);
    }

    const firstCut = links.indexOf(null);
    if (firstCut < 0 && !gone.has(a)) {
      for (let i = 0; i < count; i++) { out.push(raw[toSeg[a + i]]); keep(a + i, false); }
      if (closer != null) out.push(raw[closer]);
      if (closed) out.push('Z');
    } else {
      // Walk once around, starting just past a cut so no surviving run is split at M.
      const first = closed ? firstCut + 1 : 0;
      for (let k = 0; k < count;) {
        const run = [(first + k) % count], cmds = [];
        for (let link; (link = links[run[run.length - 1]]) && run.length < count;) {
          cmds.push(link);
          run.push((run[run.length - 1] + 1) % count);
        }
        if (cmds.length) {
          const p = segs[toSeg[a + run[0]]];
          out.push(`M ${p.x} ${p.y}`, ...cmds);
          run.forEach((i, j) => keep(a + i, j === 0 || j === run.length - 1));
        }
        k += run.length;
      }
    }
    a = end;
  }
  return { d: out.join(' '), corners: Object.keys(kept).length ? kept : null };
}

// S and T borrow a handle from the segment before them, which may be deleted:
// write them out as full C and Q.
function explicitCurves(segs) {
  let x = 0, y = 0, hx = 0, hy = 0, prev = '', mx = 0, my = 0;
  return segs.map(s => {
    if (s.isZ) { x = mx; y = my; prev = 'Z'; return s.rawSegment; }
    const v = s.nums;
    let raw = s.rawSegment;
    if (s.cmd === 'S') {
      const c = 'CS'.includes(prev) && prev ? [2 * x - hx, 2 * y - hy] : [x, y];
      raw = `C ${[...c, ...v].join(' ')}`; hx = v[0]; hy = v[1];
    } else if (s.cmd === 'T') {
      const c = 'QT'.includes(prev) && prev ? [2 * x - hx, 2 * y - hy] : [x, y];
      raw = `Q ${[...c, ...v].join(' ')}`; [hx, hy] = c;
    } else if (s.cmd === 'C') { hx = v[2]; hy = v[3]; }
    else if (s.cmd === 'Q') { hx = v[0]; hy = v[1]; }
    else if (s.cmd === 'M') { mx = s.x; my = s.y; }
    x = s.x; y = s.y; prev = s.cmd;
    return raw;
  });
}
