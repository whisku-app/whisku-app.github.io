// How Whisku is drawn, ported from the app (Sources/CatRenderer.swift) to the browser's canvas.
// Same 360×320 canvas, same shapes and colors. Left out: AirPods, the mosquito and the yawn.
// Whisku is GPL-3.0 (changes after KuroCat v1.3.3, © 2026 mmccqq); it started from KuroCat by chanke17 (MIT),
// with the Shorthair and Orange & white coats by andyforfun168.

import { KEYCAPS, screenQuadPoint, keyPoint, keycapLegend } from "./keymap.js";
import { COAT_MARKS } from "./coats.js";
import { SEAT, MOUSE_BASE, YARN_R, YARN_Y, LEFT_PAW_REST, RIGHT_PAW_REST, smoothstep } from "./physics.js";
import { FONT } from "./text.js";
import { LimbGrid, LookPaint, restEar, transform, TUCKED_PAWS } from "./lookpaint.js";

const C = (r, g, b, a = 1) => `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${a})`;
const hex = (h, a = 1) => C(((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255, a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Colors as [r, g, b, a] so the alpha can be replaced (like NSColor.withAlphaComponent).
const CAT_BLACK = [0.085, 0.085, 0.095, 1];
const LEG_LINE_GRAY = [154 / 255, 160 / 255, 166 / 255, 1];   // Classic black's leg lines
const WHISKER = [0.88, 0.90, 0.92, 0.72];
const S_CREAM = [0.945, 0.905, 0.835, 1], S_LATTE = [0.865, 0.795, 0.695, 1], S_MOCHA = [0.45, 0.34, 0.27, 1];
const S_POINT = [0.175, 0.128, 0.105, 1], S_OUTLINE = [0.26, 0.19, 0.155, 0.88], S_WHISKER = [0.36, 0.27, 0.22, 0.68];
const h4 = (h, a = 1) => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255, a];
const css = (c, a) => C(c[0], c[1], c[2], a === undefined ? c[3] : a);

export const EYES = {
  neonChartreuse: { primary: [0.79, 0.95, 0.25, 1], glow: [0.77, 0.95, 0.24, 0.85] },
  siameseBlue: { primary: [0.37, 0.78, 0.98, 1], glow: [0.38, 0.80, 0.99, 0.85] },
  referenceHazel: { primary: [218 / 255, 178 / 255, 87 / 255, 1], glow: [218 / 255, 178 / 255, 87 / 255, 0.85] },
  softAmber: { primary: [217 / 255, 173 / 255, 85 / 255, 1], glow: [217 / 255, 173 / 255, 85 / 255, 0.85] },
};
export const COAT_EYES = { classicBlack: "neonChartreuse", siamese: "siameseBlue", shorthair: "referenceHazel", orangeWhite: "neonChartreuse" };

// The look being drawn (a LookPaint from lookpaint.js), set for the length of one drawCat call.
let LOOK = null;
// A look's color for this part of the cat, if it sets one.
const lookColor = (key) => (LOOK && LOOK.colors[key]) || null;
// A look's outline: a line round the head and body, the ears, the tail and the tucked hind paws (the legs have their
// own lines). EDGE_WIDTH as the Siamese's line round its body, which the outline replaces on a Siamese.
const EDGE_WIDTH = 1.5;
function strokeEdge(ctx, color, path) { ctx.strokeStyle = css(color); ctx.lineWidth = EDGE_WIDTH; if (path) ctx.stroke(path); else ctx.stroke(); }
const patterned = (coat) => coat === "shorthair" || coat === "orangeWhite";
// A coat's own fur color. Its pattern's shapes in this color are fur too, so a look's Fur recolors them (the Shorthair's
// gray head, the Orange & white's white blaze).
const COAT_FUR = { shorthair: 0xC2C5C1, orangeWhite: 0xF2EEE4 };
const bodyColor = (coat) => lookColor("fur") || (COAT_FUR[coat] ? h4(COAT_FUR[coat]) : CAT_BLACK);
// The Siamese body's cream, and its outline at the given opacity (a look's colors replace them, keeping the fade).
const siameseBody = () => lookColor("fur") || S_CREAM;
const siameseLine = (a = 0.88) => { const c = lookColor("outline"); return c ? [c[0], c[1], c[2], (c[3] * a) / 0.88] : [S_OUTLINE[0], S_OUTLINE[1], S_OUTLINE[2], a]; };
const limbColor = (coat) => (coat === "orangeWhite" ? h4(0xD8AA73) : bodyColor(coat));
const pawColor = (coat) => (patterned(coat) ? h4(0xF2EEE4) : coat === "siamese" ? S_POINT : bodyColor(coat));
const earTailColor = (coat) => (coat === "siamese" ? S_POINT : limbColor(coat));
const creaseColor = (coat) => lookColor("outline") || (patterned(coat) ? h4(0x8B8171, 0.6) : LEG_LINE_GRAY);
// The outline and toe lines on the front of a paw, as on the sitting paw.
const pawLineColor = (coat) => (coat === "siamese" ? siameseLine(0.62) : creaseColor(coat));
// The pad on the back of a paw: brown on the dark paws (black, Siamese), pink on the white ones.
const padColor = (coat) => lookColor("pads") || (patterned(coat) ? h4(0xF5A3B5) : h4(0x8F6352));
const padEdgeColor = (coat) => {
  const pads = lookColor("pads");
  if (pads) { const c = blend(pads, [0, 0, 0, 1], 0.3); return [c[0], c[1], c[2], 0.6]; }
  return patterned(coat) ? h4(0xC9788A, 0.6) : h4(0x5E3E33, 0.6);
};
// Whether the cat may be waving now (the AI agent demo). The paw's height says how far.
const mayWave = (p) => p.wantsAttention;

function roundedQuad(ctx, tl, tr, br, bl, r) {
  ctx.moveTo((tl.x + tr.x) / 2, (tl.y + tr.y) / 2);
  ctx.arcTo(tr.x, tr.y, br.x, br.y, r);
  ctx.arcTo(br.x, br.y, bl.x, bl.y, r);
  ctx.arcTo(bl.x, bl.y, tl.x, tl.y, r);
  ctx.arcTo(tl.x, tl.y, tr.x, tr.y, r);
  ctx.closePath();
}
function ellipse(ctx, x, y, w, h) { ctx.ellipse(x + w / 2, y + h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2); }
function roundRect(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
const quadPoint = (p0, p1, p2, t) => { const m = 1 - t; return { x: m * m * p0.x + 2 * m * t * p1.x + t * t * p2.x, y: m * m * p0.y + 2 * m * t * p1.y + t * t * p2.y }; };
const quadTangent = (p0, p1, p2, t) => { const m = 1 - t; return { x: 2 * m * (p1.x - p0.x) + 2 * t * (p2.x - p1.x), y: 2 * m * (p1.y - p0.y) + 2 * t * (p2.y - p1.y) }; };
function blend(a, b, t) { t = clamp(t, 0, 1); return [0, 1, 2, 3].map((i) => a[i] + (b[i] - a[i]) * t); }

export function projectHead3D(x, y, z, yawRad, pitchRad) {
  const cy = Math.cos(yawRad), sy = Math.sin(yawRad);
  const x1 = x * cy + z * sy, z1 = -x * sy + z * cy;
  const cp = Math.cos(pitchRad), sp = Math.sin(pitchRad);
  return { x: x1, y: y * cp + z1 * sp, z: -y * sp + z1 * cp };
}

// ---- Tail ----
export function tailCurve(p) {
  const seatX = SEAT.x + p.bodyShiftX.value, seatY = SEAT.y;
  const ph = p.tailPhase, hunt = clamp(p.huntIntensity.value, 0, 1);
  const wag1 = Math.sin(ph) * (8 + hunt * 5.5), wag2 = Math.cos(ph * 1.3) * (6 + hunt * 4.5);
  const lash = p.tailLash;
  const lash1 = Math.sin(ph) * lash * 3;
  const lash2 = Math.sin(ph - 0.6) * lash * 7, lash2x = Math.cos(ph - 0.6) * lash * 2.5;
  const lash3 = Math.sin(ph - 1.2) * lash * 10, lash3x = Math.cos(ph - 1.2) * lash * 4;
  const huntDrop = hunt * 14, lift = p.playLevel * 18;
  return [
    { x: seatX + 34, y: seatY - 6 },
    { x: seatX + 64, y: seatY + 2 + wag1 * 0.35 + huntDrop * 0.4 - lift + lash1 },
    { x: seatX + 66 + wag2 * 0.4 + lash2x, y: seatY - 26 + wag1 * 0.7 + huntDrop - lift + lash2 },
    { x: seatX + 91 + wag2 * 0.5 + lash3x, y: seatY - 30 + wag1 * 0.85 + huntDrop - lift * 0.8 + lash3 },
  ];
}
export function bezierPoint(c, t) {
  const u = 1 - t;
  return { x: u * u * u * c[0].x + 3 * u * u * t * c[1].x + 3 * u * t * t * c[2].x + t * t * t * c[3].x,
           y: u * u * u * c[0].y + 3 * u * u * t * c[1].y + 3 * u * t * t * c[2].y + t * t * t * c[3].y };
}
function bezierPrefix(c, t) {
  const l = (a, b) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const p01 = l(c[0], c[1]), p12 = l(c[1], c[2]), p23 = l(c[2], c[3]), p012 = l(p01, p12), p123 = l(p12, p23);
  return [c[0], p01, p012, l(p012, p123)];
}
function drawTail(ctx, p, coat) {
  const shown = 1 - p.tailTuck * 0.97;
  if (shown <= 0.05) return;
  const full = tailCurve(p);
  const [root, c1, c2, tip] = shown < 1 ? bezierPrefix(full, shown) : full;
  ctx.save();
  // A look's outline: under the tail, a little wider (cheaper), unless the tail is see-through and would show it; then
  // round its edge, after it. Either way the body, drawn later, covers its root.
  const edge = lookColor("bodyOutline"), under = edge && earTailColor(coat)[3] >= 1;
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  if (under) {
    ctx.strokeStyle = css(edge); ctx.lineWidth = 11 + 2 * EDGE_WIDTH;
    ctx.beginPath(); ctx.moveTo(root.x, root.y); ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, tip.x, tip.y); ctx.stroke();
  }
  ctx.strokeStyle = css(earTailColor(coat));
  ctx.lineWidth = 11;
  ctx.beginPath(); ctx.moveTo(root.x, root.y); ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, tip.x, tip.y); ctx.stroke();
  if (patterned(coat) && shown >= 1) {
    ctx.strokeStyle = hex(coat === "shorthair" ? 0x55595A : 0xA57543, 0.5);
    ctx.lineWidth = 3.5; ctx.lineCap = "butt";
    for (const t of [0.5, 0.78]) {
      const u = 1 - t, q = bezierPoint([root, c1, c2, tip], t);
      const dx = 3 * u * u * (c1.x - root.x) + 6 * u * t * (c2.x - c1.x) + 3 * t * t * (tip.x - c2.x);
      const dy = 3 * u * u * (c1.y - root.y) + 6 * u * t * (c2.y - c1.y) + 3 * t * t * (tip.y - c2.y);
      const len = Math.max(0.001, Math.hypot(dx, dy)), nx = (-dy / len) * 5.5, ny = (dx / len) * 5.5;
      ctx.beginPath(); ctx.moveTo(q.x + nx, q.y + ny); ctx.lineTo(q.x - nx, q.y - ny); ctx.stroke();
    }
  }
  // A look's tail paint sits on the whole tail, so it slides out of sight as the tail tucks away.
  if (LOOK && LOOK.has("tail")) {
    ctx.save();
    if (LOOK.needsClip.tail || shown < 1) { ctx.beginPath(); strokeOutline(ctx, [root, c1, c2, tip], 5.5); ctx.clip(); }
    const upper = [], lower = [];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16, q = bezierPoint(full, t), d = bezierTangent(full, t);
      const len = Math.max(0.001, Math.hypot(d.x, d.y)), nx = (-d.y / len) * 5.5, ny = (d.x / len) * 5.5;
      upper.push({ x: q.x - nx, y: q.y - ny }); lower.push({ x: q.x + nx, y: q.y + ny });
    }
    LOOK.drawBending(ctx, "tail", new LimbGrid(upper, lower, 5.5));
    ctx.restore();
  }
  if (edge && !under) { ctx.beginPath(); strokeOutline(ctx, [root, c1, c2, tip], 5.5); strokeEdge(ctx, edge); }
  ctx.restore();
}
function bezierTangent(c, t) {
  const u = 1 - t;
  return { x: 3 * u * u * (c[1].x - c[0].x) + 6 * u * t * (c[2].x - c[1].x) + 3 * t * t * (c[3].x - c[2].x),
           y: 3 * u * u * (c[1].y - c[0].y) + 6 * u * t * (c[2].y - c[1].y) + 3 * t * t * (c[3].y - c[2].y) };
}
// The outline of a cubic curve stroked `r` wide on each side with round caps (the canvas can't turn a stroke into a
// path, so the clip is built from points: 32 along each side and a half circle at each end).
function strokeOutline(ctx, c, r) {
  const left = [], right = [];
  for (let i = 0; i <= 32; i++) {
    const t = i / 32, q = bezierPoint(c, t), d = bezierTangent(c, t), len = Math.max(0.001, Math.hypot(d.x, d.y));
    left.push({ x: q.x - (d.y / len) * r, y: q.y + (d.x / len) * r }); right.push({ x: q.x + (d.y / len) * r, y: q.y - (d.x / len) * r });
  }
  const cap = (center, from) => {
    const a0 = Math.atan2(from.y - center.y, from.x - center.x);
    for (let k = 1; k < 12; k++) { const a = a0 - (Math.PI * k) / 12; ctx.lineTo(center.x + Math.cos(a) * r, center.y + Math.sin(a) * r); }
  };
  ctx.moveTo(left[0].x, left[0].y);
  for (const q of left) ctx.lineTo(q.x, q.y);
  cap(c[3], left[32]);
  for (let i = 32; i >= 0; i--) ctx.lineTo(right[i].x, right[i].y);
  cap(c[0], right[0]);
  ctx.closePath();
}

// ---- Mouse and keyboard ----
const KB_THEME = {
  classicMilk: {
    mouse: [[0.955, 0.950, 0.925], [0.14, 0.14, 0.16], [0.96, 0.69, 0.16]],
    base: [0.10, 0.10, 0.12, 1], deck: [0.14, 0.14, 0.16, 1], key: [0.968, 0.964, 0.942, 1], keyBorder: [0.78, 0.77, 0.74, 0.75], accent: [0.97, 0.70, 0.16, 1],
  },
};
function drawMouse(ctx, p) {
  const th = KB_THEME.classicMilk;
  const cx = MOUSE_BASE.x + p.mouseOffset.point.x, cy = MOUSE_BASE.y + p.mouseOffset.point.y;
  const press = Math.max(p.mousePressLeft.value, p.mousePressRight.value) * 1.6;
  const [body, border, wheel] = th.mouse;
  ctx.save();
  ctx.translate(cx, cy + press);
  ctx.rotate(0.22);
  ctx.fillStyle = "rgba(0,0,0,0.24)";
  ctx.beginPath(); ellipse(ctx, -13.5, -9.5, 27, 31); ctx.fill();
  ctx.fillStyle = C(...body);
  ctx.beginPath(); ellipse(ctx, -13.5, -16.5, 27, 33); ctx.fill();
  for (const [v, x] of [[p.mousePressLeft.value, 0], [p.mousePressRight.value, -14]]) {
    if (v > 0.05) {
      ctx.save(); ctx.beginPath(); ellipse(ctx, -13.5, -16.5, 27, 33); ctx.clip();
      ctx.fillStyle = C(0.79, 0.95, 0.25, 0.38 * v); ctx.fillRect(x, 0, 14, 17); ctx.restore();
    }
  }
  ctx.strokeStyle = C(...border, 0.32); ctx.lineWidth = 1.05;
  ctx.beginPath(); ctx.moveTo(0, 16); ctx.lineTo(0, 1.5); ctx.stroke();
  ctx.fillStyle = C(...wheel);
  ctx.beginPath(); roundRect(ctx, -1.9, 2.5, 3.8, 8.5, 1.9); ctx.fill();
  ctx.save(); ctx.beginPath(); roundRect(ctx, -1.9, 2.5, 3.8, 8.5, 1.9); ctx.clip();
  ctx.strokeStyle = C(...border, 0.38); ctx.lineWidth = 0.8;
  const spacing = 2.8, off = ((p.wheelPhase % spacing) + spacing) % spacing;
  ctx.beginPath();
  for (let y = 2.5 - spacing + off; y < 11 + spacing; y += spacing) { ctx.moveTo(-1.9, y); ctx.lineTo(1.9, y); }
  ctx.stroke(); ctx.restore();
  ctx.strokeStyle = C(...border); ctx.lineWidth = 1.7;
  ctx.beginPath(); ellipse(ctx, -13.5, -16.5, 27, 33); ctx.stroke();
  ctx.restore();
}

function drawKeyboard(ctx, p, eye) {
  const th = KB_THEME.classicMilk;
  const tl = screenQuadPoint(-0.012, -0.04), tr = screenQuadPoint(1.012, -0.04);
  const bl = screenQuadPoint(-0.016, 1.04), br = screenQuadPoint(1.016, 1.04);
  const depth = 4.5;
  const dy = (pt, d) => ({ x: pt.x, y: pt.y + d });
  ctx.fillStyle = "rgba(0,0,0,0.22)";
  ctx.beginPath(); roundedQuad(ctx, dy(tl, depth + 2), dy(tr, depth + 2), dy(br, depth + 3), dy(bl, depth + 3), 6); ctx.fill();
  ctx.fillStyle = css(th.base);
  ctx.beginPath(); roundedQuad(ctx, dy(tl, depth), dy(tr, depth), dy(br, depth), dy(bl, depth), 5.5); ctx.fill();
  ctx.fillStyle = css(th.deck);
  ctx.beginPath(); roundedQuad(ctx, tl, tr, br, bl, 5); ctx.fill();
  const padU = 0.0028, padV = 0.014;
  for (const cap of KEYCAPS) {
    const glow = p.keyGlow.get(cap.key) || 0;
    const su0 = 1 - (cap.xUnits + cap.widthUnits) + padU, su1 = 1 - cap.xUnits - padU;
    const sv0 = 1 - (cap.row + 1) / 5 + padV, sv1 = 1 - cap.row / 5 - padV;
    const press = glow * 1.9;
    const kTL = dy(screenQuadPoint(su0, sv0), press), kTR = dy(screenQuadPoint(su1, sv0), press);
    const kBR = dy(screenQuadPoint(su1, sv1), press), kBL = dy(screenQuadPoint(su0, sv1), press);
    let fill = cap.amber ? th.accent : th.key;
    if (glow > 0.02) fill = blend(fill, eye.glow, glow * 0.55);
    ctx.beginPath(); roundedQuad(ctx, kTL, kTR, kBR, kBL, 1.6);
    ctx.fillStyle = css(fill); ctx.fill();
    ctx.strokeStyle = css(th.keyBorder); ctx.lineWidth = 0.65; ctx.stroke();
    const isSpace = cap.key === "space";
    const legend = isSpace ? "space" : keycapLegend(cap.key);
    if (legend) {
      let cx = (kTL.x + kTR.x + kBR.x + kBL.x) / 4, cy = (kTL.y + kTR.y + kBR.y + kBL.y) / 4;
      if (isSpace) { const sp = screenQuadPoint(su0 + (su1 - su0) * 0.82, (sv0 + sv1) / 2); cx = sp.x; cy = sp.y + press; }
      ctx.save();
      ctx.translate(cx, cy); ctx.rotate(Math.PI + 0.052);
      ctx.fillStyle = C(0.14, 0.14, 0.16, 0.78);
      ctx.font = `600 ${[...legend].length <= 1 ? 5.2 : 4.2}px ${FONT}`;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(legend, 0, 0.3);
      ctx.restore();
    }
  }
  for (const [key, glow] of p.keyGlow) {
    if (glow <= 0.05) continue;
    const c = keyPoint(key), r = 17 + glow * 6;
    const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, r);
    g.addColorStop(0, css(eye.glow, 0.36 * glow)); g.addColorStop(1, css(eye.glow, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, Math.PI * 2); ctx.fill();
  }
}

// ---- Ears ----
export function earCorners(isLeft, fold, twitch, flat = 0) {
  const sign = isLeft ? -1 : 1;
  const a = sign * (0.06 + fold * 0.34 + flat * 0.62) + twitch;
  const len = 32 * (1 - 0.42 * flat);
  return {
    inner: { x: sign * 9, y: -16 + flat * 2, z: 0 }, outer: { x: sign * 35, y: -5 + flat * 1.5, z: -2 },
    tip: { x: sign * 24.5 + Math.sin(a) * len, y: -20 - Math.cos(a) * len, z: -3 - flat * 10 }, angle: a,
  };
}
function drawEars(ctx, center, p, coat) {
  ctx.save();
  ctx.translate(center.x, center.y); ctx.rotate(p.headTilt.value);
  const yawRad = p.headYaw.value * 0.5, pitchRad = p.headPitch.value * 0.36;
  const twitch = p.earTwitch.value * 0.045, flat = clamp(p.angerLevel, 0, 1);
  for (const isLeft of [true, false]) {
    const sign = isLeft ? -1 : 1;
    const e = earCorners(isLeft, p.earFold.value, isLeft ? twitch : -twitch, flat);
    const pr = (c) => projectHead3D(c.x, c.y, c.z, yawRad, pitchRad);
    const ib = pr(e.inner), ob = pr(e.outer), tp = pr(e.tip);
    const tL = { x: tp.x - sign * 3.8, y: tp.y + 2.8 }, tR = { x: tp.x + sign * 3.8, y: tp.y + 3.2 };
    ctx.beginPath();
    ctx.moveTo(ib.x, ib.y);
    ctx.quadraticCurveTo((ib.x + tL.x) / 2 - sign * 1.5, (ib.y + tL.y) / 2 - 2, tL.x, tL.y);
    ctx.quadraticCurveTo(tp.x, tp.y - 2.2, tR.x, tR.y);
    ctx.quadraticCurveTo((ob.x + tR.x) / 2 + sign * 2.5, (ob.y + tR.y) / 2 - 2, ob.x, ob.y);
    ctx.closePath();
    ctx.fillStyle = css(earTailColor(coat)); ctx.fill();
    const part = isLeft ? "leftEar" : "rightEar";
    if (LOOK && LOOK.has(part)) {
      ctx.save(); ctx.clip();
      LOOK.drawRigid(ctx, part, transform(restEar(isLeft), [ib, ob, tp]));
      ctx.restore();
    }
    const edge = lookColor("bodyOutline");   // the head, drawn next, covers the ear's base and its line
    if (edge) strokeEdge(ctx, edge);
  }
  ctx.restore();
}

// ---- Body and head outline ----
// The chest turns a little with the head. When the head turns, the outline beside the neck moves with it (the head's
// center 7.5 points all the way round, its cheeks 1.2 more), so the body's colors there move along by the same amount:
// all of it at the cheeks, none at the hips, the way the cat looks. The coat's body marks and a look's belly paint both do.
export const CHEST_TURN = 8.7;
const NECK_Y = [-95, -76, -48, -14];   // the outline from cheek to hip at rest (body-local heights): cheek, its 2 controls, hip
export const CHEST_STILL = NECK_Y[3];   // from this height down (the hips), the body's colors don't move
/** How much of the cheeks' sideways move a body point at height y (body-local, at rest) makes: the cheek-to-hip curve's
 *  first two points move with the head and its last two with the body, so at its parameter t it moves 1 − 3t² + 2t³. */
export function chestTurn(y) {
  if (y <= NECK_Y[0]) return 1;
  if (y >= NECK_Y[3]) return 0;
  let lo = 0, hi = 1;
  for (let i = 0; i < 18; i++) {
    const t = (lo + hi) / 2, u = 1 - t;
    if (u * u * u * NECK_Y[0] + 3 * u * u * t * NECK_Y[1] + 3 * u * t * t * NECK_Y[2] + t * t * t * NECK_Y[3] < y) lo = t; else hi = t;
  }
  const t = (lo + hi) / 2;
  return 1 - 3 * t * t + 2 * t * t * t;
}
function coatMarkPoint(x, y, onHead, skull, coat, seatX, seatY, head, p) {
  if (onHead) {
    const depth = coat === "orangeWhite" ? 29.6 * Math.sqrt(Math.max(0, 1 - (x / 46) ** 2 - (y / 40) ** 2)) : 27.5;
    const q = skull ? { x, y } : projectHead3D(x, y, depth, p.headYaw.value * 0.5, p.headPitch.value * 0.36);
    const c = Math.cos(p.headTilt.value), s = Math.sin(p.headTilt.value);
    return { x: head.x + q.x * c - q.y * s, y: head.y + q.x * s + q.y * c };
  }
  const sy = p.bodySquash.value, sx = 1 + (1 - sy) * 0.55;
  const c = Math.cos(p.bodyTilt.value), s = Math.sin(p.bodyTilt.value);
  x += p.headYaw.value * CHEST_TURN * chestTurn(y);
  return { x: seatX + x * sx * c - y * sy * s, y: seatY + x * sx * s + y * sy * c };
}
let NO_HEAD = false;   // drawCatLayer "bodyNoHead": the head's own marks left out
/** The head ball's outline as seen now: the coat's own face colors end there, like a look's head paint. */
function headFace(head, p) {
  const path = new Path2D();
  LookPaint.addHeadCover(path, head, p.headYaw.value * 0.5, p.headPitch.value * 0.36, p.headTilt.value);
  return path;
}
// The head's marks are cut as one group, so their soft edges along the cut don't leave a hairline of the color underneath
// (as clipping each one would, in browsers that soften clip edges): they're drawn on this canvas, then copied in, clipped.
let faceLayer = null;
function beginFaceGroup(ctx, head) {
  const t = ctx.getTransform(), xs = [], ys = [];
  for (const [dx, dy] of [[-64, -64], [64, -64], [-64, 64], [64, 64]]) {
    const q = t.transformPoint({ x: head.x + dx, y: head.y + dy }); xs.push(q.x); ys.push(q.y);
  }
  const x = Math.max(0, Math.floor(Math.min(...xs))), y = Math.max(0, Math.floor(Math.min(...ys)));
  const w = Math.min(ctx.canvas.width, Math.ceil(Math.max(...xs))) - x, h = Math.min(ctx.canvas.height, Math.ceil(Math.max(...ys))) - y;
  if (w <= 0 || h <= 0) return null;
  faceLayer ||= document.createElement("canvas");
  if (faceLayer.width < w) faceLayer.width = w;
  if (faceLayer.height < h) faceLayer.height = h;
  const g = faceLayer.getContext("2d");
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, h);
  g.setTransform(t.a, t.b, t.c, t.d, t.e - x, t.f - y);
  return { g, x, y, w, h };
}
function endFaceGroup(ctx, group, face) {
  ctx.save(); ctx.clip(face); ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(faceLayer, 0, 0, group.w, group.h, group.x, group.y, group.w, group.h);
  ctx.restore();
}
// Body colors listed before the face lie under the head, so they don't show inside it (the Shorthair's white chest): the
// head's fur is filled over them there, source-atop (cheaper than cutting them round it, which is kept for a see-through fur, where a
// second coat of it would show). The ones listed after the face lie over it and are drawn whole (the Orange & white's
// orange patches).
function drawCoatMarks(ctx, seatX, seatY, head, p, coat) {
  const face = NO_HEAD ? null : headFace(head, p), fur = bodyColor(coat), refill = fur[3] >= 1;
  const furMark = lookColor("fur") ? COAT_FUR[coat] : undefined;   // the pattern's fur-colored shapes take the look's Fur
  let group, aroundFace = false, under = false, afterFace = false;   // the head's marks / body marks cut round it / ...
  // Source-atop: the fill only recolors what's there, so the outline's soft edge keeps its coverage (a plain fill would
  // give it a second coat where the head's edge meets the outline).
  const coverUnder = () => {
    if (!under || !face || !refill) return;
    ctx.save(); ctx.globalCompositeOperation = "source-atop"; ctx.fillStyle = css(fur); ctx.fill(face); ctx.restore();
  };
  for (const m of COAT_MARKS[coat] || []) {
    if (m.h && !afterFace) {
      afterFace = true;
      if (aroundFace) { ctx.restore(); aroundFace = false; }
      coverUnder();
    }
    if (NO_HEAD && m.h) continue;
    if (m.h && group === undefined) group = beginFaceGroup(ctx, head);
    if (!m.h && group !== undefined) { if (group) endFaceGroup(ctx, group, face); group = undefined; }
    if (!m.h && !afterFace) {
      under = true;
      if (face && !refill && !aroundFace) {
        const out = new Path2D(); out.rect(-1000, -1000, 3000, 3000); out.addPath(face);
        ctx.save(); ctx.clip(out, "evenodd"); aroundFace = true;
      }
    }
    const g = m.h ? group?.g : ctx;
    if (!g) continue;   // the head is off the canvas
    g.beginPath();
    for (let i = 0; i < m.p.length; i += 2) {
      const q = coatMarkPoint(m.p[i], m.p[i + 1], m.h, m.s, coat, seatX, seatY, head, p);
      if (i === 0) g.moveTo(q.x, q.y); else g.lineTo(q.x, q.y);
    }
    const rgb = parseInt(m.c.slice(1), 16);
    const color = rgb === furMark ? css([fur[0], fur[1], fur[2], fur[3] * m.a]) : hex(rgb, m.a);
    if (m.w === 0) { g.closePath(); g.fillStyle = color; g.fill(); }
    else { g.strokeStyle = color; g.lineWidth = m.w; g.lineCap = "round"; g.lineJoin = "round"; g.stroke(); }
  }
  if (group) endFaceGroup(ctx, group, face);
  if (aroundFace) ctx.restore();
  if (!afterFace) coverUnder();   // a coat with no face marks after its body marks
}
function silhouettePath(seatX, seatY, hc, breath, p) {
  const yaw = p.headYaw.value, pitch = p.headPitch.value, hTilt = p.headTilt.value, bTilt = p.bodyTilt.value;
  const cH = Math.cos(hTilt), sH = Math.sin(hTilt);
  const H = (lx, ly) => ({ x: hc.x + lx * cH - ly * sH, y: hc.y + lx * sH + ly * cH });
  const cB = Math.cos(bTilt), sB = Math.sin(bTilt), sy = p.bodySquash.value, sx = 1 + (1 - sy) * 0.55;
  const B = (lx, ly) => { const rx = lx * sx, ry = ly * sy; return { x: seatX + rx * cB - ry * sB, y: seatY + rx * sB + ry * cB }; };
  const cheekShift = yaw * 3, crownDrop = pitch * 2;
  const lcx = -42.5 + cheekShift * 0.4, rcx = 42.5 + cheekShift * 0.4;
  const crown = H(cheekShift * 0.2, -30 + crownDrop), rCheek = H(rcx, 5), rHip = B(49, -14), rBot = B(24, 12), lBot = B(-24, 12), lHip = B(-49, -14), lCheek = H(lcx, 5);
  const path = new Path2D();
  const curve = (c1, c2, to) => path.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, to.x, to.y);
  path.moveTo(crown.x, crown.y);
  curve(H(26 + cheekShift * 0.3, -30 + crownDrop), H(rcx + 1.5, -14), rCheek);
  curve(H(rcx - 2.5, 24), B(51.5, -48 + breath * 0.5), rHip);
  curve(B(47, 5), B(36, 12), rBot);
  path.lineTo(lBot.x, lBot.y);
  curve(B(-36, 12), B(-47, 5), lHip);
  curve(B(-51.5, -48 + breath * 0.5), H(lcx + 2.5, 24), lCheek);
  curve(H(lcx - 1.5, -14), H(-26 + cheekShift * 0.3, -30 + crownDrop), crown);
  path.closePath();
  return path;
}
function drawSilhouette(ctx, seatX, seatY, hc, breath, p, coat) {
  const yaw = p.headYaw.value, pitch = p.headPitch.value, hTilt = p.headTilt.value, bTilt = p.bodyTilt.value;
  const cB = Math.cos(bTilt), sB = Math.sin(bTilt), sy = p.bodySquash.value, sx = 1 + (1 - sy) * 0.55;
  const path = silhouettePath(seatX, seatY, hc, breath, p);

  // A look's outline round the tucked paws, drawn first (twice as wide): the body and the paws, drawn over it, leave
  // only the part outside them. If either is see-through it would show, so then it goes round them after, outside the body.
  const pawEdge = lookColor("bodyOutline");
  const pawsUnder = pawEdge && pawColor(coat)[3] >= 1 && (coat === "siamese" ? siameseBody() : bodyColor(coat))[3] >= 1;
  if (pawsUnder) {
    ctx.save();
    ctx.translate(seatX, seatY); ctx.rotate(bTilt); ctx.scale(sx, sy);
    ctx.strokeStyle = css(pawEdge); ctx.lineWidth = 2 * EDGE_WIDTH;
    for (const x of p.hindFootActive.value < 0.35 ? [-35, 18] : [-35]) { ctx.beginPath(); ellipse(ctx, x, 3, 17, 11); ctx.stroke(); }
    ctx.restore();
  }
  // A look's head and belly paint goes inside the same clip as the coat's own marks.
  const bodyLook = LOOK && (LOOK.has("head") || LOOK.has("belly"));
  ctx.save();
  if (coat !== "siamese") {
    ctx.fillStyle = css(bodyColor(coat)); ctx.fill(path);
    if (patterned(coat) || bodyLook) {
      ctx.save(); ctx.clip(path);
      if (patterned(coat)) drawCoatMarks(ctx, seatX, seatY, hc, p, coat);
      if (bodyLook) drawLookBody(ctx, seatX, seatY, hc, p);
      ctx.restore();
    }
  } else {
    ctx.clip(path);
    const g = ctx.createLinearGradient(seatX, hc.y - 34, seatX, seatY + 18);
    const fur = lookColor("fur"), latte = fur ? blend(fur, S_MOCHA, 0.2) : S_LATTE;
    g.addColorStop(0, css(siameseBody())); g.addColorStop(0.15, css(siameseBody())); g.addColorStop(1, css(latte));
    ctx.fillStyle = g; ctx.fillRect(0, 0, 360, 320);
    if (!NO_HEAD) {   // the face's darker mask
      ctx.save(); ctx.clip(headFace(hc, p));
      const yawRad = yaw * 0.5, pitchRad = pitch * 0.36;
      ctx.translate(hc.x, hc.y); ctx.rotate(hTilt);
      const mc = projectHead3D(0, 2.5, 27, yawRad, pitchRad);
      ctx.translate(mc.x, mc.y);
      ctx.scale(Math.max(0.76, Math.cos(yawRad * 0.7)) * 1.18, Math.max(0.82, Math.cos(pitchRad * 0.7)) * 0.88);
      const mg = ctx.createRadialGradient(0, 0, 2, 0, 0, 31);
      mg.addColorStop(0, css(S_POINT)); mg.addColorStop(0.44, css(S_POINT, 0.96)); mg.addColorStop(0.74, css(S_MOCHA, 0.7)); mg.addColorStop(1, css(S_MOCHA, 0));
      ctx.fillStyle = mg; ctx.beginPath(); ctx.arc(0, 0, 31, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    if (bodyLook) drawLookBody(ctx, seatX, seatY, hc, p);
  }
  ctx.restore();
  const edge = lookColor("bodyOutline") || (coat === "siamese" ? siameseLine() : null);   // round the head and body
  if (edge) strokeEdge(ctx, edge, path);

  // Tucked hind paws along the bottom edge (a look's belly paint goes on over them: this space is the belly's own)
  ctx.save();
  ctx.translate(seatX, seatY); ctx.rotate(bTilt); ctx.scale(sx, sy);
  const rightPawTucked = p.hindFootActive.value < 0.35;
  ctx.fillStyle = css(pawColor(coat));
  ctx.beginPath(); ellipse(ctx, -35, 3, 17, 11); ctx.fill();
  if (rightPawTucked) { ctx.beginPath(); ellipse(ctx, 18, 3, 17, 11); ctx.fill(); }
  if (LOOK && LOOK.pawPieces.length) {
    ctx.save();
    ctx.beginPath();
    for (const [i, paw] of TUCKED_PAWS.entries()) if (i === 0 || rightPawTucked) { ctx.moveTo(paw.x + paw.w, paw.y + paw.h / 2); ellipse(ctx, paw.x, paw.y, paw.w, paw.h); }
    ctx.clip();
    LOOK.drawPawPaint(ctx);
    ctx.restore();
  }
  ctx.strokeStyle = coat === "siamese" ? css(siameseBody(), 0.55) : css(creaseColor(coat), 0.58);
  ctx.lineWidth = 1.3; ctx.lineCap = "round";
  ctx.beginPath(); ctx.arc(-26.5, 8.5, 7.5, 0.25, Math.PI - 0.25); ctx.stroke();
  if (p.hindFootActive.value < 0.35) { ctx.beginPath(); ctx.arc(26.5, 8.5, 7.5, 0.25, Math.PI - 0.25); ctx.stroke(); }
  // Two toe lines in each tucked paw's curve, placed like the front paws' (in the curve's color).
  ctx.lineWidth = 1.2; ctx.beginPath();
  for (const x of rightPawTucked ? [-26.5, 26.5] : [-26.5]) for (const k of [-1, 1]) { ctx.moveTo(x + k * 2.55, 11.65); ctx.lineTo(x + k * 2.55, 14.5); }
  ctx.stroke();
  ctx.restore();
  if (pawEdge && !pawsUnder) {
    ctx.save();
    const outside = new Path2D(); outside.rect(-1000, -1000, 3000, 3000); outside.addPath(path); ctx.clip(outside, "evenodd");
    ctx.translate(seatX, seatY); ctx.rotate(bTilt); ctx.scale(sx, sy);
    for (const x of rightPawTucked ? [-35, 18] : [-35]) { ctx.beginPath(); ellipse(ctx, x, 3, 17, 11); strokeEdge(ctx, pawEdge); }
    ctx.restore();
  }
}
// ---- The front legs drawn sitting ----
// drawFrontPaws draws a front leg sitting (drawIdleLeg) while its paw rests and isn't typing or on the mouse; otherwise
// it's a moving arm (drawLimb).
function frontLegsSitting(p) {
  const l = p.leftPaw.point, r = p.rightPaw.point;
  return [Math.hypot(l.x - LEFT_PAW_REST.x, l.y - LEFT_PAW_REST.y) < 6 && !p.leftPawOnMouse && !p.leftPawTyping,
          Math.hypot(r.x - RIGHT_PAW_REST.x, r.y - RIGHT_PAW_REST.y) < 6 && !p.rightPawTyping];
}
const idleLegTop = (seatX, seatY, sign) => ({ x: seatX + sign * 18, y: seatY - 33.5 });
const idleLegBottom = (seatX, seatY, sign) => ({ x: seatX + sign * 16, y: seatY + 12 });
// A sitting leg's two lines (drawIdleLeg strokes them) lean from the shoulder to the paw and aren't centered on it:
// sampled, they bound the leg's own colors and a look's paint on the leg.
function idleLegEdges(top, bottom, sign) {
  const midY = (top.y + bottom.y) / 2, inner = [], outer = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    outer.push(quadPoint({ x: top.x + sign * 8.5, y: top.y }, { x: top.x + sign * 9.5, y: midY }, { x: bottom.x + sign * 7.5, y: bottom.y - 1 }, t));
    inner.push(quadPoint({ x: top.x - sign * 7, y: top.y + 4 }, { x: top.x - sign * 6.5, y: midY }, { x: bottom.x - sign * 6, y: bottom.y - 1 }, t));
  }
  return { inner, outer };
}
// The space between the lines, running on straight down to `downTo`.
const idleLegOutline = (e, downTo) => [...e.outer, { x: e.outer[8].x, y: downTo }, { x: e.inner[8].x, y: downTo }, ...e.inner.slice().reverse()];
const traceRing = (ctx, ring) => { ring.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.closePath(); };
// A sitting leg fades at right angles to its slanted top edge (the inner line starts lower), so the whole edge starts
// see-through; `[x0, y0, x1, y1]` over the leg's length.
function sittingFadeLine(top, bottom, e) {
  const o = e.outer[0], i = e.inner[0], ex = i.x - o.x, ey = i.y - o.y, l = Math.hypot(ex, ey);
  let nx = -ey / l, ny = ex / l;
  if (ny < 0) { nx = -nx; ny = -ny; }
  const len = bottom.y + 2 - top.y, mx = (o.x + i.x) / 2, my = (o.y + i.y) / 2;
  return [mx, my, mx + nx * len, my + ny * len];
}
// A sitting leg's line from p0 to p2 (control p1), its first `trim` units left out: the rest is the same curve.
function trimmedQuad(ctx, p0, p1, p2, trim) {
  let t0 = 0, len = 0, prev = p0;
  for (let i = 1; i <= 128; i++) {
    const t = i / 128, q = quadPoint(p0, p1, p2, t);
    len += Math.hypot(q.x - prev.x, q.y - prev.y); prev = q;
    if (len >= trim) { t0 = t; break; }
  }
  const a = quadPoint(p0, p1, p2, t0);
  ctx.moveTo(a.x, a.y);
  ctx.quadraticCurveTo((1 - t0) * p1.x + t0 * p2.x, (1 - t0) * p1.y + t0 * p2.y, p2.x, p2.y);
}

// ---- The front arms' colors ----
// An arm grows out of the chest in two layers, each fading in from see-through over its own share of the arm, from the
// chest down: first the chest's own color (it covers a look's belly paint behind the arm), then the coat's arm color
// (the Shorthair's gray, the Orange & white's orange, the Siamese's mocha, darkening to its point by the paw). A "soft"
// fade is 0.9 of the way at 57% of it. Moving arms fade sooner, so an arm reaching for the mouse is solid where it
// leaves the chest. (Tuned by the user on a test page, 2026-12-20.)
const ARM_FADES = {
  sitting: { chest: [0, 0.40, true], coat: [0.06, 0.47, true], siamese: [0.05, 0.52] },
  moving: { chest: [0, 0.20], coat: [0, 0.35], siamese: [0.16, 0.49] },
};
function fadeIn(g, color, [start, end, soft]) {
  g.addColorStop(0, css(color, 0)); g.addColorStop(start, css(color, 0));
  if (soft) g.addColorStop(start + (end - start) * (0.37 / 0.65), css(color, (color[3] ?? 1) * 0.9));
  g.addColorStop(end, css(color)); g.addColorStop(1, css(color));
}
// The chest's color behind the arms: the Shorthair's white chest, the Siamese body's latte, the others' fur.
function chestColor(coat) {
  if (coat === "shorthair") return h4(0xF2EEE4);
  if (coat === "siamese") { const fur = lookColor("fur"); return fur ? blend(fur, S_MOCHA, 0.2) : S_LATTE; }
  return bodyColor(coat);
}
// An arm's two layers (the caller has clipped to the arm), fading along `line`.
function fillArm(ctx, coat, fades, line) {
  const layer = (stops) => {
    const g = ctx.createLinearGradient(line[0], line[1], line[2], line[3]);
    stops(g); ctx.fillStyle = g; ctx.fillRect(0, 0, 360, 320);
  };
  // A plain cat (no pattern, not the Siamese, opaque fur, no paint on its belly): the chest layer is the fur over the same
  // fur, so a plain fill draws the same picture without a gradient (as the apps do; there it saves time on every frame).
  const chest = chestColor(coat);
  if (!patterned(coat) && coat !== "siamese" && chest[3] >= 1 && !(LOOK && LOOK.has("belly"))) {
    ctx.fillStyle = css(chest); ctx.fillRect(0, 0, 360, 320); return;
  }
  layer((g) => fadeIn(g, chest, fades.chest));
  if (patterned(coat)) layer((g) => fadeIn(g, limbColor(coat), fades.coat));
  else if (coat === "siamese") layer((g) => {
    const [start, end] = fades.siamese;
    g.addColorStop(0, css(S_MOCHA, 0)); g.addColorStop(start, css(S_MOCHA, 0)); g.addColorStop(end, css(S_MOCHA)); g.addColorStop(1, css(S_POINT));
  });
}

// A look's belly and head paint (the caller has clipped to the silhouette). The belly moves with the body, and its chest
// turns a little with the head (chestTurn);
// the head paint lies on the head ball (lookpaint.js headBall), which turns with the head like the eyes.
function drawLookBody(ctx, seatX, seatY, head, p) {
  if (LOOK.has("belly")) {
    const sy = p.bodySquash.value, sx = 1 + (1 - sy) * 0.55, c = Math.cos(p.bodyTilt.value), s = Math.sin(p.bodyTilt.value);
    // The head covers the body: belly paint goes round the head ball, not over it.
    ctx.save();
    ctx.beginPath(); ctx.rect(-1000, -1000, 3000, 3000);
    LookPaint.addHeadCover(ctx, head, p.headYaw.value * 0.5, p.headPitch.value * 0.36, p.headTilt.value);
    ctx.clip("evenodd");
    const m = [sx * c, sx * s, -sy * s, sy * c, seatX, seatY], shift = p.headYaw.value * CHEST_TURN;
    if (shift === 0) LOOK.drawRigid(ctx, "belly", m);
    else LOOK.drawShifted(ctx, "belly", m, shift, chestTurn);
    ctx.restore();
  }
  if (LOOK.has("head")) LOOK.drawHead(ctx, head, p.headYaw.value * 0.5, p.headPitch.value * 0.36, p.headTilt.value);
}
// A clip for paint on a leg: the leg and its paw together. The paw ellipse goes round the same way as the leg's
// outline (`area` is the outline's signed area), so the two add up instead of cancelling where they overlap.
function clipToLimb(ctx, addOutline, area, paw) {
  ctx.beginPath();
  addOutline();
  const rx = paw.w / 2, ry = paw.h / 2, cx = paw.x + rx, cy = paw.y + ry;
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * 2 * Math.PI * (area >= 0 ? 1 : -1), x = cx + Math.cos(a) * rx, y = cy + Math.sin(a) * ry;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.clip();
}

// ---- Limbs ----
// The paw's outline, only the half toward the toes (`angle` turns local "up" to where the paw points), so no line
// crosses the wrist.
function strokeToeEnd(ctx, end, angle, pawR) {
  ctx.save();
  ctx.translate(end.x, end.y); ctx.rotate(angle);
  ctx.beginPath(); ctx.rect(-3 * pawR, -3 * pawR, 6 * pawR, 3.1 * pawR); ctx.clip();
  ctx.rotate(-angle); ctx.translate(-end.x, -end.y);
  ctx.beginPath(); ellipse(ctx, end.x - pawR, end.y - pawR * 0.85, pawR * 2, pawR * 1.7); ctx.stroke();
  ctx.restore();
}

// `frontArm`: a front arm (fillArm's two layers, the sitting legs' lines); otherwise the hind leg, as it was.
function drawLimb(ctx, start, control, end, startW, endW, outlineLeft, outlineAlpha, coat, coverOutline = 0, palm = 0, lookParts = null, frontArm = false) {
  const steps = 14, L = [], R = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, q = quadPoint(start, control, end, t), tan = quadTangent(start, control, end, t);
    const len = Math.max(0.001, Math.hypot(tan.x, tan.y)), nx = -tan.y / len, ny = tan.x / len;
    const hw = (startW + (endW - startW) * t) * 0.5;
    L.push({ x: q.x + nx * hw, y: q.y + ny * hw }); R.push({ x: q.x - nx * hw, y: q.y - ny * hw });
  }
  const limb = new Path2D();
  limb.moveTo(L[0].x, L[0].y);
  for (let i = 1; i < L.length; i++) limb.lineTo(L[i].x, L[i].y);
  for (let i = R.length - 1; i >= 0; i--) limb.lineTo(R[i].x, R[i].y);
  const t0 = quadTangent(start, control, end, 0), l0 = Math.max(0.001, Math.hypot(t0.x, t0.y));
  limb.quadraticCurveTo(start.x - (t0.x / l0) * startW * 0.5, start.y - (t0.y / l0) * startW * 0.5, L[0].x, L[0].y);
  limb.closePath();
  const pawR = endW * 0.58;
  const paw = () => { ctx.beginPath(); ellipse(ctx, end.x - pawR, end.y - pawR * 0.85, pawR * 2, pawR * 1.7); };
  // A look's paint on this leg: the fur side, or the pad side while it waves.
  const paintLook = () => {
    if (!lookParts || !LOOK) return;
    const part = palm > 0.5 ? lookParts.back : lookParts.front;
    if (!LOOK.has(part)) return;
    const grid = new LimbGrid(lookParts.innerIsLeftEdge ? L : R, lookParts.innerIsLeftEdge ? R : L, pawR);
    ctx.save();
    if (LOOK.needsClip[part]) {
      const outline = [...L, ...R.slice().reverse()];
      let area = 0;
      for (let i = 0; i < outline.length; i++) { const a = outline[i], b = outline[(i + 1) % outline.length]; area += a.x * b.y - b.x * a.y; }
      clipToLimb(ctx, () => {
        ctx.moveTo(L[0].x, L[0].y);
        for (let i = 1; i < L.length; i++) ctx.lineTo(L[i].x, L[i].y);
        for (let i = R.length - 1; i >= 0; i--) ctx.lineTo(R[i].x, R[i].y);
        ctx.quadraticCurveTo(start.x - (t0.x / l0) * startW * 0.5, start.y - (t0.y / l0) * startW * 0.5, L[0].x, L[0].y);
        ctx.closePath();
      }, area, { x: end.x - pawR, y: end.y - pawR * 0.85, w: pawR * 2, h: pawR * 1.7 });
    }
    LOOK.drawBending(ctx, part, grid);
    ctx.restore();
  };

  ctx.save();
  // A front arm's colors fade in from the chest (see fillArm).
  if (frontArm) { ctx.save(); ctx.clip(limb); fillArm(ctx, coat, ARM_FADES.moving, [start.x, start.y, end.x, end.y]); ctx.restore(); }
  if (coat !== "siamese") {
    if (patterned(coat)) {
      if (!frontArm) {
        ctx.save(); ctx.clip(limb);
        const g = ctx.createLinearGradient(start.x, start.y, end.x, end.y);
        // Fade in from the body, so the leg grows out of whatever fur is behind it.
        g.addColorStop(0, css(limbColor(coat), 0)); g.addColorStop(0.24, css(limbColor(coat))); g.addColorStop(1, css(limbColor(coat)));
        ctx.fillStyle = g; ctx.fillRect(0, 0, 360, 320); ctx.restore();
      }
      const first = Math.floor(steps * 0.72);
      ctx.beginPath(); ctx.moveTo(L[first].x, L[first].y);
      for (let i = first + 1; i < L.length; i++) ctx.lineTo(L[i].x, L[i].y);
      for (let i = R.length - 1; i >= first; i--) ctx.lineTo(R[i].x, R[i].y);
      ctx.closePath(); ctx.fillStyle = css(pawColor(coat)); ctx.fill();
      paw(); ctx.fill();
    } else {
      ctx.fillStyle = css(limbColor(coat)); if (!frontArm) ctx.fill(limb); paw(); ctx.fill();
    }
    paintLook();
  } else {
    if (!frontArm) {
      ctx.save(); ctx.clip(limb);
      const g = ctx.createLinearGradient(start.x, start.y, end.x, end.y);
      g.addColorStop(0, css(siameseBody(), 0)); g.addColorStop(0.16, css(siameseBody())); g.addColorStop(0.48, css(S_MOCHA)); g.addColorStop(0.78, css(S_POINT)); g.addColorStop(1, css(S_POINT));
      ctx.fillStyle = g; ctx.fillRect(0, 0, 360, 320); ctx.restore();
    }
    ctx.fillStyle = css(S_POINT); paw(); ctx.fill();
    paintLook();
    // A front arm's lines are the sitting legs'.
    ctx.strokeStyle = css(siameseLine(frontArm ? 0.62 : 0.72)); ctx.lineWidth = frontArm ? 1.45 : 1.25; ctx.lineCap = "round"; ctx.lineJoin = "round";
    const outer = outlineLeft ? R : L;
    ctx.beginPath(); ctx.moveTo(outer[3].x, outer[3].y);
    for (let i = 4; i < outer.length - 1; i++) ctx.lineTo(outer[i].x, outer[i].y);
    ctx.stroke();
  }
  // The arm's outer edge, as on the Siamese: the second line along the arm, like the first one.
  if (coat !== "siamese") {
    const outer = outlineLeft ? R : L;
    ctx.strokeStyle = frontArm ? css(creaseColor(coat)) : css(creaseColor(coat), outlineAlpha * 0.9);
    ctx.lineWidth = frontArm ? 1.45 : 1.35; ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.beginPath(); ctx.moveTo(outer[3].x, outer[3].y);
    for (let i = 4; i < outer.length - 1; i++) ctx.lineTo(outer[i].x, outer[i].y);
    ctx.stroke();
  }
  // The paw, pointing the way the forearm ends: its front (outline + two toe lines, as when sitting) or, while
  // waving (`palm`), its back (one pad, its narrow tip toward the toes). While it covers its eyes, the cover lines
  // below take over, cross-fading with these.
  const notCovering = 1 - Math.min(1, coverOutline * 1.4);
  const a0 = ctx.globalAlpha;   // a fading friend's cat draws at less than full alpha: keep that
  if (notCovering > 0.001) {
    const tan = quadTangent(start, control, end, 1), tl = Math.max(0.001, Math.hypot(tan.x, tan.y));
    const angle = Math.atan2(tan.y / tl, tan.x / tl) + Math.PI / 2;   // turns local "up" (-y) to the paw's direction
    // Both sides have the outline round the toe end; only the front has the two toe lines.
    ctx.save();
    ctx.globalAlpha = a0 * notCovering;
    ctx.strokeStyle = css(pawLineColor(coat)); ctx.lineCap = "round";
    ctx.lineWidth = 1.3; strokeToeEnd(ctx, end, angle, pawR);
    if (palm < 0.999) {
      ctx.globalAlpha = a0 * notCovering * (1 - palm);
      ctx.translate(end.x, end.y); ctx.rotate(angle);
      ctx.lineWidth = 1.2; ctx.beginPath();
      for (const k of [-1, 1]) { ctx.moveTo(k * pawR * 0.34, -pawR * 0.8); ctx.lineTo(k * pawR * 0.34, -pawR * 0.42); }
      ctx.stroke();
    }
    ctx.restore();
    if (palm > 0.001) {
      ctx.save();
      ctx.globalAlpha = a0 * palm * notCovering;
      ctx.translate(end.x, end.y); ctx.rotate(angle);
      const w = pawR, h = pawR * 0.8, cy = pawR * 0.05;
      ctx.beginPath();
      ctx.moveTo(0, cy - h * 0.55);
      ctx.bezierCurveTo(w * 0.3, cy - h * 0.55, w * 0.55, cy - h * 0.1, w * 0.5, cy + h * 0.25);
      ctx.bezierCurveTo(w * 0.45, cy + h * 0.62, w * 0.15, cy + h * 0.62, 0, cy + h * 0.45);
      ctx.bezierCurveTo(-w * 0.15, cy + h * 0.62, -w * 0.45, cy + h * 0.62, -w * 0.5, cy + h * 0.25);
      ctx.bezierCurveTo(-w * 0.55, cy - h * 0.1, -w * 0.3, cy - h * 0.55, 0, cy - h * 0.55);
      ctx.closePath();
      ctx.fillStyle = css(padColor(coat)); ctx.fill();
      ctx.strokeStyle = css(padEdgeColor(coat)); ctx.lineWidth = 0.5; ctx.stroke();
      ctx.restore();
    }
  }
  const edge = outlineLeft ? L : R;
  ctx.strokeStyle = frontArm ? (coat === "siamese" ? css(siameseLine(0.62)) : css(creaseColor(coat)))
    : coat === "siamese" ? css(siameseLine(outlineAlpha * 0.78)) : css(creaseColor(coat), outlineAlpha * 0.9);
  ctx.lineWidth = frontArm ? 1.45 : 1.35; ctx.lineCap = "round"; ctx.lineJoin = "round";
  const endIdx = Math.floor((edge.length - 1) * 0.68);
  ctx.beginPath(); ctx.moveTo(edge[2].x, edge[2].y);
  for (let i = 3; i <= endIdx; i++) ctx.lineTo(edge[i].x, edge[i].y);
  ctx.stroke();
  // Covering its eyes: the raised forearm and paw are in front of the face, so outline them (in the coat's
  // leg-line color) and add two toe lines, or a black paw would vanish against a black face.
  if (coverOutline > 0.01) {
    const line = coat === "siamese" ? siameseLine() : creaseColor(coat);
    ctx.strokeStyle = css(line, line[3] * Math.min(1, coverOutline * 1.4));
    ctx.lineWidth = 1.4;
    const first = Math.floor(steps * 0.4), lineA = line[3] * Math.min(1, coverOutline * 1.4);
    for (const e of [L, R]) {
      for (let i = first; i + 1 < e.length; i++) {   // fades in over the first few segments
        ctx.strokeStyle = css(line, lineA * Math.min(1, (i - first + 1) / 4));
        ctx.beginPath(); ctx.moveTo(e[i].x, e[i].y); ctx.lineTo(e[i + 1].x, e[i + 1].y); ctx.stroke();
      }
    }
    ctx.strokeStyle = css(line, lineA);
    // The toes point the way the paw points (along the forearm), as on every other paw.
    const tan = quadTangent(start, control, end, 1), tl = Math.max(0.001, Math.hypot(tan.x, tan.y));
    const dir = { x: tan.x / tl, y: tan.y / tl }, perp = { x: -dir.y, y: dir.x };
    strokeToeEnd(ctx, end, Math.atan2(dir.y, dir.x) + Math.PI / 2, pawR);   // round the toe end only, not across the wrist
    ctx.beginPath();
    for (const k of [-1, 1]) {
      const tip = { x: end.x + dir.x * pawR * 0.8 + perp.x * k * pawR * 0.34, y: end.y + dir.y * pawR * 0.8 + perp.y * k * pawR * 0.34 };
      ctx.moveTo(tip.x, tip.y); ctx.lineTo(tip.x - dir.x * pawR * 0.42, tip.y - dir.y * pawR * 0.42);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function drawIdleLeg(ctx, top, bottom, isLeft, coat) {
  const sign = isLeft ? -1 : 1;
  // The leg's own colors and a look's paint lie between its two lines (drawn last), running on down into the paw.
  const edges = idleLegEdges(top, bottom, sign), { inner, outer } = edges;
  const between = (downTo) => idleLegOutline(edges, downTo);
  const trace = (pts) => traceRing(ctx, pts);
  ctx.save();
  // The leg's colors fading in from the chest (see fillArm), then a patterned coat's white sock.
  ctx.save(); ctx.beginPath(); trace(between(bottom.y + 6)); ctx.clip();
  fillArm(ctx, coat, ARM_FADES.sitting, sittingFadeLine(top, bottom, edges));
  if (patterned(coat)) { ctx.fillStyle = css(pawColor(coat)); ctx.beginPath(); roundRect(ctx, bottom.x - 7.5, bottom.y - 13, 15, 18, 6.5); ctx.fill(); }
  ctx.restore();
  const pr = { x: bottom.x - 9.5, y: bottom.y - 5, w: 19, h: 12 };
  ctx.fillStyle = css(coat === "siamese" ? S_POINT : patterned(coat) ? pawColor(coat) : limbColor(coat));
  ctx.beginPath(); ellipse(ctx, pr.x, pr.y, pr.w, pr.h); ctx.fill();
  // A look's paint on the sitting leg (its fur side): the grid runs from the top of the leg to the bottom of the paw,
  // across from the inner line (toward the cat's middle) to the outer one.
  const part = isLeft ? "leftArmFront" : "rightArmFront";
  if (LOOK && LOOK.has(part)) {
    const pawBottom = pr.y + pr.h, edge = between(pawBottom);
    const grid = new LimbGrid([...inner, { x: inner[8].x, y: pawBottom }], [...outer, { x: outer[8].x, y: pawBottom }], 0);
    let area = 0;
    for (let i = 0; i < edge.length; i++) { const a = edge[i], b = edge[(i + 1) % edge.length]; area += a.x * b.y - b.x * a.y; }
    ctx.save();
    clipToLimb(ctx, () => trace(edge), area, pr);
    LOOK.drawBending(ctx, part, grid);
    ctx.restore();
  }
  ctx.strokeStyle = coat === "siamese" ? css(siameseLine(0.62)) : css(creaseColor(coat));
  ctx.lineWidth = 1.45; ctx.lineCap = "round";
  ctx.beginPath();
  // The lines start 8 units down, where the leg has faded in.
  trimmedQuad(ctx, { x: top.x + sign * 8.5, y: top.y }, { x: top.x + sign * 9.5, y: (top.y + bottom.y) / 2 }, { x: bottom.x + sign * 7.5, y: bottom.y - 1 }, 8);
  trimmedQuad(ctx, { x: top.x - sign * 7, y: top.y + 4 }, { x: top.x - sign * 6.5, y: (top.y + bottom.y) / 2 }, { x: bottom.x - sign * 6, y: bottom.y - 1 }, 8);
  ctx.stroke();
  ctx.save(); ctx.beginPath(); ctx.rect(pr.x - 2, bottom.y - 1, pr.w + 4, pr.h); ctx.clip();
  ctx.lineWidth = 1.3; ctx.beginPath(); ellipse(ctx, pr.x, pr.y, pr.w, pr.h); ctx.stroke(); ctx.restore();
  ctx.beginPath();
  for (const dx of [-3.3, 3.3]) { ctx.moveTo(bottom.x + dx, pr.y + pr.h - 4.2); ctx.lineTo(bottom.x + dx, pr.y + pr.h - 1.4); }
  ctx.lineWidth = 1.2; ctx.stroke();
  ctx.restore();
}

function drawFrontPaws(ctx, seatX, seatY, breath, p, coat) {
  const lPos = p.leftPaw.point, rPos = p.rightPaw.point;
  const shoulder = (x) => {
    const sy = p.bodySquash.value, sx = 1 + (1 - sy) * 0.55, c = Math.cos(p.bodyTilt.value), s = Math.sin(p.bodyTilt.value);
    const faceBottom = 126 + p.headOffsetY.value + p.headPitch.value * 4.8 + breath * 1.1 + 52;
    return { x: seatX + x * sx * c + 43 * sy * s, y: Math.max(seatY + x * sx * s - 43 * sy * c, faceBottom) };
  };
  const ls = shoulder(-20), rs = shoulder(20);
  // Covering its eyes: slim arms, elbows a little out, normal-sized paws over the closed eyes.
  const cover = p.coverLevel;
  const elbow = (mid, sh, paw, sign) => {
    if (cover <= 0.001) return mid;
    const e = { x: sign < 0 ? Math.min(sh.x, paw.x) - 14 : Math.max(sh.x, paw.x) + 14, y: (sh.y + paw.y) / 2 + 6 };
    return { x: mid.x + (e.x - mid.x) * cover, y: mid.y + (e.y - mid.y) * cover };
  };
  const pawW = 13.5, armW = 19 - 4.5 * cover;
  // A raised arm starts partway up from the chest (shorter forearm) and out toward the side (room for the face).
  const root = (sh, paw, sign) => ({ x: sh.x + (paw.x - sh.x) * 0.32 * cover + sign * 12 * cover, y: sh.y + (paw.y - sh.y) * 0.32 * cover });
  const lr = root(ls, lPos, -1), rr = root(rs, rPos, 1);
  const [leftSits, rightSits] = frontLegsSitting(p);
  if (leftSits) drawIdleLeg(ctx, idleLegTop(seatX, seatY, -1), idleLegBottom(seatX, seatY, -1), true, coat);
  else drawLimb(ctx, lr, elbow({ x: (ls.x + lPos.x) / 2 - (p.leftPawOnMouse ? 8 : 4), y: (ls.y + lPos.y) / 2 - 6 }, lr, lPos, -1), lPos, armW, pawW, false, 0.78, coat, cover, 0,
                { front: "leftArmFront", back: "leftArmBack", innerIsLeftEdge: false }, true);
  if (rightSits) drawIdleLeg(ctx, idleLegTop(seatX, seatY, 1), idleLegBottom(seatX, seatY, 1), false, coat);
  else {
    // Waving: the palm turns to the viewer as the paw rises (0 at rest, 1 raised; physics.js's wave raises the paw
    // to y = 146).
    const raised = mayWave(p) && cover < 0.01 ? clamp((RIGHT_PAW_REST.y - rPos.y) / (RIGHT_PAW_REST.y - 146), 0, 1) : 0;
    drawLimb(ctx, rr, elbow({ x: (rs.x + rPos.x) / 2 + 4, y: (rs.y + rPos.y) / 2 - 6 }, rr, rPos, 1), rPos, armW, pawW, true, 0.78, coat, cover,
             smoothstep(0.35, 0.85, raised), { front: "rightArmFront", back: "rightArmBack", innerIsLeftEdge: true }, true);
  }
}

function drawHindFoot(ctx, seatX, seatY, p, coat) {
  const hip = { x: seatX + 26, y: seatY + 2 }, t = p.hindFoot.point;
  drawLimb(ctx, hip, { x: (hip.x + t.x) / 2 + 10, y: (hip.y + t.y) / 2 - 8 }, t, 15, 12, true, 0.85 * p.hindFootActive.value, coat, 0, 0,
           { front: "rightHindFront", back: "rightHindBack", innerIsLeftEdge: true });
}

// ---- Eyes and whiskers ----
function drawEye(ctx, isLeft, yawRad, pitchRad, p, eye, coat) {
  const sign = isLeft ? -1 : 1, eyeColor = lookColor("eyes") || eye.primary;
  const pr = projectHead3D(sign * 17.2, -2, 27.5, yawRad, pitchRad);
  const fX = clamp(Math.cos(yawRad + sign * 0.34) / Math.cos(0.34), 0.64, 1.06);
  const fY = clamp(Math.cos(pitchRad * 0.85), 0.78, 1.03);
  ctx.save();
  ctx.translate(pr.x, pr.y); ctx.scale(fX, fY);
  if (p.coverLevel > 0.55) {   // closed while the paws cover them (a password field)
    const line = coat === "orangeWhite" ? h4(0x6B4426) : coat === "shorthair" ? h4(0x45484A) : eyeColor;
    ctx.strokeStyle = css(line); ctx.lineWidth = 2.6; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(-10.5, 0.5); ctx.quadraticCurveTo(0, 3, 10.5, 0.5); ctx.stroke();
    ctx.restore(); return;
  }
  if (p.isHappyClosedEyes) {
    ctx.strokeStyle = css(eyeColor); ctx.lineWidth = 2.6; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(-11.5, 1); ctx.quadraticCurveTo(sign * 1.5, 3.4, 11.5, 1); ctx.stroke();
    ctx.restore(); return;
  }
  if (p.isBlissfulSquint) {
    ctx.fillStyle = css(eyeColor);
    ctx.beginPath(); ctx.moveTo(-11.5, -0.5); ctx.quadraticCurveTo(0, 0.6, 11.5, -0.5); ctx.quadraticCurveTo(0, 4.8, -11.5, -0.5); ctx.closePath(); ctx.fill();
    ctx.restore(); return;
  }
  const hunt = clamp(p.huntIntensity.value, 0, 1);
  ctx.rotate(sign * 0.06 * (1 - hunt * 0.6));
  const rx = 12 + hunt * 1.1, ry = 10.8 + hunt * 1.8;
  ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); ctx.clip();
  const closure = clamp(p.effectiveEyeClosure, 0, 1);
  if (closure >= 1) { ctx.restore(); return; }
  const anger = clamp(p.angerLevel, 0, 1);
  if (anger > 0.02) {
    const lidY = -ry + 2 * ry * closure, inward = -sign, slope = 0.62 * anger;
    const lid = (x) => lidY + slope * x * inward;
    ctx.beginPath(); ctx.moveTo(-rx - 2, lid(-rx - 2)); ctx.lineTo(rx + 2, lid(rx + 2)); ctx.lineTo(rx + 2, ry + 2); ctx.lineTo(-rx - 2, ry + 2); ctx.closePath(); ctx.clip();
  } else if (closure > 0) {
    ctx.beginPath(); ctx.rect(-rx - 2, -ry + 2 * ry * closure, 2 * rx + 4, 2 * ry * (1 - closure)); ctx.clip();
  }
  ctx.fillStyle = css(eyeColor); ctx.fillRect(-rx, -ry, rx * 2, ry * 2);
  const g = p.eyeGaze.point;
  const px = g.x * (4.2 - hunt * 1.2), py = g.y * (3.6 - hunt * 1.0), ps = p.pupilScale.value;
  const nW = 5 * ps, nH = 13.5 * Math.min(1.12, ps), hd = 18.8;
  const pw = nW + (hd - nW) * hunt, ph = nH + (hd - nH) * hunt;
  if (eye === EYES.referenceHazel && !lookColor("eyes")) {
    for (let i = 0; i <= 24; i++) {
      const t = i / 24, mix = t * t * (3 - 2 * t), rim = (1 - t) * 2.2;
      ctx.fillStyle = C((218 - 77 * mix) / 255, (178 - 33 * mix) / 255, (87 + 41 * mix) / 255);
      ctx.beginPath(); ellipse(ctx, px - pw / 2 - rim, py - ph / 2 - rim, pw + rim * 2, ph + rim * 2); ctx.fill();
    }
  }
  ctx.fillStyle = css(CAT_BLACK); ctx.beginPath(); ellipse(ctx, px - pw / 2, py - ph / 2, pw, ph); ctx.fill();
  if (hunt > 0.25) {
    ctx.fillStyle = `rgba(255,255,255,${Math.min(1, (hunt - 0.25) / 0.55) * 0.92})`;
    const gr = 2.1 + hunt * 0.9;
    ctx.beginPath(); ellipse(ctx, px - pw * 0.22 - gr / 2, py - ph * 0.22 - gr / 2, gr * 2, gr * 2); ctx.fill();
  }
  ctx.restore();
}
function drawWhiskers(ctx, yawRad, pitchRad, p, coat) {
  const wiggle = Math.sin(p.time * 4.5) * Math.max(p.petHeadIntensity, p.petBodyIntensity) * 1.2;
  ctx.strokeStyle = css(lookColor("whiskers") || (coat === "siamese" ? S_WHISKER : [...(patterned(coat) ? h4(0x8D8170) : WHISKER).slice(0, 3), 0.68]));
  ctx.lineWidth = 1; ctx.lineCap = "round";
  ctx.beginPath();
  for (const sign of [-1, 1]) {
    for (const [y0, xe, ye] of [[10.5, 36.5, 8.8 + wiggle], [14.2, 37.8, 14.2 + wiggle * 0.5], [18, 35.5, 19.6 - wiggle * 0.4]]) {
      const p0 = projectHead3D(sign * 24, y0, 23, yawRad, pitchRad), p2 = projectHead3D(sign * xe, ye, 14, yawRad, pitchRad);
      ctx.moveTo(p0.x, p0.y); ctx.quadraticCurveTo((p0.x + p2.x) / 2, (p0.y + p2.y) / 2 - 0.8, p2.x, p2.y);
    }
  }
  ctx.stroke();
}
function drawHeadFeatures(ctx, center, p, eye, coat) {
  ctx.save();
  ctx.translate(center.x, center.y); ctx.rotate(p.headTilt.value);
  const yawRad = p.headYaw.value * 0.5, pitchRad = p.headPitch.value * 0.36;
  drawEye(ctx, true, yawRad, pitchRad, p, eye, coat);
  drawEye(ctx, false, yawRad, pitchRad, p, eye, coat);
  if (lookColor("nose") || lookColor("mouth")) drawLookNoseAndMouth(ctx, yawRad, pitchRad);
  drawWhiskers(ctx, yawRad, pitchRad, p, coat);
  ctx.restore();
}

// A look's small nose on the face below the eyes, and an "ω" mouth under it. Head-local.
function drawLookNoseAndMouth(ctx, yawRad, pitchRad) {
  const at = (x, y, z) => projectHead3D(x, y, z, yawRad, pitchRad);
  ctx.save();
  const nose = lookColor("nose"), mouth = lookColor("mouth");
  if (nose) {
    const n = at(0, 8.2, 29);
    ctx.beginPath();
    ctx.moveTo(n.x - 2.6, n.y - 1.2);
    ctx.quadraticCurveTo(n.x, n.y - 1.8, n.x + 2.6, n.y - 1.2);
    ctx.quadraticCurveTo(n.x + 2.0, n.y + 0.7, n.x, n.y + 1.7);
    ctx.quadraticCurveTo(n.x - 2.0, n.y + 0.7, n.x - 2.6, n.y - 1.2);
    ctx.closePath();
    ctx.fillStyle = css(nose); ctx.fill();
  }
  if (mouth) {
    const l = at(-4.4, 12.4, 28.4), m = at(0, 11.2, 28.8), r = at(4.4, 12.4, 28.4);
    ctx.strokeStyle = css(mouth); ctx.lineWidth = 1.1; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(l.x, l.y);
    ctx.quadraticCurveTo((l.x + m.x) * 0.5, l.y + 1.7, m.x, m.y);
    ctx.quadraticCurveTo((m.x + r.x) * 0.5, r.y + 1.7, r.x, r.y);
    ctx.stroke();
  }
  ctx.restore();
}

// ---- Bubbles over the keys, sparkles, the 💢, the yarn ----
function drawFloatingKeycaps(ctx, p) {
  for (const b of p.floatingKeycaps) {
    const prog = b.age / b.life;
    let scale = 1;
    if (b.age < 0.09) scale = 0.72 + 0.38 * Math.sin((b.age / 0.09) * Math.PI * 0.65);
    else if (b.age < 0.18) scale = 1.1 - 0.1 * ((b.age - 0.09) / 0.09);
    const alpha = prog < 0.62 ? 1 : Math.max(0, 1 - (prog - 0.62) / 0.38);
    const size = [...b.label].length <= 1 ? 11.5 : 10;
    ctx.save();
    ctx.globalAlpha *= alpha;   // times the cat's own alpha (a fading friend's cat)
    ctx.translate(b.x, b.y); ctx.rotate(b.rot); ctx.scale(scale, scale);
    ctx.font = `700 ${size}px ${FONT}`;
    const w = Math.max(23, Math.ceil(ctx.measureText(b.label).width) + 12), h = 22;
    ctx.fillStyle = C(0.15, 0.15, 0.17, 0.95); ctx.beginPath(); roundRect(ctx, -w / 2, -h / 2 + 2.5, w, h, 5.5); ctx.fill();
    ctx.beginPath(); roundRect(ctx, -w / 2, -h / 2, w, h, 5.2);
    ctx.fillStyle = C(0.975, 0.972, 0.952); ctx.fill();
    ctx.strokeStyle = C(0.16, 0.16, 0.18); ctx.lineWidth = 1.45; ctx.stroke();
    ctx.fillStyle = C(0.12, 0.12, 0.14); ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(b.label, 0, 0.5);
    ctx.restore();
  }
}
function drawSparkles(ctx, p, eye) {
  for (const s of p.sparkles) {
    const t = s.age / s.life;
    ctx.save();
    ctx.globalAlpha *= Math.sin(Math.min(1, t) * Math.PI) * 0.85;   // times the cat's own alpha
    ctx.fillStyle = css(eye.primary);
    if (s.z) {
      ctx.font = `700 ${11 + t * 3}px ${FONT}`; ctx.textBaseline = "top"; ctx.fillText("z", s.x, s.y);
    } else {
      const r = 3.5 + t * 1.5;
      ctx.translate(s.x, s.y);
      ctx.beginPath(); ctx.moveTo(0, -r);
      ctx.quadraticCurveTo(0.8, -0.8, r, 0); ctx.quadraticCurveTo(0.8, 0.8, 0, r);
      ctx.quadraticCurveTo(-0.8, 0.8, -r, 0); ctx.quadraticCurveTo(-0.8, -0.8, 0, -r);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }
}
function drawAngerMark(ctx, cx, cy, size, alpha) {
  ctx.save();
  ctx.strokeStyle = C(0.89, 0.17, 0.16, alpha); ctx.lineWidth = size * 0.17; ctx.lineCap = "round";
  const a = size * 0.16, b = size * 0.62;
  for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    ctx.beginPath(); ctx.moveTo(cx + sx * a, cy + sy * b);
    ctx.quadraticCurveTo(cx + sx * a * 1.2, cy + sy * a * 1.2, cx + sx * b, cy + sy * a); ctx.stroke();
  }
  ctx.restore();
}
function drawYarn(ctx, x, y, spin) {
  const r = YARN_R;
  ctx.save();
  ctx.fillStyle = "rgba(0,0,0,0.13)"; ctx.beginPath(); ellipse(ctx, x - r * 0.95, y + r - 2.2, r * 1.9, 4.4); ctx.fill();
  ctx.strokeStyle = hex(0xD9506C); ctx.lineWidth = 1.6; ctx.lineCap = "round";
  ctx.beginPath(); ctx.moveTo(x + r * 0.55, y + r * 0.8);
  ctx.bezierCurveTo(x + r, y + r * 1.35, x + r * 1.7, y + r * 1.15, x + r * 2.1, y + r * 0.7); ctx.stroke();
  ctx.fillStyle = hex(0xEE6F86); ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  ctx.save(); ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.clip();
  ctx.strokeStyle = hex(0xC2415E); ctx.lineWidth = 1.25;
  for (const [angle, count] of [[spin, 4], [spin + 1.25, 3]]) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(angle); ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const off = (i - (count - 1) / 2) * r * 0.48;
      ctx.moveTo(-r * 1.1, off); ctx.quadraticCurveTo(0, off - r * 0.55, r * 1.1, off);
    }
    ctx.stroke(); ctx.restore();
  }
  ctx.restore();
  ctx.strokeStyle = hex(0xB23A55); ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = "rgba(255,255,255,0.45)"; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(x, y, r * 0.68, Math.PI * 1.08, Math.PI * 1.42); ctx.stroke();
  ctx.restore();
}

/** Draw the whole cat. ctx must already be scaled so 1 unit = 1 canvas point (360×320). `look` (a LookPaint) puts a
 *  look on it; the look's base cat replaces `coat`. */
export function drawCat(ctx, p, coat, look = null) {
  LOOK = look;
  try { drawWholeCat(ctx, p, look ? look.coat : coat); } finally { LOOK = null; }
}
function drawWholeCat(ctx, p, coat) {
  const eye = EYES[COAT_EYES[coat]];
  const breath = Math.sin(p.time * 2.1) * 1.6;
  const seatX = SEAT.x + p.bodyShiftX.value, seatY = SEAT.y;
  const hc = p.headCenter;
  drawMouse(ctx, p);
  drawKeyboard(ctx, p, eye);
  drawTail(ctx, p, coat);
  drawEars(ctx, hc, p, coat);
  drawSilhouette(ctx, seatX, seatY, hc, breath, p, coat);
  if (p.hindFootActive.value > 0.03) drawHindFoot(ctx, seatX, seatY, p, coat);
  if (p.yarn) drawYarn(ctx, p.yarn.x, YARN_Y, p.yarn.spin);
  drawHeadFeatures(ctx, hc, p, eye, coat);
  drawFrontPaws(ctx, seatX, seatY, breath, p, coat);
  if (p.floatingKeycaps.length) drawFloatingKeycaps(ctx, p);
  drawSparkles(ctx, p, eye);
  if (p.angerLevel > 0.02) drawAngerMark(ctx, hc.x + 41, hc.y - 39, 15 * (1 + 0.08 * Math.sin(p.time * 9)), p.angerLevel);
}

// ---- For the look editor's sheet ----
/** The cat's outline (head and body) as `p` holds it, in canvas points. */
export function catOutline(p) {
  return silhouettePath(SEAT.x + p.bodyShiftX.value, SEAT.y, p.headCenter, Math.sin(p.time * 2.1) * 1.6, p);
}
/** One layer of the cat as `p` holds it, with `look` on: "ears", "body" (the outline with the coat's marks and the
 *  tucked hind paws), "bodyNoHead" (the same without the head's own marks: the body as it is behind the head) or
 *  "face" (eyes, whiskers, a look's nose and mouth). */
export function drawCatLayer(ctx, p, coat, look, layer) {
  LOOK = look;
  try {
    if (look) coat = look.coat;
    const hc = p.headCenter, seatX = SEAT.x + p.bodyShiftX.value, breath = Math.sin(p.time * 2.1) * 1.6;
    if (layer === "ears") drawEars(ctx, hc, p, coat);
    else if (layer === "body") drawSilhouette(ctx, seatX, SEAT.y, hc, breath, p, coat);
    else if (layer === "bodyNoHead") { NO_HEAD = true; drawSilhouette(ctx, seatX, SEAT.y, hc, breath, p, coat); }
    else if (layer === "face") drawHeadFeatures(ctx, hc, p, EYES[COAT_EYES[coat]], coat);
  } finally { LOOK = null; NO_HEAD = false; }
}
/** The colors of a cat's body, legs, paws, tail, eyes and whiskers ([r, g, b, a], 0–1), with a look's colors applied. */
export function legColors(coat, look) {
  LOOK = look;
  try {
    if (look) coat = look.coat;
    return { coat, patterned: patterned(coat), body: coat === "siamese" ? siameseBody() : bodyColor(coat), limb: limbColor(coat),
             paw: pawColor(coat), earTail: earTailColor(coat), eyes: lookColor("eyes") || EYES[COAT_EYES[coat]].primary,
             whiskers: lookColor("whiskers") || (coat === "siamese" ? S_WHISKER : [...(patterned(coat) ? h4(0x8D8170) : WHISKER).slice(0, 3), 0.68]),
             crease: coat === "siamese" ? siameseLine(0.62) : creaseColor(coat), pad: padColor(coat), padEdge: padEdgeColor(coat),
             siameseBody: siameseBody(), mocha: S_MOCHA, point: S_POINT,
             tailRing: coat === "shorthair" ? h4(0x55595A, 0.5) : h4(0xA57543, 0.5) };
  } finally { LOOK = null; }
}

/** What's under a canvas point: "head", "tail", "keyboard", "body" or null (same as the app). */
export function hitTest(x, y, p) {
  const cx = SEAT.x + p.bodyShiftX.value, breath = Math.sin(p.time * 2.1) * 1.6;
  const hx = cx + p.bodyTilt.value * 42, hy = 124 + p.headOffsetY.value + breath;
  if (((x - hx) / 48) ** 2 + ((y - hy) / 42) ** 2 <= 1) return "head";
  if (p.tailTuck < 0.3) {
    const c = tailCurve(p);
    for (let i = 8; i <= 24; i++) { const q = bezierPoint(c, i / 24); if (Math.hypot(x - q.x, y - q.y) <= 10) return "tail"; }
  }
  if (x >= 58 && x <= 294 && y >= 232 && y <= 296) return "keyboard";
  if (((x - cx) / 58) ** 2 + ((y - 196) / 56) ** 2 <= 1) return "body";
  return null;
}
