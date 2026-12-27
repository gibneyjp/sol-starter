// Unit tests for the motion kit (apps/sol-app/src/motion.js): the pure gesture maths, haptics and
// the FLIP / bar helpers against tiny fake elements. Run: node tests/sol-app/motion.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  SOL_EASE,
  SOL_HAPTICS,
  solRubber,
  solPastSlop,
  solProgress,
  solSettleMs,
  solAxisLock,
  SolVelocity,
  SolDrag,
  solVibratePattern,
  solHaptic,
  solFlipCapture,
  solFlipPlay,
  solBarCapture,
  solGrowBars,
  solBurstParticles,
  solRowOffset,
  solRowCommit,
  solSlow,
  solMs,
  solSlowAnim,
  solSheetOffset,
  solSheetDismiss,
  solCardTilt,
  solReorderIndex,
  solReorderTo,
  solGestureStale,
  solMove,
  solTabNeighbour,
  solTabDir,
  solTabOffset,
  solTabCommit,
  solPull,
  solPullY,
} from "../../apps/sol-app/src/motion.js";

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

// The curves match the CSS tokens in styles.js.
const css = readFileSync(new URL("../../apps/sol-app/src/styles.js", import.meta.url), "utf8");
for (const [name, value] of Object.entries({
  out: SOL_EASE.out,
  spring: SOL_EASE.spring,
  pop: SOL_EASE.pop,
})) {
  assert.ok(
    css.includes(`--sol-ease-${name}: ${value};`),
    `SOL_EASE.${name} differs from --sol-ease-${name}`,
  );
}

// Rubber band: 0 at 0, sign kept, monotonic, never reaches the limit.
assert.equal(solRubber(0, 40), 0);
near(solRubber(40, 40), (1 - 1 / 1.55) * 40);
near(solRubber(-40, 40), -solRubber(40, 40));
assert.ok(solRubber(20, 40) < solRubber(60, 40));
assert.ok(solRubber(1e6, 40) < 40 && solRubber(1e6, 40) > 39.9);
assert.ok(solRubber(10, 40) < 10); // always less than the finger moved
assert.equal(solRubber(10, 0), 0);
assert.equal(solRubber(Number.NaN, 40), 0);

// Slop: nothing inside it, then measured from its edge (no jump at the lock).
assert.equal(solPastSlop(9, 10), 0);
assert.equal(solPastSlop(10, 10), 0);
assert.equal(solPastSlop(14, 10), 4);
assert.equal(solPastSlop(-30, 10), -20);

assert.equal(solProgress(40, 80), 0.5);
assert.equal(solProgress(-200, 80), 1);
assert.equal(solProgress(5, 0), 1);

// Settle time follows the fling: fast is short, slow is capped, never outside [min, max].
assert.equal(solSettleMs(150, 3), 200); // 4 x 150 / 3
assert.equal(solSettleMs(300, 3), 360); // 400 capped at max
assert.equal(solSettleMs(100, 4), 160); // 100 ms would be too quick: clamped to min
assert.equal(solSettleMs(600, 0), 360); // a release at rest uses the slowest settle
assert.equal(solSettleMs(-120, -2), 240); // signs ignored
assert.equal(solSettleMs(120, 2, 100, 200), 200);

// Axis lock, rows (slop 10, ratio 1.2) and tabs (12, 1.6).
assert.equal(solAxisLock(4, 0), null);
assert.equal(solAxisLock(9, 2), null);
assert.equal(solAxisLock(11, 2), "x");
assert.equal(solAxisLock(-11, 2), "x");
assert.equal(solAxisLock(11, 9.5), null); // not clearly horizontal yet, not a scroll yet
assert.equal(solAxisLock(3, 10), "y"); // vertical first: give up
assert.equal(solAxisLock(15, 14), "y");
assert.equal(solAxisLock(13, 9, 12, 1.6), null);
assert.equal(solAxisLock(20, 8, 12, 1.6), "x");
// Sheets: vertical primary.
assert.equal(solAxisLock(2, 7, 6, 1, "y"), "y");
assert.equal(solAxisLock(7, 3, 6, 1, "y"), "x");

// Velocity: 100 ms window, 0 when the finger rested more than 60 ms.
const v = new SolVelocity();
for (let i = 0; i <= 10; i++) v.add(i * 8, i * 16); // 0.5 px/ms
near(v.value(160), 0.5);
assert.equal(v.value(160 + 61), 0); // paused before lifting: no flick
assert.equal(new SolVelocity().add(5, 0).value(0), 0); // one sample
const w = new SolVelocity();
w.add(0, 0).add(0, 200).add(50, 216).add(100, 232); // slow, then a quick flick at the end
assert.ok(w.value(232) > 0.4, `flick velocity ${w.value(232)}`);
assert.ok(w.samples.length <= 4);
assert.equal(w.reset().value(232), 0);

// SolDrag: lock, past-slop offsets, velocity.
const d = new SolDrag(100, 300, { t: 0 });
assert.equal(d.move(104, 301, 16), null);
assert.equal(d.tx, 0);
assert.equal(d.move(130, 302, 32), "x");
assert.equal(d.dx, 30);
assert.equal(d.tx, 20);
assert.equal(d.move(130, 340, 48), "x"); // the lock never changes once decided
assert.ok(d.vx(48) > 0);
const s = new SolDrag(0, 0, { t: 0, slop: 6, ratio: 1, primary: "y" });
assert.equal(s.move(1, 8, 16), "y");
assert.equal(s.ty, 2);

// Haptics: the HA `haptic` window event with the type as detail, plus a vibrate pattern.
assert.deepEqual(SOL_HAPTICS, ["success", "warning", "failure", "light", "medium", "heavy", "selection"]);
assert.deepEqual(solVibratePattern("success"), [8, 40, 8]);
assert.equal(solVibratePattern("light"), 10);
{
  const events = [];
  const vibes = [];
  const realDispatch = globalThis.dispatchEvent;
  globalThis.dispatchEvent = (e) => events.push([e.type, e.detail]);
  const nav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    value: { vibrate: (p) => vibes.push(p) },
    configurable: true,
  });
  assert.equal(solHaptic("success"), "success");
  assert.equal(solHaptic("bogus"), "light");
  assert.equal(solHaptic(), "light");
  assert.deepEqual(events, [
    ["haptic", "success"],
    ["haptic", "light"],
    ["haptic", "light"],
  ]);
  assert.deepEqual(vibes, [[8, 40, 8], 10, 10]);
  // Before the page was touched the browser refuses vibrate; the event still fires.
  Object.defineProperty(globalThis, "navigator", {
    value: { userActivation: { hasBeenActive: false }, vibrate: (p) => vibes.push(p) },
    configurable: true,
  });
  solHaptic("failure");
  assert.equal(vibes.length, 3);
  assert.deepEqual(events.at(-1), ["haptic", "failure"]);
  // No vibrate at all (iOS): no throw.
  Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });
  solHaptic("selection");
  if (nav) Object.defineProperty(globalThis, "navigator", nav);
  else delete globalThis.navigator;
  globalThis.dispatchEvent = realDispatch;
}

// FLIP and bars against fake elements (top positions and inline widths are all they read).
const fake = (data, top, width) => {
  const el = { dataset: data, top, style: { width }, anims: [] };
  el.getBoundingClientRect = () => ({ top: el.top });
  el.getAnimations = () => el.anims;
  el.animate = (frames, opts) => {
    const a = {
      frames,
      opts,
      id: "",
      cancel() {
        a.cancelled = true;
      },
    };
    el.anims.push(a);
    return a;
  };
  return el;
};
const rootOf = (els) => ({ querySelectorAll: () => els });
{
  const a = fake({ flip: "t:1" }, 100);
  const b = fake({ flip: "t:2" }, 148);
  const c = fake({ sec: "foot" }, 300);
  const prev = solFlipCapture(rootOf([a, b, c]), "*");
  assert.deepEqual(
    [...prev],
    [
      ["t:1", 100],
      ["t:2", 148],
      ["sec:foot", 300],
    ],
  );
  assert.equal(solFlipCapture(rootOf([a, b, c]), "*", 2).size, 2);
  // t:1 left; t:2 moved up a row; the foot moved up too; t:3 is new.
  const b2 = fake({ flip: "t:2" }, 100);
  const c2 = fake({ sec: "foot" }, 252);
  const n = fake({ flip: "t:3" }, 148);
  const still = fake({ flip: "t:9" }, 500);
  prev.set("t:9", 500.4);
  assert.equal(solFlipPlay(prev, rootOf([b2, n, c2, still]), "*"), 3);
  assert.deepEqual(b2.anims[0].frames, [{ transform: "translateY(48px)" }, { transform: "none" }]);
  assert.equal(b2.anims[0].opts.duration, 260);
  assert.equal(b2.anims[0].id, "sol-flip");
  assert.equal(n.anims[0].frames[0].opacity, 0);
  assert.equal(still.anims.length, 0); // under 1 px: no animation
  // A second patch cancels the first flip before measuring.
  const again = new Map([["t:2", 120]]);
  solFlipPlay(again, rootOf([b2]), "*");
  assert.equal(b2.anims[0].cancelled, true);
  assert.equal(solFlipPlay(new Map(), rootOf([b2]), "*"), 0);
}
{
  const bars = [fake({}, 0, "30%"), fake({}, 0, "50%"), fake({}, 0, "0%")];
  const prev = solBarCapture(rootOf(bars));
  assert.deepEqual(prev, [30, 50, 0]);
  const next = [fake({}, 0, "60%"), fake({}, 0, "50%"), fake({}, 0, "0%"), fake({}, 0, "20%")];
  assert.equal(solGrowBars(prev, rootOf(next)), 1);
  assert.equal(next[0].anims[0].frames[0].transform, "scaleX(0.5)");
  assert.equal(next[0].anims[0].opts.duration, 420);
}

// Row swipes: offsets past the slop, the rubber band and the commit rule.
{
  assert.equal(solRowOffset(0, true), 0);
  assert.equal(solRowOffset(20, true), 20); // 1:1 up to 100 px
  assert.equal(solRowOffset(-79, true), -79);
  assert.equal(solRowOffset(100, true), 100);
  const far = solRowOffset(300, true);
  assert.ok(far > 100 && far < 220, `rubber ${far}`); // past 100 it gives less, never past 220
  assert.ok(solRowOffset(150, true) - 100 < 50);
  near(solRowOffset(-300, true), -far);
  const wrong = solRowOffset(200, false);
  assert.ok(wrong > 0 && wrong < 40, `wrong way ${wrong}`); // no action that way: about 25 px at most
  // Commit: past 80 px, or a flick of 0.5 px/ms toward the action from 40 px out.
  assert.equal(solRowCommit(81, 0, true), true);
  assert.equal(solRowCommit(79, 0, true), false);
  assert.equal(solRowCommit(-85, 0, true), true);
  assert.equal(solRowCommit(45, 0.6, true), true);
  assert.equal(solRowCommit(45, 0.4, true), false);
  assert.equal(solRowCommit(35, 2, true), false); // too short for a flick
  assert.equal(solRowCommit(45, -0.8, true), false); // flicked back toward home
  assert.equal(solRowCommit(-50, -0.7, true), true);
  assert.equal(solRowCommit(120, 1, false), false); // no action that way
}

// Slow motion (preview ?slowmo only): 1 unless SOL_SLOWMO > 1.
{
  assert.equal(solSlow(), 1);
  assert.equal(solMs(320), 320);
  const a = { playbackRate: 1 };
  solSlowAnim(a);
  assert.equal(a.playbackRate, 1);
  globalThis.SOL_SLOWMO = 8;
  assert.equal(solMs(320), 2560);
  solSlowAnim(a);
  assert.equal(a.playbackRate, 1 / 8);
  globalThis.SOL_SLOWMO = 0.5; // below 1 is ignored
  assert.equal(solSlow(), 1);
  delete globalThis.SOL_SLOWMO;
}

// FLIP with nesting: a row inside a section that moved by the same amount plays nothing of its
// own; a row that moved further than its section plays only the difference.
{
  const sec = fake({ sec: "upnext" }, 400);
  const rowA = fake({ flip: "habit:1" }, 450);
  const rowB = fake({ flip: "habit:2" }, 498);
  rowA.parentElement = sec;
  rowB.parentElement = sec;
  const prev = new Map([
    ["sec:upnext", 448],
    ["habit:1", 498],
    ["habit:2", 594],
  ]);
  assert.equal(solFlipPlay(prev, rootOf([sec, rowA, rowB]), "*"), 2);
  assert.equal(sec.anims[0].frames[0].transform, "translateY(48px)");
  assert.equal(rowA.anims.length, 0); // moved with its section
  assert.equal(rowB.anims[0].frames[0].transform, "translateY(48px)"); // 96 - 48
}

// Burst particles: count, colours from the sticker classes, distances inside the spread.
{
  let seed = 1;
  const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const ps = solBurstParticles(12, { rng });
  assert.equal(ps.length, 12);
  for (const p of ps) {
    const dist = Math.hypot(p.dx, p.dy);
    assert.ok(dist >= 69 && dist <= 141, `distance ${dist}`);
    assert.match(p.cls, /^c-(sun|mint|sky|pink)( sq)?$/);
    assert.ok(p.ms >= 700 && p.ms <= 900);
    assert.ok(p.size >= 10 && p.size <= 14);
  }
}

// Sheets: down follows the finger, up stretches under 28 px; closing thresholds.
{
  assert.equal(solSheetOffset(0), 0);
  assert.equal(solSheetOffset(90), 90);
  assert.ok(solSheetOffset(-30) < 0 && solSheetOffset(-30) > -28);
  assert.ok(solSheetOffset(-400) > -28 && solSheetOffset(-400) < solSheetOffset(-30));
  // Distance: min(140, 30% of the height).
  assert.equal(solSheetDismiss(141, 0, 800), true);
  assert.equal(solSheetDismiss(139, 0, 800), false);
  assert.equal(solSheetDismiss(91, 0, 300), true);
  // A flick past 24 px closes; a pause (v 0) at 50 px does not; a flick up never does.
  assert.equal(solSheetDismiss(30, 0.8, 800), true);
  assert.equal(solSheetDismiss(20, 0.8, 800), false);
  assert.equal(solSheetDismiss(50, 0, 800), false);
  assert.equal(solSheetDismiss(50, -1, 800), false);
}

// Player card tilt: x/24 degrees, capped at 8.
assert.equal(solCardTilt(48), 2);
assert.equal(solCardTilt(-480), -8);
assert.equal(solCardTilt(1000), 8);

// Reorder: middles at 50, 150, 250; dragging the first past the second's middle and the
// third's middle; dragging the last up.
{
  const mids = [50, 150, 250];
  assert.equal(solReorderIndex(mids, 0, 60), 0);
  assert.equal(solReorderIndex(mids, 0, 151), 1);
  assert.equal(solReorderIndex(mids, 0, 260), 2);
  assert.equal(solReorderIndex(mids, 2, 140), 1);
  assert.equal(solReorderIndex(mids, 2, 10), 0);
  assert.deepEqual(solMove([1, 2, 3], 0, 2), [2, 3, 1]);
  assert.deepEqual(solMove([1, 2, 3], 2, 0), [3, 1, 2]);
  assert.deepEqual(solMove([1, 2, 3], 1, 1), [1, 2, 3]);
}

// Tab swipes: neighbours in tab bar order, ends, direction, follow and commit rules.
{
  // Plan · Manage · (+) · Progress · Home.
  const order = ["plan", "manage", "progress", "home"];
  assert.equal(solTabNeighbour(order, "plan", -50), "manage"); // finger left: the tab to the right
  assert.equal(solTabNeighbour(order, "manage", 50), "plan");
  assert.equal(solTabNeighbour(order, "manage", -50), "progress");
  assert.equal(solTabNeighbour(order, "plan", 50), null); // an end
  assert.equal(solTabNeighbour(order, "home", -50), null);
  assert.equal(solTabNeighbour(order, "home", 0), null);
  assert.equal(solTabNeighbour(order, "nope", -50), null);
  assert.equal(solTabDir(order, "plan", "home"), 1);
  assert.equal(solTabDir(order, "progress", "plan"), -1);
  assert.equal(solTabDir(order, "plan", "plan"), 0);
  near(solTabOffset(-100, true), -85);
  assert.ok(Math.abs(solTabOffset(500, false)) < 60 && solTabOffset(500, false) > 0); // rubber band
  assert.ok(solTabOffset(-500, false) < 0);
  // A third of 390 is 130: 131 commits, 129 at rest does not; a flick from 48 px commits only
  // in the drag's own direction; nothing commits at 0.
  assert.equal(solTabCommit(-131, 0, 390), true);
  assert.equal(solTabCommit(129, 0, 390), false);
  assert.equal(solTabCommit(-50, -0.5, 390), true);
  assert.equal(solTabCommit(-50, 0.5, 390), false);
  assert.equal(solTabCommit(-40, -2, 390), false);
  assert.equal(solTabCommit(0, 1, 390), false);
  assert.equal(solTabCommit(200, 0, 0), false);
}

// Pull to refresh: only a negative scrollTop pulls; armed at 70 px; ratio capped at 1.4.
{
  assert.deepEqual(solPull(120), { px: 0, p: 0, armed: false });
  assert.deepEqual(solPull(-35), { px: 35, p: 0.5, armed: false });
  assert.equal(solPull(-70).armed, true);
  assert.equal(solPull(-69.5).armed, false);
  assert.equal(solPull(-500).p, 1.4);
  assert.equal(solPull(undefined).px, 0);
  // Centred in the gap: status bar 59 px, content padding 67 px, pulled 70: the gap runs from 59
  // to 137 (relative to the content top: -78 to 0), so a 32 px row starts at -55.
  assert.equal(solPullY(70, 59, 67, 32), -55);
  assert.equal(solPullY(0, 59, 67, 32), -20);
}

console.log("motion: ok");

// A row flick needs the whole movement at least 48 px and at least 2:1 sideways.
{
  const row = (x, v, dx, dy) => solRowCommit(x, v, true, { flickMin: 48, dx, dy, flickRatio: 2 });
  assert.equal(row(50, 0.8, 60, 50), false); // 40 degree diagonal flick
  assert.equal(row(50, 0.8, 60, 20), true); // mostly sideways
  assert.equal(row(36, 0.8, 46, 0), false); // too short
  assert.equal(row(85, 0, 95, 60), true); // past the threshold always acts
  // Rows (10 px, 1.5:1) still lock before the tab swipe (12 px, 1.6:1); 60 right 50 up is a scroll.
  assert.equal(solAxisLock(10, 6, 10, 1.5), "x");
  assert.equal(solAxisLock(10, 6, 12, 1.6), null);
  const d = new SolDrag(0, 0, { slop: 10, ratio: 1.5 });
  let axis = null;
  for (let i = 1; i <= 6 && !axis; i++) axis = d.move(10 * i, (-50 * i) / 6);
  assert.equal(axis, "y");
}

// A new pointerdown shows when a live gesture's pointer is gone.
assert.equal(solGestureStale(null, { isPrimary: true }), false);
assert.equal(solGestureStale({ pid: 1, connected: true }, { pointerId: 2, isPrimary: false }), false); // second finger
assert.equal(solGestureStale({ pid: 1, connected: true }, { pointerId: 2, isPrimary: true }), true);
assert.equal(solGestureStale({ pid: 1, connected: true }, { pointerId: 1, isPrimary: false }), true);
assert.equal(solGestureStale({ pid: 1, connected: false }, { pointerId: 2, isPrimary: false }), true);

// A tall step reaches either end; equal steps swap at half a neighbour.
{
  const rects = [
    { top: 0, bottom: 186 },
    { top: 186, bottom: 340 },
    { top: 340, bottom: 494 },
    { top: 494, bottom: 648 },
  ];
  assert.equal(solReorderTo(rects, 0, 648 - 186), 3); // held against the bottom of the list
  assert.equal(solReorderTo(rects, 3, -494), 0);
  assert.equal(solReorderTo(rects, 0, 0), 0);
  const eq = [
    { top: 0, bottom: 100 },
    { top: 100, bottom: 200 },
    { top: 200, bottom: 300 },
  ];
  assert.equal(solReorderTo(eq, 0, 49), 0);
  assert.equal(solReorderTo(eq, 0, 51), 1);
  assert.equal(solReorderTo(eq, 2, -51), 1);
}
