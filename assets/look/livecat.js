// The editor's live cat: the website's cat (assets/cat/) wearing the look being painted, held in one pose at a time.
// Each pose is made the way the app makes it: pretend keys for typing and the hind foot, a pretend mouse, the "needs
// you" wave, a password field for covering its eyes, a long-held tail for grumpy, and a long quiet time for sleeping.

import { CatPhysics } from "../cat/physics.js";
import { drawCat, hitTest } from "../cat/renderer.js";

/** The preview cat's clock, in seconds. It starts far from 0: the Asleep pose sets the last key 200 s back, and the cat
 *  doesn't doze until some input time is past 0 (the page's own clock starts at 0 when it opens). */
const clock = () => performance.now() / 1000 + 100000;

const CROP = { x: 20, y: 40, w: 320, h: 276 };
const TYPING_KEYS = ["a", "s", "d", "f", "j", "k", "l", "e", "r", "u", "i", "o", "space", "n", "m", "h", "g", "t"];

export class LiveCat {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.cat = new CatPhysics();
    this.cat.showsKeyBadges = false;
    this.coat = "classicBlack";
    this.look = null;
    this.pose = "sit";
    this.keys = new Set(); this.order = [];
    this.nextKey = 0; this.lastKey = -100; this.releaseAt = new Map();
    this.pointer = null;
    this.running = false;
    this.last = clock();
    window.addEventListener("pointermove", (e) => { this.pointer = { x: e.clientX, y: e.clientY }; }, { passive: true });
    new ResizeObserver(() => this.resize()).observe(canvas);
    new IntersectionObserver((entries) => { this.visible = entries[0].isIntersecting; this.kick(); }).observe(canvas);
    document.addEventListener("visibilitychange", () => this.kick());
    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.scale = rect.width / CROP.w;
    this.canvas.width = Math.max(1, Math.round(rect.width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * this.dpr));
    this.draw();
  }

  /** The part of the cat under a page point ("head", "tail", "keyboard", "body", or null where it's see-through), as
   *  the app tests it. */
  partAt(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    if (!r.width || clientX < r.left || clientY < r.top || clientX > r.right || clientY > r.bottom) return null;
    return hitTest((clientX - r.left) / this.scale + CROP.x, (clientY - r.top) / this.scale + CROP.y, this.cat);
  }

  setPose(pose) {
    const t = clock(), cat = this.cat;
    for (const k of this.keys) cat.keyUp?.(k);
    this.keys.clear(); this.order = []; this.releaseAt.clear();
    cat.passwordFocused = false; cat.wantsAttention = false; cat.grumpyUntil = 0; cat.tailTouchStart = 0;
    cat.sleepiness = pose === "sleep" ? 0.9 : 0;
    this.pose = pose; this.poseStart = t;
    if (pose === "foot") {
      for (const k of ["a", "s", "d"]) { cat.keyDown(k, t, this.keys); this.keys.add(k); this.order.push(k); }
    }
  }

  kick() {
    const should = this.visible !== false && !document.hidden;
    // Stopping cancels the frame already asked for, so coming back starts one loop, not a second one beside it.
    if (should && !this.running) { this.running = true; this.last = clock(); this.raf = requestAnimationFrame(() => this.frame()); }
    else if (!should && this.running) { this.running = false; cancelAnimationFrame(this.raf); this.raf = 0; }
  }

  frame() {
    if (!this.running) return;
    const t = clock();
    this.step(t, Math.min(0.1, t - this.last));
    this.last = t;
    this.draw();
    this.raf = requestAnimationFrame(() => this.frame());
  }

  step(t, dt) {
    const cat = this.cat, pose = this.pose;
    let lastKeyTime = t - 1, lastMouseMove = -100, mouseVel = { x: 0, y: 0 }, leftDown = false;
    if (pose === "type") {
      for (const [k, at] of this.releaseAt) if (t >= at) { this.keys.delete(k); this.order = this.order.filter((x) => x !== k); this.releaseAt.delete(k); }
      if (t >= this.nextKey) {
        const k = TYPING_KEYS[Math.floor(Math.random() * TYPING_KEYS.length)];
        cat.keyDown(k, t, this.keys);
        this.keys.add(k); this.order.push(k); this.releaseAt.set(k, t + 0.09); this.lastKey = t;
        this.nextKey = t + (Math.random() < 0.1 ? 0.6 : 0.11 + Math.random() * 0.16);
      }
      lastKeyTime = this.lastKey;
    } else if (pose === "foot") {
      lastKeyTime = t;
    } else if (pose === "mouse") {
      lastMouseMove = t;
      mouseVel = { x: Math.sin(t * 1.7) * 260, y: Math.cos(t * 1.3) * 160 };
      leftDown = Math.sin(t * 0.9) > 0.93;
    } else if (pose === "wave") {
      cat.wantsAttention = true;
    } else if (pose === "cover") {
      cat.passwordFocused = true;
      if (cat.passwordSince && t - cat.passwordSince > 50) cat.passwordSince = t;
    } else if (pose === "grumpy") {
      cat.grumpyUntil = t + 5;
    } else if (pose === "sleep") {
      lastKeyTime = this.poseStart - 200;
    }
    const rect = this.canvas.getBoundingClientRect(), s = this.scale;
    const cursor = this.pointer && pose !== "sleep"
      ? { x: (this.pointer.x - rect.left) + CROP.x * s, y: (this.pointer.y - rect.top) + CROP.y * s } : null;
    cat.step(dt, { now: t, activeKeys: this.keys, orderedKeys: this.order, cursor, canvasScale: s, mouseVel,
      leftDown, rightDown: false, lastMouseMove, lastMouseClick: -100, lastKeyTime, kpm: pose === "type" ? 240 : 0 });
    cat.yarnAt = 0;            // no ball of yarn here: the cat stays in the pose
    cat.floatingKeycaps.length = 0;
  }

  draw() {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const k = this.scale * this.dpr;
    ctx.setTransform(k, 0, 0, k, -CROP.x * k, -CROP.y * k);
    drawCat(ctx, this.cat, this.coat, this.look);
  }
}
