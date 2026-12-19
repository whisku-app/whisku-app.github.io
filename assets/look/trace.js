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
  const rank = new Map(colors.map((c, i) => [c, i]));
  const result = [];
  for (const color of colors) {
    const r = rank.get(color);
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < mask.length; i++) if (inside[i] && paint[i] === color) mask[i] = 1;
    // Holes: the other pixels not connected to the edge of the picture.
    const seen = new Uint8Array(w * h), queue = new Int32Array(w * h);
    const flood = (start, onPixel) => {
      let head = 0, tail = 0;
      queue[tail++] = start; seen[start] = 1;
      while (head < tail) {
        const i = queue[head++]; onPixel(i);
        const x = i % w, y = (i / w) | 0;
        for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
          if (j >= 0 && !seen[j] && !mask[j]) { seen[j] = 1; queue[tail++] = j; }
        }
      }
      return tail;
    };
    for (let x = 0; x < w; x++) for (const y of [0, h - 1]) { const i = y * w + x; if (!mask[i] && !seen[i]) flood(i, () => {}); }
    for (let y = 0; y < h; y++) for (const x of [0, w - 1]) { const i = y * w + x; if (!mask[i] && !seen[i]) flood(i, () => {}); }
    for (let i = 0; i < mask.length; i++) {
      if (mask[i] || seen[i]) continue;
      const pixels = [];
      let covered = true;
      flood(i, (j) => { pixels.push(j); const c = paint[j]; if (!inside[j] || !c || rank.get(c) <= r) covered = false; });
      // Also filled: specks of up to `speck` pixels (too small to see on the cat, but a ring costs points).
      if (covered || pixels.length <= speck) for (const j of pixels) mask[j] = 1;
    }
    if (grow > 0) growOutside(mask, growInto, w, h, grow);
    result.push({ color, mask });
  }
  return result;
}

function growOutside(mask, growInto, w, h, steps) {
  for (let s = 0; s < steps; s++) {
    const add = [];
    for (let i = 0; i < mask.length; i++) {
      if (mask[i] || !growInto[i]) continue;
      const x = i % w, y = (i / w) | 0;
      if ((x > 0 && mask[i - 1]) || (x < w - 1 && mask[i + 1]) || (y > 0 && mask[i - w]) || (y < h - 1 && mask[i + w])) add.push(i);
    }
    for (const i of add) mask[i] = 1;
  }
}
