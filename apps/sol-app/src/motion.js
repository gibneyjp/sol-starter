// Motion kit: the shared pieces every animation and gesture in the app uses.
//
// The build concatenates source files, so every name here is global in the built file and starts
// with `sol` / `Sol` / `SOL_`. Nothing here touches the panel; the pure helpers (no DOM) are
// unit-tested in tests/sol-app/motion.test.mjs, which imports this file directly.
//
// Rules the helpers follow (and callers should too):
// - Animate transform and opacity only.
// - Reduced motion: the pure maths (solRubber, solSettleMs, SolVelocity, solAxisLock, SolDrag)
//   is the same either way, because finger tracking is direct manipulation and stays. The DOM
//   helpers (solFlipPlay, solGrowBars, solBurst) do nothing when solReduced() is true. Callers
//   decide what a release does under reduced motion (normally: snap, no spring or fling).
// - A gesture that goes live must hold the panel's render lock (panel/index.js _gestureStart,
//   _gestureAlive, _gestureEnd), or a re-render can replace the element under the finger.

// The app's curves, the same as the --sol-ease-* tokens in styles.js, for el.animate().
export const SOL_EASE = {
  out: "cubic-bezier(0.2, 0.8, 0.2, 1)",
  spring: "cubic-bezier(0.32, 0.72, 0, 1)",
  pop: "cubic-bezier(0.34, 1.56, 0.64, 1)",
  in: "cubic-bezier(0.4, 0, 1, 1)",
};

// Haptic types Home Assistant's companion app understands (the frontend's `haptic` window event).
export const SOL_HAPTICS = ["success", "warning", "failure", "light", "medium", "heavy", "selection"];

export function solReduced() {
  try {
    return Boolean(globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  } catch (_) {
    return false;
  }
}

export function solClamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

// Slow motion for the preview harness only (tests/sol-app/preview ?slowmo=8 sets
// globalThis.SOL_SLOWMO): every timer that sequences motion goes through solMs, and every
// animation the kit starts through solSlowAnim, so screenshots catch the in-between frames.
// In the app SOL_SLOWMO is never set: solSlow() is 1 and both are no-ops.
export function solSlow() {
  const f = Number(globalThis.SOL_SLOWMO);
  return Number.isFinite(f) && f > 1 ? f : 1;
}

export function solMs(ms) {
  return ms * solSlow();
}

export function solSlowAnim(a) {
  const f = solSlow();
  if (a && f > 1) a.playbackRate = 1 / f;
  return a;
}

// Row swipes (panel/events.js). Where the row is drawn for a finger `x` px past the slop:
// in an allowed direction it follows 1:1 up to `free` px, then rubber-bands (at most `band` px
// more); in a direction with no action it only gives a little (at most `wrong` px).
export function solRowOffset(x, allowed, { free = 100, band = 120, wrong = 40 } = {}) {
  if (!x) return 0;
  if (!allowed) return solRubber(x, wrong);
  const a = Math.abs(x);
  return a <= free ? x : Math.sign(x) * (free + solRubber(a - free, band));
}

// Whether releasing a row swipe acts: past `threshold` px, or a flick (at least `flickV` px/ms
// toward the action, at least `flickMin` px out). `x` and `v` are signed; only an allowed
// direction can act. With `dx`/`dy` (the whole movement since the finger went down) a flick is
// measured by |dx| instead of x, and has to be mostly sideways: |dx| at least `flickRatio` times |dy| (rows: 2, so a brisk slanted
// scroll that happened to lock sideways never checks a habit off).
export function solRowCommit(
  x,
  v,
  allowed,
  { threshold = 80, flickV = 0.5, flickMin = 40, dx = null, dy = null, flickRatio = 0 } = {},
) {
  if (!allowed || !x) return false;
  const a = Math.abs(x);
  if (a >= threshold) return true;
  if (flickRatio > 0 && dx != null && dy != null && Math.abs(dx) < flickRatio * Math.abs(dy)) return false;
  // The flick's length: the whole movement when given, else the offset past the slop.
  const len = dx != null ? Math.abs(dx) : a;
  return len >= flickMin && Math.sign(v) === Math.sign(x) && Math.abs(v) >= flickV;
}

// A live gesture whose pointer is provably gone, judged when a new pointerdown
// arrives: `live` is { pid, connected } (connected false: the dragged element left the page),
// `down` the new event's { pointerId, isPrimary }. A primary pointer means no other pointer is
// down (a real second finger is never primary); the same pointer id again means it lifted.
export function solGestureStale(live, down = {}) {
  if (!live) return false;
  if (live.connected === false) return true;
  if (down.isPrimary === true) return true;
  return live.pid != null && down.pointerId != null && down.pointerId === live.pid;
}

// iOS rubber band: past an edge the content follows less and less, never beyond `limit` px.
// Sign is kept: solRubber(-x, l) === -solRubber(x, l). c is the iOS constant 0.55.
export function solRubber(x, limit, c = 0.55) {
  if (!(limit > 0) || !Number.isFinite(x) || x === 0) return 0;
  const r = (1 - 1 / ((Math.abs(x) * c) / limit + 1)) * limit;
  return x < 0 ? -r : r;
}

// Distance past a slop: 0 inside it, then measured from its edge (no jump when a drag locks).
export function solPastSlop(d, slop) {
  const a = Math.abs(d);
  return a <= slop ? 0 : Math.sign(d) * (a - slop);
}

// 0 to 1: how far toward a commit threshold a drag is (write it as --p for progressive reveals).
export function solProgress(x, threshold) {
  return threshold > 0 ? Math.min(Math.abs(x) / threshold, 1) : 1;
}

// How long a release should take to cover `dist` px when the finger left at `v` px/ms: the
// ease-out curves start about 4x their average speed, so this matches the finger's speed.
export function solSettleMs(dist, v, min = 160, max = 360) {
  return solClamp((4 * Math.abs(dist)) / Math.max(Math.abs(v) || 0, 0.6), min, max);
}

// Sheets. Where a sheet sits for a finger `dy` px below where its drag began: down follows the
// finger, up stretches a little (rubber band, always under `band` px). solSheetDismiss: letting go
// there closes it when past min(140 px, 30% of its height), or on a downward flick (> 0.5 px/ms)
// once past 24 px. `v` is the finger's velocity (SolVelocity, 0 after a pause).
export function solSheetOffset(dy, band = 28) {
  return dy >= 0 ? dy : solRubber(dy, band);
}

export function solSheetDismiss(dy, v, height) {
  return dy > Math.min(140, height * 0.3) || (v > 0.5 && dy > 24);
}

// The routine player's step card leans with the drag: x/24 degrees, at most 8 either way.
export function solCardTilt(x) {
  return solClamp(x / 24, -8, 8);
}

// Drag to reorder. The slot a dragged item would drop into: `mids` are the items' resting
// midpoints top to bottom, `from` the dragged one's index, `y` its midpoint now. It passes a
// neighbour once its middle crosses the neighbour's middle. solMove: the list after the drop.
export function solReorderIndex(mids, from, y) {
  let to = from;
  for (let i = from + 1; i < mids.length; i++) if (y > mids[i]) to = i;
  for (let i = from - 1; i >= 0; i--) if (y < mids[i]) to = i;
  return to;
}

// The same for items of different heights: `rects` are the items' resting { top, bottom },
// `dy` how far the dragged one has moved. Moving down, it passes a neighbour once its bottom edge
// crosses that neighbour's middle; moving up, once its top edge does. So a tall item still reaches
// the first or last slot when it is held against that end of the list.
export function solReorderTo(rects, from, dy) {
  const r = rects[from];
  if (!r) return from;
  const top = r.top + dy;
  const bottom = r.bottom + dy;
  const mid = (x) => (x.top + x.bottom) / 2;
  let to = from;
  if (dy > 0) for (let i = from + 1; i < rects.length; i++) if (bottom > mid(rects[i])) to = i;
  if (dy < 0) for (let i = from - 1; i >= 0; i--) if (top < mid(rects[i])) to = i;
  return to;
}

export function solMove(list, from, to) {
  const out = list.slice();
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item);
  return out;
}

// Tab swipes. `order` is the tab bar's order of tab ids. solTabNeighbour: the tab a drag of
// `dx` px leads to (finger left = the next tab to the right), or null at an end.
// solTabDir: +1 when `to` is right of `from` in the bar, -1 left, 0 same or unknown.
// solTabOffset: where the page is drawn for a finger `dx` px past the slop: 0.85x with a tab to
// go to, a rubber band (under 60 px) at an end. solTabCommit: letting go switches past a third of
// the width `w`, or on a flick (>= 0.45 px/ms the same way, at least 48 px out).
export function solTabNeighbour(order, current, dx) {
  const i = order.indexOf(current);
  if (i < 0 || !dx) return null;
  return order[i + (dx < 0 ? 1 : -1)] ?? null;
}

export function solTabDir(order, from, to) {
  const a = order.indexOf(from);
  const b = order.indexOf(to);
  return a < 0 || b < 0 || a === b ? 0 : b > a ? 1 : -1;
}

export function solTabOffset(dx, hasNeighbour) {
  return hasNeighbour ? 0.85 * dx : solRubber(dx, 60);
}

export function solTabCommit(dx, v, w, { frac = 1 / 3, flickV = 0.45, flickMin = 48 } = {}) {
  const a = Math.abs(dx);
  if (!dx || !(w > 0)) return false;
  if (a >= w * frac) return true;
  return a >= flickMin && Math.sign(v) === Math.sign(dx) && Math.abs(v) >= flickV;
}

// Pull to refresh. `top` is the scroller's scrollTop (negative while iOS rubber-bands past
// the top). solPull: the pull in px, its share of the threshold (0 to 1.4) and whether letting
// go now refreshes. solPullY: where the mascot row (height `h`) sits, relative to the top of the
// content, so it is centred in the gap the pull opens between the status bar (`inset` px) and the
// content (which starts `pad` px down, plus the pull).
export function solPull(top, threshold = 70) {
  const px = Math.max(0, -(Number(top) || 0));
  return { px, p: solClamp(px / threshold, 0, 1.4), armed: px >= threshold };
}

export function solPullY(px, inset, pad, h = 32) {
  return (inset - pad - px) / 2 - h / 2;
}

// Which axis a drag belongs to, or null while undecided.
//   primary "x": returns "x" once |dx| >= slop and |dx| > ratio * |dy|; returns "y" once
//   |dy| >= slop first (the drag is a scroll; give up). primary "y" swaps the roles (sheets:
//   solAxisLock(dx, dy, 6, 1, "y")).
export function solAxisLock(dx, dy, slop = 10, ratio = 1.2, primary = "x") {
  const [p, o] = primary === "y" ? [Math.abs(dy), Math.abs(dx)] : [Math.abs(dx), Math.abs(dy)];
  const other = primary === "y" ? "x" : "y";
  if (p >= slop && p > ratio * o) return primary;
  if (o >= slop) return other;
  return null;
}

// Velocity of one coordinate over the last `windowMs` (px/ms, signed). A finger that paused
// longer than `staleMs` before lifting has velocity 0, so a slow drag never counts as a flick.
// Times default to performance.now(); tests pass their own.
export class SolVelocity {
  constructor(windowMs = 100, staleMs = 60) {
    this.windowMs = windowMs;
    this.staleMs = staleMs;
    this.samples = [];
  }

  add(pos, t = solNow()) {
    const s = this.samples;
    s.push({ p: pos, t });
    while (s.length > 2 && s[1].t <= t - this.windowMs) s.shift();
    return this;
  }

  value(now = solNow()) {
    const s = this.samples;
    if (s.length < 2) return 0;
    const last = s[s.length - 1];
    if (now - last.t > this.staleMs) return 0;
    // The oldest sample inside the window (or the one just before it, so two samples always span).
    const first = s[0];
    const dt = last.t - first.t;
    return dt > 0 ? (last.p - first.p) / dt : 0;
  }

  reset() {
    this.samples = [];
    return this;
  }
}

export function solNow() {
  return globalThis.performance?.now?.() ?? Date.now();
}

// One finger's drag: offsets, the axis lock and both velocities. No DOM; feed it coordinates.
//   const d = new SolDrag(e.clientX, e.clientY, { slop: 10, ratio: 1.2 });
//   on move:  d.move(e.clientX, e.clientY)   -> d.axis is null until decided, then "x" or "y"
//   d.dx, d.dy        raw offsets from the start
//   d.tx, d.ty        offsets past the slop (use these to move things: no jump at lock)
//   d.vx(), d.vy()    px/ms over the last 100 ms (0 if the finger rested > 60 ms)
// Options: slop (10), ratio (1.2), primary ("x" or "y"), t (start time, for tests).
export class SolDrag {
  constructor(x, y, { slop = 10, ratio = 1.2, primary = "x", t = solNow() } = {}) {
    this.x0 = x;
    this.y0 = y;
    this.slop = slop;
    this.ratio = ratio;
    this.primary = primary;
    this.dx = 0;
    this.dy = 0;
    this.axis = null;
    this._vx = new SolVelocity().add(x, t);
    this._vy = new SolVelocity().add(y, t);
  }

  move(x, y, t = solNow()) {
    this.dx = x - this.x0;
    this.dy = y - this.y0;
    this._vx.add(x, t);
    this._vy.add(y, t);
    if (!this.axis) this.axis = solAxisLock(this.dx, this.dy, this.slop, this.ratio, this.primary);
    return this.axis;
  }

  get tx() {
    return solPastSlop(this.dx, this.slop);
  }

  get ty() {
    return solPastSlop(this.dy, this.slop);
  }

  vx(now = solNow()) {
    return this._vx.value(now);
  }

  vy(now = solNow()) {
    return this._vy.value(now);
  }
}

// Navigator.vibrate pattern for a haptic type (Android; iOS WebKit has no vibrate).
export function solVibratePattern(type) {
  if (type === "success") return [8, 40, 8];
  if (type === "warning") return [12, 60, 12];
  if (type === "failure") return [14, 50, 14, 50, 14];
  if (type === "selection") return 5;
  if (type === "heavy") return 20;
  if (type === "medium") return 14;
  return 10;
}

// Fires Home Assistant's `haptic` window event, which the companion app turns into a real iOS
// haptic (frontend: attachExternalToApp forwards {type: "haptic", payload: {hapticType}}), and
// vibrates where the browser can. Unknown types become "light". Not motion: reduced motion keeps
// it (iOS has its own system haptics switch).
export function solHaptic(type = "light") {
  const t = SOL_HAPTICS.includes(type) ? type : "light";
  try {
    globalThis.dispatchEvent?.(new CustomEvent("haptic", { detail: t, bubbles: true, composed: true }));
  } catch (_) {
    /* no window */
  }
  try {
    // Skipped until the page has been touched (Chrome refuses and warns otherwise).
    if (globalThis.navigator?.userActivation?.hasBeenActive !== false)
      globalThis.navigator?.vibrate?.(solVibratePattern(t));
  } catch (_) {
    /* not supported */
  }
  return t;
}

// FLIP (First, Last, Invert, Play) for list reflow: capture positions before a DOM patch, then
// play each moved element from its old place to its new one.
//   const prev = solFlipCapture(root, "[data-flip]");   before the patch
//   solFlipPlay(prev, root, "[data-flip]");             after it
// Elements are keyed by data-flip, else "sec:" + data-sec, else skipped. At most `cap` are read.
export function solFlipKey(el) {
  return el.dataset?.flip || (el.dataset?.sec ? `sec:${el.dataset.sec}` : null);
}

export function solFlipCapture(root, sel, cap = 60) {
  const map = new Map();
  if (!root?.querySelectorAll) return map;
  for (const el of root.querySelectorAll(sel)) {
    if (map.size >= cap) break;
    const key = solFlipKey(el);
    if (key && !map.has(key)) map.set(key, el.getBoundingClientRect().top);
  }
  return map;
}

// Plays the moves. Elements present before and after that moved 1 px or more glide from their old
// top over `duration` ms; new [data-flip] keys fade and grow in (opacity 0 -> 1, scale .98 -> 1,
// 200 ms) unless `enter` is false. Returns how many animations started. No-op under reduced
// motion, without Element.animate, or when `prev` is empty.
// Nested keys (a row inside a section that moved too) play only their own share of the move: a
// child's delta minus the delta its nearest animated ancestor already gives it.
export function solFlipPlay(
  prev,
  root,
  sel,
  { duration = 260, easing = SOL_EASE.out, enter = true, cap = 60 } = {},
) {
  if (!prev?.size || !root?.querySelectorAll || solReduced()) return 0;
  const items = [];
  const seen = new Set();
  for (const el of root.querySelectorAll(sel)) {
    if (seen.size >= cap) break;
    const key = solFlipKey(el);
    if (!key || seen.has(key) || typeof el.animate !== "function") continue;
    seen.add(key);
    // A flip still running from the last patch is replaced; the capture already saw where it was.
    for (const a of el.getAnimations?.() || []) if (a.id === "sol-flip") a.cancel();
    items.push({ el, key });
  }
  // All reads, then all writes (one layout).
  for (const it of items)
    if (prev.has(it.key)) it.delta = prev.get(it.key) - it.el.getBoundingClientRect().top;
  const moved = new Map();
  let n = 0;
  for (const it of items) {
    const { el } = it;
    if (it.delta != null) {
      let d = it.delta;
      for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
        if (moved.has(p)) {
          d -= moved.get(p);
          break;
        }
      }
      if (Math.abs(d) < 1) continue;
      moved.set(el, it.delta);
      const a = solSlowAnim(
        el.animate([{ transform: `translateY(${d}px)` }, { transform: "none" }], { duration, easing }),
      );
      a.id = "sol-flip";
      n += 1;
    } else if (enter && el.dataset.flip) {
      const a = solSlowAnim(
        el.animate(
          [
            { opacity: 0, transform: "scale(0.98)" },
            { opacity: 1, transform: "none" },
          ],
          { duration: 200, easing },
        ),
      );
      a.id = "sol-flip";
      n += 1;
    }
  }
  return n;
}

// Bars that change length grow to it instead of jumping. Bars are matched by their order inside
// `root` (a section is re-created by a patch, so elements cannot be compared).
//   const prev = solBarCapture(root);   before the patch: widths in %, in document order
//   solGrowBars(prev, root);            after it: each changed, non-zero bar scales from old/new
export const SOL_BAR_SEL = ".progress > i, .bar i, .hero-bar > i";

export function solBarWidth(el) {
  const w = parseFloat(el?.style?.width);
  return Number.isFinite(w) ? w : null;
}

export function solBarCapture(root, sel = SOL_BAR_SEL) {
  return root?.querySelectorAll ? [...root.querySelectorAll(sel)].map(solBarWidth) : [];
}

export function solGrowBars(prev, root, sel = SOL_BAR_SEL, { duration = 420, easing = SOL_EASE.out } = {}) {
  if (!prev?.length || !root?.querySelectorAll || solReduced()) return 0;
  let n = 0;
  [...root.querySelectorAll(sel)].forEach((el, i) => {
    const from = prev[i];
    const to = solBarWidth(el);
    if (from == null || !to || from === to || typeof el.animate !== "function") return;
    solSlowAnim(
      el.animate(
        [
          { transform: `scaleX(${from / to})`, transformOrigin: "left center" },
          { transform: "none", transformOrigin: "left center" },
        ],
        { duration, easing },
      ),
    );
    n += 1;
  });
  return n;
}

// Sticker burst for the big moments: `count` small outlined stickers fly out from (x, y) (viewport
// px) and fall away, in a fixed .fx layer appended to `root` (the shadow root; CSS in styles.js),
// removed after about a second. Returns the layer, or null under reduced motion.
// opts: count (12), spread [70, 140] px, rng (Math.random; tests pass their own).
export const SOL_BURST_COLOURS = ["c-sun", "c-mint", "c-sky", "c-pink"];

export function solBurstParticles(count = 12, { spread = [70, 140], rng = Math.random } = {}) {
  return Array.from({ length: count }, (_, i) => {
    const angle = ((i + rng() * 0.6) / count) * Math.PI * 2;
    const dist = spread[0] + rng() * (spread[1] - spread[0]);
    return {
      cls: `${SOL_BURST_COLOURS[i % SOL_BURST_COLOURS.length]}${i % 3 === 2 ? " sq" : ""}`,
      dx: Math.round(Math.cos(angle) * dist),
      dy: Math.round(Math.sin(angle) * dist),
      rot: Math.round((rng() * 2 - 1) * 180),
      size: 10 + Math.round(rng() * 4),
      ms: 700 + Math.round(rng() * 200),
    };
  });
}

export function solBurst(root, x, y, opts = {}) {
  if (!root?.appendChild || solReduced() || !globalThis.document) return null;
  const layer = document.createElement("div");
  layer.className = "fx";
  layer.setAttribute("aria-hidden", "true");
  for (const p of solBurstParticles(opts.count ?? 12, opts)) {
    const el = document.createElement("i");
    el.className = p.cls;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.width = el.style.height = `${p.size}px`;
    layer.appendChild(el);
    solSlowAnim(
      el.animate?.(
        [
          { transform: "translate(-50%, -50%) scale(1)", opacity: 1 },
          {
            transform: `translate(calc(-50% + ${p.dx}px), calc(-50% + ${p.dy}px)) rotate(${p.rot * 0.7}deg) scale(0.8)`,
            opacity: 1,
            offset: 0.7,
          },
          {
            transform: `translate(calc(-50% + ${p.dx}px), calc(-50% + ${p.dy + 30}px)) rotate(${p.rot}deg) scale(0.6)`,
            opacity: 0,
          },
        ],
        { duration: p.ms, easing: SOL_EASE.out, fill: "forwards" },
      ),
    );
  }
  root.appendChild(layer);
  setTimeout(() => layer.remove(), solMs(1000));
  return layer;
}
