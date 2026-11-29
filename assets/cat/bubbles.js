// The bubbles above the cat, ported from the app (Sources/ClaudeCodeAlerts.swift, Sources/BreakReminder.swift):
// "done" and "needs you" alerts from Claude Code and Codex, the break reminder with its buttons, and the
// name tag over a friend's cat. Canvas coordinates (360×320).

import { SEAT } from "./physics.js";

const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
const zh = () => (document.documentElement.lang || "").toLowerCase().startsWith("zh");
const tr = (chinese, english) => (zh() ? chinese : english);
const easeOutBack = (x) => { const t = Math.max(0, Math.min(1, x)) - 1; return 1 + 2.4 * t * t * t + 1.4 * t * t; };
const popScale = (age) => 0.6 + 0.4 * easeOutBack(Math.min(1, age / 0.35));
const NEWEST_Y = 46, SPACING = 23;

function roundRect(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function tailBelow(ctx, r) {
  const mx = r.x + r.w / 2, by = r.y + r.h;
  ctx.moveTo(mx - 5, by - 0.5); ctx.lineTo(mx + 5, by - 0.5); ctx.lineTo(mx + 1, by + 6); ctx.closePath();
}
function shadow(ctx, on) {
  ctx.shadowColor = on ? "rgba(0,0,0,0.3)" : "transparent";
  ctx.shadowBlur = on ? 4 : 0; ctx.shadowOffsetY = on ? 1.5 : 0;
}

export class Bubbles {
  constructor() {
    this.alerts = [];        // { kind: "done" | "needsYou", text, start, life, y }
    this.reminder = null;    // { shown, life }
    this.ack = null;         // time "Enjoy your break" appeared
    this.lastStep = 0;
  }
  get needsAttention() { return this.alerts.some((a) => a.kind === "needsYou") || !!this.reminder; }
  get showing() { return this.alerts.length > 0 || !!this.reminder || !!this.ack; }

  done(now) {
    this.reminder = null; this.ack = null;
    this.add({ kind: "done", text: tr("✓ my-app 完成了", "✓ my-app done"), start: now, life: 7 });
  }
  needsYou(now) {
    this.reminder = null; this.ack = null;
    this.alerts = this.alerts.filter((a) => a.kind !== "needsYou");
    this.add({ kind: "needsYou", text: tr("Codex · website 等你确认", "Codex · website needs you"), start: now, life: 15 });
  }
  add(alert) {
    alert.y = NEWEST_Y;
    this.alerts.push(alert);
    if (this.alerts.length > 3) this.alerts.shift();
  }
  breakTime(now) { this.alerts = []; this.ack = null; this.reminder = { shown: now, life: 20 }; }
  clear() { this.alerts = []; this.reminder = null; this.ack = null; }

  step(now) {
    this.alerts = this.alerts.filter((a) => now - a.start <= a.life);
    if (this.reminder && now - this.reminder.shown > this.reminder.life) this.reminder = null;
    if (this.ack !== null && now - this.ack > 3.2) this.ack = null;
    const dt = Math.min(0.1, Math.max(0, now - this.lastStep));
    this.lastStep = now;
    const follow = Math.min(1, dt * 11);
    this.alerts.forEach((a, i) => { a.y += (NEWEST_Y - (this.alerts.length - 1 - i) * SPACING - a.y) * follow; });
  }

  alertLayout(ctx, now) {
    ctx.font = `600 11.5px ${FONT}`;
    return this.alerts.map((a) => {
      const w = ctx.measureText(a.text).width + 22 + (a.kind === "needsYou" ? 14 : 0);
      const age = now - a.start;
      const alpha = Math.max(0, Math.min(1, age / 0.25, (a.life - age) / 1.5));
      return { a, r: { x: SEAT.x - w / 2, y: a.y, w, h: 21 }, alpha };
    });
  }

  reminderLayout(ctx) {
    const title = tr("已经连续工作 1 小时了，休息一下吧 ☕", "You've worked for 1 hour. Time for a break ☕");
    ctx.font = `600 12px ${FONT}`;
    let titleSize = 12, titleW = ctx.measureText(title).width;
    const room = 360 - 8 - 24;
    if (titleW > room) { titleSize = (12 * room) / titleW; ctx.font = `600 ${titleSize}px ${FONT}`; titleW = ctx.measureText(title).width; }
    const labels = [["ok", tr("好的", "OK")], ["later", tr("等会儿", "Later")], ["rested", tr("我休息过了", "I've rested")]];
    ctx.font = `600 11px ${FONT}`;
    const widths = labels.map(([, l]) => ctx.measureText(l).width + 20);
    const gap = 6, buttonsW = widths.reduce((s, w) => s + w, 0) + gap * (widths.length - 1);
    const w = Math.min(352, Math.max(titleW, buttonsW) + 24), h = 8 + 16 + 6 + 19 + 7;
    let x = SEAT.x - w / 2;
    x += Math.max(4 - x, 0) + Math.min(356 - (x + w), 0);
    const r = { x, y: NEWEST_Y + 21 - h, w, h };
    let bx = r.x + r.w / 2 - buttonsW / 2;
    const buttons = labels.map(([id, label], i) => {
      const b = { id, label, r: { x: bx, y: r.y + r.h - 7 - 19, w: widths[i], h: 19 } };
      bx += widths[i] + gap;
      return b;
    });
    return { r, title, titleSize, titleW, buttons };
  }

  /** What a click at a canvas point hits: { alert }, { button }, or null. */
  hit(ctx, x, y, now) {
    const inside = (r, pad) => x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.h + pad;
    if (this.reminder) {
      const l = this.reminderLayout(ctx);
      const b = l.buttons.find((b) => inside(b.r, 3));
      if (b) return { button: b.id };
      return inside(l.r, 2) ? { bubble: true } : null;
    }
    const items = this.alertLayout(ctx, now);
    for (let i = items.length - 1; i >= 0; i--) if (inside(items[i].r, 3)) return { alert: items[i].a };
    return null;
  }

  tap(hit, now) {
    if (hit.alert) this.alerts = this.alerts.filter((a) => a !== hit.alert);
    if (hit.button) { this.reminder = null; this.ack = hit.button === "ok" ? now : null; }
  }

  draw(ctx, now) {
    if (this.reminder) return this.drawReminder(ctx, now);
    if (this.ack !== null) {
      const age = now - this.ack, text = tr("好好休息一下 ☕", "Enjoy your break ☕");
      ctx.font = `600 11.5px ${FONT}`;
      const w = ctx.measureText(text).width + 22;
      this.drawPill(ctx, { x: SEAT.x - w / 2, y: NEWEST_Y, w, h: 21 }, text, Math.max(0, Math.min(1, age / 0.2, (3.2 - age) / 0.8)), popScale(age), "rgba(28,28,28,0.92)", "rgb(247,247,247)", true);
      return;
    }
    const items = this.alertLayout(ctx, now);
    items.forEach((it, i) => {
      const needs = it.a.kind === "needsYou";
      this.drawPill(ctx, it.r, it.a.text, it.alpha, popScale(now - it.a.start),
        needs ? "rgba(255,168,41,0.96)" : "rgba(28,28,28,0.9)", needs ? "rgb(64,26,0)" : "rgb(158,242,115)", i === items.length - 1,
        needs ? 0.55 + 0.45 * (Math.sin((now - it.a.start) * 5) * 0.5 + 0.5) : null);
    });
  }

  drawPill(ctx, r, text, alpha, pop, fill, ink, withTail, dot = null) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(r.x + r.w / 2, r.y + r.h / 2); ctx.scale(pop, pop); ctx.translate(-(r.x + r.w / 2), -(r.y + r.h / 2));
    shadow(ctx, true);
    ctx.fillStyle = fill;
    ctx.beginPath(); roundRect(ctx, r.x, r.y, r.w, r.h, r.h / 2); ctx.fill();
    if (withTail) { ctx.beginPath(); tailBelow(ctx, r); ctx.fill(); }
    shadow(ctx, false);
    let tx = r.x + 11;
    if (dot !== null) {
      ctx.fillStyle = `rgba(140,31,5,${dot})`;
      ctx.beginPath(); ctx.arc(tx + 3.5, r.y + r.h / 2, 3.5, 0, Math.PI * 2); ctx.fill();
      tx += 13;
    }
    ctx.fillStyle = ink; ctx.font = `600 11.5px ${FONT}`; ctx.textBaseline = "middle"; ctx.textAlign = "left";
    ctx.fillText(text, tx, r.y + r.h / 2 + 0.5);
    ctx.restore();
  }

  drawReminder(ctx, now) {
    const l = this.reminderLayout(ctx), r = l.r;
    const age = now - this.reminder.shown;
    const alpha = Math.max(0, Math.min(1, age / 0.25, (this.reminder.life - age) / 1.5)), pop = popScale(age);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(r.x + r.w / 2, r.y + r.h); ctx.scale(pop, pop); ctx.translate(-(r.x + r.w / 2), -(r.y + r.h));
    shadow(ctx, true);
    ctx.fillStyle = "rgba(28,28,28,0.92)";
    ctx.beginPath(); roundRect(ctx, r.x, r.y, r.w, r.h, 11); ctx.fill();
    ctx.beginPath(); tailBelow(ctx, r); ctx.fill();
    shadow(ctx, false);
    ctx.fillStyle = "rgb(247,247,247)"; ctx.font = `600 ${l.titleSize}px ${FONT}`; ctx.textBaseline = "top"; ctx.textAlign = "left";
    ctx.fillText(l.title, r.x + r.w / 2 - l.titleW / 2, r.y + 8 + 1);
    ctx.font = `600 11px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (const b of l.buttons) {
      const ok = b.id === "ok";
      ctx.fillStyle = ok ? "rgb(158,242,115)" : "rgba(255,255,255,0.16)";
      ctx.beginPath(); roundRect(ctx, b.r.x, b.r.y, b.r.w, b.r.h, b.r.h / 2); ctx.fill();
      ctx.fillStyle = ok ? "rgb(20,56,10)" : "rgb(242,242,242)";
      ctx.fillText(b.label, b.r.x + b.r.w / 2, b.r.y + b.r.h / 2 + 0.5);
    }
    ctx.restore();
  }
}

/** The name tag over a friend's cat (same as CatCanvasView.drawNameLabel). */
export function drawNameTag(ctx, label) {
  ctx.save();
  ctx.font = `600 11px ${FONT}`;
  const w = ctx.measureText(label).width + 18, h = 19;
  const r = { x: SEAT.x - w / 2, y: 46, w, h };
  ctx.fillStyle = "rgba(0,0,0,0.62)";
  ctx.beginPath(); roundRect(ctx, r.x, r.y, r.w, r.h, h / 2); ctx.fill();
  ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(label, SEAT.x, r.y + h / 2 + 0.5);
  ctx.restore();
}
