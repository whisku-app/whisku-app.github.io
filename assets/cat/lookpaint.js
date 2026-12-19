// A look (a .whiskulook file read by lookfile.js), ready to draw: the same steps as the app's LookPaint.swift.
// Every shape is cut into points once, exactly as the checker counts them; drawing then only moves points: the belly
// and ears with one affine transform each, the head point by point as a ball that turns (headBall), legs and the tail
// point by point along their bent shape.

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
        } else if (part === "head") {
          piece.ball = rings.map((r) => r.map(([u, v]) => headBallPoint(u, v)));
        } else {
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

  /** The head paint on the head ball, turned as the head is this frame (yaw and pitch as for the eyes), tilted and
   *  moved to the head center. Paint turned behind the ball is cut off along its edge. */
  drawHead(ctx, center, yaw, pitch, tilt) {
    const list = this.pieces.head;
    if (!list) return;
    const view = new HeadView(yaw, pitch), c = Math.cos(tilt), s = Math.sin(tilt);
    for (const piece of list) {
      const path = new Path2D();
      for (const ring of piece.ball) {
        for (const run of piece.isStroke ? view.visibleRuns(ring) : [view.visibleRing(ring)]) {
          if (run.length < 2) continue;
          run.forEach(([x, y], i) => { const px = center.x + x * c - y * s, py = center.y + x * s + y * c; if (i) path.lineTo(px, py); else path.moveTo(px, py); });
          if (!piece.isStroke) path.closePath();
        }
      }
      paintPath(ctx, piece, path);
    }
  }

  /** The head ball's edge as seen this frame, added to the path being built (belly paint goes round it). */
  static addHeadEdge(ctx, center, yaw, pitch, tilt) {
    const view = new HeadView(yaw, pitch), c = Math.cos(tilt), s = Math.sin(tilt);
    for (let i = 0; i < 72; i++) {
      const [x, y] = view.edge((i / 72) * 2 * Math.PI), px = center.x + x * c - y * s, py = center.y + x * s + y * c;
      if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    }
    ctx.closePath();
  }

  /** The belly's paint on the tucked hind paws (the caller has moved to body-local space and clipped to the paws). */
  drawPawPaint(ctx) { for (const piece of this.pawPieces) paintPath(ctx, piece, piece.path); }
}

/** The tucked hind paws, body-local (the renderer draws them here). Part of the look format: they show the belly's
 *  paint. */
export const TUCKED_PAWS = [{ x: -35, y: 3, w: 17, h: 11 }, { x: 18, y: 3, w: 17, h: 11 }];

/** The head paint's ball (see the app's LookPaint.swift HeadBall: part of the look format): an egg shape round the head
 *  center, 46 to each side, 40 up, 30 down to under the chin, 29.6 deep (the eyes sit on it). Laid out flat, u runs round
 *  it from 100° left of the middle of the face (0) to 100° right (100), v from 75° up (0) to under the chin (100). */
export const HEAD_BALL = { side: 46, up: 40, down: 30, deep: 29.6, round: 100, top: -75, bottom: 90 };

/** A head grid point on the ball, head-local [x, y, z] (z toward the viewer). */
export function headBallPoint(u, v) {
  const B = HEAD_BALL, th = ((u / 100 - 0.5) * 2 * B.round * Math.PI) / 180, ph = ((B.top + (v / 100) * (B.bottom - B.top)) * Math.PI) / 180;
  return [B.side * Math.sin(th) * Math.cos(ph), (ph < 0 ? B.up : B.down) * Math.sin(ph), B.deep * Math.cos(th) * Math.cos(ph)];
}

const wrap = (a) => { let d = a % (2 * Math.PI); if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; return d; };

/** The ball turned as the head is (the same turn as projectHead3D). */
export class HeadView {
  constructor(yaw, pitch) { this.cy = Math.cos(yaw); this.sy = Math.sin(yaw); this.cp = Math.cos(pitch); this.sp = Math.sin(pitch); }

  turn([x, y, z]) {
    const x1 = x * this.cy + z * this.sy, z1 = -x * this.sy + z * this.cy;
    return [x1, y * this.cp + z1 * this.sp, -y * this.sp + z1 * this.cp];
  }

  /** The ball's edge as seen now, in the direction `angle` from the center. */
  edge(angle) {
    const ca = Math.cos(angle), sa = Math.sin(angle), B = HEAD_BALL;
    const x = ca * this.cy - sa * this.sp * this.sy, y = sa * this.cp, z = ca * this.sy + sa * this.sp * this.cy;
    const r = 1 / Math.sqrt((x / B.side) ** 2 + (y / (y < 0 ? B.up : B.down)) ** 2 + (z / B.deep) ** 2);
    return [r * ca, r * sa];
  }

  /** A closed ring as seen: the part in front, and the ball's edge where it goes behind (the way the hidden part goes round). */
  visibleRing(ring) {
    const p = ring.map((q) => this.turn(q)), n = p.length;
    const start = p.findIndex((q) => q[2] >= 0);
    if (start < 0) return [];
    if (!p.some((q) => q[2] < 0)) return p.map((q) => [q[0], q[1]]);
    const out = [];
    let exitAngle = 0, sweep = 0, last = 0;
    for (let k = 0; k < n; k++) {
      const a = p[(start + k) % n], b = p[(start + k + 1) % n];
      if (a[2] >= 0) out.push([a[0], a[1]]);
      if ((a[2] >= 0) === (b[2] >= 0)) {
        if (b[2] < 0) { const ang = Math.atan2(b[1], b[0]); sweep += wrap(ang - last); last = ang; }
        continue;
      }
      const t = a[2] / (a[2] - b[2]), c = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      if (a[2] >= 0) {
        out.push(c);
        exitAngle = Math.atan2(c[1], c[0]); last = exitAngle; sweep = 0;
        const ang = Math.atan2(b[1], b[0]); sweep += wrap(ang - last); last = ang;
      } else {
        sweep += wrap(Math.atan2(c[1], c[0]) - last);
        const steps = Math.max(1, Math.floor(Math.abs(sweep) / ((5 * Math.PI) / 180)));
        for (let j = 1; j < steps; j++) out.push(this.edge(exitAngle + (sweep * j) / steps));
        out.push(c);
      }
    }
    return out;
  }

  /** A line as seen: its pieces in front of the ball. */
  visibleRuns(line) {
    const runs = [];
    let run = [];
    for (let i = 0; i < line.length; i++) {
      const a = this.turn(line[i]);
      if (a[2] >= 0) run.push([a[0], a[1]]);
      if (i + 1 >= line.length) break;
      const b = this.turn(line[i + 1]);
      if ((a[2] >= 0) !== (b[2] >= 0)) {
        const t = a[2] / (a[2] - b[2]);
        run.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        if (a[2] >= 0) { runs.push(run); run = []; }
      }
    }
    if (run.length) runs.push(run);
    return runs;
  }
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
