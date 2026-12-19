// The paint sheet, in cat points (as on the cat's 360 × 320 canvas): the resting cat itself in the middle (its head,
// ears and body, painted as they look; the editor turns the head), and the legs and the tail laid out straight beside
// it. The head's paint is kept on its ball's map (HEAD_MAP, not shown: the editor maps the brush onto the turned ball),
// the ears' and body's paint where they sit at rest. The sheet is symmetric about x = 184, the cat's middle.

import { restEar, TUCKED_PAWS } from "../cat/lookpaint.js";

export const RES = 4;            // paint pixels per cat point
export const MID = 184;          // the mirror line
export const HC = { x: 184, y: 126 };   // the resting head center (with no breath)
const SEAT = { x: 184, y: 226 };
// Where the head's paint is kept: its grid at its size at rest (166 × 93), in a space of its own off the sheet.
export const HEAD_MAP = { x: 1000, y: 0, w: 166, h: 93 };
export const BODY_TOP = HC.y;    // the body's paint reaches up to the middle of the head (v −50); the head covers it there
// With the head apart (the editor's default), the head and ears are shown this much higher, so the body is seen whole:
// its paint behind the head too. 35 points is as far below its middle as the head ever reaches, plus a gap of 7.
export const LIFT = 42;
const EAR_LIFT = { x: 0, y: 0 };
const LEG = { w: 16, h: 60, top: 128 }, TAIL = { x: 149, y: 256, w: 70, h: 11 };
// The paw, as in the poses: it fills the last quarter of the leg (u 76–100) and is about a quarter wider than the leg
// (the sitting paw is 19 points wide on a 15-point leg), so paint there reaches past the leg's edges (v below 0, above 100).
const PAW = { from: 0.76, wide: 1.26 };
export const BOUNDS = { x: 50, y: 20, w: 268, h: 254 };   // the sheet's frame (with the head apart; see setApart)
/** Sets the sheet's frame for the head apart (reaching LIFT higher, for the ears) or on the body. */
export function setApart(apart) { Object.assign(BOUNDS, apart ? { y: 20, h: 254 } : { y: 60, h: 214 }); }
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
  const off = { x: HC.x + sign * EAR_LIFT.x, y: HC.y + EAR_LIFT.y };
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
  // The body: the cat's outline from the middle of the head down, with the tucked hind paws (both go round the same
  // way, so they add up).
  const bellyOutline = new Path2D(outline);
  for (const paw of TUCKED_PAWS) {
    const cx = SEAT.x + paw.x + paw.w / 2, cy = SEAT.y + paw.y + paw.h / 2;
    bellyOutline.moveTo(cx + paw.w / 2, cy);
    bellyOutline.ellipse(cx, cy, paw.w / 2, paw.h / 2, 0, 0, Math.PI * 2);
  }
  parts.belly = {
    name: "belly", kind: "surface", box: { x: 128, y: BODY_TOP - 2, w: 112, h: SEAT.y + 18 - HC.y + 2 }, outline: bellyOutline,
    region: (x, y) => y >= BODY_TOP,
    toGrid: (x, y) => [(x - SEAT.x + 52) / 1.04, (y - SEAT.y + 62) / 0.76],
    fromGrid: (u, v) => [SEAT.x - 52 + u * 1.04, SEAT.y - 62 + v * 0.76],
    clip: (ctx) => { ctx.beginPath(); ctx.rect(120, BODY_TOP, 128, 200); ctx.clip(); ctx.clip(bellyOutline); },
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

// Each part's paint: one color number per pixel over its box, plus where the part is (`inside`) and where paint may be
// grown before tracing (`growInto`: outside the cat).
function setUpRaster(part) {
  const w = Math.ceil(part.box.w * RES), h = Math.ceil(part.box.h * RES);
  part.w = w; part.h = h;
  part.paint = new Uint8Array(w * h);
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
  part.inside = shape.map((v, i) => (v && (!part.region || part.region(part.box.x + ((i % w) + 0.5) / RES, part.box.y + (((i / w) | 0) + 0.5) / RES)) ? 1 : 0));
  part.growInto = shape.map((v) => 1 - v);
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
        if ((px + 0.5 - bx) ** 2 + (py + 0.5 - by) ** 2 <= r * r && p.inside[py * p.w + px]) { lands = true; break; }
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

/** Counts the colors of a part again (after undo or loading). */
export function recount(part) {
  part.counts = new Map();
  for (let i = 0; i < part.paint.length; i++) {
    const c = part.paint[i];
    if (c && part.inside[i]) part.counts.set(c, (part.counts.get(c) || 0) + 1);
  }
}

/** Shows a part's paint in its layer canvas (`palette[n]` = [r, g, b, a] in 0–255). */
export function refreshLayer(part, palette) {
  const ctx = part.layer.getContext("2d");
  const img = ctx.createImageData(part.w, part.h), d = img.data;
  for (let i = 0; i < part.paint.length; i++) {
    const c = part.paint[i];
    if (!c || !part.inside[i]) continue;
    const rgba = palette[c];
    d[i * 4] = rgba[0]; d[i * 4 + 1] = rgba[1]; d[i * 4 + 2] = rgba[2]; d[i * 4 + 3] = rgba[3];
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.putImageData(img, 0, 0);
}

/** Paints a look's shapes for one part into its pixels (later shapes on top; fills even-odd, strokes by width).
 *  `colorOf(rgba)` gives the palette number for a color. */
export function rasterizeShapes(part, shapes, colorOf) {
  part.paint.fill(0);
  for (const shape of shapes) {
    const color = colorOf(shape.fill || shape.stroke);
    const rings = [shape.points, ...(shape.holes || [])].map((r) => r.map(([u, v]) => part.fromGrid(u, v)));
    for (let py = 0; py < part.h; py++) {
      for (let px = 0; px < part.w; px++) {
        const i = py * part.w + px;
        if (!part.inside[i]) continue;
        const x = part.box.x + (px + 0.5) / RES, y = part.box.y + (py + 0.5) / RES;
        let hit = false;
        if (shape.fill) {
          for (const ring of rings) {
            for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
              const [ax, ay] = ring[a], [bx, by] = ring[b];
              if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
            }
          }
        } else {
          const half = shape.width / 2;
          const ring = rings[0];
          for (let a = 0; a + 1 < ring.length && !hit; a++) {
            const [ax, ay] = ring[a], [bx, by] = ring[a + 1], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
            const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
            if ((ax + t * dx - x) ** 2 + (ay + t * dy - y) ** 2 <= half * half) hit = true;
          }
        }
        if (hit) part.paint[i] = color;
      }
    }
  }
  recount(part);
}

export { GROW };
