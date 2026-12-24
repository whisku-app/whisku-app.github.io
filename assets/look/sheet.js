// The paint sheet, in cat points (as on the cat's 360 × 320 canvas): the resting cat itself in the middle (its head,
// ears and body, painted as they look; the editor turns the head), and the legs and the tail laid out straight beside
// it. The head's paint is kept on its ball's map (HEAD_MAP, not shown: the editor maps the brush onto the turned ball),
// the ears' and body's paint where they sit at rest. The parts are symmetric about x = 184, the cat's middle; the frame
// isn't (only the right side has a hind leg).

import { restEar, TUCKED_PAWS } from "../cat/lookpaint.js";
import { CatPhysics } from "../cat/physics.js";
import { catOutline } from "../cat/renderer.js";

export const RES = 4;            // paint pixels per cat point
export const MID = 184;          // the mirror line
export const HC = { x: 184, y: 126 };   // the resting head center (with no breath)
export const SEAT = { x: 184, y: 226 };
// Where the head's paint is kept: its grid (the face map, a disk centred on the face) at about its size across the
// middle of the face (160 × 160), in a space of its own off the sheet.
export const HEAD_MAP = { x: 1000, y: 0, w: 160, h: 160 };
export const BODY_TOP = HC.y;    // the body's paint reaches up to the middle of the head (v −50); the head covers it there
// The head is shown apart from the body: the head and ears this much higher, so the body is seen whole:
// its paint behind the head too. 35 points is as far below its middle as the head ever reaches, plus a gap of 7.
export const LIFT = 42;
// The ears are shown this much higher again, so they're seen whole, with the part the head covers.
// 26 points clears the head's edge under the ears' lowest corners, with a small gap.
export const EAR_GAP = 26;
const LEG = { w: 16, h: 60, top: 128 }, TAIL = { x: 149, y: 256, w: 70, h: 11 };
// The paw, as in the poses: it fills the last quarter of the leg (u 76–100) and is about a quarter wider than the leg
// (the sitting paw is 19 points wide on a 15-point leg), so paint there reaches past the leg's edges (v below 0, above 100).
const PAW = { from: 0.76, wide: 1.26 };
// The sheet's frame, with the parts apart (reaching LIFT + EAR_GAP higher, for the ears): 6 points past the outer paws on
// each side.
export const BOUNDS = { x: 74, y: 20 - EAR_GAP, w: 244, h: 254 + EAR_GAP };
const GROW = 6;                  // pixels paint is grown past the part's outline before tracing (1.5 points)

// Only the right hind leg: it's the one that stretches out to press a key. (No pose shows the left one.)
const COLUMNS = {
  leftArmFront: 106, leftArmBack: 82,
  rightArmFront: 246, rightArmBack: 270, rightHindFront: 294,
};

export const MIRROR = {
  head: "head", belly: "belly", leftEar: "rightEar", rightEar: "leftEar",
  leftArmFront: "rightArmFront", rightArmFront: "leftArmFront", leftArmBack: "rightArmBack", rightArmBack: "leftArmBack",
  rightHindFront: null, tail: null,
};

/** The parts on the sheet, in the order they are hit-tested and listed. */
export const SHEET_PARTS = ["leftEar", "rightEar", "head", "belly", "leftArmFront", "leftArmBack",
  "rightArmFront", "rightArmBack", "rightHindFront", "tail"];

// The ear's outline at rest, head-local (as the renderer draws it), and its corners.
function earPath(isLeft) {
  const sign = isLeft ? -1 : 1, [ib, ob, tp] = restEar(isLeft);
  const tL = { x: tp.x - sign * 3.8, y: tp.y + 2.8 }, tR = { x: tp.x + sign * 3.8, y: tp.y + 3.2 };
  const off = { x: HC.x, y: HC.y };
  const P = (q) => [q.x + off.x, q.y + off.y];
  const path = new Path2D();
  path.moveTo(...P(ib));
  path.quadraticCurveTo(...P({ x: (ib.x + tL.x) / 2 - sign * 1.5, y: (ib.y + tL.y) / 2 - 2 }), ...P(tL));
  path.quadraticCurveTo(...P({ x: tp.x, y: tp.y - 2.2 }), ...P(tR));
  path.quadraticCurveTo(...P({ x: (ob.x + tR.x) / 2 + sign * 2.5, y: (ob.y + tR.y) / 2 - 2 }), ...P(ob));
  path.closePath();
  return { path, off };
}

/** Builds the sheet's parts. `outline` is the resting cat's outline (renderer.catOutline). */
export function makeParts(outline) {
  const parts = {};
  // The head: its ball's map, a rectangle off the sheet (painted through the turned ball, see editor.js).
  const M = HEAD_MAP, headOutline = new Path2D();
  headOutline.rect(M.x, M.y, M.w, M.h);
  parts.head = {
    name: "head", kind: "surface", box: { x: M.x - 3, y: M.y - 3, w: M.w + 6, h: M.h + 6 }, outline: headOutline,
    toGrid: (x, y) => [((x - M.x) / M.w) * 100, ((y - M.y) / M.h) * 100],
    fromGrid: (u, v) => [M.x + (u / 100) * M.w, M.y + (v / 100) * M.h],
    clip: (ctx) => ctx.clip(headOutline), throughView: true,
  };
  // The body: the cat's outline from the middle of the head down, with the tucked hind paws. Its paint moves with the
  // body, but its edge near the neck moves with the head: paint that reaches the edge is carried on over everywhere
  // that edge can go (the strip `reach` adds, see fillBand), so no base fur shows there when the head turns.
  const bellyOutline = withPaws(outline);
  parts.belly = {
    name: "belly", kind: "surface", box: { x: 112, y: BODY_TOP - 2, w: 144, h: SEAT.y + 18 - HC.y + 2 }, outline: bellyOutline,
    reach: bodyReach(),
    region: (x, y) => y >= BODY_TOP,
    toGrid: (x, y) => [(x - SEAT.x + 52) / 1.04, (y - SEAT.y + 62) / 0.76],
    fromGrid: (u, v) => [SEAT.x - 52 + u * 1.04, SEAT.y - 62 + v * 0.76],
    clip: (ctx) => { ctx.beginPath(); ctx.rect(100, BODY_TOP, 168, 200); ctx.clip(); ctx.clip(bellyOutline); },
  };
  for (const isLeft of [true, false]) {
    const name = isLeft ? "leftEar" : "rightEar", { path, off } = earPath(isLeft), [inner, outer, tip] = restEar(isLeft);
    const mid = { x: (inner.x + outer.x) / 2, y: (inner.y + outer.y) / 2 };
    // grid → head-local: inner + (outer − inner)·u/100 + (tip − mid)·1.08·v/100; inverted for the other way.
    const ax = (outer.x - inner.x) / 100, ay = (outer.y - inner.y) / 100, bx = ((tip.x - mid.x) * 1.08) / 100, by = ((tip.y - mid.y) * 1.08) / 100;
    const det = ax * by - bx * ay;
    parts[name] = {
      name, kind: "ear", outline: path,
      box: { x: isLeft ? 128 : 192, y: 66, w: 48, h: 72 }, throughView: true,
      toGrid: (x, y) => { const lx = x - off.x - inner.x, ly = y - off.y - inner.y; return [(lx * by - ly * bx) / det, (ax * ly - ay * lx) / det]; },
      fromGrid: (u, v) => [off.x + inner.x + ax * u + bx * v, off.y + inner.y + ay * u + by * v],
      clip: (ctx) => ctx.clip(path),
    };
  }
  for (const [name, x0] of Object.entries(COLUMNS)) {
    const left = name.startsWith("left");
    // One outline: down the leg's sides to where they meet the paw, then round the paw.
    const pawRy = ((1 - PAW.from) * LEG.h) / 2, pawCy = LEG.top + LEG.h - pawRy, pawRx = (LEG.w * PAW.wide) / 2;
    const c = LEG.w / 2 / pawRx, meet = pawCy - pawRy * Math.sqrt(1 - c * c);
    const path = new Path2D();
    path.moveTo(x0, LEG.top); path.lineTo(x0 + LEG.w, LEG.top); path.lineTo(x0 + LEG.w, meet);
    path.ellipse(x0 + LEG.w / 2, pawCy, pawRx, pawRy, 0, -Math.acos(c), Math.PI + Math.acos(c));
    path.closePath();
    // u: shoulder or hip (0, top) to the tip of the paw (100, bottom); v: the inner edge (toward the cat's middle) to
    // the outer one.
    parts[name] = {
      name, kind: "bending", outline: path, box: { x: x0 - 4, y: LEG.top - 4, w: LEG.w + 8, h: LEG.h + 8 },
      toGrid: (x, y) => [((y - LEG.top) / LEG.h) * 100, ((left ? x0 + LEG.w - x : x - x0) / LEG.w) * 100],
      fromGrid: (u, v) => [left ? x0 + LEG.w - (v / 100) * LEG.w : x0 + (v / 100) * LEG.w, LEG.top + (u / 100) * LEG.h],
      clip: (ctx) => ctx.clip(path), pad: name.includes("Back"), label: { x: x0 + LEG.w / 2, y: LEG.top - 6 },
    };
  }
  {
    const path = new Path2D(), r = TAIL.h / 2;
    path.moveTo(TAIL.x, TAIL.y); path.lineTo(TAIL.x + TAIL.w - r, TAIL.y);
    path.arc(TAIL.x + TAIL.w - r, TAIL.y + r, r, -Math.PI / 2, Math.PI / 2); path.lineTo(TAIL.x, TAIL.y + TAIL.h); path.closePath();
    parts.tail = {
      name: "tail", kind: "bending", outline: path, box: { x: TAIL.x - 4, y: TAIL.y - 4, w: TAIL.w + 8, h: TAIL.h + 8 },
      toGrid: (x, y) => [((x - TAIL.x) / TAIL.w) * 100, ((y - TAIL.y) / TAIL.h) * 100],
      fromGrid: (u, v) => [TAIL.x + (u / 100) * TAIL.w, TAIL.y + (v / 100) * TAIL.h],
      clip: (ctx) => ctx.clip(path), label: { x: TAIL.x + TAIL.w / 2, y: TAIL.y - 6 },
    };
  }
  for (const part of Object.values(parts)) setUpRaster(part);
  return parts;
}

/** A copy of the cat's outline with the tucked hind paws added (both go round the same way, so they add up). */
export function withPaws(outline) {
  const path = new Path2D(outline);
  for (const paw of TUCKED_PAWS) {
    const cx = SEAT.x + paw.x + paw.w / 2, cy = SEAT.y + paw.y + paw.h / 2;
    path.moveTo(cx + paw.w / 2, cy);
    path.ellipse(cx, cy, paw.w / 2, paw.h / 2, 0, 0, Math.PI * 2);
  }
  return path;
}

// Everywhere the cat's outline can be, seen from its body: the outline in the head turns, tilts and lifts and the body
// leans and squashes the cat really makes (as physics.js ties them together: the head tilts with its turn and the
// body's lean, or up to 0.18 while being petted; it drops for typing, sleep and hunting, and hunting squashes the body),
// each brought back to the body at rest. (The body's paint moves with the body; the outline near the neck moves with
// the head, so it can stand up to about 14 points off the body's edge at rest.)
function bodyReach() {
  const reach = new Path2D(), p = new CatPhysics();
  const add = (yaw, pitch, tilt, lean, hunt, lift, breath) => {
    p.headYaw.value = yaw; p.headPitch.value = pitch; p.headTilt.value = tilt; p.bodyTilt.value = lean;
    p.bodySquash.value = 1 - hunt * 0.11; p.headOffsetY.value = lift; p.time = breath > 0 ? Math.PI / 4.2 : (3 * Math.PI) / 4.2;
    const sx = 1 + (1 - p.bodySquash.value) * 0.55, seatX = SEAT.x + p.bodyShiftX.value;
    const back = new DOMMatrix().translate(SEAT.x, SEAT.y).scale(1 / sx, 1 / p.bodySquash.value)
      .rotate((-lean * 180) / Math.PI).translate(-seatX, -SEAT.y);
    reach.addPath(catOutline(p), back);
  };
  // The outline moves smoothly between these, so its farthest places are in the set. (Checked: more steps in between
  // give the same strip.)
  for (const yaw of [-1, 0, 1]) for (const pitch of [-1, 1]) for (const lean of [-0.12, 0.12]) for (const breath of [-1, 1]) {
    for (const hunt of [0, 1]) for (const lift of hunt ? [10.5] : [0, 3.5, 5]) {
      add(yaw, pitch, lean * 0.45 + yaw * (0.11 + hunt * 0.05) - yaw * pitch * 0.04, lean, hunt, lift, breath);
    }
    for (const tilt of [-0.18, 0.18]) add(yaw, pitch, tilt, lean, 0, 5, breath);   // petted: the head tilts toward the hand
  }
  return reach;
}

// Each part's paint: one color number per pixel over its box, plus where the part is (`inside`) and where paint may be
// grown before tracing (`growInto`: outside the cat). A part with a `reach` also gets `band`: the pixels its outline
// can move over (outside it at rest), filled from the paint at its edge.
function setUpRaster(part) {
  const w = Math.ceil(part.box.w * RES), h = Math.ceil(part.box.h * RES);
  part.w = w; part.h = h;
  part.paint = new Uint16Array(w * h);   // palette numbers: colors aren't limited, so more than 255 of them
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  const maskOf = (draw) => {
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, w, h);
    ctx.setTransform(RES, 0, 0, RES, -part.box.x * RES, -part.box.y * RES);
    ctx.save(); draw(); ctx.restore();
    const d = ctx.getImageData(0, 0, w, h).data, m = new Uint8Array(w * h);
    for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3] >= 128 ? 1 : 0;
    return m;
  };
  // Both from the same outline, so no pixel along its soft edge is neither in the part nor free to grow into (such a
  // pixel would leave a one-pixel hole in the paint). The body is cut straight across at the middle of the head.
  const shape = maskOf(() => { ctx.fillStyle = "#000"; ctx.fill(part.outline); });
  const inRegion = (i) => !part.region || part.region(part.box.x + ((i % w) + 0.5) / RES, part.box.y + (((i / w) | 0) + 0.5) / RES);
  part.inside = shape.map((v, i) => (v && inRegion(i) ? 1 : 0));
  part.growInto = shape.map((v) => 1 - v);
  if (part.reach) {
    const reach = maskOf(() => { ctx.fillStyle = "#000"; ctx.fill(part.reach); });
    part.band = reach.map((v, i) => (v && !shape[i] && inRegion(i) ? 1 : 0));
    // Its own pixels next to the strip, where the strip's paint comes from.
    const edge = [];
    for (let i = 0; i < w * h; i++) {
      if (!part.inside[i]) continue;
      const x = i % w;
      if ((x > 0 && part.band[i - 1]) || (x < w - 1 && part.band[i + 1]) || (i >= w && part.band[i - w]) || (i + w < w * h && part.band[i + w])) edge.push(i);
    }
    part.bandEdge = Int32Array.from(edge);
    // Traced with the strip as part of the part, grown on past it.
    part.traceInside = part.inside.map((v, i) => v | part.band[i]);
    part.traceGrow = part.growInto.map((v, i) => (part.band[i] ? 0 : v));
  }
  part.layer = c;   // reused to show the paint
  part.counts = new Map();
}

/** The part under a sheet point, if any (of the parts laid on the sheet: not the head and ears, see editor.js). */
export function partAt(parts, x, y) {
  for (const name of SHEET_PARTS) {
    if (parts[name].throughView) continue;
    const p = parts[name], px = Math.floor((x - p.box.x) * RES), py = Math.floor((y - p.box.y) * RES);
    if (px >= 0 && py >= 0 && px < p.w && py < p.h && p.inside[py * p.w + px]) return p;
  }
  return null;
}

/**
 * Paints a round dab of `color` (0 erases) on every part laid on the sheet that it touches, except parts in `skip` and
 * pixels `allow(part, x, y)` refuses. Returns the parts it changed and the parts it left alone because they already
 * have `maxColors(part)` other colors.
 */
export function dab(parts, x, y, radius, color, maxColors, skip, allow) {
  const changed = new Set(), full = new Set();
  for (const name of SHEET_PARTS) {
    const p = parts[name];
    if (p.throughView || (skip && skip.has(name))) continue;
    const bx = (x - p.box.x) * RES, by = (y - p.box.y) * RES, r = radius * RES;
    const x0 = Math.max(0, Math.floor(bx - r)), x1 = Math.min(p.w - 1, Math.ceil(bx + r));
    const y0 = Math.max(0, Math.floor(by - r)), y1 = Math.min(p.h - 1, Math.ceil(by + r));
    if (x0 > x1 || y0 > y1) continue;
    if (color && !p.counts.has(color) && p.counts.size >= maxColors(p)) {
      // Only refuse when the dab would really land on this part.
      let lands = false;
      for (let py = y0; py <= y1 && !lands; py++) for (let px = x0; px <= x1; px++) {
        if ((px + 0.5 - bx) ** 2 + (py + 0.5 - by) ** 2 <= r * r && p.inside[py * p.w + px]
            && (!allow || allow(p, p.box.x + (px + 0.5) / RES, p.box.y + (py + 0.5) / RES))) { lands = true; break; }
      }
      if (lands) full.add(name);
      continue;
    }
    let any = false;
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        if ((px + 0.5 - bx) ** 2 + (py + 0.5 - by) ** 2 > r * r) continue;
        const i = py * p.w + px;
        if (!p.inside[i] || p.paint[i] === color) continue;
        if (allow && !allow(p, p.box.x + (px + 0.5) / RES, p.box.y + (py + 0.5) / RES)) continue;
        const old = p.paint[i];
        if (old) { const n = p.counts.get(old) - 1; if (n) p.counts.set(old, n); else p.counts.delete(old); }
        if (color) p.counts.set(color, (p.counts.get(color) || 0) + 1);
        p.paint[i] = color;
        any = true;
      }
    }
    if (any) changed.add(name);
  }
  return { changed, full };
}

const EDGE_VOTE = Math.round(1.5 * RES);   // pixels: paint narrower than about this at the edge isn't carried out

/** Fills a part's strip (see setUpRaster) from its edge: each strip pixel takes the paint (or no paint) of the nearest
 *  edge pixel, so paint that reaches the edge goes straight on out. Call after the part's paint changes. */
export function fillBand(part) {
  if (!part.band) return;
  const { band, paint, w } = part, n = band.length;
  const seen = part.bandSeen || (part.bandSeen = new Uint8Array(n)), queue = part.bandQueue || (part.bandQueue = new Int32Array(n));
  const carry = part.bandCarry || (part.bandCarry = new Uint16Array(n)), { inside } = part, h = n / w, count = new Map();
  seen.fill(0);
  for (let i = 0; i < n; i++) if (band[i]) paint[i] = 0;
  let head = 0, tail = 0;
  for (const i of part.bandEdge) {
    // What an edge pixel passes on: the most common paint among the part's pixels within EDGE_VOTE of it (its own on a
    // tie), so where a brush or the eraser only just touched the edge, the stray pixels don't become lines across.
    count.clear();
    const x0 = i % w, y0 = (i / w) | 0;
    for (let y = Math.max(0, y0 - EDGE_VOTE); y <= Math.min(h - 1, y0 + EDGE_VOTE); y++) {
      for (let x = Math.max(0, x0 - EDGE_VOTE); x <= Math.min(w - 1, x0 + EDGE_VOTE); x++) {
        const j = y * w + x;
        if (inside[j] && (x - x0) ** 2 + (y - y0) ** 2 <= EDGE_VOTE * EDGE_VOTE) count.set(paint[j], (count.get(paint[j]) || 0) + 1);
      }
    }
    let best = paint[i], most = count.get(best) || 0;
    for (const [c, k] of count) if (k > most) { most = k; best = c; }
    seen[i] = 1; carry[i] = best; queue[tail++] = i;
  }
  const reach = (j, c) => { if (band[j] && !seen[j]) { seen[j] = 1; paint[j] = c; carry[j] = c; queue[tail++] = j; } };
  while (head < tail) {   // nearest first: every edge pixel spreads one step before any spreads two
    const i = queue[head++], x = i % w, c = carry[i];
    if (x > 0) reach(i - 1, c);
    if (x < w - 1) reach(i + 1, c);
    if (i >= w) reach(i - w, c);
    if (i + w < n) reach(i + w, c);
  }
}

/** Counts the colors of a part again (after undo or loading). */
export function recount(part) {
  part.counts = new Map();
  for (let i = 0; i < part.paint.length; i++) {
    const c = part.paint[i];
    if (c && part.inside[i]) part.counts.set(c, (part.counts.get(c) || 0) + 1);
  }
}

/** Shows a part's paint in its layer canvas (`palette[n]` = [r, g, b, a] in 0–255), its strip filled first. */
export function refreshLayer(part, palette) {
  fillBand(part);
  const ctx = part.layer.getContext("2d");
  const img = ctx.createImageData(part.w, part.h), d = img.data;
  for (let i = 0; i < part.paint.length; i++) {
    const c = part.paint[i];
    if (!c || !(part.inside[i] || (part.band && part.band[i]))) continue;
    const rgba = palette[c];
    d[i * 4] = rgba[0]; d[i * 4 + 1] = rgba[1]; d[i * 4 + 2] = rgba[2]; d[i * 4 + 3] = rgba[3];
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.putImageData(img, 0, 0);
}

/** Paints a look's shapes for one part into its pixels (later shapes on top; fills even-odd, strokes by width).
 *  `colorOf(rgba)` gives the palette number for a color. A pixel holds one color, so a see-through color over paint
 *  already there gets `over(under, rgba)`: the two mixed, as the apps draw it (the Orange & white's stripes over its
 *  orange; the tracer puts the orange back under them). Over no paint it stays see-through: the cat's fur shows.
 *  Each shape only visits the pixels near it: a file may hold one line of tens of thousands of points. */
export function rasterizeShapes(part, shapes, colorOf, over) {
  part.paint.fill(0);
  const done = new Uint32Array(part.w * part.h);   // the last shape (its number + 1) that reached each pixel
  shapes.forEach((shape, k) => {
    const rgba = shape.fill || shape.stroke, color = colorOf(rgba);
    const mixed = rgba.a < 255 && over ? new Map() : null;   // under → the mix, once each
    const paintOver = (under) => {
      if (!mixed.has(under)) mixed.set(under, over(under, rgba));
      return mixed.get(under);
    };
    const paint = (i) => {   // once per pixel and shape, so a see-through color is mixed in once
      if (done[i] === k + 1) return;
      done[i] = k + 1;
      if (part.inside[i]) part.paint[i] = mixed && part.paint[i] ? paintOver(part.paint[i]) : color;
    };
    const rings = [shape.points, ...(shape.holes || [])].map((r) => r.map(([u, v]) => part.fromGrid(u, v)));
    if (shape.fill) fillPixels(part, rings, paint);
    else strokePixels(part, rings[0], shape.width / 2, paint, done, k + 1);
  });
  recount(part);
}

// A pixel's center in sheet points.
const centerX = (part, px) => part.box.x + (px + 0.5) / RES;
const centerY = (part, py) => part.box.y + (py + 0.5) / RES;

/** Calls `paint(i)` for each pixel whose center is inside the rings (even-odd), one row at a time: a pixel is in when
 *  an odd number of edges cross its row to its right. */
function fillPixels(part, rings, paint) {
  const { w, h } = part;
  for (let py = 0; py < h; py++) {
    const y = centerY(part, py), xs = [];
    for (const ring of rings) {
      for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
        const [ax, ay] = ring[a], [bx, by] = ring[b];
        if ((ay > y) !== (by > y)) xs.push(((bx - ax) * (y - ay)) / (by - ay) + ax);
      }
    }
    if (!xs.length) continue;
    xs.sort((p, q) => p - q);
    // The pixels from the j-th crossing to the next have n − j crossings to their right.
    let from = 0;
    for (let j = 0; j <= xs.length; j++) {
      const to = j < xs.length ? firstPixelFrom(part, xs[j]) : w;
      if ((xs.length - j) % 2) for (let px = from; px < to; px++) paint(py * w + px);
      from = Math.max(from, to);
    }
  }
}

// The first pixel whose center is not left of `x` (0..w).
function firstPixelFrom(part, x) {
  let px = Math.min(part.w, Math.max(0, Math.ceil((x - part.box.x) * RES - 0.5)));
  while (px > 0 && !(centerX(part, px - 1) < x)) px--;
  while (px < part.w && centerX(part, px) < x) px++;
  return px;
}

/** Calls `paint(i)` for each pixel whose center is within `half` of the line through `points`, one piece at a time,
 *  testing only the rows the piece reaches and, in each row, the stretch of the piece that comes within `half` of it.
 *  Pixels already painted by this shape (`done[i] === mark`) are skipped. */
function strokePixels(part, points, half, paint, done, mark) {
  const { w, h } = part, slack = 1 / RES;   // one pixel more each way, against rounding
  const rowOf = (y) => (y - part.box.y) * RES - 0.5, colOf = (x) => (x - part.box.x) * RES - 0.5;
  for (let a = 0; a + 1 < points.length; a++) {
    const [ax, ay] = points[a], [bx, by] = points[a + 1], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const top = Math.max(0, Math.floor(rowOf(Math.min(ay, by) - half - slack)));
    const bottom = Math.min(h - 1, Math.ceil(rowOf(Math.max(ay, by) + half + slack)));
    for (let py = top; py <= bottom; py++) {
      const y = centerY(part, py);
      // The part of the piece within `half` of this row, as a range of x.
      let t0 = 0, t1 = 1;
      if (dy) {
        const s0 = (y - half - slack - ay) / dy, s1 = (y + half + slack - ay) / dy;
        t0 = Math.max(0, Math.min(s0, s1)); t1 = Math.min(1, Math.max(s0, s1));
        if (t0 > t1) continue;
      } else if (Math.abs(ay - y) > half + slack) continue;
      const x0 = ax + t0 * dx, x1 = ax + t1 * dx;
      const left = Math.max(0, Math.floor(colOf(Math.min(x0, x1) - half - slack)));
      const right = Math.min(w - 1, Math.ceil(colOf(Math.max(x0, x1) + half + slack)));
      for (let px = left; px <= right; px++) {
        const i = py * w + px;
        if (done[i] === mark) continue;
        const x = centerX(part, px);
        const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
        if ((ax + t * dx - x) ** 2 + (ay + t * dy - y) ** 2 <= half * half) paint(i);
      }
    }
  }
}

export { GROW };
