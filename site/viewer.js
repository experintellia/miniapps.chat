// Screenshots in full screen, for the store (app.js) and for the small store of a list (list/list.js).
// The page gives the viewer a history entry of its own, so Back closes it, and brings two functions: back() goes one
// entry back, say() tells screen readers something.
// Swipe, pinch, double tap and drag down are handled here, because the browser's own pinch would
// zoom the whole page including the buttons.
"use strict";

const shotViewer = (() => {
document.body.insertAdjacentHTML("beforeend", `
<div id="viewer" class="viewer" role="dialog" aria-modal="true" aria-label="Screenshots" hidden>
  <div id="viewer-stage" class="viewer-stage"><div id="viewer-track" class="viewer-track"></div></div>
  <div class="viewer-bar">
    <button id="viewer-close" class="viewer-btn" aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
    <h2 id="viewer-title" tabindex="-1"></h2>
    <button id="viewer-zoom" class="viewer-btn" aria-label="Zoom in"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13ZM15.5 15.5 20 20M7.5 10.5h6"/><path class="plus" d="M10.5 7.5v6"/></svg></button>
  </div>
  <button id="viewer-prev" class="viewer-btn viewer-arrow prev" aria-label="Previous screenshot"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4.5 7.5 12l7.5 7.5"/></svg></button>
  <button id="viewer-next" class="viewer-btn viewer-arrow next" aria-label="Next screenshot"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 4.5 7.5 7.5L9 19.5"/></svg></button>
</div>`);
const $ = (sel) => document.querySelector(sel);
const MAX_ZOOM = 5;
const box = $("#viewer"), stage = $("#viewer-stage");
const now = { imgs: [], i: 0, z: 1, x: 0, y: 0 }; // the open image: zoom, and how far it is moved from the middle
let opened = -1000, behind = null;
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

/** Shows the pictures in these buttons, the one at i first. The page below can't be reached meanwhile. */
function show(buttons, i, below, tapped = false) {
  const srcs = buttons.map((b) => b.firstChild.src);
  if (!srcs.length) return;
  if (tapped) opened = performance.now();
  now.imgs = srcs.map((src, n) => Object.assign(new Image(), { src, alt: `Screenshot ${n + 1} of ${srcs.length}`, draggable: false }));
  $("#viewer-track").replaceChildren(...now.imgs.map((img) => {
    const slide = document.createElement("div");
    slide.className = "viewer-slide";
    slide.append(img);
    return slide;
  }));
  box.classList.toggle("single", srcs.length < 2);
  box.hidden = false;
  behind = below;
  behind.inert = true;
  showShot(clamp(i, 0, srcs.length - 1), false);
  $("#viewer-title").focus({ preventScroll: true });
}
function hide() {
  if (box.hidden) return;
  box.hidden = true;
  pointers.clear();
  $("#viewer-track").replaceChildren();
  behind.inert = false;
}
/** Back to the page: its strip moves to the screenshot that was open last. Gives the button of that one. */
function returnTo(buttons) {
  hide();
  const b = buttons[now.i];
  if (!b) return null;
  const strip = b.parentElement;
  strip.scrollLeft += b.getBoundingClientRect().left - strip.getBoundingClientRect().left - parseFloat(getComputedStyle(strip).paddingLeft);
  return b;
}

function animate(on) { box.classList.toggle("animate", on); }
function showShot(i, animated = true) {
  const n = now.imgs.length;
  const changed = i !== now.i;
  now.i = i;
  animate(animated);
  now.imgs.forEach((img, k) => { if (k !== i) img.style.transform = ""; });
  setZoom(1, 0, 0);
  moveTrack(0);
  $("#viewer-title").textContent = `${i + 1} of ${n}`;
  $("#viewer-title").setAttribute("aria-label", `Screenshot ${i + 1} of ${n}`);
  $("#viewer-prev").setAttribute("aria-disabled", String(i === 0));
  $("#viewer-next").setAttribute("aria-disabled", String(i === n - 1));
  if (changed && animated) say(`Screenshot ${i + 1} of ${n}`);
}
function stepShot(by) {
  const i = now.i + by;
  if (i >= 0 && i < now.imgs.length) showShot(i);
}
const moveTrack = (dx) => { $("#viewer-track").style.transform = `translateX(calc(${-100 * now.i}% + ${dx}px))`; };

// the space for the image, and the size of the picture in it at zoom 1
function shotBox() {
  const img = now.imgs[now.i];
  const slide = img.parentElement;
  const css = getComputedStyle(slide);
  const [top, bottom] = [parseFloat(css.paddingTop), parseFloat(css.paddingBottom)];
  const W = slide.clientWidth, H = slide.clientHeight - top - bottom;
  const fit = img.naturalWidth ? Math.min(W / img.naturalWidth, H / img.naturalHeight) : 0;
  return { W, H, cx: W / 2, cy: top + H / 2, w: fit ? img.naturalWidth * fit : W, h: fit ? img.naturalHeight * fit : H };
}
function setZoom(z, x, y) {
  const b = shotBox();
  const [mx, my] = [Math.max(0, (b.w * z - b.W) / 2), Math.max(0, (b.h * z - b.H) / 2)];
  Object.assign(now, { z, x: clamp(x, -mx, mx), y: clamp(y, -my, my) });
  now.imgs[now.i].style.transform = `translate(${now.x}px, ${now.y}px) scale(${z})`;
  box.style.setProperty("--shade", 1);
  box.classList.toggle("zoomed", z > 1);
  $("#viewer-zoom").setAttribute("aria-label", z > 1 ? "Zoom out" : "Zoom in");
}
// zoom so that the point of the picture under (px, py) stays there
function zoomAt(z, px, py, from = now) {
  const { cx, cy } = shotBox();
  const k = z / from.z;
  setZoom(z, px - cx - (from.px ?? px) * k + cx * k + from.x * k, py - cy - (from.py ?? py) * k + cy * k + from.y * k);
}
function toggleZoom(px, py) {
  const b = shotBox();
  animate(true);
  if (now.z > 1) return setZoom(1, 0, 0);
  // a wide screenshot on an upright phone (or the other way round) grows until it fills the screen
  zoomAt(clamp(Math.max(b.H / b.h, b.W / b.w), 2.5, MAX_ZOOM), px ?? b.cx, py ?? b.cy);
}

const pointers = new Map();
let gesture = null; // { mode, x, y, t: where and when it began, from: the zoom then }
let lastTap = { t: 0 };
function beginGesture(moved) {
  const [a, b] = [...pointers.values()];
  gesture = b
    ? { mode: "pinch", dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, from: { z: now.z, x: now.x, y: now.y, px: (a.x + b.x) / 2, py: (a.y + b.y) / 2 } }
    : { mode: now.z > 1 && moved ? "pan" : null, moved, x: a.x, y: a.y, t: performance.now(), from: { x: now.x, y: now.y } };
}
stage.addEventListener("pointerdown", (e) => {
  if (e.button || pointers.size === 2) return;
  stage.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  animate(false);
  if (pointers.size === 2) { moveTrack(0); setZoom(now.z, now.x, now.y); } // a second finger ends a swipe
  beginGesture(pointers.size === 2);
});
stage.addEventListener("pointermove", (e) => {
  if (!pointers.has(e.pointerId)) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (gesture.mode === "pinch") {
    const [a, b] = [...pointers.values()];
    return zoomAt(clamp(gesture.from.z * Math.hypot(a.x - b.x, a.y - b.y) / gesture.dist, .7, MAX_ZOOM), (a.x + b.x) / 2, (a.y + b.y) / 2, gesture.from);
  }
  const dx = e.clientX - gesture.x, dy = e.clientY - gesture.y;
  if (!gesture.mode) {
    if (Math.hypot(dx, dy) < 8) return;
    gesture.moved = true;
    gesture.mode = now.z > 1 ? "pan" : Math.abs(dx) > Math.abs(dy) ? "swipe" : "drag";
  }
  if (gesture.mode === "pan") setZoom(now.z, gesture.from.x + dx, gesture.from.y + dy);
  if (gesture.mode === "swipe") moveTrack(now.imgs[now.i + (dx < 0 ? 1 : -1)] ? dx : dx / 3); // heavier past the ends
  if (gesture.mode === "drag") {
    const down = Math.max(0, dy);
    now.imgs[now.i].style.transform = `translate(${dx * (down ? 1 : 0)}px, ${down}px) scale(${1 - Math.min(.3, down / 1500)})`;
    box.style.setProperty("--shade", 1 - Math.min(.7, down / 500));
  }
});
function endGesture(e) {
  if (!pointers.delete(e.pointerId)) return;
  if (pointers.size) return beginGesture(true); // one finger left after a pinch: it moves the picture
  const { mode, moved, x, y, t } = gesture;
  const cancelled = e.type === "pointercancel";
  const dx = e.clientX - x, dy = e.clientY - y, ms = Math.max(1, performance.now() - t);
  animate(true);
  if (mode === "swipe") {
    const far = Math.abs(dx) > stage.clientWidth / 4 || (Math.abs(dx) > 24 && Math.abs(dx) / ms > .4);
    const next = now.i - Math.sign(dx);
    return showShot(far && !cancelled && now.imgs[next] ? next : now.i);
  }
  if (mode === "drag") {
    if (!cancelled && (dy > 120 || (dy > 40 && dy / ms > .5))) return back();
    return setZoom(1, 0, 0);
  }
  if (now.z < 1.05) setZoom(1, 0, 0); // pinched smaller than the screen: spring back
  if (moved || cancelled || ms > 500) return;
  tap(e);
}
stage.addEventListener("pointerup", endGesture);
stage.addEventListener("pointercancel", endGesture);
function tap(e) {
  if (performance.now() - opened < 400) return; // the second click of a double click on the thumbnail
  const b = shotBox();
  const second = performance.now() - lastTap.t < 300 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30;
  lastTap = { t: second ? 0 : performance.now(), x: e.clientX, y: e.clientY };
  // one click with a mouse, two taps with a finger; a double click counts as one click
  if (e.pointerType === "mouse" ? second : !second && now.z > 1) return;
  const beside = Math.abs(e.clientX - b.cx) > b.w / 2 || Math.abs(e.clientY - b.cy) > b.h / 2;
  if (now.z === 1 && beside && !second) return back();
  if (e.pointerType === "mouse" || second) toggleZoom(e.clientX, e.clientY);
}
// a trackpad pinch arrives as a wheel event with ctrlKey
stage.addEventListener("wheel", (e) => {
  e.preventDefault();
  animate(false);
  if (e.ctrlKey) zoomAt(clamp(now.z * Math.exp(-e.deltaY / 100), 1, MAX_ZOOM), e.clientX, e.clientY);
  else if (now.z > 1) setZoom(now.z, now.x - e.deltaX, now.y - e.deltaY);
}, { passive: false });
document.addEventListener("keydown", (e) => {
  if (box.hidden || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "Escape") { e.preventDefault(); return back(); } // and the page below stays
  const [dx, dy] = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key] || [0, 0];
  if (dx || dy) {
    e.preventDefault();
    animate(true);
    if (now.z > 1) setZoom(now.z, now.x + dx * 80, now.y + dy * 80);
    else if (dx) stepShot(-dx);
  } else if ("+=-0".includes(e.key)) {
    e.preventDefault();
    animate(true);
    const { cx, cy } = shotBox();
    zoomAt(e.key === "0" ? 1 : clamp(now.z * (e.key === "-" ? 1 / 1.5 : 1.5), 1, MAX_ZOOM), cx, cy);
  }
});
$("#viewer-close").addEventListener("click", () => back());
$("#viewer-zoom").addEventListener("click", () => toggleZoom());
$("#viewer-prev").addEventListener("click", () => stepShot(-1));
$("#viewer-next").addEventListener("click", () => stepShot(1));
window.addEventListener("resize", () => { if (!box.hidden) showShot(now.i, false); }); // turned phone

return { show, hide, returnTo, now, shotBox, get isOpen() { return !box.hidden; }, get openFor() { return performance.now() - opened; } };
})();
