// Look files (.whiskulook): paint on top of one of the four cats. Read and checked exactly as the app does it
// (Sources/LookFile.swift, windows/src/LookFile.hpp), so a look that passes here loads in Whisku, and checkOutput()
// prints what `Whisku --look-check` prints, byte for byte. The rules are in the app repo's docs/look-format.md.
// Whisku is GPL-3.0 (© 2026 mmccqq). https://github.com/whisku-app/whisku

import { BUILTIN_LOOKS } from "./builtinlooks.js";

export const PARTS = ["head", "leftEar", "rightEar", "belly", "back", "leftArmFront", "leftArmBack", "rightArmFront",
  "rightArmBack", "leftHindFront", "leftHindBack", "rightHindFront", "rightHindBack", "tail"];
// "blank": the black cat's shape with its own colors (BASE_COLORS in lookpaint.js), a cat to paint from scratch.
export const BASES = ["black", "siamese", "shorthair", "orangeWhite", "blank"];
export const COLOR_KEYS = ["fur", "nose", "mouth", "whiskers", "outline", "bodyOutline", "pads", "eyes"];

export const LIMITS = Object.freeze({
  fileBytes: 512 * 1024,
  nameLength: 40,
  areaPerPart: 15000,     // grid units², 1.5 times a part's 100 × 100 grid
  strokeWeight: 6,        // a stroke's drawn points count 6 times (lines draw slowly)
  shapePoints: 7,         // and each shape counts 7 more (each one costs a fill or a line)
  headStrokeWeight: 12,   // on the head (twice the room): a line's drawn points count 12 times,
  headShapePoints: 15,    // each shape 15 more, and a fill only its corners (its edges are cut when drawn)
  headLength: 750,        // the head's outline: at most this many 5-unit pieces, fills and lines (fill time follows it)
  minCoordinate: -50,
  maxCoordinate: 150,
  maxStrokeWidth: 12,
});

// Per part: kind (surfaces and ears move as a whole, legs and the tail bend), its limits, whether a pose shows it
// yet, and its size at rest in cat units for the whole grid (u, v), which drawn points are counted with.
export const PART_INFO = Object.freeze(Object.fromEntries(PARTS.map((part) => {
  const kind = part === "head" || part === "belly" || part === "back" ? "surface" : part.endsWith("Ear") ? "ear" : "bending";
  const rest = part === "head" ? { u: 166, v: 93 } : kind === "surface" ? { u: 104, v: 76 } : kind === "ear" ? { u: 28, v: 45 }
    : part === "tail" ? { u: 70, v: 11 } : { u: 60, v: 16 };
  return [part, Object.freeze({
    kind,
    // No limit on shapes (colors): more than this many gets a note, as each one costs a little drawing time.
    suggestedShapes: kind === "surface" ? 6 : 3,
    maxDrawnPoints: part === "head" ? 1000 : kind === "surface" ? 500 : kind === "ear" ? 60 : 150,
    rest: Object.freeze(rest),
    // Legs and the tail bend, and head paint wraps around the head: every edge is drawn in short pieces.
    cutsEveryEdge: kind === "bending" || part === "head",
    // No pose shows these yet (the tucked hind paws show the belly's paint).
    shown: part !== "back" && part !== "leftHindFront" && part !== "leftHindBack" && part !== "rightHindBack",
  })];
})));

// MARK: Drawn points and area (whole numbers, so every checker counts the same)

/** A coordinate in hundredths of a grid unit, rounded half away from zero (Math.round would round -0.5 up). */
export function centi(x) {
  const y = x * 100, t = Math.trunc(y), f = y - t;
  const r = f >= 0.5 ? t + 1 : f <= -0.5 ? t - 1 : t;
  return r === 0 ? 0 : r;
}

/** How many pieces a segment (du, dv in hundredths) is drawn with: each at most 3 cat units long (`step`, in 1/10,000
 *  cat units), at least 1. */
export function pieces(du, dv, size, step = 30000) {
  const a = du * size.u, b = dv * size.v;   // 1/10,000 cat units
  const d = a * a + b * b;
  let k = Math.max(1, Math.ceil(Math.sqrt(d) / step));
  while (step * k * step * k < d) k++;
  while (k > 1 && step * (k - 1) * step * (k - 1) >= d) k--;
  return k;
}

/** The head paint's ball (part of the look format; the app's LookPaint.swift HeadBall): an egg shape round the head
 *  center, 47.5 to each side, 40 up, 30 down to under the chin, 29.6 deep (the eyes sit on it). Laid out flat, u runs round
 *  it from 100° left of the middle of the face (0) to 100° right (100), v from 75° up (0) to under the chin (100); paint
 *  past the map's edges stops at them. */
export const HEAD_BALL = { side: 47.5, up: 40, down: 30, deep: 29.6, round: 100, top: -75, bottom: 90 };

/** A head grid point on the ball, head-local [x, y, z] (z toward the viewer). */
export function headBallPoint(u, v) {
  const B = HEAD_BALL;
  u = Math.min(100, Math.max(0, u)); v = Math.min(100, Math.max(0, v));
  const th = ((u / 100 - 0.5) * 2 * B.round * Math.PI) / 180, ph = ((B.top + (v / 100) * (B.bottom - B.top)) * Math.PI) / 180;
  return [B.side * Math.sin(th) * Math.cos(ph), (ph < 0 ? B.up : B.down) * Math.sin(ph), B.deep * Math.cos(th) * Math.cos(ph)];
}

/** How many pieces a head edge from p to q is drawn with: its true length on the head ball, in pieces of at most `step`
 *  cat units (always 5 today), at least 1 (the flat map is stretched near the top of the head, so it would cut more than
 *  needed there). Every checker measures it the same way: the edge in 1-unit steps of the flat map (as
 *  `pieces` cuts), the straight distances between their ends on the ball added up. */
export function headPieces(p, q, step = 5) {
  const pu = centi(p[0]), pv = centi(p[1]), qu = centi(q[0]), qv = centi(q[1]);
  const m = pieces(qu - pu, qv - pv, PART_INFO.head.rest, 10000);
  let len = 0, a = headBallPoint(pu / 100, pv / 100);
  for (let j = 1; j <= m; j++) {
    const b = headBallPoint((pu + ((qu - pu) * j) / m) / 100, (pv + ((qv - pv) * j) / m) / 100);
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    len += Math.sqrt(dx * dx + dy * dy + dz * dz);
    a = b;
  }
  return Math.max(1, Math.ceil(len / step - 1e-9));
}

/** Whether a fill paints a whole part: on the head, a leg or the tail, a four-cornered rectangle (no holes) that covers
 *  the part's whole 0–100 grid. It's drawn as one fill of the part's own outline (on the head, where head paint
 *  shows), so it counts as its 4 points. */
export function wholeFill(shape, part) {
  if (!shape.fill || !PART_INFO[part].cutsEveryEdge || (shape.holes || []).length || shape.points.length !== 4) return false;
  const us = [...new Set(shape.points.map((q) => centi(q[0])))].sort((a, b) => a - b);
  const vs = [...new Set(shape.points.map((q) => centi(q[1])))].sort((a, b) => a - b);
  const corners = new Set(shape.points.map((q) => centi(q[0]) + "," + centi(q[1])));
  // Corners in order round the rectangle: each one shares u or v with the next (not a bow tie).
  const inOrder = shape.points.every((a, i) => {
    const b = shape.points[(i + 1) % 4];
    return centi(a[0]) === centi(b[0]) || centi(a[1]) === centi(b[1]);
  });
  return us.length === 2 && vs.length === 2 && corners.size === 4 && inOrder
    && us[0] <= 0 && us[1] >= 10000 && vs[0] <= 0 && vs[1] >= 10000;
}

/** Points a ring (closed) or line is drawn with. Where `split`, every edge is cut into `pieces` (on the head, by its
 *  length on the ball); a line gets one more point for its end. Unsplit rings count their own points. */
export function drawnPoints(ring, closed, split, size, head = false, step = 5) {
  const n = ring.length;
  if (!split || n < 2) return n;
  let total = 0;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const p = ring[i], q = ring[(i + 1) % n];
    total += head ? headPieces(p, q, step) : pieces(centi(q[0]) - centi(p[0]), centi(q[1]) - centi(p[1]), size);
  }
  return total + (closed ? 0 : 1);
}

/** A shape's drawn points: smooth curves, strokes and every edge on the head, legs and the tail are split; straight
 *  edges of fills on the belly, back and ears are not; a whole-part fill counts its 4 points. `smooth` left out counts
 *  as true, as in the file. */
export function shapeDrawnPoints(shape, part) {
  if (wholeFill(shape, part)) return 4;
  const info = PART_INFO[part], isFill = !!shape.fill;
  const split = shape.smooth !== false || info.cutsEveryEdge || !isFill;
  const head = part === "head";
  let n = drawnPoints(shape.points, isFill, split, info.rest, head);
  if (isFill) for (const hole of shape.holes || []) n += drawnPoints(hole, true, split, info.rest, head);
  return n;
}

/** What a shape counts toward its part's point limit: its drawn points, 6 times for a stroke, and 7 more. On the head,
 *  a fill counts its corners (4 for a whole-head fill), a line its drawn points 12 times, and each shape 15 more. */
export function shapeCost(shape, part) {
  if (part === "head") {
    if (!shape.fill) return shapeDrawnPoints(shape, part) * LIMITS.headStrokeWeight + LIMITS.headShapePoints;
    const corners = wholeFill(shape, part) ? 4 : shape.points.length + (shape.holes || []).reduce((n, h) => n + h.length, 0);
    return corners + LIMITS.headShapePoints;
  }
  return shapeDrawnPoints(shape, part) * (shape.fill ? 1 : LIMITS.strokeWeight) + LIMITS.shapePoints;
}

/** Twice a ring's area, in 1/10,000 grid units² (the shoelace formula on hundredths; exact). */
export function doubleArea(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    sum += centi(p[0]) * centi(q[1]) - centi(q[0]) * centi(p[1]);
  }
  return Math.abs(sum);
}

/** Twice the painted area of a part's fills: every ring counts, holes too. Strokes have no area. */
export function partDoubleArea(shapes) {
  let sum = 0;
  for (const s of shapes) {
    if (!s.fill) continue;
    sum += doubleArea(s.points);
    for (const hole of s.holes || []) sum += doubleArea(hole);
  }
  return sum;
}

/** An area as the checker prints it, with one decimal: twice-area in 1/10,000 units → "512.3". */
export function areaText(doubled) {
  const n = doubled + 1000, tenths = (n - (n % 2000)) / 2000;
  return `${(tenths - (tenths % 10)) / 10}.${tenths % 10}`;
}

/** A part's numbers, as `--look-check` prints them, and whether they're within its limits. `underneath`: the base
 *  cat's own paint on this part (builtinLook), drawn under the shapes and counted with them. */
export function partSummary(part, shapes, underneath = []) {
  const info = PART_INFO[part], head = part === "head";
  let drawn = 0, baseDrawn = 0, length = 0, baseLength = 0;
  for (const s of shapes) drawn += shapeCost(s, part);
  for (const s of underneath) baseDrawn += shapeCost(s, part);
  // The head's outline: every edge of its shapes (fills and lines) in 5-unit pieces, as they're drawn.
  if (head) {
    for (const s of shapes) length += shapeDrawnPoints(s, part);
    for (const s of underneath) baseLength += shapeDrawnPoints(s, part);
  }
  const baseDoubled = partDoubleArea(underneath), doubled = partDoubleArea(shapes) + baseDoubled;
  return {
    shapes: shapes.length, suggestedShapes: info.suggestedShapes,
    drawnPoints: drawn + baseDrawn, maxDrawnPoints: info.maxDrawnPoints,
    length: head ? length + baseLength : null, maxLength: head ? LIMITS.headLength : null, baseLength,
    doubleArea: doubled, area: areaText(doubled), maxArea: LIMITS.areaPerPart,
    baseShapes: underneath.length, baseDrawnPoints: baseDrawn, baseDoubleArea: baseDoubled, baseArea: areaText(baseDoubled),
    fits: drawn + baseDrawn <= info.maxDrawnPoints && doubled <= LIMITS.areaPerPart * 20000 && (!head || length + baseLength <= LIMITS.headLength),
  };
}

// The built-in Shorthair and Orange & white as looks (fur + paint, base black; builtinlooks.js, generated with the apps'
// files), read once when first needed. A look on either base gets their paint under its own, and the two count together
// toward the limits.
let builtinRead = null;
/** The Shorthair's or the Orange & white's built-in look (as readLook gives it), or null for the other bases. */
export function builtinLook(base) {
  if (!BUILTIN_LOOKS[base]) return null;
  builtinRead ||= Object.fromEntries(Object.entries(BUILTIN_LOOKS).map(([k, v]) => [k, readLook(new TextEncoder().encode(JSON.stringify(v))).look]));
  return builtinRead[base];
}

// MARK: Names, colors, numbers in messages

// Controls and bidi overrides never stay in a name (they could make it read backwards).
const isRemoved = (v) => v <= 0x1F || (v >= 0x7F && v <= 0x9F) || (v >= 0x202A && v <= 0x202E) || (v >= 0x2066 && v <= 0x2069);
const isTrimmed = (v) => v === 0x20 || v === 0xA0 || v === 0x1680 || (v >= 0x2000 && v <= 0x200A) || v === 0x2028
  || v === 0x2029 || v === 0x202F || v === 0x205F || v === 0x3000;

// Characters are counted as Unicode scalars (code points), like the app.
function cleanScalars(raw) {
  const s = Array.from(raw).filter((ch) => !isRemoved(ch.codePointAt(0)));
  let a = 0, z = s.length;
  while (a < z && isTrimmed(s[a].codePointAt(0))) a++;
  while (z > a && isTrimmed(s[z - 1].codePointAt(0))) z--;
  return s.slice(a, z);
}

/** The name as Whisku shows it: removed characters dropped, spaces trimmed. Valid with 1 to 40 code points. */
export function cleanName(raw) { return cleanScalars(raw).join(""); }

// A string from the file, safe to print in a message: removed characters become "?", at most 40 characters.
function shown(raw) {
  let out = "", count = 0;
  for (const ch of raw) {
    if (count === LIMITS.nameLength) { out += "…"; break; }
    out += isRemoved(ch.codePointAt(0)) ? "?" : ch;
    count++;
  }
  return out;
}

const hexValue = (c) => (c >= 0x30 && c <= 0x39 ? c - 0x30 : c >= 0x41 && c <= 0x46 ? c - 0x37 : c >= 0x61 && c <= 0x66 ? c - 0x57 : -1);

/** "#RRGGBB" or "#RRGGBBAA" (either case) → { r, g, b, a }, 0–255; null if it isn't one. */
export function parseColor(text) {
  if (typeof text !== "string" || (text.length !== 7 && text.length !== 9) || text.charCodeAt(0) !== 0x23) return null;
  const v = [];
  for (let i = 1; i < text.length; i += 2) {
    const hi = hexValue(text.charCodeAt(i)), lo = hexValue(text.charCodeAt(i + 1));
    if (hi < 0 || lo < 0) return null;
    v.push(hi * 16 + lo);
  }
  return { r: v[0], g: v[1], b: v[2], a: v.length === 4 ? v[3] : 255 };
}

/** { r, g, b, a } → "#RRGGBB", or "#RRGGBBAA" when it isn't opaque. */
export function colorText(c) {
  const hex = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).toUpperCase().padStart(2, "0");
  const a = c.a === undefined ? 255 : Math.max(0, Math.min(255, Math.round(c.a)));
  return "#" + hex(c.r) + hex(c.g) + hex(c.b) + (a === 255 ? "" : hex(a));
}

// C's printf("%g"): 6 significant digits from the exact value of the double, ties to even (toPrecision rounds them
// up), then trailing zeros dropped.
function formatG(x) {
  if (Number.isNaN(x)) return "nan";
  const sign = x < 0 || Object.is(x, -0) ? "-" : "";
  x = Math.abs(x);
  if (x === Infinity) return sign + "inf";
  if (x === 0) return sign + "0";
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  const bits = (BigInt(view.getUint32(0)) << 32n) | BigInt(view.getUint32(4));
  const expBits = Number(bits >> 52n);
  let m = bits & ((1n << 52n) - 1n), e = -1074;
  if (expBits > 0) { m |= 1n << 52n; e = expBits - 1075; }
  const digits = e >= 0 ? (m << BigInt(e)).toString() : (m * 5n ** BigInt(-e)).toString();   // x = digits × 10^min(e, 0)
  let exp10 = digits.length - 1 + Math.min(e, 0);
  let head = digits.slice(0, 6).padEnd(6, "0");
  if (digits.length > 6) {
    const first = digits.charCodeAt(6) - 48, more = /[1-9]/.test(digits.slice(7));
    if (first > 5 || (first === 5 && (more || (head.charCodeAt(5) - 48) % 2 === 1))) {
      head = (BigInt(head) + 1n).toString();
      if (head.length > 6) { head = head.slice(0, 6); exp10++; }
    }
  }
  const trim = (s) => s.replace(/0+$/, "").replace(/\.$/, "");   // s always has a point
  if (exp10 < -4 || exp10 >= 6) {
    return `${sign}${trim(head[0] + "." + head.slice(1))}e${exp10 < 0 ? "-" : "+"}${String(Math.abs(exp10)).padStart(2, "0")}`;
  }
  return sign + trim(exp10 >= 0 ? head.slice(0, exp10 + 1) + "." + head.slice(exp10 + 1) : "0." + "0".repeat(-exp10 - 1) + head);
}

// MARK: Strict JSON reader

// JSON exactly as RFC 8259 has it, plus the look rules: no duplicate keys, nesting at most 16 deep. Objects keep
// their members in file order; JSON.parse can't be used, because it keeps the last of two equal keys.
const MAX_DEPTH = 16;

class Failure {
  constructor(code, offset, detail) { this.code = code; this.offset = offset; this.detail = detail; }
}
class JObject {
  constructor(members) { this.members = members; }   // [key, value] pairs
}

// Offset of the first byte that isn't valid UTF-8 (no overlong forms, no surrogates, at most U+10FFFF), or -1.
function firstInvalidUTF8(b) {
  let i = 0;
  while (i < b.length) {
    const c = b[i];
    if (c < 0x80) { i++; continue; }
    let need, min, cp;
    if (c >= 0xC2 && c <= 0xDF) { need = 1; min = 0x80; cp = c & 0x1F; }
    else if (c >= 0xE0 && c <= 0xEF) { need = 2; min = 0x800; cp = c & 0x0F; }
    else if (c >= 0xF0 && c <= 0xF4) { need = 3; min = 0x10000; cp = c & 0x07; }
    else return i;
    if (i + need >= b.length) return i;
    for (let k = 1; k <= need; k++) {
      const d = b[i + k];
      if ((d & 0xC0) !== 0x80) return i;
      cp = (cp << 6) | (d & 0x3F);
    }
    if (cp < min || cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF)) return i;
    i += need + 1;
  }
  return -1;
}

function ascii(b, start, end) {
  let s = "";
  for (let i = start; i < end; i += 4096) s += String.fromCharCode.apply(null, b.subarray(i, Math.min(end, i + 4096)));
  return s;
}

class Reader {
  constructor(b) { this.b = b; this.i = 0; }

  fail(detail) { return new Failure("json", this.i, detail); }

  ws() {
    const b = this.b;
    while (this.i < b.length && (b[this.i] === 0x20 || b[this.i] === 0x09 || b[this.i] === 0x0A || b[this.i] === 0x0D)) this.i++;
  }

  literal(word, value) {
    const b = this.b;
    if (this.i + word.length <= b.length) {
      let k = 0;
      while (k < word.length && b[this.i + k] === word.charCodeAt(k)) k++;
      if (k === word.length) { this.i += word.length; return value; }
    }
    throw this.fail("unexpected character");
  }

  value(depth) {
    const b = this.b;
    this.ws();
    if (this.i >= b.length) throw this.fail("unexpected end of file");
    const c = b[this.i];
    if (c === 0x7B) {   // {
      if (depth >= MAX_DEPTH) throw this.fail("nested more than 16 levels deep");
      this.i++;
      const members = [], seen = new Set();   // decoded keys match exactly when their bytes do
      this.ws();
      if (this.i < b.length && b[this.i] === 0x7D) { this.i++; return new JObject(members); }
      for (;;) {
        this.ws();
        if (this.i >= b.length || b[this.i] !== 0x22) throw this.fail("expected a key in double quotes");
        const keyStart = this.i;
        const key = this.string();
        if (seen.has(key)) {
          this.i = keyStart;
          throw this.fail(`the key "${shown(key)}" appears twice in the same object`);
        }
        seen.add(key);
        this.ws();
        if (this.i >= b.length || b[this.i] !== 0x3A) throw this.fail("expected ':' after the key");
        this.i++;
        members.push([key, this.value(depth + 1)]);
        this.ws();
        if (this.i >= b.length) throw this.fail("unexpected end of file");
        if (b[this.i] === 0x2C) { this.i++; continue; }
        if (b[this.i] === 0x7D) { this.i++; return new JObject(members); }
        throw this.fail("expected ',' or '}'");
      }
    }
    if (c === 0x5B) {   // [
      if (depth >= MAX_DEPTH) throw this.fail("nested more than 16 levels deep");
      this.i++;
      const items = [];
      this.ws();
      if (this.i < b.length && b[this.i] === 0x5D) { this.i++; return items; }
      for (;;) {
        items.push(this.value(depth + 1));
        this.ws();
        if (this.i >= b.length) throw this.fail("unexpected end of file");
        if (b[this.i] === 0x2C) { this.i++; continue; }
        if (b[this.i] === 0x5D) { this.i++; return items; }
        throw this.fail("expected ',' or ']'");
      }
    }
    if (c === 0x22) return this.string();
    if (c === 0x74) return this.literal("true", true);
    if (c === 0x66) return this.literal("false", false);
    if (c === 0x6E) return this.literal("null", null);
    if (c === 0x2D || (c >= 0x30 && c <= 0x39)) return this.number();
    throw this.fail("unexpected character");
  }

  digits() {
    const b = this.b, start = this.i;
    while (this.i < b.length && b[this.i] >= 0x30 && b[this.i] <= 0x39) this.i++;
    return this.i > start;
  }

  number() {
    const b = this.b, start = this.i;
    if (b[this.i] === 0x2D) this.i++;
    if (this.i >= b.length || b[this.i] < 0x30 || b[this.i] > 0x39) throw this.fail("invalid number");
    if (b[this.i] === 0x30) this.i++; else this.digits();
    if (this.i < b.length && b[this.i] === 0x2E) {
      this.i++;
      if (!this.digits()) throw this.fail("invalid number");
    }
    if (this.i < b.length && (b[this.i] === 0x65 || b[this.i] === 0x45)) {
      this.i++;
      if (this.i < b.length && (b[this.i] === 0x2B || b[this.i] === 0x2D)) this.i++;
      if (!this.digits()) throw this.fail("invalid number");
    }
    return Number(ascii(b, start, this.i));   // too big: Infinity, refused later (as in the app)
  }

  hex4() {
    const b = this.b;
    if (this.i + 4 > b.length) throw this.fail("bad \\u escape");
    let v = 0;
    for (let k = 0; k < 4; k++) {
      const h = hexValue(b[this.i]);
      if (h < 0) throw this.fail("bad \\u escape");
      v = (v << 4) | h;
      this.i++;
    }
    return v;
  }

  string() {
    const b = this.b;
    this.i++;   // the opening quote
    let out = "";
    for (;;) {
      if (this.i >= b.length) throw this.fail("unterminated string");
      const c = b[this.i];
      if (c === 0x22) { this.i++; return out; }
      if (c < 0x20) throw this.fail("control character in a string (write it as \\n, \\t or \\u00XX)");
      if (c < 0x80 && c !== 0x5C) { out += String.fromCharCode(c); this.i++; continue; }
      if (c >= 0x80) {   // already checked to be valid UTF-8
        const n = c < 0xE0 ? 1 : c < 0xF0 ? 2 : 3;
        let cp = c & (0x3F >> n);
        for (let k = 1; k <= n; k++) cp = (cp << 6) | (b[this.i + k] & 0x3F);
        out += String.fromCodePoint(cp);
        this.i += n + 1;
        continue;
      }
      this.i++;
      if (this.i >= b.length) throw this.fail("unterminated string");
      const e = b[this.i++];
      switch (e) {
        case 0x22: out += "\""; break;
        case 0x5C: out += "\\"; break;
        case 0x2F: out += "/"; break;
        case 0x62: out += "\b"; break;
        case 0x66: out += "\f"; break;
        case 0x6E: out += "\n"; break;
        case 0x72: out += "\r"; break;
        case 0x74: out += "\t"; break;
        case 0x75: {
          let cp = this.hex4();
          if (cp >= 0xD800 && cp <= 0xDBFF) {
            if (this.i + 1 >= b.length || b[this.i] !== 0x5C || b[this.i + 1] !== 0x75) throw this.fail("lone surrogate in a \\u escape");
            this.i += 2;
            const lo = this.hex4();
            if (lo < 0xDC00 || lo > 0xDFFF) throw this.fail("lone surrogate in a \\u escape");
            cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
          } else if (cp >= 0xDC00 && cp <= 0xDFFF) {
            throw this.fail("lone surrogate in a \\u escape");
          }
          out += String.fromCodePoint(cp);
          break;
        }
        default:
          this.i--;
          throw this.fail("unknown escape in a string");
      }
    }
  }
}

// The whole file: optional UTF-8 BOM, then one JSON object. A JObject, or a Failure.
function parseJSON(b) {
  const bad = firstInvalidUTF8(b);
  if (bad >= 0) return new Failure("utf8", bad, "not valid UTF-8");
  const r = new Reader(b);
  if (b.length >= 3 && b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF) r.i = 3;
  try {
    r.ws();
    if (r.i >= b.length) throw r.fail("the file is empty");
    if (b[r.i] !== 0x7B) throw r.fail("the file must be one JSON object { ... }");
    const root = r.value(0);
    r.ws();
    if (r.i < b.length) throw r.fail("extra text after the JSON object");
    return root;
  } catch (f) {
    if (f instanceof Failure) return f;
    throw f;
  }
}

// MARK: Checks

function problem(level, code, path, detail) {
  return { level, code, path, detail, line: `${level} [${code}] ${path ? path + ": " : ""}${detail}` };
}

const tooBig = (size) => problem("error", "too-big", "", `the file is ${size} bytes (at most ${LIMITS.fileBytes})`);

// Keys starting with "_" are comments (checked on the first byte, as in the app).
const isComment = (key) => key.charCodeAt(0) === 0x5F;
const member = (members, key) => { for (const [k, v] of members) if (k === key) return v; return undefined; };

const ROOT_KEYS = ["whiskuLook", "name", "base", "colors", "parts", "shape"];
const SHAPE_KEYS = ["fill", "stroke", "width", "points", "holes", "smooth"];

class Checker {
  constructor() { this.problems = []; }
  error(code, path, detail) { this.problems.push(problem("error", code, path, detail)); }
  warning(code, path, detail) { this.problems.push(problem("warning", code, path, detail)); }
  note(code, path, detail) { this.problems.push(problem("note", code, path, detail)); }

  run(root) {
    const v = member(root, "whiskuLook");
    if (v !== undefined) {
      if (typeof v === "number" && Number.isInteger(v) && v >= 1) {
        if (v > 1) {
          this.problems = [problem("error", "version-newer", "whiskuLook",
            `this look needs a newer Whisku (file version ${formatG(v)}, this Whisku reads 1)`)];
          return null;
        }
      } else {
        this.error("type", "whiskuLook", "must be the whole number 1");
      }
    } else {
      this.error("version-missing", "whiskuLook", "missing: a look file has \"whiskuLook\": 1");
    }

    let name = "";
    const nv = member(root, "name");
    if (nv !== undefined) {
      if (typeof nv === "string") {
        const cleaned = cleanScalars(nv);
        if (cleaned.length === 0) this.error("name", "name", "is empty");
        else if (cleaned.length > LIMITS.nameLength) this.error("name", "name", `has ${cleaned.length} characters (at most ${LIMITS.nameLength})`);
        else name = cleaned.join("");
      } else {
        this.error("type", "name", "must be a string");
      }
    } else {
      this.error("name", "name", "missing");
    }

    let base = "black";
    const bv = member(root, "base");
    if (bv !== undefined) {
      if (typeof bv === "string") {
        if (BASES.includes(bv)) base = bv;
        else this.error("base", "base", `"${shown(bv)}" isn't a base cat: use black, siamese, shorthair, orangeWhite or blank`);
      } else {
        this.error("type", "base", "must be a string");
      }
    } else {
      this.error("base", "base", "missing: use black, siamese, shorthair, orangeWhite or blank");
    }

    const colors = {};
    const cv = member(root, "colors");
    if (cv !== undefined) {
      if (cv instanceof JObject) {
        for (const [key, value] of cv.members) {
          if (isComment(key)) continue;
          const path = "colors." + shown(key);
          if (!COLOR_KEYS.includes(key)) {
            this.warning("unknown-key", path, "not a color, ignored (colors are fur, nose, mouth, whiskers, outline, bodyOutline, pads, eyes)");
            continue;
          }
          const col = this.color(value, path);
          if (col) colors[key] = col;
        }
      } else {
        this.error("type", "colors", "must be an object { }");
      }
    }

    const parts = {};
    const pv = member(root, "parts");
    if (pv !== undefined) {
      if (pv instanceof JObject) {
        for (const [key, value] of pv.members) {
          if (isComment(key)) continue;
          const path = "parts." + shown(key);
          if (!PARTS.includes(key)) {
            this.warning("unknown-part", path, `not a part, ignored (parts are ${PARTS.join(", ")})`);
            continue;
          }
          const info = PART_INFO[key];
          if (!Array.isArray(value)) {
            this.error("type", path, "must be a list [ ] of shapes");
            continue;
          }
          if (value.length > info.suggestedShapes) {
            this.note("many-shapes", path, `has ${value.length} shapes (more than ${info.suggestedShapes} can make Whisku use a `
              + "little more CPU and battery)");
          }
          const shapes = [];
          value.forEach((item, index) => { const s = this.shape(item, `${path}[${index}]`); if (s) shapes.push(s); });
          // Counted on the shapes without errors (the others are refused anyway), with the base cat's own paint (the
          // Shorthair's, the Orange & white's) drawn under them.
          const underneath = (base !== "black" && builtinLook(base)?.parts[key]) || [];
          const sum = partSummary(key, shapes, underneath);
          // Over a budget, the look still loads, but the cat may stutter when it moves.
          if (sum.drawnPoints > info.maxDrawnPoints) {
            const withBase = sum.baseDrawnPoints > 0 ? `, ${sum.baseDrawnPoints} of them the base cat's own pattern` : "";
            this.warning("limit-points", path, `counts ${sum.drawnPoints} points${withBase} (more than ${info.maxDrawnPoints}, so the cat may stutter `
              + "when it moves; " + (key === "head"
              ? "on the head a fill counts its corners, a line a point per 5 cat units 12 times, and each shape counts 15 more)"
              : "smooth curves, strokes, and every edge on the legs and the tail take a point per 3 cat units, a stroke's points count 6 times, "
                + "and each shape counts 7 more)"));
          }
          if (key === "head" && sum.length > LIMITS.headLength) {
            const withBase = sum.baseLength > 0 ? `, ${sum.baseLength} of them the base cat's own pattern` : "";
            this.warning("limit-length", path, `has an outline ${sum.length} pieces long${withBase} (more than ${LIMITS.headLength}, so the cat may `
              + "stutter when it moves; every edge counts a piece per 5 cat units of its length on the head ball, at least 1)");
          }
          if (sum.doubleArea > LIMITS.areaPerPart * 2 * 10000) {
            const withBase = sum.baseDoubleArea > 0 ? `, ${sum.baseArea} of it the base cat's own pattern` : "";
            this.warning("limit-area", path, `paints an area of ${sum.area}${withBase} (more than ${LIMITS.areaPerPart}, so the cat may stutter `
              + "when it moves; 1.5 times the part's grid; holes count too)");
          }
          if (value.length && !info.shown) this.note("hidden-part", path, "no pose shows this part yet; it's kept for later poses");
          parts[key] = shapes;
        }
      } else {
        this.error("type", "parts", "must be an object { }");
      }
    }

    for (const [key] of root) {
      if (!isComment(key) && !ROOT_KEYS.includes(key)) {
        this.warning("unknown-key", shown(key), "not a look key, ignored (keys are whiskuLook, name, base, colors, parts)");
      }
    }
    return { name, base, colors, parts };
  }

  color(value, path) {
    if (typeof value !== "string") {
      this.error("type", path, "must be a string like \"#E8A0A8\"");
      return null;
    }
    const col = parseColor(value);
    if (!col) this.error("color", path, `"${shown(value)}" isn't a color: use "#RRGGBB" or "#RRGGBBAA"`);
    return col;
  }

  // One [u, v] point; null (and a problem) if it's wrong.
  point(value, path) {
    if (!Array.isArray(value) || value.length !== 2 || typeof value[0] !== "number" || typeof value[1] !== "number") {
      this.error("points", path, "must be [u, v]: two numbers");
      return null;
    }
    for (const x of value) {
      if (!(Number.isFinite(x) && x >= LIMITS.minCoordinate && x <= LIMITS.maxCoordinate)) {
        this.error("number", path, `${formatG(x)} is outside -50 to 150`);
        return null;
      }
    }
    return [value[0], value[1]];
  }

  // A list of points; null if any of them is wrong (each one is reported).
  points(list, path) {
    const out = [];
    let ok = true;
    list.forEach((item, i) => { const p = this.point(item, `${path}[${i}]`); if (p) out.push(p); else ok = false; });
    return ok ? out : null;
  }

  // One shape; null (and problems) if anything in it is wrong.
  shape(value, path) {
    if (!(value instanceof JObject)) {
      this.error("type", path, "must be an object { }");
      return null;
    }
    const m = value.members;
    let ok = true;
    const fillValue = member(m, "fill"), strokeValue = member(m, "stroke");
    const isStroke = fillValue === undefined && strokeValue !== undefined;
    let col = null;
    if (fillValue !== undefined && strokeValue !== undefined) {
      this.error("shape-kind", path, "has both \"fill\" and \"stroke\": use one");
      ok = false;
    } else if (fillValue !== undefined || strokeValue !== undefined) {
      col = this.color(isStroke ? strokeValue : fillValue, path + (isStroke ? ".stroke" : ".fill"));
      if (!col) ok = false;
    } else {
      this.error("shape-kind", path, "needs \"fill\" (a filled shape) or \"stroke\" (a line)");
      ok = false;
    }

    let pts = [];
    const ptv = member(m, "points");
    if (ptv !== undefined) {
      if (Array.isArray(ptv)) {
        const p = this.points(ptv, path + ".points");
        if (p) {
          pts = p;
          const need = isStroke ? 2 : 3;
          if (p.length < need) {
            this.error("points", path + ".points", `a ${isStroke ? "stroke" : "fill"} needs at least ${need} points (has ${p.length})`);
            ok = false;
          }
        } else ok = false;
      } else {
        this.error("type", path + ".points", "must be a list of [u, v] points");
        ok = false;
      }
    } else {
      this.error("points", path, "needs \"points\"");
      ok = false;
    }

    const holes = [];
    const hv = member(m, "holes");
    if (hv !== undefined) {
      if (isStroke) {
        this.warning("stroke-ignores", path + ".holes", "a stroke has no holes, ignored");
      } else if (Array.isArray(hv)) {
        hv.forEach((ring, i) => {
          const ringPath = `${path}.holes[${i}]`;
          if (!Array.isArray(ring)) {
            this.error("type", ringPath, "must be a list of [u, v] points");
            ok = false;
            return;
          }
          const p = this.points(ring, ringPath);
          if (!p) ok = false;
          else if (p.length < 3) {
            this.error("holes", ringPath, `a hole needs at least 3 points (has ${p.length})`);
            ok = false;
          } else holes.push(p);
        });
      } else {
        this.error("type", path + ".holes", "must be a list of rings (each a list of [u, v] points)");
        ok = false;
      }
    }

    let width = 0;
    const wv = member(m, "width");
    if (wv !== undefined) {
      if (!isStroke) {
        this.warning("stroke-ignores", path + ".width", "a fill has no width, ignored");
      } else if (typeof wv === "number") {
        if (Number.isFinite(wv) && wv > 0 && wv <= LIMITS.maxStrokeWidth) width = wv;
        else {
          this.error("width", path + ".width", `${formatG(wv)} is out of range: more than 0, at most 12`);
          ok = false;
        }
      } else {
        this.error("type", path + ".width", "must be a number");
        ok = false;
      }
    } else if (isStroke) {
      this.error("width", path, "a stroke needs \"width\" (more than 0, at most 12)");
      ok = false;
    }

    let smooth = true;
    const sv = member(m, "smooth");
    if (sv !== undefined) {
      if (typeof sv === "boolean") smooth = sv;
      else {
        this.error("type", path + ".smooth", "must be true or false");
        ok = false;
      }
    }

    for (const [key] of m) {
      if (!isComment(key) && !SHAPE_KEYS.includes(key)) {
        this.warning("unknown-key", path + "." + shown(key), "not a shape key, ignored (shape keys are fill, stroke, width, points, holes, smooth)");
      }
    }

    if (!ok || !col) return null;
    return isStroke ? { stroke: col, width, points: pts, holes: [], smooth } : { fill: col, points: pts, holes, smooth };
  }
}

function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  if (typeof input === "string") return new TextEncoder().encode(input);
  throw new TypeError("a look file is read from its bytes (a Uint8Array)");
}

/**
 * Reads and checks a look file's bytes, like the app. Returns { look, problems }: look is null when the file is
 * refused (any error), else { name, base, colors: { key: { r, g, b, a } }, parts: { part: [shape] } }, where a shape
 * is { fill: color, points, holes, smooth } or { stroke: color, width, points, holes: [], smooth } and points are
 * [u, v] pairs. Problems are { level: "error" | "warning" | "note", code, path, detail, line }.
 * `size` is the file's size when only part of it was read (a file over 512 KB is refused unread).
 */
export function readLook(input, size) {
  const bytes = toBytes(input);
  const total = size === undefined ? bytes.length : size;
  if (total > LIMITS.fileBytes) return { look: null, problems: [tooBig(total)] };
  const root = parseJSON(bytes);
  if (root instanceof Failure) {
    return { look: null, problems: [problem("error", root.code, "", `${root.detail} (at byte ${root.offset})`)] };
  }
  const c = new Checker();
  const look = c.run(root.members);
  return { look: c.problems.some((p) => p.level === "error") ? null : look, problems: c.problems };
}

/** The problems' lines as `--look-check` prints them: errors, then warnings, then notes, at most 100. */
export function problemLines(problems) {
  const ordered = ["error", "warning", "note"].flatMap((level) => problems.filter((p) => p.level === level));
  const lines = ordered.slice(0, 100).map((p) => p.line);
  if (ordered.length > 100) lines.push(`... and ${ordered.length - 100} more`);
  return lines;
}

/**
 * Exactly what `Whisku --look-check <file>` writes to stdout for these bytes (it writes nothing to stderr), and its
 * exit code: 0 = the look loads (warnings allowed), 1 = refused. (2 = the file can't be read: not a question of bytes.)
 */
export function checkOutput(input, size) {
  const { look, problems } = readLook(input, size);
  const lines = [];
  if (look) {
    lines.push(`OK "${look.name}" (base ${look.base})`);
    for (const part of PARTS) {
      const shapes = look.parts[part];
      if (!shapes || !shapes.length) continue;
      // With the base cat's own pattern drawn under it (the Shorthair's, the Orange & white's), as checked.
      const s = partSummary(part, shapes, builtinLook(look.base)?.parts[part] || []);
      const withBase = s.baseShapes ? ` (the base cat's own pattern: ${s.baseDrawnPoints} points, area ${s.baseArea})` : "";
      const outline = s.length === null ? "" : `outline ${s.length} of ${s.maxLength}, `;
      lines.push(`  ${part}: ${s.shapes} ${s.shapes === 1 ? "shape" : "shapes"}, ${s.drawnPoints} of ${s.maxDrawnPoints} points, ${outline}`
        + `area ${s.area} of ${s.maxArea}${withBase}`);
    }
    lines.push(...problemLines(problems));
    return { text: lines.join("\n") + "\n", exitCode: 0 };
  }
  lines.push(...problemLines(problems));
  const errors = problems.filter((p) => p.level === "error").length;
  lines.push(`REFUSED: ${errors} error${errors === 1 ? "" : "s"}`);
  return { text: lines.join("\n") + "\n", exitCode: 1 };
}

// MARK: Writing

// A string with any lone surrogate replaced, so it can be written as UTF-8.
function wellFormed(s) {
  let out = "";
  for (const ch of s) { const c = ch.codePointAt(0); out += c >= 0xD800 && c <= 0xDFFF ? "�" : ch; }
  return out;
}

function numberJSON(x) {
  if (!Number.isFinite(x)) throw new RangeError(`a look can't hold the number ${x}`);
  return Object.is(x, -0) ? "-0" : String(x);   // the shortest text that reads back as the same double, in JSON's grammar
}

/**
 * A look as compact JSON that readLook and the app accept: "whiskuLook": 1, name, base, colors, parts (in the
 * app's order; empty colors and parts left out). Numbers read back exactly; with { hundredths: true } points are
 * rounded to hundredths first, which the counts and limits don't notice (they round the same way).
 */
export function serializeLook(look, { hundredths = false } = {}) {
  const coord = (x) => numberJSON(hundredths ? centi(x) / 100 : x);
  const ring = (r) => `[${r.map((p) => `[${coord(p[0])},${coord(p[1])}]`).join(",")}]`;
  const shape = (s) => {
    const keys = s.fill ? [`"fill":"${colorText(s.fill)}"`] : [`"stroke":"${colorText(s.stroke)}"`, `"width":${numberJSON(s.width)}`];
    if (s.smooth === false) keys.push("\"smooth\":false");
    keys.push(`"points":${ring(s.points)}`);
    if (s.fill && s.holes && s.holes.length) keys.push(`"holes":[${s.holes.map(ring).join(",")}]`);
    return `{${keys.join(",")}}`;
  };
  const out = ["\"whiskuLook\":1", `"name":${JSON.stringify(wellFormed(String(look.name)))}`, `"base":${JSON.stringify(String(look.base))}`];
  const colors = COLOR_KEYS.filter((k) => look.colors && look.colors[k]).map((k) => `"${k}":"${colorText(look.colors[k])}"`);
  if (colors.length) out.push(`"colors":{${colors.join(",")}}`);
  const parts = PARTS.filter((p) => look.parts && look.parts[p]).map((p) => `"${p}":[${look.parts[p].map(shape).join(",")}]`);
  if (parts.length) out.push(`"parts":{${parts.join(",")}}`);
  return `{${out.join(",")}}`;
}
