// The live cat floats over the page, with no panel behind it. It's moved by dragging the cat itself (where it's drawn:
// the see-through rest lets clicks and painting through to the page), "–" folds it into a round button, and it's away
// while the editor is off screen. Where it is and whether it's folded are kept in this browser.

const KEY = "whisku-look-float";
const EDGE = 8;   // CSS pixels it keeps from the window's edges
const clamp01 = (v) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 1));

/** `float`: the floating cat; `grab`: the layer over the cat that takes the drag; `partAt(x, y)`: the part of the cat
 *  under a page point, or null; `hide` / `show`: the fold button and the round button; `area`: the editor (the cat is
 *  away while it's off screen). */
export function floatCat({ float, grab, partAt, hide, show, area }) {
  // Its place: a share of the room to its left and above it (1, 1: the bottom right corner).
  const state = { fx: 1, fy: 1, folded: false };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "{}");
    if (saved && typeof saved === "object") { state.fx = clamp01(saved.fx); state.fy = clamp01(saved.fy); state.folded = saved.folded === true; }
  } catch (e) {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} };
  let onScreen = true, size = { w: 300, h: 330 }, drag = null;

  const room = () => ({ w: Math.max(0, innerWidth - size.w - 2 * EDGE), h: Math.max(0, innerHeight - size.h - 2 * EDGE) });
  function place() {
    if (!float.hidden) size = { w: float.offsetWidth || size.w, h: float.offsetHeight || size.h };
    const r = room(), left = EDGE + state.fx * r.w, top = EDGE + state.fy * r.h;
    float.style.left = `${left}px`; float.style.top = `${top}px`;
    // Folded, the round button sits at the cat's lower right corner, inside the window.
    const b = show.offsetWidth || 46;
    show.style.left = `${Math.max(EDGE, Math.min(innerWidth - b - EDGE, left + size.w - b - 12))}px`;
    show.style.top = `${Math.max(EDGE, Math.min(innerHeight - b - EDGE, top + size.h - b - 12))}px`;
  }
  function update() {
    float.hidden = state.folded || !onScreen;
    show.hidden = !state.folded || !onScreen;
    place();
  }

  // Dragging the cat: it keeps the place it was grabbed at under the pointer.
  grab.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    try { grab.setPointerCapture(e.pointerId); } catch { return; }
    const r = float.getBoundingClientRect();
    drag = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top };
    float.classList.add("dragging");
  });
  grab.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const r = room();
    state.fx = r.w ? clamp01((e.clientX - drag.dx - EDGE) / r.w) : 1;
    state.fy = r.h ? clamp01((e.clientY - drag.dy - EDGE) / r.h) : 1;
    place();
  });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null;
    float.classList.remove("dragging");
    grab.classList.remove("on");
    save();
  };
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) grab.addEventListener(type, end);
  // With a mouse or a pen, the layer takes the pointer only over the cat itself (the app's own hit test), so the
  // see-through rest is clicked and painted through. (On touch screens there's no hovering first: there the layer
  // covers the cat's whole picture, look.css.)
  window.addEventListener("pointermove", (e) => {
    if (drag || float.hidden || e.pointerType === "touch") return;
    grab.classList.toggle("on", !!partAt(e.clientX, e.clientY));
  }, { passive: true });

  hide.addEventListener("click", () => { state.folded = true; save(); update(); show.focus(); });
  show.addEventListener("click", () => { state.folded = false; save(); update(); hide.focus(); });
  new IntersectionObserver((entries) => { onScreen = entries[0].isIntersecting; update(); }).observe(area);
  window.addEventListener("resize", place);
  new ResizeObserver(place).observe(float);
  update();
}
