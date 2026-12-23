// Turns painted pixels into a look's shapes: each color becomes one filled shape whose rings run along the edges of
// its pixels and are then straightened (Douglas–Peucker). Every ring of a color goes into the same shape: the app
// fills shapes even-odd, so outlines, holes and islands inside holes all come out right.

/** The rings around the pixels where `mask` is 1 (w × h, row by row), as [x, y] corner points in pixels. */
export function rings(mask, w, h) {
  const at = (x, y) => (x >= 0 && y >= 0 && x < w && y < h ? mask[y * w + x] : 0);
  const W = w + 1;
  // Directed edges between a painted and an unpainted pixel, painted pixel on the right (y pointing down).
  const out = new Map();   // start vertex → end vertices
  const add = (x0, y0, x1, y1) => {
    const k = y0 * W + x0, list = out.get(k);
    if (list) list.push(y1 * W + x1); else out.set(k, [y1 * W + x1]);
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      if (!at(x, y - 1)) add(x, y, x + 1, y);
      if (!at(x + 1, y)) add(x + 1, y, x + 1, y + 1);
      if (!at(x, y + 1)) add(x + 1, y + 1, x, y + 1);
      if (!at(x - 1, y)) add(x, y + 1, x, y);
    }
  }
  const result = [];
  for (const [start] of out) {
    while (out.has(start)) {
      const ring = [];
      let v = start, prev = null;
      for (;;) {
        const list = out.get(v);
        if (!list) break;
        // Where two edges leave one corner (pixels touching only at that corner), turn right, so each ring stays
        // on its own side of the corner and no two rings cross.
        let i = 0;
        if (list.length > 1 && prev !== null) {
          const dx = (v % W) - (prev % W), dy = Math.floor(v / W) - Math.floor(prev / W);
          i = list.findIndex((n) => { const ex = (n % W) - (v % W), ey = Math.floor(n / W) - Math.floor(v / W); return ex === -dy && ey === dx; });
          if (i < 0) i = 0;
        }
        const next = list[i];
        list.splice(i, 1);
        if (!list.length) out.delete(v);
        ring.push([v % W, Math.floor(v / W)]);
        prev = v; v = next;
        if (v === start) break;
      }
      if (ring.length >= 4) result.push(dropStraight(ring));
    }
  }
  return result;
}

/** Leaves out corners that lie on a straight line between their neighbors. */
function dropStraight(ring) {
  const n = ring.length, keep = [];
  for (let i = 0; i < n; i++) {
    const a = ring[(i + n - 1) % n], b = ring[i], c = ring[(i + 1) % n];
    if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) !== 0) keep.push(b);
  }
  return keep;
}

/** A closed ring with fewer points: no point of the original is farther than `tolerance` from the result. */
export function simplify(ring, tolerance) {
  const n = ring.length;
  if (n <= 4 || tolerance <= 0) return ring.slice();
  // Start from the point farthest from the first one, so the two halves are simplified on their own.
  let far = 0, best = -1;
  for (let i = 1; i < n; i++) {
    const d = (ring[i][0] - ring[0][0]) ** 2 + (ring[i][1] - ring[0][1]) ** 2;
    if (d > best) { best = d; far = i; }
  }
  const keep = new Uint8Array(n);
  keep[0] = keep[far] = 1;
  const t2 = tolerance * tolerance;
  const stack = [[0, far], [far, n]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const pa = ring[a], pb = ring[b % n];
    const dx = pb[0] - pa[0], dy = pb[1] - pa[1], len2 = dx * dx + dy * dy;
    let idx = -1, max = t2;
    for (let i = a + 1; i < b; i++) {
      const p = ring[i];
      let d;
      if (len2 === 0) d = (p[0] - pa[0]) ** 2 + (p[1] - pa[1]) ** 2;
      else {
        const t = Math.max(0, Math.min(1, ((p[0] - pa[0]) * dx + (p[1] - pa[1]) * dy) / len2));
        d = (pa[0] + t * dx - p[0]) ** 2 + (pa[1] + t * dy - p[1]) ** 2;
      }
      if (d > max) { max = d; idx = i; }
    }
    if (idx >= 0) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  const outRing = [];
  for (let i = 0; i < n; i++) if (keep[i]) outRing.push(ring[i]);
  return outRing.length >= 3 ? outRing : ring.slice(0, 3);
}

/**
 * The masks to trace for one part, one per color, in drawing order: `order` "spread" puts the color that spreads
 * widest first (so a color around a patch of another is drawn under it), "amount" the color with the most paint.
 * `paint` holds a color number per pixel (0: no paint), `inside` is 1 where the part is. A hole in a color that holds
 * only colors drawn later is filled in (they cover it anyway, and the ring would cost points and area); paint is then
 * grown `grow` pixels into `growInto` (outside the cat), so straightened edges along the part's outline don't leave a
 * sliver of the base cat (the app cuts the paint off at the outline).
 */
export function colorMasks(paint, inside, growInto, w, h, grow, order = "spread", speck = 2) {
  const { colors, box } = tally(paint, inside, w, order);
  const rank = new Map(colors.map((c, i) => [c, i]));
  const seen = new Int32Array(w * h), queue = new Int32Array(w * h);
  let stamp = 0;
  const result = [];
  for (const color of colors) {
    const r = rank.get(color), [x0, y0, x1, y1] = box.get(color);
    const mask = new Uint8Array(w * h);
    for (let y = y0; y <= y1; y++) for (let i = y * w + x0, end = y * w + x1; i <= end; i++) if (inside[i] && paint[i] === color) mask[i] = 1;
    // Holes: the other pixels not connected to the edge of the picture. Every pixel outside the color's box reaches
    // that edge, so a hole is a patch inside the box that the box's own edge doesn't reach: only the box is searched.
    stamp++;
    let tail = 0;
    const seed = (i) => { if (!mask[i] && seen[i] !== stamp) { seen[i] = stamp; queue[tail++] = i; } };
    for (let x = x0; x <= x1; x++) { seed(y0 * w + x); seed(y1 * w + x); }
    for (let y = y0; y <= y1; y++) { seed(y * w + x0); seed(y * w + x1); }
    floodBox(mask, seen, stamp, queue, 0, tail, w, x0, y0, x1, y1);
    for (let y = y0; y <= y1; y++) {
      for (let i = y * w + x0, end = y * w + x1; i <= end; i++) {
        if (mask[i] || seen[i] === stamp) continue;
        seen[i] = stamp; queue[0] = i;
        const size = floodBox(mask, seen, stamp, queue, 0, 1, w, x0, y0, x1, y1);
        let covered = true;
        for (let k = 0; k < size && covered; k++) {
          const j = queue[k], c = paint[j];
          if (!inside[j] || !c || rank.get(c) <= r) covered = false;
        }
        // Also filled: specks of up to `speck` pixels (too small to see on the cat, but a ring costs points).
        if (covered || size <= speck) for (let k = 0; k < size; k++) mask[queue[k]] = 1;
      }
    }
    if (grow > 0) growOutside(mask, growInto, w, h, grow, x0, y0, x1, y1);
    result.push({ color, mask });
  }
  return result;
}

/** The colors of a part's paint in the order colorMasks draws them (see there). */
export const colorOrder = (paint, inside, w, order = "spread") => tally(paint, inside, w, order).colors;

function tally(paint, inside, w, order) {
  // Per color number (small integers): its pixel count and box, in plain arrays (a Map per pixel is slow).
  let size = 64, counts = new Int32Array(size), bx0 = new Int32Array(size), by0 = new Int32Array(size), bx1 = new Int32Array(size), by1 = new Int32Array(size);
  const grow = (c) => {
    const m = Math.max(c + 1, size * 2), more = (a) => { const b = new Int32Array(m); b.set(a); return b; };
    counts = more(counts); bx0 = more(bx0); by0 = more(by0); bx1 = more(bx1); by1 = more(by1); size = m;
  };
  const found = [];
  for (let y = 0, i = 0, h = paint.length / w; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      const c = paint[i];
      if (!c || !inside[i]) continue;
      if (c >= size) grow(c);
      if (counts[c]++ === 0) { bx0[c] = bx1[c] = x; by0[c] = by1[c] = y; found.push(c); continue; }
      if (x < bx0[c]) bx0[c] = x; else if (x > bx1[c]) bx1[c] = x;
      by1[c] = y;   // rows come in order: the first one seen is the top, the last the bottom
    }
  }
  const box = new Map(found.map((c) => [c, [bx0[c], by0[c], bx1[c], by1[c]]]));
  const spread = (c) => (bx1[c] - bx0[c] + 1) * (by1[c] - by0[c] + 1);
  const colors = found.sort(order === "spread"
    ? (a, b) => spread(b) - spread(a) || counts[b] - counts[a] || a - b
    : (a, b) => counts[b] - counts[a] || a - b);
  return { colors, box };
}

/** Spreads from queue[head…tail) over unpainted pixels inside the box; returns the new tail. */
function floodBox(mask, seen, stamp, queue, head, tail, w, x0, y0, x1, y1) {
  while (head < tail) {
    const i = queue[head++], x = i % w, y = (i / w) | 0;
    if (x > x0 && !mask[i - 1] && seen[i - 1] !== stamp) { seen[i - 1] = stamp; queue[tail++] = i - 1; }
    if (x < x1 && !mask[i + 1] && seen[i + 1] !== stamp) { seen[i + 1] = stamp; queue[tail++] = i + 1; }
    if (y > y0 && !mask[i - w] && seen[i - w] !== stamp) { seen[i - w] = stamp; queue[tail++] = i - w; }
    if (y < y1 && !mask[i + w] && seen[i + w] !== stamp) { seen[i + w] = stamp; queue[tail++] = i + w; }
  }
  return tail;
}

// Each step adds the growInto pixels next to the paint. After the first step, only pixels next to the ones the last
// step added can be new (any other neighbor of the paint was added earlier), so only those are looked at.
function growOutside(mask, growInto, w, h, steps, x0, y0, x1, y1) {
  let add = [];
  for (let y = Math.max(0, y0 - 1); y <= Math.min(h - 1, y1 + 1); y++) {
    for (let x = Math.max(0, x0 - 1); x <= Math.min(w - 1, x1 + 1); x++) {
      const i = y * w + x;
      if (mask[i] || !growInto[i]) continue;
      if ((x > 0 && mask[i - 1]) || (x < w - 1 && mask[i + 1]) || (y > 0 && mask[i - w]) || (y < h - 1 && mask[i + w])) add.push(i);
    }
  }
  for (const i of add) mask[i] = 1;
  for (let s = 1; s < steps && add.length; s++) {
    const next = [];
    const take = (j) => { if (!mask[j] && growInto[j]) { mask[j] = 1; next.push(j); } };
    for (const i of add) {
      const x = i % w;
      if (x > 0) take(i - 1);
      if (x < w - 1) take(i + 1);
      if (i >= w) take(i - w);
      if (i + w < w * h) take(i + w);
    }
    add = next;
  }
}

// Per row, running counts (w + 1 per row) of the pixels a straightened edge must never cross (this color's, that must
// show) and of those it may cross only near the edge (another color's, that must show): any run of a row is then
// checked by two subtractions. Worked out once per color (its `care`), for all its rings and tolerances: `care` and
// `mask` must not be changed after the first call with them (careOf makes a new `care` each time).
const counted = new WeakMap();
function rowCounts(mask, care, w, h) {
  let c = counted.get(care);
  if (c && c.mask === mask) return c;
  const never = new Int32Array((w + 1) * h), near = new Int32Array((w + 1) * h);
  for (let y = 0; y < h; y++) {
    let a = 0, b = 0;
    const o = y * (w + 1);
    for (let x = 0, i = y * w; x < w; x++, i++) {
      if (mask[i]) { if (care[i] === 1) a++; } else if (care[i] === -1) b++;
      never[o + x + 1] = a; near[o + x + 1] = b;
    }
  }
  c = { mask, never, near };
  counted.set(care, c);
  return c;
}

/**
 * Straightens a ring like `simplify`, then joins more of its corners where that changes nothing anyone sees: a corner may
 * be passed over only if the pixels around it don't matter (`care` 0: never shown, under a color drawn on top, or
 * outside the part), and the straight edge that skips it may only cross pixels that don't matter. Such an edge never
 * cuts off a pixel of this color that must show (where two colors meet, that would leave a hairline of bare fur between
 * them); it may cover a pixel that must show something else only within `tolerance` of it. (The edges `simplify` keeps
 * between neighboring corners are taken as they are, within its tolerance.) `mask` is the color's pixels (1); `care` is
 * 1 where this color must show,
 * -1 where another color (or bare fur) must, 0 where it doesn't matter. Corners whose surroundings all show stay where
 * they are, so the visible shape doesn't change. Then the fewest jumps round the ring: for each corner the farthest
 * one a straight edge reaches, and the start that needs the fewest.
 */
export function awareSimplify(ring, tolerance, mask, care, w, h) {
  const base = simplify(ring, tolerance);
  if (base.length <= 3) return base;
  const { never, near } = rowCounts(mask, care, w, h);
  const at = new Map(ring.map((pt, i) => [pt, i])), K = base.map((pt) => at.get(pt)), n = ring.length, m = K.length;
  // A pixel the straight edge may not move across: one of this color that must show (inside the mask: never), or one
  // that must show another color (outside it: only farther than the tolerance from the edge).
  const bad = (px, py, far) => {
    const i = py * w + px;
    return mask[i] ? care[i] === 1 : care[i] === -1 && far();
  };
  const absolute = (a) => K[a % m] + n * Math.floor(a / m);
  // Whether one straight edge from corner a to corner b (b > a, round the ring) changes nothing that shows: every pixel
  // between the ring and the edge (the polygon they close, filled row by row through pixel centers) must not matter,
  // or (another color's, or bare fur) lie within the tolerance of the edge.
  const valid = (a, b) => {
    const A = ring[K[a % m]], B = ring[K[b % m]], dx = B[0] - A[0], dy = B[1] - A[1], len2 = dx * dx + dy * dy;
    const away = (x, y) => {   // distance from the edge A–B
      const s = len2 ? Math.max(0, Math.min(1, ((x - A[0]) * dx + (y - A[1]) * dy) / len2)) : 0;
      return Math.hypot(x - A[0] - s * dx, y - A[1] - s * dy);
    };
    const poly = [];
    for (let t = absolute(a), end = absolute(b); t <= end; t++) poly.push(ring[t % n]);
    let y0 = Infinity, y1 = -Infinity;
    for (const [, y] of poly) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const r0 = Math.max(0, Math.floor(y0)), r1 = Math.min(h, Math.ceil(y1));
    if (r1 <= r0) return true;
    // Where each edge crosses each row's middle, found edge by edge (most edges are one pixel long and cross one row).
    const cross = new Array(r1 - r0);
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [px, py] = poly[i], [qx, qy] = poly[j];
      if (py === qy) continue;
      // Rows whose middle yc has (py > yc) !== (qy > yc), i.e. min ≤ yc < max.
      const lo = Math.min(py, qy), hi = Math.max(py, qy);
      for (let row = Math.max(r0, Math.ceil(lo - 0.5)); row < r1 && row + 0.5 < hi; row++) {
        const yc = row + 0.5;
        (cross[row - r0] ||= []).push(px + ((yc - py) * (qx - px)) / (qy - py));
      }
    }
    for (let row = r0; row < r1; row++) {
      const yc = row + 0.5, xs = cross[row - r0];
      if (!xs) continue;
      xs.sort((u, v) => u - v);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        // The columns between the two crossings: none may be a pixel that must show this color, and every pixel that
        // must show another must be within the tolerance (only those are looked at one by one).
        const c0 = Math.max(0, Math.ceil(xs[k] - 0.5)), c1 = Math.min(w, Math.ceil(xs[k + 1] - 0.5));   // [c0, c1)
        if (c1 <= c0) continue;
        const base = row * (w + 1);
        if (never[base + c1] !== never[base + c0]) return false;
        if (near[base + c1] === near[base + c0]) continue;
        for (let col = c0; col < c1; col++) {
          if (bad(col, row, () => away(col + 0.5, yc) > tolerance)) return false;
        }
      }
    }
    return true;
  };
  // Corners next to a pixel that doesn't matter may be passed over; the others are kept.
  const keep = new Uint8Array(m);
  for (let c = 0; c < m; c++) {
    const [x, y] = ring[K[c]];
    let free = false;
    for (let dy = -2; dy <= 1 && !free; dy++) {
      for (let dx = -2; dx <= 1 && !free; dx++) {
        const px = x + dx, py = y + dy;
        if (px < 0 || py < 0 || px >= w || py >= h || care[py * w + px] === 0) free = true;
      }
    }
    keep[c] = free ? 0 : 1;
  }
  // The farthest corner one edge reaches (looking a little past corners it can't reach: an edge to a hollow may fail
  // where one to the next bump succeeds), never past a kept corner.
  const LOOK_PAST = 16, reach = new Int32Array(m);
  for (let a = 0; a < m; a++) {
    let best = a + 1;
    for (let b = a + 2; b < a + m && b - best <= LOOK_PAST && !keep[(b - 1) % m]; b++) if (valid(a, b)) best = b;
    reach[a] = best - a;
  }
  let bestStart = 0, bestCount = Infinity;
  for (let s = 0; s < m; s++) {
    let pos = s, count = 0;
    while (pos < s + m) { pos += reach[pos % m]; count++; }
    if (count < bestCount) { bestCount = count; bestStart = s; }
  }
  const out = [], end = bestStart + m;
  for (let pos = bestStart; pos < end;) {
    out.push(ring[K[pos % m]]);
    let next = pos + reach[pos % m];
    // The last jump may pass the start: the edge that closes the ring back to the start is then checked too, and
    // made shorter until it changes nothing that shows.
    if (next > end) { next = end; while (next > pos + 1 && !valid(pos, next)) next--; }
    pos = next;
  }
  return out.length >= 3 ? out : base;
}
