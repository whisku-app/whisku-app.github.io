// A look (a .whiskulook file read by lookfile.js), ready to draw: the same steps as the app's LookPaint.swift.
// Every shape is cut into points once, exactly as the checker counts them; drawing then only moves points: the belly
// and ears with one affine transform each, the head point by point around its rounded front, legs and the tail point
// by point along their bent shape.

import { centi, pieces, PART_INFO } from "./lookfile.js";

const COATS = { black: "classicBlack", siamese: "siamese", shorthair: "shorthair", orangeWhite: "orangeWhite" };
const toRGBA = (c) => [c.r / 255, c.g / 255, c.b / 255, c.a / 255];
const cssOf = (c) => `rgba(${c.r},${c.g},${c.b},${c.a / 255})`;

export class LookPaint {
  constructor(look) {
    this.look = look;
    this.coat = COATS[look.base];
    /** The look's colors (fur, nose, mouth, whiskers, outline, pads, eyes) as [r, g, b, a], 0–1. */
    this.colors = {};
    for (const [key, c] of Object.entries(look.colors || {})) this.colors[key] = toRGBA(c);
    /** part → pieces: { rings, isStroke, width, color (css), path (belly, back, ears: Path2D in rest units) } */
    this.pieces = {};
    /** Legs and tail: true when some paint could fall outside the drawn part, so it has to be clipped. */
    this.needsClip = {};
    for (const [part, shapes] of Object.entries(look.parts || {})) {
      if (!shapes.length) continue;
      const info = PART_INFO[part], bending = info.kind === "bending";
      const list = [];
      let clip = false;
      for (const shape of shapes) {
        const isFill = !!shape.fill;
        const split = shape.smooth || info.cutsEveryEdge || !isFill;   // as the checker counts drawn points
        let rings = [flatten(shape.points, isFill, shape.smooth, split, info.rest)];
        for (const hole of shape.holes || []) rings.push(flatten(hole, true, shape.smooth, split, info.rest));
        if (!isFill) clip = true;
        const piece = { rings, isStroke: !isFill, width: isFill ? 0 : shape.width, color: cssOf(isFill ? shape.fill : shape.stroke),
                        rgba: toRGBA(isFill ? shape.fill : shape.stroke), path: null };
        if (bending) {
          // Paint that stays inside the grid stays inside the leg (u up to 70: past that, a short arm's round paw
          // begins; the tail's round tip begins past about 90), so it needs no clip.
          const uMax = part === "tail" ? 90 : 70;
          if (rings.some((r) => r.some(([u, v]) => u < 0 || u > uMax || v < 0 || v > 100))) clip = true;
        } else if (part !== "head") {   // the head's points move one by one (drawMapped)
          piece.rings = rings.map((r) => r.map((g) => restPoint(part, g)));
          const path = new Path2D();
          for (const ring of piece.rings) {
            ring.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
            if (isFill) path.closePath();
          }
          piece.path = path;
        }
        list.push(piece);
      }
      this.pieces[part] = list;
      this.needsClip[part] = clip;
    }
    /** The belly pieces that reach the tucked hind paws (sitting), which show the belly's paint. */
    this.pawPieces = (this.pieces.belly || []).filter((piece) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const ring of piece.rings) for (const [x, y] of ring) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      const h = piece.width / 2;
      // Only touching doesn't count, as with CGRect.intersects in the app.
      return TUCKED_PAWS.some((p) => x1 + h > p.x && x0 - h < p.x + p.w && y1 + h > p.y && y0 - h < p.y + p.h);
    });
  }

  has(part) { return !!this.pieces[part]; }

  /** Belly, back or an ear: the prepared paths under one transform (rest cat units → canvas). */
  drawRigid(ctx, part, m) {
    const list = this.pieces[part];
    if (!list) return;
    ctx.save();
    ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
    for (const piece of list) paintPath(ctx, piece, piece.path);
    ctx.restore();
  }

  /** A leg or the tail: every point moved onto the bent shape. The caller clips when `needsClip` says so. */
  drawBending(ctx, part, grid) { this.drawMapped(ctx, part, (u, v) => grid.map(u, v)); }

  /** The head, a leg or the tail: every grid point moved by `map` (canvas points), this frame. */
  drawMapped(ctx, part, map) {
    for (const piece of this.pieces[part] || []) {
      const path = new Path2D();
      for (const ring of piece.rings) {
        ring.forEach((g, i) => { const q = map(g[0], g[1]); if (i) path.lineTo(q.x, q.y); else path.moveTo(q.x, q.y); });
        if (!piece.isStroke) path.closePath();
      }
      paintPath(ctx, piece, path);
    }
  }

  /** The belly's paint on the tucked hind paws (the caller has moved to body-local space and clipped to the paws). */
  drawPawPaint(ctx) { for (const piece of this.pawPieces) paintPath(ctx, piece, piece.path); }
}

/** The tucked hind paws, body-local (the renderer draws them here). Part of the look format: they show the belly's
 *  paint. */
export const TUCKED_PAWS = [{ x: -35, y: 3, w: 17, h: 11 }, { x: 18, y: 3, w: 17, h: 11 }];

/** How much a head-local point of the head paint turns with the head (see the app's LookPaint.swift headTurn): 1 in
 *  the middle of the face (it moves like the eyes), easing to 0 at the edge, where the outline hardly moves. */
export function headTurn(x, y) {
  const t = Math.min(1, Math.max(0, (1 - Math.hypot(x / 46, y / 40)) / 0.45));
  return t * t * (3 - 2 * t);
}

function paintPath(ctx, piece, path) {
  if (piece.isStroke) {
    ctx.strokeStyle = piece.color; ctx.lineWidth = piece.width; ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.stroke(path);
  } else {
    ctx.fillStyle = piece.color;
    ctx.fill(path, "evenodd");
  }
}

/** The points a ring or line is drawn with: smooth curves (uniform Catmull-Rom) and, where `split`, straight edges are
 *  cut into `pieces` pieces each; other straight edges keep their points. The count is always the checker's. */
export function flatten(ring, closed, smooth, split, size) {
  const n = ring.length;
  if (!split || n < 2) return ring;
  const at = (i) => (closed ? ring[((i % n) + n) % n] : ring[Math.max(0, Math.min(n - 1, i))]);
  const out = [];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    const k = pieces(centi(p2[0]) - centi(p1[0]), centi(p2[1]) - centi(p1[1]), size);
    for (let j = 0; j < k; j++) {
      const t = j / k;
      if (smooth) {
        const t2 = t * t, t3 = t2 * t;
        const cr = (a, b, c, d) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3);
        out.push([cr(p0[0], p1[0], p2[0], p3[0]), cr(p0[1], p1[1], p2[1], p3[1])]);
      } else {
        out.push([p1[0] + (p2[0] - p1[0]) * t, p1[1] + (p2[1] - p1[1]) * t]);
      }
    }
  }
  if (!closed) out.push(ring[n - 1]);
  return out;
}

/** Head, belly, back and ears: a grid point in the part's rest cat units (head: around the head center; body: the
 *  seat; ears: head-local at rest, no turn, fold or twitch). */
export function restPoint(part, [gx, gy]) {
  switch (part) {
    case "head": return [-52 + gx * 1.04, -46 + gy * 0.86];
    case "belly": case "back": return [-52 + gx * 1.04, -62 + gy * 0.76];
    case "leftEar": case "rightEar": {
      const [inner, outer, tip] = restEar(part === "leftEar");
      const mid = { x: (inner.x + outer.x) / 2, y: (inner.y + outer.y) / 2 };
      const u = gx / 100, v = (gy / 100) * 1.08;
      return [inner.x + (outer.x - inner.x) * u + (tip.x - mid.x) * v, inner.y + (outer.y - inner.y) * u + (tip.y - mid.y) * v];
    }
    default: return [gx, gy];
  }
}

/** An ear's corners at rest, head-local: inner base, outer base, tip. Part of the file format, so fixed here. */
export function restEar(isLeft) {
  const s = isLeft ? -1 : 1;
  return [{ x: s * 9, y: -16 }, { x: s * 35, y: -5 }, { x: s * 26.4189, y: -51.9424 }];
}

/** The canvas transform [a, b, c, d, e, f] that takes three points to three others. */
export function transform(a, b) {
  const ux = a[1].x - a[0].x, uy = a[1].y - a[0].y, vx = a[2].x - a[0].x, vy = a[2].y - a[0].y;
  const det = ux * vy - vx * uy || 1e-9;
  // inverse of [[ux, vx], [uy, vy]]
  const i00 = vy / det, i01 = -vx / det, i10 = -uy / det, i11 = ux / det;
  const bx = b[1].x - b[0].x, by = b[1].y - b[0].y, cx = b[2].x - b[0].x, cy = b[2].y - b[0].y;
  const m00 = bx * i00 + cx * i10, m01 = bx * i01 + cx * i11, m10 = by * i00 + cy * i10, m11 = by * i01 + cy * i11;
  return [m00, m10, m01, m11, b[0].x - (m00 * a[0].x + m01 * a[0].y), b[0].y - (m10 * a[0].x + m11 * a[0].y)];
}

/** Where a leg's or the tail's grid sits this frame. u runs along the center line by length, from the shoulder, hip or
 *  tail base (0) to the very tip (100); v runs across, from the inner edge (0) to the outer edge (100). Past either
 *  end, the grid goes on straight. */
export class LimbGrid {
  constructor(inner, outer, tipLength) {
    this.inner = inner; this.outer = outer;
    this.lengths = [];
    let sum = 0, last = null;
    const centers = [];
    for (let i = 0; i < inner.length; i++) {
      const c = { x: (inner[i].x + outer[i].x) / 2, y: (inner[i].y + outer[i].y) / 2 };
      if (last) sum += Math.hypot(c.x - last.x, c.y - last.y);
      centers.push(c); this.lengths.push(sum); last = c;
    }
    this.total = Math.max(0.001, sum + tipLength);
    const unit = (a, b) => { const l = Math.max(0.001, Math.hypot(b.x - a.x, b.y - a.y)); return { x: (b.x - a.x) / l, y: (b.y - a.y) / l }; };
    this.startDir = { x: 0, y: 1 }; this.endDir = { x: 0, y: 1 };
    if (centers.length >= 2) {
      this.startDir = unit(centers[0], centers[1]);
      this.endDir = unit(centers[centers.length - 2], centers[centers.length - 1]);
    }
  }

  map(gx, gy) {
    const s = (gx / 100) * this.total, w = gy / 100, { inner, outer, lengths } = this;
    const across = (i) => ({ x: inner[i].x + (outer[i].x - inner[i].x) * w, y: inner[i].y + (outer[i].y - inner[i].y) * w });
    const last = inner.length - 1;
    if (s <= 0) { const b = across(0); return { x: b.x + this.startDir.x * s, y: b.y + this.startDir.y * s }; }
    if (s >= lengths[last]) { const b = across(last), extra = s - lengths[last]; return { x: b.x + this.endDir.x * extra, y: b.y + this.endDir.y * extra }; }
    let lo = 0, hi = last;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (lengths[mid] <= s) lo = mid; else hi = mid; }
    const f = (s - lengths[lo]) / Math.max(0.001, lengths[hi] - lengths[lo]);
    const a = across(lo), b = across(hi);
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
  }
}
