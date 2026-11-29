// How Whisku moves, ported from the app (Sources/CatPhysics.swift) for the website's live cat.
// Kept: typing paws (and the foot for a third key), the mouse paw, scrolling, head and eye tracking, hunting
// eyes, petting, blinking, breathing, the tail, the grumpy tail, the ball of yarn, dozing off, and the Claude
// Code reactions (a cheer when done, waving when it needs you). Left out: AirPods, the mosquito, waking up.
// Whisku is GPL-3.0 (changes after KuroCat v1.3.3, © 2026 mmccqq); it started from KuroCat by chanke17 (MIT).

import { keyPoint, prefersLeftPaw, visualKey, BADGE } from "./keymap.js";

export const CANVAS_W = 360, CANVAS_H = 320;
export const SEAT = { x: 184, y: 226 };
export const LEFT_PAW_REST = { x: 164, y: 235 };
export const RIGHT_PAW_REST = { x: 204, y: 235 };
export const HIND_FOOT_REST = { x: 214, y: 234 };
export const MOUSE_BASE = { x: 86, y: 238 };   // close to the cat, so the arm on it stays short
export const YARN_R = 10.5, YARN_Y = 230, YARN_OFFSTAGE = 378, YARN_PLAY = 7.7;

const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

const NO_KEYS = new Set();
const DOZE_DELAY = 60;   // the cat dozes off this long after the last input or game of yarn (same as the app)

export class Spring {
  constructor(v) { this.value = v; this.target = v; this.velocity = 0; }
  step(dt, stiffness = 260, damping = 22) {
    const force = (this.target - this.value) * stiffness, damp = this.velocity * damping;
    this.velocity += (force - damp) * dt;
    this.value += this.velocity * dt;
  }
}
export class Spring2 {
  constructor(p) { this.x = new Spring(p.x); this.y = new Spring(p.y); }
  get point() { return { x: this.x.value, y: this.y.value }; }
  setTarget(p) { this.x.target = p.x; this.y.target = p.y; }
  step(dt, stiffness = 340, damping = 25) { this.x.step(dt, stiffness, damping); this.y.step(dt, stiffness, damping); }
}

// The ball of yarn's script and the batting paw's script (same as the app).
const YARN_MOVES = [[0, 1, YARN_OFFSTAGE, 268], [1.6, 2.2, 268, 290], [3.0, 3.4, 290, 268], [4.2, 4.8, 268, 288], [5.6, 6.0, 288, 268], [6.6, 7.6, 268, YARN_OFFSTAGE + 4]];
const YARN_PAW = [[0, null], [1.44, null], [1.6, { x: 254, y: 229 }], [1.9, null], [2.75, null], [3.0, { x: 293, y: 221 }], [3.4, { x: 271, y: 222 }], [3.7, null],
  [4.04, null], [4.2, { x: 254, y: 229 }], [4.5, null], [5.35, null], [5.6, { x: 291, y: 221 }], [6.0, { x: 271, y: 222 }], [6.3, null],
  [6.44, null], [6.6, { x: 254, y: 228 }], [6.95, null]];
export function yarnScriptX(age) {
  let x = YARN_OFFSTAGE;
  for (const [from, to, x0, x1] of YARN_MOVES) {
    if (age < from) break;
    const u = Math.min(1, (age - from) / (to - from));
    const eased = x1 > YARN_OFFSTAGE ? u * u * (3 - 2 * u) : 1 - (1 - u) ** 3;
    x = x0 + (x1 - x0) * eased;
  }
  return x;
}

export class CatPhysics {
  constructor() {
    this.leftPaw = new Spring2(LEFT_PAW_REST);
    this.rightPaw = new Spring2(RIGHT_PAW_REST);
    this.hindFoot = new Spring2(HIND_FOOT_REST);
    this.hindFootActive = new Spring(0);
    this.bodyShiftX = new Spring(0);
    this.bodyTilt = new Spring(0);
    this.bodySquash = new Spring(1);
    this.headTilt = new Spring(0);
    this.headYaw = new Spring(0);
    this.headPitch = new Spring(0);
    this.headOffsetY = new Spring(0);
    this.earFold = new Spring(0);
    this.earTwitch = new Spring(0);
    this.eyeGaze = new Spring2({ x: 0, y: 0 });
    this.pupilScale = new Spring(1);
    this.huntIntensity = new Spring(0);
    this.mouseOffset = new Spring2({ x: 0, y: 0 });
    this.mousePressLeft = new Spring(0);
    this.mousePressRight = new Spring(0);
    this.scrollReach = new Spring(0);
    this.wheelPhase = 0;
    this.lastScrollTime = -100;
    this.scrollStrokePhase = 0;

    this.leftPawOnMouse = false;
    this.leftPawTyping = false;
    this.rightPawTyping = false;
    this.keyGlow = new Map();
    this.floatingKeycaps = [];
    this.sparkles = [];
    this.badgeCascade = 0;
    this.lastBadgeTime = -100;
    this.showsKeyBadges = true;

    this.time = 0;
    this.tailPhase = 0;
    this.nextBlinkTime = 3.2;
    this.blinkProgress = 0;
    this.isBlinking = false;
    this.blinkTimer = 0;

    this.petHeadIntensity = 0;
    this.petBodyIntensity = 0;
    this.petStrokeAccum = 0;
    this.lastPetTime = -100;
    this.lastStrokeTime = -100;
    this.petStrokeStart = 0;
    this.isCurrentlyPetting = false;
    this.petSparkleCooldown = 0;
    this.fastMoveStart = 0;
    this.lastFastMove = -100;
    this.sleepiness = 0;
    this.sleepZCooldown = 0;

    this.recentLeftKey = null;
    this.recentRightKey = null;
    this.lastTypedPoint = null;

    // Claude Code reactions
    this.cheerStart = -100;
    this.cheerHopsDone = 2;
    this.cheerClock = 0;
    this.wantsAttention = false;
    this.attentionClock = 0;
    this.bubblesShowing = false;
    // A password field has focus: every key is hidden from the cat and it covers its eyes (same as the app).
    this.passwordFocused = false;
    this.coverLevel = 0;
    this.coverSpring = new Spring(0);
    this.passwordSince = 0;
    this.coverDemoUntil = 0;

    // Grumpy tail
    this.tailTouchStart = 0;
    this.lastTailTouch = -100;
    this.demoTailUntil = 0;
    this.grumpyUntil = 0;
    this.tailWarning = 0;
    this.tailLash = 0;
    this.angerLevel = 0;
    this.tailTuck = 0;

    // Ball of yarn
    this.yarn = null;
    this.playLevel = 0;
    this.idleSince = -1;
    this.yarnAt = 0;
    this.yarnEnd = 0;
    this.yarnPlays = 0;   // on the website the first idle stretch always brings the yarn
    this.idleDemoUntil = 0;
  }

  get isCheering() { return this.cheerClock - this.cheerStart < 1.15; }
  get isHappyClosedEyes() { return this.petHeadIntensity > 0.45 || this.isCheering; }
  get isBlissfulSquint() { return this.petBodyIntensity > 0.35 && !this.isHappyClosedEyes; }
  get effectiveEyeClosure() {
    const petClose = Math.max(this.petHeadIntensity, this.petBodyIntensity * 0.62);
    return Math.min(1, Math.max(this.blinkProgress, this.coverLevel, petClose, this.sleepiness * 0.92, this.angerLevel * 0.42));
  }
  isGrumpy(now) { return now < this.grumpyUntil; }
  get isPlayingYarn() { return !!this.yarn && !this.yarn.escaping; }

  get headCenter() {
    const breath = Math.sin(this.time * 2.1) * 1.6;
    return {
      x: SEAT.x + this.bodyShiftX.value + this.bodyTilt.value * 36 + this.headYaw.value * 7.5,
      y: 126 + this.headOffsetY.value + this.headPitch.value * 4.8 + breath * 1.1,
    };
  }

  // ---- Input ----

  keyDown(key, now, activeKeys) {
    if (this.passwordFocused) return;   // a password field: the cat doesn't see which key
    const vk = visualKey(key);
    this.keyGlow.set(vk, 1);
    const pt = keyPoint(vk);
    this.lastTypedPoint = pt;
    let leftHeld = false, rightHeld = false;
    for (const k of activeKeys) { if (prefersLeftPaw(k)) leftHeld = true; else rightHeld = true; }
    if (prefersLeftPaw(key)) { this.recentLeftKey = { key: vk, time: now }; this.leftPaw.y.velocity -= 180; }
    else { this.recentRightKey = { key: vk, time: now }; this.rightPaw.y.velocity -= 180; }
    this.bodySquash.velocity -= 1.3;
    this.earTwitch.velocity += prefersLeftPaw(key) ? -3.8 : 3.8;
    this.headTilt.velocity += prefersLeftPaw(key) ? -1.4 : 1.4;
    this.pupilScale.target = 1.16;
    this.sleepiness = 0;
    if (this.showsKeyBadges) this.spawnBadge(BADGE[key] || "?", pt, now);
  }

  mouseClick(button, isDown, now, label) {
    this.sleepiness = 0;
    if (isDown) {
      if (button === 0) { this.mousePressLeft.target = 1; this.leftPaw.y.velocity += 130; }
      else { this.mousePressRight.target = 1; this.leftPaw.y.velocity += 110; }
      this.pupilScale.target = 1.12;
      this.earTwitch.velocity -= 2.2;
      if (label) this.spawnBadge(label, { x: MOUSE_BASE.x + this.mouseOffset.point.x, y: MOUSE_BASE.y + this.mouseOffset.point.y - 6 }, now);
    } else if (button === 0) this.mousePressLeft.target = 0;
    else this.mousePressRight.target = 0;
  }

  scroll(delta, now, label) {
    if (!delta) return;
    this.sleepiness = 0;
    if (now - this.lastScrollTime > 0.6 && label) {
      this.spawnBadge(label, { x: MOUSE_BASE.x + this.mouseOffset.point.x, y: MOUSE_BASE.y + this.mouseOffset.point.y - 6 }, now);
    }
    this.lastScrollTime = now;
    this.wheelPhase += clamp(delta * 0.25, -1.1, 1.1);
    const stepSize = Math.min(0.55, 0.12 + Math.abs(delta) * 0.05);
    this.scrollStrokePhase += delta > 0 ? stepSize : -stepSize;
  }

  petStroke(point, delta, isHead, now) {
    if (now < this.grumpyUntil) { this.grumpyUntil -= (delta / 280) * 2; return; }
    if (now - this.lastStrokeTime > 0.6) {
      this.petStrokeStart = now;
      if (!this.isCurrentlyPetting) this.petStrokeAccum = 0;
    }
    this.lastStrokeTime = now;
    this.petStrokeAccum += delta;
    if (!this.isCurrentlyPetting) {
      // The website engages a little sooner than the app (0.6 s instead of 1 s), so visitors notice.
      if (now - this.petStrokeStart < 0.6 || this.petStrokeAccum < 50) return;
      this.isCurrentlyPetting = true;
    }
    this.lastPetTime = now;
    this.sleepiness = 0;
    const energy = Math.min(delta / 26, 0.35);
    if (isHead) {
      this.petHeadIntensity = Math.min(1, this.petHeadIntensity + energy + 0.08);
      this.petBodyIntensity = Math.max(this.petBodyIntensity, this.petHeadIntensity * 0.6);
    } else this.petBodyIntensity = Math.min(1, this.petBodyIntensity + energy + 0.07);
    this.headTilt.target = clamp(((point.x - SEAT.x) / 60) * 0.16, -0.18, 0.18);
    this.headOffsetY.velocity += 18;
  }

  tailTouch(now) {
    if (now < this.grumpyUntil) return;
    if (now - this.lastTailTouch > 0.6) this.tailTouchStart = now;
    this.lastTailTouch = now;
    this.sleepiness = 0;
  }

  /** A Claude Code session finished: two happy hops with ^^ eyes. */
  cheer() {
    this.cheerStart = this.cheerClock;
    this.cheerHopsDone = 0;
    this.sleepiness = 0;
    const hc = this.headCenter;
    for (const dx of [-34, 30]) this.sparkles.push({ x: hc.x + dx, y: hc.y - 40, vx: dx * 0.5, vy: -26, age: 0, life: 1.2, z: false });
  }

  demoYarn(now) { this.sleepiness = 0; this.startYarn(now, true); }
  demoCoverEyes(now) { this.sleepiness = 0; this.coverDemoUntil = now + 3.5; this.earTwitch.velocity += 14; }

  /** Where a paw rests while covering: on the inner half of its eye, so the closed eye peeks out beside it. */
  coverPawPoint(isLeft) {
    const e = this.eyeCanvasPoint(isLeft);
    return { x: e.x + (isLeft ? 2 : -2), y: e.y + 1.5 };
  }

  /** Canvas point at the middle of an eye, as the renderer's drawEye places it. */
  eyeCanvasPoint(isLeft) {
    const sign = isLeft ? -1 : 1, yaw = this.headYaw.value * 0.5, pitch = this.headPitch.value * 0.36;
    const x = sign * 17.2, y = -2, z = 27.5;
    const x1 = x * Math.cos(yaw) + z * Math.sin(yaw), z1 = -x * Math.sin(yaw) + z * Math.cos(yaw);
    const y2 = y * Math.cos(pitch) + z1 * Math.sin(pitch);
    const a = this.headTilt.value, hc = this.headCenter;
    return { x: hc.x + x1 * Math.cos(a) - y2 * Math.sin(a), y: hc.y + x1 * Math.sin(a) + y2 * Math.cos(a) };
  }

  updateCoverEyes(now, dt) {
    if (this.passwordFocused) {
      if (!this.passwordSince) { this.passwordSince = now; this.sleepiness = 0; this.earTwitch.velocity += 14; }
    } else this.passwordSince = 0;
    const covering = (this.passwordFocused && now - this.passwordSince < 60) || now < this.coverDemoUntil;
    this.coverSpring.target = covering ? 1 : 0;
    this.coverSpring.step(dt, 150, 19);
    this.coverLevel = clamp(this.coverSpring.value, 0, 1);
  }

  /** Both paws rise to the eyes (after every other paw target, so it wins). */
  applyCoverEyesPaws() {
    const c = this.coverLevel;
    if (c <= 0.001) return;
    for (const [paw, isLeft] of [[this.leftPaw, true], [this.rightPaw, false]]) {
      const eye = this.coverPawPoint(isLeft), t = { x: paw.x.target, y: paw.y.target };
      paw.setTarget({ x: t.x + (eye.x - t.x) * c, y: t.y + (eye.y - t.y) * c });
    }
    this.leftPawTyping = this.leftPawOnMouse = this.rightPawTyping = false;
  }
  demoGrumpyTail(now) { this.grumpyUntil = 0; this.tailTouchStart = now; this.lastTailTouch = now; this.demoTailUntil = now + 3.1; this.sleepiness = 0; }

  startYarn(now, demo) {
    this.yarn = { x: YARN_OFFSTAGE, spin: 0, age: 0, escaping: false, escapeFrom: 0, escapeAge: 0 };
    this.yarnEnd = now + YARN_PLAY;
    this.yarnPlays++;
    if (demo) this.idleDemoUntil = Math.max(this.idleDemoUntil, this.yarnEnd);
  }

  spawnBadge(label, pt, now) {
    this.badgeCascade = now - this.lastBadgeTime < 0.38 ? (this.badgeCascade + 1) % 6 : 0;
    this.lastBadgeTime = now;
    const spread = [-10, 14, -22, 26, 2, 36];
    const dx = spread[this.badgeCascade] + rand(-3, 3);
    this.floatingKeycaps.push({
      label, x: clamp(pt.x + dx * 0.45, 55, 315), y: pt.y - 26 - (this.badgeCascade % 2) * 8,
      vx: dx * 0.65, vy: -36 - rand(0, 14), age: 0, life: 1.25, rot: rand(-0.07, 0.07),
    });
    if (this.floatingKeycaps.length > 16) this.floatingKeycaps.splice(0, this.floatingKeycaps.length - 16);
  }

  // ---- One frame ----
  // input: { now, activeKeys: Set, orderedKeys: [], cursor: {x, y} relative to the canvas in CSS px (or null),
  //          canvasScale: CSS px per canvas point, mouseVel: {x, y} px/s, leftDown, rightDown, lastMouseMove,
  //          lastKeyTime, kpm }
  step(rawDt, input) {
    const dt = Math.min(rawDt, 1 / 25);
    this.time += dt;
    const now = input.now;
    const hideKeys = this.passwordFocused;
    const activeKeys = hideKeys ? NO_KEYS : input.activeKeys, orderedKeys = hideKeys ? [] : input.orderedKeys;
    this.updateCoverEyes(now, dt);

    // 1. Petting fades when the hand stops
    if (now - this.lastPetTime > 0.28) {
      this.petHeadIntensity = Math.max(0, this.petHeadIntensity - dt * 1.4);
      this.petBodyIntensity = Math.max(0, this.petBodyIntensity - dt * 1.2);
      if (this.petHeadIntensity < 0.05 && this.petBodyIntensity < 0.05) this.isCurrentlyPetting = false;
    } else if (this.petHeadIntensity > 0.55 || this.petBodyIntensity > 0.55) {
      this.petSparkleCooldown -= dt;
      if (this.petSparkleCooldown <= 0) {
        this.petSparkleCooldown = 0.42;
        this.sparkles.push({ x: SEAT.x + rand(-44, 44), y: 88 + rand(-14, 18), vx: rand(-10, 10), vy: -24, age: 0, life: 0.9, z: false });
      }
    }

    // 2. Idle: the ball of yarn, then dozing off
    const lastAny = Math.max(input.lastKeyTime, input.lastMouseMove, this.lastPetTime);
    this.updateIdleLife(now, dt, lastAny, activeKeys.size > 0);
    const dozeFrom = Math.max(lastAny + DOZE_DELAY, this.yarnEnd > 0 ? this.yarnEnd + DOZE_DELAY : 0, this.yarn ? now + 1 : 0);
    if (activeKeys.size === 0 && lastAny > 0 && now > dozeFrom) {
      const targetSleep = Math.min(1, (now - dozeFrom) / 35);
      this.sleepiness += (targetSleep - this.sleepiness) * dt * 1.5;
      if (this.sleepiness > 0.8) {
        this.sleepZCooldown -= dt;
        if (this.sleepZCooldown <= 0) {
          this.sleepZCooldown = 2.6;
          this.sparkles.push({ x: SEAT.x + 42, y: 100, vx: 12, vy: -18, age: 0, life: 0.9, z: true });
        }
      }
    } else this.sleepiness = Math.max(0, this.sleepiness - dt * 5);

    // 2b. Fast mouse → hunting eyes
    const mouseSpeed = Math.hypot(input.mouseVel.x, input.mouseVel.y);
    const isFastMove = mouseSpeed > 460 && this.petHeadIntensity < 0.25 && this.petBodyIntensity < 0.25;
    if (isFastMove) {
      if (now - this.lastFastMove > 0.25) this.fastMoveStart = now;
      this.lastFastMove = now;
    }
    if (isFastMove && now - this.fastMoveStart >= 0.8) {
      const boost = Math.min(1, (mouseSpeed - 460) / 1100);
      this.huntIntensity.target = Math.min(1, this.huntIntensity.target + (0.45 + boost * 1.15) * dt);
      this.sleepiness = 0;
    } else this.huntIntensity.target = Math.max(0, this.huntIntensity.target - dt * 0.65);
    if (this.tailTouchStart > 0 || this.angerLevel > 0.05 || now < this.grumpyUntil) {
      this.huntIntensity.target = 0;
      this.huntIntensity.value = Math.min(this.huntIntensity.value, Math.max(0, this.huntIntensity.value - dt * 4));
    }
    this.huntIntensity.step(dt, 85, 16);
    const hunt = clamp(this.huntIntensity.value, 0, 1);

    // 3. Paws
    const tapHold = 0.14;
    const mouseRecent = now - input.lastMouseMove < 2.2 || input.leftDown || input.rightDown;
    const mouseActive = now - input.lastMouseMove < 0.75 || input.leftDown || input.rightDown;
    const leftC = [], rightC = [];
    for (const k of orderedKeys) (prefersLeftPaw(k) ? leftC : rightC).push(k);
    let leftKey = leftC.length ? leftC[leftC.length - 1] : null;
    let rightKey = rightC.length ? rightC[rightC.length - 1] : null;
    let footKey = null;
    const byX = (a, b) => keyPoint(a).x - keyPoint(b).x;
    if (!leftKey && rightC.length >= 2 && !mouseActive) {
      const s = [...rightC].sort(byX); leftKey = s[0]; rightKey = s[s.length - 1];
    } else if (!rightKey && leftC.length >= 2) {
      const s = [...leftC].sort(byX); leftKey = s[0]; rightKey = s[s.length - 1];
    }
    if (orderedKeys.length >= 3) footKey = orderedKeys.find((k) => k !== leftKey && k !== rightKey) || null;
    else if (mouseActive && !leftKey && rightC.length >= 2) footKey = rightC.find((k) => k !== rightKey) || null;
    if (!leftKey && this.recentLeftKey && now - this.recentLeftKey.time < tapHold) leftKey = this.recentLeftKey.key;
    if (!rightKey && this.recentRightKey && now - this.recentRightKey.time < tapHold) rightKey = this.recentRightKey.key;

    this.mouseOffset.setTarget({ x: clamp(input.mouseVel.x * 0.0045, -5.5, 5.5), y: clamp(input.mouseVel.y * 0.0045, -4.5, 4.5) });
    this.mouseOffset.step(dt, 120, 16);
    this.mousePressLeft.step(dt, 400, 24);
    this.mousePressRight.step(dt, 400, 24);
    this.scrollReach.target = now - this.lastScrollTime < 0.35 ? 1 : 0;
    this.scrollReach.step(dt, 220, 22);
    const liveMouse = { x: MOUSE_BASE.x + this.mouseOffset.point.x, y: MOUSE_BASE.y + this.mouseOffset.point.y };

    if (leftKey) { this.leftPaw.setTarget(keyPoint(leftKey)); this.leftPawTyping = true; this.leftPawOnMouse = false; }
    else if (mouseRecent && this.sleepiness < 0.3) {
      const reach = clamp(this.scrollReach.value, 0, 1);
      const stroke = Math.sin(this.scrollStrokePhase) * 3.2 * reach;
      this.leftPaw.setTarget({ x: liveMouse.x + 2 - reach * 3 - stroke * 0.22, y: liveMouse.y - 3 + reach * 5 + stroke * 0.98 });
      this.leftPawTyping = false; this.leftPawOnMouse = true;
    } else { this.leftPaw.setTarget(LEFT_PAW_REST); this.leftPawTyping = false; this.leftPawOnMouse = false; }
    if (rightKey) { this.rightPaw.setTarget(keyPoint(rightKey)); this.rightPawTyping = true; }
    else { this.rightPaw.setTarget(RIGHT_PAW_REST); this.rightPawTyping = false; }

    this.updateClaudeReactions(now, dt);
    if (!this.rightPawTyping && !this.wantsAttention) {
      const p = this.yarnPawTarget();
      if (p) this.rightPaw.setTarget(p);
    }

    this.applyCoverEyesPaws();

    if (footKey) { this.hindFoot.setTarget(keyPoint(footKey)); this.hindFootActive.target = 1; }
    else { this.hindFoot.setTarget(HIND_FOOT_REST); this.hindFootActive.target = 0; }
    this.leftPaw.step(dt, 360, 24);
    this.rightPaw.step(dt, 360, 24);
    this.hindFoot.step(dt, 320, 22);
    this.hindFootActive.step(dt, 260, 22);

    // 4. Body lean, squash, head and ears
    let shiftX = 0, bodyTilt = 0;
    if (this.leftPawOnMouse && !this.rightPawTyping) { shiftX = -10; bodyTilt = -0.075; }
    else if (this.leftPawOnMouse && this.rightPawTyping) { shiftX = -3; bodyTilt = (this.rightPaw.point.x - 196) * 0.0008; }
    else if (this.leftPawTyping || this.rightPawTyping) {
      const avgX = ((this.leftPawTyping ? this.leftPaw.point.x : 184) + (this.rightPawTyping ? this.rightPaw.point.x : 184)) * 0.5;
      shiftX = (avgX - 184) * 0.14; bodyTilt = (avgX - 184) * 0.0011;
    }
    this.bodyShiftX.target = clamp(shiftX, -16, 16);
    this.bodyTilt.target = clamp(bodyTilt, -0.12, 0.12);
    this.bodySquash.target = 1 - hunt * 0.11;
    this.updateGrumpyTail(now, dt);
    this.headOffsetY.target = this.leftPawTyping || this.rightPawTyping ? 3.5 : this.sleepiness * 5 + hunt * 10.5;
    this.earFold.target = Math.max(this.petHeadIntensity * 0.7, this.petBodyIntensity * 0.45) + this.sleepiness * 0.25 - hunt * 0.18;
    this.earTwitch.target = 0;
    if (this.isPlayingYarn) { this.bodyShiftX.target = 7; this.bodyTilt.target = 0.05; this.earFold.target -= 0.12; }
    this.bodyShiftX.step(dt, 140, 18);
    this.bodyTilt.step(dt, 140, 18);
    this.bodySquash.step(dt, 280, 18);
    this.headOffsetY.step(dt, 180, 19);
    this.earFold.step(dt, 120, 16);
    this.earTwitch.step(dt, 320, 16);

    // 5. Head turning and eyes
    const typingRecently = activeKeys.size > 0 || now - input.lastKeyTime < 0.65;
    const mouseMovedRecently = now - input.lastMouseMove < 1.2;
    const eyeOrigin = { x: SEAT.x + this.bodyShiftX.value, y: 124 + this.headOffsetY.value };
    let cursorNX = 0, cursorNY = 0;
    if (input.cursor) {
      const s = input.canvasScale;
      const dx = (input.cursor.x - eyeOrigin.x * s) / 290, dy = (input.cursor.y - eyeOrigin.y * s) / 260;
      const mag = Math.hypot(dx, dy), c = Math.min(1, mag);
      if (mag > 0.001) { cursorNX = (dx / mag) * c; cursorNY = (dy / mag) * c; }
    }
    let lookX = cursorNX, lookY = cursorNY;
    if (typingRecently && !mouseMovedRecently && this.lastTypedPoint) {
      lookX = clamp((this.lastTypedPoint.x - eyeOrigin.x) / 95, -0.85, 0.85);
      lookY = clamp((this.lastTypedPoint.y - eyeOrigin.y) / 125, -0.3, 0.92);
    } else if (typingRecently && mouseMovedRecently && this.lastTypedPoint) {
      const kdx = clamp((this.lastTypedPoint.x - eyeOrigin.x) / 95, -0.85, 0.85);
      lookX = cursorNX * 0.72 + kdx * 0.28; lookY = cursorNY * 0.72 + 0.25;
    }
    if (this.sleepiness > 0.45) { this.headYaw.target = 0; this.headPitch.target = 0.45 * this.sleepiness; }
    else { this.headYaw.target = clamp(lookX, -1, 1); this.headPitch.target = clamp(lookY, -1, 1); }
    const facesViewer = this.wantsAttention && !typingRecently && !mouseMovedRecently;
    if (facesViewer) { this.headYaw.target = 0; this.headPitch.target = -0.1; }
    let idleLook = null;
    if (!facesViewer && this.isPlayingYarn && this.yarn.x < YARN_OFFSTAGE - 6) {
      idleLook = { x: clamp((this.yarn.x - eyeOrigin.x) / 95, -1, 1), y: clamp((YARN_Y - eyeOrigin.y) / 110, -1, 1) };
      this.headYaw.target = idleLook.x; this.headPitch.target = idleLook.y;
    }
    if (this.coverLevel > 0.001) {   // covering its eyes: face forward, head bowed a little
      this.headYaw.target *= 1 - this.coverLevel;
      this.headPitch.target += (0.22 - this.headPitch.target) * this.coverLevel;
    }
    const headStiff = 88 + hunt * 75, headDamp = 14.5 + hunt * 4.5;
    this.headYaw.step(dt, headStiff, headDamp);
    this.headPitch.step(dt, headStiff, headDamp);
    if (now - this.lastPetTime > 0.28) {
      this.headTilt.target = this.bodyTilt.target * 0.45 + this.headYaw.value * (0.11 + hunt * 0.05) - this.headYaw.value * this.headPitch.value * 0.04;
    }
    this.headTilt.step(dt, 130, 16);
    this.eyeGaze.setTarget(facesViewer ? { x: 0, y: -0.05 } : idleLook ? { x: idleLook.x * 0.9, y: idleLook.y * 0.85 } : { x: lookX * 0.88, y: lookY * 0.85 });
    this.eyeGaze.step(dt, 210 + hunt * 80, 21);
    if (this.hindFootActive.value > 0.3) this.pupilScale.target = 1.24;
    else if (now - input.lastKeyTime > 0.45 && now - input.lastMouseClick > 0.45) this.pupilScale.target = 1;
    if (facesViewer) this.pupilScale.target = 1.18;
    if (this.isPlayingYarn) this.pupilScale.target = 1.28;
    this.pupilScale.step(dt, 150, 18);

    // 6. Blinking
    if (this.isBlinking) {
      this.blinkTimer += dt;
      if (this.blinkTimer >= 0.14) { this.isBlinking = false; this.blinkProgress = 0; this.nextBlinkTime = this.time + rand(2.6, 5.6); }
      else this.blinkProgress = Math.sin((this.blinkTimer / 0.14) * Math.PI);
    } else if (this.time >= this.nextBlinkTime && this.sleepiness < 0.5 && this.petHeadIntensity < 0.3 && hunt < 0.35) {
      this.isBlinking = true; this.blinkTimer = 0;
    }

    // 7. Tail
    const kpmBoost = Math.min(2.4, (input.kpm || 0) / 160);
    const petBoost = Math.max(this.petHeadIntensity, this.petBodyIntensity) * 1.4;
    const warningBoost = this.tailWarning === 2 ? 14 : this.tailWarning === 1 ? 6.5 : 0;
    const playBoost = this.isPlayingYarn ? 2.2 : 0;
    this.tailPhase += dt * (1.85 + kpmBoost + petBoost + hunt * 2.8 + warningBoost + playBoost - this.sleepiness * 1.1);

    // 8. Key glow
    const visualActive = new Set([...activeKeys].map(visualKey));
    for (const [k, v] of this.keyGlow) {
      if (visualActive.has(k)) this.keyGlow.set(k, 1);
      else if (v - dt * 4.5 <= 0.01) this.keyGlow.delete(k);
      else this.keyGlow.set(k, v - dt * 4.5);
    }
    for (const k of visualActive) this.keyGlow.set(k, 1);

    // 9. Floating key bubbles and sparkles
    for (let i = this.floatingKeycaps.length - 1; i >= 0; i--) {
      const b = this.floatingKeycaps[i];
      b.age += dt; b.x += b.vx * dt; b.y += b.vy * dt;
      b.vx *= 1 - dt * 2.4; b.vy *= 1 - dt * 1.6;
      if (b.age >= b.life) this.floatingKeycaps.splice(i, 1);
    }
    for (let i = this.sparkles.length - 1; i >= 0; i--) {
      const s = this.sparkles[i];
      s.age += dt; s.x += s.vx * dt; s.y += s.vy * dt;
      if (s.age >= s.life) this.sparkles.splice(i, 1);
    }
  }

  updateClaudeReactions(now, dt) {
    this.cheerClock = now;
    const ct = now - this.cheerStart;
    if (this.cheerHopsDone < 2 && ct >= this.cheerHopsDone * 0.42) {
      this.cheerHopsDone++;
      this.headOffsetY.velocity -= 300;
      this.bodySquash.velocity += 2.2;
      this.earTwitch.velocity += 28;
    }
    if (!this.wantsAttention) { this.attentionClock = 0; return; }
    this.attentionClock += dt;
    this.sleepiness = 0;
    const cycle = this.attentionClock % 2.4;
    if (cycle < 1.2 && !this.rightPawTyping) {
      const lift = smoothstep(0, 0.22, cycle) * (1 - smoothstep(0.98, 1.2, cycle));
      const wave = Math.sin(Math.max(0, cycle - 0.22) * 2 * Math.PI / 0.38) * (cycle > 0.22 && cycle < 0.98 ? 1 : 0);
      const raised = { x: this.headCenter.x + 60 + wave * 7, y: 146 - Math.abs(wave) * 5 };
      this.rightPaw.setTarget({ x: RIGHT_PAW_REST.x + (raised.x - RIGHT_PAW_REST.x) * lift, y: RIGHT_PAW_REST.y + (raised.y - RIGHT_PAW_REST.y) * lift });
      if (cycle < 0.05) this.earTwitch.velocity += 18;
    }
  }

  updateGrumpyTail(now, dt) {
    if (now < this.demoTailUntil) this.lastTailTouch = now;
    const touching = this.tailTouchStart > 0 && now - this.lastTailTouch <= 0.6;
    if (!touching) this.tailTouchStart = 0;
    const held = touching ? now - this.tailTouchStart : 0;
    if (held >= 3 && now >= this.grumpyUntil) {
      this.grumpyUntil = now + 8; this.tailTouchStart = 0;   // grumpy for 8 s (same as the app)
      this.demoTailUntil = 0; this.headOffsetY.velocity -= 30;
    }
    const grumpy = now < this.grumpyUntil;
    this.tailWarning = touching && !grumpy ? (held >= 2 ? 2 : 1) : 0;
    this.tailLash += ((this.tailWarning === 2 ? 1 : this.tailWarning === 1 ? 0.45 : 0) - this.tailLash) * Math.min(1, dt * 6);
    const annoyed = grumpy ? 1 : clamp((held - 1.5) / 0.4, 0, 1);
    this.angerLevel += (annoyed - this.angerLevel) * Math.min(1, dt * 8);
    this.tailTuck = grumpy ? Math.min(1, this.tailTuck + dt * 2.5) : Math.max(0, this.tailTuck - dt * 2);
  }

  updateIdleLife(now, dt, lastActivity, keysDown) {
    const demo = now < this.idleDemoUntil && !keysDown;
    if (lastActivity !== this.idleSince && !demo) {
      this.idleSince = lastActivity;
      this.yarnEnd = 0;
      // The website: the first quiet moment always brings the yarn (sooner than the app), later ones sometimes.
      this.yarnAt = this.yarnPlays === 0 ? lastActivity + 12 : Math.random() < 0.3 ? lastActivity + rand(15, 28) : 0;
      if (this.yarn && !this.yarn.escaping) { this.yarn.escaping = true; this.yarn.escapeFrom = this.yarn.x; this.yarn.escapeAge = 0; }
    }
    if (keysDown) this.idleDemoUntil = 0;
    if (this.yarnAt > 0 && now >= this.yarnAt) {
      this.yarnAt = 0;
      const blocked = this.wantsAttention || this.bubblesShowing || this.isCheering || now < this.grumpyUntil || this.sleepiness > 0.3 || this.angerLevel > 0.05 || this.coverLevel > 0.01;
      if (!this.yarn && !blocked && lastActivity > 0) this.startYarn(now, false);
    }
    if (this.yarn) {
      const y = this.yarn;
      y.age += dt;
      const oldX = y.x;
      if (y.escaping) {
        y.escapeAge += dt;
        const u = Math.min(1, y.escapeAge / 0.8);
        y.x = y.escapeFrom + (YARN_OFFSTAGE + 4 - y.escapeFrom) * u * u;
      } else y.x = yarnScriptX(y.age);
      y.spin += (y.x - oldX) / YARN_R;
      const done = y.escaping ? y.escapeAge >= 0.8 : y.age >= YARN_PLAY;
      if (done) { this.yarn = null; this.yarnEnd = Math.min(this.yarnEnd, now); }
    }
    this.playLevel += ((this.isPlayingYarn ? 1 : 0) - this.playLevel) * Math.min(1, dt * 4);
  }

  yarnPawTarget() {
    if (!this.isPlayingYarn) return null;
    const t = this.yarn.age;
    let i = -1;
    for (let k = 0; k < YARN_PAW.length; k++) if (YARN_PAW[k][0] <= t) i = k;
    if (i < 0 || i + 1 >= YARN_PAW.length) return null;
    const [ta, pa0] = YARN_PAW[i], [tb, pb0] = YARN_PAW[i + 1];
    if (!pa0 && !pb0) return null;
    const pa = pa0 || RIGHT_PAW_REST, pb = pb0 || RIGHT_PAW_REST;
    const u = smoothstep(0, 1, (t - ta) / (tb - ta));
    return { x: pa.x + (pb.x - pa.x) * u, y: pa.y + (pb.y - pa.y) * u };
  }
}
