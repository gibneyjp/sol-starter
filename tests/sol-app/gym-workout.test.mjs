// Tests for the numbers to beat as panel/gym-workout.js wires them: which source a
// visit of the workout sheet draws from and that it never switches, the target while editing,
// and the finished-workout sheet's "Against last time" (the workout before, the tally's count,
// the trophy from the server's records). The rules themselves are gym-stats.js's and are tested
// in gym-stats.test.mjs; this file checks only what the panel decides around them.
// Usage: node tests/sol-app/gym-workout.test.mjs
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
globalThis.HTMLElement ||= class {};
globalThis.customElements ||= { get: () => undefined, define: () => {} };
// GYM_WORKOUT_SRC: another copy of the file (beside it, for its imports), to show a check fails
// without its fix.
const { GymWorkoutMethods } = await import(
  pathToFileURL(resolve(root, process.env.GYM_WORKOUT_SRC || "apps/sol-app/src/panel/gym-workout.js")).href
);
const { GymLogMethods } = await import(
  pathToFileURL(resolve(root, "apps/sol-app/src/panel/gym-log.js")).href
);
const { solGymStats: G } = await import(pathToFileURL(resolve(root, "apps/sol-app/src/gym-stats.js")).href);

let failed = 0;
let passed = 0;
const test = (name, fn) => {
  try {
    fn();
    passed += 1;
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${name}\n  ${error.message.split("\n").join("\n  ")}`);
  }
};

// ---- A hand-made set log: Bench on three finished days, the newest also has a drop. ----------
const set = (id, ex, weight, reps, drop_of = null) => ({
  id,
  exercise_id: ex,
  position: 0,
  weight,
  reps,
  reps_left: null,
  reps_right: null,
  drop_of,
});
const wk = (id, day, sets, records = []) => ({
  id,
  day_type_id: null,
  name: "Push",
  habit_day: day,
  started_at: `${day}T17:00:00+00:00`,
  finished_at: `${day}T18:00:00+00:00`,
  minutes: 60,
  auto_finished: false,
  note: null,
  sets,
  records,
});
const W1 = wk("w1", "2026-11-20", [set("a1", "bench", 170, 6), set("a2", "bench", 175, 6)]);
const W2 = wk(
  "w2",
  "2026-11-24",
  [set("b1", "bench", 180, 6), set("b2", "bench", 180, 5), set("b3", "bench", 150, 8, "b2")],
  [{ exercise_id: "bench", set_id: "b1", kind: "e1rm", weight: 180, reps: 6 }],
);
const W3 = wk("w3", "2026-11-28", [set("c1", "bench", 185, 5), set("c2", "bench", 180, 6)]);
const LOG = {
  workouts: [W3, W2, W1],
  exercises: { bench: { id: "bench", name: "Bench press" } },
  bests: {
    bench: {
      best: { weight: 185, reps: 5, e1rm: 216, date: "2026-11-28" },
      heaviest: { weight: 185, reps: 5, e1rm: 216, date: "2026-11-28" },
    },
  },
};

// A panel with only what these methods use. `log` is the gym-log.js state (this._gymLogS).
function panel({ hasLog = true, log = { data: LOG } } = {}) {
  const p = Object.create(GymWorkoutMethods.prototype);
  Object.assign(p, {
    _gymLogS: log,
    _ensured: 0,
    _gymHasLog: () => hasLog,
    // The real accessor, over this stand-in's read state (its _gymLogEnsure below).
    _gymLogHeld: GymLogMethods.prototype._gymLogHeld,
    _gymLogEnsure(opts = {}) {
      this._ensured += 1;
      if (opts.force) this._gymLogS.loading = true;
    },
    _gymShort: (iso) => `on-${iso}`,
    _gymToday: () => "2026-12-04",
    _sheet: { kind: "gym-workout" },
  });
  return p;
}
// A finished workout as gym_workout sends it (exercises with their sets, and its records).
const asWorkout = (w) => ({
  ...w,
  exercises: [{ exercise: { id: "bench", name: "Bench press" }, sets: w.sets }],
});
const active = (sets, { id = "now", day = "2026-12-04", records = [] } = {}) => ({
  id,
  habit_day: day,
  started_at: `${day}T17:00:00+00:00`,
  exercises: [{ exercise: { id: "bench", name: "Bench press" }, sets }],
  records,
});

test("a visit with the set log held draws from it; the same visit keeps that log object", () => {
  const p = panel();
  const w = active([]);
  const v = p._gymBeatVisit(w);
  assert.equal(v.mode, "log");
  const first = p._gymBeatLast(v, "bench");
  assert.equal(first.last.workout_id, "w3");
  assert.equal(first.last.date, "2026-11-28", "last time's date is that workout's own day");
  // A new set log (or none) lands mid-visit: nothing this visit draws changes.
  p._gymLogS = { data: { workouts: [], exercises: {}, bests: {} } };
  const again = p._gymBeatVisit(w);
  assert.equal(again, v);
  assert.equal(p._gymBeatLast(again, "bench"), first);
  assert.equal(p._gymBeatLift(w, w.exercises[0]).last.workout_id, "w3");
});

test("a new visit (the sheet opened again) chooses again", () => {
  const p = panel();
  const w = active([]);
  const v = p._gymBeatVisit(w);
  p._sheet = { kind: "gym-workout" };
  assert.notEqual(p._gymBeatVisit(w), v);
});

test("no set log on the backend: off, and nothing is read", () => {
  const p = panel({ hasLog: false, log: {} });
  const v = p._gymBeatVisit(active([]));
  assert.equal(v.mode, "off");
  assert.equal(p._ensured, 0);
  assert.equal(p._gymBeatLift(active([]), active([]).exercises[0]), null);
  assert.equal(p._gymBeatTally(active([]), []), "");
});

test("the log on its way: wait; used when it lands before any touch, else held until reopened", () => {
  const p = panel({ log: { loading: true } });
  const w = active([]);
  assert.equal(p._gymBeatVisit(w).mode, "wait");
  p._gymLogS = { data: LOG };
  assert.equal(p._gymBeatVisit(w).mode, "log", "untouched: adopted");
  const q = panel({ log: { loading: true } });
  const v = q._gymBeatVisit(w);
  q._tapAt = v.at + 1;
  q._gymLogS = { data: LOG };
  assert.equal(q._gymBeatVisit(w).mode, "wait");
  assert.equal(q._gymBeatVisit(w).note, "late");
  assert.match(q._gymBeatTally(w, w.exercises), /Reopen to see the numbers to beat/);
});

test("a re-read for a finished workout the log lacks counts as on its way (it may miss last time)", () => {
  const p = panel({ log: { data: LOG, loading: true, waiting: true } });
  assert.equal(p._gymBeatVisit(active([])).mode, "wait");
});

test("a failed log: opening the workout asks again; failing again says so", () => {
  const p = panel({ log: { error: "Connection lost" } });
  const w = active([]);
  const v = p._gymBeatVisit(w);
  assert.equal(v.mode, "wait");
  assert.equal(p._gymLogS.loading, true, "read forced once");
  Object.assign(p._gymLogS, { loading: false, error: "Connection lost" });
  assert.equal(p._gymBeatVisit(w).note, "error");
  assert.match(p._gymBeatTally(w, w.exercises), /Last time didn&#39;t load/);
});

test("a reopened workout is never its own last time; one started earlier the same day is", () => {
  const p = panel();
  const reopened = { ...active([]), id: "w3", started_at: W3.started_at };
  assert.equal(p._gymBeatLast(p._gymBeatVisit(reopened), "bench").last.workout_id, "w2");
});

test("a reopened workout: its best is the best before it, never its own sets (bests hold them)", () => {
  const p = panel();
  const reopened = { ...active([]), id: "w2", started_at: W2.started_at };
  const { best } = p._gymBeatLast(p._gymBeatVisit(reopened), "bench");
  assert.deepEqual([best.weight, best.reps], [175, 6], "W1's best, not W2's own 180 × 6 or W3's 185 × 5");
  // 180 × 6 (est. 1RM 216) beats the best before it (175 × 6, 210) but not the log's all-time
  // best (185 × 5, 216): a trophy only by the reopened workout's own rule.
  const pending = { ...set("tmp-x", "bench", 180, 6), pending: true };
  const w = { ...active([pending], { id: "w2" }), started_at: W2.started_at };
  assert.equal(p._gymBeatLift(w, w.exercises[0]).info.marks.get("tmp-x").kind, "trophy");
});

test("the target follows the set being edited; none for a drop; the next set otherwise", () => {
  const p = panel();
  const sets = [
    set("t1", "bench", 185, 5),
    set("t2", "bench", 150, 8, "t1"),
    set("t3", "bench", 180, 6),
    set("t4", "bench", 180, 6),
  ];
  const w = active(sets);
  const e = w.exercises[0];
  const beat = p._gymBeatLift(w, e);
  assert.equal(p._gymBeatTargetNo({}, e, beat), 2, "set 4 is past last time's 2 main sets: its last one");
  assert.equal(p._gymBeatTargetNo({ edit: "t1" }, e, beat), 1);
  assert.equal(p._gymBeatTargetNo({ edit: "t2" }, e, beat), 0, "a drop");
  assert.equal(p._gymBeatTargetNo({ edit: "t3" }, e, beat), 2);
  const first = p._gymBeatLift(active([set("x", "curl", 20, 10)]), {
    exercise: { id: "curl" },
    sets: [set("x", "curl", 20, 10)],
  });
  assert.equal(p._gymBeatTargetNo({}, { sets: [] }, first), 0, "first time: no target");
});

test("Against last time: a past workout against the one before it, with the tally's count", () => {
  const p = panel();
  const html = p._gymBeatVs({ kind: "gym-summary" }, asWorkout(W2));
  assert.match(html, /last time <b>175 × 6<\/b> on on-2026-11-20/, "W2 against W1, not the newest W3");
  assert.match(html, /class="gy-mk trophy"/, "the server's est. 1RM record for that workout");
  assert.match(html, /Beat last time on 1 of 1 lift\./);
  // A past workout's best sets are "This time", never "Today".
  assert.match(html, /This time <b>/);
  assert.doesNotMatch(html, /Today <b>/);
  const today = p._gymBeatVs({ kind: "gym-summary" }, asWorkout({ ...W2, habit_day: "2026-12-04" }));
  assert.match(today, /Today <b>/, "today's workout is today");
  const oldest = p._gymBeatVs({ kind: "gym-summary" }, asWorkout(W1));
  assert.match(oldest, /first time/);
  assert.doesNotMatch(oldest, /Beat last time on/, "a lift's first session is not counted");
});

test("Against last time: the count is the one the workout's tally showed", () => {
  const p = panel();
  const sets = [set("n1", "bench", 185, 5, null), set("n2", "bench", 180, 7)];
  const w = active(sets);
  const tally = G.tally([p._gymBeatLift(w, w.exercises[0]).info]);
  const done = { ...w, finished_at: "x" };
  const html = p._gymBeatVs({ kind: "gym-summary" }, done);
  assert.equal(tally.text, "Beat last time on 1 of 1 lift so far");
  assert.match(html, /Beat last time on 1 of 1 lift\./);
  assert.match(html, /class="gy-mk up"/, "today's best 180 × 7 against last time's best 185 × 5");
});

test("Against last time: decided once per sheet; waits for the first read; none without the log", () => {
  const waiting = panel({ log: { loading: true } });
  const s = { kind: "gym-summary" };
  assert.equal(waiting._gymBeatVs(s, asWorkout(W2)), null, "first read on its way: the sheet waits");
  waiting._gymLogS = { data: LOG };
  const html = waiting._gymBeatVs(s, asWorkout(W2));
  assert.match(html, /Against last time/);
  waiting._gymLogS = { data: { workouts: [], exercises: {}, bests: {} } };
  assert.equal(waiting._gymBeatVs(s, asWorkout(W2)), html, "kept for the sheet");
  assert.equal(panel({ hasLog: false, log: {} })._gymBeatVs({ kind: "gym-summary" }, asWorkout(W2)), "");
  assert.equal(panel({ log: { error: "x" } })._gymBeatVs({ kind: "gym-summary" }, asWorkout(W2)), "");
  // A re-read for a just-finished workout on its way: the sheet waits for it too.
  assert.equal(
    panel({ log: { data: LOG, loading: true, waiting: true } })._gymBeatVs(
      { kind: "gym-summary" },
      asWorkout(W2),
    ),
    null,
  );
  // A failed re-read keeps the log held: it is used.
  assert.match(
    panel({ log: { data: LOG, error: "x" } })._gymBeatVs({ kind: "gym-summary" }, asWorkout(W2)),
    /on on-2026-11-20/,
  );
});

test("the logger line and the tally at their fixed places say the same as the helpers", () => {
  const p = panel();
  const w = active([set("m1", "bench", 185, 5)]);
  const e = w.exercises[0];
  assert.match(p._gymBeatDockLine({}, w, e), /Set 2 · to beat <b>180 × 6<\/b>/);
  assert.match(p._gymBeatDockLine({ edit: "m1" }, w, e), /Set 1 · to beat <b>185 × 5<\/b>/);
  assert.match(p._gymBeatTally(w, [e]), /Beat last time on <b>0<\/b> of <b>1<\/b> lift so far/);
  const before = p._gymBeatTally(active([]), [{ exercise: { id: "bench" }, sets: [] }]);
  assert.match(before, /<b>1<\/b> lift with numbers to beat/);
});

test("a To beat chip fills what it showed: a tap never moves the visit from waiting to the set log", () => {
  // The sheet opened while the set log was on its way: the row drew the catalog's last time.
  const p = panel({ log: { loading: true } });
  const w = active([]);
  Object.assign(p, {
    _gymActive: () => w,
    _gymExercise: (id) => (id === "bench" ? { id, last_sets: [{ weight: 95, reps: 12 }] } : null),
    _gymSetCur(s, id) {
      s.cur = id;
      s.edit = null;
    },
    _gymSidesFrom() {},
    _haptic() {},
    _queueRender() {},
  });
  p._sheet = { kind: "gym-workout", view: "log", cur: "bench", edit: null, w: 0, r: 8 };
  assert.equal(p._gymBeatVisit(w).mode, "wait");
  // The log lands, and the tap comes with no pointerdown (VoiceOver, a keyboard): _tapAt unset.
  p._gymLogS = { data: LOG };
  p._gymWorkoutAct({ action: "last-fill", ex: "bench", i: "0" });
  assert.deepEqual([p._sheet.w, p._sheet.r], [95, 12], "the catalog set the chip showed, not the set log's");
  assert.equal(p._gymBeatV.mode, "wait", "the tap did not move the visit on");
  // Once a frame has drawn the set log's row, a tap fills from it.
  p._gymBeatVisit(w);
  p._gymWorkoutAct({ action: "last-fill", ex: "bench", i: "0" });
  assert.deepEqual([p._sheet.w, p._sheet.r], [185, 5], "W3's first set");
});

console.log(`gym-workout tests: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
