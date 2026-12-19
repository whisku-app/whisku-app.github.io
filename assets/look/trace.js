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
  const counts = new Map(), box = new Map();
  for (let i = 0; i < paint.length; i++) {
    const c = paint[i];
    if (!c || !inside[i]) continue;
    counts.set(c, (counts.get(c) || 0) + 1);
    const x = i % w, y = (i / w) | 0, b = box.get(c);
    if (b) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
    else box.set(c, [x, y, x, y]);
  }
  const spread = (c) => { const b = box.get(c); return (b[2] - b[0] + 1) * (b[3] - b[1] + 1); };
  const colors = [...counts.keys()].sort(order === "spread"
    ? (a, b) => spread(b) - spread(a) || counts.get(b) - counts.get(a) || a - b
    : (a, b) => counts.get(b) - counts.get(a) || a - b);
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
