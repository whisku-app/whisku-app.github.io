// Whisku's mini keyboard, ported from the app (Sources/KeyMap.swift). The keyboard faces the cat, so it is
// drawn rotated 180°: the space bar is the row closest to the cat.
// Whisku is GPL-3.0 (changes after KuroCat v1.3.3, © 2026 mmccqq); the drawing it started from is
// KuroCat by chanke17, MIT. https://github.com/whisku-app/whisku

export const BADGE = {
  escape: "ESC", grave: "~", k1: "1", k2: "2", k3: "3", k4: "4", k5: "5", k6: "6", k7: "7", k8: "8", k9: "9", k0: "0",
  minus: "-", equal: "=", backspace: "⌫", forwardDelete: "⌦", tab: "⇥",
  q: "Q", w: "W", e: "E", r: "R", t: "T", y: "Y", u: "U", i: "I", o: "O", p: "P",
  leftBracket: "[", rightBracket: "]", backslash: "\\", capsLock: "⇪",
  a: "A", s: "S", d: "D", f: "F", g: "G", h: "H", j: "J", k: "K", l: "L", semicolon: ";", quote: "'", enter: "↵",
  leftShift: "⇧", rightShift: "⇧", z: "Z", x: "X", c: "C", v: "V", b: "B", n: "N", m: "M",
  comma: ",", period: ".", slash: "/", leftControl: "⌃", rightControl: "⌃", leftOption: "⌥", rightOption: "⌥",
  leftCommand: "⌘", rightCommand: "⌘", space: "␣", fn: "Fn",
  arrowUp: "↑", arrowDown: "↓", arrowLeft: "←", arrowRight: "→",
  f1: "F1", f2: "F2", f3: "F3", f4: "F4", f5: "F5", f6: "F6", f7: "F7", f8: "F8", f9: "F9", f10: "F10", f11: "F11", f12: "F12",
};

/** Keys without their own keycap light up a nearby one. */
const VISUAL = {
  grave: "escape", forwardDelete: "backspace", rightControl: "fn",
  f1: "k1", f2: "k2", f3: "k3", f4: "k4", f5: "k5", f6: "k6", f7: "k7", f8: "k8", f9: "k9", f10: "k0", f11: "minus", f12: "equal",
};
export function visualKey(key) { return VISUAL[key] || key; }

/** Viewer-left paw (the cat's right hand) takes the right half of the keyboard; the other paw the rest. */
const RIGHT_PAW_KEYS = new Set([
  "escape", "k1", "k2", "k3", "k4", "k5", "k6", "tab", "q", "w", "e", "r", "t",
  "capsLock", "a", "s", "d", "f", "g", "leftShift", "z", "x", "c", "v", "b",
  "leftControl", "leftOption", "leftCommand", "space",
]);
export function prefersLeftPaw(key) { return !RIGHT_PAW_KEYS.has(visualKey(key)); }

/** KeyboardEvent.code → key name. */
export function keyFromCode(code) {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit[0-9]$/.test(code)) return "k" + code.slice(5);
  if (/^Numpad[0-9]$/.test(code)) return "k" + code.slice(6);
  if (/^F([1-9]|1[0-2])$/.test(code)) return "f" + code.slice(1);
  const map = {
    Escape: "escape", Backquote: "grave", Minus: "minus", Equal: "equal", Backspace: "backspace", Delete: "forwardDelete",
    Tab: "tab", BracketLeft: "leftBracket", BracketRight: "rightBracket", Backslash: "backslash", CapsLock: "capsLock",
    Semicolon: "semicolon", Quote: "quote", Enter: "enter", NumpadEnter: "enter", ShiftLeft: "leftShift", ShiftRight: "rightShift",
    Comma: "comma", Period: "period", NumpadDecimal: "period", Slash: "slash", ControlLeft: "leftControl", ControlRight: "rightControl",
    AltLeft: "leftOption", AltRight: "rightOption", MetaLeft: "leftCommand", MetaRight: "rightCommand", OSLeft: "leftCommand",
    OSRight: "rightCommand", Space: "space", Fn: "fn", ArrowUp: "arrowUp", ArrowDown: "arrowDown", ArrowLeft: "arrowLeft",
    ArrowRight: "arrowRight",
  };
  return map[code] || null;
}

// The 65% layout: [key, width in units, amber accent]. 15 units per row.
const ROWS = [
  [["escape", 1, true], ["k1", 1], ["k2", 1], ["k3", 1], ["k4", 1], ["k5", 1], ["k6", 1], ["k7", 1], ["k8", 1], ["k9", 1], ["k0", 1], ["minus", 1], ["equal", 1], ["backspace", 2]],
  [["tab", 1.5], ["q", 1], ["w", 1], ["e", 1], ["r", 1], ["t", 1], ["y", 1], ["u", 1], ["i", 1], ["o", 1], ["p", 1], ["leftBracket", 1], ["rightBracket", 1], ["backslash", 1.5]],
  [["capsLock", 1.75], ["a", 1], ["s", 1], ["d", 1], ["f", 1], ["g", 1], ["h", 1], ["j", 1], ["k", 1], ["l", 1], ["semicolon", 1], ["quote", 1], ["enter", 2.25, true]],
  [["leftShift", 2.25], ["z", 1], ["x", 1], ["c", 1], ["v", 1], ["b", 1], ["n", 1], ["m", 1], ["comma", 1], ["period", 1], ["slash", 1], ["rightShift", 1.75], ["arrowUp", 1]],
  [["leftControl", 1.25], ["leftOption", 1.25], ["leftCommand", 1.25], ["space", 6.25], ["rightCommand", 1], ["rightOption", 1], ["arrowLeft", 1], ["arrowDown", 1], ["arrowRight", 1]],
];

export const KEYCAPS = [];
for (let row = 0; row < ROWS.length; row++) {
  let cursor = 0;
  for (const [key, width, amber] of ROWS[row]) {
    KEYCAPS.push({ key, row, xUnits: cursor / 15, widthUnits: width / 15, amber: !!amber });
    cursor += width;
  }
}
const LOOKUP = Object.fromEntries(KEYCAPS.map((c) => [c.key, c]));

/** Point on the keyboard's on-screen quad (su 0…1 left to right, sv 0…1 top to bottom). */
export function screenQuadPoint(su, sv) {
  const tl = [109, 238], tr = [281, 247], bl = [103, 282], br = [286, 292];
  const topX = tl[0] + (tr[0] - tl[0]) * su, topY = tl[1] + (tr[1] - tl[1]) * su;
  const botX = bl[0] + (br[0] - bl[0]) * su, botY = bl[1] + (br[1] - bl[1]) * su;
  return { x: topX + (botX - topX) * sv, y: topY + (botY - topY) * sv };
}

/** Center of a key on the 360×320 canvas. */
export function keyPoint(key) {
  const cap = LOOKUP[visualKey(key)];
  if (!cap) return screenQuadPoint(0.5, 0.5);
  const u = cap.xUnits + cap.widthUnits * 0.5, v = (cap.row + 0.5) / 5;
  return screenQuadPoint(1 - u, 1 - v);
}

/** The keycap under a canvas point (for tapping keys on a touch screen), or null. */
export function keyAtPoint(x, y) {
  for (const cap of KEYCAPS) {
    const su0 = 1 - (cap.xUnits + cap.widthUnits), su1 = 1 - cap.xUnits;
    const sv0 = 1 - (cap.row + 1) / 5, sv1 = 1 - cap.row / 5;
    const a = screenQuadPoint(su0, sv0), b = screenQuadPoint(su1, sv0), c = screenQuadPoint(su1, sv1), d = screenQuadPoint(su0, sv1);
    if (pointInQuad(x, y, [a, b, c, d])) return cap.key;
  }
  return null;
}
function pointInQuad(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The legend printed on a keycap (Whisku shows "space" on the space bar's visible end). */
export function keycapLegend(key) {
  if (key === "space") return "";
  return BADGE[key] || "";
}
