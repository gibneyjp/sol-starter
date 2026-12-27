// Tests for apps/sol-app/src/gym-stats.js (solGymStats: the Gym analytics model and the numbers to
// beat) and panel/gym-log.js (the set log read and the per-visit model). Every rule of the plan's
// table at its edges with hand-made sets, the designed stories in the preview's invented
// histories, and parity with the preview fake's own gym_heatmap, gym_reports and gym_workout.
// Usage: node tests/sol-app/gym-stats.test.mjs [path/to/sol-app.js]
// (the built file is checked to export the same solGymStats; the rules run on the source module).
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
globalThis.HTMLElement ||= class {};
globalThis.customElements ||= { get: () => undefined, define: () => {} };
const { solGymStats: G } = await import(pathToFileURL(resolve(root, "apps/sol-app/src/gym-stats.js")).href);
const { solAppLogic: L } = await import(pathToFileURL(resolve(root, "apps/sol-app/src/logic.js")).href);
const { GymLogMethods } = await import(
  pathToFileURL(resolve(root, "apps/sol-app/src/panel/gym-log.js")).href
);
const { createGymFake } = await import(pathToFileURL(resolve(here, "preview/gym-fake.js")).href);
const built =
  process.argv[2] && !process.argv[2].startsWith("-")
    ? process.argv[2]
    : resolve(root, "homeassistant/www/sol-app.js");
const bundle = await import(pathToFileURL(built).href);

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

// ---- Hand-made set logs ------------------------------------------------------------------------
const EX = {
  bench: {
    name: "Bench press",
    primary: ["chest"],
    secondary: ["front_delts", "triceps"],
    equipment: "barbell",
  },
  curl: { name: "Curl", primary: ["biceps"], secondary: ["forearms"], equipment: "dumbbell" },
  dip: { name: "Dip", primary: ["chest", "triceps"], secondary: ["front_delts"], equipment: "bodyweight" },
  press: { name: "Close-grip press", primary: ["triceps", "chest"], secondary: [], equipment: "barbell" },
  lateral: { name: "Cable lateral raise", primary: ["side_delts"], secondary: ["traps"], equipment: "cable" },
  row: {
    name: "Row",
    primary: ["lats", "upper_back"],
    secondary: ["upper_back", "biceps"],
    equipment: "machine",
  },
  plank: { name: "Plank", primary: [], secondary: ["abs"], equipment: "bodyweight" },
};
const BASE = "2026-10-05"; // a Monday
const day = (n) => L.addDays(BASE, n);
let nId = 0;
const uid = (p = "s") => `${p}${String(++nId).padStart(6, "0")}`;
// A workout on day n: lifts { key: [[weight, reps, extra]] } in order; extra { drop: true } makes
// the set a drop of the lift's previous main set, { l, r } one side at a time. records:
// [[key, kind, index of the set within the lift]]. Returns the set-log workout.
function wk(n, lifts, { records = [], name = "Workout", hour = 17, id = uid("w"), finished = true } = {}) {
  const sets = [];
  let pos = 0;
  const byKey = {};
  for (const [key, list] of Object.entries(lifts)) {
    byKey[key] = [];
    let main = null;
    for (const [weight, reps, extra = {}] of list) {
      const s = {
        id: uid(),
        exercise_id: `ex-${key}`,
        position: pos++,
        weight,
        reps,
        reps_left: extra.l ?? null,
        reps_right: extra.r ?? null,
        drop_of: extra.drop ? main.id : null,
      };
      if (extra.l != null) s.reps = Math.min(extra.l, extra.r);
      if (!extra.drop) main = s;
      sets.push(s);
      byKey[key].push(s);
    }
  }
  const recs = records.map(([key, kind, i]) => {
    const s = byKey[key][i];
    return {
      exercise_id: s.exercise_id,
      set_id: s.id,
      kind,
      weight: s.weight,
      reps: s.reps,
      reps_left: s.reps_left,
      reps_right: s.reps_right,
      e1rm: L.gymE1rm(s.weight, s.reps),
    };
  });
  const iso = `${day(n)}T${String(hour).padStart(2, "0")}:00:00+00:00`;
  return {
    id,
    day_type_id: null,
    name,
    habit_day: day(n),
    started_at: iso,
    finished_at: finished
      ? iso.replace(`T${String(hour).padStart(2, "0")}`, `T${String(hour + 1).padStart(2, "0")}`)
      : null,
    minutes: 60,
    auto_finished: false,
    note: null,
    sets,
    records: recs,
  };
}
// The server's bests (services/gym.py, as the fake): best by (e1rm, weight, reps), heaviest by
// (weight, reps), main sets of finished workouts, the earlier on a tie.
function serverBests(workouts) {
  const out = {};
  const gt = (a, b) => {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
    return false;
  };
  for (const w of [...workouts].sort((a, b) => (a.started_at < b.started_at ? -1 : 1))) {
    for (const s of w.sets) {
      if (s.drop_of != null) continue;
      const item = {
        weight: s.weight,
        reps: s.reps,
        reps_left: s.reps_left,
        reps_right: s.reps_right,
        e1rm: L.gymE1rm(s.weight, s.reps),
        date: w.habit_day,
      };
      const o = (out[s.exercise_id] ||= { b: null, h: null });
      const bk = [item.e1rm, s.weight, s.reps],
        hk = [s.weight, s.reps];
      if (!o.b || gt(bk, o.b.k)) o.b = { k: bk, item };
      if (!o.h || gt(hk, o.h.k)) o.h = { k: hk, item };
    }
  }
  return Object.fromEntries(
    Object.entries(out).map(([id, o]) => [id, { best: o.b.item, heaviest: o.h.item }]),
  );
}
const mkLog = (workouts, { bests = null } = {}) => ({
  workouts: [...workouts].sort((a, b) => (a.started_at < b.started_at ? 1 : -1)),
  exercises: Object.fromEntries(
    Object.entries(EX).map(([k, e]) => [`ex-${k}`, { id: `ex-${k}`, custom: false, archived: false, ...e }]),
  ),
  bests: bests || serverBests(workouts),
});
// One lift at one-rep sets, so each session's est. 1RM is exactly its weight: [[day, weight]].
const series = (key, list, opts = {}) => list.map(([n, w]) => wk(n, { [key]: [[w, 1]] }, opts[n] || {}));
const liftOf = (workouts, key = "bench", today = null) => {
  const log = mkLog(workouts);
  const m = G.build({ log, today: today || log.workouts[0].habit_day });
  return m.liftById[`ex-${key}`];
};

// ---- The built bundle -------------------------------------------------------------------------
test("the bundle exports the same solGymStats", () => {
  assert.deepEqual(Object.keys(bundle.solGymStats).sort(), Object.keys(G).sort());
  assert.deepEqual(bundle.solGymStats.RULES, G.RULES);
});

// ---- Est. 1RM and sets ------------------------------------------------------------------------
test("est. 1RM: Epley rounded, a single is the weight, one-side sets use the weaker side", () => {
  assert.equal(G.e1rm({ weight: 185, reps: 5 }), 216);
  assert.equal(G.e1rm({ weight: 185, reps: 1 }), 185);
  assert.equal(G.e1rm({ weight: 0, reps: 12 }), 0);
  const l = liftOf([wk(0, { lateral: [[15, 0, { l: 10, r: 12 }]] })], "lateral");
  assert.equal(l.last.reps, 10);
  assert.equal(l.last.e1rm, L.gymE1rm(15, 10));
  assert.equal(G.setText({ weight: 180, reps: 6 }), "180 × 6");
  assert.equal(G.setText({ weight: 0, reps: 12 }), "BW × 12");
  assert.equal(G.setText({ weight: 15, reps: 10, reps_left: 10, reps_right: 12 }), "15 × L10 R12");
  assert.deepEqual([G.signed(4), G.signed(-3), G.signed(0)], ["+4 lb", "−3 lb", "0 lb"]);
});

test("drop sets: one set with their main set, volume only, never a point, best or number to beat", () => {
  const w1 = wk(0, {
    bench: [
      [200, 5],
      [200, 5],
      [150, 12, { drop: true }],
    ],
  });
  // A drop after the best set: heavier in est. 1RM terms than any main set, still ignored.
  const w2 = wk(7, {
    bench: [
      [200, 6],
      [190, 8],
      [180, 15, { drop: true }],
    ],
  });
  const log = mkLog([w1, w2]);
  const m = G.build({ log, today: day(8) });
  const l = m.liftById["ex-bench"];
  assert.equal(m.sessionById[w1.id].sets, 2);
  assert.equal(m.sessionById[w1.id].drops, 1);
  assert.equal(m.sessionById[w1.id].volume, 200 * 5 * 2 + 150 * 12);
  assert.equal(l.sets, 4);
  assert.deepEqual(
    l.points.map((p) => p.sets.length),
    [2, 2],
  );
  assert.deepEqual(l.points[1].best, { weight: 190, reps: 8, reps_left: null, reps_right: null, e1rm: 241 });
  assert.equal(l.points[1].drops.length, 1);
  assert.deepEqual(
    l.toBeat.sets.map((s) => [s.weight, s.reps]),
    [
      [200, 6],
      [190, 8],
    ],
  );
  assert.equal(l.records.bestE1rm.e1rm, 241);
  assert.ok(l.records.byReps.every((x) => x.reps !== 15 && x.reps !== 12));
  // Weekly sets and muscle load count main sets only.
  assert.equal(m.weeks[0].sets, 2);
  assert.equal(m.muscleById.chest.weeks[0].total, 2);
  assert.equal(m.muscleById.triceps.weeks[1].total, 1);
  // A drop whose main set is missing is still a drop (as on the server).
  const orphan = wk(1, { curl: [[30, 10]] });
  orphan.sets[0].drop_of = "gone";
  const m2 = G.build({ log: mkLog([orphan]), today: day(1) });
  assert.equal(m2.totals.sets, 0);
  assert.equal(m2.liftById["ex-curl"], undefined);
});

// ---- Lift status ------------------------------------------------------------------------------
test("New: under 3 sessions; a trend from the 3rd", () => {
  const two = liftOf(
    series("bench", [
      [0, 100],
      [5, 104],
    ]),
  );
  assert.deepEqual(
    [two.status, two.statusText, two.change.status, two.change.figure, two.trendPct],
    ["new", "1 more session for a trend", "new", null, null],
  );
  assert.equal(liftOf(series("bench", [[0, 100]])).statusText, "2 more sessions for a trend");
  assert.notEqual(
    liftOf(
      series("bench", [
        [0, 100],
        [5, 104],
        [10, 104],
      ]),
    ).status,
    "new",
  );
});

test("Improving: exactly +3% with 4 sessions, +4% with 3, and not just under", () => {
  // Days 0 to 15: no session is 21 to 56 days before the newest, so the baseline is the mean of
  // the 2 sessions before the last 2.
  let l = liftOf(
    series("bench", [
      [0, 100],
      [5, 100],
      [10, 103],
      [15, 103],
    ]),
  );
  assert.deepEqual(
    [l.status, l.trendPct, l.baseline.kind, l.baseline.text],
    ["up", 3, "before", "the 2 sessions before"],
  );
  l = liftOf(
    series("bench", [
      [0, 1000],
      [5, 1000],
      [10, 1029],
      [15, 1030],
    ]),
  );
  assert.deepEqual([l.status, l.trendPct], ["flat", 3]); // 2.95%, shown rounded
  l = liftOf(
    series("bench", [
      [0, 100],
      [5, 104],
      [10, 104],
    ]),
  );
  assert.deepEqual([l.status, l.baseline.kind, l.baseline.text], ["up", "first", "your first session"]);
  l = liftOf(
    series("bench", [
      [0, 100],
      [5, 103],
      [10, 103],
    ]),
  );
  assert.equal(l.status, "flat", "3 sessions need +4%");
});

test("Improving also needs the last 2 at or above the 4 before them and within 2% of the best before", () => {
  let l = liftOf(
    series("bench", [
      [0, 100],
      [3, 120],
      [6, 100],
      [9, 100],
      [12, 104],
      [15, 104],
    ]),
  );
  assert.equal(l.status, "flat", "under one of the 4 sessions before");
  l = liftOf(
    series("bench", [
      [0, 130],
      [2, 100],
      [4, 100],
      [6, 100],
      [8, 100],
      [10, 104],
      [12, 104],
    ]),
  );
  assert.equal(l.status, "flat", "a bounce back under the best before");
  l = liftOf(
    series("bench", [
      [0, 106],
      [2, 100],
      [4, 100],
      [6, 100],
      [8, 100],
      [10, 104],
      [12, 104],
    ]),
  );
  assert.equal(l.status, "up", "within 2% of the best before (104 >= 0.98 x 106)");
});

test("Slipping: at most −3%, 4 or more sessions, both of the last 2 under the baseline", () => {
  let l = liftOf(
    series("bench", [
      [0, 100],
      [5, 100],
      [10, 97],
      [15, 97],
    ]),
  );
  assert.deepEqual([l.status, l.trendPct, l.change.figure], ["down", -3, "−3 lb"]);
  l = liftOf(
    series("bench", [
      [0, 1000],
      [5, 1000],
      [10, 971],
      [15, 971],
    ]),
  );
  assert.equal(l.status, "flat", "−2.9%");
  l = liftOf(
    series("bench", [
      [0, 100],
      [5, 97],
      [10, 96],
    ]),
  );
  assert.equal(l.status, "flat", "3 sessions never slip");
  l = liftOf(
    series("bench", [
      [0, 100],
      [5, 100],
      [10, 93],
      [15, 100],
    ]),
  );
  assert.equal(l.status, "flat", "one light day is not a slide");
});

test("Baseline: the median of sessions 21 to 56 days before the newest, so a deload does not move it", () => {
  // Window (days 0, 7, 14 are 35, 28, 21 days before day 35): 100, 70 (deload), 100: median 100.
  const l = liftOf(
    series("bench", [
      [0, 100],
      [7, 70],
      [14, 100],
      [28, 101],
      [35, 101],
    ]),
  );
  assert.deepEqual(
    [l.baseline.kind, l.baseline.value, l.baseline.text, l.status],
    ["weeks", 100, "3 to 8 weeks ago", "flat"],
  );
  // The same sessions with a mean baseline would read Improving (100 + 70 + 100) / 3 = 90.
  assert.equal(l.trendPct, 1);
});

test("Baseline window edges, exactly", () => {
  // Newest on day 60. Sessions on days 4 (56 before) and 39 (21 before): both in.
  let l = liftOf(
    series("bench", [
      [4, 90],
      [39, 90],
      [50, 100],
      [60, 100],
    ]),
  );
  assert.deepEqual([l.baseline.kind, l.baseline.value], ["weeks", 90]);
  // Day 3 (57 before) and day 40 (20 before): neither in.
  l = liftOf(
    series("bench", [
      [3, 80],
      [40, 90],
      [50, 100],
      [60, 100],
    ]),
  );
  assert.deepEqual([l.baseline.kind, l.baseline.value], ["before", 85]);
});

test("Stalled: 4 or more sessions over 21 days within a 3% spread, no record after the run's first", () => {
  let l = liftOf(
    series("bench", [
      [0, 100],
      [7, 100],
      [14, 103],
      [21, 100],
    ]),
  );
  assert.deepEqual(
    [l.status, l.stalled, l.flatRun, l.statusText, l.change.figure],
    ["flat", true, 4, "Stalled", "stalled"],
  );
  l = liftOf(
    series("bench", [
      [0, 100],
      [7, 100],
      [14, 100],
      [20, 100],
    ]),
  );
  assert.equal(l.stalled, false, "20 days");
  l = liftOf(
    series("bench", [
      [7, 100],
      [14, 100],
      [28, 100],
    ]),
  );
  assert.equal(l.stalled, false, "3 sessions");
  l = liftOf(
    series("bench", [
      [0, 1000],
      [7, 1000],
      [14, 1031],
      [21, 1000],
    ]),
  );
  assert.equal(l.stalled, false, "a 3.007% spread breaks the run");
  // A weight or est. 1RM record inside the run (after its first session) is progress.
  l = liftOf(
    series(
      "bench",
      [
        [0, 100],
        [7, 100],
        [14, 101],
        [21, 100],
      ],
      { 14: { records: [["bench", "weight", 0]] } },
    ),
  );
  assert.equal(l.stalled, false);
  l = liftOf(
    series(
      "bench",
      [
        [0, 100],
        [7, 100],
        [14, 101],
        [21, 100],
      ],
      { 14: { records: [["bench", "reps", 0]] } },
    ),
  );
  assert.equal(l.stalled, true, "a rep record does not end a stall");
  l = liftOf(
    series(
      "bench",
      [
        [0, 100],
        [7, 100],
        [14, 100],
        [21, 100],
      ],
      { 0: { records: [["bench", "e1rm", 0]] } },
    ),
  );
  assert.equal(l.stalled, true, "the session that reached the level may be a record");
});

test("Metric: est. 1RM, or the best set when the newest best set is over 10 reps or bodyweight", () => {
  assert.equal(liftOf([wk(0, { curl: [[30, 10]] })], "curl").metric, "e1rm");
  const l = liftOf([wk(0, { curl: [[30, 9]] }), wk(5, { curl: [[25, 11]] })], "curl");
  assert.deepEqual([l.metric, l.value, l.last.reps], ["best", 25, 11]);
  assert.equal(liftOf([wk(0, { dip: [[0, 12]] })], "dip").metric, "best");
  // A bodyweight lift's best set is its most reps (est. 1RM 0 for all).
  assert.equal(
    liftOf(
      [
        wk(0, {
          dip: [
            [0, 8],
            [0, 12],
            [0, 10],
          ],
        }),
      ],
      "dip",
    ).last.reps,
    12,
  );
});

test("Change: the row chip and the page header are one figure, with its span spelled out", () => {
  let l = liftOf(
    series("bench", [
      [0, 100],
      [5, 100],
      [10, 104],
      [15, 104],
    ]),
  );
  assert.deepEqual(
    [l.change.status, l.change.abs, l.change.figure, l.change.line],
    ["up", 4, "+4 lb", "+4 lb against the 2 sessions before"],
  );
  assert.equal(l.change.abs, l.trendAbs);
  // Shown by its best set: no pounds.
  l = liftOf(
    [
      wk(0, { curl: [[20, 11]] }),
      wk(4, { curl: [[20, 11]] }),
      wk(8, { curl: [[20, 12]] }),
      wk(12, { curl: [[25, 12]] }),
    ],
    "curl",
  );
  assert.deepEqual([l.metric, l.change.abs, l.change.figure], ["best", null, "up"]);
  l = liftOf(
    series("bench", [
      [0, 100],
      [5, 100],
      [10, 101],
      [15, 100],
    ]),
  );
  assert.deepEqual(
    [l.change.status, l.change.figure, l.change.line],
    ["same", "holding", "holding against the 2 sessions before"],
  );
  // The all-time change is a separate, secondary fact.
  assert.deepEqual([l.changeAll.fromDate, l.changeAll.abs], [day(0), 0]);
});

// Bodyweight lifts are judged by reps, never a false "Holding".
const bw = (key, list, opts = {}) => list.map(([n, reps]) => wk(n, { [key]: [[0, reps]] }, opts[n] || {}));
test("bodyweight: a lift shown by reps is judged on its best-set reps, with the change in reps", () => {
  let l = liftOf(
    bw("dip", [
      [0, 5],
      [7, 8],
      [14, 11],
      [21, 14],
    ]),
    "dip",
  );
  assert.deepEqual(
    [l.basis, l.status, l.change.unit, l.change.abs, l.change.figure, l.change.line],
    ["reps", "up", "reps", 6, "+6 reps", "+6 reps against the 2 sessions before"],
  );
  assert.deepEqual([l.baseline.unit, l.baseline.value], ["reps", 6.5]);
  l = liftOf(
    bw("dip", [
      [0, 12],
      [7, 12],
      [14, 9],
      [21, 9],
    ]),
    "dip",
  );
  assert.deepEqual([l.status, l.change.figure], ["down", "−3 reps"]);
  l = liftOf(
    bw("dip", [
      [0, 10],
      [7, 10],
      [14, 10],
      [21, 10],
    ]),
    "dip",
  );
  assert.deepEqual([l.status, l.stalled, l.change.figure], ["flat", true, "stalled"]);
  // The server's rep records count as records for the stall there.
  l = liftOf(
    bw(
      "dip",
      [
        [0, 10],
        [7, 10],
        [14, 10],
        [21, 10],
      ],
      { 14: { records: [["dip", "reps", 0]] } },
    ),
    "dip",
  );
  assert.equal(l.stalled, false);
  l = liftOf(
    bw("dip", [
      [0, 10],
      [7, 11],
    ]),
    "dip",
  );
  assert.deepEqual([l.status, l.change.figure], ["new", null]);
  assert.equal(G.signed(-1, "reps"), "−1 rep");
  // The all-time change in reps too.
  l = liftOf(
    bw("dip", [
      [0, 5],
      [7, 8],
      [14, 11],
      [21, 14],
    ]),
    "dip",
  );
  assert.equal(l.changeAll.repsAbs, 9);
  // A weighted lift keeps est. 1RM, and its basis says so.
  assert.deepEqual(
    [
      liftOf(
        series("bench", [
          [0, 100],
          [5, 100],
          [10, 104],
          [15, 104],
        ]),
      ).basis,
      liftOf(
        series("bench", [
          [0, 100],
          [5, 100],
          [10, 104],
          [15, 104],
        ]),
      ).change.unit,
    ],
    ["e1rm", "lb"],
  );
});

test("bodyweight over 3 to 8 weeks: the baseline window reads reps, not est. 1RM (bug B1)", () => {
  // Weekly sessions of 5..14 reps over 10 weeks: the window (21 to 56 days before day 63)
  // has 2+ sessions, so the baseline is their median reps, never 0.
  const l = liftOf(
    bw(
      "dip",
      [0, 7, 14, 21, 28, 35, 42, 49, 56, 63].map((n, i) => [n, 5 + i]),
    ),
    "dip",
  );
  assert.deepEqual([l.basis, l.baseline.kind, l.baseline.unit, l.status], ["reps", "weeks", "reps", "up"]);
  assert.ok(l.baseline.value > 0, `baseline ${l.baseline.value}`);
  assert.equal(l.baseline.value, 8.5); // days 7..42 (21 to 56 days before day 63): 6..11 reps, median 8.5
  assert.ok(l.trendPct > 0);
  // The same reps at a weight read the same way.
  const w = liftOf(
    [0, 7, 14, 21, 28, 35, 42, 49, 56, 63].map((n, i) => wk(n, { dip: [[100, 5 + i]] })),
    "dip",
  );
  assert.equal(w.status, "up");
});

test("Rate: the slope of the last 6 sessions per week, or what it still needs", () => {
  // 100, 102, ..., 110 lb at one rep every 7 days: +2 lb a week exactly.
  let l = liftOf(
    series(
      "bench",
      [0, 7, 14, 21, 28, 35].map((n, i) => [n, 100 + 2 * i]),
    ),
  );
  assert.deepEqual(
    [l.rate.ready, l.rate.perWeek, l.rate.figure, l.rate.sessions, l.rate.days, l.rate.from, l.rate.to],
    [true, 2, "+2 lb a week", 6, 35, day(0), day(35)],
  );
  // Only the last 6 count: an old low session does not tilt it.
  l = liftOf(series("bench", [[0, 50], ...[7, 14, 21, 28, 35, 42].map((n) => [n, 120])]));
  assert.deepEqual([l.rate.perWeek, l.rate.figure, l.rate.from], [0, "0 lb a week", day(7)]);
  // Falling, with a decimal.
  l = liftOf(
    series(
      "bench",
      [0, 7, 14, 21, 28, 35].map((n, i) => [n, 120 - 1.5 * i]),
    ),
  );
  assert.equal(l.rate.figure, "−1.5 lb a week");
  // Thin history is said plainly, never a figure.
  l = liftOf(
    series("bench", [
      [0, 100],
      [7, 105],
      [14, 110],
    ]),
  );
  assert.deepEqual([l.rate.ready, l.rate.need, l.rate.figure], [false, "Needs 6 sessions, has 3", undefined]);
  l = liftOf(
    series(
      "bench",
      [0, 2, 4, 6, 8, 10].map((n, i) => [n, 100 + i]),
    ),
  );
  assert.deepEqual([l.rate.ready, l.rate.need], [false, "Needs 6 sessions over 14 days, has 10 days"]);
  // A bodyweight lift in reps a week.
  l = liftOf(
    bw(
      "dip",
      [0, 7, 14, 21, 28, 35].map((n, i) => [n, 8 + i]),
    ),
    "dip",
  );
  assert.deepEqual([l.rate.unit, l.rate.figure], ["reps", "+1 rep a week"]);
});

test("Since the last record: sessions and days from the newest session; counts of stalled lifts", () => {
  let l = liftOf(
    series(
      "bench",
      [
        [0, 100],
        [7, 100],
        [14, 101],
        [21, 100],
      ],
      { 7: { records: [["bench", "weight", 0]] } },
    ),
    "bench",
    day(25),
  );
  assert.deepEqual(l.sinceRecord, { date: day(7), sessions: 2, days: 18 });
  l = liftOf(
    series("bench", [
      [0, 100],
      [7, 100],
    ]),
  );
  assert.deepEqual(l.sinceRecord, { date: null, sessions: 2, days: 7 });
  // A rep record counts only for a lift judged by reps.
  l = liftOf(
    series(
      "bench",
      [
        [0, 100],
        [7, 100],
      ],
      { 7: { records: [["bench", "reps", 0]] } },
    ),
  );
  assert.equal(l.sinceRecord.date, null);
  l = liftOf(
    bw(
      "dip",
      [
        [0, 10],
        [7, 11],
      ],
      { 7: { records: [["dip", "reps", 0]] } },
    ),
    "dip",
  );
  assert.deepEqual(l.sinceRecord, { date: day(7), sessions: 0, days: 0 });
  const log = mkLog([
    ...series("bench", [
      [0, 100],
      [7, 100],
      [14, 103],
      [21, 100],
    ]),
    ...series("curl", [[1, 30]]),
  ]);
  const m = G.build({ log, today: day(21) });
  assert.deepEqual(G.liftCounts(m.lifts), { total: 2, trend: 1, stalled: 1 });
  assert.deepEqual(G.liftCounts([]), { total: 0, trend: 0, stalled: 0 });
});

test("Rest: seconds between a lift's main sets by when they were logged; drops, breaks and untimed sets left out", () => {
  const at = (n, sec) => new Date(Date.parse(`${day(n)}T17:00:00Z`) + sec * 1000).toISOString();
  // Three bench sets 150 s and 210 s apart, a drop in between (never a rest), then a curl.
  const timed = (n, offs) => {
    const w = wk(n, {
      bench: [
        [100, 5],
        [100, 5],
        [80, 5, { drop: true }],
        [100, 5],
      ],
      curl: [[30, 10]],
    });
    const times = [0, offs[0], offs[0] + 20, offs[0] + offs[1], offs[0] + offs[1] + 400];
    w.sets.forEach((x, i) => (x.created_at = at(n, times[i])));
    return w;
  };
  assert.deepEqual(
    G.rests([{ created_at: at(0, 0) }, { created_at: at(0, 150) }, { created_at: at(0, 360) }]),
    [150, 210],
  );
  // Over 15 minutes is a break; an untimed set is skipped; equal times are not a rest.
  assert.deepEqual(
    G.rests([
      { created_at: at(0, 0) },
      { created_at: at(0, 901) },
      { created_at: null },
      { created_at: at(0, 901) },
    ]),
    [],
  );
  let l = liftOf([timed(0, [150, 210]), timed(7, [170, 190]), timed(14, [160, 200])]);
  assert.deepEqual([l.rest.ready, l.rest.median, l.rest.gaps, l.rest.sessions], [true, 180, 6, 3]);
  assert.equal(G.clock(174), "2:54");
  assert.equal(G.clock(60), "1:00");
  // Not enough timed rests: says what it needs.
  l = liftOf([timed(0, [150, 210]), timed(7, [170, 190])]);
  assert.deepEqual([l.rest.ready, l.rest.need], [false, "Needs 5 timed rests, has 4"]);
  l = liftOf(
    series("bench", [
      [0, 100],
      [7, 100],
    ]),
  );
  assert.deepEqual([l.rest.ready, l.rest.need], [false, "Needs 5 timed rests, has 0"]);
});

test("Session length: first set to last, against the median of up to 10 earlier timed workouts", () => {
  const at = (n, min) => new Date(Date.parse(`${day(n)}T17:00:00Z`) + min * 60000).toISOString();
  const timed = (n, mins) => {
    const w = wk(n, { bench: mins.map(() => [100, 5]) });
    w.sets.forEach((x, i) => (x.created_at = at(n, mins[i])));
    return w;
  };
  assert.equal(G.activeMin([{ created_at: at(0, 0) }, { created_at: at(0, 47.6) }]), 48);
  assert.equal(G.activeMin([{ created_at: at(0, 0) }, { created_at: null }]), null);
  const ws = [timed(0, [0, 40]), timed(2, [0, 50]), timed(4, [0, 60]), timed(6, [0, 70]), timed(8, [0, 45])];
  const log = mkLog(ws);
  const m = G.build({ log, today: day(8) });
  // Day 8: 45 min; the four before: 40, 50, 60, 70 -> usual 55.
  assert.deepEqual(G.sessionLength(m, ws[4].id), { minutes: 45, usual: 55, n: 4, diff: -10, need: null });
  // Day 4 has only 2 earlier workouts: it says so.
  assert.deepEqual(G.sessionLength(m, ws[2].id), {
    minutes: 60,
    usual: null,
    n: 2,
    diff: null,
    need: "Needs 3 earlier timed workouts, has 2",
  });
  // A workout not in the log yet (just finished): its start decides what came before.
  // The strip's typical length: the five timed workouts, median 50.
  assert.deepEqual(m.week.length, { median: 50, n: 5 });
  // All five before it: 40, 45, 50, 60, 70 -> 50.
  assert.deepEqual(G.sessionLength(m, "new", "2026-12-31T10:00:00Z"), {
    minutes: null,
    usual: 50,
    n: 5,
    diff: null,
    need: null,
  });
});

test("Muscle balance and frequency: push against pull over 4 full weeks, idle muscles, 2+ main set workouts a week", () => {
  // Bench works chest (main); its sets count to push. Week 0: two workouts with 3 and 1 bench
  // sets; week 7: one with 2. Today is in week 14.
  const w = [
    wk(0, {
      bench: [
        [100, 5],
        [100, 5],
        [100, 5],
      ],
    }),
    wk(2, { bench: [[100, 5]] }),
    wk(8, {
      bench: [
        [100, 5],
        [100, 5],
      ],
    }),
  ];
  const m = G.build({ log: mkLog(w), today: day(16) });
  const chest = m.muscleById.chest;
  // Workouts with 2+ chest main sets: 1 in week 0, 1 in week 7 -> 1 a week over 2 full weeks.
  assert.deepEqual(chest.freq4, { perWeek: 1, weeks: 2 });
  const b = G.balance(m);
  assert.equal(b.weeks, 2);
  assert.equal(b.pull, 0);
  assert.equal(b.push, 6, "main sets only: bench's 6 chest sets; its helping muscles are left out");
  // Chest was last trained on day 8 (8 days ago): not idle; a muscle never trained is.
  assert.ok(!b.idle.includes(chest.name));
  assert.ok(b.idle.includes(m.muscleById.calves.name));
  // Before a full week, no push or pull figure.
  const fresh = G.balance(G.build({ log: mkLog([wk(1, { bench: [[100, 5]] })]), today: day(2) }));
  assert.deepEqual([fresh.weeks, fresh.push, fresh.pull], [0, null, null]);
});

test("bodyweight and weighted sessions mixed: the newest session's kind decides, the other kind is left out", () => {
  // Weighted newest: the bodyweight session (est. 1RM 0) is left out, so no false Improving.
  let l = liftOf(
    [
      wk(0, { dip: [[100, 1]] }),
      wk(5, { dip: [[0, 12]] }),
      wk(10, { dip: [[100, 1]] }),
      wk(15, { dip: [[100, 1]] }),
    ],
    "dip",
  );
  assert.deepEqual([l.basis, l.status, l.sessions], ["e1rm", "flat", 4]);
  // Bodyweight newest after weighted sessions: judged on the bodyweight sessions' reps only.
  l = liftOf(
    [
      wk(0, { dip: [[25, 8]] }),
      wk(5, { dip: [[25, 8]] }),
      wk(10, { dip: [[25, 8]] }),
      wk(15, { dip: [[0, 8]] }),
      wk(20, { dip: [[0, 10]] }),
    ],
    "dip",
  );
  assert.deepEqual([l.basis, l.status, l.statusText], ["reps", "new", "1 more session for a trend"]);
  l = liftOf(
    [
      wk(0, { dip: [[25, 8]] }),
      wk(5, { dip: [[0, 8]] }),
      wk(10, { dip: [[0, 8]] }),
      wk(15, { dip: [[0, 12]] }),
    ],
    "dip",
  );
  assert.deepEqual([l.basis, l.status, l.change.figure], ["reps", "up", "+2 reps"]);
});

test("a workout dated before one that started earlier does not break the weeks", () => {
  const a = wk(7, { bench: [[100, 5]] }, { hour: 9 });
  const b = wk(0, { bench: [[100, 5]] }, { hour: 9 });
  b.started_at = "2026-10-12T10:00:00+00:00"; // started after a, dated a week earlier
  const m = G.build({ log: mkLog([a, b]), today: day(8) });
  assert.equal(m.weeks[0].week_start, day(0));
  assert.deepEqual(
    m.muscleById.chest.weeks.map((w) => w.total),
    [1, 1],
  );
  assert.equal(m.totals.sessions, 2);
});

test("a missing or malformed today fails at once; the week list is capped", () => {
  const log = mkLog([wk(0, { bench: [[100, 5]] })]);
  for (const today of [undefined, null, "", "2026-13-45", "12/04/2026", "2026-12-4"])
    assert.throws(() => G.build({ log, today }), /today/, String(today));
  const far = G.build({ log, today: "2999-01-01" });
  assert.ok(far.weeks.length <= G.RULES.maxWeeks && far.weeks.length > 0);
  assert.equal(far.weeks.at(-1).week_start, L.gymWeekStart("2999-01-01"));
});

// ---- Records and bests come from the server ----------------------------------------------------
test("Bests are the server's, never recomputed; New is the last 7 days, never the first session", () => {
  const w = [wk(0, { bench: [[200, 5]] }), wk(10, { bench: [[210, 5]] })];
  const bests = {
    "ex-bench": {
      best: { weight: 999, reps: 1, reps_left: null, reps_right: null, e1rm: 999, date: day(10) },
      heaviest: { weight: 888, reps: 2, reps_left: null, reps_right: null, e1rm: 0, date: day(0) },
    },
  };
  const at = (today) => G.build({ log: mkLog(w, { bests }), today }).liftById["ex-bench"];
  let l = at(day(16));
  assert.deepEqual([l.records.bestE1rm.e1rm, l.records.heaviest.weight, l.toBeat.best.e1rm], [999, 888, 999]);
  assert.deepEqual(
    [l.bests.ready, l.bests.isNew, l.bests.bestNew, l.bests.heaviestNew],
    [true, true, true, false],
    "day 10 is 6 days before day 16",
  );
  l = at(day(17));
  assert.equal(l.bests.isNew, false, "7 days before");
  // Set in the first session: the starting point, not New.
  const w2 = [wk(5, { bench: [[200, 5]] }), wk(8, { bench: [[190, 5]] })];
  const first = {
    "ex-bench": {
      best: { weight: 200, reps: 5, e1rm: 233, date: day(5) },
      heaviest: { weight: 200, reps: 5, e1rm: 233, date: day(5) },
    },
  };
  l = G.build({ log: mkLog(w2, { bests: first }), today: day(10) }).liftById["ex-bench"];
  assert.deepEqual([l.bests.ready, l.bests.isNew], [true, false]);
  // One session: not ready.
  l = liftOf([wk(0, { bench: [[200, 5]] })]);
  assert.deepEqual([l.bests.ready, l.bests.isNew], [false, false]);
});

test("Records: the server's, newest first; this week counts weight and est. 1RM only, from Monday", () => {
  // BASE + 7 is a Monday. A record the Sunday before does not count this week.
  const w = [
    wk(0, { bench: [[200, 5]] }),
    wk(
      6,
      {
        bench: [
          [205, 5],
          [180, 12],
        ],
      },
      {
        records: [
          ["bench", "weight", 0],
          ["bench", "e1rm", 0],
          ["bench", "reps", 1],
        ],
      },
    ),
    wk(
      7,
      { bench: [[210, 5]] },
      {
        records: [
          ["bench", "weight", 0],
          ["bench", "e1rm", 0],
        ],
      },
    ),
    wk(8, { bench: [[150, 15]] }, { records: [["bench", "reps", 0]] }),
  ];
  const m = G.build({ log: mkLog(w), today: day(9) });
  assert.deepEqual(
    m.records.map((r) => [r.date, r.kind]),
    [
      [day(8), "reps"],
      [day(7), "weight"],
      [day(7), "e1rm"],
      [day(6), "weight"],
      [day(6), "e1rm"],
      [day(6), "reps"],
    ],
  );
  assert.deepEqual(m.records[1], {
    exercise_id: "ex-bench",
    set_id: w[2].sets[0].id,
    name: "Bench press",
    kind: "weight",
    weight: 210,
    reps: 5,
    reps_left: null,
    reps_right: null,
    e1rm: 245,
    date: day(7),
    workout_id: w[2].id,
    day: "Workout",
  });
  assert.equal(m.week.records.now, 2);
  assert.equal(
    m.week.records.now,
    m.records.filter((r) => r.kind !== "reps" && r.date >= m.weekStart).length,
  );
  assert.deepEqual([m.weeks.at(-1).records, m.weeks.at(-1).repRecords, m.weeks[0].records], [2, 1, 2]);
  assert.equal(m.totals.records, 4);
  assert.deepEqual(
    m.liftById["ex-bench"].points.map((p) => p.records),
    [[], ["weight", "e1rm", "reps"], ["weight", "e1rm"], ["reps"]],
  );
});

// ---- Weeks, muscles, areas --------------------------------------------------------------------
test("Weekly figures: Monday weeks; averages over complete weeks before this one, fewer while short", () => {
  const w = [
    wk(0, {
      bench: [
        [100, 5],
        [100, 5],
      ],
    }),
    wk(8, { bench: [[100, 5]] }),
    wk(15, {
      bench: [
        [100, 5],
        [100, 5],
        [100, 5],
      ],
    }),
  ];
  const m = G.build({ log: mkLog(w), today: day(16) });
  assert.deepEqual(
    m.weeks.map((x) => [x.week_start, x.current, x.sets]),
    [
      [day(0), false, 2],
      [day(7), false, 1],
      [day(14), true, 3],
    ],
  );
  const chest = m.muscleById.chest;
  assert.deepEqual(
    [chest.thisWeek.total, chest.avg4.total, chest.avg4.weeks, chest.avg12.weeks],
    [3, 1.5, 2, 2],
  );
  assert.deepEqual([m.week.sets.now, m.week.sets.avg, m.week.avgWeeks], [3, 1.5, 2]);
  // By this point (day 16 is a Tuesday): week 0 had 2 sets by Tuesday (day 0), week 7 none
  // (day 8 is a Tuesday too, so 1 set): 1.5 sets, 1 workout on average.
  assert.deepEqual(m.week.byNow, { workouts: 1, sets: 1.5 });
  // On Monday (day 14) week 7's Tuesday workout is not yet "by this point".
  const mon = G.build({ log: mkLog(w), today: day(14) });
  assert.deepEqual(mon.week.byNow, { workouts: 0.5, sets: 1 });
  assert.deepEqual(m.week.length, { median: null, n: 0 }, "no set times in these sessions");
  // An empty week in between counts as 0.
  const m2 = G.build({
    log: mkLog([wk(0, { bench: [[100, 5]] }), wk(15, { bench: [[100, 5]] })]),
    today: day(15),
  });
  assert.deepEqual([m2.muscleById.chest.avg4.total, m2.muscleById.chest.avg4.weeks], [0.5, 2]);
  // Nothing complete yet.
  const m3 = G.build({ log: mkLog([wk(1, { bench: [[100, 5]] })]), today: day(2) });
  assert.deepEqual(
    [m3.muscleById.chest.avg4.weeks, m3.muscleById.chest.band, m3.week.sets.avg],
    [0, null, null],
  );
  assert.equal(m3.week.byNow, null, "fewer than 2 full weeks");
  // Workouts after today are left out.
  assert.equal(G.build({ log: mkLog(w), today: day(9) }).totals.sessions, 2);
});

test("Sets per muscle: 1 per main muscle, 0.5 per helping one; an area counts a set once", () => {
  const m = G.build({
    log: mkLog([wk(0, { press: [[100, 5]], row: [[100, 5]], plank: [[0, 60]] })]),
    today: day(0),
  });
  const t = (id) => m.muscleById[id].thisWeek;
  assert.deepEqual([t("triceps").total, t("chest").total], [1, 1]);
  // The row lists upper_back as main and helping: 1 + 0.5, as the server's muscle_load.
  assert.deepEqual([t("upper_back").main, t("upper_back").help, t("upper_back").total], [1, 1, 1.5]);
  assert.deepEqual([t("biceps").help, t("biceps").total], [1, 0.5]);
  // Back area: lats and upper_back are both main muscles of the row: one set for the area.
  assert.deepEqual([m.areaById.back.thisWeek.main, m.areaById.back.thisWeek.help], [1, 0]);
  // Core area: the plank helps abs only.
  assert.deepEqual(
    [m.areaById.core.thisWeek.main, m.areaById.core.thisWeek.help, m.areaById.core.thisWeek.total],
    [0, 1, 0.5],
  );
  assert.deepEqual(
    m.muscleById.upper_back.lifts.map((x) => x.role),
    ["main"],
  );
  assert.deepEqual(
    [
      m.muscleById.abs.lastDate,
      m.muscleById.abs.lastAny,
      m.muscleById.abs.trained,
      m.muscleById.calves.trained,
    ],
    [null, day(0), true, false],
  );
});

test("Band: the 4-week average against 10 to 20 (both ends in)", () => {
  const weeks = (n) => [0, 7, 14, 21].map((d) => wk(d, { curl: Array.from({ length: n }, () => [30, 10]) }));
  const band = (n) => G.build({ log: mkLog(weeks(n)), today: day(28) }).muscleById.biceps.band;
  assert.deepEqual([band(9), band(10), band(20), band(21)], ["below", "in", "in", "above"]);
});

test("A lift's area, group and icon muscle", () => {
  const m = G.build({
    log: mkLog([wk(0, { press: [[100, 5]], plank: [[0, 60]], lateral: [[15, 12]] })]),
    today: day(0),
  });
  assert.deepEqual(
    [m.liftById["ex-press"].area, m.liftById["ex-press"].group, m.liftById["ex-press"].main],
    ["chest", "arms", "triceps"],
  );
  assert.deepEqual(
    [m.liftById["ex-plank"].area, m.liftById["ex-plank"].group, m.liftById["ex-plank"].main],
    ["core", "core", "abs"],
  );
  assert.equal(m.liftById["ex-lateral"].group, "shoulders");
  assert.deepEqual(G.MUSCLE_ORDER.length, 19);
  assert.deepEqual(G.groupOf("traps"), "back");
  assert.deepEqual(G.groupOf("adductors"), "legs");
  assert.deepEqual(G.groupOf("abductors"), "legs");
  assert.deepEqual(
    G.MUSCLE_ORDER.slice(G.MUSCLE_ORDER.indexOf("adductors"), G.MUSCLE_ORDER.indexOf("adductors") + 2),
    ["adductors", "abductors"],
  );
});

test("One side at a time: the trailing side, and when it is notable", () => {
  const s = (l, r) => [15, 0, { l, r }];
  let l = liftOf(
    [0, 5, 10].map((d) => wk(d, { lateral: [s(10, 12), s(10, 12)] })),
    "lateral",
  );
  assert.deepEqual(
    [l.sides.trailing, l.sides.notable, l.sides.text],
    ["left", true, "Left trails right by 2 reps in 3 of 3 sessions."],
  );
  l = liftOf(
    [0, 5, 10].map((d) => wk(d, { lateral: [s(10, 11)] })),
    "lateral",
  );
  assert.equal(l.sides.notable, false, "1 rep on average");
  l = liftOf([wk(0, { lateral: [s(10, 10)] })], "lateral");
  assert.deepEqual(
    [l.sides.trailing, l.sides.text],
    [null, "Left and right even in 1 session done one side at a time."],
  );
  assert.equal(liftOf([wk(0, { bench: [[100, 5]] })]).sides, null);
});

test("Drop points: the first drop of each main set, the best per day (earlier on a tie), with its main set", () => {
  const w = [
    wk(0, {
      lateral: [
        [25, 6],
        [20, 7, { drop: true }],
        [15, 9, { drop: true }],
        [25, 6],
        [20, 7, { drop: true }],
      ],
    }),
    // Two workouts on one day: the better first drop of the day wins.
    wk(
      7,
      {
        lateral: [
          [25, 6],
          [20, 6, { drop: true }],
        ],
      },
      { hour: 9 },
    ),
    wk(
      7,
      {
        lateral: [
          [25, 7],
          [20, 8, { drop: true }],
        ],
      },
      { hour: 18 },
    ),
    wk(9, { lateral: [[25, 6]] }),
  ];
  const l = liftOf(w, "lateral");
  assert.deepEqual(l.dropPoints, [
    { date: day(0), weight: 20, reps: 7, reps_left: null, reps_right: null, from_weight: 25, from_reps: 6 },
    { date: day(7), weight: 20, reps: 8, reps_left: null, reps_right: null, from_weight: 25, from_reps: 7 },
  ]);
  assert.deepEqual([l.dropTrend.last.date, l.dropTrend.prev.date, l.dropTrend.change], [day(7), day(0), 1]);
  assert.equal(liftOf([wk(0, { bench: [[100, 5]] })]).dropTrend, null);
  // A second drop of the same main set is never a point (only the first).
  const only = liftOf(
    [
      wk(0, {
        lateral: [
          [25, 6],
          [10, 20, { drop: true }],
          [22.5, 9, { drop: true }],
        ],
      }),
    ],
    "lateral",
  );
  assert.deepEqual(
    only.dropPoints.map((p) => [p.weight, p.reps]),
    [[10, 20]],
  );
});

test("To beat next time: last time's main sets and the server's best", () => {
  const w = [
    wk(0, { bench: [[210, 5]] }),
    wk(5, {
      bench: [
        [200, 6],
        [190, 6],
        [150, 10, { drop: true }],
      ],
    }),
  ];
  const l = liftOf(w);
  assert.deepEqual([l.toBeat.date, l.toBeat.workout_id], [day(5), w[1].id]);
  assert.deepEqual(
    l.toBeat.sets.map((s) => [s.weight, s.reps]),
    [
      [200, 6],
      [190, 6],
    ],
  );
  assert.deepEqual([l.toBeat.best.weight, l.toBeat.best.reps, l.toBeat.best.date], [210, 5, day(0)]);
});

test("Lifts are listed by sessions, then the newest; the model is ordered newest first", () => {
  const m = G.build({
    log: mkLog([wk(0, { curl: [[30, 10]] }), wk(2, { bench: [[100, 5]] }), wk(4, { curl: [[30, 10]] })]),
    today: day(4),
  });
  assert.deepEqual(
    m.lifts.map((l) => l.id),
    ["ex-curl", "ex-bench"],
  );
  assert.deepEqual(
    m.sessions.map((s) => s.date),
    [day(4), day(2), day(0)],
  );
  assert.equal(G.build({ log: null, today: day(0) }).totals.sessions, 0);
  assert.equal(G.build({ log: { workouts: [] }, today: day(0) }).weeks.length, 1);
});

// ---- The invented histories: stories, early state, parity with the fake's own reads -----------
for (const today of ["2026-12-04", "2026-12-07", "2027-02-11"]) {
  test(`the 16-week history tells its designed stories (${today})`, () => {
    const log = createGymFake({ today, history: "long" }).handle({ type: "sol_habits/gym_set_log" });
    const m = G.build({ log, today });
    const by = Object.fromEntries(m.lifts.map((l) => [l.name, l]));
    for (const name of ["Barbell bench press", "Triceps pushdown", "Lat pulldown"])
      assert.equal(by[name].status, "up", name);
    const press = by["Seated dumbbell shoulder press"];
    assert.deepEqual(
      [press.status, press.stalled, press.last.weight, press.last.reps],
      ["flat", true, 30, 10],
    );
    assert.ok(press.flatRun >= 4);
    assert.equal(by["Leg press"].status, "down");
    assert.deepEqual(
      [by["Cable lateral raise"].sides.trailing, by["Cable lateral raise"].sides.notable],
      ["left", true],
    );
    assert.equal(m.areaById.core.trained, false);
    assert.ok(m.muscleById.quads.daysSince >= 16);
    assert.equal(m.early, false);
    assert.equal(m.totals.sessions, 63);
    // Drops are in the log and out of every set count.
    assert.ok(log.workouts.some((w) => w.sets.some((s) => s.drop_of)));
    assert.ok(by["Triceps pushdown"].dropPoints.length > 0 && by["Dumbbell lateral raise"].dropTrend);
    assert.equal(m.totals.sets, log.workouts.flatMap((w) => w.sets).filter((s) => !s.drop_of).length);
  });
}

test("the 3-week history is mostly New", () => {
  const today = "2026-12-04";
  const m = G.build({
    log: createGymFake({ today, history: "early" }).handle({ type: "sol_habits/gym_set_log" }),
    today,
  });
  const fresh = m.lifts.filter((l) => l.status === "new").length;
  assert.ok(fresh / m.lifts.length >= 0.8, `${fresh} of ${m.lifts.length} new`);
  assert.equal(m.early, true);
  assert.ok(m.muscleById.chest.avg4.weeks <= 3);
});

for (const history of ["default", "long", "early"]) {
  test(`parity with the fake's gym_heatmap, gym_reports and gym_workout (${history})`, () => {
    const today = "2026-12-04";
    const f = createGymFake({ today, history });
    const log = f.handle({ type: "sol_habits/gym_set_log" });
    const m = G.build({ log, today });
    // Weekly sets per muscle equal gym_heatmap's by_week muscle_load, week by week.
    const heat = f.handle({ type: "sol_habits/gym_heatmap", from: m.weeks[0].week_start, to: today });
    assert.equal(heat.by_week.length, m.weeks.length);
    heat.by_week.forEach((w, i) => {
      assert.equal(w.week_start, m.weeks[i].week_start);
      for (const mu of m.muscles)
        assert.equal(mu.weeks[i].total, w.muscle_load[mu.id], `${history} ${w.week_start} ${mu.id}`);
    });
    // Weekly set and workout counts equal gym_reports' weeks.
    const rep = f.handle({ type: "sol_habits/gym_reports", weeks: m.weeks.length });
    rep.weeks.forEach((w, i) =>
      assert.deepEqual(
        [w.week_start, w.sets, w.workouts],
        [m.weeks[i].week_start, m.weeks[i].sets, m.weeks[i].workouts],
        history,
      ),
    );
    // Records are exactly gym_workout's, every workout; bests are the log's.
    for (const s of m.sessions) {
      const full = f.handle({ type: "sol_habits/gym_workout", workout_id: s.id });
      assert.deepEqual(
        s.records.map((r) => [r.exercise_id, r.set_id, r.kind, r.weight, r.reps]),
        full.records.map((r) => [r.exercise_id, r.set_id, r.kind, r.weight, r.reps]),
      );
      assert.equal(s.sets, full.set_count);
      assert.equal(s.volume, full.volume);
    }
    for (const l of m.lifts)
      assert.deepEqual(
        [l.records.bestE1rm.e1rm, l.records.heaviest.weight],
        [log.bests[l.id].best.e1rm, log.bests[l.id].heaviest.weight],
      );
    // Each lift's drop points equal gym_reports' for the lifts it reports (same rule).
    for (const x of rep.lifts)
      assert.deepEqual(
        m.liftById[x.exercise.id].dropPoints.filter((p) => p.date >= rep.weeks[0].week_start),
        x.drop_points || [],
        `${history} ${x.exercise.name}`,
      );
  });
}

// ---- Numbers to beat ---------------------------------------------------------------------------
test("setCmp: reps decide at the same weight; est. 1RM within max(1 lb, 0.5%) elsewhere", () => {
  assert.equal(
    G.setCmp({ weight: 20, reps: 11 }, { weight: 20, reps: 10 }),
    "up",
    "one more rep, though the rounded est. 1RM is the same",
  );
  assert.equal(L.gymE1rm(20, 11), L.gymE1rm(20, 10));
  assert.equal(G.setCmp({ weight: 180, reps: 6 }, { weight: 180, reps: 6 }), "same");
  assert.equal(G.setCmp({ weight: 180, reps: 5 }, { weight: 180, reps: 6 }), "down");
  // 200 x 5 = 233; 175 x 10 = 233 (same), 175 x 11 = 239 (up), 185 x 7 = 228 (down).
  assert.equal(G.setCmp({ weight: 175, reps: 10 }, { weight: 200, reps: 5 }), "same");
  assert.equal(G.setCmp({ weight: 175, reps: 11 }, { weight: 200, reps: 5 }), "up");
  assert.equal(G.setCmp({ weight: 185, reps: 7 }, { weight: 200, reps: 5 }), "down");
  // The 1 lb floor: 30 x 8 = 38, 32.5 x 6 = 39 (1 lb: same), 35 x 6 = 42 (up).
  assert.equal(G.setCmp({ weight: 32.5, reps: 6 }, { weight: 30, reps: 8 }), "same");
  assert.equal(G.setCmp({ weight: 35, reps: 6 }, { weight: 30, reps: 8 }), "up");
  // Bodyweight against weighted: the heavier wins; bodyweight against bodyweight: reps.
  assert.equal(G.setCmp({ weight: 0, reps: 20 }, { weight: 10, reps: 5 }), "down");
  assert.equal(G.setCmp({ weight: 0, reps: 13 }, { weight: 0, reps: 12 }), "up");
  // One side at a time: `reps` is the weaker side.
  assert.equal(
    G.setCmp(
      { weight: 15, reps: 10, reps_left: 10, reps_right: 14 },
      { weight: 15, reps: 11, reps_left: 11, reps_right: 11 },
    ),
    "down",
  );
});

test("targetSet: set n against last time's set n; the last one past the end; drops never", () => {
  const last = [
    { weight: 180, reps: 6 },
    { weight: 175, reps: 7 },
    { weight: 140, reps: 10, drop: true },
  ];
  assert.deepEqual(G.targetSet(last, 1), { set: last[0], n: 1 });
  assert.deepEqual(G.targetSet(last, 2), { set: last[1], n: 2 });
  assert.deepEqual(G.targetSet(last, 5), { set: last[1], n: 2 });
  assert.equal(G.targetSet([], 1), null);
  assert.equal(G.targetSet([last[2]], 1), null);
});

test("lastTime: the newest finished workout with a main set of the lift that started before", () => {
  const a = wk(0, { bench: [[200, 5]] }, { name: "Push" });
  const b = wk(3, { curl: [[30, 10]] }, { name: "Arms" });
  const c = wk(
    5,
    {
      bench: [
        [205, 5],
        [160, 8, { drop: true }],
      ],
    },
    { name: "Chest and back" },
  );
  // A workout with only a drop of the lift (never on the server, but possible in a hand edit).
  const d = wk(6, { bench: [[100, 5]] });
  d.sets[0].drop_of = "gone";
  const log = mkLog([a, b, c, d]);
  let t = G.lastTime(log, "ex-bench");
  assert.deepEqual(
    [t.workout_id, t.date, t.mains.length, t.sets.length, t.sets[1].drop, t.best.weight],
    [c.id, day(5), 1, 2, true, 205],
  );
  t = G.lastTime(log, "ex-bench", { before: c.started_at });
  assert.equal(t.workout_id, a.id, "the one before this workout, any day type");
  // Start times in another offset form compare as times.
  t = G.lastTime(log, "ex-bench", { before: new Date(Date.parse(c.started_at)).toISOString() });
  assert.equal(t.workout_id, a.id);
  assert.equal(G.lastTime(log, "ex-bench", { exclude: c.id }).workout_id, a.id);
  assert.equal(G.lastTime(log, "ex-bench", { before: a.started_at }), null);
  assert.equal(G.lastTime(log, "ex-nothing"), null);
});

test("mostRepsAt: the most reps in one main set at exactly that weight, finished workouts before this one", () => {
  const a = wk(0, {
    bench: [
      [100, 8],
      [100, 9],
      [110, 5],
    ],
  });
  const b = wk(3, {
    bench: [
      [100, 9],
      [105, 12],
      [100, 11, { drop: true }],
    ],
  });
  const c = wk(5, { bench: [[100, 7]] });
  const log = mkLog([a, b, c]);
  const r = G.mostRepsAt(log, "ex-bench", 100);
  assert.deepEqual(
    [r.weight, r.reps, r.date, r.workout_id],
    [100, 9, day(0), a.id],
    "9 at 100; the tie keeps the earlier set; the 11-rep drop never counts",
  );
  assert.equal(G.mostRepsAt(log, "ex-bench", 105).reps, 12);
  assert.equal(G.mostRepsAt(log, "ex-bench", 110).reps, 5, "the 12 at 105 never counts for 110");
  assert.equal(
    G.mostRepsAt(log, "ex-bench", 95),
    null,
    "no main set at that weight: null (a heavier one does not count for a lighter one)",
  );
  assert.equal(G.mostRepsAt(log, "ex-curl", 100), null);
  assert.equal(G.mostRepsAt(log, "ex-bench", "100").reps, 9, "a weight as text compares as a number");
  // Before this workout, never the workout itself.
  assert.equal(G.mostRepsAt(log, "ex-bench", 100, { before: b.started_at }).reps, 9);
  assert.equal(G.mostRepsAt(log, "ex-bench", 105, { before: b.started_at }), null);
  assert.equal(G.mostRepsAt(log, "ex-bench", 105, { exclude: b.id }), null);
  // A workout not finished never counts.
  const open = wk(6, { bench: [[100, 15]] }, { finished: false });
  assert.equal(G.mostRepsAt(mkLog([a, b, c, open]), "ex-bench", 100).reps, 9);
});

test("mostRepsAt: one side at a time counts the weaker side; bodyweight is weight 0", () => {
  const a = wk(0, {
    curl: [
      [25, 0, { l: 10, r: 14 }],
      [25, 11],
    ],
  });
  const b = wk(2, { curl: [[25, 0, { l: 13, r: 12 }]] });
  let r = G.mostRepsAt(mkLog([a, b]), "ex-curl", 25);
  assert.deepEqual(
    [r.reps, r.reps_left, r.reps_right, r.date],
    [12, 13, 12, day(2)],
    "L13 R12 counts 12, over 11; L10 R14 counts 10",
  );
  // A set whose `reps` disagrees with its sides still counts the weaker side.
  const odd = wk(3, { curl: [[25, 0, { l: 20, r: 9 }]] });
  odd.sets[0].reps = 20;
  assert.equal(G.mostRepsAt(mkLog([odd]), "ex-curl", 25).reps, 9);
  const d = wk(0, {
    dip: [
      [0, 12],
      [0, 14],
      [25, 8],
      [0, 16, { drop: true }],
    ],
  });
  const e = wk(4, { dip: [[0, 13]] });
  r = G.mostRepsAt(mkLog([d, e]), "ex-dip", 0);
  assert.deepEqual(
    [r.weight, r.reps, r.date],
    [0, 14, day(0)],
    "bodyweight: 14; the weighted 25 × 8 and the drop never count",
  );
  assert.equal(G.mostRepsAt(mkLog([d, e]), "ex-dip", 25).reps, 8);
});

test("top: the heaviest set by weight, then reps; null for none", () => {
  assert.deepEqual(
    G.top([
      { weight: 100, reps: 8 },
      { weight: 110, reps: 3 },
      { weight: 110, reps: 5 },
    ]),
    { weight: 110, reps: 5 },
  );
  assert.equal(G.top([]), null);
});

test("setTrophy: the server's est. 1RM record for confirmed sets; local only for a set on its way", () => {
  const best = { weight: 200, reps: 5, e1rm: 233, date: day(0) };
  const conf = { id: "s1", weight: 205, reps: 5 };
  assert.equal(G.setTrophy(conf, { records: [{ set_id: "s1", kind: "e1rm" }], best }), true);
  assert.equal(
    G.setTrophy(conf, { records: [{ set_id: "s1", kind: "weight" }], best }),
    false,
    "a weight record alone is no trophy",
  );
  assert.equal(
    G.setTrophy(conf, { records: [], best }),
    false,
    "confirmed and the server named none: none, whatever the local sum says",
  );
  assert.equal(G.setTrophy(conf, { records: [{ set_id: "s2", kind: "e1rm" }], best }), false);
  const pend = { id: "tmp-1", weight: 205, reps: 5 };
  assert.equal(G.setTrophy(pend, { best }), true);
  assert.equal(G.setTrophy({ ...conf, pending: true }, { best }), true, "an edit on its way");
  assert.equal(G.setTrophy({ id: "tmp-2", weight: 200, reps: 5 }, { best }), false, "equal is not above");
  assert.equal(
    G.setTrophy(pend, { best, day: day(0) }),
    false,
    "a best dated today (the catalog's) is ignored",
  );
  assert.equal(G.setTrophy(pend, { best: null }), false, "a first session");
  assert.equal(G.setTrophy(pend, { best, first: true }), false);
  assert.equal(G.setTrophy({ ...pend, drop_of: "s0" }, { best }), false, "a drop");
  assert.equal(
    G.setTrophy({ id: "tmp-3", weight: 0, reps: 40 }, { best: { weight: 0, reps: 20, e1rm: 0 } }),
    false,
    "bodyweight: no est. 1RM",
  );
  assert.equal(G.setTrophy(pend, { best: { weight: 200, reps: 5 } }), true, "a catalog best without e1rm");
});

test("setMark, liftBeaten", () => {
  assert.equal(G.setMark({ weight: 180, reps: 7 }, { weight: 180, reps: 6 }), "up");
  assert.equal(G.setMark({ weight: 180, reps: 7 }, { weight: 180, reps: 6 }, true), "trophy");
  assert.equal(G.setMark({ weight: 150, reps: 8, drop_of: "x" }, { weight: 180, reps: 6 }, true), null);
  assert.equal(G.setMark({ weight: 180, reps: 7 }, null), null);
  const last = [
    { weight: 180, reps: 6 },
    { weight: 180, reps: 5 },
  ];
  assert.equal(
    G.liftBeaten(
      [
        { weight: 180, reps: 5 },
        { weight: 180, reps: 7 },
      ],
      last,
    ),
    true,
    "best against best",
  );
  assert.equal(G.liftBeaten([{ weight: 180, reps: 6 }], last), false);
  assert.equal(
    G.liftBeaten([{ weight: 180, reps: 6 }], last, { trophy: true }),
    true,
    "a new best always beats last time",
  );
  assert.equal(G.liftBeaten([], last), null);
  assert.equal(G.liftBeaten([{ weight: 180, reps: 6 }], []), null);
  assert.equal(G.liftBeaten([{ weight: 300, reps: 9, drop_of: "x" }], last), null, "drops only");
});

test("liftLog: marks, set numbers past drops, more sets than last time, the next target", () => {
  const last = {
    mains: [
      { weight: 180, reps: 6 },
      { weight: 175, reps: 7 },
    ],
    best: { weight: 180, reps: 6 },
  };
  const sets = [
    { id: "a", weight: 180, reps: 7 },
    { id: "b", weight: 150, reps: 10, drop_of: "a" },
    { id: "c", weight: 175, reps: 7 },
    { id: "tmp-d", weight: 175, reps: 6, pending: true },
  ];
  const r = G.liftLog(sets, last, { best: { weight: 185, reps: 6, e1rm: 222 }, records: [] });
  assert.deepEqual(
    [...r.marks.entries()].map(([k, v]) => [k, v.kind, v.n, v.target.reps]),
    [
      ["a", "up", 1, 6],
      ["c", "same", 2, 7],
      ["tmp-d", "down", 3, 7],
    ],
  );
  assert.deepEqual(
    [r.has, r.logged, r.next, r.target.n, r.target.set.reps, r.beaten],
    [true, 3, 4, 2, 7, true],
  );
  // A trophy from the server on the confirmed set; the pending one is judged locally.
  const t = G.liftLog(
    [
      { id: "a", weight: 190, reps: 6 },
      { id: "tmp-b", weight: 195, reps: 6, pending: true },
    ],
    last,
    { best: { weight: 185, reps: 6, e1rm: 222 }, records: [{ set_id: "a", kind: "e1rm" }] },
  );
  assert.deepEqual(
    [...t.marks.values()].map((x) => x.kind),
    ["trophy", "trophy"],
  );
  // First time: no target, no marks, no trophy, not counted.
  const f = G.liftLog([{ id: "tmp-a", weight: 500, reps: 5, pending: true }], null, { best: null });
  assert.deepEqual([f.has, f.marks.size, f.target, f.beaten, f.logged], [false, 0, null, null, 1]);
  // The catalog fallback shape (last_sets with `drop: true`) works the same.
  const c = G.liftLog([], {
    sets: [
      { weight: 180, reps: 6 },
      { weight: 140, reps: 9, drop: true },
    ],
  });
  assert.deepEqual([c.has, c.target.set.reps, c.beaten, c.logged], [true, 6, null, 0]);
});

test("tally: counts lifts with a main set today and a last time; the summary uses the same count", () => {
  const lift = (has, logged, beaten) => ({ has, logged, beaten });
  let t = G.tally([
    lift(true, 0, null),
    lift(true, 0, null),
    lift(false, 0, null),
    lift(true, 0, null),
    lift(true, 0, null),
  ]);
  assert.deepEqual([t.withLast, t.counted, t.started, t.text], [4, 0, false, "4 lifts with numbers to beat"]);
  t = G.tally([
    lift(true, 2, true),
    lift(true, 1, false),
    lift(false, 3, null),
    lift(true, 0, null),
    lift(true, 1, true),
  ]);
  assert.deepEqual([t.counted, t.beaten, t.text], [3, 2, "Beat last time on 2 of 3 lifts so far"]);
  t = G.tally([lift(false, 2, null)]);
  assert.deepEqual([t.counted, t.text], [0, "First time for these lifts: nothing to beat yet"]);
  assert.equal(G.tally([lift(true, 0, null)]).text, "1 lift with numbers to beat");
  assert.equal(G.tally([lift(true, 1, false)]).text, "Beat last time on 0 of 1 lift so far");
  assert.equal(G.tally([]).text, "Add a lift to see the numbers to beat");
  // Built from liftLog end to end.
  const last = { mains: [{ weight: 100, reps: 5 }] };
  const logs = [
    G.liftLog([{ id: "a", weight: 100, reps: 6 }], last),
    G.liftLog([{ id: "b", weight: 100, reps: 4 }], last),
    G.liftLog([], last),
    G.liftLog([{ id: "c", weight: 50, reps: 5 }], null),
  ];
  assert.deepEqual(
    (({ withLast, counted, beaten }) => [withLast, counted, beaten])(G.tally(logs)),
    [3, 2, 1],
  );
});

// ---- panel/gym-log.js: the read and the per-visit model ----------------------------------------
// A stand-in panel with only what GymLogMethods uses.
function fakePanel({ features = ["drop_sets", "set_log"], recent = [], fail = 0 } = {}) {
  const log = mkLog([wk(0, { bench: [[200, 5]] }, { id: "w1" })]);
  const p = Object.create(GymLogMethods.prototype);
  Object.assign(p, {
    _hass: {},
    sent: [],
    failNext: fail,
    nextLog: log,
    renders: 0,
    _tab: "progress",
    _progressView: "gym",
    _lateFrozen: null,
    _pullLoading: false,
    _gymS: { data: { features, recent } },
    _gymEnsure() {},
    _gymToday: () => day(3),
    _subView() {
      return this._progressView;
    },
    _todayLate() {
      if (!this._lateFrozen || this._pullLoading) this._lateFrozen = { key: this._tab };
      return false;
    },
    _lateReset() {
      this._lateFrozen = null;
    },
    _queueRender() {
      this.renders += 1;
    },
    _errorMessage: (e) => String(e?.message || e),
    _send(msg) {
      this.sent.push(msg.type);
      if (this.failNext > 0) {
        this.failNext -= 1;
        return Promise.reject(new Error("Connection lost"));
      }
      return Promise.resolve(structuredClone(this.nextLog));
    },
  });
  return p;
}
const tick = () => new Promise((r) => setTimeout(r, 0));

const asyncTests = [];
const atest = (name, fn) => asyncTests.push([name, fn]);

atest("gym-log: off without the feature, never reads", async () => {
  const p = fakePanel({ features: ["drop_sets"] });
  assert.equal(p._gymHasLog(), false);
  assert.equal(p._gymLogStatus(), "off");
  assert.equal(p._gymModel(), null);
  assert.deepEqual(p.sent, []);
  const q = fakePanel();
  q._gymS = {};
  assert.equal(q._gymLogStatus(), "loading", "the gym read has not answered");
  q._gymS = { error: "x" };
  assert.equal(q._gymLogStatus(), "off");
});

atest("gym-log: _gymLogHeld, the newest held log for the workout view (agent D)", async () => {
  const p = fakePanel({ fail: 1 });
  assert.deepEqual(p._gymLogHeld(), { log: null, loading: true, error: null }, "the first read starts");
  await tick();
  assert.deepEqual(p._gymLogHeld(), { log: null, loading: false, error: "Connection lost" });
  p._gymLogEnsure({ force: true });
  await tick();
  const first = p._gymLogHeld().log;
  assert.equal(first.workouts.length, 1);
  // Read again for a finished workout it lacks: none while that read is on its way, then the newest.
  p._gymS.data.recent = [{ id: "w2", finished_at: "x" }];
  p.nextLog = mkLog([wk(0, { bench: [[200, 5]] }, { id: "w1" }), wk(2, { bench: [[205, 5]] }, { id: "w2" })]);
  assert.equal(p._gymLogHeld().log, null);
  await tick();
  assert.equal(p._gymLogHeld().log.workouts.length, 2, "not the tab visit's frozen log");
  assert.equal(fakePanel({ features: ["drop_sets"] })._gymLogHeld().log, null);
});

atest("gym-log: one read, a model frozen for the visit, a new one next visit", async () => {
  const p = fakePanel();
  assert.equal(p._gymLogStatus(), "loading");
  await tick();
  assert.equal(p._gymLogStatus(), "ready");
  const m1 = p._gymModel();
  assert.equal(m1.totals.sessions, 1);
  assert.equal(p._gymModel(), m1, "the same object for the visit");
  assert.deepEqual(p.sent, ["sol_habits/gym_set_log"]);
  // A finished workout the log lacks: read again, but this visit keeps its model.
  p._gymS.data.recent = [{ id: "w2", finished_at: "x" }];
  p.nextLog = mkLog([wk(0, { bench: [[200, 5]] }, { id: "w1" }), wk(2, { bench: [[205, 5]] }, { id: "w2" })]);
  assert.equal(p._gymModel(), m1);
  await tick();
  assert.equal(p._gymModel(), m1, "a later read is used from the next visit");
  assert.equal(p._gymLogData().workouts.length, 1, "the visit's own log");
  p._lateReset();
  const m2 = p._gymModel();
  assert.notEqual(m2, m1);
  assert.equal(m2.totals.sessions, 2);
  assert.equal(p._gymLogData().workouts.length, 2);
  // Asked once per workout: a log that never carries it does not loop.
  p._gymS.data.recent = [{ id: "w9", finished_at: "x" }];
  p._gymModel();
  await tick();
  p._lateReset();
  p._gymModel();
  await tick();
  assert.equal(p.sent.length, 3);
  // A Progress page change is a new visit too: a log read meanwhile is used after it. With the
  // same log and day the model is not built again (the same object).
  const m3 = p._gymModel();
  p._progressView = "grades";
  assert.equal(p._gymModel(), m3, "same log, same day: not rebuilt");
  p.nextLog = mkLog([
    wk(0, { bench: [[200, 5]] }, { id: "w1" }),
    wk(2, { bench: [[205, 5]] }, { id: "w2" }),
    wk(3, { curl: [[30, 10]] }, { id: "w9" }),
  ]);
  await p._gymLogRetry();
  p._progressView = "gym";
  assert.equal(p._gymModel().totals.sessions, 3);
});

atest("gym-log: a new visit waits for a re-read of a workout the log lacks", async () => {
  const p = fakePanel();
  p._gymModel();
  await tick();
  p._gymS.data.recent = [{ id: "w2", finished_at: "x" }];
  p.nextLog = mkLog([wk(0, { bench: [[200, 5]] }, { id: "w1" }), wk(2, { bench: [[205, 5]] }, { id: "w2" })]);
  p._lateReset();
  assert.equal(p._gymModel(), null, "no half model for the new visit");
  assert.equal(p._gymLogStatus(), "loading");
  await tick();
  assert.equal(p._gymModel().totals.sessions, 2);
});

atest("gym-log: pull to refresh reads once per pull and the visit after it keeps the new log", async () => {
  const p = fakePanel();
  p._gymModel();
  await tick();
  p.nextLog = mkLog([wk(0, { bench: [[200, 5]] }, { id: "w1" }), wk(1, { curl: [[30, 10]] }, { id: "w3" })]);
  p._pullLoading = true;
  p._gymModel();
  p._gymModel();
  assert.equal(p.sent.length, 2);
  await tick();
  assert.equal(p._gymModel().totals.sessions, 2, "during the pull the newest log");
  p._pullLoading = false;
  const kept = p._gymModel();
  assert.equal(kept.totals.sessions, 2);
  assert.equal(p._gymModel(), kept);
  assert.equal(p.sent.length, 2);
});

atest("gym-log: a failed read shows an error, no retry by itself, Try again works", async () => {
  const p = fakePanel({ fail: 1 });
  p._gymModel();
  await tick();
  assert.equal(p._gymLogStatus(), "error");
  assert.equal(p._gymLogError(), "Connection lost");
  p._lateReset();
  p._gymModel();
  assert.equal(p.sent.length, 1, "not again by itself");
  await p._gymLogRetry();
  assert.equal(p._gymLogStatus(), "ready");
  assert.equal(p._gymLogError(), null);
  // A failed re-read keeps the log and model held.
  p.failNext = 1;
  const m = p._gymModel();
  p._gymS.data.recent = [{ id: "w5", finished_at: "x" }];
  p._gymModel();
  await tick();
  assert.equal(p._gymLogStatus(), "ready");
  assert.equal(p._gymModel(), m);
  // Retry drops this visit's model and waits for the new read (the user's own action).
  const r = p._gymLogRetry();
  assert.equal(p._gymModel(), null);
  await r;
  assert.notEqual(p._gymModel(), m);
});

atest("gym-log: a pull read that lands after the pull ended is shown in that visit", async () => {
  const p = fakePanel();
  p._gymModel();
  await tick();
  let release;
  const slow = new Promise((r) => (release = r));
  p._send = (msg) => {
    p.sent.push(msg.type);
    return slow.then(() => structuredClone(p.nextLog));
  };
  p.nextLog = mkLog([wk(0, { bench: [[200, 5]] }, { id: "w1" }), wk(1, { curl: [[30, 10]] }, { id: "w3" })]);
  p._pullLoading = true;
  p._gymModel();
  p._pullLoading = false;
  const old = p._gymModel();
  assert.equal(old.totals.sessions, 1, "still the old log while the read travels");
  release();
  await tick();
  await tick();
  assert.equal(p._gymModel().totals.sessions, 2);
  assert.equal(p.sent.length, 2);
});

atest(
  "gym-log: a failed re-read for a finished workout is retried once per later visit, never in a loop",
  async () => {
    const p = fakePanel();
    p._gymModel();
    await tick();
    p._gymS.data.recent = [{ id: "w2", finished_at: "x" }];
    p.nextLog = mkLog([
      wk(0, { bench: [[200, 5]] }, { id: "w1" }),
      wk(2, { bench: [[205, 5]] }, { id: "w2" }),
    ]);
    p.failNext = 1;
    p._gymModel();
    await tick();
    assert.equal(p.sent.length, 2);
    // The same visit: no new read, whatever renders.
    for (let i = 0; i < 5; i++) p._gymModel();
    await tick();
    assert.equal(p.sent.length, 2);
    assert.equal(p._gymModel().totals.sessions, 1);
    // A later visit tries once more; down again: once per visit, not per render.
    p.failNext = 1;
    p._lateReset();
    for (let i = 0; i < 5; i++) p._gymModel();
    await tick();
    for (let i = 0; i < 5; i++) p._gymModel();
    await tick();
    assert.equal(p.sent.length, 3);
    // The next visit succeeds and shows the workout.
    p._lateReset();
    p._gymModel();
    await tick();
    assert.equal(p.sent.length, 4);
    assert.equal(p._gymModel().totals.sessions, 2);
    // Then nothing more.
    p._lateReset();
    p._gymModel();
    await tick();
    assert.equal(p.sent.length, 4);
  },
);

atest("gym-log: a model that cannot be built is an error, not a crash", async () => {
  const p = fakePanel();
  p.nextLog = {
    workouts: [
      {
        id: "x",
        habit_day: day(0),
        started_at: "a",
        sets: [{ exercise_id: "e", weight: 1, reps: 1, position: 0 }],
        records: "not a list",
      },
    ],
  };
  p._gymModel();
  await tick();
  const err = console.error;
  console.error = () => {};
  try {
    assert.equal(p._gymModel(), null);
    assert.equal(p._gymLogStatus(), "error");
    assert.equal(p._gymLogError(), "Gym history didn't draw.");
  } finally {
    console.error = err;
  }
});

for (const [name, fn] of asyncTests) {
  try {
    await fn();
    passed += 1;
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${name}\n  ${error.message.split("\n").join("\n  ")}`);
  }
}
if (failed) {
  console.error(`gym stats: ${failed} failed, ${passed} passed`);
  process.exit(1);
}
console.log(`gym stats: ok (${passed} tests)`);
