// Look paint drawn as the app's GPU cat draws it (LookPictures.swift, GPUCanvas.swift): each part's paint is drawn once
// into a picture of the part laid out flat, and every frame WebGL2 lays the picture onto the part as it is posed. Lines
// are in the picture, so they bend and stretch with the part, like paint on a body; a frame costs the same however much
// paint there is. The result is laid onto the cat's canvas inside its clip. Without WebGL2 (or with ?gpu=0 in the
// address), lookpaint.js draws the paint as before.

import { PART_INFO, HEAD_BALL, headBallPoint, wholeFill } from "./lookfile.js";
import { flatten, restPoint, cutToMap } from "./lookpaint.js";

/** Pixels per cat unit in a picture (the head: per cat unit of its map laid out at rest, 166 × 93). */
const DENSITY = 4;

let gl = null, glCanvas = null, failed = false, lost = false, generation = 0;
let imageProgram = null, headProgram = null, colorProgram = null, buffer = null, vao = null, aniso = null;
const pictures = new Map();   // part + shapes → { tex, rect, used, bytes }, most recently used last
const MAX_BYTES = 48 << 20;   // GPU memory for kept pictures (a belly is about 2.7 MB with its smaller sizes)
let keptBytes = 0;

let enabled = true;
/** Turns the WebGL2 paint off (false) or back on, for comparing. */
export function setGPUEnabled(on) { enabled = !!on; }

/** Whether paint is drawn with WebGL2 now. */
export function gpuReady() {
  if (!enabled) return false;
  if (gl) return !lost && !gl.isContextLost();   // lost before its event arrives: drawn without WebGL this frame
  if (failed) return false;
  try { setup(); } catch { failed = true; gl = null; }
  return !!gl && !lost;
}

const VERTEX = `#version 300 es
in vec4 a;            // device x, y (pixels of the cat's canvas, y down), then u, v
uniform vec2 size;    // this canvas's size in pixels
uniform float flip;   // 1: drawing a frame (row 0 at the top); -1: making a picture (row 0 first in memory)
out vec2 uv;
void main() { uv = a.zw; gl_Position = vec4(a.x / size.x * 2.0 - 1.0, flip * (1.0 - a.y / size.y * 2.0), 0.0, 1.0); }`;

const COLOR = `#version 300 es
precision highp float;
uniform vec4 color;
out vec4 o;
void main() { o = color; }`;

const IMAGE = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D pic;
out vec4 o;
void main() { o = texture(pic, uv); }`;

// The head paint: uv is the head-local point (cat units, before the tilt); find it on the head ball (the nearer of the
// egg's two halves), then its spot on the face map. z = 0 where the ball or the map isn't. Four samples per pixel, each found
// on the ball on its own (where the map is squeezed hard, one sample would pick stray lines). As fHead in GPUCanvas.swift.
const HEAD = `#version 300 es
precision highp float;
in vec2 uv;
uniform vec3 r0, r1, r2;
uniform sampler2D pic;
out vec4 o;
const float PI = 3.14159265358979;
const float SIDE = ${HEAD_BALL.side.toFixed(4)}, UP = ${HEAD_BALL.up.toFixed(4)}, DOWN = ${HEAD_BALL.down.toFixed(4)}, DEEP = ${HEAD_BALL.deep.toFixed(4)};
const float SPAN = ${HEAD_BALL.span.toFixed(4)}, REACH = ${HEAD_BALL.reach.toFixed(4)};
vec3 headMap(vec2 l) {
  vec3 a = r0 * l.x + r1 * l.y, c = r2;
  float bestZ = -1e9, bestB = UP; vec3 bestP = vec3(0.0); bool found = false;
  for (int h = 0; h < 2; h++) {
    float b = h == 0 ? UP : DOWN;
    vec3 d = vec3(1.0 / (SIDE * SIDE), 1.0 / (b * b), 1.0 / (DEEP * DEEP));
    float A = dot(c * c, d), B = 2.0 * dot(a * c, d), C = dot(a * a, d) - 1.0;
    float disc = B * B - 4.0 * A * C;
    if (disc < 0.0) continue;
    float z = (-B + sqrt(disc)) / (2.0 * A);
    vec3 p = a + z * c;
    bool own = h == 0 ? p.y <= 0.0 : p.y >= 0.0;
    if (own && z > bestZ) { bestZ = z; bestP = p; bestB = b; found = true; }
  }
  if (!found) return vec3(0.0);
  // The face map: the point on the unit ball, laid flat by the equal-area map centred on the face.
  vec3 q = vec3(bestP.x / SIDE, bestP.y / bestB, bestP.z / DEEP);
  vec2 f = q.xy * sqrt(2.0 / max(1e-6, 1.0 + q.z));
  if (length(f) > REACH) return vec3(0.0);
  float uu = f.x / (2.0 * SPAN) + 0.5, vv = f.y / (2.0 * SPAN) + 0.5;
  // Fade over the last sliver seen edge-on (facing the viewer under about 7 degrees).
  vec3 n = normalize(vec3(bestP.x / (SIDE * SIDE), bestP.y / (bestB * bestB), bestP.z / (DEEP * DEEP)));
  return vec3(uu, vv, smoothstep(0.0, 0.12, dot(n, normalize(c))));
}
void main() {
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  vec2 offs[4] = vec2[4](vec2(-0.125, -0.375), vec2(0.375, -0.125), vec2(0.125, 0.375), vec2(-0.375, 0.125));
  vec4 sum = vec4(0.0);
  for (int k = 0; k < 4; k++) {
    vec2 l = uv + dx * offs[k].x + dy * offs[k].y;
    vec3 m = headMap(l);
    if (m.z > 0.0) {
      // Each sample covers a quarter of the pixel: gradients from its neighbours at half the step.
      vec3 mx = headMap(l + dx * 0.5), my = headMap(l + dy * 0.5);
      vec2 gx = mx.z > 0.0 ? mx.xy - m.xy : vec2(0.0), gy = my.z > 0.0 ? my.xy - m.xy : vec2(0.0);
      sum += textureGrad(pic, m.xy, gx, gy) * m.z;
    }
  }
  o = sum * 0.25;
}`;

function setup() {
  if (new URLSearchParams(location.search).get("gpu") === "0") { failed = true; return; }
  glCanvas = document.createElement("canvas");
  glCanvas.width = glCanvas.height = 16;
  const g = glCanvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false,
                                            preserveDrawingBuffer: true });
  if (!g) { failed = true; return; }
  glCanvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); lost = true; });
  glCanvas.addEventListener("webglcontextrestored", () => { lost = false; init(g); });
  if (!init(g)) { failed = true; return; }
  gl = g;
}

/** Programs, buffers and state, (again) after the context is made or restored. Pictures are made again as needed. */
function init(g) {
  pictures.clear();
  keptBytes = 0;
  generation++;
  boundProgram = null;
  const shader = (type, src) => {
    const s = g.createShader(type);
    g.shaderSource(s, src); g.compileShader(s);
    if (!g.getShaderParameter(s, g.COMPILE_STATUS)) { console.warn(g.getShaderInfoLog(s)); return null; }
    return s;
  };
  const program = (fs) => {
    const v = shader(g.VERTEX_SHADER, VERTEX), f = shader(g.FRAGMENT_SHADER, fs);
    if (!v || !f) return null;
    const p = g.createProgram();
    g.attachShader(p, v); g.attachShader(p, f); g.bindAttribLocation(p, 0, "a"); g.linkProgram(p);
    if (!g.getProgramParameter(p, g.LINK_STATUS)) { console.warn(g.getProgramInfoLog(p)); return null; }
    const u = (name) => g.getUniformLocation(p, name);
    const out = { p, size: u("size"), pic: u("pic"), r0: u("r0"), r1: u("r1"), r2: u("r2"), color: u("color"), flip: u("flip") };
    g.useProgram(p); g.uniform1f(out.flip, 1);
    return out;
  };
  imageProgram = program(IMAGE); headProgram = program(HEAD); colorProgram = program(COLOR);
  if (!imageProgram || !headProgram || !colorProgram) return false;
  buffer = g.createBuffer();
  vao = g.createVertexArray();
  g.bindVertexArray(vao);
  g.bindBuffer(g.ARRAY_BUFFER, buffer);
  g.enableVertexAttribArray(0);
  g.vertexAttribPointer(0, 4, g.FLOAT, false, 16, 0);
  const ext = g.getExtension("EXT_texture_filter_anisotropic");
  // Pictures squeezed one way (a head turning away) stay sharp the other way.
  aniso = ext ? { name: ext.TEXTURE_MAX_ANISOTROPY_EXT, max: Math.min(16, g.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) } : null;
  g.enable(g.BLEND);
  g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);   // premultiplied, as the app
  g.disable(g.DEPTH_TEST);
  return true;
}

// ---- Pictures ----

/** A bending part's rest cat units: grid u, v times its rest size over 100. */
const restScale = (part) => ({ w: PART_INFO[part].rest.u / 100, h: PART_INFO[part].rest.v / 100 });

/** What a part's picture covers: rest cat units (the head: its map, grid units). The whole area paint may use: grid
 *  −50…150 (the file's coordinate limits); the head, its map 0…100 (paint past the map's edges never shows). */
export function pictureRect(part) {
  if (part === "head") return { x: 0, y: 0, w: 100, h: 100 };
  if (PART_INFO[part].kind === "bending") {
    const s = restScale(part);
    return { x: -50 * s.w, y: -50 * s.h, w: 200 * s.w, h: 200 * s.h };
  }
  const corners = [[-50, -50], [150, -50], [-50, 150], [150, 150]].map((g) => restPoint(part, g));
  const xs = corners.map((q) => q[0]), ys = corners.map((q) => q[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** The picture's size in pixels. The head's is square: DENSITY pixels a cat unit across the middle of the face (the face
 *  map is equal-area, so about as many everywhere): 4 × 47.5 × 2 × 1.7 = 646. */
export function pixelSize(part, r) {
  if (part === "head") { const n = Math.ceil(DENSITY * HEAD_BALL.side * 2 * HEAD_BALL.span); return [n, n]; }
  return [Math.max(1, Math.ceil(r.w * DENSITY)), Math.max(1, Math.ceil(r.h * DENSITY))];
}

/** What to draw into a part's picture, straight from the look's shapes (the base cat's pattern first), in the picture's
 *  units: straight edges stay one edge; smooth curves are cut as the drawing cuts them. Head lines are cut at the map's
 *  edges. As LookPictures.pictureShapes. `skipWhole`: leave out everything up to the last whole-part fill (the caller
 *  draws that fill itself). */
export function pictureShapes(part, shapes, skipWhole = false, pieces = null) {
  const info = PART_INFO[part], head = part === "head", bending = info.kind === "bending", s = restScale(part);
  const place = ([u, v]) => (head ? [u, v] : bending ? [u * s.w, v * s.h] : restPoint(part, [u, v]));
  let list = [];
  shapes.forEach((shape, i) => {
    const isFill = !!shape.fill, c = isFill ? shape.fill : shape.stroke, color = cssColor(c), rgb = [c.r / 255, c.g / 255, c.b / 255];
    if (wholeFill(shape, part)) { list.push({ whole: true, color }); return; }
    let rings;
    const made = pieces?.[i];
    if (shape.smooth && made && !made.whole) {
      // The look's own pieces (lookpaint.js) hold smooth curves already cut the same way: on the belly, back and ears
      // already in rest units.
      rings = (info.kind === "surface" && !head) || info.kind === "ear" ? made.rings : made.rings.map((r) => r.map(place));
    } else {
      const ring = (pts, closed) => (shape.smooth ? flatten(pts, closed, true, true, info.rest, head) : pts).map(place);
      rings = [ring(shape.points, isFill)];
      if (isFill) for (const hole of shape.holes || []) rings.push(ring(hole, true));
    }
    if (head && !isFill) rings = cutToMap(rings[0]).map((r) => r.points).filter((r) => r.length);
    list.push({ rings, isStroke: !isFill, width: isFill ? 0 : shape.width, color, rgb });
  });
  if (skipWhole) {
    let last = -1;
    list.forEach((piece, i) => { if (piece.whole) last = i; });
    list = list.slice(last + 1);
  }
  return list;
}

/** A short name for a long text (FNV-1a, twice, with its length): the picture cache's keys. */
function hash(text) {
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x811c9dc5) + i; }
  return `${text.length}:${(a >>> 0).toString(36)}:${(b >>> 0).toString(36)}`;
}

const cssColor = (c) => `rgb(${c.r},${c.g},${c.b})`;   // paint is solid

/** How the face map stretches near grid point (x, y): [a, b, c] with a grid step (dx, dy) as long on the head ball as
 *  the step (a·dx + b·dy, c·dy) (the lower-triangular factor of the map's metric, from ball points a short step away:
 *  half a unit, or less near the rim so the steps stay inside it). a and c are kept above 0.05 just in case. */
function headMetric(x, y) {
  // Steps of half a unit, shorter near the rim so they stay inside it (past it the map holds still).
  const r = Math.hypot(x - 50, y - 50), h = Math.max(1e-3, Math.min(0.5, (RIM - r) / 2));
  const P = headBallPoint, sub = (p, q) => [(p[0] - q[0]) / (2 * h), (p[1] - q[1]) / (2 * h), (p[2] - q[2]) / (2 * h)];
  const ju = sub(P(x + h, y), P(x - h, y)), jv = sub(P(x, y + h), P(x, y - h));
  const g11 = ju[0] * ju[0] + ju[1] * ju[1] + ju[2] * ju[2], g12 = ju[0] * jv[0] + ju[1] * jv[1] + ju[2] * jv[2];
  const g22 = jv[0] * jv[0] + jv[1] * jv[1] + jv[2] * jv[2];
  const a = Math.max(0.05, Math.sqrt(g11)), b = g12 / a, c = Math.max(0.05, Math.sqrt(Math.max(0, g22 - b * b)));
  return [a, b, c];
}
/** The face map's rim in grid units (HEAD_BALL.reach from the middle): a point past it is taken on it. */
const RIM = (50 * HEAD_BALL.reach) / HEAD_BALL.span;
const onDisk = ([x, y]) => { const r = Math.hypot(x - 50, y - 50); return r <= RIM ? [x, y] : [50 + ((x - 50) * RIM) / r, 50 + ((y - 50) * RIM) / r]; };
const toBall = (m, L) => [L[0] * m[0] + L[1] * m[1], L[2] * m[1]];   // a grid step → that step on the ball
const toGrid = (t, L) => { const y = t[1] / L[2]; return [(t[0] - L[1] * y) / L[0], y]; };

/** A head line on its map as triangles (picture units), handed to `send` in batches: a quad per piece, a fan over only
 *  the outside of each turn (none where the gap wouldn't show), and a round cap at each end, so the work grows with the
 *  line's points, not its length. The pen is a circle of the line's width on the head ball, so an ellipse on the face
 *  map (headMetric: its axes need not run along x and y); the pieces are cut every 5 cat units on the ball so the width
 *  follows the stretch. As LookPictures.lineTriangles in the app. `pxX`, `pxY`: picture pixels per grid unit. */
function headLineTriangles(line, half, pxX, pxY, send) {
  if (!line.length || half <= 0) return;
  line = line.map(onDisk);   // as the ball takes them: past the rim, on it
  let out = [];
  const BATCH = 6 * 65536;   // numbers: about 64K corners a batch
  const flush = () => { if (out.length >= BATCH) { send(out); out = []; } };
  const reach = (L) => { const ex = toGrid([half, 0], L), ey = toGrid([0, half], L); return Math.max(Math.hypot(ex[0] * pxX, ex[1] * pxY), Math.hypot(ey[0] * pxX, ey[1] * pxY)); };
  const sides = (L) => Math.max(8, Math.min(40, Math.ceil(reach(L) * 1.2)));
  // A fan round p: the pen's points, turning one vector a fixed step at a time (on the ball, then onto the map).
  const fan = (p, L, a0, sweep, steps) => {
    const n = Math.max(1, steps), step = sweep / n, cs = Math.cos(step), sn = Math.sin(step);
    let ux = Math.cos(a0), uy = Math.sin(a0), e = toGrid([ux * half, uy * half], L), lx = p[0] + e[0], ly = p[1] + e[1];
    for (let k = 0; k < n; k++) {
      const tx = ux * cs - uy * sn; uy = ux * sn + uy * cs; ux = tx;
      e = toGrid([ux * half, uy * half], L);
      const qx = p[0] + e[0], qy = p[1] + e[1];
      out.push(p[0], p[1], lx, ly, qx, qy);
      lx = qx; ly = qy;
    }
    flush();
  };
  let prev = line[0], Lp = headMetric(prev[0], prev[1]), prevDir = null;
  fan(prev, Lp, 0, 2 * Math.PI, sides(Lp));   // the round start
  const visit = (p) => {
    const L1 = headMetric(p[0], p[1]), Lm = [(Lp[0] + L1[0]) / 2, (Lp[1] + L1[1]) / 2, (Lp[2] + L1[2]) / 2];
    const t = toBall([p[0] - prev[0], p[1] - prev[1]], Lm), len = Math.hypot(t[0], t[1]);   // the piece on the ball
    if (len <= 1e-6) return;
    const dx = t[0] / len, dy = t[1] / len;
    if (prevDir) {
      // The turn at prev: the gap on its outside gets a fan. Every gap, however small: the face map's stretch changes
      // direction from piece to piece, so even a straight line turns a little at each joint, and a sliver left open
      // there shows as a faint line across it (a tiny turn's fan is one triangle).
      const [ex, ey] = prevDir, turn = Math.atan2(ex * dy - ey * dx, ex * dx + ey * dy);
      if (Math.abs(turn) > 1e-6) {
        const n0 = Math.atan2(ex, -ey), steps = Math.ceil((Math.abs(turn) / (2 * Math.PI)) * sides(Lp));
        fan(prev, Lp, turn > 0 ? n0 + Math.PI : n0, turn, steps);
      }
    }
    const nA = toGrid([-dy * half, dx * half], Lp), nB = toGrid([-dy * half, dx * half], L1);
    const a1x = prev[0] + nA[0], a1y = prev[1] + nA[1], a2x = prev[0] - nA[0], a2y = prev[1] - nA[1];
    const b1x = p[0] + nB[0], b1y = p[1] + nB[1], b2x = p[0] - nB[0], b2y = p[1] - nB[1];
    out.push(a1x, a1y, b1x, b1y, b2x, b2y, a1x, a1y, b2x, b2y, a2x, a2y);
    flush();
    prevDir = [dx, dy]; prev = p; Lp = L1;
  };
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], L = headMetric((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), t = toBall([b[0] - a[0], b[1] - a[1]], L);
    const pieces = Math.max(1, Math.ceil(Math.hypot(t[0], t[1]) / 5));
    for (let k = 1; k <= pieces; k++) {
      const f = k / pieces;
      visit(k === pieces ? b : [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
    }
  }
  if (line.length > 1) fan(prev, Lp, 0, 2 * Math.PI, sides(Lp));   // the round end
  if (out.length) send(out);
}

let drawCanvas = null;
/** Draws pieces (no head lines) into a cleared w × h canvas covering `r`: row 0 = r.y (y down), then units of r. */
function paintShapes(g, list, r, w, h) {
  g.setTransform(w / r.w, 0, 0, h / r.h, (-r.x * w) / r.w, (-r.y * h) / r.h);
  for (const piece of list) {
    g.fillStyle = piece.color; g.strokeStyle = piece.color;
    if (piece.whole) { g.fillRect(r.x - 1, r.y - 1, r.w + 2, r.h + 2); continue; }
    const path = new Path2D();
    for (const ring of piece.rings) {
      ring.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
      if (!piece.isStroke) path.closePath();
    }
    if (piece.isStroke) { g.lineWidth = piece.width; g.lineCap = "round"; g.lineJoin = "round"; g.stroke(path); }
    else g.fill(path, "evenodd");
  }
}

/** Draws a part's picture (Canvas 2D; the head's with lines: makeHeadPicture) and makes it a texture with mipmaps. */
function makePicture(part, list) {
  const r = pictureRect(part), [w, h] = pixelSize(part, r);
  if (part === "head" && list.some((piece) => piece.isStroke)) return makeHeadPicture(list, r, w, h);
  if (!drawCanvas) drawCanvas = document.createElement("canvas");
  const c = drawCanvas;
  c.width = w; c.height = h;   // also clears it
  paintShapes(c.getContext("2d"), list, r, w, h);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.name, aniso.max);
  c.width = c.height = 1;   // let the drawing's memory go
  return { tex, rect: r, used: usedArea(part, list, r), bytes: Math.round(w * h * 4 * 1.34) };
}

/** The head's picture when it has lines: drawn by WebGL into a picture with 4 samples a pixel (as the app's GPU makes
 *  it). The lines are triangles drawn straight in (Canvas 2D takes minutes to fill millions of them); the shapes between
 *  them are drawn by Canvas 2D a run at a time and laid in, so later shapes still cover earlier ones. */
function makeHeadPicture(list, r, w, h) {
  const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
  const rb = gl.createRenderbuffer(), msFb = gl.createFramebuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
  gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, w, h);
  gl.bindFramebuffer(gl.FRAMEBUFFER, msFb);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, rb);
  gl.viewport(0, 0, w, h);
  gl.disable(gl.SCISSOR_TEST);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.activeTexture(gl.TEXTURE0);
  const kx = w / r.w, ky = h / r.h;
  const use = (program) => { gl.useProgram(program.p); gl.uniform2f(program.size, w, h); gl.uniform1f(program.flip, -1); };
  // A run of shapes (no lines): Canvas 2D, then laid over what's there.
  let run = [];
  const layer = gl.createTexture();
  const flushRun = () => {
    if (!run.length) return;
    if (!drawCanvas) drawCanvas = document.createElement("canvas");
    const c = drawCanvas;
    c.width = w; c.height = h;
    paintShapes(c.getContext("2d"), run, r, w, h);
    run = [];
    gl.bindTexture(gl.TEXTURE_2D, layer);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    use(imageProgram); gl.uniform1i(imageProgram.pic, 0);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 0, 0, w, 0, 1, 0, 0, h, 0, 1, w, 0, 1, 0, w, h, 1, 1, 0, h, 0, 1]), gl.STREAM_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  };
  for (const piece of list) {
    if (!piece.isStroke) { run.push(piece); continue; }
    flushRun();
    use(colorProgram);
    gl.uniform4f(colorProgram.color, piece.rgb[0], piece.rgb[1], piece.rgb[2], 1);
    for (const line of piece.rings) {
      headLineTriangles(line, piece.width / 2, kx, ky, (t) => {
        const v = new Float32Array((t.length / 2) * 4);
        for (let i = 0, j = 0; i < t.length; i += 2, j += 4) { v[j] = (t[i] - r.x) * kx; v[j + 1] = (t[i + 1] - r.y) * ky; }
        gl.bufferData(gl.ARRAY_BUFFER, v, gl.STREAM_DRAW);
        gl.drawArrays(gl.TRIANGLES, 0, v.length / 4);
      });
    }
  }
  flushRun();
  gl.deleteTexture(layer);
  // The samples become one pixel each, in the picture.
  const tex = gl.createTexture(), fb = gl.createFramebuffer();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(w, h))) + 1, gl.RGBA8, w, h);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, msFb);
  gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(fb); gl.deleteFramebuffer(msFb); gl.deleteRenderbuffer(rb);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.name, aniso.max);
  gl.useProgram(imageProgram.p); gl.uniform1f(imageProgram.flip, 1);   // back to drawing frames
  boundProgram = null;   // the frame's drawing sets its own state again
  if (drawCanvas) drawCanvas.width = drawCanvas.height = 1;
  return { tex, rect: r, used: usedArea("head", list, r), bytes: Math.round(w * h * 4 * 1.34) };
}

/** The part of a picture that has paint (picture units, a unit of room round it): only that much is laid on. */
function usedArea(part, list, r) {
  if (part === "head" || list.some((piece) => piece.whole)) return { x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const piece of list) {
    const h = piece.width / 2 + 1;
    for (const ring of piece.rings) for (const [x, y] of ring) {
      if (x - h < x0) x0 = x - h; if (x + h > x1) x1 = x + h;
      if (y - h < y0) y0 = y - h; if (y + h > y1) y1 = y + h;
    }
  }
  return { x0: Math.max(r.x, x0), y0: Math.max(r.y, y0), x1: Math.min(r.x + r.w, x1), y1: Math.min(r.y + r.h, y1) };
}

/** A part's picture for this look (kept for the look; made once per set of shapes, so the editor's preview only makes
 *  the parts that changed). Null when the part has nothing to draw. */
function picture(look, part, skipWhole) {
  const shapes = look.shapes?.[part];
  if (!shapes?.length) return null;
  const own = (look.gpuPictures ||= {});
  const name = part + (skipWhole ? "/rest" : "");
  const kept = own[name];
  if (kept && kept.generation === generation && !kept.gone) return kept.pic;
  // Pictures are kept by the file's own shapes (a part's picture depends on nothing else).
  const key = kept?.key || name + " " + hash(JSON.stringify(shapes));
  let pic = pictures.get(key);
  if (pic) pictures.delete(key);
  else {
    const list = pictureShapes(part, shapes, skipWhole, look.pieces?.[part]);
    if (!list.length) { own[name] = { key, pic: null, generation }; return null; }
    pic = makePicture(part, list);
    keptBytes += pic.bytes;
    while (keptBytes > MAX_BYTES && pictures.size) {
      const [oldKey, old] = pictures.entries().next().value;
      gl.deleteTexture(old.tex); old.gone = true; keptBytes -= old.bytes;
      pictures.delete(oldKey);
    }
  }
  pictures.set(key, pic);
  own[name] = { key, pic, generation, get gone() { return pic.gone; } };
  return pic;
}

// ---- Laying pictures on ----

let scratch = new Float32Array(4096), used = 0;
/** Room for n more numbers in this mesh's scratch memory. */
function room(n) {
  if (used + n > scratch.length) { const bigger = new Float32Array(Math.max(scratch.length * 2, used + n)); bigger.set(scratch.subarray(0, used)); scratch = bigger; }
}
/** Adds a corner: x, y in the canvas's user space, then u, v. */
function corner(x, y, u, v) { scratch[used++] = x; scratch[used++] = y; scratch[used++] = u; scratch[used++] = v; }

// One frame's paint is drawn in two passes (renderer.js drawCat), so the WebGL canvas is handed to the cat's canvas once
// per frame, not once per part (each hand-over after a change costs the browser a copy and a wait):
// - "collect": the cat is drawn on a pretend canvas (dryContext); each part's paint is worked out as a job (its mesh in
//   canvas pixels), nothing drawn;
// - then every job is drawn into its own spot of the WebGL canvas, in one go (renderJobs);
// - "play": the cat is drawn for real; each part's paint is copied from its spot, in the same order.
// Outside drawCat (no phase), each part is drawn and handed over on its own.
let phase = null, jobs = [], next = 0;

/** Starts the pretend pass. */
export function collectStart() { phase = "collect"; jobs = []; next = 0; }
/** Ends the pretend pass: draws every job into the WebGL canvas, then starts the real pass. */
export function collectEnd() {
  phase = "play"; next = 0;
  const live = jobs.filter((j) => !j.skip);
  if (!live.length) return;
  // Each job in its own spot: rows as wide as the widest canvas seen, a pixel apart.
  let W = 0;
  for (const j of live) W = Math.max(W, j.bw, j.cw);
  let x = 0, y = 0, rowH = 0;
  for (const j of live) {
    if (x + j.bw > W) { x = 0; y += rowH + 1; rowH = 0; }
    j.ax = x; j.ay = y; x += j.bw + 1; rowH = Math.max(rowH, j.bh);
  }
  const H = y + rowH;
  if (glCanvas.width < W || glCanvas.height < H) {
    glCanvas.width = Math.max(glCanvas.width, Math.ceil(W / 64) * 64); glCanvas.height = Math.max(glCanvas.height, Math.ceil(H / 64) * 64);
  }
  const GW = glCanvas.width, GH = glCanvas.height;
  gl.viewport(0, 0, GW, GH);
  gl.enable(gl.SCISSOR_TEST);
  gl.scissor(0, GH - H, W, H);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.activeTexture(gl.TEXTURE0);
  let bound = null;
  for (const j of live) {
    const v = j.verts, dx = j.ax - j.bx, dy = j.ay - j.by;
    for (let i = 0; i < v.length; i += 4) { v[i] += dx; v[i + 1] += dy; }
    if (bound !== j.program) { gl.useProgram(j.program.p); gl.uniform2f(j.program.size, GW, GH); gl.uniform1i(j.program.pic, 0); bound = j.program; }
    if (j.rows) { gl.uniform3fv(j.program.r0, j.rows[0]); gl.uniform3fv(j.program.r1, j.rows[1]); gl.uniform3fv(j.program.r2, j.rows[2]); }
    gl.scissor(j.ax, GH - j.ay - j.bh, j.bw, j.bh);
    gl.bindTexture(gl.TEXTURE_2D, j.tex);
    gl.bufferData(gl.ARRAY_BUFFER, v, gl.STREAM_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, v.length / 4);
  }
  boundProgram = null;
}
/** Ends the frame. */
export function frameEnd() { phase = null; jobs = []; next = 0; }

/** In the real pass: lays this part's job on (true), or false if there's none (then it's drawn on its own). */
function play(ctx, part) {
  if (phase !== "play") return false;
  const j = jobs[next];
  if (!j || j.part !== part) { phase = null; return false; }   // the passes differ: draw the rest on their own
  next++;
  if (!j.skip) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(glCanvas, j.ax, j.ay, j.bw, j.bh, j.bx, j.by, j.bw, j.bh);
    ctx.restore();
  }
  return true;
}

let boundProgram = null;
/** This mesh (the scratch corners), drawn with `program`: kept as a job (the pretend pass), or drawn into the WebGL
 *  canvas and laid onto `ctx` at once (inside its clip, at its alpha). `rows`: the head's turn. */
function lay(ctx, part, program, tex, rows) {
  const n = used;
  used = 0;
  const m = ctx.getTransform(), cw = ctx.canvas.width, ch = ctx.canvas.height;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i += 4) {
    const x = scratch[i], y = scratch[i + 1];
    const dx = m.a * x + m.c * y + m.e, dy = m.b * x + m.d * y + m.f;
    scratch[i] = dx; scratch[i + 1] = dy;
    if (dx < x0) x0 = dx; if (dx > x1) x1 = dx;
    if (dy < y0) y0 = dy; if (dy > y1) y1 = dy;
  }
  const bx = Math.max(0, Math.floor(x0)), by = Math.max(0, Math.floor(y0));
  const bw = Math.min(cw, Math.ceil(x1)) - bx, bh = Math.min(ch, Math.ceil(y1)) - by;
  const empty = !n || bw <= 0 || bh <= 0;
  if (phase === "collect") {
    jobs.push(empty ? { part, skip: true } : { part, program, tex, rows, verts: scratch.slice(0, n), bx, by, bw, bh, cw });
    return;
  }
  if (empty) return;
  // The WebGL canvas only grows (a new size costs a new drawing buffer): at least the cat's canvas.
  if (glCanvas.width < cw || glCanvas.height < ch) {
    glCanvas.width = Math.max(glCanvas.width, cw); glCanvas.height = Math.max(glCanvas.height, ch);
    boundProgram = null;
  }
  const W = glCanvas.width, H = glCanvas.height;
  if (boundProgram !== program) {
    gl.viewport(0, 0, W, H);
    gl.enable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.useProgram(program.p);
    gl.uniform2f(program.size, W, H);
    gl.uniform1i(program.pic, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    boundProgram = program;
  }
  gl.scissor(bx, H - by - bh, bw, bh);
  gl.clear(gl.COLOR_BUFFER_BIT);
  if (rows) { gl.uniform3fv(program.r0, rows[0]); gl.uniform3fv(program.r1, rows[1]); gl.uniform3fv(program.r2, rows[2]); }
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.bufferData(gl.ARRAY_BUFFER, scratch.subarray(0, n), gl.STREAM_DRAW);
  gl.drawArrays(gl.TRIANGLES, 0, n / 4);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(glCanvas, bx, by, bw, bh, bx, by, bw, bh);
  ctx.restore();
}

/** Belly, back or an ear, under one transform m ([a, b, c, d, e, f]: rest cat units → canvas). */
export function drawRigid(ctx, look, part, m) {
  const pic = picture(look, part);
  if (!pic) return;
  const r = pic.rect, a = pic.used;
  if (a.x1 <= a.x0 || a.y1 <= a.y0 || play(ctx, part)) return;
  const at = (x, y) => corner(m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5], (x - r.x) / r.w, (y - r.y) / r.h);
  room(24);
  at(a.x0, a.y0); at(a.x1, a.y0); at(a.x0, a.y1); at(a.x1, a.y0); at(a.x1, a.y1); at(a.x0, a.y1);
  lay(ctx, part, imageProgram, pic.tex);
}

/** The belly with its chest turned: each row moved sideways by `shift` times its weight, as drawShifted does. */
export function drawShifted(ctx, look, part, m, shift, weight) {
  const pic = picture(look, part);
  if (!pic) return;
  const r = pic.rect, a = pic.used, rows = Math.max(2, Math.ceil(r.h / 3));
  if (a.x1 <= a.x0 || a.y1 <= a.y0 || play(ctx, part)) return;
  const vert = (x, y, wy, u, v) => { const px = x + shift * wy; corner(m[0] * px + m[2] * y + m[4], m[1] * px + m[3] * y + m[5], u, v); };
  const u0 = (a.x0 - r.x) / r.w, u1 = (a.x1 - r.x) / r.w;
  room(rows * 24);
  for (let k = 1; k <= rows; k++) {
    const ya = r.y + (r.h * (k - 1)) / rows, yb = r.y + (r.h * k) / rows;
    if (yb < a.y0 || ya > a.y1) continue;   // rows without paint
    const v0 = (ya - r.y) / r.h, v1 = (yb - r.y) / r.h, wa = weight(ya), wb = weight(yb);
    vert(a.x0, ya, wa, u0, v0); vert(a.x1, ya, wa, u1, v0); vert(a.x0, yb, wb, u0, v1);
    vert(a.x1, ya, wa, u1, v0); vert(a.x1, yb, wb, u1, v1); vert(a.x0, yb, wb, u0, v1);
  }
  lay(ctx, part, imageProgram, pic.tex);
}

const MESH_V = [-50, -15, 0, 25, 50, 75, 100, 115, 150];
/** A leg or the tail, bent: a mesh over the grid, its corners moved by `grid` exactly as drawMapped moves points.
 *  A whole-part fill is drawn first by `fillWhole(color)` (or fills the caller's clip); the picture has the rest. */
export function drawBending(ctx, look, part, grid, fillWhole) {
  const own = (look.gpuPictures ||= {});
  if (own[part + "/whole"] === undefined) {
    let whole = null;
    for (const shape of look.shapes?.[part] || []) if (wholeFill(shape, part)) whole = shape;
    own[part + "/whole"] = whole ? cssColor(whole.fill) : null;
  }
  const wholeColor = own[part + "/whole"];
  if (wholeColor) {
    if (fillWhole) fillWhole(wholeColor);
    else { ctx.fillStyle = wholeColor; ctx.fillRect(-1000, -1000, 3000, 3000); }
  }
  const pic = picture(look, part, true);
  if (!pic) return;
  const r = pic.rect, s = restScale(part), a = pic.used;
  if (a.x1 <= a.x0 || a.y1 <= a.y0 || play(ctx, part)) return;
  // The columns: the grid's samples, with extra ones between (between the samples the grid is straight; extra columns
  // keep each triangle's picture close to that), as the app; only those round the paint are drawn.
  const cols = grid.columns, dense = [-50];
  let last = -50;
  const add = (u) => {
    const n = Math.max(1, Math.ceil((u - last) / 4));
    for (let k = 1; k < n; k++) dense.push(last + ((u - last) * k) / n);
    dense.push(u); last = u;
  };
  for (const u of cols) if (u > -50 && u < 150 && u - last > 0.5) add(u);
  add(150);
  const uLo = a.x0 / s.w, uHi = a.x1 / s.w, vLo = a.y0 / s.h, vHi = a.y1 / s.h;
  let i0 = 0, i1 = dense.length - 1;
  while (i0 + 1 < dense.length && dense[i0 + 1] <= uLo) i0++;
  while (i1 - 1 > i0 && dense[i1 - 1] >= uHi) i1--;
  let j0 = 0, j1 = MESH_V.length - 1;
  while (j0 + 1 < MESH_V.length && MESH_V[j0 + 1] <= vLo) j0++;
  while (j1 - 1 > j0 && MESH_V[j1 - 1] >= vHi) j1--;
  const rowsN = j1 - j0 + 1;
  // Each column's corners, then two triangles per cell.
  const prev = new Float32Array(rowsN * 4), cur = new Float32Array(rowsN * 4);
  const column = (u, into) => {
    for (let j = 0; j < rowsN; j++) {
      const v = MESH_V[j0 + j], p = grid.map(u, v);
      into[j * 4] = p.x; into[j * 4 + 1] = p.y; into[j * 4 + 2] = (u * s.w - r.x) / r.w; into[j * 4 + 3] = (v * s.h - r.y) / r.h;
    }
  };
  const put = (c, j) => corner(c[j * 4], c[j * 4 + 1], c[j * 4 + 2], c[j * 4 + 3]);
  column(dense[i0], prev);
  room((i1 - i0) * (rowsN - 1) * 24);
  for (let i = i0 + 1; i <= i1; i++) {
    column(dense[i], cur);
    for (let j = 1; j < rowsN; j++) { put(prev, j - 1); put(cur, j - 1); put(prev, j); put(cur, j - 1); put(cur, j); put(prev, j); }
    prev.set(cur);
  }
  lay(ctx, part, imageProgram, pic.tex);
}

/** The head paint: each pixel of the head finds its spot on the head ball (yaw and pitch as for the eyes), tilted and
 *  moved to `center`. The caller clips to where head paint shows. */
export function drawHead(ctx, look, center, yaw, pitch, tilt) {
  const pic = picture(look, "head");
  if (!pic || play(ctx, "head")) return;
  const c = Math.cos(tilt), s = Math.sin(tilt);
  const at = (lx, ly) => corner(center.x + lx * c - ly * s, center.y + lx * s + ly * c, lx, ly);
  room(24);
  at(-52, -52); at(52, -52); at(-52, 52); at(52, -52); at(52, 52); at(-52, 52);
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  lay(ctx, "head", headProgram, pic.tex, [[cy, 0, sy], [-sy * sp, cp, cy * sp], [-sy * cp, -sp, cy * cp]]);
}

/** A pretend canvas for the collecting pass: it keeps the transform (and the settings drawing code reads back), and
 *  draws nothing. `dry` tells drawing code it is one. */
export function dryContext(real) {
  let m = real.getTransform();
  const stack = [], props = {}, noop = () => {}, gradient = { addColorStop: noop };
  const own = {
    dry: true,
    canvas: real.canvas,
    save() { stack.push([m, { ...props }]); },
    restore() { const top = stack.pop(); if (top) { m = top[0]; for (const k in props) delete props[k]; Object.assign(props, top[1]); } },
    translate(x, y) { m = m.translate(x, y); },
    scale(x, y) { m = m.scale(x, y); },
    rotate(a) { m = m.rotate((a * 180) / Math.PI); },
    transform(a, b, c, d, e, f) { m = m.multiply(new DOMMatrix([a, b, c, d, e, f])); },
    setTransform(a, b, c, d, e, f) { m = typeof a === "object" ? DOMMatrix.fromMatrix(a) : new DOMMatrix([a, b, c, d, e, f]); },
    resetTransform() { m = new DOMMatrix(); },
    getTransform() { return m; },
    measureText(text) { real.save(); if (props.font) real.font = props.font; const r = real.measureText(text); real.restore(); return r; },
    createLinearGradient() { return gradient; },
    createRadialGradient() { return gradient; },
  };
  return new Proxy(own, {
    get(t, k) {
      if (k in t) return t[k];
      if (k in props) return props[k];
      const v = real[k];
      return typeof v === "function" ? noop : v;
    },
    set(t, k, v) { props[k] = v; return true; },
  });
}
