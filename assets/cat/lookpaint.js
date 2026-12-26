// A look (a .whiskulook file read by lookfile.js), ready to draw: the same steps as the app's LookPaint.swift.
// Every shape is cut into points once, exactly as the checker counts them; drawing then only moves points: the belly
// and ears with one affine transform each, the head point by point as a ball that turns (headBall), legs and the tail
// point by point along their bent shape.

import { centi, pieces, headPieces, wholeFill, PART_INFO, HEAD_BALL, headBallPoint, headGridPoint, builtinLook } from "./lookfile.js";
import * as gpu from "./gpupaint.js";
export { HEAD_BALL, headBallPoint, headGridPoint };

const COATS = { black: "classicBlack", siamese: "siamese", shorthair: "shorthair", orangeWhite: "orangeWhite", blank: "classicBlack" };
/** A base cat's own colors where it has some besides its coat's: Blank is the black cat in white, with gray whiskers,
 *  leg lines and outline. A look's own colors replace them. Same as LookPaint.baseColors in the app. */
export const BASE_COLORS = { blank: { fur: "#FFFFFF", whiskers: "#8A8F96", outline: "#B4B9BF", bodyOutline: "#9AA0A6" } };
const rgbaOf = (hex) => ({ r: parseInt(hex.slice(1, 3), 16), g: parseInt(hex.slice(3, 5), 16), b: parseInt(hex.slice(5, 7), 16), a: 255 });
const toRGBA = (c) => [c.r / 255, c.g / 255, c.b / 255, c.a / 255];

// The built-in Shorthair and Orange & white are looks (lookfile.js builtinLook).
const builtinPaints = {};
/** The Shorthair's or the Orange & white's built-in look as a LookPaint (kept), or null for the other cats. Drawn in
 *  2D: their paint is fills only and looks the same as with WebGL2, which costs more CPU for them (the review agent,
 *  the home page with the Shorthair: 3.2–4.2 s of CPU in 10 s with WebGL2, 2.7–3.0 s in 2D). */
export function builtinPaint(coat) {
  if (!builtinLook(coat)) return null;
  if (!builtinPaints[coat]) {
    const paint = new LookPaint(builtinLook(coat));
    paint.baseCoat = coat; paint.allowsGPU = false;
    builtinPaints[coat] = paint;
  }
  return builtinPaints[coat];
}
const cssOf = (c) => `rgba(${c.r},${c.g},${c.b},${c.a / 255})`;

/** A shape's rings as drawn, in grid units: smooth curves and, where the checker counts them so, straight edges cut
 *  into points (flatten). */
function shapeRings(shape, part) {
  const info = PART_INFO[part], isFill = !!shape.fill, head = part === "head";
  const split = shape.smooth || info.cutsEveryEdge || !isFill;   // as the checker counts drawn points
  const rings = [flatten(shape.points, isFill, shape.smooth, split, info.rest, head)];
  for (const hole of shape.holes || []) rings.push(flatten(hole, true, shape.smooth, split, info.rest, head));
  return rings;
}

/** Whether belly rings (rest units) drawn `width` wide reach the tucked hind paws. Only touching doesn't count, as
 *  with CGRect.intersects in the app. */
function reachesPaws(rings, width) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const ring of rings) for (const [x, y] of ring) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const h = width / 2;
  return TUCKED_PAWS.some((p) => x1 + h > p.x && x0 - h < p.x + p.w && y1 + h > p.y && y0 - h < p.y + p.h);
}

export class LookPaint {
  constructor(look) {
    this.look = look;
    // On a Shorthair or Orange & white base, the built-in look's colors and paint come first (their pattern is paint),
    // and the cat is drawn as the black cat's shape in those colors. `baseCoat` is the cat it starts from (its face).
    const builtin = builtinLook(look.base);
    this.baseCoat = COATS[look.base];
    this.coat = builtin ? "classicBlack" : this.baseCoat;
    /** The look's colors (fur, nose, mouth, whiskers, outline, pads, eyes) as [r, g, b, a], 0–1, over its base's own. */
    this.colors = {};
    for (const [key, c] of Object.entries(builtin?.colors || {})) this.colors[key] = toRGBA(c);
    for (const [key, hex] of Object.entries(BASE_COLORS[look.base] || {})) this.colors[key] = toRGBA(rgbaOf(hex));
    for (const [key, c] of Object.entries(look.colors || {})) this.colors[key] = toRGBA(c);
    /** Whether WebGL2 may draw this look's paint (see builtinPaint). */
    this.allowsGPU = true;
    const parts = {};
    for (const source of [builtin?.parts || {}, look.parts || {}]) {
      for (const [part, shapes] of Object.entries(source)) if (shapes.length) parts[part] = [...(parts[part] || []), ...shapes];
    }
    /** part → the shapes drawn, the base cat's pattern first (for pictures: gpupaint.js). Only parts with paint. */
    this.shapes = parts;
    // Worked out from the shapes, so nothing has to be cut into pieces to know them.
    /** Legs and tail: true when some paint could fall outside the drawn part, so it has to be clipped. */
    this.needsClip = {};
    for (const [part, shapes] of Object.entries(parts)) {
      const bending = PART_INFO[part].kind === "bending";
      // Paint that stays inside the grid stays inside the leg (u up to 70: past that, a short arm's round paw begins;
      // the tail's round tip begins past about 90), so it needs no clip.
      const uMax = part === "tail" ? 90 : 70;
      this.needsClip[part] = shapes.some((shape) => !shape.fill || (bending && (wholeFill(shape, part)
        || shapeRings(shape, part).some((r) => r.some(([u, v]) => u < 0 || u > uMax || v < 0 || v > 100)))));
    }
    /** Whether some belly paint reaches the tucked hind paws (sitting), which show the belly's paint. */
    this.hasPawPaint = (parts.belly || []).some((shape) => reachesPaws(shapeRings(shape, "belly").map((r) => r.map((g) => restPoint("belly", g))), shape.fill ? 0 : shape.width));
  }

  /** part → pieces: { rings, isStroke, width, color (css), path (belly, back, ears: Path2D in rest units) }. For 2D
   *  drawing only, so cut the first time it's needed (WebGL draws from pictures: gpupaint.js), as in the app. */
  get pieces() { return (this.built ||= this.cutPieces()).pieces; }
  /** The belly pieces that reach the tucked hind paws (sitting), which show the belly's paint. */
  get pawPieces() { return (this.built ||= this.cutPieces()).paws; }

  cutPieces() {
    const byPart = {};
    for (const [part, shapes] of Object.entries(this.shapes)) {
      const list = [];
      for (const shape of shapes) {
        if (wholeFill(shape, part)) {
          // The whole part: drawn as one fill of the part's own outline (on the head, where head paint shows). Its 4
          // corners are all it keeps; the caller's clip (legs, tail) or the head's cover gives the outline.
          list.push({ rings: [shape.points], isStroke: false, width: 0, color: cssOf(shape.fill), rgba: toRGBA(shape.fill), path: null, whole: true });
          continue;
        }
        const isFill = !!shape.fill, rings = shapeRings(shape, part);
        const piece = { rings, isStroke: !isFill, width: isFill ? 0 : shape.width, color: cssOf(isFill ? shape.fill : shape.stroke),
                        rgba: toRGBA(isFill ? shape.fill : shape.stroke), path: null };
        if (PART_INFO[part].kind === "bending") {
          // grid units, moved onto the bent limb when drawn
        } else if (part === "head" && isFill) {
          piece.ball = rings.map((r) => r.map(([u, v]) => headBallPoint(u, v)));
        } else if (part === "head") {   // a line stops at the map's edges (cut there, not moved onto them)
          const runs = cutToMap(rings[0]);
          piece.ball = runs.map((r) => r.points.map(([u, v]) => headBallPoint(u, v)));
          piece.ballEnds = runs.map((r) => [r.own0, r.own1]);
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
      byPart[part] = list;
    }
    return { pieces: byPart, paws: (byPart.belly || []).filter((piece) => reachesPaws(piece.rings, piece.width)) };
  }

  has(part) { return !!this.shapes[part]; }

  /** The color drawn around an eye at rest, [r, g, b] 0–1 (the head paint there, over the face's own color), for closed
   *  eyes that would blend into it (renderer.js closedEyeColor). Worked out once, the first time it's asked for. */
  aroundEye(isLeft) {
    this.aroundEyes ||= [colorAtEye(this, true), colorAtEye(this, false)];
    return this.aroundEyes[isLeft ? 0 : 1];
  }

  /** Whether WebGL2 draws this look's paint now (gpupaint.js), else 2D. */
  usesGPU() { return this.allowsGPU && gpu.gpuReady(); }

  /** Belly, back or an ear: the prepared paths under one transform (rest cat units → canvas). */
  drawRigid(ctx, part, m) {
    if (!this.has(part)) return;
    if (this.usesGPU()) { gpu.drawRigid(ctx, this, part, m); return; }
    const list = this.pieces[part];
    ctx.save();
    ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
    for (const piece of list) paintPath(ctx, piece, piece.path);
    ctx.restore();
  }

  /** The belly under one transform, like drawRigid, with every point first moved sideways by `shift` times its
   *  `weight(y)` (rest units), so its lines keep drawRigid's widths. Edges are cut where the weight changes along them,
   *  so a long edge bends with the move (see turnCut); the cut points and their weights are worked out once. */
  drawShifted(ctx, part, m, shift, weight) {
    if (!this.has(part)) return;
    if (this.usesGPU()) { gpu.drawShifted(ctx, this, part, m, shift, weight); return; }
    const list = this.pieces[part];
    this.turned ||= {};
    const cut = (this.turned[part] ||= turnCut(list, weight));
    ctx.save();
    ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
    list.forEach((piece, n) => {
      const path = new Path2D();
      for (const ring of cut[n]) {   // x, y, weight for every point
        for (let i = 0; i < ring.length; i += 3) {
          const x = ring[i] + shift * ring[i + 2], y = ring[i + 1];
          if (i) path.lineTo(x, y); else path.moveTo(x, y);
        }
        if (!piece.isStroke) path.closePath();
      }
      paintPath(ctx, piece, path);
    });
    ctx.restore();
  }

  /** A leg or the tail: every point moved onto the bent shape. The caller clips when `needsClip` says so. */
  drawBending(ctx, part, grid, fillWhole) {
    if (!this.has(part)) return;
    if (this.usesGPU()) { gpu.drawBending(ctx, this, part, grid, fillWhole); return; }
    this.drawMapped(ctx, part, (u, v) => grid.map(u, v), fillWhole);
  }

  /** The head, a leg or the tail: every grid point moved by `map` (canvas points), this frame. A whole-part fill fills
   *  the caller's clip, or calls `fillWhole(color)` to draw the part itself in that color. */
  drawMapped(ctx, part, map, fillWhole) {
    for (const piece of this.pieces[part] || []) {
      if (piece.whole) {   // inside the caller's clip
        if (fillWhole) fillWhole(piece.color);
        else { ctx.fillStyle = piece.color; ctx.fillRect(-1000, -1000, 3000, 3000); }
        continue;
      }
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
    if (!this.has("head")) return;
    if (this.usesGPU()) {
      const cover = new Path2D();
      LookPaint.addHeadCover(cover, center, yaw, pitch, tilt);
      ctx.save(); ctx.clip(cover); gpu.drawHead(ctx, this, center, yaw, pitch, tilt); ctx.restore();
      return;
    }
    const list = this.pieces.head;
    // A whole-head fill: the head's paint is drawn as one group and cut once to where head paint shows, so no hairline
    // is left where the paint meets that edge.
    const whole = list.some((piece) => piece.whole), real = ctx;
    if (whole) ctx = headGroup(real);
    const view = new HeadView(yaw, pitch), c = Math.cos(tilt), s = Math.sin(tilt);
    const place = ([x, y]) => [center.x + x * c - y * s, center.y + x * s + y * c];
    for (const piece of list) {
      if (piece.whole) {
        ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = piece.color; ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height); ctx.restore();
        continue;
      }
      const path = new Path2D();
      if (!piece.isStroke) {
        piece.ball.forEach((ring, k) => {
          let seen = view.visibleRing(ring);
          // A ring wholly out of sight that goes round the face (the face map's middle, always in sight): everything
          // in sight is inside it, so it shows as the ball's outline.
          if (!seen.length && insideRing(piece.rings[k], 50, 50)) seen = view.outline();
          if (seen.length < 2) return;
          seen.forEach((q, i) => { const [px, py] = place(q); if (i) path.lineTo(px, py); else path.moveTo(px, py); });
          path.closePath();
        });
        paintPath(ctx, piece, path);
        // Over a whole-head fill, an opaque fill also gets a thin edge in its own color: where it meets the head's edge,
        // its soft edge would let the fill under it show through as a hairline (the group is cut once, below).
        if (whole && piece.rgba[3] >= 1) { ctx.strokeStyle = piece.color; ctx.lineWidth = 0.6; ctx.lineJoin = "round"; ctx.stroke(path); }
        continue;
      }
      // A line cut where it goes out of sight or off the map ends flat there; its own ends stay round.
      const dots = [];
      piece.ball.forEach((ring, k) => {
        const [own0, own1] = piece.ballEnds[k];
        for (const run of view.visibleRuns(ring)) {
          if (run.points.length < 2) continue;
          run.points.forEach((q, i) => { const [px, py] = place(q); if (i) path.lineTo(px, py); else path.moveTo(px, py); });
          if (run.ownStart && own0) dots.push(place(run.points[0]));
          if (run.ownEnd && own1) dots.push(place(run.points[run.points.length - 1]));
        }
      });
      // A see-through line is drawn solid on its own and laid on at its alpha, so it doesn't get darker where the line
      // and its round ends overlap.
      const a = piece.rgba[3], solid = `rgb(${Math.round(piece.rgba[0] * 255)},${Math.round(piece.rgba[1] * 255)},${Math.round(piece.rgba[2] * 255)})`;
      const target = a < 1 ? scratch(ctx) : ctx;
      target.save();
      target.strokeStyle = solid; target.lineWidth = piece.width; target.lineCap = "butt"; target.lineJoin = "round";
      target.stroke(path);
      target.fillStyle = solid;
      for (const [x, y] of dots) { target.beginPath(); target.arc(x, y, piece.width / 2, 0, Math.PI * 2); target.fill(); }
      target.restore();
      if (a < 1) {
        ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha *= a; ctx.drawImage(target.canvas, 0, 0); ctx.restore();
      }
    }
    if (whole) {
      const cover = new Path2D();
      LookPaint.addHeadCover(cover, center, yaw, pitch, tilt);
      real.save(); real.clip(cover); real.setTransform(1, 0, 0, 1, 0, 0); real.drawImage(ctx.canvas, 0, 0); real.restore();
    }
  }

  /** Where the head can show paint this frame, added to the path being built (belly paint goes round it). */
  static addHeadCover(ctx, center, yaw, pitch, tilt) {
    const c = Math.cos(tilt), s = Math.sin(tilt);
    new HeadView(yaw, pitch).covered().forEach(([x, y], i) => {
      const px = center.x + x * c - y * s, py = center.y + x * s + y * c;
      if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    });
    ctx.closePath();
  }

  /** The belly's paint on the tucked hind paws (the caller has moved to body-local space and clipped to the paws). */
  drawPawPaint(ctx) {
    if (this.usesGPU()) { if (this.hasPawPaint) gpu.drawRigid(ctx, this, "belly", [1, 0, 0, 1, 0, 0]); return; }
    for (const piece of this.pawPieces) paintPath(ctx, piece, piece.path);
  }
}

/** The tucked hind paws' paint, body-local: the paw (drawn at y 3–14) down to the curved line under it (y 16), so
 *  painted toes have no gap above that line. Part of the look format: they show the belly's paint. */
export const TUCKED_PAWS = [{ x: -35, y: 1, w: 17, h: 15 }, { x: 18, y: 1, w: 17, h: 15 }];

/** A line (grid points) cut to the map's square: the pieces inside, each with whether its ends are the line's own. */
export function cutToMap(line) {
  const runs = [];
  let run = [], own0 = true;
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, ay] = line[i], [bx, by] = line[i + 1], dx = bx - ax, dy = by - ay;
    let t0 = 0, t1 = 1, seen = true;
    for (const [p, q] of [[-dx, ax], [dx, 100 - ax], [-dy, ay], [dy, 100 - ay]]) {
      if (p === 0) { if (q < 0) seen = false; } else if (p < 0) t0 = Math.max(t0, q / p); else t1 = Math.min(t1, q / p);
    }
    if (!seen || t0 > t1) { if (run.length) { runs.push({ points: run, own0, own1: false }); run = []; } continue; }
    if (!run.length) { run = [[ax + dx * t0, ay + dy * t0]]; own0 = i === 0 && t0 === 0; }
    run.push([ax + dx * t1, ay + dy * t1]);
    if (t1 < 1) { runs.push({ points: run, own0, own1: false }); run = []; }
  }
  if (run.length) runs.push({ points: run, own0, own1: true });
  return runs;
}

// The head's paint drawn as one group (a whole-head fill): a canvas the size of `ctx`'s, cleared, set to its transform.
let headGroupCanvas = null;
function headGroup(ctx) {
  if (!headGroupCanvas) headGroupCanvas = document.createElement("canvas");
  const c = headGroupCanvas;
  if (c.width !== ctx.canvas.width || c.height !== ctx.canvas.height) { c.width = ctx.canvas.width; c.height = ctx.canvas.height; }
  const g = c.getContext("2d");
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height);
  g.setTransform(ctx.getTransform());
  return g;
}

// A canvas the size of `ctx`'s, cleared and set to its transform, for drawing something solid before laying it on.
let scratchCanvas = null;
function scratch(ctx) {
  if (!scratchCanvas) scratchCanvas = document.createElement("canvas");
  const c = scratchCanvas;
  if (c.width !== ctx.canvas.width || c.height !== ctx.canvas.height) { c.width = ctx.canvas.width; c.height = ctx.canvas.height; }
  const s = c.getContext("2d");
  s.setTransform(1, 0, 0, 1, 0, 0); s.clearRect(0, 0, c.width, c.height);
  s.setTransform(ctx.getTransform());
  return s;
}

/** The color at an eye's middle (renderer.js drawEye's), [r, g, b] 0–1: the head shapes drawn there in order (a
 *  see-through one mixed over what's under it), over the face's own color (the Siamese's dark mask, else the fur).
 *  Same as the apps (LookPaint.swift aroundEye, LookPaint.hpp colorAtEye). */
function colorAtEye(paint, isLeft) {
  const [gx, gy] = headGridPoint([(isLeft ? -1 : 1) * 17.2, -2, 27.5]);
  const fur = paint.colors.fur;
  let c = paint.coat === "siamese" ? [0.175, 0.128, 0.105] : fur ? fur.slice(0, 3) : [0.085, 0.085, 0.095];   // renderer.js S_POINT, CAT_BLACK
  const unit = PART_INFO.head.rest[0] / 100;   // grid units to cat units
  for (const shape of paint.shapes.head || []) {
    const rings = shapeRings(shape, "head");
    let covers = false;
    if (shape.fill) {
      for (const ring of rings) covers = covers !== insideRing(ring, gx, gy);   // even-odd over the outline and holes
    } else {
      const line = rings[0], reach = shape.width / 2 / unit;
      for (let i = 1; i < line.length && !covers; i++) {
        const [ax, ay] = line[i - 1], [bx, by] = line[i], dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
        const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((gx - ax) * dx + (gy - ay) * dy) / len2));
        covers = Math.hypot(ax + t * dx - gx, ay + t * dy - gy) <= reach;
      }
    }
    if (covers) {
      const p = shape.fill || shape.stroke, k = p.a / 255;
      c = [p.r / 255 * k + c[0] * (1 - k), p.g / 255 * k + c[1] * (1 - k), p.b / 255 * k + c[2] * (1 - k)];
    }
  }
  return c;
}

/** Whether grid point (x, y) is inside a ring of grid points (even-odd). */
function insideRing(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const wrap = (a) => { let d = a % (2 * Math.PI); if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; return d; };

/** The ball turned as the head is (the same turn as projectHead3D). */
export class HeadView {
  constructor(yaw, pitch) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), B = HEAD_BALL;
    this.r0 = [cy, 0, sy]; this.r1 = [-sy * sp, cp, cy * sp]; this.r2 = [-sy * cp, -sp, cy * cp];
    // Each half of the egg as seen: B = R·diag(side², b², deep²)·Rᵀ and the inverse of its top-left 2 × 2 (its outline).
    this.halves = [B.up, B.down].map((b) => {
      const d = [B.side * B.side, b * b, B.deep * B.deep];
      const dot = (p, q) => p[0] * q[0] * d[0] + p[1] * q[1] * d[1] + p[2] * q[2] * d[2];
      const b00 = dot(this.r0, this.r0), b01 = dot(this.r0, this.r1), b11 = dot(this.r1, this.r1), det = b00 * b11 - b01 * b01;
      return { b, b20: dot(this.r2, this.r0), b21: dot(this.r2, this.r1), s00: b11 / det, s01: -b01 / det, s11: b00 / det };
    });
  }

  turn([x, y, z]) {
    const { r0, r1, r2 } = this;
    return [r0[0] * x + r0[1] * y + r0[2] * z, r1[0] * x + r1[1] * y + r1[2] * z, r2[0] * x + r2[1] * y + r2[2] * z];
  }

  /** How much a point of the ball faces the viewer now (its turned normal toward the viewer): seen when 0 or more. */
  facing([x, y, z]) {
    const B = HEAD_BALL, b = y < 0 ? B.up : B.down, r2 = this.r2;
    return r2[0] * x / (B.side * B.side) + r2[1] * y / (b * b) + r2[2] * z / (B.deep * B.deep);
  }

  /** The ball's outline as seen now, in the direction `angle` from its center. */
  edge(angle) {
    const dx = Math.cos(angle), dy = Math.sin(angle);
    let best = { r: 0, own: false };
    for (const h of this.halves) {
      const r = 1 / Math.sqrt(h.s00 * dx * dx + 2 * h.s01 * dx * dy + h.s11 * dy * dy);
      const sx = r * (h.s00 * dx + h.s01 * dy), sy = r * (h.s01 * dx + h.s11 * dy), pz = h.b20 * sx + h.b21 * sy;
      const y = this.r0[1] * r * dx + this.r1[1] * r * dy + this.r2[1] * pz;   // that outline point, head-local y
      const own = h.b === HEAD_BALL.up ? y <= 0 : y >= 0;
      if ((own && !best.own) || (own === best.own && r > best.r)) best = { r, own };
    }
    return [best.r * dx, best.r * dy];
  }

  /** A closed ring as seen: the part facing the viewer, and the ball's outline where it goes round the back. */
  visibleRing(ring) {
    const p = ring.map((q) => this.turn(q)), f = ring.map((q) => this.facing(q)), n = p.length;
    const start = f.findIndex((v) => v >= 0);
    if (start < 0) return [];
    if (!f.some((v) => v < 0)) return p.map((q) => [q[0], q[1]]);
    const out = [];
    let exitAngle = 0, sweep = 0, last = 0;
    for (let k = 0; k < n; k++) {
      const i = (start + k) % n, j = (start + k + 1) % n, a = p[i], b = p[j];
      if (f[i] >= 0) out.push([a[0], a[1]]);
      if ((f[i] >= 0) === (f[j] >= 0)) {
        if (f[j] < 0) { const ang = Math.atan2(b[1], b[0]); sweep += wrap(ang - last); last = ang; }
        continue;
      }
      const t = f[i] / (f[i] - f[j]), c = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      if (f[i] >= 0) {
        out.push(c);
        exitAngle = Math.atan2(c[1], c[0]); last = exitAngle; sweep = 0;
        const ang = Math.atan2(b[1], b[0]); sweep += wrap(ang - last); last = ang;
      } else {
        sweep += wrap(Math.atan2(c[1], c[0]) - last);
        const steps = Math.max(1, Math.floor(Math.abs(sweep) / ((5 * Math.PI) / 180)));
        for (let s = 1; s < steps; s++) out.push(this.edge(exitAngle + (sweep * s) / steps));
        out.push(c);
      }
    }
    return out;
  }

  /** A line as seen: its pieces facing the viewer, each with whether its ends are the line's own (not cut). */
  visibleRuns(line) {
    const p = line.map((q) => this.turn(q)), f = line.map((q) => this.facing(q)), runs = [];
    let run = [], ownStart = true;
    for (let i = 0; i < p.length; i++) {
      if (f[i] >= 0) run.push([p[i][0], p[i][1]]);
      if (i + 1 >= p.length) break;
      if ((f[i] >= 0) !== (f[i + 1] >= 0)) {
        const t = f[i] / (f[i] - f[i + 1]);
        run.push([p[i][0] + (p[i + 1][0] - p[i][0]) * t, p[i][1] + (p[i + 1][1] - p[i][1]) * t]);
        if (f[i] >= 0) { runs.push({ points: run, ownStart, ownEnd: false }); run = []; } else ownStart = false;
      }
    }
    if (run.length) runs.push({ points: run, ownStart, ownEnd: true });
    return runs;
  }

  /** The ball's outline as seen now: a point every 5°. */
  outline() { return Array.from({ length: 72 }, (_, i) => this.edge((i * 5 * Math.PI) / 180)); }

  /** Where the head can show paint now: the ball's whole outline (the face map reaches past every side any turn
   *  shows), pulled in a little so belly paint goes under its rim. */
  covered() { return this.outline().map(([x, y]) => [x * 0.985, y * 0.985]); }
}

// Cutting edges for drawShifted: each edge into pieces over which the weight changes at most TURN_STEP; if a part would
// get more than TURN_BUDGET extra points that way, every cut is made coarser by the same factor, so its drawing stays
// within the points the checker counted plus TURN_BUDGET. The same in LookPaint.swift and LookPaint.hpp.
const TURN_STEP = 0.04, TURN_BUDGET = 300;
function turnCut(list, weight) {
  const rings = list.map((piece) => piece.rings.map((ring) => ({ ring, closed: !piece.isStroke, w: ring.map((q) => weight(q[1])) })));
  const edges = (r) => (r.closed ? r.ring.length : r.ring.length - 1);
  let need = 0;
  for (const piece of rings) for (const r of piece) for (let i = 0; i < edges(r); i++) need += Math.ceil(Math.abs(r.w[(i + 1) % r.ring.length] - r.w[i]) / TURN_STEP);
  const step = need > TURN_BUDGET ? (TURN_STEP * need) / TURN_BUDGET : TURN_STEP;
  return rings.map((piece) => piece.map((r) => {
    const out = [], n = r.ring.length;
    for (let i = 0; i < edges(r); i++) {
      const a = r.ring[i], b = r.ring[(i + 1) % n], k = Math.max(1, Math.ceil(Math.abs(r.w[(i + 1) % n] - r.w[i]) / step));
      for (let j = 0; j < k; j++) {
        const f = j / k, y = a[1] + (b[1] - a[1]) * f;
        out.push(a[0] + (b[0] - a[0]) * f, y, j ? weight(y) : r.w[i]);
      }
    }
    if (!r.closed && n) out.push(r.ring[n - 1][0], r.ring[n - 1][1], r.w[n - 1]);
    return out;
  }));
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
export function flatten(ring, closed, smooth, split, size, head = false) {
  const n = ring.length;
  if (!split || n < 2) return ring;
  const at = (i) => (closed ? ring[((i % n) + n) % n] : ring[Math.max(0, Math.min(n - 1, i))]);
  const out = [];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    const k = head ? headPieces(p1, p2) : pieces(centi(p2[0]) - centi(p1[0]), centi(p2[1]) - centi(p1[1]), size);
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
    /** Each sample's u (its center-line length over the whole length, 0–100). */
    this.columns = this.lengths.map((l) => (l / this.total) * 100);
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
