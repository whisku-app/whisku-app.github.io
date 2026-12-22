// whisku.app/look/: paint a look on a flat sheet of the cat's parts, watch it on the live cat, download the file.
// Nothing leaves the page: there are no network requests here. The work in progress is kept in this browser
// (localStorage "whisku-look"), so a reload doesn't lose it.

import { CatPhysics } from "../cat/physics.js";
import { CHEST_STILL, CHEST_TURN, catOutline, chestTurn, drawCatLayer, legColors } from "../cat/renderer.js";
import { BASE_COLORS, LookPaint } from "../cat/lookpaint.js";
import { PART_INFO, LIMITS, builtinLook, centi, cleanName, doubleArea, partSummary, readLook, serializeLook, problemLines } from "../cat/lookfile.js";
import { FONT } from "../cat/text.js";
import { RES, MID, HC, SEAT, BOUNDS, BODY_TOP, LIFT, SHEET_PARTS, GROW, makeParts, partAt, dab, recount, refreshLayer, rasterizeShapes } from "./sheet.js";
import { CatView } from "./view.js";
import { HeadMap, dabMap } from "./headmap.js";
import { rings, simplify, awareSimplify, colorMasks, colorOrder } from "./trace.js";
import { LiveCat } from "./livecat.js";
import { floatCat } from "./floatcat.js";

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
  const COATS = { black: "classicBlack", siamese: "siamese", shorthair: "shorthair", orangeWhite: "orangeWhite", blank: "classicBlack" };
  // "Blank" is a base cat of its own (base "blank" in the file): Classic black's shape in white, with gray whiskers, leg
  // lines and outline (BASE_COLORS), so there's nothing to paint over and the cat still shows on a white window.
  const HIDDEN = ["back", "leftHindFront", "leftHindBack", "rightHindBack"];   // no pose shows them yet: kept from opened files
  const SWATCHES = ["#F4F1EA", "#1B1B1F", "#C9742F", "#E9BE85", "#A3A6A2", "#55595A", "#5B3F2C", "#F5A3B5"];
  // How far straightened edges may stray, tried in turn: 0.35 to 2 cat points, in paint pixels.
  const TOLERANCES = [0.35, 0.5, 0.7, 1, 1.4, 2].map((t) => t * RES);
  const SPECK = Math.round((RES / 2) ** 2 * 2);   // holes this small (pixels) are filled before tracing

  const rest = new CatPhysics();   // the cat at rest, as the sheet shows it
  const parts = makeParts(catOutline(rest));
  const view = new CatView(parts);   // the cat as the sheet shows it, its head turned by the ball (or the arrow keys)
  // The head's paint laid out flat, under the sheet: painted on directly, its guides from the resting cat.
  const headMap = $("look-map") ? new HeadMap($("look-map"), parts, view, rest) : null;
  let headDirty = true;               // the head's paint picture needs drawing again
  let drag = null;                    // the ball being dragged to turn the head (its pointer and grab offset)
  const sheet = $("look-sheet"), sctx = sheet.getContext("2d");
  const baseBack = document.createElement("canvas"), baseFront = document.createElement("canvas");   // ears; body and strips
  const baseHead = document.createElement("canvas");   // the head, when it's apart (drawn into baseFront)
  const live = new LiveCat($("look-cat"));
  // The live cat floats over the page: dragged by the cat itself, folded away with "–", away while the editor is off screen.
  floatCat({ float: $("look-float"), grab: $("look-float-grab"), partAt: (x, y) => live.partAt(x, y),
             hide: $("look-float-hide"), show: $("look-float-show"), area: editor.querySelector(".look-main") });

  // ---- State ----
  // `start`: the cat picked under "Start from". The Shorthair and the Orange & white are the black cat with paint (their
  // pattern, put on the sheet as paint you can change), so then `base`, the file's base cat, is "black".
  const state = { name: "", base: "blank", start: "blank", colors: {}, tool: "brush", size: 6, mirror: false, color: 0 };
  let palette = [null], paletteIndex = new Map();   // paint number → [r, g, b, a] (0–255)
  let original = {};    // part → shapes from an opened file, used until that part is painted on
  let hidden = {};      // HIDDEN parts from an opened file
  let dirty = new Set();
  let traced = {};      // part → { shapes, summary, over }
  let undo = [], redo = [];
  let focus = null, pointer = null, stroke = null;
  let retraceHead = false;   // what no turn shows became known during a stroke: the head is traced again when it ends
  let shownPart = "head";    // the part the budgets show: the one under the pointer, else the last one

  const rgbaOf = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16), 255];
  const hexOf = (c) => "#" + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
  const toColor = (c) => ({ r: c[0], g: c[1], b: c[2], a: c[3] });
  const sameColor = (c, hex) => !!c && c.a === 255 && hexOf([c.r, c.g, c.b]) === hex.toLowerCase();
  function colorNumber(c) {
    const key = c.join(",");
    let i = paletteIndex.get(key);
    if (i) return i;
    // Paint is 16-bit. A file holds at most about 700 shapes (the points limits), so opening one never compacts midway.
    if (palette.length >= 65535) compactPalette();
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
  const baseLook = () => new LookPaint({ base: state.base, colors: {}, parts: {} });   // the base cat's own colors

  function changed({ base: baseToo = false } = {}) {
    headDirty = true;
    if (baseToo) { renderBase(); if (headMap) headMap.baseDirty = true; }
    live.look = new LookPaint(currentLook());
    updateStatus(); drawSoon(); saveSoon();
  }

  // ---- Paint → shapes ----
  // Tried in turn until the part fits: the widest-spread color drawn first (a patch inside another color then needs no
  // hole), or the color with the most paint first; each with straighter and straighter edges.
  function tracePart(p) {
    if (!p.counts.size) return { shapes: [], summary: partSummary(p.name, []), over: false };
    let best = null, tried = "";
    for (const order of ["spread", "amount"]) {
      // Often both orders put the colors the same way round, and then give the same masks: tried once.
      const key = colorOrder(p.paint, p.traceInside || p.inside, p.w, order).join();
      if (key === tried) continue;
      tried = key;
      // The rings don't depend on how far they're straightened: found once, straightened for each tolerance.
      const inside = p.traceInside || p.inside;
      const masks = colorMasks(p.paint, inside, p.traceGrow || p.growInto, p.w, p.h, GROW, order, SPECK);
      // On the head, a leg or the tail painted all over, the first color is one fill of the whole grid, the others drawn
      // on it: the part's own outline, counted as 4 points (docs/look-format.md, "A whole part").
      const whole = PART_INFO[p.name].cutsEveryEdge && masks.length > 0 && inside.every((v, i) => !v || p.paint[i]);
      const found = masks.map(({ color, mask }, k) => {
        // On the head, where a pixel's color doesn't matter: no turn shows it (once that's known), or an opaque color
        // drawn later covers it, or it's off the head. Edges may be straightened across those (awareSimplify), and a
        // first color that shows wherever anything does is the whole head.
        const care = p.name === "head" ? careOf(p, color, k, masks) : null;
        const all = care && k === 0 && !care.some((v) => v === -1);
        return { color, mask, care, rings: k === 0 && (whole || all) ? null : rings(mask, p.w, p.h) };
      });
      for (const tolerance of TOLERANCES) {
        const shapes = [];
        for (const { color, mask, care, rings: edges } of found) {
          if (!edges) { shapes.push({ fill: toColor(palette[color]), smooth: false, points: [[0, 0], [100, 0], [100, 100], [0, 100]], holes: [] }); continue; }
          const list = [];
          for (const ring of edges) {
            const points = toGrid(p, care ? awareSimplify(ring, tolerance, mask, care, p.w, p.h) : simplify(ring, tolerance));
            if (points) list.push(points);
          }
          if (list.length) shapes.push({ fill: toColor(palette[color]), smooth: false, points: list[0], holes: list.slice(1) });
        }
        const summary = partSummary(p.name, shapes);
        const result = { shapes, summary, over: !summary.fits };
        if (summary.fits) return result;
        if (!best || overBy(result.summary) < overBy(best.summary)) best = result;
      }
    }
    return best;
  }
  // For one color of the head (drawn k-th of `masks`): 1 where it must show, -1 where something else must (another
  // color, or bare fur), 0 where it doesn't matter (see tracePart).
  function careOf(p, color, k, masks) {
    const ever = headMap && headMap.ever, later = new Set(masks.slice(k + 1).map((m) => m.color).filter((c) => palette[c][3] === 255));
    const care = new Int8Array(p.paint.length);
    for (let i = 0; i < care.length; i++) {
      if (!p.inside[i] || (ever && !ever[i])) continue;
      const c = p.paint[i];
      if (later.has(c)) continue;
      care[i] = c === color ? 1 : -1;
    }
    return care;
  }
  const overBy = (s) => Math.max(0, s.drawnPoints / s.maxDrawnPoints - 1) + Math.max(0, s.doubleArea / (s.maxArea * 20000) - 1)
    + (s.length !== null ? Math.max(0, s.length / s.maxLength - 1) : 0);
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
    // A part already over its limit is traced again only when the stroke ends (tracing it is the slow case).
    const run = () => {
      clearTimeout(traceTimer); traceTimer = 0;
      for (const n of [...pendingTrace]) {
        if (!now && stroke && traced[n] && traced[n].over) continue;
        traced[n] = tracePart(parts[n]); pendingTrace.delete(n);
      }
      changed();
    };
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
    placeNote();
  }
  const place = (ctx) => ctx.setTransform(k, 0, 0, k, -BOUNDS.x * k, -BOUNDS.y * k);
  const css = (c, a) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a === undefined ? c[3] : a})`;

  // The base cat under the paint, as the sheet shows it (head turned): its ears behind, its body (with the head), and
  // the legs and tail in their own colors. The parts are apart: the head LIFT higher, the ears higher again, and the body below cut
  // straight across where its paint stops, showing behind the head the body without the head's own marks.
  function renderBase() {
    for (const c of [baseBack, baseFront, baseHead]) { c.width = sheet.width; c.height = sheet.height; }
    const look = colorsLook(), coat = COATS[state.base], back = baseBack.getContext("2d"), ctx = baseFront.getContext("2d");
    place(back); back.translate(0, -view.lift - view.earLift); drawCatLayer(back, view.cat, coat, look, "ears");
    place(ctx);
    ctx.save(); ctx.beginPath(); ctx.rect(0, BODY_TOP, 400, 400); ctx.clip();
    drawCatLayer(ctx, view.cat, coat, look, "body");
    ctx.clip(view.coverOnBody); drawCatLayer(ctx, view.cat, coat, look, "bodyNoHead");
    ctx.restore();
    // The head: the cat where the head covers it, and everything above the body's top.
    const h = baseHead.getContext("2d");
    place(h); h.translate(0, -LIFT); drawCatLayer(h, view.cat, coat, look, "body");
    h.beginPath(); h.rect(0, BODY_TOP, 400, 400); h.clip();
    const notHead = new Path2D(); notHead.rect(0, 0, 400, 400); notHead.addPath(view.coverOnBody);
    h.globalCompositeOperation = "destination-out"; h.fill(notHead, "evenodd");
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(baseHead, 0, 0); place(ctx);
    const lc = legColors(coat, look);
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

  // The chest turns a little with the head (renderer.js chestTurn), as on the cat: the body's paint shows this much aside
  // at sheet height y, and the brush paints it where it shows.
  const bellyShift = (y) => view.hy * CHEST_TURN * chestTurn(y - SEAT.y);
  // The body's paint, moved aside as it shows: in bands two screen pixels tall, each cut on whole pixels (so no seam
  // shows between them) and moved by its own amount; below the hips, where nothing moves, in one piece.
  function drawBelly(ctx) {
    const p = parts.belly, b = p.box;
    if (!view.hy) { ctx.drawImage(p.layer, b.x, b.y, p.w / RES, p.h / RES); return; }
    const row = (y) => (y - BOUNDS.y) * k, atRow = (r) => BOUNDS.y + r / k;   // sheet height ↔ screen pixel row
    const still = Math.ceil(row(SEAT.y + CHEST_STILL));   // from this row down, the paint doesn't move
    const band = (r0, r1, dx) => {
      const y0 = atRow(r0), y1 = atRow(r1);
      const s0 = Math.max(0, Math.floor((y0 - b.y) * RES) - 2), s1 = Math.min(p.h, Math.ceil((y1 - b.y) * RES) + 2);
      if (s1 <= s0) return;
      ctx.save(); ctx.beginPath(); ctx.rect(b.x - 20, y0, b.w + 40, y1 - y0); ctx.clip();
      ctx.drawImage(p.layer, 0, s0, p.w, s1 - s0, b.x + dx, b.y + s0 / RES, p.w / RES, (s1 - s0) / RES);
      ctx.restore();
    };
    for (let r = Math.floor(row(b.y)); r < still; r += 2) band(r, Math.min(r + 2, still), bellyShift(atRow(r + 1)));
    band(still, Math.ceil(row(b.y + b.h)) + 1, 0);
  }

  let drawQueued = false;
  function drawSoon() { if (!drawQueued) { drawQueued = true; requestAnimationFrame(() => { drawQueued = false; draw(); }); } }
  function draw() {
    const ctx = sctx, coat = COATS[state.base], look = colorsLook();
    if (headDirty) { view.renderHead(palette, !!drag); headDirty = false; }   // quicker while the ball is dragged
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, sheet.width, sheet.height);
    ctx.drawImage(baseBack, 0, 0);
    place(ctx);
    ctx.imageSmoothingEnabled = true;   // paint pixels drawn smooth, so brush edges don't look like stairs
    ctx.imageSmoothingQuality = "high";
    // The ears' paint, moved with the head (behind the head, like the ears).
    for (const name of ["leftEar", "rightEar"]) {
      const p = parts[name], e = view.ears[name].toView;
      if (!p.counts.size) continue;
      ctx.save(); ctx.clip(view.ears[name].outline); ctx.transform(e.a, e.b, e.c, e.d, e.e, e.f);
      ctx.drawImage(p.layer, p.box.x, p.box.y, p.w / RES, p.h / RES); ctx.restore();
    }
    // The part of each ear the head covers is shown lighter inside a dashed line, like the body's.
    for (const name of ["leftEar", "rightEar"]) {
      const e = view.ears[name];
      ctx.save(); ctx.clip(e.outline); ctx.clip(e.covered);
      ctx.fillStyle = "rgba(255,255,255,0.45)"; ctx.fillRect(BOUNDS.x, BOUNDS.y, BOUNDS.w, BOUNDS.h);
      ctx.setLineDash([2, 1.6]); ctx.lineWidth = 0.6; ctx.strokeStyle = "rgba(22,22,24,0.45)"; ctx.stroke(e.covered);
      ctx.restore();
      ctx.save(); ctx.lineWidth = 0.6; ctx.strokeStyle = "rgba(22,22,24,0.35)"; ctx.stroke(e.outline); ctx.restore();
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(baseFront, 0, 0); place(ctx);
    // The body's paint, all of it (the head is apart), the part behind the head shown lighter inside a dashed line. Then the
    // legs' and tail's.
    if (parts.belly.counts.size) {
      ctx.save(); bodyClip(ctx);
      drawBelly(ctx); ctx.restore();
    }
    {
      ctx.save(); bodyClip(ctx); ctx.clip(view.coverOnBody);
      ctx.fillStyle = "rgba(255,255,255,0.45)"; ctx.fillRect(100, BODY_TOP, 170, 60);
      ctx.restore();
      ctx.save(); bodyClip(ctx);
      ctx.setLineDash([2, 1.6]); ctx.lineWidth = 0.6; ctx.strokeStyle = "rgba(22,22,24,0.45)"; ctx.stroke(view.coverOnBody);
      ctx.restore();
    }
    for (const name of SHEET_PARTS) {
      const p = parts[name];
      if (p.kind !== "bending" || !p.counts.size) continue;
      ctx.save(); p.clip(ctx); ctx.drawImage(p.layer, p.box.x, p.box.y, p.w / RES, p.h / RES); ctx.restore();
    }
    // The head's paint, on its turned ball.
    if (parts.head.counts.size) {
      const b = view.headBox();
      ctx.save(); ctx.clip(view.outline); ctx.drawImage(view.headLayer, b.x, b.y, b.w, b.h); ctx.restore();
    }
    ctx.imageSmoothingEnabled = true;
    ctx.save(); ctx.translate(0, -view.lift); drawCatLayer(ctx, view.cat, coat, look, "face"); ctx.restore();
    drawLegMarks(ctx, legColors(coat, look));
    // Outlines and labels.
    ctx.lineWidth = 0.6; ctx.strokeStyle = "rgba(22,22,24,0.35)";
    for (const name of SHEET_PARTS) if (parts[name].kind === "bending") ctx.stroke(parts[name].outline);
    // The head's edge: the outline above the body's top and where the head covers it, and the cover's own edge below.
    const top = BODY_TOP - LIFT, above = new Path2D(), below = new Path2D();
    above.rect(0, 0, 400, top); below.rect(0, top, 400, 400);
    ctx.save(); ctx.clip(above); ctx.stroke(view.outline); ctx.restore();
    ctx.save(); ctx.clip(below); ctx.clip(view.cover); ctx.stroke(view.outline); ctx.restore();
    ctx.save(); ctx.clip(below); ctx.clip(view.outline); ctx.stroke(view.cover); ctx.restore();
    // The body's: its outline from its top down, and the straight top.
    ctx.save(); ctx.beginPath(); ctx.rect(0, BODY_TOP, 400, 400); ctx.clip(); ctx.stroke(view.restOutline); ctx.restore();
    ctx.save(); ctx.clip(view.restOutline); ctx.beginPath(); ctx.moveTo(0, BODY_TOP); ctx.lineTo(400, BODY_TOP); ctx.stroke(); ctx.restore();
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
      const over = dirty.has(name) && t && t.over;
      if (!over && name !== focus) continue;
      ctx.save();
      ctx.lineWidth = over ? 2.4 : 1.4;
      ctx.strokeStyle = over ? "#d0342c" : "rgba(31,111,174,0.55)";
      if (name === "head") { ctx.clip(view.outline); ctx.stroke(view.cover); }
      else if (name.endsWith("Ear")) ctx.stroke(view.ears[name].outline);
      else { parts[name].clip(ctx); ctx.stroke(parts[name].outline); }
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
      const m = state.mirror && mirrorPoint(pointer.x, pointer.y);
      if (m && Math.hypot(m.x - pointer.x, m.y - pointer.y) > r * 0.5) {
        ctx.setLineDash([1.5, 1.5]); ctx.strokeStyle = "rgba(22,22,24,0.6)";
        ctx.beginPath(); ctx.arc(m.x, m.y, r, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    // The brush on the head map: the same spot on the sheet's head, dashed, when this turn shows it.
    const spot = headMap && headMap.pointer && view.headPoint(...HeadMap.grid(headMap.pointer));
    if (spot && view.inCat(spot.x, spot.y)) {
      const r = state.size / 2;
      ctx.setLineDash([1.5, 1.5]); ctx.lineWidth = 0.6;
      ctx.strokeStyle = "rgba(22,22,24,0.9)"; ctx.beginPath(); ctx.arc(spot.x, spot.y, r, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = "rgba(255,255,255,0.9)"; ctx.beginPath(); ctx.arc(spot.x, spot.y, r + 0.6, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
    if (headMap) drawMap();
  }
  // The map's base picture (its outline left out: on the map it would be a line across the head), then the map.
  function drawMap() {
    if (headMap.baseDirty) {
      const look = new LookPaint({ base: state.base, colors: { ...state.colors, bodyOutline: { r: 0, g: 0, b: 0, a: 0 } }, parts: {} });
      headMap.updateBase(COATS[state.base], look, legColors(COATS[state.base], colorsLook()).body);
    }
    headMap.draw(state.size, state.mirror, !!drag || !!stroke);   // quicker while the ball is dragged or a stroke is painted
  }

  // Where the body's paint shows: below the middle of the head, inside the cat's outline as it is now (the part near
  // the neck moves with the head, over the body's strip).
  function bodyClip(ctx) { ctx.beginPath(); ctx.rect(0, BODY_TOP, 400, 400); ctx.clip(); ctx.clip(view.bodyOutline); }

  // The part under a sheet point: the head (as seen), an ear (as seen), or a part laid on the sheet.
  function pickPart(x, y) {
    if (view.pickHead(x, y)) return parts.head;
    const e = view.pickEar(x, y);
    if (e) return parts[e.name];
    if (partAt(parts, x - bellyShift(y), y) === parts.belly) return parts.belly;   // the body's paint, as it shows
    const p = partAt(parts, x, y);
    return p === parts.belly ? null : p;
  }
  // Where Mirror paints for a sheet point, if anywhere: the other side of the face, the other ear, or the sheet flipped.
  function mirrorPoint(x, y) {
    const g = view.pickHead(x, y);
    if (g) return view.headPoint(100 - g[0], g[1]);
    const e = view.pickEar(x, y);
    if (e) return view.ears[e.name === "leftEar" ? "rightEar" : "leftEar"].toView.transformPoint({ x: 2 * MID - e.rest.x, y: e.rest.y });
    const p = pickPart(x, y);
    if (p === parts.belly) return { x: 2 * MID - x + 2 * bellyShift(y), y };   // mirrored where it rests, then moved aside
    return p && p.name !== "tail" ? { x: 2 * MID - x, y } : null;
  }

  // ---- Painting ----
  const toSheet = (e) => {
    const rect = sheet.getBoundingClientRect();
    return { x: BOUNDS.x + ((e.clientX - rect.left) / rect.width) * BOUNDS.w, y: BOUNDS.y + ((e.clientY - rect.top) / rect.height) * BOUNDS.h };
  };
  const maxColors = () => Infinity;   // any number of colors: past the suggested number the status line says so
  const NOT_BELLY = new Set(["belly"]), NOT_BELLY_TAIL = new Set(["belly", "tail"]), ONLY_BELLY = new Set(SHEET_PARTS.filter((n) => n !== "belly"));
  function paintAt(x, y) {
    const r = state.size / 2, color = state.tool === "eraser" ? 0 : state.color, s = bellyShift(y);   // the body's paint shows s aside
    for (const name of SHEET_PARTS) {   // remember a part's paint before its first change in this stroke
      const p = parts[name];
      if (stroke.before.has(name)) continue;
      const near = (px, py) => px + r >= p.box.x && px - r <= p.box.x + p.box.w && py + r >= p.box.y && py - r <= p.box.y + p.box.h;
      if (p.throughView || near(x, y) || near(x - s, y) || (state.mirror && (near(2 * MID - x, y) || near(2 * MID - x + s, y)))) stroke.before.set(name, p.paint.slice());
    }
    // Mirror paints exactly the mirror image of what the brush paints. The body's paint is painted where it rests, each pixel where it shows under
    // the brush: its row's shift back (the rows of a big brush shift by different amounts, so the circle is padded).
    const onBelly = (p, sx, sy) => (sx + bellyShift(sy) - x) ** 2 + (sy - y) ** 2 <= r * r;
    const pad = Math.abs(view.hy) * CHEST_TURN * 0.02 * r + 0.25;   // chestTurn changes at most 0.02 a unit
    const results = [dab(parts, x, y, r, color, maxColors, NOT_BELLY), dab(parts, x - s, y, r + pad, color, maxColors, ONLY_BELLY, onBelly)];
    if (state.mirror) {
      results.push(dab(parts, 2 * MID - x, y, r, color, maxColors, NOT_BELLY_TAIL),
                   dab(parts, 2 * MID - x + s, y, r + pad, color, maxColors, ONLY_BELLY, (p, sx, sy) => onBelly(p, 2 * MID - sx, sy)));
    }
    const head = view.dabHead(x, y, r, color, maxColors, state.mirror), ears = view.dabEars(x, y, r, color, maxColors, state.mirror);
    results.push({ changed: head.changed ? ["head"] : [] }, ears);
    const touched = new Set();
    for (const { changed: c } of results) for (const n of c) touched.add(n);
    for (const n of touched) { dirty.add(n); stroke.changed.add(n); refreshLayer(parts[n], palette); }
    if (touched.has("head")) headDirty = true;
    if (touched.size) { traceSoon(touched); drawSoon(); }
  }
  // One finger (or pen, or mouse) paints at a time: others are ignored until it lifts.
  sheet.addEventListener("pointerdown", (e) => {
    if (stroke || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.preventDefault();
    sheet.setPointerCapture(e.pointerId);
    stroke = { id: e.pointerId, before: new Map(), changed: new Set(), wasDirty: new Set(dirty), last: toSheet(e) };
    message("");
    paintAt(stroke.last.x, stroke.last.y);
  });
  sheet.addEventListener("pointermove", (e) => {
    const pt = toSheet(e);
    pointer = pt;
    if (headMap) { const g = view.pickHead(pt.x, pt.y); headMap.spot = g ? HeadMap.point(g[0], g[1]) : null; }
    const under = pickPart(pt.x, pt.y);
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
    if (retraceHead) {
      retraceHead = false;
      if (dirty.has("head") && !s.changed.has("head")) traceSoon(["head"], true);
    }
    if (s.changed.size) {
      const before = new Map(), after = new Map();
      for (const n of s.changed) { before.set(n, s.before.get(n)); after.set(n, parts[n].paint.slice()); }
      undo.push({ before, after, wasDirty: s.wasDirty, isDirty: new Set(dirty) });
      if (undo.length > 60) undo.shift();
      redo = [];
      traceSoon(s.changed, true);
    }
    updateButtons();
  };
  sheet.addEventListener("pointerup", endStroke);
  sheet.addEventListener("pointercancel", endStroke);
  sheet.addEventListener("lostpointercapture", endStroke);
  sheet.addEventListener("pointerleave", () => { pointer = null; if (headMap) headMap.spot = null; drawSoon(); });

  // On the head map: the brush paints the head's map itself (one stroke, one undo, as on the sheet).
  function paintMapAt(x, y) {
    const p = parts.head, color = state.tool === "eraser" ? 0 : state.color;
    if (!stroke.before.has("head")) stroke.before.set("head", p.paint.slice());
    if (!dabMap(p, x, y, state.size / 2, color, state.mirror, headMap.ever)) return;
    dirty.add("head"); stroke.changed.add("head"); refreshLayer(p, palette);
    headDirty = true; traceSoon(["head"]); drawSoon();
  }
  if (headMap) {
    const map = headMap.canvas;
    map.addEventListener("pointerdown", (e) => {
      if (stroke || (e.pointerType === "mouse" && e.button !== 0)) return;
      e.preventDefault();
      map.setPointerCapture(e.pointerId);
      const pt = headMap.toMap(e);
      stroke = { id: e.pointerId, before: new Map(), changed: new Set(), wasDirty: new Set(dirty), last: pt };
      headMap.pointer = pt;
      message("");
      paintMapAt(pt.x, pt.y);
    });
    map.addEventListener("pointermove", (e) => {
      const pt = headMap.toMap(e);
      headMap.pointer = pt;
      if (focus !== "head") { focus = "head"; updateStatus(); }
      if (stroke && e.pointerId === stroke.id) {
        const d = Math.hypot(pt.x - stroke.last.x, pt.y - stroke.last.y), step = Math.max(0.5, state.size / 4);
        for (let s = step; s < d; s += step) paintMapAt(stroke.last.x + ((pt.x - stroke.last.x) * s) / d, stroke.last.y + ((pt.y - stroke.last.y) * s) / d);
        paintMapAt(pt.x, pt.y);
        stroke.last = pt;
      }
      drawSoon();
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) map.addEventListener(type, endStroke);
    map.addEventListener("pointerleave", () => { headMap.pointer = null; drawSoon(); });
    // Once what no turn shows is known, an edited head is traced again (its edges may straighten across that part).
    headMap.onReady = () => {
      if (stroke) { retraceHead = true; drawSoon(); return; }
      if (dirty.has("head")) traceSoon(["head"], true); else drawSoon();
    };
    new ResizeObserver(() => { headMap.resize(); drawSoon(); }).observe(map);
  }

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
    if (!dirty.has(name) && original[name]) { const summary = partSummary(name, original[name]); return { summary, over: !summary.fits }; }
    return traced[name] || { summary: partSummary(name, []), over: false };
  }
  // The part under the pointer: its colors and points beside the head buttons, and a note floating over the sheet when
  // it's too full or has many colors.
  function updateStatus() {
    const count = $("look-count"), el = $("look-status");
    el.textContent = "";
    if (focus) shownPart = focus;
    const name = shownPart, { summary, over } = summaryOf(name), colors = parts[name].counts.size;
    count.replaceChildren(...budgetRows(name, summary, colors));
    // Going over a budget never stops anything: a note says the cat may stutter (the apps load the look anyway).
    if (over) {
      const o = document.createElement("span");
      o.className = "over"; o.textContent = fill(T.overBudget, { part: partName(name) });
      el.append(o);
    } else if (colors > PART_INFO[name].suggestedShapes) {   // no limit, but each color costs a little drawing time
      const note = document.createElement("span");
      note.className = "many"; note.textContent = T.manyColors;
      el.append(note);
    }
    el.hidden = !el.childNodes.length;
    placeNote();
    const mapCount = $("look-map-count");
    if (mapCount) {
      const { summary, over } = summaryOf("head");
      mapCount.replaceChildren(detailBar(summary, over && dirty.has("head")));
      mapCount.classList.toggle("over", over && dirty.has("head"));
    }
  }
  // A part's budgets, top left of the sheet: its shapes (colors; only a suggestion), points and, on the head, outline,
  // each a short bar (gray, amber from 80%, red when over) with its numbers.
  function budgetRows(name, summary, colors) {
    const title = document.createElement("div");
    title.className = "budget-title"; title.textContent = fill(T.budgetsOf, { part: partName(name) });
    const rows = [[T.budgetShapes, colors, summary.suggestedShapes, true], [T.budgetPoints, summary.drawnPoints, summary.maxDrawnPoints]];
    if (summary.length !== null) rows.push([T.budgetOutline, summary.length, summary.maxLength]);
    // The painted area has a budget too, shown once it's nearly used (so a note about it always has its row).
    // (Its share from the exact area; the number shown rounded up when it's over, so it never reads as just full.)
    const areaShare = summary.doubleArea / (summary.maxArea * 20000);
    if (areaShare >= 0.8) rows.push([T.budgetArea, (areaShare > 1 ? Math.ceil : Math.round)(summary.doubleArea / 20000), summary.maxArea, false, areaShare]);
    return [title, ...rows.map(([label, n, max, onlySuggested, exact]) => {
      const row = document.createElement("div"), l = document.createElement("span"), bar = document.createElement("span"), f = document.createElement("i");
      const num = document.createElement("span"), share = exact ?? n / max;
      row.className = "budget" + (share > 1 && !onlySuggested ? " over" : share >= 0.8 ? " near" : "");
      l.textContent = label; bar.className = "budget-bar"; f.style.width = `${Math.min(100, share * 100)}%`; bar.append(f);
      num.className = "budget-num"; num.textContent = `${n.toLocaleString(document.documentElement.lang || "en")} / ${max.toLocaleString(document.documentElement.lang || "en")}`;
      row.append(l, bar, num);
      return row;
    })];
  }
  // How full the head is, as a short bar ("Detail") on its map: the fuller of its points and outline budgets. The
  // numbers show on hover (and are what a screen reader says).
  function detailBar(summary, over) {
    const share = Math.max(summary.drawnPoints / summary.maxDrawnPoints, summary.length !== null ? summary.length / summary.maxLength : 0);
    const numbers = fill(T.points, { count: summary.drawnPoints, max: summary.maxDrawnPoints })
      + (summary.length !== null ? ` · ${T.budgetOutline} ${summary.length} / ${summary.maxLength}` : "");
    const el = document.createElement("span"), bar = document.createElement("span"), fillEl = document.createElement("i");
    el.className = "detail" + (over || share > 1 ? " over" : share >= 0.8 ? " near" : "");
    el.title = numbers; el.setAttribute("role", "img"); el.setAttribute("aria-label", `${T.detail}: ${numbers}`);
    bar.className = "detail-bar"; fillEl.style.width = `${Math.min(100, share * 100)}%`;
    bar.append(fillEl);
    const label = document.createElement("span"); label.textContent = T.detail; label.setAttribute("aria-hidden", "true");
    el.append(label, bar);
    return el;
  }
  // The note floats over the sheet's empty top corner: its top just under the count (which may run on over the sheet's
  // top), its left edge 102 px right of the cat's middle (clear of the right ear; less on a narrow sheet, to leave it
  // room). Where that would cover the ball, or on any sheet under 380 px (a phone: there it would reach over the right
  // ear), it goes under the sheet instead, across its width: the sheet itself never moves, only what is below it.
  function placeNote() {
    const el = $("look-status"), box = $("look-count"), row = box.parentElement;
    // The budgets: top left, in the strip above the cat (a narrow sheet: above it, centered); the note beside them.
    const narrow = sheet.getBoundingClientRect().width < 420;
    box.classList.toggle("flow", narrow); row.classList.toggle("flow", narrow);
    if (el.hidden) return;
    el.classList.remove("below");
    el.style.top = el.style.left = el.style.right = "";
    const below = () => { el.classList.add("below"); el.style.top = el.style.left = el.style.right = ""; };
    if (narrow) return below();
    const ref = el.offsetParent || el.parentElement, area = ref.getBoundingClientRect(), b = box.getBoundingClientRect();
    el.style.top = `${b.top - area.top}px`;
    el.style.left = `${b.right - area.left + 10}px`;
    el.style.right = "12px";
    // Too tall for the strip (it would cover the ears), or over the ball: under the sheet instead.
    const n = el.getBoundingClientRect(), c = $("look-turn-ball").parentElement.getBoundingClientRect();
    if (n.bottom > row.getBoundingClientRect().bottom + 2 || (n.bottom > c.top && n.top < c.bottom && n.right > c.left && n.left < c.right)) below();
  }
  function message(text, error = false) {
    const el = $("look-message");
    el.textContent = text;
    el.classList.toggle("error", !!error);
  }
  // A file that can't be opened: its problems, with a button that copies them (to send back to the AI that made it).
  function showProblems(el, problems) {
    const lines = problemLines(problems);
    el.textContent = [T.openFailed, ...lines].join("\n") + "\n";
    el.classList.add("error");
    const copy = document.createElement("button");
    copy.type = "button"; copy.className = "look-ai-link copy-problems"; copy.textContent = T.copyProblems;
    copy.addEventListener("click", () => copyText(lines.join("\n"), copy, T.problemsCopied));
    el.append(copy);
  }
  // Copies text; the button says so for a moment. Without the clipboard API, a hidden text box is copied instead.
  async function copyText(text, button, done) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (e) {
      const box = document.createElement("textarea");
      box.value = text; box.setAttribute("readonly", ""); box.style.position = "fixed"; box.style.opacity = "0";
      document.body.append(box); box.select();
      try { ok = document.execCommand("copy"); } catch (e2) {}
      box.remove();
    }
    if (!ok || !button) return;
    const was = button.textContent;
    button.textContent = done || T.copied;
    setTimeout(() => { button.textContent = was; }, 1800);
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
  $("look-reset").addEventListener("click", () => {
    if (hasPaint() && !confirm(T.startOverQuestion)) return;
    reset();
    // Started from the Shorthair or the Orange & white: back to its pattern.
    if (builtinLook(state.start)) load({ name: "", base: state.start, colors: {}, parts: {} });
    changed({ base: true });
  });

  const swatches = $("look-swatches"), pick = $("look-pick"), other = $("look-other");
  for (const hex of SWATCHES) {
    const b = document.createElement("button");
    b.type = "button"; b.style.setProperty("--c", hex); b.title = hex; b.setAttribute("aria-label", hex);
    b.addEventListener("click", () => setPaintColor(hex, b));
    swatches.append(b);
  }
  // "Other…": the circle paints in the color last picked in the palette; the word opens the palette to pick another.
  const showOther = () => { other.style.setProperty("--c", pick.value); other.title = pick.value; other.setAttribute("aria-label", pick.value); };
  other.addEventListener("click", () => setPaintColor(pick.value, other));
  $("look-other-open").addEventListener("click", () => { try { pick.showPicker(); } catch (e) { pick.click(); } });
  pick.addEventListener("input", () => { showOther(); setPaintColor(pick.value, other); });
  showOther();
  function setPaintColor(hex, button) {
    state.color = colorNumber(rgbaOf(hex));
    for (const b of [...swatches.querySelectorAll("button"), other]) b.setAttribute("aria-pressed", String(b === button));
    if (state.tool === "eraser") setTool("brush");
  }

  // Cat colors: each one either the base cat's own (shown faded) or the look's. The nose, the mouth and the outline
  // aren't on the cat until added: one click on their "+" puts them on in a starting color, × takes them off again.
  const colorRows = [...editor.querySelectorAll(".look-color")];
  const OPTIONAL = new Set(["nose", "mouth", "bodyOutline"]);
  function startColor(key) {
    if (key === "nose") return rgbaOf("#E8A0A8");
    if (key === "bodyOutline") return rgbaOf(BASE_COLORS.blank.bodyOutline);   // Blank's own gray
    const w = state.colors.whiskers;   // the mouth: the whiskers' color, made to show on the cat's fur
    return w ? [w.r, w.g, w.b, 255] : [...legColors(COATS[state.base], baseLook()).whiskers.slice(0, 3).map((v) => Math.round(v * 255)), 255];
  }
  function showColors() {
    const lc = legColors(COATS[state.base], baseLook()), baseOwn = BASE_COLORS[state.base] || {};
    const own = { fur: lc.body, eyes: lc.eyes, whiskers: lc.whiskers, outline: lc.crease, pads: lc.pad };
    for (const row of colorRows) {
      const key = row.dataset.key, input = row.querySelector("input"), set = state.colors[key];
      const none = !set && OPTIONAL.has(key) && !baseOwn[key];
      input.value = set ? hexOf([set.r, set.g, set.b]) : baseOwn[key] ? baseOwn[key].toLowerCase()
        : own[key] ? hexOf(own[key].map((v, i) => (i < 3 ? v * 255 : v))) : hexOf(startColor(key));
      row.classList.toggle("auto", !set && !none);
      row.classList.toggle("none", none);
      row.querySelector(".look-color-reset").hidden = !set;
      const add = row.querySelector(".look-color-add");
      if (add) add.hidden = !none;
      input.title = set ? input.value : T.asCat;
    }
  }
  for (const row of colorRows) {
    const key = row.dataset.key, input = row.querySelector("input"), add = row.querySelector(".look-color-add");
    input.addEventListener("input", () => { state.colors[key] = toColor(rgbaOf(input.value)); showColors(); changed({ base: true }); });
    row.querySelector(".look-color-reset").addEventListener("click", () => { delete state.colors[key]; showColors(); changed({ base: true }); });
    // While off, a click on the "+" or the name adds the part (rather than opening the hidden color picker).
    if (!add) continue;
    const addPart = () => {
      const hadFocus = document.activeElement === add;   // keep the keyboard on this row
      state.colors[key] = toColor(startColor(key)); showColors(); changed({ base: true });
      if (hadFocus) input.focus();
    };
    add.addEventListener("click", addPart);
    row.querySelector("label").addEventListener("click", (e) => {
      if (!row.classList.contains("none")) return;
      e.preventDefault();
      addPart();
    });
  }

  const nameInput = $("look-name");
  nameInput.placeholder = T.defaultName || "";
  nameInput.addEventListener("input", () => { state.name = nameInput.value; saveSoon(); });
  // Every cat starts a new canvas: the Shorthair and the Orange & white with their pattern as paint, the others empty.
  // It asks first only if the paint was changed since the last start (or file opened): a part painted on (`dirty`,
  // kept right by undo and redo, and saved with the page) that still has paint. A pattern or a file as it came can be
  // had again just by choosing it. The name stays, and so do the colors set by hand (not the last pattern's).
  editor.querySelectorAll('input[name="look-base"]').forEach((r) => r.addEventListener("change", () => {
    if (!r.checked) return;
    const pattern = builtinLook(r.value);
    const edited = [...dirty].some((n) => parts[n] && parts[n].counts.size);
    if (edited && !confirm(pattern ? T.patternReplace : T.startFromCat)) { syncControls(); return; }
    const before = builtinLook(state.start), own = {};
    for (const [key, c] of Object.entries(state.colors)) {
      const p = before && before.colors[key];
      if (!(p && p.r === c.r && p.g === c.g && p.b === c.b && p.a === c.a)) own[key] = c;
    }
    load({ name: state.name, base: r.value, colors: {}, parts: {} });   // the pattern, if any, goes on as paint
    // The colors the pattern doesn't set (nose, mouth, eyes, outline) stay as they were.
    for (const [key, c] of Object.entries(own)) if (!(key in state.colors)) state.colors[key] = c;
    live.coat = COATS[state.base]; showColors(); changed({ base: true });
  }));
  // The poses: buttons, and on a phone the same in a menu (made from the buttons, so their texts are written once).
  const poseButtons = [...editor.querySelectorAll("[data-pose]")], poseMenu = $("look-pose-menu");
  for (const b of poseButtons) { const o = document.createElement("option"); o.value = b.dataset.pose; o.textContent = b.textContent; poseMenu.append(o); }
  function setPose(pose) {
    live.setPose(pose);
    poseButtons.forEach((o) => o.setAttribute("aria-pressed", String(o.dataset.pose === pose)));
    poseMenu.value = pose;
  }
  poseButtons.forEach((b) => b.addEventListener("click", () => setPose(b.dataset.pose)));
  poseMenu.addEventListener("change", () => setPose(poseMenu.value));

  // ---- Turning the head (to paint its sides): a ball shaped like the head, with a dot where the face points, dragged ----
  const turnStep = 0.5;   // the arrow keys: two steps reach as far as the cat ever turns
  function turnHead(hy, hp) { view.set(hy, hp); headDirty = true; if (headMap) headMap.turnDirty = true; renderBase(); drawSoon(); drawBall(); }
  const ball = $("look-turn-ball");
  const DOT_REACH = 0.72;   // the dot's farthest place, as a share of the ball's radii (so it stays on the ball)
  // It sits in the sheet's empty space right of the head: its left edge 8 points past the head's (at rest), its middle a
  // little above the head's middle (clear of the right ear and the legs' labels).
  const TURN_AT = { x: HC.x + 60, y: HC.y - LIFT - 6 };
  sheet.parentElement.style.setProperty("--turn-x", `${((TURN_AT.x - BOUNDS.x) / BOUNDS.w) * 100}%`);   // .look-sheet-box
  sheet.parentElement.style.setProperty("--turn-y", `${((TURN_AT.y - BOUNDS.y) / BOUNDS.h) * 100}%`);
  const DOT = 7.5;          // its radius, in CSS pixels
  const within = (x) => Math.max(-1, Math.min(1, x));
  // The turns (each −1…1) as a place on the disk and back: the square is stretched onto the disk, so its edge reaches
  // the corners too (turned as far each way at once as either way alone).
  const toDisk = (x, y) => [x * Math.sqrt(1 - (y * y) / 2), y * Math.sqrt(1 - (x * x) / 2)];
  function toSquare(u, v) {
    const k = 2 * Math.SQRT2, a = 2 + u * u - v * v, b = 2 - u * u + v * v, root = (q) => Math.sqrt(Math.max(0, q));
    return [within((root(a + k * u) - root(a - k * u)) / 2), within((root(b + k * v) - root(b - k * v)) / 2)];
  }
  function drawBall() {
    const dpr = window.devicePixelRatio || 1, w = ball.clientWidth || 84, h = ball.clientHeight || 62;
    const cx = w / 2, cy = h / 2, rx = cx - 2, ry = cy - 2;
    if (ball.width !== Math.round(w * dpr) || ball.height !== Math.round(h * dpr)) { ball.width = Math.round(w * dpr); ball.height = Math.round(h * dpr); }
    const g = ball.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    g.save(); g.translate(cx, cy); g.scale(rx, ry);   // the shading on a unit circle, stretched to the ellipse
    const shade = g.createRadialGradient(-0.3, -0.35, 0.1, 0, 0, 1);
    shade.addColorStop(0, "#ffffff"); shade.addColorStop(0.7, "#e6ebf1"); shade.addColorStop(1, "#c3ccd7");
    g.beginPath(); g.arc(0, 0, 1, 0, 2 * Math.PI); g.fillStyle = shade; g.fill();
    g.restore();
    g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, 2 * Math.PI);
    g.strokeStyle = "rgba(0, 0, 0, 0.18)"; g.lineWidth = 1; g.stroke();
    // Lines of longitude and latitude, turned so that where they cross in the middle (the face) is under the dot.
    const [u, v] = toDisk(view.hy, view.hp), px = u * DOT_REACH, py = v * DOT_REACH;
    const B = Math.asin(py), A = Math.asin(within(px / Math.cos(B))), cb = Math.cos(B), sb = Math.sin(B), ca = Math.cos(A), sa = Math.sin(A);
    const turned = (x, y, z) => { const y1 = y * cb + z * sb, z1 = z * cb - y * sb; return [x * ca + z1 * sa, y1, z1 * ca - x * sa]; };
    g.save(); g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, 2 * Math.PI); g.clip();
    g.strokeStyle = "rgba(60, 72, 92, 0.28)"; g.lineWidth = 1;
    const line = (at) => {   // the front half only
      g.beginPath();
      let on = false;
      for (let i = 0; i <= 48; i++) {
        const [x, y, z] = turned(...at(i / 48));
        if (z > 0) { if (on) g.lineTo(cx + x * rx, cy + y * ry); else g.moveTo(cx + x * rx, cy + y * ry); on = true; } else on = false;
      }
      g.stroke();
    };
    for (let lon = -150; lon <= 180; lon += 30) {
      const l = (lon * Math.PI) / 180;
      line((t) => { const m = (t - 0.5) * Math.PI; return [Math.cos(m) * Math.sin(l), Math.sin(m), Math.cos(m) * Math.cos(l)]; });
    }
    for (const lat of [-60, -30, 0, 30, 60]) {
      const m = (lat * Math.PI) / 180;
      line((t) => { const l = t * 2 * Math.PI; return [Math.cos(m) * Math.sin(l), Math.sin(m), Math.cos(m) * Math.cos(l)]; });
    }
    g.restore();
    const dx = cx + px * rx, dy = cy + py * ry;
    g.strokeStyle = "rgba(10, 100, 216, 0.35)"; g.lineWidth = 2;
    g.beginPath(); g.moveTo(cx, cy); g.lineTo(dx, dy); g.stroke();
    g.beginPath(); g.arc(dx + 0.8, dy + 1.2, DOT, 0, 2 * Math.PI); g.fillStyle = "rgba(0, 0, 0, 0.18)"; g.fill();
    g.beginPath(); g.arc(dx, dy, DOT, 0, 2 * Math.PI); g.fillStyle = "#0a64d8"; g.fill();
    g.strokeStyle = "#ffffff"; g.lineWidth = 2; g.stroke();
  }
  // Dragging: the dot follows the pointer (grabbed off its middle, it keeps that offset; pressed elsewhere on the ball,
  // it jumps there). Near the middle it snaps to front. One turn per frame.
  let nextTurn = null;
  function turnTo(e) {
    const r = ball.getBoundingClientRect(), reachX = (r.width / 2 - 2) * DOT_REACH, reachY = (r.height / 2 - 2) * DOT_REACH;
    let u = (e.clientX - drag.dx - r.left - r.width / 2) / reachX, v = (e.clientY - drag.dy - r.top - r.height / 2) / reachY;
    const d = Math.hypot(u, v);
    if (d > 1) { u /= d; v /= d; }
    if (d < 0.12) { u = 0; v = 0; }
    if (!nextTurn) requestAnimationFrame(() => { const t = nextTurn; nextTurn = null; if (t) turnHead(t[0], t[1]); });
    nextTurn = toSquare(u, v);
  }
  ball.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    ball.focus();
    const r = ball.getBoundingClientRect(), [u, v] = toDisk(view.hy, view.hp);
    const dotX = r.left + r.width / 2 + u * (r.width / 2 - 2) * DOT_REACH, dotY = r.top + r.height / 2 + v * (r.height / 2 - 2) * DOT_REACH;
    const onDot = Math.hypot(e.clientX - dotX, e.clientY - dotY) <= DOT + 3;
    try { ball.setPointerCapture(e.pointerId); } catch { return; }   // (no active pointer: nothing to drag)
    drag = { id: e.pointerId, dx: onDot ? e.clientX - dotX : 0, dy: onDot ? e.clientY - dotY : 0 };
    ball.classList.add("dragging");
    if (!onDot) turnTo(e);
  });
  ball.addEventListener("pointermove", (e) => { if (drag && e.pointerId === drag.id) turnTo(e); });
  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null;
    ball.classList.remove("dragging");
    headDirty = true; drawSoon();   // the head's paint (and the map's veil) sharp again
  };
  ball.addEventListener("pointerup", endDrag);
  ball.addEventListener("pointercancel", endDrag);
  ball.addEventListener("dblclick", () => { nextTurn = null; turnHead(0, 0); });   // (not the turn the clicks just asked for)
  // "Turn the head" beside the ball only with room for it (a word or two a line), else the ball's tooltip says it.
  const control = ball.parentElement;
  const fitLabel = () => {
    const area = sheet.getBoundingClientRect(), b = ball.getBoundingClientRect();
    control.classList.toggle("no-label", area.right - 8 - (b.right + 8) < 60);
  };
  new ResizeObserver(() => { fitLabel(); placeNote(); }).observe(sheet);
  fitLabel();
  drawBall();
  function turn(where) {
    if (where === "front") turnHead(0, 0);
    else turnHead(view.hy + (where === "left" ? -turnStep : where === "right" ? turnStep : 0),
                  view.hp + (where === "up" ? -turnStep : where === "down" ? turnStep : 0));
  }

  document.addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== "range" && e.target.type !== "checkbox") return;
    const mod = e.metaKey || e.ctrlKey, key = e.key.toLowerCase();
    if (mod && key === "z") { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); }
    else if (mod && key === "y") { e.preventDefault(); doRedo(); }
    else if (mod || e.altKey) return;
    else if (key === "arrowleft" || key === "arrowright" || key === "arrowup" || key === "arrowdown") { e.preventDefault(); turn(key.slice(5)); }
    else if (key === "0") turn("front");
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
    if (!look) { showProblems($("look-message"), problems); return; }
    if (hasPaint() && !confirm(T.openReplace)) return;
    load(look);
    message("");
  });
  // A look on the Shorthair or Orange & white base: the black cat with that cat's pattern as paint, under the look's own
  // (its colors under the look's own too), as the apps draw it. `start` says which cat it started from.
  function withPattern(look) {
    const pattern = builtinLook(look.base);
    if (!pattern) return look;
    const parts = {};
    for (const source of [pattern.parts, look.parts]) for (const [name, shapes] of Object.entries(source)) parts[name] = [...(parts[name] || []), ...shapes];
    return { ...look, base: "black", start: look.base, colors: { ...pattern.colors, ...look.colors }, parts };
  }
  function load(look) {
    reset();
    look = withPattern(look);
    state.name = look.name; nameInput.value = look.name;
    state.base = look.base;
    state.start = look.start || look.base;
    state.colors = { ...look.colors };
    for (const name of SHEET_PARTS) {
      const shapes = look.parts[name];
      if (!shapes || !shapes.length) continue;
      rasterizeShapes(parts[name], shapes, (c) => colorNumber([c.r, c.g, c.b, c.a]), (under, c) => {
        const u = palette[under], a = c.a / 255, ua = u[3] / 255, out = a + ua * (1 - a);   // c over u
        const mix = (x, y) => Math.round((x * a + y * ua * (1 - a)) / out);
        return colorNumber([mix(c.r, u[0]), mix(c.g, u[1]), mix(c.b, u[2]), Math.round(out * 255)]);
      });
      refreshLayer(parts[name], palette);
      original[name] = shapes;
    }
    for (const name of HIDDEN) if (look.parts[name] && look.parts[name].length) hidden[name] = look.parts[name];
    // The budgets show first a part that's over one (else the head), so a look over budget says so at once.
    shownPart = SHEET_PARTS.find((n) => original[n] && !partSummary(n, original[n]).fits) || "head";
    syncControls();
    changed({ base: true });
  }
  $("look-download").addEventListener("click", async () => {
    // An edited head is traced again once what no turn shows is known (a moment after the page starts): wait for it, so
    // the file never depends on how soon Download was clicked. Traces still waiting run now.
    if (headMap && !headMap.ever && dirty.has("head")) await headMap.ready;
    if (pendingTrace.size) traceSoon([], true);
    // Over a budget is fine: the file is saved as it is, and Whisku loads it (it may stutter; the note says so).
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
    const sizes = {};
    const boxes = {};
    for (const name of SHEET_PARTS) {
      const p = parts[name];
      if (!p.counts.size) continue;
      paint[name] = runs(p.paint); sizes[name] = [p.w, p.h]; boxes[name] = [p.box.x, p.box.y, p.box.w];
    }
    const data = { v: 1, name: state.name, base: state.base, start: state.start, colors: state.colors, palette: palette.slice(1), paint, sizes, boxes,
                   original, hidden, dirty: [...dirty] };
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) {}
  }
  function restore() {
    let data = null;
    try { data = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) {}
    if (!data || data.v !== 1) return false;
    try {
      state.name = typeof data.name === "string" ? [...data.name].slice(0, 40).join("") : "";
      state.base = COATS[data.base] ? data.base : "blank";
      state.start = COATS[data.start] && state.base === "black" ? data.start : state.base;
      state.colors = data.colors && typeof data.colors === "object" ? data.colors : {};
      // Saved before Blank was a cat of its own, its colors were set ones: the same as its own now, so they go.
      for (const [key, hex] of Object.entries(BASE_COLORS[state.base] || {})) if (sameColor(state.colors[key], hex)) delete state.colors[key];
      palette = [null, ...(data.palette || [])];
      paletteIndex = new Map(palette.slice(1).map((c, i) => [c.join(","), i + 1]));
      for (const [name, text] of Object.entries(data.paint || {})) {
        const p = parts[name], size = (data.sizes || {})[name];
        if (!p || !size) continue;
        // Where the part's box was when saved (saves before 12-19 didn't say: the body's box was narrower then).
        const [bx, by, bw] = (data.boxes || {})[name] || (name === "belly" ? [128, p.box.y, 112] : [p.box.x, p.box.y, p.box.w]);
        if (size[0] === p.w && size[1] === p.h && bx === p.box.x && by === p.box.y) unruns(text, p.paint);
        else {
          // Saved at this or half the detail, maybe from another box: each pixel takes the saved one at its place.
          const r = size[0] / bw;
          if (Math.abs(r - RES) > 0.02 && Math.abs(r - RES / 2) > 0.02) continue;   // saved by an older layout: left out
          const old = new Uint16Array(size[0] * size[1]);
          unruns(text, old);
          for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) {
            const ox = Math.floor((p.box.x - bx + (x + 0.5) / RES) * r), oy = Math.floor((p.box.y - by + (y + 0.5) / RES) * r);
            const i = y * p.w + x;
            p.paint[i] = p.inside[i] && ox >= 0 && oy >= 0 && ox < size[0] && oy < size[1] ? old[oy * size[0] + ox] : 0;
          }
        }
        recount(p); refreshLayer(p, palette);
      }
      original = data.original || {}; hidden = data.hidden || {}; dirty = new Set(data.dirty || []);
      // Saved work goes through the reader before it's used, so a damaged save can't stop the page.
      const kept = readLook(new TextEncoder().encode(serializeLook({ name: "x", base: state.base, colors: state.colors,
                                                                      parts: { ...original, ...hidden } })));
      if (!kept.look) throw new Error("saved look");
      for (const n of dirty) if (parts[n]) traced[n] = tracePart(parts[n]);
      // Kept with the pattern underneath (before it was paint): opened again with the pattern as paint.
      if (builtinLook(state.base)) load({ ...currentLook(), name: state.name });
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
    editor.querySelectorAll('input[name="look-base"]').forEach((r) => { r.checked = r.value === state.start; });
    live.coat = COATS[state.base];
    showColors();
  }

  // ---- Make it with your own AI (the section under the editor) ----
  // The prompt to paste into the user's own AI chat: the line with the skill's link, then "My cat: [...]".
  const promptEl = $("look-ai-prompt"), copyButton = $("look-ai-copy");
  if (promptEl && copyButton) {
    const [line, label] = promptEl.querySelectorAll(":scope > span"), placeholder = promptEl.querySelector("em");
    copyButton.hidden = false;
    copyButton.addEventListener("click", () => copyText(`${line.textContent}\n${label.textContent} [${placeholder.textContent}]`, copyButton));
  }
  // An AI that shows the file as text: paste it here and it opens in the editor. Its words round the file are left
  // out: the code block that holds the file if there is one (the one with "whiskuLook" in it first), else everything
  // from the first "{" to the last "}".
  const fallback = $("look-ai-fallback"), pasteBox = $("look-ai-paste");
  if (fallback && pasteBox) {
    fallback.hidden = false;
    $("look-ai-paste-open").addEventListener("click", () => { pasteBox.hidden = false; $("look-ai-paste-text").focus(); });
    $("look-ai-paste-go").addEventListener("click", () => {
      const raw = $("look-ai-paste-text").value, msg = $("look-ai-paste-msg");
      msg.textContent = ""; msg.classList.remove("error");
      const blocks = [...raw.matchAll(/```[^\n`]*\n([\s\S]*?)```/g)].map((m) => m[1]);
      const block = blocks.find((b) => b.includes("whiskuLook")) ?? blocks.find((b) => b.includes("{"));
      const inner = block !== undefined ? block : raw;
      const from = inner.indexOf("{"), to = inner.lastIndexOf("}");
      const text = from >= 0 && to > from ? inner.slice(from, to + 1) : inner;
      const bytes = new TextEncoder().encode(text);
      const { look, problems } = readLook(bytes.length > LIMITS.fileBytes ? new Uint8Array(0) : bytes, bytes.length);
      if (!look) { showProblems(msg, problems); return; }
      if (hasPaint() && !confirm(T.openReplace)) return;
      load(look);
      message("");
      $("look-ai-paste-text").value = "";
      pasteBox.hidden = true;
      editor.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  // ---- Start ----
  restore();
  setPaintColor(SWATCHES[0], swatches.querySelector("button"));
  syncControls();
  updateButtons();
  resizeSheet();
  // The head buttons' middle one stands right above the cat's middle (look.css .look-turn).
  editor.querySelector(".look-sheet").style.setProperty("--cat-mid", `${((MID - BOUNDS.x) / BOUNDS.w) * 100}%`);
  new ResizeObserver(resizeSheet).observe(sheet);
  changed();
  live.kick();
}
