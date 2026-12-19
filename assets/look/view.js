// The cat as the sheet shows it: resting, with its head turned by the ◀ ▶ ▲ ▼ buttons. The head and the ears are painted
// through this view: the brush lands where it touches them as they look now (the head's ball, turned; the ears, moved
// with the head), and their paint is drawn here as the cat draws it. The body and the strips are painted on the sheet.
// With the parts apart, the head is shown LIFT points higher than it sits on the body, and the ears EAR_GAP higher again.

import { CatPhysics } from "../cat/physics.js";
import { catOutline, earCorners, projectHead3D } from "../cat/renderer.js";
import { HEAD_BALL, HeadView, headBallPoint, restEar, transform } from "../cat/lookpaint.js";
import { RES, MID, HC, BOUNDS, HEAD_MAP, LIFT, EAR_GAP, withPaws } from "./sheet.js";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const HP = 6;   // head paint picture: pixels per cat point

export class CatView {
  constructor(parts) {
    this.parts = parts;
    this.cat = new CatPhysics();
    this.restCat = new CatPhysics();   // the cat at rest: the body as the sheet shows it with the parts apart
    const c = document.createElement("canvas");
    c.width = Math.ceil(BOUNDS.w * RES); c.height = Math.ceil(BOUNDS.h * RES);
    this.maskCtx = c.getContext("2d", { willReadFrequently: true });
    this.headLayer = document.createElement("canvas");
    this.lift = 0; this.earLift = 0;
    this.set(0, 0);
  }

  /** Shows the parts apart (the head LIFT higher, the ears EAR_GAP higher again) or put together. Call after sheet.js
   *  setApart, which sets the frame. */
  setApart(apart) {
    this.lift = apart ? LIFT : 0; this.earLift = apart ? EAR_GAP : 0;
    const c = this.maskCtx.canvas;
    c.width = Math.ceil(BOUNDS.w * RES); c.height = Math.ceil(BOUNDS.h * RES);
    this.set(this.hy, this.hp);
  }

  /** Turns the head (-1–1 each way, as the cat's own turn: 1 = as far as it ever turns). */
  set(hy, hp) {
    this.hy = clamp(hy, -1, 1); this.hp = clamp(hp, -1, 1);
    const cat = this.cat;
    cat.headYaw.value = this.hy; cat.headPitch.value = this.hp;
    this.yaw = this.hy * 0.5; this.pitch = this.hp * 0.36;   // as the renderer turns the head
    const hc = cat.headCenter, up = new DOMMatrix().translate(0, -this.lift);
    this.head = { x: hc.x, y: hc.y - this.lift };
    this.ball = new HeadView(this.yaw, this.pitch);
    this.restOutline = catOutline(cat);              // where the cat is, with its head on the body
    // The body as the sheet shows it. Put together: as the cat is now (beside the neck, its outline moves with the head).
    // Apart: at rest whichever way the head turns, so the body and its paint always line up; the head and ears turn alone.
    this.bodyCat = this.lift ? this.restCat : cat;
    this.bodyEdge = this.lift ? (this.restEdge ||= catOutline(this.restCat)) : this.restOutline;
    this.bodyOutline = withPaws(this.bodyEdge);      // the same with the tucked paws: where the body's paint shows
    this.outline = new Path2D();                     // the same, moved up with the head when it's apart
    this.outline.addPath(this.restOutline, up);
    // Where the cat is (for "is this point on the cat?"), at the paint's resolution.
    const m = this.maskCtx, w = m.canvas.width, h = m.canvas.height;
    m.setTransform(1, 0, 0, 1, 0, 0); m.clearRect(0, 0, w, h);
    m.setTransform(RES, 0, 0, RES, -BOUNDS.x * RES, -BOUNDS.y * RES);
    m.fillStyle = "#000"; m.fill(this.outline);
    const d = m.getImageData(0, 0, w, h).data;
    this.mask = new Uint8Array(w * h);
    for (let i = 0; i < this.mask.length; i++) this.mask[i] = d[i * 4 + 3] >= 128 ? 1 : 0;
    // The ears, moved with the head (and apart, higher again): rest sheet point → as seen now (and back). `covered`: where
    // the head covers them when put together, moved up with them.
    this.ears = {};
    for (const [name, isLeft] of [["leftEar", true], ["rightEar", false]]) {
      const e = earCorners(isLeft, 0, 0, 0), pr = (q) => projectHead3D(q.x, q.y, q.z, this.yaw, this.pitch);
      const a = transform(restEar(isLeft), [pr(e.inner), pr(e.outer), pr(e.tip)]);
      const toView = new DOMMatrix().translate(this.head.x, this.head.y - this.earLift).multiply(new DOMMatrix(a)).translate(-HC.x, -HC.y);
      const outline = new Path2D();
      outline.addPath(this.parts[name].outline, toView);
      const covered = new Path2D(); covered.addPath(this.outline, new DOMMatrix().translate(0, -this.earLift));
      this.ears[name] = { toView, toRest: toView.inverse(), outline, covered };
    }
    // Where the head shows its paint, as a path (belly paint goes round it, as in the app): as seen, and where it sits on
    // the body (the same place unless the head is apart). `bodyCover`: where it covers the body as the sheet shows it
    // (apart: the head at rest, like the body).
    const ring = (ball, c, y0) => {
      const path = new Path2D();
      ball.covered().forEach(([x, y], i) => (i ? path.lineTo(c.x + x, y0 + y) : path.moveTo(c.x + x, y0 + y)));
      path.closePath();
      return path;
    };
    this.cover = ring(this.ball, hc, this.head.y);
    this.coverOnBody = ring(this.ball, hc, hc.y);
    const rc = this.restCat.headCenter;
    this.bodyCover = this.lift ? (this.restCover ||= ring(new HeadView(0, 0), rc, rc.y)) : this.coverOnBody;
    this.headIndex = null;   // rebuilt for this turn when the head paint is next drawn
  }

  /** Whether a sheet point is on the cat (its outline as seen now). */
  inCat(x, y) {
    const w = this.maskCtx.canvas.width, px = Math.floor((x - BOUNDS.x) * RES), py = Math.floor((y - BOUNDS.y) * RES);
    return px >= 0 && py >= 0 && px < w && py < this.maskCtx.canvas.height && this.mask[py * w + px] === 1;
  }

  /** The head grid point [u, v] under a sheet point, if the head's map shows there. */
  pickHead(x, y) {
    if (!this.inCat(x, y)) return null;
    const X = x - this.head.x, Y = y - this.head.y, { r0, r1, r2 } = this.ball, B = HEAD_BALL;
    let best = null;
    for (const b of [B.up, B.down]) {
      // The egg half as seen: qᵀ·R·diag(1/side², 1/b², 1/deep²)·Rᵀ·q = 1, solved for the depth facing the viewer.
      const d = [1 / (B.side * B.side), 1 / (b * b), 1 / (B.deep * B.deep)];
      const Q = (i, j) => { const ri = [r0, r1, r2][i], rj = [r0, r1, r2][j]; return ri[0] * rj[0] * d[0] + ri[1] * rj[1] * d[1] + ri[2] * rj[2] * d[2]; };
      const qa = Q(2, 2), qb = 2 * (Q(0, 2) * X + Q(1, 2) * Y), qc = Q(0, 0) * X * X + 2 * Q(0, 1) * X * Y + Q(1, 1) * Y * Y - 1;
      const disc = qb * qb - 4 * qa * qc;
      if (disc < 0) continue;
      const Z = (-qb + Math.sqrt(disc)) / (2 * qa);
      const p = [r0[0] * X + r1[0] * Y + r2[0] * Z, r0[1] * X + r1[1] * Y + r2[1] * Z, r0[2] * X + r1[2] * Y + r2[2] * Z];
      if ((b === B.up) !== (p[1] <= 0)) continue;   // this half's own side only
      if (!best || Z > best.Z) best = { Z, p, b };
    }
    if (!best) return null;
    const [px, py, pz] = best.p;
    const th = (Math.atan2(px / B.side, pz / B.deep) * 180) / Math.PI, ph = (Math.asin(clamp(py / best.b, -1, 1)) * 180) / Math.PI;
    const u = 50 + (th / (2 * B.round)) * 100, v = ((ph - B.top) / (B.bottom - B.top)) * 100;
    return u >= 0 && u <= 100 && v >= 0 && v <= 100 ? [u, v] : null;
  }

  /** Where a head grid point is seen now on the sheet, or null when it's round the back. */
  headPoint(u, v) {
    const q = headBallPoint(u, v);
    if (this.ball.facing(q) < 0) return null;
    const t = this.ball.turn(q);
    return { x: this.head.x + t[0], y: this.head.y + t[1] };
  }

  /** The ear under a sheet point (in front of nothing: put together, the head covers the ears' base), and that point at rest. */
  pickEar(x, y) {
    if (this.inCat(x, y)) return null;
    for (const name of ["leftEar", "rightEar"]) {
      const e = this.ears[name];
      if (!this.maskCtx.isPointInPath(e.outline, (x - BOUNDS.x) * RES, (y - BOUNDS.y) * RES)) continue;
      return { name, rest: e.toRest.transformPoint({ x, y }) };
    }
    return null;
  }

  /**
   * A round dab on the head as seen: every pixel of its map whose point is in the circle and in view. With `mirror`, the
   * same pixels on the other side of the face too. Returns { changed, full } like sheet.js dab.
   */
  dabHead(x, y, radius, color, maxColors, mirror) {
    const p = this.parts.head, M = HEAD_MAP, box = p.box;
    // The circle's reach on the map: from points spread over it.
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
      const g = this.pickHead(x + (i / 3) * radius, y + (j / 3) * radius);
      if (g) { u0 = Math.min(u0, g[0]); u1 = Math.max(u1, g[0]); v0 = Math.min(v0, g[1]); v1 = Math.max(v1, g[1]); }
    }
    if (u0 > u1) return { changed: false, full: false };
    const pad = 6;   // grid units: the spread points can miss the circle's rim on the map
    const toPx = (u) => Math.floor((M.x + ((u / 100) * M.w) - box.x) * RES), toPy = (v) => Math.floor((M.y + ((v / 100) * M.h) - box.y) * RES);
    const px0 = Math.max(0, toPx(u0 - pad)), px1 = Math.min(p.w - 1, toPx(u1 + pad));
    const py0 = Math.max(0, toPy(v0 - pad)), py1 = Math.min(p.h - 1, toPy(v1 + pad));
    const full = color && !p.counts.has(color) && p.counts.size >= maxColors(p);
    const pts = this.ballPoints(), B = HEAD_BALL, { r0, r1, r2 } = this.ball, hx = this.head.x, hy = this.head.y;
    let changed = false, lands = false;
    for (let py = py0; py <= py1; py++) {
      for (let px = px0; px <= px1; px++) {
        const i = py * p.w + px;
        if (!p.inside[i]) continue;
        // The pixel's point on the ball (worked out once), turned as the head is now; skipped when it faces away.
        const bx = pts[3 * i], by = pts[3 * i + 1], bz = pts[3 * i + 2], b = by < 0 ? B.up : B.down;
        if (r2[0] * bx / (B.side * B.side) + r2[1] * by / (b * b) + r2[2] * bz / (B.deep * B.deep) < 0) continue;
        const s = { x: hx + r0[0] * bx + r0[1] * by + r0[2] * bz, y: hy + r1[0] * bx + r1[1] * by + r1[2] * bz };
        if ((s.x - x) ** 2 + (s.y - y) ** 2 > radius * radius || !this.inCat(s.x, s.y)) continue;
        lands = true;
        if (full) continue;
        for (const j of mirror ? [i, py * p.w + (p.w - 1 - px)] : [i]) changed = setPixel(p, j, color) || changed;
      }
    }
    return { changed, full: full && lands };
  }

  /** A round dab on the ears as seen (put together, the parts of them the head doesn't cover). With `mirror`, the other ear too. */
  dabEars(x, y, radius, color, maxColors, mirror) {
    const changed = new Set(), full = new Set();
    for (const name of ["leftEar", "rightEar"]) {
      const p = this.parts[name], e = this.ears[name], partner = name === "leftEar" ? "rightEar" : "leftEar", q = this.parts[partner];
      const c = e.toRest.transformPoint({ x, y }), reach = radius * 2.5;   // the ears shrink at most this much as they turn
      const px0 = Math.max(0, Math.floor((c.x - reach - p.box.x) * RES)), px1 = Math.min(p.w - 1, Math.ceil((c.x + reach - p.box.x) * RES));
      const py0 = Math.max(0, Math.floor((c.y - reach - p.box.y) * RES)), py1 = Math.min(p.h - 1, Math.ceil((c.y + reach - p.box.y) * RES));
      const isFull = color && !p.counts.has(color) && p.counts.size >= maxColors(p);
      for (let py = py0; py <= py1; py++) {
        for (let px = px0; px <= px1; px++) {
          const i = py * p.w + px;
          if (!p.inside[i]) continue;
          const rx = p.box.x + (px + 0.5) / RES, ry = p.box.y + (py + 0.5) / RES, s = e.toView.transformPoint({ x: rx, y: ry });
          if ((s.x - x) ** 2 + (s.y - y) ** 2 > radius * radius || this.inCat(s.x, s.y)) continue;
          if (isFull) { full.add(name); continue; }
          if (setPixel(p, i, color)) changed.add(name);
          if (mirror) {   // the same spot on the other ear (the ears are mirror images at rest)
            const mx = Math.floor((2 * MID - rx - q.box.x) * RES), my = Math.floor((ry - q.box.y) * RES), j = my * q.w + mx;
            if (mx >= 0 && my >= 0 && mx < q.w && my < q.h && q.inside[j] && (q.counts.has(color) || !color || q.counts.size < maxColors(q))
                && setPixel(q, j, color)) changed.add(partner);
          }
        }
      }
    }
    return { changed, full };
  }

  /** Each head paint pixel's point on the ball, head-local (x, y, z per pixel), worked out once. */
  ballPoints() {
    if (this.pts) return this.pts;
    const p = this.parts.head, M = HEAD_MAP, box = p.box, pts = new Float32Array(3 * p.w * p.h);
    for (let py = 0; py < p.h; py++) for (let px = 0; px < p.w; px++) {
      const q = headBallPoint(((box.x + (px + 0.5) / RES - M.x) / M.w) * 100, ((box.y + (py + 0.5) / RES - M.y) / M.h) * 100), i = 3 * (py * p.w + px);
      pts[i] = q[0]; pts[i + 1] = q[1]; pts[i + 2] = q[2];
    }
    return (this.pts = pts);
  }

  /** Draws the head's paint as seen into this.headLayer (`palette[n]` = [r, g, b, a]). Placed at headBox(). Which paint
   *  pixel each picture pixel shows is worked out once per turn of the head. */
  renderHead(palette) {
    const p = this.parts.head, M = HEAD_MAP, box = this.headBox();
    const w = Math.ceil(box.w * HP), h = Math.ceil(box.h * HP);
    if (!this.headIndex) {
      const idx = new Int32Array(w * h).fill(-1);
      for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
        const g = this.pickHead(box.x + (px + 0.5) / HP, box.y + (py + 0.5) / HP);
        if (!g) continue;
        const rx = Math.min(p.w - 1, Math.floor((M.x + (g[0] / 100) * M.w - p.box.x) * RES));
        const ry = Math.min(p.h - 1, Math.floor((M.y + (g[1] / 100) * M.h - p.box.y) * RES));
        idx[py * w + px] = ry * p.w + rx;
      }
      this.headIndex = idx;
    }
    if (this.headLayer.width !== w || this.headLayer.height !== h) { this.headLayer.width = w; this.headLayer.height = h; }
    const ctx = this.headLayer.getContext("2d"), img = ctx.createImageData(w, h), d = img.data, idx = this.headIndex;
    if (p.counts.size) {
      for (let k = 0; k < idx.length; k++) {
        const j = idx[k];
        if (j < 0) continue;
        const c = p.paint[j];
        if (!c) continue;
        const rgba = palette[c];
        d[4 * k] = rgba[0]; d[4 * k + 1] = rgba[1]; d[4 * k + 2] = rgba[2]; d[4 * k + 3] = rgba[3];
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  /** The part of the sheet the head can cover. */
  headBox() { return { x: this.head.x - 52, y: this.head.y - 48, w: 104, h: 90 }; }
}

function setPixel(p, i, color) {
  const old = p.paint[i];
  if (old === color) return false;
  if (old) { const n = p.counts.get(old) - 1; if (n) p.counts.set(old, n); else p.counts.delete(old); }
  if (color) p.counts.set(color, (p.counts.get(color) || 0) + 1);
  p.paint[i] = color;
  return true;
}
