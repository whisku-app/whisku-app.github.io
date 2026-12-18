// The live cat at the top of whisku.app: type, move the mouse, scroll, stroke its head, touch its tail, and try
// the buttons under it. Nothing typed here leaves the page: there are no network requests in this file.

import { CatPhysics } from "./physics.js";
import { drawCat, hitTest } from "./renderer.js";
import { Bubbles, drawNameTag } from "./bubbles.js";
import { keyFromCode, keyAtPoint } from "./keymap.js";
import { T, fill } from "./text.js";

const stage = document.getElementById("stage");
const demo = document.getElementById("demo");
const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const canvasOK = !!document.createElement("canvas").getContext && typeof Path2D === "function";
if (stage && demo && canvasOK && !reduceMotion) start();

function start() {
  const CROP = { x: 20, y: 8, w: 320, h: 308 };   // the part of the 360×320 canvas shown: the cat and its bubbles

  // Swap the video for a canvas. (The video stays in the HTML for browsers without JavaScript.)
  const canvas = document.createElement("canvas");
  canvas.className = "live-cat";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", T.label);
  stage.querySelector("video")?.remove();
  stage.appendChild(canvas);
  stage.classList.add("live");
  demo.hidden = false;
  document.querySelectorAll("[data-live-only]").forEach((el) => (el.hidden = false));
  const ctx = canvas.getContext("2d");

  const cat = new CatPhysics();
  const bubbles = new Bubbles();
  let coat = "classicBlack";
  try { coat = localStorage.getItem("whisku-coat") || coat; } catch (e) {}
  if (!["classicBlack", "siamese", "shorthair", "orangeWhite"].includes(coat)) coat = "classicBlack";

  // Input state, like the app's InputEngine.
  const input = {
    activeKeys: new Set(), orderedKeys: [], lastKeyTime: -100, lastMouseMove: -100, lastMouseClick: -100,
    leftDown: false, rightDown: false, mouseVel: { x: 0, y: 0 }, client: null, keyTimes: [],
  };
  // ?catTest (while developing the site): a clock that a test script can fast-forward, see window.__catTest.
  const testMode = new URLSearchParams(location.search).has("catTest");
  let virtualTime = null;
  const now = () => (virtualTime !== null ? virtualTime : performance.now() / 1000);

  // ---- Pretend friend: a second cat that types along for a while ----
  let friend = null, friendMix = 0, friendLeaving = null;
  function startFriend() {
    const f = new CatPhysics();
    f.showsKeyBadges = false;
    friendLeaving = null;
    friend = { cat: f, until: now() + 14, keys: new Set(), order: [], nextKey: now() + 0.6, lastKey: -100, releaseAt: new Map() };
  }
  const FRIEND_KEYS = ["a", "s", "d", "f", "j", "k", "l", "e", "r", "u", "i", "o", "space", "n", "m", "h", "g", "t", "w"];
  function stepFriend(t, dt) {
    if (!friend) return;
    const f = friend;
    for (const [k, at] of f.releaseAt) if (t >= at) { f.keys.delete(k); f.order = f.order.filter((x) => x !== k); f.releaseAt.delete(k); }
    if (t < f.until - 1.5 && t >= f.nextKey) {
      const k = FRIEND_KEYS[Math.floor(Math.random() * FRIEND_KEYS.length)];
      f.cat.keyDown(k, t, f.keys);
      f.keys.add(k); f.order.push(k); f.releaseAt.set(k, t + 0.09); f.lastKey = t;
      f.nextKey = t + (Math.random() < 0.12 ? 0.7 + Math.random() * 0.6 : 0.11 + Math.random() * 0.17);
    }
    f.cat.step(dt, { now: t, activeKeys: f.keys, orderedKeys: f.order, cursor: null, canvasScale: 1, mouseVel: { x: 0, y: 0 },
      leftDown: false, rightDown: false, lastMouseMove: -100, lastMouseClick: -100, lastKeyTime: f.lastKey, kpm: 220 });
    if (t > f.until) { friendLeaving = f.cat; friend = null; }
  }

  // ---- Layout: where each cat sits inside the canvas (in canvas points of the crop box) ----
  function catBox(which) {
    const m = friendMix;
    if (which === "main") { const s = 1 - 0.44 * m; return { s, ox: -CROP.w * 0.02 * m, oy: CROP.h * (1 - s) * 0.8 }; }
    const s = 0.56; return { s, ox: CROP.w * 0.46 + (1 - m) * CROP.w * 0.6, oy: CROP.h * (1 - s) * 0.8 };
  }
  let cssScale = 1, dpr = 1;
  function resize() {
    const rect = stage.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    cssScale = rect.width / CROP.w;
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    if (ready) draw(now());   // resizing clears the canvas
  }
  let ready = false;
  new ResizeObserver(resize).observe(stage);
  resize();

  /** Client (page) coordinates → the main cat's 360×320 canvas coordinates. */
  function toCat(clientX, clientY, which = "main") {
    const rect = canvas.getBoundingClientRect(), b = catBox(which);
    const lx = (clientX - rect.left) / cssScale, ly = (clientY - rect.top) / cssScale;
    return { x: (lx - b.ox) / b.s + CROP.x, y: (ly - b.oy) / b.s + CROP.y };
  }

  // ---- Keyboard ----
  const heroVisible = () => { const r = stage.getBoundingClientRect(); return r.bottom > 80 && r.top < window.innerHeight - 80; };
  window.addEventListener("keydown", (e) => {
    const key = keyFromCode(e.code);
    if (!key) return;
    const t = now();
    const typingTarget = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
    if (typingTarget) return;
    // While the cat is on screen, the space bar and arrows type instead of scrolling the page.
    if (heroVisible() && !e.metaKey && !e.ctrlKey && !e.altKey) {
      // Typing moves the focus to the cat (also away from a demo button, so the space bar doesn't press it again).
      const away = document.activeElement === document.body || demo.contains(document.activeElement);
      if (/^[a-z0-9]$/.test((e.key || "").toLowerCase()) && away) stage.focus({ preventScroll: true });
      if (document.activeElement === stage && (key === "space" || key.startsWith("arrow"))) e.preventDefault();
    }
    if (e.repeat && input.activeKeys.has(key)) return;
    cat.keyDown(key, t, input.activeKeys);
    input.activeKeys.add(key);
    input.orderedKeys = input.orderedKeys.filter((k) => k !== key).concat(key);
    input.lastKeyTime = t;
    input.keyTimes.push(t);
  });
  window.addEventListener("keyup", (e) => {
    const key = keyFromCode(e.code);
    if (!key) return;
    input.activeKeys.delete(key);
    input.orderedKeys = input.orderedKeys.filter((k) => k !== key);
    input.lastKeyTime = now();
    // macOS sends no keyup for other keys while ⌘ is held: let go of everything with it.
    if (key === "leftCommand" || key === "rightCommand") { input.activeKeys.clear(); input.orderedKeys = []; }
  });
  window.addEventListener("blur", () => { input.activeKeys.clear(); input.orderedKeys = []; input.leftDown = input.rightDown = false; });

  // ---- Mouse, touch and scrolling ----
  let lastMove = null, lastCatPt = null;
  window.addEventListener("pointermove", (e) => {
    const t = now();
    if (e.pointerType === "mouse") {
      if (lastMove) {
        const dt = Math.max(0.004, t - lastMove.t);
        const vx = (e.clientX - lastMove.x) / dt, vy = (e.clientY - lastMove.y) / dt;
        input.mouseVel.x += (vx - input.mouseVel.x) * 0.5;
        input.mouseVel.y += (vy - input.mouseVel.y) * 0.5;
      }
      lastMove = { x: e.clientX, y: e.clientY, t };
      input.lastMouseMove = t;
      input.client = { x: e.clientX, y: e.clientY };
    }
    // Petting and the tail: only over the canvas.
    const rect = canvas.getBoundingClientRect();
    const over = e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;
    if (!over) { lastCatPt = null; canvas.style.cursor = ""; return; }
    const pt = toCat(e.clientX, e.clientY);
    const zone = hitTest(pt.x, pt.y, cat);
    const overBubble = !!bubbles.hit(ctx, pt.x, pt.y, t);
    canvas.style.cursor = overBubble ? "pointer" : zone === "head" || zone === "body" ? "grab" : "";
    if ((zone === "head" || zone === "body" || zone === "tail") && lastCatPt && (e.pointerType === "mouse" || e.buttons)) {
      const d = Math.hypot(pt.x - lastCatPt.x, pt.y - lastCatPt.y);
      if (d > 0.5 && d < 80) {
        if (zone === "tail") cat.tailTouch(t);
        else cat.petStroke(pt, d, zone === "head", t);
      }
    }
    lastCatPt = zone ? pt : null;
  }, { passive: true });

  window.addEventListener("pointerdown", (e) => {
    const t = now();
    const onCanvas = e.target === canvas;
    if (onCanvas) {
      const pt = toCat(e.clientX, e.clientY);
      const hit = bubbles.hit(ctx, pt.x, pt.y, t);
      if (hit) { bubbles.tap(hit, t); return; }
      if (e.pointerType !== "mouse") {
        // Touch: tap the cat's keycaps to make it type.
        const key = keyAtPoint(pt.x, pt.y);
        if (key) { tapKey(key); return; }
      }
    }
    if (e.pointerType === "mouse") {
      const button = e.button === 2 ? 1 : e.button === 0 ? 0 : -1;
      if (button < 0) return;
      cat.mouseClick(button, true, t, button === 0 ? T.left : T.right);
      if (button === 0) input.leftDown = true; else input.rightDown = true;
      input.lastMouseClick = t;
    }
  });
  window.addEventListener("pointerup", (e) => {
    if (e.pointerType !== "mouse") return;
    const button = e.button === 2 ? 1 : 0;
    cat.mouseClick(button, false, now());
    if (button === 0) input.leftDown = false; else input.rightDown = false;
  });
  function tapKey(key) {
    const t = now();
    cat.keyDown(key, t, input.activeKeys);
    input.activeKeys.add(key);
    input.orderedKeys = input.orderedKeys.concat(key);
    input.lastKeyTime = t; input.keyTimes.push(t);
    setTimeout(() => { input.activeKeys.delete(key); input.orderedKeys = input.orderedKeys.filter((k) => k !== key); input.lastKeyTime = now(); }, 120);
  }
  window.addEventListener("wheel", (e) => {
    const delta = Math.max(-6, Math.min(6, -e.deltaY / (e.deltaMode === 1 ? 1 : 30)));
    cat.scroll(delta, now(), T.wheel);
    input.lastMouseMove = now();
  }, { passive: true });

  // ---- Demo buttons and coats ----
  // The password demo: while the box has focus, the cat covers its eyes (its keys never reach the cat:
  // the keydown handler skips text boxes).
  const pwBox = demo.querySelector(".demo-password"), pwInput = pwBox && pwBox.querySelector("input");
  if (pwInput) {
    pwInput.addEventListener("focus", () => { cat.passwordFocused = true; });
    pwInput.addEventListener("blur", () => { cat.passwordFocused = false; });
  }
  demo.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const t = now();
    if (b.dataset.demo === "done") { bubbles.done(t); cat.cheer(); }
    else if (b.dataset.demo === "needs") bubbles.needsYou(t);
    else if (b.dataset.demo === "break") bubbles.breakTime(t);
    else if (b.dataset.demo === "friend") { if (friend) friend.until = Math.min(friend.until, t + 1.5); else startFriend(); }
    else if (b.dataset.demo === "password") {
      if (pwBox) { pwBox.hidden = false; pwInput.focus({ preventScroll: true }); } else cat.demoCoverEyes(t);
    }
    else if (b.dataset.coat) setCoat(b.dataset.coat);
  });
  document.querySelectorAll("[data-pick-coat]").forEach((el) => {
    el.addEventListener("click", () => { setCoat(el.dataset.pickCoat); stage.scrollIntoView({ behavior: "smooth", block: "center" }); });
  });
  function setCoat(c) {
    coat = c;
    try { localStorage.setItem("whisku-coat", c); } catch (e) {}
    demo.querySelectorAll("[data-coat]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.coat === c)));
    cat.headOffsetY.velocity -= 120;   // a little hop in the new coat
  }
  setCoat(coat);

  // ---- The loop: only while the cat is on screen and the tab is visible ----
  let visible = true, running = false, last = now(), rafId = 0;
  new IntersectionObserver((entries) => { visible = entries[0].isIntersecting; kick(); }).observe(stage);
  document.addEventListener("visibilitychange", kick);
  function kick() {
    const should = visible && !document.hidden;
    // Stopping cancels the frame already asked for, so coming back starts one loop, not a second one beside it.
    if (should && !running) { running = true; last = now(); rafId = requestAnimationFrame(frame); }
    else if (!should && running) { running = false; cancelAnimationFrame(rafId); rafId = 0; }
  }

  function frame() {
    if (!running) return;
    const t = now();
    tick(t, Math.min(0.1, t - last));
    last = t;
    rafId = requestAnimationFrame(frame);
  }

  function tick(t, dt) {
    if (t - input.lastMouseMove > 0.06) { input.mouseVel.x *= 0.8; input.mouseVel.y *= 0.8; }
    input.keyTimes = input.keyTimes.filter((x) => t - x < 10);
    bubbles.step(t);
    cat.wantsAttention = bubbles.needsAttention;
    cat.bubblesShowing = bubbles.showing;
    const rect = canvas.getBoundingClientRect(), b = catBox("main");
    const cursor = input.client
      ? { x: ((input.client.x - rect.left) / cssScale - b.ox) / b.s * cssScale + CROP.x * cssScale, y: ((input.client.y - rect.top) / cssScale - b.oy) / b.s * cssScale + CROP.y * cssScale }
      : null;
    cat.step(dt, { now: t, activeKeys: input.activeKeys, orderedKeys: input.orderedKeys, cursor, canvasScale: cssScale,
      mouseVel: input.mouseVel, leftDown: input.leftDown, rightDown: input.rightDown, lastMouseMove: input.lastMouseMove,
      lastMouseClick: input.lastMouseClick, lastKeyTime: input.lastKeyTime, kpm: input.keyTimes.length * 6 });
    stepFriend(t, dt);
    friendMix += ((friend ? 1 : 0) - friendMix) * Math.min(1, dt * 5);
    if (friendMix < 0.002) friendMix = 0;
    draw(t);
  }

  function draw(t) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const k = cssScale * dpr;
    const place = (which) => { const bx = catBox(which); ctx.setTransform(k * bx.s, 0, 0, k * bx.s, k * (bx.ox - CROP.x * bx.s), k * (bx.oy - CROP.y * bx.s)); };
    place("main");
    drawCat(ctx, cat, coat);
    bubbles.draw(ctx, t);
    const fc = friend ? friend.cat : friendMix > 0.01 ? friendLeaving : null;
    if (fc) {
      place("friend");
      ctx.globalAlpha = Math.min(1, friendMix * 1.4);
      drawCat(ctx, fc, "orangeWhite");
      drawNameTag(ctx, fill(T.online, { who: T.friend }));
      ctx.globalAlpha = 1;
    } else friendLeaving = null;
  }
  ready = true;
  kick();
  if (testMode) {
    // Run `seconds` of simulated time at 60 fps right now; `each(t)` can send events at every step.
    window.__catTest = (seconds, each) => {
      if (virtualTime === null) virtualTime = performance.now() / 1000;
      for (let i = 0; i < Math.round(seconds * 60); i++) { virtualTime += 1 / 60; if (each) each(virtualTime); tick(virtualTime, 1 / 60); }
      last = virtualTime;
    };
  }
}
