// The head map: the head's paint laid out flat, as the file keeps it (its face map, HEAD_MAP: 160 × 160 cat points, a
// disk centred on the face that wraps round to the sides, the top and under the chin), painted on directly. What the
// sheet's head shows at its turn now is inside a blue line, the rest under a light veil; what no turn of the ball
// reaches isn't on the map at all (cut out; nothing can be painted there). The thin rim of that which the cat still
// shows when it tilts its head gets the paint next to it (`withRim`). Faint face guides (eyes, nose, mouth, whiskers, where the resting cat has them) show where the face is.
// The pictures are kept at the head paint's own detail (RES pixels a point) and drawn scaled.

import { HEAD_BALL, headBallPoint } from "../cat/lookfile.js";
import { drawCatLayer } from "../cat/renderer.js";
import { RES, HEAD_MAP, BOUNDS, fillBand, recount } from "./sheet.js";
import { CatView } from "./view.js";

const SRC = 6;           // the resting cat's head, drawn at this many pixels a point to take the guides from
const GUIDE_FACING = 0.45, BASE_FACING = 0.15;   // how squarely the ball must face the viewer to take each from the picture
// Every turn the head can make (the ball's whole range, in steps): a map point seen in none of them never shows.
const TURNS = [-1, -0.5, 0, 0.5, 1].flatMap((hy) => [-1, -0.5, 0, 0.5, 1].map((hp) => [hy, hp]));
// The app also tilts the head and lifts it a little (petting, grumpy), which the turns above leave out: at the edge of
// what they show, a sliver more shows on the cat. So "seen" reaches this many points further: the rim, which no turn of
// the ball reaches, so it takes the paint next to it. The review agent mapped what the Mac showed in 208 poses on the
// head's earlier layout: about 1 point past the turns'. On the face map, simulated tilts reach up to 2.5 (an outside
// review, 12-24). A wider rim costs nothing: it only carries the edge's paint further.
const SEEN_MARGIN = 2.5;
// The veil: half a gray-blue, so it shows on white fur and black fur alike (look.css .look-map-key matches it).
const VEIL = [154, 166, 180, 128];

// Whether a pixel of a 0/1 mask differs from one of the 8 around it (outside the mask counts as 0).
function nextToEdge(mask, x, y, w, h) {
  const v = mask[y * w + x];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if ((nx < 0 || ny < 0 || nx >= w || ny >= h ? 0 : mask[ny * w + nx]) !== v) return true;
    }
  }
  return false;
}

export class HeadMap {
  /** `rest`: the cat at rest (its head as the guides show it); `view`: the sheet's view, turned as the sheet is. */
  constructor(canvas, parts, view, rest) {
    this.canvas = canvas; this.parts = parts; this.view = view; this.rest = rest;
    const p = parts.head, layer = () => { const c = document.createElement("canvas"); c.width = p.w; c.height = p.h; return c; };
    this.baseLayer = layer();    // the base cat's head: its fur (and the Siamese's mask), under the paint
    this.guideLayer = layer();   // the face guides, over the paint
    this.turnLayer = layer();    // the veil over what this turn doesn't show, and the blue line round what it does
    this.neverMask = layer();    // opaque where no turn of the ball reaches the map
    this.hatch = document.createElement("canvas");   // what no turn reaches, cut out of the map, at the canvas's own size
    this.seen = new Uint8Array(p.w * p.h);
    // Worked out a little after the page starts: `reach`, what some turn of the ball shows (where paint can go), and
    // `ever`, what the cat may show (`reach` and the rim past it).
    this.reach = null; this.ever = null; this.rim = null;
    this.ready = new Promise((resolve) => { this.resolveReady = resolve; });   // once they're known
    this.pointer = null;         // the brush on the map (map point)
    this.spot = null;            // the brush on the sheet's head, as a map point
    this.baseDirty = true; this.turnDirty = true;
    setTimeout(() => this.findEverSeen(), 0);
  }

  /** The canvas sized to its box (its height from its width: the map's own shape). */
  resize() {
    const c = this.canvas, rect = c.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    c.width = Math.max(1, Math.round(rect.width * dpr));
    c.height = Math.max(1, Math.round((c.width * HEAD_MAP.h) / HEAD_MAP.w));
    this.dpr = rect.width ? c.width / rect.width : 1;
    this.makeHatch();
  }

  /** A pointer event → a map point (HEAD_MAP space, like the head part's own box). */
  toMap(e) {
    const r = this.canvas.getBoundingClientRect(), M = HEAD_MAP;
    return { x: M.x + ((e.clientX - r.left) / r.width) * M.w, y: M.y + ((e.clientY - r.top) / r.height) * M.h };
  }
  /** A map point → the head's grid [u, v], and back. */
  static grid(pt) { return [((pt.x - HEAD_MAP.x) / HEAD_MAP.w) * 100, ((pt.y - HEAD_MAP.y) / HEAD_MAP.h) * 100]; }
  static point(u, v) { return { x: HEAD_MAP.x + (u / 100) * HEAD_MAP.w, y: HEAD_MAP.y + (v / 100) * HEAD_MAP.h }; }

  /** What a view shows at its turn: each map pixel's ball point turned, facing the viewer, on the cat (view.inCat,
   *  written out here: this runs for every pixel). With `step` 2, every other pixel each way, standing for its block.
   *  `exact`: a point next to the edge of the cat's pixels is tested against its outline itself. Near the ball's rim the
   *  map is squeezed, so each pixel step of that edge would stretch into a long tooth on the map. */
  seenAt(view, out, step = 1, exact = false) {
    const p = this.parts.head, pts = this.view.ballPoints(), B = HEAD_BALL, { r0, r1, r2 } = view.ball, hx = view.head.x, hy = view.head.y;
    const mask = view.mask, mw = view.maskCtx.canvas.width, mh = view.maskCtx.canvas.height, w = p.w, h = p.h;
    const s2 = B.side * B.side, u2 = B.up * B.up, d2 = B.down * B.down, e2 = B.deep * B.deep;
    out.fill(0);
    for (let py = 0; py < h; py += step) {
      for (let px = 0; px < w; px += step) {
        const i = py * w + px;
        if (!p.inside[i]) continue;
        const bx = pts[3 * i], by = pts[3 * i + 1], bz = pts[3 * i + 2];
        if (r2[0] * bx / s2 + r2[1] * by / (by < 0 ? u2 : d2) + r2[2] * bz / e2 < 0) continue;
        const sx = (hx + r0[0] * bx + r0[1] * by + r0[2] * bz - BOUNDS.x) * RES, mx = Math.floor(sx);
        const sy = (hy + r1[0] * bx + r1[1] * by + r1[2] * bz - BOUNDS.y) * RES, my = Math.floor(sy);
        if (mx < 0 || my < 0 || mx >= mw || my >= mh) continue;
        const onCat = exact && nextToEdge(mask, mx, my, mw, mh) ? view.maskCtx.isPointInPath(view.outline, sx, sy) : mask[my * mw + mx] === 1;
        if (!onCat) continue;
        if (step === 1) { out[i] = 1; continue; }
        for (let y = py; y < Math.min(h, py + step); y++) for (let x = px; x < Math.min(w, px + step); x++) out[y * w + x] = 1;
      }
    }
    return out;
  }

  /** Every turn, one at a time between frames (a view of its own, so the sheet's isn't turned). */
  findEverSeen() {
    const p = this.parts.head, w = p.w, own = new CatView(this.parts), reach = new Uint8Array(w * p.h), one = new Uint8Array(w * p.h);
    let k = 0;
    const next = () => {
      const [hy, hp] = TURNS[k++];
      own.set(hy, hp);
      this.seenAt(own, one);
      for (let i = 0; i < reach.length; i++) reach[i] |= one[i];
      if (k < TURNS.length) { setTimeout(next, 0); return; }
      // A mirror image of itself (the head's drawing isn't quite, by a pixel here and there), so Mirror always paints
      // both sides: a spot is in reach when it or its mirror spot is.
      for (let i = 0; i < reach.length; i++) { const m = i - (i % w) + (w - 1 - (i % w)); if (reach[m]) reach[i] = 1; }
      const ever = reach.slice();
      grow(ever, w, p.h, Math.round(SEEN_MARGIN * RES));
      this.reach = reach; this.ever = ever;
      // The rim: shown by the cat, out of the ball's reach. Filled from the reached pixels next to it (sheet.js fillBand).
      const rim = ever.map((v, i) => (v && p.inside[i] && !reach[i] ? 1 : 0)), edge = [];
      for (let i = 0; i < rim.length; i++) {
        if (!reach[i]) continue;
        const x = i % w;
        if ((x > 0 && rim[i - 1]) || (x < w - 1 && rim[i + 1]) || (i >= w && rim[i - w]) || (i + w < rim.length && rim[i + w])) edge.push(i);
      }
      this.rim = { band: rim, bandEdge: Int32Array.from(edge), w, inside: reach, paint: null };
      const ctx = this.neverMask.getContext("2d"), img = ctx.createImageData(w, p.h);
      for (let i = 0; i < reach.length; i++) if (p.inside[i] && !reach[i]) img.data[4 * i + 3] = 255;
      ctx.putImageData(img, 0, 0);
      this.makeHatch(); this.turnDirty = true;
      if (this.onReady) this.onReady();
      this.resolveReady();
    };
    next();
  }

  /** The head as it's traced and saved: a stand-in for `part` whose paint has the rim filled from the paint next to it,
   *  so paint that reaches the edge goes on into what the tilting cat shows, and bare fur stays bare. A copy: the part's
   *  own paint, which undo and the saved draft keep, isn't changed, and paint in the rim (a coat's pattern, or older
   *  paint) gives way to the copy. Before the rim is known, `part` itself. */
  withRim(part) {
    if (!this.rim) return part;
    const traced = Object.create(part);
    traced.paint = part.paint.slice();
    this.rim.paint = traced.paint; fillBand(this.rim); this.rim.paint = null;
    recount(traced);
    return traced;
  }

  /** Opaque only where no turn reaches the map: cut out of the map when it's drawn, so that part isn't there at all. */
  makeHatch() {
    const c = this.hatch, w = this.canvas.width, h = this.canvas.height;
    c.width = w; c.height = h;
    if (!this.ever) return;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#000"; ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = "destination-in";
    ctx.imageSmoothingEnabled = true;
    this.placeLayer(ctx);
    ctx.drawImage(this.neverMask, this.parts.head.box.x, this.parts.head.box.y, this.parts.head.w / RES, this.parts.head.h / RES);
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = "source-over";
  }

  /** The veil and the blue line for the sheet's turn now (`quick`: at half the detail, while the ball is dragged). */
  updateTurn(quick = false) {
    const p = this.parts.head, seen = this.seenAt(this.view, this.seen, quick ? 2 : 1, true), w = p.w, inside = p.inside, n = seen.length;
    const ctx = this.turnLayer.getContext("2d");
    if (!this.turnImg) this.turnImg = ctx.createImageData(p.w, p.h);
    const img = this.turnImg, d = img.data;
    d.fill(0);
    for (let i = 0; i < n; i++) {
      if (!inside[i]) continue;
      if (!seen[i]) { d[4 * i] = VEIL[0]; d[4 * i + 1] = VEIL[1]; d[4 * i + 2] = VEIL[2]; d[4 * i + 3] = VEIL[3]; continue; }
      const x = i % w;
      if ((x > 0 && inside[i - 1] && !seen[i - 1]) || (x < w - 1 && inside[i + 1] && !seen[i + 1])
          || (i >= w && inside[i - w] && !seen[i - w]) || (i + w < n && inside[i + w] && !seen[i + w])) {
        d[4 * i] = 30; d[4 * i + 1] = 92; d[4 * i + 2] = 178; d[4 * i + 3] = 235;
      }
    }
    ctx.putImageData(img, 0, 0);
    this.turnDirty = quick;   // drawn sharp again once the dragging stops
  }

  /** The base cat's head and the face guides, taken from the resting cat drawn in `coat` and `look`'s colors (its
   *  outline left out): each map pixel takes the picture's color where its ball point is seen squarely at rest, and the
   *  plain fur elsewhere. */
  updateBase(coat, look, fur) {
    const p = this.parts.head, pts = this.view.ballPoints(), B = HEAD_BALL, hc = this.rest.headCenter;
    const box = { x: hc.x - 56, y: hc.y - 50, w: 112, h: 92 }, w = box.w * SRC, h = box.h * SRC;
    const draw = (layer) => {
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      const ctx = c.getContext("2d");
      ctx.setTransform(SRC, 0, 0, SRC, -box.x * SRC, -box.y * SRC);
      drawCatLayer(ctx, this.rest, coat, look, layer);
      return ctx.getImageData(0, 0, w, h).data;
    };
    const body = draw("body"), face = draw("face");
    const bctx = this.baseLayer.getContext("2d"), gctx = this.guideLayer.getContext("2d");
    const bimg = bctx.createImageData(p.w, p.h), gimg = gctx.createImageData(p.w, p.h), bd = bimg.data, gd = gimg.data;
    const furRGB = fur.slice(0, 3).map((v) => Math.round(v * 255)), furA = Math.round(fur[3] * 255);
    for (let i = 0; i < p.paint.length; i++) {
      if (!p.inside[i]) continue;
      bd[4 * i] = furRGB[0]; bd[4 * i + 1] = furRGB[1]; bd[4 * i + 2] = furRGB[2]; bd[4 * i + 3] = furA;
      const x = pts[3 * i], y = pts[3 * i + 1], z = pts[3 * i + 2], b = y < 0 ? B.up : B.down;
      if (z <= 0) continue;
      const n = [x / (B.side * B.side), y / (b * b), z / (B.deep * B.deep)], facing = n[2] / Math.hypot(n[0], n[1], n[2]);
      if (facing < BASE_FACING) continue;
      const sx = Math.floor((hc.x + x - box.x) * SRC), sy = Math.floor((hc.y + y - box.y) * SRC);
      if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
      const j = 4 * (sy * w + sx);
      if (body[j + 3] >= 250) { bd[4 * i] = body[j]; bd[4 * i + 1] = body[j + 1]; bd[4 * i + 2] = body[j + 2]; bd[4 * i + 3] = 255; }
      if (facing >= GUIDE_FACING && face[j + 3]) {
        gd[4 * i] = face[j]; gd[4 * i + 1] = face[j + 1]; gd[4 * i + 2] = face[j + 2]; gd[4 * i + 3] = Math.round(face[j + 3] * 0.5);
      }
    }
    bctx.putImageData(bimg, 0, 0); gctx.putImageData(gimg, 0, 0);
    this.baseDirty = false;
  }

  /** Map points → the canvas's pixels. */
  placeLayer(ctx) {
    const k = this.canvas.width / HEAD_MAP.w;
    ctx.setTransform(k, 0, 0, k, -HEAD_MAP.x * k, -HEAD_MAP.y * k);
  }

  /** Draws the map. `quick`: the head is being turned by dragging (the veil at half the detail, so it keeps up). */
  draw(quick = false) {
    const ctx = this.canvas.getContext("2d"), p = this.parts.head, M = HEAD_MAP, c = this.canvas;
    if (this.turnDirty) this.updateTurn(quick);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = quick ? "low" : "high";
    this.placeLayer(ctx);
    ctx.save();
    ctx.beginPath(); ctx.rect(M.x, M.y, M.w, M.h); ctx.clip();
    // (The paint's layer only once there's paint: until then it holds the part's outline, drawn to find its pixels.)
    for (const layer of [this.baseLayer, p.counts.size ? p.layer : null, this.guideLayer, this.turnLayer]) {
      if (layer) ctx.drawImage(layer, p.box.x, p.box.y, p.w / RES, p.h / RES);
    }
    // The middle of the face: where Mirror mirrors. (Lines in CSS pixels: `px` map points each.)
    const px = (this.dpr || 1) / (c.width / M.w);
    ctx.setLineDash([6 * px, 5 * px]); ctx.lineWidth = 1.5 * px; ctx.strokeStyle = "rgba(30, 92, 178, 0.8)";
    ctx.beginPath(); ctx.moveTo(M.x + M.w / 2, M.y); ctx.lineTo(M.x + M.w / 2, M.y + M.h); ctx.stroke();
    ctx.setLineDash([]);
    // What no turn shows isn't on the map: cut out, so nobody wonders whether to paint it.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "destination-out";
    ctx.drawImage(this.hatch, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.restore();
  }

  /** Draws the brush's rings on `layer`, a see-through canvas over the map: the brush (with `brush`: when the system
   *  doesn't draw it as the pointer) and where Mirror paints too (`mirror`), or the spot the brush is over on the
   *  sheet's head (dashed). `size`: the brush's width in map points. */
  drawRings(layer, size, mirror, brush) {
    const c = this.canvas, M = HEAD_MAP;
    if (layer.width !== c.width || layer.height !== c.height) { layer.width = c.width; layer.height = c.height; }
    const ctx = layer.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    this.placeLayer(ctx);
    ctx.save();
    ctx.beginPath(); ctx.rect(M.x, M.y, M.w, M.h); ctx.clip();
    const px = (this.dpr || 1) / (c.width / M.w);   // a CSS pixel, in map points
    const r = size / 2, ring = (pt, dashed) => {
      ctx.setLineDash(dashed ? [4 * px, 4 * px] : []);
      ctx.lineWidth = 1.4 * px; ctx.strokeStyle = "rgba(22,22,24,0.9)";
      ctx.beginPath(); ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = "rgba(255,255,255,0.9)";
      ctx.beginPath(); ctx.arc(pt.x, pt.y, r + 1.4 * px, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    };
    for (const [pt, dashed] of [[this.pointer, false], [this.spot, true]]) {
      if (!pt) continue;
      if (dashed || brush) ring(pt, dashed);
      const m = { x: 2 * M.x + M.w - pt.x, y: pt.y };
      if (mirror && Math.abs(m.x - pt.x) > r * 0.5) ring(m, true);
    }
    ctx.restore();
  }
}

/** Grows a mask by `r` pixels each way (a square: a row pass, then a column pass, each a running count). */
function grow(mask, w, h, r) {
  const line = new Uint8Array(Math.max(w, h)), step = (get, set, n) => {
    let count = 0;
    for (let i = 0; i < Math.min(r, n); i++) count += get(i);
    for (let i = 0; i < n; i++) {
      if (i + r < n) count += get(i + r);
      if (i - r - 1 >= 0) count -= get(i - r - 1);
      line[i] = count > 0 ? 1 : 0;
    }
    for (let i = 0; i < n; i++) set(i, line[i]);
  };
  for (let y = 0; y < h; y++) step((x) => mask[y * w + x], (x, v) => { mask[y * w + x] = v; }, w);
  for (let x = 0; x < w; x++) step((y) => mask[y * w + x], (y, v) => { mask[y * w + x] = v; }, h);
}

/** Paints a round dab of `color` (0 erases) on the head's map at map point (x, y), and with `mirror` the same pixels on
 *  the other side of the face (as the sheet's Mirror does on the head); not where `reach` says no turn reaches the map.
 *  Returns whether any pixel changed. */
export function dabMap(p, x, y, radius, color, mirror, reach = null) {
  const bx = (x - p.box.x) * RES, by = (y - p.box.y) * RES, r = radius * RES;
  const x0 = Math.max(0, Math.floor(bx - r)), x1 = Math.min(p.w - 1, Math.ceil(bx + r));
  const y0 = Math.max(0, Math.floor(by - r)), y1 = Math.min(p.h - 1, Math.ceil(by + r));
  let changed = false;
  const set = (i) => {
    if (!p.inside[i] || (reach && !reach[i]) || p.paint[i] === color) return;   // (no paint where no turn reaches)
    const old = p.paint[i];
    if (old) { const n = p.counts.get(old) - 1; if (n) p.counts.set(old, n); else p.counts.delete(old); }
    if (color) p.counts.set(color, (p.counts.get(color) || 0) + 1);
    p.paint[i] = color;
    changed = true;
  };
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      if ((px + 0.5 - bx) ** 2 + (py + 0.5 - by) ** 2 > r * r) continue;
      set(py * p.w + px);
      if (mirror) set(py * p.w + (p.w - 1 - px));
    }
  }
  return changed;
}
