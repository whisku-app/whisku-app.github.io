// whisku.app/look/: paint a look on a flat sheet of the cat's parts, watch it on the live cat, download the file.
// Nothing leaves the page: there are no network requests here. The work in progress is kept in this browser
// (localStorage "whisku-look"), so a reload doesn't lose it.

import { CatPhysics } from "../cat/physics.js";
import { catOutline, drawCatLayer, legColors } from "../cat/renderer.js";
import { LookPaint, headBallPoint } from "../cat/lookpaint.js";
import { PART_INFO, LIMITS, centi, cleanName, doubleArea, partSummary, readLook, serializeLook, problemLines } from "../cat/lookfile.js";
import { FONT } from "../cat/text.js";
import { RES, MID, BOUNDS, SHEET_PARTS, GROW, HC, HEAD_MAP, BODY_DROP, EAR_LIFT, makeParts, partAt, dab, recount, refreshLayer,
  rasterizeShapes } from "./sheet.js";
import { rings, simplify, colorMasks } from "./trace.js";
import { LiveCat } from "./livecat.js";

let T = {};
try { T = JSON.parse(document.getElementById("look-text").textContent); } catch (e) {}
const fill = (text, values) => (text || "").replace(/\{(\w+)\}/g, (m, k) => (k in values ? values[k] : m));
const partName = (name) => T["part." + name] || name;

const editor = document.getElementById("look-editor");
if (editor && document.createElement("canvas").getContext && typeof Path2D === "function") start();

function start() {
  document.getElementById("look-needs").hidden = true;
  editor.hidden = false;
  const $ = (id) => document.getElementById(id);
  const COATS = { black: "classicBlack", siamese: "siamese", shorthair: "shorthair", orangeWhite: "orangeWhite" };
  const HIDDEN = ["back", "leftHindFront", "leftHindBack", "rightHindBack"];   // no pose shows them yet: kept from opened files
  const SWATCHES = ["#F4F1EA", "#1B1B1F", "#C9742F", "#E9BE85", "#A3A6A2", "#55595A", "#5B3F2C", "#F5A3B5"];
  const TOLERANCES = [0.7, 1, 1.4, 2, 2.8, 4];   // how far (in paint pixels) straightened edges may stray, tried in turn

  const rest = new CatPhysics();   // the cat at rest, as the sheet shows it
  const restOutline = catOutline(rest);
  const parts = makeParts(restOutline);
  let headBase = null, headOver = null;   // the head map's pictures (renderHeadMap)
  const sheet = $("look-sheet"), sctx = sheet.getContext("2d");
  const base = document.createElement("canvas");
  const live = new LiveCat($("look-cat"));

  // ---- State ----
  const state = { name: "", base: "black", colors: {}, tool: "brush", size: 6, mirror: true, color: 0 };
  let palette = [null], paletteIndex = new Map();   // paint number → [r, g, b, a] (0–255)
  let original = {};    // part → shapes from an opened file, used until that part is painted on
  let hidden = {};      // HIDDEN parts from an opened file
  let dirty = new Set();
  let traced = {};      // part → { shapes, summary, over }
  let undo = [], redo = [];
  let focus = null, pointer = null, stroke = null;

  const rgbaOf = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16), 255];
  const hexOf = (c) => "#" + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
  const toColor = (c) => ({ r: c[0], g: c[1], b: c[2], a: c[3] });
  function colorNumber(c) {
    const key = c.join(",");
    let i = paletteIndex.get(key);
    if (i) return i;
    if (palette.length >= 255) compactPalette();
    i = palette.length; palette.push(c); paletteIndex.set(key, i);
    return i;
  }
  function compactPalette() {
    const used = new Set([state.color]);   // colors on the sheet, and in undo and redo, keep their numbers' colors
    for (const p of Object.values(parts)) for (const c of p.counts.keys()) used.add(c);
    for (const entry of [...undo, ...redo]) for (const side of [entry.before, entry.after]) for (const arr of side.values()) for (const c of arr) used.add(c);
    const map = new Map(), next = [null];
    for (let i = 1; i < palette.length; i++) if (used.has(i)) { map.set(i, next.length); next.push(palette[i]); }
    for (const p of Object.values(parts)) { for (let i = 0; i < p.paint.length; i++) if (p.paint[i]) p.paint[i] = map.get(p.paint[i]) || 0; recount(p); }
    for (const entry of [...undo, ...redo]) for (const side of [entry.before, entry.after]) for (const arr of side.values()) for (let i = 0; i < arr.length; i++) if (arr[i]) arr[i] = map.get(arr[i]) || 0;
    state.color = map.get(state.color) || 0;
    palette = next; paletteIndex = new Map(next.slice(1).map((c, i) => [c.join(","), i + 1]));
  }

  // ---- The look as it stands ----
  const lookName = () => cleanName(state.name) || T.defaultName || "My cat";
  function currentLook() {
    const look = { name: lookName(), base: state.base, colors: { ...state.colors }, parts: {} };
    for (const name of SHEET_PARTS) {
      if (!dirty.has(name) && original[name]) look.parts[name] = original[name];
      else if (traced[name] && traced[name].shapes.length) look.parts[name] = traced[name].shapes;
    }
    for (const [name, shapes] of Object.entries(hidden)) look.parts[name] = shapes;
    return look;
  }
  const colorsLook = () => new LookPaint({ base: state.base, colors: state.colors, parts: {} });

  function changed({ base: baseToo = false } = {}) {
    if (baseToo) renderBase();
    live.look = new LookPaint(currentLook());
    updateStatus(); drawSoon(); saveSoon();
  }

  // ---- Paint → shapes ----
  // Tried in turn until the part fits: the widest-spread color drawn first (a patch inside another color then needs no
  // hole), or the color with the most paint first; each with straighter and straighter edges.
  function tracePart(p) {
    if (!p.counts.size) return { shapes: [], summary: partSummary(p.name, []), over: false };
    let best = null;
    for (const order of ["spread", "amount"]) {
      const masks = colorMasks(p.paint, p.inside, p.growInto, p.w, p.h, GROW, order);
      for (const tolerance of TOLERANCES) {
        const shapes = [];
        for (const { color, mask } of masks) {
          const list = [];
          for (const ring of rings(mask, p.w, p.h)) {
            const points = toGrid(p, simplify(ring, tolerance));
            if (points) list.push(points);
          }
          if (list.length) shapes.push({ fill: toColor(palette[color]), smooth: false, points: list[0], holes: list.slice(1) });
        }
        const summary = partSummary(p.name, shapes);
        const result = { shapes, summary, over: !summary.fits,
                         reason: summary.drawnPoints > summary.maxDrawnPoints ? "detail" : "area" };
        if (summary.fits) return result;
        if (!best || overBy(result.summary) < overBy(best.summary)) best = result;
      }
    }
    return best;
  }
  const overBy = (s) => Math.max(0, s.drawnPoints / s.maxDrawnPoints - 1) + Math.max(0, s.doubleArea / (s.maxArea * 20000) - 1);
  // Paint pixels → the part's grid, in hundredths. (Paint that reaches a leg's edge goes on a little past it, so it
  // also covers the wider paw; the app cuts it off at the real outline.)
  function toGrid(p, ring) {
    const out = [];
    for (const [px, py] of ring) {
      let [u, v] = p.toGrid(p.box.x + px / RES, p.box.y + py / RES);
      u = Math.max(LIMITS.minCoordinate, Math.min(LIMITS.maxCoordinate, centi(u) / 100));
      v = Math.max(LIMITS.minCoordinate, Math.min(LIMITS.maxCoordinate, centi(v) / 100));
      const last = out[out.length - 1];
      if (!last || last[0] !== u || last[1] !== v) out.push([u, v]);
    }
    while (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
    // Points in a straight line with both neighbors (often left where paint was clamped onto a leg's edge) add
    // nothing to the shape but still count: leave them out. Whole hundredths, so the test is exact.
    for (let again = true; again && out.length > 3;) {
      again = false;
      for (let i = 0; i < out.length && out.length > 3; i++) {
        const a = out[(i + out.length - 1) % out.length], b = out[i], c = out[(i + 1) % out.length];
        const cross = (centi(b[0]) - centi(a[0])) * (centi(c[1]) - centi(b[1])) - (centi(b[1]) - centi(a[1])) * (centi(c[0]) - centi(b[0]));
        if (cross === 0) { out.splice(i, 1); i--; again = true; }
      }
    }
    return out.length >= 3 && doubleArea(out) > 0 ? out : null;
  }
  let traceTimer = 0;
  const pendingTrace = new Set();
  // While painting, the live cat catches up a few times a second; at the end of a stroke, at once.
  function traceSoon(names, now = false) {
    for (const n of names) pendingTrace.add(n);
    const run = () => { clearTimeout(traceTimer); traceTimer = 0; for (const n of pendingTrace) traced[n] = tracePart(parts[n]); pendingTrace.clear(); changed(); };
    if (now) run(); else if (!traceTimer) traceTimer = setTimeout(run, 140);
  }

  // ---- The sheet ----
  let k = 1;
  function resizeSheet() {
    const rect = sheet.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    sheet.width = Math.max(1, Math.round(rect.width * dpr));
    sheet.height = Math.max(1, Math.round((rect.width * dpr * BOUNDS.h) / BOUNDS.w));
    k = sheet.width / BOUNDS.w;
    renderBase(); draw();
  }
  const place = (ctx) => ctx.setTransform(k, 0, 0, k, -BOUNDS.x * k, -BOUNDS.y * k);
  const css = (c, a) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a === undefined ? c[3] : a})`;

  // The base cat under the paint: the resting cat's ears and body, and the legs and tail in their own colors.
  function renderBase() {
    base.width = sheet.width; base.height = sheet.height;
    const ctx = base.getContext("2d"), look = colorsLook(), coat = COATS[state.base];
    place(ctx);
    for (const sign of [-1, 1]) {
      ctx.save();
      ctx.beginPath(); ctx.rect(sign < 0 ? 0 : MID, 0, MID, 400); ctx.clip();
      ctx.translate(sign * EAR_LIFT.x, EAR_LIFT.y);
      drawCatLayer(ctx, rest, coat, look, "ears");
      ctx.restore();
    }
    // The body: the resting cat moved down, from the middle of its head down; plain fur where the head covers it.
    const lc = legColors(coat, look), fur = lc.coat === "orangeWhite" ? lc.limb : lc.body;
    ctx.save(); ctx.beginPath(); ctx.rect(0, HC.y + BODY_DROP, 400, 300); ctx.clip(); ctx.translate(0, BODY_DROP);
    drawCatLayer(ctx, rest, coat, look, "body"); ctx.restore();
    const cover = parts.belly.headCover;
    ctx.save(); parts.belly.clip(ctx);
    ctx.beginPath(); ctx.ellipse(cover.x, cover.y, cover.rx, cover.ry, 0, 0, Math.PI); ctx.fillStyle = css(fur); ctx.fill();
    ctx.restore();
    // The head: its ball laid out flat.
    renderHeadMap(look, coat, fur);
    ctx.drawImage(headBase, HEAD_MAP.x, HEAD_MAP.y, HEAD_MAP.w, HEAD_MAP.h);
    for (const name of SHEET_PARTS) {
      const p = parts[name];
      if (p.kind !== "bending") continue;
      ctx.save(); ctx.clip(p.outline);
      const tail = name === "tail", x0 = p.box.x + 4, y0 = p.box.y + 4, w = tail ? 70 : 16, h = tail ? 11 : 60;
      const g = tail ? ctx.createLinearGradient(x0, 0, x0 + w, 0) : ctx.createLinearGradient(0, y0, 0, y0 + h);
      if (tail) { g.addColorStop(0, css(lc.earTail)); g.addColorStop(1, css(lc.earTail)); }
      else if (lc.coat === "siamese") {
        g.addColorStop(0, css(lc.siameseBody)); g.addColorStop(0.16, css(lc.siameseBody)); g.addColorStop(0.48, css(lc.mocha));
        g.addColorStop(0.78, css(lc.point)); g.addColorStop(1, css(lc.point));
      } else if (lc.patterned) {
        g.addColorStop(0, css(lc.limb)); g.addColorStop(0.72, css(lc.limb)); g.addColorStop(0.72, css(lc.paw)); g.addColorStop(1, css(lc.paw));
      } else { g.addColorStop(0, css(lc.limb)); g.addColorStop(1, css(lc.limb)); }
      ctx.fillStyle = g; ctx.fillRect(x0 - 4, y0, w + 8, h);   // the paw is wider than the leg
      if (tail && lc.patterned) {
        ctx.fillStyle = css(lc.tailRing);
        for (const t of [0.5, 0.78]) ctx.fillRect(x0 + w * t - 1.75, y0, 3.5, h);
      }
      ctx.restore();
    }
  }

  // The head map's pictures: the resting cat's head (fur and marks) and its face (eyes, whiskers, nose, mouth) laid onto
  // the head ball's map, and a shade where the map doesn't show while the cat looks straight ahead.
  function renderHeadMap(look, coat, fur) {
    const S = 4, R = { x: HC.x - 60, y: HC.y - 50, w: 120, h: 100 };   // the head, drawn at S pixels a point
    const src = document.createElement("canvas");
    src.width = R.w * S; src.height = R.h * S;
    const c = src.getContext("2d", { willReadFrequently: true });
    const layer = (name) => {
      c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, src.width, src.height);
      c.setTransform(S, 0, 0, S, -R.x * S, -R.y * S);
      drawCatLayer(c, rest, coat, look, name);
      return c.getImageData(0, 0, src.width, src.height).data;
    };
    const body = layer("body"), face = layer("face");
    const w = Math.max(1, Math.round(HEAD_MAP.w * k)), h = Math.max(1, Math.round(HEAD_MAP.h * k));
    const baseImg = new ImageData(w, h), overImg = new ImageData(w, h);
    const furRGB = fur.slice(0, 3).map((v) => Math.round(v * 255));
    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        const [x, y, z] = headBallPoint(((px + 0.5) / w) * 100, ((py + 0.5) / h) * 100), i = (py * w + px) * 4;
        let shown = false;
        if (z > 0) {
          const sx = Math.floor((HC.x + x - R.x) * S), sy = Math.floor((HC.y + y - R.y) * S);
          if (sx >= 0 && sy >= 0 && sx < src.width && sy < src.height) {
            const j = (sy * src.width + sx) * 4;
            if (body[j + 3] >= 128) { shown = true; baseImg.data.set([body[j], body[j + 1], body[j + 2], 255], i); }
            if (face[j + 3]) overImg.data.set([face[j], face[j + 1], face[j + 2], face[j + 3]], i);
          }
        }
        if (!shown) { baseImg.data.set([...furRGB, 255], i); overImg.data.set([228, 242, 252, 150], i); }
      }
    }
    const toCanvas = (img) => { const cv = document.createElement("canvas"); cv.width = w; cv.height = h; cv.getContext("2d").putImageData(img, 0, 0); return cv; };
    headBase = toCanvas(baseImg); headOver = toCanvas(overImg);
  }

  function drawLegMarks(ctx, lc) {
    // Where the toes and the pad are, so the paw end is easy to find.
    for (const name of SHEET_PARTS) {
      const p = parts[name];
      if (p.kind !== "bending" || name === "tail") continue;
      const cx = p.box.x + 12, bottom = p.box.y + 64;
      ctx.save(); ctx.clip(p.outline);
      if (p.pad) {
        ctx.fillStyle = css(lc.pad, 0.8);
        ctx.beginPath(); ctx.ellipse(cx, bottom - 7, 4, 3, 0, 0, Math.PI * 2); ctx.fill();
      } else {
        ctx.strokeStyle = css(lc.crease, 0.9); ctx.lineWidth = 0.9; ctx.lineCap = "round";
        ctx.beginPath();
        for (const dx of [-2.7, 2.7]) { ctx.moveTo(cx + dx, bottom - 6); ctx.lineTo(cx + dx, bottom - 2.5); }
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  let drawQueued = false;
  function drawSoon() { if (!drawQueued) { drawQueued = true; requestAnimationFrame(() => { drawQueued = false; draw(); }); } }
  function draw() {
    const ctx = sctx, coat = COATS[state.base], look = colorsLook();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, sheet.width, sheet.height);
    ctx.drawImage(base, 0, 0);
    place(ctx);
    ctx.imageSmoothingEnabled = false;
    for (const name of SHEET_PARTS) {
      const p = parts[name];
      if (!p.counts.size) continue;
      ctx.save(); p.clip(ctx); ctx.drawImage(p.layer, p.box.x, p.box.y, p.w / RES, p.h / RES); ctx.restore();
    }
    ctx.imageSmoothingEnabled = true;
    // The face over the head map's paint (as on the cat), and a shade where the head doesn't show at rest.
    if (headOver) ctx.drawImage(headOver, HEAD_MAP.x, HEAD_MAP.y, HEAD_MAP.w, HEAD_MAP.h);
    drawLegMarks(ctx, legColors(coat, look));
    // Outlines (the body's straight top too) and labels.
    ctx.lineWidth = 0.6; ctx.strokeStyle = "rgba(22,22,24,0.35)";
    for (const name of SHEET_PARTS) if (name !== "belly") ctx.stroke(parts[name].outline);
    const top = HC.y + BODY_DROP;
    ctx.save(); parts.belly.clip(ctx); ctx.lineWidth = 1.2;
    ctx.stroke(parts.belly.outline); ctx.beginPath(); ctx.moveTo(120, top); ctx.lineTo(248, top); ctx.stroke();
    // The top of the body is behind the head: paint there shows only round it.
    const cover = parts.belly.headCover;
    ctx.beginPath(); ctx.ellipse(cover.x, cover.y, cover.rx, cover.ry, 0, 0, Math.PI);
    ctx.fillStyle = "rgba(228,242,252,0.62)"; ctx.fill();
    ctx.setLineDash([1.5, 1.5]); ctx.lineWidth = 0.6; ctx.strokeStyle = "rgba(22,22,24,0.5)"; ctx.stroke();
    ctx.restore();
    // The lower part of each ear sits behind the head (the sheet lifts the ears off it): paint there mostly won't show.
    for (const [name, sign] of [["leftEar", -1], ["rightEar", 1]]) {
      ctx.save(); ctx.clip(parts[name].outline); ctx.translate(sign * EAR_LIFT.x, EAR_LIFT.y);
      ctx.fillStyle = "rgba(228,242,252,0.62)"; ctx.fill(restOutline);
      ctx.setLineDash([1.5, 1.5]); ctx.strokeStyle = "rgba(22,22,24,0.5)"; ctx.lineWidth = 0.6; ctx.stroke(restOutline);
      ctx.restore();
    }
    ctx.fillStyle = "#5c5f66"; ctx.font = `600 5.4px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
    for (const name of SHEET_PARTS) {
      const p = parts[name];
      if (!p.label) continue;
      const text = (name === "tail" ? T["label.tail"] : name.includes("Hind") ? T["label.hind"] : p.pad ? T["label.pads"] : T["label.arm"]) || "";
      // Leg columns are 24 points apart: long words get a smaller font instead of running into the next label.
      const room = name === "tail" ? 70 : 23, wide = ctx.measureText(text).width;
      ctx.save();
      if (wide > room) { const f = Math.max(3, (5.4 * room) / wide); ctx.font = `600 ${f}px ${FONT}`; }
      ctx.fillText(text, p.label.x, p.label.y);
      ctx.restore();
    }
    // Parts with too much detail, and the part under the brush.
    for (const name of SHEET_PARTS) {
      const t = traced[name];
      if (!(dirty.has(name) && t && t.over) && name !== focus) continue;
      const p = parts[name];
      ctx.save(); p.clip(ctx);
      ctx.lineWidth = t && t.over && dirty.has(name) ? 2.4 : 1.4;
      ctx.strokeStyle = t && t.over && dirty.has(name) ? "#d0342c" : "rgba(31,111,174,0.55)";
      ctx.stroke(p.outline);
      ctx.restore();
    }
    // The brush, and where Mirror paints too.
    if (pointer) {
      const r = state.size / 2;
      ctx.lineWidth = 0.6;
      ctx.strokeStyle = "rgba(22,22,24,0.9)";
      ctx.beginPath(); ctx.arc(pointer.x, pointer.y, r, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = "rgba(255,255,255,0.9)";
      ctx.beginPath(); ctx.arc(pointer.x, pointer.y, r + 0.6, 0, Math.PI * 2); ctx.stroke();
      const under = partAt(parts, pointer.x, pointer.y);
      if (state.mirror && under && under.name !== "tail" && Math.abs(pointer.x - MID) > r * 0.5) {
        ctx.setLineDash([1.5, 1.5]); ctx.strokeStyle = "rgba(22,22,24,0.6)";
        ctx.beginPath(); ctx.arc(2 * MID - pointer.x, pointer.y, r, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }

  // ---- Painting ----
  const toSheet = (e) => {
    const rect = sheet.getBoundingClientRect();
    return { x: BOUNDS.x + ((e.clientX - rect.left) / rect.width) * BOUNDS.w, y: BOUNDS.y + ((e.clientY - rect.top) / rect.height) * BOUNDS.h };
  };
  const maxColors = (p) => PART_INFO[p.name].maxShapes;
  function paintAt(x, y) {
    const r = state.size / 2, color = state.tool === "eraser" ? 0 : state.color;
    for (const pt of state.mirror ? [[x, y], [2 * MID - x, y]] : [[x, y]]) {
      for (const name of SHEET_PARTS) {   // remember a part's paint before its first change in this stroke
        const p = parts[name];
        if (stroke.before.has(name)) continue;
        if (pt[0] + r >= p.box.x && pt[0] - r <= p.box.x + p.box.w && pt[1] + r >= p.box.y && pt[1] - r <= p.box.y + p.box.h) stroke.before.set(name, p.paint.slice());
      }
    }
    const skipMirror = new Set(["tail"]);
    const results = [dab(parts, x, y, r, color, maxColors, null)];
    if (state.mirror) results.push(dab(parts, 2 * MID - x, y, r, color, maxColors, skipMirror));
    const touched = new Set();
    for (const { changed: c, full } of results) {
      for (const n of c) touched.add(n);
      for (const n of full) stroke.full.add(n);
    }
    for (const n of touched) { dirty.add(n); stroke.changed.add(n); refreshLayer(parts[n], palette); }
    if (touched.size) { traceSoon(touched); drawSoon(); }
  }
  // One finger (or pen, or mouse) paints at a time: others are ignored until it lifts.
  sheet.addEventListener("pointerdown", (e) => {
    if (stroke || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.preventDefault();
    sheet.setPointerCapture(e.pointerId);
    stroke = { id: e.pointerId, before: new Map(), changed: new Set(), full: new Set(), wasDirty: new Set(dirty), last: toSheet(e) };
    message("");
    paintAt(stroke.last.x, stroke.last.y);
  });
  sheet.addEventListener("pointermove", (e) => {
    const pt = toSheet(e);
    pointer = pt;
    const under = partAt(parts, pt.x, pt.y);
    if (under && under.name !== focus) { focus = under.name; updateStatus(); }
    if (stroke && e.pointerId === stroke.id) {
      const d = Math.hypot(pt.x - stroke.last.x, pt.y - stroke.last.y), step = Math.max(0.5, state.size / 4);
      for (let s = step; s < d; s += step) paintAt(stroke.last.x + ((pt.x - stroke.last.x) * s) / d, stroke.last.y + ((pt.y - stroke.last.y) * s) / d);
      paintAt(pt.x, pt.y);
      stroke.last = pt;
    }
    drawSoon();
  });
  const endStroke = (e) => {
    if (!stroke || (e && e.pointerId !== stroke.id)) return;
    const s = stroke;
    stroke = null;
    if (s.changed.size) {
      const before = new Map(), after = new Map();
      for (const n of s.changed) { before.set(n, s.before.get(n)); after.set(n, parts[n].paint.slice()); }
      undo.push({ before, after, wasDirty: s.wasDirty, isDirty: new Set(dirty) });
      if (undo.length > 60) undo.shift();
      redo = [];
      traceSoon(s.changed, true);
    }
    if (s.full.size) {
      const n = [...s.full][0];
      message(fill(T.full, { part: partName(n), max: PART_INFO[n].maxShapes }), true);
    }
    updateButtons();
  };
  sheet.addEventListener("pointerup", endStroke);
  sheet.addEventListener("pointercancel", endStroke);
  sheet.addEventListener("lostpointercapture", endStroke);
  sheet.addEventListener("pointerleave", () => { pointer = null; drawSoon(); });

  function applyHistory(entry, side, dirtySet) {
    for (const [n, arr] of entry[side]) { const p = parts[n]; p.paint.set(arr); recount(p); refreshLayer(p, palette); }
    dirty = new Set(dirtySet);
    traceSoon(entry[side].keys(), true);
    updateButtons();
  }
  function doUndo() { const e = undo.pop(); if (!e) return; redo.push(e); applyHistory(e, "before", e.wasDirty); }
  function doRedo() { const e = redo.pop(); if (!e) return; undo.push(e); applyHistory(e, "after", e.isDirty); }
  function updateButtons() { $("look-undo").disabled = !undo.length; $("look-redo").disabled = !redo.length; }

  // ---- Status and messages ----
  function summaryOf(name) {
    if (!dirty.has(name) && original[name]) return { summary: partSummary(name, original[name]), over: false };
    return traced[name] || { summary: partSummary(name, []), over: false };
  }
  function updateStatus() {
    const el = $("look-status");
    el.textContent = "";
    if (!focus) return;
    const { summary, over } = summaryOf(focus), p = parts[focus];
    el.append(fill(T.status, { part: partName(focus), colors: p.counts.size, max: summary.maxShapes }));
    const bar = document.createElement("span"), fillBar = document.createElement("span");
    bar.className = "bar";
    fillBar.style.width = Math.min(100, Math.round((summary.drawnPoints / summary.maxDrawnPoints) * 100)) + "%";
    if (over) fillBar.style.background = "#d0342c";
    bar.append(fillBar); el.append(bar);
    if (over && dirty.has(focus)) {
      const o = document.createElement("span"), reason = (traced[focus] || {}).reason;
      o.className = "over"; o.textContent = " " + fill(reason === "area" ? T.tooMuchArea : T.tooMuch, { part: partName(focus) });
      el.append(o);
    }
  }
  function message(text, error = false) {
    const el = $("look-message");
    el.textContent = text;
    el.classList.toggle("error", !!error);
  }

  // ---- Tools ----
  editor.querySelectorAll("[data-tool]").forEach((b) => b.addEventListener("click", () => setTool(b.dataset.tool)));
  function setTool(tool) {
    state.tool = tool;
    editor.querySelectorAll("[data-tool]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tool === tool)));
  }
  const size = $("look-size");
  size.addEventListener("input", () => { state.size = Number(size.value); drawSoon(); });
  const mirror = $("look-mirror");
  mirror.addEventListener("change", () => { state.mirror = mirror.checked; drawSoon(); });
  $("look-undo").addEventListener("click", doUndo);
  $("look-redo").addEventListener("click", doRedo);
  $("look-reset").addEventListener("click", () => { if (hasPaint() && !confirm(T.startOverQuestion)) return; reset(); changed({ base: true }); });

  const swatches = $("look-swatches"), pick = $("look-pick");
  for (const hex of SWATCHES) {
    const b = document.createElement("button");
    b.type = "button"; b.style.setProperty("--c", hex); b.title = hex; b.setAttribute("aria-label", hex);
    b.addEventListener("click", () => setPaintColor(hex, b));
    swatches.append(b);
  }
  pick.addEventListener("input", () => setPaintColor(pick.value, null));
  function setPaintColor(hex, button) {
    state.color = colorNumber(rgbaOf(hex));
    swatches.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
    pick.parentElement.classList.toggle("picked", !button);
    if (state.tool === "eraser") setTool("brush");
  }

  // Cat colors: each one either the base cat's own (shown faded) or the look's.
  const colorRows = [...editor.querySelectorAll(".look-color")];
  function showColors() {
    const lc = legColors(COATS[state.base], null);
    const own = { fur: lc.body, eyes: lc.eyes, whiskers: lc.whiskers, outline: lc.crease, pads: lc.pad };
    for (const row of colorRows) {
      const key = row.dataset.key, input = row.querySelector("input"), set = state.colors[key];
      const none = !set && (key === "nose" || key === "mouth");
      input.value = set ? hexOf([set.r, set.g, set.b]) : own[key] ? hexOf(own[key].map((v, i) => (i < 3 ? v * 255 : v))) : "#e8a0a8";
      row.classList.toggle("auto", !set && !none);
      row.classList.toggle("none", none);
      row.querySelector(".look-color-reset").hidden = !set;
      input.title = set ? input.value : none ? T.none : T.asCat;
    }
  }
  for (const row of colorRows) {
    const key = row.dataset.key, input = row.querySelector("input");
    input.addEventListener("input", () => { state.colors[key] = toColor(rgbaOf(input.value)); showColors(); changed({ base: true }); });
    row.querySelector(".look-color-reset").addEventListener("click", () => { delete state.colors[key]; showColors(); changed({ base: true }); });
  }

  const nameInput = $("look-name");
  nameInput.placeholder = T.defaultName || "";
  nameInput.addEventListener("input", () => { state.name = nameInput.value; saveSoon(); });
  editor.querySelectorAll('input[name="look-base"]').forEach((r) => r.addEventListener("change", () => {
    if (!r.checked) return;
    state.base = r.value; live.coat = COATS[r.value]; showColors(); changed({ base: true });
  }));
  editor.querySelectorAll("[data-pose]").forEach((b) => b.addEventListener("click", () => {
    live.setPose(b.dataset.pose);
    editor.querySelectorAll("[data-pose]").forEach((o) => o.setAttribute("aria-pressed", String(o === b)));
  }));

  document.addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== "range" && e.target.type !== "checkbox") return;
    const mod = e.metaKey || e.ctrlKey, key = e.key.toLowerCase();
    if (mod && key === "z") { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); }
    else if (mod && key === "y") { e.preventDefault(); doRedo(); }
    else if (mod || e.altKey) return;
    else if (key === "b") setTool("brush");
    else if (key === "e") setTool("eraser");
    else if (key === "[" || key === "]") { size.value = String(Number(size.value) + (key === "]" ? 1 : -1)); size.dispatchEvent(new Event("input")); }
  });

  // ---- Files ----
  const hasPaint = () => SHEET_PARTS.some((n) => parts[n].counts.size) || Object.keys(hidden).length > 0
    || !!state.name.trim() || Object.keys(state.colors).length > 0;
  const fileInput = $("look-file");
  $("look-open").addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = "";
    if (!file) return;
    const bytes = file.size > LIMITS.fileBytes ? new Uint8Array(0) : new Uint8Array(await file.arrayBuffer());
    const { look, problems } = readLook(bytes, file.size);
    if (!look) { message([T.openFailed, ...problemLines(problems)].join("\n"), true); return; }
    if (hasPaint() && !confirm(T.openReplace)) return;
    load(look);
    message("");
  });
  function load(look) {
    reset();
    state.name = look.name; nameInput.value = look.name;
    state.base = look.base;
    state.colors = { ...look.colors };
    for (const name of SHEET_PARTS) {
      const shapes = look.parts[name];
      if (!shapes || !shapes.length) continue;
      rasterizeShapes(parts[name], shapes, (c) => colorNumber([c.r, c.g, c.b, c.a]));
      refreshLayer(parts[name], palette);
      original[name] = shapes;
    }
    for (const name of HIDDEN) if (look.parts[name] && look.parts[name].length) hidden[name] = look.parts[name];
    syncControls();
    changed({ base: true });
  }
  $("look-download").addEventListener("click", () => {
    const over = SHEET_PARTS.filter((n) => dirty.has(n) && traced[n] && traced[n].over);
    if (over.length) { message(fill(T.fixFirst, { parts: over.map(partName).join(", ") }), true); return; }
    const look = currentLook();
    const bytes = new TextEncoder().encode(serializeLook(look));
    const check = readLook(bytes);
    if (!check.look) { message(problemLines(check.problems).join("\n"), true); return; }
    const file = (look.name.replace(/[\\/:*?"<>|\u0000-\u001f\p{Cf}]/gu, "").trim() || "look") + ".whiskulook";
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url; a.download = file; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    message(fill(T.saved, { file }));
  });

  // ---- Keeping the work in this browser ----
  const KEY = "whisku-look";
  let saveTimer = 0;
  function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(save, 600); }
  function save() {
    const paint = {};
    for (const name of SHEET_PARTS) if (parts[name].counts.size) paint[name] = runs(parts[name].paint);
    const data = { v: 1, name: state.name, base: state.base, colors: state.colors, palette: palette.slice(1), paint,
                   original, hidden, dirty: [...dirty] };
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) {}
  }
  function restore() {
    let data = null;
    try { data = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) {}
    if (!data || data.v !== 1) return false;
    try {
      state.name = typeof data.name === "string" ? [...data.name].slice(0, 40).join("") : "";
      state.base = COATS[data.base] ? data.base : "black";
      state.colors = data.colors && typeof data.colors === "object" ? data.colors : {};
      palette = [null, ...(data.palette || [])];
      paletteIndex = new Map(palette.slice(1).map((c, i) => [c.join(","), i + 1]));
      for (const [name, text] of Object.entries(data.paint || {})) {
        const p = parts[name];
        if (!p) continue;
        unruns(text, p.paint); recount(p); refreshLayer(p, palette);
      }
      original = data.original || {}; hidden = data.hidden || {}; dirty = new Set(data.dirty || []);
      // Saved work goes through the reader before it's used, so a damaged save can't stop the page.
      const kept = readLook(new TextEncoder().encode(serializeLook({ name: "x", base: state.base, colors: state.colors,
                                                                      parts: { ...original, ...hidden } })));
      if (!kept.look) throw new Error("saved look");
      for (const n of dirty) if (parts[n]) traced[n] = tracePart(parts[n]);
      return true;
    } catch (e) { reset(); return false; }
  }
  const runs = (arr) => { const out = []; for (let i = 0; i < arr.length;) { let j = i; while (j < arr.length && arr[j] === arr[i]) j++; out.push(arr[i], j - i); i = j; } return out.join(","); };
  const unruns = (text, arr) => { const v = text.split(",").map(Number); let i = 0; for (let k2 = 0; k2 + 1 < v.length; k2 += 2) { arr.fill(v[k2], i, Math.min(arr.length, i + v[k2 + 1])); i += v[k2 + 1]; } };

  function reset() {
    const hand = palette[state.color];
    palette = [null]; paletteIndex = new Map();
    state.color = hand ? colorNumber(hand) : 0;
    for (const p of Object.values(parts)) { p.paint.fill(0); recount(p); refreshLayer(p, palette); }
    state.name = ""; state.colors = {};
    original = {}; hidden = {}; dirty = new Set(); traced = {}; undo = []; redo = [];
    nameInput.value = "";
    updateButtons(); showColors(); message("");
  }
  function syncControls() {
    nameInput.value = state.name;
    editor.querySelectorAll('input[name="look-base"]').forEach((r) => { r.checked = r.value === state.base; });
    live.coat = COATS[state.base];
    showColors();
  }

  // ---- Start ----
  restore();
  setPaintColor(SWATCHES[0], swatches.querySelector("button"));
  syncControls();
  updateButtons();
  new ResizeObserver(resizeSheet).observe(sheet);
  resizeSheet();
  changed();
  live.kick();
}
